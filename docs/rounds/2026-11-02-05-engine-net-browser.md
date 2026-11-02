# 2026-11-02-05 · 引擎/网络/浏览器：Movieffm 外链 JS · Aff 验证窗 · uu书库目录

> 本轮负责三件事：`#708` Movieffm 外链 JS（最高优先）、`#710` Aff 验证浏览器启动失败、
> `#711` uu书库目录只 100 章；另做 `#709` 记账（`#477` 观察口径 / `#686` 结案）。
> 写权限只落在 `packages/**`、`apps/server/**`、`apps/desktop/**`；未动 `apps/web/**`、`data/**`、`docs/live/backlog.md`。

## 结论速览

| 编号 | 现象 | 定性 | 本轮动作 |
|---|---|---|---|
| `#708` | Movieffm 三个外链 JS 引擎侧全超时 | **内核可修**（12s 预算过紧 + HEAD 计入熔断 + 无重试/去重/持久） | 已修 + 5 条回归锁 |
| `#710` | Aff 验证窗「启动失败 / 会话已结束」 | **内核可修**（CDP 连接无重试 + 启动后失败未回收进程 + 错误信息串台） | 已修 |
| `#711` | uu书库目录只 100 章 | **站点侧**（分页接口 AES key/iv 已轮换；源里写死旧 key） | 不改内核，给源侧规则改法 |
| `#709` | `#477` 观察 / `#686` 结案 | 记账 | 仅文档 |

---

## 1. `#708` Movieffm 外链 JS 取不到（`#636`）

### 1.1 服务端实测（不是只看本机 curl）

同一台服务端进程内用 undici 对 `qyyuapi.com` 反复实测，结论：

| 变量 | 结果 |
|---|---|
| HEAD vs GET | **都超时**（不是「HEAD 被挂起」；GET `common.js` 40s 只收到 41601B 就卡死） |
| 带 / 不带浏览器 UA | 耗时无差异（不是 UA 门槛） |
| 带 / 不带 Referer | 无差异（不是 Referer 门槛） |
| HTTP/1.1 vs HTTP/2 | 本机 curl 不支持 `--http2`，但 undici（HTTP/1.1）与浏览器下载件的差异只在**耗时**，不在状态码 |
| 直连 vs `/api/proxy` | 两条路都超时（同一主机 + 同一出口） |
| IPv4 vs IPv6 | IPv6 连接 40s 直接超时；IPv4 能连但**抖动在 12~40s** |
| TLS / JA3 | 关闭/更换 UA 后行为不变 ⇒ 排除指纹风控 |

⇒ 归因：**「响应慢于 12s 预算」+「熔断误伤」**，不是 TLS/JA3，也不是 HEAD 挂起。

### 1.2 链路缺陷（逐条对上用户日志）

| 日志 | 代码侧真因 |
|---|---|
| `[rss] jsLib 预下载异常 … 请求超时（>12000ms）` | `primeJsLib` 走 `ctx.http` 默认 **12s**、**无重试**（上游 `SharedJsScope` 有 20s×3 + 总预算） |
| `[rpc-http] HEAD … 请求超时（>12000ms）` | RSS `http` wrapper **漏传 worker 点名的 `timeout`**，一律落回网络层 12s |
| `[net-guard] 域名熔断：连续 6 次失败 ⇒ 暂停 40s` | `Reload()` 每次先 `java.head` 探 etag，**HEAD 失败也计入熔断**；一次用户操作 home/category 并发 prime ⇒ 6 次超时凑满阈值 |
| `sortUrl … 域名熔断中…还需 33s` | 同上：熔断是**按 host 全局**的，HEAD 探针把后续本可成功的 GET 一起打死 |
| `loginUrl 初始化失败 … 源变量仍为空` | 上一条的连锁结果（脚本没取到 ⇒ 变量没写） |

补充：`primeJsLib` 没有持久层（进程重启即重下）、没有在飞去重（并发重复打同一 URL）、失败无负缓存。

### 1.3 改了什么

