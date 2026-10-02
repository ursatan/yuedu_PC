<script setup lang="ts">
/**
 * 朗读（TTS）浮条（`#203`）—— 阅读浮层内的底部控制条 + 设置面板。
 *
 * ## 为什么单独一个组件
 * `ReaderOverlay.vue` 已有 1600+ 行，朗读是**独立功能**（一条状态机 + 一组偏好），
 * 再堆进去会让那个文件更难读。组件只做「显示 store 状态 + 转发用户动作」，
 * **不含任何朗读逻辑**（逻辑全在 `stores/read-aloud.ts`，可单测）。
 *
 * ## 与上游的对应
 * 上游 `ReadAloudDialog`（`ui/book/read/config/ReadAloudDialog.kt`）是一条底部浮条：
 * 上一段 / 播放暂停 / 下一段 / 上一章 / 下一章 / 语速 / 定时 / 更多设置。
 * 本组件按 Web 端重排为「一行主控 + 可展开设置」，语义逐项对齐（**没有音调**：
 * 上游全仓无 pitch 控件，已核对 `dialog_read_aloud.xml`）。
 *
 * ## 一条硬纪律：不静默
 * 引擎不可用 / 朗读出错 / 已到最后一章 —— 一律显示在浮条上，
 * 不用 console 吞掉（否则用户只会看到「点了没反应」）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  useReadAloudStore,
  type SpeechVoice,
} from '../stores/read-aloud';
import { SPEECH_RATE_MAX, TIMER_MAX_MIN, timerLabel, speechRateLabel } from '../utils/read-aloud-core';
import { toast } from '../toast';

const emit = defineEmits<{ (e: 'follow', bodyPos: number): void }>();

const al = useReadAloudStore();
const settingsOpen = ref(false);

/* ---- 音色列表 ----
   ★ Chromium 的 `getVoices()` **首次调用常返回空数组**，要等 `voiceschanged` 事件
     （上游是 Android `TextToSpeech.getVoices()`，同步就有 —— 这是平台差异，不是我们的取舍）。 */
const voices = ref<SpeechVoice[]>([]);
function loadVoices(): void {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  if (!synth) return;
  const list = synth.getVoices() ?? [];
  if (list.length) voices.value = list.map((v) => ({ id: v.voiceURI || v.name, name: v.name, lang: v.lang }));
}
onMounted(() => {
  loadVoices();
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  synth?.addEventListener('voiceschanged', loadVoices);
});
/* ⚠️ `onBeforeUnmount` **必须与 `onMounted` 平级**（写在 `onMounted` 回调里不会被注册，
   监听器会泄漏 —— 浮层反复开关时每次多挂一个 `voiceschanged` 监听）。 */
onBeforeUnmount(() => {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  synth?.removeEventListener('voiceschanged', loadVoices);
});

/* ---- 跟随朗读位置（上游 `followReadAloud` 的 Web 版）----
   Web 阅读器是**连续滚动**、没有「页」，所以跟随 = 滚动到当前句所在段（`utils/chapter-text` 同一坐标系）。 */
const lastFollowed = ref(-1);
watch(
  () => (al.prefs.followPosition ? al.currentParagraph : -1),
  (para) => {
    if (para < 0 || para === lastFollowed.value) return;
    lastFollowed.value = para;
    emit('follow', al.currentPos);
  },
);

/* ---- 播放 / 暂停 ---- */
function toggle(): void {
  if (al.isPlaying) al.pause();
  else al.play();
}

/** 语速滑条：0~45（上游 `seek_tts_speechRate`），「跟随系统」时禁用（上游 `upTtsSpeechRateEnabled(false)`） */
const rateValue = computed({
  get: () => al.prefs.rate,
  set: (v: number) => al.setRate(v),
});
const rateText = computed(() => speechRateLabel(al.prefs.rate, al.prefs.followSystem));

/** 定时（分钟）。输入非法 ⇒ 回落 0（关闭），不让 NaN 进去 */
const timerText = ref(String(al.prefs.timerMinutes));
watch(() => al.prefs.timerMinutes, (v) => { timerText.value = String(v); });
function commitTimer(): void {
  const n = Math.round(Number(timerText.value));
  al.setTimer(Number.isFinite(n) ? n : 0);
  if (!Number.isFinite(n) || n < 0) timerText.value = '0';
  toast(n > 0 ? `朗读定时：${timerLabel(n)}` : '已关闭朗读定时');
}

