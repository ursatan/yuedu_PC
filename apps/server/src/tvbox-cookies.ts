/**
 * `#893` TVBox 网盘 Cookie 配置。
 *
 * 背景：花卷/玩偶/木偶/至臻（夸克）、多多（百度）、快映/虎斑（UC）等站点的
 * `detailContent` 需要网盘登录态，未配置时 spider 直接返回
 * 「该资源暂无可用网盘链接（需夸克/UC/百度）」。
 *
 * 为什么不做「自动登录」：这些 spider 依赖 jar 自带的 `CookieLoginDialog`，
 * 它的静态初始化需要 `android.graphics.Bitmap` 等**整个 Android UI 栈**
 * （实测 NoClassDefFoundError），sidecar 里补齐的成本远大于收益。
 * 所以这里只提供**用户手动粘贴 cookie** 的通道。
 *
 * 注入方式：`prepare()` 时把 cookie 合进站点的 `ext`（JSON 对象形态时加 `cookie` 字段）——
 * 网盘类 spider 普遍在 `init(context, extend)` 里读它。
 */
import fs from 'node:fs';
import path from 'node:path';

export interface TvboxCookies {
  /** 全局 cookie（所有站点共用；多数人只需要配这一条） */
  global: string;
  /** 按站点 key 覆盖（键=站点 key 或名称，值=cookie） */
  bySite: Record<string, string>;
}

const FILE = 'tvbox-cookies.json';

export function loadTvboxCookies(dataDir: string): TvboxCookies {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, FILE), 'utf8')) as Partial<TvboxCookies>;
    const bySite: Record<string, string> = {};
    if (raw.bySite && typeof raw.bySite === 'object') {
      for (const [k, v] of Object.entries(raw.bySite)) {
        if (typeof v === 'string' && v.trim()) bySite[k] = v.trim();
      }
    }
    return { global: String(raw.global ?? '').trim(), bySite };
  } catch {
    return { global: '', bySite: {} };
  }
}

export function saveTvboxCookies(dataDir: string, data: TvboxCookies): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, FILE), JSON.stringify(data, null, 1), 'utf8');
}

/**
 * 取该站点适用的 cookie：站点专属优先，其次全局。
 *
 * `key` 用站点的 `key` + `name` 双查——用户看到的通常是**名称**（「花卷┃4K」），
 * 而配置里的 key 是内部标识，两者都要能匹配上。
 */
export function cookieForSite(cfg: TvboxCookies, site: { key?: string; name?: string }): string {
  const k = String(site.key ?? '').trim();
  const n = String(site.name ?? '').trim();
  if (k && cfg.bySite[k]) return cfg.bySite[k]!;
  if (n && cfg.bySite[n]) return cfg.bySite[n]!;
  return cfg.global;
}

/**
 * 把 cookie 合进 ext。
 *
 * ext 通常是 JSON（如花卷的 `{"site":"https://…"}`）⇒ 加/覆盖 `cookie` 字段；
 * 若 ext 不是 JSON 对象（空串、URL、脚本地址），**保持原样**并返回 `injected=false`
 * ——那种形态塞 cookie 只会让 spider 解析失败。
 */
export function injectCookieIntoExt(ext: unknown, cookie: string): { ext: unknown; injected: boolean } {
  const c = cookie.trim();
  if (!c) return { ext, injected: false };
  const raw = typeof ext === 'object' && ext !== null ? ext : String(ext ?? '').trim();
  if (raw && typeof raw === 'object') {
    return { ext: { ...(raw as Record<string, unknown>), cookie: c }, injected: true };
  }
  const s = String(raw ?? '');
  if (!s) return { ext: JSON.stringify({ cookie: c }), injected: true };
  if (!s.startsWith('{')) return { ext, injected: false };
  try {
    const o = JSON.parse(s) as Record<string, unknown>;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ext, injected: false };
    o['cookie'] = c;
    return { ext: JSON.stringify(o), injected: true };
  } catch {
    return { ext, injected: false };
  }
}
