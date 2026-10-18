# 2026-10-18（`#504` 修复七猫正文：worker `Cipher` 两处语义缺失）

用户实测：🌙 七猫 API 正文 `TypeError: ₁¹ is not a function` · ⭐官方 v3.9.61 点目录不开正文（App 端正常）。

定位（隔离实例三跳）：search/detail 正常（712 章）⇒ content 报
`Packages.javax.crypto.Cipher.getInstance is not a function`（worker 只写了构造函数 + 原型方法，
**缺静态工厂**）⇒ 补 `getInstance` 后露出 `Unknown cipher`（worker 直接传 `'AES'`，node 要
`aes-128-cbc` 这种按 key 长度拼的完整名）。

修法（完整对齐宿主 `makeCipherNs`/`makeCipherInstance`）：静态 `getInstance` + 原型
`init/doFinal`；变换串解析后拼 `aes-{128|192|256}-{cbc|ecb|gcm}` / `des-ede3-*`；GCM 密文
`ct‖tag`（tag 位数取 GCMParameterSpec.getTLen）；ChaCha20 nonce 前补计数器；`init` 兼容
`{iv,tagLength}` 与裸字节。

实测：content ⇒ **38 段 / 2522 字 / 无失败标记**。v3.9.61 这个源在库里没找到（只有 v3.1 / 四合一 /
短剧 / 高清 / 聚合），需用户确认是否已导入。

★ 教训：worker 的 `Packages.*` 子树「**有方法 ≠ 形态对**」——`Cipher` 是静态工厂不是构造函数、
算法名要按 key 长度拼。这类差异在 L1 看不见（走宿主实现），放行到 worker 才暴露成「App 能跑、PC 不能」。

---

# 2026-10-18（`#505` P0-3：发现页结果缓存 · 治「切源慢」的另一半）

`#497` 实证的「卡」是主线程停摆（已由 `#499`~`#504` 治），而「慢」是切回看过的源/分类**全量重拉**（2~5s）。
`stores/discover.ts` 加**按（源, 动作, 筛选组）的 TTL 缓存**：

- key = `sourceId|act|JSON.stringify(filters)`（切分类 / 改 `$input` / 控件 `$action` 都是不同结果集）；
- 命中 ⇒ `applyCachedDiscover` 直接把上次快照写回状态（**不发请求**，判据 <200ms）；
  命中分支同样执行「选源后自动选第一个分类」，但用缓存里的 filters 判定、不重复请求；
- `load()` 成功后写缓存（只缓存**首屏**，`loadMore` 翻页不进缓存——用户已在往下读）；
- `refreshContent()`（右栏刷新）**不读缓存**，天然绕过并在成功后更新缓存；
- TTL 10 分钟 · 上限 80 条（简单 LRU）。

⚠️ 前端改动只需 `pnpm --filter @yuedu/web build`（dist 已重建），**不用重启 3000**。

---

# 2026-10-18（`#506` P1-1 反检测补丁第一层：`navigator.webdriver` 归零）

## 做了什么

`apps/server/src/browser-session.ts` 的 Chromium 启动参数加两条：

```
--disable-blink-features=AutomationControlled   // Blink 不置位自动化特征 ⇒ navigator.webdriver === false
--exclude-switches=enable-automation            // chrome://version 与自动化探测看不到该开关
```

**为什么放启动参数而不是逐 tab 注入**：参数对**所有** target 生效，不依赖「每处 attach 都记得
调 stealth」——本仓已经有过「漏一处就前功尽弃」的教训（`#483` 的四处静默缺陷）。

## 对照验证（`.tmp-506/verify-stealth.mts`，Node 22 自带 WebSocket 直连 CDP）

```
A 仅 --enable-automation（模拟 playwright/puppeteer 的默认标记）  => webdriver = true
B 再加 --disable-blink-features=AutomationControlled              => webdriver = false
```

⇒ 判据达成。第二层（`navigator.plugins` / `languages` / `window.chrome` 痕迹，需
`Page.addScriptToEvaluateOnNewDocument`）留作 **P1-1b**。
