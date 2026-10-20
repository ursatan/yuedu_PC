<script setup lang="ts">
/**
 * WorkshopEditor —— 规则工坊嵌入版源编辑器（非浮窗）
 *
 * 三栏中的「中栏」：
 *  - Tab 按引擎类型加载（legado: 基本/搜索/发现/详情/目录/正文/段评；maccms: 基本/进阶；
 *    rss: 基本/启动/列表/WEB_VIEW —— `#330` 对齐上游 RssSourceEditActivity 的四分区）
 *  - JSON 源码（CodeField）+ 可视化字段表单（中文名(englishKey)，textarea）
 *  - 动作条：保存 / 另存为新源 / 导出 / 调试 / 回滚（+ 拷贝/粘贴/Cookie/登录/源变量/校验）
 *  - 字段编辑区双击进入增强编辑（CodeField：高亮/补全/字号/搜索）
 */
import { computed, onMounted, ref, watch } from 'vue';
import { updateSource, setSourceState, verifySource, createSource, type SourceInfo, type SrcState } from './api';
import CodeField from './CodeField.vue';
import RuleFieldEditor from './RuleFieldEditor.vue';
import SourceLoginDialog from './components/SourceLoginDialog.vue';

const props = defineProps<{ source: SourceInfo; initialRaw?: Record<string, unknown>; tab?: string }>();
const emit = defineEmits<{ (e: 'saved'): void; (e: 'debug'): void; (e: 'renamed', id: string): void }>();

const raw = ref<Record<string, unknown>>({});
const snapshot = ref(''); // 回滚基线（挂载时的源内容）
const tab = ref('json');
const jsonText = ref('');
const jsonError = ref('');
const saving = ref(false);
const saveMsg = ref('');

/** `#268`：占位源（`draft:` 前缀）—— 新建源还没入库，没有可 GET 的 id */
const isDraft = computed(() => props.source.id.startsWith('draft:'));

/* ---------------- `#550` 源医生 · 内联诊断（无 LLM） ---------------- */
interface InspectorFinding {
  ruleId: string;
  severity: 'error' | 'warn' | 'info';
  field: string;
  message: string;
  line?: number;
  snippet?: string;
  fix?: { field: string; search: string; replace: string; all?: boolean };
}
const inspectFindings = ref<InspectorFinding[]>([]);
const inspectCounts = ref({ error: 0, warn: 0, info: 0 });
const inspecting = ref(false);
let inspectTimer: ReturnType<typeof setTimeout> | null = null;
let inspectSeq = 0;
/** 体检当前编辑器里的 raw（**未保存**版）；失败静默（诊断不能打扰编辑） */
async function runInspect() {
  const seq = ++inspectSeq;
  inspecting.value = true;
  try {
    const r = await fetch('/api/doctor/inspect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raw: raw.value }),
    });
    if (!r.ok) return;
    const j = (await r.json()) as { findings?: InspectorFinding[]; counts?: { error: number; warn: number; info: number } };
    if (seq !== inspectSeq) return; // 过期回包丢弃（连续打字时）
    inspectFindings.value = j.findings ?? [];
    inspectCounts.value = j.counts ?? { error: 0, warn: 0, info: 0 };
  } catch {
    /* 服务端没起 / 超时 —— 不打扰 */
  } finally {
    if (seq === inspectSeq) inspecting.value = false;
  }
}
const SEV_ORDER: Record<string, number> = { error: 3, warn: 2, info: 1 };
const findingsFor = (path: string): InspectorFinding[] => inspectFindings.value.filter((x) => x.field === path);
/** 该字段的最高级别（'' = 没问题） */
function severityOf(path: string): '' | 'error' | 'warn' | 'info' {
  let best: '' | 'error' | 'warn' | 'info' = '';
  for (const f of findingsFor(path)) if ((SEV_ORDER[f.severity] ?? 0) > (SEV_ORDER[best] ?? 0)) best = f.severity;
  return best;
}
/** 一键应用字节级补丁（`all` = 全局替换），改完立刻复检 */
function applyFix(f: InspectorFinding) {
  const fix = f.fix;
  if (!fix) return;
  const cur = getPath(fix.field);
  if (typeof cur !== 'string') return;
  const next = fix.all ? cur.split(fix.search).join(fix.replace) : cur.replace(fix.search, fix.replace);
  if (next === cur) return;
  setPath(fix.field, next);
  void runInspect();
}
/* ---------------- `#551` 源医生 · 单字段试跑 + 选择器探针（无 LLM） ---------------- */
interface ProbeCandidate {
  selector: string;
  hitCount: number;
  why: string;
}
interface ProbeOut {
  ok: boolean;
  value: string;
  hitCount: number | null;
  length: number;
  ms: number;
  error?: string;
  code?: string;
  hints?: string[];
  candidates?: ProbeCandidate[];
}
/** 试跑物料：粘贴的 HTML/JSON，或从 URL 取回的页面（**不入库**，只在本次编辑会话里） */
const probeContent = ref('');
const probeUrl = ref('');
const probeOpen = ref(false);
const fetchingPage = ref(false);
const probeMsg = ref('');
/** 每个字段一份试跑结果（键 = 字段 path） */
const probeResults = ref<Record<string, ProbeOut>>({});
const probing = ref<Record<string, boolean>>({});

/** 取页：走 `/api/proxy`（与图片/媒体同一条通路，源头/Cookie 都在） */
async function fetchProbePage() {
  const u = probeUrl.value.trim();
  if (!u) return;
  fetchingPage.value = true;
  probeMsg.value = '';
  try {
    const q = `/api/proxy?u=${encodeURIComponent(u)}${isDraft.value ? '' : `&sid=${encodeURIComponent(props.source.id)}`}`;
    const r = await fetch(q);
    if (!r.ok) {
      probeMsg.value = `取页失败 HTTP ${r.status}`;
      return;
    }
    probeContent.value = await r.text();
    probeMsg.value = `已取到 ${probeContent.value.length} 字符`;
  } catch {
    probeMsg.value = '取页失败（服务端没起或网络不通）';
  } finally {
    fetchingPage.value = false;
  }
}
/**
 * **试跑一条字段**：先 B（解出什么），0 命中再自动接 C（候选）。
 *
 * 为什么合并成一个按钮：用户要的是「这条字段对不对」，不是「先选 B 还是 C」。
 * 候选是有成本的（每个候选都要真跑一次）⇒ 只在 0 命中时才做。
 */
