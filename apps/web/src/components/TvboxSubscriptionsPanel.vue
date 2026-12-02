<script setup lang="ts">
/**
 * `#918` TVBox 订阅链接管理（源管理 →「导入源」→ TVBox 站点源）。
 *
 * 本轮只做「订阅地址簿 + 导入列表」：
 *  - 上方名称/地址输入 + 导入；
 *  - 列表默认只显示名称，地址放在 hover tooltip 里（`title`，不占行宽）；
 *  - 每行编辑 / 复制 / 删除；按地址去重由服务端保证。
 * 多仓拆分、本地 `clan://` / `file://` 解析都在服务端（`apps/server/src/tvbox-subscriptions.ts`）。
 */
import { computed, onMounted, ref, watch } from 'vue';

import {
  getTvboxSubscriptions,
  previewTvboxSubscription,
  commitTvboxSubscription,
  putTvboxSubscriptions,
  activateTvboxSubscription,
  type TvboxActiveRepo,
  type TvboxSubPreviewEntry,
  type TvboxSubscription,
  type TvboxSubscriptionPreview,
} from '../api';
import { useSourcesStore } from '../stores/sources';

const sourcesStore = useSourcesStore();

const items = ref<TvboxSubscription[]>([]);
/** `#919` 当前启用的仓库（服务端台账） */
const active = ref<TvboxActiveRepo | null>(null);
/** 正在启用的订阅 id（按钮/行显示进度） */
const activatingId = ref('');
const loading = ref(true);
const busy = ref(false);
const err = ref('');
const notice = ref('');

const name = ref('');
const url = ref('');

const preview = ref<TvboxSubscriptionPreview | null>(null);
const checked = ref<Set<number>>(new Set());

const editId = ref('');
const editName = ref('');
const editUrl = ref('');

/** 默认勾选「新增 + 更新」，重复默认不勾（与「导入源」一致） */
function seedChecked(p: TvboxSubscriptionPreview): void {
  checked.value = new Set(p.entries.map((e, i) => (e.verdict === 'dup' ? -1 : i)).filter((i) => i >= 0));
}

function toggleRow(i: number): void {
  const s = new Set(checked.value);
  if (s.has(i)) s.delete(i);
  else s.add(i);
  checked.value = s;
}

const allChecked = computed(
  () => !!preview.value && preview.value.entries.length > 0 && checked.value.size === preview.value.entries.length,
);
const someChecked = computed(() => checked.value.size > 0 && !allChecked.value);

function toggleAll(): void {
  if (!preview.value) return;
  checked.value = allChecked.value ? new Set() : new Set(preview.value.entries.map((_, i) => i));
}

const VERDICT_LABEL: Record<TvboxSubPreviewEntry['verdict'], string> = {
  new: '新增',
  dup: '重复',
  update: '更新',
};

watch([name, url], () => {
  // 输入变了，旧预览就作废（避免拿上一次的判定去提交）
  preview.value = null;
  checked.value = new Set();
});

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

/** 第一步：解析地址（多仓自动拆单仓）并出「新增 / 重复 / 更新」预览，不写盘 */
async function doPreview(): Promise<void> {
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
    const p = await previewTvboxSubscription({ name: name.value.trim(), url: u });
    preview.value = p;
    seedChecked(p);
    if (p.warnings.length) {
      const more = p.warnings.length > 2 ? ` 等 ${p.warnings.length} 条` : '';
      notice.value = p.warnings.slice(0, 2).join('；') + more;
    }
  } catch (e) {
    preview.value = null;
    fail(e, '预览失败：');
  } finally {
    busy.value = false;
  }
}

