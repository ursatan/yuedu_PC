<script setup lang="ts">
/**
 * MediaPlayer —— 通用媒体播放器（视频 / 音频 / HLS）。
 *
 * ## 为什么需要它（而不是继续用 `<video :src>`）
 *
 * 阅读浮层里原来对 `kind === 'video'` 直接渲染一个裸 `<video :src="…">`。这有两个问题：
 *
 * ① **Chromium 没有原生 HLS**。语料里 **10 个源**的正文/播放页返回 `.m3u8`，
 *    裸 `<video>` 拿到 m3u8 只会报 `no supported source`（错误信息完全看不出是格式问题）。
 *    必须用 hls.js 解封装 —— 本仓已有该依赖（`PlayerView.vue` 早在用）。
 * ② **直链排序是启发式的**。引擎按可信度给出 `url` + `alternatives`，但真实播放页上
 *    常有广告位/预告/多线路，**排序必然有取错的时候**。谁也无法在服务端判定「这条真能放」，
 *    只有媒体元素的 error 事件知道 —— 所以这里负责**按序换线路**。
 *
 * ## 防盗链 / CORS：三级「取址阶梯」
 *
 * 实测（页内 `fetch`，即受同源策略约束的真实环境）：m3u8 播放列表**可能被 CORS 拦**
 * （`Failed to fetch`），而分片/密钥常常能直连。于是本组件按**能直连就直连**排序，
 * 失败自动升级：**0 全直连 → 1 列表走代理 → 2 全走代理**（详见 `attempt` 的注释）。
 *
 * ⚠️ 列表一旦经代理，**相对地址必须补成绝对** —— hls.js 是按「它拿到的列表 URL」解析相对
 * 分片的，而那个 URL 现在是 `/api/proxy?u=…`，不补就会算出 `/api/proxy?u=…/seg1.ts` 这种
 * 垃圾地址（用户实测的 `levelParsingError`/`fragParsingError`/`fragLoadTimeOut` 就是这个形状）。
 * 服务端（`apps/server/src/hls.ts`）与**客户端**（本文件的 `rewriteRelativePlaylist`）
 * **各做一份**：客户端那份是为了不依赖服务端进程的版本（旧 bundle 也能播），两边规则必须一致。
 */
import Artplayer from 'artplayer';
import Hls from 'hls.js';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { imgSrc } from '../utils/img';

const props = defineProps<{
  /** 主直链（引擎 `media.url`） */
  src: string;
  /** 备选直链（引擎 `media.alternatives`）——主地址失败后按序尝试 */
  alternatives?: string[];
  format?: 'm3u8' | 'mp4' | 'audio' | 'unknown' | string;
  /** 源 id（走代理时用于带源头 Cookie/UA） */
  sourceId?: string;
  /** 显式 Referer（走代理时透传） */
  referer?: string;
}>();

const emit = defineEmits<{
  (e: 'error', msg: string): void;
  (e: 'ready'): void;
  /** 播放进度（秒）—— 上层落盘为影视库进度条 / 续播定位（见 reader.recordProgress） */
  (e: 'progress', sec: number, dur: number): void;
}>();

const shell = ref<HTMLDivElement | null>(null);
/**
 * `#684` **视频按内容比例自适应**（用户实测两张截图）：
 *
 * | 现象 | 原因 | 现在 |
 * |-|-|-|
 * | 面板钉 92vh 后，视频下方留一大块黑（截图 1） | `.mp-shell` 恒 `width:100%` + `aspect-ratio:16/9`，高度只由宽度算出，吃不满可用高度 | 先按可用**高度**算，宽度按比例跟随 |
 * | 窗口很扁时视频高度溢出面板（截图 2） | 同一个原因：宽度优先 ⇒ 高度超过 92vh | 宽高双向夹取，永不超出舞台 |
 *
 * 另外按用户要求给最小宽度 = 当前高度的 9/16：内容比 16:9 更「竖」时宽度不再缩成一条缝。
 */
const fitStyle = ref<Record<string, string>>({});
/** 内容的自然宽高比（`loadedmetadata` 后更新；未知时按 16:9） */
const nature = ref(16 / 9);