async function runProbe(path: string) {
  const rule = getPath(path);
  if (typeof rule !== 'string' || !rule.trim()) {
    probeMsg.value = '该字段不是文本规则（或为空），无法试跑';
    return;
  }
  if (!probeContent.value.trim()) {
    probeMsg.value = '先给试跑物料（粘贴内容或从 URL 取页）';
    probeOpen.value = true;
    return;
  }
  probing.value = { ...probing.value, [path]: true };
  probeMsg.value = '';
  try {
    const body: Record<string, unknown> = {
      rule,
      content: probeContent.value,
      field: path,
      ...(isDraft.value ? {} : { sourceId: props.source.id }),
      ...(probeUrl.value.trim() ? { baseUrl: probeUrl.value.trim() } : {}),
    };
    const r = await fetch('/api/doctor/probe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      probeMsg.value = `试跑失败 HTTP ${r.status}`;
      return;
    }
    const j = (await r.json()) as ProbeOut;
    // 0 命中 ⇒ 接 C：把能命中的候选跑出来（服务端只在 0 命中时给）
    if (!j.ok && j.hitCount === 0) {
      try {
        const r2 = await fetch('/api/doctor/selector-probe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ selector: rule, content: probeContent.value, ...(isDraft.value ? {} : { sourceId: props.source.id }) }),
        });
        if (r2.ok) {
          const j2 = (await r2.json()) as { candidates?: ProbeCandidate[] };
          j.candidates = j2.candidates ?? [];
        }
      } catch {
        /* 候选失败不影响试跑结论 */
      }
    }
    probeResults.value = { ...probeResults.value, [path]: j };
  } catch {
    probeMsg.value = '试跑失败（服务端没起或网络不通）';
  } finally {
    probing.value = { ...probing.value, [path]: false };
  }
}
/** 采用候选：把字段规则换成候选选择器，并立刻复跑一次 */
function adoptCandidate(path: string, sel: string) {
  setPath(path, sel);
  void runProbe(path);
}
/** 试跑结论的一行摘要（命中数 null = 纯 JS 规则，没有命中数这回事） */
function probeLine(r: ProbeOut): string {
  const hit = r.hitCount === null ? '命中数不适用（纯 JS）' : `命中 ${r.hitCount}`;
  return `${r.ok ? '✅' : '❌'} ${r.ok ? `解出 ${r.length} 字` : (r.error ?? '失败')} · ${hit} · ${r.ms}ms`;
}

/** 编辑器 raw 变化 → 防抖 700ms 体检；打开时先体检一次 */
watch(
  raw,
  () => {
    if (inspectTimer) clearTimeout(inspectTimer);
    inspectTimer = setTimeout(() => void runInspect(), 700);
  },
  { deep: true },
);

onMounted(async () => {
  if (isDraft.value) {
    // 新建：用占位模板起步（不含任何服务端交互）
    raw.value = { ...(props.initialRaw ?? {}) };
  } else {
    try {
      const r = await fetch(`/api/sources/${encodeURIComponent(props.source.id)}`);
      const j = await r.json();
      raw.value = (j.raw ?? {}) as Record<string, unknown>;
    } catch {
      raw.value = {};
    }
  }
  snapshot.value = JSON.stringify(raw.value, null, 2);
  jsonText.value = snapshot.value;
  void runInspect(); // `#550` 打开即体检一次
});

// ---- path 读写（支持 ruleSearch.bookList 等嵌套） ----
function getPath(path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), raw.value);
}
function setPath(path: string, val: unknown) {
  const keys = path.split('.');
  let o = raw.value as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] as string;
    if (o[k] == null || typeof o[k] !== 'object') o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1] as string] = val;
}
/**
 * `#460` **契约里本来就是布尔/数字的字段**（路径 → 类型）—— 与字段「当前是否存在」无关地归一。
 *
 * 为什么必须有一张表（而不是只看当前值）：`#330` 的写法是「按**原值类型**写回」，
 * 于是「字段原本不存在」时只能按字符串落盘 ⇒ 新建源（占位模板里没有这些键、用户又在
 * JSON 视图里删过键）仍会被污染。用户 2026-10-15 实测报的就是这一条。
 * 类型污染的后果是**功能级**的：`rss-source.ts` 读 `raw.singleUrl === true` /
 * `typeof raw.articleStyle === 'number'` —— 字符串 `"true"`/`"2"` 会让能力位静默失效、数值静默回落 0。
 *
 * 口径来源：`engine-rss/src/model/rss-source.ts` 的 `RssSourceRaw`（= 上游 `RssSource.kt`）。
 * ⚠️ 只收「契约里确实是 Boolean / Int」的字段：`concurrentRate` 上游是 **String**（"1000/5"），
 *    `customOrder`/`type`/`articleStyle`/`lastUpdateTime` 是 Int，`weight`（书源）也是 Int。
 */
const TYPED_FIELDS: Record<string, 'boolean' | 'number'> = {
  // 书源（`BookSource.kt:34-103` 的非 null 默认值字段）
  enabled: 'boolean', enabledExplore: 'boolean', enabledCookieJar: 'boolean',
  eventListener: 'boolean', customButton: 'boolean',
  customOrder: 'number', weight: 'number', bookSourceType: 'number',
  // 订阅源（RssSource）—— WebView 区四个开关 + 列表样式/类型/排序
  singleUrl: 'boolean', enableJs: 'boolean', loadWithBaseUrl: 'boolean',
  showWebLog: 'boolean', cacheFirst: 'boolean', preload: 'boolean',
  articleStyle: 'number', type: 'number', lastUpdateTime: 'number',
};

function field(path: string) {
  return computed<string>({
    get: () => {
      const v = getPath(path);
      return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    },
    set: (v: string) => {
      // ★ `#330`/`#460`：布尔/数字字段按**原类型**写回。表单只能出字符串，直接 setPath 会把
      //   `true` 改写成 `"true"`（数字同理）——保存后引擎读 `raw.singleUrl === true`
      //   之类判据全部失效（类型污染且无报错）。
      const cur = getPath(path);
      const want = TYPED_FIELDS[path] ?? (typeof cur === 'boolean' ? 'boolean' : typeof cur === 'number' ? 'number' : '');
      if (want === 'boolean') { setPath(path, v.trim() === 'true'); return; }
      if (want === 'number') {
        const n = Number(v);
        // 空串 / 非数字：**照原文保留**（让用户在 JSON 视图里能看到自己写了什么错值），不静默塞 0
        setPath(path, v.trim() !== '' && Number.isFinite(n) ? n : v);
        return;
      }
      setPath(path, v);
    },
  });
}

// ---- Tab / 字段定义（字段集对照 Legado BookSource.kt / SearchRule / ExploreRule / BookInfoRule / TocRule / ContentRule 逐条提取） ----
interface FieldDef {
  path: string;
  label: string;
  /**
   * ⚠️ `rows` / `long` **当前不再用于高度**（2026-09-29 用户实测 ②-b：各字段高度必须一致，
   * 统一为「初始 2 行 / 最多 9 行」，见 `RuleFieldEditor` 与 `CodeField.autoH`）。
   * 保留它们只是「这个字段通常比较长」的备注 —— **不要再拿它去设高度**。
   */
  rows?: number;
  long?: boolean;
}
interface TabDef { id: string; name: string; fields: FieldDef[]; note?: string }