/** 第二步：只落盘用户勾中的条目 */
async function doCommit(): Promise<void> {
  if (busy.value || !preview.value) return;
  const selected = [...checked.value].sort((a, b) => a - b);
  if (!selected.length) {
    err.value = '请至少勾选一条要导入的订阅';
    return;
  }
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    const r = await commitTvboxSubscription({
      entries: preview.value.entries.map((e) => ({
        name: e.name,
        url: e.url,
        ...(e.parentUrl ? { parentUrl: e.parentUrl } : {}),
      })),
      selected,
    });
    items.value = r.items;
    preview.value = null;
    checked.value = new Set();
    name.value = '';
    url.value = '';
    notice.value = `导入完成 · 新增 ${r.added} · 更新 ${r.updated} · 跳过 ${r.skipped}`;
  } catch (e) {
    fail(e, '导入失败：');
  } finally {
    busy.value = false;
  }
}

/**
 * `#919` 点击订阅项 = 启用该仓。
 *
 * 切换仓库会清理上一仓导入的源：台账只记「上次导入的 id + 当时 raw 指纹」，
 * 用户手动添加的源不在台账里；改过的源指纹变了会保留 —— 所以确认文案只说
 * 「台账内且未改动的源」，不承诺「全部删除」。
 */
async function activate(s: TvboxSubscription): Promise<void> {
  if (busy.value || activatingId.value) return;
  if (active.value && active.value.subscriptionId !== s.id) {
    const ok = confirm(
      `切换到「${s.name}」？\n\n` +
      `上次启用「${active.value.name}」时台账里记了 ${active.value.sourceCount} 条源；\n` +
      '只清理其中未被你手动改过、且新仓也不包含的源，不会动你自己添加的源。',
    );
    if (!ok) return;
  }
  activatingId.value = s.id;
  err.value = '';
  notice.value = '';
  try {
    const r = await activateTvboxSubscription(s.id);
    const g = await getTvboxSubscriptions();
    items.value = g.items;
    active.value = g.active ?? r.active;
    // 源管理页/发现页共用 store：启用后立即刷新，关掉对话框就能看到新列表
    await sourcesStore.loadMeta(true);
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
    <div class="tvs-form">
      <div class="row">
        <span class="lab">名称</span>
        <input
          v-model="name" class="inp" data-tvbox-sub-name
          placeholder="单仓 / 线路用这个名称；多仓会改用子仓名称"
          @keyup.enter="doPreview"
        />
      </div>
      <div class="row">
        <span class="lab">地址</span>
        <input
          v-model="url" class="inp" data-tvbox-sub-url
          placeholder="https://…；clan://localhost/TVBox/lib/x.json；file://TVBox/lib/x.json"
          @keyup.enter="doPreview"
        />
        <button class="btn sm primary" :disabled="busy" data-tvbox-sub-import @click="doPreview">
          {{ busy ? '⟳ 解析中…' : '导入' }}
        </button>
      </div>
      <div class="hint">
        支持多仓（自动拆成多个单仓，名称取子仓名）、单仓、单线路。
        本地地址以 <code>data\TVBox</code> 为根解析 <code>clan://localhost/TVBox/…</code> 与 <code>file://TVBox/…</code>。
        点「导入」先出预览（新增 / 重复 / 更新），确认后才写入列表。
        <br />
        <b>点击列表项即启用该仓</b>：按线路名建分组导入站源；切换到别的仓时，会清理上一仓导入且未被你改过的源，
        不会影响你手动添加的源。
      </div>
    </div>

    <div v-if="err" class="err">{{ err }}</div>
    <div v-else-if="notice" class="notice">{{ notice }}</div>

    <!-- `#918` 导入预览：与「导入源」同一套判定语义，确认后才落盘 -->
    <div v-if="preview" class="pv">
      <div class="pv-head">
        <span class="tag acc">{{ preview.kind === 'multi' ? '多仓展开' : '单仓 / 线路' }}</span>
        <span>共 {{ preview.entries.length }} 条</span>
        <span class="pv-hint">默认勾选「新增 + 更新」；重复默认不勾（勾中且名称不同会覆盖）</span>
      </div>
      <div class="tbl-wrap">
        <div class="tbl-bar">
          <label class="pick">
            <input type="checkbox" :checked="allChecked" :indeterminate="someChecked" @change="toggleAll" />
            <span>全选</span>
          </label>
          <span class="tbl-hint">已选 <b>{{ checked.size }}</b> / {{ preview.entries.length }} 条</span>
        </div>
        <table class="tbl">
          <thead>
            <tr>
              <th style="width: 34px"></th>
              <th style="width: 40px">#</th>
              <th>名称</th>
              <th style="width: 76px">判定</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(e, i) in preview.entries" :key="e.url" :class="{ off: !checked.has(i) }">
              <td><input type="checkbox" :checked="checked.has(i)" @change="toggleRow(i)" /></td>
              <td>{{ i + 1 }}</td>
              <td :title="e.url">{{ e.name }}</td>
              <td>
                <span class="tag" :class="e.verdict === 'new' ? 'green' : e.verdict === 'update' ? 'blue' : 'orange'">
                  {{ VERDICT_LABEL[e.verdict] }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pv-foot">
        <button class="btn sm ghost" :disabled="busy" @click="preview = null">取消预览</button>
        <button class="btn sm primary" :disabled="busy || !checked.size" data-tvbox-sub-commit @click="doCommit">
          {{ busy ? '⟳ 写入中…' : `确认导入 ${checked.size} 条` }}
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
        :class="{ on: active?.subscriptionId === s.id, activating: activatingId === s.id }"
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
          <!-- 地址默认不显示：只放在 title（hover tooltip）里，避免列表被长链接撑爆 -->
          <div
            class="sub-main" :title="`${s.url}\n点击启用这个仓`"
            :data-tvbox-sub-activate="s.id"
            @click="activate(s)"
          >
            <div class="sub-name">
              {{ s.name }}
              <span v-if="active?.subscriptionId === s.id" class="tag green">使用中</span>
            </div>
            <div class="sub-meta">
              {{ s.parentUrl ? '多仓子项' : '单仓 / 线路' }}
              <span v-if="activatingId === s.id"> · ⟳ 启用中…</span>
              <span v-else> · 点击启用</span>
            </div>
          </div>
          <div class="ops" @click.stop>
            <button
              class="btn mini" :class="{ primary: !active || active.subscriptionId !== s.id }"
              :disabled="busy || !!activatingId" data-tvbox-sub-enable @click="activate(s)"
            >{{ activatingId === s.id ? '⟳ 启用中…' : '▶ 启用' }}</button>
            <button class="btn mini ghost" :disabled="busy || !!activatingId" @click="startEdit(s)">编辑</button>
            <button class="btn mini ghost" :disabled="busy || !!activatingId" @click="copy(s)">复制</button>
            <button class="btn mini ghost" :disabled="busy || !!activatingId" @click="remove(s)">删除</button>
          </div>
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.tvs { display: flex; flex-direction: column; gap: 10px; }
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
.subs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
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
.sub-meta { font-size: 11px; color: var(--muted); margin-top: 3px; }
.ops { display: flex; gap: 6px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
.edit { flex: 1; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.edit .inp { min-width: 180px; }

/* 导入预览 */
.pv { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: var(--bg-0); }
.pv-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; color: var(--text-1); }
.pv-hint { color: var(--muted); font-size: 11.5px; }
.tbl-wrap { margin-top: 8px; max-height: 220px; overflow: auto; border: 1px solid var(--border); border-radius: 8px; }
.tbl { width: 100%; border-collapse: collapse; }
.tbl th, .tbl td { padding: 6px 8px; font-size: 12px; text-align: left; border-bottom: 1px solid var(--border); }
.tbl th { background: var(--bg-2); color: var(--muted); font-weight: 500; position: sticky; top: 0; z-index: 1; }
.tbl tbody tr.off { opacity: 0.45; }
.tbl input[type='checkbox'] { width: 14px; height: 14px; accent-color: var(--acc); cursor: pointer; }
.tbl-bar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 6px 8px; border-bottom: 1px solid var(--border);
  background: var(--bg-2); position: sticky; top: 0; z-index: 2;
}
.pick { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--text-1); cursor: pointer; }
.pick input { width: 14px; height: 14px; accent-color: var(--acc); cursor: pointer; }
.tbl-hint { font-size: 11.5px; color: var(--muted); }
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
