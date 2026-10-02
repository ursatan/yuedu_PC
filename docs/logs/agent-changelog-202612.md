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
