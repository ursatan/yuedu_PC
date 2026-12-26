/**
 * 源医生路由簇的**共用取页/过盾/源变量**（Task5 二次拆分：从 `doctor.ts` 原样搬移）。
 *
 * 为什么单独一份：`fetchProbePage`（试跑取页 = `/api/proxy` 同一条网络通路）、
 * `passChallengeViaBrowser`（无头 ⇒ 有头过盾链）、`diagVars`（`#1061` 源变量预置）
 * 被 probe / run / materials / patrol 四个路由文件共用。判据只有一份，复制就会漂移。
 */
import type { EngineHub } from '@yuedu/facade';
import { decodeBytes, detectResponseCharset, isChallengePage, type createHttpClient } from '@yuedu/core';
import type { createLayeredRenderer } from '../../renderer';
import type { SourceProxyHeaders } from '../../proxy-source-headers';

export interface DoctorRoutesDeps {
  hub: EngineHub;
  webRenderer: ReturnType<typeof createLayeredRenderer>;
  /** 有头浏览器过盾（唯一实现，见 app.ts 头注） */
  antibotPassPage(url: string, sourceId: string, opts?: { openVerification?: boolean; background?: boolean }): Promise<{ html: string; via?: string; cleared?: boolean }>;
  sourceProxyHeaders(sid?: string): Promise<SourceProxyHeaders>;
  sourceAllowsInsecureTls(sid?: string): boolean;
  proxyHttp: ReturnType<typeof createHttpClient>;
  PROXY_UA_MOBILE: string;
}

export interface DoctorSharedHelpers {
  fetchProbePage(
    url: string,
    sid?: string,
    cs?: string,
    init?: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> },
  ): Promise<{ content?: string; baseUrl?: string; status?: number; error?: string }>;
  passChallengeViaBrowser(url: string, via: string, sid?: string): Promise<{ html: string; passVia: string }>;
  diagVars(sourceId?: string): Record<string, unknown>;
}

