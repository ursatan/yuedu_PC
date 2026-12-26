import { computed, ref, type ComputedRef } from 'vue';
import type { useAudioStore } from '../stores/audio';
import type { useReaderStore } from '../stores/reader';

/**
 * 阅读浮层的**目录派生**（批5 P2 第 2 组：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 搬出的只有「列表怎么排 / 哪一条算当前章」这两件事：
 *  · `tocFilter` / `tocDesc` —— 目录的筛选词与正倒序（`#146`）；
 *  · `tocList` —— 返回 `{ ch, i }`：`i` 是**原始下标**（音频播放列表 / 影视选集都靠它换算，
 *    一旦按筛选结果重新编号就会点错章）；
 *  · `readableIdxOf` —— 目录下标（含卷标题行）→ 播放列表下标（卷不入列表，必须重算）；
 *  · `isCurChapter` —— 当前章高亮（音频书看正在播的那条；正文看 `chapterIdx`；
 *    详情页看书架进度 `lastReadIdx`，`#294`）。
 *
 * ⚠️ 空态文案（`tocEmptyHint`）与「部分成功」提示（`tocPartialHint`）**留在组件里**：
 * 它们是「为什么空 / 全不全」的说明文字，与本组的排序判据无关，一起搬只会把文案和逻辑分散到两处。
 *
 * 行为一字未改：`isAudio` / `playingThis` 仍由组件算好传进来（音频态判定不在本组）。
 */
export interface ReaderChaptersDeps {
  r: ReturnType<typeof useReaderStore>;
  audio: ReturnType<typeof useAudioStore>;
  /** 当前书是不是音频书（组件内 `isAudio` 计算属性） */
  isAudio: ComputedRef<boolean>;
  /** 浮层里的书是否就是正在播的那本（组件内 `playingThis` 计算属性） */
  playingThis: ComputedRef<boolean>;
}

export function useReaderChapters(deps: ReaderChaptersDeps) {
  const { r, audio, isAudio, playingThis } = deps;

  const tocFilter = ref('');
  const tocDesc = ref(false);

  const tocList = computed(() => {
    const chs = r.detail?.chapters ?? [];
    const kw = tocFilter.value.trim().toLowerCase();
    const idx = chs.map((ch, i) => ({ ch, i }));
    // 筛选按**显示层**的标题（`#146`：开了简繁转换时，屏幕上看到的是转换后的字，
    // 用原文去筛会出现「明明看得见却筛不到」）
    const filtered = kw ? idx.filter(({ i }) => r.tocTitleAt(i).toLowerCase().includes(kw)) : idx;
    return tocDesc.value ? filtered.slice().reverse() : filtered;
  });

  /** 目录下标（含卷标题行）→ 播放列表下标（卷不入列表，必须重算） */
  function readableIdxOf(chs: Array<{ isVolume?: boolean }>, target: number): number {
    let n = 0;
    for (let i = 0; i < chs.length && i < target; i++) if (!chs[i]!.isVolume) n += 1;
    return n;
  }

  /**
   * 当前章是哪一条：
   * · 音频书：看「正在播放的那一条」（原有语义，未改动）；
   * · 已打开正文（`r.chapter` 非空）⇒ `r.chapterIdx`（当前正文的章号）；
   * · **详情页**（从书架点「详情」进来，没打开正文）⇒ `r.lastReadIdx`（书架记录里的进度章）。
   */
  function isCurChapter(i: number): boolean {
    // ⚠️ 必须写 `.value`：`isAudio` / `playingThis` 是 ComputedRef **对象**，永远为真 ⇒
    //   所有章节都落进音频分支 ⇒ `audio.index === …` 对谁都不成立 ⇒ **一章都不高亮**。
    if (isAudio.value) return playingThis.value && audio.index === readableIdxOf(r.detail?.chapters ?? [], i);
    return (r.chapter ? r.chapterIdx : r.lastReadIdx) === i;
  }

  return { tocFilter, tocDesc, tocList, readableIdxOf, isCurChapter };
}
