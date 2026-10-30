# #691 野果 CryptoJS / 自用极品 importClass / 花花图片堆积 + 工坊可用性

日期：2026-10-30 · 涉及源：野果短剧（API版）、花花短剧、自用极品书源（珍藏版）

## 一、三个报错（两个是引擎缺口，一个是上游故障）

### ① 野果短剧 `RULE_PARSE@parse · CryptoJS is not defined` —— **引擎缺口（已修）**

上游 App 的脚本环境里 `CryptoJS` 是全局：`SharedJsScope.loadCryptoJs()` 读
`app/src/main/assets/scripts/cryptojs.min.js`，编译进每次求值的 scope ⇒ 源的 jsLib 直接写：

```js
var k = CryptoJS.enc.Utf8.parse(AESKEY);
var d = CryptoJS.AES.decrypt({ciphertext: CryptoJS.enc.Base64.parse(b64)}, k, {iv: iv});
var plain = d.toString(CryptoJS.enc.Utf8);
```

我们完全没有 ⇒ 整条链在第一步就断。新加 `packages/core/src/selector/cryptojs.ts`：
底层一律 `node:crypto`（不自己发明算法），只实现 CryptoJS 的**外壳语义** ——
`WordArray`（words+sigBytes）、`enc` Hex/Latin1/Utf8/Base64、AES（CBC/ECB/CFB/OFB/CTR，
Pkcs7/NoPadding/ZeroPadding/Iso10126/Iso97971/AnsiX923，含 OpenSSL 口令 KDF）、
MD5/SHA1/SHA256/SHA512 + HMAC。

两个踩到的细节（都是"看着能过、实际不对"）：
- `CipherParams.toString()` 的默认编码器是 **OpenSSL 格式器（base64）**，不是 Hex ——
  沿用 Hex 会让 `AES.decrypt(AES.encrypt(x,'pwd').toString(),'pwd')` 报 `wrong final block length`；
- 非法 UTF-8 必须抛 `Malformed UTF-8 data`（源脚本靠这条判失败）。

**只挂 L1**：`WordArray` 是带方法的对象、不可结构化克隆 ⇒ 传不进 worker，
故 `needsJavaBridgeL1()` 把含 `CryptoJS` 的脚本路由到本线程（同 Bitmap/Canvas 的处理）。

### ② 自用极品书源 一堆 `[legado-js] 无法导入类: …` —— **引擎缺口（已修）**

那行日志是**源自己的 jsLib**打出来的（`CompatibilityUtils.safeImport` 的 catch），
真因是：Rhino 的 `JavaImporter` 实例同时有 `importPackage` **与 `importClass`**，
我们只给了前者 ⇒ `importClass is not a function` ⇒ 4 个类一个都没绑进 `with` 作用域。

补 `importClass`：按简单名绑定（字符串名 → 回落到 `globalThis[name]`；类对象 → `__yueduClassName`
/ `getName()` / `name`），认不出就**静默跳过**（源普遍用 try/catch 包着，抛错只会多一层噪音）。

修完实测：该源的 `无法导入类` 日志 **0 条**。剩下的
`category 失败：NETWORK@request` 是**上游真的挂了**（`v5.langge.uk` / `v4.langge.uk` 直连 502、
IP 直连端口连接被拒）—— 不是我们的问题。

### ③ 花花短剧：`/api/proxy` 一堆 9~10s 请求，切源后还在跑 —— **两条都修了**

先量事实：`https://media.lizdj009.com/<uuid>?lzcv=3` 用 curl 直连两轮都是 **8.9s**，
所以"慢"是**图床本身**；但"切源后仍不停请求"是我们的：

| 现象 | 真因 | 修法 |
|-|-|-|
| `[stall] … @337s` 一直挂着 | `/api/proxy` **没有把客户端断开传给上游**：浏览器早就撤了 `<img>`，服务端仍等满 20s 超时，期间占着并发槽与在飞登记 | `core/net`：`opts.signal` **并入内部 controller**（此前声明了却没人消费）；proxy 路由 `reply.raw.on('close')` ⇒ abort |
| 同一批封面反复取 | 无缓存 | 新增**封面字节缓存**（只 `cover=1`）：TTL 30min、128MB/400 条、存**解密后**的字节 |

