/**
 * 音频播放器全局状态（浮窗常驻播放的**唯一真源**）。
 *
 * 为什么必须放在 store、而不是某个组件的 `<audio>`：
 *   用户要求「迷你浮窗常驻」= 切路由（书院 → 书架 → 设置）时**不能停播**。
 *   若 `<audio>` 挂在某个视图/浮层组件里，组件一卸载元素就被回收 ⇒ 播放中断。
 *   因此这里持有**全应用唯一一个 `Audio` 实例**（pinia setup store 的 setup 只跑一次），
 *   组件只是它的「遥控器」。
 *
 * 与阅读链（`stores/reader.ts`）的关系：
 *   音频类书源（`bookSourceType=1` ⇒ detail.kind==='audio'）走的是**同一条**
 *   search→detail→toc→content 链路，只是 content 产出的不是文字而是媒体直链。
 *   所以「目录 → 播放列表」直接复用 detail 的 chapters；播放时按章节 payload
 *   调 `content` 取 `media.url`（引擎契约字段，见 UnifiedContent.media）。
 *
 * 媒体地址**一律走服务端代理**（`utils/img.ts` 的 imgSrc）：音频源几乎都带 Referer/UA
 * 防盗链，浏览器直连必 403；服务端 `/api/proxy` 已支持 Range 透传（拖进度必需）。
 */
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { runAction } from '../api';
import { imgSrc } from '../utils/img';
import { itemKey } from './reader';
import { toast } from '../toast';

export interface AudioChapter {
  title: string;
  payload: unknown;
  isVolume?: boolean;
}

interface ProgEntry {
  index: number;
  chapterUrl?: string;
  position: number;
  title?: string;
  updatedAt: number;
}
type ProgMap = Record<string, ProgEntry>;

const PROGRESS_KEY = 'yuedu-audio-progress';
const VOLUME_KEY = 'yuedu-audio-volume';
const RATE_KEY = 'yuedu-audio-rate';
/** 进度表最多保留多少本（超出按 updatedAt 淘汰，防止 localStorage 无限增长） */
const PROG_MAX = 200;
/** 进度落盘节流：`timeupdate` 每秒数次，不能每次都写 localStorage */
const SAVE_THROTTLE_MS = 5000;

