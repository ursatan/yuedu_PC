# Agent 变更日志 · 2026-09

> 规则：**只追加，不修改已有条目**。每条格式：`[时间] 操作简述｜涉及文件｜快照/附件路径`。
> **新的条目写在最上面**（倒序，最新易读）。
> 本文件到 8000 字即新建 `agent-changelog-202610.md`，本文件保留不动。

> ★★ **阅读顺序警告（2026-09-30 晚补记）**：本文件目前**混了两套排序** ——
> 上面这批 `[时间]` 条目是**新的在上**（符合规则）；但**文件末尾**的
> `## YYYY-MM-DD（第N轮）` 段是**直接追加**的（新的在下），而**它们才是最新的工作**
> （第六/七轮 = 2026-09-30 15:40~17:20 的 `#163` 与四项实测修正，**晚于**上面 `[14:50]` 那条）。
> ⇒ **判断「上次停在哪」必须同时看两端**，只看开头会得到错误结论。
> （本文件已 **64KB**，远超「8000 字换月」的阈值 —— 与 `#157` 同属文档超标问题，待一轮归档时一并处理。）

---

[2026-09-30 14:50] **文档表格清理（用户点名两处）· `#146` 第三项「书内全文搜索」交付 ⇒ `#146` 三步全部走完 · ★ 更正上一条里的一个错误结因**｜

**一、先更正上一条（错就说错）**：上一条说「**点菜单按钮会清空 DOM 选区**」并把它写成**用户可见症状**
（「点『笔记』输入框闪一下没了」）—— **不准确**。`.rd-selmenu` 上本来就挂着 `@mousedown.prevent`
（模板注释里写着「点按钮时不要清掉选区」）⇒ **真实鼠标点击不会清掉选区**；
我观察到的是**程序化 `.click()`（探针不派发 mousedown）**才绕过它的现象。
代码里的注释已改正（保留 `noteOpen` 那道豁免，但**不再声称它是用户会遇到的 bug**）。
★ 教训：**报「真因」前先确认触发路径是不是用户真会走的路径**。

**二、文档表格清理（用户点名的两处 + 我另外发现的两处）**：
1. `backlog.md` §9 的 `|---|---|---|` **落在表体中间**（表头后没有分隔行）⇒ 移回表头之后、删表体那行；
2. §1 进度表 `#156` **重复两次** ⇒ 删掉游离的那条（保留与 `#143`/`#149`/`#153` 同批的）；
3. 另修 `#145` 行**缺行尾 `|`**、§3 的 `#158`/`#160` 两行**只有 3 列**（表头 4 列，缺「备注」）⇒ 各补备注。
★ **防空转**：没有只验「那行没了」，而是写脚本遍历四份 live 文档的**全部 21 张表**校验
「表头后必须是分隔行 / 表体不许有分隔行 / 每行列数与表头一致」，并断言 §1 里 `#156` 恰好 1 行 ⇒ **问题数 0**。

**三、`#146` 完成第三步：书内全文搜索**（`7d9f29a` 功能 · `0b0652b` 探针）
对齐上游 `ui/book/searchContent/`：逐章扫描 → 每章取正文 → 找全部命中 → **片段取关键词左右各 20 字**
（`SearchContentViewModel.getResultAndQueryIndex` 的 `length = 20`）；**增量出结果** + 可中止 + 进度可见；
列表做成侧栏第三个 tab（复用既有 `rd-side`，不另造浮层）。

★★ **探针抓到一个真分歧（本轮最值钱的发现）**：上游 Legado **阅读时就把正文写盘**，
所以它「只搜 `cacheChapterNames` 」是好用的；而本仓**刻意不在阅读时攒缓存**
（`openChapter` 的 `mode` 注释：「不在阅读时偷偷攒缓存（对源站不礼貌、也占用户磁盘）」）。
⇒ 照抄「只搜已缓存」会让用户**搜任何书都 0 条**，而界面看起来像坏了。
本仓「已缓存」的真实来源只有两个：① 手动「⬇ 离线缓存」② **书架内书籍的自动预缓存窗口**
（`#5-5`，默认当前章之后 20 章）。所以**空缓存时的说明行必须告诉用户怎么办**（已实现，探针钉住）。
★ 我第一版探针按「翻过一章就该有缓存」断言 ⇒ 失败；**不是实现坏了，是我的预期错了**。
教训：**断言失败先怀疑自己的预期**，确认「被断言的行为是不是设计如此」再改代码。

★ **两个刻意不照抄**：① **不做「净化替换」开关** —— 上游有 `replaceEnabled`，但本仓引擎
**没有净化规则的任何应用点**（全仓只有 `listReplaceRules()` 与端点）⇒ 给了就是「一个不起作用的设置」，
等 `#144` 落地再加；② **不联网抓未缓存章节**（这条与上游一致，差别只在「缓存」判定：上游看章节文件，我们看 IndexedDB）。

★ **简繁：转正文，不转查询词**（对齐上游「搜排版用的那份文本」）。本仓排版文本是显示层
⇒ 对每个已缓存章节用**与正文渲染同一个** `convertChineseBatch()` 转换后再搜。
两个好处：① 与上游同口径；② `chapterPos` 落在**显示层坐标系** ⇒ **点结果能精确跳转**
（若去转查询词，位置落回原文坐标，开着简繁时跳转会偏）。

★ 其它实现要点：`cachedChapterKeys()` **一次游标扫出 key 集合**（逐章 `hasCachedChapter` 对 2000 章的书
是 2000 次 IndexedDB 往返）；`findPositions` 对**正则非法返回 `null` 而不是空数组**
（要能区分「正则写错」与「真没命中」，上游在这里 `catch` 后**静默返回空**，铁律 3 不允许）；
★★ **零宽匹配必须手动推进 `lastIndex`**，否则 `/^/g`、`(?=x)` 这类模式会**死循环**
（Kotlin 的 `findAll` 没这问题，JS 有 —— 这条已写成回归锁）；每章 200 条护栏 + `truncated` 标记
（上游无上限，搜「的」会把列表打爆），**不静默截断**；每 20 章让出主线程，否则 2000 章会冻住界面。
命中处标记 `.rd-hl-flash` 与高亮**走同一套分段**（两套区间分别渲染会互相嵌套、重复文本），
但它**不是用户数据**（不落库、不可点删），2.6 秒自动消失 —— 没有它用户只看到「滚到某段」，找不着是哪一句。

★ **顺带记一条工具事实**：`.vue` 的**模板语法错 `vue-tsc` 不拦**（本轮少写一个 `</template>`，
typecheck 全绿，是 **build** 报 `Element is missing end tag` 才暴露）⇒ 改模板后**必须跑一次 build**。

★ 验收：单测 **11/11** · web 全量 **69/69** · typecheck 6 包全绿 ·
端到端 `scripts/probe-146-book-search.mjs` **22/22**（防空转对子：第 2 章未缓存时搜「第2章」必须 **0 条**、
缓存后必须 **≥1 条**；反向锁：结果**不许**来自未缓存的章节）。
★ 只改前端（+探针/文档）⇒ **刷新页面即可，不用重启 3000**。

**文档**：`backlog.md`（§1 进度 + §2 `#146` 改 ✅ 已交付并记下缓存分歧 + §8 划掉 `#146`、下一项 `#163` +
§9 归档一行 + 附记 + 表格清理）· `project-status.md`（摘要 + 已完成一行）· 本文件。

---

[2026-09-30 13:22] **用户纠错「主题」概念模型（⇒ 新立 `#163`/`#164`，`#145` 改判部分交付）· `#146` 高亮/笔记交付**｜
**背景（用户原话）**：「跟随系统/亮色/暗色/E-link(墨水屏)是**主题模式**；**主题**才是设置界面的：
可以设置封面、壁纸、色调等，是用于**界面**的。每本书的**阅读界面**是可以设置字号、字距、字体、
行距、缩进、简繁、边距、翻页动画、文字颜色和背景等。（legado 的主题有些是针对 Android 设备的，
不照抄，提取适用我们 Web/PC 的，有必要可增加我们自己的设置字段和功能）」

★ **我把三件事混成了一件** —— `#145` 做的其实是「主题**模式**」+「阅读样式」，却整块叫成了「主题」，
而**真正的「主题」（界面：封面/壁纸/色调）一行都没做**。逐行核实后的**正确三层**（都有出处）：
| 层 | 上游 | 内容 |
|---|---|---|
| **主题模式** | `AppConfig.themeMode`（`AppConfig.kt:52`）+ `arrays.xml:71` | 0 跟随系统 / 1 亮色 / 2 暗色 / 3 墨水屏 —— `#145` 这块**做对了** |
| **主题**（界面） | `ThemeConfig.Config`（`ThemeConfig.kt:~460`，**9 字段**）+ `assets/defaultData/themeConfig.json`（默认 **4 套**：默认/典雅蓝/黑白/A屏黑）+ `res/xml/pref_config_theme.xml` | `themeName`/`isNightTheme`/`primaryColor`/`accentColor`/`backgroundColor`/`bottomBackground`/`transparentNavBar`/`backgroundImgPath`/`backgroundImgBlur` —— **`#145` 完全漏了** |
| **封面**（属主题设置内） | `CoverConfigFragment.kt` + `pref_config_cover.xml` | 默认封面（日/夜两张）/ 显示书名 / 显示作者 / **横排** `coverHorizontal` / 保留标点 `coverKeepPunctuation` / 仅 WiFi 加载封面 —— **没做** |
| **阅读样式**（阅读界面） | `ReadBookConfig.Config`（`ReadBookConfig.kt:868`，**脚本实数 80 字段**） | 字号/字距/字体/行距/缩进/**边距/翻页动画/文字颜色/背景**/标题/页眉页脚/下划线 —— `#145` 只提取了 **9 项** |

★★ **一个必须写下来的事实（决定重构方案）**：上游的「阅读样式」是**全局的** ——
`configList`（默认 6 套：微信读书/预设1~5）+ `styleSelect` 是**全局偏好**；
`ReadBookConfig.kt:434` `val config get() = if (shareLayout) shareConfig else durConfig`，
**两条都是全局的**；而 `Book.ReadConfig`（`Book.kt:492`，**19 字段**）里**没有**字号/字距/行距。
⇒ 「每本书独立排版」在上游**没有对应实体**，要做就是**我们自己的扩展字段**
（用户已授权「有必要可增加」）。
★ 另纠正我自己一个可能被沿用的说法：`assets/defaultData/readConfig.json` 只有 **46 键**，是**旧快照**，
**不能当字段表**（真表是主构造器的 80 个）。
★ 「不照抄」清单（Android 专属，照抄就是「给了个不起作用的设置」）：`launcherIcon` · `welcomeStyle` ·
`transparentStatusBar`/`immNavigationBar` · `barElevation` · `fontScale` · `bottomBarSkin` ·
`wallpaperColorFollow`（壁纸取色）。
★ 翻页动画 `PageAnim`（`PageAnim.kt`）：**0 覆盖 / 1 滑动 / 2 仿真 / 3 滚动 / 4 无动画**（E-Ink 另有 `pageAnimEInk` 默认 4）。

**用户拍板三条**：① 阅读样式 = **全局默认 + 每本书可覆盖**；② 主题要**全面搭**（⇒ 归属 **Phase 3**，
就是 `#145` 那条线，`#145` 只做了一半）；③ 顺序 = **先推 `#146` 新功能，① 随后**。

