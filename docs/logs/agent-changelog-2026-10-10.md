# 2026-10-10（第二十批）：`#228` 本地书「重开后取正文 500」—— 补回归锁 + 判据收敛唯一实现

## 结论先行

`#228` 的**代码早在 2026-10-03 `bb79d78` 就修好了**，但 backlog 一直挂着「⬜ 待办（只登记）」——
是**登记债**。本轮做的是：① 坐实根因链（与 `#217` 同源）；② 补**回归锁**（此前完全没锁）；
③ 顺手把三端点复制粘贴的判据收敛成唯一实现；④ 连带修构建脚本的一个整类缺陷。

## 根因链（当初的疑点是误判）

登记原文写「疑 `it0`/`bookUrl` 在重开路径上算错」—— **不成立**。真实链条：

1. 本地书主键由**前端**算（`loc_book` + NUL + `{"fileName":"x.txt"}`），文件名**只在 payload 里**；
2. **前端契约里没有 `originName`** ⇒ 任何一次 `PUT /api/user/books`（**关浮层时同步进度就是它**）
   都把它**覆盖成 `''`** —— 正好解释「**读缓存能绕过**」（缓存根本不走 content 端点）；
3. 旧代码 `localBookPath(book.originName ?? '')` 抛「文件名越界」，而**那行在 try 之外**
   ⇒ Fastify 兜成**裸 500**（无 JSON 信封 ⇒ 前端 `j?.detail` 取不到，只剩 `Internal Server Error`）。

## 为什么此前「无锁」

`apps/server/src/index.ts` **不导出任何东西**（单体入口，单测 import 不到），而 content/asset/file
三个端点各自内联了同一段「反推 → 拼路径 → 越界 → 存在性」—— 10-03 那次只手工验了一遍，
自动化测试**一条都没有**。症状消失但没锁 ⇒ 下次动这条链路还会 silently 复发。

## 改法

- **新增 `apps/server/src/local-book-file.ts`**：`resolveLocalBookFile`（读取侧唯一入口，
  **契约：对任何输入都不抛**，失败一律 `ok:false` + **410 + 说清原因**）· `localBookFileName`
  （只做反推，供 `asset` **先判格式再取文件**用）· `safeLocalBookName` / `localBookPath`（一并入住）。
  content/asset/file 三端点改为调用它 —— 之前三处复制粘贴，`asset` 的注释还自称「复用同一套逻辑」。
- **新增 `apps/server/src/__tests__/local-book-file.test.ts`（12 条）**：核心是
  「★ 任一组脏输入都不抛」穷举（7 种 book × 12 种 url）+ **A/B 实证**（把反推去掉 ⇒ 5 条 fail，方向正确）。
- **`apps/desktop/patch-bundle.mjs`**：`fs\d?` / `path\d?` / `require\d?` 只认**个位**编号 ——
  新增一个 `import fs from 'node:fs'` 的模块就让 esbuild 编号涨到两位（`fs10.readFileSync`）
  ⇒ 构建以「命中 2/3」失败。已全部改 `\d*`（**对整类生效**，不是给本次打补丁）。

## 验证（全部真跑）

| 项 | 结果 |
|-|-|
| 新回归锁 | **12/12**（A/B：去掉反推 ⇒ **5 fail**） |
| server 全量 | **114/114**（本次无 fail） |
| typecheck @yuedu/server | **0 错** |
| bundle | 重建成功 **3/3**，18.2MB；grep 验新符号 `resolveLocalBookFile` 4 处 / `localBookFileName` 3 处 |
| ★ 端到端（临时实例 3229，**真 bundle** + raw SQL 直改制造最脏数据） | **9/9 PASS** |

端到端明细（raw SQL 把 `originName` 改脏 ⇒ 任何写入端点都没参与）：

| 场景 | 结果 |
|-|-|
| 正常 `originName` | content **200** · file **200** · asset(txt) **400 NOT_EPUB**（对偶不变） |
| ★ `originName=''`（`#228` 症状场景） | content **200** 正常正文（**修复前 = 裸 500**）· file **200** |
| `originName='../evil.txt'` | **410 `LOCAL_FILE_NAME_INVALID` + 原因**（不是 500） |
| `originName='被删掉了.txt'` | **410 `FILE_MISSING`** + 带文件名的 detail |
| 恢复 | **200** |

## 纪律收录

