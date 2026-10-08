<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSourcesStore } from '../stores/sources';
import { useSearchStore } from '../stores/search';
import { hasSourceGroup, matchSourceGroup, sourceGroupOptions } from '../source-groups';
import SourceGroupFilter from '../components/SourceGroupFilter.vue';
// `#280` 引擎/类型筛选统一组件（弹层样式与 SourceGroupFilter 一致）
import FilterDropdown from '../components/FilterDropdown.vue';
// `#280` 筛选框字段口径（名称/URL/注释/分组）唯一实现
import { matchSourceQuery, SOURCE_QUERY_PLACEHOLDER } from '../utils/source-query';
import WorkshopEditor from '../WorkshopEditor.vue';

const route = useRoute();
const router = useRouter();
const st = useSourcesStore();
const ss = useSearchStore();

const pickedId = computed(() => (route.query.id as string) || '');
const picked = computed(() => st.sources.find((s) => s.id === pickedId.value) ?? st.draftInfo);

/** `#268`：占位源（编辑中未保存的新源）—— 源列表最前 */
const draftPicked = computed(() => !!st.draft && pickedId.value === st.draftInfo?.id);

/** `#268` 新建源下拉（左栏展示区上方；点选项 ⇒ 起草 + 占位进列表 + 编辑器加载空模板） */
const newOpen = ref(false);
const NEW_ENGINES = [
  { kind: 'legado' as const, label: 'legado 源', icon: '📚' },
  { kind: 'maccms' as const, label: 'CMS 源', icon: '🎬' },
  { kind: 'rss' as const, label: 'RSS 订阅源', icon: '📰' }, // `#365`
];
function startNew(kind: 'legado' | 'maccms' | 'rss'): void {
  newOpen.value = false;
  st.startDraft(kind);
  activeSection.value = 'json';
  void router.replace({ query: { ...route.query, id: 'draft:' + kind } });
}

/**
 * 左栏筛选（筛选框 + 分组）—— **状态放在 store 里**（`st.wsQuery` / `st.wsGroup`）。
 *
 * ⚠️ **不能用组件 `ref`**：工坊是路由页面，切走（如点书院）再回来**组件实例会重建**，
 * `ref` 就被清空了 —— 这正是用户报的「规则工坊筛选框输入的文字，切换界面后被清空」。
 * 之所以不复用源管理页的 `st.srcQuery`：两个页面目的不同（那边管全部源，这边挑一个源来编辑），
 * 共用会让「在源管理里筛过的词」跑到工坊里来。
 */
const listQuery = computed({
  get: () => st.wsQuery,
  set: (v: string) => { st.wsQuery = v; },
});
const srcGroup = computed({
  get: () => st.wsGroup,
  set: (v: string) => { st.wsGroup = v; },
});

// 左栏分区 tab（按引擎加载；点击 → 中栏编辑器切到对应分区）
interface SectionTab { id: string; name: string }
const legadoSections: SectionTab[] = [
  { id: 'json', name: 'JSON' },
  { id: 'basic', name: '基本' },
  { id: 'search', name: '搜索' },
  { id: 'explore', name: '发现' },
  { id: 'detail', name: '详情' },
  { id: 'toc', name: '目录' },
  { id: 'content', name: '正文' },
  { id: 'review', name: '段评' },
];
const maccmsSections: SectionTab[] = [
  { id: 'json', name: 'JSON' },
  { id: 'basic', name: '基本' },
  { id: 'adv', name: '进阶' },
];
/** `#330` RSS 订阅源分区 —— 与 `WorkshopEditor.RSS_TABS` 同 id（对齐上游 RssSourceEditActivity 四分区） */
const rssSections: SectionTab[] = [
  { id: 'json', name: 'JSON' },
  { id: 'basic', name: '基本' },
  { id: 'start', name: '启动' },
  { id: 'list', name: '列表' },
  { id: 'webview', name: 'WEB_VIEW' },
];
const sections = computed<SectionTab[]>(() => {
  if (!picked.value) return [];
  if (picked.value.kind === 'maccms') return maccmsSections;
  if (picked.value.kind === 'legado') return legadoSections;
  if (picked.value.kind === 'rss') return rssSections;
  return [{ id: 'json', name: 'JSON' }];
});
const activeSection = ref('json');
watch([pickedId, sections], () => {
  if (!sections.value.some((s) => s.id === activeSection.value)) activeSection.value = 'json';
});

/**
 * 引擎池 —— `#237`：选了引擎后，**分组下拉的池子与计数都必须跟着换**
 * （否则就是本仓反复出现的「下拉里列着 maccms 的分组、点进去 0 条」）。
 * ⚠️ 不受搜索词 / 源类型影响：每一项的计数要等于「切过去能看到多少条」。
 */
