# 2026-10-13（第四十四批）`#432` LOFTER `deviceid` · JSON feed 不回落渲染 · 91视频嗅探 · 阅读页滚动

> 用户本轮三条报障：①RSS LOFTER「书馆 → 广场/偏好推荐」「综合/好粮榜」卡片加载弹
> `SELECTOR_MISS@parse … 列表规则解析为 0 条`（并附内核那句「渲染层回落已尝试（渲染页 196 字）」）；
> ②阅读页滚动坏了（热文文章页**两条滚动条乱跳**；其他正文页鼠标放正文上滚不动）；
> ③RSS 91视频 `cn8.x-91short.com` + 安卓 UA 已能出卡片，但**正文嗅探播放**报
> `networkError`/`manifestParsingError`。

## ① LOFTER 分类 0 条 = 源侧 7 个 URL 缺 `deviceid` 请求头

- **复现**：源是 yckceo **`rss/json/id/901`**（`sourceUrl=https://www.lofter.com`，
  `ruleArticles` 开头是那段 `cleandTags/authors` 过滤 `<js>`，与用户贴的报错**逐字一致**）。
  用真引擎 `AnalyzeRule` 跑 ruleArticles：源里「发现」这类能拿到真数据的分类 → 8 条 ✓；
  而报障的 4 个分类拿到的响应是 **HTTP 200 但列表为空**（`{data:{}}` / `{data:{list:[],offset:-1}}`）。
- **决定性实验**（同一 URL，只差一个请求头，**未登录**状态）：
  | 端点（分类） | 无 `deviceid` | 带 `deviceid` |
  |---|---|---|
  | `newsearch/v2/all.json`（tag·热门，sortUrl） | 0 | **20** |
  | `newsearch/all/post.json`（综合，buildTag） | 0 | **20** |
  | `question/tagChatExplore.json`（广场，书馆） | 0 | **10** |
  | `recommend/bookStoreFeedRecV2.json`（偏好推荐，书馆） | 0 | **10** |
  | `newweb/bookStore/recommendPost.json`（精选推荐/近期热门/潜力新作） | 0 | **10** |
  - 排除干扰：`if-modified-since` 单独加无效；`deviceid` 放 **query** 无效 ⇒ 只有**请求头**算数。
  - ⇒ LOFTER 把 `deviceid` 当「App 请求」标记；**该源其余 URL 早就写了**
    `"deviceid":"{{java.androidId()}}"`（如「🏷️ tag·发现」「tagPosts】POST」），**只有这 7 条漏了**
    —— 属源作者遗漏，**与内核无关**（登录与否也无关）。
- **处置**：按项目约定**不擅自改源文件**；给出**幂等补丁脚本** `.tmp-432/patch-lofter-deviceid.mjs`
  （干跑/`--write` 落盘 + 备份 `.bak7`；在临时副本上实测 **7/7 命中**、复跑 **0 改动**、
  改后 `JSON.parse` 自检通过）。**待用户授权落盘。**
- ⚠️「好粮榜」（`newapi/tagPosts.json` 的 `type=good`）是**站点侧已死**：换 `双女主/手机壁纸/
  百合/橘气/绘画` 五个 tag、带不带头都返回空（`type=new`/`total` 则可）⇒ 脚本**不动它**，
  用户可自行改成 `type=new`。

## ② 内核：接口型 feed（响应是 JSON）不再回落渲染层

- 用户贴的报错尾巴那句「渲染层回落已尝试（渲染后仍是 0 条，渲染页 196 字 —— 站点可能对无头浏览器
  另有拦截）」**归因误导**：这类 feed 是**站点 JSON 接口**，根本不是网页；`#421` 的 SPA 回落
  渲染一个 JSON 端点只会拿到 196 字的纯文本壳，还白起一次 Chromium。
- **改法**：`engine-rss` 的回落加判据 —— 响应体首个非空白字符是 `{`/`[`（容忍 BOM）
  ⇒ 跳过回落，`SELECTOR_MISS` 的 message 写明「响应体是 JSON（接口型 feed）⇒ 跳过渲染层回落」。
- **零回归**：能出结果的源一行都不多跑；只有「静态解析 0 条」时才会走到这条判据。

