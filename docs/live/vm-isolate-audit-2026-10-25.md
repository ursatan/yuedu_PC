# `#624` 真隔离可行性审计：能不能用 `node:vm` 关掉 `#612` 的残留面（2026-10-25）

> ★ 字数口径：评估报告，用户 2026-10-24 拍板**详细全面、不做字数限制**（`LIMIT_REPORT=30000`，文件名带 `-audit-`）。
>
> 上游基准：`F:\legado/modules/rhino/**`。Rhino 的隔离是**天然的** —— 脚本作用域里只有
> `java`/`source`/`result`/`book`… 几个绑定，Android 上没有 Node，自然没有 `process`/`require`。
>
> ★★ **2026-10-25 晚更新：`#624` 已随 `#611` step3 一并落地**（见 §6）。本文 §0~§4 的审计与
> 方案原样保留（取证链），落地形态与验收数据在 §6。

---

## 0. 结论先行

| 问题 | 结论 |
|---|---|
| `node:vm` 能不能挡住 `#612` 审计出的残留面？ | ✅ **能，且挡得很干净**（见 §2 实测） |
| 那为什么**当时不落地**？ | 两个**量化**的工程 blocker：① `createContext` **2.27ms/次**；② 跨上下文 `instanceof` **失效**（见 §3） |
| 处置 | 方案已定（§4：**按 worker 复用 context** + **instanceof 逐处排查**），依赖 `#611` step3（worker 侧同语义）一起做 ⇒ `#624` 保持挂账，不半途上 |
| **现状（10-25 晚）** | ✅ **已落地**：两个 blocker 都已解，真源码 32 源验收 23 个真跑 vm 且安全（§6） |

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

---

## 6. 落地记录（2026-10-25 晚 · 随 `#611` step3 一并做）

**为什么当时决定一起做**：worker 侧本来就要从「lib 拼进 code 同一 eval 作用域」重写成
「独立作用域 + 原型链」（`#611` step3）；既然要重写，就一次换成 vm context，
避免「先仿真一遍、再 vm 一遍」两趟改造。

**两个 blocker 的解法**：

| blocker | 解法 |
|---|---|
| `createContext` 2.27ms/次 | **按 worker 复用 context**（不是按求值/按源）：本 worker 只建一次，求值之间靠 `reset()` 复位。实测按求值建 = 20 倍劣化；按 worker 摊到源级 |
| 跨上下文 `instanceof` 失效 | 错误链路改**鸭子取值**（`__yueduErrMsg`：有 `message` 就用）；数组判据引擎里本来就用 `Array.isArray`（跨上下文仍正确）；`__yueduSendable` 本来就走结构化克隆兜底 |

**落地形态**（`packages/core/src/sandbox/worker-pool.ts`）：

- `__yueduVmRealm()`：`createContext({})` + 取**内部全局**（坑①）+ `getOwnPropertyNames` keep/vals 快照
  （坑：内置非枚举，`Object.keys` 会漏 ⇒ 复位会把内置删掉）+ context 内编译 resetFn。
- `__yueduWebGlobals()`：注入无害 Web/Node 面（URL 用「可无 new 调用」的 Rhino shim）；
  Buffer/process/require/module/global **坚决不给**。
- lib 工厂（`(function(){…})` 包裹，坑③）+ runner（完成值语义 vs `'return '` 包裹，坑②）。
- 双独立开关：`YUEDU_JS_VM` × `YUEDU_JS_CHAINSCOPE` ⇒ 四种组合可二分归因（`#491` 纪律）。

**验收**（`tmp/probe-611-step3-real.mts`，32 个带内联 jsLib 真实源）：

| 项 | 数 |
|---|---|
| 语义字段对拍（worker vm+chain vs L1 chain）一致 | **32/32** |
| 真跑 worker+vm 且 `require`/`process`/`Buffer` 全 undefined | **23** |
| 被路由守卫留 L1（document 名单外可达 / Java 桥，既有设计） | 7 |
| lib 自身重复声明 SyntaxError（worker/L1/旧路径三方同错，既有） | 2 |

