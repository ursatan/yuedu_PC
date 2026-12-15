/**
 * TVBox 路由簇（批4 C4-8：从 `app.ts` **原样搬移**）。
 *
 * 覆盖（按 `printRoutes()` 顺序，9 段）：
 *  · 订阅：`GET/PUT /api/tvbox/subscriptions`、`POST /api/tvbox/subscriptions/import`（`#918`/`#937`）
 *  · 启用：`POST /api/tvbox/subscriptions/:id/activate-preview`、`POST /api/tvbox/subscriptions/:id/activate`
 *    （`#919` 启用台账 + 切仓只清理「上一仓导入且未被他改过」的源）
 *  · Cookie：`GET/PUT /api/tvbox/cookies`（`#893`/`#896`：`byPan` 不被站点表单整体覆盖冲掉）
 *  · 网盘扫码：`/api/tvbox/pan-login/{start,status,harvest}` + `DELETE /api/tvbox/pan-login`（`#896`/`#944`）
 *  · 转存清理：`POST /api/tvbox/pan-cleanup`（`#912` 播后清理，保留最新一个）
 *  · 解析：`GET/PUT /api/tvbox/parse`（`#891` 只存用户自填模板，不内置任何解析服务）
 *  · jar 代理：`GET /api/tvbox/jar-proxy`（`#941` TVBox `proxy://` 的 PC 侧同构实现）
 *  · 资产/本地包：`GET /api/tvbox/assets`、`GET /api/tvbox/packages`、`POST /api/tvbox/package`、
 *    `POST /api/tvbox/package/config`、`POST /api/tvbox/assets`（`#891` B3 / C1 / C2）
 *
 * 为什么是 9 段而不是一次注册：这一簇在 `app.ts` 里**本来就被其它簇隔开**
 * （远程浏览器 / 段评 / 验证窗 / 会话 / 登录窗各自夹在中间），集中注册会改变 `printRoutes()` 顺序，
 * 而顺序是批4 的验收口径之一（inject 基线含 `printRoutes()` 树）。
 *
 * 搬移纪律：
 *  · **逐字搬移** —— 判据、状态码、错误码、日志文案、注释全部保留；
 *  · 存储实例（`tvboxSubsStore` / `tvboxActiveStore` / `tvboxAssets` / `tvboxPackages` /
 *    `tvboxJarRuntime` / `sourceLayer` / `liveStore`）**不在本文件重建**，一律用 `app.ts` 注入的同一实例；
 *  · 切仓清理链（`deleteSourceCascade` / `persistDeleteArtifacts` / `markSourcesChanged`）同样注入，
 *    保证与源库其它写入口看到同一份状态；
 *  · `#947` 播前清理（`prePlayPanCleanup`）与 `#954` ARM 加固包降级（`quarantineArmOnlySource`）
 *    **不在本簇注册**（它们是被 `/api/run` 播放路径与体检路由调用的钩子），仍留在 `app.ts`。
 */
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { parseImportText } from '@yuedu/facade';
import { unwrapConfigShell } from '@yuedu/engine-tvbox';
import type {
  OkResult,
  TvboxActivatePreview,
  TvboxActivationResult,
  TvboxAssetUploadResult,
  TvboxAssetsPayload,
  TvboxPackageConfigResult,
  TvboxPackageInstallResult,
  TvboxPackagesPayload,
  TvboxSubscription,
  TvboxSubscriptionImportResult,
  TvboxSubscriptionsPayload,
} from '@yuedu/core/contract';
import type { PanPlatform, TvboxCookies } from '../tvbox-cookies';
import { loadTvboxCookies, saveTvboxCookies } from '../tvbox-cookies';
import { loadTvboxParse, normalizeParseUrl, saveTvboxParse } from '../tvbox-parse';
import { hydrateOnlineJsRows } from '../tvbox-online-js';
import { cleanupPanWorkspaces, DEFAULT_MIN_AGE_MS } from '../tvbox-pan-cleanup';
import {
  PAN_PLATFORMS,
  clearPanLogin,
  harvestPanLogin,
  isPanPlatform,
  panLoginStatus,
  startPanLogin,
} from '../tvbox-pan-login';
import {
  autoTvboxSubName,
  detectTvboxRepoShape,
  listStoreHouseEntries,
  listUrlLines,
  readTvboxAddress,
  resolveTvboxChildAddress,
  resolveTvboxSubscription,
  createTvboxSubsStore,
} from '../tvbox-subscriptions';
import { createTvboxActiveStore, sourceSignature, staleSourceIds, type ActiveTvboxRepo } from '../tvbox-active';
import { createTvboxAssetsStore } from '../tvbox-assets';
import { createTvboxPackageStore } from '../tvbox-package';
import { createTvboxJarRuntime } from '../tvbox-jar-runtime';
import type { SourceDbLayer } from '../source-db';
import type { createLiveStore } from '../live-store';

