/**
 * 「用户态源」落盘覆盖层 —— 解决「从 Web 界面导入的源，重启服务后就没了」。
 *
 * 背景（两套源、两种命运）：
 *  · **文件源**：`data/sources/book-482/*.json`、`apps/server/sources/cms/*.json`
 *    由 `hub.loadDir` 以**文件名**为 id 载入；改动用 `persistRaw` 写回同名文件。
 *  · **用户源**：界面粘贴 / 文件上传 / URL 导入 / 新建的源，id 常是 URL，**盘上没有文件**
 *    → 只活在内存里，重启即消失；同理「删掉一个文件源」重启后又会回来。
 *
 * 本模块把「用户源」「回收站」「删除墓碑」一起写进 `data/imported-sources.json`：
 * ```json
 * { "version": 1, "sources": [ {id,kind,name,raw,state,addedAt} ],
 *   "trash": [ {id,name,kind,deletedAt,fileBacked,raw?,state?,addedAt?} ],
 *   "purged": ["id"], "removed": ["id"] }
 * ```
 * 为什么用**墓碑**而不是直接删文件：删文件不可逆。墓碑只记 id，重启时跳过该 id，
 * 用户随时可以「恢复已删除」一键还原（清空墓碑 + 重新 loadDir）。
 *
 * ## `#645` 回收站（用户实测：「删掉的源没进回收站，恢复入口也没了」）
 * 旧实现里 `forget()` 对**用户源**是 `entries.delete(id)` —— 条目（含整份 `raw`）直接消失，
 * 磁盘上又没有文件 ⇒ **删掉就真的没了**，且 `removed` 仍是空集 ⇒ 前端
 * `v-if="st.removedIds.length"` 把整个恢复入口藏起来。
 *
 * 现在两种源**都进回收站** `trash`：
 *  · 用户源：连同 `raw` 一起存 ⇒ 恢复 = 用 `raw` 重新 `importSource`（**不是**只清墓碑）。
 *  · 文件源：只记 id/name（文件仍在磁盘）⇒ 恢复 = 出栈 + 重扫目录拉回来。
 * 「永久删除」才把条目从 `trash` 移入 `purged`（用户源的 raw 就此丢弃；文件源的**文件不删**，
 * 只是不再被扫描加载 —— 删用户磁盘文件不在本模块职责内）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { EngineHub } from '@yuedu/facade';
import { safeSourceId } from '@yuedu/facade';
import type { SourceState } from '@yuedu/core';

/**
 * `#478`（2026-10-16）**异步串行落盘**。
 *
 * 背景（用户报「卡顿太多」+ `/api/diag` blocks 实测）：旧 `persist()` **全同步** ——
 * `JSON.stringify(null,1)` 出 ~6.8MB + `copyFileSync`(.bak) + `writeFileSync`，
 * **单次实测主线程阻塞 3302ms**（`data-persist` maxMs=3302）；「源能力治理」这类
 * 每源一次 state POST 的批量写会把它乘上几百次 ⇒ 服务卡死分钟级。
 *
 * 新语义：
 *  · **内存态即时更新**（`remember`/`forget`/`setSourceState` 本来就同步改 hub），persist 只负责持久化；
 *  · `persist()` 同步做**快照收集 + stringify**（6.8MB 约 100~300ms，可接受），**写盘放后台**；
 *  · 写盘期间再进来 persist ⇒ 只标 `dirtyAgain`，写完这轮后**串行补一轮**（不丢最后一次改动）；
 *  · 写盘 = 写 `.tmp` + `rename` **原子提交** —— 崩溃时文件要么旧要么新，**不会写坏一半**
 *    （旧同步版崩在 writeFileSync 中间才是真损坏风险；.bak 依旧保留兜底）。
 *
 * ⚠️ `recordBlock('data-persist')` **随之移除**：block-stats 只统计「主线程同步阻塞」，
 * 异步写盘不再阻塞 ⇒ 继续记会误导 diag 判读（本文件顶部的注释就是当年埋它的理由，一并作废）。
 */

