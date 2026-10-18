# 2026-10-18（`#504` 修复七猫正文：worker `Cipher` 两处语义缺失）

用户实测：🌙 七猫 API 正文 `TypeError: ₁¹ is not a function` · ⭐官方 v3.9.61 点目录不开正文（App 端正常）。

定位（隔离实例三跳）：search/detail 正常（712 章）⇒ content 报
`Packages.javax.crypto.Cipher.getInstance is not a function`（worker 只写了构造函数 + 原型方法，
**缺静态工厂**）⇒ 补 `getInstance` 后露出 `Unknown cipher`（worker 直接传 `'AES'`，node 要
`aes-128-cbc` 这种按 key 长度拼的完整名）。

修法（完整对齐宿主 `makeCipherNs`/`makeCipherInstance`）：静态 `getInstance` + 原型
`init/doFinal`；变换串解析后拼 `aes-{128|192|256}-{cbc|ecb|gcm}` / `des-ede3-*`；GCM 密文
`ct‖tag`（tag 位数取 GCMParameterSpec.getTLen）；ChaCha20 nonce 前补计数器；`init` 兼容
`{iv,tagLength}` 与裸字节。

实测：content ⇒ **38 段 / 2522 字 / 无失败标记**。v3.9.61 这个源在库里没找到（只有 v3.1 / 四合一 /
短剧 / 高清 / 聚合），需用户确认是否已导入。

★ 教训：worker 的 `Packages.*` 子树「**有方法 ≠ 形态对**」——`Cipher` 是静态工厂不是构造函数、
算法名要按 key 长度拼。这类差异在 L1 看不见（走宿主实现），放行到 worker 才暴露成「App 能跑、PC 不能」。

---

# 2026-10-18（`#505` P0-3：发现页结果缓存 · 治「切源慢」的另一半）

`#497` 实证的「卡」是主线程停摆（已由 `#499`~`#504` 治），而「慢」是切回看过的源/分类**全量重拉**（2~5s）。
`stores/discover.ts` 加**按（源, 动作, 筛选组）的 TTL 缓存**：

- key = `sourceId|act|JSON.stringify(filters)`（切分类 / 改 `$input` / 控件 `$action` 都是不同结果集）；
- 命中 ⇒ `applyCachedDiscover` 直接把上次快照写回状态（**不发请求**，判据 <200ms）；
  命中分支同样执行「选源后自动选第一个分类」，但用缓存里的 filters 判定、不重复请求；
- `load()` 成功后写缓存（只缓存**首屏**，`loadMore` 翻页不进缓存——用户已在往下读）；
- `refreshContent()`（右栏刷新）**不读缓存**，天然绕过并在成功后更新缓存；
- TTL 10 分钟 · 上限 80 条（简单 LRU）。

⚠️ 前端改动只需 `pnpm --filter @yuedu/web build`（dist 已重建），**不用重启 3000**。

---

# 2026-10-18（`#506` P1-1 反检测补丁第一层：`navigator.webdriver` 归零）

## 做了什么

`apps/server/src/browser-session.ts` 的 Chromium 启动参数加两条：

```
--disable-blink-features=AutomationControlled   // Blink 不置位自动化特征 ⇒ navigator.webdriver === false
--exclude-switches=enable-automation            // chrome://version 与自动化探测看不到该开关
```

**为什么放启动参数而不是逐 tab 注入**：参数对**所有** target 生效，不依赖「每处 attach 都记得
调 stealth」——本仓已经有过「漏一处就前功尽弃」的教训（`#483` 的四处静默缺陷）。

## 对照验证（`.tmp-506/verify-stealth.mts`，Node 22 自带 WebSocket 直连 CDP）

```
A 仅 --enable-automation（模拟 playwright/puppeteer 的默认标记）  => webdriver = true
B 再加 --disable-blink-features=AutomationControlled              => webdriver = false
```

⇒ 判据达成。第二层（`navigator.plugins` / `languages` / `window.chrome` 痕迹，需
`Page.addScriptToEvaluateOnNewDocument`）留作 **P1-1b**。

---

# 2026-10-18（`#507` 修数据丢失：导入/编辑后重启源消失）· 用户实测立案

