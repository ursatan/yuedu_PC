/**
 * 导入抓取的 HTTP 细节（`#891`）
 *
 * ## 为什么需要 UA 分发的处理
 * 真实报障：`http://tvbox.xn--4kq62z5rby2qupq9ub.top/` 在 TV 端/安卓端能导入，
 * 在我们这里报「无法识别配置外壳」。
 *
 * 实测（`curl -A`）：
 * ```
 * UA=okhttp/3.14.9        → 200, 33087 字节, {"spider": …, "sites": […] }   ← 真配置
 * UA=Mozilla/5.0 …        → 200, 20660 字节, <!doctype html> …              ← 导航落地页
 * UA=TVBox                → 200, 20660 字节, HTML
 * ```
 * **站点按 UA 分发**：播放器（OkHttp）拿配置，浏览器拿「线路导航页」。
 * 而且配置响应头是 `content-type: image/jpeg`（故意伪装）——所以**不能看 content-type 判断**，
 * 只能看内容。
 *
 * ## 策略
 * 1. 先用 TVBox 的 UA（`okhttp/3.14.9`）抓 —— 这是播放器语义；
 * 2. 拿到 HTML 就再用浏览器 UA 抓一次（少数站点反过来歧视 okhttp）；
 * 3. 两次都是 HTML ⇒ 当成**导航页**处理：把里面嵌的配置地址抽出来，让用户直接选，
 *    而不是丢一句「无法识别外壳」。
 */
import { existsSync } from 'node:fs';

/** TVBox 系客户端用的 UA（OkHttp 默认串） */
export const TVBOX_UA = 'okhttp/3.14.9';
export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** 看起来是 HTML 文档（不是配置文本） */
export function looksLikeHtml(text: string): boolean {
  const head = String(text ?? '').slice(0, 400).trimStart().toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('<head');
}

/**
 * 从「导航/分发页」里抽配置地址。
 *
 * 实测的导航页把地址写在 `const groups = [{ urls: [...] }]` 里，
 * 也可能是普通 `<a href>`。所以两种都收，只保留 http(s) 且形似配置的：
 * 以 `.json` / `.txt` 结尾，或路径里带 `wex` / `api` / `tvbox` / `box` 这类词。
 */
export function extractConfigUrls(html: string, limit = 8): string[] {
  const text = String(html ?? '');
  const found: string[] = [];
  const seen = new Set<string>();

  const NOISE = /\b(t\.me|telegram|github\.com|gitee\.com|link3\.cc|beian|icp)\b/i;
  const ASSET = /\.(png|jpe?g|gif|svg|webp|css|js|m3u8?|mp4|apk)(\?|$)/i;

  const push = (raw: string): void => {
    const u = raw.trim().replace(/[\\'"),;]+$/, '');
    if (!/^https?:\/\//i.test(u)) return;
    if (seen.has(u)) return;
    if (NOISE.test(u) || ASSET.test(u)) return;

    let url: URL;
    try {
      url = new URL(u);
    } catch {
      return;
    }
    // 只收「像配置」的三种：
    // ① 明确的 .json/.txt；
    // ② 路径里带 wex/api/tvbox/box 等词；
    // ③ **裸域名**（path 为 / 或空）—— 实测 `http://ai.xn--…top` 就是这种，
    //    播放器带 okhttp UA 请求根路径能直接拿到配置。
    const isRoot = url.pathname === '/' || url.pathname === '';
    const configish = /\.(json|txt)(\?|$)|(wex|api|tvbox|box)/i.test(url.pathname + url.search);
    if (!isRoot && !configish) return;

    seen.add(u);
    found.push(u);
  };

  // ① 引号里的地址（JS 数组 / JSON 字符串 / HTML 属性）
  for (const m of text.matchAll(/["'](https?:\/\/[^"'\s<>\\]{6,300})["']/gi)) push(m[1] ?? '');
  // ② 裸地址（HTML 文本节点里没有引号的情况）
  for (const m of text.matchAll(/(https?:\/\/[^\s"'<>\\]{6,300})/gi)) push(m[1] ?? '');

  return found.slice(0, limit);
}

/** 判断 PDF 之外最常见的一类「假 JSON」：站点把 HTML 当配置返回 */
export function explainNonConfig(text: string): string | undefined {
  const t = String(text ?? '').trim();
  if (!t) return '返回内容为空';
  if (!looksLikeHtml(t)) return undefined;
  const title = /<title[^>]*>([\s\S]{0,80}?)<\/title>/i.exec(t)?.[1]?.trim();
  return title ? `返回的是网页（标题：${title}），不是配置` : '返回的是网页，不是配置';
}

/** `YUEDU_IMPORT_UA` 可覆盖（某些私有部署需要自己的 UA） */
export function importUa(env: Record<string, string | undefined> = process.env): string {
  const custom = env['YUEDU_IMPORT_UA'];
  return custom && custom.trim() ? custom.trim() : TVBOX_UA;
}

/** 抓取失败时给可执行的提示（不只报错码） */
export function describeFetchError(status: number): string {
  if (status === 401 || status === 403) return `抓取失败：HTTP ${status}（站点拒绝了当前 UA，可用 YUEDU_IMPORT_UA 指定）`;
  if (status === 404) return '抓取失败：HTTP 404（地址已失效）';
  if (status >= 500) return `抓取失败：HTTP ${status}（站点故障，稍后再试）`;
  return `抓取失败：HTTP ${status}`;
}

/** 供测试替换存在性检查 */
export const __internals = { existsSync };
