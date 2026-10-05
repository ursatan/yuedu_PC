# 变更日志（2026-10-05 起）

> 前一本 `agent-changelog-2026-10-04.md` 已 48.6KB（超 8000 阈值）⇒ 按命名规则 `agent-changelog-<日期>.md`
> 换新文件（属 `#263` 挂账的 logs 轮换，旧文件保留不动）。

## #282/#283/#284 —— 2026-10-05 下午 三条用户 Add（2681c1b）

- **#282 源置顶跨页统一**：根因两半 —— ① facade `SourceStore.list()` 返回 Map 插入序不看
  `customOrder`；② 前端 `setOrder` 只改行数据字段不重排 `sources` 数组。修法对齐上游
  （所有源查询 `order by customOrder asc`）：facade `list()` 全局稳定排序 + store `setOrder`
  末尾数组同口径重排 ⇒ 置顶/置底/取消全页即时生效不刷新。
- **#283 源管理操作列收拢**：常驻 = 置顶/编辑/⋯；登录（loginKind!==none 才显示）/置底/
  检验/删除进 ⋯ 菜单（opsMenuFor 一次一个 + document click 关闭）；删除沿用 confirm；
  「登录」复用 `SourceLoginDialog`。
- **#284 下拉计数/箭头居右**：FilterDropdown `.fd-text` flex:1（与 sg-text 同布局）；
  设置页主题下拉按钮 flex 化。
- **回归连环（排序改动的涟漪）**：probe-273 12/5、probe-275 19/1 —— `#282` 排序后候选池
  第一不再恒为内置 demo 源（可能是无网真实源，沙箱必失败）⇒ 两探针 T1 段补
  `ss.scopeEngine='demo'`（候选恒为可离线出数的 demo 源）；275 T4 开头恢复 all
  （死源定搜是全量池语境）。修后 273 **17/17**、275 **20/20** ×2。
- 探针坑：mock 源导入后 **id 是规范化形态**（`https://x` → `https___x`）⇒ 必须从导入响应
  `results[].id` 取回，别自己拼；工坊/源管理的类型下拉 `v-if="wsEngine==='legado'"` ⇒
  数 fd-btn 前先把引擎切到 legado。
- **改了 facade ⇒ bundle 已重打（17.2MB）+ dist 已重建，需重启 3000**。下一号 **#285**，
  主线 **#208**（WebDAV 同步 + 源分享口令）。

## #262 —— 2026-10-05 高亮规则 HighlightRule 全链路（961426a）

- 用户指定顺序 `#261` → `#262` → 回主线 `#208` 的 `#262`，本条收口。
- **契约**（`contract/user-data.ts` +~290 行）：`HighlightRule` 12 字段逐条对齐上游
  `HighlightRule.kt:23-41`（order 列名 sortOrder、默认 `Int.MIN_VALUE`；timeout 默认 3000）；
  `newHighlightRuleUuid`（crypto.randomUUID+兜底）/`emptyHighlightRule`/`highlightRuleIsValid`
  （JS RegExp 编译校验）/`normalizeHighlightRuleForRestore`/`highlightRuleAppliesToBook`
  （**scope 子串语义** = 上游 DAO `instr(scope,书名)>0 OR instr(scope,源URL)>0`，空=全局）/
  `parseHighlightRuleImport`（严格逐字段校验 + NEW/UPDATE/EXISTING 三态）/
  `mergeImportedHighlightRules`（uuid.lowercase 对齐、冲突沿用本地 id、order 全量重编 0..n-1）。
- **匹配器** `highlight-rule-matcher.ts`：literal indexOf 循环 + regex 全局 exec 循环；
  超时只在 exec 间检查（上游 DeadlineCharSequence 逐字符，JS 固有限制，注释如实说明）；
  maxMatches=10000；**未完成整批丢弃**（上游 `ReadBook.kt:292-296`，防翻页闪烁）。
  ★ **必须走 package.json 深路径 `./highlight-rule-matcher` 导入** —— 根出口连着 user-store 的
  node:sqlite，进浏览器 bundle 炸 vite build（实测）。
