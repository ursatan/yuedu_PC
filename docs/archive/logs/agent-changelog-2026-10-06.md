# 变更日志（2026-10-06 起）

> 前一本 `agent-changelog-2026-10-05.md` 已 17.5KB（超 8000 阈值）⇒ 按命名规则
> `agent-changelog-<日期>.md` 换新文件（属 `#263` 挂账的 logs 轮换，旧文件保留不动）。

## `#263` docs 阈值维护（二轮）—— 全部 live 达标（2026-10-06）

**结果**：`pnpm check:docs` → **超标 0 个**（此前 **8 个 live 超标**，最重 `agent-handover.md` 13233）。
护栏 `scripts/docs-size.mjs` + `package.json` 的 `check:docs` 已就位（`#149` 交付）；口径 = **非空白字符**。

**做法**（每个文件**先快照 `docs/archive/<name>-full-20261006.md` 再动**，遵循「只压长度、不删信息」）：

| 文件 | 原 → 今 | 处置 |
|---|---|---|
| `backlog.md` | 39177 → 4999 | 已交付条目外移 `archive/backlog-done-index.md`；非编号内容移到 `notes-local-book` / `notes-collab` |
| `project-status.md` | 37014 → 4998 | 「已完成」改为按批次索引；长结论外移 archive |
| `agent-handover.md` | 13233 → 5000 | 与 `handover-manual`/`memory`/`notes-*` 重复处**改指针**（项目地图→README/手册；铁律→memory；环境→notes-env；429→notes-collab；回显→技能） |
| `handover-manual.md` | 10159 → 4964 | 环境陷阱 7 条 → `notes-env.md`；服务端不可达/网络失败判定 → `notes-ops.md`；探针表压成一段 + 指针 |
| `notes-replace.md` | 12121 → 3979 | **拆三册**：`notes-replace.md`（生效模型）+ `-scope.md`（范围/入口/取舍）+ `-js.md`（`@js:`/`\b`） |
| `notes-probe.md` | 9652 → 3765 | **拆两册**：`notes-probe.md`（通用 + D8-B）+ `notes-probe-ui.md`（UI/端到端） |
| `notes-conventions-ui.md` | 8098 → 2921 | **拆三册**：`-ui` + `-cover.md` + `-highlight.md` |
| `engine-integration-spec.md` | 7778 → 3235 | **拆两册**：`-spec.md`（契约面）+ `-impl.md`（适配落地） |
| `porting-roadmap.md` | 6791 → 4222 | §6 风险清单并入 `dev-plan.md` §6（同一份风险不两处维护）；§3 阶段表逐行压缩 |
| `dev-plan.md` | 5532 → 4647 | 删「当前计划」漂移清单（已交付项 → archive 索引）；订正「当前正在执行」`#143` → `#209`/`#210` |

**顺手订正的过时信息**：`agent-changelog-YYYYMM.md` → `agent-changelog-<日期>.md`；`live >4500 字` → 目标 4500 /
容忍 5000；`D1`~`D4` → `D1`~`D8` 结案、下次 `D9` 起；RSS 入口「需先隐藏」→ `#156` 已交付。

**新增 live 分册 6 个**：`notes-probe-ui.md` · `notes-conventions-{cover,highlight}.md` ·
`notes-replace-{scope,js}.md` · `engine-integration-impl.md`（均由拆分而来，内容分册保留 —— 拆分类**无需**快照）。

**归档快照 8 个**：`archive/{agent-handover,handover-manual,notes-replace,notes-probe,notes-conventions-ui,
engine-integration-spec,porting-roadmap,dev-plan}-full-20261006.md`（+ 早前 `backlog-full` / `project-status-full`）。

## 用户四条 —— 2026-10-06（`#296` · `D8`=B · `#167` · `#208`⑤）

用户原话：「1，D8->B方案；2，…login-window 偶发 1 条失败…#167问题是有遗留么？；
3，源管理，源列表->操作按钮，高度不一致，颜色也不一致，统一高度、颜色，垂直居中对齐；4，下一步⑤ UI 集成。
注意提交仓库，更新文档F:\yuedu_PC\docs，F:\yuedu_PC\.workbuddy\memory。」

### ① `#296` 源管理操作列按钮统一（`657ed78`，✅ 30/30）

