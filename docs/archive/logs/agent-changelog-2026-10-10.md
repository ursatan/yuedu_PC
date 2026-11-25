# 2026-10-10 变更日志（第二十三批起；前批见 -2）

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
## 第二十六批（2026-10-10）：`#386` 引擎接入系统代理 ✅

- 归因修正：封面 104.26 段直连阻断，浏览器走系统代理可达 ⇒ 引擎接入系统代理。
- core：`net/system-proxy.ts`（applySystemProxy / systemProxyState / validateProxyUrl，4/4 测试，含 CONNECT 隧道 e2e）。
- server：`GET/PUT /api/network-proxy` + `/active` + 启动恢复 + 持久化 `data/network-proxy.json`。
- web：设置页「服务与网络」开关 + 代理地址行（vue-tsc 0；修 import 合并双逗号 TS1003）。
- 冒烟（临时实例 3237）：死端口代理 ⇒ `/api/proxy` 0.004s 快速失败；socks5 400；重启恢复留痕；bundle grep `applySystemProxy` 命中。
- 文档：backlog `#386` ✅ · done-index §AE · project-status。
## 第二十七批（2026-10-10）：`#383` legado URL 中缀 @js: · `#332` 默认 dispatcher 加固 · 结案 3 件

- `#383`：legado `fetchRuleUrl` 判据 `startsWith('@js:')` → core `applyUrlRuleJs`（全文扫描），
  前缀 `@result`/尾巴切序保持；`url-midfix-js.test.ts` 3/3；legado 233/233。
- `#332`：core `net-agent.ts` 默认 dispatcher `Agent({autoSelectFamily:false})`，加载即装；
  用户侧无需 env；`YUEDU_NET_AUTOSELECT_FAMILY=1` 对照；与 `#386` 代理共用接管/还原协议；
  `net-agent.test.ts` 2/2；core 650/650；bundle 3/3。
- 结案：`#151`（得间 WAF 无通路）· `#316`（无 WebDAV 应用）· `#385`（包子 slug 变更）。
- 挂账待拍板：`#354`（登录链路）。

## 第二十八批（`#354` 「登录页选线路 → 返回刷新分类」全链路打通）

- 形态澄清：用户明确「App 端**无需打开浏览器**，只在登录页选线路，返回刷新分类即可」
  ⇒ 表单/源变量型（非弹 Chromium）。现场 = 禁漫天堂 `https___jmcomicui.net`（漫画，`loginUi` v1
  静态行 + button `action` 调 `loginUrl` 脚本函数，函数只 `source.setVariable` 改 base url/shunt）。
- 修 ①（后端）：`hub.login` 原 `return engine.login(rule, req, this.makeContext(id))` 不回写源变量
  内存映射 ⇒ 抽 `syncSourceStateFrom(ctx,sourceId)` **唯一实现**，`run()` 与 `login()` 共用。
- 修 ②（前端）：`DiscoverView` 的 `@changed` 原只 `refreshLoginPlan`（仅刷登录标记）⇒ 新增
  `onLoginChanged()` = 刷标记 + `disc.reloadCategories(kind)`（保留输入态重跑 exploreUrl）。
  `SourceLoginDialog` 成功分支：只改源变量的按钮动作不再显示「✅ 登录成功」，改用源作者 toast 原话。
- 锁：`login.test.ts` ⑭（落盘+跨请求读回+toast，17/17）· `hub.test.ts` `#354`（回写内存映射，29/29）·
  `web/tests/discover-login-refresh.test.ts`（接线+文案，2/2）；**三条均已验修前必红**。
- 全量：legado 222/222 · facade 75/75 · web 398/398 · vue-tsc 0。
- 真机（临时实例 3244，bundle 含 `syncSourceStateFrom`）：`kind=ui`/`needBrowser=false`；
  `setSeaUrl()` ⇒ 刷新分类第 3 项 = `[ https://jmcomic-zzz.org (主线路) 分流1 ]`、category 80 条；
  再切国际线路 ⇒ 分类变 `18comic.ink` ⇒ **两次都跟着变**。

## 第二十九批（`#354` 跟进）：登录界面按 `loginUi` 重排 + 浏览器区分复核

- **浏览器区分（用户问）** —— 三层齐备无缺口：静态分类 `classifyLoginUrl`（`needBrowser` 仅提示位）·
  形态早退 `loginPlanEarlyResult`（`url`/`config-url` ⇒ `action:'browser'`，引擎不跑脚本）·
  运行时兜底 `needBrowserFromError` + `__browserUrl`。实测 485 源：`none 390`/`url 53`/`config-url 1`/`js 5`/`ui 36`。
