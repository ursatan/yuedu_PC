# 桌面端（`#209`：托盘 / 全局快捷键 / 文件关联 / 开机自启）

> 摘要：Electron 外壳的**系统能力**都在这几条上；纯逻辑抽成可单测的 `desktop-lib.js`，
> 因为本机沙箱**起不了 Electron** —— 验证靠「阶梯」而不是「我以为」。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲 [`memory.md`](memory.md)；编号源 [`backlog.md`](backlog.md)。

## 0. 一句话现状

`apps/web` 一份 UI、两种外壳（Electron / 浏览器）共用一个 Fastify。桌面端专属能力**只有外壳能给**
⇒ 界面按 `window.yuedu` 是否存在渲染：浏览器下「桌面端」分区**整个不出现**（不给点了没反应的按钮，`#298c`）。

## 1. 三层与文件

| 层 | 文件 | 干什么 |
|---|---|---|
| 主进程 | `apps/desktop/main.js` | 托盘 / 快捷键 / 读本地文件 / 注册表 / 开机自启 / 单实例 |
| 纯逻辑 | `apps/desktop/desktop-lib.js` | 偏好归一 · argv 取书文件 · 注册表计划 · `reg query` 解析 · 托盘菜单结构（**不 require electron**） |
| 桥 | `apps/desktop/preload.js` | 白名单挂到 `window.yuedu`（页面拿不到 `require`） |
| 界面出口 | `apps/web/src/desktop.ts` | 唯一出口；浏览器下全降级为「不支持」 |
| 界面 | `apps/web/src/views/SettingsView.vue` | 「桌面端」分区（`isDesktop()` 才进 `SECTIONS`） |

★ 偏好落盘：`YUEDU_DESKTOP_PREFS` > 打包态 `userData/desktop-prefs.json` > 开发态 `data/desktop-prefs.json`。
**打包态不能用 exe 同目录**：portable 每次解压到新的随机 `%TEMP%` ⇒ 配置每次清零。

## 2. 托盘

- 菜单：显示/隐藏主窗口 · 打开本地书籍… · （快捷键没抢到时挂一条⚠）· 桌面端设置… · 退出。
  「显示/隐藏」文案跟窗口**当前**状态走 —— 它是「窗口去哪了」的唯一答案。
- 开关两个，**默认值不同（有理由）**：`closeToTray` 默认 **开**（关了窗口还要继续听/读）；
  `minimizeToTray` 默认 **关**（Windows 用户对「最小化」的预期就是任务栏）。
- **托盘建不起来就不建、也不拦截关闭**（图标缺失/创建失败时）：否则窗口收起来就找不回来。
  同类前提还有 `quitting` —— 见 §8。
- 首次收起弹一次托盘气泡告诉用户「程序还在、去哪找」，`trayHintShown` 落盘 ⇒ 只弹一次。
- 刻意**不绑单击**：带 `setContextMenu` 的托盘左键常直接弹菜单，再绑 `click` 会「一下既弹菜单又切显隐」。双击 = 叫回窗口。

## 3. 全局快捷键

- 默认 `CommandOrControl+Shift+Y`（跨平台写法，Windows 上即 `Control+Shift+Y`）。
- **两个判据同时上报**：`globalShortcut.register()` 的返回值 `ok`，与 `globalShortcut.isRegistered()` 的独立复核 `held`。
  不一致（`ok && !held`）要报「系统行为异常，可能时灵时不灵」—— 只信 `register` 会漏掉这类。
- 失败**必须在托盘菜单上可见**（不只写日志）：托盘是常驻入口，用户多半看不到日志。
- 单字符键（`A`）在 Electron 里**必然**注册失败 ⇒ 归一阶段就判不合法，不把注定失败的值写进配置。
  真语法错误/被占用由 `register` 报，归一函数**不冒充**它。

## 4. 文件关联（HKCU，**不劫持默认程序**）

只写 `HKEY_CURRENT_USER`（不需管理员），走标准 **Open with** 写法：

| 键 | 作用 |
|---|---|
| `Classes\Applications\<exe>` | `FriendlyAppName` / `DefaultIcon` / `shell\open\command` = `"<exe>" "%1"` |
| `…\Applications\<exe>\SupportedTypes` | `.txt` / `.epub`（「打开方式」据此建议） |
| `Classes\.txt\OpenWithProgids` | `YueDu.txt = ""`（挂候选，**不写 .txt 的默认值**） |
| `Classes\YueDu.txt` | ProgID 实体（显示名 + 打开命令） |