- **存储**：sqlite `SCHEMA_VERSION 6` 加 `highlightRules` 表（列名对齐 Room：
  `sortOrder` 存 order；唯一索引 uuid；`ON CONFLICT(uuid) DO UPDATE` **不更新 id**）；
  json store / import 快照同步；`user-data.test.ts` GLOBAL_KEYS 守卫补 `manualReplaceRuleEnabled`
  （**#261 遗留缺口**：字段加了没登记守卫测试，95!==94 才发现）。
- **服务端**：GET/PUT/DELETE `/api/user/highlight-rules`（PUT 缺 uuid 就地补、非法 400
  `INVALID_RULE`）。
- **前端**：`user-data.ts` 封装 + `stores/highlight-rules.ts`（enabledFor=isEnabled+scope 筛）+
  `HighlightRulesDialog`（列表/启停/上移下移交换 sortOrder/导入三态预览/导出剪贴板+下载）+
  `HighlightRuleEditDialog`（7 预设 + 试匹配预览**与生效同一匹配器**，命中 mark 渲染）+
  `ReaderOverlay`：`ruleMatches`（正文 titleEnd=0，本仓正文偏移不含标题）+ `titleRuleStyle`
  （applyToTitle 单独匹配 displayTitle）+ hlSegments 并入规则区间（**规则段 h=null 不可点、
  不写 highlights 表**，与上游一致）+「创建规则」接真（预填 pattern=高亮文字/scope=书名/样式沿用）
  + 阅读器「更多 → 高亮规则」（上游 `menu_highlight_rule`）。
- ★★ **探针（probe-262 29/29）抓到两个真缺陷**：
  ① **管理对话框模板漏挂 `<HighlightRuleEditDialog>`** —— import 了组件、维护了 editOpen/editDraft
  状态，模板里没有渲染 ⇒「＋新建/编辑」是死按钮（B2 dlg=false 抓到）；
  ② **服务端 PUT 响应回显请求里的 id** 而非实际入库 id —— body id=0（走 AUTOINCREMENT）响应回 0、
  uuid 冲突更新（库内 id 沿用）响应回请求带的 999999 ⇒ 改为 upsert 后**回读库**返回实际 id。
- 探针维护（UI 改版导致旧选择器过时，非功能回归）：
  - probe-256 C 段：「创建规则」从「toast 含 #262」改为「编辑框打开 + pattern 预填」（#262 接真）；
  - probe-146-book-search：① `#/search` 引擎筛选 `.cat-chip` 已换 FilterDropdown（#280）⇒ 改点
    fd-btn → fd-menu 里「演示源」项（★ 引擎 label 是「演示源」不是 'demo'，ENGINE_LABELS）；
    ② 工具栏「搜索」「离线缓存」已收进「⋯ 更多」下拉（#258 READER_TOOLS）⇒ 改点
    `[data-more="search"]`/`[data-more="cache"]`；③ `.rd-pos` 位置指示已移除 ⇒ 跳章判据改 store
    `chapterIdx===1`。
- 验证：probe-262 **29/29** · probe-256 **37/0** · probe-146-book **22/0** · probe-273 17/17 ·
  probe-275 20/20 · probe-278 11/11 · probe-279 18/18 · probe-280 18/18 · core **473/473**（+10）·
  web **311/311** · typecheck 0 错。
- **改了服务端 ⇒ bundle 已重打（17.2MB）+ dist 已重建，需重启 3000**。下一号 #282，主线 **#208**。

## 流程坑（本轮再犯/新知）

- **Edit 工具会把整文件行尾统一成 LF**：`packages/core/src/index.ts` 原是 CRLF，Edit 后
  `git diff --numstat` 变整文件规模（29/26 起步）⇒ git checkout 还原后用 python
  `io.open(newline='')` 读写转回 CRLF 才落到 5/2。**改完必须 `git diff --numstat` 自检规模**（铁律照旧）。
- 服务端 sqlite `INSERT ... ON CONFLICT DO UPDATE` 与 AUTOINCREMENT：冲突更新的 insert 尝试
  也会推 `sqlite_sequence`（A3 带 id=999999 的冲突 PUT 后，A4 的 NULL id 分到 1000000）——
  id 只需唯一正数，无碍语义，但断言别写死连续值。
