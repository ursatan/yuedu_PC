/**
 * 跑源路由簇（`/api/run` · `/api/run/stream` · `/api/aggregate/search` · `/api/source-ui/eval`；
 * 批4 C4-11：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（`printRoutes()` 顺序，3 段）：
 *  · `POST /api/run` —— 单源单动作（search/home/category/detail/content/play）+ `#195` 错误带源身份
 *  · `POST /api/source-ui/eval` —— `#583` 源脚本 UI 动作（与 `/api/run` 同级；也是 `sourceIdentity`
 *    的第二个使用点，故与本簇一起搬，避免把一份判据拆到两个文件）
 *  · `POST /api/run/stream` —— `#512` 详情分阶段 SSE（`info` → `done`）
 *  · `POST /api/aggregate/search` —— 多源聚合搜索 SSE（`#292` 断连即 abort 未开始的源）
 *
 * 为什么不一次注册：三者在 `app.ts` 里被「站点定制 / TTS 注册」隔开，集中注册会改变
 * `printRoutes()` 顺序（inject 基线含路由树）。
 *
 * 纪律（这几条是「交互路径不被后台任务拖慢」的判据，不能改）：
 *  · `foregroundGate.enter()` / `leave()` **必须成对**（`/api/run`、`/api/run/stream`、
 *    `/api/aggregate/search` 三条交互路径都登记前台在飞，`/api/proxy` 的图片解密据此让路）；
 *  · `trackStart()` 的 `endTrack` 同理（`#460` 卡死取证：卡死前在飞的是哪个源的哪个动作）；
 *  · `#947` 播前清理（`prePlayPanCleanup`）与 `#954` ARM 加固包降级（`quarantineArmOnlySource`）
 *    由 `app.ts` 注入，仍是同一份实现。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineAction, EngineEvent, UnifiedRequest } from '@yuedu/core';
import { classifyFail, isSourceHealthDeadActive, probeEnter, probeLeave } from '@yuedu/core';
import type { RunErrorPayload, RunRequest, RunResponse } from '@yuedu/core/contract';
import type { EngineHub } from '@yuedu/facade';
import { trackStart } from '../stall-watch';
// `#R36`：源地址可能带 token（`?token=`）⇒ 日志里键名保留、值打码
import { maskUrlQuery } from '../proxy-failure-log';
import { getVerification, openVerification, verificationForSource } from '../verification';
import type { createForegroundGate } from '../foreground-gate';
import type { createSourceHealthStore } from '../source-health';

export interface RunRoutesDeps {
  hub: EngineHub;
  /** `#756` C：前台在飞计数（图片解密让路判据） */
  foregroundGate: ReturnType<typeof createForegroundGate>;
  /** `#495` 客户端身份留痕（有界 Map，超 300 条整体清空） */
  lastClientOf: Map<string, { ua: string; ref: string; act: string; at: number }>;
  /** `#675` 兜底：反爬重放自己开的窗可能没进 `bySource` 索引 */
  lastOpenedVerify: Map<string, { id: string; url: string; phase: string }>;
  /** `#658` 清关指纹（与引擎请求同一份判据） */
  verificationFingerprint(sid: string): Promise<{ ua?: string; acceptLanguage?: string }>;
  /** `B6` `dead` 3 天跳过 */
  sourceHealthStore: ReturnType<typeof createSourceHealthStore>;
  /** `#947` 播前清理（网盘类源 play 之前腾空间） */
  prePlayPanCleanup(sourceId: string): Promise<void>;
  /** `#954` ARM 加固包自动禁用 + 标注 */
  quarantineArmOnlySource(sourceId: string): boolean;
}

export interface RunRoutesHandle {
  registerRun(): void;
  registerRunStream(): void;
  registerAggregate(): void;
}

