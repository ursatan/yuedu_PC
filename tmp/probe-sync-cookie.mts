/**
 * 取证：L1 同步 `java.get(url)` 的响应头里有没有 set-cookie，`.cookies()` 拿到什么。
 * 真站：https://t.shuqi.com 会下发 csrfToken / shuqi_token / shuqi_user_id 三条。
 */
import { createJsEvaluator, createVariableStore } from '../packages/core/src/index';

const variables = createVariableStore();
const evalJs = createJsEvaluator({ variables });
const out = evalJs(
  `var r = java.get('https://t.shuqi.com', {});
   var hd = r.headers();
   var names = hd.names();
   var sc = hd.get('set-cookie');
   JSON.stringify({ keys: names, scLen: String(sc == null ? '' : sc).length, scHead: String(sc == null ? '' : sc).slice(0, 120), cookies: r.cookies(), ckStr: String(r.cookies()) })`,
  {},
);
Promise.resolve(out).then((v) => {
  try {
    const j = JSON.parse(String(v));
    console.log('响应头键:', (j.keys || []).join(','));
    console.log('set-cookie 长度:', j.scLen);
    console.log('set-cookie 头段:', j.scHead);
    console.log('cookies() 条数:', (j.cookies || []).length);
    console.log('cookies() 串:', String(j.ckStr).slice(0, 140));
  } catch (e) {
    console.log('原始返回:', String(v).slice(0, 300));
  }
});
