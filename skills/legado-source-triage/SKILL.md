---
name: legado-source-triage
description: 诊断并修复「Legado 书源实测报错」的固定流程（yuedu_PC / engine-legado 项目）。当用户贴出源实测清单、说某个源「发现页/详情页/目录/正文报错或空白」、或要求修某一批源时使用。核心纪律：清单 → 归因到**缺陷类别** → 修引擎对**所有源**生效的能力，绝不做「源-问题-修复」循环。覆盖：先复现拿错误原文 → 分类（引擎类别 / 源侧）→ 已知类别清单与判定探针 → 回归锁与验收纪律。关键词：源报错、RULE_PARSE、目录 0 章、无封面、正文无图片、ERROR 分类、实测清单、接口鉴权、反爬、Unauthorized、err signature、Maximum call stack、播放失败、该地址无法播放、未取到媒体地址、音频/音乐源、媒体直链 403、防盗链 Referer、UPSTREAM_403、Invalid selector、属性选择器语义、`[attr~=]` 恒空、`[attr=value]` 未加引号、引擎改动的 A/B 端到端复核、打「改动前/改动后」两份 bundle、防空转断言。
agent_created: true
---

# Legado 源报错诊断与修复流程（**按类别修，不按源修**）

项目：`F:\yuedu_PC`（core + engine-legado + server）。语料：`data/sources/book-482/`（485 文件）。

**两条铁律**
1. **不猜、不甩「站点问题」**：结论必须有可复核原始数据（错误原文、真实请求头、响应体、节点数、堆用量）。
2. **同一错误形态出现在多个源上 = 引擎类别缺陷**，必须修引擎里对**所有源**生效的能力；
   只在一个源上出现且能指到该源写法 → 记为源侧。**修完要能说清「这是哪一类能力」**。

> **交接入口**：`F:/yuedu_PC/docs/live/handover-manual.md`（自举手册：跑起来/诊断/陷阱/SOP；2026-09-28 文档已重构为 live/logs/archive/ref 四区）。
> 历史批次明细（第 1~23 批，含每一类的真因与实测数字）：`F:/yuedu_PC/docs/archive/handover-changelog-20260928.md`。

## 0. 前置：确认服务是**新 bundle**

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
curl -s -m 8 -o /dev/null -w "HTTP %{http_code}\n" http://127.0.0.1:3000/
git -C "F:/yuedu_PC" log --oneline -1
```

改完代码必须：`sh apps/desktop/build-server.sh` → **杀旧进程并核实端口空出** → 重启
`PORT=3000 YUEDU_SERVER_DIR=apps/desktop YUEDU_BOOK_DIR=data/sources/book-482 YUEDU_CMS_DIR=apps/server/sources/cms YUEDU_WEB_DIST=apps/web/dist YUEDU_COOKIES_FILE=data/cookies.json node --max-old-space-size=4096 apps/desktop/server-bundle.mjs`

> ⚠️ bash `taskkill` 失败是**静默**的 → 后续「验证」全打在旧 bundle 上，会误判「修复无效」。
> 固定用 PowerShell：`Stop-Process -Id <pid> -Force` + `Get-NetTCPConnection -LocalPort 3000 -State Listen`。
> ★★ **最省事的自证：换一个端口起第二个实例**（`PORT=3402 …`）再复测。
> 2026-09-27 实测代价：修完类BM 重打 bundle 后，旧进程仍占着 3401 ⇒ 新实例 **EADDRINUSE 静默退出**、
> 请求全打到旧 bundle ⇒ 白测一轮「还是 0 段」，换 3402 立刻看到 29 段。**别在同一个端口上反复怀疑人生。**

## 1. 复现：把主观描述变成客观数据

| 工具 | 用途 |
|---|---|
| `node tmp/diag-sources.mjs <源名…>` | 逐源跑「搜索→发现→详情→目录→正文」，每段输出通过数或**错误原文**。`MODE=detail\|home`、`KW=<词>`、`BASE=<端口>` |
| `pnpm exec tsx tmp/probe-toc.mts <源.json> [词]` | 目录专项，打印每次 HTTP 的**请求头/体/响应** |
| `pnpm exec tsx tmp/probe-req.mts <源关键字> [search\|home\|detail]` | **打印某动作真实发出的 url + 全部请求头**（鉴权类必备） |
| `pnpm exec tsx tmp/probe-header.mts <源关键字>` | 单独求值源 `header` 规则，看它到底产出什么头 |
| `pnpm exec tsx tmp/probe-live.mts <源关键字>` | 用引擎算出的 url/headers **真发请求**做 A/B（如「丢空值头 vs 补回空值头」） |
| `pnpm exec tsx tmp/probe-explore.mts <名称片段> [UNESCAPE=1]` | 发现页专项：分类条 / 点分类内容 + 每次 HTTP 状态与响应；`UNESCAPE=1` 做 HTML 实体还原对照 |
| `node scripts/baseline.mjs --tag <标签>` | **回归护栏**：全量四段基线；`--diff <旧>` 只列「由通过变失败」。改动前后各跑一次 |
| `node tmp/diag-home.mjs <源名片段> [...]` | 发现页/分类（**无 `src.enabled` 门控**；分类动作名是 `category`，导入源在 `/api/sources` 里可能没有 enabled 字段） |
| `node tmp/stall-test.mjs N 秒` | 事件循环验收（判超时是站点慢还是自伤） |
| `node tmp/probe-audio-220.mjs` | **音频/媒体播放失败分诊**（CDP）：读真媒体元素的 `error.code/readyState/duration` + 抓 `/api/proxy` 状态。一次把「代理 502」与「没地址」分开（类BK/类BL） |
| `node tmp/probe-bk-emptycontent.mjs` | 类BK 语料影响面：对「`ruleContent.content` 为空」的源逐个跑 发现页/搜索→detail→content，看产物形态 |
| `pnpm exec tsx tmp/probe-chain.mts <源名> [词] [search\|detail\|content]` | **单源全链路 + 原始 I/O 逐步打印**（每步 method/url/status/长度/前 200 字）。「静默空」这类**看不到中间态**的失败**首选**它 |
| `YUEDU_DEBUG_DETAIL=1 node …` | 引擎侧留痕：`[req]`（`fetchRuleUrl` 真发的 url/头键/**体前 120 字**）+ `[ajax]`/`[ajax:L1]`（源脚本里的 java.ajax）+ 字段级 `[put]` |
| `YUEDU_DEBUG_HTTP=1 node …` | **出口留痕**（core `fetchOnce`）：真发出去的 method/URL/**全部头**/**体前 300 字**。`[req]` 打的是「我们以为要发的」，**出口那一眼才是真的** |
| `scripts/dbg-checkjs-ab.mjs` / `dbg-ctx-ab.mjs` | 怀疑新改动造成回归时的 A/B 对照 |
| `node scripts/scan-jsoup-attr-sel.mjs [源目录] [--op=~=] [--upper]` | **选择器语料扫描**（`=`/`~=`/`$=`/`*=`/`^=`/`!=` 分类计数 + 类BP/类BQ/类BR 候选）。改选择器语义前**先跑它拿数字**；它内部**先 `JSON.parse` 再匹配**，避开 raw grep 的假阳性 |
| `node scripts/scan-bs-url-placeholder.mjs [源目录]` | **类BS 量级**（URL 形状规则里的 `@get:`/`{{}}`）。★ 它自带**口径收窄**：`SCOPE` 默认只数 `ruleBookInfo.tocUrl`（该守卫唯一作用字段）—— 不收窄会高估 35 倍 |
| `BASE=http://127.0.0.1:3000 node scripts/probe-69-covers.mjs` | **封面链路三段验收**（引擎产出 cover → `/api/proxy?u=&sid=&cover=1` 能取到图 → content-type 是图片）。只验第 ① 段会放过**防盗链**类失败；`NAMES=` / `KW=` 可换源 |

源 id = 文件名去 `.json`（`https___51acgs.com`）。**别用** `apps/desktop/book-482`（构建产物副本）。

## 2. 分类（决定要不要动手）

先按**错误形态**分组（同一形态多源出现 → 引擎类别），再判归属：

| 归属 | 判据 |
|---|---|
| **引擎类别** | 同一形态在多个源上复现；或与 Legado 源码语义不符；或错误发生在引擎自身（栈溢出/克隆/绑定面） |
| **源侧** | ① 引擎已发出**带完整源 `header` 规则（含签名）与 cookie** 的请求，站点仍明确拒绝；② 站点改版（404/接口下线）；③ 源作者自己标注（见下） |

**源侧最硬的证据**：扫 `bookSourceComment` / `bookSourceGroup`。
**⚠️ 这两个字段有两个来源，都要认识到**（用户 2026-09-28 指出）：
① **源作者自标**（也可以为空）；
② **源校验时追加** —— `bookSourceComment` 追加 `//error:搜索失效,发现失效:RULE_PARSE@parse` 这类标记，
`bookSourceGroup` 追加 `校验失败` 这类分组名（实测 📂66书吧 的 `bookSourceGroup` 里就带着 `校验失败`）。
⇒ 看到这类标记**既可能是作者写的、也可能是校验加的**，但不管哪种，它都只说明「**有人/某次校验没过**」。
`grep -l "//error" data/sources/book-482/*.json` 可批量识别。

> ⚠️ **它只是「倾向源侧」，永远不是定案**（2026-09-28 反例）：⚡📂️咪咕阅读的注释里有
> `//error:详情失效:RULE_PARSE@parse`，看着像源侧，实测却**另有引擎侧原因**（类BS + 类BT ——
> URL 里的 `@get:{…}` 被守卫跳过、以及 `@get:` 不回落源变量袋）。⇒ **这类标记之后仍必须做引擎内复现**，
> 否则会把引擎缺陷记成源侧。

> ⚠️ **判「站点侧」前必须排除 4 件事**：
> ① 请求是否带了**源 header 规则的全部字段**（含值为空串的头，见类别 C）；
> ② 源 `header` 规则是否**求值失败被静默兜底**成默认 UA（看服务日志有无 `[legado] 源 header 规则求值失败`）；
> ③ 是否被**我们自己的超时**截断（同步 HTTP 15s / worker 求值 = 同步+5s；站点 2~25s 抖动）；
> ④ 是否 TLS/代理问题（`fetch failed` 要看 `cause.code`，曾实测 `CERT_HAS_EXPIRED`）。

## 3. 已知引擎类别清单（按命中率排序；每条都带判定探针）

0. **先跑回归护栏**：`scripts/baseline.mjs`（全量四段基线 + `--diff` 只列「由通过变失败」）。
   改动前先落一份 `--tag <改动前>`，改完后 diff → 避免「修好一个、悄悄弄坏三个」。
   ⚠️ 基线在 3000 实例上跑时**不要重启 3000**；验证新代码起 **3110 + `YUEDU_DATA_DIR=tmp/apitest-data`**。
   首轮基线（557 源）：`search 52% → detail 88% → toc 100% → content 83%`；
   最大单类 **TIMEOUT 98**（未分离站点慢/引擎挂住）、其次 **`fetch failed` 42**（实测**全是站点侧**，
   用 `scripts/dbg-net.mjs --class fetchfailed` 可拿到 DNS/证书/连接码逐条证据）。
   **纪律：TIMEOUT 与 NETWORK 两类都要先归因（站点慢？域名失效？证书？引擎挂住？）再动手**，
   不要直接改超时数值，也不要写「站点侧不可控」这种模糊结论。
