# 2026-10-18（`#514` P1-2 浏览器拓扑 context 化：3 实例 1128MB → 1 实例 370MB）

## 为什么这次这样做（`#491` 的教训）

`#491` P1-a 曾经实现过「宿主 + 按源 context」并冒烟通过，但因为**直接改默认路径**被整体回滚
（备份分支 `backup-before-rollback-2110`）。纪律从此确立：架构级改动必须
**设置开关 + 隔离实例 A/B 对照，数据达标才谈默认**。

本次严格按此执行：**开关默认关**（只有 `YUEDU_BROWSER_CONTEXT=1` 才启用）。

## 现状与目标

现状：`sessions` 按 `sessionKey`（`src:<sourceId>` / `anon`）各起一只 Chromium，
各自 `--user-data-dir` 独立 profile ⇒ **10 个渲染源 = 10 个浏览器进程组**。

目标：**1 个共享宿主 + 每源一个 `Target.createBrowserContext`**（cookie/storage 仍隔离）。

## 实现（`apps/server/src/browser-session.ts`，10 处）

| # | 改动 |
|---|---|
| 1 | `BrowserSession.browserContextId?`（有值 ⇒ 该会话没有自己的进程，`wsUrl` 指向宿主） |
| 2 | `browserContextMode()` / `isContextKey()` / `targetParams()` / `acquireHostBrowser()` |
| 3 | `acquireLocked`：context 模式下 `src:` + 无头 + 非 pin ⇒ 取宿主 + `Target.createBrowserContext` |
| 4 | `getSession`：context 会话**不做接管**（否则会认领上一次独立进程遗留的端口文件） |
| 5 | `pickPageTarget`：`Target.getTargets` **按 contextId 过滤** + `createTarget` 带 `browserContextId` |
| 6 | `closeBlankTabs`：同上过滤（否则会收掉别的源的空白页） |
| 7-9 | `createRenderTarget` / 关渲染 tab 的补建 about:blank：都带 `targetParams` |
| 10 | `killSession`：context 会话走 **`Target.disposeBrowserContext`**（绝不能 `Browser.close`——那会关掉宿主，其他源全废） |

作用范围**有意收窄**：只接管 `src:` + 无头 + 非 pin（渲染/抓取）。**登录窗仍走独立进程**
（要落盘 profile、要能接管、要让用户看见窗口）。

## 验证一：隔离正确性（冒烟，`.tmp-514/smoke-ctx.mts`）

```
a/b 共用宿主 ✅ · context 独立 ✅
a 写 who=a → b 读到 who=b（a 的没串过去）✅
收掉 a：宿主仍在 ✅ · b 仍可用 ✅
```

## 验证二：A/B 对照（3 个并发渲染源）

| 指标 | A 旧（一源一进程） | B 新（1 宿主 + N context） | 变化 |
|---|---|---|---|
| Chromium 实例 | 3 | **1** | **-67%** |
| 进程数 | 31 | **11** | -65% |
| 内存 | 1128MB | **370MB** | **-67%** |
| 每源冷启 | 1424 / 1877 / 2693ms | 2329 / **136 / 110ms** | 后续源 **-93%** |
| 收尾残留 | 0 | 0 | — |

## 验证三：渲染链路（`render()` 走 createRenderTarget + context）

```
A 旧：r-a ✅ 1138ms · r-b ✅ 2703ms
B 新：r-a ✅ 935ms  · r-b ✅ 881ms
```

⇒ 成功率 2/2 = 2/2（不降），耗时更短。

## 结论：判据达标，但**默认保持关**

三项判据（进程 10→1、内存 -50%+、渲染不降）全部达成。仍然默认关，理由是一条**尚未验证**的风险：

> `BrowserContext` 的 cookie **只在内存**（进程退出即丢），而独立 profile 是落盘的。
> 渲染期拿到的 `cf_clearance` 等挑战凭证**不能跨重启复用** ⇒ 撞 CF 的源可能每次都要重新过挑战。

本地渲染成功只能证明机制通，**证明不了 CF 挑战复用率**。这需要真实环境观察（P1-3 凭证标准化
`Storage.getCookies` 持久化 + 下次 `setCookies` 就是为此准备的）。

**开启方式**（试跑，随时可关）：

```
set YUEDU_BROWSER_CONTEXT=1   # Windows CMD；启动 server 前设置
```

建议观察：撞 CF 的源（如 13txt）连续用几轮，看是否需要反复过验证。若明显变差 ⇒ 保持关，
等 P1-3 做完凭证持久化再启用。

## 踩坑记录

- **`killSession` 是最大的雷**：context 会话没有 `child`，原逻辑会执行 `Browser.close`
  ⇒ 把宿主整个关掉（其他源全部失效）。必须早退到 `disposeBrowserContext`。
- **`Target.getTargets` 返回所有 context 的 target**：不过滤会「认领别人的标签」，
  共享宿主下就是串会话。`pickPageTarget` / `closeBlankTabs` / 关渲染 tab 三处都加了过滤。
- **接管逻辑要跳过**：context 会话内存丢了就是没了；继续读 `DevToolsActivePort` 会认领到
  上一次独立进程的旧浏览器。