**本轮落定（文档）**：`backlog.md` 新立 **`#163`**（主题（界面）+ 封面 + 多套命名主题）与
**`#164`**（阅读样式全面化 + 全局默认/每本覆盖）· `#145` 改判 **🟡 部分交付** ·
`#146` 的「更多阅读设置」**移出**到 `#164` · §8 顺序改为
**`#146` 剩余（全文搜索）→ `#163` → `#164` → `#144` → `#148` → `#150`** ·
`#144` 标注 `highlights` 已完成。

**代码**：`apps/web/src/utils/chapter-text.ts`（新增，正文偏移坐标系**只此一份**）·
`apps/web/tests/chapter-text.test.ts`（**9/9**）· `apps/web/src/stores/reader.ts`
（`HIGHLIGHTS_PLAN` + `hydrateHighlights` + 增删改）· `apps/web/src/main.ts`（mount 前 hydrate）·
`apps/web/src/components/ReaderOverlay.vue`（选区菜单加「划线/笔记」、分段渲染、点删）·
`scripts/probe-146-highlight.mjs`（**43/43**）。

★★ **三个实测踩到并修掉的真 bug（都值得记）**：
1. **区间与文字必须同源**：菜单/落库的文字是 `selection.toString().trim()`，而选区端点常多吃一个空格
   ⇒ `reanchor()` 判定「这个位置上不是我要的文字」，转而**全文**找那句 ⇒ **高亮被挪到另一处**
   （实测：`第1章` 被挪走）。修法：新增 `trimRange()`（**先裁区间、再由区间切文字**），
   并把 `reanchor()` 从「全章 `indexOf`」改成**只在 ±256 字窗口内取最近一次出现** ——
   ★ 讽刺的是，我原本在注释里批评老代码用 `indexOf` 首个命中，自己却在新代码里犯了同一个错。
2. **点菜单按钮会清空 DOM 选区** ⇒ `selectionchange` 的兜底把整个面板收掉
   ⇒ 表现是「点『笔记』，输入框闪一下没了」。划线不受影响（它用**已存下的** `selRange`，不再读 DOM 选区），
   修法是笔记输入展开时**不收面板**（在别处按下鼠标仍会正常收掉）。
3. **静默**：选区映射不上时只返回 `null`，控制台一片安静 ⇒ 用户「点了没反应」无从排查。
   按铁律 3 补 `domRangeToBodyEx()`（**带失败原因**）+ `console.warn` 单行留痕。
   ★ 这条留痕**当场就起了作用**：探针抓到 `why=… paragraphs=12 raw=null contentParas=12`，直接定位。

★ **探针自身也踩了两个坑**（已写进代码注释）：① 不能假设 `p.firstChild` 是文本节点（该段有高亮时
内部就是 `<span>`）⇒ 必须 `TreeWalker` 汇总段内文本节点；② 局部 `const ws = []` 与模块级 CDP `ws`
重名，**局部 `const` 的 TDZ 从函数开头就生效** ⇒ 报 "Cannot access 'ws' before initialization"，
而报错行指向无关的 `ws = new WebSocket(...)`。

★ **两处防空转断言**（本项目验收纪律）：① 「重载后仍在」必须**先清 localStorage** 再重载 ——
只断言「还在」是假通过（本地缓存本来就有一份）；② 「有效选区 ⇒ 按钮可用」必须配「空选区 ⇒ 菜单不弹」，
否则「菜单恒显示」也能通过。
★ 产出物：探针 **43/43** · 单测 9/9 · web 全量 **58/58** · typecheck 6 包全绿。
★ 只改前端（+探针/文档）⇒ **刷新页面即可，不用重启 3000**。
★ 顺带修正：`scrollToChapterPos()` 改用同一坐标系（旧算法与渲染结构对不上，会跳偏一到两段）；
书签的 `chapterPos` 也从 `indexOf` 首个命中改成**段落寻址**的准确值。

**文档**：`backlog.md`（§1 进度 + §2 `#145` 改判/新立 `#163` `#164`/`#146` 进度 + §8 顺序 + §9 两行归档 +
本文件）· `project-status.md`（摘要 + 已完成两行）· 本文件。
★ 记两件既有文档瑕疵（本轮**未动**，避免顺手改大片）：§9 表格里 `|---|---|---|` 出现在**表体中间**
（表头后缺分隔行）；§1 进度表里 `#156` **重复出现两次**。

---

[2026-09-30 11:58] **`#145` Phase 3 主题系统交付（阅读主题 4 档 + 9 项排版 + 字号/主题上服务端 = `#144` 的 prefs）**｜
**代码**：`packages/core/src/contract/user-data.ts`（`GlobalReaderPrefs` 8 → 17 项：新增 9 个排版字段，
逐条照抄 `ReadBookConfig.kt:868-917`；**并纠正 `readBodyToLh` 的错误注释**）·
`packages/core/src/__tests__/user-data.test.ts`（字段数拆成 8+9 两段表达 + 逐项默认值断言）·
**新增** `apps/web/src/styles/reader-theme.ts`（4 档 → 3 套颜色的纯函数 + 单位换算 + 旧值迁移）·
**新增** `apps/web/tests/reader-theme.test.ts`（**10/10**）·
`apps/web/src/utils/server-sync.ts`（**单对象**同步通道 `pullObject`/`pushObject`/`readLocalObject`/`writeLocalObject`）·
`apps/web/src/stores/reader.ts`（`readerFont`/`readerTheme` → `prefs`；`hydratePrefs()`；重传登记）·
`apps/web/src/main.ts`（`hydratePrefs()` 进 mount 前的 `allSettled`）·
`apps/web/src/components/ReaderOverlay.vue`（主题循环按钮 + `--rd-*` 变量下发 + 去掉 `.rd-dark`/`.rd-sepia`）·
`apps/web/src/views/SettingsView.vue`（9 项排版控件）｜
**新增探针** `scripts/probe-145-reader-prefs.mjs`（**21/21**，用内置**演示源 `demo`** ⇒ 全程不碰外网、确定性）｜
**提交**：`84582b6`（契约）· `2279e69`（web+prefs）· `cfaa2b9`（探针）｜
★★ **这次最值钱的一条是「核实现状」而不是「写代码」**：
- 「4 档 `themeMode`」我原本以为是「4 套颜色」。**逐行读上游才发现颜色只有 3 套** ——
  `ThemeConfig.getTheme()`（`ThemeConfig.kt:60-64`）与 `Config.curTextColor()`（`ReadBookConfig.kt:1008-1017`）
  **是同一个三分支**（`isEInkMode` / `isNightTheme` / else）⇒「跟随系统」由系统日夜间落到亮/暗，
  **不新增第 4 套**。若按原以为的设计写，就会凭空造出一套上游不存在的颜色。
- 上游的「阅读样式」其实是**全局命名主题列表**（`assets/defaultData/readConfig.json` 6 条：
  `微信读书`/`预设1~5`，各 46 键），**每本书再选一条** —— 不是「每本一套 literal 配置」。
  本仓这一期**只做单套样式**，已在契约里记为**刻意分叉**并说明后续怎么扩。
- ★ **`readBodyToLh` 的名字骗了我们**：契约注释写「正文行距联动」，实际是「**适配刘海**」
  （`strings.xml` 的 `read_body_to_lh` = 「扩展到刘海」）。已改注释 + 写明「Web 无对应能力、不消费、不造开关」。
★ **单对象同步的关键差异**（写进 `server-sync.ts`）：数组端点靠「返回空数组」判空；
而 `GET /api/user/prefs` 实现是 `jsonOf(…, emptyGlobalReaderPrefs())` —— **永远返回一份补齐默认值的对象**
⇒ 必须有**显式的** `isDefault` 判据。少了它，「用户从没设置过」与「恰好设成默认值」不可区分，
「服务端为准」会把刚搬迁上去的本地值立刻抹掉（**静默丢用户设置**）。
★ **探针两个设计点**（供后来者复用）：① 用内置演示源 ⇒ 阅读链路**完全确定性**（`#147` 那类必须打真站点的才需要联网）；
② 「跟随系统」这一档用 `Emulation.setEmulatedMedia` 把系统偏好**真的**切到 dark / light 各验一次
—— 否则这一档等于没测。同时 B/C 两阶段**双向**验证（UI→服务端 + 服务端→UI 整页刷新），单向都是假通过。｜
**验收**：契约 18/18 · 主题纯函数 10/10 · web 42/42 · core 26/26 · typecheck 6 包全绿 · 端到端 **21/21**｜
⚠️ 改了 **core 契约**（服务端 bundle 内联它）+ web ⇒ 已重打 bundle 与 dist ⇒ **用户需关旧窗口重启 `start-server.bat`（3000）**。
★ 理由：旧 bundle 的 `emptyGlobalReaderPrefs()` 只有 8 个字段 ⇒ `GET /prefs` 回来的对象**没有字号** ⇒
前端 `readerFont` 会是 `undefined`（看起来像前端 bug，实为产物没重打）。

[2026-09-30 10:53] **`#147` 收尾（UI 可见性探针 19/19）· 防 429 落进交接文档 · 登记 `#162` · 下一批顺序落定**｜
**代码/脚本**：新增 `scripts/probe-147-ui-toc-error.mjs`（真浏览器 CDP，**19/19 通过**）｜
**文档**：`docs/live/agent-handover.md`（**§2.0 新**「第一步永远是先查残留」+**§4.6 新**「429：规避与
5 分钟恢复」；§1 台词改为先做 §2.0；§6 自检加第一条；§7 加第 0 步）·
`docs/live/handover-manual.md`（**§5.4 新** 429 条目 + §6 SOP 加第 0 步）·
`docs/live/backlog.md`（**登记 `#162`** · §8 顺序落定 · `#147` 移入 §9 · 附记）·
`docs/live/project-status.md`（`#147` 收尾登记）｜
**提交**：`83ef7aa`（防 429 + `#162` 登记）· 本轮（`#147` 收尾）｜
★ **`#147` 收尾结论**：引擎侧已由 `#161` 的 A/B 覆盖；本轮补的是**界面**那一段 ——
系列书 ⇒ 目录区显示「**目录解析失败：…**」且带 `err-text`；单篇（`游戏`，1 章）⇒ 渲染 1 行章节、
**无空态**（防空转）；「目录（N 章）」的 N **逐本**与引擎 `chapters.length` 一致 ⇒ `#147` 三层齐全。｜
★★ **探针两个坑（已写进 `yuedu-ui-probe` 技能，别再踩）**：
① **`openDetail()` 会乐观填充** `detail.value = { title: it.title, cover: it.cover }`（`stores/reader.ts:1180`）
⇒ 「等 `.rd-title` 变成目标书」「等 `.rd-chapter` 出现」**都是假信号**（立刻为真），读到的是**中间态**
（空态显示「未取到目录」）⇒ 把该显示「目录解析失败」的书判成错。**正解**：用 CDP **`Fetch` 域在响应阶段**
截获 `/api/run` 的 body 作为锚点（`Network.loadingFinished` + `getResponseBody` 对长请求会**丢 body**
⇒ 全部判成「没抓到响应」）。② **换书时浮层里仍是上一本的 DOM**（同一个 `.se-mask` 复用）⇒
不锚定新响应就会读串。③ 顺带：`.grp-sel` 在 **`.catbar`** 里、**不在** `.toolbar.searchbar` 里
（加前缀选择器 ⇒ `no-sel`，静默测不到）。
★ **`#162` 登记前先核实现状**（防「文档里的结论是错的」）：本仓**没有** `@uiw/vue-codemirror`
（`@codemirror/*` 直连，唯一使用点 `CodeField.vue`）；`@codemirror/lang-json` 与 `@codemirror/lint`
**都未安装**；`javascript()` 写死在 `CodeField.vue:117`（但已有 `Compartment` 先例）；
`WorkshopEditor.vue:487` 每字段一个实例且 tab 切换会重挂载 ⇒ 「记光标位置」须按字段 path 存 + 挂载后恢复。｜
★ **防 429 的两条核心**（用户要求）：**小步提交**（无远端、commit 零成本；上次损失＝一个完整实现卡在提交前）
+ **文档锚点即时更新**；被打断后用 `git status` / `git stash list` / **`tmp/` 最新 mtime＝中断点** 定位。｜
**验收**：`#147` UI 探针 **19/19** · 未改任何产品代码 ⇒ **本批无需重启 3000**（只加了探针与文档）。

