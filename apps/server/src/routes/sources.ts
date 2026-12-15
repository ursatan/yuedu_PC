/**
 * 源库路由簇（批4 C4-5：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（按 `printRoutes()` 顺序，9 段）：
 *  · 读：`GET /api/sources` / `GET /api/sources/:id` / `:id/categories(+refresh)`
 *  · 规则：`POST /api/sources/:id/rule/refresh`（`#1087` 在线 JS 规则，手动动作）
 *  · 导入：`POST /api/sources`（`D5` 分片 + jobId 轮询）、`/api/sources/import-preview`、
 *    `/api/sources/import-preview-job/:id`、`/api/sources/import/:jobId`
 *  · 编辑：`POST /api/sources/lint`（`#1019` 体检不保存）、`POST /api/sources/save`、`PUT /api/sources/:id`
 *  · 置顶：`POST /api/sources/:id/order`（`#166`/`#238`）
 *  · 删除：`POST /api/sources/delete`、`DELETE /api/sources/:id`、`restore-removed` /
 *    `clear-removed` / `purge-removed` / `validate-all`
 *  · 源变量：`GET/POST /api/sources/:id/variable`
 *  · 体检与导出：`/api/sources/health/jobs/:id(+cancel)`、`/api/sources/health`、
 *    `/api/sources/verify-jobs/:id`、`/api/sources/export`
 *  · 分享：`POST /api/sources/:id/share-passphrase`（`#208`）
 *
 * 搬移纪律：
 *  · **逐字搬移** —— 判据、状态码、错误码、日志文案、注释全部保留；
 *  · 源库写入路径（`sourceLayer` / `persistSource` / `markSourcesChanged`）**不在本文件重建**，
 *    一律用 `app.ts` 注入的同一实现；
 *  · 批处理子进程（`YUEDU_BATCH_PROCESS`）与 `batchRunner.run('validate-all')` 原样调用，
 *    `=0` 回落同进程的路径不变；
 *  · 置顶名单 `pinState` 与体检/校验 job 表是**活状态**（`let` / `Map`，声明在 `app.ts` 更靠后），
 *    这里用取用函数延迟取值，避免 TDZ，也保证与 `app.ts` 其它路由看到同一份实例。
 *
 * 为什么是 9 段而不是一次注册：这一簇在 `app.ts` 里**本来就被其它簇隔开**
 * （登录窗 / verify / sessions / 站点定制各自夹在中间），集中注册会让 `printRoutes()` 顺序变化。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { EngineHub, ImportFormatHint } from '@yuedu/facade';
import { parseImportText } from '@yuedu/facade';
import type {
  HealthJob, ImportInput, ImportPreviewJob, SharePassphraseErrorPayload, SharePassphraseResult,
  SourceImportPreviewResponse, SourceImportResult, SourceImportStartAck, SourceImportJobProgress,
  SourceImportLivePlaylist, SourceInfo, SourcesPayload,
} from '@yuedu/core/contract';
import { lintSource, sourceKindOf } from '@yuedu/core';
import { hydrateOnlineJsRows, refreshOnlineJsRule } from '../tvbox-online-js';
import { parseLivePlaylist } from '../live-playlist';
import { runImportInChunks } from '../import-job';
import type { SourceDbLayer } from '../source-db';
import { batchProcessEnabled, type BatchRunner } from '../batch-runner';
import type { createSourceHealthStore } from '../source-health';
import type { createLiveStore } from '../live-store';
import { shareSource } from '../share-direct-link';

/** 体检 job 的最小视图（真实类型 `HealthJobInternal` 是 `app.ts` 的生产端状态） */
export interface HealthJobView {
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error';
  endedAt?: number;
  ac: { abort(): void };
}

/** 批量校验 job 的只读视图（真实类型 `VerifyJob` 在 `app.ts`） */
export interface VerifyJobView {
  id: string;
  state: 'queued' | 'running' | 'done' | 'error';
  total: number;
  done: number;
  results: unknown[];
  error?: string;
  startedAt: number;
  endedAt?: number;
}

/** 置顶名单（`#238`）：数组顺序 = 置顶先后，`saved` = 置顶前的 `customOrder` */
export interface PinStateView {
  ids: string[];
  saved: Record<string, number>;
}

export type ImportInputResult =
  | { ok: true; text: string; note?: string }
  | { ok: false; error: string; navCandidates?: string[] };