- 外部实例型探针（probe-146-book-search 用 `APP` env 连已跑实例）：按纪律临时实例 =
  换端口 3534 + 独立 YUEDU_DATA_DIR + book-482 副本 + YUEDU_KV_FILE，跑完 kill 记下的 PID。

## #285/#286/#287 —— 2026-10-05 晚 单源定搜统一 / 换源弹窗重构 / 源搜索浮层（da63d24）

**#285 单源定搜展示统一**：store `doSearch` 候选收窄存活 `pickedSourceId` ⇒ `viewSourceId` 直设该源 ⇒ 直接进单源视图（列表 1→3 列，与多源聚合点单源同款）；「返回聚合结果」按钮/空态链接按 `pickedSourceId` 隐藏（多源聚合点源名进来仍显示）。

**#286 换源弹窗重构**：
- ★ 重叠根因：弹窗原挂在 `.se-scroll` 内——它是 `position:relative; z-index:1` 的**层叠上下文**，弹窗遮罩 `fixed z-90` 被关在里面，而标题栏 `.se-head` 是 z-2 的兄弟层 ⇒ 永远画在弹窗上。挪到 `.se-mask` 根层（与朗读浮条同层）解决。
- chip = 源名称 + 作者 + 最新章节（`payload.author`/`payload.lastChapter`）——原来显示的是各源书名。
- 分组筛选（watch groupSel 重搜）；☑校验作者 = `aggregatePerSrc` 新增 `authorAware` 第三参（作者并进 dedup key，`\u0002作者` 段；缺作者条目不与有作者合并）；☑按响应时间 = 卡片按各源出结果耗时升序（★ 搜索阶段引擎不返回更新时间戳，响应耗时为可排序信号，回复中已向用户说明）；⟳刷新；打开即搜（`searchedKw` 与 `keyword` 不一致自动重搜）；底部「重新搜索」去重（用户指出与刷新重叠，foot 只留关闭）。
- 点 chip 换源复用 `#274` `switchBookSource`（同名章节定位回落第一章）。

**#287 源搜索浮层**：新组件 `SourceSearchDialog`（输入框+搜索+⟳刷新；结果 = 发现页同款封面卡片 CoverImage+悬浮详情/阅读+`list-item` 三行；跨源 dedupId 归并复用 search-merge；范围 = 调用方源白名单截前 30 且标题行写明）。源管理行内 🔍 范围=该源、按钮顺序 = 🔍/编辑/置顶/⋯；发现页右栏标题行 🔍 范围=当前源（★ 路由 `/discovery/books`、左栏池 = `discoverableSources('legado')` 不含 demo 源）。置底菜单项改内联 SVG（下箭头+底端横线，与置顶组件互为镜像）。

**探针** `probe-285-287-ux.mjs` **29/29 ×2**：
- A 段 6 条（单源定搜）· B 段 9 条（换源）· C 段 9 条（浮层）+ 前置。
- ★ B 段技巧：沙箱只有一个离线可出数的源（内置 demo）⇒ **fetch 桩拦 `/api/aggregate/search` 注入合成 SSE**（双源、作者不同），dialog 真实代码路径原样跑。
- 探针踩坑三个：① `scopeEngine` 的 watch 会清 `pickedSourceId`（flush 在 microtask）——同 tick 连写两属性，watch 在 doSearch 的 await 点执行清掉选中 ⇒ 探针分两拍写（对齐真实用户操作节奏）；② B5 断言数错对象：`.sw-ln` 是 chip 内的**行**不是 chip ⇒ 拆卡判据用 chipCounts；③ 发现页左栏无 demo 源（kind 过滤）⇒ C5 断言改「scope = 当前选中源」。
- 回归：probe-273 17/0 · 275 20/0 · 278 11/0 · 279 18/0 · 280 18/0 · web 单测 313/313（+2 authorAware）· typecheck 0 错。

**下一号 `#288`**，主线 **`#208`**（WebDAV 同步 + 源分享口令）。

## #288/#289/#290 —— 2026-10-05 晚二轮 浮层翻页+历史 / 换源源数可调 / IME+封面修复（37f2895）

