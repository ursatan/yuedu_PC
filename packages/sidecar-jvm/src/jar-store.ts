/**
 * `#891` D-S5：jar 远程获取与缓存
 *
 * ## 为什么这是当前最大瓶颈
 * 实测语料：**427 个带 jar 的唯一站点**，其中
 *   · 本地 25 个 jar 只覆盖 **115 个站点（26.9%）**；
 *   · **312 个站点（73.1%）** 的 `jar` 是 HTTP 地址，必须联网下载才有得跑。
 * 也就是说：**不实现远程 jar 获取，补再多桩也只能覆盖四分之一**。
 *
 * ## 字段形态（语料实测）
 * ```
 * https://x/spider.jar
 * https://x/spider.jar;md5;3f392906996ac13aaeb8c91956f95f7f   ← 带校验
 * https://x/xzy1029.jar?inline=false                            ← 带查询串
 * clan://TVBox/jar/spider.jar                                   ← 本地包（不在此处理）
 * ```
 *
 * ## 缓存策略
 * - **带 md5 时按 md5 命名**：同内容不同 URL 自动共享，且校验通过后才落盘；
 * - 不带 md5 时按 URL 哈希命名，并在 index 里记 `etag/last-modified`（S6 做增量更新）；
 * - 下载失败**不缓存**（下次重试），与 dex 工具同一纪律。
 */
import { createHash } from 'node:crypto';
import type { AssetStore } from '@yuedu/core';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface JarRef {
  /** 规范化后的下载地址（去掉了 `;md5;` 与查询串里的 inline 之类参数） */
  url: string;
  /** 期望的 md5（小写十六进制），没有则 undefined */
  md5?: string;
  /** 原始字段（诊断用） */
  raw: string;
  /** 形态：http 远程 / 本地绝对路径 / 本地包 clan:// */
  kind: 'remote' | 'local' | 'clan';
}

