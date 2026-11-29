# 2026-11-29-09 · #891 sidecar 资产随包 + 发布版路径解析

> 目标：消除「开发机全绿、发布版全红」。jar 路线依赖 `packages/sidecar-jvm/assets`
> （`SpiderRunner.java` + 桩），只认仓库路径的话，安装包里永远找不到它，
> 而测试全在开发机上跑 —— 这类事故最难被发现。

---

## 1. 三件事

### ① 资产进包
- `prepare-dist.mjs`：把 `packages/sidecar-jvm/assets` 拷到 `apps/desktop/sidecar-assets/`；
- `build.files` + **`asarUnpack`** 加 `sidecar-assets/**/*`。

★ **必须 unpack**：`javac` 读不了 asar 虚拟文件系统。若只加 `files`，
运行时会变成「文件明明存在却打不开」，比「文件不存在」更难查。

（`apps/desktop/sidecar-assets/` 已加进 `.gitignore` —— 它是构建副本，源在仓库里。）

### ② 发布版路径解析
`server/sidecar-assets-path.ts` 按顺序找：

```
YUEDU_SIDECAR_ASSETS（显式覆盖）
→ <resources>/app.asar.unpacked/sidecar-assets
→ <resources>/sidecar-assets
→ <exe 同级>/resources/app.asar.unpacked/sidecar-assets
→ <repo>/packages/sidecar-jvm/assets
```

判定「可用」不是看目录存在，而是**要求 `SpiderRunner.java` 与 `stubs/` 同时存在** ——
半拷目录同样会让 javac 失败。

缺失时**启动日志列出找过的每一个路径**。这行日志是给未来的自己看的：
真出问题时不用猜「它到底在哪儿找」。

### ③ batch-child 注入 jarRuntime
批处理子进程此前只注册 `new TvBoxEngine()`，导致巡检/基线里 jar 源一律报
「需要 JVM 侧车」。现在与主进程同构注入。

顺带把 `findRepoRoot` 从 `index.ts` 抽成 `repo-root.ts` 供两边共用 ——
它原来的注释已经写清了「为什么不能按层数上跳」（bundle 形态下会落到盘根）。

---

## 2. 实测

出包 `1.0.26112901`（117MB）后检查包内：

```
resources/app.asar.unpacked/
  ├─ sidecar-assets/SpiderRunner.java
  ├─ sidecar-assets/stubs/{android,com}/…
  ├─ server-bundle.mjs
  └─ web-dist/
```

再用**真实出包目录**（不打桩）跑一次解析：

```
picked  = …/release-1.0.26112901/win-unpacked/resources/app.asar.unpacked/sidecar-assets
missing = false
usable  = true
```

开发形态也确认过：启动日志 `[tvbox-jar] 适配层资产：F:\yuedu_PC\packages\sidecar-jvm\assets`。

---

## 3. 检查

| 包 | 数量 |
|---|---|
| `core` / `engine-tvbox` / `facade` | 1392 / 138 / 154 |
| `server` | **327**（+5 资产定位） |
| `sidecar-jvm` | 15 |

`pnpm -r typecheck` 全过。

---

## 4. 一个没做成的事（如实记）

按出包约定要「只留最近三个 release」，`release-1.0.26112701` 该删。
但本环境的删除被回收站程序拦住两次（`safe-delete: trash-failed`），
`rm -rf` 也会被 shim 拦截。**没有硬来**：目录还在，需要手动清理。

> 现在有四个：`26112701 / 26112702 / 26112801 / 26112901`。

---

## 5. 下一步

1. 手动清掉 `apps/desktop/release-1.0.26112701`；
2. jar 源在**发布版**里跑一次冒烟（需要 JDK 的机器上启动安装包，导入一条含 jar 的源）——
   目前只验证了路径可达与资产完整，未验证「安装后的 exe 真的能起 JVM」；
3. 回主线：C4 catvod（35 站）/ drpy detail / E CPython / F 播放链 / G 直播。
