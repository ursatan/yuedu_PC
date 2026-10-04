# Agent Changelog — 2026-12（轮换后的新文件）

> ⚠️ **为什么文件名是 2026-12，但内容里还有 2026-10 的条目**
> `docs/README.md` 的规则是「**logs 单文件到 8000 字即新建下一个月度文件**，旧文件**保留不动**」。
> `agent-changelog-202611.md` 于 2026-10-02 达 **26114** 非空白（阈值 8000）⇒ 按规则开本文件。
> logs 的另一条铁律是「**只追加，绝不修改删除已有内容**」⇒ **不能把旧条目搬过来**，
> 所以本文件里**继续按实际发生日期记 2026-10 的事**，只是物理上换了一个文件。
> ⇒ **查历史先翻 `202611.md`（及更早）**，别以为「文件名叫 12 月 ⇒ 内容都是 12 月」。

---

## 指针

| 时段 | 去哪看 |
|---|---|
| 2026-10-02 起（含 `#203` 之后） | 本文件 |
| 2026-10-01 ~ 10-02（`#201`~`#203`、`#213`~`#215`） | [`agent-changelog-202611.md`](agent-changelog-202611.md)（26KB） |
| 2026-10-01 及以前（`#178`~`#200`） | [`agent-changelog-202610.md`](agent-changelog-202610.md)（19KB） |
| 2026-09 及以前 | [`agent-changelog-202609.md`](agent-changelog-202609.md)（64KB，含第 1~27 批明细） |
| 第 1~23 批的完整过程快照 | `../archive/handover-changelog-20260928.md` |
| 逐条任务编号与提交号 | [`../live/backlog.md`](../live/backlog.md) §9 已归档 |

---

## 2026-10-02（`#203` TTS 朗读交付）

### a. 三个小步提交（一个需求一次提交，为的是 429 截断后能回到正确进程）

1. `da3b1b0` **纯逻辑**：`utils/read-aloud-core.ts` + `tests/read-aloud.test.ts`（11 条）。
   分句（`Intl.Segmenter` / 退化切分）· 跳纯标点单元 · 语速换算 `(v+5)/10` · 章内偏移→句子定位。
   **每个常量都标了上游出处**（`AppConfig.kt:398` 默认 5、`dialog_read_aloud.xml` 的 `android:max` 45/180）。
2. `1ed9d26` **状态机 + 接线**：`stores/read-aloud.ts`（472 行）+ `ReadAloudBar.vue` + `ReaderOverlay` 入口。
3. `c184f38` **探针 + 两处真缺陷修复**（见下）。

### b. 关键设计决定（都写了理由，将来别推翻）

- **暂停 = `cancel()` + 记住句内偏移**，**不用** `speechSynthesis.pause()` ——
  Chromium 上 pause/resume 对长文本不可靠（会停、resume 常不效）⇒ 与上游 `pauseReadAloud → playStop` 同款。
- **不做音调**：上游全仓 grep 过，`dialog_read_aloud.xml` 里**没有** pitch 控件。
- **不做按页朗读**：Web 阅读器是**连续滚动**，「页」不是稳定单位；「跟随位置」改为滚动到当前句所在段。
- **偏好落 localStorage**：`AppConfig` 的 `ttsSpeechRate` / `ttsFollowSys` 等在本仓契约里**没有对应实体**
  ⇒ 按项目约定不硬塞 user 端点、不造第二份真相源；读回时逐字段白名单校验。
- **浮条走正常流**而非 `position:absolute`（`.se-panel` 已是 column flex）⇒ 正文自动收窄；
  顺带修 `.se-body` 缺 `flex:1; min-height:0`（flex 子项默认 `min-height:auto`，正文一长浮条会被顶出浮层）。
- **入口三态点击**：未展开→展开 / 已展开→收起 / **正在念→停止**。不给「点了没反应」的分支。

### c. ★ 探针抓到的两个真缺陷（都是**静默**故障：不报任何错）

1. **`advance(1)` 传的是绝对下标，不是「往后一步」**
   ⇒ 每次句末都从**第 1 句**重新找，永远返回同一下标 ⇒ `index` 卡死、**一直重复念同一句**。
   改成无参 `advance()`（内部自己算 `index + 1`），从根上不给传错的机会。
2. **`finish()` 漏重置 `chaptersDone`**
   ⇒ 用户设「读 2 章停」，读了 1 章手动停止，再开始时计数是 1 ⇒ **读完第 1 章就停**。
   上游在 `onCreate()` / `onDestroy()` 都写 `chapterStopTimer.clear(); chapterToStop = 0`。

### d. ★ 探针自己写错的三处（先怀疑预期，再怀疑代码 —— 技能第 5.8 条）

① 「停止后浮条自动收起」**写反了**：上游 `ReadAloud.stop()` 只发 Intent，浮条由 `bottomDialog` 独立管理
（`ReadAloudDialog.onFragmentCreated` 才 dismiss）⇒ **停止 ≠ 收起**，改断言并把理由写进注释。
② 为伪造媒体源去改 `reader.detail` 是**破坏性操作**（reader watch 着它，会连带清空 `chapter`），
把后面两段全带崩 —— 看着像代码 bug，其实是我自己砸的。改成不碰运行时状态的等价断言。
③ 「关浮层后日志为 0」：日志清零发生在 `play()` **之前**，而 `play()` 本身已提交 1 句 ⇒ 恒 ≥1。
改成记基准值比「有没有再增加」。

### e. 探针做法（`scripts/probe-203-read-aloud.mjs`，**60/60**）

- 无头 Chromium **没有 TTS 音色**（`getVoices()` 空）且真的发声在页面上**无任何可观察痕迹**
  ⇒ 注入替身引擎（`readAloud.__setEngine`，经 `main.ts` 新挂的 `window.__pinia` 调试口），
  **只替掉最底层发声、状态机跑真代码**。`createWebSpeechEngine()` 本身靠单测 + 「不可用时如实报错」覆盖。
