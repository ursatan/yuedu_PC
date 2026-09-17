/** 复现：悦读小说正文规则（org.jsoup + remove + 返回 doc）在 worker 路径下的克隆失败 */
import {
  createHybridJsEvaluator,
  createWorkerSandboxPool,
  createVariableStore,
} from '../packages/core/src/index';

const pool = createWorkerSandboxPool({ size: 1 });
const vars = createVariableStore();
const ev = createHybridJsEvaluator({ variables: vars, pool: pool as never });

const html = '<div class="articleHide">隐藏</div><p>正文一</p><p>正文二</p>';
const code =
  'doc=org.jsoup.Jsoup.parse(result)\n' +
  'doc.select(".articleHide").remove();\n' +
  'doc';

try {
  const out = await Promise.resolve(ev(code, { result: html, $: html }));
  console.log('结果类型 =', typeof out, ' isString =', typeof out === 'string');
  console.log('结果 =', JSON.stringify(String(out).slice(0, 200)));
  console.log('是否仍含 articleHide =', String(out).includes('articleHide'));
} catch (e) {
  console.log('抛错 =', String((e as Error)?.message ?? e).slice(0, 300));
}
process.exit(0);
