/**
 * TVBox 引擎（`kind = 'tvbox'`）
 *
 * ## 当前阶段（A：配置层）
 * 只实现 `detect` / `compile` / `validate` —— 这三个是**纯函数**（接入规范 §1：compile 必须可缓存、可并发，
 * 不做网络）。`capabilities` 因此是**空数组**：本引擎眼下还不能取数。
 *
 * 这不是占位摆烂，而是刻意的诚实边界：
 *   · type 0/1（CMS）站点**不经过本引擎**——导入期就投影成 `maccms` 源（见 `config/cms.ts`），
 *     那条路已经能跑，覆盖率的最大一块不需要在这里重复实现；
 *   · type 3/4 的 spider 要等 JS（阶段 C）与 JVM/CPython 侧车（阶段 D/E）接上，
 *     届时按下表逐项往 `capabilities` 里加，**没跑通的绝不提前声明**
 *     （`capabilities` 是 UI 入口显隐的依据，提前声明等于给用户一个点了报错的按钮）。
 *
 * ## 为什么不在这里做分诊之外的判断
 * 分诊（`triageSite`）只回答「该交给哪个运行时」；能不能真的跑起来，要等运行时那边
 * 检出 native 方法 / 加固 / 依赖缺失才知道。把「不确定」写成「不支持」是过度承诺，
 * 反过来写成「支持」是欺骗——所以本引擎对 `status='planned'` 的源**不声明能力**，
 * 由源管理页按 `status` 显示原因。
 */

import type {
  RuleEngine,
  CompileResult,
  ValidationIssue,
  EngineAction,
  EngineContext,
  UnifiedRequest,
  UnifiedListResult,
  UnifiedItem,
  UnifiedPlay,
  UnifiedDetail,
  FilterGroup,
} from '@yuedu/core';
import { EngineError, curlSyncFetch } from '@yuedu/core';
import { isTvBoxSite, normalizeSite, type TvBoxSite } from './config/model';
import { triageSite, type Triage } from './config/triage';
import { categoryList, expandTemplate, parseClass, parseDrpyRule } from './drpy/rule';
import { parseDrpyDetail, planDrpyDetail } from './drpy/detail';
import { isLazyScript, normalizeLazyOutput, runLazy } from './drpy/lazy';
import { catvodPageInfo, parseCatvodList, toUnifiedItems, type CatvodFilterGroup } from './jar/response';
import { parseCatvodDetail, parseCatvodPlay, rewriteProxyUrl, toUnifiedDetail } from './jar/detail';
import { loadCatvodGraph, type CatvodModuleLoader } from './catvod/loader';
import { runCatvod } from './catvod/run';
import { harvestIkanbotPage, repairCatvodRequest } from './catvod/compat';

/** 编译产物：站点本体 + 分诊结论（分诊随规则一起缓存，避免每次请求重算） */
export interface CompiledTvBoxSite {
  site: TvBoxSite;
  triage: Triage;
  /**
   * 本地 `.js` 蜘蛛在导入时随源保存的规则原文（`raw._ruleText`）。
   * 为什么随源存：drpy 的 `ext` 常是 `./js/xxx.js` 这种**相对路径**，
   * 脱离原配置地址后无法还原；把原文带上才能让本地源真正跑起来。
   */
  ruleText?: string;
}

/**
 * JVM 侧车的最小接口（`#891` S6）。
 *
 * 引擎只描述「要什么」，不关心进程、dex 转换与下载缓存 —— 那些在 server 侧实现
 * （`jarStore → dexTool → sidecar`）。这样引擎可以用假实现测通全链路，
 * 而进程生命周期只在一个地方管理。
 */
export interface JarRuntime {
  /** 确保该站点的 jar 可加载（下载 + 转换 + 缓存），返回实际类名 */
  prepare(site: { jar?: string; api: string; ext?: unknown; key?: string; name?: string }): Promise<{ jarPath: string; className: string }>;
  /** 调用 spider 方法，返回它给的 JSON 字符串 */
  call(className: string, method: string, args: unknown[]): Promise<string>;
}

/** `#891` E：py 侧车的准备结果（脚本绝对路径 + 类名） */
export interface PyPrepared {
  scriptPath: string;
  className: string;
}

/**
 * Python 蜘蛛运行时（server 侧装配：本地资产 / 在线 `.py` / 本地包 → CPython 侧车）。
 *
 * 必须带 `prepared`：py 源可以并存多个脚本，不能像 jar 那样用「最后一个 jar」隐式路由。
 */
export interface PyRuntime {
  prepare(site: { api: string; ext?: unknown; key?: string; name?: string }): Promise<PyPrepared>;
  call(prepared: PyPrepared, method: string, args: unknown[]): Promise<string>;
}

export interface TvBoxEngineOptions {
  /** jar 站点运行时；缺省时 jar 源如实返回「需 JVM 侧车」而不是假装空列表 */
  jarRuntime?: JarRuntime;
  /**
   * `#891` E 阶段：Python（`.py`）站点运行时。
   *
   * 与 jar 同一契约（prepare → call），区别只在进程侧：jar 走 JVM、py 走 CPython。
   * 缺省时 py 源如实返回「需 CPython 侧车」。
   */
  pyRuntime?: PyRuntime;
  /**
   * 用户自备的「外部解析接口」（`#891`）。
   *
   * 有些源 `playerContent` 返回 `parse > 0`，表示这条地址要经外部解析服务换成真实直链。
   * 本仓**不内置、不预置**任何解析服务；这里只把用户自己配的模板接上。
   * 返回 undefined 表示没配 ⇒ 维持原来的行为（如实报错，不假装能播）。
   */
  resolveParse?: (targetUrl: string) => string | undefined;
  /**
   * lazy 脚本里的同步 `request(url)`。缺省走 core 的 `curlSyncFetch`（子进程 curl）。
   * 测试可注入桩，宿主也可换成自己的同步传输。
   */
  lazyRequest?: (url: string) => string;
  /**
   * `#891` C4：catvod JS 蜘蛛的相对依赖加载器（本地资产 / 本地包 / 其它协议）。
   *
   * 不提供时：主文件走 `_ruleText` 或 http，相对导入只支持 http(s) 同域取回；
   * 本地源缺 `lib/cat.js` 会如实报「缺少模块」。
   */
  catvodModuleLoader?: CatvodModuleLoader;
}

/** 列表项兜底详情的存活时间：详情一定是点列表后紧跟着发生，30 分钟足够 */
const CATVOD_HINT_TTL_MS = 30 * 60_000;
/** 上限兜底（每条只是名称 + 封面 URL，很小；防止长时间浏览无限增长） */
const CATVOD_HINT_MAX = 4000;

/** `#915` 列表项展示信息（详情缺 `vod_name`/`vod_pic` 时补齐） */
interface CatvodItemHint {
  title?: string;
  cover?: string;
  at: number;
}

export class TvBoxEngine implements RuleEngine<CompiledTvBoxSite, unknown> {
  constructor(private readonly opts: TvBoxEngineOptions = {}) {}

  readonly kind = 'tvbox';
  readonly version = '0.1.0';

  /** catvod 依赖模块正文缓存（跨请求复用；`lib/cat.js` 有 486KB，不该每页重取） */
  private readonly catvodModuleCache = new Map<string, string>();

  /**
   * `#915` **列表项展示信息缓存**（`sourceId + vod_id` → 名称/封面）。
   *
   * 央视 `cntv`/`dxawi` 的 spider `detail(id)` 只回 `{vod_id, vod_play_from, vod_play_url}`，
   * 片名与封面只在 `homeVod`/`category` 的列表项里。详情缺字段时从这里补，
   * 避免「片名位置显示 32 位 hash、详情无图」。
   */
  private readonly catvodItemHints = new Map<string, CatvodItemHint>();

  /**
   * 阶段 A：还没有可用的取数能力。
   * 阶段 C 起依次加 `home`/`category`/`search`/`detail`/`play`，加之前必须先在真实源上跑通。
   */
  readonly capabilities: EngineAction[] = ['home', 'category', 'search', 'detail', 'play'];

