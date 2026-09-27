<script setup lang="ts">
/**
 * PlayerOverlay —— 视频**播放浮窗**（影视 + Legado 视频源共用）。
 *
 * 覆盖原来 `views/PlayerView.vue` 的整页跳转形态（用户要求「播放页也变成浮窗」）。
 * 播放/选集/上下集由 `stores/player.ts` 驱动（解析分两种模式，见该 store 注释），
 * 真正的媒体元素交给 `MediaPlayer.vue`（artplayer + hls.js，含备选线路自动切换）。
 *
 * 挂在 MainLayout 根部 ⇒ 跨路由常驻、切换页面不断播。
 */
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { usePlayerStore } from '../stores/player';
import { useReaderStore } from '../stores/reader';
import MediaPlayer from './MediaPlayer.vue';
import { imgSrc } from '../utils/img';

const p = usePlayerStore();
const reader = useReaderStore();
/** 播放器自身报错（与 store 的解析错误分开显示，便于定位是「拿不到地址」还是「地址放不出来」） */
const playerErr = computed(() => p.err);

/**
 * 播放进度 → 观影历史 / 影视收藏（对齐 OmniFlow 的 `progressSec`/`durationSec`）。
 * 仅 `play` 模式（CMS/影视源）有此语义：`content` 模式（Legado 视频源）没有「整部影片」payload。
 * 节流在 `MediaPlayer` 内部做（≥4s 一次 + 暂停/播完强制补）。
 */
function onProgress(sec: number, dur: number): void {
  const s = p.session;
  if (!s || s.mode !== 'play' || !s.vodPayload) return;
  reader.recordProgress(s.sourceId, s.vodPayload, sec, dur);
}