const LEGADO_TABS: TabDef[] = [
  { id: 'basic', name: '基本', fields: [
    { path: 'bookSourceUrl', label: '源 URL (bookSourceUrl)' },
    { path: 'bookSourceName', label: '源名称 (bookSourceName)' },
    { path: 'bookSourceGroup', label: '源分组 (bookSourceGroup)' },
    // 源类型取值以 Legado `BookSourceType.kt` 为准：0 文本 / 1 音频 / 2 图片 /
    // 3 只提供下载服务的网站（文件）/ 4 视频 —— 共 **5** 类（此处文案曾漏掉「4视频」）
    { path: 'bookSourceType', label: '源类型 (bookSourceType)：0文本 1音频 2图片 3文件(下载站) 4视频' },
    { path: 'bookSourceComment', label: '源注释 (bookSourceComment)', rows: 4 },
    { path: 'bookUrlPattern', label: '书籍 URL 正则 (bookUrlPattern)' },
    { path: 'customOrder', label: '手动排序 (customOrder)' },
    { path: 'weight', label: '权重 (weight)' },
    { path: 'concurrentRate', label: '并发率 (concurrentRate)' },
    { path: 'header', label: '请求头 (header)', rows: 4 },
    { path: 'jsLib', label: 'JS 库 (jsLib)', rows: 6 },
    { path: 'loginUrl', label: '登录地址/JS (loginUrl)', rows: 4 },
    { path: 'loginUi', label: '登录界面 (loginUi)', rows: 4 },
    { path: 'loginCheckJs', label: '登录校验 JS (loginCheckJs)', rows: 3 },
    { path: 'coverDecodeJs', label: '封面解密 JS (coverDecodeJs)', rows: 3 },
    { path: 'variableComment', label: '源变量说明 (variableComment)', rows: 3 },
    { path: 'exploreScreen', label: '发现筛选 (exploreScreen)', rows: 2 },
    { path: 'enabledCookieJar', label: '启用 CookieJar (enabledCookieJar)' },
  ]},
  { id: 'search', name: '搜索', fields: [
    { path: 'searchUrl', label: '搜索地址 (searchUrl)', rows: 4 },
    { path: 'ruleSearch.checkKeyWord', label: '校验关键字 (checkKeyWord)' },
    { path: 'ruleSearch.bookList', label: '书籍列表 (bookList)', rows: 4 },
    { path: 'ruleSearch.name', label: '书籍名 (name)', rows: 2 },
    { path: 'ruleSearch.author', label: '作者 (author)', rows: 2 },
    { path: 'ruleSearch.kind', label: '分类 (kind)', rows: 2 },
    { path: 'ruleSearch.intro', label: '简介 (intro)', rows: 3 },
    { path: 'ruleSearch.lastChapter', label: '最新章节 (lastChapter)', rows: 2 },
    { path: 'ruleSearch.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleSearch.bookUrl', label: '书籍地址 (bookUrl)', rows: 2 },
    { path: 'ruleSearch.coverUrl', label: '封面 (coverUrl)', rows: 2 },
    { path: 'ruleSearch.wordCount', label: '字数 (wordCount)', rows: 2 },
  ]},
  { id: 'explore', name: '发现', fields: [
    { path: 'exploreUrl', label: '发现地址 (exploreUrl)', rows: 6 },
    { path: 'ruleExplore.bookList', label: '书籍列表 (bookList)', rows: 4 },
    { path: 'ruleExplore.name', label: '书籍名 (name)', rows: 2 },
    { path: 'ruleExplore.author', label: '作者 (author)', rows: 2 },
    { path: 'ruleExplore.kind', label: '分类 (kind)', rows: 2 },
    { path: 'ruleExplore.intro', label: '简介 (intro)', rows: 3 },
    { path: 'ruleExplore.lastChapter', label: '最新章节 (lastChapter)', rows: 2 },
    { path: 'ruleExplore.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleExplore.bookUrl', label: '书籍地址 (bookUrl)', rows: 2 },
    { path: 'ruleExplore.coverUrl', label: '封面 (coverUrl)', rows: 2 },
    { path: 'ruleExplore.wordCount', label: '字数 (wordCount)', rows: 2 },
  ]},
  { id: 'detail', name: '详情', fields: [
    { path: 'ruleBookInfo.init', label: '预处理 (init)', rows: 3 },
    { path: 'ruleBookInfo.name', label: '书籍名 (name)', rows: 2 },
    { path: 'ruleBookInfo.author', label: '作者 (author)', rows: 2 },
    { path: 'ruleBookInfo.intro', label: '简介 (intro)', rows: 4 },
    { path: 'ruleBookInfo.kind', label: '分类 (kind)', rows: 2 },
    { path: 'ruleBookInfo.lastChapter', label: '最新章节 (lastChapter)', rows: 2 },
    { path: 'ruleBookInfo.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleBookInfo.coverUrl', label: '封面 (coverUrl)', rows: 2 },
    { path: 'ruleBookInfo.tocUrl', label: '目录地址 (tocUrl)', rows: 2 },
    { path: 'ruleBookInfo.wordCount', label: '字数 (wordCount)', rows: 2 },
    { path: 'ruleBookInfo.canReName', label: '允许改名 (canReName)', rows: 2 },
    { path: 'ruleBookInfo.downloadUrls', label: '下载地址 (downloadUrls)', rows: 3 },
  ]},
  { id: 'toc', name: '目录', fields: [
    { path: 'ruleToc.preUpdateJs', label: '目录前置 JS (preUpdateJs)', rows: 4 },
    { path: 'ruleToc.chapterList', label: '目录列表 (chapterList)', rows: 4 },
    { path: 'ruleToc.chapterName', label: '章节名称 (chapterName)', rows: 2 },
    { path: 'ruleToc.chapterUrl', label: '章节地址 (chapterUrl)', rows: 2 },
    { path: 'ruleToc.formatJs', label: '章节名整理 JS (formatJs)', rows: 3 },
    { path: 'ruleToc.isVolume', label: '卷名 (isVolume)', rows: 2 },
    { path: 'ruleToc.isVip', label: 'VIP 标记 (isVip)', rows: 2 },
    { path: 'ruleToc.isPay', label: '付费标记 (isPay)', rows: 2 },
    { path: 'ruleToc.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleToc.nextTocUrl', label: '目录下一页 (nextTocUrl)', rows: 2 },
  ]},
  { id: 'content', name: '正文', fields: [
    { path: 'ruleContent.content', label: '正文 (content)', rows: 5 },
    { path: 'ruleContent.title', label: '正文章节名 (title)', rows: 2 },
    { path: 'ruleContent.subContent', label: '副文规则 (subContent)', rows: 3 },
    { path: 'ruleContent.nextContentUrl', label: '正文下一页 (nextContentUrl)', rows: 2 },
    { path: 'ruleContent.webJs', label: '网页 JS (webJs)', rows: 3 },
    { path: 'ruleContent.sourceRegex', label: '源正则 (sourceRegex)', rows: 2 },
    { path: 'ruleContent.replaceRegex', label: '净化规则 (replaceRegex)', rows: 4 },
    { path: 'ruleContent.imageStyle', label: '图片样式 (imageStyle)：0默认 1FULL' },
    { path: 'ruleContent.imageDecode', label: '图片解密 JS (imageDecode)', rows: 3 },
    { path: 'ruleContent.payAction', label: '购买操作 (payAction)', rows: 3 },
    { path: 'ruleContent.callBackJs', label: '事件回调 JS (callBackJs)', rows: 3 },
  ]},
  { id: 'review', name: '段评', fields: [], note: '段评（章节评论）规则字段待对照 Legado 源码逐条核对后开放——不做无依据的字段猜测。' },
];

