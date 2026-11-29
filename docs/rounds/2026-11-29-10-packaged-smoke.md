# 2026-11-29-10 · #891 发布形态 jar 冒烟（补上最后一环）

> 上一轮把资产打进了包，但只验证了「路径可达 + 资产完整」。
> 真正的风险是**安装后的 exe 能不能起 JVM** —— 尤其 `asarUnpack` 是否真的让
> `javac` 读得到文件（读不到的表现是「文件存在却打不开」，比不存在更难查）。

---

## 1. 做法：不打桩地走发布形态

`scripts/smoke-packaged-jar.ts`：

1. 自动找最新的 `apps/desktop/release-*`（`win-unpacked/resources` 存在者）；
2. 调 `resolveSidecarAssets` 时**故意把 `repoRoot` 指向不存在路径**，逼它只能走发布形态；
3. 用解析出来的目录（`app.asar.unpacked/sidecar-assets`）编桩、起 JVM；
4. 拿本地 DEX jar（`data/TVBox` 里第一个）跑 `prepare` + `homeContent`；
5. 返回内容过短就判失败（防止「进程起来了但 spider 没跑」被误判为成功）。

需要本机 JDK，但**不联网**（用本地语料 jar）。

---

## 2. 实测结果

```
release : F:\yuedu_PC\apps\desktop\release-1.0.26112901
assets  : …\win-unpacked\resources\app.asar.unpacked\sidecar-assets
missing : false
[rt] [jvm] 新建进程（池内 1/3）…\converted\v1\a2aa9344…\classes.jar
✅ com.github.catvod.spider.AppYs homeContent 9962 字节，用时 806ms
```

三点被证明：

| 结论 | 意义 |
|---|---|
| 资产在 `app.asar.unpacked` 里能被解析到 | 打包配置生效 |
| **javac 能在该目录编桩** | `asarUnpack` 真的解锁了文件读取 |
| JVM 起得来、spider 跑得出真实 JSON | 整条 jar 链路在发布形态下可用 |

> 仍未覆盖：Electron 主进程里 `process.resourcesPath` 的实际取值。
> 脚本是「用同样的路径规则 + 同样的目录」，与主进程的差别只在 `resourcesPath` 由谁给。
> 这一层要么等实机安装，要么在 `main.js` 里加一行启动日志即可确认。

---

## 3. 顺带：curl 进度条静音

下载 dex2jar / 依赖 / 远程 jar 时，curl 的进度条会往日志里刷几十行百分号。
统一加 `-sS`：静默进度但**保留错误信息**（`-s` 单独用会把错误也吞掉）。

第一次跑冒烟时日志里就是一堆 `% Total % Received`，很难看出到底在干什么。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `core` / `engine-tvbox` / `facade` | 1392 / 138 / 154 |
| `server` / `sidecar-jvm` | 327 / 15 |

`pnpm -r typecheck` 全过。

---

## 5. 下一步（回主线）

1. **C4 catvod**（35 站）：`CatVodSpider` 的 Java 侧实现接入，是 D 之后最大的一块；
2. drpy detail（`drpy` 源的详情/选集，现在只有列表）；
3. E CPython（Python 源）、F 播放链、G 直播；
4. 遗留小项：手动清 `release-1.0.26112701`（用户会自己清）。