/**
 * 计算视频盒子：先按可用高度定高，宽度按比例跟随；超宽就把宽度收回到可用宽。
 *
 * 父容器用 `clientWidth/clientHeight` 拿**内容盒**；父容器没有确定高度时清空内联样式，
 * 回退到 CSS 默认（`width:100%` + 16:9），保持阅读浮层里的旧行为。
 */
function relayout(): void {
  const host = shell.value?.parentElement;
  if (!host) return;
  const availW = host.clientWidth;
  const availH = host.clientHeight;
  if (!availW || !availH) {
    fitStyle.value = {};
    return;
  }
  const ratio = nature.value > 0.1 ? nature.value : 16 / 9;
  let h = availH;
  let w = h * ratio;
  if (w > availW) {
    w = availW;
    h = w / ratio;
  }
  const minW = (h * 9) / 16;
  if (w < minW) {
    w = Math.min(minW, availW);
    h = w / ratio;
  }
  fitStyle.value = { width: `${Math.floor(w)}px`, height: `${Math.floor(h)}px`, 'aspect-ratio': 'auto' };
}

let ro: ResizeObserver | null = null;
function watchStage(): void {
  const host = shell.value?.parentElement;
  if (!host || typeof ResizeObserver === 'undefined') return;
  ro?.disconnect();
  ro = new ResizeObserver(() => relayout());
  ro.observe(host);
  relayout();
}
const errMsg = ref('');
/** 当前试到第几条候选（0 = 主地址） */
const tryIdx = ref(0);
let art: Artplayer | null = null;
let hls: Hls | null = null;

/**
 * 播放进度上报。
 * `timeupdate` 每秒触发约 4 次 —— **必须节流**（上层会写 localStorage，每次都写会卡顿）。
 * 暂停/播完时 `force` 补一次：否则「看到 03:20 就关掉」会丢掉最后那段进度。
 */
let lastProgAt = 0;
function reportProgress(force = false): void {
  if (!art) return;
  const d = Number(art.duration);
  const c = Number(art.currentTime);
  if (!(d > 0) || !Number.isFinite(c)) return;
  const now = Date.now();
  if (!force && now - lastProgAt < 4000) return;
  lastProgAt = now;
  emit('progress', c, d);
}

/** 候选表：主地址 + 备选（去重、去空） */
const candidates = computed(() => {
  const all = [props.src, ...(props.alternatives ?? [])].filter((u) => !!u);
  return [...new Set(all)];
});
const current = computed(() => candidates.value[tryIdx.value] ?? '');

/**
 * **取址策略阶梯**（0 → 1 → 2，失败自动升级）。
 *
 * 为什么要有阶梯（2026-09-26 用户实测三源 HLS 报错的根因）：
 * 影院链原先用 `views/PlayerView.vue` —— 它是 `hls.loadSource(原始URL)`，**全程直连**；
 * 浮窗化后统一走本组件，改成了「**m3u8 一律走代理**」，于是出现了两类回归：
 *   · 相对地址（master 多码率的子列表、相对分片）被解析到 **代理 URL** 下
 *     （`/api/proxy?u=…/2000kb/hls/index.m3u8`）⇒ `levelParsingError` / `fragParsingError`
 *     / `fragLoadTimeOut`（症状完全一致）；
 *   · 服务端若没做重写（旧进程），这个错就**必然**发生。
 *
 * 所以按「**能直连就直连**」排序，逐级升级，每级都有明确目的：
 *   · **0 全直连** —— 与旧 `PlayerView` 行为一致；相对地址由 hls.js **原生**按上游 URL 解析，
 *     最不容易错（也最省服务端资源）；
 *   · **1 列表走代理、子请求直连** —— 解决「播放列表被 CORS 拦」（实测麻豆的 m3u8 直连
 *     `Failed to fetch`，只有服务端能绕过）；
 *   · **2 全走代理** —— 解决「子请求也要防盗链头 / 也被 CORS 拦」。
 *
 * 每一级失败都只是**升级到下一级再试**，用户看到的是「自己好了」而不是一排英文错误。
 */
