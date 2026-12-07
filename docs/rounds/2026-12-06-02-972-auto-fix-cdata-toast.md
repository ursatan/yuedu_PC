# 2026-12-06-02 · `#972` 自动布局失效根因 + CDATA 残留 + 播放页挤压 + 失败 toast 四修

> 用户实测反馈一批问题，本文件记录**已修的四类**与**仍未定位的两类**（RSS 交互/脚本作用域）。

## 1. 「自动」不生效：查的是原始地址、记的是代理地址（已修）

`CoverImage` 记录比例用的是 `imgSrc()` 之后的地址（`/api/proxy?u=…`），
而 `DiscoverView.looksLandscape()` 查的是 `it.cover`（源站原始 URL）⇒ **永远查不到** ⇒ 恒判竖版。
这正是「国产黑料（优）明明横图，自动还是竖屏」的根因。

修法：加载成功时**两个键都记**（原始 + 代理），并保留 `reactive(Map)` 让判定随图片到齐更新。

同时补齐两处「仍是竖屏」的封面（用户点名）：
- **详情页** `.vd-poster`：横版（比例 ≥1.15）时按真实比例放宽（高不起过 255、宽上限 320），不再裁成竖海报；
- **播放页头部** `.pl-cover`：横版时**高度仍 42px**、宽度按比例（上限 84px）。

## 2. 播放页长标题挤压按钮（已修）

- `.pl-titlewrap` 加 `flex: 1 1 auto; overflow: hidden`（原来只有 `min-width:0`，旁边的 `flex:1` 空 span 在抢空间）；
- `.pl-head .btn { flex: none; white-space: nowrap }` ⇒ 按钮不再被标题挤到换行；
- `.pl-title` 补 `:data-tip` ⇒ 截断后悬浮看全名（走全局 HoverTip，与目录/选集同一套）。

## 3. `大地资源`：`<![CDATA[…]]>` 残留（已修，实测复现→修复）

站点把接口从 JSON 换成了 **XML（rss 5.1）**，值长这样：

```xml
<name><![CDATA[义姐不良]]></name><note><![CDATA[HD]]></note><year>0</year><director></director>
```

- `xml.ts` 新增 `stripCdata()`，`tagText()` 与 `<dd>` 播放串都过一遍（原来只 trim + decodeEntities）；
- `normalize.ts` 新增 `stripCdataDeep()`，对 detail 与 list 的所有字符串字段兜底（防 JSON 路径也带标记）；
- 详情页 `metaLine()` 过滤空值与 `0` ⇒ 「年份：0 · 导演：<![CDATA[]]>」不再出现。

实测（真实响应 `dadiapi.com/feifei2/?ac=detail&ids=250796`）：

| 字段 | 修前 | 修后 |
|---|---|---|
| 名称 | `<![CDATA[水果派…]]>` | `水果派…` |
| 备注 | `<![CDATA[HD]]>` | `HD` |
| 播放串 | `"<![CDATA[在线播放$…]]>"` | `在线播放$https://…` |
| 整个 detail 含 `CDATA` | 是 | **否** |

## 4. 源脚本校验提示只在 cmd（已修）

`showRunToasts(j)` 原来只在 `r.ok` 之后调用；而「请于登录ui输入源作者名」「密钥格式错误」这类提示
是源脚本**抛错前**弹的 toast（请求 500）⇒ 被错误分支吞掉。
改为**先弹 toast 再抛错**，前端能直接看到原话。

## 5. 仍未定位（下一轮）

| 现象 | 已知线索 | 下一步 |
|---|---|---|
| RSS 卡片**首次**点击经过详情页（目录仅 1 项）再进正文 | `readFirstDirect` 内部就是 `openDetail()` + 武装 `directRead`；详情慢时首帧仍可能铺详情页 | 需要看该源 detail 请求耗时（首次 10s 那个）；考虑「RSS 直接用 payload 合成单章、**不调 detail**」 |
| 「打开」按钮进入后正文标题 `(无标题)` | 合成章的 `title` 取 `it.title`，若为空则空 | 需要在浏览器里复现该源，确认 `it.title` 是否被其它分支清空 |
| 「˃̶͈ ꇴ ˂̶͈」`imd is not defined` | 源脚本把变量写在别的片段（登录脚本/全局）里，我们的作用域粒度更细 | 需要该源的规则原文（payload）复现，判断是 `__yueduScope` 共享面缺变量还是脚本自身 bug |

## 6. 门禁

| 项 | 结果 |
|---|---|
| `pnpm -r typecheck` | 0 |
| `engine-maccms` | 58/58（新增 CDATA 回归 1 条） |
| `apps/web` | 797/797 |
| 构建 | web ✓ 30.89s · bundle 17.8MB（`batch-child` 补丁 6 处）· `web-dist` 已同步 |
| 3000 | 新 `index-BM-YNIjl.js` |

---

## 7. 用户提供源名后复现并修复（12-06 11:47~12:20）

### 7.1 `˃̶͈ ꇴ ˂̶͈`：`imd is not defined` —— **根因在 jsLib 的 `let/const` 没进作用域**

- 规则原文从库里取到（`raw.jsLib` 23KB 内联脚本，顶层写着 `let img=…; let imd=…; let imo=…`），
  `ruleArticles` 用 `` `img`${imd}` `` 引用它。
- 真因：`packages/core/src/selector/js.ts` 的 `scanDecls()` **只收 `var`**（`varRe` 只匹配 `var`），
  而 `__yueduLibScope` 只挂被扫到的名字 ⇒ jsLib 顶层的 `let imd` 落在工厂函数内部、对外不可见。
  上游 Rhino 里顶层 `let` 是可见的（源作者普遍这么写），所以我们这边必然 `imd is not defined`。
- 修法：`varRe` 扩成 `(?:var|let|const)`；`collect` 里每个名字本就有 `typeof !== 'undefined'` 守卫，
  块内同名变量取不到会自动跳过，不会误挂到作用域对象上。

**实测**（重启 3000 后）：

```
源 ˃̶͈ ꇴ ˂̶͈ → category：items 6，无 error（修前 502 "imd is not defined"）
首页 / 主页 / 赞赏支持 …（标题、链接均正常）
```

### 7.2 源仓库(官方纯净) / 月見乃依：「打开」进入标题变成「(无标题)」 —— 判据不一致

两个源都是 `singleUrl: true` + `webViewOnly: true`（网页型订阅）：

- 卡片点击 → `openDetail` 的 RSS 分支**先判 webViewOnly** ⇒ `reader.openWeb()`（带标题）；
- 「打开」按钮 → `readFirst` 的 RSS 分支**没有这个判断** ⇒ `readFirstDirect()`（合成单章，标题取不到）；
- 于是同一个卡片两条入口，一个标题正常、一个「(无标题)」。

修法：`readFirst` 与 `openDetail` **同判据**（webViewOnly + http(s) 链接 ⇒ `openWeb`）。
「首次点击经过详情页」的观感同源：`readFirstDirect` 内部会先 `openDetail` 再跳章，详情慢时过渡期铺的就是详情页。

### 7.3 验证

| 项 | 结果 |
|---|---|
| `pnpm -r` 相关 typecheck | core / engine-rss / web 全绿 |
| core 用例 | 1406/1406 |
| engine-rss 用例 | 143/143 |
| 3000 重启后实测 | `˃̶͈ ꇴ ˂̶͈` category **6 条、0 错误**（修前 502） |

> 注：为让 3000 加载新 bundle，本轮**重启了 3000**（原命令 `node --max-old-space-size=4096 apps/desktop/server-bundle.mjs`，已原样拉起）。

---

## 8. 「书源密钥」页丢密钥 + 单链接源直开阅读页（12-06 13:25 追加）

### 8.1 密钥页为什么缺内容

`http://gedem.uaa.cn.mt/miyao.html` 的密钥**不是服务端渲染的**，而是页面内联脚本现算：

```js
function autoGenerateKey(){ let key=generateKey(); setCookie('token',key);
  document.getElementById('result').innerText=key;
  document.getElementById('copyButton').style.display='block'; }
autoGenerateKey();
```

