/**
 * `#252` **正则折算 + 灾难性删除护栏**的回归锁（用户真实规则实测：第 9 章 1089 字曾只剩 120 字）。
 *
 * 每组都配**防空转断言**：
 * · 「不再吞字」必须同时证明「该规则**本来会**吞字」（ASCII `\w` 语义下确实匹配得到）；
 * · 「护栏拦住」必须同时证明「小删除**不**被拦」（否则就是一刀切禁用，等于净化全废）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { compileAndroidRegex } from '../src/utils/regex-android';
import { applyReplaceRules } from '../src/utils/replace-rules';
import { emptyGlobalReaderPrefs, type ReadStyle, type ReplaceRule } from '@yuedu/core/contract';

const ZH = '秦江觉得不可思议，又瞧了瞧舞台上跳舞的姑娘，也没看出来是个国色天香。';

function compile(p: string, isRegex = true) {
  const r = compileAndroidRegex(p, isRegex);
  assert.ok(r.re, `应当能编译：${p} —— ${r.notes.join('；')}`);
  return r;
}

test('① \\w 按 Unicode 解释（Android/ICU 语义）：中文算词字符', () => {
  // 用户库里的真实写法：行尾垃圾清理。ASCII \\w 下中文「不是词字符」⇒ 整段被当垃圾吃掉。
  const p = '(?<=\\n)[^\\w「」…●]+$';
  const text = '第一行。\n' + ZH;
  const uni = compile(p);
  const ascii = new RegExp(p, 'g');
  // ★ 防空转：先证明「ASCII 语义下这条确实会吞字」—— 否则「Unicode 版不吞字」毫无意义
  assert.ok(ascii.test(text), '防空转：ASCII \\w 下该规则必须能匹配（这正是 bug 现场）');
  // 剩下只有第一行（lookbehind 不消费 \\n ⇒ 换行本身保留）—— 用户实测第 9 章 1089 字只剩 120 字就是这个
  assert.equal(text.replace(ascii, ''), '第一行。\n', 'ASCII 语义下整段中文被吃掉');
  // 正确行为：Unicode \\w 下中文是词字符 ⇒ 只吃真正的标点尾巴
  assert.ok(!uni.re!.test(text), 'Unicode \\w 下不该把中文当垃圾');
});

test('② Java 内联标志 (?i)/(?m)/(?s) 转成 JS flags', () => {
  const ci = compile('(?i)abc');
  assert.ok(ci.re!.test('ABC'), '(?i) ⇒ 忽略大小写');

  const ml = compile('(?m)^x');
  assert.ok(ml.re!.test('a\nx'), '(?m) ⇒ ^ 匹配行首');

  const dot = compile('(?s)a.b');
  assert.ok(dot.re!.test('a\nb'), '(?s) ⇒ . 匹配换行');

  // ★ 防空转：不带标志时 ^ 只匹配串首（证明上面那条的 m 真的加上了，不是碰巧通过）
  const noMl = compile('^x');
  assert.ok(!noMl.re!.test('a\nx'), '防空转：没有 (?m) 时 ^ 不该匹配第二行行首');
});

test('③ u 模式下的非法身份转义（\\– \\× 这类）不会让整条规则失效', () => {
  const r = compile('(?i)\\–|\\×|\\ꁘ');
  assert.ok(r.re, 'ICU 里合法、JS u 模式下非法的转义必须被折算掉');
  assert.ok(r.re!.test('–'), '折算后仍能匹配原字符');
  // ★ 防空转：SyntaxCharacter 的转义（\\[ ）必须保留，不能顺手去掉反斜杠
  const br = compile('\\[\\d+\\]');
  assert.ok(br.re!.test('[123]'), '\\[ 必须仍是字面方括号');
});

test('④ 中间出现的内联标志：去掉并留痕（不静默）', () => {
  const r = compileAndroidRegex('a|(?m)^b');
  assert.ok(r.re, '不能因为中间的标志就整条编译失败');
  assert.ok(r.notes.some((n) => n.includes('中间出现的内联标志')), '必须留痕说明语义差异');
});

test('⑤ 护栏：单条规则吞掉大半正文 ⇒ 本次不采用（保留原文）', () => {
  const rule: ReplaceRule = {
    id: 1, name: '吞字规则', group: null, pattern: '[\\s\\S]+', replacement: '',
    scope: null, scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: null,
    isEnabled: true, isRegex: true, timeoutMillisecond: 3000, order: 1,
  };
  const long = ZH.repeat(20);
  const out = applyReplaceRules(long, [rule], { trimLines: true });
  assert.equal(out.text.length, long.length, '★ 灾难性删除必须被拦下（正文保持原样）');
  assert.equal(out.used.length, 0, '被拦下的规则不算「生效」');
});

test('⑥ 防空转：护栏**不**拦正常的少量删除（否则净化等于全废）', () => {
  const rule: ReplaceRule = {
    id: 2, name: '删广告', group: null, pattern: '本章完', replacement: '',
    scope: null, scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: null,
    isEnabled: true, isRegex: true, timeoutMillisecond: 3000, order: 1,
  };
  const text = ZH + '\n本章完\n' + ZH;
  const out = applyReplaceRules(text, [rule], { trimLines: true });
  assert.ok(out.text.length < text.length, '★ 小删除必须照常生效（护栏不能一刀切）');
  assert.equal(out.used.length, 1);
});

test('⑦ 编译失败的规则：不改动正文、且不抛异常', () => {
  const rule: ReplaceRule = {
    id: 3, name: '坏正则', group: null, pattern: '([a-', replacement: '',
    scope: null, scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: null,
    isEnabled: true, isRegex: true, timeoutMillisecond: 3000, order: 1,
  };
  const out = applyReplaceRules(ZH, [rule], { trimLines: true });
  assert.equal(out.text, ZH, '坏规则不该动正文');
});

/** 用契约默认值造一条完整规则（避免测试里漏字段导致类型漂移） */
test('⑧ 字面替换（isRegex=false）仍走 split/join，不受折算影响', () => {
  const rule: ReplaceRule = {
    ...(emptyGlobalReaderPrefs() as unknown as object),
    id: 4, name: '字面', group: null, pattern: '国色天香', replacement: '天香国色',
    scope: null, scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: null,
    isEnabled: true, isRegex: false, timeoutMillisecond: 3000, order: 1,
  } as unknown as ReplaceRule;
  const out = applyReplaceRules(ZH + ZH, [rule], {});
  assert.ok(out.text.includes('天香国色'), '字面替换照常工作');
});