- **顺手补的真缺口**：前端 `action:'browser'` 原只弹提示不开窗 ⇒ 改为**自动开窗**（对齐上游 `showBrowser`）；
  自动开窗判据收进组件 `props.autoWindow ?? true`，修「两个入口行为不一致」。
- **排版（用户问）** —— 根因 = 前端丢弃 `RowUi.style.layout_flexBasisPercent`（上游 `FlexChildStyle.kt` 小数比例）
  且把 button 抽进独立 `.lg-actions` 等宽平铺，与上游单一 `binding.flexbox` 容器相悖。
  修：新建 `apps/web/src/utils/login-layout.ts` 唯一实现 `loginRowStyle`（×100 落地 `flex-basis` +
  `max-width` 封顶）/ `isLoginRowFull`；`SourceLoginDialog.vue` 改单一 `.lg-flex` 按 `fields` 原序渲染（含 button）。
- **锁**：`web/tests/login-layout.test.ts` 6/6（含真源 20 行分组断言）· `discover-login-refresh.test.ts` 扩至 4/4。
- **真机实测**（CDP，容器 522）：100% / 30%×3 / 25% / 20%×4 与源作者 basis 逐行吻合。
- **验证**：web 406/406 · vue-tsc 0 · check:docs 超标 0。只改前端 ⇒ 重建 dist，无需重启 3000。回主线：`#354`。

## 第三十批（`#387`）：RSS 登录按钮不弹浏览器 + `java.get` 误跟随重定向 + `@js:` 段 `{{}}` 拼值

用户报障（RSS 源 `˃̶͈ ꇴ ˂̶͈`）：「密匙按钮应打开页面拿密钥再填回输入框；现在点 4 个按钮只弹一个登录成功提示」+ `Invalid or unexpected token`。

- **①（引擎）RSS 登录缺「要浏览器」通道**：`makeRssEnv` 只接 `onToast` 没接 `onBrowserOpen`，`login()` 也从不读 `__browserUrl`
  ⇒ `java.startBrowser(url,'密钥')` 既不开窗也不报错（按钮一律落进 `ok = !!loginAction`）。
  修：`env.ts` 接 `onBrowserOpen`（单值槽 + 列表槽，与 legado 同语义）；`login()` 在算 `ok` **之前**判 `__browserUrl` ⇒ 回 `action:'browser'` + url。
  真机 3256：`{action:'my()'}` ⇒ `action:"browser" / url:…/miyao.html / needBrowser:true` ✅
- **②（引擎）`java.get/post` 误跟随重定向**：上游 `JsExtensions.kt:591/618/645` 三个 API 全 `followRedirects(false)`
  （注释「js实现重定向拦截」），`java.ajax` 走 `AnalyzeUrl` 才 `followRedirects(true)`。
  我们一律跟随 ⇒ `TD()` 期望 301 拿 200 → 判「校验失败」+ **把 `{"密钥：":"密钥🔐已清"}` 写进 loginInfo（抹掉用户密钥）**；
  📂m.miduxs / 📂97k.cc 的「JS 拦截 3xx」写法（3 源 / 12 处 `statusCode()`）恒不成立。
  修：`SyncHttpRequest.noRedirect` + worker `redirect:'manual'` + curl 去掉 `-L` + worker→宿主 `http` 分支 → `HttpRequestOptions.redirect`。
  ⚠️ Node/undici 的 `manual` 保留真实 3xx + Location（实测 301）。锁 3/3（子进程站点；`java.ajax` 仍 200 对偶）。
  真机 3256：报错从「语法错」变成运行期 `turn is not defined` —— 即 **TD 已成功** ✅
- **③（源侧，已给出改法）`{{}}` 写在语句位**：`{{expr}}` 是**裸拼**进规则文本；只在字符串字面量里成立（语料 183 处 / 109 源），
  语句位必然非法。`node --check` 逐字复现：报错尖号正落在 **`💔`**。改成裸语句（`TD();setzt();` / `eval(String(source.loginUrl));`）
  后语法错消失 —— 同一作者的 📂alicesw 在 `@js:` 段里正是这么写的。
  引擎侧保留窄加固：JS 源码位求值为**非原始值**（函数/对象）时**不拼**（对齐 Legado `null -> Unit`）。
  ⚠️ 落点是**第一次**拼值 `resolved`（`getElementsInner` 没有 pre-pass；只改 `prepared` 是空转，实测踩过）。锁 4/4。
- 全量：core **657** · legado **223** · rss **90** · facade **75** · typecheck 0。bundle 重建 ⇒ **需重启 3000**。
  顺带清掉 `net-agent.test.ts` 一个未使用 import（既有类型错）。
