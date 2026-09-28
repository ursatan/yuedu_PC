/**
 * 阶段 1.4「localStorage → 服务端」的**同步策略**（用户 2026-09-28 拍板，全仓统一按这一份）。
 *
 * ## 策略（三条，别各自发挥）
 * 1. **启动时读服务端**；服务端**非空 ⇒ 以服务端为准**（覆盖本地缓存）；
 * 2. 服务端**为空且本地有数据** ⇒ 做**一次性搬迁**（把本地推上去，本地保留）；
 * 3. **写入 = 本地缓存 + 推服务端**；推送失败（离线）⇒ 留 `pendingSync` 标记，下次启动**重传**（不丢数据）。
 *
 * ## 为什么是「本地缓存 + 服务端权威」而不是直接改成纯服务端
 * Web 端必须能在**服务端没起来时继续用**（`F:\yuedu_PC\start-server.bat` 关窗即停，用户日常就这么用）。
 * 纯服务端会把「服务端没起」变成「书架空了」——那是数据事故。localStorage 从这里起降级为**缓存**。
 *
 * ## 三条纪律（与铁律一致）
 * - **离线**（`UserDataError.offline`，status=0）⇒ 降级，**不抛**；其余错误⇒**照常抛**（不静默兜底）；
 * - 推送失败必须**留痕**（`console.warn`），静默 = 「迁移没生效」看起来像「数据本来就没有」；
 * - 写入失败时**本地已经写好了**（先写本地再推），所以最坏情况是「服务端落后」，不是「数据丢了」。
 *
 * ## 与 `user-data.ts` 的分工
 * 这一层只管**策略**；端点 URL/方法/信封剥离都在 `user-data.ts`（唯一一份）。
 */
import { UserDataError } from '../user-data';

/** 对齐结果来源（用于留痕与探针断言，别拿它做业务判断以外的事） */
export type SyncSource = 'server' | 'migrated' | 'resynced' | 'offline';

/** 一个实体的同步方案 */
export interface SyncPlan<T> {
  /** localStorage 缓存键 */
  localKey: string;
  /** 「上次没推上去」标记键 */
  pendingKey: string;
  /** 读服务端并映射成本地形态（服务端返回空数组表示「那边还没有数据」） */
  list(): Promise<T[]>;
  /** 写一条到服务端 */
  put(item: Record<string, unknown>): Promise<unknown>;
  /** 按主键删服务端一条（主键统一字符串化，与服务端 query 参数一致） */
  remove(id: string): Promise<unknown>;
  /** 本地对象 → 契约形态 */
  toRemote(x: T): Record<string, unknown>;
  /** 主键（字符串化） */
  idOf(x: T): string;
}

export interface PullResult<T> {
  /** `null` = 保持本地（离线）；否则用这份数据替换本地 */
  items: T[] | null;
  source: SyncSource;
}

export interface PushResult {
  ok: boolean;
  /** true = 服务端不可达，已标记 pendingSync（调用方只需留痕，不必重试） */
  offline: boolean;
}

export function isOffline(e: unknown): boolean {
  return e instanceof UserDataError && e.offline;
}

export function isPending(pendingKey: string): boolean {
  try {
    return localStorage.getItem(pendingKey) === '1';
  } catch {
    return false;
  }
}

export function markPending(pendingKey: string): void {
  try {
    localStorage.setItem(pendingKey, '1');
  } catch { /* 隐私模式等写不进去：不影响主流程 */ }
}

export function clearPending(pendingKey: string): void {
  try {
    localStorage.removeItem(pendingKey);
  } catch { /* 同上 */ }
}

/**
 * **全量对齐**：把本地这份推上去，并删掉服务端多出来的。
 *
 * 为什么是「全量」而不是「逐条增量」：
 *  - 数据量小（分组 ≤52 条），一次 GET + N 次 PUT 完全可接受；
 *  - 它**自带自愈**：不需要追踪「哪一条没推成功」，离线期间的增删改在下次启动时自然收敛；
 *  - 避免「增量推送 + 删除标记」那套没人维护的账本。
 */
export async function reconcile<T>(p: SyncPlan<T>, items: readonly T[]): Promise<PushResult> {
  let remote: T[];
  try {
    remote = await p.list();
    const localIds = new Set(items.map((x) => p.idOf(x)));
    for (const it of items) await p.put(p.toRemote(it));
    for (const r of remote) {
      const id = p.idOf(r);
      if (!localIds.has(id)) await p.remove(id);
    }
    clearPending(p.pendingKey);
    return { ok: true, offline: false };
  } catch (e) {
    if (isOffline(e)) {
      markPending(p.pendingKey);
      return { ok: false, offline: true };
    }
    throw e; // 非离线错误照常抛 —— 不静默兜底
  }
}

/**
 * 启动时对齐（策略 1/2 + pendingSync 重传）。
 *
 * 顺序很重要：**先判 pending**（上次没推成功的以本地为准），再判「服务端空 ⇒ 一次性搬迁」，
 * 最后才是「服务端为准」。否则离线期间的修改会被服务端的旧数据覆盖。
 */
export async function pull<T>(p: SyncPlan<T>, local: readonly T[]): Promise<PullResult<T>> {
  try {
    const remote = await p.list();

    if (isPending(p.pendingKey)) {
      // 上次推送失败 ⇒ 以本地为准重传（含删掉服务端多出来的）
      await reconcile(p, local);
      return { items: Array.from(local), source: 'resynced' };
    }
    if (remote.length === 0 && local.length > 0) {
      // 一次性搬迁（本地保留，作为缓存）
      for (const it of local) await p.put(p.toRemote(it));
      return { items: Array.from(local), source: 'migrated' };
    }
    return { items: remote, source: 'server' };
  } catch (e) {
    if (isOffline(e)) return { items: null, source: 'offline' };
    throw e;
  }
}

/** 读本地缓存（解析失败按空处理并留痕） */
export function readLocal<T>(localKey: string): T[] {
  try {
    const raw = localStorage.getItem(localKey);
    if (!raw) return [];
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch (e) {
    console.warn(`[sync] 本地缓存 ${localKey} 解析失败，按空处理：`, e);
    return [];
  }
}

/** 写本地缓存 */
export function writeLocal<T>(localKey: string, items: readonly T[]): void {
  try {
    localStorage.setItem(localKey, JSON.stringify(items));
  } catch (e) {
    // 配额满 / 隐私模式：必须留痕（否则「写不进」会表现成「改了没生效」）
    console.warn(`[sync] 本地缓存 ${localKey} 写入失败：`, e);
  }
}