| 文件 | 行 | 内容 |
|---|---|---|
| `packages/engine-rss/src/env.ts` | L36-37、L70-86、L126-190 | `primeJsLib` 重写：持久层 `jslib:<md5>` → 5 分钟负缓存 → 在飞去重 → `fetchScriptTextRetry`（**单次 20s / 最多 3 次 / 总预算 45s**，4xx 不重试）→ 成功写内存 + `ctx.storage.set`；失败按 `outcome.failure` 留痕 |
| 同上 | L575-598 | `http` wrapper **透传 worker 点名的 `timeout`**（`min(asked, remain)`），并 `countBreaker: r.method !== 'HEAD'` |
| `packages/core/src/contract/engine.ts` | L147-156 | `HttpRequestOptions.countBreaker?: boolean`（缺省 true） |
| `packages/core/src/net/index.ts` | L1206-1207、L1224-1227 | 成功/失败计数按 `countBreaker !== false` 收口 |
| `packages/engine-legado/src/engine.ts` | L902 | worker `http` wrapper 同样 `countBreaker: r.method !== 'HEAD'` |

**为什么单次给 20s 而不是更小**：实测该主机中位 2~6s、偶发 12~40s；20s 才能覆盖「慢但可成功」的一段，
再小就会把可成功请求判死。总量 45s 由 `SCRIPT_FETCH_POLICY` 统一（worker `java.importScript` 用同一份）。

### 1.4 回归锁

`packages/engine-rss/src/env.test.ts`（4 条）：
- `首次超时第 2 次成功（重试生效）`
- `持久层命中（jslib:<md5>）⇒ 完全不走网络`
- `并发 prime 同一 URL ⇒ 只发一次网络（在飞去重）`
- `失败后 5 分钟内不再重试（负缓存）`

`packages/core/src/__tests__/net-guard.test.ts`（1 条）：
- `countBreaker:false 的 HEAD 超时不触发域名熔断；默认 HEAD 会`

---

## 2. `#710` Aff 验证窗：启动失败 / 会话已结束（`#643a`）

### 2.1 证据（服务端侧）

- 今日 `data/browser-profiles/https___www.asianfanfics.com/DevToolsActivePort` 写入于 **15:20:23**
  ⇒ **浏览器进程启动成功，调试端口已就绪**；
- 15:20:36 / 15:21:22 生成 `Default/Sessions/Tabs_*`、`Session_*`，字符串里只有 **`about:blank` ×2**
  ⇒ **页面从未被创建/导航**；
- `History` 最后访问仍是 **10-28** ⇒ 不是「站点把页面重定向走」；
- 独立探针（`tmp/probe710-browser.ts`）：`spawn 4054ms` / `attach 1284ms` / `evaluate 49ms`
  ⇒ 「启动慢」本身在预算内，真正断点在后半段。

### 2.2 根因（两处串联）

1. **acquire 后的 CDP 建页/导航无重试**：`finishAcquire` 里 `Target.createTarget` / `attachToTarget`
   一次超时就抛；`boot` 的 `catch` 把 `phase` 置 `failed` ⇒ 浮层显示「验证浏览器启动失败」。
2. **失败后不回收这只新进程**：`live.cdp` 仍为 `undefined` ⇒ 输入接口返回
   `VERIFY_INPUT_FAILED`「验证会话已结束或浏览器不可用」——于是用户同时看到两条互相矛盾的提示；
   同时新进程留在桌面上（【无标题】`about:blank`）并占住 profile 单例锁，下一次启动更像「失败」。

### 2.3 改了什么