const MACCMS_TABS: TabDef[] = [
  { id: 'basic', name: '基本', fields: [
    { path: 'apiUrl', label: '接口地址 (apiUrl)' },
    { path: 'format', label: '接口类型 (format)：json / xml，留空自动推断' },
    { path: 'name', label: '名称 (name)' },
    /**
     * MacCMS 的**分组**字段名是 `group`（不是 legado 的 `bookSourceGroup`）。
     * 依据：`apps/server/src/index.ts` 的 `publicSource()` 取 `str('bookSourceGroup') ?? str('group')`
     * —— 源列表的「分组」列与分组筛选读的就是它；引擎不消费这个字段（纯元数据）。
     *
     * 2026-09-29 用户实测 ①：此前 MacCMS 源**只能在导入时指定分组、或手改 JSON 源码**
     * ⇒ 补上这个入口。
     */
    { path: 'group', label: '分组 (group)' },
  ]},
  { id: 'adv', name: '进阶', fields: [
    { path: 'acClass', label: '分类接口 (acClass)' },
    { path: 'acList', label: '列表接口 (acList)' },
    { path: 'acDetail', label: '详情接口 (acDetail)' },
    { path: 'pgParam', label: '分页参数名 (pgParam)' },
    { path: 'playUrl', label: '播放解析 (playUrl)', long: true },
    { path: 'encode', label: '编码 (encode)' },
    { path: 'header', label: '请求头 (header)', long: true },
    /**
     * `#479` 分类黑名单（对齐 zyfun 的 `categories` 按名排除）：
     * 逗号/换行分隔的 **分类 id 或分类名**，命中的分类从发现页分类里屏蔽、
     * 分类卡片列表同步过滤。引擎读 `blacklist`（兼容 `categories` 字段名）。
     */
    { path: 'blacklist', label: '分类黑名单 (blackId)：逗号分隔 分类id 或 分类名，命中即屏蔽', long: true },
  ]},
];

/**
 * RSS 订阅源 tab（`#330`）—— **对齐上游 `RssSourceEditActivity` 的四分区**
 * （`upSourceView` 里 sourceEntities / startEntities / listEntities / webViewEntities，
 * 2026-10-08 逐条抄录），字段名对照本仓 `packages/engine-rss/src/model/rss-source.ts`
 * （上游 `RssSource.kt` 主构造器 45 字段），中文文案取上游 `values-zh/strings.xml`。
 * ★ 与 legado 的差异（用户报「二者 tab 划分有很大不同」）：RSS **没有** 搜索/发现/详情/目录
 *   这些书源分区 —— 订阅源列表就是文章列表（ruleArticles 族），正文规则上游也归在
 *   WEB_VIEW 区，这里照抄上游、不自创第五种分法。
 * ★ 布尔字段（enableJs 族 / singleUrl）与数字字段（type 族）表单里按文本编辑，
 *   写回时由 `field()` 按原类型落 JSON（true 不会被写成 "true"）。
 */
const RSS_TABS: TabDef[] = [
  { id: 'basic', name: '基本', note: 'sortUrl 是「分类表」而非单个 URL：每行一条 分类名::url，用 && 或换行分隔（#307）。', fields: [
    { path: 'sourceName', label: '源名称 (sourceName)' },
    { path: 'sourceUrl', label: '源 URL (sourceUrl)' },
    { path: 'sourceIcon', label: '图标 (sourceIcon)' },
    { path: 'sourceGroup', label: '源分组 (sourceGroup)' },
    { path: 'sourceComment', label: '源注释 (sourceComment)' },
    { path: 'searchUrl', label: '搜索地址 (searchUrl)' },
    { path: 'sortUrl', label: '分类 URL (sortUrl)' },
    { path: 'singleUrl', label: '单 URL 源 (singleUrl)：true=整源当一篇文章直接打开' },
    { path: 'type', label: '源类型 (type)：0网页 1图片 2视频' },
    { path: 'articleStyle', label: '列表样式 (articleStyle)：0列表 1单列 2双列 3瀑布 4三列' },
    { path: 'loginUrl', label: '登录 URL (loginUrl)' },
    { path: 'loginUi', label: '登录 UI (loginUi)' },
    { path: 'loginCheckJs', label: '登录检查 JS (loginCheckJs)' },
    { path: 'coverDecodeJs', label: '封面解密 JS (coverDecodeJs)' },
    { path: 'header', label: '请求头 (header)' },
    { path: 'variableComment', label: '源变量说明 (variableComment)' },
    { path: 'concurrentRate', label: '并发率 (concurrentRate)' },
    { path: 'jsLib', label: 'JS 库 (jsLib)' },
    { path: 'customOrder', label: '手动排序 (customOrder)' },
  ]},
  { id: 'start', name: '启动', fields: [
    { path: 'startHtml', label: '启动页 HTML (startHtml)' },
    { path: 'startStyle', label: '启动页样式 (startStyle)' },
    { path: 'startJs', label: '启动页 JS (startJs)' },
    { path: 'preloadJs', label: '预注入 JS (preloadJs)' },
  ]},
  { id: 'list', name: '列表', fields: [
    { path: 'ruleArticles', label: '列表规则 (ruleArticles)' },
    { path: 'ruleNextPage', label: '列表下一页规则 (ruleNextPage)' },
    { path: 'ruleTitle', label: '标题规则 (ruleTitle)' },
    { path: 'rulePubDate', label: '时间规则 (rulePubDate)' },
    { path: 'ruleDescription', label: '描述规则 (ruleDescription)' },
    { path: 'ruleImage', label: '图片 URL 规则 (ruleImage)' },
    { path: 'ruleLink', label: '链接规则 (ruleLink)' },
  ]},
  { id: 'webview', name: 'WEB_VIEW', fields: [
    { path: 'enableJs', label: '启用 JavaScript (enableJs)：true/false' },
    { path: 'loadWithBaseUrl', label: '加载 BaseUrl (loadWithBaseUrl)：true/false' },
    { path: 'showWebLog', label: '输出 WebLog (showWebLog)：true/false' },
    { path: 'cacheFirst', label: '优先加载缓存 (cacheFirst)：true/false' },
    { path: 'ruleContent', label: '内容规则 (ruleContent)' },
    { path: 'nextContentUrl', label: '正文下一页 URL 规则 (nextContentUrl)' },
    { path: 'style', label: '样式 (style)' },
    { path: 'injectJs', label: '注入 JS (injectJs)' },
    { path: 'contentWhitelist', label: '白名单 (contentWhitelist)' },
    { path: 'contentBlacklist', label: '黑名单 (contentBlacklist)' },
    { path: 'shouldOverrideUrlLoading', label: 'URL 跳转拦截 JS（返回 true 拦截）(shouldOverrideUrlLoading)' },
  ]},
];

