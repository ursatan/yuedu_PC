import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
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

  const groupOptions = computed(() => {
    const set = new Set<string>();
    for (const s of sources.value) {
      for (const g of String(s.group ?? '').split(/[,，&]/)) {
        const t = g.trim();
        if (t) set.add(t);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh'));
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
    if (srcGroup.value) list = list.filter((s) => String(s.group ?? '').split(/[,，&]/).some((g) => g.trim() === srcGroup.value));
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
    removedIds,
    loadMeta, toggle, batch, doValidate, doCreate, verifyOne, doBatchVerify, remove, exportSources, kindIcon,
    doRestoreRemoved,
  };
});
