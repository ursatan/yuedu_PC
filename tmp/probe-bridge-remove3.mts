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
sel.remove();
const arr = captured.select('p').toArray();
console.log('after remove, 找到的节点：');
for (const n of arr) console.log('   text=', n.text(), '| parent=', n.parentNode?.tagName ?? 'null', '| same as sel?', n === sel);
