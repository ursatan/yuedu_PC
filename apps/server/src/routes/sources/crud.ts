/**
 * 源库读写 / 置顶 / 删除 / 变量路由（Task5 二次拆分：
 * `routes/sources.ts` → `routes/sources/{crud,import,health,export}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，6 段，被导入/体检两簇隔开 ⇒ 六个注册函数，
 * 调用点各自留在 `app.ts` 原位置）：
 *  · 读：`GET /api/sources` / `GET /api/sources/:id` / `:id/categories(+refresh)`
 *  · 规则：`POST /api/sources/:id/rule/refresh`（`#1087` 在线 JS 规则，手动动作）+ 单条导入 `POST /api/sources`
 *  · 编辑：`POST /api/sources/lint`、`POST /api/sources/save`、`PUT /api/sources/:id`
 *  · 置顶：`POST /api/sources/:id/order`（`#166`/`#238`）
 *  · 删除：`POST /api/sources/delete`、`DELETE /api/sources/:id`、`restore-removed` /
 *    `clear-removed` / `purge-removed` / `validate-all`
 *  · 源变量：`GET/POST /api/sources/:id/variable`
 *
 * 写入路径（`sourceLayer` / `persistSource` / `markSourcesChanged`）、置顶名单与 job 表
 * 全部用 `app.ts` 注入的同一实现/同一份活状态（`getPinState()` 每次取新引用，避免 TDZ）。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import type { SourceInfo, SourcesPayload, SourceSummary, SourcesSummaryPayload } from '@yuedu/core/contract';
import { lintSource, sourceKindOf } from '@yuedu/core';
import { refreshOnlineJsRule } from '../../tvbox-online-js';
import type { SourceDbLayer } from '../../source-db';
import { batchProcessEnabled, type BatchRunner } from '../../batch-runner';

/** 置顶名单（`#238`）：数组顺序 = 置顶先后，`saved` = 置顶前的 `customOrder` */
export interface PinStateView {
  ids: string[];
  saved: Record<string, number>;
}

export interface SourceCrudRoutesDeps {
  hub: EngineHub;
  sourceLayer: SourceDbLayer;
  batchRunner: BatchRunner;
  /** `#1087` 在线 JS 规则的落盘目录（`<DATA_DIR>/spiders`） */
  spidersDir: string;
  /** 源落库（唯一实现） */
  persistSource(id: string): void;
  /** 源变更广播（唯一实现） */
  markSourcesChanged(reason: string): void;
  /** 源列表投影（唯一实现） */
  publicSource(s: ReturnType<EngineHub['listSources']>[number]): SourceInfo;
  /** R104（D-16）源列表**轻量**投影（`GET /api/sources/summary`，唯一实现见 `app.ts`） */
  publicSourceSummary(s: ReturnType<EngineHub['listSources']>[number]): SourceSummary;
  /** `#1018` 在线规则缓存回收 */
  pruneSpiders(reason: string): void;
  /** `#647` 保存源（含 `#1050` id 迁移） */
  replaceSourceById(id: string, raw: unknown, reply: FastifyReply, opts?: { migrateId?: boolean }): Promise<unknown>;
  /** `#647` 删除源（回收站 + 运行时数据清理） */
  removeSourceById(id: string, reply: FastifyReply): Promise<unknown>;
  /** `#238` 置顶名单（活状态，可能被 loadPins() 整体替换 ⇒ 每次取新引用） */
  getPinState(): PinStateView;
  savePins(): void;
  isPinned(id: string): boolean;
  applyPinOrder(): Promise<void>;
}

export function registerSourceListRoutes(app: FastifyInstance, deps: SourceCrudRoutesDeps): void {
  const { hub, sourceLayer, publicSource, publicSourceSummary } = deps;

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

/**
 * **R104（D-16）`GET /api/sources/summary`** —— 源列表的轻量投影（**加法**，老接口一个字节不动）。
 *
 * 消费方：首页「N 源」与统计、发现页的源池、搜索页的可搜池。它们只需要
 * 「id / kind / name / url / icon / state / 分组 / 置顶 / 能力三判据」，
 * 不需要 `loginUrl`（单它一项就占全量的 54%）、`comment`、`loginKind`、`hasLoginInfo`。
 *
 * 为什么单独一个**路径**而不是给老接口加 `?fields=`：
 *  · `GET /api/sources` 是「源库只读两次逐字节一致」的契约对象（`app-smoke` 盯它），
 *    在它上面加参数解析等于给这条契约加分支；
 *  · 新路径可以让 `routes.golden.txt` 与 OpenAPI 一眼看出「多了一条只读投影」。
 *
 * ⚠️ 静态段 `/summary` 与参数段 `/:id` 并存是安全的：Fastify 的 radix 路由静态优先，
 *    `GET /api/sources/summary` 永远落到本路由，`/:id` 拿不到 `summary` 这个 id。
 */
app.get('/api/sources/summary', async (req): Promise<SourcesSummaryPayload> => {
  const q = req.query as { kind?: string; enabled?: string };
  const list = hub.listSources({
    kind: q.kind,
    enabled: q.enabled === undefined ? undefined : q.enabled === 'true',
  });
  return { total: list.length, sources: list.map(publicSourceSummary) };
});

// 取单个源（含原始配置，供编辑）
app.get<{ Params: { id: string } }>('/api/sources/:id', async (req, reply) => {
  // R117（F-25）：编辑要**完整** raw（含 jsLib/ruleContent），lite 源在这里补水
  const s = hub.fullSource(req.params.id);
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

export function registerSourceRuleRoutes(app: FastifyInstance, deps: SourceCrudRoutesDeps): void {
  const { hub, sourceLayer, spidersDir: SPIDERS_DIR, persistSource, pruneSpiders } = deps;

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
  // R117（F-25）：刷新后要整行写回，必须从**完整** raw 出发（lite 版没有 jsLib/ruleContent）
  const src = hub.fullSource(req.params.id);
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

export function registerSourceEditRoutes(app: FastifyInstance, deps: SourceCrudRoutesDeps): void {
  const { replaceSourceById } = deps;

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

export function registerSourceOrderRoutes(app: FastifyInstance, deps: SourceCrudRoutesDeps): void {
  const { hub, persistSource, getPinState, savePins, isPinned, applyPinOrder } = deps;

app.post<{ Params: { id: string }; Body: { position?: 'top' | 'bottom' | 'reset' } }>(
  '/api/sources/:id/order',
  async (req, reply) => {
    // R117（F-25）：置顶要改 raw.customOrder 再整行落盘 ⇒ 必须先拿到**完整** raw
    const s = hub.fullSource(req.params.id);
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

export function registerSourceRemoveRoutes(app: FastifyInstance, deps: SourceCrudRoutesDeps): void {
  const { hub, sourceLayer, batchRunner, removeSourceById, markSourcesChanged } = deps;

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
  /**
   * R65（B4 收口）：**真删之后压缩库文件**。
   *
   * SQLite 删行只把页标成空闲，文件一个字节都不会小 —— 用户「清空回收站」后看到
   * `yuedu.db` 没变，就会以为「没删掉」。所以这里必须接着 `VACUUM`。
   * 只有真的删掉了才压（`purged === 0` 时 VACUUM 是白跑一遍全库重写，纯浪费 IO）。
   */
  const vacuum = purged > 0 ? sourceLayer.vacuum() : undefined;
  return { purged, ...(vacuum ? { vacuum } : {}) };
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

export function registerSourceVariableRoutes(app: FastifyInstance, deps: SourceCrudRoutesDeps): void {
  const { hub } = deps;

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
