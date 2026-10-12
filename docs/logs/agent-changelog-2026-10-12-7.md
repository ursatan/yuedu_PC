# 2026-10-12（第七批 / 第四十三批）`#430` 嗅探并行 · `#428` 按源 TLS · `#431` 91短视频

> 用户本轮：①**更正我上一轮的结论** —— 嗅探是**并行补充功能**，与源规则展示不冲突，页面自带
> `<iframe>`/调 Hls API 也**要**下发 media、浮现嗅探；②拍板 **`D12`=A**（按源忽略 TLS 校验）；
> ③尝试修 91短视频（`cn8.x-91short.com`）。LOFTER 启动页用户已确认结案。

## `#430` 取消嗅探门控：嗅探与源规则展示**并行**（更正 `#352`/我的上一轮结论）

- **用户原话**：「嗅探为补充功能，与页面源规则展示不冲突，以页面源规则展示为主，嗅探并行，
  可以通过嗅探起播放器播放，也可以忽略嗅探，在页面内播放」；且「页面里有 `<iframe` 或调用
  Hls API 也同样下发 media，浮现嗅探」。
- **我上一轮错在哪**：我把 `bodySelfPlaying` 门控当作「设计如此、非缺陷」报了回去 ——
  实际那是 `#352` 的**旧一步**，用户后来已把前端调成「进页提示 → 10s 收缩成悬浮按钮」，
  门控早该撤掉（页面能自播 ≠ 不该给嗅探入口）。
- **改法**：删除 core `bodySelfPlaying`（函数 + `media-extract` 的 re-export + 其回归锁），
  `engine-rss.content` 的 `if (m && !bodySelfPlaying(src))` → **`if (m)`** —— 只要
  `mediaFromRaw` 提得到候选就 `html + media` 并存下发。
- **锁**：`engine-rss/engine.test.ts` 两条由「不附带 media」翻成「同样附带」
  （hls.js 播放器页 / 内嵌 iframe 播放页），并注明解析页候选由 `#394` `/api/media-resolve` 二级解析。
- **零回归面**：`html` 仍原样下发（源规则展示不变），`media` 只是**多给**一条嗅探信息；
  用户不点悬浮按钮就与从前完全一样。

## `#428` `D12`=A：**按源**忽略 TLS 校验（AGE 动漫证书过期）

- **为什么只能这样**：AGE（`api.agedm.io`）叶子证书 `CN=www.agedm.io` 于 **2026-10-12 10:03 GMT 过期**，
  `http` 两域超时、`.org` 无 API ⇒ 站点续期前该源完全不可用。`tls-aia.ts` 的既定决策
  （补全只解决**链不完整**，过期证书不补）无法覆盖这一情形 ⇒ 只能由**用户按源显式承担风险**。
- **安全边界（三条硬约束，写在 `net-agent.insecureTlsDispatcher` 头注）**：
  ① **绝不**设成全局默认（只由单请求 `HttpRequestOptions.allowInsecureTls` 传入，不碰 `setGlobalDispatcher`）；
  ② 只由**源侧显式开关**驱动；③ 保留 `autoSelectFamily:false`（与加固 dispatcher 一致）。
- **接线**：`SourceState.allowInsecureTls`（**唯一「缺省 false」的开关**，与另三条相反）→
  hub `makeContext` **唯一接线点**（与 `concurrentRate` 同手法：包一层 `ctx.http` 即覆盖
  三引擎 + worker `java.ajax`）→ `apps/server` 的 `/api/proxy` **GET/POST/桌面-UA 补发**三处
  （否则「列表能出、封面全裂」）→ 源管理表新增 **`TLS` 列**（开启**二次确认** + 警示色 + 长 title 说明风险）。
- **真机复验**（临时实例，TS 源码起在 4194 + 独立数据目录）：开之前 `category` 拿不到数据；
  开之后 **`category` 出 10 条真数据**（首条「名侦探光之美少女！」），服务端日志出现
  `[net-agent] ⚠️ 已启用「按源忽略 TLS 校验」dispatcher`。
- **锁**：facade `hub.test.ts` +2（默认关 / 开了 ⇒ 每个请求都注入且**原有 opts 不被覆盖**，并断言真的走过 `httpFactory` 防空转）。

## `#431` 91短视频：机制查清 = **站点侧 TLS SNI 白名单**

- 源 `sourceUrl` 的 `cn1.91short.com` **DNS 已失效**（ENOTFOUND）；能解析的镜像
  （`cn8.x-91short.com` / `www.91short.com`，同 IP `8.140.37.118`）一律回
  **502 +「您的域名并未添加白名单导致无法访问」**。
- **决定性实验**（裸 `tls.connect` 到同一 IP，**只换 SNI**）：
  | SNI | 结果 |
  |---|---|
  | `cn8.x-91short.com` | **502 白名单拒绝** |
  | `www.91short.com` / `91short.com` / `m.` / `api.` | **301 Moved Permanently → `https://cn8.x-91short.com/`** ⇒ 跟过去又是 502 |
- ⇒ 白名单判据是 **TLS SNI**，而站点**没把自家内容域**（`*.x-91short.com`）加进白名单
  ⇒ 任何客户端路径都会落回被拒域。换 UA / 全套浏览器头 / 改 `Host` / 混合 SNI+Host 全部无效。
- **结论**：**纯站点侧**（不是源规则问题，也不是本仓缺陷）。已挂 `#431`，需站点把内容域加回白名单，
  或用户提供 App 实际使用的域（App 能访问说明它走的是另一个被白名单放行的 Host/SNI）。

## 基线

core **694**（-1：删了 `bodySelfPlaying` 的锁）· engine-rss 113 · engine-legado 236 ·
engine-maccms 40 · facade **78**（+2）· apps/web 469 · apps/desktop 37 ·
apps/server **119/120**（`login-window.test.ts` 真 Chromium 环境抖动例）。
`tsc`/`vue-tsc` 零错误（修了草稿源 `state` 字面量缺 `allowInsecureTls`）；`check:docs` 超标 0。