export function createRunRoutes(app: FastifyInstance, deps: RunRoutesDeps): RunRoutesHandle {
const {
  hub, foregroundGate, lastClientOf, lastOpenedVerify, verificationFingerprint, sourceHealthStore,
  prePlayPanCleanup, quarantineArmOnlySource,
} = deps;

function registerRun(): void {
// 单源单动作（search/home/category/detail/content/play）
/**
 * `#195`：**源的身份信息**（给错误响应与日志用）。
 *
 * 为什么必须带：服务端报错此前只有 `error`，看不出**是哪个源**产生的 ⇒ 排查要靠猜
 * （尤其是聚合搜索/批量跑的时候）。
 *
 * ★ **重名源怎么区分**：唯一键是 **`id`** = `bookSourceUrl` 的规范化形态
 * （`https://<host>` → `https___m.weibo.cn`，即把 `://` 与 `/` 换成 `_`）。
 * 展示名 `bookSourceName` **可以重复**（语料里就有多个同名源），所以定位一律用 `id`。
 */
function sourceIdentity(sourceId: string): { id: string; name: string; url: string } {
  const src = hub.sources.get(sourceId);
  const raw = src?.raw as Record<string, unknown> | undefined;
  return {
    id: sourceId,
    name: String(raw?.['bookSourceName'] ?? src?.name ?? ''),
    url: String(raw?.['bookSourceUrl'] ?? ''),
  };
}

/** `#195` 日志去重（每源每动作只打一次，避免批量跑时刷屏） */
const runErrLogged = new Set<string>();

app.post<{ Body: RunRequest }>(
  '/api/run',
  async (req, reply) => {
    // `#306`：nextUrl 是跨页通道（引擎给的下一页 URL 原样回传），**必须在白名单里**，
    // 否则服务端会静默丢掉它 ⇒ 前端翻页仍走 page+1 重放 ⇒ 这类源永远停在第一页。
    const { sourceId, action, keyword, page, filters, id, extra, nextUrl } = req.body;
    const act = action as EngineAction;
    if (!sourceId || !act) return reply.code(400).send({ error: 'BAD_BODY' });
    const uReq: UnifiedRequest = { action: act, keyword, page, filters, id, extra, nextUrl };
    // `#460`：登记在飞动作 —— 卡死时看门狗会把「卡死前在飞的是哪个源的哪个动作」写进报告
    const endTrack = trackStart(`src:${sourceId} ${act}`);
    /**
     * `#747` **前台在飞计数**：`/api/proxy` 的图片解密（主线程同步 JS）在它 > 0 时会让路。
     * 用户实测「图片请求拖慢目录」的机制就是解密块把目录解析的推进挤掉（见
     * `queuedDecodeImage` 头注的 stall 与受控实验数字）。
     */
    foregroundGate.enter();
    // `#495` 记客户端身份（供 antibot 留痕；Map 有界，防长跑泄漏）
    lastClientOf.set(String(sourceId), {
      ua: String(req.headers['user-agent'] ?? '').slice(0, 70),
      ref: String(req.headers['referer'] ?? req.headers['origin'] ?? '').slice(0, 90),
      act,
      at: Date.now(),
    });
    if (lastClientOf.size > 300) lastClientOf.clear();
    /**
     * `#480`（2026-10-16）**客户端断连 ⇒ abort 引擎**。
     * 用户在 Web 端切源/切分类时前端会 abort 旧请求（#241 abort+seq），但**服务端此前不知道**——
     * 引擎把整条抓取跑完（12s×重试），流量槽/带宽/域名池全被死请求占着 ⇒ 用户日志里
     * 「inflight 4 个 /api/run 互相踩、8s→10s→17s 一路累加」的主因之一。
     * 接法：响应流 close 且**尚未正常写完** ⇒ 客户端已断 ⇒ abort，signal 直达引擎 HttpClient。
     */
    const clientAbort = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) clientAbort.abort();
    });
    /**
     * `#482` **把「需要人工过验证」带回给前端**：antibot-replay 撞 CF 且渲染仍失败时，
     * 服务端已经自动开了内嵌验证会话（见上面 antibotReplay 的说明），这里把会话信息挂在
     * 响应上 ⇒ 前端据此弹浮层（用户在同一只浏览器的画面里点验证），`phase` 变 `cleared` 后自动重试。
     *
     * `#642`（`#11`）**补上缺失的那一跳**：旧实现只转发「**已经存在**的会话」
     * （`verificationForSource`），所以「引擎判定撞了挑战页、但重放闸没开窗」的情况
     * ——典型的 CF 硬拦截页（404 + `Attention Required`）、或开窗本身失败（没找到完整浏览器）
     * ——前端只会看到「列表 0 条」，用户完全不知道是站点没让进门。
     * 现在：引擎把未过盾的挑战页记进 `netChallenge`（见 facade `ChallengeHit`）⇒
     * 这里据此**主动开窗**；开窗失败也留痕（前端退化成一条明确提示，不再是静默空列表）。
     *
     * ★ 只在**确实需要**时挂字段：没有会话、也没有 `netChallenge` 就不动响应形状。
     */
    const pickChallengeHit = (res: unknown): { url: string; via: string } | null => {
      const nc = (res as { netChallenge?: { urls?: unknown; via?: unknown } } | null)?.netChallenge;
      if (!nc || typeof nc !== 'object') return null;
      const urls = Array.isArray(nc.urls) ? nc.urls : [];
      const url = typeof urls[0] === 'string' ? urls[0] : '';
      if (!url) return null;
      return { url, via: String(nc.via ?? '挑战/拦截页') };
    };
    const needVerification = async (res?: unknown) => {
      const sid = String(sourceId ?? '');
      const exist = verificationForSource(sid) ?? (() => {
        /**
         * `#675` 兜底：`verificationForSource` 只查 `bySource` 索引，而**反爬重放自己开的窗**
         * 可能没进索引（会话 failed / 被替换 / 索引被清）⇒ 前端拿不到 sessionId，界面毫无反应。
         * 只要「刚为这个源开过的窗」还没 closed，就照样交回前端（浮层里用户自己能看出死活）。
         */
        const last = lastOpenedVerify.get(sid);
        if (!last) return null;
        const meta = getVerification(last.id);
        if (!meta || meta.phase === 'closed') return null;
        return meta;
      })();
      if (exist) {
        // 诊断用：用户贴「浏览器起来了但界面没反应」时，这一行能说明前端到底有没有拿到会话
        console.warn(`[run] needVerification → 会话 ${exist.id}（${exist.phase}）· ${sid}`);
        return { sessionId: exist.id, url: exist.url, phase: exist.phase };
      }
      const hit = pickChallengeHit(res);
      if (!hit) return undefined;
      try {
        const v = await openVerification({ sourceId: sid, url: hit.url, ...(await verificationFingerprint(sid)) });
        console.warn(`[run] 撞挑战/拦截页（${hit.via}）⇒ 已开内嵌验证窗 ${v.id} · ${sid}`);
        return { sessionId: v.id, url: v.url, phase: v.phase };
      } catch (e) {
        // ⚠️ 不能静默：这是「用户只看到 0 条」的另一半真因（开不出窗就没人告诉他要过验证）
        console.warn(`[run] 撞挑战页但开验证窗失败：${sid} · ${e instanceof Error ? e.message : String(e)}`);
        return undefined;
      }
    };
    try {
      // `#947` 网盘类源**转存前**先清 `/TV`（见 prePlayPanCleanup 头注）
      if (act === 'play') await prePlayPanCleanup(sourceId);
      // ★ P0：返回值形状由契约层 `RunResponse` 保证（引擎结果 ∪ 宿主诊断字段）——
      //   向下改 `toasts`/`netChallenge`/`netTruncated`、向上改前端消费的字段名，这里都会编译报错。
      const r: RunResponse = await hub.run(act, sourceId, uReq, undefined, { signal: clientAbort.signal });
      /**
       * `#956` **引擎把「ARM 加固包」当提示返回而不是抛错**（`{items:[], hint:'jar 搜索失败：该配置的 spider
       * 是 ARM 加固包（wexguard…）'}`）⇒ 之前的 catch 分支永远不触发，自动禁用形同虚设。
       * 这里对「成功但带 ARM 提示」的响应补一次归类，效果与抛错分支一致（禁用 + 标注 + 文案）。
       */
      const armHint = String((r as { hint?: unknown } | null)?.hint ?? '');
      if (/ARM 加固包|wexguard/i.test(armHint) && quarantineArmOnlySource(String(sourceId))) {
        (r as unknown as Record<string, unknown>)['hint'] =
          `${armHint}（已自动禁用该源并标注 ARM不支持：本机为 x86_64，ARM 专用库无法加载）`;
      }
      const need = await needVerification(r);
      // `#482`：这个字段在契约里（`RunDiagnostics.needVerification`），不必再 `as` 硬塞
      if (need) r.needVerification = need;
      return r;
    } catch (e) {
      const detail = (e as { detail?: { input?: unknown; rule?: unknown; cause?: unknown } })?.detail;
      const stack = (e as Error)?.stack ?? '';
      const msg = String(e instanceof Error ? e.message : e);
      // `#954` ARM 加固包 ⇒ 自动禁用 + 标注（不再反复失败）
      const armOnly = /ARM 加固包|wexguard/i.test(msg) ? quarantineArmOnlySource(String(sourceId)) : false;
      // ★ `#195`：错误响应与日志都带上源身份（定位到「哪个源」靠 id，重名也不怕）
      const source = sourceIdentity(sourceId);
      const logKey = `${sourceId}|${act}`;
      if (!runErrLogged.has(logKey)) {
        runErrLogged.add(logKey);
        console.error(`[run] 源 ${source.name || '(无名)'} · id=${source.id}${source.url ? ` · ${maskUrlQuery(String(source.url)).slice(0, 120)}` : ''} · ${act} 失败：${msg}`);
      }
      const need = await needVerification();
      // `satisfies`：失败响应也是契约的一部分（前端 `describeRunError` 按它取值）——
      // 少字段/改字段名在**发送处**就红，而不是等界面只剩「请求失败」。
      return reply.code(502).send({
        error: armOnly ? `${msg}（已自动禁用该源并标注 ARM不支持：本机为 x86_64，ARM 专用库无法加载）` : msg,
        /**
         * `#1030`（P1-2）**失败归因**：`net` / `anti-bot` / `engine` / `rule`。
         * 与 `source-tdd` 的判据同一份（core `classifyFail`）—— 前端/巡检都靠它区分
         * 「站点没让进门」与「源写错」，不然用户会去改一条本来就对的规则。
         */
        failReason: classifyFail(msg),
        source,
        ...(armOnly ? { quarantined: true } : {}),
        // `#482`：失败同样可能只是「还没过 CF」⇒ 带上验证会话，让前端弹浮层而不是干报错
        ...(need ? { needVerification: need } : {}),
        detail: {
          input: detail?.input,
          rule: detail?.rule,
          // 内层异常（引擎包装前的原始错误）的类型+栈：归因「哪一行」靠它，见 engine.ts causeOf
          cause: detail?.cause,
          stack: stack.split('\n').slice(1, 6).join('\n'),
        },
      } satisfies RunErrorPayload);
    } finally {
      foregroundGate.leave();
      endTrack();
    }
  },
);

