# 2026-12-10 · 🍊柚子短剧「正文页未正确播放」修复（沙箱 POST 三个断点）

## 1. 复现与取证

源：RSS 订阅源 `🍊柚子短剧`（`https://youzidj.com`）。正文不是直链，而是 `ruleContent`
用 jsLib 的 `YZ_build()` 生成一个**自绘播放器页**（21KB HTML，内含 `<video id=v>` + 内联脚本）。
所以：

- 引擎返回 `html`（21402 字节）、`media: null`（没有可嗅探的直链）⇒ 走沙箱 iframe；
- 播放器脚本流程：`POST /api/account/bootstrap`（种会话）→ `POST /api/playback/<vid>?mode=mse&startup=1` → 拿 m3u8。

逐段直连实测：

| 请求 | 结果 |
|---|---|
| `POST /api/account/bootstrap`（无 Origin） | **403**「请求来源无效，请刷新页面后重试」 |
| 同上 + `Origin: https://youzidj.com` | **200** + `Set-Cookie` |
| `POST /api/playback/...`（有 Origin，无 Cookie） | **401**「请刷新页面以恢复账户」 |
| 同上 + 会话 Cookie | **200** + `master.m3u8` |

⇒ 三个断点全部在**沙箱 iframe → /api/proxy** 这一段。

## 2. 三个修复

1. **桥层避免 CORS 预检**（`utils/html-shell.ts`）
   播放器用 `fetch(url,{method:'POST',headers:{'Content-Type':'application/json'}})`；
   沙箱是**不透明源**，这条经代理后仍是「非简单请求」⇒ 触发 OPTIONS 预检，代理侧没有业务处理
   ⇒ fetch 直接 reject。做法：非 GET/HEAD 的 fetch **降级成 `text/plain`**（简单请求、无预检），
   原始 Content-Type 放进查询参数 `ct=`，响应仍按原 init 语义返回。

2. **代理还原 Content-Type**（`/api/proxy` POST）
   按白名单（json / plain / form / xml / graphql）还原 `Content-Type` 再发上游；
   未知一律回落表单编码 —— 该参数来自页面脚本，不能让它变成任意请求头（头注入面）。

3. **补 `Origin` + 回收 `Set-Cookie`**
   - `Origin` 补成**目标站自己的源**（`originOf()` 带尾斜杠，`Origin` 规范要求不带 ⇒ `.replace(/\/+$/,'')`；
     带尾巴时站点仍判非法来源，这是实测踩出来的）；
   - 新增 `mergeSetCookieIntoSource()`：代理响应里的 `Set-Cookie` 按 Cookie 名合并进源 CookieStore 并落盘。
     此前代理**只发不收** ⇒ 「先 bootstrap 再 playback」这类流程必然 401。

## 3. 端到端验证（3424 临时实例，经代理）

```
POST /api/proxy?u=…/api/account/bootstrap&ct=application/json  → 200 {"guest":true,…}
POST /api/proxy?u=…/api/playback/<vid>?mode=mse&startup=1      → 200 {"url":"/media/…/master.m3u8", …}
```

即：会话 Cookie 已回收、播放地址已返回。

## 4. 门禁

server typecheck 0 · web typecheck 0 · web 用例 805/805 · 前端构建 1m28s · `web-dist` 已同步 · bundle 已重建。

## 5. 说明

- 这次修复的是**通用**断点（任何「沙箱页 POST JSON 后拿会话再请求」的源都受益），不是给某个站打补丁；
- 仍未做：`getContentBatch` 之外的多集预取、以及该源「播放器自绘 UI」的原生化（当前是 iframe 内自绘）。
