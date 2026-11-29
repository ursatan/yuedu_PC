# 2026-11-29-08 · #891 三个既存失败定性 + JDK 探测

> 上一轮记的「core 3 个失败」不能一直挂着。本轮逐个查清，结论是**没有一个是产品 bug**，
> 但每一条都是真实的测试缺陷。顺手把「缺 JDK」的报错换成人话。

---

## 1. 三个失败逐个定性

### ① `openUserStore：schema 版本已写入` —— 断言过期

```
Expected 7, got 8
```

`user-store/sqlite.ts` 的 `SCHEMA_VERSION = 8`（v8 加了 `book_memos` / `search_history`），
测试还写死 7。**改断言 + 补 v8 的注释行**，并在测试里写明：

> 这条断言的意义是「版本号被显式写出且可追踪」，加表时**必须**同步注释，
> 否则版本迁移历史就断了。

### ② `#821 选槽：单音色逐字节一致` —— 断言与 Legado 语义不符

```
actual:   ...&speed=12
expected: ...&speed=1.2
```

代码是**对的**：`speakSpeed = Math.round(speed * 10)`，这是 Legado 的绑定语义
（整数 5~50，否则 Baidu 那类 `{{String((speakSpeed+5)/10+4)}}` 会算出完全错误的速度）。
测试停留在「原样替换」的早期实现。改断言并写清 ×10 的来由。

### ③ `#386 apply(true, 空地址)：吃 http_proxy` —— 测试设计缺陷

```
assert.ok(hits() >= 1, 'env 代理应被命中')  →  false
```

写了个探针（本地 origin + 本地转发代理 + `EnvHttpProxyAgent`）：

```
dispatcher = EnvHttpProxyAgent   body = via-origin   hits = 0
```

⇒ **undici 6.28.1 的 EnvHttpProxyAgent 主动跳过 loopback 目标**。
所以「用 127.0.0.1 验证环境变量代理被命中」这件事**根本不可能成立**。

改为断言可稳定验证的契约：
- `getGlobalDispatcher().constructor.name === 'EnvHttpProxyAgent'`（装了是对的）
- loopback 请求仍能成功（跳过代理 ≠ 请求失败）

「真的会过代理」由同一文件的第 ① 条用例（显式地址）覆盖，那里 hits 断言是有效的。

---

## 2. JDK 探测（打包约束的一半）

jar 路线要在运行时**编译** `SpiderRunner.java` 与桩，用户机器必须有 **JDK**（不是 JRE）。
此前缺 JDK 报的是 `spawnSync javac ENOENT` —— 用户会以为源坏了。

`probeJdk()`：
- 找 `java/javac/jar`，跑 `javac -version`（8s 超时）；
- **结果缓存**（失败也缓存）：多仓展开时几十条源会重复问，环境不会变；
- `ENOENT` 时给可执行指引：装 JDK 17+ / 设 `JAVA_HOME` / 把 bin 加进 PATH。

`tvbox-jar-runtime.prepare` 在干任何活之前先探测，缺了就直接抛人话。

---

## 3. 检查

| 包 | 数量 |
|---|---|
| `core` | **1392 / 0 失败**（三个既存失败清零） |
| `engine-tvbox` / `facade` / `server` / `sidecar-jvm` | 138 / 154 / 322 / **15** |

`pnpm -r typecheck` 全过。

---

## 4. 下一步

1. **sidecar assets 随包**：`packages/sidecar-jvm/assets`（`SpiderRunner.java` + 桩）必须进安装包，
   并在打包后校验路径可达；否则发布版 jar 源一律报「找不到 SpiderRunner.java」；
2. batch-child 注入 jarRuntime（批处理里 jar 源目前仍显示「需要 JVM 侧车」）；
3. 之后回主线：C4 catvod（35 站）/ drpy detail / E CPython / F 播放链 / G 直播。
