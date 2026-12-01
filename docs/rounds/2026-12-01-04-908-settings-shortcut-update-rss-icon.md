# 2026-12-01-04 · #908 设置面板四项（快捷方式修复 / 更新检测 / 关于文案 / RSS 图标）

> 用户口径：本批四件小事一次做完，按主题分组小步提交；不 push、不 amend、显式路径 add；
> 不重打 bundle、不重启 3000（需要时先问）。收尾跑 `pnpm -r typecheck`、相关测试、`node scripts/docs-size.mjs`。

---

## 1. 设置面板 · 快捷方式修复（桌面端分区）

**问题**：绿色 zip 首次运行会在桌面建「悦读」「悦读服务」两个 `.lnk`，并由
`prefs.shortcutsCreated` 保证**只建一次**。用户误删后，这个标记让程序再也不会补回来。

**实现**：

- `desktop-lib.planGreenShortcuts()`（既有纯函数，入口/参数/图标/工作目录）直接复用；
- `main.js` 新增 `repairGreenShortcuts()`：**不看** `shortcutsCreated`，逐个 `fs.existsSync`
  —— 已存在就进 `skipped`（原样忽略，不覆盖用户改过的参数），缺失才 `shell.writeShortcutLink(path, 'create', …)`；
- 成功补齐后顺带把 `shortcutsCreated` 置上（避免下次启动再走首次逻辑）；
- 开发态 / 非 Windows 返回 `{ supported:false, error }`，界面如实提示，不静默；
- IPC：`yuedu:repair-shortcuts`；preload 白名单 `repairShortcuts()`；`desktop.ts` 暴露
  `repairDesktopShortcuts()`（旧外壳没有该方法 ⇒ 返回 null，界面提示「外壳版本较旧」）。

界面位置：设置 → 桌面端 → 「桌面快捷方式 · 修复桌面快捷方式」。
返回文案区分三种结果：重建 N 个 / 都已存在无需重建 / 失败原因逐条列出。

---

## 2. 关于页 · 自动检测更新

**边界**：只在应用内**检测**版本并打开 release 页面，由用户自己下载 zip；
不自动下载、不替换 exe、不静默安装。

- 数据源：`https://api.github.com/repos/ursatan/yuedu_PC/releases/latest`（公开仓库）；
- 纯逻辑拆到 `apps/web/src/utils/app-update.ts`：
  - `versionParts()` 去前导 `v`、按 `.` 分段；
  - `compareVersions()` **数值**比较（`1.0.26120103 > 1.0.26120102`，不是字符串比较）；
  - `isUpdateAvailable()` 只认「最新版严格大于当前版」；当前版本缺失/解析不到数值 ⇒ 不提示；
  - `parseLatestRelease()` 取 `tag_name` / `html_url`，缺 `html_url` 回落 releases 页；
- 界面状态机：`idle / checking / latest / available / error`；
- **进入「关于」页时自动检测一次**（设置页初始停在外观 ⇒ 监听 `section` 变为 `about`，非轮询）；
- 有更新时显示「发现新版本 vX（发布日期）」+「打开下载页 ↗」按钮 →
  `window.open(url, '_blank')`：Electron 的 `setWindowOpenHandler` 对非本站 URL 走
  `shell.openExternal → 系统浏览器新标签`；浏览器里就是普通新标签；
- 检测失败只显示「检测失败：HTTP xxx / 超时」，提供「重新检测」，不弹窗打扰。

---

## 3. 关于页文案（日志 / 许可 / 免责）与首页文案

- **首页**：`DashboardView.vue` 的 Hero 副标题**已经是**本轮要求的目标文案
  「插件式解析引擎聚合 · Legado 书源 / MacCMS（苹果CMS）影视 / RSS 订阅」，无需改动；
- **更新日志**：补 11-27 ~ 12-01 五条用户可感知里程碑：
  TVBox/JAR 源与 JVM 侧车、34 站端到端、漫画交界跳章修复、网盘扫码登录、荐片翻页、全屏 Esc；
- **开源许可**：按各包 `package.json` 的**实际运行时依赖**补齐
  （jsdom / jsonpath-plus / undici / jpeg-js / pngjs / iconv-lite；Vue 行补 Pinia）；
- **技术栈**：补「JVM 侧车（TVBox / JAR 源）」；
- **免责声明**：
  - 「不对外上传、不提供内容分发服务」（原文「不存储、不上传、不代理」不准确 —— 本地服务会做同源转发与缓存）；
  - 新增「网盘播放/转存使用用户自己的账号与 Cookie（仅存本机）」；
  - 新增「封面/章节/图片缓存仅在本机，可在缓存治理里清理」。

---

## 4. 左侧导航「RSS 订阅」图标

**问题**：旧画法圆点与弧**共用圆心** `(5.2, 18.8)`。圆点 `r=1.2` + `stroke-width 1.6`
⇒ 描边实际覆盖到 `x≈4.0 / y≈20.0`，而两道弧的边界是 `x=5.2 / y=18.8`
⇒ 圆点左侧、下侧都探出弧的竖直/水平边界。

**改法**（经典 RSS 画法，参考 Material 的几何关系：圆点不与弧同心，向右上偏移）：

| 元素 | 旧 | 新 |
|---|---|---|
| 圆点 | `cx=5.2 cy=18.8 r=1.2` | `cx=6.7 cy=17.3 r=1.2` |
| 内弧 | `M5.2 11.6 a7.2 7.2 0 0 1 7.2 7.2` | 不变 |
| 外弧 | `M5.2 4.6 a14.2 14.2 0 0 1 14.2 14.2` | 不变 |

新圆点边缘 = `x∈[5.5, 7.9]`、`y∈[16.1, 18.5]`，完整落在弧的 `x≥5.2 / y≤18.8` 区域内，
同时与内弧保持约 0.9 的斜向间隙，和经典图标观感一致。

---

## 5. 验证

| 项 | 命令 | 结果 |
|---|---|---|
| 全仓类型 | `pnpm -r typecheck` | 10 个工程全部通过 |
| Web 全部测试 | `pnpm --filter @yuedu/web test` | 734/734 通过 |
| 新增更新逻辑测试 | `tsx --test tests/app-update-908.test.ts` | 4/4 通过 |
| 桌面端测试 | `pnpm --filter @yuedu/desktop test` | 95/95 通过（含 preload/通道齐备检查） |
| 文档体检 | `node scripts/docs-size.mjs` | 544 个 .md，超标 0 个 |

**未做（按用户要求）**：不重打 bundle、不重启 3000、不 push。
桌面快捷方式修复的**真机验证**需要打包版（`app.isPackaged`），开发态只验证了「明确回报不支持」。
