# `#839` P0 朗读 `interrupted` 修复 + `#821` B2 双音色（默认关 · 观察中）

> 用户 2026-11-07 插单：先修「右键朗读本段 / 上句 / 下句 / 章末换章」四条路径的 `朗读出错：interrupted`，再继续双音色。
> 约束：尽量不动 `ReaderOverlay.vue`；不 push / 不 amend / 不 `git add -A`；临时端口实测后清理；不改用户的 3000。

## 一、P0：`interrupted` 根因（先取证）

### 1. 时序（哪一行、什么打断了什么）

`interrupted` 不是引擎/网络错误，是 **Web Speech 被 `speechSynthesis.cancel()` 主动中止**后，
浏览器**异步**派发给**上一条 utterance** 的 `onerror`。旧实现把这条「自己打断自己」的错误
当成新播放失败：

- 旧 `createWebSpeechEngine().speak()` 直接把 `u.onerror` 绑到 `o.onError`（无代际判定）。
- `cancel()` 调 `speechSynthesis.cancel()` ⇒ 旧 utterance 稍后回调 `error='interrupted'`。
- store 的 `onError`（`apps/web/src/stores/read-aloud.ts:460-464`）收到后写
  `朗读出错：interrupted` 并 `pause()` ⇒ **刚起播的新声音被 pause 掉**。

四条路径都是「**先 cancel 再 speak 的同一拍**」：

| 路径 | 触发点 | 时序 |
|---|---|---|
| 右键「朗读本段」 | `ReaderOverlay.vue:3065-3076` | `al.play()` 起播第 1 句 → `al.pause()`（内部 `engine.cancel()`）→ `al.resume()` 从本段重念；旧句的 `interrupted` 晚到 ⇒ 新句被 pause |
| 上句 | `read-aloud.ts:570` | `engine.cancel(); speakCurrent()`；旧句 `interrupted` 晚到 ⇒ 新句被 pause |
| 下句 | `read-aloud.ts:578` | 同上 |
| 章末自动换章 | `read-aloud.ts:655-665` + `588-603` | `await reader.openChapter()` 触发 `displayParagraphs` watch ⇒ 旧章 `engine.cancel()` + `speakCurrent()`；随后 `stepChapter` 再 `speakCurrent()`；旧章 `interrupted` 晚到 ⇒ 打断新章 |

另有 `applyEngine`（`read-aloud.ts:321`）在切换后端时也会 `engine.cancel()`，同属一类时序；
手动点底条「朗读」能成功，是因为当时没有在途 utterance 可被 cancel。

### 2. 修复（只动播放引擎，不改 `ReaderOverlay.vue`）

`apps/web/src/stores/read-aloud.ts` 的 `createWebSpeechEngine()` 增加**代际号 `gen`**：

- 每次 `speak()` / `cancel()` 都递增 `gen`；
- `onstart` / `onend` / `onboundary` / `onerror` **只认自己这一代**（`read-aloud.ts:155-193`）；
- `interrupted` / `canceled` / `cancelled` 属于「被自己打断」⇒ 在引擎内**内部消化**，不上浮；
- 其它系统错误翻成人话（`read-aloud.ts:110-137` 的 `describeSpeechError`），不再把
  `synthesis-failed` / `network` / `audio-busy` 等英文原名直接怼给用户。

`ReaderOverlay.vue` **零改动**。右键入口仍然按原逻辑「play → pause → resume」，但旧代的
回调已失效，不会再出现 `朗读出错：interrupted`。

### 3. 回归锁（`apps/web/tests/read-aloud-interrupt-835.test.ts`）

用假 `speechSynthesis` 手动派发回调，锁住 4 条时序：

1. 上句/下句：`cancel` + 新 `speak` 后，旧 utterance 的 `interrupted` / `onend` 全部丢弃；
2. 右键朗读本段：`play → 立刻 pause → resume` 的同一拍不报错；
3. 章末换章：旧章 `onend` / `interrupted` 不会推进/打断新章；
4. 非中断类错误翻成人话（断言不含 `synthesis-failed` / `network` 英文原名）。

`pnpm --filter @yuedu/web exec tsx --test tests/read-aloud-interrupt-835.test.ts` 全绿；
`apps/web` 全量测试与 `pnpm --filter @yuedu/web build` 通过。

> 说明：无头浏览器没有真实语音包，`interrupted` 是浏览器事件时序问题，单元测试用假
> `speechSynthesis` 精确复现「cancel 后异步 onerror」；四条真实点击路径需在用户 release
> 构建再用实机听一遍（代码路径已按同一时序修复）。

