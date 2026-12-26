import { ref, watch } from 'vue';
import type { ComputedRef } from 'vue';
import type { ContentUiMark } from '@yuedu/core/contract';
import type { useReaderStore } from '../stores/reader';

/**
 * 阅读浮层「段评（注释）面板」（`#976`）的取数与开关（本轮 Task 4：ReaderOverlay 继续分层，一次一块）。
 *
 * 搬出的是**注释面板**这一整块独立状态：
 *  · 段落角标的统计（`reviewCountAt`）与「源气泡优先」判据（`#1079`）；
 *  · 详情弹层的开关/加载/错误（`reviewOpenPara` / `reviewLoading` / `reviewErr` / `reviewItems`）；
 *  · 主评论 + JS 源回复的两次请求（`#979`），失败都静默/就地报错，不影响正文。
 *
 * 刻意**没搬**：模板里的 `.rd-review-badge` / `.rd-rv-*` 结构与文案（一字未动），
 * 以及 `uiMarksAt`（本章说/书评与高亮共用同一份分组，仍归正文渲染那一段）。
 */
export interface ReaderCommentsDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 正文的 uiMarks 分组（`-1` = 章末条）；段评用它判断「源是否已自带气泡」 */
  uiMarksAt: ComputedRef<Map<number, ContentUiMark[]>>;
}

export function useReaderComments(deps: ReaderCommentsDeps) {
  const { r, uiMarksAt } = deps;

/* ------------------------------------------------------------------ *
 * **段评（`#976`）**：段落末尾角标 + 详情弹层。
 *
 * 为什么不复用 `ContentUiMark`：那套要源给**图片**（`img`）与**点击脚本**（`click`），
 * 而段评是「本地规则解析出的条数」+「本地弹层」。这里用**绝对定位的 span + CSS `attr()`**：
 * 数字走伪元素 ⇒ DOM 里没有文本节点 ⇒ 划词/高亮的字符偏移一字不差（与 uiMarks 同一纪律）。
 * ------------------------------------------------------------------ */
const reviewCounts = ref<Record<number, number>>({});
const reviewKeys = ref<Record<number, string>>({});
const reviewOpenPara = ref<number | null>(null);
const reviewItems = ref<Array<{
  id: string; avatar?: string; name?: string; badges?: string[]; content: string;
  replyCount?: number;
  replies?: Array<{ id: string; name?: string; content: string }>;
}>>([]);
const reviewLoading = ref(false);
const reviewErr = ref('');

function reviewCountAt(para: number): number {
  return reviewCounts.value[para] ?? 0;
}

/** 只在「有段评能力」时请求；源没配规则（400）静默忽略 —— 段评缺失不该干扰正文 */
async function loadReviewSummary(): Promise<void> {
  const chUrl = chapterUrlOf();
  const sid = String(r.sourceId ?? '');
  if (!chUrl) return;
  reviewCounts.value = {};
  reviewKeys.value = {};
  /**
   * `#1079` **源自带气泡优先**：墨阅系把段评数字直接塞在正文里（伪标签 → 引擎转成
   * `uiMarks` 的 `qmpl` 段尾气泡）。此时不再请求 `review/summary`，否则同一个段落会
   * 同时出现「源气泡」和「本地角标」两个数字（重复且点开的是两套面板）。
   */
  for (const [para, marks] of uiMarksAt.value) {
    if (para < 0) continue;
    if (marks.some((m) => m.type === 'qmpl')) return;
  }
  try {
    /** 开发演示：`?review=fixture` 时用内置 fixture（源库暂无 reviewRule 源） */
    const demo = new URLSearchParams(location.search).get('review') === 'fixture';
    const res = demo
      ? await fetch('/api/review/fixture/run', { method: 'POST' })
      : await fetch(`/api/sources/${encodeURIComponent(sid)}/review/summary`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chapterUrl: chUrl }),
        });
    if (!res.ok) return;
    const j = (await res.json()) as { ok?: boolean; summary?: { counts?: Record<string, number>; keys?: Record<string, string> } };
    const counts = j.summary?.counts;
    if (!j.ok || !counts) return;
    // 后端 key 是「段落序号（1 起）」；模板里 cv.para 是 0 起下标
    const shifted: Record<number, number> = {};
    const shiftedKeys: Record<number, string> = {};
    for (const [k, v] of Object.entries(counts)) {
      const p = Number(k);
      if (p > 0 && v > 0) {
        shifted[p - 1] = v;
        shiftedKeys[p - 1] = reviewKeys.value[p - 1] ?? String(j.summary?.keys?.[k] ?? '');
      }
    }
    reviewCounts.value = shifted;
    reviewKeys.value = shiftedKeys;
  } catch {
    /* 段评失败不影响阅读 */
  }
}

