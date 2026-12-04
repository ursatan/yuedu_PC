# 2026-12-04-24 · `#960` 配置协议逆向完成：聚合配置本来就全自动；详情空的真因是 `fetch.php` 404

> 用户：① 按方案 B 反编译；② 长期记忆里「WorkBuddy Android 端任务同步」清掉。

## 1. 反编译结果（CFR 全量 + javap 跟踪 `p()` 字节码）

`merge/b0/f`（RemoteWexConfig）的初始化序列**全部解出来了**：

```
① e("api.txt")  双线测速（upload/ossduo.baicanuc.cn、9280.kstore.vip）→ d() 下载 → b() 解密
② b() = AES-128-CBC，key="nifanbianyikeyia"，iv="keyijiangjiudian"
   ⇒ api.txt 密文 "b98kPbrH…=" 解出 siteUrl = http://103.36.222.35:9595/
③ f.b = siteUrl + "/wexfnwshinidie"
④ e("item.txt") → w0(text) ⇒ f.c = s 树（聚合配置）
⑤ m() 读键：stringurl/stringmd5/ucshare/qkshare/xlshare/baiduuk/uclx/qklx/baidulx/xllx/gylx/ydlx/
   notice/vod_sourceName/config_site/panonline/configimg
⑥ c()：config_site → 下载"站点域名配置"存 siteconfig 文件
⑦ e("newgo.txt") → f.d（Go 库配置）；{a}/gg.php → d() → b() 解密 → w0
⑧ g(guangya.txt)（可选）；i() 校验 a/b/c.d>0/d.d>0 ⇒ t=true
```

**item.txt 实测内容**（`http://upload.baicanuc.cn/ossfiles/1768320816/item.txt`，1321B 明文 JSON，
键齐全）：

```
config_site = http://oss4liview.moji.com/thd_file/2026/10/27/08d97aca…（站点域名配置）
qkshare = cad352c1a5c2 · ucshare = d2e61250f3064
qklx/uclx/xllx/baidulx/gylx/ydlx = 六个盘的线路分享链接
baiduuk = 1102290388537,1101049701845 · panonline = false
duanju_api = http://211.101.237.42:8788 · qkclear = 20261116
```

⇒ **修正昨天 `#959` 的结论：配置初始化本来就是全自动的**（不是「需要用户在配置中心填」），
侧车从 OSS 拉到的就是全部聚合配置，而且我们已经成功加载（详情都返回了 vod 元数据）。

## 2. 详情空播放的真因：作者的聚合资源 API 已下线

盘库 `detailContent → q()` 的播放线路来自：

```
{b}/openapi/resources/fetch.php?vod_id=2157
= http://103.36.222.35:9595/wexfnwshinidie/openapi/resources/fetch.php?vod_id=2157
→ HTTP 404（nginx）
```

SSE 流（`data:` 行，`type=item`，platform/link/password）拿不到 ⇒ `vod_play_url` 为空。
盘搜同根因（同 tocError）。**这是服务端下线，不是引擎缺陷，也不是配置缺失** —— 该站搜索正常
（同一台服务器 vodsearch 路径还活着）就是证据。

## 3. 处置

- 无代码变更。`#959` 的「需要用户聚合配置」结论**作废**，以本文为准；
- 挂账更新：等作者恢复 `fetch.php`（或换新地址）。若恢复，这 4 个搜索源**无需任何改动**即可出详情；
- `#958` 的「认产物」链路维持（那是 95 站能跑的前提，与本次无关）。

## 4. 记忆清理（用户选 ②）

「WorkBuddy Android 端任务同步」：检索近一月历史对话无原始记录；该条在**云端画像**（服务端管理），
本地无可删文件 —— 已向用户说明，工作区日志记下「不再主动提起」。今日工作已补记入
`.workbuddy/memory/2026-12-04.md`。
