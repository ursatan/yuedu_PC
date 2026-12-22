<script setup lang="ts">
/**
 * `#1031` 写源向导（P2-1 M3）：**按形态生成「线路池 + 播放器」骨架 → 每步试跑 → 应用回编辑器**。
 *
 * ## 为什么不是「一键生成完整源」
 * 选择器只能靠看真实页面写（`#1027` 拾取器），正文提取是站点私有写法。
 * 但**结构**是确定的：`type` 与输出契约、`header` 形态、`loginUi`/`loginUrl`/`jsLib` 分工、
 * 线路池 + 测速 + Referer 跟随线路、播放器四件套。骨架把这些固化，人只改选择器与提取。
 *
 * ## 门槛（每步「一键试跑」）
 *  · 站点连通 / 线路测速 → `/api/doctor/reach`（带源 header 的取页通路，不做规则匹配）；
 *  · 列表页 / 正文页    → `/api/doctor/material` 的 `target: list / article`（给一页真实地址）；
 *  · 自检              → `/api/doctor/inspect`（与 `pnpm check:lint` **同一份** lint）。
 *
 * 草稿源（`draft:`）没有入库 id ⇒ 服务端算不出引擎分类表，所以列表/正文两步**要手填一页地址**；
 * 源保存后「🧪 试跑物料 → 🔗 自动取」才有整条候选链。这一点在界面上直说，不假装自动。
 */
import { computed, ref, watch } from 'vue';
// 窄子路径引入：core 主出口连着 `node:*`（freeze-probe 的 `process.env` / `PerformanceObserver`），
// 进浏览器 bundle 会把 vite 的 browser-external 打进来直接 build 失败
import { buildSourceSkeleton, SKELETON_FORMS, type SkeletonForm } from '@yuedu/core/source-skeleton';
import type { SourceInfo } from '../api';

const props = defineProps<{
  open: boolean;
  source: SourceInfo;
  /** 编辑器当前的 raw（用来预填名称/地址；不改它） */
  initialRaw?: Record<string, unknown>;
}>();
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'apply', p: { raw: Record<string, unknown>; mode: 'empty' | 'replace' }): void;
}>();

const form = ref<SkeletonForm>('video-line');
const name = ref('');
const siteUrl = ref('');
const linesText = ref('');
const siteKey = ref('');
const ua = ref('');
const listSelector = ref('');
const titleSelector = ref('');
const linkSelector = ref('');
const imageSelector = ref('');
const contentSelector = ref('');
const step = ref(0);
const showSelectors = ref(false);
const showJson = ref(false);

const isVideo = computed(() => form.value !== 'article');
const isDraft = computed(() => props.source.id.startsWith('draft:'));

const built = computed(() =>
  buildSourceSkeleton({
    form: form.value,
    sourceName: name.value,
    sourceUrl: siteUrl.value,
    lines: linesText.value.split(/\n+/),
    siteKey: siteKey.value,
    ua: ua.value,
    listSelector: listSelector.value,
    titleSelector: titleSelector.value,
    linkSelector: linkSelector.value,
    imageSelector: imageSelector.value,
    contentSelector: contentSelector.value,
  }),
);
const steps = computed(() => built.value.steps);
const rawJson = computed(() => JSON.stringify(built.value.raw, null, 2));

/** 打开时按当前源预填（只预填一次，用户后面改了不覆盖） */
watch(
  () => props.open,
  (v) => {
    if (!v) return;
    const raw = props.initialRaw ?? {};
    const rssName = String(raw['sourceName'] ?? '');
    const rssUrl = String(raw['sourceUrl'] ?? '');
    name.value = rssName || props.source.name || '';
    siteUrl.value = rssUrl;
    linesText.value = rssUrl;
    step.value = 0;
    // 已有源带 type=2 ⇒ 直接猜「直链型」；带 playable HTML 的正文不猜，留给用户选
    if (props.source.kind === 'rss' && Number(raw['type'] ?? 0) === 2) form.value = 'video-line';
  },
  { immediate: true },
);

