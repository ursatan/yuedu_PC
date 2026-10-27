/** #648 判据：uu书库目录分页依赖这三件 —— aes 加密 / URL+选项 的 ajax / post 带 header JSON */
import { createVariableStore } from '../packages/core/src/index';
import { createJsEvaluator } from '../packages/core/src/selector/js';

const ev = createJsEvaluator({ variables: createVariableStore() } as never) as unknown as (
  c: string, b: Record<string, unknown>,
) => unknown;

const KEY = 'I6bWc9iRWbpZsxaWrAqah8XLy7N4Lv4W';
const IV = '1337325401748205';
const CASES: Array<[string, string]> = [
  ['aesEncodeToBase64String', `String(java.aesEncodeToBase64String('{"id":"1","page":2}','${KEY}','AES/CBC/PKCS5Padding','${IV}'))`],
  ['typeof 三个 java 方法', `[typeof java.aesEncodeToBase64String, typeof java.aesDecodeToString, typeof java.post].join(',')`],
];
for (const [n, code] of CASES) {
  try {
    const v = ev(code, {});
    console.log(n, '⇒', JSON.stringify(String(v)).slice(0, 120));
  } catch (e) {
    console.log(n, '⇒ ERR', String((e as Error).message).slice(0, 140));
  }
}
