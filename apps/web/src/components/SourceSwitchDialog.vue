<script setup lang="ts">
/**
 * `#274` **换源对话框**（参考 OmniFlow `SourceSwitchDialog.vue`，结构适配本仓）。
 *
 * ## 与全局搜索的关系 —— **会话隔离**
 * 自己收 SSE 事件、本地 `bySrc` 归并，**不碰** search store 的任何状态
 * （OmniFlow `runSearchScoped` 同语义：弹窗搜索不污染全局搜索会话）。
 *
 * ## 限定同类源
 * `kinds: [kind]` 只搜当前类型（book/video 互不串源）—— 换源必须换到「能打开同一种详情」的源。
 *
 * ## 结果卡
 * 按 dedupId 归并（`utils/search-merge.ts`，与搜索页同一份实现）；每卡列出
 * `hit.sources`（同作品在不同源的条目），**当前源禁用并标「（当前）」**。
 * 选中只 emit —— 换源执行（书架双写 + 章节名定位续读）在 `reader.switchBookSource`。
 */
import { computed, ref, watch } from 'vue';
import { aggregateSearch } from '../api';
import { aggregatePerSrc, type MergedHit, type RawSearchItem } from '../utils/search-merge';

const props = defineProps<{
  open: boolean;
  /** 当前书类型（'book' | 'video'）—— 只搜同类源 */
  kind: string;
  currentSourceId: string;
  /** 用当前书的标题做关键词 */
  keyword: string;
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'pick', payload: { sourceId: string; payload: unknown; title: string }): void;
}>();

const loading = ref(false);
const bySrc = ref<Record<string, RawSearchItem[]>>({});
/** 首次打开才开始搜（会话内保留结果，重开不重搜） */
const searched = ref(false);

/**
 * ★ **item kind → 引擎 kind 映射**：服务端聚合搜索按**源**过滤，而源的 kind 是**引擎名**
 * （'demo' / 'legado' / 'maccms' —— 实测 `/api/sources`），不是 item 的 'book'/'video'。
 * ⚠️ 直接传 `kinds:['book']` 会过滤成空池 ⇒「没有其它源的版本」恒出现。
 */
const ENGINE_KINDS_BY_ITEM: Record<string, string[]> = {
  book: ['legado', 'demo'],
  video: ['maccms', 'demo'],
};

const hits = computed<MergedHit[]>(() => aggregatePerSrc(bySrc.value));
/** 排除「只有当前源」的卡 —— 换不出别的源，列表里没意义 */
const switchable = computed(() => hits.value.filter((h) => h.sources.some((s) => s.sourceId !== props.currentSourceId)));

watch(() => props.open, (open) => {
  if (open && !searched.value) void doSearch();
});

async function doSearch(): Promise<void> {
  if (!props.keyword.trim()) return;
  loading.value = true;
  searched.value = true;
  bySrc.value = {};
  try {
    await aggregateSearch(
      props.keyword.trim(),
      // ★ limit：只搜同类**前 30 个**启用源 —— 用户库可能几百个源，全量跑要等几分钟；
      //   原 `openSwitch` 实现就是 limit 20，这里取 30 并在 UI 写明范围（渐进渲染，坏源不阻塞已到的结果）
      { kinds: ENGINE_KINDS_BY_ITEM[props.kind] ?? [props.kind], limit: 30, concurrency: 8 },
      (ev) => {
        if (ev.type === 'items') {
          const sid = String(ev.sourceId);
          bySrc.value[sid] = [...(bySrc.value[sid] ?? []), ...((ev.items ?? []) as RawSearchItem[])];
        } else if (ev.type === 'scan') {
          loading.value = false; // scan = 终态事件
        }
      },
    );
  } finally {
    loading.value = false;
  }
}

function pick(hit: MergedHit, ref0: MergedHit['sources'][number]): void {
  emit('pick', { sourceId: ref0.sourceId, payload: ref0.payload, title: ref0.title || hit.title });
}
</script>

<template>
  <div v-if="open" class="mask" @click.self="emit('close')">
    <div class="dlg card">
      <div class="dlg-head">
        <b>换源</b>
        <span class="sub">同类源搜索「{{ keyword }}」· 同作品多源归并 · 点源名切换</span>
        <button class="btn mini ghost" style="margin-left: auto" @click="emit('close')">✕</button>
      </div>

      <div class="dlg-body">
        <div v-if="loading" class="hint">⏳ 正在跨源搜索同类源…</div>
        <div v-else-if="!switchable.length" class="hint">没有其它源的版本（当前源可能已是唯一命中）</div>

        <div v-for="hit in switchable" :key="hit.dedupId" class="sw-card">
          <div class="sw-title">
            {{ hit.title }}
            <span class="tag acc">{{ hit.sources.length }} 源</span>
          </div>
          <div class="sw-refs">
            <button
              v-for="(r, i) in hit.sources" :key="r.sourceId + '|' + i"
              class="btn mini" :class="r.sourceId === currentSourceId ? '' : 'primary'"
              :disabled="r.sourceId === currentSourceId"
              :title="r.sourceId"
              @click="pick(hit, r)"
            >{{ (r.title || r.sourceId).slice(0, 18) }}{{ r.sourceId === currentSourceId ? '（当前）' : '' }}</button>
          </div>
        </div>
      </div>

      <div class="dlg-foot">
        <button class="btn sm" :disabled="loading" @click="doSearch">重新搜索</button>
        <button class="btn sm ghost" @click="emit('close')">关闭</button>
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
.dlg { width: min(640px, 96vw); display: flex; flex-direction: column; box-shadow: var(--shadow); }
.dlg-head {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 16px; border-bottom: 1px solid var(--border); font-size: 14px;
}
.dlg-head .sub { color: var(--muted); font-size: 12px; }
.dlg-body { padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; max-height: 60vh; overflow: auto; }
.dlg-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--border); }
.hint { font-size: 12px; color: var(--muted); }
.sw-card { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
.sw-title { font-size: 13px; font-weight: 600; margin-bottom: 6px; display: flex; align-items: center; gap: 6px; }
.sw-refs { display: flex; gap: 6px; flex-wrap: wrap; }
</style>
