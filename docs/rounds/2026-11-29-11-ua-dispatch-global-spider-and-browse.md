# 2026-11-29-11 · #891 导入 UA 分发 + 全局 spider + TVBox 编辑项与浏览入口

> 三条用户报障，根因都不在「源坏了」。本轮把它们逐个查到底。

---

## 1. 「无法识别配置外壳」——站点按 UA 分发

报障地址：`http://tvbox.xn--4kq62z5rby2qupq9ub.top/`、`http://www.影视仓.com`
（TV 端/安卓端能导入，我们报「外壳识别失败」）。

`curl -A` 实测同一个 URL：

| UA | 结果 |
|---|---|
| `okhttp/3.14.9` | 200, **33087 B**, `{"spider": …, "sites": […]}` ← 真配置 |
| `Mozilla/5.0 …Chrome/126` | 200, 20660 B, `<!doctype html>` ← 导航落地页 |
| `TVBox` | 200, 20660 B, HTML |

**站点按 UA 分发**：播放器（OkHttp）拿配置，浏览器拿「线路导航页」。
而配置响应头是 `content-type: image/jpeg`（故意伪装）——所以判断只能看**内容**，不能看 content-type。

修法（`apps/server/src/import-fetch.ts`）：
1. 先用 TVBox 的 UA 抓；
2. 拿到 HTML 再退浏览器 UA 抓一次（少数站点反过来歧视 okhttp）；
3. 两次都是 HTML ⇒ 当**导航页**处理，把页里嵌的配置地址抽出来列给用户，
   而不是丢一句「无法识别外壳」。抽地址时排除 `t.me`/`github.com`/图片等噪声，
   并接受**裸域名**形态（`http://ai.xn--…top` —— 带 okhttp UA 请求根路径就是配置）。

**实测**：`http://tvbox.xn--…top` → 95 站 / 0.8s；`http://www.影视仓.com` → 34 站 / 0.4s。

---

## 2. jar 下载踩同一个坑（而且更隐蔽）

全局 spider 指向 `http://118.89.172.248:8025/jar/tan2.php`。
不带 UA 时下载到 **17464 字节、以 EF BB BF 开头**的内容 —— 就是那张落地页，而且**被当成 jar 缓存了**。
后续所有站点都报 `ClassNotFoundException`，看不出真因。

修法（`packages/sidecar-jvm/src/jar-store.ts`）：
- 下载带 TVBox UA（fetch 头 + curl `-A`）；
- **校验内容**：必须 `PK`（zip）或 `dex\n`，否则视为「站点给了网页/错误页」并**拒绝入缓存**；
- fetch 超时 60s → 120s：慢宿主（941KB 的 jar）实测 60s 不够，
  超时后再用 curl 从零重下会让总耗时翻倍。

> 这次是「缓存了坏数据」，比「下载失败」危险得多：失败会重试，坏缓存会一直错下去。

---

## 3. 全局 `spider` 被丢弃

TVBox 语义：站点没写 `jar` 时，用**配置顶层的 `spider`**。
我们的 `TvBoxConfig` 里根本没有这个字段，于是 33/33 个站点全报「该源没有 jar 字段」。

修法：`TvBoxConfig.spider` + `applyGlobalSpider(sites, spider)`
—— 只对**类名型 api**（`csp_Xxx` / `com.x.Y`）生效；
`./lib/drpy.min.js`、`.py` 属脚本运行时，塞 jar 会让它走错路。自带 `jar` 的不覆盖。

---

## 4. 规则工坊：TVBox 不再显示书源分区

`isCms ? MAC : isRss ? RSS : LEGADO` —— TVBox 落到最后那个分支，于是显示
「基本/搜索/发现/详情/目录/正文/段评」，而 TVBox 站点没有 `ruleSearch` 这类字段。

新增 `TVBOX_TABS`（三个分区，字段取 `TvBoxSite`）：

| 分区 | 字段 |
|---|---|
| 基本 | name / key / type / api / warehouse |
| 运行时 | ext（原样透传给 spider）/ jar / playUrl / header / playerType |
| 开关 | searchable / quickSearch / filterable / hide / categories |

左栏同步加 `tvboxSections`（id 必须一致，否则点左栏中栏不跟着切）。

---

## 5. TVBox 源终于有入口了

此前 TVBox 源在界面上只能「编辑/置顶/删除」，**没有任何办法看内容**。

新增 `TvBoxBrowseDialog.vue`：分类 → 列表 → 选集 → 播放，走既有 `/api/run`
（不需要新端点）。三个真实约束写进了代码注释：
- 首页常常只给分类不给片子 ⇒ 自动选中第一个分类拉列表；
- `payload.tid` 是分类、`payload.vodId` 是详情 id，混用会得到空详情；
- `parse>0` 会被引擎拒绝（需要外部解析接口）⇒ 照实显示原因，不假装能播。

源管理里对 `kind === 'tvbox'` 增加「浏览」按钮。

---

## 6. 顺带修掉两个自己引入的缺陷

1. `batch-child` 里用了 `__dirname` —— 它被 esbuild 打成 **ESM**（`batch-child.mjs`），
   运行时报 `__dirname is not defined`，**巡检任务直接失败**。改用 `process.cwd()`。
2. jar 下载 fetch 超时后 curl 从零重下（见 §2）。

---

## 7. 检查与实测

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **142**（+4 全局 spider） |
| `server` | **334**（+7 导入抓取） |
| `sidecar-jvm` | **16**（+1 非 zip 拒收） |
| `facade` / `core` | 154 / 1392 |

实测：导入 34 站成功 → 33 个 tvbox 源全部能加载全局 jar 并执行
（返回空列表的站点是**上游本身没内容/不可达**，hint 如实给出「spider 返回的列表为空」）。

---

## 8. 下一步

1. 浏览对话框的**分页与搜索**（现在只有第一页）；
2. `parse>0` 的源需要用户自备解析接口 —— 是否给一个「自定义解析地址」的设置位，待定；
3. 回主线：C4 catvod（35 站）/ drpy detail / E CPython / F 播放链 / G 直播。