0j. **`{{}}` 占位符：绑定面 + 复合段语义（类Q，2026-09-21，已修；「字段值空/脏」首查这里）**
   - **症状**：字段值**静默取错**（空串、或带了规则尾巴的脏串）→ 目录请求打到错地址、正文 0 段。
     典型 📂书文小说 `tocUrl = '{{baseUrl}}##$##d1.html'` → 实际请求 `.../37491/##$##d1.html`。
   - **两个真因**（都不报错）：
     ① pre-pass（对齐 Legado `makeUpRule`）此前把**裸求值器 `env.jsEval`**（只有源变量）交给
        `resolvePlaceholders`，而 `baseUrl`/`book`/`chapter`/`source`/`title`/`$`/`result` **只在
        `bindings()` 里** → `undefined` → 占位符被**静默抹成空串**（语料 82 处 / 14+ 源）。
     ② pre-pass 提前替换后，`splitSourceRule` 再也看不到 `{{}}` → **复合段（Legado `Mode.Regex`）消失**
        → 规则被当 CSS 选择器。**Legado 的 `mode` 是构造期（替换前）定的**，`getString` 对
        `Mode.Regex` 走 `else -> rule`（结果 = **替换后的文本本身**）。
   - **判别口诀**：URL 类字段规则以 `{{` 起头且含 `##` → **必须走规则链**（`##` 是规则语义，
     纯 URL 模板不会带 `##`）。引擎侧 `engine.detail` 的 tocUrl 守卫已按此改。
   - **修法落点**：`analyze.ts` 的 `placeEval/placeEvalSync` + `hasCompositeSegment`（pre-pass 让路）。

0k. **内存爆炸（类R，2026-09-21，已修；「跑着跑着 OOM / 1500+ 章源必崩」首查这里）**
   - **症状**：源详情阶段 `Reached heap limit`（📂书文小说 1500+ 章 / 目录 16 页 → 2GB OOM）。
   - **真因**：`AnalyzeRule.bindings()` 对**每个 JS 段**的 result 都桥接，而 `strWithJsoup` 对字符串
     result **立刻 `parseHtml`**（jsdom 每次 parse **常驻 ~959KB**），`$`/`result` 还各桥一次
     → **~2MB/次求值**（实测 `CSS+JS 两段` 1898KB/次，单段 JS 仅 117KB）。
   - **修法**：`attachJsoupMethods` 支持**惰性元素源**（首次真调 jsoup 方法才 parse，只 parse 一次）
     + `bindings()` 单次桥接 → **1898KB/次 → 3KB/次**；书文小说详情 2GB OOM → **1573 章 / 159MB**。
   - **排查三步**（比写业务探针快一个数量级）：
     ① **二分**（先禁翻页 `tmp/probe-mem.mts <源名> --no-next`）；
     ② **GC 对照**（`--expose-gc`，分别看「循环结束」与「循环后强 GC 两次」的 heap——
        只看前者会把垃圾误判为泄漏）；
     ③ **昂贵原语埋点**：`YUEDU_TRACE_PARSE_HTML=1` 打印 `parseHtml` 调用栈；
        计数用 `parseHtmlStats.count`。
   - **回归锁**：`string-bridge-lazy.test.ts`（锁「惰性」：字符串方法 0 次解析、真调 jsoup 才 1 次）。

0l. **音频/媒体源「播放失败 / 该地址无法播放 / 未取到媒体地址」——先分诊再动手（类BK/类BL，2026-09-26）**
   ⚠️ **同一句用户描述下有两个完全不同的成因，必须先用真浏览器把「有没有地址」与「地址能不能取」分开**：
   ```bash
   APP=http://127.0.0.1:3401 node tmp/probe-audio-220.mjs   # 读 <video>.error.code + /api/proxy 的响应状态
   ```
   - **分支甲「根本没有地址」= 类BK（引擎）**：`content` 返回 `{paragraphs:[]}`、无 `media`。
     首查 **`ruleContent` 是不是空对象/空串** —— 音乐源常把 `ruleToc.chapterUrl` 直接写成 mp3
     （🔊潇社音乐就是）。Legado 权威语义（`WebBook.kt:429-432`）：`contentRule.content` 为空 ⇒
     **不发请求**、直接把 `bookChapter.url` 当正文返回。修：把章节链接（相对地址按 `bookData.tocUrl`
     → `bookSourceUrl` 补绝对）喂进 `extractFromRaw`。回归锁 `empty-content-rule.test.ts`
     （含「不得发正文请求」的请求计数断言）。语料 12 源受益。
   - **分支乙「地址有、取不到」= 类BL（服务端代理）**：`/api/proxy` 回 **502 `UPSTREAM_403`**。
     用「带 `sid` vs 不带 `sid`」两步就能锁定：带 `sid` ⇒ 代理用**源站点 origin** 当 Referer；
     不带 ⇒ 落到**资源自身 origin**。若两者结果不同（403 vs 200），就是 Referer 判据问题。
     **两种相反的防盗链规则都真实存在**（CDN 图床认源站点、媒体 CDN 认自己），所以代理必须做
     **两段阶梯**：显式 `?r=`/源 header 声明 → 权威单次；否则 源站点 origin →(仅 401/403/404)
     资源自身 origin。实现见 `apps/server/src/proxy-referer.ts` + 回归锁 `proxy-referer.test.ts`。
   - **别踩**：音频播放器用的媒体元素是挂在 `document.body` 上的 **`<video>`**（不是 `<audio>`）；
     探针查 `document.querySelector('audio')` 永远是 `null`，会误判成「播放器没起来」。

0m. **「正文/发现页静默空」先看出口那一眼 —— URL 选项的「对象 body」被丢（类BM，2026-09-27，已修）**
   形态：某源**所有章节正文恒 0 段**（2170 章全空、不报错），或发现页恒空。用
   `probe-chain.mts` 跑到出问题的动作，会看到**站点回 4xx**（我们这条是
   `400 {"ret":400,"errMsg":"invalid Request Param"}`）。三步定案：
   ```bash
   # ① 站点有没有问题：把源里写的同一个 URL + 同一个体用 curl 手发
   #    → 200 + 正常信封 ⇒ 站点没问题，别甩站点
   # ② 我们发的是什么：[req] 是引擎侧留痕（体只打 120 字，够看出「整段缺失」）
   YUEDU_DEBUG_DETAIL=1 pnpm exec tsx tmp/probe-chain.mts "源名" "关键词" content
   # ③ 出口那一眼（真的那一份）：全头 + 体前 300 字
   YUEDU_DEBUG_HTTP=1 pnpm exec tsx tmp/probe-chain.mts "源名" "关键词" content
   ```
   根因：`fetchRuleUrl` 里 `typeof reqOpts.body === 'string' ? … : undefined` ⇒
   源的 `,{"method":"POST","body":{…}}`（**对象体**）掉进 `undefined` ⇒ **POST 无体**。
   Legado 权威语义 `UrlOption.getBody()`：非字符串体走 **`JsonUtils.toJson(body)`** 序列化后再发。
   ⚠️ 同一条尾巴在 `core/net/url-prep.ts#toRequest` 里**是对的** —— 引擎这条路径是**另一份重写**，
   两边语义漂移就是这类 bug 的温床。**改任一边都要问「另一边呢」**。
   影响面与统计法：语料 **6 源**（`ruleToc.chapterUrl` 2 / `ruleToc.chapterList` 1 / `ruleBookInfo.tocUrl` 1 /
   `exploreUrl` 2）。★★ **统计语料别用 raw 文本 grep**：`'"body":{'` 会假阳性（148 文件，因为规则本身是
   JSON 字符串），**先把源 `JSON.parse` 再匹配**才是真数（第一遍就被假阳性带偏过）。
   回归锁 `object-body.test.ts` 3 例（体逐字等于源对象 + 补 `application/json` + 选项自定义头 +
   字符串体行为不变）。

0i. **「只有 `##替换##`、没有选择器」的字段规则**（2026-09-20，第四轮，已修）
   - 症状：某字段值**为空**但**不报错**（`ruleSearch.bookUrl`/`coverUrl`/`ruleToc.chapterName` 等），
     下游表现为「详情空 / 目录 0 章 / 正文 0 段」。典型 66书吧：`##href="//m.qidian.com/chapter/(\d+)/0/"##{{ho}}/book/$1/###`。
   - 语义（Legado `AnalyzeRule.kt:343`）：规则体为空 + 有 replaceRegex → **跳过 mode 求值**，
     直接把当前 result（元素/对象）`toString()` 后过替换正则；**元素是 toString = outerHtml**。
   - 判别：规则以 `##` 开头 → 走这条路径；`##a##b` 全局替换、`##a##b###` 只替换首个匹配（不匹配返空串）。
   - 若症状是「首字段全空 + 目录 0」，**先看 bookUrl 类字段是不是这个形态**，再看站点。
0h. **报错自带「出错行」（2026-09-20，第三轮，已落；先说这一条能省掉一半探针）**
   - 求值报错现在分三类都带位置：**语法错**给 `yuedu-rule.js:行 + 原文 + 尖号`；
     **运行期错**给 `<anonymous>:行:列 → eval 源码的出错行原文 + 尖号`（`explainJsError(msg, src, stack?)`）；
     **EngineError** 带 `detail.cause`（内层异常类型 + 6 帧栈，已剔除引擎包装帧）。
   - 入口：接口 `/api/run` 的 `detail.cause` / `tmp/diag-sources.mjs` 的 `cause=` /
     `tmp/probe-chain.mts`。**先看 cause 里的出错行，再决定查什么**，不要一上来就写探针。
   - `EngineError` 的 `input` 是内层 message（已含出错行）；`rule` 是出错字段名。
   - 只有「站点不可达 / 反向代理 502」这类没有内层栈的，才需要走网络探针。
0g. **三处「照 Legado 抄漏了的求值语义」**（2026-09-20，df75b2a，已修；`Invalid or unexpected token` / `undefined` 首查这里）
   - **规则尾巴 `##replace##` 段**：Legado `SourceRule.makeUpMode:820-831` 是**扁平** `split("##")`
     → 求值段 + 替换正则 + 替换文本（+第 4 段=replaceFirst）。我们自加的「括号配平感知」会因
     **正则里的转义括号**（`[\\(\\{（｛【]`）depth 失衡 → 永不切分 → 替换段被当 JS → 语法错。
     症状：detail 全挂且报错只有一句 `Invalid or unexpected token`。修法见 `splitClean`（三重感知 + 兜底回退扁平）。
   - **`{{expr}}` 先判 `isRule`**（Legado `makeUpRule:791-808`）：`@` / `$.` / `$[` / `//` 起头 → 当**规则**求值
     （可带 `@css:`/`@@` 前缀与 `##` 尾巴）；只有真 JS 才 evalJS。语料 21 处（如 `{{@css:.a .b@text||.c@text}}`）。
   - **同名 `var` 遮蔽注入绑定**：脚本里 `var result = []`（哪怕在没走到的分支）会被 V8 提升为
     fn 作用域本地变量 → 遮蔽注入的 `result` → 首行读就 undefined。Rhino 的 `var` 落在作用域对象上、
     不会清空已有属性。**「Legado 能跑、我们报 undefined」先查这类作用域差异，别先怀疑源。**
     修法：eval 前对同名 var 预置 `var x=globalThis["x"]`（L1 + worker 同逻辑）。
   - **定位入口**：报错现在自带「出错行 + 源文本 + 尖号 + 片段」（`core/selector/js-error.ts`），
     直接照那行去 JSON 里搜规则即可；不再需要 `YUEDU_DEBUG_JS_FAIL`（那只在 L1 生效）。
