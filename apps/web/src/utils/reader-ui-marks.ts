/**
 * 正文里「源按钮 / 段评」（`uiMarks`）的**分组与取用**（纯函数，从 `ReaderOverlay.vue` 搬出）。
 *
 * 为什么搬：这三个函数只对入参做分组/过滤，不碰任何 ref 或组件状态 —— 是批5 允许的第一类
 * 「零共享 ref 的纯函数块」。搬到 utils 后可被单测直接锁（见 `tests/reader-ui-marks.test.ts`），
 * 而组件侧只保留一行 import。
 *
 * 语义保持原样（用户 2026-11-10 的口径）：
 *  · 当前章与**无限滚动拼接段**共用同一份分组/取用函数 —— 相邻章的「本章说」必须跟着拼接段
 *    一起渲染，否则交接那一刻它从 DOM 里消失、往回滚又出现（「本章说闪没 + 正文抖一下」）；
 *  · `-1` 表示章末；
 *  · `style === 'text'` 是段内行内小图（段评气泡），其余是段后整宽条（本章说 / 神评 / 书评）。
 */
import type { ContentUiMark } from '@yuedu/core/contract';

/** 按段落分组：`para → marks[]`（`-1` = 章末） */
export function groupUiMarks(list: ContentUiMark[] | undefined): Map<number, ContentUiMark[]> {
  const map = new Map<number, ContentUiMark[]>();
  for (const m of list ?? []) {
    const arr = map.get(m.para) ?? [];
    arr.push(m);
    map.set(m.para, arr);
  }
  return map;
}

/** 段内行内小图（段评气泡） */
export function textMarksOf(map: Map<number, ContentUiMark[]>, para: number): ContentUiMark[] {
  return (map.get(para) ?? []).filter((m) => m.style === 'text');
}

/** 段后整宽条（神评这类挂在段落上的条目） */
export function fullMarksOf(map: Map<number, ContentUiMark[]>, para: number): ContentUiMark[] {
  return (map.get(para) ?? []).filter((m) => m.style !== 'text');
}