## 二、顺手评估：朗读「一句一停」的间隙（**只给方案，本轮不改**）

### 现状（为什么慢）

HTTP 引擎是**串行、无预取**：

- `apps/web/src/stores/read-aloud.ts:459` 当前句 `onEnd` → `advance()`（`:483-493`）
  → `speakCurrent()`（`:412-466`）
- `apps/web/src/utils/http-tts-engine.ts:50-70` 在 `speak()` 被调用时才请求
  `/api/tts/speak`，拿完 blob 才 `new Audio()` + `play()`

⇒ 句间空隙 = **一次完整网络往返 + 音频下载 + 解码 + `play()` 启动**。国内源实测常见
300ms~1.5s；网络差或引擎慢时更久。系统语音是本机合成，空隙明显更小，所以用户主要感知在
HTTP 引擎上。

### 可选优化（按性价比排序）

| 方案 | 做法 | 预估收益 | 风险/成本 |
|---|---|---|---|
| **① 下一段预取（推荐先做）** | 当前段开始播放时，后台请求 `index+1` 的音频（1 段 LRU）；`onEnd` 直接用已到手的 blob | 去掉网络往返+下载，句间空隙可降到 `play()` 启动 ≈ 30~100ms；**收益最大** | 中低：需在切句/暂停/换章时作废预取；多占 1 段内存 |
| ② `ended` 前预起播 | 双 Audio 交叉，当前段结束前 ~100ms 起播下一段 | 理论空隙 <50ms | 高：重叠/双声、音量淡入淡出、暂停语义复杂，不建议第一版 |
| ③ 服务端按文本哈希缓存 | 同一段文本/引擎/语速的音频缓存 | 预取的请求本身更快，重复朗读收益明显 | 中：缓存键要含引擎/语速/槽位；隐私与磁盘治理 |
| ④ 可配置句间停顿 | 用户可调「句间停顿 0/100/300ms」 | 只是把空隙变成可控，不减少固有延迟 | 低，但解决不了网络延迟 |

**建议**：先做 ①（一段预取）+ 切句/暂停/换章时 `AbortController` 作废；配合 ③ 做可选缓存。
与双音色一起排下一批，不在本轮改。

## 三、`#821` 双音色：模型与字段设计

### 1. 数据模型（一条引擎两个槽）

```
TtsEngineConfig
├─ 主槽 = 顶层字段（Legado HttpTTS 同名：name/url/contentType/header/jsLib/loginUrl/concurrentRate）
├─ secondary?: TtsVoiceSlotConfig   ← 副槽（字段与主槽同名）
└─ 引擎级：id / name / enabled / timeoutMs / method / body / headers / remark

TtsConfigFile
├─ dualVoice: boolean       ← 默认 false（单音色，行为与 #822 完全一致）
├─ activeVoice: 'primary' | 'secondary'   ← 默认 primary；关掉双音色时保留上次选择
└─ enabled / defaultEngineId / engines[]  ← 三层门禁不变
```

### 2. 字段映射（粘贴兼容）

| 槽 | 字段 | 与 Legado 关系 | 说明 |
|---|---|---|---|
| 主槽 | `name` / `url` / `contentType` / `header` / `jsLib` / `loginUrl` / `concurrentRate` | **同名同义** | 直接粘 Legado `HttpTTS` JSON 即填主槽 |
| 主槽扩展 | `method` / `body` / `headers` / `timeoutMs` / `remark` | 本仓扩展 | HTTP 层更可控；Legado JSON 没有也能用 |
| 副槽 | `secondary.name` | 本仓扩展 | 只作槽位显示名（旁白/对话），不参与请求 |
| 副槽 | `secondary.url` | 与主槽 `url` 同名 | **可留空** ⇒ 沿用主槽地址，只改其它参数 |
| 副槽 | `secondary.contentType` / `method` / `body` / `header` / `headers` / `jsLib` / `timeoutMs` / `remark` | 与主槽同名 | 未填写字段**继承主槽**；`headers`/`header` 填了就整体覆盖 |
| 全局 | `dualVoice` / `activeVoice` | 本仓扩展 | 默认 `false` / `primary` |

粘贴解析：canonical `secondary`，兼容别名 `voice2`；只填 `name`/`remark` 的副槽视为
「没配副音色」（避免出现与主槽同音的假副槽）。

### 3. 切换粒度（用户拍板「先做最简单形态」）

