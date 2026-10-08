# 变更记录 · 2026-10-08（第 4 册 · 第八批 `#355`~`#363`）

> 同日多批分册（单体超 8000 即新建）。第 3 册收 `#349`~`#354`，本册收 `#355`~`#363`。
> ★ 本批全部结论**先跑后写**：core 全量 **573/573**、新增回归 **3/3**、真语料 A/B **29/29**、ServerSMOKE 四项全通。

## 当日第八批（10-08 深夜 · 用户八项报障的续批）

> 用户原话（本批入口）：「24凸凹吧……我删除源重新导入，源正文已正常显示；AGE正文未正确加载，
> **播放区域变成了内嵌网页，没有正确处理**；1，Movieffm/西瓜卡通/袋鼠影视/爱动漫网/剧迷：
> **登录页按钮点击：提示：登录脚本执行失败**；2，XH发布页/阅读·全版本汇总/源仓库(官方纯净)：
> 这类源点击后直接打开阅读界面，但**源列表没有切换定位到该源**……就无法点击该源的登录按钮。」

### `#355` 嗅探条：底部固定 + 半透明 + 10s 自动收缩（前端）

- `ReaderOverlay.vue`：把原内联块改成 `.se-panel` 内的**绝对定位 dock**（`right/bottom 14px`，
  `rgba(38,40,44,.72)` + `backdrop-filter`）。`SNIFF_COLLAPSE_MS = 10_000` 到点自动收成「嗅」徽标，
  点徽标复原并重新计时；`›` 手动收起。`watch(sniffUrl)` 换章节即复位，`onBeforeUnmount` 清定时器。
- 排除 `file`/`audio`（它们在正文里有自己的语义入口，不抢位）；视频直链仍走 `openSniffPlayer()`。

### `#356` RSS 卡片**直达阅读**（不再绕详情）

- `DiscoverView.vue` 的 `openDetail` / `readFirst` 把 `isRss` 分支提到 `kind==='video'` **之前**
  （旧顺序让 RSS 文章先撞视频分支 ⇒ 先出详情再转阅读）。
- `stores/reader.ts` 的 `readFirstDirect`：取不到章节时**用 `it.payload` 合成一章**
  （旧代码回落详情页 ⇒ RSS「一篇文章 = 一章」的语义被破坏）。

### `#357` 导入成功自动关闭

- `ImportSourcesDialog.vue`：成功（`failed === 0`）后 `emit('close')`；有失败行**不关**（要留着看错误）。
  写在组件内 ⇒ 两个宿主共用一份行为。

### `#358` → `#363` AGE 动漫「播放区域变成内嵌网页」（**真因不在服务端**）

- **服务端是通的**：临时实例 3412 冒烟，AGE 分类 10 条取 5 条 `content` ⇒ **5/5 正文含 `ageplayer` iframe**。
- **真因（带对照的 A/B）**：`ruleContent` 生成的 iframe 指向解析站
  `https://jx.ejtsyc.com:8443/m3u8/?url=<密文>`，而壳层把它改写成 `/api/proxy?u=…`：

  | 取法 | 响应 | 结果 |
  |-|-|-|
  | 直连（任意 UA / 带不带父页 Referer 都一样） | 6,382 B，`title=云播放器`，**含 m3u8** | ✅ |
  | `/api/proxy` **不带 `r`** | 45,725 B，`title=88影视网…`，**无 m3u8 / 无 video** | ❌ |
  | `/api/proxy` **带 `r=正文页`** | 6,382 B 云播放器 | ✅ |

  即：解析站**按 Referer 分流**，不带 `r` 时服务端 `refererChain` 落到一个它不接受的 Referer ⇒ 回首页
  ⇒ 用户看到的就是「一张内嵌网页」。（顺带排除了两个错误假设：`%2B`/`+` 转义、UA 差异 —— 都做了对照。）
- **修**：`utils/html-shell.ts` 的属性改写 `prox(u, ref)` 支持 `ref`，**只对 `iframe`/`embed`** 传
  `BASE || document.baseURI`（浏览器里 iframe 导航的 Referer 就是父文档）。
  img/video/audio **不动** —— 它们现在跑得好好的，不为修一处去动 Referer 阶梯。

### `#359` qyyuapi 系「源变量」入口（UI 补齐）

- 服务端 `/api/sources/:id/variable`（GET/POST）**早就存在**，缺的是 UI ⇒
  新增 `SourceVariableDialog.vue` + 源管理页「⚙ 源变量…」入口 + `api.ts` 两个 IO。
- 发现页对 `Unexpected end of JSON input` / `JSON.parse` 类报错加 `data-err-hint`，
  直接告诉用户去「源管理 → ⋯更多 → ⚙ 源变量…」。
- ★ 顺带证伪一个猜测：qyyuapi 的 `loginUrl.js` **自带兜底**（`catch { $$$ = original; put($$$) }`），
  所以「源变量为空」**不会**让登录按钮失败（A/B 里空变量也 28/29 通过）。

### `#360` 苹果MCS「暂无播放源」（**整类**，不是这一颗源）