## 用户症状

Web 端导入 `⭐七猫[官方]v3.9.61✨`（对 `七猫[官方]v3.1` 做更新）→ 规则工坊能看到、保存也「成功」→
**重启 server** → 页面还显示（前端内存）→ **刷新页面后源消失、回到 v3.1**。

## 真因（两层，都指向 `#478` 的异步落盘改造）

1. **id 相同 ⇒ 判定 updated**：3.9.61 的 `bookSourceUrl` 生成的 id 与 v3.1 **完全一样**
   （`https___api-bc.wtzw.com_____API`）⇒ `importRows` 走 `overwrite` 分支，只改 hub 内存。
2. **该 id 是「文件源」⇒ overlay 跳过**：`persist()` 里有 `if (isFileBacked(id)) continue`
   （文件源不重复进覆盖层，**这是对的**）—— 但**没有任何代码把改动写回那个文件**
   ⇒ 内存态有效、磁盘还是旧内容 ⇒ 重启即还原。
3. **异步落盘窗口**：`#478` 为治单次 3.3s 主线程阻塞把写盘改成后台异步，**退出时不等 flush**
   ⇒ 「保存后几百毫秒内重启」也会丢（叠加因素）。

## 修法（三处，缺一不可）

| 处 | 改 |
|---|---|
| `POST /api/sources/import` | 对每个 `ok && action !== 'skipped'` 的结果：**`persistRaw(id)`（文件源写回原文件）+ `overlay.remember(id)`（用户源进覆盖层）**，然后只 `persist()` 一次 |
| `POST/PUT` 响应时机 | `await overlay.whenIdle()` —— **响应返回即代表已进磁盘** |
| `SourceOverlay.flushSync()` + 退出钩子 | `#478` 异步写的退出兜底：`SIGINT/SIGTERM/exit` 时**同步**写一次（copyFile + writeFile + rename），仅在 `persisting || dirtyAgain` 时触发 |

## 端到端实测（隔离 data + 隔离 books 副本）

```
导入 3.9.61（dedupe=overwrite） ⇒ results: [id=https___api-bc.wtzw.com_____API, action=updated, ok=true]
响应返回后立刻 grep 文件      ⇒ 3.9.61 命中 1 处   ✅（修复前是 0）
强杀进程（Stop-Process）⇒ 重启 ⇒ /api/sources  ⇒ ⭐七猫[官方]v3.9.61✨ 仍在  ✅
```

## 用户侧要做的

修好的版本上**重新导入一次**那个源（覆盖 v3.1），之后重启/刷新都不会丢。
⚠️ 我测试用的是隔离副本，**没有动你的真实 `data/sources/book-482/`**（已核对：该文件仍是 v3.1）。

---

# 2026-10-18（`#508` 七猫 3.9.61 正文失败：`java.lang.String` 缺方法）· 用户真机立案

## 症状

`⭐七猫[官方]v3.9.61✨`：目录能加载，**点目录不进正文**（停在目录页）。服务端：
`content 失败：RULE_PARSE@parse`（无细节）。

## 定位（三步，靠把 `EngineError.detail.input` 打出来才看到真相）

1. 先补可观测性：`/api/run` 的错误响应里其实**有** `detail.input`（真实 JS 错误 + 出错行 + 片段），
   只是 console 日志只打了 `code@stage` ⇒ 用 curl 取完整响应才看到：
   `qmText.indexOf is not a function｜运行期 46:12 | if (qmText.indexOf('PK') === 0)`
2. 看规则：正文是 `@js` + `new JavaImporter()` + `with (javaImporter) { … }`，
   `qmText = decode(content)`，`decode` 返回 `String(chipher.doFinal(...))`。
3. **真相**：`importPackage(Packages.java.lang, …)` 会把 **`String`** 也复制进 `with` 作用域
   ⇒ 脚本里的 `String(x)` 被解析成 **`java.lang.String(x)`**（Java 语义，返回对象）而不是 JS 原生 String。
   Legado（Rhino）里那是**真 Java String**（全套方法）；我们的 `JStringImpl` 只实现了 6 个
   （getBytes/length/charAt/substring/trim/toString）⇒ `.indexOf` 不存在 ⇒ 整条解密链断。