export function createDoctorHelpers(deps: DoctorRoutesDeps): DoctorSharedHelpers {
  const { hub, webRenderer, antibotPassPage, sourceProxyHeaders, sourceAllowsInsecureTls, proxyHttp, PROXY_UA_MOBILE } = deps;

/**
 * 试跑物料：**给 URL 就取页面**，走 `proxyHttp` + `sourceProxyHeaders`
 * —— 与 `/api/proxy` **同一条网络通路**（护栏/源头/Cookie/字符集解码全一致）。
 *
 * 为什么不另开一条裸 fetch：裸 fetch 正是「一页 60 张封面打满 NAT」这类自伤的来源，
 * 而且不带头 ⇒ 拿到的很可能是过闸页，试跑结果会指向完全错误的结论。
 *
 * ⚠️ **不渲染 JS**（`/api/sessions/render` 那档）：试跑是秒级交互，渲染是秒级~十秒级且要开浏览器。
 *    需要渲染后 DOM 的页面，请用户在「站点探查」里取到页面后**粘贴内容**进来。
 */
async function fetchProbePage(
  url: string,
  sid?: string,
  cs?: string,
  /**
   * `#1028` 列表页可能是 **POST**（Lofter 这类：`sortUrl` 尾巴带 `,{"method":"post","body":…}`）。
   * 只用于「自动取物料」这条链，默认仍是 GET —— 不传就等于旧的取页行为。
   */
  init?: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> },
): Promise<{ content?: string; baseUrl?: string; status?: number; error?: string }> {
  if (!/^https?:\/\//i.test(url)) return { error: 'BAD_URL（只支持 http/https）' };
  try {
    const srcHeaders = (await sourceProxyHeaders(sid)).headers;
    const res = await proxyHttp.request(url, {
      ...(init?.method === 'POST' ? { method: 'POST' as const } : {}),
      ...(init?.body ? { body: init.body } : {}),
      headers: { 'User-Agent': PROXY_UA_MOBILE, Accept: '*/*', ...srcHeaders, ...(init?.headers ?? {}) },
      // `#428`：与主请求同一判据（源显式开了忽略 TLS ⇒ 探针同样放行）
      ...(sourceAllowsInsecureTls(sid) ? { allowInsecureTls: true } : {}),
      timeout: 20_000,
      // `#470`：一次性 arraybuffer（试跑要把整页喂给选择器，流式没有意义）
      responseType: 'arraybuffer',
      priority: 'low',
    });
    const buf = Buffer.from(res.body as ArrayBuffer);
    const type = String(res.headers?.['content-type'] ?? '');
    // `#439`：字符集判定/解码走 core 唯一实现（否则 GBK 页会整页變成 U+FFFD，试跑结论全错）
    const text = decodeBytes(buf, detectResponseCharset(buf, type, cs ?? ''));
    return { content: text, baseUrl: res.url || url, status: res.status };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * `#565` **撞盾后的浏览器过盾链**（无头 ⇒ 有头）—— 搜索试跑 / 动态取页共用一份。
 *
 * 为什么提出来：发现试跑（`#562`/`#564`）里已内联过同一套链，而**搜索试跑与取页没有**
 * ⇒ 用户实测 138阅读网「搜索试跑不过盾、发现试跑能过」——同一台机器两条路，说不通。
 * 提出来后发现试跑那两处也改调它（口径只有一份，不复制）。
 *
 * 口径与发现试跑逐条对齐：
 *  · 判据只看内容特征（`isChallengePage`），不看状态码（挑战页可能回 200/403/503）；
 *  · 先无头 `webRenderer`（便宜、看不见），无头仍挑战页/太短 ⇒ 有头 `antibotPassPage`
 *    （窗口在屏幕外，用户看不见；成功会把 cookie 回收进源 CookieJar ⇒ 后续静态直连）；
 *  · 成功判据用 `onlyVia` **收窄复查**（过盾后正文残留盾方脚本不算失败，`self-fetch.ts` 头注）；
 *  · 「太短」（<500 字）也算没渲出来（`#564`：清关会话 1.2s 快路径会给 39 字节半截 DOM）。
 *
 * @param via 最初静态页命中的盾特征（收窄复查用，见 `isChallengePage` 第二参）
 * @returns 过盾后的正文 + 途径；没过盾回 `{ html: '' }`（调用方按挑战页口径自己报）
 */
async function passChallengeViaBrowser(
  url: string,
  via: string,
  sid?: string,
): Promise<{ html: string; passVia: string }> {
  const tooSmall = (h: string): boolean => !h || h.length < 500;
  let html = await webRenderer(url, { ...(sid ? { sourceId: sid } : {}) }).catch(() => '');
  let passVia = '';
  if ((!html || isChallengePage(html, via).challenge || tooSmall(html)) && sid) {
    const pass = await antibotPassPage(url, sid, { openVerification: true }).catch(() => ({ html: '', via: '' }));
    if (pass.html && !isChallengePage(pass.html, via).challenge && !tooSmall(pass.html)) {
      html = pass.html;
      passVia = pass.via ?? '有头 Chromium 过盾';
    }
  }
  if (html && !isChallengePage(html, via).challenge && !tooSmall(html)) {
    // `#565` 标签别写死「无头」：webRenderer 命中 L3 常驻（**有头**会话，带着已回收的
    // 过盾 cookie）时也是这条路出来的 —— 138阅读网搜索试跑实测正是 L3 出的 115KB 正文。
    // 诊断文字要对得上真实来路，否则用户按提示去排查一个不存在的「无头」问题。
    return { html, passVia: passVia || '浏览器渲染层' };
  }
  return { html: '', passVia: '' };
}

/**
 * `#1061` diag 路径统一的「源变量」预置。
 *
 * 为什么必须有：地址/规则模板里 `{{String(source.variable) || "美女"}}` 是最常见的防空写法。
 * 上游 `BaseSource.getVariable()` 未设置时返回**空串**；而 diag 把源原始 JSON 当 `source`
 * 传进去时 `variable` 字段不存在 ⇒ `String(undefined)` = `"undefined"`（truthy）⇒ 兜底失效
 * （用户实测「国产黑料（优）」：取页地址成了 `…/vodsearch/…?wd=undefined`）。
 *
 * core `makeProbeEnv` 已经把「没有 variable」兜成空串；这里再把**落库值**灌进去，
 * 让配置过变量的源在试跑/取物料时与真跑一致。草稿源（未保存）没有可落库的值 ⇒ 空串。
 */
const diagVars = (sourceId?: string): Record<string, unknown> =>
  sourceId ? { sourceVariable: hub.getSourceVariable(sourceId) } : {};

  return { fetchProbePage, passChallengeViaBrowser, diagVars };
}

/**
 * 从 HTML 头 8KB 里取 `<title>`（探活/取页回显用，取不到就空串）。
 */
export function titleOfHtml(html: string): string {
  const m = html.slice(0, 8192).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? String(m[1]).replace(/\s+/g, ' ').trim().slice(0, 120) : '';
}
