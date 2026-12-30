/**
 * 引擎共用件（`R-1`~`R-6`）：**同一判据只此一处**。
 *
 * ## 为什么有这个模块
 * `engine-legado` 与 `engine-rss` 是两条独立的解析链路，但它们**共用上游 Legado 的运行时语义**
 * （Cookie 收割、`java.upLoginData` / `java.startBrowser` 的落点、调试信息流、图片字节归一）。
 * 这些函数此前在两个引擎里各写一份，注释里互相写着「与 engine-legado 同一语义」——
 * 靠人工同步的判据就是漂移的起点（评估 §3.2 R-1~R-6，附录 B 的 11 组逐字相同函数体）。
 *
 * 收敛原则（与 `importer.ts` 里 `detectBookSource`、`content/media-shape.ts` 同一条纪律）：
 * **判据留在 core，引擎只做调用**。本模块的函数**只依赖 `EngineContext`**，不引入网络/沙箱依赖，
 * 所以两条引擎链路都能安全复用。
 */
import type { EngineContext } from '../contract/engine';

/**
 * 响应 `Set-Cookie` 回收进源级 Cookie 存储（对齐 okhttp CookieJar / Legado CookieStore）。
 *
 * 登录与反爬流程常靠「响应下发 cookie → 后续请求自动带上」；此前只发不收 ⇒ 会话拿不到。
 * 带 `Max-Age=0` / 1970 过期时间的条目视为删除（对齐上游 `CookieStore.removeCookie`）。
 */
export function harvestCookies(ctx: EngineContext, resp: { headers: Record<string, string> }): void {
  const raw = resp.headers['set-cookie'];
  if (!raw || !ctx.cookies) return;
  for (const line of raw.split('\n')) {
    const pair = (line.split(';')[0] ?? '').trim();
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) continue;
    if (/max-age=0(?!\d)|expires=thu,\s*01\s*jan\s*1970/i.test(line)) {
      ctx.cookies.remove?.(name);
      continue;
    }
    ctx.cookies.set(name, value);
  }
}

/**
 * 订阅源 / 书源调试信息流的一行（对齐上游 `Debug.log`，`Debug.kt:66-93`）。
 *
 * 落点 `ctx.trace.push({ msg })`：宿主订阅 trace 即可流式推前端；出错时同一批条目还会进
 * `EngineError.trace`。**日志绝不允许影响解析** ⇒ 整体 try/catch。
 */
export function dlog(ctx: EngineContext | undefined, msg: string, level?: 'warn' | 'error'): void {
  if (!ctx) return;
  try {
    ctx.trace.push({ stage: 'parse', msg, ...(level ? { level } : {}) });
  } catch {
    /* 调试通道故障不能改变解析结果 */
  }
}

/**
 * 源脚本返回值 → 图片字节（`null` = 不是字节，调用方回传原图）。
 *
 * `Uint8Array` 直接用；数组按字节钳位（`& 0xff`）；**字符串不是图片字节**（返回 null，
 * 避免把 base64 串当字节塞进解码器）。
 */
export function toBytesOrNull(v: unknown): Uint8Array | null {
  if (v == null) return null;
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return Uint8Array.from(v.map((x) => Number(x) & 0xff));
  if (typeof v === 'string') return null;
  return null;
}

/**
 * `java.upLoginData(map)` 的收集结果（键 = 登录界面行 `name`）—— 随登录结果回传前端回填表单。
 *
 * 落点与语义见 {@link onUpLoginData}；两引擎同一份上游 API，读侧也必须是同一份解析。
 */
export function loginDataUpdate(ctx: EngineContext): Record<string, string> {
  const raw = String(ctx.variables.get('__upLoginData') ?? '');
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * `java.upLoginData(data)` → 记进 `ctx.variables.__upLoginData`，登录流程随结果回传前端回填表单。
 *
 * 上游语义（`SourceLoginJsExtensions.kt:35-37` → `SourceLoginDialog.handleUpUiData`）：
 * **只实时更新登录界面字段值、不落库**。18AV「🌐获取网址」`java.upLoginData({'网址': surl})`
 * 就靠它把脚本取到的最新域名填回输入框。
 */
export function onUpLoginData(ctx: EngineContext, data: unknown): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (k && v != null) out[k] = String(v);
  }
  if (Object.keys(out).length) ctx.variables.set('__upLoginData', JSON.stringify(out));
}

/**
 * 「脚本要求打开浏览器」记录（`java.startBrowser` / `startBrowserAwait` / `webView`）。
 *
 * 两个槽位，语义不同、都不能少：
 *  · **单值槽** `__browserUrl`：登录流程读它（保持原语义 —— 最后一个胜出）；
 *  · **列表槽** `__browserUrls`：**一次请求内可能多次要求开浏览器**，而媒体兜底需要**全部**候选，
 *    不能被后一个覆盖（实测 🎬茶杯狐狸正文规则 `startBrowserAwait(pUrl, title)` 的 pUrl 就是
 *    「未取到媒体地址」的唯一线索来源）。
 * `kind === 'cookie'` 额外记 `__browserNeedCookie`：脚本在等浏览器里的结果 ⇒ 必须真浏览器；
 * `show` = 打开给人看 ⇒ 应用内浏览器即可（也只有应用内点得动「导入书源」）。
 */
export function onBrowserOpen(ctx: EngineContext, u: string, kind?: 'show' | 'cookie'): void {
  if (!u) return;
  ctx.variables.set('__browserUrl', u);
  if (kind === 'cookie') ctx.variables.set('__browserNeedCookie', '1');
  const prev = ctx.variables.get('__browserUrls');
  const list = Array.isArray(prev) ? (prev as string[]) : [];
  if (!list.includes(u)) list.push(u);
  ctx.variables.set('__browserUrls', list);
}
