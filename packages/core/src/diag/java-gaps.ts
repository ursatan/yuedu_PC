/**
 * `#1034` 源医生的「**能力缺口**」汇总：把 L131 的逐源命中按 `java.<方法>` 聚合。
 *
 * ## 为什么需要
 * L131 是**字段级**判据（告诉你哪个源哪一行调了没实现的方法），但源医生要回答的是
 * 「**这一批源整体缺哪些能力、先补哪个**」——246 条命中摊在 184 个源里，逐条看没法排优先级。
 * 汇总视图按「方法 × 源数」排序，正好把「补一个方法能救多少源」直接算出来。
 *
 * ## 为什么放 core 而不是脚本里
 * 判据只有一份：这里调 `missingJavaUsages()`（与 L131 同一实现），
 * CLI（`scripts/source-doctor.mts`）与将来的 UI 都读它，不会再出现「脚本说 200、lint 说 246」。
 *
 * ## 分区的诚实边界
 * 「这条调用是会取不到数据，还是只是按钮没反应」**静态能分到的只有字段位置**：
 *  · `rule*` / `searchUrl` / `exploreUrl` ⇒ `rule`（在取数路径上，恒空会直接长成「源坏了」）；
 *  · `jsLib` / `loginUrl` / `*Js` ⇒ `script`；
 *  · 其余（`loginUi` / `action` / `preUpdateJs` / `callBackJs` …）⇒ `ui`（App 交互，本仓不响应，通常无害）。
 * 这比「一刀切说是错误」诚实：`ui` 分区的命中**不该**当成源写错。
 */

import { missingJavaUsages } from './rule-lint';
import type { SourceJavaGaps } from '../contract/types';

export type JavaGapArea = 'rule' | 'script' | 'ui';

export interface JavaGapSourceRef {
  id: string;
  name: string;
  field: string;
}

export interface JavaGapMethod {
  method: string;
  /** 用到这个方法的**源**数（同一源多处调用只算一次） */
  sources: number;
  /** 出现过的字段（去重，按首次出现顺序） */
  fields: string[];
  /** 前几个例子（最多 5 条），给「去哪看」用 */
  examples: JavaGapSourceRef[];
  /**
   * `#1041` **全部**（源 × 字段）命中，供工坊面板逐条定位。
   * `examples` 只是前 5 个 —— CLI 不需要全量，但界面上「这个方法牵涉哪些源、分别在哪一行」
   * 必须给全，否则用户点到第 6 个源就断了。
   */
  refs: JavaGapSourceRef[];
  /** `#1040` 已评估、**刻意不实现**时的理由（有值 ⇒ 这不是待办，别再排期） */
  declined?: string;
}

export interface JavaGapSummary {
  totalSources: number;
  sourcesWithGaps: number;
  /** 字段×方法 去重后的命中条数（= L131 在这次语料里的条数） */
  findings: number;
  methods: JavaGapMethod[];
  byArea: Record<JavaGapArea, { sources: number; findings: number }>;
}

export interface JavaGapInput {
  id: string;
  name: string;
  raw: Record<string, unknown>;
}

/** 字段 → 出现位置分区（`rule` 取数 / `script` 脚本 / `ui` 交互） */
export function areaOfField(field: string): JavaGapArea {
  const segs = field.split('.');
  const head = segs[0] ?? field;
  const leaf = segs[segs.length - 1] ?? head;
  if (head === 'jsLib' || head === 'loginUrl' || head === 'loginCheckJs') return 'script';
  if (head === 'preloadJs' || head === 'injectJs' || head === 'startJs') return 'script';
  // `ruleToc.preUpdateJs` / `ruleContent.callBackJs`：挂在规则组下，但语义是「App 交互回调」
  if (leaf.endsWith('Js')) return 'ui';
  if (head.startsWith('rule') || head === 'searchUrl' || head === 'exploreUrl') return 'rule';
  return 'ui';
}

/**
 * `#1040` **已评估、刻意不实现**的 `java.*`（方法 → 理由）。
 *
 * 为什么要这张表：`summarizeJavaGaps` 是按「缺多少」排序的待办清单，
 * 但其中一部分**不该被实现** —— 要么是 App 交互（本仓没有那个 UI），
 * 要么是环境指纹（实现等于伪造数据，还会把源引到错误分支）。
 * 没有这张表，每轮汇总都会把它们重新当成 backlog 排一遍。
 *
 * 判定口径（用户 2026-12-12 拍板）：**能给真实语义才实现**；
 * 「给个假值能让源跑下去」不算 —— 那是静默错误。
 */
