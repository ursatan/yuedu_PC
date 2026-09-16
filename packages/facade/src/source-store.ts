/**
 * 源仓库：facade 管理「已导入的源」的内存态。
 *
 * 每个源记录：原始配置 raw、编译后的 rule、检测出的 kind、以及用户可改的 state。
 * state 的读写统一走 resolveSourceState（缺省全 true）—— 这是任务 #11 要求的
 * 「每个源、每个引擎、每个类型都能启用/禁用」的统一落点。
 */
import type { SourceState } from '@yuedu/core';
import { resolveSourceState } from '@yuedu/core';

export interface HubSource {
  /** 稳定 ID（默认取 bookSourceUrl / apiUrl，缺失则 hash） */
  id: string;
  /** 引擎 kind：legado / applecms / ... */
  kind: string;
  /** 展示名 */
  name?: string;
  /** 原始配置（导入时存一份，便于回写 / 编辑） */
  raw: unknown;
  /** 编译后的规则（引擎私有类型） */
  rule: unknown;
  /** 归一后的开关状态，缺省全 true */
  state: Required<SourceState>;
  /** 导入时间 */
  addedAt: number;
}

export class SourceStore {
  private map = new Map<string, HubSource>();

  add(s: { id: string; kind: string; name?: string; raw: unknown; rule: unknown; state?: SourceState }): HubSource {
    const full: HubSource = {
      id: s.id,
      kind: s.kind,
      name: s.name,
      raw: s.raw,
      rule: s.rule,
      state: resolveSourceState(s.state),
      addedAt: Date.now(),
    };
    this.map.set(s.id, full);
    return full;
  }

  get(id: string): HubSource | undefined {
    return this.map.get(id);
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  list(filter?: { kind?: string; enabled?: boolean }): HubSource[] {
    return [...this.map.values()].filter((s) => {
      if (filter?.kind && s.kind !== filter.kind) return false;
      if (filter?.enabled !== undefined && s.state.enabled !== filter.enabled) return false;
      return true;
    });
  }

  /** 用户（Web/CLI）修改开关：partial 合并后重新归一 */
  setState(id: string, partial: SourceState): HubSource | undefined {
    const s = this.map.get(id);
    if (!s) return undefined;
    s.state = resolveSourceState({ ...s.state, ...partial });
    return s;
  }

  /** 整体替换 raw + 重新编译（编辑源后回写用） */
  replace(id: string, raw: unknown, rule: unknown, kind: string, name?: string): HubSource | undefined {
    const s = this.map.get(id);
    if (!s) return undefined;
    s.raw = raw;
    s.rule = rule;
    s.kind = kind;
    if (name !== undefined) s.name = name;
    return s;
  }

  remove(id: string): boolean {
    return this.map.delete(id);
  }

  clear(): void {
    this.map.clear();
  }

  size(): number {
    return this.map.size;
  }
}
