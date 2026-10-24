# `#612` ClassShutter 敏感类可达面审计（2026-10-24）

> ★ 字数口径：本文属「评估 / 调研 / 审计」报告，用户 2026-10-24 拍板**详细全面、不做字数限制**
> （`scripts/docs-size.mjs` 的 `LIMIT_REPORT=30000`，文件名带 `-audit-` 生效）。
>
> 上游基准：`F:\legado`
> · `modules/rhino/src/main/java/com/script/rhino/RhinoClassShutter.kt:47-191`（黑名单 + `visibleToScripts`）
> · `modules/rhino/.../ClassNameMatcher.kt`（匹配语义）
> · `app/src/main/java/io/legado/app/data/entities/BaseSource.kt:255-325`（登录信息 AES）

---

## 0. 为什么要做这件事（威胁模型）

书源是**用户导入的第三方 JS**（一个源几百行 JS，来源不可控）。求值器跑这些 JS 时，
「脚本能碰到什么」就是一个安全边界问题。上游 Rhino 用两道闸把它关住：

1. **Rhino 自身**：脚本作用域里只有 `java` / `source` / `result` / `book` … 这几个绑定 ——
   **没有** `java.lang.Runtime`、更没有 `node:child_process`（Android 上根本没有 Node）；
2. **ClassShutter**：即便通过 `Packages.*` 显式去点某个类，黑名单上的类**不可见**（`undefined`）。

本仓是 **Node + V8**：第 1 道闸换成「`with(__s)` + `new Function`」仿真 ⇒ **Node 宿主全局仍然可见**；
第 2 道闸**此前完全没有移植**（`Packages.*` 的未知路径一律兜底成「调用 → 空串」的桩）。

所以本次审计问两个问题：

- **Q1**：`Packages.*` 侧，上游被挡的敏感类在本仓**到底能不能碰到**（会不会变成「可调用空串」）？
- **Q2**：Node 宿主侧，脚本能碰到 **`process` / `require` / `Function`** 到什么程度？

两个问题都**不靠读代码猜**，一律跑探针取证（铁律②：结论必须能独立复核）。

---

## 1. 方法：一份探针，两侧实测

探针：`tmp/probe-612-reach.mts`（临时脚本，不入库），用**真实求值器** `createJsEvaluator` 求值：

- ① `Packages.java.lang.{Runtime,ProcessBuilder,File,FileInputStream,System,Class}` 的 `typeof` 与实际调用；
- ② `Packages.java.nio.file.Files` / `javax.script.ScriptEngineManager` / `com.script.ScriptEngine` / `io.legado.app.data.AppDatabase`；
- ③ Node 全局：`process` `require` `Buffer` `Function` `globalThis` `module` `__dirname` `global`，
  以及两条逃逸路径 `Function('return typeof process')()`、`({}).constructor('return typeof require')()`；
- ④ 遍历 `makeJavaPackages()` 的 **own keys**（Proxy 兜底的假类不在 own keys 里）数出真实现节点。

---

## 2. Q1 结论：`Packages.*` 侧**没有可利用面**（但有一条语义偏离）

### 2.1 实测结果（审计前）

| 路径 | 审计前行为 | 上游 Rhino 行为 | 判定 |
|---|---|---|---|
| `Packages.java.lang.Runtime` | `undefined` | 不可见（`undefined`） | ✅ 已对齐 |
| `Runtime.getRuntime().exec('id')` | 抛 `Cannot read properties of undefined` | 同类 TypeError | ✅ 已对齐 |
| `ProcessBuilder` / `Class` / `FileInputStream` | `undefined` | 不可见 | ✅ 已对齐 |
| `Packages.java.io.File` | `is not a constructor` | 不可见 | ✅ 已对齐 |
| `Packages.java.nio.file.Files` | `Packages.java.nio.file` 是 `undefined` ⇒ TypeError | 不可见（`java.nio.file` 整包被挡） | ✅ 已对齐 |
| `javax.script.ScriptEngineManager` | 同上（undefined ⇒ TypeError） | 不可见 | ✅ 已对齐 |
| `io.legado.app.data.AppDatabase` | 同上 | 不可见（`AppDatabase` 在黑名单） | ✅ 已对齐 |
| **`Packages.com.script.ScriptEngine`** | **`typeof` = `"function"`，调用返回 `""`** | **不可见（`com.script` 整包被挡）** | ⚠️ **偏离** |
| `Packages.java.lang.System.exit(0)` | 抛 `System.exit is not a function` | 受保护名（挡） | ✅ 效果对齐，错误信息不含依据 |