而我们原来把 RSS 卡片一律当「文章」走引擎正文抽取（`readFirstDirect`）——**脚本被丢掉**
⇒ 只剩「密钥生成 / 重新生成密钥」两个静态元素，密钥与「复制密钥」按钮都不出现。

上游 `ReadRssActivity` 是**用 WebView 打开这一页**（脚本照跑），所以正确做法是走 `openWeb`。

### 8.2 改法：RSS 卡片有 link 就开「网页型阅读页」

`DiscoverView.openDetail` / `readFirst` 的 RSS 分支统一成：

```
payload.link 是 http(s)  →  reader.openWeb(sourceId, link, title)   // 补壳 + iframe 允许脚本
否则                      →  reader.readFirstDirect(...)            // 极少数无 link 的合成卡片
```

- 顺带满足用户第 2 条：**不再进 `openDetail`**（`readFirstDirect` 内部就是先 openDetail 再跳章，
  首次详情慢时会看到「详情页 + 目录 1 项」的过渡态）；
- `webViewOnly` 判断被这条更强的判据涵盖，不再单独分支。

### 8.3 补壳侧确认（新增 2 条回归锁）

`apps/web/tests/html-shell-keep-script-973.test.ts`：

| 断言 | 意义 |
|---|---|
| `buildHtmlDoc` 输出含页面自己的 `autoGenerateKey` 与「复制密钥」DOM | 补壳**不得**吞掉内联脚本 |
| 输出含 `Object.defineProperty(document,"cookie"` 垫片 | 沙箱里读 `document.cookie` 会 `SecurityError`，页面 `setCookie()` 必须不抛 |

### 8.4 门禁

- web typecheck 0；`apps/web` 用例 **799/799**（+2）；
- 前端重建 56.50s，`web-dist` 已同步；3000 现为 `index-BKaQKKzd.js`（静态资源热生效，无需重启服务）。

---

## 9. 密钥页仍空白 —— 真凶是 `window.caches`（14:05 追查，已修并实测）

用无头 Edge + **与阅读页完全相同的 sandbox** 复现（`srcdoc` + `allow-scripts` 无 `allow-same-origin`），
在裸页里装 `window.onerror` 抓到真错误：

```
Uncaught SecurityError: Failed to read the 'caches' property from 'Window':
Cache storage is disabled because the context is sandboxed and lacks the 'allow-same-origin' flag.
```

`miyao.html` 的第一句就是 `if ('caches' in window) { caches.keys()… }` ⇒ 抛错把**整个内联脚本**打断
⇒ 后面的 `autoGenerateKey()` 根本没执行 ⇒ 密钥块与「复制密钥」按钮都不出现（不是我们丢了脚本）。

**修法**（`html-shell.ts` 的存储垫片段）：沙箱里给 `window.caches` 一个 **no-op 替身**
（`keys→[]` / `delete→true` / `has→false` / `match→undefined` / `open→{}`），页面「清缓存」无实际副作用。
另外顺手把 cookie 垫片改成**不透明源无条件垫**：Chromium 在沙箱里读 `document.cookie` 返回空串
而不抛，只有**写**才抛 ⇒ 旧的「读抛错才垫」永远不触发。

**实测（同一 sandbox，修后）**：

```
{"probe":"3bejJGpf+HObg9ADDjmTVbQ9MhVgix4M8xIpcMhkbGN8…","btn":"block"}
```

密钥串正常生成、复制按钮 `display:block`。回归锁 3 条（脚本保留 / cookie 垫片 / caches 替身）。

---

## 10. XML feed 按 XML 解析（Jable CDATA + link 空）· singleUrl 字符串判据（腾漫）（14:30~15:15）

### 10.1 根因：XML feed 被 HTML 解析器处理

`AnalyzeRule` 的字符串入口一律 `parseHtml()`。HTML 规范里 **`<link>` 是空元素（void）**，
标签内的 URL 文本直接丢弃 ⇒ `link@text` 恒空；`<title><![CDATA[…]]></title>` 也被当普通文本。

现场（`https://jable02.net/rss/` 最近更新，12 条）：

| 字段 | 修前 | 修后 |
|---|---|---|
| 卡片名 | `<![CDATA[ FNS-281 超人見知り… ]]>` | `FNS-281 超人見知り…` |
| `payload.link` | 空 ⇒ 正文报「文章缺少 link」 | `https://jable02.net/videos/fns-281/` |

修法（`packages/core/src/selector/analyze.ts`）：字符串以 `<?xml` / `<rss` / `<feed` / `<rdf:RDF`
开头时走 `parseXml()`（`text/xml`），其余仍是 `parseHtml()`。回归锁
`__tests__/xml-feed-analyze-974.test.ts`（2 条）。

> 顺带把「最近更新能进、其他分类不行」的差异也解释掉了：那是 `<link>` 解析结果不稳定，
> 与分类无关；修后所有分类一致。

### 10.2 腾漫 `SELECTOR_MISS`：`singleUrl` 存的是字符串

库里 `raw.singleUrl === "true"`（Legado 导出把布尔写成串），而编译判据是 `=== true` ⇒ 恒假
⇒ 单 URL 源被当普通 RSS 解析 `https://ac.qq.com/` 首页 ⇒ 0 条 +「非标准 RSS 2.0」。

修法：`model/rss-source.ts` 新增 `isTruthyFlag()`（`true/'true'/1/'1'`），类型放宽为 `boolean|string|number`；
回归锁 `single-url-string-975.test.ts`。

**实测**（3409 临时实例，新 bundle）：

```
腾漫   cat（无名分类）→ items 1，title=腾漫，link=https://ac.qq.com/
Jable  最近更新      → items 12，标题无 CDATA、link 正常
```

### 10.3 密钥页：用户已确认「正常打开」

`window.caches` no-op 替身 + cookie 无条件垫生效（§9）。

### 10.4 未做（下一轮，需要页面样本）

- **Jable 嗅探只出 8 秒**：页面同时有「预览片段 mp4」与「正片 m3u8」，嗅探取到了前者；
  期望「多视频进选集」。现有基础设施已在：`media.alternatives` → `episodeLike` 分支
  （`ReaderOverlay.openSniffPlayer`）可把多条候选提升为选集；还差**候选排序/过滤**（`.m3u8` 优先、
  预览时长过滤）。需要该页 HTML（或允许我抓 `https://jable02.net/videos/fns-281/`）后定规则。

---

## 11. 嗅探强化 + CMS XML 增强（17:30~18:00，抓了真实页面）

### 11.1 Jable 页面实测：8 秒来自「相关视频的预览片段」

抓 `https://jable02.net/videos/fns-281/`（92KB）后直接看清两条：

| 类型 | 地址 | 说明 |
|---|---|---|
| **正片** | `var hlsUrl = '…/hls/UaJo…/63830.m3u8'` | 1 小时+，HLS |
| 侧栏预览 | `…/videos_screenshots/22000/22141/22141_preview.mp4` | **8 秒**，相关视频缩略预览 |

旧实现「先到先得」：④ 裸 URL 扫到第一个 `_preview.mp4` 就当主地址 ⇒ 用户看到 8 秒。
（`var hlsUrl = …` 也没进②号键名表 —— `MEDIA_KEY_RE` 里只有 `hls`，没有 `hlsUrl`。）

**修法**（`core/content/media-extract.ts`）：

1. `MEDIA_KEY_RE` 补 `hlsUrl|hls_url|video_url|m3u8Url`；
2. 新增 `isPreviewClip(u)`（`_preview.mp4` / `/preview/` 等命名）；
3. `collectMediaCandidates()` 收尾统一**稳定排序**：HLS `0` < 其它 `1` < 预览 `2`；
   MacCMS 多集（全是 m3u8）顺序**不变**（回归锁覆盖）。

真实页面验证（`tmp/jable-page.html`，候选 24 条）：

```
0 [主] https://jable02.net/pumpres/43,…/hls/UaJo…/63830.m3u8
2 [预览] …/videos_screenshots/9000/9623/…_preview.mp4
```

### 11.2 当前「进播放列表」的来源盘点（问答用）

