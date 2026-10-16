# #472 全量基线汇总（2026-10-16 00:51）

- 源总数：700 · 两条链路全通：**235** · 整源超时：**0**

> **口径（跑之前先看这段，否则数字会读反）**
> ① CMS 源终段动作是 **`play` 不是 `content`** —— maccms 引擎没有 `content` 方法，
>   首轮一律发 `content` ⇒ 52 个 CMS 100% 撞 `UNSUPPORTED_ACTION`（**量具错，不是源坏**），
>   修完口径后整批重跑，CMS 由 0 通 → 23 通。
> ② 订阅源正文是 **`UnifiedContent.html`**（契约里与 `paragraphs` **互斥**）—— 只数段落会把
>   真有正文的 RSS 判成「正文空」，修完口径重跑，RSS 由 5 通 → 10 通。
> ③ **用户关掉的发现开关 / 源没有 `exploreUrl`** ⇒ 该链路记 n/a，不算故障（见第三节）。
> ④ 并发 20 是不是把源压超时了？抽样 30 个超时源用**并发 6 复检**：**仍超时 20 · 通过 2**
>   ⇒ 超时主要是**站点真慢/被墙**，不是我们压出来的，清单可以照删（见 `.tmp-472/recheck.md`）。

## 〇、按源类型（用户口径：书源 / RSS / CMS 三类分别什么情况）

| 源类型 | 源数 | 两链全通 | 通率 | 含站点侧失败 | 含规则侧失败 | 能力缺失(n/a) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 书源 legado | 600 | 202 | 33.7% | 197 | 233 | 168 |
| RSS 订阅 | 48 | 10 | 20.8% | 34 | 8 | 0 |
| CMS 影视 | 52 | 23 | 44.2% | 24 | 8 | 0 |

> 「含站点侧/规则侧失败」同源可同时计入两列（不互斥）。
> 「两链全通」= 两条链路四段全绿；**某条链路因「用户关了开关 / 源没有该规则」记 n/a 时，
> 不参与失败判定**（它不是源坏了 —— 详见第三节）。

## 一、站点侧（引擎无能为力，交用户实测清理）

