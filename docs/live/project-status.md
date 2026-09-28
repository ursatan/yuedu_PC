# Project-Status 项目当前状态

> 摘要：引擎主干可用（目录 100%、正文 87%、书源搜索 59%，其余失败绝大多数是站点侧）。
> 当前主线 = **阶段 1.4 用户数据上服务端**：`#66`（拍板项 + 接线层）已完成，
> **迁移已落地三个实体**（2026-09-28：书架分组 · 书架 · 书签）；**剩下四项经核实有三项不在适用范围**
> （高亮/净化规则前端没有该功能；目录与观看记录属改架构，见下）。
> 2026-09-28 另做了：待办核查一轮（3 项实为已完成、2 项真因改判）· 引擎 **类BS + 类BT** 修复
> （`#111` 咪咕阅读 0 → 2069 章）· Legado **GPL-3.0** 合规 + **发布版不含源**的打包开关 ·
> `apps/web` **补上类型检查**（`vue-tsc`，首跑 20 条错误全修，其中 5 条是真 bug）· 新类别 **类BU**
> （SQLite NUL 截断，**已在读取层统一防护**）· 源分组语义收成唯一实现 + 三处前端筛选问题修复。

---

## 当前核心目标

1. **Phase 1 · 用户数据上服务端**（P0 关键路径）：把 `apps/web` 里的 localStorage 迁到 `/api/user/*`（24 端点已就绪）。
   - 前置的 `#66`（**契约类型来源**）**已完成**：提交 `aa934ba`（2026-09-25）给 `apps/web` 加了 `@yuedu/core` 依赖 +
     接线层 `apps/web/src/user-data.ts`（封好全部端点，类型 `import type` 自 `@yuedu/core/contract`）；
     提交 `6169cd0` 又补了 `ShelfBook` 的 payload 扩展字段与 schema v1→v2 迁移。
   - ⚠️ **但迁移本身没做**：`apps/web/src/stores/reader.ts` 里仍有 **19 处 `localStorage`**，
     且 `user-data.ts` **没有被任何文件 import**（`shelf-groups.ts` 只是注释里提到 `/api/user/*`，
     文件头明确写着「存储暂时仍是 localStorage」）。⇒ 剩余＝**把 store 真正接上接线层**。
2. **Phase 0 · 长期共存线**（持续）：按缺陷类别修引擎 + 全量基线护栏，保证「按类别修，不按源修」。
3. 应用层体验按用户实测清单逐轮推进（阅读界面 / 书架 / 发现页 / 播放器 / 字典）。

---

## 待办任务列表

### 引擎 / 归因（P1）

- [x] `#111` **咪咕阅读：详情报错 / 目录 0** —— ✅ **已修（2026-09-28；类BS + 类BT 两条，见「已完成」段）**。
      服务端实测（两次 `/api/run` = 用户所见路径）：`error=null`、**chapters=2069**、
      `[detail] tocUrl out=…catalogForWap.jsp?cm=0000&bid=576873029&order=0…`。
      遗留：⚡📂17k小说同形态但**搜索阶段本身 0 条**（站点侧）⇒ 缺线上证据。
      以下保留**定案过程**（原文档的真因是误判，别照它理解）：
      原写「`tocUrl` 依赖 `@get:{bid}`（**bid 从哪 put 的待查**）」⇒ **bid 根本不是问题**，
      实测 `[put] reqId=… bid = 354235511`（`ruleSearch.wordCount = '@put:{bid:$.bookId}'` 正常生效）。
      **真因**：`engine.ts:2748` 的守卫
      `tocUrlIsRuleText = tocUrlRule.includes('##') || !/^(https?:\/\/|\/|\{\{)/.test(tocUrlRule)`
      把以 `http`/`/`/`{{` 开头的 `ruleBookInfo.tocUrl` **一律当「纯 URL」不求值**，
      而后续 `fetchRuleUrl` 的插值**只认 `{{}}`、不认 `@get:{…}`** ⇒ URL 里的 `@get:{bid}` **原样发出**。
      实测证据：`[detail] field:tocUrl out=` 就是规则原文；`[url-in] == [url-out]`
      （`…catalogForWap.jsp?cm=0000&bid=@get:{bid}&order=0&…`）⇒ 站点自然取不到目录。
      **上游权威**：`BookInfo.kt:157` `book.tocUrl = analyzeRule.getString(infoRule.tocUrl, isUrl = true)`
      —— **无条件**求值（仅受 `!book.isWebFile` 门控），而 `AnalyzeRule.kt:699-730` 用 `evalPattern`
      把规则串里**任意位置**的 `@get:{…}` / `{{…}}` 都切成 token 求值。
      **同类形态语料 2 源**（`scripts/scan-bs-url-placeholder.mjs` 收窄到该守卫唯一作用字段）：咪咕阅读 ·
      🏷17k小说（`https://h5.17k.com/list/@get:{id}.html`）。
      ⚠️ **实修比当初想的更窄**：只纳入 `@get:`/`@put:`；**不含 `{{` 起头**（交给 `interpUrl`；
      且**纯 URL 走 `getString` 会返回空串**，已锁成反向断言）· **也不含 `<js>`/`@js:`**
      （实测纳入后返回空串、更糟 ⇒ 挂成缺口，见下方独立条目）