const isCms = computed(() => props.source.kind === 'maccms');
const isRss = computed(() => props.source.kind === 'rss');
const tabs = computed<TabDef[]>(() =>
  [{ id: 'json', name: 'JSON 源码', fields: [] as FieldDef[] }].concat(
    isCms.value ? MACCMS_TABS : isRss.value ? RSS_TABS : LEGADO_TABS,
  ),
);
const curTab = computed(() => tabs.value.find((t) => t.id === tab.value));

// ---- 设置栏开关（SourceState，走 API 实时生效） ----
async function toggleState(field: keyof SrcState, val: boolean) {
  const r = await setSourceState(props.source.id, { [field]: val });
  props.source.state = r.state;
}

// ---- JSON 视图 ----
function syncJsonToRaw() {
  jsonError.value = '';
  try {
    raw.value = JSON.parse(jsonText.value) as Record<string, unknown>;
  } catch (e) {
    jsonError.value = 'JSON 语法错误：' + String(e instanceof Error ? e.message : e);
  }
}
function switchTab(id: string) {
  if (tab.value === 'json' && id !== 'json') syncJsonToRaw();
  if (jsonError.value) return; // JSON 有错时不允许切走
  tab.value = id;
  if (id === 'json') jsonText.value = JSON.stringify(raw.value, null, 2);
}

/** 左栏「编辑分区」⇒ 编辑器跟随切 tab（`#330`：此前左栏按钮只改自身高亮，编辑器从不响应） */
watch(
  () => props.tab,
  (id) => {
    if (id && id !== tab.value && tabs.value.some((t) => t.id === id)) switchTab(id);
  },
);

// ---- 动作条 ----
async function save() {
  saving.value = true;
  saveMsg.value = '';
  if (tab.value === 'json') syncJsonToRaw();
  if (jsonError.value) { saving.value = false; return; }
  try {
    if (isDraft.value) {
      // `#268` 新建源：此刻才真正入库（POST）。
      // ★ 前端先校验必填项 —— 对齐上游 `BookSourceEditViewModel.save`（:52-55）：
      //   「bookSourceUrl / bookSourceName 为空 ⇒ NoStackTraceException(non_null_name_url)」；
      //   maccms 同理（name / apiUrl）；rss（`#365`）同理（sourceName / sourceUrl，
      //   字段名对照上游 `RssSource`，本仓 `engine-rss/src/model/rss-source.ts` 同口径）。
      //   不满足 ⇒ **弹错误提示**，不发请求。
      const nameKey = props.source.kind === 'maccms' ? 'name' : props.source.kind === 'rss' ? 'sourceName' : 'bookSourceName';
      const urlKey = props.source.kind === 'maccms' ? 'apiUrl' : props.source.kind === 'rss' ? 'sourceUrl' : 'bookSourceUrl';
      const name = String(raw.value[nameKey] ?? '').trim();
      const url = String(raw.value[urlKey] ?? '').trim();
      if (!name || !url) {
        const msg = '创建失败：名称与 URL 不能为空（' + nameKey + ' / ' + urlKey + '）—— 对齐上游 non_null_name_url';
        saveMsg.value = msg;
        window.alert(msg);
        saving.value = false;
        return;
      }
      try {
        const r = await createSource(raw.value, props.source.kind);
        saveMsg.value = `已创建源：${r.name || r.id}`;
        emit('renamed', r.id);
        emit('saved');
      } catch (e) {
        const msg = '创建失败：' + String(e instanceof Error ? e.message : e);
        saveMsg.value = msg;
        window.alert(msg);
      }
      return;
    }
    await updateSource(props.source.id, raw.value);
    snapshot.value = JSON.stringify(raw.value, null, 2);
    saveMsg.value = '已保存并重新编译';
    emit('saved');
  } catch (e) {
    saveMsg.value = '保存失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    saving.value = false;
  }
}

async function saveAsNew() {
  if (tab.value === 'json') syncJsonToRaw();
  if (jsonError.value) return;
  try {
    const r = await createSource(raw.value);
    saveMsg.value = `已另存为新源：${r.name || r.id}（id: ${r.id}）`;
    emit('renamed', r.id);
  } catch (e) {
    saveMsg.value = '另存失败：' + String(e instanceof Error ? e.message : e);
  }
}

function exportSource() {
  if (tab.value === 'json') syncJsonToRaw();
  const blob = new Blob([JSON.stringify(raw.value, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(props.source.name || props.source.id).replace(/[\\/:*?"<>|]/g, '_')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  saveMsg.value = '已导出源 JSON';
}

function rollback() {
  if (!confirm('回滚到打开编辑器时的内容？（之后的修改将丢失）')) return;
  raw.value = JSON.parse(snapshot.value) as Record<string, unknown>;
  jsonText.value = snapshot.value;
  jsonError.value = '';
  saveMsg.value = '已回滚';
}

function doDebug() {
  if (tab.value === 'json') syncJsonToRaw();
  if (jsonError.value) return;
  emit('debug');
}

// ---- 拷贝源 / 粘贴源 ----
async function copySource() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(raw.value, null, 2));
    saveMsg.value = '已拷贝源 JSON 到剪贴板';
  } catch {
    saveMsg.value = '拷贝失败（剪贴板不可用）';
  }
}
async function pasteSource() {
  try {
    const text = await navigator.clipboard.readText();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    raw.value = parsed;
    if (tab.value === 'json') jsonText.value = JSON.stringify(parsed, null, 2);
    saveMsg.value = '已从剪贴板粘贴';
  } catch (e) {
    saveMsg.value = '粘贴失败：' + String(e instanceof Error ? e.message : e);
  }
}

// ---- 源变量 ----
async function editVariable() {
  try {
    const r = await fetch(`/api/sources/${encodeURIComponent(props.source.id)}/variable`);
    const j = await r.json();
    const v = prompt('设置源变量（source.getVariable() 读取；聚合类源通常粘贴 JSON 配置）', j.value ?? '');
    if (v === null) return;
    await fetch(`/api/sources/${encodeURIComponent(props.source.id)}/variable`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: v }),
    });
    saveMsg.value = '源变量已保存（对下一次搜索生效）';
  } catch (e) {
    saveMsg.value = '源变量保存失败：' + String(e);
  }
}