[2026-09-30 10:21] **换账号交接审计 + `#161` 收尾交付（端到端 A/B）· 11 个用户源改动单独提交**｜
**背景**：上一个账号在 `#161` 的**提交前一刻**被 429 用量限制打断 —— 代码已写完、bundle 已重打（23:35），
但**端到端未复核、未提交、未归档**；且 `apps/web/dist` 停在 `21:51`，**落后于 `23:30` 的前端改动**。
**本轮动作**：① 审计时间线（`f0493a8` 22:13 → 代码 23:29 → bundle 23:35 → 429）；② 补建前端产物；
③ 补 `#161` 的真实端到端复核；④ 提交；⑤ 走归档三步。｜
**代码**：`packages/core/src/contract/types.ts`（`UnifiedDetail.tocError`）·
`packages/engine-legado/src/engine.ts`（目录段包成可失败单元 + `warnOnce('toc:detail')`）·
`apps/web/src/components/ReaderOverlay.vue`（`tocEmptyHint` 空态三分）·
`apps/web/src/stores/reader.ts`（类型）·
`packages/engine-legado/src/__tests__/detail-toc-isolation.test.ts`（**4/4**）｜
**文档**：`docs/live/backlog.md`（§3 移除 `#161` · §8 首位改 `#147` 收尾 · §9 归档 · 附记「`#162` 从未登记」）·
`docs/live/project-status.md`（摘要 + 已完成登记）｜
★ **端到端 A/B 做法**（可复用）：用 `git stash push -- <2 个文件>` 把引擎退回 `HEAD` ⇒ `build-server.sh`
打一份「改动前」bundle ⇒ `stash pop` 恢复 ⇒ 再打「改动后」bundle。**两份 bundle 都要放在
`apps/desktop/` 下** —— 放 `tmp/` 会因 jsdom 的 `./xhr-sync-worker.js` 相对解析而 `MODULE_NOT_FOUND`
（我第一版就踩了）。跑完记得删掉 `apps/desktop/server-bundle-before.mjs`。｜
★ **结果**（真 Linpx 源 + 真站点；同一组 6 本、同一份 KV 种子，**只换 bundle**）：
**改动前** 5 本系列 = `RULE_PARSE@parse` + 书名/字数**全空**；**改动后** 5 本 = 书名/字数**保住** +
`tocError` 有值 + `error` 消失；**单篇《游戏》两轮都通**（← 防空转：证明这条路径本来是活的）；
留痕 after **恰好 1 次**「目录阶段失败」（warnOnce 每源每进程一次）/ before **0 次**。＝判定成立的**充分**证据。｜
**提交**：`d0247e6`（`#161` 代码）· `75b1833`（11 个 `data/sources/book-482/*.json` 用户源改动，
**单独一个提交**便于回滚 —— 用户指示「当作我的改动一起提交」）｜
**验收**：回归锁 4/4 · engine-legado 全量 **214/214** · `pnpm -r typecheck` **6 包全绿** ·
前端 `pnpm --filter @yuedu/web build` 成功（`CODEBUDDY_SAFE_DELETE_ENABLED=0`）｜
**探针/证据**：`tmp/probe-161-toc-isolation.mjs`（新）· `tmp/r161/ab-{before2,after}-probe.log` ·
`tmp/r161/server-bundle-before.mjs`｜
⚠️ 改了 **core + engine + web** ⇒ 已重打 bundle、已重建 dist ⇒ **用户需关旧窗口重启 `start-server.bat`（3000）**
（审计时 3000 是 DOWN 状态）。
⚠️ **待澄清**：用户指令里的 **`#162` 全仓查无此编号**（从未落进 `backlog.md`）—— 已记进 §8，需用户说明内容。
⚠️ 提醒：`agent-changelog-202609.md` 已 **39KB**，远超本文件自定的 8000 字换月阈值（属既有状况，待一次整理）。

[2026-09-29 22:35] **`#160` L1 同步 HTTP 不再依赖外部 curl（worker + 共享内存）· 源编辑界面四条用户实测 · `#147` 定性完成 ⇒ 新增 `#161`**｜
**代码**：新增 `packages/core/src/net/sync-fetch-worker.ts`（主线程 `Atomics.wait` + worker 内 `fetch` +
**`SharedArrayBuffer`** 回传；curl 保留为 `YUEDU_SYNC_FETCH=curl` 的显式选择与本机不支持时的自动兜底）·
`packages/core/src/selector/js.ts`（两处缺省传输 `?? curlSyncFetch` → `?? defaultSyncFetch`；
`curlSyncFetch` 的文档改成「不再是缺省」）· `packages/core/src/selector/index.ts`（导出诊断用 API）·
`apps/web/src/CodeField.vue`（新增 `autoH`；compactTheme 的 `&` 加 `height:100%`；导出 `--cf-bg`/`--cf-border`）·
`apps/web/src/RuleFieldEditor.vue`（删逐字段提示、去 `resize` 把手、底色取变量）·
`apps/web/src/WorkshopEditor.vue`（MacCMS 加 `group` 字段；提示语移到 tab 顶部并只留一条；不再传 `:rows`）｜
**测试/探针**：`packages/core/src/__tests__/sync-fetch-worker.test.ts`（**10/10**；★ 被请求的服务跑在
**另一个 worker** 里 —— 主线程被 `Atomics.wait` 阻塞时无法应答，第一版就栽在这）·
`scripts/probe-workshop-editor-ui.mjs`（**17/17**）｜**提交**：见本轮｜
**实测**：`起不了 curl` 警告 **0 次** / worker 失败 **0 次**；Linpx 详情四字段全部有值
（`wordCount=43927` 与独立预言机**逐字一致**）；**新发现引擎侧缺陷 `#161`**（详情字段全对却被
目录阶段的抛错整条吞掉）。
★ **A/B 复核**：server 有 1 条 `login-window`（「关窗重开后应仍是 1 个标签，实际 2 个」）失败 ——
把 core **回退到 `#160` 之前**再跑，**同一条照样失败（25/26）** ⇒ 确认是**既有的浏览器标签抖动**
（走真 Chromium 窗口 + CDP，不跑任何书源、与同步 HTTP 无路径关联），**不算 #160 的回归**。

[2026-09-29 22:40] **`#143` 阶段 1.5 断网可用（离线可见 + 自动重传）· `#158` 收尾（判定已端到端取证）· 用户实测 Add①②**｜
**代码**：`apps/web/src/utils/server-sync.ts`（`reportServerReachable`/`isServerOffline`/`onSyncStateChange` +
`registerSyncTarget`/`pendingTargets`/`resyncAll`；`markPending/clearPending` 现在会通知订阅者）·
新增 `apps/web/src/stores/sync.ts`（15s 心跳 + `visibilitychange`/`focus` 立刻探 + 手动 `retry`）·
`apps/web/src/stores/reader.ts`（groups/shelf/bookmarks 各登记一个重传句柄）·
`apps/web/src/main.ts`（`sync.start()` 在 mount 前）·
`apps/web/src/layouts/MainLayout.vue`（底部指示器 + 重试按钮；**删掉它自己那套 `ping`**，同一语义只留一份）·
`apps/web/src/stores/sources.ts`（`groupOptions` → `srcGroupOptions`，`watch(srcKind)` 走 `hasSourceGroup`）·
`apps/web/src/views/SourceManagerView.vue`（`<select>` → 共用 `SourceGroupFilter`）·
`apps/web/src/WorkshopEditor.vue`（登录按钮改开 `SourceLoginDialog`，删掉旧流程与桌面桥）｜
**测试/探针**：`apps/web/tests/sync-state.test.ts`（5/5）· `scripts/probe-offline-resync.mjs`（**16/16**）·
`scripts/probe-workshop-login.mjs`（**18/18**）· `scripts/probe-workshop-src-filter.mjs`（**20 → 27**）｜
**提交**：`e6001f4`（Add①②）· `d1fe2c3`（`#143`）｜
**结论**：`#143` 交付；`#158` 收尾完成（`ajax:L1` **8 → 1**，剩下的 L1 归为「写实体的刻意守卫」与
「`result` 不可克隆」两个**别的原因**）⇒ 新挂 **`#160`**；`#147` 记「**我这边无法验证**，待一次取证」。

[2026-09-29 21:05] **`#149` 修（URL 形状 + `<js>`/`@js:` 走规则链）· `#153` 发布前清源自检 · `#156` RSS 如实标注 · `#158` 部分交付 · `#147` 按用户实测改判**｜
**代码**：`packages/engine-legado/src/engine.ts`（`tocUrlNeedsRuleChain` 纳入 `@js:`/`<js>`）·
`packages/engine-legado/src/__tests__/tocurl-rule-chain.test.ts`（**skip 1 → 0**，新增 2 条正向锁）·
`packages/core/src/selector/java-bridge.ts`（新增 `needsJavaBridgeL1()`，逐成员比对后只放行 `lang.{Thread,System}`）·
`packages/core/src/selector/js.ts`（判定改用 `needsJavaBridgeL1`）·
新增 `packages/core/src/__tests__/java-bridge-routing.test.ts`（**7/7**）·
新增 `scripts/check-release-clean.mjs` + `package.json` 的 `check:release` ·
`apps/web/src/layouts/MainLayout.vue` + `apps/web/src/views/DiscoverView.vue`（RSS 如实标注）·
新增探针 `tmp/probe-149-tocurl-js.mts`（三条真实规则实测）· `tmp/scan-149-candidates.mjs` · `tmp/probe-158-why-l1.mts`｜
**文档**：`docs/live/backlog.md`（§1 进度表 · §3 `#147`/`#158` 改写 · §4 `#153`/`#156` · §6 `D3`/`D4` 结案 ·
§8 更新 · §9 归档 3 条）· `docs/live/dev-plan.md`（§7 新增**发版检查清单**）· `NOTICE.md`（发版自检命令）｜
★ `#149`：旧结论「走规则链会返回空串」是**拿 `<js>""</js>` 人造样例测的**（JS 返回空 ⇒ 空 URL，属正确行为），
用三条**真实规则**复测全部解对（魔丸小说 / 拷贝漫画 / 若夏）⇒ 守卫加 `@js:`/`<js>`。
★ `#153` 首跑就抓到真事：`apps/desktop/release/win-unpacked/resources/book-482` 有 **477 个源**
（一个**已打出的包带着源**）；判据也纠正过一次——**不能全文 grep `bookSourceName`**
（前端 bundle 里就有这个界面标签），改为「解析 JSON 再查字段」+ 提示档。
★ `#147` 用**用户在自己 3000 上的实测数据**改判：**引擎对单篇（one-shot）通、对系列（series）挂**
（2 通 / 2 挂 / 4 例站点侧无数据）⇒ 下一步锁定「系列路径」。
⚠️ `#158` **部分交付**：判定谓词已修，但服务端跑 Linpx **仍是 `[ajax:L1]`**（worker 池本身是活的，
`worker-spawn n=4`）⇒ 还有一条判定在起作用，**未定位，别当已解决**。
⚠️ **`#143` 本轮未开工**（时间用在上面这些的取证与纠错上），**下一项就是它**。
⚠️ 改了 **core + engine** ⇒ 已重打 bundle、前端已重建 ⇒ **用户需重启 `start-server.bat`（3000）**。