- **修了代码要同步状态** —— 否则 backlog 挂着已修的条目，后人还得重新定位一遍（`#228` 就白花了一轮取证）。
- **`#247` 又一例**：同一判据写三处（content/asset/file），且注释里还自称「复用」。
- **`#312` 延伸**：这次的「锁」不是断言某个返回值，而是断言**契约**（不抛）—— 因为 bug 形态是
  「try 之外的 throw」，只测返回值测不到它。
- **构建脚本的正则别写死编号位数**：esbuild 的重命名编号随 bundle 内容浮动。

改 `apps/server` ⇒ **需重启 3000**。**回主线：`#212` ✅ → `#217` ✅ → `#228` ✅ → 下一步 `#151`。**

---

# 第二十一批：`#151` 站点挑战 · gatekeeper PoW 半（引擎全自动解证）

**起点**：用户报「书源 得间小说 分类名获取失败」。取证 ⇒ 两类挑战、两种性质：

| 站点 | 机制 | 能否全自动 |
|-|-|-|
| 包子漫画（baozimhcn/bzmgcn） | **gatekeeper SHA-256 PoW**：403+`{challenge_url,error:"challenge_required"}` ⇒ 验证页内联 cfg ⇒ PoW 16 位前导零 ⇒ POST verify ⇒ 放行 cookie | ✅ 本轮已接引擎 |
| 得间（wechat.idejian.com） | **腾讯云 WAF**：403 硬拦页（无通路）或 200+TencentCaptcha（appid 2017163193）⇒ `POST /WafCaptcha` 四行体 `ret\nticket\nrandstr\nseqid` | ✗ `ticket/randstr` 天御签发，须弹真 Chromium 滑一次（⬜ 未做） |

**gatekeeper 六步**（探针 `.tmp-228/gk-solver.mjs` ~1s 打通，PoW 5.5千~8.8万次）：
① 业务请求 403+JSON 指引；② GET challenge_url ⇒ `__Host-gk_browser_*` cookie；③ 读内联 cfg；
④ PoW = `SHA-256("gatekeeper-pow-v1:"+challengeId+":"+nonce)` 前导零≥bits，nonce 十进制 "0" 起递增；
⑤ POST verifyUrl `{challenge_id,ticket,nonce}` **必须带 same-origin Origin+Referer**（缺 ⇒ 403
`binding_mismatch`；页面「请允许 Cookie」提示是误导）；⑥ `status:passed` + 放行 cookie ⇒ 重试 200。

## 本轮交付

- **新增 `packages/core/src/net/gatekeeper.ts`** 纯函数三件：`parseGatekeeperGuide`（**从严**：
  恰 403+JSON+body≤512+恰两字段，防误触发）；`parseGatekeeperCfg`（bits<1 或 >24 ⇒ null **拒解**）；
  `solveGatekeeperPow`（上限 2^24）；`leadingZeroBits`（对拍 worker.js：0 字节走满 8 位）。
- **`packages/core/src/net/index.ts` 接线**：`createHttpClient.request` 成功 return 点挂
  `maybeSolveGatekeeper` —— 解证子请求 `fetchOnce` 直连**绕闸门**（解证在 lease 槽位内，
  再 acquire 会自己等自己）；**cookie 桥** = 局部 jar（调用方 Cookie 起底 ⊕ 解证全程 Set-Cookie）
  ⇒ 合并 jar 重试一次 ⇒ 全部 Set-Cookie 并入重试响应 ⇒ 上层 `harvestCookies` 自然回收进源 jar。
  任何失败 `warnOnce('gk:'+host)` 留痕 + **原 403 原样透传不吞**。
- **新增 `packages/core/src/__tests__/gatekeeper.test.ts`（7 条）**，fixture 用真实取证样本。
- 取证专文 `.workbuddy/memory/topics/anti-challenge-151.md`。

## 验证

| 项 | 结果 |
|-|-|
| gatekeeper 单测 | **7/7**（真样本 fixture） |
| 接线冒烟（直 import core） | 首次 403→PoW(1.6万次)→**200「🌈️包子漫画」**986ms；再次 200；对偶：得间 WAF 硬拦**原样透传不吞** |
| core 全量复跑 | 577 ok + 1 条 startBrowser 计时抖动（1081ms 超阈；**隔离复跑 4/4 过** ⇒ 负载假失败） |
| typecheck @yuedu/core | 0 错 |
| server bundle | 重建 3/3（18.2MB）；grep 验 `parseGatekeeperGuide` 3 处 / `maybeSolveGatekeeper` 2 处 / `challenge_required` 1 处 |