- **根因**：`selector/analyze.ts` 的 `bridgeDom` 把字符串一律包成 `new String(...)` ⇒
  源脚本 `typeof result === 'object'` **恒成立**。MCS 的脚本是
  `if (typeof result === 'object') d = result; else d = JSON.parse(result).list[0]` ⇒
  永远走第一支 ⇒ `d` = API 信封 ⇒ `vod_play_url` 取不到 ⇒ 「暂无播放源」。
  上游 Rhino 传的是**真字符串**（`AnalyzeRule.kt:903`）⇒ App 正常。
- **修**：`bridgeDom` 对 **JSON 文本保持原始类型**（`isJsonText` 判据），HTML 仍走 jsoup 语义。
- 冒烟：MCS 3 条正文 **3/3 不再「暂无播放源」**且有播放线索。

### `#361` `java.connect` 的 StrResponse 面 + `java.md5Encode16`（**整类**）

- **起因**：登录页按钮报「登录脚本执行失败」。真语料 A/B（跳过 jsLib 下载，直接注入真 jsLib，
  求值器仍是线上那份 `createJsEvaluator`）跑 `loginUi` **全部 29 个按钮**：**28 通过、1 失败** ——
  失败的正是用户点的第一个「💡源 站 更 新💡」：`java.connect(...).raw is not a function`。
- **类① `java.connect` 把 StrResponse 又包了一层**：`syncHttpSpec` 的返回值**已经是**完整
  StrResponse（字符串本体 + `body/code/statusCode/url/raw`），`connect` 却 `new String(body)` 再包一层、
  只手工补 `body/code/headers` ⇒ `raw()` 丢失。修 = **不写第二份**：直接透传。
- **类② `java.md5Encode16` 缺失**（上游 `JsEncodeUtils.kt:26-29`）：不抛（java Proxy 兜底返回空串）
  但**静默错值** —— 语料 **45 处**用它当缓存键（qyyuapi 系 header 规则）⇒ 键全塌成同一个 ⇒
  跨源串味 + 自己的头读不回来。语义 = `md5Encode(str).substring(8, 24)`（**不是** 16 位 hex）。
- **两处 java 桩**（L1 `selector/js.ts` / worker `sandbox/worker-pool.ts`）**都改**
  （铁律：单边改 ⇒ 与 worker 分岔），并新增回归锁
  `java-connect-strresponse-2026-10-09.test.ts`（**3/3**，worker 用例带「必须真的进池」断言防空转）。

### `#362` 网页型订阅源点了不切源 ⇒ 登录按钮出不来

- `DiscoverView.vue` 的 `pickSource`：网页型（`isWebViewOnly`）分支 `openWeb` 后**直接 return**
  ⇒ `disc.bucket(kind).sourceId` **从未被写入** ⇒ ① 左侧源列表不高亮；② 更硬：工具栏登录按钮是
  `v-if="b.sourceId && loginPlan.kind !== 'none'"` ⇒ **连入口都没有**。
- **修**：先切 `sourceId`，再决定要不要开网页；网页型不拉分类（`onSourceChange` 只会撞 UNSUPPORTED），
  但显式 `refreshLoginPlan()` 一次。

---

## 本批验证（**先跑后写**，无一句推测数字）

| 项 | 结果 |
|-|-|
| `pnpm --filter @yuedu/core typecheck` | 0 错 |
| **core 全量** `tsx --test src/**/*.test.ts` | **573 tests / 573 pass / 0 fail** |
| 新增回归 `java-connect-strresponse`（含 worker 路径） | **3/3** |
| 真语料 A/B（剧迷 `loginUi` 29 个按钮） | 修前 28/29 → **修后 29/29** |
| `pnpm --filter @yuedu/web typecheck` | 0 错（跑了 2 次） |
| web dist / server bundle | 均已重打；产物含 `md5Encode16`、`isJsonText`、`rd-sniff-dock`、`源变量`、`embed") ref=` |
| ServerSMOKE（临时实例 3412，数据目录副本） | MCS **3/3** 出播放源 · AGE **5/5** 含 ageplayer · 24凸凹吧 32 条/正文 20,992 字含 img · qyyuapi 5 源 home 全 200 |

> ⚠️ **本机环境限制**（已留痕、非缺陷）：`syncfetch` 起不了 curl 子进程（`EBUSY`）
> ⇒ **jsLib 远程下载在本机必失败**（日志有 warnOnce）。所以 qyyuapi 系在本机只能跑
> 「跳过下载、直接注入真 jsLib」的离线 A/B，**端到端需用户环境确认**。

---

## 待办（本批未结）

- `#358` 的**最终形态**要用户在真机确认：解析站返回「云播放器」后，页内脚本拿 m3u8 那一步
  仍走 `buildNetBridge` 的 fetch 改写（该路径**不带 `r`**）。若真机仍显示网页，下一步就是给它也带 Referer。
- 用户问的「修复对同类源是否都适用」：本批 **7 条是类级修**（`#356`/`#357`/`#358`+`#363`/`#360`/`#361`/`#362`），
  `#359` 是「补 UI 入口 + 提示」，**不是给某一颗源打补丁**。
