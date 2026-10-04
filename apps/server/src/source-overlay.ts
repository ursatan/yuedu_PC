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
}

/** 覆盖层文件体积上限：超过就截断（避免坏数据把服务卡死） */
const MAX_ENTRIES = 5000;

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

  private read(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8')) as Partial<OverlayFile>;
      // ⚠️ 历史迁移：早期导入直接拿 URL 当 id（含 `/`、`:`），
      //    导致该源所有 `/api/sources/:id/...` 操作 404。这里一次性规整成路由安全串。
      for (const e of Array.isArray(raw?.sources) ? raw.sources : []) {
        if (e && typeof e.id === 'string' && e.id) {
          const id = safeSourceId(e.id);
          this.entries.set(id, {
            id,
            kind: String(e.kind ?? 'legado'),
            name: typeof e.name === 'string' ? e.name : undefined,
            raw: e.raw,
            state: e.state as SourceState | undefined,
            addedAt: Number(e.addedAt ?? Date.now()),
          });
        }
      }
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

  /** 落盘：只保留「仍在 hub 里 且 没有文件」的条目 */
  persist(): void {
    const alive: OverlayEntry[] = [];
    for (const [id, e] of this.entries) {
      const s = this.hub.sources.get(id);
      if (!s) continue;
      if (this.isFileBacked(id)) continue;
      alive.push({ ...e, kind: s.kind, name: s.name, raw: s.raw, state: s.state });
      if (alive.length >= MAX_ENTRIES) break;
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
    const payload: OverlayFile = { version: 1, sources: alive, removed, states };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(payload, null, 1));
    } catch (e) {
      console.error('[yuedu] 用户源落盘失败：', e instanceof Error ? e.message : e);
    }
  }
}
