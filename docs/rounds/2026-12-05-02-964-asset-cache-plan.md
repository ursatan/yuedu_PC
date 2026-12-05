# 2026-12-05-02 · `#964` 日志溯源 + 资源资产本地化流程设计（评估与实现规划）

> 用户给了 200 行 server 日志，问三件事：① 这些信息怎么触发的、有无要修的；② tbox/legado 源依赖的 jar/js 能不能全部存本地、现在什么缓存策略、有没有时效；
> ③ 先评估并完善流程，再规划实现。

## 1. 日志溯源：每类是谁触发的

| 日志 | 触发链路 | 是否要修 |
|---|---|---|
| `[doctor] 巡检 #1：899 源 · error 17/25 …` + `[batch] 任务完成 kind=patrol` | **定时巡检**（默认 168h，重启后首轮）在批处理子进程里跑静态规则检查（不联网） | ❌ 正常 |
| `[batch] 源库装载完成：899 源` / `恢复 0 个 Cookie` | 子进程启动装载 | ❌ 正常 |
| `[tvbox-jar] [guard-dex] ARM 包命中已脱壳产物` + `已脱壳 guard 直连` | 每次 `prepare()`（每个源、每次会话首次） | 🔸 刷屏：同 jar 应只打一次（`#966`） |
| `[jvm] Java HotSpot … -Xverify:none …deprecated` | 侧车启动参数 | 🔸 去掉该参数（`#966`） |
| `[jvm] java.io.IOException: Cannot run program "chmod": CreateProcess error=2` | **加固包自己**解出 `.so` 后调 `chmod`（Windows 无此命令） | 🔸 无害（它 catch 了）；可选：放一个 `chmod` 假可执行或过滤该行 |
| `[tvbox-jar] [cookie] 站点「X」未注入：ext 不是 JSON…` | 每次调用都尝试注入 → 这些源 ext 是纯文本 | 🔸 刷屏：按源去重（`#966`） |
| `[stall] slow（循环仍活）req POST /api/aggregate/search 已 10s` + `aggregate:某片名` | 跨源搜索：多个源并行，最慢的 8~10s | ✅ 事件循环没被占死（"循环仍活"），属慢源正常表现 |
| `[stall] slow … detail(stream) 已 9s` | 影院详情流式加载（逐个线路拉取） | ✅ 同上 |
| `[stall] slow … proxy:https://img.ffzy888.com/…` + `[proxy-fail] timeout=1 ms=10210` | **图片取图代理**，站点图床 10s 超时 | ⚠️ 真问题：超时太长 + 无负缓存（`#967`） |
| `[proxy-fail] host=www.sudugu.orghttp …` | 源规则拼错 URL（`orghttp://`） | ⚠️ 应识别为「规则 URL 非法」（`#968`） |
| `[list] 列表解出 0 条（页面 2157 字节，列表规则=class.item）` | 站点改版；已有可执行 hint | ✅ 已是最优提示 |
| `[legado-toast] 七猫 严禁倒卖` | 源脚本自带 toast | ❌ 正常 |
| `[proxy] 源 x 的 header 是脚本型 —— 只支持静态 JSON header` | 取图代理能力边界 | ❌ 正常（已明确说明） |

## 2. 资源资产现状（四类，全部「命中即用、无时效」）

| 类型 | 位置 | 键 | 时效 | 容量/淘汰 | 失败回退 |
|---|---|---|---|---|---|
| TVBox/legado **jar** | `data/tvbox-assets/jars/`（`index.json` 记 `file/at/md5`） | `;md5;` 或 URL 哈希 | **无 TTL**（`at` 只记录不判） | 40MB 上限 | 无（重下失败直接报错） |
| **dex2jar 转换产物** | `data/tvbox-assets/dex2jar/{converted,guard-dex}` | 内容 sha | 无 | 无上限 | 无 |
| **远程 js**（de.js、sortUrl.js 等） | `data/jslib-mirror/` | URL 相对路径 + etag | 无 | 无 | **网络优先 → 镜像兜底**（与「本地优先」相反） |
| **wexguard 脱壳产物** | `data/tvbox-assets/dex2jar/guard-dex/v2/…` + `packs.json` | jar sha 前 20 位 | 无 | 无 | 无（未见登记即报 ARM 不支持） |