### 超时 —— 317 条
- 影视聚合(资源站)｜<<js></js>｜链路A｜段=search｜请求超时（>12000ms）
- X 影视聚合(X 资源站)｜<js>｜链路A｜段=search｜超时
- 凹凸吧｜https://www.tuao.cc｜链路B｜段=explore｜超时
- AI24｜https://www.ai24.cc｜链路A｜段=search｜请求超时（>12000ms）
- AI24｜https://www.ai24.cc｜链路B｜段=explore｜请求超时（>12000ms）
- 七猫高清｜https://www.92cabw.com/index.html｜链路B｜段=explore｜超时
- 24FA｜<js></js>｜链路A｜段=search｜请求超时（>12000ms）
- 24FA｜<js></js>｜链路B｜段=explore｜请求超时（>12000ms）
- 爱范儿｜https://sso.ifanr.com/｜链路B｜段=content｜超时
- 麻豆传媒｜https://madoue.life｜链路B｜段=explore｜请求超时（>12000ms）
- 24凹凸｜https://www.24ao.cc｜链路B｜段=content｜超时
- 8.2｜https://jea3z3.iogofuhhm.cc/｜链路B｜段=explore｜请求超时（>12000ms）
- 每日大赛-视频｜https://campus.hrdsmyw.com/｜链路B｜段=content｜超时
- 91吃瓜-视频｜https://air.bstbkkwk.cc/｜链路B｜段=explore｜请求超时（>12000ms）
- 📖
Lofter｜Lofter｜链路A｜段=search｜请求超时（>12000ms）
- 📖
Lofter｜Lofter｜链路B｜段=explore｜请求超时（>12000ms）
- Meimodu(墙)🔞｜https://i.sexyai.ai/IKMum｜链路B｜段=content｜超时
- 葫芦视频｜https://77gmk8o.com｜链路B｜段=explore｜超时
- 逆次元_动漫｜https://www.acgbay.com/｜链路B｜段=explore｜请求超时（>12000ms）
- 🍅 番茄小说聚合API｜｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 中文成人文学网-短篇(简体)｜｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 中文成人文学网-短篇(简体)｜｜链路B｜段=explore｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 红牛资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 红牛资源｜｜链路B｜段=explore｜超时
- 光速资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 豪华资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 豪华资源｜｜链路B｜段=explore｜请求超时（>12000ms）
- 凡人小说网🌟｜｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 凡人小说网🌟｜｜链路B｜段=explore｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 速播资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 速播资源｜｜链路B｜段=explore｜请求超时（>12000ms）
- 虎牙资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 金鹰资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 新浪资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 新浪资源｜｜链路B｜段=explore｜超时
- OK资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 最大资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 爱奇艺资源｜｜链路B｜段=explore｜请求超时（>12000ms）
- 牛牛资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 猫眼资源｜｜链路A｜段=detail｜请求超时（>12000ms）
- 猫眼资源｜｜链路B｜段=detail｜请求超时（>12000ms）
- 鸭鸭资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 豆瓣资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 如意资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 索尼资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 索尼资源｜｜链路B｜段=explore｜请求超时（>12000ms）
- 极速资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 极速资源｜｜链路B｜段=explore｜请求超时（>12000ms）
- 无尽资源｜｜链路B｜段=detail｜请求超时（>12000ms）
- 鸟鸟韩漫_ST｜｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 黄色仓库｜｜链路A｜段=search｜请求超时（>12000ms）
- JKUN资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 155资源2｜｜链路A｜段=search｜请求超时（>12000ms）
- 乐播资源｜｜链路A｜段=search｜请求超时（>12000ms）
- 乐播资源｜｜链路B｜段=explore｜超时
- 玉兔资源｜｜链路A｜段=detail｜请求超时（>12000ms）
- 禁忌书屋·书贴聚合｜｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 源仓库(官方纯净)｜http://yckceo.vip｜链路B｜段=content｜超时
- 阅读 · 全版本汇总｜https://legado.erchuang.online/｜链路B｜段=content｜超时
- 要撸小说｜｜链路A｜段=search｜超时
- XH发布页｜https://qyyuapi.com｜链路B｜段=content｜超时
- 台湾小说网(twkan.cc)｜｜链路B｜段=detail｜超时
- 苹果MCS·影视小说聚合｜https://subocj.com/api.php/provide/vod/｜链路A｜段=search｜超时
- 📂霹雳书屋｜｜链路B｜段=explore｜超时
- 松鹤庭沐·言璃版｜｜链路B｜段=detail｜超时
- 剧迷｜剧迷@js:`{{Get('url')}}`｜链路B｜段=explore｜超时
- 速读谷²｜｜链路B｜段=content｜超时
- Movieffm｜Movieffm@js:`{{Get('url')}}/cats/popular-movies/`｜链路A｜段=search｜超时
- Movieffm｜Movieffm@js:`{{Get('url')}}/cats/popular-movies/`｜链路B｜段=explore｜超时
- 厂长资源｜https://www.cz4k.com/｜链路B｜段=explore｜超时
- AGE动漫｜https://m.agedm.io/#/｜链路A｜段=search｜超时
- AGE动漫｜https://m.agedm.io/#/｜链路B｜段=explore｜超时
- 西瓜卡通｜西瓜卡通@js:`{{Get('url')}}/search?q=`｜链路B｜段=explore｜超时
- 饭团动漫｜https://acgfta.com/｜链路A｜段=search｜超时
- 饭团动漫｜https://acgfta.com/｜链路B｜段=explore｜超时
- 袋鼠影视｜袋鼠影视@js:`{{Get('url')}}/search.php?searchtype=5&tid=0`｜链路A｜段=search｜超时
- 袋鼠影视｜袋鼠影视@js:`{{Get('url')}}/search.php?searchtype=5&tid=0`｜链路B｜段=explore｜超时
- 📷🎨🔞三四娱乐｜｜链路A｜段=content｜超时
- 爱动漫网｜爱动漫网@js:`{{Get('url')}}`｜链路A｜段=search｜超时
- 爱动漫网｜爱动漫网@js:`{{Get('url')}}`｜链路B｜段=explore｜超时
- 🎬七猫短剧｜｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 🎬七猫短剧｜｜链路B｜段=explore｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 🌙 得奇小说｜｜链路A｜段=search｜超时
- 🌙 得奇小说｜｜链路B｜段=explore｜超时
- 伪速读谷²｜｜链路A｜段=search｜超时
- 伪速读谷²｜｜链路B｜段=explore｜超时
- 听友FM｜https://www.tingyou.fm/｜链路A｜段=search｜超时
- 速读谷｜https://www.shudugu.org/｜链路A｜段=search｜超时
- 速读谷｜https://suduguu.com/｜链路A｜段=search｜超时
- 🎨拷贝漫画💞｜https://www.copymanga.site｜链路A｜段=search｜超时
- 次元小镇｜https://dimtown.com/｜链路A｜段=search｜超时
- 📘哔哩轻小说｜https://www.bilinovel.net｜链路A｜段=search｜超时
- 📘哔哩轻小说｜https://www.bilinovel.net｜链路B｜段=explore｜超时
- 74小说网｜https://www.74xswz.com｜链路A｜段=search｜超时
- 🏤ARCHIVE💓✈️｜https://archive.org｜链路A｜段=search｜超时
- 🏤ARCHIVE💓✈️｜https://archive.org｜链路B｜段=explore｜超时
- 🎨🔞鸟鸟韩漫｜https://nnhm91.com｜链路A｜段=search｜超时
- 🎨🔞鸟鸟韩漫｜https://nnhm91.com｜链路B｜段=explore｜超时
- 🎨漫画柜💞✈️｜https://www.manhuagui.com｜链路A｜段=search｜超时
- 📂网阅小说｜https://book15.net/｜链路A｜段=search｜超时
- ⚡📂听小说APP｜https://ts3.txs12.com｜链路A｜段=detail｜超时
- 🎨Komiic漫画💓｜https://komiic.com｜链路A｜段=search｜超时
- 🔞耽美小说｜https://www.dmx5.cc/｜链路A｜段=search｜超时
- ⚡📂米读小说｜https://api.midureader.com｜链路A｜段=detail｜超时
- ⚡📂米读小说｜https://api.midureader.com｜链路B｜段=detail｜超时
- ⚡📂福书网｜https://m.fushuw.org｜链路A｜段=search｜超时
- ⚡📂福书网｜https://m.fushuw.org｜链路B｜段=detail｜超时
- 🎬🔞VirtalTaboo直播｜https://zh.virtualtaboo.live##吉吉国王｜链路A｜段=search｜超时
- 🎬🔞VirtalTaboo直播｜https://zh.virtualtaboo.live##吉吉国王｜链路B｜段=explore｜超时
- 📂白鹿书院｜https://s.bailushuyuan.org｜链路A｜段=search｜超时
- 📂白鹿书院｜https://s.bailushuyuan.org｜链路B｜段=explore｜超时
- 🔑免费小说｜https://cn.zhys.tw｜链路A｜段=search｜超时
- 🔑免费小说｜https://cn.zhys.tw｜链路B｜段=explore｜超时
- ⚡📂新小书亭｜http://app.1001p.com｜链路A｜段=search｜超时
- 🎨最次元💞｜https://www.zcymh.com｜链路A｜段=search｜超时
- 🎨最次元💞｜https://www.zcymh.com｜链路B｜段=explore｜超时
- 🎨G站漫画💞｜https://godamanga.com｜链路A｜段=search｜超时
- 🎨G站漫画💞｜https://godamanga.com｜链路B｜段=explore｜超时
- 🎨漫画屋💞｜https://www.mhua5.com｜链路A｜段=search｜超时
- 🎨漫画屋💞｜https://www.mhua5.com｜链路B｜段=explore｜超时
- ⚡📂免费小说｜https://www.quanwenyuedu.io#77｜链路A｜段=search｜超时
- ⚡📂免费小说｜https://www.quanwenyuedu.io#77｜链路B｜段=explore｜超时
- 📖Lofter｜📖Lofter｜链路A｜段=search｜超时
- 📖Lofter｜📖Lofter｜链路B｜段=explore｜超时
- 🎨禁漫天堂｜https://jmcomicqa.cc｜链路A｜段=search｜超时
- 🎨禁漫天堂｜https://jmcomicqa.cc｜链路B｜段=explore｜超时
- 🎬🔞麻豆传媒AI｜https://mdcmai4.xyz｜链路A｜段=search｜超时
- 🎬🔞麻豆传媒AI｜https://mdcmai4.xyz｜链路B｜段=explore｜超时
- 18AV｜https://mjv006.com｜链路A｜段=search｜超时
- 18AV｜https://mjv006.com｜链路B｜段=explore｜超时
- 🎨漫蛙｜https://manwapm.cc/｜链路A｜段=search｜超时
- LOFTER｜https://www.lofter.com｜链路A｜段=search｜超时
- LOFTER｜https://www.lofter.com｜链路B｜段=explore｜超时
- 🎬🔞黄豆短剧｜https://hddj.tv｜链路A｜段=search｜超时
- 🎬🔞黄豆短剧｜https://hddj.tv｜链路B｜段=explore｜超时
- ⚡📂淘小说书城｜http://betam.taoyuewenhua.com｜链路A｜段=detail｜超时
- ⚡📂淘小说书城｜http://betam.taoyuewenhua.com｜链路B｜段=detail｜超时
- 🎨G站漫画｜https://m.g-mh.org/｜链路A｜段=detail｜超时
- 🎨G站漫画｜https://m.g-mh.org/｜链路B｜段=detail｜超时
- 摄影图库｜http://www.sytuk.com｜链路A｜段=search｜超时
- 摄影图库｜http://www.sytuk.com｜链路B｜段=explore｜超时
- 📂小说屋｜https://www.xiaoshuo5.com｜链路A｜段=content｜超时
- 📂小说屋｜https://www.xiaoshuo5.com｜链路B｜段=content｜超时
- ⚡📂双语小说（英）｜https://www.shubang.net｜链路A｜段=content｜超时
- ⚡📂9559小说｜https://www.95590.org｜链路A｜段=detail｜超时
- ⚡📂9559小说｜https://www.95590.org｜链路B｜段=detail｜超时
- ⚡📂笔趣阁｜http://www.miaobige.cc｜链路A｜段=content｜超时
- ⚡📂笔趣阁｜http://www.miaobige.cc｜链路B｜段=content｜超时
- 📂灵猫小说｜http://quickapi.biduwenxue.com/｜链路A｜段=detail｜超时
- 📂灵猫小说｜http://quickapi.biduwenxue.com/｜链路B｜段=detail｜超时
- 🔊书音M｜https://m.shuyinfm.com｜链路A｜段=detail｜超时
- 🔊书音M｜https://m.shuyinfm.com｜链路B｜段=detail｜超时
- 🎨图库漫画｜https://www.tuku.cc｜链路A｜段=content｜超时
- 📂第一小说｜http://www.dyxs.net｜链路A｜段=content｜超时
- 📂第一小说｜http://www.dyxs.net｜链路B｜段=content｜超时
- 🎨🔞禁漫天堂｜https://jmcomicui.net｜链路A｜段=content｜超时
- 🎨🔞禁漫天堂｜https://jmcomicui.net｜链路B｜段=explore｜超时
- 奇漫屋（qimanwu）｜https://m.qimanwu.app｜链路B｜段=explore｜超时
- ⚡📂思路客｜http://www.silukezw.com｜链路A｜段=content｜超时
- ⚡📂思路客｜http://www.silukezw.com｜链路B｜段=content｜超时
- 🎨包子漫画｜https://cn.dzmanga.com｜链路A｜段=search｜超时
- 🎨包子漫画｜https://cn.dzmanga.com｜链路B｜段=explore｜超时
- ⚡📂神藏小说｜http://www.swangwx.la｜链路B｜段=explore｜超时
- ⚡📂茄子免费小说｜https://api-bc.wenxueapp.com｜链路A｜段=detail｜超时
- 📂全免小说｜http://qmbook.taoyuewenhua.net/#@遇知｜链路A｜段=search｜超时
- 🏷起点(部分可看)｜https://m.qidian.com##限免部分书｜链路A｜段=detail｜超时
- 📂阿巴小说｜https://xiaoshuo.uc.cn｜链路A｜段=search｜超时
- 📂我是盐神｜https://onehu.xyz｜链路B｜段=explore｜超时
- ⚡📂磨铁中文｜https://app2.motie.com｜链路A｜段=search｜超时
- ⚡📂磨铁中文｜https://app2.motie.com｜链路B｜段=explore｜超时
- 🔞书耽｜https://app.shubl.com｜链路A｜段=search｜超时
- 🔞书耽｜https://app.shubl.com｜链路B｜段=explore｜超时
- 📂笔趣阁小说网｜https://www.biqu5200.com/｜链路A｜段=detail｜超时
- 🔊潇社音乐｜http://fuciyuanbang.ciyuans.com/｜链路A｜段=search｜超时
- 🔊潇社音乐｜http://fuciyuanbang.ciyuans.com/｜链路B｜段=explore｜超时
- 📂夜伴书屋｜https://www.yybsw.com#🎃｜链路A｜段=search｜超时
- 📂茶马小说｜https://www.chamabooks.net｜链路B｜段=explore｜超时
- 📂齐鲁文学｜https://www.qiluwx.com｜链路A｜段=search｜超时
- ⚡🏷追书神器｜https://zhuishushenqi.com｜链路A｜段=search｜超时
- ⚡🏷追书神器｜https://zhuishushenqi.com｜链路B｜段=content｜超时
- 有度中文 - 修改｜https://www.yoduzw.com#修改｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 📚豆瓣阅读｜https://read.douban.com｜链路A｜段=search｜超时
- ⚡📂有度中文｜https://www.yoduzw.com｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- ⚡📂有度中文｜https://www.yoduzw.com｜链路B｜段=explore｜超时
- 📂搬山人小说网｜https://www.banshanren.com/｜链路B｜段=explore｜超时
- 📂车群小说｜http://www.qunxs.com/｜链路A｜段=search｜超时
- 📂车群小说｜http://www.qunxs.com/｜链路B｜段=content｜超时
- 📂小说阅读｜https://www.readnovel.com｜链路A｜段=detail｜超时
- 📂小说阅读｜https://www.readnovel.com｜链路B｜段=content｜超时
- 📂菜小说网｜https://www.tatays.com/allbook｜链路A｜段=search｜超时
- 📂菜小说网｜https://www.tatays.com/allbook｜链路B｜段=content｜超时
- 🔞新御书屋｜https://www.xyushuwu5.com｜链路A｜段=content｜超时
- 🔞新御书屋｜https://www.xyushuwu5.com｜链路B｜段=content｜超时
- 📂艾克小说网｜http://www.ik258.net｜链路A｜段=content｜超时
- 📂艾克小说网｜http://www.ik258.net｜链路B｜段=content｜超时
- ⚡📂红薯小说｜https://g.hongshu.com/｜链路A｜段=detail｜超时
- ⚡📂红薯小说｜https://g.hongshu.com/｜链路B｜段=detail｜超时
- 🏷QQ浏览器｜https://novel.html5.qq.com｜链路A｜段=detail｜超时
- 🏷QQ浏览器｜https://novel.html5.qq.com｜链路B｜段=detail｜超时
- ⚡📂错层小说｜https://m.cuoceng.com/｜链路A｜段=content｜超时
- ⚡📂错层小说｜https://m.cuoceng.com/｜链路B｜段=detail｜超时
- 📂灰色小说网｜http://www.huigre.com｜链路A｜段=content｜超时
- 📂灰色小说网｜http://www.huigre.com｜链路B｜段=content｜超时
- ⚡📂星空小说｜https://api-bc.zonghengxiaoshuo.com｜链路A｜段=detail｜超时
- 📂鲤鱼乡｜https://www.liyuxiangku.org/｜链路A｜段=content｜超时
- 📂鲤鱼乡｜https://www.liyuxiangku.org/｜链路B｜段=explore｜超时
- ⚡📂红牛资源｜https://hongniuziyuan.com｜链路A｜段=content｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- ⚡📂红牛资源｜https://hongniuziyuan.com｜链路B｜段=content｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 爱下电子（优）｜https://ixdzs8.com｜链路A｜段=search｜超时
- 🎨必应漫画｜https://www.biyingmh.com｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 🎨必应漫画｜https://www.biyingmh.com｜链路B｜段=explore｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 📂宜搜小说（优）｜https://api.ieasou.com｜链路A｜段=detail｜超时
- ⚡📂灯读文学｜https://s30007.zhongyue001.com｜链路A｜段=detail｜超时
- ⚡📂灯读文学｜https://s30007.zhongyue001.com｜链路B｜段=detail｜超时
- ⚡📂思路客｜http://www.shuqusk.net｜链路A｜段=content｜超时
- 📷🔞图宅网-夜明空｜https://www.tuzac.com/｜链路B｜段=explore｜超时
- ⚡📂米读小说｜http://m.miduxs.com｜链路A｜段=detail｜超时
- ⚡📂笔趣阁｜http://www.8biquge.com｜链路A｜段=content｜超时
- ⚡📂笔趣阁｜http://www.8biquge.com｜链路B｜段=content｜超时
- 📂新笔趣阁｜https://www.biquges123.com｜链路A｜段=content｜超时
- 📂传奇中文｜http://www.cqzww.com#🎃｜链路A｜段=detail｜超时
- 📂传奇中文｜http://www.cqzww.com#🎃｜链路B｜段=detail｜超时
- 📂版主13｜http://m.dybz123.com｜链路B｜段=content｜超时
- ⚡📂多看阅读｜https://www.duokan.com｜链路A｜段=detail｜超时
- ⚡📂心动小说｜https://www.woo16.vip/｜链路A｜段=search｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- ⚡📂心动小说｜https://www.woo16.vip/｜链路B｜段=explore｜NETWORK@request ("Error: 连接超时（本机未在 10s 内建立连接（常见成因：本机连接数被占满、DNS 被污染、或该站需走代理而 Node 的 fetch 不读系统代理））)
- 🎨武芊漫画（优+）｜https://comic.mkzcdn.com｜链路A｜段=detail｜超时
- 🎨武芊漫画（优+）｜https://comic.mkzcdn.com｜链路B｜段=detail｜超时
- 🔞爱丽丝书屋｜https://m.ailisw.com｜链路A｜段=content｜超时
- 🔞爱丽丝书屋｜https://m.ailisw.com｜链路B｜段=content｜超时
- 📂人人小说｜https://apk.renrenapi.com｜链路A｜段=detail｜超时
- ⚡📂顶点小说｜http://api.basusan.com#｜链路B｜段=detail｜超时
- 📂笔趣阁_书友｜https://m.suimeng.la｜链路A｜段=content｜超时
- ⚡📂爱书小说网｜http://www.aishu8.org｜链路A｜段=search｜超时
- ⚡📂爱书小说网｜http://www.aishu8.org｜链路B｜段=detail｜超时
- ⚡📂若初文学｜http://search.ruochu.com｜链路B｜段=explore｜超时
- 🎨咚漫｜https://m.dongmanmanhua.cn｜链路B｜段=explore｜超时
- 📂小说之家｜http://www.itxtbook.net｜链路A｜段=content｜超时
- 📂小说之家｜http://www.itxtbook.net｜链路B｜段=content｜超时
- 📂神马小说｜http://www.samsbook.com｜链路A｜段=content｜超时
- 📂神马小说｜http://www.samsbook.com｜链路B｜段=content｜超时
- ⚡📂小说ABC｜http://www.xsabc.com｜链路A｜段=detail｜超时
- ⚡📂小说ABC｜http://www.xsabc.com｜链路B｜段=content｜超时
- 📂顶点小说网｜http://www.dingdianxiaoshuo.com｜链路A｜段=content｜超时
- 📂顶点小说网｜http://www.dingdianxiaoshuo.com｜链路B｜段=content｜超时
- 📂圣武书屋｜https://www.sswsk.com/｜链路A｜段=content｜超时
- 📂圣武书屋｜https://www.sswsk.com/｜链路B｜段=content｜超时
- ⚡📂全本小说网｜https://www.quanben.io｜链路A｜段=search｜超时
- 📂露露书屋｜https://m.lulushuwu.com｜链路A｜段=content｜超时
- 🏷创世中文网[自写]｜https://chuangshi.qq.com｜链路A｜段=content｜超时
- 🏷创世中文网[自写]｜https://chuangshi.qq.com｜链路B｜段=content｜超时
- 📂精武小说｜https://www.jwxs.org｜链路B｜段=content｜超时
- 🔞爱尚小说网｜https://wap.s288.org｜链路A｜段=content｜超时
- 📂品书楼小说网｜http://www.pinshulou.com｜链路A｜段=content｜超时
- 📂品书楼小说网｜http://www.pinshulou.com｜链路B｜段=content｜超时
- 📂甜梦文库｜https://www.tmwk.cc｜链路A｜段=search｜超时
- 📂甜梦文库｜https://www.tmwk.cc｜链路B｜段=detail｜超时
- ⚡📂猫眼看书｜http://api.myweipin.com｜链路B｜段=detail｜超时
- 🎨51漫画｜https://51acgs.com｜链路B｜段=content｜超时
- 🎨国漫吧｜http://www.guoman8.cc｜链路A｜段=search｜超时
- 🎨国漫吧｜http://www.guoman8.cc｜链路B｜段=explore｜超时
- ⚡📂清风小说网｜https://www.qf917.com｜链路A｜段=content｜超时
- 📂一流书院｜http://www.1616ys.com｜链路A｜段=detail｜超时
- 📂一流书院｜http://www.1616ys.com｜链路B｜段=content｜超时
- ⚡📂酷我小说[api]｜https://appi.kuwo.cn｜链路A｜段=detail｜超时
- ⚡📂酷我小说[api]｜https://appi.kuwo.cn｜链路B｜段=detail｜超时
- 📂神魔｜https://book.eayue.com｜链路B｜段=detail｜超时
- 📂眼小说网｜http://www.eyxsw.com｜链路A｜段=detail｜超时
- 📂眼小说网｜http://www.eyxsw.com｜链路B｜段=content｜超时
- 📂久久书院｜http://www.99sy.net｜链路A｜段=detail｜超时
- 📂久久书院｜http://www.99sy.net｜链路B｜段=detail｜超时
- 📂傲世中文网｜http://www.23zw.org｜链路A｜段=detail｜超时
- 📂傲世中文网｜http://www.23zw.org｜链路B｜段=detail｜超时
- 📂新落秋｜https://www.hzcjn.com｜链路A｜段=search｜超时
- 📂️乐文小说｜http://www.lwshuku.org｜链路A｜段=content｜超时
- 📂无影小说网｜https://www.seying.cc/｜链路A｜段=detail｜超时
- 📂星星小说｜http://www.xxtxt.com｜链路A｜段=search｜超时
- 📂星星小说｜http://www.xxtxt.com｜链路B｜段=content｜超时
- 📷🔞美图网｜https://meitulu.me/｜链路B｜段=content｜超时
- 📂墨坛文学(感谢)｜https://www.fnshu.cc｜链路A｜段=content｜超时
- 📂对小说-夜明空｜http://www.duixs.com/｜链路A｜段=detail｜超时
- 📂对小说-夜明空｜http://www.duixs.com/｜链路B｜段=detail｜超时
- ⚡📂第九中文｜http://www.d9cn.cc｜链路A｜段=content｜超时
- ⚡📂第九中文｜http://www.d9cn.cc｜链路B｜段=content｜超时
- 📂阿里文学｜https://www.aliwx.com.cn｜链路A｜段=content｜超时
- 📂阿里文学｜https://www.aliwx.com.cn｜链路B｜段=content｜超时
- 📂米读｜http://m.miduwx.com｜链路A｜段=detail｜超时
- ⚡📂笔趣阁｜https://m.biquge365.net#｜链路A｜段=search｜超时
- ⚡📂笔趣阁｜https://m.biquge365.net#｜链路B｜段=detail｜超时
- 📂书文小说｜https://www.shuww.com｜链路A｜段=detail｜超时
- ⚡📂顶点小说｜https://m.terry-haass.com｜链路B｜段=detail｜超时
- ⚡📂云轩阁小说网｜http://www.yunxuange.cc/｜链路A｜段=detail｜超时
- ⚡📂云轩阁小说网｜http://www.yunxuange.cc/｜链路B｜段=content｜超时
- ⚡📂大帝小书库｜http://www.aikushuge.com｜链路A｜段=content｜超时
- 📂去读读小说网｜http://www.hongyue8.co/｜链路A｜段=detail｜超时
- 📂去读读小说网｜http://www.hongyue8.co/｜链路B｜段=detail｜超时
- 📷🔞小姐姐写真｜https://xiaojiejie.me/｜链路B｜段=content｜超时
- 📂中文看｜http://wap.zwkan.cc#🎃｜链路A｜段=detail｜超时
- 📂5书库｜http://www.shuku520.net｜链路A｜段=detail｜超时
- 📂VIP中文｜http://m.xvipxs.net｜链路B｜段=detail｜超时
- 🔞烈火中文｜https://m.liehuozw.com｜链路A｜段=search｜超时
- 🔞烈火中文｜https://m.liehuozw.com｜链路B｜段=detail｜超时
- 📂滋滋读书｜http://www.zzdushu.com#🎃｜链路A｜段=detail｜超时
- 📂滋滋读书｜http://www.zzdushu.com#🎃｜链路B｜段=detail｜超时
- 🔊猫耳听书｜https://www.missevan.com｜链路A｜段=search｜超时
- 🎭全本同人小说｜https://qbtr.me｜链路A｜段=search｜超时
- 🎭全本同人小说｜https://qbtr.me｜链路B｜段=explore｜超时
- 📂连尚读书｜http://www.lsds.cn#♤yc｜链路A｜段=detail｜超时
- 📂连尚读书｜http://www.lsds.cn#♤yc｜链路B｜段=detail｜超时
- ⚡📂米读看书｜https://api.midukanshu.com｜链路A｜段=detail｜超时
- 📂天书小说网｜http://www.tshu8.com｜链路A｜段=detail｜超时
- 📂天书小说网｜http://www.tshu8.com｜链路B｜段=detail｜超时
- 🔊听蛙音乐｜https://so.itingwa.com/｜链路A｜段=search｜超时
- 🔊听蛙音乐｜https://so.itingwa.com/｜链路B｜段=explore｜超时
- 📘SF轻小说｜https://book.sfacg.com｜链路A｜段=detail｜超时
- 📂阳光中文网｜http://www.ygzww.com#🎃｜链路A｜段=content｜超时
- 📂阳光中文网｜http://www.ygzww.com#🎃｜链路B｜段=content｜超时

