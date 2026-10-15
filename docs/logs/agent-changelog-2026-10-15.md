# agent-changelog-2026-10-15（第六十七批）

> 接 `agent-changelog-2026-10-14-4.md`（第六十四~六十六批 · `#457`~`#459`）。★ 口径：只追加，不改历史。
> 本卷起于用户 2026-10-15 的**复测回报**：`#459` 的 V1~V5 全部通过（结案），V6（苹果MCS 卡离线）仍复现。

## 第六十六批复测（`#459`）· V1~V5 **全部通过，结案**

用户原话：「V1：正确，结案；V2，正确，结案；V3，正确，结案；V4，正确，结案；V5：正确，结案」。
⇒ 浮层交互（三浮层去「点遮罩关闭」+ Esc 层级栈）与 RSS 图集放图高上限**用户实测确认**。
`V7/V8`（PC 端：登录窗不被顶掉 / server.log 里是否还有 25s 渲染等待）**尚未进行**。

**V6 仍复现（用户原话）**：「苹果MCS·影视小说聚合仍会卡离线：该源切换分类时，当前分类下卡片未加载完成，
点击某一个卡片，详情不出，切另一个分类，分类下卡片不出，显示离线，长时间不恢复，只能关闭服务重启；
**cmd 窗口无任何信息**。」

## 第六十七批（`#460`）· 工坊新建源 JSON 保真 · 卡死取证看门狗（V6 定性设施）

**(A) 规则工坊：新建 RSS 源的 JSON 与正式源不同（项 / 值 / 序）—— 真因是「模板只有 3 个字符串键」**

用户原话：「我自己在规则工坊新建 RSS 源，生成的 JSON 和导入的『源仓库(官方纯净)』的 JSON 数据不一样；
我设置了源类型：0，但生成的 JSON 没有这项数据，并且 true,false 变成了字符串；而源仓库直接是值。
比对 legado 书源/订阅源，看新建源生成的 JSON 与正式源 JSON 差别：数据项、数据值、数据顺序等。」

· 真因（读代码即得）：`stores/sources.ts` 的 RSS 草稿模板只有 `{ sourceName, sourceUrl, ruleArticles: '' }`
  ⇒ 表单里填 `true` / `0` 时，`WorkshopEditor.vue` 的 `field()` setter 看到「**字段原本不存在**」，
  只能按字符串写回（`#330` 的注释正是这么写的）。**`type` 从头到尾没有键**，所以「没这项数据」。
· 后果是**功能级**的（不是观感）：`engine-rss/src/model/rss-source.ts` 编译按严格类型读 ——
  `singleUrl: raw.singleUrl === true`（`"true"` ⇒ **false**，网页型源能力位失效）、
  `articleStyle: typeof raw.articleStyle === 'number' ? … : 0`（`"2"` ⇒ **静默回落 0**），`type` 同理。
· 修（两处接线，各锁一半）：
  ① `stores/sources.ts` 的 RSS 草稿按 **上游 `RssSource` 主构造器顺序**给足「有默认值的字段」且**类型正确**
     （`enabled/enabledCookieJar/enableJs/loadWithBaseUrl = true`，`singleUrl/showWebLog/cacheFirst/preload = false`，
     `articleStyle/type/customOrder/lastUpdateTime = 0`，`ruleArticles: ''`）⇒ 数据项 / 值 / 序三项一次对齐；
  ② `WorkshopEditor.vue` 加 `TYPED_FIELDS` 表（契约里确实是 Boolean/Int 的字段，**与键是否存在无关**地归一）
     —— 用户后来在 JSON 视图里删键重填也不会再被污染。
     ⚠️ `concurrentRate` 上游是 **String**（`"1000/5"`），**刻意不入表**（锁在测试里）。
· 锁：`apps/web/tests/rss-draft-json.test.ts`（3 条：默认值字段齐且类型正确 / 键序 = 契约序 / setter 查表）。

**(B) V6「卡离线 + cmd 无任何信息」：**我做不出复现**，故先交付「定性设施」而不是继续猜**

· 复现尝试（temp 实例 3011 + 数据副本，**没碰用户的 3000**）：按用户时序脚本化打 `/api/run`
  （分类 A 未完成 ⇒ 点卡片 detail ⇒ 切分类 B，均按 UI 那样客户端 abort），**并发响应性探针**每 300~400ms
  打一次 `/api/sources`：
  · 不带 filters 的 4 连发（会真跑 `sortUrl` 的 `java.ajax`）：**195 次探针 0 失败**，最大 1417ms；
  · 带 filters 的用户时序：**113 次探针 0 失败**，最大 1316ms。
  ⇒ **一次都没卡死**。同期站点本身很慢（category 3/4 次 502 `请求超时（>12000ms）`，D 那次 200/9.6s），
    但**服务端始终在答**。所以「离线」不是我这套时序能逼出来的。
