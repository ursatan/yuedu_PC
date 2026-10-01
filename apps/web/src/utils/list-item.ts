/**
 * 列表项（`UnifiedItem`）里那几个**「契约上没有、但引擎会写进 payload」**的字段读取器。
 *
 * ## 为什么需要这个文件（本轮修掉的真缺陷）
 * `UnifiedItem`（`packages/core/src/contract/types.ts:92-110`）只有
 * `id / kind / title / cover / subtitle / summary / tags / layout / payload / raw` ——
 * **没有 `author`**，也没有 `lastChapter`。
 * 但引擎在 list 阶段会按 Legado `BookList.kt` 逐条求值，把 `author` / `lastChapter`
 * **塞进 `payload`** 带走（payload 的契约就是「传给下一阶段的最小上下文」，见 types.ts:102-107）。
 *
 * ⇒ 于是出现了一个**不报错的静默错误**：
 * ```vue
 * <CoverImage :author="String(it.author ?? '')" />   <!-- 永远 '' -->
 * ```
 * 类型上 `it` 常被当 `Record<string, unknown>` 传，`it.author` 不存在也**不会报错**，
 * 只是恒为空串 ⇒ 默认封面上永远画不出作者。
 * （这个错误在本轮之前同时存在于 3 处：`DiscoverView` 网格 + 列表、`SearchView`。）
 *
 * ## 为什么抽成共享函数而不是每页各写一遍
 * 「作者 = `payload.author`」是**跨三个页面的一条事实**。散着写就会重演
 * 「同一份真相分散在多处 → 改一处漏两处」的老问题（本仓铁律：同一语义只此一份实现）。
 */
import type { UnifiedItem } from '@yuedu/core/contract';

type Loose = Partial<UnifiedItem> & Record<string, unknown>;

/** `payload` 解包成 `Record<string, unknown>`（payload 可以是任何结构，别假设类型） */
function payloadOf(it: Loose | null | undefined): Record<string, unknown> {
  const p = it?.payload;
  return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
}

/** 取字符串字段；非字符串一律当空（上游列表阶段的脏数据不少，不编造） */
function str(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * 作者 —— 引擎在 list 阶段写入 `payload.author`（取自 `ruleExplore/ruleSearch.author`）。
 *
 * ⚠️ 源没给就**留空**，不拿 `subtitle` 顶替（`DiscoverView.vue:399-403` 记着这条教训：
 * `subtitle = 作者 || 更新至`，顶替会让「最新章节」被填进作者位，两行一起错位）。
 */
export function itemAuthor(it: Loose | null | undefined): string {
  return str(payloadOf(it), 'author');
}

/** 最新章节 —— `payload.lastChapter`（③ 行用；同样只在 payload 里） */
export function itemLastChapter(it: Loose | null | undefined): string {
  return str(payloadOf(it), 'lastChapter');
}