0f. **登录窗口 / 内置浏览器类反馈**（2026-09-20，16a854a，已修；改 `apps/server/src/browser-login.ts` 前必读）
   用户常见说法：「页面还没打开完成操作，浏览器就自动关闭了」「登录页打开是 about:blank」
   「打开时会有多个标签页」「新标签页打开无法传回 cookie」。判据与真因：
   - **窗口自动关**：harvest 的 finally 里关窗 × 前端 5s 轮询 harvest → 开 5 秒就没。
     实测判据：打开后数 `chrome.exe` 进程（12 个）→ 调一次 `POST /login/harvest` → **0 个**。
     **读写与生命周期必须解耦**：harvest 只读，关窗只由显式动作触发。
   - **about:blank**：页面**不能**用命令行 URL 开（`--new-window <url>` 时 CDP 侧 target 停在 about:blank，
     readyState=complete、body 空、cookie 恒 0）→ 必须 `Target.createTarget({url})`；
     且 `Page.navigate` 失败**返回 errorText 而不抛错**，必须检查，否则「接口说成功、页面没动」。
   - **多标签 / 历史窗口自动恢复**：服务重启后 `pageTargetId` 丢 → 要认领 profile 里已有的
     非 about:blank 标签；并用 `prepareProfile()` 关掉 Chromium「恢复上次会话」
     （`exit_type=Normal` + `restore_on_startup=5`，清 `Default/{Current,Last} {Session,Tabs}`、`Default/Sessions/`）。
   - **新标签页（用户日常浏览器）永远传不回 cookie**：cookie 在人家的 profile 里。所有登录页一律走登录窗口。
   - **关窗丢登录态**：profile 必须**持久**（`data/browser-profiles/<id>/`）；`Browser.close()` 后要
     **等进程退出**再 kill，否则硬杀抢在 cookie DB 落盘前。
   - 回归锁：`apps/server/src/__tests__/login-window.test.ts`（本地 HTTP 站点 + 无头 Chromium，11 组断言）。
0e. **前端字段名与引擎契约不匹配 / 正文段落 / POST 表单头 / 登录页**（2026-09-19，用户实测四连）
   - **详情页「只剩书名」**：前端读 `author`/`intro`，契约是 **`subtitle`/`summary`** → 作者/简介永不显示。
     判据：同一份数据在影视详情页正常、书籍详情页缺 → 先比对两边用的字段名。
     修法见 `287bf12`（类型按契约声明 + 别名归一 + 同书按 id「只补不清空」）。
   - **正文多段并成一段**：站点用**省略闭合**的裸 `<p>` 分段（绿柠），我们只认 `</p>`/`<br>`。
     判据：`paragraphs=1` 且章节很长 → 看解密后原文有没有裸块级开标签。
   - **POST 到 worker 路径站点回「字段缺失」**：worker 的 undici `fetch` 字符串体默认 `text/plain`，
     而 L1 的 curl 对 `--data` 自带表单头 → 站点拒。默认头必须放在**共享源码** `net/url-prep.ts`。
     判据：同一源「L1 能跑、服务端（走池）不能」→ 先查请求头差异（`tmp/probe-gn.mts` 会打印）。
   - **`java.ajaxAll`**：Legado 返回**同序 StrResponse 数组**；只在 worker 有、L1 缺 → `ah[0]` 恒 undefined
     → 动态分类静默为空。两路都要有（`new String(body)` 包装，`JSON.parse(res)` 与 `res.body()` 都能用）。
   - **登录页 ✓**：Legado `SourceLoginDialog.kt:785-860` = 收集每个 text/password 行（空串也存）
     + 与已存 loginInfo **合并** + **先落库再跑** `loginUrl + login.apply(this)`；
     按钮行脚本的 `result` = **表单当前值**。关窗会销毁 CDP 会话 → Cookie 必须**窗口期周期回传**。
0d. **jsoup 专有伪类（选择器长尾，类K）**（2026-09-19，e504493，已修）
   - 判据：**列表/章节数静默为 0 或偏少**，且规则里出现 `:contains(` / `:eq(` / `:matches(` / `:has(`。
     jsdom(nwsapi) 对 `:contains(...)` 是**语法接受、恒不匹配**（`li:contains(苹果)` → 0 条不报错）——
     这是「静默空」最典型的来源；`:eq/:gt/:lt/:matches/:containsOwn` 则会抛 `Unknown pseudo-class`。
   - 语义必须照 jsoup 源码（`Evaluator.IndexEquals` 等）：**`:eq/:gt/:lt` = `elementSiblingIndex()`**
     （父下元素兄弟序号，0 基），**不是匹配结果集下标**。判别用例：
     `<div><span/><p>甲</p><p>乙</p></div>` 里 `p:eq(1)` 只命中「甲」。
   - 现成实现：`core/src/selector/jsoup-select.ts`（`selectJsoup/selectJsoupFrom/matchesJsoup`）。
     新增规则求值入口时**必须接到这里**，不要直接 `querySelectorAll`。
   - `:matches` 默认**区分大小写**；Java 内联标志 `(?i)` 需转成 JS flags。
0d2. **jsoup 属性选择器语义（类BP + 类BQ，2026-09-28，已修；`Invalid selector` / `[x~=…]` 恒空首查这里）**
   —— 与 0d 同一族：**Legado 规则是 jsoup 语法，DOM 后端却是标准 CSS（nwsapi）**，两套语义的差值就是缺陷。
   - **类BP：属性值未加引号 → `Invalid selector`（整段规则直接挂，不是静默空）**
     - 症状指纹：`RULE_PARSE: Invalid selector meta[property=og:novel:book_name]`。
       语料形态：`meta[property=og:novel:book_name]@content`（📘哔哩轻小说、📂就去看网）。
     - 真因（上游 jsoup 1.16.2 权威）：`QueryParser.byAttribute()` 对值取 **`cq.remainder()`**
       —— **一路吃到 `]`、原样放行**，只有首尾成对的 `"`/`'` 才 strip；
       标准 CSS 要求值必须是 **CSS 标识符**，`og:novel:book_name` 里的 `:` 直接判非法。
     - 判别（一条断言定性）：
       `assert.throws(() => r.querySelectorAll('meta[property=og:novel:book_name]'), /Invalid selector/)`
       而 `selectJsoup(r, …)` 有值 ⇒ 就是这条。
     - ⚠️ **同一语义有两个入口，别只修一个**：CSS 路径（`css.ts` 里早有 `quoteAttrValues`）
       与 **`@js:` 里的 `doc.select(...)` / Elements 桥**（`analyze.ts` → `selectJsoupFrom`）——
       后者原先**没有**这层保护，所以「CSS 规则能跑、同一选择器写进 `@js:` 就炸」。
     - 修法：`quoteAttrValues` **上收到 `jsoup-select.ts`（唯一实现）**，
       在 `selectJsoup` / `selectJsoupFrom` / `matchesAny` 三个入口统一套用。
   - **类BQ：`[attr~=值]` 被当成 CSS 的「空白分词精确匹配」→ 字段静默空**
     - 症状指纹：字段**静默为空**（封面/简介/标签、`init` 求值后的 meta 全丢），`error` 是 `null`。
     - 真因：jsoup `~=` = `Evaluator.AttributeWithValueMatching` = **`pattern.matcher(attr).find()`**
       （**正则**、区分大小写、**不做 trim**）；CSS `~=` 是「按空白切分后整词相等」
       ⇒ 同一个选择器结果**恒空**。
     - 语料实测：`[property~=category|status|update_time]` 形态 **44 次**；
       `~=` / `!=` 合计 **100 处 / 59 源**，其中 **89 处含正则元字符**。
     - ⚠️ **反向陷阱（必踩）**：给 `~=` 的值补引号会**毁掉正则**（`|` 会被当 CSS 分词）
       ⇒ `quoteAttrValues` **必须跳过 `~=`**。这条不加断言，下一次 refactor 一定会踩回去。
     - 修法：`jsoup-select.ts#parseJsoupAttrOp` 产出 JS 过滤器（`~=` 正则 / `!=` 取反）；
       `needsJsoupFilter` 认 `ATTR_OP_RE = /\[[^\]]*(?:~=|!=)/`；
       `!=` 按上游 `AttributeWithValueNot` 语义**不查 hasAttr**（属性不存在也判「不等」）。
     - 同族实现细节：`=`/`^=`/`$=`/`*=` 走的是 `AttributeKeyPair.normalize`（**trim + 小写**），
       **与 CSS 的区分大小写不同** —— 见 0d3（类BR，量级未测）。
   - **回归锁**：`packages/core/src/__tests__/jsoup-select.test.ts`（类BP 6 例 + 类BQ 5 例，共 26 例；
     断言要写**判别式**的，如「nwsapi 抛错但 selectJsoup 有值」「nwsapi 取 0 条但 selectJsoup 取 1 条」）。
   - **影响面（实测 A/B）**：永久小说同一本书 —— 修前 `cover/summary/tags` 全缺、`meta={}`；修后全部有值。
   - **提交**：类BP `63d1c9a` · 类BQ `2713748` · 文档 `9a782c7` `cc4372a`。
0d3. **类BR（2026-09-28 已量测 → 结论「不动手」；别被「上游语义确实不同」带着去改）**
   - **上游语义差（三层，逐字核实 jsoup 1.16.2 `Normalizer` + `AttributeKeyPair`）**：
     ① 属性名与值都 `lowerCase(trim())`；② 比较用 `equalsIgnoreCase`；③ `=` 会 `attr(key).trim()`，
     `^=`/`$=`/`*=` **不 trim 属性值**（`trimValue=false`，引号字面量只小写不 trim）。
     ⇒ 与 CSS 的「区分大小写」确实不同。**但"语义不同"不等于"语料可观测"**——这就是这一类的教训。
   - **静态量级（`tmp/scan-br-attr-case.mjs`，485 源）**：`=`/`^=`/`$=`/`*=` 共 **834 处**，
     其中**规则值含大写仅 11 处 / 7 源**（1.3%），值需 trim **1 处**。
     ⚠️ 脚本 10-21 已重建（原版被误删且未入库）：同语料重跑 **971 处 / 大写 17 处·7 源**（1.75%），
     值需 trim 仍 **1 处** ⇒ **比例与结论不变**；834/11 是 09-28 原版记录，别再拿它和新数字对比「语料变了」。
   - **逐个实测（决定性）**：候选里最能命中的 2 例都是**源侧过期**，与大小写无关——
     · 起点/66书吧 `p[class^=_searchBookAuthor]`：真实详情页 97KB 里 `searchBook` **命中 0 次**（类名已改）；
     · 求书网 `[property$=Other categories]`：真实页 17KB 里 `describe` / `Other categories` **各 0 次**
       （大小写不敏感搜也是 0；页面实际是 `property="og:novel:category"` 那套）。
   - **文档侧大写确实存在**（实测 qidian 26.2% / qiushu 1.5% 的属性值含大写），但源作者**逐字照抄站点**
     ⇒ 两边大小写天然一致，这也是静态面只有 1.3% 的原因。
   - **为什么不动手**：「完全正确」的修法要把**全部 834 处**（`^=`/`$=`/`*=` 278 + `=` 556）改成 JS 过滤
     ——因为**文档侧的大小写静态不可知**，而 `=` 还要处理 `attr(key).trim()`；换来零个已证实的故障
     ⇒ 收益/风险不成比例。
     **要动手的前提是拿到一个「两边大小写确实不同」的真实源**，而不是「语义上有差异」。
     顺带一条可复用的教训：**上游语义与 CSS 不一致 ≠ 语料可观测** ——
     先把「语料面」和「坏了几处」两个数分开量（本项目 43 处候选 → 实际只 2 源真炸，同理）。
