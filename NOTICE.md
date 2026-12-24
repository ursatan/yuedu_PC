# NOTICE —— 许可与合规说明

## 许可证

本项目以 **GPL-3.0-only** 发布，完整文本见 [LICENSE](./LICENSE)。

书源规则的语义、字段契约与求值顺序对齐 **Legado（阅读）**，属于 GPLv3 项目的移植与再实现，因此同样遵循 GPL-3.0；上游许可证文本未见「or any later version」表述，故取 `-only`。

## 本仓库不携带任何源

- 仓库与发布包**不包含**任何书源 / 漫画源 / 影视源 / RSS 订阅源规则，也不包含第三方 jsLib 脚本镜像。
- 源只能由使用者**自行导入或新建**；本项目不提供、不推荐、不分发任何具体源。
- 源库为 `data/yuedu.db`（SQLite，含 `sources` / `sources_trash` 两张表）：
  - 默认位于运行目录下的 `data/yuedu.db`，可用环境变量 `YUEDU_DATA_DIR` 改变数据根目录；
  - **首次启动自动创建**空库与表结构，无需手动建表；
  - 空库不影响使用：应用照常启动，源列表为空，在「源管理」导入 JSON 或手动新建即可。

## 发布产物与校验

- 发布包（GitHub Releases 的 `YueDu-<版本>-win.zip`）在构建时以**发布模式**生成：
  `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`（不拷源语料、清掉上次开发构建残留）；
- 打包前后都会跑 `pnpm check:release`（`scripts/check-release-clean.mjs`）：**exit 0 才允许发布**，
  判据是「产物里不存在源文件/源目录」，而不是全文搜某个字段名；
- 首次启动自动创建空库 `data/yuedu.db`；**安装即空库**，源一律由使用者自行导入（无任何种子铺底）。
  发布包内不含 `data/seed/`、`data/jslib-mirror/`、任何 `*.db` 或第三方 jsLib 镜像。

## 第三方组件与许可


| 组件 / 项目 | 用途 | 许可 |
|-|-|-|
| [Legado（阅读）](https://github.com/gedoor/legado) | 书源规则语义与求值顺序的对齐基准 | GPL-3.0 |
| [legado-lyrics-overlay](https://github.com/byl669/legado-lyrics-overlay) | 桌面歌词窗交互设计参考（独立重实现） | GPL-3.0 |
| AppleCMS 采集接口生态 | 影视源接口的事实标准 | 各站点/项目各自条款 |
| jsoup | HTML 解析与选择器兼容层的语义基准 | MIT |
| [Win-box](https://github.com/yagami-hue/Win-box) | CPython 侧车 `runner.py` 的进程/行协议结构参考（按本仓协议重写） | MIT（Copyright (c) 2026 yagami-hue） |
| Electron / Vue 3 / Element Plus / Fastify / jsdom / undici | 运行框架与基础库 | MIT |

上游源码不随本仓库分发；各组件的完整许可文本随对应依赖分发，也可从各自仓库获取。

## 合法合规

- 本项目**仅用于个人学习与研究**，不提供任何内容服务。
- 使用本项目时，请遵守所在国家 / 地区的法律法规，以及目标站点的服务条款与 `robots` 约定。
- **不得**将本项目或其派生物用于侵权、盗版内容的批量获取或商业分发。
- 源规则、抓取到的内容及其版权归**原站点与原作者**所有；本项目不对其主张任何权利。
- 导入何种源、如何使用抓取结果，**由使用者自行决定并承担全部责任**；由此产生的法律与版权风险与本项目作者无关。

## 免责声明

本项目按「现状」提供，不附带任何明示或默示担保。作者不对使用本项目造成的任何直接或间接损失负责，也不对第三方源的有效性、合法性或内容负责。
