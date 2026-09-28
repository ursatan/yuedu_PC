/**
 * 字典（用户 4-5）。
 *
 * ## 与 Legado 的对应关系
 * 实体照 `app/src/main/java/io/legado/app/data/entities/DictRule.kt` 逐条对齐：
 * ```kotlin
 * data class DictRule(
 *   @PrimaryKey var name: String = "",   // 名称即主键（同名即同一本）
 *   var urlRule: String = "",            // 取正文的 URL 规则（{{key}} 取词）
 *   var showRule: String = "",           // 在响应体上取展示内容的规则；空 = 直接用响应体
 *   var enabled: Boolean = true,
 *   var sortNumber: Int = 0
 * )
 * ```
 * 查词语义（`DictRule.search`）：`urlRule` → 响应体 → 若 `showRule` 非空则在其上求值，否则原样返回。
 * **执行在服务端**（`POST /api/dict/query` → `hub.dictLookup` → 引擎的规则求值器）——
 * 前端没有选择器/JS 规则引擎，把规则发给服务端跑，才与书源规则共用同一套实现（不漂移）。
 *
 * ## 为什么规则存在前端（localStorage）
 * 字典是纯客户端配置，且要「导入/新建/启停」即时生效；与书架分组同一策略。
 * ⏸ Phase 1.4（用户数据迁移）时再统一搬到 server 存储（见 `docs/移植路线图.md`）。
 *
 * ## 本地字典（离线包）
 * ⏸ **远期功能，先占位**：Legado 的本地字典是自定义词典文件的检索（支持 mdx/mdd 之类离线包，
 * 需要词库解析器与索引，属独立工程量）。当前 UI 只给出入口与说明，不做假实现。
 */
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

export interface DictRule {
  name: string;
  urlRule: string;
  showRule: string;
  enabled: boolean;
  sortNumber: number;
}

/**
 * 单条字典的查询状态。
 *
 * `idle` 是关键（用户 2026-09-28 要求）：阅读浮层的字典窗按 **tab 逐个查** ——
 * 打开时**一条请求都不发**，点哪个 tab 才查哪个（`idle` ⇒ 点它才查；`loading`/`done` ⇒ 直接复用）。
 * 这样点开字典不会一次打出 N 个请求（既慢又可能被字典站限流）。
 */
export interface DictResult {
  name: string;
  text: string;
  err: string;
  ms: number;
  state: 'idle' | 'loading' | 'done';
}

/**
 * 内置预设：**取自 Legado 官方默认字典**（`app/src/main/assets/defaultData/dictRules.json`），
 * 优先选**不依赖 Android 专有 API** 的三条（其余两条用了 `data:;base64` 信封 + JsonPath JavaImporter，
 * 依赖较重，留给用户按需导入 —— 不假装它们一定可用）。
 */
export const BUILTIN_DICT_RULES: DictRule[] = [
  {
    name: '海词英文',
    urlRule: 'https://apii.dict.cn/mini.php?q={{key}}',
    showRule: 'tag.body@all',
    enabled: true,
    sortNumber: 1,
  },
  {
    name: '海词中文',
    urlRule: 'https://hanyu.dict.cn/{{key}}',
    showRule:
      '@js:var jsoup = org.jsoup.Jsoup.parse(result)\n' +
      'jsoup.select("script,#header,#footer,#page-share,.mslide,.title,#dictHcBtn,#dictHcBtnTop,#dictHc,#dictHcSettingArea,#dictHcClosetip").remove()\n' +
      'jsoup.select("#cy").html()',
    enabled: true,
    sortNumber: 0,
  },
  {
    name: '有道',
    urlRule: 'https://m.youdao.com/translate,{\n"method": "POST",\n"headers": {\n    "User-Agent": "{{java.getWebViewUA()}}"\n  },\n"body": "inputtext={{key}}&type=AUTO"\n}',
    showRule:
      "@js:\nlet j = org.jsoup.Jsoup.parse(result);\nlet yw = j.select('#inputText').text();\nlet fy = j.select('#translateResult').text();\nresult = '原文：<br>'+yw+'<br>翻译：<br>'+fy;",
    enabled: true,
    sortNumber: 2,
  },
];

const KEY = 'yuedu-dict-rules';

function load(): DictRule[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return BUILTIN_DICT_RULES.map((r) => ({ ...r }));
    const arr = JSON.parse(raw) as DictRule[];
    return Array.isArray(arr) ? arr.filter((r) => r && typeof r.name === 'string') : [];
  } catch {
    return BUILTIN_DICT_RULES.map((r) => ({ ...r }));
  }
}

