<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSourcesStore } from '../stores/sources';
import SourcePinButton from '../components/SourcePinButton.vue';
import SourceGroupFilter from '../components/SourceGroupFilter.vue';
import { setSourceState, verifySource, type SourceInfo, type ValidateSummary } from '../api';
import ImportSourcesDialog from '../components/ImportSourcesDialog.vue';

const router = useRouter();
const st = useSourcesStore();

const validating = ref(false);
const validateResult = ref<ValidateSummary | null>(null);
const validateOpen = ref(false);
const verifyingId = ref<string | null>(null);
const batchVerifying = ref(false);

// 选中项（复选框）
const selected = ref<Set<string>>(new Set());
const allSelected = computed(() => st.shownSources.length > 0 && st.shownSources.every((s) => selected.value.has(s.id)));
function toggleSel(id: string) {
  const s = new Set(selected.value);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  selected.value = s;
}
function toggleAll() {
  const s = new Set(selected.value);
  if (allSelected.value) st.shownSources.forEach((x) => s.delete(x.id));
  else st.shownSources.forEach((x) => s.add(x.id));
  selected.value = s;
}

// 批量操作下拉
const batchOpen = ref(false);
const batchBusy = ref(false);
type BatchCmd =
  | 'enable' | 'disable'
  | 'enableSearch' | 'disableSearch'
  | 'enableExplore' | 'disableExplore'
  | 'verify' | 'delete' | 'export';
const BATCH_ITEMS: Array<{ cmd: BatchCmd; label: string; danger?: boolean }> = [
  { cmd: 'enable', label: '✔ 启用选中' },
  { cmd: 'disable', label: '✘ 禁用选中' },
  { cmd: 'enableSearch', label: '🔍 搜索启用' },
  { cmd: 'disableSearch', label: '🔍 搜索禁用' },
  { cmd: 'enableExplore', label: '🗂 发现启用' },
  { cmd: 'disableExplore', label: '🗂 发现禁用' },
  { cmd: 'verify', label: '✓ 批量在线校验（选中）' },
  { cmd: 'export', label: '↧ 导出选中（JSON）' },
  { cmd: 'delete', label: '🗑 删除选中', danger: true },
];

