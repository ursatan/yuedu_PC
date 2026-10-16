# #472 并发污染复检（2026-10-16 00:32）

- 抽样：30 个「全量里含超时段」的源（并发 20 测出）
- 复跑：独立实例 3240 · 并发 6 · 顺序打散
- 结果：复跑通过 **2** · 仍超时 **20** · 换成非超时失败 **8**（共 30）

> 判读：若「复跑通过」占比显著（>20%），说明并发 20 的超时有相当部分是**测量负载**造成的，
> 站点侧超时清单须按此比例打折，不能整份当坏源删。

## 明细

- ✅ 复跑通过｜rss｜葫芦视频｜https://77gmk8o.com
- 🔁 换成非超时失败｜rss｜姐姐视频｜https://wap.jiejiesp27.xyz/｜content:正文空（0 段且无媒体）
- ⏱ 仍超时｜legado｜⚡📂全本小说网｜https://www.quanben.io
- ⏱ 仍超时｜legado｜📂傲世中文网｜http://www.23zw.org
- ⏱ 仍超时｜legado｜📂甜梦文库｜https://www.tmwk.cc
- ⏱ 仍超时｜legado｜📂车群小说｜http://www.qunxs.com/
- ⏱ 仍超时｜legado｜📂一流书院｜http://www.1616ys.com
- 🔁 换成非超时失败｜maccms｜免费资源｜｜content:UNSUPPORTED_ACTION@validate: content
- ⏱ 仍超时｜rss｜剧迷｜剧迷@js:`{{Get('url')}}`
- ⏱ 仍超时｜rss｜苹果MCS·影视小说聚合｜https://subocj.com/api.php/provide/vod/
- ⏱ 仍超时｜legado｜⚡📂大帝小书库｜http://www.aikushuge.com
- ⏱ 仍超时｜rss｜每日大赛-视频｜https://campus.hrdsmyw.com/
- ⏱ 仍超时｜legado｜📂VIP中文｜http://m.xvipxs.net
- ⏱ 仍超时｜legado｜📂菜小说网｜https://www.tatays.com/allbook
- ⏱ 仍超时｜legado｜📂星星小说｜http://www.xxtxt.com
- 🔁 换成非超时失败｜legado｜🎨全免漫画（优）｜https://api-cdn.kaimanhua.com/｜detail:目录 0 章
- 🔁 换成非超时失败｜legado｜🏛世界名著网百度site｜http://t.icesmall.cn｜search:RULE_PARSE@parse ("Error: Malformed URL: ｜运行期 1:6 | java.aja ; explore:SOURCE_DISABLED@validate: exploreEnabled
- ⏱ 仍超时｜rss｜8.2｜https://jea3z3.iogofuhhm.cc/
- 🔁 换成非超时失败｜legado｜⚡📂繁星小说｜https://fapi.fanxxs.com｜explore:JS_TIMEOUT@parse: Params =  "bid="+java.getString('$.bid');

- 🔁 换成非超时失败｜rss｜LOFTER｜https://www.lofter.com｜content:正文空（0 段且无媒体）
- ⏱ 仍超时｜legado｜📂米读｜http://m.miduwx.com
- 🔁 换成非超时失败｜legado｜⚡📂角角者｜https://www.kadokado.com.tw/｜content:正文空（0 段且无媒体） ; explore:SOURCE_DISABLED@validate: exploreEnabled
- ⏱ 仍超时｜legado｜🎨国漫吧｜http://www.guoman8.cc
- ⏱ 仍超时｜maccms｜老色P资源｜
- ⏱ 仍超时｜maccms｜嘿嘿资源｜
- ✅ 复跑通过｜legado｜🔞月色书屋｜https://www.yuesewen.com
- 🔁 换成非超时失败｜legado｜📂笔趣阁zdzn｜https://www.smepc.com｜explore:SOURCE_DISABLED@validate: exploreEnabled
- ⏱ 仍超时｜legado｜📂鲤鱼乡｜https://www.liyuxiangku.org/
- ⏱ 仍超时｜legado｜⚡📂米读小说｜http://m.miduxs.com
- ⏱ 仍超时｜legado｜📂品书楼小说网｜http://www.pinshulou.com