- **真因**：那一列里混了**两类**按钮 —— `.btn.mini`（有 `padding` 竖向撑高、跟随字体行高）
  与「置顶」那枚**不属于 `btn` 家族**的 `.pin-btn.block`（透明底 + `--muted` 灰图标）
  ⇒ 高度/颜色/基线三处全不一致。
- **修**：① 只给该列加**局部覆盖** `.src-ops > .btn.mini { height:22px; padding:0 8px;
  line-height:1; vertical-align:middle }`（**不动全局 `.btn`** ⇒ 不波及全站）；
  ② `.pin-btn.block` 的底/描边/文字色**逐字对齐** `.btn`（`--bg3`/`--line2`/`--text`）+ 补 `:hover`/`.on`。
- **探针两轮假失败的教训**：首轮 3 条 FAIL 是**取样行选错**（量的那行恰好是已置顶源，
  `↑` 本来就应该高亮）⇒ 改「几何量置顶行、配色量**未置顶**行」+ 加对偶断言；
  二轮 2 条 FAIL 是**鼠标停在按钮上量到了 `:hover` 态** ⇒ 加 `parkMouse()` 先挪开。

### ② `D8`=B 页面片段外置（`d25f425`）

- 30 个探针的页面片段全部外置成 `scripts/pages/<探针名>.mjs` 的**真函数**，
  探针侧只写 `evalJs(pageSrc(PG.fn, 实参…))`。
- 新 `scripts/_page.mjs`：`pageSrc(fn, ...args)` = `'(' + fn.toString() + ')(' + args.map(JSON.stringify).join(', ') + ')'`。
- `check-script-syntax.mjs` **加判据**：「`evalJs(...)` 的第一个实参不许是模板字符串」
  ⇒ 以后想退回内联写法会被预检拦下（144 脚本 exit 0）。
- ★ **三个语义级坑**（不是语法）：**双重编码**（`pageSrc` 内部已 `JSON.stringify` ⇒
  实参必须剥掉一层，否则页面收到 `"\"demo\""`）· **必须用 cooked 文本**（旧写法模板串是**先求值**
  再发给页面的，`\\n` 实际是 `\n`；新写法是真 JS 源码、`fn.toString()` 原样取回 ⇒ 照抄「原文」
  会让页面里变成 `split('\\n')`，**语义直接变且不报错**）· **裸插值必须数字化**（`String()` 对字符串
  会加一对引号、对数字不会）。

### ③ `#167` 遗留核查 —— **有遗留，且是真实缺陷**（`c38be86`）

- 用户问的「全仓测试里 `apps/server` 的 login-window **偶发** 1 条失败（『关窗重开后应仍是
  1 个标签，实际 2 个』）有没有遗留」⇒ **有**。
- **根因 = CDP 竞态**：`Target.closeTarget` 是**异步**的 —— 命令返回 ≠ 标签从
  `Target.getTargets` 消失。不只是「偶发多一个」，稳态下还可能**永久**多一个
  （启动的 `about:blank` 比第一次 `getTargets` 到得晚）。
- **修**：`closeBlankTabs` 改成**轮询到没有空标签为止**（最多 10 轮 × 60ms），
  超轮次 `console.warn` 留痕（铁律 3）。
- **验证**：repro 5 轮 +0ms 全 1 个标签；`login-window.test.ts` 连跑 3× 全 pass。

### ④ `#208` ⑤ UI 集成（`3a902ab`，✅ 探针 57/0）

- `SettingsView.vue`：`数据备份` 分区里的 WebDAV 区块从「规划中」占位换成真实现
  （地址/账号/密码/目录 + 测试连接 + 保存 + 同步一次 + 只拉取 + 删除 + 同步报告 5 格
  + 「备份到云端 / 云端备份列表 / 恢复…」）；新增 `源分享` 分区（直链上传规则：
  当前生效 / 3 条内置 chips / 自定义 / 测试上传 / 恢复内置默认）。按分区 `watch` 懒加载。
- `SourceManagerView.vue`：工具栏加 `🔗 口令导入`；⋯ 菜单加 `📤 分享口令…`（**任何源**都可分享）。
- 新增 `SharePassphraseDialog.vue`（生成口令 + 上传结果三分支）与 `PassphraseImportDialog.vue`
  （口令**前端**本地解码 → 分类 → **服务端**抓取预览 → 导入闭环；7 种类型认得，一期只吃 `sy`，
  其余**明确说不支持** —— 不做静默失败）。
