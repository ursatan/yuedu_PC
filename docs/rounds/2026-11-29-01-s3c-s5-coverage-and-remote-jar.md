# 2026-11-29-01 · #891 D-S3c/S5：链接桩、站点级覆盖率、远程 jar

> 承接 `2026-11-28-11`。本轮三件事：补链接桩并暴露 `init` 缺口、把覆盖率算到**站点级**、
> 实现远程 jar 获取（数据表明它是当前最大瓶颈）。

---

## 1. S3c 链接桩：补了 4 个，暴露一个真实缺口

新增 `android.os.Handler / Looper / Message / Bundle` 桩，以及 `Context.getApplicationContext()`。
效果：`AliShare` 从「缺 WebViewClient」→「缺 Handler」→「`Context.getPackageName()` 空接收者」。

顺着栈查到**平台行为缺口**（不是桩的问题）：

```
NullPointerException: ... because the return value of
  "com.github.catvod.spider.Init.context()" is null
```

真实 TVBox 在 App 启动时会调**全局** `Init.init(context)`，各 spider 再通过 `Init.context()` 取；
我们只调了实例的 `init()`，所以 `Init.context()` 恒为 null。

已在 `SpiderRunner` 补两层：
1. `initGlobal()`：反射调用 `com.github.catvod.spider.Init.init(ctx)`；
2. 兜底：`Init.get().d = ctx`（有些壳直接读 `Application` 字段而不是走 init 方法）。

`AliShare` 仍未打通（`Init` 是加固壳的一部分，其单例/字段初始化路径没吃透），
但这两层是**正确的平台语义**，对其它 spider 有效，保留。

> 说明：本轮覆盖率数字没涨（仍 10/23）。桩补到这一步，**剩余失败已经不是"缺类"能解释的了**。

---

## 2. S5 站点级覆盖率（本轮最重要的数字）

把「jar 覆盖率」与真实站点交叉：

| 指标 | 数值 |
|---|---|
| 带 `jar` 字段的唯一站点 | **427** |
| 其 jar 在本地语料里 | 115（**26.9%**） |
| └ 其中 `homeContent` 已验证可用 | **112（26.2% 的总量）** |
| 需要远程下载 jar | **312（**73.1%**）** |
| 不同 jar 文件名 | 50（本地只有 9 个） |

Top 站点数的 jar：`HCCX.jar` 62（远程）· `config.jar` 45（本地）· `Hk.jar` 40（本地）·
`xzy1029.jar` 35（远程）· `xbpq新版.jar` 26（远程）。

**结论**：本地 25 个 jar 只能解释四分之一的站点，**73.1% 的站点卡在"jar 要下载"**。
补桩的边际收益远小于做远程 jar 获取 —— 优先级据此调整。

---

## 3. 远程 jar 获取（`packages/sidecar-jvm/src/jar-store.ts`）

支持语料实测的三种字段形态：

```
https://x/spider.jar
https://x/a.jar;md5;3f392906...        ← 带校验
https://x/xzy1029.jar?inline=false     ← 带查询串（inline 是下载开关，不是资源标识）
clan://TVBox/jar/spider.jar            ← 本地包（明确报错并指向「本地包导入」）
```

缓存策略：
- **带 md5 按 md5 命名** ⇒ 同内容不同 URL 共享（跨仓互抄同一 jar 是常态），且校验通过才落盘；
- 不带 md5 按 URL 哈希命名；`index.json` 记来源与时间；
- **先写 `.part` 再 rename** ⇒「下了一半的 jar」不会成为缓存命中；
- 下载失败不缓存（下次重试）。

用例 6 个：三形态解析 / 缓存命中 / md5 不匹配拒收 / 同 md5 共享 / 本地路径 / clan 指引。

### 真实网络验证：拦住了坏下载，也暴露语料已失效

拿语料里的真实 URL 跑：

| URL | 结果 |
|---|---|
| `github.moeyy.xyz/.../HCCX.jar` | HTTP 502（代理挂了） |
| `git.acwing.com/.../xzy1029.jar;md5;5a3a30…` | **md5 不匹配（期望 5a3a30，实际 faa6c7）** |

手动验证后者：返回的是 `<!DO…` 的 **HTML 登录页**，不是 jar ⇒ **md5 校验正确拦下了一次坏下载**，
这正是它存在的意义。同时说明：**2023 年代的语料里，远程 jar 地址大量已失效**，
即使做了下载器，也拿不到当年那份 jar。

本环境 GitHub raw 被拦（`http=000`）、jsdelivr 403，所以没能完成"下载→转换→取列表"的完整正向验证。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `sidecar-jvm` | **12**（+6 jar-store） |
| `engine-tvbox` | 91 |
| `facade` / `server` | 154 / 319 |

`pnpm -r typecheck` 全过。

---

## 5. 下一步（S6）

1. **jar 获取接进引擎**：`triage` 的 `runtime:'jar'` 站点点进来时先 `jarStore.ensure(site.jar)`，
   再 dex 转换、再侧车调用；失败按类型给用户看（地址失效 / 校验失败 / 需要本地包）；
2. **失效地址兜底**：md5 不匹配时把「服务器返回 HTML」这类情况单独提示，而不是笼统报校验失败；
3. 加固壳 `Init` 的真实初始化路径（1 个 jar，低优先）；
4. 覆盖率表并入 backlog 的验收口径。