缓存实测：同一张图 **20.0s → 7.3ms**（响应头带 `x-yuedu-cover-cache: hit`）。

## 二、规则工坊可用性

| 项 | 结论 / 改动 |
|-|-|
| 单源调试还要不要 | **要，但它此前确实不可用**：右栏有自己的源下拉（默认停在列表第一个源），编辑器「▶ 调试」还会立刻 `doRun()` 一次上次选中的动作（可能是需要 bookUrl 的 `content`）⇒ 点一下就是一次莫名其妙的失败。现在：右栏改名「本源试跑」、**去掉自己的源下拉**（永远跑左侧正在编辑的源，标题下写明是谁）、动作下拉下加了「home/category/search/… 各是什么」的说明 |
| 「▶ 调试」 | 语义收窄为**定位**（滚到右栏 + 锁定源），**不再自动发请求**；改名「▶ 试跑」，tooltip 写清"不发请求" |
| 「▶ 运行」 | 右栏唯一执行入口，改名「▶ 运行这个动作」 |
| 「✓ 校验」 | 是**单源全链**校验（不是双链路）：搜索(关键词「我的」)→ 详情 → 目录 → 正文，逐段回 `stages`。改名「✓ 全链校验」+ tooltip |
| 站点探查 | 源下拉改为跟随当前源；新增**封面解密诊断**（下面） |
| 高度 | 三列钉成同一个 `--ws-h: calc(100vh - 132px)`：`align-items: stretch` + `height`，各列**内部滚动**（左栏列表自己滚、编辑分区不再被长列表顶下去），切源时不再整页抖 |

## 三、新增可视化工具：封面解密诊断（嵌在站点探查里）

上一轮的教训是「站点没加密」与「我们没解密」在浏览器里**长得一模一样**（都是乱码横条），
只能看字节。所以做成一次点击出结论：

- 输入一张封面 URL ⇒ 分别取 **直连** 与 **代理(cover=1)**，各读前 4 字节；
- 徽标显示 JPEG/PNG/WEBP/GIF 还是「未知（像密文）」，带大小与耗时（缓存命中会标出来）；
- 一句话结论：
  - 直连密文 + 代理图片 ⇒ ✅ 解密已生效；
  - 两边都明文 ⇒ 站点本来就没加密，不需要 `coverDecodeJs`；
  - 两边都密文 ⇒ ❌ 源没有解密规则或规则跑失败，去补 `coverDecodeJs`。

## 四、技能沉淀

`~/.workbuddy/skills/legado-cover-decode/SKILL.md`：三层分层判据（站点/规则/引擎）、
离线对拍脚本、`coverDecodeJs` 模板、Nuxt payload 的**两次解引用**坑、四条验证口径、常见误判。

## 验证

- 野果短剧：发现页 **30 条全部带封面**（此前 `CryptoJS is not defined` 全断）；
- 自用极品：`无法导入类` **0 条**（剩余 NETWORK 是上游 502）；
- 封面缓存：20.0s → 7.3ms；直连图床 8.9s（上游事实，非本仓问题）；
- 新增 `source-js-691` **8 条**（CryptoJS 5 + importClass 3）；core / engine 全量见提交；
  `tsc`(core/server) + `vue-tsc` 干净；bundle 重打 19.1MB；dist 重建。

## 挂账

- CryptoJS 兼容层只做 AES/摘要/HMAC/enc；`Rabbit/RC4/x64/algo.*` 渐进式 API 未做
  （语料里 0 处，遇到再补）。
- 封面缓存是**进程内**的（重启即失效）；要跨重启就落到磁盘（有 TTL 与容量上限，先不引复杂度）。
- `media.lizdj009.com` 单张 ~9s 是上游事实，除缓存外没有别的提速手段（并发已有限流）。