/**
 * `#583` **源脚本 UI 动作**（Legado 图片选项 `click` / `ruleContent.callBackJs`）。
 *
 * 请求体：
 *  · `{ sourceId, code }` —— 正文里图片选项的 `click` 原文（七猫段评气泡 / 本章说 / 神评）；
 *  · `{ sourceId, event }` —— 详情页「源按钮」：服务端从源 `ruleContent.callBackJs` 取脚本
 *    （前端不需要、也不应该持有源 raw），`event` = `clickCustomButton` / `clickBookName`。
 *
 * 响应：`{ value, browserUrl?, toasts? }` —— `browserUrl` 是脚本里 `java.showBrowser`
 * 记录的面板地址（data URL），前端用页内浏览器打开；`value` 供面板里的 `qmRun` RPC 回填。
 *
 * ⚠️ 这是**本机内部端点**（与 `/api/run` 同级），不做远程来源校验；但脚本长度设上限，
 *    防止前端误把整章正文当 code 发上来。
 */
app.post<{
  Body: {
    sourceId?: string;
    code?: string;
    event?: string;
    bookUrl?: string;
    bookName?: string;
    chapterUrl?: string;
  };
}>('/api/source-ui/eval', async (req, reply) => {
  const b = req.body ?? {};
  const sourceId = String(b.sourceId ?? '').trim();
  if (!sourceId) return reply.code(400).send({ error: 'BAD_BODY' });
  const event = String(b.event ?? '').trim() || undefined;
  let code = String(b.code ?? '').trim();
  if (!code && event) {
    // R117（F-25）：`ruleContent.callBackJs` 在完整 raw 里（lite 版没有 ruleContent）
    const raw = (hub.fullSource(sourceId)?.raw ?? {}) as Record<string, unknown>;
    const rc = (raw['ruleContent'] ?? {}) as Record<string, unknown>;
    code = String(rc['callBackJs'] ?? '').trim();
  }
  if (!code) return reply.code(400).send({ error: 'NO_UI_CODE' });
  if (code.length > 200_000) return reply.code(400).send({ error: 'UI_CODE_TOO_LONG' });
  try {
    return await hub.evalUiAction(sourceId, {
      code,
      ...(event ? { event } : {}),
      ...(b.bookUrl ? { bookUrl: String(b.bookUrl) } : {}),
      ...(b.bookName ? { bookName: String(b.bookName) } : {}),
      ...(b.chapterUrl ? { chapterUrl: String(b.chapterUrl) } : {}),
    });
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    console.error(`[ui] 源 ${sourceIdentity(sourceId).name || '(无名)'} · UI 动作失败：${msg}`);
    return reply.code(502).send({ error: msg, source: sourceIdentity(sourceId) });
  }
});
}