- [ ] `#112` **Linpx**：详情空、目录 0 —— ⚠️ **症状已更新（2026-09-28 核实，原描述已不适用）**：
      · **搜索其实正常**：经真实服务端实测 **46 条**、且带 cover。
      · **详情仍 `RULE_PARSE@parse`**，错误原文＝`resp.textCount = resp.content.length` 处
        `resp.content` 为 **undefined**（源 `init` JS 第 22 行）—— **不是**原写的「`util` 是否被 put 过」。
      · 下一步＝看该接口（`api.linpx.ink`）真实响应结构，再定「源规则过期」还是「我们的封装形态不符」。
      ⚠️ **判这个源时不能用 L1 探针**：`probe-chain` 打出来的是 `[ajax:L1] ← 0 len=0`
      （本沙箱禁 spawn curl ⇒ 恒空，见 `#116`）⇒ 会得出「搜索也坏了」的错误结论。
      必须走服务端实例或 `WORKER=1`，或直接打 `/api/run`。
- [ ] `#127` 发现页 `explore` 可能选中**空 URL 的标题行**（禁漫天堂 `home` 实测 HTTP 200 但 items=0，
      实际请求丢了 `?o=mr&page=1`）。**不要先改代码**：先读 Legado `usedIndexes` 语义再定
      —— 核查（2026-09-28）：全仓**无任何 `usedIndexes` 实现** ⇒ 本条**确实未动**，仍是有效待办
- [x] 类BS（**✅ 已修 2026-09-28，见「已完成」段；`<js>` 形态仍是缺口**）**URL 形状的规则被守卫误判为「纯 URL」而不求值** ——
      `engine.ts:2748` 的 `tocUrlIsRuleText` 用「是否以 `http`/`/`/`{{` 开头」判定要不要走规则链，
      但 `@get:{…}` 是**可以出现在 URL 中间**的（如 `…/list/@get:{id}.html`），
      `fetchRuleUrl` 的插值又只认 `{{}}` ⇒ 这类 URL **原样发出**。上游 `BookInfo.kt:157` 无条件求值。
      实测 2 源：**咪咕阅读 · 17k小说**（见 `#111` 的完整证据）。
      ⚠️ **口径提醒**：同形状的 `searchUrl = https://…?q={{key}}`（**399 源**）走的是**另一条路径**、
      本来就会求值，**不能算进来** —— 这是本轮扫描第一遍把 684 处 / 426 源算成影响面、被自己纠正的坑
- [ ] 类BS 遗留缺口：**URL 形状 + `<js>` 片段**（语料 1 源：🎨拷贝漫画（优++））。
      实测把它纳入规则链会返回**空串**（连目录页都不请求）、比现状更糟 ⇒ **本轮刻意未修**；
      回归锁 `tocurl-rule-chain.test.ts` 用 `skip` + 原因标注，**别以为它已修好**。
      该源搜索阶段本身已 `RULE_PARSE` ⇒ 暂时无法端到端验证
- [ ] 类BR（**本轮已量测 → 决定不动手**，留证据防重复劳动）jsoup `=`/`^=`/`$=`/`*=` 走
      `AttributeKeyPair` 的 **trim + `equalsIgnoreCase`**（`^=`/`$=` 传 `trimValue=false`）——
      上游语义确实与 CSS 的区分大小写不同。**实测量级**（`scripts/scan-jsoup-attr-sel.mjs`，485 源）：
      `=`/`^=`/`$=`/`*=` 共 **834 处**，其中**规则值含大写仅 11 处 / 7 源**（1.3%），值需 trim **1 处**。
      逐个实测最能命中的 2 例**都是源侧过期**、与大小写无关：
      · 起点 / 66书吧 `p[class^=_searchBookAuthor]` —— 真实详情页 97KB 里 `searchBook` 命中 **0 次**
      · 求书网 `[property$=Other categories]` —— 真实页 17KB 里 `describe` / `Other categories` **各 0 次**
        （大小写不敏感搜也是 0；页面实际是 `property="og:novel:category"` 那套）
      文档侧大写确实存在（实测 qidian 26.2% / qiushu 1.5%），但源作者**逐字照抄站点** ⇒ 两边天然一致。
      ⇒ **不修的理由**：完全对齐要改全部 **834 处**（文档侧大小写静态不可知，且 `=` 还要处理
      `attr(key).trim()`），换来零个已证实故障。**再动手的前提是拿到一个「两边大小写确实不同」的真实源**。
      `~=` / `!=` 已按上游语义对齐（`2713748`）。别让「上游语义有差异」自动升级成「必须改」
