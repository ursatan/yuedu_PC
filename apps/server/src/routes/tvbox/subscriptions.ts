/**
 * TVBox 订阅 / 启用路由（`#918`/`#919`/`#937`；Task5 二次拆分：
 * `routes/tvbox.ts` → `routes/tvbox/{subscriptions,cookies,parse,jar-proxy,assets}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，5 段，且**不是连续一段** —— 启用两段被其它簇隔开，
 * 所以这里给三个注册函数，调用点各自留在 `app.ts` 原位置）：
 *  · 订阅：`GET/PUT /api/tvbox/subscriptions`、`POST /api/tvbox/subscriptions/import`
 *  · 启用预览：`POST /api/tvbox/subscriptions/:id/activate-preview`（只读）
 *  · 启用：`POST /api/tvbox/subscriptions/:id/activate`（写库 + 清上一仓）
 *
 * 切仓清理链（`deleteSourceCascade` / `persistDeleteArtifacts` / `markSourcesChanged`）仍由
 * `app.ts` 注入，保证与源库其它写入口看到同一份状态。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { parseImportText } from '@yuedu/facade';
import { unwrapConfigShell } from '@yuedu/engine-tvbox';
import type {
  TvboxActivatePreview,
  TvboxActivationResult,
  TvboxSubscription,
  TvboxSubscriptionImportResult,
  TvboxSubscriptionsPayload,
} from '@yuedu/core/contract';
import { hydrateOnlineJsRows } from '../../tvbox-online-js';
import {
  autoTvboxSubName,
  detectTvboxRepoShape,
  listStoreHouseEntries,
  listUrlLines,
  readTvboxAddress,
  resolveTvboxChildAddress,
  resolveTvboxSubscription,
  createTvboxSubsStore,
} from '../../tvbox-subscriptions';
import { createTvboxActiveStore, sourceSignature, staleSourceIds, type ActiveTvboxRepo } from '../../tvbox-active';
import type { SourceDbLayer } from '../../source-db';
import type { createLiveStore } from '../../live-store';

export interface TvboxSubscriptionRoutesDeps {
  hub: EngineHub;
  /** `#918` TVBox 本地包根（`YUEDU_TVBOX_ROOT` 可覆盖） */
  localRoot: string;
  subsStore: ReturnType<typeof createTvboxSubsStore>;
  activeStore: ReturnType<typeof createTvboxActiveStore>;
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
 * 展开链被「导入 / 预览 / 启用」三处共用 ⇒ 放模块级，`root` 与抓取实现按参传入。
 */
async function walkTvboxLines(
  name: string,
  url: string,
  depth: number,
  root: string,
  fetchText: TvboxSubscriptionRoutesDeps['fetchImportText'],
): Promise<{ lines: WalkedTvboxLine[]; errors: Array<{ name: string; error: string }> }> {
  const got = await readTvboxAddress(url, {
    root,
    fetchText: async (u) => {
      const r = await fetchText(u);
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
    const resolved = resolveTvboxChildAddress(child.url, { url, abs: got.abs }, root);
    if (!resolved) {
      errors.push({ name: child.name || child.url, error: `无法解析线路地址：${child.url}` });
      continue;
    }
    const childName = (
      child.name && child.name !== child.url ? child.name : autoTvboxSubName(resolved)
    ).slice(0, 80);
    const sub = await walkTvboxLines(childName, resolved, depth + 1, root, fetchText);
    lines.push(...sub.lines);
    errors.push(...sub.errors);
  }
  return { lines, errors };
}

export function registerTvboxSubscriptionRoutes(app: FastifyInstance, deps: TvboxSubscriptionRoutesDeps): void {
  const {
    fetchImportText,
    localRoot: TVBOX_LOCAL_ROOT,
    subsStore: tvboxSubsStore,
    activeStore: tvboxActiveStore,
  } = deps;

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

/**
 * `#937` 启用前预览：展开仓库内所有线路，逐站给出「新增 / 重复 / 更新」。
 * 只读，不写库；用户确认后再走 `activate`。
 */
export function registerTvboxActivatePreviewRoutes(app: FastifyInstance, deps: TvboxSubscriptionRoutesDeps): void {
  const {
    hub,
    localRoot: TVBOX_LOCAL_ROOT,
    subsStore: tvboxSubsStore,
    fetchImportText,
  } = deps;

app.post<{ Params: { id: string } }>(
  '/api/tvbox/subscriptions/:id/activate-preview',
  async (req, reply) => {
    const sub = tvboxSubsStore.list().find((s) => s.id === req.params.id);
    if (!sub) return reply.code(404).send({ error: '订阅不存在（可能已被删除）' });

    const walked = await walkTvboxLines(sub.name, sub.url, 0, TVBOX_LOCAL_ROOT, fetchImportText);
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

export function registerTvboxActivateRoutes(app: FastifyInstance, deps: TvboxSubscriptionRoutesDeps): void {
  const {
    hub, sourceLayer, liveStore, pruneSpiders, markSourcesChanged, deleteSourceCascade, persistDeleteArtifacts,
    localRoot: TVBOX_LOCAL_ROOT,
    subsStore: tvboxSubsStore,
    activeStore: tvboxActiveStore,
    spidersDir: SPIDERS_DIR,
    fetchImportText,
  } = deps;

app.post<{ Params: { id: string } }>(
  '/api/tvbox/subscriptions/:id/activate',
  async (req, reply) => {
    const sub = tvboxSubsStore.list().find((s) => s.id === req.params.id);
    if (!sub) return reply.code(404).send({ error: '订阅不存在（可能已被删除）' });

    const walked = await walkTvboxLines(sub.name, sub.url, 0, TVBOX_LOCAL_ROOT, fetchImportText);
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