## 纪律收录

- **两种拦法漂移**（同站今天 403 硬拦页 / 明天 200+captcha）⇒ 探测判据要**同时认两种**，别只锁当前形态。
- verify 的 binding 是 **Origin/Referer 而非 Cookie** —— 页面提示文案会误导（「请允许 Cookie」）。
- 解证子请求必须绕过闸门并发控制，否则「自己等自己」死锁。

改 core ⇒ **需重启 3000**。**回主线：`#151` ◐（gatekeeper ✅ / 得间滑块 ⬜）；挂账 `#315`/`#316`/`#331`/`#332`/`#354`。**

---

# 第二十二批：`#315` 登录执行流程共享件下沉 core（＋ `#151` 得间半挂起、登记 `#379`）

**用户三项拍板**：① `#151` 得间半**挂起等源修复**（wechat 接口被锁）；② ADD `#379` = 书源
cn.bzmanga.com 正文 `NETWORK@request HTTP 403`（跳转域 cn.dzmanga.com，疑浏览器验证，待取证）；
③ `#315` = `#314` 只下沉了「判据与信息族」，`login()` **主体**仍 legado/rss 各一份。

## 交付：`packages/core/src/login-flow.ts`

| 共享件 | 替代了什么 |
|-|-|
| `loginPlanEarlyResult(plan, noun)` | none/url/config-url 早退（两引擎各一份；「该源/该订阅源」名词参数化） |
| `loginFormGate(fields, {loginAction, hasLoginInfo})` | 「先要表单」闸门（两份；必带 fields 防 `#347` 空对话框） |
| `buildLoginScript(planJs, loginAction)` | `login.apply(this)` 拼脚本（两份；缺函数按上游原句 `Function login not implements!!!`） |
| `needBrowserFromError` / `notAFunctionFromError` | 错误定性正则（**抄了三处**：legado v2 catch / legado v1 catch / rss catch） |

**有意不下沉**（边界注释写明）：v1 结尾 ok 判据两引擎语义确有差异（legado 比 loadLoginHeader
快照 + `__browserUrl` 通路；rss 比 `__loginHeader` 变量与 cookie 串）⇒ 强行统一 = 造第二份真相源；
LoginUiV2 只有 legado 有（rss 语料 0 例，rss 侧「暂不支持」告警保留）。

**接线**：两引擎 login() 早退/闸门/拼脚本/错误定性全部改调 core（`needBrowser` 七猫案例语义
不变——只看错误本身，不扫脚本全文）。legado 里 `Function login not implements` 剩 1 处 = 注释引上游原文。

## 验证

| 项 | 结果 |
|-|-|
| `login-flow.test.ts` 新锁 | **9/9**（含七猫不误报案例、对偶 classifyLoginUrl ⇒ 早退同判据） |
| typecheck core / legado / rss | **0 错**（三包） |
| legado 登录套件隔离复跑 | login 16/16 · login-check 11/11 · login-toast 4/4 · login-v2-flow 6/6 |
| rss login 隔离复跑 | **7/7** |
| A/B | 引擎内旧正则/旧拼脚本 grep **0 处**（只留注释引用） |
| server bundle | 重建 3/3（18.2MB）；`loginPlanEarlyResult`/`loginFormGate`/`needBrowserFromError`/`buildLoginScript` grep 4/4/5/4 处在产物 |

## 纪律收录

- **「抽共享」也要画边界**：骨架判据下沉 ≠ 整个 login() 下沉 —— ok 判据这类「语义确有两态」的
  强行统一，就是把两份真相源合并成一份错的两态判据。
- 正则抄三处的漂移风险是**潜伏的**（本轮收编时三处完全一致，纯属运气）—— 收敛动作要在漂移前做。

改 core ⇒ **需重启 3000**。**回主线：候选 `#316`/`#331`/`#332`/`#354`/`#379`。**

## 第二十三批（2026-10-10）：`#331` putConcurrent · `#379` bzmanga 取证 · `#380` worker 规则桥预置内容

