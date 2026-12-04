# 2026-12-04-17 · `#952` 体检卡「排队中 0/3」真因（主线程同步 HTTP）+ 右对齐 + javac 兜底 + `#941` 结案

> 用户实测：点体检 86s 仍「排队中 0/3」、点「中止」没反应；顺带要两处右对齐、修 javac 探测，
> 并问那一屏日志是什么、`#939`/`D16` 是什么。

## 1. 体检卡死：不是队列问题，是**主进程被同步 HTTP 按死**

证据（用户日志同一时间段）：

```
[stall] stall ms=5244 blocks=[{"k":"l1-eval","n":5,"t":39383,"m":30784},{"k":"sync-http","n":8,"t":49508,"m":20009},…]
[2026-12-04T10:16:40] [stall] stall ms=5014 blocks=[{"k":"sandbox-host","n":7,"t":122414,"m":39170},…]
```

`sync-http 单次 m=20009ms`、`l1-eval m=30784ms` —— 源 JS 里的 `java.ajax` 走**同步 curl**
（`#887` 同类问题）。旧体检直接在**主进程**跑 `hub.verifySource`，一条 20s 同步请求就把事件循环
按死 ⇒ 3 个 worker 全推不动（`done` 永远 0）、轮询请求排队、`cancel` 请求也进不来（所以「点中止没反应」）。

`/api/sources/verify-batch` 早就为此改成子进程（`#746` B1），**体检这条链路漏了**。

**修法**：
1. 体检按 `chunk = concurrency` 分批交给 `batchRunner.verify`（子进程跑源 JS / 同步 HTTP），
   主进程只做外呼与写健康表；每批完成即 `done += n`（UI 有进度）；
2. 子进程带回的 `changed`（注释/分组打标）由主进程回放并落盘，与 verify-batch 同口径；
3. 取消：排队中也立刻置 `cancelled`（旧实现要等队首，看起来像没反应）；
4. 前端取消**乐观更新**（先本地改状态，服务端回包再校正），即使服务端繁忙也不会「点了没动」。

## 2. 两处右对齐

- 「网盘扫码登录」三行的按钮组：`.pan-ops { margin-left: auto }`（整组贴右，不再跟标签挤在一起）；
- 「网盘 Cookie」的「保存」按钮行：`justify-content: flex-end`。

## 3. `javac` 探测兜底（挂账项修复）

`probeJavacVersion()`：先 `execFileSync(javac, ['-version'])`，失败再 `execSync('"<path>" -version')`。
理由：JDK 装在 `D:\Program Files\…`（含空格）+ 从非 cmd 环境拉起时，直接 spawn 会失败，
报错只有一句 `Command failed: …javac.exe -version`；走 shell 由 cmd 处理引号即可。
仍然失败则抛**第一次**的错误（`ENOENT` 的提示更准确）。

## 4. 那一屏日志是什么（用户问）

| 前缀 | 谁打的 | 在干什么 |
|---|---|---|
| `[legado-js] https://v1.qingtian618.com/search?…` | 源 `🔅光遇聚合` 自己的 **JS**（`java.ajax` 多线路测速） | 该源内置 v1~v7 七条线路，逐条试；失败就打「线路报错，自动切换下一个」。这是**源作者写的逻辑**，不是我们的 |
| `[legado-toast]` | 同上，源脚本调 `java.toast` | 「您还未登陆番茄账号」「发现样式获取失败」等，是源在喊话 |
| `[rpc-http]` | 引擎 HTTP 层（`js-file.ts` / 各 fetch 封装） | 超时/空 body 的告警，`已按空 body 继续` 表示不中断流程 |
| `[jslib-mirror]` | `core/net/jslib-mirror.ts`（`#732`） | 外链脚本落镜像 / 命中兜底（`已回写镜像`、`镜像兜底命中`） |
| `[sandbox-*]` | 引擎 JS 沙箱（worker） | `线路不可用: https://v1.vossc.com | SyntaxError…` 这类是源脚本自己解析返回体失败 |
| `[stall]` | 主进程 stall 看门狗（`#746`/`#770`） | **主线程被同步调用占用**的取证行：`k=l1-eval/sync-http` 是阻塞来源、`t` 累计、`m` 单次最长 |
| `[doctor]` / `[batch]` | 巡检（`#552`）与批处理子进程 | `巡检 #1：884 源 · error 17 源/25 条 …`；`任务完成 kind=patrol` |
| `[url-interp-ERR]` | URL 模板插值 | 源规则里用了未定义变量（`host is not defined`） |

一句话：**这些不是报错刷屏，是「源脚本 + 引擎 + 巡检」在正常干活时的日志**；其中 `[stall]` 那几行
正是体检卡死的证据。

## 5. 挂账清理

- **`#941` 结案**：可修项已清零，余项全部站点侧 / ARM native（已定性不做），从 backlog 删除，归档说明写进 §5。
- **`#936` 已结案**（上一轮定性不做，§7 有结论与重开条件）。
- **`#939` 保留**，等 `D16` 拍板：
  - `D16` = 「95 个 Guard 源」的**选型决断**（A=承认 ARM-only 无解 / B=纯 Java 配置等价 / C=上 Android 侧车）；
  - 待做的「文案类改动」= 缺 jar 时不再报 `ClassNotFound`，改成「该源需要 jar（可到源站下载 / 用本地蜘蛛导入）」的专项提示。

## 6. 验证

- `server` / `web` / `sidecar-jvm` typecheck 通过；`apps/web` 792/792。
- **未验证**：改后的体检在真机上是否立刻出进度（需要你在 3000 重启后再点一次体检）。
