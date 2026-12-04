# 2026-12-04-21 · `#957` 15 站导入成功但搜索仍被 ARM 拦：真因是「spider 本体就是 wexguard 包」

> 用户重启 3000 后让「进行下一步」：导入 15 站 + 搜索验证。结论是**阴性**，但过程挖出两个真问题。

## 1. 导入：从「0/15」变成「15/15」，但踩了两个坑

| 阶段 | 结果 |
|---|---|
| 新判据生效（免重启前的预览） | `valid 15 / skipped 0 / guardDeferred 15` ✅ |
| 第一次真导入 | 15 条入库，但 **`jar` 全为空** → 搜索直接报「缺 jar」 |
| 原因 A | 我抽的 `tmp/pan15/config.json` **只保留了 sites、把顶层 `spider` 丢了**（`applyGlobalSpider` 因此无事可做） |
| 原因 B | 补回 `spider` 后重新导入，`dedupe` 判为重复 ⇒ 旧行（无 jar）原样保留；`dedupe:'overwrite'` 也没改到 |
| 处理 | 删除这 15 条（实际 30 条，前两轮各一份）后用带 `spider` 的配置重导 → **`jar` 有值**、`sources` 里能看到 |

## 2. 搜索实测：15/15 全部返回同一句

```
💓盘库┃4K💓   0 条 (1926ms) | jar 搜索失败：该配置的 spider 是 ARM 加固包（wexguard：classes.dex + 仅 ARM32/ARM64 .so）…
🎠盘搜┃综合🎠  0 条 (24ms)   | 同上
…（15 站一致）
```

**这不是回归**，而是运行期按 jar 实体判定后的正确结论：

- 这份配置（王二小）的顶层 `spider` 是那个**伪装成 `.jpg` 的 wexguard 包**；
- `isArmOnlyGuardJar()` 判定它有 `wexguard_v*.so` 且无 x86 ⇒ ARM-only；
- `#941` 之所以能跑通 40%，是因为**手工**把该包 dex2jar 脱壳成 `data/tvbox-assets/dex2jar/guard-dex/v2/<hash>/classes.jar` 再喂给引擎。
  ⇒ 「能修」的前提是**先跑 guard-dex 修复**，不是「导入即能跑」。

## 3. 挖出的 bug（`#957`）：ARM 提示走的是 `hint`，不走异常 ⇒ 自动禁用从未生效

`#954` 的 `quarantineArmOnlySource()` 只挂在 `/api/run` 的 **catch** 分支。
但引擎对这种情况返回的是**成功响应 + hint**（`{items:[], hint:'jar 搜索失败：…ARM 加固包…'}`），
catch 不会触发 ⇒ 15 条源**既没被禁用，也没被标注**。

修法：`/api/run` 成功路径也检查 `hint`，命中 `ARM 加固包|wexguard` ⇒ `quarantineArmOnlySource()`，
并在 hint 末尾追加「（已自动禁用该源并标注 ARM不支持…）」。

## 4. 当前状态与下一步

| 项 | 状态 |
|---|---|
| 15 站入库 | ✅ 15 条，`jar` 均为配置的 spider 地址 |
| 首次使用时 | 🟡 会被自动禁用 + 标注「ARM不支持」+ 明确提示（需重启 3000 生效） |
| 真正能跑 | ❌ 需要 guard-dex 修复接入运行期（现在只有 `#941` 的离线脚本能做） |

**下一步建议**：把 `guard-dex`（`packages/engine-tvbox` 的 `guard-dex.ts`）接进 `tvbox-jar-runtime` 的
「下载 jar → isArmOnlyGuardJar 命中 → 尝试脱壳修复 → 成功则用修复产物，失败才报 ARM 不支持」这条链。
这是让 78 条从「能导入」变成「能运行」的唯一一步；工作量在「修复产物缓存 + 修复耗时（首次几十秒）」。
