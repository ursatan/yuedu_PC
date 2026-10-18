---
name: image-decode-rule-gen
description: 对「站点把图片加密、靠自己的 JS 解密后渲染」的源，逆向出 key/iv 并生成 coverDecodeJs 规则的固定流程（yuedu_PC）。当用户反馈封面/正文图片裂图、图片 src 是占位图而真地址藏在随机命名的 data-* 属性里、图片响应 200 但首字节不是图片魔数、数据长度是 16 的倍数、或两张不同图的首块字节完全相同（AES-ECB 判据）时使用。覆盖：抓页/抓图取证（必须走 /api/proxy）→ 定位站点外部 JS 的 decryptImage → 从混淆字符串表抽候选 key/iv（charcode 用 `_` 连接，**不必复现旋转**）→ 用真密文图试解（图片魔数判据）→ 产出 java.createSymmetricCrypto(...).decrypt(result.readAllBytes()) → 落地源 coverDecodeJs 并重启 3000。工具入口：规则工坊右侧调试区「站点探查 → 图片解密」。关键词：图片解密、coverDecodeJs、imageDecode、裂图、封面全黑、正文图不显示、踩图、CryptoJS、AES/CBC/PKCS7、AES-ECB、key/iv、字符串表混淆、charCode、zzz.js、decryptImage、data-xkrkllgl、占位图、data:image/jpeg;base64、result.readAllBytes、createSymmetricCrypto。
agent_created: true
---

# 图片密文站点 → 生成 coverDecodeJs 解密规则

项目：`F:\yuedu_PC`（core + engine-rss + engine-legado + apps/server + apps/web）。

本技能是 **`site-recon` 的一个专精分支**：site-recon 管「站点整体形态/播放链」的勘察，
本技能只管**图片字节解密这一件事**，并把结果落成源的 `coverDecodeJs`。
现场勘察（抓页、扫脚本、认形态）先按 `site-recon` 做，这里只讲图片这条链。

**三条铁律**
1. **结论必须有原始数据**：图片 URL、状态码、字节数、首 4 字节 hex、`len % 16`、试解出的魔数。禁止「看起来加密了」。
2. **key/iv 必须用真密文图**验证（解出 `ffd8ff`/`89504e47`/`GIF` 才算数）—— 抽到候选串不等于抽对了。
3. **落源侧时用引擎契约的形态**：`result` 是 **InputStream 语义**（脚本用 `result.readAllBytes()`），
   不是裸 `Uint8Array`（与 `engine-legado`/`engine-rss` 的 `decodeImage` 对齐）。

## 0. 症状与判据（先分清「站点侧」还是「我们没解」）

| 观察 | 结论 |
|---|---|
| 卡片/正文图**全裂**，而站内浏览器正常 | 站点**自己解密后渲染**，我们没解密 |
| `<img src="/usr/…/zw.png" data-xkrkllgl="https://…/x.jpeg">` | `src` 是**占位图**，真地址在**随机命名的 `data-*`**（防爬） |
| 图片 URL 回 200，但首 4 字节 hex 非图片魔数、`binary/octet-stream` | 响应体是**密文** |
| `len % 16 === 0` 且**两张不同图首块字节完全相同** | ★ **AES-ECB**（同明文块→同密文块）；CBC 不会这样 |
| 页面 `<script>` 里有 `CryptoJS.AES.decrypt(...)`、`decryptImage`、`ab2b64` | 站点自带解密实现，key/iv 在其**混淆字符串表**里 |

> ⚠️ 内核侧已有两处桥接（**先确认它们没坏，再怀疑解密**）：
> ① `apps/web/src/utils/html-shell.ts`（`#442`）把 `<img>` 上**不在白名单**的 `data-*`
>    （值 `http(s)` 且像图片）改写走 `/api/proxy`，并在 `src` 是相对/占位时**把真图提升为 `src`**；
> ② `apps/server/src/index.ts` 的 `/api/proxy` 会对**带 `sid`** 且非文本/媒体的响应调
>    `hub.decodeImage(sid,…)`（RSS 引擎实现见 `packages/engine-rss/src/engine.ts` 的 `decodeImage`）。
> `src=data:image/…base64,<密文>` 形态**也**走代理解（`#441`）。

## 1. 取证：抓页 + 抓图（**必须走 `/api/proxy`**）