**#288 源搜索浮层跟进**：打开清空输入框（`kw=''`，会话结果保留；空态文案改引 `searchedKw`；「⟳ 刷新」框空回落 `searchedKw`）；搜索历史 localStorage `yuedu.srcSearchHistory`（上限 20，点/聚焦输入框弹面板：平铺 chips 点即搜 / × 单删 / 清空同步 localStorage；document 点击外部收起，不用 blur 避开 IME 时序）；滚动到底自动翻页（page 参数 + IO 哨兵 root=.dlg-body + **scroll 兜底**（headless/未渲染帧时 IO 不保险，发现页同款双保险）+ 「↓ 加载下一页」按钮 + fillViewport 不足一屏自动续载上限 4 页；空轮 ⇒ hasMore=false ⇒「已到底」）。

**#289 换源弹窗跟进**：`targetIds=ids.slice(0,30)` 硬编码 ⇒ 控制行下拉（前 10/20/30/50/100/全部=9999，watch maxSrcs 已搜过即重搜）；「⟳ 刷新」→「⟳ 重新搜索」（用户指出的交互语义），probe-285 B4 断言同步改名。

**#290 搜索页两 bug**：
- bug1 源列表弹窗输入中文失焦关闭：根因 = `@mouseleave` 收起 —— IME 候选窗是原生窗口（非 DOM 子孙），出现在鼠标位置下 ⇒ 浏览器判鼠标已离开 popup ⇒ 连输入框一起拆。改 document 级点击外部关闭（含触发按钮的容器 ref contains 判断）。
- bug2 悬浮按钮脱离封面：`.item-card`（theme.css:191）`display:flex` 默认 stretch ⇒ `.cover-wrap` 被拉伸到卡片全高（正文 summary/来源行越多越高），`bottom:0` 落到卡片底。`align-self:flex-start` 缩回封面自身高度；聚合 item-card 与单源 sg-card 共用本类一并修。发现页网格/横屏是纵向 poster-wrap（wrap 高=封面高）、列表视图按钮在正文流 —— 核查无此问题。

**探针** `probe-288-290-ux.mjs` **21/21 ×2**：
- A 段技巧：合成 IME 事件流（compositionstart/update/end + input）验证 v-model 合成守卫路径 + **鼠标移出不关/点外关**（行为变化直接断言）；★ Vue 响应式在 microtask ⇒ 派发与量测必须分两拍（同步取 rows 拿到旧 DOM）。
- B 段技巧：向 store perSrc 塞长 subtitle 条目撑高卡片 ⇒ 量测 cover-wrap/封面/悬浮条几何；CoverImage 根元素是 `img.cv-img` 或 `div.cv-gen`（cover 空时）⇒ 封面取 `wrap.firstElementChild`。
- C/D 段技巧：fetch 桩计数（验自动重搜）/ 桩按请求 body 的 page 字段分支（验翻页）。
- ★ 踩坑：A3 点击坐标 x=60 落在侧边栏 ⇒ 把路由切走 ⇒ B 段 .result-scroll 直接 null —— 外部点击坐标取页面中部空白。
- 回归：probe-285 29/0 · 273 17/0 · 275 20/0 · 278 11/0 · 279 18/0 · 280 18/0 · web 313/313 · typecheck 0 错。

**下一号 `#291`**，主线 **`#208`**（WebDAV 同步 + 源分享口令）。

## #291 —— 2026-10-05 晚三轮 浮层修正三连 + 置顶按钮同高（c04f0ea）

**#284 回归（下拉文字居中）**：`#284` 给 `.fd-text` 加 `flex:1` 撑满中间后，继承了某祖先的 `text-align:center` 就显形（引擎/类型名居中）。`.sg-btn` 一直显式 `text-align:left` 所以分组组件没事 ⇒ `.fd-btn` 补同一条保险。

**#288 bug1（未加载就翻到第 6/7 页却无新内容）**：根因 = 多数书源搜索规则不支持翻页，请求第 2 页**原样回第 1 页内容**；旧 `loadNext` 把重复条目也算「有收获」（got>0 ⇒ hasMore=true、page 前进）⇒ fillViewport 连拉 4 页页码飙到 6、内容一行不涨。修：①按 `title+bookUrl`（与 firstRaw 同口径）对本源已有条目去重，只收新条目；②空轮（0 条新内容）⇒ `hasMore=false` 且**页码不前进**（旧码 page 照加，出「第 7 页」假页码）。