0c0. **类BS —— URL 形状的规则被守卫误判为「纯 URL」⇒ 里面的 `@get:{…}` 不求值（2026-09-28 已修）**
   - **症状指纹**：详情/目录整条失败或 0 章，且**真实请求的 URL 里带着字面量 `@get:{xxx}`**
     （或 `@js:` / `<js>`）。咪咕阅读实测：`…catalogForWap.jsp?cm=0000&bid=@get:{bid}&order=0&…`
   - **一处定案的判据**：`YUEDU_DEBUG_DETAIL=1` 下 `[detail] field:tocUrl out=` **等于规则原文**，
     且 `[url-in] == [url-out]`（插值什么也没改）。
   - **真因**：`engine-legado/src/engine.ts` 的 `tocUrlIsRuleText` 守卫
     `tocUrlRule.includes('##') || !/^(https?:\/\/|\/|\{\{)/.test(tocUrlRule)`
     —— 用「**是否以 `http`/`/`/`{{` 开头**」判定要不要走规则链。但 `@get:{…}` 可以出现在 **URL 中间**
     （`…/list/@get:{id}.html`），而守卫放行后的兜底 `fetchRuleUrl` → `interpUrl`
     **只认 `{{}}`**（`engine.ts:899` 的 `/\{\{[\w\W]*?\}\}/g`）⇒ `@get:{…}` **原样发出**。
   - **上游权威**：`BookInfo.kt:157` `book.tocUrl = analyzeRule.getString(infoRule.tocUrl, isUrl = true)`
     —— **无条件**求值（仅受 `!book.isWebFile` 门控）；`AnalyzeRule.kt:699-730` 用 `evalPattern`
     把规则串里**任意位置**的 `@get:{…}` / `{{…}` 切成 token 求值。
   - **修法（要窄，别扩大）**：给守卫加一项
     `tocUrlNeedsRuleChain = /^(https?:\/\/|\/)/.test(rule) && /@get:\{|@put:\{/.test(rule)`。
     ★★ **两个「刻意不含」都是踩出来的，别顺手加回去**：
     ① **不含 `{{` 起头**的规则 —— 那类交给 `interpUrl` 更稳妥，且
        **纯 URL 走 `getString` 会返回空串**（实测 `https://plain.example.com/list.html` → `''`，
        因为被当 CSS 选择器去匹配）⇒ 这正是守卫存在的理由；
     ② **不含 `<js>` / `@js:`** —— 实测「URL 形状 + `<js>`」走规则链返回**空串**（连目录页都不请求），
        比现状更糟 ⇒ 仍是**未修缺口**（语料 1 源：🎨拷贝漫画（优++），而它搜索阶段本身已 RULE_PARSE）。
   - **回归锁**：`packages/engine-legado/src/__tests__/tocurl-rule-chain.test.ts`（3 通过 + 1 skip）
     —— **必须同时锁住三件事**：① `@get:{bid}` 被替换；② **纯 URL 不得被清空**（反向锁）；
     ③ `{{…}}` 起头的模板行为不变。
   - **验证（修复前后）**：⚡📂️咪咕阅读 详情 `RULE_PARSE@parse`（目录 0）⇒ **目录 2069 章**、
     请求 URL 里 `bid=576873029` 为真实值并正常翻页。⚡📂17k小说 同形态但**搜索阶段已 0 条**（站点侧），无法端到端取证。
   - **语料量级 = 2 源**。⚠️ **口径必须收窄到守卫真正作用的那个字段**：
     同形状的 `searchUrl = https://…?q={{key}}`（**399 源**）走的是**另一条路径、本来就会求值**。
     第一遍没做这步收窄，把影响面算成 **684 处 / 426 源**（35 倍高估）——**先 grep 守卫用在哪几处**再数。
   - **别被源注释里的 `//error:` 带偏**：咪咕的注释里有 `//error:详情失效:RULE_PARSE@parse`
     （该字段**既可能作者自标、也会被源校验追加**，可空），看着像源侧，实际**另有引擎侧原因**。
     `//error:` / `校验失败` 这类标记只是「某次校验没过」，仍要做引擎内复现。
0c1. **类BT —— `@get:{k}` 不回落「按源持久变量」⇒ 同进程能过、服务端跨请求必空（2026-09-28 已修）**
   - **症状指纹**：**探针（搜索+详情同进程）全绿，用户那边却坏**；留痕里 URL 的参数是**空值**
     （`…?bid=&order=0…`），而 `data/kv.json` 的 `source-var:<源id>` 里那个键**明明有值**。
   - **真因**：Legado 里 **`@get:{k}` 与 `java.get(k)` 是同一条链** ——
     `AnalyzeRule.kt:810-812` 的 `regType == getRuleType -> get(ruleParam[index])` 调的就是 `get()`，
     `get()`（`:872-888`）的末环是 **`source?.get(key)`（按源持久变量）**。
     我们只在 `java.get` 那侧做了「顶层未命中 → 翻 `sourceVariable` 袋」的回落，
     而 `@get:{…}`（**整段段 + 复合段片段共 8 处**）**只读顶层** ⇒
     `@put` 当次写进顶层（所以同进程能读到），`persistSourceState` 只把值落进 `sourceVariable` 这个
     **JSON 字符串**；下一个请求的 `variables` 里只有那一个字符串 ⇒ 顶层没有 `k` ⇒ 空串。
   - **修法**：取值链上收为**唯一实现** `core/src/selector/rule-analyzer.ts#getVarValue`，
     `analyze.ts` 的 8 处 + `js.ts` 的 `javaVarGet` 全部改调它。
     **同一条语义链绝不能在两个文件里各写一遍** —— 这一族 bug 全是这么来的。
   - **回归锁**：`packages/core/src/__tests__/get-variable-chain.test.ts`（6/6）。
     ★★ **最强的一条断言是「`@get:{k}` 与 `java.get(k)` 结果必须一致」**（防再次漂移）；
     另外必须造「**变量只在袋里、顶层没有**」的 env 才测得出来（写成写进顶层就测不出，这正是探针漏掉它的原因）。
   - **成对出现（务必一起看）**：本类常与 **0c0 类BS** 同时存在且互相遮蔽 ——
     只修类BS（让 URL 形状规则走规则链）会**暴露出**本类（取到空值），
     只修本类则规则链根本没跑（URL 原样发出）。**实测症状相同、必须两条都修**（⚡📂️咪咕阅读）。
0c. **响应体形态 / 变量作用域 / Java 类桥**（2026-09-19，#77，均已修）
   - **URL 选项 `type` → 响应体是「字节的 hex 串」**（`AnalyzeUrl.kt:443-445`），且在 WebView 之前返回：
     有 type 就**不渲染、不按 charset 解码**，直接 `HexUtil.encodeHexStr(bytes)`；我们要用
     `responseType:'arraybuffer'` 取二进制再 hex。语料 17 源用 `type`（qm/qtqd/jjwx/gycatalog…）。
     症状：正文报 `Cannot read properties of undefined (reading 'data')`（站点「参数错误」的次生现象）。
   - **`java.put`/`java.get` 是跨阶段作用域**（`AnalyzeRule.put/get` :853-888）。我们无状态：
     `put` 必须落**按源持久层**（`javaExtra.putVariable`，与 `@put:{k:v}` 同落点），`get` 未命中回落 `sourceVariable`。
     症状：上一阶段 put 的 headers/bid 在下一阶段读到空 → 请求不带签名字段。
     ⚠️ **L1 与 worker 两条路径都要改**：worker 的 `put/get` 默认只碰 worker 内 `localVars`（不回宿主），
     而含 `java.ajax` 的脚本恰好走 worker —— 只改 L1 会出现「同一份源在不同动作上表现不同」。
     判据：同一脚本在 L1 通过、在服务端（走池）失败 → 先查这条。
   - **Java 类桥 + 路由判 `lib + code`**：桥写在 jsLib、规则代码零字面量时，只判 `code` 会落 worker → 类桩缺 → 静默空。
     症状：`JavaImporter is not defined` / `.getBytes is not a function`（后者是 worker 桩的旧实现）。
   - **内建函数必须逐字对齐上游库**：`hexDecodeToString` = hutool `Base16Codec.decode`（非法字符**抛错**）；
     Node 的 `Buffer.from(s,'hex')` 是静默截断 → 会把「输入不是 hex」伪装成「解出一小段字节」。
0b. **超时类的四个真因**（2026-09-18，#90，均已修）
   - `java.startBrowser` 是 **fire-and-forget**（startActivity）；等渲染的是 `startBrowserAwait`。
     症状：正文 `JS_TIMEOUT`（10s 上限被渲染吃光）。探针：worker 内调 startBrowser 看是否立即返回。
   - worker 硬超时只算**纯计算**（RPC 在飞暂停计时）；死循环仍会被打断。
   - retry：默认 0、仅非 2xx/3xx 重试、**网络异常不重试**（`OkHttpUtils.kt:29-44`）。
     症状：超时耗时精确落在客户端预算边界（40/45/60s）= 服务端没按时答。
   - 行动预算 `EngineContext.deadlineAt`（hub 填）；请求超时 = min(25s, 剩余)。
   - `isNetworkError` 必须认 `code='NETWORK'` 与中文文案，否则网络失败被归成 RULE_PARSE。
1. **JSON 内容绑定的 Java Map 语义**（2026-09-17，点众/聚合书库/中文书城）
   - 症状 `result.get is not a function`；Legado 的 `result` 是 GSON LinkedTreeMap（属性 + Map API 双通）。
   - 修：`core/src/selector/json-map.ts`（宿主 + worker **同一份注入源码**）；方法**非枚举**，
     worker 侧要再挂一次（非枚举属性不随 structuredClone 过去）。
   - 前提：内容要是**对象**（`ruleBookInfo.init` 之类要先求值成对象）→ 探针 `probe-init.mts`。
2. **`,{options}` 尾巴被百分号编码 → method/body 静默丢失**
   - 症状：请求该 POST 却发成 GET（站点 405）；尾巴里出现 `%20body` 这种键。
   - 修：按 `,{` 定位尾巴 → **整体 `decodeURIComponent`** → 宽松解析。
   - 判据：同一现象常与「Map 语义」缺陷叠在一起（405 → 内容不含目标对象 → `result.get` 报错），
     **必须两个都修**。
3. **字符串绑定的「字符串人格」被元素语义污染**（一因三果，最易误判）
   - 症状：章节名/字段值变成 `<html><head></head><body>…</body></html>`；
     源脚本 `JSON.parse(result/src)` 报 `Unexpected token '<', "<html><hea"`。
   - 判据：**同一段 JSON 用 `curl` 拿到的是合法 JSON，但引擎报 `Unexpected token '<'`** → 就是这个。
4. **HTML 分发源包未做实体还原** → `<js>` 标记消失，**整段脚本文本被当 URL 请求**，分类条恒空。
   - 探针：`probe-explore.mts`（开/关 `UNESCAPE=1` 对照）。修在 `compileBookSource`，**窄口径**：
     不动 `jsLib`（`&quot;`→引号会破坏 JS 字符串）、不动 `ruleContent`（可能故意匹配实体）。
5. **DOM 桥接自指 / 陈旧闭包**（腾讯漫画/蛋文库）
   - `Maximum call stack size exceeded`：桥接**就地改写 jsdom 节点**，覆盖原生名后在闭包内调同名原生方法 → 自递归。
   - `.remove()` **静默无效**；`size()` 与 `toArray()` 对同一 DOM 说法不一致（桥接早返回复用旧 `els`）。
   - 规矩：**只挂语料真的用到的名字；绝不覆盖原生成员**；需要调原生能力走**原型链**取实现
     （`nativeProtoMethod`，**必须跳过自有属性**）。
