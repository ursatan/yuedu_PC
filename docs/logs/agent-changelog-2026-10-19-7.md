# 2026-10-19（`#526` P0 硬桥收口 + P1-1b 指纹第二层）

> 用户口径：「P0 未进行的；P1-1b（可选）、指纹第二层是指什么，是否进行了？**完成这两处**。」
> 回溯编号：`#526`。

---

## 0. 先回答「是什么」

| 代号 | 指什么 | 之前状态 |
|-|-|-|
| **P0-1b 硬桥**（`JavaImporter` / `Bitmap`） | L1 求值 worker 化（P0-1）没做完的部分：`with(JavaImporter)` 与 `android.graphics` 位图这两座硬桥，只在**主线程 L1**存在 ⇒ 10 个源被强制锁在 L1，`execFileSync` 阻塞主线程（`#497` 实证的 stall 主因家族） | ❌ 未做 |
| **P1-1b 指纹第二层** | 反检测补丁的第二层：`Page.addScriptToEvaluateOnNewDocument` 注入 `navigator.plugins` / `mimeTypes` / `languages` / `window.chrome`（第一层是 `#506` 的启动参数，只解决 `navigator.webdriver`） | ❌ 未做 |

两处都属于此前写在文档里、代码没落地的那一类，本轮一并补上。

---

## 1. worker 侧 `JavaImporter`（10 源 → 放行 4 源）

`packages/core/src/sandbox/worker-pool.ts`

1. 新增 `__yueduJavaImporterCtor`：`importPackage(pkg)` 把包对象的 own 属性挂到 importer 自身 ⇒
   `with(importer){ 裸类名 }` 在 worker（非严格模式）里能解析。连同 Rhino 全局 `importPackage` 一起挂进 `full`。
2. **关键坑**：worker 的 `java.lang.String` 原来是普通构造器。`with` 作用域把 `String` 换成 Java 版后，
   脚本里的 `String(x)`（七猫正文 `String(chipher.doFinal(...))`）会落到 `this === globalThis` 或抛错
   ⇒ 解出来是 `undefined` ⇒ 整章空。改成 L1 `makeJString` 同款「new / 无 new 均返回实例」+ 静态方法（`valueOf`/`join`）。

## 2. worker 侧 `Bitmap/Canvas`（**不重写实现**）

位图**不做第二份**：worker 只持整数句柄，每次操作 `rpc('bitmap', …)` 回宿主执行 —— 与 jsoup 的 `#333` 同一个思路。

- worker 侧：`androidNs.graphics` = `BitmapFactory.decodeByteArray` / `Bitmap.createBitmap` / `Canvas.drawBitmap|drawColor` / `Bitmap.compress`，全部转 `rpc('bitmap')`。
- 宿主侧：`selector/js.ts` 加 `bitmap` 分支 + 句柄表（`Map<id, AndroidBitmap>`，上限 24 张 / 128MB，按插入顺序淘汰），
  直接调 `android-graphics.ts` 的**唯一实现**；`compress` 结果 base64 回传（SAB 回包是 JSON，二进制传不了）。
- 为什么要绕 RPC：`jpeg-js`/`pngjs`/libwebp wasm 只在宿主 bundle 里；在 worker 里重写一份必然漂移
  （本仓已有教训：`#158` 就是被「两处各写一份后来漂了」的旧理由锁住 6 个源）。

## 3. 路由判定（带安全网 + 一键回退）

`selector/java-bridge.ts` 的 `needsJavaBridgeL1`：

- `JavaImporter` **不再无条件留 L1**：提取 `importPackage/importClass/new JavaImporter(...)` 的命名空间，
  逐个比对 `WORKER_WITH_SAFE_NS`（只有 worker 有全套实现的包才放行）；
- 加 `WORKER_WITH_UNSAFE_NS` 硬否决（`java.util.concurrent`、`java.security.spec`、`okhttp3` …）
  —— 因为安全名单是前缀匹配，`java.util` 会顺带放行 `java.util.concurrent`；