export interface TvboxRoutesDeps {
  hub: EngineHub;
  /** `<DATA_DIR>`（cookies / 台账 / 本地包 / 蜘蛛缓存都在它下面） */
  dataDir: string;
  /** `#918` TVBox 本地包根（`YUEDU_TVBOX_ROOT` 可覆盖） */
  localRoot: string;
  subsStore: ReturnType<typeof createTvboxSubsStore>;
  activeStore: ReturnType<typeof createTvboxActiveStore>;
  assets: ReturnType<typeof createTvboxAssetsStore>;
  packages: ReturnType<typeof createTvboxPackageStore>;
  jarRuntime: ReturnType<typeof createTvboxJarRuntime>;
  sourceLayer: SourceDbLayer;
  liveStore: ReturnType<typeof createLiveStore>;
  /** `#1087` 在线 JS 规则的落盘目录（`<DATA_DIR>/spiders`） */
  spidersDir: string;
  /** 服务端抓取导入 URL（`app.ts` 的同一实现：限 http(s)、10MB、15s） */
  fetchImportText(url: string): Promise<{ ok: true; text: string } | { ok: false; error: string; navCandidates?: string[] }>;
  /** `#1018` 在线规则缓存回收 */
  pruneSpiders(reason: string): void;
  /** 源变更广播（唯一实现） */
  markSourcesChanged(reason: string): void;
  /** 删源级联（回收站 + 运行时数据清理，唯一实现） */
  deleteSourceCascade(id: string): Promise<{ ok: boolean; clearedKeys: string[] }>;
  persistDeleteArtifacts(): void;
}

export interface TvboxRoutesHandle {
  registerSubscriptions(): void;
  registerActivatePreview(): void;
  registerActivate(): void;
  registerCookies(): void;
  registerPanLogin(): void;
  registerPanCleanup(): void;
  registerParse(): void;
  registerJarProxy(): void;
  registerAssetsPackages(): void;
}