## ③ 91视频嗅探播放失败（`manifestParsingError`）——两条根因

- **根因 A（候选取错）**：正文 JS 写的是**播放器页**地址
  `ifa.src="https://ha2.dd.frcfwb.cn/t2player.html?url=https://ehapp2.dd.frcfwb.cn/cshort/xxx.m3u8"`
  —— 真 m3u8 在 `?url=` 里。`media-extract` 的 `MEDIA_KEY_RE` 只按「值里含 `.m3u8`」过审 ⇒
  候选[0] = 那个 **HTML 播放器页**。修：新增 `unwrapPlayerUrl`，**只当入口自身是网页扩展名**
  （`.html/.htm/.php/.asp/.aspx/.jsp/.shtml`）时解 `?url=`/`?src=`/`?path=`… 内层直链；
  ⚠️ **AGE 的 `jx…:8443/m3u8/?url=…` 解析页不碰**（路径非网页扩展名）⇒ `#430` 的
  「解析页候选交前端二级解析」口径**不动**（原锁原样通过）。
- **根因 B（放大器）**：`/api/proxy` 仅凭 **URL 含 `.m3u8`** 就做 HLS 重写 ⇒ 把那个 HTML 页
  **逐行当分片地址改写**（`https://ha2…/%3Chtml%3E…`）并以 `application/vnd.apple.mpegurl` 回传
  （实测复现）。修：`hls.looksLikeHlsBody(text)` = 必须以 `#EXTM3U` 起头（容忍 BOM/空行）；
  不通过 ⇒ **原样回传**且**不改 `content-type`**（连原样的 HTML 都不给回去正是最坏形态）。
  ★ 与 `isHlsPlaylist`（只看 URL/type 的粗筛，麻豆形态必须保留）**分成两条**，不合并。
- 附带更正：`#431` 我判的「白名单 = **TLS SNI**，客户端无解」**作废** —— 实测
  `cn8.x-91short.com` 裸请求 502、但**带 `Cookie: language=zh` 即 200**（502 自带
  `Set-Cookie: language=zh`）⇒ 是**反爬 Cookie 门**；源的 `enabledCookieJar:true` 正好让列表能出。

## ④ 阅读页滚动（两条并排滚动条 · 鼠标放正文滚不动）

- **根因 1（两条滚动条）**：阅读浮层 `.se-mask` 是 `position:fixed; inset:0`，但**背后那个长页面
  （书源/分类列表）的窗口滚动条没有被锁** ⇒ 视觉上「界面滚动条 + 阅读页滚动条」并排
  （`.se-panel` 宽 `min(920px,100%)`，窄窗口下几乎贴满 ⇒ 只差几像素），滚轮滚到正文尽头还会
  **链到背后的页面**把它滚走 = 用户说的「乱跳 / 无法滚动」。修：浮层 `open` 时记下
  `documentElement/body` 的 `overflow` 原值再置 `hidden`，关闭/卸载**还原原值**。
- **根因 2（滚不动）**：正文 iframe 是 `sandbox="allow-scripts"`（**无** `allow-same-origin`）
  ⇒ 不透明 origin 的**独立文档**；滚轮投递给它自己的文档，而**滚动链不跨文档边界**
  ⇒ iframe 没得滚时外层 `.se-body` 收不到 ⇒ 只能在 `.se-body` 的 16px 内边距窄带滚。修：壳层新增
  `buildWheelBridge`（非 passive；**先按滚动链语义**判「事件目标链上有没有可滚祖先」——有则不介入，
  视频页/播放列表这类自带内层滚动条的不被抢）+ 父页 `yueduWheel → .se-body.scrollBy`（`deltaMode` 归一）。
  顺带把高度回报由 `documentElement.scrollHeight` 改成 `max(documentElement, body)` 并补 `resize` 触发。

## 第四十五批（`#433`）用户复测后的二次修复

### ① 源侧 `deviceid` 补丁**已按用户授权落盘**

`node .tmp-432/patch-lofter-deviceid.mjs data/sources/book-482/https___www.lofter.com.json --write`
⇒ 7/7 命中（`startJs` 6 处 + `sortUrl` 1 处），备份 `…json.bak7`。（另实测启动页「搜索」用的
`newsearch/post.json` / `newsearch/v2/all.json` 也**同样缺 `deviceid`**（0→20 条）——
但该源的启动页搜索按钮**已被作者注释掉**，见下。）

