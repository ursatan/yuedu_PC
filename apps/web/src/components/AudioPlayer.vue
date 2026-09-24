<script setup lang="ts">
/**
 * AudioPlayer —— 音频迷你浮窗（挂在 MainLayout 根部，**跨路由常驻**）。
 *
 * 职责边界：本组件只是 `stores/audio.ts` 的遥控器 —— 媒体元素、播放列表、
 * 进度记忆、定时关闭、系统媒体键全在 store 里，所以「收起浮窗」甚至「切路由」
 * 都不会打断播放。
 *
 * 两种形态：
 *   · 迷你条（`minimized`）：一行胶囊（封面 + 曲名 + 播放/暂停 + 展开 + 关闭）
 *   · 展开卡：封面/曲名/进度条/上一首下一首/音量/倍速/定时关闭/播放列表
 */
import { computed, ref, watch } from 'vue';
import { useAudioStore } from '../stores/audio';
import { imgSrc } from '../utils/img';

const a = useAudioStore();

/** 拖动进度条时的本地值（避免每个 input 事件都真 seek，那会卡顿） */
const dragPos = ref<number | null>(null);
const shownPos = computed(() => (dragPos.value ?? a.position));

function fmt(t: number): string {
  if (!Number.isFinite(t) || t < 0) return '00:00';
  const s = Math.floor(t % 60);
  const m = Math.floor(t / 60) % 60;
  const h = Math.floor(t / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function onSeekInput(e: Event): void {
  dragPos.value = Number((e.target as HTMLInputElement).value);
}
function onSeekCommit(e: Event): void {
  const v = Number((e.target as HTMLInputElement).value);
  dragPos.value = null;
  a.seek(v);
}
watch(() => a.index, () => {
  dragPos.value = null;
});

/** 定时关闭剩余时间 */
const sleepLabel = computed(() => {
  if (!a.sleepEndAt) return '';
  const l = a.sleepLeft;
  return l >= 60 ? `${Math.floor(l / 60)} 分 ${l % 60} 秒后暂停` : `${l} 秒后暂停`;
});
const SLEEP_OPTS = [
  { v: 0, t: '不定时' },
  { v: 15, t: '15 分钟' },
  { v: 30, t: '30 分钟' },
  { v: 60, t: '60 分钟' },
  { v: 90, t: '90 分钟' },
];
const RATES = [0.75, 1, 1.25, 1.5, 2];
function onSleep(e: Event): void {
  a.setSleep(Number((e.target as HTMLSelectElement).value));
}
function onRate(e: Event): void {
  a.setRate(Number((e.target as HTMLSelectElement).value));
}
</script>

<template>
  <div v-if="a.visible" class="ap-wrap" :class="{ mini: a.minimized }">
    <!-- 迷你条 -->
    <div v-if="a.minimized" class="ap-mini">
      <img v-if="a.book?.cover" class="ap-mini-cover" :src="imgSrc(a.book.cover, { sourceId: a.book.sourceId, cover: true })" alt="" />
      <div class="ap-mini-txt">
        <div class="t">{{ a.cur?.title ?? a.book?.title }}</div>
        <div class="s">{{ a.book?.title }}</div>
      </div>
      <button class="ap-btn" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">{{ a.playing ? '⏸' : '▶' }}</button>
      <button class="ap-btn" title="展开" @click="a.minimized = false">⤢</button>
      <button class="ap-btn" title="关闭（保留进度）" @click="a.close()">✕</button>
    </div>

    <!-- 展开卡 -->
    <div v-else class="ap-card">
      <div class="ap-head">
        <div class="hd-t" :title="a.book?.title">{{ a.book?.title }}</div>
        <button class="ap-btn" title="收起" @click="a.minimized = true">⤡</button>
        <button class="ap-btn" title="关闭（保留进度）" @click="a.close()">✕</button>
      </div>

      <div class="ap-main">
        <img v-if="a.book?.cover" class="ap-cover" :src="imgSrc(a.book.cover, { sourceId: a.book.sourceId, cover: true })" alt="" />
        <div v-else class="ap-cover ph">♪</div>
        <div class="ap-info">
          <div class="cur-t">{{ a.cur?.title ?? '未选择曲目' }}</div>
          <div class="cur-s">{{ a.book?.author || '' }}</div>
          <input
            class="ap-range" type="range" min="0" :max="a.duration || 0" step="0.5"
            :value="shownPos"
            @input="onSeekInput" @change="onSeekCommit"
          />
          <div class="ap-time">
            <span>{{ fmt(shownPos) }}</span>
            <span>{{ fmt(a.duration) }}</span>
          </div>
        </div>
      </div>

      <div v-if="a.err" class="ap-err">{{ a.err }}</div>
      <div v-if="a.loading" class="ap-hint">解析媒体地址中…</div>

      <div class="ap-ctrl">
        <button class="ap-btn" :disabled="!a.hasPrev" title="上一首" @click="a.prev()">⏮</button>
        <button class="ap-btn big" :title="a.playing ? '暂停' : '播放'" @click="a.toggle()">{{ a.playing ? '⏸' : '▶' }}</button>
        <button class="ap-btn" :disabled="!a.hasNext" title="下一首" @click="a.next()">⏭</button>
        <span class="ap-pos">{{ a.index + 1 }} / {{ a.tracks.length }}</span>
        <button class="ap-btn" :class="{ on: a.listOpen }" title="播放列表" @click="a.listOpen = !a.listOpen">☰</button>
      </div>

      <div class="ap-opt">
        <label class="ap-lab">音量
          <input
            class="ap-vol" type="range" min="0" max="1" step="0.05" :value="a.volume"
            @input="a.setVolume(Number(($event.target as HTMLInputElement).value))"
          />
        </label>
        <label class="ap-lab">倍速
          <select class="ap-sel" :value="a.rate" @change="onRate">
            <option v-for="r in RATES" :key="r" :value="r">{{ r }}×</option>
          </select>
        </label>
        <label class="ap-lab">定时
          <select class="ap-sel" :value="a.sleepEndAt ? -1 : 0" @change="onSleep">
            <option v-for="o in SLEEP_OPTS" :key="o.v" :value="o.v">{{ o.t }}</option>
            <option v-if="a.sleepEndAt" :value="-1" disabled>{{ sleepLabel }}</option>
          </select>
        </label>
      </div>
      <div v-if="a.sleepEndAt" class="ap-sleep">⏰ {{ sleepLabel }}</div>

      <!-- 播放列表（目录） -->
      <div v-if="a.listOpen" class="ap-list">
        <div
          v-for="(t, i) in a.tracks" :key="i"
          class="ap-li" :class="{ on: i === a.index }"
          @click="a.playAt(i)"
        >
          <span class="li-i">{{ i + 1 }}</span>
          <span class="li-t">{{ t.title }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ap-wrap { position: fixed; right: 18px; bottom: 18px; z-index: 900; }
.ap-mini {
  display: flex; align-items: center; gap: 8px;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: 999px; padding: 6px 10px 6px 6px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  max-width: 340px;
}
.ap-mini-cover { width: 30px; height: 30px; border-radius: 50%; object-fit: cover; flex: none; background: var(--bg-3); }
.ap-mini-txt { min-width: 0; }
.ap-mini-txt .t { font-size: 12.5px; color: var(--text-0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-mini-txt .s { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ap-card {
  width: 330px; background: var(--bg-1);
  border: 1px solid var(--border-strong); border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  padding: 10px 12px 12px;
}
.ap-head { display: flex; align-items: center; gap: 4px; margin-bottom: 8px; }
.hd-t { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; color: var(--text-0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-main { display: flex; gap: 10px; }
.ap-cover { width: 64px; height: 64px; border-radius: 8px; object-fit: cover; flex: none; background: var(--bg-3); }
.ap-cover.ph { display: flex; align-items: center; justify-content: center; font-size: 26px; color: var(--muted); }
.ap-info { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; }
.cur-t { font-size: 13px; color: var(--text-0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cur-s { font-size: 11px; color: var(--muted); margin-bottom: 4px; }
.ap-range { width: 100%; accent-color: var(--brand); cursor: pointer; }
.ap-time { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--faint); font-family: var(--mono); }

.ap-ctrl { display: flex; align-items: center; gap: 6px; margin-top: 10px; }
.ap-btn {
  background: transparent; border: 1px solid transparent; color: var(--text-1);
  border-radius: 7px; cursor: pointer; font-size: 13px; padding: 4px 7px;
  font-family: var(--font); line-height: 1;
}
.ap-btn:hover:not(:disabled) { background: var(--bg-3); color: var(--text-0); }
.ap-btn:disabled { opacity: 0.35; cursor: default; }
.ap-btn.big { font-size: 16px; padding: 5px 10px; background: var(--brand-soft); border-color: var(--brand); color: #fff; }
.ap-btn.on { background: var(--brand-soft); color: #fff; }
.ap-pos { font-size: 11px; color: var(--faint); margin-left: auto; font-family: var(--mono); }

.ap-opt { display: flex; gap: 10px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
.ap-lab { font-size: 11px; color: var(--muted); display: flex; align-items: center; gap: 4px; }
.ap-vol { width: 68px; accent-color: var(--brand); }
.ap-sel {
  background: var(--bg-2); color: var(--text-1); border: 1px solid var(--border);
  border-radius: 6px; font-size: 11px; padding: 2px 4px; font-family: var(--font);
}
.ap-sleep { font-size: 11px; color: var(--orange, #e6a23c); margin-top: 6px; }
.ap-err { font-size: 11.5px; color: var(--red); margin-top: 8px; line-height: 1.5; }
.ap-hint { font-size: 11.5px; color: var(--muted); margin-top: 8px; }

.ap-list { max-height: 210px; overflow: auto; margin-top: 8px; border-top: 1px solid var(--border); padding-top: 6px; }
.ap-li { display: flex; gap: 8px; padding: 5px 6px; border-radius: 6px; cursor: pointer; font-size: 12px; color: var(--text-1); }
.ap-li:hover { background: var(--bg-3); color: var(--text-0); }
.ap-li.on { background: var(--brand-soft); color: #fff; }
.li-i { color: var(--faint); font-family: var(--mono); font-size: 11px; min-width: 22px; }
.li-t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
