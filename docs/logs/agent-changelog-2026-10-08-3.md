# 变更记录 · 2026-10-08（第 3 册 · 接手后第三批 `#349`~`#350`）

> 同日多批分册（纪律：单体超 8000 即新建 `-2`/`-3`）。第 1 册 = `agent-changelog-2026-10-08.md`；第 2 册 = `agent-changelog-2026-10-08-2.md`。

## 当日第五批（10-08 · 用户报障：24 凹凸正文更差 + 撤销 `#345`）

> 用户原话：「24凸凹系列都有完整的请求头规则（封面图片都能拿到，正文图片为什么拿不到？），
> **撤销因为24凹凸所做的更改**，现在正文结果更差了，**原本能匹配到的简介内容也没有了**。
> 阅读App端正常解析并正确显示正文图片」。

### `#349` 撤销 `#345` 的**装饰期**改写（`decorateRssHtml`）

- **归因（真浏览器 A/B，不猜）**：真实 `24ao.cc` 文章页（`200`/`31,691 B`）里图是
  `<img class="lazyimg" src="/grey.gif" data-original="/LoadImage.ashx/…">`，
  站点用 `jquery.lazyload` 按 **`src` 是否占位** 决定换不换真图。
  `decorateRssHtml` 对**每个** `img[src]` 无差别改写 ⇒ `src` 变成 `/api/proxy?u=…grey.gif`
  ⇒ lazyload 认不出占位 ⇒ **真图永不换上**（「正文更差」的直接机制）。
- **三条撤销理由**：① 装饰期破坏懒加载（上）；② 与壳里的 `buildResourceBridge` **判据重复**
  （`#247`/`#312` 铁律「同一判据写两处必然漂移」）；③ 装饰期是**静态猜测** —— `DOMParser`
  看不到运行期节点，而 24 系列的图**全部**由源脚本 `atob` 运行期生成。
- **改动**：`apps/web/src/utils/web-doc.ts`、`apps/web/src/components/ReaderOverlay.vue`
  **两处调用全部撤除**。资源改写**唯一归桥**。
- **`rss-html.ts` 转死代码**：生产构建 tree-shaking 已剔除
  （`grep -c decorateRssHtml apps/web/dist/assets/index-*.js` = **0**）。
  文件保留（归因记录 + `tests/rss-html.test.ts` 仍在跑），**头注已更正**为「无生产引用、不得再接回」。

### `#350` `buildResourceBridge` **无限回路**致页面卡死（撤销过程中新发现）

- **现象**：壳页加载后 CDP `Runtime.evaluate` **永不返回**（看门狗 40s 超时）；
  无桥的同壳文件 `readyState=complete` 正常 ⇒ 定位到桥。
- **归因**：`fixEl` 无条件 `setAttribute(a, prox(v))`；Chromium 对**同名同值**的 `setAttribute`
  **仍产生 attribute mutation record** ⇒ 再次触发 `fixEl` ⇒ **自激**。
- **修**：`if(p&&p!==v) el.setAttribute(a,p);`（值未变不写回）。
- **验证**：真跑源码（非复制实现）断言 **10 条 ALL PASS**，含「同值不写回（第一次写 1 次，第二次写 0 次）」。

### 桥能力增强（随 `#349` 一并，`buildResourceBridge(origin, sid, base)`）

- **相对地址解析**：新增 `abs()`，按 `document.baseURI`/`<base>` 解析；拒绝 `data:`/`blob:`/`javascript:`/`mailto:`/`tel:`/`#`/`about:`。
- **懒加载属性**：`img` 改 `src` + `data-original`/`data-src`/`data-lazy`/`data-echo`（**只改 `src` 会破坏 lazyload**）。
- **占位跳过**：`/grey.gif`、`about:blank` 不动。
- **兜底扫描**：`MutationObserver` + `setInterval(1200)` + `window.load` 各扫一轮。

### `#346` 顺带修：**单次抓取**

- 一次 `content` 调用原会 `fetchArticleContent` **两次**；`/api/diag` 的 `net.requests` 增量实测：
  修前 **2** → 修后 **1**。`engine.ts` 的 `content()` 改为复用唯一一次 `src`。

### 真数据验证（临时实例 3500，非 3000）

