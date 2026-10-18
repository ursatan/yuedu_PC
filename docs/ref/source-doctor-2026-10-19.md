# 源医生 · 离线诊断（2026-10-19）

> 自动生成：`npx tsx scripts/source-doctor.mts --write`。判据与引擎同一实现（`needsJavaBridgeL1`）。
> 源总数 **728**（imported + book-482，按 url+name 去重）。

## 汇总

| 类别 | 级别 | 数量 |
|---|---|---|
| `JS_SYNTAX` JS 语法错误 | 🔴 错误 | **28** |
| `NO_URL` 源地址为空 | 🔴 错误 | **8** |
| `NO_SEARCH` 搜索不可用 | 🟡 可疑 | **12** |
| `NO_TOC_LIST` 目录规则缺失 | 🟡 可疑 | **13** |
| `UNSUPPORTED_API` 使用未实现的 Java API | 🟡 可疑 | **14** |
| `L1_LOCK` 强制留 L1（主线程阻塞） | 🔵 信息 | **28** |
| `TPL_UNBALANCED` 模板占位符不配对 | 🟡 可疑 | **7** |
| `SEARCH_NO_KEY` 搜索 URL 无关键词占位 | 🟡 可疑 | **51** |
| `NO_CONTENT_RULE` 正文规则为空（章节链接即正文） | 🔵 信息 | **10** |

## 明细

### `JS_SYNTAX` JS 语法错误（28）

