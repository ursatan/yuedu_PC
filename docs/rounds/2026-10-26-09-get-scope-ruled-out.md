# 2026-10-26-09 · `#636` 第二层：作用域已排除，卡在「拿不到 de.js」这一步

> 目标：让 qyyuapi 那一簇（14~20 源）真正跑通。本轮把范围缩到「`Get is not defined` 到底是谁的问题」，
> 结论是 **不是作用域问题**，但**这一层还没打通**。

## 1. 已确认（有实验支撑）

| 假设 | 实验 | 结果 |
|---|---|---|
| lib 拼接不完整（少了 jsLib.js，只剩 common.js） | 新增 `YUEDU_DEBUG_JSLIB=1` 留痕 | **否**：`out=221139 · 含Get=true · 含Reload=true` |
| lib 声明收集（`scanDecls`）漏了 `Get` | 用同一正则扫 jsLib.js | **否**：收集到 29 个函数，含 `Get` |
| 嵌套 `eval` 看不到 lib | 最小对照：`typeof Get` / `eval("typeof Get")` / 两层 eval | **否**：L1 与 worker **全部返回 function** |
| 是 L1 还是 worker 才坏 | 同上两侧都跑 | 两侧行为一致 |

⇒ **作用域/收集/嵌套 eval 三条都被排除**。`Get` 在这些形态下都能解析。

## 2. 卡点：复现需要 `de.js`，而它取不到

`ruleSearch.js`（3,394B，混淆过、URL 用 `\x64\x65\x2e\x6a\x73` 这种十六进制转义）开头就做：

```js
var data,Headers,ab3CqC,RyvrOV;function g8jQGe_(){}
eval(String(source["loginUrl"]));
eval(String(Reload(cache_api+"\x64\x65\x2e\x6a\x73")));   // ⇒ de.js
```

- 想复现「Get 未定义」，必须先让 `Reload(de.js)` 成功；
- 而 `de.js` 在本机经常取不到（同一抖动主机）⇒ 探针停在 `de.js 内容获取失败或者为空`；
- 服务器那次能过 `de.js`（拿到的是 `Get is not defined`），但服务端没有单点复现手段，只能靠日志。

## 3. 已落地的改动（可留）

- `primeJsLibCached`：单次 20s、最多 3 次、总 60s（第一层，已让 `jsLib 预下载失败` 归零）；
- 新增 `YUEDU_DEBUG_JSLIB=1`：打印拼装后的 lib 长度 + 是否含 `Get`/`Reload`
  （这类「成功但拼错/只拼一半」原来完全静默，是本次排查最痛的点）。

## 4. 下一步（下一轮从这里接）

1. **把 `de.js` / `loginUrl.js` 这类「规则里 `Reload(url)` 取的外部 JS」也纳入重试+预算**：
   它们现在走 `java.importScript` 的同步分支（8s 单次），和 jsLib 预下载不是一个待遇；
2. 拿到 `de.js` 后本地复现（`tmp/jslib636/` 已有 jsLib/common/ruleSearch 三件），
   用 `tmp/probe-get4.mts` 的形态把 `Reload(de.js)` 换成内联文本再跑；
3. 若那时仍报 `Get is not defined`，再查 de.js 是否 `var Get` 遮蔽（`#598` 的同名 var 预置逻辑会把
   `var Get` 预置成 `globalThis["Get"]`，而 lib 的 `Get` 不在 globalThis 上 ⇒ 会变成 undefined）。

## 5. 没做的事（按用户顺序，等这层通了再跑）

剩余 5 段基线（`SEG_START=4`，约 80 分钟）**没有跑** —— 用户要求的顺序是「先打通这簇，再跑基线回归」。
