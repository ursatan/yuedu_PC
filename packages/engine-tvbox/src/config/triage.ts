/**
 * 站点分诊：一条 site 该交给哪个运行时
 *
 * 这是整个 TVBox 接入里**最关键的单个函数**——它决定：
 *   · 导入预览里「能跑 / 需要运行时 / 不支持」的计数（用户看到的结论）；
 *   · 源管理页的状态列与筛选；
 *   · 后续派生成什么 kind 的源（cms → maccms 引擎，其余 → tvbox 引擎）。
 *
 * 判据来自上游 `ApiConfig.getCSP:739-747`：**真正决定运行时的是 `api` 的形态，不是 `type`**。
 * 同一个 `type=3`，`api` 写 `xxx.js` 就是 JS spider（本仓能跑），写 `csp_Xxx` 就是 jar（要 JVM 侧车）。
 * 只看 `type` 会把这两类混为一谈（v1 报告就是这么误判的）。
 */

import type { TvBoxSite } from './model';
import { isArmGuardApi } from './guard';

export type TvBoxRuntime = 'cms' | 'js' | 'py' | 'jar' | 'local' | 'unknown';

/**
 * 当前分支的接通状态：
 *   - `ready`   —— 现在就能跑（cms 走 maccms 引擎，已实现）
 *   - `planned` —— 归了运行时，但本仓还没接（js/jar/py 分别是阶段 C/D/E）
 *   - `blocked` —— 结构上就不做（依赖本地包/内置资源、Android 专有）
 */
export type TriageStatus = 'ready' | 'planned' | 'blocked';

export interface Triage {
  runtime: TvBoxRuntime;
  /** JS 运行时内的方言（只有 `runtime==='js'` 时有）：drpy 规则 ≈ 语料 92.5% */
  flavor?: 'drpy' | 'catvod' | 'js-local';
  /** 仅 `cms` 有：XML（type 0）还是 JSON（type 1） */
  cmsFormat?: 'xml' | 'json';
  /** jar 类名提示（`csp_Xxx` 去前缀后的 `Xxx`），给诊断面板用 */
  classHint?: string;
  /**
   * `runtime==='jar'` 且必须由外部 jar/spider 提供类实现。
   * 导入/体检用它区分「源本身没数据」与「缺 jar 运行时」，报错文案不再混在一起。
   */
  needsJar?: boolean;
  status: TriageStatus;
  /** 给人看的一句话（导入预览/源管理页直接显示） */
  reason: string;
}

/** `proxy:` / `assets:` / `clan:` / `file:` / `to:` / `img+` 这类**不是网络地址**的 api */
const LOCAL_SCHEME = /^(proxy|assets|file|clan|to|img\+)\s*:/i;

/**
 * 本仓自己的「本地资产」协议（`#891` B2）：用户把 `.py` / `.jar` / `.js` 文件**导入**到应用数据目录后，
 * 派生源的 api 就写成这个形态。
 *
 * `localpy://<内容哈希>/<文件名>` —— 用内容哈希而不是绝对路径：
 *   · 同一文件重复导入不产生副本；
 *   · 用户换目录/换机器，源不用改；
 *   · 不会把 `C:\Users\xxx` 这种路径写进可导出的源文件里（隐私 + 可移植）。
 */
const LOCAL_ASSET = /^(localpy|localjar|localjs):\/\//i;

/** 本地资产 api → 运行时归属（`undefined` = 不是本地资产） */
function localAssetRuntime(api: string): { runtime: TvBoxRuntime; label: string } | undefined {
  const m = LOCAL_ASSET.exec(api.trim());
  if (!m) return undefined;
  const kind = (m[1] ?? '').toLowerCase();
  if (kind === 'localpy') return { runtime: 'py', label: '本地 Python 蜘蛛' };
  if (kind === 'localjar') return { runtime: 'jar', label: '本地 jar 蜘蛛' };
  return { runtime: 'js', label: '本地 JS 蜘蛛' };
}

/** JS spider 的判据：`api` 以 `.js` 结尾或带 `.js?` 查询串（上游 `getCSP` 原文） */
function isJsApi(api: string): boolean {
  return /\.js(\?|$)/i.test(api);
}

