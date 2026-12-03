# 2026-12-04-02 · `#941` / `D16` OkHttp 4 + WebDAV sardine 最小客户端

> 承接 `2026-12-04-01`（`ext.prefs` 配置注入，home 91/95）。
> 本轮解决两个依赖/类路径阻塞：`SoAiPanSoo` 缺 OkHttp 4、`WebDAV` 缺 `OkHttpSardine`。
>
> 约束遵守：**未重启 3000、未重建 dist**；用户库只读（源清单用 `yuedu.db` 副本）；
> 网盘只做搜索/目录；代码按显式路径提交。

## 0. 一句话结论

| 项 | 结果 |
|-|-|
| `SoAiPanSoo` | **搜索 30 条（夸克 30）/ 目录 31 项**，`NoSuchMethodError` 消失 |
| `WebDAV` | **home 1 类 + category 9 个目录**（公开 WebDAV 实测），`NoClassDefFoundError` 消失 |
| 33 条影视仓 jar 源回归 | OkHttp 3.14.9 与 4.12.0 **均 31 有数据 / 2 空 / 0 错误**，**0 退化** |
| typecheck / 单测 | sidecar-jvm 16/16、server tvbox 7/7、两包 typecheck 均 exit 0 |
| 配置注意 | WebDAV 的 `path` 必须等于 server 的路径前缀（如 `/dav`），填 `/` 会生成非法 URL（上游行为） |

## 1. OkHttp 4 升级（`SoAiPanSoo`）

### 1.1 为什么必须升级

`SoAiPanSoo`（反编 `classes-fixed-jar.jar`）实际调用：

```text
okhttp3/RequestBody.create:(Ljava/lang/String;Lokhttp3/MediaType;)Lokhttp3/RequestBody;
```

这是 OkHttp **4.x** 的静态签名；3.14.9 只有 `create(MediaType, String)`，运行时
`NoSuchMethodError`。

**为什么不打兼容 shim**：调用目标是 `okhttp3.RequestBody` 的静态方法，Java 不能给
已存在的 FQN 追加方法；放一个同名类到 classpath 会遮蔽真实 `RequestBody`，OkHttp
内部也会解析到它，等于重写整个类。因此直接升级。

### 1.2 版本对齐（`packages/sidecar-jvm/src/libs.ts`）

| jar | 版本 | 大小 | 说明 |
|-|-|-|-|
| `okhttp-4.12.0.jar` | 4.12.0 | 789,531 B | 同时提供 `create(String, MediaType)` 与 `create(MediaType, String)` |
| `okio-jvm-3.6.0.jar` | 3.6.0 | 359,580 B | OkHttp 4 的 Kotlin 版 Okio（不是 `okio` 1.x） |
| `kotlin-stdlib-1.8.21.jar` | 1.8.21 | 1,670,468 B | OkHttp 4.12 POM 指定版本 |

OkHttp 4 对 3.14 保持二进制兼容；反编 33 源产物里出现的 25 个 okhttp 类/方法
（`MediaType.parse/get`、`RequestBody.create(MediaType,…)`、`Headers.of`、
`Dispatcher.setMaxRequests`、`MultipartBody`、`Response/ResponseBody` 等）在 4.12
`javap` 中全部存在。旧缓存里的 3.14.9/1.17.2 文件不删不改，`ensureLibs` 只按新
`DEFAULT_LIBS` 组装 classpath。

## 2. WebDAV sardine 最小客户端

### 2.1 为什么自己实现

`com.thegrizzlylabs.sardineandroid` 只发布过 AAR 到 **已停服的 JCenter**
（`com.thegrizzlylabs.sardine-android:sardine-android:0.5`），Maven Central 上
`com/thegrizzlylabs/sardineandroid/` 与 `sardine-android/` 均 404，无法按 libs 下载。
按任务允许的「等价最小客户端」路线补齐，类名/签名与上游一致，字节码可直接链接。

### 2.2 实际 API 面（`javap` 扫描全 guard jar）

- `com.thegrizzlylabs.sardineandroid.Sardine`（**interface**，`invokeinterface`）：
  `setCredentials`、`list`、`exists`、`createDirectory`、`put`、`get`
- `com.thegrizzlylabs.sardineandroid.DavResource`（**class**，`invokevirtual`）：
  `getName/getPath/isDirectory/getContentLength/getModified`
- `com.thegrizzlylabs.sardineandroid.impl.OkHttpSardine`：无参构造 + 实现上述接口

### 2.3 实现（`packages/sidecar-jvm/assets/stubs/com/thegrizzlylabs/sardineandroid/`）

- 用 JDK 11+ 的 `java.net.http.HttpClient`（`HttpURLConnection` 会拒绝 `PROPFIND`）；
- `list(url)`：`PROPFIND Depth: 1` + 解析 207 Multi-Status，返回**可变 `ArrayList`**；
  首元素保证是「被请求的集合本身」（上游 spider 无条件 `remove(0)`，服务端不返回时补一条）；