export function createTvboxRoutes(app: FastifyInstance, deps: TvboxRoutesDeps): TvboxRoutesHandle {
const {
  hub, sourceLayer, liveStore, fetchImportText, pruneSpiders, markSourcesChanged, deleteSourceCascade,
  persistDeleteArtifacts,
  dataDir: DATA_DIR,
  localRoot: TVBOX_LOCAL_ROOT,
  subsStore: tvboxSubsStore,
  activeStore: tvboxActiveStore,
  assets: tvboxAssets,
  packages: tvboxPackages,
  jarRuntime: tvboxJarRuntime,
  spidersDir: SPIDERS_DIR,
} = deps;

/**
 * `#919` TVBox 订阅启用（源管理 → 导入源 → TVBox 站点源 → 点订阅项）。
 *
 * 口径：
 *  · 一条订阅可能指向单线路或多仓清单 —— 多仓按**线路名**拆开，每个线路的站源
 *    都以该线路名作为分组名导入（`parseImportText` 的强制分组）；
 *  · 复用现有导入路径与判定：`parseImportText` + `hub.previewImport` / `hub.importRows`；
 *  · 启用新仓后，按上一份台账精确清理上一仓的源（`staleSourceIds`：新一批没有、
 *    且 raw 指纹未变；用户手动添加/修改过的源不删）。
 */
function publicActiveRepo(rec: ActiveTvboxRepo | null) {
  if (!rec) return null;
  return {
    subscriptionId: rec.subscriptionId,
    name: rec.name,
    url: rec.url,
    importedAt: rec.importedAt,
    sourceCount: rec.sources.length,
  };
}

interface WalkedTvboxLine {
  name: string;
  url: string;
  text: string;
}

/**
 * `#937` 把一条单仓展开成「线路 → 配置原文」。
 *
 *  · `storeHouse`（多仓）：逐个仓库递归（最多 2 层）；
 *  · `urls`（单仓）：每个 `urls` 条目就是一条线路；
 *  · `sites`/`lives`/`spider`（单线路）：整份配置就是一条线路。
 *
 * 线路名取 `urls` / `storeHouse` 条目里的名称；单线路取订阅名。
 */
async function walkTvboxLines(
  name: string,
  url: string,
  depth: number,
): Promise<{ lines: WalkedTvboxLine[]; errors: Array<{ name: string; error: string }> }> {
  const got = await readTvboxAddress(url, {
    root: TVBOX_LOCAL_ROOT,
    fetchText: async (u) => {
      const r = await fetchImportText(u);
      return r.ok ? { ok: true, text: r.text } : { ok: false, error: r.error };
    },
  });
  if (!got.ok) return { lines: [], errors: [{ name, error: got.error }] };

  const shell = unwrapConfigShell(got.text);
  if (!shell.ok || shell.json === undefined) {
    return { lines: [], errors: [{ name, error: shell.reason ?? '不是可识别的 TVBox 配置 JSON' }] };
  }

  const shape = detectTvboxRepoShape(shell.json);
  if (shape === 'unknown') {
    return { lines: [], errors: [{ name, error: '无法识别的配置结构（需要 storeHouse / urls / sites / lives / spider）' }] };
  }
  if (shape === 'line') return { lines: [{ name, url, text: got.text }], errors: [] };
  if (depth >= 2) return { lines: [], errors: [{ name, error: '仓库嵌套超过 2 层，已停止展开' }] };

  const children = shape === 'multi' ? listStoreHouseEntries(shell.json) : listUrlLines(shell.json);
  if (!children.length) {
    return { lines: [], errors: [{ name, error: shape === 'multi' ? '多仓清单里没有仓库' : '单仓里没有线路' }] };
  }

  const lines: WalkedTvboxLine[] = [];
  const errors: Array<{ name: string; error: string }> = [];
  for (const child of children) {
    const resolved = resolveTvboxChildAddress(child.url, { url, abs: got.abs }, TVBOX_LOCAL_ROOT);
    if (!resolved) {
      errors.push({ name: child.name || child.url, error: `无法解析线路地址：${child.url}` });
      continue;
    }
    const childName = (
      child.name && child.name !== child.url ? child.name : autoTvboxSubName(resolved)
    ).slice(0, 80);
    const sub = await walkTvboxLines(childName, resolved, depth + 1);
    lines.push(...sub.lines);
    errors.push(...sub.errors);
  }
  return { lines, errors };
}


function registerSubscriptions(): void {
/**
 * `#918` TVBox 订阅链接（源管理 →「导入源」→ TVBox 站点源）。
 *
 * ★ 与 B21 地址簿分开存：这里允许 `clan://` / `file://`，且「导入」会把多仓自动拆成单仓。
 * `#919` 起额外下发 `active`：当前启用的是哪个仓（前端据此标「使用中」）。
 */
app.get('/api/tvbox/subscriptions', async (): Promise<TvboxSubscriptionsPayload> => ({
  items: tvboxSubsStore.list(),
  active: publicActiveRepo(tvboxActiveStore.get()),
}));

app.put<{ Body: { items?: unknown } }>('/api/tvbox/subscriptions', async (req, reply) => {
  try {
    return { items: tvboxSubsStore.replace(req.body?.items ?? []) } satisfies { items: TvboxSubscription[] };
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

/**
 * `#937` 导入一条 TVBox 订阅地址：**不做站源预览**，只把仓存进列表。
 *
 * 多仓（`storeHouse`）先拆成多个单仓；单仓（`urls`）/ 单线路（`sites` 等）原样入列表。
 * 同一地址已在列表里 ⇒ 整批拒绝并返回 409，由前端提示。
 */
app.post<{ Body: { name?: unknown; url?: unknown } }>(
  '/api/tvbox/subscriptions/import',
  async (req, reply) => {
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const resolved = await resolveTvboxSubscription(
      { name, url },
      {
        root: TVBOX_LOCAL_ROOT,
        fetchText: async (u) => {
          const got = await fetchImportText(u);
          return got.ok ? { ok: true, text: got.text } : { ok: false, error: got.error };
        },
      },
    );
    if (!resolved.ok) return reply.code(400).send({ error: resolved.error });
    // 同一地址重复导入 ⇒ 拒绝；多仓里部分子仓已存在 ⇒ 跳过已存在的，导入其余新仓
    const existing = new Set(tvboxSubsStore.list().map((s) => s.url));
    const fresh = resolved.entries.filter((e) => !existing.has(e.url.trim()));
    const skipped = resolved.entries.length - fresh.length;
    if (!fresh.length) {
      const dup = resolved.entries.map((e) => e.url).slice(0, 2).join('、');
      return reply.code(409).send({
        error: `${resolved.kind === 'multi' ? '这些仓库' : '该仓'}已在列表中：${dup}`,
      });
    }
    try {
      const r = tvboxSubsStore.add(fresh);
      return { ...r, skipped, kind: resolved.kind, warnings: resolved.warnings } satisfies TvboxSubscriptionImportResult;
    } catch (e) {
      return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);
}


function registerActivatePreview(): void {
/**
 * `#937` 启用前预览：展开仓库内所有线路，逐站给出「新增 / 重复 / 更新」。
 * 只读，不写库；用户确认后再走 `activate`。
 */
app.post<{ Params: { id: string } }>(
  '/api/tvbox/subscriptions/:id/activate-preview',
  async (req, reply) => {
    const sub = tvboxSubsStore.list().find((s) => s.id === req.params.id);
    if (!sub) return reply.code(404).send({ error: '订阅不存在（可能已被删除）' });

    const walked = await walkTvboxLines(sub.name, sub.url, 0);
    if (!walked.lines.length) {
      return reply.code(400).send({
        error: walked.errors[0]?.error || '没有可导入的线路',
        lines: [],
        errors: walked.errors,
      });
    }

    type Verdict = 'new' | 'dup' | 'update';
    const entries: Array<{ line: string; name: string; kind: string; verdict: Verdict }> = [];
    const lines: Array<{
      name: string;
      url: string;
      new: number;
      dup: number;
      update: number;
      errors: number;
      error?: string;
    }> = [];
    const summary = { new: 0, dup: 0, update: 0, errors: 0, lines: 0 };

    for (const line of walked.lines) {
      const p = hub.previewImport(line.text, {
        format: 'tvbox',
        group: line.name,
        sourceLabel: line.name,
      });
      const counts = {
        new: p.valid.length,
        update: p.updatable.length,
        dup: p.duplicates.length,
        errors: p.errors.length,
      };
      summary.new += counts.new;
      summary.update += counts.update;
      summary.dup += counts.dup;
      summary.errors += counts.errors;
      for (const x of p.valid) entries.push({ line: line.name, name: x.name, kind: x.kind, verdict: 'new' });
      for (const x of p.updatable) entries.push({ line: line.name, name: x.name, kind: x.kind, verdict: 'update' });
      for (const x of p.duplicates) entries.push({ line: line.name, name: x.name, kind: x.kind, verdict: 'dup' });
      const error =
        !counts.new && !counts.update && !counts.dup && counts.errors
          ? p.note || p.errors[0]?.reason || '这份线路里没有可导入的站点'
          : undefined;
      lines.push({ name: line.name, url: line.url, ...counts, ...(error ? { error } : {}) });
    }
    summary.lines = lines.length;

    return {
      ok: true,
      subscriptionId: sub.id,
      name: sub.name,
      url: sub.url,
      lines,
      entries,
      summary,
      warnings: walked.errors.map((e) => `${e.name}：${e.error}`),
      errors: walked.errors,
    } satisfies TvboxActivatePreview;
  },
);
}


function registerActivate(): void {
app.post<{ Params: { id: string } }>(
  '/api/tvbox/subscriptions/:id/activate',
  async (req, reply) => {
    const sub = tvboxSubsStore.list().find((s) => s.id === req.params.id);
    if (!sub) return reply.code(404).send({ error: '订阅不存在（可能已被删除）' });

    const walked = await walkTvboxLines(sub.name, sub.url, 0);
    if (!walked.lines.length) {
      return reply.code(400).send({
        error: walked.errors[0]?.error || '没有可导入的线路',
        lines: [],
        errors: walked.errors,
      });
    }

    const lines: Array<{
      name: string;
      url: string;
      inserted: number;
      updated: number;
      skipped: number;
      failed: number;
      preview: { new: number; update: number; dup: number; errors: number };
      error?: string;
    }> = [];
    /**
     * 用户 2026-12-06：切仓启用时**要重新导入该仓的直播源**。
     * 旧实现只导 `sites`（`hub.importRows`），`lives` 段只在「手动导入配置」那两个端点里处理 ⇒
     * 切回旧仓后直播源一个都不回来。
     * 去重口径按用户原话：**同地址/同文件已存在就忽略**（不覆盖用户改过的名称/分组），没有才新增。
     */
    const importedLives: Array<{ url: string; name: string }> = [];
    const nextRefs: Array<{ id: string; sig: string }> = [];
    /** 同一共享站可能被多条线路先后导入（后者覆盖前者）⇒ 台账按 id 只留最后一次指纹 */
    const nextById = new Map<string, string>();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;

    for (const line of walked.lines) {
      const preview = hub.previewImport(line.text, {
        format: 'tvbox',
        group: line.name,
        sourceLabel: line.name,
      });
      const parsed = parseImportText(line.text, {
        format: 'tvbox',
        group: line.name,
        sourceLabel: line.name,
      });
      /** `#1087` 在线 JS 蜘蛛：切仓导入同样在这一刻把规则下载并注入 `_ruleText`（失败只记日志） */
      const lineHydrate = await hydrateOnlineJsRows(parsed.rows, {
        dir: SPIDERS_DIR,
        onLog: (m) => app.log.info(m),
      });
      parsed.rows = lineHydrate.rows;
      for (const lv of parsed.lives ?? []) {
        if (lv && typeof lv.url === 'string' && lv.url) importedLives.push({ url: lv.url, name: String(lv.name ?? '') });
      }
      const res = parsed.rows.length
        ? hub.importRows(parsed.rows, { dedupe: 'overwrite' })
        : { inserted: 0, updated: 0, skipped: 0, failed: 0, results: [] as Array<{ id: string; ok: boolean; action?: string }> };
      inserted += res.inserted;
      updated += res.updated;
      skipped += res.skipped;
      failed += res.failed;
      for (const r of res.results) {
        if (!r.ok || r.action === 'skipped') continue;
        const src = hub.sources.get(r.id);
        if (src) nextById.set(r.id, sourceSignature(src.raw));
      }
      lines.push({
        name: line.name,
        url: line.url,
        inserted: res.inserted,
        updated: res.updated,
        skipped: res.skipped,
        failed: res.failed,
        preview: {
          new: preview.valid.length,
          update: preview.updatable.length,
          dup: preview.duplicates.length,
          errors: preview.errors.length,
        },
        ...(!parsed.rows.length
          ? { error: parsed.hint || parsed.errors[0]?.reason || '这份配置里没有可导入的站点' }
          : {}),
      });
    }

    for (const [id, sig] of nextById) nextRefs.push({ id, sig });

    if (!nextRefs.length) {
      return reply.code(400).send({
        error: '没有成功导入任何站点源，已保持原仓库不变',
        lines,
        errors: walked.errors,
      });
    }

    for (const ref of nextRefs) sourceLayer.remember(ref.id);
    sourceLayer.persist();
    await sourceLayer.whenIdle();
    pruneSpiders('切换仓库');

    /**
     * ★ 直播源**不在清理范围内**（用户 2026-12-06 确认口径）：
     * 清理只针对 `hub.sources`（站点源台账），直播源存在独立的 `liveStore`（`data/live-sources.json`），
     * 本条注释是判据声明 —— 以后若给 `deleteSourceCascade` 加直播清理，必须先改这里与用户确认。
     */
    const livesImported = importedLives.length
      ? liveStore.applyImported(
          importedLives.map((l) => ({ url: l.url, name: l.name, type: 0 })) as never,
          Date.now(),
          { skipExisting: true },
        )
      : undefined;

    // ---- 清理上一仓：只删「台账里有、新一批没有、raw 指纹未变」的源 ----
    const prev = tvboxActiveStore.get();
    const nextIds = new Set(nextRefs.map((r) => r.id));
    const stale = staleSourceIds(prev, nextIds, (id) => {
      const src = hub.sources.get(id);
      return src ? sourceSignature(src.raw) : undefined;
    });
    const removedIds: string[] = [];
    for (const id of stale) {
      const r = await deleteSourceCascade(id);
      if (r.ok) removedIds.push(id);
    }
    if (removedIds.length) {
      sourceLayer.persist();
      persistDeleteArtifacts();
      markSourcesChanged('切换 TVBox 仓库');
    }
    const removedSet = new Set(removedIds);
    const prevIds = new Set((prev?.sources ?? []).map((r) => r.id));
    let kept = 0;
    for (const id of prevIds) {
      if (nextIds.has(id) || removedSet.has(id)) continue;
      if (hub.sources.get(id)) kept += 1;
    }

    const now = Date.now();
    const active: ActiveTvboxRepo = {
      subscriptionId: sub.id,
      name: sub.name,
      url: sub.url,
      sources: nextRefs,
      importedAt: now,
    };
    tvboxActiveStore.set(active);
    try {
      tvboxSubsStore.replace(
        tvboxSubsStore.list().map((s) => (s.id === sub.id ? { ...s, updatedAt: now } : s)),
      );
    } catch {
      /* 地址簿时间回写失败不影响启用结果 */
    }
    markSourcesChanged('启用 TVBox 仓库');

    return {
      ok: true,
      subscriptionId: sub.id,
      inserted,
      updated,
      skipped,
      failed,
      removed: removedIds.length,
      kept,
      totalSources: nextRefs.length,
      ...(livesImported ? { lives: livesImported } : {}),
      lines,
      errors: walked.errors,
      active: publicActiveRepo(active),
    } satisfies TvboxActivationResult;
  },
);
}


function registerCookies(): void {
/**
 * `#893` 网盘 Cookie 配置（夸克/百度/UC）。
 *
 * 立场：**不内置任何账号**，只存用户自己粘贴的登录态；空串 = 未配置
 * （网盘源的详情会如实报「该资源暂无可用网盘链接（需夸克/UC/百度）」）。
 * bySite 的键可以是站点 key 或显示名——用户看到的是名称，必须能按名称配。
 */
/** `#1052` 返回值标注契约形状（以前是裸对象，前端另写一份同名 interface） */
app.get('/api/tvbox/cookies', async (): Promise<TvboxCookies> => loadTvboxCookies(DATA_DIR));

app.put<{ Body: { global?: string; bySite?: Record<string, string>; byPan?: Record<string, string> } }>(
  '/api/tvbox/cookies',
  async (req) => {
    const bySite: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.body?.bySite ?? {})) {
      if (String(k).trim() && String(v ?? '').trim()) bySite[String(k).trim()] = String(v).trim();
    }
    /**
     * `#896` `byPan` 是「扫码登录」写入的按平台 cookie —— **前端保存站点/全局 cookie 时不能把它冲掉**
     * （表单里根本没有这三个字段，旧实现直接覆盖整个文件 ⇒ 用户手改一次全局 cookie，
     *   扫码登录的成果全丢，还得重新扫）。
     */
    const prev = loadTvboxCookies(DATA_DIR);
    const byPan = { ...(prev.byPan ?? {}) };
    for (const [k, v] of Object.entries(req.body?.byPan ?? {})) {
      if (isPanPlatform(k)) {
        if (String(v ?? '').trim()) byPan[k] = String(v).trim();
        else delete byPan[k];
      }
    }
    const data: TvboxCookies = { global: String(req.body?.global ?? '').trim(), bySite, byPan };
    saveTvboxCookies(DATA_DIR, data);
    return { ok: true, ...data } satisfies TvboxCookies & OkResult;
  },
);
}


function registerPanLogin(): void {
/**
 * `#896` 网盘扫码登录（PC 端等效实现）。
 *
 * 三条路由对应一个交互循环，与「源登录」同一套浏览器基建：
 *   start   → 弹出有头 Chromium 打开网盘官网（手机扫码在这只窗口里完成）
 *   status  → 窗口还开着吗 / 该平台有没有存过 cookie
 *   harvest → 从浏览器上下文读 cookie → 白名单校验登录态 → 写 `byPan`
 *
 * 为什么用真浏览器而不是自己调网盘登录 API：见 `tvbox-pan-login.ts` 头注
 * （TVBX Win / FlyTV 两条路都有人走；接口方案随平台改版就失效）。
 */
app.post<{ Body: { platform?: string } }>('/api/tvbox/pan-login/start', async (req, reply) => {
  const platform = req.body?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM', platforms: Object.keys(PAN_PLATFORMS) });
  const r = await startPanLogin(platform);
  if (!r.ok) return reply.code(502).send(r);
  return r;
});

app.get<{ Querystring: { platform?: string } }>('/api/tvbox/pan-login/status', async (req, reply) => {
  const platform = req.query?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM' });
  return panLoginStatus(platform, DATA_DIR);
});

app.post<{ Body: { platform?: string } }>('/api/tvbox/pan-login/harvest', async (req, reply) => {
  const platform = req.body?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM' });
  const r = await harvestPanLogin(platform, DATA_DIR);
  if (!r.ok) return reply.code(502).send(r);
  if (r.saved) app.log.info(`[pan-login] ${r.label} 已登录，cookie 已保存（${r.cookieLen} 字）`);
  return r;
});

/**
 * `#944` **清除网盘登录**（换账号入口）：关窗 + 删浏览器 profile + 从 `byPan` 删除并落盘。
 * 旧语义只关窗 ⇒ 用户「清了还在」：下次扫码复用旧 profile，harvest 读回的还是旧账号 cookie。
 */
app.delete<{ Querystring: { platform?: string } }>('/api/tvbox/pan-login', async (req, reply) => {
  const platform = req.query?.platform;
  if (!isPanPlatform(platform)) return reply.code(400).send({ error: 'BAD_PLATFORM' });
  const r = await clearPanLogin(platform, DATA_DIR);
  app.log.info(`[pan-login] ${platform} 已清除（原 cookie=${r.hadCookie ? '有' : '无'}，profile=${r.profileCleared ? '已删' : '未删'}）`);
  return r;
});
}


function registerPanCleanup(): void {
/**
 * `#912` 播放结束/失败后的网盘转存临时文件清理（两盘一致）。
 *
 * 网盘源把分享转存进自己网盘的 `/TV` 目录；spider jar 的播放路径不清理
 * （详见 `tvbox-pan-cleanup.ts` 头注与 `docs/rounds/2026-12-01-12-pan-transfer-cleanup.md`）。
 * 这里按**平台 + 时间窗**删：只碰 `/TV` 顶层视频、只删早于窗口的、保留最新一个。
 * 默认 30 分钟窗口 = 失败重试 / 换集续播留给用户的时间。
 */
app.post<{ Body: { platform?: string; minAgeMinutes?: number; dryRun?: boolean } }>(
  '/api/tvbox/pan-cleanup',
  async (req, reply) => {
    let platforms: PanPlatform[] | 'all' = 'all';
    const asked = req.body?.platform;
    if (asked != null && asked !== 'all') {
      if (!isPanPlatform(asked)) {
        return reply.code(400).send({ error: 'BAD_PLATFORM', platforms: [...Object.keys(PAN_PLATFORMS), 'all'] });
      }
      platforms = [asked];
    }
    const minAgeMinutes = Number(req.body?.minAgeMinutes ?? DEFAULT_MIN_AGE_MS / 60_000);
    if (!Number.isFinite(minAgeMinutes) || minAgeMinutes < 5 || minAgeMinutes > 7 * 24 * 60) {
      return reply.code(400).send({ error: 'BAD_MIN_AGE', detail: 'minAgeMinutes 取 5~10080' });
    }
    const results = await cleanupPanWorkspaces(platforms, {
      dataDir: DATA_DIR,
      minAgeMs: Math.round(minAgeMinutes * 60_000),
      dryRun: Boolean(req.body?.dryRun),
    });
    const deleted = results.reduce((n, r) => n + r.deleted.length, 0);
    if (deleted) {
      const detail = results.filter((r) => r.deleted.length).map((r) => `${r.platform}=${r.deleted.length}`).join(' ');
      app.log.info(`[pan-cleanup] 已删 ${deleted} 个转存临时文件（${detail}）`);
    }
    return { ok: results.every((r) => r.ok), results };
  },
);
}


function registerParse(): void {
app.get('/api/tvbox/parse', async () => loadTvboxParse(DATA_DIR));

app.put<{ Body: { parseUrl?: string } }>('/api/tvbox/parse', async (req, reply) => {
  const v = normalizeParseUrl(String(req.body?.parseUrl ?? ''));
  if (!v.ok) return reply.code(400).send({ error: 'BAD_PARSE_URL', detail: v.error });
  saveTvboxParse(DATA_DIR, { parseUrl: v.value });
  return { ok: true, parseUrl: v.value };
});
}


function registerJarProxy(): void {
/**
 * `#941` **`proxy://` 本地代理**（TVBox `ProxyOrigin` 约定的 PC 侧同构实现）。
 *
 * 加固 spider（B 站戏曲等）的 `playerContent` 返回 `proxy://do=bili&aid=…&type=mpd`，
 * 上游 App 由进程内 NanoHTTPD 在 `127.0.0.1:<ProxyOrigin.b>/proxy` 调静态
 * `proxy(Map)`。我们把这跳搬到 server：引擎把 `proxy://…` 改写成
 * `/api/tvbox/jar-proxy?…&sid=<源 id>`，这里按 `do` 分发、回写 status/mime/body。
 *
 * ⚠️ 只服务已导入的 jar 源（`sid` 反查 rule.site），不做任意 URL 转发。
 */
app.get<{ Querystring: Record<string, string | undefined> }>('/api/tvbox/jar-proxy', async (req, reply) => {
  const query = { ...req.query };
  const sid = String(query.sid ?? '').trim();
  delete query.sid;
  if (!sid) return reply.code(400).send({ error: 'BAD_BODY', message: '缺少 sid' });
  const src = hub.sources.get(sid);
  if (!src) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const rule = src.rule as
    | { site?: { jar?: string; api?: string; ext?: string; key?: string; name?: string } }
    | undefined;
  const site = rule?.site;
  if (!site?.jar || !site.api) {
    return reply.code(400).send({ error: 'NOT_JAR_SOURCE', message: '该源不是 jar 源' });
  }
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (typeof v === 'string') params[k] = v;
  // ProxyOrigin 读 `range`/`Range` 两种键；HTTP 头不在 query 里，这里补一条
  if (req.headers.range && !params['range']) params['range'] = String(req.headers.range);
  try {
    await tvboxJarRuntime.prepare({
      jar: site.jar,
      api: site.api,
      ...(site.ext !== undefined ? { ext: site.ext } : {}),
      ...(site.key ? { key: site.key } : {}),
      ...(site.name ? { name: site.name } : {}),
    });
    const r = await tvboxJarRuntime.proxy(params);
    reply.code(r.status || 200);
    reply.header('content-type', r.mime || 'application/octet-stream');
    for (const [k, v] of Object.entries(r.headers ?? {})) reply.header(k, v);
    return reply.send(r.body);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[tvbox-jar-proxy] ${sid} 失败：${msg}`);
    return reply.code(502).send({ error: 'JAR_PROXY_FAILED', message: msg });
  }
});
}


function registerAssetsPackages(): void {
app.get('/api/tvbox/assets', async (): Promise<TvboxAssetsPayload> => ({ items: tvboxAssets.list(), root: tvboxAssets.root }));

/**
 * `#891` B3：本地包（zip）导入。
 *
 * 流程刻意分两段：**先解包并返回配置原文，再让用户走既有导入预览**。
 * 为什么不在这一段直接入库：一个包里常有好几份配置（不同线路），
 * 让用户在预览页勾选比服务端猜「哪份是主配置」可靠 —— 服务端只按 config.json > 浅层 > 站点多 排序给个建议。
 */
app.get('/api/tvbox/packages', async (): Promise<TvboxPackagesPayload> => ({ items: tvboxPackages.list() }));

app.post<{ Body: { name?: string; zipBase64?: string } }>('/api/tvbox/package', async (req, reply) => {
  const b64 = String(req.body?.zipBase64 ?? '').trim();
  if (!b64) return reply.code(400).send({ error: '缺少 zipBase64' });
  if (b64.length > 60 * 1024 * 1024) return reply.code(400).send({ error: '文件超过 60MB 上限' });
  let zip: Buffer;
  try {
    zip = Buffer.from(b64, 'base64');
  } catch {
    return reply.code(400).send({ error: 'base64 解码失败' });
  }
  const r = tvboxPackages.install(String(req.body?.name ?? ''), zip);
  // `ok` 与 `pkg` 在 `InstallResult` 里是两个字段（不是可判别联合）⇒ 两个都要挡，类型才收得窄
  if (!r.ok || !r.pkg) return reply.code(400).send({ error: r.error ?? '装包失败' });

  // `#891` C2：把包内规则文件原文注入站点的 `_ruleText`。
  // drpy 的 `ext` 常写 `./js/xxx.js`（相对主配置），脱离包就没法还原；
  // B3 的包根解析在这里用上，注入后本地包导入的源和本地 .js 导入的源走同一条取数路径。
  let main = r.main;
  if (main && r.pkg) {
    const u = unwrapConfigShell(main.text);
    if (u.ok && u.json && typeof u.json === 'object' && !Array.isArray(u.json)) {
      const cfg = u.json as Record<string, unknown>;
      const sites = Array.isArray(cfg['sites']) ? cfg['sites'] : [];
      let injected = 0;
      for (const item of sites) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const site = item as Record<string, unknown>;
        const rawExt = String(site['ext'] ?? '').trim();
        const rawApi = String(site['api'] ?? '').trim();
        // 规则文件路径优先取 ext（drpy 形态），其次 api（catvod 形态）
        const candidate = /\.js(\?|$)/i.test(rawExt) ? rawExt : /\.js(\?|$)/i.test(rawApi) ? rawApi : '';
        if (!candidate) continue;
        const p = tvboxPackages.resolveClan(r.pkg.id, candidate);
        if (!p) continue;
        try {
          site['_ruleText'] = fs.readFileSync(p, 'utf8');
          injected += 1;
        } catch { /* 读不到就保持原样，引擎会给「缺规则原文」提示 */ }
      }
      if (injected) main = { ...main, text: JSON.stringify(cfg) };
    }
  }

  return {
    pkg: r.pkg,
    main,
    hint: r.main
      ? `包里有 ${r.pkg?.configs.length ?? 0} 份站点配置，已选出「${r.pkg?.configs[0]?.name ?? ''}」供预览；可在包管理里改选其它配置`
      : '包里没有找到站点配置（可能只有脚本/资源），请换一个本地包',
  } satisfies TvboxPackageInstallResult;
});

/** 从已安装的包里取另一份配置原文（用户改选线路时用） */
app.post<{ Body: { id?: string; path?: string } }>('/api/tvbox/package/config', async (req, reply) => {
  const id = String(req.body?.id ?? '');
  const rel = String(req.body?.path ?? '');
  const text = tvboxPackages.configText(id, rel);
  if (text === undefined) return reply.code(400).send({ error: '配置不存在或路径越界' });
  return { text, path: rel } satisfies TvboxPackageConfigResult;
});

app.post<{ Body: { files?: unknown } }>('/api/tvbox/assets', async (req) => {
  const r = tvboxAssets.save(req.body?.files);
  const imported: Array<{ id: string; name?: string; api: string }> = [];
  const failed = [...r.errors];
  for (const a of r.saved) {
    const api = tvboxAssets.apiOf(a);
    try {
      const raw: Record<string, unknown> = {
        key: `local-${a.id}-${a.name}`,
        name: a.name.replace(/\.[^.]+$/, ''),
        type: 3,
        api,
      };
      if (a.kind === 'js') {
        // `#891` C1：JS 规则的 `ext` 常是相对路径（./js/xxx.js），脱离原配置地址无法还原。
        // 把规则原文随源存下来，engine-tvbox 的 compile 会读到 `_ruleText` 并直接解析。
        const p = tvboxAssets.pathOf(api);
        if (p) {
          try {
            raw['_ruleText'] = fs.readFileSync(p, 'utf8');
          } catch { /* 读不到就让它走「缺规则原文」的明确提示，不静默 */ }
        }
      }
      const res = hub.importSource(raw, { preferred: 'tvbox' });
      imported.push({ id: res.id, name: res.name, api });
    } catch (e) {
      failed.push({ name: a.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { saved: r.saved, imported, failed, root: tvboxAssets.root } satisfies TvboxAssetUploadResult;
});
}


return {
  registerSubscriptions, registerActivatePreview, registerActivate, registerCookies, registerPanLogin,
  registerPanCleanup, registerParse, registerJarProxy, registerAssetsPackages,
};
}