/** Python spider：`api` 里含 `.py` */
function isPyApi(api: string): boolean {
  return /\.py(\?|$)/i.test(api) || /\.py[?&]/i.test(api);
}

/** 可直接请求的 http(s) 接口地址（CMS / JSON / 普通网页都算，脚本与 jar 在调用处排除） */
function isHttpApi(api: string): boolean {
  return /^https?:\/\//i.test(api);
}

/** jar：显式 `.jar`，或者是裸类名（`csp_Xxx` / 无 `/` 无 `:`） */
function looksLikeJar(api: string): boolean {
  if (/\.jar(\?|$)/i.test(api)) return true;
  return !api.includes('/') && !api.includes(':') && !api.includes(' ');
}

function classHintOf(api: string): string | undefined {
  const m = /^csp_([A-Za-z0-9_]+)$/.exec(api.trim());
  if (m?.[1]) return m[1];
  // 也允许 `xxx.csp_Xxx.jar` 这类带前缀的写法
  const m2 = /csp_([A-Za-z0-9_]+)/.exec(api);
  return m2?.[1];
}

/**
 * 分诊。纯函数，无网络。
 *
 * ⚠️ 这里**不做 jar 内省**（native 方法/加固只有把 jar 下下来才知道），
 * 那一步在 JVM 侧车的 `nativeClass` 检测里做——所以 `jar` 的 status 是 `planned` 而不是 `ready`，
 * 且不承诺「能跑」。
 */
