/**
 * 章节正文**离线缓存**（IndexedDB）。
 *
 * ## 为什么是 IndexedDB 而不是 localStorage
 * 缓存的对象是「一整本书的正文」。localStorage 只有 ~5MB 且是**同步** API（写入会卡主线程），
 * 一本 2000 章的书轻松超过它；IndexedDB 有大得多的配额、全异步，不会阻塞渲染。
 *
 * ## 语义
 *  · **写**：只在用户显式点「离线缓存」时批量写入（见 `cacheRange`）—— 不在阅读时偷偷写，
 *    否则用户读一遍就把整本抓下来了（对源站不礼貌，也占用户磁盘）。
 *  · **读**：`openChapter` 每次都先查缓存，命中则直接用（离线/断网也能读已缓存的章节）；
 *    **「↻ 刷新正文」会绕过缓存**（用户点刷新就是想要最新的）。
 *  · 键 = `sourceId|章节 payload 的稳定串`。payload 是源给的章节标识（含 chapterUrl/nid/sort 等），
 *    换章/换书天然不冲突；不用数组下标（那会在目录更新后串位）。
 */
const DB_NAME = 'yuedu-offline';
const DB_VERSION = 1;
const STORE = 'chapters';

export interface CachedChapter {
  title?: string;
  paragraphs: string[];
  subContent?: string;
  imageStyle?: string;
  imageDecode?: boolean;
  media?: { url: string; format?: string; alternatives?: string[]; headers?: Record<string, string> };
  /** 写入时间（毫秒），供「缓存时间」展示与将来做过期策略 */
  at: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 章节 payload → 缓存键（payload 是源给的标识，稳定且唯一） */
export function chapterKey(sourceId: string, payload: unknown): string {
  let body: string;
  try {
    body = JSON.stringify(payload ?? {});
  } catch {
    body = String(payload);
  }
  return `${sourceId}|${body}`;
}

export async function getCachedChapter(sourceId: string, payload: unknown): Promise<CachedChapter | null> {
  try {
    const db = await openDb();
    return await new Promise<CachedChapter | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(chapterKey(sourceId, payload));
      req.onsuccess = () => resolve((req.result as CachedChapter | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null; // 隐私模式/配额异常时静默降级为「无缓存」，不影响在线阅读
  }
}

export async function putCachedChapter(sourceId: string, payload: unknown, data: Omit<CachedChapter, 'at'>): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ ...data, at: Date.now() }, chapterKey(sourceId, payload));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* 配额/隐私模式：忽略（离线缓存是尽力而为） */
  }
}

/** 已缓存章节数（按 sourceId 前缀统计） */
export async function countCached(sourceId: string): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).openKeyCursor();
      const prefix = `${sourceId}|`;
      let n = 0;
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) { resolve(n); return; }
        if (String(cur.key).startsWith(prefix)) n += 1;
        cur.continue();
      };
      req.onerror = () => resolve(n);
    });
  } catch {
    return 0;
  }
}

/** 清空某本书的缓存 */
export async function clearCached(sourceId: string): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.openKeyCursor();
      const prefix = `${sourceId}|`;
      let n = 0;
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        if (String(cur.key).startsWith(prefix)) { store.delete(cur.key); n += 1; }
        cur.continue();
      };
      tx.oncomplete = () => resolve(n);
      tx.onerror = () => resolve(n);
    });
  } catch {
    return 0;
  }
}