/* ---------------- 门槛状态 ---------------- */
interface ReachOut {
  ok?: boolean;
  status?: number;
  finalUrl?: string;
  ms?: number;
  bytes?: number;
  title?: string;
  error?: string;
  hints?: string[];
}
interface MaterialOut {
  ok?: boolean;
  url?: string;
  bytes?: number;
  kind?: string;
  errors?: string[];
  chain?: Array<{ step: string; detail: string; url?: string }>;
}
interface LintOut {
  counts?: { error: number; warn: number; info: number };
  findings?: Array<{ ruleId: string; severity: string; field: string; message: string }>;
}

const busy = ref('');
const errMsg = ref('');
const siteGate = ref<ReachOut | null>(null);
const speed = ref<Array<{ line: string; ok: boolean; ms: number; status: number; error?: string }> | null>(null);
const bestLine = ref('');
const listUrl = ref('');
const articleUrl = ref('');
const listGate = ref<MaterialOut | null>(null);
const articleGate = ref<MaterialOut | null>(null);
const lintGate = ref<LintOut | null>(null);

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}：${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

function linesOf(text: string): string[] {
  return text
    .split(/[\n,，\s]+/)
    .map((x) => x.trim())
    .filter((x) => /^https?:\/\//i.test(x));
}

async function testSite(): Promise<void> {
  const url = siteUrl.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    errMsg.value = '先填站点主页（http/https）';
    return;
  }
  busy.value = 'site';
  errMsg.value = '';
  siteGate.value = null;
  try {
    siteGate.value = await postJson<ReachOut>('/api/doctor/reach', { url });
  } catch (e) {
    errMsg.value = `连通测试失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    busy.value = '';
  }
}

/** 线路测速：逐条打 `/api/doctor/reach`（真实耗时；不并发以免自己把自己的带宽打满） */
async function testLines(): Promise<void> {
  const lines = linesOf(linesText.value);
  if (!lines.length) {
    errMsg.value = '线路池为空：一行一个线路地址（首个作为默认线路）';
    return;
  }
  busy.value = 'lines';
  errMsg.value = '';
  const rows: Array<{ line: string; ok: boolean; ms: number; status: number; error?: string }> = [];
  speed.value = rows;
  bestLine.value = '';
  try {
    for (const line of lines) {
      try {
        const j = await postJson<ReachOut>('/api/doctor/reach', { url: line });
        rows.push({ line, ok: !!j.ok, ms: j.ms ?? 0, status: j.status ?? 0, ...(j.error ? { error: j.error } : {}) });
      } catch (e) {
        rows.push({ line, ok: false, ms: 0, status: 0, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const ok = rows.filter((x) => x.ok).sort((a, b) => a.ms - b.ms);
    bestLine.value = ok[0]?.line ?? '';
  } finally {
    busy.value = '';
  }
}

/** 把最快线路提到第一行（生成骨架时首个线路 = 默认线路） */
function useFastest(): void {
  if (!bestLine.value) return;
  const rest = linesOf(linesText.value).filter((x) => x !== bestLine.value);
  linesText.value = [bestLine.value, ...rest].join('\n');
}

async function takeMaterial(target: 'list' | 'article'): Promise<void> {
  const url = (target === 'list' ? listUrl.value : articleUrl.value).trim();
  if (!/^https?:\/\//i.test(url)) {
    errMsg.value = '先填一页真实地址（草稿源没有入库 id，引擎分类表算不出来）';
    return;
  }
  busy.value = target;
  errMsg.value = '';
  try {
    const j = await postJson<MaterialOut>('/api/doctor/material', { source: built.value.raw, target, url });
    if (target === 'list') listGate.value = j;
    else articleGate.value = j;
  } catch (e) {
    errMsg.value = `取页失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    busy.value = '';
  }
}

async function runLint(): Promise<void> {
  busy.value = 'lint';
  errMsg.value = '';
  lintGate.value = null;
  try {
    lintGate.value = await postJson<LintOut>('/api/doctor/inspect', { raw: built.value.raw });
  } catch (e) {
    errMsg.value = `体检失败：${e instanceof Error ? e.message : String(e)}`;
  } finally {
    busy.value = '';
  }
}

/** 每步是否「过」了（只做提示，不挡下一步 —— 取页失败可能是网络/盾，不该把人锁死） */
function gateOf(id: string): 'ok' | 'bad' | '' {
  if (id === 'shape') return siteGate.value ? (siteGate.value.ok ? 'ok' : 'bad') : '';
  if (id === 'line') {
    if (!speed.value) return '';
    return speed.value.some((x) => x.ok) ? 'ok' : 'bad';
  }
  if (id === 'list') return listGate.value ? (listGate.value.ok ? 'ok' : 'bad') : '';
  if (id === 'article') return articleGate.value ? (articleGate.value.ok ? 'ok' : 'bad') : '';
  if (id === 'lint') {
    if (!lintGate.value) return '';
    return (lintGate.value.counts?.error ?? 0) > 0 ? 'bad' : 'ok';
  }
  return '';
}

function apply(mode: 'empty' | 'replace'): void {
  emit('apply', { raw: built.value.raw, mode });
  emit('update:open', false);
}

function close(): void {
  emit('update:open', false);
}

function goto(i: number): void {
  step.value = Math.min(Math.max(i, 0), steps.value.length - 1);
}
</script>

<template>
  <div v-if="open" class="sw-overlay" @click.self="close">
    <div class="sw-panel">
      <div class="sw-head">
        <strong>🪄 写源向导</strong>
        <span class="sw-tip">按形态生成骨架（线路池 + 播放器）；选择器与正文提取仍需按站点改写</span>
        <span style="flex: 1"></span>
        <button class="dlg-x" type="button" aria-label="关闭" title="关闭" @click="close">✕</button>
      </div>

      <div class="sw-body">
        <!-- 步骤条 -->
        <div class="sw-steps">
          <button
            v-for="(s, i) in steps"
            :key="s.id"
            class="sw-step"
            :class="{ on: step === i, ok: gateOf(s.id) === 'ok', bad: gateOf(s.id) === 'bad' }"
            :title="s.hint"
            @click="goto(i)"
          >
            <span class="sw-step-icon">{{ gateOf(s.id) === 'ok' ? '✅' : gateOf(s.id) === 'bad' ? '⚠️' : '⬜' }}</span>
            {{ s.label }}
          </button>
        </div>

        <div class="sw-main">
          <!-- ① 选型与站点 -->
          <div v-show="step === 0" class="sw-pane">
            <div class="sw-form-cards">
              <button
                v-for="f in SKELETON_FORMS"
                :key="f.form"
                class="sw-card"
                :class="{ on: form === f.form }"
                @click="form = f.form"
              >
                <b>{{ f.label }}</b>
                <span>{{ f.desc }}</span>
                <em>type={{ f.type }}</em>
              </button>
            </div>
            <div class="sw-grid">
              <label>源名称<input v-model="name" class="sw-input" placeholder="显示名（sourceName）" /></label>
              <label>站点主页<input v-model="siteUrl" class="sw-input" placeholder="https://站点/" /></label>
              <template v-if="isVideo">
                <label>站点标识（发布页 encodedData 里的 name，可留空）
                  <input v-model="siteKey" class="sw-input" placeholder="留空 = 取第一个站点的全部线路" />
                </label>
                <label>UA（默认桌面 Chrome）
                  <input v-model="ua" class="sw-input" placeholder="留空用默认 UA" />
                </label>
              </template>
            </div>
            <div class="sw-row">
              <button class="btn sm" :disabled="busy === 'site'" @click="testSite">
                {{ busy === 'site' ? '测试中…' : '🔗 测站点连通' }}
              </button>
              <span v-if="siteGate" class="sw-msg" :class="{ bad: !siteGate.ok }">
                {{ siteGate.ok ? '✅ 通' : '❌ 不通' }} · HTTP {{ siteGate.status }} · {{ siteGate.ms }}ms
                <template v-if="siteGate.title"> · {{ siteGate.title }}</template>
                <template v-if="siteGate.error"> · {{ siteGate.error }}</template>
              </span>
            </div>
            <div v-for="(h, i) in siteGate?.hints ?? []" :key="`h${i}`" class="sw-hint">{{ h }}</div>
            <div class="sw-row">
              <button class="btn sm ghost" @click="showSelectors = !showSelectors">
                {{ showSelectors ? '收起选择器' : '✍️ 填选择器（可留空，用占位）' }}
              </button>
            </div>
            <div v-if="showSelectors" class="sw-grid">
              <label>列表容器<input v-model="listSelector" class="sw-input" placeholder=".list .item" /></label>
              <template v-if="form === 'article'">
                <label>标题<input v-model="titleSelector" class="sw-input" placeholder=".title@text" /></label>
                <label>链接<input v-model="linkSelector" class="sw-input" placeholder="a@href" /></label>
                <label>图片<input v-model="imageSelector" class="sw-input" placeholder="img@data-src" /></label>
                <label>正文<input v-model="contentSelector" class="sw-input" placeholder=".article-content" /></label>
              </template>
            </div>
          </div>

          <!-- ② 线路与测速 -->
          <div v-show="steps[step]?.id === 'line'" class="sw-pane">
            <div class="sw-tip">
              发布页/线路池一行一个（首个 = 默认线路）。生成后由 `loginUrl` 里的「🧭 一键获取线路并测速」在客户端重取，
              这里的测速只验「这台机器现在能不能通」。
            </div>
            <textarea v-model="linesText" class="sw-input sw-area" rows="4" placeholder="https://线路1/&#10;https://线路2/"></textarea>
            <div class="sw-row">
              <button class="btn sm" :disabled="busy === 'lines'" @click="testLines">
                {{ busy === 'lines' ? '测速中…' : '⏱ 逐条测速' }}
              </button>
              <button class="btn sm ghost" :disabled="!bestLine" @click="useFastest">用最快线路作默认</button>
            </div>
            <div v-for="(s, i) in speed ?? []" :key="`sp${i}`" class="sw-line-item">
              <span>{{ s.ok ? '✅' : '❌' }}</span>
              <code>{{ s.line }}</code>
              <span class="sw-tip">HTTP {{ s.status }} · {{ s.ms }}ms</span>
              <span v-if="s.error" class="sw-hint">{{ s.error }}</span>
            </div>
            <div v-if="bestLine" class="sw-msg">最快：<code>{{ bestLine }}</code></div>
          </div>

          <!-- 列表页 -->
          <div v-show="steps[step]?.id === 'list'" class="sw-pane">
            <div class="sw-tip">
              取一页**真实的列表页**（分类首页就行）。这一步只验「页面能不能拿回来、是不是错误页」；
              `ruleArticles` 命中几条要去「列表」tab 用 🧪 试跑物料 + 拾取器看。
            </div>
            <div class="sw-row">
              <input v-model="listUrl" class="sw-input" placeholder="https://站点/分类页 或列表首页" />
              <button class="btn sm" :disabled="busy === 'list'" @click="takeMaterial('list')">
                {{ busy === 'list' ? '取页中…' : '🔗 取这一页' }}
              </button>
            </div>
            <div v-if="isDraft" class="sw-hint">
              草稿源还没入库：引擎分类表（`@js:` sortUrl）算不出来，所以这里要手填地址。
              保存后可在「列表」tab 点「🔗 自动取列表页」走候选序列。
            </div>
            <div v-if="listGate" class="sw-out" :class="{ bad: !listGate.ok }">
              <div>{{ listGate.ok ? '✅ 取到了' : '❌ 没取到' }} · {{ listGate.kind }} · {{ listGate.bytes }} 字节</div>
              <div v-if="listGate.url" class="sw-hint">{{ listGate.url }}</div>
              <div v-for="(e, i) in (listGate.errors ?? []).slice(0, 3)" :key="`le${i}`" class="sw-hint">{{ e }}</div>
            </div>
          </div>

          <!-- 正文页 -->
          <div v-show="steps[step]?.id === 'article'" class="sw-pane">
            <div class="sw-tip">
              取一页**真实的文章/播放页**。`type=2` 的源下一步要看正文规则能不能从这一页抠出直链；
              `type=0` 的源看播放器能不能出可播地址。
            </div>
            <div class="sw-row">
              <input v-model="articleUrl" class="sw-input" placeholder="https://站点/文章或播放页" />
              <button class="btn sm" :disabled="busy === 'article'" @click="takeMaterial('article')">
                {{ busy === 'article' ? '取页中…' : '🔗 取这一页' }}
              </button>
            </div>
            <div v-if="articleGate" class="sw-out" :class="{ bad: !articleGate.ok }">
              <div>{{ articleGate.ok ? '✅ 取到了' : '❌ 没取到' }} · {{ articleGate.kind }} · {{ articleGate.bytes }} 字节</div>
              <div v-if="articleGate.url" class="sw-hint">{{ articleGate.url }}</div>
              <div v-for="(e, i) in (articleGate.errors ?? []).slice(0, 3)" :key="`ae${i}`" class="sw-hint">{{ e }}</div>
            </div>
            <div class="sw-tip">
              取到之后：把这一页粘进对应 tab 的「🧪 试跑物料」，用 🎯 拾取 改选择器、用字段试跑看直链/选集能不能解出。
            </div>
          </div>

          <!-- 自检并应用 -->
          <div v-show="steps[step]?.id === 'lint'" class="sw-pane">
            <div class="sw-row">
              <button class="btn sm" :disabled="busy === 'lint'" @click="runLint">
                {{ busy === 'lint' ? '体检中…' : '🩺 生成骨架并体检' }}
              </button>
              <span class="sw-tip">判据与 `pnpm check:lint` 同一份（L100–L130）：ERROR 必须清零再保存</span>
            </div>
            <div v-if="lintGate" class="sw-out" :class="{ bad: (lintGate.counts?.error ?? 0) > 0 }">
              <div>
                {{ (lintGate.counts?.error ?? 0) > 0 ? '❌' : '✅' }}
                {{ lintGate.counts?.error ?? 0 }} 错 / {{ lintGate.counts?.warn ?? 0 }} 警 / {{ lintGate.counts?.info ?? 0 }} 提示
              </div>
              <div v-for="(f, i) in (lintGate.findings ?? []).slice(0, 8)" :key="`lf${i}`" class="sw-hint">
                {{ f.ruleId }} · {{ f.field }} · {{ f.message }}
              </div>
            </div>
            <div v-if="built.warnings.length" class="sw-out bad">
              <div>生成时的提醒（不阻断）：</div>
              <div v-for="(w, i) in built.warnings" :key="`w${i}`" class="sw-hint">· {{ w }}</div>
            </div>
            <div class="sw-row">
              <button class="btn sm primary" @click="apply('empty')">补全空字段（保留我已填的）</button>
              <button class="btn sm" @click="apply('replace')">整体替换</button>
              <button class="btn sm ghost" @click="showJson = !showJson">{{ showJson ? '收起骨架' : '看骨架 JSON' }}</button>
            </div>
            <pre v-if="showJson" class="sw-json">{{ rawJson }}</pre>
          </div>

          <div v-if="errMsg" class="sw-msg bad">{{ errMsg }}</div>

          <div class="sw-nav">
            <button class="btn sm ghost" :disabled="step === 0" @click="goto(step - 1)">上一步</button>
            <span class="sw-tip">第 {{ step + 1 }} / {{ steps.length }} 步</span>
            <button class="btn sm ghost" :disabled="step >= steps.length - 1" @click="goto(step + 1)">下一步</button>
          </div>
        </div>

        <!-- 字段注释 -->
        <div class="sw-side">
          <div class="sw-side-title">骨架里每个键为什么这么写</div>
          <div v-for="(n, i) in built.notes" :key="`n${i}`" class="sw-note">
            <code>{{ n.path }}</code>
            <span>{{ n.text }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sw-overlay {
  position: fixed;
  inset: 0;
  z-index: 3300;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
}
.sw-panel {
  width: 94vw;
  height: 88vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-1, #fff);
  color: var(--text-1, #222);
  border: 1px solid var(--border, #ccc);
  border-radius: 10px;
  overflow: hidden;
}
.sw-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border, #ccc);
  font-size: 13px;
  flex-wrap: wrap;
}
.sw-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.sw-steps {
  width: 148px;
  flex: none;
  border-right: 1px solid var(--border, #ccc);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sw-step {
  text-align: left;
  border: 1px solid transparent;
  background: none;
  color: var(--muted, #888);
  font-size: 12px;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.sw-step.on {
  border-color: var(--border, #ccc);
  color: var(--text-1, #222);
  font-weight: 600;
  background: var(--bg-2, rgba(127, 127, 127, 0.08));
}
.sw-step-icon {
  margin-right: 2px;
}
.sw-main {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sw-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sw-form-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 8px;
}
.sw-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 10px;
  border: 1px solid var(--border, #ccc);
  border-radius: 8px;
  background: none;
  color: inherit;
  cursor: pointer;
  font-size: 12px;
}
.sw-card.on {
  border-color: var(--acc, #3b82f6);
  box-shadow: 0 0 0 1px var(--acc, #3b82f6) inset;
}
.sw-card b {
  font-size: 13px;
}
.sw-card span {
  color: var(--muted, #888);
  line-height: 1.5;
}
.sw-card em {
  font-style: normal;
  color: var(--acc, #3b82f6);
  font-size: 11px;
}
.sw-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 8px;
}
.sw-grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted, #888);
}
.sw-input {
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--border, #ccc);
  border-radius: 6px;
  background: var(--bg-1, #fff);
  color: inherit;
  font-size: 12px;
}
.sw-area {
  font-family: ui-monospace, Consolas, monospace;
  resize: vertical;
}
.sw-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.sw-tip {
  font-size: 12px;
  color: var(--muted, #888);
  line-height: 1.6;
}
.sw-hint {
  font-size: 12px;
  color: var(--muted, #888);
  line-height: 1.6;
  word-break: break-all;
}
.sw-msg {
  font-size: 12px;
}
.sw-msg.bad {
  color: #dc2626;
}
.sw-out {
  border: 1px solid var(--border, #ccc);
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sw-out.bad {
  border-color: #dc2626;
}
.sw-line-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  flex-wrap: wrap;
}
.sw-json {
  max-height: 260px;
  overflow: auto;
  font-size: 11px;
  background: var(--bg-2, rgba(127, 127, 127, 0.08));
  padding: 8px;
  border-radius: 6px;
  margin: 0;
}
.sw-side {
  width: 320px;
  flex: none;
  border-left: 1px solid var(--border, #ccc);
  overflow: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-side-title {
  font-size: 12px;
  font-weight: 600;
}
.sw-note {
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  line-height: 1.6;
}
.sw-note code {
  color: var(--acc, #3b82f6);
}
.sw-note span {
  color: var(--muted, #888);
}
.sw-nav {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