// ---- Cookie（源登录态；Legado CookieStore 的文本形式）----
/**
 * 工具栏「Cookie」按钮：读/写该源的 Cookie。
 *
 * 此前模板里 @click="editCookies" 指向了一个**不存在的函数**——按钮点下去毫无反应
 * （Vue 只在控制台警告 property was accessed but is not defined）。这里补齐实现。
 * 接受两种输入（都归一成 `k=v; k=v` 再提交，服务端就是按这个文本形式存的）：
 *   · 文本 `a=b; c=d`（从浏览器 DevTools 直接拷）
 *   · JSON 对象 `{"a":"b"}`（从「编辑此 Cookie」类插件导出）
 */
async function editCookies() {
  const id = encodeURIComponent(props.source.id);
  try {
    const cur = (await (await fetch(`/api/sources/${id}/cookies`)).json()) as { cookie?: string };
    const v = prompt(
      '设置该源的 Cookie（登录态）。\n· 可直接粘贴 "a=b; c=d" 文本\n· 也可粘贴 JSON 对象 {"a":"b"}\n· 清空该源 Cookie：把内容删光后点确定',
      cur.cookie ?? '',
    );
    if (v === null) return;
    let text = v.trim();
    if (text.startsWith('{')) {
      try {
        const o = JSON.parse(text) as Record<string, unknown>;
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('不是对象');
        text = Object.entries(o).map(([k, val]) => `${k}=${String(val)}`).join('; ');
      } catch {
        saveMsg.value = 'Cookie 不是合法 JSON 对象，已取消保存';
        return;
      }
    }
    const r = await fetch(`/api/sources/${id}/cookies`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cookie: text }),
    });
    const j = (await r.json()) as { error?: string; cookie?: string };
    if (!r.ok) throw new Error(String(j.error ?? r.status));
    const n = (j.cookie ?? '').split(';').filter((x) => x.includes('=')).length;
    saveMsg.value = n ? `Cookie 已保存（${n} 条，对后续请求生效）` : 'Cookie 已清空';
  } catch (e) {
    saveMsg.value = 'Cookie 保存失败：' + String(e instanceof Error ? e.message : e);
  }
}

// ---- 登录（Legado `SourceLoginDialog`）：打开**与书院发现页同一个**登录界面 ----
/**
 * 该源是否有**登录相关规则**（决定标题栏「登录 / 登录信息」两个按钮是否出现）。
 *
 * ★ 判据用服务端下发的 `loginKind`（`/api/sources` 里由 `classifyLoginUrl(loginUrl, loginUi)` 算出），
 *   **不能只看 `loginUrl`**：`ui` 形态（`loginUi` 表单/按钮驱动）的源完全可能没有 `loginUrl`
 *   —— 那种源此前连按钮都不出现。
 *
 * ## 2026-09-29 用户实测 ②：点「登录」打不开登录界面
 * 旧实现自己写了一套简易流程（GET `/login` → 是 `js` 就 POST → 否则若无桌面桥就**只弹一句提示**），
 * 与书院发现页用的 `SourceLoginDialog`（表单 / 按钮行 / LoginUiV2 / 打开登录窗口 / 清除登录 /
 * 敏感字段掩码 …）**是两套东西**。结果就是用户看到的那句
 * 「该源用登录页登录（…），请在桌面端打开登录窗口」而**没有任何界面打开**。
 * ⇒ 现在直接复用同一个对话框组件，桌面端的 `window.yuedu.login` 桥也就不再需要了
 *   （对话框走 `/api/sources/:id/login/window`：真实 Chromium + 持久 profile + 可复用 + Cookie 抓取）。
 */
const loginable = computed(() => {
  const k = props.source.loginKind;
  if (k) return k !== 'none';
  return !!props.source.loginUrl; // 兜底：服务端没给 loginKind 时退回旧判据
});

const loginOpen = ref(false);
/** 打开对话框时是否**自动拉起登录窗口**（`url` / `config-url` 形态：用户要的就是「打开登录页」） */
const loginAutoWindow = ref(false);

async function openLogin(): Promise<void> {
  try {
    const id = encodeURIComponent(props.source.id);
    const plan = (await (await fetch(`/api/sources/${id}/login`)).json()) as { kind?: string };
    loginAutoWindow.value = plan.kind === 'url' || plan.kind === 'config-url';
  } catch {
    loginAutoWindow.value = false;
  }
  loginOpen.value = true;
}

// ---- 登录信息（账号/密码）：免浏览器登录脚本经 source.getLoginInfoMap() 读取 ----
async function editLoginInfo() {
  try {
    const id = encodeURIComponent(props.source.id);
    const cur = (await (await fetch(`/api/sources/${id}/login-info`)).json()) as { info?: Record<string, string> };
    const v = prompt(
      '填写该源的登录信息（JSON，键名须与源脚本一致，例：{"账号":"xxx","密码":"yyy"}）。\n脚本里用 source.getLoginInfoMap().get("账号") 读取。',
      JSON.stringify(cur.info ?? {}),
    );
    if (v === null) return;
    let parsed: Record<string, string>;
    try {
      parsed = JSON.parse(v) as Record<string, string>;
    } catch {
      saveMsg.value = '登录信息必须是合法 JSON';
      return;
    }
    const r2 = await fetch(`/api/sources/${id}/login-info`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ info: parsed }),
    });
    if (!r2.ok) throw new Error(String((await r2.json()).error ?? r2.status));
    saveMsg.value = '登录信息已保存（对下一次登录生效）';
  } catch (e) {
    saveMsg.value = '登录信息保存失败：' + String(e);
  }
}

// ---- 在线校验 ----
const verifying = ref(false);
const verifyMsg = ref('');
async function doVerify() {
  verifying.value = true;
  verifyMsg.value = '';
  try {
    const r = await verifySource(props.source.id, { keyword: '我的' });
    const stageText = Object.entries(r.stages)
      .map(([k, v]) => `${k}:${v?.ok ? '✓' : '✗' + (v?.error ?? '')}`)
      .join(' ');
    verifyMsg.value = `${r.ok ? '✅' : '❌'} ${r.message}（${r.respondTime}ms） ${stageText}`;
  } catch (e) {
    verifyMsg.value = '校验失败：' + String(e);
  } finally {
    verifying.value = false;
  }
}

defineExpose({ syncJsonToRaw });
</script>

