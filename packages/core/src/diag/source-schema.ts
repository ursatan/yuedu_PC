/**
 * `#1018` **源字段 Schema（书源 / 订阅源 / CMS 源）——「字段归属」的唯一判据**。
 *
 * ## 为什么需要
 * Legado 导入书源用 Gson 反序列化到实体类：**放错规则组的键、拼错的键，一律被静默丢弃**
 * （不报错、App 编辑界面也看不到）。外部知识库把它列为三条铁律之一（`tocUrl` 属
 * `ruleBookInfo` 而不是 `ruleToc`，写错 ⇒ 目录页 URL 退回详情页、双页站目录永远 0 条）。
 * 本仓语料同理：`sourceUrl` vs `bookSourceUrl`、`ruleArticles` 挂顶层、`type=2` 才输出直链。
 *
 * ## 判据来源
 *  · 顶层键白名单 = `data/yuedu.db` 全量源（1049 条）实测键的并集 ∪ Legado 3.25 文档键；
 *    **不在表里 = 新键**（`L100`，warn：导出给 Legado 会被丢，本仓仍能读）。
 *  · 规则组子键表 = `references-extra/booksource-schema.md` + 本仓 `source-stub.ts` 的实体名。
 *  · **跨组重名**才升级为 error（`L101`）：那是最贵的一类错（写了、能用、但不生效）。
 *
 * ⚠️ 这里只判「结构/归属」，不判规则写法（选择器、JS、分页语义在 `rule-lint.ts`）。
 * 两个模块共用 `LintFinding`，`lintSource` 统一汇总（同一入口，工坊与 CLI 不各写一套）。
 */

import type { LintFinding, SourceKind } from './lint-types';

/** 顶层合法键（并集；按「用途」分组只是为了可读性，校验时不分源类型） */
const TOP_KEYS: Readonly<Record<string, readonly string[]>> = {
  identity: [
    'bookSourceName', 'bookSourceUrl', 'bookSourceType', 'bookSourceGroup', 'bookSourceComment',
    'sourceName', 'sourceUrl', 'sourceIcon', 'sourceComment', 'sourceGroup', 'name', 'group',
    'type', 'serialNumber', 'customOrder', 'lastUpdateTime', 'respondTime', 'weight', 'ruleVersion',
  ],
  switch: [
    'enabled', 'enabledExplore', 'enabledCookieJar', 'enabledReview', 'enabledSearch',
    'enableJs', 'enableReadRecord', 'cacheFirst', 'showWebLog', 'preload', 'searchable',
    'quickSearch', 'filterable', 'hide', 'loadWithBaseUrl', 'shouldOverrideUrlLoading',
  ],
  net: ['header', 'httpUserAgent', 'concurrentRate', 'proxy', 'loginUrl', 'loginUi', 'loginCheckJs', 'jsLib'],
  request: ['searchUrl', 'exploreUrl', 'sortUrl', 'singleUrl', 'apiUrl', 'bookUrlPattern'],
  rule: [
    'ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleReview',
    'ruleArticles', 'ruleNextPage', 'ruleTitle', 'ruleLink', 'ruleImage', 'ruleDescription',
    'rulePubDate', 'variableComment', 'checkKeyWord', 'contentBlacklist', 'contentWhitelist',
  ],
  render: [
    'injectJs', 'preloadJs', 'startHtml', 'startJs', 'startStyle', 'articleStyle',
    'exploreScreen', 'eventListener', 'customButton', 'ext', 'coverDecodeJs',
    'api', 'key', 'cms', 'warehouse', 'playerType', 'jar', 'style',
  ],
};

const TOP_ALLOWED: ReadonlySet<string> = new Set(Object.values(TOP_KEYS).flat());

/** `B-4` 一条 L100 最多列几个键名（其余折成「等 N 个」） */
const L100_MAX_NAMES = 5;