const enginePool = computed(() => (st.wsEngine ? st.sources.filter((s) => s.kind === st.wsEngine) : st.sources));

/** `#280` 类型下拉选项：全部行 + 计数 > 0 的类型（FilterDropdown 的 options 形状） */
const wsTypeOpts = computed(() => [
  { value: '', label: '全部类型', count: enginePool.value.length },
  ...wsTypeCounts.value.filter((t) => t.count > 0).map((t) => ({ value: t.value, label: t.label, count: t.count })),
]);
/** `#280` 引擎下拉选项：全部引擎行 + st.engineOptions（不含 demo，工坊口径不变） */
const wsEngineOpts = computed(() => [
  { value: '', label: '全部引擎', count: st.sources.length },
  ...st.engineOptions,
]);

/**
 * `#280` **分组计数按类型下钻**：legado 下选了类型 ⇒ 池子先按类型过滤 ⇒
 * 每组计数 = 「该类型下该分组的命中」，无该类型源的分组不进 options。
 * （与源管理/发现页同一口径；maccms 恒 video 不受影响。）
 */
const wsGroupPool = computed(() =>
  st.wsEngine === 'legado' && st.wsSourceType
    ? enginePool.value.filter((s) => st.typeOf(s) === st.wsSourceType)
    : enginePool.value,
);

/** 分组下拉 —— 池子**跟随引擎 + 类型**（`#237` + `#280` 类型下钻） */
const wsGroupOptions = computed(() => sourceGroupOptions(wsGroupPool.value, { includeUngrouped: true }));

/** 源类型计数（`#237`）—— 与 `filtered` 同一个池子 `enginePool` */
const wsTypeCounts = computed(() => st.sourceTypeCounts(enginePool.value));

/**
 * `#237` 换引擎后已选分组可能整个消失 ⇒ **清回「全部分组」**。
 * `#280` 换**类型**同样会让分组池下钻 ⇒ 已选分组可能消失 ⇒ 一并清。
 * 不清的话下拉里挂着一个不存在的分组名、列表空着，而界面看不出原因。
 * 判据用 `hasSourceGroup`（与源管理/发现页同一实现，见 source-groups.ts）。
 */
watch(wsGroupOptions, () => {
  if (srcGroup.value && !hasSourceGroup(wsGroupOptions.value, srcGroup.value)) st.wsGroup = '';
});

const filtered = computed(() => {
  // 顺序：引擎 → 源类型（仅 legado）→ 分组（语义见 source-groups.ts）→ 搜索词
  let list = enginePool.value;
  // ★ 用户口径「引擎下分类型的，如 legado 源」—— maccms 恒 video，筛了没意义
  if (st.wsEngine === 'legado' && st.wsSourceType) list = list.filter((s) => st.typeOf(s) === st.wsSourceType);
  if (srcGroup.value) list = list.filter((s) => matchSourceGroup(s, srcGroup.value));
  // `#280` 筛选框字段口径 = 名称/URL/注释/分组（唯一实现见 utils/source-query.ts）
  list = list.filter((s) => matchSourceQuery(s, listQuery.value));
  return list;
});

// 调试台：源锁定为当前源
const debugSourceId = computed({
  get: () => (pickedId.value || ss.dbgSourceId),
  set: (v: string) => { ss.dbgSourceId = v; },
});

onMounted(async () => {
  await st.loadMeta();
  // `#268`：导航栏「+」/ 源管理「新建源」带着 `?new=kind` 跳进来 ⇒ 起占位草稿
  // （`#365` 增加 rss：编辑器 RSS 四分区 tab `#330` 早已就绪，缺的只是入口）
  const nk = route.query.new as string | undefined;
  if (nk === 'legado' || nk === 'maccms' || nk === 'rss') {
    if (!st.draft) st.startDraft(nk);
    void router.replace({ query: { ...route.query, new: undefined, id: 'draft:' + nk } });
  } else if (!pickedId.value && st.sources.length) {
    void router.replace({ query: { ...route.query, id: st.sources[0]!.id } });
  }
  if (!ss.dbgKeyword) ss.dbgKeyword = '剑来';
});

function pick(id: string) {
  void router.replace({ query: { ...route.query, id } });
}
function jumpSection(id: string) {
  activeSection.value = id;
}
function onDebug() {
  // 工坊「调试」按钮：滚到右栏并按当前源跑搜索
  ss.dbgSourceId = pickedId.value;
  document.querySelector('.ws-right')?.scrollIntoView({ behavior: 'smooth' });
  void ss.doRun();
}
function onRenamed(newId: string) {
  // `#268`：占位源保存成功 ⇒ 真源已入库（保存时取的名字），清掉草稿
  st.clearDraft();
  void router.replace({ query: { ...route.query, id: newId } });
  void st.loadMeta(true);
}
</script>

