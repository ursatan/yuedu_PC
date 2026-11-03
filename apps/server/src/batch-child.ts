/**
 * `#746` B1：**批处理子进程入口**（`child_process.fork` 装载）。
 *
 * 职责：在自己的 Node 进程里建一份**同构的 `EngineHub`**，跑源体检 / 静态校验 / 批量校验，
 * 结果经 IPC 回主进程。这样那些「跑源 JS + 同步 HTTP」的重活不再占主线程。
 *
 * ★★ **单写者（B1 版，用户拍板）**：
 *  · 源库用 `SourceDb.openReadOnly()` —— 不建表、不写 schema、不设 WAL；
 *  · `kv.json` 只读（`createFileKeyValueStore` 只读文件到内存），**任何 set/delete 都不落盘**，
 *    而是以 `{t:'kv-write'}` 交回主进程执行；
 *  · 体检快照 / 源标记等结果同样只回主进程，由主进程落盘（`doctor-patrol.json`、`sourceLayer.persist`）。
 *  ⇒ 子进程全程**不写任何 `data/**`**，所以它崩溃/被杀不会留下半截数据。
 *
 * ★ **不搬的东西**（B2 才讨论）：登录窗、验证码、浏览器会话、Cookie 写、源站切换。
 * 本进程**不注入** `webRenderer` / `verificationCode` / `antibotReplay` / Cookie，
 * 因此需要真浏览器的源在批量校验里会按「失败」返回 —— 这是有意的边界，不是 bug。
 */
import path from 'node:path';
import {
  createFileKeyValueStore,
  createWorkerSandboxPool,
  SourceDb,
  type KeyValueStore,
  type ValidationIssue,
} from '@yuedu/core';
import { EngineHub, createVaultStore } from '@yuedu/facade';
import { LegadoEngine } from '@yuedu/engine-legado';
import { MacCmsEngine } from '@yuedu/engine-maccms';
import { RssEngine } from '@yuedu/engine-rss';
import { DemoEngine } from './demo-engine';
import type { BatchJobMessage, BatchPatrolRow } from './batch-protocol';

const DATA_DIR = process.env['YUEDU_DATA_DIR'] ?? path.join(process.cwd(), 'data');
const SOURCE_DB_FILE = process.env['YUEDU_SOURCE_DB'] ?? path.join(DATA_DIR, 'yuedu.db');
const KV_FILE = process.env['YUEDU_KV_FILE'] ?? path.join(DATA_DIR, 'kv.json');

/** 子进程内的批量并发（用户要求「1~2」，默认 2；主进程侧另有串行队列） */
const CONCURRENCY = Math.min(2, Math.max(1, Number(process.env['YUEDU_BATCH_CONCURRENCY'] ?? 2) || 2));

function send(msg: unknown): void {
  try {
    process.send?.(msg);
  } catch {
    /* 主进程已断开（正常退出） */
  }
}
function log(msg: string): void {
  send({ t: 'log', msg });
}

/**
 * 只读存储视图：读走本地内存（来自 `kv.json`），写**只回主进程**。
 * 注意：先在本地 Map 生效（同一子进程内的后续读要能看见），但不触发任何磁盘写。
 */
function readOnlyStore(file: string): KeyValueStore {
  const base = createFileKeyValueStore(file);
  const local = new Map<string, string>();
  return {
    get: async (k) => (local.has(k) ? (local.get(k) as string) : base.get(k)),
    set: async (k, v) => {
      local.set(k, v);
      send({ t: 'kv-write', key: k, value: v });
    },
    delete: async (k) => {
      local.delete(k);
      send({ t: 'kv-write', key: k, value: null });
    },
  };
}

function buildHub(): EngineHub {
  const db = SourceDb.openReadOnly(SOURCE_DB_FILE).db;
  const hub = new EngineHub({
    storage: createVaultStore(readOnlyStore(KV_FILE)),
    // 与主进程同一档：DOM/JS 在 worker 线程里跑（不会反过来抢本进程的主线程）
    sandbox: createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 10_000 }),
    timeoutMs: 60_000,
    ...(Number(process.env.YUEDU_RUN_TIMEOUT_MS) > 0
      ? { runTimeoutMs: Number(process.env.YUEDU_RUN_TIMEOUT_MS) }
      : {}),
  });
  hub.registerEngine(new LegadoEngine());
  hub.registerEngine(new MacCmsEngine());
  hub.registerEngine(new RssEngine());
  // 与主进程同构：演示源是**内存内置**的一条（不在源库里），少注册它会让巡检少 1 源
  hub.registerEngine(new DemoEngine());
  hub.importSource(
    { name: '演示源', kind: 'demo' },
    { id: 'demo', preferred: 'demo', state: { enabled: true, searchEnabled: true, exploreEnabled: true } },
  );
  for (const row of db.loadWithStats().rows) {
    try {
      hub.importSource(row.raw, {
        id: row.id,
        preferred: row.kind,
        state: row.state,
        ...(row.name ? { name: row.name } : {}),
      });
    } catch {
      /* 编译失败的源不拖垮整批（与主进程启动装载同一口径：逐条 try） */
    }
  }
  log(`源库装载完成：${hub.sources.size()} 源（只读 ${path.basename(SOURCE_DB_FILE)}）`);
  return hub;
}

