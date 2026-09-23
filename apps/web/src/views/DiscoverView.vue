<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDiscoverStore } from '../stores/discover';
import { useSourcesStore } from '../stores/sources';
import { useReaderStore } from '../stores/reader';
import { useVodStore } from '../stores/vod';
import CategoryScroller, { type CatOption } from '../components/CategoryScroller.vue';
import SourceLoginDialog from '../components/SourceLoginDialog.vue';

const route = useRoute();
const router = useRouter();
const disc = useDiscoverStore();
const st = useSourcesStore();
const reader = useReaderStore();
const vod = useVodStore();

const kind = computed(() => ((route.meta.kinds as string[]) ?? ['legado'])[0]!);
const b = computed(() => disc.bucket(kind.value));
const listQuery = ref('');
const viewMode = ref<'grid' | 'list'>('grid');
const sources = computed(() => disc.sourcesOf(kind.value));

const kindLabel = computed(() => {
  const map: Record<string, string> = { legado: '书源', maccms: '影视', rss: 'RSS' };
  return map[kind.value] ?? kind.value;
});
const pageTitle = computed(() => {
  const map: Record<string, string> = { legado: '书院 · 书源发现', maccms: '影院 · 影视源发现', rss: 'RSS 订阅发现' };
  return map[kind.value] ?? `${kind.value} · 发现`;
});

/** 第一筛选组 → 横滚条。分类**只来自源规则**（exploreKinds/分类代码），不注入「全部」——
 *  影院(maccms) 同书院(legado) 一致；清空筛选的方式是「再点一次已选中的分类」（Toggle）。 */
const primaryGroup = computed(() => b.value.filters[0] ?? null);
const scrollerCats = computed<CatOption[]>(() => {
  const g = primaryGroup.value;
  if (!g) return [];
  const clean = (s: string) => s.replace(/^[\s✲＊*·•\-—_]+|[\s✲＊*·•\-—_]+$/g, '') || s;
  return g.options.map((o) => ({
    label: clean(o.name),
    // 原始 name：交互控件读写 infoMap 必须用它（clean 会剥装饰符 → 键对不上 → 选中态不显示）
    rawLabel: o.name,
    value: o.value ?? '',
    // Legado exploreKinds 的版式/类型透传：分组标题不可点、flexBasisPercent 决定列宽、
    // 交互型（select/toggle/text/button）由控件渲染
    ...(o.header ? { header: true } : {}),
    ...(o.kind ? { kind: o.kind } : {}),
    ...(o.layout ? { layout: o.layout } : {}),
    ...(o.chars ? { chars: o.chars } : {}),
    ...(o.default ? { default: o.default } : {}),
    ...(o.action ? { action: o.action } : {}),
  }));
});
const scrollerValue = computed<CatOption | null>(() => {
  const g = primaryGroup.value;
  if (!g || !b.value.active || b.value.active.key !== g.key) return null;
  const opt = g.options.find((o) => !o.header && o.value === b.value.active?.value);
  return opt ? { label: opt.name, rawLabel: opt.name, value: opt.value ?? '' } : null;
});
const activeCatLabel = computed(() => scrollerValue.value?.label ?? '未选分类');
const restGroups = computed(() => b.value.filters.slice(1));
/** legado 源有「分类代码」（exploreKinds）语义：分类只来自规则，无「全部」回退 */
const isLegado = computed(() => kind.value === 'legado');