[2026-09-29 19:20] **`#147` Linpx 定性完成（三层结论）· 交付 `#159`（curl 失败不再静默）· 新发现 `#158`**｜
**代码**：`packages/core/src/selector/js.ts`（新增导出纯函数 `classifySyncFetchFailure` + `curlSyncFetch`
的 spawn 级失败 **warnOnce 留痕**）· 新增 `packages/core/src/__tests__/sync-fetch-failure.test.ts`（**5/5**）·
新增探针 `tmp/probe-147-linpx.mjs`（引擎 vs 预言机逐项对照）· `tmp/probe-147b-oracle.mjs`（接口对照）·
`tmp/probe-147c-single.mjs`（新鲜 id 测单篇端点）｜
**文档**：`docs/live/backlog.md`（§3 `#147` 结论 + 新 `#158` · §4 `#159` · §8 标注阻塞 · §9 归档 `#159`）·
`docs/live/project-status.md`（已完成登记 + 阻塞点表的 `curl/spawn` 行改写）｜
★ **`#147` 关键结论**：源侧 `getNovelRes` 对空/`{error:true}` **不兜底**（`res` 保持 `[]` ⇒ `oneShotHandler`
在 `resp.content.length` 抛错）；站点侧 `api.linpx.ink/pixiv/novel/<id>/cache` 对**多数 id 回 `{"error":true}`**
（7 个 id 只有 1 个拿到 9154 字正文）⇒ 该端点只认已缓存的小说；**我方在本环境无法判定** ——
Linpx 的 `jsLib` 含 `Packages.java.lang.Thread.sleep` ⇒ `JAVA_BRIDGE_RE` 命中 ⇒ 整源推回 L1，
而 L1 的 `java.ajax` 走 `execFileSync('curl')`，**本机 spawn 恒 `EBUSY`（连 `cmd.exe` 都起不来）**。
★★ **本次最大的方法学教训**：我一度据此报出「4 本『站点有数据但引擎仍挂』⇒ 我方缺陷」，
实为环境假象（`[ajax:L1] ← 0 len=0`）。⇒ **凡 L1 层异常，先证「本机能否 spawn 子进程」，再谈归因。**
⚠️ 改了 **core** ⇒ 已 `build-server.sh` 重打 bundle ⇒ **用户需重启 `start-server.bat`（3000）**。

[2026-09-29 18:40] **决断登记：`D1`/`D2` 均选「先不动」⇒ 阶段 1.4 收尾；下一批顺序由用户指定 `#147`→`#143`→`#153`→`#156`**｜
`docs/live/backlog.md`（§1 主线改为「阶段 1.4 收尾」· `#141`/`#142` **移入 §7 已定性「不做」**
并写明**日后重启的前提** · §6 登记 `D1`/`D2` 答复、只留 `D3`/`D4` 待答 · §8 换成**用户指定的顺序**
（不再是我推荐）· §3 标 `#147` 进行中）·
`docs/live/project-status.md`（摘要 · 待办指针段 · 阻塞点表「已决断」行 · 里程碑 Phase 1 → ✅ 收尾）｜
★ 说明：`#141`/`#142` 是**阶段 1.4 最后两项**，两项都属**改数据模型/架构**；
用户选「先不动」后**阶段 1.4 正式收尾**，主线转入用户指定的 `#147`（引擎长尾）——**做完即回到 `#143`**。

[2026-09-28 22:20] **建立「编号唯一源」挂账清单 + 服务端 CORS 收紧（`#154`）+ 分支/归档约定**｜
**新建** `docs/live/backlog.md`（任务 `#141` 起 / 待拍板 `D1` 起；含 §0.3 工作流约定：**不新建分支**、
用户 Add 的支线**完成即归档并写明回到主线的哪一条编号**）·
`docs/live/project-status.md`（**待办段整段移出**到 backlog，本文件只管目标/阻塞/已完成/里程碑：
33KB→14KB；阻塞点表加「待决断 2 项」与「安全暴露已修」两行；里程碑更新 Phase 1＝主体完成）·
`docs/live/dev-plan.md`（§4 任务拆解改为引用编号；§5 台账；摘要）·
`docs/live/agent-handover.md`（§2.1 加 backlog 行；§4.4 加「不新建分支 + 支线归档」；
**§5 整段重写**为指针+当前状态；§6 自检改为「能说清编号规则」）·
`docs/README.md`（登记 `live/backlog.md` + 新增硬规则「待办清单只允许存在一份」）｜
**代码**：新增 `apps/server/src/cors.ts`（白名单判定**纯函数**，可测）+
`apps/server/src/__tests__/cors.test.ts`（**7/7**）+ `scripts/probe-cors-origin.mjs`（端到端，含防空转）·
`apps/server/src/index.ts`（CORS 从 `Access-Control-Allow-Origin: *` 改为白名单）｜
⚠️ 改了 server ⇒ **已重打 bundle + 3407 冒烟 ⇒ 用户需重启 `start-server.bat`**。
**提交 `77043ff`**；验收：cors 单测 **7/7** · 端到端 `probe-cors-origin.mjs` **25/25** · server 套件 **26/26** · typecheck 6 包全绿。

[2026-09-28 21:30] **SQLite 读取层统一 NUL 防护（类BU 收口）+ 规则工坊筛选跨视图保持/新增分组筛选 + 源管理「分类↔分组」联动**｜
`packages/core/src/user-store/sqlite.ts`（`all`/`one` 统一 `CAST(... AS BLOB)` 读 TEXT 列）·
新增 `packages/core/src/__tests__/user-store-nul.test.ts`（**21 条相关测试全绿**）·
新增 `apps/web/src/source-groups.ts`（源分组语义**唯一实现**）· `apps/web/src/components/SourceGroupFilter.vue`（三页共用下拉）·
`apps/web/src/stores/sources.ts` · `apps/web/src/views/{WorkshopView,DiscoverView}.vue` ·
新增 `apps/web/tests/source-groups.test.ts` · 新增 `scripts/probe-workshop-src-filter.mjs`（真浏览器 **20/20**）
- ★ **类BU 收口**：`node:sqlite` 读 TEXT 时在第一个 NUL 处截断（写 52 读回 22，`WHERE k=?` 用原值仍命中）。
  `all()`/`one()` 是**所有读的唯一出口**，现统一把 TEXT 列 `CAST(... AS BLOB)` 读回再还原（只 CAST TEXT 列，
  避免 INTEGER 变 BLOB）；列名重复时**不改写**并 `console.warn` 留痕（子查询无法按列位区分会读错列）。
  **端到端证据**（新 bundle + 3407 实例）：写含 NUL 的主键（54 字符）→ 读回 54 字符完整、`name` 里的 NUL 也在。
- ★ **源分组做成了唯一实现**：此前 `stores/sources.ts` 与 `DiscoverView.vue` **各写了一份**等价逻辑
  （`split(/[,，&]/)` + 未分组哨兵 + 计数），本次提取 `src/source-groups.ts`，并抽出共用下拉组件
  （**class 名原样保留**，所以既有探针继续有效：`probe-ui-foundation` **32/32** 通过）。
- ★ **源管理「分类↔分组」未联动**（用户截图）：`groupOptions` 遍历的是**全部源** ⇒ 选了 maccms 后
  下拉仍列 legado 的几十个分组。改为按 `srcKind` 过滤后再统计，并在分类切换时**清掉已失效的分组**
  （否则列表空着而界面看不出原因）。探针用 `/api/sources` **独立算出期望值**，不拿界面自己比自己。
- ★ **规则工坊筛选框被清空**（用户实测）：`listQuery` 是组件 `ref`，路由页面切走再回来组件会重建 ⇒ 丢。
  改为放进 store（`wsQuery`/`wsGroup`，与源管理页的 `srcQuery`/`srcGroup` **刻意分开**，避免互相串），
  并在筛选框上方加上**与发现页同一个组件**的分组筛选。
- ★ 探针纪律（新增一条，已写进技能库）：验证「切走再回来还在吗」**不能用 `Page.navigate`** ——
  那是整页重载，Pinia 会重建，命题被偷换成「刷新后还在吗」（本轮第一版 4 条断言全红而代码是对的）。
  要用 `location.hash` 同文档跳转，并加一条「中间步骤确实换了页」的**防空转断言**。

---

[2026-09-28 21:40] **阶段 1.4 第二增量：书架 + 书签上服务端；`apps/web` 补类型检查（首跑 20 条错误全修）；新类别「类BU」**｜
`apps/web/package.json`（加 `vue-tsc` + `typecheck` 脚本）· 新增 `apps/web/src/utils/user-map.ts`（42 字段映射 + 主键转义）·
`apps/web/src/utils/server-sync.ts`（加 `pushDiff` / `createPusher` / 「未对齐前不许推送」闸门）·
`apps/web/src/stores/reader.ts`（`SHELF_PLAN` / `BOOKMARKS_PLAN` / `hydrateShelf` / `hydrateBookmarks` / `mergeLocalExtras`）·
`apps/web/src/main.ts`（**mount 前** await 三个 hydrate）· `apps/web/tests/{server-sync,user-map}.test.ts`（**22/22**）·
新增 `scripts/probe-shelf-bm-sync.mjs`（真浏览器 **26/26**）· 修 `SourceLoginDialog.vue` / `DictView.vue` /
`VideoLibView.vue` / `ShelfView.vue` / `DiscoverView.vue` / `ReaderOverlay.vue` / `VDetailOverlay.vue`（详见下）
- ★ **类BU（新）**：`itemKey()` 用 `\u0000` 作分隔符，而 **`node:sqlite` 读回时在第一个 NUL 处截断**
  （实测：写 52 字符读回 22；`WHERE k = ?` 用原值仍命中 ⇒ 写入完整、只有读回被切）。
  修法＝上服务端前过 `encodeItemKey()` 可逆转义。**同族风险**（其它自由文本字段）已挂账待用户拍板
- 修掉 5 条**真 bug**（前 4 条类型检查一开就现形）：`SourceLoginDialog` 的 `submit()` 引用不存在的
  `action`/`f`（一点就抛）⇒ 按 Legado `menu_ok.isVisible = !isLoginUiV2` 改（v2 没有全局提交按钮）·
  `DictView` 用了没 import 的 `playDictGif` · `VideoLibView` 的 `in` 判定排除不掉联合类型成员 ·
  `ShelfView.onCreateGroup` 声明了 dialog **不 emit** 的 `show`（`p.show` 恒 undefined）·
  ★ 第 5 条**类型检查查不出来**（顺着上游源码发现的）：`SourceLoginDialog.runField()` 对 v2
  **少发 `loginState`/`loginForm`** —— Legado 的 `evalLoginActionV2(action, stateJson, formJson)`
  要三个参数，只发 `{action, info}` ⇒ 引擎拿 `{}` ⇒ **v2 多步登录断在第二步、脚本读不到用户填的值**；
  已按 v1/v2 分通道修，并把行的 `countdown` 接回 `startCountdown`（修前它已是死代码）
- 单测 22/22 · 真浏览器 26/26 · `pnpm -r typecheck` 全绿（含新加入的 `apps/web`）· 构建 ✓