let hubRef: EngineHub | null = null;
function hub(): EngineHub {
  hubRef ??= buildHub();
  return hubRef;
}

/** 读「注释 / 分组」两字段（`verifySources` 的 markOnError 只动这两个） */
function markFieldsOf(ids: string[]): Map<string, { c?: string; g?: string }> {
  const byId = new Map(hub().sources.list().map((s) => [s.id, s]));
  const out = new Map<string, { c?: string; g?: string }>();
  for (const id of ids) {
    const s = byId.get(id);
    if (!s) continue;
    const raw = (s.raw ?? {}) as Record<string, unknown>;
    out.set(id, {
      c: typeof raw['bookSourceComment'] === 'string' ? (raw['bookSourceComment'] as string) : undefined,
      g: typeof raw['bookSourceGroup'] === 'string' ? (raw['bookSourceGroup'] as string) : undefined,
    });
  }
  return out;
}

async function runJob(msg: BatchJobMessage): Promise<unknown> {
  if (msg.kind === 'patrol') {
    // 与主进程的 `collect()` 同形：结构校验（引擎 validate）+ 规则 lint
    const v = hub().validateAll();
    const structById = new Map(v.results.map((r) => [r.id, r.issues as ValidationIssue[]]));
    const rows: BatchPatrolRow[] = hub().sources.list().map((s) => ({
      id: s.id,
      kind: s.kind,
      ...(s.name ? { name: s.name } : {}),
      raw: (s.raw ?? {}) as Record<string, unknown>,
      issues: (structById.get(s.id) ?? []) as unknown[],
    }));
    return rows;
  }
  if (msg.kind === 'validate-all') {
    return hub().validateAll();
  }
  if (msg.kind === 'verify') {
    const p = msg.payload as { ids?: unknown; opts?: { keyword?: string; concurrency?: number; markOnError?: boolean; checkDiscoveryDeep?: boolean } };
    const ids = Array.isArray(p?.ids) ? (p.ids as string[]) : [];
    const opts = { ...(p?.opts ?? {}), concurrency: Math.min(CONCURRENCY, (p?.opts?.concurrency ?? CONCURRENCY) || CONCURRENCY) };
    // 打标只在**本进程内存**里发生（`markOnError`）；真正写库由主进程按 `changed` 回放
    const before = markFieldsOf(ids);
    const results = await hub().verifySources(ids, opts);
    const after = markFieldsOf(ids);
    const changed = ids
      .map((id) => {
        const a = after.get(id);
        const b = before.get(id);
        if (!a) return null;
        if (a.c === b?.c && a.g === b?.g) return null;
        return { id, ...(a.c !== b?.c ? { comment: a.c } : {}), ...(a.g !== b?.g ? { group: a.g } : {}) };
      })
      .filter((x): x is { id: string; comment?: string; group?: string } => x !== null);
    return { results, changed };
  }
  throw new Error(`未知批处理任务：${String((msg as { kind?: unknown }).kind)}`);
}

process.on('message', (raw: unknown) => {
  const msg = raw as BatchJobMessage;
  if (!msg || msg.t !== 'job' || typeof msg.id !== 'string') return;
  const t0 = performance.now();
  void (async () => {
    try {
      const result = await runJob(msg);
      send({ t: 'result', id: msg.id, ok: true, result, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      log(`任务失败 kind=${msg.kind}：${error}`);
      send({ t: 'result', id: msg.id, ok: false, error, ms: Math.round(performance.now() - t0) });
    }
  })();
});

// 主进程断开（正常关停/崩溃）⇒ 本进程跟着退出，不留孤儿
process.on('disconnect', () => process.exit(0));
log(`batch-child ready pid=${process.pid} dataDir=${DATA_DIR} concurrency=${CONCURRENCY}`);
