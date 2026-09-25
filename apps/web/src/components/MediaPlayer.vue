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
 * ## 防盗链 / CORS：谁要过服务端代理
 *
 * 实测（2026-09-25，**页内** `fetch`，即受同源策略约束的真实环境）：
 *   · m3u8 播放列表**直连被 CORS 拦掉**（`Failed to fetch`）；
 *   · 分片（`.ts`）与 AES 密钥直连都是 **HTTP 200**。
 * ⇒ **播放列表必须过代理**（浏览器无法绕过 CORS，只有服务端能），
 *   而分片/密钥能直连就直连（数量多、体积大，走代理会吃满网络护栏）。
 *   只有当源**声明了必须带的头**（如 `Referer`，浏览器设不了）时，子请求才一并代理。
 *
 * 另外，代理回传播放列表前会**把相对地址改写成绝对**（服务端 `rewriteHlsPlaylist`）：
 * hls.js 是按「它拿到的列表 URL」解析相对分片的，而那个 URL 现在是 `/api/proxy?u=…`，
 * 不重写就会算出 `/api/proxy?u=…/seg1.ts` 这种垃圾地址。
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
}>();

const shell = ref<HTMLDivElement | null>(null);
const errMsg = ref('');
/** 当前试到第几条候选（0 = 主地址） */
const tryIdx = ref(0);
let art: Artplayer | null = null;
let hls: Hls | null = null;

/** 候选表：主地址 + 备选（去重、去空） */
const candidates = computed(() => {
  const all = [props.src, ...(props.alternatives ?? [])].filter((u) => !!u);
  return [...new Set(all)];
});
const current = computed(() => candidates.value[tryIdx.value] ?? '');
/**
 * **子请求**（分片 / 密钥 / 子播放列表）是否需要走代理：仅当源声明了防盗链头。
 *
 * 为什么不一律代理：分片体积大、数量多（一集几十到几百个请求），走代理会吃满
 * 服务端的网络护栏（并发 6 / 单主机 2 / 体积上限），还可能撞上传体积截断。
 * 实测该 CDN 的分片与密钥**直连可用**（HTTP 200），能直连就直连。
 */
const proxyChildren = computed(() => !!props.referer);
/**
 * 交给播放器的地址。**m3u8 播放列表一律走服务端代理** ——
 * 实测（2026-09-25，页内 `fetch`）：m3u8 直连被 **CORS 拦掉**（`Failed to fetch`），
 * 而分片/密钥直连是 200。CORS 只有服务端能绕过 ⇒ 播放列表必须过代理。
 * 代理由服务端把列表里的相对地址改写为绝对（见 `rewriteHlsPlaylist`），
 * 否则相对分片会被 hls.js 相对「代理 URL」解析成垃圾地址。
 */
const playSrc = computed(() => {
  const needProxyList = isHls(current.value) || !!props.referer;
  return needProxyList
    ? imgSrc(current.value, { sourceId: props.sourceId, ...(props.referer ? { referer: props.referer } : {}) })
    : current.value;
});

function isHls(u: string): boolean {
  if (props.format === 'm3u8') return true;
  return /\.m3u8(\?|#|$)/i.test(u) || /m3u8/i.test(u);
}

function destroy(): void {
  if (hls) {
    try {
      hls.destroy();
    } catch {
      /* 忽略 */
    }
    hls = null;
  }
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
 * 失败处理：**还有候选就换下一条**，否则才把错误交给上层。
 * 这是「服务端只给一个地址 ⇒ 取错就彻底放不了」的解法。
 */
function fail(msg: string): void {
  if (tryIdx.value < candidates.value.length - 1) {
    tryIdx.value += 1;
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
        if (Hls.isSupported()) {
          hls = new Hls(
            proxyChildren.value
              ? {
                  /**
                   * 子请求（分片/密钥/子播放列表）也走代理。
                   * ⚠️ 只改写**绝对地址**：相对地址的基址本应是上游播放列表所在目录，
                   * 而我们拿到的是「代理 URL」这一刻的地址，改写会算出错误路径 ——
                   * 相对地址已由**服务端**在回传播放列表时补成绝对（见 `rewriteHlsPlaylist`），
                   * 所以这里只可能是绝对地址。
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
          hls.loadSource(src);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = src;
        } else {
          fail('当前浏览器不支持 m3u8（HLS）播放');
        }
      },
    },
  });
  // artplayer 的错误事件（非 HLS 路径：mp4 403/404、编码不支持等）
  art.on('error', () => fail('播放失败：地址无法加载或格式不支持'));
  art.on('ready', () => emit('ready'));
}

onMounted(() => void mount());
onBeforeUnmount(destroy);
// 换集/换章：候选表从头开始（否则会「继承」上一集试到一半的序号）
watch(
  () => [props.src, props.format] as const,
  () => {
    tryIdx.value = 0;
    void mount();
  },
);
</script>

<template>
  <div class="mp-shell" ref="shell">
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
