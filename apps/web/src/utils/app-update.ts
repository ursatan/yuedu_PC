/**
 * `#908` 设置 · 关于页的「自动检测更新」纯逻辑。
 *
 * 只做**检测**、不做下载：发现新版本时由用户点按钮打开 release 页面，
 * 由用户自己下载 zip（与绿色 zip 发布形态一致，不在应用内静默替换 exe）。
 *
 * 版本号口径：`1.0.26120102`（= 1.0.YYMMDDNN），发布 tag 为 `v1.0.26120102`。
 * 这里按「点分段数值比较」，不依赖字符串大小。
 */

export const RELEASE_API_URL = 'https://api.github.com/repos/ursatan/yuedu_PC/releases/latest';
export const RELEASES_PAGE_URL = 'https://github.com/ursatan/yuedu_PC/releases/latest';

export interface ReleaseInfo {
  /** 去掉前导 `v` 的版本号（如 `1.0.26120102`） */
  version: string;
  /** release 页面（浏览器新标签打开） */
  url: string;
  name?: string;
  publishedAt?: string;
}

/** 把 `v1.0.26120102` 归一成数值分段；非法字符按分隔符丢弃 */
export function versionParts(v: string): number[] {
  return String(v ?? '')
    .trim()
    .replace(/^v/i, '')
    .split(/[.\-+]/)
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isFinite(n));
}

/** a > b 返回 1，a < b 返回 -1，相等返回 0（缺省段按 0 补） */
export function compareVersions(a: string, b: string): number {
  const pa = versionParts(a);
  const pb = versionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 最新版严格大于当前版本才算「有更新」（同版本 / 预览版回退都不提示） */
export function isUpdateAvailable(current: string, latest: string): boolean {
  if (!versionParts(current).length || !versionParts(latest).length) return false;
  return compareVersions(latest, current) > 0;
}

/** 从 GitHub `releases/latest` 的 JSON 里取版本与下载页；结构不对返回 null */
export function parseLatestRelease(json: unknown): ReleaseInfo | null {
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  const tag = typeof o.tag_name === 'string' ? o.tag_name.trim() : '';
  const version = tag.replace(/^v/i, '');
  if (!version) return null;
  const htmlUrl = typeof o.html_url === 'string' && o.html_url.trim() ? o.html_url.trim() : RELEASES_PAGE_URL;
  return {
    version,
    url: htmlUrl,
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : undefined,
    publishedAt: typeof o.published_at === 'string' ? o.published_at : undefined,
  };
}