| 来源 | 进入方式 | 说明 |
|---|---|---|
| `liveSniff.items`（页内观察桥） | `openDirect(items,index)` | 页内切过的每一集都在，**优先级最高** |
| `navSniffMedia`（NAV 页级嗅探） | `openDirect` | 嗅探条显示的直链 |
| `chapter.media.alternatives`（同源） | `episodeLike` ⇒ 选集 | MacCMS/RSS 单章多集：`第01集$url#…` |
| 目录 `chapters` | `openPlayerAt` | 书源/影视源「目录即选集」 |
| 当前章 `media.url` | 播放器 resolve | 单集/单链接 |

四类都在 `ReaderOverlay.openSniffPlayer` 里按优先级串联，本轮只在**候选排序**层面加约束，未改任何串联逻辑。

### 11.3 CMS XML 增强（`engine-maccms/src/xml.ts`）

| 项 | 旧 | 新 |
|---|---|---|
| video 块 | 只认裸 `<video>` | `<video id="…">` 带属性也认 |
| 分类表 | 只认 `<type id>` | `<ty id>` 也认（苹果CMS 各分支） |
| 扩展字段 | 无 | `vod_pubdate`(`<last>`) / `vod_score`(`<score>/<hits>`) / `vod_duration`(`<len>`) |
| 分类名 | 仅来自分类表 | 兜底用条目内 `<type>名称</type>` |

用例：`xml-variants-977.test.ts` 3 条；maccms 全量 **61/61**。

### 11.4 门禁 & 实测

- core / engine-maccms typecheck 0；
- 新用例：嗅探 3 条、XML 变体 3 条全绿；
- 3409 实例：Jable `content` 返回**正片 HLS**（`…/hls/CNjH…`），不再是预览 mp4。

---

## 12. 追问「CMS XML 增强 → JSON 是否也有？」（19:56）

### 12.1 三项增强的适用面

| 增强项 | XML | JSON | 说明 |
|---|---|---|---|
| `<video id="…">` 带属性 | ✅ 新增 | — | JSON 本来就是对象数组，无此语法 |
| `<ty id>` 分类表 | ✅ 新增 | — | JSON 用 `class: [{type_id,type_name}]`，无此差异 |
| `last/score/len` 字段映射 | ✅ 新增 | ✅ **本来就有** | JSON 原生就是 `vod_pubdate / vod_score / vod_duration` |
| CDATA 剥离 | ✅ | ✅ | `stripCdataDeep()` 在 `normalizeCmsDetail` / `normalizeCmsList` 两条路都跑 |

### 12.2 真缺口在「展示层」，对两种格式都成立

`engine-maccms` 的 `detail()` 只把 年份/地区/导演/主演 放进 `meta` ⇒
**JSON 源的 `vod_pubdate/vod_score/vod_duration` 一直没显示**（不是解析问题，是没输出）。

本轮统一补进 `meta`（与格式无关）：

```
年份（numish：0 不显示） · 地区 · 语言（vod_language ?? vod_lang） ·
导演 · 主演 · 上映(vod_pubdate) · 评分(vod_score) · 时长(vod_duration) · 集数(vod_total)
```

- `vod_lang` 是 **JSON 键名**，XML 走 `<language>`（→ `vod_language`）⇒ 两个键都认；
- `sane()` 过滤空串/`0`/`-`/`暂无`/`1970-01-01`，`numish()` 用于年份与集数。

### 12.3 实测

3409 实例（新 bundle）跑「大地资源3」（XML 源）`detail(250796)`：

```
title    水果派25080113D：斗罗大陆3D女神…
subtitle HD
meta     {"上映":"2026-01-13 13:44:39"}     ← 年份 0 已过滤，上映正常显示
```

JSON 分支由用例锁定（`engine.test.ts` 新增：语言/上映/评分/时长/集数 + `vod_year=0` 不占位）。
maccms 全量 **62/62**。

---

## 13. 卡片副标题显示 语言/上映/评分（20:09）

- `UnifiedItem` 新增可选 `meta`（与 `UnifiedDetail.meta` 同形状，用户要求卡片可见）；
- `engine-maccms.toItem()` 填 `语言 / 上映 / 评分`（`sane()` 过滤占位；JSON 的 `vod_lang` 与 XML 的 `<language>` 都认）；
- `DiscoverView.cardLine3()` 的影视分支：`最新集 · 语言 · 评分 · 上映(仅日期 10 位)`，
  多了会截断在卡片宽度里（`data-tip` 悬浮仍看全文）。

## 14. 「嘟嘟噜 动漫」`This page couldn't load`（20:40~21:05，已定性）

源：`https://dudulu.moe/`，`singleUrl: true` + `webViewOnly: true`（整源一页，SPA）。

取证三步：

| 步骤 | 结果 |
|---|---|
| 服务端取页 `/api/proxy` | **200 / 269,990 字符 / 4.4s**（页面本身拿得到，不是网络问题） |
| 把壳文档**当顶层页**在 Edge 打开 | 正常渲染：`<title>嘟嘟噜二次元理想乡…</title>`，正文有内容 |
| 同一份文档放进**阅读页同款 sandbox iframe** | CDP 只看到主帧 `NAV` → 随后 **`DETACH`**（子帧被 detach），最终铺出 Chrome 的「This page couldn't load」 |

结论（与站点无关，是我们的渲染容器）：

1. 该页是 **SPA**，加载后会**自己导航**（`location.href` / 路由跳转）；页面里确有 `location.href` 用法；
2. 正文渲染在 `srcdoc` 里 ⇒ 文档 URL 是 `about:srcdoc`，脚本写的相对地址（如 `/xxx`）
   解析成 `about:srcdoc/xxx` ⇒ **导航失败** ⇒ Chrome 用错误页替换整个 iframe（正是 `DETACH`）；
3. 我们的 NAV 桥只接管 `<a>` 点击，接管不了 `location.href` 赋值。

**可选处置**（需用户选，涉及行为变化，本轮未改）：
- **A** 网页型/SPA 订阅源改用**真浏览器视图**（`InAppBrowser`，与登录页同一套）⇒ 脚本、路由、Cookie 全正常，代价是脱离阅读页外壳（工具栏/离线/划词）；
- **B** 壳层加「导航拦截」：把 iframe 的 document URL 变成 `/api/webview?u=…`（同源 3000），
  再把落在该前缀下的导航 302 回外壳 ⇒ 保留现有 UI，但要新增一个端点与防循环逻辑；
- **C** 保持现状，遇到 SPA 源提示「用浏览器打开」。

---

## 15. 单链接订阅源首次点击仍进详情页（20:21，已修）

`ReaderOverlay` 铺详情页的判据是 `r.detail && !r.directRead`（模板 7815 行）。
`readFirstDirect` 一直是「先 openDetail 再武装 `directRead`」，而 **`openWeb` 这条路漏了武装** ——
单链接源（源仓库(官方纯净) / 月見乃依）走 `openWeb` 时 `detail` 一到位就铺出详情页，
网页取完后自动跳正文 ⇒ 用户看到「首次：卡片→详情→正文；二次：直接正文」。

修法（`stores/reader.ts` 的 `openWeb`）：在合成 `detail` 之前置 `directRead = true`，
过渡期只显示「加载中…」，网页到位即正文 —— 与 `#344` 的同一语义，也与用户要求「无需详情页」一致。

- web typecheck 0；构建 49.50s；`web-dist` 已同步（静态资源热生效，不用重启服务）。

---

## 16. 直播收藏按源隔离 / 删源清收藏 / 切仓导入直播源 / SPA 走真浏览器（21:04~21:40）

### 16.1 收藏计数与隔离

现场：`平台直播` 的收藏页 0 条，页签角标却是 **1**。
真因：角标用的是 `favorites.size`（存储里的**原始键数**），而列表用的是「当前清单里能匹配到的键」——
源更新后频道名/URL 变了（`liveChannelKey = name\0url`），旧键匹配不上 ⇒ 出现「收藏 1 / 0 个收藏」。
存储本身**已经是按源隔离**（`yuedu-live-favorites:<sourceId>`），问题只在这一处计数口径。

