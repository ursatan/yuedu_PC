/**
 * MacCMS（苹果CMS）引擎（M2，T1 JSON 协议）
 *
 * 实现 contract/engine.ts 的 RuleEngine 接口：
 *   home / category / search / detail / play
 *
 * 兼容性设计（对照用户现场问题 + others/CMS_/cms.ts）：
 *   - 响应形状自动归一：V1–V6（code=1 / status=200；data./list./data数组 任意位置）→ normalizeCmsList/Detail
 *   - 分页别名：pageindex/pagecount/pagesize/recordcount + page 对象自动识别
 *   - ac 双发降级：列表/搜索先 ac=videolist 再退 ac=list；详情 ac=detail；首页 ac=class 退 ac=list
 *   - 封面降级：列表缺封面时批量补 detail（§6.3）
 *   - 反爬/验证页：检测 HTML 验证页 → 抛 ANTI_BOT
 *   - 搜索被禁：code=1002 / 暂不支持搜索 / err not serarch → 优雅返回空，不报错
 *   - 选集解析：dollar-hash / crlf / colon / 双数组 / vod_url 兜底；m3u8 前置
 *   - 参数名可覆盖：ac/wd/pg/t/ids + extraParams（用户在 Web 导入/编辑时自主修改）
 *   - 源开关：state.enabled / searchEnabled / exploreEnabled 短路
 */

import {
  EngineError,
  resolveSourceState,
  type RuleEngine,
  type EngineAction,
  type CompileResult,
  type EngineContext,
  type ValidationIssue,
  type UnifiedRequest,
  type UnifiedListResult,
  type UnifiedDetail,
  type UnifiedItem,
  type UnifiedPlay,
  type FilterGroup,
} from '@yuedu/core';
import {
  type CmsSource,
  type CmsVod,
  detectCmsSource,
  compileCmsSource,
} from './model/cms-source';
import { parsePlayList, inferFormat, type PlaySplit } from './playlist';
import { isXmlText, cmsXmlToJson } from './xml';
import {
  normalizeCmsList,
  normalizeCmsDetail,
  normalizeCmsPlayFields,
  detectAntiBot,
  isJsonText,
  isSearchForbidden,
  hasListContent,
  hasClassContent,
} from './normalize';

const UA = 'Mozilla/5.0 (compatible; EngineHub/0.1)';

/** 语义参数 → 实际参数名（可被源覆盖） */
interface SemanticParams {
  ac?: string;
  wd?: string;
  pg?: string;
  t?: string;
  ids?: string;
}

function buildUrl(rule: CmsSource, p: SemanticParams): string {
  const acP = rule.acParam || 'ac';
  const wdP = rule.wdParam || 'wd';
  const pgP = rule.pgParam || 'pg';
  const tP = rule.typeParam || 't';
  const idsP = rule.idsParam || 'ids';
  const q = new URLSearchParams();
  if (p.ac !== undefined) q.append(acP, p.ac);
  if (p.wd !== undefined) q.append(wdP, p.wd);
  if (p.pg !== undefined) q.append(pgP, p.pg);
  if (p.t !== undefined) q.append(tP, p.t);
  if (p.ids !== undefined) q.append(idsP, p.ids);
  if (rule.extraParams) {
    for (const [k, v] of Object.entries(rule.extraParams)) q.append(k, v);
  }
  const sep = rule.apiUrl.includes('?') ? '&' : '?';
  return `${rule.apiUrl}${sep}${q.toString()}`;
}