/** 声音文件扩展名（正文段落里出现这种裸链时也认） */
const AUDIO_EXT_RE = /^https?:\/\/[^\s"'<>]+\.(m3u8|mp3|m4a|aac|flac|wav|ogg|opus|webm|mp4)(\?|#|$)/i;

function readJson<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '');
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export const useAudioStore = defineStore('audio', () => {
  // ---- 全应用唯一媒体元素 ----
  const el = new Audio();
  el.preload = 'metadata';
  /**
   * 把媒体元素挂进文档（`display:none`）。
   *
   * 为什么：WebKit 系（Safari / Electron 的某些版本）对**未插入文档**的 `Audio`
   * 实例存在播放限制（`play()` 静默失败）；挂载后行为与 `<audio>` 标签一致。
   * 挂在 `document.body` 上而不是组件里 —— 组件可能被路由卸载，元素不能跟着走
   * （见文件头「浮窗常驻」的说明）。
   */
  function ensureMounted(): void {
    if (typeof document === 'undefined' || el.isConnected) return;
    try {
      el.style.display = 'none';
      document.body.appendChild(el);
    } catch {
      /* 极端时序（body 尚未就绪）→ 下次调用再试 */
    }
  }

  const book = ref<{ sourceId: string; key: string; title: string; cover?: string; author?: string } | null>(null);
  const tracks = ref<AudioChapter[]>([]);
  const index = ref(-1);
  const playing = ref(false);
  const position = ref(0);
  const duration = ref(0);
  const mediaUrl = ref('');
  const loading = ref(false);
  const err = ref('');
  /** 浮窗收起为迷你条 */
  const minimized = ref(false);
  /** 浮窗整体隐藏（关闭后不再显示；`book` 仍在，进度保留） */
  const closed = ref(false);
  const listOpen = ref(false);
  const volume = ref(Math.min(1, Math.max(0, Number(localStorage.getItem(VOLUME_KEY) ?? 0.9) || 0.9)));
  const rate = ref(Number(localStorage.getItem(RATE_KEY) ?? 1) || 1);
  /** 定时关闭到期时间戳（0 = 未设置）与剩余秒数（仅供显示） */
  const sleepEndAt = ref(0);
  const sleepLeft = ref(0);

  const visible = computed(() => !!book.value && !closed.value);
  const cur = computed(() => tracks.value[index.value] ?? null);
  const hasPrev = computed(() => index.value > 0);
  const hasNext = computed(() => index.value >= 0 && index.value < tracks.value.length - 1);
  const progressPct = computed(() => (duration.value > 0 ? (position.value / duration.value) * 100 : 0));

  // ---- 进度持久化 ----
  function loadProg(): ProgMap {
    return readJson<ProgMap>(PROGRESS_KEY, {});
  }
  let lastSave = 0;
  function persist(force = false): void {
    const b = book.value;
    if (!b) return;
    if (!force && Date.now() - lastSave < SAVE_THROTTLE_MS) return;
    lastSave = Date.now();
    const m = loadProg();
    const p = (cur.value?.payload ?? {}) as { chapterUrl?: string };
    m[b.key] = {
      index: index.value,
      ...(p.chapterUrl ? { chapterUrl: p.chapterUrl } : {}),
      position: Number.isFinite(el.currentTime) ? el.currentTime : 0,
      ...(cur.value?.title ? { title: cur.value.title } : {}),
      updatedAt: Date.now(),
    };
    const ks = Object.keys(m);
    if (ks.length > PROG_MAX) {
      ks.sort((a, c) => (m[c]!.updatedAt || 0) - (m[a]!.updatedAt || 0));
      for (const k of ks.slice(PROG_MAX)) delete m[k];
    }
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(m));
    } catch {
      /* 配额满：进度丢失不影响播放 */
    }
  }
  /** 读取某本书的续播点（供 UI 显示「上次听到」） */
  function progressOf(sourceId: string, payload: unknown): ProgEntry | null {
    return loadProg()[itemKey(sourceId, payload)] ?? null;
  }

  // ---- 媒体地址解析（按章节 payload 调引擎 content）----
  /** 同一章节重复点播不再打网络（换书时清空） */
  let urlCache = new Map<string, string>();
  async function resolveUrl(sid: string, ch: AudioChapter): Promise<string> {
    const p = (ch.payload ?? {}) as Record<string, unknown>;
    const ck = `${sid}\u0000${String(p.chapterUrl ?? JSON.stringify(p))}`;
    const hit = urlCache.get(ck);
    if (hit) return hit;
    const r = (await runAction(sid, 'content', { id: JSON.stringify(p) })) as
      | { media?: { url?: string; headers?: Record<string, string> }; paragraphs?: string[] }
      | null;
    let u = r?.media?.url ?? '';
    // 兜底：媒体直链落在正文段落里（引擎 collectMediaCandidates 已尽量归到 media，
    // 这里再兜一层，避免「media 空但 paragraphs 第一段就是 mp3 地址」被漏掉）
    if (!u) {
      u = (r?.paragraphs ?? []).map((x) => String(x)).find((x) => AUDIO_EXT_RE.test(x)) ?? '';
    }
    if (!u) return '';
    const proxied = imgSrc(u, {
      sourceId: sid,
      ...(r?.media?.headers?.['Referer'] ? { referer: r.media.headers['Referer'] } : {}),
    });
    urlCache.set(ck, proxied);
    return proxied;
  }

  // ---- 播放控制 ----
  async function playAt(i: number, startAt = 0): Promise<void> {
    const b = book.value;
    const t = tracks.value[i];
    if (!b || !t) return;
    index.value = i;
    loading.value = true;
    err.value = '';
    ensureMounted();
    try {
      const u = await resolveUrl(b.sourceId, t);
      if (!u) throw new Error('未取到媒体地址');
      mediaUrl.value = u;
      // 换 src 会触发 load；先用一次性 loadedmetadata 钩子恢复播放位置
      if (startAt > 0) {
        const onMeta = (): void => {
          el.removeEventListener('loadedmetadata', onMeta);
          try {
            el.currentTime = startAt;
          } catch {
            /* seek 越界（续播点超过新文件时长）→ 从头播 */
          }
        };
        el.addEventListener('loadedmetadata', onMeta);
      }
      el.src = u;
      el.playbackRate = rate.value;
      el.volume = volume.value;
      await el.play();
      syncMediaSession();
      persist(true);
    } catch (e) {
      playing.value = false;
      const msg = String(e instanceof Error ? e.message : e);
      err.value = /NotAllowedError/i.test(msg) ? '浏览器拦截了自动播放：请点一下播放按钮' : '播放失败：' + msg.slice(0, 80);
    } finally {
      loading.value = false;
    }
  }

  /**
   * 打开一本书的播放列表。
   *
   * @param opts.startIdx 指定起始曲目；不给则**优先续播**（上次听到的章节，
   *        按 `chapterUrl` 定位 —— 目录顺序会变、索引会漂移，URL 最稳）
   */
  async function playBook(opts: {
    sourceId: string;
    payload: unknown;
    title: string;
    cover?: string;
    author?: string;
    chapters: AudioChapter[];
    startIdx?: number;
    /** 打开后是否自动开始（默认 true） */
    autoplay?: boolean;
  }): Promise<void> {
    const key = itemKey(opts.sourceId, opts.payload);
    const isNewBook = book.value?.key !== key;
    if (isNewBook) {
      urlCache = new Map();
      listOpen.value = false;
    }
    book.value = {
      sourceId: opts.sourceId,
      key,
      title: opts.title,
      ...(opts.cover ? { cover: opts.cover } : {}),
      ...(opts.author ? { author: opts.author } : {}),
    };
    closed.value = false;
    // 卷标题行没有正文/音频页 —— 与阅读器「跳过卷」一致
    tracks.value = opts.chapters.filter((c) => !c.isVolume);
    if (!tracks.value.length) {
      err.value = '该源没有可播放的章节';
      return;
    }
    let idx = opts.startIdx ?? -1;
    let pos = 0;
    if (idx < 0) {
      const saved = loadProg()[key];
      if (saved) {
        if (saved.chapterUrl) {
          const at = tracks.value.findIndex(
            (c) => (c.payload as { chapterUrl?: string } | undefined)?.chapterUrl === saved.chapterUrl,
          );
          if (at >= 0) idx = at;
        }
        if (idx < 0 && saved.index >= 0 && saved.index < tracks.value.length) idx = saved.index;
        // 续播位置只在「回到同一章节」时才用；换书/换章从头
        if (idx >= 0 && idx === saved.index) pos = saved.position || 0;
      }
    }
    if (idx < 0) idx = 0;
    if (opts.autoplay === false) {
      index.value = idx;
      return;
    }
    await playAt(idx, pos);
  }

  function play(): void {
    if (!book.value) return;
    // 列表还没选曲（例如先 openList 后直接点播放）→ 从第一首开始
    if (index.value < 0) {
      void playAt(0);
      return;
    }
    void el.play().catch((e: unknown) => {
      err.value = '播放失败：' + String(e instanceof Error ? e.message : e).slice(0, 80);
    });
  }
  function pause(): void {
    el.pause();
    persist(true);
  }
  function toggle(): void {
    if (el.paused) play();
    else pause();
  }
  function next(): void {
    if (hasNext.value) void playAt(index.value + 1);
    else {
      pause();
      position.value = 0;
    }
  }
  function prev(): void {
    // 与主流播放器一致：播放超过 3 秒时「上一首」先回到本曲开头
    if (el.currentTime > 3) {
      seek(0);
      return;
    }
    if (hasPrev.value) void playAt(index.value - 1);
  }
  function seek(t: number): void {
    try {
      el.currentTime = Math.max(0, Math.min(duration.value || Number.MAX_SAFE_INTEGER, t));
      position.value = el.currentTime;
      persist(true);
    } catch {
      /* 元数据未就绪时 seek 会被忽略 */
    }
  }
  function setVolume(v: number): void {
    volume.value = Math.min(1, Math.max(0, v));
    el.volume = volume.value;
    localStorage.setItem(VOLUME_KEY, String(volume.value));
  }
  function setRate(r: number): void {
    rate.value = r;
    el.playbackRate = r;
    localStorage.setItem(RATE_KEY, String(r));
  }

  // ---- 定时关闭 ----
  let sleepTimer: number | undefined;
  function setSleep(minutes: number): void {
    if (sleepTimer !== undefined) {
      clearInterval(sleepTimer);
      sleepTimer = undefined;
    }
    if (!minutes) {
      sleepEndAt.value = 0;
      sleepLeft.value = 0;
      return;
    }
    sleepEndAt.value = Date.now() + minutes * 60_000;
    sleepLeft.value = minutes * 60;
    sleepTimer = globalThis.setInterval(() => {
      const left = Math.max(0, Math.round((sleepEndAt.value - Date.now()) / 1000));
      sleepLeft.value = left;
      if (left <= 0) {
        pause();
        if (sleepTimer !== undefined) clearInterval(sleepTimer);
        sleepTimer = undefined;
        sleepEndAt.value = 0;
        toast('定时关闭：已暂停播放', 'info');
      }
    }, 1000);
  }

  // ---- 系统媒体键（Media Session）----
  function syncMediaSession(): void {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const b = book.value;
    const t = cur.value;
    try {
      ms.metadata = new MediaMetadata({
        title: t?.title ?? '音频',
        artist: b?.author || b?.title || '',
        album: b?.title ?? '',
        artwork: b?.cover
          ? [{ src: imgSrc(b.cover, { sourceId: b.sourceId, cover: true }), sizes: '512x512', type: 'image/jpeg' }]
          : [],
      });
      ms.setActionHandler('play', () => play());
      ms.setActionHandler('pause', () => pause());
      ms.setActionHandler('previoustrack', () => prev());
      ms.setActionHandler('nexttrack', () => next());
      ms.setActionHandler('seekto', (d) => {
        if (typeof d.seekTime === 'number') seek(d.seekTime);
      });
    } catch {
      /* 某些浏览器不支持全部 action，忽略 */
    }
  }

  // ---- `<audio>` 事件 → 状态（用户用系统媒体键操作时也要同步 UI）----
  el.addEventListener('play', () => {
    playing.value = true;
  });
  el.addEventListener('pause', () => {
    playing.value = false;
    persist(true);
  });
  el.addEventListener('timeupdate', () => {
    position.value = el.currentTime;
    if (Number.isFinite(el.duration)) duration.value = el.duration;
    persist();
    const ms = navigator.mediaSession;
    if (ms?.setPositionState && duration.value > 0) {
      try {
        ms.setPositionState({ duration: duration.value, position: Math.min(position.value, duration.value), playbackRate: rate.value });
      } catch {
        /* 位置状态只在有效 duration 下可设 */
      }
    }
  });
  el.addEventListener('loadedmetadata', () => {
    duration.value = Number.isFinite(el.duration) ? el.duration : 0;
    syncMediaSession();
  });
  el.addEventListener('ended', () => {
    // 连续播放：自动下一首；最后一首停住并把进度清零
    if (hasNext.value) next();
    else {
      playing.value = false;
      position.value = 0;
      persist(true);
    }
  });
  el.addEventListener('error', () => {
    if (!mediaUrl.value) return; // 清空 src 时的伪 error
    playing.value = false;
    err.value = '媒体加载失败（防盗链或地址已失效）';
  });

  /** 关闭浮窗：停止播放但**保留进度**（下次进同一本书可续播） */
  function close(): void {
    el.pause();
    persist(true);
    closed.value = true;
    listOpen.value = false;
    try {
      navigator.mediaSession?.setActionHandler('play', null);
      navigator.mediaSession?.setActionHandler('pause', null);
      navigator.mediaSession?.setActionHandler('previoustrack', null);
      navigator.mediaSession?.setActionHandler('nexttrack', null);
      navigator.mediaSession?.setActionHandler('seekto', null);
    } catch {
      /* 忽略 */
    }
  }

  return {
    // 状态
    book, tracks, index, playing, position, duration, mediaUrl, loading, err,
    minimized, closed, listOpen, volume, rate, sleepEndAt, sleepLeft,
    // 派生
    visible, cur, hasPrev, hasNext, progressPct,
    // 动作
    playBook, playAt, play, pause, toggle, next, prev, seek, setVolume, setRate,
    setSleep, close, progressOf, persist, syncMediaSession,
    /** 暴露媒体元素（组件/调试用；正常通过上面动作操作） */
    element: el,
  };
});
