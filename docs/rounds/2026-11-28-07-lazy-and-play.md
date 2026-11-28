# 2026-11-28-07 · #891 C3：lazy 脚本执行器 + drpy 播放

> 承接 C2（覆盖修正 + 包内规则 + 搜索）。本轮把 drpy 从「只看列表」推进到「能取直链」。
> 同时说明一个取舍：**catvod 装载继续后置**。

---

## 1. 取舍：为什么先不做 catvod

真实 catvod 蜘蛛（`TVBox/JS/cat/boosj_open.js`）的形态：

```js
import { load, _ } from './lib/cat.js';   // ESM 导入
async function request(...) { const res = await req(...); return res.content; }
export function __jsEvalReturn() { return { init, home, category, detail, play, search }; }
```

依赖的 `lib/cat.js` 有 **486KB**（内含 cheerio + lodash 生态）。
要完整装载需要 ESM→CJS 转换 + 提供 `load`/`_` 兼容层 + 异步 `req` 桥，
成本远大于它覆盖的 **35 个站点**。drpy 有 433 个，且已经跑通三段链路。⇒ **先补播放，catvod 后置到 C4**。

---

## 2. lazy 脚本执行器 `packages/engine-tvbox/src/drpy/lazy.ts`

drpy 的 `lazy:'js:…'` 是把播放页地址变成直链的任意 JS 片段。真实样本（`007影视.js`）：

```js
js:var html=JSON.parse(request(input).match(/r player_.*?=(.*?)</)[1]);
    var url=html.url;
    if(html.encrypt=='1') url=unescape(url);
    else if(html.encrypt=='2') url=unescape(base64Decode(url));
    if(/m3u8|mp4/.test(url)) input=url;
    else input={jx:0,url:'https://jx.m3u8.tv/jiexi/?url='+url,parse:1,header:...};
```

**关键约定**：入口是 `input`，脚本通常**改写 `input`** 作为输出（不是 `result`）。
所以两者都回读，`result` 非空时优先。

注入 API：`request(url)`（同步）、`pdfh/pdfa`、`unescape`/`base64Decode`/`base64Encode`、`log()`（吞掉）
以及 JSON/Math/Date/RegExp 等标准对象。安全：vm + 无 require/process + `codeGeneration:false` + 2s 超时。

### 一个语义澄清

脚本什么都没改时，原样回传 `input` —— 这在 lazy 里是合法的 pass-through，
不算失败。只有「输入为空且没产出」才算失败。用例按这个口径锁住。

---

## 3. 引擎 `play`

- `capabilities` 现在 `['home','category','search','play']`；
- `EngineError` 的 stage 用 `'parse'`（枚举里没有 `'play'`）；
- `request` 缺省用 core 的 `curlSyncFetch`（子进程 curl，和 Legado L1 的 `java.ajax` 同一条路），
  也可通过 `new TvBoxEngine({ lazyRequest })` 注入——测试与宿主换栈都靠它；
- 输出归一：字符串 → 直链；`{jx,url,parse,header}` → 取 url/headers，并标 `parse`。

**合规边界**：`jx>0` / `parse:true` 表示「需要外部解析接口」。本仓立场是不内置、不预置解析接口，
所以这里**明确报错让用户自备**，不悄悄接一个公共解析。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **91**（+9：lazy 6 · play 3） |
| `facade` | 154 |
| `apps/server` | 319 |

`pnpm -r typecheck` 全过。

---

## 5. 下一步

1. **C4**：catvod 装载（ESM 转换 + `load`/`_` 兼容层 + `__jsEvalReturn` 方法映射）；
2. **detail**：drpy 详情页（多数依赖 `detailUrl` + 一级模板，需先确认语料覆盖）；
3. **D JVM 侧车**：JDK-25 已装（`D:\Program Files\Java\jdk-25.0.5.1`），可以开始 S1（协议 + Context 桩）；
   语料里本地只有 25 个 jar 且全是 DEX，需先解决 dex2jar 资产获取。
