# `#624` 真隔离可行性审计：能不能用 `node:vm` 关掉 `#612` 的残留面（2026-10-25）

> ★ 字数口径：评估报告，用户 2026-10-24 拍板**详细全面、不做字数限制**（`LIMIT_REPORT=30000`，文件名带 `-audit-`）。
>
> 上游基准：`F:\legado/modules/rhino/**`。Rhino 的隔离是**天然的** —— 脚本作用域里只有
> `java`/`source`/`result`/`book`… 几个绑定，Android 上没有 Node，自然没有 `process`/`require`。

---

## 0. 结论先行

| 问题 | 结论 |
|---|---|
| `node:vm` 能不能挡住 `#612` 审计出的残留面？ | ✅ **能，且挡得很干净**（见 §2 实测） |
| 那为什么**不本轮落地**？ | 两个**量化**的工程 blocker：① `createContext` **2.27ms/次**；② 跨上下文 `instanceof` **失效**（见 §3） |
| 处置 | 方案已定（§4：**按源复用 context** + **instanceof 逐处排查**），但依赖 `#611` step3（worker 侧同语义）一起做 ⇒ `#624` 保持挂账，不半途上 |

> ★ 原则：**有 blocker 就把 blocker 量出来写清楚并挂账**，不要上一个「看起来关住了」的半成品。
> 半成品比显式残留更危险 —— 它会终止后续加固的动机（`#612` 审计里已经定过这条口径）。

---

## 1. 背景：`#612` 审计留下的残留面

`#612` 的探针（`tmp/probe-612-reach.mts`）实测：

| 名字 | 求值作用域内 | 危害 |
|---|---|---|
| `process` | `"object"`（可达） | `process.exit()` 打挂宿主进程（DoS）、`process.env` 读环境变量 |
| `globalThis.process` | `"object"` | 换名字绕不开 |
| `Buffer` / `Function` / `global` / `globalThis` | 可达 | `Function('return process')()` 逃逸成立 |
| `require` / `module` / `__dirname` / `process.mainModule` | **不可达** | ⇒ `child_process` 拿不到 ⇒ **无 RCE** |

在 `with(__s)` 这种**仿真沙箱**里做名字遮蔽是打地鼠（挡 `process` 还有 `globalThis.process`、
`Function('return process')()`），所以真要关死必须换**真隔离上下文**——这就是 `#624`。

---

## 2. `node:vm` 隔离实测（`tmp/probe-624-vm.mts`，可复跑）

```
typeof process                = undefined          ← 挡住
typeof globalThis.process     = undefined          ← 挡住
typeof require                = undefined          ← 挡住
typeof Buffer                 = undefined          ← 挡住
Function('return typeof process')() = "string"     ← 拿到的仍是 undefined（无害）
({}).constructor('return typeof process')() = THROW ← 逃逸被彻底挡掉
宿主函数跨上下文调用          = HOST-AJAX:https://x|R   ← java.* 的活路还在
```

**隔离结论**：`#612` 的残留面在 `vm` 里 **100% 消失**，包括最难缠的
`({}).constructor(...)()` 逃逸（直接 `is not a function`）。宿主函数**可以**穿过上下文边界被脚本调用
⇒ `java.ajax` 这类「worker/宿主 RPC」的活路没有被切断。

---

## 3. 两个 blocker（都量到了数字，不是「感觉会有问题」）

### 3.1 `createContext` = **2.27ms / 次**（2000 次 = 4539ms）

每条规则求值都要一个干净上下文 ⇒ 真实目录解析「1310 章 × 每章 2 次求值」≈ **6 秒纯开销**，
而当前 L1 单次求值总耗时是 **0.1~0.2ms** 量级 —— **20 倍以上的劣化**，直接不可接受。

### 3.2 跨上下文 `instanceof` **失效**

```
Array.isArray(vm 数组)     = true     ← 跨上下文仍然对（好消息）
vm 数组 instanceof Array   = false    ← 坏消息
vm 对象 instanceof Object  = false
JSON.stringify(vm 对象)    = {"a":1}  ← 正常
vm 抛错到宿主              = 宿主可见 = false（e instanceof Error 为 false，message 仍在）
```

引擎里凡是 `x instanceof X` 的判据都会翻车（跨上下文拿到的对象原型是**vm 那一份**），
`e instanceof Error` 也会失效 —— 而错误处理链路大量依赖它（`#598` 的「包 IIFE 重试」、
`explainJsError` 都先看错误形态）。这不是改一处的事，必须**逐处排查**。

---

## 4. 方案（已定，待 `#611` step3 一起做）

1. **按源复用 context**，不是按求值：一个源一个 `vm` context（`createContext` 摊到「源」而不是「规则」），
   求值前后靠**显式清理**（把本次注入的绑定与隐式全局删掉）保证不串味 —— 与当前
   `finally` 里「快照 + 还原 globalThis」的思路同构，只是对象从 `globalThis` 换成 context global。
2. **instanceof 排查清单**：先全仓 `grep -n "instanceof "` 出引擎侧判据，逐条改成
   `Array.isArray` / 鸭子判断 / `Object.prototype.toString.call`。
3. **与 `#611` step3 绑在一起做**：worker 侧目前是「lib 与 code 同一 eval 作用域」，
   本来就要重写成「独立作用域 + 原型链」；既然要重写，不如**一次换成 vm context**，
   避免「先仿真一遍、再 vm 一遍」的两趟改造。
4. **回退开关**：`YUEDU_JS_VM=0`（沿用 `#491` 纪律）。

---

## 5. 当前缓解（不必等 `#624`）

- 书源默认跑在 **worker 线程**（`#500`/`#501`/`#503`）⇒ `process.exit()` 只终止该 worker，
  池会补位，**宿主进程不挂** —— DoS 这一半已经被吃掉了。
- 剩下的是 `process.env` 读环境变量 ⇒ 服务端启动时不放敏感变量进 env（运维侧可解），
  或改用 `data/*.json` 承载凭据（`#616` 已经把登录态从明文挪进加密存储，是同方向的收敛）。