护栏：core 默认 999/999 + 三种回退配置（`VM=0` / `CHAIN=0` / 双关）各一遍全量；
engine-legado 262/262；新锁 `vm-isolate-624.test.ts` 6 例 + `chain-scope-worker-611.test.ts` 6 例；
5 包 typecheck 干净。

**已知残留（显式记录，不打地鼠）**：走 L1 的源（路由守卫 + 上述 2 个语法错源）仍在宿主
`new Function` 里求值 ⇒ `process`/`Buffer` 可见（`#612` 表里那一行）。关它 = 守卫放行/语法修复，
属路由层与源层问题，不属 vm 层。

---

## 7. 落地当晚收尾：`YUEDU_JS_VM=0` 暴露的真 bug（测试 780）与修复（2026-10-25 深夜）

**现象**：回退配置 `YUEDU_JS_VM=0` 下测试 780（worker：`var Proxy = "1,2,3"` 后
`new Proxy(...)` 必须仍可用）红：第二条求值报 `Proxy is not a constructor`。
默认配置（vm 开）全绿 ⇒ **同一个 bug 被 vm 掩盖**（污染只进 realm 且 `reset()` 每次还原）。

**根因**（取证：手动重演 + TEMPDBG 逐层，调试标记已全部清除）：runner 是
`with(g){eval(code)}` 结构，直接 eval 的 `var Proxy = "1,2,3"`：
① 声明**提升到 runner 作用域**留下空绑定；② 赋值**经 with 写进求值全局**（非 vm = worker 全局）
⇒ 污染**跨求值留存**。`__post`（顶层 var 回写）是**独立 eval**，裸名 `typeof Proxy`
解析到 runner 作用域的空绑定 = `undefined` ⇒ 内置名还原段被跳过 ⇒ 无人还原。

**修复三件**（`packages/core/src/sandbox/worker-pool.ts`）：

| # | 改动 | 理由 |
|---|---|---|
| ① | `runEval` finally（非 vm 分支）加**内置全局原生复位**（natives 快照写回求值全局） | 对齐宿主 L1 不变量（L1 求值从不持久改写内置全局：chain 写 libScope、legacy 无 with）；归纳得每步开始都是真原生 ⇒ shim 不链式嵌套 |
| ② | `__yueduHoist(names, natives, post)` 加 post 形参：**回写位对内置名显式跳过** | 旧代码靠空绑定让分支「恰好」跳过是 bug 形态不是设计；L1 同位置对内置名同样因空绑定不可达 |
| ③ | java 桩改用模块加载期捕获的 `__yueduHostProxy` | 宿主基础设施不依赖可被脚本污染的全局（桩构造失败 = 整个 worker 报废，最坏故障形态） |

**附带修**：`__yueduHoist` 内置名分支的 `__N` 取值在 TEMPDBG 期间被写成死值 `["Proxy"]`
（所有内置名的 new 分支都会构造 Proxy）—— 已恢复 `[' + key + ']`。

**测试处置**：回退配置下「锁新行为的测试按设计不成立」改**显式 skip**（不留红、不删）：
`vm-isolate-624.test.ts` ①②④（`VM_OFF`）；`chain-scope-worker-611.test.ts` ①②④对拍、
`source-binding-594.test.ts` worker 条、`source-lib-map-shim-601.test.ts` worker 条（`CHAIN_OFF`）。
默认配置照常全跑。已知边界（回退配置固有，非本轮引入）：旧拼接路径的 `with(求值全局)` 会把
lib 的内置名函数声明遮蔽在全局原生之后 ⇒ `new Map` 仍原生，但 `Map(x)` 取不到源库版
（L1 旧路径没有 with、不受影响）—— 已写进测试文件注释。

**验证**：core 默认 999/999；`VM=0` 996+3skip；`CHAIN=0` 994+5skip；双关 991+8skip；
engine-legado 246/246；5 包 typecheck 干净；真源码探针 32/32 语义一致不变。
**正收益证据**：`#624 ⑤ 跨求值复位`（内置被覆盖可恢复）在 `VM=0` 下**由红转绿** —— 修复①的直接证据。