结论：
- 用户要的「拿到后全部存本地」——**jar/js 已经会落盘**，但**js 是网络优先后才用镜像**；
- **没有时效**：一旦拿到就永远用（哪怕站点已更新）；也**没有清理入口**（只能手动删目录）。
- 没有「过期重拉 / 成功清旧 / 失败留旧 / 旧坏则清」这套语义。

## 3. 目标流程（`#964` 设计）

### 3.1 manifest 统一

`data/assets/manifest.json`（新），每条：

```json
{ "<key>": { "kind": "jar|js|dex|guard|payload", "url": "…", "path": "相对路径",
  "sha256": "…", "size": 1234, "fetchedAt": 1733…, "lastUsedAt": 1733…,
  "etag": "…", "state": "ok|stale|broken", "failCount": 0 } }
```

### 3.2 读取与刷新（离线优先 + stale-while-revalidate）

```
取资产(key)
  ├─ 本地有 & 未超 TTL          → 直接用（不打网络）
  ├─ 本地有 & 超 TTL
  │    ├─ 先返回旧值（标记 stale，UI 可显示「已过期但仍可用」）
  │    └─ 后台重拉：
  │         ├─ 成功 → 原子替换 + 更新 manifest（fetchedAt/sha）+ 清旧文件
  │         ├─ 失败但旧值仍能解析/校验通过 → 保留旧，state=stale，failCount+1
  │         └─ 旧值也坏（zip 损坏/类缺失） → state=broken → 删除 → 下次强制重拉
  └─ 本地无 → 同步重拉（带 120s 超时与 UA）→ 失败则报错（与现在一致）
```

- **TTL 默认 7 天**；设置页可选 `3 / 7 / 30 / 永久`（`#965`）；
- 「永久」= 不主动刷新，仅失败时重拉（适合离线用户）；
- 重拉走 `If-None-Match`/`If-Modified-Since`（manifest 存 etag），304 只更新 `fetchedAt`，省流量；
- 并发去重：同 key 同时只允许一个在飞（Promise map）。

### 3.3 容量与清理

- 总上限 512MB（可配），超出按 `lastUsedAt` LRU 淘汰（**只淘汰可重拉的**，`guard/payload` 这类离线产物保留并提示）；
- 手动「清理缓存」：全清 / 按类型清 / 只清 `stale+broken`；
- `GET /api/assets/stats` 给条数、占用、最旧/最新、stale 数。

### 3.4 与现有链路的差异

- `jar-store.cached()` 改为走 manifest 的 `resolve()`（保留 `;md5;` 强校验语义）；
- `jslib-mirror` 的「网络优先」改为「本地优先 + 过期后台刷新」，失败再走网络兜底（用户明确要「全部存本地」）；
- `guard packs.json` 保留（人工登记），但纳入 manifest 统计。

## 4. 实现分期与验收

| 期 | 内容 | 验收判据 |
|---|---|---|
| **P1**（`#964` 核心，约 1 天） | manifest + `resolve()` + TTL + SWR + 并发去重；jar 与 js 两条链路接入；日志去重（`#966`） | 断网后仍能起 10 个 jar 源；把 TTL 调到 1 分钟能观察到后台重拉；同 key 并发只下载 1 次（单测） |
| **P2**（`#965`，约 1 天） | 设置·「资源缓存」面板（统计/TTL/清理）+ `/api/assets/*` | 面板数字与磁盘一致；清理后能重拉成功 |
| **P3**（`#967`/`#968`，各半天） | 图片代理超时 6s + 负缓存 + host 短路；URL 非法判据 | 同一坏图只请求一次；`orghttp://` 不再产生一次失败请求 |

## 5. 风险

- **离线优先**与「站点更新后要拿新 js」冲突 ⇒ 用 TTL + 后台刷新折中，且给「强制刷新」按钮；
- jar 被 LRU 淘汰后离线场景会失效 ⇒ `guard/payload` 永不自动淘汰；
- manifest 写坏会导致全部资产 miss ⇒ 原子写 + 损坏时按目录重建（视为无缓存）。

## 6. 本轮变更

- 新增挂账 `#964`~`#968`（见 `backlog.md` §5）；
- 无代码变更（本轮只做评估与规划）。
