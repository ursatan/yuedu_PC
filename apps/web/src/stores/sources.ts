import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import {
  sourceGroupsOf, matchSourceGroup, sourceGroupOptions,
  type SourceGroupOption,
} from '../source-groups';
import {
  getEngines, getSourcesPayload, setSourceState, deleteSource, validateAll,
  createSource, verifySource, verifyBatch, restoreRemoved,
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

  /**
   * 分组清单的**池子**：源管理页的口径 = 「当前分类下的源」。
   *
   * ⚠️ **这里必须按 `srcKind` 先过滤**（2026-09-28 用户实测报的缺陷）：
   * 此前 `groupOptions` 遍历的是**全部源** ⇒ 点了「maccms 51」之后，右侧下拉里
   * 仍列着 legado 的几十个分组，点进去一条都看不到
   * （正是本仓反复强调的「下拉里有这个分组、选中却 0 条」）。
   * 口径与发现页左栏一致：**按分类过滤，但不受搜索词 / 仅启用 / 仅报错影响** ——
   * 这样每一项的计数就是「切过去能看到多少条」。
   */
  const srcGroupPool = computed(() =>
    srcKind.value === 'all' ? sources.value : sources.value.filter((s) => s.kind === srcKind.value),
  );
  const groupOptions = computed(() => {
    const set = new Set<string>();
    for (const s of srcGroupPool.value) for (const g of sourceGroupsOf(s)) set.add(g);
    return [...set].sort((a, b) => a.localeCompare(b, 'zh'));
  });
  /** 分组清单 + 计数 + 「未分组」兜底桶（规则工坊的下拉用它） */
  const wsGroupOptions = computed<SourceGroupOption[]>(() =>
    sourceGroupOptions(sources.value, { includeUngrouped: true }),
  );

  /**
   * 分类一变，已选分组可能整个消失 ⇒ **清掉它**。
   * 不清的话列表会空着，而界面上看不出「为什么一条都没有」（分组名还挂在下拉里）。
   */
  watch(srcKind, () => {
    if (srcGroup.value && !groupOptions.value.includes(srcGroup.value)) srcGroup.value = '';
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
    groupOptions, kindCounts, shownSources, eligible, allActions,
    // 规则工坊左栏（与源管理页的那组刻意分开，见 wsQuery 注释）
    wsQuery, wsGroup, wsGroupOptions,
    removedIds,
    loadMeta, toggle, batch, doValidate, doCreate, verifyOne, doBatchVerify, remove, exportSources, kindIcon,
    doRestoreRemoved,
  };
});
