import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import {
  hasSourceGroup, matchSourceGroup, sourceGroupOptions,
  type SourceGroupOption,
} from '../source-groups';
import {
  getEngines, getSourcesPayload, setSourceState, deleteSource, validateAll,
  createSource, verifySource, verifyBatch, restoreRemoved, setSourceOrder,
  type SourceInfo, type EngineInfo, type SrcState, type ValidateSummary,
} from '../api';

/** 源/引擎全局状态：源管理、规则工坊、首页共用一份，跨路由不丢。 */
export const useSourcesStore = defineStore('sources', () => {
  const sources = ref<SourceInfo[]>([]);
  const engines = ref<EngineInfo[]>([]);
  const loaded = ref(false);
  /** 被界面删掉、磁盘上仍有文件的源 id（「恢复已删除」按钮据此显示） */
  const removedIds = ref<string[]>([]);

  // 列表筛选（对齐 Legado 书源管理）
  const srcQuery = ref('');
  const srcGroup = ref('');
  const srcKind = ref('all');
  const srcSort = ref('default');
  const srcOnlyEnabled = ref(false);
  const srcOnlyError = ref(false);

  /**
   * **规则工坊**左栏的筛选 —— 与上面那组（源管理页）**刻意分开**。
   *
   * 为什么不共用：两个页面目的不同（源管理＝管全部源；工坊＝挑一个源来编辑），
   * 共用会让「在源管理里筛过的词」跟着跑到工坊，用户会认为「工坊记错了」。
   * 但**必须放在 store 里**：工坊是路由页面，切走（如点书院）再回来组件会重建，
   * 放在组件 `ref` 里就被清空了（2026-09-28 用户实测）。
   */
  const wsQuery = ref('');
  const wsGroup = ref('');

  /* ---------------- `#237` 源类型 / 引擎筛选 ---------------- */
  /** 引擎显示名（用户口径：legado / CMS） */
  const ENGINE_LABELS: Record<string, string> = { legado: 'Legado 书源', maccms: 'CMS 影视' };

  /** 源类型选项 —— 文案照抄用户口径（文本 / 音频 / 图片 / 文件 / 视频） */
  const SOURCE_TYPES = [
    { value: 'text', label: '文本' },
    { value: 'audio', label: '音频' },
    { value: 'image', label: '图片' },
    { value: 'file', label: '文件' },
    { value: 'video', label: '视频' },
  ] as const;
  type SourceType = (typeof SOURCE_TYPES)[number]['value'];

  /**
   * 发现页（书院 / 影院）左栏的源类型筛选。
   * ★ 与 `srcKind`（那是**引擎**分类，给源管理页用）**刻意分开**：
   *   混用会让「在源管理筛了 maccms」连带影响发现页 —— 两个页面的目的不同。
   */
  const discSourceType = ref<'' | SourceType>('');

  /** 规则工坊左栏的引擎筛选 */
  const wsEngine = ref('');
  /**
   * 规则工坊的源类型筛选。
   * ★ 用户口径：「引擎下分类型的，如 legado 源」—— maccms 源恒为 `video`
   *   （服务端 `sourceTypeOf` 的硬事实），给个恒定筛选项没意义 ⇒ 界面上**只在 legado 下出现**。
   */
  const wsSourceType = ref<'' | SourceType>('');

  /** 引擎选项（从已加载的源里取实际出现过的；`demo` 排除 —— 它是内置演示源，不算真源） */
  const engineOptions = computed(() => {
    const seen = new Map<string, number>();
    for (const x of sources.value) {
      if (x.kind === 'demo') continue;
      seen.set(x.kind, (seen.get(x.kind) ?? 0) + 1);
    }
    return [...seen.entries()]
      .map(([value, n]) => ({ value, label: ENGINE_LABELS[value] ?? value, count: n }))
      .sort((a, b) => a.value.localeCompare(b.value));
  });

  /**
   * 某个池子里的各源类型计数（供下拉右侧显示数量）。
   * ★ 计数与过滤**必须同池** —— 否则又是本仓反复出现的「下拉里有这个分组、选中却 0 条」。
   */
  function sourceTypeCounts(pool: ReadonlyArray<{ sourceType?: string }>): Array<{ value: SourceType; label: string; count: number }> {
    return SOURCE_TYPES.map((t) => ({ ...t, count: pool.filter((s) => (s.sourceType ?? 'text') === t.value).length }));
  }

  /** 源类型的**唯一判定**（缺省 = text，与服务端 `sourceTypeOf` 的 default 分支一致） */
  function typeOf(s: { sourceType?: string }): SourceType {
    const t = String(s.sourceType ?? 'text');
    return (SOURCE_TYPES.some((x) => x.value === t) ? t : 'text') as SourceType;
  }

  /** 切引擎后已选源类型不再适用 ⇒ 清掉（否则下拉里挂着却 0 条） */
  watch(wsEngine, () => {
    wsSourceType.value = '';
  });

  /**
   * 分组清单的**池子**：源管理页的口径 = 「当前分类下的源」。
   *
   * ⚠️ **这里必须按 `srcKind` 先过滤**（2026-09-28 用户实测报的缺陷）：
   * 分组清单最初遍历的是**全部源** ⇒ 点了「maccms 51」之后，右侧下拉里
   * 仍列着 legado 的几十个分组，点进去一条都看不到
   * （正是本仓反复强调的「下拉里有这个分组、选中却 0 条」）。
   * 口径与发现页左栏一致：**按分类过滤，但不受搜索词 / 仅启用 / 仅报错影响** ——
   * 这样每一项的计数就是「切过去能看到多少条」。
   */
  const srcGroupPool = computed(() =>
    srcKind.value === 'all' ? sources.value : sources.value.filter((s) => s.kind === srcKind.value),
  );
  /**
   * 源管理页的分组下拉项 —— **与书院/影院/规则工坊同源**（`source-groups.ts`）。
   *
   * 2026-09-29 用户实测 ①：源管理页此前用的是「纯字符串清单」，于是
   * ① 少「未分组」（没有分组的源无法被单独筛出来）② 每一项没有计数
   * ⇒ 与其它三个页面**看起来不是一个东西**。改为同一份 `sourceGroupOptions(pool, { includeUngrouped })`。
   *
   * ⚠️ 池子用 `srcGroupPool`（= 已按 `srcKind` 过滤）而不是全量 `sources`：
   * 否则「全部分组」的计数会把别的分类的源也算进去（见 `srcGroupPool` 的注释）。
   */
  const srcGroupOptions = computed<SourceGroupOption[]>(() =>
    sourceGroupOptions(srcGroupPool.value, { includeUngrouped: true }),
  );
  // ★ `#237`：规则工坊的分组下拉已**移到 `WorkshopView` 本地**（池子要跟随引擎筛选，
  //   放在 store 里就得把「引擎」也传进来 ⇒ 两处池子口径容易漂移）。
  //   保留两份的代价是「一处改了另一处没改」，已删除 store 这份，只留视图内那份。

  /**
   * 分类一变，已选分组可能整个消失 ⇒ **清掉它**。
   * 不清的话列表会空着，而界面上看不出「为什么一条都没有」（分组名还挂在下拉里）。
   *
   * ★ 判据用 `hasSourceGroup`（`source-groups.ts`）而不是内联 `some(...)`：语义只留一份。
   *   注意它对「未分组」哨兵**没有特殊照顾** —— 哨兵只在池子里确实有未分组源时才入列
   *   （见 `sourceGroupOptions`），所以池子换了之后它若消失，同样应当被清回「全部分组」；
   *   这与上一条规则是同一个道理（否则又是「选中却 0 条」）。
   */
  watch(srcKind, () => {
    if (!hasSourceGroup(srcGroupOptions.value, srcGroup.value)) srcGroup.value = '';
  });

  const kindCounts = computed(() => {
    const m = new Map<string, number>();
    for (const s of sources.value) m.set(s.kind, (m.get(s.kind) ?? 0) + 1);
    return [...m.entries()].map(([k, n]) => ({ key: k, n })).sort((a, b) => b.n - a.n);
  });

  const shownSources = computed(() => {
    let list = sources.value.slice();
    const q = srcQuery.value.trim().toLowerCase();
    if (q) {
      list = list.filter((s) =>
        (s.name ?? '').toLowerCase().includes(q) || s.id.toLowerCase().includes(q) || (s.comment ?? '').toLowerCase().includes(q));
    }
    if (srcKind.value !== 'all') list = list.filter((s) => s.kind === srcKind.value);
    // 分组匹配走唯一实现（多组分隔符 / 「未分组」哨兵的语义只写一遍，见 source-groups.ts）
    if (srcGroup.value) list = list.filter((s) => matchSourceGroup(s, srcGroup.value));
    if (srcOnlyEnabled.value) list = list.filter((s) => s.state.enabled);
    if (srcOnlyError.value) list = list.filter((s) => (s.comment ?? '').includes('//error'));
    const by = srcSort.value;
    if (by === 'name') list.sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id, 'zh'));
    else if (by === 'group') list.sort((a, b) => String(a.group ?? '').localeCompare(String(b.group ?? ''), 'zh') || (a.name ?? a.id).localeCompare(b.name ?? b.id, 'zh'));
    else if (by === 'customOrder') list.sort((a, b) => (a.customOrder ?? 0) - (b.customOrder ?? 0));
    else if (by === 'respondTime') list.sort((a, b) => (a.respondTime ?? Infinity) - (b.respondTime ?? Infinity));
    else if (by === 'addedAt') list.sort((a, b) => b.addedAt - a.addedAt);
    return list;
  });

  const eligible = computed(() => sources.value.filter((s) => s.state.enabled && s.state.searchEnabled).length);
  const allActions = computed(() => {
    const set = new Set<string>();
    for (const e of engines.value) for (const c of e.capabilities) set.add(c);
    return [...set];
  });

  async function loadMeta(force = false) {
    if (loaded.value && !force) return;
    engines.value = await getEngines();
    const payload = await getSourcesPayload();
    sources.value = payload.sources;
    removedIds.value = payload.removed;
    loaded.value = true;
  }

  /** 恢复已删除：清空删除墓碑 + 重扫源目录（删掉的文件源全部回来） */
  async function doRestoreRemoved(): Promise<number> {
    const r = await restoreRemoved();
    await loadMeta(true);
    return r.cleared;
  }

  async function toggle(id: string, field: keyof SrcState, val: boolean) {
    const s = sources.value.find((x) => x.id === id);
    if (!s) return;
    const r = await setSourceState(id, { [field]: val });
    s.state = r.state;
  }

  async function batch(field: keyof SrcState, val: boolean) {
    await Promise.all(sources.value.map((s) => setSourceState(s.id, { [field]: val })));
    for (const s of sources.value) s.state = { ...s.state, [field]: val };
  }

  async function doValidate(): Promise<ValidateSummary> {
    return await validateAll();
  }

  async function doCreate(parsed: unknown, preferred: string): Promise<{ id: string; kind: string; name?: string }> {
    const r = await createSource(parsed, preferred);
    await loadMeta(true);
    return r;
  }

  async function verifyOne(id: string) {
    const r = await verifySource(id, { keyword: '我的', markOnError: true });
    await loadMeta(true); // 失败标记写回了源分组/注释 → 刷新列表
    return r;
  }

  async function doBatchVerify(limit: number) {
    const r = await verifyBatch({ limit, concurrency: 4, keyword: '我的', markOnError: true });
    await loadMeta(true);
    return r;
  }

  async function remove(id: string) {
    await deleteSource(id);
    await loadMeta(true);
  }

  /**
   * 源**置顶 / 置底**（`#166`）。
   *
   * 服务端只改 `customOrder` 一个数字（上游实体，见 `api.ts` 的同名注释）⇒ 改完**重载一次元数据**
   * 让新顺序立刻生效。⚠️ **不**用 `updateSource` 回传整份源来实现 —— 那是全量替换。
   */
  /**
   * `#236` 置顶前记下 `customOrder` 原值（取消置顶时要还回去）。
   *
   * ## 为什么必须在前端记
   * 服务端置顶的实现是「`customOrder = 全局 min − 1`」⇒ **原值被覆盖**，
   * 那个数字里不含任何原信息，服务端**无法**自己还原。
   *
   * ⚠️ 这是**内存态**（`Map`），刷新即丢 ⇒ 刷新后取消置顶会回落到 `0`
   *   （上游默认值 `BookSource.kt:46`）。有意接受：为此往源实体塞私有字段会跟着导出/导入到处跑。
   */
  const orderBeforePin = new Map<string, number>();

  /** 这个源当前是否处于「置顶」态 —— `#236` 用来切换按钮图标 */
  function isPinned(id: string): boolean {
    if (orderBeforePin.has(id)) return true;
    const src = sources.value.find((x) => x.id === id);
    if (!src || sources.value.length < 2) return false;
    // 判据 = 它的 customOrder **严格小于其余所有源** ⇒ 就是排在最前那个。
    // ⚠️ 不能用 `customOrder < 0`：用户手动排过序时也可能出现负数，那样会把「本来就靠前的」误判成置顶。
    const others = sources.value.filter((x) => x.id !== id).map((x) => Number(x.customOrder ?? 0));
    if (!others.length) return false;
    return Number(src.customOrder ?? 0) < Math.min(...others);
  }

  /**
   * `#236` **切换置顶**：已置顶 ⇒ 取消置顶（排回原位）；未置顶 ⇒ 置顶。
   *
   * 「原位」优先用 `orderBeforePin` 的记忆值；没有记忆（刷新后）⇒ 服务端回落 0。
   */
  async function togglePin(id: string): Promise<void> {
    if (isPinned(id)) {
      const restore = orderBeforePin.get(id);
      orderBeforePin.delete(id);
      await setOrder(id, 'reset', restore);
      return;
    }
    await setOrder(id, 'top');
  }

  async function setOrder(id: string, position: 'top' | 'bottom' | 'reset', restoreOrder?: number) {
    if (position === 'reset') orderBeforePin.delete(id);
    else if (position === 'top' && !orderBeforePin.has(id)) {
      // 只在「还没记过」时记 —— 连续点两次置顶不该把 min−1 记成原值
      const src = sources.value.find((x) => x.id === id);
      orderBeforePin.set(id, Number(src?.customOrder ?? 0));
    }
    await setSourceOrder(id, position, restoreOrder);
    /**
     * ★ 顺带把「源管理」的排序切成**手动排序值**。
     *
     * 为什么必须做：源管理的默认排序是 `'default'`（即服务端给的顺序，**不看 `customOrder`**）
     * ⇒ 只改 `customOrder` 的话列表**纹丝不动**，用户看到的是「点了置顶没反应」。
     * 用户刚表达的就是「我要调顺序」这个意图，切到按 `customOrder` 排是**顺着他**的，
     * 而且下拉框会自己显示成「手动排序值」，能解释为什么顺序变了。
     */
    srcSort.value = 'customOrder';
    await loadMeta(true);
  }

  function exportSources(filter: 'all' | 'ok' | 'failed') {
    const url = `/api/sources/export?filter=${filter}&kind=legado`;
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function kindIcon(kind: string): string {
    const map: Record<string, string> = { book: '📚', video: '🎬', article: '📰', audio: '🎧', demo: '🧪' };
    return map[kind] ?? '•';
  }

  return {
    sources, engines, loaded,
    srcQuery, srcGroup, srcKind, srcSort, srcOnlyEnabled, srcOnlyError,
    srcGroupOptions, srcGroupPool, kindCounts, shownSources, eligible, allActions,
    // 规则工坊左栏（与源管理页的那组刻意分开，见 wsQuery 注释）
    wsQuery, wsGroup,
    // `#237` 源类型 / 引擎筛选
    SOURCE_TYPES, discSourceType, wsEngine, wsSourceType, engineOptions, sourceTypeCounts, typeOf,
    removedIds,
    loadMeta, toggle, batch, doValidate, doCreate, verifyOne, doBatchVerify, remove, exportSources, kindIcon,
    doRestoreRemoved,
    // `#166`：源置顶 / 置底（改上游 `customOrder`）；`#236` 追加 togglePin / isPinned
    setOrder,
    togglePin,
    isPinned,
  };
});
