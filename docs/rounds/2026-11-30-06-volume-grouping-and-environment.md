# 2026-11-30 · 06 — 详情多线路卷分节（通用修复）+ Environment 桩（#893d/#893e）

## 多线路合并：确认是通用问题，根因在展示层

用户确认：多线路合并不止懂片，是**通用问题**；且懂片在 Web 端流畅（推翻「上游极慢」——
诊断脚本超时只是 `series` 分类上游慢，与产品无关）。

**根因**：`toUnifiedDetail` 把 groups **摊平**成 chapters——
30 条线路 × 每条 30 集 = **900 行「线路名 · 第N集」**，线路维度丢失（这正是用户看到的「1 线路 900 集」）。

**修法（UI 零改动）**：统一契约里现成的 `isVolume`（卷标题行——分节展示、不可点击，
Legado 书源的「卷」就用它）正好承载线路：

```
▸ 夸克            ← isVolume 卷行（线路名）
  第1集
  第2集
▸ 百度            ← isVolume 卷行
  第1集
```

- 集名**干净**（不再重复「线路名 ·」前缀）
- `payload` 仍带 `{flag, url}`，播放链路不变
- 单线路保持原样（无卷行）

## Environment 桩

「网盘配置」分类报 `NoClassDefFoundError: android/os/Environment`——spider 用它找
外部存储路径。补齐（全部指向 JVM 临时目录）。

## 用例

engine-tvbox **160**（+2，另修一处测试数据算错）；facade 158 / sidecar 16 / server 343+1flaky
（login-window 并发 flaky，单独跑 1/1 过，与本轮无关）；typecheck 全过。

## 遗留

音乐源识别 + 详情页布局三件、瓜子/苹果/大鹅/橘子、#893 cookie 透传、C4/drpy detail/E/F/G。