/** 异步写 + 写前备份 + 原子提交（旧文件 ⇒ .bak；新内容先落 .tmp 再 rename） */
async function writeWithBakAsync(file: string, data: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.promises.copyFile(file, file + '.bak');
  } catch {
    /* 没有旧文件（首次写）不阻断 */
  }
  const tmp = file + '.tmp';
  await fs.promises.writeFile(tmp, data);
  await fs.promises.rename(tmp, file);
}

interface OverlayEntry {
  id: string;
  kind: string;
  name?: string;
  raw: unknown;
  state?: SourceState;
  addedAt: number;
}

/**
 * `#645` 回收站条目。
 *
 * `fileBacked` 决定「怎么恢复」：
 *  · `true`  → 源文件还在磁盘上，恢复 = 出栈 + `loadDir` 重扫（不需要 `raw`）；
 *  · `false` → 用户源，盘上没有任何副本 ⇒ **必须**带 `raw`，否则这条就再也回不来了。
 */
interface TrashEntry {
  id: string;
  name?: string;
  kind?: string;
  deletedAt: number;
  fileBacked: boolean;
  /** 仅用户源：整份源配置（恢复时原样 `importSource`） */
  raw?: unknown;
  /** 仅用户源：删除前的三个开关 */
  state?: SourceState;
  /** 仅用户源：原 `addedAt`（恢复后排序不变） */
  addedAt?: number;
}

interface OverlayFile {
  version: number;
  sources: OverlayEntry[];
  removed: string[];
  /** 文件源的开关状态（raw 里没有 enabled 字段时，用户改的开关也要活过重启） */
  states?: Record<string, SourceState>;
  /** `#645` 回收站（可恢复） */
  trash?: TrashEntry[];
  /** `#645` 已永久删除的 id（用户源 raw 已丢弃 / 文件源不再加载） */
  purged?: string[];
  /** 分块元数据：sources 拆到 `imported-sources-<i>.json` 时主文件只留这个 */
  chunked?: { count: number; size: number };
}

/**
 * `#645` 回收站容量上限。用户源条目带整份 `raw`（单源 10~50KB），
 * 不设上限会把 6.9MB 的覆盖层文件越写越大（且每次落盘都要复制 `.bak`）。
 * 触顶按 `deletedAt` **淘汰最旧**并打 warn —— 不静默。
 */
const MAX_TRASH = 200;

/**
 * 覆盖层条目硬上限（防失控；分块后正常到不了这里）
 * ⚠️ 触顶是**截断 + console 警告**，不是报错 —— 只防坏数据写爆盘，不拦正常大库。
 */
const MAX_ENTRIES = 20000;

/**
 * 单块条目上限：**超过 1000 条自动分块**（D9 方案 A 附加要求，2026-10-06 用户拍板）。
 * 分块文件 = `imported-sources-<i>.json`（i 从 1 起），主文件只留 `chunked:{count,size}` 元数据
 * + 墓碑/开关。为什么不分目录一源一文件：分块文件仍是自包含快照，拷贝/备份/迁移 = 拷几个文件，
 * 且避免几千个小文件拖垮目录扫描（文件源一源一文件是「工作集」形态，见 D9 拍板记录）。
 */
const CHUNK_SIZE = 1000;

/**
 * 写前备份（D9 附加要求）：写盘前把旧内容留成 `<file>.bak`。
 * ⚠️ `#478` 起同步版 `writeWithBak` 废弃（copyFileSync + writeFileSync 是 3.3s 主线程阻塞的组成），
 * 统一走 `writeWithBakAsync`（写 .tmp + rename 原子提交）。
 */

export class SourceOverlay {
  private entries = new Map<string, OverlayEntry>();
  /** `#645` 回收站（可恢复）。文件源的 `removed` 在落盘时由它派生（旧版读 `removed` 仍能压住） */
  private trash = new Map<string, TrashEntry>();
  /** `#645` 已永久删除（不再出现在回收站，且启动时仍要压住文件源） */
  private purged = new Set<string>();
  /** 文件源的 state 覆盖（key = 源 id） */
  private states = new Map<string, SourceState>();

