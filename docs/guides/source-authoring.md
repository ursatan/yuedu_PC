# 书源编写指南 v0.3

> **适用基线**：`11e063a`（R27 合并后的公开快照，tree `7af2c95`）。文中所有 `文件:行号` 均在该提交上核对；核对不到行号的只保留文件名。
> **读者**：会一点 HTML/CSS 选择器、能看懂 JSON 的源作者。不需要 Kotlin，也不需要读过 Legado 源码。
> **前提**：本仓库不携带任何源。文中域名 `example.com`、选择器、接口路径全部是**语法示例**，不能直接当可用源。
> **口径**：「引擎会读」= 仓库里存在被引擎实际求值的代码路径；「字段保留但不求值」会单独标出，不写进能力表。
> **版本**：v0.3 相对 v0.2 的变化 —— 修 §8 第 7 / 12 / 16 行（`createSign` / `sourceRegex` / 列表 `nextUrl` 已落地）；新增 §2.4 两种翻页判据、§4.8 沙箱四条、§4.9 `createSign` 用法、§5.7 正文 `sourceRegex`；数字按 R27 实测重锚，每个数字后跟取数命令。
> **入口**：本册属于四册之一，选册入口见 [`README.md`](./README.md)｜同一事物的叫法见 [`terminology.md`](./terminology.md)（源 / 书源 / 正文 / 目录…）。

---

## 目录