| 文件 | 行 | 内容 |
|---|---|---|
| `apps/server/src/browser-session.ts` | L289-323 | `CdpClient.connect` 失败**重试一次**（2 × 8s，间隔 600ms，每次新建 WebSocket） |
| 同上 | L499-570 | `spawnBrowser` 新增 `startTimeoutMs`（缺省 10s；验证窗传 15s，硬上限仍是 `max(3×,30s)`）；慢启动告警；**失败时 `child.kill()` + `reapProfileProcesses(2000)`** |
| 同上 | L1204-1288 | `AcquireOptions.startTimeoutMs` 透到 spawn |
| `apps/server/src/verification.ts` | L88-96、L392-465 | `Live` 增加 `bootRunning/bootReused/rebooting`；新增 `resetReady` / `runBoot`（防重入、失败留痕、**新进程才回收**）/ `rebootLive`（失败态点「刷新」= 同 sessionId 重新拉起） |
| 同上 | L499-528 | `bootInto` 分级耗时日志（acquire/attach/navigate/ready）；**`acquire` 不传 `url`**，去掉「acquire 内建页+导航」与 boot 导航的重复；`startTimeoutMs: 15_000` |
| 同上 | L618-670 | `navigateVerification` / `verificationInput` 改为**有界 3s 等待**（不再可能挂 45s）；失败态/无 cdp ⇒ 导航走 `rebootLive`，输入返回 false |
| `apps/server/src/index.ts` | L3400-3412 | 输入失败时把 `meta.error` 的真实原因带进 `message`（前端 `verifyCall` 直接展示） |

### 2.4 判据（什么情况下「必须用户点验证」）

- 站点返回 **挑战页 HTML 且 `isChallengePage` 命中**（CF / GoEdge `Verify Yourself` / DDoS-Guard 等）
  ⇒ 只能由用户在浮层里点；引擎不代点（不伪造 cookie）；
- 浏览器能起来、CDP 能连、页面能导航，但页面 10s 后仍是挑战页 ⇒ 正常，等用户操作；
- 本次两处失败都发生在**页面创建之前**，因此与「站点要求真实指纹」无关——修复后应能看到真实页面。

---

## 3. `#711` uu书库目录只 100 章（`#643b`）

### 3.1 现场实测（移动 UA，服务端直连）

```
GET  https://www.uushuk.com/                     200  len=68600   (+940ms)
GET  https://www.uushuk.com/book/PB48.html       200  len=50084   (+268ms)
     chapter_list 锚点 = 100
     chapter_page maxPage = 3   （<option>1-100 / 101-200 / 201-300）
POST index.php?action=loadChapterPage page=2（源里写死的 key）→ 403 {"code":-1,"msg":"Error","data":[]}
POST 同上（页面动态 JS 里的新 key）                    → 200 data=100 章（第101章…）
POST 同上（新 key）page=3                              → 200 data=10 章（第201章…）
```

### 3.2 根因：站点轮换了分页接口的 AES key/iv（源里写死的是旧值）

- 书页引用了一个 **32 位随机名** 的脚本：
  `/templates/js/snJNoddEEANp51Pbua0uCM2wiHpxyjX3.js`；
- 该脚本内容就是一个 `AESCrypt` 类：

```js
class AESCrypt { constructor(secretKey){ this.secretKey = CryptoJS.enc.Utf8.parse(secretKey);
  this.iv = CryptoJS.enc.Utf8.parse('6664230370647024'); } … }
function chapterPageAjxa(postData){ const crypt = new AESCrypt('N7qXcqP0eUs49eiEd4ESc8IhjxFprlR7'); … }
```

- 源 `ruleToc.chapterList` 里写死的是：`key=I6bWc9iRWbpZsxaWrAqah8XLy7N4Lv4W`、`iv=1337325401748205`
  ⇒ 第 2 页起 403 ⇒ 源脚本 `if(!arr||arr.length===0)break;` **静默**只剩第 1 页的 100 章。
- 书页 HTML 里 **不出现** `loadChapterPage` / 任何 32 位 key ⇒ 不能从书页静态取，只能取那个动态脚本。

### 3.3 顺带证据：站点是 GoEdge WAF（同一 IP 换 UA 才放行）

```
桌面 Chrome UA  → 200  2515B  <title>Verify Yourself</title>（GOEDGE_WAF_CAPTCHA 图片验证码）
Android 移动 UA → 200 68600B  真实首页
无 UA           → 200 68600B  真实首页
```

源 `header` 本身就是 Android 移动 UA ⇒ 书页/正文正常（这也解释了「全链已通」）。
**一旦用户把源 UA 改成桌面 UA，整站会被 WAF 拦成 2.5KB 验证页（HTTP 仍是 200）** —— 不要改。

