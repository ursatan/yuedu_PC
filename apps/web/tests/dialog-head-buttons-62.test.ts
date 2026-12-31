/**
 * R62（用户点名 2026-12-22）**浮层头部控件同高 / 关闭按钮圆角** 的回归锁。
 *
 * 用户原话（要点）：
 *  · 「书籍阅读页→更多→高亮规则→『导入 导出 ＋ 新建 ✕』按钮高度不一致」；
 *  · 「书籍阅读页→更多→按钮显示设置→『✕』按钮无圆角」。
 *
 * 根因两条：
 *  ① 头部一开始是 `.btn.mini`（R58 起 = 22px 档），而同一行的关闭是 `.dlg-x`（32px 档）⇒ 一行里两档高度；
 *  ② `rd-toolset-x` 从来没写过盒子（`background:none; border:0`），R60 只补了配色 ⇒ 无圆角、尺寸随内容。
 *
 * 四条锁（静态可复算，不依赖浏览器）：
 *  ① 高亮规则管理对话框头部三枚动作按钮走按钮档 3（`.btn` / `.btn.primary`），不再 `.btn.mini`；
 *  ② 书内备注对话框头部「＋ 新建」同理（**同构缺陷**：`strong + 书名 + ＋新建 + ✕`）；
 *  ③ `rd-toolset-x` 复用全站唯一关闭控件 `.dlg-x`，且 scoped 里不再有把盒子写没的规则；
 *  ④ 通用守卫：任何 `*-head` 块里若 `.dlg-x` 与 `.btn.mini` 并存，必须在「已知例外」白名单里。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const read = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8');

const HR = read('components/HighlightRulesDialog.vue');
const MEMOS = read('components/BookMemosDialog.vue');
const READER = read('components/ReaderOverlay.vue');

/** 取模板里某个 `<div class="…">` 的整块（头部行没有嵌套 div ⇒ 到第一个 `</div>` 为止） */
function headBlock(src: string, cls: string): string {
  const at = src.indexOf(`class="${cls}"`);
  assert.ok(at >= 0, `找不到 ${cls}`);
  const end = src.indexOf('</div>', at);
  assert.ok(end > at, `${cls} 没有闭合`);
  return src.slice(at, end);
}

test('① 高亮规则对话框头部：三枚动作按钮是按钮档 3，不再 mini', () => {
  const head = headBlock(HR, 'hr-mgr-head');
  assert.doesNotMatch(head, /class="btn mini/, '头部不许再用 22px 档（与同行 ✕ 的 32px 不一致）');
  assert.match(head, /class="btn" data-hr-mgr-import/, '导入走 32px 档');
  assert.match(head, /class="btn" data-hr-mgr-export/, '导出走 32px 档');
  assert.match(head, /class="btn primary" data-hr-mgr-new/, '＋ 新建走 32px 档');
  assert.match(head, /class="dlg-x"/, '关闭仍是全站唯一控件 .dlg-x（32px）');
});

test('② 书内备注对话框头部：「＋ 新建」同为按钮档 3（同构缺陷）', () => {
  const head = headBlock(MEMOS, 'bm-head');
  assert.doesNotMatch(head, /class="btn mini/, '头部不许 22px 档');
  assert.match(head, /class="btn primary" data-bm-new/, '＋ 新建走 32px 档');
  assert.match(head, /class="dlg-x"/, '关闭仍是 .dlg-x');
});

test('③ 按钮显示设置：✕ 复用 .dlg-x（圆角/尺寸都从它来）', () => {
  assert.match(READER, /<button class="dlg-x rd-toolset-x" title="关闭"/, '✕ 必须同时带 .dlg-x');
  // 反例守卫：别再写一条把盒子擦掉的规则（无圆角的根因）
  assert.doesNotMatch(READER, /\.rd-toolset-x \{[^}]*background: none/, '不许再出现「裸文字关闭」样式');
  assert.doesNotMatch(READER, /\.rd-toolset-x:[a-z]* \{[^}]/, '配色/尺寸都交给 .dlg-x，不再单列覆盖');
});

test('④ 通用守卫：头部里 `.dlg-x` 与 `.btn.mini` 不许并存（白名单除外）', () => {
  /**
   * 已知例外（唯一一个，且理由写在源码里）：
   * `VDetailOverlay.vue` 的 `vd-head` —— R50 已用 scoped `.vd-head .btn.mini { height: 32px … }`
   * 把两枚按钮显式提到 32px（与 `.dlg-x` 同高），改 class 会连带改宽度与字号，视觉上没有必要。
   */
  const ALLOW = new Set(['VDetailOverlay.vue:vd-head']);

  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : e.name.endsWith('.vue') ? [p] : [];
    });

  const bad: string[] = [];
  for (const file of walk(SRC)) {
    const text = fs.readFileSync(file, 'utf8');
    const base = path.basename(file);
    const re = /<div class="([a-z0-9-]*head[a-z0-9-]*)"[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const close = text.indexOf('</div>', m.index);
      if (close < 0) continue;
      // 头部行不含嵌套 div ⇒ 第一个 `</div>` 就是它的闭合；按整块判，避免把 body/footer 的按钮算进来
      const block = text.slice(m.index, close);
      if (!/class="dlg-x"/.test(block)) continue;
      if (!/class="btn mini/.test(block)) continue;
      const key = `${base}:${m[1]}`;
      if (!ALLOW.has(key)) bad.push(key);
    }
  }
  assert.deepEqual(bad, [], `这些头部「✕(32px) 与 .btn.mini(22px) 并存」，必须统一到档 3：${bad.join(', ')}`);
});