- [ ] `#86` 目录 0 / 正文静默空 **归因**（长期条目：用 `tmp/diag-sources.mjs` 归到已有类别）
- [ ] `#83` 站点挑战自动升级浏览器（`var seqid=` 网关挑战：得间小说 / 包子漫画）
      —— 核查（2026-09-28）：全仓**无 challenge / 网关注入实现** ⇒ 确实未动
- [ ] `#140` 响应体 8MB 上限（低优先）—— 核查（2026-09-28）：**机制其实已落地** ——
      `YUEDU_NET_MAX_BODY_MB`（默认 8，`core/src/net/index.ts:157`）+ 超限**截断** +
      `engine.ts:2477` 的 `warnOnce('net-truncated', …)` 留痕 + 契约带 `truncated` 字段
      （`core/src/contract/engine.ts:37`）+ `net-guard.test.ts` 回归锁。
      ⇒ 剩余只有一件：把「**被截断**」与「站点返回空」在**用户可见层面**分开（现在只有服务端 warn 日志），
      属低优先。**别再把它当成「功能没做」**
- [ ] 本地字典（离线词库 mdx/mdd）：**远期占位** —— 有意不做，不是欠账：
      UI 已如实提示（`ReaderOverlay.vue:563` toast「本地字典（离线词库）为远期功能，暂未实现」），
      `stores/dict.ts:23` 也写明了为什么不做假实现。**保持现状即可**

### 前端 / 用户数据（P0-P1）

- [ ] **阶段 1.4 · 前端 localStorage → 服务端**（⚠️ 原挂 `#66`，**2026-09-28 拆清标签**）：
      · `#66` ＝「web 端**契约类型来源**」这一个**拍板项** + 接线层 ⇒ **已完成**（`aa934ba` / `6169cd0`），
        **不要再把它当待办**（用户已指出「#66 早已完成」，核对属实）。
      · **✅ 已开工（2026-09-28）**，按用户拍板的策略（见下）做完了**三个实体**：
        - **书架分组**（第一批）：先修了接线层的真缺陷 —— `user-data.ts` 把 7 个 list 端点声明成
          **裸数组**，而路由返回 `{total, <key>}` 信封（`apps/server/src/index.ts:470/509/536/563/590/626/669`）
          ⇒ `listGroups().length` 恒为 `undefined`。**因为接线层一直没人 import，这个类型谎言藏了 3 天**
          （唯一例外 `/books` 确实是裸数组）。顺带修 `getBook` 的 `| null`（实际 404 抛错）与
          `getCacheValue` 的返回类型（实为 `CacheEntry[]`）
        - **书架**（第二批）：`SHELF_PLAN` 走**增量推送**（`createPusher` → `pushDiff`）而不是全量对齐 ——
          `saveShelf()` 被 12 处调用，其中 `saveProgress`（每翻一章）/`recordProgress`（播放中节流上报）
          是热路径，全量对齐对 100 本书是 **101 个请求/次**。新增
          `utils/user-map.ts`（42 字段逐条对照）+ `mergeLocalExtras`（回填契约里**没有**的三项：
          `lastChapter.payload` / `progressSec` / `durationSec`）
        - **书签**（第二批）：契约恰好 **8 个字段**；本仓扩展的 `sourceId` 由本地缓存回填；
          `currentBookmarks` 在 `sourceId` 为空时**回落到按书名**匹配（Legado 原口径），
          否则另一台设备加的书签在 UI 上会「凭空消失」
        - 新增 `apps/web/src/utils/server-sync.ts`（**策略唯一实现**）+ `shelf-groups.ts` 的
          `shelfGroupToContract` / `contractToShelfGroup`（8 字段逐条对照）
        - `reader.ts`：`saveGroups()` / `saveShelf()` / `saveBookmarks()` 改「本地缓存 + 推服务端」；
          新增 `hydrateGroups()` / `hydrateShelf()` / `hydrateBookmarks()`（`main.ts` **在 mount 前** await）
        - **验收**：单测 `apps/web/tests/{server-sync,user-map}.test.ts` **22/22**（规约 + 往返稳定性 +
          增量推送 + 闸门 + 主键转义）· `scripts/probe-shelf-bm-sync.mjs` **26/26**（**真浏览器**：
          ① 书架/书签一次性搬迁 ② 服务端为准 **且契约里没有的字段被回填** ③ 启动瞬间写入被闸门拦下
          ④ 书签 `sourceId` 回填 ⑤ 管理模式「禁止更新」→ 服务端 `canUpdate=false`）
        · 分组的老探针 `tmp/probe-groups-sync.mjs` 仍是 **8/8**
      · **同步策略（用户 2026-09-28 拍板，剩余实体照此办理）**：启动时读服务端；**服务端非空 ⇒ 服务端为准**；
        服务端空且本地有数据 ⇒ **一次性搬迁**；写入 = **本地缓存 + 推服务端**；离线 ⇒ 留 `pendingSync`
        下次启动重传（不丢数据）
      · ⚠️ **「服务端非空 ⇒ 服务端为准」的必然代价**（写下来免得以后被当成 bug）：
        同一台设备上**服务端已有数据**时，本地那些服务端不知道的条目会被丢弃。
        正常路径不会踩到（首次接触服务端时它是空的 ⇒ 走一次性搬迁），但**换设备/换数据目录**时要注意
      · **「剩下四项」的核实结论（2026-09-28，逐项查过代码/端点 —— 三项其实不在「同一套路」适用范围）**：
        - **高亮划线（`highlights`）**：端点在（`GET/PUT/DELETE /api/user/highlights`），但**前端根本没有这个功能**
          （Phase 2「划线高亮」还没做；`apps/web` 里只有一条无关的「未读角标高亮」注释）⇒ **没有可迁移的数据**。
          等 Phase 2 落地时直接「写时双写」即可，不是迁移问题
        - **净化规则（`replaceRules`）**：端点在，但前端只有**源规则**里的 `ruleContent.replaceRegex` 编辑
          （规则工坊），**没有 Legado 那种「用户级净化规则管理」**⇒ 同样没有可迁移的数据
        - **目录（`chapters`）**：端点在（`PUT /api/user/chapters` 是**整表替换**），但本仓的目录**存在 IndexedDB**
          （`chapter-cache.ts`，与正文缓存同一层）。要接就得决定「服务端是不是目录的权威」——
          那会动 `loadDetail` 的本地优先路径（5-2/5-4 是用户明确要的行为），属**改架构**而非换存储层 ⇒ **待用户拍板**
        - **观看记录（`watchHistory`）**：**24 个端点里没有对应实体**（`read-records` 是「阅读时长按书名聚合」，
          没有 cover/payload，做不了续播）。Legado 的模型是「`books` 表 + `BookType.notShelf` 位」——
          但要那么做，前端得先把 `shelf` 与 `watchHistory` **合并成一个集合**（否则同一部剧会占两行主键、两个 plan 互相删）
          ⇒ 属**数据模型改造** ⇒ **待用户拍板**
      · `shelfSort` / `readerFont` / `readerTheme` / 预缓存章数 / `navMode` / 字典规则属**纯设备 UI 项**，
        24 个端点里没有对应实体，别硬塞（硬塞＝造第二份真相源）