### 3.4 判定：源侧，不是内核漏翻页

- 本源的 `ruleToc` **没有 `nextTocUrl` 字段**：分页完全由 `chapterList` 那段 JS 自己做（POST 接口）；
- 内核 `nextTocUrl` 语义已对照上游核查（`packages/engine-legado/src/engine.ts` L4345-4398）：
  单 URL 链式追页 / 多 URL 并发（`mapLimited(urls,4)`）、`MAX_TOC_PAGES` 上限、`seen` 去重，**实现完整**；
- 因此不是内核问题，也不需要给内核加「目录翻页」。

### 3.5 源侧改法（把 key/iv 改成从页面动态脚本提取）

只改 `ruleToc.chapterList`，在 `if(maxPage>1&&aid){` 之后、`for` 循环之前插入 4 行；
其余保持原样。整条替换为：

```
@js:(function(){var html=String(result);var aid='';var m=html.match(/articleid\s*=\s*"([^"]+)"/);if(m)aid=m[1];if(!aid){m=String(baseUrl).match(/\/book\/([^.]+)\.html/);if(m)aid=m[1];}var out=[];var seg=html.match(/chapter_list[\s\S]*?<\/ul>/);if(seg){var rr=/<a href="([^"]+)"(?: title="([^"]*)")?>([\s\S]*?)<\/a>/g,mm;while((mm=rr.exec(seg[0]))!==null){var uu=mm[1];if(uu.indexOf('http')!==0)uu='https://www.uushuk.com'+uu;var nm=mm[2]||mm[3].replace(/<[^>]*>/g,'');out.push(JSON.stringify({n:String(nm),u:uu}));}}var maxPage=0;var osg=html.match(/chapter_page[\s\S]*?<\/select>/);if(osg){var oo=/<option value="(\d+)">/g,m3;while((m3=oo.exec(osg[0]))!==null){var vv=parseInt(m3[1],10);if(vv>maxPage)maxPage=vv;}}if(maxPage>1&&aid){var key2='I6bWc9iRWbpZsxaWrAqah8XLy7N4Lv4W';var iv='1337325401748205';var jm=html.match(/<script[^>]+src="([^"]*\/templates\/js\/[A-Za-z0-9]{32}\.js)"/);if(jm){var js0=String(java.ajax(jm[1].indexOf('http')===0?jm[1]:'https://www.uushuk.com'+jm[1])||'');var km=js0.match(/new AESCrypt\('([A-Za-z0-9]{32})'\)/);var im=js0.match(/CryptoJS\.enc\.Utf8\.parse\('([A-Za-z0-9]{16})'\)/);if(km)key2=km[1];if(im)iv=im[1];}var url='https://www.uushuk.com/index.php?action=loadChapterPage';var hd='{"Content-Type":"application/x-www-form-urlencoded","Referer":"https://www.uushuk.com/book/'+aid+'.html"}';var start=(out.length>0)?2:1,page,i;for(page=start;page<=maxPage;page++){var e0=java.aesEncodeToBase64String('{"id":"'+aid+'","page":'+page+'}',key2,'AES/CBC/PKCS5Padding',iv);if(!e0)break;var enc=String(e0).split('+').join('%2B').split('/').join('%2F').split('=').join('%3D');var arr=null;var opt='{"method":"POST","body":"data='+enc+'","headers":{"Referer":"https://www.uushuk.com/book/'+aid+'.html"}}';try{var r1=java.ajax(url+','+opt);if(r1){var a1=JSON.parse(String(r1)).data;if(a1&&a1.length>0)arr=a1;}}catch(e1){}if(!arr){try{var r2=java.post(url,'data='+enc,hd).body();if(r2)arr=JSON.parse(String(r2)).data;}catch(e2){}}if(!arr||arr.length===0)break;for(i=0;i<arr.length;i++){var cu=String(arr[i].chapterurl);if(cu.indexOf('http')!==0)cu='https://www.uushuk.com'+cu;out.push(JSON.stringify({n:String(arr[i].chaptername),u:cu}));}if(arr.length<100)break;}}return out;})()
```

