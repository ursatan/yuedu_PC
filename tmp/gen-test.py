/**
 * 规则尾部的 `##替换##` 段（Legado `SourceRule.makeUpMode` :820-831）——**真实语料回归锁**。
 *
 * 背景（用户实测的「10 个源 detail 全挂」）：
 * 语料里有 8 个源共用一条「最新章节/章节名清洗」规则，形态是
 *     `{{...}}\n@js:result.replace(...)...\n##(章)([^\s]+)(\s·)##$1 $2$3`
 * 其中 JS 里的正则含**转义括号**：`[\\(\\{（｛【]`。旧的 splitClean 只按括号配平判断，
 * 把 `\(`/`\{` 当成真括号 → 深度 +2 再也回不来 → `##` 永不切分 → 替换段被当 JS 求值
 * → `RULE_PARSE@parse:Invalid or unexpected token`（detail 整条挂掉）。
 *
 * 本文件用**语料原文**（脚本从 data/sources/book-482 精确取出，避免手抄走样）锁三件事：
 *  ① `splitClean` 必须切出替换段；② 转义/字符类/字符串字面量里的括号不算分组；
 *  ③ 端到端求值不再抛语法错，且替换真的生效。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../index';
import type { AnalyzeEnv } from '../index';
import { splitClean } from '../selector/rule-analyzer';

/** 语料原文（源名 → [字段, 规则串]） */
const CORPUS: Record<string, { field: string; rule: string }> = {
  "📂精武小说": { field: "ruleBookInfo.lastChapter", rule: "{{@@[property$=chapter_name]@content}}･{{@@[property$=update_time]@content##\\s.*}}\n@js:result\n.replace(\"••\",\"\")\n.replace(/^(\\d+).第/,'第')\n.replace(/^(正文|VIP章节|最新章节)?(\\s+|_)|[\\(\\{（｛【].*[求含理更谢乐发推票盟补加字Kk\\/].*/g,'')\n.replace(/^(\\d+)[、．]第.+章/,'第$1章')\n.replace(/^(\\d+)、\\d+、/,'第$1章 ')\n.replace(/^(\\d+)、\\d+/,'第$1章')\n.replace(/^(第.+章)\\s?\\d+/,'$1')\n.replace(/^(\\d+)、/,'第$1章 ')\n.replace(/^(第.+章)\\s?第.+章/,'$1')\n.replace(/第\\s(.+)\\s章/,'第$1章')\n.replace(/.*(chapter|Chapter)\\s?(\\d+)\\s?/,'$1 $2 ')\n.replace(/\\(.+\\)/,'')\n.replace(/\\[|。/,'')\n.replace(/第([零一二两三四五六七八九十百千]+)章/g,java.toNumChapter(result))\n##(章)([^\\s]+)(\\s·)##$1 $2$3" },
  "⚡📂努努书坊": { field: "ruleBookInfo.lastChapter", rule: "{{@@[property$=chapter_name]@content}}\n@js:result\n.replace(\"••\",\"\")\n.replace(/^(\\d+).第/,'第')\n.replace(/^(正文|VIP章节|最新章节)?(\\s+|_)|[\\(\\{（｛【].*[求含理更谢乐发推票盟补加字Kk\\/].*/g,'')\n.replace(/^(\\d+)[、．]第.+章/,'第$1章')\n.replace(/^(\\d+)、\\d+、/,'第$1章 ')\n.replace(/^(\\d+)、\\d+/,'第$1章')\n.replace(/^(第.+章)\\s?\\d+/,'$1')\n.replace(/^(\\d+)、/,'第$1章 ')\n.replace(/^(第.+章)\\s?第.+章/,'$1')\n.replace(/第\\s(.+)\\s章/,'第$1章')\n.replace(/.*(chapter|Chapter)\\s?(\\d+)\\s?/,'$1 $2 ')\n.replace(/\\(.+\\)/,'')\n.replace(/\\[|。/,'')\n.replace(/第([零一二两三四五六七八九十百千]+)章/g,java.toNumChapter(result))\n##(章)([^\\s]+)(\\s·)##$1 $2$3" },
  "⚡📂书荒小说": { field: "ruleToc.chapterName", rule: "text\n@js:result\n.replace(\"••\",\"\")\n.replace(/^(\\d+).第/,'第')\n.replace(/^(正文|VIP章节|最新章节)?(\\s+|_)|[\\(\\{（｛【].*[求含理更谢乐发推票盟补加字Kk\\/].*/g,'')\n.replace(/^(\\d+)[、．]第.+章/,'第$1章')\n.replace(/^(\\d+)、\\d+、/,'第$1章 ')\n.replace(/^(\\d+)、\\d+/,'第$1章')\n.replace(/^(第.+章)\\s?\\d+/,'$1')\n.replace(/^(\\d+)、/,'第$1章 ')\n.replace(/^(第.+章)\\s?第.+章/,'$1')\n.replace(/第\\s(.+)\\s章/,'第$1章')\n.replace(/.*(chapter|Chapter)\\s?(\\d+)\\s?/,'$1 $2 ')\n.replace(/\\(.+\\)/,'')\n.replace(/\\[|。/,'')\n.replace(/第([零一二两三四五六七八九十百千]+)章/g,java.toNumChapter(result))\n##(章)([^\\s]+)(\\s·)##$1 $2$3" },
  "📂顶点小说#6": { field: "ruleBookInfo.lastChapter", rule: "{{$.lastChapter.chapterName##正文卷.|正文.|VIP卷.|默认卷.|卷_|VIP章节.|免费章节.|章节目录.|最新章节.|[\\(（【].*?[求含理更谢乐发推票盟补加字].*?[】）\\)]}}•{{$..decTime}}\n@js:result\n.replace(\"••\",\"\")\n.replace(/^(\\d+).第/,'第')\n.replace(/^(\\d+)[、．]第.+章/,'第$1章')\n.replace(/^(\\d+)、\\d+、/,'第$1章 ')\n.replace(/^(\\d+)、\\d+/,'第$1章')\n.replace(/^(第.+章)\\s?\\d+/,'$1')\n.replace(/^(\\d+)、/,'第$1章 ')\n.replace(/^(第.+章)\\s?第.+章/,'$1')\n.replace(/第\\s(.+)\\s章/,'第$1章')\n.replace(/.*(chapter|Chapter)\\s?(\\d+)\\s?/,'$1 $2 ')\n.replace(/\\(.+\\)/,'')\n.replace(/\\[|。/,'')\n.replace(/第([零一二两三四五六七八九十百千]+)章/g,java.toNumChapter(result))\n##(章)([^\\s]+)(\\s·)##$1 $2$3" },
};

const TAIL_REPLACE_REGEX = '(章)([^\\s]+)(\\s·)';
const TAIL_REPLACEMENT = '$1 $2$3';

test('真实语料：每条清洗规则都必须切出「替换段」（旧实现在 8 源上切不出来 → JS 语法错）', () => {
  assert.ok(Object.keys(CORPUS).length >= 4, '语料样本不足（应含 书荒小说/顶点小说#6/精武小说/努努书坊）');
  for (const [name, { field, rule } of Object.entries(CORPUS)) {
    const c = splitClean(rule);
    assert.equal(c.replaceRegex, TAIL_REPLACE_REGEX, `${name} [${field}] 必须切出替换正则`);
    assert.equal(c.replacement, TAIL_REPLACEMENT, `${name} [${field}] 必须切出替换文本`);
    assert.equal(c.replaceFirst, false, `${name} [${field}] 三段式不是 replaceFirst`);
    assert.ok(!c.rule.includes('##'), `${name} [${field}] 求值部分不得残留 ##（残留就会当 JS 跑→语法错）`);
    assert.ok(c.rule.includes('toNumChapter'), `${name} [${field}] JS 部分应完整保留`);
  }
});
