<script setup lang="ts">
/**
 * `#921`/`#924` 自定义 EPG 节目单源管理（设置 → EPG）。
 *
 * 只管理**用户自己添加**的地址（XMLTV `.xml` / gzip `.gz`）：
 *  - 可同时启用多条；列表顺序 = 优先级，查询时靠前的先试；
 *  - 每行可启用/停用、调整优先级、编辑、复制、删除；
 *  - 本组件与源码**不内置任何 EPG 地址**，列表为空时提示用户自行添加。
 */
import { computed, onMounted, ref } from 'vue';

import {
  activateEpgSource,
  addEpgSource,
  copyEpgSource,
  deactivateEpgSource,
  deleteEpgSource,
  getEpgSources,
  moveEpgSource,
  updateEpgSource,
  type EpgSourceItem,
} from '../api';

const items = ref<EpgSourceItem[]>([]);
const enabledIds = ref<string[]>([]);
const loading = ref(true);
const busy = ref(false);
const err = ref('');
const notice = ref('');

const name = ref('');
const url = ref('');

const editId = ref('');
const editName = ref('');
const editUrl = ref('');

const enabledRank = computed(() => {
  const out = new Map<string, number>();
  enabledIds.value.forEach((id, i) => out.set(id, i + 1));
  return out;
});

function fail(e: unknown, prefix: string): void {
  err.value = prefix + (e instanceof Error ? e.message : String(e));
}

function apply(r: { items: EpgSourceItem[]; enabledIds: string[] }): void {
  items.value = r.items;
  enabledIds.value = r.enabledIds;
}

function isEnabled(s: EpgSourceItem): boolean {
  return enabledRank.value.has(s.id);
}

function rankOf(s: EpgSourceItem): number {
  return enabledRank.value.get(s.id) ?? 0;
}

/** 已启用项里是否还有更高优先级的（用于禁用「上移」按钮） */
function canMove(s: EpgSourceItem, dir: 'up' | 'down'): boolean {
  const rank = rankOf(s);
  if (!rank) return false;
  return dir === 'up' ? rank > 1 : rank < enabledIds.value.length;
}

async function load(): Promise<void> {
  loading.value = true;
  err.value = '';
  try {
    apply(await getEpgSources());
  } catch (e) {
    fail(e, 'EPG 列表加载失败：');
  } finally {
    loading.value = false;
  }
}

async function add(): Promise<void> {
  if (busy.value) return;
  const u = url.value.trim();
  if (!u) {
    err.value = '请填写 EPG 地址';
    return;
  }
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    const r = await addEpgSource({ ...(name.value.trim() ? { name: name.value.trim() } : {}), url: u });
    apply(r);
    name.value = '';
    url.value = '';
    notice.value = '已添加';
  } catch (e) {
    fail(e, '添加失败：');
  } finally {
    busy.value = false;
  }
}

function startEdit(s: EpgSourceItem): void {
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
  if (busy.value) return;
  const id = editId.value;
  if (!id) return;
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    const r = await updateEpgSource(id, {
      name: editName.value.trim(),
      url: editUrl.value.trim(),
    });
    apply(r);
    cancelEdit();
    notice.value = '已保存';
  } catch (e) {
    fail(e, '保存失败：');
  } finally {
    busy.value = false;
  }
}

async function toggle(s: EpgSourceItem): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  err.value = '';
  notice.value = '';
  const wasEnabled = isEnabled(s);
  try {
    apply(wasEnabled ? await deactivateEpgSource(s.id) : await activateEpgSource(s.id));
    notice.value = wasEnabled ? `已停用「${s.name}」` : `已启用「${s.name}」`;
  } catch (e) {
    fail(e, wasEnabled ? '停用失败：' : '启用失败：');
  } finally {
    busy.value = false;
  }
}

async function move(s: EpgSourceItem, dir: 'up' | 'down'): Promise<void> {
  if (busy.value || !canMove(s, dir)) return;
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    apply(await moveEpgSource(s.id, dir));
    notice.value = `已调整「${s.name}」的优先级`;
  } catch (e) {
    fail(e, '调整优先级失败：');
  } finally {
    busy.value = false;
  }
}

async function copy(s: EpgSourceItem): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    apply(await copyEpgSource(s.id));
    notice.value = `已复制「${s.name}」`;
  } catch (e) {
    fail(e, '复制失败：');
  } finally {
    busy.value = false;
  }
}

async function remove(s: EpgSourceItem): Promise<void> {
  if (busy.value) return;
  if (!window.confirm(`删除 EPG 源「${s.name}」？\n\n不会删除你磁盘上的节目单文件，只移除这里的地址。`)) return;
  busy.value = true;
  err.value = '';
  notice.value = '';
  try {
    apply(await deleteEpgSource(s.id));
    notice.value = '已删除';
  } catch (e) {
    fail(e, '删除失败：');
  } finally {
    busy.value = false;
  }
}

