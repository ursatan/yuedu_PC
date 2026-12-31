# 手册配图索引（42 张，R54 重截）

> 采集器：`scripts/capture-guide-shots.mjs`（CDP 驱动本机 Edge/Chrome，headless，零新依赖）。
> 复跑：见脚本文件头的三条前置（构建 → `PORT=3210 YUEDU_DATA_DIR=<临时目录>` 起服务 → 导入样书）。
> 图片全部为 **1440×900**（`30-settings-1024` / `16-source-mgr-1024` / `42-reader-1024` 为 1024×768），
> 原始 PNG、未缩放未转码。合计 4,172,921 B（42 张；取数 `du -cb docs/guides/images/* | tail -1`）。

| 编号 | 文件 | 页面 / 浮层 | 拍的是什么 |
|---|---|---|---|
| 01 | `01-home-1440.png` | 首页 | 统计卡 + 继续观影 / 继续阅读 |
| 02 | `02-home-768.png` | 首页（768 宽） | 窄屏单列排版 |
| 03 | `03-nav-narrow.png` | 首页 | 侧栏窄档（短标签） |
| 04 | `04-nav-icon.png` | 首页 | 侧栏图标档（悬浮出全名） |
| 05 | `05-nav-hidden.png` | 首页 | 侧栏隐藏档 |
| 06 | `06-search-1440.png` | 跨源搜索 | 搜索页空态与提示 |
| 07 | `07-search-768.png` | 跨源搜索（768 宽） | 窄屏排版 |
| 08 | `08-discovery-books-1440.png` | 书院 · 书源 | 发现页（无源时的引导） |
| 09 | `09-discovery-video-1440.png` | 影院 · 影视源 | 发现页（无源时的引导） |
| 10 | `10-discovery-rss-1440.png` | RSS 订阅 | 订阅页 |
| 11 | `11-video-lib-1440.png` | 影视库 | 影视条目列表 |
| 12 | `12-live-1440.png` | 直播 | 频道列表 |
| 13 | `13-downloads-1440.png` | 下载管理 | 下载队列 |
| 14 | `14-stats-1440.png` | 阅读统计 | 统计图表 |
| 15 | `15-source-mgr-1440.png` | 源管理 | 源列表 + 工具栏 |
| 16 | `16-source-mgr-1024.png` | 源管理（1024） | 窄屏表格 |
| 17 | `17-workshop-1440.png` | 规则工坊 | 规则编辑入口 |
| 18 | `18-source-import-dialog.png` | 源管理 → 导入源 | 粘贴文本 / 上传 / 链接 / TVBox 四页签 |
| 19 | `19-source-wizard.png` | 源管理 → 新建源 | 新建向导 |
| 20 | `20-source-passphrase.png` | 源管理 → 口令导入 | 口令框 + 读完即焚说明 |
| 21 | `21-source-subscriptions.png` | 源管理 → 源订阅 | 订阅列表 |
| 22 | `22-source-trash.png` | 源管理 → 回收站 | 已删源 |
| 23 | `23-settings-read-1440.png` | 设置 → 阅读 | 字号 / 行距 / 翻页 |
| 24 | `24-settings-tts-1440.png` | 设置 → 朗读 | TTS 引擎与音色 |
| 25 | `25-settings-replace-1440.png` | 设置 → 净化 | 替换规则 |
| 26 | `26-settings-backup-1440.png` | 设置 → 数据备份 | 备份 / 恢复 / WebDAV |
| 27 | `27-settings-cache-1440.png` | 设置 → 缓存治理 | 缓存用量与清理 |
| 28 | `28-settings-network-1440.png` | 设置 → 服务与网络 | 端口 / 代理 / 证书 |
| 29 | `29-settings-about-1440.png` | 设置 → 关于 | 版本 / 更新 / 许可 |
| 30 | `30-settings-1024.png` | 设置（1024） | 窄屏分区导航 |
| 31 | `31-shelf-1440.png` | 书架 | 分组栏 + 卡片 + 工具栏 |
| 32 | `32-shelf-import-dialog.png` | 书架 → 导入本地书 | txt/epub/zip 导入对话框 |
| 33 | `33-shelf-groups-dialog.png` | 书架 → 分组管理 | 分组增删改 |
| 34 | `34-shelf-detail.png` | 书籍详情浮层 | 封面 / 信息 / 目录 / 继续阅读 |
| 35 | `35-reader-text.png` | 阅读界面 | 正文排版 + 页脚进度 |
| 36 | `36-reader-toolbar.png` | 阅读界面 | 标题栏工具（32px 统一高度） |
| 37 | `37-reader-toc.png` | 阅读界面 → ☰ 目录 | 目录 / 书签 / 标注三页签 |
| 38 | `38-reader-bookmarks.png` | 阅读界面 → 目录 → 书签 | 书签页签（空态） |
| 39 | `39-read-style.png` | 阅读样式浮层 | 排版 / 字体 / 背景 |
| 40 | `40-read-style-font.png` | 阅读样式 → 字体 | 字体选择 |
| 41 | `41-read-aloud.png` | 阅读界面 → 朗读 | 正在朗读（当前句高亮） |
| 42 | `42-reader-1024.png` | 阅读界面（1024） | 窄屏正文 |

## 与旧图名的对应（R54 之前 → 现在）

旧目录是 47 张、名字不统一（`home-1440` / `20-settings-read` / `discovery_books-1440` 三种风格混用）。
本轮统一为 `NN-用途.png`；对应关系见本轮回执 `docs/rounds/`（内部），要点：

- `40/41/42-nav-*.png` → `03/04/05-nav-*.png`
- `source_mgr-*.png` → `15/16-source-mgr-*.png`
- `2x-settings-*.png` → `23..29-settings-*.png`
- `0x/1x-reader-*.png`、`11/14/15-read-style*`、`16-read-aloud` → `35..41`
- 旧图里依赖**真实书源/影视源**才能出现的界面（搜索结果、加入书架对话框、影视播放页）没有可复现语料：
  对应章节改用能复跑的图（搜索页空态、导入本地书对话框、书籍详情），文字说明保持原样。
