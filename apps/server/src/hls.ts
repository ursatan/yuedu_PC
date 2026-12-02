/**
 * HLS（m3u8）播放列表的处理 —— 供 `/api/proxy` 回传播放列表时使用。
 *
 * 为什么单独成文件：这两个函数是**纯字符串处理**（无 IO、无状态），抽出来才能单测。
 * 放在 `index.ts` 里的话测试必须引入整个服务端（会在 import 时起监听端口），
 * 于是这类「边界条件多、最容易写错」的逻辑就只能靠手工验证 —— 那正是 bug 的温床。
 */

/**
 * 播放列表识别：按 content-type 或 URL。
 *
 * ⚠️ URL 判定**必须含 query**：🎬🔞麻豆传媒AI 的直链形如
 * `https://mdcmai4.xyz/api/v1/m3u8/proxy?path=…/xxx.m3u8` —— pathname 里根本没有 m3u8。
 */
export function isHlsPlaylist(type: string, url: string): boolean {
  if (/mpegurl|x-mpegURL/i.test(type)) return true;
  return /\.m3u8/i.test(url);
}

/**
 * `#432` **实体判据**：这段文本是不是**真的**播放列表。
 *
 * 合法 m3u8 必须以 `#EXTM3U` 起头（允许 BOM 与前导空行）。
 *
 * ## 为什么必须与 `isHlsPlaylist` 分开（而不是合并）
 * `isHlsPlaylist` 是**只看 URL/type 的粗筛**（URL 判定必须含 query —— 麻豆的
 * `/api/v1/m3u8/proxy?path=x.m3u8` pathname 里没有 m3u8）。但 URL 里含 `.m3u8`
 * **不代表实体是播放列表**：实测（91视频，2026-10-13）页面把**播放器页**写上
 * `ifa.src="https://ha2.dd.frcfwb.cn/t2player.html?url=https://…/xxx.m3u8"`
 * —— 这条 URL 含 `.m3u8` 于是被判成清单，HTML 被逐行当分片地址改写
 * （`https://ha2.dd.frcfwb.cn/%3Chtml%3E…`）并以 `application/vnd.apple.mpegurl` 回传
 * ⇒ hls.js `manifestParsingError`（用户症状），且**连原样的 HTML 都没给回去**。
 * ⇒ 重写前必须用**实体**再确认一次；不是清单就**原样回传**（type 也不改）。
 */
export function looksLikeHlsBody(text: string): boolean {
  return /^\uFEFF?\s*#EXTM3U/.test(text);
}

/**
 * 播放列表重写的**基址**：必须用「跟随重定向后的最终 URL」，而不是我们最初请求的 URL。
 *
 * 缺陷背景（2026-12-01 `#914` 直播起播失败，用户实测）：migu 直播频道
 * `http://gslbmgsplive.miguvideo.com/…/index.m3u8?…` 会 **302** 到
 * `http://hlsztemgsplive.miguvideo.com:8080/…/index.m3u8?…`，而响应体里的子清单是
 * **相对地址**（`01.m3u8?…`）。若按原始 URL 补基址，子清单会指回 gslb 主机 ——
 * 那台机器对这类请求回**非标准状态码 `661` + 空 body**（curl 实测 `HTTP/1.1 661`），
 * hls.js 判为清单加载失败 ⇒ 两条代理档都拿不到子清单 ⇒ 直播永远起不来。
 * 按最终 URL 补基址后，子清单/分片都落在真实 CDN 主机上（实测 200 + 正常分片）。
 *
 * `finalUrl` 缺失或不是 http(s)（core 的旧实现）⇒ 退回请求 URL，保持原行为。
 */
export function hlsPlaylistBase(finalUrl: string | undefined, requestedUrl: string): string {
  const f = String(finalUrl ?? '').trim();
  return /^https?:\/\//i.test(f) ? f : requestedUrl;
}