<template>
  <div class="we card">
    <!-- 头：源标识 + 开关 -->
    <div class="we-head">
      <strong>编辑{{ isCms ? ' MacCMS 影视源' : isRss ? ' RSS 订阅源' : '书源' }}</strong>
      <span class="tag acc">{{ source.kind }}</span>
      <label class="we-toggle"><input type="checkbox" :checked="source.state.enabled" @change="toggleState('enabled', ($event.target as HTMLInputElement).checked)" /> 启用</label>
      <label class="we-toggle"><input type="checkbox" :checked="source.state.searchEnabled" @change="toggleState('searchEnabled', ($event.target as HTMLInputElement).checked)" /> 搜索</label>
      <label class="we-toggle"><input type="checkbox" :checked="source.state.exploreEnabled" @change="toggleState('exploreEnabled', ($event.target as HTMLInputElement).checked)" /> 发现</label>
      <span style="flex: 1"></span>
      <button class="btn mini" @click="editVariable">源变量</button>
      <button class="btn mini" @click="editCookies">Cookie</button>
      <button v-if="loginable" class="btn mini" @click="editLoginInfo">登录信息</button>
      <button v-if="loginable" class="btn mini" @click="openLogin">登录</button>
    </div>

    <!-- Tab 行 -->
    <div class="we-tabs">
      <button v-for="t in tabs" :key="t.id" class="we-tab" :class="{ on: tab === t.id }" @click="switchTab(t.id)">{{ t.name }}</button>
    </div>

    <!-- 编辑区 -->
    <div class="we-body">
      <!--
        提示语**整页只留这一条**，放在 tab 内容最上方（2026-09-29 用户实测 ②-a）：
        此前每个字段下面都挂一条（`RuleFieldEditor` 的 `.rfe-tip`），一屏里重复七八遍；
        末尾还另有一条几乎同义的。现在合成一条、挪到顶。
      -->
      <div class="we-hint we-hint-top">
        所有字段均支持 JS 规则；双击编辑区进入增强编辑（语法高亮 / 补全 / 字号 / 快捷符号 / 格式化）。
      </div>
      <!-- `#551` 试跑物料：给一条字段规则一份「页面」，才能单条试跑 -->
      <div v-if="curTab" class="we-probe-src">
        <div class="we-probe-head">
          <button class="btn sm" @click="probeOpen = !probeOpen">{{ probeOpen ? '收起试跑物料' : '🧪 试跑物料' }}</button>
          <span class="we-probe-tip">给下面的字段一份页面（粘贴或从 URL 取），就能逐条试跑</span>
          <span style="flex: 1"></span>
          <span v-if="probeMsg" class="we-msg" :class="{ err: probeMsg.includes('失败') }">{{ probeMsg }}</span>
        </div>
        <div v-if="probeOpen" class="we-probe-body">
          <div class="we-probe-row">
            <input v-model="probeUrl" class="we-input" placeholder="页面 URL（留空则不绝对化相对链接）" />
            <button class="btn sm" :disabled="fetchingPage" @click="fetchProbePage">{{ fetchingPage ? '取页中…' : '取页' }}</button>
            <button class="btn sm ghost" @click="probeContent = ''">清空</button>
          </div>
          <textarea v-model="probeContent" class="we-input we-probe-area" rows="5" placeholder="粘贴 HTML / JSON（不入库，仅本次编辑会话可见）"></textarea>
          <div class="we-probe-tip">物料 {{ probeContent.length }} 字符 · 需要 JS 渲染的页面请在「站点探查」里取到后粘贴进来</div>
        </div>
      </div>
      <template v-if="tab === 'json'">
        <!-- `#162`：JSON 源码 tab 单独走 JSON 语法（含折叠 + `jsonParseLinter`），
             不再拿 JS 语法去糊 JSON；`pos-key` 让它切 tab 回来时接着上次的光标 -->
        <CodeField v-model="jsonText" :rows="26" lang="json" pos-key="__json_src__" />
        <div v-if="jsonError" class="err-text" style="margin-top: 6px">{{ jsonError }}</div>
      </template>
      <template v-else-if="curTab">
        <div v-if="curTab.note" class="card empty">{{ curTab.note }}</div>
        <div v-for="f in curTab.fields" :key="f.path" class="we-field">
          <label>
            {{ f.label }}
            <!-- `#550` 内联诊断：红/黄/蓝点（hover 出全部消息） -->
            <span
              v-if="severityOf(f.path)"
              class="we-dot"
              :class="severityOf(f.path)"
              :title="findingsFor(f.path).map((x) => `${x.ruleId}：${x.message}`).join('\n')"
            ></span>
            <span style="flex: 1"></span>
            <!-- `#551`：单字段试跑（0 命中会自动带出候选） -->
            <button class="btn sm ghost we-probe-btn" :disabled="probing[f.path]" @click="runProbe(f.path)">
              {{ probing[f.path] ? '试跑中…' : '▶ 试跑' }}
            </button>
          </label>
          <!-- ⚠️ 不再传 `:rows`：高度已统一为「初始 2 行 / 最多 9 行」（见 FieldDef 的注释） -->
          <!-- `#162`：`pos-key` 用字段的 `path`（**不能用下标**：切 tab 后字段集合不同会串） -->
          <RuleFieldEditor v-model="field(f.path).value" :label="f.label" :pos-key="f.path" />
          <!-- `#551`：试跑结论（值 / 命中数 / 耗时 / 候选） -->
          <div v-if="probeResults[f.path]" class="we-probe-out" :class="{ bad: !probeResults[f.path].ok }">
            <div class="we-probe-line">{{ probeLine(probeResults[f.path]) }}</div>
            <div v-if="probeResults[f.path].ok && probeResults[f.path].value" class="we-probe-val">解出：{{ probeResults[f.path].value.slice(0, 300) }}</div>
            <div v-for="(h, i) in probeResults[f.path].hints ?? []" :key="`h${i}`" class="we-probe-hint">{{ h }}</div>
            <div v-if="probeResults[f.path].candidates?.length" class="we-probe-cands">
              <div class="we-probe-tip">0 命中 —— 下面是这份物料里能命中的写法：</div>
              <div v-for="(c, i) in probeResults[f.path].candidates" :key="i" class="we-probe-cand">
                <code>{{ c.selector }}</code>
                <span class="we-probe-hit">命中 {{ c.hitCount }}</span>
                <span class="we-probe-why">{{ c.why }}</span>
                <button class="btn sm" @click="adoptCandidate(f.path, c.selector)">采用</button>
              </div>
            </div>
          </div>
          <!-- `#550`：该字段的问题与一键修复 -->
          <div v-if="findingsFor(f.path).length" class="we-findings">
            <div v-for="(x, i) in findingsFor(f.path)" :key="i" class="we-finding" :class="x.severity">
              <span class="we-finding-msg">{{ x.ruleId }} · {{ x.message }}</span>
              <button v-if="x.fix" class="btn sm" @click="applyFix(x)">修复</button>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- 动作条 -->
    <div class="we-actions">
      <button class="btn sm primary" :disabled="saving" @click="save">{{ saving ? (isDraft ? '创建中…' : '保存中…') : (isDraft ? '💾 创建源' : '💾 保存') }}</button>
      <button v-if="!isDraft" class="btn sm" @click="saveAsNew">另存为新源</button>
      <button class="btn sm" @click="exportSource">导出</button>
      <button class="btn sm" @click="doDebug">▶ 调试</button>
      <button class="btn sm" @click="rollback">↩ 回滚</button>
      <span class="v-sep"></span>
      <button class="btn sm ghost" @click="copySource">拷贝源</button>
      <button class="btn sm ghost" @click="pasteSource">粘贴源</button>
      <button class="btn sm" :disabled="verifying" @click="doVerify">{{ verifying ? '校验中…' : '✓ 校验' }}</button>
      <span style="flex: 1"></span>
      <!-- `#550` 源医生体检汇总 -->
      <span v-if="inspecting" class="we-msg">🩺 体检中…</span>
      <span
        v-else-if="inspectCounts.error || inspectCounts.warn || inspectCounts.info"
        class="we-msg"
        :class="{ err: inspectCounts.error > 0 }"
        title="源医生：规则 lint（与 pnpm check:lint 同一判据）"
      >
        🩺
        <template v-if="inspectCounts.error">{{ inspectCounts.error }} 错</template>
        <template v-if="inspectCounts.warn"> / {{ inspectCounts.warn }} 警</template>
        <template v-if="inspectCounts.info"> / {{ inspectCounts.info }} 提示</template>
      </span>
      <span v-if="saveMsg" class="we-msg" :class="{ err: saveMsg.includes('失败') }">{{ saveMsg }}</span>
      <span v-if="verifyMsg" class="we-msg" :class="{ err: verifyMsg.startsWith('❌') }">{{ verifyMsg }}</span>
    </div>

    <!--
      登录界面：**与书院发现页同一个组件**（2026-09-29 用户实测 ②）。
      此前工坊自己写了一套简易流程，`url` 形态的源点「登录」只会弹一句
      「请在桌面端打开登录窗口」——**没有任何界面打开**。
      `@changed` 转发 `saved`：登录会写 Cookie / 登录信息，父组件据此重取源列表
      （「已登录」状态、Cookie 条数才会跟着变）。
    -->
    <SourceLoginDialog
      v-if="loginOpen"
      :source-id="source.id"
      :source-name="source.name"
      :auto-window="loginAutoWindow"
      @close="loginOpen = false"
      @changed="emit('saved')"
    />
  </div>
