# 2026-11-07 第 15 轮 · 朗读音色语言筛选（默认仅中文 + 已选筛选外可见）（#847）

> 任务来源：用户反馈「朗读音色列表把所有语言的系统音色都列出来了，加语言筛选：默认只显示中文，可切全部语言；已选音色被筛掉时要能看出『已选但被筛掉』而不是未选」。
> 编号说明：开工 `rounds-index --next` 给 `#846`，但并行会话已在 `ReadStylePanel.vue`/`ReaderOverlay.vue` 用 `#846`（翻页动画方向轴等）⇒ 按「撞号顺延」改用 **`#847`**。

## 1. 问题与口径

- Chromium `speechSynthesis.getVoices()` 返回系统**全部语言**的音色（Windows 常见几十条），中文用户在一长串 `en-US`/`ja-JP` 里找不到中文。
- 时间基准：`getVoices()` 在 `voiceschanged` 后异步就绪 ⇒ 筛选只能作用在**已加载的列表**上，不能过滤请求。
- 关键坑：若直接按筛选结果渲染 `<option>`，已选音色的 `:value` 会落到空选项 ⇒ 下拉显示「系统默认」⇒ 用户会以为**自己的选择被清掉了**（实际 `prefs.voiceId` 仍在）。

## 2. 实现

### 2.1 纯逻辑（`apps/web/src/utils/read-aloud-core.ts`）

- 新增 `VoiceLangScope = 'zh' | 'all'`，`DEFAULT_VOICE_SCOPE = 'zh'`。
- `isChineseVoiceLang()`：正则 `^(?:zh|cmn|yue)(?:$|[-_])`（忽略大小写）⇒ 认 `zh` / `zh-CN` / `cmn-Hans-CN` / `yue-HK`，不认 `zhu`（避免前缀误判）。
- `normalizeVoiceScope(v)`：只认 `'all'`，其它（`null`/空串/非法值）一律回落 `'zh'`。
- `filterVoicesByScope(voices, scope)`：`all` 原样返回；`zh` 只留中文。
- `isVoiceFilteredOut(voices, voiceId, scope)`：三重判据 —— 有 ID、ID 在**全量列表**里、但不在**当前筛选结果**里 ⇒ 才算「已选被筛掉」。未选 / 列表未加载 / ID 失效都不算（避免误报）。

### 2.2 界面（`apps/web/src/components/ReadAloudBar.vue`，朗读设置面板）

- 新增「语言」下拉（`data-al-voice-scope`）：`仅中文`（默认）/ `全部语言`。
- 音色下拉改为渲染 `filteredVoices`；已选被筛掉时，**额外保留一条**当前选中项：

```html
<option v-if="selectedHidden && selectedVoice" :value="selectedVoice.id">
  {{ selectedVoice.name }}（{{ selectedVoice.lang }}）· 已选，当前筛选外
</option>
```

- 两条可见提示：
  - `data-al-voice-empty-scope`：当前筛选下无音色（提示切「全部语言」，已选不会被清掉）；
  - `data-al-voice-hidden`：已选音色不在当前筛选（给出语言码与切换路径）。
- 未改 `ReaderOverlay.vue`；未改 store 的音色选择语义（`setVoice` 仍是唯一写入点）。

### 2.3 持久化

| 内容 | 存储位置 | 默认 | 行为 |
|---|---|---|---|
| **语言筛选档位** | `localStorage` 键 `yuedu-read-aloud-voice-scope` | `zh`（仅中文） | 切换即写；下次打开沿用；非法值回落 `zh` |
| **已选音色** | `localStorage` 键 `yuedu-read-aloud`（`prefs.voiceId`） | `null`（系统默认） | **不变**；被筛掉也**不被清空** |

> 两者独立：切筛选只改可见列表，不改 `voiceId`；把筛选切回「全部语言」就能重新看到/选中它。

## 3. 单测

新增 `apps/web/tests/read-aloud-voice-scope-847.test.ts`（5 条）：中文语言码识别、默认/非法值回落、`zh`/`all` 过滤、已选被筛掉识别、未选/列表未加载/ID 失效不算被筛掉。

回归：`read-aloud-voice-scope-847` + `read-aloud-gap-842` + `read-aloud-interrupt-835` = **15/15 通过**；`pnpm --filter @yuedu/web typecheck` 与 `pnpm --filter @yuedu/web build` 均通过（仅既有 chunk 体积警告）。

## 4. 真实 Chromium 实测

- 环境：临时端口 `3405` + 临时数据目录 + 临时 Chrome profile；`speechSynthesis` 用 `addScriptToEvaluateOnNewDocument` 注入 5 条替身音色（`zh-CN`/`zh-TW`/`yue-HK`/`en-US`/`ja-JP`）；离线章节造一本书，点工具条「朗读」→ 展开浮条 → 打开设置面板。
- 产物：`tmp/probe847-voice-scope.mjs`（跑完自动清理；全程 **0 条控制台错误**）。

| 步骤 | 语言下拉 | localStorage | 音色下拉 | 提示 |
|---|---|---|---|---|
| 全新 profile | `zh` | `null` | 系统默认 + **3 条中文**（`zh-CN`/`zh-TW`/`yue-HK`） | 无 |
| 切「全部语言」 | `all` | `all` | 系统默认 + **5 条**（多出 `en-US`/`ja-JP`） | 无 |
| 选 `en-US` 后切回「仅中文」 | `zh` | `zh` | 值仍为 `en-us`，首项显示「Microsoft David（en-US）· **已选，当前筛选外**」+ 3 条中文 | 显示「已选音色…不在当前筛选」 |
| 切回「全部语言」并刷新 | `all` | `all` | 5 条全部恢复；值仍为 `en-us` | 无 |

结论：默认仅中文生效；筛选档位跨刷新保持；已选音色被筛掉时**仍显示为已选**，不会退化成「系统默认/未选」。

## 5. 约束遵守

- 未改 `ReaderOverlay.vue`（并行会话仍在改同一文件）。
- 不 push、不 amend、未用 `git add -A`；round 号按 `--next` 取，撞号后顺延到 `#847`。
- 未重启用户 3000；实测用临时端口/临时数据目录/临时 profile，跑完已清理。

## 6. 后续

- 观察 Windows 上常见音色命名（如 `Microsoft Huihui - Chinese (Simplified, PRC)`）的 `lang` 是否都为 `zh-*`；若有个别 `cmn-*`/`yue-*` 已被正则覆盖。
- 若日后接入 HTTP TTS 多音色列表（`#821` 双音色），同一 `VoiceLangScope` 逻辑可直接复用。
