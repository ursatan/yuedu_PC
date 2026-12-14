/**
 * `#891` 导入期路径规范化：把 `jar` / `ext` / 相对 `api` 补成绝对地址
 *
 * ## 为什么必须有
 * 在线仓库实测（`tvbox.clbug.com/user.php` 的 56 条线路、3499 个去重站点）：
 * **51 个 jar 引用里有 28 个（55%）是相对路径**，形如
 * ```
 * ./lib/spider.jar   ./yt.jar   ./lib/pg.jar
 * ```
 * 它们相对于**配置自身的地址**解析（TVBox 的语义与网页相对链接一致）。
 * 不补全的话，下游 jar 下载器拿到 `./lib/spider.jar` 完全无从下手 ——
 * 会表现为「73% 的 jar 站点拉不到」，而真因只是少了这一步。
 *
 * ## 只补"确实是路径"的字段
 * `api` 可能是**类名**（`csp_Xxx`），绝不能当路径拼；只有满足下面条件才补：
 * 以 `./` / `../` 开头，或形如 `x/y.js`（带目录）且没有 scheme。
 *
 * ## 不动 `clan://`
 * 那是本地包内路径，由包根解析负责，补成 http 反而错。
 */
import type { TvBoxSite } from './model';

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** 看起来像相对资源路径（而不是类名 / 绝对地址 / 本地包协议） */
export function looksLikeRelativePath(v: string): boolean {
  const s = String(v ?? '').trim();
  if (!s) return false;
  if (SCHEME.test(s)) return false;
  if (/^\/\//.test(s)) return false; // 协议相对，交给 URL 处理前先排除
  if (s.startsWith('./') || s.startsWith('../')) return true;
  // `lib/x.js` 这种：有目录分隔符且带已知资源后缀
  return /^[^/\s]+\/[^/\s]*\.(js|json|txt|jar|py)$/i.test(s);
}

function joinUrl(base: string, rel: string): string | undefined {
  try {
    return new URL(rel, base).toString();
  } catch {
    return undefined;
  }
}

/**
 * 规范化单个站点的路径字段。
 *
 * 返回**新对象**（不改入参，导入流程里原始 raw 还要留档调试）。
 */
export function absolutizeSite(site: TvBoxSite, baseUrl: string): TvBoxSite {
  const base = String(baseUrl ?? '').trim();
  if (!base || !/^https?:\/\//i.test(base)) return site;

  const out: TvBoxSite = { ...site };
  const jar = String(site.jar ?? '').trim();
  if (jar && !SCHEME.test(jar) && !jar.startsWith('clan://')) {
    // jar 字段本身就只可能是路径（类名不会出现在这里），相对就补
    const abs = joinUrl(base, jar);
    if (abs) out.jar = abs;
  }

  const ext = typeof site.ext === 'string' ? site.ext.trim() : '';
  if (ext && !SCHEME.test(ext) && !ext.startsWith('clan://') && looksLikeRelativePath(ext)) {
    const abs = joinUrl(base, ext);
    if (abs) out.ext = abs;
  }

  const api = String(site.api ?? '').trim();
  if (api && looksLikeRelativePath(api)) {
    const abs = joinUrl(base, api);
    if (abs) out.api = abs;
  }

  return out;
}

/** 批量规范化（保持顺序） */
export function absolutizeSites(sites: TvBoxSite[], baseUrl: string): TvBoxSite[] {
  return sites.map((s) => absolutizeSite(s, baseUrl));
}