- [ ] `#130` 阅读设置（字号/主题）迁移 —— **用户 2026-09-26 已拍板：等 Phase 3 主题系统一起做**，不再追问
- [ ] Phase 3 主题系统（含 `#130`）：契约需新增字号字段；Legado `themeMode` 有 4 取值而本仓 Web 只有暗色系
- [x] **用户数据层的 `\u0000` 统一防护 —— ✅ 已做（2026-09-28）**：
      `sqlite.ts` 的 `all()` / `one()` 是**所有读的唯一出口**，现在统一把 **TEXT 列 `CAST(... AS BLOB)`**
      读回再还原成字符串（`CAST` 拿的是原始字节，NUL 完整保留；只 CAST TEXT 列，避免把 INTEGER 读成 BLOB）。
      列名/类型靠 `stmt.columns()` 取；**列名重复时不改写**（子查询里无法按列位区分，会读错列）并 `console.warn` 留痕。
      回归锁 `packages/core/src/__tests__/user-store-nul.test.ts`（**SQLite 与 JSON 两个实现都跑同一套断言**，
      含「重开库仍完整」「INTEGER 列仍是 number」「样本确实含两个 NUL」的防空转断言）。
      ⇒ 原先挂在「需用户拍板」的风险**已消解**（不必再改读取路径）

### 站点侧（已定性，**不做源级 hack**）

- [ ] `#94` 七猫官方 = 站点验签变更（引擎链路已实证全通）
- [ ] `#96` 晋江文学 jsLib 遮蔽内建 `Map`（等源自身修）
- [ ] `#116` `java.ajax` 在**本沙箱**恒返回空（curl 起不来）—— **归因陷阱**：查这类源前先跑
      `tmp/probe-jm-ajax-alive.mts` 确认可用，否则结论作废。
      ★ 2026-09-28 又实战踩到一次：🔞 Linpx 用 L1 探针看是「搜索也坏」，改走服务端实测
      **搜索正常（46 条）** —— 凡 `[ajax:L1] ← 0 len=0` 一律先当环境，别当结论
