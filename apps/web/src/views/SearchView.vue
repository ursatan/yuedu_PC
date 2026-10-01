<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSearchStore } from '../stores/search';
import { useSourcesStore } from '../stores/sources';
import { useReaderStore } from '../stores/reader';
import { useVodStore } from '../stores/vod';

// 封面统一走服务端代理（防盗链 Referer + 源图片解密 + 动图原样透传）——见 utils/img.ts
import CoverImage from '../components/CoverImage.vue'; /* `#163` 封面统一出口 */
import { imgSrc } from '../utils/img';
import { itemAuthor, itemIdentity } from '../utils/list-item';
const route = useRoute();
const ss = useSearchStore();
const st = useSourcesStore();
const reader = useReaderStore();
const vod = useVodStore();

onMounted(() => {
  void st.loadMeta();
  const q = route.query.q as string;
  if (q && q !== ss.keyword && !ss.items.length) void ss.doSearch(q);
});
watch(() => route.query.q, (q) => {
  if (typeof q === 'string' && q && q !== ss.keyword && !ss.items.length) void ss.doSearch(q);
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
function openDetail(it: Record<string, unknown>) {
  if (String(it.kind) === 'video') {
    vod.openDetail({ sourceId: String(it.sourceId ?? ''), payload: it.payload ?? {}, title: String(it.title ?? ''), cover: it.cover ? String(it.cover) : undefined });
    return;
  }
  reader.openDetail(String(it.sourceId ?? ''), it);
}
function readFirst(it: Record<string, unknown>) {
  if (String(it.kind) === 'video') {
    openDetail(it);
    return;
  }
  void reader.readFirst(String(it.sourceId ?? ''), it);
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
        <label class="lim">范围
          <select v-model.number="ss.scanLimit">
            <option :value="12">12</option><option :value="20">20</option>
            <option :value="50">50</option><option :value="100">100</option>
          </select>
        </label>
        <label class="lim">并发
          <select v-model.number="ss.scanConcurrency">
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
        <span class="tag acc">本次将搜索 {{ scopedPool }} 源</span>
      </div>
      <div class="sr-meta">
        <span class="status">{{ ss.status || `候选源 ${st.eligible} 个（已启用且开搜索）` }}</span>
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

    <!-- 结果列表 -->
    <div v-if="!ss.items.length && !ss.searching" class="card empty">
      输入关键词开始聚合搜索。默认取前 {{ ss.scanLimit }} 个启用源并发 {{ ss.scanConcurrency }} 路。
    </div>
    <div v-else class="result-list">
      <div v-for="(it, i) in ss.items" :key="itemIdentity(it)" class="item-card">
        <!-- `#176`：`:key` 用内容身份而非下标 —— 换关键词/换源时列表整体替换，
             下标相同的节点会被复用 ⇒ 旧封面残留（另一半由 CoverImage 的 loading 态堵）。 -->
        <!-- `#163`：封面统一走 CoverImage。
             ⚠️ 作者取 `payload.author`（引擎 list 阶段写入），**不是 `it.author`** ——
             `UnifiedItem` 契约里没有 author 字段，传 `it.author` 恒为空串且**不报错**
             ⇒ 表现为「默认封面永远画不出作者」。见 `utils/list-item.ts` 的说明。 -->
        <CoverImage class="cover" :cover="String(it.cover ?? '')" :source-id="String(it.sourceId ?? '')" :title="String(it.title ?? '')" :author="itemAuthor(it)" :index="i" @click="openDetail(it)" />
        <div class="body">
          <div class="title" @click="openDetail(it)">{{ it.title }}</div>
          <div class="sub" v-if="it.subtitle">{{ it.subtitle }} · <span class="tag">{{ String(it.sourceId ?? '').slice(0, 32) }}</span></div>
          <div class="summary" v-if="it.summary">{{ it.summary }}</div>
          <div class="tag-row" v-if="Array.isArray(it.tags) && (it.tags as string[]).length">
            <span v-for="t in it.tags as string[]" :key="t" class="tag">{{ t }}</span>
          </div>
          <!-- 卡片底部浮现：详情 / 阅读（点击卡片或详情 → 详情页；阅读 → 首章） -->
          <div class="foot">
            <button class="btn sm" @click="openDetail(it)">详情</button>
            <button class="btn sm primary" @click="readFirst(it)">▶ {{ String(it.kind) === 'video' ? '播放' : '阅读' }}</button>
            <span class="tag" style="margin-left: auto">{{ String(it.kind ?? '') }}</span>
          </div>
        </div>
      </div>
    </div>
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
</style>
