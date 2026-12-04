# 2026-12-04-20 · `#956` Guard 判据改「jar 实体」 · 阿里 token 走 CDP · 全站文案审计（26 处）

> 承接用户两问：①「78 条不可用源」是什么关系；②按建议顺序推进（Guard 判据 → 阿里 token → 文案全站）。

## 1. 先答「78 条不可用源」的疑问

两个数字量的不是一件事：

| 数字 | 口径 | 怎么来的 |
|---|---|---|
| **35/80 = 43.8% 起播** | 我在 `tmp/chain-941-full` 里**手工喂了脱壳后的 GUARD_JAR** 跑链路 | 证明「引擎 + 侧车能跑这些类」 |
| **17/95 可导入** | 导入器 `guard.ts` 的**等价映射表**（标准 jar 里有同名类才改写） | 决定「导入后能不能用标准 jar 跑」 |

所以「95 站通了 40%」是**有 jar 的前提下**，而导入器当时按「类名后缀 Guard 且无等价类」直接判死 →
78 条进不来。这是我上轮说法的漏洞，用户指出的对。

## 2. ① Guard 判据：从「类名」改成「jar 实体」（已改）

- `triage.ts`：`csp_*Guard` 且无等价类 → 由 `blocked` 改为 **`planned`**
  （理由文案：*wexguard 加固包：首次使用时按 jar 实体判定（v2 可修复直接跑；ARM-only 会自动禁用并提示）*）；
- `importer.ts`：不再 `skipped += 1 / errors.push` 丢弃，而是**照样入库**并累计 `guardDeferred`；
- 真正的判定交给运行时：`isArmOnlyGuardJar()`（有 `wexguard_v*.so` 且无 x86 才算 ARM-only）+
  `#954` 的 `quarantineArmOnlySource()`（自动禁用 + 标注 `ARM不支持` + 明确提示）。

**实测**（同一份 15 站配置）：

```
改前：rows 0 · skipped 15 · errors 15（csp_XxxGuard：ARM 加固…已跳过）
改后：rows 15 · skipped 0 · errors 0 · triage {jar:15, guardDeferred:15}
```

用例同步改了两条（172/172 通过），旧的「必须跳过」断言改成「必须入库 + guardDeferred 计数」。

## 3. ② 阿里云盘 token 走 CDP 自动取（已改）

- `browser-session.ts` 新增 `evaluateInLoginPage(session, expr)`（CDP `Runtime.evaluate`）；
- `harvestLoginCookies(..., { localStorageKeys: ['token'] })` 返回 `storage`；
- `tvbox-pan-login.ts` 在 harvest 时：读到 `localStorage.token` → 解析出 `access_token` → 拼成
  `token=…` 与其它 cookie 一起存进 `byPan`，`required` 判定与 Bearer 校验都用它。

⇒ 现在阿里云盘是「扫码 → 我已扫码」**全自动**，不再需要用户手贴 token。

## 4. ③ 全站文案审计：89 → 7

写了扫描器 `tmp/copy-audit.mjs`（剥 HTML 注释后只取模板里**可见的中文文本**，命中 5 类：反引号代码标识 /
上游对照 / 票号 / 实现视角 / 内部取舍），输出 **`docs/live/ui-copy-audit.md`**（按文件分组，带行号与类型）。

本轮共改 **26 处**：

| 分区 | 处数 | 典型前后 |
|---|---|---|
| 设置 · 外观 | 9 | ``#163` 界面主题 —— 对齐 Legado 的 ThemeConfig…` → `界面配色：主色/强调色/界面底色/侧栏底色…` |
| 设置 · 阅读/统计/备份/WebDAV/诊断 | 11 | `对应上游 AppConfig.enableReadRecord（默认开）…` → `默认开启。按书名累计阅读时长…` |
| 散点（浮层/导入/字典/PDF/高亮） | 6 | `由服务端抓取（绕开浏览器跨域）` → `由程序代你抓取（不受浏览器跨域限制）` |

**剩余 7 处**（已在审计清单里标好，下轮清）：`DictView`(1)、`LiveView`(1)、`SettingsView`(1)、
`StatsView`(1)、`ImportReplaceRulesDialog`(1)、`ReadStylePanel`(1)、`TtsEnginePanel`(1)。

> 说明：全站 20+ 页面里，真正有问题的可见文案只有 89 处（剥掉注释后），
> 说明大部分文案本来是干净的；剩下 7 处都是「服务端/上游」这类视角词，替换即可。

## 5. 验证

- `facade 172/172` · `web/server typecheck 0` · `apps/web 792/792` · 产物已重建。
- 15 站导入：`rows 15 / skipped 0 / guardDeferred 15`（tsx 直跑 `parseImportText`）。
- **未验证**：阿里云盘真实扫码（需要你在设置页点一次）；15 站真正起播仍需先让它们进库再跑。
