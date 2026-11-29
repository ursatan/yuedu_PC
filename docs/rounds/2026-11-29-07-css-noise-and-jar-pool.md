# 2026-11-29-07 · #891 报障修复 + jar 分池

> 三件事：① 「国产黑料（优）」报 CSS 错；② 移除应用内浏览器说明文案；③ 按 jar 分池。

---

## 1. 「Could not parse CSS stylesheet」不是播放失败的原因

先查了这条源在库里的样子：

```
name = 国产黑料（优）  kind = rss
字段 = articleStyle / cacheFirst / enableJs / injectJs / loadWithBaseUrl /
        preload / preloadJs / showWebLog / singleUrl / sortUrl / searchUrl / …
```

这是 **Legado RSS 源的「网页模式」**（`showWebLog` + `injectJs` + `loadWithBaseUrl`），
页面靠 WebView 渲染。而 `Could not parse CSS stylesheet` 是 **jsdom** 的告警。

实测确认：jsdom 遇到坏 CSS **不会抛错**（探针：坏 `<style>` 里塞 `url(` 截断，
照样返回完整 DOM）。所以：

> 这条告警**不影响 DOM 与选择器**（jsoup 干脆不解析 CSS），
> 但默认 VirtualConsole 会把它打到 `console.error`。本项目的 console 被日志/诊断面板消费，
> 于是用户看到「CSS 报错」，自然理解成「正文页坏了 / 视频放不了」。

**修法**：`parseHtml` 注入静默 VirtualConsole —— 只累加 `parseHtmlStats.cssNoise`，不转发；
需要看时用 `YUEDU_DEBUG_JSDOM=1`。这样既消除误导，又保留了「这类页面有多少」的观测口径。

> 视频为什么放不了，另行定位：该源走网页模式，播放在 WebView 里发生；
> 我们这条链路是 jsdom 静态解析 + 直链提取，二者能力不同。
> 本轮只解决「误导性报错」，不假装修好了播放。

---

## 2. 移除应用内浏览器说明文案

按用户要求删掉 `InAppBrowser.vue` 里那段「应用内浏览器：…（含 本机↗ / target=_blank 三条说明）」，
连带删除 `.iab-tip` 样式。功能不变，只是不再在界面上解释。

---

## 3. jar 运行时按 jar 分池

原先**换源就重建 JVM**。多仓展开后几十条源各自起进程，代价会累积。

- `pools: Map<jarPath, {sidecar, lastUsed}>`，命中且进程存活即复用；
- 上限 3 个，超出淘汰最久未用（不动当前要用的）；
- 进程已死则重建，不返回半死引用；
- `stats()` 暴露 `pools/reused/created/jars` 供诊断。

实测：

```
A 首次      406ms
B 首次    10454ms   （含 DEX 转换 + 依赖 + 桩 + 起进程）
回到 A       11ms   ← 复用命中
stats { pools: 2, reused: 1, created: 2 }
```

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `core` | **1389**（+2 CSS 静默；基线 4 失败 → 现 3 失败） |
| `engine-tvbox` / `facade` / `server` / `sidecar-jvm` | 138 / 154 / 322 / 12 |

★ 回归对照做了基线验证：把 dom 改动 stash 掉再跑，core 是 **4 个失败**；带上改动后 **3 个**。
即**没有引入回归**，反而少了一个。剩余 3 个是既存的环境相关失败：

1. `#386 apply(true, 空地址)：吃 http_proxy 环境变量`
2. `#821 选槽：单音色与原来逐字节一致`（TTS）
3. `openUserStore：默认走 SQLite，schema 版本已写入`

三条都与 DOM/解析无关，不属本轮范围，但**应当单独记账**而不是长期混在"通过"里。

---

## 5. 下一步

1. 把上述 3 个既存失败逐个定性（环境依赖 or 真 bug），别让它们长期挂着；
2. `RSS 网页模式` 的播放能力要单独评估（WebView 渲染 → 取直链，是另一条链路）；
3. 打包约束（sidecar assets 随包 + JDK 检测）仍未做。
