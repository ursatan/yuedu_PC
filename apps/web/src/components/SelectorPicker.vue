<script setup lang="ts">
/**
 * `#1027` 写源向导（P2-1）：**在真实页面上点选元素 → 生成选择器 → 回写规则字段**。
 *
 * ## 为什么在 iframe 里点，而不是「在应用内浏览器里点」
 * 目标站是跨域的：父页面拿不到它的 DOM。这里的做法是让**已经取下来的试跑物料**
 * （`WorkshopEditor` 每个 tab 各一份的 `probeContent`）在**同源** iframe 里重放一遍，
 * 于是 `contentDocument` 可读 ⇒ 点哪个元素就知道它的 `tagName/class/父容器`。
 * 代价是「看到的是取下来的这一页」，不是活站点 —— 但对「写选择器」这件事足够：
 * 要的是结构，不是交互。
 *
 * ## 安全
 * 同源 iframe 里执行站点脚本 = 在**本应用的安全上下文**里执行。所以两层防线：
 *  · 注入前 `stripActiveContent` 剥脚本 / `on*=` / `javascript:` / `<meta refresh>` / `<base>`；
 *  · iframe 带 `sandbox="allow-same-origin"`（禁脚本、禁表单、禁顶层跳转），只保留读 DOM 的能力。
 *
 * ## 判据不在这里
 * 打分（`scoreSelector`）/ 两点交集（`pickListItemSelector`）全部来自 `utils/selector-pick.ts`，
 * 与本仓单测同一份实现；本组件只负责「取 DOM → 拼签名 → 显示 → 回写」。
 */
import { computed, nextTick, ref, watch } from 'vue';
import {
  gradeSelector,
  pickListItemSelector,
  scoreSelector,
  type ElementSig,
} from '../utils/selector-pick';
import {
  countSelectorIn,
  elementPreview,
  elementSig,
  selectorOfNode,
  stripActiveContent,
} from '../utils/selector-pick-dom';

const props = defineProps<{
  open: boolean;
  /** 本 tab 的试跑物料（HTML） */
  html: string;
  /** 目标字段的中文名（只用于标题回显） */
  fieldLabel?: string;
}>();
const emit = defineEmits<{ (e: 'update:open', v: boolean): void; (e: 'apply', v: string): void }>();

interface Pick {
  sig: ElementSig;
  selector: string;
  preview: string;
  text: string;
}

const frame = ref<HTMLIFrameElement | null>(null);
const doc = ref<Document | null>(null);
const picks = ref<Pick[]>([]);
const loadError = ref('');
/** 取值后缀：源规则里 `@text` / `@href` / `@src` / `@html` 是「从元素取什么」 */
const suffix = ref<'' | '@text' | '@href' | '@src' | '@html'>('');

const GRADE_TEXT = { stable: '稳', ok: '一般', fragile: '易碎' } as const;

let selectedEls: HTMLElement[] = [];
let hoveredEl: HTMLElement | null = null;

function outline(el: HTMLElement | null, color: string | null) {
  if (!el) return;
  el.style.outline = color ? `2px solid ${color}` : '';
  el.style.outlineOffset = color ? '-2px' : '';
}

function onHover(e: Event) {
  const el = (e.target as HTMLElement | null) ?? null;
  if (!el || el === hoveredEl || el.tagName === 'HTML' || el.tagName === 'BODY') return;
  if (hoveredEl && !selectedEls.includes(hoveredEl)) outline(hoveredEl, null);
  hoveredEl = el;
  if (!selectedEls.includes(el)) outline(el, 'rgba(56,189,248,.85)');
}

function onClick(e: MouseEvent) {
  // 页面里的 `<a>` / 表单 / 内联脚本一律不生效：拾取器只读
  e.preventDefault();
  e.stopPropagation();
  const el = (e.target as HTMLElement | null) ?? null;
  if (!el || el.tagName === 'HTML' || el.tagName === 'BODY') return;
  // 第三次点击 = 重新开始（两点交集只需要两个样本）
  if (picks.value.length >= 2) reset();
  picks.value = [
    ...picks.value,
    {
      sig: elementSig(el, 1),
      selector: selectorOfNode(el, 1),
      preview: elementPreview(el),
      text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    },
  ];
  selectedEls.push(el);
  outline(el, '#f59e0b');
}

