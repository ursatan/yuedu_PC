/**
 * `#732` **外链脚本本地镜像 / 离线缓存**（jsLib · loginUrl · sortUrl）。
 *
 * ## 为什么需要（本轮实测，不是推断）
 * Movieffm（qyyuapi 系订阅源）的三个外链脚本：
 *   · `https://qyyuapi.com/dy/js/Movieffm/loginUrl.js`
 *   · `https://qyyuapi.com/dy/js/Movieffm/sortUrl.js`
 *   · `https://qyyuapi.com/js/common.js`
 * 浏览器能下载，引擎却成批超时。同一台机对照实测（2026-11-02，20 次 `https.request`）：
 * 只有 6 次 200，其余 14 次 **TCP/TLS 阶段挂死**（无状态码）；Node 全局 `fetch`（undici）
 * **0/4 成功**、每次 `fetch failed` 约 11s（10s connectTimeout 打满）。curl 直连同 URL 也时通时不通。
 * ⇒ 站点侧（Cloudflare LAX 出口）对本机**极不稳定**，不是 UA / Referer / TLS 指纹 / 代理问题
 * （UA+Referer 复测同样 20s 超时；本机 `ProxyEnable=0` 且无任何本地代理进程/端口）。
 *
 * 本仓既有 `#636`/`#708`（重试 + 预算 + 失败负缓存）只能把「偶发超时」变成「多试几次」，
 * 治不了「十次里八次连不上」。用户已把三个文件下载到本地 ⇒ **镜像作为主路径**：
 *   ① 先查 `data/jslib-mirror/<host>/<path…>`（默认开，`YUEDU_JSLIB_MIRROR=0` 关闭）；
 *   ② 未命中再走网络；
 *   ③ 网络成功 ⇒ 回写镜像（旁挂 `.meta.json` 记录 URL / 抓取时间 / 字节数 / sha256）。
 * 日志要能区分「命中镜像 / 走了网络 / 两者都失败」，不再只报 `HTTP 0 空响应`。
 *
 * ## 目录约定（用户手动放文件的地方）
 * `data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/loginUrl.js`
 * `data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/sortUrl.js`
 * `data/jslib-mirror/qyyuapi.com/dy/js/Movieffm/jsLib.js`
 * `data/jslib-mirror/qyyuapi.com/js/common.js`
 * 对应 URL 的 host + pathname 原样落盘（query 追加 `.__q<sha8>` 区分）。
 *
 * ## 校验与容错
 * · 有 `.meta.json` ⇒ 校验 `bytes + sha256`，**不一致按未命中**（回源）；无 meta（用户直接丢文件）⇒ 信任内容；
 * · 空文件按未命中（与 `#411` 「内容空即视为没取到」同语义）；
 * · 路径逐段净化（拒绝 `..` / Windows 保留名 / 非法字符），并二次校验落在镜像根内。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** 旁挂元数据（写盘时生成；用户手动放的文件可以没有） */
export interface JsMirrorMeta {
  url: string;
  fetchedAt: string;
  bytes: number;
  sha256: string;
  /** network = 引擎回写；manual = 手工放置/测试 */
  source: 'network' | 'manual';
}

export interface JsMirrorHit {
  text: string;
  /** 相对镜像根的路径（`host/path…`，用于日志） */
  rel: string;
  meta: JsMirrorMeta | null;
}

