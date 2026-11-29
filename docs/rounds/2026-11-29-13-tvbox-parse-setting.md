# 2026-11-29-13 · #891 用户自备外部解析接口

> 用户问：「parse>0 的源需要用户自备解析接口 —— 是否给了设置位？」
> 诚实回答：**没有**。它一直是轮次文档里挂着的「待定」，代码里只有一句拒绝。本轮补完。

---

## 1. 现状（改之前）

`jarPlay` 遇到 `parse > 0` 直接抛错：

```
该源需要外部解析接口（parse>0）；本仓不内置解析，请在源里自备直链
```

立场是对的（不内置、不预置任何解析服务），但对用户是死路：**他没有任何地方可以填**。

---

## 2. 改法

### 配置（`apps/server/src/tvbox-parse.ts`）

- 存 `<DATA_DIR>/tvbox-parse.json` → `{ "parseUrl": "…" }`，空串 = 关闭；
- 模板占位符支持 `{url}` / `${url}` / `%s`（不同脚本习惯）；
- **无占位符时自动补**：`https://jx/x` → `?url=`，已有 query 用 `&url=`；
- 校验只收 http(s)，并**拒绝本机/内网**
  （`127.` / `10.` / `172.16-31` / `192.168.` / `169.254.` / `::1` / `fc00::` 等）。

> 拒内网这条不是洁癖：解析接口是个「你让我访问什么我就访问什么」的角色，
> 允许填 `127.0.0.1` 等于给了个可被源指使的本地请求器。

### 引擎（`TvBoxEngineOptions.resolveParse`）

```
parse>0 且 resolveParse 有返回 → 用它（不报错）
parse>0 且没配            → 报错，文案指向「设置 · TVBox 外部解析」
```

引擎不知道配置存在哪，只收一个函数 —— 好处是引擎仍可被单测喂假实现。

### 接口与界面

| 位置 | 内容 |
|---|---|
| `GET /api/tvbox/parse` | `{ parseUrl }` |
| `PUT /api/tvbox/parse` | 校验 + 落盘，非法返回 `BAD_PARSE_URL` + 人话原因 |
| 设置页「播放」节 | 输入框 + 保存；说明「本软件不提供解析服务」 |

---

## 3. 实测

```
GET  → {"parseUrl":""}
PUT  https://jx.example.com/?url={url}  → {"ok":true,...}
PUT  http://127.0.0.1:9/jx              → {"error":"BAD_PARSE_URL","detail":"不能指向本机或内网地址"}
GET  → {"parseUrl":"https://jx.example.com/?url={url}"}
```

单元用例：模板三种占位符、无占位符补参、空串合法、`ftp://` 拒绝、五类内网地址拒绝、
引擎「有配置走模板 / 无配置报错指路」。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **147**（+2） |
| `server` | **344**（+7） |
| `facade` / `sidecar-jvm` / `core` | 154 / 16 / 1392 |

`pnpm -r typecheck` 全过。

> ⚠️ 全量跑 server 时 `login-window` 那条偶发失败（`Preferences: Crashed`，40s 超时）。
> 单独重跑 **1/1 通过** ⇒ 并发下浏览器崩溃导致的 flaky，与本轮改动无关。已记在这里，
> 后续该用例值得单独隔离跑（或加 `--test-concurrency=1`）。

---

## 5. 回主线：下一步按价值排序

用户列的主线：C4 catvod（35 站）/ drpy detail / E CPython / F 播放链 / G 直播。

我的判断顺序：

1. **F 播放链**（先把「播得出来」走通）：影院页 → 详情 → 选集 → 播放，现在
   TVBox 走 `MediaPlayer`，但 maccms/legado 影视的播放管道是否统一还没验证；
   这条不通常，C4 接进来也看不了。
2. **C4 catvod**（35 站，量最大）：需要 `CatVodSpider` 的 Java 侧实现，
   而 jar 侧车已就绪 —— 属于「已有通路，接一个类」。
3. **drpy detail**：drpy 源现在只有列表，详情/选集缺失。
4. **E CPython**：依赖 Python 运行时，成本最高，最后做。
5. **G 直播**：TVBox 配置里的 `lives` 字段（已解析但没消费）。
