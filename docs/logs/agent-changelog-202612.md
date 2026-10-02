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