- **24 系列六源** `content`：`intro-section`（简介）**在** · `media=null` · 无错误。
  `htmlLen = 20991`（24凸凹吧/24凹凸/凹凸/AI24/myao，含 `#imgData` 126 段 base64）；
  `凹凸吧`(tuao.cc) = **2508**（其规则引用站点不存在的 `#rawContent`，**源自身规则错误**）；
  `24凹凸`(https://www.24ao.cc) = 41263（`singleUrl:true` 旧式单页源，非图集源）。
- **真页 126 图 A/B**（原生渲染引擎产出 html）：

  | 臂 | img | 已改写为代理 | 相对残留 | 页面 |
  |-|-|-|-|-|
  | `raw`（无壳无桥） | 126 | 0 | 126 | 正常 |
  | `nobridge`（壳、无 origin） | 126 | 0 | 126 | `complete` |
  | **`shell`（壳+桥，现行）** | **126** | **126** | **0** | `interactive` ✅ |
  | `old`（`decorate`+壳+桥） | 126 | 126 | 0 | 正常 |

- **测试/类型**：`engine-rss` **82/82 pass · 0 fail**；`engine-rss` `tsc --noEmit` **0 错**；`web` `vue-tsc --noEmit` **0 错**。

### 交付动作

- **服务端**：`sh apps/desktop/build-server.sh` → `server-bundle.mjs` 17.4MB（补丁 3/3）。
- **前端**：`pnpm --filter @yuedu/web build` → dist 重建（含 `p!==v` 守卫、`data-original`）。
- **需重启 `3000`**（服务端 + 前端均改）。

### 文档动作

- backlog：`#348` 改写为已归因；**新登记 `#349`/`#350`**；「下一可用号」→ **`#351`**；§0 顶部「需重启」行补 `#349`/`#350`。
- `notes-rss-content-images.md` **重写**：加 `#349`/`#350` 结论、真页 126 图 A/B 表、单次抓取数字、tuao 异类表。
- daily memory `2026-10-08.md` 追加本轮。

---

## 当日第六批（10-08 · 用户报障：导入预览功能修正 → `#351`）

> 用户原话：「导入预览应有**新增，更新，重复**的判断，预览源列表前应有**复选框**（提供**全选**复选框，
> **默认勾选更新、新增源**），支持**自选导入**；修正导入源时的**跳过、覆盖**功能 -> 功能可被导入 + 自选覆盖，
> **可移除**；点击导入即执行导入（**显示已选条数**）：新增的新增，更新的更新，已有重复的覆盖」。

### `#351` 服务端三分类（`@yuedu/facade`）

- **新增** `sameSourceRaw(a, b)`（`importer.ts`）：递归按**键名升序**重建后串化再比对。
  为什么不能用 `JSON.stringify(a) === JSON.stringify(b)` —— 后者**保留对象自身键序**，
  同一条源经粘贴/文件/URL/上游导出器拿到时键序可能不同 ⇒ 会把**内容相同**的判成「更新」，
  预览里满屏假「更新」。数组顺序**保持原样**（规则数组顺序有语义）。
  **边界（实测，不是推测）**：值为 `undefined` 的键**仍然占位** ⇒ 与「缺失该键」**不同**
  （`JSON.stringify({a:undefined})==='{}'` 但 `Object.keys` 里有 `'a'`）；
  `null` 与缺失**不同**；继承属性不算。
- `hub.previewImport` 三分类：库里没有 ⇒ `valid`；同 id 且 `sameSourceRaw` ⇒ `duplicates`；
  同 id 但内容变 ⇒ `updatable`（**新增返回字段**）。
- `hub.importRows(rows, { onlyIndexes })`：**行下标**白名单。不在名单里的行**完全不碰**
  （既不 insert 也不 overwrite）⇒ 用户要的「**可移除**」；且**不计入 `skipped`** ——
  那是「用户选的重复」的口径，未勾选是「用户没选」，混在一起「已跳过 N 条」会莫名变大。
  传了 `onlyIndexes` 时，命中的已存在 id ⇒ **覆盖**（勾了就是要新版本生效）。
- `apps/server` `/api/sources/import` body 新增 `selectedRows?: number[]`（不传 = 全量旧行为）。

### ★ 开发中查出并修掉的**两个真缺陷**（都不是用户报的，是自测撞出来的）

**缺陷 1 — 勾选键用 `id` ⇒ 同一份文本里两条同 id 的源会「联动」**

- 场景：合集文件里**同一个站出现两次**很常见，`deriveId` 只认 `bookSourceUrl` ⇒ **两条 raw 同 id**。
  实测预览返回 `updatable = [weibo, weibo]`（两个条目、**一个 id**）。
- 后果：勾选状态若按 `id` 存，取消其中一行**另一行也一起被取消** ⇒ 根本没有「逐行自选」。
- 修：服务端 `ImportPreviewItem` 新增 **`index`**（该条在 `rows` 里的**原始下标**，
  `previewImport` 下发）；提交改传 **`selectedRows`（下标数组）**；
  `importRows` 收 `onlyIndexes`（`for (idx...)` 而非 `for..of`，才能拿到下标）。
  安全性来自两端同源：`previewImport` 与 `importRows` 都吃**同一份文本**、各自调 `parseImportText`
  ⇒ **同序**，下标天然对齐。

**缺陷 2 — 勾选状态存「反集」⇒ 「重复」行点了不改模型 + **全选完全无效****

- 初版实现：`unchecked = ref(new Set())`（反向存储，靠「预览一变就清空 ⇒ 默认全勾」），
  `checkedIds = new Set(defaultChecked.filter(i => !unchecked.has(i)))`。
  默认集是「新增 + 更新」（`verdict !== 'dup'`），**反集只能从默认集里减、永远加不回来**。
- 实测（真浏览器探针，`重复/更新/新增` 三分类同时出现）：
  - 点「重复」行的复选框 ⇒ 状态 `[true,true,false] → [false,true,false]`：**点一下反而把「新增」行关掉了**，
    而复选框本身被浏览器原生翻转 ⇒ **界面与模型不一致**；
  - 点表头「全选」⇒ 状态完全不变（清空反集只能恢复默认集，**选不中重复行**）；
  - 计数冻结在 2/3，底部按钮也不动。
- 修：改**显式已勾选集** `checked = ref(new Set())` + `seedChecked()`（拿到预览时灌 `defaultChecked`）。
  勾/取消都是普通增删，语义直接。修后 7 步转换全对（见下表）。

### 交付动作

- **服务端**：`sh apps/desktop/build-server.sh` → 17.4MB（补丁 3/3）；产物含 `onlyIndexes`×5 / `selectedRows`×2。
- **前端**：`pnpm --filter @yuedu/web build` → dist 重建（含 `selectedRows`、`verdict`；
  `selectedIds` **计数 0** = 旧契约已彻底移除）。
- **需重启 `3000`**（服务端 + 前端均改）。

### 验证

- **facade 测试 74/74 pass**（新增 5 条 `#351`：`sameSourceRaw` 边界 · 三分类 · `onlyIndexes` 可移除 ·
  **同 id 逐行** · 三分类 `index` 齐全不重叠）；`@yuedu/facade`/`@yuedu/server` tsc **0**、`@yuedu/web` vue-tsc **0**。
- **服务端端到端**（临时实例 3500，真源文本）：`selectedRows=[1,2]` ⇒ `inserted=1 updated=1`
  且落盘 `comment` 变为第二版、重复行（index 0）**未动**；`selectedRows=[不存在]` ⇒ 全 0（「不碰」验证）。
- **真浏览器探针**（同源宿主页 + iframe `/#/source-mgr`，真 DOM 点击）：

  | 步骤 | 结果 |
  |-|-|
  | 初始（`新增/更新/重复`） | 新增:1 更新:1 **重复:0** → 计数 **2/3**，表头三态 `false` |
  | 点「重复」行 | 重复:1 → **3/3**（修前冻结在 2/3） |
  | 再点「重复」行 | 重复:0 → **2/3** |
  | 点「更新」行 | 更新:0 → **1/3** |
  | 全选 | 三行全勾 → **3/3**（修前**完全无效**） |
  | 全不选 | 全 0 → **0/3** |
  | 再全选 | 全勾 → **3/3** |

- ★ 探针踩坑留痕：`.tbl tbody` 在源管理页**也是**该页主表格的选择器 ⇒ 全局查询一次捡进 **677 行**
  复选框（必须限定 `.dlg` 内）；「重复」基准源必须取**临时实例当前内容**，
  拿工程 `data/` 里被前一次冒烟改过的副本当「原样」会**判不出重复**（实测 `VERDICTS` 出成 `[新增,更新,更新]`）。

## 当日第七批（10-08 · 用户三问：m3u8 嗅探 / 工具条配色 / RSS 源实测 → `#352`/`#353`/`#354`）

- **`#352` m3u8 嗅探化（RSS 媒体门控整类重做）**。旧 `mediaFromRaw` 命中媒体 URL
  就只回 media、**丢 html** ⇒ 源规则展示结果被改掉；AGE动漫 ruleContent 产出
  `<iframe src="https://jx…:8443/m3u8/?url=…">` 托管播放页，jx **页面** URL（路径含 `/m3u8/`）
  被当直链 ⇒ `manifestParsingError`；麻豆 `<video src="…m3u8">` 直链页面里放不出来。
- 修（用户拍板语义）：门控唯一判据 `bodySelfPlaying(raw) = bodyUsesHls(raw) || <iframe>`
  （真调 Hls API / `<script src=…hls…>`）下沉 `core/src/content/media-shape.ts`；
  引擎 `content()` 走 **html+media 并存**（html = 源规则展示结果原样 + injectSourceStyle）；
  前端删「自动转交 watch + r.reset()」，html 分支浮 `.rd-sniff` 嗅探条 ⇒ `openSniffPlayer()`
  ⇒ `player.openDirect`（`PlayerMode` 新增 `'direct'`：不解析不 playAt、items 恒空 ⇒
  选集/上下集/刷新禁用、recordWatch 只在 play 模式 ⇒ direct 不记历史）；播放浮窗盖在
  阅读浮层之上（新开不替换），关闭回正文。书源纯媒体场景（无 html）改嗅探按钮块。
- ★ 工程教训：三谓词从 core index 导入 ⇒ node:fs/undici 拉进浏览器 bundle ⇒
  rollup `copyFileSync is not exported`（实测）⇒ 零依赖叶子模块 + `exports['./media-shape']`
  窄子路径，前端一律 `@yuedu/core/media-shape`。
- **`#353` 工具条配色**：`.rd-navbar` 半透明灰 ⇒ 实底 `#26282c` + 亮字；`.rd-sniff` 同套
  chrome 口径。
- **问题 3 triage**：厂长资源 `.bt_img` SELECTOR_MISS = **站侧 WAF**（HTTP **468** + 雷池
  SafeLine 挑战页 `/.safeline/static/favicon.png` 硬证据）；qyyuapi 五源（Movieffm/剧迷/
  西瓜卡通/袋鼠影视/爱动漫网）= **引擎能力缺口**：jsLib 是映射表 JSON ⇒ `Get('url')` 未定义、
  common.js 173KB 依赖 `java.ajaxTestAll` + `const {java,…}=this` 解构 + sortUrl.js 21KB 混淆
  ⇒ 分类退化为 sourceUrl 字面量 ⇒ RULE_PARSE@request 模板原文 ⇒ 登记 **`#354`**（取证方法：
  真机下载 jsLib 逐个分析，沙箱 syncfetch EBUSY）；24凸凹吧 = 用户已定源侧先不管。
- **验证**：core media-extract **13/13**（bodySelfPlaying 三形态对偶：影视聚合 hls.js ⇒ true、
  AGE iframe ⇒ true、麻豆裸 video ⇒ false）· engine-rss **22/22** · web 桥 **10/10**
  （attributeFilter 旧断言 5 项与唯一实现 7 项脱节 ⇒ 修正测试）· core/web/engine-rss tsc **0**
  · server-bundle 17.4MB（`bodySelfPlaying`×3）· web dist 重打（`openDirect`/`rd-sniff` 在）。
- **API 真数据**（3501 fixture + 源规则与麻豆逐字同形）：content 返回 html 132 字含
  `<video>` + `media={url: mux.dev m3u8, format: m3u8}` **并存**。
- **UI 探针 22/22**（真 CDP 鼠标，同源 host 页 + iframe）：发现页驱动 → B 嗅探条自动浮现 +
  正文 iframe 原样 + 无 `.pl-mask` → C 点「唤起播放器」⇒ `.pl-mask` 开 + `.mp-shell` 渲染 +
  `.se-mask` 仍在 + direct 无选集按钮组 → D 关闭 ⇒ 回正文 → E dist CSS 断言 `#26282c`。
- ★ 探针踩坑留痕：① chrome-headless-shell 151 需 `--no-sandbox`（否则 targetCrashed + ws 1006）；
  ② `/json/new?url=` 的 url 参数不生效 ⇒ 连接后必须显式 `Page.navigate`；
  ③ Bash `&` 起的进程随命令结束被杀 ⇒ 长驻 fixture 服务器必须 run_in_background；
  ④ 元素中心超视口（y=1533）⇒ CDP 点击落空 ⇒ 放大 `--window-size`；
  ⑤ `.rd-navbar{` 正则撞属性选择器 `[data-v-…]` ⇒ indexOf 扫描。