- [ ] 📂**网阅小说**（`book15.net`）—— 「封面/搜索都取不到」= **站点不可达**：
      真实请求 `GET https://book15.net/books/search.html?kw=剑` 直连 **25s 超时、无任何响应**。
      （源里 `coverUrl` 规则是**有**的：`img@src`；注释里带着 `//error:搜索目录失效,发现失效`）
- [ ] 🔞**蛋文库**（`danwenku.cc`）—— 「无封面」= **源侧**：站点 200 可达、搜索有 20 条，
      但源**自己没写 cover 规则**（`ruleSearch.coverUrl` 与 `ruleBookInfo.coverUrl` **都是空串**）
- [ ] ⚠️ **`bookSourceComment` / `bookSourceGroup` 有两个来源，别只认一个**（用户 2026-09-28 指出）：
      ① **源作者自标**（**也可以为空**）；② **源校验时追加** —— `bookSourceComment` 追加
      `//error:发现失效` 这类标记、`bookSourceGroup` 追加 `校验失败`（实测 📂66书吧 的
      `bookSourceGroup` = `…,校验失败`）。
      ⇒ 看到这类标记**既可能是作者写的、也可能是校验加的**，都只说明「某次校验没过」，
      **仍必须做引擎内复现**（反例：咪咕阅读注释里有 `//error:详情失效`，实际另有引擎侧原因，见 `#111`）

---

## 已完成（近期少量，全量见 archive 快照）

- [x] **2026-09-28 第三增量：SQLite NUL 统一防护 + 三处前端筛选问题（用户实测）**：
      · **SQLite 读取层统一防护**（类BU 收口）：`all()`/`one()` 现在把 TEXT 列 `CAST(... AS BLOB)` 读回再还原
        ⇒ 任何含 `\u0000` 的字段都能完整往返。回归锁 `packages/core/src/__tests__/user-store-nul.test.ts`
        （**SQLite 与 JSON 两个实现都跑**，含「重开库仍完整」「INTEGER 列仍是 number」「样本确实含两个 NUL」）。
        **端到端**：新 bundle 上写 54 字符含 NUL 主键 → 读回 54 字符完整、`name` 里的 NUL 也在
      · **规则工坊筛选框切走再回来被清空**（用户实测）：`listQuery` 是组件 `ref`，路由页面重建即丢
        ⇒ 移入 store（`wsQuery`），并**按用户要求加了分组筛选**（照书院发现页左栏）
      · **源管理「点源分类后右侧分组清单不跟着换」**（用户截图）：`groupOptions` 原遍历全部源 ⇒
        选了 maccms 仍列 legado 的分组。改为**按 `srcKind` 过滤后统计**，并在分类切换时清掉已失效的分组
        （否则列表空着而界面看不出原因）
      · **源分组语义收成唯一实现**：`stores/sources.ts` 与 `DiscoverView.vue` 此前各写了一份
        （`split(/[,，&]/)` + 未分组哨兵 + 计数）⇒ 提取 `apps/web/src/source-groups.ts` + 共用组件
        `apps/web/src/components/SourceGroupFilter.vue`（**class 名原样保留**，故既有探针继续有效：
        `probe-ui-foundation` **32/32** 通过）
      · 验收：新增 `scripts/probe-workshop-src-filter.mjs` **真浏览器 20/20**（含用 `/api/sources`
        **独立算期望值**、以及「中间步骤确实换了页」的防空转断言）· `apps/web/tests/source-groups.test.ts` **5/5**

