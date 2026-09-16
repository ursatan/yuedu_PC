<script setup lang="ts">
/**
 * CodeField —— 代码编辑器（CodeMirror）
 *  - 默认紧凑多行；双击进入增强编辑（放大）
 *  - JS 语法高亮 / 搜索 / 补全 / 字号调节
 *  - 多配色主题切换（One Dark / 浅色 / 静谧蓝）
 *  - 格式化 = js-beautify（JS 方案，对规则代码与 JSON 均适用）
 *  - 常用符号快捷插入
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { searchKeymap, highlightSelectionMatches, search } from '@codemirror/search';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { oneDark } from '@codemirror/theme-one-dark';
import beautify from 'js-beautify';

const props = withDefaults(defineProps<{ modelValue: string; rows?: number; placeholder?: string; zoomable?: boolean; fillH?: boolean; zoomTitle?: string }>(), { zoomable: true, fillH: false });
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>();

const host = ref<HTMLElement | null>(null);
const zoomed = ref(false);
const fontSize = ref(13);
const fontComp = new Compartment();
const themeComp = new Compartment();
const themeId = ref<ThemeId>((localStorage.getItem('yuedu.cm-theme') as ThemeId) || 'one-dark');

/* ---- 多配色主题 ---- */
type ThemeId = 'one-dark' | 'light' | 'midnight';
const THEME_LIST: Array<{ id: ThemeId; name: string }> = [
  { id: 'one-dark', name: 'One Dark' },
  { id: 'light', name: '浅色' },
  { id: 'midnight', name: '静谧蓝' },
];
const midnightTheme = EditorView.theme({
  '&': { background: '#10162a', color: '#d5e0f5' },
  '.cm-gutters': { background: '#0c1120', color: '#3d4a66', border: 'none' },
  '.cm-activeLine': { background: '#182242' },
  '.cm-content': { caretColor: '#7ce7f7' },
}, { dark: true });
const midnightHighlight = HighlightStyle.define([
  { tag: t.keyword, color: '#7ce7f7' },
  { tag: t.string, color: '#a5e8a0' },
  { tag: t.number, color: '#f5c518' },
  { tag: t.comment, color: '#5a6a8a', fontStyle: 'italic' },
  { tag: t.function(t.variableName), color: '#c3a6ff' },
  { tag: t.variableName, color: '#e8ecf1' },
  { tag: t.operator, color: '#ff9e64' },
]);
function themeExt(id: ThemeId) {
  if (id === 'one-dark') return [oneDark];
  if (id === 'light') {
    return [EditorView.theme({ '&': { background: '#f7f8fb', color: '#1a2233' }, '.cm-gutters': { background: '#eef0f5', color: '#8a93a6', border: 'none' }, '.cm-activeLine': { background: '#e9edf5' } }, { dark: false }), syntaxHighlighting(defaultHighlightStyle)];
  }
  return [midnightTheme, syntaxHighlighting(midnightHighlight)];
}
function applyTheme(id: ThemeId) {
  themeId.value = id;
  const ext = themeExt(id);
  view?.dispatch({ effects: themeComp.reconfigure(ext) });
  zoomView?.dispatch({ effects: themeComp.reconfigure(ext) });
  localStorage.setItem('yuedu.cm-theme', id);
}