/** 章节停：读完 N 章后停（0 = 不限） */
const stopText = ref(String(al.prefs.chapterStop));
watch(() => al.prefs.chapterStop, (v) => { stopText.value = String(v); });
function commitStop(): void {
  const n = Math.round(Number(stopText.value));
  al.setChapterStop(Number.isFinite(n) ? n : 0);
  if (!Number.isFinite(n) || n < 0) stopText.value = '0';
  toast(n > 0 ? `朗读 ${n} 章后停止` : '已取消章节停');
}

function onVoiceChange(e: Event): void {
  const v = (e.target as HTMLSelectElement).value;
  al.setVoice(v || null);
}
function onRateFollowChange(e: Event): void {
  al.setFollowSystem((e.target as HTMLInputElement).checked);
}
function onFollowPosChange(e: Event): void {
  al.setFollowPosition((e.target as HTMLInputElement).checked);
}

/** 顶部工具条那个入口的标题：把「为什么不能读」直接说出来，而不是让用户点了没反应 */
const engineHint = ref('');
function checkEngine(): void {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
    engineHint.value = '当前浏览器不支持语音合成（speechSynthesis 不可用），无法朗读';
  } else if (!voices.value.length) {
    loadVoices();
    engineHint.value = voices.value.length
      ? ''
      : '系统还没有可用音色（Windows 一般自带，Linux/部分精简版可能没有）';
  }
}
onMounted(checkEngine);
</script>

<template>
  <div class="al-bar" :class="{ active: al.active }" data-al-bar>
    <!-- 错误 / 提示：★ 不静默 -->
    <div v-if="al.error || engineHint" class="al-err" data-al-error>
      {{ al.error || engineHint }}
    </div>

    <!-- 当前正在读的一句（截断显示，便于确认「它在念哪」） -->
    <div v-if="al.active" class="al-now" data-al-now :title="al.currentText">
      <span class="al-now-label">{{ al.isPlaying ? '正在读' : '已暂停' }}</span>
      <span class="al-now-text">{{ al.currentText || '（本句无正文）' }}</span>
    </div>

    <div class="al-row">
      <button class="btn mini" :disabled="al.chaptersDone < 0" title="上一章" @click="al.prevChapter()">⏮ 章</button>
      <button class="btn mini" title="上一句" data-al-prev @click="al.prevParagraph()">◀ 句</button>
      <button class="btn mini primary" data-al-toggle :title="al.isPlaying ? '暂停（记住位置）' : '朗读本章'" @click="toggle">
        {{ al.isPlaying ? '⏸ 暂停' : '▶ 朗读' }}
      </button>
      <button class="btn mini" title="下一句" data-al-next @click="al.nextParagraph()">句 ▶</button>
      <button class="btn mini" title="下一章（本章读完自动续下一章）" @click="al.nextChapter(false)">章 ⏭</button>

      <span class="al-sep"></span>

      <span class="al-rate" :title="`语速 ${rateText}（上游换算 (值+5)/10）`">
        语速 <b data-al-rate-label>{{ rateText }}</b>
      </span>
      <span v-if="al.timerMinutes > 0" class="al-chip" data-al-timer>⏲ {{ al.timerMinutes }} 分钟</span>
      <span v-if="al.chaptersDone > 0" class="al-chip">已读 {{ al.chaptersDone }} 章</span>

      <span style="flex: 1"></span>

      <button class="btn mini" data-al-settings-toggle @click="settingsOpen = !settingsOpen">
        {{ settingsOpen ? '✕ 收起' : '⚙ 设置' }}
      </button>
      <button class="btn mini" title="停止朗读" data-al-stop @click="al.stop()">■ 停止</button>
    </div>

    <!-- 设置面板 -->
    <div v-if="settingsOpen" class="al-set" data-al-settings>
      <label class="al-set-row">
        <span class="al-set-label">音色</span>
        <select class="al-select" data-al-voice :value="al.prefs.voiceId ?? ''" @change="onVoiceChange">
          <option value="">系统默认</option>
          <option v-for="v in voices" :key="v.id" :value="v.id">{{ v.name }}（{{ v.lang }}）</option>
        </select>
      </label>
      <p v-if="!voices.length" class="al-set-tip">
        还没取到音色。Windows / macOS / Android 一般自带；若持续为空，说明系统未安装中文语音包。
      </p>

      <label class="al-set-row">
        <span class="al-set-label">语速</span>
        <input
          class="al-range" data-al-rate type="range" min="0" :max="SPEECH_RATE_MAX" step="1"
          v-model.number="rateValue" :disabled="al.prefs.followSystem"
        />
        <span class="al-set-num">{{ al.prefs.rate }}</span>
      </label>
      <label class="al-set-check">
        <input type="checkbox" data-al-rate-follow :checked="al.prefs.followSystem" @change="onRateFollowChange" />
        跟随系统语速（固定 1.0 倍；勾选时上面的滑条不可用）
      </label>

      <label class="al-set-row">
        <span class="al-set-label">定时</span>
        <input class="al-num" data-al-timer-input v-model="timerText" inputmode="numeric" placeholder="分钟" />
        <span class="al-set-unit">分钟（0 = 不限，上限 {{ TIMER_MAX_MIN }}）</span>
        <button class="btn mini" data-al-timer-commit @click="commitTimer">确定</button>
      </label>

      <label class="al-set-row">
        <span class="al-set-label">章节停</span>
        <input class="al-num" data-al-stop-input v-model="stopText" inputmode="numeric" placeholder="章数" />
        <span class="al-set-unit">章（0 = 一直读下去）</span>
        <button class="btn mini" data-al-stop-commit @click="commitStop">确定</button>
      </label>

      <label class="al-set-check">
        <input type="checkbox" data-al-follow-pos :checked="al.prefs.followPosition" @change="onFollowPosChange" />
        跟随朗读位置（自动滚动到当前句所在段）
      </label>
    </div>
  </div>