[2026-09-28 20:30] **阶段 1.4「书架分组」落地（`#66` 开工）+ 上游源码不再入库 + 发布模式清源**｜
新增 `apps/web/src/utils/server-sync.ts`（同步策略唯一实现）· `apps/web/src/utils/server-sync.test.ts`（**8/8**）·
`apps/web/src/shelf-groups.ts`（+`shelfGroupToContract`/`contractToShelfGroup`，8 字段逐条对照）·
`apps/web/src/stores/reader.ts`（`saveGroups` 改「本地缓存+推服务端」、新增 `hydrateGroups`）·
`apps/web/src/main.ts`（启动时对齐）· `apps/web/src/user-data.ts`（**修 7 处信封漏剥**）·
`apps/web/package.json`（加 `test` 脚本）· `apps/desktop/prepare-dist.mjs`（**新增 `YUEDU_RELEASE=1` 发布模式**）·
移除 `docs/ref/legado-src/`（6 个上游 `.kt` 摘录）· `NOTICE.md` / `docs/README.md` / `docs/live/agent-handover.md` /
`docs/live/project-status.md` · 探针 `tmp/probe-groups-sync.mjs`（**8/8**）。
★ **同步策略（用户 2026-09-28 拍板，剩余实体照此办理）**：启动时读服务端；**服务端非空 ⇒ 服务端为准**；
服务端为空且本地有数据 ⇒ **一次性搬迁**；写入 = **本地缓存 + 推服务端**；离线 ⇒ 留 `pendingSync` 下次重传。
离线（`UserDataError.status===0`）降级**不抛**；其余错误**照常抛**（不静默兜底）。
★★ **开工第一件事是修接线层的真缺陷**：`user-data.ts` 把 **7 个 list 端点**声明成裸数组，而路由返回
`{total, <key>}` 信封（`index.ts:470/509/536/563/590/626/669`）⇒ `listGroups().length` 恒为 `undefined`。
**因为接线层建好后一直没人 import，这个类型谎言藏了 3 天**（唯一例外 `/books` 确实是裸数组）。
顺带修 `getBook` 的 `| null`（实际 404 抛错）与 `getCacheValue` 的返回类型（实为 `CacheEntry[]`）。
★ **验收**：`server-sync.test.ts` **8/8**（4 种情形 + 1 条「非离线错误必须抛」）·
`tmp/probe-groups-sync.mjs` **8/8**（**真浏览器**：① 一次性搬迁 服务端 0→2、本地保留 2；
② 服务端为准 服务端 3 条把本地覆盖成 3；探针跑在**临时 `YUEDU_DATA_DIR`** 起的实例上，不动用户数据）。
★ **上游源码不再入库（用户要求）**：`docs/ref/legado-src/` 的 6 个 `.kt` 摘录已移除（全文在 `F:\legado`）；
`NOTICE.md` 的 GPL 理由相应改为「语义移植 / 逐条对齐」（**仍按 GPL-3.0 发布**，取保守一侧）。
★ **「发布版不含源」落地（用户要求：发布时清源，开发期照常入库）**：`prepare-dist.mjs` 新增
`YUEDU_RELEASE=1` 发布模式 —— **不拷源 + 主动删掉上次开发构建残留的 `book-482/` 与 `cms/`** + 醒目提示。
⚠️ 此前**开发构建会把 482 个源拷进 `apps/desktop/book-482/`**，直接打包就带源发布。
缺源目录是**受支持状态**（`hub.loadDir()` 对不存在的目录返回 `[]`，`hub.ts:310`；`main.js:158` 也只在
目录存在时才设变量）⇒ 应用照常启动、源列表为空。发版自检：产物里 `grep -rl "bookSourceName" .` 应为空。
★ **事实修正（用户指出）**：`bookSourceComment` / `bookSourceGroup` 有**两个来源** ——
① 源作者自标（**也可空**）；② **源校验时追加**（`//error:发现失效` / `校验失败`）。
⇒ 两者都只说明「某次校验没过」，**仍必须做引擎内复现**（反例：咪咕注释里有 `//error:详情失效`，真因在引擎）。
★ **交付**：本批只改 `apps/web` + `apps/desktop` + 文档 ⇒ `apps/web/dist` 已重建（`✓ built in 49s`）、
`pnpm -r typecheck` 全绿；**未动 core/engine** ⇒ 3000 无需为它重启（但上一批的 core/engine 改动仍需重启）。

---

[2026-09-28 19:40] **类BS + 类BT 两条一起修 ⇒ `#111` 咪咕阅读目录 0 → 2069 章；`#131` 关闭；Legado 协议合规**｜
`packages/engine-legado/src/engine.ts`（类BS：`tocUrlNeedsRuleChain`）·
`packages/core/src/selector/rule-analyzer.ts`（新增 `getVarValue`，唯一实现）·
`packages/core/src/selector/analyze.ts`（8 处改调）· `packages/core/src/selector/js.ts`（`javaVarGet` 改调）·
新增回归锁 `packages/engine-legado/src/__tests__/tocurl-rule-chain.test.ts`（3 通过 + 1 skip）·
`packages/core/src/__tests__/get-variable-chain.test.ts`（**6/6**）·
新增 `LICENSE`（GPL-3.0，自上游复制）+ `NOTICE.md` + `package.json` 的 `"license": "GPL-3.0-only"` ·
新脚本 `scripts/probe-69-covers.mjs` · `scripts/scan-bs-url-placeholder.mjs` ·
文档 `project-status.md` / `agent-handover.md` / `dev-plan.md` / `porting-roadmap.md` / `ref/probe-inventory-20260928.md`。

★★ **本批最重要的一条：同一症状是「两个独立缺陷」，只修一条都没用**（这是文档里从没记过的形态）
· **类BS**：`engine.ts` 的 `tocUrlIsRuleText` 守卫用「是否以 `http`/`/`/`{{` 开头」判定要不要走规则链
  ⇒ `https://…?bid=@get:{bid}&order=0` 被当「纯 URL」直接下发，而兜底的 `interpUrl` **只认 `{{}}`**
  （`engine.ts:899`）⇒ `@get:{…}` **原样发出**。上游 `BookInfo.kt:157` 是**无条件**
  `analyzeRule.getString(tocUrl, isUrl = true)`。
  修法（窄）：`tocUrlNeedsRuleChain = /^(https?:\/\/|\/)/.test(rule) && /@get:\{|@put:\{/.test(rule)`。
  ★ **两个「刻意不含」都是踩出来的**：不含 `{{` 起头的（交给 `interpUrl`，且**纯 URL 走 `getString` 返回空串**）；
  **不含 `<js>`/`@js:`**（实测纳入后返回空串、比现状更糟）⇒ 后者作为缺口挂账（回归锁里 `skip` 标注）。
· **类BT**：Legado 里 `@get:{k}` 与 `java.get(k)` **是同一条链**（`AnalyzeRule.kt:810-812` 的
  `getRuleType -> get(param)`，链末环 `source?.get(key)`），而我们的 `@get:{…}`（**8 处**）只读顶层
  `variables`「顶层未命中翻 `sourceVariable` 袋」只在 `java.get` 那侧做了
  ⇒ **同进程探针能过、服务端跨请求必空**。修法：取值链上收为 `rule-analyzer.getVarValue` 唯一实现。
★ **实测（服务端两次 `/api/run`，即用户所见路径）**：修复前 `out=…&bid=&order=0…` + `RULE_PARSE` / 0 章；
  **修复后 `out=…&bid=576873029&order=0…`、`error=null`、chapters=2069**。
★ **量级口径**：类BS 影响面**只有 2 源**（咪咕阅读 / 17k小说）—— 同形状的 `searchUrl ?q={{key}}`
  （**399 源**）走另一条路径、本来就会求值；第一遍没收窄把影响面算成 **684 处 / 426 源**（35 倍高估）。
★ **测试**：core 343+6（338 + 6 通过 / 5 环境失败）· legado 209（204 / 4 环境失败 / 1 skip）·
  maccms 40 · facade 33 —— **零新增失败**（9 条失败全是本沙箱禁 spawn curl 的既有族）。
  `pnpm -r typecheck` 全绿。
★ **`#131` 关闭**：入口＝**书架 → 书卡标题栏右侧「✕ 管理」→ 封面中间「▣ 分组」**
  （`ShelfView.vue:408-411`）。我此前判「用户答复与代码不符」是**误读**：用户说的「管理」＝书架**管理模式**，
  我当成了 `/source-mgr` 源管理路由。
★ **事实登记（用户指出）**：`bookSourceComment` / `bookSourceGroup` 是**会被源校验追加**的字段
  （追加 `//error:发现失效` / `校验失败`），**不等于作者手写** ⇒ 这类标记之后仍必须做引擎内复现
  （反例：咪咕的注释里有 `//error:详情失效`，实际另有引擎侧原因）。
★ **协议合规（用户要求「依据 legado 开源协议来」）**：上游 `F:\legado/LICENSE` = **GPL-3.0**，
  且本仓 `docs/ref/legado-src/*.kt` 是**逐字复制**的上游源码 ⇒ 本仓同样以 GPL-3.0 发布；
  已补 `LICENSE` + `NOTICE.md`（上游致谢 + 「**最终 git 版本不含任何源**，源由用户自行上传/制作」的约定）。
  ⚠️ 源语料目前仍在 git 内（`data/sources/book-482` 485 + `tests/fixtures/sources/**` 1602 +
  `apps/server/sources/cms` 1），而 `.gitignore` 里还写着「源语料必须入库」——**两者冲突，处理方式待用户拍板**。
★ **交付**：改了 core + engine ⇒ 已 `sh apps/desktop/build-server.sh` 重打 bundle，并在 **3405** 用
  **服务端实例**冒烟（`error=null` / 2069 章 / `tocUrl out=…bid=576873029…`）⇒ **用户需重启 `start-server.bat`（3000）**。

---

[2026-09-28 18:40] **待办核查一轮：3 项实为已完成、2 项真因被改判**（用户要求「清理已完成待办」）｜
`docs/live/project-status.md`（待办全段重写 + 摘要 + 核心目标 + 已完成 + 阻塞点表 + 里程碑）·
`docs/live/agent-handover.md`（§5）· `docs/live/dev-plan.md`（阶段 1.4 依赖 / `#129` 勾掉 / 人力审批）·
`docs/live/porting-roadmap.md`（1.4 卡点 / 风险表）｜
探针 `scripts/probe-69-covers.mjs`（封面三段验收，**已提升为受 git 跟踪的脚本**）·
`scripts/scan-bs-url-placeholder.mjs`（类BS 量级，**已收窄口径**，同样提升为受控脚本）。
★ **已完成（移入已完成段）**：
· `#95` Java 桥搬进 worker —— `worker-pool.ts:612-640` 已有 `setContent/getStringList/getElements/getElement`；
  `js.ts:2247` 明写「✅ 已撤（2026-09-25，挂账 `#108` 完成）…`JAVA_RULE_API_RE` 强制留 L1」（`667da1b`）
· `#69` 封面 —— 🏷🎨腾讯漫画**已修**：列表与详情**都产出 cover**，且前端实际那条路
  （`/api/proxy?u=…&sid=…&cover=1`）**HTTP 200 / image/jpeg / 95160 字节 / 205ms**；
  📂网阅小说（`book15.net` 直连 **25s 超时无响应**）+ 🔞蛋文库（**源自身 `coverUrl` 为空串**）归**源侧**