export function triageSite(site: Pick<TvBoxSite, 'type' | 'api'> & { ext?: string }): Triage {
  const api = (site.api ?? '').trim();
  const type = site.type;

  if (!api) {
    return { runtime: 'unknown', status: 'blocked', reason: '未配置接口地址（api 为空）' };
  }

  // ① 本仓的本地资产协议（用户导入的 .py/.jar/.js）：归了运行时
  const asset = localAssetRuntime(api);
  if (asset) {
    return {
      runtime: asset.runtime,
      ...(asset.runtime === 'js' ? { flavor: 'js-local' } : {}),
      status: 'planned',
      reason: `${asset.label}（本地资产已落盘）`,
    };
  }

  // ①.5 wexguard 空壳类名：PC 无解，必须在通用 jar 分支前给出准确原因。
  //     导入层命中映射的站点会先被改写成标准类（`csp_Douban` 等），不会走到这里；
  //     能走到这里的只有「标准 jar 无等价类」的 78 条（或旧库里未迁移的 Guard 源）。
  if (isArmGuardApi(api)) {
    /**
     * `#956` **不再按类名判死**（用户 2026-12-04：「95 站通了 40%，为什么导入全被拦」）。
     *
     * 事实：`#941` 已证明 wexguard **v2 可 dex2jar 直连**（95/95 可实例化），
     * 只有 `wexguard_v7/v8.so`（ARM-only）才真跑不了。判据必须看 **jar 实体**
     * （`isArmOnlyGuardJar()`：有 `wexguard_v*.so` 且无 x86 才拦），类名后缀 `Guard` 不足以判死。
     *
     * 导入层不做网络下载 ⇒ 这里给 `planned`（入库、可尝试），
     * 首次真正运行时由 JVM 侧车按实体判定：能修的直接跑；ARM-only 会被服务端
     * `quarantineArmOnlySource()` **自动禁用 + 标注「ARM不支持」+ 明确提示**。
     */
    return {
      runtime: 'jar',
      needsJar: true,
      status: 'planned',
      reason: 'wexguard 加固包：首次使用时按 jar 实体判定（v2 可修复直接跑；ARM-only 会自动禁用并提示）',
    };
  }

  // ② api 形态优先于 type（上游 getCSP 的真实判据）
  //    ★ 也必须**优先于 LOCAL_SCHEME**：语料里 433 个 drpy 站点写的是
  //      `clan://TVBox/JS/lib/drpy2.min.js` + `ext: ./js/xxx.js`，
  //      旧顺序先撞 `clan:` 判据把它们全判成 local/blocked（实测误判）。
  //      本地包里的 .js/.py 是**能跑的**（B3 已支持包根解析），只有 jar 才仍受运行时限制。
  if (isJsApi(api)) {
    const isDrpy = /drpy|hipy/i.test(api) || /\.js(\?|$)/i.test(String(site.ext ?? ''));
    return {
      runtime: 'js',
      flavor: isDrpy ? 'drpy' : 'catvod',
      status: 'planned',
      reason: isDrpy ? 'drpy 规则（规则文件在 ext，C 阶段）' : 'JS spider（C 阶段）',
    };
  }
  if (isPyApi(api)) {
    return { runtime: 'py', status: 'planned', reason: 'Python spider（CPython 侧车）' };
  }

  // ③ 其它本地包 / 内置资源：上游由 App 自带资源兜住，桌面端没有
  if (LOCAL_SCHEME.test(api)) {
    return {
      runtime: 'local',
      status: 'blocked',
      reason: '依赖本地包或内置资源，桌面端无法直接请求',
    };
  }

  // ④ CMS：type 0/1，**以及 type 3/4 但 api 本身就是 http(s) 接口**。
  //    `type` 只描述上游 App 用哪种 CSP 加载器；当 api 是可直接 GET 的 CMS 地址
  //    （不是 .js/.py/.jar、不是裸类名）时，桌面端完全可以走 maccms 直连，
  //    不需要 jar —— 旧实现把这类统一判成 jar，导致「能直连的源」全部报缺 jar。
  const httpApi = isHttpApi(api);
  const explicitJarApi = /\.jar(\?|$)/i.test(api);
  const directCms =
    (type === 0 || type === 1) ||
    ((type === 3 || type === 4) && httpApi && !explicitJarApi && !looksLikeJar(api));
  if (directCms) {
    if (!httpApi) {
      return {
        runtime: 'unknown',
        status: 'blocked',
        reason: `type=${type} 应为 CMS 接口地址，实际不是 http(s)：${api.slice(0, 40)}`,
      };
    }
    // type 0 固定 XML；type 3/4 的 http 接口优先看地址里的 xml/videolist 线索，默认 JSON。
    const xml = type === 0 || /(\/at\/xml|ac=videolist|\.xml(\?|$))/i.test(api);
    return {
      runtime: 'cms',
      cmsFormat: xml ? 'xml' : 'json',
      status: 'ready',
      reason:
        type === 3 || type === 4
          ? `type=${type} 但 api 是 HTTP CMS 接口，可直接请求（无需 jar，复用 maccms 引擎）`
          : xml
            ? 'XML CMS 接口（复用 maccms 引擎）'
            : 'JSON CMS 接口（复用 maccms 引擎）',
    };
  }

  // ⑤ jar / 内置类名：type 3（spider）与 type 4（api）都进 JarLoader
  if (type === 3 || type === 4) {
    const hint = classHintOf(api);
    const t: Triage = {
      runtime: 'jar',
      needsJar: true,
      status: 'planned',
      reason: explicitJarApi
        ? 'jar spider（需 JVM 侧车 + dex2jar）'
        : hint
          ? `该源需要 jar 但未提供（type=${type} 的 spider 类站点 api=csp_${hint}；需 JVM 侧车加载）`
          : `该源需要 jar 但未提供（type=${type} 的 spider 站点 api=${api.slice(0, 40)}；需 JVM 侧车加载）`,
    };
    if (hint) t.classHint = hint;
    return t;
  }

  return {
    runtime: 'unknown',
    status: 'blocked',
    reason: `未知站点类型 type=${type}`,
  };
}

/** 批量分诊的计数（导入预览直接上屏：「本配置 42 站：可跑 31 / 需 jar 11」） */
export interface TriageCount {
  total: number;
  cms: number;
  js: number;
  py: number;
  jar: number;
  local: number;
  unknown: number;
  /** status=ready 的数量 */
  ready: number;
  /** `#941` 因 ARM 加固（wexguard）且标准 jar 无等价类而跳过的数量 */
  skipped: number;
}

export function countTriage(sites: Array<Pick<TvBoxSite, 'type' | 'api'>>): TriageCount {
  const c: TriageCount = {
    total: sites.length, cms: 0, js: 0, py: 0, jar: 0, local: 0, unknown: 0, ready: 0, skipped: 0,
  };
  for (const s of sites) {
    const t = triageSite(s);
    c[t.runtime] += 1;
    if (t.status === 'ready') c.ready += 1;
  }
  return c;
}
