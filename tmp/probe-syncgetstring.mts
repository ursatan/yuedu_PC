/**
 * 最后一块拼图：`new AnalyzeRule(env).setContent(<JSON 字符串>).syncGetString('$.data')`
 * 是否能取到值（这是 worker 里 java.getString 经 RPC 回宿主后走的路径）。
 */
import { AnalyzeRule } from '../packages/core/src/index';
import { createVariableStore } from '../packages/core/src/index';

const CONTENT = JSON.stringify({ data: { comic_id: 86351, chapters: [{ n: 1 }, { n: 2 }] }, status: 1 });

const env = {
  baseUrl: 'https://api-cdn.kaimanhua.com/',
  variables: createVariableStore(),
  jsEval: async () => '',
  jsEvalSync: () => '',
  toAbsolute: (u: string) => u,
  sourceData: undefined,
} as never;

const ar = new AnalyzeRule(env).setContent(CONTENT, 'https://api-cdn.kaimanhua.com/');
console.log('syncGetString("$.data")     →', JSON.stringify(ar.syncGetString('$.data')).slice(0, 160));
console.log('syncGetString("$.status")   →', JSON.stringify(ar.syncGetString('$.status')).slice(0, 80));
console.log('syncGetString("$.data.chapters[0].n") →', JSON.stringify(ar.syncGetString('$.data.chapters[0].n')).slice(0, 80));

// 对照：传对象（而非字符串）
const ar2 = new AnalyzeRule(env).setContent(JSON.parse(CONTENT), 'https://api-cdn.kaimanhua.com/');
console.log('（对象内容）syncGetString("$.data") →', JSON.stringify(ar2.syncGetString('$.data')).slice(0, 160));

// 模拟真实链路：<js> 段结果（解密后的 JSON 字符串）作为下一段的内容
const decrypted = JSON.stringify({ chapters: [{ chapter_name: '第1话' }, { chapter_name: '第2话' }] });
const ar3 = new AnalyzeRule(env).setContent(decrypted, '');
console.log('（解密后字符串）syncGetStringList("$.chapters[*]") →', JSON.stringify(ar3.syncGetStringList('$.chapters[*]')));
process.exit(0);
