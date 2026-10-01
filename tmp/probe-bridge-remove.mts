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
console.log('captured ctor =', captured?.constructor?.name, '| typeof select =', typeof captured?.select, '| typeof remove =', typeof captured?.remove);
console.log('has own remove =', !!Object.getOwnPropertyDescriptor(captured, 'remove'), '| own children =', !!Object.getOwnPropertyDescriptor(captured, 'children'));
const sel = captured.select('p.b');
console.log('sel ctor =', sel?.constructor?.name, '| own remove =', !!Object.getOwnPropertyDescriptor(sel, 'remove'), '| typeof sel.remove =', typeof sel?.remove);
console.log('before p count =', captured.select('p').size());
const r = sel.remove();
console.log('remove() 返回 =', r === sel ? 'self' : String(r));
console.log('after  p count =', captured.select('p').size());