- **📖Lofter** — Invalid or unexpected token｜第 1 行：##</*\w.*?>｜片段头：##</*\w.*?>
- **引力圈【只能搜索作者】** — Invalid regular expression: missing /｜第 5 行：text = String(java.getString("$.text",list[i])).replace(/<\/*span.*?>| style｜片段头：let list; function putContent(list){ let json = {} for(i in
- **🍅木里书屋🍅** — Malformed arrow function parameter list｜第 18 行：[["男频","1"],["女频","0"]].map([title,id]=>{｜片段头：let sort = []; push = (title, url, type) => sort.push({ 
- **🌈pixiv小说（免梯小说漫画）** — Invalid or unexpected token｜第 35 行：​fixed = fixed.replace(".png}}", ".png\"}}");｜片段头：let yes = java.get('yes'); let cid =java.get('cid'); cache.p
- **纵横中文网api[搜书专用]** — Malformed arrow function parameter list｜第 22 行：].map([title, Id] => {｜片段头：sort = []; push = (title, url, type) => sort.push({ titl
- **黄果剧场** — Unexpected identifier '请到目录中选择剧集观看'｜第 1 行：(function(){var r=Packages.org.jsoup.Jsoup.parse(String(result));var u=String(｜片段头：(function(){var r=Packages.org.jsoup.Jsoup.parse(String(resu
- **🌙 七猫小说 · API** — Invalid or unexpected token｜第 138 行：if (t[0] == 'sp') url = "x';｜片段头：var cfg = {}; try { cfg = JSON.parse(String(source.getVariab
- **⚡📂茄子免费小说** — Invalid or unexpected token｜第 1 行：##[\(（【].*?[求更谢乐发订/万字票合补加].*?[】）\)]｜片段头：##[\(（【].*?[求更谢乐发订/万字票合补加].*?[】）\)]
- **⚡📂星空小说** — Malformed arrow function parameter list｜第 54 行：].map([title,$]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 
- **📂宜搜小说（优）** — Malformed arrow function parameter list｜第 19 行：["出版©️分类",["短篇","经典名著","其他出版","现代文学"]]].map([tit,list]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 
- **⚡📂点众阅读** — Malformed arrow function parameter list｜第 15 行：list.forEach([title, id, rankList, cateList] => {｜片段头：let finds = []; let push = (title, url, type) => finds.push(
- **⚡📂繁星小说** — Malformed arrow function parameter list｜第 13 行：bd.map([title,list]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 
- **📷🔞HentaiCosplay** — Unexpected token '{'｜第 4 行：}else of(book.intro==""){｜片段头：if(baseUrl.slice(0,4)=="http"){ baseUrl }else of(book.in
- **📘轻小说** — Malformed arrow function parameter list｜第 13 行：arList.map([title,uri]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 
- **🏷晋江文学【阅读版本请用3.6版本及以上】** — Invalid or unexpected token｜第 1 行：##,分,|已完结,,(?=\d+分)｜片段头：##,分,|已完结,,(?=\d+分)
- **🏷书旗小说** — Malformed arrow function parameter list｜第 51 行：categoryList = categorizedData(i).map([title,list]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 
- **📂小米阅读** — Malformed arrow function parameter list｜第 17 行：[["人气榜","golden"],["新书榜","new"],["完结榜","end"],["热搜榜","search"]].map([titl｜片段头：sort=[]; push=(title,url,type)=>{ json = JSON.stringify({ 
- **🔞36小说网** — Invalid or unexpected token｜第 1 行：##36小说.*|起点中文.*|.*最新章节.*|.*全文阅读.*｜片段头：##36小说.*|起点中文.*|.*最新章节.*|.*全文阅读.*
- **📥恩京的书房** — Invalid or unexpected token｜第 1 行：##、##,｜片段头：##、##,
- **🏷阅文集团** — Invalid or unexpected token｜第 1 行：##(?m)\|$｜片段头：##(?m)\|$
- **⚡📂西瓜小说** — Malformed arrow function parameter list｜第 98 行：]]].map([title,list]=>{｜片段头：sort=[]; push=(title,url,type)=>sort.push({ title: title, 
- **📷🔞AsianPornImage** — Unexpected token '{'｜第 4 行：}else of(book.intro==""){｜片段头：if(baseUrl.slice(0,4)=="http"){ baseUrl }else of(book.in
- **⚡📂全本小说** — Malformed arrow function parameter list｜第 19 行：list.map([title,b]=>{｜片段头：sort=[]; push=(title,url,type)=>{ return sort.push(JSON.st
- **📂顶点小说#6** — Malformed arrow function parameter list｜第 14 行：["女频","2"]].map([title,id]=>{｜片段头：var sort=[]; push=(title,url,type,size)=>sort.push({ "ti
- **⚡📂顶点小说** — Malformed arrow function parameter list｜第 14 行：["女频","2"]].map([title,id]=>{｜片段头：var sort=[]; push=(title,url,type,size)=>sort.push({ "ti
- **📂乐读小说** — Malformed arrow function parameter list｜第 30 行：fl.map([title,gender,list]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 
- **⚡📂猫眼看书** — Malformed arrow function parameter list｜第 32 行：list.map([title,B]=>{｜片段头：sort=[]; push=(title,url,type)=>sort.push({ title: title
- **📂传奇中文** — Malformed arrow function parameter list｜第 17 行：fl.map([title,list]=>{｜片段头：sort=[]; push=(title,url,type1,type2)=>sort.push({ title: 

### `NO_URL` 源地址为空（8）

- **24凹凸** — bookSourceUrl 为空
- **XH发布页** — bookSourceUrl 为空
- **阅读 · 全版本汇总** — bookSourceUrl 为空
- **源仓库(官方纯净)** — bookSourceUrl 为空
- **每日大赛-视频** — bookSourceUrl 为空
- **Meimodu(墙)🔞** — bookSourceUrl 为空
- **腾漫** — bookSourceUrl 为空
- **_index.json** — bookSourceUrl 为空

### `NO_SEARCH` 搜索不可用（12）

- **添加-目录网址** — 无 searchUrl 且 ruleSearch.bookList 为空
- **MP3流媒体电台合集** — 无 searchUrl 且 ruleSearch.bookList 为空
- **24凹凸** — 无 searchUrl 且 ruleSearch.bookList 为空
- **XH发布页** — 无 searchUrl 且 ruleSearch.bookList 为空
- **阅读 · 全版本汇总** — 无 searchUrl 且 ruleSearch.bookList 为空
- **源仓库(官方纯净)** — 无 searchUrl 且 ruleSearch.bookList 为空
- **每日大赛-视频** — 无 searchUrl 且 ruleSearch.bookList 为空
- **Meimodu(墙)🔞** — 无 searchUrl 且 ruleSearch.bookList 为空
- **书海阁(book.washai.net)** — 无 searchUrl 且 ruleSearch.bookList 为空
- **腾漫** — 无 searchUrl 且 ruleSearch.bookList 为空
- **爱奇小说网_ST** — 无 searchUrl 且 ruleSearch.bookList 为空
- **_index.json** — 无 searchUrl 且 ruleSearch.bookList 为空

### `NO_TOC_LIST` 目录规则缺失（13）

- **秋猫小说(待修改)** — ruleToc 缺 chapterList 与 chapterUrl
- **24凹凸** — ruleToc 缺 chapterList 与 chapterUrl
- **XH发布页** — ruleToc 缺 chapterList 与 chapterUrl
- **阅读 · 全版本汇总** — ruleToc 缺 chapterList 与 chapterUrl
- **源仓库(官方纯净)** — ruleToc 缺 chapterList 与 chapterUrl
- **每日大赛-视频** — ruleToc 缺 chapterList 与 chapterUrl
- **Meimodu(墙)🔞** — ruleToc 缺 chapterList 与 chapterUrl
- **腾漫** — ruleToc 缺 chapterList 与 chapterUrl
- **📥️八零电子** — ruleToc 缺 chapterList 与 chapterUrl
- **📥八零电子书** — ruleToc 缺 chapterList 与 chapterUrl
- **📥伪书香** — ruleToc 缺 chapterList 与 chapterUrl
- **📥知轩藏书** — ruleToc 缺 chapterList 与 chapterUrl
- **_index.json** — ruleToc 缺 chapterList 与 chapterUrl

### `UNSUPPORTED_API` 使用未实现的 Java API（14）

- **📖微博** — JavaImporter（with 作用域，P0-1b 未做）
- **自用极品书源** — okhttp3（Legado 的 OkHttp 桥，未实现）
- **🎨禁漫天堂** — JavaImporter（with 作用域，P0-1b 未做）
- **📚木里聚合s.11.20[公益正式]** — okhttp3（Legado 的 OkHttp 桥，未实现）
- **🔞禁漫天堂API** — Bitmap（原生图片编解码，未实现）
- **⚡📂茄子免费小说** — JavaImporter（with 作用域，P0-1b 未做）
- **⭐七猫[官方]v3.9.61✨** — JavaImporter（with 作用域，P0-1b 未做）
- **⚡📂星空小说** — JavaImporter（with 作用域，P0-1b 未做）
- **🎨🔞禁漫天堂** — JavaImporter（with 作用域，P0-1b 未做）
- **🏷阅文集团** — okhttp3（Legado 的 OkHttp 桥，未实现）
- **⚡📂西瓜小说** — JavaImporter（with 作用域，P0-1b 未做）
- **🔞爱腐文** — Bitmap（原生图片编解码，未实现）
- **📂乐读小说** — JavaImporter（with 作用域，P0-1b 未做）
- **💸📚大灰狼聚合5.8.20(vip完全版)** — okhttp3（Legado 的 OkHttp 桥，未实现）

### `L1_LOCK` 强制留 L1（主线程阻塞）（28）

- **📖微博** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **存书啦** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **自用极品书源** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🎨禁漫天堂** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **63书阁** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **金银小说网** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🔍 找书啦·求书互助** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **黄果剧场** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **格格党网** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **®️爱丽丝书屋（大侠修）** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **台湾小说网(twkan.cc)** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **📚木里聚合s.11.20[公益正式]** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🔞禁漫天堂API** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **⚡📂茄子免费小说** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **⭐七猫[官方]v3.9.61✨** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **⚡📂星空小说** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **⚡📂点众阅读** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **📚聚合书库（+++）** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🎨🔞禁漫天堂** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🔞爱丽丝书屋** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **⚡📂超凡小说** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🌍🔞爱丽丝书屋** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🏷阅文集团** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **⚡📂西瓜小说** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **🔞爱腐文** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **📂乐读小说** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **📂中文看** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）
- **💸📚大灰狼聚合5.8.20(vip完全版)** — 含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）

### `TPL_UNBALANCED` 模板占位符不配对（7）

- **引力圈【只能搜索作者】** — {{ 36 个 / }} 35 个（缺闭合）
- **⚡📂酷我小说[api]** — {{ 11 个 / }} 10 个（缺闭合）
- **⚡📂繁星小说** — {{ 12 个 / }} 10 个（缺闭合）
- **📂小米阅读** — {{ 20 个 / }} 18 个（缺闭合）
- **📂️连城读书** — {{ 31 个 / }} 1 个（缺闭合）
- **⚡📂全本小说** — {{ 6 个 / }} 4 个（缺闭合）
- **⚡📂猫眼看书** — {{ 18 个 / }} 17 个（缺闭合）

### `SEARCH_NO_KEY` 搜索 URL 无关键词占位（51）

- **🍅 番茄小说聚合API** — searchUrl 无任何占位符（疑似写死）
- **七猫四合一本地版（同人）** — searchUrl 无任何占位符（疑似写死）
- **枫叶音乐盒** — searchUrl 无任何占位符（疑似写死）
- **🍅 番茄小说聚合API** — searchUrl 无任何占位符（疑似写死）
- **夜伴书屋** — searchUrl 无任何占位符（疑似写死）
- **花花短剧APP[本地解密_自动解锁剧集]** — searchUrl 无任何占位符（疑似写死）
- **🌙 七猫小说 · API** — searchUrl 无任何占位符（疑似写死）
- **新龙小说网** — searchUrl 无任何占位符（疑似写死）
- **🏤ARCHIVE💓✈️** — searchUrl 无任何占位符（疑似写死）
- **🎨哔哩哔哩漫画💓** — searchUrl 无任何占位符（疑似写死）
- **🎨再漫画💓** — searchUrl 无任何占位符（疑似写死）
- **🎨拷贝漫画💞** — searchUrl 无任何占位符（疑似写死）
- **🎨热辣漫画💞** — searchUrl 无任何占位符（疑似写死）
- **🎨漫画柜💞✈️** — searchUrl 无任何占位符（疑似写死）
- **🎨Komiic漫画💓** — searchUrl 无任何占位符（疑似写死）
- **🎨MYCOMIC💓** — searchUrl 无任何占位符（疑似写死）
- **🎨ZERO搬运网💓** — searchUrl 无任何占位符（疑似写死）
- **🎨包子漫画💞** — searchUrl 无任何占位符（疑似写死）
- **🎨漫画台💓** — searchUrl 无任何占位符（疑似写死）
- **🎨最次元💞** — searchUrl 无任何占位符（疑似写死）
- **🎨G站漫画💞** — searchUrl 无任何占位符（疑似写死）
- **🎨漫画屋💞** — searchUrl 无任何占位符（疑似写死）
- **🎨如漫画💓** — searchUrl 无任何占位符（疑似写死）
- **🎨读漫屋💓** — searchUrl 无任何占位符（疑似写死）
- **🎨漫画客💓** — searchUrl 无任何占位符（疑似写死）
- **🎨如漫画-伪💓** — searchUrl 无任何占位符（疑似写死）
- **🎨读漫屋-伪💓** — searchUrl 无任何占位符（疑似写死）
- **🎨皮皮漫画💞** — searchUrl 无任何占位符（疑似写死）
- **速读谷** — searchUrl 无任何占位符（疑似写死）
- **智能书库(zzbook MO版)** — searchUrl 无任何占位符（疑似写死）
- **🌙 七猫聚合 · 小说·听书·短剧·漫剧 MD3版用，其余版本请自行摸索** — searchUrl 无任何占位符（疑似写死）
- **🗨️ 轻之国度** — searchUrl 无任何占位符（疑似写死）
- **番茄小说** — searchUrl 无任何占位符（疑似写死）
- **📖墨阅·极速** — searchUrl 无任何占位符（疑似写死）
- **爱淘小说（优++）** — searchUrl 无任何占位符（疑似写死）
- **📂宜搜小说（优）** — searchUrl 无任何占位符（疑似写死）
- **⚡📂繁星小说** — searchUrl 无任何占位符（疑似写死）
- **🏷微信读书二合一本地源** — searchUrl 无任何占位符（疑似写死）
- **📂灰机小说** — searchUrl 无任何占位符（疑似写死）
- **⚡📂福书网** — searchUrl 无任何占位符（疑似写死）
- **🏷可阅文学** — searchUrl 无任何占位符（疑似写死）
- **🎨再漫画** — searchUrl 无任何占位符（疑似写死）
- **📂过期杂志** — searchUrl 无任何占位符（疑似写死）
- **⚡📂顶点小说** — searchUrl 无任何占位符（疑似写死）
- **📂笔趣阁11（发现）** — searchUrl 无任何占位符（疑似写死）
- **🏷阅文集团** — searchUrl 无任何占位符（疑似写死）
- **📂全免小说** — searchUrl 无任何占位符（疑似写死）
- **📂天堂深圳** — searchUrl 无任何占位符（疑似写死）
- **📂盗墓笔记** — searchUrl 无任何占位符（疑似写死）
- **📂云霄小说** — searchUrl 无任何占位符（疑似写死）
- **🏷七猫四合一本地版** — searchUrl 无任何占位符（疑似写死）

### `NO_CONTENT_RULE` 正文规则为空（章节链接即正文）（10）

- **秋猫小说(待修改)** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **24凹凸** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **XH发布页** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **阅读 · 全版本汇总** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **源仓库(官方纯净)** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **每日大赛-视频** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **Meimodu(墙)🔞** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **腾漫** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **📥苦瓜书盘** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
- **_index.json** — 文本源无 ruleContent.content（按「章节链接即正文」处理）
