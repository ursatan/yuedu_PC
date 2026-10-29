<script setup lang="ts">
/**
 * `#674` **物料源码查看器**（只读，规则定位用）。
 *
 * 用户要求（2026-10-29）：
 *  - 规则工坊「物料」那块 textarea 只能看几行、还不能往下拖 ⇒ 双击进这里看全文；
 *  - 这是**源码查看**，不需要编辑：要行号、语法高亮、查找；
 *  - 左 2/3 页面源码；右 1/3 上「定位规则」输入框、下「匹配结果」；
 *  - 规则要支持 jsoup / XPath / 正则 / `@css:`，并显示**匹配个数**。
 *
 * 规则求值**不在前端做**：透传给 `/api/doctor/selector-probe`（`#551` 加的那条），
 * 它内部用引擎同一份 `AnalyzeRule` ⇒ 「这里看到命中几个」与「引擎实际取到几个」同口径
 * （探针另写一套求值正是 `#551`~`#559` 反复踩的坑）。
 */
import { computed, nextTick, ref, watch } from 'vue';

const props = defineProps<{
  open: boolean;
  /** 物料源码（HTML / JSON 文本） */
  text: string;
  /** 源 id（让服务端带上该源的 jsLib，规则里能调源函数） */
  sourceId?: string;
  /** 物料的 baseUrl（`@css:a@href` 之类绝对化要用） */
  baseUrl?: string;
}>();
const emit = defineEmits<{ (e: 'update:open', v: boolean): void }>();

/** 行数上限：物料偶尔上百 KB，逐行渲染会卡；超出只显示前面部分并明确提示 */
const MAX_LINES = 6000;

const rawLines = computed(() => String(props.text ?? '').split('\n'));
const truncated = computed(() => rawLines.value.length > MAX_LINES);
const lines = computed(() => (truncated.value ? rawLines.value.slice(0, MAX_LINES) : rawLines.value));

const charCount = computed(() => String(props.text ?? '').length);
const lineCount = computed(() => rawLines.value.length);

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * 极简 HTML 高亮（不引第三方库，物料是任意 HTML/JSON，任何词法器都可能被喂坏）。
 * 顺序很关键：先转义 → 注释 → 标签名 → 属性对。属性对只在「已转义的引号」里匹配，
 * 所以不会把正文里的 `a=b` 上色。
 */
function highlight(line: string): string {
  let s = esc(line);
  s = s.replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="hv-c">$1</span>');
  s = s.replace(/(&lt;\/?)([a-zA-Z][\w:.-]*)/g, '$1<span class="hv-t">$2</span>');
  s = s.replace(/([\w:.-]+)=(&quot;[^&]*?&quot;)/g, '<span class="hv-a">$1</span>=<span class="hv-v">$2</span>');
  return s;
}

/* ---------------- 查找（行级：整行命中，不打断高亮） ---------------- */
const query = ref('');
const hitRows = computed(() => {
  const q = query.value;
  if (!q) return [] as number[];
  const out: number[] = [];
  for (let i = 0; i < lines.value.length; i++) if (lines.value[i]!.includes(q)) out.push(i);
  return out;
});
const hitAt = ref(0);
const codeEl = ref<HTMLElement | null>(null);

async function scrollToRow(row: number): Promise<void> {
  await nextTick();
  const box = codeEl.value;
  if (!box) return;
  const el = box.querySelector<HTMLElement>(`[data-row="${row}"]`);
  el?.scrollIntoView({ block: 'center' });
}

watch(hitRows, (v) => {
  hitAt.value = 0;
  if (v.length) void scrollToRow(v[0]!);
});

function nextHit(delta: number): void {
  const n = hitRows.value.length;
  if (!n) return;
  hitAt.value = (hitAt.value + delta + n) % n;
  void scrollToRow(hitRows.value[hitAt.value]!);
}

/* ---------------- 规则定位（透传给服务端同一份 AnalyzeRule） ---------------- */
const rule = ref('');
const busy = ref(false);
const errText = ref('');
const hitCount = ref<number | null>(null);
const samples = ref<string[]>([]);
const ms = ref(0);

