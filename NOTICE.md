# NOTICE —— 协议与来源说明

## 本项目协议

**GNU General Public License v3.0**（GPL-3.0），完整协议文本见 [LICENSE](./LICENSE)。

## 为什么是 GPL-3.0

本项目是 **Legado（阅读）** 的**移植/再实现**：书源解析的规则语义、字段契约与大量行为细节
（`AnalyzeRule` / `AnalyzeUrl` / `BookInfo` / `BookChapterList` 的求值顺序、`SourceRule` 的
`mode` 判定、`@put`/`@get`/`{{}}` 的作用域、jsoup 选择器兼容层等）都以 Legado 的实现为准绳逐条对齐。

仓库内还包含**从上游逐字复制**的源码片段，作为对齐依据：

```
docs/ref/legado-src/*.kt      # AnalyzeRule.kt / AnalyzeUrl.kt / AnalyzeByJSoup.kt / …
```

Legado 以 GPL-3.0 发布 ⇒ 上述复制与派生使本项目同样落入 GPL-3.0 的约束范围，
故本项目**同样以 GPL-3.0 发布**。

对 `"license"` 字段的取值说明：上游只在 `LICENSE` 里给出 GPLv3 全文，未见「or any later version」
的表述，因此本仓取 **GPL-3.0-only**（更保守的一侧）。

## 上游致谢

| 项目 | 说明 |
|---|---|
| **Legado（阅读）** | Android 小说阅读器，书源规则引擎的语义来源 <https://github.com/gedoor/legado> |
| **jsoup** | HTML 解析与选择器；本仓的 `jsoup-select` 兼容层按 1.16.2 的 `Evaluator` 语义逐条对齐 |
| **apple-cms 生态** | 影视源（CMS）采集接口的事实标准（本仓 `engine-maccms`） |

## ⚠️ 本仓库**不包含任何书源 / 影视源**

**发布形态（最终 git 版本）里不应含有任何源文件** —— 源由**用户自行上传或制作**。

当前工作副本里出现的源，都是**开发与回归测试用的语料**，不是产品的一部分：

| 路径 | 用途 | 说明 |
|---|---|---|
| `data/sources/book-482/` | 回归基线语料（482 源） | `scripts/baseline.mjs` 等探针使用 |
| `tests/fixtures/sources/**` | 单元/回归测试语料 | `regression.test.ts` 等使用 |
| `apps/server/sources/cms/` | 影视源样例 | `sample-cms.json` |

获取方式见 `tools/fetch_sources.py`（按需抓取，不入库）。

> 注：源本身**不是**本项目的著作权客体 —— 它们是从公开站点采集/网友分享的规则数据。
> 不入库既是为了减小仓库体积，也是为了不替用户决定他用哪些源。