- 探针 `scripts/probe-208-ui.mjs`：`:3542` 临时实例 + CDP `:9456` + **本地 mock `:3987`
  一个进程同时演「假网盘」与「假 WebDAV」**（PROPFIND→207 / PUT 把字节**原样吐回**）
  ⇒ 「备份→列出→恢复」用的是**刚真上传的那份 zip**，备份若假成功这里必然失败。

### ★ 本批探针挖出并修掉 3 处真缺陷（`#298a/b/c`，同一类）

- **a（服务端，最严重）** `/api/webdav/test` **不沿用已存密码**：界面密码回显恒为空串
  （`publicWebDavConfig` 抹掉密码）⇒ 「保存成功但测试连接**永远**失败」，且前端把 4xx
  说成「连不上这个地址（DNS/端口/证书）」—— **归因错了一整类**。
  修：抽 `mergeWebDavPassword(raw)`（空密码 ⇒ 沿用旧密码），**PUT 与 test 共用**；
  前端 4xx 归 `kind:'unconfigured'`。
- **b（前端）** `doBackup` 里 `loadBackups()` 的「云端有 N 份备份」**覆盖**了同一次操作刚写下的
  「已备份 `<文件名>`」⇒ 修 `loadBackups(quiet)`（**先静默刷新列表再写结果，顺序不能倒**）。
- **c（前端）** 口令导入「抓取并预览」的 `:disabled` 只看了 `kind !== 'success'`、
  **没看 `importableType`** ⇒ 「替换规则」口令（**识别得出**但本仓没有这条导入通道）仍可点，
  点下去只能预览出 0 条 ⇒ 把**能力门控**一并算进 disabled。

### ★ 本轮新学到的探针坑（已写进 `docs/live/notes-probe.md` §D8-B 与第 26~34 条）

1. ★★★ **`window.scrollBy` 在本仓恒 no-op** —— `theme.css` 有 `body { overflow: hidden }`
   （`#190` 文档层禁滚），页面滚动**全部**由 `MainLayout.vue` 的
   `el-main.omni-content`（`overflow:auto; height:calc(100vh-52px)`）承担。
   ⇒ 想「把视口外的元素滚进来再点」必须用 **`el.scrollIntoView({block:'center'})`**。
   实测假象：滚完坐标**依旧是 9313**，看着像「修复没生效」，实际上是**滚动容器选错**。
2. ★★ **前端 store 有缓存短路**：探针用 `/api/sources/import` **直接打服务端**导入后，
   界面表格里**没有**这条新源（服务端 502 / DOM 501）⇒ 症状极像「⋯ 菜单坏了」，
   真因只是没刷新 ⇒ 先 `pinia._s.get('sources').loadMeta(true)`（**放在导航之后**）。
3. ★★ **合成 `el.click()` 冒泡到 `document`** ⇒ `SourceManagerView.onDocClickForOps`
   立刻把 `opsMenuFor` 置空 ⇒ ⋯ 菜单刚开就被收 ⇒ 浮层一律「返回坐标 + 真实鼠标点」。
4. ★★ **能力生效后 UI 会自己收摊**：导入成功即 `ppOpen = false`（正确 UX）⇒ 后续
   `fragSetTextarea` 全 `no-el`、状态快照全空，**看着像「解码分类全坏了」**（白查 4 条）
   ⇒ 连续验多件事必须**重开对话框**。
5. ★ **写断言前先读模板确认 DOM 嵌套**：`data-pp-unsupported` **嵌在** `data-pp-decoded` 里
   （**不是**互斥分支），第一版写 `decoded === ''` 必红 —— 纠正这条断言后浮出的正是真缺陷 `#298c`。

### 收尾

- **验证**：全仓 `pnpm -r typecheck` **7 包 0 错**（已核实输出）· `check-script-syntax` 144 脚本 exit 0 ·
  `probe-208-ui` **57/0** · `probe-282-pin-unify` **30/30** · `probe-292-294` **35/35** · web build 通过。
