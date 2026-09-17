/**
 * 绿柠小说 OOM 定位（第二段）：复刻引擎的「目录逐章循环」，看 heap 在哪一步起飞。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AnalyzeRule,
  createVariableStore,
  createJsEvaluator,
  createHybridJsEvaluator,
  createWorkerSandboxPool,
  jsonGetList,
  type AnalyzeEnv,
} from '../packages/core/src/index';

const DIR = join(process.cwd(), 'apps', 'desktop', 'book-482');
const memo = (tag: string) => console.log(`[${tag}] heapUsed=${(process.memoryUsage().heapUsed / 1048576).toFixed(0)}MB`);

const raw = JSON.parse(readFileSync(join(DIR, 'https___android.goreadnovels.com.json'), 'utf-8')) as Record<string, unknown>;
const ruleToc = (raw['ruleToc'] ?? {}) as Record<string, string>;
console.log('ruleToc 全部键:', JSON.stringify(Object.keys(ruleToc)));
for (const [k, v] of Object.entries(ruleToc)) console.log(`   ${k} = ${JSON.stringify(String(v)).slice(0, 140)}`);

const tocResp = await fetch('https://android.goreadnovels.com/Bookajax/downloadchapterlist.do?bid=449', {
  headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) Chrome/126 Mobile' },
});
const tocObj = JSON.parse(await tocResp.text()) as unknown;
const PAGE = 'https://android.goreadnovels.com/Bookajax/downloadchapterlist.do?bid=449';

const vars = createVariableStore();
const pool = createWorkerSandboxPool({ size: 1 });
const jsSync = createJsEvaluator({ variables: vars });
const env: AnalyzeEnv = {
  variables: vars,
  jsEval: jsSync,
  jsEvalSync: jsSync,
};
const envHybrid: AnalyzeEnv = {
  variables: vars,
  jsEval: createHybridJsEvaluator({ variables: vars, pool: pool as never }),
  jsEvalSync: jsSync,
};

for (const [label, e] of [['L1', env], ['hybrid', envHybrid]] as const) {
  memo(`${label} 开始`);
  const ca = new AnalyzeRule(e).setContent(tocObj, PAGE);
  const els = await ca.getElements(ruleToc['chapterList'] ?? '');
  memo(`${label} chapterList → ${els.length}`);
  let n = 0;
  for (const el of els) {
    const ea = new AnalyzeRule(e).setContent(el, PAGE);
    const ct = await ea.getString(ruleToc['chapterName'] ?? '');
    const rawUrl = (await ea.getString(ruleToc['chapterUrl'] ?? '')).trim();
    void ct; void rawUrl;
    n++;
    if (n % 400 === 0) memo(`${label} 第 ${n} 章`);
  }
  memo(`${label} 循环结束 n=${n}`);
}
process.exit(0);
