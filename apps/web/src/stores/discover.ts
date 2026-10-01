import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { runAction } from '../api';
import { loadViewMode, saveViewMode, type DiscoverViewMode } from '../utils/discover-view-mode';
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
  /**
   * **排队中的重算请求**（进行中改值用，只保留最后一次）。
   * 见 `load()` 里 `b.loading` 分支的长注释：丢弃 = 子分类列表不刷新。
   */
  queued: { action?: string; opts: { autoPickFirst?: boolean } } | null;
  /**
   * —— 左侧栏「查看态」（**必须按 kind 分桶**）——
   *
   * ⚠️ 2026-09-26 修（用户实测 ①「筛选框没有隔离」）：书院(`/discovery/books`) 与影院
   * (`/discovery/video`) 用的是**同一个路由组件 DiscoverView**，Vue Router 会**复用组件实例**
   * ⇒ 组件级 `ref('')` 在切换时不会重建，书源里输入的文字会原样出现在影院页。
   *
   * 放进按 kind 分桶的 state（而不是组件 ref、也不是「切 kind 时清空」）的原因：
   * 三者都应当**按发现页各自记住**，且**跨路由往返不丢**（与 `sourceId`/`active` 同一语义）。
   */
  /** 源列表筛选词 */
  srcQuery: string;
  /** 源分组筛选（'' = 全部分组） */
  srcGroup: string;
  /** 内容区视图：多列 / 列表 / 横屏 */
  viewMode: DiscoverViewMode;
}

/**
 * 内容区视图模式（用户 2026-10-01 定义）。
 * · `grid`多列网格，封面竖版（2:3 / 3:4）
 * · `list` 列表卡片，**列数自适应** 1/2/3（宽屏自动多列，避免右侧大片空白）
 * · `wide`  横屏卡片网格，封面横版
 *
 * ⚠️ 「瀑布流」**已按用户要求移除**（原来是个 `seg-disabled` 的占位按钮，从没实现过）。
 * 用户原话：「移除瀑布，保留多列」—— 留着假按钮只会让人以为有这功能。
 *
 * 持久化的读写与白名单校验全在 `utils/discover-view-mode.ts`（**决策只此一份**，
 * 且 `normalizeViewMode` 可单测 —— localStorage 是外部输入，不能靠类型断言蒙过去）。
 */
export type { DiscoverViewMode } from '../utils/discover-view-mode';

function blank(): DiscState {
  return { sourceId: '', loading: false, err: '', items: [], filters: [], hint: '', active: null, loadedAt: 0, page: 1, hasMore: false, loadingMore: false, refreshing: false, inputs: {}, queued: null, srcQuery: '', srcGroup: '', viewMode: loadViewMode() };
}

/** 发现页状态：home 拉首页 / category 按筛选组拉分类。按 kind 分桶互不干扰、跨路由保留。 */
export const useDiscoverStore = defineStore('discover', () => {
  const buckets = ref<Record<string, DiscState>>({});

  function bucket(kind: string): DiscState {
    if (!buckets.value[kind]) buckets.value[kind] = blank();
    return buckets.value[kind]!;
  }

  /**
   * 切内容区视图并**落盘**（用户 2026-10-01：「按钮组，持久化（记忆布局）」）。
   *
   * ## 为什么落 localStorage 而不是服务端
   * 契约里**没有对应实体**（与 `navMode` / 字典规则 / 音量倍速同类）⇒ 硬塞进 24 个 user 端点
   * 等于造第二份真相源。而它纯粹是「这台机器上我习惯怎么看列表」，跟账号无关。
   *
   * ## 为什么写这里而不是组件里 watch
   * `bucket()` 在**首次进入某个发现页**时才建桶，而 `viewMode` 是**全局一份**的偏好
   * ⇒ 读时用 `loadViewMode()`播种即可（见 `blank()`）；写时必须集中在一处，
   * 免得某个组件改完忘了落盘（那正是「刷新页面布局又回去了」的成因）。
   */
  function setViewMode(kind: string, mode: DiscoverViewMode) {
    const b = bucket(kind);
    if (b.viewMode === mode) return;
    b.viewMode = mode;
    // 落盘失败（隐私模式/配额满）时**内存里仍生效**，只是不跨会话。
    // ⚠️ 不抛：布局切换是次要功能，为它打断交互反而更糟（这段语义在 saveViewMode 的注释里）。
    saveViewMode(mode);
  }

  async function load(kind: string, action?: string, opts: { autoPickFirst?: boolean } = {}) {
    const b = bucket(kind);
    if (!b.sourceId) return;
    /**
     * ⚠️ **进行中改值必须排队，绝不能丢弃**（2026-09-23 修）。
     *
     * 此前这里是 `if (!b.sourceId || b.loading) return;` —— 而 `setInput`（改 select/toggle/text）
     * 与 `selectExplore`（点分类 chip）都是「清掉旧选择 → 立刻 load」的写法：
     * 只要上一次 load 还在飞，这次改值就被**静默吞掉**，`exploreUrl` 脚本没重跑，
     * 子分类列表保持旧的一批 —— 用户可见症状正是
     * 「子分类有时展开、有时不展开」（取决于上一次请求是否刚好结束）。
     *
     * 触发条件很容易满足：🏷七猫[官方]v3.1 的 exploreUrl 有 41 个 URL 项、还要跑游客登录，
     * 单次 home 就要 2~5s；在这期间点「📁 选择分组」「📜 分类」等 select 必然被吞。
     *
     * 对齐 Legado：`ExploreAdapter.Type.select.onItemSelected` 里 `infoMap[title] = …` 之后
     * **必定执行 `kind.action`**（源的 action 内部会调 `java.refreshExplore()` → `reUiView`
     * → `clearExploreKindsCache()` + 重跑 `exploreKinds()` → 刷新列表），没有任何「丢弃」路径。
     *
     * 做法：记下**最后一次**请求参数，当前请求结束后补跑（连点只保留最后一次，不堆积）。
     */
    if (b.loading) {
      b.queued = { ...(action !== undefined ? { action } : {}), opts };
      return;
    }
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
    // 补跑排队中的那次（改值/按钮动作在飞行期间到达）—— 先于 autoPickFirst，
    // 因为补跑本身就是更「新」的用户意图。
    const queued = b.queued;
    b.queued = null;
    if (queued) {
      await load(kind, queued.action, queued.opts);
      return;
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
    b.queued = null; // 换源是「全新意图」，飞行期间排队的旧请求作废
    void load(kind, undefined, { autoPickFirst: true });
  }

  /**
   * 「重算分类」按钮：**保留交互输入态**，重跑 `exploreUrl` 脚本（Legado `java.refreshExplore()`
   * → `SourceLoginJsExtensions.Callback.reUiView` → `clearExploreKindsCache()` + 重跑 `exploreKinds()`）。
   *
   * 与 `onSourceChange` 的区别：那个是「换源/重置」（会清掉交互输入态），这个只重算。
   * 交互控件改值现在会自动重算（见 `load()` 的排队逻辑），所以这个按钮是手动兜底。
   */
  async function reloadCategories(kind: string) {
    const b = bucket(kind);
    if (!b.sourceId) return;
    b.active = null; // 置空 → load 走 home 语义（重跑 exploreUrl），而不是 category
    await load(kind);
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

  return { buckets, bucket, load, loadMore, refreshContent, selectExplore, onSourceChange, reloadCategories, ensureLoaded, sourcesOf, discoverableSources, setInput, setViewMode };
});
