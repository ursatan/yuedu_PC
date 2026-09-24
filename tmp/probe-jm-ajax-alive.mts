/**
 * 验证「本沙箱里 L1 的 `java.ajax`（execFileSync curl）是否可用」。
 *
 * 为什么必须单独验：禁漫天堂的线路获取全靠 `java.ajax('https://jmcomicui.net')`，
 * 而**本沙箱禁止同步 spawn**（`spawnSync curl EBUSY`，见交接文档 §7）。
 * 若不先验这一层，就会把「沙箱里 curl 起不来 → 回落备用线路 → 搜索 404」
 * 误判成「站点失效」（探针伪影，历史上吃过好几次亏）。
 */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const variables = createVariableStore();
const jsEval = createJsEvaluator({ variables });
const env = { baseUrl: 'https://jmcomicui.net', variables, jsEval, jsEvalSync: jsEval } as never;

const r = new AnalyzeRule(env);
try {
  const out = await r.runJs(`java.ajax('https://jmcomicui.net')`, {});
  console.log('java.ajax 返回：', JSON.stringify(String(out ?? '').slice(0, 120)), '长度', String(out ?? '').length);
} catch (e) {
  console.log('java.ajax 抛错：', String((e as Error).message).slice(0, 200));
}