/** 极简 JSONPath 取值（仅覆盖 §6.5 的 $.url 形式） */
function firstByPath(obj: unknown, path: string): unknown {
  const norm = path.replace(/^\$\.?/, '');
  if (!norm) return obj;
  const segs = norm.split(/[.\[\]]/).map((s) => s.trim()).filter(Boolean);
  let cur: any = obj;
  for (const seg of segs) {
    if (cur == null) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function emptyList(page = 1): UnifiedListResult {
  return { items: [], page: { page, pageCount: 0, total: 0, hasMore: false } };
}

/**
 * `#479` 解析分类黑名单为 Set（`blacklist` 数组/逗号分隔串；兼容 zyfun 的 `categories`）。
 * 空名单返回空 Set —— 过滤点 `black.size` 短路，零开销。
 */
function blacklistOf(rule: CmsSource): Set<string> {
  const raw = (rule as { blacklist?: unknown; categories?: unknown }).blacklist ?? (rule as { categories?: unknown }).categories;
  const items: string[] = Array.isArray(raw)
    ? raw.map((s) => String(s).trim())
    : typeof raw === 'string'
      ? raw.split(/[,，\n]+/)
      : [];
  return new Set(items.map((s) => s.trim()).filter(Boolean));
}

export class MacCmsEngine implements RuleEngine<CmsSource, unknown> {
  readonly kind = 'maccms';
  readonly version = '0.1.0';
  readonly capabilities: EngineAction[] = ['home', 'category', 'search', 'detail', 'play'];

  detect(raw: unknown): boolean {
    return detectCmsSource(raw);
  }

  compile(raw: unknown): CompileResult<CmsSource> {
    const r = compileCmsSource(raw);
    return { ok: r.ok, rule: r.rule, issues: r.issues as ValidationIssue[] };
  }

  validate(rule: CmsSource): ValidationIssue[] {
    return compileCmsSource(rule).issues as ValidationIssue[];
  }

  // ---- 公共：请求 + 解析 JSON（带反爬检测） ----
  private async raw(ctx: EngineContext, url: string): Promise<Record<string, unknown>> {
    const resp = await ctx.http.request(url, { headers: { 'User-Agent': UA }, method: 'GET' });
    const body = resp.body;
    if (typeof body !== 'string') {
      throw new EngineError('DECODE', 'request', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: url,
        input: 'binary response',
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    // XML 接口（at/xml）：解析后转标准 JSON 形状，下游归一化零改动
    if (isXmlText(body)) {
      try {
        return cmsXmlToJson(body) as unknown as Record<string, unknown>;
      } catch (e) {
        throw new EngineError('RULE_PARSE', 'parse', {
          engine: this.kind,
          sourceId: ctx.sourceId,
          rule: url,
          input: `xml: ${String(e instanceof Error ? e.message : e)}: ${body.slice(0, 120)}`,
          trace: ctx.trace.tail(20),
          retryable: false,
        });
      }
    }
    // 反爬 / 验证页（HTML 而非 JSON）
    if (!isJsonText(body)) {
      const reason = detectAntiBot(body);
      throw new EngineError('ANTI_BOT', 'parse', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: url,
        input: reason ? `${reason}: ${body.slice(0, 120)}` : `non-json body: ${body.slice(0, 120)}`,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch (e) {
      throw new EngineError('RULE_PARSE', 'parse', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: url,
        input: String(e instanceof Error ? e.message : e),
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
  }

  /**
   * 请求 T1 接口，primary 失败且无有效内容时尝试 fallback（ac=list 降级）。
   * 两者都失败则抛 SELECTOR_MISS。
   */
  private async fetchT1(
    ctx: EngineContext,
    rule: CmsSource,
    primary: SemanticParams,
    fallback?: SemanticParams,
  ): Promise<Record<string, unknown>> {
    const primaryUrl = buildUrl(rule, primary);
    let resp = await this.raw(ctx, primaryUrl);
    if (!hasListContent(resp) && fallback) {
      const fbUrl = buildUrl(rule, fallback);
      resp = await this.raw(ctx, fbUrl);
    }
    if (!hasListContent(resp)) {
      const ruleStr = Object.entries(primary)
        .map(([k, v]) => `${k}=${v}`)
        .join('&');
      throw new EngineError('SELECTOR_MISS', 'parse', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: ruleStr,
        input: resp,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    return resp;
  }

  /** 单条 vod → UnifiedItem */
  private toItem(v: CmsVod): UnifiedItem {
    return {
      id: String(v.vod_id),
      kind: 'video',
      title: String(v.vod_name ?? ''),
      cover: v.vod_pic ? String(v.vod_pic) : undefined,
      subtitle: v.vod_remarks ? String(v.vod_remarks) : undefined,
      summary: v.vod_blurb || v.vod_content ? String(v.vod_blurb || v.vod_content) : undefined,
      tags: v.type_name ? [String(v.type_name)] : undefined,
      layout: 'grid-card',
      payload: { vod_id: String(v.vod_id) },
      raw: v,
    };
  }

  /**
   * 列表映射 + 封面降级（§6.3）。
   *
   * 列表里有条目缺字段（主要是 `vod_pic`）时，用 `ac=detail&ids=…` **批量**取回详情补缺。
   *
   * ⚠️ **2026-09-21 修（用户可见缺陷）**：旧实现是 `normalizeCmsDetail(d)`（**只取首条**）
   * 然后 `items = [dv]` —— 把**整张列表塌成 1 条**。实测 `api.xjzyapi.com`：
   * `ac=list` 的短列表普遍无图 → 首页/分类页 20 条只剩 1 张卡。
   * 而该接口对多 id 是**逐条返回**的（`ids=106469,102654,106467` → `list.length=2`），
   * 所以正确做法是「按 `vod_id` 建索引 → 逐条补齐**空缺**字段」，**条数与顺序保持不变**。
   * 补齐语义：列表里已有的非空值**优先**（列表就是调用方要的数据），只填空缺/空串。
   */
  private async mapList(ctx: EngineContext, rule: CmsSource, list: CmsVod[] | undefined): Promise<UnifiedItem[]> {
    if (!Array.isArray(list) || list.length === 0) return [];
    let items = list;
    if (list.some((v) => !v.vod_pic)) {
      const ids = list.map((v) => String(v.vod_id)).filter(Boolean).join(',');
      if (ids) {
        try {
          const d = await this.raw(ctx, buildUrl(rule, { ac: rule.acDetail || 'detail', ids }));
          // 整表（不是首条）——多 id 请求会逐条返回
          const detail = normalizeCmsList(d).list;
          if (detail.length) {
            const byId = new Map(detail.map((v) => [String(v.vod_id), v as Record<string, unknown>]));
            items = list.map((v) => {
              const dv = byId.get(String(v.vod_id));
              if (!dv) return v;
              const merged = { ...(v as unknown as Record<string, unknown>) };
              for (const [k, val] of Object.entries(dv)) {
                const cur = merged[k];
                if (cur == null || cur === '') merged[k] = val;
              }
              return merged as unknown as CmsVod;
            });
          }
        } catch {
          /* 降级失败就用原 list，不阻断 */
        }
      }
    }
    return items.map((v) => this.toItem(v));
  }

  private pageInfo(n: ReturnType<typeof normalizeCmsList>, page: number) {
    return {
      page,
      pageCount: n.pageCount,
      total: n.total,
      hasMore: n.pageCount ? page < n.pageCount : false,
    };
  }

  /**
   * 取**分类**（首页 `filters` 的来源）：候选 `ac` 依次尝试，取第一个**真的给出 class 列表**的响应。
   *
   * ⚠️ 为什么不能只发 `ac=class`（2026-09-21 用户报告「CMS 分类获取失败」）：
   * `ac=class` **不是** maccms 标准动作，标准是 `ac=list`（分类 + 短列表一起返回）。
   * 实测 `api.xjzyapi.com`：`ac=class` → `{code,limit,list:[20 条 vod]}`（**没有 class**），
   * `ac=list` → `class: 38 条 + list: 20 条`。旧逻辑判「有 list 就算有内容」→ `ac=class` 直接通过、
   * 不再降级 → 分类为空。详见 `hasClassContent` 的注释。
   *
   * 候选顺序：源显式配置的 `acClass` → `list`（标准）→ `class`（扩展），去重。
   * 逐个请求，**单个候选失败不中断**（不实现 `ac=class` 的站点会 404/返错，应继续找下一个）；
   * 全部都不含 class 时返回「最后一个有内容的响应」（保证首页仍有推荐位），一个都没有才抛错。
   */
  private async fetchClassList(ctx: EngineContext, rule: CmsSource): Promise<Record<string, unknown>> {
    const cands: string[] = [];
    for (const ac of [rule.acClass, 'list', 'class']) {
      if (ac && !cands.includes(ac)) cands.push(ac);
    }
    let lastWithContent: Record<string, unknown> | null = null;
    let lastErr: unknown = null;
    for (const ac of cands) {
      let resp: Record<string, unknown>;
      try {
        resp = await this.raw(ctx, buildUrl(rule, { ac }));
      } catch (e) {
        lastErr = e; // 站点不实现该 ac（404/HTML/反爬）→ 继续下一个候选
        continue;
      }
      if (hasClassContent(resp)) return resp;
      if (hasListContent(resp)) lastWithContent = resp;
    }
    if (lastWithContent) return lastWithContent;
    if (lastErr) throw lastErr;
    throw new EngineError('SELECTOR_MISS', 'parse', {
      engine: this.kind,
      sourceId: ctx.sourceId,
      rule: `ac=${cands.join('|')}`,
      input: null,
      trace: ctx.trace.tail(20),
      retryable: false,
    });
  }

  // ---- 首页 / 发现：取分类 + 推荐 ----
  async home(rule: CmsSource, _req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    const state = resolveSourceState(rule.state);
    if (!state.enabled || !state.exploreEnabled) return emptyList();
    const resp = await this.fetchClassList(ctx, rule);
    const n = normalizeCmsList(resp);
    /**
     * `#479` **分类黑名单**（对齐 zyfun `source.categories` 按名排除）：条目命中
     * `type_id` 或 `type_name` 的分类**不出现**在发现分类里；`category` 同步过滤卡片。
     * 输入兼容：数组（zyfun 形态）或逗号分隔字符串（工坊表单）。
     */
    const black = blacklistOf(rule);
    const filters: FilterGroup[] | undefined = n.classes.length
      ? [
          {
            name: '分类',
            key: 't',
            options: n.classes
              .map((c) => ({ name: String(c.type_name), value: String(c.type_id) }))
              .filter((o) => !black.has(o.name) && !black.has(o.value)),
          },
        ]
      : undefined;
    const items = await this.mapList(ctx, rule, n.list);
    return { items, page: emptyList().page, filters };
  }

  // ---- 分类列表 ----
  async category(rule: CmsSource, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    const state = resolveSourceState(rule.state);
    if (!state.enabled || !state.exploreEnabled) return emptyList(req.page ?? 1);
    const tid = req.filters?.['t'];
    if (!tid) {
      throw new EngineError('SOURCE_INVALID', 'request', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: 'filters.t',
        input: req.filters,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    const page = req.page ?? 1;
    const resp = await this.fetchT1(
      ctx,
      rule,
      { ac: rule.acList || 'videolist', t: String(tid), pg: String(page) },
      { ac: rule.acList || 'list', t: String(tid), pg: String(page) },
    );
    const n = normalizeCmsList(resp);
    // `#479` 黑名单同步过滤卡片（type_id 命中即弃；黑名单为空零开销）
    const black = blacklistOf(rule);
    const list = black.size ? n.list.filter((v) => !black.has(String(v.type_id ?? ''))) : n.list;
    const items = await this.mapList(ctx, rule, list);
    return { items, page: this.pageInfo(n, page) };
  }

  // ---- 搜索 ----
  async search(rule: CmsSource, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    const state = resolveSourceState(rule.state);
    if (!state.enabled || !state.searchEnabled) return emptyList(req.page ?? 1);
    const wd = (req.keyword ?? '').trim();
    if (!wd) {
      throw new EngineError('SOURCE_INVALID', 'request', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: 'keyword',
        input: req.keyword,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    const page = req.page ?? 1;
    const acList = rule.acList || 'videolist';
    const acListFb = rule.acList || 'list';
    // 先发主接口；若被站点禁止搜索 → 优雅返回空（不报错、不降级）
    const primaryResp = await this.raw(ctx, buildUrl(rule, { ac: acList, wd, pg: String(page) }));
    if (isSearchForbidden(primaryResp)) return emptyList(page);
    let resp = primaryResp;
    // 主接口无有效内容 → 降级 ac=list
    if (!hasListContent(resp)) {
      const fbResp = await this.raw(ctx, buildUrl(rule, { ac: acListFb, wd, pg: String(page) }));
      if (isSearchForbidden(fbResp)) return emptyList(page);
      resp = fbResp;
    }
    if (!hasListContent(resp)) {
      throw new EngineError('SELECTOR_MISS', 'parse', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: `ac=${acList}&wd=${wd}`,
        input: resp,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    const n = normalizeCmsList(resp);
    const items = await this.mapList(ctx, rule, n.list);
    return { items, page: this.pageInfo(n, page) };
  }

  // ---- 详情 + 目录（播放链） ----
  async detail(rule: CmsSource, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedDetail> {
    // id 兼容多形态：统一契约里前端传 JSON.stringify(payload)，这里是 {"vod_id":"..."}；也接受纯 id / 数字
    let ids = String(req.id ?? '').trim();
    if (ids.startsWith('{') || ids.startsWith('[')) {
      try {
        const parsed = JSON.parse(ids) as Record<string, unknown>;
        const extracted = parsed['vod_id'] ?? parsed['id'] ?? (Array.isArray(parsed) ? (parsed[0] as Record<string, unknown>)?.['vod_id'] : undefined);
        ids = extracted != null ? String(extracted) : '';
      } catch {
        /* 保底用原串 */
      }
    }
    if (!ids) {
      throw new EngineError('SOURCE_INVALID', 'request', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: 'id',
        input: req.id,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    const resp = await this.raw(ctx, buildUrl(rule, { ac: rule.acDetail || 'detail', ids }));
    const rawV = normalizeCmsDetail(resp);
    if (!rawV) {
      throw new EngineError('SELECTOR_MISS', 'parse', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: `ac=${rule.acDetail || 'detail'}&ids=${ids}`,
        input: resp,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }
    const split: PlaySplit = rule.playSplit || 'dollar-hash';
    let v = normalizeCmsPlayFields(rawV);
    let plays = parsePlayList(v.vod_play_from, v.vod_play_url, { split, vodUrl: v.vod_url });
    /**
     * **0 集兜底：改用列表端点再取一次。**
     *
     * 为什么需要（2026-09-26 用户实测「大地资源：没有解析到选集」）：
     * 该站的 `ac=detail` 是**精简版**，只返回 `{vod_id, vod_name, list_name, vod_play}` ——
     * **既没有 `vod_play_url` 也没有 `vod_url`**；而**同一个 id 走 `ac=videolist&ids=`**
     * 才带播放串（实测 `vod_url = "在线播放$https://…/index.m3u8"`）。
     * 注意 `ac=videolist` 在标准 AppleCMS 里同样接受 `ids` ⇒ 这条兜底对标准源也安全，
     * 且**只在 detail 解析出 0 集时才多打一次请求**（正常源不受影响）。
     * 失败不抛：保持「0 集」的原结果，由上层显示提示（不掩盖真正的原因）。
     */
    if (!plays.length && v.vod_id != null) {
      try {
        const fb = await this.raw(ctx, buildUrl(rule, { ac: rule.acList || 'videolist', ids: String(v.vod_id) }));
        const fbV = normalizeCmsDetail(fb);
        if (fbV) {
          const nv = normalizeCmsPlayFields(fbV);
          const fbPlays = parsePlayList(nv.vod_play_from, nv.vod_play_url, { split, vodUrl: nv.vod_url });
          if (fbPlays.length) {
            plays = fbPlays;
            // 列表端点的字段更全（封面/简介/演员等），整条替换掉精简版
            v = { ...nv, vod_id: v.vod_id };
          }
        }
      } catch {
        /* 兜底失败 → 保持 0 集 */
      }
    }
    let order = 0;
    const chapters = plays.flatMap((p) =>
      p.episodes.map((ep) => ({
        title: ep.text,
        payload: { from: p.from, episode: ep.text, raw: ep.link, index: order },
        order: order++,
      })),
    );
    return {
      id: String(v.vod_id),
      kind: 'video',
      title: String(v.vod_name ?? ''),
      cover: v.vod_pic ? String(v.vod_pic) : undefined,
      subtitle: v.vod_remarks ? String(v.vod_remarks) : undefined,
      summary: v.vod_blurb || v.vod_content ? String(v.vod_blurb || v.vod_content) : undefined,
      tags: v.type_name ? [String(v.type_name)] : undefined,
      meta: {
        ...(v.vod_year ? { 年份: String(v.vod_year) } : {}),
        ...(v.vod_area ? { 地区: String(v.vod_area) } : {}),
        ...(v.vod_director ? { 导演: String(v.vod_director) } : {}),
        ...(v.vod_actor ? { 主演: String(v.vod_actor) } : {}),
      },
      chapters,
      raw: v,
    };
  }

  // ---- 播放地址解析（§6.5） ----
  async play(rule: CmsSource, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedPlay> {
    const raw =
      (typeof req.extra?.['playRaw'] === 'string' && (req.extra['playRaw'] as string)) ||
      (typeof req.extra?.['playUrl'] === 'string' && (req.extra['playUrl'] as string)) ||
      '';
    if (!raw) {
      throw new EngineError('SOURCE_INVALID', 'request', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: 'extra.playRaw',
        input: req.extra,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }

    // 已匹配直链
    if (/\.(m3u8|mp4|mpd|flv|mkv)(\?|#|$)/i.test(raw)) {
      return { url: raw, format: inferFormat(raw) };
    }

    const playUrl = rule.playUrl;
    if (playUrl && playUrl.startsWith('json:')) {
      const target = playUrl.replace('json:', '') + encodeURIComponent(raw);
      const resp = await this.raw(ctx, target);
      const url = firstByPath(resp, '$.url');
      if (url != null && String(url).length) {
        return { url: String(url), format: inferFormat(String(url)) };
      }
      throw new EngineError('DECODE', 'parse', {
        engine: this.kind,
        sourceId: ctx.sourceId,
        rule: 'json: play url',
        input: resp,
        trace: ctx.trace.tail(20),
        retryable: false,
      });
    }

    // 其他：交给外部解析（parse = 1）
    return { url: raw, format: inferFormat(raw) };
  }
}