- [x] **2026-09-28 阶段 1.4 第二增量：书架 + 书签上服务端；`apps/web` 补上类型检查；新类别「类BU」**：
      · **`apps/web` 此前根本没有类型检查** —— 没有 `typecheck` 脚本，而 vite/esbuild **只擦类型不检查**。
        已加 `vue-tsc`（devDependency）+ `"typecheck": "vue-tsc --noEmit -p tsconfig.json"`，
        `pnpm -r typecheck` 现在会覆盖它。首跑 **20 条错误**，全部修完（**其中 5 条是真 bug**，见下）
      · **装配踩坑**：`pnpm add -D vue-tsc` 之后报 `Cannot find module '@volar/typescript/lib/quickstart/runTsc'`
        —— `.pnpm/vue-tsc@…/node_modules/@volar/` 是**空目录占位**（链接没建出来），
        而 pnpm 认为「已最新」拒绝重建。修法见技能库 `pnpm-symlink-doctor` 的「实战补充」
      · ★ **类BU（新）**：`itemKey()` 的分隔符是 `\u0000`，而 **`node:sqlite` 读回时在第一个 NUL 处截断**
        （实测：写 52 字符读回 22；按原值 `WHERE k = ?` 仍能命中 ⇒ **写入完整、只有读回被切**）。
        后果：书架主键存进服务端后读回来只剩 `sourceId` ⇒ 界面表现是「书架的书互相串」。
        修法＝契约 `bookUrl` 前过 `encodeItemKey()` 可逆转义（`%`→`%25` 先做、`\u0000`→`%00`）
      · 修掉的 5 条**真 bug**（前 4 条是类型检查一开就现形的）：
        ① `SourceLoginDialog.vue` 的 `submit()` 引用了不存在的 `action`/`f`（**一点就抛 ReferenceError**）；
           按 Legado 的 `menu_ok.isVisible = !isLoginUiV2` 改：**v2 没有全局提交按钮**，该分支整段删除
        ② `DictView.vue` 用了 `playDictGif` 却**没 import** ⇒ 点「笔顺动画」抛 ReferenceError
        ③ `VideoLibView.vue` 的 `'lastEpisode' in r ? … : r.lastChapter` —— 两个字段都是可选，
           `in` 排除不掉 `WatchEntry`，且运行期真可能是「没有 lastChapter」⇒ 两次判定
        ④ `ShelfView.vue` 的 `onCreateGroup` 声明了 `show` 但 `GroupEditDialog` **不 emit 它**
           ⇒ `p.show` 恒为 `undefined`（新建分组会「不在左栏显示」）
        ⑤ ★ **`SourceLoginDialog.vue` 的 `runField()` 对 v2 少发两个参数**（顺着 ① 查上传源码时发现，
           类型检查查不出来）：Legado `SourceLoginV2Delegate.dispatch` 调的是
           `evalLoginActionV2(action, stateJson, formJson)`，而这里只发 `{action, info}`
           ⇒ 引擎拿到 `stateIn='{}'` / `formIn='{}'`
           （`engine.ts:3181-3182` 的缺省）⇒ **v2 多步登录在第二步断掉、脚本读不到用户刚填的值**。
           已按 v1/v2 分通道修，并把行的 `countdown` 接回 `startCountdown`（修前它已成死代码）
      · 另有 3 条**类型漏声明**（运行期本来是好的）：`LoginField` 缺 `key`/`value`/`countdown`
        （Legado `RowUi.kt` 里有这三个）· `reader.ts` 的 `chapter.media` 缺 `alternatives`/`format`
        （`MediaPlayer.vue` 一直在消费）

- [x] **2026-09-28 阶段 1.4「书架分组」落地（`#66` 开工第一增量）+ 协议/源策略修正**：
      · 同步策略落地（`apps/web/src/utils/server-sync.ts` = 策略唯一实现）；
        `reader.ts` 分组改为「本地缓存 + 服务端」；`main.ts` 启动时 `hydrateGroups()`
      · 先修接线层真缺陷：7 个 list 端点漏剥 `{total, <key>}` 信封（`listGroups().length` 恒 undefined）
      · 验收：单测 **8/8** · 真浏览器探针 `tmp/probe-groups-sync.mjs` **8/8**
      · **上游源码不再随包分发**：`docs/ref/legado-src/`（6 个 `.kt` 摘录）已移除，对照直接读 `F:\legado`；
        NOTICE 的 GPL 理由同步改为「语义移植/逐条对齐」（仍按 GPL-3.0 发布，取保守一侧）
      · **「发布版不含源」落地**：`prepare-dist.mjs` 加 `YUEDU_RELEASE=1` 发布模式
        （**不拷源 + 主动清掉上次开发构建残留** + 醒目提示）。⚠️ 此前开发构建会把 **482 个源**拷进
        `apps/desktop/book-482/` ⇒ 直接打包就带源发布。缺源目录是受支持状态（`hub.ts:310` 返回 `[]`）
      · **事实修正**：`bookSourceComment` / `bookSourceGroup` 有**两个来源** —— 作者自标（可空）**且**
        源校验时追加；两者都只说明「某次校验没过」，仍必须引擎内复现
