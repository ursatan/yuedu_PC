<script setup lang="ts">
/**
 * `#676` **物料源码查看器**（只读，规则定位用）。
 *
 * 用户要求（2026-10-29 晚，第二轮）：
 *  - **不要点遮罩关闭**，只走关闭按钮（误触关掉很烦）；
 *  - 源码区要**能格式化**（缩进后能看出层级）；
 *  - 定位规则输入框复用「源编辑各字段」那个编辑框（行号 / 双击进高级编辑 / 支持 JS）；
 *  - 匹配结果**显示全部**（滚动看），不要只给前 3 条；
 *  - 点结果要真的跳到源码对应位置（旧版按原文找、样本是压过空白的 ⇒ 永远找不到）；
 *  - 结果列表**下方再加一组**：规则框 + 匹配 + 结果（对选中的结果做**二次匹配**，
 *    类似「书籍列表 → 书名 / 作者 / 链接」）。
 *
 * 规则求值**不在前端做**：透传 `/api/doctor/selector-probe`（`#551` 那条），内部用引擎同一份
 * `AnalyzeRule` ⇒「这里命中几个」与「引擎实际取到几个」同口径。
 */
import { computed, nextTick, ref, watch } from 'vue';
import RuleFieldEditor from '../RuleFieldEditor.vue';

const props = defineProps<{
  open: boolean;
  /** 物料源码（HTML / JSON 文本） */
  text: string;
  /** 源 id（让服务端带上该源的 jsLib / 源函数） */
  sourceId?: string;
  /** 物料的 baseUrl（`@css:a@href` 之类绝对化要用） */
  baseUrl?: string;
}>();
const emit = defineEmits<{ (e: 'update:open', v: boolean): void }>();

const MAX_LINES = 8000;

/** 「格式化」只影响**显示**，不改物料本身（物料是源编辑的数据，不能被查看器悄悄改掉） */
const viewText = ref('');
watch(
  () => props.text,
  (v) => {
    viewText.value = String(v ?? '');
  },
  { immediate: true },
);

const rawLines = computed(() => viewText.value.split('\n'));
const truncated = computed(() => rawLines.value.length > MAX_LINES);
const lines = computed(() => (truncated.value ? rawLines.value.slice(0, MAX_LINES) : rawLines.value));
const charCount = computed(() => viewText.value.length);
const lineCount = computed(() => rawLines.value.length);

/** 压缩空白后的行（定位比较用：样本是压过空白的，源码没有） */
const normLines = computed(() => lines.value.map((l) => l.replace(/\s+/g, ' ').trim()));

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function highlight(line: string): string {
  let s = esc(line);
  s = s.replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="hv-c">$1</span>');
  s = s.replace(/(&lt;\/?)([a-zA-Z][\w:.-]*)/g, '$1<span class="hv-t">$2</span>');
  s = s.replace(/([\w:.-]+)=(&quot;[^&]*?&quot;)/g, '<span class="hv-a">$1</span>=<span class="hv-v">$2</span>');
  return s;
}

/* ---------------- 格式化（服务端同一个 formatter，不前端另造） ---------------- */
const formatting = ref(false);
const formatNote = ref('');
async function formatSource(): Promise<void> {
  if (!viewText.value.trim()) return;
  formatting.value = true;
  formatNote.value = '';
  try {
    const r = await fetch('/api/doctor/format', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: viewText.value }),
    });
    const j = (await r.json()) as { text?: string; kind?: string; changed?: boolean; note?: string };
    if (typeof j.text === 'string' && j.text) {
      viewText.value = j.text;
      formatNote.value = j.changed ? `已格式化（${j.kind ?? ''}）` : '本来就是规整的，未改动';
    } else {
      formatNote.value = '格式化没有返回内容';
    }
  } catch (e) {
    formatNote.value = '格式化失败：' + (e instanceof Error ? e.message : String(e));
  } finally {
    formatting.value = false;
  }
}

/* ---------------- 查找（行级） ---------------- */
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

/* ---------------- 一级匹配 ---------------- */
const rule = ref('');
const busy = ref(false);
const errText = ref('');
const hitCount = ref<number | null>(null);
const samples = ref<string[]>([]);
const ms = ref(0);
const locateMiss = ref(false);

async function probeWith(selector: string, content: string, maxCandidates: number): Promise<{
  hitCount: number | null; samples: string[]; ms: number; error: string;
}> {
  const r = await fetch('/api/doctor/selector-probe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      selector,
      content,
      ...(props.baseUrl ? { baseUrl: props.baseUrl } : {}),
      ...(props.sourceId ? { sourceId: props.sourceId } : {}),
      maxCandidates,
    }),
  });
  const j = (await r.json()) as { hitCount?: number; samples?: unknown; ms?: number; error?: string; candidates?: unknown };
  const arr = Array.isArray(j.samples) ? (j.samples as unknown[]) : [];
  let out = arr.map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
  if (!out.length && Array.isArray(j.candidates)) {
    out = (j.candidates as unknown[]).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim());
  }
  return {
    hitCount: typeof j.hitCount === 'number' ? j.hitCount : null,
    samples: out,
    ms: typeof j.ms === 'number' ? j.ms : 0,
    error: String(j.error ?? ''),
  };
}

