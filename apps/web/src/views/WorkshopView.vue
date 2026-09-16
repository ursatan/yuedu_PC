<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSourcesStore } from '../stores/sources';
import { useSearchStore } from '../stores/search';
import WorkshopEditor from '../WorkshopEditor.vue';

const route = useRoute();
const router = useRouter();
const st = useSourcesStore();
const ss = useSearchStore();

const pickedId = computed(() => (route.query.id as string) || '');
const picked = computed(() => st.sources.find((s) => s.id === pickedId.value) ?? null);
const listQuery = ref('');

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
const sections = computed<SectionTab[]>(() => {
  if (!picked.value) return [];
  if (picked.value.kind === 'maccms') return maccmsSections;
  if (picked.value.kind === 'legado') return legadoSections;
  return [{ id: 'json', name: 'JSON' }];
});
const activeSection = ref('json');
watch([pickedId, sections], () => {
  if (!sections.value.some((s) => s.id === activeSection.value)) activeSection.value = 'json';
});

const filtered = computed(() => {
  const q = listQuery.value.trim().toLowerCase();
  let list = st.sources.slice();
  if (q) list = list.filter((s) => (s.name ?? '').toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
  return list;
});

// 调试台：源锁定为当前源
const debugSourceId = computed({
  get: () => (pickedId.value || ss.dbgSourceId),
  set: (v: string) => { ss.dbgSourceId = v; },
});

onMounted(async () => {
  await st.loadMeta();
  if (!pickedId.value && st.sources.length) {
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
  void router.replace({ query: { ...route.query, id: newId } });
  void st.loadMeta(true);
}
</script>

<template>
  <div class="workshop">
    <!-- 左：源信息卡 + 源列表 + 分区 tab -->
    <div class="ws-left">
      <!-- 当前源信息卡 -->
      <div class="card" style="padding: 12px 14px">
        <template v-if="picked">
          <div class="ws-head">
            <span class="tag acc">{{ picked.kind }}</span>
            <b :title="picked.id">{{ picked.name || picked.id }}</b>
          </div>
          <div class="ws-meta" v-if="picked.group">{{ picked.group }}</div>
          <div class="ws-meta mono" style="font-size: 11px">{{ picked.id.slice(0, 44) }}</div>
        </template>
        <div v-else class="empty">左侧选择一个源开始。</div>
      </div>

      <!-- 源列表（带筛选） -->
      <div class="card src-panel">
        <div style="padding: 10px 10px 0">
          <input v-model="listQuery" class="disc-search" style="width: 100%" placeholder="筛选源…" />
        </div>
        <div class="ws-list">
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
.src-panel { display: flex; flex-direction: column; max-height: 340px; }
.ws-list { flex: 1; overflow: auto; padding: 8px; }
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