- deny 名单（未实现的 java.util 类名）**只在 `with {}` 正文里判**：整段脚本上的 `new Date()`
  是纯 JS，会误伤（七猫 jsLib 里就有）⇒ 这条拍 `withBodies()` 取花括号正文；
- `Bitmap/Canvas` 不再无条件留 L1；
- 补两条**包级**前缀 `javax.crypto` / `javax.crypto.spec`（源里写的是包名不是类名，类级匹配不上⇒ 白锁）。

**回退开关**：`YUEDU_WORKER_HARDBRIDGE=0` ⇒ 退回旧行为（硬桥一律 L1）。

**语料实测（`data/sources/book-482`，485 文件，逐源 `jsLib + 全规则`）**：翻转 **4 源**

| 源 | 变化 |
|---|---|
| ⚡📂茄子免费小说 / ⭐七猫[官方]v3.9.61✨ / ⚡📂星空小说 | L1 → worker（`java.lang`+`java.util`+`javax.crypto*`） |
| 🎨🔞禁漫天堂 | L1 → worker（`java.io`+`android.graphics`） |

**继续留 L1（不是漏做，是判据不让）**：海棠搜书（`java.util.concurrent`）、西瓜小说（`java.security.spec`）、
乐读（`java.security.interfaces`）、阅文/木里（**okhttp3 未实现，挂账待排**）、爱腐文（`android.webkit.CookieManager` 路径未覆盖）。

## 4. 证据（真跑出来的，不是文档写完就算）

- 新增 `packages/core/src/__tests__/worker-hardbridge-526.test.ts`：**worker 与 L1 逐项对拍**
  （① 七猫 3.9.61 正文 `with(JavaImporter)`+AES/CBC+`String(…)`；② 禁漫天堂 `imageDecode` 位图往返）
  ⇒ 两条都相等。★ 只测 worker 等于把源从「能用」改成「不能用」，必须两边一起跑。
- `java-bridge-routing.test.ts` 按新契约改（②③⑥ 旧断言锁的是「硬桥必留 L1」，已过期）；新增 ③b（deny 名单）、③c（回退开关）。
- **core 全量 741 个测试通过**；`pnpm check:docs` / `check:caps` 全绿。
- `stall-report.log` 现有 291 次事件（10-18 UTC 18 次、10-19 至今 1 次）；最近一条的主块仍是
  `l1-eval 5.1s / sync-http 4.0s` ⇒ 剩余 stall 依旧是 L1 同步家族，正是本改动继续压缩的那一类。

---

## 5. P1-1b 指纹第二层

`apps/server/src/browser-session.ts`：`STEALTH_SCRIPT` 经 `Page.addScriptToEvaluateOnNewDocument` 注入，
★ 挂在 `attachPageSession`（登录/取 cookie 主路径）与渲染 tab 的 attach 两处，按 `BrowserSession.stealthTargets` 幂等。

★ 策略：**只补缺失项，绝不篡改已有值** —— 硬造一个与真实环境矛盾的指纹（plugins 个数与 UA 不符等）
会把「本可放行」的站点变成**必弹验证**。这里保的是一致性，不是「像另一款浏览器」。

对照验证（`scripts/probe-526-stealth.mts`，直连 CDP、不需要起服务）：

| | `YUEDU_STEALTH=0` | 默认（开） |
|-|-|-|
| `webdriver` | false（第一层给的） | false |
| `plugins` / `mimeTypes` | 5 / 2（本机 Chromium 自带） | 5 / 2（**不动**） |
| `chrome` | object（自带） | object（**不动**） |
| `languages` | **1** ❌ | **4** ✅ |
| `__yueduStealth` | (空) | `languages` |

⇒ 注入确实生效，且只补了真正缺的那一项。开关：`YUEDU_STEALTH=0`。

---

## 6. 待办/挂账（本轮没动）

- **变更要生效必须重打 bundle + 重启服务**（旧 bundle 里没有这段代码，`3000` 无热更新）；
- okhttp3（2~4 源）按用户此前的判断保持挂账，等 P2-a 一起排；
- `#477` 观察期未走完（要求连续 3 天 0 stall），`10-21` 再结案。