/* ---- Legado 常用 API 自动补全 ---- */
const LEGADO_WORDS = [
  'java.ajax(', 'java.post(', 'java.getString(', 'java.put(', 'java.get(',
  'java.base64Encode(', 'java.base64Decode(', 'java.md5Encode(', 'java.timeFormat(',
  'java.createSymmetricCrypto(', 'java.aesBase64DecodeToString(', 'java.hexDecodeToString(',
  'java.encodeURI(', 'java.randomUUID(', 'java.getHeaderMap(', 'java.getVerification(',
  'source.getKey()', 'source.getVariable()', 'source.setVariable(', 'source.getLoginHeaderMap()',
  'cookie.getCookie(', 'cookie.removeCookie(', 'cache.put(', 'cache.get(', 'cache.putMemory(',
  'baseUrl', 'book.name', 'book.author', 'key', 'page', 'searchWord', 'result', 'src',
  'JSON.stringify(', 'JSON.parse(', 'String(', 'Number(', 'encodeURIComponent(', 'decodeURIComponent(',
];
function legadoCompletions(context: CompletionContext) {
  const word = context.matchBefore(/[\w$.]/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  return {
    from: word.from,
    options: LEGADO_WORDS.map((w) => ({ label: w, type: 'keyword' })),
    validFor: /^[\w$.]*$/,
  };
}

let view: EditorView | null = null;
let zoomView: EditorView | null = null;

function makeExtensions() {
  return [
    lineNumbers(),
    history(),
    closeBrackets(),
    indentOnInput(),
    bracketMatching(),
    highlightSelectionMatches(),
    search({ top: true }),
    autocompletion({ override: [legadoCompletions] }),
    javascript(),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...completionKeymap]),
    fontComp.of(EditorView.theme({ '&': { fontSize: fontSize.value + 'px' } })),
    themeComp.of(themeExt(themeId.value)),
    EditorView.lineWrapping,
    EditorView.updateListener.of((u) => {
      if (u.docChanged) emit('update:modelValue', u.state.doc.toString());
    }),
  ];
}
const compactTheme = EditorView.theme({
  '&': { background: '#1e293b', color: '#e2e8f0', borderRadius: '6px', border: '1px solid #334155' },
  '.cm-gutters': { background: '#1e293b', color: '#475569', border: 'none' },
  '.cm-activeLine': { background: '#26334d' },
  '.cm-scroller': { fontFamily: 'ui-monospace, monospace', minHeight: '2.6em' },
});

onMounted(() => {
  view = new EditorView({
    state: EditorState.create({ doc: props.modelValue ?? '', extensions: [compactTheme, makeExtensions()] }),
    parent: host.value as HTMLElement,
  });
});

watch(() => props.modelValue, (v) => {
  if (view && v !== view.state.doc.toString()) {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v ?? '' } });
  }
  if (zoomView && v !== zoomView.state.doc.toString()) {
    zoomView.dispatch({ changes: { from: 0, to: zoomView.state.doc.length, insert: v ?? '' } });
  }
});

watch(fontSize, (s) => {
  const tr = EditorView.theme({ '&': { fontSize: s + 'px' } });
  view?.dispatch({ effects: fontComp.reconfigure(tr) });
  zoomView?.dispatch({ effects: fontComp.reconfigure(tr) });
});

function openZoom() {
  zoomed.value = true;
  requestAnimationFrame(() => {
    const zhost = document.getElementById('cf-zoom-host');
    if (!zhost) return;
    zoomView?.destroy();
    zoomView = new EditorView({
      state: EditorState.create({ doc: props.modelValue ?? '', extensions: [makeExtensions()] }),
      parent: zhost,
    });
  });
}
function closeZoom() {
  zoomView?.destroy();
  zoomView = null;
  zoomed.value = false;
}
function applyZoom() {
  if (zoomView) emit('update:modelValue', zoomView.state.doc.toString());
  closeZoom();
}

/* ---- 常用符号快捷插入 ---- */
const SNIPPETS = ['&&', '||', 'http://', 'https://', '@js:', '##', '##.', '{{', '}}', 'json:$.', '<js>', '</js>', '###'];
function insertSnippet(s: string) {
  if (!zoomView) return;
  const pos = zoomView.state.selection.main.head;
  zoomView.dispatch({ changes: { from: pos, to: pos, insert: s }, selection: { anchor: pos + s.length } });
  zoomView.focus();
}

/* ---- 格式化：js-beautify（JS 方案） ---- */
function formatCode() {
  const v = zoomView ? zoomView.state.doc.toString() : props.modelValue;
  const pretty = beautify.js(v, { indent_size: 2, wrap_line_length: 0, preserve_newlines: true, end_with_newline: false });
  if (zoomView) zoomView.dispatch({ changes: { from: 0, to: zoomView.state.doc.length, insert: pretty } });
  else emit('update:modelValue', pretty);
}