### ② 热文文章页「一直跳顶 / 内侧滚动条时隐时现 / 无法滚动」⇒ **HTML 正文 iframe 改定高自滚**

- **真因**：不透明 origin 的 iframe 里 **`vh`/`dvh` 就是 iframe 自己的高度**，而该源正文 CSS
  大量用它（实测 `style` 字段里：`min-height:60vh`、`max-height:85vh/85dvh/100%`、
  `.cpop{max-height:90vh}`、`.cpop-list{overflow-y:auto}`、`.cb{max-height:100%;overflow-y:auto}`）。
  旧机制「内容页报 `scrollHeight` ⇒ 父页设 iframe 高」与之**互为因果**：高度变 ⇒ 60vh 变 ⇒
  `scrollHeight` 变 ⇒ 高度再变 ⇒ 父页 `scrollTop` 被反复钳位（跳顶）+ 那些 `overflow:auto`
  区块随高度出现/消失滚动条（时隐时现）+ 滚轮落在哪一层不稳定（滚不动）。
- **处置**：**iframe 定高 = 正文格可见高、由它自己滚**（与浏览器同构）：
  · 模板去掉 `:style="{height: htmlFrameH+'px'}"`，`.se-body` 加 `se-html` 类；
  · CSS `.se-body.se-html{overflow:hidden;display:flex;flex-direction:column}` +
    `> .rd-html{flex:1;min-height:0;display:flex;flex-direction:column}` + `.rd-html-frame{flex:1;min-height:0}`
    （正文标题与页内导航条保持自然高度，只有 iframe 吃剩余空间）；
  · **删掉 `htmlFrameH` 与高度回报 `REPORT`**（唯一消费方就是阅读器；不留死代码）。
- **滚轮桥同步加固**（否则新形态下正文反而滚不动）：
  · 先判 **本文档视口**（`document.scrollingElement`，**不看 `overflowY`** —— Chrome 里计算值是
    `visible` 但视口确实在滚）能不能滚，能滚就**不转发**；
  · 再走「目标链上的内层滚动容器」；
  · `clientHeight<=0` 的「假滚动条」不算可滚祖先（LOFTER 正文里有这种 0 高遮罩）。

### ③ 「推荐订阅」弹「暂无推荐合集」= **需要登录**（非缺陷）

`loadSubscrCols()` 打的是 `GET /newapi/subscribeCollection/list.json?offset=0&limit=15`，
实测（带不带头都一样）返回 **`{"msg":"需要先登录哦～(°ー°〃)","code":401}`** ⇒ `guessLikeList` 空
⇒ 源码里 `Host.toast('暂无推荐合集')`。源自带说明也写了「未登录也能浏览，但部分**个性化内容**无法显示」。
⇒ 需在「登录界面 → 添加令牌」保存 `lofter-phone-login-auth`。（可选源侧改进：空列表时改报
接口返回的 `msg`，但那要改源。）

### ④ 启动页「搜索无反应」= 该源自己把按钮关掉了

该源 `startJs` 里搜索按钮相关三行**全是注释**：
`// const searchBtn = document.getElementById('searchBtn');` … /
`// searchBtn.addEventListener('click', ()=>{ Store.flush(); Host.open('search'); });`，
且 `startHtml` 里 `#searchBtn` 写着 `style="display:none;"` ⇒ 点它本来就不会有反应（作者停用）。
**应用级搜索（源 `searchUrl`）不受影响**：`newsearch/post.json?key=…` 带 `deviceid` 实测 20 条。

## 基线（第四十五批后）

core **698**（+3）· engine-rss **113** · apps/server **121**（+1 `looksLikeHlsBody`）·
apps/web **477**（+8：滚轮桥 8 条）· facade 78 · engine-legado 236 · engine-maccms 40。
`tsc`/`vue-tsc` 零错误、`check:docs` 超标 0。
改 core/engine-rss/server/web ⇒ **已重打 bundle + web dist + portable.exe，需重启 3000**；
源侧（LOFTER `deviceid`）已落盘 ⇒ 同样需重启 3000 才生效。