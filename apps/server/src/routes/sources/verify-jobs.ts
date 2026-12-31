/**
 * 体检 / 批量校验任务簇（R47 从 `app.ts` **原样搬移**）。
 *
 * 覆盖 4 段（注册顺序 = `printRoutes` 契约）：`POST /api/sources/:id/verify` →
 * `POST /api/sources/:id/verify/stream` → `POST /api/sources/verify-batch` →
 * `POST /api/sources/health/check`。`routes/sources/health.ts` 的轮询/中止 4 段
 * 仍在各自原位置，通过注入的 getter 读同一份 job 表。
 *
 * **状态归属**（R47 唯一的设计决定，也是此前把这簇留着的理由）：
 *  · 两张 job 表（`verifyJobs` / `healthJobs`）、串行队尾 `verifyQueueTail`、两个序号计数器
 *    归 `createVerifyJobStore()` 所有 —— 在 `createApp()` 里建**一次**，注册与轮询共用同一实例；
 *  · 因此不能写成模块级 `const`（那样多个 `createApp()` 会互相看见对方的任务），
 *    必须跟着装配层走。
 *
 * 搬移纪律：逐字搬移，端点、判据、并发口径、超时预算都不改。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import type {
  HealthCheckOpts,
  HealthCheckStartResult,
  HealthJob,
  SourceHealth,
  VerifyLogLine,
  VerifyOutcome,
  VerifyStage,
} from '@yuedu/core/contract';
// `B6`：`dead` 且未过 3 天跳过期的源不参与体检
import { isSourceHealthDeadActive } from '@yuedu/core';
// `#1069` 体检抽样（轮转）—— 纯函数，单测在 `health-pick.test.ts`
import { pickHealthTargets } from '../../health-pick';
// `#746` B1 / `#753` B2：批处理子进程开关（默认由 `YUEDU_BATCH_PROCESS` 控制）
import { batchProcessEnabled, b2ProcessEnabled, type BatchRunner } from '../../batch-runner';
import type { createSourceHealthStore } from '../../source-health';

// `#692` Body 新增 `checkSearch` / `checkDiscovery`（二选一，一次只跑一条链）与 `explorePick`（指定发现分类）。
type VerifyBody = {
  keyword?: string;
  checkDomain?: boolean;
  checkContent?: boolean;
  markOnError?: boolean;
  checkDiscoveryDeep?: boolean;
  checkSearch?: boolean;
  checkDiscovery?: boolean;
  explorePick?: { key: string; value: string; name?: string };
};

/**
 * `#695` 请求体 → `hub.verifySource` 选项（**一次性接口与流式接口共用一份映射**）。
 *
 * 抽出来的理由：两处如果各写一份，迟早出现「流式那版忘了透传 `explorePick.name`」这种
 * 只在某一个入口才看的 bug（`#694` 的 name 就是后补的）。
 */
function verifyOptsFromBody(body: VerifyBody | undefined): Parameters<EngineHub['verifySource']>[1] {
  const b = body ?? {};
  return {
    keyword: b.keyword,
    checkDomain: b.checkDomain,
    checkContent: b.checkContent,
    markOnError: b.markOnError,
    checkDiscoveryDeep: b.checkDiscoveryDeep,
    /**
     * `#692` 规则工坊「全链试跑」的三个开关：
     *  · `checkSearch` / `checkDiscovery` 二选一 —— 搜索全链不跑发现、发现全链不跑搜索
     *    （旧接口两者默认都开，一次请求打两条链，工坊里看不出到底哪条挂了）；
     *  · `explorePick` 指定要跑的发现分类（点哪个胶囊跑哪条）。
     */
    ...(typeof b.checkSearch === 'boolean' ? { checkSearch: b.checkSearch } : {}),
    ...(typeof b.checkDiscovery === 'boolean' ? { checkDiscovery: b.checkDiscovery } : {}),
    ...(b.explorePick && typeof b.explorePick.key === 'string' && typeof b.explorePick.value === 'string'
      /**
       * `#694` `name` 透传：工坊时间轴要显示「分类「热血」」，而不是被截断的分类 URL。
       * 只验 `key`/`value` 是字符串，`name` 可选（缺了后端退回「（指定）」）。
       */
      ? {
          explorePick: {
            key: b.explorePick.key,
            value: b.explorePick.value,
            ...(typeof b.explorePick.name === 'string' ? { name: b.explorePick.name } : {}),
          },
        }
      : {}),
  };
}

