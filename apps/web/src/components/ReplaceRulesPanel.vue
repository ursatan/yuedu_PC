<script setup lang="ts">
/**
 * **用户全局净化（替换）规则**管理面板（`#144`）。
 *
 * ## 上游依据
 * 实体 `ReplaceRule.kt:26-65`（契约已对齐，14 字段）；列表页 `ReplaceRuleActivity` +
 * `ReplaceRuleAdapter`；编辑页 `ReplaceRuleEditDialog`。
 *
 * ## 本仓做了什么（**没做的都写明**）
 * ✅ 启停 / 新增 / 编辑 / 删除 / 排序 / 分组 / 作用域 / 正则开关 / 超时；
 * ⏸ **导入导出**（上游有 JSON 导入导出与在线规则订阅）**未做** ——
 *    跨设备已由「服务端同步」覆盖，而在线订阅是另一个功能面，不在这里假装支持。
 * ⏸ `scopeSource`（校正书源内容）与「手动挑选规则」未做（本仓没有源内容编辑界面）。
 *
 * ## 字段说明（界面上必须说清的三件事）
 * ① **作用范围 `scope`**：填**完整书名**或**完整来源名**（SQL 是 `scope LIKE '%'||name||'%'`）
 *    ⇒ 填书名的一部分（「斗破」配《斗破苍穹》）**不会命中**；留空 = 对所有书生效。
 * ② **替换为空**：正文里会真的删掉；但**标题被整条规则清空时保留原标题**（照抄上游）。
 * ③ **`@js:` 替换本仓暂不支持** —— 命中时该规则被跳过并留痕（不会静默）。
 */
import { computed, onMounted, ref } from 'vue';
import type { ReplaceRule } from '@yuedu/core';
import { useReplaceRulesStore } from '../stores/replaceRules';

const rules = useReplaceRulesStore();
const editing = ref<ReplaceRule | null>(null);
const filterGroup = ref('');

onMounted(() => rules.ensureLoaded());

const shown = computed(() => {
  const g = filterGroup.value.trim();
  const list = rules.sorted;
  return g ? list.filter((r) => (r.group ?? '').trim() === g) : list;
});

