<script setup lang="ts">
/**
 * `#287` **源搜索浮层**（源管理 / 发现页共用 —— 用户 2026-10-05：「搜索界面（浮层）…和发现页
 * 展示效果相同(复用)」）。
 *
 * ## 形态
 * 输入框 + 搜索按钮 + 结果封面卡片网格 + ⟳ 刷新（重新拉取搜索结果）。
 * 卡片 = 发现页同款：封面（悬浮浮现「ⓘ 详情 / ▶ 阅读·播放」）+ 下方三行信息
 * ①书名 ②作者（影视：分类）③最新章节（影视：最新集）—— 字段出处与发现页一致
 * （`payload.author` / `payload.lastChapter`，⚠️ 不是 `it.author`，见 `utils/list-item.ts`）。
 *
 * ## 搜索范围 = 调用方给的源白名单
 * 服务端 `/api/aggregate/search` 的 `sourceIds` 白名单（`#273`）。调用方决定范围：
 * · 源管理：当前筛选后的源列表（`shownSources`）；· 发现页：左栏当前筛选的源。
 * ★ 白名单**截前 30 个**（原换源搜索同口径 —— 几百个源全量跑要等几分钟；截前 30 个 =
 *  `#282` 排序后的列表头部）。范围在浮层标题行写明，不玩隐形截断。
 *
 * ## 归并
 * 结果按 dedupId 跨源合并（`utils/search-merge.ts` 纯函数，与搜索页同一份实现）——
 * 同一作品 30 个源命中只出一张卡，右上角标「N 源」。
 *
 * ## 会话隔离
 * 自己收 SSE 事件、本地归并，不碰 search store（与换源对话框同语义）。
 */
import { computed, ref, watch } from 'vue';
import { aggregateSearch } from '../api';
import { aggregatePerSrc, type MergedHit, type RawSearchItem } from '../utils/search-merge';
import { itemAuthor, itemLastChapter } from '../utils/list-item';
import CoverImage from './CoverImage.vue';
import { useReaderStore } from '../stores/reader';
import { useVodStore } from '../stores/vod';

