# 2026-12-04-04 TVBox 加固源收尾：`proxy://` 接管 + guard dex 接口方法引用（`#941`）

> 口径：真实执行，不造假数据。用户数据目录只读；**不重启 3000、不重建 dist**。
> 证据脚本/产物均在 `tmp/guard-941/`、`tmp/reg-941/`（未提交）。

## 0. 结论

| 项 | 结果 |
|-|-|
| `proxy://` 本地代理 | ✅ B 站戏曲 MPD `200 application/dash+xml`、**4,735 B**；首分片 Range `206`、**4,096 B**、魔数 `ftyp iso5` |
| guard dex ICCE | ✅ 共和动漫 `playerContent` 从 `IncompatibleClassChangeError` 变为返回真实 m3u8 |
| 33 影视仓源回归 | ✅ **31 有数据 / 2 空 / 0 错误**，`REGRESSIONS=0` |
| `/api/proxy` 既有路径 | ✅ 相关 58 条回归全过（HLS/CORS/文档补丁/Referer/状态码/超时） |
| `check:docs` | **7954 → 6384**（`docs/live/backlog.md`，上限 7500；606 个 .md，超标 0） |

## 1. `proxy://` 接管

### 1.1 根因

加固 spider（`Bili`）的 `playerContent` 返回：

```json
{"url":["流畅 360P","proxy://do=bili&aid=17882189&cid=29193382&qn=16&type=mpd"],"parse":0}
```

TVBox 原约定由 App 进程内 NanoHTTPD 在 `127.0.0.1:<ProxyOrigin.b>/proxy` 调静态
`proxy(Map)`；本仓 sidecar 是独立 JVM，没有这个 HTTP 端，且协议层此前只会
`String.valueOf(Object[])`，得到 `[Ljava.lang.Object;@…`。

### 1.2 修复

