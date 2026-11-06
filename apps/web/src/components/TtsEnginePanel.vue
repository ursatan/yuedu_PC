<script setup lang="ts">
/**
 * `#822` B2 HTTP TTS —— **设置页「朗读」分区**。
 *
 * 用户 2026-11-06 拍板的三条口径，在界面上各有落点：
 *  ① **总开关默认关**：`cfg.enabled` 缺省 false，界面不预设、不自动打开；
 *     打开后**还必须选默认引擎**才可用（列表里点「设为默认」）。
 *  ② **允许 `@js:` 但默认折叠**：带脚本的引擎在列表里只显示一行「展开脚本」，
 *     用户主动点开才看到 `url`/`jsLib` 原文。
 *  ③ **不做双音色**（挂账 `#821`），因此这里没有音色选择。
 *
 * 配置字段与 Legado `HttpTTS` 同名，新增/编辑对话框支持整条 JSON 粘贴。
 */
import { computed, onMounted, ref } from 'vue';
import { getTtsConfig, removeTtsEngine, saveTtsEngine, saveTtsSettings, TtsApiError } from '../utils/tts';
import type { TtsConfigView, TtsEngineView } from '../utils/tts';
import type { TtsEngineConfig } from '@yuedu/core/tts';
import { toast } from '../toast';
import TtsEngineDialog from './TtsEngineDialog.vue';

