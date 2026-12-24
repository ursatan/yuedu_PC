/**
 * `#1019` `ext` 是 http(s) URL 的 jar 源：预取远程 JSON 配置并**内联**给 spider。
 *
 * ## 事故（2026-12-14 实测）
 * 26 个 `csp_Bili` 教育/少儿源的 `ext` 指向
 * `https://jihulab.com/ymz1231/json/-/raw/main/<名称>.json`，但这类 spider 并不自己抓 URL
 * —— 它只把 `ext` 当 JSON 解析（`init(context, ext)` 里读 `cookie`/`classes`/`filter`）。
 * 于是 `classes` 为空：**home 有分类（spider 自带兜底），category 永远 0 条**，
 * 提示「spider 返回的列表为空」。
 *
 * 反向验证（同一条源，只换 ext）：同一份 JSON 内联后 category 立刻出 20 条，
 * 且与 cookie 无关（原过期 cookie / 空串 / 删键 / 假 cookie 四种结果完全一致）。
 * ⇒ 缺的不是登录态，是**配置文本本身**。
 *
 * ## 判定
 * 只内联「像 spider 配置」的 JSON（含 `classes`/`filter`/`cookie`/`cookies` 任一键），
 * 避免把某个源的 **API 地址**当成配置塞回去。
 *
 * ## 缓存
 * 内存 30 分钟 + 磁盘 `<cacheRoot>/ext/<sha1(url)>.json`；抓取失败时回落到磁盘旧值
 * （离线/镜像抖动不至于让源整片失效），两处都没有才保持原 URL 不动。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { TVBOX_UA } from './import-fetch';

const MEM_TTL_MS = 30 * 60_000;
const DISK_TTL_MS = 12 * 60 * 60_000;
const MAX_BYTES = 2 * 1024 * 1024;

const mem = new Map<string, { text: string; at: number }>();

export interface RemoteExtOptions {
  /** 磁盘缓存目录（建议 `<cacheRoot>/ext`） */
  dir: string;
  onLog?: (msg: string) => void;
  /** 用例注入 */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** 像 TVBox spider 的配置（而不是某个 API 的响应） */
export function looksLikeSpiderConfig(obj: Record<string, unknown>): boolean {
  return ['classes', 'filter', 'cookie', 'cookies'].some((k) => k in obj);
}

function cacheFile(dir: string, url: string): string {
  return path.join(dir, `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.json`);
}

function readDisk(file: string, maxAgeMs: number): string | undefined {
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs > maxAgeMs) return undefined;
    const text = fs.readFileSync(file, 'utf8').trim();
    return text.startsWith('{') ? text : undefined;
  } catch {
    return undefined;
  }
}

function writeDisk(file: string, text: string): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  } catch {
    /* 缓存写不进去不影响本次调用 */
  }
}

/**
 * `ext` 是 http(s) 且抓到的是 spider 配置 ⇒ 返回配置文本（JSON 字符串）；
 * 其余情况（不是 URL / 抓不到 / 不是配置）⇒ `undefined`，调用方保持原样。
 */
export async function inlineRemoteExt(ext: unknown, opts: RemoteExtOptions): Promise<string | undefined> {
  const url = String(ext ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return undefined;

  const hit = mem.get(url);
  if (hit && Date.now() - hit.at < MEM_TTL_MS) return hit.text;

  const file = cacheFile(opts.dir, url);
  const disk = readDisk(file, DISK_TTL_MS);
  if (disk) {
    mem.set(url, { text: disk, at: Date.now() });
    return disk;
  }

  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const res = await doFetch(url, {
      headers: { 'User-Agent': TVBOX_UA, Accept: '*/*' },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = (await res.text()).trim();
    if (!text || text.length > MAX_BYTES) throw new Error(`响应不可用（${text.length} 字节）`);
    const obj = JSON.parse(text) as unknown;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !looksLikeSpiderConfig(obj as Record<string, unknown>)) {
      return undefined;
    }
    mem.set(url, { text, at: Date.now() });
    writeDisk(file, text);
    const n = Object.keys(obj as Record<string, unknown>).length;
    opts.onLog?.(`[ext] 远程配置已内联：${url}（${text.length} 字节 · ${n} 键）`);
    return text;
  } catch (e) {
    const stale = readDisk(file, Number.POSITIVE_INFINITY);
    if (stale) {
      opts.onLog?.(`[ext] 远程配置抓取失败（${(e as Error).message}），用磁盘缓存：${url}`);
      return stale;
    }
    opts.onLog?.(`[ext] 远程配置抓取失败（${(e as Error).message}），保持原 ext：${url}`);
    return undefined;
  }
}
