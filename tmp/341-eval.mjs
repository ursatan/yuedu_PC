// 最小复现：真实 item + ruleLink 的 S() 规则，直测 core 求值
import { readFileSync } from 'node:fs';
const { jsonGetString } = await import('file:///F:/yuedu_PC/packages/core/src/selector/jsonpath.ts');

const api = JSON.parse(readFileSync('F:/yuedu_PC/tmp/341-api.json', 'utf-8'));
const item = api.response.items[0];
console.log('item.post.blogId =', item?.post?.blogId, '| item.post.id =', item?.post?.id);

const env = { toAbsolute: undefined };
const tests = [
  '$.post.blogId||$.blogId||$..postView.blogId',
  '$.post.id||$.id||$..postView.id',
  '$.post.blogId',
  '$..postView.blogId',
];
for (const t of tests) {
  try {
    console.log('rule:', t, '=>', JSON.stringify(jsonGetString(t, item, env)));
  } catch (e) {
    console.log('rule:', t, '=> THROW:', e.message);
  }
}