6. **规则求值绑定面不一致** → 静默错值（比报错更难查）
   - 所有求值点必须用同一份 `baseBindings(env, extra)`（`baseUrl`/`book`/`source`，对齐 `AnalyzeUrl.kt:377-394`）。
   - 探针：`tmp/probe-header.mts`；服务日志的 `warnOnce` 留痕。
7. **空值请求头被丢弃 → 签名 API 401**（`cleanHeaders`）
   - 实测：星空小说补回 `AUTHORIZATION`/`reg`/`qm-params` 三个空串头 → 401 变 200。
   - 规矩：**空串是源作者的有意声明，必须原样发送**（Legado 不过滤）；只丢 `null`/`undefined` 字面量。
8. **Rhino / Java 类互操作缺失**（#77）：`JavaImporter is not defined`、
   `(intermediate value).getBytes is not a function`（`Packages.java.lang.String(...).getBytes`）。
   判据：报错指向 `Packages.*` / `Cipher` / `Base64` / `Arrays.copyOfRange` → 需要类桩，不是源的问题。
4. **书名/标题回落链落到 bookUrl** → 「详情页书名变链接」。Legado `BookInfo.kt:68-73`：`name` 为空**不覆盖**已有书名，
   已有书名来自**搜索阶段 payload**（SearchBook）→ 列表 payload 必须带 `name`/`author`（以及 cover 等）。
5. **`@put:{...}` 非标准 JSON**（语料 34 处**全是**无引号键）→ `@get:{k}` 恒为空。
   修在 `core/src/json-loose.ts`；`@put` 落点必须**持久**（跨请求可读）。
6. **`{{<规则>}}` 走 JS 而非规则求值** → `{{$..x}}` 语法错 → 空串。用 `isRuleExpr` 分流；
   `interpUrl` 必须绑 `$`/`result` = 当前内容。
7. **JSONPath `$.[*]` 语义**：jsonpath-plus 当 `$..*` → 节点 ×13 → 目录错 + 内存爆炸。只改**根处** `$.[`。
8. **`,{options}` 解析别用 eval**：JS 字符串吃掉未知转义反斜杠（`\d`→`d`）→ body/headers 静默错。
9. **`source.*` 方法缺失** → 整条规则 `RULE_PARSE: source.xxx is not a function`。高频：
   `getVariable/setVariable/getKey/key/get/put/getLoginInfoMap/getLoginHeader(M|Map)/putLoginHeader`。
10. **jsoup API 面**：`attachJsoupMethods` 是唯一实现（别在别处手抄）；worker 侧同步 + `dom.remove` RPC 回流。
11. **worker 结果不可克隆** → `__yueduSendable` 兜底为字符串；克隆失败要报出**具体键名/方法名**。
12. **详情/目录阶段内容隔离**：`ruleBookInfo.init` 改写的内容不得泄漏到目录阶段（Legado 两阶段独立取内容）。
13. **超时倒挂**：worker 求值超时必须 > 同步 HTTP 超时。
14. **请求面未消费**（部分待做）：`UrlOption` 的 `webView/webJs/bodyJs/js/type/dnsIp/retry` 只被保留、无人读 →
    反爬站与抖动站点恒失败。✅ `body` 的**对象体**已于 2026-09-27 消费（类BM，见 0m）；
    ⚠️ 引擎侧 `fetchRuleUrl` 与 core 侧 `url-prep.ts#toRequest` 是**两份实现**，改一处务必对照另一处。
15. **挑战/反爬**（待做）：站点回 `challenge_url`（如包子漫画（优））需「起浏览器 → 过挑战 → 回写 cookie → 重放」。
16. **AG–AO 九类（2026-09-23，全部「静默失败」型 —— 都不抛错，只靠留痕定位）**
    判据口诀：**「某段结果为 0 / 空，但 `error` 也是 null」→ 先怀疑下面这一族。**
    | 类 | 症状指纹 | 真因（Legado 权威） | 留痕关键词 |
    |---|---|---|---|
    | **AG** | 下一阶段的变量为空（如正文 URL 里 `id=`） | `detail`/`content` 漏调 `persistSourceState`（`@put`/`java.put`/`source.put` 只进内存） | `[put]` 有值但 `data/kv.json` 的 `source-var:` 是 `{}` |
    | **AH** | 脚本 `java.put('k',…)` 后谁也读不到 | `java.put` 读的是 `hooks.javaExtra['putVariable']`，引擎只设了 `env.putVariable` | `[js.put] … persist=undefined` |
    | **AI** | 只有 `java.ajax` 失败、引擎侧请求全正常 | curl `-H 'X:'` = **删头**；空值头必须 `-H "X;"` | 响应 115 字节错误信封 |
    | **AJ** | URL 里出现 JS 源码片段（`%7B%7B%20URL(`） | 切 `,{options}` 尾巴切在**插值之前**（Legado：`analyzeJs→replaceKeyPageJs→analyzeUrl`，且用**首个** `\s*,\s*(?=\{)`） | `[url-in]` == `[url-out]` 且**无 ERR**；`[url-tail]` |
    | **AK** | String 包装内容上的 CSS 规则**恒空**（如 `java.getString('.x@href', src)`） | `isJson` 按 `typeof` 判；Legado `setContent` 是「**先 `toString()` 再判是否是 JSON**」，只有 Node 例外 | 同一规则：原始串有值、String 包装为空 |
    | **AL** | 目录脚本里 `book.name` 是 `undefined` | 目录阶段未把已解析书名回填 `env.bookData.name`（Legado `BookChapterList` 拿到的是 BookInfo 填好的 book） | `[toc] 元素 title 为空被滤掉 \| el={...}` |
    | **AM** | 图片源正文只有**一张**图（占位符） | 懒加载属性按**出现顺序**取；Legado `formatImagePattern` 是 `data-(src\|original\|srcset)` **优先** | 段落里出现全站同一张 `loading.png` |
    | **AN** | 站点 401/Unauthorized，但**登录接口 200** | `source.get/put` 是**独立持久命名空间**（`v_<源key>_<k>`，≠ `getVariable/setVariable`）；`get` 读源字段、`put` 不落盘 ⇒ 源缓存的设备指纹每次重生成 | `[source-kv] 落盘 …` |
    | **AO** | 签名/摘要类字段是**空串**（`sign`、`qm-request-id`、`sign=`） | `Packages.<包>` 未实现走 `nest()` 兜底**静默返回空串** | `[java-bridge] 未实现的 Java 类/成员：Packages.xxx` |
    - **站点侧因果对照**（定案必备）：`tmp/probe-7m-unauth.mts` —— 抓引擎真实请求 → 逐项变量重放
      （本轮用它证明「只去掉 `sign` 头 → 401；带上 → 200」）。同法用于空值头与 String 包装。
    - **修正后的判据**：报「**正文 0**」前**必须打印所取章节的 payload**，确认它不是 `isVolume` 卷条目
      （`tmp/diag-sources.mjs` 曾因固定取 `chs[0]` 把「卷无正文」误报成「正文失败」，挂了 `#113` 两轮）。

## 4. 修复后的固定动作

0. **改动「切分/解析类」逻辑时，必须为「代码块型输入」保留守卫**（2026-09-17 真实回归）：
   `@js:` / `<js>` 模板块里的 `,{`、`}}`、`#` 都可能只是 **JS 源码里的字面量**。
   实测：把 `,{options}` 尾巴切分改成 `lastIndexOf(',{')` 后丢了 `@js:` 守卫 →
   番茄听书 searchUrl（`url + ',{"method":"POST","body":' + …`）被**从字符串中间截断** →
   `Invalid or unexpected token`，搜索 20 → 0。**预切分只对「已是数据」的字符串生效**；
   JS 块要先求值，再对**求值结果**切。
   → 这类「修 A 弄坏 B」只有护栏 diff 能发现，所以第 1 步不可省。
0l. **全量基线出现「成规模回归」时，先判样本有效性（2026-09-21 实战，别急着回滚代码）**
   - **指纹 A：错误类别**。回归主体若是 `NETWORK/DNS/TIMEOUT` 类 → 大概率环境；
     若是 `RULE_PARSE / NULL_DEREF / 语法错` → 才可能是代码。
   - **指纹 B：同源翻转**。`--only <源名> --concurrency 1` 复跑，同一源几分钟内「过↔不过」→
     **非确定性 = 站点/网络**（引擎缺陷会确定性复现）。
   - **指纹 C：与旧基线逐字对照**。把「看起来像代码问题」的每条错误去旧基线里搜——
     若旧基线里一模一样，则**不是本轮回归**（实测 8 条里 7 条是既有的）。
   - **指纹 D：本机 DNS**。`nslookup <域名>` 返回空地址（`::`）→ 环境降级。
   - **纪律**：**跑基线期间是静默期**——探针、`diag-sources`、`probe-chain`、构建、测试全部禁止，
     它们都吃网络/DNS。实测踩过一次：并行跑探针 → DNS 类错误 24→197、段级回归 561、整轮作废。
   - 处理：标为「无效样本」保留（写明指纹），换 tag **干净重跑**；重跑仍成规模 DNS 失败 → 判环境事实。

0m. **旧代码 A/B：判定「是不是本轮改出来的」最快的一招（2026-09-21 实战）**
   单并发复跑仍失败、想确认是否本轮引入时，**不用重建 bundle**，直接切源码跑进程内探针：
   ```bash
   git checkout <本轮的父提交> -- packages/core/src packages/engine-legado/src
   pnpm exec tsx tmp/probe-chain.mts <源名> <关键词> content   # 旧代码结果
   git checkout <本轮提交>  -- packages/core/src packages/engine-legado/src   # 立刻恢复
   ```
   逐字对比两端输出（`【正文】/media/cause`）。实测用它一次排除了唯一可疑项
   （`枫叶音乐盒` 的 `rpc result exceeds SAB`：新旧代码都出同样的 `media`，
   说明是 worker 桥 4MB 上限被媒体体触发，与本轮无关）。
   ⚠️ 切源码后**一定恢复**并 `git status` 复核；跑的是进程内探针（不碰 3000 服务）。
   ⚠️ 已知既有上限：`worker-pool.ts` 的 `SAB_SIZE = 4MB` —— 媒体源 `java.get(音视频URL)`
   返回完整媒体体时会报 `rpc result exceeds SAB`（记账项，见任务 #105）。

0n. **跑批量任务：必须限流 + 静默 + 可复核（类T，2026-09-21 用户实测后固化）**
   - **症状**：跑全量基线时「占满网络 → **同局域网其它设备断网/卡死**」，键盘部分按键也失效。
   - **真因三条**（已修）：① 网络层是裸 `fetch()`（无 Agent/连接上限/并发上限 → socket 无上限，
     **NAT/连接表被打满**，这才是打挂同局域网设备的机制）；② 目录多页 `Promise.all` 无界扇出；
     ③ 音视频源 `java.get(媒体URL)` **整包下载**（数十 MB）。**键盘失效不是本仓库代码**
     （全仓无任何键盘钩子，也没有开过浏览器窗口）——是机器级资源饥饿 + 事件循环被同步调用阻塞。
   - **护栏**（要设在**服务端**启动命令上，不是基线脚本上）：
     `YUEDU_NET_MAX_CONCURRENT=6`（全局在飞）· `YUEDU_NET_MAX_PER_HOST=2` ·
     `YUEDU_NET_LINK_MBPS=100`（带宽取 **30%** = 3.75MB/s）· `YUEDU_NET_MAX_BODY_MB=8`（超限截断+留痕）。
   - **标准姿势**：`curl "localhost:3000/api/diag?reset=1"` → `node scripts/baseline.mjs --concurrency 3
     --quiet --tag <日期> > tmp/<日期>.log 2>&1 &` → 跑完 `curl localhost:3000/api/diag` 读
     **峰值在飞/累计字节/截断次数/限速等待/阻塞点**。
   - ⚠️ 跑批量期间**禁止并发其它网络请求**（探针也不行）；`Thread.sleep` 在主线程已被限到 200ms。

