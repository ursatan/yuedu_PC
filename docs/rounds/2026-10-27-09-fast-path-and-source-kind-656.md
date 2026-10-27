# `#656` 目录走 worker 不走 fast（真因：快路入口被包装层吃掉）+ `#652`/`#648`/`#649`/`#650`

> 2026-10-27 晚 · 用户贴日志问「怎么走了 worker，不是可以走 fast？有走 L1、有走 worker、有走 fast？」
> 顺手清掉 backlog 里 `#652` `#648` `#649` `#650` 四条。

---

## 0. 一句话结论

**快路（fast）此前 100% 是死的** —— 不是「没命中筛选条件」，而是判定入口在混合求值器的包装层里丢了。
修好后同一本书（七猫官方 2243 章）：目录 **7.10s → 1.11s**（`fast=2242`，整条 detail 8.15s → 1.68s）。

---

## 1. 三条求值路的分工（回答「有走 L1 / 有走 worker / 有走 fast？」）

判据全部在 `packages/core/src/selector/js.ts` 的混合求值器 `fn()`，**按每次求值单独判**，不是按源判：

| 路 | 条件（全部满足才走） | 执行位置 | 实测成本 |
|-|-|-|-|
| **fast**（`#633`） | 纯表达式：只碰字面量 / 本脚本 `var` / `+ ( ) , ; : =` / **白名单 `java.*` 纯函数**（`base64Encode`、`md5Encode`、`encodeURI`…）+ 只读字符串方法白名单；长度 ≤2000；出现 `{ } [ ]`、控制流、绑定名（`result`/`$`/`source`/`document`）、lib 函数 ⇒ **一律拒绝** | 宿主，模板缓存 | 编译 1.15ms / 命中 **0.007ms** |
| **L1** | ① 需要 Java 类桥（`JavaImporter`/`Packages.*`）② `document` 用到 worker facade 撑不起的成员 ③ 在宿主 DOM 绑定（`$`/`result`/`src`）上调 DOM 方法 | 主线程同步 | 1.15ms/次，**阻塞事件循环** |
| **worker** | 其余（可结构化克隆的脚本） | 线程池真并行 | 1.24ms/次 |

目录并发档（`[toc] 选档`）按**探测章的实际落点**决定（`YUEDU_TOC_CONC=auto` 时）：
`fast` ⇒ conc=4（快路便宜、并发只会在主线程排队）· `worker` ⇒ conc=16 · `l1` ⇒ conc=4 · 章数 <32 不探测。

---

## 2. 真因：`__yueduFastExpr` 被包装层吃掉（不是筛选条件的问题）

```
createJsEvaluator()  →  把 __yueduFastExpr 挂在返回的 evalFn 上
createHybridJsEvaluator() → 为 expandJavaCollection 又包一层箭头函数 `l1`
    ↓
fn() 里的判据 `(l1 as any).__yueduFastExpr`  ⇒  恒 undefined  ⇒  快路永不触发
```

证据（`tmp/r656-fastdead.mts`）：

| 形态 | `__yueduFastExpr` | routeStats |
|-|-|-|
| 无池（纯 L1） | **undefined**（修前）→ function（修后） | — |
| 有池（生产形态） | **undefined**（修前） | `{l1:0, worker:1, fast:0}`（修前）→ `{l1:0, worker:0, fast:1}`（修后） |

为什么 `#633` 当初没发现：它的实测是拿 `createJsEvaluator` **单独**跑的，没经过混合求值器 ——
又一次「测的不是生产那条路」（`#628`/`#629` 同款教训，已写进 `memory.md`）。

修法：`createHybridJsEvaluator` 把入口**透传**到包装层（`js.ts`，带 5 行注释说明为什么）。

### 2.1 实测（同书同机，只差 `YUEDU_JS_FASTPATH=0/1`）

| 指标 | 修前（fastpath=0，等价旧行为） | 修后 |
|-|-|-|
| `[toc]` 行 | `2243 章目录 7.10s · conc=16 · worker · l1=0 worker=2242 fast=0` | `2243 章目录 1.11s · conc=4 · fast · l1=0 worker=0 fast=2242` |
| 选档 | `worker 路由（探测章 worker+1）` | `快路（探测章 fast+1）` |
| detail 墙钟 | **8154ms** | **1678ms**（复测 1857/1878ms） |
| 章节数据 | 2243 章 | 2243 章，首末标题一致、异常项 0（url 全为 `data:;base64,…`） |

回归锁：`packages/core/src/__tests__/fast-path-hybrid-656.test.ts`（4 条：带池走快路 / 与原路同值 /
引用绑定的脚本**不许**被快路接走 / 无池时入口仍在）。