### 连接拒绝/重置 —— 36 条
- 📷🔞爱妹子｜｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 📷🔞爱妹子｜｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- UAA小说·言璃版｜｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- UAA小说·言璃版｜｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 風月文學網 h528｜｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 風月文學網 h528｜｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 如意资源｜｜链路B｜段=explore｜连接被重置
- 鲨鱼资源｜｜链路A｜段=search｜连接被重置
- 鲨鱼资源｜｜链路B｜段=explore｜连接被重置
- 影用仓库~软件下载｜http://appck.top/｜链路A｜段=search｜连接被重置
- 影用仓库~软件下载｜http://appck.top/｜链路B｜段=explore｜连接被重置
- 🍎 终极全栖接口聚合 ｜｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 纸间｜｜链路B｜段=explore｜ECONNRESET
- 听友FM｜https://www.tingyou.fm/｜链路B｜段=explore｜ECONNRESET
- 次元小镇｜https://dimtown.com/｜链路B｜段=explore｜ECONNRESET
- 🎨如漫画-伪💓｜https://www.rumanhua.org｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂若雨中文｜http://www.3yt.la#｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂若雨中文｜http://www.3yt.la#｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂神藏小说｜http://www.swangwx.la｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂爱奇电子书｜http://m.bingfengzw.net｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂香书小说｜http://www.xbiqugu.la｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂香书小说｜http://www.xbiqugu.la｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🔞艾利浩斯学院｜https://alhs.xyz/｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🔞艾利浩斯学院｜https://alhs.xyz/｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂手机版平板电子书网｜http://wap.qiqixs.info｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂手机版平板电子书网｜http://wap.qiqixs.info｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 📷🔞图宅网-夜明空｜https://www.tuzac.com/｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂56书库｜http://wap.56pinshu.net｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂饿狼小说｜http://m.elkoparts.net#｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🎨拷贝漫画（优++）｜https://www.mangacopy.com/｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🔞疯情书库｜https://fqbook.cc｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🔞疯情书库｜https://fqbook.cc｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🎨🔞喜漫漫画｜https://www.favcomic.com/｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 🎨🔞喜漫漫画｜https://www.favcomic.com/｜链路B｜段=explore｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- ⚡📂超凡小说｜https://wap.pan8.org#🎃｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)
- 拷贝轻小说[Yolo]｜https://www.mangacopy.com｜链路A｜段=search｜NETWORK@request ("Error: 连接被重置\n    at Object.request (F:\\yuedu_PC\\packages\\core\\src\\net\\in)

