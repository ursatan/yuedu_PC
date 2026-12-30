/**
 * `#943` 网盘 CDN 直链识别 —— 这些地址**必须带登录 Cookie** 才能取到字节。
 *
 * ## 实测（2026-12-04 15:2x，`/api/run` 拿到的夸克直链）
 * 同一个 URL、同一时刻、同一个 `Range`：
 * ```
 * 无 Cookie            → 412 text/html 262B
 * Cookie（登录态）      → 206 512B，魔数 1a45dfa3（EBML/MKV）
 * ```
 * 加不加 `User-Agent` / `Referer` 都不影响结论：**只认 Cookie**。
 *
 * 而浏览器里的 `<video>` / `hls.js` 都设不了 Cookie 头，所以这类地址必须
 * 由服务端 `/api/proxy?pan=1` 代取（服务端从自己的网盘 cookie 库里按平台注入）。
 *
 * ## 为什么用「host 后缀」而不是「域名里含 quark」
 * 网盘 CDN 的 host 是随机前缀（`dl-c-zb-u.drive.quark.cn`、`d.pcs.baidu.com`），
 * 只能按**注册域后缀**匹配；反过来，`pan.quark.cn` 这类网页地址不该被当成直链，
 * 所以列表写成后缀白名单，而不是宽泛的子串判断。
 */

/** 网盘平台标识（与 `tvbox-cookies.byPan` 的键一致） */
export type PanPlatform = 'quark' | 'uc' | 'baidu';

const SUFFIXES: ReadonlyArray<readonly [PanPlatform, readonly string[]]> = [
  // 夸克：直链域名是 `dl-*.drive.quark.cn`，分享页是 `pan.quark.cn`
  ['quark', ['drive.quark.cn', 'quark.cn']],
  // UC 网盘：`*.drive.uc.cn` / `pc-api.uc.cn`
  ['uc', ['drive.uc.cn', 'uc.cn']],
  // 百度：`d.pcs.baidu.com`（文件）、`*.baidupcs.com`（BOS 直链）
  ['baidu', ['baidupcs.com', 'baidu.com']],
];

/**
 * 按 URL 判定网盘平台；非网盘返回 `''`。
 *
 * ⚠️ `quark.cn` / `baidu.com` 这些**注册域**同时承载网页，若把网页地址也塞进代理，
 * 会白跑一跳（还带上网盘 Cookie）。所以只对**已知媒体 CDN 主机形态**放行：
 * 前缀 `dl-` / `d.` / `pds.` / `drive` / `drive-pc`，其余（`pan.*`、`www.*`）一律不认。
 */
export function panPlatformOfUrl(rawUrl: string): PanPlatform | '' {
  let host = '';
  try {
    host = new URL(String(rawUrl ?? '').trim()).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!host) return '';
  for (const [platform, suffixes] of SUFFIXES) {
    if (!suffixes.some((s) => host === s || host.endsWith(`.${s}`))) continue;
    // 只有「媒体/API 主机」才算直链（网页地址交给浏览器自己走）
    return mediaHostShaped(host) ? platform : '';
  }
  return '';
}

/** 媒体 CDN 的主机形态：`dl-xxx.drive.quark.cn` / `d.pcs.baidu.com` / `pcs.baidu.com` … */
function mediaHostShaped(host: string): boolean {
  const first = host.split('.')[0] ?? '';
  if (first === 'dl' || first.startsWith('dl-')) return true;
  if (first === 'd' || first.startsWith('d-')) return true;
  if (first === 'pcs' || first === 'dlys' || first === 'bj' || first === 'nj') return true;
  if (first === 'drive' || first === 'drive-pc' || first === 'drive-h') return true;
  return false;
}