- [SpiderRunner.java](file:///F:/yuedu_PC/packages/sidecar-jvm/assets/SpiderRunner.java)
  - 先 `findMethod` 再决定是否 new 实例：静态 `proxy(Map)` 不再误跑 `init()`；
  - `Object[]{status, mime, InputStream[, headers]}` 转成
    `{status,mime,headers,body(base64)}` 信封（上限 64MB，超限报错不截断）。
- [tvbox-jar-runtime.ts](file:///F:/yuedu_PC/apps/server/src/tvbox-jar-runtime.ts)
  - 新增 `proxy(params)`：优先 `com.github.catvod.spider.ProxyOrigin.proxy`，兜底站点类自身 `proxy`。
- [index.ts](file:///F:/yuedu_PC/apps/server/src/index.ts)
  - 新增 `GET /api/tvbox/jar-proxy`：`sid` 反查已导入 jar 源 → `prepare` → `proxy` → 回写
    status / mime / headers / body（不透传任意 URL）。
- [detail.ts](file:///F:/yuedu_PC/packages/engine-tvbox/src/jar/detail.ts) + [engine.ts](file:///F:/yuedu_PC/packages/engine-tvbox/src/engine.ts)
  - `rewriteProxyUrl()` 把 `proxy://…` 换成 `/api/tvbox/jar-proxy?…&sid=<源 id>`，参数原样保留。

### 1.3 实测证据

- 直调静态代理（新 runner + v2 guard jar）：
  `{"status":200,"mime":"application/dash+xml","body":"…"}`，解码 **4,735 B** MPD，
  `<BaseURL>` 为 `https://upos-sz-mirror*.bilivideo.com/…m4s`。
- 用真实 `createTvboxJarRuntime` 起临时 HTTP（`tmp/guard-941/serve-proxy.mts`，端口 43941）：
  `GET /api/tvbox/jar-proxy?do=bili&aid=17882189&cid=29193382&qn=16&type=mpd`
  → `HTTP/1.1 200`、`content-type: application/dash+xml`、`content-length: 4735`。
- 取 MPD 首个 `<BaseURL>` 做 Range（带 `Referer: https://www.bilibili.com`）：
  `206 Partial Content`、`Content-Range: bytes 0-4095/218647085`、**4,096 B**，
  首 16 字节 `00 00 00 20 66 74 79 70 69 73 6f 35`（`ftyp iso5`）⇒ 真实可解码分片。
- 既有 `/api/proxy` 未改动；相关 58 条测试全过。

## 2. guard dex 接口静态方法引用

### 2.1 根因

`javap` 证据：`AnimeAiGongHeGuo.playerContent` 里
`invokestatic // Method java/util/Comparator.comparing` 被 dex2jar 写成
`CONSTANT_Methodref(10)`；JVM 要求接口静态方法用 `CONSTANT_InterfaceMethodref(11)`，
运行期抛 `IncompatibleClassChangeError`。

### 2.2 修复

- 新增 [GuardJarFix.java](file:///F:/yuedu_PC/packages/sidecar-jvm/assets/GuardJarFix.java)（ASM 9.5）：
  - `INVOKESTATIC` / `INVOKESPECIAL` 且 owner 是接口 ⇒ `itf=true`；
  - `INVOKEINTERFACE` ⇒ `itf=true`；`INVOKEVIRTUAL` ⇒ `itf=false`；
  - 接口判定：jar 内 class access → JDK 类 `Class.forName` 兜底；解析不了的不改。
- [guard-dex.ts](file:///F:/yuedu_PC/packages/sidecar-jvm/src/guard-dex.ts)：
  - 转出 `fixed.jar` 后跑 `GuardJarFix` 生成 `fixed.patched.jar`，再做注解类覆盖；
  - `GuardJarFix.java` 按内容哈希编译缓存（`javac` + dex-tools 的 ASM）；
  - `GUARD_DEX_VERSION` **1 → 2**，避免旧产物命中缓存。

### 2.3 实测证据

- 转换日志：`[guard-dex] 接口方法归属修正：flipped=1`；产物
  `data/tvbox-assets/dex2jar/guard-dex/v2/f33f85af0ba9728b8b12/classes.jar`。
- `AnimeAiGongHeGuo.playerContent`（`tmp/guard-941/req-anime-play.json`）返回：
  `{"url":"http://m3bkbfdm.hzhcbkj.cn/…/32b235359c06214c2670cea06376eb12.m3u8","parse":0}`，
  不再有 ICCE。
- 33 影视仓 jar 源回归（`tmp/reg-941/regress-33.mts`）：
  `OKHTTP3 {"data":31,"empty":2,"error":0}` / `OKHTTP4 {"data":31,"empty":2,"error":0}`，
  `REGRESSIONS=0 IMPROVEMENTS=0`。

## 3. 文档收尾

- `docs/live/backlog.md` 删除 14 行已结案旧条目：
  `#918`/`#919`、`#920`~`#928`、`#930`、`#937`、`#938`、`#940`；
  「已移除」说明保留一行汇总；`#939`/`#941`/`#936` 保留。
- `#941` 行补本轮两项修复与 33 源回归数字。
- `pnpm check:docs`：**7954 → 6384**（606 个 .md，超标 0）。

## 4. 验证命令（可复跑）

```text
pnpm --filter @yuedu/engine-tvbox exec tsx --test src/jar/detail.test.ts src/engine-jar-play.test.ts
pnpm --filter @yuedu/engine-tvbox typecheck
pnpm --filter @yuedu/sidecar-jvm typecheck
pnpm --filter @yuedu/server typecheck
pnpm --filter @yuedu/server exec tsx --test src/__tests__/hls-playlist.test.ts src/__tests__/cors.test.ts src/__tests__/proxy-doc.test.ts src/__tests__/proxy-referer.test.ts src/__tests__/proxy-status.test.ts src/__tests__/proxy-timeout-780.test.ts
pnpm exec tsx tmp/reg-941/regress-33.mts
pnpm check:docs
```

单测：engine 27/27、server 代理相关 58/58、sidecar 13/13。
