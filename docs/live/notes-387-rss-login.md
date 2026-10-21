# notes-387 · RSS 登录按钮不弹浏览器 + `@js:` 段 `{{}}` 拼值（诊断与改法）

> 关联：backlog `#387` · done-index §AH · logs 第三十批 · 锁 `js-brace-nonprimitive.test.ts`(4) /
> `java-redirect-nofollow.test.ts`(3) / `engine-rss login.test.ts`(1)。
> 报障源：`data/imported-sources.json` 的 RSS 源 `˃̶͈ ꇴ ˂̶͈`（id `data__base64______type_____`；作者 ◎辞晨◎）。

## 1. 用户原话 → 三个独立问题

1. 「登录页按钮行为不对，比如「密匙」按钮，应打开页面，获取密匙，返回填到输入框；目前点 4 个按钮都只有一 个登录成功提示」
2. 「Invalid or unexpected token｜`let uri=getUrl();💔访问出错💔;;`｜^」

## 2. 引擎侧两处缺陷（已修）

| 缺陷 | 真因 | 修法 |
|---|---|---|
| **登录按钮不开窗** | `makeRssEnv` 只接 `onToast`、**没接 `onBrowserOpen`**；`RssEngine.login()` **从不读 `__browserUrl`** ⇒ `java.startBrowser(url,'密钥')` 既不开窗也不报错，5 个按钮一律落进 `ok = !!loginAction`（发动机的「跑通即成功」）。`engine-legado` 两处都齐 | `env.ts` 接 `onBrowserOpen`（`__browserUrl` 单值槽 + `__browserUrls` 列表槽）；`login()` 在**算 ok 之前**判 `__browserUrl` ⇒ 回 `{ok:false, action:'browser', url, needBrowser:true}` |
| **`TD()` 判「校验失败」** | 上游 `JsExtensions.kt:591/618/645`：`java.get`/`java.head`/`java.post` **全部 `followRedirects(false)`**（注释「js实现重定向拦截」）；`java.ajax` 走 `AnalyzeUrl`（`HttpHelper.kt:68`）才 `followRedirects(true)`。我们一律跟随 ⇒ 该站裸域真实返回 **301**，我们拿到 200 ⇒ 走失败分支，还**把 `{"密钥：":"密钥🔐已清"}` 写进 loginInfo（抹掉用户密钥）** | `SyncHttpRequest.noRedirect` → L1 worker 内 `fetch redirect:'manual'` / curl 去掉 `-L`；worker 侧 `httpRpc(...,noRedirect)` → 宿主 `http` 分支 → 引擎 `http` 选项 → `HttpRequestOptions.redirect`。**Node/undici 的 `manual` 保留真实 3xx + Location（实测 301）** |

真机对照（临时实例 3256，新 bundle）：

- `POST /api/sources/<id>/login {action:'my()'}` ⇒ `action:"browser"`, `url:"http://gedem.uaa.cn.mt/miyao.html"`, `needBrowser:true` ✅
- `ruleArticles` 报错由 **`Invalid or unexpected token`** 变成 **`turn is not defined`（运行期）** ⇒ `TD()` 已成功 ✅

## 3. 源侧写法问题（需用户改源；引擎只做了窄加固）

`ruleArticles` 原文：

```
@js:
let uri=getUrl();{{TD()}};{{setzt()}};
{{eval(String(source.loginUrl))}};
let start=start();
… let list = [ … ]; list
```

`{{expr}}` 的语义 = **把求值结果裸拼进规则文本** —— 只在**字符串字面量**里成立
（`"...?id={{$.comic_id}}"`，语料 **183 处 / 109 源**都这么用）。放到**语句位**必然非法：

- `{{TD()}}` → 裸 token。`node --check` 逐字复现 `let uri=getUrl();💔访问出错💔;;`：**报错尖号正落在 `💔`**。
- `{{eval(String(source.loginUrl))}}` → **函数源码** `()=>{…}`。
- 即便 `TD()` 走成功分支返回 `turn`，也只是从「语法错」变成运行期 `ReferenceError: turn is not defined`。

**改法：这三处改成裸语句调用**（同一作者的 📂`https___www.alicesw.com` 在 `@js:` 段里正是裸写）：

```
@js:
let uri=getUrl();TD();setzt();
eval(String(source.loginUrl));
let start=start();
… 其余不动 …
```

改完后语法错消失，规则跑到作者的**密钥闸门**（未填密钥时提示「请于登录ui输入源作者名…」——这是作者设计的行为）。

## 4. 引擎侧保留的窄加固（严格改进）

JS 源码位（`@js:` / `<js>` 段）的 `{{}}` 求值为**非原始值**（函数/对象）时**不拼**
（`PlaceholderOpts.nonPrimitive='drop'`，缺省 `stringify` 零回归；对齐 Legado `makeUpRule` 的 `null -> Unit`）。

⚠️ 踩坑记录：落点是**第一次**拼值 `const resolved = resolvePlaceholders(seg.rawRule, …)` ——
`getElementsInner` **没有** pre-pass，**只改后面 `prepared` 那次是空转**（改完仍报同一个语法错，白跑一轮）。

## 5. 复现/验证命令

```bash
# 语料面：@js:/<js> 段内含 {{}} 的规则数
node tmp/scan-js-brace.mjs
#   09-28 原版：183 处 / 109 源（脚本 10-21 重建，口径不可考：现版纯 JS 段 81 处/39 源、整条规则 119 处/60 源）
# 真机（换端口起第二实例，别动 3000）
PORT=3256 YUEDU_KV_FILE=.tmp-388/kv.json node --max-old-space-size=4096 apps/desktop/server-bundle.mjs
curl -s -X POST localhost:3256/api/sources/data__base64______type_____/login \
  -H 'Content-Type: application/json' -d '{"action":"my()"}'
curl -s -X POST localhost:3256/api/run -H 'Content-Type: application/json' \
  -d '{"sourceId":"data__base64______type_____","action":"category","filters":{"explore":"http://{{getUrl()}}.uaa.cn.mt/"}}'
```