/**
 * Esc 关闭。
 *
 * ⚠️ 只有**阅读浮层没开**时才关 —— `ReaderOverlay` 已经占用了 Esc（取消正文 / 关浮层），
 * 那边开着说明用户正在阅读链里（比如从目录跳到本浮窗），此时 Esc 应该先退阅读浮层。
 * 不抢键比「都能关」更符合直觉：一次 Esc 只做一件事。
 */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !p.open) return;
  if (document.querySelector('.se-mask')) return;
  e.preventDefault();
  p.close();
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div v-if="p.open && p.session" class="pl-mask" @click.self="p.close()">
    <div class="pl-panel">
      <div class="pl-head">
        <img
          v-if="p.session.cover" class="pl-cover"
          :src="imgSrc(p.session.cover, { sourceId: p.session.sourceId, cover: true })" alt=""
          @error="($event.target as HTMLImageElement).style.display = 'none'"
        />
        <div class="pl-titlewrap">
          <div class="pl-title">{{ p.session.title }}</div>
          <div class="pl-sub">
            <span v-if="p.cur" class="tag cy" :data-tip="p.cur.title">{{ p.cur.title }}</span>
            <span v-if="p.session.subtitle" class="tag">{{ p.session.subtitle }}</span>
            <span class="pl-idx">{{ p.session.index + 1 }} / {{ p.total }}</span>
          </div>
        </div>
        <span style="flex: 1"></span>
        <button class="btn mini" :disabled="!p.hasPrev" @click="p.prev()">‹ 上一集</button>
        <button class="btn mini" :disabled="!p.hasNext" @click="p.next()">下一集 ›</button>
        <button class="btn mini" :class="{ on: p.listOpen }" @click="p.listOpen = !p.listOpen">
          选集（{{ p.total }}）
        </button>
        <!-- ① 播放页的「刷新」= **重新解析当前这一集的播放地址**（用户 2026-09-27 要求与详情页隔离：
             详情页刷新重拉详情+选集，播放页刷新只重拉当前集的直链）。地址过期/线路抖时一键重试。 -->
        <button
          class="btn mini" :disabled="p.loading || !p.total"
          title="重新解析当前这一集的播放地址（不动选集与线路）" @click="p.playAt(p.session.index)"
        >{{ p.loading ? '⟳ 解析中…' : '↻ 刷新' }}</button>
        <button class="btn mini" @click="p.close()">关闭</button>
      </div>

      <div class="pl-body" :class="{ 'with-list': p.listOpen }">
        <div class="pl-stage">
          <MediaPlayer
            v-if="p.url"
            :key="p.url"
            :src="p.url"
            :alternatives="p.alternatives"
            :format="p.format"
            :source-id="p.session.sourceId"
            :referer="p.referer"
            @error="p.setError($event)"
            @progress="onProgress"
          />
          <div v-else class="pl-hint">
            <span v-if="p.loading">🔍 解析播放地址中…</span>
            <span v-else-if="p.err" class="err-text">{{ p.err }}</span>
            <span v-else class="err-text">未取到媒体地址</span>
          </div>
          <div v-if="p.url && playerErr" class="pl-err">{{ playerErr }}</div>
        </div>

        <!-- 选集侧栏（目录 → 播放列表） -->
        <div v-if="p.listOpen" class="pl-list">
          <div class="pl-list-head">选集（{{ p.total }}）</div>
          <!-- ② 长集名会被截断 ⇒ `data-tip` 悬停看全名（见 components/HoverTip.vue） -->
          <button
            v-for="(it, i) in p.session.items" :key="i"
            class="pl-li" :class="{ on: i === p.session.index }" :data-tip="it.title"
            @click="p.playAt(i)"
          >{{ it.title }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pl-mask {
  position: fixed; inset: 0; z-index: 1010;
  background: rgba(0, 0, 0, 0.62);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 4vh 16px;
}
.pl-panel {
  width: min(1100px, 100%); max-height: 92vh;
  display: flex; flex-direction: column;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: var(--r); box-shadow: var(--shadow);
  animation: fadein 0.18s ease;
}
.pl-head {
  display: flex; gap: 8px; align-items: center;
  padding: 10px 14px; border-bottom: 1px solid var(--border);
}
.pl-cover { width: 30px; height: 42px; object-fit: cover; border-radius: 5px; flex: none; background: var(--bg-3); }
.pl-titlewrap { min-width: 0; }
.pl-title { font-size: 14.5px; font-weight: 700; color: var(--text-0); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pl-sub { display: flex; gap: 6px; align-items: center; margin-top: 3px; flex-wrap: wrap; }
.pl-idx { font-size: 11.5px; color: var(--faint); font-family: var(--mono); }
.pl-body { display: flex; min-height: 0; flex: 1; }
.pl-stage { flex: 1; min-width: 0; padding: 12px 14px 14px; }
.pl-hint { display: flex; align-items: center; justify-content: center; min-height: 220px; font-size: 13px; color: var(--muted); }
.pl-err { margin-top: 8px; font-size: 12px; color: var(--red); line-height: 1.6; }
.pl-list {
  width: 240px; flex: none; border-left: 1px solid var(--border);
  overflow: auto; padding: 10px;
}
.pl-list-head { font-size: 12.5px; font-weight: 700; color: var(--text-0); padding: 2px 4px 8px; border-bottom: 1px solid var(--border); }
.pl-li {
  display: block; width: 100%; text-align: left; margin-top: 3px;
  padding: 7px 9px; border-radius: 7px; cursor: pointer;
  background: transparent; border: 1px solid transparent;
  color: var(--text-1); font-size: 12.5px; font-family: var(--font);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.pl-li:hover { background: var(--bg-3); color: var(--text-0); }
.pl-li.on { background: var(--brand-soft); border-color: var(--brand); color: #fff; }
.btn.on { background: var(--brand-soft); color: #fff; }
@media (max-width: 860px) {
  .pl-body { flex-direction: column; }
  .pl-list { width: auto; border-left: 0; border-top: 1px solid var(--border); max-height: 220px; }
}
</style>