<template>
  <div class="workshop">
    <!-- 左：新建源 + 源信息卡 + 源列表 + 分区 tab -->
    <div class="ws-left">
      <!-- `#268` 新建源入口：在左侧展示区上方（宽度与左栏一致、略窄） -->
      <div class="ws-newbar" style="position: relative">
        <button class="btn sm primary" style="width: 100%" @click="newOpen = !newOpen">＋ 新建源</button>
        <div v-if="newOpen" class="ws-newmenu">
          <button
            v-for="e in NEW_ENGINES" :key="e.kind"
            class="ws-newitem" @click="startNew(e.kind)"
          >{{ e.icon }} {{ e.label }}</button>
        </div>
      </div>

      <!-- 当前源信息卡 -->
      <div class="card" style="padding: 12px 14px">
        <template v-if="picked">
          <div class="ws-head">
            <span class="tag acc">{{ picked.kind }}</span>
            <b :title="picked.id">{{ picked.name || picked.id }}</b>
          </div>
          <div class="ws-meta" v-if="picked.group">{{ picked.group }}</div>
          <div class="ws-meta mono" v-if="!draftPicked" style="font-size: 11px">{{ picked.id.slice(0, 44) }}</div>
          <div class="ws-meta" v-else style="color: var(--orange, #d08700)">未保存的新源 —— 填好后点「保存」入库</div>
        </template>
        <div v-else class="empty">左侧选择一个源开始。</div>
      </div>

      <!-- 源列表（分组筛选 + 关键词筛选；二者状态都在 store 里，跨路由不丢） -->
      <div class="card src-panel">
        <div style="padding: 10px 10px 0">
          <!-- `#280` 引擎/类型筛选改统一组件 FilterDropdown（原原生 select 弹层是系统样式）。
               源类型**只在选了 legado** 时出现：maccms 源恒为 video（服务端硬事实），筛了没意义。 -->
          <div class="ws-filters">
            <FilterDropdown
              v-model="st.wsEngine"
              :options="wsEngineOpts"
              label="引擎"
              empty-text="暂无引擎"
              full
            />
            <FilterDropdown
              v-if="st.wsEngine === 'legado'"
              v-model="st.wsSourceType"
              :options="wsTypeOpts"
              label="类型"
              empty-text="该引擎下暂无类型"
              full
            />
          </div>

          <!-- 与发现页左栏**同一个组件**（用户 2026-09-28）；`#280` all-count 随类型下钻的池子 -->
          <SourceGroupFilter
            v-model="srcGroup"
            :options="wsGroupOptions"
            :all-count="wsGroupPool.length"
            :shown-count="filtered.length"
            label="源"
          />
          <input v-model="listQuery" class="disc-search" style="width: 100%" :placeholder="SOURCE_QUERY_PLACEHOLDER" />
        </div>
        <div class="ws-list">
          <!-- `#268` 占位源置顶（用户要求「源列表增加 ·legado/·maccms 新建源 占位」） -->
          <div
            v-if="st.draft" class="ws-item on"
            @click="pick('draft:' + st.draft.kind)"
          >
            <span class="tag">{{ st.kindIcon(st.draft.kind) }} {{ st.draft.kind }}</span>
            <span class="ws-name">{{ st.draftInfo?.name }}</span>
            <span class="tag orange">新</span>
          </div>
          <div
            v-for="s in filtered" :key="s.id"
            class="ws-item" :class="{ on: s.id === pickedId }"
            @click="pick(s.id)"
          >
            <span class="tag">{{ st.kindIcon(s.kind) }} {{ s.kind }}</span>
            <span class="ws-name">{{ s.name || s.id }}</span>
            <span v-if="!s.state.enabled" class="tag red">停</span>
          </div>
          <div v-if="!filtered.length" class="empty">没有匹配的源</div>
        </div>
      </div>

      <!-- 分区 tab（不同引擎加载不同 tab） -->
      <div class="card" style="padding: 8px">
        <div class="sec-label">编辑分区</div>
        <div class="sec-tabs">
          <button
            v-for="s in sections" :key="s.id"
            class="sec-tab" :class="{ on: activeSection === s.id }"
            @click="jumpSection(s.id)"
          >{{ s.name }}</button>
        </div>
      </div>
    </div>

    <!-- 中：嵌入编辑器 -->
    <div class="ws-mid">
      <WorkshopEditor
        v-if="picked"
        :key="pickedId"
        :source="picked"
        :initial-raw="st.draft?.raw"
        :tab="activeSection"
        @saved="st.loadMeta(true)"
        @debug="onDebug"
        @renamed="onRenamed"
      />
      <div v-else class="card empty">左侧选择一个源开始编辑。</div>
    </div>

    <!-- 右：单源调试 -->
    <div class="ws-right card">
      <div class="sec-head" style="padding: 12px 14px 0">
        <h2>单源调试</h2>
      </div>
      <div style="padding: 10px 14px; display: flex; flex-direction: column; gap: 8px">
        <div class="toolbar" style="flex-direction: column; align-items: stretch">
          <select v-model="debugSourceId" style="width: 100%">
            <option v-for="s in st.sources" :key="s.id" :value="s.id">{{ s.kind }} · {{ s.name || s.id }}</option>
          </select>
          <select v-model="ss.dbgAction" style="width: 100%">
            <option v-for="a in st.allActions" :key="a" :value="a">{{ a }}</option>
          </select>
          <input v-model="ss.dbgKeyword" placeholder="keyword / id" style="width: 100%" />
          <button class="btn sm primary" :disabled="ss.dbgRunning || !debugSourceId" @click="ss.doRun()">
            {{ ss.dbgRunning ? '运行中…' : '▶ 运行' }}
          </button>
        </div>
        <div class="ws-channels">
          <span class="cat-label">通道</span>
          <span class="tag" v-for="a in st.allActions" :key="a">{{ a }}</span>
        </div>
        <div v-if="ss.dbgError" class="err-text">{{ ss.dbgError }}</div>
        <pre v-if="ss.dbgOutput" class="dbg-out">{{ ss.dbgOutput }}</pre>
      </div>
    </div>
  </div>