const warned = new Set<string>();
function warnOnce(key: string, msg: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[jslib-mirror] ${msg}`);
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf-8').digest('hex');
}

/** 镜像是否开启（默认开；`YUEDU_JSLIB_MIRROR=0/false/off/no` 关闭） */
export function jsMirrorEnabled(): boolean {
  const v = String(process.env['YUEDU_JSLIB_MIRROR'] ?? '').trim().toLowerCase();
  return !['0', 'false', 'off', 'no', 'disable', 'disabled'].includes(v);
}

/** 镜像根目录（`YUEDU_JSLIB_MIRROR_DIR` 覆盖；默认 `<YUEDU_DATA_DIR 或 data>/jslib-mirror`） */
export function jsMirrorRoot(): string {
  const dir =
    process.env['YUEDU_JSLIB_MIRROR_DIR'] ||
    path.join(process.env['YUEDU_DATA_DIR'] || 'data', 'jslib-mirror');
  return path.resolve(dir);
}

/** 单段路径净化（decodeURIComponent 失败保持原文；Windows 保留名加前缀） */
function safeSegment(raw: string): string {
  let s = raw;
  try {
    s = decodeURIComponent(s);
  } catch {
    /* 非法 % 序列：按原文 */
  }
  s = s.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/[\\/]/g, '_');
  if (!s || s === '.' || s === '..') s = '_';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = `_${s}`;
  return s;
}

/**
 * URL → 镜像相对路径（`<host>/<path…>`）。非 http(s) / 解析失败 ⇒ null。
 * query 追加 `.__q<sha8>` 到文件名，避免同一路径不同查询串互相覆盖。
 */
export function jsMirrorRelPath(url: string): string | null {
  let u: URL;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = safeSegment(u.host.toLowerCase());
  const segs = u.pathname.split('/').filter(Boolean).map(safeSegment);
  if (!segs.length) segs.push('index.js');
  if (u.search) {
    const h = createHash('sha256').update(u.search, 'utf-8').digest('hex').slice(0, 8);
    segs[segs.length - 1] = `${segs[segs.length - 1]}.__q${h}`;
  }
  return `${host}/${segs.join('/')}`;
}

/** 相对路径 → 绝对路径；越界（`..` 等）⇒ null */
function absPathOf(rel: string): string | null {
  const root = jsMirrorRoot();
  const abs = path.resolve(root, ...rel.split('/'));
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

/**
 * 读镜像。未命中 / 关闭 / 内容损坏 ⇒ null（调用方据此回源）。
 * `opts.quiet` 用于 HEAD 探测等重复读，避免刷屏。
 */
export function readJsMirror(url: string, opts: { quiet?: boolean } = {}): JsMirrorHit | null {
  if (!jsMirrorEnabled()) return null;
  const rel = jsMirrorRelPath(url);
  if (!rel) return null;
  const abs = absPathOf(rel);
  if (!abs) return null;
  let buf: Buffer;
  try {
    buf = fs.readFileSync(abs);
  } catch {
    return null;
  }
  const text = buf.toString('utf-8');
  if (!text.trim()) return null;
  const metaPath = `${abs}.meta.json`;
  let meta: JsMirrorMeta | null = null;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as JsMirrorMeta;
  } catch {
    /* 无 meta（用户手工放文件）⇒ 信任内容 */
  }
  if (meta) {
    const bytes = Buffer.byteLength(text, 'utf-8');
    const digest = sha256(text);
    if (Number(meta.bytes) !== bytes || String(meta.sha256) !== digest) {
      warnOnce(
        `corrupt:${rel}`,
        `镜像与 .meta.json 不一致（bytes ${Number(meta.bytes)}≠${bytes} 或 sha256 不符），按未命中回源：${rel}`,
      );
      return null;
    }
  }
  if (!opts.quiet) console.log(`[jslib-mirror] 命中本地镜像：${rel} ← ${url}`);
  return { text, rel, meta };
}

/**
 * 回写镜像（网络成功 / 手工导入）。空内容不写（避免把一次失败固化成永久空）。
 * @returns 写入的相对路径；未开启 / 非 http(s) / 写失败 ⇒ null
 */
export function writeJsMirror(
  url: string,
  text: string,
  source: 'network' | 'manual' = 'network',
): string | null {
  if (!jsMirrorEnabled()) return null;
  if (!String(text ?? '').trim()) return null;
  const rel = jsMirrorRelPath(url);
  if (!rel) return null;
  const abs = absPathOf(rel);
  if (!abs) return null;
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf-8');
    const meta: JsMirrorMeta = {
      url: String(url),
      fetchedAt: new Date().toISOString(),
      bytes: Buffer.byteLength(text, 'utf-8'),
      sha256: sha256(text),
      source,
    };
    fs.writeFileSync(`${abs}.meta.json`, `${JSON.stringify(meta, null, 2)}\n`, 'utf-8');
    console.log(`[jslib-mirror] 已回写镜像（${source}）：${rel} ← ${url}`);
    return rel;
  } catch (e) {
    warnOnce(`write:${rel}`, `回写镜像失败（不影响本次结果）：${rel} · ${(e as Error)?.message ?? e}`);
    return null;
  }
}

/**
 * 镜像内容的 etag（给 `java.head` 的 etag 探测用）。
 * 命中 ⇒ 用内容 sha256 当 etag（用户换镜像文件 ⇒ etag 变 ⇒ 源侧 `Reload` 会重取）。
 */
export function jsMirrorEtag(url: string): string | null {
  const hit = readJsMirror(url, { quiet: true });
  if (!hit) return null;
  return hit.meta?.sha256 || sha256(hit.text);
}

/** 测试专用：清空 warnOnce 去重表 */
export function __resetJsMirrorWarningsForTest(): void {
  warned.clear();
}