/** 解析 `jar` 字段的三种形态 */
export function parseJarRef(raw: string): JarRef {
  const text = String(raw ?? '').trim();
  const [beforeMd5, ...rest] = text.split(';md5;');
  const md5 = rest.length ? (rest[0] ?? '').trim().toLowerCase() : undefined;
  let url = (beforeMd5 ?? '').split('?')[0] ?? '';
  if (/^clan:\/\//i.test(text)) return { url: text, kind: 'clan', raw: text };
  if (/^[a-z]:[\\/]/i.test(url) || url.startsWith('/')) {
    return { url, kind: 'local', ...(md5 ? { md5 } : {}), raw: text };
  }
  try {
    url = decodeURIComponent(url);
  } catch {
    /* 保留原样 */
  }
  return { url, kind: 'remote', ...(md5 ? { md5 } : {}), raw: text };
}

export interface JarStoreOptions {
  /** 缓存根目录（建议 `<DATA_DIR>/tvbox-assets/jars`） */
  dir: string;
  /** 注入下载实现（测试用）；缺省 fetch，失败回落 curl（与 dex 工具同一套经验） */
  fetchBytes?: (url: string) => Promise<Buffer>;
  /** 单文件上限 */
  maxBytes?: number;
  /** 下载 UA（缺省用 TVBox 的 okhttp 串；站点常按 UA 分发） */
  userAgent?: string;
  /**
   * `#964` 资产索引（可选）。给了就按「本地优先 + TTL + stale-while-revalidate」走：
   *  · 未过期 ⇒ 直接用，不打网络；
   *  · 过期 ⇒ **先返回旧 jar**，后台重拉（成功替换、失败留旧标 stale）；
   *  · 索引缺失/文件不存在 ⇒ 同步下载（与旧行为一致）。
   */
  assets?: AssetStore;
}

export interface JarStore {
  readonly dir: string;
  /** 确保 jar 在本地可用，返回绝对路径 */
  ensure(raw: string): Promise<{ path: string; from: 'local' | 'cache' | 'download'; ref: JarRef; stale?: boolean }>;
  /** 只查缓存 */
  cached(raw: string): string | undefined;
  /** 已缓存的条目数 */
  size(): number;
}

const DEFAULT_MAX = 40 * 1024 * 1024;
/** TVBox 系客户端的 UA（OkHttp 默认串）：站点按它给 jar，浏览器 UA 只会拿到落地页 */
const TVBOX_UA = 'okhttp/3.14.9'; // 40MB：TVBox spider jar 通常 1~5MB

function md5Of(buf: Buffer): string {
  return createHash('md5').update(buf).digest('hex');
}

export function createJarStore(opts: JarStoreOptions): JarStore {
  const dir = resolve(opts.dir);
  const indexFile = join(dir, 'index.json');
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX;
  const readIndex = (): Record<string, { file: string; at: number; md5?: string }> => {
    try {
      return JSON.parse(readFileSync(indexFile, 'utf8')) as Record<string, { file: string; at: number; md5?: string }>;
    } catch {
      return {};
    }
  };
  const writeIndex = (m: Record<string, { file: string; at: number; md5?: string }>): void => {
    mkdirSync(dir, { recursive: true });
    const tmp = `${indexFile}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(tmp, JSON.stringify(m, null, 1));
    renameSync(tmp, indexFile);
  };

  const fetchBytes = opts.fetchBytes ?? (async (url: string): Promise<Buffer> => {
    // ★ 必须带 TVBox 的 UA：实测站点会按 UA 分发（okhttp 给 jar，浏览器给落地页），
    //   不带 UA 时拿到的是 17KB 的 HTML，还会被当缓存存下来 —— 后续全是「类找不到」。
    const headers = { 'User-Agent': opts.userAgent ?? TVBOX_UA };
    try {
      // 慢宿主实测（118.89.172.248:8025 的 941KB jar）60s 不够，放宽到 120s：
      // 否则 fetch 超时后再用 curl 从零重下，总耗时翻倍。
      const r = await fetch(url, { signal: AbortSignal.timeout(120_000), headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      const { execFileSync } = await import('node:child_process');
      try {
        return execFileSync(
          'curl',
          ['-sS', '-fL', '--retry', '2', '--connect-timeout', '15', '--max-time', '120', '-A', headers['User-Agent'], url],
          { maxBuffer: maxBytes, timeout: 130_000 },
        );
      } catch {
        throw new Error(`jar 下载失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  });

  const targetOf = (ref: JarRef): { file: string; key: string } => {
    const key = ref.md5 ? `md5:${ref.md5}` : `url:${ref.url}`;
    const name = ref.md5
      ? `${ref.md5}.jar`
      : `${createHash('sha256').update(ref.url).digest('hex').slice(0, 20)}.jar`;
    return { file: join(dir, name), key };
  };

  const cached = (raw: string): string | undefined => {
    const ref = parseJarRef(raw);
    if (ref.kind === 'local') return existsSync(ref.url) ? resolve(ref.url) : undefined;
    if (ref.kind === 'clan') return undefined; // 本地包，由包根解析负责
    const { file } = targetOf(ref);
    return existsSync(file) && statSync(file).size > 0 ? file : undefined;
  };


  /** 下载 + 形态/md5/大小校验（`#964` 抽出，供首次下载与后台重拉共用） */
  async function downloadVerified(ref: JarRef): Promise<Buffer> {
    const buf = await fetchBytes(ref.url);
    if (!buf.length) throw new Error('下载到空文件');
    // 不是 zip（PK）也不是 dex（dex\n）⇒ 站点给的是网页/错误页，绝不能进缓存
    const isZip = buf.length > 3 && buf[0] === 0x50 && buf[1] === 0x4b;
    const isDex = buf.length > 8 && buf.toString('latin1', 0, 4) === 'dex\n';
    if (!isZip && !isDex) {
      const head = buf.subarray(0, 60).toString('utf8').replace(/\s+/g, ' ');
      throw new Error(`下载到的不是 jar（可能被站点换成网页/错误页）：${head.slice(0, 60)}`);
    }
    if (buf.length > maxBytes) throw new Error(`jar 超过 ${(maxBytes / 1024 / 1024).toFixed(0)}MB 上限`);
    if (ref.md5) {
      const got = md5Of(buf);
      if (got !== ref.md5) throw new Error(`md5 不匹配（期望 ${ref.md5}，实际 ${got}）`);
    }
    return buf;
  }

  return {
    dir,
    cached,
    size() {
      return Object.keys(readIndex()).length;
    },
    async ensure(raw: string) {
      const ref = parseJarRef(raw);
      if (ref.kind === 'clan') {
        throw new Error('clan:// 的 jar 属于本地包，请用本地包导入后由包根解析');
      }
      if (ref.kind === 'local') {
        const p = resolve(ref.url);
        if (!existsSync(p)) throw new Error(`本地 jar 不存在：${p}`);
        return { path: p, from: 'local', ref };
      }

      const hit = cached(raw);
      if (hit) {
        /**
         * `#964` **离线优先 + SWR**：命中缓存直接返回，不再每次打网络。
         * 超过 TTL 时先返回旧文件，后台重拉（`refresh` 内部保证同 key 去重）。
         */
        const assets = opts.assets;
        const key = `jar:${ref.md5 ?? md5Of(Buffer.from(ref.url))}`;
        if (!assets) return { path: hit, from: 'cache', ref };
        const entry = assets.get(key);
        if (!entry) {
          // 老缓存（#964 之前下的）：补登记，按「刚取过」计，避免第一次就触发全量重拉
          assets.put(key, {
            kind: 'jar',
            path: assets.relative(hit),
            size: statSync(hit).size,
            fetchedAt: Date.now(),
            state: 'ok',
            ...(ref.md5 ? { sha256: undefined } : {}),
            url: ref.url,
          });
          assets.touch(key);
          return { path: hit, from: 'cache', ref };
        }
        assets.touch(key);
        if (!assets.needsRefresh(entry)) return { path: hit, from: 'cache', ref };
        // 过期：先给旧的（stale），后台刷新
        void assets.refresh(key, async () => {
          const buf = await downloadVerified(ref);
          const { file } = targetOf(ref);
          mkdirSync(dir, { recursive: true });
          const tmp = `${file}.part-${process.pid}-${Date.now()}`;
          writeFileSync(tmp, buf);
          renameSync(tmp, file);
          return { entry: { size: buf.length, url: ref.url, state: 'ok' } };
        });
        return { path: hit, from: 'cache', ref, stale: true };
      }

      const buf = await downloadVerified(ref);

      const { file, key } = targetOf(ref);
      mkdirSync(dir, { recursive: true });
      // 先写临时文件再 rename：避免「下了一半的 jar」被当成缓存命中
      const tmp = `${file}.part-${process.pid}-${Date.now()}`;
      writeFileSync(tmp, buf);
      renameSync(tmp, file);

      const idx = readIndex();
      idx[key] = { file: file.slice(dir.length + 1), at: Date.now(), ...(ref.md5 ? { md5: ref.md5 } : {}) };
      writeIndex(idx);
      opts.assets?.put(`jar:${ref.md5 ?? md5Of(Buffer.from(ref.url))}`, {
        kind: 'jar',
        path: opts.assets.relative(file),
        size: buf.length,
        fetchedAt: Date.now(),
        state: 'ok',
        url: ref.url,
      });
      return { path: file, from: 'download', ref };
    },
  };
}