· `#140` 8MB 上限 —— **机制已落地**（`YUEDU_NET_MAX_BODY_MB` 默认 8 + 截断 +
  `warnOnce('net-truncated')` + 契约 `truncated` + `net-guard.test.ts`）；剩余仅「用户可见层面的区分」
· `#66` —— 拍板项 + 接线层**已完成**（`aa934ba` / `6169cd0`），**标签已从「迁移」上剥离**
★ **真因改判（两条待办的原描述已失效）**：
· `#111` 咪咕阅读：**不是**「bid 从哪 put」—— 实测 `[put] reqId=… bid = 354235511` 正常生效。
  真因＝`engine.ts:2748` 的守卫把 URL 形状的 `ruleBookInfo.tocUrl` 当「纯 URL」不求值，
  而 `fetchRuleUrl` 插值**只认 `{{}}` 不认 `@get:{…}`** ⇒ `…?bid=@get:{bid}&…` **原样发出**
  （`[detail] field:tocUrl out=` 即规则原文；`[url-in] == [url-out]`）。
  上游权威 `BookInfo.kt:157` 是无条件 `getString(tocUrl, isUrl = true)`。**新类别「类BS」，语料 2 源**（咪咕 / 17k小说）。
· `#112` Linpx：**搜索其实正常**（真实服务端实测 **46 条**、带 cover）；详情才挂
  （错误原文＝`resp.content.length` 处 `resp.content` 为 undefined，源 `init` 第 22 行）。
  ★ **踩坑留痕**：L1 探针打出来是 `[ajax:L1] ← 0 len=0`（本沙箱禁 spawn curl）⇒ 差点把
  「搜索也不可用」写成结论；凡此形态一律先当环境（`#116`），必须走服务端或 `WORKER=1`。
★ **口径教训（已同步进技能库）**：类BS 第一遍扫描把影响面算成 **684 处 / 426 源**，收窄到守卫**真正作用的字段**
  （`ruleBookInfo.tocUrl`）后才是 35 源、其中含 `@get:` 的 **2 源** —— 同形状的
  `searchUrl = https://…?q={{key}}`（**399 源**）走的是另一条路径、本来就会求值。**先 grep 守卫用在哪几处，再数。**
★ **仍是有效待办**（核查后确认未动）：`#127`（全仓无 `usedIndexes`）· `#83`（全仓无 challenge/网关注入）·
  `#86` · `#131`（待用户指认）· **阶段 1.4 迁移**（`stores/reader.ts` 仍 19 处 localStorage、
  `user-data.ts` 未被任何文件 import）· Phase 3 / `#130` · 本地字典（**有意不做**，UI 已如实提示）。

---

[2026-09-28 18:05] **类BR 量级实测 → 结论「不动手」；选择器扫描器提升为受控脚本**｜
新增 `scripts/scan-jsoup-attr-sel.mjs`（**受 git 跟踪**，内部先 `JSON.parse` 再在字符串叶子节点匹配）·
`docs/live/project-status.md`（类BR 待办条 → 改写成带证据的「决定不改」记录）·
`docs/ref/probe-inventory-20260928.md`（登记新脚本 + 该类）。
★ 上游语义逐字核实（jsoup 1.16.2 `Normalizer` / `AttributeKeyPair` / 各 `Evaluator`）：
`=`/`!=`/`*=` 走 `AttributeKeyPair(key,value)` → `normalize`＝`lowerCase(trim())`；`^=`/`$=` 传
`trimValue=false`（引号字面量只小写**不 trim**）；比较用 `equalsIgnoreCase`；`=` 另会 `attr(key).trim()`；
`!=` **不查 `hasAttr`**。⇒ 与 CSS 的区分大小写**确实不同**。
★ 但**语料不可观测**：`=`/`^=`/`$=`/`*=` 共 **834 处**（`=` 556 / `$=` 212 / `*=` 49 / `^=` 17），
其中规则值含大写**仅 11 处 / 7 源**（1.3%），值需 trim **1 处**。
★ 逐个实测最能命中的 2 例**都是源侧过期、与大小写无关**：起点 / 66书吧 `p[class^=_searchBookAuthor]`
→ 真实详情页 97KB 里 `searchBook` 命中 **0 次**；求书网 `[property$=Other categories]` →
真实页 17KB 里 `describe` / `Other categories` **各 0 次**（大小写不敏感搜也是 0，页面实际是
`property="og:novel:category"` 那套）。
★ 文档侧大写确实存在（实测 qidian 26.2% / qiushu 1.5% 的属性值含大写），但源作者**逐字照抄站点**
⇒ 两边大小写天然一致，这正是静态面只有 1.3% 的原因。
⇒ 完全对齐要改**全部 834 处**（文档侧大小写静态不可知，`=` 还要处理 `attr(key).trim()`），
换来**零个已证实故障** ⇒ **本轮不修**；再动手的前提是拿到一个「两边大小写确实不同」的真实源。
★ 教训已写进技能库：**「上游语义不一致」≠「语料可观测」**；且必须把「语料面」与「坏了几处」分开量
（同类对照：类BP 43 处候选 → 实际仅 2 源真炸）。

---

[2026-09-28 17:20] **纠正过期信息：`#66` 拍板项早已落地 + `#131` 用户答复与代码不符**（提交 `9a782c7` 之后）｜
`docs/live/project-status.md`（核心目标 ①、`#66`/`#131` 待办、阻塞点表、摘要）· `docs/live/agent-handover.md`（§5 当前状态、§6 自检项）。
★ **`#66`**：用户 2026-09-28 拍板「加 `@yuedu/core` 依赖」，但核对发现**提交 `aa934ba`（2026-09-25）
早已落地**该依赖 + 接线层 `apps/web/src/user-data.ts`（`/api/user/*` 全端点封装，类型 `import type` 自
`@yuedu/core/contract`）⇒ 原文档「需用户拍板 / 最大阻塞」是**过期信息**，已改正；剩余＝把 store 接上。
且登记**可迁移范围**：只有 `reader.ts` 一族有对应实体；字典规则 / `navMode` / `cm-theme` / 音量倍速
在 24 端点里没有对应，**别硬塞**。
★ **`#131`**：用户答复「已在书架-源管理-书籍封面浮现分组按钮实现」，与代码不符 ——
`ShelfView.vue:37-41` 注释 + 提交 `d8d2362`(2026-09-26) 记「书卡**不再**浮现『分组』按钮（用户要求）」；
当前只有①管理模式「分组切换」`ShelfView.vue:407` ②加入书架 `AddToShelfDialog.vue`；
`源管理`(`/source-mgr`) 的「分组」列是**书源**分组。**未动手，待用户指认**（不猜）。

[2026-09-28 17:00] **类BQ `~=` 是正则 find，被当 CSS 空白分词 ⇒ 静默空**（提交 `2713748`）｜
`packages/core/src/selector/jsoup-select.ts`（新增 `parseJsoupAttrOp` + `ATTR_OP_RE`；`quoteAttrValues` 联动：见 `~=` 一律不碰）·
`packages/core/src/__tests__/jsoup-select.test.ts`（+5 条）；探针 `tmp/probe-bq-attr-regex.mts`（10/10）、
`tmp/probe-bq-yjxsw.mts`（真源详情页逐规则 A/B）、`tmp/scan-jsoup-attr-ops.mjs`、`tmp/probe-bq-ab.mjs`、`tmp/scan-bq-targets.mjs`。
★ 实测：📂永久小说同一本书两实例 A/B —— 旧响应键 `id,kind,title,subtitle,meta,chapters,raw`（无 cover/summary/tags）
⇒ 新增 `cover` / `summary` / `tags`，`meta` 从 `{}` 变 `{"最新章节":"第371章 倾覆天下"}`。
★ 语料：`~=` **100 处 / 59 源**，89 处含正则元字符；`!=` 0 处。core 343（338 通过 / 5 环境失败，零新增）。

[2026-09-28 16:45] **类BP 属性选择器「未加引号的值」含冒号即 `Invalid selector`**（提交 `63d1c9a`，任务 `#129`）｜
`packages/core/src/selector/jsoup-select.ts`（`quoteAttrValues` 从 css.ts 迁入作单一实现，在
selectJsoup / selectJsoupFrom / matchesAny 三处入口生效）· `packages/core/src/selector/css.ts`（去重复实现）·
`packages/core/src/__tests__/jsoup-select.test.ts`（+6 条）；探针 `tmp/probe-129-repro.mts`、`tmp/probe-129-path.mts`、
`tmp/probe-129-effect.mts`、`tmp/scan-attr-quote.mjs`、`tmp/scan-js-select-attr.mjs`。
★ 实测：📘哔哩轻小说搜索 `RULE_PARSE@parse | Invalid selector meta[property=og:novel:book_name]`（2184ms）
⇒ 该报错消失（余「站点返回空响应」，前提校验 `java.ajax 返回 "" 长度 0`＝本沙箱禁 spawn curl，属环境侧）。
★ 语料：JS 规则 `.select('[未加引号值]')` 仅 2 源（哔哩轻小说、就去看网）。

[2026-09-28 16:35] **汉典笔顺动画可播放 + 阅读浮层「最大化」**（提交 `34d1dad`，只改前端）｜
`apps/web/src/utils/dict-html.ts`（`data-gif` → `data-dict-gif` + `playDictGif()`）、
`components/ReaderOverlay.vue`（最大化按钮 + `.maxed` 样式 + 字典点击分支）、`views/DictView.vue`；
探针 `tmp/probe-dict-html.mjs`（**37/37**，新增笔顺 7 项）、`tmp/probe-dict-html-unit.mts`（加单字页用例）、
**新探针 `tmp/probe-reader-max.mjs`（22/22）**。
★ 实测：汉典笔顺只在**单字页**有（`<div data-gif="…/kai/jbh/82F9.gif"><button class="char-glyph__play">`），
站点靠 JS 把 GIF 塞进容器；我们改为自己插入并支持重放（再点一次换 `_r` 重播）。
★ 最大化踩坑：给 `.se-body` 的**子元素**限宽会差 17px（非最大化时 `.se-body` 有 **15px 滚动条占宽**）
⇒ 改为**限制滚动容器本身并居中**（`max-width: min(918px, 100%)`，918 = 920 − 2×1px panel 边框）
⇒ 正文/浮动条宽度**逐像素一致**（867→867、879→879）。

[2026-09-28 16:0x] **字典结果渲染增强**（提交 `b4e54cd`，只改前端）｜ 新增 `apps/web/src/utils/dict-html.ts`；
改 `stores/dict.ts`（`DictResult.base`）、`components/ReaderOverlay.vue`、`views/DictView.vue`；
探针 `tmp/probe-dict-html.mjs`（27/27，**自起本地假字典站**）+ `tmp/probe-dict-html-unit.mts`（jsdom 纯逻辑）。
实测事实：汉典图片是相对路径、链接有协议相对/根相对、发音是 `button[data-audio]`+站点 JS；海词发音是 Flash（不可恢复）；
**iframe 不可行**（海词 `X-Frame-Options: DENY`、汉典 `SAMEORIGIN`）。顺带：站点返回短文本/404 改走「站点返回：…」提示块。

[2026-09-28 16:1x] **文档信息复核（把进度推进到当前状态）**｜
`live/handover-manual.md`（现状数字标注来源与日期、测试实测 629=620+9、补 4 个探针、补两条环境陷阱 §5.16/§5.17）·
`live/memory.md`（基线改为 `2026-09-25-r3.json`/622 源；补网络层占位文案事实）·（注：`2026-09-25-r3.json` 原文件已于 2026-11-25 删除，现行保留 `bn*` / `r21..r28` / `bz*`）
`live/porting-roadmap.md`（阶段 2~8 **逐项核对代码**后打 ✅/🟡/❌：书签已完成、字典已完成、分组已完成、
缓存离线部分完成、导出导入前端无入口）· `live/project-status.md`（补近期已完成清单）·
`live/dev-plan.md`（补应用层主体完成 + 当前测试实测）。