  detect(raw: unknown): boolean {
    return isTvBoxSite(raw);
  }

  /**
   * 编译：归一化字段 + 分诊。**纯函数**，无网络、无 IO。
   *
   * 失败判据只有两条（其余都是 warn）：
   *   · 不是一条 site（`normalizeSite` 返回 undefined）；
   *   · `api` 为空（分诊 `unknown` + `blocked`）。
   * 「归了 planned 运行时」**不算编译失败**——源是合法的，只是本仓还没接上。
   */
  compile(raw: unknown): CompileResult<CompiledTvBoxSite> {
    const issues: ValidationIssue[] = [];
    const site = normalizeSite(raw);
    if (!site) {
      return {
        ok: false,
        issues: [{ level: 'error', message: '这不是一条 TVBox 站点（缺 key/api，或根本不是对象）' }],
      };
    }

    const triage = triageSite(site);
    if (triage.status === 'blocked') {
      issues.push({ level: 'error', path: 'api', message: triage.reason });
      return { ok: false, issues };
    }
    if (triage.status === 'planned') {
      // 合法源、但运行时未接：给 warn 而不是 error，导入时仍然入库（用户能看到原因）
      issues.push({ level: 'warn', path: 'api', message: triage.reason });
    }
    if (triage.runtime === 'jar' && triage.needsJar && !site.jar) {
      issues.push({
        level: 'info',
        path: 'jar',
        message: `该源需要 jar 但未提供（jar 字段为空，type=${site.type} 的 spider 类站点；需 JVM 侧车加载）`,
      });
    }

    const holder = raw as Record<string, unknown> | null;
    const ruleText = typeof holder?.['_ruleText'] === 'string' && holder['_ruleText']
      ? (holder['_ruleText'] as string)
      : undefined;
    return { ok: true, rule: { site, triage, ...(ruleText ? { ruleText } : {}) }, issues };
  }

  validate(rule: CompiledTvBoxSite): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const { site } = rule;

