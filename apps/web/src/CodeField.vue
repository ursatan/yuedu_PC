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

const props = withDefaults(defineProps<{
  modelValue: string;
  rows?: number;
  placeholder?: string;
  zoomable?: boolean;
  fillH?: boolean;
  zoomTitle?: string;
  /**
   * **高度随内容自适应**（2026-09-29 用户实测 ②-b）：初始 = 2 行、回车换行向下拉伸、**最多 9 行**（超出转内滚动）。
   *
   * 为什么不用 `rows` 定高：规则字段的 `rows` 各不相同（2/3/4/5/6）⇒ 一屏里编辑框**高矮不一**，
   * 用户明确要求「初始高度应相同」。`rows` 只在**非** `autoH`（如 JSON 源码区）时才有意义。
   */
  autoH?: boolean;
}>(), { zoomable: true, fillH: false, autoH: false });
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
/**
 * 紧凑编辑器（非放大态）的**配色常量 —— 唯一出处**。
 *
 * 2026-09-29 用户实测 ②-c：「编辑区域颜色不一致」，指出同一个框里**上下两块底色不同**。
 * 真因：`.cf-compact` 的高度由外层容器给（`fill-h` ⇒ 100%），而 CodeMirror 的 `.cm-editor`
 * 只有**内容高**（约 2 行）⇒ 下面空出来的那一块露出的是**外层 `.rfe-box` 的底色**（`--bg-0`），
 * 与编辑器底色 `#1e293b` 不同。
 * ⇒ 两处一起修：① 让 `.cm-editor` 填满容器（见下面 `'&': { height: '100%' }`）
 *   ② 把这两个颜色**导出成 CSS 变量**（`--cf-bg` / `--cf-border`）供外层容器复用 ——
 *   这样即便仍有 1~2px 空隙也不会看出色差，而且**颜色只在这一处定义**。
 */
const COMPACT_BG = '#1e293b';
const COMPACT_BORDER = '#334155';

const compactTheme = EditorView.theme({
  // `height: 100%` 是 ②-c 的正面修法：容器给多高，编辑器就占多高（不再只占内容高）
  '&': { background: COMPACT_BG, color: '#e2e8f0', borderRadius: '6px', border: `1px solid ${COMPACT_BORDER}`, height: '100%' },
  '.cm-gutters': { background: COMPACT_BG, color: '#475569', border: 'none' },
  '.cm-activeLine': { background: '#26334d' },
  // minHeight 2.8em = 2 行（CM 的行高是 1.4em）⇒ 空字段也占 2 行，与「初始高度相同」一致
  '.cm-scroller': { fontFamily: 'ui-monospace, monospace', minHeight: '2.8em' },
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
  props.autoH ? 'auto' : props.fillH ? '100%' : Math.min((props.rows ?? 3) * 20 + 8, 220) + 'px',
);

/**
 * `autoH` 时的**上限**：9 行（`#143` 同日用户实测 ②-b「最多高度扩充到可显示 9 行文本」）。
 * 用 `fontSize` 现算而不是写死 px —— 字号是用户在放大编辑器里可调的，写死会在换字号后错位。
 */
const MAX_LINES = 9;
const autoMaxHeight = computed(() => `${Math.round(fontSize.value * 1.4 * MAX_LINES + 10)}px`);
/** 传给外层容器（`RuleFieldEditor` 的 `.rfe-box`）的变量：底色 / 边框与编辑器保持一致 */
const wrapVars = computed(() => ({
  '--cf-bg': COMPACT_BG,
  '--cf-border': COMPACT_BORDER,
}));
</script>

<template>
  <div
    class="cf-wrap"
    :style="[{ ...wrapVars }, props.fillH ? { height: '100%' } : {}]"
    @dblclick="props.zoomable && openZoom()"
  >
    <div
      ref="host"
      class="cf-compact"
      :style="props.autoH ? { maxHeight: autoMaxHeight } : { height: compactHeight }"
    ></div>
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