修法：
- `LiveView` 新增 `favoriteMatchedCount`（只数**当前清单里真实存在**的键），页签角标改用它；
- 新增 `clearLiveFavorites(sourceId)`，`removeSource()` 删源成功后调用 ⇒ **收藏随源删除**。

### 16.2 切仓启用：直播源不清理、重导时同地址忽略

- 核查结论：切仓清理只走 `deleteSourceCascade(id)` → `hub.sources`（**站点源台账**），
  直播源在独立的 `liveStore`（`data/live-sources.json`）⇒ **本来就不在清理范围内**（已在代码里写明判据）；
- 但激活端点此前**只导入 `sites`**，`lives` 段只在「手动导入配置」两个端点里处理 ⇒ 切回旧仓时直播源一个不回来；
- 修法：`activate` 里收集各线路的 `parsed.lives`，用
  `liveStore.applyImported(items, now, { skipExisting: true })` 导入 —— **同地址已存在就忽略**（不覆盖用户改过的名称/分组），没有才新增；
- 返回体新增 `lives: { added, updated, skipped, total }`（没有 lives 段时不出现）。

用例：`live-store.test.ts` 新增 skipExisting 场景；直播相关 **66/66**。

### 16.3 SPA 源走真浏览器视图（用户选定方案 A）

`DiscoverView` 的 RSS 分支：`payload.link` 是 http(s) 且源 `webViewOnly` ⇒
`webOpen = { url, title }`（`InAppBrowser`，桌面端挂 `WebContentsView` 真视图），
其余 RSS 源仍走阅读页壳（保住划词/样式/离线）。

**对「源仓库(官方纯净)」的影响**（用户提问）：它也是 `singleUrl + webViewOnly` ⇒ **同样改走浏览器视图**：

| 方面 | 阅读页壳（旧） | 浏览器视图（新） |
|---|---|---|
| 页面脚本/前端路由 | 常失败（`about:srcdoc` 导航） | ✅ 原生正常 |
| Cookie/存储 | 内存垫片 | ✅ 浏览器原生 |
| 划词/字号/阅读样式 | ✅ | ❌ |
| 导入链接（`legado://import`） | 导航桥 | ✅ `InAppBrowser` 既有 `dispatchSchemeImport` |
| 工具栏 | 阅读页条 | 浏览器条（前进/后退/刷新/关闭） |

源仓库本身是静态索引页，用浏览器视图**没有功能退化**，导入链接照样可点（`InAppBrowser` 的同一套派发器）。
若你希望"静态页面仍回阅读页、只有 SPA 走浏览器"，需要再加一个**按源开关**（我建议放在源详情里，默认「自动」）。

---

## 17. 源仓库卡片「主站/备用地址一」点不动（21:24）

现场：`源仓库(官方纯净)` → 应用内浏览器显示 `yckceo.vip` 地址发布页；
点「源仓库主站 / 备用地址一」**无任何反应**。

取证：
- 页面是标准 `<a href="https://www.yckceo.com" target="_blank">`（两份卡片都是）；
- 两个目标站**都可达**（`/api/proxy` 分别 200 / 10.9KB）；
- 本组件 405 行原本就写着这条限制：**iframe 通路是跨域 `src` 直连**，
  `<a target="_blank">` 被浏览器静默拦掉、我们又读不到它 DOM ⇒ 点不动。

修法（iframe 通路）：改走**同源壳层** —— `/api/proxy` 取页 + `buildHtmlDoc`，
壳层自带导航桥（点击 `<a>` → `postMessage({yueduNav})` → `goTo()` 重新取页）。
真实站点那份 `src` iframe **保留为回落**（取页失败时仍交给浏览器自己试）；
真浏览器 view 通路不受影响（选项顺序：真 view → 壳层 srcdoc → src 直连）。

实测（壳文档）：`doc 31,535 字符 | 含 address-item: true | 含导航桥: true`。

代价（与原注释一致）：壳层会削弱站点原生 JS/接口环境，重 JS 站点仍建议「本机 ↗」；
而 SPA 类（嘟嘟噜）在**桌面真 view** 通路下不受影响。

---

## 18. 应用内浏览器：站内跳转留在当前页（21:53~22:30）

用户复现得很清楚：**把链接粘进地址栏能打开，点卡片/按钮没反应**；`源仓库` 里点开某一页后 tab 切换正常。
⇒ 不是网络、不是页面问题，而是**「新窗口请求」被拦掉**这一步。

### 18.1 两层拦截

| 层 | 行为 |
|---|---|
| iframe `sandbox` | 没有 `allow-popups` ⇒ `target="_blank"` / `window.open` 被 Chromium **静默拦下**（点不动） |
| Electron 主进程 | 即便放行，`mainWindow.webContents.setWindowOpenHandler` 会对非本应用 URL 调 `shell.openExternal` ⇒ **跳系统浏览器**（用户明确不要） |

（月見乃依的卡片同理：它自己 `window.open` 走的是同一道闸。）

### 18.2 改法（不动页面 DOM，不再走壳层）

1. **src iframe 按能力给 `allow-popups`**：只有桌面桥可用（Electron）时才给；
   浏览器端**仍不给**（给了只会新开标签页）。`allow-popups-to-escape-sandbox` **永不**给。
2. **主进程分流**：渲染进程把「当前在应用内浏览的 host」登记到主进程（`yuedu:inapp-scope`）；
   `setWindowOpenHandler` 命中这些 host ⇒ `send('yuedu:inapp-open', {url})` 并在**同一页**打开，
   其它外链仍 `shell.openExternal`（阅读页广告不受影响）。
3. **界面侧**：`InAppBrowser` 订阅 `onInAppOpen` ⇒ `goTo(url)`（同页跳转）；
   地址变化时同步 host 作用域，卸载时清空。

### 18.3 为什么不再用「同源壳层」

上一轮试过壳层接管点击，代价是**每次站内跳转都整页重取**（实测 9.2 秒），tab 切换白屏、SPA 回归 ⇒ 已回滚（`14f0acf`）。
本轮方案不碰 DOM，站内 tab 仍是原生切换。

### 18.4 回归锁

- `in-app-browser.test.ts` 新增：`:sandbox` 必须按 `embeddedAvailable()` 分支，含 `allow-popups`、**不含** `escape-sandbox`；
- 用例总数 **801/801**；web typecheck 0；构建 49.8s，`web-dist` 已同步。

> ⚠️ 生效条件：主进程/preload 改了（`apps/desktop/main.js` / `preload.js`）⇒ **要重启桌面应用**（不是重启 3000）。

---

## 19. 应用内浏览器：子帧深链（导入书源）+ 页面嗅探（22:26~23:05）

### 19.1 `yuedu://booksource/importonline?src=…` 在 InAppBrowser 里唤不起

- 之前只有**阅读页**（顶层文档）能唤起：深链走 `will-navigate`；
- 应用内浏览器的页面在 **iframe（子帧）** 里 ⇒ 主窗口 `will-navigate` 收不到 ⇒ 用户看到"点了没反应"。

修法（`apps/desktop/main.js`）：

1. 新增 `mainWindow.webContents.on('will-frame-navigate')`：命中 `yuedu:` / `legado:` ⇒
   `preventDefault()` + `sendSchemeUrl(u)`（判型仍在 web 侧 `scheme-import.ts` 唯一实现）；
2. `setWindowOpenHandler` 里**深链优先**：`yuedu:`/`legado:` 一律转渲染进程，**不再** `shell.openExternal`
   （否则会真的去拉起系统注册的应用/浏览器）。

### 19.2 应用内浏览器接嗅探

工具条新增「嗅探」按钮（`InAppBrowser.vue`）：

- 取当前页原文 `fetchWebSource(cur, sourceId)`（带 sid ⇒ 防盗链头生效）；
- `collectMediaCandidates()`（core 唯一实现，已按 **HLS 优先 / 预览片段降权** 排序）；
- 多候选整组进播放器**选集**（`player.openDirect({items,index})`），不是只播第一条；
- 没嗅到 ⇒ 明确提示（不静默）；失败 ⇒ 带原因。

### 19.3 门禁

web typecheck 0 · 用例 **801/801** · 构建 50.5s · `web-dist` 已同步。

