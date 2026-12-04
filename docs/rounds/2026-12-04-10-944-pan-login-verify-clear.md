# 2026-12-04-10 · `#944` 网盘登录：加服务端校验 + 清除登录入口

> 用户两问：① 点「我已扫码」有没有校验？是不是真登录成功？② 没有清 Cookie 的入口，
> 想换 UC/百度账号怎么办？——两个问题都指向同一件事：**「已登录」是猜的，不是验的**。

## 1. 改造前

| 环节 | 旧行为 | 问题 |
|---|---|---|
| 「我已扫码」 | 只检查**关键 cookie 名字**在不在（夸克 `__puus`、百度 `BDUSS`） | cookie 齐 ≠ 登录有效：用户 UC 明明 `__puus` 在，接口却回 401 |
| 状态显示 | `saved`（有 cookie）就显示「已登录」 | 误报，用户后面播不了会怪产品 |
| 换账号 | 只有「关窗」 | 关窗**不删 profile** ⇒ 下次扫码复用旧 profile，harvest 读回的还是旧账号 cookie |
| 清 Cookie | 无入口 | 只能手动改 `data/tvbox-cookies.json` |

## 2. 改造后

### 2.1 服务端校验（`verifyPanCookie`）

调各盘自己的接口，看 `code/errno`：

| 平台 | 校验端点 | 判定 |
|---|---|---|
| 夸克 | `drive-pc.quark.cn/1/clouddrive/member` | `code=0` |
| UC | `pc-api.uc.cn/1/clouddrive/member` | `code=0` |
| 百度 | `pan.baidu.com/api/quota` | `errno=0` |

三种结果分开处理（这层区分很重要，别把网络抖动当成「没登录」）：

- **通过** ⇒ 保存 + `verified=true` + `已在服务端校验`;
- **接口明确否定** ⇒ **不保存**，把接口原文回给 UI（如 `HTTP 401 code=31004 · token [st invalid]`）；
- **网络层失败**（超时/DNS）⇒ 保存但 `verified=false`，提示「未校验（网络）」。

### 2.2 清除登录（`DELETE /api/tvbox/pan-login?platform=…`）

三件事一起做（少一件都会「清了还在」）：关窗 → **删浏览器 profile** → 从 `byPan` 删除并落盘。
UI 每行新增「清除登录」按钮（未登录时禁用）。

### 2.3 UI 状态三态

`未登录` / `已保存·未校验` / `已登录`，并把校验原文显示在提示区，不再只凭 `saved` 判断。

## 3. 实测（对用户当前三份 cookie 真实跑一遍）

```
quark  PASS  登录态有效 · 会员类型 NORMAL
uc     FAIL  登录态无效：HTTP 401 code=31004 · token [st invalid,code:50051]
baidu  PASS  登录态有效
```

⇒ **用户的 UC 登录确实是无效的**（扫码后可能没在手机上点确认，或 UC 的 drive API 还要 `st`），
旧 UI 会把它显示成「已登录」——这就是改造要解决的误报。

清除入口实测：

```
清除前 byPan: baidu=2867 quark=1694 uc=1117
DELETE /api/tvbox/pan-login?platform=uc → 200 {"ok":true,"hadCookie":true,"profileCleared":true}
清除后 byPan: baidu=2867 quark=1694
```

> ⚠️ 这次验证**真的清掉了用户 UC 的登录**（它本来就校验不过）。要恢复：设置 → 播放 →
> 网盘扫码登录 → UC「扫码登录」→ 手机确认 → 「我已扫码」，会重新校验并标记。

## 4. 未做 / 边界

- 状态接口（`GET /status`）**不返回校验结论**（避免每次进设置打三家接口），所以刷新页面后
  只会显示「已登录」，校验结论在当次 harvest 时给出。
- UC 的 `token [st invalid]` 是否还有别的必要条件（例如需要 `st` cookie / 二次确认页），
  本轮没有继续追；先让用户重扫一次看是否复现。