0o. **全量基线出现「大面积连接超时」：先判本机侧（post8 实战，2026-09-21）**
   - **指纹**：失败源 `totalMs` **精确堆在 10s**（= undici `connectTimeout` 默认值）且跨**几十上百个主机**
     ⇒ 本机侧，不是站点侧。堆在 60s 则是我们自己的整请求超时（连上了没返回）。
   - **三步判**：① 主机离散度（跨多主机=本机）；② DNS 负载探针 `tmp/probe-dns-load.mjs`
     （实测 200 并发 p95 仅 509ms → DNS 不是主因；若达秒级才是 DNS）；
     ③ 真回归样本在**限流实例**下复跑（实测 0/24 → 22/24）。
   - **⚠️ 代理陷阱**：本机有 `http_proxy` 时 **curl 走代理、Node 的 fetch 直连** ——
     **「curl 能通」不能证明「引擎能通」**（反之亦然）。判可达性必须对齐代理；
     `/api/diag` 的 `env.proxyMismatch=true` 就是这个状态。DNS 污染（解析到 Facebook/Twitter IP）
     的主机属**真不可达**（经代理也 502），不要记成回归。
   - **机制**：无界并发打满**本机连接能力（NAT/端口表）** → 合法连接也建不起来 → 10s 超时。
     **限速解决不了它，必须同时限连接数**（用户报告「局域网其它设备卡死」同因）。
   - **一眼判工具**：`curl -s localhost:3000/api/diag | python -m json.tool` 看
     `guard / env / net`（`net.errConnectTimeout` 等分类计数 + `retries/retryRecovered`）；
     跑完一轮基线也会自动打印这几行。
   - **已有的自愈手段**：幂等请求（GET/HEAD）在**连接阶段瞬时失败**时会自动重试一次
     （`YUEDU_NET_RETRY`，默认 1；抖动退避；**不重试 POST/ENOTFOUND/证书错/自身 abort**）。
   - **实测闭环（照这个顺序做就能一次定案）**：① 指纹（10s/跨 200+ 主机）→ ② 真回归集
     （旧基线通过 → 新基线失败）→ ③ DNS 探针 + 三路对照（含代理对齐）→
     ④ 真回归集在**限流实例**下复跑（`0/24 → 22/24`）→ ⑤ 加固后重跑全量并用
     `/api/diag` 读数收口：实测 **连接超时 200 → 11（↓95%）**、`--diff` **转好 56 / 回归 12**、
     **12 处全部定性**（6 完全恢复 + 2 部分恢复 + 3 本机 DNS 返回空地址 + 1 已知 worker SAB 上限）、
     且**每段通过数都超过修复前基线**（search 320→359 / detail 304→347 / toc 264→304 / content 229→234）。

0p. **「详情整条失败/静默空」首查：字段级隔离 + 源级 cache（2026-09-21）**
   - **症状**：详情页书名/封面明明在页面上，但详情**整条失败**（或 title 空、目录 0）。
   - **查一：是否某个字段规则抛错拖垮整条详情**。Legado `BookInfo.kt:84-152` 只把
     **kind / wordCount / lastChapter / intro / coverUrl** 各自 try/catch；`name`/`author`/`init` **不包**。
     我们已按此实现（引擎 `detail()` 里的 `field()` 包装）——若仍整条失败，去看是不是 `name`/`author`
     或 `init` 抛的（那**应当**失败，属源规则写错）。
   - **查二：目录 0 章且规则里出现 `cache.get/put`** → 源级 cache 跨阶段依赖。Legado 的 `cache`
     是可按源持久化的（`CacheManager`）；我们 L1 是**每 evaluator 一个 Map**、worker 是**每次调用一个 Map**
     ⇒ 详情 `init` 里 `cache.put` 的键，目录阶段 `cache.get` 读不到（🎨快看漫画正是此形态：
     `init` put `kkmh` → `chapterList` 里 `java.setContent(cache.get('kkmh'))`）。
   - **查三：探针自身**。`tmp/probe-chain.mts` 的 `show()` 曾因 `JSON.stringify(undefined).slice()` 抛错，
     被误读成"详情抛错"——**报错没有规则片段（没有"运行期 x:y"）时，先怀疑宿主/探针代码**。

0q. **「详情通了但目录 0 章 / 列表静默空」三段排查（2026-09-22 定式，照这个顺序走）**
   - **查一：跨阶段 `cache` 用了吗？** 源里出现 `cache.put/get/putMemory/getFromMemory` 且
     **put 与 get 不在同一次请求**（典型：`ruleBookInfo.init` put，`ruleToc` get）→ 必须是**按源持久**的 cache。
     Legado = `CacheManager`（`AnalyzeRule.kt:897`）：两层（内存 LruCache + DB）、`saveTime` **单位秒**、
     `0`=不过期且进内存、**未命中返 `null`**、`delete` 三处全删。我们已实现
     （持久层 `__srcCache` 走 storage、内存层 `__memCache` 进程内；L1 与 worker 共用 `makeCacheOps`）。
     自检：探针里读 `variables.get('__srcCache')`，看 put 的键在不在。
   - **查二：`java.getElements('$.data[*]…')` 之类取列表的返回是不是数组？**
     用 `Array.isArray(x)` / `x.size()` 直接验。若 `size()` 为 0 却是「非空对象数组」被清空 →
     `bridgeDom` 的老毛病（对非 DOM 节点的数组一律 `bridgeList([])`）。Legado 的 `Mode.Json ->
     getAnalyzeByJSonPath(result).getList(rule)`（`AnalyzeRule.kt:440`）是**原样**交给脚本。已修。
   - **查三：这个脚本走 L1 还是 worker？两条路径结果一致吗？**
     这是发现「worker 缺实现」类缺陷的唯一可靠手法：`tmp/probe-chain.mts` 的 sandbox 是假桩（→L1），
     `tmp/diag-sources.mjs` 走服务端真池（→worker）。**同一份源同一次请求、两条路径结果不同 ⇒ 缺陷在实现面**。
     已定案一例：`java.setContent/getElements/getElement/getStringList` 在 `WORKER_SRC`/`hostRpc` 里
     **根本没有**（落到「未实现→空串」兜底）→ 现由 `JAVA_RULE_API_RE` 强制留 L1（RPC 化挂账 #108）。
     ⚠️ 语料里 **32 个源**用这 4 个 API。
   - **最快的定案手段是进程内分层复现**（`tmp/probe-jsonpath.mts` 是模板）：
     `createJsEvaluator({variables, javaExtra})` + `new AnalyzeRule(env)`，然后逐层喂不同输入
     （字符串 vs 对象、有/无 mContent），一次就能把「实例错位 / 桥接清空 / 路由错误」三类猜测分开。
     **不要一上来就跑端到端探针**。

0r. **改代码时的两条硬约束（都是踩过的）**
   - ⚠️ **一次 patch 脚本写多个锚点，任一断言失败会让整次改动静默丢失**（写盘语句在最后一行）。
     已发生过一次：`bridgeDom` 的修复"打印 OK"但没落盘，多花了一轮排查。
     → **改完必须用探针复验行为**，不能只看脚本打印的 OK；重要改动一次只改一处、立刻验。
   - 探针自身的 bug 会污染归因：已踩过 `JSON.stringify(undefined).slice()`（被误读成"详情抛错"）
     与漏逗号的语法错（被误读成"setContent 没生效"）。
     **报错里没有规则片段（没有"运行期 x:y"）时，先怀疑探针/宿主代码。**

0s. **worker 报 `rpc result exceeds SAB` / 大结果回不来（2026-09-22 已修，勿再当"站点问题"）**
   - 成因：worker↔宿主的同步 RPC 只有**一块固定 4MB 的 SAB**（worker 用 `Atomics.wait` 阻塞等宿主回填）。
     媒体源正文 `var resp = java.get(url, headers)`（音频 body > 4MB）必踩。
   - **正确方案 = 同一块 SAB 分片**（已实现）：`status=2` 进分片模式，`i32[3]` 做握手位；
     宿主是主线程不能 `Atomics.wait`，用 **`Atomics.waitAsync`** 异步等 worker 消费完一片。
   - ⚠️ **「动态新建 SAB 通道」不可行**：worker 此刻正卡在 `Atomics.wait` 里（**阻塞态没有事件循环**），
     宿主 `postMessage` 过去的新 SAB 它**收不到**。别走回头路。
   - 硬上限 `YUEDU_WORKER_SAB_MAX_MB`（默认 256MB）；小结果仍走单片路径。
   - 依赖 `Atomics.waitAsync` 的类型 → `tsconfig.base.json` 的 lib 需 `ES2024`（Node 22 运行时本就具备）。

0t. **`tmp/probe-chain.mts` 的 `WORKER=1` 开关（本轮工具化，排查每个源都该用）**
   - 默认：sandbox 是假桩 → **强制 L1**；`WORKER=1`：**真 worker 池 = 服务端同路径**。
   - 用法：`WORKER=1 pnpm exec tsx tmp/probe-chain.mts <源名> <关键词> detail`
   - **两条路径必须都跑**：已定案过「L1 正常 26 章 / worker 0 章」（`java.setContent/getElements` worker 侧无实现）。
     只跑一条会把「实现面缺陷」误判成「站点问题」。
   - ★★ **还有第三个维度，别漏：`probe-chain` 是「搜索+详情同一个进程、同一个 variables」，
     而服务端是两次独立 `/api/run`（每次新建 variables，只从存储恢复 `sourceVariable` 字符串）。**
     2026-09-28 实测代价：`#111` 咪咕阅读在 L1/worker **两种路径下都是 2069 章、全绿**，
     而走服务端两次请求 **`out=…&bid=&order=0…` / 0 章**（缺陷**类BT**）。
     ⇒ **凡涉及 `@put`/`@get`/`java.put`/`java.get`/`cache`/`source.put` 这类「跨阶段变量」的源，
     必须用「两次独立 `/api/run`」或「重启过的服务端实例」验，探针跑绿不算数。**
     一句话判据：**你的探针里 search 和 detail 是不是同一个 `ctx.variables`？是 ⇒ 这条链没被验到。**
   - 探针还会打印引擎 trace 尾部 —— 但 ⚠️ trace 是 **stage 级**（search/detail 粒度），
     查「某个字段为什么空」不够用，需要**字段级**留痕（`YUEDU_DEBUG_DETAIL`，见 #110）。

0t2. **「这个脚本到底进了 worker 还是留在 L1」——用 `YUEDU_DEBUG_HYBRID=1` 直接问引擎，别推断**
   - 每求值一次打一行：`[hybrid] worker dom=false http=true keys=[…]` 或
     `[hybrid] L1 … 不可克隆=[result:object]` ⇒ **一行定案**，比猜「是不是 Java 桥命中」可靠。
   - 服务端用法：`YUEDU_DEBUG_HYBRID=1 node apps/desktop/server-bundle.mjs`，再打 `/api/run`。
   - ★ **回 L1 有四类原因，逐类区分**（2026-09-29 用 Linpx 定案，`#158`）：
     ① `needsJavaBridgeL1`（`JavaImporter`/`Packages.*`/`Bitmap*`/`Canvas`）—— 注意
        `Packages.java.lang.{Thread,System}` **已放行**（语义逐成员核对过），别的命名空间仍留 L1；
     ② 脚本里有 `document.…`（只有宿主有 jsdom）；
     ③ 脚本**写实体**（`book.bookUrl = …`）—— `js.ts` 的**刻意安全守卫**（worker 里写实体
        经 JSON 回流会丢写）。★ **这不是缺陷，别去「修」它**；
     ④ `result` 绑定是**元素包装**（非 `String` 实例）⇒ `isCloneable` 判否。
   - ★★ **推论（很重要）**：一个源里有**任何**一个脚本留 L1，只要它含 `java.ajax`，
     就仍然依赖 L1 的同步 HTTP（`execFileSync('curl')`）⇒「这个源已不再依赖 curl」
     **必须用上面那行留痕来证**，不能靠「判定谓词改过了」推断。

