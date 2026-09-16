import { defineStore } from 'pinia';
import { ref } from 'vue';
import { aggregateSearch, runAction, type EngineEvent, type ScanSummary } from '../api';

/** 聚合搜索状态：切页 / 进详情后返回，保留上次结果（对齐 OmniFlow S7 会话保持）。 */
export const useSearchStore = defineStore('search', () => {
  const keyword = ref('');
  const items = ref<Array<Record<string, unknown>>>([]);
  const searching = ref(false);
  const status = ref('');
  const scanLimit = ref(20);
  const scanConcurrency = ref(4);
  const scan = ref<ScanSummary | null>(null);
  const failedOpen = ref(false);

  // 搜索范围：源类型（'all' = 全部）+ 该类型下的源分组（'' = 不限分组）
  const scopeKind = ref('all');
  const scopeGroup = ref('');

  async function doSearch(kw?: string) {
    if (kw !== undefined) keyword.value = kw;
    if (!keyword.value.trim()) return;
    items.value = [];
    scan.value = null;
    searching.value = true;
    status.value = '搜索中…';
    try {
      await aggregateSearch(
        keyword.value,
        {
          limit: scanLimit.value,
          concurrency: scanConcurrency.value,
          kinds: scopeKind.value === 'all' ? undefined : [scopeKind.value],
          groups: scopeGroup.value ? [scopeGroup.value] : undefined,
        },
        (ev: EngineEvent) => {
          if (ev.type === 'items') {
            items.value.push(...(ev.items as Array<Record<string, unknown>>).map((it) => ({ ...it, sourceId: ev.sourceId })));
          } else if (ev.type === 'scan') {
            scan.value = { scanned: ev.scanned, ok: ev.ok, failed: ev.failed };
            const done = ev.scanned.length;
            const ok = ev.ok.length;
            const fail = Object.keys(ev.failed).length;
            status.value = `完成：收到 ${items.value.length} 条结果｜扫描 ${done} 个源（成功 ${ok} · 失败 ${fail}）`;
          }
        },
      );
      if (!scan.value) status.value = `完成：收到 ${items.value.length} 条结果`;
    } catch (e) {
      status.value = '搜索出错：' + String(e);
    } finally {
      searching.value = false;
    }
  }

  /** 单源调试运行（规则工坊用） */
  const dbgSourceId = ref('');
  const dbgAction = ref('search');
  const dbgKeyword = ref('剑来');
  const dbgRunning = ref(false);
  const dbgOutput = ref('');
  const dbgError = ref('');

  async function doRun() {
    dbgRunning.value = true;
    dbgOutput.value = '';
    dbgError.value = '';
    try {
      const r = await runAction(dbgSourceId.value, dbgAction.value, { keyword: dbgKeyword.value });
      dbgOutput.value = JSON.stringify(r, null, 2);
    } catch (e) {
      dbgError.value = String(e instanceof Error ? e.message : e);
    } finally {
      dbgRunning.value = false;
    }
  }

  return {
    keyword, items, searching, status, scanLimit, scanConcurrency, scan, failedOpen, scopeKind, scopeGroup, doSearch,
    dbgSourceId, dbgAction, dbgKeyword, dbgRunning, dbgOutput, dbgError, doRun,
  };
});