</template>

<style scoped>
.al-bar {
  /* ★ 走**正常流**而不是 `position: absolute`：
       `.se-panel` 已是 `display:flex; flex-direction:column`，把本条放在 `.se-body` **之后**
       作为普通 flex 子项 ⇒ 正文滚动区自动收窄（`flex: none` 保证浮条自身不被压扁），
       不需要「浮层 + 手动给正文加 padding-bottom」那套会漏算高度的写法。 */
  flex: none;
  padding: 8px 14px 10px;
  background: var(--bg-2);
  border-top: 1px solid var(--border-strong);
  box-shadow: 0 -6px 18px rgba(0, 0, 0, 0.28);
  user-select: none;
  font-size: 12px;
}
.al-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.al-sep { width: 1px; height: 18px; background: var(--border-strong); margin: 0 2px; }
.al-rate { color: var(--muted); white-space: nowrap; }
.al-rate b { color: var(--text-0); font-family: var(--mono); }
.al-chip {
  padding: 2px 7px; border-radius: 999px; white-space: nowrap;
  background: var(--brand-soft); color: var(--text-0);
}
/* 正在读的那句：单行截断（长句会撑破浮条） */
.al-now { display: flex; gap: 8px; align-items: baseline; margin-bottom: 6px; min-width: 0; }
.al-now-label { color: var(--accent); flex: none; font-weight: 600; }
.al-now-text {
  color: var(--text-1); min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.al-err {
  margin-bottom: 6px; padding: 5px 8px; border-radius: 6px;
  background: rgba(239, 93, 96, 0.14); color: #ff9a9c;
}
.al-set {
  margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border-strong);
  display: flex; flex-direction: column; gap: 7px;
  /* 限高可滚：设置项全展开时（音色 + 语速 + 定时 + 章节停）不能把正文挤没 */
  max-height: min(46vh, 320px); overflow: auto;
}
.al-set-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.al-set-label { width: 42px; flex: none; color: var(--muted); }
.al-set-unit { color: var(--faint); }
.al-set-num { font-family: var(--mono); color: var(--text-0); min-width: 26px; }
.al-set-check { display: flex; gap: 6px; align-items: center; color: var(--text-1); }
.al-set-tip { margin: 0; color: var(--faint); }
.al-select, .al-num {
  padding: 3px 6px; border-radius: 6px; font-family: var(--font); font-size: 12px;
  color: var(--text-0); background: var(--bg-1); border: 1px solid var(--border-strong);
}
.al-num { width: 78px; }
.al-range { flex: 1; min-width: 120px; accent-color: var(--brand); }
</style>
