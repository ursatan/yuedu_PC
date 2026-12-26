/**
 * `#1031` 写源向导（P2-1）骨架生成的回归锁。
 *
 * 为什么要有：骨架里塞的是**一批容易写错的结构性约定** —— `type=2` 只能出纯 URL、
 * `header` 是 JSON 字符串、`loginUi` 是 JSON 数组字符串、`jsLib` 里不能出现 `java.*`、
 * `loginUrl` 的脚本要能编译。这些点错了，症状都是「源导入成功但不生效 / 黑屏黑得莫名其妙」，
 * 靠人眼看 JSON 是看不出来的 ⇒ 用 lint（同一份判据）+ JS 编译 + 关键结构断言锁住。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintSource } from '../diag/rule-lint';
import { buildSourceSkeleton, normalizeLines, SKELETON_FORMS } from '../diag/source-skeleton';

const SITE = 'https://demo-site.test';

function build(form: 'video-line' | 'video-player' | 'article', extra: Record<string, unknown> = {}) {
  return buildSourceSkeleton({
    form,
    sourceName: '演示源',
    sourceUrl: SITE,
    ua: 'UA/1.0',
    listSelector: '.list .item',
    ...extra,
  });
}

/** `new Function` 编译：只验语法，不执行（执行需要 java 环境） */
function compiles(code: string): boolean {
  try {
    new Function(code);
    return true;
  } catch {
    return false;
  }
}

test('#1031 三种形态的骨架都过 lint，且 0 个 error', () => {
  for (const f of SKELETON_FORMS) {
    const { raw } = build(f.form);
    const findings = lintSource(raw, 'rss');
    const errors = findings.filter((x) => x.severity === 'error');
    assert.equal(errors.length, 0, `${f.form} 有 error：${errors.map((e) => `${e.ruleId}@${e.field}`).join(',')}`);
    // L008（JS 语法错）也不许有 —— 骨架里的脚本必须能编译
    assert.equal(findings.filter((x) => x.ruleId === 'L008').length, 0, `${f.form} 的 JS 语法错`);
  }
});

test('#1031 video-line：type=2 + 正文只出直链 + Referer 跟随线路', () => {
  const { raw, notes } = build('video-line', { lines: ['https://a.test/xx/', 'https://b.test'] });
  assert.equal(raw['type'], 2);
  const content = String(raw['ruleContent']);
  assert.match(content, /^@js:/);
  // 选项串必须是「一个逗号 + 一个 JSON」，且 Referer 来自 LINE_base 而不是写死域名
  assert.match(content, /,\{"headers":\{"Referer":"' \+ ref/);
  assert.match(content, /LINE_base\.call\(this\)/);
  // 不许在正文里拼 HTML（type=2 输出 HTML = 黑屏）
  assert.doesNotMatch(content, /<div|<video/i);
  // 注释覆盖关键字段
  assert.ok(notes.some((n) => n.path === 'ruleContent' && /纯 URL/.test(n.text)) === false);
  assert.ok(notes.some((n) => n.path === 'type' && /2 = 视频直链/.test(n.text)));
});

test('#1031 video-player：type=0 + 播放器四件套（静音起播/解除静音/自动下一集/竖屏盒子）', () => {
  const { raw } = build('video-player');
  assert.equal(raw['type'], 0);
  const lib = String(raw['jsLib']);
  assert.match(lib, /PLAYER_html/);
  assert.match(lib, /__EPISODES__/);
  assert.match(lib, /autoplay muted/);
  assert.match(lib, /unmuteOnce/);
  assert.match(lib, /autoNext/);
  assert.match(lib, /aspect-ratio:9\/16/);
  // 播放器 HTML 里只允许双引号属性（单引号会跟外层 JS 字符串打架）
  assert.doesNotMatch(lib, /id='stage'/);
  assert.match(String(raw['ruleContent']), /^@js:/);
});

test('#1031 article：type=0 + 列表/正文选择器按入参落盘', () => {
  const { raw } = build('article', {
    listSelector: '.post-list > li',
    titleSelector: 'h2@text',
    linkSelector: 'h2 a@href',
    contentSelector: '.post-body',
  });
  assert.equal(raw['type'], 0);
  assert.equal(raw['ruleArticles'], '.post-list > li');
  assert.equal(raw['ruleTitle'], 'h2@text');
  assert.equal(raw['ruleLink'], 'h2 a@href');
  assert.equal(raw['ruleContent'], '.post-body');
  assert.equal(raw['loginUrl'], undefined);
});

test('#1031 loginUi 是 JSON 数组字符串，按钮 action 都在 loginUrl 里有定义', () => {
  const { raw } = build('video-line', { lines: ['https://a.test', 'https://b.test'] });
  const ui = JSON.parse(String(raw['loginUi'])) as Array<{ action?: string; viewName?: string }>;
  assert.ok(Array.isArray(ui) && ui.length >= 4);
  const loginJs = String(raw['loginUrl']);
  for (const row of ui) {
    const m = /^(\w+)\(/.exec(String(row.action ?? ''));
    if (!m) continue;
    assert.match(loginJs, new RegExp(`function ${m[1]}\\(`), `loginUrl 缺 ${m[1]}`);
  }
  // 切换按钮数量 = 线路数（上限 4）
  assert.equal(ui.filter((r) => /^LINE_switch\(/.test(String(r.action ?? ''))).length, 2);
});

test('#1031 jsLib 里不许出现 java.*（登录/请求文必须在 loginUrl）', () => {
  const { raw } = build('video-player', { lines: ['https://a.test'] });
  assert.doesNotMatch(String(raw['jsLib']), /java\./);
  assert.match(String(raw['loginUrl']), /java\.ajaxAll/);
  // 两段脚本都要能编译
  assert.ok(compiles(String(raw['jsLib'])));
  assert.ok(compiles(String(raw['loginUrl'])));
});

test('#1031 线路池归一：去重、去尾斜杠、丢掉非 http(s)', () => {
  assert.deepEqual(normalizeLines(['https://a.test/', ' https://a.test', 'ftp://x.test', '', 'https://b.test/xx/']), [
    'https://a.test',
    'https://b.test/xx',
  ]);
});

test('#1031 线路池为空 ⇒ 用站点主页兜底，并给出警告', () => {
  const { raw, warnings } = buildSourceSkeleton({ form: 'video-line', sourceName: 'x', sourceUrl: `${SITE}/` });
  assert.match(String(raw['loginUrl']), /var LINE_PUBS = \["https:\/\/demo-site\.test"\]/);
  assert.ok(warnings.some((w) => /占位选择器/.test(w)));
});

test('#1031 站点主页不是 http(s) ⇒ 警告（不静默生成坏源）', () => {
  const { warnings } = buildSourceSkeleton({ form: 'article', sourceName: 'x', sourceUrl: 'demo-site.test' });
  assert.ok(warnings.some((w) => /http\(s\)/.test(w)));
});

test('#1031 线路多于 4 条 ⇒ 提示 loginUi 要改动态', () => {
  const lines = ['https://a.test', 'https://b.test', 'https://c.test', 'https://d.test', 'https://e.test'];
  const { notes, raw } = build('video-line', { lines });
  assert.ok(notes.some((n) => n.path === 'loginUi' && /前 4 个/.test(n.text)));
  const ui = JSON.parse(String(raw['loginUi'])) as unknown[];
  assert.equal(ui.length, 3 + 4);
});