const props = defineProps<{
  open: boolean;
  /** 搜索范围：源 id 白名单（调用方按当前页筛选给） */
  scopeIds: string[];
  /** 范围说明（标题行展示，如「当前筛选 12 源」） */
  scopeLabel?: string;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const reader = useReaderStore();
const vod = useVodStore();

const MAX_SRCS = 30;
const kw = ref('');
const loading = ref(false);
const bySrc = ref<Record<string, RawSearchItem[]>>({});
const status = ref('');
/** 会话内记住范围：重开弹窗不丢上次结果与关键词（换范围才重搜） */
const searched = ref(false);
const searchedIds = ref('');

const ids = computed(() => props.scopeIds.slice(0, MAX_SRCS));

const hits = computed<MergedHit[]>(() => aggregatePerSrc(bySrc.value));

watch(() => props.open, (open) => {
  if (open && searched.value && searchedIds.value !== ids.value.join(',')) {
    // 范围变了 ⇒ 旧结果口径不对，自动重搜
    void doSearch();
  }
});

async function doSearch(): Promise<void> {
  const k = kw.value.trim();
  if (!k || !ids.value.length) return;
  loading.value = true;
  status.value = '搜索中…';
  searched.value = true;
  searchedIds.value = ids.value.join(',');
  bySrc.value = {};
  try {
    await aggregateSearch(
      k,
      { sourceIds: ids.value, concurrency: 8 },
      (ev) => {
        if (ev.type === 'items') {
          const sid = String(ev.sourceId);
          bySrc.value[sid] = [...(bySrc.value[sid] ?? []), ...((ev.items ?? []) as RawSearchItem[])];
        } else if (ev.type === 'scan') {
          loading.value = false; // scan = 终态事件
          status.value = '';
        }
      },
    );
  } catch (e) {
    status.value = '搜索出错：' + String(e instanceof Error ? e.message : e);
  } finally {
    loading.value = false;
  }
}

/* ---------------- 卡片信息三行（与发现页同口径） ---------------- */
function tagsOf(it: RawSearchItem): string {
  return Array.isArray(it['tags']) ? (it['tags'] as unknown[]).map(String).join(' · ') : '';
}
function line2(it: RawSearchItem): string {
  if (String(it['kind']) === 'video') return tagsOf(it); // 影视 ②：分类
  const a = itemAuthor(it);
  if (a) return a;
  const sub = it['subtitle'] ? String(it['subtitle']).trim() : '';
  const l3 = line3(it);
  return sub && sub !== l3 ? sub : '';
}
function line3(it: RawSearchItem): string {
  if (String(it['kind']) === 'video') return it['subtitle'] ? String(it['subtitle']).trim() : ''; // 影视 ③：最新集
  return itemLastChapter(it);
}
/** 聚合卡的信息行取「第一个有数据的源」的原始条目（payload 里带 author/lastChapter） */
function firstRaw(hit: MergedHit): RawSearchItem {
  for (const r of hit.sources) {
    const arr = bySrc.value[r.sourceId];
    const it = arr?.find((x) => String(x['title'] ?? '') === r.title || String((x['payload'] as Record<string, unknown>)?.['bookUrl'] ?? '') === String((r.payload as Record<string, unknown>)?.['bookUrl'] ?? ''));
    if (it) return it;
  }
  return {};
}

/* ---------------- 打开详情 / 直接阅读（与搜索页同一套出口） ---------------- */
function openRef(r: MergedHit['sources'][number], kind: string): void {
  const it = { sourceId: r.sourceId, payload: r.payload, title: r.title, cover: r.cover, kind };
  if (kind === 'video') {
    vod.openDetail({ sourceId: r.sourceId, payload: r.payload, title: r.title, cover: r.cover });
    return;
  }
  reader.openDetail(r.sourceId, it);
}
function openMerged(hit: MergedHit, ref0?: MergedHit['sources'][number]): void {
  const r = ref0 ?? hit.sources[0];
  if (r) openRef(r, hit.kind);
}
function readMergedFirst(hit: MergedHit): void {
  const r = hit.sources[0];
  if (!r) return;
  if (hit.kind === 'video') { openRef(r, hit.kind); return; }
  void reader.readFirst(r.sourceId, { sourceId: r.sourceId, payload: r.payload, title: r.title, cover: r.cover, kind: hit.kind });
}
</script>

<template>
  <div v-if="open" class="mask" @click.self="emit('close')">
    <div class="dlg card">
      <div class="dlg-head">
        <b>⌕ 搜索</b>
        <span class="sub">{{ scopeLabel || `对 ${ids.length} 个源搜索` }}<template v-if="ids.length < scopeIds.length">（取列表前 {{ MAX_SRCS }} 个）</template></span>
        <button class="btn mini ghost" style="margin-left: auto" @click="emit('close')">✕</button>
      </div>

      <div class="ss-bar">
        <input
          v-model="kw"
          class="kw"
          placeholder="输入书名 / 片名，Enter 发起搜索"
          @keyup.enter="doSearch"
        />
        <button class="btn primary" :disabled="loading" @click="doSearch">{{ loading ? '⏳ 搜索中…' : '⌕ 搜索' }}</button>
        <button class="btn" :disabled="loading || !searched" title="重新拉取搜索结果" @click="doSearch">⟳ 刷新</button>
      </div>

      <div class="dlg-body">
        <div v-if="status" class="hint" :class="{ err: status.startsWith('搜索出错') }">{{ status }}</div>
        <div v-if="loading && !hits.length" class="hint">⏳ 正在搜索…</div>
        <div v-else-if="searched && !hits.length" class="hint">没有命中「{{ kw }}」。</div>
        <div v-else-if="!searched" class="hint">输入关键词开始搜索（范围：{{ scopeLabel || `${ids.length} 个源` }}）。</div>

        <!-- 结果网格：发现页同款封面卡片（悬浮 详情/阅读 + 三行信息） -->
        <div v-else class="poster-grid">
          <div v-for="(hit, i) in hits" :key="hit.dedupId" class="pcard">
            <div class="poster-wrap" @click="openMerged(hit)">
              <CoverImage
                class="poster"
                :cover="String(hit.cover ?? '')"
                :source-id="String(hit.sources[0]?.sourceId ?? '')"
                :title="hit.title"
                :author="line2(firstRaw(hit))"
                :index="i"
              />
              <div class="cover-actions">
                <button class="cover-btn ghost" @click.stop="openMerged(hit)">ⓘ 详情</button>
                <button class="cover-btn primary" @click.stop="readMergedFirst(hit)">
                  ▶ {{ hit.kind === 'video' ? '播放' : '阅读' }}
                </button>
              </div>
            </div>
            <div class="pc-title" :data-tip="hit.title" @click="openMerged(hit)">
              {{ hit.title }}
              <span v-if="hit.sources.length > 1" class="tag acc">{{ hit.sources.length }} 源</span>
            </div>
            <div class="pc-line2" :data-tip="line2(firstRaw(hit))">{{ line2(firstRaw(hit)) }}</div>
            <div class="pc-line3" :data-tip="line3(firstRaw(hit))">{{ line3(firstRaw(hit)) }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mask {
  position: fixed; inset: 0; z-index: 90;
  background: rgba(0, 0, 0, 0.55);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 6vh 16px; overflow: auto;
}
.dlg { width: min(920px, 96vw); display: flex; flex-direction: column; box-shadow: var(--shadow); }
.dlg-head {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 16px; border-bottom: 1px solid var(--border); font-size: 14px;
}
.dlg-head .sub { color: var(--muted); font-size: 12px; }
.ss-bar { display: flex; gap: 8px; align-items: center; padding: 10px 16px; border-bottom: 1px solid var(--border); }
.ss-bar .kw { flex: 1; padding: 8px 12px; font-size: 13px; }
.dlg-body { padding: 12px 16px; max-height: 68vh; overflow: auto; }
.hint { font-size: 12.5px; color: var(--muted); padding: 6px 0; }
.hint.err { color: var(--danger, #ef4444); }

/* 封面卡片网格（与发现页 .poster-grid 同构：多列自适应） */
.poster-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(108px, 1fr)); gap: 14px 12px; }
.pcard { min-width: 0; }
.poster-wrap { position: relative; cursor: pointer; }
.poster { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border-radius: 8px; display: block; background: var(--bg-2); }
.pc-title {
  margin-top: 6px; font-size: 12.5px; font-weight: 600; color: var(--text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer;
}
.pc-line2, .pc-line3 {
  font-size: 11.5px; color: var(--muted);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 悬浮操作条：与发现页 / 搜索页卡片同款（封面底部渐变条 + 双按钮） */
.cover-actions {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
  display: flex; gap: 6px; justify-content: center;
  padding: 22px 4px 6px; border-radius: 0 0 8px 8px;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.65));
  opacity: 0; transition: opacity 0.15s ease;
}
.poster-wrap:hover .cover-actions { opacity: 1; }
.cover-btn {
  flex: 1; max-width: 88px; padding: 4px 0; font-size: 11.5px;
  border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(20, 20, 20, 0.55); color: #fff; cursor: pointer;
}
.cover-btn.primary { background: var(--brand); border-color: var(--brand); color: #fff; }
</style>