export const DECLINED_JAVA_METHODS: Readonly<Record<string, string>> = {
  deviceID: '设备指纹：源用它做环境探测（`try{java.deviceID(); 平台="苹果"}`）和签名参数；本仓给不出站点认得的设备号，伪造会把源引到错误分支',
  qread: '环境探测（`checkEnv()` 里判「是不是轻阅读客户端」）；返回值会改变源走哪条分支，实现=伪造宿主标识',
  open: 'App 交互（打开登录/搜索/分类页），本仓无对应 UI',
  reLoginView: 'App 交互（跳回登录界面），本仓登录走内置登录窗',
  openVideoPlayer: 'App 交互（唤起播放器）',
  showPhoto: 'App 交互（看图）',
  showReadingBrowser: 'App 交互（内置浏览器看段评）',
  reUiView: 'App 交互（刷新界面）',
  refreshTocUrl: 'App 交互（目录页刷新回调，`preUpdateJs`）',
  getThemeConfig: 'App 主题配置，与取数无关；规则里只是 `try{}` 探测',
  openBook: 'App 交互（打开书）',
  refreshBookUrl: 'App 交互（书籍地址失效重定向）',
  toString: '规则写法错误：Nashorn 里 `java.toString(x)` 是 `Object.prototype.toString`（不吃参数），实现它会把「规则错」伪装成「引擎缺能力」',
};

/** 取「刻意不实现」的理由（没有就返回空串） */
export function declinedReasonOf(method: string): string {
  return DECLINED_JAVA_METHODS[method] ?? '';
}

/**
 * `#1064` **单个源**的缺口摘要（写进体检记录，随 `SourceHealth.javaGaps` 落盘）。
 *
 * 与 `summarizeJavaGaps` 同一份判据（都调 `missingJavaUsages`），只是口径收窄到「一个源」：
 * 源管理页看的是「这个源有没有静默空值风险」，不是「全库先补哪个方法」。
 * 没缺口返回 `undefined`（而不是 0 条的对象），让前端能直接 `if (h.javaGaps)`。
 */
export function briefJavaGaps(raw: Record<string, unknown>): SourceJavaGaps | undefined {
  const usages = missingJavaUsages(raw);
  if (!usages.length) return undefined;
  const methods: string[] = [];
  const ruleFields: string[] = [];
  for (const u of usages) {
    if (!methods.includes(u.method)) methods.push(u.method);
    // 只有取数路径上的缺口才可能真让源「取不到数据」；其余是 App 交互/脚本辅助（见 areaOfField 注释）
    if (areaOfField(u.field) === 'rule' && !ruleFields.includes(u.field)) ruleFields.push(u.field);
  }
  return { findings: usages.length, methods, ruleFields };
}

/** 能力缺口汇总（纯函数：只按传入的源算，语料由调用方决定） */
export function summarizeJavaGaps(rows: readonly JavaGapInput[]): JavaGapSummary {
  const byMethod = new Map<
    string,
    { sources: Set<string>; fields: string[]; examples: JavaGapSourceRef[]; refs: JavaGapSourceRef[] }
  >();
  const areaSources: Record<JavaGapArea, Set<string>> = { rule: new Set(), script: new Set(), ui: new Set() };
  const areaFindings: Record<JavaGapArea, number> = { rule: 0, script: 0, ui: 0 };
  const withGaps = new Set<string>();
  let findings = 0;

  for (const row of rows) {
    const usages = missingJavaUsages(row.raw);
    if (!usages.length) continue;
    withGaps.add(row.id);
    findings += usages.length;
    for (const u of usages) {
      const area = areaOfField(u.field);
      areaFindings[area] += 1;
      areaSources[area].add(row.id);
      let g = byMethod.get(u.method);
      if (!g) {
        g = { sources: new Set(), fields: [], examples: [], refs: [] };
        byMethod.set(u.method, g);
      }
      g.sources.add(row.id);
      if (!g.fields.includes(u.field)) g.fields.push(u.field);
      if (!g.refs.some((e) => e.id === row.id && e.field === u.field)) {
        g.refs.push({ id: row.id, name: row.name, field: u.field });
      }
      if (g.examples.length < 5 && !g.examples.some((e) => e.id === row.id)) {
        g.examples.push({ id: row.id, name: row.name, field: u.field });
      }
    }
  }

  const methods: JavaGapMethod[] = [...byMethod.entries()]
    .map(([method, g]) => {
      const declined = declinedReasonOf(method);
      return {
        method,
        sources: g.sources.size,
        fields: g.fields,
        examples: g.examples,
        refs: g.refs,
        ...(declined ? { declined } : {}),
      };
    })
    .sort((a, b) => b.sources - a.sources || (a.method < b.method ? -1 : 1));

  return {
    totalSources: rows.length,
    sourcesWithGaps: withGaps.size,
    findings,
    methods,
    byArea: {
      rule: { sources: areaSources.rule.size, findings: areaFindings.rule },
      script: { sources: areaSources.script.size, findings: areaFindings.script },
      ui: { sources: areaSources.ui.size, findings: areaFindings.ui },
    },
  };
}