- 期望句子表由**探针自己**按「段落用 `\n` 连接 + 句末标点切」重算，**不引用被测常量**（否则是空转）。
- 覆盖 A~L：入口三态 · 逐句推进 · 暂停续读（boundary 偏移 + 续读文本逐字）· 上下句 · 语速换算 ·
  定时/章节停/**非法输入回落 0** · 章尾自动续章 · 入口守卫 · 停止 · 章节停实证 · 关浮层即停 · 页面零告警。

### f. 验收与已知无关失败

- 探针 **60/60**；全仓 `pnpm -r typecheck` **6 包 0 错误**；测试 940 项 **939 绿**。
- ⚠️ `apps/server` 的 `login-window.test.ts` 有 **1 项既有失败**（「登录窗口应只有 1 个标签，实际 2 个」），
  **与本轮无关**（本轮只改 `apps/web` + `scripts/`），未处理。

### g. 收尾：`project-status.md` 第二次瘦身 + logs 轮换（本条即轮换后写入的第一个条目）

- `project-status.md` 一度 5742 非空白（阈值 4500，容忍 5000）⇒ 压到 **4464**。
  做法遵守「**瘦身只压长度、不删信息**」：`#141`/`#144`/`#188`-`#191` 四行**原文一字未改**外移到
  `archive/backlog-archive.md`（该文件已有同性质的「早期行外移」段，直接续在同一张表下），
  project-status 换成**一行指针**；另删掉三处**纯重复**表述（顶部「下一项回主线」与「当前核心目标 ①」
  讲的是同一件事、两条「本文件已精简」警告、待办段的两处同义长句）。
- `logs/agent-changelog-202611.md` 已 **26114** 非空白（阈值 8000）⇒ 开 `202612.md`。
  本条即写入新文件的第一条；旧文件**一条不删不改**（logs 铁律「只追加」）。
  ⚠️ 因此**文件名月份 ≠ 内容月份**，查历史要往下翻。

## 2026-10-02（`#204` 封面自定义 UI ＋ 用户 Add「点书架封面无响应」）

### a. 三个提交
1. **Add 1（点封面无响应）** —— `ShelfView.vue` 的 `.poster` 加 handler + `pointer-events` 修正。
2. **`#204` 正体** —— `CoverEditorDialog.vue`（新）＋ `apps/server/src/index.ts` 4 个端点
   ＋ `user-data.ts` 3 个封装 ＋ `user-map.ts` 走 `displayCover` ＋ `stores/reader.ts` 透传两个封面字段。
3. **探针** —— `scripts/probe-204-shelf-cover.mjs`，**50/50**。

### b. Add 1 的根因（很典型）
`.poster` 一直有 `cursor:pointer`（说明设计上本就该可点），但**没挂任何 handler**；
卡片根节点是 `@click="manageMode && toggleSelect(...)"` ⇒ 非管理模式下条件恒为 false ⇒ 点了什么也不做。
★ 修时差点再踩一次老坑：封面 handler 若不 `.stop`，会冒泡到卡片根节点 ⇒ **管理模式下 `toggleSelect` 走两遍
= 「加了又删」= 点了没反应**（与 `#214` 那次 checkbox label 冒泡同类）。所以 `@click.stop` 是必须的，不是可选的。

### c. ★ `#204` 的真正堵点：「最后一段没接线」
契约有 `customCoverUrl` · SQLite 有列 · 映射有读写 · `displayCover()` 有优先级函数 ——
**全都现成**，但 `contractToShelfBook` 写的是 `cover: c.coverUrl` ⇒ 用户换的封面**存了但永远不显示**。
这类缺陷最难被测出来：单测全绿、端点全通、字段全在，只有走完整链路才现形。

### d. ★ 两个必须记住的坑（本仓反复出现）
1. **`PUT /api/user/books` 是「整条 upsert + 缺字段补默认值」** ⇒ 拿它改单个字段会把没传的字段
   **重置成默认值**（实测丢 `durChapterIndex` 阅读进度）。封面三个端点一律 `getBook → 改一项 → upsertBook`。
2. **`ShelfBook.key` 是「解码后」的 key**（`decodeItemKey(c.bookUrl)`），而服务端 `bookUrl` 是「编码后」形态
   ⇒ 直接发 `b.key` 得 **404 `BOOK_NOT_FOUND`**（探针抓到的，界面只显示 `BOOK_NOT_FOUND` 五个字）。
   凡是把 `b.key` 当 `bookUrl` 用，**必须过 `encodeItemKey`**。
3. **blob key 不要直接拼 bookUrl**：本地书 bookUrl 形如 `loc_book%00{"fileName":"…"}`（含 `: { } " %`），
   塞进 URL 要重度编码（`%2500` 表示「key 里有 `%00`」），**任何一层多解码/少解码一次就 404** ⇒ 改用 sha256。

### e. ★ 对话框挂载：`v-if` 要挂在**稳定字符串**上
用 `v-if="coverEditBook"`（书对象）时，换完封面 `hydrateShelf()` 换掉整个 books 数组 ⇒ 对话框**当场消失**
（用户刚点「清除」，框就没了、没法接着操作）。改挂 `coverEditKey`（稳定 key 字符串），
并让 `onCoverDone` **先 hydrate 再让 UI 反映新状态**，否则 `hasCustom` 拿到旧数据、清除按钮亮错。

### f. ★ 探针自己写错四处（先怀疑预期，再怀疑代码 —— 技能第 5.8 条）
① 标记函数 `MARK()` 定义了却**没写进测试文件** ⇒ 断言永假（比没断言更坏：让人以为验过）；
② 断言「进的是第几章」而**预设错了章名**（本地书首标题前空内容 ⇒ 首章是「前言」，`#202` 的既有行为）
⇒ 改成**比对两条路径的状态**（书名 + 章序号 + 章数），而不是「我以为的章号」；
③ 浮层**先渲染、目录后到**，早抓一次拿到 `chapterIdx=-1` ⇒ 「同一章」断言永真
⇒ `waitFor` 条件必须含「目录已到」；
④ 书名从 `.se-head strong` 取 —— 它 `v-if="!r.chapter"` **只在详情视图渲染**，进正文后节点不存在 ⇒ 取到空串。
★ 顺带查出**独立缺陷 `#217`**（本地书正文 `originName` 落库为空 ⇒ 正文一片空白），已挂账不混进本轮。

### g. 验收
探针 **50/50**（两次独立跑 + 换 CDP 端口复核；临时实例 :3413，**用户的 3000 全程未碰**）；
全仓 typecheck **7 包 0 错误**；全量测试 **939/939 全绿**（core 433 · web 182 · facade 34 ·
maccms 40 · legado 224 · server 26）。⚠️ 顺带确认：上一轮记的 `apps/server` `login-window.test.ts`
那项失败，本轮**已不复现**（26/26 绿）。

## 2026-10-02（`#218` 界面挤占与生命周期：Add 1a/1b/2）

### a. Add 1a：朗读浮条 / 设置面板挤占阅读界面
- ★ **根因**：`.al-bar` 是 `.se-panel` 的 flex 子项、走正常流 ⇒ 吃正文高度；
  `.al-set`（`max-height: min(46vh,320px)`）也在流内 ⇒ 展开时**把正文压窄**。
- 修：整条改 `position:absolute` ⇒ **脱离文档流 ⇒ `.se-body` 不知道它存在 ⇒ 正文宽高逐像素不变**；
  折叠态只留右下角圆形 FAB（`▶`/`⏸`），点它才铺开；设置面板浮在浮条**上方**。
- 浮条本体也收窄：全展开一行要 505px（面板 920px）⇒ 隐藏「语速数值」（在 `title` 与设置面板里都有）
  与「已读 N 章」chip ⇒ **信息不丢，只是不常驻**。
- ★★ **`defineModel` 在这种场景不可用**：父组件 `alOpen.value = true` 时，false→true 的变化
  **发生在父侧**，子组件内部那个 model ref 不会被同步改写 ⇒ watch 永不 fire。
  症状极像坏了：点入口、按钮文案已变「收起朗读」、FAB 出现了，但整条不展开。**用显式 prop + emit**。
- ★★ **折叠 ≠ 卸载**：最初写「收起 ⇒ emit `update:open=false`」，而 `v-if` 是 `(alOpen || al.active)`
  ⇒ 组件被卸载，而**折叠态的 FAB 就在组件内** ⇒ 连圆钮一起消失。两种「收起」必须分开：
  · `⌄ 收起条` ⇒ 组件保留、只切 `expanded`（等下还要接着听）
  · `■ 停止` / 离开正文 ⇒ emit false、组件卸载（不听了就别占版面）
- ⚠️ 定位上下文：浮条挂在 `.se-mask`（`fixed` 整屏）下 ⇒ `right/bottom` 用 `clamp()` 夹在**视口内**。
  曾试把它移进 `.se-panel`，那样定位虽对但 Vue 在该分支下不渲染（现象记录在案）。

### b. Add 1b：关闭阅读界面 ⇒ 自动停止 + 收起（★ 判据选错就修不到）
- 离开正文有**两条**路径（`onKey` 的 Escape 分支写得很清楚）：
  ① `close()` 关整个浮层（`r.open` → false）② `reset()` **只退回详情/目录**（`r.open` 仍 true）。
- ★★ 只盯 `r.open` ⇒ **在正文里按 Esc 会留下一条还在念、还挂着的浮条**（探针实测抓到：
  `state` 已 idle 而浮条仍在）。⇒ 判据取 `r.chapter`（有→无），两条路径一次覆盖。
- 与上游的差别**有意为之**：上游 `ReadAloud.stop()` 只发 Intent，浮条由 `bottomDialog` 独立管理
  ⇒ 上游「停止 ≠ 收起」（`#203` 取证过）。本条是 Web 端产品决定：正文都退出了，浮条没意义。

### c. Add 2：换封面入口挪到封面左上角
- 从底部浮层（与「详情/继续」抢位）挪到封面**左上角**：SVG 图标 26×26、**常驻可见**
  （hover 才现等于藏起来）、hover 出 `title` tips、带 `aria-label`。
- 与管理模式复选框 `.pc-check` **同位置但互斥**（`v-if` / `v-else`）—— 不会重叠。

### d. 探针与验收
- 新增 `scripts/probe-ui-aloud-cover.mjs` **50/50**（**连续 5 次稳定**；临时实例 :3414，3000 全程未碰）。
  ★ 判据核心是**几何**：`.se-body` 的宽/高/上边距在「无浮条 / 展开浮条 / 展开设置面板 / 只有 FAB」
  四种状态下必须**逐像素一致**；浮条与设置面板必须 `absolute` 且**完全落在视口内**。
- ★ `#203` 探针同步更新：J 段「停止后浮条仍在」是**旧需求**（对齐上游「停止 ≠ 收起」），
  被本轮用户要求推翻 ⇒ 改断言（**不是代码回归**），旧断言原文保留在注释里。更新后 **61/61**。
- 全仓 typecheck **6 包 0 错误**；全量测试 **939/939 全绿**。
- ★ 探针自己写错六处（先怀疑预期，再怀疑代码）：
  ① 模板字符串内注释里写了反引号 ⇒ 提前闭合，报「missing ) after argument list」（像语法坏了，
     实际是页面里少截了一段代码）；② 位置判据取错参照物（`right:14px` 相对 `.se-mask` 不是 `.se-body`）；
  ③ Esc 派发到 `document`（监听在 `window`）；④ 三处裸 IIFE 没 `return`；
  ⑤ 替身引擎不回调 `onStart` ⇒ `isPlaying` 偶发不翻真（单次跑看不出，跑三次才抓到）；
  ⑥ C2 段注入正文后 `nav` 重开阅读器会冲掉注入 ⇒ 改成**重试式**（每轮重新注入 + 重新点，
  靠状态真翻转而不是 sleep 硬等）。

## 2026-10-02（`#219` 朗读跟随定位 + hover 浮现 + 设置面板关闭按钮）

### a. 换封面 SVG 图标：hover 才浮现
- 用户二次纠错：应「鼠标移入封面时浮现，和详情、继续按钮一样」。我第一版做成**常驻**，
  理由是「hover 才现等于藏起来」—— 但用户要的是**行为一致**，不是我替他们决定的可见性。改。
- ★ 默认态必须 `opacity: 0` **且** `pointer-events: none` —— 只藏不设 pointer-events 的话，
  会留下一枚**隐形按钮**挡在封面上，「点封面进阅读」直接失效（探针专门断言了这条）。
- 另加 `:focus-visible` 时也浮现 —— 键盘用户不能只靠 hover。

### b. ★★ 跟随朗读位置：「定位错乱 / 一直向下滚 / 下一句跳回顶端」
**取证过程**（每一步都先怀疑预期、再怀疑代码）：
1. 探针显示 `scrollTop` 恒 0 ⇒ 以为 `followReadAloud` 没执行；
2. 加临时诊断（写 `window.__diag` 而非 console —— `Runtime.consoleAPICalled` 在导航后不可靠）
   ⇒ 证实 watch fire → emit → `bodyEl` ok → `target` 找到 → `scrollIntoView` **都调了**，但 `scrollTop` 不变；
3. 手工 `scrollIntoView` 到第 20 段**有效**（0 → 375）⇒ 差别在于**目标段是否在视口内**。
⇒ **真因**：对每一句无条件 `scrollIntoView({block:'center'})` ——
  目标段在视口内（尤其中央附近）时浏览器**不滚**；落在视口**边缘**时又被拉回中央
  ⇒ 句子推进时页面来回抖 = 用户说的「一直向下滚、下一句又跳回顶端」。
**修法**：先判「是否已在舒适可视区」（上下各留 12% 安全边距），在区内**完全不动**；
要滚用 `block:'nearest'`（滚到刚够看见，而不是每次强制居中）。

### c. ★ 当前朗读段常亮（用户「当前句子应变色提醒，读完本句色恢复」）
- 新增 `.rd-content p.rd-speaking`：淡底色 + 左侧竖条（**不遮字** —— 朗读时要能看清字）。
- ★ 为什么**不用** `rd-flash`：那是 1.5s 后自动消失的动画（给「用户点了一下跳转」做反馈），
  而朗读是**持续**行为 ⇒ 读完就没了 = 等于没提醒。
- 为什么按**段**高亮而不是句：渲染粒度是 `<p data-p="段号">`，没有句级节点；
  做句级要给每句再包一层 span（会同时影响划线/选区/搜索三套逻辑，代价远大于收益）。
  **段级高亮 = 用户看到的正是「这一段正在被读」**，句级定位（`currentPos`）仍用于滚动。
- 清除时机：读完整句自动换段（旧段先清）· `al.state` 变 `idle`（**所有**停止路径都覆盖）·
  离开正文（`r.chapter` 有→无）。逐路径加必然漏，用状态判据一次覆盖。

### d. 设置面板右上角关闭按钮
- 之前只能点浮条上的「✕ 收起」或「⚙ 设置」才关，而面板浮在正文上方时那两个按钮离它很远。
- 按钮 `position:absolute` 右上角 ⇒ 不占面板内一行的宽度；同时给首行（音色下拉）留 30px 右内边距。

### e. ★★ `#217` 的结论被本轮取证**推翻**（纪律：别把文档里的真因当事实）
原登记「`originName` 落库为空 ⇒ 取正文 500 文件名越界」。实测**走前端导入不复现**：
`bookUrl` 形如 `loc_book://文件名.txt` ⇒ SQLite `origin_name` **有值**、`GET /api/local-books/content`
**正常返回正文**。当初判定「复现」的那次是**用 python 直接 import**，`bookUrl` 形如
`loc_book%00{"fileName":"…"}` ⇒ **另一种形态**。
⇒ 真正的缺口是**服务端不校验 `bookUrl` 与 `originName` 的一致性**（脚本 / curl / 手改 DB 写的书都会中招），
已按此改写登记与修法建议。

### f. 探针与验收
- `scripts/probe-ui-aloud-cover.mjs` 扩到 **75/75**（连续 3 次稳定；:3414，3000 未碰）。
  新增：F 换封面图标 hover（★ **无头 Chromium 的 `Input.dispatchMouseEvent` 不产生 CSS `:hover`**，
  改断「样式表里有 hover 规则 + 默认态确实不可点」）· G 跟随不抖动（**用滚动轨迹的方向反转次数**当抖动指标）
  + 高亮（高亮段号必须**跟着朗读位置**）· H 设置面板关闭按钮。
- `#203` 探针 **61/61 无回归**；typecheck 6 包 0 错；全仓测试 **939/939 全绿**。
- ★ 探针自己写错五处：① `console.log` 的诊断在导航后抓不到（改写 `window.__diag`）
  ② 注入多段正文放在**点「开始」之前** ⇒ `openShelfBook` 重拉真实正文覆盖它（`p` 数=0，后面全红，
  看起来像功能坏了）③ 每段只 1 句 ⇒ 「读完本句换段」判据不成立（段内本就不该换）
  ④ 正则写成 `/^\\d+$/`（匹配字面反斜杠+d）⑤ 「停止后高亮消失」在**朗读已自然结束**时点停止
  = 空操作（永假）⇒ 改为「确保在朗读中再点」。

## 2026-10-02（`#220` 高亮跑偏 / 滚动定位 / 点朗读即开播 / 暂停判据）

### a. ★★ 高亮跑到后面（用户「读的是 2 位置文字，高亮已跑到 3 位置；读下一段时高亮会回来，然后自己向下跑」）
- **根因**：`onBoundary` 原写 `innerPos.value + charIndex`（**累加**）。
  而 Web Speech 规范原文：`charIndex` 是「the zero-based character index into the
  **original utterance string**」= 相对**本次 utterance 文本**的**绝对**索引，**不是增量**。
  第一句 `innerPos=0` 时侥幸对；一旦暂停后恢复（`innerPos>0`）就**成倍放大**。
- **修**：`innerPos = clamp(base + charIndex, 0, cur.text.length)`（**赋值**），`base` 是本次
  utterance 的起始句内偏移（`sliceFromInnerPos` 已用它）。收敛到句长内 —— 少数引擎会报句末。
- ★ **参考用户提供的起点听书脚本**：它是**每个段落一个 utterance**，高亮与朗读按**同一个段号**
  推进 ⇒ 天然同步、不存在偏移换算问题。本仓按**句**切分（跟随更准）⇒ 必须自己守住这个换算。
  这条差异已写进代码注释，别照抄脚本。

### b. ★ 入口三态的判据不能用 `active`（用户「点已暂停（点此继续）→ 变回朗读，朗读未恢复」）
- `active = state !== 'idle'` ⇒ **`paused` 时也为 true** ⇒ 暂停后点「点此继续」**实际执行的是「停止」**：
  `finish()` 清掉句子表与位置 ⇒ 文案变回「🔊 朗读」、声音停、**位置也丢了** ⇒
  用户必须再点一次浮条里的「▶ 朗读」（而且从头念）。
- 「点了没反应」和「点了做错事」同样糟，**判据选错就修不到**。
- **修**：分别判 `isPlaying`（→ 停止）/ `isPaused`（→ `resume()`）/ 否则（→ 展开 + `play()`）。
  `resume()` = `play()`，从 `index`/`innerPos` 续读 —— 对齐上游
  `TTSReadAloudService.resumeReadAloud()` = `super.resumeReadAloud()` + `play()`。

### c. ★★ 修「本地书正文永远空白」（`#217` 的真因）—— 三个缺陷叠在同一条链路上
1. `it0.value = { payload: b.payload }` —— `b.payload` **本身就是载荷**，这里**又包一层**
   ⇒ `itemKey(src, {payload:{…}})` 算出错误 bookUrl。正解：`it0.value = { ...b }`。
2. `getLocalBookContent` 用 `q()`（`URLSearchParams`）⇒ 把 `%00` **再编一层**成 `%2500`
   ⇒ 服务端解出**字面 `%00`** 而非 NUL ⇒ `store.getBook()` 查不到。正解：`encodeURIComponent` 只编一次
   （`%00` 本身是合法转义，会原样保留）。⇒ 新增 `qBookUrl()`，本地书相关端点全用它。
3. ★ **最隐蔽：路径前缀错** —— 它用 `req()`，而 `req` 的 BASE 是 **`/api/user`**
   ⇒ 打到 `/api/user/local-books/content`，而服务端路由是 **`/api/local-books/content`**
   ⇒ **404 被兜底成「正文为空」**（**不报错**，最难查的一类）。
   同一文件的 `importLocalBookFile` 用的是 `fetch('/api/local-books/import')` 绝对路径 ⇒ 两者不一致。
- ⇒ `#217` 登记的「`originName` 落库为空」**是错的**（库里一直有值）；真因是上面这三条。

### d. 探针自身问题（★ 先怀疑预期，再怀疑代码）
- `#203` 探针 B 段断言**随需求变过一次**（`#219` 改成「点一次就开播」）：
  旧断言「再点入口 → 浮条收起」现在**反了**（第二次点走的是「正在念 ⇒ 停止」）。
  已按新语义改写，**旧原文保留在注释里**（别照抄回）。
  C 段前置也从「暂停」改成「完全停止」—— 暂停会保留 `index`，那样验不到「从头切句」。
- `#219` 探针的 `seedLocalBook()` 用 curl 导入**没带 `bookUrl`** ⇒ 走 core 的 `loc_book://` 形态，
  而前端算的是 `loc_book%00{…}` ⇒ **对不上** ⇒ 点「▶ 开始」进不了正文 ⇒ 25 项全红，
  看起来像「朗读功能坏了」。已改成与真实前端逐字一致的形态。
  ⚠️ **这处改动本轮尚未跑探针验证**（临时实例在验证前被中止）—— 下次起实例要补跑。
- 探针里的空 IIFE 缺 `return`、`window.__cb = null` 与 `emitEnd` 顺序等，都是同一类：
  **替身引擎不严格按规范回调 ⇒ 探针的时序假设不成立**。

## 2026-10-03 · `#238`~`#242` 用户五条 Add（已交付 `e4efb4d`）

### `#238` 源置顶：允许多源置顶 + 持久化 + 即时响应

- ★ **根因一：前端的置顶判据在数学上只可能有一个成立。** 原判据是「`customOrder`
  **严格小于其余所有源**」⇒ 无论怎么点，**永远只有一个源**满足 ⇒ 用户看到的正是
  「点多个源置顶，多个箭头变置顶箭头，刷新后只有最后置顶的源在顶端、箭头加横线，其他还是单箭头」。
  ⇒ 改为**服务端维护有序名单** `<DATA_DIR>/source-pins.json`（`ids` 索引 0 = 最顶，
  `saved` 记每个源**置顶前**的 `customOrder`），`publicSource` 逐源给 `pinned`，前端不再猜。
- **排序沿用 Legado 同一套语义**：`BookSourceViewModel.topSource` 是
  `minOrder - 1 - index`（`F:/legado/.../BookSourceViewModel.kt:32-40`）；
  本仓取 `base - n + i`（`base` = **非置顶源**的最小值，`i` = 名单下标）⇒ 最顶那个最小、
  整组排在所有非置顶源之前、组内顺序 = 用户的置顶先后。最后置顶的排最顶（`unshift`）。
- ★ **「置顶持久化？」——原来做不到，且「排回原位」在原实现下是原理上不可能的**：
  置顶把它覆盖成了 `min−1`，那个数字**不含任何原信息**，服务端算不出来；
  前端虽然记住了原值，但那是**内存 `Map`** ⇒ 刷新即丢。名单落盘后取消置顶**精确**还原
  （探针验 `customOrder 486 → 486`）。
- ★★ **名单绝不能挂 `hub.storage`**：`createFileKeyValueStore` 是「内存 Map + **300ms 防抖**写文件」
  （`packages/core/src/store.ts:62-68`）。探针实测：连续置顶/取消后**直接 kill 进程**，
  `kv.json` 里**一个键都没有** —— 而**同一时刻 `customOrder` 已经写进源文件落盘了**
  ⇒ 重启后「顺序还是置顶后的样子，却没有任何源被标记为置顶」，且原值也丢了，
  用户再点一下会**把它再排到最顶**而不是取消。**这是「数据写了一半」的不可逆损坏。**
  ⇒ 改独立文件 + **同步写**（临时文件 + `rename` 原子替换）。推广规则见 `MEMORY.md`。
- ★ **「点击置顶，过了一小会儿才动起来」的根因不在动画**：
  原实现每次置顶后 `await loadMeta(true)` —— 那是**重新拉全部 570 个源**的元数据（几百 KB JSON + 整表重渲染）。
  ⇒ 改为服务端回 `pinned` + `customOrder`，前端**就地更新那 1~3 行**，`computed` 排序自然重排。
- 顺带：源被删时清掉名单里的悬空 id（否则它一直占着一个排序位）；`pinRank()` 从 `customOrder`
  反推「排第几」供 tooltip 说清「已置顶（第 2 位，最后置顶的排最顶）」。

### `#239` 源类型筛选/统计全落「文本」＋ 影院发现页移除类型筛选

- ★★★ **真因不在代码 —— 3000 上跑的是旧 bundle。** `curl /api/sources` 实测：
  响应里 **`sourceType` 字段压根不存在** ⇒ 前端 `s.sourceType ?? 'text'` 把 570 个源
  **全部**算成文本（截图正是「文本 570，其余全空」）。重打 bundle 后实测分布
  **text 390 / image 58 / audio 14 / video 11 / file 8**；并用磁盘源数据独立核对过
  （`bookSourceType` 0:394 / 2:58 / 1:14 / 4:10 / 3:8）⇒ 逻辑本身没错，**只是没生效**。
  ⇒ **推广：判「功能没生效」之前，先量「跑的是哪一份」**（`curl` 看真实响应），别急着改代码。
- **影院发现页移除类型筛选**：不是偷懒，而是**恒等筛选** —— 服务端 `sourceTypeOf` 对 maccms 引擎
  **硬返回 `'video'`**（`index.ts`）⇒ 那一栏只可能一个选项有数字，其余恒 0。
- ★ **隐藏控件时必须清掉已选值**（新增 `discKind` watch）：否则「书院里选了图片 → 切到影院」
  会带着一个**看不见却仍生效**的条件把影院列表筛成 0 条，而界面上没有任何控件能说明原因。
  这是本仓反复出现的「下拉里挂着却 0 条」的**隐形版本：控件都不见了**。

### `#240` 页眉/页脚虚线·点线只应画一条边

- **真因**：`ReaderTipBar.vue` 用了 `border-style` **四边简写**，而 `.rd-tip-header` 只声明了
  `border-bottom: 1px` ⇒ 其余三边的 `border-width` 仍是初始值 `medium`（约 3px），
  而 `border-style: dashed` 把那三边的 style 也改了 ⇒ **凭空长出 3px 虚线框**。
  实线没事（走单边 `border-bottom`）、双线/波浪也没事（走 `::after`）—— 只有虚线/点线中招。
- 修法：按方向的单边属性（页眉 `border-bottom-style` / 页脚 `border-top-style`）。

### `#241` 发现页切分类 / 切源：等待还是中断？

- **原行为是「排队」**：`load()` 里 `if (b.loading) { b.queued = …; return }` ——
  等当前这次跑完再补跑。慢源（🏷七猫[官方]v3.1 的 `exploreUrl` 有 41 个 URL 项 + 游客登录，
  单次 home 2~5s）下点新分类要干等。
- **改为中断**（用户「按更好的体验去优化」）：`AbortController` + **请求序号双闸**。
  ★ `abort()` 后**旧请求仍有可能已经 resolve**（它刚好在 abort 生效前跑完），
  而 `await` 无论如何都会拿到那个值 ⇒ 光靠 abort 会出现「慢请求后到、覆盖新分类」这种最难查的竞态。
  ⇒ `seq` 自增，写 `b.items` 前核对 `seq === b.seq`。
- `loadMore` 翻页**只读序号不自增**（它是同视图的延续；换分类时由那次 `load` 整体换掉内容）。
  `runAction` 的 `signal` **只给 fetch、不能进 body**（否则会被 `JSON.stringify` 序列化成 `{}` 发给服务端）。
- 对齐 Legado `ExploreAdapter.Type.select.onItemSelected`（写完 infoMap **必定**执行 `kind.action`，
  没有任何「等上一次」的路径）。
- ⚠️ **不省源站带宽**：abort 只断浏览器侧的等待与响应体传输，服务端已发出的请求仍会跑完。
  省的是「用户的等」和一份响应体。

### `#242` 端口 3000 占用：重启拉起的后台服务关不掉

- ★ **实测取证**（不猜）：`netstat` 拿到占用者 PID 23304，`Win32_Process` 查得
  **PPID 12816 已 GONE** ⇒ 典型孤儿 ⇒ 它是 `#225` 重启端点用 `detached: true` 拉起的后台进程，
  **本来就没有控制台** ⇒ 用户「关掉 cmd 窗口」这个动作**杀不掉它**。
  这就是用户「关了窗口 → 新窗口报端口占用 → Web 端又显示在线」的全部成因。
- 用户看到的「⚠ 离线（本地可用），隔一段时间又正常」= **重启窗口期**（前端 ping 失败）
  + 随后新进程起来，**不是数据丢失**。
- 三处修：① 启动写 `<DATA_DIR>/server.pid`（pid/port/argv/startedAt），退出时清理；
  ② 新端点 `POST /api/system/shutdown` + 侧栏「停止」按钮（与「重启」成对）；
  **Electron 托管形态明确拒停**并说明原因（外壳看门狗会把它拉回来）；
  ③ `start-server.bat` 端口冲突时读 PID 文件核对：确认是本项目的 ⇒ 提示「关窗口没用」并询问停掉重启；
  **核对不上（旧 bundle 起的）⇒ 不自动杀**，如实说「无法确认归属」再问。
- ★ **`app.close()` 要等所有连接关掉，而本端点自己那条 keep-alive 还没断** ⇒ 可能长时间挂着，
  把排在后面的清理饿死 ⇒ **清理动作必须排在 `app.close()` 之前**（探针第一次就踩到：
  服务确实退出了但 PID 文件留着）。
- ★ **bat 陷阱**：`if (…)` 括号块内 `%VAR%` 是**解析期**展开，块内设的值读出来是空
  ⇒ 这类逻辑写成**平铺 `label` + `goto`**。两个分支都用临时 bat 实测过（匹配 ⇒ OWN=21360 / 不匹配 ⇒ OWN=NONE），
  且保持**纯 ASCII**（cmd.exe 按 GBK 读 bat，非 ASCII 会导致解析失败）。

### 探针与验收

- 新增 `scripts/probe-238-242.mjs` **31/31**：真 481 源、真重启验持久化、真源目录零改动自检。
  ★★ **探针会改真数据**：置顶/取消会 `persistSource` 把 `customOrder` **写回源文件**
  ⇒ 探针**必须用源目录副本**（`fs.cpSync`）。第一版没拷，跑完 git 里就多了 3 个源文件的 diff，
  跑了三轮才发现。收尾加 `git status --porcelain -- data/sources` 零改动自检（本次手工核验为空）。
- typecheck **7 包 0 错**；全仓 **986/986** 绿。
- **改动文件**：`apps/server/src/index.ts`（置顶名单 + `pinned` + shutdown + PID 文件）、
  `apps/web/src/api.ts`（`setSourceOrder` 简化 + `signal` + `SourceInfo.pinned`）、
  `stores/sources.ts`（`isPinned` 改读服务端 + `pinRank` + 就地更新）、
  `stores/discover.ts`（中断 + 序号，删掉 `queued`）、
  `components/ReaderTipBar.vue`、`components/SourcePinButton.vue`（tooltip 说清第几位）、
  `layouts/MainLayout.vue`（停止按钮）、`views/DiscoverView.vue`（影院移除类型筛选 + `discKind`）、
  `views/SourceManagerView.vue`、`start-server.bat`、`scripts/probe-238-242.mjs`（新）。

## 2026-10-03（23:00）· `#249` 背景图片 + 背景作用域扩到整个阅读界面 + 预设补全上游字段

### ★③ 用户问「背景是只给正文还是给整个阅读界面」—— 查上游，**用户的猜测完全正确**
- `PageView.kt:329-336`：`binding.vwRoot.background = LayerDrawable(bgMeanColor, bg)`
  —— 背景挂在 **`vwRoot`**；
- `view_book_page.xml`：`vwRoot` 的子节点是 `vw_status_bar` + **`ll_header`（页眉）**
  + `content_text_view`（正文）+ **`ll_footer`（页脚）** + `vw_navigation_bar`；
- ★ `ll_header` / `ll_footer` **自身没有 `android:background`** ⇒ **透明** ⇒ 背景图透上来。
⇒ **上游就是「一张背景铺满页眉+正文+页脚」**，与用户猜的完全一致。

本仓照此实现：背景从 `.rd-content` 改挂 **`.se-scroll`**（三层），`.rd-content` 透明；
`.se-head`（工具栏）**不铺图**（上游工具栏不在 PageView 内）；
`.se-panel` 的底色 = 上游 `bgMeanColor`（均色垫底）的等价物。

★ **顺带修一个探针抓到的真 bug**：页眉/页脚是 `sticky` + `background: var(--bg-1)`
（**不透明 UI 深色**）⇒ 背景图被它们盖住（探针实测 `headBg=rgb(17,20,27)`）⇒ 改 `transparent`。
⚠️ 不用 `inherit`（会拿到 `.se-scroll` 的 background **简写**含图 ⇒ 给页眉再铺一遍，滚动时两层错位）。

★ **`bgAlpha` 不能靠 `opacity`**：上游 `PageView.kt:343` 作用在 **Drawable** 上、文字画在其**之上**
不受影响；CSS 里给祖先加 `opacity` 会连文字一起淡，只给正文加则只淡正文 ⇒ 都不是上游语义。
⇒ `mixAlpha()` 预先混出等效色。

### ★ 顺带修一个**先于本轮存在**的缺陷：MIME 表缺 jpg
`apps/server/src/index.ts` 的 `MIME` 只有 html/js/css/json/svg/png/ico ⇒
任何 `.jpg` 被发成 `application/octet-stream`，**浏览器拒绝渲染**
（`img.src` 加载成功但不解码、`naturalWidth=0`，控制台只有一句 MIME 警告）。
探针实测 14 张图全部 `200` 但 ct 不对 ⇒ 补 jpg/jpeg/webp/gif/avif/bmp + 字体 + map/txt/md。

### 契约：加 `bgImgPath` / `bgImgPathNight` / `bgImgPathEInk`（**刻意不用上游的 `bgType` 同槽复用**）
上游 `bgType`（0 色 / 1 assets 图 / 2 其它图）决定 `bgStr` 装的是**色值还是文件路径**
（`ReadBookConfig.kt:814-826`）。那个设计在本仓会踩两处：
① `bgStr` 已进 `READ_STYLE_KEYS` 与取色器等一堆「按颜色用」的地方，塞路径会让
   `<input type=color>` 拿非法值；② 合并/校验层无法判断它到底是色还是路径。
⇒ 另开三字段（与 `bgStr` 三套同构），顺带能表达「深色文字配浅色图」这种上游表达不了的组合。

### ★ ① 上游 46 字段：实测**本仓已有 40 个**
逐字段比对 `readConfig.json` × `READ_STYLE_KEYS`，真缺的只有 6 个：
- `bgType`/`bgTypeNight`/`bgTypeEInk` ⇒ **已被本轮 `bgImgPath` 三件套替代**（更明确）；
- `darkStatusIcon` ×3 ⇒ **Android 状态栏图标明暗，浏览器无状态栏**，契约已标注不移植。
⇒ **不需要新增契约字段**（除背景图片三件套）。

**「微信读书」照抄补全 39 个非颜色字段**（上游实测：**只有它**带完整排版，预设 1~5 只有配色）：
`textSize:24`/`textBold:0`/`letterSpacing:0`/`lineSpacingExtra:10`/`paragraphIndent:'　　'`/
`paragraphSpacing:6`/`padding*`(5,4,22,22)/`titleMode:0`/`titleSize:4`/`headerMode:0`/`footerMode:0`/
`showHeaderLine`/`showFooterLine`/`headerPadding*`(10,19,16,0)/`footerPadding*`(0,13,17,10)/
`tipColor`/`tipHeader*`(1,0,2)/`tipFooter*`(7,0,6) …
★ `tipColor` 上游是 Android **ARGB 整数** `-10461088` = `0xFF606060` ⇒ 本仓写 `'#606060'`。
**用脚本逐字段核对 39 项全部一致**（不靠印象）。

★ **顺带发现并修一个静默 bug**：上游颜色是 **8 位 ARGB**（`bgStr:"#ffc0edc6"`），
而 `read-style-user-presets.ts` 的白名单**只认 3/6 位** ⇒ 从上游抄来的颜色
一进「另存为」就被判非法**静默丢弃**（用户看到「存了但颜色没变」）⇒ 放宽到 3/4/6/8 位。

### 内置图
14 张照抄 `F://legado//app//src//main//assets//bg//`（**文件名一字不改**，1004 KB）。
⚠️ 放 `public/` 而**不进 bundle**：由浏览器按需加载（选中才请求），不拖首屏。
★ **不认识的字符串一律当无效返回 null**，不原样塞进 CSS（坏值会让 `url(…)` 变无效声明；
将来若支持 CSS 注入，`url("); background: red; …")` 这种串就能带进样式）。
★ **内置图不进内置预设**（上游 6 套的 `bgType` 全是 0 纯色）⇒ 只在编辑器里可选；
本机图片存 data URL，限额 400KB（同界面壁纸），保存前如实提示体积风险。

### 验证
- 探针 `probe-249-reader-bg.mjs` **14/14**：14 张图 ct 均为 `image/*`；图挂 `.se-scroll` + `cover`；
  **正文/页眉/页脚三者 computed background 皆透明**；工具栏不铺图；
  白天选的图不污染夜间/墨水屏槽；清除后 `background-image` 真的变 `none`。
- 单测：web **226/226**（新增 3 条背景图重定向/清除语义）。
- ★ core 的**「防空转：恰好 N 项」断言红了 3 次**（84→87、70→73）—— 那正是它**故意**拦住
  未登记的新增字段，登记后全绿。这也是「加字段必登记」这条纪律有效的证据。
- typecheck 全仓 7 包 0 错；全仓测试 0 失败；真源目录零改动。

### 探针坑（本轮）

- ★ **断言写「我以为的」而不是「读代码确认的」，就会假失败**：第一版我断言「工具栏必须有
  不透明底色」，实际 `.se-head` 本就没有自己的背景（只有 `border-bottom`），
  透出 `.se-panel` 底色已与上游等价 ⇒ 该断言是我假设错了，改成「工具栏**不铺背景图**」。
- ★ **静态资源要断言 `Content-Type`，不能只断言 200**：14 张图全部 `200` 但浏览器不渲染
  （MIME 缺陷）—— 只看状态码会判成「全好」。

## 2026-10-03（22:00）· `#248` 样式面板重构 + 「只有『病宠成瘾』这本不生效」的真正原因

### ★ 破案靠一句用户线索：「样式不生效只在『病宠成瘾』出现，其他书籍都即时生效」

这排除了「挂错层级」这类猜测。实测用户真实数据 `GET /api/user/books`：

| 书 | `readStyle` |
|---|---|
| 恰似寒光遇骄阳 / 许你万丈光芒好 / 白龙传说 / 妾本草芥 | **null**（跟全局 ⇒ 改什么都生效）|
| **病宠成瘾** | **9 个键**：`bgStr=#ABCEE0`、`textColorNight=#90BFF5`、`underlineMode`… |
| 夜无疆 | **9 个键**：`bgStr=#c0edc6`（= 微信读书预设）|

那两套颜色**正好是内置预设 `p5` 与「微信读书」** ⇒ 它们**被点过一次预设，被写成了「本书覆盖」**。
而用户抱怨的三项（**下划线 / 背景色 / 文字色 / 强调色**）**恰好全在这份覆盖里** ⇒ 完全对得上。

### ★★ 真根因：读取端**无视 `shareLayout`**（`#247` 只修了写侧）

`stores/reader.ts`：
```ts
const readStyle = computed(() => mergeReadStyle(prefs.value, currentReadStyleOverride.value));
```
**完全不看 `shareLayout`** ⇒ 恒按「全局 ⊕ 覆盖」叠加。
而上游 `ReadBookConfig.kt:434` 是**二选一**：`if (shareLayout) shareConfig else durConfig`
—— 共用时**根本不读** `durConfig`，不是「读了再被覆盖」。

⇒ 面板确实把改动写进全局了（**写侧对**），**但这本书自己的 9 个键仍然盖住它**（**读侧漏**）⇒ 改全局对它毫无影响。

★ **这也是 `#247` 的验收缺口**：当时只验了「写侧」（共用模式下改动落进全局），
**没验「读侧」**（本书有覆盖时勾共用能否让它跟随全局）。

修法：判据抽成契约的 **`effectiveReadStyleOverride(shareLayout, bookOverride)`**，
store 与单测**共用同一条规则** —— 「写侧改了读侧没改」这种半截实现就该这样钉住。
⚠️ 它**不是删除覆盖**，只是「这一轮不读它」⇒ 取消共用后覆盖原样回来（探针验过）。

### ★ 用户明确：「共用布局」只管「样式预设」

原文：「共用布局复选框，**针对的是样式预设，不包含其他样式 Tab**（排版/字体/简繁/边距/信息/标题/动画）
的设置项，其他样式 Tab 的设置是**默认应用全部书籍**」。

⇒ 原来 `effectiveTarget` 是**整个面板共用一个开关** ⇒ 取消勾选后**排版/字体/边距也跟着写成本书覆盖**，
**这正是「覆盖被写上」的源头**（于是颜色从此不再跟全局）。
⇒ 现 `scopedByShare(sectionKey)`：**只有 `preset` 为 true**，其余 Tab 恒走 `patchReadStyle`（全局）；
共用布局那一行也**只在 preset Tab 显示**（在别的 Tab 显示会让人以为那些设置也归它管）。

### Tab 合并与预设增强

- 移除独立的「下划线」「背景与颜色」Tab；`PRESET_FIELDS` 成为**唯一的字段清单**。
  ★ 为什么编辑器改通用渲染而不是手写控件：手写控件的字段**一定会和被删的 Tab 漂移**（改一处忘另一处）。
- `savePreset` 从「只存三个颜色」改为**逐字段保存** —— 此前在下划线/透明度里调完保存，**直接被丢弃**。
- 编辑器 `watch(draft)` ⇒ **实时预览**（用户要求「立刻渲染生效」）。
- 内置 6 个预设**补上下划线全套** ⇒ 单击预设真的「整套应用」。

### 上游溯源（如实记录差异）

- `readConfig.json` 的 6 个预设**一个 `underline*` 字段都没有** ⇒ 下划线在上游是**独立设置项**。
  **把下划线纳入预算是本仓按用户要求做的增强**，不是照抄（代码注释已标明）。
- 上游预设有 **46 个字段**（`padding*` / `letterSpacing` / `lineSpacingExtra` / `paragraphIndent` /
  `titleMode` / `textSize` / `headerMode` / `tipHeader*` 等），本仓只抄了颜色键 + 本轮补的下划线；
  本轮**不**把排版/边距并入预设（用户明确要求那 7 个 Tab 的代码与逻辑不动）。

### 验证

- 单测 **19/19**（新增 2 条**读侧**用例，补上 `#247` 缺的半截）。
- 探针 `probe-248-style-panel.mjs` **15/15**（临时实例，demo 源进正文）：
  · Tab 列表实测 `["layout","font","convert","padding","info","anim","preset","title"]`
    —— `underline` / `color` 已消失，其余 8 个都在；
  · 单击预设3：生效值 `#EEEEEE → #C2D8AA`，且 **DOM 上 `computed background-color` 真的变成
    `rgb(194, 216, 170)`**（不是只看 store 值）—— 这一条是「实时预览」的唯一硬证据；
  · 设覆盖 `#123456` → 勾共用 → 生效值**变回全局** → 取消勾选 → 覆盖**原样回来**；
  · 共用布局行**只在 preset Tab 显示**，其余 6 个 Tab 都不显示。
- typecheck 全仓 7 包 0 错；全仓单测 **1007/1007** 绿；真源目录零改动。

### 探针坑（本轮 2 条）

- ★ 面板里 preset 区是 `v-if="activeSection === 'preset'"` ⇒ **必须先点 `[data-tab="preset"]`**，
  否则 `[data-preset]` 查不到（第一版报 `no-p3`，白跑一轮）。
- ★ **前一段若改了全局开关，下一段开头必须复位** —— 第一版 B 段设了 `shareLayout=true` 没恢复，
  导致 C 段 `withBook` 读到全局值 ⇒ 4 条里错 1 条，**看着像产品 bug其实不是**。

## 2026-10-03（20:31）· `#247` 共用布局入口（`shareLayout`）

- 用户报「阅读界面→更多→样式，**缺少共用布局入口（复选框）**」，并要求显示「当前为本书覆盖」，
  说明两种模式：**共用布局 = 所有书籍共用一套样式设置** / **本书覆盖 = 只对本书生效**。
- ★ **先查上游 —— 机制本来就存在，问题在显示条件**：
  · `ReadBookConfig.kt:434`：`val config get() = if (shareLayout) shareConfig else durConfig`
    —— 一个开关决定「读哪一份配置」。
  · 书籍侧覆盖层 `Book.readConfig: ReadConfig?`（`Book.kt:124`）是**书籍实体上的可选覆盖层**，
    19 个字段**全部可空**（`pageAnim: Int?` 等），「可空」就是「不覆盖、用全局」
    （`Book.kt:198-204` 的 `config` getter 只是懒初始化兜底）。
  · ⚠️ 但上游那个 `ReadConfig` **不含字号/字距/行距/颜色** ⇒「每本书独立排版」在上游**没有对应实体**，
    本仓 `ShelfBook.readStyle` 是**显式标注的扩展字段**（这条理由早写在契约里，本轮只是把它核实一遍）。
  · 本仓地基早已铺好：`mergeReadStyle`（逐键覆盖）、`currentReadStyleOverride`、`canOverrideReadStyle`、
    `hasBookReadStyle`、`prefs.shareLayout` **全都存在且有单测** —— 缺的只是一个能看见的入口。
- ★★ **真根因：一个 `v-if` 把唯一的出路藏起来了。**
  `ReadStylePanel.vue` 里那个复选框写的是 `v-if="!blocked && effectiveTarget === 'book'"`，
  而 `blocked = effectiveTarget === 'book' && !canOverrideReadStyle`
  ⇒ **书不在书架时 `blocked` 为真 ⇒ 复选框整个消失**。
  可 `shareLayout` 的语义恰恰是「勾 = 全局 / 不勾 = 本书」，
  **书不在书架时唯一能做的正是「勾回共用」** ⇒ 越是不该藏的时候越藏了。
  而且勾上之后面板又完全正常 ⇒ 用户看到的是「平时好好的，一到没进书架就没了」。
- **改动**：① 复选框**始终渲染**，`blocked` 时额外说明「为什么不能本书、勾上即可继续编辑」；
  ② 复选框旁加**模式说明行**（原来只有一个孤零零的 checkbox，看不出它在管什么），
  未勾选时标题用品牌色做视觉区分；③ 浮层标题的作用域**两种状态都显示**
  （`共用布局（所有书生效）` / `本书覆盖（尚未单独设置）` / `当前为本书覆盖`）——
  原来只报「当前为本书覆盖」，于是**共用状态下用户反而不知道自己在改全局**；
  ④ 补样式。
- ★ **探针顺手抓到并修掉一个真 bug**：说明文字显示成「**本书覆盖：本书覆盖：**当前样式设置…」——
  `shareHint` computed 自带前缀、模板里 `<b>` 又写了一遍。

### 验证

- 单测 `read-style.test.ts` **17/17**，新增 4 条锁 `shareLayout` 的语义。
  ★ **为什么合并函数测不出开关接反**：`mergeReadStyle` 只认「有没有传 override」，
  **它不知道 `shareLayout` 存在** ⇒ 开关读反了它照样返回「看起来正确」的结果。
  所以必须单独测「共用时本书覆盖**完全不参与**合并（逐键等于全局）」。
  另含一条**防空转**：切换开关**不得改写任何已有数据**
  （若有人实现成「切换时把本书覆盖搬进全局 / 搬回本书」，本条会红）。
- 端到端探针 **19/19**：在 `blocked`（书不在书架）状态下复选框**仍渲染且真的可见**
  （有面积、未 `display:none`）、说明文字正确、勾上后 `blocked` 解除且改动落到全局
  （`textSize 20 → 23`）、`/api/user/prefs` 回读证实持久化。
- typecheck 全仓 7 包 0 错；全仓单测 **1005/1005** 绿；真源目录零改动。

### ★ 探针坑（本轮 3 条）

- ★★ **pinia 的 `_s` 是 Map**：没被任何组件引用过的 setup store **不会被实例化**
  ⇒ `_s.get('sources')` 返回 `undefined`；而 `Object.keys(_s)` 只会返回**空数组**，
  很容易误判成「应用没挂载」。要列举用 `[...pinia._s.keys()]`。
- ★★ **详情页的标题栏没有「样式」「更多」按钮**（实测按钮列表：
  `[加入书架, ⇄ 换源, ↻ 刷新详情, ⛶ 最大化, 关闭]`）⇒ 想验正文页的浮层
  **必须真的有 chapter**；只调 `openDetail` 会停在详情页。
  最稳的路是**内置 demo 源**（`search`/`detail`/`content` 全在 `demo-engine.ts` 本地实现，
  零网络、不依赖 sources store）。
- ★ 模板字符串（`evalJs(\`…\`)`）**内部**的注释里不能有反引号 —— 本轮又踩了一次（`loadMeta()` 那行）。
  已写脚本批量清理这类反引号，别手改。

## 2026-10-03（19:22）· `#206` 主题导入导出 · `#245` 服务按钮靠右 · `#246` 重启留在同一控制台

- ★ 用户 2026-10-03 19:22 三条：推进 `#206`（动画效果暂停，先做别的）+ 两条 Add。
- **`#206` 先查上游**（`F://legado//...//help//config//ThemeConfig.kt`）：`addConfigs(list)`（`:189-205`）
  按 `themeName` **替换旧项/追加**；`validateConfig`（`:207-217`）**只校验 4 个颜色能否 `toColorInt()`**、
  不合格**整条丢弃**（不"尽力修复"）；存储是 `themeConfig.json`（**数组**），备份里以 `themeConfig` 键整体进出
  ⇒ **导出单元 = 命名主题数组**，不是「当前槽」。另给「只导当前」。
- ★ **文件必须带 `kind:'yuedu-themes'`**：本仓已有 `yuedu-userdata-*.json` 备份，两者顶层都是对象
  ⇒ 不区分的话用户看到的是「导入成功但什么也没变」（最难查的静默失败）。
  **单测抓到我只判了「无 kind」那一半**：实测 `getSnapshot()` 的返回是 `{books, prefs, …}`、**没有 kind**；
  而带 `kind:'yuedu-userdata'` 又是另一种 ⇒ 两种形态都得能认出是备份。
- ★ **壁纸两种形态分开对待**：`data:image` / `http(s)` 保留；**本机绝对路径**若不存在 ⇒ 清成 `null`
  并**点名报告**。代价是"自己备份自己再用"会丢自定义壁纸；取舍理由：留着一个必然失效的路径，
  后果是界面背景变空白且**没有任何提示**。
- **`#245` 根因是 `margin-left:auto` 加错了元素**：它在 `.nav-restart`（按钮）上，而按钮被 `<el-dropdown>` 包着；
  Element Plus 把它渲染成 `<div class="el-dropdown">`，`.nav-footer` 是 flex 容器
  ⇒ **作为 flex 项的是那个 div**。⇒ 移到 `el-dropdown` 的 class 上（探针实测右边缘差 0px）。
- **`#246` 用户问「按 enter 键后窗口关闭？」—— 是的，而且那是 bug**：旧进程退出 → bat 走到末尾 `pause`
  → 一按 enter 窗口关闭，而新进程是 `detached + windowsHide` 的**无窗口进程** ⇒ 用户从此没有任何控制台；
  更糟的是 bat 顶部「closing this window stops the server」在重启后**已不成立**。
  ⇒ 新增第三档托管 `YUEDU_RESTART_BY_SHELL=1`：服务端只 `process.exit(42)`（约定码，0/1 都不触发重启），
  bat 用 `if "%RC%"=="42" goto :run` **在同一窗口**重跑。Electron 托管与「裸 node」两档行为完全不变。
- **验证**：探针 `probe-245-246.mjs` **16/16**、探针 `probe-206-themes.mjs` **21/21**；
  单测 web 223/223；typecheck 全仓 7 包 0 错；全仓单测 **1001/1001** 绿。

### ★ 探针坑（本轮新增 4 条）

- ★★ **同一个页面上有多个同类控件时，选择器要限定到具体那一个**：
  设置页里有两个 `file input`（壁纸「本机图片」也有一个），
  `.setting-row input[type=file]` 命中的是**文档顺序第一个 = 壁纸那个**
  ⇒ 主题文件被塞进壁纸 input，第一版表现为「导入完全没反应」。要用 `[accept*="json"]` 限定。
- ★★ **`DOM.setFileInputFiles` 的 nodeId 在页面重渲染后失效**：第二次
  `DOM.getDocument/querySelector` + `setFileInputFiles` 报 `Invalid parameters`
  （CDP 已知脾气，**不是产品缺陷** —— 第一次能过就说明它本身能用）。
  要验多个文件就在**同一个 nodeId** 上换，或第二段改走 store 层调用。
  ⚠️ 忘了 `DOM.enable` 时首次也可能过、第二次才炸 ⇒ **更容易误判成产品问题**。
- ★ **给探针的失败补一句「是什么调用失败」**：`stdio` 丢到 `ignore` 时，
  「临时实例没起来」是个没有信息量的结论（数据库建了但端口没监听，只看现象猜不出原因）
  ⇒ 落盘服务端日志并在异常里带上（`#206` 第一轮就这么白跑了一次）。
- ★ **模板字符串里的正则有两处坑**：① `\/` 会被解析成 `/`，把正则字面量**拆散**
  （报 `SyntaxError: Unexpected identifier`）；② 匹配中文标题里的 `/ ` 时，
  `.` 只吃一个字符而斜杠前后**各有空格** ⇒ 匹配不上。
  ⇒ 页面文本匹配一律用 `String.includes()`，别写正则。

## 2026-10-03（17:50 续）· `#244` 分页模式四个 bug（用户实测 + 四张截图，`680385f`）

### 调研（用户要求「看有没有好的开源仓库参考」）
- ★ **foliate-js**（`cirrus-oei-lectura/foliate-js`）的 paginator 用的**也是 CSS multi-column**
  （与本仓同方案 ⇒ **方向被确认**），但有两处本轮缺的机制：① **`#anchor` 锚定** ——
  它明确把「无论窗口怎么缩放，视图都锚在它上面」列为相对 Epub.js 的优势；
  ② **scrolled ↔ paginated 无重载切换**（它注明 Epub.js 做不到）。
  它也**如实列出 multi-column 的局限**（慢、有些 CSS 不如预期）—— 与本仓「翻页动画是近似」的标注一致。
- 另两家：`pagedjs`、`paged-with-floats` 都是**分页媒体 polyfill、面向打印**，过重，不适合。

### 四个 bug 的根因（都是自己写出来的）
1. ★★ **标题栏整条消失 ⇒ 无法退出该模式**（**高度依赖反向的自反馈**）：
   `.se-panel` 原本**只有 `max-height: 92vh`、没有 `height`** ⇒ 面板高度由**内容**决定。
   而 column 分页要一个确定的列高 ⇒ 我把「分页前量到的 `rect.height`」写回 `.se-body` 的 `height`
   —— 那恰恰是**正文撑开后的高度**（几千 px）⇒ 等于对浏览器说「这盒子要几千 px 高」
   ⇒ 面板顶到 92vh ⇒ `.se-scroll` 被压扁 ⇒ **`.se-head`（返回详情/目录/最大化/更多/关闭）
   被 flex 挤没** ⇒ 用户**没法退出该模式**（那排按钮正是唯一的出口）。
   ⇒ 修法：**容器定高、内容填满**（foliate-js 的做法）：`.se-panel(92vh)` → `.se-scroll(flex:1)`
   → `.se-body(height:100% + column-fill:auto)`。**删掉 JS 写 `height` 那行**（事故源头）。
2. **切回滚动没恢复**：`measurePages()` 的 `!isPaged` 分支**提前 `return`** ⇒ **跳过了**
   `applyPagedMetrics()` 的清理 ⇒ `column-width` / `overflow-x` / `padding-*` 全留在 inline 上
   ⇒ 滚动模式继承了分页几何（用户截图 4 底部那条多余横向滚动条）。⇒ 写与清都放进同一个函数。
3. **每章只有一页**：`column` 的列数**只在布局完成后**存在 ⇒ 正文未渲染时量 ⇒ 页数恒 1
   且**永不自更新**。⇒ 新增 `remeasureSoon()` = `nextTick` + **双 rAF**（单 rAF 仍在首帧布局）。
4. **无法向前翻页**：点左侧翻不动只闪一下，**没有像键盘 `←` 那样进上一章** ⇒ 统一
   `prevChapterToEnd()`：首页往前进**上一章末页**（只 `chOffset(-1)` 会落在上一章**第一页**
   = 往前跳一整章，因为换章 `watch` 把 curPage 重置为 1）。

### 顺带：resize 改用**锚定**（foliate-js 的 `#anchor`）
列宽一变，**所有内容的分页位置全变**；停在原页号会让用户看到**内容跳了**。
取当前页第一个可见段落的 `data-p` 作锚点，重排后按它到列容器左缘的距离反算列号。

### 验证（探针 **36/36**）
- ★ **上轮「探针打不开书」的真因终于找到**（此前我误判成环境问题）：
  ① `openDetail(src, it)` 第二参**必须带 `payload`**（首行 `if (!src || !it.payload) return;`
  ⇒ 传 `{url:...}` 被**静默 return**）；② 它**不是 async**（内部 `void loadDetail(it)`），
  `await` 它等于 await undefined ⇒ 必须自己轮询 `detail`/`detailLoading`。
  改用「`/api/run` search 取 `it.payload` → openDetail」后成功打开（69 段 / 1610 章）。
- 分页几何：`column-width: 871px` / `column-gap: 871px` / `scrollWidth: 14839` ⇒ **8~9 页**；
  翻页 `scrollLeft 0 → 1742`、页码「2 / 9」、第 2 页 69 段可见、回第 1 页左箭头变灰；
  **面板 918px**（不再顶到 92vh）、**标题栏可见**。
- 切回滚动：`inline style` **全空**、`columnWidth: auto`、滚动容器 `6323 > 872` 可滚、`scrollLeft: 0`。
- typecheck 全仓 **7 包 0 错**。

### ★★ 探针坑（本轮新增，最隐蔽的一条）
- ★★★ **「静默不跑」比失败更难发现**：段内断言的条件写成 `if (!bodyOpened)`
  （本意「打不开就跳过」）⇒ 变成「**打不开时才验**」⇒ 正文成功打开时**整段被跳过**，
  输出停在 12 项且**零个 ❌**。判据：探针跑完若某个大段完全没有输出，**先查条件再查断言**。

## 2026-10-03（晚）· `#224` 分页模式 + 样式预设编辑器 · `#243`【服务】按钮收拢（`df8d821`）

- ★★ **`#224` 先查上游的结论（决定了整个方案）**：**Legado 没有「滚动/分页」这个开关** ——
  `ReadView.kt:898 isScroll = pageAnim() == 3`，它的阅读器本来就是**分页的自定义 View**，
  「滚动」只是 `PageAnim` 五档（`PageAnim.kt:9-17`：0 覆盖/1 滑动/2 仿真/3 滚动/4 无动画）里的一档。
  本仓 Web 阅读浮层从头到尾是滚动式 ⇒ 契约 `user-data.ts` 里「`pageAnim` 暂缓 / 不做」那段注释
  说「真要翻页动画 = 把阅读器重做成分页视图，属独立需求」—— **本条就是那个独立需求**。
  ⇒ 自己引入「**视图模式**」层（`utils/reader-view-mode.ts`：滚动 / 分页，落 localStorage + 白名单校验），
  与 `pageAnim`（翻页动画）**明确分成两个概念**（面板「动画」Tab 现在两段各说各的）。
- **方案 = CSS multi-column**（不是把正文切成 N 段 DOM）：用户明确要求保留图文混排与架构，
  切段意味着图片要判断落在哪一段、跨段段落被截断、排版（缩进/段距/行距）要在段边界重新对齐。
  `column` 是**浏览器自己的分页引擎**，段落/`<img>`/`<h3>` 都当普通内容流排。
- ★★ **两个「不报错、只是静默失效」的 CSS 坑（探针实测，两轮才发现）**：
  ① `column-width: 100%` —— **`column-width` 不接受百分比**（规范里是 `<length>`），
     浏览器**静默丢弃**该声明并回落 `auto` ⇒ 全部挤成 1 列、`scrollWidth` 恒等于容器宽、
     `pageCount` 恒为 1，而 computed style 显示 `columnWidth: "auto"`（**看不出是声明被丢了**）。
  ② `column-gap: 100%` —— 百分比相对**列宽**解析，列宽是 auto 时实测得到 **100px**（≈默认 `normal`），
     不是「一屏宽」⇒ 步进算错 ⇒ 翻页会跳到错的位置甚至翻不动。
  ⇒ 修法：**列几何只由 JS 量一次**（`applyPagedMetrics()`，用
  `getBoundingClientRect().width - paddingLeft - paddingRight` 得内容盒像素写进 inline style），
  `CSS / measurePages() / gotoPage() / pageOfElement() / onPageScroll()` **共用同一份 `pagedMetrics`** ——
  三个地方各算一次是分页出错最常见的来源。
- ★ **inline style 去不掉**：切回滚动模式必须 `removeProperty('column-width'/'column-gap'/'height')`
  —— inline 优先级高于样式表，**光把 `se-paged` class 摘掉不够**（探针抓到「切回来仍停在 871px」）。
- **交互**：点正文**左右两侧**翻页（正中间留 24% 误触区给划线选字；有选区不翻；段落内
  `a/button/input/img` 等交互元素不触发）· `←/→` 改**页内翻页**（上下章让给
  `PageUp/PageDown/Space/↑/↓`，末页往后自动接下一章）· 底部胶囊控件（左右箭头 + 「N / M」，
  首页时左箭头变灰）· 分页下阅读进度改用「当前页/总页数」（整列都在视口内 ⇒ 滚动几何恒为 1）、
  页眉自动隐藏判据从 `scrollTop > 40` 换成「页码 > 1」。
- ★ 翻页动画**是近似**：`scroll-behavior: smooth` + 仿真/覆盖两档的一次性补光动画，
  **不是**上游 `PageView` 自绘翻页的逐像素还原（那需要 Canvas/Skia 或每页位图）。
  已在代码注释与面板说明里**如实标注**，不假装是完整还原。档位值仍照抄 `PageAnim.kt`（将来导出给 App 要对得上）。
- **`#224-b` 样式预设双击编辑器**：新 `utils/read-style-user-presets.ts`
  （localStorage + **逐字段** normalize —— localStorage 是外部输入，脏颜色会让色块变空白、
  脏名字渲染出 `undefined`）。单击=应用（保持原行为）、**双击=进编辑器**；
  「＋新建」从**当前生效的配色**起手（用户已调好一套，存下来即可）；内置 6 套不可删但可**另存为**；
  编辑器**只存当前颜色集**那三个颜色（与 `redirectPresetColors` 同纪律 —— 写另外两套
  等于替用户决定夜间长什么样）；写盘失败（隐私模式/配额满）**如实提示**，不假装存了。
- **`#243` 侧栏【服务】按钮**：原来**并列两枚**「重启」「停止」⇒ 收拢成一个 `el-dropdown`
  （本仓导航切换条已在用同一个组件），图标是**内联 SVG 齿轮**（中心圆 + 8 齿，`stroke-width:1.5`，
  与旁边 `nt-arrow` 同一套观感）—— 不用 `⟳`/`⏻` 字符：不同字体下粗细/位置差异大，`⏻` 还要靠符号字体。
  tooltip 说清两项后果；菜单项**仍各自二次确认**（重启会中断下载/同步、停止会让网页失去后端）。

### 探针与验证

- `scripts/probe-224-paged.mjs`：**#243 13/13 全绿**（内联 SVG 存在、circle 齿、tooltip 文案、
  点开后菜单两项、原来两枚并列按钮已消失）+ 分页的 store 层 / localStorage 落盘 /
  **真实 column 几何实测**（`column-width: 871px`、`column-gap: 871px` 写进 inline、
  `se-paged` 挂载正确、切回滚动时 inline 与 class 都清干净）。
- ⚠️ **未覆盖**：翻页 / 页码 / 首末页边界 —— 前提是「先打开一本书」，探针在 demo 源上
  `openDetail` 返回 `detail=null` 卡住（**与分页实现无关**）。已在探针里**显式 skip 并写明原因**，
  而不是让它输出 19 个 ❌（那会让人误以为分页全坏）。⇒ **需在真机上人工验**。
- typecheck 全仓 **7 包 0 错**。

### ★★ 探针坑（本轮新增 7 条 —— 每一条都让我白跑过几轮）

- ★★★ **改了前端必须重打 server bundle**：`build-server.sh` 把 web dist **内联**进
  `server-bundle.mjs` ⇒ **只 `pnpm build` dist 不重打 bundle，页面跑的还是旧代码**。
  本轮为此白跑 4 轮：接口返回的 JS 明明是新的（`grep` 得到 `data-service-btn`），
  页面 DOM 里却没有 ⇒ **判据：`ls -la apps/desktop/server-bundle.mjs` 看时间戳**。
- ★ **走真源的探针会改真源文件**：`openDetail` 失败会触发 `markVerifyFailure`
  往源 JSON 追加 `//error:` 注释与「校验失败」分组（实测改了 `bookSourceComment` +
  `bookSourceGroup`）⇒ **真源路径的探针也必须用源目录副本**（不能只对「写 customOrder」那条）。
- ★ `Runtime.evaluate(returnByValue)` **不能直接返回对象**（得到 `"[object Object]"`），
  必须 `JSON.stringify` 一次。
- ★ 模板字符串（`evalJs(\`…\`)`）**内部**的注释里不能有反引号 —— 会提前闭合模板，
  报 `SyntaxError: missing ) after argument list`（本轮踩了两次）。
- ★ `fs.rmSync` 清「拷贝来的 481 个源文件」会撞上 WorkBuddy 的 **safe-delete 拦截**（>50 个），
  脚本第一步就抛错退出 ⇒ 探针目录名带随机后缀、**别 rmSync**。
- ★ 断言前要**等 DOM**：`window.__pinia` 出现 ≠ 子组件已渲染（本轮因此两次假失败）。
- ★ `createWebHashHistory` 下**直接改 `location.hash` 不触发路由重算**，必须派发 `hashchange`。

## 2026-10-03 · `#207` 缓存/离线「整本下载管理」（主线，已交付 `ab5f167`）

- **缺口**：此前只有「预缓存窗口 20 章」+ 阅读器单本「⬇ 缓存」对话框 ⇒ **没有跨书的可见性与控制力**
  （下了多少 / 哪几章失败 / 能不能停续，全看不见）。
- **做法**：先读上游 `CacheBook.kt`（`cacheBookMap` / `waitDownloadSet` / `onEachParallel(threadCount)` /
  `workingState` / `onPostError` 重试 3 次 / `BookHelp.hasContent` 跳过 / `downloadSummary`），
  **逐条对齐**写成 `utils/download-manager.ts`（纯逻辑 + 依赖注入 ⇒ 可测、不碰 DOM/IndexedDB），
  `stores/downloads.ts` 只做接线与落盘。提交：`ab5f167`。
- **两处「不重复造轮子」**：① **删掉** `reader.ts` 里重复的 `cacheChapters/cacheJob/cancelCache`
  （阅读器「⬇ 缓存」改走同一个任务）；② 取数抽成 `utils/book-fetch.ts`，**阅读器与下载中心共用同一份**
  （两条路径各写一份 ⇒ 迟早出现「阅读读得到、下载下来是空的」）。
- ★★ **探针抓到的真缺陷（静默少章）**：在途章节已从队列 `shift` 出来、但**还没落地**，
  快照里没有它们 ⇒ 刷新后这几章「既不在队列也不在缓存」—— 不报错、不重试，
  **10 章只落地 7 章**。修：对外 `pending` = **队列 ∪ 在途**（对齐上游 `onCancel(index)` 把在途的放回待下载集合）。
  ⇒ 已加单测 ⑪ 锁住。另一个同源坑：合并范围时要跳过**在途**章节，否则同一章下两遍、`done` 超过 `total`。
- **与上游的**有意**差异**：任务落 IndexedDB，刷新后可续跑；但进行中的一律落成 **已暂停**、
  **不自动续跑**（浏览器没有 Android 那种前台 Service，自动续跑 = 重启就对源站发起几百次请求）。
- **验收**：探针 `scripts/probe-207-downloads.mjs` **28/28**（:3419 + 换端口 :3420 复核）。
  ★ 确定性手段：CDP `Fetch` 域把 `POST /api/run` **就地补全**（detail/content 两种 action）
  ⇒ 探针**不依赖任何外网源**（与 `#163` 探针补图同一套路）。
  单测 `apps/web/tests/downloads.test.ts` **11/11**：整本跑完 / 已缓存跳过 / 重试 3 次 + 重试失败 /
  暂停保留队列 / 并发上限 / 卷不入队 / 刷新恢复成暂停 / 取消 / 合并范围 / 在途不丢。
  typecheck 6 包 0 错 · 全仓 **950/950**（原 939 + 新增 11）。
- **踩坑**：① `router/index.ts` 是 **CRLF（头）/ LF（路由表）混用** —— Edit 把它整文件翻成 LF
  （`git diff --numstat` 57/54 一眼看出）⇒ 回退后用 python 按各段行尾打补丁（3/0）。
  ② 探针里「两本书」的章节 payload 相同 ⇒ `chapterKey(sourceId, payload)` **撞车** ⇒ 第二本全部
  「已缓存跳过」，暂停根本验不到 ⇒ 假源的 detail 给章节 payload 带**书键命名空间**。
  ③ 暂停**不掐断已发出的请求**（在途那几章会照常落地）⇒ 断言要「等它们落地后再看是否停住」，
  否则 `pending` 在收敛（4→1）会被误判成 bug。

## 2026-10-03 · `#205` 阶段一~三 + 用户两个 Add（`#221`/`#222`/`#223` + `#225`/`#226`）

用户 2026-10-03 提了一整套「Web 阅读器改版重构」需求（拆页眉-页面-页脚三层 + 样式弹窗多 Tab），
体量超过单条任务 ⇒ 与用户确认后**拆成 4 个阶段编号**（`#221`~`#224`），本轮交付前三个 + 两个 Add。

### 交付

- **`#225`（Add2）侧栏底部「重启服务」**：新端点 `POST /api/system/restart`。
  **两种运行形态必须分开**（否则起两份抢同一端口）：Electron 外壳托管（`YUEDU_MANAGED_BY_SHELL=1`）
  ⇒ 只退出，交给外壳看门狗；裸 node（`start-server.bat`）⇒ 自己拉新进程再退出。
  ★★ **两个只有实测才会撞到的坑**：
  ① **非 detached 的子进程会随父进程一起没** —— 日志里新进程明明打印了「server listening」，
     旧进程一 exit 它就消失，服务就此没了（比不重启还糟，且完全看不出原因）⇒ 改 `detached: true`；
  ② detached 就没有控制台 ⇒ stdio 重定向到 `<DATA_DIR>/server-restart.log`，否则新服务出问题无从查起。
  兜底：探活成功才 exit；20s 没起来**恢复原进程监听**并留 warn。
- **`#226`（Add1）百草路 `NETWORK@request`**：**站点证书链不完整**（`tls.connect` 取证：链长度=1，
  只有叶子证书、缺 Let's Encrypt 中间证书；浏览器/Windows schannel 走 AIA 补全所以能开，
  Node/OpenSSL 不补全）。属**站点侧**（基线已有「证书」类别，11 源）⇒ **不修源、不加「忽略证书校验」开关**。
  真正该修的是**这类错误在界面上说不清**：服务端早把原因放在 `detail.input`（「TLS 证书链无法验证…」），
  前端 `runAction` 只抛 `j.error` ⇒ 原因被丢弃。改后显示 `标签 · 原因`，证书类再补一句用户能懂的解释。
  ★ 这是**对所有错误类别生效**的能力，不是给某一个源打补丁。
- **`#221` 阅读界面三层布局 + 顶部工具栏重组**：契约新增**页眉/页脚 27 字段**，逐条抄
  `ReadBookConfig.kt:922-948` + `ReadTipConfig` + `ReaderInfoTemplate`（含 `READ_TIP` 枚举、
  `readTipDefaultTemplate`、`renderReaderInfoTemplate`）。**翻转了 `#164` 的「页眉页脚是分页专属 ⇒ 不收录」决策**
  —— 需求把前提改了（三层布局后它们在 Web 上有了真实语义），并把两处**有意差异**写进注释：
  `headerMode=0`（上游「状态栏显示时隐藏」→ Web 映射为「向下滚动时收起」）· 默认信息位（上游「时间/电量」
  → 本仓「书名/章节名」，电量依赖 Battery API，取不到渲染空串**不编造 0%**）。
  新 `ReaderTipBar.vue`（页眉/页脚一条组件两用，三段全空则整条不渲染）；页眉页脚插在 `.se-body` **外面**
  （在里面会跟着正文滚）；按钮「关掉不是消失，仍在『更多』里」（落 localStorage：契约无对应实体，
  上游也无此设置 ⇒ 按项目约定不硬塞服务端）；删掉正文区那条 `.rd-toolbar`。
- **`#222` 滚动条贴窗口右缘**：做法 = **滚动容器满宽 + 内容限宽居中**。限宽的是*容器*的话滚动条贴在内容框
  右边，那不是「窗口滚动条」。★ 顺带修掉 `.se-mask` 的 `padding: 4vh 16px`（它让容器右缘永远差 16px）。
- **`#223` 样式面板 7 Tab 重构 + 修「预设点了没反应」**：真因 = 预设颜色**写死在白天槽**，而当时在夜间主题
  ⇒ 界面逐像素不变。对齐上游 `ReadBookConfig.kt:1075-1094`（按 `isNightTheme`/`isEInkMode` 分流写槽）
  ⇒ `utils/read-style-presets.ts`。★ 探针又抓到**我自己实现的第二个 bug**：`out = {...patch}` 会把三套颜色
  **全写进去**（`patch` 自带白天值）⇒ 夜间点一次预设顺手改掉用户白天配色。改成「非颜色键透传 + 只写当前槽，
  另两槽缺席」（缺席 ≠ 清空：`commit` 只写 patch 里有的键）。顺带修「信息位（枚举）与模板（字符串）同前缀
  `tip` 走同一分支 ⇒ 模板输入被 `Number()` 变 NaN」。

### 验收（全绿）

探针 `#221` **35/35** · `#222` **16/16** · `#223` **26/26** · `#203` 朗读 **64/64** 无回归 ·
单测 core **437** / web **208**（新增 4+5+6）· typecheck 6 包 0 错 · **全仓 969/969**（原 950 + 19）。
★ 全程用临时实例（:3425~:3434，事后按 PID 清理），**未碰用户那台 3000**。

### 三个值得记住的坑

1. **「预设不生效」这类报错的正确查法**：先问「改的是不是用户**看得见的那一套**」。
   本仓阅读配色分三槽（白天/夜间/墨水屏），预设只写白天槽 ⇒ 夜间用户点了毫无变化。
   上游 `setBgAndColor` 的 `when { isEInkMode / isNightTheme / else }` 就是这条规则的权威出处。
2. **「点子进程拉起新服务」不能只用 `stdio:'inherit'` + 非 detached**：父进程一 exit，子进程跟着没，
   而且**日志里看不出任何异常**。正确姿势 = `detached: true` + stdio 落文件 + **探活成功才退出** +
   失败恢复监听。详见 `#225`。
3. **探针造数据也会骗人**（两次）：① 本地书 TXT 目录规则 `pickTocRule` 要求**章节间正文 > 1000 字符**
   （照抄上游 `TxtTocRule.analyze`），否则走「按长度兜底」只出 1 章 ⇒ 「翻章」断言一真一假；
   ② 默认 `headerMode=0`（自动隐藏）时测「滚动后页眉 y 不变」是自欺（它本来就该消失）⇒ 必须先切
   `headerMode=1` 再测固定性。**断言要先证明「这条路径本来是通的」，再验「现象消失了」**。

## 2026-10-03 · `#227` 阅读器标题栏按视图隔离（用户 Add 6）

用户 2026-10-03 报三件事：① 详情页把「换源 / 刷新详情」收进了只属于正文页的「更多」，
且「更多」里那枚刷新文案还是「刷新正文」；② 点浮层外空白关掉正文页后再回来，
「标题栏按钮显示设置」**还挂着**；③ 要求两页的按钮彻底隔离、不得用 CSS 隐藏。

- **详情页不生成「更多」相关 DOM**（`.rd-more` / `.rd-toolset` 都带 `v-if="… && r.chapter"`）：
  藏起来的按钮仍能点、仍会误触发，不算隔离。
- **刷新拆成两个独立按钮 + 两个函数**：`data-tool-detail="refreshDetail"` → `reloadDetail()`（详情页）、
  `data-tool="refresh"` → `reloadChapter()`（正文页）。「换源」按用户口径保持共用。
- ★★ **「设置浮层残留」的真根因不是「浮层没卸载」**：`ReaderOverlay` 在 `MainLayout` 里是**常驻组件**，
  `.se-mask` 的 `v-if="r.open"` 只卸载内部 DOM ⇒ **组件的 ref 状态跨「关掉→重开」保留**。
  ⇒ 现在 `r.open` 与 `r.chapter` 两个判据都 watch。（与 `#218` 同源、方向相反那次。）
- 探针 `probe-227-headbar-split.mjs` **28/30**。两条未过是 **`#228`（新登记）**：
  本地书「关掉重开 → 详情页点目录进正文」报 `正文加载失败：Internal Server Error`（`sourceId=loc_book`）。
  本条没碰本地书取数 / `it0`；读缓存能绕过所以「点封面直接进正文」正常，只有重开路径暴露。
  按纪律**只登记不猜改**。web 208 单测 · typecheck 0 错。

## 2026-10-03 · `#229` 滚动容器 = 面板 + 「更多」菜单锚回按钮（用户 Add 7）

用户报两处：① 点「⋯ 更多」菜单**跑到窗口右侧**（问是不是 `#222` 的影响）② 滚动条观感不好、
「像是直接在右侧中间贴上的」，且**最大化后又回到正文区右侧**，前后不一致（附参照图：整页滚动、滚动条贯通）。

- ① 确实是 `#222` 的副作用：`.rd-more` 的定位基准是 `.se-panel`（`position:relative`）+ `right:12px`，
  而 `#222` 把面板改成了**满宽**。⚠️ 中间试过「把菜单搬进 `.se-head`」——**还不够**：
  基准变成标题栏容器，右缘仍比「更多」按钮右 ~64px（右边还有「关闭」）。
  ⇒ 最终：按钮与菜单一起包进 `.rd-more-wrap`（`position:relative`），`right:0; top:100%`。
- ② 正解 = **滚动容器换成 `.se-panel`（正文区的父容器）**，三层改 `sticky`（吸顶 / 吸顶+`--se-head-h` / 吸底）
  ⇒ 滚动条从标题栏贯穿到页脚，观感与参照图一致，**最大化与否完全相同**。
  - `--se-head-h` 由 `ResizeObserver` 写（不是 `window.resize`：「按钮多了/少了」也会改标题栏高度）；
  - `updateProgress()` 几何基准同步改面板（否则标题/页眉高度算进可视区，读数偏）；
  - 滚动监听从 `.se-body` 挪到 `.se-panel`（否则页眉自动隐藏与进度都不再触发）。
  - 顺带修「最大化时正文限宽靠**源码顺序**取胜」的脆弱（两条规则特异性相同）⇒ 改用更高特异性。
- ★ 探针也修了一条**会把成功判成失败的过时断言**：sticky 的吸附位 ≠ 元素在文档流里的初始位
  （页眉初始位比吸附位低 6px）⇒ 「滚动前后 y 相等」是错判据，改判「两个不同滚动距离下 y 相同」。
- 探针 **29/29**（原 16 + 新增 13）· web 208/208 · typecheck 0 错。

## 2026-10-03 · `#230` 标题栏独立 + 滚动条属于「页眉+正文+页脚」+ 宽度回到 #222 之前

用户 2026-10-03：「标题栏独立，这个滚动条应该是页面的：即(页眉+正文+页脚)的」
「阅读界面宽度不应直接最大，回到 `#222` 对宽度的修改之前」。

- 结构：`.se-panel`（浮层，**不滚**）= `.se-head`（标题栏，**不在滚动容器内**）+ `.se-scroll`
  （**滚动容器** = 页眉 + 正文 + 页脚；页眉 `sticky top:0`、页脚 `sticky bottom:0`）。
  ⇒ 滚动条从**页眉顶贯穿到页脚底**，标题栏完全不参与滚动。
- ★ **撤回 `#222`/`#229` 的满宽**：面板恢复 `min(920px,100%)` 窄卡片、四周恢复 16px 边距，
  正文不再额外限宽居中（面板内可用宽就 918px）。这一步是**用户明确要求的**，
  也说明「把滚动条顶到窗口边」那个方向本身用户并不满意 —— 记下来，别再自作主张改回去。
- ★ 连带删掉 `--se-head-h` 与它的 `ResizeObserver`：标题栏移出滚动容器后，页眉吸顶不再需要偏移。
  少一个 JS 状态，也少一处「窗口变窄、标题栏换行 ⇒ 吸顶错位」的隐患。
- 探针换判据后 **30/30**（新增「标题栏不在滚动容器内」「浮层恢复窄卡片」「容器右缘 = 浮层右缘」
  「最大化后仍贴浮层」）。web 208/208 · typecheck 0 错。

## 2026-10-03 · `#228` 本地书重开后 500 取正文 + `#232` 面板堆叠与页眉宽度分层

### `#228` 本地书「关掉重开 → 点目录进正文」500
- **先量再改**：`#227` 探针报的这个 500，本轮用两条独立路径拆开 ——
  ① **服务端 API 直连导入**的书打 content 端点 **200**（两种编码都 200）⇒ 服务端没问题；
  ② **UI 导入**的书 `originName = ""` ⇒ **500「文件名越界」**。
- **根因链**（逐环实测）：本地书主键由前端算（`loc_book\0{"fileName":...}`）→ 服务端拿
  `book.originName` 拼路径 → ★ **前端契约里根本没有 `originName`** ⇒ 任何一次 `PUT /api/user/books`
  （同步进度/改分组/换封面）都用 `{...emptyShelfBook(), ...body}` 把它**覆盖成空** →
  `localBookPath('')` 抛「文件名越界」，而那句 throw **在 try 之外** ⇒ Fastify 兜成 500。
  这正是 `#217` 当年记的「originName 与 bookUrl 一致性」缺口，这轮拿到完整证据链。
- **修**：core `fileNameFromLocalBookUrl()`（纯函数 + 单测；三种形态都认、解析失败回空串**不抛**）；
  写入侧 PUT 空则反推/保留旧值；读取侧 content 端点反推兜底、再不行回 **410 + 说清原因**（不冒充 500）。
- ★ 自己踩的两个坑（已写进注释）：判据不能写 `startsWith('loc_book://')`（前端形态**没有**那两个斜杠）；
  切片要从 `%00` **之后**开始（带着它 `decodeURIComponent` 会抛）。

### `#232` 面板堆叠 + 页眉宽度分层
- **堆叠真凶是 `#231` 自己引入的**：`.rsp-body` 加 `flex:1 + overflow` 后成为 flex column，
  **子项默认 `flex-shrink:1`** ⇒ 每行被压扁（截图里按钮/输入框挤成一团）。
  ⇒ 所有设置行 `flex:none`。实测行高回到 32px、按钮/输入框 27px。
- **页眉宽度用户分成了两件事**：整条随页面宽度扩充；只有里面的**信息显示区域**与正文一致。
  ⇒ 组件拆两层（`.rd-tip` 整条 / `.rd-tip-in` 信息区）。
  ★ **用户可配的内边距必须绑内层** —— 绑外层时最大化下「信息区 918 vs 正文内容区 886」对不齐（探针跑出来才发现）。
- **标题栏比页眉宽 15px 不是 bug**：页眉是滚动容器内的 sticky 元素，差的就是一个滚动条宽。已写进断言与注释。
- 探针：`#223` **32/32**、`#222` **37/37**、web 208/208、core **439/439**、typecheck 0 错。

## 2026-10-03 · `#233` 页眉/页脚字号与颜色失效（`#232` 的连带后果）

用户报：「`:style` 从外层 `.rd-tip` 挪到内层 `.rd-tip-in` 之后，字号、颜色样式设置失效？」

- **真因 = CSS 自定义属性只向下继承**：`readerTipVars` 给的是 `--rd-tip-fs` / `--rd-tip-color` /
  `--rd-tip-divider` 三个**自定义属性**，而**消费**它们的三条规则（`font-size` / `color` /
  `.rd-tip-line` 的 `border-color`）全在**外层** `.rd-tip`。
  `#232` 为了修「最大化下信息区与正文对不齐」把整个 `:style`（含变量）挪到内层 ⇒
  **父元素读不到子元素定义的变量** ⇒ 三条规则全部拿到回退值（字号恒 12px、颜色恒 `inherit`、
  分隔线色一起丢）。★ 症状**没有任何报错**，只是「设了没反应」。
- **修法**：拆成两个绑定，各挂该挂的元素 —— `tipVars`（字号/文字色/分隔线色）挂**外层**，
  `tipBox`（四向内边距）挂**内层**。`#232` 的宽度对齐不受影响（探针专门断言）。
- **探针（`probe-222-scroll` 37 → 44 条全绿）**：新增 A7 段。★ 判据**直接量 computed CSS 值**而不是
  style 字符串 —— 「变量算对了但挂错元素」时字符串完全正常，只有 computed 值抓得到。
  含一条防空转：清空颜色后要**回落到正文色**（不是「碰巧等于某个值」）。
- web 208/208 · typecheck 0 错。

## 2026-10-03 · `#199` 发现链判据 · `#234` 本地 TXT 多编码 · `#198` 事件循环根治

### `#199` `verifySource` 发现链判据过窄 ⇒ 好源被误标「校验失败」
- 上游 `CheckSourceService.kt:361-370` 是**两步**（`exploreKinds().firstOrNull { !it.url.isNullOrBlank() }?.url`
  → `exploreBookAwait`）；本仓只打 `home` 并断言 `items>0`，而**多数源的 home 只返回分类清单**。
  前端 `stores/discover.ts` 走两步、校验走一步 ⇒ 口径漂移。
- ★ **真实源实测**（479 源库 / 临时实例 :3462）：481 源中 **362 带 `exploreUrl`**，
  抽样 12 个绝大多数 `home items=0 filters=1` ⇒ 旧口径会把这些**全部**误判；修后同批 **8 个通过**。
- 修：纯函数 `pickFirstExploreUrl()`（跳过 `header` 与非 url 控件，对齐上游「只取有 url 的项」）+
  `category{key:value}` 判 items；`home` 已有列表则**走短路**。
  ★ 顺带修真缺口：`EngineHub.category()` 原本**没有 `scope` 参数** ⇒ 批量校验（batch 限 RPS）
  第二步会绕过限流。
- facade **28/28**（含防空转：两步都空**仍判失败** / 短路不重复打）。取证留档：`asmr` 源仍失败是
  **分类 value 为未替换模板**（`{{ho}}/majax/...`）⇒ 源侧/脚本侧问题，**不猜着改**。

### `#234` 本地 TXT 手动指定文本编码
- ★ **底层能力早就有**（`detectCharset`/`decodeBuffer` + 服务端 `x-book-charset` + 前端第三参），
  **唯独 `ShelfView.onImportConfirm` 没传** ⇒ 本条是「接线」不是「加能力」。写清这点免得后人重复实现。
- 手动出口的必要性：★ **无 BOM 的 GBK 与 Big5 都是双字节高位序列**，可能互相误判且**不报错** ——
  实测同段字节按 gb18030 解是「第一号气」、按 big5 解是「菴珨瘍」⇒ **满屏合法汉字但读不通**，
  用户只会以为「书坏了」。
- ★ **不单列「ANSI」**：Windows 的 ANSI 就是系统默认代码页（简中 = GBK/GB18030），同一个东西。
- core 定向 18/18 · 探针 **13/13**。
- ★ 探针修了三处错判：① HTTP 头只接受 ByteString（中文编码名在 fetch 层就抛，是协议限制）
  ② 「乱码」判据不能写「必须出现 U+FFFD」（错位解出的**合法汉字**才是更坑的）
  ③ 正文按**书里存的** charset 解 ⇒ 每次读之前必须先按目标编码重新导入（否则是自造的假失败）。

### `#198` `#194` 根治：把长阻塞移出事件循环
- ★★ **最重要的发现：真元凶是 `rmSync`，不是 `spawnSync`。** `#194` 当年测到
  `render-spawnSync` max 8896ms 就定性了，本轮隔离实测：

  | 步骤 | estBlockedMs |
  |---|---|
  | `mkdtempSync` | 0 |
  | 渲染本身（不删 profile） | 1080 |
  | **`rmSync` 删 profile** | **18360** |
  | 渲染 + `rmSync`（原实现） | 21360 |
  | 渲染 + 异步清理 | 4800 |

  `rmSync(recursive)` 删刚跑过的 Chromium profile（Windows 上几千文件）**比 spawnSync 还久一倍**，
  两者**叠加**。★★ **`#194` 的埋点只包住 spawnSync 那一段，没包住 `finally` 里的 `rmSync`**
  ⇒ 当年完全看不到这 18 秒。**教训：埋点必须覆盖「清理」这类收尾动作。**
- 改：① 清理走子进程异步（新增埋点 `render-cleanup`）② 新增 `asyncRenderHtml()`（`spawn` + 串行队列上限 4；
  队列满则留痕 + 返回空串回落静态抓取，**不无限堆积** —— 否则「越慢排队越长 ⇒ 内存越涨」是正反馈）
  ③ **L1 同步渲染默认关闭**（只有 `YUEDU_SYNC_RENDER=1` 才开）。
  ★ 渲染能力**没丢**：worker 路径的 `java.webView`/`startBrowserAwait` 走 `hostRpc(..., renderer, ...)`
  ⇒ 用宿主注入的**异步** `WebRenderer`。取舍有意：宁可「部分源少一层渲染」，也不要「整个服务假死」。
- ★ 探针自身修了两处错判：① 「事件循环停顿」指标把**真阻塞**与**CPU 被抢占**混为一谈
  （Chromium 启动吃满一个核 ⇒ 定时器排不上队但循环完好；实测异步版 1520ms 判失败，追下去才发现大头是争用）
  ⇒ 判据改成「埋点口径检查 + 行为锁」；② 测「同步阻塞」**不能让被测对象与被阻塞体同进程**
  （同进程 HTTP server 靠事件循环应答，`spawnSync` 期间没人处理 ⇒ 页面加载失败 ⇒ stdout 空
  ⇒ 误判成「同步版坏了」）⇒ 改用 `file://` 本地页隔离。
- 验收：core **448/448**（新 4 条）· 全仓 **986/986** · typecheck 0 错。

## 2026-10-03 · `#235` 页眉页脚独立样式 + `#236` 置顶按钮 + `#237` 源类型/引擎筛选（用户 Add 三条）

### `#235` 页眉/页脚：字号·文字色·分隔线色各自独立 + 五种线型
- ★ **先查上游**（不凭印象）：`ReadBookConfig.kt:944-946` 只有**一份** `tipTextSize`/`tipColor`/
  `tipDividerColor`；`PageView.kt:129-130` 把**同一个** `tipDividerColor` 同时刷给 `vwTopDivider` 与
  `vwBottomDivider` ⇒ **上游确实共用**。再用 `git show 4a86c74` 核实 `#221` 之前这三个字段
  **根本没进过面板** ⇒ 用户记忆里的「之前能分开」指的是「UI 行分开、值共用」。
  ⇒ 本条定性为**超出上游的有意增强**。
- 写法上保证仍可对齐：新增 8 字段**默认 `null`/`solid` ＝回落到上游共用值** ⇒ 老配置行为一字不变；
  上游那 3 个字段**刻意不动**（还要导出给 App 端对齐）。回落逻辑放契约纯函数（可单测）。
- 线型用**字符串枚举**而非数字（加档位不破坏已有配置语义）；渲染分两路：
  solid/dashed/dotted 走 `border-style`（最省）；double/wave 走 `::after`（**border 只能画一条线**，
  伪元素 3px 才容得下「线-隙-线」），波浪用 `repeating-linear-gradient` 造锯齿。
- ★ **不用 `[style*='--rd-tip-line-style: …']` 选择器** —— 那是 Vue 序列化自定义属性的实现细节，
  空格都可能变；改挂 `data-line` 属性。
- ★ 面板 `num` 项新增 `nullable`：滑块显示**回落后的真值**。显示 `null` 会走 `Number(null)=0`
  ⇒ 界面写「0px」而实际是 12 —— **显示不生效的值就是骗人**。

### `#236` 置顶按钮：图标区分 + 再次点击取消
- 新 `SourcePinButton.vue`（三处共用，规则只写一份）。用**内联 SVG**：`⇧`/`⌃` 没有「顶端带横线」的
  字符变体，两个字符叠一起在不同字体下会错位。
- ★ 取消置顶的难点：置顶实现是「`customOrder = 全局 min − 1`」⇒ **原值被覆盖、服务端无法还原**。
  ⇒ 前端在置顶那一刻记住原值，取消时回传；无记忆（刷新后）⇒ 服务端回落 **0**（上游默认）并
  **如实标记 `approximated`**。⚠️ 有意接受刷新后丢记忆：为此往源实体塞私有字段会跟着导出/导入到处跑。
- 判据用「customOrder 严格小于其余所有源」，**不用 `< 0`**（手动排过序也可能是负数）。

### `#237` 发现页/规则工坊筛选
- ★ 真实缺口在**接口层**：源列表**根本没透出源类型**（`SourceInfo` 只有 `kind`＝引擎）⇒ 补
  `publicSource` 的 `sourceType`（照抄引擎侧 `mapKind` 口径）。⚠️ `kind` 与 `sourceType` **正交**。
- 规则工坊：引擎下拉在分组上方；**源类型下拉只在 legado 下出现**（maccms 恒 video）；
  分组下拉**池子跟随引擎** + 换引擎后清掉消失的分组。
- ★ 计数与过滤**必须同池** —— 本仓反复出现「下拉里有这个分组、选中却 0 条」。
- 实测 481 源分布：text 390 / image 58 / video 11 / audio 14 / file 8。

### 验收
core **448/448**（`#164` 立的字段数防线如期变红，是有效的）· 探针 `probe-235-237.mjs` **30/30**
（真 481 源 + **真 UI 导入**本地书 + 真 computed CSS 量两侧字号/颜色/线型/伪元素高度）· web 208 · typecheck 0 错。

### ★ 探针自身踩的六个坑（都写进注释了）
① 忘 `Page.navigate` ⇒ Chrome 停在 about:blank、没有 `window.__pinia` ⇒ **第一条断言就没输出**
② 直接打 import 端点 ⇒ `bookUrl` 是服务端编的、与前端算的对不上 ⇒ `BAD_BODY` / `n:-1`
   ⇒ **必须走真实 UI 导入**（点按钮 + `DOM.setFileInputFiles`）
③ `DOM.setFileInputFiles` 在没 `DOM.enable` 时**静默不生效**
④ 本文件 `send` 返回整条 CDP 消息 ⇒ objectId 要 `result.result.objectId`
⑤ ★ **`process.exit()` 在管道下会丢弃未 flush 的 stdout** ⇒ 表现是「exit=0 但只看到最后一行」
⑥ 忘开 `showHeaderLine/showFooterLine` ⇒ 线型规则挂在 `.rd-tip-line` 上、根本没画线；
   ⚠️ 而 `border-bottom-style` 在**没设 border 时本来就是 `none`** ⇒ 「border-style 对了」会**假通过**

---

## 2026-10-04（`#253` + `#254` · 阅读一期 UI：净化设置页选择操作 + 更多菜单替换开关）

提交 `0ff7501`。两条都是用户 2026-10-04 需求里的「一期 UI」。

### `#253` 净化设置页：全选 / 反选 / 批量操作
- **用户报的现象**是「选中多条后找不到全选/反选」——真因是模板把「有选中」与「没选中」写成
  两个**互斥**分支（`v-if="selectedRules.length"` / `v-else`）⇒ 一选中就把【全选】【反选】
  整个**藏起来**，用户没法继续改选择。
- 改法：批量条**常驻一条** —— 左半是选择操作（【全选】复选框 + 已选计数 + 反选 + 清空），
  右半是批量操作（**选中后才展开**，已有 7 个批量动作一个没动）。
- 【全选】做成**三态复选框**（全选 / 半选 / 未选）：按钮只有「点了」一个动作，表达不出三态。
  ★ 半选态要用 DOM **property** `indeterminate`，模板必须写 `:indeterminate.prop`
  （写成 `:indeterminate` 会被当作 attribute，**不生效**）。
- 作用域 = **当前筛选后可见的规则**（按分组筛选时只选这一组）；已选集合里被筛掉的旧选择不参与判「全选」。

### `#254` 标题栏「更多」里加「替换净化」开关
- 新增工具 id `replace` + `{ id:'replace', label:'替换净化', icon:'⇆' }`，**默认 pin = false**
  （用户原话就是「放在更多按钮组里」；老用户存过 pin 但没这个键的，也必须补 false，
  否则会凭空在标题栏多出一枚按钮 —— 已加单测钉住）。
- ★ 这一枚与其它按钮**性质不同**：它是**开关**（有状态），不是「点了执行一次」的动作
  ⇒ 菜单项必须显示当前「开 / 关」（`data-replace-state`），否则用户点完不知道自己处在哪个状态。
- 写**全局** `prefs.replaceEnableDefault`。**本书级**（上游 `BookReadConfig.useReplaceRule`）
  本仓 `ShelfBook.readConfig` 恒为 `null` ⇒ 要动契约 + 加列 + 迁移，不在这一期（已登记）。
- ★ 切完**必须重开本章**：净化只在**展示时**做、缓存里存的是**原文** ⇒ 不重开的话界面上这一章
  不会变，用户会以为「点了没反应」。用 `openChapter(ch, { cache:'read' })` 读回原文再跑一遍净化，
  **不重新联网**。
- 钉到标题栏后：按钮高亮（复用 `primary`，与朗读同语义）+ 悬停提示写明「已开启/已关闭」
  （不留「看不出状态」的角落）。

### 验收
- 探针 `scripts/probe-253-254.mjs` **25/25**，两次**不同端口**各跑一遍（:3510 / :3512）。
- typecheck **7 包 0 错** · web 单测 **242/242**（`reader-toolbar.test.ts` 加一条 `replace` 默认值断言）。

### ★★ 探针踩坑（本轮最值钱的一条，已写进脚本注释）
`Page.navigate` 到**只有 hash 不同**的 URL 是一次**同文档导航** —— 文档**不重载**、
`main.ts` 的 `hydrate()` **不重跑** ⇒ 净化面板**恒空**。
更迷惑的是：localStorage 里还留着上一轮写下的 `[]`，看起来「像」hydrate 确实跑过并拿到了 0 条
（我一度去查 store 逻辑、`pull` 分支、接口形状，全是白跑）。
**cache-buster 必须放在 `#` 之前**（`/?r=…` 而不是 `/#/?r=…`），否则只是改了 fragment。
⇒ 另加一条**脚手架自检**断言：重载后 store 必须已对齐到 N 条，把这类**空转**钉死
（否则后面所有断言都会在「0 条」上虚假通过）。

> 顺带补了两条「防空转」：① 铺规则后**回读**服务端（`res.ok` 不等于真存进去）；
> ② `#254` 翻转后回读 `/api/user/prefs` 证明**真落盘**（不是只改了界面上的字）。

---

## 2026-10-04（`#260` · 净化「全局 / 本书」体系 + 起效替换 + 三处共用编辑对话框）

提交 `e992ba9`（代码）+ 本次文档提交。用户 2026-10-04 第 1 项，**先读上游定语义再动手**，
结论落在新分册 [`docs/live/notes-replace.md`](../live/notes-replace.md)。

### ★★ 上游梳理（用户点名要的那一条）
上游**根本没有「全局规则表 / 本书规则表」两张表** —— 只有一张全局 `replace_rules` 表，
「本书级」是**三层机制叠出来的**：

| 层 | 载体 | 作用 |
|---|---|---|
| ① 规则的**作用范围** | `ReplaceRule.scope` / `excludeScope` | 这条规则对**哪些书**生效（按**书名/源名子串**筛，`ReplaceRuleDao.kt:100-114`） |
| ② 本书的**开关** | `Book.ReadConfig.useReplaceRule: Boolean?`（`Book.kt:499`） | 这本书要不要跑（`null` = 跟全局 `AppConfig.replaceEnableDefault`） |
| ③ 本书的**手动规则集** | `Book.ReadConfig.manualReplaceRuleIds`（`Book.kt:513`） | **只用手动勾的那几条** —— 注意是**替代**，且 `findByIds` 无过滤 ⇒ **无视 `isEnabled`/`scope`** |

「这本书跑不跑」的判据只有一处：`Book.getUseReplaceRule()`（`Book.kt:226-236`）三级回落
（本书设过 ⇒ 用它 / 图片·epub ⇒ 默认关 / 否则全局默认）。
「起效」的判据在写入侧：`ContentProcessor.kt:193` `if (mContent != tmp) effectiveReplaceRules.add(item)`
—— **真的改动了正文**才算起效，且只收**正文**、只算**当前章**。

⇒ 「设置页」改的是**规则内容**（全局共用）；「阅读界面开关」改的是**这本书要不要跑**；
「起效列表」看的是**这一章真的改了什么**，且它的 ✕ 会去**停用那条全局规则**（`EffectiveReplacesDialog.kt:110-111`）。

### 落地三件事
1. **阅读界面「更多 → 替换净化」改为本书级**。`#254` 写成全局是错的（上游本来就是本书级）。
   ★★ **不需要加列、不需要迁移** —— `books.readConfig` 列**早就在 DDL 里**（`sqlite.ts:137`）、
   契约 `BookReadConfig.useReplaceRule` **早就定义**（`user-data.ts:144`）、持久层也已往返
   （`sqlite.ts:674/719`），缺的只是前端映射（`user-map.ts:146` 原先恒写 `null`）与消费点。
   ⇒ 只写 `useReplaceRule` 一个键（其余 18 个字段没有数据源，整份透传＝把契约默认值伪装成用户设置）。
   三态必须保住：`null`（跟随全局）与 `false`（显式关闭）不可塌成两态；服务端空列读回的是
   `emptyBookReadConfig()`（**不是字面 null**）⇒ 映射层必须归一成 `null`（单测锁住）。
2. **起效替换**（新增入口）→ 本书起效列表；✕ 关闭起效；点条目开编辑弹窗。
3. **三处共用编辑对话框** `ReplaceRuleDialog.vue`。此前本仓有**两份**：设置页是「列表下方就地展开」，
   选区「替换」是**只有 4 个字段**的简化弹窗（少 分组 / 排除范围 / 启用 / 超时）⇒ 必然漂移
   （用户从阅读界面建的规则还得回设置页补字段）。预览走与本仓**真正生效路径同一条**纯函数。

### 验收
探针 `scripts/probe-253-254.mjs` **50/50**（两次不同端口 :3522 / :3523）· typecheck 7 包 0 错 ·
web 单测 **244/244**（+2）。
★ 两条防空转是本轮最要紧的：
- 点开关后**全局默认 `replaceEnableDefault` 没被动过** ⇒ 证明它真是**本书级**（否则「看起来生效了」
  其实是写了全局 —— 那种假通过会掩盖最核心的语义错误）；
- 本书覆盖真的落库（`GET /api/user/books` 的 `readConfig.useReplaceRule`，**轮询**等书架防抖 `pushDiff`；
  立刻读会读到旧值，那是探针自己的时序问题，会浪费一整轮去查错方向）。

### ★★ 探针两个新坑（已写进脚本注释）
1. **Vue 的 reactive 数组经 CDP `returnByValue` 回来是 `{"0":95001}` 而**不是数组**
   ⇒ 拿回形状再 `Array.isArray` / `.includes` 会**误判**（第一版就这么红的，且看起来像功能坏了）。
   成员判断必须在**页面内**做。
2. **CDP 下没有 dialog 处理器时原生 `confirm()` 会一直挂着** ⇒ `Runtime.evaluate` 永不返回 ⇒ 探针**卡死**。
   必须监听 `Page.javascriptDialogOpening` 并 `handleJavaScriptDialog({accept:true})`。
   （「关闭起效」就用 `confirm` 做二次确认。）

---

## 2026-10-04 · `#255` 选区工具条一级 / 二级重组（提交 `347b341`）

**用户原话**：「`#255`（选中文本工具栏一级/二级重组）」
**任务定义**（§5 早登记）：一级只留 复制 / 书签 / 字典 / 高亮 / 笔记 / 更多，其余收进【更多】二级菜单。

### 上游对照（先读源再动手）
`app/src/main/res/menu/content_select_action.xml` 每条都带 `app:showAsAction` ——
带 `"never"` 的（高亮 / 搜索正文 / 浏览器 / 分享）就是 Android 的**溢出菜单**。
⇒ **上游本来就有「一级 / 二级」这条分界**，本仓只是按用户口径重排。
「收进去 ≠ 没有」（关掉/收起的按钮功能一个不少）与标题栏「更多」(`#221`) 完全同源。

### 改了什么
1. **一级**（`.rd-selmenu` 的**直接 button 子级**）= 复制 / 书签 / 字典 / 高亮 / 笔记 / 更多 ▾
   —— 顺序也照用户口径排；**二级** `[data-sel-more-menu]` = 全选 / 替换 / 搜全书 / 本地字典。
2. **标签「划线」→「高亮」**：实现从 `#146` 起就叫 highlight（`addHighlightFromSelection` /
   `HIGHLIGHT_STYLE_*`），只有按钮文案是历史遗留 ⇒ 一并改**用户可见文案**
   （toast「已高亮 / 已删除高亮 / 这里不能高亮」、标注 tab 的「高亮」标签、样式菜单「删除高亮」）。
   行为**不动**（`#256` 才做「独立配置的高亮标记」）。
3. `hideSelMenu()` / `selectAllText()` 同步收二级；`selMoreDown` 复位（否则下次开菜单先画错朝向一帧）。

### ★★ 两次翻车与终解（本轮最值钱的部分）
**第一版**：写死「菜单挂在选区上方 ⇒ 下拉也朝上」，理由是「朝下会盖住刚选中的字」。
探针实测下拉**顶边 = -15px**（最上一行被视口裁掉）。根因不是 CSS：菜单自身「在上/在下」的判据是
`rect.top < SELMENU_H + 12` —— 一个**估计值** 46px ⇒ `selTop ∈ [46, ~160]` 这一带里
**菜单在上、可上方只够放菜单（34px）、放不下下拉（~116px）**。

**第二版**：改成「上方放不下就往下翻」⇒ 视口不裁了，但下拉**正好压住刚选中那句字**
（量到 下拉 143~259 覆盖 选区 154~179）—— 等于把第一个问题换成了另一个问题。

**终解**：先按「背离选区」渲染 → `nextTick` 后量**菜单与下拉的实际矩形** →
整组高度（间隙 16+6 + 菜单高 + 下拉高）在哪一侧放得下，就把**整组**挪过去：
- 原本在上、上方放不下而下方放得下 ⇒ `selXY.below = true`（整组挂到选区下方，下拉朝下）；
- 反向对称；
- 两侧都放不下（窗口极矮）⇒ 保持不动 + `console.warn` 留痕（铁律 3），
  宁可压住一点正文，也不要把菜单裁到视口外（裁掉的部分**点都点不到**）。

**又一次探针抓到的**：「更多」按钮第一版被包在 `<span class="rd-sel-more-wrap">` 里（为了给它做定位基准）
⇒ 「一级 = 菜单的直接 button 子级」这条判据不认它（一级 5 项 vs 期望 6 项），DOM 层级也与语义不符。
定位基准改用**菜单自身**（`.rd-selmenu` 有 `transform` ⇒ 天然是定位容器；`right:4px` =
菜单 padding 内侧 = 末枚按钮右缘），按钮回到一级的直接子级。

### 验收
- `scripts/probe-253-254.mjs` **58/58**（:3524 / :3525 两次不同端口）。`#255` 段五条断言：
  一级**恰好** `["复制","书签","字典","高亮","笔记","更多 ▾"]`（含顺序）·
  ★ 防空转①：全选/替换/搜全书/本地字典**已不在**一级 · ★ 防空转②：二级**默认收起** ·
  下拉**四边都在视口内** · 下拉**背离选区**（没背离时必须「翻转有据」，防「没量就翻」）。
  几何数据：菜单 195~231 / 选区 154~179 / 下拉 236~352（`dir=down`，不覆盖选区）。
- `scripts/probe-146-highlight.mjs` **46/46**。两处更正：
  ① `menuBtn` / `clickMenuBtn` 改成「一级找不到就点开『更多』再找」—— **不写死位置**，
     写死会让探针在「功能没坏、只是换了位置」时误报失败（那种假失败最浪费排查时间）；
  ② F 段断言「点一下高亮 ⇒ 立刻少一条」是 **`#132` 之前**的契约（用户 2026-09-30 报
     「想改底色却把划线删了」⇒ 改成先弹样式菜单），**早已失效**，按现状更正为
     「点高亮 ⇒ 弹样式菜单 ⇒ 点『删除高亮』⇒ DOM 与服务端同时减一」。
- `scripts/probe-ui-fixes4-20261001.mjs` 头部标注**已失效**（`#253`/`#255`/`#260` 三次改动都覆盖了它的断言，
  最明显的是它仍引用 `#260` 已删除的 `.rd-dlg-replace` / `[data-rr-quick-pattern]`），
  现役替代 = `probe-253-254.mjs`；**保留文件只为给「当时验收了什么」留档**。
- typecheck 7 包 0 错 · web 单测 **244/244**。

---

## 2026-10-04 · `#256` 选中文本高亮标记（一期）（提交 `e76b192` 代码 + `e5f55be` 修缺陷与探针）

**用户原话**：「`#256`（高亮标记一期）」；定义 = 独立一套配置（不与全局下划线混用）/
点高亮弹工具栏（样式·备注·创建规则·复制·删除）/ 多条样式预设 / 单条可配
（矩形·圆角·胶囊·马克笔 + 底色 + 文字色 + 粗斜 + 下划线四参数 + 删除线）。

### 开工前先找用户拍了一次板（范围差近一倍）
动作栏的「创建规则」在上游是 `HighlightRule`：**12 字段实体 + 独立表 + 规则引擎**，
本仓一行都没有，要补 ≈ 15 个文件 ⇒ 与剩下的界面部分**规模相当**。
⇒ 用户拍板：**拆成 `#262`**，本轮**保留按钮位 + 点击如实提示**（不做假实现）。

### 落地
1. **零加列零迁移**：`BookHighlight.style` 本来就是自由 JSON 串（照抄上游 `BookHighlight.kt:36`）
   ⇒ 样式怎么扩都不动表结构、不动同步协议。
2. `utils/highlight-style.ts` 扩成：`fillShape`（上游 6 种取 4 种）+ `underline{kind,color,width,distance}`
   + `textColor` / `bold` / `italic` / `strike`；新增 `visibleHighlightStyle()`（空样式渲染时回落默认，
   上游同名函数，`ReadBookActivity.kt:3017-3019`）。
3. **旧数据兼容**（必须做）：`#146`~`#255` 落库的 `underline` 是**字符串**（`"wavy"`）⇒
   新模型是对象。不兼容 ⇒ 老用户下划线**静默消失**（判成 null、不报错）。已按「字符串即线型」兼容。
4. `.rd-hl` 不再硬编码底色与 `border-bottom` —— 那正是「改了样式盖不住」的根因，
   且「底色」与「下划线」两条通道必然打架。默认样式改由 `HIGHLIGHT_STYLE_DEFAULT` 提供
   （带一条实线下划线：`#146` 就记下的**墨水屏白底对比度**理由，现在它可被用户改掉）。
5. **「独立一套配置」**：契约新增 `highlightLastStyle`（`PreferKey.highlightLastStyle`）
   ⇒ 新建高亮沿用上次那套；高亮的下划线**只读自己的样式**，绝不读写
   `GlobalReaderPrefs.underline*`（**单测锁死**）。刻意**不进** `READ_STYLE_KEYS`（应用级偏好）。
   → `user-data.test.ts` 的字段数守卫按组登记（`READ_PREFS_GLOBAL_KEYS`）。
6. 新增 `HighlightStyleDialog.vue`（6 条预设 + 各通道 + 预览条；预览与正文走**同一套** vars/class）。
   动作栏改纵向 5 项（对齐上游 `showHighlightActionMenu`）。备注框独立成一个小浮层。

### ★★ 探针用真鼠标抓到一个自 `#146` 起就存在的真缺陷
**症状**：点一下高亮 ⇒ 菜单**闪一下就没**。
**根因链**：① 点高亮会**清空 DOM 选区**；② `onDocMouseUp` 在选区空时 `setTimeout(showSelMenuFromSelection, 0)`；
③ 那里「选区空了就收面板」分支调 `hideSelMenu()`；④ 而当时 `hideSelMenu()` **顺手也把 `hlMenuOpen` 收了**。
⇒ `mousedown`(收) → `click`(开) → **0ms 定时器(又收掉)**。

**为什么旧探针 46/46 全绿**：`probe-146` 用 `el.click()` —— **只派发 `click`**，
不派发 `mousedown`/`mouseup` ⇒ 那条清理路径整个被绕过。
本轮 `probe-256` 一律**真实鼠标事件**，第一步就抓到。
⇒ 再次验证本仓那条纪律：**浮层一律用真鼠标验，`el.click()` 会把「被盖住 / 被下一次事件收掉」全绕过去。**

**修法**：`hideSelMenu()` 只管选区菜单，新增 `hideHlMenu()` 管动作栏；
`onDocMouseDown` 补 `[data-hl-menu]` 守卫（★ 元素在 `mousedown` 与 `mouseup` **之间**被移除时，
浏览器**不再派发 `click`** ⇒ 五个动作会全变「点了没反应」）；
换章 watcher 与 `#227` 的「跨关开保留」复位处一并补（`ReaderOverlay` 是常驻组件）。

### 验收
- `scripts/probe-256-highlight.mjs`（新）**36/36**，`:3533`/`:3535` **两次换端口**。
  全真鼠标 + 剪贴板**真读回**（权限拿不到时如实 SKIP）。覆盖：默认样式 / 动作栏**恰好五项（含顺序）** /
  样式对话框 / 预设改了**正文 computed 且服务端同改**（轮询）/ 四种形状 **computed 半径互不相同**
  （★ 只比半径数值 —— 把 class 名比进去会让断言**恒真**）/ 下划线四参数逐项（含「无 ⇒ 不含 underline」防空转）/
  上次样式沿用 + `prefs` 落库 / 备注落库 / 复制 / 删除双写 / **旧数据 `underline` 字符串兼容**。
- `probe-146-highlight` **46/46**（同步动作栏契约：「删除高亮」→「删除」，F 段注释一并更正）。
- `probe-253-254` **58/58** 无回归（改动触及选区菜单的收起路径）。
- typecheck 6 包 0 错 · core **454/454** · web **257/257**（新增 13 条 `highlight-style.test.ts`）。

### ★ 顺手订正一条错文档：「改前端也要重启 3000」早就不成立
`#256` 收尾时按老规矩准备让用户重启 3000，**实测发现根本不用**：
- 3000 那台实例 `uptimeSec=9357`（≈2.6h，**早于** 12:51 的 dist 构建），`curl` 首页却已经拿到
  **新构建的** `assets/index-YcbcpSNk.js`，且该 JS 里含 `data-hl-action` ⇒ 它发的是新代码。
- 读实现确认：`app.get('/*')`（`apps/server/src/index.ts:2572`）**每请求**调 `resolveWebDist()` 并
  `fs.readFileSync()`；`apps/server/src/web-dist.ts:10-11` 写明这是**故意**的
  （「回退页的文案承诺『apps/web 构建后自动替换』——只有重新探测才兑现这句话（不必重启服务）」）。
  运行中的 `apps/desktop/server-bundle.mjs`（`382102`）同款逻辑。
- ★ **`docs/live/memory.md` §交付纪律一直是正确版本**（「只改前端……服务端按请求读 dist，**不用重启**」）；
  错的是 `docs/live/project-status.md` 头部的「最容易再踩的一条」与 `.workbuddy/memory/MEMORY.md`
  的「交付四步」——那里还写着「也要重启 3000／服务端**启动时**才读入 dist」。
  用 `git log -S` 定位：每请求探测由 **`c991256`**（「修『最小演示页』回退」）引入 ⇒ 那两处是**该提交之前**的事实。
- ⇒ **教训**：这正是本仓铁律「**别把文档里的旧结论当事实**」的又一例（此前已发生过多次，
  如「文档说 `readConfig` 恒 null」）。**文档里的因果结论也要标时间/提交号**，否则会被当成永久约束。
- ⇒ 已订正：`project-status.md` 头部（含「原先是错的、哪个提交之后不成立」）、`MEMORY.md` 交付四步
  （并把「详版」指针从 `notes-collab.md` 改到真正承载它的 `docs/live/memory.md`）。
- ★ **准确表述**（写进上面两份）：**改前端只需 `pnpm --filter web build`，不用重启 3000；重启只为服务端改动。**
  唯一例外：**Electron 打包态** `YUEDU_WEB_DIST` 指向 `resources/web-dist` **副本**
  ⇒ 要重跑 `node apps/desktop/prepare-dist.mjs`（开发态 `main.js:146-148` 直接指仓库 `apps/web/dist`，不受影响）。

---

> ⏭ **本文件于 2026-10-04 达 54504 非空白（阈值 8000）⇒ 按 `docs/README.md` 规则已轮换**：
> `#257` 起的条目写在 [`agent-changelog-2026-10-04.md`](agent-changelog-2026-10-04.md)。
> 本文件**保持不动**（logs 铁律：只追加、绝不修改删除已有内容）。
>
> ⚠️ **订正一行导航**：本指针原写作 `agent-changelog-202701.md`，用户 2026-10-04 拍板命名规则为
> `agent-changelog-<日期>.md` ⇒ 那个文件已重命名为 `agent-changelog-2026-10-04.md`。
> **只改这一个「指向已经不存在的东西」的链接**（留坏链比改链接更糟）；本文件的历史条目一条未动。
