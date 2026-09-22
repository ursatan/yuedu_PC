#### 用户实测六项（2026-09-22）—— 请求面 / 简介面，新增 **6 类**

| 类 | 症状（用户可见） | 真因 | 实测 |
|---|---|---|---|
| **AA**：脚本可见的 `baseUrl` 被百分号编码 | 📂宜搜小说**正文恒空** | `fetchRuleUrl` 把 `resp.url`（**已对非 ASCII 做 `%XX` 编码**）当 `baseUrl` 交给脚本（`env.baseUrl` / `variables.baseUrl` / `setContent` 第二参）。Legado 给脚本的是 `AnalyzeUrl.url`（**原始串**），编码只发生在 OkHttp 出站层。该源用 `baseUrl` 里的章节名算 md5 签名 ⇒ 编码名算出的 snk 与站点解码后重算不一致 ⇒ `{"errorlog":"非法身份"}` | 站点侧对照：**原始名算签名 → 200 / 16628 字节**；编码名算 → `非法身份`。修后 **正文 57 段** |
| **AB**：段间 JSON 文档未归一化 / `asJson` 不解 String 包装对象 | ①宜搜正文空 · 51漫画目录 0 章（**同一根因**） | 复合规则的段间传递：段 1 `<js>` 返回 JSON 字符串（或 `java.ajax` 的 `StrResponse = new String(body) + 方法`，`typeof` 是 `object`），段 2 用 `$.content` / `$[*]`。旧 `asJson` 遇 `typeof === 'object'` 直接原样返回、jsonpath 层也不归一化 ⇒ JSONPath 在字符串/包装对象上找字段 ⇒ **恒空**。Legado `AnalyzeByJSonPath.kt:18-22`：`is String -> JsonPath.parse(json)` | 修后 `<js>JSON.stringify(…)</js>$.content` 正常取值；51漫画目录不再为空（站点限流属另一问题） |
| **AC**：POST 表单体未做百分号编码 | ⚡📂️独阅读网搜索**报 `缺少参数`、0 条**（`post7`/`post8c` 基线均为 `search=false`） | 源把 AES 密文放 form 体（`secret_content=<base64>`），base64 含 `+`；form-urlencoded 语义下 **`+` 被解成空格** ⇒ 密文损坏。Legado `AnalyzeUrl.kt:284-289`：POST 且体非 JSON/XML 且源未显式设 Content-Type 时逐字段 `URLEncoder.encode`（"已编码段"原样保留） | 站点侧对照：base64 原样 → **88 字符** `缺少参数`；百分号编码 → **896 字符** + `login_token` 成功。修后 **搜索 15 条 / 目录 281 章** |
| **AD**：DES / DESede 不支持 | 📂宜搜小说正文（同一缺陷的**第二层**） | `createSymmetricCrypto` 只认 AES（key 必须 16/24/32）⇒ `DES/CBC/PKCS5Padding` 抛错被吞成空串。Legado 走 hutool 通用 `createSymmetricCrypto`，DES/DESede 均可用。node(OpenSSL 3) **默认禁用单 DES**（legacy provider；openssl CLI 同样拒绝） | 零依赖解法：`DES(K) ≡ 3DES(K,K,K)`（`des-ede3-*` 在默认 provider 可用）。**独立参照**：openssl `-des-ede3-cbc` 用等密钥三元组的密文与我们**逐字节一致** |
| **AE**：简介缺 `formatIntro` + 实体表只有 6 条 | ④51漫画简介残留 `<div class="text-sm mb-4 comic-cate-intor">`；⑤多源简介**换行被吞**、`&lrm;` 等实体残留 | 引擎对 `intro` **没有任何格式化**（直接把规则输出当纯文本展示）；实体解码只有 `amp/lt/gt/quot/apos/nbsp` 六个。Legado `BookInfo.kt:123-133`：`<usehtml>/<md>/<useweb>` 开头**原样保留**，其余走 `HtmlFormatter.formatIntro`（块级标签→换行、标签剥离、`&nbsp;`→空格…）；实体走 `StringEscapeUtils.UNESCAPE_HTML4`（程序化生成 253 条表） | 修后：51漫画 **181 字纯文本、0 标签**；抽 4 源 **0 残留标签 / 0 残留实体**、多源含换行（猫眼 6 / 乐读 3 / QB女生 2）；②米读 `<useweb>` **逐字保留**（4501 字，交 UI 渲染） |
| **AF**：worker 侧 Java 桥两处漂移 | ③独阅读在 worker 路径 `Packages.java.lang.Thread.sleep` 取不到；①宜搜在 L1 能出正文、worker **恒空** | ① worker 的 `Packages.java.lang` 只有 `String/Integer`（L1 有 `Thread/System`）⇒ 登录脚本 `Thread.sleep(500)` 炸；② worker 的 `aesBase64DecodeToString` 是**另一份手写实现**（自己拼算法名、固定 base64 解）⇒ 不支持 DES、hex 密文解不出。两处都是「同一能力写了两份实现」 | 抽成顶层 `__yueduSymCrypto` 共用后两侧一致；③搜索 15 条 |

配套改动（非独立缺陷类）：
- `normalizeIntro` / `formatIntro` / `unescapeHtml4` 落在 `core/src/selector/html-format.ts`；实体表 `html-entities.generated.ts` 由 `scripts/gen-html-entities.mjs` 从 Apache commons-text 源码**程序化生成**（不许手抄）。表单编码落在 `core/src/net/form-body.ts`，L1（`syncHttp`）与 worker（宿主 `http` 分支）与引擎**共用同一份**。
- 前端新增 `apps/web/src/components/RichIntro.vue`：`<useweb>/<usehtml>` → **沙箱 iframe(srcdoc)**（对应 Legado 的 WebView）；普通简介 → `pre-wrap` 保住换行（⑤）。已接入 `ReaderOverlay.vue` 与 `VDetailView.vue`。
- `YUEDU_DEBUG_DETAIL=1` 扩展：`[req]`（引擎侧所有请求的 method/url/header 键/body 头）、`java.ajax` 的**响应**留痕、`[content] baseUrl=` 留痕。

⚠️ **本轮两次「探针伪影」教训**（都已写进技能）：
1. ⑥点众「发现页分类取不到内容」是**我把 action 写成 `home`**（Web UI 用 `category`）——`home` 根本不会请求分类 URL（服务端 `[req]` 留痕里查不到 `client/1110`）→ `items=0` 被误读成站点缺陷。
2. ⑥的另一半「首分类第一本书只有 10 章」**不成立**：那本书自报「完本 / 短篇 / 共10章 / 1.4万字」，把 `chapterNum` 改成 9999 后**仍返回 10 章** ⇒ 目录正确。