★★ **刻意不写 `Classes\.txt\(默认)`** —— 那等于抢走所有 .txt 的默认程序（用户原本可能是记事本）。
要设默认由用户在资源管理器「打开方式 → 始终使用此应用」自己勾。`uninstall` 同理只删自己搭的：
`Applications\<exe>` 整棵删，`OpenWithProgids` 只删**我们那个值**（那个键是共享的）。

- 便携版必须用 `process.env.PORTABLE_EXECUTABLE_FILE`（原始 exe 全路径），
  用 `process.execPath` 会写进一个下次就消失的临时路径（依据：electron-builder issue #8739 的实测日志）。
- `OpenWithProgids` 的值用 `REG_SZ` 空串而非 `REG_NONE`：`reg.exe` 对「REG_NONE + 零长度」跨版本行为不一致，
  而 Windows 只要求该值**存在**即认作 ProgID。
- **开发态拒绝注册**并说明原因（写进去的是 `electron.exe`，双击 txt 起不来本应用）；
  界面按钮此时 `disabled` + 给出原因。
- `package.json` 的 `fileAssociations` **只对安装版（NSIS）生效**；当前产物是 portable
  ⇒ 实际生效的是应用内「注册/注销（当前用户）」按钮。两者都留：前者给将来的安装版。

## 5. 开机自启

`app.setLoginItemSettings({openAtLogin, path})`，`path` 同上必须用**原始 exe**。
写完**回读**（`getLoginItemSettings`）：系统没接受时要如实报出来，不能让界面显示成功。
开发态同样拒绝（注册 electron.exe = 开机弹一个空 Electron）。

## 6. 「双击 txt 打开」链路

```
Explorer 双击 → argv 里带路径（开发态/打包态下标不同 ⇒ 按「后缀 + 文件存在」筛，不按下标）
 → requestSingleInstanceLock：已有实例 ⇒ second-instance 事件把 argv 转给第一个实例，本进程退出
 → 主进程读字节（上限 = 服务端 bodyLimit 256MB，有测试钉住不许漂移）
 → IPC 发给渲染进程 —— 但只在它**握手后**发（rendererReady），否则启动期那几百毫秒会丢文件
 → 前端用 utils/local-book-key.ts 算 bookUrl（全仓唯一一份式子）→ importLocalBookFile 上传
 → hydrateShelf 对齐 → openShelfBook(read:true) 直接续读
```
- 主键式子原先只在 `ShelfView.vue`，`#209` 抽到 `utils/local-book-key.ts`：
  抄第二份 = 「写侧/读侧各写一遍必然漂移」⇒ 会出现「点按钮导入的在书架、双击导入的不在」。
- 编码走**自动探测**（双击路径没有编码选择）。探测在「无 BOM 的 GBK / Big5」上可能互误判（`#234`）
  ⇒ 乱码时到书架走「导入本地书」显式选编码。
- 只登记 **txt / epub**（引擎真支持的两种）。把 pdf 登记进去只会让双击后得到「暂不支持」—— 比不登记更糟。补格式与 `#212` 同步改**一处**。

## 7. 验证阶梯（**别把低级证据当端到端通过**）

| 级 | 手段 | 能证明什么 | 跑法 |
|---|---|---|---|
| L1 | `apps/desktop/tests/desktop-lib.test.mjs` | 决策对（偏好/argv/注册表计划/菜单结构）；含「上限常量不许与服务端漂移」的直接读源码断言 | `pnpm --filter @yuedu/desktop test` |
| L2 | `apps/desktop/tests/main-smoke.test.mjs` | 用 Electron **桩**真跑 `main.js`：启动链走到开窗、IPC 通道齐备、托盘/快捷键被调用、双击文件经握手送到渲染进程、偏好真落盘 | 同上 |
| L3 | `scripts/probe-209-desktop.mjs` | **真 Electron**：托盘建成 · 快捷键 register+isRegistered · 书进服务端书架（`origin=loc_book`）· index 0 正文非空 · 设置页出现「桌面端」 | `node scripts/probe-209-desktop.mjs` |
| L4 | 手工（§9） | 视觉与真实交互 | — |

- ★ L3 有一条**防空转断言**：报告必须 `isElectron === true`（普通 node 也能写出同样的 JSON）。
- ★ L3 隔离同基线：临时端口 + 临时数据目录 + 临时偏好；`YUEDU_ALLOW_MULTI_INSTANCE=1`
  才能在用户**正开着**桌面端时起临时实例（否则第二个实例秒退，拿到的是「什么都没发生」的假结论）。