onMounted(() => void load());
</script>

<template>
  <div class="epgs">
    <h3>EPG 节目单</h3>
    <div class="hint">
      添加你自己的 XMLTV 节目单地址（标准 <code>.xml</code> 或 gzip 压缩的 <code>.gz</code>）。
      本软件<b>不内置任何 EPG 服务</b>；没有可用地址或抓取失败时，直播页会如实提示。
      <br />
      <b>可同时启用多条，列表顺序就是优先级</b>：查询时靠前的先试，第一个真正匹配到频道的源胜出；
      不同源之间<b>不合并</b>节目，避免同一频道两份节目互相覆盖。直播源自带的 EPG 地址优先。
    </div>

    <div class="epgs-form">
      <div class="row">
        <span class="lab">名称</span>
        <input v-model="name" class="inp" data-epg-name placeholder="可选：默认取主机名/文件名" @keyup.enter="add" />
      </div>
      <div class="row">
        <span class="lab">地址</span>
        <input
          v-model="url" class="inp" data-epg-url spellcheck="false"
          placeholder="https://…/epg.xml 或 https://…/epg.xml.gz" @keyup.enter="add"
        />
        <button class="btn sm primary" :disabled="busy" data-epg-add @click="add">添加</button>
      </div>
    </div>

    <div v-if="err" class="err">{{ err }}</div>
    <div v-else-if="notice" class="notice">{{ notice }}</div>

    <div v-if="loading" class="hint">⟳ 加载 EPG 列表…</div>
    <div v-else-if="!items.length" class="empty">
      还没有自定义 EPG。填入地址后点「添加」；添加第一条会自动启用，之后可随时启停或调整优先级。
    </div>
    <ul v-else class="list">
      <li
        v-for="s in items" :key="s.id"
        class="item" :class="{ on: isEnabled(s) }"
        :data-epg-id="s.id"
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
          <div class="main" :title="s.url">
            <div class="name">
              <span class="tag" :class="isEnabled(s) ? 'green' : ''">
                {{ isEnabled(s) ? `已启用 · 优先级 ${rankOf(s)}` : '未启用' }}
              </span>
              <span class="text">{{ s.name }}</span>
            </div>
            <div class="meta">{{ s.url }}</div>
          </div>
          <div class="ops">
            <button
              class="btn mini" :class="{ primary: !isEnabled(s) }"
              :disabled="busy" data-epg-enable @click="toggle(s)"
            >{{ isEnabled(s) ? '停用' : '启用' }}</button>
            <template v-if="isEnabled(s)">
              <button
                class="btn mini ghost" :disabled="busy || !canMove(s, 'up')"
                title="提高优先级" data-epg-up @click="move(s, 'up')"
              >↑</button>
              <button
                class="btn mini ghost" :disabled="busy || !canMove(s, 'down')"
                title="降低优先级" data-epg-down @click="move(s, 'down')"
              >↓</button>
            </template>
            <button class="btn mini ghost" :disabled="busy" data-epg-edit @click="startEdit(s)">编辑</button>
            <button class="btn mini ghost" :disabled="busy" data-epg-copy @click="copy(s)">复制</button>
            <button class="btn mini danger" :disabled="busy" data-epg-remove @click="remove(s)">删除</button>
          </div>
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.epgs { display: flex; flex-direction: column; gap: 10px; }
.hint { font-size: 11.5px; color: var(--muted); line-height: 1.7; }
.hint code {
  font-family: var(--mono); font-size: 11px;
  background: var(--bg-2); border-radius: 4px; padding: 0 3px;
}
.epgs-form {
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
.err { font-size: 12px; color: var(--red); line-height: 1.7; }
.notice { font-size: 12px; color: var(--green); line-height: 1.7; }
.empty {
  border: 1px dashed var(--border-strong); border-radius: 10px;
  padding: 22px 16px; text-align: center; color: var(--muted);
  font-size: 12.5px; line-height: 1.7;
}
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.item {
  display: flex; align-items: center; gap: 10px;
  border: 1px solid var(--border); border-radius: 10px;
  padding: 9px 12px; background: var(--bg-0);
}
.item.on { border-color: var(--acc-dim); box-shadow: inset 3px 0 0 var(--acc); }
.main { flex: 1; min-width: 0; }
.name { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 13px; color: var(--text); }
.name .text { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.meta {
  margin-top: 3px; font-size: 11px; color: var(--muted);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.tag {
  flex: none; padding: 1px 7px; border-radius: 999px; font-size: 10.5px;
  color: var(--text-1); border: 1px solid var(--border);
}
.tag.green { color: var(--green); border-color: var(--green); }
.ops { display: flex; gap: 6px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
.edit { flex: 1; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.edit .inp { min-width: 180px; }
</style>
