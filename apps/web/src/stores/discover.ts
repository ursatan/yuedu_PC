import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { runAction } from '../api';
import { useSourcesStore } from './sources';

/** 单个发现页（按源类型分桶）的状态 */
interface DiscState {
  sourceId: string;
  loading: boolean;
  err: string;
  items: Array<Record<string, unknown>>;
  filters: Array<{
    key: string;
    options: Array<{
      name: string;
      value?: string;
      /** 分组标题（Legado exploreKinds url 为空 / type:text）——不可点 */
      header?: boolean;
      kind?: string;
      /** Legado FlexChildStyle 子集（0.25 → 一行 4 个；1 → 整行标题） */
      layout?: { flexGrow?: number; flexBasisPercent?: number };
      // —— 以下三个与服务端 FilterOption（@yuedu/core contract）对齐 ——
      /** toggle / select 的候选值（Legado ExploreKind.chars）——点一次换下一个 */
      chars?: string[];
      /** 初始值（Legado ExploreKind.default）：UI 未选过时播种进 infoMap */
      default?: string;
      /** 按钮点击动作脚本（Legado ExploreKind.action，如 java.refreshExplore()） */
      action?: string;
    }>;
  }>;
  /**
   * 服务端提示语（如「该源发现页需要先在 App 登录」「分类为空」）。
   * 引擎在 home/category 响应里给 `hint`，UI 工具条展示；没有则为空串。
   */
  hint: string;
  active: { key: string; value?: string } | null;
  /** 最近一次成功加载时间（发现页工具条「同步于 hh:mm」） */
  loadedAt: number;
  /** 分页：当前页 / 是否还有更多 / 追加加载中 */
  page: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** 仅「右栏刷新内容」进行中（与 loading 分离，避免左栏「刷新分类」按钮串态） */
  refreshing: boolean;
  /** 交互输入态（Legado infoMap）：控件名 → 当前值；请求时以 filters.$input 回传 */
  inputs: Record<string, string>;
}

function blank(): DiscState {
  return { sourceId: '', loading: false, err: '', items: [], filters: [], hint: '', active: null, loadedAt: 0, page: 1, hasMore: false, loadingMore: false, refreshing: false, inputs: {} };
}