### DNS/域名失效 —— 18 条
- 千白羽轻小说交流站｜｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 篱笆好文学｜https://www.m.libahao2.com｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 📂书斋阁｜https://www.shuzhaige.com｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 📂书斋阁｜https://www.shuzhaige.com｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 可乐小说｜https://www.rrssk.com/｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- ⚡📂全本小说｜https://www.quanben5.com｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- ⚡📂全本小说｜https://www.quanben5.com｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 📂八一中文｜http://www.81shuku.info｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 📂搬山人小说网｜https://www.banshanren.com/｜链路A｜段=content｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 📂天堂深圳｜http://tiantangxiangzuoshenzhenwangyou.qwyd.net｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 📂来读读小说｜http://m.xlaidudu.la｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 📂来读读小说｜http://m.xlaidudu.la｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- ⚡📂三五中文｜http://www.xkushu.org｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 📂小说路上｜https://m.xs63e.com｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 📷🔞AsianPornImage｜https://zh.porn-images-xxx.com｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）（域名解析不出地址（域名失效，或本机 DNS 被污染/被拦截））\n    at Object.request)
- 🔊恋听网吧｜https://ting55.com/｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 🔊恋听网吧｜https://ting55.com/｜链路B｜段=explore｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 📂乡土小说｜https://www.xiangtxsw.com｜链路A｜段=search｜NETWORK@request ("Error: DNS 解析失败（域名可能已失效）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)

