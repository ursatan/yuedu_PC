/**
 * **音频缓存**（对齐上游 legado 的 `AudioCacheManager` / `AudioCacheKey`）。
 *
 * ## 为什么独立于六类缓存
 * 六类缓存（`cache-store.ts`）装的是「可再生的小对象」（封面、正文图、解析结果），
 * 配额按条数 + 字节 + TTL 自动淘汰，丢了只是下次重取。音频是**整章几 MB～几十 MB**
 * 的媒体文件，且用户明确区分「后台顺手缓存（stream）」与「手动离线下载（manual）」，
 * 后者**永不被自动删除**。语义、生命周期、配额口径都不同，所以单独一个模块、单独一个根目录。
 *
 * 根目录：`<YUEDU_DATA_DIR>/audio-cache/`（**不**进 `data/cache/`，也不进浏览器 IndexedDB）。
 *
 * ## 键规则（与上游一致）
 * - 书键 `bookKey = md5_16(bookUrl)`（`bookUrl` 缺失时回落 `itemKey`）
 * - 章键 `chapterKey = md5_16(chapterUrl)`（`chapterUrl` 缺失时回落 `title`）
 * - `md5_16` = 32 位十六进制 MD5 的**中间 16 位**（`slice(8, 24)`）
 *
 * 磁盘布局：`<dir>/<bookKey>/<chapterKey>.<ext>`。
 *
 * ## 权威来源是「文件是否存在」
 * `index.json` 只做 `chapterUrl ↔ key` 映射、标题、大小/模式统计；
 * 它丢了也能靠扫描目录重建（只是映射里的 URL/标题会丢，统计仍然正确）。
 * 因此**任何「是否已缓存」的判断都不依赖 index**：算键 → 看目录里有没有该键的文件。
 *
 * ## P1 不缓存 m3u8
 * HLS 是播放列表 + 分片，落一个 `.m3u8` 文件没有任何离线价值。这里只写一条
 * `unsupported: 'hls'` 的**标记**（不落假缓存文件），供目录云朵提示
 * 「流式源不支持离线」。P3 再做 HLS 打包。
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/** 默认配额 2GB（用户拍板） */
export const DEFAULT_AUDIO_QUOTA_BYTES = 2 * 1024 * 1024 * 1024;
/** 单章音频文件上限（防止某个坏源返回一个几百 GB 的「文件」把盘写满） */
export const AUDIO_MAX_ENTRY_BYTES = 512 * 1024 * 1024;
/** index.json 写盘防抖 */
const PERSIST_DEBOUNCE_MS = 1200;

export type AudioCacheMode = 'stream' | 'manual';

export interface AudioCacheConfig {
  /** 总字节上限；`0` = 不限 */
  maxBytes: number;
}

export interface AudioCacheEntry {
  /** 原始 chapterUrl（index 丢失后为空） */
  chapterUrl: string;
  /** 章节标题（index 丢失后为空） */
  title: string;
  /** 文件名（`<chapterKey>.<ext>`） */
  file: string;
  bytes: number;
  mime: string;
  mode: AudioCacheMode;
  /** 最后使用/写入时间（LRU 依据） */
  at: number;
  /** P1 不缓存的流式源标记（无文件） */
  unsupported?: 'hls';
}

export interface AudioCacheBook {
  bookUrl: string;
  title: string;
  chapters: Record<string, AudioCacheEntry>;
}

interface AudioCacheIndex {
  version: 1;
  books: Record<string, AudioCacheBook>;
}

export interface AudioCacheHit {
  path: string;
  bytes: number;
  mime: string;
  mode: AudioCacheMode;
  /** 命中后把 LRU 时间前移（供调用方需要时显式刷新） */
  chapterKey: string;
  bookKey: string;
}

export interface AudioCacheBookStat {
  bookKey: string;
  bookUrl: string;
  title: string;
  items: number;
  bytes: number;
}

export interface AudioCacheStats {
  items: number;
  bytes: number;
  books: number;
  maxBytes: number;
  /** P1 不缓存（m3u8）的章节数 */
  unsupported: number;
  bookList: AudioCacheBookStat[];
}