  constructor(
    private readonly file: string,
    private readonly hub: EngineHub,
    /** 该 id 是否已有磁盘文件（文件源以文件为准，不重复进覆盖层） */
    private readonly isFileBacked: (id: string) => boolean,
  ) {
    this.read();
  }

  /** 分块文件路径（主文件同目录，`imported-sources-<i>.json`，i 从 1 起） */
  private chunkFile(i: number): string {
    return path.join(path.dirname(this.file), `imported-sources-${i}.json`);
  }

  /** 条目规整入库（历史迁移：早期直接拿 URL 当 id，含 `/` `:` 导致路由 404 ⇒ 统一 safeSourceId） */
  private ingestEntry(e: unknown): void {
    if (!e || typeof e !== 'object') return;
    const rec = e as { id?: unknown; kind?: unknown; name?: unknown; raw?: unknown; state?: unknown; addedAt?: unknown };
    if (typeof rec.id !== 'string' || !rec.id) return;
    const id = safeSourceId(rec.id);
    this.entries.set(id, {
      id,
      kind: String(rec.kind ?? 'legado'),
      name: typeof rec.name === 'string' ? rec.name : undefined,
      raw: rec.raw,
      state: rec.state as SourceState | undefined,
      addedAt: Number(rec.addedAt ?? Date.now()),
    });
  }

  /** `#645` 回收站条目入库（坏数据跳过，不阻断整个文件） */
  private ingestTrash(t: unknown): void {
    if (!t || typeof t !== 'object') return;
    const rec = t as {
      id?: unknown; name?: unknown; kind?: unknown; deletedAt?: unknown;
      fileBacked?: unknown; raw?: unknown; state?: unknown; addedAt?: unknown;
    };
    if (typeof rec.id !== 'string' || !rec.id) return;
    const id = safeSourceId(rec.id);
    const fileBacked = rec.fileBacked === true;
    const raw = fileBacked ? undefined : rec.raw;
    this.trash.set(id, {
      id,
      name: typeof rec.name === 'string' ? rec.name : undefined,
      kind: typeof rec.kind === 'string' ? rec.kind : undefined,
      deletedAt: Number(rec.deletedAt ?? 0),
      fileBacked,
      ...(raw !== undefined ? { raw } : {}),
      ...(fileBacked ? {} : { state: rec.state as SourceState | undefined, addedAt: Number(rec.addedAt ?? 0) }),
    });
  }