- [x] **2026-09-28 引擎缺陷类别两条：类BS + 类BT ⇒ `#111` 咪咕阅读目录恢复（0 → 2069 章）**
      —— ⚠️ **这两条是「同一症状的两个独立缺陷」，只修一条都没用**，这是本轮最重要的发现：
      · **类BS（`engine.ts` 的 `tocUrlIsRuleText` 守卫）**：守卫用「是否以 `http`/`/`/`{{` 开头」
        判定要不要走规则链 ⇒ `https://…?bid=@get:{bid}&order=0` 被当「纯 URL」直接下发，
        而兜底的 `interpUrl` **只认 `{{}}`**（`engine.ts:899`）⇒ `@get:{…}` **原样发出**。
        上游 `BookInfo.kt:157` 是**无条件** `analyzeRule.getString(tocUrl, isUrl = true)`。
        修法（**窄**）：加 `tocUrlNeedsRuleChain = /^(https?:\/\/|\/)/.test(rule) && /@get:\{|@put:\{/.test(rule)`。
        ★★ **两个「刻意不含」都是踩出来的**：不含 `{{` 起头的（交给 `interpUrl`）、
        **不含 `<js>`/`@js:`**（实测纳入后返回空串、更糟）——后者作为缺口挂在待办段
      · **类BT（`@get:{k}` 不回落源变量袋）**：Legado 里 `@get:{k}` 与 `java.get(k)` **是同一条链**
        （`AnalyzeRule.kt:810-812` 的 `getRuleType -> get(param)`，链末环是 `source?.get(key)`），
        而我们的 `@get:{…}`（**8 处**）只读顶层 `variables`，「顶层未命中翻 `sourceVariable` 袋」只在
        `java.get` 那侧做了 ⇒ **同进程探针能过、服务端跨请求必空**。
        修法：取值链上收为 `rule-analyzer.getVarValue` **唯一实现**（`analyze.ts` 8 处 + `js.ts` 的
        `javaVarGet` 全部改调它）
      · **实测（服务端两次 `/api/run`）**：修复前 `out=…&bid=&order=0…`；
        修复后 `out=…&bid=576873029&order=0…`、`error=null`、**chapters=2069**
      · **回归锁**：`tocurl-rule-chain.test.ts`（3 通过 + 1 skip；含**纯 URL 不得被清空**的反向断言，
        与 `{{}}` 模板行为不变的回归断言）· `get-variable-chain.test.ts`（6/6，含
        **「`@get:{k}` 与 `java.get(k)` 结果必须一致」**这条最强断言）
      · **量级口径提醒**：类BS 影响面**只有 2 源**（咪咕阅读 / 17k小说）——
        同形状的 `searchUrl ?q={{key}}`（**399 源**）走的是另一条路径、本来就会求值；
        第一遍没收窄，把影响面算成 **684 处 / 426 源**（35 倍高估）
- [x] **`#131` 单本书「改分组」入口 —— 已关闭（2026-09-28，用户指认 + 截图证据）**：
      入口＝**书架 → 书卡标题栏右侧「✕ 管理」→ 管理模式 → 封面中间浮现「▣ 分组」**。
      代码：`ShelfView.vue:408-411`（`v-if="manageMode"` 的 `.pc-manage` 里「🗑 删除」+「▣ 分组」→
      `openGroupSwitch([r.book])`），数据层 `reader.setBookGroup` / `AddToShelfDialog` 早已就绪。
      ⚠️ **我此前判「用户答复与代码不符」是误读**：用户说的「管理」＝书架的**管理模式**按钮，
      我把它当成了 `/source-mgr` 那条**源管理**路由（那里的「分组」列是**书源**分组，是另一回事）。
      ⇒ **无需新做**。教训：指认入口时先把同名词的路由/模式分清，再下「代码不符」的结论。
- [x] **2026-09-28 待办核查一轮 → 3 项其实是「已完成/已落地」**（本节就是这次核查的产出）：
      · `#95` **Java 桥搬进 worker** —— **已完成**：`worker-pool.ts:612-640` 已有
        `setContent / getStringList / getElements / getElement` 规则桥；`js.ts:2247` 明写
        「✅ 已撤（2026-09-25，挂账 `#108` 完成）…`JAVA_RULE_API_RE` 强制留 L1」⇒ L1 回落已消除（`667da1b`）
      · `#69` **封面缺失** —— **拆分定性**（探针 `scripts/probe-69-covers.mjs`）：
        🏷🎨**腾讯漫画已修**：列表阶段与详情阶段**都产出 cover**，且走前端实际那条路
        （`/api/proxy?u=…&sid=…&cover=1`）**HTTP 200 / image/jpeg / 95160 字节 / 205ms**；
        📂网阅小说 + 🔞蛋文库 归**源侧**（见「站点侧」段，各有硬证据）
      · `#140` **响应体 8MB 上限** —— **机制已落地**（配置 + 截断 + 留痕 + 契约字段 + 回归锁），
        剩余只是「用户可见层面的区分」，已降级为低优先（见待办段）
      · `#66` **契约类型来源拍板 + 接线层** —— **已完成**（`aa934ba` / `6169cd0`），标签已从「迁移」上剥离
      ★ 同时**改判了两条待办的真因**（`#111` 不是我方原推断；`#112` 症状已变）——详见待办段
- [x] **2026-09-28 引擎缺陷类别两条**（`#129` 及同批发现）：
      · **类BP** —— 属性选择器的值**未加引号**（jsoup 允许 / CSS 拒绝）⇒ 含冒号即
        `Invalid selector`；修法＝在 `selectJsoup`/`selectJsoupFrom`/`matchesAny` 统一点补引号
        （`quoteAttrValues` 迁入 jsoup-select 作单一实现）。📘哔哩轻小说搜索报错消失。提交 `63d1c9a`
      · **类BQ** —— jsoup `~=` 是**正则 find**（`AttributeWithValueMatching`），被我们当 CSS 空白分词
        ⇒ **静默空**；语料实测 **100 处 / 59 源**（89 处含正则元字符）。提交 `2713748`
      📂永久小说同一本书 A/B：`cover`/`summary`/`tags` 从无到有，`meta` 由 `{}` 变「最新章节」