- ⚠️ **开发机（Agent 沙箱）起不了 Electron**：清掉 `ELECTRON_RUN_AS_NODE` 后直接跑仍是秒退、无输出、无 CDP
  ⇒ L3 只能在**有桌面会话**的机器上跑。本机可跑的是 L1/L2。

## 8. 已知缺陷与修复

- **`#299`（并入 `#209` 交付）`registerRenderer()` 被调用但从未定义**：`git log -S` 确认自首次提交起就没有。
  两层后果：① 复用外部服务（用户自己跑 `start-server.bat`，本仓最常见）时渲染桥端口从未告诉服务端
  ⇒ `java.webView` 类源拿不到渲染；② `ReferenceError` 把 `whenReady` 的启动链**整条打断**
  ⇒ 后面的 `createWindow()` 执行不到 ⇒ **桌面端打不开窗口**。已实现为 `POST /api/internal/renderer`。
- **`quitting` 只在 `will-quit` 置位**（`#209` 新写时被 L2 抓到）：Electron 顺序是
  `before-quit` → **关窗口（可 preventDefault）** → `will-quit` ⇒ 关窗那步标记还是 false
  ⇒ 被 `closeToTray` 拦下 ⇒ **点退出退不掉**。已改为 `before-quit` 置位。
- 「失败不能让窗口不见」是这一类的通用教训：`bootstrap()` 里**每一步各自 try/catch，`createWindow()` 放最后**。

## 10. 与独立服务 / bat 的数据目录与端口（现行口径）

> 完整论证（11-17 只读核查，逐条带证据）已归档
> [`archive/desktop-vs-server-data-relations-20261117.md`](../archive/desktop-vs-server-data-relations-20261117.md)；这里只留结论。

- **同一份 `server-bundle.mjs`**：桌面端先 `GET /api/system/identity` 探 3000，**身份 + dataDir 一致才复用**，
  否则自己拉起；之后 bat 侧见 `mode=desktop` 拒绝 kill（桌面看门狗 3s 会重启，杀了只会拉锯）。
- **端口**：Web/服务壳默认 **3000**，PC 客户端默认 **3100**，都可在设置小窗改；
  优先级 `PORT` 环境变量 > `serverPort` 偏好；`start-server.bat` 的 3000 也可被 `PORT` 覆盖。
- **数据目录三态**：打包态 `userData/yuedu-data`（`yuedu.db` / `audio-cache/` / `logs/` / `server.log` / `kv.json`）；
  开发态仓库 `data/`；`start-server.bat` 默认 `F:\yuedu_PC\data`（`YUEDU_DATA_DIR` 可覆盖，`server.pid`、`cookies.json` 跟随）。
  `resolveDataDir()` 是唯一实现，别在各处另算。
- **同目录判定**：`instanceId = sha1(dataDir).slice(0,8)`；顶栏徽标显示「形态 · 端口 · 目录尾名」，
  两端指向同一目录时转红 —— **只告警、不阻止**（并存场景按「手动迁移」定位）。
- **能通过导入/导出同步**：用户快照（书架+进度、书签、划线、净化/高亮/字典规则、分组、阅读记录、阅读偏好；正文永不带）、
  WebDAV 整库（可选目录 / Cookie / 源变量，后两者需口令）、书源 JSON、单书 txt/epub、主题。
- **不同步**：章节正文缓存、音频缓存、本地书文件、浏览器 profile/登录态、日志与 `server.pid`、桌面端偏好、未加密的 Cookie/源变量。

## 9. 手工验收清单（L4）

1. `pnpm --filter @yuedu/desktop install` 后 `start-desktop.bat` 打开 → 任务栏抽屉里能看到书本图标；
2. 点窗口 X ⇒ 窗口消失、托盘气泡提示一次；双击托盘图标 ⇒ 窗口回来；
   托盘右键 → 退出 ⇒ **真的退出**（进程消失）；
3. 设置 → 桌面端 → 填 `Control+Shift+Q` → 应用 ⇒ 显示「已生效」；
   切到别的窗口按它 ⇒ 阅读被唤出；再按一次 ⇒ 收起；
4. 设置 → 桌面端 → 注册文件关联 ⇒ 显示「已注册」；
   资源管理器右键一个 `.txt` → 打开方式 ⇒ 列表里有「阅读 YueDu」；选它 ⇒ 书进书架并开始读；
5. 把 `.txt` 拖到 `release\YueDu-portable.exe` 上（等效双击）⇒ 同上；
6. 浏览器打开 `http://127.0.0.1:3000` → 设置页**没有**「桌面端」这一项（预期如此）。