> ⚠️ 生效条件：`main.js` / `preload.js` 改动需要**重启桌面应用**（不是重启 3000）。

---

## 20. InAppBrowser 壳模式（按源）+ 链接提取 + 嗅探先问引擎（22:45~23:20）

用户环境确认：**浏览器打开 127.0.0.1:3000**（无 Electron 主进程桥）⇒ 桌面端那套 `allow-popups` + host 作用域用不上。

### 20.1 方案 1：网页壳模式（**按源开关**，默认关）

- 工具条「壳·关/壳·开」，偏好存 `yuedu-iab-shell:<sourceId>`（按源记忆，不污染其它源）；
- 开 ⇒ `/api/proxy` 取页 + `buildHtmlDoc` ⇒ 导航桥可见点击 ⇒ 同页 `goTo`；
  站内 `<a target="_blank">` 也能在同一页打开；
- **8 秒超时 + 取页失败自动退回原生直连**（并提示原因），避免上次那种白屏死住；
- 关（默认）⇒ 完全保持现状的原生 `src` 语义（站内 tab 原生切换，不受影响）。

### 20.2 方案 3：提取本页链接（零风险兜底）

工具条「链接」：`/api/proxy` 再取一份原文 → `DOMParser` 列出所有 `<a>`（最多 300 条）→ 点一条当前页 `goTo`。
不碰原页面运行环境，跨域点不动的场景也能用。

### 20.3 嗅探：先问引擎，再扫原文，并识别 MSE

用户实测「月見乃依 `bangumi.nl/watch/udcglNnR7e0ah3CI`：页面能播，嗅探报地址无法加载」。
取证：原文 31KB、**0 条媒体**；引擎 `content` 给 111KB，`<video src="blob:https://bangumi.nl/…">`。

⇒ 该站是 **MSE（blob:）播放**，播放器在页内用 JS 拉流转成 blob，**静态嗅探必然为空**。

修法（`InAppBrowser.sniffHere`）：

1. 先走引擎 `content`（源规则解析链接）→ 有 `media.url` 直接起播放器（含 alternatives 进选集）；
2. 否则扫页面原文（`collectMediaCandidates`，HLS 优先/预览降权）；
3. 若原文含 `<video src="blob:">` ⇒ 明确提示「MSE 播放，静态嗅探拿不到直链」，不再误报「地址无法加载或格式不支持」。

### 20.4 门禁

web typecheck 0 · 用例 **801/801** · 构建 41s · `web-dist` 已同步（浏览器刷新即生效）。

---

## 21. 壳模式实测修复 + 嗅探徽标共享 + MSE 判定补全（23:13~23:45）

### 21.1 「壳开关均无法点击」的真因：8 秒超时把壳**关掉**了

实测该站子页经代理取页 **9.2 秒** ⇒ 8 秒闸一响就 `shellMode = false` ⇒ 之后每一页都退回原生、
点击又全失效（用户看到的就是"开了也没用"）。

修法：

- 超时 8s → **25s**；
- 失败**只对当前地址**退回原生，**不再关壳开关**（下一页仍会尝试）；
- 壳文档按地址生效（`shellDocUrl === cur`），换页时先显示原生、取到新壳再切，避免拿旧文档冒充。

### 21.2 嗅探入口抽成共享组件

新增 `apps/web/src/components/SniffBadge.vue`（圆形 34px「嗅」徽标，与阅读页 `.rd-sniff-badge` 逐值一致）。
应用内浏览器用它替换原工具栏小按钮（右下角悬浮）；阅读页下一轮同样复用（先不动动效与 dock 逻辑）。

### 21.3 月見乃依嗅探失败的补全

该页 `<video src="blob:…">`（MSE）出现在**引擎返回的 html**里，而原文只有 31KB 空壳 ——
上一版只在原文里查 `blob:` ⇒ 误报「没有嗅探到媒体」。
现在把 `engineHtml` 一起纳入判据 ⇒ 会明确提示「MSE 播放，静态嗅探拿不到直链」。

### 21.4 门禁

web typecheck 0 · 用例 **801/801** · 构建 45.4s · `web-dist` 已同步 · 浏览器刷新即生效。

---

## 22. 桌面端四项（23:28~00:00）

桌面端走 `WebContentsView`（**原生层**），这一轮的坑几乎都来自「z-index 对原生层无效」和「跨站窗口被丢给系统浏览器」。

### 22.1 桌面端隐藏「壳 / 链接」

两者都是 Web 端兜底（跨域点击不可见时的补救）。桌面真视图**点击本来就可见**（主进程接 window-open），
按用户口径：`v-if="cur && !useView"` ⇒ 桌面端不渲染这两个按钮。

### 22.2 导入对话框 / 播放器被 InAppBrowser 遮挡

真视图是原生层，永远画在 HTML 之上 ⇒ `z-index:1400` 的导入对话框照样被盖住。
处置：**交棒前先 `emit('close')`**（卸载 ⇒ `webviewDetach`），对话框/播放器自然在最上层。
覆盖三处：深链导入、引擎嗅探成功、网络层捕获成功后起播放器。

### 22.3 嘟嘟噜卡片（指向**其它站点**）点了没反应

原来 `setWindowOpenHandler` 只认「当前 host」⇒ 稀饭/B站/AGE 这些跨站地址被 `shell.openExternal` 丢掉。
改为：**只要应用内浏览器开着**（`inAppScopeHosts.size > 0`），任何 http(s) 新窗口都转回界面在应用内打开；
浏览器没开时行为不变（阅读页广告仍走系统浏览器）。

### 22.4 MSE 页面（月見乃依）桌面端嗅探

静态 HTML 无直链、`<video src="blob:">` ⇒ 只能从**网络层**拿。
新增 `hookMediaCapture()`：每个 partition 装一次 `webRequest.onBeforeRequest`，
把 `.m3u8/.mp4/.mpd/.flv` 请求以 `{type:'media', url}` 上报（`WebviewEventType` 增加 `'media'`）。
渲染进程收集最近 50 条，嗅探时**优先使用**（HLS 排前）⇒ 桌面端 MSE 页可直接起播放器+选集。
Web 端（无真视图）仍无法捕获，维持「MSE 静态嗅探拿不到」的明确提示。

### 22.5 门禁

web typecheck 0 · 用例 **801/801** · 构建 45.3s · `web-dist` 已同步。
⚠️ `main.js`/`preload.js` 有改动 ⇒ **需重启桌面应用**。

---

## 23. Web 端：网页型订阅源回到「阅读页壳」（23:36）

实测结论（用户 Web 端）：`InAppBrowser` 的「壳模式」在浏览器里**仍然点不动**，导入也唤不起 ——
跨域 iframe 的点击不可见 + 壳取页慢（9s 级）时又退回原生，等于白折腾。

而**阅读页那条路是本仓已验证可用的**：`reader.openWeb()` = `/api/proxy` 取页 + `buildHtmlDoc` 补壳 +
导航桥（源仓库 / 月見乃依 此前都能正常跳转、导入链接也能点）。差别只在**谁持有那个壳**。

处置（`DiscoverView` 的 RSS 分支，`openDetail` 与 `readFirst` 两处同判据）：

```
webViewOnly 源 且有 http(s) link：
  · 桌面端（embeddedAvailable() 为真，有真 WebContentsView）⇒ InAppBrowser（原生点击可见、跨站可开）
  · Web 端（无真视图）                                        ⇒ reader.openWeb() 回阅读页壳
```

`InAppBrowser` 的「壳 / 链接」按钮保留（Web 端其它场景仍可用），桌面端继续隐藏。

### 回答「能不能自写 iframe 透传点击」

**对第三方跨域页面：不能。** 同源策略下父页读不到 `contentDocument`、也拦不到内部的
`window.open` / `location.href`。「透传点击」的前提是**文档由我们生成**：