export const useDictStore = defineStore('dict', () => {
  const rules = ref<DictRule[]>(load());
  /** 查词词条 */
  const word = ref('');
  /** 查词结果：顺序 = `enabledRules`；每条带自己的 `state`（tab 模式下「点哪个查哪个」） */
  const results = ref<DictResult[]>([]);
  /** 任何一条还在查 ⇒ true（UI 用它禁用按钮/显示「查询中…」） */
  const querying = computed(() => results.value.some((r) => r.state === 'loading'));
  /** 阅读浮层当前选中的字典 tab（字典名） */
  const activeName = ref('');
  /** 查词浮层开关（阅读界面选中文字 →「字典」） */
  const lookupOpen = ref(false);

  const rulesSorted = computed(() => rules.value.slice().sort((a, b) => a.sortNumber - b.sortNumber));
  const enabledRules = computed(() => rulesSorted.value.filter((r) => r.enabled));

  function save(): void {
    localStorage.setItem(KEY, JSON.stringify(rules.value));
  }
  /** 新建 / 覆盖同名规则（`name` 是主键，与 Legado 一致） */
  function upsertRule(rule: DictRule): void {
    const i = rules.value.findIndex((r) => r.name === rule.name);
    if (i >= 0) rules.value[i] = { ...rule };
    else rules.value = [...rules.value, { ...rule }];
    save();
  }
  function removeRule(name: string): void {
    rules.value = rules.value.filter((r) => r.name !== name);
    save();
  }
  function toggleRule(name: string, enabled: boolean): void {
    const r = rules.value.find((x) => x.name === name);
    if (r) { r.enabled = enabled; save(); }
  }
  /** 排序号互换成对（只用 ↑↓，与分组排序同一套交互） */
  function moveRule(name: string, delta: number): void {
    const list = rulesSorted.value;
    const i = list.findIndex((r) => r.name === name);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    const a = list[i]!;
    const b = list[j]!;
    const t = a.sortNumber;
    a.sortNumber = b.sortNumber;
    b.sortNumber = t;
    save();
  }
  /** 导入：接受 `[{name,urlRule,showRule,enabled,sortNumber}, …]`（Legado 导出的字典规则就是这个形状） */
  function importRules(json: string): { added: number; err: string } {
    let arr: unknown;
    try {
      arr = JSON.parse(json);
    } catch (e) {
      return { added: 0, err: 'JSON 解析失败：' + String(e instanceof Error ? e.message : e) };
    }
    const list = Array.isArray(arr) ? arr : [arr];
    let added = 0;
    for (const it of list) {
      const o = it as Partial<DictRule>;
      if (!o || typeof o.name !== 'string' || typeof o.urlRule !== 'string') continue;
      upsertRule({
        name: o.name,
        urlRule: o.urlRule,
        showRule: String(o.showRule ?? ''),
        enabled: o.enabled !== false,
        sortNumber: Number.isFinite(Number(o.sortNumber)) ? Number(o.sortNumber) : rules.value.length,
      });
      added += 1;
    }
    return { added, err: added ? '' : '没有可导入的规则（需要 name + urlRule）' };
  }
  function exportRules(): string {
    return JSON.stringify(rules.value, null, 2);
  }
  function restoreBuiltin(): void {
    for (const r of BUILTIN_DICT_RULES) if (!rules.value.some((x) => x.name === r.name)) upsertRule({ ...r });
  }

  /**
   * 打开查词浮层：**只准备 tab 列表，一条请求都不发**（用户 2026-09-28 要求「点一个查一个」）。
   * 真正发请求由 {@link lookupOne} / {@link openTab} 触发。
   */
  function prepareLookup(w: string): void {
    const text = String(w ?? '').trim();
    if (!text) return;
    word.value = text;
    lookupOpen.value = true;
    const targets = enabledRules.value;
    results.value = targets.map((r) => ({ name: r.name, text: '', err: '', ms: 0, state: 'idle' as const }));
    activeName.value = targets[0]?.name ?? '';
  }

  /** 内部：真发一次请求（`POST /api/dict/query` → 服务端跑规则），并把结果写回该条 */
  async function runOne(cur: DictResult, rule: DictRule): Promise<void> {
    cur.state = 'loading';
    cur.text = '';
    cur.err = '';
    const t0 = Date.now();
    let text2 = '';
    let err = '';
    try {
      const res = await fetch('/api/dict/query', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ word: word.value, urlRule: rule.urlRule, showRule: rule.showRule }),
      });
      const j = (await res.json()) as { text?: string; error?: string; message?: string };
      if (j.error) err = j.message ? `${j.error}：${j.message}` : j.error;
      else text2 = String(j.text ?? '');
    } catch (e) {
      err = String(e instanceof Error ? e.message : e);
    }
    cur.text = text2;
    cur.err = err || (text2 ? '' : '（没有任何内容）');
    cur.ms = Date.now() - t0;
    cur.state = 'done';
  }

  /**
   * 查**一个**字典（tab 模式）。
   * ⚠️ 已查过的（`done`）直接复用缓存、**不重复发请求**；要重查传 `force: true`。
   */
  async function lookupOne(name: string, force = false): Promise<void> {
    const cur = results.value.find((x) => x.name === name);
    if (!cur) return;
    if (!force && cur.state !== 'idle') return;
    const rule = enabledRules.value.find((r) => r.name === name);
    if (!rule) { cur.state = 'done'; cur.err = '该字典已被停用，请重新打开查词窗'; return; }
    await runOne(cur, rule);
  }

  /** 点 tab：选中它 + 没查过就查（已查过只是切过去看结果） */
  function openTab(name: string): void {
    if (!results.value.some((x) => x.name === name)) return;
    activeName.value = name;
    void lookupOne(name);
  }

  /**
   * 查词：**一次问所有启用的字典**（并发）。
   * 用途是「工具 → 字典」的**试查**（一次性对比各字典的输出）；
   * 阅读浮层的字典窗走 {@link prepareLookup} + {@link openTab}（点一个查一个）。
   */
  async function lookup(w: string): Promise<void> {
    prepareLookup(w);
    const targets = enabledRules.value;
    await Promise.all(results.value.map((cur) => {
      const rule = targets.find((r) => r.name === cur.name);
      return rule ? runOne(cur, rule) : Promise.resolve();
    }));
  }

  return {
    rules, rulesSorted, enabledRules, word, querying, results, lookupOpen, activeName,
    save, upsertRule, removeRule, toggleRule, moveRule, importRules, exportRules, restoreBuiltin,
    prepareLookup, lookupOne, openTab, lookup,
  };
});