function startNew() {
  editing.value = rules.newRule();
}
function startEdit(r: ReplaceRule) {
  editing.value = { ...r };
}
function save() {
  if (!editing.value) return;
  const e = editing.value;
  if (!e.pattern) {
    window.alert('「查找内容」不能为空 —— 空规则的 id 会被保留但永不生效');
    return;
  }
  rules.upsert(e);
  editing.value = null;
}
function cancel() {
  editing.value = null;
}
function remove(r: ReplaceRule) {
  if (!confirm(`删除规则「${r.name || r.pattern}」？`)) return;
  rules.remove(r.id);
}
/** 上移 / 下移：与相邻规则**交换 `order**（上游的排序就是这个字段，SQL `order by sortOrder`） */
function move(r: ReplaceRule, dir: -1 | 1) {
  const list = rules.sorted;
  const i = list.findIndex((x) => x.id === r.id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const other = list[j]!;
  rules.upsert({ ...r, order: other.order });
  rules.upsert({ ...other, order: r.order });
}
const num = (e: Event, fallback: number): number => {
  const n = Number((e.target as HTMLInputElement).value);
  return Number.isFinite(n) ? n : fallback;
};
const str = (e: Event): string => (e.target as HTMLInputElement).value;
</script>

<template>
  <div class="rr-panel">
    <div class="rr-head">
      <div class="rr-tip">
        净化规则在**阅读时**应用（缓存里存的仍是原文）⇒ 改完**重新打开该章**即可看到效果。
      </div>
      <div class="rr-actions">
        <select v-model="filterGroup" class="rr-sel" data-rr-group-filter>
          <option value="">全部分组</option>
          <option v-for="g in rules.groupNames" :key="g" :value="g">{{ g }}</option>
        </select>
        <button class="btn sm ok" data-rr-new @click="startNew">＋ 新建规则</button>
      </div>
    </div>

    <div v-if="!shown.length" class="rr-empty">
      还没有净化规则。常见用法：把正文里的「本章未完，请点击下一页」这类**广告/水印**替换成空。
    </div>

    <div v-for="r in shown" :key="r.id" class="rr-row" :data-rr-row="r.id" :data-rr-on="r.isEnabled ? '1' : '0'">
      <div class="rr-main">
        <label class="rr-sw" :title="r.isEnabled ? '停用' : '启用'">
          <input type="checkbox" :checked="r.isEnabled" data-rr-toggle @change="rules.toggle(r.id)" />
        </label>
        <div class="rr-text">
          <b :data-rr-name="r.id">{{ r.name || '(未命名)' }}</b>
          <span v-if="r.group" class="rr-group">{{ r.group }}</span>
          <code class="rr-pat" :data-rr-pattern="r.id">{{ r.pattern }}</code>
          <span class="rr-arrow">→</span>
          <code class="rr-rep">{{ r.replacement === '' ? '（删除）' : r.replacement }}</code>
          <span class="rr-scopes">
            <span class="tag" :class="r.scopeContent ? 'green' : ''">正文</span>
            <span class="tag" :class="r.scopeTitle ? 'green' : ''">标题</span>
            <span v-if="r.scope" class="tag">范围：{{ r.scope }}</span>
            <span v-if="r.excludeScope" class="tag orange">排除：{{ r.excludeScope }}</span>
            <span class="tag">{{ r.isRegex ? '正则' : '文本' }}</span>
          </span>
        </div>
      </div>
      <div class="rr-btns">
        <button class="btn sm" title="上移" data-rr-up @click="move(r, -1)">↑</button>
        <button class="btn sm" title="下移" data-rr-down @click="move(r, 1)">↓</button>
        <button class="btn sm" data-rr-edit @click="startEdit(r)">编辑</button>
        <button class="btn sm danger" data-rr-del @click="remove(r)">删除</button>
      </div>
    </div>

    <!-- 编辑区 -->
    <div v-if="editing" class="rr-edit" data-rr-editor>
      <div class="rr-grid">
        <label>名称<input :value="editing.name" @input="editing.name = str($event)" data-rr-e-name /></label>
        <label>分组<input :value="editing.group ?? ''" @input="editing.group = str($event)" /></label>
        <label class="span2">
          查找内容（pattern）
          <input :value="editing.pattern" @input="editing.pattern = str($event)" data-rr-e-pattern />
        </label>
        <label class="span2">
          替换为（留空 = 删除；不支持 @js:）
          <input :value="editing.replacement" @input="editing.replacement = str($event)" data-rr-e-replacement />
        </label>
        <label>
          作用范围（书名或来源名，留空 = 所有书）
          <input :value="editing.scope ?? ''" @input="editing.scope = str($event)" data-rr-e-scope />
        </label>
        <label>
          排除范围（留空 = 不排除）
          <input :value="editing.excludeScope ?? ''" @input="editing.excludeScope = str($event)" />
        </label>
        <label class="rr-checks span2">
          <span><input type="checkbox" :checked="editing.isRegex" @change="editing.isRegex = !editing.isRegex" /> 正则</span>
          <span><input type="checkbox" :checked="editing.scopeContent" @change="editing.scopeContent = !editing.scopeContent" /> 作用于正文</span>
          <span><input type="checkbox" :checked="editing.scopeTitle" @change="editing.scopeTitle = !editing.scopeTitle" /> 作用于标题</span>
          <span><input type="checkbox" :checked="editing.isEnabled" @change="editing.isEnabled = !editing.isEnabled" /> 启用</span>
        </label>
        <label>
          超时（毫秒）
          <input
            type="number" min="0" :value="editing.timeoutMillisecond"
            @change="editing.timeoutMillisecond = num($event, 3000)"
          />
        </label>
      </div>
      <div class="rr-edit-btns">
        <button class="btn sm ok" data-rr-save @click="save">保存</button>
        <button class="btn sm" data-rr-cancel @click="cancel">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rr-panel { display: flex; flex-direction: column; gap: 8px; }
.rr-head { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.rr-tip { font-size: 12px; color: var(--fg-3, #94a3b8); }
.rr-actions { display: flex; gap: 6px; align-items: center; }
.rr-sel { background: var(--bg-2, #1e293b); color: var(--fg-1, #e2e8f0); border: 1px solid var(--bd, #334155); border-radius: 6px; padding: 3px 8px; font-size: 12px; }
.rr-empty { font-size: 12px; color: var(--fg-3, #94a3b8); padding: 10px; border: 1px dashed var(--bd, #334155); border-radius: 8px; }
.rr-row { display: flex; gap: 8px; align-items: center; justify-content: space-between; padding: 7px 10px; border: 1px solid var(--bd, #334155); border-radius: 8px; background: var(--bg-1, #0f172a); }
.rr-row[data-rr-on='0'] { opacity: 0.55; }
.rr-main { display: flex; gap: 8px; align-items: center; min-width: 0; }
.rr-sw { display: flex; align-items: center; }
.rr-text { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; min-width: 0; font-size: 12px; }
.rr-text b { color: var(--fg-0, #e2e8f0); }
.rr-group { color: var(--fg-3, #94a3b8); }
.rr-pat, .rr-rep { font-family: ui-monospace, monospace; background: var(--bg-2, #1e293b); padding: 1px 6px; border-radius: 4px; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rr-arrow { color: var(--fg-3, #94a3b8); }
.rr-scopes { display: flex; gap: 4px; flex-wrap: wrap; }
.rr-btns { display: flex; gap: 4px; flex-shrink: 0; }
.rr-edit { border: 1px solid var(--bd, #334155); border-radius: 8px; padding: 10px; background: var(--bg-2, #1e293b); }
.rr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.rr-grid label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--fg-2, #cbd5e1); }
.rr-grid .span2 { grid-column: span 2; }
.rr-grid input[type='text'], .rr-grid input:not([type]) { background: var(--bg-1, #0f172a); color: var(--fg-0, #e2e8f0); border: 1px solid var(--bd, #334155); border-radius: 6px; padding: 4px 8px; font-size: 12px; }
.rr-checks { flex-direction: row !important; gap: 14px !important; flex-wrap: wrap; align-items: center; }
.rr-checks span { display: flex; gap: 4px; align-items: center; }
.rr-edit-btns { display: flex; gap: 6px; margin-top: 10px; }
</style>