```bash
# 抓页面（看 img 的占位 src 与随机 data-*）
curl -sS 'http://127.0.0.1:3000/api/proxy?u=<enc 页面URL>&sid=<源id>' | head -c 1200
# 抓图：**不带 sid** 取密文（带 sid 会被 decodeImage 解好再回传，你就拿不到密文了）
curl -sS -o /tmp/x.bin -w '%{http_code} %{size_download}\n' \
  'http://127.0.0.1:3000/api/proxy?u=<enc 图片URL>'
xxd -l 16 /tmp/x.bin          # 看首 4 字节是不是图片魔数
```
`sid` 在 `GET /api/sources` 里（形如 `https___2.miqmrtxcv.cc_category_mrds_`）。
**引擎那条路会用源的 Referer/UA/Cookie**，线与裸 fetch 未必相同（见 site-recon §0）。

## 2. 定位站点自己的解密实现

1. 页面里找外部脚本：`<script src>`（实测 91 系列是 `/usr/plugins/tbxw/js/zzz.js?v=…`，50KB 左右）。
2. 拉下来搜这几个锚点：`decryptImage`、`CryptoJS`、`.AES`、`arraybuffer`、`fromCharCode`。
3. 找到 `decryptImage(data)`：
   - key/iv 是**两个 `_` 连接的数字串**经 `String.fromCharCode(parseInt(p,10))` 还原；
   - 算法与填充写在 `CryptoJS.AES.decrypt(data, KEY, {iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7})`。
4. 页面**内联**脚本里通常还有调用方：`$('img[data-xkrkllgl]').each(…)` → `$.ajax(url,{xhrFields:{responseType:'arraybuffer'}})` → `ab2b64()` → `decryptImage()` → 写回 `src`。
   这正是「网站自己能渲染」的答案。

## 3. 抽候选 key/iv —— ★ **不要复现字符串表旋转**

混淆器会写一段自校验循环：
```js
(function(_t,target){const d=DEC;const arr=_t();while(!![]){try{
  const v=parseInt(d(0x175))/1*…; if(v===target) break; else arr.push(arr.shift());
}catch(e){arr.push(arr.shift());}}}(TABLE, 0x5ebdf));
```
**关键判据**：key/iv 的**字面量本身就在表里**（形如 `'102_53_100_57_…'`）⇒ 直接**文本正则直取**即可，
**无需**复现 `push(shift())` 旋转（旋转只影响「下标→字面量」的映射；字面量不旋转）。
```js
// ① charCode 用 `_` 连接的字面量（6 段以上，避免误命中日期串）
const re = /['"](\d{1,3}(?:_\d{1,3}){5,})['"]/g;
// 还原
const value = raw.split('_').map(p => String.fromCharCode(parseInt(p, 10))).join('');
// ② 普通硬编码：16/24/32 个可见 ASCII 的引号字面量
const re2 = /['"]([!-~]{16}|[!-~]{24}|[!-~]{32})['"]/g;   // 跳过纯数字串
```
> 只需两个候选（key = 一个、iv = 另一个）；**不一定要判谁是 key** —— 第 4 步会「全排列试解」。

## 4. 试解：**以图片魔数为唯一判据**

```js
import { createDecipheriv } from 'node:crypto';
const KEY = 'f5d965df75336270', IV = '97b60394abc2fbe1';           // ← 第 3 步抽到的候选
const d = createDecipheriv('aes-128-cbc', Buffer.from(KEY, 'latin1'), Buffer.from(IV, 'latin1'));
const out = Buffer.concat([d.update(cipher), d.final()]);
const jpeg = out[0] === 0xff && out[1] === 0xd8;                   // ★ 判据
```
- **key/iv 顺序都要试**（把两者对调再跑一遍）。
- **ECB 与 CBC 都要试**（判据见 §0：两张不同图首块相同 ⇒ ECB）。
- `setAutoPadding(false)` 也试一次（对应 `NoPadding` 的站点）。
- 长度不是 16 倍数 ⇒ 基本不是分组密码（先去查是不是 base64/hex 外套）。
- 引擎侧 key/iv 取 **UTF-8 字节**（`packages/core/src/selector/js.ts` 的 `toKeyBytes`），
  与 node 的 `latin1` 对纯 ASCII 密钥等价；**非 ASCII 密钥必须用 UTF-8**，否则「站点能解、我们解不出」。

## 5. 落源：写 `coverDecodeJs`

```
java.createSymmetricCrypto('AES/CBC/PKCS5Padding','<key>','<iv>').decrypt(result.readAllBytes())
```
算法名映射（`packages/core/src/selector/js.ts` 的 `createSymmetricCrypto`）：
`AES/{CBC|ECB}/{PKCS5Padding|NoPadding}`；`result` 是 **InputStream**（引擎用 `asImageStreamResult` 注入
`readAllBytes()` 等方法，见 `packages/core/src/selector/image-bytes.ts`）。
ECB 省略 iv：`java.createSymmetricCrypto('AES/ECB/NoPadding','<key>').decrypt(result.readAllBytes())`。

