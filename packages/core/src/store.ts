/**
 * 内存版存储实现（后面会换成按 sourceId 隔离 + 持久化的版本）
 * 现阶段先让引擎能跑起来。
 */

import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { VariableStore, KeyValueStore } from './contract/engine';

export function createVariableStore(init: Record<string, unknown> = {}): VariableStore {
  const map = new Map<string, unknown>(Object.entries(init));
  return {
    get: (k) => map.get(k),
    set: (k, v) => void map.set(k, v),
    has: (k) => map.has(k),
    delete: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
    load: (vars) => {
      for (const [k, v] of Object.entries(vars)) map.set(k, v);
    },
  };
}

export function createMemoryKeyValueStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: async (k) => map.get(k) ?? null,
    set: async (k, v) => void map.set(k, v),
    delete: async (k) => void map.delete(k),
  };
}

/**
 * 文件版键值存储（跨请求、跨进程重启持久）—— 宿主注入给 `ctx.storage` 用。
 *
 * 为什么必须持久：引擎里有三类「按源」的状态都走 storage：
 *  ① 源变量 `source-var:<id>`（Legado `BaseSource.variable`，七猫分组等）
 *  ② 发现页交互输入 `explore-input:<id>`（Legado `InfoMap`）
 *  ③ 其他引擎私有缓存
 * 此前 hub 每个请求 new 一个内存 store → 这些状态**请求结束即丢**（表现为「切换分组后再点二级控件又跳回默认」）。
 *
 * 实现：内存 Map 为热缓存 + 写操作合并防抖落盘（JSON 单文件），读操作同步返回缓存。
 */
export function createFileKeyValueStore(filePath: string): KeyValueStore {
  const map = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const raw = readFileSync(filePath, 'utf-8');
    const obj = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) if (v != null) map.set(k, String(v));
  } catch {
    /* 首次运行 / 文件损坏 → 空存储 */
  }
  const flush = (): void => {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      // `.bak` 备份（D9 方案 A 附加要求）：防抖窗口内进程被杀 / 写坏时上一版可手工救回（#238 教训的兜底）
      try { copyFileSync(filePath, filePath + '.bak'); } catch { /* 首次无旧文件 */ }
      writeFileSync(filePath, JSON.stringify(Object.fromEntries(map)), 'utf-8');
    } catch {
      /* 落盘失败不影响运行（下次写再试） */
    }
  };
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, 300);
  };
  return {
    get: async (k) => map.get(k) ?? null,
    set: async (k, v) => {
      map.set(k, v);
      schedule();
    },
    delete: async (k) => {
      map.delete(k);
      schedule();
    },
  };
}