/** 两点交集：两个样本的公共稳定类；不是同类元素时返回 null（由 UI 说明原因） */
const merged = computed(() => {
  const [a, b] = picks.value;
  if (!a || !b) return null;
  return pickListItemSelector(a.sig, b.sig);
});
const finalSelector = computed(() => merged.value ?? picks.value[0]?.selector ?? '');
const finalScore = computed(() => scoreSelector(finalSelector.value));
const finalGrade = computed(() => gradeSelector(finalScore.value));
/** 物料里命中几个（浏览器口径；`jsoup` 支持子集不同，这里只做参考） */
const finalHits = computed(() => countSelectorIn(doc.value, finalSelector.value));
/** 第二个样本与第一个不是同类 —— 说清楚为什么回落到单点选择器 */
const mergeNote = computed(() => {
  if (picks.value.length < 2 || merged.value) return '';
  const [a, b] = picks.value;
  if (!a || !b) return '';
  if (a.sig.tag !== b.sig.tag) return `两个样本标签不同（${a.sig.tag} / ${b.sig.tag}）⇒ 不是同类列表项，用样本 1 的选择器`;
  return '两个样本没有公共稳定类、父级容器也取不到 ⇒ 给不出交集，用样本 1 的选择器';
});

function reset() {
  picks.value = [];
  for (const el of selectedEls) outline(el, null);
  selectedEls = [];
}

function apply() {
  if (!finalSelector.value) return;
  emit('apply', finalSelector.value + suffix.value);
  emit('update:open', false);
}

async function loadDoc() {
  reset();
  loadError.value = '';
  doc.value = null;
  await nextTick();
  const f = frame.value;
  const d = f?.contentDocument ?? null;
  if (!f || !d) {
    loadError.value = '拿不到 iframe 文档（被浏览器策略拦截）';
    return;
  }
  const html = stripActiveContent(props.html);
  if (!html.trim()) {
    loadError.value = '本 tab 还没有试跑物料 —— 先在「🧪 试跑物料」里取页或粘贴页面 HTML，再回来拾取';
    return;
  }
  d.open();
  d.write(html);
  d.close();
  doc.value = d;
  // `document.write` 之后监听器必须重新挂（旧文档已被替换）
  d.addEventListener('click', onClick, true);
  d.addEventListener('mouseover', onHover, true);
}

watch(
  () => [props.open, props.html] as const,
  ([open]) => {
    if (open) void loadDoc();
  },
  { immediate: true, flush: 'post' },
);
</script>