**#288 bug2（换源后重开自动搜上次关键词）**：旧 `watch(open)` 有「范围变了 ⇒ 用 searchedKw 自动重搜」——那是换源弹窗「打开即搜」的语义，用户明确：**浮层不是换源**。⇒ 改**打开 = 全新会话**：kw/结果/页码/状态全量重置、绝不自动搜；`searchedIds` 随之成死状态删掉。「⟳ 刷新」语义保留（显式点击、框空回落 searchedKw 重拉本轮）。

**交互对齐发现页**：去掉「↓ 加载下一页」按钮（用户：发现页不需要按钮、全自动）——保留 fillViewport（不足一屏主动续载填满）+ IO 哨兵 + scroll 兜底；只留「⏳ 正在加载下一页…」与「已到底（共 N 页）」提示。

**置顶按钮同高**：`.pin-btn.block` 24×24 → 22×22（同行 `btn mini` 实高约 21.4px；图标 13px 无裁切）。

★ 顺手修 **probe-282 两处 #287 陈旧断言**（该轮回归漏跑 282 才漏到现在）：①B1 常驻按钮 3→4（#287 加了 🔍）；②M3 UI 置顶定位 `td:last-child button` 取的是**第一个**按钮——#287 后那是 🔍，点下去开的是搜索浮层、置顶没发生 ⇒ 改 `.pin-btn` 根类定位。
★ 又踩模板字符串注释反引号坑（本次在 probe-282 evalJs 内写 `// \`#287\`…` ⇒ SyntaxError）——第四次，彻底长记性。

**验证**：probe-288 **22/22**（D1 反转为全新会话三断言：输入框空/卡片 0/空态提示在）· probe-285 29/29 · probe-280 18/18 · probe-282 **20/20** · web typecheck 0 错 · dist 已重建。**只改前端 ⇒ 重启 3000 生效**。

**下一号 `#292`**，主线 **`#208`**（WebDAV 同步 + 源分享口令）——下一步：读上游 WebDAV 实现钉死语义再出方案。

## #208 第一批 —— 2026-10-05 深夜 源分享口令 encode/decode 纯函数（fa6b920）

**上游语义钉死（读源码，非猜测）**：
- `SourceSharePassphrase.kt`：口令 = 把公网 url 混淆成中文（17 组映射，替身随机种子=时间戳）；格式 `复制口令到阅读导入{混淆url}！sy©{过期戳}¥Legado^`；过期戳=毫秒÷1e6 取前 7 位、0=永久、decode 兼容 1/7/10/13 位；类型码 7 种；canEncode 拒含替身/切分符的 url。
- `DirectLinkUpload.kt`：Rule 5 字段（uploadUrl / downloadUrlRule / summary / compress=false / expiryDate=0）；上传走 AnalyzeUrl（本仓引擎已有同套能力）、下载链接从响应按规则提取；内置预设 3 条（喵公子网盘①②/橘涂）。
- `AppWebDav.kt`：见每日记忆（进度 6 字段/只前进不后退/syncTime 哨兵/backup zip）。

**拍板（D5~D7）**：D5=B 对齐上游直链上传 · D6=A 进度+备份恢复 · D7=A 手动读剪贴板。

**本批交付**：`packages/core/src/source-share-passphrase.ts`（零 import 纯函数，根层先例 json-loose；深路径导出）+ 单测 **9/9**（往返/映射可逆/手工替身口令互认/过期边界/invalid 对照防空转/类型码表/可复现/历史长度）。
- ★ 测试两处用例自错修正：手工口令漏写 `.`；`https://a.com` 断言写反（上游 isSupportedUrl 只查 host）。
- core 全量 **482/482** · 全仓 typecheck 0 错。

**#208 剩余批次**：②直链上传（DirectLinkUpload 对齐）③WebDAV 客户端+进度同步 ④备份/恢复 ⑤UI 集成（设置页 WebDAV + 分享口令生成 + 口令导入按钮）。