export interface SourceRoutesDeps {
  hub: EngineHub;
  sourceLayer: SourceDbLayer;
  batchRunner: BatchRunner;
  sourceHealthStore: ReturnType<typeof createSourceHealthStore>;
  liveStore: ReturnType<typeof createLiveStore>;
  /** `#1087` 在线 JS 规则的落盘目录（`<DATA_DIR>/spiders`） */
  spidersDir: string;
  /** 源落库（唯一实现） */
  persistSource(id: string): void;
  /** 源变更广播（唯一实现） */
  markSourcesChanged(reason: string): void;
  /** 源列表投影（唯一实现） */
  publicSource(s: ReturnType<EngineHub['listSources']>[number]): SourceInfo;
  /** `#1018` 在线规则缓存回收 */
  pruneSpiders(reason: string): void;
  /** `#914` 导入来源标签 */
  importSourceLabel(body: { text?: string; url?: string; sourceName?: string } | undefined): string | undefined;
  /** `#920` 直播源显示名 */
  liveSourceName(label: string | undefined, url?: string): string;
  /** 导入入参解析（text 优先 / url 抓取；含 TVBox 多仓展开） */
  resolveImportInput(
    body: { text?: string; url?: string } | undefined,
    onProgress?: (p: { fetched: number; declared: number; depth: number }) => void,
  ): Promise<ImportInputResult>;
  /** `#1028` 直播物料预览 */
  livePreviewOf(text: string, base?: { format?: string; name?: string }): SourceImportLivePlaylist;
  /** `#647` 保存源（含 `#1050` id 迁移） */
  replaceSourceById(id: string, raw: unknown, reply: FastifyReply, opts?: { migrateId?: boolean }): Promise<unknown>;
  /** `#647` 删除源（回收站 + 运行时数据清理） */
  removeSourceById(id: string, reply: FastifyReply): Promise<unknown>;
  /** `#238` 置顶名单（活状态，可能被 loadPins() 整体替换 ⇒ 每次取新引用） */
  getPinState(): PinStateView;
  savePins(): void;
  isPinned(id: string): boolean;
  applyPinOrder(): Promise<void>;
  /** 批量校验 job 表（活状态，声明在 app.ts 更靠后） */
  getVerifyJobs(): Map<string, VerifyJobView>;
  /** 体检 job 表（活状态，声明在 app.ts 更靠后） */
  getHealthJobs(): Map<string, HealthJobView>;
  publicHealthJob(job: HealthJobView): HealthJob;
  /** `#208` 源分享的直链上传配置（声明在 app.ts 更靠后） */
  getShareDlConfig(): Parameters<typeof shareSource>[1];
}

export interface SourceRoutesHandle {
  registerSourceList(): void;
  registerSourceRuleRefresh(): void;
  registerSourceImport(): void;
  registerSourceEdit(): void;
  registerSourceOrder(): void;
  registerSourceRemove(): void;
  registerSourceVariable(): void;
  registerSourceHealth(): void;
  registerSourceShare(): void;
}

