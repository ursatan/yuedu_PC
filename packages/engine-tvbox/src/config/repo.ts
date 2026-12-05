/**
 * 仓库形态与本地包寻址（决策 5 的落地）
 *
 * TVBox 生态里的「配置地址」有三层意思，混淆就会做错：
 *
 *   · **单线路**：一份地址直接指向 `{"sites":[…]}` —— 一个仓，N 个站；
 *   · **多仓**  ：一份地址指向 `{"urls":[{"url":"…","name":"…"}]}` —— 先展开成 N 个单线路，再各自展开站点；
 *   · **本地包**：地址是 `clan://localhost/<path>` 或 `file://<path>`，指向设备根目录下那个 `TVBox` 文件夹。
 *
 * 两个语料实测出来的坑：
 *
 * 1. **大小写不一致**：同一套语料里 `clan://localhost/TVBox/…` 与 `clan://localhost/tvboxqq/…` 混用。
 *    Windows 上按字节比也常能过，但换成大小写敏感的环境（或同一台机器上文件名被改过）就整片读不到。
 *    ⇒ 逐段**大小写不敏感**匹配（`resolveLocalPath`）。
 * 2. **`file://` 被当成本地包相对路径用**（语料：`file://TVBoxOSC/tvbox/api.json`），
 *    而不是标准 `file:///C:/…`。两种都要支持：带盘符/绝对路径的按文件系统绝对值，其余按本地包根目录。
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize, sep } from 'node:path';

export type RepoScope = 'single' | 'multi';

export interface RepoEntry {
  url: string;
  name: string;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/**
 * 判定一份配置是「单线路」还是「多仓」。
 *
 * `undefined` = 既没有 `sites` 也没有 `urls`（不是配置，或外壳没解开）。
 * 两者都有的（少见）按**多仓**算——多仓必须先展开，否则会漏掉子配置。
 */
export function detectRepoScope(raw: unknown): RepoScope | undefined {
  const o = asRecord(raw);
  if (!o) return undefined;
  if (Array.isArray(o['urls'])) return 'multi';
  if (Array.isArray(o['sites'])) return 'single';
  return undefined;
}

/** 读出多仓清单（`{"urls":[{url,name}]}`）。空/非法条目丢弃。 */
export function listRepoEntries(raw: unknown): RepoEntry[] {
  const o = asRecord(raw);
  const urls = o && Array.isArray(o['urls']) ? o['urls'] : [];
  const out: RepoEntry[] = [];
  for (const item of urls) {
    if (typeof item === 'string') {
      const url = item.trim();
      if (url) out.push({ url, name: url });
      continue;
    }
    const e = asRecord(item);
    if (!e) continue;
    const url = String(e['url'] ?? '').trim();
    if (!url) continue;
    out.push({ url, name: String(e['name'] ?? '').trim() || url });
  }
  return out;
}

/** `clan://` 与 `file://` 都算「本地包地址」 */
export function isLocalUrl(url: string): boolean {
  return /^(clan|file):\/\//i.test(url.trim());
}

/**
 * 把本地包地址拆成「相对本地包根目录的路径」。
 *
 * - `clan://localhost/A/B.json` → `A/B.json`
 * - `clan:///A/B.json`          → `A/B.json`
 * - `file://A/B.json`           → `A/B.json`（语料里的非标准用法）
 * - `file:///C:/x/A.json`       → 返回 `{ absolute }`（真·文件 URL）
 *
 * 返回 `undefined` = 不是本地地址。
 */
export function parseLocalUrl(url: string): { rel: string } | { absolute: string } | undefined {
  const raw = url.trim();
  const m = /^(clan|file):\/\/(.*)$/i.exec(raw);
  if (!m) return undefined;
  let rest = (m[2] ?? '').replace(/\\/g, '/');

  // clan://<host>/<path>：host 固定是 localhost / 空；file://<host>/<path> 同理（语料非常规用法）
  rest = rest.replace(/^localhost\/?/i, '');
  // file:///C:/… → 去掉多余的前导斜杠还原本地绝对路径
  if (/^\/[A-Za-z]:\//.test(rest)) rest = rest.slice(1);

  let decoded = rest;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    /* 保留原串：有些配置里有裸 % 号 */
  }
  if (!decoded) return { rel: '' };

  if (/^[A-Za-z]:[\\/]/.test(decoded) || decoded.startsWith('//')) {
    return { absolute: normalize(decoded.split('/').join(sep)) };
  }
  // 单个前导 `/`（`clan:///A/B.json`）是「相对本地包根」的写法，不是绝对路径 ——
  // 只有带盘符或 UNC（`//host/share`）才是绝对路径。
  return { rel: decoded.replace(/^\/+/, '') };
}

/**
 * 逐段大小写不敏感地把 `rel` 解析到 `root` 下的**真实**路径。
 *
 * 为什么不用 `existsSync(join(root, rel))` 一发定胜负：语料里 `TVBox` 与 `tvbox` 混用，
 * 一旦用户的目录名与配置里的大小写不一致，直接 join 就是「文件不存在」——
 * 而报错信息看起来会像「这个仓库坏了」，排查成本极高。
 */
export function resolveLocalPath(root: string, rel: string): string | undefined {
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return existsSync(root) ? root : undefined;

  const segs = clean.split('/').filter((s) => s && s !== '.');
  // 越界（`..`）直接拒绝：本地包根之外的内容不该被配置读到
  if (segs.some((s) => s === '..')) return undefined;
  if (!existsSync(root)) return undefined;

  let cur = root;
  for (const seg of segs) {
    // 不用 `existsSync(join(cur, seg))` 做快路径：Windows 的文件系统**本身大小写不敏感**，
    // 那样拿回来的路径会保留配置里写的错误大小写（`tvbox/a.json`），
    // 之后的日志、缓存键、二次打开的路径就全是错的。这里一律回读真实文件名。
    let found: string | undefined;
    try {
      const lower = seg.toLowerCase();
      found = readdirSync(cur).find((n) => n.toLowerCase() === lower);
    } catch {
      return undefined;
    }
    if (!found) return undefined;
    cur = join(cur, found);
  }
  return cur;
}

/** 本地包地址 → 磁盘路径（`undefined` = 不是本地地址 / 不存在 / 越界） */
export function resolveLocalUrl(url: string, root: string): string | undefined {
  const p = parseLocalUrl(url);
  if (!p) return undefined;
  if ('absolute' in p) return existsSync(p.absolute) ? p.absolute : undefined;
  return resolveLocalPath(root, p.rel);
}

/** 是不是「目录」（本地包根目录校验用） */
export function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 诊断用：把地址归一成一句话（「本地包 : A/B.json」/「远程 : https://…」） */
export function describeUrl(url: string): string {
  const p = parseLocalUrl(url);
  if (!p) return `远程 : ${url}`;
  if ('absolute' in p) return `本地文件 : ${p.absolute}`;
  return `本地包 : ${p.rel}`;
}

/** 是否为绝对路径（给设置页校验「本地包目录」输入用） */
export function isAbsolutePath(p: string): boolean {
  return isAbsolute(p);
}