/**
 * 把播放列表里的**相对地址改写成绝对地址**（基于上游 URL）。
 *
 * 为什么必须做（2026-09-25，播放器改造的一部分）：
 *  ① **播放列表必须经服务端代理** —— 实测该 m3u8 在浏览器里**直连被 CORS 拦掉**
 *     （`Failed to fetch`），只有服务端能绕过；
 *  ② 而 hls.js 解析相对分片时是相对**它拿到的播放列表 URL** 的 —— 那个 URL 现在是
 *     `/api/proxy?u=https%3A%2F%2F…`，相对地址会被解析成 `/api/proxy?u=…/seg1.ts` 这种垃圾地址；
 *  ③ 所以代理在回传前把 `#EXT-X-KEY/#EXT-X-MAP/#EXT-X-MEDIA` 的 `URI="…"` 与
 *     **裸地址行（分片/子播放列表）**统一补成绝对上游地址 ⇒ hls.js 无论怎么解析都拿到正确地址。
 *
 * 已是绝对地址的行**原样保留**（本仓实测的那份列表就是绝对地址，不改变其语义）；
 * `data:`/`blob:` 等同理（它们本就无需补基址）。
 */
export function rewriteHlsPlaylist(text: string, base: string): string {
  const abs = (u: string): string => {
    const s = u.trim();
    if (!s || /^(https?:|data:|blob:)/i.test(s)) return u;
    try {
      return new URL(s, base).toString();
    } catch {
      return u;
    }
  };
  return text
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      // 标签行：只动 URI="…"（EXT-X-KEY / EXT-X-MAP / EXT-X-MEDIA 等）
      if (t.startsWith('#')) return line.replace(/URI="([^"]*)"/gi, (_m, u: string) => `URI="${abs(u)}"`);
      // 裸地址行 = 分片或子播放列表（子播放列表会被再次请求，届时同样走本路由）
      return abs(t);
    })
    .join('\n');
}

/**
 * `#914` `/api/proxy` 回 `HLS 播放列表` 时的 `cache-control`。
 *
 * 缺陷（2026-12-02 用户实测「直播播十几~三十秒就停在原地，不再续播」）：
 * 本路由此前对**所有**响应一律回 `public, max-age=3600`，播放列表也不例外。
 * 而 migu 直播的媒体清单本身只是**滑动窗口**（实测 4×6s=24s、10×10s=100s），
 * 上游给的是 `max-age=1`；hls.js 刷新清单用的是**同一个代理 URL**（`XhrLoader`
 * 是裸 `xhr.open('GET', url)`，没有 cache-buster，见 hls.js 1.7.2 `XhrLoader`），
 * 于是浏览器 1 小时内一直回第一次那份窗口 ⇒ `#EXT-X-MEDIA-SEQUENCE` 不前进，
 * 分片播完就停。用户看到的「起播 6s / 10 来秒 / 1 分多」正是
 * `窗口时长 - liveSyncDurationCount(3) × targetDuration`（hls.js 的默认起播点）。
 *
 * 播放列表（master 与 media）必须 `no-store`：本代理不做条件请求，`no-cache`
 * 也只能靠回源校验，直接不缓存最稳。分片 / 图片 / 其它资源保持长缓存。
 * 判据唯一实现（回归锁：`__tests__/hls-playlist.test.ts`）。
 */
export function hlsPlaylistCacheControl(isPlaylist: boolean, url?: string): string {
  // `#928` 短时效鉴权地址同样不缓存：即便它不是清单（或没识别成清单），
  // 签名/时间戳过期后复用旧字节只会让播放器一直拿失效窗口。
  return isPlaylist || isShortLivedUrl(url) ? 'no-store' : 'public, max-age=3600';
}

/**
 * `#928` 地址是否带**短时效鉴权**参数（auth/token/expires/sign/…）。
 *
 * 只认明确的签名键名，不拿 `t=`/`k=` 这类过宽的短键（大量普通 CDN 地址也用它们，
 * 误判会把所有分片都变成 no-store）。真实直播源常见形态：
 *   · `?auth=test20251009`（473 的 gslb）
 *   · `&jsbt=…&jsbk=…`（migu 中转）
 *   · `?timestamp=…&encrypt=…&SecurityKey=…`（migu 最终清单）
 */
export function isShortLivedUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /[?&](?:auth|token|expires?|signature|sign|wssecret|wstime|jsbt|jsbk|securitykey|encrypt|md5|playauth)=/i.test(
    url,
  );
}