</template>

<style scoped>
.we { display: flex; flex-direction: column; overflow: hidden; }
.we-head { display: flex; gap: 10px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 14px; flex-wrap: wrap; }
.we-toggle { display: flex; gap: 3px; align-items: center; font-size: 12px; color: var(--muted); cursor: pointer; }
.we-tabs { display: flex; gap: 2px; padding: 8px 14px 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.we-tab {
  background: none; color: var(--muted); padding: 6px 12px; font-size: 13px;
  border-radius: 8px 8px 0 0; border: none; border-bottom: 2px solid transparent; cursor: pointer;
  font-family: var(--font);
}
.we-tab.on { color: var(--text-0); border-bottom-color: var(--acc); background: var(--bg-2); }
.we-body { padding: 14px; overflow: auto; flex: 1; }
.we-field { margin-bottom: 10px; }
/* `#551`：label 行改成 flex，试跑按钮靠右（诊断点在标题后） */
.we-field label { display: flex; align-items: center; gap: 0; font-size: 12px; color: var(--muted); margin-bottom: 3px; }
.we-probe-btn { padding: 1px 6px; font-size: 11px; line-height: 1.4; }
/* `#551` 试跑物料区 */
.we-probe-src { margin: 0 0 12px; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-2); }
.we-probe-head { display: flex; align-items: center; gap: 8px; padding: 6px 8px; }
.we-probe-body { display: flex; flex-direction: column; gap: 6px; padding: 0 8px 8px; }
.we-probe-row { display: flex; gap: 6px; align-items: center; }
.we-input {
  flex: 1; min-width: 0; font-family: var(--font); font-size: 12px; color: var(--text-0);
  background: var(--bg-1); border: 1px solid var(--border); border-radius: 6px; padding: 5px 8px;
}
.we-probe-area { width: 100%; resize: vertical; font-size: 11.5px; line-height: 1.5; }
.we-probe-tip { font-size: 11px; color: var(--faint); }
/* `#551` 试跑结论 */
.we-probe-out { margin-top: 4px; padding: 6px 8px; border-radius: 6px; background: var(--bg-2); border: 1px solid var(--border); }
.we-probe-out.bad { border-color: var(--red); }
.we-probe-line { font-size: 11.5px; color: var(--green); }
.we-probe-out.bad .we-probe-line { color: var(--red); }
.we-probe-val { margin-top: 3px; font-size: 11px; color: var(--muted); word-break: break-all; white-space: pre-wrap; max-height: 90px; overflow: auto; }
.we-probe-hint { margin-top: 3px; font-size: 11px; color: var(--orange); }
.we-probe-cands { margin-top: 5px; display: flex; flex-direction: column; gap: 3px; }
.we-probe-cand { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--muted); }
.we-probe-cand code { font-size: 11px; color: var(--acc); background: var(--bg-1); padding: 1px 5px; border-radius: 4px; }
.we-probe-hit { color: var(--green); }
.we-probe-why { color: var(--faint); flex: 1; }
.we-hint { font-size: 12px; color: var(--faint); margin-top: 4px; }
/* 顶部那条唯一提示（②-a）：贴住内容顶、与下面第一个字段拉开一点距离，别和 label 粘在一起 */
.we-hint-top {
  margin: 0 0 12px;
  padding: 7px 10px;
  border-radius: 7px;
  background: var(--bg-2);
  border: 1px solid var(--border);
  font-size: 11.5px;
  line-height: 1.5;
}
.we-actions {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  padding: 10px 14px; border-top: 1px solid var(--border);
}
.v-sep { width: 1px; height: 18px; background: var(--border-strong); }
.we-msg { font-size: 12px; color: var(--green); }
/* `#550` 内联诊断 */
.we-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-left: 6px; vertical-align: 1px; cursor: help; }
.we-dot.error { background: var(--red); }
.we-dot.warn { background: var(--orange); }
.we-dot.info { background: var(--acc); }
.we-findings { margin-top: 4px; display: flex; flex-direction: column; gap: 3px; }
.we-finding { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--muted); }
.we-finding.error .we-finding-msg { color: var(--red); }
.we-finding.warn .we-finding-msg { color: var(--orange); }
.we-finding.info .we-finding-msg { color: var(--acc); }
.we-msg.err { color: var(--red); }
</style>