0u. **排查顺序定式（本轮验证最省时间）：外部证据 → 单元复现 → 引擎路径**
   - 例（灯读文学）：① 直接抓站点/CDN 看结构（**外部证据**：顶层键已变，源规则过期）→
     ② 单元复现 `{{$.book_info.id}}`（证明引擎求值没问题）→ ③ 剩下的必然在**流程中间态**（init 的返回值传递）。
   - 别一上来就端到端跑源 —— 那会把三类原因混在一起。

0v. **`YUEDU_DEBUG_DETAIL=1` —— 排查「详情静默空 / 字段空」的标准起手式（2026-09-22 新增）**
   - 引擎 `ctx.trace` 只有 **stage 级**（detail 一条），查「某个字段为什么空」不够用。这个开关给出**字段级**留痕：
     ```
     [detail] <源尾24> init: rule=… raw=object/65 ⇒ out=…
     [detail] <源尾24> init:段1(isUrl=true/false) …     # 复合规则分段
     [detail] <源尾24> init:段2看到的result …          # 段2 的 result 到底是什么
     [detail] <源尾24> field:kind / tocUrl: …          # 每字段 rule → output
     [ajax]    GET <url> | hdr=[…]                     # worker 路径 java.ajax（RPC 回宿主）
     [ajax:L1] GET <url> | hdr=[…]                     # L1 路径同步 HTTP（curl）
     ```
   - **`raw=<typeof>/<长度>` 是最关键的一列**：`object` 而非 `string` 往往就是病根
     （已定案：`ruleBookInfo.init` 返回 `StrResponse`（String 包装）时**必须字符串化**再 `setContent`，
     否则后续 `$.xxx` 全空 —— 缺陷类Y）。
   - **两条 `[ajax*]` 覆盖 L1 与 worker 两条 HTTP 路径**：worker 的 `java.ajax` 走全局 fetch，
     不经过引擎 `ctx.http`，此前外层日志**完全看不到**它发了什么。
   - 配合 `YUEDU_DEBUG_HYBRID=1` 看**每段脚本走 L1 还是 worker**（`不可克隆=[$:object result:object]` 即 L1 回落）。
   - 用法：`YUEDU_DEBUG_DETAIL=1 WORKER=1 pnpm exec tsx tmp/probe-chain.mts <源> <词> detail`

0w. **「以前好的、现在坏了」= 回归 —— 必须按回归流程走（2026-09-22 血泪）**
   - ⚠️ **不要只看「与最新基线一致」就判无回归**：基线本身可能就是坏的。
     实测教训：绿柠小说在 `post8c` 里 `toc=None`，我据此说"一致、零回归"，
     但用户指出 **post7 时目录/正文都正常** → 拉基线比对后确认回归区间是 **post7 → post8c**。
   - 定式：① 拿到用户口述的"好"的时间点 → ② 拉**多轮**基线对比（`data/baseline/*.json`，
     看 `search/detail/toc/content` 四段的 `ok`）→ ③ 锁定回归区间 → ④ 再定位根因。
   - **现象与根因的跨度可以很大**：已定案一例 —— 「目录 0 章」的根因是
     **「搜索字段的 URL 选项被截断」**（`absolutize` 只取第一行 ⇒ 跨行的 `,{body,method}`
     被截成 `,{` ⇒ 详情请求退化成 GET ⇒ 全部字段空 ⇒ `bid` 空）。逐层用探针固定中间态才能一次到底。

0x. **请求面三查：脚本可见的 baseUrl / POST 表单体 / 段间 JSON 文档（2026-09-22 定式）**
   - **查一：脚本拿到的 `baseUrl` 是「原始串」还是「百分号编码后的串」？**
     源常用 `baseUrl` 里的参数（章节名/书名）**算签名**。Legado 给脚本的是 `AnalyzeUrl.url`
     （编码只发生在 OkHttp 出站层），所以必须传**未编码**串。实测（宜搜小说正文空）：
     原始名算签名 → 200/16628 字节；编码名算 → `{"errorlog":"非法身份"}`。
     引擎侧已修：`fetchRuleUrl` 返回 `scriptUrl`，`baseUrl`/`setContent` 第二参/目录 base/换页 base 全用它。
   - **查二：POST 体的 `+` 有没有被 form 语义吃掉？**
     base64 密文放 `secret_content=<base64>` 时，`+` 在 `x-www-form-urlencoded` 下解成空格 ⇒ 密文损坏
     ⇒ 站点回「缺少参数/解密失败」。Legado `AnalyzeUrl.kt:284-289`：POST 且体**非 JSON/XML** 且
     **源未显式设 Content-Type** 时逐字段 `URLEncoder.encode`（空格→`+`，`-._*` 不编码；
     已编码段原样保留）。实现唯一份：`core/src/net/form-body.ts`（L1 `syncHttp` / worker 宿主
     `hostRpc('http')` / 引擎三处共用）。
     ⚠️ **陷阱**：若在 `url-prep.ts`（共享源码串）里补默认 Content-Type，出口就**分不清**「源显式声明」
     与「我们自动补的」—— 而编码判据正是「源没显式声明」→ 编码被静默跳过。**默认头必须在出口补。**
   - **查三：复合规则的段间文档归一了吗？**
     形态：`<js>…返回 JSON…</js>$.content` 或 `<js>…</js>
$[*]`。段 1 的返回值常见两种「不是对象」：
     JSON **字符串**、以及 `java.ajax` 的 **`StrResponse`（`new String(body)+方法`，`typeof` 为 object）**。
     两者都必须先解析成对象，否则 JSONPath **恒空**。对齐 `AnalyzeByJSonPath.kt:18-22`。
     自检：引擎内探针直接 `JSON.stringify({isArr: Array.isArray(x), len: x.length})`。

0y. **怀疑「目录/正文条数不对」时的决定性对照（2026-09-22）**
   - 先看**文档自报**的字段（如 `totalChapterNum` / `lastChapterName` / 字数）是否与我们的结果一致；
   - 再把**上界放开**重拉一次：例如把 `tocUrl` 的 `chapterNum` 改成一个很大的数（`9999`）。
     实测（点众阅读首分类首本书）：改 9999 后**仍返回 10 章**，且书自报「完本/短篇/共10章/1.4万字」
     ⇒ **目录是对的，用户的怀疑不成立**。不要凭「看起来太少」下结论。

0z. **跑探针前先确认「用户实际走的是哪个 action」（2026-09-22 血泪）**
   - 点众「发现页分类取不到内容」的真因是**我的探针把 action 写成 `home`**，而 Web UI 用 `category`
     （`apps/web/src/stores/discover.ts`：`b.active ? 'category' : 'home'`）。
     `home` **根本不会请求分类 URL** —— 服务端 `[req]` 留痕里查不到 `client/1110` 就是铁证。
   - 定式：**先在 UI 代码里找到真实调用形态（action + payload 构造），再照抄到探针里**；
     不要凭名字猜。探针的调用形态错了，会把「探针没发请求」误判成「站点不给数据」。

0A. **对称加密：DES/DESede 在 node 里的正确打开方式（2026-09-22）**
   - node(OpenSSL 3) **默认禁用单 DES**（legacy provider），openssl CLI 同样拒绝；
     但 Legado 走 hutool 通用工厂，`DES/…`、`DESede/…` 都能用（语料里 7 个源在用）。
   - **零依赖解法：`DES(K) ≡ 3DES(K,K,K)`**（EDE 等密钥退化）→ 用 `des-ede3-<mode>` + 密钥重复三次。
     DESede：24 字节 → `des-ede3-<mode>`；16 字节 → `des-ede-<mode>`；**IV 必须 8 字节**（DES 族块长 8）。
   - 解密入口按 hutool `decryptStr` 语义：`SecureUtil.decode` —— **全 hex 按 hex、否则按 base64**
     （固定 base64 会让传 hex 密文的源解不出）。
   - 独立参照：`printf ... | openssl enc -des-ede3-cbc -K <K||K||K> -iv <8字节> -nopad | base64`
     —— 拿它的密文当回归向量，别"自己加密自己解"。

0a. **浏览器/CDP 类排查的三条硬要求**（2026-09-20 实测）：
   ① **每个 CDP 命令都要超时**（`Runtime.evaluate` 在页面加载中**不应答**：立刻调 5s 超时、等 3s 后 13ms）
      —— 没有超时的 WS 助手会让整轮测试静默挂死；
   ② **判定「页面是否到了目标 URL」必须轮询到落地**：导航未提交时 `location.href` 就是 `about:blank`，
      固定 sleep 后采一次样会误报「页面没打开」；
   ③ **测试里起本地 HTTP 服务**要 `server.closeAllConnections?.()` 再 `close()`，否则 Chromium 的
      keep-alive 会让 `close()` 一直等。
   另：判定「是否关窗」不要信 `child.exitCode`，要**探调试端口**（复用/接管的进程可能早已退出）。
0b. **判「站点侧问题」前必须有引擎内复现**（2026-09-19 七猫官方案例）：
   ① 先让引擎自己发出那次请求（L1 的 `java.ajax` 走 curl → 读 `blockSamples()` 的 `kind==='curl'` 埋点拿真实 URL）；
   ② 用**源自身的公式**复算签名（如 header sign 与源内 put 的值逐字符比对）；
   ③ 带全量头/参数**原样重放**同一 URL。
   只有 ②逐字符一致 + ③仍被拒，才可判站点侧（例：七猫 `44010120 验签失败`）。缺任何一步都不算证据。
0b. **基线运行期间禁止跑全量测试/构建**（2026-09-19 实测）：CPU 争抢会把 wall time 抬到客户端预算之上，
   制造成簇的假 TIMEOUT（同一个源上一轮 12.5s 全绿、这一轮 86s）。看到成簇超时先问「当时机器是否在忙」。
0c. **diff 报回归 → 必须单并发复跑定性**（2026-09-18：13 处「由通过变失败」只有 1 处是真回归）：
   `node scripts/baseline.mjs --only "源A,源B" --concurrency 1 --tag recheck`。
   抖动 / 站点限频（63书阁「间隔不得少于 60 秒」）/ JS 挑战页（得间 `var seqid=…`）/ 域名失效都会伪装成回归。
1. **补回归测试**（锁行为）：core `packages/core/src/__tests__/`、引擎 `packages/engine-legado/src/__tests__/`
   （用 `makeCtx()` 桩 HTTP + `makeSrc({over})`；断言**请求头/请求 URL/method/body**这类可观测事实最好用）。
2. `pnpm -r typecheck` + `pnpm -r test`（当前基线 **472 例**（core 234 · legado 159 · facade 31 · maccms 29 · server 1）（含 apps/server 一条浏览器 E2E，~25-40s，无浏览器时自动 skip）；任何下降都要先解释）。
3. 重建 bundle + **重启并核实端口** + 对**同一批源**复测（前/后对照，把数字写进报告）。
4. 回归检查**不受影响的老源**（至少 `51漫画 点众 宜搜 绿柠 全免漫画 磨铁 悦读`）。
5. `git -C "F:/yuedu_PC" add <显式路径>` + 提交（信息写**根因 + 证据 + 实测前后**；从不 `git add -A`）。