| 做法 | 点击可见 | 代价 |
|---|---|---|
| `srcdoc` + 注入导航桥（阅读页壳） | ✅ | 每次跳转整页重取（秒级）；SPA 运行环境被削弱 |
| 同源托管（`/api/proxy` 直出 + `allow-same-origin`） | ✅ 且能读 DOM | 第三方页面跑在我们的 origin ⇒ 可读写 localStorage / 带身份调 `/api/*`，**XSS 级风险**，不接受 |
| 第三方 `src` 直连 | ❌ | 无风险，但 `_blank` 点不动（现状） |
| 桌面端 `WebContentsView` + 主进程拦截 | ✅ 且无 XSS | 需要桌面应用 |

⇒ 所以「自写 iframe 透传点击」在 Web 端等价于「壳层」，没有第三种可能；这条路的代价我们已经量化过。

### 门禁

web typecheck 0 · 用例 **801/801** · 构建 42.1s · `web-dist` 已同步（刷新即生效）。

---

## 24. 桌面端（start-desktop.bat / 3100）三项（23:48~00:10）

> 注：`start-desktop.bat` 默认端口 **3100**（不是 3000），静态资源同 `apps/desktop/web-dist`。

### 24.1 桌面端仍显示「壳 / 链接」按钮

判据从 `!useView` 改成 **`!embeddedAvailable()`**：`useView` 是挂载后才置位的 ref，
首帧渲染时仍是 false ⇒ 按钮先画出来（用户看到的"桌面端也有这两个按钮"）。
按能力判据就不会有这一帧误差。

### 24.2 导入对话框仍被浏览器遮挡

真视图是原生层，`z-index:1400` 无效。之前只在 `InAppBrowser` 自己收到 `yueduNav` 时关自己，
但桌面端的深链是从**主进程 `setWindowOpenHandler`** 直接发 `yuedu:scheme-url` 进 `SchemeImportHost`
—— 那条路没人关浏览器。
新增 `utils/in-app-browser-host.ts`：`InAppBrowser` 挂载时登记 closer，`SchemeImportHost.onLegadoUrl`
**打开任何导入对话框前先 `closeInAppBrowser()`**。

### 24.3 嗅探徽标跑到主界面右下角

`SniffBadge` 是 `position:absolute`，而 `.iab` 没有定位上下文 ⇒ 相对视口定位。
给 `.iab` 补 `position: relative`，徽标回到应用内浏览器右下角。

### 24.4 跨站卡片偶发 `ERR_ABORTED (-3)`

同一次点击同时触发「主进程转回的 inapp-open」与「页面自身导航」⇒ 两次 `loadURL` 互踩。
`navTo()` 增加 **1.2 秒内同 URL 去重**，失败再重试一次。

### 24.5 门禁

web typecheck 0 · 用例 **801/801** · 构建 51.3s · `web-dist` 已同步；
`main.js` / `preload.js` 本轮未改（前一轮改过，仍需重启桌面应用）。

---

## 25. 网页型订阅源「打开方式」开关（23:54）

用户实测：`月見乃依` 走阅读页**加载不全**（SPA 环境被壳层削弱），但走应用内浏览器在 Web 端又点不动。
两种容器各有硬伤 ⇒ 不做"二选一定死"，改为**按源记忆的开关**：

- 键：`yuedu-rss-open:<sourceId>`，值 `auto`（默认）/ `reader` / `inapp`；
- 默认 `auto`：桌面端（有真视图）⇒ 应用内浏览器；Web 端 ⇒ 阅读页壳；
- 入口：发现页工具条（当前源是网页型订阅源时才出现）——`⟠ 自动 / ▤ 阅读页 / ▣ 浏览器`；
- 生效点：`openDetail` 与 `readFirst` 两处统一走 `wantInApp()`。

工具：`apps/web/src/utils/rss-open-mode.ts`（读写与默认值唯一实现）。

### 门禁

web typecheck 0 · 用例 **801/801** · 构建 36.6s · `web-dist` 已同步（刷新即生效，无需重启）。

---

## 26. 导入后要回到原浏览页（12-07 07:39）

用户：桌面端点「导入源」后 `InAppBrowser` 被**完全关闭**，导入完还得重新找回来。

真因：上一轮为绕开「原生层遮挡」用的是**关闭**（`emit('close')`），代价就是丢了浏览上下文。

修法：改成 **挂起 / 恢复**（`utils/in-app-browser-host.ts` 重写为 `InAppBrowserHost`）：

| 时机 | 动作 |
|---|---|
| 打开导入对话框前 | `suspendInAppBrowser()` ⇒ `webviewDetach`（只从窗口摘下，**不销毁**：页面/滚动/登录态都在） |
| 导入对话框关闭 / 导入完成 | `resumeInAppBrowser()` ⇒ `syncBounds()` ⇒ `webviewAttach`，回到原页原位置 |
| 起播放器前 | 同样挂起；`player.session` 变空 ⇒ 自动恢复 |

配套：

- `InAppBrowser` 挂起时显示「（导入中…关闭对话框后回到这里）」占位；
- 深链（`yueduNav`）分支不再 `emit('close')`，改挂起；
- `SchemeImportHost` 的两个对话框 `@close` 统一走 `onImportOverlayClosed()`（关两个 + resume）。

### 门禁

web typecheck 0 · 用例 **801/801** · 构建 56.7s · `web-dist` 已同步（前端改动，刷新即可）。

---

## 27. InAppBrowser：桌面端嗅探入口 / 宽度 / 蒙版（12-07 07:50）

### 27.1 桌面端右下角没有「嗅」

桌面端走 `WebContentsView`（**原生层**，画在 HTML 之上）⇒ `position:absolute` 的徽标被整块盖住，
用户看不到也点不到。处置：徽标只在非真视图时渲染（`!useView`）；真视图时把入口放到**工具条**（`🎬 嗅探`），
工具条属于 HTML，不被原生层覆盖。

### 27.2 宽度 +50%

`width: min(920px, 94vw)` → `min(1380px, 96vw)`，高度 `min(760px, 84vh)` → `min(820px, 88vh)`。
起因：agedm 这类宽页面在 920 宽下右侧 overflow。

### 27.3 蒙版与详情页一致

`.iab-mask` 从「纯 45% 压暗」改成与 `VDetailOverlay .vd-mask` **同一套**：
`background: rgba(0,0,0,0.5)` + `backdrop-filter: blur(10px)`（含 `-webkit-` 前缀）。

### 门禁

web typecheck 0 · 用例 **801/801** · 构建 36.4s · `web-dist` 已同步。

---

## 28. 方案 A 的 POC + 桌面端刷新入口（12-07 10:20~11:40）

### 28.1 远程浏览器 POC（后端 `apps/server/src/remote-browser.ts`）

思路：**页面在服务端真 Chromium 里跑，前端只画帧、只发输入**。这是 Web 端唯一能同时满足
「点击可见 + SPA 正常 + 无 XSS 风险」的路径（`iframe` 三条路已论证过，见 §23）。

- 执行文件：**必须完整 Chromium/Chrome/Edge**，不能用 `chrome-headless-shell`
  （`spawnBrowser` 会追加 `--headless=new`，shell 版不认 ⇒ 进程立刻退出）；
- 代理：Chromium **不读 `HTTP(S)_PROXY`** ⇒ 显式传 `--proxy-server`（否则 Node fetch 能通、浏览器里 `chrome-error`）；
- 通道：CDP（`CdpClient`）→ `Target.createTarget` + `attachToTarget(flatten)`；
- 画面：`Page.captureScreenshot(jpeg, q62)` 轮询；输入：`Input.dispatchMouseEvent` / `insertText`；
- 生命周期：同源同址复用；最多 3 会话；5 分钟空闲回收；进程退出时 `closeAllSessions()`。

路由：`POST /api/remote-browser/open|input|close`、`GET /api/remote-browser/frame|status`。

**实测（3411 临时实例）**：

| 站点 | 结果 |
|---|---|
| `https://example.com/` | ✅ 帧 64KB，URL 正确 |
| `https://bangumi.nl/watch/…`（月見乃依 SPA） | ✅ 帧 45KB，URL 正确 |
| `https://www.yckceo.com/yuedu/shuyuan/index.html` | ❌ `chrome-error`（该主站在无头/代理下打不开，服务端 `/api/proxy` 能取到 ⇒ 站点侧差异，留待后续） |