## 修法（类级，宿主 + worker 同步）

`makeJString()` 的 `JStringImpl` 补齐 java.lang.String 常用子集：
`indexOf / lastIndexOf / startsWith / endsWith / contains / equals / equalsIgnoreCase / isEmpty /
replace（字面量全替换，Java 语义）/ replaceAll（正则）/ split（正则+limit）/ toUpperCase /
toLowerCase / concat / matches / valueOf / [Symbol.toPrimitive]`，另加静态 `String.valueOf` / `String.join`。
worker 侧 `JStringImpl` **同步补齐同一批**（避免再次出现「有方法 ≠ 形态对」）。
`[Symbol.toPrimitive]` 让 `qmText == 'x'`、`+` 拼接、模板串都按 Java String 的值走。

## 实测（隔离实例 4012，真实 book-482 只读）

```
content ⇒ 39 段 / 2525 字 / 首段「巴蜀，历来有天府之国的美誉，其中，最有名的门派莫过于唐门。」  ✅
测试：java+hybrid+worker 113/113
```

## 顺带发现（`#509` 挂账）：stall 的新形态 = 海量小求值

用户日志（`#499` 埋点的第一份真实战报）：

```
stall  ms=5119  blocks=[{k:l1-eval, n:31,   t:693ms}, …]
recover ms=34372 blocks=[{k:l1-eval, n:1216, t:38625ms}, …]
```

⇒ **34 秒停摆里跑了 1216 次 L1 求值**（平均 31ms/次、单次 max 379ms）——
不是「单次长阻塞」，而是**次数太多**（七猫 712 章 × 每章 title/url 各一次 ≈ 1400 次）。
⇒ 这是 `#497` 没覆盖的第二类：**目录规则逐章求值**。优化方向 = 整表一次求值（Legado 的
`@js` 对**整个 result** 求值的语义），挂 `#509`。

---

# 2026-10-18（`#509` 第一刀：目录求值并发 16→4，stall 34s→15s）

## 依据（`#499` 埋点 + bench 对照）

用户日志：`recover ms=34372` / `l1-eval n=1216 t=38625ms max=379ms`（七猫 712 章目录）。
bench（`.tmp-509/bench.mts`）：同一条 2KB 正文规则 L1 单次 **3.05ms**（空脚本 1.2ms）——
**线上单次 31ms，差 10 倍**。

## 判断

`#480-b` 的 `TOC_EVAL_CONC=16` 是按 **worker 源**测的（真并行 1.54s→1.41s）。但 **L1 求值是同步的**
（`new Function` + `execFileSync` 当场跑完）⇒ 16 章 × 最多 6 字段 ≈ **96 个 in-flight 的 Promise
根本不会并行**，只是在同一根主线程排队，额外付出闭包/微任务/排队记账开销。

## 改动

`engine.ts`：`TOC_EVAL_CONC` 16 → **4**（`YUEDU_TOC_CONC` 可覆盖）；worker 源仍保留 4 路并行。

## 实测（隔离实例 4013，同一本书 712 章）

| 指标 | 修复前 | 修复后 |
|---|---|---|
| stall 停摆 | 34.4s | **15.4s**（-55%） |
| l1-eval 次数 | 1216 | 740（-39%） |
| 单次 max | 379ms | 187ms（-51%） |
| detail 总耗时 | ≈34s+ | 21.3s |

## 未达标（下一步 = `#509` 第二刀）

单次仍 26ms（bench 3ms）⇒ 目标 <5s 需把单次成本或次数再降一个量级。候选方向：
① 在 `AnalyzeRule.getString` 内部打点（`splitSourceRule` / `resolvePlaceholders` / jsEval 三段分别计时）；
② L1 eval 的 `prepared` 拼接与 `new Function` 编译缓存（lib 56KB + code 2KB）；
③ 目录 `chapterName`/`chapterUrl` 求值合并（Legado 逐字段，但我们可对「同一元素」的多个字段共享一次
   `AnalyzeRule` 分段结果）。
