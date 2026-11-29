# 2026-11-29-06 · #891 jar 的 detail / play 接通

> S6 只做到列表（home/category）。本轮把 jar 源的详情与播放补上，
> 四段链路（列表 → 详情 → 选集 → 直链）在 jar 体系里齐了。

---

## 1. detail

`detailContent([id])` → `{list:[{vod_name, vod_pic, vod_content, vod_year, vod_actor,
vod_play_from, vod_play_url}]}` → 统一详情。

字段映射：`vod_content→summary`、`vod_pic→cover`、`vod_year/vod_area/vod_actor/...→meta`。

**剧集展开**：`vod_play_from` 按 `$$$` 分线路，`vod_play_url` 同样按 `$$$` 分线路、按 `#` 分集、
每集 `名称$地址`。展开成 `chapters`，`payload={flag,url}` 供 play 用。

### 三个真实坑

| 坑 | 处理 |
|---|---|
| 剧集名里带 `$`（`第1集$特别篇$http://…`） | 用**最后一个** `$` 切断，避免把地址切坏 |
| 只有 `vod_play_url` 没有 `vod_play_from` | 用「线路N」占位，保持结构一致（下游不用分支判断） |
| 多线路 vs 单线路 | 多线路标题 `线路A · 第1集`，单线路只显示 `第1集` |

没有解析到任何线路时写 `tocError`，不让 UI 面对空目录猜原因。

---

## 2. play

`playerContent(flag, url, [])` → `{parse, url, playUrl, header}`。

- `parse=0` → 直链，`header` 转成播放器请求头；
- **`parse>0` → 明确拒绝**：那表示需要外部解析接口，本仓立场是不内置、不预置（NOTICE），
  让用户自备直链，而不是悄悄接一个公共接口；
- 少数 spider 直接返回裸 URL 字符串（不包 JSON），也认。

---

## 3. 实测（真实 jar，离线）

`Hk.jar` 的 `AppYs`：

```
home   → items=6（分类被映射）hint=该分类没有条目，以下为分类
detail → title=movie chapters=0 tocError=spider 返回空结果（详情未实现或站点无数据）
```

类名不存在时（我一开始把 `DouBan/Configog` 当成了 Hk.jar 里的类）：

```
hint = jar 源执行失败：java.lang.ClassNotFoundException: com.github.catvod.spider.DouBan
```

**都不崩、不假装成功** —— 这是这套设计最重要的性质：任何一段失败都带原因回到 UI。

`detail` 用分类 id 当 `vodId` 自然是空（站点要的是详情页 id），这也说明
**列表项必须带真实 `vod_id`** 才能进详情；`AppYs` 分类页为空是上游站点失效（2023 jar），
所以本轮拿不到真实 id 做正向验证 —— 与 S5 的结论一致。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **138**（+15：解析 11 + 引擎 4） |
| `server` / `facade` / `sidecar-jvm` | 322 / 154 / 12 |

`pnpm -r typecheck` 全过。

---

## 5. 下一步

1. **按 jar 分池**：现在换源就重建 JVM（~1s）。同一 jar 下的多个源应共享进程，
   否则一个多仓展开后每条源都各起一个进程，代价会累积；
2. **打包约束**：sidecar assets 随包 + 用户机 JDK 检测（现在缺 JDK 会报 `javac ENOENT`，不好看也不好懂）；
3. batch-child 注入 jarRuntime；
4. 之后回主线：C4 catvod（35 站）/ drpy detail / E CPython / F 播放链 / G 直播。
