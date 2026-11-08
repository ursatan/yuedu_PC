# Backlog 已交付条目索引（**按批次**）

> ★ 本文件是 [`../live/backlog.md`](../live/backlog.md) §5「已交付支线」的**外移索引**（`#263` 2026-10-06 二轮瘦身）。
> **条目一条未删**：整行原文（含当时的实测数字与硬证据）在
> [`backlog-full-20261006.md`](backlog-full-20261006.md)（本轮快照）、
> [`backlog-full-20261101.md`](backlog-full-20261101.md)、[`backlog-archive.md`](backlog-archive.md)。
> 逐日过程见 `../logs/agent-changelog-<日期>.md`。
>
> **编号唯一源永远是 `../live/backlog.md`** —— 本文件只是索引，**不要在这里新增编号**。
> 归档纪律（`notes-collab.md`）：**完成后必须写明回到主线的哪一条编号**；下表「回到主线」列即此。

---

## A. 2026-10-06（用户指定四条）

| 编号 | 任务 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|---|
| **`#296`** | 源管理「操作」列按钮**高度/颜色/基线不一致**（用户截图） | 真因是那一列混了**两类**按钮 —— `.btn.mini`（有 `padding` 竖向撑高）与「置顶」那枚**不属于 `btn` 家族**的 `.pin-btn.block`（透明底 + `--muted` 灰图标）。修 = ① 只给该列加**局部覆盖**（`.src-ops > .btn.mini{height:22px;padding:0 8px;line-height:1;vertical-align:middle}`，**不动全局 `.btn`**）；② `.pin-btn.block` 的底/描边/文字色**逐字对齐** `.btn`（`--bg3`/`--line2`/`--text`）并补 `:hover`/`.on`。★ 探针两轮假失败都是探针自己的错（取样行选错 = 量的那行恰好是已置顶源；鼠标停在按钮上量到 `:hover` 态 ⇒ 加 `parkMouse()`） | `657ed78` | `#208`⑤ |
| **`#297`** | `#208`⑤ UI 集成的**端到端探针**（`D8`=B 形态首写） | 临时实例 `:3542`（**不碰 3000**）+ CDP `:9456` + **本地 mock `:3987` 一个进程同时演「假网盘」与「假 WebDAV」**（PROPFIND 回 207 / PUT 的字节**原样吐回** ⇒ 「备份→列出→恢复」用的是**真上传的那份 zip**，备份假成功这里必然失败）。5 组 57 条：A WebDAV 17 · B 直链规则 8 · C 分享口令端到端 · D 口令导入闭环 · E 解码分类对偶。★ 4 轮才跑绿的坑已逐条写进 `live/notes-probe.md`（**`window.scrollBy` 在本仓恒 no-op**、store 缓存短路、合成 click 冒泡收起菜单、导入成功后对话框自动关闭） | `3a902ab` | `#208`⑤ |
| **`#298`** | ⑤ 探针挖出的 **3 处真缺陷**（同一类：**「说好的事没做到」+「不让人对着明知无路可走的按钮白点」**） | **a（服务端，最严重）** `/api/webdav/test` **不沿用已存密码**（`publicWebDavConfig` 抹密码 ⇒ 界面回显恒空）⇒ 「保存成功但测试连接**永远**失败」，且前端把 4xx 说成「连不上这个地址（DNS/端口/证书）」= **归因错了一整类** ⇒ 修 = 抽 `mergeWebDavPassword(raw)`（空密码 ⇒ 沿用旧密码）**PUT 与 test 共用** + 前端 4xx 归 `unconfigured`。**b（前端）** `doBackup` 里 `loadBackups()` 的「云端有 N 份备份」**覆盖**同一次操作刚写的「已备份 `<文件名>`」⇒ `loadBackups(quiet)`（先静默刷新再写结果，顺序不能倒）。**c（前端）** 口令导入「抓取并预览」`:disabled` 只看了 `kind !== 'success'`、**没看 `importableType`** ⇒ 「替换规则」口令（**识别得出**但本仓没这条导入通道）仍可点 ⇒ 类型门控一并算进 disabled。★ 三条**都不是「源报错才修」**，是**探针逐条断言**逼出来的 | `3a902ab` | `#208`⑤ |
| **`D8`** | 探针页面片段**外置**（用户拍板 **B**） | 30 个探针的页面片段全部外置成 `scripts/pages/*.mjs` 的**真函数**（反引号在普通注释里合法、`node --check` 天然覆盖），探针侧 `evalJs(pageSrc(PG.fn, 实参…))`；`check-script-syntax.mjs` 新增判据「`evalJs(...)` 第一实参不许是模板字符串」⇒ 根治累计踩 7 次的「模板串里写反引号」。★ 迁移期三个**语义级**坑（不报错、只是结果不对）：`pageSrc` 内部已 `JSON.stringify` ⇒ 实参必须剥一层；**必须用 cooked 文本**（旧写法模板串先求值，新写法是真源码 ⇒ 照抄「原文」会让页面拿到 `split('\\n')`）；裸插值的数字要直接传数字 | `d25f425` | `#296` 之后 |
| **`#167`** | `apps/server` login-window **偶发失败核查**（用户问「有遗留么」） | ⇒ **有真实缺陷**（不是测试抖动）：根因 = **CDP 竞态** —— `Target.closeTarget` 是**异步**的，命令返回 ≠ 标签从 `Target.getTargets` 消失；稳态下还可能**永久**多一个（启动的 `about:blank` 比第一次 `getTargets` 到得晚）。修 = `closeBlankTabs` **轮询到没有空标签为止**（≤10 轮 × 60ms，超轮次 `warnOnce` 留痕）。验证：repro 5 轮 +0ms 全 **1 个**标签 · `login-window.test.ts` 连跑 3× 全 pass | `c38be86` | `#208`⑤ |

---

## B. 2026-10-04 阅读器：高亮 / 净化 / 替换（13 条）

| 编号 | 一句话（★ = 可复用的教训） | 提交号 |
|---|---|---|
| **`#250`** | **阅读界面三处修正**（页脚浮在正文上 / 背景透明度调错对象 / 标题栏也要铺图）。★ ① 页眉页脚已是 `absolute`（脱流治闪烁）而预留 padding **只在分页模式写** ⇒ 必然重叠；② `bgColorOf()` 内部把 `bgAlpha` **混进底色**，而上游只给「当前背景 Drawable」设 alpha（`LayerDrawable` 第一层恒不透明）⇒ **有图时该淡的是「图」**；★★ `background-image` **没有独立 alpha 通道** ⇒ 想淡它只能让**图片独占一层** + 那层 `opacity`（否则连文字一起淡）；③ 背景层从 `.se-scroll` **上移到 `.se-panel`**（`.se-head` 是它的**兄弟**，挂前者永远铺不到标题栏） | `c183c41` |
| **`#251`** | **阅读界面二次修正**（更多菜单被遮挡 / 页眉页脚回归文档流）。★ ① **是 `#250` 引入的回归**：`.se-head` 与 `.se-scroll` 同为 `z-index:1`，**DOM 靠后者画在上层** ⇒ 菜单悬垂部分被盖住 ⇒ 命中落滚动区 ⇒ `@mouseleave` 收起菜单；② `#250` 的 padding 方案**根本性错误** —— **滚动容器的 padding 会随内容滚走**，挡不住；正解 = 页眉页脚**回归文档流**占真实高度，`.se-body` 成唯一滚动容器 | `3c47874` |
| **`#252`** | **净化规则：正文被大量截断**。★★ 真因 = 本仓用 JS 正则直接跑「按 Android/ICU 语义写的」社区规则 —— Android 的 `\w` 是 **Unicode 感知**（中文算词字符）、**JS 的 `\w` 恒为 ASCII** ⇒ `[^\w…]` 这类「吃标点」的表达式把**整章中文**当垃圾吃掉（实测第 9 章 1089→120 字）。★ 叠加缺陷：Java 内联标志 `(?i)/(?m)/(?s)` 在 JS 里是**非法分组** ⇒ 46 条启用规则里 **18 条整条静默失效**。修 = `utils/regex-android.ts`（简写类 Unicode 化 / 内联标志转换 / u 模式非法转义）+ **灾难性删除护栏**（单条删 >50% 且 >200 字 ⇒ 不采用 + `warnOnce`，上游靠超时中断、JS 做不到） | `6b424b9` |
| **`#253`** | **净化设置页全选/反选 + 批量操作**。★ 真因 = 模板把「有选中」/「没选中」写成**互斥**分支 ⇒ 一选中就把【全选】【反选】整个藏起来；改**常驻一条**批量条 + 三态复选框（★ 半选态必须用 DOM property `indeterminate`） | `0ff7501` |
| **`#254`** | **标题栏「更多」加替换（净化）启闭开关**（默认收进「更多」）。★ 它是**开关**不是动作 ⇒ 菜单项要显示当前开/关；切完**必须重开本章**（净化只在展示时做、缓存存原文，否则界面不变 ⇒ 用户以为「点了没反应」）。⚠️ 本条当时写全局 prefs，`#260` 已按用户要求改为**本书级** | `0ff7501` |
| **`#255`** | **选区工具条一级/二级重组**（一级**恰好六枚**：复制/书签/字典/高亮/笔记/更多 ▾）。★ 上游本来就有这条分界（`content_select_action.xml` 的 `showAsAction="never"`）；「收进去 ≠ 没有」。★★ **浮层的朝向与位置必须「量」不能推断** —— 两轮探针各抓一个真缺陷：① 写死「菜单在上 ⇒ 下拉朝上」⇒ 下拉**顶边 −15px** 出视口（根因：菜单自身在上/在下的判据是**估计值** 46px）；② 改成「放不下就往下翻」⇒ 视口不裁了但**正压住刚选中的字**。终解 = 先按背离选区渲染 → `nextTick` 量实际矩形 → 放不下就把**整组**挪到选区另一侧。★ **「更多」按钮必须是一级的直接子级**（第一版为做定位基准包了 `<span>`，探针当场抓到） | `347b341` |
| **`#256`** | **选中文本高亮标记（一期）**。★ **零加列零迁移** —— 样式本来就整份存在 `BookHighlight.style`（一个自由 JSON 串）这一列里。★ 新增 `fillShape` + `underline` 四参数，**兼容 `#146`~`#255` 的旧形态 `underline:"wavy"`（字符串）** —— 不兼容会让老高亮的下划线**静默消失**（解析变成「既不是字符串也不是合法对象 ⇒ null」，不报错）。★ 「独立一套配置」= 契约加 `highlightLastStyle` ⇒ 新建高亮沿用上次那套；高亮的下划线**只读自己的样式**、绝不读写 `GlobalReaderPrefs.underline*`（单测锁死）。★★ **探针用真鼠标抓到一个自 `#146` 起就存在的真缺陷**：点高亮会**清空 DOM 选区** ⇒ 0ms 定时器走到「选区空了就收面板」⇒ 把刚弹出的菜单又收掉（旧探针用 `el.click()` 绕过 mousedown/mouseup，一直是绿的）。修 = `hideSelMenu()`/`hideHlMenu()` 拆开 | `e5f55be` |
| **`#257`** | **`@js:` 替换实现**（用户库 21 条规则依赖，原登记写 17 条是旧数）。★★ **先逐条读上游 6 个文件把语义钉死再动手**：只在 `isRegex=true` 时求值 · **逐匹配**求值 · `ScriptBindings()` 建在**循环体内** ⇒ **per-match 作用域** · `java` 实例每条规则一次 · 返回值**再走一次 Java 组引用展开**（`$N` 是分组）· 返回 `undefined`/`null` ⇒ 插字面量 `"null"` · 出错 ⇒ 该条本次不生效 + 留痕。★ 顺手修一个**正在发生**的真 bug：非 `@js:` 的字面替换也改走 `expandJavaReplacement` —— 库里启用中的 `'#26 拆分🔻段落'` 是 `"$0\n"`，而 **JS 的 `String.replace` 不认 `$0`** ⇒ 此前把字面量 `$0` 写进了正文。★★ **真数据校验暴露一个单测抓不到的真缺陷**：`with` 的对象环境插在**最内层**，而脚本的 `var`/`function` 声明进的是**更靠外**的变量环境 ⇒ `has` 恒真的 Proxy 把**脚本自己声明的每个名字** shadow 成 `undefined`（库里启用中的 `'#04'` 自带 `function M()` ⇒ 报 `M is not a function` 整条被跳过）⇒ 修法 = `with` 内**再套一层 IIFE**（⚠️ **不能**改成「`has` 只认自有属性」—— 那样隐式赋值会漏到 `globalThis`）。八个语义表见 `live/notes-replace.md` §9 | `50b1f9a` |
| **`#258`** | **高亮高级样式**（六形状 + 删除线带色 + 方框/着重号/阴影/字体）。★ 先逐条读上游 6 个文件 ⇒ **上游 11 个字段全实现**。六要点：① `fillShape` 补 `half`/`baseline` —— ★ 上游这两分支**也是 `drawRect`**、band 由 `baseline ± textSize/dp` 精算 ⇒ 本仓只能用 `linear-gradient` 铺一条带（`background-color` 铺满做不到）**且必须把 `background-color` 留空**；② `strike` 从开关扩成**带色** 并 ★ **兼容 `#256` 落库的布尔 `true`**（第二次踩「旧形态静默丢用户数据」——`underline` 从字符串变对象是第一次）；③ `box` ★★ **`box-decoration-break: clone`**（默认 `slice` 跨行只画首尾两侧，上游是每行各画整框）；④ `emphasis` **与下划线互斥**，判据严格照抄上游 `underline == null`；⑤ `shadow` ★ **字段缺失回落 3/2/2 而非 0**（0 在 Android 侧根本不画 ⇒「开了没反应」），**外发光 = 偏移归 0**；⑥ 字体本仓叫 **`fontFamily`**（**刻意与上游 `fontPath` 不同名** —— 同名不同义会静默失效）。★★ **核心设计：删除线改走 `background-image`、不再用 `text-decoration`** —— CSS 的 `text-decoration-color/style/thickness` 是**整条线共用**的（灰删除线 + 红波浪下划线会被串成一样），而上游**各画各的** ⇒ `linear-gradient + background-size:100% 1.5px` 解耦（多层 image 的层序与 size/position/repeat 必须**一一对应**） | `0fb822c` |
| **`#259`** | **`\b`/`\B` 折算成 ICU（Unicode）词边界**。★★ **语义先钉死再动手**（三条独立证据：OpenJDK Javadoc 明写 `\b` 基于 `\w`；Android 的 `java.util.regex` 底层是 **ICU**、其 `\w` 是 Unicode；本仓 `#252` 实测「`\w` 含中文」）⇒ **Android 的 `\b` 是 Unicode 边界，JS 的 `\b` 恒为 ASCII**。★ 影响面（库共 102 条）：**46 条**含 `\b`，偏差不是「轻微」而是**行为相反** —— `，\b`（`#19`/`#25` 各含 60~70 处）在 ASCII 语义下**一处都匹配不到**。★ 修法：展开成零宽断言（**必须用负向断言** ⇒ 行首/行尾天然算边界；用 `(?=[^W])` 会在串尾误判）；**类内 `\b` 不折算**（那是退格字符 U+0008）；**类内 `\B` 也不折算**（JS `u` 下 `[\B]` 是**非法转义** ⇒ 编译失败则回退 + 留痕，绝不静默变成字面字母 B）；`\b{...}` 不折算 + 留痕。★ 代价：逐条耗时比 1.1~6.1×，但绝对值很小（最差 34ms/6ms）⇒ 42 条启用规则 × 13509 字语料合计 **857ms**。★ 顺带发现用户库 **51 组规则同名同长度**（= 102 条各有一份重复，编号相差约 3.4 天）⇒ 同一批被导入过两次 | `e326c57` |
| **`#260`** | **净化「全局/本书」体系 + 起效替换 + 三处共用编辑对话框**。★★ **先读上游定语义**：上游**只有一张全局表**，「本书级」是三层叠出来的（① 规则的 `scope`/`excludeScope` ② `Book.ReadConfig.useReplaceRule` ③ `manualReplaceRuleIds` **替代**全量）。★ 落地**没加列没迁移**：`books.readConfig` 列与契约字段**早就在**，缺的只是前端映射（原先恒写 `null`）⇒ 只写 `useReplaceRule` 一个键（整份透传 = 把契约默认值伪装成用户设置）；三态必须保住（`null` 不塌成 `false`）。★ 书不在书架时**如实拒绝**写覆盖（**不偷偷写全局** —— 那会变成「只想关这本、结果全关了」）。★ 「起效」= **真的改动了正文**的规则，由 `applyReplaceRules` 的 `used` 回填；✕「关闭起效」＝**停用那条全局规则**（上游语义，反直觉 ⇒ 确认文案明写「别的书也不再用它」）。★ 三处共用同一个编辑对话框（此前本仓有**两份** ⇒ 必然漂移） | `e992ba9` |
| **`#261`** | **替换净化：手动规则集（`manualReplaceRuleIds`）**。★ **零加列** —— 契约字段早就在，`books.readConfig` 列随 `#260` 已通。★ 语义：只按 id 取、**无视 `isEnabled`/`scope`**；手动集非空 ⇒ **全局规则一条不跑**。★ 排查插曲：M3 一度红 —— 真因是**探针自伤**（把 GET 的**数组**响应当 `{books}` 取 ⇒ 恒空列表，还误导出「服务端裁剪 readConfig」的错误结论） | `aaa3c28` |
| **`#262`** | **高亮规则 `HighlightRule` 全链路**（上游 **12 字段** + 独立表 `highlightRules` + 编辑器 + 渲染期匹配）。★ **未完成整批丢弃**（上游 `ReadBook.kt:292-296`）；规则命中**不写 highlights 表、段不可点**；scope = **子串包含**（上游 `instr(scope,书名)`）。★ 匹配器走 package.json **深路径导出**（根出口连 user-store 的 `node:*`，进浏览器 bundle 炸 vite build）。★★ **探针抓到两个真缺陷**：① 管理对话框模板**漏挂编辑器组件**（状态在、渲染没有 = 死按钮）；② 服务端 PUT 回显**请求里的 id** 而非实际入库 id（uuid 冲突更新时 id 沿用 ⇒ 响应全错；改为回读库） | `961426a` |

---

## C. 2026-10-04 晚：信息位 / 导入交互（6 条）

| 编号 | 一句话（★ = 可复用的教训） | 提交号 |
|---|---|---|
| **`#264`** | **信息位新增「正文字数」**。★ **先澄清再动手**（我按源码/DOM 都找不到「默认模板区域」⇒ 问用户；答复确认 = **「XX侧内容」那个下拉**）⇒ 交付物**不是**一个按钮，而是一个**新信息位** `READ_TIP.textLength` ⇒ 页眉/页脚各三处共 **6 个下拉**都会多出它。★ **取值 12 是读上游定的**（`ReadTipConfig.kt:12-23` 把 `0..11` **全占满**）；**绝不挪用空档**（撞上 `battery=3` 会让老配置的「电量图标」一夜之间变成字数，且不报错）。★ 三处必须同步且**一律追加在末尾不插队**（插队会让以后照上游截图核对界面对不上，单测锁死）。★ 口径 = 去空白后的长度（含标点）、**只算正文段落**（不含章节标题）、用 `displayParagraphs`（与正文渲染同一份 ⇒ 开简繁转换后数字跟着变） | `40f2b7f` |
| **`#265`** | 「正文字数」默认展示带前缀。顺带修 `#264` 漏跑 core typecheck 暴露的 `noUncheckedIndexedAccess` 错 | `da4a1fa` |
| **`#266`** | **净化规则导入：预览对话框 + 去重**（★ 根因定位：`#259` 发现的「51 组规则同名同长度」正是旧「粘贴」**直接增量插入、无判重**所致）。★ **判重 = `name + pattern` 定身份**（replacement/开关/分组是内容，交「覆盖」处理）—— 第一版把 replacement 算进身份 ⇒ 探针 C 段抓到「修正版永远判成新增、覆盖轮不到」后改掉。★ 解析/判重是 **core 纯函数**（预览 / URL 端点 / 单测同一份）；★ 提交走**前端 store**（`upsertMany` 一次落盘）—— 规则写权威在前端，服务端直插会造出**第二写权威**，下次对齐可能把导入条目**抹掉** | `bb2b2fa` |
| **`#267`** | **主题/字典导入交互化**（先预览确认再导入）。字典 = 纯解析 `dict-transfer.ts`（key = `name`；`sortNumber` 丢弃防撞号）；主题 = 选文件先弹预览（**复用 `inspectThemeBundle` 同一纯函数** ⇒ 预览数 = 导入数） | `16a287c` |
| **`#270`** | **阅读样式与详情页隔离 + 现有净化规则启动去重**。★ 根因 = 详情态与阅读态**共用 `.se-panel`**，而阅读底色/背景/栏位色是**内联**铺在它上面 ⇒ 修 = `:style` 条件化（对齐上游「详情是 BookInfoActivity，不吃阅读配色」）。★ **去重做在前端 store**（`hydrate` 后按 `name+pattern` 去重 → reconcile 推回）—— **只删服务端会被 localStorage 复活**。★ 第一版真 bug：reconcile 在赋值前调用传了旧列表 ⇒ 把刚删的又 PUT 回去（探针抓到） | `45e0989` |
| **`#271`** | 净化批量删除所选 + 界面主题下拉删除（`deleteUiTheme` 只动命名列表，生效槽不受影响） | `bc860e8` |
| **`#272`** | **主题导入对话框化 + 裸单/多主题数据 + chip 选中态**。★ `parseThemeInput` 宽容解析（主题包外壳/裸单/裸数组都认；**备份文件仍明确拦下**）。★ `.chip.on` 选中态样式此前**根本不存在** ⇒ 「点击无变化」的根因 | `bc860e8` |

---

## D. 2026-10-05 下午 ~ 深夜：源置顶 / 跨源搜索 / 源管理（26 条）

| 编号 | 一句话（★ = 可复用的教训） | 提交号 |
|---|---|---|
| **`#282`** | **源置顶跨页统一**。★ 根因两半：facade `listSources()` 按 Map 插入序、不看 `customOrder` ⇒ 置顶只在源管理可见；前端 `setOrder` 只改行数据不重排 `sources` 数组。修 = 对齐上游 `order by customOrder asc`（`BookSourceDao.kt`）全局稳定排序 + 前端同口径重排 | `2681c1b` |
| **`#283`** | **源管理操作列收拢**（常驻 = 置顶/编辑/⋯；登录/置底/检验/删除进 ⋯）。★「登录」复用 `SourceLoginDialog`，判据 `loginKind !== 'none'` | `2681c1b` |
| **`#284`** | 下拉**计数/箭头居右**（`FilterDropdown .fd-text` flex:1，与分组组件同布局） | `2681c1b` |
| **`#285`** | **单源定搜展示统一**（筛选到单源再搜索 ⇒ 自动进单源视图，与「多源聚合点单源」同款） | `da63d24` |
| **`#286`** | **换源弹窗重构**。★ 标题栏重叠根因 = 弹窗挂在 `.se-scroll`（`z-index:1` **层叠上下文**）内 ⇒ 遮罩 `fixed z-90` 被关在 z-1 里、`.se-head`(z-2) 永远画在上面 ⇒ 挪到 `.se-mask` 根层。★ chip = **源名称**+作者+最新章节（`payload.author`）；☑校验作者 = `aggregatePerSrc` 新增 `authorAware`（作者并进 dedup key）；☑按响应时间（★ **搜索阶段引擎不返回更新时间戳**，响应速度为可排序信号） | `da63d24` |
| **`#287`** | **源搜索浮层** `SourceSearchDialog`（跨源 dedupId 归并 + 发现页同款封面卡片；范围 = 调用方源白名单截前 30）。★ 置底菜单项改**内联 SVG**（与置顶互为镜像）—— `⇧`/`⌃` 没有「顶端带横线」的字符变体 | `da63d24` |
| **`#288`** | 源搜索浮层**跟进**（滚动到底自动翻页 + 搜索历史 localStorage 上限 20 + 打开清空输入框）。★ 历史面板收起用 **document 点击外部**（不用 blur，避开 IME 时序） | `37f2895` |
| **`#289`** | 换源弹窗跟进（搜索源数 30 **硬编码 ⇒ 控制行下拉**；「⟳ 刷新」改回「⟳ 重新搜索」） | `37f2895` |
| **`#290`** | **搜索页两 bug**。★ ① 输入中文**失焦关闭**根因 = `@mouseleave` 被 **IME 原生候选窗**（非 DOM 子孙）误触发 ⇒ 改 document 点击外部关闭；★ ② 悬浮按钮脱离封面根因 = `.item-card` flex **默认 stretch** 把 `.cover-wrap` 拉到卡片全高 ⇒ `align-self:flex-start` | `37f2895` |
| **`#291`** | 浮层修正三连 + 置顶按钮同高。★ ① `.fd-btn` 补 `text-align:left`（`fd-text` flex:1 后**继承**祖先居中才显形）；② **多数源不支持翻页、第 2 页原样回第 1 页** ⇒ 按 title+bookUrl 去重、空轮判到底且**页码不前进**；③ `watch(open)` 改全量重置（浮层不是换源，打开绝不自动搜） | `c04f0ea` |
| **`#292`** | **搜索浮层三修**。★ ① 卡顿根因 = `items` 逐条写响应式 ⇒ `hits` 每次重算**全部**已到条目（事件数×条目数 **二次方**）⇒ 改 120ms **合批提交**；★ ② 封面只露左上角 = `.poster` 写 `background` **简写**重置了 `.cv-gen{background-size:cover}`（**第 3 次踩**）⇒ 改 `background-color` 长写；★ ③ **可中止全链路**（客户端 signal → 服务端 `res.on('close')→abort` → facade worker 循环 break；只中止**未开始**的源，在途 ≤concurrency 跑完）+ `seq` 修「loading 卡 true ⇒ 按钮永久禁掉」 | `d42ef5b` |
| **`#293`** | **搜索能力门控 `hasSearch`**。★ **能力 vs 意愿正交**：`hasSearch` = 「源有没有规则」，`state.searchEnabled` = 「用户开不开」 | `d42ef5b` |
| **`#294`** | **详情页目录定位** `lastReadIdx`（**与恒 −1 的 `chapterIdx` 分开**）。★ 滚动**只改列表自身 `scrollTop`**（`scrollIntoView` 会连 `.se-scroll` 一起滚 ⇒ 页面自己跳） | `d42ef5b` |
| **`#295`** | 上三条的实测修正 + 两条探针护栏。★★ `isCurChapter` **漏 `.value`** —— 模板表达式搬进 `<script setup>` 后 ref **不再自动解包** ⇒ `isAudio` 恒真 ⇒ 一章都不高亮，而**数字断言全绿、`vue-tsc` 也不报** ⇒ 靠新加的**活性断言**抓到。★ 搜索中**不再禁用**搜索按钮（慢源挂住时没有中止手段，症状与「按钮永久禁掉」无法区分）。★ 新增 `pnpm check:probes`（模板串里写反引号 ⇒ 报错指向模板串开头那行）。★ 新增 `scripts/_probe-env.mjs` `probeTmp()`：**28 个老探针**的数据目录在**仓库 `tmp/`** 下新建 SQLite 库会**卡死 `migrate()`**（无报错、日志停在「已加载源」）⇒ 统一改系统临时目录 | `d42ef5b` |
| **`#273`** | **跨源搜索 · 结果归并改造**（以用户提供的 `F:\OmniFlow` 为参考）。★ **架构映射**：OmniFlow 前端直连各源 ⇒ 本仓**引擎在服务端** ⇒ 归并/分页/懒加载移植到**前端 store 层**（消费既有 items/done/scan 事件流），服务端只补 **`sourceIds` 白名单**。★ `hitDedupId(kind, 规范化标题)` 同作品合并；**per-src 分页隔离**；翻页失败 ≠ 到底（连续 ≥3 次才 noMore） | `801407b` |
| **`#274`** | **换源改造：`SourceSwitchDialog` + 会话式切换**。★ **item kind → 引擎 kind 映射**（`book⇒['legado','demo']`/`video⇒['maccms','demo']`）—— 实测源的 kind 是**引擎名**，直接传 `['book']` 会过滤成空池。★ `switchBookSource` **双写**（旧条目保留 + 新条目拷贝进度入架）+ **按章节名在新 toc 定位续读** | `284454e` |
| **`#275`** | **跨源搜索体验改造**（三级筛选工具行 + 候选源下拉面板 + 类型分组 + 单源自动搜索与滚动翻页）。★ **根因修复**：结果区分支 `viewHitCount===0` 时单源视图被全局空态顶掉 —— 即「点单源内容区不更新」的真因 | `284454e` |
| **`#276`** | 跨源搜索二轮修正（工具栏源列表下拉 + 分类条样式 + 卡片悬浮按钮改发现页同款） | — |
| **`#277`** | 跨源搜索三轮修正。★ ① 源列表下拉被裁根因 = `.searchbar { overflow-x: auto }` 把**绝对定位弹层整块裁掉** ⇒ 去 overflow 改 `flex-wrap`；② 统计行改**响应式 computed**（原 `ss.status` 只在搜索结束时写一次 ⇒ 懒加载/单源刷新后统计不动的根因） | — |
| **`#278`** | **聚合搜索 · 统计口径 + 工具栏纠偏**。★★ **主根因 = 服务端 `/api/aggregate/search` 路由把 `page` 丢了**（Body 类型/解构都没这字段）⇒ 单源自动翻页发的 `page: cursor+1` 全被当第 1 页重搜 ⇒ 拉到的全是重复数据（**`#273` 起就带着这个缺陷**，demo 源每页同数据所以一直没暴露）。★ ② 单源视图显示**原始条数**、聚合统计 **dedup 后组数** ⇒ 统计行改「命中 N 组 · M 条」。★ ③ 附带修：**单源空桶重试卡死**（空页不推进 cursor ⇒ cursor/failCount watcher 都不触发 ⇒ observer 不重挂） | `aa6d995` |
| **`#279`** | 聚合结果**分类型 tab** + 源管理筛选行改造。★ a2 「全部」chip 的职责已被 tab + 返回按钮覆盖 ⇒ 移除；★ a4 **store 加 `searchedKeyword`**（旧判据 `!!ss.keyword` 把「正在输入」当「搜过」） | `fa7595d` |
| **`#280`** | **统一五页筛选组件**（新 `FilterDropdown.vue` + `source-query.ts` 字段口径 = 名称/URL/注释/分组；分组计数**按类型下钻**）。★ 四处筛选框口径原本各不相同（原发现页/工坊只搜 name+URL、源管理漏分组、搜索页只搜 name+URL） | `a269faf` |
| **`#281`** | 纵向筛选组件宽度统一（`FilterDropdown` 加 `full` prop）。★★ **竞态踩两轮**：`MainLayout` 与 `SearchView` 两处 `onMounted` **并发** `loadMeta`，in-flight fetch 从闭包**直写 ref** 覆盖注入的 mock ⇒ 封实例方法无效，修法 = 注入后 900ms 静默窗确认稳定再断言 | `2fb0345` |
| **`#267`** `#268` `#269` | 主题/字典导入交互化 · **新建源三处入口 + 下拉选引擎 + 保存校验**（★ 占位**不落服务端**；保存校验**对齐上游** `non_null_name_url`；占位模板必须带 `ruleSearch:{}`，`detectBookSource` 否则整条拒收）· **恢复已删除源改选择式**（★「清空」语义 = 清墓碑重扫 ⇒ 文件源全回来，**不是永久删除**，文案写明） | `16a287c` `9814fea` `77b4cbc` |

---

## E. 2026-10-03：阅读界面 / 本地书 / 服务（29 条）

| 编号 | 一句话（★ = 可复用的教训） | 提交号 |
|---|---|---|
| **`#218`** `#219` `#220` | **朗读三连**。★ `#218` 浮条与设置面板改 `position:absolute` ⇒ 正文区宽高**逐像素不变**；离开正文即自动停止（判据取 `r.chapter` 有→无，**不是** `r.open` —— 正文里按 Esc 走 `reset()`，`open` 仍 true）。★ `#219` 跟随位置：原对每句无条件 `scrollIntoView({block:'center'})` ⇒ 目标段在边缘被拉回中央 ⇒ **来回跳** ⇒ 改「先判舒适可视区，区内完全不动」。★ `#220` **高亮跑到后面**根因 = `onBoundary` 写 `innerPos + charIndex`（**累加**），而规范的 `charIndex` 是「相对**本次 utterance 文本**的**绝对**索引」⇒ **成倍放大**。★★ `#220` 顺带修好**本地书正文永远空白**（`#217` 真因，三缺陷叠加）：`it0` 多包一层 payload · `q()` 把 `%00` **再编一层** · 最隐蔽的是 **`req()` 前缀错**（`/api/user` ⇒ 打到 `/api/user/local-books/content`，而路由是 `/api/local-books/content`）⇒ **404 被兜底成「正文为空」**（不报错，最难查）。★ 入口三态判据**不能用 `active`**（paused 时也为 true ⇒ 「点此继续」实际是「停止」） | `985edea` `e964b21` `d586157` |
| **`#225`** `#226` | 导航栏「重启服务」按钮（★★ 实测才发现：**非 detached 的子进程会随父进程一起没** ⇒ 必须 detached + 日志落文件；探活成功才 exit，失败恢复监听）· 百草路恒 `NETWORK@request`（★ **真因不是源坏了** —— `tls.connect` 取证：该站**只发叶子证书、没发中间证书**（链长度 1），浏览器靠 AIA 补全能开、Node 不能 ⇒ 属**站点侧**，**不修源、不加「忽略证书校验」开关**）。★ 真正该修的是「这类错误在界面上说不清」⇒ 把服务端 `detail.input` 的人话原因带出来 | `5563467` `ac2171d` |
| **`#227`** `#228` `#229` `#230` | 标题栏按视图隔离 · 本地书重开 500（**仍未结案，见 `live/backlog.md` §5.1**）· 「更多」菜单偏右（基准改 `position:relative` 的 `.rd-more-wrap`）· 标题栏独立 + 滚动条归属 + 宽度回到 `#222` 之前 | `14a1098` `bb79d78` `7c134af` `f453c1b` |
| **`#232`** | 样式面板「信息」Tab 按钮/输入框堆叠（★ 真因是 `#231` **自己引入的**：`.rsp-body` 变 flex column 后子项**默认 `flex-shrink:1`** ⇒ 每行被压扁；⇒ 所有设置行 `flex:none`）。★ 页眉拆两层（外层整条 / 内层信息区）；★ **用户可配的内边距必须绑内层** | `fcdb42f` |
| **`#233`** | 页眉页脚字号/颜色失效。★★ 真因 = **CSS 自定义属性只向下继承** —— 变量给的是 `.rd-tip`，而消费它们的规则在**子元素**上（`#232` 为修对齐把整个 `:style` 挪到内层）⇒ **父元素读不到子元素的变量**，字号恒 12px、颜色恒 `inherit`，**无任何报错** | `d104aaf` |
| **`#234`** | 本地 TXT 手动指定编码。★ **底层能力早就有**，只是 `ShelfView.onImportConfirm` 调用时**没传第三参**。★ **不单列「ANSI」**（= 系统默认代码页，简中机器 = GBK/GB18030）。⚠️ 手动出口的必要性：**无 BOM 的 GBK 与 Big5 都是双字节高位序列**，可能**互相误判且不报错**（实测同一段字节按 gb18030 解是「第一号气」、按 big5 解是「菴珨瘍」—— 满屏合法汉字但读不通） | `0e9a700` |
| **`#235`** `#236` `#237` | 页眉页脚独立样式 + 线型（★ 先查上游：`ReadBookConfig` 只有**一份** `tipTextSize`/`tipColor`，`PageView` 把同色刷给上下两条线 ⇒ **上游确实共用**；本条是**超出上游的有意增强**，默认回落共用值 ⇒ 老配置行为一字不变。★ 线型渲染分两路：solid/dashed/dotted 走 `border-style`；double/wave 走 `::after`（**border 只能画一条线**））· 置顶按钮图标区分 + 再次点击取消（★ 置顶实现是「`customOrder = 全局 min − 1`」⇒ **原值被覆盖、服务端无法还原** ⇒ 由**前端在置顶那一刻记住原值**；无记忆则回落 0 并**如实标记 `approximated`**）· 发现页/工坊源类型筛选（★ 真实缺口 = **源列表接口根本没透出源类型**；⚠️ **`kind` 与 `sourceType` 正交**；★ 计数与过滤**必须同池**） | `50f3839` |
| **`#238`** | **源置顶：多源置顶 + 持久化 + 即时响应**。★ 前端判据「`customOrder` **严格小于其余所有源**」⇒ 数学上**只可能有一个**成立 ⇒ 点第三个时前两个的箭头掉回。★★ **名单落盘不能走 `hub.storage`**：那是 300ms **防抖**写，探针实测 kill 后 `kv.json` **一个键都没有**，而 `customOrder` 已落盘 ⇒ 「顺序是置顶后的、却没有源被标记置顶」且原值丢失 = **不可逆损坏** ⇒ 改独立文件 + 同步写（临时文件 + rename 原子替换） | `e4efb4d` |
| **`#239`** `#240` `#241` `#242` | ★ `#239` 真因**不在代码** —— 3000 跑的是**旧 bundle**，响应里**连 `sourceType` 字段都没有** ⇒ `?? 'text'` 把 570 源全伪装成文本（★★ 判「功能没生效」前先量「跑的是哪一份」）· `#240` ★ **`border-style` 是四边简写**，其余三边 `border-width` 仍是 `medium` ⇒ 凭空长出 3px 虚线框 · `#241` 发现页排队改 `AbortController` 中断 + **序号双闸**（`abort()` 后旧请求**仍可能已 resolve**）· `#242` 端口占用溯源（★ 占用者 **PPID 已 GONE** = `#225` detached 孤儿，**本就没有控制台** ⇒ 关窗口杀不掉） | `e4efb4d` |
| **`#243`** `#244` | 「服务」下拉收拢（★ 用**内联 SVG 齿轮**而非 `⟳`/`⏻` 字符：不同字体下粗细/位置差异大）· **分页模式四个 bug**。★★ 根因①是**高度依赖反向的自反馈**：`.se-panel` 只有 `max-height`、无 `height` ⇒ 面板高度由**内容**决定；而分页要确定列高 ⇒ 把「内容撑开后的几千 px」写回列容器 ⇒ 面板顶到 92vh ⇒ **`.se-head` 被 flex 挤没** ⇒ **用户无法退出该模式**（修法 = **容器定高、内容填满**）。★ ② `measurePages` 的 `!isPaged` 分支**提前 return** 跳过清理 ⇒ inline 残留；★ ③ column 列数**只在布局完成后**存在 ⇒ 量太早页数恒 1 ⇒ 新增 `nextTick`+**双 rAF** 的 `remeasureSoon()`；★ ④ 点左侧翻不动 ⇒ 统一 `prevChapterToEnd()` 进**上一章末页** | `df8d821` `680385f` |
| **`#224`** | **分页模式 + 样式预设双击编辑器**。★★ **先查上游 —— Legado 根本没有「滚动/分页」开关**（`ReadView.kt:898 isScroll = pageAnim()==3`，它本来就是分页自定义 View）⇒ 契约里 `pageAnim` 另外四档此前是**假设置**。方案 = **CSS multi-column**（不切 N 段 DOM：图文混排不能破坏）。★★ **两个「不报错但静默失效」的 CSS 坑**：`column-width: 100%` —— **`column-width` 不接受百分比**，浏览器**静默丢弃**回落 `auto`；`column-gap: 100%` 相对**列宽**解析，实测得 **100px**（≈`normal`）不是一屏宽 ⇒ 列几何**只由 JS 量一次**写 inline，多处**共用同一份**；★ 切回滚动**必须 `removeProperty`**（inline 优先级高于样式表） | `df8d821` |
| **`#245`** `#246` `#247` | 服务按钮居右（★ `margin-left:auto` **加错了元素** —— 写在按钮上，但作为 flex 项的是包着它的 `<div class="el-dropdown">`；★ **要「某个组件」靠右，margin 写在它的根元素上**）· 重启后 cmd 窗口消失（新增第三档 `YUEDU_RESTART_BY_SHELL=1`：只 `process.exit(42)`，由 bat 在**同一窗口**重跑 ⇒ 控制台保留、无孤儿、关窗口真能停；★ bat 用**平铺 label+goto**，括号块内 `%VAR%` 是**解析期展开**）· **共用布局入口缺失**（★★ **真根因是一个 `v-if` 把唯一的出路藏起来**：`v-if="!blocked && effectiveTarget==='book'"` ⇒ **书不在书架时整个消失**，而 `shareLayout` 语义是「勾=全局/不勾=本书」⇒ **那正是唯一需要「勾回共用」的时刻**） | `fdc5d26` `4d05678` |
| **`#248`** | **样式面板重构 + 修「只有『病宠成瘾』这本样式不生效」**。★★ **用户那句「只有这一本」是破案关键** —— 实测真实 `/api/user/books`：4 本 `readStyle=null`（跟全局 ⇒ 都生效），而病宠成瘾/夜无疆各有 9 键覆盖（颜色正好是内置预设 ⇒ 被点过一次预设）。★ **真根因 = 读取端无视 `shareLayout`**：`mergeReadStyle(prefs, bookOverride)` 恒按「全局⊕覆盖」叠加，而上游 `ReadBookConfig.kt:434` 是**二选一**（共用时**根本不读** `durConfig`）⇒ `#247` 只修**写侧**、**读侧漏了**。⇒ 判据抽成契约 **`effectiveReadStyleOverride`**（store 与单测**共用一条规则**，钉住「写侧改了读侧没改」这种半截实现） | `eea1d82` |
| **`#249`** | **背景图片 + 作用域扩到整个阅读界面 + 内置预设补全上游字段**。★ 用户问「背景是只给正文还是给整个界面」——**查上游 = 用户的猜测完全正确**（`PageView.kt:329` 把 `LayerDrawable(均色, 图)` 挂在 `vwRoot`，而 `ll_header`/`ll_footer` **自身无 background** ⇒ 透明透图）。★ `bgAlpha` 不能靠 opacity（上游只作用在 Drawable，文字不受影响）⇒ **混色**。★ 顺带修**先于本轮存在**的缺陷：`MIME` 表缺 jpg ⇒ 任何 `.jpg` 被发成 `application/octet-stream`、**浏览器拒绝渲染**。★ 契约加 `bgImgPath` 三件套（**不用上游 `bgType` 同槽复用** —— 那会让取色器拿到路径）。★ **46 字段逐条比对：本仓已有 40**。★ 顺带修静默 bug：上游颜色是 **8 位 ARGB**，而白名单只认 3/6 位 ⇒ 从上游抄来的颜色**一进「另存为」就被丢弃** | `ceefa7b` |

---

## F. 更早批次（2026-09-28 ~ 10-02）

| 批次 | 编号 | 一句话 | 提交号 |
|---|---|---|---|
| 引擎 / 基线 / 运维 | `#193`~`#200` | ① 双链基线跑通并沉淀为技能 + `baseline-segmented.sh` ② 故障源清单（可删 51 = DNS 40 + 证书 11，已 curl 复核）③ `#194` = **事件循环被同步阻塞**（非连接耗尽）④ `#195`/`#196` 日志带**源身份** ⑤ `#197` **URL charset 是死代码** ⇒ GBK 站搜索恒 0（33文学 0→808 / 51漫画 0→60 / 飞卢 0→30）⑥ `#200` 流量护栏 v2（带宽 45% + 三层限额 + 域名熔断）。`#198` = 根治见下 §G | `b47d986` `10c77b4` `6f306dd` `3226daa` |
| 拆文档 / 本地书 / 导入 | `#185`~`#192` `#213`~`#215` | ① 拆 `agent-notes.md`（1.78 万非空白 → 7 个 `notes-*.md` + 索引，**只搬家不删信息**）+ `MEMORY.md` 压回 3000 内 ② **本地书导入体验**：入口下移 · 复用「加入书架」对话框批量选文件并归组 · 空书架也可导入 · 缺路由 404 改提示重启而非 `Not Found` | `7ab06a7` `ac54a57` |
| 观看记录 / 四项双写 | `#141` `#144` `#187` `#188` | 观影历史上服务端（`D1` 先答 A、后经用户改主意重新激活，方案 B）· 四项双写 · 结案并入 | `577da04` 等 |
| 更早（`#145`~`#184`） | — | 见 [`backlog-archive.md`](backlog-archive.md)「来自 project-status 已完成表的早期行」与 [`project-status-full-20261006.md`](project-status-full-20261006.md) | — |

---

## G. 主线 / 引擎的已交付行（原 `live/backlog.md` §2 / §3）

| 编号 | 一句话（★ = 可复用的教训） | 提交号 |
|---|---|---|
| **`#205`** | **阅读界面改版重构 + 阅读样式全字段补齐**（上游 `ReadBookConfig.kt` **80 字段**），拆成四阶段：**`#221`** 三层布局（顶端标题栏/页眉/正文/页脚）+ 顶部工具栏重组（★ 契约新增**页眉/页脚 27 字段** —— **推翻**了 `#164`「页眉页脚是分页专属、不收录」的决策，因为需求把前提改了；页眉/页脚插在 `.se-body` **外面**，在里面会跟着正文滚；按钮「关掉不是消失，仍在『更多』里」）· **`#222`** 滚动条贴窗口右缘 + 左右箭头翻章（★ 做法 = **滚动容器满宽 + 内容限宽居中** —— 限宽的是容器的话滚动条贴在内容框右边，不是窗口滚动条；★ 顺带修掉 `.se-mask` 的 `padding` 让容器右缘永远差 16px）· **`#223`** 样式面板 7 Tab 重构 + 修「预设点了没反应」（★★ 真因：预设颜色**写死在白天槽**，而当时在**夜间主题** ⇒ 界面逐像素不变。对齐上游 `ReadBookConfig.kt:1075-1094` 按 `isNightTheme`/`isEInkMode` 分流写槽；★★ 探针又抓到我自己的 bug：`out = {...patch}` 会把**三套颜色全写进去**（夜间点一次顺手改掉白天配色）⇒ 改成「只写当前槽、另两槽缺席」）· **`#224`** 分页模式 + 样式预设双击编辑器（见 §E） | `87b053c` `64cf88a` `cb33128` `df8d821` |
| **`#206`** | **主题系统完善**（多套主题的导入/导出）。★ **先查上游再定导出单元** —— `ThemeConfig.kt`：`addConfigs`（`:189-205`）按 `themeName` **替换旧项/追加**；`validateConfig`（`:207-217`）**只校验 4 个颜色能否 `toColorInt()`**、不合格**整条丢弃**（不「尽力修复」）；存储 `themeConfig.json` 是**数组** ⇒ **导出单元 = 命名主题数组**，不是「当前槽」（另给一枚「只导当前」）。新 `utils/theme-transfer.ts`（解析/序列化/校验/并入，**决策只此一份**）+ store 三动作 + 设置页「外观」区三入口。★ 三个设计：① 默认**同名覆盖**（照抄上游，让「导出→改→导回」可用，另备 `keepExisting`）；② 文件带 **`kind:'yuedu-themes'`** —— 本仓已有 `yuedu-userdata-*.json` 备份、顶层同为对象，不区分就会「导入成功但什么也没变」；★ 单测抓到**我只判了「无 kind」那一半**，实测 `getSnapshot()` 返回 `{books,prefs,…}` **没有 kind**，两种形态都要能认出是备份；③ 壁纸两种形态分开：`data:image`/`http(s)` 保留，**本机绝对路径**不存在 ⇒ 清成 null 并点名报告（代价：同机备份再用会丢自定义壁纸；理由：留必然失效的路径 ⇒ 背景变空白且无任何提示） | `716247c` |
| **`#207`** | **缓存/离线「整本下载管理」**（Phase 4 残项）。★★ 此前只有「预缓存窗口 20 章」+ 阅读器单本对话框 ⇒ **没有跨书的可见性与控制力**。新增任务中心（`utils/download-manager.ts` 纯逻辑 + 依赖注入，**逐条对齐上游 `CacheBook.kt`**：队列 / 全局并发（默认 2 本，每本内 3 章）/ 全局暂停 / 失败重试 3 次 + 1s / 已缓存跳过 / 摘要四项）+ `stores/downloads.ts` + 任务落 IndexedDB（**进行中刷新后落成「已暂停」，不自动续跑**）+ `/downloads` 页（进度·暂停·继续·重试失败·取消·移除·并发设置）+ 两个入口（书架「⬇ 下载整本」/ 阅读器「⬇ 缓存」）。★★ **删掉 `reader.ts` 里重复的那份 `cacheChapters`**、取数抽成 `utils/book-fetch.ts` 两边共用。★★ 修「刷新静默少章」：对外 `pending` = **队列 ∪ 在途**（探针实测 10 章只落地 7 章） | `ab5f167` |
| **`#208`** | **WebDAV 同步 + 源分享口令**。**源分享口令链**（`D5`=B 对齐上游直链上传 · `D7`=A 手动读剪贴板）：① 口令 `encode`/`decode` 纯函数 `fa6b920`；② **直链上传** `8fe474d`（core 规则模型 `Rule` 恰 5 字段 / 字段级校验 / 内置 3 条 / 粘贴解析容忍注释与尾逗号；facade `zip-writer`（deflate 更大就退回 STORED）+ multipart 组装与 `downloadUrlRule` 求值（**恒 POST**，`type` 非 multipart **明确报错而非静默发垃圾**）；服务端配置落盘（**临时文件 + rename 原子写**）+ 端点 `GET/PUT/DELETE /api/share/direct-link`、`POST …/test`、`POST /api/sources/:id/share-passphrase`（**先上传后判 canEncode**，编不成口令时 **409 仍带 downloadUrl**）。★ 顺带抽出 `sourceShareExpiresAt()` 让「界面显示的有效期」与「口令里携带的」**同源**）。③ **WebDAV 客户端 + 阅读进度同步**（`D6`=A）：core 纯逻辑（根地址归一 / Basic 认证 / 进度文件名 / 配置校验）+ `book-progress.ts`（6 字段 + **只前进不后退**的合并判据，上传与下载**共用同一份**）+ facade `WebDavClient`（PROPFIND/MKCOL/GET/PUT/DELETE + 207 解析：NS 精确取、localName 兜底）+ 服务端配置落盘（**状态抹掉密码**）。★ 复用**本来就有**的 `ShelfBook.syncTime`（`ProgressPatch.syncTime` 不传 = 保持原值，SQL 侧 `COALESCE`）。④ **整库备份 / 恢复**：快照组装抽成 `user-snapshot.ts`（导出端点与备份**共用同一份**，防漂移）+ facade 补 zip **读侧** + 备份 = 快照 json → 单条目 zip → 传 WebDAV 根目录（`backup<yyyy-MM-dd>.zip`，**判备份靠前缀 `backup`**，对齐上游 `getBackupNames`）；恢复 = 下载 → 解出 `yuedu-snapshot.json` → **非累加**导入（`importSnapshot{overwrite:true}`）。★★ 恢复是**破坏性操作** ⇒ **必须 `?confirm=1`**（误触不该改写书架）；解不开/不是备份时**把原因说清**（不静默）。★★ 三处与上游的**有意差异**：Basic 默认 **UTF-8**（上游 ISO-8859-1 会让中文密码必然 401）· `check()` **不再「连不上也返回通过」** · 上传前先合并（不把更远的远端冲掉） | `fa6b920` `8fe474d` `45474ea` `621d853` `3a902ab` |
| **`#150`** | **分段基线的归因结论**（有效样本 **479 源**）：「目录 0」已 **0 例**（该类别早已修完）；正文空剩 **18 例**，全部归到**已有**类别（站点失效 12 · `RULE_PARSE@parse` 4 · NETWORK 2）⇒ **未新增类别名**。⚠️ seg2 那 150 源两轮环境退化未覆盖，需在 `#198` 修复后补跑 | 2026-10-02 |
| **`#194`** | **「服务端假死」归因**：**不是**连接/端口耗尽，而是**事件循环被同步阻塞**（`spawnSync` 起 Chromium + L1 同步 HTTP 的 `Atomics.wait`，实测单次最长 8.9s / 9.9s）⇒ 阻塞窗口内**任何请求都进不来**（含探活）⇒ 表现为「服务端假死」。**缓解**：分段跑 + 低并发；**根治** = `#198` | 2026-10-02 |
| **`#198`** | **`#194` 根治**（把长阻塞移出事件循环）。★★ **真元凶不是 `spawnSync`，是 `rmSync`** —— 实测隔离（事件循环停顿 estBlockedMs）：`mkdtempSync` 0ms · 渲染本身 1080ms · **`rmSync` 删 profile 18360ms** · 两者叠加 21360ms · 改异步清理后 4800ms。`rmSync(recursive)` 删刚跑过的 Chromium profile（Win 上几千文件）**比 spawnSync 本身还久一倍**，而 `#194` 的埋点**只包住 spawnSync 那一段、没包住 `finally` 里的 rmSync** ⇒ 当年完全看不到这 18 秒。改：① 清理走 `rmdir /s /q` 子进程（新增埋点 `render-cleanup`）② 新增 `asyncRenderHtml()`（`spawn` + **串行队列**上限 4；队列满则留痕 `render-queue-full` + 返回空串回落静态抓取，**不无限堆积**）③ **L1 同步渲染默认关闭**（只有 `YUEDU_SYNC_RENDER=1` 才开；渲染能力没丢 —— worker 路径走宿主异步 `WebRenderer`） | `3226daa` |
| **`#199`** | **`verifySource` 的发现链判据过窄** ⇒ 好源被误标「校验失败」。★ 上游 `CheckSourceService.kt:361-370` 是**两步**：`exploreKinds().firstOrNull { !it.url.isNullOrBlank() }?.url` → `exploreBookAwait(source, url)`；本仓旧实现只打 `home` 并断言 `items>0`，而**多数源的 home 只返回分类清单**（`filters[].options[]`，items 空）⇒ 前端 `stores/discover.ts` 走两步、校验走一步，**口径漂移**。★ **真实源实测**（479 源库 / 临时实例 :3462）：481 源中 **362 带 `exploreUrl`**，抽样 12 个绝大多数 `home items=0 filters=1` —— 旧口径会把这些**全部**误判；修复后同批 **8 个通过**。修法：`pickFirstExploreUrl()`（跳过 header 与非 url 控件，对齐上游「只取有 url 的项」），再 `category{key:value}` 判 items；`home` 已给列表时**走短路**（省一次站点请求）。★ 顺带修一个真缺口：`EngineHub.category()` 原本**没有 `scope` 参数** ⇒ 批量校验（batch 档限 RPS）第二步会**绕过限流** | `9553d00` |

---

---

## H. 早期「已完成」行（原 `live/project-status.md` 已完成表）

> 更早的批次（2026-09-28 ~ 09-30）与 `#141`/`#144`~`#146`/`#178`~`#181`/`#184`/`#186`/`#188`~`#191`
> 等 13 条，原文见 [`backlog-archive.md`](backlog-archive.md)「来自 project-status 已完成表的早期行」；
> 完整表格快照见 [`project-status-full-20261006.md`](project-status-full-20261006.md)。

## I. 2026-10-06 晚：验收反馈两条（`#301` / `#302`）→ 回到主线 `#211`

| 编号 | 结论 | 提交 |
|---|---|---|
| **`#301`** | 页眉/页脚 `{正文字数}` 按类型门控：只有文本类（book/article）显示，音频/图片/文件/视频给空串（原来是误导性「0」）。`ReaderOverlay.vue` 判 `detail.kind`，与本文件既有 `isComic`/`isAudio` 同一数据源；web dist 已重建（portable 态需重打包才可见） | 本轮 |
| **`#302`** | **定时更新整轮 14 本全失败**归因出 ×2 真缺陷并修复：① `saveBook` 把补丁当整行 upsert ⇒ node:sqlite「Provided value cannot be bound to SQLite parameter 1」（凡 detail 拉成功的书也被记失败）→ 先取原行合并再 upsert，书已删则跳过+留痕；② detail 的 id 直接用 `bookUrl`（= `encodeItemKey(itemKey())` 主键，含 `%00`）⇒ maccms `SELECTOR_MISS@parse`、legado URL 前多 sourceId 段 → 新增纯函数 `detailIdFromBookUrl`（与前端 `decodeItemKey` 同一套可逆转义）。★ 冒烟环境两坑记入 `notes-env.md`：**源目录与数据目录是两套变量**（`YUEDU_BOOK_DIR` 缺省回落语料目录 ⇒ 副本实例缺用户自导源 ⇒ 假 `SOURCE_NOT_FOUND`）；别用 `F:\tmp` 开 SQLite。**验证**：单测 **71/71**（新增转义用例）· 数据副本真跑一轮 **14/14 ok**（玄鉴仙族 +1 / 以神通之名 +1 / 夜无疆 +3，lastError=null）· **需重启 3000** | 本轮 |

---

## J. 2026-10-07：用户实测 5 条（`#308`~`#311`）→ 回到主线 `#212`

| 编号 | 结论 | 提交 |
|---|---|---|
| **`#308`** | **订阅源正文 = 完整 HTML**（用户原话：「订阅源的正文不是简单的文本加载；是组装的 web_view？完整的 html 支持？」）。★ 上游答案是**是**：`ReadRssActivity.initLiveData`（`:400-413`）`clHtml(content, rssSource.style)` → `loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", url)` ⇒ **正文就是组装后交给 WebView 执行的完整 HTML**；`clHtml`（`ReadRssViewModel.kt:258-287`）只做「`<head>` 后插 `preloadJs` / 第一个 `</style>` 后插源 `style` / 都没有则插最前」，**不做文本→段落转换**。本仓旧实现用 `htmlToParagraphs()` 把 HTML 降级成纯文本 ⇒ 播放器/`<style>`/`<script>` 全丢。修法：契约加 `html`/`htmlBaseUrl`（与 `paragraphs` 互斥）→ 引擎四处正文出口下发原文 + `injectSourceStyle`（★ **有意偏离上游一处**：style 值自带 `<style>` 时不重复包，否则 `饭团动漫` 会 `<style><style>` 整段失效）→ 前端 `<iframe srcdoc>` + `sandbox="allow-scripts …"`（**不给 `allow-same-origin`**）+ 高度回报闭环。★ 探针 `probe-308-html.mjs` **23/23**（含 CDP 进 iframe 执行上下文证明 `<script>` **真执行了**、`.ydline` 计算色 = 源里 `rgb(1,2,3)`、内容 1500px ⇒ iframe 被撑到 **1756px**） | 本轮 |
| **`#309`** | **「影视聚合(资源站)：`SELECTOR_MISS@parse: $.data\|\|$.list` · 列表规则解析为 0 条」**。★ 真因 = 本仓 `jsonGetList` 把「命中对象」包成 1 条 ⇒ `\|\|` 在**错的备选**上短路 ⇒ 真备选 `$.list` 永不尝试 ⇒ 逐条丢弃 ⇒ 0 条。修：`jsonGetList` 收紧为「**只认数组**」（上游 `AnalyzeByJSonPath.getList` 就是 `ctx.read<List<Any>>`，非数组抛异常→空）。★ 收紧后**打断了 `#73` 回归锁**（`ruleBookInfo.init` 恒空）⇒ 按上游拆出第二条路径：`getElement` → **`getObject`**（`ctx.read` 原文，对象也算命中；`AnalyzeRule.kt:384-414`、`BookInfo.kt:58-62` 是 init 的上游入口），`getElements` → `getList`。真实抓取的 CMS 响应（103456 字节）复现：修复后 `getElements($.data\|\|$.list) => 20 条`、`parseRssByRule => 20 条`。语料 23 条 `ruleBookInfo.init` 中 **2 个源**（🥝猕猴桃漫画 `$.data`、松鹤庭沐·言璃版 `$.data.bookInfo`）受影响，其余 21 条两种文档下完全一致 | 本轮 |
| **`#310`** | **源门控语义**（用户 ①②③ 三条合起来 = 一套规则）。新增 `apps/web/src/utils/source-gate.ts` 作**唯一实现**（`canSearch`/`canExplore`/`hasExploreSwitch`/`searchUsable`/`exploreUsable`/`*SwitchEnabled`），`SourceManagerView`/`DiscoverView`/`stores/discover`/`utils/search-scope`/`SourceSwitchDialog` 全部改为调用它。★ 用户最完整的一段（③）：禁用 ⇒ 发现与搜索都不可用**且不可更改设置**；无规则 ⇒ 滑块**自动禁用态**；禁用搜索 ⇒ 聚合/换源列表不出现、发现页无搜索按钮，**但源管理页「更多」菜单仍提供 🔍**（可对该源发起搜索），发现未禁用则仍在发现页；禁用发现 ⇒ 出不了发现页，搜索仍可用。★ **RSS 无「发现」概念** ⇒ 发现列显示 `—`（`hasExploreSwitch('rss') === false`）。服务端 `apps/server/src/source-caps.ts` 按引擎同表达式算 `hasSearch`/`hasExplore`。端到端 `probe-310-gate.mjs` **42/42**（含对偶：legado 必须有发现滑块、`hasSearch` 的写法不得串到 rss 上） | 本轮 |
| **`#311`** | **登录页下拉列表未展开列表项**。真因：`SourceLoginDialog.vue` 的 `<option>` 只读 `f.options`，而**该字段全仓无赋值**；上游 `select` 控件用 **`chars`**。修：`v-for="o in (f.chars ?? f.options ?? [])"` | 本轮 |

> ★ 本轮**未修只登记** 2 条：`#312`、`#313` —— **已于同日第三批交付**，见 **§K**。

---

## K. 2026-10-07（第三批）：`#312` / `#313` 交付 + RSS 登录链路 `#314` → 回到主线 `#212`

> 起点是用户同日三条追问：① Ask「上游已定论的东西，本仓为什么会有大量未同步/不一致？」② Ask「DOM/ECMAScript 支持面 + 能否引入 jQuery」③ Bug「RSS 登录：切换下拉项保存并登录 ⇒『引擎 rss 不支持登录』；刷新分类仍是旧源站」。用户明确指令「进行 `#312`/`#313`」。

| 编号 | 结论 | 提交 |
|---|---|---|
| **`#312`** | **`detectBookSource` 不认纯发现源**。★ 真因 = **本仓自我发明判据**：要求「`bookSourceUrl` 且 `searchUrl\|\|ruleSearch\|\|ruleBookInfo\|\|ruleToc`」且 `apiUrl`/`rule` 排他；上游唯一判据是 `BookSourceImport.kt:122-126` `requireBookSourceUrl()` = **`bookSourceUrl.isNullOrBlank()` ⇒ 「不是书源」**（其余字段一概不看）。★ 顺带撞出**同一判据写了两处且已漂移**（`engine-legado` 与 `facade/importer.ts` 各一份）⇒ 抽 `core/contract/source-kind.ts` 的 `isLegadoBookSource()` 作**唯一实现**（零 import 纯函数），两处改薄包装。**验证**：新增 `source-kind.test.ts` **7/7** · core **537/537** · façade **68/68** · legado **225/225** | 本轮 |
| **`#313`** | **`java.getElement` 桥偏离上游**。★ 上游 `AnalyzeRule.getElement`（`AnalyzeRule.kt:384-414`）**两种返回形态**：`Json` → `getObject(rule)`（**原值**，对象/标量/数组都算命中）· `XPath`/`Css` → `getElements(rule)`（**整个列表**）· `Regex`/`WebJs`/`Js` → 单值。本仓旧实现**一律取 `[0]`** ⇒ **错两处**（Json 该给原值、Default 该给整个列表）；且桥两侧（L1 与 worker）**一致地**用了上游没有的 `getList` 语义 —— ★ **「一致」≠「对」**（与 `#309` 同族）。修：新增 `getElementTyped()` / `syncGetElementTyped()` 返回 `{list, value}` 显式标记形态（`RuleMode` 里 **CSS 叫 `'Default'`、没有 `'Css'`**），桥 `ruleBridge` 加第三 op `'object'` 回传 `{kind:'nodes'\|'value'}` 交由 `bridgeDom` 分派。★ 三处 `ruleBridge`/`describeRuleNode` 重复（engine-legado / engine-rss / core 测试桩）收敛到 `core/selector/rule-bridge.ts`。**验证**：`java-rule-bridge.test.ts` **旧偏离锁已反转**（两条新用例：Json 目标给原值、Default 目标给整个列表；且 worker 与 L1 同形） | 本轮 |
| **`#314`** | **RSS 登录链路整块缺失**（用户报障 ③）。★ 真根因（探针真跑，非推断）：`makeRssSourceStub` 暴露 43 键**无 `getLoginInfoMap`** ⇒ 分类脚本第一行 `source.getLoginInfoMap()` 抛 `is not a function` ⇒ 整脚本崩 ⇒ 分类退化 ⇒ 后续 `SELECTOR_MISS: $.data\|\|$.list` 是**同一条链的第二段**。★ 上游这是**一等功能不是书源专有**：`BaseSource.kt:257 getLoginInfoMap()` 在 BookSource/RssSource/HttpTTS **公共父类**上；`RssSource.kt:40-44` 继承 `loginUrl`/`loginUi`/`loginCheckJs`；`RssSourceDao.kt:85` 专查带 `loginUrl` 的订阅源；`RssAdapter.kt:68` 与 `RssSortActivity.kt:303`（**分类/排序界面**）都按 `loginUrl` 出登录入口。修四层：① `core/source-login.ts` 下沉登录信息族（合并规则 / JS 可见形态 / L1 与 worker 同形**三处一处决定**；方括号与 `.get()` 都能用、方法**非枚举**；空表落盘必须 `delete`）；② `core/login-model.ts` 下沉 `loginUrl` 判定（两引擎共用）；③ rss 引擎补 `capabilities` 的 `login` + 实现 `async login()`（`ui`/`url`/`config-url`；`uiV2` 显式不支持 + `warnOnce`；只有表单没脚本 ⇒ 保存即完成）；④ `resolveSorts` **缓存键加登录指纹** + `prepare()` prime 登录态 + `loginHeaders()` 注入请求 + `RssSourceRule` 补 `loginUrl`/`loginUi`。**验证**：探针修复前后对照 —— 修复后 `has getLoginInfoMap ? YES`、`bracket/viaGet` 都为 `2-豪华资源`；`home` **不带**登录信息 **44 个分类**（hongniuzy2.com）、**带**登录信息 **48 个分类**（hhzyapi.com）⇒ **源站真的换了**，第二次（探缓存）仍正确 ⇒ 用户「没加载新源站的分类」已实证修复。单测 engine-rss **62/62** · legado **225/225** · core **537/537**。★ 两处**旧锁反转**（`engine.test.ts` 的 capabilities、`login.test.ts` 的 ③b） | 本轮 |

> ★ 同轮**只登记未修** 2 条：`#315`（登录**执行流程** `login()` 主体在 legado/rss 仍各一份 ⇒ 应抽 core 共享；本轮只共享了判据与信息族）、`#316`（`apps/server` `webdav-sync` 用例在 `pnpm -r test` **并行**下顺序抖动，单独跑 **12/12**）。
> ★ 回主线：**`#212`**。

---

## L. 2026-10-07（第五批）：「按能力位清点」落实 + RSS 报障清单归因 → 回到主线 `#212`

> 起点两条用户要求：①杜绝「这字段看起来该干嘛」式推断，先读上游取用点；②答「按能力位清点是早就提出的要求，落实中为什么会偏移」+ 结合 legado 源码核查修正测试。附第 3 批订阅源实测清单。

### 偏移的机制原因（全部可复核）

1. **要求被写成「按类别修，不按源修」**（`docs/live/memory.md:15` 等 7+ 处）——那是**反应式**（触发源 = 用户报障）；「清点」是**主动式**（触发源 = 上游能力清单），**全仓没有任何一处把它写成可执行的条目**。
2. **从未进编号清单**：backlog（编号唯一源）grep `能力位/清点` = **0 命中** ⇒ 按「要指定做哪一项直接报编号」的项目规矩，没编号 = 不会被排期 = 不会发生。
3. **有人做过替代品但量错了维度**：`scripts/gen-capability-matrix.mjs` + `docs/ref/legado-capability-matrix-full-20260928.md` 只量**书源契约字段/Java API**，**没有能力位维度、不含 rss/maccms** ⇒ `#314`（RSS 登录整块缺失）在那个视角下完全不显形；且文档自认「**同名条目出现过两次且状态不一致**…不要按清单下结论」。
4. **生成器与文档已脱钩**：脚本头写「输出 `docs/legado-capability-matrix.md`」，该文件现在是一张**「已迁移」存根**；而 live/ref 两份**不再被生成**（最后一次生成 = 2026-09-28 文档重构）⇒ 文档里「动手前先重跑」这条指令**闭不了环**。
5. **结论**：它只落实成了「原则 + 一份量错维度的静态快照」，没有落实成 (a) 编号清单里的一条任务 (b) 覆盖全部引擎与能力维度的度量 (c) 会被触发的入口。

### 交付（把清点变成可执行物）

- **`scripts/check-capabilities.mjs`（`pnpm check:caps`）**：上游 Kotlin 实体主构造器逐字段核对 —— 要么在本仓契约/真实落点，要么在登记表显式登记；两头都不在 ⇒ exit 1。首跑实测：**`RssSource` 45 字段全覆盖**（`#314`/`#318` 后）、**`BookSource` 33 字段**（与用户此前逐条核对的 33 一致）⇒ 顺带抓出 `concurrentRate` 未实现（登记 `#321`）。
- **`docs/live/capability-inventory.md`**：引擎 × 能力位表（登录 / 单 URL 源 / webView 渲染 / 翻页 / 代理 / 页面内 JS / 限频）+ jsoup 支持面 + 字段登记表 + 维护规矩（**缺口必须进编号清单**）。
- 维护规矩落进清单：**动引擎/契约 ⇒ 先跑核对器**；「上游语义不一致 ≠ 语料可观测」。

### 已修（引擎类别）

| 编号 | 结论 |
|---|---|
| **`#318`** | **`webViewOnly` 判据自我发明 ⇒ 整源拒 7 个订阅源**（24凹凸/XH发布页/阅读·全版本汇总/源仓库(官方纯净)/每日大赛-视频/91吃瓜-视频/Meimodu）。★ 上游逐行核实：`RssFragment.openRss:183` 对 `singleUrl` 源走 `getSingleUrl` → `ReadRssActivity.start`（**当一篇文章打开，从不进列表**）；`startHtml`/`shouldOverrideUrlLoading` 只作用于渲染层（`loadStartHtml`/页面内跳转拦截）；`ruleArticles` 空 ⇒ **回落 `RssParserDefault`（XML feed 解析器）**（`RssParserByRule.kt:39-41`）—— 上游**没有「整源不支持」语义**。修：`RssSourceRule` 拆出 `singleUrlOnly`（列表恒 **1 篇**：`home` 给无名分类、`category` 返回 1 条 + 正文走既有 `renderArticle`）+ `webViewFeatures`（**注记**不门控，compile 出 warn）。**旧锁反转**（`engine.test.ts` / `sorts.test.ts`）。新增 3 例行为锁（不发列表请求 = 防空转对偶；`@js:` sortUrl 求值）。**验证**：阅读·全版本汇总 / 源仓库(官方纯净) 从 UNSUPPORTED → **1 条文章**；语料核对 0 源同时配 `singleUrl` 与 `ruleArticles`（无误伤） |
| **`#319`** | **source 桩缺 bean 属性 `variable`** ⇒ `String(source.variable) \|\| "默认"` 防空写法失效（`String(undefined)` = `"undefined"` 是 truthy）。★ 上游 Rhino 把 bean getter 暴露成同名属性；`BaseSource.getVariable()` = `CacheManager.get("sourceVariable_${getKey()}") ?: ""`（**空串**，`BaseSource.kt:337`）。语料实测量：`source.variable` **6 处**、`source.key` **41 处**（后者已有）。修：rss/legado 两桩加 `get variable()`（**getter 保活性**）。回归锁 4 例（含对偶：有值时取变量本身）。**验证**：`24凹凸(myao)` 搜索分类 `wd=undefined`（0 条）→ `wd=美女` **32 条** |

### 定案不动引擎（`#320`，判例）

- **摄影图库**：首分类「搜索」0 条 = `source.getVariable()` 未设置 ⇒ 空关键词搜索页（本来无结果）；其余 5 分类 **158/32/32/32/32** 全 OK。★ 探针自身的两个坑：①首分类常是搜索（坏样本，同类坑第 N 次）；②category 契约是 **`req.filters.explore`**，传 `payload.category` 会全部退化成第一条（先看 UI 真实调用形态）。
- **七猫高清**：200 但返回 **JS 换域名壳页**（`Jump3url` → `aahh66.com`，站点改版）⇒ 需 JS 执行，属能力边界。
- **91视频**：**403「您的域名并未添加白名单」**；带源声明 UA / 再加 Referer 仍 403（**3 次 A/B**）。
- **影视聚合(资源站)**：t=2/3/4 分类站点自返 **77 字节空数据**（分类 id 不匹配）；其余分类 20 条 OK。

### 只登记未修

`#321`（`concurrentRate` 限频）· `#322`（影视聚合正文 JSON 直出 + 超时）· `#323`（24凹凸系正文图片/style）· `#324`（麻豆 ruleNextPage）· `#325`（AGE动漫 iframe 全屏）· `#326`（饭团媒体 CORS）· `#327`（jsoup 6 个未覆盖伪类，语料 0 使用）· `#328`（Lofter 复测）。**回主线：`#212`**。

## 10-08 批（`fab6fc2` · `373f721`）

| 编号 | 结论 |
|---|---|
| **`#321`** | **源级限频 `concurrentRate` 落地**。`core/net/concurrent-rate.ts` 唯一实现，语义逐行对齐上游 `ConcurrentRateLimiter.kt`（`"N/M"`=M 毫秒 N 次 · 纯数字=1 次/M 毫秒 · `0`/空/解析失败不限 · 判定段纯同步保证并发不超发）。落点 = facade `makeContext` 包闸 `ctx.http`（一处覆盖三引擎直连 + worker `java.ajax`；等待发生在占流量闸门槽位之前）；**L1 同步路径不生效**（同步等待会阻塞事件循环，头注释留痕）。`/api/diag` 增 `concurrentRate` 段。语料 30/486 源设了 rate。**验证**：单测 8 例（core 545/545）· bundle 冒烟 7/7（diag 记录 spec 与 raw 一致 + 对偶：无 rate 源不产生记录）。脚本 API `source.putConcurrent` ⇒ **`#331`** |
| **`#325`** | 正文 `<iframe srcdoc>` 补 **`allowfullscreen`**（AGE动漫等视频可全屏；RichIntro 是禁脚本的纯简介 iframe，不需要） |
| **`#329`** | **页眉/页脚三栏各硬分 1/3**。旧 `1fr auto 1fr` + `justify-self:start/center/end` 两个洞：① `1fr` 最小尺寸默认 auto（min-content）⇒ 长文本撑超 1/3；② 非 stretch 对齐让格子按内容定宽（nowrap min-content=全文宽）⇒ `overflow:hidden` 永远咬不到 =「盖住」的机制。修：`repeat(3, minmax(0,1fr))` + 格子拉伸 + `text-align` 对齐（`ReaderTipBar.vue`） |
| **`#330`** | **规则工坊 RSS 编辑适配**。旧实现非 CMS 一律回落 `LEGADO_TABS`（RSS 被塞进书源字段表）+ 左栏对 RSS 只给 JSON。修：`RSS_TABS` 对齐上游 `RssSourceEditActivity` 四分区（基本 19 字段/启动 4/列表 7/WEB_VIEW 11，字段逐条对照 `RssSource.kt` 45 字段，文案取上游 values-zh）；左栏分区 prop 联动编辑器 tab；`field()` 布尔/数字按**原类型**写回（防 `true`→`"true"` 类型污染）。另修归档里 `#328`→`#327` 错误交叉引用 |

**回主线：`#212`。**（`#322`/`#323`/`#324`/`#326`/`#328` 本轮继续）

## M. 2026-10-08（深夜批）：`#333`~`#343` 用户实测收口（12 条）

| 编号 | 结论 |
|---|---|
| **`#333`** | 次元小镇 `doc.selectFirst is not a function` —— **jsoup 仿真整类重做**：`core/src/selector/jsoup-dom.ts` 宿主活节点 + nid，L1/worker 同一份零漂移；真数据 3446 字**逐字一致** |
| **`#334`** | 听友FM 404 JSON 直出 —— **整类修**：正文页 HTTP≥400 闸门（抛 `NETWORK` 带状态码；只拦正文首页，列表/追页仍按上游语义） |
| **`#335`** | **RSS 交互重构**①③：网页型源**点源直接开阅读页**（`webViewOnly` 唯一实现 = `source-caps.ts` 只认 `singleUrl===true`）；壳层页内导航桥（导航栈 ←/→/⟳/地址/回正文）；`publicSource` 下发 `url`（id 有损规范化）。真浏览器 **10/10** |
| **`#336`** | `target=_blank`/`window.open` 一律**页内打开**（锚点/`javascript:`/`mailto:` 不拦）；`legado://import/bookSource?src=…` ⇒ 唤起书源导入 + toast；回归锁 web **6 条** + 真浏览器 **4 条** |
| **`#337`** | 首页「继续阅读」封面被拉伸 —— 真因 = grid 子项 `min-width:auto` + 卡片内 `nowrap` 信息行把 `1fr` 列撑到数百 px ⇒ 同排卡片宽窄不一（实测 62.5~432.7px）。全局修 `.grid>*{min-width:0}`，12 卡复测全 177.8px |
| **`#338`** | 七猫高清 `SELECTOR_MISS` —— **判例（引擎无罪）**：旧域名只剩 Jump3url 跳转壳，新域纯 SPA，`.video-listing` 静态页消失 ⇒ 源需作者重写 |
| **`#339`** | 麻豆 8.2 正文视频 —— **引擎侧全通**（home/category/content 三步真跑，m3u8 + `<video>` 正常）；等用户重启 3000 + 强刷复测 |
| **`#340`** | 24凹凸「拒绝连接」—— **判例（引擎/前端无罪）**：图与主站同域；WAF 指纹拒 curl 放行浏览器；用户侧 = TCP 层 ⇒ 查 DNS/代理 |
| **`#341`** | lofter 正文空白，**同症状两独立缺陷**（只修一条都没用）：① `java.getString(rule,null)` 的 null 当「传了」⇒ 在空内容上求值（对齐上游 `AnalyzeRule.kt:322` `mContent ?: this.content`）——修 L1 `makeJavaStub` + ruleApi 四桥判定 + worker `getString` 补第二参；② 正文 link 的 `,{options}` 尾巴没解析 ⇒ API 收畸形 URL 恒 400 ⇒ 走 core `splitUrlOptions` + `optionToRequest` 唯一实现。冒烟正文 **1368 字**；回归锁 `rule-link-mcontent.test.ts` |
| **`#342`** | 苹果MCS·影视小说聚合正文「暂无播放源」—— 登记取证（**仍待办**） |
| **`#343`** | **唤起导入链接全集**：上游 13 型 path + 12 条判据。`apps/web/src/utils/scheme-import.ts` 唯一实现 —— `classifySchemeImport`（path/host 归类）+ `detectJsonImportType`（`jsonImportType` 判型表，`BaseAssociationViewModel.kt:29-69` 逐条对齐，顺序敏感）；`ReaderOverlay` 只做 IO 与提示；`ImportReplaceRulesDialog` 补 `initialUrl` 通道；`html-shell` navBridge 的 `legado` 标记扩展 `yuedu`（Manifest 406-407 两 scheme 等价）。本仓无实体的上游类型明确报「暂不支持」。单测 web **14 条** |

**验证**：web **345** · rss **77** · typecheck **8 包全绿** · web build 通过（dist `index-BS7yL4oK.js` 含 `booksource`/`replacerule`/`importonline` 符号）· bundle 含 `#341` 标记（产物新鲜度已核）。**回主线：`#212`。**

## N. 2026-10-08（续批）：`#344`~`#354` 5 图报障 → m3u8 嗅探化

| 编号 | 结论 |
|---|---|
| **`#344`** | jsLib **JSON 映射表**形态（文件即 `{"键":"url"}` 的映射）被当脚本 eval ⇒ `js-lib.ts` 三形态唯一实现（脚本 / `@vue/` 前缀 / JSON 映射表），get 匹配返回对应 url |
| **`#345`** | RSS 正文图（详见 `#349` 撤销 + `notes-rss-content-images.md`） |
| **`#346`** | 麻豆黑屏 ⇒ `media-extract.ts` + RSS 媒体分支（★ `#352` 重构其门控）；`#349` 顺带修单次抓取（`net.requests` delta 2→1） |
| **`#347`** | lofter 登录框 + 桌面端**协议注册** + 深链派发器 |
| **`#348`** | 24凹凸/凹凸吧 正文图片：图由源 `ruleContent` 内联脚本 `data="{{@@#imgData@value}}"`→`atob`→`<img src="/LoadImage.ashx/…">`（相对地址）运行期注入；`凹凸吧`(tuao.cc) 规则引用站点不存在的 `#rawContent` ⇒ **该源自身规则错误**（用户拍板等源修复） |
| **`#349`** | **撤销 `#345` 装饰期改写**：`decorateRssHtml` 对每个 `img[src]`（含懒加载占位）无差别改写 ⇒ 破坏站点 `jquery.lazyload`；改写唯一归壳里的桥。真页 126 图 A/B 见 `notes-rss-content-images.md` |
| **`#350`** | 桥无限回路：`fixEl` 无条件 `setAttribute`，Chromium 对同名同值也产生 mutation ⇒ 自激；修 `if(p&&p!==v)` |
| **`#351`** | 导入预览三分类 + 自选导入（详版见 project-status 10-08 续3 行；两缺陷：勾选键 id→行下标；反集式勾选→显式已勾选集） |
| **`#352`** | **m3u8 嗅探化（RSS 媒体门控整类重做）**。缺陷：旧 `mediaFromRaw` 命中媒体 URL 就**只回 media、丢 html** ⇒ 源规则的展示结果被改掉；AGE动漫 ruleContent 产出 `<iframe src="https://jx…/m3u8/?url=…">` 托管播放页，jx **页面** URL（路径含 `/m3u8/`）被当直链 ⇒ `manifestParsingError`；麻豆 `<video src="…m3u8">` 直链页面里放不出来 ⇒ 需要播放器但**不该自动跳转**。修（用户拍板语义）：① 门控判据唯一实现 `core/src/content/media-shape.ts`：`bodySelfPlaying(raw) = bodyUsesHls(raw)（真调用 Hls API/script src=hls） || /<iframe[\s>]/`——正文自带播放通路（hls.js 播放器页/内嵌 iframe 播放页）⇒ **不附带 media**，只有「页面放不出来」的直链才 `html+media` 并存；② 引擎 `content()` 并存分支：`html=injectSourceStyle(源规则展示结果原样)` + `media`，`UnifiedContent.media` 契约注明可并存；③ 前端删「自动转交 watch + r.reset()」，ReaderOverlay html 分支浮 **`.rd-sniff` 嗅探条**（检测到视频直链 → `openSniffPlayer()`）⇒ `player.openDirect`（`PlayerMode` 新增 `'direct'`：不解析不 playAt、无选集/上下集/刷新、不记历史），播放浮窗**盖在阅读浮层之上、关闭即回正文**（新开不替换）；纯媒体分支（书源音频等无 html 场景）改嗅探按钮。④ core 窄子路径：三谓词进零依赖叶子模块，`exports['./media-shape']`，前端走 `@yuedu/core/media-shape` 导入——**从 index 导入会把 user-store 的 node:fs、net 的 undici 拉进浏览器 bundle ⇒ rollup `copyFileSync is not exported`**（2026-10-08 实测）。**验证**：core media-extract **13/13**（bodySelfPlaying 三形态对偶）· engine-rss **22/22**（AGE/麻豆/hls 播放器页断言）· web 桥 **10/10** · API 真数据（3501 fixture 同麻豆逐字同形）：content 返回 html 132 字含 `<video>` + `media={url:m3u8,format:m3u8}` 并存 · **UI 探针 22/22**（真 CDP 鼠标：发现页驱动→嗅探条自动浮现→无自动跳转→点击唤起→mp-shell 渲染且阅读浮层未被替换→direct 无选集按钮→关闭回正文嗅探条与 iframe 仍在） |
| **`#353`** | **阅读界面浏览工具条看不清** —— `.rd-navbar` 从半透明灰+inherit 改**实底深灰 `#26282c`** + 亮字（边框 `rgba(255,255,255,.14)`、url `#bdc1c6`、err `#ff8a80`）；`.rd-sniff` 同套 chrome 口径。dist CSS 静态断言过 |
| **`#354`** | **qyyuapi 生态五源能力缺口**（Movieffm/剧迷/西瓜卡通/袋鼠影视/爱动漫网，⬜ 待办）：链式证据——jsLib 是映射表 JSON ⇒ `Get('url')` 未定义；common.js **173KB** 依赖 `java.ajaxTestAll` + `const {java,source,cookie,cache}=this` 解构 + sortUrl.js 21KB 混淆 ⇒ 分类退化为 sourceUrl 字面量 ⇒ RULE_PARSE@request 模板原文。**取证方法**：真机下载 jsLib 逐个分析（沙箱 syncfetch EBUSY 起不了 curl）。判定：引擎缺 `java.ajaxTestAll`/解构上下文/混淆 JS 执行力，属**能力缺口非源坏** |

**验证**：core **13/13** · engine-rss **22/22** · web html-res-bridge **10/10** · core/web/engine-rss typecheck **0** · server-bundle 17.4MB（`bodySelfPlaying`×3）· web dist 重打（`openDirect`/`rd-sniff` 在）· **UI 探针 22/22**。**回主线：`#212`。**

## O. 2026-10-08（第八批）：`#355`~`#363` 八项报障续批 → 回到主线 `#212`

| 编号 | 结论 |
|---|---|
| **`#355`** | 嗅探条改**底部固定 dock**（`.se-panel` 内绝对定位、半透明 + `backdrop-filter`、10s 自动收成「嗅」徽标、`›` 手动收起）；排除 file/audio（正文已有语义入口） |
| **`#356`** | RSS 卡片**直达阅读**：`openDetail`/`readFirst` 把 `isRss` 提到 `kind==='video'` 之前；`readFirstDirect` 无章节时用 `it.payload` 合成一章（不再回落详情） |
| **`#357`** | 导入成功自动关闭：`ImportSourcesDialog` 成功（failed=0）`emit('close')`，有失败行不关 |
| **`#358`** | AGE「播放区域变内嵌网页」——服务端 5/5 正常出 `ageplayer` iframe；真因与修法见 **`#363`** |
| **`#359`** | qyyuapi「源变量」入口：服务端点本就存在，补 UI（`SourceVariableDialog` + 源管理「⚙ 源变量…」+ api.ts IO）+ 发现页 JSON.parse 报错引导。**附证伪**：`loginUrl.js` 自带 `catch{ $$$ = original; put($$$) }` ⇒ 空源变量不会让按钮失败 |
| **`#360`** | 苹果MCS「暂无播放源」= **整类**：`bridgeDom` 把字符串一律包 `new String` ⇒ `typeof result==='object'` 恒成立 ⇒ 源脚本走错分支。修：JSON 文本保持原始类型（`isJsonText`） |
| **`#361`** | `java.connect` 的 StrResponse 面（`raw()` 被第二份手写包装弄丢）+ `java.md5Encode16` 缺失（语料 45 处、静默错值）。两处 java 桩都改 + 回归锁 3/3（含 worker 真进池） |
| **`#362`** | 网页型订阅源 `pickSource` 早退 ⇒ `sourceId` 从未写入 ⇒ 源列表不高亮**且登录按钮无入口**。修：先切 sourceId 再开网页 |
| **`#363`** | AGE iframe 经 `/api/proxy` **不带 `r`** ⇒ 解析站按 Referer 分流回落「88影视网」首页（45,725 B，无 m3u8）；带 `r=正文页` → 6,382 B「云播放器」含 m3u8。修：壳层属性改写只对 `iframe`/`embed` 带 Referer |

**验证**：core 全量 **573/573** · 新增回归 **3/3** · 真语料 A/B（剧迷 loginUi 29 按钮）**28/29→29/29** ·
web typecheck **0**（×2）· core typecheck **0** · ServerSMOKE（3412 副本）：MCS **3/3** 出播放源 · AGE **5/5** ·
24凸凹吧 32 条/正文 20,992 字含 img · qyyuapi 5 源 home 全 200 · 产物含 `md5Encode16`/`isJsonText`/`rd-sniff-dock`/`源变量`/`embed") ref=`。
⚠️ 本机 `syncfetch` 起不了 curl（EBUSY）⇒ **jsLib 远程下载必失败**，qyyuapi 端到端**待用户真机确认**。**回主线：`#212`。**

## P. 2026-10-09（第九批）：`#364`~`#366` 三项报障 → 回到主线 `#212`

| 编号 | 结论 |
|-|-|
| **`#364`** | 「阅读 · 全版本汇总」打开即「⚠️ 获取失败：Failed to read the 'localStorage' …」（该文案**非本仓**，是站点自身 UI；根因 = 站点脚本在沙箱 srcdoc 里读 `localStorage` 抛 SecurityError）。**整类修**：壳层 `buildStorageShim` 内存态垫片（localStorage/sessionStorage/document.cookie 三件），**运行时自门控**——先 try 真访问，抛错才 `defineProperty`。探针实测真 Chromium：沙箱里该属性 `configurable:true`（未按 LegacyUnforgeable 实现）⇒ 可覆盖；非沙箱不抛 ⇒ 零改动。回归锁 **6/6**（`tests/html-storage-shim.test.ts`） |
| **`#365`** | 新建源（导航「+」/ 源管理 / 工坊左栏）下拉**没有 RSS**：三处入口补 `rss` 项 + `startDraft('rss')` 模板（`sourceName`/`sourceUrl`/`ruleArticles:''`——空串也算 detect 特征，`saveAsNew` 不带 preferred 时不被拒）+ `draftInfo`/编辑器保存校验字段映射。工坊 RSS 四分区 tab `#330` 早已就绪 |
| **`#366`** | 「点卡片仍进详情页」**真根因（第三轮报障最后一环）**：`readFirstDirect` 先 `directRead=true` 再调 `openDetail` ⇒ `openDetail` 内 `reset()` **把标志清掉** ⇒ 详情就绪必铺详情页。修：先 `openDetail`（同步段跑完）再武装（Vue 批处理 ⇒ 首帧前就位）。UI 按用户口径：RSS 卡片去「详情」浮现钮、只留「打开」居中（grid/wide `solo` 类 + 列表视图同删）；卡片/标题/打开全走直达 |
| **附带** | `buildResourceBridge` 的 1200ms 轮询 interval 在 **node 测试宿主挂住进程** ⇒ web 全量套件自 `#345b` 起从未跑完（本轮两轮 SIGTERM 实证）。修：`if(t&&t.unref)t.unref()`（浏览器返回 number 无 unref ⇒ 判过再调，零影响） |

**验证**：web 全量 **367/367**（含新回归 **6/6**；挂起修复后首次完整跑通）· typecheck **0** ·
真浏览器 ServerSMOKE 三阶段全通（`.tmp-r3/probe-364-366.cjs`，真 CDP 鼠标）：工坊 `?new=rss` 草稿/`sourceName` ✓ ·
88/88 卡片 `solo`、详情钮 **0**、打开钮「▶ 打开」✓ · 点卡片 80 拍采样 `.rd-head` 出现 **0 次**（详情页彻底抑制）✓ ·
全版本汇总 iframe srcdoc 含垫片且**垫片为第一脚本** ✓ · 产物 grep `__yuedu_probe__`/`unref`/`RSS 订阅源`/`solo` 全命中。
⚠️ 麻豆传媒内容 12s 未出（`.rd-content` 未现）——网络/站点侧，与本批路由无关，待用户真机复核。

## Q. 2026-10-09（第十批）：`#367`~`#371` 五项报障 → 回到主线 `#212`

| 编号 | 结论 |
|-|-|
| **`#367`** | 测试版链接 HTTP 502 = **蓝奏云 WAF 按 UA 分流**：代理默认手机 UA 直连 `moshanging.lanzout.com` 302→`www.lanzoum.com` 同路径 400（带不带 Referer 都 400）；桌面 UA 200 直接出页。**整类修**（`apps/server/src/index.ts`）：referer 阶梯跑完仍 400 且 UA 仍是代理默认（源自定义 UA 不补）⇒ 换桌面 UA **补一发**（只一次）。冒烟：502 `UPSTREAM_400` → **200·7302B 真文件夹页** |
| **`#369`** | AGE 云播放器区域回落解析站首页 = **双根因**：① 服务端 `srcSite` 只读 `bookSourceUrl` —— RSS 源站点在 `sourceUrl` ⇒ **全部 RSS 源 srcSite 恒空**，referer 阶梯丢「源站点」环；② 壳层给 iframe/embed 发 `r=htmlBaseUrl`（AGE=API 地址，陌生 origin）⇒ 陌生 explicit **权威单发**不试错，且 jx 回首页是 200（不在 REFERER_RETRY_STATUS）。**curl 矩阵**：`r=api.agedm.io/...`→200·53,282B 首页❌；`r=https://m.agedm.io/`→200·6,397B 云播放器✅。**修**：`srcSite` 补读 `sourceUrl`（index.ts）+ `proxy-referer.ts` refererChain 降级（explicit origin ≠ srcSite ≠ assetOrigin ⇒ 非嵌页地址，链重排 `[headerRef, srcSite, explicit, assetOrigin]`；headerRef 永不降级；同 origin 保持权威单发）。单测 **13/13**；3413 冒烟 jx 陌生 r → **200·6397B 云播放器** |
| **`#368`** | 嗅探工具条遮挡页脚：`.rd-sniff-dock` `bottom 14→52px`（页脚 = `.se-scroll` 文档流元素 `#251`，tip 行+padding ≈31px、padding 调 20/20 也才 ~51px；页脚自动隐藏只切 `visibility` 高度不变 ⇒ 固定值两态稳定）· `right 14→18px` 内收 |
| **`#370`** | 详情页/阅读页**两层独立**（按钮/功能/布局不动）：关闭按钮/点浮层背景/Esc = `closeTopLayer()` —— 正文层开着⇒`reset()` 回详情层（保 detail/目录，同「返回详情」工具）；详情层⇒`close()` 整关。`openWeb` 网页即正文会话的「详情」是合成的 ⇒ store 新增 `webDoc` 标志（openWeb 置位、reset/close 复位），webDoc 时关闭=整关（不落空壳详情页） |
| **`#371`** | webViewOnly 源（XH发布页/全版本汇总/源仓库）点击后右侧残留其他源分类/卡片：store 新增 **`resetToWebOnlyCard`** —— abort + `++seq` 作废在途响应（否则旧 explore 回来把残留**盖回来**）+ 清 filters/active/err/inputs + 注入 1 张单卡片（`title`+`payload.link`，形状同普通卡片）。`pickSource` 网页分支不再 `openWeb`（修正「点击直达」）—— 点源行只选中+重置右侧，**点卡片**由 `openDetail` `#356` 分支接住 → `openWeb`。「↻ 刷新」守门（`onRefreshContent`：webViewOnly 直接忽略，防撞 UNSUPPORTED 冲掉单卡片） |

**验证**：`proxy-referer` 单测 **13/13** · 全仓 typecheck **0**（engine-legado/facade/web/server）· 3413 冒烟（首页引用新 hash 资产 + 新 CSS 200·text/css + API 675 源）·
UI 探针 `.tmp-r3/probe-370.cjs`（真 CDP，3413）：**A1**~**A7**（点源行浮层不出现【对偶】/ 恰 1 卡片 / 分类条空 / store items=1 filters=0 / link 为源网址 / webDoc 关闭=整关）· **B1**~**B5**（详情铺出 / 目录进阅读 / 嗅探条 CSS bottom=52px right=18px / 关闭阅读→详情仍在 / 关闭详情→整关）**全过**。
产物 grep `bottom:52px`/`打开网页` 命中。**服务端已改 ⇒ 需重启 3000**。**回主线：`#212`。**

## R. 2026-10-09（第十一批）：`#372`~`#374` 三项 Add → 回到主线 `#212`

| 编号 | 结论 |
|-|-|
| **`#372`** | 「浏览器能开、引擎打不开」= **TLS 证书链不完整**（站点漏配中间证书，浏览器 AIA 补全、Node 默认不补）。修（core 新 `net/tls-aia.ts` 唯一实现）：仅对**链不完整**错误码族（`UNABLE_TO_VERIFY_LEAF_SIGNATURE`/`UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)`/`SELF_SIGNED_CERT_IN_CHAIN`/`DEPTH_ZERO_SELF_SIGNED_CERT`；刻意排除过期/域名不匹配）⇒ `tls.connect(rejectUnauthorized:false)` 取 `getPeerCertificate(true)` 全链（fingerprint 去重防根自指）→ 逐级读 AIA `CA Issuers - URI` 下载 DER（0x30 0x82 魔数校验）→ `derToPem` → **per-host undici Agent(ca) 缓存**（过期重建/size>64 清空/inflight 去重）→ fetch 重试一次；`netStats.aiaRetries` 可观测 + warnOnce 留痕。`fetchOnce` 改 `fetchOnceInner(url,opts,signal,agent)`；core 加 `undici@^6.28.1`（零依赖包）。单测 **4/4**（触发集方向断言） |
| **`#373`** | 「点 RSS 源卡住后全站『服务离线』只能重启」= 慢源卡死 `/api/run` ⇒ 前端心跳（15s×3 失败）误判离线。修（facade `hub.run`）：`Promise.race([out, timeout])`，`runTimeoutMs` 默认 **120s**（HubOptions 可配）；超时抛 `EngineError('NETWORK','request',{runTimeout:true,action,runTimeoutMs})`（message=`NETWORK@request`，前端 `/^NETWORK/` 兼容 + detail.input 可辨）+ console.warn 留痕；**底层任务不取消**（跑到自然结束，syncSourceState 照常回写） |
| **`#374①`** | 茶杯狐狸「点目录不播」：`followPlayPage` 把 `url_next` **媒体直链**当 HTML 抓必 miss。修（engine `followPlayPage`）：候选循环内 `fetchRuleUrl` 之前先判「候选即直链」（`MEDIA_EXT_RE`/unescape 后匹配）⇒ `toMedia(u,u)` 直取 + warnOnce。单测 +3（直链在前命中即返回【对偶】/query 带 .m3u8 形态），follow-play **10/10** |
| **`#374②`** | 嗅探播放统一影视播放器：`openSniffPlayer` 分流 —— `canSession = !webDoc && 目录有可播章` ⇒ `openPlayerAt(chapterIdx)`（`openSession(mode:'content')`，目录=选集列表、上一集/下一集/刷新重解析）；webDoc/目录空 ⇒ 保持 `openDirect`。**UI 探针 A7/A8/A9 实证**：`session.mode==='content'` + 「选集（40）」+「‹ 上一集|下一集 ›」按钮渲染 |
| **`#374③`** | NAV 页内跳转后嗅探停在章级旧链接：core `resolveUrl` 抽零依赖叶子 `net/url-resolve.ts` + `media-extract` 只 import 叶子 ⇒ core package.json 加 `"./media-extract"` 窄子路径 export ⇒ 前端 `mediaFromRaw` 复用（此前该模块经 `../net` 拉进 node-only render 链，rollup 挂）。前端新 `navSniffMedia` computed（`navIdx>0` 才对当前页跑提取）+ `sniffUrl = navSniffMedia ?? chapter.media`；`openSniffPlayer` NAV 命中 ⇒ openDirect（判据与嗅探条同源防「显示A播B」）。★ 真源多选集场景（苹果MCS，用户数据区源）**探针无法复现，待真机验证** |
| **附带 1** | **空 URL 渲染 hang**（茶杯狐狸冒烟发现，整类修）：站点无播放数据时 `url_next` 为**空串** ⇒ 源脚本 `startBrowserAwait('')` ⇒ worker `rpc('render',{url:''})` 宿主白等 15s（content 15.3s→36s）。修：`js.ts renderOrFetch` 入口 + WORKER_SRC 内 webView/startBrowserAwait 三处空守卫（返回空 strResponse）。实测 content **1.1s** |
| **附带 2** | **前端 TDZ 回归**（#374③ 引入，探针抓的）：`watch(sniffUrl)` 建立时 Vue **立即求值一次 getter**（非 immediate 也拿 oldValue）⇒ getter 链 `sniffUrl→navSniffMedia→navIdx` 撞上**尚未声明**的 `navIdx` ⇒ `ReferenceError: Cannot access 'Rt' before initialization` ⇒ 渲染树中断 ⇒ **整个阅读浮层静默消失**（store 正常、用户视角「点了没反应」）。修：嗅探区块整体移到 NAV 声明区之后 + 块内 `navSniffMedia` 提到 `sniffUrl` 前 + 位置纪律注释。★ 教训：**setup 里的 watch 建立 = 立即求值；SSR 实验测不出（SSR 跳过 watch）** |

**验证**：core 单测 **577**（+tls-aia 4）· engine-legado **230**（+follow-play 3）· facade **74** · engine-rss 84 · web **367** —— 0 fail；typecheck core/engine-legado/facade/web **0**；bundle grep `aiaAgentFor`(2)/`runTimeoutMs`(6)/`CA Issuers - URI`/`空地址守卫` 命中。
3414 冒烟（副本数据 + `--no-network-family-autoselection`）：首页 200 引新 hash 资产 · engines 200 · 茶杯狐狸 search 0.94s/detail 1.05s/**content 1.1s** · 麻豆传媒AI search 60 条/content 下发 m3u8 media · diag `aiaRetries` 已上 `/api/diag`。
UI 探针 `.tmp-r3/probe-374.cjs`（真 CDP，3414）：**A0**~**A10**（pinia 对位点非 video 卡片【第 0 张恒 book】/ 详情铺出 / 目录可点 / 进阅读 / 嗅探条展开 / 唤起播放器 / `mode=content` / 选集(40) / 上一集下一集 / 关播放器回阅读嗅探条仍在）· **C**（webDoc openWeb 回归）**全过 ALL PASS**。
待验：`#372` 真实链不完整站点 · `#373` 120s 真触发 · `#374③` 苹果MCS 多选集真源。**服务端 + 前端都改 ⇒ 需重启 3000**。**回主线：`#212`。**

## S. 2026-10-09（第十二批）：`#375`~`#376` 两项报障 → 回到主线 `#212`

| 编号 | 结论 |
|-|-|
| **`#375`** | 源仓库（官方纯净）「点生成无效」——**双缺陷叠加**，缺一不可：① **NET 桥只重写绝对 http(s) URL**：yckceo 站点脚本 `$.get('/index/durl/add.html?data=…')` 相对 XHR 放行 ⇒ 按 `<base href>` 解析到远端直连 ⇒ opaque origin CORS 拦响应（网络层 200、JS 层 ERR_FAILED、站点回调静默不执行）。修（`html-shell.ts` `prox()`）：相对 URL 先按 `document.baseURI` 解析成绝对再代理（`data:`/`blob:`/`javascript:`/`mailto:`/`tel:`/`#`/`about:` 与已代理地址不动）。② **CORS 预检死区**：桥改写后 `X-Requested-With` 是非简单头 ⇒ Chrome 发 OPTIONS 预检 ⇒ Fastify CORS hook 对白名单外来源 **204 短路但零 CORS 头** ⇒ 预检失败 ⇒ 真 GET 被拦 ⇒ `$.get` 回调永不执行。修（`cors.ts` 新 `corsPreflightFor` + `index.ts` hook 接线）：**范围钉死**的预检特例 = 仅 `OPTIONS × Origin:'null' × 路径 /api/proxy` 放行，`ACAM: GET,OPTIONS` + `ACAH` 回显请求头（≤256 字符，超限回落 `content-type`）；不碰 #154/#155 白名单、不含 `'null'` 的通用放行（data: iframe 伪造面不变）。**取证**：CDP OOPIF 直连沙箱 srcdoc iframe target（`/json/list` 见 `type:'iframe', url:'about:srcdoc'`，取代 #336 的 setDocumentContent 技法）+ handler 源码取证（`ret != 0` 空串 false ⇒ 204 也不弹层）+ 上游幂等临时链接 `yckceo.com/d/<hash>`。**端到端**：3415 重启后 probe-375-v7 复跑 —— 预检 204（带 CORS 头）→ GET 200 → `[7] 弹层 = {dlg:true, skin:'addjson-class', dlgText:"生成的地址均为临时数据…"}` ✅ |
| **`#376`** | 苹果MCS「嗅探只嗅到一集、页内切集不跟随」——`navSniffMedia` 基于**静态 HTML 快照**，站点脚本页内切集（换 `<video src>`）后快照不变。修三层：① **LIVE 观察桥**（`html-shell.ts` 新 `buildLiveMediaBridge`，无条件注入）：iframe 内 MutationObserver（src 类属性，300ms 节流）+ load/DOMContentLoaded + 1200ms 轮询兜底（`currentSrc` 被 JS 改 property 无 attribute mutation）；收集 `video/audio/source/embed/iframe` 实际挂载地址（`currentSrc` 优先），**unproxy 还原** RES 桥改写的 `/api/proxy?u=` 地址（⚠️ RES 写回**绝对**地址 ⇒ 正则前缀可选匹配——首扫实际由 RES 改写触发的 mutation 驱动，相对形态正则 ⇒ items 恒空，探针实证）；去重累积（上限 60）+ cur=第一个 video/audio；变化才 `postMessage {yueduLiveMedia:{items:[{u}],cur}}`。**判据注入**：`fn.toString()` 方案不可行（编译产物引用被压缩器重命名的模块级标识符 ⇒ iframe 内 ReferenceError）⇒ 注入 core `media-shape` 的 `MEDIA_EXT_RE`/`MEDIA_HINT_RE` **正则 source 值**（`likeMediaUrl` 拆两半导出，media-extract 门槛改引用——判据唯一实现不变）；format 父页用 `inferPlayFormat` 补（桥不抄第二份）。② **player store**：`openDirect` 支持带 `items`（direct 会话有选集列表，PlayerOverlay 按 `items.length` 渲染——**零改动**）+ `index`；`resolve` 加 direct 分支从 `payload.url` **零网络直取**；新 `followDirect(url,fmt)`（页内切集跟随：换 url + index 对齐，play 会话不动作）。③ **ReaderOverlay**：`onHtmlFrameMessage` 加 `yueduLiveMedia` 分支 → `liveSniff` ref；`watch(frameDoc)` 清空（⚠️ TDZ：watch getter 建立即求值 ⇒ 必须放 `frameDoc`（NAV 区）之后，#374 附带 2 同型坑再验）；`sniffUrl` 三级优先 `liveSniff.cur > navSniffMedia.url > chapter.media.url`；`openSniffPlayer` LIVE 优先（openDirect 带 items+idx）；direct 会话开着时 watch liveSniff.cur ⇒ `followDirect`。 |
| **附带** | ① **探针技法**：`.mts` ESM 无 `require`（`node:http` 要 import；被 catch 吞掉 ⇒ target 轮询假失败）；setDocumentContent **重置文档** ⇒ 顶层 hook 必须随 HTML 一起铺、壳产物放 `iframe.srcdoc`（保真形态）；探针 DOM 操作走 `contentDocument`。② **`A \|\| B && C; D` 短路坑**：`mv … \|\| rm -rf … && mv …` 中 A 成功仍执行 C ⇒ `cannot stat` 假告警（实际已成功）。③ res-bridge 测试旧断言 `doesNotMatch(/MutationObserver/)` 与 LIVE 桥撞车 ⇒ 判定标记换资源桥独有 `data-echo`。 |

**验证**：web **387**（+live-bridge 8 / +player-direct 5 / −res-bridge 断言收窄）—— 0 fail；typecheck core（tsc）/ web（vue-tsc）**0**；core media-extract **13**（判据下沉零语义变化）；dist 重打 ×2（unproxy 修后 `index-DveFB7Mh.js`，grep `yueduLiveMedia` 命中 2；旧 dist 移 `/f/.tmp-dist-old-375`、`/f/.tmp-dist-old-376`、`/f/.tmp-dist-old-376b`）；server bundle 18.1MB（#375 CORS hook，grep 预检特例命中）。
**端到端**：3415 重启（新 bundle）→ curl 预检三态（null×proxy 放行 / snapshot×null 不放行 / evil 不放行 / 5173 白名单原样）→ probe-375-v7 弹层 ✅。probe-376.mts（真 Chromium + 真 buildHtmlDoc 产物 + iframe srcdoc 保真形态）：首扫 items/cur=原始直链（unproxy 生效）→ RES 改写实证 → 切集×2 cur 跟随 + items 累积 3 条 ✅。
**#375 服务端 + 前端都改 ⇒ 需重启 3000**。**回主线：`#212`。**

---

## T. 2026-10-09（第十三批）：`#377` ①弹层视口内 ②播放列表整表 ③百草露 AIA → 回到主线 `#212`

| 编号 | 结论 |
|-|-|
| **`#377①`** | 源仓库「生成」弹层（layui `layer.open`）**落在文档中段**（实测 `top:2187.5px`）、用户必须滚动才看到。**根因**：`#308` 把 HTML 正文 iframe 撑到**内容全高**（实测 `htmlFrameH=4875`）⇒ 子文档 `innerHeight`=全高 ⇒ layui 用文档高算垂直居中 `(4875-500)/2=2187.5` 必然错位；opaque iframe 里没有任何「父页可见窗口」信息。**修法（判据互不重叠的两层）**：① 壳层 `LAYER_FIX_CSS`（`html-shell.ts` **唯一实现**）：`.layui-layer{top:0!important;transform:translateY(var(--yuedu-vp-top,0px));margin-top:12px!important}` —— `!important` 压站点**内联** `top`、用 CSS 变量承载偏移；新 `buildLayerViewportBridge()` 观察浮层出现 ⇒ `postMessage {yueduLayer:{count}}`，并收父页 `{yueduVpTop}` 写变量。② `ReaderOverlay.pushLayerViewportTop()`：用「iframe 顶边相对 `.se-body` 可见带顶」的**屏幕量差**算 `T=LAYER_MARGIN-bandRelTop`（**全程不用 `scrollTop`** ⇒ 滚动中/后都正确，钳 ≥0）；报文到达即推 + `120/360/800ms` 追平布局落定；滚动时（`layerSeen`）再推。**用户 2026-10-09 修正**：「**不是**固定到视口中间，是弹出时在**页面上方**、滚动条还没滚动时的视口内，**无需固定**」⇒ 目标 = 可见带顶部偏内 `MARGIN=28`，**不做**垂直居中/固定。 |
| **`#377②`** | 苹果MCS「嗅探到播放列表所有集」（截图：双线路、多集）。**根因**：`ruleContent`（26368 字 `@js:`）**自己产出播放器 HTML**——每集是 `<button data-url="完整直链">`（点击才 `vp.src=url`）、线路名另一排 tab；旧 LIVE 桥只观察 `<video src>` 实际挂载地址 ⇒ 只能跟随当前集、拿不到整表。**修法（不新增第二份判据）**：`scan()` 除媒体元素外再扫「带媒体直链的元素」`[data-url]/[data-src]/[data-href]/[data-video]/[data-play]/[data-mp4]/[data-m3u8]/a[href]/button` —— 只有 core `media-shape` 的 `like(url)` 为真才收 ⇒ 普通导航链接/广告按钮**不混入**（噪声由同一判据挡）。`seen` 由 url 数组改 `{u,t}` 表：`t`=集名（`data-title > data-name > title > 文本`，截 40 字；去重时首个非空名胜出）；`attributeFilter` 补 `href/data-href/data-play` 等。`ReaderOverlay`：`LiveMediaItem` 加 `title`、`takeLiveMedia` 保留 `t`、`openSniffPlayer` 传 `title` 进 `player.openDirect(items)` ⇒ 选集列表显示**集名**（非序号）。 |
| **`#377③`** | 百草露 `NETWORK@request · UNABLE_TO_GET_ISSUER_CERT`，用户质疑 `#372` AIA 补全「没有自动补全」。**实测复现**：该站是 Let's Encrypt **新目录树**链 `leaf(baicaolu) → YE1 → Root YE → ISRG Root X2(根)`。`#372` **两个缺陷缺一不可**（补全后错误码从 `UNABLE_TO_VERIFY_LEAF_SIGNATURE` **变成** `UNABLE_TO_GET_ISSUER_CERT`，正是用户看到的那个）：① **只追一层** —— 旧循环只遍历 **leaf 自己**的 AIA URIs（LE 只给 1 条 `ye1.i.lencr.org`）⇒ 拿 YE1 就停，YE1 的 issuer `Root YE` 仍不在系统根。修：`collectChain()` **递归追链**（每下载一张就解析**它自己的** AIA 继续往下，直到某张证书 issuer 已在系统根 / 超深度 / 无 AIA；深度上限 4）。② **`ca` 覆盖系统信任库** —— `new Agent({connect:{ca:pems}})` 会**整体替换** `tls.rootCertificates` ⇒ 链追全也找不到顶端根。修：`ca=[...tls.rootCertificates, ...pems]`。**顺带形态坑**：`X509Certificate.infoAccess` 是**字符串**（`"CA Issuers - URI:http://…"` 多条逗号分隔），与 `PeerCertificate.infoAccess`（对象 map）**不同**——按对象键取恒 `undefined` ⇒ 追链恒在第 0 层停（补全静默失效）；新 `aiaIssuerUris()` 做**唯一解析**（已导出供单测）。取 leaf 改 `getPeerCertificate(false)`（补全场景链本就不全，只要 leaf 本体）。 |
| **附带** | ① **探针技法**：yckceo「生成」弹层只在**全选**路径出现（只勾 3 个走直接下载分支、不弹层）⇒ 探针点第一个 `.layui-form-checkbox`（layui 复选框的**可见代理**，点 `input` 无效）；站点多次自动化后**限流**（layer 不再出现）⇒ 离线对偶断言（`Page.setDocumentContent` 铺壳层 + 一个 `position:fixed` 浮层，手动设 CSS 变量）补方向证明。② `MIN(弹层高,可见带高)` 物理约束：弹层 500 > 可见带 593 时 rel≈94 已「首帧即可见」；判「在带内」用 `rel≥-4 && rel+h≤bandH+8` 留 8px 容差。 |

**验证**：web **394**（+layer-bridge 4 / +live-bridge 集列表 3）· core **579**（+tls-aia 2）· typecheck core(tsc)/web(vue-tsc) **0**；dist 重打（末次 `index-BRod_bKB.js`，grep `data-mp4`/`grabEp`/`addSeen` 命中）；旧 dist 移 `.tmp-r3/dist-old-377{,b,c}`。server bundle 18.1MB（`#377③` 走 core ⇒ 重打，grep 递归追链）。
**端到端**：`probe-377-layer-vp.cjs`（真 CDP yckceo）：弹层内坐标 `top` 由 **2187.5 → 12**、屏幕顶 `rel=94` ∈ 可见带(593) ⇒ **首帧即可见** ✅；`probe-377-cssvar.cjs` 离线对偶三断言（内联 top 被覆盖 / 变量线性驱动 vp=300→312 / vp=2188→2200 复现旧位置带外）✅。`probe-377-playlist.mts`（真 Chromium + 真 `buildHtmlDoc` + 真 MCS 形态 HTML：2 线路×4 集）单条报文给全 **8 集含集名**、`about.html` 噪声未混入、点第 5 集 cur 跟随且累积不丢 ✅。**临时实例 3499**（新 server bundle + 数据目录副本）：日志 `[net-guard] [m.baicaolu.com] TLS 证书链不完整，已按 AIA 自动补全 2 张中间证书并重试`；`/api/run search` 百草露返回真实书目 ✅。
**#377③ 服务端 + 前端都改 ⇒ 需重启 3000**（①② 仅前端 ⇒ 重建 dist 已生效）。**回主线：`#212`。**

## U. 2026-10-09（第十四批）：`#378` `/api/proxy` 上游 4xx 透传（502 语义错位）→ 回到主线 `#212`

| 编号 | 结论 |
|-|-|
| **`#378`** | momoa.cc.cd「阅读 · 全版本汇总」页内「测试版」卡片「**获取失败 HTTP 502**」，用户：「上午修过可以加载、现在又 502；App 端正常」。**归因（实测闭合）**：卡片由页内 JS **直连 `api.github.com/repos/<o>/<r>/releases/...`**（~10 分支仓 ×2 类 ≈ 20+ 请求，iframe 内经 NET 桥改写 `/api/proxy`）；**GitHub 未认证 API 限流 60/h/IP**（实测 `remaining:5, used:55`；打满 `0/60`）⇒ 上游 **403**（`x-ratelimit-remaining:0`，body `API rate limit exceeded`）。**缺陷类别 = 把「上游明确的拒绝」伪装成「中介故障」**：旧 `res.status>=400` **一律** `reply.code(502)`（`UPSTREAM_403`）⇒ 站点脚本 `if(!res.ok) throw Error('HTTP '+status)` 就显示成「HTTP 502」。⇒「上午能加载 ↔ 下午 502」= **限流窗口重置↔耗尽**，非站点故障；App 正常=独立出口/配额。**修法（判据唯一实现新文件 `apps/server/src/proxy-status.ts`）**：`proxyStatusAction`（≥500→502 / ≥400→透传 / <400→pass）· `isRateLimited`（429 或 `x-ratelimit-remaining==='0'` —— GitHub 用 403+该头表配额耗尽，**光看状态码与防盗链 403 无法区分**）· `UA_RETRY_STATUS={400,403,429}`。`index.ts` 接线：4xx 透传真实码 + `retry-after`/`x-ratelimit-*`/上游 body；5xx 仍 502；Referer 阶梯见限流即 `break`（换了也没用）；`#367` 的 UA 兜底由「仅 400」扩至 `UA_RETRY_STATUS` 但限流不补发。**对既有场景安全**：`<img>`/`<video>` 不读状态码，只有脚本调用方关心。 |
| **附带** | ① 该站同形症状 `#367` 注释里已有原文 —— 上午修的是**蓝奏云 WAF 的 UA 分流**（400→桌面 UA 补发），与本条**同形不同因**，故 `#378` 独立编号。② 探测 GitHub API **会消耗真实配额**（本轮把剩余从 5 打到 0）—— 做限流类探针要**先记 `rate_limit` 基线**。 |

**验证**：新 `proxy-status.test.ts` **8/8**；server 全量 **102 tests / 101 pass**（唯一 fail = `login-window.test.ts` Preferences「Crashed vs Normal」，真 Chromium 时序抖动、与改动无关，同 `#316`）。**临时实例 3498** curl 四态：上游 **404→404** / **403 限流→403**+`x-ratelimit-*`+GitHub message / **429→429** / **500→502**（对偶）/ **200→200**（对偶）✅。typecheck `@yuedu/server` **0 错**；server bundle 18.1MB（patch 3/3）。
**`#378` 改 `apps/server` ⇒ 需重启 3000**。⚠️ 本条修的是**状态码语义**，不解决配额本身（限流按 IP，根治需用户侧 token/错峰）。**回主线：`#212`。**

## V. 2026-10-09（第十五~十七批）：`#212` 本地书增强 Step1 + Step2 + Step3 → 下一步 Step4（mobi/pdf/azw3）

| 编号 | 结论 |
|-|-|
| **`#212` Step1** | 四项低成本先落：**⑥ txt `tocUrl` JS 净化**（`sanitize.ts` 新建 —— **刻意不 `eval`**，只做受支持纯表达式子集 `@replace:正则@替换`/`@trim`/`@all`/空串；不支持 ⇒ 保留原标题 + `warnOnce`。实测上游 26 条内置 `TocRule` 的 `replacement` **全为空串** ⇒ 默认本就不净化）· **⑤ 超长章节拆分**（`txt.ts splitLongChapters`：> `MAX_LENGTH_WITH_TOC`(102400) ⇒ 原章退化 `isVolume=true` 卷名、正文按 10KB 重切、子章 `原标题(1)(2)…`）· **④ 每章字数**（epub `epubChapterWordCounts()` 逐章遍历；UMD 去空白计数）· **②a UMD**（`umd.ts` 新建，零依赖自研）。 |
| **UMD 格式（权威）** | 魔数 `89 9b 9a de`；主块 `#`+[2B LE type][1B flag][1B `len+5`]+载荷；附加块 `$`+[4B checkNum][int32 `len+9`]+载荷；type 1 头/2 标题/3 作者/7 类型/11 正文总长/129 正文/130 封面/131 章偏移/132 标题或 zlib 分片（靠 `checkNum==主块读到的` 区分）/135 PageOffset；正文 = **zlib 分片**（`inflateSync`，**非** epub 的裸 deflate `inflateRawSync`）拼接后按**字节**偏移切章；`0x2029` → `\n`。★ 坑：主块读 checkNum 后**必须把块内余量跳完**（type 129 正文就在余量里）；标题块 `[1B 长度][UTF16LE]` 的**长度是字符数** ⇒ 字节 = 长度 × 2。 |
| **`#212` Step2** | **epub 内嵌图**：含图章**顺带**返回 `html`（与 `paragraphs` 并存）；**无图章不出 `html`** ⇒ 继续走段落渲染保住字号/行距/高亮。前端 `isHtmlChapter = !!r.chapter?.html` 走 `#308` 的 `<iframe srcdoc>`（`#352` 规定「html 存在时正文分支优先」）。图片地址 = 根相对 `/api/local-books/asset?bookUrl=…&path=…`（core 不认识 HTTP，只接抽象 `toAssetUrl(zipPath)`）。★ iframe 内图片两道坎必修：`abs()` 对 `/api/…` 抛错（srcdoc `baseURI=about:srcdoc`）⇒ 首字符 `/` 直接拼 ORG；`prox()` 无条件改写为 `/api/proxy?u=` ⇒ 见 `ORG+'/api/'` 前缀原样返回（**只改 resource bridge，NET 桥保守不动**）。★ 净化口径与上游差异（刻意）：上游 `formatKeepImg` 是「只留 img、文字全丢」，本仓「**留文字也留图**」，去 `script/style/title/rp/rt`+所有属性、只留 `img` 的 `src`/`alt`；★ 外链图判据 `/^[a-z][a-z0-9+.-]*:/i` ⇒ 丢弃（**必须有**，否则 `normaliseHref` 会把 `https://a/b.png` 拼成 `OEBPS/Text/https:/a/b.png` 假路径）。 |
| **内嵌封面** | = **源封面** ⇒ 写 `coverUrl`（**不是** `customCoverUrl`）；`displayCover` 优先级 = **persisted > custom > coverUrl** ⇒ 用户自选封面仍压得住、清除后回落内嵌封面。blob key 独立 `localcover-<sha256(bookUrl).slice(0,32)>`（**不复用** `coverBlobKey`，否则重导入盖掉用户刚选的封面）；条件 `!existing?.customCoverUrl`；失败只 `console.warn` 不阻导入。 |
| **`#212` Step3** | **压缩包批量导入（只做 zip）**：zip 读取器抽**唯一实现** `local-book/zip.ts`（原内联在 `epub.ts`）；`archive.ts` 的 `listArchiveBooks`/`importLocalBookArchive`（**递归子目录**、跳 `__MACOSX`/`._*`/`.DS_Store`、**单条失败不中断整包**逐条带原因、`maxBooks` 默认 300 超出**报数**）；服务端 `POST /api/local-books/import-archive` **一次收包内部逐本落库**（与单本共用 `persistLocalBook()`）；不支持 rar/7z 与 ZIP64 ⇒ **明确报错**。★★ **主键算法下沉契约层**（`localBookItemKey`/`encodeItemKey`/`localBookUrlOf` 唯一实现，前端两文件改**委派**，`defaultLocalBookUrl()` 改调 `localBookUrlOf()`）⇒ 包内书与单本导入**同主键**。★ 回归：Step2 的 `abs()` 判据由「首字符 `/`」**收窄为 `/api/` 前缀**（否则站点根相对图被错认成本服务的图 ⇒ 404）。 |

**验证**（全部真跑）：Step1 单测 **30/30**、Step2 起 **36/36**、Step3 起 **43/43**（新增：`PNG_1PX` 真字节 / `epubWithImages()` / 外链图丢弃 / 无图章不出 html / `readEpubAsset` 字节相等 / `coverHref` 可取字节 / 枚举挑书跳垃圾递归 / txt+epub 混装 / 坏条目不中断带原因 / `maxBooks` 报数 / ZIP64 明确报错 / **主键一致性** / 直导同主键）；web 单测 **396/396**（新增 resource bridge 三条对偶）。typecheck core(tsc) / server(tsc) / web(vue-tsc) 全 **0 错**。**临时实例 3499** 端到端：Step2 四项 PASS；Step3 八项 PASS（`IMPORT 200 {ok:2,failed:1,total:3}` · 坏 epub 带原因 · mac 垃圾未混入 · 主键 `loc_book%00{"fileName":…}` · 回执 `bookUrl` 取到正文）+ 对偶（非 zip ⇒ 400 `ARCHIVE_READ_FAILED`；空体 ⇒ 400 `EMPTY_BODY`）。前端 dist 重建（旧 dist `mv` 出仓库再删）；server bundle 18.2MB（patch 3/3）。`pnpm check:docs` 超标 0。
**`#212` 同时改 apps/server + 前端 ⇒ 需重启 3000**。**下一步：Step4 mobi/azw3（移植优先，允许引 npm 包）+ PDF（优先，纯图片渲染走漫画通路）**。


## W. 2026-10-09（第十八批）：`#212` 本地书增强 Step4 —— MOBI/AZW3 完整移植 + PDF 前端渲染 ⇒ `#212` **全步完成**

| 编号 | 结论 |
|-|-|
| **`#212` Step4 MOBI/AZW3** | 新增 `core/local-book/mobi.ts`（~950 行，**零依赖完整移植**，照上游 `lib/mobi/*`）：PDB 容器（78B 头 + recordCount×8 偏移表，**全 BE**）· record0 = PalmDOC 头(16) + MOBI 头 + EXTH · 判据 `version>=8` 或 EXTH `boundary` ⇒ **KF8**，否则 **KF6** · 三种解压 Plain(1)/PalmDOC-LZ77(2)/Huffcdic(17480) · 正文流 = text records 解压拼接 · KF6 靠 `<mbp:pagebreak>` 切节、KF8 靠 skeleton+fragment · 目录从 NCX（INDX/TAGX + CNCX 池）· 正文清洗 `recindex`→`<img src>`。类型位 `text | local`，`variable.mobiKind` 记 KF6/KF8；章 url `<idx>:<href>`，卷名与下章同址时 `nextUrl` 带 `skip:` 前缀。 |
| **`#212` Step4 PDF** | 新增 `core/local-book/pdf.ts`（结构唯一实现：页数 + 每 `PAGE_SIZE=10` 页切章；页数数法 ①`/Type /Pages` 的 `/Count` 取最大 ②统计 `/Type /Page`（`(?![s\w])` 排除 `/Pages`）③都无 ⇒ 明确抛错；见 `/Encrypt` ⇒ 报「不支持加密/带口令」）。**分层取舍**：Node 侧无 PDF 渲染器 ⇒ 服务端只做结构、前端 `pdfjs-dist` 画 canvas（不引 `@napi-rs/canvas`，原生模块双线分发问题）。类型位 `image | local`（**不叠 text**）⇒ 前端走漫画通路；章 `paragraphs` = 页标记地址（`localBookPdfPageUrl()` 唯一实现），**不是真图片地址**。 |
| **服务端** | `persistLocalBook` 增 MOBI 封面抽取（EXTH `coverOffset` 退 `thumbnailOffset` → `records[resourceStart+offset]` → blob，MIME 靠魔数猜、猜不出不谎报；失败只 `console.warn`）；新增 `GET /api/local-books/file`（下发整本 PDF 字节，ETag=大小+时间 ⇒ 命中 304，`private, max-age=86400`）+ `mimeOfLocalFile`/`mimeOfImageMagic`。 |
| **前端 / 桌面端** | 新增 `PdfPages.vue`（`pdfjs-dist` 逐页**串行**画 canvas，`workerSrc` 用 `?url` 指定，`loadSeq` 防换章后画到旧 DOM）；`ReaderOverlay.vue` 加 `isPdfChapter` 分支（**排在 `isComic` 前**——PDF kind 也是 image）；`reader.ts` 透传 `kind`；`ShelfView.vue` accept/文案扩到 6 格式 + zip；桌面端 `BOOK_EXTS`/`BOOK_FILE_RE` 扩到 6 项。 |
| **★ 本轮踩坑** | **MOBI 头字段偏移一律相对 record0 起点**（`identifier@16`…`firstImageIdx@108`…`INDX@244`），**不是 `16+N`**；单测 fixture 与冒烟 fixture 起初**都**写错 ⇒ `readMobiCover` 取回 record0 的 322 字节头而非 JPEG。**单测没发现**（原无封面断言）⇒ 补 `readMobiCover` 单测（含对偶）后暴露；冒烟真字节先于单测发现该问题。 |

**验证**（全部真跑）：**core 单测 55/55**（新增 PDF 5 条 + MOBI 6 条 + `readMobiCover` 1 条）/ desktop **37/37**；typecheck core(tsc)/server(tsc)/web(vue-tsc) 全 **0 错**。**端到端冒烟（临时实例 3211，数据目录副本）**：PDF 25 页 ⇒ 3 章（10/10/5，末章页码 `[20..24]`）、`type=320`、`variable.pdfPageCount=25`；`/file` 首取 200 `application/pdf`+ETag、`if-none-match` **304**、错 ETag **200**（对偶）、字节 `cmp` 一致；MOBI `type=264`、`mobiKind=KF6`、封面 blob `image/jpeg` **160B 与 fixture 逐字节相同**；zip 含 pdf+mobi+txt **3/3 成功**；加密 PDF / 坏 MOBI / `.azw` ⇒ 400 各自带原因（对偶）。server bundle 18.2MB（patch 3/3）；前端 dist 重建（`pdf.worker.min-*.mjs`/`pdf-*.js` chunk 在）。`pnpm check:docs` 超标 0。
**`#212` 同时改 apps/server + 前端 ⇒ 需重启 3000**。**下一步：回主线 `#217`**。

## X. 2026-10-09（第十九批）：`#217` 本地书 `bookUrl` 与 `originName` 一致性校验 ⇒ **✅ 结案**

| 编号 | 结论 |
|-|-|
| **`#217`** | `originName` 会被**任何前端写库**冲成空串（前端契约里没这个字段）。旧代码有**两处**在兜底前就用了它：① `asset` 端点先 `extOf(book.originName ?? '')` 判 epub ⇒ **真 epub 回 400 `NOT_EPUB`**；② `content` 端点把原样 `book` 传给 `readLocalBookContent`，后者凭 `originName` 判格式 ⇒ `ext === ''` 落进「先 txt 后 epub」试探 ⇒ **正文返回 zip 二进制**（`PK\x03\x04…mimetype application/epub+zip`），且 `paragraphs.length > 0` 把那条报错也绕过了。 |

**修法**（三处）：① `@yuedu/core` 新增 **`normalizeLocalBookOriginName(book)`**（写时归一唯一实现：空 ⇒ 由 `bookUrl` 反推；非空不动；非本地书不碰；返回新对象），服务端**所有写书路径**（`PUT /api/user/books` / `batch` / cover 三端点 / `saveBook`）都过它；② `asset` 端点把「是不是 epub」判据挪到兜底**之后**（`fileName` 只算一次，三端点共用）；③ `content` 端点传 `{ ...book, originName: fileName }`，并**删掉** `readLocalBookContent` 里那条试探分支 ⇒ 未知后缀**明确抛错**。

**验证**（全部真跑）：**core 单测 620/620**（新增 `#217` 归一 3 条 + 空 `originName` 时 epub 不许拿乱码 1 条）；**server 101/102**（唯一 fail = `login-window.test.ts`，**HEAD 隔离复现**，无关）；typecheck core/server 双 **0 错**。**端到端（临时实例 3217 + raw SQL 直改 `originName=''` ⇒ 任何写入端点都没参与）**：epub `content` **zip 乱码 → 200 正常正文**；epub `asset` **400 → 返回 `OEBPS/ch1.xhtml`**；txt `asset` 对偶仍 400；网络书三端点 404/400/410；`batch` 写本地书 ⇒ `originName` 落库 `probe217.txt`（修复前 `""`）；网络书 `batch` ⇒ 空保持空 / 显式源名保留（对偶）。server bundle 18.2MB（patch 3/3），grep 验新符号 8 处、旧试探分支 0 处。

**纪律**：`#312` 又一例（有兜底的函数不能反推判据 —— `asTxt()` 对 zip 字节不抛错，「试探成功」其实是把二进制当文本切）；`#247` 又一例（同一判据写两处必然漂移）。**`#217` 改 apps/server ⇒ 需重启 3000**。**回主线：`#212` ✅ → 下一步 `#228` → `#151`。**

## Y. 2026-10-10（第二十批）：`#228` 本地书「重开后取正文 500」⇒ **补锁 + 判据收敛**（代码 10-03 已修）

| 编号 | 结论 |
|-|-|
| **`#228`** | **代码 `bb79d78`（2026-10-03）已修**，backlog 却一直挂「⬜ 待办」⇒ **登记债**。根因与 `#217` 同源：前端契约无 `originName` ⇒ 关浮层时那次 `PUT` 把它冲成 `''` ⇒ `localBookPath('')` **在 try 之外**抛「文件名越界」⇒ Fastify 兜成**裸 500**（无 JSON 信封 ⇒ 前端只剩 `Internal Server Error`）。**当初疑「`it0`/`bookUrl` 在重开路径算错」是误判**；「读缓存能绕过」正是因为缓存不走 content 端点。 |

**本轮做的**：① 抽 `apps/server/src/local-book-file.ts` —— `resolveLocalBookFile`
（**契约：任何输入都不抛**，失败一律 `ok:false` + **410 + 原因**）· `localBookFileName`（供 `asset`
先判格式）· `safeLocalBookName`/`localBookPath`；**content/asset/file 三端点不再各写一遍**
（此前是复制粘贴，`asset` 注释还自称「复用同一套逻辑」）。② 补 **`local-book-file.test.ts` 12 条**
（含「任一组脏输入都不抛」穷举 7×12 + **A/B**：去掉反推 ⇒ **5 条 fail**）。③ **连带**修
`patch-bundle.mjs` 的 `fs\d?`/`require\d?`（只认个位编号，新增一个 `import fs` 模块就涨到 `fs10`
⇒ 构建「命中 2/3」失败）⇒ 改 `\d*`（对整类生效）。

**验证**：新锁 **12/12**；server 全量 **114/114**；typecheck **0 错**；bundle **3/3**（新符号 grep 4/3 处）。
**端到端（临时实例 3229，真 bundle + raw SQL 直改 `originName`）9/9**：`originName=''` ⇒ content **200**
（修复前裸 500）；`'../evil.txt'` ⇒ **410 `LOCAL_FILE_NAME_INVALID`**；`'被删掉了.txt'` ⇒ **410
`FILE_MISSING`**；asset(txt) 对偶仍 400；恢复后 200。

**纪律**：**修了代码要同步状态**（否则后人白花一轮取证）；**「锁」有时要锁契约而非返回值**
（本例 bug 形态是「try 之外的 throw」，只测返回值测不到）；构建脚本正则别写死编号位数。
**`#228` 改 apps/server ⇒ 需重启 3000**。**回主线：`#212` ✅ → `#217` ✅ → `#228` ✅ → 下一步 `#151`。**

## Z. 2026-10-10（第二十一批）：`#151` 站点挑战 · gatekeeper PoW 半 ⇒ **引擎全自动解证**（得间 TencentCaptcha 半未做）

| 编号 | 结论 |
|-|-|
| **`#151`** | 得间「分类名获取失败」= `wechat.idejian.com` **腾讯云 WAF**（403 硬拦页 / 200+TencentCaptcha 两种拦法漂移）；包子漫画 = **gatekeeper SHA-256 PoW**（403 + `{challenge_url, error:"challenge_required"}` ⇒ 验证页内联 cfg ⇒ PoW 16 位前导零 ⇒ POST verify 须带 same-origin `Origin`+`Referer`（缺则 `binding_mismatch`，「允许 Cookie」提示是误导）⇒ 放行 cookie ⇒ 重试 200）。**Node 探针 ~1s 全自动打通**（PoW 5.5千~8.8万次）。 |

**本轮交付**：① `packages/core/src/net/gatekeeper.ts` 纯函数三件（`parseGatekeeperGuide` **从严判据**：恰 403+JSON+小 body 防误触发；`parseGatekeeperCfg` bits 上限 24 拒解超大难度；`solveGatekeeperPow` 上限 2^24）；② `createHttpClient.request` 接线 `maybeSolveGatekeeper`：解证子请求 `fetchOnce` 直连绕闸门（防自己等自己）、**cookie 桥**（局部 jar ⊕ 全程 Set-Cookie ⇒ 合并重试 ⇒ 回传上层 `harvestCookies`）、任何失败 `warnOnce` 留痕 + 原 403 原样透传。③ `gatekeeper.test.ts` **7 条**（真取证样本 fixture）。**验证**：单测 7/7；接线冒烟 首次 403→PoW(1.6万次)→200「包子漫画」、再次 200、对偶 WAF 硬拦原样透传不吞；core typecheck 0 错；bundle 3/3 新符号在产物。全量复跑 577 ok + 1 条 startBrowser 计时抖动（隔离复跑 4/4 过，假失败）。

**剩余半**：得间 TencentCaptcha（appid 2017163193）`ticket/randstr` 由腾讯天御签发**不可脚本伪造** ⇒ 须桌面端弹真 Chromium 小窗滑一次（探测判据同时认两种拦法）。**改 core ⇒ 重启 3000**。取证全文 topics/anti-challenge-151.md。**回主线：`#151` ◐，剩余半与 `#315`/`#316`/`#331`/`#332`/`#354` 同列待办。**

## AA. 2026-10-10（第二十二批）：`#315` 登录执行流程共享件下沉 core

| 编号 | 结论 |
|-|-|
| **`#315`** | `#314` 只下沉了「判据与信息族」，`login()` **主体**仍是 legado/rss 各一份 ⇒ 本轮把骨架里**真正同一**的判据抽到 `packages/core/src/login-flow.ts`：`loginPlanEarlyResult`（none/url/config-url 早退，名词参数化「源/订阅源」）· `loginFormGate`（先要表单，必带 fields 防 `#347` 空对话框）· `buildLoginScript`（按钮=loginJs+action / 确定=login.apply，缺函数按上游原句报错）· `needBrowserFromError` / `notAFunctionFromError`（正则此前**抄了三处**）。 |

**有意不下沉**：v1 结尾的「ok 判据」两引擎语义确有差异（legado 比对 loadLoginHeader 快照 + `__browserUrl` 通路；rss 比 `__loginHeader` 变量与 cookie 串），强行统一 = 造第二份真相源（`#247`）；LoginUiV2 流程只有 legado 有（rss 语料 0 例）。

**验证**：`login-flow.test.ts` **9 条**（含七猫案例：错误本身不指向 WebView ⇒ 不误报；对偶 classifyLoginUrl ⇒ 早退同判据）；三包 typecheck **0 错**；legado 登录四套件 16+11+4+6 全过、rss login 7/7；bundle 重建 3/3、新符号 grep 4/4/5/4 处在产物。**改 core ⇒ 需重启 3000**。**回主线：候选 `#316`/`#331`/`#332`/`#354`/`#379`。**

## AB. 2026-10-10（第二十三批）：`#331` putConcurrent + `#379` bzmanga 取证 + `#380` worker 规则桥预置内容

| 编号 | 结论 |
|-|-|
| **`#331`** | 上游 `source.putConcurrent(value)` = `updateConcurrentRate(getKey(), value)`（BaseSource.kt:401 → ConcurrentRateLimiter.kt:16-44，**运行期改限频**；backlog 旧注「callBackJs 书架刷新事件」系**误记**）。core `net/concurrent-rate.ts` 新增 `updateConcurrentRate`：`a/b` / 纯数字 n>0 两形态；解析失败 ⇒ **记录原样保留**（上游 catch）；成功 ⇒ 新规格但 **time/frequency 原样继承**（防窗口内瞬间超发）。与 `setConcurrentRate`（测试/诊断用，重置窗口）语义不同。接线三处：legado `engine.ts` 源桩 · rss `env.ts` 源桩 · worker-pool `putConcurrent` 从 no-op 改 `sourceCall` RPC。注：hub 闸只在源配了 `concurrentRate` 时包 ⇒ putConcurrent 对未配源无闸可改（对齐上游「getConcurrentRate 空则不限」）。 |
| **`#379`** | bzmanga 全家取证结案：① 正文 403 = **gatekeeper 同款**，`#151` 交付已自动解（探针 PoW 7454 次通过 ⇒ 200；真引擎 content 200），用户侧需重启后重测；② **正文图片加载失败 = 源站 CDN 全线失效**：`s1.bzcdn.net` 302 → 边缘 `s1-mha1-nlams.bzcdn.net`（117.55.203.31）**TCP 443 ECONNREFUSED**（curl/node/阿里 DNS 三方一致），规则替换域 `s1.bzmh.net` **ENOTFOUND**（域名已死）⇒ 浏览器同样失败，引擎/规则无修，等源站；③ 腾讯漫画（ac.qq.com）「偶发 window is not defined」= 站点风控插页（插页脚本才引用 window），真章节页规则可跑，重试自愈，非引擎缺陷；可给源配 `concurrentRate` 降触发（待拍板）。 |
| **`#380`** | **worker 规则桥缺「预置内容」**（整类缺陷）：上游 `bindings["java"]=this`（AnalyzeRule.kt:895）⇒ `@js:` 规则里 `java.getElements(rule)`（不带 mContent）读**实例当前 content**；本仓 worker 侧 `ruleState.content` 只有脚本显式 `java.setContent` 才有值 ⇒ 不调 setContent 的脚本（书院发现页「包子漫画（优）」bzmgcn/baozimhcn 同一份规则）在**空内容**上求值 ⇒ 恒空 ⇒ 正文 0 段（HTTP 200、title 正常；对照纯 CSS 的 bzmanga 源正常）。修（单实现）：`AnalyzeRule.bindings()` 把字符串型 content 挂 `RULE_CONTENT_KEY='__yueduRuleContent'` 随绑定下发，worker `handle()` 弹出预置进 `ruleState.content`（同时防泄漏成脚本可见全局）。 |

**验证**：新增锁 4 条（updateConcurrentRate 三形态/失败保留/继承 + worker 预置端到端走真 worker 池断言 `st.evals>0`）；三包 typecheck **0 错**；core 全量 **640/640** · legado **219/219** · rss **84/84**；bundle 重建 3/3（`__yueduRuleContent` ×4 · `updateConcurrentRate` ×7 在产物）；真引擎复验：bzmgcn/baozimhcn content **0→17 段**（图片 URL 正确抽出）、bzmanga 对照正常。**改 core ⇒ 需重启 3000**。**回主线：候选 `#316`/`#332`/`#354`。**

## AC. 2026-10-10（第二十四批）：`#381` rss jsLib prime + `#382` URL 中缀 `@js:` 全文扫描

| 编号 | 结论 |
|-|-|
| **`#381`** | **rss jsLib 预下载（prime）**：rss 求值面 `resolveJsLib` 的同步下载器是 **curl 子进程** —— 本机 EBUSY 恒败 ⇒ qyyuapi 五源 jsLib（映射表 JSON：`{"源名":"…/dy/js/源名/jsLib.js","通用":"…/js/common.js"}`）永远拿不到 ⇒ `Get`/`Reload`/`Map` 未定义 ⇒ 分类退化 RULE_PARSE。上游 Legado 的 SharedJsScope 是异步协程下载，本仓同步求值面拿不到 ⇒ 修法：`primeJsLib(ctx, rule)` 在 **`prepare()`（home/category/search/detail/content/login 六个 public 入口的公共第一步）** 用 `ctx.http.request`（统一异步栈）预下载全部 jsLib URL 进 `jsLibCache`（与 resolveJsLib 同一份进程内缓存；中文路径 `encodeURI`；HTTP 非 2xx / 异常 `warnOnce` 留痕不进缓存），求值面只读缓存、curl 仅同步兜底。回归锁 3 条（映射表双 URL 预下载命中 / 中文路径 encodeURI / 404 不进缓存）。 |
| **`#382`** | **URL 中缀 `@js:` 不求值**（整类缺陷）：上游 `AnalyzeUrl.analyzeJs`（AnalyzeUrl.kt:172-193）用 `JS_PATTERN = /<js>([\w\W]*?)<\/js>|@js:([\w\W]*)/i` 配 `Matcher.find()` **全文扫描** —— `@js:` 在 URL **任意位置**都触发，JS 结果**整体替换** ruleUrl（前缀除非写 `@result` 否则丢弃；qyyuapi 聚合源 `sourceUrl`/分类 URL 的真实形态就是 `Movieffm@js:`{{Get('url')}}/cats/…``）。本仓 `jsPrefixOf` 只认 `startsWith` ⇒ 整条 `名称@js:`…`` 被当 URL 请求 ⇒ `URL 非法`。修（单实现）：core `net/url-prep.ts` 新增 `applyUrlRuleJs(raw, evalJs)` —— 逐条对齐上游 analyzeJs（前缀 `@result` 回填 · JS 结果整体替换 · `@js:` 贪婪吃满 · `<js>` 多段连排结果跨段 · 尾部残余 `@result` 拼接 · JS 返 null 按空串），`{{}}` 内插仍在其后（上游 `replaceKeyPageJs` 顺序）；rss `buildFeedRequest` 接线、`jsPrefixOf` 删除。**legado 引擎侧 `startsWith('@js:')` 同款形态留后续接线**（backlog §3 注记）。 |

**取证链（`#354` 推进）**：prime 落地后真引擎链路逐层推进——`Get is not defined` →（prime 生效）→ `Unexpected end of JSON input`（= `Get('url')` 里 `JSON.parse(source.getVariable())`，未设源变量，上游同样）→（设 sourceVariable）→ `URL 非法`（= `#382` 缺陷暴露）→（#382 修复）→ 跑进混淆 sortUrl.js 内部报 `Cannot read properties of undefined (reading 'getLoginInfoMap')`。探针证明：worker `sourceCall` 通路（`__yueduSourceFields` 重建含 `getLoginInfoMap` RPC）与 L1 嵌套 eval 通路**均正常** ⇒ 报错来自混淆脚本内部的**登录态依赖**（sortUrl.js 引用 loginUrl.js 在上游共享作用域定义的 `cache_api`；五源本就需先登录选线路）——与既有定性一致。另：本机到 qyyuapi.com 网络极不稳（python 直连也握手超时；jsLib 预下载常超时），同一请求重试即可让 per-source jsLib 进缓存。

**验证**：新增锁 8 条（core `applyUrlRuleJs` 3 + rss `buildFeedRequest` 中缀形态 2 + rss prime 3）；三包 typecheck **0 错**；core 全量 **643/643** · rss **89/89**；bundle 重建 3/3（`primeJsLib` ×2 · `applyUrlRuleJs` ×4 在产物）；真引擎（临时实例 3234 + 真数据）验证如上取证链。⚠️ 踩坑重演：`url-prep.test.ts` 原文件 CRLF，heredoc 追加 LF ⇒ 整文件被翻转（numstat 165/139 暴露）⇒ 按原行尾转回（27/1）。**改 core ⇒ 需重启 3000**。**回主线：`#354`（引擎面已修，剩登录链路）。**

## AD. 2026-10-10（第二十五批）：`#384` gatekeeper 跨主机 302 两连坑

| 编号 | 结论 |
|-|-|
| **`#384`** | 用户报障「包子漫画（优）正文 403 重启后依旧」⇒ 取证归因为 gatekeeper **跨主机 302 场景两连坑**：主站 `cn.bzmgcn.com` 对章节页是**纯 nginx 302 → 镜像 `cn.cnbzmg.com`**（curl 直探实证），403 指引 JSON 来自镜像。坑① 解证 origin 按原始 URL 解析 challenge_url/verifyUrl ⇒ 在错误主机上解证 ⇒ binding 失败（且 warnOnce 按 host 去重，第二次起静默）。修：origin 取 `resp.url`（契约已有的「最终 URL，跟随重定向后」）。坑② **fetch 跟随跨主机重定向会剥掉 Cookie 头**（fetch 规范剔除敏感头，undici 同）⇒ 解证在镜像上通过、clearance（值尾部 base64 即镜像 origin，绑定镜像）也拿到了，但按**原 URL** 重试 = 302 一跳后 cookie 全丢 ⇒ 镜像又回 `challenge_required` 403 ⇒ 「挑战未通过：重试原请求仍 403」。修：**重试直接打 `resp.url || url`** —— 无重定向跳变（clearance 对镜像签发，直打必通）；非重定向场景 `resp.url === url` 行为不变。 |

**验证**：`gatekeeper.test.ts` 新增**双本地 server 回归锁**（A 端口 302 → B 端口挑战全流程，不同端口 = 不同 origin 与真实跨主机剥 Cookie 行为一致）：断言最终 200 / 最终 URL 在 B / 重试带 clearance / 初次 403 无 cookie —— 8/8；三包 typecheck 0 错（core）；bundle 重建 3/3（`resp.url || url` 在产物）。真引擎（临时实例 3236 + 用户 data 副本）四路复测：主站 302 链 ✅ 图片段落 · 镜像直打 ✅ · 「错撩」新目录链（`user/page_direct`）✅ 50 段；`cn.dzmanga.com` 该书章节 404 = **站点侧 slug 静默变更**（现行书 slug `cuoliao-qiaoyaoyuanzhulululujiang`，目录 112 章全通）⇒ 登记观察项 `#385`（用户删书重搜即可）。**改 core ⇒ 需重启 3000**。**回主线：`#354`（剩登录链路）。**
## AE. 2026-10-10（第二十六批）：`#386` 引擎接入系统代理 ⇒ **✅ 结案**

**归因**（见第二十四/二十五批取证链）：包子漫画封面域 `static-tw.baozimhcn.com` → Cloudflare 104.26.x 段**本机直连阻断**；浏览器可开 = 走本地代理软件（系统代理），引擎/undici **默认不吃系统代理** ⇒ `/api/proxy` 20s 超时 ⇒ 前端回落文字封面。

**实现**（三层）：
- core `net/system-proxy.ts`：`applySystemProxy(enabled, url)`——url 非空 ⇒ `undici.ProxyAgent(url)`；空 ⇒ `EnvHttpProxyAgent()`（吃 `http_proxy/https_proxy`）；false ⇒ 还原首次捕获的原始 dispatcher。npm undici `setGlobalDispatcher` 经 `Symbol.for('undici.globalDispatcher.1')` 共享注册表作用于 Node 内建 fetch（实测实锤）。`validateProxyUrl` 语法预检（只认 http/https，SOCKS 需本地转换）。
- server：`GET/PUT /api/network-proxy`（持久化 `data/network-proxy.json`，坏文件回关闭态）+ `GET /api/network-proxy/active`（诊断）+ 启动恢复留痕（console.log）。
- web：设置页「服务与网络」开关 + 代理地址输入 + 结果回显（`api.ts` 薄封装）。

**测试/冒烟**：core 4/4（含 CONNECT 隧道 e2e——undici `proxyTunnel` 默认 true，连 http 目标也走 CONNECT，测试桩须处理 `server.on('connect')`）；临时实例 3237：PUT 死端口 `http://127.0.0.1:9` ⇒ `/api/proxy` **0.004s 400**（ECONNREFUSED 快速失败 = dispatcher 生效铁证）、socks5 ⇒ 400 `BAD_PROXY_URL`、重启 ⇒ 「系统代理已恢复：http://127.0.0.1:9」留痕、恢复关闭 ⇒ 直连可用。

**坑**：SettingsView import 合并双逗号 ⇒ vue-tsc TS1003（修）。AIA 按请求自带 dispatcher（`#372`）与全局机制正交，代理不覆盖 AIA。
## AF. 2026-10-10（第二十七批）：`#383` legado URL 中缀 `@js:` + `#332` 默认 dispatcher 加固 + 结案 3 件

**`#383`（legado URL 构造接 core `applyUrlRuleJs`）**：判据从 `raw.startsWith('@js:')` 换成
「含 `@js:`/`<js>` 段」⇒ 走 core `applyUrlRuleJs`（全文扫描，`#382` 唯一实现）。修掉 qyyuapi 五源
`Movieffm@js:`…`` 中缀形态被当普通 URL（前批 rss 侧已修，legado 是同缺陷类漏网分支）。
回归锁 `url-midfix-js.test.ts` **3/3**（中缀触发+前缀丢弃 · `<js>` 前缀不回归 · 尾巴切序）。
legado 全量 **233/233**。

**`#332`（用户侧修复）**：core 新增 `net-agent.ts`——默认 dispatcher = `Agent({autoSelectFamily:false})`，
**模块加载即安装**（`net/index.ts` 顶层 `installHardenedDispatcher()`）⇒ 双栈 DNS + IPv6 黑洞时
四地址不再整体等 10s，改为逐地址快速回落 IPv4。**用户侧无需再设 `NODE_OPTIONS`**。
`YUEDU_NET_AUTOSELECT_FAMILY=1` 保留 Node 默认（对照）。与 `#386` 系统代理共用「接管→记录原值→还原」协议
（`applySystemProxy` 关闭时还原到加固 dispatcher，不退回裸默认）。回归锁 `net-agent.test.ts` **2/2**
（agent 选项 + 子进程对照开关）。core 全量 **650/650**。bundle 重建 3/3（新符号 31 处在产物）。

**真引擎冒烟**（临时实例 3242，**不带任何 env**）：启动留痕「已安装加固 dispatcher」；包子源 category
返回真实 items（cover = `static-tw.bzmgcn.com`）；代理开/关 PUT 正常、关闭还原留痕。A/B 实测本机
Cloudflare 站加固/裸默认均 200（当前网络已通 ⇒ 本次属纯防御性加固，不改变正常行为）。

**结案 3 件（用户 10-10 拍板）**：`#151`（得间腾讯 WAF **无放行通路**）· `#316`（无 WebDAV 应用，后续有需要再解决）· `#385`（包子 slug 变更，删书重搜）。

**待拍板**：`#354` 剩登录链路。

---

## AG. 2026-10-10（第二十八批）：`#354` 「登录页选线路 → 返回刷新分类」全链路打通

**定性**：`#354` 的引擎面（`#381` primeJsLib / `#382` 中缀 `@js:` / `#383` URL 构造）此前已修；
本轮把「源需要登录态（选线路）」的**最后一环**补完。用户澄清形态为「App 端**无需打开浏览器**，
只在登录页选线路，返回刷新分类即可」⇒ 属**表单/源变量型**，非弹 Chromium 型。

**真实现场（禁漫天堂 `https___jmcomicui.net`，`bookSourceType:2` 漫画）**：`loginUi` = v1 静态行，
其中 button 行的 `action`（`setIntlUrl()` / `setSeaUrl()` / `toggleShunt()` / `url()`）调用 `loginUrl`
脚本里定义的函数；这些函数**只改源变量**（`source.setVariable` 写 base url + shunt），既不写 Cookie
也不写登录头。`exploreUrl` 脚本随后 `eval(String(source.loginUrl))` 重建函数、再
`JSON.parse(source.getVariable())` 取 `$$$.url` 当分类的 base URL。

**两处缺陷**：
1. **后端 `hub.login` 不回写源变量内存映射** —— 原实现 `return engine.login(rule, req, this.makeContext(id))`，
   与 `run()` 的 `syncSourceState()` 不同步。修：抽 `syncSourceStateFrom(ctx, sourceId)` **唯一实现**，
   两条通路共用（铁律：同一判据别写两处）。
2. **前端 `@changed` 只刷登录标记、不重算分类** —— `DiscoverView` 的 `@changed="refreshLoginPlan"`
   仅重拉 `/login`。用户按提示「返回刷新分类」时看到的仍是旧线路的分类（界面不报错 ⇒ 静默失效）。
   修：新增 `onLoginChanged()` = 刷标记 + `disc.reloadCategories(kind)`（保留交互输入态重跑 exploreUrl）。
   另修 `SourceLoginDialog` 成功分支：只改源变量的按钮动作不再显示成「✅ 登录成功」，改用源作者 toast 原话。

**回归锁**：`engine-legado/login.test.ts` ⑭（按钮动作落盘 storage + 跨请求读回 + toast 回传，17/17）·
`facade/hub.test.ts` `#354` 条（login 后内存映射必须与引擎写入一致，29/29）·
`web/tests/discover-login-refresh.test.ts`（前端接线 + 文案，2/2）。三条**均已验「修前必红」**。
legado **222/222** · facade **75/75** · web **398/398** · core typecheck 0 · vue-tsc 0。

**真机端到端**（临时实例 3244，新 bundle 含 `syncSourceStateFrom`）：`GET /login` ⇒ `kind=ui` /
`needBrowser=false`；`POST {action:'setSeaUrl()'}` ⇒ `ok:true` + toast「已切换 (2/2): jmcomic-zzz.org…」；
**刷新分类**（home）第 3 项 = `[ https://jmcomic-zzz.org (主线路) 分流1 ]` **反映新线路**；
category 得 **80 条真实内容**。再切国际线路 ⇒ 分类变 `[ https://18comic.ink … ]`、首个分类 URL
同步变成 `18comic.ink/albums?…` ⇒ **两次切换均跟着变，非巧合**。

### AG·补（同批跟进）：登录界面按 `loginUi` 重排 + 浏览器区分复核

**① 浏览器区分（用户问「有些是需要弹浏览器的，是否做好了区分？」）** —— 三层齐备，无缺口：
- **静态分类** `core/login-model.ts` `classifyLoginUrl(raw, loginUiRaw)` ⇒ `LoginKind = none|url|config-url|js|ui`；
  `needBrowser` 仅由 `BROWSER_API` 正则静态标注（**只作提示位**，`ui` 源里常在无关函数命中，如七猫）。
- **形态早退** `core/login-flow.ts` `loginPlanEarlyResult()`：`url`/`config-url` ⇒ 直接
  `{ok:false, action:'browser', url}`（**引擎根本不跑脚本**）；`none` ⇒ `action:'none'`。
- **运行时兜底**：`needBrowserFromError(msg)`（只看错误本身）+ `engine.ts` 读 `ctx.variables.get('__browserUrl')`
  （脚本真调过 `startBrowser(await)`/`webView` 时写入）⇒ 回 `action:'browser'`。
- **实测 485 源**：`none 390` / `url 53` / `config-url 1` / `js 5` / `ui 36`；静态 `needBrowser` 标记 20；`uiV2` 0 个。
- ★ **顺手补的真缺口**：前端收到 `action:'browser'` 时原先**只弹提示不开窗**（用户还得另找「打开登录窗口」按钮），
  上游 Legado 是 `showBrowser(url)` 直接弹 ⇒ 改为**自动开窗**；并把 `kind=url/config-url` 的自动开窗判据
  **收进组件内部**（`props.autoWindow ?? true`），修掉「`DiscoverView` 传 `autoWindow`、`SourceManagerView` 没传
  ⇒ 同一源两个入口行为不一致」。

**② 排版（用户问「按钮/输入框各组件没有按 loginUi 排列」）** —— 根因 = 前端**完全丢弃**
`RowUi.style.layout_flexBasisPercent`（上游 `FlexChildStyle.kt`，小数比例，`1`=整行 / `0.25`=一行 4 个），
且把 button **抽进独立 `.lg-actions` 等宽平铺** —— 与上游 `SourceLoginDialog.kt` 的
**单一 `binding.flexbox.addView(...)` 容器**（所有类型加进同一个 FlexboxLayout）结构相悖。
- **修**：新建 `apps/web/src/utils/login-layout.ts`（判据**唯一实现**）：
  `loginRowStyle(f)` = ratio ⇒ `flex-basis:${pct*100}%` + **`max-width:${pct*100}%` 封顶**（grow 并存时必需，
  否则被拉满）；`isLoginRowFull(f)` = 表单控件/说明行恒整行，或 `flexBasisPercent >= 1`。
  `SourceLoginDialog.vue` 模板重写为**单一 `.lg-flex` 容器按 `fields` 原序渲染**（含 button），删 `.lg-actions`；
  补 `LoginField.style` 类型位。
- **锁**：`web/tests/login-layout.test.ts` **6/6**（含 0.25⇒25%+maxWidth、1⇒100% 无 maxWidth、-1/无 style⇒`{}`、
  表单恒整行、button 三态、**禁漫天堂真源 20 行分组断言**）；`discover-login-refresh.test.ts` 扩至 **4/4**
  （结构锁：单一 `.lg-flex` + `doesNotMatch(/v-for="f in fields\.filter\(/)` + 无 `.lg-actions`；browser 分支
  `openWindow(` + `props.autoWindow ?? true` + `pageOnly`）。
- **真机实测**（`tmp/probe-354-layout.mjs` CDP，容器宽 522，禁漫天堂 loginUi 20 行）：
  账号/密码 = **100%** ✅ · 点击切换分流/点击切换排序/每周必看索引 = **100%** ✅ ·
  切换分流线路(1-4)/切换国际线路/切换东南亚线路 = **30% ×3 一行 3 个** ✅ · 获取/切换国内直连 = 30%（次行首位，顺序未乱）✅ ·
  时间/阅读/最爱/收藏/评分/评论/图片 = **25%（3+3+1 行）** ✅ · 重置/随机/+1/-1 = **20% ×4 一行 4 个** ✅ ——
  与源作者 basis 逐行吻合。截图 `tmp/r354ui/02-login-dialog-full.png`。
- **验证**：web 全量 **406/406** · vue-tsc 0 · `pnpm check:docs` 超标 0。
- ★ 本轮**只改前端** ⇒ `pnpm --filter @yuedu/web build` 重建 dist（无需重启 3000，浏览器刷新即可）。

## AH. 2026-10-10（第三十批）：`#387` RSS 登录按钮不弹浏览器 + `@js:` 段 `{{}}` 拼值

**用户报障（RSS 源 `˃̶͈ ꇴ ˂̶͈`）**：「登录页按钮行为不对，比如「密匙」按钮应打开页面、获取密匙、返回填到输入框；目前点 4 个按钮都只弹一个登录成功提示」+ `Invalid or unexpected token`。

### ① 引擎 · RSS 登录缺「要浏览器」通道（`#387a`）

- 真因：`makeRssEnv` 只接了 `onToast`、**没接 `onBrowserOpen`**；`RssEngine.login()` 也**从不读 `__browserUrl`**。
  对照 `engine-legado`：两处都齐（`onBrowserOpen` + 步骤 ④ 回 `action:'browser'`）。
  ⇒ `my()` 的 `java.startBrowser(url,'密钥')` 既不开窗也不报错，5 个按钮一律落进 `ok = !!loginAction` 那条路。
- 修：`env.ts` 接 `onBrowserOpen`（单值槽 `__browserUrl` + 列表槽 `__browserUrls`，与 legado 同语义）；
  `login()` 在 `persistSourceLogin` 之后、算 `ok` 之前判 `__browserUrl` ⇒ 回 `{ok:false, action:'browser', url, needBrowser:true}`
  （顺序必须「先判浏览器再算 ok」，否则被 `ok:true` 盖掉）。
- 真机（3256）：`POST {action:'my()'}` ⇒ `action:"browser"`, `url:"http://gedem.uaa.cn.mt/miyao.html"`, `needBrowser:true` ✅
  （前端据 `action:browser` 自动弹登录窗）。

### ② 引擎 · `java.get/post` 误跟随重定向（`#387c`）

- 上游：`JsExtensions.kt:591/618/645` —— `java.get` / `java.head` / `java.post` 全部 `followRedirects(false)`，
  注释原话「js实现重定向拦截」；而 `java.ajax` 走 `AnalyzeUrl`（`HttpHelper.kt:68 .followRedirects(true)`）**必须跟随**。
- 我们此前两条都跟随 ⇒ ① `TD()` 期望 301（该站裸域就是 301），拿到 200 走失败分支，
  **并把 `{"密钥：":"密钥🔐已清"}` 写进 loginInfo（抹掉用户密钥）**；
  ② 📂m.miduxs / 📂97k.cc 的「JS 拦截 3xx」写法（3 源 / 12 处 `statusCode()`）恒不成立。
- 修（两条通道都改）：`SyncHttpRequest.noRedirect`（L1 `syncHttp` → worker 内 `fetch redirect:'manual'`；curl 传输去掉 `-L`）；
  worker 侧 `httpRpc(..., noRedirect)` → 宿主 `http` 分支 → 引擎 `http` 选项 → `HttpRequestOptions.redirect` → `fetchOnceInner`。
  ⚠️ Node/undici 的 `redirect:'manual'` **保留真实 3xx + Location**（实测 301 + location；不是浏览器的 opaque redirect/status 0）⇒ 可直接用。
- 锁：`java-redirect-nofollow.test.ts` **3/3**（子进程起 301/302 站点；`java.get`⇒301+Location、`java.post`⇒302、
  `java.ajax`⇒200+FINAL 对偶；第三条锁 worker→宿主分支必须收到 `redirect=manual`）。
  ⚠️ 站点**必须起在另一个进程**：同步传输会阻塞本进程事件循环，同进程 HTTP 服务必自锁（实测同进程版恒 status=0）。
- 真机（3256）：`java.get` 现在看到 **301** ⇒ `TD()` 返回 `turn`（原文报错随之从「语法错」变成运行期 `turn is not defined`）✅

### ③ 源侧 · `{{}}` 写在**语句位**（`#387b`；引擎侧只做了「非原始值不拼」的窄加固）

- 机制：`{{expr}}` 是把求值结果**裸拼进规则文本**。放在**字符串字面量**里成立（`"...?id={{$.comic_id}}"`，
  语料 **183 处 / 109 源**都这么用）；放在**语句位**则不成立 —— `{{TD()}}` 拼出裸 token、`{{eval(...)}}` 拼出**函数源码**。
- 实测（`node --check` 逐字复现）：`let uri=getUrl();💔访问出错💔;;` ⇒ 报错尖号正落在 **`💔`**（`Invalid or unexpected token`）。
- 同一条规则改造成**裸语句**（`TD();setzt();` / `eval(String(source.loginUrl));`）后：语法错消失；
  再叠加 ② 后脚本正常跑到作者的**密钥闸门**。同一作者的 📂alicesw 在 `@js:` 段里正是裸写 `eval(String(source.loginUrl));`
  —— 印证这是**源作者的一次写法疏漏**（不是引擎缺陷）。
- 引擎侧窄加固（**保留**，严格改进）：JS 源码位（`@js:` / `<js>` 段）的 `{{}}` 求值为**非原始值**（函数/对象）时**不拼**
  （对齐 Legado `makeUpRule` 的 `null -> Unit`；函数源码 / `[object Object]` 在 JS 源码位**必然**非法）。
  ⚠️ 关键落点是**第一次**拼值（`const resolved = …`）——`getElementsInner` **没有** pre-pass，
  只改后面 `prepared` 那次是空转（实测踩过：改完仍报同一个语法错）。
- 锁：`js-brace-nonprimitive.test.ts` **4/4**（含 `getElements` 真实报障路径 + 原始值照常拼入的对偶）。

### 全量

- core **657/657** · engine-legado **223/223** · engine-rss **90/90** · facade **75/75** · 四包 typecheck 0。
- bundle 重建（3/3 补丁）⇒ **需重启 3000**。
- 顺带清理：`packages/core/src/__tests__/net-agent.test.ts` 里一个未使用的 `os` import（既有类型错，挡 `pnpm -r typecheck`）。

## AI. 2026-10-11（第三十一批）：`#388` 登录 ✓ 成功关窗 · `#389` 正文链接⇒换集 · `#390` `java.head` + 桩去重

### ① `#388` 登录对话框「✓ 保存并登录」成功后不关窗

**上游口径（唯一判据，`F:\legado\...\ui\login\SourceLoginDialog.kt:832-862` 的 `login(source)`）**：

```
loginData = getLoginData(rowUis)            // 收集表单值（空串也存）+ 与已存 loginInfo 合并
if (loginData.isEmpty()) { source.removeLoginInfo(); dismiss() }        // 空表 ⇒ 清登录信息 + 关
else if (source.putLoginInfo(json)) {
    runScriptWithContext { source.evalJS("$loginJS\nif (typeof login=='function'){ login.apply(this); } …") }
    toastOnUi(R.string.success); dismiss()                              // ★ 成功 ⇒ toast「成功」+ 关窗
} catch (e) { toastOnUi("登录出错…") }                                   // ★ 失败 ⇒ **不关**（留着让用户改）
```

**我们此前**：保存 ✓（`hub.login` 在调引擎前就 `setSourceLoginInfo`）、执行 `login()` ✓，
但**从不主动关窗** —— 只有 LoginUiV2 的 `{close:true}` 命令会关。

**修**（`SourceLoginDialog.vue` 的 `post()` ok 分支）：本次**没有 `action`**（= 那个全局 ✓ 按钮，
而不是某个行按钮）⇒ `emit('changed')` 之后 `emit('close')`。
⚠️ **行按钮不关**：用户可能还要接着点别的行（禁漫天堂切线路、`˃̶͈ ꇴ ˂̶͈` 的「密钥」等）。
⚠️ **未对齐的部分（有意保留）**：上游「空表 ⇒ `removeLoginInfo()` + 关」这条**没做** ——
对「只有按钮、没有 text 行」的源它意味着**点 ✓ 就清空登录信息**，破坏性太强，先留着观察。

### ② `#389` 阅读页正文链接**命中本书章节 ⇒ 换集**（不是页内跳转）

**用户报障**：「点击线路下的选集，应该是上方播放区域换集播放；目前会跳转解析云播放器页面，不停留在当前页面。」

**真数据（2026-10-11 curl 实测）**：

- 章节页 `https://www.agedm.io/play/20260335/1/2`（51KB）里：
  - 播放器 = `<iframe id="iframeForVideo" src="https://jx.wuzhoupai.com:8443/vip/?url=age_…">` ← 第三方**解析**播放页；
  - 选集 = `<a href="/play/20260335/1/1" class="video_detail_spisode_link">`；
- 详情页 `https://www.agedm.io/detail/20260335` 的线路 tab = `data-bs-target="#playlist-source-xigua|ffm3u8|bfzym3u8|wjm3u8|lzm3u8"`，
  章节 href = `/play/<bookId>/<线路>/<集>` —— **与章节页选集 href 同形**（源 `ruleToc.chapterUrl` = 这些 href）。

**根因**：壳层**页内导航桥**（`utils/html-shell.ts buildNavBridge`）把所有 `<a>` 点击 `preventDefault`
+ `postMessage` 给宿主，宿主一律 `navGo(url)` ⇒ **整页换成那个地址**（重抓 + 换 srcdoc）。
对选集链接这是错的语义：它本来就该**换章**。

**修**：新增 `apps/web/src/utils/chapter-link.ts`（判据**唯一实现**）：

- `chapterUrlOf(ch)` —— 取章节地址，口径与 `stores/reader.ts:1240`（续读定位）**同一套**：
  `url ?? payload.chapterUrl ?? payload.url`；
- `findChapterIndexByUrl(chapters, url)` —— 归一化比较：**不看 scheme**（站点详情页写 `http://`、
  `https` 页里写相对路径 ⇒ 两边都会出现）、host 小写、path 去尾斜杠、忽略 `#fragment`、
  章节目录是相对路径时按候选 origin 补全；同 host+path 多章时用 query 打破歧义，对不上**返回 -1（不猜）**。

宿主（`ReaderOverlay.onHtmlFrameMessage` 的 nav 分支）：命中 ⇒ `resetNav()` + `reader.openChapter(ch)`
（与目录点击同一条路）；命中当前章 ⇒ 什么都不做；未命中 ⇒ 保持原 `navGo` 行为。
⚠️ 换章必须 `resetNav()`：`frameDoc = 栈顶 doc ?? htmlDoc`，栈不清会**继续显示旧页**。

**锁**：`apps/web/tests/chapter-link.test.ts` **5/5**（含真数据 4 集 + 归一化 4 例 + 相对路径 +
**对偶 6 例**（站内其它页 / 解析播放页 / 同站不存在的集 / 别的域名 / mailto / 空目录 ⇒ 一律 -1）+
query 歧义）。

### ③ `#390` 补 `java.head` + **worker java 桩重复键去重**（本轮最值钱的发现）

- **`java.head`**：上游 `JsExtensions.kt:600-620` = `HEAD` + `.followRedirects(false)`（不取 body、js 自己拦 3xx）。
  本仓 **L1 早就有**（`js.ts` 的 `base.head = …`，还支持 timeout 第三参）但**没带 `noRedirect`**；
  worker java 桩里也有一份（自足实现、同样没带）。修：两处都补 `noRedirect`；worker 那份改用
  `httpRpcSpec`（同一实现）。**顺手发现我自己第一版把 `head` 加进了 L1 的对象字面量 ⇒ 又被 `base.head` 覆盖 —— 死代码。**
- ★★ **worker java 桩存在重复键**（`ajax` / `connect` / `post` 各**两份**，**后写覆盖前写**）：
  ⇒ 上一批 `#387c` 给「前一份 `post`」加的 `noRedirect` 是**死代码**（改一处不生效）。
  修：删掉死的那份、把语义（`noRedirect` / 注释）落到**生效的那份**，并在原处留警告注释。
- **锁的写法（可复用）**：`java-redirect-nofollow.test.ts` 里走 **worker→宿主 http 分支**
  同时断言 `java.get` / `java.post` / `java.head` 都带 `redirect=manual`、`java.ajax` 不带 ——
  「同一键写两处」这类**结构性问题**因此有了**运行时**护栏（写死代码就红）。
- ⚠️ **踩坑**：`worker-pool.ts` 的 java 桩在 `String.raw` 模板里，**注释里不能出现反引号** ——
  我写 `` `ajax`/`connect`/`post` `` 把模板截断，`tsc` 报 TS1005（本仓已知坑，见 MEMORY）。

### ④ 回答（未改码）：「能否在系统/引擎层面支持 m3u8/mp3/mp4？artplayer 默认支持吗？」

- **引擎层已支持**：`core/content/media-extract.ts#inferPlayFormat` —— `.m3u8`→m3u8 · `.mp4/.mpd`→mp4 ·
  `.mp3/.m4a/.aac/.flac/.wav`→audio（路径无扩展名时再看**整串含 query**，如麻豆的
  `/api/v1/m3u8/proxy?path=…/x.m3u8`）。
- **前端**：`mp4`/`mp3` 等**原生格式**由浏览器 `<video>` 直接解码 —— **不需要任何库**；
  `m3u8` 在 **Chromium 无原生 HLS** ⇒ 必须 MSE 解封装 ⇒ **必须 hls.js**（Safari/iOS 才有原生）。
- **artplayer 本身不含解码器**（实测：`dist/artplayer.js` 里 `hls` 命中 **0** 次；
  `types/option.d.ts` 的 `customType` 是**留给调用方的钩子** `Record<CustomType, (video,url,art)=>…>`）
  ⇒ 「artplayer 默认支持」只对原生格式成立，m3u8 必须自己注册 `customType`。
- **结论**：`hls.js` **已经打包进我们的产物**（`MediaPlayer.vue` 的 `customType` + 壳层按需注入
  `hlsAssetUrl` 给源作者脚本）⇒ **用户侧不需要再引入任何东西**；服务端那份（`/api/proxy` +
  播放列表相对地址重写 + 取址阶梯）也早已就位。

### 全量

- core **657/657** · engine-legado **223/223** · engine-rss **90/90** · facade **75/75** ·
  web（含新增 chapter-link 5 条）· core/engine-legado/engine-rss/facade **typecheck 0** · web `vue-tsc` **0** · `check:docs` 超标 0。
- bundle 已重建（3/3 补丁）· web dist 已重建 ⇒ **需重启 3000 / 刷新页面**。

## AJ. 2026-10-11（第三十二批）：`#391`~`#393` 页内 target 放行 · 应用内极简浏览器 · `browserKind` 两通道

**用户报障/追问（同一条消息里三段）**
1. AGE动漫：「点击线路下的**选集**，应该是上方播放区域**换集播放**，目前点击选集会**跳转解析云播放器页面**，不停留在当前页面」+ 截图（阅读页地址栏变成 `jx.ejtsyc.com:8443/m3u8/?url=…`）。
2. 「登录界面打开的网页，能否像 RSS 源打开『源仓库(官方纯净)』的阅读页一样，可以是源规则生成的，也可以是指定地址的网页，是 iframe 还是什么，**具备极简浏览器的功能，可前进，后退，刷新**的？**而不是跳转 Chrome 无头浏览器**？…如 RSS 源 `˃̶͈ ꇴ ˂̶͈`，登录界面「密钥」按钮点击就**无需跳转浏览器**，「书源更新」按钮也无需…**外部浏览器的话书源更新页面，有书源导入按钮，也无法起作用了**，而 RSS 源，源仓库(官方纯净)，已经可以页面导入书源了。」
3. 「AGE 那个**不是章节URL**，那个页面是**内容规则 (ruleContent) 合成**的」+ 贴出 `@long-text:"@js:…"` 全文。

> ★ 第 3 段是**对我上一批（`#389`）定性的纠正**：我拿站点详情页的 `/play/<id>/<line>/<ep>` 链接定了形，
> 而 AGE 实际渲染的是 `ruleContent` 的 `@js:` **合成 HTML** —— 里面根本没有 `/play/…` 链接。

### ① `#391` 壳层放行「`target` 命中页内元素」（AGE 选集就地换集）
- **真因**：`apps/web/src/utils/html-shell.ts` 的页内导航桥（`#336`）对**所有** `<a>` 一律
  `preventDefault()` + `postMessage` 交宿主 `navGo`（**整页换成该地址**）。
  而 AGE 的选集是 `<a href="…/m3u8/?url=…" target="ageplayer">`，页内就有 `<iframe name="ageplayer">`
  —— 浏览器的原生语义是「**命名 target ⇒ 导航页内那个 iframe**」（播放区就地换集），被我们吃掉了。
- **修**：`buildNavBridge` 新增 `inDoc(t)` 判据（`target` 非 `_` 开头 且
  `document.getElementsByName(target)` 非空 ⇒ 放行），`<a>` 点击 与 `window.open(u, name)` 两处都放行。
- **真机**（`tmp/probe-391-nav.mts`，chrome-headless-shell + CDP；被测页与目标页同源 `127.0.0.1`）**5/5 PASS**：
  ① `_blank` 仍被拦（事件到不了 window，且上报 1 条）；② 名字不在文档里仍被拦；
  ③ `target="ageplayer"` 放行（`reachedWindow=1, defaultPrevented=false`，**零上报**）；
  ④ **iframe 标题 `EP1⇒EP2`** —— 播放区真的换了集。
- **锁**：`apps/web/tests/html-nav.test.ts` **9/9**（新增 3 条，含两个对偶）。

### ② `#392` 应用内极简浏览器（登录页 / 书源更新页）
- **「书源更新」按钮的真身**（读源 jsLib）：`update()` → `java.startBrowser('data:text/html;base64,' + nk, '更新')`
  —— 源作者把**一整页 HTML 内联成 data URL**，那页里有「导入书源」链接（`legado://import/bookSource`）。
- 新增 `apps/web/src/components/InAppBrowser.vue`：`iframe` + `← → ⟳` + **可编辑地址栏** + 「本机 ↗」+ 关闭。
  - `data:text/html[;base64],…` ⇒ **自己解码**后走 `buildHtmlDoc`（无条件注入导航桥/存储垫片）再 `srcdoc`。
    ★ 直接把 data URL 塞给 iframe `src` 是 **opaque origin** ⇒ 注入不了桥 ⇒ 导入链接没人接。
  - `http(s)` ⇒ `src` 直连（cookie/存储按站点原生走）。
  - **两种 sandbox 有意不同**：源可控 HTML **不给** `allow-same-origin`（否则它能读本应用 DOM）；
    真实站点给 `allow-same-origin` 但**不给** `allow-top-navigation`。
- 新增 `apps/web/src/utils/data-url.ts`（`dataUrlHtml` **唯一实现**：`;base64` 按 UTF-8 还原、百分号编码、
  坏 base64 返 `null` 不抛）。锁 `apps/web/tests/data-url.test.ts` **3/3**。
- `SourceLoginDialog.vue`：`browserKind === 'show'` ⇒ 内置浏览器（**不再**开服务端窗口）；`'cookie'` ⇒ 保持
  服务端 Chromium；窗口区新增「内置浏览器打开」入口（同一地址的只读入口）。
- **真机**（`tmp/probe-392-iab.mjs`）：点「✐密钥✐」⇒ **出现 `.iab`**（不是服务端窗口），
  地址栏 `http://gedem.uaa.cn.mt/miyao.html`，按钮集合 `["←","→","⟳","本机 ↗","关闭"]`；
  地址栏填源作者那种 data: 页 ⇒ `srcdoc` 长 7357、**含解码后的中文**与 **`yueduNav`**。

### ③ `#392` 顺带挖出并修掉的真缺陷：**唤起导入宿主被 `v-if="r.open"` 门控**
- 真机发现：在内置浏览器里点「导入书源」**毫无反应**（连 toast 都没有）。
- **真因**：`ReaderOverlay` 的**模板根节点**是 `<div class="se-mask" v-if="r.open">` ⇒ 阅读页**没打开**时
  整棵子树都不渲染，而 `onLegadoUrl` 处理器与两个导入对话框**都住在里面**
  （`srcImportOpen` 置真了也没用）。用户说的「RSS 源仓库已经可以页面导入」正是**阅读页**场景（`r.open === true`）。
- **修**：抽出常驻宿主 `apps/web/src/components/SchemeImportHost.vue`（判据不动、纯搬家），挂进 `MainLayout`；
  `ReaderOverlay` 只保留 `dispatchSchemeImport(nav.url)` 把正文里的导入链接**投递**过去。
- **锁**：`apps/web/tests/in-app-browser.test.ts` **6/6** —— 含「宿主那行不得有 `v-if/v-show`」、
  「`ReaderOverlay` 不得再注册处理器/渲染导入对话框」、以及对偶「`ReaderOverlay` 根节点仍是 `r.open` 门控」。

### ④ `#393` 引擎区分 `startBrowser`(show) / `startBrowserAwait`(cookie)
- **判据放引擎侧，前端不猜**：`BrowserOpenKind = 'show' | 'cookie'`（core `selector/js.ts`）。
  · `java.startBrowser(url, tag)` = **fire-and-forget**（上游 `startActivity` 语义）⇒ `show`（开给人看）；
  · `java.startBrowserAwait(...)` / `webView(...)` = **在等浏览器里的结果**（上游返回 StrResponse，
    源常接着 `cookie.getKey(url,"token")`）⇒ `cookie`。
- **落点（两条 RPC 通道都要带 kind，否则「改一处不生效」）**：
  L1 `renderOrFetch(url, hooks, kind)` + `hooks.onBrowserOpen(u, kind)`；
  worker `rpc('render'|'browser', {…, kind})` → 宿主 `hostRpc` 按 `method` + `args.kind` 兜底。
- 契约 `UnifiedLoginResult.browserKind`；`loginPlanEarlyResult` 的登录页型恒 `cookie`（它的目的就是拿 cookie）；
  两引擎 `onBrowserOpen` 写 `__browserNeedCookie`，`login` 回 `browserKind`（**缺省 cookie，保守**）。
- **实测**（临时实例 3266，真源 `˃̶͈ ꇴ ˂̶͈`）：`my()/M()/ck()` ⇒ `browserKind:'show'` ✓；
  `java.startBrowser('data:text/html;base64,…')` ⇒ `'show'` + **完整 data URL 回传** ✓。
  （`H()` 回 `server` 是**源自身逻辑**：本地版本不旧 ⇒ `update()` 压根没开浏览器。）
- **锁**：core `startbrowser-and-budget.test.ts` **5/5**（① `show` / ①b `cookie` / ①c `webView` ⇒ cookie，
  全部走 **worker RPC 通道**）；engine-rss `login.test.ts` **9/9**（新增 `#393` 两条 + `#387` 补 `browserKind`）。

### ⑤ 回答用户的原问（记在这里以免下次再问）
- **「跳转浏览器是不是为了解决登录 cookie？」** 是。服务端 Chromium（`--remote-debugging-port` + CDP 读 `Network.getCookies`）
  是**唯一**能把跨域站点登录 Cookie 带回引擎的路。
- **「RSS 那种（内置 iframe）能不能解决？」** 不能：跨域站点的 cookie 落在**浏览器**里，引擎在**服务端**，
  两者不共享 cookie jar；且如果走 `/api/proxy` 代理登录，表单/OAuth/验证码/CSP 会大面积崩 —— 不是取舍，是安全模型。
- **「那除了需要 cookie 的，能不能都用 RSS 那种？」** 本次就是这么落地的：
  `java.startBrowser`（给人看 / 拿密钥 / 点导入）+ 源内联 data: 页 ⇒ **应用内**；`startBrowserAwait` + 登录页型 ⇒ 真浏览器。
  两种都在界面上给了出口（内置浏览器里有「本机 ↗」；窗口区里有「内置浏览器打开」）。

## §AK · `#394`~`#395`（2026-10-11 第三十三批）：解析云二级解析 · LIVE 桥可见性过滤

### 缺陷背景（用户实测 AGE动漫《灵笼 第二季》）
换集已正常（`#391`），但**嗅探功能异常**：选集列表 60 集**全部无法播放**
（`networkError/manifestParsingError`）；每条线路只有 12 集；列表顺序乱（每条线路各自从
「第01集」重排）。取证：
- AGE `ruleContent` 的 `@js:` 合成页里，选集 href 全是
  `https://jx.ejtsyc.com:8443/m3u8/?url=<epCode>` —— **解析云（jx）播放器页面**，
  路径带 `/m3u8/` 骗过「像媒体」判据（`MEDIA_HINT_RE`）⇒ 播放器 `loadSource` 一个 HTML 页
  ⇒ `manifestParsingError`。链接本身没抓错，**类型是解析页、不是媒体流**。
- **能二级解析**（实测）：jx 页是**服务端渲染**的，真直链就写在源码里
  （`var Vurl = 'https://vip.ffzy-plays.com/…/index.m3u8';`），抓一遍页面跑 core
  `mediaFromRaw` 即可提出 —— 不需要浏览器。
- 嗅探范围 = **整页**：合成页把所有线路的选集容器都渲染在 DOM（非当前线路
  `display:none`）⇒ LIVE 桥 ② 号通路把 5 线路×12 集全收（60 条）。

### ① `#394` 服务端二级解析：`GET /api/media-resolve`
- `apps/server/src/media-resolve.ts`（**契约：任何输入都不抛**，对齐 `resolveLocalBookFile`）：
  `MEDIA_EXT_RE` 直链零网络直返（`kind:'direct'`）→ 抓页（桌面 UA，20s）→ 响应本身是媒体
  Content-Type ⇒ 最终 URL 即直链 → HTML ⇒ `mediaFromRaw(text, 最终URL)`（唯一实现）→
  都不中 ⇒ `ok:false` + 人读原因。fetch 注入（单测不联网）。index.ts 只做薄接线。
- **顺带挖出并修掉 core 真缺陷**：`collectMediaCandidates` ② 号桶把
  `src="…/hls.min.js"` 当媒体候选（`hls` 提示词误伤脚本 URL；AGE jx 页里 hls.min.js 的
  `<script>` 排在 `var Vurl` 之前 ⇒ 候选[0] 是脚本地址 —— **单测 fixture 立刻抓到**）。
  修：② 号桶值以 `.js/.css` 结尾跳过 + `mediaFromRaw` 门槛再拦一道（⑤ 号兜底放进来的
  脚本资源同样能骗过提示词）。core media-extract 13/13 无回归。
- **前端接入**（`stores/player.ts`，判据 `MEDIA_EXT_RE` 走窄子路径）：
  `resolve()` direct 分支非直链扩展名 ⇒ `/api/media-resolve`（结果回写 payload，同集不二次解析）；
  `openDirect` 初始地址 / `followDirect` 桥报地址同理（seq 防竞态，关窗/换集作废在途回填）。
- **锁**：`apps/server/src/__tests__/media-resolve.test.ts` 5/5（脏输入不抛 · 直链零网络 ·
  媒体 Content-Type · AGE jx 页形态提真直链 · 无候选页/4xx）。
- **真链活体 + 冒烟 6/6**（`tmp/smoke-394-resolve.mjs`，临时实例 3941）：
  真实 jx 链接 ⇒ `https://vip.ffzy-plays.com/20261005/59106_9a4e19be/index.m3u8`（m3u8）。

### ② `#395` LIVE 桥可见性过滤：只嗅当前线路、按线路顺序累积
- `buildLiveMediaBridge` ② 号通路（集按钮/链接）加 `vis(el)`
  （offsetWidth/offsetHeight/getClientRects 三件套任一非零；异常放行）——
  `display:none` 的其它线路容器整棵跳过 ⇒ **初始只收当前线路 1-12（页内顺序天然有序）**；
  用户点另一线路 tab 后 1200ms 轮询把新容器 12 集**按序追加**（seen 累积去重）
  ⇒ 「线路1的1-12、线路2的1-12」，正是用户要的两种形态各取一半。
- ⚠️ ① 号媒体元素（video/audio/iframe/source/embed）**不做可见性过滤**（音频播放器常
  width=0 藏起来播）。⚠️ cur 取首个候选 = 播放 iframe 的 src（线路0 第1集）⇒ 打开即定位当前集。
- **锁**：`html-live-bridge.test.ts` 13/13（新增 AGE 形态两条：隐藏容器不收+切线路按序追加 ·
  媒体元素不过滤）。

### ③ 回答用户的原问
- **「嗅探的是什么类型链接？」** jx 解析云的**播放器页面**（HTML），不是 m3u8 流；
  「不能播」的根因是把它当直链喂了 hls.js —— `#394` 后先二级解析成真直链再播。
- **「对整页嗅探还是每条线路？」** 整页（静态扫描不知道「当前线路」）；
  `#395` 用可见性过滤等价实现「只嗅探当前线路」。
- **「60 集为什么是乱的？」** DOM 顺序 = 线路1的1-12、线路2的1-12……每条线路都从
  「第01集」重排，列表又是纯集名 ⇒ 看起来乱序重名。
- **「能不能只嗅当前线路 12 集 / 按线路排列？」** 能，两样都做了（初始 12 条有序；
  切线路后按序追加）。

## §AL · `#396`~`#398`（2026-10-11 第三十四批）：LIVE 桥替换语义 · 登录动作不误报 · `{{}}` 上游对齐

### ② `#397` 登录动作按钮不误报「登录成功」
- 用户实测 ˃̶͈ ꇴ ˂̶͈：点「书源更新」「点击试试」（纯动作，不写 Cookie/登录头）弹「✅ 登录成功」。
- **根因**：前端旧判据 `onlySourceVars = action && !count && !loginHeader && !hasLoginInfo`
  用的是**当前状态**——该源的 TD()/setzt() 每次按钮都重写「密钥」loginInfo（hasLoginInfo 恒真）、
  会话 jar 里可能已有 Cookie（count 恒真）⇒ 纯动作必误报。
- **修**：契约 `UnifiedLoginResult` 新增 **`wroteLoginState`**（本次运行 delta：Cookie 变化 /
  登录头变化 / loginInfo **内容**变化——键序无关比较，重写同样内容不算写）；两引擎组装时计算；
  前端 `onlySourceVars` 只认它（旧服务端缺省回退旧判据）。真登录（delta=true）照旧报成功。
- **锁**：engine-rss login.test **10/10**（新增：重写同样 loginInfo ⇒ false；写了新内容 ⇒ true）；
  冒烟：真机 H 动作 ⇒ `wroteLoginState:false` ✓。

### ③ `#398` `turn is not defined` ⇒ {{}} 替换对齐上游 getElements
- 用户实测：发现页分类只出「首页」，其余报 `turn is not defined｜let uri=getUrl();turn;;`。
- **两层根因**：
  ① 该源 ruleArticles（整段 `@js:`）写 `{{TD()}};{{setzt()}};{{eval(String(source.loginUrl))}}`
     —— 作者本意是「跑副作用」，jsLib 的 `TD()` 成功路径**故意返回字符串 `` `turn` ``**。
     `#387b` 的 drop 只挡**非原始值**；原始字符串照拼 ⇒ `turn;;` 进脚本 ⇒ ReferenceError。
  ② **上游对照**（`AnalyzeRule.kt` 逐行）：makeUpRule（{{}} 替换）只在
     getString(:328/:343) / getStringList(:224/:251) / **getElement**(:396) 里调；
     **getElements(:453-497) 的循环没有该调用** ⇒ 列表规则的 Js 段**整段不替换**，
     `{{TD()}}` 由 JS 引擎按嵌套块 `{ {TD()} }` 执行——副作用保留、值丢弃。
- **修**（core `analyze.ts`）：`getElementsInner` 的 Js 段在 `rawJson=false`（getElements 路径）
  **跳过两处 resolvePlaceholders**；`rawJson=true`（getElement）与 getString/getStringList 路径
  维持 `#387b` 行为（上游有 makeUpRule）。
- **第三层**：替换修掉后真机又暴露 `let start=start();` —— **Rhino 无 let-TDZ**
  （htmlunit corejs fork 全库无 "before initialization"）⇒ 初始化器里 `start` 解析到
  **jsLib 全局函数**（6h 节流的自动更新检查）；V8 TDZ 直接炸。
  修（core `selector/js.ts`）：**窄改写** `fixRhinoLetSelfRef` —— 仅当 `let|const NAME = NAME(`
  且 NAME ∈ jsLib 提升的全局函数名时 RHS 换 `globalThis["NAME"](`（「调全局、赋局部」与 Rhino
  逐字等价）；L1 与 worker 两条 eval 路径共用同一份实现。语料面：482 书源 + 已导入源**仅此 1 处**。
- **锁**：js-brace-nonprimitive **7/7**（getElements 整段不替换 · getElement/getString 对偶 ·
  fixRhinoLetSelfRef 五态）。
- **冒烟 5/5**（`tmp/smoke-398-qys.mjs`，临时实例 3981）：真源 category 出 **6 条**
  （首页/主页/赞赏支持/书源发布页/书源密钥/导航链接）。

### ① `#396` LIVE 桥「当前 tab 替换」语义
- 用户要求：点另一条线路 tab = **清空列表、加载当前 tab 播放列表**（不追加；集数不特指）。
- **修**（`buildLiveMediaBridge`）：每次扫描**重建**当前可见集列表整体替换 `seen`（不再跨扫描
  累积）；video/audio 挂载地址恒收（当前在播者）、可见集元素列表非空时**独占列表**
  （iframe/source/embed 的旧挂载地址不算条目——换线路后它是上一条线路的地址，混入=污染），
  为空才兜底成列表；变化判定 = 整表签名比对；cur = video/audio currentSrc，否则沿用仍在
  新列表里的旧 cur、再取首条。
- **锁**：html-live-bridge **14/14**（切线路=清空重载 · 内嵌播放页无集列表时 iframe 兜底 ·
  切集跟随改替换语义）。

---

## AF. 2026-10-11 ~ 10-12（RSS 闭环 · 登录/闸页 · 导入层叠 · Lofter 归零）

> 逐日过程见 `../logs/agent-changelog-2026-10-11*.md` 与 `-10-12*.md`。提交号「见 logs」= 原文在该 changelog。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#399`** | **RSS 阅读模式**：卡片直达正文（`readFirstDirect`）、关闭/返回整关回列表（`closeTopLayer`）+ 正文页按订阅源**精简工具栏**（只留「刷新正文」，无目录/更多/按钮显示设置） | 见 logs | `#335`/`#356` |
| **`#400`** | `hexDecodeToString` 判据统一（worker 静默→抛错） | 见 logs | `#408` |
| **`#401`/`#402`** | 嗅探上限 60→999 · 移除阅读器浮动进度条 | 见 logs | `#383` |
| **`#403`** | `{{@@rule}}` 被当 JS 求值 ⇒ 模板串内 `##` 截断脚本（秀人集v26）；修：对齐上游 `isRule` 分流 | 见 logs | `#247` |
| **`#404`** | **RSS 启动页**（`startHtml`）：引擎 `start` 动作 + `hasStartPage` + 发现页 iframe + `java` 桥（`open('sort')`/base64/toast） | 见 logs | `#335` |
| **`#405`** | 咚漫发现页：卡片无封面/塌缩 + 分类加载全量(2425)不分页；③全量属站点侧（需 WebView），用户 10-12 确认目录/正文正常 | 见 logs | `#335` |
| **`#406`** | 快看漫画目录 **0 章** ⇒ 内核修复：规则桥 `java.getElements` 的 JSON 列表跨 worker 边界丢形状（L1=176 / worker=0）；源侧 `chapterList` 需以 `result;` 结尾 | `67626b0` | `#380` |
| **`#407`** | 漫神/永远漫画(优) 正文只有一章 ⇒ 源侧修（boodo `POST /api/comic/read/pics` 分页），只出占位图时回落原规则 | 见 logs | `#347` |
| **`#408`** | 18AV WebView 型 RSS 收尾：`data:;base64,…` 分类 URL（URL 选项 `type` ⇒ 字节 hex）+ `ruleContent` 整页 JS 页桥 | 见 logs | `#404` |
| **`#409`** | `StrResponse.headers()` 缺 okhttp 方法面（`values/get/names`）；语料 3 处/2 源 | `4d9e939` | `#387` |
| **`#410`** | `cookie.setWebCookie` 未实现 ⇒ 静默兜底（违反铁律 4）；顺带 cookie 未知方法不再静默 | `ff3f41a` | `#387` |
| **`#411`** | `java.importScript` 等四个 key 未实现 ⇒ 18AV `loginUi` 全空；修：core `selector/js-file.ts` + `parseLoginUiText` 走 GSON 宽松 ⇒ 真源 16 个字段 | `07681f5`/`0167c4f`/`44fc800` | `#387` |
| **`D11`** | 闸页过闸选型 ⇒ 用户选 **C**（静默过闸优先、失败回落人工弹窗）；core `net/gate-pass.ts` 三出口 + 空 Cookie 不遮蔽 + 元素描述符判据 | `5c5ce51`/`be8ef2c`/`c50054c` | `#387` |
| **`#412`** | 登录按钮 toast 不显示（只显「动作已执行」）⇒ `hub.login` 没建 `ctx.toastSink`（`engine-rss/env.ts` 的 `onToast` 只写该槽） | `80cadac` | `#399` |
| **`#413`** | 链接唤起导入时源导入对话框被阅读浮层遮盖 ⇒ 两个导入对话框 mask `z-index` 90→**1400**、ToastHost→**1500** | `0ec4b3d` | `#343` |
| **`#414`** | RSS 网页型订阅源（XH发布页/源仓库）点卡片落**书籍阅读页** ⇒ `openWeb` 未置 `rssArticle`（工具栏回落书籍版）；与 `readFirstDirect` 同置 | `a74522d` | `#399` |
| **`#415`** | LOFTER 分类 `SELECTOR_MISS@parse` + 卡片无正文 ⇒ **两条内核缺陷**：① engine-rss `fetchText` 缺 Legado POST 默认 `Content-Type`（`domainPosts.api` 缺头 200 但 `data.list` 空；正文 `detail.api` 缺头空白）；② core `jsonGetStringList` 的 `||` 短路把「命中空串」当命中 ⇒ `ruleTitle` 长链不落到 `digest` ⇒ 逐条丢弃。真源端到端 6/6 分类出卡片、正文 46–50k 字 | `a74522d` | `#399` |
| **`#416`** | 91视频：`cn1.91short.com` 本机 `dns.lookup` ENOTFOUND + 站点白名单拒域（换 UA/补全套浏览器头不变 ⇒ 疑似 JA3）⇒ 按用户实测把源 `header` 换安卓 Chrome 152 UA（源侧已写入 `data/`，待复测） | `76e4010`（源侧） | `#416` |
| **`#417`** | 七猫高清 `.v-item` 0 条 ⇒ 站点改 mogo 系 **SPA + AES 加密 JSON API**：**A** 源侧 `ruleArticles` 改「`java.ajax` 拉 `/app/movie/getList` + `Packages.javax.crypto` 解密」（真机 40 条/0.9s，已写入 `data/`）；**B** 内核 `listArticles` 列表 0 条回落 `ctx.webRenderer` 渲染一次再解析（真机七猫渲染后仍 0 ⇒ 站点拦无头，故 B 为同类站通用兜底） | `76e4010` | `#335` |
| **`#419`** | 18AV 正文 `Illegal hexadecimal character "<"` ⇒ `fetchContentPage` 漏「先跑 link 的 `@js:` 段」+「透传 URL 选项 `type`」（列表面 `buildFeedRequest` 早有）⇒ 整串含 `@js:` 的地址被当真 URL 发 ⇒ 站点回 HTML ⇒ `hexDecodeToString("<")` 抛错。真机修后正文 16835 字且过闸 | `76e4010` | `#408` |
| **`#420`** | `/api/proxy` 206 体积护栏截断**起点写死 0** ⇒ 拖动/分段（`Range: bytes=<start>-`）语义错。修：起点优先取上游 `Content-Range`、其次请求 `Range` | `1b60b3d` | `#386` |
| **`#421`** | 同 `#417B`（列表 0 条回落渲染层，零回归；失败原因并进 `SELECTOR_MISS` message） | `76e4010` | `#335` |
| **`#422`** | 嗅探播不了（用户原话「嗅探没有带 header」）⇒ `player.openDirect` 把 `sourceId` 写死 `''` ⇒ `/api/proxy` 不带 `sid` ⇒ 不注入源 Referer/UA/Cookie（正文 iframe 的 NET 桥是带 sid 的 = 「正文能播、嗅探播不了」的分叉） | `76e4010` | `#374` |
| **`#423`** | 18AV 登录界面「打开就是不渲染」⇒ 脚本型 `loginUi` 的行要**求值脚本**才有，而 `GET /login` 只回静态 `plan.fields`（空）。加 core 伪动作 `LOGIN_UI_RENDER_ACTION`（只渲染、不执行登录脚本，读接口零副作用），GET 用它填 `uiFields` ⇒ 真机 16 行 | `76e4010` | `#411` |
| **`#424`** | 音视频 `/api/proxy` **缓冲式**（arraybuffer + 32MB 护栏）⇒ 大 mp4 被静默截断、嗅探播不了（用户质询「为什么页面内能播、嗅探不能」）。修：core 新增 `responseType:'stream'`（不缓冲）+ server 媒体管道 `Readable.fromWeb`；真机 60MB 全量、206 正确 | `a53856b` | `#420` |
| **`#418`** | LOFTER 启动页「按钮点了不加载」⇒ 垫片只垫 3 项：补 **`java.ajax`**（同步 XHR → `/api/proxy`，`Origin:null` 已回 ACAO）+ **`source.*`**（`getVariable` 由 `start` 动作随 `variable` 下发、`setVariable` 回宿主落盘）+ `openUrl`/`startBrowser`/`androidId`/`timeFormatUTC` + `open` 三名（title）；server `/api/proxy` 加 **POST 半边**（`text/plain` 简单请求绕预检 → 转 urlencoded 上游）。真 Chromium 沙箱实测：GET 取真榜单 59656B / POST 打通 LOFTER API / `getVariable` 同步返回 | 见 logs | `#404` |
| **`#425`** | 18AV 正文取不到 m3u8（srcurl=0）⇒ **站点播放链逆出**：`mvarr['10_1'][0][1]` token（323 字符）→ `decrypto`（随机进制 `hcdeedg252` 切 + ⊕ `hadeedg252`）=108 字符 base64 → **AES-128-CBC/Pkcs7**（key `argdeqweqweqwe` / iv `hdddedg252`）→ 明文 id → `{站}/js/player/play.php?numresolution=1080&lo=on&id=` → HTML 里的 `cdn*.streamfastpro.com/**.m3u8`。★ 四个参数**每响应随机**且页面埋同形诱饵变量 ⇒ 取参整名锚定。★ m3u8 有 Referer 防盗链（无 → 404）。修：源侧 `jsLib` 加 `mvdecode/mvplay` + `ruleContent` 直取并写入页面 `AV18_M3U8`（`init()` 优先用它，取不到才回落原 `playu`）。真机：引擎 content 返回页含真 m3u8；自家 `/api/proxy?sid=` 取 m3u8 → 200 | `9032a58` + 源侧 | `#419`/`#408` |

## AM. 2026-10-12（第四十二批）：`#426`~`#429` 启动页 toggle · 同族复用 · AGE 证书 · 站点勘察沉淀

> 逐日过程见 `../logs/agent-changelog-2026-10-12-6.md`。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#426`** | 18AV「勾了启动页、点击还是落分类」⇒ `loginUi` 的 `toggle` 行按 Legado 语义该落 `chars[1]/chars[0]`（18AV = `🔳/✅`），本仓旧实现落 `'true'` ⇒ 源侧 `info['启动页'] != '✅'` 恒真 ⇒ `startHtml` 返回空。新增 `utils/login-toggle.ts` 唯一实现（含「老数据 `'true'` 仍显示为开、再提交即自愈」），`SourceLoginDialog` 三处接线；锁 5/5 | 见 logs | `#404` |
| **`#427`** | 18AV 同族源（luoyacheng）复用取 m3u8 补丁：同 `ruleLink`（`{"type":"18av"}`）、同 `posts`/`srcurl` 模板、`surl()` 默认域都指 mjv006 ⇒ 同一套站点软件。幂等补丁脚本（已打过则跳过）；备份 `.bak6`。⚠️ 该域当前 DNS 解析失败（本机 + 引擎均为），未真机复验 | 源侧 | `#425` |
| **`#428`** | AGE 动漫「无卡片 + TLS 证书已过期」⇒ 叶子证书 `CN=www.agedm.io` `validTo=Oct 12 10:03:49 2026 GMT`（**当天过期**），`api.agedm.io` 同证书；`http` 两域超时、`.org` 200 但无 API ⇒ **纯站点侧**。唯一绕法「忽略校验」与 `net/tls-aia.ts` 的既定决策（`CERT_HAS_EXPIRED` 刻意不处理）冲突 ⇒ **挂 `D12` 待拍板** | — | `#355` |
| **`#429`** | **站点逆向勘察能力沉淀**：技能 `.workbuddy/skills/site-recon/SKILL.md`（11 节流程 + 常见误判表：抓页必须走 `/api/proxy` 带 `sid` / 认 SPA / packer 解包 / **同形诱饵**取参判据 / 锚点 / 媒体与中间页 / 逐层解码链 / 真浏览器取证 / 落源侧规则 / 收尾校验）；工具「**站点探查**」入规则工坊右侧调试区（抓页·脚本·全局变量·锚点·媒体·隐藏通道·解码链·API 探测·结论块），纯逻辑下沉 `apps/web/src/utils/site-recon.ts`；锁 16/16 | 见 logs | `#425` |

> ✅ `#418` 复核：18AV-006「未出现嗅探按钮」= **设计如此**（`bodySelfPlaying` = 有 `<iframe` 或调 Hls API ⇒ 不下发 `media` ⇒ 不浮现嗅探 dock，见 `#352`），非缺陷。

## AN. 2026-10-12（第四十三批）：`#428`~`#431` 嗅探并行 · 按源 TLS · 91短视频 · AGE

> 逐日过程见 `../logs/agent-changelog-2026-10-12-7.md`。用户拍板 `D12`=**A**。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#430`** | **取消嗅探门控：嗅探与源规则展示并行**（用户原话：「嗅探为补充功能，与页面源规则展示不冲突，以页面源规则展示为主，嗅探并行，可以通过嗅探起播放器播放，也可以忽略嗅探，在页面内播放」）⇒ **删** core `bodySelfPlaying`（及其 re-export 与锁），`engine-rss.content` 只要 `mediaFromRaw` 提得到候选就 `html + media` 并存下发 —— 页面自带 hls.js / `<iframe>` 播放页**同样**浮现嗅探（前端进页先提示、10s 收缩成悬浮按钮）。两条旧锁由「不附带 media」翻成「同样附带」 | 见 logs | `#352`/`#346` |
| **`#428`** | AGE 动漫证书过期 ⇒ `D12`=**A** 落地：core 新增 `HttpRequestOptions.allowInsecureTls`（`net-agent.insecureTlsDispatcher()` 单请求级 `rejectUnauthorized:false`，**绝不**改全局 dispatcher）+ `SourceState.allowInsecureTls`（**唯一默认 false** 的开关）+ hub `makeContext` **唯一接线点**（与 `concurrentRate` 同手法一处包住 ctx.http）+ `/api/proxy` GET/POST/补发三处 + 源管理表新增 `TLS` 列（开启二次确认 + 警示色）。真机：开启后 `category` 出 **10 条**真数据，日志出现「已启用按源忽略 TLS 校验 dispatcher」 | 见 logs | `#355` |
| **`#431`** | 91短视频：源 `sourceUrl` 的 `cn1.91short.com` **DNS 已失效**（ENOTFOUND）；可解析镜像（`cn8.x-91short.com`/`www.91short.com`，同 IP 8.140.37.118）一律 **502 +「您的域名并未添加白名单导致无法访问」**。★ 机制查清（裸 TLS 只换 SNI）：白名单判据 = **TLS SNI** —— `*.x-91short.com` 全被拒；`www/apex/m/api.91short.com` **过白名单**但 **301 → cn8.x-91short.com** ⇒ 又落回被拒域。换 UA / 全套浏览器头 / 改 `Host` / 混合 SNI+Host 均无效 ⇒ **纯站点侧**（站点未把自家内容域加进白名单），需站点修复或用户提供 App 实际使用的域 | — | `#416` |
| **`#418`**（复核更正） | 上一轮我判「18AV-006 无嗅探按钮 = 设计如此」**结论作废** —— 见 `#430`：嗅探与页内播放**并行**，用户拍板要它出现 | 见 logs | `#418` |

## AO. 2026-10-13（第四十四批）：`#432` LOFTER `deviceid` 头 · JSON feed 不回落渲染 · 91视频嗅探 · 阅读页滚动

> 逐日过程见 `../logs/agent-changelog-2026-10-13.md`。本批折叠了 §5 的 `#418`~`#431` 行（原文见 §AF/§AM/§AN）。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#432`**① LOFTER 分类 0 条 | 用户报「书馆 → 广场/偏好推荐」「综合/好粮榜」卡片加载报 `SELECTOR_MISS@parse … 列表规则解析为 0 条`。**根因（实测）**：LOFTER 把 `deviceid` 当「App 请求」标记，**不带即返回空列表**（HTTP 200 + `data.list:[]` / `data:{}`）。逐条实测（**未登录**下）：`newsearch/v2/all.json` 0→20 · `newsearch/all/post.json` 0→20 · `question/tagChatExplore.json` 0→10 · `recommend/bookStoreFeedRecV2.json` 0→10 · `newweb/bookStore/recommendPost.json`（精选推荐/近期热门/潜力新作）0→10。该源其余 URL 早已写 `"deviceid":"{{java.androidId()}}"`，**仅这 7 条漏了**（源作者遗漏）⇒ 已备**幂等补丁脚本**（`.tmp-432/patch-lofter-deviceid.mjs`，干跑/落盘 + 备份 `.bak7`，实测 7/7 命中、复跑 0 改动）。⚠️「好粮榜」`type=good` 是**站点侧已死**（任何 tag / 带不带头都空），脚本不动它。⚠️ **源文件按约定未由我改动，待用户授权落盘** | 见 logs | `#415` |
| **`#432`**② 内核：接口型 feed 不回落渲染层 | 上述报错尾巴那句「渲染层回落已尝试（渲染后仍是 0 条，渲染页 196 字 —— 站点可能对无头浏览器另有拦截）」是**归因误导**：这类 feed 根本是**站点 JSON 接口**，渲染 JSON 端点无意义（还白起一次 Chromium）。`engine-rss` 的 `#421` 回落加判据 = 响应体首个非空白字符是 `{`/`[`（BOM 容忍）⇒ 跳过回落并写明「接口型 feed」 | 见 logs | `#421` |
| **`#432`**③ 91视频嗅探播放失败 | 用户报 `cn8.x-91short.com` + 安卓 UA 已能出卡片，正文**嗅探播放**报 `networkError`/`manifestParsingError`。**两条根因**：①`media-extract` 的 `MEDIA_KEY_RE` 把 `ifa.src="…/t2player.html?url=https://…/x.m3u8"` 整条当候选（真 m3u8 在 `?url=` 里）⇒ 新增 `unwrapPlayerUrl`（**只在入口自身是网页扩展名 `.html/.htm/.php/…` 时解包** ⇒ AGE 的 `jx…/m3u8/?url=` 解析页口径**不动**）；②`/api/proxy` 仅凭 URL 含 `.m3u8` 就把 **HTML 页**逐行当分片改写（`…%3Chtml%3E…`）并以 `application/vnd.apple.mpegurl` 回传 ⇒ 新增 `hls.looksLikeHlsBody`（必须以 `#EXTM3U` 起头），不通过则**原样回传** | 见 logs | `#346`/`#386` |
| **`#432`**④ 阅读页滚动异常 | 用户报「热文文章页**两条滚动条乱跳、无法滚动**」「其他正文页内容很长但鼠标在内容区滚不动、必须在内容区与滚动条之间的窄带才能滚」。**两条根因**：①阅读浮层 `.se-mask` 是 `fixed inset:0`，但**背后长页面的窗口滚动条没锁** ⇒ 「界面滚动条 + 阅读页滚动条」并排（`.se-panel` 宽 `min(920px,100%)`，窄窗口下几乎贴满）⇒ 新增打开即锁 `documentElement/body` 的 `overflow`（记原值、关闭/卸载还原）；②正文 iframe 是 `sandbox` 不透明 origin 的**独立文档**，滚轮**不跨文档**链到外层 `.se-body`，而壳层没有滚轮桥 ⇒ 新增 `buildWheelBridge`（非 passive；先按滚动链语义判「目标链上有没有可滚祖先」，有则不介入）+ 父页 `yueduWheel → .se-body.scrollBy`；顺带把高度回报改成 `max(documentElement, body).scrollHeight` 并补 `resize` | 见 logs | `#251`/`#308` |
| **`#431`**（更正） | 上一批我判「域名白名单判据 = **TLS SNI**，客户端无解」**结论作废**：实测 `cn8.x-91short.com` 裸请求 502 但**带 `Cookie: language=zh` 即 200**（该 502 自带 `Set-Cookie: language=zh`）⇒ 是**反爬 Cookie 门**，不是 SNI 白名单；源的 `enabledCookieJar:true` 正好让列表能出 | 见 logs | `#431` |

## AP. 2026-10-13（第四十五批）：`#433` 用户复测后的二次修复（HTML 正文改 iframe 定高自滚）

> 逐日过程见 `../logs/agent-changelog-2026-10-13.md` 的「第四十五批」。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#433`**① 热文文章页跳顶/滚动条闪烁/滚不动 | 真因：不透明 origin 的 iframe 里 **`vh`/`dvh` = iframe 自己的高度**，而该源正文 CSS 大量用它（`min-height:60vh`、`.cpop{max-height:90vh}`、`.cpop-list{overflow-y:auto}`…）⇒ 与「父页按 `scrollHeight` 设 iframe 高」**互为因果**：高度变 ⇒ 60vh 变 ⇒ scrollHeight 变 ⇒ 父页 `scrollTop` 被反复钳位（跳顶）+ 内层 `overflow:auto` 区块滚动条时隐时现。处置：**HTML 正文 iframe 定高自滚**（`.se-body.se-html` flex 列 + `.rd-html-frame{flex:1;min-height:0}`），**删 `htmlFrameH` 与高度回报 `REPORT`**（唯一消费方即阅读器，不留死代码） | 见 logs | `#308`/`#251` |
| **`#433`**② 滚轮桥加固 | 新形态下「能滚的是 iframe 视口」，故桥改成：① 先判 `document.scrollingElement` **能否滚**（**不看 `overflowY`** —— Chrome 里计算值是 `visible` 但视口确实在滚），能滚就不转发；② 再走目标链上的内层容器；③ `clientHeight<=0` 的「假滚动条」不算可滚祖先。锁 8/8 | 见 logs | `#432` |
| **`#433`**③ 「推荐订阅 → 暂无推荐合集」 | **需登录**（非缺陷）：`GET /newapi/subscribeCollection/list.json` 实测返 `{"msg":"需要先登录哦～","code":401}`（带不带头一样）⇒ `guessLikeList` 空 ⇒ 源码 `Host.toast('暂无推荐合集')`。源自带说明亦写明「未登录…个性化内容无法显示」⇒ 走「登录界面 → 添加令牌」 | 见 logs | `#432` |
| **`#433`**④ 启动页「搜索无反应」 | 该源 `startJs` 里搜索按钮三行**全是注释**（`// searchBtn.addEventListener('click', …Host.open('search'))`），`startHtml` 的 `#searchBtn` 还写着 `display:none` ⇒ 作者已停用（非本仓缺陷）。**应用级搜索不受影响**：`newsearch/post.json` 带 `deviceid` 实测 20 条 | 见 logs | `#432` |
| **`#432`**①（补）源侧补丁落盘 | 用户授权后执行幂等脚本 ⇒ `data/sources/book-482/https___www.lofter.com.json` 7/7 补 `deviceid`（备份 `.bak7`） | 源侧 | `#415` |

## AQ. 2026-10-13（第四十六批）：`#434` 发现页卡片按钮 · RSS 描述净化 · 入架即缓存 · RSS 封面解密 · 91视频全黑查证

> 逐日过程见 `../logs/agent-changelog-2026-10-13.md` 的「第四十六批」。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#434`**① 发现页**列表布局**封面浮层按钮 | 用户：列表布局的「打开」/「详情·阅读/播放」按钮**也应浮到封面底部**（多按钮**上下排**：上「详情」下「阅读/播放」），且**鼠标移入整张卡片**即浮现（列表封面仅 84×126，移入封面太难点中）；**多列/横屏保持「移入封面才浮现」**。实现：列表卡片 `CoverImage` 外包 `.cover-wrap`（定位上下文）+ 复用同一套 `.cover-actions`（`flex-direction:column`、内边距/间距收紧、solo 居中且不拉伸）；触发面改 `.item-card:hover`（多列/横屏的 `.pcard:hover` 一行未动）。顺带把列表按钮文案对齐多列（`kind==='video'` ⇒ 「播放」） | 见 logs | `#184`/`#366` |
| **`#434`**② RSS 卡片描述漏 HTML/注释 | 用户：「卡片把 `<p>`、`<!-- 关闭阅读新版的放大功能… -->` 这类源注释漏在描述里」。根因 = **`engine-rss` 的卡片 `summary` 直接取 `description` 原文**，而 legado 引擎列表项早有 `summary: formatIntro(...)`（Legado `BookList.kt` 的 `HtmlFormatter.formatIntro`）⇒ 两边口径不一致。修：`articleToItem` 的 `summary` 走 core `formatIntro`（剥标签 + **去 HTML 注释** + 实体解码 + 块级标签还原换行）；**`payload.description` 仍保原 HTML**（正文 `content()` 要用它）。锁 116/116（新增「剥标签+去注释」与「payload 原样」两条断言） | 见 logs | `#308` |
| **`#434`**③ 入架即本地化详情/目录 | 用户：「从书架打开仍长时间加载详情/目录，怀疑没缓存」。**现状（如实答）**：详情/目录本地化在 IndexedDB `yuedu-offline/books`（`putBookMeta`），正文在 `chapters`；`openShelfBook`/`loadDetail` **本地命中即不联网**；20 章向后预取**早已实现**（`prefetchWindow` + `yuedu-precache-count`，默认 20，设置→阅读设置）。**缺口**：旧 `localizeNow` **只在「内存里已有目录」时才落盘** ⇒ 从卡片加入 / 详情加载失败时加入的书**永远没有本地目录**（用户实测「详情加载失败：NETWORK@request 连接超时 + 目录 0 章」正是此形态）。修：改成 `localizeBook`（内存有⇒零网络落盘；本地有⇒幂等跳过；**都没有⇒主动拉一次**再落盘），入架/转正即调；落盘后在读本书直接触发预取窗口 | 见 logs | `#330`/`#308` |
| **`#434`**④ RSS 封面解密（方案 A） | 91视频封面是**密文**（`image` 是完整绝对 URL、`/api/proxy` 回 200，但 magic `b5fe2522…` ≠ JPEG）：站点用 `PicWorker.js` 客户端 AES 解密，而 **`decodeImage` 只有 engine-legado 有** ⇒ `hub.decodeImage` 对 RSS 恒 null ⇒ 代理原样回传密文 ⇒ 卡片无封面。修（**方案 A**）：把 `decodeImage` 移植到 **engine-rss**（`result` 用 `asImageStreamResult` = InputStream 语义；失败/非字节 ⇒ null 回原图 + `warnOnce` 留痕），并把上游字段 **`coverDecodeJs`** 补进 `RssSourceRule`／`compileRssSource`（源侧工坊的 RSS「基本」页**早有该输入框**）。锁 +2（恒等规则返回原字节；未声明/抛错/返回字符串 ⇒ null）。 另**真机端到端验过源侧规则**（raw 密文 + AES-128-ECB/NoPadding + key Jui7X#cdleN^3eZb ⇒ 解出 GIF89a，204352B）：java.createSymmetricCrypto('AES/ECB/NoPadding','Jui7X#cdleN^3eZb').decrypt(result.readAllBytes())；按约定**由用户**贴进源（工坊 RSS『基本』→ 封面解密 JS）。 | 见 logs | `#346`/`#313` |
| **`#434`**⑤ 91视频「播放器全黑」= **非沙箱问题**（查证） | 真机 CDP 实测（`.tmp-432/probe-434-cdp.mjs`，本机 Chromium + 真站点）：把站点播放器页**按本仓同款结构**嵌进去（`sandbox="allow-scripts allow-forms allow-popups"` + `referrerpolicy="no-referrer"` 的 srcdoc → 嵌套 iframe → `t2player.html?url=…m3u8`）⇒ 播放器**正常起播**：`Hls.isSupported()=true`、`video.readyState=4`、`currentTime` 持续前进、`error=null`（MSE/blob）。**排除三条**：沙箱不给 `allow-same-origin` **不影响**（MSE 在沙箱里可用）；`no-referrer` **不影响**（带与不带 Referer 页面字节相同、均能播）；CORS/防盗链 **无碍**（m3u8 与 AES key、分片均 `ACAO:*`，且 key 是**根相对** `/keys/…` ⇒ 经 `/api/proxy` 会被 `rewriteHlsPlaylist` 补成绝对地址）。**另查明**：播放器页**必须被 iframe 内嵌**——顶层直开会 302 到 `https://qzone.qq.com/404.html`（站内反抓）。⇒ 页内播放器黑屏**非本仓沙箱导致**，与 20 章预取无关；页面自播不通时走**嗅探**（`#432` 已修「包裹直链 → 真 m3u8」解包） | 见 logs | `#352`/`#432` |

## AR. 2026-10-13（第四十七批）：`#435` 列表卡片按钮/描述净化 · 代理文档两道修补（91视频全黑根因）

> 逐日过程见 `../logs/agent-changelog-2026-10-13.md` 的「第四十七批」。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#435`**① 列表布局「按钮被撑离封面」 | 用户实测（图 2）：卡片变高时按钮跑到**卡片底部**而不是封面底部。根因：`.item-card` 是 flex 行、默认 `align-items: stretch` ⇒ 新加的 `.cover-wrap` 被**拉伸到整张卡片高度**（简介越长越高）⇒ 浮层 `bottom:0` 落在卡片底。修：`.item-card .cover-wrap { align-self: flex-start }`（高度回到内容 = 封面 126px） | 见 logs | `#434` |
| **`#435`**② 卡片暴露非简介信息（CSS / `</p>`） | 用户实测（图 3「影视聚合(资源站)」）。**两处根因**：① `engine-rss` 上轮只净化了 `summary`，**`subtitle`（= `rulePubDate`）没净化** —— 而该源 pubDate 规则**尾部直接拼 `{{$.vod_content}}`**（= 整页简介 HTML）⇒ 卡片第二行漏出整篇 HTML；② core `formatText` 是**逐字对齐上游**的移植，而上游只删 `<style>`/`<script>` 的**标签**、**块内文本原样留下** ⇒ CSS 源码当正文显示。修：`articleToItem` 的 `summary`/`subtitle` 统一走 `cleanCardText`（`formatIntro`）；`formatText` 前插 `STYLE_BLOCK_RE`/`SCRIPT_BLOCK_RE` **整段删块内容**（★ 刻意偏离上游，与引擎侧 `parser/html-text.ts` 的 `stripTags` 口径对齐）。`payload.description/pubDate` 仍保原 HTML（正文要用） | 见 logs | `#434`/`#308` |
| **`#435`**③ `/api/proxy`：非图片响应不得跑封面解密 | 用户日志：`[rss] 封面解密失败 … src=https://ha2…/t2player.html?url=…m3u8 | error:1C80006B:Provider routines::wrong final block length`。根因：**播放器页 URL 也经代理取**（响应 `text/html`），而旧守卫只排除 `audio|video` ⇒ 把整页 HTML 当密文喂给 `coverDecodeJs`。修：守卫改成「明确是文本/标记/媒体流（`text/*`、`json`、`xml`、`javascript`、`xhtml`、`mpegurl`）一律跳过」；⚠️ **不能**用 `/^image\//` 白名单（很多源封面是 `application/octet-stream`，见 `utils/img.ts` 头注） | 见 logs | `#434` |
| **`#435`**④ **91视频「播放器全黑」根因 + 修法**（真机 CDP 双组对照） | 根因：正文里的 `<iframe src>` 被壳层资源桥换成 `/api/proxy?u=…`（`#363`），于是**站点播放器页的文档 URL 变成我们的代理地址**，而该页两个假设全被破坏：① `<script src="hls7.min.js">`、`<link href="./plyr2.css?1.0.2">` 是**相对路径** ⇒ 解析到本服务 ⇒ 404 ⇒ `Hls` undefined ⇒ 页面 `if (Hls.isSupported())` 抛错 ⇒ **video 永远没有源**；② 页内 `getQueryVariable("url")` 读的是 `window.location.search`（= 我们的 `?u=<编码整串>`）⇒ 取不到播放地址。修法（新增 `apps/server/src/proxy-doc.ts`，代理回传 **HTML 文档**时注入）：`<base href="上游URL">` + `history.replaceState(…, location.origin+location.pathname+上游 search)`。⚠️ 坑：`replaceState` 的相对地址按**文档 base URL** 解析，而 `<base>` 刚被指到上游 ⇒ 写成相对路径会变成跨源 `SecurityError`（静默失效，症状与没注入一样）⇒ 必须拼绝对的同源地址。实测（同一真播放器页，两组同页对照）：**未修** `hls: "undefined"`、`video.readyState=0`（黑屏）；**已修** `hls: "function"`、`readyState=4`、`currentTime=16.2s` 正常播放 | 见 logs | `#432`/`#363` |
| **`#435`**⑤ 书架同名书（**查证，未改代码**） | 用户问「书架可以加入同名书籍？」。**本项目**：identity = `itemKey(sourceId, payload)` = `sourceId\0(bookUrl|vod:id|url|payload)`（`reader.ts:265`），即 Legado `Book.bookUrl` 主键的等价物；同名**不同源** ⇒ 两行（注释里记着「早期用书名当键 ⇒ 同名书互相覆盖进度」的教训）。**上游 Legado**：`Book.kt:41-43` `@PrimaryKey bookUrl`、`equals/hashCode` 基于 bookUrl（`:134/:140`）、`Book.save()` 用 `has(bookUrl)` 决定 insert/update（`:467-473`）⇒ **同名不同源 = 两行是上游既定行为**。唯一多出的一步：`BookInfoViewModel.addToBookshelf:545` 用 `bookDao.getBook(name, author)`（`BookDao.kt:125` `WHERE name = :name and author = :author`）把**同名同作者**已有书的 `durChapterIndex/durChapterPos/durChapterTitle` **搬过来**（进度继承，仍插新行）—— 本仓**没有**这条。用户实际痛点是「第一次加载详情/目录失败」（`#434` 已修） | — | `#141`/`#434` |

## AS. 2026-10-13（第四十八批）：`#436` 同名同作者继承进度 · `#437` 启动页四修（千白羽论坛）

> 逐日过程见 `../logs/agent-changelog-2026-10-13.md` 的「第四十八批」。用户四条报障都落在**同一个源的启动页**（`startHtml` 4.3KB + `startJs` **247KB** + `startStyle` 34KB = 作者自写的「迷你 App」）。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#436`** 同名同作者继承进度 | 用户点名要补。上游 `BookInfoViewModel.addToBookshelf:545` 用 `BookDao.kt:125` 的 `getBook(name, author)` 把**同名同作者**已有书的 `durChapterIndex/durChapterPos/durChapterTitle` 搬过来（**仍插新行** —— 主键是 `bookUrl`，同名不同源两行是既有语义，见 `#435`⑤）。本仓新增 `inheritProgressByNameAuthor()`，在 `toggleShelf`/`addToShelf` 的新建行分支调用；⚠️ **只在目标行还没有进度时**继承（本仓有上游没有的「观影历史行转正」路径，那种行自带进度）。真正起作用的是 `resolveProgressIdx` 的 `lastIdx` 兜底与 UI 的 `title`（`lastChapter.payload` 是源相关的，换源对不上） | 见 logs | `#435` |
| **`#437`**① 启动页帖子/链接「点击无响应」 | 作者 `x8Open()` = `java.startBrowser(url,title)`（其注释：「所有外链一律走**内置浏览器** … 绝对禁止回退到 window.open / location.href」）⇒ 宿主原来调 `window.open`，而动作是经 `postMessage` 回传的、**用户手势已丢** ⇒ 被弹窗拦截静默吃掉。修：DiscoverView 挂 `InAppBrowser`（与登录/POST 半边同一组件），`openUrl|startBrowser` 都开**应用内浏览器** | 见 logs | `#392`/`#418` |
| **`#437`**② 小说站详情/目录/正文**乱码** | 真因：`/api/proxy` 回传的 body 是 core http **已解码**的 JS 串（`net/index.ts:550-569`：① Content-Type charset → ② `<meta charset>` → ③ UTF-8），再按 UTF-8 编码；却**原样透传上游的 `charset=gb2312`** ⇒ 客户端（沙箱页 `java.ajax`/`fetch`、任何 iframe 文档）把 **UTF-8 字节按 GBK 解**。实测：UTF-8 的「千白羽的小说站」被按 GBK 解成「鍗冪櫧缇界殑灏忚」。修：文本类响应的 content-type **统一改写为 `charset=utf-8`**（图片/清单/二进制不动） | 见 logs | `#418` |
| **`#437`**③ 启动页书架「重开源就空」 | 作者 `pput/pget`：「`java.put` 仅随书源导出用，**localStorage 才是跨重进真正持久的层**」；而沙箱 iframe 不透明 origin ⇒ 真 `localStorage` 抛异常 ⇒ 垫片只能内存态 ⇒ 重开源即清空。修：存储垫片加**按源快照 + 回写**（`buildStorageShim({snapshot,key})`：宿主把上次快照同步灌入、写入侧防抖 400ms 经 `yueduStartStorage` 回传落盘，DiscoverView 按 `yuedu.startpage.v1.<sid>` 存）；`window.__yueduKV` 让 `java.put/get`、`source.get/put`、`localStorage` 走**同一份**存储（不分裂） | 见 logs | `#364` |
| **`#437`**④ 启动页 `java.ajax` 能力缺口 | 作者依赖 Legado 的 AnalyzeUrl 两件事，垫片都没有：① `,{"charset":"gbk"}`（中文老站：`x8Gbk` 明写「显式 charset 让 legado 网络栈解码」）② `,{"type":"hex"}` + `java.bytesToStr(java.hexDecodeToByteArray(hex),'gbk')` 兜底；另外 `java.ajax(u, optionsJson)` 的**第 2 参数**（POST/体/头）此前被忽略。修：垫片支持第 2 参数与 `charset`/`type`（透传 `&cs=`/`&ty=hex` 给代理）+ 补 `hexDecodeToByteArray`/`bytesToStr`/`window.ajaxAwait`；**服务端** `/api/proxy` 新增 `&cs=`（按指定字符集解，同步 XHR 规范不允许设 responseType ⇒ 只能服务端解）与 `&ty=hex`（回原始字节 hex，对齐 `AnalyzeUrl.kt:461-463`） | 见 logs | `#418` |
| **`#437`**⑤ 导航条尾部**被遮挡、拖不出来** | 作者 `.subs`/`.tabs` 是移动端写法（`overflow-x:auto` + `::-webkit-scrollbar{display:none}` + `-webkit-overflow-scrolling:touch`）⇒ 桌面既没触摸又没滚动条，后面的分类永远看不到。两种修法（换行/拖动）里选**不改作者布局**的那种：滚轮纵向→该容器横向（滚到头自动放行）+ 按住鼠标拖动（4px 阈值内不算拖动 ⇒ 点击不受影响）。加在既有 `buildWheelBridge` 里（两个壳共用） | 见 logs | `#432` |

## AT. 2026-10-13（第四十九批）：`#438` 影视聚合嗅探候选 · 启动页帖子点击 · 91吃瓜正文/封面

> 逐日过程见 `../logs/agent-changelog-2026-10-13.md` 的「第四十九批」。用户报障 4 条（RSS 三个源）。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#438`**① 「影视聚合」嗅探又坏（播放 `networkError/manifestParsingError` + 选集只 1 集） | 真因：该源 `ruleDescription` 是整页 hls.js 播放器，`vod_play_url`（形态「集名$直链#集名$直链#…」）被原样填进正文 `<script>`（`tplPlayUrl.innerHTML = `集名$url#…``）。`collectMediaCandidates` 的**裸 URL 扫描**字符类只排除空白/引号/尖括号/反斜杠 ⇒ 把**整张选集列表**当一个 URL 抓走（候选尾还带着模板反引号）⇒ ① 喂 hls.js 必然 `networkError/manifestParsingError`；② 选集列表塌成 **1 条**。修：裸扫**止步于 `#` 与反引号**（`[^\s"'<>\\#`]`）⇒ 匹配只从 `https://` 起、每条直链各自成候选、集名被自然跳过（离线复现脚本 `.tmp-432/probe-438-ysjh.mts`） | 见 logs | `#430` |
| **`#438`**② 千白羽论坛启动页「帖子点击无响应」 | 补 `#437`① 的**真根因**：`buildHtmlDoc` 对**所有**文档（含启动页）都注入导航桥 `buildNavBridge`，它在**捕获阶段** `preventDefault + stopPropagation` 并把跳转 `postMessage({yueduNav})`；而此前只有 ReaderOverlay/InAppBrowser 的监听器消费它 —— 发现页**不接** ⇒ 点帖子被桥吞掉、宿主零动作。作者自己的 `x8TrapInit` 又**故意**排除主体列表容器（`x8InScope` 白名单只有侧栏/详情/导航）⇒ 两边都不动。修：DiscoverView 的 `onStartJavaMessage` 接 `yueduNav`（`http` ⇒ 应用内浏览器；`legado:` ⇒ 统一派发器 `dispatchSchemeImport`）；浏览器已开时不重复处理 | 见 logs | `#437` |
| **`#438`**③ 91吃瓜-视频「正文页未展示」 | 真因：`ruleContent = html.//blockquote/following-sibling::*[following-sibling::blockquote]` —— **`html.` 前缀本仓从不识别**（上游 jsoup 简写前缀只有 `children`/`class`/`tag`/`id`/`text`，见 `docs/archive/01-开发计划-snapshot-20260928.md` §5.7）⇒ 落到 CSS 分支 `select("html.//…")` **恒空**。实测取证：抓该站真实文章页跑引擎，同一条 XPath **去掉 `html.` 就出 1447 字**、带 `html.` 为 0 字。⚠️ 本批曾把它当「别名」兼容，**`#439` 已按用户拍板撤销**（源侧错误写法，不在内核兜底）；带标签的正文须走 **CSS `@html`** | 见 logs | `#414`/`#439` |
| **`#438`**④ 91吃瓜-视频「封面未解码」+ `ruleImage` 支持 `data:image` | 站点封面由页内 JS 设置（明文时 `loadBannerDirect('https://pic.hdhwqx.cn/…')`、加密时 `url("data:image/jpeg;base64,…")`），静态 HTML 里 `.blog-background` **没有 style** ⇒ 该源 `ruleImage`（`@style##url(…)##$1`）**抓不到值**（源侧要改规则：从其后 `<script>` 取/或配 `coverDecodeJs`）。`data:image` 一侧：本仓 `resolveUrl`（`packages/core/src/net/url-resolve`）与前端 `imgSrc`（`apps/web/src/utils/img.ts:75`）**早已原样放行**，`ruleImage` 返回 `data:image/…` 不会被当相对地址补全 —— 已加锁（engine-rss `#438` 两条测试） | 见 logs | `#434` |

## AU. 2026-10-13（第五十批）：`#439` 代理文本字符集（乱码真因）· 影视聚合选集 · 91吃瓜封面源规则 · 撤销 `html.` 别名

> 逐日过程见 `../logs/agent-changelog-2026-10-13-2.md` 的「第五十批」。用户复测后三条不满 + 一条授权。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#439`**① 千白羽小说站**整页 `����`**（用户：已多次重启 + 已重打产物，仍乱码） | **真因是代码缺陷，不是「服务端没重启」**：`/api/proxy` 取的是**原始字节**（`responseType:'arraybuffer'`，为图片解密/`ty=hex`/HLS 重写服务）⇒ core 的「按 charset 解码」文本分支**根本不执行**；而 `#435` 的 HTML 文档修补写成 `buf.toString('utf8')` ⇒ **GBK 字节被按 UTF-8 解**（每个汉字变 U+FFFD `�`），再回写 + `#437` 声明 `charset=utf-8` ⇒ 不可逆损坏。实测（真站）：`content-type: text/html`（**无 charset**）+ `<meta http-equiv=… charset=gbk>`；旧路径 `buf.toString('utf8')` → `ǧ�����С˵վ`，新路径 → `千白羽的小说站_书友最值得收藏的网络小说阅读网` ✓。修：新增 core `net/charset.ts`（`detectResponseCharset`/`decodeBytes`/`decodeText`，**唯一实现**；`net/index.ts` 文本分支同步改为调用它）；`/api/proxy` 文本类响应**先按上游字符集解码**（① `&cs=` ② 头 ③ meta ④ utf-8）再做字符串处理，最后统一 UTF-8 回传（`&cs=` 由「文档说会解、实际没解」变为**真会解**）。锁 5 条（core `charset.test.ts`） | 见 logs | `#437`/`#435` |
| **`#439`**② 影视聚合「单集嗅探已成功，需嗅探播放列表」 | `#438` 已把 `vod_play_url` 拆成候选（`media.url`=第1集、`alternatives`=第2…N集），但前端只把它当**兜底播放链**。修：`ReaderOverlay.openSniffPlayer` 把备选**提升为可点选集** —— 判据**只落在「单章会话」**（`chapters.length ≤ 1` ∧ 与主候选**同 origin**）⇒ AGE「当前 tab 多集」与书源类「目录即选集」两条既有能力**一行未改**。用户 ASK「为什么有时多集、有时单集」：多集来自 **LIVE 观察桥**（页面 DOM 里的集元素/媒体元素），单集来自**静态快照**（页面把集列表放在 JS 里、DOM 无 URL 属性 —— 如 MacCMS 播放页只有 `data-index`） | 见 logs | `#438`/`#430` |
| **`#439`**③ 91吃瓜封面（用户**本次授权改源**） | 真因：封面由页内 JS 设置（`loadBannerDirect('https://pic…')`），`.blog-background` **没有 style** ⇒ 原 `ruleImage = .blog-background@style##url(…)##$1` 恒空。改源（`data/imported-sources.json`，备份 `.bak7`）：`ruleImage = .post-card script@text##loadBannerDirect[\s\S]*?(['"])(https?:[^'"]+)\1[\s\S]*##$2` —— 真站实测取出 `https://pic.hdhwqx.cn/…jpeg` ✓（踩坑：模式里 `\(`、`'…'` 会让 `##` 边界扫描器误判 ⇒ 改用 `(['"])…\1` 形态） | 见 logs | `#438` |
| **`#439`**④ 撤销 `html.` 非标准前缀（用户拍板） | `html.//…` 不是规则模式 ⇒ 本仓**不再**做别名兼容（`detectMode` 复原）；带标签的正文须用 **CSS `@html`**（实测 `.post-content@html` 出 14489 字且含标签）。另答「`//…@html` 呢？」：**不是**上游写法（语料 0 例），本仓 XPath 后端直接 `XPathException: Unparsed tokens: @ html`；「正文不带标签」也**不是净化**所致 —— XPath 列表型默认只取**文本** | 见 logs | `#438` |

## AV. 2026-10-13（第五十一批）：`#440` MacCMS 多线路候选 · 启动页同站→阅读页 · 选集滚动定位 · 91吃瓜正文 `<js>`

> 逐日过程见 `../logs/agent-changelog-2026-10-13-2.md` 的「第五十一批」。用户复测三条（其中一条是产品口径纠正 + 一条授权改源）。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#440`**① 影视聚合「第一集播放失败：播放列表取不到：HTTP 404」（其余集正常） | 真因（**真机实测 4 家 MacCMS API**：subocj / guangsuapi / hhzyapi / hongniuzy2）：`vod_play_url` 是 `线路1集列表$$$线路2集列表` —— 线路 1 的每集是**播放页**（`/play/xxx`，无扩展名），线路 2 才是 `.m3u8`；`$$$` 是**线路分隔符且不含 `#`** ⇒ `#438` 只排除 `#` 时，第一个 `https://`（第 1 集）会一路吃到 `$$$第1集$` 再吞进线路 2 的 `https://…/index.m3u8` ⇒ 候选[0] 是坏地址 ⇒ 代理请求必 404；第 2 集起在第一个 `#` 之后 ⇒ 地址干净 ⇒ 能播（**用户症状逐字复现**）。修：裸扫**同时止步于 `$`** ⇒ 候选 = 干净的各集 `.m3u8`（四家实测均为 `…/index.m3u8`）。锁 1 条 | 见 logs | `#438` |
| **`#440`**② 启动页「点其它链接」不该一律开内置浏览器（用户：「源规则做的界面优化就没有意义了」） | 用户要「像书籍那样页内打开 / 或用阅读页打开」。⚠️ **页内打开做不到**：启动页是**不透明 origin 的沙箱 iframe**（无 `allow-same-origin`）⇒ 自己导航异站会**没 Cookie、无同源**，多数站点直接拒；「书籍能页内打开」是**作者自己的 JS** 在页内自绘（那条路不经过我们）。改**分流**：**同站**（当前源站点，含子域）⇒ `reader.readFirstDirect`（与启动页 `java.open('rss')`、卡片点文章**同一条通路** ⇒ `ruleContent` / `style` / 净化全生效）；**异站**（网址导航 / 源仓库 / 更新页）⇒ 保留应用内浏览器（源规则对别站无意义，且这类页的「导入书源」按钮必须内置才点得动） | 见 logs | `#437`/`#438` |
| **`#440`**③ 选集列表「滚动条向上跳动、第 1 集被筛选框遮住」 | 真因：`scrollListToCurrent()` 用 `cur.offsetTop`，而 `.pl-list-body` 是 `position: static` ⇒ `offsetParent` 跳到外层 `.pl-list`（`position:absolute`）⇒ offsetTop 多算「标题行 + 筛选行」≈80px ⇒ 每次定位都**向上多滚 ~80px**（越靠前的集越明显）。修：`.pl-list-body { position: relative }` —— 自己当定位祖先，offsetTop 与 scrollTop 回到**同一坐标系**，居中公式才成立 | 见 logs | `#432` |
| **`#440`**④ 91吃瓜正文规则（用户**授权改源**并指定形态） | 用户给出结构 `div#post > article > div.post-content`，要「两个 `<blockquote>` 之间所有同级元素的**完整 HTML**」，用 `<js></js>`。改源（`data/imported-sources.json`，备份 `.bak8`）：`<js>` 内 `org.jsoup.Jsoup.parse(result).select('#post article .post-content > *')` 遍历直接子元素、收集夹在两个 blockquote 之间的 `outerHtml()`。真站实测：**5233 字**、含 `<p>/<img>/<table>` 全标签（对照 `.post-content@html` = 14457 字但含顶部/底部广告块）。注：`>` 子代选择器**整串**写（`#post article .post-content > *`）在本仓 CSS 后端可用（以 `>` 开头则不可） | 见 logs | `#439` |

## AW. 2026-10-13（第五十二批）：`#441` 总集数按线路 · RSS 选集判据 · 内联 `data:image` 解密

> 逐日过程见 `../logs/agent-changelog-2026-10-13-2.md` 的「第五十二批」。用户复测四条（含一条 ASK）。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#441`**① 影视详情页「总集数」把两条线路累加（各 185 集 ⇒ 显示 370 集） | 真因：`VDetailOverlay` 两处「总集数」都写 `episodes.length`（= `detail.chapters.length`，**全部线路之和**），而线路 chip 与筛选框占位用的是**当前线路**（`curLine.episodes.length`）⇒ 同一屏里 370 / 185 并存。用户并指出**各线路集数可以不同**（a 线 7 集、b 线更新快 8 集）⇒ 累加值不是任何线路的集数。修：两处改用 `curLine?.episodes.length`（选集网格本就按当前线路渲染，未动） | 见 logs | `#440` |
| **`#441`**② RSS「影视聚合」嗅探集数与页面不符（页面 12 集 / 嗅探 11 集；另一条 12 集只嗅到 2 集） | 「只嗅 2 集」真因：`#439` 的选集提升判据是「**单章会话**（`chapters.length ≤ 1`）」，而该会话详情给了 **2 章** ⇒ 判据为假 ⇒ 选集 = 那 2 章。修：判据换成 **`r.rssArticle`**（会话是 RSS/WebView 型正文）—— 与有几章无关；**书源类「目录即选集」仍为假**（`rssArticle` 只有直达阅读/网页型会话才置位）；AGE 走 LIVE 桥（优先级更高）且其章级 media 无同源备选 ⇒ 同样不受影响。⚠️「11 vs 12」属**线路集数差异**（真机实测 4 家 MacCMS：候选数 == 该源 `*m3u8` 线路的集数），不是漏嗅 | 见 logs | `#440`/`#439` |
| **`#441`**③ 91视频封面未加载 / 正文图片未加载（`src=data:image/jpeg;base64,<密文>`） | 该源 `coverDecodeJs = java.createSymmetricCrypto('AES/ECB/NoPadding',…).decrypt(result.readAllBytes())`；密文是**内联** data URL ⇒ 走不到 `/api/proxy`（它只认 http）⇒ 浏览器直连渲染密文 = 裂图。修：① 服务端 `/api/proxy` 新增 `data:image/…` 分支（base64 → 字节 → 复用 `hub.decodeImage`（**同一条解密实现**）→ 魔数纠型 → 回图；源无规则 ⇒ 原样回传）；② `imgSrc`：`data:image` **带 sourceId** 时走代理（无源上下文的内联图不动）；③ 壳层 RES 桥：`data:image` 带 SID ⇒ 改写成 `/api/proxy`（体积上限 200KB）。锁：web +5 | 见 logs | `#434`/`#435` |
| **ASK** 嗅探切入点 / 应否优先对「处理过的正文」嗅探 | 答：**两条通路并用** —— ①**静态快照**：引擎 `mediaFromRaw` 跑在**源规则处理后的正文 HTML** 上（正是用户说的「处理过的页面数据」，`ruleContent` 模板已填好的 `vod_play_url` 也在其中）⇒ 产出 `media.url + alternatives`；②**LIVE 观察桥**：沙箱 iframe 内的**运行时 DOM**（站点脚本动态挂载的媒体/集元素）⇒ 产出 `liveSniff`。前端**优先 LIVE**（实时）→ NAV 快照 → 章级 media。即「优先处理过的正文」已成立；集数差异源于两种**粒度不同**（见 ②） | — | `#376` |

## AX. 2026-10-13（第五十三批）：`#442` 桥认「未知 `data-*` 里的真图」（91 系列随机名懒加载）

> 逐日过程见 `../logs/agent-changelog-2026-10-13-2.md` 的「第五十三批」。用户：`#441` 的 ① ② 结案；报 91 系列**封面与正文图片都未加载**。

| 编号 | 一句话 | 提交号 | 回到主线 |
|---|---|---|---|
| **`#442`** 正文图片一直显示**灰色水印占位图**（用户截图：正文里整块灰底 + 站点水印，内容文字正常） | 真因（**真站取证**，91 系列 `2.bsjtdrxk.cc/archives/…`）：正文图片是 `<img src="/usr/plugins/tbxw/zw.png" data-xuid="1" data-xkrkllgl="https://pic.hdhwqx.cn/upload_01/xiao/…jpeg">` —— 真图在**防爬随机命名**的 `data-*` 里，`src` 只是占位图（实测 `zw.png` 其实是一张 JPEG 占位图 ⇒ **你看到的就是它**）。我们 RES 桥只改写 `src` + 已知 4 个懒加载名（`data-original`/`data-src`/`data-lazy`/`data-echo`）⇒ 真图**从不被加载**。修（**判据代替名单**，名字会换不能写死）：`<img>` 上**未知的** `data-*`、其值 `http(s)` 且像图片（扩展名或 `/upload`）⇒ ① 该属性写回代理；② `src` 是**占位/相对**时**把真图提升为 `src`**。⚠️ 已知懒加载名**不动 src**（24 系列靠站点 lazyload 自己换，`#345` 的教训）。锁 web +3 | 见 logs | `#345` |
| **附：真图在 CDN 上是密文**（这决定了「提升为 src 之后能不能显示」） | 实测 `pic.hdhwqx.cn/…jpeg`：200 / 60800B / `binary/octet-stream` / 头 16 字节**非任何图片魔数** / 长度 %16==0 / **两张不同图首块字节相同** ⇒ **AES-ECB 密文**。站点用 `zzz.js` 里一段**混淆过**的 `decryptImage()`（`CryptoJS.AES` + 由 `_` 串 `String.fromCharCode(parseInt)` 拼出的 key/iv）在客户端解密后写成 `data:image/…`。⇒ 源侧必须有解密规则（RSS 只有 `coverDecodeJs` 一条通路，`engine-rss/src/engine.ts` 明写「上游 RSS 源只有封面一条解密通路」且**无视 isCover** ⇒ 有规则时**封面与正文图都会解**）。**91视频**已有规则（AES/ECB/NoPadding + `Jui7X#cdleN^3eZb`）；**91吃瓜没有** ⇒ 需补。密钥在混淆表的**旋转**之后才可解出（本轮未取到）—— 留账 **`#443`** | 见 logs | `#439` |

## AY. 2026-10-14~15（`#453`~`#462`，第五十五~六十九批）：常驻浏览器会话 · 工坊 JSON 保真 · 卡死看门狗

> 逐日过程见 `../logs/agent-changelog-2026-10-14.md` / `-2.md` / `-3.md` / `-4.md` / `../logs/agent-changelog-2026-10-15.md`。

| 批次 | 一句话 | 回到主线 |
|---|---|---|
| **`#444`~`#449`**（55~60） | 报文按 `e.source` 过滤（三宿主同缺陷类）· `.json` 一键导入 · 千白羽 4 按钮 · `java.downloadFile` · 同站交源规则 · 受控 `ajaxAwait` | `#443` |
| **`#450`~`#452`**（61~62，与 Legado 对齐） | 正文跳转 **http/https 默认放行**（源声明才拦）· 封面解密 `result=InputStream`（两端通用 `.decrypt(result)`）· 七猫 `ruleArticles` 明文守卫 · `@text` 在 `<script>` 上恒空 | `#449` |
| **`#453`~`#456`**（63，`D13`=**A+B**） | 服务端 CDP **常驻会话**（`browser-session.ts` + L3:常驻 + `sourceId` 契约 + `/api/sessions/*`）· 桌面 `WebContentsView` 常驻池 · 前端 `embedded-webview` + `InAppBrowser` view 模式 · **内嵌 view cookie 回传** | `#452` |
| **`#457`~`#459`**（64~66） | 源仓库导入回归（补丁只对真文档生效）· 发现页切分类超时（桌面桥同键串行 + 不抢 pinned view）· 渲染**专用后台 tab + 8s 预算** · 三浮层 **Esc 层级栈** · RSS 图集放开图高上限 | `#456` |
| **`#460`~`#462`**（67~69） | 工坊**新建源 JSON 保真**（RSS 类型/布尔 · legado 契约序 · `TYPED_FIELDS`）· **卡死看门狗**（独立线程心跳 ⇒ `[stall]` 落 cmd 与 `stall-report.log`）· **`YueDu-portable.exe` 打包清单修复**（漏 `lib-webview-pool.js` ⇒ 启动即崩）+ 打包清单锁 · dock「播放器页线路」写明（`D14`=A）· 离线判据补时间门槛（3 次 **且** ≥30s） | `#459` |

## AZ. 2026-10-15（`#463`/`#464`/`#467`，第七十一~七十二批）：toast/浮层口径 · 源 header 求值 core 单一实现 · RSS `@js:` 挪 worker 池

> 逐日过程见 `../logs/agent-changelog-2026-10-15-3.md`（卷 3，第七十一批）/ `-4.md`（卷 4，第七十二批）。

| 批次 | 一句话 | 回到主线 |
|---|---|---|
| **`#463②` + `#464`**（71） | toast 回**逐条弹** + 源脚本 toast 归 Android 底部通道（登录对话框不再混应用反馈）· V7 登录浮层去 `@click.self` + 补 Esc 层级 · **`java.upLoginData` 通道全链路**（core L1/worker/桩 ⇒ 引擎回传 ⇒ 前端 loadPlan 后二次回填；18AV「获取网址」真因①）· **`java.head/get/post` 坏地址必须抛**（对齐 `Jsoup.connect`；真因②）· 桌面**启动 splash**（`ensureServer` 前开窗 + `splashStep`，主窗 ready-to-show 关） | `#462` |
| **`#467` + `#463①`**（72） | **源 header 求值抽 core 唯一实现** `net/source-headers.ts`（`extractInlineJs` 形态判别 + 同步/异步求值 + 归一 + 落 `ctx.variables` 的 memo/防重入 + `prime`/`readStatic` 两路径）⇒ RSS env、legado `getSourceHeaders` **与主抓取 `resolveHeaders`（第四份副本）**、`/api/proxy`（修掉不认大写 `<JS>` 的漂移）全部删副本改共用 · **RSS `@js:` header prime 挪 hybrid worker 池**（V6 看门狗实测 47s 主线程阻塞治本）：`trackHeaderPrime` WeakMap 同 ctx 串行链 + `whenSourceHeadersPrimed`，`fetchText` 发请求前与两处渲染出口 await；失败也落空头 memo；worker 池不可用自动回落 L1 | `#464` |

## BB. 2026-10-16~10-17（`#479`/`#481`/`#483`/`#482`/`#480-a~c`/`#484`，第七十四~七十八批）

> 逐日过程见 `../logs/agent-changelog-2026-10-16-2.md`（含 138阅读网 CF 真站实测 / 内嵌验证窗 / 抽查回归 / 命名空间外提）。

| 批次 | 一句话 | 回到主线 |
|---|---|---|
| **`#472`** | **全量基线 700 源**（书源 600 / RSS 48 / CMS 52）· 两链 + 分段（100 源/实例）+ 按错误类聚合 + **站点侧源 CSV** | ✅ **已交付 10-16**（[结论页](baseline-472.md) · [明细](../archive/baseline-472-summary.md) · [CSV 263 行](../archive/baseline-472-site-side.csv)）：通 **235/700** · ★ **四轮量具口径修正**（见结论页 §四）· 并发 20 非超时主因 |
| **`#476`** | 服务卡 5s~71s：Windows 控制台 TTY **同步写阻塞主线程** | ✅ **已修**（`log-sink.ts` 日志卸到 worker + 落 `server.log`；回环事故与 `fs.writeSync` 见 changelog 10-16）· 副作用乱码 ⇒ `start-server.bat` 加 `chcp 65001` |
| **`#479`** | **CMS 分类黑名单（blackId）**：引擎按黑名单屏蔽获取的分类；规则工坊 CMS 源编辑页-**进阶 tab** 加入口；参考 `others/zyfun` 的黑名单逻辑 | ✅ **完成（10-16 43545ae）**：`blacklist`（数组/逗号串，兼容 zyfun `categories`）命中 type_id/type_name ⇒ home 分类 + category 卡片同步屏蔽；工坊进阶 tab 入口；单测 32/32 |
| **`#481`** | **引擎遇反爬自动转常驻会话渲染重放并回收 cookie**（用户 2026-10-16 拍板）：browse 撞反爬 ⇒ 自动用 CDP 常驻会话渲染重放，会话 cookie 回收进源 CookieJar —— 三件套从「登录工具」变「引擎能力」。接线点 = `makeContext` 的 ctx.http 包装层（与 `allowInsecureTls` 同手法，三引擎+worker 全覆盖） | ✅ **完成（10-16 43545ae）**：403/503 + WAF 特征页（cloudflare 挑战/人机验证/请开 JS）⇒ 常驻会话渲染重放 + pickLoginCookies 回收落 COOKIES_FILE；护栏 = 每 URL 10 分钟一次/上限 500/`YUEDU_ANTIBOT_REPLAY=0` 可关。**待真站实测**（需找一个 403 WAF 站观察重放日志）|；**10-17 增强**：判据放宽（403/503+弱特征 或 任意状态+CF 强特征）· 每URL 10 分钟去重 · catch 留痕（首版静默吞渲染失败=「点击无响应」真因之一）· 会话惰性 ⇒ acquire 拉有头 Chrome · `delayMs:6500` 同渲染内等 CF 跳转（分两次渲染无效，实测 39 字节空白页）· `activate:true` 渲染 tab 前台（后台 tab 被 Chrome 节流）· closeBlankTabs 收空白 tab。**实测：138阅读网 13txt.net 60 卡打通**（首渲 39 字节空白 → 修 delayMs 后自动过 CF）
| **`#483`** | **反爬重放「一次清关、后续静默」**（13txt.net 实测四处缺陷）：① cookie 恢复早于源注册 ⇒ 静默 false；② `makeCookieStore` 抓快照 ⇒ 回收的 cookie 用不上；③ 收尾关掉最后一个标签页 ⇒ Chromium 整只退出（反复弹窗真因）；④ 每 URL 都走 6.5s CF 等待 | ✅ **完成（10-17 1455857）**：① 挪到 `overlay.apply()` 后 + warn；② 惰性登记实时 map（单测 35/35 锁）；③ 恒留 ≥1 标签页 + 反节流三件套（⇒ 不必 activate）；④ 清关记忆 30min ⇒ `delayMs` 1200。**实测：第二次起 13.4s → 1.2~2.4s / 60 卡 / 不弹窗**。附带：CF 放行绑 UA+TLS 指纹 ⇒ 清关 cookie 救不了直连（见 logs 10-17）|
| **`#482`** | **Web 端内嵌验证窗**（用户 2026-10-17 口径：过 Cloudflare/验证码不要弹独立 Chrome，要在 Web 端内弹页面；`<iframe>` 被 CF 的 `X-Frame-Options` 拒 ⇒ 只能**服务端抓屏回传**。桌面端已有 `WebContentsView` 内嵌，**Web 纯浏览器端没有** | ✅ **完成（10-17 545cd61）**：**a** `verification.ts`（screencast 帧走 **SSE**（无 ws 依赖）+ `Input.*` 回灌 + 轮询前 3KB 判清关 + harvest）；**b** `VerificationOverlay.vue` + `verification-gate.ts`（按源去重）；**c** `/api/run` 带 `needVerification` ⇒ `runAction` 等浮层 ⇒ 自动重跑一次。★★ 不弹窗靠**启动参数** `--window-position=-3200,-2400`（CDP 常拿不到 `windowId` ⇒ 只靠它窗口真会弹）。实测（3885/13txt）：首帧 2.9s · 97KB/帧 · 输入 5 类全 200 · 回收 4 条含 `cf_clearance` · `offscreen=true`
| **`#480-a~c` + `#484`**（76~78） | 目录有界并发（7.2→4.07s）· 真批量 IPC（合批 32/批）· 抽查回归**无回归** · 命名空间外提（省 0.17ms/eval，未达 <0.6s ⇒ `#487`） | #480 |

## BC. 2026-10-17~10-18（`#492`~`#497`）：回滚批次登记 · 反爬来源取证 · 后台不弹窗 · 方向评估

> `#492`~`#494` 于 10-17 21:54 随批回滚（备份分支 `backup-before-rollback-2110` = 9d5889e，含 11297dc「有头 Chromium 不常驻」；想恢复随时 cherry-pick）。教训：架构级重构（换 Browser 拓扑）先给「开关+对照数据」再落地，不直接改默认路径。
> `#497` 详版见 [`direction-eval-2026-10-18.md`](../ref/direction-eval-2026-10-18.md)。本节同时收纳自 backlog §5 移入的 10-17 已结案条目。

| 编号 | 一句话 | 状态 |
|---|---|---|
| `#468`①②③ | 最大化正文窄+底部条带铺满 · AGE 播放器 iframe 高度 · RSS 正文窄条回归（`margin:auto` 补 `width:100%`） | ✅ 10-17 复测结案 |
| `#475` | 爱奇小说网 `-class.chapter@li` 目录（`-` 前导=倒序非排除） | ✅ 10-17 确认 |
| `#478` | 每源校验关键词（对齐 `getCheckKeyword`）：实现早在；复核 199 search 失败源 ⇒ 转好 42，仅 4 个归因关键词 ⇒ 分布：站点侧 59% · 能力 16% · 关键词 2% | ✅ 10-17 |
| `#484` | worker 命名空间常量外提（省 0.17ms/eval；剩余 IPC 大头归 `#487`） | ✅ 80f9aa7 |
| `#485` | live 文档体积回落（backlog 8702→<5000 · project-status 6014→<5000 · check:docs 超标 0） | ✅ 10-17 |
| `#486` | `#482` 真机 UI 验证 + 桌面端通路判据（桌面=WebContentsView 内嵌，Web=screencast 浮层，共用 cookie 回传端点） | ✅ 10-17 确认结案 |
| `#488` | `#482`/`#483` 真机缺陷修复：acquire 补 offscreen/pinned/bringToFront/url · 渲染不 activate · 验证窗 ready 门 | ✅ 10-17 977a1ae |
| `#489` | 验证/重放窗口用完即消失（兜底不 activate+`minimizeWindow`）· 目录未缓存云朵 · 非书架书 3 章预缓存 | ✅ 10-17 20d02c1 |
| `#490` | 反爬浏览器 3min 长 TTL 回收（`idleReapPinned`+antibot 续期）· 退出未进书架的书弹「是否加入书架」 | ✅ 10-17 3d02800 |
| `#492`~`#494` | 有头 Chromium 不常驻等（13:30 批）随 21:54 回滚抛弃 | 🗑 备份分支可恢复 |
| `#495` | 反爬触发来源留痕：`/api/run` 记 `lastClientOf`（上限 300）· antibot 撞 CF 打印触发来源（ua/ref=页面 URL）。修正错误结论：ShelfUpdater 曾被误判真凶，但书架无 13txt 书 ⇒ 不可能请求该源（教训：判触发者先验证它能否碰到该源） | ✅ 2a94b81，实测可用 |
| `#496` | 后台任务撞 WAF 不弹有头：`hub.run` external 加 `background` ⇒ `antibotReplay({background})` 服务端不起有头直接跳过；`ShelfUpdater.fetchDetail` 标 background | ✅ ce68233；**待真机确证**（冒烟轮未撞 CF） |
| `#497` | 方向评估：stall 实证归因（272 次/4 天全为主线程同步停摆；category 占 74%；37/246 源强留 L1 ⇒ 主因 = L1 `execFileSync(curl)`/`spawnSync` 家族；legado 对照 = `Dispatchers.IO`）· 重写评估 = **不重写**（结构级迭代）· 路线 P0~P4（L1 worker 化 / 拓扑+反检测+凭证 / AI 源医生 / 站点定制层）待拍板 | ✅ 10-18 |
## BD. 2026-10-19（`#522` / `#527` / `#528` / `#529` / `#531`）：P2-a 能力补齐 → 找书啦目录闭环

> 自 backlog §5 折叠移入（10-19）；逐批原文见 [`logs/`](../logs/)（`agent-changelog-2026-10-19-8~10.md`）。

| 编号 | 一句话 | 状态 |
|---|---|---|
| `#522` | **P2-a 能力补齐**（`Packages.org.jsoup` 10 源 + `io.legado…StrResponse` 4 源）：`Parser.unescapeEntities` 两侧（worker 走 `rpc('dom')` 回宿主 commons-text 表）· worker `StrResponse` · `makeStrResponse` 补 `statusCode()` · 路由放行 ⇒ **锁 L1 22→9**；回归锁 4/4 对拍。★ 教训：报告「两侧都没实现」被源码证伪 —— **实现早有、缺的是路由前缀表** | ✅ 10-19 |
| `#527` | 「开源阅读助手」材料实读（167 文件/24.9MB）⇒ 补 [`ref/p2-research-2026-10-19.md`](../ref/p2-research-2026-10-19.md)；P2-c 升级为「可执行规则 lint 表」· P2-a 扩到全 API 清单 | ✅ 10-19 |
| `#528` | org.jsoup 剩余 API（`select.Elements`+`add` · `Element.clone()` · `text(写)` · `child(i)` · `parseBodyFragment`）：两侧齐全（`clone`/`setText`/`child` 落 `JsoupDom` + worker `rpc('dom')`）⇒ 锁 L1 **9→8**（放行 找书啦）；回归锁 6/6 对拍 | ✅ 10-19 |
| `#529` | `org.jsoup.Jsoup.connect`（构建器 + `execute()` → `Response`）：两侧实现，传输**复用** `syncHttp`/`httpRpc` 同一条出口；`SyncHttpRequest.method` 放宽到 DELETE/PUT；坏地址抛同款 `Malformed URL` | ✅ 10-19 |
| `#531` | 找书啦·求书互助**目录 0 章**：真因 = worker 回流 `structuredClone` 必失败（`mkList` 元素包装方法是**可枚举函数**）⇒ 退化成 `String(v)`（`Elements.toString()` = 全表 outerHTML 拼接）⇒ N 元素塌成 1 字符串 + 阶段二 `result` 变纯字符串（`e.hasClass is not a function`）。修：worker 改送 `__desc` 描述符 + 宿主按 **nid** 重建活元素（`rehydrateWorkerJsoup`）；L1 桥面同补 `clone`/`child`/`attr`(写)/`text`(写)（第三处元素面）。真机 2 章 · URL 带 `#reply-403`；锁 3/3 + core 750/750 | ✅ 10-19 |

## BE. 2026-10-19（`#523` / `#530` / `#532`）：worker `document` 放行 · 能力全清单核对 · 七猫正文结案

> 自 backlog §5 折叠移入（10-19）。`#532` 顺带修掉 `#531` 遗留的一个 worker 引用错。

| 编号 | 一句话 | 状态 |
|---|---|---|
| `#523` | **worker 侧 `JavaImporter` + `document`**：补 worker `document`（只读 DOM facade：documentElement/body/head/title/getElementsByTagName/getElementById/querySelector(All) + 元素 property 面；活节点仍走 `rpc('dom')`）与 `window`（= 全局对象）；路由守卫由「文本暴匹配 `document.`」改为**成员白名单** ⇒ 实测**释放 7 源**（含 `java.ajax`，不再主线程同步阻塞）；锁 3/3 对拍 + core 753/753 | ✅ 10-19 |
| `#530` | **`pnpm check:caps` 扩到全 API 清单**：`check-capabilities.mjs` 增 `JAVA_API_LIST`（100 项，来源 IMA 开源阅读助手 `方法-JS扩展类.md`/`方法-加密解密.md`/`方法-登录检查JS.md`）+ `checkJavaApiCoverage()`；45 项缺失 API 逐条登记进 [`capability-inventory.md`](../live/capability-inventory.md) §3b（8 类处置与理由）⇒ 核对器 **100/100**（55 实现 + 45 登记） | ✅ 10-19 |
| `#532` | 七猫[官方]v3.9.61「山海经密码（全集）同名动漫原著」正文报「部分出版书籍 epub/zip 无法解密」：实证**不可复现**（bid=207157 全部 32 章均纯文本、0 PK；引擎链 `content` 正常返回 `paragraphs`）⇒ 用户 10-19 清除缓存后复测正常，**结案**。★ 顺手修 `__yueduSendable` 的 JStringImpl 判据：`v instanceof __JStringImpl` 引用的是 `__PACKAGES_NS` IIFE 内的**局部变量** ⇒ 全局作用域下恒抛 `ReferenceError`，被外层 `try` 吞掉后整表退化成 `String(v)`（= `#531` 同族症状复发，且让 `#406` 回归锁由 753 掉到 748）⇒ 改用原型非枚举标记 `__isJString` 做鸭子判断 | ✅ 10-19 |

## BF. 2026-10-20（`#487` / `#496` 结案 · 用户逐条拍板）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#487` | **worker 求值 IPC 优化结案（该方向无效）**：用户 10-20 判定「是否已在 `#536` 四方向实测中」⇒ **是**。`#536` 方向②计时埋点实测 worker 往返 ~10ms/次 ⇒ 「CPU 密集的小求值不该迁 worker」；方向③「每章 6 次 getString 合 1」⇒ engine 已对每章 6 字段 `Promise.all`、池自动合批 ⇒ **不需要**。IPC 优化的两个前提假设均被实测否定 | ✅ 10-20 |
| `#496` | **后台任务撞 WAF 不弹有头结案**：用户 10-20 拍板免真机确证（`external.background` 透传 + `ShelfUpdater` 标 background，代码已完成于 `ce68233`） | ✅ 10-20 |

## BG. 2026-10-20（`#538` / `#539` / `#540` / `#465` / `#473` 收口 · 用户 10-20 逐条指示）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#538` | **okhttp3 桥（收口 `#473` 剩余 3 源）**：worker `okhttp3Ns` + L1 `makeOkhttp3Ns` 同面（OkHttpClient / Request.Builder / RequestBody / MediaType / Response / ResponseBody / Call / HttpUrl）；传输复用各侧同步 HTTP 出口（不另起第二条通道）；worker `execute()` 走 **raw 模式**（arrayBuffer→base64，字节保真）⇒ 阅文正文的二进制帧不再被 utf8 熔成 U+FFFD。路由：`okhttp3` 进 PACKAGES_PREFIXES + SAFE_NS、移出 UNSAFE_NS ⇒ 阅文/木里放行；大灰狼的 `eval('Packages.'+x)` 动态形态**按设计保守留 L1**（L1 侧现已真实现）。锁 4/4：路由 / GET·POST 双路径逐字对拍（本地 http 服务器）/ 二进制逐字节 / HttpUrl eTLD+1 | ✅ 10-20 |
| `#539` | **段评字段对齐**：上游 `ReviewRule.kt` 30 字段全部上契约（`engine-legado/model/book-source.ts`），字符串旧格式编译时规范化成 `{reviewUrl}`（上游 jsonDeserializer 同语义），导入/编辑/导出不丢（编辑器路径式原地改，不重建对象）。锁 3/3。⚠️ 引擎求值与 UI 仍未实现（733 源 0 功能覆盖） | ✅ 10-20 |
| `#540` | **733 源（482 内置 + 248 导入）能力重探与补齐**：① aes/des 旧 API 16 项 —— **11 源在调** ⇒ 两侧补齐（薄包装 createSymmetricCrypto；阅文 `tripleDESEncodeBase64Str` 是 `#538` 闭链一环）；② `createAsymmetricCrypto` —— **3 源** ⇒ Node crypto RSA（set*Key 链式 + decrypt/Str/encrypt/Base64/Hex，`usePublicKey` 默认 true 照抄 hutool；PKCS1 自动包 PKCS8/SPKI）；③ `htmlFormat` —— **6 源** ⇒ 复用 `html-format.ts` formatText（preserveImg）+ worker 走 convert 通道回宿主；④ queryTTF（1 源、try/catch 容错、上游 1055 行）与 createSign（0 调用）、utf8ToGbk/zip（0 源）⇒ 维持暂缓并留证据。锁 3/3 | ✅ 10-20 |
| `#465` | **跳转拦截**（`#465` 壳层渲染的 P3 子项，`D13` 遗留）：CDP `Fetch.enable` 只暂停 **Document**（媒体/XHR 零开销）+ 主框架跨主机 `Fetch.failRequest(BlockedByClient)`；`Target.targetCreated` 跨主机新 target 直接关；iframe / 同主机 / about:blank 全放行。`YUEDU_NAV_GUARD=1` 全开 / `=0` 全关，**缺省只护无头非 pin 会话**（不拦用户在登录窗里的跳转）。锁 4/4（开关矩阵 / 主机判据 / 拦截决策 / 装挂点） | ✅ 10-20 |
| `#473` | **V6 未闭环 —— 收口**：29 源全部落地（JavaImporter 13 · org.jsoup 10 · StrResponse 4 · Bitmap 4 随 `#522`/`#523`/`#526` 收口；**okhttp3 3 源随 `#538` 收口**） | ✅ 10-20 |
## BH. 2026-10-20（`#536` 结案 · `#541` document 守卫可达性）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#536` | **七猫 detail(stream)「3351 次 L1 eval」—— 结案**：① 3351 是**进程级累计计数器被误读**（`blockCounters` 从不按请求重置；18 段进程各自单调），进程内实测 712 章 = **717 次**（每章 1 次 `chapterUrl`@js:）；② 真正的阻塞源是 L1 同步 HTTP（日志 `sync-http m=1004`）；③ 随 `#541` 修复守卫后七猫**全链落 worker**（exploreUrl/ruleExplore/ruleToc/ruleContent）⇒ 该 stall 家族消失 | ✅ 10-20 |
| `#541` | **document 守卫可达性**（`#523` 成员白名单的第二道细化）：lib 里「规则代码不可达」的 `document` 用法不再锁 L1。案例 = 七猫 jsLib 的 `paint()`（书评页 UI，WebView 用）；做法 = lib 函数调用图 + 从规则引用名做可达闭包（跳过字符串/注释的花括号配对；解析失败按可达保守），`YUEDU_DOC_REACH=0` 回退。**13 源放行**（七猫全链/晋江/起点/pixiv×4/乐读…）；实测 300ms 忙等期间 L1 tick=0 vs worker tick=11（主线程保持响应，代价 +46ms/次）；锁 5 条 + core 764/764 | ✅ 10-20 |
## BI. 2026-10-20（P2-c · `#542` 可执行规则 lint 表）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#542` | **P2-c 规则 lint 表**：把 `#521` 的「按源计数」升级为「按缺陷判定」——`packages/core/src/diag/rule-lint.ts`（11 条：解构箭头缺括号 / 不可见字符 / `@js:` 后缀 / 列表带属性 / `{{}}` 缺闭合 / POST body 非 String / JS 语法错 / 严格模式必填 / L1 强留 / searchUrl 无占位），`pnpm check:lint`（`--write` 报告 · `--fix-plan` 补丁清单 · `--json`）。语料 733 源 → **151 条**；补丁 **35 条**（L001 26 + L002 9，逐条回查原字段：28 精确 + 7 需全局 ⇒ 35/35 可安全应用，**未自动改源**，等用户人审）。**三个误报教训**（写进注释+反例锁）：`@js:` 后接 `##regex` 合法 · 单个 `##` 合法（首版报 1212 条假阳性，整条撤销）· 纯 JS 的 `{{` 是大括号。锁 9/9 | ✅ 10-20 |
## BS. 2026-10-22（`#560` 书源目录解析：默认值不再悄悄指向测试夹具）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#560` | **用户报「源 ID 从 URL 变成数字编号、导入的七猫 v3.9.61 突然没了」，并追问「我只在浏览器用 Web 端导入，为何说在桌面 App 数据目录」「Web 端到底加载哪的数据」「为何 start-server.bat 启动也加载不通位置的源」「这种问题已第 2/3 次出现」**。★ **这次是 agent 自己造成的**：整天裸 `node apps/desktop/server-bundle.mjs` 起服务（用户浏览器访问的 `:3000` 就是这个进程），而 `start-server.bat` 里有一行硬编码 `set YUEDU_BOOK_DIR=…\data\sources\book-482` 盖住了默认值 ⇒ 两条启动路径读**两份不同的源库**。默认值 `tests/fixtures/sources/book`（502 文件里 499 个数字文件名 ⇒ id 就是数字）；用户的源在 `data/sources/book-482`（URL 派生 id，v3.9.61 在内），夹具里恰好也有一个内置 `七猫[官方]v3.1`（`7698.json`）⇒ 看着像「被换成旧版」。与 `#559` §15.6 **同病根**：我查的实例 ≠ 用户在用的实例。**修法**：① 新 `apps/server/src/source-dirs.ts` 的 `resolveBookDir()` —— 判据唯一一处：`YUEDU_BOOK_DIR` 显式给（env）⇒ 扫 `data/sources/book-*` 取**批号最大且有源**那批（data）⇒ 退 `data/sources/book` ⇒ 都没有才用夹具且**必须带 warning**（fixtures）；批号只在选目录时用一次，**不硬编码 482**。② `index.ts`：`BOOK_DIR` 走 `resolveBookDir`，启动日志打印目录与来源，`/api/diag` 新增 `paths`（`bookDir/bookDirOrigin/bookDirCount/batches/dataDir/cmsDir/importedFile/sourceCount/warning`）——「这个进程读的是哪」从靠猜变成可显示判据。③ `start-server.bat` **删掉硬编码 set 行**（注释说明这就是两路加载不同源库的原因）。④ `SourceManagerView.vue` 源管理页横幅：夹具 ⇒ 红字告警（含目录/文件数/实际读进源数/批次/修法），其他 warning 也展示。★ 踩坑：`sourceCount: hub.sources.size` —— `SourceStore#size` 是**方法**不是 Map 属性，JSON 序列化把函数直接丢掉 ⇒ 前端拿到 `undefined`，判据静默失效（TS 不报错，只有看接口回体才发现）；改 `size()` 并注释钉死。**顺手修**：`webdav-sync.test.ts` 既有抖动（连跑 3 次过/败/败）—— `emptyShelfBook()` 的 `durChapterTime` 默认 `Date.now()`，两本书差 1ms 就让 `lastRead` 倒序排序反转 `uploaded` 断言；该用例显式给同一 `durChapterTime`（平局+稳定排序=确定性），修后 5/5。**数字**：裸起（无环境变量）解析到 `data/sources/book-482`（484 json）⇒ 479 书源+1 CMS · 巡检 715 源 · `bookDirOrigin:"data"` · 0 数字 id · v3.9.61 在位；`source-dirs-560` 5/5 · server 全量 155/156（唯一失败 = 挂账中的 `#554` login-window 真 Chromium 抖动，单跑 1/1，与本次无关联）· server tsc 0 · web vue-tsc 0 | ✅ 10-22 |

## BT. 2026-10-22（`#561`~`#565` 工坊试跑 v7+收尾：自取数链 · 挑战页过盾 · jsoup `abs:` · 有头过盾 · init 链）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#563` | **黄金屋发现页 0 卡片（用户：手机 App 正常、PC 不行）** —— 真因**不是**挑战页、**不是**规则错，是 **jsoup 仿真的缺口**：① `JsoupDom.parse(html)` 丢弃第二参 baseUri（真 jsoup = 文档基址）；② `attr()` 不认识 `abs:` 前缀 ⇒ `e.attr('abs:href')` 恒空串 ⇒ 规则里 `if(!u) continue` 每项跳过 ⇒ `out=[]`。改 = `parse(html, baseUri?)` 收下基址交给 `parseHtml`（jsdom 写 `document.baseURI`，`<base href>` 也由它处理）+ `attr()` 遇 `abs:` 用 `resolveUrl(baseURI, v)` 绝对化（空属性/无基址 ⇒ `'`）；L1 `makeOrgStub.parseDoc`、宿主 dom RPC `op==='parse'`、worker 模板 `parseDoc` **三处**都传 baseUri。实测引擎 `category` **0 → 30 项**（title/封面绝对地址全有）。★ 定位四步：curl 排除挑战页 → undici 排除指纹 → 拆开规则跑（`es.size()=30`、书名取得到）→ 打印 `attr('abs:href')` 见空串。**用户报「App 正常、PC 不行」优先怀疑本仓仿真缺口** | ✅ 10-22 |
| `#561` | **自取数列表不再被「先给物料」挡死**（用户报「bookList 点匹配没反应」）：七猫分类页 HTTP 404 是自取数源的正常形态，而前端 `runProbe` 见没物料就直接弹物料面板 ⇒ 字段级永远跑不了，且后续行内字段与详情/目录/正文物料**全部连锁断链**。改 = 判据外移到叶子模块 `core/diag/self-fetch.ts`（新增 core 子路径 `./self-fetch`，Web 前端也要用同一份，主出口连着 `node:*`）+ **服务端**作唯一裁判：`isSelfFetchingRule(rule||scopeRule)` ⇒ 用统一占位内容真跑并回 `selfFetch:true`；物料链详情分支：入口页 4xx/取不到且列表自取数 ⇒ **直接执行列表规则**取第 1 项 `bookUrl` 继续；状态码措辞分档（401/403=鉴权、5xx=站点、其余=路由）。实测：无物料 10 项、行内 `name` 10 个书名、物料链走通到 `bookUrl`（末段 401 = 站点鉴权门槛，如实报） | ✅ 10-22 |
| `#562` | **挑战页自动拉浏览器**（用户问「遇校验页也拉起 chromium？」= 对）：`isChallengePage()` 只按内容特征判定（`__sc_clearance` / 正在检查您的浏览器 / Cloudflare / DDoS-Guard / 人机验证），**不看状态码**；命中后分两路 —— 列表规则自取数 ⇒ 直接执行（黄金屋 JS 自己种 cookie 重抓，自愈）；否则**自动走一次 `webRenderer`**（L4→L3→L2→L1），过盾成功用渲染后的页并写 `pageNote`，过不去报 `CHALLENGE_PAGE` 并指引「动态取页 / 登录窗口过盾」。同一回落也接进 `/api/doctor/material` 取页；`probeField` 的 0 命中文案按挑战页说事。实测 138阅读网：静态 403 + Cloudflare ⇒ 自动拉浏览器仍未过（本机只有 chrome-headless-shell，CF 认得它）⇒ 诚实报 `CHALLENGE_PAGE` | ✅ 10-22 |
| `#564` | **挑战页改走「有头」浏览器**（用户拍板：138阅读网的发现页就是这么过的，我上一版用无头判成不可达）。仓里早有成熟通路（引擎 `antibotReplay`：`acquireSession` 有头常驻会话 + `renderWithSession` 等 CF 的 JS 挑战跑完 + 回收会话 cookie），只是试跑探针没接上 ⇒ 把那 175 行主体抽成 `antibotPassPage()`（模块级唯一实现），hub 的 `antibotReplay` 退化为薄封装；发现试跑与 `/api/doctor/material` 取页均改为「先无头（便宜、看不见）⇒ 仍是挑战页则上有头」（窗口 `--window-position=-3200,-2400` + `bringToFront:false` + `activate:false` ⇒ 用户看不见）。**两个静默坑**：① 过盾后的正文残留 CF `challenge-platform` 脚本引用 ⇒ 全量特征复查把成功判成失败 ⇒ `isChallengePage(html, onlyVia?)` **只复查最初命中那一条**；② 清关会话 1.2s 快路径渲出 **39 字节**半截页，它没有盾方特征词 ⇒ 按引擎 antibot 同判据 `!h \|\| h.length < 500` 视为没渲出来、按冷启动重来；顺带降掉过于宽泛的「人机验证/安全验证」特征。实测 138阅读网：发现试跑冷启动 **33624 字节**（26.1s）/ 热路径 **32489 字节**（3.9s），物料链详情 31977 · 目录 98106 · 正文 22874 全通 | ✅ 10-22 |
| `#565` | **工坊试跑收尾（用户本轮三条反馈逐条闭环）**。① **搜索试跑接过盾**（138阅读网「搜索试跑撞 CF 盾不过、发现试跑能过」——同机两路说不通）：`passChallengeViaBrowser()` 提为共用链（静态撞盾 ⇒ 无头 ⇒ 有头），search-probe / explore-probe / fetch-page 三处同调；自取数源（黄金屋）浏览器没过盾时给软文案（列表规则自己种 cookie 重抓，不报错）。② **取页/动态取页接过盾**：前端 `fetchProbePage` 静态撞盾 ⇒ 自动 POST `/api/doctor/fetch-page` 换物料；fetch-page 加有头兜底 + `passedVia` 回显。③ **「过盾后能否直接访问」= 能**：有头过盾成功即把会话 cookie 回收进源 CookieJar 并落 `COOKIES_FILE` ⇒ 后续静态/常驻会话直连（实测黄金屋搜索 `via:静态` 30391 字节/13 条；138 搜索 `via:有头 Chromium 过盾` 128370 字节/50 条）。④ **`antibotPassPage` 修「39 字节半截 DOM 当成功」**（`tooSmall` 进重试条件与最终判败，与引擎 antibot 同口径）—— 这是黄金屋搜索试跑「过了盾却 0 卡」的真因。⑤ **空 `ruleBookInfo` 匹配回落**（黄金屋发现 tab bookList 空、点匹配无响应）：`listTargetOf` —— `ruleExplore.bookList` 空 ⇒ 回落 `ruleSearch.bookList` + note 说明，不再无响应。⑥ **详情字段 init 链**（黄金屋 `name/author/...` 全是 `@js:JSON.parse(result).x`，`result` = init 从 og:meta 挖出来又 stringify 的 JSON）：`probeField` 加 `initRule`（init 先跑、结果替换后续字段求值内容；抛错/空 ⇒ 沿用原内容，与引擎 `BookInfo.kt` 同口径），服务端 `ruleBookInfo.*`（非 init）缺省从 `raw.ruleBookInfo.init` 补、前端草稿态显式传；`probe-565.test.ts` 锁 9/9。**物料链口径**（回答用户「详情/目录/正文物料从哪来」）：详情 ← 发现首个分类首页 → 首个 bookUrl（无发现规则 ← 搜索第 1 页），目录 ← 详情 tocUrl，正文 ← 目录首章 —— **链式**，不是各自重跑；要不到时按 tab 指路上游 tab + 提示可粘地址。实测：黄金屋搜索 24800 字符真页/13 条 · 138 搜索 115102 字符/50 条 · 黄金屋详情 init 链 `ruleBookInfo.name` ⇒ **以神通之名**（`initApplied:true`）· 物料链详情 33145 字节。锁：probe-565 9/9 · material-558+self-fetch-561+probe-551/555/559 共 59/59 · server tsc 0 · web vue-tsc 0 · bundle 18.6MB（补丁 3/3）· web dist 与服务哈希一致 | ✅ 10-22 |

## BR. 2026-10-21（`#559` 源实测三修：`evalRule` 接线 · JSON 键诊断 · 4xx 不作物料 · 目录作用域）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#559` | **用户实测反馈（七猫官方 v3.9.61 / 速读谷自制）**：① **`java.getString(rule)` 在项内恒空** —— `makeProbeEnv` 的求值器**只接了 `ruleBridge`，没接 `evalRule`**，于是 `java.getString('$.score')` 走 `hooks.evalRule ? … : ''` 的 else 分支；同一个 `$.score` 直接当规则写却能解出 `8.4`。七猫 `kind`（`@js:[…].map(function(k){return java.getString(k)})`）因此每项都空。修法是照引擎 `evalRuleFull` 的语义补上：对**当前上下文值**（`bindings.$`）建临时 `AnalyzeRule` 求值，复用同一个 `env`。★ 这是「探针与引擎两套接线」的又一个实例（`#158`/`#553` 同族）。② **JSON 项 0 命中说「选择器」是误导** —— `explainItemRule` 新增 `jsonKeys`：第一项是普通对象（无 `nodeType`/`outerHTML`）时按**键**说事；缺键给 `JSON_KEY_MISS` + **编辑距离最接近的真实键**（`original_alias_title` → `original_title`），并列出已有键；数组少 `[*]` 另给提示。③ **4xx 错误页冒充物料** —— 七猫发现分类 `/hall-of-fame?gender=1&page=1` 正文就是 `404 page not found`，此前被当成「取到的页面」⇒ 书籍列表在错误文本上试跑全 0 命中。现在 `status>=400` ⇒ `FETCH_HTTP_ERROR`（说明是**路由**层面，不是签名/Cookie/渲染），**不把响应体当物料**；物料链 `resolveMaterial.fetchPage` 同样处理。★ 更正（同日晚）：页面 404 **不是**源坏了 —— 该源 `ruleExplore.bookList` 是 `<js>`，自己拼 `/api/v1/h5/hall-of-fame/list?gender=1` 再 `java.ajax`（实测 **200**），页面 url 只是路由提示。故新增 `isSelfFetchingRule()`：页面 4xx 时按形态分流 —— 自取数 ⇒ 不报错、写 `pageNote`、**直接执行列表规则**回 `selfFetch{count,samples}`（七猫实测 50 项）；否则才报 `FETCH_HTTP_ERROR`（文案改为「先换分类看是否只有它坏」，不断言整体失效）。④ **目录字段作用域串项** —— `itemTargetOf()` 没有 `ruleToc` 分支，落到 `searchList \|\| exploreList`，于是速读谷 `chapterName`（`@css:a@text`）在 `.item` 推荐卡片上求值，解出 `'光阴之外\n作者：耳根\n番外二 花开故…'`。改用 `ruleToc.chapterList` 后每项正好一个章节名（999 项）。顺带把 `scopeForPath`（返回**路径字符串**，容易被当规则传出去）收成 `hasItemScope()` 布尔。★ 回答用户「是否有 999 上限」：**没有** —— 该页 `#list` 内恰好 999 个 `<li>`（整页 1024 个），是这一页的章数，其余在 `#pages`→`p-2.html#dir`（`nextTocUrl`）；探针的 `ELEMENT_SAMPLE_N=30`/`scopeLimit=3` 只限制回显条数。锁 `probe-559` **5/5** | ✅ 10-21 |

## BQ. 2026-10-21（`#558` 工坊试跑 v5：物料取页链 · 物料格式化 · 0 命中分态诊断 · 巡检间隔）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#558` | **用户第四轮四条**：① **详情/目录/正文自动取物料** —— 新增 `core/diag/material-chain.ts` 的 `resolveMaterial()`（判据在 core，服务端只做 IO）：详情 = 用户给地址 → 发现页**首个有地址分类**的首页（`{{page}}` 表达式已求值）→ 首个 `bookUrl` → 取详情页；没有发现规则 ⇒ 自动搜一次（默认 key `的`，第 1 页）；目录 = 用户给地址 → 详情页 `tocUrl`，**为空则共用详情页地址**（不重复取页，与引擎同口径）；正文 = 用户给地址 → 目录**首章** `chapterUrl` → 取页。相对地址一律 `resolveUrl` 补全。每种目标回 `chain[]`（用了哪条规则 / 解出什么值 / HTTP 几），**两处「退一步」必须在 `errors` 里说清**（列表页取不到 bookUrl ⇒ 退回列表页；正文取不到首章 ⇒ 退回目录页）。`POST /api/doctor/material`。② **物料格式化** —— `core/diag/material-format.ts`：`detectMaterialKind`（html/json/text）+ `formatMaterial`；JSON 只 `parse→stringify(2)`，**看着像 JSON 但解析不了（GSON 单引号/裸标识符）原样不动并说明**；HTML 只在**块级标签**前断行，且 `<script>/<style>/<pre>/<textarea>` 区块**一个字符都不动**（往里插换行会打断 JS 字符串 = 真损坏）。取页/动态取页/自动取物料后**自动格式化**，另加「🧹 格式化」按钮处理粘贴内容。`POST /api/doctor/format`。★ 踩坑：`split` 用「再包一层捕获组」的正则会让保护区块**被复制一份**（实测脚本输出两次），且「包含」式断言照样绿 ⇒ 测试改为数出现次数。③ **行内字段 0 命中分态诊断** —— `probe.ts` 新增 `explainItemRule()`：`CONTAINER_IN_RULE`（规则自带列表容器选择器，如 `@css:.item a img@src` ⇒ 项内没有嵌套 `.item`，永远 0 命中）/ `:eq` 兄弟序号语义（jsoup 按父元素兄弟序号，非「第 n 个同名标签」）/ `.N` 不在段末（`p.1 a` 的 `.1` 被当类名，Legado 上游同口径）/ `PROP_EMPTY`（元素命中但取不到该属性）。**只在 `nonEmpty===0` 时**在第一项里再求一次选择器拿命中数；量不出来（异常）就说「没量到」，不编。★ 明确**不改引擎**：`p.1@a@text` 实测能用，`.N` 已支持，只是不在段末不生效。④ **巡检间隔可配** —— `doctor-patrol.ts` 新增 `patrolHours/setPatrolHours/PATROL_HOUR_OPTIONS=[24,72,168,720]`、实例 `everyMs/setEveryMs`（改后**立即重排**，但不动首轮那个 setTimeout）；落盘 `DATA_DIR/doctor-config.json`；默认从 **6h 改 7 天**。`GET/POST /api/doctor/patrol/config`（非法档位 400、环境变量钉死 409），设置页「运维」分区加下拉框（钉死时置灰并说明）。锁 `item-diag-558` 7 + `material-558` 14 = **21** 例 · core 全量见 §数字 · tsc 0 错。★ 实测（速读谷真实源）：详情 `/1640/`（74KB，发现→wanjie→首个 bookUrl）、目录共用详情页（该源没写 `tocUrl`）、正文首章 `/1640/368801.html`（8.5KB，目录命中 999 章） | ✅ 10-21 |

## BP. 2026-10-21（`#557` 工坊试跑 v4：URL 真求值 · loginUi 规则校验 · bookUrlPattern 正则结果）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#557` | **用户第三轮四条**：① `searchUrl` **真求值** —— 新增 `core/diag/url-probe.ts` 的 `evalUrlTemplate(raw,ctx)`，与引擎同序：`<js>`/`@js:` 段（`applyUrlRuleJs`）→ `{{表达式}}`（注入 `env.jsEval`，bindings `key/page/baseUrl/result/source`）→ `,{options}` 尾巴（`splitUrlOptions`，宽松 JSON）→ body 再插值 → 选项 `js` 改写 URL → `<1,2,3>` 页码 → `resolveUrl` 绝对化。用户报的四种写法全通：`,{charset/method/body}`、`<js>result = getServerHost()+…</js>`、`{{key}}&p={{page}}`、`page/{{page}}?s={{key}}`；发现页 `{{page == 1 ? "" : page + ".html"}}` 也能算。**算不出来的原样保留 + 报错**（不猜、不换空串）。② 搜索试跑：第 1 页正文作物料，**第 2 页只验返回**（`material:false`、`html:''`），逐页回 `requestUrl/method/body/charset`。③ `explore-probe` 回 `computed[]`（每个可点分类 page=1/page=2 的运算结果），首个分类用 page=1 取页当物料。④ `loginUi` 从「渲染预览」改为**规则校验** `core/diag/login-ui-check.ts`（新）：`classifyLoginUi` 四形态（JSON v1=语料 28/37 的主流、脚本=服务端代跑后校验、v2 标记、旧 HTML）；`rows` 逐行给 `type/action/widthPercent/chars`；`layout` 按 `style.layout_flexBasisPercent×100` 累加成行（= 「按规则预期显示」）；`actions[].defined` 用 `definedNames` 静态扫 `loginUrl/loginCheckJs/jsLib`（查不到就报「点了会 `xxx is not defined`」）；语法纠正复用 `autoCorrectExploreRule`，**纠正后仍解析不了就不给 `fixed`**（纠正器不处理全角花括号 `｛｝`）。⑤ **移除** `loginUrl`「🔌 连通/跑 JS」与 `loginCheckJs`「▶ 跑 JS」及 `probeKindOf`/`probeLabel`/`runField` 的相关分支；源码改为只当 action 定义来源。⑥ `bookUrlPattern` 加「🧾 正则结果」（浏览器 `RegExp` 编译 + 样本 URL 命中 + 分组；面板写明**本仓引擎不消费该字段**，只有 legacy 迁移与编辑器字段表，见能力矩阵 ❌）。★ 回答「能执行 action 的 JS 吗」= **预览不执行**：action 常是 `java.post`/`java.startBrowserAwait` 或依赖登录 Cookie，代跑会给假结论；真执行走「登录」窗口。锁 `url-557` **17/17** · 三套探针测试 52 · core 853/854（`url-prep` 单跑 14/14，全量那次是被沙箱拒读 undici 常量）· server `tsc` 0 · web `vue-tsc` 0 · `vite build` ✓ | ✅ 10-21 |

## BO. 2026-10-21（`#556` 工坊试跑 v3：动态取页 · 物料按 tab · 发现试跑 · 列表容器给元素）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#556` | **四条深化（用户第二轮）**：① **动态渲染取页排进来**：`WorkshopEditor` 取页旁新增「🖥 动态取页」⇒ `POST /api/doctor/fetch-page` 走 `webRenderer(url,{sourceId,js,delayMs})`，回 `{ok,rendered,url,ms,bytes,title,html,truncated,layers,hints}`；空壳判据 `textLen<200 && /id=["'](?:app\|root)["']\|__NUXT__\|__NEXT_DATA__\|__INITIAL_STATE__/`，`ms>8000` 给慢提示。★ **引擎本就支持动态渲染**（`,{"webView":true}` / `,{"webJs":…}` ⇒ `ctx.webRenderer`，分层 R 远端→L4 桌面桥→L3 常驻会话/CDP→L2 无头 Chromium →L1 静态兜底），探针调的是**同一份** ⇒ 能命中即真跑能命中；实测 mock 站静态 0 命中 vs 动态 2 命中（`<div class="item">…`），example.com 17722ms/1994 字/`L2+L1`。② **物料按 tab 各一份**（`materials` 按 tab id 存），`JSON 源码`/`基本` 不提供（那里没有「字段在某份页面上求值」）。③ **发现试跑** `core/diag/explore-probe.ts`（新）：`classifyExploreRule` 判 `js`/`json`/`text`（与引擎 `parseExploreKinds` 同序）；js 走 `makeProbeEnv` 同一源桩、**故意不给 `host`**（Legado 也无，报 `host is not defined` 是真错）；json 先 `JSON.parse` 再回落按 JS 字面量 eval（单引号/无引号键合法）；**自动纠正** `autoCorrectExploreRule(raw,mode)`：全角标点→键名后 `::`→尾逗号→漏逗号（`}{`/`}"`/`值{`）→括号补齐（跳过字符串内部，`bracketBalance`），`text` 模式**只修 `：：`**（否则 `完结::url` 被改成 `完结: url`——端点实测抓到的真 bug）。④ **列表容器给元素**：`probe.ts` 加 `ELEMENT_SAMPLE_N=30`/`ELEMENT_SAMPLE_MAX=4000`（旧 3×220 连一个卡片都装不下），`elements` 分支回 `samplesOf` 逐条 + 截断 hints；「单值」提示改为「按单值取（getString）命中了 N 个元素：Legado 会用 `\n` 拼成一串 —— 单值字段说明写宽了；列表容器改用「▶ 匹配」」（`bookList` 本来就是 `getElements`，「命中 10 个」正常）。⑤ **发现侧回落口径**：上游 `BookList.kt:85-87` —— `ruleExplore.bookList` 空 ⇒ **整个 `ruleExplore` 被 `ruleSearch` 取代**（非逐字段回落），非空则只用 `ruleExplore`；`itemTargetOf()` 按此跑并在结论首行注明用哪边。锁 15（`explore-556`）+ 2（`probe-551` 新增 B-⑨/B-⑩）· core **850/850** · server `tsc` 0 · web `vue-tsc` 0 + build ✓ · 桌面 bundle 重打 18.5MB。文档：`notes-doctor.md` 拆出 `notes-doctor-probe.md`（试跑深水区），`check:docs` 158 文件 0 超标 | ✅ 10-21 |

## BN. 2026-10-21（`#555` 工坊试跑分级：先分清「跑什么」，再决定按钮）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#555` | **试跑分级（用户评审四条：静态/动态取页 · 元数据不该有试跑 · 源 URL 只做连通 · 列表项内匹配）**：① **取页是静态 HTML**（`proxyHttp` 原始响应，不执行 JS；JS 渲染页要粘贴渲染后 DOM）写进文档 §4.2。② 判据集中 `apps/web/src/WorkshopEditor.vue` 的 `probeKindOf()`：`bookSourceUrl` ⇒ 连通测试（新 `POST /api/doctor/reach`）· `searchUrl` ⇒ 搜索试跑（新 `POST /api/doctor/search-probe`，`checkKeyWord` 优先否则「我的」）· `bookList`/`chapterList`/`exploreUrl` ⇒ `mode:'elements'`（命中数 + 3 片段，不再整页文本）· 行内字段 ⇒ `scopeRule` 按项求值 · `*Js` ⇒ 跑 JS · `loginUi` ⇒ 界面预览（新 `POST /api/doctor/login-ui`）· 元数据/请求头/JS 库**不挂按钮**；`header` 给 PC/Android/iOS/Referer 预设一键合并。③ `core/diag/probe.ts` 新增 `scopeRule`/`scopeLimit` ⇒ `itemCount`+`values[]`；0 命中 `SELECTOR_MISS`、只中 1 项提示「列表写窄了」、部分空报「N 项里 M 项空」。④ 新 `core/diag/url-probe.ts`（纯函数）：`classifyRuleField`/`parseUrlOptions`/`interpSearchUrl`（只认 `{{key}}`/`{{page}}`/`{{page+1}}`，其余报 `NEED_REAL_RUN`，**不猜 URL**）/`loginUrlKind`/`analyzeLoginUi`。★ 翻页判据 = **第 2 页首项是否与第 1 页不同**（比 HTML 会误报）；无书名规则时用元素片段并标 `[片段]`。实测：reach qidian 202/1791ms/209B · login-ui 解析 2 按钮 + 联动提示 · mock 站 `paging:advanced` · scope 端点 `itemCount:2`。锁 15/15 · core 833/833 · server/web `tsc` 0 错。踩坑：Vue 模板 `'含 {{page}}'` 被当插值 ⇒ 用常量；`/api/doctor/probe` 路由漏转发 `scopeRule`（端点测出来的） | ✅ 10-21 |

## BM. 2026-10-21（`#553` 源桩收敛：`makeSourceStub` 提到 core）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#553` | **源桩唯一实现**：`packages/core/src/source-stub.ts`（新）的 `makeSourceStub` / `SourceStubOpts` / `SOURCE_KV_SLOT` / `readSourceKv` / `sourceKvGet` / `sourceKvPut` —— 从 `engine-legado/src/engine.ts` 整块搬来（删本地 141 行）并导出；参数用最小 `SourceStubCtx`（`variables`/`loginInfo`/`cookies`，定义在 `contract/engine.ts`，`EngineContext` 结构性满足）。**探针**（`diag/probe.ts`）`source` 语义改为**原始 JSON**、内部建桩，`sourceFields` 用 `cloneableFieldsOf(stub)` 与引擎同形；服务端删掉 `probeSourceOf` 半套桩。三处有意隔离：`putConcurrent` 落点注入（探针不注入 ⇒ **不改限频表**）· `getHeaderMap()` 缺省 `{}` · `defaultSourceStub` 加注「是『无源』兜底，非第二份桩」。★ 实测发现 **无 source 时 `typeof source.getKey` 也是 `'function'`**（可下钻空桩）⇒ 用 typeof 判桩在不在必然判错，这正是 `#551` 静默空串没被抓到的原因。锁 16/16（含探针端到端：`put+get` 从 `''` → `'v-553'`）· core 818/818 · engine 232/232 | ✅ 10-21 |

## BL. 2026-10-21（`#552` 源医生 v2-F：离线巡检 + toast 播报）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#552` | **判据与差分**：`core/diag/patrol.ts`（新）的 `buildSnapshot` / `diffSnapshots` / `patrolToastText`（纯函数）。**调度·落盘**：`apps/server/src/doctor-patrol.ts`（新）—— 启动后 30s + 每 6h（`YUEDU_DOCTOR_PATROL=0` 关）· 基线落 `DATA_DIR/doctor-patrol.json`（**跨重启读回**）· 按 64 源/片 `setImmediate` 让出事件循环。**接口**：`GET /api/doctor/patrol?since=` · `POST /api/doctor/patrol/run`。**播报**：`web/toast.ts` 加可选 `action`（带动作至少停 8s）+ `App.vue` 挂载取一次/每 5 分钟轮询 + `since` 记 localStorage 防重弹 + `SourceManagerView` 的 `?doctor=1` 只看异常源。★ 两条判据：**首轮只建基线不播报**（501 源实测 error 33 源/65 条是长期存量，开机念一遍会训练用户忽略）· **基线必须跨重启**（否则每次重启都首轮 ⇒ 永久静默）。顺带把 `sourceKindOf` 收敛进 core（inspect 与巡检共用）。锁 core 8/8 · server 10/10 · 实测 501 源 cpu 291~351ms / **单片最长 50~65ms** / 墙钟 348~620ms | ✅ 10-21 |

## BK. 2026-10-20（`#551` 源医生 v2-B/C：单字段试跑 + 选择器探针）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#551` | **B 单字段试跑**：`core/diag/probe.ts` 的 `probeField`（**复用引擎同一份 `AnalyzeRule`**，无第二套求值）+ `POST /api/doctor/probe`（`content` 粘贴或 `url` 走 `proxyHttp`+源头）→ 值/命中数/`ms`/失败码/`hints`。**C 选择器探针**：`POST /api/doctor/selector-probe` → 命中数 + outerHTML 样本 ×3 + 0 命中候选（变体逐个真跑 + 页面统计：HTML class 频次 / JSON 键路径，每条带 `why`）。**编辑器**：试跑物料区（不入库）+ 每字段「▶ 试跑」+ 候选一键采用。判据：整轮只 parse 一次 DOM（一实例跑完所有候选）· 纯 JS 规则 `hitCount=null` 不给假 0 · Legado `getString=getStringList().join("\n")` 锁住并给「单值字段命中多个」hints。归因表加 1 条（XPath/CSS 解析错 ⇒ `SELECTOR_MISS`，原落 `UNKNOWN`；语料 `//…@text` 实测 0 例）。锁 17/17 · 端到端（临时 3100 + 独立 DATA_DIR）热路径 11~206ms · web build ✓ · 顺带修 `source.getKey()` 静默空串（`entityStub` 嵌套桩 ⇒ 服务端自补 `getKey`，**登记 `#553` 收敛源桩**） | ✅ 10-20 |

## BJ. 2026-10-20（`#550` 源医生 v2 第一刀：内联诊断 + 归因表 + 诊断卡）

| 编号 | 一句话 | 状态 |
|-|-|-|
| `#550` | **A 内联诊断**：`POST /api/doctor/inspect`（吃编辑器**未保存** raw → `{kind,counts,findings}`，每条带字节级 `fix`）；`WorkshopEditor` 字段级红/黄/蓝点 + 消息 + 一键修复 + 打开即体检 + 700ms 防抖 + 过期回包丢弃；动作条 `🩺 N 错/W 警/I 提示`。**D 归因表**：`core/diag/diagnose.ts` 10 个 code + 结果形状判据（tocError/0 条/0 章/0 段/CF 页）+ 未知兜底；新增 `@yuedu/core/diagnose` 子路径（避免 web 全量导入把 jsdom/node:vm 打进包）。**E 诊断卡**：单源调试区把 dbgError/结果形状翻成「原因+下一步」。锁 4/4 · 端到端（临时 3100）counts/补丁正确 · web build ✓ | ✅ 10-20 |
## BU. 2026-10-22（`#554` 登录窗进程竞态 · `#566` 引擎锁自包含化）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#554` | **`login-window.test.ts` 真 Chromium 端到端间歇失败**（10-20 `#551` 回归时首报「`clearLoginBrowserData` 返回 `removed=true` 间歇失败」；本日复跑 5 连 **4 败**）。失败形态三种：① 关窗后重开/补读 ⇒ `浏览器未在预期时间内开启调试端口`（20s 超时）；② `clearLoginBrowserData` 返回 false（删 profile 撞 EPERM）；③ `Preferences.exit_type='Crashed'`（硬杀标记泄到下一步）。★ **真因不是一句话「残留进程占 profile」**——插桩（killSession 末尾按 profile 路径查 CIM 拿占锁 PID）证实**两条路径都留占锁进程**：优雅退出（`Browser.close` 后 exitCode=0）后 storage/utility 子进程慢半拍、仍开着 leveldb 句柄；硬杀（`child.kill()` 只终结父进程）后 renderer 被孤儿化。这些进程多数几秒内自灭，但「下一秒」就撞上：同 profile 重开抢不到 Chromium 单例锁 ⇒ 20s 等不到端口；删 profile 撞 EPERM。**修法**：新增 `reapProfileProcesses(profileDir)`——按 **profile 路径**匹配命令行拿 PID、`taskkill /T /F` 逐个收、循环到清零（有界 6s；非 Windows/查询失败 best-effort 退回原行为）；`killSession` 收尾（覆盖优雅/硬杀/接管三条路，原来只有硬杀路有动作）与 `spawnBrowser` 起前（3s 有界，覆盖服务重启后外来残留）各调一次。按 profile 匹配而非 PID ⇒ 无复用误伤。**验证（防空转）**：修复前 5 连 4 败（三种形态都见过）⇒ 修复后 5/5 全绿（skipped=0，非假绿）；server 全量 155/156 ⇒ **156/156**。 | ✅ 10-22 |
| `#566` | **`huangjinwu-explore-563.test.ts`（`#563` 的引擎级锁）整文件 ENOENT 假失败**：它读 `F:/yuedu_PC/.tmp-hj-page.html`（根级一次性探针产物，`.gitignore` 的 `.tmp-*` 命中 ⇒ 不入库）与 `data/imported-sources.json`（`data/*.json` 同样不入库）⇒ 任一被清理或在新克隆缺失，锁就假失败（10-22 全量实测中招：前者已被 10-21 清理删掉）。**修法**：两份快照落 `src/__tests__/fixtures/`（均在 git 内）——`hj-rank-allvisit-1.html`（当日实拉榜单页，30 张 `a.book-card`）· `hj-source.json`（当日源规则）；测试改用 `import.meta.url` 相对路径读（cwd 无关）；断言随快照稳定（线上排行榜会变、快照不会）；**补一条 `payload.bookUrl` 的 `abs:href` 显式断言**——旧版只数 30 条 + 校书名/封面，没直接锁 URL（abs: 再坏是靠计数间接发现的）。 | ✅ 10-22 |
## BV. 2026-10-23（`#525` context 改默认 · `#585`~`#590` 详情页/引擎六项实测修正）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#525` | **context 化改默认**（10-21 起观察 2 天，10-23 期满无异常，用户拍板「改默认」）：`browserContextEnabled()` 改为 `ctxModeOverride ?? env !== '0'` —— 缺省 **true**；`YUEDU_BROWSER_CONTEXT=0` 可钉死关（CI/排障），设置页 override 优先级最高。同步 4 处过期注释（browser-session ×2 · index.ts 路由文档 · SettingsView ×2）。新锁 `browser-session.test.ts`「#525 三途径优先级」（默认开 / env=0 钉死 / override 盖 env）防默认值被静默改回。本机 `data/browser-config.json` 观察期已是 `context:true` ⇒ 无行为突变。browser-session 11/11。 | ✅ 10-23 |
| `#585` | **详情页「书评」没绑到书名**：提示文案「💡 点击书名、定制按钮可查看书友评价」与 📌 按钮都在，但书名是纯 `div` 无点击（服务端 `/api/source-ui/eval` 的 `clickBookName` 事件早就支持，前端漏绑）。修：`sourceUiCustomButton` 同 gate 下书名可点（`event: 'clickBookName'`）+ 补提示文案一行 + hover 下划线。 | ✅ 10-23 |
| `#586` | **详情页简介区宽 70% ⇒ 80%**（`#584` 二次微调设的 70%，用户要 80%；`.det-intro` width）。 | ✅ 10-23 |
| `#587` | **禁漫天堂API 图解码 TypeError**（用户实测「🖼 图解码失败: TypeError: Packages.android.graphics.Rect is not a constructor」）：新版切条乱序还原写 `canvas.drawBitmap(bmp, new Rect(0,ys,w,ys+m2), new Rect(0,yd,w,yd+m2), pt)`，宿主与 worker 两侧命名空间都没有 `Rect` ⇒ `new undefined` ⇒ 整段被源脚本 try 吞掉 ⇒ 回原图。**修法**：① 宿主 `android-graphics.ts` 新增 `makeRectCtor()`（Android 公共 int 字段 + width/height/set/intersect/contains/offset/inset 等）+ `Canvas.drawBitmap` **六参重载**（srcRect 区域按 Android 语义**缩放**铺进 dstRect，最近邻；禁漫天堂传等大矩形 ⇒ 1:1）；② worker 模板补 `Rect` 数据持有 + 鸭子类型认形（跨 realm 不能 instanceof），六参走新 `op:'drawRegion'` RPC 回宿主唯一实现；③ `js.ts` 宿主分发器补 `drawRegion` op。**锁**：android-graphics ⑦ 脚本级（与线上同形态脚本跑 L1 桥 + 独立参照实现逐字节比对 + 防空转「Rect 再缺失 ⇒ catch 原图直返 ⇒ 必红」）+ ⑧ 垫片级（字段/宽高/区域落点/未写区不碰）。 | ✅ 10-23 |
| `#588` | **HentaiCosplay 目录 0（无 tocError 的最难分形状）**：该源搜索规则把 bookUrl 造成 `data:;base64,<href>,{"type":""}`（`a@href` 取链接后 `@js:` 包成 data URL）⇒ detail 抓到的是 href 的 hex（`#578` 已对齐上游 `type != null`）⇒ `init` 判 `baseUrl.slice(0,4)==="http"` 不成立走 else **返回空** ⇒ 书名/封面/tocUrl 全空 ⇒ 目录脚本 `[{name: book.name, url: …}]` 的章名为空 ⇒ 被 `if (!ct) continue` **静默滤掉** ⇒ 0 章且不报错。**根因**：前端 `runAction(src,'detail',{id})` **从不传 `req.title`**，引擎原来只认它 ⇒ `book.name` 恒 undefined（Legado 的 Book.name 来自**搜索结果**、详情 init 非空才覆盖，`BookInfo.kt:68-73`）。**修法**：`bookData.name` 回落 **payload.name/title**（搜索/发现组装的 payload 一直带 name；书架流的 payload 也是搜索沉淀的）⇒ 与上游「书名来自搜索」对齐。**锁**：`toc-bookname-588.test.ts` 2/2（含「无书名来源必须 0 章」的防空转对偶）。**取证路径**（可复用）：L1 探针通 → 真 worker 池通 → 换 data URL bookUrl（应用真实入参）复现 → 真实 client 对 data URL 行为验证 → `YUEDU_DEBUG_DETAIL=1` 一句 `[toc] 元素 title 为空被滤掉 | ct=""` 定位。 | ✅ 10-23 |
| `#589` | **详情页开阅读界面时界外遮罩回透明**：详情态掩码是 `se-mask-detail`（`.5` 黑 + 10px 高斯模糊），一切阅读态就换 `rd-view` 基样式（`.6` 黑无模糊）⇒ 用户观感「又变透明」。修：新增 `readerFromDetail` 状态 —— 开章前一刻详情页正在显示（`r.detail` 已加载 ∧ 非 `directRead`）⇒ 掩码保持详情页样式；返回详情/关浮层时复位。 | ✅ 10-23 |
| `#590` | **详情页外壳两 bug**：① 阅读界面最大化后关闭 ⇒ 详情页也变成最大化（`maximized` 状态跨「阅读⇒详情」没复位；详情页标题栏本就没有最大化按钮）⇒ chapter 转空时一并复位；② 详情页高度随内容收缩（目录少就变矮）⇒ 纯详情态（`.se-mask-detail:not(.rd-view)`）面板钉 `92vh`（窗口高度变小仍自适应；从详情进阅读时不钉，阅读区有自己的高度逻辑）。 | ✅ 10-23 |
## BW. 2026-10-24（`#591` 书名点击区 · `#592` content 补 `book.type` · `#593` 详情信息区）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#591` | **七猫[官方]v3.9.61 详情页书名三点**（用户 10-24 复测 `#585`）：① 删除「💡 点击书名、定制按钮可查看书友评价」这一行（`#585` 加的提示，用户不要了；书名的 hover tooltip 已足够）；② 书名 hover 的**实下划线改 `dotted`**；③ ★ **可点区域不许扩充到文字以外** —— 原实现把点击挂在外层 `.det-name`（`flex: 1 1 auto`，要占满「书名 → 📌 书评按钮」之间的剩余宽度才能做超长截断）⇒ 点击区 = 整行宽，连书名与按钮之间的空档都能点。**修法**：点击/hover 挪到**内层 `.det-name-text`**（`inline-block` ⇒ 盒宽 = 文字实宽），外层继续 `flex: 1 1 auto` 只管占位与截断（`max-width:100%` + 三件套）⇒ 「可点 = 看得见的字」，超长截断照旧。 | ✅ 10-24 |
| `#592` | **书院发现页 📷🔞HentaiCosplay「本话图片加载为空」**（无任何报错，最难分的一类）。★ 病根：`ruleContent.content` 是 `if(book.type==64\|\|book.type==1088){ 抠 <amp-img> 拼 <img src> } else { java.startBrowser(path, book.name); path }`，而本仓**只有 `detail` 设过 `env.bookData`、`content` 从未设过** ⇒ `book.type` 恒 `undefined` ⇒ 恒走 else ⇒ 交回一个 `result.indexOf("source")` 为 -1 时切出来的垃圾串（连 URL 都不是）。**两套编号别混**：`bookSourceType`（0 文本/1 音频/2 图片/3 文件/4 视频）是源的属性；`Book.type` 是书的位标记（`BookType.kt`：video 4 / text 8 / audio 32 / image 64 / webFile 128 / notShelf 1024），由 `BookSource.getBookType()`（`BookSourceExtensions.kt:131-139`）推出：`file(3)→136(text\|webFile)` · `image(2)→64` · `audio(1)→32` · `video(4)→4` · 其余 `→8`。**修法**：新增 `bookTypeOf(rule)`，`content` 起手补 `env.bookData = { bookUrl, name, type }`（Legado 传的是完整 Book），`detail` 的 book 桩同步带 type。**端到端**：真源 + 当日 `/story/` 页（★ 正文页是目录脚本拼的 `/story/...`，不是看书的 `/image/...`；不带尾斜杠才 200）117 个 `amp-img`，脚本写死的 `+25` 偏移正好对上 `<amp-img class="auto-style" src="` ⇒ 源规则未过期；修复前垃圾串 ⇒ 修复后 **116 张图片 URL**。**锁**：`content-booktype-592.test.ts` 4/4（content/detail 两路读 type · 同形态脚本抠图 · **防空转对偶**「文本源必须走 else」· 其余类型取值）。⚠️ 读 type 值不能让脚本直接 `String(book.type)`：图片源正文会再走图片抽取，纯数字文本被抽没（实测 `''`）⇒ 编进 `<img src="t…">` 才读得到。 | ✅ 10-24 |
| `#593` | **详情页上部区域（用户 10-24）**：① **封面高度 = 右栏信息区总高度**（从书名到「开始阅读」按钮）—— `.det-cover` 从钉死 `260px` 改 `height:auto` + `min-height` 下限，靠 `.det-top` 的 `align-items:stretch` 跟随（`CoverImage` 内部 `height:100%` + `object-fit:cover` ⇒ 比例变化由裁切吸收，不会拉变形）；② **书名不换行、超长截断 + hover tooltip 显示完整书名**（`.det-name-text` 三件套 + `title`）；③ **信息区每行都不换行、超出截断 + hover tooltip**（书名 · 作者 · 分组 · 分类全量补 `title`；分类行原本继承 `.tag-row` 的 `flex-wrap:wrap`，标签多时挤成两行、把右栏撑高 ⇒ 改 `nowrap` + 裁切，完整分类走容器 `title`）；④ 书名字号 -2（31 ⇒ 29）。 | ✅ 10-24 |


## BX. 2026-10-26（`#630` 目录并发按路由自适应）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#630` | **目录并发按路由自适应**（`#509` 的一刀切 4 改成「worker 16 / L1 4」）。★ 接手时是上个账号的**未提交半成品**，验证中挖出一个真 bug：探测「第 0 章」调的是 `tocEvalWorker()`（整批流水线 `for(;;)`，会把 1612 章串行跑完）⇒ 自适应实际退化成 conc=1，比固定 16 慢一倍（worker 路由 8018ms vs 6930ms；L1 16852 vs 14169）。**修法**：抽 `tocEvalOne(i)` 只求值单章、流水线复用；探测走 `await tocEvalOne(tocCursor++)` ⇒ 日志 `worker+1`、探测 4~45ms。**判据**：`js.ts` 埋 `__yueduRouteStats`（不从规则文本猜路由，L1 判据散在 4 个分支）；worker 路由配对复测 4 ⇒ 3.09/2.61 ms/章、16 ⇒ 2.61/2.46 ms/章（16 从不差于 4，最好快 15%，32 收益递减）；L1 路由单调恶化 l1-eval 累计 11.8s→20.7s→26.7s（墙钟 14.2→23.3→29.0s）⇒ 保持 4。**落地**：新 `model/toc-concurrency.ts`（四条安全规则：显式 env 全禁自适应 · <32 章不探测 · 无统计/无 JS 求值取 4 · `YUEDU_TOC_CONC_MAX` 默认 16 且非法值回落）+ 锁 `toc-conc-630.test.ts` 7/7。**生产**（同 bundle 背靠背 6 连测后 4 次均值）**5061ms → 3224ms（−36%）**，1612 章不变，`[stall]` 0。回退：`YUEDU_TOC_CONC=4`。★ 同日收尾复查发现 **`#631`**：`pnpm --filter @yuedu/web build` 自 `#605` 起失败（`java-net.ts` 从 zlib 导 `gunzipSync`），`apps/web/dist` 停在 10-24 01:29，3 批前端改动未进包 —— 已挂账未修。 | ✅ 10-26b |
| `#629` | **目录求值性能 20s→2.1~2.2s（1612 章生产，`[stall]` 0）**：推翻 `-25d` 的「与 `#624` reset 冲突」误判 —— 真因是 lib 顶层 `this` 与隐式全局都落在 realm 全局（`realm.reset()` 一次没改）。四处：lib scope 复用（对齐 `SharedJsScope.kt:103-124`）· natives 按 realm 缓存 · `RECYCLE_AFTER_EVALS` vm 档 100→1000（收益最大）· `src` 按需下发。三开关可回退。详见 `agent-changelog-2026-10-26a.md`。 | ✅ 10-26a |

## BY. 2026-11-06（`#782` 图片 worker 冷规则首图探测）

| 编号 | 内容 | 状态 |
|---|---|---|
| `#782` | **`#759` 残留：慢函数第一张图仍回主线程跑一次（有界）；阈值原为 512KB 经验值**：方案 B：冷规则首图 worker 探测（往返取样；慢⇒worker、快⇒L1），3s×4 最坏块 3004→32ms ⇒ 轮次 2026-11-05-12；阈值已实测标定并落地 **1MB**（空载上界 2.2/3.5MB、负载下包络 1.0~1.2MB；注释含 `with(scope)` 顶层计时坑）⇒ rounds 797 标定 / 799 落地。 | ✅ 11-06 |

## BZ. 2026-11-06（`#798`~`#801` 桌面端 exe 瘦身 / 歌词 / 全屏）

> 从 `docs/live/backlog.md` §5 折叠而来（`#802`~`#805` 入表导致 live 超 7500 字符）。

| 编号 | 内容 | 状态 |
|---|---|---|
| `#798` | 桌面端 exe 瘦身：语言包裁剪（`zh-CN`/`en-US`） | ✅ `release-799`：`locales` 55→2 项（41.58→0.97MB），便携 exe 77.50→71.02MB（-6.48MB） |
| `#799` | 便携歌词外部开关（env→旗标→偏好→默认 false）+ 重打 bundle/exe（无 minify） | ✅ 61/61 单测；`release-799` exe 74,468,627 B / SHA256 `BBCF6ACC…0001`；剩真机复核 |
| `#800` | `D7` 歌词「同下标换文本」重绘 | ✅ watch 依赖补前后句文本 + payload 指纹去重；3 单测；web 638/638；rounds 800 |
| `#801` | `D4` F11 全屏 IPC | ✅ App 全局 keydown → preload `toggleFullscreen` → `yuedu:fullscreen`；主进程按实时值取反；Web 回退 Fullscreen API；desktop 22/22；typecheck 8/8；rounds 801 |

## CA. 2026-11-06（`#806`~`#815` 阅读交互 / 打包收口）

> 从 `docs/live/backlog.md` §5 折叠而来（`#821` 双音色入表导致 live 超 7500 字符）。

| 编号 | 内容 | 状态 |
|---|---|---|
| `#806` | `D8` 标题栏悬停显隐（移出 3s 收起；触屏不启用） | ✅ 只切 opacity 不改高度；`toolPins`/`headerVisible` 未动；web 643/643 |
| `#807` | `D3` 正文右键菜单（复制/搜全书/加书签/朗读本段/切分页滚动） | ✅ 复用 `copySelection`/`searchSelectionInBook`/`addBookmarkFromSelection`；图片/PDF 保留系统菜单；web 643/643 |
| `#808` | `D9` 自动滚动（仅滚动模式） | ✅ RAF 匀速；滚轮/触摸/按键/换章/切分页停；朗读时拒启；速度存 localStorage；web 643/643 |
| `#809` | 九条「可直接做」统一重打收口 | ✅ `release-809/YueDu-portable.exe` 74,473,031 B / sha `AD43…F1C7`（+4,404 B vs 799）；包内后端 3 标识、前端 4 标识、main/preload 4 处均命中；locales 2 项；rounds 2026-11-06-13 |
| `#810` | 便携 exe 启动慢归因与优化 | ✅ 根因=portable 每次 `RMDir` 重解压 316MB/49 文件（热中位 46.4s、不复用）；新增 zip 目标，解压一次后热启中位 **7.8s（-83%）**；release-810 exe 74,473,027 B + zip 117,420,367 B；rounds 2026-11-06-14 |
| `#811` | P0 切分页后全交互失效 | ✅ 既有缺陷：偏好误用 `.se-body` + 回调自激重排；修=`pagedActive`+只读；r15 |
| `#812` | 逃生口：设置页模式入口 + 快捷键 | ✅ 可改 viewMode/pageAnim 并落盘；捕获阶段 `Ctrl+Shift+M` 回滚；r16 |
| `#813` | P1 页眉/标题栏隐藏仍占位 | ✅ 标题栏绝对定位（收起 12px 热区）；`.rd-tip-off` 不占位；r17 |
| `#814` | 自动滚动开关/滑块找不到 | ✅ 判定=(a) 折叠错面板；搬进样式面板；速度共用 `utils/auto-scroll.ts`；补点击/朗读停；r18 |
| `#815` | 划词菜单与右键菜单重叠 | ✅ 有选区右键不接管；无选区右键仅 3 项；两菜单同口径关闭 |

## CB. 2026-11-06 日终折叠（`#636`/`#638`/`#781`）

> 从 `docs/live/backlog.md` §5 折叠而来（`backlog.md` 只留未完成项；`#821` 双音色与 `#477` 观察项仍在 live）。

| 编号 | 内容 | 状态 |
|---|---|---|
| `#636` | `Reload`/qyyuapi 外链 JS 系（14~20 源） | ✅ 结案：引擎侧已修（`#708`，搜索 65s→2s）；剩 `URL 非法`＝源自身多站点探测缺书源变量 `url`/`urls`，归属源侧，引擎无可改项 |
| `#638` | `SELECTOR_MISS` 组（5 源） | ✅ 结案：3 正常 / 1 SafeLine 468 已修（`#705`）/ 1 域名过期；Lucky X 等新域未到，归属站侧 |
| `#781` | 爱丽丝源族定性 | ✅ 已定性（不推进）：`m.ailisw.com` 可用（需登录，重登先清 Cookie）；`.tw` 无账号未登；`als1010` 不验；`_____` 挂账；源未改 |

## CC. 2026-11-07 日终折叠（`D15` 结案）

| 编号 | 内容 | 状态 |
|---|---|---|
| `D15` | 桌面端运行时 Chromium：能否由用户安装时自行下载，或直接用系统自带浏览器 | ✅ 结案（11-07）：评估结论 **A 维持 Electron 单包**；换壳（WebView2/Tauri/Wails）需重写壳约 3,000 行、收益 25–30MB，不做。见 `docs/ref/d15-runtime-chromium-2026-11-07.md` |

## CD. 2026-11-08 日终折叠（`#857`/`#858`/`#859`）

> 从 `docs/live/backlog.md` §5 折叠而来（三项均于 11-08 结案，live 只留 `#477`/`#537`/`#821`/`#872`/`#873`）。

| 编号 | 内容 | 状态 |
|---|---|---|
| `#857` | 歌词体验包：Web PiP / 朗读控制 / 桌面歌词窗 | ✅ `25f6ddf`/`31769a6`/`144d347`/`1f7acab`：四态控件、三套样式收敛 `reader-float-shared.ts`、歌词 PiP 字号（原写死 22px）、播放/暂停/上下句、条形整行切换（~1.6s、400 字无丢失）、超宽 300 字 14 行；桌面歌词 14~40/6 文字色/6 背景色/透明度、可拖+锁定、入口迁到朗读设置面板。见 `rounds/2026-11-08-10`。平台限制：PiP 不能透明/去标题栏/点击穿透 |
| `#858` | B18 三态小窗 / 小窗阅读 | ✅ `c391416` 等：正常 1280×860 → 小窗·常规 420×320 → 迷你 240×180，分档落盘；小窗内直接读正文；入口收进「更多」；朗读浮条可拖记位。见 `rounds/2026-11-08-02` |
| `#859` | 仿真卷曲 dpr 1.5（`#854` 收尾） | ✅ `0e154a0`：`maxDpr` 封顶 1.5；dpr=2 vs 1.5 对照（fps 56.0 vs 55.8）；真机 GPU 平滑度仍属未测。见 `rounds/2026-11-07-21` 追加 |