1. [这本书是什么](#1-这本书是什么)
2. [五分钟：最小可跑书源](#2-五分钟最小可跑书源)
3. [字段全表（只列引擎真读的）](#3-字段全表只列引擎真读的)
4. [选择器与 JS 约定](#4-选择器与-js-约定)
5. [URL、请求头、编码与分页](#5-url请求头编码与分页)
6. [分引擎：Legado / RSS / MacCMS / TVBox](#6-分引擎legado--rss--maccms--tvbox)
7. [跨域图床取图与凭据](#7-跨域图床取图与凭据)
8. [常见误传 20 条](#8-常见误传-20-条)
9. [排障：L131 与检修工坊](#9-排障l131-与检修工坊)
10. [示例索引](#10-示例索引)
11. [附录](#11-附录)

---

## 1. 这本书是什么

本仓库是一个「插件式解析引擎集合」：把 Legado 书源、AppleCMS（maccms）、RSS、TVBox 四类源规则，解析成同一套统一门面（`packages/core/src/contract/types.ts`）。四类引擎在服务端启动时全部注册（`apps/server/src/app.ts` 的引擎构造段）。

| 源类型 | 引擎 kind | 主键 | 支持动作 |
|---|---|---|---|
| Legado 书源 | `legado` | `bookSourceUrl` | home / category / search / detail / content / play / login |
| AppleCMS | `maccms` | `apiUrl`（兼容 `api`） | home / category / search / detail / play |
| RSS 订阅 | `rss` | `sourceUrl` | home / category / search / detail / content / login |
| TVBox | `tvbox` | `sites` / `api`+`type` | home / category / search / detail / play |

选型一句话：**网页小说/漫画优先 Legado**；**标准影视 API 用 AppleCMS**；**资讯/博客提要或「网页转订阅」用 RSS**；**现成 TVBox 配置直接导入**（其中 CMS 型站点会被投影成 AppleCMS 源）。

本指南只回答三个问题：

1. 一条规则在本仓**实际**会被怎么解析？
2. 哪些写法看起来能用、实际不生效？
3. 出错时怎么在「检修工坊」定位到具体字段？

> **快照裁剪说明**：你在公开快照里工作，`scripts/` 只有 6 个文件、根 `package.json` 只有 5 个脚本（`typecheck` / `test` / `test:all` / `check:docs` / `docs:check`）、`docs/` 只有 12 篇。内部仓库的 17 个根脚本、`pnpm yuedu`、`scripts/source-tdd.mts`、802 篇 docs **不在公开快照里**，这是发布裁剪，不是仓库缺陷（见 §11.1）。

---

## 2. 五分钟：最小可跑书源

### 2.1 硬判据只有一条

Legado 源被认领的硬判据是「`bookSourceUrl` 非空」（`packages/core/src/contract/source-kind.ts:44`）。编译器另外给两类提示：没有搜索入口、没有详情/目录规则（`packages/engine-legado/src/model/book-source.ts:296`、同文件 `:298`）。`bookSourceName` 在 schema 里必填（`packages/engine-legado/schema/book-source.schema.json`）。

因此**能保存**不等于**能出内容**。最小可跑骨架：

```json
{
  "bookSourceName": "示例站",
  "bookSourceUrl": "https://example.com",
  "bookSourceType": 0,
  "searchUrl": "/search?q={{key}}&page={{page}}",
  "ruleSearch": {
    "bookList": "class.result@tag.li",
    "name": "tag.h3@tag.a@text",
    "bookUrl": "tag.h3@tag.a@href"
  }
}
```

四个阶段的数据流：

```text
searchUrl + ruleSearch → 列表项（含 bookUrl）
bookUrl + ruleBookInfo → 详情（书名/作者/简介/封面 + tocUrl）
tocUrl + ruleToc      → 章节列表（chapterUrl）
chapterUrl + ruleContent → 正文
```

`detail` 的入口参数 `id` 是上一阶段 `payload` 的 JSON 字符串，`bookUrl` 从里面取（`packages/engine-legado/src/engine.ts` 的 detail 分支）。

### 2.2 七步写源法

| 步骤 | 做什么 | 怎么确认没做错 |
|---|---|---|
| 1 | 填 `bookSourceUrl` + `bookSourceName` | 保存不报「不是书源」 |
| 2 | 在浏览器里搜一个词，确认搜索 URL 的规律 | 地址里能看到关键词与页码两个变量 |
| 3 | 写 `searchUrl`（`{{key}}` / `{{page}}`） | 单动作试跑 `search` 返回非 0 条 |
| 4 | 写 `ruleSearch.bookList` + `name` + `bookUrl` | 列表出卡片，点进去 URL 正确 |
| 5 | 写 `ruleBookInfo`（含 `tocUrl`） | `detail` 返回书名与 `tocUrl` |
| 6 | 写 `ruleToc` 三件套 | `detail` 的 `chapters` 非空且顺序正确 |
| 7 | 写 `ruleContent.content` | `content` 返回段落，图片/翻页正确 |

顺序不能反：**书名规则为空会直接丢条目**（`engine.ts:3025-3037`，取不到 `title` 就 `continue`），所以第 4 步不通时，后面几步看到的数据都不可信。

### 2.3 一个条目怎么被求值

```text
GET /search?q=遮天&page=1
  → 响应 HTML 作为文档
  → bookList: class.result@tag.li   得到 N 个 <li>
  → 每个 <li> 作为新文档求值：
       name    = tag.h3@tag.a@text
       bookUrl = tag.h3@tag.a@href（相对地址按响应 URL 补全）
  → name 为空 ⇒ 丢弃该条；否则生成 UnifiedItem
```

证据：列表项逐字段求值、`isUrl=true` 补全、书名空即跳过（`engine.ts:3024-3040`）；`bookUrl` 为空时**回落成当前搜索页 URL**（`engine.ts:3039-3040`），所以「点进去还是列表页」先查 `bookUrl` 规则。

### 2.4 列表分页的真实判据

- 页码从 1 开始。
- `hasMore` 的判据是「本页解析出至少 1 条」**或**「解出了 `nextUrl`」；`pageCount` / `total` 恒为 0（`engine.ts:3145`）。
- 源不需要（也无法）告诉引擎总页数；某一页返回空、且没有 `nextUrl`，翻页自然停止。
- **两种翻页并存**（R27 起）：
  - 页码型：`{{page}}` / `<1,2,3>`。请求里不带 `nextUrl` 时按 `page + 1` 重放模板（`engine.ts:2884-2890`）。
  - 链接型：`ruleSearch.nextUrl` / `ruleExplore.nextUrl` 解出的 URL 写入 `page.nextUrl`（`engine.ts:3102-3146`）；调用方翻页时把它回传，引擎**直接请求该 URL**，不再按页码重放。未配置 / 求值为空 / 字面量 `null` / 求值抛错 ⇒ **不产出该字段**（不拿空串冒充「有下一页」）。
- 链接型写法（页面给「下一页」链接的站）：

```json
{
  "ruleSearch": {
    "bookList": "class.list@tag.li",
    "name": "tag.a@text",
    "bookUrl": "tag.a@href",
    "nextUrl": "class.pager@tag.a.next@href"
  }
}
```

目录与正文的翻页仍是**规则**（`nextTocUrl` / `nextContentUrl`，见 §5.6），不是页码模板。

---

## 3. 字段全表（只列引擎真读的）

Legado schema 共 117 个字段：33 个顶层 + 84 个规则组字段（`SearchRule` 11、`ExploreRule` 10、`BookInfoRule` 12、`TocRule` 10、`ContentRule` 11、`ReviewRule` 30）。下表只列**有代码路径读取**的字段；保留但不读的字段见 §8 反例表。

### 3.1 顶层字段

| 字段 | 作用 | 证据 |
|---|---|---|
| `bookSourceUrl` | 主键；源身份与同站判定的基准 | `contract/source-kind.ts:44` |
| `bookSourceName` | 展示名（schema 必填） | `book-source.schema.json` |
| `bookSourceGroup` / `bookSourceType` / `bookSourceComment` | 分组 / 0~4 类型 / 备注 | `contract/types.ts` 的 `bookSourceType` 取值 |
| `enabled` / `enabledExplore` | 总开关 / 发现入口开关 | `contract/types.ts` |
| `header` | 源级请求头（JSON 字符串或 `@js:`） | `packages/core/src/net/source-headers.ts` |
| `jsLib` | 公共 JS 库（与规则代码分作用域） | `packages/core/src/contract/engine.ts:215-229` |
| `loginUrl` / `loginUi` / `loginCheckJs` | 登录三件套 | `engine.ts:3913` 起 |
| `coverDecodeJs` | 封面解密脚本 | schema 的 `coverDecodeJs` |
| `searchUrl` / `exploreUrl` | 搜索入口 / 发现分类 | `engine.ts` 的 list 分支、`:2015` 起 |
| `bookUrlPattern` | 命中时走「精确搜索」捷径 | `engine.ts:2921-2960` |
| `ruleSearch` / `ruleExplore` / `ruleBookInfo` / `ruleToc` / `ruleContent` | 五组规则 | 见 §3.2 |

### 3.2 五个规则组

| 组 | 引擎真读的键 |
|---|---|
| `ruleSearch` | `bookList` / `name` / `author` / `intro` / `kind` / `lastChapter` / `updateTime` / `bookUrl` / `coverUrl` / `wordCount` |
| `ruleExplore` | 与搜索同构，分类来自 `exploreUrl` |
| `ruleBookInfo` | `init` / `name` / `author` / `intro` / `kind` / `lastChapter` / `updateTime` / `coverUrl` / `tocUrl` / `wordCount` |
| `ruleToc` | `preUpdateJs` / `chapterList` / `chapterName` / `chapterUrl` / `formatJs` / `isVolume` / `isVip` / `isPay` / `updateTime` / `nextTocUrl` |
| `ruleContent` | `content` / `subContent` / `title` / `nextContentUrl` / `webJs` / `replaceRegex` / `imageStyle` / `imageDecode` / `callBackJs` |

`ruleBookInfo.init` 会把任意对象/元素设为后续字段的文档（JSON 接口必用）；`preUpdateJs` 在详情请求前执行一次；`formatJs` 逐章格式化标题。

### 3.3 RSS 字段

RSS 是 Legado `RssSource` 的 45 个字段（`packages/engine-rss/src/model/rss-source.ts:6-13`）。**与书源不是同一套编号**：RSS 的 `type` 是 0 网页 / 1 图片 / 2 视频。

| 字段 | 含义 |
|---|---|
| `sourceUrl` / `sourceName` | 主键 / 名称 |
| `ruleArticles` | 列表规则；为空走**默认 RSS/Atom 解析** |
| `ruleTitle` / `ruleLink` | 标题 / 链接（有列表规则时必填） |
| `ruleDescription` / `ruleContent` | 摘要 / 正文 |
| `rulePubDate` / `ruleImage` | 时间 / 图片 |
| `ruleNextPage` | 下一页：`{{page}}` 模板 / `PAGE` / 规则解析三种 |
| `sortUrl` | 分类（`名称::url` 多行，或 `@js:`） |
| `singleUrl` | 单 URL 源（整源当一篇文章打开） |
| `nextContentUrl` / `startHtml` / `shouldOverrideUrlLoading` | 正文追页 / 渲染壳 / 跳转接管（识别特征，见 §6.2） |

### 3.4 AppleCMS 字段

必填主键 `apiUrl`（也接受 `api` 或 `cms.base`），其余可选（`packages/engine-maccms/src/model/cms-source.ts:123`）。请求由 5 个语义参数拼成，参数名可被源覆盖（`:67-73`）：

| 语义 | 默认参数 | 默认值 |
|---|---|---|
| 动作 | `ac` | 列表/搜索 `videolist`、详情 `detail`、分类 `class` |
| 关键词 | `wd` | — |
| 页码 | `pg` | 1 |
| 分类 | `t` | — |
| 详情 id | `ids` | — |

其他真读字段：`format`（`json` / `xml`）、`header`、`playUrl`、`playSplit`、`pageSize` / `limitParam`、`extraParams`、`blacklist`、`blackId`、`siteDomains`。

### 3.5 TVBox 字段

配置核心是 `{ sites: [...] }`，站点字段：`key` / `name` / `type` / `api` / `ext` / `jar` / `playUrl` / `playerType` / `searchable` / `quickSearch` / `filterable` / `hide` / `categories` / `header`（`packages/engine-tvbox/src/config/model.ts`）。`ext` 由站点实现决定，本仓原样透传、不解释。

> 上表未列出的字段，一律按「保留但不求值」处理（如 `concurrentRate`、`ruleReview`、`sourceRegex`、`payAction`）；把它们写成可用能力是常见错误，见 §8。

---

## 4. 选择器与 JS 约定

### 4.1 一条规则的四层语义

从外到内：

1. **组合符** `&&` / `||` / `%%`：把多条规则拼起来（`packages/core/src/selector/rule-analyzer.ts:6-11`）。
2. **段切分**：`<js>…</js>`、`@js:`、`@webjs:` 把规则切成 JS 段与普通段（`rule-analyzer.ts:18-25`）。
3. **模式识别**：`@css:` / `@@` / `@xpath:` / `@json:` / `$.` / `/` 决定用哪个后端（`rule-analyzer.ts:255-275`）。
4. **清洗**：`##正则##替换`。

### 4.2 Default（jsoup 简写）

默认模式**不是标准 CSS**，而是 Legado 的 jsoup 简写：

- `@` 是分级分隔符：`class.list@tag.li@tag.a@href` = 「class=list 内找 li，再找 a，取 href」。
- 每段可以是 `class.X` / `id.X` / `tag.X` / `text.X`（按自身文本包含筛选）/ `children`，也可以是标准 CSS。
- 末段是**关键字或属性名**：只有 `text` / `textNodes` / `ownText` / `html` / `all` 有专门语义（`packages/core/src/selector/css.ts:32`），其余单 token 一律当属性名，例如 `chapterUrl: "href"`、`isVolume: "isv"`。
- 位置 DSL：`tag.li.0`、`tag.li.-1`、`tag.li[0:10]`、`tag.li[-1:0]`、`tag.li[!0:-1]`（`css.ts:59-186` 的索引解析）。
- `:eq/:gt/:lt/:contains/:containsOwn/:matches/:matchesOwn` 由兼容层实现，**不是** nwsapi 原生行为（`packages/core/src/selector/jsoup-select.ts`）。

### 4.3 CSS

写 `@css:` 前缀时，**最后一个 `@` 之前整体是选择器，之后是属性**（`css.ts:472-490`）。例如 `@css:.content p@text`。

- `class.X` 这种简写只在 Default 模式生效；`@css:` 里请写标准 `.X`。
- 标准 CSS 没有 `:contains`；本仓由兼容层接管。

### 4.4 XPath

- 以 `/` 开头或写 `@xpath:` 即进入 XPath 模式（`rule-analyzer.ts:263`）。
- 条目子规则里的前导 `//` 会被相对化成 `.//`（`packages/core/src/selector/xpath.ts:19`）。
- **严格按 XPath 1.0**：取文本写 `/text()`，取属性写 `/@href`；`//a@text` 是语法错，会直接报错并给出改法（`xpath.ts:45-66`）。

### 4.5 JSONPath

- 以 `$.` / `$[` 开头，或 `@json:` 前缀（`rule-analyzer.ts:266`）。
- **列表规则要求命中数组**；命中对象/标量视为「没命中」，这样 `||` 才会继续试下一个备选（`packages/core/src/selector/jsonpath.ts:123`）。
- 字符串结果若是对象/数组会 `JSON.stringify`，不会变成 `[object Object]`（`jsonpath.ts:178`）。
- 支持内嵌 `{$.id}` 拼 URL。

### 4.6 组合符与清洗

- `||`：第一个**非空命中**生效；取到空串不算命中。
- `&&`：全部执行并拼接。
- `%%`：交织合并。
- `规则##正则##替换`：先取值再替换。四段及以上时只替换第一个匹配（`rule-analyzer.ts` 的 `splitClean`：`replaceFirst = parts.length > 3`）。
- 只写 `##正则##`（规则体为空）表示「不重新取值，直接对当前结果做替换」。
- `$1`…`$99` 可引用上一级正则捕获组（`rule-analyzer.ts:102-135`）。

### 4.7 JS 段

- `<js>…</js>` 与 `@js:` 等价，大小写不敏感（`rule-analyzer.ts:19`）。
- `{{表达式}}` 是内嵌求值；若 `{{}}` 里以 `@` / `$.` / `$[` / `//` 开头，会按**规则**求值而不是 JS（`rule-analyzer.ts:321-337`）。
- JS 段里的 `result` 是上一段的值；`baseUrl`、`page`、`key`、`title`、`chapter`、`book`、`source`、`java`、`cookie`、`cache` 等绑定可用。
- **变量两套命名空间**：`source.put/get` 与 `source.getVariable/setVariable` 是两套独立命名空间；`cache` 是全局跨源。`@put:{k:v}` / `@get:{k}` 与 `java.get(k)` 走同一条取值链（`rule-analyzer.ts:700` 起 `getVarValue`）。

### 4.8 运行环境与边界

- 默认在 `node:vm` 独立上下文里跑，`process` / `require` / `Buffer` 对脚本不可见（`packages/core/src/contract/engine.ts:230-234`）。
- 每次求值独立上下文，不共享全局变量；顶层函数声明会被提升，以兼容 Rhino 的「函数声明即全局属性」。
- `jsLib` 与规则代码**分作用域**求值，避免 `jsLib` 同名函数覆盖宿主内置（`contract/engine.ts:215-229`）。
- 有纯计算超时（默认 10s，正文可到 20s）与整次行动预算。
- 可用 `let` / `const`，本仓不是 Rhino。

**沙箱四条硬约束**（R26 落地，见 `docs/adr/ADR-0006-worker-pool-crash-and-queue-timeout.md`）：

| 情形 | 你会看到什么 | 证据 |
|---|---|---|
| JS 死循环 | 预算到点 `terminate` 该 worker，本次求值以 `JS_TIMEOUT` 结束；宿主进程照常响应（探针 800ms 预算实测 814ms 切断） | `sandbox/worker-pool.ts:4540` |
| worker 崩溃（OOM / 意外退出） | 当前批 `failAll`（明确失败，不是挂住），随后摘死槽 → 补位 → 继续派发；池容量下一拍恢复 | `worker-pool.ts:4625-4633` |
| 排队超时 | 入队即记 `deadline`；池全忙/全崩时也按 `timeoutMs` 以 `JS_TIMEOUT` 结束，不会无限等 | `worker-pool.ts:4384`、`:4721` |
| 日志 | `java.log` / 超时日志 / `EngineError.rule` 共用一份脱敏：凭据串变 `token=***`，源地址与中文正文不受影响 | `sandbox/redact.ts:2-8` |

### 4.9 `java.*` 的可用面

源脚本能调的 `java.*` 是 **L1 同步桥 ∪ worker 沙箱 ∪ 规则桥 ∪ 引擎注入** 的并集（`packages/core/src/diag/java-surface.ts:25-70`）。高频且已确认可用：

| 类别 | 方法 |
|---|---|
| 网络 | `ajax` / `ajaxAll` / `connect` / `get` / `post` / `head` / `getStrResponse`（`js.ts:2275` 起） |
| 浏览器 | `webView` / `startBrowser` / `startBrowserAwait` / `getVerificationCode`（需渲染层） |
| 编码 | `base64Encode/Decode` / `hexEncode/Decode` / `md5Encode` / `md5Encode16` / `sha1Encode` / `digestHex` / `HMacHex` |
| 对称加密 | `createSymmetricCrypto`（`js.ts:2490`）与 `aes*` / `des*` / `tripleDES*` 包装 |
| 非对称 | `createAsymmetricCrypto`（仅 RSA）/ `createSign`（签名，R27；`JAVA_WORKER_METHODS` 共 **31** 个方法） |
| 文本 | `htmlFormat` / `t2s` / `s2t` / `timeFormat` / `timeFormatUTC` / `strToBytes` / `bytesToStr` |
| 文件 | `getFile` / `readFile` / `readTxtFile` / `cacheFile` / `unzipFile` / `unrarFile` / `un7zFile`（受目录白名单限制） |
| 变量 | `source.get/put` / `getVariable/setVariable` / `getLoginInfoMap` / `putLoginHeader` |

三条必须记住的边界：

1. **桥没实现的方法不抛错**：worker 的 `java` 是 Proxy，未实现方法返回空串（`packages/core/src/sandbox/worker-pool.ts:387`）。「脚本没报错但值恒空」首先怀疑方法没实现。
2. **渲染能力由宿主注入**：真正执行 `webView` 的是宿主的 `webRenderer`（`contract/engine.ts:368-376`）。没有渲染层时，`webView` 不会变出内容。
3. **`java.createSign` 可用（R27）**：签名 `createSign(charset, content, privateKey, publicKey?, type?)` —— `type` 缺省 `SHA256withRSA`（`RSA` 等价 SHA1withRSA），私钥收 PEM 或 base64 DER，返回 **base64** 签名；传了 `publicKey` 会先验签、验不过返回 `''`；**未知 `type` / `charset` 抛可读错误**（不返回空串）。宿主与 worker 两面同补（`selector/js.ts:4329`、`sandbox/worker-pool.ts:3460`）。

```json
{ "ruleSearch": { "name": "@js:java.createSign('UTF-8', key + ts + body, privateKey)" } }
```

---

## 5. URL、请求头、编码与分页

### 5.1 `,{options}` 尾巴

URL 里第一个「逗号后紧跟 `{`」的位置会把 URL 与选项切开（`packages/core/src/net/url-prep.ts:111-155`）。引擎实际读取的选项：

| 选项 | 作用 | 证据 |
|---|---|---|
| `method` | GET / POST / HEAD | `url-prep.ts:224-226` |
| `headers` | 对象或 `[[k,v]]` 数组 | `url-prep.ts:228` |
| `body` | 字符串原样；对象/数组 JSON 序列化 | `url-prep.ts` 的 option 归一 |
| `charset` | 指定 URL/表单编码与响应解码 | `engine.ts:3581-3593`、`net/charset.ts:37-51` |
| `params` | 拼进查询串 | `url-prep.ts:162-177` |
| `js` | 用 JS 改写最终 URL，`result` = 当前 URL | `engine.ts` 的 URL 脚本分支 |
| `webView` / `webJs` | 走渲染层取执行后的 DOM | `engine.ts:3735-3741` |
| `retry` / `type` | 透传字段 | `url-prep.ts` |

示例：

```text
"searchUrl": "/search,{\"method\":\"POST\",\"body\":\"keyword={{key}}&page={{page}}\",\"charset\":\"gbk\"}"
```

**常见错误**：把 `charset` 写成查询参数（`/search?charset=gbk`）——那是发给站点的业务参数，不是本仓的选项。

### 5.2 页码模板 `<1,2,3>`

`https://example.com/list_<1,2,3>.html`：第 1 页取 `1`，第 2 页取 `2`，超出长度取最后一段（`url-prep.ts:92-103`）。它和 `{{page}}` 可以混用；`{{page}}` 本质是 JS 绑定，不是专用模板（`url-prep.ts:74-81`）。

### 5.3 `header` 字段

`header` 是 **JSON 字符串**，也可以是 `@js:` / `<js>` 脚本，脚本返回一个对象字符串（`packages/core/src/net/source-headers.ts`）。求值失败不会阻断请求，会退化为默认 UA 并留痕。

```text
"header": "{\"User-Agent\":\"Mozilla/5.0\",\"Referer\":\"https://example.com/\"}"
```

**求值失败的表现**：头没带上，站点返回 403 或空列表；检修工坊的 L009/L130 能提示部分形态。脚本型 `header` 在取图代理里**只支持静态 JSON**，脚本型会被跳过并打一条 warn（`apps/server/src/app.ts` 的 `sourceProxyHeaders`）。

### 5.4 Cookie 与登录头

- 响应里的 `Set-Cookie` 会进入源级 Cookie 存储。
- 登录脚本可用 `source.putLoginHeader(...)` 写登录头，之后**同站请求**自动携带；跨站不注入（`engine.ts` 的登录头注入分支）。
- 自 `c5be11f` 起，`/api/proxy` 的源凭据也按「同站」规则裁剪（见 §7）。
- `enabledCookieJar` 是 schema 字段，但本仓的 Cookie 存储由引擎统一管理，不依赖该字段是否存在。

### 5.5 编码

响应解码的判定顺序是：**显式 `charset` → `Content-Type` 的 charset → 正文前 2KB 的 `<meta charset>` → UTF-8**（`packages/core/src/net/charset.ts:37-51`）。

- 源里声明 `,{"charset":"gbk"}` 时，URL 里的非 ASCII 字符会按 GBK 百分号编码（`engine.ts:3581-3593`）；不声明则按 UTF-8。
- POST 表单体：源未显式设置 `Content-Type` 时，会按表单编码处理；想保留原始体，显式写 `Content-Type`。
- `charset` 写 `escape` 表示**不启用自定义字符集**。

**常见错误**：GBK 站点只改响应解码、不改请求编码 —— 搜索词仍按 UTF-8 发出去，站点解出乱码，表现为「搜索 0 条」。

> 本仓**没有** `detect_charset` 这类工具，也不做 BIG5→GBK 归一。请用浏览器开发者工具看响应头 / `meta`，或直接在源里声明 `charset` 试。

### 5.6 目录与正文的分页

`ruleToc.nextTocUrl` 是**规则**，不是页码：

- 求值结果是 URL 列表（可多行/数组）；
- 单 URL 时链式追页，多 URL 时并发抓取；
- 有页数上限保护（`engine.ts:4702-4727`）。

`ruleContent.nextContentUrl` 同理：对当前正文页求值出下一页 URL，循环合并段落，直到没有下一页（`engine.ts:5999-6008`）。

**常见错误**：把 `nextTocUrl` / `nextContentUrl` 写成 `{{page}}` 模板 —— 这两个字段是「在页面上找链接」，不是页码模板。

### 5.7 动态加载与 webView

当列表/详情是 JS 渲染出来的，有两种办法：

1. **URL 选项**：在 `searchUrl` / `exploreUrl` / 详情 URL 后加 `,{"webView":true}`（`engine.ts:3735-3741`）。
2. **规则包裹**：`你写的规则##$##,{"webView":true}`、`{{@@tag.a@href}},{"webView":true}`、`@js:result+',{"webView":true}'` 都能把选项拼到最终 URL 上。

边界：

- 真正执行渲染的是宿主注入的 `webRenderer`；**没有渲染层时 `webView` 不会变出内容**。
- `java.webView(html, url, js)` 需要真浏览器（CDP）；`java.startBrowserAwait` 必须由桌面端/本机浏览器完成（`contract/engine.ts:369-389`、`engine.ts:943-976`）。
- POST + webView：Legado 是先 POST 再把 HTML 交给 WebView；本仓服务端会退化为直接渲染 URL（`engine.ts:3737`）。

**正文 `sourceRegex`（R27）**：`ruleContent.sourceRegex` **只在 webView 分支**生效 —— 渲染完成后用该正则从 HTML 里取第一个匹配的绝对 URL 当正文（音视频 / 图片直链的常见写法）；非 webView 的正文页不消费它（字段保留但不求值）；正则非法直接抛 `RULE_PARSE@request`，不会静默给空正文（`engine-legado/src/engine.ts:3824-3832`、`packages/core/src/net/render.ts:244`）。

```json
{ "ruleContent": { "content": "class.video@tag.source@src", "sourceRegex": "\\.(m3u8|mp4)(\\?|$)" } }
```

---

## 6. 分引擎：Legado / RSS / MacCMS / TVBox

### 6.1 Legado

能力：`home / category / search / detail / content / play / login`（`packages/engine-legado/src/engine.ts:2604` 的 `capabilities`）。

**详情与目录**

- `detail` 的 `id` 是上一阶段 `payload` 的 JSON 字符串；`bookUrl` 从里面取。
- `ruleBookInfo.tocUrl` 求值出目录页；不填则在详情页上跑 `ruleToc`。
- `ruleToc.nextTocUrl` 追目录页；`ruleContent.nextContentUrl` 追正文页。
- 目录为空时，引擎会区分「源没产出」与「解析失败」并留痕（`engine.ts` 的 `tocError` 分支）。

**搜索的两条捷径**

- `bookUrlPattern` 命中响应 URL 时，这次「搜索」拿回来的本身就是详情页 ⇒ 直接按 `ruleBookInfo` 解析单本（`engine.ts:2921-2960`）。
- 列表规则命中 0 条且没有 pattern 时，会尝试把响应当详情页解析一次（`engine.ts:2989-3007`），避免「搜索接口直接回详情页」的源恒 0 条。

**发现页 `exploreUrl`**

支持三种形态：`名称::url` 多行、JSON 数组、`@js:` 脚本（`engine.ts:2015-2260`）。分类项支持 `type` / `chars` / `default` / `action` / `style` 等交互字段。`exploreUrl` 是「会发 `java.ajax`」的重灾区，脚本失败会在日志里点名源。

**按内容类型（`bookSourceType`）**

| 类型 | 正文阶段行为 |
|---|---|
| 0 文本 | 规则取文本 → 按行切段落 |
| 1 音频 | 章节 URL 视为媒体直链，嗅探 `media` |
| 2 图片 | 每段是一个图片 URL，默认 `FULL` 展示 |
| 3 文件 | 同媒体类，提供下载直链 |
| 4 视频 | 播放页 / m3u8 / mp4，可再跟一层播放页 |

一个容易踩的点：**`ruleContent.content` 为空时，正文就是章节链接本身**，引擎不会去请求正文页。音乐/音频源常用这个特性。

**登录**

三类形态统一归一：纯 URL（打开浏览器人工登录）、服务端脚本（`@js:` / `<js>`）、登录表单（`loginUi` JSON 数组）。`loginUi` 每行必须有 `name`，`type` 可取 `text/password/button/label/toggle/select`。

`loginCheckJs` 是**每个请求出口都跑的响应拦截器**：脚本拿到 `result`（响应对象），可以解密响应、写登录头、记录 Cookie（`engine.ts:3913-4026`）。边界：

- 返回 `StrResponse` → 替换 url / body / code；
- 返回 code=500 → 视为「登录检测失败」，抛 `ANTI_BOT`；
- 返回其它任何值（含字符串）→ 保留原响应，不报错；
- 脚本抛错 → 保留原响应并留痕；
- 探测模式（只取响应头）跳过，避免重复副作用。

### 6.2 RSS

**识别判据（最容易卡住的第一步）**

自动识别要求源带以下特征之一：`ruleArticles` / `sortUrl` / `articleStyle` / `singleUrl` / `nextContentUrl` / `startHtml` / `shouldOverrideUrlLoading`（`packages/engine-rss/src/model/rss-source.ts:85-93`、`packages/facade/src/importer.ts:263-275`）。

因此：**只填 `sourceName` + `sourceUrl` 的标准 RSS 不会被自动识别**，必须在导入时显式选 RSS 格式（导入 API 的 `opts.format`，`importer.ts:740-741`）。

**`singleUrl` 的坑**

导入层只认布尔 `true`（`importer.ts:270`：`o['singleUrl'] === true`），引擎侧已放宽到字符串 `"true"`（`rss-source.ts:96-102`）。同一份源「引擎能跑、导入判成 Legado」通常就是这个差异。

**列表与翻页**

- `ruleArticles` 为空 → 默认 RSS/Atom 解析器；
- 有规则 → 规则解析；静态 0 条且不是 JSON 接口时，会尝试渲染层回落（仅桌面端有渲染器时）；
- 正文一律以 **HTML** 下发（`UnifiedContent.html`），不是 `paragraphs`；
- `ruleNextPage`：URL 含 `{{page}}` 就 page+1 重放；否则把解析出的 URL 通过 `page.nextUrl` 回传（`packages/engine-rss/src/engine.ts:520-527`、`:634-644`）。

RSS 的 webView 类字段（`startHtml` / `shouldOverrideUrlLoading` / `injectJs` / `preloadJs`）只影响渲染，不影响列表解析。`ajaxAwait` / `webViewGetSourceAwait` **只在 Web 端阅读器壳里注入**，RSS 规则求值环境没有；`webViewAwait` 全仓未见实现（见 §8）。

### 6.3 AppleCMS（MacCMS）

能力：`home / category / search / detail / play`（`packages/engine-maccms/src/engine.ts:292`）。**没有 `content`** —— 影视条目没有「正文」阶段。

- 请求由 `ac` / `wd` / `pg` / `t` / `ids` 五个语义参数拼成，参数名可被源覆盖（`model/cms-source.ts:67-73`）。
- `format` 为 `json` / `xml`，缺省按 URL 推断。
- 播放地址来自 `vod_play_url`，按 `$$$`（可配 `playFromSplit`）分线路，再按 `$` 与 `#` 分集。
- `blacklist` 按分类名或 id 屏蔽，`blackId` 按 `vod_id` 屏蔽，`siteDomains` 是备用域名。

**常见错误**：`apiUrl` 末尾少 `/`（拼出来的查询串可能 404）；把 Legado 的 `bookSourceUrl` 也塞进同一份 JSON（会被判成 Legado）。

### 6.4 TVBox

导入分诊（`packages/engine-tvbox/src/config/triage.ts:105` 起）：

- `type=0/1`（XML/JSON CMS）且 `api` 是 HTTP 接口 → **投影成 AppleCMS 源**，不走 TVBox 引擎（`packages/facade/src/importer.ts:473-475`）；
- `type=3/4`（spider / api）→ 入 `tvbox` 源，按 `js` / `drpy` / `catvod` / `jar` / `py` 运行；
- 多仓清单（`{urls:[...]}`）不在导入函数里展开，需要走订阅导入。

执行边界：

- `js` / `drpy` / `catvod` 由引擎内运行时执行；
- `jar` / `py` 需要 JVM / CPython 侧车；未装配时**明确报错**，不会假装空列表；
- `jar` 的分诊状态是 `planned` 而不是 `ready`：导入期不做 jar 内省，是否真能跑要等 JVM 侧车按实体判定。

> **注释漂移**：`packages/engine-tvbox/src/engine.ts:6` 的文件头仍写「`capabilities` 因此是空数组」，而 `:155` 实际是 `['home','category','search','detail','play']`。以代码为准。

---

## 7. 跨域图床取图与凭据

这一节对应 R14 的两个 P0 修复（已在 `c5be11f` 合入）。源作者需要知道「图片为什么突然 403」，而不是把它当成站点坏了。

### 7.1 三个安全件

| 文件 | 作用 |
|---|---|
| `apps/server/src/proxy-private-guard.ts` | 判定目标是否私网/回环，并在 DNS 解析后复核；跨源请求命中私网直接 403 |
| `apps/server/src/proxy-credential-scope.ts` | 源凭据类请求头**只在同站**注入；非同站丢弃并打限流 warn |
| `apps/server/src/site-same.ts` + `site-same.cases.json` | 「同站」判定的唯一口径；server 与 web 各跑同一张 18 条用例表，防两套实现漂移 |

`site-same.ts` 的语义：去掉 `www.` 后比较 `URL.host`（**含端口**），且**互为子域也算同站**。空值 / 不可解析 → 一律当异站（保守）。

### 7.2 现状行为（`c5be11f`）

| 场景 | 行为 |
|---|---|
| 浏览器带 `Origin`（含 `null`）请求私网/回环目标 | **403**，不发出上游请求（`routes/proxy/guard.ts` 的 `blockCrossOriginPrivateTarget`） |
| 不带 `Origin`（同源页面 / 服务端自调） | 保持原行为，允许回环目标（段评接口依赖它） |
| `?dnsIp=` 指定实际连接 IP | 与 URL 主机**一起判**，防「公网域名 + 私网 IP」绕过 |
| `Origin: null` 的 CORS 例外 | 只对**非私网**目标回 `ACAO: null` + `ACAC: true`；私网目标不回这组头 |
| 目标 host 与源站同站 | 源的 `Cookie` / `Authorization` / `*token*` / `*login*` 照常注入 |
| 目标 host 与源站异站 | **丢弃**凭据类头；`Referer` / `User-Agent` / `Accept-Language` 照常带（防盗链需要） |
| `pan=1` 的网盘直链 | 走平台 Cookie 通道，不受同站判据影响 |

丢弃时日志格式固定，便于 grep：

```text
[proxy-cred] host=<目标 host> sid=<源 id> dropped=<键1,键2> reason=not-same-site srcSite=<源站 host> u=<URL 前 110>
```

每 host 每 60s 最多 5 条，不会刷屏。

### 7.3 方案 A 未落地前的现状（重要）

**现状**：`sourceProxyHeaders(sid)` 把三类头合并成一个对象 —— 源 `header` 规则里的静态键、登录头、Cookie；随后**统一**过同站判据。因此，**声明式 `header` 规则里键名含 `cookie` / `authorization` / `token` / `login` 的项，在跨站取图时也会被丢弃**，即使源作者是特意写给某个图床的。

**影响**：

- 图床与源站同站（含互为子域）：不受影响；
- 图床是独立 CDN 且只校验 `Referer` / `UA`：不受影响（非凭据类照常带）；
- 图床是独立 CDN 且要求 `Authorization` / 自定义 token：**当前会 403**，日志里能看到 `[proxy-cred] ... reason=not-same-site`。

**已拍板的方案 A**（用户 2026-12-17 决定，R18-A 落地）：**声明式 `header` 规则里的凭据键跨站保留**，因为那是源作者显式写给目标站点的；登录头与 Cookie 仍严格同站。在该项落地前，不要依赖「声明式 token 跨站可用」，也不要把 token 塞进 URL 查询串来绕过（会进入日志与 Referer）。

### 7.4 已知残余面

- 公网 host 302 到私网的**重定向型 SSRF** 尚未拦（`proxy-private-guard.ts` 头注已写明）；网络门禁在 `packages/core/src/net`，本轮封闭。
- `/api/proxy` 本身仍接受任意 `u`，安全边界靠「私网判定 + 凭据同站」两层，不是 allowlist。

---

## 8. 常见误传 20 条

下表每一条都曾在外部资料或旧文档里被当作「可用能力」（或反过来被当作「不可能」）。**未标「已实现」的行只能作为反例**，写进源里会「不报错但值为空」或静默无效；标「R27 已实现」的 3 行（第 7 / 12 / 16 行）是**旧结论已被推翻**的记录，按「本仓实际」一列写。

| # | 误传写法 | 本仓实际 | 正确做法 |
|---|---|---|---|
| 1 | `@textNode` / `@textNode(2)` | 关键字只有 `text` / `textNodes` / `ownText` / `html` / `all`（`selector/css.ts:32`） | 用 `textNodes` + 位置 DSL（`textNodes.1`） |
| 2 | `@attr(data-original)` | 末段没有 `attr()` 语法，单 token 一律当属性名 | 直接写 `img@data-original` |
| 3 | `@div` / `@span` 作为提取类型 | 单 token 会被当成属性名，取 `div` 属性 ⇒ 空 | 取文本写 `@text`，取 HTML 写 `@html` |
| 4 | `ruleToc.updateJs` | `TocRule` 只有 `preUpdateJs` / `formatJs` | 请求前刷新用 `preUpdateJs`，逐章改标题用 `formatJs` |
| 5 | `ruleExplore.exploreList` / `title` | 发现分类在 `exploreUrl`，规则组没有这两个键 | 把分类写进 `exploreUrl` |
| 6 | 顶层 `bookInfoUrl` | 不存在；详情 URL 走 `ruleBookInfo.tocUrl` | 用 `tocUrl` 或详情页上的目录规则 |
| 7 | 「`java.createSign('SHA256withRSA')` 桥里没有，签名只能外部做」 | **R27 已实现**：默认 `SHA256withRSA`，未知 type / charset 抛可读错误（`selector/js.ts:4329`、`sandbox/worker-pool.ts:3460`；`JAVA_WORKER_METHODS` 31 个方法含它） | 直接调 `java.createSign('UTF-8', 串, 私钥)`，见 §4.9 第 3 条 |
| 8 | `java.utf8ToGbk` / `java.gbkToUtf8` | 桥对象没有实现，调用返回空串 | 用源级 `charset`（§5.5） |
| 9 | `java.ajax(url, timeout)` | 只接受一个参数（`selector/js.ts:2275`） | 超时用引擎整体超时，不在调用点传 |
| 10 | `java.encodeURI(str, enc)` | 第二参数被忽略（`js.ts:2223`） | 用源级 `charset` 让引擎编码请求 |
| 11 | `java.base64Decode(str, charset)` | 第二参数被忽略（`js.ts:2170`） | 先解码再自行转码，或让站点返回 UTF-8 |
| 12 | `ruleContent.sourceRegex` 「字段保留，引擎不求值」 | **R27 起只在 webView 分支求值**：渲染后按正则取第一个匹配的绝对 URL；非 webView 正文页不求值；非法正则抛 `RULE_PARSE@request`（`engine-legado/src/engine.ts:3824-3832`） | 要直链就写 `"sourceRegex": "\\.(m3u8\|mp4)"` 并给正文 URL 开 `{"webView":true}`；纯 HTTP 页用 `webJs` / `callBackJs` |
| 13 | `ruleContent.payAction` | 字段保留，引擎不求值 | 付费章在外部处理 |
| 14 | `ruleReview` 段评 | 模型保留，引擎未求值（`model/book-source.ts:102-104`） | 规则源段评走服务端另一条路，不要指望规则组 |
| 15 | `checkKeyWord` 过滤搜索 | 只在 schema / 探针出现，搜索主流程不读 | 在 `bookList`/`name` 规则里自行过滤 |
| 16 | 「`ruleSearch.nextUrl` 翻页不存在，请求里的 `nextUrl` 也不被消费」 | **R27 起两条都接线**：`ruleSearch` / `ruleExplore` 的 `nextUrl` 写入 `page.nextUrl`（`engine-legado/src/engine.ts:3102-3146`），回传时直接请求该 URL（`:2884-2890`）；未配置 / 空 / `null` / 抛错 ⇒ 不产出该字段 | 链接型写 `"nextUrl": "class.pager@tag.a.next@href"`（见 §2.4）；纯页码站仍用 `{{page}}` / `<1,2,3>`；目录/正文用 `nextTocUrl` / `nextContentUrl` |
| 17 | RSS 规则里用 `ajaxAwait` / `webViewAwait` | 只在 Web 端阅读器壳注入，RSS 求值环境没有 | 用 `java.ajax` 或 `java.webView`（需渲染层） |
| 18 | `concurrentRate` 会限频 | 字段保留；引擎没有读它做节流，诊断却建议设置（`diag/diagnose.ts:126`） | 降并发在调用侧做；不要指望源字段 |
| 19 | 「Rhino 环境，必须用 `var`」 | 本仓是 `node:vm`，`let` / `const` 正常（`contract/engine.ts:230-234`） | 按现代 JS 写，顶层函数仍会被提升 |
| 20 | 「CSS 优先级 class > id > tag」 | 标准特异性是 **id > class > tag**，本仓由 nwsapi 求值 | 需要覆盖时提高特异性，不要依赖错误口诀 |

---

## 9. 排障：L131 与检修工坊

### 9.1 四类工具

| 工具 | 做什么 | 证据 |
|---|---|---|
| 规则 lint | 静态检查已知错误形态 | `packages/core/src/diag/rule-lint.ts:635-658` 的码表 |
| 单字段试跑 / 选择器探针 | 给一条规则 + 一份内容，报命中数、样本、耗时、错误码 | `diag/probe.ts` |
| 失败归因 | 错误码 → 可能原因 → 下一步 | `diag/diagnose.ts:236` |
| 登录 UI 检查 | `loginUi` 能否渲染、按钮函数是否有定义 | `diag/login-ui-check.ts` |

Web 入口在 `apps/web/src/WorkshopEditor.vue`：体检面板按 ERROR/WARN/INFO 分组、点击跳到字段；单字段试跑与探针；试跑物料按 tab 隔离。

### 9.2 lint 码表（与本轮相关的）

| 码 | 含义 | 处理 |
|---|---|---|
| L001 | 解构参数缺括号（`.map([a,b]=>`） | 改成 `.map(([a,b])=>` |
| L002 | JS 片段含不可见字符（零宽/BOM） | 删掉（可自动修） |
| L003 | `@js:` 之后还有选择器/正则后缀 | 把 `@js:` 移到规则最后一段 |
| L004 | 列表规则以属性读取结尾 | 列表给元素选择器，不要 `@text`/`@href` 收尾 |
| L006 | `{{…}}` 占位符缺闭合 | 补齐 `}}` |
| L007 | POST `body` 不是 String 形态 | 用 `String(...)` 或字符串字面量 |
| L008 | JS 语法错（`new Function` 编译失败） | 按提示行修；常见是未闭合正则/引号 |
| L009 | 严格模式必填字段缺失 | 按模板补齐 |
| L010 | 求值会被强留 L1（同步阻塞） | 见 `needsJavaBridgeL1` |
| L011 | `searchUrl` 无关键词占位 | 加 `{{key}}` 或改成 POST 体 |
| L120~L126 | RSS / 订阅源规则形态 | 按提示改列表、标题、链接、翻页 |
| L130 | 引擎契约依赖（选项串 headers / `callTime()` / `getElements()`） | 按提示换成受支持写法 |
| L131 | **源调了桥未实现的 `java.*`** | 换已实现方法，或改成分步规则 |

### 9.3 L131 怎么看

L131 的判据是「源里调了但桥没实现」的 Java 方法名单（`diag/rule-lint.ts:525-586`），名单本身从桥/worker 导出，不手维护。

- 出现 L131 ⇒ **运行时不会报错，只会返回空串**；不要再去怀疑选择器。
- 修复顺序：① 换成 §4.9 表里的已实现方法；② 如果只是编码/时间格式，改用规则或源级选项；③ 确实需要的能力记到「能力缺口」，不要用 `try/catch` 掩盖。
- L131 是**静态**的；运行期没有等价告警，所以保存前先看这一条。

### 9.4 排障顺序（从便宜到贵）

1. **先看 lint**：L001~L011 是静态可判定的，改完再跑；
2. **单字段探针**：用真实页面物料测「这一条规则」，不要整源重跑；
3. **`/api/run` 的 `search`**：确认列表能出条目；
4. **`detail`**：确认 `tocUrl` 与目录；
5. **`content`**：确认正文与翻页；
6. **最后才看全链路 trace**：错误码在 `diag/diagnose.ts` 有对应解释。

顺序的理由：后面的阶段依赖前面的产物（`bookUrl` → 详情，`tocUrl` → 目录，`chapterUrl` → 正文）。前面错时，后面看到的「0 条」没有诊断价值。

### 9.5 常用调试开关

| 变量 | 作用 |
|---|---|
| `YUEDU_DEBUG_DETAIL=1` | 详情/正文逐字段留痕（规则、原始类型、输出） |
| `YUEDU_NET_MAX_BODY_MB` | 文本响应体积护栏 |
| `YUEDU_JS_VM=0` | 回退 worker 全局求值（默认在 vm 里） |
| `YUEDU_JS_CONTENT_TIMEOUT_MS` | 正文纯计算超时 |
| `YUEDU_TOC_CONC` / `YUEDU_TOC_CONC_MAX` | 目录并发模式 / 上限 |

单动作试跑：`POST /api/run` 接受 `sourceId` / `action` / `keyword` / `page` / `filters` / `id` / `extra` / `nextUrl`。

---

## 10. 示例索引

以下 10 个示例都能被本仓解析器接受（字段名与 JSON 结构按 schema；域名与选择器均为虚构）。示例只给关键字段，省略的字段按默认值处理。

### 示例 1：HTML 搜索

```json
{
  "bookSourceName": "示例站·搜索",
  "bookSourceUrl": "https://example.com",
  "bookSourceType": 0,
  "searchUrl": "/search?keyword={{key}}&page={{page}}",
  "ruleSearch": {
    "bookList": "class.book-list@tag.li",
    "name": "tag.h3@tag.a@text",
    "author": "class.author@text##作者：##",
    "coverUrl": "tag.img@src",
    "bookUrl": "tag.h3@tag.a@href",
    "intro": "class.intro@text"
  }
}
```

常见错误：`bookList` 少了 `@tag.li`（命中容器而不是条目）；`bookUrl` 为空会回落成搜索页 URL（`engine.ts:3039-3040`）。

### 示例 2：详情 + 目录

```json
{
  "bookSourceName": "示例站·详情",
  "bookSourceUrl": "https://example.com",
  "bookSourceType": 0,
  "ruleBookInfo": {
    "name": "id.info@tag.h1@text",
    "author": "id.info@tag.p.0@text##作者：##",
    "coverUrl": "id.info@tag.img@src",
    "intro": "id.intro@html",
    "tocUrl": "id.list@tag.a@href"
  },
  "ruleToc": {
    "chapterList": "id.list@tag.dl",
    "chapterName": "tag.a@text",
    "chapterUrl": "tag.a@href",
    "isVolume": "tag.a@isv",
    "nextTocUrl": "class.pager@tag.a.-1@href"
  }
}
```

常见错误：目录在另一个域时忘配 `tocUrl`；`nextTocUrl` 取到「上一页」链接。

### 示例 3：正文 + 翻页 + 清洗

```json
{
  "bookSourceName": "示例站·正文",
  "bookSourceUrl": "https://example.com",
  "bookSourceType": 0,
  "ruleContent": {
    "content": "id.content@html",
    "title": "id.chapter-title@text",
    "nextContentUrl": "class.next@tag.a@href",
    "replaceRegex": "##<script[\\s\\S]*?</script>##"
  }
}
```

常见错误：`content` 用 `@text` 导致段落全挤成一行（按行切段，`@html` 更能保留 `<p>` 边界）；`replaceRegex` 写成不带 `##` 的裸正则。

### 示例 4：JSON 接口

```json
{
  "bookSourceName": "示例站·JSON",
  "bookSourceUrl": "https://api.example.com",
  "bookSourceType": 0,
  "searchUrl": "/v1/search,{\"method\":\"POST\",\"body\":\"keyword={{key}}&page={{page}}\",\"headers\":{\"Content-Type\":\"application/x-www-form-urlencoded\"}}",
  "ruleSearch": { "bookList": "$.data.list", "name": "$.name", "bookUrl": "/v1/book/{{$.id}}" },
  "ruleBookInfo": { "init": "$.data", "name": "$.name", "tocUrl": "/v1/book/{{$.id}}/chapters" },
  "ruleToc": { "chapterList": "$.data.chapters", "chapterName": "$.title", "chapterUrl": "/v1/chapter/{{$.id}}" },
  "ruleContent": { "content": "$.data.content" }
}
```

常见错误：`bookList` 命中对象而不是数组（`jsonpath.ts:123` 会当没命中）；`init` 返回了数组。

### 示例 5：登录脚本

```json
{
  "bookSourceName": "示例站·登录",
  "bookSourceUrl": "https://example.com",
  "loginUrl": "@js:var u=source.getLoginInfoMap().get('账号');var p=source.getLoginInfoMap().get('密码');var r=java.post('https://example.com/api/login','user='+u+'&pwd='+p,{'Content-Type':'application/x-www-form-urlencoded'});var j=JSON.parse(String(r.body()));source.putLoginHeader(JSON.stringify({'Cookie':'sid='+j.sid}));'登录完成'",
  "loginUi": "[{\"name\":\"账号\",\"type\":\"text\"},{\"name\":\"密码\",\"type\":\"password\"}]"
}
```

常见错误：`loginUi` 不是合法 JSON 数组；脚本里用 `startBrowserAwait`（服务端跑不了）。

### 示例 6：标准 RSS（必须显式选格式）

```json
{
  "sourceName": "示例博客",
  "sourceUrl": "https://example.com/feed.xml",
  "enabled": true,
  "type": 0
}
```

常见错误：只填两个字段时自动识别不会认成 RSS（缺特征字段），导入时要显式选 RSS。

### 示例 7：规则型 RSS

```json
{
  "sourceName": "示例资讯",
  "sourceUrl": "https://example.com/news",
  "enabled": true,
  "type": 0,
  "ruleArticles": "class.post-list@tag.article",
  "ruleTitle": "tag.h2@text",
  "ruleLink": "tag.h2@tag.a@href",
  "ruleDescription": "class.excerpt@text",
  "rulePubDate": "tag.time@text",
  "ruleImage": "tag.img@src",
  "ruleNextPage": "class.pager@tag.a.next@href",
  "ruleContent": "class.article-body@html"
}
```

常见错误：`ruleNextPage` 写成 `{{page}}` 模板但入口 URL 没有 `{{page}}`（应为页码重放或链接规则二选一）。

### 示例 8：AppleCMS

```json
{
  "name": "示例影视",
  "apiUrl": "https://example.com/api.php/provide/vod/",
  "format": "json",
  "header": { "User-Agent": "Mozilla/5.0", "Referer": "https://example.com/" }
}
```

常见错误：`apiUrl` 末尾少 `/`；把 `bookSourceUrl` 塞进同一份 JSON。

### 示例 9：TVBox 站点

```json
{
  "name": "示例仓库",
  "sites": [
    { "key": "demo_cms", "name": "示例 CMS", "type": 1, "api": "https://example.com/api.php/provide/vod/", "searchable": 1 }
  ]
}
```

常见错误：`api` 写成页面地址而不是接口根；`type` 写成字符串（本仓会归一，但导出回上游可能不兼容）。

### 示例 10：发现页

```json
{
  "bookSourceName": "示例站·发现",
  "bookSourceUrl": "https://example.com",
  "enabledExplore": true,
  "exploreUrl": "[{\"title\":\"玄幻\",\"url\":\"/list/1_{{page}}.html\"},{\"title\":\"都市\",\"url\":\"/list/2_{{page}}.html\"}]",
  "ruleExplore": { "bookList": "class.book-list@tag.li", "name": "tag.h3@text", "bookUrl": "tag.a@href" }
}
```

常见错误：`exploreUrl` 的键写成 `name`（本仓认 `title`）；分类 `url` 为空却指望能点。

---

## 11. 附录

### 11.1 公开快照裁剪说明

以下三项在公开快照里「看起来缺失」，实际是发布裁剪，**不是仓库缺陷**，不要据此提修复项：

| 现象 | 公开快照 | 内部仓库 |
|---|---|---|
| 根 `package.json` 脚本少 | 5 个（`typecheck` / `test` / `test:all` / `check:docs` / `docs:check`） | 17 个，含 `check:release` / `check:web-core` / `yuedu` |
| `scripts/` 只有 6 个 | `docs-size.mjs` / `check-release-clean.mjs` / `release-notes.mjs` / `cycle-check.mjs` / `probe-sandbox-r25.mts` / `check-docs-numbers.mjs` | 另有 5 个内部脚本（`src.mts` / `source-tdd.mts` 等） |
| `docs/` 只有 12 篇 | `docs/README.md` + `guides/` 4 篇 + `adr/` 8 篇（6 篇 ADR + 索引） | 802 篇，`check:docs` 超标 0 |

README 里的 `pnpm yuedu`、`pnpm check:web-core`、`scripts/source-tdd.mts` 指向内部工具；公开快照下按「三步构建」执行即可。唯一仍需修的漂移是 `start-server.bat` 4 处写死本机绝对路径（`:24/:43/:152/:220`），保留为 P2。

### 11.2 未验证清单

以下条目本轮只在文档侧核对，未做真机/真源验证：

1. 各站点 `exploreUrl` 交互字段（`type/action/style`）在 Web 与桌面端的实际渲染差异。
2. TVBox `jar` / `py` / `catvod` 各类 spider 的真实兼容度（需要侧车与真实源）。
3. `java.getFile` 等文件 API 在不同部署方式下的 `YUEDU_JAVA_FILE_DIR` 默认值。
4. 方案 A（声明式 header 凭据跨站保留）落地后的图床行为，需 R18-A 后复测。
5. `ruleReview` 段评与 `payAction` 的产品化路径（引擎侧未求值）。

---

*本指南为 v0.3。未标注证据的句子均为写作性说明，不构成能力承诺；能力以 `11e063a` 的代码为准。*
