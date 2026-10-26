/**
 * 取证：书旗听书 ruleToc 里那次内层 java.ajax（GetUrl + chapterlist）到底返回什么。
 * 目的：确认「目录 0」是 data: URL 短路缺失、还是接口回包结构变了。
 */
import fs from 'node:fs';
import { createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const j = JSON.parse(fs.readFileSync('data/imported-sources.json', 'utf8'));
const shards = j?.chunked ? Array.from({ length: j.chunked.count }, (_, i) => `data/imported-sources-${i + 1}.json`) : ['data/imported-sources.json'];
let lib = '';
for (const p of shards) {
  if (!fs.existsSync(p)) continue;
  for (const it of JSON.parse(fs.readFileSync(p, 'utf8')).sources ?? []) {
    if (it.id === 'https___ocean.shuqireader.com') lib = (typeof it.raw === 'string' ? JSON.parse(it.raw) : it.raw).jsLib ?? '';
  }
}

const variables = createVariableStore();
const evalJs = createJsEvaluator({ lib, variables });
const code = `
var u = GetUrl('/webapi/bcspub/openapi/book/chapterlist', 'bookId=8854670', 'https://ocean.shuqireader.com');
var r = java.ajax(u);
String(r).slice(0, 300)`;
try {
  const v = await evalJs(code, { baseUrl: 'https://ocean.shuqireader.com/', page: 1, key: '' });
  console.log('返回:', String(v).slice(0, 400));
} catch (e) {
  console.log('抛错:', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
}