---

## 3. `#652` 库里有 3 条编译失败（`RULE_PARSE@validate`）

用服务端同一条装载路径体检（`tmp/r656/compile-fail2.mts`）复现 3 条：明月书阁 / LOFTER / 示例 AppleCMS (T1)。

真因**不在规则**：三条 raw 分别是 **RSS / RSS / MacCMS**，而 `sources.kind` 列都写着 `legado`。
`EngineRegistry.detect(raw, preferred)` 旧实现只要引擎存在就无条件返回它（**不看它认不认这份配置**）⇒
Legado 引擎报「不是 Legado 书源」⇒ 永久装不起来，而报错指向规则，把人带偏。

修法两处：
1. `registry.detect`：`preferred` 降级为**提示** —— 它 `detect` 认才用，不认就继续自动识别；
   例外：声明 `preferredOnly` 的引擎（内置 `DemoEngine`，`detect` 恒 false 是设计）仍按提示认领。
2. `SourceDbLayer.apply`：装载后若实际识别 kind ≠ 库存 kind ⇒ **写回库**并打一行日志。

实测：启动日志 `源库里 3 条 kind 与内容不符，已按实际识别写回：明月书阁(legado→rss)、LOFTER(legado→rss)、示例 AppleCMS (T1)(legado→maccms)`；
装载从 **745/748 → 748/748**。回归锁 `registry-preferred-652.test.ts`（3 条）。

---

## 4. `#648` uu书库目录只 100 章

真链路取证（`YUEDU_DEBUG_HTTP=1`）：page-2 请求**确实发了两次**（`java.ajax(url,opt)` + `java.post` 兜底），
AES 密文与本地复算逐字一致、`Referer`/`Content-Type`/体全对。卡在**站点**：

| 请求头 | 结果 |
|-|-|
| 源 header 里的移动 UA | `403 {"code":-1,"msg":"Error","data":[]}`（**不重定向**，撞盾判据看不到） |
| 桌面 UA | `307 → /WAF/VERIFY/CAPTCHA?info=…`（人机验证） |

⇒ 结论：`maxPage` 解析没问题、AES 没问题、请求构造没问题，**站点要过验证闸**。
可行路径只剩「有头验证窗（`#642`）过闸后带 WAF cookie 再请求」，与源侧 UA 选择配合。

## 5. `#649` aff 分类无卡片

`Aff` = `https://www.asianfanfics.com`（不是分组名）。实测 explore（`{"webView":true}`）：
渲染链路正常跑完（6.99s），日志留痕 `[render] 渲染结果仍是过闸/验证页（Cloudflare（Just a moment））⇒ 列表大概率为空`，
`items=0`。⇒ 站点 Cloudflare，与 `#644` 同结论；引擎侧的挑战页留痕已生效（`#643` 加的）。

## 6. `#650` ®️爱丽丝书屋（大侠修）探索页

`Malformed URL: undefined/all/order/hits+desc.html` 真因：源 exploreUrl 用 `{{GetUL()}}` 拼前缀，
`GetUL()` = `JSON.parse(source.getVariable()).sourl`；变量袋没有 `sourl` ⇒ 模板展开成**字面量** `undefined`。
它的初始化守卫写成 `v === null && typeof v !== 'object' && Array.isArray(v)` —— **永假**，默认值写不进去。

引擎侧**不替它编变量**（会覆盖用户已登录的站源），只加诊断：`exploreFailHint()`
（`engine.ts`，导出以便单测）在消息命中 `Malformed URL: (undefined|null)` 时补一句
「疑似源变量未初始化 … 或修它自己的初始化守卫（`v===null && Array.isArray(v)` 恒假）」。
回归锁 `explore-url-hint-650.test.ts`（3 条）。

另外确认：该源 home 里 `当前站源：…` / `未登录` / `--------书库--------` 这类**空 url 项**已带 `header: true`
（不可点，UI 渲染为标签）—— 我的探针直接取第一个选项才发出空地址，那不是产品缺陷。

---

## 7. 验证

- core **1113** 全绿（含新 4+3 条）；engine-legado **278** 全绿（含新 3 条）；`tsc`（core/server/engine-legado）干净。
- bundle 重打 18.9MB；临时实例（3411 + `tmp/r656` 独立数据目录）实测：快路 A/B、`#652` 装载回写、
  `#648` 出口请求、`#649` 渲染留痕、`#650` 分类标签不可点。
- 注意：临时目录**必须**同时拷 `vault.key`，否则 Cookie 解不开会被当「密钥不匹配」留档
  （`cookies.json.bad-*`）—— 这是测试环境问题，不是缺陷。
