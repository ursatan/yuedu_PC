<script setup lang="ts">
/**
 * B18 Web 浮条（Document PiP 内容 / 不支持时降级为页内浮条）。
 *
 * 同一套位置 / 关闭交互，两种内容源（与桌面端合并后的浮条口径一致）：
 * · `play`（默认）：朗读当前句 —— 只读 `read-aloud` store，主窗与浮条永远同步；
 * · `read`：条形阅读 —— 显示正文流（不朗读），当前行大字、前后行小字、自动向上滚动。
 *
 * 整棵 DOM 会被 `ReaderOverlay` 搬进 PiP 窗口（同一 JS 上下文，Vue 照常更新），
 * 关闭时再搬回主文档。⚠️ Web 端做不到 OS 级置顶：Document PiP 是浏览器级窗口，
 * 最终尺寸由 UA 决定；不支持 PiP 时退化为页内浮条。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useReaderStore } from '../stores/reader';
import { useReadAloudStore } from '../stores/read-aloud';

const props = defineProps<{ mode?: 'play' | 'read' }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const r = useReaderStore();
const al = useReadAloudStore();

const isRead = computed(() => props.mode === 'read');
const title = computed(() => r.detail?.title || '阅读');
const chapter = computed(() => r.chapter?.title || '');
const author = computed(() => r.detail?.subtitle || '');

function toggle(): void {
  if (al.isPlaying) al.pause();
  else al.play();
}

/* ------------------------------------------------------------------ *
 * 条形阅读（与桌面端条形档同一套观感，Web 端只做到「页内/PiP 浮条」）
 * ------------------------------------------------------------------ */
const SPEED_MS: Record<number, number> = { 1: 4200, 2: 2600, 3: 1600 };
const SPEED_LABEL: Record<number, string> = { 1: '慢', 2: '中', 3: '快' };
const WEB_BAR_CHARS = 30;
const speed = ref(2);
const index = ref(0);
const sliding = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
let animTimer: ReturnType<typeof setTimeout> | null = null;

const lines = computed<string[]>(() => {
  const paras = (r.displayParagraphs ?? r.chapter?.paragraphs ?? []) as string[];
  const out: string[] = [];
  for (const raw of paras) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    for (let i = 0; i < text.length; i += WEB_BAR_CHARS) out.push(text.slice(i, i + WEB_BAR_CHARS));
    if (out.length >= 300) break;
  }
  return out.slice(0, 300);
});

const rows = computed(() => [-1, 0, 1, 2].map((off) => {
  const i = index.value + off;
  return {
    text: lines.value[i] || (i === index.value && !lines.value.length ? '（正文加载中…）' : ''),
    cur: off === 0,
  };
}));

function clearTimer(): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (animTimer) { clearTimeout(animTimer); animTimer = null; }
}

function schedule(): void {
  clearTimer();
  if (!isRead.value || index.value >= lines.value.length - 1 || !lines.value.length) return;
  timer = setTimeout(tick, SPEED_MS[speed.value] || SPEED_MS[2]);
}

function tick(): void {
  timer = null;
  if (!isRead.value || !lines.value.length || index.value >= lines.value.length - 1) return;
  const speedMs = SPEED_MS[speed.value] || SPEED_MS[2];
  const animMs = Math.min(700, Math.max(220, Math.round(speedMs * 0.5)));
  sliding.value = true;
  animTimer = setTimeout(() => {
    animTimer = null;
    sliding.value = false;
    index.value = Math.min(lines.value.length - 1, index.value + 1);
    if (index.value < lines.value.length - 1) {
      timer = setTimeout(tick, Math.max(120, speedMs - animMs));
    }
  }, animMs);
}

function cycleSpeed(): void {
  speed.value = speed.value >= 3 ? 1 : speed.value + 1;
  schedule();
}

watch(lines, () => { index.value = 0; schedule(); }, { immediate: true });
watch(isRead, (v) => {
  if (v) { index.value = 0; schedule(); } else { clearTimer(); }
});
onBeforeUnmount(clearTimer);
</script>

<template>
  <div class="rd-mini-bar" :class="{ 'rd-mini-read': isRead }" :data-web-mini-mode="isRead ? 'read' : 'play'">
    <div class="rd-mini-head">
      <div class="rd-mini-title" :title="`${title}${chapter ? ` · ${chapter}` : ''}`">
        <span class="rd-mini-kind">{{ isRead ? '▤ 条形阅读' : '🎧 听书' }}</span>
        <b>{{ title }}</b>
        <span v-if="chapter" class="rd-mini-chapter">{{ chapter }}</span>
      </div>
      <button class="rd-mini-x" :title="isRead ? '关闭条形阅读' : '关闭听书条'" @click="emit('close')">✕</button>
    </div>

    <!-- 朗读形态（既有行为） -->
    <template v-if="!isRead">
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
    </template>

    <!-- 条形阅读形态：正文流（不朗读） -->
    <template v-else>
      <div class="rd-mini-read-viewport">
        <div class="rd-mini-read-track" :class="{ slide: sliding }">
          <div
            v-for="(row, i) in rows" :key="i"
            class="rd-mini-read-row" :class="{ cur: row.cur }"
          >{{ row.text }}</div>
        </div>
      </div>
      <div class="rd-mini-read-actions">
        <span class="rd-mini-speed">速度 {{ SPEED_LABEL[speed] }}</span>
        <button title="切换滚动速度（慢 / 中 / 快）" @click="cycleSpeed">⏱</button>
      </div>
    </template>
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
/* 功能标签：听书条 vs 条形阅读 —— 避免与阅读器小窗入口混淆 */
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

/* ---- 条形阅读：3 行视口 + 向上滚动 ---- */
.rd-mini-read-viewport { flex: 1; min-height: 0; overflow: hidden; position: relative; }
.rd-mini-read-track {
  height: 133.3333%;
  display: flex; flex-direction: column;
  transform: translateY(0);
  transition: transform 0 linear;
}
.rd-mini-read-track.slide {
  transform: translateY(-25%);
  transition: transform 620ms cubic-bezier(.33, .05, .24, 1);
}
.rd-mini-read-row {
  flex: 0 0 25%;
  display: flex; align-items: center;
  padding: 0 4px;
  font-size: 12px; line-height: 1.3;
  color: var(--muted, #9a9aa2);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.rd-mini-read-row.cur {
  font-size: 18px; font-weight: 600;
  color: var(--accent, #6aa8ff);
}
.rd-mini-read-actions {
  flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px;
}
.rd-mini-speed { font-size: 11px; color: var(--muted, #9a9aa2); }
.rd-mini-read-actions button {
  min-width: 28px; height: 24px; padding: 0 8px;
  border-radius: 8px; cursor: pointer;
  border: 1px solid var(--border-strong, #3a3a3a);
  background: var(--bg-2, #222228); color: var(--text-0, #eaeaea);
}
</style>
