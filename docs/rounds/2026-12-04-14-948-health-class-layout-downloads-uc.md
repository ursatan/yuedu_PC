# 2026-12-04-14 · `#948` 体检失败分类 + 设置页栏宽对齐 + 下载管理排版 + UC 登录入口

> 四件小事，都由用户实测截图/页面观察触发。①②③ 是 UI/判定，④ 是一行地址语义修正。

## 1. ① 体检失败原因分类（`NETWORK` / `RULE_PARSE` / `SELECTOR_MISS`）

**先回答问题**：体检结果面板**已经**在显示错误原文（`health-msg`，如
「校验失败:搜索失效:NETWORK@request」），缺的是**归类**——一屏 20 条原文，人眼没法扫。

**做法**：新增 `apps/web/src/utils/source-health-class.ts`，把「引擎错误码 + 中文摘要」映射成 5 类，
面板上在质量分后面加一个彩色小标签（hover 看原文，原文仍保留在后面）：

| 类 | 判据（真实样例） | 颜色 |
|---|---|---|
| 未配置 | `搜索URL为空（订阅源未配置 searchUrl）` | 灰 |
| 网络 | `NETWORK@request` / `ECONNRESET` / `超时` / `域名不可达` | 黄 |
| 规则 | `RULE_PARSE@parse` / `Get is not defined` / `Cannot read propert…` | 红 |
| 选择器 | `SELECTOR_MISS@parse` | 蓝 |
| 站点 | `HTTP 403/404/5xx` / `风控` / `防盗链` | 黄 |

**判定优先级：未配置 → 网络 → 规则 → 选择器 → 站点**。先判「未配置」是因为它最确定，
否则会被后面的网络/解析关键字吃掉（用例里专门锁了这条）。用例 **6/6**。

## 2. ② 设置页左右栏对齐发现页

三处统一到同一组数字（发现页 `.disc-page` / 书架 `.bs-layout` 早就一致，设置页是异类）：

| | 旧 | 新 |
|---|---|---|
| 左栏 | 200px | **245px** |
| gap | 20px | **16px** |
| 宽度上限 | `max-width: 980px` | **无** |
| 高度 | `100vh - 92px` | **`min(92vh, 100vh-92px)`** |

截图复核：设置页左栏宽度已与导航栏、发现页一致，右栏不再被 980px 卡窄。

## 3. ③ 下载管理排版（用户截图：文字贴边、两张卡片贴一起）

**真因**：`DownloadsView` 用了 `<div class="card">`，但全局 `.card` **只有边框没有内边距**；
`.page` 在全局样式里**根本没有定义** ⇒ 卡片之间零间距、文字贴边、说明段落没有行高。

**修法**（scoped）：
```css
.page { display: flex; flex-direction: column; gap: 14px; }
.card { padding: 16px 18px; }
.tip  { margin: 8px 0 0; line-height: 1.75; font-size: 12.5px; }
```
实测（headless 量出来的，不是目测）：`gap-between-cards = 14px`、`card padding = 16px 18px`、
`.page gap = 14px`；截图见 `tmp/shot-downloads.png`。

## 4. ④ UC 网盘登录页改回首页

- 旧：`https://drive.uc.cn/account/wxlogin`（只有微信扫码——当初为了绕开「下载 App 落地页」才改的）
- 新：**`https://drive.uc.cn/`** —— 你实测首页有 **4 个登录入口**（微信扫码 / UC 浏览器扫码 / 手机号 / 账号密码）

代码里把这段「为什么改」的历史注释一并更新（防下一个 agent 又改回去）。

## 5. 验证

- `web typecheck` / `server typecheck` 均通过；`apps/web` **792/792**（新增 6 条分类用例）。
- 视觉验收：headless 截图 + 计算样式实测（见 §3 数字）。
- **未验证**：体检面板上分类标签的真实观感（需要一次真体检，本轮没有跑全量体检）。