/** 规则组 → 合法子键（Legado 3.25 实体字段，逐文件核对：SearchRule/BookInfoRule/TocRule/ContentRule） */
const GROUP_KEYS: Readonly<Record<string, readonly string[]>> = {
  ruleSearch: ['bookList', 'name', 'author', 'kind', 'wordCount', 'lastChapter', 'updateTime', 'intro', 'coverUrl', 'bookUrl', 'checkKeyWord'],
  ruleExplore: ['bookList', 'name', 'author', 'kind', 'wordCount', 'lastChapter', 'updateTime', 'intro', 'coverUrl', 'bookUrl', 'checkKeyWord'],
  /** 🚨 `tocUrl` 在这里，不在 `ruleToc` */
  ruleBookInfo: ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'updateTime', 'intro', 'coverUrl', 'tocUrl', 'canReName', 'downloadUrls', 'init', 'bookInfoInit'],
  ruleToc: ['chapterList', 'chapterName', 'chapterUrl', 'nextTocUrl', 'updateTime', 'preUpdateJs', 'formatJs', 'isVolume', 'isVip', 'isPay'],
  ruleContent: [
    'content', 'subContent', 'title', 'chapterName', 'nextContentUrl', 'webJs', 'sourceRegex', 'replaceRegex',
    'imageStyle', 'imageDecode', 'payAction', 'callBackJs', 'contentBatch', 'maxBatchSize',
  ],
  /**
   * 段评（上游 30 个字段；`#539` 已做字段对齐，见 `engine-legado/src/model/book-source.ts:108-140`）。
   * 语料里 `enabled`/`avatarRule` 等确实在用 ⇒ 不列全会误报成「未知子键」。
   */
  ruleReview: [
    'enabled', 'reviewUrl', 'avatarRule', 'contentRule', 'postTimeRule', 'reviewQuoteUrl',
    'voteUpUrl', 'voteDownUrl', 'postReviewUrl', 'postQuoteUrl', 'deleteUrl',
    'reviewSummaryUrl', 'summaryListRule', 'summaryParagraphIndexRule', 'summaryParagraphDataRule', 'summaryCountRule',
    'reviewDetailUrl', 'reviewDetailNextPageUrl', 'detailListRule', 'detailIdRule', 'detailAvatarRule',
    'detailNameRule', 'detailBadgeRule', 'detailContentRule',
    'replyListRule', 'replyIdRule', 'replyAvatarRule', 'replyNameRule', 'replyBadgeRule', 'replyContentRule',
  ],
};

/** 只允许出现在**某一个**规则组里的键（跨组写错 = 静默丢弃） */
const EXCLUSIVE_GROUP_KEYS: ReadonlySet<string> = new Set(['tocUrl', 'chapterList', 'bookList', 'content', 'nextTocUrl', 'nextContentUrl']);

const GROUP_OF_KEY: Readonly<Record<string, string>> = (() => {
  const m: Record<string, string> = {};
  for (const [g, keys] of Object.entries(GROUP_KEYS)) for (const k of keys) if (!m[k]) m[k] = g;
  return m;
})();

/** 需要是「JSON 字符串」的字段（写成对象 ⇒ 真机取不到/被丢） */
const JSON_STRING_FIELDS = new Set(['header']);
/** 建议是 JSON 字符串（Lite/双版可能给数组；只提示不拦） */
const JSONISH_STRING_FIELDS = new Set(['loginUi', 'ruleVersion']);
/** 需要是字符串（写成对象 ⇒ 规则求值直接抛） */
const STRING_FIELDS = new Set(['jsLib', 'loginUrl', 'loginCheckJs', 'searchUrl', 'exploreUrl', 'sortUrl', 'sourceUrl', 'bookSourceUrl', 'startHtml', 'startJs', 'startStyle', 'injectJs', 'preloadJs']);

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 结构/归属校验。
 * 规则编号沿用 `LintFinding`：`L100` 未知顶层键 / `L101` 放错规则组 / `L102` 必填缺失 /
 * `L103` 类型不符。
 */
