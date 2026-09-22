<script setup lang="ts">
/**
 * VDetailView —— 影视详情页（复用 OmniFlow VideoDetailView 骨架）
 * hero（封面 + 信息 + 简介）+ 选集网格 → 点选集进播放页
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { runAction } from '../api';
import { useVodStore } from '../stores/vod';
import RichIntro from '../components/RichIntro.vue';
import { useReaderStore, itemKey } from '../stores/reader';

const router = useRouter();
const vod = useVodStore();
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
// 收藏态按「源 + 影视标识」判定（原来按剧名，同名剧会互相误判）
const inShelf = computed(() => {
  const s = session.value;
  return !!s && reader.hasInShelf(itemKey(s.sourceId, s.payload));
});

onMounted(async () => {
  const s = session.value;
  if (!s) {
    void router.replace('/');
    return;
  }
  loading.value = true;
  errMsg.value = '';
  try {
    const r = (await runAction(s.sourceId, 'detail', { id: JSON.stringify(s.payload ?? {}) })) as NonNullable<typeof detail.value>;
    detail.value = r;
    // 观影历史：详情打开即记录
    reader.recordWatch(s.sourceId, s.payload ?? {}, r.title ?? s.title, r.cover ?? s.cover);
  } catch (e) {
    errMsg.value = '详情加载失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    loading.value = false;
  }
});

// ---- 多线路分组（payload.from；m3u8 线路优先） ----
interface EpLine {
  name: string;
  isM3u8: boolean;
  episodes: Array<{ title: string; payload: unknown }>;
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

function playAt(lineIdx: number, epIdx = 0) {
  const line = lines.value[lineIdx];
  if (!line || !session.value) return;
  activeLine.value = lineIdx;
  vod.openPlay({
    sourceId: session.value.sourceId,
    title: detail.value?.title ?? session.value.title,
    cover: detail.value?.cover ?? session.value.cover,
    episodes: line.episodes,
    index: epIdx,
    vodPayload: session.value.payload ?? {},
  });
  void router.push('/player');
}
function toggleFav() {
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
</script>

<template>
  <div class="vd">
    <div v-if="!session" class="card empty">会话已失效——请从影院/搜索重新进入。</div>

    <template v-else>
      <!-- 骨架 -->
      <template v-if="loading && !detail">
        <div class="card" style="padding: 18px; display: flex; gap: 18px">
          <div class="sk poster-sk"></div>
          <div style="flex: 1">
            <div class="sk line-sk" style="width: 40%"></div>
            <div class="sk line-sk" style="width: 70%"></div>
            <div class="sk line-sk" style="width: 90%"></div>
          </div>
        </div>
      </template>

      <template v-else>
        <!-- Hero -->
        <div class="card hero">
          <div class="poster" :class="{ ph: !detail?.cover }">
            <img
              v-if="detail?.cover" :src="detail.cover" alt="" loading="lazy"
              @error="($event.target as HTMLImageElement).style.display = 'none'"
            />
            <div v-else class="ph-in">
              <div class="t">{{ (detail?.title ?? session.title).slice(0, 2) }}</div>
              <div class="s">影视</div>
            </div>
          </div>
          <div class="info">
            <h2>{{ detail?.title ?? session.title }}
              <span class="tag cy" v-if="episodes.length">{{ episodes.length }} 集</span>
              <span class="tag" v-if="detail?.subtitle">{{ detail.subtitle }}</span>
            </h2>
            <div class="meta-line" v-if="metaLine()">{{ metaLine() }}</div>
            <div class="tag-row" v-if="detail?.tags?.length">
              <span v-for="t in detail.tags" :key="t" class="tag">{{ t }}</span>
            </div>
            <RichIntro :text="detail?.summary" fallback="暂无简介。" />
            <div class="act-row">
              <button class="btn primary" :disabled="!lines.length" @click="playAt(activeLine, 0)">▶ 播放{{ curLine ? `（${curLine.name}）` : '' }}</button>
              <button class="btn" @click="toggleFav">{{ inShelf ? '★ 已收藏' : '☆ 收藏' }}</button>
              <button class="btn ghost" @click="router.back()">← 返回</button>
            </div>
          </div>
        </div>

        <div v-if="errMsg" class="card err-text" style="padding: 10px 14px; margin-top: 14px">{{ errMsg }}</div>

        <!-- 线路 + 选集 -->
        <div class="sec-head" style="margin-top: 20px">
          <h2>选集</h2>
          <span class="sub">{{ episodes.length }} 集 · {{ lines.length }} 条线路 · 点选集进入播放页</span>
        </div>
        <div v-if="lines.length > 1" class="catbar">
          <span class="cat-label">线路</span>
          <div
            v-for="(ln, li) in lines" :key="ln.name"
            class="cat-chip" :class="{ on: activeLine === li }"
            @click="activeLine = li"
          >{{ ln.isM3u8 ? '⚡ ' : '' }}{{ ln.name }} <span class="n">{{ ln.episodes.length }}集</span></div>
        </div>
        <div v-if="curLine?.episodes.length" class="ep-grid">
          <button v-for="(ep, i) in curLine.episodes" :key="i" class="ep-btn" @click="playAt(activeLine, i)">{{ ep.title }}</button>
        </div>
        <div v-else-if="!loading" class="card empty">没有解析到选集——该源可能未返回播放列表。</div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.sk { background: linear-gradient(90deg, var(--bg-2), var(--bg-3), var(--bg-2)); border-radius: 8px; animation: fadein 0.6s infinite alternate; }
.poster-sk { width: 180px; height: 252px; flex-shrink: 0; }
.line-sk { height: 16px; margin-bottom: 12px; }
.hero { display: flex; gap: 20px; padding: 20px; }
.hero .poster {
  width: 190px; aspect-ratio: 2 / 3; flex-shrink: 0;
  border-radius: 12px; overflow: hidden; background: var(--bg-3);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}
.hero .poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.hero .poster.ph { display: flex; align-items: center; justify-content: center; }
.ph-in .t { font-size: 42px; font-weight: 800; color: var(--text-0); }
.ph-in .s { font-size: 12px; color: var(--muted); text-align: center; }
.info { flex: 1; min-width: 0; }
.info h2 { margin: 0 0 8px; font-size: 20px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.meta-line { font-size: 12.5px; color: var(--muted); line-height: 1.8; }
.desc { font-size: 13px; color: var(--text-1); line-height: 1.8; margin-top: 10px; white-space: pre-wrap; }
.act-row { display: flex; gap: 10px; margin-top: 16px; flex-wrap: wrap; }
.ep-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
.ep-btn {
  padding: 9px 10px; border-radius: 8px;
  background: var(--bg-1); border: 1px solid var(--border);
  color: var(--text-1); font-size: 12.5px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--font);
}
.ep-btn:hover { border-color: var(--brand); color: #fff; background: var(--brand-soft); }
@media (max-width: 760px) {
  .hero { flex-direction: column; }
  .hero .poster { width: 150px; }
}
</style>
