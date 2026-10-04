<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSearchStore } from '../stores/search';
import { useSourcesStore } from '../stores/sources';
import { useReaderStore } from '../stores/reader';
import { useVodStore } from '../stores/vod';
import type { MergedHit, RawSearchItem, SourceHitRef } from '../utils/search-merge';

// 封面统一走服务端代理（防盗链 Referer + 源图片解密 + 动图原样透传）——见 utils/img.ts
import CoverImage from '../components/CoverImage.vue'; /* `#163` 封面统一出口 */
import { itemAuthor, itemIdentity } from '../utils/list-item';
const route = useRoute();
const ss = useSearchStore();
const st = useSourcesStore();
const reader = useReaderStore();
const vod = useVodStore();

onMounted(() => {
  void st.loadMeta();
  const q = route.query.q as string;
  if (q && q !== ss.keyword && !ss.viewHitCount) void ss.doSearch(q);
});
watch(() => route.query.q, (q) => {
  if (typeof q === 'string' && q && q !== ss.keyword && !ss.viewHitCount) void ss.doSearch(q);
});

// ---- 搜索范围：源类型 chips + 分组筛选，实时显示本次将搜索的源数 ----
const searchable = computed(() => st.sources.filter((s) => s.state.enabled && s.state.searchEnabled));
const kindChips = computed(() => {
  const m = new Map<string, number>();
  for (const s of searchable.value) m.set(s.kind, (m.get(s.kind) ?? 0) + 1);
  return [...m.entries()].map(([k, n]) => ({ key: k, n })).sort((a, b) => b.n - a.n);
});
const scopeGroups = computed(() => {
  const set = new Set<string>();
  for (const s of searchable.value) {
    if (ss.scopeKind !== 'all' && s.kind !== ss.scopeKind) continue;
    for (const g of String(s.group ?? '').split(/[,，&]/)) {
      const t = g.trim();
      if (t) set.add(t);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh'));
});
const scopedPool = computed(() => {
  let list = searchable.value;
  if (ss.scopeKind !== 'all') list = list.filter((s) => s.kind === ss.scopeKind);
  if (ss.scopeGroup) list = list.filter((s) => String(s.group ?? '').split(/[,，&]/).some((g) => g.trim() === ss.scopeGroup));
  return list.length;
});

/** 从归并引用组装「原始 item 形状」—— 详情/阅读入口复用同一份打开逻辑 */
function openRef(ref0: SourceHitRef, kind: string) {
  const it = { sourceId: ref0.sourceId, payload: ref0.payload, title: ref0.title, cover: ref0.cover, kind };
  if (kind === 'video') {
    vod.openDetail({ sourceId: ref0.sourceId, payload: ref0.payload, title: ref0.title, cover: ref0.cover });
    return;
  }
  reader.openDetail(ref0.sourceId, it);
}
function openMerged(hit: MergedHit, ref0?: SourceHitRef) {
  openRef(ref0 ?? hit.sources[0], hit.kind);
}
function openRaw(it: RawSearchItem) {
  const kind = String(it.kind ?? '');
  if (kind === 'video') {
    vod.openDetail({ sourceId: String(it.sourceId ?? ''), payload: it.payload ?? {}, title: String(it.title ?? ''), cover: it.cover ? String(it.cover) : undefined });
    return;
  }
  reader.openDetail(String(it.sourceId ?? ''), it);
}
function readFirst(it: RawSearchItem) {
  if (String(it.kind) === 'video') { openRaw(it); return; }
  void reader.readFirst(String(it.sourceId ?? ''), it);
}

/** 单源视图的原始 items（按页平铺，页内原样 —— 不跨页合并） */
const singleSrcPages = computed(() => {
  const sid = ss.viewSourceId;
  if (!sid) return [];
  return ss.perSrc[sid]?.pages ?? [];
});
const canLoadMore = computed(() => {
  const sid = ss.viewSourceId;
  if (!sid) return false;
  const scope = ss.perSrc[sid];
  return !!scope && !scope.noMore && scope.cursor >= 1 && !ss.busySourceIds.has(sid);
});

/** 源 chip 点击：idle → 懒加载；ok/dead → 切到该源视图；再点当前视图源 → 回聚合 */
function onSourceChip(id: string, status: string) {
  if (status === 'idle') { void ss.ensureSourceSearched(id); return; }
  ss.viewSourceId = ss.viewSourceId === id ? null : id;
}
</script>

<template>
  <div class="disc-layout">
    <div class="card main-card">
      <!-- 搜索栏 -->
      <div class="toolbar searchbar">
        <input
          v-model="ss.keyword"
          class="kw"
          :placeholder="ss.keyword ? `上次搜索：${ss.keyword}` : '输入书名 / 片名，Enter 发起跨源聚合搜索'"
          @keyup.enter="ss.doSearch()"
        />
        <label class="lim">首批源
          <select v-model.number="ss.initialPoolSize">
            <option :value="6">6</option><option :value="9">9</option>
            <option :value="12">12</option><option :value="20">20</option>
          </select>
        </label>
        <label class="lim">并发
          <select v-model.number="ss.concurrency">
            <option :value="2">2</option><option :value="4">4</option>
            <option :value="8">8</option><option :value="16">16</option>
          </select>
        </label>
        <button class="btn primary" :disabled="ss.searching" @click="ss.doSearch()">
          {{ ss.searching ? '⏳ 搜索中…' : '⌕ 聚合搜索' }}
        </button>
      </div>
      <!-- 搜索范围：源类型 + 分组 -->
      <div class="catbar" style="margin: 12px 0 0">
        <span class="cat-label">源类型</span>
        <div class="cat-chip" :class="{ on: ss.scopeKind === 'all' }" @click="ss.scopeKind = 'all'; ss.scopeGroup = ''">
          全部 <span class="n">{{ searchable.length }}</span>
        </div>
        <div
          v-for="k in kindChips" :key="k.key"
          class="cat-chip" :class="{ on: ss.scopeKind === k.key }"
          @click="ss.scopeKind = k.key; ss.scopeGroup = ''"
        >{{ st.kindIcon(k.key) }} {{ k.key }} <span class="n">{{ k.n }}</span></div>
        <select v-model="ss.scopeGroup" class="grp-sel" :disabled="ss.scopeKind === 'all' && !scopeGroups.length" title="在所选类型下按源分组二次筛选">
          <option value="">全部分组</option>
          <option v-for="g in scopeGroups" :key="g" :value="g">{{ g }}</option>
        </select>
        <span class="tag acc">本次候选 {{ scopedPool }} 源（首批 {{ Math.min(ss.initialPoolSize, scopedPool) }} · 其余点源名加载）</span>
      </div>
      <!-- `#273` 源 chips：状态着色；idle 点击懒加载；ok/dead 点击切单源视图 -->
      <div v-if="ss.candidates.length" class="sr-meta" style="margin-top: 8px">
        <div
          v-for="c in ss.sourceChips" :key="c.id"
          class="cat-chip src-chip" :class="'st-' + c.status"
          :title="c.name + '（' + c.status + '）'"
          @click="onSourceChip(c.id, c.status)"
        >
          <span class="dot"></span>{{ c.name.slice(0, 12) }}
          <span v-if="ss.sourceStatus[c.id]?.count" class="n">{{ ss.sourceStatus[c.id].count }}</span>
        </div>
        <div v-if="ss.viewSourceId" class="cat-chip on" @click="ss.viewSourceId = null">⧉ 回聚合视图</div>
      </div>
      <div class="sr-meta">
        <span class="status">{{ ss.status || `候选源 ${st.eligible} 个（已启用且开搜索）` }}</span>
        <span v-if="ss.elapsedMs" class="tag">{{ (ss.elapsedMs / 1000).toFixed(1) }}s</span>
        <span v-if="ss.scan" class="tag green">成功 {{ ss.scan.ok.length }}</span>
        <span v-if="ss.scan" class="tag red">失败 {{ Object.keys(ss.scan.failed).length }}</span>
        <button v-if="ss.scan && Object.keys(ss.scan.failed).length" class="btn mini ghost" @click="ss.failedOpen = !ss.failedOpen">
          {{ ss.failedOpen ? '收起失败' : '展开失败(' + Object.keys(ss.scan.failed).length + ')' }}
        </button>
      </div>
      <ul v-if="ss.failedOpen && ss.scan" class="fail-list">
        <li v-for="(reason, id) in ss.scan.failed" :key="id"><code>{{ id }}</code> → {{ reason }}</li>
      </ul>
    </div>

    <!-- 结果区 -->
    <div v-if="!ss.viewHitCount && !ss.searching" class="card empty">
      输入关键词开始聚合搜索。首批 {{ ss.initialPoolSize }} 个源并发，其余源点上方源名按需加载。
    </div>

    <!-- 聚合视图：同作品跨源合并为一张卡，卡内列出来源 -->
    <div v-else-if="!ss.viewSourceId" class="result-list">
      <div v-for="(hit, i) in ss.filteredHits" :key="hit.dedupId" class="item-card">
        <CoverImage class="cover" :cover="String(hit.cover ?? '')" :source-id="String(hit.sources[0]?.sourceId ?? '')" :title="hit.title" :index="i" @click="openMerged(hit)" />
        <div class="body">
          <div class="title" @click="openMerged(hit)">
            {{ hit.title }}
            <span class="tag acc" style="margin-left: 6px">{{ hit.sources.length }} 源</span>
          </div>
          <div class="summary" v-if="hit.summary">{{ hit.summary }}</div>
          <div class="tag-row" v-if="hit.tags.length">
            <span v-for="t in hit.tags" :key="t" class="tag">{{ t }}</span>
          </div>
          <!-- 来源列表：点源名直接以该源打开详情（当前会话内换源的前置入口） -->
          <div class="tag-row src-row">
            <button
              v-for="(r, ri) in hit.sources" :key="r.sourceId + '|' + ri"
              class="btn mini ghost src-btn" :title="r.title || r.sourceId"
              @click.stop="openRef(r, hit.kind)"
            >{{ (r.title || r.sourceId).slice(0, 16) }}</button>
          </div>
          <div class="foot">
            <button class="btn sm primary" @click="openMerged(hit)">▶ {{ hit.kind === 'video' ? '播放' : '阅读' }}</button>
            <span class="tag" style="margin-left: auto">{{ hit.kind }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 单源视图：该源结果按页平铺（原样，不合并）+ 翻页 -->
    <template v-else>
      <div class="result-list">
        <template v-for="(page, pi) in singleSrcPages" :key="pi">
          <div v-for="(it, oi) in page" :key="ss.viewSourceId + '|' + pi + '|' + oi" class="item-card">
            <CoverImage class="cover" :cover="String(it.cover ?? '')" :source-id="String(it.sourceId ?? '')" :title="String(it.title ?? '')" :author="itemAuthor(it)" :index="oi" @click="openRaw(it)" />
            <div class="body">
              <div class="title" @click="openRaw(it)">{{ it.title }}</div>
              <div class="sub" v-if="it.subtitle">{{ it.subtitle }}</div>
              <div class="summary" v-if="it.summary">{{ it.summary }}</div>
              <div class="tag-row" v-if="Array.isArray(it.tags) && (it.tags as string[]).length">
                <span v-for="t in it.tags as string[]" :key="t" class="tag">{{ t }}</span>
              </div>
              <div class="foot">
                <button class="btn sm" @click="openRaw(it)">详情</button>
                <button class="btn sm primary" @click="readFirst(it)">▶ {{ String(it.kind) === 'video' ? '播放' : '阅读' }}</button>
                <span class="tag" style="margin-left: auto">第 {{ pi + 1 }} 页</span>
              </div>
            </div>
          </div>
        </template>
      </div>
      <div class="card" style="text-align: center; padding: 10px">
        <span v-if="!canLoadMore" class="tag">没有更多了</span>
        <button v-else class="btn" :disabled="ss.busySourceIds.has(ss.viewSourceId)" @click="ss.loadMoreForSource(ss.viewSourceId)">
          {{ ss.busySourceIds.has(ss.viewSourceId) ? '⏳ 加载中…' : '加载下一页' }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.main-card { padding: 16px 18px; margin-bottom: 16px; }
.searchbar .kw { flex: 1; min-width: 240px; padding: 9px 14px; font-size: 13px; }
.grp-sel {
  background: var(--bg-3); color: var(--text);
  border: 1px solid var(--border); border-radius: 8px;
  padding: 5px 10px; font-size: 12px; outline: none; max-width: 200px;
}
.lim { font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 4px; }
.sr-meta { display: flex; gap: 8px; align-items: center; margin-top: 10px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
.fail-list { margin: 8px 0 0; padding-left: 18px; font-size: 12px; color: var(--danger); line-height: 1.7; }
.fail-list code { color: var(--gold); }
.result-list { display: flex; flex-direction: column; gap: 10px; }
.cover.ph { display: flex; flex-direction: column; justify-content: flex-end; padding: 8px; }
.cover.ph .t { font-size: 12px; font-weight: 800; text-shadow: 0 2px 6px rgba(0, 0, 0, 0.6); }
/* `#273` 源 chips 状态着色 */
.src-chip { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.src-chip .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); flex: none; }
.src-chip.st-ok .dot { background: var(--green, #22c55e); }
.src-chip.st-dead .dot { background: var(--danger, #ef4444); }
.src-chip.st-pending .dot { background: var(--gold, #d08700); animation: pulse 1s infinite alternate; }
.src-chip.st-idle { opacity: 0.65; }
.src-chip .n { color: var(--muted); font-size: 11px; }
@keyframes pulse { from { opacity: 0.4; } to { opacity: 1; } }
.src-row { margin-top: 4px; }
.src-btn { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