## 4.5 媒体播放失败的归因（**浏览器侧原因，node 里永远验不到**）

用户报「播放失败 / 没有声音 / 黑屏 / 点了没反应」时，**不要先怀疑引擎** —— 引擎给出 `media.url`
之后，能不能播完全取决于浏览器。先按这张表分诊：

| 症状（原文） | 真实成因 | 判定方法 |
|---|---|---|
| `The play() request was interrupted by a new load request` | **并发竞态**：一次播放要「解析地址（网络）→ 设 src → `await play()`」，期间用户再点一次 ⇒ 后一次改 src 打断前一次 pending 的 `play()` | 读代码看是否有「请求序号闸门」；没有就必然重现（快速连点两次） |
| `Failed to load because no supported source was found` / `The element has no supported sources` | ① **直链带时效签名且被长期缓存** ⇒ 403/HTML；② 候选取错（排序是启发式）；③ **m3u8 放进了 `<audio>`**（`<audio>` 连 MSE 都挂不上） | ① 同一首歌间隔几分钟解析两次，比地址是否变化（路径里的签名段就是过期时间）；② 问引擎要 `media.alternatives`，看候选是否只有一条 |
| 播放器**根本没出现**（不是报错） | 前端按 `detail.kind` 分流，而该源 `bookSourceType` 与正文形态不一致（如 type=0 文本源正文是 m3u8） | 比较 `detail.kind` 与 `content.media`：**UI 分流必须按内容形态，不能只看 kind**（引擎侧早有这条原则，UI 侧经常漏） |
| 播放器出现但 `readyState=0`、**无任何错误提示** | m3u8 的两个坑（见下） | 跑 `tmp/probe-cors.mjs` |

### m3u8 的两个坑（**`node` 里一个都验不到**）

`node` **没有同源策略、也没有浏览器编解码器**，所以「node fetch 到 200」**不能证明浏览器能播**：

1. **播放列表直连被 CORS 拦**（页内 `fetch` → `Failed to fetch`；而分片/密钥常可直连 200）。
   ⇒ 播放列表**必须**经服务端代理（只有服务端能绕过 CORS）。
2. **Chromium 没有原生 HLS**，裸 `<video src=…m3u8>` 只报 `no supported source`
   （错误信息完全指不到原因）。⇒ 必须 hls.js。

**固定判定链（照做，别跳）**：复制 `tmp/probe-cors.mjs`，用 **CDP 在页面 origin 里**分别 fetch
播放列表 / 分片 / AES 密钥（直连与经代理各一次）→ 按结果决定「谁过代理」。
本仓实测结论：**列表过代理、分片与密钥直连**（分片数量多体积大，全走代理会吃满网络护栏）。

### 取址阶梯（2026-09-26 起的默认策略：能直连就直连）

`hls.js` 的地址按「**0 全直连 → 1 列表走代理 → 2 全走代理**」逐级升级（失败自动升一级）。
为什么不是「一律走代理」：影院链原本全程直连就能播，改成一律代理后，**master 多码率的相对子列表
/相对分片会被解析到代理 URL 下**（`/api/proxy?u=…/2000kb/hls/index.m3u8`）⇒ 报
`levelParsingError`/`fragParsingError`/`fragLoadTimeOut`（三个错是同一个根因）。
判据：`node tmp/probe-hls-sources.mjs <源名>` 看「经代理后的地址行有多少条是相对的」。

**经代理的列表必须重写相对地址**：hls.js 是按「它拿到的列表 URL」解析相对分片的，列表一旦是
`/api/proxy?u=…`，相对分片会被解析成 `/api/proxy?u=…/seg1.ts` 这种垃圾地址。
⇒ 代理回传前把 `#EXT-X-KEY/#EXT-X-MAP/#EXT-X-MEDIA` 的 URI 属性与裸地址行补成绝对
（本仓实现：`apps/server/src/hls.ts`，回归锁 `apps/server/src/__tests__/hls-playlist.test.ts`）。

### 两条容易误判的断言（写探针时必看）

- **hls.js 走 MSE**：`video.src` / `currentSrc` 是 **`blob:`**，**不能**用「src 含 m3u8」判断是否在播。
  判断「真的在播」用 `paused === false && readyState >= 2`（或 `currentTime > 0`）。
- **`currentSrc` 在 Chromium 不会同步清**：`el.removeAttribute('src'); el.load()` 之后
  `currentSrc` 仍是旧字符串（实测 4s 后还在），但 `networkState` 已是 `0`（NETWORK_EMPTY）。
  所以判「媒体已释放」要用 **`networkState === 0`**，只盯 `currentSrc` 会误判成「没释放」。

### 音频浮窗「关闭仍有驻留」的完整清理清单

只 `pause()` 会留下三处驻留（用户能看到「关了还在播」的观感）：

1. 元素仍持有 src 与缓冲 ⇒ 标签页/任务栏继续显示「正在播放」；**必须**
   `removeAttribute('src')` + **`load()`**（无 src 的 `load()` 把元素重置为 NETWORK_EMPTY）。
2. `navigator.mediaSession.metadata` 与各 action handler 还在 ⇒ 系统媒体面板仍显示这首歌；
   要 `metadata = null` + 逐个 `setActionHandler(x, null)`。
3. 播放器 store 里的 `book/tracks/index` 还在 ⇒ 界面「关不掉」；要清空，
   但**先落进度**（续播点不能丢）。

## 4.6 改服务端代码的**交付铁律**（两次踩坑，务必照做）

**「我改了代码」≠「用户运行的程序变了」。** 本仓的部署形态是「前端 dist + 服务端 bundle」，
而用户跑的是**打包产物**（`apps/desktop/server-bundle.mjs`，由 `start-server.bat` 拉起）：

```
改代码 → sh apps/desktop/build-server.sh（重打 bundle）
       → 冒烟验证（起一个临时端口打接口，确认修复生效）
       → **明确告知用户「关掉旧窗口重启」**
```

四步缺一不可。已踩的坑：
- **类BD**：我重打了 bundle 并让用户重启，但用户重启时 **bundle 还是旧的**（我重打发生在更早）
  ⇒ 用户实测「还是不行」，白跑一轮；
- **类BH**：用户说「重启了 sever」仍失败 —— 因为我**还没重打 bundle**（修复只在源码里）。

⇒ 交付**服务端**改动时，必须把「已重打 + 冒烟结论」写进回复里；只改前端时重建 `apps/web/dist` 即可。

**推论：客户端要能对「服务端版本不可控」兜底。** 典型例子（类BG）：播放列表经代理后必须把
**相对地址补成绝对**，否则 `levelParsingError`/`fragParsingError`/`fragLoadTimeOut`。
服务端做了一份重写，但**客户端也做了一份**（`apps/web/src/components/MediaPlayer.vue` 的
`rewriteRelativePlaylist`）—— 于是旧 bundle 也能播。凡「服务端补一步、客户端才能用」的链路，
都值得问一句：**客户端能不能自己补？**

## 4.7 引擎改动的 A/B 端到端复核（**打两份 bundle，只换这一件**）

回归锁只证明「单元层面成立」，**证不到端到端**；而「目标现象消失了」单独看是**假通过**
（换环境、换样本也会消失）。要做一次 **A/B**：**同一组请求、同一份数据、只换 bundle**。

### 打「改动前」的 bundle（不动工作区，可逆）

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
cp packages/engine-legado/src/engine.ts tmp/<dir>/engine.ts.bak   # 先落备份，双保险
cp packages/core/src/contract/types.ts   tmp/<dir>/types.ts.bak
git stash push -m "ab" -- <这次改动的那几个源码文件>
sh apps/desktop/build-server.sh            # ⇒ 打出的就是「改动前」
cp -f apps/desktop/server-bundle.mjs tmp/<dir>/server-bundle-before.mjs
git stash pop                              # 恢复工作区（核对 diff 回来没）
sh apps/desktop/build-server.sh            # ⇒ 恢复成「改动后」
```

### ★★ 两个必踩的坑

1. **「改动前」的 bundle 必须放在 `apps/desktop/` 下跑，不能放 `tmp/`**：
   bundle 用 `createRequire(import.meta.url)` 解析外部文件，jsdom 要的是**同目录的**
   `./xhr-sync-worker.js` ⇒ 放 `tmp/` 直接 `MODULE_NOT_FOUND`（2026-09-30 第一版就栽这）。
   ⇒ 临时 `cp` 成 `apps/desktop/server-bundle-before.mjs` 跑，**跑完立刻删**
   （17MB；留在交付目录会被 `#153` 的部分扫到）。
2. 两份 bundle **各起一个实例、各用各的 `YUEDU_DATA_DIR`**，`YUEDU_KV_FILE` 用**副本**
   （源变量会被回写；共用一份 ⇒ 第二轮跑在已被污染的状态上）。

### 判据必须**三件套**（缺一件就是假通过）

| # | 断言 | 为什么 |
|---|---|---|
| ① | **目标**：只有修复后才出现的现象（如 `tocError` 有值、字段保住） | 这是要证明的 |
| ② | **防空转**：修复前**就通过**的那条路径，修复后**仍通过** | 证明「路径本来是活的」，不是「反正都拿不到」 |
| ③ | **对照**：同一组输入打到「改动前」**仍复现旧形态** | 证明差异**来自这次改动**，而不是环境变了 |

★ 判「兜底 / 失败隔离」类改动再加一条：**留痕次数**（`warnOnce` 每源每进程一次 ⇒
after 恰好 N 次、before **0** 次）。范例见 `tmp/probe-161-toc-isolation.mjs` +
`tmp/r161/ab-{before2,after}-probe.log`（`#161`：5 本系列从 `RULE_PARSE@parse`+字段全空
→ 字段保住 + `tocError` 有值；单篇两轮都通）。

## 5. 挂账（都是类别，不是单个源）

`#76` JSON 绑定的 Java Map 方法（`result.get`）· `#77` Rhino/Java 类互操作
（`JavaImporter` / `Packages.java.lang.String.getBytes` / `android.util.Base64` / `javax.crypto.*`；
七猫[官方]、茄子、星空、七猫四合一本地版）·
`#78` jsdom 每 parse 泄漏 ~1.3MB（OOM 真因，需 DOM 后端分流）·
`#92` 沙箱 eval 页面脚本缺 window/document 环境（腾讯漫画正文非确定性失败）·
`#94` 七猫官方正文 API 站点侧验签变更（44010120，源过时；引擎链路已实证全通）·
`#95` worker 侧 Java 桥补全（消除 #77 的 L1 回落，连带解锁 jsLib+java.ajax 源的并发）·
`#82` **482 源回归护栏**（防「好变坏」，最高优先）· `#83` 站点挑战自动升级浏览器 ·
`#84` UrlOption 全字段消费 · `#85` 空响应体分级报错（`Unexpected end of JSON input`）·
`#86` 目录 0 / 正文静默空的统一归因。

**已修（勿重复报）**：`#77` Java 类桥（JavaImporter/Packages/crypto）+ `type` hex 通道 + 严格 hex + java.put 作用域 ·
`#90` 超时四类（startBrowser 阻塞 / 纯计算预算 / retry 语义 / deadlineAt）·
`#79` 绿柠正文 `JSON.parse(HTML)` → 归因「字符串人格污染」已修 ·
`#80` DOM 桥接自指 · `#81` 求值绑定面 · `#87` 字符串人格 · `#88` HTML 分发源包实体还原。
