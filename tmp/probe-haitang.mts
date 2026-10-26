/**
 * 海棠搜书 目录规则（`+@js:` 返回 `new Packages.java.util.ArrayList()`）为什么
 * 在「页面有 100 个 `<li class=BCsectionTwo-top-chapter>`」时 `els` 只有 1。
 *
 *   npx tsx tmp/probe-haitang.mts
 *
 * 三层对照，把「正则没命中」与「ArrayList 桥把列表压成 1 个对象」分开：
 *   ① 裸正则复算（纯 node 正则，判断 HTML 里到底有多少条）
 *   ② 同一份 HTML 走 CSS 等价选择器（`li.BCsectionTwo-top-chapter`）
 *   ③ 走源自己的 `@js:` 规则，打印 getElements 的形态与长度
 */
import fs from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createHybridJsEvaluator } from '../packages/core/src/selector/js';
import { createMemoryKeyValueStore } from '../packages/core/src/index';
import { createVariableStore } from '../packages/core/src/index';

const html = fs.readFileSync('tmp/_hk.html', 'utf8');
const BASE = 'https://www.lengkuge.com/book/13837/catalog/4.html';
const src = JSON.parse(fs.readFileSync('tmp/_haitang-src.json', 'utf8')) as {
  ruleToc: { chapterList: string; chapterName: string; chapterUrl: string };
};

// ① 裸正则
{
  const r = /<li[^>]*class=["'][^"']*BCsectionTwo-top-chapter[^"']*["'][^>]*>[\s\S]*?<\/li>/gi;
  const m = html.match(r) ?? [];
  console.log(`① 裸正则命中 = ${m.length}`);
}

const storage = createMemoryKeyValueStore();
const variables = createVariableStore();
const js = createHybridJsEvaluator({ storage, variables } as never);
const env = {
  variables,
  storage,
  jsEval: (code: string, b?: Record<string, unknown>) => js(code, b ?? {}),
  jsEvalSync: () => {
    throw new Error('sync 不可用（本探针只看 async 路径）');
  },
} as never;

const listRule = String(src.ruleToc.chapterList).trim().replace(/^\+/, '');

// ② CSS 等价选择器
{
  const ar = new AnalyzeRule(env);
  ar.setContent(html, BASE);
  const els = await ar.getElements('li.BCsectionTwo-top-chapter');
  console.log(`② CSS 选择器 els = ${Array.isArray(els) ? els.length : typeof els}`);
}

// ③ 源规则
{
  const ar = new AnalyzeRule(env);
  ar.setContent(html, BASE);
  const els = await ar.getElements(listRule);
  console.log(`③ 源 @js: 规则 els = ${Array.isArray(els) ? els.length : typeof els}`);
  const first = Array.isArray(els) ? els[0] : undefined;
  console.log(`   首项 typeof=${typeof first} ctor=${(first as { constructor?: { name?: string } })?.constructor?.name}`);
  console.log(`   首项前 160 = ${String(first ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  const names = await ar.getStringList(listRule);
  console.log(`   getStringList len = ${names.length}`, names.slice(0, 3).map((s) => String(s).slice(0, 30)));
}

// ④ 直接问：裸 JS 里 ArrayList 是什么
{
  const probe = `(function(){var out=typeof Packages!='undefined'?new Packages.java.util.ArrayList():[];out.add?out.add('A'):out.push('A');out.add?out.add('B'):out.push('B');return JSON.stringify({hasPackages:typeof Packages!='undefined',hasAdd:!!out.add,hasPush:!!out.push,len:out.length,size:typeof out.size=='function'?out.size():null,isArr:Array.isArray(out)});})()`;
  const ar = new AnalyzeRule(env);
  ar.setContent(html, BASE);
  const v = await ar.getString(`@js:${probe}`);
  console.log(`④ ArrayList 探针 = ${String(v)}`);
}
