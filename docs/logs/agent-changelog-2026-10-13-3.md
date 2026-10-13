# Agent 变更日志 · 2026-10-13（3）

> 接 `agent-changelog-2026-10-13-2.md`（第五十四批起）。★ 口径：只追加，不改历史。

## 第五十四批（`#443`，91 吃瓜图片密文：解出 key/iv ⇒ 源 `coverDecodeJs`；技能 + 工坊入口）

**用户 ASK：既然网站自己就能把图片解密渲染好，为什么我们抓到的正文有全部目标代码，图片却不显示？**
答：网站的那张图**不是静态 HTML 里的图**，而是它自己的 JS 现场算出来的 ——
页面里 `<img src="/usr/plugins/tbxw/zw.png" data-xuid="1" data-xkrkllgl="https://pic.hdhwqx.cn/…jpeg">`
的 `src` 只是**占位图**，真地址藏在**防爬随机命名**的 `data-*`；站点脚本再
`$.ajax(url,{xhrFields:{responseType:'arraybuffer'}})` → `ab2b64()` → `decryptImage()`（CryptoJS.AES）
→ 写成 `data:image/jpeg;base64,…` 设回 `src`。**我们抓的是「解析前的 HTML 代码」**，里面既没有真地址
（在随机属性里）、也没有解密能力（key/iv 在站点自己的混淆 JS 里）⇒ 只能渲染占位图/密文。
**这正是上一轮（`#442` 桥认「未知 `data-*` 真图」）修掉的一半；另一半 = 字节解密规则。**

**① 解出 key/iv（`#443` 的欠账）**
站点 JS `/usr/plugins/tbxw/js/zzz.js?v=20261012c`（51051B，2026-10-12 与镜像域 `air.bstbkkwk.cc` 逐字节相同）
里的 `decryptImage` 用一段**自校验旋转**的字符串表：
`(function(_t,target){const dec=…;const arr=_t();while(!![]){try{const v=parseInt(dec(0x175))/1*…;if(v===target)break;else arr.push(arr.shift())}catch(e){arr.push(arr.shift())}}}(TABLE,0x5ebdf))`。
上一轮按 `arr[i-0x16d]` **直取**得到错值 —— 因为站点先把表**旋转 14 次**到校验通过。
★ **关键判据：key/iv 的**字面量**根本不旋转**（旋转只改「下标→字面量」的映射）⇒
**文本正则直取 `_` 连接的 charCode 串即可**，无需复现旋转。实测：
`'102_53_100_57_54_53_100_102_55_53_51_51_54_50_55_48'` → key `f5d965df75336270`；
`'57_55_98_54_48_51_57_52_97_98_99_50_102_98_101_49'` → iv `97b60394abc2fbe1`；
算法 **AES-128-CBC / PKCS7**（`CryptoJS.AES.decrypt(data,KEY,{iv,mode:CryptoJS.mode.CBC,padding:CryptoJS.pad.Pkcs7})`）。
验真判据 = 用真密文图（`pic.hdhwqx.cn/…jpeg`，60800B、`len%16==0`、`binary/octet-stream`）
解出 **`ffd8ffdb…`**（JPEG）⇒ 通过。

**② 源侧落地**（`data/imported-sources.json`，备份 `.bak9`；精准字符串替换）
- 新增 `coverDecodeJs` =
  `java.createSymmetricCrypto('AES/CBC/PKCS5Padding','f5d965df75336270','97b60394abc2fbe1').decrypt(result.readAllBytes())`；
- **删掉 `ruleImage` 的 `@js:` base64 块**（旧规则把密文包成 `data:image/jpeg;base64,…` ⇒ **绕过 `/api/proxy`**，
  新配的 `coverDecodeJs` 根本没机会跑）；`ruleImage` 只留 `.post-card script@text##loadBannerDirect…##$2` 产出**真图 URL**。
- RSS 引擎**只有 `coverDecodeJs` 一条图片解密通路**，但它**无视 `isCover`** ⇒ 配上后**封面与正文图都解**
  （正文图靠 `#442` 的桥把随机 `data-*` 提升为 `src` 并走带 `sid` 的 `/api/proxy`）。

**③ 真机验证（端到端，非 node 单测）**
重启 3000（源只在启动时加载）后：
`GET /api/proxy?u=<封面URL>&sid=<源id>` → `image/jpeg`、`ffd8ffe0`、231102B（封面）；
`…正文图…` → `image/jpeg`、`ffd8ffdb`、60792B；**去掉 `sid`** → `binary/octet-stream` + 密文首块
（证明「确实是规则在解」，而不是站点本来就是明文）。

**④ 沉淀：技能 + 可复用/自动化工具 + 工坊入口**
- **技能** `.workbuddy/skills/image-decode-rule-gen/SKILL.md`：图片密文站点勘察 → 定位 `decryptImage`
  → **正则直取** charCode 候选（**不必复现旋转**）→ 真图试解（**魔数判据**）→ 生成 `coverDecodeJs`
  → 落地 checklist（备份 / 精准替换 / 重启 3000 / 带与不带 `sid` 双向验证）+ 常见误判表。
  site-recon 的解码链表里加一行指针指到它。
- **工具** `apps/web/src/utils/image-decode.ts`（纯逻辑 + WebCrypto，可单测）：
  `extractKeyCandidates` / `charcodeJoinToText` / `imageMagic` / `detectAesCbcKeyIv`（候选 × 候选 AES-CBC 试解）/ `buildCoverDecodeJs`。
  ⚠️ WebCrypto 的 AES-CBC **强制 PKCS#7**（关不掉）⇒ 只覆盖 PKCS5/7 的站点；ECB/NoPadding 仍走 §技能第 4 步手工。
- **工坊入口**：`WorkshopView.vue` 站点探查新增 **「图片解密」** tab —— 填「JS 地址」（可从「脚本」tab 的外部脚本列表选）
  +「密文图片地址」→ 分析 → 回显候选、命中 key/iv、生成并可复制的规则串。
  ⚠️ 密文图**不带 `sid`** 取：带 `sid` 会被 `/api/proxy` 用该源的 `coverDecodeJs` **解好再回传**，就拿不到密文了。

锁：web +7（`tests/image-decode.test.ts`：charcode 还原 / 候选抽取 / 魔数 / 试解（含顺序颠倒）/ 非 16 倍数 / 规则串转义）。

## 基线（第五十四批后）

core 707 · engine-rss 119 · apps/server 126 · apps/web **500**（+7：`#443`）· facade 76 · engine-legado 236 ·
engine-maccms 40。`vue-tsc` 零错误。改 web + **源侧（`.bak9`）** ⇒ **已重打 web dist + prepare-dist，需重启 3000**；
内核无改动 ⇒ **server bundle 无需重打**。
