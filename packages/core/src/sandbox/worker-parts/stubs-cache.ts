/**
 * R77（D-13 第二档 S1.3）：`cache` 桩的**工厂版**（真 TS）。
 *
 * ## 为什么全部走 RPC
 * 曾经是 worker 内的一个 Map，注释写「put 后同脚本内 get 可见」—— 那是**假的跨阶段保证**：
 * 详情 `init` 里 `cache.put` 的键，到目录阶段（另一次 eval、可能另一个 worker 甚至 L1）就读不到。
 * 语料实测跨阶段依赖 cache 是常态：🎨快看漫画（`init.put` → `toc.get`）、
 * 📂小说阅读（`init.putMemory` → `toc.chapterUrl` 的 `{{cache.getFromMemory(...)}}`）。
 * 现在 `put`/`get`/`delete` 一律回宿主，两层（`__srcCache` 持久 / `__memCache` 进程内）与 L1 完全共用。
 *
 * ## 一个必须知道的边界
 * 回传走 SAB（4MB）：`cacheGet` 拿到超大字符串会降级为**可见的** `rpc result exceeds SAB` 错误 ——
 * 这是刻意让它可见，不要吞掉。
 *
 * ## 与宿主 L1 的关系
 * `selector/js.ts` 的 `makeCacheStub` 是同一批入口的宿主版，两边必须**零漂移**。改这里先看 L1。
 */
import type { CacheStub, CacheStubDeps } from './worker-types';

/** 由模板提供（函数声明提升 ⇒ 装配行写在哪里都能调用） */
function createWorkerCacheStub(deps: CacheStubDeps): CacheStub {
  const rpc = deps.rpc;
  const cacheNum = deps.cacheNum;
  const impl: Record<string, unknown> = {
    put: (k: unknown, v: unknown, saveTime: unknown) => {
      rpc('cachePut', { k: String(k), v: v == null ? '' : String(v), saveTime: Number(saveTime || 0) });
      return v;
    },
    putMemory: (k: unknown, v: unknown) => {
      rpc('memCachePut', { k: String(k), v: v == null ? '' : String(v) });
      return v;
    },
    get: (k: unknown, onlyDisk: unknown) => rpc('cacheGet', { k: String(k), onlyDisk: !!onlyDisk }),
    getMemory: (k: unknown) => rpc('memCacheGet', { k: String(k) }),
    getFromMemory: (k: unknown) => rpc('memCacheGet', { k: String(k) }),
    delete: (k: unknown) => {
      rpc('cacheRemove', { k: String(k) });
      return true;
    },
    deleteMemory: (k: unknown) => {
      rpc('memCacheRemove', { k: String(k) });
      return true;
    },
    putFile: (k: unknown, v: unknown, saveTime: unknown) => {
      rpc('cacheFilePut', { k: String(k), v: v == null ? '' : String(v), saveTime: Number(saveTime || 0) });
      return v;
    },
    getFile: (k: unknown) => rpc('cacheFileGet', { k: String(k) }),
    getInt: (k: unknown) => cacheNum(rpc('cacheGet', { k: String(k) }), true),
    getLong: (k: unknown) => cacheNum(rpc('cacheGet', { k: String(k) }), true),
    getDouble: (k: unknown) => cacheNum(rpc('cacheGet', { k: String(k) }), false),
    getFloat: (k: unknown) => cacheNum(rpc('cacheGet', { k: String(k) }), false),
  };
  return new Proxy(impl, {
    get: (t, p) => (p in t ? (t as Record<string, unknown>)[String(p)] : () => ''),
  }) as unknown as CacheStub;
}

/** 本文件里没有调用点（由模板的装配行调用）⇒ 纯类型声明，**不发射任何代码** */
declare const __yueduWorkerPartsSurfaceCache: readonly [typeof createWorkerCacheStub];
