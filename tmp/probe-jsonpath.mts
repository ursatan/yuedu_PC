/**
 * 定位 `java.setContent(<JSON字符串>)` + `java.getElements('$.data[*].comicList[*]')` 取不到值在哪一层：
 *   ① splitSourceRule 模式判定（是否判成 Json）
 *   ② jsonGetList 本身（对象/字符串两种输入）
 *   ③ 完整 AnalyzeRule（= 引擎里 java.setContent + getElements 的实际路径）
 */
import { splitSourceRule } from '../packages/core/src/selector/rule-analyzer';
import { jsonGetList } from '../packages/core/src/selector/jsonpath';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/index';

const rule = '$.data[*].comicList[*]';
const sample = {
  layout: 'default',
  data: [{ id: '3963', topicInfo: { title: '执子之剑' }, comicList: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }] }],
};
const sampleStr = JSON.stringify(sample);

const segs = splitSourceRule(rule, true);
console.log('① segments =', segs.map((s) => `${s.mode}:${s.rawRule}`).join(' | '));
console.log('   segments(isJson=false) =', splitSourceRule(rule, false).map((s) => `${s.mode}:${s.rawRule}`).join(' | '));

const envStub = { variables: createVariableStore(), jsEval: () => '', jsEvalSync: () => '' };
console.log('② jsonGetList(obj) =', JSON.stringify(jsonGetList(rule, sample, envStub as never)));
console.log('   jsonGetList(str) =', JSON.stringify(jsonGetList(rule, sampleStr, envStub as never)));

const ar = new AnalyzeRule(envStub as never);
ar.setContent(sampleStr);
console.log('③ syncGetElements(字符串内容) =', JSON.stringify(ar.syncGetElements(rule)));
ar.setContent(sample);
console.log('   syncGetElements(对象内容)   =', JSON.stringify(ar.syncGetElements(rule)));

// ── ④ 完整复现 java.setContent + java.getElements（含 ruleApi / CURRENT_RULE 槽 / bridgeDom）──
{
  const { createJsEvaluator } = await import('../packages/core/src/selector/js');
  const variables2 = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  const jsEval = createJsEvaluator({ variables: variables2, javaExtra });
  const env = { variables: variables2, javaExtra, jsEvalSync: jsEval, jsEval } as never;
  const ar = new AnalyzeRule(env as never);
  ar.setContent('<html><body>page</body></html>');
  const out1 = jsEval(
    'java.setContent(JSON.stringify({data:[{comicList:[{id:1},{id:2}]}]})); ' +
      'var els = java.getElements("$.data[*].comicList[*]"); ' +
      'var gs = java.getString("$.data[0].comicList[0].id"); ' +
      'var explicit = java.getElements("$.data[*].comicList[*]", JSON.stringify({data:[{comicList:[{id:9},{id:8}]}]})); ' +
      'var explicitN = Array.isArray(explicit) ? explicit.length : ("ctor=" + String(explicit && explicit.constructor && explicit.constructor.name) + " size=" + (explicit && explicit.size ? explicit.size() : "?")); ' +
      'JSON.stringify({isArr: Array.isArray(els), ctor: String(els && els.constructor && els.constructor.name), ' +
      'keys: String(els && Object.keys(els).slice(0,6).join("/")), len: String(els && els.length), ' +
      'size: String(els && els.size ? els.size() : "no-size"), str: String(els).slice(0,70), gs: String(gs), ' +
      'explicitN: String(explicitN), ' +
      'gsExplicit: String(java.getString("$.data[0].comicList[0].id", JSON.stringify({data:[{comicList:[{id:42}]}]}))), ' +
      'gsPlain: String(java.getString("$.data[0].comicList[0].id")), ' +
      'arity: String(java.getString.length)})',
    { $: '' },
  );
  console.log('④ 直接 jsEval（槽为空 → 回落构造实例）:', String(out1));
  // 再经 AnalyzeRule 的求值入口（withCurrent 设槽）
  const out2 = ar.syncGetString(
    '<js>java.setContent(JSON.stringify({data:[{comicList:[{id:7}]}]})); var e2=java.getElements("$.data[*].comicList[*]"); JSON.stringify({isArr:Array.isArray(e2), len:e2.length, a:e2[0]&&e2[0].id}); </js>',
  );
  console.log('④ 经 syncGetString（withCurrent 设槽）:', out2);
}

// ── ⑤ 决定性对照：脚本里只做 java.setContent，随后在 TS 侧直接求值 ──
{
  const { createJsEvaluator } = await import('../packages/core/src/selector/js');
  const variables3 = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  const jsEval = createJsEvaluator({ variables: variables3, javaExtra });
  const env = { variables: variables3, javaExtra, jsEvalSync: jsEval, jsEval } as never;
  const ar5 = new AnalyzeRule(env as never);
  ar5.setContent('<html><body>page</body></html>');
  jsEval('java.setContent(JSON.stringify({data:[{comicList:[{id:1},{id:2}]}]}))', { $: '' });
  console.log('⑤ setContent 后 TS 侧 syncGetElements =', JSON.stringify(ar5.syncGetElements('$.data[*].comicList[*]')));
  console.log('⑤ setContent 后 TS 侧 syncGetString   =', JSON.stringify(ar5.syncGetString('$.data[0].comicList[0].id')));
  console.log('⑤ setContent 后 TS 侧 isJson 探测     =', JSON.stringify(ar5.syncGetElements('$.data[0].comicList')));
}

// ── ⑥ 最小复现：`{{$.book_info.id}}` 在 JSON 文档上求值（灯读文学 tocUrl 的形态）──
{
  const { createJsEvaluator } = await import('../packages/core/src/selector/js');
  const variables4 = createVariableStore();
  const javaExtra: Record<string, unknown> = {};
  const jsEval = createJsEvaluator({ variables: variables4, javaExtra });
  const ar6 = new AnalyzeRule({ variables: variables4, javaExtra, jsEvalSync: jsEval, jsEval } as never);
  const doc = JSON.stringify({ last_chapter: { id: '115521' }, book_info: { id: '10663', name: '蜀山剑玄录之剑诀' } });
  ar6.setContent(doc);
  console.log('⑥ {{$.book_info.id}}  →', JSON.stringify(ar6.syncGetString('https://x/chapter/index?bid={{$.book_info.id}}')));
  console.log('⑥ 裸 $.book_info.id     →', JSON.stringify(ar6.syncGetString('$.book_info.id')));
  console.log('⑥ 裸 $.last_chapter.id  →', JSON.stringify(ar6.syncGetString('$.last_chapter.id')));
  // 复合规则形态（init 的 `{换行}@js:`）
  console.log('⑥ 两段复合(Json+Js)     →', JSON.stringify(ar6.syncGetString('$.book_info.id\n@js:result + "-x"')));
}