- [x] **2026-09-28（第 22~27 批）**：书架三处调整（未读完整数字 / 修「复选框点击无反应」真因 `<label>` 双触发 /
      Add 反选 / 未开始画空槽）· 阅读界面选中菜单改为「松开鼠标才弹且贴选区上方」+ 修浮层被拖选误关 ·
      **字典窗**（尺寸减半 + 多 tab「点一个查一个」+ 排序撞号修复 + **结果渲染增强**：图片补全走代理 /
      链接新标签 / 发音按钮接管 / **笔顺 GIF 可播放** / 短文本不再冒充正文）·
      **阅读浮层「最大化」**（铺满界面，但正文与底部浮动条宽度逐像素不变；关闭时自动复原）
- [x] **docs 四区重构**（live/logs/archive/ref + 总索引 + 维护规范；6 份存量文档快照归档）
- [x] 类BM（URL 选项的**对象 `body` 被丢弃** ⇒ POST 无体 ⇒ 正文恒空，语料 6 源）、类BK（`ruleContent.content`
      为空不发请求）、类BL（Referer 两段阶梯）、类BN（`getSourceHeaders` 未绑 `source`）
- [x] 书架 5-1~5-5（进度条/未读角标、详情目录本地化、更新与管理模式、预缓存窗口）+ 分组全套
- [x] 阅读界面 4-1~4-5（图片加载态、浮动进度条、目录侧滑浮层、书签、字典）
- [x] `#115` 服务端 OOM（超大目录 6.19MB / 16124 元素 ⇒ `AnalyzeRule` 加实例级 DOM 缓存，峰值 4135MB→1288MB）
- [x] `#108` `java.setContent/getElements/...` RPC 化 · `#105` worker 4MB 上限（SAB 分片）· `#93` DOM 解析共享槽（−39%）

---

## 阻塞点 & 风险

| 类型 | 内容 | 影响 / 应对 |
|---|---|---|
| ~~需用户拍板~~ **已解除** | `#66` 契约类型来源：**已定＝加 `@yuedu/core` 依赖**，且**早已落地**（提交 `aa934ba`） | **该项已关闭**，不再是阻塞；剩余是「阶段 1.4 迁移本身」，属工作量不属阻塞 |
| **环境限制** | 本沙箱**禁止 spawn curl** ⇒ `java.ajax` 恒空，`spawnSync curl EBUSY` | 最多 9 条测试恒失败（**环境非代码**）；判据 `YUEDU_DEBUG_SYNCFETCH=1`。★ 探针里看到 `[ajax:L1] ← 0 len=0` 一律先当环境（已在 Linpx 上踩过一次） |
| **代理陷阱** | 本机 `http_proxy` 指向沙箱代理：**curl 走代理、Node fetch 直连** | 「curl 能通」不能证明引擎能通；`/api/diag` 的 `env.proxyMismatch` 标此状态 |
| **站点侧不可控** | 域名失效 / 限频 / 验签变更 / DNS 污染（解析到 Facebook 等 IP） | 属「真不可达」，**不要记成回归**；归因必须走三步流程 |
| **后台进程回收** | 工具调用结束时后台进程常被回收（日志停在 listening，无崩溃栈） | 启动 + 探活/探针必须放在**同一次调用**里 |
| **数据层** | Phase 1.4 迁移未开工前，web 端用户数据仍在 localStorage（`reader.ts` 19 处） | 跨设备同步/备份做不了 |

---

## 关键里程碑

| 里程碑 | 状态 |
|---|---|
| 引擎主干可用（search→detail→toc→content 全链路） | ✅ 目录 100% / 正文 87% |
| **Phase 0 回归门禁通过** | ✅ 2026-09-21（`--diff post7` 转好 56 / 回归 12，**零代码回归**） |
| 阅读界面 4-1~4-5 + 书架 5-1~5-5 落地 | ✅ 2026-09-26 ~ 09-28 |
| Phase 1 · 用户数据上服务端 | 🟡 **已开工**（`#66` 拍板项 + 接线层已完成；2026-09-28 落地「书架分组」，剩书架/书签/观看记录） |
| Phase 3 · 主题与个性化（含 `#130`） | ⏳ 未开工 |

> 完整历史快照查看 `../archive/` 目录；变更记录看 `../logs/agent-changelog-YYYYMM.md`；
> 批次明细（第 1~23 批）见 `../archive/handover-changelog-20260928.md`。