**同时检查 `ruleImage`**：若它还带一段把密文包成 `data:image/jpeg;base64,…` 的 `@js:` 块，
**必须删掉那一段**（返回 `data:` URL 会**绕过 `/api/proxy`**，`coverDecodeJs` 根本没机会跑）。
`ruleImage` 只要产出**真图 URL** 即可，解密交给引擎。

> RSS 引擎**只有 `coverDecodeJs` 一条图片解密通路**，但它**无视 `isCover`** ⇒
> 配好它对**封面与正文图都生效**。封面/正文图都必须带 `sid` 走 `/api/proxy` 才解。

## 6. 落地 checklist（改数据 ⇒ 必须重启）

1. `data/imported-sources.json` 先备份 `.bakN`（现用 `.bak9`）。
2. **精准字符串替换**（文件 6MB+，别整体重排）；改完 `JSON.parse` 复核字段。
3. **重启 3000 端口的服务端进程**（`node apps/desktop/server-bundle.mjs`）—— 源只在启动时加载。
4. 真机验证（两条都要）：
   ```bash
   curl -sS -D- -o /tmp/a.bin 'http://127.0.0.1:3000/api/proxy?u=<enc 封面URL>&sid=<源id>'   # 期望 image/*
   ```
   判据：响应 `content-type: image/*` 且首 4 字节是图片魔数；**去掉 `sid` 应仍是密文**（证明确实是规则在解）。

## 7. 工具入口（**规则工坊 → 站点探查 → 图片解密**）

纯逻辑在 `apps/web/src/utils/image-decode.ts`（有单测 `apps/web/tests/image-decode.test.ts`）：
- `extractKeyCandidates(js)`：抽候选（charcode-join 优先 + 16/24/32 可见 ASCII）。
- `detectAesCbcKeyIv(cipher, cands)`：候选 × 候选 用 **WebCrypto AES-CBC** 试解，以 `imageMagic` 命中。
  ⚠️ WebCrypto 的 CBC **强制 PKCS#7**（无法关）⇒ 只对 PKCS5/7 站点；ECB/NoPadding 仍手工试。
- `buildCoverDecodeJs(key, iv, transformation)`：产出可粘贴规则。

面板用法：填「JS 地址」（可从「脚本」tab 的外部脚本列表选）+「密文图片地址」→ 分析并生成规则 → 复制。

## 8. 常见误判

| 症状 | 真因 |
|---|---|
| 「站点图片没打乱」 | 其实是我们**没解密**（加 `coverDecodeJs`） |
| 抽到一堆候选但试解全失败 | key/iv **顺序**或**算法（ECB/CBC）**不对；或 key 非 ASCII（得用 UTF-8 字节） |
| 源里已有 `coverDecodeJs` 但仍裂图 | `ruleImage` 把结果包成了 `data:` URL ⇒ 绕过代理；或代理请求**缺 `sid`** |
| 封面 `application/octet-stream` 被判「不是图片」 | `/api/proxy` 只按 `^audio|^video|^text/|json|…` 排除，**不**用 `/^image\//` 白名单（octet-stream 的封面照样解） |
| 换了镜像域后解密失效 | 站点**镜像轮转**；key/iv 可能随 JS 版本变 —— 重跑本流程（92 系列实测 `?v=` 相同时 key 相同） |

## 9. 实测记录（91 吃瓜 / 91 系列）

- 源 `https___2.miqmrtxcv.cc_category_mrds_`（sourceUrl 轮换，实测期 `https://air.bstbkkwk.cc/`）。
- 站点 JS：`/usr/plugins/tbxw/js/zzz.js?v=20261012c`（51051B），内含 `decryptImage` + 混淆字符串表。
- 抽取：`'102_53_100_57_54_53_100_102_55_53_51_51_54_50_55_48'` → key `f5d965df75336270`；
  `'57_55_98_54_48_51_57_52_97_98_99_50_102_98_101_49'` → iv `97b60394abc2fbe1`；
  算法 **AES-128-CBC / PKCS7**。
- 正文图：`<img src="/usr/plugins/tbxw/zw.png" data-xuid data-xkrkllgl="https://pic.hdhwqx.cn/…jpeg">`。
- 落地：源加 `coverDecodeJs`（上 §5 写法），并**删掉 `ruleImage` 的 base64 `@js:` 块**。
- 验证：`/api/proxy?u=<封面>&sid=<源id>` → `image/jpeg`、`ffd8ffe0`；去 `sid` → `binary/octet-stream`、密文。