### TLS 证书 —— 14 条
- 奇漫屋（mqzjw）｜｜链路A｜段=search｜NETWORK@request ("Error: TLS 自签名证书（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 夜伴书屋｜｜链路A｜段=search｜NETWORK@request ("Error: TLS 证书域名不匹配（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)
- 夜伴书屋｜｜链路B｜段=explore｜NETWORK@request ("Error: TLS 证书域名不匹配（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)
- 🎨漫画台💓｜https://m.manhuatai.com｜链路A｜段=search｜NETWORK@request ("Error: TLS 证书已过期（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 🎨漫画台💓｜https://m.manhuatai.com｜链路B｜段=explore｜NETWORK@request ("Error: TLS 证书已过期（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 🔞🎨🔊夜读小说（三合一vpn）｜https://x-novel.com｜链路A｜段=detail｜NETWORK@request ("Error: TLS 证书已过期（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 🔞🎨🔊夜读小说（三合一vpn）｜https://x-novel.com｜链路B｜段=detail｜NETWORK@request ("Error: TLS 证书已过期（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core\\)
- 🌈pixiv小说｜https://pixiv小说.luoyacheng.ip-ddns.com｜链路A｜段=search｜NETWORK@request ("Error: TLS 证书域名不匹配（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)
- 🌈pixiv小说｜https://pixiv小说.luoyacheng.ip-ddns.com｜链路B｜段=explore｜NETWORK@request ("Error: TLS 证书域名不匹配（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)
- 🌈pixiv小说（免梯小说漫画）｜https://pixiv小说.luoyacheng.ip-ddns.com##测试版｜链路A｜段=search｜NETWORK@request ("Error: TLS 证书域名不匹配（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)
- 🌈pixiv小说（免梯小说漫画）｜https://pixiv小说.luoyacheng.ip-ddns.com##测试版｜链路B｜段=explore｜NETWORK@request ("Error: TLS 证书域名不匹配（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)
- 🔞PO18文学#3｜https://wap.po18cx.com｜链路A｜段=search｜NETWORK@request ("Error: ERR_SSL_TLSV1_UNRECOGNIZED_NAME：A05C0000:error:0A000458:SSL routines:ssl)
- 🔞PO18文学#3｜https://wap.po18cx.com｜链路B｜段=explore｜NETWORK@request ("Error: ERR_SSL_TLSV1_UNRECOGNIZED_NAME：A05C0000:error:0A000458:SSL routines:ssl)
- ⚡📂清风小说网｜https://www.qf917.com｜链路B｜段=explore｜NETWORK@request ("Error: TLS 证书链无法验证（站点证书问题）\n    at Object.request (F:\\yuedu_PC\\packages\\core)

### 404 —— 2 条
- ⚡📂中文书城｜https://m.cread.com｜链路A｜段=content｜NETWORK@request: 正文页 HTTP 404
- ⚡📂中文书城｜https://m.cread.com｜链路B｜段=content｜NETWORK@request: 正文页 HTTP 404

### 403 拒访 —— 1 条
- 要撸小说｜｜链路B｜段=content｜NETWORK@request: 正文页 HTTP 403

## 二、规则/引擎侧（我们可修的部分）

### 2.1 按错误类别聚合

| 错误类别 | 影响源数 | 说明 |
| --- | ---: | --- |
| 搜索 0 结果 | 96 | 先用真实书名复测 —— 关键词「我的」是上游默认词，0 条不等于源坏 |
| 分类 0 卡片 | 57 | 发现页分类规则失效（分类 URL/选择器变了） |
| 目录 0 章 | 47 | 目录规则失效（章节列表选择器变了/该卡片无目录） |
| RULE_PARSE（规则语法/请求构造） | 34 | 规则语法或请求模板有问题 |
| 正文/播放地址空 | 25 | 正文规则失效（或被反爬页替换） |
| JS 运行期异常（RULE_PARSE） | 17 | 源脚本用了引擎未实现的 API（如 DOM createElement） |
| 其他 | 13 |  |
| URL 非法 | 8 | 源里拼出的 URL 不合法（模板变量没替换/值为空） |
| JS 超时 | 6 | 源脚本跑太久（含远程 ajax） |
| NETWORK（非超时，如连接被重置） | 4 | 网络层异常（重置/被墙），引擎侧看不了 |
| SELECTOR_MISS（选择器没选中） | 2 | 页面结构变了，选择器要改 |

### 2.2 按 链路/失败段（每类最多 6 条样本）

### 链路A/search —— 141 源
-  ˃̶͈ ꇴ ˂̶͈ （无搜索规则=该源不支持搜索，非缺陷）｜failed to fetch the data URL
- 🍊 半夏小说 09.20.26更｜搜索 0 条
- 第一版主·言璃版｜搜索 0 条
- 书旗听书本地源（同人）｜搜索 0 条
- Aff｜搜索 0 条
- 可乐小说（无搜索规则=该源不支持搜索，非缺陷）｜RULE_PARSE@parse ("Error: Illegal return statement｜运行期 3:16 | return { |                ^｜

### 链路B/explore —— 93 源
- 影视聚合(资源站)｜RULE_PARSE@request: <<js></js>
- X 影视聚合(X 资源站)｜URL 非法
-  ˃̶͈ ꇴ ˂̶͈ ｜RULE_PARSE@request: http://{{getUrl()}}.uaa.cn.mt/
- 1.2｜URL 非法
- 姐姐视频｜RULE_PARSE@request: /jiejie/index.php/vod/search.html?wd={{source.getVariable()}}
- 🍊 半夏小说 09.20.26更｜分类 0 卡片

### 链路A/detail —— 39 源
- 🎬 奇优影院｜目录 0 章
- 番茄听书[官方]｜目录 0 章
- 巨量资源｜SELECTOR_MISS@parse: ac=detail&ids=629680667646492700
- 若雨中文｜目录 0 章
- 松鹤庭沐·言璃版｜目录 0 章
- 🔞 Linpx｜目录 0 章

### 链路B/detail —— 33 源
- 番茄听书[官方]｜目录 0 章
- 巨量资源｜SELECTOR_MISS@parse: ac=detail&ids=629670284982485000
- 搬山人｜目录 0 章
- 63书阁｜目录 0 章
- 故事族｜目录 0 章
- 🔍 找书啦·求书互助｜RULE_PARSE@parse ("Error: e.clone is not a function｜运行期 1:207 | (function(){var d=(result&

### 链路A/content —— 26 源
- 🍅木里书屋🍅｜正文空（0 段且无媒体）
- 话本小说｜RULE_PARSE@parse ("Error: doc.createElement is not a function｜运行期 14:17 | var p = doc.crea
- 少年小说网｜正文空（0 段且无媒体）
- 智能书库(zzbook MO版)｜正文空（0 段且无媒体）
- 搬山人｜RULE_PARSE@parse ("Error: 没有取得网页，请刷新本章｜运行期 5:39 | if (documents.size() === 0) throw new Er
- 花花短剧APP[本地解密_自动解锁剧集]｜正文空（0 段且无媒体）

### 链路B/content —— 17 源
- 话本小说｜RULE_PARSE@parse ("Error: doc.createElement is not a function｜运行期 14:17 | var p = doc.crea
- 🔞开心看漫画｜正文空（0 段且无媒体）
- 智能书库(zzbook MO版)｜正文空（0 段且无媒体）
- 花花短剧APP[本地解密_自动解锁剧集]｜正文空（0 段且无媒体）
- 🗨️ 轻之国度｜正文空（0 段且无媒体）
- 📂商店小说｜正文空（0 段且无媒体）

## 三、不计入故障（能力缺失 / 用户关掉的开关）

共 **168** 段次 —— 这些**不是源坏了**，不进站点侧 CSV、也不算规则侧缺陷：

- `链路B/explore` —— 168 段次 · 发现开关被用户关闭（`exploreEnabled=false`）或源本来没有 `exploreUrl`

> 它只影响「这条链路测不了」，不影响另一条链路的判定结果。