interface VerifyJob {
  id: string;
  total: number;
  done: number;
  state: 'queued' | 'running' | 'done' | 'error';
  results: unknown[];
  error?: string;
  startedAt: number;
  endedAt?: number;
}

/**
 * `startBrowser*`（Legado 浏览器 API）必须由**主进程**执行：批处理子进程不注入
 * `webRenderer` / `verificationCode` / Cookie 收割（见 batch-child.ts 头注），
 * 规则里写 `startBrowserAwait(...)` 的源在子进程里只会被误判成 NETWORK。
 *
 * 判据用源 raw 的全文扫描（与 Legado 规则「任意位置出现即生效」同语义），
 * 只匹配 `startBrowser` 家族，不扩大到 webView —— 后者有静态回退，不强制上浏览器。
 */
function isBrowserOnlySource(raw: unknown): boolean {
  try {
    return /startBrowser\w*\s*\(/.test(JSON.stringify(raw ?? ''));
  } catch {
    return false;
  }
}

/**
 * 体检任务的**内部**结构（带 `AbortController` / `startedAt` ⇒ 不能直接下发给前端）。
 * 对外投影见 `publicHealthJob`，形状是契约层的 `HealthJob`。
 */
export interface HealthJobInternal {
  id: string;
  total: number;
  done: number;
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error';
  results: Array<{ id: string; health: SourceHealth }>;
  error?: string;
  startedAt: number;
  endedAt?: number;
  ac: AbortController;
}

export function publicHealthJob(job: HealthJobInternal): HealthJob {
  return {
    id: job.id,
    state: job.state,
    total: job.total,
    done: job.done,
    elapsedMs: (job.endedAt ?? Date.now()) - job.startedAt,
    ...(job.error ? { error: job.error } : {}),
    // 中止后也返回已完成条目（「中止后已完成的条目结果要保留」）
    results: job.results,
  };
}

export interface VerifyJobStoreDeps {
  hub: EngineHub;
  sourceHealthStore: ReturnType<typeof createSourceHealthStore>;
  batchRunner: BatchRunner;
  /** 打标/清标后落盘（与其它源变更同口径） */
  persistSource(id: string): void;
}

export interface VerifyJobStore {
  verifyJobs: Map<string, VerifyJob>;
  healthJobs: Map<string, HealthJobInternal>;
  enqueueVerifyJob(
    ids: string[],
    opts: { keyword?: string; concurrency?: number; markOnError?: boolean; checkDiscoveryDeep?: boolean },
  ): VerifyJob;
  enqueueHealthJob(ids: string[], opts: { keyword?: string; concurrency?: number }): HealthJobInternal;
  /** 串行队尾（同步等待批量结果用；原始 `let` 不外漏） */
  waitVerifyQueue(): Promise<void>;
}

/**
 * 建任务表 + 串行队列（**无副作用**：只 `new Map()`，可在装配层任意位置调用）。
 *
 * `verifyQueueTail` 两张表共用：批量校验与体检串行，避免两条任务同时把出口 IP 打爆。
 */
export function createVerifyJobStore(deps: VerifyJobStoreDeps): VerifyJobStore {
  const { hub, sourceHealthStore, batchRunner, persistSource } = deps;

  const verifyJobs = new Map<string, VerifyJob>();
  /** 串行队列尾（保证同一时刻只有一个批量任务在跑） */
  let verifyQueueTail: Promise<void> = Promise.resolve();
  let verifyJobSeq = 0;

  function enqueueVerifyJob(
    ids: string[],
    opts: { keyword?: string; concurrency?: number; markOnError?: boolean; checkDiscoveryDeep?: boolean },
  ): VerifyJob {
    const job: VerifyJob = {
      id: `v${Date.now().toString(36)}${(verifyJobSeq++).toString(36)}`,
      total: ids.length,
      done: 0,
      state: 'queued',
      results: [],
      startedAt: Date.now(),
    };
    verifyJobs.set(job.id, job);
    // 只保留最近 20 个任务，防止内存无限增长
    if (verifyJobs.size > 20) {
      for (const k of verifyJobs.keys()) {
        if (verifyJobs.size <= 20) break;
        if (k !== job.id) verifyJobs.delete(k);
      }
    }
    verifyQueueTail = verifyQueueTail.then(async () => {
      job.state = 'running';
      try {
        /**
         * `#746` B1：批量在线校验默认进子进程（它会跑源 JS + 同步 HTTP，正是主线程被按死的主因）。
         * · 子进程**只读**源库；`markOnError` 的打标在子进程内存里算，回来通过 `changed`
         *   （只含 `bookSourceComment` / `bookSourceGroup` 两字段）由**主进程**回放到自己的源表并落盘；
         * · 子进程崩溃/超时 ⇒ 本任务置 `error`（**不**自动回落主进程 —— 回落等于把同样的重活再打一遍，
         *   用户会看到双倍等待且仍无结果；下一次任务会自动重启子进程）。
         */
        /**
         * `startBrowser*` 源分流到主进程（Chromium 只在主进程有）：
         * 子进程负责其余源；浏览器源串行（concurrency=1），避免一次弹多个浏览器窗口。
         * 结果仍按「子进程 + 主进程」合并回同一个 job，前端不需要区分。
         */
        /**
         * R117（F-25）：判据是「raw 里有没有 `startBrowser` 字样」，而它也可能写在 `jsLib` 里 ⇒
         * 必须用**完整** raw（lite 版没有 jsLib/ruleContent，会把这类源误派给子进程而必然失败）。
         */
        const browserIds = ids.filter((id) => isBrowserOnlySource(hub.fullSource(id)?.raw));
        const browserSet = new Set(browserIds);
        const childIds = ids.filter((id) => !browserSet.has(id));
        if (browserIds.length) {
          console.log(`[verify-job] ${job.id} 浏览器源 ${browserIds.length} 个转主进程（子进程 ${childIds.length} 个）`);
        }
        /**
         * **任务级超时**与「单源 60s」是两层预算，不能都用固定值：
         * 子进程串行跑 N 个源（并发 = min(payload, 子进程自适应：B2 关时上限 2）），
         * 固定 300s 在 ≥8 源时必然 SIGKILL 整批 —— 实测 18 源 303s 被杀，
         * 连已转主进程的浏览器源结果也一起丢弃（job 只保留合并后的最终结果）。
         * 按实际派发并发折算：每源 120s（60s 行动预算 + 外链脚本 HEAD/GET 与重试余量，
         * 实测慢源单源 71~177s）+ 120s 装载余量。
         */
        const childConc = Math.max(1, Math.min(opts.concurrency ?? 3, b2ProcessEnabled() ? 4 : 2));
        const childTimeoutMs = Math.max(300_000, Math.ceil(childIds.length / childConc) * 120_000 + 120_000);
        let results: Array<{ id: string; outcome: unknown }>;
        if (batchProcessEnabled()) {
          const out = childIds.length
            ? ((await batchRunner.verify({
                ids: childIds,
                opts: { keyword: opts.keyword, concurrency: opts.concurrency, markOnError: opts.markOnError },
              }, childTimeoutMs)) as { results: Array<{ id: string; outcome: unknown }>; changed: Array<{ id: string; comment?: string; group?: string }> })
            : { results: [] as Array<{ id: string; outcome: unknown }>, changed: [] as Array<{ id: string; comment?: string; group?: string }> };
          for (const m of out.changed ?? []) {
            // R117（F-25）：回放要把注释/分组写回整行 ⇒ 用完整 raw（lite 版会丢 jsLib/ruleContent）
            const s = hub.fullSource(m.id);
            if (!s) continue;
            const raw = { ...((s.raw ?? {}) as Record<string, unknown>) };
            if (m.comment !== undefined) raw['bookSourceComment'] = m.comment;
            if (m.group !== undefined) raw['bookSourceGroup'] = m.group;
            try {
              hub.replaceSource(m.id, raw);
            } catch {
              /* 回放失败保留主进程原 raw（与同进程打标失败同一口径） */
            }
          }
          results = out.results;
        } else {
          results = await hub.verifySources(ids, {
            keyword: opts.keyword,
            concurrency: opts.concurrency,
            markOnError: opts.markOnError,
          });
        }
        if (batchProcessEnabled() && browserIds.length) {
          const mainOut = await hub.verifySources(browserIds, {
            keyword: opts.keyword,
            concurrency: 1,
            markOnError: opts.markOnError,
          });
          results = [...results, ...mainOut];
        }
        job.results = results;
        job.done = results.length;
        job.state = 'done';
        if (opts.markOnError) for (const r of results) persistSource(r.id); // 打标/清标都落盘
      } catch (e) {
        job.state = 'error';
        job.error = String(e instanceof Error ? e.message : e);
        console.error(`[verify-job] ${job.id} 失败：${job.error}`);
      } finally {
        job.endedAt = Date.now();
      }
    });
    return job;
  }

  const healthJobs = new Map<string, HealthJobInternal>();
  let healthJobSeq = 0;

  function enqueueHealthJob(
    ids: string[],
    opts: { keyword?: string; concurrency?: number },
  ): HealthJobInternal {
    const job: HealthJobInternal = {
      id: `h${Date.now().toString(36)}${(healthJobSeq++).toString(36)}`,
      total: ids.length,
      done: 0,
      state: 'queued',
      results: [],
      startedAt: Date.now(),
      ac: new AbortController(),
    };
    healthJobs.set(job.id, job);
    if (healthJobs.size > 20) {
      for (const k of healthJobs.keys()) {
        if (healthJobs.size <= 20) break;
        // 只清理已结束的任务（正在跑的不动）
        if (k !== job.id && healthJobs.get(k)?.state !== 'running' && healthJobs.get(k)?.state !== 'queued') {
          healthJobs.delete(k);
        }
      }
    }
    const concurrency = Math.max(1, Math.min(6, opts.concurrency ?? 3));
    verifyQueueTail = verifyQueueTail.then(async () => {
      // `#952` 排队期间被取消 ⇒ 直接结束（旧实现要等队首，UI 上像「点了没反应」）
      if (job.state === 'cancelled' || job.ac.signal.aborted) {
        job.state = 'cancelled';
        job.endedAt = Date.now();
        return;
      }
      job.state = 'running';
      try {
        /**
         * `#952` **体检也走批处理子进程**（用户实测：点体检 86s 仍「排队中 0/3」，
         * 同时 `[stall]` 一直报 `sync-http t=67s` / `l1-eval t=30s`）。
         *
         * 真因：旧实现在**主进程**跑 `hub.verifySource`，而源 JS 的 `java.ajax` 是**同步 curl**
         * （`#887` 同类）——一条 20s 的同步请求就把事件循环按死，3 个 worker 全推不动，
         * UI 0 进度，`cancel` 请求也进不来。`/api/sources/verify-batch` 早为此外包了子进程
         * （`#746` B1），体检这条链路漏了。
         *
         * 现在按 `chunk = concurrency` 分批交给 `batchRunner.verify`：主进程只做外呼与写库，
         * 每批完成即更新 `done`（UI 有进度），取消在批间生效。
         */
        const useChild = batchProcessEnabled();
        const chunkSize = Math.max(1, concurrency);
        /**
         * `#953` **完成一个回一个**：子进程每跑完一条就推 `item`，这里立刻写健康表并 `done++`，
         * 不再等整批返回（用户要求，也是 20 条体检长时间 0 进度的观感问题）。
         * `applied` 去重：批结束时子进程还会回整批结果，已应用的跳过。
         */
        const applied = new Set<string>();
        const applyOne = (item: unknown): void => {
          const it = item as { id?: string; outcome?: unknown } | null;
          if (!it?.id || applied.has(it.id) || !it.outcome) return;
          applied.add(it.id);
          job.results.push({ id: it.id, health: sourceHealthStore.apply(it.id, it.outcome as never) });
          job.done += 1;
          // 展示序：按 ids 原序插位（避免「完成顺序」看起来乱）
          const order = new Map(ids.map((x, idx) => [x, idx]));
          job.results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        };
        for (let i = 0; i < ids.length; i += chunkSize) {
          // `job.state` 在本函数里被收窄成 'running'，取消是路由从外部改的 ⇒ 这里按字符串比较
          if ((job.state as string) === 'cancelled' || job.ac.signal.aborted) break;
          const chunk = ids.slice(i, i + chunkSize);
          let out: Array<{ id: string; outcome: unknown }> = [];
          if (useChild) {
            try {
              const r = (await batchRunner.verify(
                { ids: chunk, opts: { ...(opts.keyword ? { keyword: opts.keyword } : {}), concurrency: chunk.length } },
                10 * 60_000,
                (item) => applyOne(item),
              )) as { results: Array<{ id: string; outcome: unknown }>; changed?: Array<{ id: string; comment?: string; group?: string }> };
              out = r.results ?? [];
              // 打标在子进程内存里算，主进程按 `changed` 回放并落盘（与 verify-batch 同一口径）
              for (const m of r.changed ?? []) {
                const hit = hub.sources.list().find((x) => x.id === m.id);
                if (!hit) continue;
                const raw = { ...((hit.raw ?? {}) as Record<string, unknown>) };
                if (m.comment !== undefined) raw['bookSourceComment'] = m.comment;
                if (m.group !== undefined) raw['bookSourceGroup'] = m.group;
                try { hub.replaceSource(m.id, raw); } catch { /* 回放失败保留主进程原 raw */ }
              }
            } catch (e) {
              console.warn(`[health-job] ${job.id} 子进程批次失败，回退主进程：${e instanceof Error ? e.message : String(e)}`);
              out = [];
            }
          }
          if (!out.length) {
            out = await Promise.all(
              chunk.map(async (id) => {
                try {
                  const outcome = await hub.verifySource(id, {
                    ...(opts.keyword ? { keyword: opts.keyword } : {}),
                    signal: job.ac.signal,
                  });
                  return { id, outcome };
                } catch (e) {
                  if (job.ac.signal.aborted) return { id, outcome: null as unknown };
                  return { id, outcome: { ok: false, message: String(e instanceof Error ? e.message : e), respondTime: 0, stages: {} } };
                }
              }),
            );
          }
          for (const r of out) {
            if (!r.outcome) continue; // 中止产生的空结果不计入
            applyOne(r); // 已由 item 流应用过的会被 `applied` 挡掉
          }
        }
        /**
         * `#946` **结果按「传入顺序」排**，不是按完成顺序。
         *
         * 用户看体检列表时希望它和源列表顺序一致（「不是按源列表顺序体检的么？」）。
         * 并发 3 个 worker 必然乱序完成；这里在收尾时按 `ids` 的原序重排，
         * 让「体检顺序」这件事对用户是**确定的**（跑的顺序仍是并发，展示顺序是列表序）。
         */
        const order = new Map(ids.map((id, i) => [id, i]));
        job.results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        job.state = job.ac.signal.aborted ? 'cancelled' : 'done';
      } catch (e) {
        job.state = 'error';
        job.error = String(e instanceof Error ? e.message : e);
        console.error(`[health-job] ${job.id} 失败：${job.error}`);
      } finally {
        job.endedAt = Date.now();
      }
    });
    return job;
  }

  return {
    verifyJobs,
    healthJobs,
    enqueueVerifyJob,
    enqueueHealthJob,
    waitVerifyQueue: () => verifyQueueTail,
  };
}

export interface VerifyRoutesDeps {
  store: VerifyJobStore;
  hub: EngineHub;
  sourceHealthStore: ReturnType<typeof createSourceHealthStore>;
  persistSource(id: string): void;
  /** `#954` 撞上 ARM 加固包 ⇒ 自动禁用 + 标注（实现在 `app.ts`，与 `/api/run` 同一份） */
  quarantineArmOnlySource(sourceId: string): boolean;
}

/**
 * 注册 4 段任务路由（顺序 = 原 `app.ts` 行位置，调用点不变）。
 *
 * 注意 `verifyQueueTail` 的读取：`verify-batch` 的同步分支要 `await` 队尾，
 * 而队尾是 store 内部状态 ⇒ 通过 `waitTail()` 暴露，避免把 `let` 变量本身漏出去。
 */
export function registerVerifyRoutes(app: FastifyInstance, deps: VerifyRoutesDeps): void {
  const { store, hub, sourceHealthStore, persistSource, quarantineArmOnlySource } = deps;
  const { enqueueVerifyJob, enqueueHealthJob } = store;

  app.post<{
    Params: { id: string };
    Body: VerifyBody;
  }>(
    '/api/sources/:id/verify',
    async (req, reply) => {
      try {
        const r = await hub.verifySource(req.params.id, verifyOptsFromBody(req.body));
        if (req.body?.markOnError) persistSource(req.params.id); // 打标/清标都落盘
        // `#954` 体检/校验撞上 ARM 加固包 ⇒ 同样自动禁用 + 标注（与 /api/run 一致）
        if (!r.ok && /ARM 加固包|wexguard/i.test(String(r.message ?? ''))) quarantineArmOnlySource(req.params.id);
        /**
         * `#947` **单条「检验」= 单条体检**（用户口径）。旧实现只回报 outcome，不落健康表 ⇒
         * 列表里的五态/质量分不动，用户以为「检验」和「体检」是两码事。
         * 这里与体检任务走**同一个** `sourceHealthStore.apply`，结果一致。
         */
        const health = sourceHealthStore.apply(req.params.id, r);
        return { ...r, health } satisfies VerifyOutcome;
      } catch (e) {
        return reply.code(404).send({ error: String(e instanceof Error ? e.message : e) });
      }
    },
  );

  /**
   * `#695` **流式校验**（全链试跑逐段返回）。
   *
   * 为什么要有它：发现全链实测 10~21s，一次性接口在这段时间里前端只知道「正在跑…」，
   * 用户完全看不出卡在哪一段（`#692`/`#693` 的时间轴是跑完才一次性出现的）。
   * 这里把 `verifySource` 的 `onStage` 回调转成 SSE 帧，前端边跑边渲染。
   *
   * 帧格式（与 `/api/run/stream` 同一套纪律，见那里的长注释）：
   *   `event: log`   → `{ at, msg, level? }`（`#696` 调试信息流，逐行，对齐 Legado `Debug.log`）
   *   `event: stage` → `{ stage, ...VerifyStage }`（每段一帧，顺序即执行顺序）
   *   `event: done`  → 完整 `VerifyOutcome`（末帧必须 `end(frame)`，否则 Windows 下会丢）
   */
  app.post<{
    Params: { id: string };
    Body: VerifyBody;
  }>('/api/sources/:id/verify/stream', async (req, reply) => {
    const res = reply.raw;
    reply.hijack();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.socket?.setNoDelay?.(true);
    const send = (event: string, data: unknown): void => {
      if (res.writableEnded) return;
      const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      if (event === 'done' || event === 'error') {
        res.end(frame);
        return;
      }
      // 配对 cork/uncork：只 write 会被攒批，单调 uncork 会补 0 长度块（客户端提前 EOF）
      res.cork();
      res.write(frame);
      res.uncork();
    };
    /**
     * `#697` 客户端断开（换源/关页/中途取消）⇒ **两层都要停**：
     *  ① 不再往已关闭的 socket 写帧（`aborted`）；
     *  ② `ac.abort()` 把中断信号透传到 `hub.verifySource` → 每次 `run` → `ctx.signal`
     *     ⇒ 在途的抓取/渲染立即停止（`#480` 机制）。
     * 旧实现只有第 ① 层：界面上的「正在跑」停了，引擎却在后台把整条链跑完，
     * 白占流量槽与域名并发（用户实测「切了源，日志里还在跑上一个源的请求」）。
     */
    const ac = new AbortController();
    let aborted = false;
    res.on('close', () => {
      if (res.writableEnded) return;
      aborted = true;
      ac.abort();
    });
    try {
      const outcome = await hub.verifySource(req.params.id, {
        ...verifyOptsFromBody(req.body),
        onStage: (stage, stageResult) => {
          if (aborted) return;
          send('stage', { stage, ...stageResult } satisfies VerifyStage & { stage: string });
        },
        /**
         * `#696` 调试信息流：引擎/门面每写一条回执就推一帧（`event: log`）。
         * 前端按 `at` 自己算 `[mm:ss.mmm]` —— 时间戳在**服务端**打，比前端收到时刻更接近真实间隔。
         */
        onLog: (line) => {
          if (aborted) return;
          send('log', line satisfies VerifyLogLine);
        },
        signal: ac.signal,
      });
      if (req.body?.markOnError) persistSource(req.params.id);
      send('done', outcome);
    } catch (e) {
      send('error', { message: String(e instanceof Error ? e.message : e) });
    }
  });

  /**
   * `#200` 批量校验的**异步任务队列**（参考设置第 5 条：「批量任务必须异步队列，
   * **不占用前端 HTTP 线程**」）。
   *
   * 语义三条：
   *  ① 所有批量校验**串行**（同一时刻只跑一个）—— 批量本身就是「后台」，
   *     再并发叠加只会把出口 IP 打得更凶；
   *  ② `wait=0` ⇒ **立即**返回 `jobId`，前端轮询 `/api/sources/verify-jobs/:id`，
   *     不再让一个 HTTP 连接挂着等几分钟（旧实现就是挂着的）；
   *  ③ 不传 `wait` 时保持**旧行为**（同步等结果），避免破坏既有前端调用。
   */
  app.post<{
    Querystring: { wait?: string };
    Body: { ids?: string[]; limit?: number; concurrency?: number; keyword?: string; kind?: string; markOnError?: boolean; checkDiscoveryDeep?: boolean };
  }>('/api/sources/verify-batch', async (req) => {
    const { ids: explicitIds, limit = 20, concurrency = 3, keyword, kind, markOnError, checkDiscoveryDeep } = req.body ?? {};
    // `#800` 显式 ids：按调用方给的顺序校验（用于「只测这批图片源 / 这批浏览器源」），
    // 不做 dead 跳过（显式点名就是要结果），仍限 200 个防止误传全库。
    const enabledIds = new Set(hub.listSources({ kind, enabled: true }).map((s) => s.id));
    // `B6`：`dead` 且未过跳过期 ⇒ 不再参与体检（3 天后自动回来；`includeDead` 不开放下不给口子）
    const now = Date.now();
    const ids = Array.isArray(explicitIds) && explicitIds.length
      ? explicitIds.filter((id): id is string => typeof id === 'string' && enabledIds.has(id)).slice(0, 200)
      : hub.listSources({ kind, enabled: true })
          .filter((s) => !isSourceHealthDeadActive(sourceHealthStore.get(s.id), now))
          .slice(0, Math.min(200, Math.max(1, limit)))
          .map((s) => s.id);
    if (req.query?.wait === '0') {
      const job = enqueueVerifyJob(ids, { keyword, concurrency, markOnError, checkDiscoveryDeep });
      return { total: ids.length, jobId: job.id, async: true };
    }
    const job = enqueueVerifyJob(ids, { keyword, concurrency, markOnError, checkDiscoveryDeep });
    await store.waitVerifyQueue();
    return { total: ids.length, jobId: job.id, results: job.results, ...(job.error ? { error: job.error } : {}) };
  });

  /* ------------------------------------------------------------------ `B6` 书源体检 */

  /**
   * `B6` **体检任务**（与 `#200` 批量校验共用串行队列，避免两条任务同时把出口 IP 打爆）。
   *
   * 与旧批量校验的关键差异：
   *  ① **可中止**：`abort` 后不再取新条目，在途请求随 `signal` 立即停；**已完成条目保留**；
   *  ② **逐条落结果**：每完成一条立刻算五态/质量分并写 `source-health.json`（中止也不丢）；
   *  ③ **跳过 `dead`**：仍在 3 天跳过期的源默认不进任务，过期后自动回到候选。
   */
  /**
   * 启动体检。`dead` 源默认跳过（3 天跳过期内）；候选按**轮转**抽取（`#1069`）：
   * ①最久没体检的优先（`checkedAt` 升序，从未体检 = 0）→ ②同久按有效质量分升序（差的先查）
   * → ③按 id 兜底。`ids` 显式给定也走同一过滤（除 `includeDead=true`）。
   */
  app.post<{
    Body: HealthCheckOpts;
  }>('/api/sources/health/check', async (req): Promise<HealthCheckStartResult> => {
    const b = req.body ?? {};
    const now = Date.now();
    const explicit = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string' && !!x) : null;
    let pool = hub.listSources({ kind: b.kind, enabled: true });
    if (explicit) {
      const wanted = new Set(explicit);
      pool = pool.filter((s) => wanted.has(s.id));
    }
    if (!b.includeDead) pool = pool.filter((s) => !isSourceHealthDeadActive(sourceHealthStore.get(s.id), now));
    /**
     * `#1069` **轮转**抽样：`checkedAt` 升序优先于质量分（判据与单测在 `health-pick.ts`）。
     *
     * 只按质量分排（旧口径）的副作用：刚被判 34 分的源每轮都排在队首 ⇒ 抽样永远卡在同一批坏源，
     * 后面几百个源永远轮不到（用户实测「前几条总是它们」）。轮转后本轮查过的 `checkedAt` 变新，
     * 下一轮自然轮到别人，一圈走完再回来。
     */
    const limit = Math.max(1, Math.min(200, b.limit ?? 20));
    const ids = pickHealthTargets(pool, (id) => sourceHealthStore.get(id), now, limit).map((s) => s.id);
    const job = enqueueHealthJob(ids, { keyword: b.keyword, concurrency: b.concurrency });
    return { jobId: job.id, total: ids.length, ids };
  });
}