/** 发现页状态：home 拉首页 / category 按筛选组拉分类。按 kind 分桶互不干扰、跨路由保留。 */
export const useDiscoverStore = defineStore('discover', () => {
  const buckets = ref<Record<string, DiscState>>({});

  function bucket(kind: string): DiscState {
    if (!buckets.value[kind]) buckets.value[kind] = blank();
    return buckets.value[kind]!;
  }

  async function load(kind: string, action?: string, opts: { autoPickFirst?: boolean } = {}) {
    const b = bucket(kind);
    if (!b.sourceId || b.loading) return;
    b.loading = true;
    b.err = '';
    let autoPicked = false;
    try {
      const act = b.active ? 'category' : 'home';
      const f = buildFilters(b, action);
      const r = (await runAction(b.sourceId, act, { filters: f })) as {
        items?: Array<Record<string, unknown>>;
        filters?: DiscState['filters'];
        hint?: string;
      };
      b.items = (r.items ?? []).map((it) => ({ ...it, sourceId: b.sourceId }));
      b.hint = r.hint ?? '';
      // 分类本地化：category 动作响应不返回 filters，保留已有分类（点「刷新分类」才重新拉取）
      if (r.filters?.length) b.filters = r.filters;
      // 服务端播种的交互初值（Legado default）回填本地，控件才能显示当前选择
      if (r.filters?.length) {
        for (const g of r.filters) {
          for (const o of g.options) {
            if (o.kind && o.kind !== 'url' && o.default && b.inputs[o.name] === undefined) b.inputs[o.name] = o.default;
          }
        }
        // ★ 选源后默认选中并加载第一个有效分类（用户要求：不要停在「未选分类」空内容）
        //   只对「源级重置」触发（ensureLoaded / 换源）；交互控件改值不触发，避免打断用户浏览
        if (opts.autoPickFirst && act === 'home' && !b.active) {
          const g = r.filters[0];
          const first = g?.options.find((o) => o.value && !o.header && (!o.kind || o.kind === 'url'));
          if (g && first?.value) {
            b.active = { key: g.key, value: first.value };
            autoPicked = true;
          }
        }
      }
      b.loadedAt = Date.now();
      const pg = (r as { page?: { page?: number; hasMore?: boolean } }).page;
      b.page = pg?.page ?? 1;
      b.hasMore = !!pg?.hasMore;
    } catch (e) {
      b.err = String(e instanceof Error ? e.message : e);
    } finally {
      b.loading = false;
    }
    if (autoPicked) await load(kind); // 选中后立即拉该分类内容卡片
  }

  /** 请求 filters：探索 URL（选中分类）+ 交互输入态（$input）+ 控件动作脚本（$action） */
  function buildFilters(b: DiscState, action?: string): Record<string, string> | undefined {
    const f: Record<string, string> = {};
    if (b.active) f[b.active.key] = b.active.value ?? '';
    if (Object.keys(b.inputs).length) f['$input'] = JSON.stringify(b.inputs);
    if (action) f['$action'] = action;
    return Object.keys(f).length ? f : undefined;
  }

  /**
   * 设置交互输入态（select/toggle/text）→ 重算分类。
   * 对齐 Legado：改值后 ① 写 infoMap ② 执行控件 `action`（可能继续写 infoMap）③ 重跑 exploreUrl 脚本。
   * 因为分组变化会让**分类列表整体改变**，已选中的分类必须清掉（否则会拿旧 URL 去请求，表现为「点了没反应」）。
   */
  function setInput(kind: string, name: string, value: string, action?: string) {
    const b = bucket(kind);
    if (b.inputs[name] === value && !action) return;
    b.inputs = { ...b.inputs, [name]: value };
    b.active = null;
    b.items = [];
    void load(kind, action);
  }

  /** 右栏「刷新」：只重拉当前分类（或首页）内容卡片，分类栏保持本地不动 */
  async function refreshContent(kind: string) {
    const b = bucket(kind);
    if (!b.sourceId || b.loading || b.refreshing) return;
    b.refreshing = true; // 只驱动右栏刷新按钮；左栏「刷新分类」看 b.loading
    b.err = '';
    try {
      const act = b.active ? 'category' : 'home';
      const f = buildFilters(b);
      const r = (await runAction(b.sourceId, act, { filters: f })) as {
        items?: Array<Record<string, unknown>>;
        page?: { page?: number; hasMore?: boolean };
      };
      b.items = (r.items ?? []).map((it) => ({ ...it, sourceId: b.sourceId }));
      b.loadedAt = Date.now();
      b.page = r.page?.page ?? 1;
      b.hasMore = !!r.page?.hasMore;
      // filters 刻意不更新——分类只在「刷新分类」时重建
    } catch (e) {
      b.err = String(e instanceof Error ? e.message : e);
    } finally {
      b.refreshing = false;
    }
  }

  /** 滚动到底追加下一页（仅在有激活分类时；home 无分页） */
  async function loadMore(kind: string) {
    const b = bucket(kind);
    if (!b.sourceId || b.loading || b.loadingMore || !b.hasMore) return;
    b.loadingMore = true;
    b.err = '';
    try {
      const nextPage = b.page + 1;
      // 无激活分类时按首页翻页（maccms home 也有分页语义）
      const act = b.active ? 'category' : 'home';
      const filters = buildFilters(b);
      const r = (await runAction(b.sourceId, act, {
        page: nextPage,
        ...(filters ? { filters } : {}),
      })) as {
        items?: Array<Record<string, unknown>>;
        page?: { page?: number; hasMore?: boolean };
      };
      const fresh = (r.items ?? []).filter((n) => !b.items.some((o) => JSON.stringify(o.payload) === JSON.stringify(n.payload)));
      b.items = [...b.items, ...fresh.map((it) => ({ ...it, sourceId: b.sourceId }))];
      b.page = r.page?.page ?? nextPage;
      b.hasMore = !!r.page?.hasMore;
      // 护栏：源对翻页参数无响应（返回重复内容）时视为没有下一页，避免无限追加
      if (!fresh.length) b.hasMore = false;
    } catch (e) {
      b.err = String(e instanceof Error ? e.message : e);
    } finally {
      b.loadingMore = false;
    }
  }

  function selectExplore(kind: string, key: string, value?: string) {
    const b = bucket(kind);
    b.active = { key, value };
    void load(kind);
  }

  function onSourceChange(kind: string) {
    const b = bucket(kind);
    b.active = null;
    b.filters = [];
    b.items = [];
    b.err = '';
    b.inputs = {}; // 切源/刷新分类：交互输入态重置（Legado 按源独立存 infoMap）
    void load(kind, undefined, { autoPickFirst: true });
  }

  /** 首次进入某发现页：按 kind 选默认源（仅「具备发现能力 + 未禁用发现」的源）并加载 */
  function ensureLoaded(kind: string) {
    const b = bucket(kind);
    if (!b.sourceId) {
      const st = useSourcesStore();
      const pool = discoverableSources(kind);
      const pick = pool[0];
      if (pick) b.sourceId = pick.id;
    }
    if (!b.items.length && b.sourceId) void load(kind, undefined, { autoPickFirst: true });
  }

  /** 该发现页可选的源（按 kind）。legado 只列「有发现规则且未禁用发现」的源，
   *  没有发现页规则或禁用发现的书源不应出现（对齐 Legado 发现页语义）。 */
  function discoverableSources(kind: string) {
    const st = useSourcesStore();
    return st.sources.filter(
      (s) => s.kind === kind && s.state.enabled && s.state.exploreEnabled && (kind !== 'legado' || s.hasExplore !== false),
    );
  }

  /** 该发现页可选的源（按 kind）——列表直接复用发现能力过滤 */
  function sourcesOf(kind: string) {
    return discoverableSources(kind);
  }

  return { buckets, bucket, load, loadMore, refreshContent, selectExplore, onSourceChange, ensureLoaded, sourcesOf, discoverableSources, setInput };
});