const filteredSources = computed(() => {
  const q = listQuery.value.trim().toLowerCase();
  if (!q) return sources.value;
  return sources.value.filter((s) => (s.name ?? '').toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
});
const isRss = computed(() => kind.value === 'rss');

function pickSource(id: string) {
  if (b.value.sourceId === id) return;
  disc.bucket(kind.value).sourceId = id;
  disc.onSourceChange(kind.value);
}
function onPickCat(opt: CatOption) {
  const g = primaryGroup.value;
  if (!g || opt.header) return; // 分组标题不可点
  if (!opt.value) return;
  // 再点一次已选中的分类 = 取消筛选回「全部内容」（替代原先注入的「全部」chip）
  const isSame = b.value.active?.key === g.key && b.value.active?.value === opt.value;
  if (isSame) {
    disc.bucket(kind.value).active = null;
    void disc.load(kind.value);
    return;
  }
  disc.selectExplore(kind.value, g.key, opt.value);
}
/** 是否存在交互型分类（select/toggle/text/button）——用于展示交互提示条 */
const hasInteractive = computed(() =>
  (b.value.filters[0]?.options ?? []).some((o) => o.kind && o.kind !== 'url'),
);
/** 交互输入变更（Legado infoMap 写回 → 执行控件 action → 重算分类） */
function onCatInput(p: { name: string; value: string; action?: string }) {
  disc.setInput(kind.value, p.name, p.value, p.action);
}
/**
 * button 动作（Legado ExploreKind.action）：
 *  - `java.searchBook(...)` → 用同组 text 控件的输入跳转跨源搜索
 *  - `java.open('login', …)` → 走源登录（服务端可跑的直接执行；需浏览器时给提示）
 *  - 其他（如 `java.refreshExplore()`）→ 重算分类（并把 action 交给引擎执行以便写 infoMap）
 */
async function onCatAction(c: CatOption) {
  const action = c.action ?? '';
  if (/searchBook/.test(action)) {
    const kw = Object.values(b.value.inputs).find((v) => v && v.trim())?.trim() ?? '';
    if (kw) {
      void router.push({ name: 'search', query: { q: kw } });
      return;
    }
  }
  // Legado 惯例：发现页里的「⚙登录」按钮 action 是 java.open('login', …) → 打开登录对话框
  if (/java\.open\s*\(\s*['"]login['"]/.test(action) || /^login\s*\(\s*\)$/.test(action.trim())) {
    openLogin();
    return;
  }
  await disc.load(kind.value, action);
}

/**
 * 源登录（对齐 Legado 登录对话框）：
 *  - 按钮只在「源配了 loginUrl / loginUi」时出现（方案来自 GET /api/sources/:id/login）；
 *  - 点击打开对话框：表单填写 / 按钮动作 / 打开登录页 / 清除登录，全在对话框里完成。
 */
const loginOpen = ref(false);
/** 点「登录」时是否自动开登录窗口（url/config-url 型源：用户就是要「打开登录页」） */
const loginAutoWindow = ref(false);
const loginPlan = ref<{ kind?: string; hasCookie?: boolean; hasLoginInfo?: boolean; cookieCount?: number }>({});
const loginBadge = computed(() => {
  const p = loginPlan.value;
  if (p.hasLoginInfo) return '已登录';
  if (p.hasCookie || p.cookieCount) return '已登录';
  return '登录';
});

async function refreshLoginPlan(): Promise<void> {
  const id = b.value.sourceId;
  if (!id) {
    loginPlan.value = {};
    return;
  }
  try {
    loginPlan.value = (await (await fetch(`/api/sources/${id}/login`)).json()) as typeof loginPlan.value;
  } catch {
    loginPlan.value = {};
  }
}
watch(() => b.value.sourceId, () => void refreshLoginPlan(), { immediate: true });

function openLogin(): void {
  if (!b.value.sourceId) return;
  // 「只填了网站域名/登录页链接」的源：点登录就打开网站做人工登录或安全验证
  loginAutoWindow.value = loginPlan.value.kind === 'url' || loginPlan.value.kind === 'config-url';
  loginOpen.value = true;
}

function hostOf(id: string): string {  try {
    return new URL(id).host;
  } catch {
    return id.slice(0, 28);
  }
}
function avatarChar(name: string): string {
  return (name || '?').trim().charAt(0).toUpperCase();
}
function avatarClass(i: number): string {
  return 'av' + (i % 6);
}
function syncTime(): string {
  if (!b.value.loadedAt) return '—';
  const d = new Date(b.value.loadedAt);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
function posterClass(i: number): string {
  return 'p' + ((i % 8) + 1);
}
function openDetail(it: Record<string, unknown>) {
  if (String(it.kind) === 'video') {
    vod.openDetail({ sourceId: b.value.sourceId, payload: it.payload ?? {}, title: String(it.title ?? ''), cover: it.cover ? String(it.cover) : undefined });
    void router.push('/v-detail');
    return;
  }
  reader.openDetail(b.value.sourceId, it);
}
function readFirst(it: Record<string, unknown>) {
  if (String(it.kind) === 'video') {
    openDetail(it);
    return;
  }
  void reader.readFirst(b.value.sourceId, it);
}
function metaLine(it: Record<string, unknown>): string {
  return [it.subtitle, it.tags && Array.isArray(it.tags) ? (it.tags as string[]).join(' ') : '']
    .filter(Boolean)
    .join(' · ');
}

/** 触底检测：内容滚动容器（.content-scroll）距底 500px 内触发下一页 */
function nearBottom(el: { scrollTop: number; clientHeight: number; scrollHeight: number }): boolean {
  return el.scrollTop + el.clientHeight >= el.scrollHeight - 500;
}
function onScroll() {
  const el = contentScroll.value;
  if (el && nearBottom(el)) void fillViewport();
}

/** 内容不足一屏时自动续载下一页直到铺满（或没有下一页）；上限 6 页防失控。
 *  解决「第 1 页只有 10 项 → 没有滚动条 → 永远不触发触底加载」的问题。 */
let filling = false;
async function fillViewport() {
  if (filling) return;
  filling = true;
  try {
    for (let guard = 0; guard < 6; guard++) {
      const el = contentScroll.value;
      const b = disc.bucket(kind.value);
      if (!el || !b.hasMore || b.loading || b.loadingMore) break;
      if (el.scrollHeight > el.clientHeight + 50) break; // 已有滚动条，交给用户滚动
      const before = b.items.length;
      await disc.loadMore(kind.value);
      const after = disc.bucket(kind.value).items.length;
      if (after === before) break; // 没有新增（护栏已把 hasMore 置 false）
    }
  } finally {
    filling = false;
  }
}
/** 触底哨兵（内容区末尾，IntersectionObserver 观测） */
const sentinel = ref<HTMLElement | null>(null);
/** 内容滚动容器（独立滚动，IO root 指向它） */
const contentScroll = ref<HTMLElement | null>(null);
let boundScroll: HTMLElement | null = null;
let observer: IntersectionObserver | null = null;

onMounted(async () => {
  await st.loadMeta();
  if (!isRss.value) disc.ensureLoaded(kind.value);
  // 内容滚动容器：scroll 事件 + IO 哨兵双保险（IO root 必须是滚动容器本身，
  // 否则内容滚出容器底后对 viewport「不可见」，哨兵永不触发——上一版踩过）
  boundScroll = contentScroll.value;
  boundScroll?.addEventListener('scroll', onScroll, { passive: true });
  observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) void fillViewport();
  }, { root: contentScroll.value ?? null, rootMargin: '600px' });
  if (sentinel.value) observer.observe(sentinel.value);
});
onBeforeUnmount(() => {
  boundScroll?.removeEventListener('scroll', onScroll);
  observer?.disconnect();
});
watch(sentinel, (el) => {
  if (observer && el) observer.observe(el);
});
watch(kind, () => {
  if (!isRss.value) disc.ensureLoaded(kind.value);
});
// 首屏/切源/切分类/刷新内容后：若没铺满视窗自动续载
watch(
  () => {
    const b = disc.bucket(kind.value);
    return [b.items.length, b.hasMore, b.loading] as const;
  },
  () => void fillViewport(),
);
</script>

<template>
  <div class="disc-page">
    <!-- 左栏 -->
    <div class="card left-panel">
      <div class="lp-title">{{ pageTitle }}</div>

      <!-- 类型 chips（该发现页支持的源类型 + 数量） -->
      <div class="kind-chips">
        <div class="kind-chip on">
          <span class="kc-ico">▣</span>{{ kindLabel }}
          <em class="kc-n">{{ sources.length }}</em>
        </div>
      </div>

      <input v-model="listQuery" class="disc-search src-filter" :placeholder="`筛选${kindLabel}源…`" />

      <!-- 分类同步按钮 -->
      <button class="cat-sync" :disabled="b.loading || !b.sourceId" title="重新拉取分类（含 JS 动态分类），并清除当前分类筛选" @click="disc.onSourceChange(kind)">
        <span v-if="b.loading">⟳ 刷新分类中…</span>
        <span v-else>↻ 刷新分类（{{ b.filters[0]?.options.length ?? 0 }}）</span>
      </button>

      <!-- 源列表 -->
      <div class="src-list">
        <div
          v-for="(s, i) in filteredSources" :key="s.id"
          class="src-row" :class="{ on: s.id === b.sourceId }"
          :title="s.id"
          @click="pickSource(s.id)"
        >
          <span class="avatar" :class="avatarClass(i)">{{ avatarChar(s.name || s.id) }}</span>
          <div class="row-main">
            <div class="nm">
              {{ s.name || s.id }}
              <span v-if="!s.state.enabled" class="tag red">停</span>
            </div>
            <div class="host">{{ hostOf(s.id) }}</div>
          </div>
          <span class="cnt">{{ s.kind === 'maccms' ? 'CMS' : '源' }}</span>
        </div>
        <div v-if="!filteredSources.length" class="empty">
          {{ isRss ? '暂无 RSS 源（RSS 引擎待接入）' : '没有匹配的源，去源管理导入' }}
        </div>
      </div>
    </div>

    <!-- 右栏 -->
    <div class="right-col">
      <div class="right-head">
        <h3>{{ (st.sources.find((s) => s.id === b.sourceId)?.name) || '选择左侧源开始' }}</h3>
        <!-- 登录按钮：放在源名称标签后、分类条上方（仅当该源配了 loginUrl/loginUi） -->
        <button
          v-if="b.sourceId && loginPlan.kind && loginPlan.kind !== 'none'"
          class="btn sm login-btn"
          :class="{ acc: loginBadge === '已登录' }"
          :title="'登录形态：' + loginPlan.kind"
          @click="openLogin"
        >
          {{ loginBadge === '已登录' ? '已登录' : '登录' }}
        </button>
      </div>

      <!-- 分类横滚条 -->
      <CategoryScroller
        v-if="scrollerCats.length"
        :categories="scrollerCats"
        :model-value="scrollerValue"
        :scope-key="b.sourceId"
        :inputs="b.inputs"
        :empty-hint="'该源暂无分类'"
        @update:model-value="onPickCat"
        @input="onCatInput"
        @action="onCatAction"
      />
      <!-- 「重算分类」按钮：交互输入变化后重跑 exploreUrl 脚本（Legado refreshExplore 的等价触发）。
           交互控件改值现在**自动重算**（见 discover store 的 load() 排队逻辑），这里是手动兜底。
           按钮**保留交互输入态**（与「重算」语义一致；换源才由 onSourceChange 重置）。 -->
      <div v-if="hasInteractive" class="cat-hint">
        <span>交互筛选：选择后自动重算分类（值按源持久化，引擎 infoMap）</span>
        <button class="btn sm" :disabled="b.loading" @click="disc.reloadCategories(kind)">↻ 重算分类</button>
      </div>
      <!-- 仅在「确实没有任何分类」时提示（此前条件写错，会在有分类时渲染出一个空卡片条） -->
      <div v-else-if="!b.loading && b.sourceId && !scrollerCats.length" class="cat-scroller-placeholder card">
        <span>该源暂无分类——点左侧「刷新分类」重试或换一个源</span>
      </div>

      <!-- 其余筛选组（普通 chips） -->
      <div v-for="g in restGroups" :key="g.key" class="catbar rest-cats">
        <span class="cat-label">{{ g.key }}</span>
        <div
          v-for="o in g.options"
          :key="o.value || o.name"
          class="cat-chip"
          :class="{ on: b.active && b.active.key === g.key && b.active.value === o.value, 'hd': o.header }"
          @click="o.header || disc.selectExplore(kind, g.key, o.value)"
        >{{ o.name }}</div>
      </div>

      <!-- 工具条：当前分类 + 计数 + 视图切换 + 刷新 -->
      <div class="toolbar meta-bar" v-if="b.sourceId">
        <button class="cat-chip on">{{ activeCatLabel }}</button>
        <span class="m-cnt">共 {{ b.items.length }} 项 · 同步于 {{ syncTime() }}</span>
        <div class="seg">
          <span :class="{ on: viewMode === 'grid' }" @click="viewMode = 'grid'">▦ 多列</span>
          <span :class="{ on: viewMode === 'list' }" @click="viewMode = 'list'">☰ 列表</span>
          <span class="seg-disabled" title="待支持">▤ 瀑布</span>
          <span class="seg-disabled" title="待支持">▣ 横屏</span>
        </div>
        <span style="flex: 1"></span>
        <button class="btn sm" :disabled="b.refreshing || b.loading" title="重新加载当前分类的内容卡片（不动分类栏）" @click="disc.refreshContent(kind)">{{ b.refreshing ? "⟳ 刷新中…" : "↻ 刷新" }}</button>
      </div>

      <div v-if="b.err" class="card err-text" style="padding: 10px 14px; margin-bottom: 12px">{{ b.err }}</div>

      <!-- 内容滚动区：仅此区域滚动，上方源信息/分类/工具条固定 -->
      <div ref="contentScroll" class="content-scroll">
      <!-- 内容区：多列海报 -->
      <div v-if="viewMode === 'grid' && b.items.length" class="poster-grid cinema-grid">
        <div v-for="(it, i) in b.items" :key="i" class="pcard">
          <div class="poster-wrap" @click="openDetail(it)">
            <img
              v-if="it.cover" :src="String(it.cover)" class="poster" alt=""
              @error="($event.target as HTMLImageElement).style.display = 'none'"
            />
            <div v-else class="poster ph" :class="posterClass(i)">
              <span class="t">{{ it.title }}</span>
              <span class="s">{{ it.subtitle }}</span>
            </div>
          </div>
          <div class="pc-title" :title="String(it.title ?? '')" @click="openDetail(it)">{{ it.title }}</div>
          <div class="pc-meta">{{ metaLine(it) }}</div>
          <div class="pc-src">{{ (st.sources.find((s) => s.id === b.sourceId)?.name || b.sourceId).slice(0, 20) }} · {{ it.subtitle }}</div>
          <div class="pc-actions">
            <button class="btn mini" @click="openDetail(it)">详情</button>
            <button class="btn mini primary" @click="readFirst(it)">▶ {{ isRss ? '打开' : (String(it.kind) === 'video' ? '播放' : '阅读') }}</button>
          </div>
        </div>
      </div>

      <!-- 内容区：列表 -->
      <div v-else-if="viewMode === 'list' && b.items.length" class="result-list">
        <div v-for="(it, i) in b.items" :key="i" class="item-card">
          <img
            v-if="it.cover" :src="String(it.cover)" class="cover" alt="" @click="openDetail(it)"
            @error="($event.target as HTMLImageElement).style.display = 'none'"
          />
          <div v-else class="cover ph poster" :class="posterClass(i)" @click="openDetail(it)"><span class="t">{{ it.title }}</span></div>
          <div class="body">
            <div class="title" @click="openDetail(it)">{{ it.title }}</div>
            <div class="sub">{{ metaLine(it) }}</div>
            <div class="summary" v-if="it.summary">{{ it.summary }}</div>
            <div class="foot">
              <button class="btn sm" @click="openDetail(it)">详情</button>
              <button class="btn sm primary" @click="readFirst(it)">▶ {{ isRss ? '打开' : '阅读' }}</button>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="b.loading" class="card empty">加载中…</div>
      <div v-else-if="b.sourceId && !isRss && !b.items.length" class="card empty">
        <div>{{ isLegado && !b.active ? '该源暂未选择分类——点上方分类开始浏览（分类来自书源发现规则）' : '该分类没有内容——换一个分类或源。' }}</div>
        <!-- 引擎透出的「为什么空」：站点返回的短文本/状态（如 Unauthorized），用于区分源失效与解析不匹配 -->
        <div v-if="b.hint" class="empty-hint">{{ b.hint }}</div>
      </div>

      <!-- 触底加载下一页 -->
      <div v-if="b.items.length" ref="sentinel" class="load-more">
        <span v-if="b.loadingMore" class="tag acc">⟳ 加载下一页…</span>
        <button v-else-if="b.hasMore" class="btn sm" @click="disc.loadMore(kind)">↓ 加载下一页（共 {{ b.items.length }} 项）</button>
        <span v-else class="tag">共 {{ b.items.length }} 项 · 没有下一页了</span>
      </div>
      </div><!-- /content-scroll -->
    </div>
  <SourceLoginDialog
    v-if="loginOpen && b.sourceId"
    :source-id="b.sourceId"
    :source-name="st.sources.find((s) => s.id === b.sourceId)?.name"
    :auto-window="loginAutoWindow"
    @close="loginOpen = false"
    @changed="refreshLoginPlan"
  />
  </div>
</template>

<style scoped>
.disc-page {
  display: grid; grid-template-columns: 245px 1fr; gap: 16px;
  /* 固定高度：左栏/右栏分类区不动，仅内容区滚（覆盖 omni-content 的整体滚动） */
  height: calc(100vh - 52px - 40px);
  overflow: hidden;
}

/* 左栏 */
.left-panel { padding: 14px 12px; max-height: calc(100vh - 110px); display: flex; flex-direction: column; }
.lp-title { font-size: 14px; font-weight: 700; padding: 0 4px; margin-bottom: 10px; }
.kind-chips { display: flex; gap: 6px; margin-bottom: 10px; }
.kind-chip {
  flex: 1; display: flex; align-items: center; gap: 6px;
  padding: 8px 10px; border-radius: 9px; font-size: 13px;
  background: var(--bg-2); border: 1px solid var(--line);
  color: var(--text-1); cursor: pointer; position: relative;
}
.kind-chip.on {
  background: var(--brand-soft); border-color: var(--brand); color: #fff;
}
.kc-ico { font-size: 13px; }
.kc-n {
  margin-left: auto; font-style: normal; font-size: 10px;
  background: var(--bg-3); border-radius: 999px; padding: 1px 6px;
}
.kind-chip.on .kc-n { background: rgba(255, 255, 255, 0.15); color: #fff; }
.src-filter { width: 100%; margin-bottom: 8px; }
.cat-sync {
  width: 100%; padding: 8px 10px; margin-bottom: 10px;
  background: transparent; border: 1px dashed var(--border-strong); border-radius: 9px;
  color: var(--text-1); font-size: 12.5px; cursor: pointer; font-family: var(--font);
  transition: all 0.16s;
}
.cat-sync:hover:not(:disabled) { border-color: var(--acc-dim); color: var(--text-0); }
.cat-sync:disabled { opacity: 0.5; cursor: default; }
.src-list { flex: 1; overflow: auto; padding: 2px; }
.src-row {
  display: flex; align-items: center; gap: 9px;
  padding: 8px 9px; border-radius: 9px; cursor: pointer;
  border: 1px solid transparent; margin-bottom: 2px;
}
.src-row:hover { background: var(--bg-3); }
.src-row.on { background: var(--brand-soft); border-color: var(--brand); }
.avatar {
  width: 34px; height: 34px; border-radius: 9px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  font-weight: 800; font-size: 14px; color: #fff;
}
.av0 { background: linear-gradient(135deg, #3b2a6d, #6d2a3f); }
.av1 { background: linear-gradient(135deg, #1f4d4a, #233a6e); }
.av2 { background: linear-gradient(135deg, #6d2a3f, #5d4a1e); }
.av3 { background: linear-gradient(135deg, #233a6e, #2a556d); }
.av4 { background: linear-gradient(135deg, #5a2a5c, #3b2a6d); }
.av5 { background: linear-gradient(135deg, #4a5d23, #1f4d4a); }
.row-main { flex: 1; min-width: 0; }
.nm { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.host { font-size: 11px; color: var(--muted); font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cnt { font-size: 10px; color: var(--muted); background: var(--bg-3); border-radius: 999px; padding: 2px 7px; flex-shrink: 0; }

/* 右栏 */
.right-col { min-width: 0; display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; }
.content-scroll { flex: 1; min-height: 0; overflow: auto; }
.right-head { display: flex; align-items: center; gap: 10px; padding: 0 2px 10px; }
.right-head h3 { margin: 0; font-size: 16px; font-weight: 700; flex: 1; min-width: 0; }
/* 登录按钮：源名称标签后、分类条上方 */
.login-btn { flex: 0 0 auto; }
.login-btn.acc { color: var(--green); border-color: var(--green); }
.cat-scroller-placeholder { padding: 10px 16px; font-size: 12px; color: var(--muted); margin-bottom: 12px; }
.empty-hint {
  margin-top: 6px; font-size: 11.5px; color: var(--muted);
  word-break: break-all; line-height: 1.6;
}
.cat-hint {
  display: flex; align-items: center; gap: 10px;
  margin: 8px 0 0; font-size: 11.5px; color: var(--muted);
}
.rest-cats { margin: 10px 0 0; }
.meta-bar { margin: 12px 0 14px; }
.m-cnt { font-size: 12px; color: var(--muted); }
.seg-disabled { opacity: 0.4; cursor: not-allowed; }

/* 多列海报（影院风：封面大图 + 标题叠加） */
.cinema-grid { grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); }
.poster-wrap { position: relative; }
.pcard .poster.ph .t { font-size: 15px; }
.pcard .poster.ph .s { font-size: 11px; }
.pc-title { font-size: 13px; font-weight: 700; margin-top: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.pcard:hover .pc-title { color: #a5b1ff; }
.pc-meta { font-size: 11px; color: var(--text-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
.pc-src { font-size: 10.5px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
.pc-actions { display: flex; gap: 6px; margin-top: 5px; }

/* 列表 */
.result-list { display: flex; flex-direction: column; gap: 10px; }
.cover.ph { display: flex; flex-direction: column; justify-content: flex-end; padding: 8px; }
.cover.ph .t { font-size: 12px; font-weight: 800; text-shadow: 0 2px 6px rgba(0, 0, 0, 0.6); }

@media (max-width: 1100px) {
  .disc-page { grid-template-columns: 1fr; }
  .left-panel { max-height: 300px; }
}
</style>