function registerRunStream(): void {
/**
 * `#512` **详情分阶段（SSE）**：`info` 事件先到（书籍信息，无目录），`done` 带完整结果。

 *
 * 用户建议：目录解析最耗时，详情拿到了就该渲染。`engine.detail` 在 info 求值完、
 * 目录开始前回调 `ctx.onPartial` ⇒ 这里立刻推一帧，前端先渲染详情头部，目录随后补齐。
 *
 * 失败语义：`error` 事件带上 `code/message/detail`（与 `/api/run` 的错误形状一致）；
 * 前端收到任何异常都会回退普通 `/api/run`（保留验证重试等既有语义）。
 */
app.post<{ Body: { sourceId: string; action?: string; id?: string } }>('/api/run/stream', async (req, reply) => {
  const { sourceId, action, id } = req.body ?? ({} as { sourceId?: string; action?: string; id?: string });
  if (!sourceId || action !== 'detail' || !id) return reply.code(400).send({ error: 'BAD_BODY' });
  const res = reply.raw;
  reply.hijack();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  const t0 = Date.now();
  /**
   * `#512` **逐帧立即送达，但绝不能调 `flushHeaders()`**（实测踩坑，值得记住）：
   *
   *  · 只 `write` 不处理 ⇒ info 帧被攒到下一次写才发（客户端 1.84s 才收到 350ms 就产生的 info）；
   *  · 加 `flushHeaders()` ⇒ info 立刻到达，**但客户端随后判定 body 结束**：chunked 编码下
   *    `flushHeaders()` 会先写一个 **0 长度 chunk**，而 `0

` 正是「chunked 结束」的信号
   *    ⇒ 客户端读完 info 就 EOF，后面的 done 永远收不到（curl 与 undici 表现一致）。
   *  · 正解 = `setNoDelay(true)`（关 Nagle，小帧不再等合并）+ `write` + `uncork`。
   */
  res.socket?.setNoDelay?.(true);
  if (process.env['YUEDU_SSE_DEBUG']) {
    res.on('close', () => console.log(`[sse] +${Date.now() - t0}ms close ended=${res.writableEnded}`));
    res.on('finish', () => console.log(`[sse] +${Date.now() - t0}ms finish`));
    res.on('error', (e) => console.log(`[sse] error ${String(e)}`));
  }
  const send = (event: string, data: unknown): void => {
    if (res.writableEnded) return;
    if (process.env['YUEDU_SSE_DEBUG']) console.log(`[sse] +${Date.now() - t0}ms ${event}`);
    // `#771`：`done` 帧一次带全量 1000+ 章 ⇒ `JSON.stringify` 是可疑边界
    probeEnter('sse:json');
    let frame = '';
    try {
      frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    } finally {
      probeLeave();
    }
    /**
     * ★ 末帧必须用 `end(frame)`：实测「write(done) 之后紧接 end()」在 Windows/Node 下
     * **会把最后一帧丢掉**（客户端只收到 info，服务端日志却打了 done）。`end(chunk)`
     * 把「写数据」与「关闭」合成一次调用，数据不会随连接关闭丢失。
     */
    if (event === 'done' || event === 'error') {
      probeEnter('sse:end');
      try {
        res.end(frame);
      } finally {
        probeLeave();
      }
      return;
    }
    /**
     * ★ **`cork()` 与 `uncork()` 必须配对**（`#512` 实测结论）：
     *  · 只 `write` ⇒ 帧被 Node 的 cork 缓冲攒着，要等下一次写/end 才发（info 从 374ms 拖到 1.8s）；
     *  · 单调 `uncork()`（未 cork）⇒ chunked 下会补一个 **0 长度块**，`0\r\n\r\n` 即「响应结束」
     *    ⇒ 客户端读完 info 就 EOF，done 永远收不到（curl / undici 表现一致）；
     *  · 配对 `cork→write→uncork` ⇒ 只冲这一个帧，不产生空块。
     */
    res.cork();
    probeEnter('sse:write');
    try {
      res.write(frame);
    } finally {
      probeLeave();
    }
    res.uncork();
  };
  const endTrack = trackStart(`src:${sourceId} detail(stream)`);
  /**
   * `#756` C：流式详情也是**交互**路径 —— 必须登记前台在飞。
   * 漏这条时 `#747` 的图片解密暂停不生效：受控实验里 40 张 300ms 同步解密图把
   * 流式详情从 0.9s 拖到 6.8~8.4s（用户「detail(stream) 8~9s」的观感就是这么来的）。
   */
  foregroundGate.enter();
  try {
    const out = await hub.run(
      'detail',
      sourceId,
      { action: 'detail', id },
      undefined,
      { onPartial: (d) => send('info', d) },
    );
    send('done', out);
  } catch (e) {
    const err = e as { code?: string; message?: string; detail?: unknown };
    send('error', { error: err.code ?? 'DETAIL_FAILED', message: err.message ?? String(e), detail: err.detail });
  } finally {
    foregroundGate.leave();
    endTrack();
    if (!res.writableEnded) res.end();
  }
});
}

