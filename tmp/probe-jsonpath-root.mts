/**
 * 取证：`.[?(@.bookName)]`（以 `.` 开头的过滤段）在**数组根**上能不能命中。
 * 真站：书旗听书 local源 ruleExplore.bookList = ".[?(@.bookName)]||.[?(@.title)]"
 * bodyJs 返回 = [{"bookId":"8877673","bookName":"全民：亡灵召唤师…"}, …]
 */
import { AnalyzeRule, createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const body = JSON.stringify([
  { bookId: '1', bookName: '甲', authorName: 'A' },
  { bookId: '2', bookName: '乙', authorName: 'B' },
  { bookId: '3', title: '丙', author: 'C' },
]);

const variables = createVariableStore();
const env = { baseUrl: 'https://x.test/', variables, jsEval: createJsEvaluator({ variables }) };
const r = new AnalyzeRule(env).setContent(body, 'https://x.test/');

for (const rule of [
  '.[?(@.bookName)]||.[?(@.title)]',
  '.[?(@.bookName)]',
  '$.[?(@.bookName)]',
  '$[?(@.bookName)]',
  '[*]',
  '$[*]',
]) {
  let n = -1;
  try {
    n = r.syncGetElements(rule).length;
  } catch (e) {
    console.log(`  抛错 ${rule}: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  console.log(`${n} 条  ${rule}`);
}