[2026-09-28 16:2x] **新增跨账号交接文档** `docs/live/agent-handover.md`｜
含：可复制的交接台词 · 新账号启动清单（资源位置 + 三条环境检查命令 + 技能清单 + 工作区记忆复制方法）·
项目地图 · 交接协议（铁律/交付纪律/汇报口径/git 与文档纪律/环境限制）· 当前状态与下一步 ·
交接自检清单 · **往返交接**（本账号回来怎么接手）。`docs/README.md` 已加入该入口。

[2026-09-28 14:45] **文档重构提交 `1165077`**（`docs: 存量文档整体重构（四区目录 live/logs/archive/ref）+ 建立长期维护规范`）｜
涉及 `docs/**`（新增 live 7 份 + README + logs；archive 7 份；ref 4 份 + `ref/legado-src/`）+
6 个旧文件改指针 + 引用点同步（`.agent-memory.md`、`packages/core/src/contract/user-data.ts`、
`packages/core/src/selector/java-bridge.ts`、skill `legado-source-triage`）。
补充事实：`docs/reference/legado`（上游 .kt 摘录）原被 `.gitignore` 的 `legado/` 规则**静默忽略**（`git mv` 报 "source directory is empty" 才发现），
已改名为 `docs/ref/legado-src/` 纳入版本库。

[2026-09-28 14:30] **执行存量文档整体重构（四区目录 + live 精简 + 归档/ref 分离）**｜
建立 `docs/{live,logs,archive,ref}/` + `docs/README.md` 总索引；
6 份存量文档全量快照入 archive（`00-从零开始` / `01-开发计划` / `02-交接文档` / `移植路线图` / `引擎接入规范` / `legado-capability-matrix`，后缀 `-snapshot-20260928.md`）；
新建 live 主文档 7 份：`handover-manual.md`（自举手册，新第一入口）/ `memory.md` / `project-status.md` / `dev-plan.md` /
`porting-roadmap.md` / `legado-capability-matrix.md` / `engine-integration-spec.md`；
抽出大块原始数据到 ref 2 份：`legado-capability-matrix-full-20260928.md`（能力矩阵全表）、`phase0-baseline-20260928.md`（Phase 0 实测基线）；
§4 历史批次记录抽到 `archive/handover-changelog-20260928.md`。
快照路径：`../archive/*-snapshot-20260928.md`；原始数据：`../ref/*-20260928.md`。

[2026-09-28 14:30] **旧路径改为指针文件**（保留原文件名避免外部引用断链）：`docs/02-交接文档.md` / `docs/01-开发计划.md` /
`docs/移植路线图.md` / `docs/引擎接入规范.md` / `docs/legado-capability-matrix.md` 内容替换为「已迁移 → 新路径」指引。

[2026-09-28 14:20] 代码提交 `a5b44f8`：阅读界面选中菜单**首帧跳动**（全局 fadein 关键帧的 transform 覆盖了菜单定位 transform）
+ 字典排序**撞号**导致新导入项移不动（`moveRule` 改为按显示顺序重编号）｜
`apps/web/src/components/ReaderOverlay.vue`、`apps/web/src/stores/dict.ts`、`apps/web/src/views/DictView.vue`、`tmp/probe-selmenu-dict.mjs`。

[2026-09-28 14:16] 代码提交 `40904b3`：选中菜单改为「松开鼠标才弹 + 贴选区上方」、修浮层被拖选误关（`click` 打公共祖先命中
`@click.self`）、字典窗尺寸减半 + 多 tab「点一个查一个」｜ `ReaderOverlay.vue`、`stores/dict.ts`、`views/DictView.vue`、`tmp/probe-selmenu-dict.mjs`。

[2026-09-28 13:5x] 代码提交 `85b2086`：书架未读角标显示完整数字 + 修「卡片复选框点击无反应」（`<label @click>` 包
`<input @change>` ⇒ 一次点击 toggle 走两遍）+ Add 反选 + 未开始画空槽｜ `views/ShelfView.vue`、`stores/reader.ts`、`tmp/probe-shelf-manage.mjs`。

> 更早的变更（第 1~23 批，含每批真因与实测数字）见 `../archive/handover-changelog-20260928.md`。
> 本 changelog 自 2026-09-28 文档重构后开始使用，此前变更记录散落在旧《交接文档》§4 中。

## 2026-09-30（第六轮）：`#163` 界面主题 + 封面配置交付
- **交付**：契约层（`UiThemeConfig` 9 字段照抄 `ThemeConfig.Config` / `UiCoverConfig` 照抄 `pref_config_cover.xml`）+ 纯函数 `styles/ui-theme.ts`（判槽 / CSS 变量派生 / `normalizeCoverText`）+ 设置页「外观」重做 + `CoverImage.vue` 收口 12 处封面渲染点。
- **★ 顺手修掉两个 `#145` 埋的雷**：`isDefaultPrefs` 浅比较遇 `#163` 的嵌套结构恒判「非默认」⇒ 一次性搬迁失效；旧落库 prefs 无嵌套键 ⇒ 前端读 `prefs.cover.*` TypeError。两者都收敛到契约的 `fillGlobalReaderPrefs` / `isDefaultGlobalReaderPrefs`。
- **验收**：core 18/18 · web **84/84** · typecheck 6 包 · `scripts/probe-163-ui-theme.mjs` **36/36**（含 4 组防空转对子 + CDP Fetch 本地补全封面）。
- **下一步**：`#164`（阅读样式全面化 + 全局默认/每本覆盖）。

## 2026-09-30（第七轮）：用户实测反馈四项修正 + 登记 `#165` / `#166`
- **修正**（`bb9ab3d`）：① 侧栏漏码 —— 注释写进 `<el-menu>` 开标签内部，解析器把属性行当正文渲染；注释移到标签外。② 主页 hero 写死深色渐变 ⇒ 改主题派生（`--brand-soft` + `--bg-1`）。③ 界面主题 chips → 下拉列表。④ 阅读工具栏移除 A-/A+/主题档位按钮（入口重复）。
- **登记**：`#165`（书架移除无确认的 ✕ 直删按钮）/ `#166`（源置顶置底：书院/影院源列表 + 源管理）⇒ §5，报编号即插队。
- **★ 工具回显事故**：本轮 Bash/Grep/Read 多次出现命令与输出拼贴、编造路径、矛盾结果；Edit 的成功/失败回执与「build 是否通过」是仅有的可信信号（详见 `.workbuddy/memory/2026-09-30.md`）。
- **下一步**：`#164`（阅读样式全面化 + 全局默认/每本覆盖）。

## 2026-09-30（第八轮）：换账号交接审计（收尾干净）+ ★ 工具回显机制定位
- **交接审计结论：上一个账号收尾干净，无半成品。** 判据三条（都可复核）：
  ① `git status --porcelain` **零个 `M`/`A`/`D`**（只有 `?? tmp/` 与 `?? .workbuddy/`）；`git stash list` 空；
  ② `HEAD = 62f4726`（17:20:39）**晚于** `tmp/` 里最新的业务产物 `t163-final.log`（16:46）
  ⇒ 提交在产物之后，**没有被 429 打断在提交前**；
  ③ 文档锚点齐全：`backlog.md` §1/§2/§8/§9 与 changelog 都写到了「下一步＝`#164`」。
  ⇒ 无需补救，可直接接 `#164`。
- **环境复查全绿**：`node v22.22.2` · `GET /api/sources` **HTTP 200** · `pnpm -r typecheck` **RC=0**（6 包）·
  `CODEBUDDY_SAFE_DELETE_ENABLED=0 pnpm --filter web build` **RC=0**（`built in 1m 11s`）·
  ★ **防空转**：3000 实际给出的首页引用 == 构建产物 `index-B-FFWU5P.js` == `dist/index.html` 引用（三处一致）
  ⇒ 3000 跑的是最新前端产物。
- **★★ 工具回显事故的机制已复现并定位**（上一轮只留下「不可信」的心得，没找到原因）：
  **输出过大时回显被头尾剪接，且截断点落在行中间** —— 20000 行直出时实测到
  `ROW-00368-14453` → `RO` → `… [truncated 287930 bytes] …` → `486` → `ROW-18491-43405`
  ⇒ 「拼贴」「矛盾数字」都是这么来的（头段与尾段来自**不同行**）。
  **决定性对照**：同一份数据落盘后用 `Read`（行号分页）读，368/369/18490/18491 行**逐行连续正确** ⇒
  **被破坏的只有回显，文件本身是好的**；「落盘 + Read」走的是**另一条通道**，不是安慰剂。
  ✓ 落进 `agent-handover.md` 新增 **§4.7 工具回显完整性**（含协议 6 条：见 `truncated` 标记即禁止断言 /
  绝不从截断回显里补全 / 复核必须换通道 / 非 ASCII 会乱码故判据用 ASCII 标记 / 要断言就单独发命令）。
- **顺带发现一处真实的「文档陷阱」**：`agent-changelog-202609.md` **混了两套排序** ——
  顶部 `[时间]` 段新在上，**末尾 `（第N轮）` 段是追加的、新在下**，而**最新工作恰在末尾**
  ⇒ 只读开头会得出「上次停在 14:50」的错误结论。已在文件头加**醒目阅读顺序警告**（不改任何已有条目）；
  该文件已 **64KB**（远超「8000 字换月」）⇒ 与 `#157` 一并待归档处理。
- **下一步**：按 `project-status.md` / `backlog.md` §8 ⇒ **`#164`**（阅读样式全面化 + 全局默认 / 每本覆盖）。