export interface AudioCacheClearResult {
  items: number;
  bytes: number;
}

export interface AudioCacheOptions {
  /** 缓存根目录（`DATA_DIR/audio-cache`） */
  dir: string;
  /** 配额文件（`DATA_DIR/audio-cache-config.json`） */
  configFile?: string;
  now?: () => number;
  /** 写索引防抖；测试可设 0 = 立即写 */
  persistDebounceMs?: number;
}

export interface SaveStreamOptions {
  bookUrl: string;
  bookTitle?: string;
  chapterUrl: string;
  chapterTitle?: string;
  mime: string;
  /** 文件扩展名（不含点；调用方按 MIME/URL 推断） */
  ext: string;
  mode: AudioCacheMode;
  /** 上游字节流（Node Readable / web ReadableStream 均可） */
  stream: AsyncIterable<Uint8Array | Buffer | string>;
  /** 单章上限（默认 `AUDIO_MAX_ENTRY_BYTES`） */
  maxBytes?: number;
  /** 取消信号（手动下载的「取消」按钮）；中断后临时文件会被删掉 */
  signal?: AbortSignal;
  /** 进度回调（已写入字节数；用于下载进度条） */
  onProgress?: (bytes: number) => void;
}

export interface SaveStreamResult {
  saved: boolean;
  bytes: number;
  /** 未保存原因：QUOTA / TOO_LARGE / EMPTY / IO */
  reason?: string;
}

/** 32 位 MD5 的中间 16 位（上游 `MD5Utils.md5Encode16` 同款） */
export function md5_16(input: string): string {
  return createHash('md5').update(input).digest('hex').slice(8, 24);
}

/** 书键：`bookUrl` 优先，缺失回落 `fallback`（通常是 `itemKey`），再缺失用 `unknown` */
export function audioBookKey(bookUrl: string | undefined | null, fallback?: string): string {
  const s = String(bookUrl ?? '').trim() || String(fallback ?? '').trim() || 'unknown';
  return md5_16(s);
}

/** 章键：`chapterUrl` 优先，缺失回落标题（与上游 `chapter.url.ifBlank { chapter.title }` 一致） */
export function audioChapterKey(chapterUrl: string | undefined | null, fallbackTitle?: string): string {
  const s = String(chapterUrl ?? '').trim() || String(fallbackTitle ?? '').trim() || 'unknown';
  return md5_16(s);
}

