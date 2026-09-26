<script setup lang="ts">
/**
 * VDetailOverlay —— 影视**详情浮窗**（原 `views/VDetailView.vue` 的浮窗化）。
 *
 * 用户要求：「影院发现页 → 点击内容卡片 → **浮窗**详情页 → 点击播放（选集）→ **浮窗**播放页」，
 * 与书籍详情页→阅读页同一套交互。原实现是 `router.push('/v-detail')` 整页跳转，
 * 会把影院发现页顶掉（用户说的「内嵌页效果」）。
 *
 * 挂在 MainLayout 根部、显隐由 `stores/vod.ts` 的 `detailOpen` 控制，
 * 与 `ReaderOverlay` / `PlayerOverlay` / `AudioPlayer` 同一形态。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { runAction } from '../api';
import { useVodStore } from '../stores/vod';
import { usePlayerStore, type PlayItem } from '../stores/player';
import RichIntro from './RichIntro.vue';
import { useReaderStore, itemKey } from '../stores/reader';
import { imgSrc } from '../utils/img';

const vod = useVodStore();
const player = usePlayerStore();
const reader = useReaderStore();

const loading = ref(false);
const errMsg = ref('');
const detail = ref<{
  title?: string; cover?: string; subtitle?: string; summary?: string;
  tags?: string[]; meta?: Record<string, string>;
  chapters?: Array<{ title: string; payload: unknown }>;
} | null>(null);

const session = computed(() => vod.detail);
const episodes = computed(() => detail.value?.chapters ?? []);
// 收藏态按「源 + 影视标识」判定（按剧名会同名误判）
const inShelf = computed(() => {
  const s = session.value;
  return !!s && reader.hasInShelf(itemKey(s.sourceId, s.payload));
});

async function load(): Promise<void> {
  const s = session.value;
  if (!s) return;
  loading.value = true;
  errMsg.value = '';
  detail.value = null;
  try {
    const r = (await runAction(s.sourceId, 'detail', { id: JSON.stringify(s.payload ?? {}) })) as NonNullable<typeof detail.value>;
    detail.value = r;
    // 观影历史：详情打开即记录
    reader.recordWatch(s.sourceId, s.payload ?? {}, r.title ?? s.title, r.cover ?? s.cover);
    // 影视库「▶ 播放 / 续播」：详情到位后直接起播（按线路名 + 集标题定位，见 VodDetailSession.autoPlay）
    if (s.autoPlay) {
      const li = Math.max(0, lines.value.findIndex((l) => l.name === s.autoPlay?.line));
      const eps = lines.value[li]?.episodes ?? [];
      const ei = eps.findIndex((e) => e.title === s.autoPlay?.ep);
      playAt(li, ei < 0 ? 0 : ei);
    }
  } catch (e) {
    errMsg.value = '详情加载失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    loading.value = false;
  }
}

// 浮窗打开时加载（会话变了也重载）—— 不用 onMounted：组件常驻，只显隐
watch(
  () => [vod.detailOpen, session.value?.sourceId, session.value?.payload] as const,
  ([open]) => {
    if (open) void load();
  },
  { immediate: true },
);

// ---- 多线路分组（payload.from；m3u8 线路优先） ----
interface EpLine {
  name: string;
  isM3u8: boolean;
  episodes: PlayItem[];
}
const lines = computed<EpLine[]>(() => {
  const map = new Map<string, EpLine>();
  for (const ch of detail.value?.chapters ?? []) {
    const p = (ch.payload ?? {}) as Record<string, unknown>;
    const name = String(p['from'] ?? '默认线路');
    if (!map.has(name)) map.set(name, { name, isM3u8: /m3u8/i.test(name), episodes: [] });
    map.get(name)!.episodes.push({ title: ch.title, payload: ch.payload });
  }
  const list = [...map.values()];
  // m3u8 线路排最前，其余保持原顺序
  return list.sort((a, b) => Number(b.isM3u8) - Number(a.isM3u8));
});
const activeLine = ref(0);
const curLine = computed(() => lines.value[activeLine.value] ?? null);

/** 点选集 → 交给播放浮窗（不再跳整页） */
function playAt(lineIdx: number, epIdx = 0): void {
  const line = lines.value[lineIdx];
  const s = session.value;
  if (!line || !s) return;
  activeLine.value = lineIdx;
  player.openSession({
    mode: 'play',
    sourceId: s.sourceId,
    title: detail.value?.title ?? s.title,
    subtitle: line.name,
    ...((detail.value?.cover ?? s.cover) ? { cover: detail.value?.cover ?? s.cover } : {}),
    items: line.episodes,
    index: epIdx,
    vodPayload: s.payload ?? {},
  });
}
function toggleFav(): void {
  const s = session.value;
  if (!s) return;
  // 借用 reader 的书架逻辑（video 条目进影视收藏）
  reader.openDetail(s.sourceId, { payload: s.payload, title: s.title, cover: s.cover, kind: 'video' });
  setTimeout(() => reader.toggleShelf(), 0);
  setTimeout(() => reader.close(), 0);
}
function metaLine(): string {
  const m = detail.value?.meta ?? {};
  return Object.entries(m)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}：${v}`)
    .join(' · ');
}

/**
 * Esc 关闭 —— 与 `PlayerOverlay` 同一条规矩：**一次 Esc 只关最上面那一层**。
 * 播放浮窗（`.pl-mask`）开着时先让它关（用户从本浮窗点进播放，Esc 的自然预期是「退出播放」）；
 * 阅读浮层（`.se-mask`）更在它上面，同理让位。
 */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !vod.detailOpen) return;
  if (document.querySelector('.pl-mask') || document.querySelector('.se-mask')) return;
  e.preventDefault();
  vod.closeDetail();
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div v-if="vod.detailOpen && session" class="vd-mask" @click.self="vod.closeDetail()">
    <div class="vd-panel">
      <div class="vd-head">
        <strong>{{ detail?.title ?? session.title }}</strong>
        <span class="vd-kind" v-if="episodes.length">{{ episodes.length }} 集</span>
        <span style="flex: 1"></span>
        <button class="btn mini" @click="toggleFav()">{{ inShelf ? '★ 已收藏' : '☆ 收藏' }}</button>
        <button class="btn mini" @click="vod.closeDetail()">关闭</button>
      </div>

      <div class="vd-body">
        <div v-if="loading && !detail" class="empty">加载中…</div>
        <template v-else>
          <div v-if="errMsg" class="err-text" style="margin-bottom: 10px">{{ errMsg }}</div>

          <!-- Hero -->
          <div class="vd-hero">
            <div class="vd-poster" :class="{ ph: !detail?.cover }">
              <img
                v-if="detail?.cover" :src="imgSrc(detail.cover, { sourceId: session.sourceId, cover: true })" alt="" loading="lazy"
                @error="($event.target as HTMLImageElement).style.display = 'none'"
              />
              <div v-else class="vd-ph-in">
                <div class="t">{{ (detail?.title ?? session.title).slice(0, 2) }}</div>
                <div class="s">影视</div>
              </div>
            </div>
            <div class="vd-info">
              <h2 class="vd-title">
                {{ detail?.title ?? session.title }}
                <span class="tag" v-if="detail?.subtitle">{{ detail.subtitle }}</span>
              </h2>
              <div class="vd-meta" v-if="metaLine()">{{ metaLine() }}</div>
              <div class="tag-row" v-if="detail?.tags?.length">
                <span v-for="t in detail.tags" :key="t" class="tag">{{ t }}</span>
              </div>
              <RichIntro :text="detail?.summary" fallback="暂无简介。" />
              <div class="vd-act">
                <button class="btn primary" :disabled="!lines.length" @click="playAt(activeLine, 0)">
                  ▶ 播放{{ curLine ? `（${curLine.name}）` : '' }}
                </button>
              </div>
            </div>
          </div>

          <!-- 线路 + 选集 -->
          <div class="vd-sec-head">
            <h3>选集</h3>
            <span class="sub">{{ episodes.length }} 集 · {{ lines.length }} 条线路 · 点选集直接开始播放</span>
          </div>
          <div v-if="lines.length > 1" class="vd-lines">
            <span class="vd-line-label">线路</span>
            <button
              v-for="(ln, li) in lines" :key="ln.name"
              class="vd-chip" :class="{ on: activeLine === li }"
              @click="activeLine = li"
            >{{ ln.isM3u8 ? '⚡ ' : '' }}{{ ln.name }} <span class="n">{{ ln.episodes.length }}集</span></button>
          </div>
          <div v-if="curLine?.episodes.length" class="vd-eps">
            <button v-for="(ep, i) in curLine.episodes" :key="i" class="vd-ep" @click="playAt(activeLine, i)">{{ ep.title }}</button>
          </div>
          <div v-else-if="!loading" class="err-text">没有解析到选集——该源可能未返回播放列表。</div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vd-mask {
  position: fixed; inset: 0; z-index: 1005;
  background: rgba(0, 0, 0, 0.6);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 4vh 16px;
}
.vd-panel {
  width: min(960px, 100%); max-height: 92vh;
  display: flex; flex-direction: column;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: var(--r); box-shadow: var(--shadow);
  animation: fadein 0.18s ease;
}
.vd-head { display: flex; gap: 8px; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--border); }
.vd-head strong { font-size: 15px; }
.vd-kind { font-size: 12px; color: var(--muted); }
.vd-body { padding: 14px 18px; overflow: auto; }
.vd-hero { display: flex; gap: 18px; }
.vd-poster {
  width: 170px; aspect-ratio: 2 / 3; flex-shrink: 0;
  border-radius: 10px; overflow: hidden; background: var(--bg-3);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}
.vd-poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.vd-poster.ph { display: flex; align-items: center; justify-content: center; }
.vd-ph-in .t { font-size: 38px; font-weight: 800; color: var(--text-0); }
.vd-ph-in .s { font-size: 12px; color: var(--muted); text-align: center; }
.vd-info { flex: 1; min-width: 0; }
.vd-title { margin: 0 0 8px; font-size: 19px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vd-meta { font-size: 12.5px; color: var(--muted); line-height: 1.8; }
.vd-act { display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
.vd-sec-head { display: flex; align-items: baseline; gap: 10px; margin: 18px 0 8px; }
.vd-sec-head h3 { margin: 0; font-size: 15px; }
.vd-lines { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.vd-line-label { font-size: 12px; color: var(--muted); }
.vd-chip {
  padding: 4px 9px; border-radius: 999px; cursor: pointer;
  background: var(--bg-2); border: 1px solid var(--border);
  color: var(--text-1); font-size: 12px; font-family: var(--font);
}
.vd-chip .n { color: var(--faint); font-size: 11px; }
.vd-chip.on { background: var(--brand-soft); border-color: var(--brand); color: #fff; }
.vd-eps { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
.vd-ep {
  padding: 9px 10px; border-radius: 8px;
  background: var(--bg-1); border: 1px solid var(--border);
  color: var(--text-1); font-size: 12.5px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--font);
}
.vd-ep:hover { border-color: var(--brand); color: #fff; background: var(--brand-soft); }
@media (max-width: 760px) {
  .vd-hero { flex-direction: column; }
  .vd-poster { width: 140px; }
}
</style>