async function runRule(): Promise<void> {
  const sel = rule.value.trim();
  if (!sel) return;
  busy.value = true;
  errText.value = '';
  try {
    // 显示**全部**结果（滚动看）；上限只防极端（列表规则可能上万条）
    const res = await probeWith(sel, viewText.value, 5000);
    hitCount.value = res.hitCount;
    samples.value = res.samples.slice(0, 2000);
    ms.value = res.ms;
    errText.value = res.error;
    subPick.value = 0;
    subHits.value = [];
  } catch (e) {
    hitCount.value = null;
    samples.value = [];
    errText.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

/**
 * 点一条结果 ⇒ ①滚到源码对应位置 ②把它设为「二级匹配的物料」。
 *
 * 旧版跳不过去的原因：样本是**压过空白**的（`\s+`→空格），而源码里是原始换行/缩进 ⇒
 * 用原文 `includes` 永远找不到。现在两边都压空白再比。
 */
async function pickResult(i: number): Promise<void> {
  subPick.value = i;
  subHits.value = [];
  const needle = samples.value[i] ?? '';
  if (!needle) return;
  const hit = normLines.value.findIndex((l) => l.includes(needle));
  const row = hit >= 0 ? hit : normLines.value.findIndex((l) => l.includes(needle.slice(0, 24)));
  locateMiss.value = row < 0;
  if (row >= 0) await scrollToRow(row);
}

/* ---------------- 二级匹配（对选中的结果再匹配） ---------------- */
const subPick = ref(0);
const subRule = ref('');
const subBusy = ref(false);
const subHits = ref<string[]>([]);
const subCount = ref<number | null>(null);
const subErr = ref('');

const subBase = computed(() => samples.value[subPick.value] ?? '');

async function runSub(): Promise<void> {
  const sel = subRule.value.trim();
  if (!sel || !subBase.value) return;
  subBusy.value = true;
  subErr.value = '';
  try {
    const res = await probeWith(sel, subBase.value, 2000);
    subCount.value = res.hitCount;
    subHits.value = res.samples;
    subErr.value = res.error;
  } catch (e) {
    subCount.value = null;
    subHits.value = [];
    subErr.value = e instanceof Error ? e.message : String(e);
  } finally {
    subBusy.value = false;
  }
}

function close(): void {
  emit('update:open', false);
}
</script>

<template>
  <!-- `#676` **点遮罩不关闭**（用户要求）：只有右上角 ✕ 关，避免误触丢掉正在看的位置 -->
  <div v-if="open" class="msv-mask">
    <div class="msv-panel">
      <header class="msv-head">
        <strong>物料源码</strong>
        <span class="msv-meta">{{ lineCount }} 行 · {{ charCount }} 字符 · 只读</span>
        <button class="msv-btn" :disabled="formatting || !viewText.trim()" title="用服务端同一个 formatter 重排（只影响显示，不改物料）" @click="formatSource">
          {{ formatting ? '格式化…' : '🧹 格式化' }}
        </button>
        <span v-if="formatNote" class="msv-meta">{{ formatNote }}</span>
        <span class="msv-grow" />
        <button class="msv-x" title="关闭" @click="close">✕</button>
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

        <!-- 右 1/3：一级规则 + 结果 + 二级规则 + 结果 -->
        <section class="msv-right">
          <div class="msv-rule">
            <RuleFieldEditor v-model="rule" :rows="3" pos-key="__material_rule__" placeholder="定位规则：.card / class.card@tag.a@href / //div（XPath） / @css:… / 正则 / $.data[*]" />
            <div class="msv-rule-row msv-rule-actions">
              <button class="msv-btn msv-primary" :disabled="busy || !rule.trim()" @click="runRule">
                {{ busy ? '匹配…' : '匹配' }}
              </button>
              <span class="msv-rule-stat">
                <template v-if="hitCount !== null">
                  命中 <b>{{ hitCount }}</b> 项<template v-if="ms"> · {{ ms }}ms</template>
                </template>
                <template v-else>未匹配</template>
              </span>
              <span v-if="errText" class="msv-err">{{ errText }}</span>
            </div>
          </div>

          <div class="msv-hits">
            <div class="msv-hits-head">
              匹配结果<span v-if="samples.length">（{{ samples.length }} 条，滚轮查看；点一条 = 定位 + 设为下方二次匹配的物料）</span>
            </div>
            <div v-if="locateMiss" class="msv-err">这条结果在源码里没有连续出现（多为拼接/去标签后的文本）</div>
            <div class="msv-hits-body">
              <div
                v-for="(s, i) in samples"
                :key="i"
                class="msv-sample"
                :class="{ 'msv-sample-on': subPick === i }"
                @click="pickResult(i)"
              >
                <span class="msv-sample-no">{{ i + 1 }}</span>
                <span class="msv-sample-tx">{{ s }}</span>
              </div>
              <div v-if="!samples.length" class="msv-empty">
                输入规则后点「匹配」—— 命中项会全部列在这里（列表规则命中成百上千时也只截到 2000 条）
              </div>
            </div>
          </div>

          <!-- 二级匹配：对上面选中的那条结果再提字段（书籍列表 → 书名/作者/链接） -->
          <div class="msv-sub">
            <div class="msv-sub-head">
              二次匹配 <span class="msv-meta">物料 = 第 {{ subPick + 1 }} 条{{ subBase ? '' : '（先在上面点一条结果）' }}</span>
            </div>
            <RuleFieldEditor v-model="subRule" :rows="2" pos-key="__material_rule2__" placeholder="对上面那条结果再取：tag.a@href / class.name@text / $.title" />
            <div class="msv-rule-row msv-rule-actions">
              <button class="msv-btn msv-primary" :disabled="subBusy || !subRule.trim() || !subBase" @click="runSub">
                {{ subBusy ? '匹配…' : '匹配' }}
              </button>
              <span class="msv-rule-stat">
                <template v-if="subCount !== null">命中 <b>{{ subCount }}</b> 项</template>
                <template v-else>未匹配</template>
              </span>
              <span v-if="subErr" class="msv-err">{{ subErr }}</span>
            </div>
            <div class="msv-hits-body msv-sub-body">
              <div v-for="(s, i) in subHits" :key="`s${i}`" class="msv-sample">
                <span class="msv-sample-no">{{ i + 1 }}</span>
                <span class="msv-sample-tx">{{ s }}</span>
              </div>
              <div v-if="!subHits.length" class="msv-empty">选中一条结果后填规则、点匹配 —— 这里列出它在**该条**内的命中</div>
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
.msv-right { flex: 1; display: flex; flex-direction: column; min-width: 0; gap: 8px; overflow: hidden; }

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

.msv-tx :deep(.hv-t) { color: #4a90d9; }
.msv-tx :deep(.hv-a) { color: #8a8f98; }
.msv-tx :deep(.hv-v) { color: #c07a3a; }
.msv-tx :deep(.hv-c) { color: #7a8a7a; font-style: italic; }

.msv-rule { border: 1px solid var(--border, #ddd); border-radius: 6px; padding: 8px; background: var(--bg-2, #fafafa); }
.msv-rule-row { display: flex; align-items: center; gap: 8px; }
.msv-rule-actions { margin-top: 6px; }
.msv-rule-stat { font-size: 12px; }
.msv-err { color: #c0392b; font-size: 11.5px; }

.msv-hits { flex: 1; display: flex; flex-direction: column; min-height: 0; border: 1px solid var(--border, #ddd); border-radius: 6px; overflow: hidden; }
.msv-hits-head { padding: 6px 8px; font-size: 11.5px; color: var(--text-2, #666); background: var(--bg-2, #f6f6f6); border-bottom: 1px solid var(--border, #e5e5e5); }
.msv-hits-body { flex: 1; overflow: auto; min-height: 0; }
.msv-sample { display: flex; gap: 8px; padding: 5px 8px; border-bottom: 1px dashed var(--border, #eee); cursor: pointer; font-size: 11.5px; }
.msv-sample:hover { background: var(--bg-3, #f0f4ff); }
.msv-sample-on { background: var(--bg-3, #e8f0ff); box-shadow: inset 2px 0 0 var(--accent, #2b6cb0); }
.msv-sample-no { flex: 0 0 2.4em; color: var(--text-2, #999); text-align: right; }
.msv-sample-tx { flex: 1; min-width: 0; word-break: break-all; }
.msv-empty { padding: 12px; font-size: 11.5px; color: var(--text-2, #888); }

.msv-sub { border: 1px solid var(--border, #ddd); border-radius: 6px; padding: 8px; background: var(--bg-2, #fafafa); display: flex; flex-direction: column; min-height: 0; }
.msv-sub-head { font-size: 11.5px; color: var(--text-1, #333); margin-bottom: 6px; }
.msv-sub-body { border: 1px solid var(--border, #e5e5e5); border-radius: 5px; margin-top: 6px; max-height: 30vh; }
</style>