/** m3u8 / HLS 判定（P1 只标记不缓存） */
export function isStreamOnlyAudio(chapterUrl: string, format?: string): boolean {
  if (String(format ?? '').toLowerCase() === 'm3u8') return true;
  return /\.m3u8(\?|#|$)/i.test(String(chapterUrl ?? ''));
}

const MIME_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/webm': 'webm',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

/** 按 MIME / URL 推断扩展名（只用于落盘命名，不参与播放判定） */
export function audioExtOf(mime: string, url: string): string {
  const m = String(mime ?? '').toLowerCase().split(';')[0]!.trim();
  if (MIME_EXT[m]) return MIME_EXT[m]!;
  const u = /\.([a-z0-9]{2,5})(?:\?|#|$)/i.exec(String(url ?? ''));
  if (u) {
    const ext = String(u[1] ?? '').toLowerCase();
    if (/^(mp3|m4a|aac|flac|wav|ogg|opus|webm|mp4)$/.test(ext)) return ext;
  }
  if (m.startsWith('audio/')) return 'mp3';
  return 'bin';
}

function clampQuota(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_AUDIO_QUOTA_BYTES;
  // 上限 8TB：足够大，同时防「手滑输入 1e20」把 Number 精度弄坏
  return Math.min(Math.round(n), 8 * 1024 * 1024 * 1024 * 1024);
}

export function resolveAudioCacheConfig(raw: unknown): AudioCacheConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { maxBytes: clampQuota(src['maxBytes']) };
}

const extOfFile = (file: string): string => {
  const i = file.lastIndexOf('.');
  return i >= 0 ? file.slice(i + 1) : 'bin';
};

export class AudioCache {
  private readonly dir: string;
  private readonly configFile: string;
  private readonly now: () => number;
  private readonly persistDebounceMs: number;
  private readonly indexFile: string;
  private index: AudioCacheIndex = { version: 1, books: {} };
  private config: AudioCacheConfig = { maxBytes: DEFAULT_AUDIO_QUOTA_BYTES };
  private readyPromise: Promise<void> | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private persistDirty = false;
  private writing: Promise<void> = Promise.resolve();

  constructor(opts: AudioCacheOptions) {
    this.dir = opts.dir;
    this.configFile = opts.configFile ?? path.join(path.dirname(opts.dir), 'audio-cache-config.json');
    this.now = opts.now ?? Date.now;
    this.persistDebounceMs = opts.persistDebounceMs ?? PERSIST_DEBOUNCE_MS;
    this.indexFile = path.join(this.dir, 'index.json');
  }

  init(): Promise<void> {
    if (!this.readyPromise) this.readyPromise = this.doInit();
    return this.readyPromise;
  }

  private async doInit(): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true });
    this.config = await this.loadConfig();
    await this.loadIndex();
    await this.scan();
    await this.evict();
  }

  private async loadConfig(): Promise<AudioCacheConfig> {
    try {
      return resolveAudioCacheConfig(JSON.parse(await fsp.readFile(this.configFile, 'utf-8')));
    } catch {
      return resolveAudioCacheConfig(null);
    }
  }

  private async saveConfig(): Promise<void> {
    try {
      await fsp.mkdir(path.dirname(this.configFile), { recursive: true });
      const tmp = `${this.configFile}.tmp-${process.pid}`;
      await fsp.writeFile(tmp, JSON.stringify(this.config, null, 2));
      await fsp.rename(tmp, this.configFile);
    } catch {
      /* 配额落盘失败不影响本次运行（内存里的值仍生效） */
    }
  }

  private async loadIndex(): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await fsp.readFile(this.indexFile, 'utf-8'));
    } catch {
      parsed = null;
    }
    const books = (parsed as { books?: unknown } | null)?.books;
    if (!books || typeof books !== 'object') return;
    for (const [bookKey, rawBook] of Object.entries(books as Record<string, unknown>)) {
      if (!/^[0-9a-f]{16}$/i.test(bookKey) || !rawBook || typeof rawBook !== 'object') continue;
      const b = rawBook as Record<string, unknown>;
      const chaptersRaw = (b['chapters'] && typeof b['chapters'] === 'object' ? b['chapters'] : {}) as Record<string, unknown>;
      const chapters: Record<string, AudioCacheEntry> = {};
      for (const [chapterKey, rawEntry] of Object.entries(chaptersRaw)) {
        if (!/^[0-9a-f]{16}$/i.test(chapterKey) || !rawEntry || typeof rawEntry !== 'object') continue;
        const e = rawEntry as Record<string, unknown>;
        const file = typeof e['file'] === 'string' ? e['file'] : '';
        const bytes = Number(e['bytes']);
        if (!file || !Number.isFinite(bytes) || bytes <= 0) continue;
        if (!fs.existsSync(path.join(this.dir, bookKey, file))) continue; // 文件被删 ⇒ 索引项作废
        chapters[chapterKey] = {
          chapterUrl: typeof e['chapterUrl'] === 'string' ? e['chapterUrl'] : '',
          title: typeof e['title'] === 'string' ? e['title'] : '',
          file,
          bytes,
          mime: typeof e['mime'] === 'string' ? e['mime'] : 'application/octet-stream',
          mode: e['mode'] === 'manual' ? 'manual' : 'stream',
          at: Number.isFinite(Number(e['at'])) ? Number(e['at']) : this.now(),
        };
      }
      this.index.books[bookKey] = {
        bookUrl: typeof b['bookUrl'] === 'string' ? b['bookUrl'] : '',
        title: typeof b['title'] === 'string' ? b['title'] : '',
        chapters,
      };
    }
  }

  /**
   * 扫描目录，把 index 里没有的文件补进来（**文件是权威**）。
   * index 丢失时这里会重建出「键 + 大小 + 时间」，只是 URL/标题为空。
   * 同时清掉「索引有、文件没了」的条目。
   */
  private async scan(): Promise<void> {
    let bookDirs: string[];
    try {
      bookDirs = await fsp.readdir(this.dir);
    } catch {
      return;
    }
    for (const bookKey of bookDirs) {
      if (!/^[0-9a-f]{16}$/i.test(bookKey)) continue;
      const bookDir = path.join(this.dir, bookKey);
      let names: string[];
      try {
        const st = await fsp.stat(bookDir);
        if (!st.isDirectory()) continue;
        names = await fsp.readdir(bookDir);
      } catch {
        continue;
      }
      const book = this.index.books[bookKey] ?? { bookUrl: '', title: '', chapters: {} };
      for (const name of names) {
        if (name.startsWith('.')) continue;
        // 上次进程中断留下的临时文件：不当作缓存，顺手清掉
        if (name.includes('.tmp-')) {
          await fsp.rm(path.join(bookDir, name), { force: true }).catch(() => {});
          continue;
        }
        const chapterKey = name.split('.')[0] ?? '';
        if (!/^[0-9a-f]{16}$/i.test(chapterKey)) continue;
        const full = path.join(bookDir, name);
        let st: fs.Stats;
        try {
          st = await fsp.stat(full);
        } catch {
          continue;
        }
        if (!st.isFile() || st.size <= 0) continue;
        const existing = book.chapters[chapterKey];
        if (existing && existing.file === name) {
          existing.bytes = st.size;
          continue;
        }
        book.chapters[chapterKey] = {
          chapterUrl: '',
          title: '',
          file: name,
          bytes: st.size,
          mime: `audio/${extOfFile(name) === 'mp3' ? 'mpeg' : extOfFile(name)}`,
          mode: 'stream',
          at: st.mtimeMs || this.now(),
        };
      }
      // 索引里有、磁盘上没有的条目作废
      for (const [chapterKey, e] of Object.entries(book.chapters)) {
        if (!fs.existsSync(path.join(bookDir, e.file))) delete book.chapters[chapterKey];
      }
      if (Object.keys(book.chapters).length || book.bookUrl || book.title) this.index.books[bookKey] = book;
    }
    // index 里有、但目录已被整个删除的书
    for (const [bookKey, b] of Object.entries(this.index.books)) {
      if (!fs.existsSync(path.join(this.dir, bookKey)) && Object.keys(b.chapters).length === 0) {
        delete this.index.books[bookKey];
      }
    }
    this.schedulePersist();
  }

  private schedulePersist(): void {
    this.persistDirty = true;
    if (this.persistDebounceMs <= 0) {
      void this.flush();
      return;
    }
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flush();
    }, this.persistDebounceMs);
    this.persistTimer.unref?.();
  }

  private flush(): Promise<void> {
    if (!this.persistDirty) return this.writing;
    this.persistDirty = false;
    const snapshot = JSON.stringify(this.index);
    this.writing = this.writing
      .then(async () => {
        const tmp = `${this.indexFile}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
        await fsp.writeFile(tmp, snapshot);
        await fsp.rename(tmp, this.indexFile);
      })
      .catch(() => {
        /* 索引写失败不影响文件缓存本身；下次变更会再试 */
      });
    return this.writing;
  }

  /** 章节文件路径（按扩展名探测；找不到返回 null） */
  private async findChapterFile(bookKey: string, chapterKey: string): Promise<{ path: string; file: string } | null> {
    const bookDir = path.join(this.dir, bookKey);
    let names: string[];
    try {
      names = await fsp.readdir(bookDir);
    } catch {
      return null;
    }
    const hit = names.find((n) => n.startsWith(`${chapterKey}.`) && !n.includes('.tmp-'));
    if (!hit) return null;
    return { path: path.join(bookDir, hit), file: hit };
  }

  /**
   * 查缓存（文件存在即命中）。命中会前移 LRU 时间（异步防抖写索引）。
   * 调用方无需先 `init()`。
   */
  async locate(bookUrl: string, chapterUrl: string, fallbackTitle?: string): Promise<AudioCacheHit | null> {
    await this.init();
    const bookKey = audioBookKey(bookUrl);
    const chapterKey = audioChapterKey(chapterUrl, fallbackTitle);
    const found = await this.findChapterFile(bookKey, chapterKey);
    if (!found) return null;
    let st: fs.Stats;
    try {
      st = await fsp.stat(found.path);
    } catch {
      return null;
    }
    if (!st.isFile() || st.size <= 0) return null;
    const entry = this.index.books[bookKey]?.chapters[chapterKey];
    if (entry) {
      entry.at = this.now();
      entry.bytes = st.size;
      this.schedulePersist();
    }
    return {
      path: found.path,
      bytes: st.size,
      mime: entry?.mime ?? `audio/${extOfFile(found.file) === 'mp3' ? 'mpeg' : extOfFile(found.file)}`,
      mode: entry?.mode ?? 'stream',
      chapterKey,
      bookKey,
    };
  }

  /**
   * 批量状态（目录云朵）：`chapterUrl` 列表 → 已缓存集合 + 流式源（不支持离线）集合。
   * 只读一次目录，逐个键比对；不依赖 index 里的 URL 映射。
   */
  async status(
    bookUrl: string,
    chapters: Array<{ chapterUrl?: string; title?: string }>,
  ): Promise<{ cached: string[]; unsupported: string[] }> {
    await this.init();
    const bookKey = audioBookKey(bookUrl);
    const cached: string[] = [];
    const unsupported: string[] = [];
    let names: string[] = [];
    try {
      names = await fsp.readdir(path.join(this.dir, bookKey));
    } catch {
      names = [];
    }
    const present = new Set<string>();
    for (const n of names) {
      if (n.includes('.tmp-')) continue;
      const k = n.split('.')[0] ?? '';
      if (/^[0-9a-f]{16}$/i.test(k)) present.add(k.toLowerCase());
    }
    const book = this.index.books[bookKey];
    for (const ch of chapters) {
      const chapterUrl = String(ch.chapterUrl ?? '');
      const title = String(ch.title ?? '');
      if (!chapterUrl && !title) continue;
      const chapterKey = audioChapterKey(chapterUrl, title);
      if (present.has(chapterKey.toLowerCase())) {
        cached.push(chapterUrl || title);
        continue;
      }
      if (isStreamOnlyAudio(chapterUrl)) {
        unsupported.push(chapterUrl || title);
        continue;
      }
      const entry = book?.chapters[chapterKey];
      if (entry?.unsupported === 'hls') unsupported.push(chapterUrl || title);
    }
    return { cached, unsupported };
  }

  /** 记录「流式源不支持离线」标记（不落文件，只做映射与提示） */
  async markUnsupported(bookUrl: string, chapterUrl: string, title?: string): Promise<void> {
    await this.init();
    const bookKey = audioBookKey(bookUrl);
    const chapterKey = audioChapterKey(chapterUrl, title);
    const book = (this.index.books[bookKey] ??= { bookUrl, title: '', chapters: {} });
    const existing = book.chapters[chapterKey];
    if (existing && !existing.unsupported && existing.file) return; // 已有真缓存就不覆盖
    book.chapters[chapterKey] = {
      chapterUrl,
      title: String(title ?? ''),
      file: '',
      bytes: 0,
      mime: '',
      mode: 'stream',
      at: this.now(),
      unsupported: 'hls',
    };
    this.schedulePersist();
  }

  /**
   * 把上游字节流写到缓存。成功返回 `saved:true`；配额不足/超单章上限/空文件返回 `false`。
   * 写入用临时文件 + rename，**中断不会留下半截文件被当成已缓存**。
   */
  async saveFromStream(opts: SaveStreamOptions): Promise<SaveStreamResult> {
    await this.init();
    const bookKey = audioBookKey(opts.bookUrl);
    const chapterKey = audioChapterKey(opts.chapterUrl, opts.chapterTitle);
    const bookDir = path.join(this.dir, bookKey);
    await fsp.mkdir(bookDir, { recursive: true });
    const safeExt = String(opts.ext || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'bin';
    const finalFile = `${chapterKey}.${safeExt}`;
    const finalPath = path.join(bookDir, finalFile);
    const tmpPath = `${finalPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    const maxBytes = Math.min(opts.maxBytes ?? AUDIO_MAX_ENTRY_BYTES, AUDIO_MAX_ENTRY_BYTES);
    let bytes = 0;
    let fh: fsp.FileHandle | null = null;
    try {
      fh = await fsp.open(tmpPath, 'w');
      for await (const chunk of opts.stream) {
        if (opts.signal?.aborted) throw Object.assign(new Error('AUDIO_CANCELLED'), { code: 'CANCELLED' });
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (!buf.length) continue;
        bytes += buf.length;
        if (bytes > maxBytes) throw Object.assign(new Error('AUDIO_TOO_LARGE'), { code: 'TOO_LARGE' });
        await fh.write(buf);
        opts.onProgress?.(bytes);
      }
      await fh.close();
      fh = null;
      if (bytes <= 0) {
        await fsp.rm(tmpPath, { force: true }).catch(() => {});
        return { saved: false, bytes: 0, reason: 'EMPTY' };
      }
      await fsp.rename(tmpPath, finalPath);
    } catch (e) {
      if (fh) await fh.close().catch(() => {});
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      const code = (e as { code?: string }).code;
      return {
        saved: false,
        bytes,
        reason: code === 'TOO_LARGE' ? 'TOO_LARGE' : code === 'CANCELLED' ? 'CANCELLED' : 'IO',
      };
    }
    const book = (this.index.books[bookKey] ??= { bookUrl: opts.bookUrl, title: opts.bookTitle ?? '', chapters: {} });
    if (!book.bookUrl) book.bookUrl = opts.bookUrl;
    if (!book.title && opts.bookTitle) book.title = opts.bookTitle;
    book.chapters[chapterKey] = {
      chapterUrl: opts.chapterUrl,
      title: String(opts.chapterTitle ?? ''),
      file: finalFile,
      bytes,
      mime: String(opts.mime || 'application/octet-stream'),
      mode: opts.mode,
      at: this.now(),
    };
    await this.evict(bookKey, chapterKey);
    this.schedulePersist();
    // 淘汰可能把刚写进来的唯一一份 stream 缓存删掉 ⇒ 如实返回
    const still = this.index.books[bookKey]?.chapters[chapterKey];
    if (!still || still.file !== finalFile) return { saved: false, bytes, reason: 'QUOTA' };
    return { saved: true, bytes };
  }

  /**
   * 配额淘汰：**只删 `mode:'stream'`**，`manual` 永不自动删。
   * 超过配额且已经只剩 manual 时停止（宁可超配额，也不删用户手动下载的内容）。
   */
  private async evict(keepBookKey?: string, keepChapterKey?: string): Promise<void> {
    if (this.config.maxBytes <= 0) return;
    let total = this.totalBytes();
    let guard = 0;
    while (total > this.config.maxBytes && guard < 100_000) {
      guard += 1;
      const oldest = this.oldestStream(keepBookKey, keepChapterKey);
      if (!oldest) break;
      total -= oldest.bytes;
      await this.removeEntry(oldest.bookKey, oldest.chapterKey);
    }
  }

  private totalBytes(): number {
    let n = 0;
    for (const book of Object.values(this.index.books)) {
      for (const e of Object.values(book.chapters)) if (e.file) n += e.bytes;
    }
    return n;
  }

  private oldestStream(
    keepBookKey?: string,
    keepChapterKey?: string,
  ): { bookKey: string; chapterKey: string; bytes: number } | null {
    let best: { bookKey: string; chapterKey: string; bytes: number; at: number } | null = null;
    for (const [bookKey, book] of Object.entries(this.index.books)) {
      for (const [chapterKey, e] of Object.entries(book.chapters)) {
        if (!e.file || e.mode !== 'stream') continue;
        if (bookKey === keepBookKey && chapterKey === keepChapterKey) continue;
        if (!best || e.at < best.at) best = { bookKey, chapterKey, bytes: e.bytes, at: e.at };
      }
    }
    return best ? { bookKey: best.bookKey, chapterKey: best.chapterKey, bytes: best.bytes } : null;
  }

  private async removeEntry(bookKey: string, chapterKey: string): Promise<void> {
    const book = this.index.books[bookKey];
    const e = book?.chapters[chapterKey];
    if (!book || !e) return;
    if (e.file) await fsp.rm(path.join(this.dir, bookKey, e.file), { force: true }).catch(() => {});
    delete book.chapters[chapterKey];
    if (!Object.keys(book.chapters).length && !book.bookUrl) delete this.index.books[bookKey];
    this.schedulePersist();
  }

  async stats(): Promise<AudioCacheStats> {
    await this.init();
    const bookList: AudioCacheBookStat[] = [];
    let items = 0;
    let bytes = 0;
    let unsupported = 0;
    for (const [bookKey, book] of Object.entries(this.index.books)) {
      let bItems = 0;
      let bBytes = 0;
      for (const e of Object.values(book.chapters)) {
        if (e.unsupported) {
          unsupported += 1;
          continue;
        }
        if (!e.file) continue;
        bItems += 1;
        bBytes += e.bytes;
      }
      if (!bItems) continue;
      items += bItems;
      bytes += bBytes;
      bookList.push({ bookKey, bookUrl: book.bookUrl, title: book.title, items: bItems, bytes: bBytes });
    }
    bookList.sort((a, b) => b.bytes - a.bytes);
    return {
      items,
      bytes,
      books: bookList.length,
      maxBytes: this.config.maxBytes,
      unsupported,
      bookList: bookList.slice(0, 50),
    };
  }

  /**
   * 清理：给 `bookUrl` 只清那一本，不给则全清。
   * 只删 `audio-cache/` 下的音频文件与索引，**不碰**书架/进度/正文缓存。
   */
  async clear(bookUrl?: string): Promise<AudioCacheClearResult> {
    await this.init();
    if (bookUrl) {
      const bookKey = audioBookKey(bookUrl);
      const book = this.index.books[bookKey];
      let items = 0;
      let bytes = 0;
      for (const e of Object.values(book?.chapters ?? {})) {
        if (!e.file) continue;
        items += 1;
        bytes += e.bytes;
      }
      await fsp.rm(path.join(this.dir, bookKey), { recursive: true, force: true }).catch(() => {});
      delete this.index.books[bookKey];
      this.schedulePersist();
      return { items, bytes };
    }
    let items = 0;
    let bytes = 0;
    for (const book of Object.values(this.index.books)) {
      for (const e of Object.values(book.chapters)) {
        if (!e.file) continue;
        items += 1;
        bytes += e.bytes;
      }
    }
    this.index = { version: 1, books: {} };
    let names: string[] = [];
    try {
      names = await fsp.readdir(this.dir);
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!/^[0-9a-f]{16}$/i.test(name)) continue;
      await fsp.rm(path.join(this.dir, name), { recursive: true, force: true }).catch(() => {});
    }
    this.schedulePersist();
    return { items, bytes };
  }

  getConfig(): AudioCacheConfig {
    return this.config;
  }

  /** 更新配额（补丁式）→ 落盘 → 立即按新上限淘汰一次（只淘汰 stream） */
  async updateConfig(patch: unknown): Promise<AudioCacheConfig> {
    await this.init();
    const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
    if (p['maxBytes'] !== undefined) this.config = resolveAudioCacheConfig({ maxBytes: p['maxBytes'] });
    await this.saveConfig();
    await this.evict();
    return this.config;
  }

  /** 进程退出前把索引落盘（测试/优雅关闭用） */
  async close(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistDirty = true;
    await this.flush();
  }
}

export function createAudioCache(opts: AudioCacheOptions): AudioCache {
  return new AudioCache(opts);
}
