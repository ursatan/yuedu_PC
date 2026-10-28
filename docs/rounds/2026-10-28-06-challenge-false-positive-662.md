# `#662` 「为什么不停过闸页」——判据假阳性：真页被当成拦截页

> 2026-10-28 上午 · 用户：「Aff 可以进正文了。但是为什么会不停过闸页？不是过一次就可以了？一直停留在一个 chromium 里？」

---

## 0. 一句话结论

**大门只过了一次，但我们的判据每次都喊「还在闸里」。** Aff 的正常页面（分类 **84KB**、正文 **200KB+**）
里带 `challenge-platform` / `ddos-guard` / `turnstile` 这类**脚本引用**，而挑战页判据是「任意位置命中」⇒
「真页」被判成「拦截页」⇒ 引擎每次都走一遍「无头渲染撞盾 → 有头重放」，日志刷屏、还时不时弹验证窗。

真闸页只有 **2~6KB**。给这类**泛化特征**加体积门即可。

---

## 1. 取证

用户日志里同一屏出现两条互相矛盾的记录：

```
[render] 复用可见标签页（已加载 84184 字节，免导航）：https://www.asianfanfics.com/browse?page=2
[render] 渲染结果仍是过闸/验证页（DDoS-Guard / captcha 拦截页）⇒ 列表大概率为空：… browse?page=2
```

84KB 的页面被标成「DDoS-Guard 拦截页」。命中源在 `packages/core/src/diag/self-fetch.ts`：

| 特征 | 正则 | 问题 |
|-|-|-|
| `Cloudflare（Just a moment）` | `just a moment｜cf-browser-verification｜cf_chl_｜**turnstile**` | Turnstile 组件脚本正常页面也引 |
| `DDoS-Guard / captcha` | `ddos-guard｜_ddg_｜captcha-delivery｜**challenge-platform**` | 同上，且不限体积 |

我把自己 dump 下来的真页（86KB / 41KB）拿去跑判据是 `false` —— 说明用户那边命中的是**页面里多出来的
盾方脚本引用**（DDoS-Guard 全站注入），只能靠**体积**区分，靠特征本身区分不了。

## 2. 修法

1. **特征表加 `maxLen`**（体积门）：`DDoS-Guard / captcha` 与 `Turnstile` 两条只在 **≤20000 字节**时生效；
   `just a moment` / `attention required` / `verify yourself` 这类**高特异措辞**不受门限（短文也可能出现）。
2. **`turnstile` 从硬特征里拆出来**单独成条（带门限）—— 它和 `challenge-platform` 同性质。
3. **三处判据合一**：`browser-session.ts` 原先自带一份正则（`#661` 引入），改成直接调
   `core` 的 `isChallengePage()`。同一件事维护三份代码，`#662` 这次漂移就是代价。

## 3. 实测（`tmp/r661` 独立库，Aff）

| | 修前 | 修后 |
|-|-|-|
| 每轮 category 的「渲染结果仍是过闸页」 | **每个请求一条**（含 84/200/345KB 真页） | 整轮 **1 条**（首次、真未过闸时） |
| 第二轮 category | 仍走完整过闸流程 | **8ms**（命中缓存） |
| 分类 / 详情 | 30 条 / 0~1 章 | 30 条 / **24 章**（`颈间痣`，真页 3.8s） |

回归锁 `challenge-size-gate-662.test.ts`（4 条）：84KB 含 Turnstile 脚本 ⇒ 不判挑战；
2.5KB 含 `challenge-platform` ⇒ 判挑战；50KB 含 `Just a moment` ⇒ 仍判挑战；普通页 ⇒ false。
core 全量 **1125** 绿。

## 4. 语义边界（为什么不直接把这两条删掉）

「大页面一定不是挑战页」这个假设只在**这批站点**成立；但反过来「小页面里的盾方字样一定是挑战页」
更可靠 —— 真闸页必然小。所以是**加门限**而不是删特征：既压掉假阳性，又不丢掉「小页撞盾」的识别
（`#565` 的 `tooSmall` 复查还依赖它）。

## 5. 遗留

- `verification.ts` 的 `CHALLENGE_RE`（活页面轮询用）仍是本文件内一份；它判的是「探针取到的**当前页**」，
  语义略不同（要求更宽松），本轮未合并 —— 但已在注释里注明「改一处要改三处」，下次合并时优先删掉它。