· 判据设计（这段是重点）：这类症状有两种成因，前端看**一模一样**，只有一条能分开 —— **主线程心跳还在不在**：
  · **同步阻塞**（`Atomics.wait`（`java.ajax` 同步取回）/ `execFileSync(curl)` / `spawnSync`）⇒ 连
    `/api/sources` 都不答，且**日志一行都不会多**（输出也得等循环空下来 —— 正好对上「cmd 无任何信息」）；
  · **异步饿死**（都在等在飞：护栏槽位、慢站、熔断冷却）⇒ 服务还在答，只是慢。
  而主线程自己的定时器在阻塞期间根本不会跑 ⇒ **心跳只能由另一个线程来量**。
· 交付：`apps/server/src/stall-watch.ts` ——
  · 主线程每 250ms 把 `Date.now()` 写进共享内存心跳位，并把「在飞动作快照」（`trackStart`
    登记 `src:<id> <action>`）写进同一块 SAB；阻塞后就不再更新 ⇒ 快照正好是**卡死前那一刻的现场**；
  · 看门狗 `worker_threads` 每 250ms 读心跳：连续 `staleMs`（缺省 5s）没动 ⇒ `console.error`
    **直接打在 cmd 窗口**（用户不必翻文件）+ 追写 `DATA_DIR/stall-report.log`（带 `inflight=…`）；
    恢复时再报一行总时长；
  · 主线程另有「慢动作」检测（缺省 8s）：**它能打出来就说明循环还活着**（= 异步慢，不是卡死）。
  · 关闭：`YUEDU_STALL_WATCH=0`。开销：每 250ms 一次 `Atomics.store` + 一次小 JSON。
· 锁：`apps/server/src/__tests__/stall-watch.test.ts`（2 条，**真起线程、真把主线程按住**）：
  主线程 `Atomics.wait` 2.2s ⇒ 看门狗必须报 `stall` 且报告里带在飞动作，恢复后报 `recover`；
  **循环健康时报告文件连创建都不该创建**（这份取证不能是噪音）。

· 给用户的**零成本判据**（下次卡住时，别急着重启，先另开一个窗口打这一条）：
  ```
  curl.exe -s -m 5 http://127.0.0.1:3000/api/sources
  ```
  · **有 JSON 回** ⇒ 循环活着 = 异步慢（看 cmd 里有没有 `[stall] slow …`）；
  · **超时/无响应** ⇒ 同步阻塞（看 cmd 里有没有 `[stall] stall ms=… inflight=…`，那一行直接指出是哪个源的哪个动作）。
  两者都无 ⇒ 去看 `data/stall-report.log`（报告落盘，关窗也不丢）。

**(C) 顺手加固（未改行为）**
· `/api/run` 全程用 `trackStart` 登记在飞动作（`finally` 释放）⇒ 卡死现场能指到「哪个源的哪个动作」。

**验证**：web **525**（+3）· server **134**（+4：`browser-session` +2 / `stall-watch` +2；`login-window` 为
真 Chromium 环境抖动例，按惯例单跑记账）· `tsc` 零错误（web / server）· docs-size 超标 **0**；
web dist + `server-bundle.mjs` 已重打、3000 已重启（`mode=bat`）。
**未做（明说）**：① `#332` dispatcher 对「TCP 通 / TLS 卡的坏 IP」无救（要换 IP 重试属出站层设计变更，需先拍板）；
② 阅读浮层**内层面板**（阅读样式/缓存/字典）仍保留「点遮罩关闭」（本轮只按用户点名的三个整屏浮层改）；
③ V6 的**后端修法**等看门狗拿到的现场（同步阻塞则堵那一处；异步饿死则查护栏槽位/熔断等待）；
④ B1/B2 仍排队。

## 第六十八批（`#461`）· 新建 legado 书源草稿同款补齐 · `YueDu-portable.exe` 重打 · MCS 双线路嗅探取证

**(A) `#461` 新建 legado 书源：与 RSS 同一个缺陷、同一处方**

用户点名：「新建 legado 书源 JSON 是否核查？主构造器顺序，数据项 / 数据值 / 数据顺序？没有的话也进行。」
· 真因同 `#460`：legado 兜底模板原先只有 `bookSourceName / bookSourceUrl / bookSourceGroup / ruleSearch` 四个键
  ⇒ 表单填 `true`/`0` 被 setter 写成字符串，`bookSourceType`/`customOrder`/`weight` 连键都没有。
  后果同样是功能级的：`importSource` 读 `enabled` / `enabledExplore` 走 `typeof … === 'boolean'`，字符串**直接不生效**。
