/**
 * 「用户态源」落盘覆盖层 —— 解决「从 Web 界面导入的源，重启服务后就没了」。
 *
 * 背景（两套源、两种命运）：
 *  · **文件源**：`data/sources/book-482/*.json`、`apps/server/sources/cms/*.json`
 *    由 `hub.loadDir` 以**文件名**为 id 载入；改动用 `persistRaw` 写回同名文件。
 *  · **用户源**：界面粘贴 / 文件上传 / URL 导入 / 新建的源，id 常是 URL，**盘上没有文件**
 *    → 只活在内存里，重启即消失；同理「删掉一个文件源」重启后又会回来。
 *
 * 本模块把「用户源」与「删除墓碑」一起写进 `data/imported-sources.json`：
 * ```json
 * { "version": 1, "sources": [ {id,kind,name,raw,state,addedAt} ], "removed": ["id"] }
 * ```
 * 为什么用**墓碑**而不是直接删文件：删文件不可逆。墓碑只记 id，重启时跳过该 id，
 * 用户随时可以「恢复已删除」一键还原（清空墓碑 + 重新 loadDir）。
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

interface OverlayFile {
  version: number;
  sources: OverlayEntry[];
  removed: string[];
  /** 文件源的开关状态（raw 里没有 enabled 字段时，用户改的开关也要活过重启） */
  states?: Record<string, SourceState>;
  /** 分块元数据：sources 拆到 `imported-sources-<i>.json` 时主文件只留这个 */
  chunked?: { count: number; size: number };
}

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
  private removed = new Set<string>();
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

  private read(): void {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8')) as Partial<OverlayFile>;
        for (const e of Array.isArray(raw?.sources) ? raw.sources : []) this.ingestEntry(e);
        for (const id of Array.isArray(raw?.removed) ? raw.removed : []) {
          if (typeof id === 'string' && id) this.removed.add(safeSourceId(id));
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
   * 启动时应用：先落墓碑（删掉的文件源不再回来），再恢复用户源。
   * ⚠️ 必须在 loadDir 之后调用 —— 那时 hub 里才有文件源，才能判断 id 冲突。
   */
  apply(): { restored: number; tombstoned: number; failed: number; restated: number } {
    let tombstoned = 0;
    for (const id of this.removed) if (this.hub.removeSource(id)) tombstoned++;

    let restored = 0;
    let failed = 0;
    for (const e of this.entries.values()) {
      if (this.removed.has(e.id)) continue;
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
    this.removed.delete(id); // 重新导入 = 取消墓碑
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

  /** 删除：用户源直接移出覆盖层；文件源加墓碑（文件不删，可一键恢复） */
  forget(id: string): void {
    this.entries.delete(id);
    this.states.delete(id);
    if (this.isFileBacked(id)) this.removed.add(id);
    else this.removed.delete(id);
  }

  /** 清空墓碑（「恢复已删除」）——清完由调用方重新 loadDir 把文件源拉回来 */
  clearRemoved(): number {
    const n = this.removed.size;
    this.removed.clear();
    return n;
  }

  /**
   * `#269` **按选择恢复**：只从墓碑里移除指定 id（清完由调用方 loadDir 把它们拉回来），
   * 其余墓碑保留 ⇒ 未被勾选的已删除源仍是「可恢复」状态。
   * @returns 实际移除的墓碑数（不存在的 id 忽略）
   */
  restoreSome(ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (typeof id === 'string' && id && this.removed.delete(id)) n++;
    }
    return n;
  }

  removedIds(): string[] {
    return [...this.removed];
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
    // 墓碑只保留「确实不在 hub 里」的（重新导入过的自动失效）
    const removed = [...this.removed].filter((id) => !this.hub.sources.has(id));
    this.removed = new Set(removed);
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
        };
        await writeWithBakAsync(this.file, JSON.stringify(payload, null, 1));
      } else {
        // 单文件态：清掉历史分块（库缩回阈值内）
        this.removeChunksFrom(1);
        const payload: OverlayFile = { version: 1, sources: alive, removed, states };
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
      const removed = [...this.removed].filter((id) => !this.hub.sources.has(id));
      const states: Record<string, SourceState> = {};
      for (const [id, st] of this.states) {
        if (!this.hub.sources.has(id) || !this.isFileBacked(id)) continue;
        if (st.enabled && st.searchEnabled && st.exploreEnabled) continue;
        states[id] = st;
      }
      const payload: OverlayFile = { version: 1, sources: alive, removed, states };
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
