/**
 * 恢复/导入时的**分组合并**（`#921`）
 *
 * ## 为什么不能按 `groupId` 硬合并
 * `book.group` 是**位掩码**，`groupId` 必须是 2 的幂（Legado `BookGroupDao.getUnusedId`）。
 * 手机备份里的 `groupId` 只保证在**那台设备**上唯一；换到本机后：
 * - 本机 `4` 可能叫 `TEST`，备份 `4` 叫 `待阅` ⇒ 按 id 合并会把别人的组名/书全都搅在一起；
 * - 本机没有 `8`，但备份有一批书带 `group=8` ⇒ 只写书不写组 ⇒ **整批书变成「未分组」**
 *   （本次线上 1029 本就是这么来的）。
 *
 * ## 规则（与用户确认的口径）
 * 1. **有同名分组** ⇒ 并入本机同名分组（复用本机 id，不改本机组名/排序/显示设置）；
 * 2. **没有同名分组** ⇒ 在备份里**新建**分组；id 被占用或非法时，按 Legado
 *    `getUnusedId` 规则取第一个未占用的 2 的幂；
 * 3. 书的 `group` 掩码按 `备份 groupId → 本机 groupId` 重映射；备份没有定义的位**丢弃**
 *    （否则就是悬空位，永远无法显示在任何分组里）。
 *
 * ⚠️ 本模块**只增不改不删**：同名时保留本机设置；新建分组才会写库。
 */

import { emptyBookGroup, type BookGroup } from '../contract/user-data';
import type { UserDataStore } from './types';

export interface GroupMergeCounts {
  added: number;
  kept: number;
  skipped: number;
}

export interface GroupMergeResult {
  counts: GroupMergeCounts;
  /** 备份 `groupId` → 本机 `groupId` */
  map: Map<number, number>;
  /** 备份里是否提供了可用的分组定义（false ⇒ 调用方不要动书的掩码） */
  remapped: boolean;
}

/** 与 Web 端 `SHELF_GROUP_MAX` 一致：1..2^51，共 52 个组（JS Number 精确范围） */
const MAX_GROUPS = 52;

function isPow2(n: number): boolean {
  return n > 0 && Math.log2(n) % 1 === 0;
}

function trimName(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v === undefined || v === null ? '' : String(v).trim();
}

/** 备份里的 groupId → 数值；非法值返回 0 */
function groupIdOf(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** 第一个未占用的 2 的幂（Legado `getUnusedId`） */
function nextUnusedId(used: ReadonlySet<number>): number {
  let id = 1;
  for (let i = 0; i < MAX_GROUPS; i++) {
    if (!used.has(id)) return id;
    id *= 2;
  }
  return 0;
}

/**
 * 合并备份/快照里的 `bookGroups`，返回 `groupId` 映射。
 *
 * 只处理 `groupId > 0` 的用户分组（Legado 内置的负数虚拟分组不落库）。
 */
export async function mergeBookGroups(
  store: UserDataStore,
  incoming: readonly unknown[] | undefined,
): Promise<GroupMergeResult> {
  const result: GroupMergeResult = {
    counts: { added: 0, kept: 0, skipped: 0 },
    map: new Map(),
    remapped: false,
  };
  if (!incoming || incoming.length === 0) return result;

  const existing = await store.listBookGroups();
  const used = new Set(existing.map((g) => g.groupId));
  const byName = new Map<string, BookGroup>();
  for (const g of existing) {
    const name = trimName(g.groupName);
    if (name && !byName.has(name)) byName.set(name, g);
  }
  let maxOrder = existing.reduce((m, g) => Math.max(m, g.order), 0);

  for (const raw of incoming) {
    const src = (raw ?? {}) as Record<string, unknown>;
    const incomingId = groupIdOf(src['groupId']);
    if (!incomingId) {
      result.counts.skipped++;
      continue;
    }
    result.remapped = true;

    const name = trimName(src['groupName']);
    // ① 同名 ⇒ 并入本机分组（保留本机设置）
    const sameName = name ? byName.get(name) : undefined;
    if (sameName) {
      result.map.set(incomingId, sameName.groupId);
      result.counts.kept++;
      continue;
    }

    // ② 没有同名 ⇒ 新建；id 空闲且合法才沿用，否则重新分配
    let targetId = isPow2(incomingId) && !used.has(incomingId) ? incomingId : nextUnusedId(used);
    if (!targetId) {
      // 分组数已达上限：不静默复用别人的位，宁可让这本书落回未分组
      result.counts.skipped++;
      continue;
    }
    const group: BookGroup = {
      ...emptyBookGroup(targetId),
      groupName: name,
      cover: typeof src['cover'] === 'string' ? src['cover'] : null,
      order: Number.isFinite(Number(src['order'])) ? Number(src['order']) : ++maxOrder,
      enableRefresh: src['enableRefresh'] !== false,
      show: src['show'] !== false,
      bookSort: Number.isFinite(Number(src['bookSort'])) ? Number(src['bookSort']) : -1,
      onlyUpdateRead: src['onlyUpdateRead'] === true,
    };
    await store.upsertBookGroup(group);
    used.add(targetId);
    if (name) byName.set(name, group);
    result.map.set(incomingId, targetId);
    result.counts.added++;
  }

  return result;
}

/**
 * 按映射重写书的分组位掩码。
 *
 * 只认 2 的幂的位（与 Legado 位掩码模型一致）；映射里没有的位直接丢弃。
 */
export function remapGroupMask(mask: number, map: ReadonlyMap<number, number>): number {
  if (!(mask > 0) || map.size === 0) return 0;
  let out = 0;
  // 最多 52 个分组位；用除余判断，避开 JS 位运算的 32 位截断
  for (let bit = 1, i = 0; i < MAX_GROUPS && bit <= mask; bit *= 2, i++) {
    if (Math.floor(mask / bit) % 2 !== 1) continue;
    const mapped = map.get(bit);
    if (mapped) out += mapped;
  }
  return out;
}