- `get(url)`：GET 取流；`exists/createDirectory/put` 供其它 spider 的写路径；
- href 用 `URI.getPath()` 解码，中文目录名可还原；Basic 认证用 `setCredentials`。

### 2.4 配置 `path` 的硬约束

上游 `merge.u.b` 第一次 `list` 前的顺序是：先 `b() = server.replace(path, "")`，
后 `g()` 才用 `Uri.parse(server).getPath()` 覆盖 `path`。因此配置 **`path` 必须填
server 的路径前缀**：

```json
{"name":"七米蓝","server":"https://al.chirmyram.com:443/dav","user":"alist","pass":"alist","path":"/dav"}
```

填 `path:"/"` 会把 server 里的 `/` 全部 strip 掉，得到非法 URL
`https:al.chirmyram.com:443dav/`（本轮调试实测）。这是上游行为，不是 shim 问题。
WebDAV 站点 **不读 ext**，配置走 `ext.prefs.Wex_WebDav_url`（12-04-01 已接入）。

### 2.5 实测证据（公开 WebDAV，只读）

```
root.size=10  D /dav/ | D /dav/rep/ | D /dav/ani/ | D /dav/mov/ | D /dav/doc/ ...
doc.size=9  first=/dav/doc/ hasReadme=true hasChineseDir=true
get.read=80  head=<img align="right" width="240" src="https://gcore.jsdelivr.net/gh/ChirmyRam/Chir
exists(README)=true  exists(nope)=false
```

spider 层：`homeContent` → 1 类「七米蓝」；`categoryContent(七米蓝,1,false,{})`
→ **9 个目录**（`rep/ani/mov/doc/tlv1/tlv2/4k1/4k2/4k3`），30,521 B。

## 3. 33 条影视仓 jar 源回归

- 源清单：`tmp/reg-941/yuedu.db`（`data/yuedu.db` 的只读副本）；33 条全部指向
  `tan2.php`，转换产物 `b99551307e37c0dd7465/classes.jar`。
- 输入相同（各源 DB 里的 `ext`，不额外注入 cookie），仅替换 OkHttp 版本；
  每条跑一次 `homeContent`。
- 结果：

| 版本 | 有数据 | 空（spider 口径） | 错误 | 超时 |
|-|-|-|-|-|
| OkHttp 3.14.9 | 31 | 2 | 0 | 0 |
| OkHttp 4.12.0 | 31 | 2 | 0 | 0 |

2 条空结果在两次运行中完全一致：`简搜 csp_JianSou`、`资源加载更新 csp_Push`；
逐条对比 **REGRESSIONS=0 / IMPROVEMENTS=0**，无 `NoSuchMethodError` /
`NoClassDefFoundError`。完整数据：`tmp/reg-941/regress-33.json`。

## 4. 验证命令

```powershell
pnpm --filter @yuedu/sidecar-jvm typecheck      # exit 0
pnpm --filter @yuedu/server typecheck           # exit 0
pnpm --filter @yuedu/sidecar-jvm test           # 16/16
pnpm --filter @yuedu/server exec tsx --test src/tvbox-prefs.test.ts src/tvbox-jar-runtime-ext.test.ts  # 7/7
pnpm exec tsx tmp/reg-941/verify-941.mts        # SoAiPanSoo=true WebDAV=true
node --experimental-sqlite --import tsx tmp/reg-941/regress-33.mts  # REGRESSIONS=0
```

实测输出：`tmp/reg-941/verify-941.log`；回归数据：`tmp/reg-941/regress-33.json`。

## 5. 产物与提交

| 文件 | 说明 |
|-|-|
| `packages/sidecar-jvm/src/libs.ts` | OkHttp 3.14.9 → 4.12.0 + okio-jvm 3.6.0 + kotlin-stdlib 1.8.21 |
| `packages/sidecar-jvm/assets/stubs/com/thegrizzlylabs/sardineandroid/Sardine.java` | sardine 接口（6 方法） |
| `packages/sidecar-jvm/assets/stubs/com/thegrizzlylabs/sardineandroid/DavResource.java` | 资源类（class，与 dex `invokevirtual` 一致） |
| `packages/sidecar-jvm/assets/stubs/com/thegrizzlylabs/sardineandroid/impl/OkHttpSardine.java` | PROPFIND 列目录 + GET 取流（JDK HttpClient） |
| `tmp/reg-941/*` | 本轮 PoC 脚本与证据（未入库） |

代码提交：`a8524a5`（`feat(sidecar): OkHttp 4 + sardine 最小 WebDAV 客户端（#941）`）。

## 6. 剩余

- `#941` 剩余失败 3 条，原因不变：`Emby`/`EmbyDiy` 无真实服务器、
  `WexAiYiYs` native crypto（`MyCrypto` 仍为 native）。
- WebDAV 的 `path` 口径需在用户配置示例中写清（`/dav` 而非 `/`）。
