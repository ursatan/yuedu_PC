# 2026-11-29-05 · #891 S6：jar 站点接入引擎（四段串成一条链）

> 承接 S1~S5。此前「jar 下载 / DEX 转换 / 侧车调用」三段各自验证过，但**没串起来**，
> 所以 1890 个 jar 站点在引擎里仍然是「需要 JVM 侧车」的一句提示。本轮把它们接成一条链。

---

## 1. 链路

```
engine-tvbox  jarList()
   └─ JarRuntime.prepare({jar, api, ext})        ← 接口，引擎只描述「要什么」
        ├─ jarStore.ensure(jar)                  下载/缓存/md5 校验
        ├─ isDexJar ? dex.convert()              DEX 才转（普通 jar 直接用）
        ├─ ensureLibs()                          json/gson/okhttp/okio/nanohttpd
        ├─ ensureStubJar()                       Android + catvod 桩（内容哈希缓存）
        └─ sidecar.start()                       常驻 JVM
   └─ JarRuntime.call(className, method, args, extend)
```

为什么用接口而不是在引擎里直接起进程：引擎要能被单测**喂假运行时**跑通全链路
（7 个用例），而进程生命周期只在 server 一处管理。

---

## 2. 三个真缺陷（都是实测撞出来的，不是设想）

### ① `extend` 没传 ⇒ 分类页必空
多数 spider 在 `init(context, extend)` 里把 `extend` 当**站点 API 地址**。
我们一直传空串，表现是 `homeContent` 正常（分类是硬编码的）、`categoryContent` 永远空。
现在协议里带 `extend`，引擎把 `site.ext` 透传下来。

### ② spider 把失败写成日志而非异常
灌完桩之后 `category` 仍然静默空，看不到任何异常。
把 `SpiderDebug` 桩改成 `SPIDER_DEBUG=1` 时输出到 stderr —— 这类「内部 catch 了」的故障
只能靠日志定位，不能只靠异常栈。

### ③ 桩 jar 的缓存键不能用 mtime
`git checkout` 会把桩源码的 mtime 改回旧值，用 mtime 判缓存会导致
「改了桩却还是老行为」。改为**全部桩源码的内容哈希**。

---

## 3. 响应解析（唯一完全可测的一段）

`jar/response.ts` 处理真实样本里的四类脏数据：

| 情况 | 处理 |
|---|---|
| `""` / `"null"` | 空列表 + reason「方法未实现或站点无数据」 |
| 非 JSON（站点返回 HTML） | 空列表 + reason 带前 80 字 |
| `pagecount` 是字符串 `"12"` | `Number()` 收口 |
| 字段名 `id/name/pic` 简写 | 与 `vod_*` 一同兼容 |
| 只给 `class` 不给 `list` | 保留分类（首页常见），不算失败 |

---

## 4. 离线端到端实测（不需要网络，可复现）

用本地语料 `Hk.jar`（DEX，只有 `classes.dex`）走完整链：

```
isDex: true
[rt] dex2jar 就绪 → 转换 → converted/v1/a2aa9344…/classes.jar
[rt] 下载依赖 json / gson / okhttp / okio / nanohttpd
[rt] [jvm] 已加载 classes.jar
候选类: AliPS, Alist, AppYs, AppYsV2, BLSGod, BTLYs
  AliPS : items=0 （spider 返回空结果）
  Alist : items=0
  AppYs : items=6 → 首条「电影」（分类被正确映射成条目）
```

**结论**：链路（下载→转换→桩→进程→反射→JSON→统一条目）是通的。
`categoryContent` 返回空是**该 2023 jar 的上游站点失效**，不是链路问题——
这与 S5 的结论一致（语料远程地址大量失效）。

---

## 5. 已知限制

1. **classpath 变化要重启进程**（`URLClassLoader` 启动时固定）。当前按「换 jar 就重建」保证不串类，
   代价约 1s/次；按 jar 分池是后续优化。
2. **sidecar assets 从仓库路径取**（`packages/sidecar-jvm/assets`）。发布打包需要把该目录带上，
   且**用户机要有 JDK**（`javac` 编桩）。这两条在出包时是硬约束，未处理。
3. batch-child 进程未注入 jarRuntime：批处理里 jar 源仍显示「需要 JVM 侧车」。

---

## 6. 检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **123**（+14） |
| `server` | **322**（+3 isDexJar） |
| `facade` / `sidecar-jvm` | 154 / 12 |

`pnpm -r typecheck` 全过。

---

## 7. 下一步

1. **detail / play**：jar 源的 `detailContent(ids)` / `playerContent(flag, id, vipFlags)` ——
   链路已通，只差字段映射与选集解析（`vod_play_from` / `vod_play_url` 的 `$$$` / `#` 分隔）；
2. **按 jar 分池**：同一 jar 的多个源共享进程，避免每换源重启；
3. **打包约束**：sidecar assets 随包、JDK 检测与友好提示（无 JDK 时明确告知而不是报 `javac ENOENT`）。