export function createSourceRoutes(app: FastifyInstance, deps: SourceRoutesDeps): SourceRoutesHandle {
const {
  hub, sourceLayer, batchRunner, sourceHealthStore, liveStore, spidersDir: SPIDERS_DIR,
  persistSource, markSourcesChanged, publicSource, pruneSpiders, importSourceLabel, liveSourceName,
  resolveImportInput, livePreviewOf, replaceSourceById, removeSourceById, getPinState, savePins, isPinned,
  applyPinOrder, getVerifyJobs, getHealthJobs, publicHealthJob, getShareDlConfig,
} = deps;

function registerSourceList(): void {
app.get('/api/sources', async (req): Promise<SourcesPayload & { total: number }> => {
  const q = req.query as { kind?: string; enabled?: string };
  const list = hub.listSources({
    kind: q.kind,
    enabled: q.enabled === undefined ? undefined : q.enabled === 'true',
  });
  // removed：回收站里的 id（可一键恢复）
  // trash（`#645`/`#651`）：回收站清单 —— 名字/删除时间都在库里，不再需要「从磁盘文件现读」
  const trash = sourceLayer.trashList();
  return { total: list.length, sources: list.map(publicSource), removed: sourceLayer.removedIds(), trash };
});

// 取单个源（含原始配置，供编辑）
app.get<{ Params: { id: string } }>('/api/sources/:id', async (req, reply) => {
  const s = hub.sources.get(req.params.id);
  if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  return { ...publicSource(s), raw: s.raw };
});

/**
 * `#653` **CMS 分类（本地缓存）**。
 *
 * 用户要求：分类名 + URL 自动生成后就记下来，之后加载本地；只有「刷新分类」才重拉。
 * 实现：缓存放在引擎里（hub 的持久 KV，键 `cms:cats:<sourceId>`），这里只做两个薄接口：
 *  · `GET  /api/sources/:id/categories`          → 命中缓存就**不发网络请求**（除了首页推荐位）；
 *  · `POST /api/sources/:id/categories/refresh`  → 强制重拉并覆盖缓存。
 *
 * 为什么不复用 `/api/run`：那条路径会把整份 `UnifiedListResult`（含推荐位）回给前端，
 * 而工坊/发现页这里只关心「分类清单」；单独收口后也不会跟播放/搜索的埋点混在一起。
 */
async function cmsCategoriesFor(id: string, refresh: boolean): Promise<{ count: number; items: Array<{ label: string; typeId: string }> } | null> {
  const src = hub.sources.get(id);
  if (!src) return null;
  if (src.kind !== 'maccms') throw new Error('ONLY_CMS');
  const res = (await hub.run('home', id, {
    action: 'home',
    // `categoriesOnly`：只回答「分类有哪些」，不抓推荐位 ⇒ 命中缓存时**零网络**
    extra: { categoriesOnly: true, ...(refresh ? { refreshCategories: true } : {}) },
  })) as { filters?: Array<{ key: string; options: Array<{ name: string; value: string }> }> };
  const opts = (res.filters ?? []).find((f) => f.key === 't')?.options ?? [];
  return { count: opts.length, items: opts.map((o) => ({ label: o.name, typeId: o.value })) };
}

app.get<{ Params: { id: string } }>('/api/sources/:id/categories', async (req, reply) => {
  try {
    const r = await cmsCategoriesFor(req.params.id, false);
    if (!r) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return reply.code(msg === 'ONLY_CMS' ? 400 : 502).send({ error: msg });
  }
});

app.post<{ Params: { id: string } }>('/api/sources/:id/categories/refresh', async (req, reply) => {
  try {
    const r = await cmsCategoriesFor(req.params.id, true);
    if (!r) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return reply.code(msg === 'ONLY_CMS' ? 400 : 502).send({ error: msg });
  }
});

}


function registerSourceRuleRefresh(): void {
/**
 * `#1087` **刷新在线 JS 规则**（用户手动动作，绝不自动）。
 *
 * 判据：`api`/`ext` 里有 http(s) 的 `.js`（`onlineJsRuleSource`）。重新下载后：
 *  · 正文写进 `raw._ruleText`（引擎 `compile()` 直接读它）；
 *  · 元数据 `_ruleUrl/_ruleSha256/_ruleBytes/_ruleAt` 一并更新；
 *  · 内容寻址缓存落 `DATA_DIR/spiders/<sha>.js`，旧文件不删（同一 sha 可能被别的源引用）。
 *
 * `changed=false` 表示远端内容与本地一致（只刷新了时间戳），前端可提示「已是最新」。
 */
app.post<{ Params: { id: string } }>('/api/sources/:id/rule/refresh', async (req, reply) => {
  const src = hub.sources.get(req.params.id);
  if (!src) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const r = await refreshOnlineJsRule(src.raw, {
    dir: SPIDERS_DIR,
    onLog: (m) => app.log.info(m),
  });
  if (!r.ok) return reply.code(400).send({ error: r.error });
  hub.replaceSource(req.params.id, r.raw);
  persistSource(req.params.id);
  pruneSpiders('刷新规则');
  app.log.info(`[spider] 已刷新规则 ${req.params.id}（${r.url}，${r.bytes}B，changed=${r.changed}）`);
  return {
    ok: true,
    url: r.url,
    bytes: r.bytes,
    changed: r.changed,
    sha256: String(r.raw['_ruleSha256'] ?? ''),
  };
});

// 导入一个新源（Web 粘贴 JSON 导入；?preferred= 指定引擎，缺省自动识别）
// 支持粘贴整个合集（数组）→ 批量导入，返回 {imported, failed, results}
app.post<{ Querystring: { preferred?: string } }>('/api/sources', async (req, reply) => {
  try {
    const body = req.body as unknown;
    const preferred = req.query.preferred;
    const opts = preferred ? { preferred } : {};
    if (Array.isArray(body)) {
      const results: Array<{ ok: boolean; name?: string; id?: string; error?: string }> = [];
      let imported = 0;
      for (const raw of body) {
        try {
          const r = hub.importSource(raw, opts);
          imported++;
          sourceLayer.remember(r.id); // 落库（重启不丢）
          results.push({ ok: true, id: r.id, name: r.name });
        } catch (e) {
          results.push({ ok: false, name: String((raw as Record<string, unknown>)?.['bookSourceName'] ?? ''), error: String(e instanceof Error ? e.message : e).slice(0, 120) });
        }
      }
      sourceLayer.persist();
      return { imported, failed: body.length - imported, results };
    }
    if (!body || typeof body !== 'object') return reply.code(400).send({ error: 'BAD_BODY' });
    const r = hub.importSource(body, opts);
    sourceLayer.remember(r.id);
    sourceLayer.persist();
    return { ...r, state: undefined };
  } catch (e) {
    return reply.code(400).send({ error: String(e instanceof Error ? e.message : e) });
  }
});

// ---------------------------------------------------------------------------
// 导入源：格式识别 + 预览 + 提交（粘贴文本 / 上传文件内容 / URL 抓取）
// ---------------------------------------------------------------------------
// 解析与格式识别都在 @yuedu/facade 的 importer（纯函数，可单测）；这里只做「取文本」。
// URL 导入由**服务端**抓取：绕开浏览器 CORS，且源站各类防盗链也能带上 UA。

}


function registerSourceImport(): void {
/**
 * `D5` **导入进度通道**（jobId 轮询）。
 *
 * 为什么需要：上千条合集一次同步入库会把事件循环占死，前端只能干等；分片 + job 之后，
 * `GET /api/sources/import/:jobId` 能拿到 `{done,total,failed[],stage}`。
 * 旧协议（不传 `async`）**保持原样同步返回**，避免破坏既有调用方。
 */
interface ImportJobRecord {
  id: string;
  state: 'running' | 'done' | 'error';
  stage: 'import' | 'persist' | 'done';
  total: number;
  done: number;
  failed: Array<{ index: number; id?: string; name?: string; error: string }>;
  startedAt: number;
  endedAt?: number;
  error?: string;
  /** 最终结果（`D5` 轮询完成时下发）—— 形状与同步路径完全一致（契约 `SourceImportResult`） */
  result?: SourceImportResult;
}
let importJobSeq = 0;
const importJobs = new Map<string, ImportJobRecord>();

/** 只留最近 30 个 job（前端轮询拿到 `done/error` 后就不再需要） */
function pruneImportJobs(): void {
  if (importJobs.size <= 30) return;
  for (const [id, job] of importJobs) {
    if (importJobs.size <= 20) break;
    if (job.state !== 'running') importJobs.delete(id);
  }
}

/** 导入预览：识别格式 / 解析条数 / 新增·重复·错误统计（**不写任何状态**） */
app.post<{ Body: { text?: string; url?: string; format?: string; defaultGroup?: string; sourceName?: string } }>(
  '/api/sources/import-preview',
  async (req, reply) => {
    const got = await resolveImportInput(req.body);
    if (!got.ok) {
      // `#891` 导航页候选：前端渲染成可点击的线路卡片
      return reply.code(400).send({ error: got.error, ...(got.navCandidates ? { navCandidates: got.navCandidates } : {}) });
    }
    // previewImport 内部只解析一次（含采样编译），preview 已带 rowCount；rows 不下发以控体积
    const preview = hub.previewImport(got.text, {
      format: (req.body?.format ?? 'auto') as ImportFormatHint,
      defaultGroup: req.body?.defaultGroup,
      sourceLabel: importSourceLabel(req.body),
      ...(req.body?.sourceName ? { sourceName: req.body.sourceName } : {}),
    });
    const noteParts = [preview.note, got.note].filter((x): x is string => !!x);
    // P0：响应用契约 `SourceImportPreviewResponse` 标注（前端 `importPreview()` 是同一份）
    const out: SourceImportPreviewResponse = {
      ...preview,
      ...(preview.format === 'live' && preview.live ? { live: livePreviewOf(got.text, preview.live) } : {}),
      bytes: Buffer.byteLength(got.text, 'utf-8'),
      ...(noteParts.length ? { note: noteParts.join('；') } : {}),
    };
    return out;
  },
);

/**
 * 导入预览的**带进度**版本（`#891`）。
 *
 * 为什么需要：一条多仓展开实测 **97.6 秒**（拾光多仓 16/54 子仓、2252 站），
 * 同步 POST 只能让前端干等，用户分不清「在跑」和「卡死」。
 * 这里把展开进度（已抓/已知子仓数）暴露出来，前端轮询即可显示 n/m。
 *
 * 形态对齐既有的 `importJobs`：POST 建 job → GET 轮询；**不写任何持久状态**。
 */
interface PreviewJobRecord {
  id: string;
  state: 'running' | 'done' | 'error';
  /** running 时细分阶段：expand（多仓展开）→ parse（解析+采样编译） */
  stage: 'expand' | 'parse' | 'done';
  fetched: number;
  declared: number;
  depth: number;
  startedAt: number;
  /** 解析完成后的预览（与 `/api/sources/import-preview` 同一个形状） */
  preview?: SourceImportPreviewResponse;
  error?: string;
}

let previewJobSeq = 0;
const previewJobs = new Map<string, PreviewJobRecord>();

function prunePreviewJobs(): void {
  if (previewJobs.size <= 20) return;
  for (const [id, job] of previewJobs) {
    if (previewJobs.size <= 12) break;
    if (job.state !== 'running') previewJobs.delete(id);
  }
}

app.post<{ Body: ImportInput }>(
  '/api/sources/import-preview-job',
  async (req) => {
    const id = `pv${++previewJobSeq}`;
    const rec: PreviewJobRecord = {
      id, state: 'running', stage: 'expand', fetched: 0, declared: 0, depth: 0, startedAt: Date.now(),
    };
    previewJobs.set(id, rec);
    prunePreviewJobs();

    // 不 await：立即返回 id，展开过程在后台推进
    void (async () => {
      try {
        const got = await resolveImportInput(req.body, (pr) => {
          rec.fetched = pr.fetched;
          rec.declared = pr.declared;
          rec.depth = pr.depth;
        });
        if (!got.ok) { rec.state = 'error'; rec.error = got.error; return; }
        rec.stage = 'parse';
        const preview = hub.previewImport(got.text, {
          format: (req.body?.format ?? 'auto') as ImportFormatHint,
          defaultGroup: req.body?.defaultGroup,
          sourceLabel: importSourceLabel(req.body),
          ...(req.body?.sourceName ? { sourceName: req.body.sourceName } : {}),
        });
        const noteParts = [preview.note, got.note].filter((x): x is string => !!x);
        rec.preview = {
          ...preview,
          ...(preview.format === 'live' && preview.live ? { live: livePreviewOf(got.text, preview.live) } : {}),
          bytes: Buffer.byteLength(got.text, 'utf-8'),
          ...(noteParts.length ? { note: noteParts.join('；') } : {}),
        };
        rec.stage = 'done';
        rec.state = 'done';
      } catch (e) {
        rec.state = 'error';
        rec.error = e instanceof Error ? e.message : String(e);
      }
    })();

    return { id };
  },
);

app.get<{ Params: { id: string } }>('/api/sources/import-preview-job/:id', async (req, reply) => {
  const job = previewJobs.get(req.params.id);
  if (!job) return reply.code(404).send({ error: '未知的预览任务' });
  return {
    id: job.id,
    state: job.state,
    stage: job.stage,
    fetched: job.fetched,
    declared: job.declared,
    depth: job.depth,
    elapsedMs: Date.now() - job.startedAt,
    ...(job.preview !== undefined ? { preview: job.preview } : {}),
    ...(job.error !== undefined ? { error: job.error } : {}),
  } satisfies ImportPreviewJob;
});

/** 导入提交：重新解析同一份文本后入库，结果即最终结果（新增/覆盖/跳过/失败） */
app.post<{
  Body: ImportInput & {
    dedupe?: 'skip' | 'overwrite';
    /** `#920` 直播清单文件名（导入源时作为来源标签） */
    sourceName?: string;
    /**
     * `#351` 自选导入：只处理**解析结果里这些下标**的行（预览页复选框选中的行）。
     * 不传 = 全量。★ 用下标不用 id —— 同一份文本里可以有两条同 id 的源（合集文件常见），
     * 用 id 当键两行会联动，用户没法只留其中一条。
     */
    selectedRows?: number[];
    /**
     * `D5` 进度通道：`true` ⇒ 立即返回 `{jobId,total}`，之后轮询
     * `GET /api/sources/import/:jobId`。不传 = 原有同步协议。
     */
    async?: boolean;
  };
}>('/api/sources/import', async (req, reply) => {
  const got = await resolveImportInput(req.body);
  if (!got.ok) return reply.code(400).send({ error: got.error });
  const format = (req.body?.format ?? 'auto') as ImportFormatHint;
  const defaultGroup = req.body?.defaultGroup;
  const selectedRows = Array.isArray(req.body?.selectedRows) ? req.body.selectedRows : undefined;
  const parsed = parseImportText(got.text, {
    format,
    defaultGroup,
    sourceLabel: importSourceLabel(req.body),
    ...(req.body?.sourceName ? { sourceName: req.body.sourceName } : {}),
  });
  /**
   * `#1087` 在线 JS 蜘蛛：导入这一刻把 `api`/`ext` 指向的规则下载下来（落 `DATA_DIR/spiders/<sha>.js`，
   * 并把正文写进 `_ruleText`）。**失败不阻断导入**：那条源照常入库，错误进 `parseErrors` 让用户看见；
   * 之后可在源管理里点「刷新规则」重试。
   */
  const hydrate = await hydrateOnlineJsRows(parsed.rows, {
    dir: SPIDERS_DIR,
    ...(selectedRows ? { onlyIndexes: new Set(selectedRows) } : {}),
    onLog: (m) => app.log.info(m),
  });
  parsed.rows = hydrate.rows;
  for (const f of hydrate.failed) {
    parsed.errors.push({
      index: parsed.errors.length + 1,
      reason: `「${f.name}」在线规则下载失败（${f.url}）：${f.error}`,
    });
  }
  /** `#920` 单一直播清单：不经源库，直接落成一条直播源 */
  const livePlaylist = parsed.format === 'live' && parsed.live ? parseLivePlaylist(got.text) : undefined;
  if (parsed.format === 'live' && parsed.live && !livePlaylist?.total) {
    return reply.code(400).send({ error: '直播清单里没有可用频道（只支持 http(s) 频道地址）' });
  }
  const saveLive = () => {
    if (!livePlaylist) return undefined;
    return liveStore.saveLocal({
      name: liveSourceName(importSourceLabel(req.body), req.body?.url),
      text: got.text,
      format: livePlaylist.format,
      ...(defaultGroup ? { group: defaultGroup } : {}),
      ...(req.body?.sourceName ? { sourceName: req.body.sourceName } : {}),
    });
  };
  if (req.body?.async === true) {
    // ---- `D5` 异步 job：立即返回 jobId，后台分片入库 ----
    const total = livePlaylist
      ? 1
      : selectedRows
        ? new Set(selectedRows.filter((i) => Number.isInteger(i) && i >= 0 && i < parsed.rows.length)).size
        : parsed.rows.length;
    const job: ImportJobRecord = {
      id: `imp-${Date.now().toString(36)}-${++importJobSeq}`,
      state: 'running', stage: 'import', total, done: 0, failed: [], startedAt: Date.now(),
    };
    importJobs.set(job.id, job);
    pruneImportJobs();
    void (async () => {
      try {
        if (livePlaylist) {
          const saved = saveLive();
          if (!saved) throw new Error('直播清单解析结果为空');
          job.done = 1;
          job.total = 1;
          job.stage = 'persist';
          job.result = {
            format: 'live',
            parsedTotal: 1,
            parseErrors: [],
            inserted: saved.added ? 1 : 0,
            updated: saved.added ? 0 : 1,
            skipped: 0,
            failed: 0,
            results: [],
            live: {
              id: saved.record.id,
              name: saved.record.name,
              added: saved.added,
              total: livePlaylist.total,
              groups: livePlaylist.groups.length,
            },
          };
          job.stage = 'done';
          job.state = 'done';
          job.endedAt = Date.now();
          return;
        }
        const out = await runImportInChunks({
          rows: parsed.rows,
          ...(selectedRows ? { selectedRows } : {}),
          dedupe: req.body?.dedupe ?? 'skip',
          importer: (rows, opts) => hub.importRows(rows, opts),
          onProgress: (p) => {
            job.done = p.done;
            job.total = p.total;
            job.failed = p.failed;
            job.stage = p.stage;
          },
        });
        job.done = out.done;
        job.total = out.total;
        job.failed = out.failed;
        job.stage = 'persist';
        // 与同步路径同一套落盘纪律：先收集、再一次事务写、等落盘完成
        for (const r of out.results) {
          if (!r.ok || r.action === 'skipped') continue;
          sourceLayer.remember(r.id);
        }
        sourceLayer.persist();
        await sourceLayer.whenIdle();
        markSourcesChanged('导入源');
        pruneSpiders('导入源');
        const lives = parsed.lives?.length ? liveStore.applyImported(parsed.lives) : undefined;
        job.result = {
          format: parsed.format,
          parsedTotal: parsed.parsedTotal,
          parseErrors: parsed.errors,
          inserted: out.inserted,
          updated: out.updated,
          // `#941` 解析阶段跳过的 ARM Guard 源也算总 skipped（原因在 parseErrors 里）
          skipped: out.skipped + (parsed.skipped ?? 0),
          failed: out.failedCount,
          results: out.results,
          ...(lives ? { lives } : {}),
        };
        job.stage = 'done';
        job.state = 'done';
        job.endedAt = Date.now();
      } catch (e) {
        job.error = String(e instanceof Error ? e.message : e).slice(0, 300);
        job.state = 'error';
        job.stage = 'done';
        job.endedAt = Date.now();
      }
    })();
    return reply.code(202).send({ jobId: job.id, total } satisfies SourceImportStartAck);
  }
  if (livePlaylist) {
    const saved = saveLive();
    if (!saved) throw new Error('直播清单解析结果为空');
    const liveResult: SourceImportResult = {
      format: 'live',
      parsedTotal: 1,
      parseErrors: [],
      inserted: saved.added ? 1 : 0,
      updated: saved.added ? 0 : 1,
      skipped: 0,
      failed: 0,
      results: [],
      live: {
        id: saved.record.id,
        name: saved.record.name,
        added: saved.added,
        total: livePlaylist.total,
        groups: livePlaylist.groups.length,
      },
    };
    return liveResult;
  }
  const res = hub.importRows(parsed.rows, {
    dedupe: req.body?.dedupe ?? 'skip',
    ...(selectedRows ? { onlyIndexes: selectedRows } : {}),
  });
  /**
   * `#507` 的老坑（「导入成功但重启即丢，回到旧版」）在 `#651` 之后**结构性消失**：
   * 旧实现要分两条路落盘（文件源写回同名文件 / 用户源进 JSON 覆盖层），漏一条就丢；
   * 现在只有一条路 —— 整行写进 `sources` 表，`dedupe: overwrite` 与否都一样。
   *
   * 仍然保留「先收集、再一次事务写」：批量导入 2000 条时逐条提交会慢一个数量级。
   */
  for (const r of res.results) {
    if (!r.ok || r.action === 'skipped') continue;
    sourceLayer.remember(r.id);
  }
  sourceLayer.persist();
  // 等落盘完成再响应：否则「导入成功」的提示与磁盘状态不一致（用户重启即丢）
  await sourceLayer.whenIdle();
  markSourcesChanged('导入源');
  pruneSpiders('导入源');
  const lives = parsed.lives?.length ? liveStore.applyImported(parsed.lives) : undefined;
  // P0：同步路径与异步 job 用**同一个**结果形状（契约 `SourceImportResult`）
  const out: SourceImportResult = {
    format: parsed.format,
    parsedTotal: parsed.parsedTotal,
    parseErrors: parsed.errors,
    ...(lives ? { lives } : {}),
    ...res,
    // `#941` 解析阶段跳过的 ARM Guard 源也算总 skipped（原因在 parseErrors 里）
    skipped: res.skipped + (parsed.skipped ?? 0),
  };
  return out;
});

/** `D5` 导入进度轮询：`{done,total,failed[],stage}`；完成时附最终结果 `result`。 */
app.get<{ Params: { jobId: string } }>('/api/sources/import/:jobId', async (req, reply) => {
  const job = importJobs.get(req.params.jobId);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  const out: SourceImportJobProgress = {
    id: job.id,
    state: job.state,
    stage: job.stage,
    done: job.done,
    total: job.total,
    failed: job.failed,
    elapsedMs: Date.now() - job.startedAt,
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
  return out;
});

}


function registerSourceEdit(): void {
/**
 * `#1019` **体检但不保存**（工坊面板/命令行共用）：`POST /api/sources/lint { raw }`。
 * 纯计算，不读网络、不写库（判据在 core，CLI 的 `--db` 版本与本接口同源）。
 */
app.post<{ Body: { raw?: unknown } }>('/api/sources/lint', async (req, reply) => {
  const raw = req.body?.raw;
  if (!raw || typeof raw !== 'object') return reply.code(400).send({ error: 'BAD_BODY' });
  try {
    return { findings: lintSource(raw as Record<string, unknown>, sourceKindOf(raw as Record<string, unknown>)) };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** `#647` 保存源（body 版）：`POST /api/sources/save { id, raw }`。`#1050` `migrateId` 见 `migrateSourceId`。 */
app.post<{ Body: { id?: string; raw?: unknown; migrateId?: boolean } }>('/api/sources/save', async (req, reply) => {
  const id = String(req.body?.id ?? '');
  const raw = req.body?.raw;
  if (!id) return reply.code(400).send({ error: 'ID_REQUIRED' });
  if (!raw || typeof raw !== 'object') return reply.code(400).send({ error: 'BAD_BODY' });
  return replaceSourceById(id, raw, reply, { migrateId: req.body?.migrateId === true });
});

/**
 * `#647` 路径版（保留兼容）。
 *
 * ⚠️ `#1050` 的 `migrateId` 走**查询参数**而不是 body：本路由的 body 就是源 raw 本身，
 * 往 body 里加一个 `migrateId` 会把它写进源规则里（污染用户数据）。
 */
app.put<{ Params: { id: string }; Querystring: { migrateId?: string } }>('/api/sources/:id', async (req, reply) => {
  const raw = req.body as unknown;
  if (!raw || typeof raw !== 'object') return reply.code(400).send({ error: 'BAD_BODY' });
  return replaceSourceById(req.params.id, raw, reply, { migrateId: req.query?.migrateId === '1' || req.query?.migrateId === 'true' });
});

}


function registerSourceOrder(): void {
app.post<{ Params: { id: string }; Body: { position?: 'top' | 'bottom' | 'reset' } }>(
  '/api/sources/:id/order',
  async (req, reply) => {
    const s = hub.sources.get(req.params.id);
    if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    const raw0 = s.raw as Record<string, unknown>;
    const id = req.params.id;
    const position = req.body?.position ?? 'top';

    if (position === 'reset') {
      // 取消置顶 ⇒ 排回**置顶前**的位置（`pinState.saved` 里有精确原值）
      getPinState().ids = getPinState().ids.filter((x) => x !== id);
      const back = getPinState().saved[id];
      delete getPinState().saved[id];
      raw0['customOrder'] = typeof back === 'number' && Number.isFinite(back) ? back : 0;
      persistSource(id);
      savePins();
      // 名单变短 ⇒ 其余置顶源的 customOrder 要重排（否则中间会留一个空档）
      await applyPinOrder();
      return { ok: true, id, position: 'reset', customOrder: raw0['customOrder'], pinned: getPinState().ids, approximated: typeof back !== 'number' };
    }

    if (position === 'bottom') {
      // 置底 = 退出置顶名单 + 拿到全局 max+1（与 `#166` 原语义一致）
      getPinState().ids = getPinState().ids.filter((x) => x !== id);
      delete getPinState().saved[id];
      const maxOrder = Math.max(
        0,
        ...hub
          .listSources()
          .map((x) => Number((x.raw as Record<string, unknown>)['customOrder'] ?? 0))
          .filter((n2) => Number.isFinite(n2)),
      );
      raw0['customOrder'] = maxOrder + 1;
      persistSource(id);
      savePins();
      await applyPinOrder();
      return { ok: true, id, position, customOrder: raw0['customOrder'], pinned: getPinState().ids };
    }

    // ★ 置顶：记住原值（只在第一次置顶时记）→ 提到名单最前 → 重排
    if (!isPinned(id)) {
      const cur = Number(raw0['customOrder'] ?? 0);
      if (Number.isFinite(cur)) getPinState().saved[id] = cur;
    }
    getPinState().ids = [id, ...getPinState().ids.filter((x) => x !== id)];
    savePins();
    await applyPinOrder();
    return { ok: true, id, position: 'top', customOrder: Number(raw0['customOrder'] ?? 0), pinned: getPinState().ids };
  },
);
}


function registerSourceRemove(): void {
/** `#647` 删除源（body 版）：`POST /api/sources/delete { id }` —— 超长 id 不再撞 URL 长度。 */
app.post<{ Body: { id?: string } }>('/api/sources/delete', async (req, reply) => {
  const id = String(req.body?.id ?? '');
  if (!id) return reply.code(400).send({ error: 'ID_REQUIRED' });
  return removeSourceById(id, reply);
});

/** `#647` 路径版（保留兼容）：id 短的老前端仍可用。 */
app.delete<{ Params: { id: string } }>('/api/sources/:id', async (req, reply) =>
  removeSourceById(req.params.id, reply));


/** 恢复已删除（`#269` 改选择式）：body 给 `ids` ⇒ 只恢复所选；不给 ⇒ 清空墓碑（全部恢复）。
 *  恢复 = 从墓碑移除 + 重新扫描源目录（删掉的文件源回来）。 */
app.post<{ Body: { ids?: string[] } }>('/api/sources/restore-removed', async (req) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string') : undefined;
  const cleared = ids && ids.length ? sourceLayer.restoreSome(ids) : sourceLayer.clearRemoved();
  markSourcesChanged('恢复已删除源');
  /**
   * `#651`：不再需要「重新扫目录把文件源拉回来」—— 回收站里存的是整行 raw，
   * 恢复 = 搬回 `sources` 表 + 重新 importSource。`total` 仍按 hub 现有条数回，
   * 前端只用它刷新列表，语义从「扫目录后的总数」变成「真实总数」（更准）。
   */
  return { cleared, total: hub.listSources().length };
});

/** `#269` 清空已删除列表：`#645` 起语义 = **恢复全部**（旧文案里「清空墓碑⇒全回来」的行为不变） */
app.post('/api/sources/clear-removed', async () => {
  const cleared = sourceLayer.clearRemoved();
  return { cleared };
});

/**
 * `#645` **永久删除**：把所选回收站条目真正丢掉。
 * 用户源的 `raw` 从此消失（不可恢复）；文件源的**文件不删**，只是不再出现在回收站
 * （`purged` 名单压住它，重启也不会被扫描回来）。
 */
app.post<{ Body: { ids?: string[] } }>('/api/sources/purge-removed', async (req) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string') : [];
  const purged = ids.length ? sourceLayer.purgeSome(ids) : sourceLayer.purgeSome(sourceLayer.removedIds());
  return { purged };
});

// 批量静态校验（M5）
/**
 * `#746` B1：静态校验（`hub.validateAll`）默认进子进程；失败/关开关时回落同进程。
 * 它是**纯离线**编译校验，不写任何数据，所以子进程崩了直接回落是安全的。
 */
app.post('/api/sources/validate-all', async () => {
  if (batchProcessEnabled()) {
    try {
      return await batchRunner.run('validate-all');
    } catch (e) {
      console.warn(`[batch] 静态校验子进程失败，回落主进程：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return hub.validateAll();
});

}


function registerSourceVariable(): void {
// 源变量（Legado「设置源变量」：聚合类源靠它注入 JSON 配置）
app.get<{ Params: { id: string } }>('/api/sources/:id/variable', async (req, reply) => {
  if (!hub.sources.has(req.params.id)) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  return { id: req.params.id, value: hub.getSourceVariable(req.params.id) };
});
app.post<{ Params: { id: string }; Body: { value?: string } }>('/api/sources/:id/variable', async (req, reply) => {
  const ok = hub.setSourceVariable(req.params.id, String(req.body?.value ?? ''));
  if (!ok) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  return { id: req.params.id, value: String(req.body?.value ?? '') };
});

// 在线校验（复刻 Legado 书源校验：搜索→发现→详情→目录→正文）
}


function registerSourceHealth(): void {
/** 体检进度/结果（轮询；中止后仍可读到已完成条目） */
app.get<{ Params: { id: string } }>('/api/sources/health/jobs/:id', async (req, reply) => {
  const job = getHealthJobs().get(req.params.id);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  return publicHealthJob(job) satisfies HealthJob;
});

/** 中止体检：不再取新条目 + 中断在途请求；已完成条目保留 */
app.post<{ Params: { id: string } }>('/api/sources/health/jobs/:id/cancel', async (req, reply) => {
  const job = getHealthJobs().get(req.params.id);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  if (job.state === 'queued' || job.state === 'running') {
    job.ac.abort();
    job.state = 'cancelled';
    job.endedAt = Date.now();
  }
  return publicHealthJob(job) satisfies HealthJob;
});

/** 体检结果全表（源管理列表展示质量列/五态；`ids` 可选） */
app.get<{ Querystring: { ids?: string } }>('/api/sources/health', async (req) => {
  const wanted = req.query?.ids
    ? new Set(req.query.ids.split(',').map((x) => x.trim()).filter(Boolean))
    : null;
  const results = sourceHealthStore
    .list()
    .filter((it) => (wanted ? wanted.has(it.id) : true));
  return { results };
});

/** 轮询批量校验任务进度（`#200` 异步队列） */
app.get<{ Params: { id: string } }>('/api/sources/verify-jobs/:id', async (req, reply) => {
  const job = getVerifyJobs().get(req.params.id);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  return {
    id: job.id,
    state: job.state,
    total: job.total,
    done: job.done,
    elapsedMs: (job.endedAt ?? Date.now()) - job.startedAt,
    ...(job.error ? { error: job.error } : {}),
    ...(job.state === 'done' ? { results: job.results } : {}),
  };
});

// 导出源合集（Legado 导入格式 JSON 数组）：filter=all|ok|failed（以 //error 标记判定）
app.get<{ Querystring: { filter?: string; kind?: string } }>('/api/sources/export', async (req, reply) => {
  const { filter = 'all', kind } = req.query as { filter?: string; kind?: string };
  const list = hub.listSources({ kind }).filter((s) => {
    const raw = s.raw as Record<string, unknown>;
    const comment = typeof raw['bookSourceComment'] === 'string' ? (raw['bookSourceComment'] as string) : '';
    const marked = comment.includes('//error');
    if (filter === 'ok') return !marked;
    if (filter === 'failed') return marked;
    return true;
  });
  reply.header('content-type', 'application/json; charset=utf-8');
  reply.header('content-disposition', `attachment; filename="yuedu-sources-${filter}-${list.length}.json"`);
  return list.map((s) => s.raw);
});
}


function registerSourceShare(): void {
/**
 * 把一个**已存在的源**分享出去：源 json → 直链上传 → 分享口令。
 *
 * 状态码分工（界面据此给不同文案）：
 *  - 404 源不存在 · 400 源内容为空 · 409 网盘地址编不成口令（**响应里带 downloadUrl**，
 *    「白上传了也要把链接交给用户」）· 502 上传本身失败（错误详情在 message 里）。
 */
app.post<{ Params: { id: string } }>('/api/sources/:id/share-passphrase', async (req, reply) => {
  const s = hub.sources.get(req.params.id);
  if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const out = await shareSource({ raw: s.raw, name: s.name ?? '' }, getShareDlConfig());
  if (!out.ok) {
    const e = out.error;
    const code = e.kind === 'empty' ? 400 : e.kind === 'unshareable' ? 409 : 502;
    const payload = { error: e.kind.toUpperCase(), ...e } satisfies SharePassphraseErrorPayload;
    return reply.code(code).send(payload);
  }
  return out.value satisfies SharePassphraseResult;
});
}

return {
  registerSourceList, registerSourceRuleRefresh, registerSourceImport, registerSourceEdit,
  registerSourceOrder, registerSourceRemove, registerSourceVariable, registerSourceHealth,
  registerSourceShare,
};
}