前端：`InAppBrowser` 工具条新增「远程」（**仅非桌面真视图**）：canvas 画帧、点击/滚轮转发、前进/后退/刷新走远端。

### 28.2 桌面端刷新入口（用户找不到 ⇒ 之前确实没有）

`main.js` 增加 `before-input-event`：**F5** 与 **Ctrl/Cmd+R** ⇒ `webContents.reload()`（只重载界面，不动服务）。

### 28.3 门禁

server / web typecheck 0 · web 用例 **801/801**（一处锁改成链中 `v-else-if`）· 构建 40.8s · `web-dist` 已同步。
⚠️ `main.js` 有改动 ⇒ 桌面端需重启应用；后端 `remote-browser` 需要重启服务（或重打 bundle）。

---

## 29. 浮层遮挡收口：挂起时整块盖住 + 站点定制也挂起（12-07 11:04）

用户三张截图说明：**网页仍然露在对话框旁边/下面**，观感就是「被遮挡」。
真因不是层级（对话框 1400 > 浏览器 70），而是**挂起时只 detach 了原生视图，没盖住 iframe 通路**，
以及**站点定制对话框从来没触发挂起**。

修法（`InAppBrowser`）：

1. `.iab-mask` 加 `suspended` 类：`.iab-mask.suspended .iab-frame { visibility: hidden }`；
2. 挂起时显示**整块遮罩**（`.iab-suspend`，覆盖工具栏以下全部区域），文案「已暂停当前网页，关闭对话框后回到这里」；
3. `watch(siteDlgOpen)` ⇒ 打开站点定制也挂起（`webviewDetach`），关闭恢复；
4. **自动恢复兜底**：挂起后若「无播放器、无站点定制」持续 600ms ⇒ 自动 resume（`resume` 幂等）。
   覆盖用户实测「关掉播放器后浏览器没回来」——播放器关闭路径不止一种，单靠 `player.session` 变化不够。

### 门禁

web typecheck 0 · 用例 **801/801** · 构建 33.6s · `web-dist` 已同步。

---

## 30. 托盘右键菜单显示版本号（12-07 11:11）

用户要求：PC 启动后托盘右键菜单里能看到版本号。

改法：

- `desktop-lib.js` 新增 `versionItem(s)`：`{ type:'separator' }` + `{ id:'version', label:'YueDu v<版本>', enabled:false }`；
  两种形态（客户端 / `--server-only` 服务壳）都在**菜单最后**追加；没传版本则整条不出现（不留空行）；
- `main.js` 的 `rebuildTrayMenu()` 传入 `app.getVersion()` —— 与「设置 · 关于」**同源**（构建期注入的那个值），
  不会出现托盘与关于页两套版本。

用例：`desktop-lib.test.mjs` 56/56（含新增「末行版本号 + disabled + 缺省不出现」；原「退出在最后」改为
「最后一个**可点**项是退出」——版本号本身不可点，排在它之后不影响语义）。

---

## 31. 打开方式收成下拉 + 播放器关闭后恢复（12-07 12:34）

### 31.1 开关挪位

发现页工具条里三个横排 `⟠ 自动 / ▤ 阅读页 / ▣ 浏览器` 把卡片布局切换挤乱了（用户：影响观感）。
改成**一个「打开：自动 ▾」按钮 + 下拉三项**（只占一列宽，当前值直接显示在按钮上）。
逻辑不变（按源记忆 `yuedu-rss-open:<id>`）。

### 31.2 播放器关闭后仍显示「已暂停当前网页」

两个原因：

1. 「网络层捕获到媒体」那条分支里还留着 `emit('close')`（上一轮替换漏了同一函数里的另一处写法）；
2. 自动恢复的判据用了 `player.session`，而**播放器关掉时 `open` 变 false 更可靠**。

修法：该分支统一 `suspendForPlayer()`；自动恢复 watch 改成 `[suspended, player.open, siteDlgOpen]`，
等到「没播放器、没站点定制」300ms 即恢复。

### 31.3 「壳·开/关」是什么、和「打开方式」是否重复

不重复，层级不同：

| 控件 | 管什么 | 作用范围 |
|---|---|---|
| **打开方式**（发现页下拉） | **用哪个容器**打开这个源：阅读页 / 应用内浏览器 / 自动 | 站点级（按源记忆，跨会话生效） |
| **壳·开/关**（`InAppBrowser` 工具条） | **已经在浏览器里**时，这个页面要不要走「同源壳层」渲染（点击可被接管） | 页面级（仅浏览器内、仅 Web 端） |

「壳」是「浏览器」容器内部的一个渲染策略开关，只有 Web 端（无真视图）才有意义；
桌面端两个按钮已经隐藏。两者叠加关系：打开方式决定进哪个容器，壳开关只在浏览器容器里再决定渲染方式。

### 31.4 门禁

web typecheck 0 · 用例 **801/801** · 构建完成 · `web-dist` 已同步。

---

## 32. 链接功能废弃 / 视图恢复兜底 / 下拉样式 / 远程 POC 补 UA+键盘（12-07 13:03）

### 32.1 移除「链接」及其整套功能

用户判定不便于使用 ⇒ 删除：工具条按钮、`extractLinks`、`linksOpen/pageLinks/linksBusy`、面板 DOM 与样式。
（`InAppBrowser` 现在只有：地址栏、← → ⟳、壳（Web）、远程（Web）、🎬 嗅探（桌面）、本机 ↗、关闭。）

### 32.2 站点定制关闭后黑屏 / 地址栏失效

真因：真视图被 `detach` 后，`attach` 若落在「池已回收 / 会话键重建」的窗口里会**静默失败**，
之后所有 `webviewNav` 返回 `NO_VIEW` ⇒ 看起来整个浏览器"死"了。
兜底（`reassureView()`）：`syncBounds()` → 120ms 后查 `webviewStatus`；不存在就 `embeddedOpen(url)`
重新拉起（partition 复用，登录态不丢）。挂起恢复、播放器关闭、站点定制关闭、自动恢复四处都改走它。
`navTo()` 遇 `NO_VIEW` 也会先重新打开再导航（覆盖"地址栏回车/刷新无效"）。

### 32.3 打开方式下拉的样式漏了

模板有 `.openmode-menu`，但样式块里没写 ⇒ 三个选项被渲染成横排、把工具条挤下去（用户截图）。
已补：按钮 + 绝对定位的纵向菜单（`min-width:158px`，右对齐）。

### 32.4 远程 POC：UA + 键盘

- **UA**：远程浏览器显式带桌面 Chrome UA（`--user-agent=Chrome/131`）。
  实测 `yckceo` 从 `chrome-error` 变成正常：子页 136KB / 主站 76KB 帧，URL 正确；
- **键盘**：canvas `tabindex=0` + `keydown` ⇒ 可打印字符走 `Input.insertText`，
  Enter/Backspace/Tab/Esc/方向键走 `dispatchKeyEvent`。
- 未做（仍属 POC 边界）：多标签、中文输入法（`Input.imeSetComposition`）、文件上传、剪贴板、
  screencast 取代轮询。

### 32.5 门禁

web/server typecheck 0 · 用例 **801/801** · 构建 35.4s · `web-dist` 已同步、bundle 已重建。

---

## 33. 远程浏览器：多标签 + 中文输入法（12-07 14:11）

### 33.1 多标签（后端）

`remote-browser.ts` 重构为「会话 → 标签数组」：

- `TabState` 各自持有 `targetId` 与 `sessionId`（每标签一个 CDP page target）；
- 新路由：`GET /api/remote-browser/tabs`、`POST …/tab/new|close|switch`；
- 每标签最多 6 个；`close` 到只剩一个时拒绝（避免"关空"）；`switch` 只改 `active`（无头下 `activateTarget` 可能不支持，已吞错）；
- 标题/地址在 `sessionInfo()` 里逐标签 `Runtime.evaluate('[location.href, document.title]')` 回填。

**实测**（3413）：

```
open  → tabs: [Example Domain (active)]
new   → tabs: [Example Domain, 月見乃依]        ← 标题自动取回
switch→ active = https://example.com/
frame → 64,512B，URL 正确
close → 剩 1 个标签（合法）
```