onBeforeUnmount(() => {
  view?.destroy();
  zoomView?.destroy();
});

defineExpose({ openZoom });

const compactHeight = computed(() =>
  props.fillH ? '100%' : Math.min((props.rows ?? 3) * 20 + 8, 220) + 'px',
);
</script>

<template>
  <div class="cf-wrap" :style="props.fillH ? { height: '100%' } : undefined" @dblclick="props.zoomable && openZoom()">
    <div ref="host" class="cf-compact" :style="{ height: compactHeight }"></div>
    <div class="cf-tip">双击放大编辑（Esc 关闭 / Ctrl+F 搜索）</div>

    <div v-if="zoomed" class="cf-mask" @click.self="closeZoom">
      <div class="cf-panel">
        <div class="cf-head">
          <strong>{{ props.zoomTitle ?? "编辑规则" }}</strong>
          <span class="cf-fs">
            字号
            <button class="mini" @click="fontSize = Math.max(11, fontSize - 1)">A-</button>
            <span>{{ fontSize }}</span>
            <button class="mini" @click="fontSize = Math.min(24, fontSize + 1)">A+</button>
          </span>
          <span class="cf-theme">
            主题
            <select :value="themeId" @change="applyTheme(($event.target as HTMLSelectElement).value as ThemeId)">
              <option v-for="th in THEME_LIST" :key="th.id" :value="th.id">{{ th.name }}</option>
            </select>
          </span>
          <span style="flex: 1"></span>
          <span class="cf-hint">Ctrl+F 搜索 · 补全自动弹出</span>
          <button class="mini" @click="closeZoom">取消</button>
          <button class="mini ok" @click="applyZoom">确定</button>
        </div>
        <div class="cf-snips">
          <button v-for="s in SNIPPETS" :key="s" class="mini" :title="'插入 ' + s" @click="insertSnippet(s)">{{ s }}</button>
          <span style="flex: 1"></span>
          <button class="mini" title="js-beautify 格式化" @click="formatCode">⌗ 格式化</button>
        </div>
        <div id="cf-zoom-host" class="cf-zoom-host"></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cf-wrap { width: 100%; }
.cf-compact { overflow: auto; cursor: text; }
.cf-tip { font-size: 10px; color: #475569; margin-top: 1px; user-select: none; }
.cf-mask { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.65); display: flex; align-items: center; justify-content: center; z-index: 90; }
.cf-panel { width: min(1100px, 95vw); height: 88vh; background: #0b1220; border: 1px solid #334155; border-radius: 12px; display: flex; flex-direction: column; overflow: hidden; }
.cf-head { display: flex; gap: 10px; align-items: center; padding: 8px 14px; border-bottom: 1px solid #1e293b; font-size: 13px; flex-wrap: wrap; }
.cf-fs { display: flex; gap: 6px; align-items: center; color: #94a3b8; font-size: 12px; }
.cf-theme { display: flex; gap: 6px; align-items: center; color: #94a3b8; font-size: 12px; }
.cf-theme select { background: #1e293b; color: #cbd5e1; border: 1px solid #334155; border-radius: 6px; padding: 3px 8px; font-size: 12px; outline: none; }
.cf-hint { font-size: 11px; color: #64748b; }
.cf-snips {
  display: flex; gap: 4px; align-items: center; flex-wrap: wrap;
  padding: 6px 14px; border-bottom: 1px solid #1e293b;
}
.cf-zoom-host { flex: 1; overflow: auto; }
.cf-zoom-host :deep(.cm-editor) { height: 100%; }
.mini { padding: 2px 8px; font-size: 11px; background: #1e293b; color: #cbd5e1; border: 1px solid #334155; border-radius: 5px; cursor: pointer; }
.mini.ok { background: #6366f1; color: white; border-color: #6366f1; }
</style>
