/**
 * 复现：源规则产出的 `,{options}` 尾巴被**百分号编码**后，选项解析失败 → 请求退化为 GET。
 * 实测对象：点众阅读搜索结果的 bookUrl
 *   https://asgportal.kkyd.cn/asg-portal/portal/client/1111,%7B%22method%22:%20%22post%22,%20body:%20%22c404…%22%7D
 */
import { parseJsonLooseObject } from '../packages/core/src/json-loose';

const raw =
  'https://asgportal.kkyd.cn/asg-portal/portal/client/1111,%7B%22method%22:%20%22post%22,%20body:%20%22c404884e9987512077c04001843138b0e45463efffb664150b7ed69dc4acc7240e3f6f7b8c9f1b6efd3462ef39a29ede%22%7D';

// 现状实现（engine.fetchRuleUrl 的等价复刻）：只还原 %7B/%7D/%22
const partial = raw.replace(/%7B/gi, '{').replace(/%7D/gi, '}').replace(/%22/g, '"');
const m = /^(.*),(\s*\{[\w\W]*\})\s*$/.exec(partial);
console.log('现状正则命中：', !!m);
if (m) {
  const r1 = parseJsonLooseObject(m[2] as string);
  console.log('  尾巴 =', JSON.stringify((m[2] as string).slice(0, 70)));
  console.log('  解析 =', r1 === undefined ? 'undefined（失败 → 选项被丢弃 → GET）' : JSON.stringify(r1).slice(0, 80));
}

// 修法：先定位 `,{`，再对尾巴整体 decodeURIComponent
const idx = raw.lastIndexOf(',{');
const idx2 = idx >= 0 ? idx : partial.lastIndexOf(',{');
const tailEsc = idx2 >= 0 ? raw.slice(idx2 + 1) : '';
let tail = tailEsc;
if (/%[0-9A-Fa-f]{2}/.test(tail)) {
  try {
    tail = decodeURIComponent(tail);
  } catch (e) {
    console.log('  decodeURIComponent 失败', (e as Error).message);
  }
}
const r2 = parseJsonLooseObject(tail);
console.log('修法：尾巴 =', JSON.stringify(tail.slice(0, 70)));
console.log('  解析 =', r2 === undefined ? 'undefined（仍失败）' : JSON.stringify(r2).slice(0, 90));
