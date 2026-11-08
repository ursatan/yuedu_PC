<script setup lang="ts">
/**
 * B18 Web 迷你条（Document PiP 内容 / 不支持时降级为页内浮条）。
 *
 * 只读既有 store：书名 / 章节 / 朗读状态。**不自己造播放器、不改阅读位置** ——
 * 与阅读页共用同一份 `read-aloud` store，所以主窗与迷你条永远同步。
 * 整棵 DOM 会被 `ReaderOverlay` 搬进 PiP 窗口（同一 JS 上下文，Vue 照常更新），
 * 关闭时再搬回主文档。
 */
import { computed } from 'vue';
import { useReaderStore } from '../stores/reader';
import { useReadAloudStore } from '../stores/read-aloud';

const emit = defineEmits<{ (e: 'close'): void }>();
const r = useReaderStore();
const al = useReadAloudStore();

const title = computed(() => r.detail?.title || '阅读');
const chapter = computed(() => r.chapter?.title || '');
const author = computed(() => r.detail?.subtitle || '');

function toggle(): void {
  if (al.isPlaying) al.pause();
  else al.play();
}
</script>

<template>
  <div class="rd-mini-bar" data-web-mini-bar>
    <div class="rd-mini-head">
      <div class="rd-mini-title" :title="`${title}${chapter ? ` · ${chapter}` : ''}`">
        <span class="rd-mini-kind">🎧 听书</span>
        <b>{{ title }}</b>
        <span v-if="chapter" class="rd-mini-chapter">{{ chapter }}</span>
      </div>
      <button class="rd-mini-x" title="关闭听书条" @click="emit('close')">✕</button>
    </div>
    <div class="rd-mini-now">
      <template v-if="al.active">
        <span class="rd-mini-state">{{ al.isPlaying ? '正在读' : '已暂停' }}</span>
        <span class="rd-mini-text">{{ al.currentText || '…' }}</span>
      </template>
      <span v-else class="rd-mini-idle">
        {{ author ? `${author} · ` : '' }}朗读未开始 · 点 ▶ 开始
      </span>
    </div>
    <div class="rd-mini-actions">
      <button title="上一句" :disabled="!al.active" @click="al.prevParagraph()">⏮</button>
      <button
        class="primary" :title="al.isPlaying ? '暂停朗读' : '开始/继续朗读'"
        @click="toggle"
      >{{ al.isPlaying ? '⏸' : '▶' }}</button>
      <button title="下一句" :disabled="!al.active" @click="al.nextParagraph()">⏭</button>
    </div>
  </div>
</template>

<style scoped>
.rd-mini-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-sizing: border-box;
  height: 100%;
  min-height: 132px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px solid var(--border-strong, #3a3a3a);
  background: var(--bg-1, #16161a);
  color: var(--text-0, #eaeaea);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
}
.rd-mini-head { display: flex; align-items: center; gap: 8px; }
.rd-mini-title {
  flex: 1; min-width: 0;
  display: flex; align-items: baseline; gap: 6px;
  overflow: hidden; white-space: nowrap;
}
.rd-mini-title b { overflow: hidden; text-overflow: ellipsis; font-size: 13px; }
/* 功能标签：这条是**听书控制条**，不是第二个阅读窗 —— 避免与阅读器小窗入口混淆 */
.rd-mini-kind {
  flex: none; padding: 1px 6px; border-radius: 999px;
  font-size: 11px; color: var(--accent, #6aa8ff);
  background: rgba(106, 168, 255, 0.12);
}
.rd-mini-chapter { color: var(--muted, #9a9aa2); font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
.rd-mini-x {
  flex: none; width: 24px; height: 24px; border-radius: 50%;
  border: 1px solid var(--border-strong, #3a3a3a);
  background: transparent; color: var(--text-0, #eaeaea); cursor: pointer;
}
.rd-mini-now {
  flex: 1; min-height: 0;
  display: flex; align-items: baseline; gap: 6px;
  overflow: hidden; font-size: 12px; line-height: 1.5;
}
.rd-mini-state { flex: none; color: var(--accent, #6aa8ff); }
.rd-mini-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-mini-idle { color: var(--muted, #9a9aa2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-mini-actions { display: flex; align-items: center; gap: 8px; }
.rd-mini-actions button {
  min-width: 34px; height: 28px; padding: 0 10px;
  border-radius: 8px; cursor: pointer;
  border: 1px solid var(--border-strong, #3a3a3a);
  background: var(--bg-2, #222228); color: var(--text-0, #eaeaea);
}
.rd-mini-actions button.primary { border-color: var(--accent, #6aa8ff); color: var(--accent, #6aa8ff); }
.rd-mini-actions button:disabled { opacity: 0.45; cursor: default; }
</style>