· 修：字段集与**顺序**照上游 `BookSource.kt:34-103` 主构造器（只取「非 null 默认值」的字段）——
  `bookSourceUrl → bookSourceName → bookSourceType → customOrder → enabled → enabledExplore →
  enabledCookieJar → lastUpdateTime → weight → eventListener → customButton → ruleSearch`；
  `TYPED_FIELDS` 补 `eventListener`/`customButton`；保留 `ruleSearch: {}`（detect 判据靠它）。
  ⚠️ **刻意不收 `respondTime: 180000`**：那是**运行期度量**（响应耗时），不是源作者字段。
· 锁：`rss-draft-json.test.ts` 加 legado 一条（项 / 值 / 序三件套 + 不得收 `respondTime`）。

**(B) `YueDu-portable.exe` 确实没重打（用户实测时间戳 19:06）—— 已重打**

· 用户的纠正成立：我此前「已重打」的口径只覆盖了 **web dist + server-bundle.mjs**，
  `apps/desktop/release/YueDu-portable.exe` 停在 2026-10-14 19:06（77MB）。
· 本轮按 `#461` 的代码改动重打：`apps/desktop` 的 `npm run dist`（= `prepare-dist.mjs` +
  `electron-builder --win portable`），走国内镜像（`ELECTRON_BUILDER_BINARIES_MIRROR` / `ELECTRON_MIRROR` = npmmirror）。
· 口径修正（写进本节，避免再犯）：**「重打产物」= dist + bundle + portable exe 三件**；
  只报前两件就等于没打给用户用的那一件。

**(C) MCS 双线路嗅探不对称（subyun 1 集 / subm3u8 15 集）—— 已取证，判据如下（**待用户选项**）**

用户原话：「苹果MCS·影视小说聚合：发现页，分类大陆剧，播放页嗅探，两条线路，一条线路 subyun：只嗅探 1 集，
另一个 subm3u8 线路，嗅探 15 集。」
· **取证**（真机，`?ac=detail&ids=161254` 蒸蒸日上）：
  `vod_play_from = "subyun$$$subm3u8"`（`$$$` = 线路分隔符），**两条线路各 12 集**：
  · `subyun` 线：`https://play.xluuss.com/play/bo2Oplka` —— **播放器页**（**无扩展名**）；
  · `subm3u8` 线：`https://play.xluuss.com/play/bo2Oplka/index.m3u8` —— **直链**。
· **引擎侧实测**（`POST /api/run action=content`）：`media.url` = m3u8 线第 1 集 +
  **11 个 `alternatives`**（共 12）⇒ **m3u8 线被整条列出**。
· **判据**（`core/src/content/media-extract.ts` 的 `collectMediaCandidates` ④）：
  裸 URL 扫描**要求命中 `MEDIA_EXT_RE`**（有扩展名 / `m3u8|hls|.mp4|/video/` 提示词）。
  于是 `subyun` 线的「播放器页 URL」**整条被丢**（`unwrapPlayerUrl` 也解不出内层——它只在
  URL **自带**内层直链时有效）⇒ 该线路静态候选 **0 条**，dock 里只剩 LIVE 桥看到的那**正在播放的 1 条**。
  ⇒ 「1 集 vs 15 集」**不是计数 bug，而是「播放器页 vs 直链」两种形态**在现有启发式下的必然结果。
· **行为取舍（三种做法，各有代价，需用户拍板）**：
  A. **保持现状 + 明确文案**：subyun 这类线路只列「正在播放的那一条」（要换集请在页面自己的线路/选集里点）——
     零成本、零误伤；代价是 dock 在该线路下不像 m3u8 线路那样能直接选集。
  B. **把整条线路的播放器页也列进 dock**：点开时才解开（`resolveMediaPage`）。代价 = N 次页面解析、
     且「播放器页」混进媒体列表容易误导（点一下要等解析、失败率也高）。
  C. 维持 `MEDIA_EXT_RE` 判据不变，但**在 dock 里显式标注**「此线路为播放器页，共 N 集，仅列当前播放」，
     并把页面内的选集交给源页面自身（对齐 `#430`「嗅探与页内展示并行」的口径）。
· 本轮**不动代码**（改的是嗅探管线的判据，属行为变更，按用户口径「先解释再改」）⇒ 记 **`#462`** 等选项。

**验证**：web **526**（+1）· `tsc` 零错误 · docs-size 超标 **0**；`YueDu-portable.exe` 已重打（见 (B)）。
**未做（明说）**：`#462`（MCS 双线路嗅探的三种做法待拍板）；V6 后端修法仍等看门狗现场；V7/V8 仍待用户复测；B1/B2 排队。

> ★ 第六十九批（#462：portable 包漏带文件致 exe 启动崩溃 · 看门狗抓到 47s 同步阻塞现场 · dock 写明）已移入 [logs-15-2](agent-changelog-2026-10-15-2.md)。

