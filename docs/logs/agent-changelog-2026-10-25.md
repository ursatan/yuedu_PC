# 2026-10-25 变更日志

## 1 · `#611` step2：真源码验收 + 翻默认（worker 侧 = step3，挂账）

**验收做法**（离线、确定性、可复跑）：`tmp/probe-611-real-sources.mts` ——
482 源里 **32 个带内联 jsLib 的真实源**，逐个用真 jsLib 文本跑一段探针代码
（只测本改动的三件事：`this.*` 可见性、`new Map` 双语义、绑定可见），
**对拍 chain 关 / chain 开两条路径 ⇒ 32/32 完全一致**（含源库自带 `function Map` 的晋江，
即 `#601` 那条链）。护栏二：core 全量「开 / 关」两种模式各跑一遍（985 全绿）。

**翻默认**：`YUEDU_JS_CHAINSCOPE=0` 才关（默认开）。jsLib 的顶层声明从此**不再**写真 `globalThis`。

⚠️ **未覆盖**：worker 侧仍是「lib 与 code 同一 eval 作用域」（宿主把 lib 拼进 code）⇒
带 `java.ajax` 的规则走 worker 时仍是旧语义 ⇒ 记 `#611` step3。

## 2 · `#613` / `#615`：java 文件面补齐（getFile/readFile/getTxtInFolder + zip）

新增 `packages/core/src/selector/java-file.ts`（上游 `JsExtensions.kt:802-925` 文件组、
`:877-995` zip 组）。三条上游硬语义照做：

- **越界路径抛「非法路径」**（上游 `SecurityException`）—— 不给书源脚本任意读文件的能力，
  与 `#612` 的 ClassShutter 同一立场；安全目录 = `YUEDU_JAVA_FILE_DIR`（默认 `<DATA_DIR>/java-files`）。
- **缺失语义**：`readFile` → `null`（上游 `ByteArray?`），`readTxtFile` → 空串。
- **读顺序**：① 文件层（`downloadFile`/`importScript`/`cacheFile` 的落点，既有行为不回退）
  → ② 真文件系统（安全目录内）⇒ PC 端的本地书 txt/epub 走 ②。

有意偏离（都写进注释）：`getTxtInFolder` **不删目录**（上游读完 `FileUtils.delete`，源脚本触发的删除不可控）；
7z/rar **无解码器**（上游靠 `LibArchiveUtils`）⇒ 留痕返回空，不静默假装成功；
zip 的 URL 分支受「同步传输只有文本面」限制 ⇒ 留痕 warn（hex 分支无损，是语料主要形态）。
另外顺手挡了 **zip slip**（上游没挡）。

worker 侧：新增 9 个 rpc 方法搬运到宿主（判据全在宿主）；`getFile` 的 File 形态对象
**不可结构化克隆** ⇒ worker 路径退化成绝对路径字符串（等价 `String(f)`），已写明。

语料复查：`java.getFile/readFile/getTxtInFolder/unzipFile/getZip*` 在 482 源里 **0 命中**
（`imported-sources.json` 里 3 处 `getFile` + 2 处 `readFile` 全是 try/catch 兜底用法），
所以这是**补齐上游 API 面**，不是修故障。

## 3 · `#624` 真隔离（`node:vm`）：可行性审计完成，**不本轮落地**

探针 `tmp/probe-624-vm.mts` + 审计 `docs/live/vm-isolate-audit-2026-10-25.md`：

- ✅ 隔离**成立且干净**：`process`/`globalThis.process`/`require`/`Buffer` 全 `undefined`；
  `({}).constructor('return …')()` 逃逸直接 THROW；宿主函数**可以**穿过上下文边界（java.* 活路在）。
- ❌ 两个**量化** blocker：① `createContext` **2.27ms/次**（当前单次求值 0.1~0.2ms ⇒ 20 倍劣化）；
  ② 跨上下文 `instanceof` **失效**（`vm数组 instanceof Array = false`、`e instanceof Error = false`）。
- 方案已定：**按源复用 context** + **instanceof 判据逐处排查** + 与 `#611` step3（worker 侧重写）**一起做**
  （避免「先仿真一遍、再 vm 一遍」两趟改造）。回退开关 `YUEDU_JS_VM=0`。

> 口径（沿用 `#612`）：**有 blocker 就把 blocker 量出来写清楚并挂账**，不上半成品 ——
> 半成品会终止后续加固的动机。当前缓解＝书源默认跑 worker（`process.exit()` 只杀 worker）。