## 2026-09-30（第九轮）：`#164` / `#165` / `#166` / `#162`（用户指定主顺序的四项）
- **`#164` 阅读样式全面化 + 每本覆盖** ⇒ `4a86c74`。契约新增 25 项（背景 4 / 文字色 6 / 边距 4 / 标题 5 / 下划线 6），逐条照抄 `ReadBookConfig.kt:869-948`（脚本实数 **80 字段**）；`READ_STYLE_KEYS` 可覆盖白名单 **34**。`ShelfBook.readStyle`（本仓扩展字段）→ SQLite 扩展列 + `SCHEMA_VERSION` **2→3**（迁移判据 `version <= 2`，不是 `=== 2`）。设置页与阅读界面共用 `ReadStylePanel.vue`。★ 顺带修掉 `#145` 的真 bug：`.rd-content p` 有两条同权重规则、后一条硬编码 margin/indent ⇒ **段距与缩进设置完全不生效且不报错**。端到端 **24/24**。
- **`#165` 书架移除无确认的 ✕ 直删按钮** ⇒ `dfeb8be`（功能在「管理」模式里已有且带确认）。
- **`#166` 源置顶 / 置底** ⇒ `e39aa13`，探针 **17/17**。改上游 `BookSource.customOrder`（**未新增扩展字段**）；取**全局极值**（同 kind 取极值在混合列表里「点了没变化」）。⚠️ 探针副作用已回滚：一度把 `customOrder` 写进仓库内的 `apps/server/sources/cms/sample-cms.json`（`YUEDU_CMS_DIR` 指到真实目录）⇒ 脚本头已注明必须用临时 CMS 目录。
- **`#162` 源 CodeMirror 编辑器增强**（本轮最后一项）。① JSON 源码 tab → `json()` + `jsonParseLinter()`，JS 字段仍 `javascript()`，用 `langComp` Compartment 切（新增依赖 `@codemirror/lang-json` / `@codemirror/lint`）。② 未闭合括号 lint：JS 侧是本仓括号平衡扫描器（纯函数 `utils/codemirror-lint.ts`，单测 **7/7**；字符串/注释/正则内不报）；★ 坑：`@codemirror/lint` 诊断不带 `severity` 时**默认 info**，探针按 `.cm-lintRange-error` 断言恒红 ⇒ 必须显式 `severity:'error'`。③ 光标 / 滚动位置跨 tab 记忆（按 `posKey`=字段 path，会话内，不落 localStorage）。
  - ★★ **三个只有真浏览器才暴露的坑（都写进了代码注释）**：(a) **模块级 `Map` 存不住** —— 卸载时 `set` 成功、重挂载读到空表（`POS` 改挂 `globalThis.__cfPos`）；(b) **恢复时的 `dispatch(selection)` 自身也是 `selectionSet`** ⇒ 把刚恢复的 1200 又写成当时的 0 ⇒ 第二次切走必丢（`restoring` 标志抑制）；(c) **外部整篇替换**（工坊切回 JSON 会 `JSON.stringify` 重排）把选区映射回 0 并拽走视口 ⇒ `watch(modelValue)` 里要再恢复一次。
  - ★ 探针 `scripts/probe-162-cm-editor.mjs` **19/19**。探针自己也踩了坑并修：**直接赋 `scrollTop` 会被 CodeMirror 的测量周期冲掉**（同一份代码两次跑出 240 与 0 ⇒ 结果随时序漂移）⇒ 改**真实滚轮 + 真实点击**；A 段（故意把 JSON 改坏）必须放最后，因为 `switchTab` 在 JSON 有语法错时不允许切走。★ 防空转：同一个 `{a:1}` **JSON 侧必报 / JS 侧必不报**；未闭合括号**报 → 补 `}` 后消失**；位置表里 `top>100` 直接读 `window.__cfPos`。
- **★ 登记 `#167`（待办）**：跑全量测试时撞见 `apps/server/src/__tests__/login-window.test.ts` 第 14 条失败 —— `pnpm --filter @yuedu/server test` **稳定 25/26**（重开后 2 个标签：`{"href":"?"}` + 登录页），**单独跑该文件 pass 1/0** ⇒ 单跑通过是「读得太早」的**假通过**。疑点指向「关窗后补读」用同一 profile 起无头实例、退出时把新标签页写回 session ⇒ 下次重开多一个空标签（**真实现象，不只是测试问题**）。修法方向写在 `backlog.md` §4 该行备注里（含「改完必须跑全量」）。
- **全量测试**（本轮）：core **384/384** · web **101/101**（94 + codemirror-lint 7）· engine-legado **217/217** · maccms **40/40** · facade **33/33** · server **25/26**（唯一失败即 `#167`）· typecheck 6 包全绿。
- **下一步**：按 `backlog.md` §8 ⇒ **`#144`**（用户全局净化规则 `replaceRules` 端点双写 + 阅读时长；★ 已核实引擎侧**只有源自身的 replaceRegex 应用点**，没有用户全局规则的应用点）。

## 2026-09-30（第九轮续）：`#148` 源变量默认值语义（★ 真因不是 usedIndexes）
- **`#148`** ⇒ 本轮提交。★ **原登记的前提是错的**：任务原写「先读上游 `usedIndexes` 语义再定」，但全仓**无任何 `usedIndexes` 实现**，且与「发现页 items=0」**无因果关系**。
- **真因**：`engine.ts` 把「没存过源变量」**预置成 `'{}'`**，而上游 `BaseSource.getVariable()`（`BaseSource.kt:337`）返回**空串** ⇒ 那些**故意靠 `JSON.parse(source.getVariable())` 抛错**来走 `catch { $$$ = original }` 兜底的源，**兜底永不触发** ⇒ `$$$.url` = `undefined` ⇒ 拼出 `undefined/albums?...` ⇒ 发现页 `items=0`（实测源：禁漫天堂 `https___jmcomicui.net`）。
- **改法三处**：`getVariable` 返回 `''`；`primeSourceVariable` 用 `v ?? ''`；`@put` 建袋时**空串当 `{}`**（★ 不能直接 `JSON.parse('')` —— 会断掉 `#111` 的 `@put`/`@get` 跨请求变量链）。
- **验收**：回归锁 `packages/engine-legado/src/__tests__/source-getvariable.test.ts` **3/3**（未设置⇒空串 / 持久化后原样返回 / `@put`+`@get` 跨请求）· engine-legado 全量 **217/217** · 端到端 `scripts/probe-148-source-variable.mjs` **4/4**（★ 防空转：① options 里无 `undefined` 字面量 ②**必须**有 ≥1 条完整 URL 的 value —— 否则「没有 undefined」可能是「分类整个空了」的假通过 ③ `header:true` 纯标题行照旧存在）。
- **改动后实测**：`home` 的 filters options 104 条，value 形如 `https://jmcomicui.net/albums?o=mr&page={{page}}`（**不再有 `undefined/` 前缀**），头部「寿横」等纯标题行仍在。
- **下一步**：`#144`（用户全局净化规则 `replaceRules` 端点双写 + 阅读时长；★ 已核实引擎侧**只有源自身 replaceRegex 的应用点**，没有用户全局规则的应用点）。

## 2026-09-30（第十轮）：`#144` 之一 —— 用户全局净化（替换）规则接上
- **核实在上游源码（不是凭印象）**：实体 `ReplaceRule.kt:26-65` 主构造器 **14 字段**；应用点 `ContentProcessor.getContent()`（`ContentProcessor.kt:101-237`）与 `BookChapter.getDisplayTitle()`（`BookChapter.kt:124-165`）；作用域 SQL `ReplaceRuleDao.kt:104-133`；正则替换（含 `@js:` 与超时）`RegexExtensions.kt:28-96`；每本书开关 `Book.getUseReplaceRule()`（`Book.kt:226-236`，null ⇒ 走 `AppConfig.replaceEnableDefault`，**图片/epub 书默认关闭**）。
- **新增 `apps/web/src/utils/replace-rules.ts`（纯函数内核，单测 10/10）**：`effectiveRules`（作用域筛选 + `order` 升序）/ `applyReplaceRules` / `useReplaceRuleFor`。★ 照抄时最容易错的四处都钉住了：**正则必须带 `g`**（上游 `Matcher.find()` 循环是全替换，JS 不带 g 只换第一处）·**非正则是字面替换**（`$1` 不当引用）·**`scope` 必须包含完整书名**（SQL 是 `scope LIKE '%'||name||'%'`，填片段「斗破」配《斗破苍穹》**不命中**）·**标题被整条规则清空时保留原标题**（照抄 `getDisplayTitle` 的 `isNotBlank()`）。
- **两个刻意不照抄、都留痕**：① **`@js:` 替换未实现** ⇒ 命中时跳过该规则 + `warnOnce`（绝不静默，也绝不把 `@js:` 当字面插进正文）；② **超时中断做不到**（JS 单线程，正则无法中断）⇒ 替换后测耗时、超阈值 `warnOnce`，**不自动禁用**用户规则（上游会禁用，但我们没有中断能力，偷偷改用户设置更糟）。
- **应用点**：`reader.ts` 新增 `purify()`（**唯一入口**），`openChapter` 的**两条路径**（引擎返回 / **缓存命中**）都过一遍 —— 只做一条会出现「第一次读净化了、再读又没有」。★ **缓存里存的仍是原文**（对齐上游 `BookHelp`），否则关掉规则后缓存里还是净化过的。目录列表标题**不**净化（上游 `ChapterListAdapter` 用的也是 `chapter.title` 原值）。
- **界面**：设置页新增「净化」分区（全局开关 `replaceEnableDefault` + `components/ReplaceRulesPanel.vue` 增删改/启停/排序/分组/作用域/正则/超时）。同步走阶段 1.4 同一策略（`reconcile`；规则少且低频）。
- ★ **踩坑（会重复遇到）**：web 侧从 **`@yuedu/core` 根出口**导入运行时函数（这里是 `replaceRuleTimeout`）会把 `node:fs`/`jsdom` 拖进浏览器包 ⇒ Vite 直接报 `"readFileSync" is not exported by "__vite-browser-external"`。必须走 **`@yuedu/core/contract`**（契约子路径，只允许 `import type` + 纯函数）。已写进 `replace-rules.ts` 的 import 注释。
- ★ **顺手修两处预先存在的类型错误**（`vue-tsc` 全量才暴露，之前靠增量缓存躲过）：`stores/audio.ts` 的 `sleepTimer: number` ⇒ `ReturnType<typeof setInterval>`；`apps/web/tsconfig.json` 的 `lib` ES2022 ⇒ **ES2024**（core 的 `worker-pool.ts` 用了 `Atomics.waitAsync`；本仓 web tsconfig 不继承 base）。
- ★ 另把 `warnOnce` 抽成 `utils/warn-once.ts` 全仓唯一实现（原先是 `chinese-convert.ts` 里的私有函数 —— 两份 `Set` 会让「只留一次」的语义失效）。
- **验收**：单测 `apps/web/tests/replace-rules.test.ts` **10/10** · 端到端 `scripts/probe-144-replace-rules.mjs` **16/16**（★ 防空转三连：**没启用规则时必须是原文** → 启用后正文出现替换结果 → **关掉全局开关后必须回到原文**；另：界面增删改每一条都对服务端真值断言）。探针用内置 demo 引擎 ⇒ **不联网、完全确定性**。
- ⏸ **未做（写明理由）**：`read-records`（阅读时长上报，属 `#144` 的第二项）· 规则的**导入导出**（跨设备已由服务端同步覆盖；上游还有在线规则订阅，那是另一个功能面）· `scopeSource`（校正源内容，本仓没有源内容编辑界面）· 每本书的 `useReplaceRule` 入口（`ShelfBook.readConfig` 恒 null，等每本书阅读设置落地）。

## 2026-09-30（第十轮收尾）：`#144` 之二 `read-records` —— 只做核实，未动代码
- **上游语义已核实（写进 `backlog.md` §2 的 `#144` 备注，别再查一遍）**：`ReadRecord.kt:8-21` 主键 `(deviceId, bookName)`、`readTime`(累计 ms)/`lastRead`；累计在 `ReadBook.upReadTime()`（`ReadBook.kt:616-627`），受 `AppConfig.enableReadRecord`（`AppConfig.kt:556`，默认 **true**）控制，`readTime += now - readStartTime`（**墙钟**不是活跃时间）后重置起点；调用时机是**翻章/进度结算**（`ReadBook.kt:926`）。
- **本仓现状**：契约 `ReadRecord` ✅ · 端点 `PUT /api/user/read-time`（`deltaMs` 累加、`deviceId` 默认 `'local'`）✅ · 客户端 `putReadTime` ✅ ⇒ **只差前端计时与上报**；契约**尚缺 `enableReadRecord`**（AppConfig 层，需新增）。
- **下一步**：实现前端计时（打开阅读置起点；翻章 / 关浮层 / `visibilitychange` / 每 60s 结算并 `putReadTime`）+ 契约补 `enableReadRecord` + 设置项 + 端到端探针（★ 防空转：上报后从服务端 `GET /api/user/read-records` 读到**同一本书**的 `readTime` 增长；关掉开关则不增长）。之后回到主线的 **`#150`**。