- **bundle 已重打**（18.1MB，晚于 `apps/server/src/index.ts` ⇒ 已含 `mergeWebDavPassword`）
  ⇒ ⚠️ **需重启 3000**；前端 dist 已重建 ⇒ 刷新页面即可。
- **`#208` 五批全部交付完毕**，主线回到 **`#209` → `#210`**；**下一个可用号 `#299`**。

## `#209` PC 端专属：托盘 / 全局快捷键 / 文件关联 / 开机自启（2026-10-06）

**交付物**（改码全部在 `apps/desktop` + `apps/web` + `scripts`，**未动服务端** ⇒ 无需重打 bundle、无需重启 3000）：

| 块 | 文件 | 内容 |
|---|---|---|
| 纯逻辑 | `apps/desktop/desktop-lib.js`（新，323 行） | 偏好归一 · argv 取书文件 · 注册表计划 · `reg query` 解析 · 托盘菜单结构；**不 require electron** ⇒ 可直接单测 |
| 主进程 | `apps/desktop/main.js`（重写，1040 行） | 托盘（关/最小化进托盘 + 首次气泡 `trayHintShown` 落盘）· 全局快捷键**双判据**（`register` 返回值 + `isRegistered` 复核，不一致报「可能时灵时不灵」，失败托盘菜单可见）· 单实例锁 + `second-instance` argv 转发 · HKCU Open-with 文件关联（不劫持默认程序）· 开机自启 `setLoginItemSettings` + **回读核验** · `YUEDU_SELFCHECK` 自检出口 |
| 桥 | `apps/desktop/preload.js`（重写） | contextBridge 白名单挂 `window.yuedu`；`YUEDU_BRIDGE_DEBUG` 打印桥键清单 |
| 界面 | `apps/web/src/desktop.ts`（新）+ `SettingsView.vue`「桌面端」分区 + `main.ts` 启动接线 | 浏览器下全降级「不支持」；分区**只在 `isDesktop()` 时**进 `SECTIONS`（`#298c`） |
| 去重 | `apps/web/src/utils/local-book-key.ts`（新） | `#202` 的 `localBookUrlOf` 从 ShelfView 抽出共用（本地书主键算法不该抄两遍） |
| 资源 | `scripts/gen-app-icon.mjs`（新）+ `assets/icon.png`/`tray.png` | 纯 JS 逐像素生成（无依赖）；第一版把书页内外缘写反 → 读成盒子，已修 |
| 打包 | `apps/desktop/package.json` | `build.fileAssociations`（txt/epub）+ `win.icon` + portable 产物名 |
| 验证 | `tests/`（655 行）+ `scripts/probe-209-desktop.mjs`（真机自检驱动） | 见下 |

**验证阶梯**（★ 本机沙箱起不了 Electron：无输出立即退出，CDP 也不通 ⇒ 真机验证靠阶梯 + `probe-209-desktop.mjs`）：
- 桌面端单测 **31/31**（`desktop-lib` 13 条 + `main-smoke` 桩测 18 条：用 Electron 桩真跑 `main.js` 全启动链）
- 全仓 `pnpm -r typecheck` **0 错** · `pnpm check:probes` 147 脚本 exit 0 · `pnpm check:docs` exit 0（65 个 .md 超标 0）· web dist 已重建

**挖出的真缺陷**（桩测抓到的，不是设计出来的）：
1. **`registerRenderer()` 被调用但从未定义**（`git log -S` 确认自首次提交起就没有）⇒ Electron 真跑必 `ReferenceError`，「双击了什么都没发生」。已补实现。
2. **`quitting` 只在 `will-quit` 置位**，而 Electron 顺序是 `before-quit` → 关窗 → `will-quit` ⇒ 「退出」时关窗拦截仍生效，**退不掉**。已移到 `before-quit`。
3. 便携版偏好**不能用 exe 同目录**（portable 每次解压到随机 `%TEMP%` ⇒ 配置清零）⇒ 打包态用 `userData/`。

**偏好落盘优先级**：`YUEDU_DESKTOP_PREFS` > 打包态 `userData/desktop-prefs.json` > 开发态 `data/desktop-prefs.json`。
详细设计见 [`../live/notes-desktop.md`](../live/notes-desktop.md)；**真机验收清单**在其 §7。

**`#299` 仍未用 ⇒ 下一个可用号仍是 `#299`。**
