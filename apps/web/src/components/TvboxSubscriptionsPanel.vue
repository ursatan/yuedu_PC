<script setup lang="ts">
/**
 * `#918`/`#937` TVBox 订阅链接管理（源管理 →「导入源」→ TVBox 站点源）。
 *
 * 列表只存「单仓」：
 *  - 多仓（`storeHouse`）导入时拆成多个单仓；
 *  - 单仓（`urls`）原样存一条（仓内多条线路在启用时才展开）；
 *  - 单线路（`sites`/`lives`/`spider`）当成一个单仓。
 *
 * 导入阶段**不做站源预览**；点「启用」时才展开仓内所有线路，逐站预览
 * 「新增 / 重复 / 更新」，确认后才真正入库。
 */
import { computed, onMounted, ref } from 'vue';

import {
  activateTvboxSubscription,
  getTvboxSubscriptions,
  importTvboxSubscription,
  previewActivateTvboxSubscription,
  putTvboxSubscriptions,
  type TvboxActivatePreview,
  type TvboxActiveRepo,
  type TvboxSubscription,
} from '../api';
import { useSourcesStore } from '../stores/sources';

const sourcesStore = useSourcesStore();

/**
 * `#946` 「本地包 / 本地蜘蛛」搬进本 tab（用户要求）——它们本质都是 TVBox 站点源的注入方式，
 * 放在源管理工具栏上既不属于书源也不属于 RSS。按钮的实际逻辑仍在 `SourceManagerView`，
 * 这里只负责冒泡（面板是展示层，不该自己解 zip）。
 */
defineProps<{ packageBusy?: boolean; spiderBusy?: boolean }>();
const emit = defineEmits<{ (e: 'import-package'): void; (e: 'import-spider'): void }>();

const items = ref<TvboxSubscription[]>([]);
/** `#919` 当前启用的仓库（服务端台账） */
const active = ref<TvboxActiveRepo | null>(null);
/** 正在启用的订阅 id（按钮/行显示进度） */
const activatingId = ref('');
/** 正在做启用预览的订阅 id */
const previewingId = ref('');
const loading = ref(true);
const busy = ref(false);
const err = ref('');
const notice = ref('');

const name = ref('');
const url = ref('');

/** `#937` 启用前预览（展开仓内所有线路后的站源判定） */
const activatePreview = ref<TvboxActivatePreview | null>(null);

const editId = ref('');
const editName = ref('');
const editUrl = ref('');

const VERDICT_LABEL = { new: '新增', dup: '重复', update: '更新' } as const;

/** 预览表最多渲染多少站，避免大仓（上千站）把页面卡住 */
const MAX_PREVIEW_ROWS = 300;
const previewRows = computed(() => activatePreview.value?.entries.slice(0, MAX_PREVIEW_ROWS) ?? []);
const previewTrimmed = computed(
  () => Math.max(0, (activatePreview.value?.entries.length ?? 0) - previewRows.value.length),
);

function fail(e: unknown, prefix: string): void {
  err.value = prefix + (e instanceof Error ? e.message : String(e));
}

async function load(): Promise<void> {
  loading.value = true;
  err.value = '';
  try {
    const r = await getTvboxSubscriptions();
    items.value = r.items;
    active.value = r.active;
  } catch (e) {
    fail(e, '订阅列表加载失败：');
  } finally {
    loading.value = false;
  }
}

/** 导入：只把仓存进列表（多仓自动拆单仓），同一地址重复导入由服务端拒绝 */
async function doImport(): Promise<void> {
  if (busy.value) return;
  const u = url.value.trim();
  if (!u) {
    err.value = '请填写订阅地址';
    return;
  }
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    const r = await importTvboxSubscription({ name: name.value.trim(), url: u });
    items.value = r.items;
    name.value = '';
    url.value = '';
    const more = r.warnings.length
      ? `；${r.warnings.slice(0, 2).join('；')}${r.warnings.length > 2 ? ` 等 ${r.warnings.length} 条` : ''}`
      : '';
    notice.value =
      (r.kind === 'multi' ? `已按多仓拆成 ${r.added} 个单仓` : `已导入 ${r.added} 个仓`) +
      (r.skipped ? ` · 跳过已在列表中的 ${r.skipped} 个` : '') +
      more;
  } catch (e) {
    fail(e, '导入失败：');
  } finally {
    busy.value = false;
  }
}