- **本轮只做「全局主/副」**：设置页一个双音色总开关 + 一个「当前音色」选择；
- 不做「按角色（旁白/对话）自动分流」：需要判断每句是旁白还是引号对话，属于下一层语义，
  过度设计风险高；已在此记录为后续扩展；
- **回退规则**：`dualVoice=false` ⇒ 永远主槽（请求与单音色逐字节一致）；
  `dualVoice=true && activeVoice=secondary` 且副槽未配置 ⇒ **自动回退主槽**，
  `fellBack=true`（服务端响应头 `x-tts-fellback: 1` 可诊断）；
- **持久化**：`dualVoice` 与 `activeVoice` 落 `data/tts-engines.json`；关掉双音色只改开关，
  保留 `activeVoice`，下次打开回到上次选择。

### 4. 单音色回归

- core：`resolveTtsVoice()` 在 `dualVoice=false` 时**返回同一个引擎对象**，请求不经过任何槽位合并；
- core 单测断言主槽 `buildTtsRequest` 结果与单音色**深度相等**；
- 实测：`dualVoice=false, activeVoice=secondary` 仍然 `slot=primary`、字节与主槽一致（见下）。

## 四、实测

### 1. 两槽出声（临时 3101 + 临时数据目录；跑完已停并删除目录）

引擎：主槽 = 百度 `fanyi.baidu.com/gettts`（`spd=5`），副槽 = 有道
`dict.youdao.com/dictvoice`（`type=2`），两槽共用 `User-Agent` 头。文本均为「你好」。

| 场景 | HTTP | content-type | `x-tts-voice-slot` | `x-tts-fellback` | 字节 | 音频魔数 |
|---|---|---|---|---|---|---|
| 双音色 · 主槽 | 200 | `audio/mpeg` | `primary` | 0 | **8928** | `ff f3 88` |
| 双音色 · 副槽 | 200 | `audio/mpeg` | `secondary` | 0 | **1920** | `ff f3 e4` |
| 副槽缺失 · 选副槽 | 200 | `audio/mpeg` | `primary` | **1** | 8928 | `ff f3 88` |
| 单音色（`dualVoice=false`） | 200 | `audio/mpeg` | `primary` | 0 | 8928 | `ff f3 88` |

两槽字节/魔数不同 ⇒ 确实走了不同 URL 模板；副槽缺失仍 200 出声并标记回退。

### 2. 设置页实测（浏览器自动化，`http://127.0.0.1:3101/#/settings`）

- 「双音色」开关存在且为 ON，「当前音色」显示主音色，引擎卡片有「副音色」标签；
- 点「副音色」→ **刷新页面后仍是副音色**（持久化）；点「主音色」立即切回；
- 编辑引擎对话框：`配置副音色` 已勾选，副音色请求地址显示
  `https://dict.youdao.com/dictvoice?audio={{speakText}}&type=2`；
- 引擎列表 `@js:` 脚本仍默认折叠（未因双音色改动而摊开）。

### 3. 回归命令

- `pnpm --filter @yuedu/core typecheck` / `server` / `web` 通过
- `pnpm --filter @yuedu/core exec tsx --test "src/__tests__/tts-*.test.ts"` 通过
- `pnpm --filter @yuedu/server exec tsx --test "src/__tests__/tts-*.test.ts"` 通过
- `pnpm --filter @yuedu/web exec tsx --test "tests/tts-*.test.ts" tests/read-aloud-interrupt-835.test.ts` 通过
- `pnpm --filter @yuedu/web build` 通过
- core 全量测试通过；server 全量里 `login-window` 用例受外部登录页影响偶发失败（与本轮改动无关）

## 五、当前状态与后续

- **`#821` 双音色：已实现 · 默认关 · 观察中**（用户拍板：A1 单音色**连续 4 天不出错**后
  再默认启用；在此之前保持默认关，单/双音色开关可随时切回单音色）。
- 后续可选：按角色（旁白/对话）自动分流；「一句一停」的下一段预取（见 §二）。
- 改动面：
  - core：`packages/core/src/tts/types.ts`、`config.ts`、`__tests__/tts-dual-voice-821.test.ts`
  - server：`apps/server/src/tts-store.ts`、`tts-service.ts`、`tts-routes.ts`、
    `__tests__/tts-dual-voice-821.test.ts`
  - web：`apps/web/src/utils/tts.ts`、`components/TtsEnginePanel.vue`、
    `components/TtsEngineDialog.vue`、`stores/read-aloud.ts`、
    `tests/tts-dual-voice-821.test.ts`、`tests/read-aloud-interrupt-835.test.ts`
  - **未改** `ReaderOverlay.vue`