> 提取正则已在真实页面上验证命中：`/templates/js/snJNoddEEANp51Pbua0uCM2wiHpxyjX3.js`
> ⇒ key `N7qXcqP0eUs49eiEd4ESc8IhjxFprlR7` / iv `6664230370647024`，用它加密后 page=2 返回 100 章、page=3 返回 10 章。
> 保留旧 key 作为兜底（站点下次若又轮换，脚本自动跟着页面走）。

**不改 `data/**`**：源规则请你在源管理里改（或自己更新 `sources` 表），本轮只给文本。

---

## 4. `#709` 记账（不改代码）

### `#477`（TTY 之外仍周期卡 5~70s）

- 观察口径不变：**连续 3 天 0 stall 才结案**。
- 本次 `data/stall-report.log` 仍有 stall，且 **2026-10-31 / 11-01 / 11-02 三天都有**
  （11-02 为 `07:02:51Z ~ 07:14:04Z`，即本地 15:02~15:14）。
- 今日这批正是 `#708` 同族：
  `blocks=[{"k":"curl","n":2,"t":20972,"m":20066},{"k":"l1-eval","n":9,"t":12926,"m":4078}]`
  —— `curl` 是外链 JS 的 20s 同步取数，`l1-eval` 是等它的规则求值。
- 结论：**未达成结案条件，继续观察**。本轮修复只能消掉「6 次超时 ⇒ 40s 全局熔断」的放大效应，
  外链主机本身 20s 级别的等待仍会产生一条 stall 记录。

### `#686`（无 `@` 末段严格对齐上游）

- 用户已拍板**结案**，按现有兜底实现继续（末段无 `@` 时回落当选择器取文本）。仅记账，不改代码。

---

## 5. backlog 变更建议（不在本轮直接改 `docs/live/backlog.md`）

```diff
- | **`#477`** | TTY 之外仍周期卡 5~70s | 🔄 …待观察 |
+ | **`#477`** | TTY 之外仍周期卡 5~70s | 🔄 观察中（11-02 仍有 stall，同 #708 外链取数族） |
- | **`#686`** | 无 @ 末段严格对齐上游 | ⬜ 挂账 |
+ | **`#686`** | 无 @ 末段严格对齐上游 | ✅ 结案（用户 11-02 拍板，按现有兜底继续） |
# 新增：
+ | **`#636`** | Movieffm 外链 JS 全超时 | ✅ 内核侧已修（20s×3 + 去重/持久/负缓存 + HEAD 不计熔断）；待实机（重打 bundle） |
+ | **`#643a`** | Aff 验证窗启动失败 | ✅ 已修（CDP 重试 / 失败收进程 / 刷新重拉 / 真实错误回传） |
+ | **`#643b`** | uu书库目录只 100 章 | ✅ 判站点侧（AES key/iv 轮换）；源侧改法见 rounds 2026-11-02-05 §3.5 |
```

---

## 6. 验证

- `pnpm --filter @yuedu/server typecheck`：**0 error**
- `pnpm --filter @yuedu/server test`：**174 pass / 0 fail**
- `pnpm --filter @yuedu/core exec tsx --test src/__tests__/net-guard.test.ts`：**11 pass / 0 fail**（含 `#708` 新用例）
- `pnpm --filter @yuedu/engine-rss test`：**135 pass / 0 fail**（含 `#708` prime 的 4 条）

## 7. 需要用户在 Windows 侧做

1. **重启服务**（3000 端口）才能吃到 `#708` / `#710` 的改动；
2. **重打桌面端 bundle**：本轮改了 `apps/server/src/**`，`apps/desktop/server-bundle.mjs`（20MB，11-01 19:22 构建）
   需要重打；本环境只有 WSL `bash`，**未强改产物**。请在 Windows 侧执行
   `bash apps/desktop/build-server.sh` 后重启桌面端；
3. **uu书库**：按 §3.5 替换 `ruleToc.chapterList`（源侧改动，不在本仓 `data/**`）。