</template>

<style scoped>
.workshop {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr) 300px;
  gap: 14px;
  align-items: start;
}
.ws-left { display: flex; flex-direction: column; gap: 12px; }
/* `#268` 新建源按钮条（展示区上方；比左栏略窄） */
.ws-newbar { margin: 0 6px; }
.ws-newmenu {
  position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 30;
  background: var(--bg-1); border: 1px solid var(--line2); border-radius: 8px;
  box-shadow: var(--shadow); padding: 4px; display: flex; flex-direction: column; gap: 2px;
}
.ws-newitem {
  text-align: left; padding: 7px 10px; border: none; border-radius: 6px;
  background: transparent; color: var(--text-1); font-size: 12.5px; cursor: pointer;
  font-family: var(--font);
}
.ws-newitem:hover { background: var(--bg-3); color: var(--text-0); }
.src-panel { display: flex; flex-direction: column; max-height: 340px; }
.ws-list { flex: 1; overflow: auto; padding: 8px; }
/* `#281` 引擎 + 源类型筛选**纵向排列、满宽**（用户：与分组筛选组件宽度相同） */
.ws-filters { display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
.ws-item {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 9px; border-radius: 8px; cursor: pointer;
  font-size: 12px; color: var(--text-1);
}
.ws-item:hover { background: var(--bg-3); }
.ws-item.on { background: var(--brand-soft); color: #fff; }
.ws-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ws-head { display: flex; align-items: center; gap: 8px; }
.ws-head b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ws-meta { font-size: 12px; color: var(--muted); margin-top: 4px; }
.mono { font-family: var(--mono); color: var(--cy); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sec-label { font-size: 11px; color: var(--faint); letter-spacing: 1px; padding: 2px 6px; }
.sec-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px 6px 6px; }
.sec-tab {
  background: var(--bg-2); border: 1px solid var(--line); border-radius: 7px;
  color: var(--muted); font-size: 12px; padding: 4px 10px; cursor: pointer;
  font-family: var(--font);
}
.sec-tab:hover { color: var(--text-0); border-color: var(--line2); }
.sec-tab.on { background: rgba(108, 124, 255, 0.16); border-color: var(--acc-dim); color: #fff; }
.ws-mid { min-width: 0; display: flex; flex-direction: column; max-height: calc(100vh - 120px); }
.ws-right { position: sticky; top: 0; max-height: calc(100vh - 120px); overflow: auto; }
.ws-channels { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
.dbg-out {
  background: var(--bg-0); border: 1px solid var(--border); border-radius: 8px;
  padding: 10px; font-size: 11px; overflow: auto; max-height: 420px;
  color: #a5f3fc; font-family: var(--mono); white-space: pre-wrap;
}
@media (max-width: 1400px) {
  .workshop { grid-template-columns: 220px minmax(0, 1fr); }
  .ws-right { grid-column: 1 / -1; position: static; max-height: none; }
}
</style>
