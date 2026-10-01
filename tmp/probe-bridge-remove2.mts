import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/store';
const HTML = '<html><body><div id="box"><p class="a">甲</p><p class="b">乙</p><i class="c">丙</i></div></body></html>';
let captured: any;
const env: any = {
  baseUrl: 'https://api.test/', variables: createVariableStore(),
  jsEval: async (_c: string, b: any) => { captured = b['result']; return 'ok'; },
  jsEvalSync: () => 'ok', toAbsolute: (u: string) => u,
};
await new AnalyzeRule(env).setContent(HTML, 'https://api.test/').getString('@js:result', false);
const sel = captured.select('p.b');
console.log('sel.parent =', sel.parentNode?.tagName, '| ownerDoc =', sel.ownerDocument?.contentType ?? 'n/a');
console.log('select 再查同一节点？', captured.select('p.b') === sel, '| count', captured.select('p').size());
sel.remove();
console.log('remove 后 parent =', sel.parentNode?.tagName ?? 'null', '| count', captured.select('p').size());
// 直接拿原生删除对比
const doc2: any = (captured as any);
console.log('wrapper 内部 els 数量 =', (captured as any).length ?? 'n/a');