- **`#331`**：`source.putConcurrent(v)` 上游 = `updateConcurrentRate(getKey(), v)`（运行期改限频；backlog 旧注「callBackJs 书架刷新」系误记）。core `updateConcurrentRate`（a/b、纯数字；失败保留记录、成功继承 time/frequency）+ legado/rss 源桩 + worker sourceCall RPC。
- **`#379`**：正文 403 = gatekeeper 已自动解（真引擎 200）；图片失败 = 源站 CDN 全失效（bzcdn 边缘 ECONNREFUSED + bzmh.net ENOTFOUND），等源站；腾讯漫画偶发 window is not defined = 站点风控插页，重试自愈。
- **`#380`**：worker 规则桥缺预置内容 ⇒ `@js:` 不先 setContent 直接 `java.getElements` 恒空（包子漫画（优）正文 0 段）。修：`bindings()` 挂 `__yueduRuleContent`、worker 弹出预置 `ruleState.content`。
- **验证**：新锁 4 条；三包 typecheck 0 错；core 640/640 · legado 219/219 · rss 84/84；bundle 3/3；真引擎 0→17 段 ×2 源。**改 core ⇒ 重启 3000**。回主线：候选 `#316`/`#332`/`#354`。

## 第二十四批（10-10 下午）：`#381` rss jsLib prime + `#382` URL 中缀 `@js:` 全文扫描

- **`#381`**：rss 求值面 jsLib 下载器是 curl 子进程（本机 EBUSY 恒败）⇒ qyyuapi 五源 `Get`/`Reload` 未定义。修：`primeJsLib` 挂 `prepare()` 六入口公共第一步，`ctx.http.request` 异步预下载进 `jsLibCache`（中文路径 encodeURI；失败 warnOnce 留痕）。
- **`#382`**：上游 `AnalyzeUrl.analyzeJs` 用 `JS_PATTERN` **全文扫描**（`Movieffm@js:`…`` 中缀形态触发、JS 结果整体替换、前缀 `@result` 回填）；本仓 `jsPrefixOf` 只认开头 ⇒ 整条被当 URL ⇒ URL 非法。修：core `url-prep.ts` 唯一实现 `applyUrlRuleJs`，rss `buildFeedRequest` 接线、`jsPrefixOf` 删除；legado 引擎同款留 `#383`。
- **`#354` 取证链**：prime 后逐层推进 `Get is not defined` → `JSON.parse('')`（未设源变量，上游同）→ `URL 非法`（#382 暴露）→ 跑进混淆 sortUrl.js 报 getLoginInfoMap of undefined。探针证 worker sourceCall / L1 嵌套 eval 通路均正常 ⇒ 剩余 = 脚本内部登录态依赖（cache_api 共享作用域）+ qyyuapi 本机网络不稳。
- **验证**：新锁 8 条；三包 typecheck 0 错；core 643/643 · rss 89/89；bundle 3/3；真引擎 3234 临时实例取证如上。⚠️ `url-prep.test.ts` CRLF 文件被 heredoc 翻转（numstat 165/139 暴露）⇒ 按原行尾转回。**改 core ⇒ 重启 3000**。回主线：`#354`（引擎面已修，剩登录链路）。

## 第二十五批（10-10 傍晚）：`#384` gatekeeper 跨主机 302 两连坑

- **取证**：主站 `cn.bzmgcn.com` 章节页 = 纯 nginx 302 → 镜像 `cn.cnbzmg.com`，403 指引 JSON 来自镜像。坑① 解证 origin 用原始 URL ⇒ 错主机 binding 失败（warnOnce 按 host 去重 ⇒ 第二次起静默）。坑② **fetch 跨主机重定向剥 Cookie**（fetch 规范）⇒ 解证通过后按原 URL 重试，clearance 全丢 ⇒ 复吃 403（curl -v 抓第二跳请求头实锤）。
- **修**：`maybeSolveGatekeeper` origin 取 `resp.url`；重试直接打 `resp.url || url`（clearance 对镜像签发，直打必通；非重定向行为不变）。
- **验证**：gatekeeper.test.ts 双本地 server 回归锁（跨端口 302 全链）8/8；core typecheck 0；bundle 3/3。真引擎 3236：主站 302 链 ✅ · 镜像 ✅ · 「错撩」新链 50 段 ✅；dzmanga 404 = 站点 slug 静默变更（`#385` 观察，删书重搜即可）。**改 core ⇒ 重启 3000**。回主线：`#354`。