遍历结果：`makeJavaPackages()` 真实现节点 **106 个**（含中间层），命中 `/Runtime|Process|File|Socket|System/` 的只有：

```
java.lang.System（4 个成员：currentTimeMillis / nanoTime / lineSeparator / getProperty）
java.net.Socket
java.net.InetSocketAddress
```

即：**唯一与「敏感名」沾边的真实现是 `java.lang.System` 的 4 个无害成员**，加上两个此前有意实现的
`java.net.Socket` / `InetSocketAddress`（它们是**桩**，语料 4 源引用；`Socket`/`InetAddress`/
`SSLSocketFactory` 在 `legado-parity` §2 已判定「同步 TCP 在 Node 做不到 ⇒ 有意不实现」）。

### 2.2 唯一偏离：`com.script` 变成「可调用空串」

上游把 `com.script`（整个包）与 `org.mozilla`、`sun`、`libcore`、`dalvik.system` 等列为前缀黑名单，
`ClassNameMatcher` 的语义是「**全名相等** 或 **前缀后紧跟 `.`**」。本仓此前**没有这张表**，
`Packages.com` 走 `nest()` 兜底 ⇒ `Packages.com.script.ScriptEngine` 得到一个「调用返回空串」的桩。

危害等级：**低**（拿不到真 Rhino 引擎，只是静默空），但它违反「上游不可见」的语义，
且是「未实现 ⇒ 静默空」这条兜底规则的**必然副作用** —— 只要黑名单不落地，任何敏感类都可能被
未来的兜底路径救活。所以**必须**把表移植过来，而不是靠「反正它也干不了什么」放行。

---

## 3. Q2 结论：Node 宿主全局**确实可达**（这是本仓真正的 ClassShutter 缺口）

### 3.1 实测结果

| 名字 | `typeof`（求值作用域内） | 说明 |
|---|---|---|
| `process` | `"object"` | **可达** ⇒ `process.exit()`（打挂服务端进程）/ `process.env`（读环境变量） |
| `globalThis.process` | `"object"` | 换名字也绕不开 |
| `Buffer` | `"function"` | 可达（低危） |
| `Function` | `"function"` | 可达 ⇒ `Function('return process')()` 逃逸 |
| `global` | `"object"` | 可达 |
| `globalThis` | `"object"` | 可达（内部实现依赖它，不能挡） |
| `require` | `"undefined"` | **不可达**（CJS 模块局部变量，`new Function` 的函数体在全局作用域，看不见它） |
| `module` / `__dirname` / `__filename` | `"undefined"` | 不可达（同上） |
| `process.mainModule` | `"undefined"` | **不可达** ⇒ `process.mainModule.require('child_process')` 这条路断了 |
| `Function('return typeof process')()` | `"string"`（即返回了 `"object"`） | 逃逸**成立**，但拿到的仍是 `process` |
| `({}).constructor('return typeof require')()` | `"string"`（返回 `"undefined"`） | 逃逸成立，但 **`require` 仍拿不到** |

### 3.2 结论

- ✅ **无 RCE**：`require` / `module` / `__dirname` / `process.mainModule` 四条路**全部不可达**（实测），
  所以 `child_process.execSync` 拿不到 ⇒ 书源脚本**不能执行系统命令**。
- ⚠️ **可达且危险的两件事**：
  1. **`process.exit()`** —— 一条规则即可让服务端进程退出（DoS）；
  2. **`process.env`** —— 读环境变量（可能含 API key / token）。
- ⚠️ **挡不住逃逸**：`Function` / `globalThis` / `constructor` 都在，
  在 `with(__s)` 这种「仿真沙箱」里做**名字遮蔽是打地鼠**（挡了 `process`，还有 `globalThis.process`、
  `Function('return process')()`）。真要关死必须换**真隔离上下文**（`node:vm` 的新 context），
  那属于 `#611` isolate 化的同一族改造。

### 3.3 处置

| 项 | 本轮处置 | 理由 |
|---|---|---|
| `process.exit` / `process.env` | **记录为残留面**，不本轮修 | 遮蔽一个名字挡不住 `globalThis.process`；做了反而制造「已加固」的错觉 |
| 真隔离（`node:vm` context） | 立 **`#624`** 挂账 | 依赖 `#611` 的 isolate 化；改完才能真正对齐 Rhino 的「作用域里只有绑定」 |
| 缓解现状 | 书源默认跑在 **worker 线程**（`#500`/`#501`/`#503` 已落地） | worker 内 `process.exit()` 只终止该 worker（池会补位），**宿主进程不挂** —— 这是当前最有效的一层 |
| `java.*` 侧黑名单 | **本轮补齐**（见 §4） | 这是能 1:1 对齐上游的部分，不做就是语义偏离 |

