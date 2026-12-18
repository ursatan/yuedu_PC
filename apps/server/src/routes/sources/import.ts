/**
 * 源导入路由（`D5` 进度通道 + `#891` 多仓展开 + `#920` 直播清单；Task5 二次拆分：
 * `routes/sources.ts` → `routes/sources/{crud,import,health,export}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，5 段）：`POST /api/sources/import-preview`、
 * `POST /api/sources/import-preview-job`、`GET /api/sources/import-preview-job/:id`、
 * `POST /api/sources/import`、`GET /api/sources/import/:jobId`。
 *
 * 判据与形状：预览与提交都走 `@yuedu/facade` 的 importer（纯函数）；本文件只做
 * 「取文本 → 解析 → 分片入库 → 落盘完成再响应」，以及两条 job 轮询通道。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub, ImportFormatHint } from '@yuedu/facade';
import { parseImportText } from '@yuedu/facade';
import type {
  ImportInput, ImportPreviewJob, SourceImportPreviewResponse, SourceImportResult,
  SourceImportStartAck, SourceImportJobProgress, SourceImportLivePlaylist,
} from '@yuedu/core/contract';
import { hydrateOnlineJsRows } from '../../tvbox-online-js';
// R23 SRV-08：导入链路 64MB（全局默认 16MB）
import { BODY_LIMIT_BULK } from '../../body-limits';
import { parseLivePlaylist } from '../../live-playlist';
import { runImportInChunks } from '../../import-job';
import type { SourceDbLayer } from '../../source-db';
import type { createLiveStore } from '../../live-store';

export type ImportInputResult =
  | { ok: true; text: string; note?: string }
  | { ok: false; error: string; navCandidates?: string[] };

export interface SourceImportRoutesDeps {
  hub: EngineHub;
  sourceLayer: SourceDbLayer;
  liveStore: ReturnType<typeof createLiveStore>;
  /** `#1087` 在线 JS 规则的落盘目录（`<DATA_DIR>/spiders`） */
  spidersDir: string;
  /** 源变更广播（唯一实现） */
  markSourcesChanged(reason: string): void;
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
}

export function registerSourceImportRoutes(app: FastifyInstance, deps: SourceImportRoutesDeps): void {
  const {
    hub, sourceLayer, liveStore, spidersDir: SPIDERS_DIR, markSourcesChanged, pruneSpiders,
    importSourceLabel, liveSourceName, resolveImportInput, livePreviewOf,
  } = deps;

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
  // R23 SRV-08：源合集可达 20~30MB ⇒ 本路由单独抬到 64MB（全局默认 16MB）
  { bodyLimit: BODY_LIMIT_BULK },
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
  // R23 SRV-08：同上，导入链路一律 64MB
  { bodyLimit: BODY_LIMIT_BULK },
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
}>('/api/sources/import', { bodyLimit: BODY_LIMIT_BULK }, async (req, reply) => {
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