const attempt = ref(0);
/** 需要走代理的地址（`attempt >= 1` 时列表过代理；`props.referer` 时也必须过——浏览器设不了 Referer） */
const needProxyList = computed(() => attempt.value >= 1 || !!props.referer);
const proxyChildren = computed(() => attempt.value >= 2 || !!props.referer);
/** 交给播放器的地址 */
const playSrc = computed(() => {
  if (!needProxyList.value) return current.value;
  return imgSrc(current.value, { sourceId: props.sourceId, ...(props.referer ? { referer: props.referer } : {}) });
});

function isHls(u: string): boolean {
  if (props.format === 'm3u8') return true;
  return /\.m3u8(\?|#|$)/i.test(u) || /m3u8/i.test(u);
}

/**
 * **把播放列表里的相对地址补成绝对**（客户端版，基于**上游**播放列表 URL）。
 *
 * 为什么客户端也要做一份（不依赖服务端的 `apps/server/src/hls.ts`）：
 * 播放列表一旦经 `/api/proxy`，hls.js 就会把相对地址解析到**代理 URL** 下 ⇒ 必失败。
 * 服务端回传前会重写，但那要求**服务端进程是新版本** —— 用户实测正是踩在「服务端还在跑
 * 旧 bundle」上，症状就是 `levelParsingError`/`fragParsingError`。客户端自带一份后，
 * 无论服务端新旧都能播（服务端已重写过时这里是**幂等无操作**）。
 *
 * ⚠️ 与服务端 `rewriteHlsPlaylist` 是**同一套规则**，改一处必须改另一处
 * （回归锁：`apps/server/src/__tests__/hls-playlist.test.ts` 锁住规则本身）。
 */
function rewriteRelativePlaylist(text: string, base: string): string {
  const abs = (u: string): string => {
    const s = u.trim();
    if (!s || /^(https?:|data:|blob:)/i.test(s)) return u;
    try {
      return new URL(s, base).toString();
    } catch {
      return u;
    }
  };
  return text
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]*)"/gi, (_m, u: string) => `URI="${abs(u)}"`);
      return abs(t);
    })
    .join('\n');
}

/** 自取并重写后的播放列表 blob（销毁时要 revoke，否则泄漏） */
let playlistBlob: string | null = null;
function revokePlaylistBlob(): void {
  if (!playlistBlob) return;
  try {
    URL.revokeObjectURL(playlistBlob);
  } catch {
    /* 忽略 */
  }
  playlistBlob = null;
}

function destroy(): void {
  ro?.disconnect();
  ro = null;
  if (hls) {
    try {
      hls.destroy();
    } catch {
      /* 忽略 */
    }
    hls = null;
  }
  revokePlaylistBlob();
  if (art) {
    try {
      art.destroy();
    } catch {
      /* 忽略 */
    }
    art = null;
  }
}

/**
 * 失败处理：**先升级取址阶梯，再换候选线路**，都试完才把错误交给上层。
 *
 * 这是「服务端只给一个地址 ⇒ 取错就彻底放不了」+「相对地址/防盗链导致整条流挂掉」的解法。
 */
function fail(msg: string): void {
  if (attempt.value < 2) {
    attempt.value += 1;
    errMsg.value = `播放失败，正在改用「${attempt.value === 1 ? '列表经代理' : '全部经代理'}」重试…`;
    void mount();
    return;
  }
  if (tryIdx.value < candidates.value.length - 1) {
    tryIdx.value += 1;
    attempt.value = 0;
    errMsg.value = `该线路无法播放，已自动切换（${tryIdx.value + 1}/${candidates.value.length}）…`;
    void mount();
    return;
  }
  errMsg.value = msg;
  emit('error', msg);
}