/**
 * 点击订阅 = 先展开线路做启用预览。
 *
 * 切换仓库会清理上一仓导入的源：台账只记「上次导入的 id + 当时 raw 指纹」，
 * 用户手动添加的源不在台账里；改过的源指纹变了会保留 —— 所以确认文案只说
 * 「台账内且未改动的源」，不承诺「全部删除」。
 */
async function beginActivate(s: TvboxSubscription): Promise<void> {
  if (busy.value || activatingId.value || previewingId.value) return;
  if (active.value && active.value.subscriptionId !== s.id) {
    const ok = confirm(
      `切换到「${s.name}」？\n\n` +
      `上次启用「${active.value.name}」时台账里记了 ${active.value.sourceCount} 条源；\n` +
      '只清理其中未被你手动改过、且新仓也不包含的源，不会动你自己添加的源。',
    );
    if (!ok) return;
  }
  previewingId.value = s.id;
  err.value = '';
  notice.value = '';
  activatePreview.value = null;
  try {
    const p = await previewActivateTvboxSubscription(s.id);
    activatePreview.value = p;
    if (p.warnings.length) {
      notice.value = p.warnings.slice(0, 2).join('；') + (p.warnings.length > 2 ? ` 等 ${p.warnings.length} 条` : '');
    }
  } catch (e) {
    fail(e, '预览失败：');
  } finally {
    previewingId.value = '';
  }
}

function cancelActivation(): void {
  activatePreview.value = null;
}

/** 确认启用：真正入库，并清理上一仓未改动的源 */
async function confirmActivation(): Promise<void> {
  const p = activatePreview.value;
  if (!p || busy.value || activatingId.value) return;
  const s = items.value.find((x) => x.id === p.subscriptionId);
  if (!s) {
    activatePreview.value = null;
    return;
  }
  activatingId.value = s.id;
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    const r = await activateTvboxSubscription(s.id);
    const g = await getTvboxSubscriptions();
    items.value = g.items;
    active.value = g.active ?? r.active;
    // 源管理页/发现页共用 store：启用后立即刷新，关掉对话框就能看到新列表
    await sourcesStore.loadMeta(true);
    activatePreview.value = null;
    const lineText = r.lines.length > 1 ? ` · ${r.lines.length} 条线路` : '';
    notice.value =
      `已启用「${s.name}」${lineText} · 导入 ${r.inserted} · 更新 ${r.updated}` +
      (r.skipped ? ` · 跳过 ${r.skipped}` : '') +
      (r.failed ? ` · 失败 ${r.failed}` : '') +
      (r.removed ? ` · 清理上一仓 ${r.removed} 条` : '') +
      (r.kept ? ` · 保留改动过的 ${r.kept} 条` : '');
  } catch (e) {
    fail(e, '启用失败：');
  } finally {
    activatingId.value = '';
    busy.value = false;
  }
}

function startEdit(s: TvboxSubscription): void {
  editId.value = s.id;
  editName.value = s.name;
  editUrl.value = s.url;
  err.value = '';
  notice.value = '';
}

function cancelEdit(): void {
  editId.value = '';
  editName.value = '';
  editUrl.value = '';
}

async function saveEdit(): Promise<void> {
  const id = editId.value;
  if (!id || busy.value) return;
  const u = editUrl.value.trim();
  if (!u) {
    err.value = '地址不能为空';
    return;
  }
  const next = items.value.map((s) =>
    s.id === id
      ? { ...s, name: editName.value.trim() || s.name, url: u, updatedAt: Date.now() }
      : s,
  );
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    items.value = await putTvboxSubscriptions(next);
    cancelEdit();
    notice.value = '已保存修改';
  } catch (e) {
    fail(e, '保存失败：');
  } finally {
    busy.value = false;
  }
}

async function remove(s: TvboxSubscription): Promise<void> {
  if (busy.value) return;
  if (!confirm(`删除 TVBox 订阅「${s.name}」？\n\n只删地址簿记录，已导入的源不受影响。`)) return;
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    items.value = await putTvboxSubscriptions(items.value.filter((x) => x.id !== s.id));
    if (editId.value === s.id) cancelEdit();
    notice.value = '已删除';
  } catch (e) {
    fail(e, '删除失败：');
  } finally {
    busy.value = false;
  }
}

