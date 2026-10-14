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