function mount(): void {
  const container = shell.value;
  const u = playSrc.value;
  if (!container || !u) {
    if (!u) fail('没有可播放的媒体地址');
    return;
  }
  destroy();
  errMsg.value = '';
  watchStage();
  art = new Artplayer({
    container,
    url: u,
    type: isHls(current.value) ? 'm3u8' : 'mp4',
    volume: 0.8,
    autoplay: true,
    playbackRate: true,
    aspectRatio: true,
    setting: true,
    fullscreen: true,
    fullscreenWeb: true,
    pip: true,
    miniProgressBar: true,
    airplay: true,
    customType: {
      m3u8: (video: HTMLVideoElement, src: string) => {
        if (!Hls.isSupported()) {
          if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = src;
            return;
          }
          fail('当前浏览器不支持 m3u8（HLS）播放');
          return;
        }
        hls = new Hls(
          proxyChildren.value
            ? {
                /**
                 * 子请求（分片/密钥/子播放列表）也走代理（第 2 级）。
                 * 只改写**绝对地址**：相对地址的基址本应是上游播放列表所在目录，
                 * 而我们拿到的是「代理 URL」这一刻的地址 —— 相对地址已在上一步补成绝对
                 * （客户端 `rewriteRelativePlaylist` / 服务端 `rewriteHlsPlaylist`）。
                 */
                xhrSetup: (xhr, url) => {
                  if (!/^https?:\/\//i.test(url)) return;
                  xhr.open(
                    'GET',
                    imgSrc(url, { sourceId: props.sourceId, ...(props.referer ? { referer: props.referer } : {}) }),
                    true,
                  );
                },
              }
            : {},
        );
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data?.fatal) return;
          fail(`播放失败：${String(data.type)}/${String(data.details)}`);
        });
        // 第 0 级：直连 → 相对地址由 hls.js 原生按上游 URL 解析（最稳）
        if (attempt.value === 0) {
          hls.loadSource(src);
          hls.attachMedia(video);
          return;
        }
        // 第 1/2 级：列表已代理 ⇒ 自取 + 本地重写相对地址后再喂 hls.js
        void (async () => {
          try {
            const r = await fetch(src);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const fixed = rewriteRelativePlaylist(await r.text(), current.value);
            revokePlaylistBlob();
            playlistBlob = URL.createObjectURL(new Blob([fixed], { type: 'application/vnd.apple.mpegurl' }));
            hls?.loadSource(playlistBlob);
            if (hls && video) hls.attachMedia(video);
          } catch (e) {
            fail(`播放列表取不到：${String(e instanceof Error ? e.message : e).slice(0, 60)}`);
          }
        })();
      },
    },
  });
  // artplayer 的错误事件（非 HLS 路径：mp4 403/404、编码不支持等）
  art.on('error', () => fail('播放失败：地址无法加载或格式不支持'));
  art.on('ready', () => {
    /**
     * `#684` 拿到真实画面比例后重算盒子：竖屏短剧（9:16）与横屏（16:9）的盒子完全不同，
     * 只按 16:9 猜会在竖屏内容上留下一大块黑边。`loadedmetadata` 是唯一可靠的时点
     * （artplayer 的 ready 早于它，此时 videoWidth 还是 0）。
     */
    const v = art?.video;
    if (v) {
      const sync = (): void => {
        if (v.videoWidth > 0 && v.videoHeight > 0) {
          nature.value = v.videoWidth / v.videoHeight;
          relayout();
        }
      };
      v.addEventListener('loadedmetadata', sync);
      v.addEventListener('resize', sync);
      sync();
    }
    emit('ready');
  });
  // 播放进度上报（节流见 reportProgress；暂停/播完强制补一次，避免丢最后一段）
  art.on('video:timeupdate', () => reportProgress());
  art.on('video:pause', () => reportProgress(true));
  art.on('video:ended', () => reportProgress(true));
}

onMounted(() => void mount());
onBeforeUnmount(destroy);
// 换集/换章：候选与阶梯都从头开始（否则会「继承」上一集试到一半的状态）
watch(
  () => [props.src, props.format] as const,
  () => {
    tryIdx.value = 0;
    attempt.value = 0;
    void mount();
  },
);
</script>

<template>
  <div class="mp-shell" ref="shell" :style="fitStyle">
    <div v-if="errMsg" class="mp-err">{{ errMsg }}</div>
  </div>
</template>

<style scoped>
.mp-shell {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #000;
  border-radius: 10px;
  overflow: hidden;
}
/* 错误提示浮在画面上（artplayer 也会往容器里插 DOM，不能挤占布局） */
.mp-err {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  z-index: 2; max-width: 90%;
  color: var(--red); font-size: 12.5px; line-height: 1.6; text-align: center;
  background: rgba(0, 0, 0, 0.65); padding: 8px 12px; border-radius: 8px;
  pointer-events: none;
}
</style>
