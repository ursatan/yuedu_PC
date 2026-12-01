# 2026-12-01 · 22 — 三个本地 `.py` 源核查：lxml / gzip / 站点死亡

> 用户要求：「核查 `data/TVBox` 下 `量子影视.py`、`爱美剧.py`、`红果-合并集数版(1).py`。
> 判定是不是 TVBox 引擎支持的 py 源、和现有能跑的 `py_cctv_full.py` 差在哪；
> lxml 这类依赖查明侧车只带 pycryptodome 的策略，评估内置可行性；
> 量子 homeContent 超时 20000ms 区分站点慢/死循环/超时口径；红果返空确认结构变化还是脚本问题。
> 用隔离端口 + 临时数据目录实测（3000 别重启）；这一轮不重建 dist；不 push、不 amend、不用 git add -A。」

---

## 1. 判定：三者都是引擎支持的 py 源

三者都满足引擎判据：`type=3` + `api=localpy://…/*.py` → triage `runtime='py'` → CPython 侧车；
脚本均实现 `class Spider(base.spider.Spider)` 与 `homeContent/categoryContent/detailContent/
searchContent/playerContent`，**协议与 `py_cctv_full.py` 完全一致**（`init(extend)`、方法签名、
返回 `{"class", "list"}`）。

差异只在依赖与写法：

| 源 | 依赖 | 写法 |
|---|---|---|
| `py_cctv_full.py`（基线） | 仅 stdlib + `base.spider` | 直接 `self.fetch(...)`，解析 JSON |
| `量子影视.py` | `requests`（shim 已覆盖） | hipy 头注释；`try: from base.spider import Spider` |
| `爱美剧.py` | **`lxml`（模块顶层 import）** + 可选 zstandard/brotli | requests + `etree.HTML`/xpath；自定义压缩解包 |
| `红果-合并集数版(1).py` | requests + 可选 Crypto/cryptography | 官方 SSR `_ROUTER_DATA` 解析 + 本机弹幕/流服务 |

截图里「运行时未接（阶段 C/D/E）」是**过时文案**（E 段已接通），本轮一并改掉。

---

## 2. 根因与修复

### 2.1 爱美剧：`No module named 'lxml'`

侧车此前只按需解压 pycryptodome。补 `lxml` wheel（**无 abi3**，按 CPython 次版本选）：

- `packages/sidecar-py/src/index.ts`：新增 `LXML_WHEELS`（5.2.2，cp38–cp312）+
  `pythonVersion` 传入 `ensurePyLibs`，装到 `cacheDir/pylibs`（`YUEDU_PY_LIBS`）。
- 体积：cp311 wheel **3.8MB**，解压 **8.5MB**（自带 libxml2/libxslt DLL）；不需要 pip。
- 代价：cp313 暂无 5.2.2 wheel → 跳过并打日志（不影响不用 lxml 的源）。

另有**第二个必现坑**：`requests` shim 的 `Session` 没有 `.proxies` 属性，而爱美剧写
`proxies=self.session.proxies or None` ⇒ AttributeError 被源自己的 try/except 吞掉 → 永远空列表。
已给 `Session` 补 `proxies/verify/trust_env/params/cert`，并按 requests 语义合并 headers（请求头优先）。

### 2.2 红果：有分类、无卡片

不是站点结构变化，是 **shim 不解 gzip**：`_decompress` 用 `headers.get("content-encoding")`，
而 urllib 给的键是 `Content-Encoding`（大写 C/E）⇒ 恒为 None，`r.text` 拿到 62,645 字节压缩乱码，
`_ROUTER_DATA` 自然找不到（页面实际 252KB 正常 SSR）。

修复：`_decompress` 走 `CaseInsensitiveDict`。另补 `Response.ok` / `iter_content`（`stream=True` 源会调）。

### 2.3 量子影视：20s 超时

两个采集域名全死：`cj.lziapi.com` 连接挂起（urllib 双栈地址各等 10s），`cj.lzcaiji.com` 立即 reset。
脚本串行 `timeout=10` × 2 域，**实测直接跑 runner 20.34s**，恰好压线 20s 侧车超时；即使放宽超时，
返回也是 `{"class": []}`。**不是死循环，是站点下线**；没有可替换的官方镜像（DNS 全部失败），如实挂账不修脚本。

---

## 3. 实测（隔离端口 3919 + `tmp/py-check/data`，未碰 3000）

| 源 | home | category | detail | play |
|---|---|---|---|---|
| 爱美剧 | 30 卡片 / 5 分类（4.6s 含启动） | 36 条（tid=1，0.67s） | 12 集（419ms） | 真 m3u8（3.1s） |
| 红果 | 5 分类 / 2 组筛选（802ms） | 各 24 条；rank 20 条（0.4–0.5s） | 28 集（2.9s） | 未复验（本轮未改动播放） |
| 量子影视 | **20000ms 超时**（24.1s 返回） | — | — | — |
| py_cctv_full（回归） | 6 筛选条 | 20 条 | — | — |

`pylibs` 实际落盘：`Crypto/` + `lxml/` + 两个 marker。

---

## 4. 边界

- 未重建 dist / bundle；`apps/desktop/sidecar-py-assets/` 仍是旧拷贝（打 bundle 时会重新拷）。
- lxml 走**按需下载**（与 pycryptodome 同策略），离线机器需预置 `cacheDir/pylibs`。
- 爱美剧站点会随机回 zstd/br；本轮实测均为 gzip，未额外引入 zstandard/brotli。
- 量子影视需要新采集域名才有救，属源资产问题，不在引擎内硬编码。
