# 2026-11-28-11 · #891 S3b 实验 + native 三方案可行性评估

> 承接 `-10`。用户两条指示：① 评估「ARM 用户态模拟 / Android Runtime / Win-box 5715 行」三方案；② 收尾。
> 评估正文在 [`docs/ref/jvm-native-feasibility-2026-11-28.md`](../ref/jvm-native-feasibility-2026-11-28.md)，本文只记实验与结论。

---

## 1. S3b 实验：WebView 只需要类链接（重要发现）

给 `AliShare` 加了一个**空的** `android.webkit.WebViewClient` 桩（不渲染任何页面）：

```
ERR 缺 android/webkit/WebViewClient → ERR 缺 android/os/Handler
```

全程没有触发渲染调用 ⇒ **WebView 仿真短期不需要**，链接桩就够；
真需要渲染时接已有的 CDP 渲染器（`ctx.webRenderer`，Legado 侧已验证）。

实验本身还踩了一个坑：第一轮重编桩 jar 后覆盖率从 10 掉到 9、且 WebViewClient 仍报缺失
—— 是 `javac 2>/dev/null` 把编译失败吞了、`jar cf` 打了旧 classes。
⇒ **桩重编必须显式验证产物**（`jar tf | grep`），不能静默吞错。

## 2. 空返回的 3 个：归类为「跑完但返回空」

`Anime1` / `Push` / `Muou` 的 `homeContent` 正常返回、`data` 为空串——不是异常。
要深挖需要把 spider 内部日志桥出来（`log()` 桩目前是吞掉），归入 S5 后的运行时日志桥工作。

## 3. 三方案评估结论（详见 ref 文档）

| 方案 | 解决 | 工程量 | 性能 | 结论 |
|---|---|---|---|---|
| A ARM 用户态模拟 | 5 个 native jar | 数月级 | 模拟开销 10~100× | **不做**，除非 native 源价值被 S5 证明 |
| B Android Runtime | native+加固壳+WebView | 数月级 | 常驻 1~2GB | **将来评估**，优先「无头模拟器 + 进程桥」轻量形态 |
| C Win-box 式桩覆盖 | 桩缺口（Handler/WebViewClient…） | 数周级 | 无额外开销 | **现在做**，目标 10/23 → 15+/23 |

★ 纠正一个前提：Win-box 那 5715 行**解决不了 native**（它也是 PC 路线，`.so` 同样加载不了），
它对应的是方案 C；三方案解决的是不同问题，不能互相替代。

## 4. 覆盖率

仍是 **10/23**（WebView 桩让 AliShare 前进了一步但还没到底）。
本轮价值：WebView 的评估问题从「要不要仿真」变成「桩链有多长」，后者已被实测证明很短。

---

## 5. 下一步

1. S3c：按失败分类补链接桩（`android/os/Handler` 已知下一个），逐个记录「解锁 N 个」；
2. S5：最终覆盖率表 + 与唯一站点（jar 467）交叉，输出「每修一类解锁多少站点」；
3. native 立项决策推迟到 S5 数字出来之后。