async function runBatch(cmd: BatchCmd) {
  batchOpen.value = false;
  const ids = [...selected.value];
  if (!ids.length) return;
  batchBusy.value = true;
  try {
    if (cmd === 'enable' || cmd === 'disable') {
      const v = cmd === 'enable';
      await Promise.all(ids.map((id) => setSourceState(id, { enabled: v })));
    } else if (cmd === 'enableSearch' || cmd === 'disableSearch') {
      const v = cmd === 'enableSearch';
      await Promise.all(ids.map((id) => setSourceState(id, { searchEnabled: v })));
    } else if (cmd === 'enableExplore' || cmd === 'disableExplore') {
      const v = cmd === 'enableExplore';
      await Promise.all(ids.map((id) => setSourceState(id, { exploreEnabled: v })));
    } else if (cmd === 'verify') {
      batchVerifying.value = true;
      const results: string[] = [];
      let ok = 0;
      for (const id of ids.slice(0, 20)) {
        try {
          const r = await verifySource(id, { keyword: '我的', markOnError: true });
          if (r.ok) ok++;
          else results.push(`${id}: ${r.message}`);
        } catch (e) {
          results.push(`${id}: ${String(e)}`);
        }
      }
      alert(`批量校验完成：${ok}/${Math.min(ids.length, 20)} 通过。${results.length ? '\n' + results.slice(0, 8).join('\n') : ''}`);
      await st.loadMeta(true);
    } else if (cmd === 'delete') {
      if (!confirm(`确认删除选中的 ${ids.length} 个源？`)) return;
      await Promise.all(ids.map((id) => st.remove(id).catch(() => undefined)));
      selected.value = new Set();
    } else if (cmd === 'export') {
      // 逐个取 raw 打包下载
      const out: unknown[] = [];
      for (const id of ids) {
        try {
          const r = await fetch(`/api/sources/${encodeURIComponent(id)}`);
          const j = await r.json();
          if (j.raw) out.push(j.raw);
        } catch { /* 跳过 */ }
      }
      const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `yuedu-sources-${ids.length}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    }
    await st.loadMeta(true);
  } finally {
    batchBusy.value = false;
  }
}

/** 导入源对话框（粘贴文本 / 上传文件·拖拽 / URL 抓取 + 预览 + 去重处理） */
const importOpen = ref(false);
const importMsg = ref('');

onMounted(() => void st.loadMeta());

/** 导入完成 → 提示 + 刷新源列表 */
async function onImported(r: { inserted: number; updated: number; skipped: number; failed: number }) {
  importOpen.value = false;
  importMsg.value = `导入完成 · 新增 ${r.inserted} · 覆盖 ${r.updated} · 跳过 ${r.skipped}${r.failed ? ` · 失败 ${r.failed}` : ''}`;
  await st.loadMeta(true);
}

/** 恢复已删除（清空删除墓碑 + 重扫目录） */
/*
 * `#269` 恢复已删除：改为**选择式对话框**（用户 2026-10-04：不再点一下就全部恢复）。
 * 已删除源只有 id（墓碑不存名字/内容）⇒ 列表显示 id；
 * 「恢复所选」= 只清这些墓碑 + 重扫目录；「清空已删除」= 清空整个墓碑
 * （⚠️ 对文件源两者都意味着源会回来 —— 清空不是「永久删除」，对话框里写明）。
 */
const restoreOpen = ref(false);
const restoreChecked = ref<Set<string>>(new Set());
const restoreBusy = ref(false);
const restoreAllChecked = computed(
  () => st.removedIds.length > 0 && st.removedIds.every((id) => restoreChecked.value.has(id)),
);
const restoreSomeChecked = computed(() => st.removedIds.some((id) => restoreChecked.value.has(id)));
function toggleRestoreAll(): void {
  restoreChecked.value = restoreAllChecked.value ? new Set() : new Set(st.removedIds);
}
function invertRestore(): void {
  const s = new Set<string>();
  for (const id of st.removedIds) if (!restoreChecked.value.has(id)) s.add(id);
  restoreChecked.value = s;
}
function openRestore(): void {
  restoreChecked.value = new Set(st.removedIds); // 默认全选（多数场景是全恢复）
  restoreOpen.value = true;
}
async function restoreSelected(): Promise<void> {
  const ids = [...restoreChecked.value];
  if (!ids.length) return;
  restoreBusy.value = true;
  try {
    const n = await st.doRestoreRemoved(ids);
    importMsg.value = `已恢复 ${n} 个源`;
    restoreOpen.value = false;
  } catch (e) {
    window.alert('恢复失败：' + String(e));
  } finally {
    restoreBusy.value = false;
  }
}
async function clearRemovedList(): Promise<void> {
  if (!confirm(`清空已删除列表（${st.removedIds.length} 个）？这些源都会被重新扫描回来（文件还在磁盘上）。`)) return;
  restoreBusy.value = true;
  try {
    const n = await st.doClearRemoved();
    importMsg.value = `已清空列表（${n} 个源恢复）`;
    restoreOpen.value = false;
  } catch (e) {
    window.alert('清空失败：' + String(e));
  } finally {
    restoreBusy.value = false;
  }
}

async function doValidate() {
  validating.value = true;
  validateResult.value = null;
  try {
    validateResult.value = await st.doValidate();
    validateOpen.value = validateResult.value.failedCount > 0;
  } finally {
    validating.value = false;
  }
}

async function verifyOne(s: SourceInfo) {
  verifyingId.value = s.id;
  try {
    const r = await st.verifyOne(s.id);
    const stages = Object.entries(r.stages).map(([k, v]) => k + (v?.ok ? '✓' : '✗')).join(' ');
    alert(`${r.ok ? '✅ 校验成功' : '❌ ' + r.message + '\n（已写 //error 标记到源注释与分组）'}（${r.respondTime}ms）${stages ? '\n' + stages : ''}`);
  } catch (e) {
    alert('校验出错：' + String(e));
  } finally {
    verifyingId.value = null;
  }
}

async function remove(s: SourceInfo) {
  if (!confirm(`确认删除源「${s.name || s.id}」？`)) return;
  try {
    await st.remove(s.id);
  } catch (e) {
    alert('删除失败：' + String(e));
  }
}

function startEdit(s: SourceInfo) {
  void router.push({ path: '/workshop', query: { id: s.id } });
}
</script>

<template>
  <div>
    <!-- 工具栏 -->
    <div class="card" style="padding: 14px 16px; margin-bottom: 14px">
      <div class="toolbar">
        <button class="btn primary sm" @click="importOpen = true">＋ 导入源</button>
        <!-- `#268` 新建源入口：在「导入源」按钮后面（选引擎 ⇒ 跳规则工坊加载新建源编辑界面） -->
        <el-dropdown trigger="click" @command="(k: string) => router.push(`/workshop?new=${k}`)">
          <button class="btn sm">新建源 ▾</button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="legado">📚 legado 源</el-dropdown-item>
              <el-dropdown-item command="maccms">🎬 CMS 源</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <button v-if="st.removedIds.length" class="btn sm" data-restore-open @click="openRestore">
          ↺ 恢复已删除（{{ st.removedIds.length }}）
        </button>
        <button class="btn sm" :disabled="validating" @click="doValidate">{{ validating ? '校验中…' : '✓ 批量校验（规则）' }}</button>
        <div class="batch-wrap">
          <button class="btn sm" :class="{ primary: selected.size > 0 }" :disabled="!selected.size || batchBusy" @click="batchOpen = !batchOpen">
            ☰ 批量操作{{ selected.size ? `（${selected.size}）` : '' }} ▾
          </button>
          <div v-if="batchOpen" class="batch-menu" @mouseleave="batchOpen = false">
            <div
              v-for="it in BATCH_ITEMS" :key="it.cmd"
              class="batch-item" :class="{ danger: it.danger }"
              @click="runBatch(it.cmd)"
            >{{ it.label }}</div>
          </div>
        </div>
        <span class="v-sep"></span>
        <button class="btn sm" @click="st.exportSources('all')">↧ 导出全部</button>
        <button class="btn sm" @click="st.exportSources('ok')">↧ 导出可读</button>
        <button class="btn sm" @click="st.exportSources('failed')">↧ 导出失败</button>
        <div class="src-count">
          共 <b>{{ st.sources.length }}</b> 源 · 可搜索 <b style="color: var(--green)">{{ st.eligible }}</b>
          · 显示 <b style="color: var(--cy)">{{ st.shownSources.length }}</b>
          <template v-if="selected.size"> · 已选 <b style="color: var(--acc)">{{ selected.size }}</b></template>
        </div>
      </div>

      <!-- 源分类 chips + 筛选行 -->
      <div class="catbar" style="margin: 12px 0 0">
        <span class="cat-label">源分类</span>
        <div class="cat-chip" :class="{ on: st.srcKind === 'all' }" @click="st.srcKind = 'all'">
          全部 <span class="n">{{ st.sources.length }}</span>
        </div>
        <div
          v-for="k in st.kindCounts" :key="k.key"
          class="cat-chip" :class="{ on: st.srcKind === k.key }"
          @click="st.srcKind = k.key"
        >{{ st.kindIcon(k.key) }} {{ k.key }} <span class="n">{{ k.n }}</span></div>
      </div>
      <div class="toolbar" style="margin-top: 10px">
        <input v-model="st.srcQuery" placeholder="搜索 名称 / URL / 注释…" style="flex: 1; min-width: 180px" />
        <!--
          源分组筛选：**与书院/影院/规则工坊共用同一个组件**（2026-09-29 用户实测 ①）。
          此前这里是一个原生 `<select>`，内容只有「全部分组（N）+ 分组名」——
          ① 少「未分组」② 每项没有计数 ⇒ 与其它三个页面「看起来不是一个东西」。
          现在四项内容与观感完全一致（同一份 `SourceGroupFilter` + 同一份 `sourceGroupOptions`）。
        -->
        <div class="src-group-filter">
          <SourceGroupFilter
            v-model="st.srcGroup"
            :options="st.srcGroupOptions"
            :all-count="st.srcGroupPool.length"
            :shown-count="st.shownSources.length"
            label="源"
            empty-text="该分类下暂无分组"
          />
        </div>
        <select v-model="st.srcSort" style="max-width: 160px">
          <option value="default">默认排序</option>
          <option value="customOrder">手动排序值</option>
          <option value="name">名称 A→Z</option>
          <option value="group">分组</option>
          <option value="respondTime">响应时间</option>
          <option value="addedAt">导入时间</option>
        </select>
        <label class="chk"><input type="checkbox" v-model="st.srcOnlyEnabled" /> 仅启用</label>
        <label class="chk"><input type="checkbox" v-model="st.srcOnlyError" /> 仅失败标记</label>
      </div>
    </div>

    <!-- 导入结果提示 -->
    <div v-if="importMsg" class="card src-msg" style="margin-bottom: 14px">
      <span>{{ importMsg }}</span>
      <button class="btn mini ghost" @click="importMsg = ''">知道了</button>
    </div>

    <!-- 校验结果 -->
    <div v-if="validateResult" class="card" style="padding: 12px 16px; margin-bottom: 14px; font-size: 13px">
      <strong>规则校验：</strong> 共 {{ validateResult.total }} · 通过 {{ validateResult.okCount }} · 失败 {{ validateResult.failedCount }}
      <button v-if="validateResult.failedCount" class="btn mini ghost" @click="validateOpen = !validateOpen">
        {{ validateOpen ? '收起' : '展开失败(' + validateResult.failedCount + ')' }}
      </button>
      <ul v-if="validateOpen" class="fail-list">
        <li v-for="r in validateResult.results.filter((x) => !x.ok)" :key="r.id">
          <code>{{ r.kind }} · {{ r.name || r.id }}</code>
          <span v-for="(iss, i) in r.issues" :key="i"> → [{{ iss.level }}] {{ iss.path }}: {{ iss.message }}</span>
        </li>
      </ul>
    </div>

    <!-- 源表格：复选框 + 开关 + 操作（无 全/无 列头按钮） -->
    <ImportSourcesDialog v-if="importOpen" @close="importOpen = false" @imported="onImported" />

    <!-- `#269` 恢复已删除：选择式（复选框 + 全选/反选 + 按选择恢复 + 清空列表） -->
    <div v-if="restoreOpen" class="mask" style="z-index: 1250" @click.self="restoreOpen = false">
      <div style="width: min(560px, 94vw); background: var(--bg-1); border: 1px solid var(--border-strong); border-radius: var(--r); padding: 16px; box-shadow: var(--shadow)">
        <h3 style="margin: 0 0 8px">恢复已删除的源</h3>
        <p style="margin: 0 0 8px; font-size: 12px; color: var(--muted)">
          这些源删除时文件仍保留在磁盘上；勾选要恢复的源，确认后重新扫描回来。
        </p>
        <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 8px">
          <label style="display: inline-flex; gap: 5px; align-items: center; cursor: pointer; font-size: 12px">
            <input
              type="checkbox" data-restore-all
              :checked="restoreAllChecked"
              :indeterminate.prop="restoreSomeChecked && !restoreAllChecked"
              @change="toggleRestoreAll"
            />
            <span>全选</span>
          </label>
          <button class="btn mini" data-restore-invert @click="invertRestore">反选</button>
          <span style="font-size: 12px; color: var(--muted)">已选 {{ restoreChecked.size }} / 共 {{ st.removedIds.length }}</span>
        </div>
        <div style="max-height: 240px; overflow: auto; border: 1px solid var(--border); border-radius: 6px">
          <label
            v-for="id in st.removedIds" :key="id"
            style="display: flex; gap: 8px; align-items: center; padding: 5px 10px; border-bottom: 1px solid var(--border); font-size: 12px; cursor: pointer"
          >
            <input
              type="checkbox" class="restore-check" :value="id"
              :checked="restoreChecked.has(id)"
              @change="restoreChecked.has(id) ? restoreChecked.delete(id) : restoreChecked.add(id)"
            />
            <span style="font-family: var(--mono); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ id }}</span>
          </label>
        </div>
        <div style="display: flex; justify-content: space-between; gap: 8px; margin-top: 14px">
          <button class="btn sm danger" :disabled="restoreBusy" @click="clearRemovedList">清空已删除</button>
          <span style="flex: 1"></span>
          <button class="btn sm" @click="restoreOpen = false">取消</button>
          <button
            class="btn sm primary" data-restore-commit
            :disabled="restoreBusy || restoreChecked.size === 0" @click="restoreSelected"
          >恢复所选 {{ restoreChecked.size }} 个</button>
        </div>
      </div>
    </div>

    <div class="card" style="padding: 4px 12px 10px">
      <table class="tbl">
        <thead>
          <tr>
            <th style="width: 36px"><input type="checkbox" :checked="allSelected" @change="toggleAll" /></th>
            <th>名称</th><th>分组</th><th>类型</th>
            <th>启用</th><th>搜索</th><th>发现</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in st.shownSources" :key="s.id" :title="(s.comment || '') + '\n' + s.id">
            <td><input type="checkbox" :checked="selected.has(s.id)" @change="toggleSel(s.id)" /></td>
            <td>{{ s.name || s.id }}<span v-if="(s.comment || '').includes('//error')" class="src-err" title="校验失败标记">⚠</span></td>
            <td class="src-group" :title="s.group">{{ s.group || '—' }}</td>
            <td><span class="tag">{{ st.kindIcon(s.kind) }} {{ s.kind }}</span></td>
            <td><div class="switch" :class="{ on: s.state.enabled }" @click="st.toggle(s.id, 'enabled', !s.state.enabled)"></div></td>
            <td><div class="switch" :class="{ on: s.state.searchEnabled }" @click="st.toggle(s.id, 'searchEnabled', !s.state.searchEnabled)"></div></td>
            <td><div class="switch" :class="{ on: s.state.exploreEnabled }" @click="st.toggle(s.id, 'exploreEnabled', !s.state.exploreEnabled)"></div></td>
            <td style="white-space: nowrap">
              <!-- `#166` 置顶 / 置底：改上游 `BookSource.customOrder`（`BookSource.kt:46`；
                   列表顺序 = `order by customOrder asc`）。服务端只改这一个数字并落盘。
                   `#236`：置顶改用组件（图标随状态变 + 再次点击取消置顶排回原位）。
                   `#238`：可同时置顶多个，最后置顶的排最顶；置顶态由服务端名单给出（见 store）。 -->
              <SourcePinButton :id="s.id" block @toggle="(id) => st.togglePin(id)" />
              <button class="btn mini" title="置底（显示顺序最后）" @click="st.setOrder(s.id, 'bottom')">⇩</button>
              <button class="btn mini" @click="startEdit(s)">编辑</button>
              <button class="btn mini" :disabled="verifyingId === s.id" @click="verifyOne(s)">验</button>
              <button class="btn mini danger" @click="remove(s)">删</button>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="!st.shownSources.length" class="empty">没有匹配的源。</div>
    </div>
  </div>
</template>

<style scoped>
.src-count { margin-left: auto; font-size: 12px; color: var(--muted); }
.v-sep { width: 1px; height: 18px; background: var(--border-strong); }
.chk { font-size: 12px; color: var(--muted); display: flex; gap: 4px; align-items: center; cursor: pointer; }
.src-err { color: var(--gold); margin-left: 4px; cursor: help; }
.src-group { font-size: 12px; color: var(--muted); max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.src-msg { display: flex; align-items: center; gap: 10px; padding: 10px 14px; font-size: 12.5px; color: var(--green); }
.edit-area {
  width: 100%; font-family: var(--mono); font-size: 12px;
  background: var(--bg-0); color: var(--text);
  border: 1px solid var(--border); border-radius: 8px; padding: 10px; outline: none;
}
.edit-area:focus { border-color: var(--acc-dim); }
.fail-list { margin: 8px 0 0; padding-left: 18px; font-size: 12px; color: var(--danger); line-height: 1.7; }
.fail-list code { color: var(--gold); }
.batch-wrap { position: relative; }
.batch-menu {
  position: absolute; top: calc(100% + 4px); left: 0; z-index: 30;
  min-width: 210px;
  background: var(--bg-2); border: 1px solid var(--border-strong); border-radius: 10px;
  box-shadow: var(--shadow); padding: 5px;
}
.batch-item {
  padding: 8px 12px; border-radius: 7px; cursor: pointer;
  font-size: 12.5px; color: var(--text-1); white-space: nowrap;
}
.batch-item:hover { background: var(--brand-soft); color: #fff; }
.batch-item.danger { color: var(--red); }
.batch-item.danger:hover { background: rgba(255, 84, 112, 0.12); color: var(--red); }

/*
 * 共用组件 `.sg-wrap` 自带 `margin-bottom: 10px`（发现页左栏是竖排，需要它）。
 * 源管理这里是横排 toolbar ⇒ 归零，否则按钮会往下偏 10px、与旁边的 select 不齐。
 */
.src-group-filter { width: 220px; flex: 0 0 auto; }
.src-group-filter :deep(.sg-wrap) { margin-bottom: 0; }
</style>
