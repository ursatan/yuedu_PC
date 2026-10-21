/**
 * `#406` 复现脚本（🎨快看漫画 ruleToc：`java.setContent(cache.get('kkmh')); if($.data…)`）。
 *
 * 结论（实证）：`java.setContent(x)` **之后脚本里的 `$` 仍是旧内容** ——
 *   diag 输出：`T=object | K=0..28 | dataType=function | data=undefined`
 *   （`$` = 旧 HTML 的 jsoup DOM：数值下标 + `.data()` 方法 ⇒ `$.data` 是函数、`[0]` 为 undefined
 *    ⇒ 源里 `$.data.length` 真值但 `$.data[0].comiclist` 抛错/走 else ⇒ 目录 0 章 + toast「未获取到目录」）。
 *
 * 机制：l1Eval 用 `Object.assign(globalThis, full)` 把 bindings **拷成全局值**
 *   （`packages/core/src/selector/js.ts:1828`）；`ruleApi().setContent` 只改实例内容。
 *   试过「写 globalThis.$」——**被 full 的自有属性遮蔽**，无效（已回滚）。
 *
 * 正确修法（候选，未实施）：让 `$`/`result` 成为**动态 getter**：
 *   ① js.ts 把 `Object.assign(g, full)` 改成**逐属性 defineProperty（保留 getter）**；
 *   ② analyze.ts `bindings()` 把 `$`/`result` 定义成 getter，读「当前实例 content」。
 *   ⚠️ 这是**求值内核**的语义改动（影响全部 L1 脚本）⇒ 必须全量回归
 *   （core + legado + rss + facade + worker 对偶）；worker 路径（`worker-pool.ts`）另有装绑代码，需同步。
 *
 * 运行：npx tsx tmp/repro-406.mts
 */
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';
import { resolveUrl } from '../packages/core/src/net';
import type { AnalyzeEnv } from '../packages/core/src/selector/types';

const variables = createVariableStore();
const jsEval = createJsEvaluator({ variables }) as unknown as AnalyzeEnv['jsEval'];
const env = {
  baseUrl: 'https://x/',
  variables,
  jsEval,
  jsEvalSync: jsEval as unknown as AnalyzeEnv['jsEvalSync'],
  toAbsolute: (u: string) => resolveUrl('https://x/', u),
} as unknown as AnalyzeEnv;

const ar = new AnalyzeRule(env).setContent('<html><body>旧页面</body></html>');
const diag = await ar.getString(
  `<js>java.setContent(JSON.stringify({data:[{comiclist:[1,2,3]}]}));` +
    `"T="+typeof $+"|dataType="+typeof $.data+"|data="+JSON.stringify($.data)</js>`,
);
console.log('[diag]', diag, '   ← 期望 data=[{...}]，实际仍是旧 DOM ⇒ 未重绑');