### 33.2 多标签（前端）

画布上方新增标签条：每标签显示标题（≤18 字）+ `×`，右侧 `＋` 新建（打开当前地址栏）。
切换/关闭/新建都会拿回最新 `tabs` 并立刻取帧。

### 33.3 中文输入法

画布收不到 IME 组合串 ⇒ 新增**隐藏输入框**承接：点画布后聚焦它，
`input` / `compositionend` 时把已提交文字**整段** `insertText` 到远端，然后清空（避免重字）。
英文与符号仍走 `keydown` 单字符路径（更接近真实按键）。

### 33.4 仍属 POC 边界（未做）

文件上传/下载、剪贴板读写、右键菜单、`Page.startScreencast`（现在仍是 260ms 轮询取帧，CPU 偏高）。

### 33.5 门禁

server/web typecheck 0 · 用例 **801/801** · 前端构建 66s · `web-dist` 已同步、bundle 已重建。

---

## 34. 远程浏览器：点击无效 / Backspace / Ctrl+A（12-07 14:33）

### 34.1 点击无效

只发 `mousePressed`/`mouseReleased` 不够：部分站点依赖 **pointer 前置状态**（`mouseover`/`mousemove`）。
现在每次点击先 `mouseMoved`（`button:none, buttons:0`），再 `mousePressed`（`buttons:1`），最后 `mouseReleased`（`buttons:0`）。

**实测**：打开一个「全屏 div，onclick 跳转 example.org」的 data 页 → 点击 (640,400) → URL 变为 `https://example.org/` ✅

### 34.2 Backspace / Ctrl+A 无效

CDP `dispatchKeyEvent` 只给 `key` + `code` 时，**非字符键与组合键**不会形成真实按键 —— 需要：

- `windowsVirtualKeyCode` / `nativeVirtualKeyCode`（后端 `virtualKeyOf()`：Backspace 8、Enter 13、Tab 9、Esc 27、
  方向键 37-40、Delete 46、Home/End/PageUp/PageDown、F1-F12；字母/数字/符号按 US 布局给码）；
- `modifiers` 位（Alt=1 / Ctrl=2 / Meta=4 / Shift=8），由前端按事件算好一起发。

`type` 也分清：带 `text` 的走 `keyDown`（字符会插入），不带 `text` 的走 `rawKeyDown`（控制键）。

**实测**（data 页 `<input oninput="document.title=value">`，用标签标题读回）：

```
输入 abc        → 标题 abc
Backspace       → 标题 ab
Ctrl+A 再输入 Z → 标题 Z
```

### 34.3 门禁

server/web typecheck 0 · 构建 59s · `web-dist` 已同步、bundle 已重建。

---

## 35. 远程模式：恢复守卫 / 双滚动条 / 悬停与点击上报 / screencast（12-07 14:45）

### 35.1 关播放器后仍停在「已暂停」

`player.open` 的 watch 会漏（播放器可能由别的入口关闭）。新增 **500ms 轮询守卫**：
`suspended && !player.open && !siteDlgOpen` ⇒ 恢复（幂等）。桌面端与 Web 端共用。

### 35.2 双滚动条

`.iab-remote-body` 原来是 `overflow:auto`（外层滚）+ 画面里页面自身也有滚动条。
改成 `overflow:hidden`，画布 `max-width/max-height:100%` 自适应 ⇒ 只剩页面自己的滚动。

### 35.3 悬停链接 / 点击拦截（用户问「左下角地址能否拿到」）

- **跨域 iframe 模式：拿不到**（同源策略，连 hover 事件都看不到）；
- **远程模式：可以**。服务端在每标签 `Runtime.addBinding` + `Page.addScriptToEvaluateOnNewDocument` 注入：

```js
mouseover → yueduHover(href)        // 前端状态条显示（等价浏览器左下角）
click     → 站外/`_blank` ⇒ preventDefault + yueduOpen(href)
```

`/frame` 响应顺带返回 `hover` 与 `open`；前端显示状态条，并在收到 `open` 时
**在同一个远程浏览器里 `goto`**（等价桌面端的 window-open 分流）。

### 35.4 screencast 降 CPU

`Page.captureScreenshot` 定时轮询（260ms）→ `Page.startScreencast`（jpeg q58，变化才推），
后端缓存最新帧并 `screencastFrameAck`；`/frame` 直接回缓存，没有时补一次截图。

**实测**：4/4 帧有效，最大 61KB；`/frame` 响应新增 `hover`、`open` 字段。

### 35.5 门禁

server/web typecheck 0 · 用例 **801/801** · 构建 34s · `web-dist` 已同步、bundle 已重建。

---

## 36. 移除多标签 + 远程画质/流畅度（12-07 17:24）

### 36.1 移除多标签

用户判定不需要 ⇒ 删除：前端标签条 DOM/样式、`remoteTabs`、`remoteTabOp` 全部函数；
后端也删掉 `/api/remote-browser/tabs|tab/*` 四个路由（`remote-browser.ts` 内部仍保留 tabs 结构，
但一个会话只建一个标签，属实现细节不再暴露）。

### 36.2 画质与流畅度

| 项 | 之前 | 现在 |
|---|---|---|
| screencast 画质 | q58 | **q80**（同页帧大小 61KB → 86KB，细节明显更好） |
| 前端取帧间隔 | 260ms（≈4fps） | **50ms（≈20fps）** |
| 重绘 | 每帧都画 | **按 `seq` 去重**：序号没变直接 return（静止页零开销、视频才真画） |

`/frame` 响应新增 `seq`（每次 `screencastFrame` 自增），后端在 `grabFrame` 里回传。

### 36.3 门禁

server/web typecheck 0 · 用例 **801/801** · 构建 33s · `web-dist` 已同步、bundle 已重建。

---

## 37. 远程：剪贴板 + 文件上传 + 绘制优化（12-07 21:30）

### 37.1 剪贴板（走「本机剪贴板 + CDP 选区」，不碰 CDP Clipboard 权限）

- **复制**：工具条「复制」→ `POST /api/remote-browser/selection`（`Runtime.evaluate(getSelection())`）
  → 前端 `navigator.clipboard.writeText` 写入**本机**剪贴板；没选中会提示。
- **粘贴**：工具条「粘贴」→ `navigator.clipboard.readText()` → `Input.insertText` 插到远端焦点处。
- 选择这条路的理由：CDP 的 Clipboard 域需要 `Browser.grantPermissions`，无头下权限语义不稳；
  而「选区在页面里读、剪贴在宿主做」既准确又不需要额外授权。

### 37.2 文件上传

- 后端每标签 `Page.setInterceptFileChooserDialog(enabled)` + `DOM.enable`；
  `Page.fileChooserOpened` 记下 `backendNodeId`；
- `/frame` 响应新增 `filePick`；前端底部出现「页面请求上传文件：选择文件…」；
- 用户选文件 → base64 `POST /api/remote-browser/upload` → 服务端写 `data/remote-upload/` 临时文件
  → `DOM.setFileInputFiles` 回填（只允许**确实弹过文件框**的会话，防任意写盘）。

**实测**：`filePick = true` → `upload ok true`（data 页 `<input type=file>` 文件名被回填）。

### 37.3 绘制优化（清晰度/流畅度续）

`screencast` 画质 q58 → **q80**；取帧 260ms → **90ms → 50ms**；新增 `seq` 去重（画面不变不重绘）。
本轮再把**解码/绘制**从「每帧 `new Image()` + onload」改成 **`createImageBitmap` + `requestAnimationFrame`**，
主线程不再每帧排队解码。

### 37.4 挂账（已写入 `docs/live/backlog.md` §5）

`#973` 右键菜单/下载/音频/弱网降档 · `#974` 站点定制动态取页偶发失败 · `#975` 1080p 卡顿可试降分辨率或 WS 推帧 ·
`#976` 段评字段对齐（用户暂缓）· `#977` 桌面端验收项。

### 37.5 门禁

server/web typecheck 0 · 用例 **801/801** · 构建 46.8s · `web-dist` 已同步、bundle 已重建。