<template>
  <div v-if="open" class="sp-overlay">
    <div class="sp-panel">
      <div class="sp-head">
        <b>🎯 拾取选择器</b>
        <span class="sp-tip">字段：{{ fieldLabel || '（未指定）' }}</span>
        <span style="flex: 1"></span>
        <span class="sp-tip">物料 {{ html.length }} 字符 · 脚本已剥离（只读，点击不会跳转）</span>
        <button class="dlg-x" type="button" aria-label="关闭" title="关闭" @click="emit('update:open', false)">✕</button>
      </div>
      <div class="sp-body">
        <div class="sp-frame">
          <div v-if="loadError" class="sp-empty">{{ loadError }}</div>
          <iframe
            v-show="!loadError"
            ref="frame"
            class="sp-iframe"
            sandbox="allow-same-origin"
            title="页面拾取区"
          ></iframe>
        </div>
        <div class="sp-side">
          <div class="sp-steps">
            <div :class="{ on: picks.length === 0 }">① 点第 1 个列表项</div>
            <div :class="{ on: picks.length === 1 }">② 再点一个同类列表项（取公共类）</div>
            <div :class="{ on: picks.length >= 2 }">③ 确认并写入字段</div>
          </div>
          <div v-for="(p, i) in picks" :key="i" class="sp-pick">
            <div class="sp-pick-head">样本 {{ i + 1 }}</div>
            <code class="sp-sel">{{ p.selector }}</code>
            <div class="sp-prev">{{ p.preview || p.text || '（空元素）' }}</div>
          </div>
          <div class="sp-result">
            <div class="sp-row">
              <span class="sp-k">选择器</span>
              <code class="sp-final" :class="finalGrade">{{ finalSelector || '（还没点元素）' }}</code>
            </div>
            <div class="sp-row">
              <span class="sp-k">稳定性</span>
              <span class="sp-grade" :class="finalGrade">{{ finalScore }} 分 · {{ GRADE_TEXT[finalGrade] }}</span>
              <span v-if="finalHits != null" class="sp-tip">物料里命中 {{ finalHits }} 个</span>
              <span v-else-if="finalSelector" class="sp-tip">浏览器不认这条选择器（jsoup 可能认）</span>
            </div>
            <div v-if="mergeNote" class="sp-tip">{{ mergeNote }}</div>
            <div class="sp-row">
              <span class="sp-k">取值</span>
              <select v-model="suffix" class="sp-suffix">
                <option value="">元素本身（不加后缀）</option>
                <option value="@text">@text（文本）</option>
                <option value="@href">@href（链接地址）</option>
                <option value="@src">@src（图片/媒体地址）</option>
                <option value="@html">@html（元素 HTML）</option>
              </select>
            </div>
            <div class="sp-row">
              <button class="btn sm primary" :disabled="!finalSelector" @click="apply">写入字段</button>
              <button class="btn sm ghost" :disabled="!picks.length" @click="reset">重来</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sp-overlay {
  position: fixed;
  inset: 0;
  z-index: 3300;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
}
.sp-panel {
  width: 94vw;
  height: 90vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-1, #fff);
  color: var(--text-1, #222);
  border: 1px solid var(--border, #ccc);
  border-radius: 10px;
  overflow: hidden;
}
.sp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border, #ccc);
  font-size: 13px;
  flex-wrap: wrap;
}
.sp-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.sp-frame {
  flex: 1;
  min-width: 0;
  background: #fff;
  position: relative;
}
.sp-iframe {
  width: 100%;
  height: 100%;
  border: none;
  background: #fff;
}
.sp-empty {
  padding: 16px;
  font-size: 13px;
  color: var(--muted, #888);
  line-height: 1.6;
}
.sp-side {
  width: 380px;
  flex: none;
  border-left: 1px solid var(--border, #ccc);
  overflow: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}
.sp-steps > div {
  color: var(--muted, #888);
  padding: 2px 0;
}
.sp-steps > div.on {
  color: var(--acc, #3b82f6);
  font-weight: 600;
}
.sp-pick {
  border: 1px solid var(--border, #ccc);
  border-radius: 6px;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sp-pick-head {
  color: var(--muted, #888);
}
.sp-sel,
.sp-final {
  font-size: 12px;
  word-break: break-all;
}
.sp-final {
  flex: 1;
  color: var(--text-0, #111);
}
.sp-final.fragile {
  color: var(--red, #dc2626);
}
.sp-prev {
  color: var(--muted, #888);
  max-height: 54px;
  overflow: hidden;
  word-break: break-all;
}
.sp-result {
  border-top: 1px solid var(--border, #ccc);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sp-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.sp-k {
  color: var(--muted, #888);
  flex: none;
}
.sp-grade.stable {
  color: #16a34a;
}
.sp-grade.ok {
  color: #d97706;
}
.sp-grade.fragile {
  color: var(--red, #dc2626);
}
.sp-suffix {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  padding: 3px 6px;
  border-radius: 6px;
  border: 1px solid var(--border, #ccc);
  background: var(--bg-0, #fff);
  color: inherit;
}
.sp-tip {
  color: var(--muted, #888);
}
</style>
