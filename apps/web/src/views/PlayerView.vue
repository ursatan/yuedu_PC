<script setup lang="ts">
/**
 * PlayerView —— 播放页（复用 OmniFlow PlayerView 骨架）
 * artplayer + hls.js（m3u8）/ 原生（mp4）；对接 play 管道；选集侧栏 + 上/下一集
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import Artplayer from 'artplayer';
import Hls from 'hls.js';
import { runAction } from '../api';
import { useVodStore } from '../stores/vod';
import { useReaderStore } from '../stores/reader';

const router = useRouter();
const vod = useVodStore();
const reader = useReaderStore();

const shell = ref<HTMLDivElement | null>(null);
let art: Artplayer | null = null;
let hls: Hls | null = null;

const loading = ref(false);
const parsing = ref(false);
const errMsg = ref('');
const playUrl = ref('');

const s = computed(() => vod.play);
const curEp = computed(() => s.value?.episodes[s.value.index] ?? null);
const hasPrev = computed(() => (s.value?.index ?? 0) > 0);
const hasNext = computed(() => s.value ? s.value.index < s.value.episodes.length - 1 : false);

/** 解析播放直链：extra.playRaw = 选集 payload.raw（MacCMS 的集链接） */
async function resolveUrl(): Promise<string> {
  const ep = curEp.value;
  if (!s.value || !ep) throw new Error('没有选集');
  const payload = (ep.payload ?? {}) as Record<string, unknown>;
  const r = (await runAction(s.value.sourceId, 'play', {
    id: JSON.stringify(ep.payload ?? {}),
    extra: {
      playRaw: String(payload['raw'] ?? ''),
      from: String(payload['from'] ?? ''),
    },
  })) as { url?: string; format?: string };
  if (!r.url) throw new Error('play 未返回直链');
  return r.url;
}

function isM3u8(u: string): boolean {
  return /\.m3u8(\?|#|$)/i.test(u) || /m3u8/i.test(u);
}

function mountPlayer(url: string) {
  if (!shell.value) return;
  art?.destroy();
  art = null;
  hls?.destroy();
  hls = null;
  art = new Artplayer({
    container: shell.value,
    url,
    type: isM3u8(url) ? 'm3u8' : 'mp4',
    volume: 0.8,
    autoplay: true,
    flip: true,
    setting: true,
    fullscreen: true,
    fullscreenWeb: true,
    miniProgressBar: true,
    airplay: true,
    customType: {
      m3u8: (video: HTMLVideoElement, u: string) => {
        if (Hls.isSupported()) {
          hls?.destroy();
          hls = new Hls();
          hls.loadSource(u);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = u;
        } else {
          errMsg.value = '当前浏览器不支持 m3u8 播放';
        }
      },
    },
  });
}

async function startPlay() {
  if (!s.value || !curEp.value) return;
  loading.value = true;
  parsing.value = true;
  errMsg.value = '';
  try {
    playUrl.value = await resolveUrl();
    parsing.value = false;
    mountPlayer(playUrl.value);
    // 观影历史：更新到最后播放的选集
    reader.recordWatch(s.value.sourceId, s.value.vodPayload, s.value.title, s.value.cover, {
      title: curEp.value.title,
      payload: curEp.value.payload,
    });
  } catch (e) {
    errMsg.value = '播放失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    loading.value = false;
    parsing.value = false;
  }
}

function switchEp(i: number) {
  if (!s.value) return;
  const idx = Math.max(0, Math.min(s.value.episodes.length - 1, i));
  vod.openPlay({ ...s.value, index: idx });
}
function playPrev() { if (hasPrev.value) switchEp(s.value!.index - 1); }
function playNext() { if (hasNext.value) switchEp(s.value!.index + 1); }

onMounted(() => {
  if (!s.value) {
    void router.replace('/');
    return;
  }
  void startPlay();
});
watch(() => s.value?.index, () => { if (s.value) void startPlay(); });

onBeforeUnmount(() => {
  art?.destroy();
  art = null;
  hls?.destroy();
  hls = null;
});
</script>

<template>
  <div class="player-layout">
    <div v-if="!s" class="card empty">会话已失效——请从影视详情页进入。</div>

    <template v-else>
      <div class="player-main">
        <div class="player-shell" ref="shell">
          <div v-if="loading || parsing" class="pl-hint">🔍 {{ parsing ? '解析直链中…' : '缓冲中…' }}</div>
          <div v-if="errMsg" class="pl-hint err">{{ errMsg }}</div>
        </div>

        <!-- 元数据 + 操作 -->
        <div class="meta-row">
          <div style="min-width: 0">
            <h2 class="title">{{ s.title }} <span class="tag cy">{{ curEp?.title }}</span></h2>
            <div class="subtitle">
              <span v-if="playUrl" class="tag">{{ isM3u8(playUrl) ? 'm3u8' : 'mp4' }}</span>
              <span v-if="parsing" class="tag orange">解析中…</span>
              <span v-if="errMsg" class="tag red">{{ errMsg.slice(0, 40) }}</span>
            </div>
          </div>
          <div class="action-row">
            <button class="btn sm" :disabled="!hasPrev" @click="playPrev">‹ 上一集</button>
            <button class="btn sm" :disabled="!hasNext" @click="playNext">下一集 ›</button>
            <button class="btn sm" @click="router.back()">⇱ 返回详情</button>
          </div>
        </div>
      </div>

      <!-- 选集侧栏 -->
      <div class="player-side card">
        <div class="side-head">选集（{{ s.episodes.length }}）</div>
        <div class="ep-list">
          <button
            v-for="(ep, i) in s.episodes" :key="i"
            class="ep-item" :class="{ on: i === s.index }"
            @click="switchEp(i)"
          >{{ ep.title }}</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.player-layout { display: grid; grid-template-columns: 1fr 260px; gap: 16px; align-items: start; }
.player-main { min-width: 0; }
.player-shell {
  position: relative;
  aspect-ratio: 16 / 9;
  background: #000;
  border-radius: 12px;
  overflow: hidden;
  display: flex; align-items: center; justify-content: center;
}
.pl-hint { color: var(--muted); font-size: 13px; }
.pl-hint.err { color: var(--red); }
.meta-row { display: flex; align-items: flex-start; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
.title { margin: 0; font-size: 18px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.subtitle { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
.action-row { margin-left: auto; display: flex; gap: 8px; flex-wrap: wrap; }
.player-side { padding: 12px; max-height: calc(100vh - 140px); display: flex; flex-direction: column; }
.side-head { font-size: 13px; font-weight: 700; padding: 2px 6px 8px; border-bottom: 1px solid var(--border); }
.ep-list { overflow: auto; padding-top: 8px; display: flex; flex-direction: column; gap: 3px; }
.ep-item {
  text-align: left; padding: 8px 10px; border-radius: 7px;
  background: transparent; border: 1px solid transparent;
  color: var(--text-1); font-size: 12.5px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--font);
}
.ep-item:hover { background: var(--bg-3); color: var(--text-0); }
.ep-item.on { background: var(--brand-soft); border-color: var(--brand); color: #fff; }
@media (max-width: 1000px) {
  .player-layout { grid-template-columns: 1fr; }
  .player-side { max-height: 300px; }
}
</style>