---

## 4. 本轮修法（`#612` 落地）

新增 **`packages/core/src/selector/java-shutter.ts`**（单一来源，宿主与 worker 共用）：

| 内容 | 上游依据 |
|---|---|
| `JAVA_SHUTTER_EXACT`（49 项全名） | `RhinoClassShutter.kt:51-111` 原样移植（含 Android/okio/hutool 项） |
| `JAVA_SHUTTER_PREFIX`（16 项包前缀） | `RhinoClassShutter.kt:113-118` |
| `isShutteredJavaPath(path)` | `ClassNameMatcher.matchInternal`：全名相等 ∨ 前缀后紧跟 `.`；**前缀项本身也算全名**（`com.script` 作为包节点就要拦） |
| `JAVA_SYSTEM_PROTECTED` = `load`/`loadLibrary`/`exit` | `RhinoClassShutter.kt:122` `systemClassProtectedName` |

接入点（**两侧都改**，否则会出现「L1 被挡、worker 可用」的不一致）：

1. **宿主** `selector/java-bridge.ts`
   · `warnMissingJavaClass()` 返回「是否被挡」，被挡 ⇒ 调用方返回 `undefined`（= 类不可见）
     而**不是**「调用返回空串」的兜底桩；
   · `nest()` / `nsProxy()` 两条 get 分支都判；
   · `systemNs()` 给 `load`/`loadLibrary`/`exit` 挂**显式抛错桩**，错误信息写清上游依据
     （原来只是 `is not a function`，归因时看不出是「被禁」还是「没实现」）。
2. **worker** `sandbox/worker-pool.ts`
   · worker 源码是字符串、import 不进来 ⇒ 用 `shutterLiterals()` 把两张表**内联成字面量**
     （与 `JSON_MAP_METHODS_SOURCE` 同手法），单一来源不变；
   · `nest()` / `nestOrg()` / `__COM_NS` / `__NET_NS` / `__JAVAX_NS` 全部带上 **path 参数**，
     逐级下钻时判黑名单。

> ⚠️ 教训（可复用）：worker 源码在 `String.raw` 模板里，**注释中禁止反引号与美元花括号**
> （会提前终止模板）—— 本次第一次修改就踩了，esbuild 报 `Syntax error "6"` 定位在注释行。

---

## 5. 验收（回归锁 `packages/core/src/__tests__/java-shutter-612.test.ts`，5/5）

| # | 断言 | 覆盖 |
|---|---|---|
| ① | 包边界语义与 `ClassNameMatcher` 一致（`java.io.File` 挡 / `java.io.ByteArrayOutputStream` 放 / `java.niofileX.Y` 放） | 判据本身 |
| ② | `Runtime`/`ProcessBuilder`/`Class` 取值 `undefined`，`Runtime.getRuntime().exec()` **抛错而非返回空串** | 危险类不可达 |
| ③ | `Packages.com.script` `typeof` = `undefined`；`Packages.com.script.ScriptEngine.eval()` **抛错** | 修掉那条偏离 |
| ④ | `System.exit(0)` 抛错且信息含 `systemClassProtectedName`；`currentTimeMillis()` 正常 | `System` 只挡三个名 |
| ⑤ | `java.lang.String` / `org.jsoup.Jsoup` 不受影响 | 不误伤 |

---

## 6. 残留面清单（给下一轮）

| 残留 | 危害 | 处置 | 编号 |
|---|---|---|---|
| `process.exit()` 可让**宿主进程**退出 | 中（DoS） | 默认走 worker 已缓解；真隔离后彻底消失 | `#624` |
| `process.env` 可读环境变量 | 中（凭据泄漏） | 同上 | `#624` |
| `Function` / `globalThis` / `constructor` 逃逸 | 中（遮蔽无效） | 与 `#611` 一并做真 isolate | `#611` + `#624` |
| `java.net.Socket` / `InetSocketAddress` 是桩 | 低 | `legado-parity` §2 已定性「同步 TCP 做不到」，保持 | — |

> ★ 判定原则：**宁可把残留写清楚并挂账，也不要做一个「看起来挡住了」的假遮蔽** ——
> 假遮蔽比显式残留更危险，因为它会终止后续加固的动机。