    if (!site.key.trim()) issues.push({ level: 'error', path: 'key', message: '缺少 key' });
    if (!site.api.trim()) issues.push({ level: 'error', path: 'api', message: '缺少 api' });
    if (![0, 1, 3, 4].includes(site.type)) {
      issues.push({
        level: 'warn',
        path: 'type',
        message: `type=${site.type} 不在 0/1/3/4 之内，上游会按未知类型处理`,
      });
    }
    if (site.type === 3 || site.type === 4) {
      if (!site.ext) {
        // 大量 spider 靠 ext 传站点参数，缺了通常表现为「首页空但列表能出」
        issues.push({ level: 'info', path: 'ext', message: '该 spider 站点未声明 ext（可能正常，也可能取不到数据）' });
      }
    }
    if (rule.triage.status === 'planned') {
      issues.push({ level: 'warn', path: 'api', message: rule.triage.reason });
    }
    return issues;
  }

  /**
   * drpy 首页：取分类 + 第一页列表。
   *
   * ★ 只服务 `flavor==='drpy'` 且**带 `_ruleText`** 的源。其余（jar/py/catvod）
   * 返回空列表 + hint 说清原因，绝不静默给空 —— 用户分不清「源坏了」和「功能没做」是最糟的。
   */
  async home(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    if (rule.triage.runtime === 'jar') return this.jarList(rule, req, ctx, 'home', '');
    if (rule.triage.runtime === 'py') return this.pyList(rule, req, ctx, 'home', '');
    if (this.isCatvod(rule)) return this.catvodList(rule, req, ctx, 'home', '');
    return this.drpyList(rule, req, ctx, '');
  }

  /** drpy 分类页：`tid` 来自 `req.extra.tid` 或 `req.filters.class` */
  async category(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    /**
     * `#892` tid 取值顺序：`filters['tid']`（影院页的分类条，home 返回 class 转成筛选条后
     * 用户点选的值）→ `filters['class']`（legado 约定）→ `extra['tid']`（浏览对话框）。
     * 此前 extra 优先 —— 影院页的分类点选会拿到空 tid，表现为「分类下没有内容」。
     */
    const tid = String(
      req.filters?.['tid'] ?? req.filters?.['class'] ?? req.extra?.['tid'] ?? '',
    );
    if (rule.triage.runtime === 'jar') return this.jarList(rule, req, ctx, 'category', tid);
    if (rule.triage.runtime === 'py') return this.pyList(rule, req, ctx, 'category', tid);
    if (this.isCatvod(rule)) return this.catvodList(rule, req, ctx, 'category', tid);
    return this.drpyList(rule, req, ctx, tid);
  }

  /**
   * 详情：catvod / jar / drpy 三条路径。
   *
   * - catvod：`detail(id)` → 统一详情；
   * - jar：`detailContent([id])` → 统一详情（剧集按线路展开成 chapters）；
   * - drpy（`#891` C5）：按 `二级` 模板取详情页，多线路同样展开成 chapters。
   *
   * 其余运行时给明确 hint，不返回「空详情但看起来像成功」。
   */
  async detail(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedDetail> {
    /**
     * ★ 客户端的 `detail` 传的是 **`JSON.stringify(payload)`**（见 `VDetailOverlay`：
     * `const id = JSON.stringify(s.payload ?? {})`），不是裸 id。
     * 直接把这段 JSON 当 vod_id 传给 spider ⇒ 详情必然为空，且看起来像「源没数据」。
     */
    const id = resolvePayloadId(req);
    /**
     * TVBox 的 `msearch:` 语义：豆瓣类 spider（`csp_Douban`）的推荐卡片用
     * `msearch:<豆瓣id>` 作 `vod_id`，自身**不提供详情** —— 客户端点卡片是拿片名
     * 去搜同仓其它站点。这里明确给出可读原因，不再落到 spider 的
     * 「返回空结果（详情未实现或站点无数据）」——那句会让人误以为站点坏了。
     */
    if (/^msearch:/i.test(id)) {
      const p = payloadOf(req);
      const title = String(p['title'] ?? '').trim() || id;
      return { id, kind: 'video', title, chapters: [], tocError: '该源不支持详情，已跳转搜索' };
    }
    if (this.isCatvod(rule)) return this.catvodDetail(rule, id, ctx);
    if (rule.triage.runtime === 'py') return this.pyDetail(rule, id, ctx);

    if (rule.triage.runtime !== 'jar') {
      if ((rule.triage.flavor === 'drpy' || rule.triage.flavor === 'js-local') && rule.ruleText) {
        return this.drpyDetail(rule, id, ctx);
      }
      return {
        id, kind: 'video', title: id,
        chapters: [],
        tocError: '该源不是 jar 运行时，详情未接通',
      };
    }

    const rt = this.opts.jarRuntime;
    if (!rt) {
      return { id, kind: 'video', title: id, chapters: [], tocError: 'jar 源需要 JVM 侧车（未启用）' };
    }
    const jar = String(rule.site.jar ?? '').trim();
    if (!jar) return { id, kind: 'video', title: id, chapters: [], tocError: missingJarHint(rule) };

    try {
      const prepared = await rt.prepare({
        jar, api: String(rule.site.api ?? ''), ext: rule.site.ext,
        // `#893` 网盘 cookie 按站点取（key/name 双查），由运行时决定是否注入 ext
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });
      const raw = await rt.call(prepared.className, 'detailContent', [[id]]);
      const parsed = parseCatvodDetail(raw);
      const unified = toUnifiedDetail(parsed, id);
      if (parsed.reason) unified.tocError = parsed.reason;
      return unified;
    } catch (e) {
      return {
        id, kind: 'video', title: id, chapters: [],
        tocError: `jar 详情失败：${e instanceof Error ? e.message : String(e)}`,
      };
    }
  }

  /**
   * `#891` C5：drpy 详情（`detail()` + `二级` 模板）。
   *
   * 取页失败、规则形态不支持、模板没取到线路，都用 `tocError` 如实带出原因；
   * 绝不返回「空详情但看起来像成功」。
   */
  private async drpyDetail(rule: CompiledTvBoxSite, id: string, ctx: EngineContext): Promise<UnifiedDetail> {
    const fail = (reason: string): UnifiedDetail => ({
      id, kind: 'video', title: id, chapters: [], tocError: reason,
    });
    const parsed = parseDrpyRule(rule.ruleText!);
    if (!parsed.ok) return fail(`规则解析失败：${parsed.reason}`);

    const plan = planDrpyDetail(parsed.parsed.rule, id);
    if (plan.mode === 'unsupported') return fail(plan.reason ?? '该规则的详情形态暂未接通');
    if (plan.mode === 'star') {
      return toUnifiedDetail(parseDrpyDetail(parsed.parsed, plan, ''), id);
    }
    if (!plan.url) return fail('无法确定详情页地址');

    let html: string;
    try {
      const res = await ctx.http.request(plan.url, {
        headers: drpyHeaders(parsed.parsed.rule),
        signal: ctx.signal,
      });
      html = typeof res.body === 'string' ? res.body : String(res.body ?? '');
    } catch (e) {
      return fail(`取详情页失败：${e instanceof Error ? e.message : String(e)}`);
    }
    if (!html.trim()) return fail('详情页返回空内容');

    const d = parseDrpyDetail(parsed.parsed, plan, html);
    const unified = toUnifiedDetail(d, id);
    if (d.reason) unified.tocError = d.reason;
    return unified;
  }

  /**
   * drpy 播放：执行规则的 `lazy:'js:…'` 把播放页地址变成直链；
   * 没有 lazy 但地址本身是媒体直链时直接起播。
   *
   * 合规边界：输出里 `jx>0` / `parse:true` 表示「需要外部解析接口」——
   * 本仓**不内置、不预置**任何解析接口（NOTICE 立场），这里如实报错让用户自备。
   */
  async play(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedPlay> {
    if (rule.triage.runtime === 'jar') return this.jarPlay(rule, req, ctx);
    if (rule.triage.runtime === 'py') return this.pyPlay(rule, req, ctx);
    if (this.isCatvod(rule)) return this.catvodPlay(rule, req, ctx);
    if (!rule.ruleText) throw this.playError(ctx.sourceId, '缺少规则原文（_ruleText），无法执行 lazy 播放脚本');
    const parsed = parseDrpyRule(rule.ruleText);
    if (!parsed.ok) throw this.playError(ctx.sourceId, `规则解析失败：${parsed.reason}`);

    const lazy = String(parsed.parsed.rule['lazy'] ?? '');
    if (!isLazyScript(lazy)) {
      /**
       * `#891` C5：`二级:'*'` 与 `lazy:''` 的源把**播放页地址**直接当播放地址。
       * 只有它本身就是媒体直链时才放行；否则维持「需要解析/未接通」的诚实报错。
       */
      const payload = payloadOf(req);
      const input = String(req.extra?.['url'] ?? payload['url'] ?? req.id ?? '').trim();
      const href = absoluteUrl(input, String(parsed.parsed.rule.host ?? ''));
      if (isDirectMediaUrl(href)) return { url: href, format: mediaFormat(href) };
      throw this.playError(ctx.sourceId, '该规则没有 js: 形态的 lazy 播放脚本，播放未接通');
    }

    const input = String(req.extra?.['url'] ?? req.id ?? '').trim();
    if (!input) throw this.playError(ctx.sourceId, '缺少播放地址（req.id）');
    const href = absoluteUrl(input, String(parsed.parsed.rule.host ?? ''));

    const request = this.syncRequest();
    const r = runLazy(lazy, href, { request });
    if (!r.ok) throw this.playError(ctx.sourceId, r.reason ?? 'lazy 执行失败');

    const norm = normalizeLazyOutput(r.output);
    if (!norm) throw this.playError(ctx.sourceId, 'lazy 输出不是可识别的播放地址');
    if (norm.parse) {
      throw this.playError(ctx.sourceId, '该源需要外部解析接口（jx>0）；本仓不内置解析，请在源里自备直链');
    }

    return {
      url: norm.url,
      ...(norm.headers ? { headers: norm.headers } : {}),
      format: /\.m3u8(\?|$)/i.test(norm.url) ? 'm3u8' : /\.mp4(\?|$)/i.test(norm.url) ? 'mp4' : 'unknown',
    };
  }

  /** jar 源的播放：`playerContent(flag, url, [])` → 直链 / 明确拒绝需要解析接口的源 */
  private async jarPlay(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedPlay> {
    const rt = this.opts.jarRuntime;
    if (!rt) throw this.playError(ctx.sourceId, 'jar 源需要 JVM 侧车（未启用）');
    const jar = String(rule.site.jar ?? '').trim();
    if (!jar) throw this.playError(ctx.sourceId, missingJarHint(rule));

    const parsed = payloadOf(req);
    const flag = String(req.extra?.['flag'] ?? parsed['flag'] ?? '').trim();
    const url = String(req.extra?.['url'] ?? parsed['url'] ?? req.id ?? '').trim();
    if (!url) throw this.playError(ctx.sourceId, '缺少播放地址（extra.url）');

    const prepared = await rt.prepare({
      jar, api: String(rule.site.api ?? ''), ext: rule.site.ext,
      // `#891` 必须带站点身份：日志要能报出站点名，网盘 cookie 也要按站点匹配，
      // 否则会退化成「站点「」已注入 cookie」并把无关 cookie 塞进 ext
      key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
    });
    const raw = await rt.call(prepared.className, 'playerContent', [flag, url, []]);
    return this.finishPlay(parseCatvodPlay(raw), ctx);
  }

  /**
   * `#913` **CNTV 旧 HLS 域名已下线**：源脚本（cntv/远程 dxawi 同一份）写死
   * `hls.cntv.myhwcdn.cn/asp/hls/2000/0303000a/3/default/<pid>/2000.m3u8`。
   *
   * 实测（2026-12-01）：`myhwcdn.cn` 已 NXDOMAIN；`hls.cntv.myalicdn.com` 被 DNS 指到
   * `offline.specialcdnstatus.com`（169.254.254.254）。同 pid 换到 CNTV 现行 CDN
   * `newcntv.qcloudcdn.com/asp/hls/main/0303000a/3/default/<pid>/main.m3u8?maxbr=2048`
   * 连测 3 个栏目 9 个 pid **全部 200**（含子播放列表）。
   *
   * 只改「域名已死 + 路径形状完全匹配」的这一种；其余 URL 原样返回，不猜。
   */
  private repairPlayUrl(url: string): string {
    return repairCntvPlayUrl(url);
  }

  /**
   * `parse > 0` 的播放结果统一收口（jar / catvod 共用）：
   * 配了用户解析模板就走；没配如实报错；B 站 CDN 补 Referer。
   */
  private finishPlay(play: ReturnType<typeof parseCatvodPlay>, ctx: EngineContext): UnifiedPlay {
    if (play.needParse) {
      /**
       * `parse > 0`：需要外部解析服务。用户配了模板就走他的；
       * 没配就如实报错 —— 绝不悄悄接一个公共解析接口。
       */
      const viaUser = play.url ? this.opts.resolveParse?.(play.url) : undefined;
      if (viaUser) {
        return { url: viaUser, format: 'unknown' };
      }
      throw this.playError(
        ctx.sourceId,
        '该源需要外部解析接口（parse>0）；本仓不内置解析。可在「设置 · TVBox 外部解析」里填自己的解析地址，或改用直链源',
      );
    }
    if (!play.url) throw this.playError(ctx.sourceId, play.reason ?? '没有解析出播放地址');
    /**
     * `#893p` **B 站 CDN 反盗链**：`upos-sz-*.bilivideo.com` / `hdslb.com` 直链必须带
     * `Referer: https://www.bilibili.com`，否则 403（用户实测：B 站系封面已恢复、
     * 详情能出线路，但播放全失败）。spider 的 playerContent 常不返回 header，
     * 这里按已知域名兜底补一条——与本仓「headers→referer→服务端代理」链路配套。
     */
    const headers: Record<string, string> = { ...(play.headers ?? {}) };
    if (!headers['Referer'] && !headers['referer'] && /bilivideo|bilibili|hdslb|upos-sz/i.test(play.url)) {
      headers['Referer'] = 'https://www.bilibili.com';
    }
    /**
     * `#941` `proxy://` 是 spider 的**本地代理**协议（B 站系返回
     * `proxy://do=bili&aid=…&type=mpd`）。交给播放器前换成 server 的同构路由，
     * 由 `/api/tvbox/jar-proxy` 调静态 `proxy(Map)` 并回写 MPD/流。
     */
    const resolved = /^proxy:\/\//i.test(play.url)
      ? rewriteProxyUrl(play.url, ctx.sourceId)
      : play.url;
    const url = this.repairPlayUrl(resolved);
    return {
      url,
      ...(Object.keys(headers).length ? { headers } : {}),
      format: /\.m3u8(\?|$)/i.test(url) ? 'm3u8' : /\.mp4(\?|$)/i.test(url) ? 'mp4' : 'unknown',
    };
  }

  private playError(sourceId: string, reason: string): EngineError {
    return new EngineError('RULE_PARSE', 'parse', {
      engine: this.kind,
      sourceId,
      input: reason,
      trace: [],
    });
  }

  /**
   * drpy 搜索：`searchUrl` 用 `**` 作关键词占位（drpy 生态约定），
   * 兼容 `{wd}` / `{key}` 写法。结果用同一个「二级」模板解析。
   */
  async search(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedListResult> {
    const empty = (hint: string): UnifiedListResult => ({
      items: [],
      page: { page: 1, pageCount: 0, total: 0, hasMore: false },
      hint,
    });
    // `#892` jar 源搜索：`searchContent(key, quick)` 2 参为主流；
    // ABI 还有可选 3 参重载 `(key, quick, pg)`（翻页）。翻页先试 3 参，签名不匹配回落 2 参。
    if (rule.triage.runtime === 'jar') return this.jarSearch(rule, req, ctx, empty);
    if (rule.triage.runtime === 'py') return this.pySearch(rule, req, ctx, empty);
    if (this.isCatvod(rule)) return this.catvodSearch(rule, req, ctx,
      (hint: string): UnifiedListResult => ({
        items: [], page: { page: 1, pageCount: 0, total: 0, hasMore: false }, hint,
      }));
    if (rule.triage.flavor !== 'drpy' && rule.triage.flavor !== 'js-local') {
      return empty(`该源归 ${rule.triage.runtime} 运行时，搜索尚未接通（${rule.triage.reason}）`);
    }
    if (!rule.ruleText) return empty('缺少规则原文（_ruleText），无法解析 searchUrl');

    const parsed = parseDrpyRule(rule.ruleText);
    if (!parsed.ok) return empty(`规则解析失败：${parsed.reason}`);
    const tpl = String(parsed.parsed.rule.searchUrl ?? '').trim();
    if (!tpl) return empty('规则里没有 searchUrl');

    const kw = encodeURIComponent(String(req.keyword ?? ''));
    const href = expandTemplate(
      tpl.replace(/\*\*/g, kw).replace(/\{(wd|key|keyword)\}/gi, kw),
      { fypage: Math.max(1, Number(req.page) || 1) },
    );
    const url = absoluteUrl(href, String(parsed.parsed.rule.host ?? ''));

    let html: string;
    try {
      const res = await ctx.http.request(url, { headers: drpyHeaders(parsed.parsed.rule), signal: ctx.signal });
      html = typeof res.body === 'string' ? res.body : String(res.body ?? '');
    } catch (e) {
      return empty(`搜索请求失败：${e instanceof Error ? e.message : String(e)}`);
    }
    const items = categoryList(parsed.parsed, html, url, {
      listUrl: url,
      headers: drpyHeaders(parsed.parsed.rule as Record<string, unknown>),
      host: String(parsed.parsed.rule.host ?? ''),
      request: this.syncRequest(),
    });
    if (!items.length) return empty('搜索页没有取到条目（可能无结果，或搜索模板未配置）');
    return {
      items: items.map((it) => ({
        id: it.id, kind: 'video' as const, title: it.title,
        ...(it.pic ? { cover: it.pic } : {}),
        layout: 'grid-card' as const,
        payload: { id: it.id, url: it.id }, raw: { fields: it.fields },
      })),
      page: { page: Math.max(1, Number(req.page) || 1), pageCount: 0, total: 0, hasMore: false },
    };
  }

  /**
   * jar 站点取数：`jarStore.ensure` → `dex 转换` → `侧车 call`（这三段都在 server 的 JarRuntime 里）。
   *
   * 分级降级（都要说清原因，绝不静默空列表）：
   *   未注入运行时 → 「需要 JVM 侧车」；
   *   没 jar 字段   → 「规则缺 jar」；
   *   下载/转换/调用失败 → 原样带出错误首行。
   */
  private async jarList(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    _ctx: EngineContext,
    mode: 'home' | 'category',
    tid: string,
  ): Promise<UnifiedListResult> {
    const empty = (hint: string): UnifiedListResult => ({
      items: [], page: { page: 1, pageCount: 0, total: 0, hasMore: false }, hint,
    });
    const rt = this.opts.jarRuntime;
    if (!rt) return empty('jar 源需要 JVM 侧车（D 阶段运行时未启用）');
    const jar = String(rule.site.jar ?? '').trim();
    if (!jar) return empty(missingJarHint(rule));

    const page = Math.max(1, Number(req.page) || 1);
    let className = classNameOf(rule.site.api);
    try {
      const prepared = await rt.prepare({
        jar, api: String(rule.site.api ?? ''), ext: rule.site.ext,
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });
      className = prepared.className || className;

      if (mode === 'category') {
        /**
         * `#892` **categoryContent 是 4 参数**：`(tid, pg, filter, extend)`。
         * 上游 ABI 见 FongMi `catvod/.../Spider.java`；extend 是用户选的筛选值
         * （`{年份: 2024, 地区: 大陆}`）。此前只传 3 个 ⇒ 反射找不到 4 参方法时
         * 抛 NoSuchMethod（「有分类但分类下没内容」的一类根因），找到 3 参重载的
         * spider 又拿不到筛选值。
         */
        const extend: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.filters ?? {})) {
          if (k === 'tid' || k === 'class' || k.startsWith('$')) continue; // $input/$action 是本仓约定
          extend[k] = v;
        }
        const raw = await rt.call(className, 'categoryContent', [
          tid, String(page), Object.keys(extend).length > 0, extend,
        ]);
        const parsed = parseCatvodList(raw);
        /**
         * `#893c` category 响应也要带该分类的筛选定义（用户实测：不同分类下的筛选项
         * 不一样，有些分类没有）。此前只有 home 带 filters，切分类后筛选条冻结在
         * 首页那一套。spider 若在 category 响应里给 filters，覆盖使用。
         */
        const catFilters = tidFilters(parsed, tid);
        const groups: FilterGroup[] = catFilters.map((g) => ({
          name: g.name, key: g.key,
          options: g.value.map((v) => ({ name: v.n, value: v.v })),
        }));
        return this.jarListResult(parsed, page, groups.length ? groups : undefined);
      }

      const raw = await rt.call(className, 'homeContent', [true]);
      const parsed = parseCatvodList(raw);
      /**
       * `#892` **分类（class）转成筛选条**，与内容列表一起返回。
       *
       * TVBox 的分类是**一级平铺**（不是多级树）——App 端「点源→分类→内容卡片」
       * 的交互里，分类就是筛选条的一种（key=tid）。此前 list 非空时 class 被直接丢掉，
       * 用户看到「有内容卡片但没分类」；list 为空时才把分类当卡片渲染，
       * 点卡片会走详情 —— 完全不对。
       *
       * spider 的 `filters`（年份/地区等二级筛选）随后追加；影院页已有
       * autoPickFirst（自动选第一个分类并立即加载），与 TV 端体验一致。
       */
      const groups: FilterGroup[] = [];
      if (parsed.classes.length) {
        groups.push({
          name: '分类',
          key: 'tid',
          options: parsed.classes.map((c) => ({ name: c.type_name, value: c.type_id })),
        });
      }
      const spiderFilters = tidFilters(parsed, tid);
      for (const g of spiderFilters) {
        groups.push({ name: g.name, key: g.key, options: g.value.map((v) => ({ name: v.n, value: v.v })) });
      }
      return this.jarListResult(parsed, page, groups.length ? groups : undefined);
    } catch (e) {
      return empty(`jar 源执行失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** 把解析结果映射成统一列表（分页 + 可选筛选条） */
  private jarListResult(parsed: ReturnType<typeof parseCatvodList>, page: number, filters?: FilterGroup[]): UnifiedListResult {
    const items = toUnifiedItems(parsed);
    return {
      items,
      ...(filters ? { filters } : {}),
      // `#905` 分页判定收在 `catvodPageInfo`（spider 不给 pagecount 时不能判死，见该函数头注）
      page: catvodPageInfo(parsed, page, items.length),
      ...(parsed.reason && !items.length && !filters ? { hint: parsed.reason } : {}),
    };
  }

  /**
   * `#891` E：Python 蜘蛛取数（`home` / `category`）。
   *
   * 与 jar 共用响应解析与「分类转筛选条」投影；区别只在取数通道（CPython 侧车）。
   * 运行时缺失 / 脚本加载失败 / 调用失败都如实带出原因。
   */
  private async pyList(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    _ctx: EngineContext,
    mode: 'home' | 'category',
    tid: string,
  ): Promise<UnifiedListResult> {
    const empty = (hint: string): UnifiedListResult => ({
      items: [], page: { page: 1, pageCount: 0, total: 0, hasMore: false }, hint,
    });
    const rt = this.opts.pyRuntime;
    if (!rt) return empty('Python 源需要 CPython 侧车（E 阶段运行时未启用）');

    const page = Math.max(1, Number(req.page) || 1);
    try {
      const prepared = await rt.prepare({
        api: String(rule.site.api ?? ''), ext: rule.site.ext,
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });

      if (mode === 'category') {
        const extend: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.filters ?? {})) {
          if (k === 'tid' || k === 'class' || k.startsWith('$')) continue;
          extend[k] = v;
        }
        const raw = await rt.call(prepared, 'categoryContent', [
          tid, String(page), Object.keys(extend).length > 0, extend,
        ]);
        const parsed = parseCatvodList(raw);
        const groups: FilterGroup[] = tidFilters(parsed, tid).map((g) => ({
          name: g.name, key: g.key, options: g.value.map((v) => ({ name: v.n, value: v.v })),
        }));
        return this.jarListResult(parsed, page, groups.length ? groups : undefined);
      }

      const raw = await rt.call(prepared, 'homeContent', [true]);
      const parsed = parseCatvodList(raw);
      const groups: FilterGroup[] = [];
      if (parsed.classes.length) {
        groups.push({
          name: '分类',
          key: 'tid',
          options: parsed.classes.map((c) => ({ name: c.type_name, value: c.type_id })),
        });
      }
      for (const g of tidFilters(parsed, tid)) {
        groups.push({ name: g.name, key: g.key, options: g.value.map((v) => ({ name: v.n, value: v.v })) });
      }
      return this.jarListResult(parsed, page, groups.length ? groups : undefined);
    } catch (e) {
      return empty(`Python 源执行失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `#891` E：Python 详情（`detailContent([id])` → 统一详情） */
  private async pyDetail(rule: CompiledTvBoxSite, id: string, _ctx: EngineContext): Promise<UnifiedDetail> {
    const fail = (reason: string): UnifiedDetail => ({
      id, kind: 'video', title: id, chapters: [], tocError: reason,
    });
    const rt = this.opts.pyRuntime;
    if (!rt) return fail('Python 源需要 CPython 侧车（E 阶段运行时未启用）');
    try {
      const prepared = await rt.prepare({
        api: String(rule.site.api ?? ''), ext: rule.site.ext,
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });
      const raw = await rt.call(prepared, 'detailContent', [[id]]);
      const parsed = parseCatvodDetail(raw);
      const unified = toUnifiedDetail(parsed, id);
      if (parsed.reason) unified.tocError = parsed.reason;
      return unified;
    } catch (e) {
      return fail(`Python 详情失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `#891` E：Python 播放（`playerContent(flag, url, [])`） */
  private async pyPlay(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedPlay> {
    const rt = this.opts.pyRuntime;
    if (!rt) throw this.playError(ctx.sourceId, 'Python 源需要 CPython 侧车（E 阶段运行时未启用）');
    const payload = payloadOf(req);
    const flag = String(req.extra?.['flag'] ?? payload['flag'] ?? '').trim();
    const url = String(req.extra?.['url'] ?? payload['url'] ?? req.id ?? '').trim();
    if (!url) throw this.playError(ctx.sourceId, '缺少播放地址（extra.url）');
    let raw: string;
    try {
      const prepared = await rt.prepare({
        api: String(rule.site.api ?? ''), ext: rule.site.ext,
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });
      raw = await rt.call(prepared, 'playerContent', [flag, url, []]);
    } catch (e) {
      throw this.playError(ctx.sourceId, `Python 播放失败：${e instanceof Error ? e.message : String(e)}`);
    }
    return this.finishPlay(parseCatvodPlay(raw), ctx);
  }

  /** `#891` E：Python 搜索（`searchContent(key, quick, pg)`） */
  private async pySearch(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    _ctx: EngineContext,
    empty: (hint: string) => UnifiedListResult,
  ): Promise<UnifiedListResult> {
    const rt = this.opts.pyRuntime;
    if (!rt) return empty('Python 源需要 CPython 侧车（E 阶段运行时未启用）');
    const kw = String(req.keyword ?? '').trim();
    if (!kw) return empty('缺少搜索关键词');
    const page = Math.max(1, Number(req.page) || 1);
    try {
      const prepared = await rt.prepare({
        api: String(rule.site.api ?? ''), ext: rule.site.ext,
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });
      const raw = await rt.call(prepared, 'searchContent', [kw, false, String(page)]);
      const parsed = parseCatvodList(raw);
      const items = toUnifiedItems(parsed);
      if (!items.length) return empty(parsed.reason ?? '搜索没有结果');
      return { items, page: catvodPageInfo(parsed, page, items.length) };
    } catch (e) {
      return empty(`Python 搜索失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** catvod 求值预算：网络等待由 worker 同步 rpc 让出，这里只管纯计算 */
  private catvodTimeout(ctx: EngineContext): number {
    return Math.max(5_000, Number(ctx.jsComputeTimeoutMs) || 20_000);
  }

  /**
   * catvod 脚本的宿主 RPC：worker 里 `java.ajax/java.post` 是**同步**语义，
   * 实际取网回到这里用 `ctx.http` 异步做（worker 线程用 SAB 等）。
   *
   * 只放行 `http`：catvod 蜘蛛的其它 hiker 能力（`local`/`assets`）本就不该在桌面端执行。
   */
  private catvodRpc(ctx: EngineContext): (method: string, args: unknown) => Promise<unknown> {
    return async (method, args) => {
      if (method !== 'http') throw new Error(`catvod 脚本调用了不支持的宿主方法：${method}`);
      const a = (args ?? {}) as {
        url?: unknown; method?: unknown; body?: unknown; headers?: unknown;
      };
      const url = String(a.url ?? '').trim();
      if (!url) throw new Error('catvod HTTP 缺少 url');
      const rawMethod = String(a.method ?? 'GET').toUpperCase();
      const methodName = (['GET', 'POST', 'PUT', 'DELETE', 'HEAD'] as const).includes(
        rawMethod as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD',
      )
        ? (rawMethod as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD')
        : 'GET';
      const headers = a.headers && typeof a.headers === 'object'
        ? Object.fromEntries(
          Object.entries(a.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
        )
        : undefined;
      const body = a.body == null
        ? undefined
        : typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
      // `#913` 站点侧已变更的断裂点（只修请求怎么发，不碰脚本解析）
      const patched = await repairCatvodRequest({
        url,
        method: methodName,
        ...(headers ? { headers } : {}),
        http: ctx.http,
        signal: ctx.signal,
      });
      const finalHeaders = patched.headers ?? headers;
      const res = await ctx.http.request(patched.url, {
        method: methodName,
        ...(finalHeaders ? { headers: finalHeaders } : {}),
        ...(body !== undefined ? { body } : {}),
        signal: ctx.signal,
      });
      harvestIkanbotPage(patched.url, res.body);
      return { body: res.body, headers: res.headers, code: res.status };
    };
  }

  /**
   * 是否为 catvod JS spider。
   *
   * 线上站点分诊已经给出 `flavor='catvod'`；但本地导入的 `.js` 资产一律是
   * `localjs://` ⇒ 分诊只敢写 `js-local`（不读正文无法区分 drpy / catvod）。
   * 这里按**正文特征**补一刀：drpy 规则是 `var rule={…}`，catvod 一定是 ESM
   * （`import … from` / `export …` / `__jsEvalReturn`）。
   */
  private isCatvod(rule: CompiledTvBoxSite): boolean {
    if (rule.triage.flavor === 'catvod') return true;
    if (rule.triage.flavor !== 'js-local' || !rule.ruleText) return false;
    return isCatvodScript(rule.ruleText);
  }

  /**
   * `#1087` **同步取数通道**：drpy 的 `lazy`（改写 input 出直链）与 `一级:'js:…'`
   * （列表脚本自己发请求）共用同一个入口。
   *
   * 为什么必须在引擎实例上收口：两条路径都要「同步」HTTP（脚本是同步写法），
   * 宿主可用 `lazyRequest` 换栈（测试注入桩、桌面端换自己的传输），
   * 各写一份就会出现「播放能取、列表不能取」这种半套行为。
   */
  private syncRequest(): (url: string, headers?: Record<string, string>) => string {
    const injected = this.opts.lazyRequest;
    return (url: string, headers?: Record<string, string>): string => {
      if (injected) return injected(url);
      const res = curlSyncFetch({
        url,
        method: 'GET',
        headers: headers ?? { 'User-Agent': 'Mozilla/5.0' },
        timeoutMs: 15_000,
      });
      return res.body;
    };
  }

  /**
   * `#891` C4：catvod JS spider 取数（`home` / `category`）。
   *
   * 与 jar 共用同一套响应解析与「分类转筛选条」的投影（见 `jarListResult`），
   * 区别只在取数通道：jar 走 JVM 侧车，这里走 JS worker 沙箱。
   */
  private async catvodList(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    ctx: EngineContext,
    mode: 'home' | 'category',
    tid: string,
  ): Promise<UnifiedListResult> {
    const empty = (hint: string): UnifiedListResult => ({
      items: [], page: { page: 1, pageCount: 0, total: 0, hasMore: false }, hint,
    });
    const page = Math.max(1, Number(req.page) || 1);
    const extend: Record<string, string> = {};
    if (mode === 'category') {
      for (const [k, v] of Object.entries(req.filters ?? {})) {
        if (k === 'tid' || k === 'class' || k.startsWith('$')) continue;
        extend[k] = v;
      }
    }

    let graph;
    try {
      graph = await loadCatvodGraph({
        site: rule.site,
        ruleText: rule.ruleText,
        ctx,
        loader: this.opts.catvodModuleLoader,
        cache: this.catvodModuleCache,
      });
    } catch (e) {
      return empty(`catvod 源加载失败：${e instanceof Error ? e.message : String(e)}`);
    }

    let raw: string;
    try {
      raw = await runCatvod({
        sandbox: ctx.sandbox,
        site: rule.site,
        action: mode,
        entryId: graph.entryId,
        modules: graph.modules,
        page,
        tid,
        filter: Object.keys(extend).length > 0,
        extend,
        timeoutMs: this.catvodTimeout(ctx),
        rpc: this.catvodRpc(ctx),
      });
    } catch (e) {
      return empty(`catvod 源执行失败：${e instanceof Error ? e.message : String(e)}`);
    }

    const parsed = parseCatvodList(raw);
    const groups: FilterGroup[] = [];
    if (mode === 'home' && parsed.classes.length) {
      groups.push({
        name: '分类',
        key: 'tid',
        options: parsed.classes.map((c) => ({ name: c.type_name, value: c.type_id })),
      });
    }
    for (const g of tidFilters(parsed, tid)) {
      groups.push({ name: g.name, key: g.key, options: g.value.map((v) => ({ name: v.n, value: v.v })) });
    }
    const result = this.jarListResult(parsed, page, groups.length ? groups : undefined);
    this.rememberCatvodHints(ctx, result.items);
    return result;
  }

  /** `#891` C4：catvod 搜索（`search(key, quick, page)`） */
  private async catvodSearch(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    ctx: EngineContext,
    empty: (hint: string) => UnifiedListResult,
  ): Promise<UnifiedListResult> {
    const kw = String(req.keyword ?? '').trim();
    if (!kw) return empty('缺少搜索关键词');
    const page = Math.max(1, Number(req.page) || 1);

    let graph;
    try {
      graph = await loadCatvodGraph({
        site: rule.site,
        ruleText: rule.ruleText,
        ctx,
        loader: this.opts.catvodModuleLoader,
        cache: this.catvodModuleCache,
      });
    } catch (e) {
      return empty(`catvod 源加载失败：${e instanceof Error ? e.message : String(e)}`);
    }

    let raw: string;
    try {
      raw = await runCatvod({
        sandbox: ctx.sandbox,
        site: rule.site,
        action: 'search',
        entryId: graph.entryId,
        modules: graph.modules,
        keyword: kw,
        page,
        timeoutMs: this.catvodTimeout(ctx),
        rpc: this.catvodRpc(ctx),
      });
    } catch (e) {
      return empty(`catvod 源执行失败：${e instanceof Error ? e.message : String(e)}`);
    }

    const parsed = parseCatvodList(raw);
    const items = toUnifiedItems(parsed);
    if (!items.length) return empty(parsed.reason ?? '搜索没有结果');
    this.rememberCatvodHints(ctx, items);
    return { items, page: catvodPageInfo(parsed, page, items.length) };
  }

  /**
   * `#915` 记住列表项的展示信息（名称/封面），供随后的详情补齐。
   *
   * 只记「名称确实不同于 id」的项：`toUnifiedItems` 对无名条目会用 id 当标题，
   * 若把这种也记下来，详情仍会显示 hash —— 等于没修。
   */
  private rememberCatvodHints(ctx: EngineContext, items: UnifiedItem[]): void {
    if (!items.length) return;
    const now = Date.now();
    for (const it of items) {
      const title = it.title && it.title !== it.id ? String(it.title) : '';
      const cover = it.cover ? String(it.cover) : '';
      if (!title && !cover) continue;
      if (this.catvodItemHints.size >= CATVOD_HINT_MAX) {
        const oldest = this.catvodItemHints.keys().next().value;
        if (oldest) this.catvodItemHints.delete(oldest);
      }
      this.catvodItemHints.set(`${ctx.sourceId}\u0000${it.id}`, {
        ...(title ? { title } : {}),
        ...(cover ? { cover } : {}),
        at: now,
      });
    }
  }

  /** 取列表项兜底信息（过期即删） */
  private catvodHint(ctx: EngineContext, id: string): { title?: string; cover?: string } | undefined {
    const key = `${ctx.sourceId}\u0000${id}`;
    const hit = this.catvodItemHints.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > CATVOD_HINT_TTL_MS) {
      this.catvodItemHints.delete(key);
      return undefined;
    }
    return { ...(hit.title ? { title: hit.title } : {}), ...(hit.cover ? { cover: hit.cover } : {}) };
  }

  /** `#891` C4：catvod 详情（`detail(id)`） */
  private async catvodDetail(rule: CompiledTvBoxSite, id: string, ctx: EngineContext): Promise<UnifiedDetail> {
    const fail = (reason: string): UnifiedDetail => ({
      id, kind: 'video', title: id, chapters: [], tocError: reason,
    });
    if (!id) return fail('缺少详情 id');

    let graph;
    try {
      graph = await loadCatvodGraph({
        site: rule.site,
        ruleText: rule.ruleText,
        ctx,
        loader: this.opts.catvodModuleLoader,
        cache: this.catvodModuleCache,
      });
    } catch (e) {
      return fail(`catvod 源加载失败：${e instanceof Error ? e.message : String(e)}`);
    }

    try {
      const raw = await runCatvod({
        sandbox: ctx.sandbox,
        site: rule.site,
        action: 'detail',
        entryId: graph.entryId,
        modules: graph.modules,
        id,
        timeoutMs: this.catvodTimeout(ctx),
        rpc: this.catvodRpc(ctx),
      });
      const parsed = parseCatvodDetail(raw);
      const unified = toUnifiedDetail(parsed, id, this.catvodHint(ctx, id));
      if (parsed.reason) unified.tocError = parsed.reason;
      return unified;
    } catch (e) {
      return fail(`catvod 详情失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `#891` C4：catvod 播放（`play(flag, url, [])`） */
  private async catvodPlay(rule: CompiledTvBoxSite, req: UnifiedRequest, ctx: EngineContext): Promise<UnifiedPlay> {
    const payload = payloadOf(req);
    const flag = String(req.extra?.['flag'] ?? payload['flag'] ?? '').trim();
    const url = String(req.extra?.['url'] ?? payload['url'] ?? req.id ?? '').trim();
    if (!url) throw this.playError(ctx.sourceId, '缺少播放地址（extra.url）');

    let graph;
    try {
      graph = await loadCatvodGraph({
        site: rule.site,
        ruleText: rule.ruleText,
        ctx,
        loader: this.opts.catvodModuleLoader,
        cache: this.catvodModuleCache,
      });
    } catch (e) {
      throw this.playError(ctx.sourceId, `catvod 源加载失败：${e instanceof Error ? e.message : String(e)}`);
    }

    let raw: string;
    try {
      raw = await runCatvod({
        sandbox: ctx.sandbox,
        site: rule.site,
        action: 'play',
        entryId: graph.entryId,
        modules: graph.modules,
        flag,
        url,
        timeoutMs: this.catvodTimeout(ctx),
        rpc: this.catvodRpc(ctx),
      });
    } catch (e) {
      throw this.playError(ctx.sourceId, `catvod 播放失败：${e instanceof Error ? e.message : String(e)}`);
    }
    return this.finishPlay(parseCatvodPlay(raw), ctx);
  }

  /**
   * `#892` jar 源搜索。
   *
   * ABI：`searchContent(key, quick)` 2 参为主流；可选 3 参重载带 `pg`。
   * 第 1 页用 2 参（兼容面最广）；翻页先试 3 参，`NoSuchMethod` 回落 2 参
   * —— 不支持分页的 spider 第 2 页起会重复第 1 页结果，如实交给 UI 的 hasMore=false。
   */
  private async jarSearch(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    _ctx: EngineContext,
    empty: (hint: string) => UnifiedListResult,
  ): Promise<UnifiedListResult> {
    const rt = this.opts.jarRuntime;
    if (!rt) return empty('jar 源需要 JVM 侧车（D 阶段运行时未启用）');
    const jar = String(rule.site.jar ?? '').trim();
    if (!jar) return empty(missingJarHint(rule));
    const kw = String(req.keyword ?? '').trim();
    if (!kw) return empty('缺少搜索关键词');
    const page = Math.max(1, Number(req.page) || 1);

    try {
      const prepared = await rt.prepare({
        jar, api: String(rule.site.api ?? ''), ext: rule.site.ext,
        key: String(rule.site.key ?? ''), name: String(rule.site.name ?? ''),
      });
      const className = prepared.className || classNameOf(rule.site.api);
      let raw: string;
      if (page > 1) {
        try {
          raw = await rt.call(className, 'searchContent', [kw, false, String(page)]);
        } catch {
          raw = await rt.call(className, 'searchContent', [kw, false]);
        }
      } else {
        raw = await rt.call(className, 'searchContent', [kw, false]);
      }
      return this.jarListResult(parseCatvodList(raw), page);
    } catch (e) {
      return empty(`jar 搜索失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async drpyList(
    rule: CompiledTvBoxSite,
    req: UnifiedRequest,
    ctx: EngineContext,
    tid: string,
  ): Promise<UnifiedListResult> {
    const empty = (hint: string): UnifiedListResult => ({
      items: [],
      page: { page: 1, pageCount: 0, total: 0, hasMore: false },
      hint,
    });

    if (rule.triage.flavor !== 'drpy' && rule.triage.flavor !== 'js-local') {
      return empty(`该源归 ${rule.triage.runtime} 运行时，首页/分类取数尚未接通（${rule.triage.reason}）`);
    }
    if (!rule.ruleText) {
      return empty('缺少规则原文（_ruleText）：请通过「本地蜘蛛」导入 .js 规则文件，或等待在线规则解析接通');
    }
    const parsed = parseDrpyRule(rule.ruleText);
    if (!parsed.ok) return empty(`规则解析失败：${parsed.reason}`);

    const page = Math.max(1, Number(req.page) || 1);
    const href = expandTemplate(String(parsed.parsed.rule.url ?? ''), {
      fyclass: tid,
      fypage: page,
      ...(req.filters ?? {}),
    });
    if (!href) return empty('规则里没有 url 模板');
    const url = absoluteUrl(href, String(parsed.parsed.rule.host ?? ''));

    let html: string;
    try {
      const res = await ctx.http.request(url, { headers: drpyHeaders(parsed.parsed.rule), signal: ctx.signal });
      html = typeof res.body === 'string' ? res.body : String(res.body ?? '');
    } catch (e) {
      return empty(`取页失败：${e instanceof Error ? e.message : String(e)}`);
    }
    // 首页没指定 tid 时，用分类表的第一类作为默认列表（与 drpy 首页行为一致）
    const classes = parseClass(parsed.parsed.rule, html);
    if (!html.trim()) {
      /**
       * `#1087` 官方源常见「首页地址必须带分类」：`url` 里 `channel=fyclass` 留空就返回 4xx/空。
       * 静态分类（`class_name`/`class_url`）能算出来时，把分类给出去让用户/影院页选，
       * 而不是一句「站点返回空内容」把整条源判死。
       */
      if (classes.length) {
        return {
          items: classes.map((c) => ({
            id: c.tid, kind: 'video' as const, title: c.name, layout: 'grid-card',
            payload: { tid: c.tid, kind: 'category' }, raw: c,
          })),
          page: { page, pageCount: 0, total: 0, hasMore: false },
          hint: '首页为空，以下为分类（可用 extra.tid 分类取数）',
        };
      }
      return empty('站点返回空内容');
    }
    const effectiveTid = tid || classes[0]?.tid || '';
    let listUrl = url;
    let htmlUrl = url;
    if (!tid && effectiveTid) {
      const again = expandTemplate(String(parsed.parsed.rule.url ?? ''), {
        fyclass: effectiveTid, fypage: page, ...(req.filters ?? {}),
      });
      listUrl = absoluteUrl(again, String(parsed.parsed.rule.host ?? ''));
      if (listUrl !== url) {
        try {
          const res2 = await ctx.http.request(listUrl, { headers: drpyHeaders(parsed.parsed.rule), signal: ctx.signal });
          html = typeof res2.body === 'string' ? res2.body : String(res2.body ?? '');
          htmlUrl = listUrl;
        } catch { /* 保留首页 HTML，下面照常尝试解析 */ }
      }
    }

    const items = categoryList(parsed.parsed, html, htmlUrl, {
      listUrl: htmlUrl,
      tid: effectiveTid,
      headers: drpyHeaders(parsed.parsed.rule as Record<string, unknown>),
      host: String(parsed.parsed.rule.host ?? ''),
      request: this.syncRequest(),
    });
    const out: UnifiedItem[] = items.map((it) => ({
      id: it.id,
      kind: 'video',
      title: it.title,
      ...(it.pic ? { cover: it.pic } : {}),
      layout: 'grid-card',
      payload: { id: it.id, url: it.id },
      raw: { fields: it.fields },
    }));
    if (!out.length && classes.length) {
      // 列表模板没命中时，至少把分类返回给用户（而不是白屏）
      return {
        items: classes.map((c) => ({
          id: c.tid, kind: 'video' as const, title: c.name, layout: 'grid-card',
          payload: { tid: c.tid, kind: 'category' }, raw: c,
        })),
        page: { page: 1, pageCount: 0, total: 0, hasMore: false },
        hint: '列表模板未命中，以下为分类（可用 extra.tid 分类取数）',
      };
    }
    return {
      items: out,
      page: { page, pageCount: 0, total: 0, hasMore: out.length > 0 },
      ...(out.length ? {} : { hint: '规则解析成功，但列表选择器没有取到条目' }),
    };
  }
}

/**
 * 取出客户端 payload（`detail`/`play` 的 `id` 可能是 `JSON.stringify(payload)`）。
 *
 * 这是本仓的既有契约，不是 TVBox 的：`VDetailOverlay` 传 `JSON.stringify(s.payload)`，
 * `PlayOverlay` 传 `JSON.stringify(chapter.payload)`。引擎必须两边都认。
 */
function payloadOf(req: UnifiedRequest): Record<string, unknown> {
  if (req.extra && typeof req.extra === 'object') {
    const e = req.extra as Record<string, unknown>;
    if (e['vodId'] || e['url'] || e['flag']) return e;
  }
  const raw = String(req.id ?? '').trim();
  if (raw.startsWith('{')) {
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      if (o && typeof o === 'object') return o;
    } catch {
      // 不是 JSON 就当裸 id
    }
  }
  return {};
}

/** 详情用的 vod_id：优先 payload.vodId，其次裸 id */
function resolvePayloadId(req: UnifiedRequest): string {
  const p = payloadOf(req);
  const fromPayload = String(p['vodId'] ?? p['id'] ?? '').trim();
  if (fromPayload) return fromPayload;
  return String(req.id ?? '').trim();
}

/**
 * `#892` 取当前分类下的 spider 二级筛选定义。
 *
 * TVBox 的 `filters` 以 type_id 为键（`{"1": [{key,name,value}]}`）：
 * 首页时分类未定，取**第一个有筛选的分类**（与 TV 端行为一致——进入源先看第一个分类的筛选）。
 */
function tidFilters(parsed: ReturnType<typeof parseCatvodList>, tid: string): CatvodFilterGroup[] {
  if (tid && parsed.filters[tid]) return parsed.filters[tid]!;
  for (const groups of Object.values(parsed.filters)) {
    if (groups.length) return groups;
  }
  return [];
}

/**
 * 正文特征判断 catvod ESM 脚本。
 *
 * 只在 `js-local`（本地导入 .js）上作补充判据，避免把 drpy 的 `var rule=` 误判。
 */
function isCatvodScript(text: string): boolean {
  if (/\b__jsEvalReturn\s*\(/.test(text)) return true;
  return /(^|[\n;])\s*(import\s+[^;]*?\s+from\s+['"]|export\s+(?:default|function|async\s+function|\{|\*))/.test(text);
}

/**
 * TVBox 的类名约定：`api` 常写 `csp_Xxx`（对应 `com.github.catvod.spider.Xxx`），
 * 也允许直接写全限定名。缺包名时补上默认前缀。
 */
export function classNameOf(api: string): string {
  let a = String(api ?? '').trim();
  if (!a) return '';
  if (a.includes('.')) return a;
  if (a.startsWith('csp_')) a = a.slice(4);
  return `com.github.catvod.spider.${a}`;
}

/**
 * 「缺 jar」的统一文案。
 *
 * 必须与「源本身没数据」区分开：前者是**配置缺运行时**，后者是站点/接口问题。
 * 文案里保留「jar 字段」四个字，兼容既有的诊断/测试匹配。
 */
export function missingJarHint(rule: CompiledTvBoxSite): string {
  const site = rule.site;
  const hint = rule.triage.classHint;
  const api = String(site.api ?? '').trim();
  const who = hint ? `api=csp_${hint}` : `api=${api.slice(0, 48) || '(空)'}`;
  return `该源需要 jar 但未提供（jar 字段为空，type=${site.type} 的 spider 类站点 ${who}）`;
}

/** 相对 url 按规则 host 补全（`host` 本身可能是带路径的根） */
function absoluteUrl(href: string, host: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  if (!host) return href;
  if (href.startsWith('/')) {
    const m = /^(https?:\/\/[^/]+)/.exec(host);
    return m ? `${m[1]}${href}` : `${host.replace(/\/$/, '')}${href}`;
  }
  return `${host.replace(/\/$/, '')}/${href.replace(/^\.\//, '')}`;
}

/** drpy 规则里常见的 UA 占位符（与上游常量同值） */
const DRPY_UA: Record<string, string> = {
  UA: 'Mozilla/5.0',
  MOBILE_UA: 'Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36',
  PC_UA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0.4638.54 Safari/537.36',
  UC_UA: 'Mozilla/5.0 (Linux; U; Android 9; zh-CN; MI 9 Build/PKQ1.181121.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/57.0.2987.108 UCBrowser/12.5.5.1035 Mobile Safari/537.36',
  IOS_UA: 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
};

/**
 * drpy 规则的请求头：把它写的 `User-Agent: 'MOBILE_UA'` 这类占位换成真实 UA，
 * 其余原样透传。真实站点大量按 UA 分移动/桌面版，统一 `Mozilla/5.0` 会拿到空列表。
 */
export function drpyHeaders(rule: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { 'User-Agent': 'Mozilla/5.0' };
  const h = rule['headers'];
  if (!h || typeof h !== 'object' || Array.isArray(h)) return out;
  for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
    if (typeof v !== 'string') continue;
    if (k.toLowerCase() === 'user-agent' && DRPY_UA[v]) out['User-Agent'] = DRPY_UA[v]!;
    else out[k] = v;
  }
  return out;
}

/** 媒体直链判断（`二级:'*'` / `lazy:''` 的源直接起播用） */
export function isDirectMediaUrl(url: string): boolean {
  return /\.(m3u8|mp4|m4v|flv|ts|mp3|m4a|aac|flac|wav|ogg|opus|m3u)(\?|#|$)/i.test(String(url ?? ''));
}

/** 直链 → 播放格式（与 `UnifiedPlay.format` 对齐） */
export function mediaFormat(url: string): 'm3u8' | 'mp4' | 'audio' | 'unknown' {
  const s = String(url ?? '');
  if (/\.m3u8(\?|#|$)/i.test(s)) return 'm3u8';
  if (/\.mp4(\?|#|$)/i.test(s)) return 'mp4';
  if (/\.(mp3|m4a|aac|flac|wav|ogg|opus)(\?|#|$)/i.test(s)) return 'audio';
  return 'unknown';
}

/**
 * `#913` CNTV 旧 HLS 域名 → 现行 CDN（判据与实测见 `TvBoxEngine.repairPlayUrl`）。
 * 导出供单测直接锁住「只改这一种形状」。
 */
export function repairCntvPlayUrl(url: string): string {
  const s = String(url ?? '').trim();
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return s;
  }
  if (!/^(hls\.cntv\.myhwcdn\.cn|hls\.cntv\.myalicdn\.com)$/i.test(u.hostname)) return s;
  const m = /^\/asp\/hls\/[^/]+\/([^/]+)\/3\/default\/([^/]+)\/[^/]+\.m3u8$/i.exec(u.pathname);
  if (!m) return s;
  return `https://newcntv.qcloudcdn.com/asp/hls/main/${m[1]}/3/default/${m[2]}/main.m3u8?maxbr=2048`;
}