/** 当前章节 URL（payload 里是 `chapterUrl`，个别源写 `url`） */
function chapterUrlOf(): string {
  // `r.chapter` 是**显示层**类型（不含 payload）；章节地址在原始 `UnifiedChapter.payload` 上
  const p = (r.chapter as unknown as { payload?: { chapterUrl?: string; url?: string } } | null)?.payload;
  return String(p?.chapterUrl || p?.url || '');
}

async function openReview(para: number): Promise<void> {
  reviewOpenPara.value = para;
  reviewItems.value = [];
  reviewErr.value = '';
  reviewLoading.value = true;
  try {
    const demo = new URLSearchParams(location.search).get('review') === 'fixture';
    const res = demo
      ? await fetch('/api/review/fixture/run', { method: 'POST' })
      : await fetch(`/api/sources/${encodeURIComponent(String(r.sourceId ?? ''))}/review/detail`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chapterUrl: chapterUrlOf(),
            // `#1077` 规则路详情地址是「按段落键拼」的（`{{paraData}}`/`{{paraIndex}}`），
            // 不给键就只能回落章节页 —— 独立详情地址的源会拿不到评论。
            paraIndex: para + 1,
            paraData: reviewKeys.value[para] ?? '',
            page: 1,
          }),
        });
    const j = (await res.json()) as { ok?: boolean; error?: string; detail?: { items?: typeof reviewItems.value } };
    if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
    reviewItems.value = j.detail?.items ?? [];
    /**
     * JS 源（`#979`）：主评论**不内嵌 replies**（上游约定），回复要单独按 id 拉。
     * 只对「有 replyCount 但 replies 为空」的条目补拉一次，避免无意义的请求风暴。
     */
    const need = reviewItems.value.filter((c) => (c.replyCount ?? 0) > 0 && !(c.replies?.length ?? 0));
    if (need.length && !demo) {
      await Promise.all(
        need.map(async (c) => {
          try {
            const rr = await fetch(`/api/sources/${encodeURIComponent(String(r.sourceId ?? ''))}/review/replies`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                chapterUrl: chapterUrlOf(), paraIndex: para + 1, reviewId: c.id, page: 1,
              }),
            });
            const rj = (await rr.json()) as { ok?: boolean; replies?: { items?: typeof c.replies } };
            if (rj.ok && rj.replies?.items?.length) c.replies = rj.replies.items;
          } catch {
            /* 回复拉取失败不影响主评论 */
          }
        }),
      );
    }
  } catch (e) {
    reviewErr.value = e instanceof Error ? e.message : String(e);
  } finally {
    reviewLoading.value = false;
  }
}

/** 章节/源变化 → 重新取段评统计（失败静默） */
watch(
  () => `${r.sourceId}|${chapterUrlOf()}`,
  () => { void loadReviewSummary(); },
  { immediate: true },
);

  return {
    reviewCountAt,
    reviewOpenPara,
    reviewItems,
    reviewLoading,
    reviewErr,
    openReview,
  };
}