const cfg = ref<TtsConfigView | null>(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const busyId = ref('');
/** 展开脚本的引擎 id（默认空 ⇒ 全部折叠） */
const openScripts = ref<string[]>([]);
const dialog = ref<{ open: boolean; engine: Partial<TtsEngineConfig> | null }>({ open: false, engine: null });

const engines = computed(() => cfg.value?.engines ?? []);
const defaultEngine = computed(() => engines.value.find((e) => e.id === cfg.value?.defaultEngineId));

const defaultHint = computed(() => {
  if (!cfg.value?.enabled) return '总开关关闭：点朗读仍使用系统语音';
  if (!defaultEngine.value) return '已打开，但还没选默认引擎 —— 在下方列表点「设为默认」';
  if (!defaultEngine.value.enabled) return `默认引擎「${defaultEngine.value.name}」未启用 —— 打开它或换一条`;
  return `当前默认：${defaultEngine.value.name}`;
});

function errText(e: unknown): string {
  return e instanceof TtsApiError ? e.message : `请求失败：${e instanceof Error ? e.message : String(e)}`;
}

async function load(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  try {
    cfg.value = await getTtsConfig();
    error.value = '';
  } catch (e) {
    error.value = `读取朗读配置失败：${errText(e)}`;
  } finally {
    loading.value = false;
  }
}
onMounted(() => { void load(); });

async function setEnabled(v: boolean): Promise<void> {
  if (!cfg.value || busy.value) return;
  busy.value = true;
  try {
    cfg.value = (await saveTtsSettings({ enabled: v })).config;
    toast(v ? '在线朗读已打开（还需要选一条默认引擎）' : '在线朗读已关闭，朗读回到系统语音');
  } catch (e) {
    toast(`保存失败：${errText(e)}`, 'warn');
  } finally {
    busy.value = false;
  }
}

async function setDefault(id: string): Promise<void> {
  if (!cfg.value || busy.value) return;
  busy.value = true;
  try {
    cfg.value = (await saveTtsSettings({ defaultEngineId: id })).config;
    const name = engines.value.find((e) => e.id === id)?.name;
    toast(name ? `默认朗读引擎：${name}` : '已取消默认朗读引擎');
  } catch (e) {
    toast(`保存失败：${errText(e)}`, 'warn');
  } finally {
    busy.value = false;
  }
}

async function toggleEngine(e: TtsEngineView): Promise<void> {
  if (busyId.value) return;
  busyId.value = e.id;
  try {
    await saveTtsEngine({ ...e, enabled: !e.enabled });
    await load(true);
    toast(e.enabled ? `已停用「${e.name}」` : `已启用「${e.name}」`);
  } catch (err) {
    toast(`保存失败：${errText(err)}`, 'warn');
  } finally {
    busyId.value = '';
  }
}

async function del(e: TtsEngineView): Promise<void> {
  if (busyId.value) return;
  if (!window.confirm(`删除朗读引擎「${e.name}」？`)) return;
  busyId.value = e.id;
  try {
    await removeTtsEngine(e.id);
    await load(true);
    toast(`已删除「${e.name}」`);
  } catch (err) {
    toast(`删除失败：${errText(err)}`, 'warn');
  } finally {
    busyId.value = '';
  }
}

function hasScript(e: TtsEngineView): boolean {
  return !!e.jsRule || !!e.jsLib;
}
function scriptText(e: TtsEngineView): string {
  return [e.jsRule ? e.url : '', e.jsLib ?? ''].filter(Boolean).join('\n\n');
}
function isScriptOpen(id: string): boolean {
  return openScripts.value.includes(id);
}
function toggleScript(id: string): void {
  openScripts.value = isScriptOpen(id)
    ? openScripts.value.filter((x) => x !== id)
    : [...openScripts.value, id];
}

function openNew(): void {
  dialog.value = { open: true, engine: null };
}
function openEdit(e: TtsEngineView): void {
  dialog.value = { open: true, engine: { ...e } };
}
function onSaved(): void {
  dialog.value = { open: false, engine: null };
  void load(true);
  toast('朗读引擎已保存');
}
</script>

<template>
  <h3>朗读</h3>
  <div class="sh-sub">
    `#822` 在线朗读（HTTP TTS）—— 与 Legado `HttpTTS` 同名字段，可直接粘贴一条引擎 JSON。
    总开关**默认关闭**，打开后还要自己选一条默认引擎；`@js:` 引擎的脚本默认折叠。
  </div>

  <p v-if="error" class="tts-banner err">
    {{ error }}
    <button class="btn mini" @click="load()">重试</button>
  </p>

  <div v-if="loading" class="tts-banner">读取配置中…</div>

  <template v-else-if="cfg">
    <div class="tts-row">
      <div class="tts-info">
        <b>总开关</b>
        <span>默认关闭。关掉时朗读回到浏览器系统语音，不会请求任何在线引擎。</span>
      </div>
      <div
        class="switch" :class="{ on: cfg.enabled }" role="switch"
        :aria-checked="cfg.enabled" data-tts-enabled @click="setEnabled(!cfg.enabled)"
      ></div>
    </div>

    <div class="tts-row">
      <div class="tts-info">
        <b>默认引擎</b>
        <span>{{ defaultHint }}</span>
      </div>
      <select
        class="tts-select" data-tts-default :value="cfg.defaultEngineId"
        @change="setDefault(($event.target as HTMLSelectElement).value)"
      >
        <option value="">未选择</option>
        <option
          v-for="e in engines" :key="e.id" :value="e.id"
          :disabled="!e.enabled && e.id !== cfg.defaultEngineId"
        >{{ e.name }}{{ e.enabled ? '' : '（未启用）' }}</option>
      </select>
    </div>

    <div class="tts-bar">
      <button class="btn sm" data-tts-add @click="openNew">＋ 新增引擎</button>
      <span class="tts-count">共 {{ engines.length }} 条</span>
      <span class="tts-hint">发布包不内置任何引擎，需要自己添加</span>
    </div>

    <p v-if="!engines.length" class="tts-empty">
      还没有朗读引擎。点「新增引擎」，或把一条 Legado HttpTTS JSON 粘贴进对话框。
    </p>

    <div v-for="e in engines" :key="e.id" class="tts-card" :class="{ off: !e.enabled }">
      <div class="tts-card-head">
        <b>{{ e.name }}</b>
        <span v-if="cfg.defaultEngineId === e.id" class="tag acc">默认</span>
        <span class="tag" :class="e.enabled ? 'green' : 'red'">{{ e.enabled ? '已启用' : '未启用' }}</span>
        <span v-if="e.jsRule" class="tag gold">@js</span>
        <span v-if="e.method === 'POST'" class="tag cy">POST</span>
      </div>
      <div class="tts-url" :title="e.url">{{ e.url }}</div>
      <div v-if="e.remark" class="tts-remark">{{ e.remark }}</div>

      <!-- `@js:` / jsLib：默认折叠，用户主动展开才显示脚本文本 -->
      <div v-if="hasScript(e)" class="tts-script">
        <button class="tts-script-btn" :aria-expanded="isScriptOpen(e.id)" @click="toggleScript(e.id)">
          {{ isScriptOpen(e.id) ? '▾ 收起脚本' : '▸ 展开脚本' }}
        </button>
        <pre v-if="isScriptOpen(e.id)" class="tts-code">{{ scriptText(e) }}</pre>
      </div>

      <div class="tts-card-foot">
        <button
          class="btn mini" :disabled="busy || cfg.defaultEngineId === e.id"
          @click="setDefault(e.id)"
        >设为默认</button>
        <button class="btn mini" :disabled="busyId === e.id" @click="toggleEngine(e)">
          {{ e.enabled ? '停用' : '启用' }}
        </button>
        <button class="btn mini" :disabled="busyId === e.id" @click="openEdit(e)">编辑</button>
        <button class="btn mini tts-del" :disabled="busyId === e.id" @click="del(e)">删除</button>
      </div>
    </div>

    <p class="tts-hint tts-foot">
      双音色本轮不做（用户拍板等 A1 单音色稳定后再上，见 backlog `#821`）。
    </p>
  </template>

  <TtsEngineDialog
    v-if="dialog.open"
    :engine="dialog.engine"
    @close="dialog = { open: false, engine: null }"
    @saved="onSaved"
  />
</template>

<style scoped>
.tts-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin: 0 0 10px; padding: 8px 10px; border-radius: 8px;
  border: 1px solid var(--border); font-size: 12px; color: var(--muted);
}
.tts-banner.err { color: var(--red); border-color: rgba(255, 84, 112, 0.35); background: rgba(255, 84, 112, 0.08); }
.tts-row {
  display: flex; justify-content: space-between; align-items: center; gap: 20px;
  padding: 13px 0; border-bottom: 1px solid var(--border);
}
.tts-info b { font-size: 13px; display: block; color: var(--text-0); }
.tts-info span { font-size: 11px; color: var(--muted); margin-top: 3px; display: block; line-height: 1.6; }
.tts-select {
  width: 220px; background: var(--bg-3); border: 1px solid var(--border); border-radius: 8px;
  padding: 7px 12px; color: var(--text); font-size: 12px; outline: none;
}
.tts-select:focus { border-color: var(--acc-dim); }