async function runRule(): Promise<void> {
  const sel = rule.value.trim();
  if (!sel) return;
  busy.value = true;
  errText.value = '';
  try {
    const r = await fetch('/api/doctor/selector-probe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        selector: sel,
        content: props.text,
        ...(props.baseUrl ? { baseUrl: props.baseUrl } : {}),
        ...(props.sourceId ? { sourceId: props.sourceId } : {}),
        maxCandidates: 8,
      }),
    });
    const j = (await r.json()) as {
      hitCount?: number;
      samples?: unknown;
      ms?: number;
      error?: string;
      candidates?: unknown;
    };
    hitCount.value = typeof j.hitCount === 'number' ? j.hitCount : null;
    ms.value = typeof j.ms === 'number' ? j.ms : 0;
    errText.value = String(j.error ?? '');
    const arr = Array.isArray(j.samples) ? (j.samples as unknown[]) : [];
    samples.value = arr.slice(0, 40).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
    // 有命中但没样本（列表规则常这样）时，退到候选列表
    if (!samples.value.length && Array.isArray(j.candidates)) {
      samples.value = (j.candidates as unknown[]).slice(0, 20).map((x) => String(x ?? '').slice(0, 160));
    }
  } catch (e) {
    hitCount.value = null;
    samples.value = [];
    errText.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

/** 点一条匹配结果 ⇒ 在源码里定位到它所在的行（找不到就提示） */
const locateMiss = ref(false);
async function locate(text: string): Promise<void> {
  const needle = text.trim();
  if (!needle) return;
  const i = lines.value.findIndex((l) => l.includes(needle));
  if (i < 0) {
    // 长文本可能只是片段，取前 24 字符再试
    const short = needle.slice(0, 24);
    const j = lines.value.findIndex((l) => l.includes(short));
    locateMiss.value = j < 0;
    if (j >= 0) await scrollToRow(j);
    return;
  }
  locateMiss.value = false;
  await scrollToRow(i);
}

function close(): void {
  emit('update:open', false);
}
</script>

<template>
  <div v-if="open" class="msv-mask" @click.self="close">
    <div class="msv-panel">
      <header class="msv-head">
        <strong>物料源码</strong>
        <span class="msv-meta">{{ lineCount }} 行 · {{ charCount }} 字符 · 只读</span>
        <span class="msv-grow" />
        <button class="msv-x" title="关闭（Esc）" @click="close">✕</button>
      </header>

      <div class="msv-body">
        <!-- 左 2/3：源码 -->
        <section class="msv-left">
          <div class="msv-find">
            <input v-model="query" class="msv-input" placeholder="在源码里查找（回车跳下一个）" @keydown.enter.prevent="nextHit(1)" />
            <template v-if="query">
              <span class="msv-hit">{{ hitRows.length ? `${hitAt + 1}/${hitRows.length} 行` : '无匹配' }}</span>
              <button class="msv-btn" :disabled="!hitRows.length" @click="nextHit(-1)">↑</button>
              <button class="msv-btn" :disabled="!hitRows.length" @click="nextHit(1)">↓</button>
            </template>
          </div>
          <div ref="codeEl" class="msv-code">
            <div
              v-for="(ln, i) in lines"
              :key="i"
              :data-row="i"
              class="msv-line"
              :class="{ 'msv-line-hit': query && hitRows[hitAt] === i, 'msv-line-mark': query && ln.includes(query) }"
            >
              <span class="msv-ln">{{ i + 1 }}</span>
              <!-- eslint-disable-next-line vue/no-v-html -->
              <span class="msv-tx" v-html="highlight(ln)" />
            </div>
            <div v-if="truncated" class="msv-trunc">已截断：只显示前 {{ MAX_LINES }} 行（共 {{ lineCount }} 行）</div>
          </div>
        </section>

        <!-- 右 1/3：规则 + 匹配结果 -->
        <section class="msv-right">
          <div class="msv-rule">
            <div class="msv-rule-row">
              <input
                v-model="rule"
                class="msv-input"
                placeholder="定位规则：jsoup / //div（XPath） / @css:… / 正则"
                @keydown.enter.prevent="runRule"
              />
              <button class="msv-btn msv-primary" :disabled="busy || !rule.trim()" @click="runRule">
                {{ busy ? '匹配…' : '匹配' }}
              </button>
            </div>
            <div class="msv-rule-tip">
              jsoup：<code>.card</code> / <code>class.card@tag.a@href</code> · XPath：<code>//div[@id]</code> ·
              CSS：<code>@css:div &gt; a@text</code> · JSON：<code>$.data[*].name</code>
            </div>
            <div class="msv-rule-stat">
              <template v-if="hitCount !== null">
                命中 <b>{{ hitCount }}</b> 项<template v-if="ms"> · {{ ms }}ms</template>
              </template>
              <template v-else>未匹配</template>
              <span v-if="errText" class="msv-err">{{ errText }}</span>
            </div>
          </div>

          <div class="msv-hits">
            <div class="msv-hits-head">匹配结果<span v-if="samples.length">（前 {{ samples.length }} 条，点一条定位到源码）</span></div>
            <div v-if="locateMiss" class="msv-err">这条结果在源码里没有连续出现（多为拼接/去标签后的文本）</div>
            <div v-for="(s, i) in samples" :key="i" class="msv-sample" @click="locate(s)">
              <span class="msv-sample-no">{{ i + 1 }}</span>
              <span class="msv-sample-tx">{{ s }}</span>
            </div>
            <div v-if="!samples.length" class="msv-empty">
              输入规则后点「匹配」—— 命中项会列在这里（列表规则命中成百上千时只给前几条）
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.msv-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 3200;
  display: flex;
  align-items: center;
  justify-content: center;
}
.msv-panel {
  width: 92vw;
  height: 88vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-1, #fff);
  color: var(--text-1, #222);
  border: 1px solid var(--border, #ccc);
  border-radius: 10px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
  overflow: hidden;
}
.msv-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border, #ddd);
  background: var(--bg-2, #f6f6f6);
}
.msv-meta { font-size: 11.5px; color: var(--text-2, #666); }
.msv-grow { flex: 1; }
.msv-x {
  border: none;
  background: transparent;
  color: var(--text-2, #666);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 6px;
}
.msv-body { flex: 1; display: flex; gap: 10px; padding: 10px; min-height: 0; }
.msv-left { flex: 2; display: flex; flex-direction: column; min-width: 0; }
.msv-right { flex: 1; display: flex; flex-direction: column; min-width: 0; gap: 8px; }

.msv-find { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.msv-input {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  font-size: 12px;
  border: 1px solid var(--border, #ccc);
  border-radius: 5px;
  background: var(--bg-1, #fff);
  color: var(--text-1, #222);
}
.msv-hit { font-size: 11.5px; color: var(--text-2, #666); white-space: nowrap; }
.msv-btn {
  padding: 3px 9px;
  font-size: 11.5px;
  border: 1px solid var(--border, #ccc);
  border-radius: 5px;
  background: var(--bg-2, #f4f4f4);
  color: var(--text-1, #222);
  cursor: pointer;
}
.msv-btn:disabled { opacity: 0.5; cursor: default; }
.msv-primary { background: var(--accent, #2b6cb0); border-color: var(--accent, #2b6cb0); color: #fff; }

.msv-code {
  flex: 1;
  overflow: auto;
  border: 1px solid var(--border, #ddd);
  border-radius: 6px;
  background: var(--bg-2, #fafafa);
  font-family: var(--mono, ui-monospace, monospace);
  font-size: 11.5px;
  line-height: 1.65;
  padding: 6px 0;
}
.msv-line { display: flex; gap: 10px; padding: 0 10px 0 0; white-space: pre-wrap; word-break: break-all; }
.msv-line-mark { background: rgba(255, 214, 0, 0.18); }
.msv-line-hit { background: rgba(255, 170, 0, 0.4); }
.msv-ln {
  flex: 0 0 3.6em;
  text-align: right;
  color: var(--text-2, #999);
  user-select: none;
  padding-right: 6px;
  border-right: 1px solid var(--border, #e5e5e5);
}
.msv-tx { flex: 1; min-width: 0; color: var(--text-1, #222); }
.msv-trunc { padding: 8px 12px; font-size: 11.5px; color: #b45309; }

/* 语法着色：中等明度，深/浅底都能读 */
.msv-tx :deep(.hv-t) { color: #4a90d9; }
.msv-tx :deep(.hv-a) { color: #8a8f98; }
.msv-tx :deep(.hv-v) { color: #c07a3a; }
.msv-tx :deep(.hv-c) { color: #7a8a7a; font-style: italic; }

.msv-rule { border: 1px solid var(--border, #ddd); border-radius: 6px; padding: 8px; background: var(--bg-2, #fafafa); }
.msv-rule-row { display: flex; gap: 6px; }
.msv-rule-tip { margin-top: 6px; font-size: 11px; color: var(--text-2, #777); line-height: 1.6; }
.msv-rule-tip code { background: var(--bg-3, #eee); padding: 0 3px; border-radius: 3px; }
.msv-rule-stat { margin-top: 6px; font-size: 12px; }
.msv-err { color: #c0392b; font-size: 11.5px; margin-left: 8px; }

.msv-hits { flex: 1; display: flex; flex-direction: column; min-height: 0; border: 1px solid var(--border, #ddd); border-radius: 6px; overflow: hidden; }
.msv-hits-head { padding: 6px 8px; font-size: 11.5px; color: var(--text-2, #666); background: var(--bg-2, #f6f6f6); border-bottom: 1px solid var(--border, #e5e5e5); }
.msv-sample { display: flex; gap: 8px; padding: 5px 8px; border-bottom: 1px dashed var(--border, #eee); cursor: pointer; font-size: 11.5px; }
.msv-sample:hover { background: var(--bg-3, #f0f4ff); }
.msv-sample-no { flex: 0 0 2em; color: var(--text-2, #999); text-align: right; }
.msv-sample-tx { flex: 1; min-width: 0; word-break: break-all; }
.msv-empty { padding: 12px; font-size: 11.5px; color: var(--text-2, #888); }
</style>