/** 复制地址：优先 Clipboard API；非安全上下文（http 局域网）退回 textarea */
async function copy(s: TvboxSubscription): Promise<void> {
  err.value = '';
  notice.value = '';
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(s.url);
    } else {
      const ta = document.createElement('textarea');
      ta.value = s.url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    notice.value = `已复制「${s.name}」的地址`;
  } catch (e) {
    fail(e, '复制失败：');
  }
}

onMounted(() => void load());
</script>

<template>
  <div class="tvs">
    <!-- `#946` 本地包（zip）/ 本地蜘蛛（.py/.js）：TVBox 专属入口，和地址导入并列 -->
    <div class="tvs-tools">
      <button class="btn sm" data-package-import :disabled="packageBusy" @click="emit('import-package')">
        📦 {{ packageBusy ? '解包中…' : '导入本地包（zip）' }}
      </button>
      <button class="btn sm" data-spider-import :disabled="spiderBusy" @click="emit('import-spider')">
        🧩 {{ spiderBusy ? '导入中…' : '导入本地蜘蛛（.py/.js）' }}
      </button>
      <span class="hint">
        本地包 = TVBox 的 zip 包（解包后取主配置预览，不直接入库）；本地蜘蛛 = 源要用的
        <code>.py</code> / <code>.js</code> 脚本（落盘即生效，无预览）
      </span>
    </div>
    <div class="tvs-form">
      <div class="row">
        <span class="lab">名称</span>
        <input
          v-model="name" class="inp" data-tvbox-sub-name
          placeholder="单仓 / 单线路用这个名称；多仓会改用仓库名"
          @keyup.enter="doImport"
        />
      </div>
      <div class="row">
        <span class="lab">地址</span>
        <input
          v-model="url" class="inp" data-tvbox-sub-url
          placeholder="https://…；clan://localhost/TVBox/lib/x.json；file://TVBox/lib/cms.txt"
          @keyup.enter="doImport"
        />
        <button class="btn sm primary" :disabled="busy" data-tvbox-sub-import @click="doImport">
          {{ busy ? '⟳ 导入中…' : '导入' }}
        </button>
      </div>
      <div class="hint">
        支持多仓（<code>storeHouse</code>，导入时拆成多个单仓）、单仓（<code>urls</code>，仓内多条线路）、
        单线路（<code>sites</code> / <code>lives</code> / <code>spider</code>）。导入只把仓存进列表，不预览站源；
        同一地址重复导入会被拒绝。本地地址以 <code>data\TVBox</code> 为根解析
        <code>clan://localhost/TVBox/…</code> 与 <code>file://TVBox/…</code>；
        <b>扩展名不限 <code>.json</code></b> —— <code>.txt</code> 也认（按内容判 JSON，
        实测 <code>lib/cms.txt</code>、<code>ok.txt</code> 都能导入；<code>A.txt</code> 这种加密壳也能解）。
        <br />
        <b>点击列表项 = 展开仓内线路并预览站源</b>（新增 / 重复 / 更新），确认后才入库；
        切换到别的仓时，会清理上一仓导入且未被你改过的源，不会影响你手动添加的源。
      </div>
    </div>

    <div v-if="err" class="err">{{ err }}</div>
    <div v-else-if="notice" class="notice">{{ notice }}</div>

    <!-- `#937` 启用预览：展开仓内所有线路后，逐站标「新增 / 重复 / 更新」 -->
    <div v-if="activatePreview" class="pv">
      <div class="pv-head">
        <span class="tag acc">启用预览</span>
        <span>{{ activatePreview.name }} · {{ activatePreview.summary.lines }} 条线路</span>
        <span class="pv-hint">
          新增 {{ activatePreview.summary.new }} · 重复 {{ activatePreview.summary.dup }} ·
          更新 {{ activatePreview.summary.update }}
          <template v-if="activatePreview.summary.errors"> · 错误 {{ activatePreview.summary.errors }}</template>
        </span>
      </div>
      <div v-if="activatePreview.errors.length" class="pv-warn">
        部分线路失败：{{ activatePreview.errors.slice(0, 2).map((e) => `${e.name}：${e.error}`).join('；') }}
        <template v-if="activatePreview.errors.length > 2"> 等 {{ activatePreview.errors.length }} 条</template>
      </div>
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th style="width: 160px">线路</th>
              <th>站点</th>
              <th style="width: 76px">判定</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(e, i) in previewRows" :key="`${e.line}-${i}`">
              <td class="ell" :title="e.line">{{ e.line }}</td>
              <td class="ell" :title="e.name">{{ e.name }}</td>
              <td>
                <span class="tag" :class="e.verdict === 'new' ? 'green' : e.verdict === 'update' ? 'blue' : 'orange'">
                  {{ VERDICT_LABEL[e.verdict] }}
                </span>
              </td>
            </tr>
            <tr v-if="!activatePreview.entries.length">
              <td colspan="3" class="empty-row">没有解析到可导入的站点</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="previewTrimmed > 0" class="pv-hint">
        仅显示前 {{ previewRows.length }} 站，另有 {{ previewTrimmed }} 站未展示（启用时仍会全部导入）。
      </div>
      <div class="pv-foot">
        <button class="btn sm ghost" :disabled="busy" @click="cancelActivation">取消</button>
        <button
          class="btn sm primary" :disabled="busy || !activatePreview.entries.length"
          data-tvbox-activate-commit @click="confirmActivation"
        >
          {{ busy ? '⟳ 启用中…' : `确认启用（${activatePreview.summary.lines} 条线路）` }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="hint">⟳ 加载订阅…</div>
    <div v-else-if="!items.length" class="empty">
      还没有 TVBox 订阅。填入名称与地址后点「导入」；多仓地址会自动拆成可编辑的单仓列表。
    </div>
    <ul v-else class="subs">
      <li
        v-for="s in items" :key="s.id"
        class="sub-item"
        :class="{ on: active?.subscriptionId === s.id, activating: activatingId === s.id || previewingId === s.id }"
        :data-tvbox-sub-id="s.id"
      >
        <template v-if="editId === s.id">
          <div class="edit">
            <input v-model="editName" class="inp" placeholder="名称" />
            <input v-model="editUrl" class="inp" placeholder="地址" @keyup.enter="saveEdit" />
            <div class="ops">
              <button class="btn mini primary" :disabled="busy" @click="saveEdit">保存</button>
              <button class="btn mini ghost" :disabled="busy" @click="cancelEdit">取消</button>
            </div>
          </div>
        </template>
        <template v-else>
          <!-- 仓库名 + 链接；完整地址放 title（hover）里 -->
          <div
            class="sub-main"
            :title="`${s.url}\n点击展开并预览这个仓的站源`"
            :data-tvbox-sub-activate="s.id"
            @click="beginActivate(s)"
          >
            <div class="sub-name">
              {{ s.name }}
              <span v-if="active?.subscriptionId === s.id" class="tag green">使用中</span>
            </div>
            <div class="sub-meta">
              <span class="ell" :title="s.url">{{ s.url }}</span>
              <span v-if="previewingId === s.id"> · ⟳ 解析中…</span>
              <span v-else-if="activatingId === s.id"> · ⟳ 启用中…</span>
              <span v-else> · 点击启用</span>
            </div>
          </div>
          <div class="ops" @click.stop>
            <button
              class="btn mini" :class="{ primary: !active || active.subscriptionId !== s.id }"
              :disabled="busy || !!activatingId || !!previewingId" data-tvbox-sub-enable @click="beginActivate(s)"
            >{{ previewingId === s.id ? '⟳ 解析中…' : activatingId === s.id ? '⟳ 启用中…' : '▶ 启用' }}</button>
            <button class="btn mini ghost" :disabled="busy || !!activatingId || !!previewingId" @click="startEdit(s)">编辑</button>
            <button class="btn mini ghost" :disabled="busy || !!activatingId || !!previewingId" @click="copy(s)">复制</button>
            <button class="btn mini ghost" :disabled="busy || !!activatingId || !!previewingId" @click="remove(s)">删除</button>
          </div>
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* R80（用户实测）：仓库列表变长时**只在列表区域**出竖直滚动条，不再把导入对话框整体撑高。
   前提：宿主 `.dlg` 封顶 92vh、`.dlg-body` 是 flex:1/min-height:0 的可收缩区（见 ImportSourcesDialog）。
   这里 `.tvs` 也要能收缩（min-height:0），`.subs` 用 `flex:1 + overflow-y:auto` 吃掉剩余高度。 */
.tvs { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.tvs-tools {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid var(--border);
}
.tvs-tools .hint { font-size: 12px; color: var(--text-2); }
.tvs-form {
  border: 1px solid var(--border); border-radius: 10px;
  padding: 10px 12px; background: var(--bg-0);
  display: flex; flex-direction: column; gap: 6px;
}
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.lab { font-size: 12px; color: var(--muted); min-width: 44px; }
.inp {
  flex: 1; min-width: 220px;
  background: var(--bg-0); color: var(--text);
  border: 1px solid var(--border); border-radius: 8px;
  padding: 7px 10px; font-size: 12.5px; outline: none;
  font-family: inherit;
}
.inp:focus { border-color: var(--acc-dim); }
.hint { font-size: 11.5px; color: var(--muted); line-height: 1.7; }
.hint code, .empty code {
  font-family: var(--mono); font-size: 11px;
  background: var(--bg-2); border-radius: 4px; padding: 0 3px;
}
.err { font-size: 12px; color: var(--red); line-height: 1.7; }
.notice { font-size: 12px; color: var(--green); line-height: 1.7; }
.empty {
  border: 1px dashed var(--border-strong); border-radius: 10px;
  padding: 22px 16px; text-align: center; color: var(--muted);
  font-size: 12.5px; line-height: 1.7;
}
.subs {
  list-style: none; margin: 0; padding: 0;
  display: flex; flex-direction: column; gap: 8px;
  /* R80：列表是**唯一**滚动区（`flex:1` 吃满剩余高度，`min-height:0` 才允许收缩）。
     `padding-right` 给滚动条留位，避免压住右侧的操作按钮。 */
  flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-right: 4px;
}
.sub-item {
  display: flex; align-items: center; gap: 10px;
  border: 1px solid var(--border); border-radius: 10px;
  padding: 9px 12px; background: var(--bg-0);
}
/* `#919` 当前启用的仓 / 启用中：左侧色条 + 轻微底色，和普通项区分开 */
.sub-item.on { border-color: var(--acc-dim); box-shadow: inset 3px 0 0 var(--acc); }
.sub-item.activating { opacity: 0.7; }
.sub-main { flex: 1; min-width: 0; cursor: pointer; }
.sub-main:hover .sub-name { color: var(--acc); }
.tag.green { color: var(--green); border-color: var(--green); }
.sub-name {
  display: flex; align-items: center; gap: 6px;
  font-size: 13px; color: var(--text);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.sub-meta {
  display: flex; align-items: center; gap: 4px;
  font-size: 11px; color: var(--muted); margin-top: 3px;
  min-width: 0;
}
.sub-meta .ell { flex: 0 1 auto; min-width: 0; }
.ell { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ops { display: flex; gap: 6px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
.edit { flex: 1; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.edit .inp { min-width: 180px; }

/* 启用预览 */
.pv { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: var(--bg-0); }
.pv-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; color: var(--text-1); }
.pv-hint { color: var(--muted); font-size: 11.5px; }
.pv-warn { margin-top: 6px; font-size: 11.5px; color: var(--orange); line-height: 1.6; }
.tbl-wrap { margin-top: 8px; max-height: 240px; overflow: auto; border: 1px solid var(--border); border-radius: 8px; }
.tbl { width: 100%; border-collapse: collapse; }
.tbl th, .tbl td { padding: 6px 8px; font-size: 12px; text-align: left; border-bottom: 1px solid var(--border); }
.tbl th { background: var(--bg-2); color: var(--fg-muted); font-weight: 500; position: sticky; top: 0; z-index: 1; }
.tbl td.ell { max-width: 360px; }
.empty-row { text-align: center; color: var(--muted); }
.pv-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.tag {
  padding: 1px 7px; border-radius: 999px; font-size: 10.5px;
  color: var(--text-1); border: 1px solid var(--border);
}
.tag.acc { color: var(--acc); border-color: var(--acc-dim); }
.tag.green { color: var(--green); border-color: var(--green); }
.tag.blue { color: var(--acc); border-color: var(--acc-dim); }
.tag.orange { color: var(--orange); border-color: var(--orange); }
</style>