  private read(): void {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8')) as Partial<OverlayFile>;
        for (const e of Array.isArray(raw?.sources) ? raw.sources : []) this.ingestEntry(e);
        for (const t of Array.isArray(raw?.trash) ? raw.trash : []) this.ingestTrash(t);
        for (const id of Array.isArray(raw?.purged) ? raw.purged : []) {
          if (typeof id === 'string' && id) this.purged.add(safeSourceId(id));
        }
        /**
         * 旧版兼容：历史文件里只有 `removed`（裸 id 墓碑，且只可能是文件源 —— 旧版用户源
         * 删除即丢）。迁移成回收站条目（`fileBacked: true`），用户在界面上还能看到它们。
         */
        for (const id of Array.isArray(raw?.removed) ? raw.removed : []) {
          if (typeof id !== 'string' || !id) continue;
          const nid = safeSourceId(id);
          if (this.purged.has(nid)) continue;
          if (this.trash.has(nid)) continue;
          this.trash.set(nid, { id: nid, deletedAt: 0, fileBacked: true });
        }
        for (const [id, st] of Object.entries(raw?.states ?? {})) {
          if (id && st && typeof st === 'object') {
            this.states.set(safeSourceId(id), {
              enabled: st.enabled !== false,
              searchEnabled: st.searchEnabled !== false,
              exploreEnabled: st.exploreEnabled !== false,
            });
          }
        }
      }
      // 分块合并：不依赖主文件的 chunked 元数据，直接按序扫块 —— 主文件是提交点（先写块后写主），
      // 崩溃后块可能比声明多，多读无害（Map 按 id 去重）；缺块 / 块损坏即停，避免越读越乱。
      for (let i = 1; ; i++) {
        const cf = this.chunkFile(i);
        if (!fs.existsSync(cf)) break;
        try {
          const c = JSON.parse(fs.readFileSync(cf, 'utf-8')) as Partial<OverlayFile>;
          for (const e of Array.isArray(c?.sources) ? c.sources : []) this.ingestEntry(e);
        } catch (e) {
          console.error('[yuedu] 用户源分块文件损坏，已跳过后续块：', cf, e instanceof Error ? e.message : e);
          break;
        }
      }
    } catch (e) {
      console.error('[yuedu] 用户源覆盖层文件损坏，已忽略：', e instanceof Error ? e.message : e);
    }
  }

  /**
   * 启动时应用：先压住「已删除」（回收站里的文件源 + 已永久删除的），再恢复用户源。
   * ⚠️ 必须在 loadDir 之后调用 —— 那时 hub 里才有文件源，才能判断 id 冲突。
   */
  apply(): { restored: number; tombstoned: number; failed: number; restated: number } {
    let tombstoned = 0;
    // `#645`：回收站里的文件源 + 永久删除的，启动时都要压住（不进 hub）
    for (const t of this.trash.values()) {
      if (t.fileBacked && this.hub.removeSource(t.id)) tombstoned++;
    }
    for (const id of this.purged) {
      if (this.hub.removeSource(id)) tombstoned++;
    }

    let restored = 0;
    let failed = 0;
    for (const e of this.entries.values()) {
      if (this.trash.has(e.id) || this.purged.has(e.id)) continue;
      if (this.hub.sources.has(e.id)) continue; // 文件源优先（或已恢复）
      if (this.isFileBacked(e.id)) continue; // 有文件却不在内存 = 加载失败，不拿旧快照覆盖判断
      try {
        this.hub.importSource(e.raw, { id: e.id, preferred: e.kind, ...(e.state ? { state: e.state } : {}) });
        restored++;
      } catch {
        failed++;
      }
    }
    // 文件源的开关恢复（raw 里通常没有 enabled，用户的开关必须另行记）
    let restated = 0;
    for (const [id, st] of this.states) {
      if (this.hub.setSourceState(id, st)) restated++;
    }

    if (restored || tombstoned || failed || restated) this.persist();
    return { restored, tombstoned, failed, restated };
  }

  /** 记录/更新一个源：用户源存整份 raw，文件源只存开关状态 */
  remember(id: string): void {
    const s = this.hub.sources.get(id);
    if (!s) return;
    // 重新导入 = 出回收站 / 取消永久删除
    this.trash.delete(id);
    this.purged.delete(id);
    if (this.isFileBacked(id)) {
      this.states.set(id, s.state); // 文件源：raw 已写回文件，这里只补开关
      return;
    }
    this.entries.set(id, {
      id,
      kind: s.kind,
      name: s.name,
      raw: s.raw,
      state: s.state,
      addedAt: s.addedAt,
    });
  }

  /**
   * `#645` **删除 → 进回收站**（两种源都进）。
   *
   * ⚠️ 调用方（`DELETE /api/sources/:id`）是**先 `hub.removeSource` 再调这里**的 ⇒
   * 此时 hub 里已经没有这个源了。用户源靠覆盖层 `entries` 里的快照、文件源靠调用方
   * 在删除**前**传进来的 `snap` 拿到 name/raw —— 拿不到时**只记 id**（恢复入口仍在，
   * 但用户源没有 raw 就真的恢复不了，所以 index.ts 必须传 snap）。
   */
  forget(
    id: string,
    snap?: { kind?: string; name?: string; raw?: unknown; state?: SourceState; addedAt?: number },
  ): void {
    const e = this.entries.get(id);
    const fileBacked = this.isFileBacked(id);
    const raw = fileBacked ? undefined : (e?.raw ?? snap?.raw);
    const rec: TrashEntry = {
      id,
      name: e?.name ?? snap?.name,
      kind: e?.kind ?? snap?.kind,
      deletedAt: Date.now(),
      fileBacked,
      ...(raw !== undefined ? { raw } : {}),
      ...(fileBacked ? {} : { state: e?.state ?? snap?.state, addedAt: e?.addedAt ?? snap?.addedAt }),
    };
    this.entries.delete(id);
    this.states.delete(id);
    this.purged.delete(id); // 从永久删除名单里回来 = 重新可恢复
    this.trash.set(id, rec);
  }

  /**
   * `#645` **永久删除**：从回收站丢弃。用户源的 `raw` 就此消失（不可恢复）；
   * 文件源**文件不删**，只是进 `purged` 名单 —— 启动时照旧压住、不再出现在回收站。
   * @returns 实际永久删除的条数（不在回收站的 id 忽略）
   */
  purgeSome(ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue;
      const t = this.trash.get(id);
      if (!t) continue;
      this.trash.delete(id);
      if (t.fileBacked) this.purged.add(id);
      n++;
    }
    return n;
  }

  /** `#269` 清空墓碑（恢复全部）——清完由调用方重新 loadDir 把文件源拉回来 */
  clearRemoved(): number {
    return this.restoreSome([...this.trash.keys()]);
  }

  /**
   * `#269` **按选择恢复**（`#645` 起覆盖两种源）：
   *  · 文件源：出栈 ⇒ 调用方 `loadDir` 把文件拉回来；
   *  · 用户源：出栈 + **用 trash 里的 raw 重新 `importSource`** + `remember` 回覆盖层
   *    （不 remember 的话重启就又没了 —— 这是 `#269` 老实现里不存在的新路径）。
   * @returns 实际恢复的条数（不在回收站的 id 忽略）
   */
  restoreSome(ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue;
      const t = this.trash.get(id);
      if (!t) continue;
      if (!t.fileBacked && !t.raw) continue; // 用户源没有 raw ⇒ 恢复不了，留在回收站里（至少入口还在）
      this.trash.delete(id);
      this.purged.delete(id);
      n++;
      if (t.fileBacked) continue; // 文件源：交给调用方 loadDir
      try {
        this.hub.importSource(t.raw, {
          id: t.id,
          preferred: t.kind,
          ...(t.state ? { state: t.state } : {}),
          ...(t.name ? { name: t.name } : {}),
        });
        this.remember(t.id);
      } catch (e) {
        // 恢复失败（raw 编译不过等）：放回回收站，别让用户白白丢了
        this.trash.set(id, t);
        n--;
        console.error('[yuedu] 回收站恢复失败：', t.name ?? t.id, e instanceof Error ? e.message : e);
      }
    }
    return n;
  }

  /** 兼容旧读法：回收站 + 永久删除的全部 id */
  removedIds(): string[] {
    return [...new Set([...this.trash.keys(), ...this.purged])];
  }

  /** `#645` 回收站清单（给界面的回收站对话框：有名字、有删除时间、知道是哪种源） */
  trashList(): Array<{ id: string; name?: string; kind?: string; deletedAt: number; fileBacked: boolean; hasRaw: boolean }> {
    return [...this.trash.values()]
      .sort((a, b) => b.deletedAt - a.deletedAt)
      .map((t) => ({
        id: t.id,
        name: t.name,
        kind: t.kind,
        deletedAt: t.deletedAt,
        fileBacked: t.fileBacked,
        hasRaw: t.raw !== undefined,
      }));
  }

  /** 删除第 `from` 块及之后的分块文件（缩容 / 回退单文件时清旧块） */
  private removeChunksFrom(from: number): void {
    for (let i = from; ; i++) {
      const cf = this.chunkFile(i);
      if (!fs.existsSync(cf)) break;
      try {
        fs.rmSync(cf, { force: true });
      } catch {
        break; // 删不掉就留到下次（读取端按 id 去重，多余旧块无害）
      }
    }
  }

  /**
   * 落盘（异步串行，见文件头 `#478`）：只保留「仍在 hub 里 且 没有文件」的条目；**超 1000 条自动分块**（D9）。
   * ⚠️ 收集 + stringify 仍同步（要保证快照一致性），但**写盘在后台** —— 调用方（每源一次的
   * state POST / PUT 源编辑）不再承受 3s 级主线程阻塞。
   */
  persist(): void {
    if (this.persisting) {
      this.dirtyAgain = true;
      return;
    }
    const alive: OverlayEntry[] = [];
    for (const [id, e] of this.entries) {
      const s = this.hub.sources.get(id);
      if (!s) continue;
      if (this.isFileBacked(id)) continue;
      alive.push({ ...e, kind: s.kind, name: s.name, raw: s.raw, state: s.state });
      if (alive.length >= MAX_ENTRIES) {
        console.warn(`[yuedu] 用户源覆盖层条目触顶 ${MAX_ENTRIES}，超出部分未持久化（不影响运行）`);
        break;
      }
    }
    /**
     * `#645` 回收站与墓碑的落盘形态：
     *  · 回收站条目「源已回到 hub」（重新导入 / 恢复成功）⇒ 出栈（不需要再展示了）；
     *  · 触顶按 `deletedAt` 淘汰最旧（见 `MAX_TRASH` 注释）；
     *  · `removed`（旧版字段）= purged ∪ trash 里 fileBacked 的 id，且**过滤掉已回到 hub 的** ——
     *    旧版程序读到它仍然能正确压住这些文件源。
     */
    const trashArr: TrashEntry[] = [];
    for (const t of this.trash.values()) {
      if (this.hub.sources.has(t.id)) {
        this.trash.delete(t.id);
        continue;
      }
      trashArr.push(t);
    }
    if (trashArr.length > MAX_TRASH) {
      trashArr.sort((a, b) => b.deletedAt - a.deletedAt);
      const drop = trashArr.splice(MAX_TRASH);
      this.trash = new Map(trashArr.map((t) => [t.id, t]));
      console.warn(`[yuedu] 源回收站触顶 ${MAX_TRASH}，已淘汰最旧 ${drop.length} 条：`,
        drop.map((t) => t.name ?? t.id).join('、'));
    } else {
      this.trash = new Map(trashArr.map((t) => [t.id, t]));
    }
    const removed = [...new Set([...trashArr.filter((t) => t.fileBacked).map((t) => t.id), ...this.purged])]
      .filter((id) => !this.hub.sources.has(id));
    const states: Record<string, SourceState> = {};
    for (const [id, st] of this.states) {
      if (!this.hub.sources.has(id)) continue;
      if (!this.isFileBacked(id)) continue;
      // 全默认（三项都开）不写：避免「点过一下开关」的源在文件里留一堆无意义条目
      if (st.enabled && st.searchEnabled && st.exploreEnabled) continue;
      states[id] = st;
    }
    this.states = new Map(Object.entries(states));
    this.persisting = true;
    const t0 = Date.now();
    const write = async (): Promise<void> => {
      if (alive.length > CHUNK_SIZE) {
        // 分块写：**先写块、最后写主文件**（主文件是提交点 —— 崩在中间最多多一个新块，读取端按 id 去重兜住）
        const n = Math.ceil(alive.length / CHUNK_SIZE);
        for (let i = 0; i < n; i++) {
          const part: OverlayFile = {
            version: 1,
            sources: alive.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
            removed: [],
            states: {},
          };
          await writeWithBakAsync(this.chunkFile(i + 1), JSON.stringify(part, null, 1));
        }
        this.removeChunksFrom(n + 1);
        const payload: OverlayFile = {
          version: 1,
          chunked: { count: n, size: CHUNK_SIZE },
          sources: [],
          removed,
          states,
          trash: trashArr,
          purged: [...this.purged],
        };
        await writeWithBakAsync(this.file, JSON.stringify(payload, null, 1));
      } else {
        // 单文件态：清掉历史分块（库缩回阈值内）
        this.removeChunksFrom(1);
        const payload: OverlayFile = { version: 1, sources: alive, removed, states, trash: trashArr, purged: [...this.purged] };
        await writeWithBakAsync(this.file, JSON.stringify(payload, null, 1));
      }
    };
    void write()
      .catch((e: unknown) => {
        console.error('[yuedu] 用户源落盘失败：', e instanceof Error ? e.message : e);
      })
      .finally(() => {
        this.persisting = false;
        // 落盘期间又有源改动 ⇒ 补一轮（串行，不并发写同一组文件）
        if (this.dirtyAgain) {
          this.dirtyAgain = false;
          this.persist();
        } else if (Date.now() - t0 > 1500) {
          console.log(`[yuedu] 用户源落盘完成（sources=${alive.length}，耗时 ${Date.now() - t0}ms，后台线程）`);
        }
      });
  }

  /** `#478` 落盘去重：写盘进行中又有 persist 进来 ⇒ 只标脏，写完补一轮 */
  private persisting = false;
  private dirtyAgain = false;

  /**
   * `#507` **退出路径的同步兜底**（用户实测：导入/编辑后重启服务，改动全丢）。
   *
   * ## 为什么必须有它（`#478` 的副作用）
   * `#478` 为治「单次 3.3s 主线程阻塞」把落盘改成**异步写**（`persist()` 立即返回、写盘在后台）。
   * 稳态下这是对的，但**进程退出时不等待**：用户在「保存后几百毫秒内重启」正好落在窗口里 ⇒
   * 快照还在内存/写到一半 ⇒ `imported-sources.json` 仍是旧内容 ⇒ 刷新页面源消失。
   *
   * `exit` 事件里**不能 await** ⇒ 这里全同步写（copyFileSync + writeFileSync + renameSync）。
   * 只在「还有未落盘改动」时才写（`persisting || dirtyAgain`），稳态退出零开销。
   * 分块态存疑时按单文件写（退出路径罕见、正确性优先；下次正常 persist 会重建分块）。
   */
  flushSync(): void {
    if (!this.persisting && !this.dirtyAgain) return;
    try {
      const alive: OverlayEntry[] = [];
      for (const [id, e] of this.entries) {
        const src = this.hub.sources.get(id);
        if (!src || this.isFileBacked(id)) continue;
        alive.push({ ...e, kind: src.kind, name: src.name, raw: src.raw, state: src.state });
      }
      const trashArr = [...this.trash.values()].filter((t) => !this.hub.sources.has(t.id));
      const removed = [...new Set([...trashArr.filter((t) => t.fileBacked).map((t) => t.id), ...this.purged])]
        .filter((id) => !this.hub.sources.has(id));
      const states: Record<string, SourceState> = {};
      for (const [id, st] of this.states) {
        if (!this.hub.sources.has(id) || !this.isFileBacked(id)) continue;
        if (st.enabled && st.searchEnabled && st.exploreEnabled) continue;
        states[id] = st;
      }
      const payload: OverlayFile = { version: 1, sources: alive, removed, states, trash: trashArr, purged: [...this.purged] };
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      try {
        fs.copyFileSync(this.file, this.file + '.bak');
      } catch {
        /* 首次写无旧文件 */
      }
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 1));
      fs.renameSync(tmp, this.file);
      this.dirtyAgain = false;
      console.log('[yuedu] 退出前同步落盘完成（sources=' + alive.length + '）');
    } catch (e) {
      console.error('[yuedu] 退出前同步落盘失败：', e instanceof Error ? e.message : e);
    }
  }

  /** 测试 / 优雅关闭用：等落盘队列清空（含 dirtyAgain 的补轮） */
  whenIdle(): Promise<void> {
    if (!this.persisting) return Promise.resolve();
    return new Promise((resolve) => {
      const check = (): void => {
        if (!this.persisting) resolve();
        else setTimeout(check, 20);
      };
      setTimeout(check, 20);
    });
  }
}