.tts-bar { display: flex; align-items: center; gap: 10px; margin: 12px 0 10px; flex-wrap: wrap; }
.tts-count { font-size: 11.5px; color: var(--muted); }
.tts-hint { font-size: 11.5px; color: var(--muted); line-height: 1.7; }
.tts-empty {
  padding: 18px 12px; text-align: center; font-size: 12px; color: var(--muted);
  border: 1px dashed var(--border-strong); border-radius: 10px;
}

.tts-card {
  border: 1px solid var(--border); border-radius: 10px; background: var(--bg-0);
  padding: 10px 12px; margin-bottom: 10px;
}
.tts-card.off { opacity: 0.72; }
.tts-card-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tts-card-head b { font-size: 13px; color: var(--text-0); }
.tts-url {
  margin-top: 5px; font-family: var(--mono); font-size: 11.5px; color: var(--cy);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.tts-remark { margin-top: 4px; font-size: 11px; color: var(--faint); }
.tts-script { margin-top: 7px; }
.tts-script-btn {
  border: none; background: transparent; color: var(--muted); cursor: pointer;
  font-size: 11.5px; padding: 2px 0;
}
.tts-script-btn:hover { color: var(--text-0); }
.tts-code {
  margin: 6px 0 0; padding: 8px 10px; max-height: 220px; overflow: auto;
  background: var(--bg-3); border: 1px solid var(--border); border-radius: 8px;
  font-family: var(--mono); font-size: 11px; color: var(--text-1);
  white-space: pre-wrap; word-break: break-all;
}
.tts-card-foot { display: flex; gap: 6px; margin-top: 9px; flex-wrap: wrap; }
.tts-del { color: var(--red); }
.tts-del:hover { border-color: var(--red); }
.tts-foot { margin-top: 14px; }
</style>