function registerAggregate(): void {
// 多源聚合搜索（SSE 逐源流式返回）
app.post<{ Body: { keyword: string; kinds?: string[]; groups?: string[]; limit?: number; concurrency?: number; sourceIds?: string[]; page?: number } }>(
  '/api/aggregate/search',
  async (req, reply) => {
    // `#278` 补传 page：单源自动翻页（loadMoreForSource → fetchPages([sid], cursor+1)）
    // 一直在发 page，但本路由此前没透传 ⇒ 引擎恒搜第 1 页 ⇒ 单源「翻页」拉到的全是
    // 第 1 页的重复数据（135 条 ≈ 20 页 × 第 1 页），dedup 后聚合组数纹丝不动 —— 用户实测主根因
    const { keyword, kinds, groups, limit, concurrency, sourceIds, page } = req.body;
    if (!keyword) return reply.code(400).send({ error: 'KEYWORD_REQUIRED' });

    const res = reply.raw;
    reply.hijack();
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    let closed = false;
    /**
     * `#292` **中止信号**：客户端断开（关弹窗 / 切页 / 网络重置）时 abort，
     * 让 `hub.aggregateSearch` **未开始**的源立刻不搜。
     *
     * 为什么只靠 `closed` 不够：`closed` 只挡住「往响应里写」，`for await` 里 `break`
     * 只是不再消费事件 —— worker 是 `void Promise.all(workers)` 独立起的循环，照旧把队列里
     * 剩下的源全跑完（用户实测：关掉浮层再点另一个源搜索会很卡，就是前一波还在占带宽）。
     */
    const ac = new AbortController();
    res.on('close', () => {
      closed = true;
      ac.abort();
    });
    const send = (ev: EngineEvent) => {
      if (!closed) res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };
    // `#462` 聚合搜索也登记在飞（它并发跑很多源，是「卡住时到底在忙什么」的关键现场）
    const endTrack = trackStart(`aggregate:${String(keyword).slice(0, 60)}`);
    res.on('close', endTrack);
    // `#756` C：聚合搜索是交互路径，图片解密在它跑的时候让路（否则结果解析被同步块挤慢）
    foregroundGate.enter();

    // `B6`：`dead` 且未过 3 天跳过期的源不参与搜索（不占首屏 limit 名额）
    const now = Date.now();
    const skipIds = hub
      .listSources({ enabled: true })
      .filter((s) => isSourceHealthDeadActive(sourceHealthStore.get(s.id), now))
      .map((s) => s.id);
    try {
      for await (const ev of hub.aggregateSearch(keyword, { kinds, groups, limit, concurrency, sourceIds, page, skipIds, signal: ac.signal })) {
        if (closed) break;
        send(ev);
      }
    } catch (e) {
      send({ type: 'trace', sourceId: '-', entry: { stage: 'parse', rule: String(e), at: Date.now() } });
    } finally {
      foregroundGate.leave();
      if (!closed) res.end();
    }
  },
);
}

return { registerRun, registerRunStream, registerAggregate };
}