export function validateSourceShape(raw: Record<string, unknown>, kind: SourceKind): LintFinding[] {
  const out: LintFinding[] = [];

  // —— L100 未知顶层键（warn：本仓仍能读，导出给 Legado 会被静默丢弃）——
  /**
   * `B-4` **一条** warning 列出全部未知键（≤5 个 + 「等 N 个」），不再一键一条：
   * 源包从别处抄来的杂项键常常一次十几个，逐键一条会把体检面板刷满，
   * 用户反而看不到真正要修的那几条。**只提示、不阻断**（severity=warn，导入路径不读 lint 结果）。
   *
   * 已知键表仍然只有上面 `TOP_KEYS` 这一份（schema 为唯一来源，不在这里手写第二份）。
   */
  const unknownTop = Object.keys(raw).filter((k) => !TOP_ALLOWED.has(k));
  if (unknownTop.length) {
    const shown = unknownTop.slice(0, L100_MAX_NAMES).join('、');
    const label = unknownTop.length > L100_MAX_NAMES ? `${shown} 等 ${unknownTop.length} 个` : shown;
    out.push({
      ruleId: 'L100',
      severity: 'warn',
      field: unknownTop[0]!,
      message: `未知顶层字段：${label}（Legado 导入会静默丢弃；若是本仓扩展位请确认拼写）`,
    });
  }

  // —— L101 放错规则组的键（error：能导入、永远不生效，最难查）——
  for (const [group, keys] of Object.entries(GROUP_KEYS)) {
    const g = raw[group];
    if (g === undefined) continue;
    /**
     * `ruleContent` 在 **RSS/订阅源与 CMS 源里本来就是字符串**（正文规则直接挂字段），
     * 只有书源才是 `ContentRule` 对象。不加这个例外会给 99 个 RSS 源全量误报。
     */
    if (typeof g === 'string' && group === 'ruleContent' && kind !== 'legado') continue;
    /**
     * 上游每个规则类都有 `JsonDeserializer`：`isJsonPrimitive` 时按**字符串**再解析一次
     * （旧版简写）⇒ 字符串**不是非法类型**，但纯选择器简写会解析成 null（规则静默消失）。
     * 因此降为 info，提示改对象。
     */
    if (typeof g === 'string') {
      out.push({
        ruleId: 'L103',
        severity: 'info',
        field: group,
        message: `\`${group}\` 是字符串（旧版简写）：上游按 JSON 字符串再解析，纯选择器会变 null ⇒ 建议改成对象`,
        snippet: g.slice(0, 60),
      });
      continue;
    }
    if (!isObj(g)) {
      out.push({
        ruleId: 'L103',
        severity: 'error',
        field: group,
        message: `\`${group}\` 必须是对象（键值对规则），当前是 ${Array.isArray(g) ? 'array' : typeof g}`,
      });
      continue;
    }
    for (const k of Object.keys(g)) {
      if (keys.includes(k)) continue;
      const owner = GROUP_OF_KEY[k];
      if (owner && EXCLUSIVE_GROUP_KEYS.has(k)) {
        out.push({
          ruleId: 'L101',
          severity: 'error',
          field: `${group}.${k}`,
          message: `\`${k}\` 属于 \`${owner}\`，写进 \`${group}\` 会被静默丢弃（不报错、界面也看不到）`,
        });
        continue;
      }
      out.push({
        ruleId: 'L101',
        severity: 'warn',
        field: `${group}.${k}`,
        message: `\`${group}\` 不认识子键 \`${k}\`（会被静默丢弃；或拼写有误）`,
      });
    }
  }

  // —— L102 必填 ——
  const str = (k: string): string => String(raw[k] ?? '').trim();
  if (kind === 'rss') {
    if (!str('sourceUrl')) out.push({ ruleId: 'L102', severity: 'info', field: 'sourceUrl', message: 'RSS 源缺 `sourceUrl`（相对链接没有拼接基准）' });
    if (!str('sourceName') && !str('name')) out.push({ ruleId: 'L102', severity: 'info', field: 'sourceName', message: 'RSS 源缺 `sourceName`/`name`' });
  } else if (kind === 'legado') {
    if (!str('bookSourceUrl')) out.push({ ruleId: 'L102', severity: 'info', field: 'bookSourceUrl', message: '书源缺 `bookSourceUrl`' });
    if (!str('bookSourceName')) out.push({ ruleId: 'L102', severity: 'info', field: 'bookSourceName', message: '书源缺 `bookSourceName`' });
  } else if (!str('apiUrl')) {
    out.push({ ruleId: 'L102', severity: 'info', field: 'apiUrl', message: 'CMS/影视源缺 `apiUrl`' });
  }

  // —— L103 类型不符（最常见的两类：header 写成对象、规则组写成字符串）——
  for (const k of JSON_STRING_FIELDS) {
    const v = raw[k];
    if (v === undefined) continue;
    if (typeof v === 'string') continue;
    out.push({
      ruleId: 'L103',
      severity: 'error',
      field: k,
      message: `\`${k}\` 必须是 **JSON 对象字符串**（当前是 ${Array.isArray(v) ? 'array' : typeof v}）⇒ 整段会被丢弃/解析失败`,
      ...(isObj(v) ? { snippet: JSON.stringify(v).slice(0, 90) } : {}),
    });
  }
  for (const k of JSONISH_STRING_FIELDS) {
    const v = raw[k];
    if (v === undefined || typeof v === 'string') continue;
    out.push({ ruleId: 'L103', severity: 'warn', field: k, message: `\`${k}\` 建议用 JSON 字符串（当前是 ${Array.isArray(v) ? 'array' : typeof v}）` });
  }
  for (const k of STRING_FIELDS) {
    const v = raw[k];
    if (v === undefined || typeof v === 'string') continue;
    out.push({ ruleId: 'L103', severity: 'warn', field: k, message: `\`${k}\` 应是字符串（当前是 ${typeof v}）` });
  }
  const t = raw['type'] !== undefined ? raw['type'] : raw['bookSourceType'];
  if (t !== undefined && typeof t !== 'number' && !/^\d+$/.test(String(t).trim())) {
    out.push({ ruleId: 'L103', severity: 'warn', field: raw['type'] !== undefined ? 'type' : 'bookSourceType', message: '源类型应是数字（0/1/2/3）' });
  }
  return out;
}
