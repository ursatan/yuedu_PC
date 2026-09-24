# -*- coding: utf-8 -*-
import io
P = 'docs/02-交接文档.md'
s = io.open(P, 'rb').read().decode('utf-8')

anchor = '## 8. 标准开工动作（SOP）'
assert s.count(anchor) == 1
sec = """### 7.6 `java.ajax` 在**本沙箱**恒返回空串 —— 归因前必须先验这一条（2026-09-24）

`execFileSync curl` 在本沙箱起不来（同步 spawn 被禁，`EBUSY`），而 **L1 的 `java.ajax`
就是走 curl** ⇒ 任何依赖 `java.ajax` 的源在这里都拿不到数据，且**返回 `''` 而不是报错**
（`java.ajax` 内部 catch 成空串）。

实测（禁漫天堂）：`java.ajax('https://jmcomicui.net')` → **长度 0** ⇒ 源的线路获取回落
备用线路 ⇒ searchUrl 打到落地页得 **404**、`items=0`。若不做这一步，极易把它写成
「站点失效/源规则过期」—— 又是一次**探针伪影**（同 §8 那三条）。

**判据/流程**：查任何「靠 `java.ajax` 取数据」的源之前先跑
`pnpm exec tsx tmp/probe-jm-ajax-alive.mts`：
- 返回**非空** → 沙箱能发请求，后续结论有效；
- 返回**空串** → 停止归因，改用「注入 `ctx.http` 的探针」或直接交给用户环境验证。

### 7.7 pnpm 装包可能「报成功但没链接」——装完必须 `require.resolve` 复核（2026-09-24）

给 `packages/core` 加 `jpeg-js` / `pngjs` 时踩到：`pnpm add` 输出 `+ pngjs ^7.0.0 ... Done`，
`node_modules/.pnpm/pngjs@7.0.0/` 也真的落地了，但**顶层链接没建**（`require.resolve('pngjs')`
在 `packages/core` 下失败）。此后 `pnpm install` / `pnpm install --force` 都说
`Already up to date` —— pnpm 的状态文件认为已链接，**不会自我修复**。

```
# 复核（装完必做，别只看 pnpm 的 +xxx 输出）
cd packages/core && node -e "console.log(require.resolve('pngjs'))"
```
修复（按本仓既有形态补链接；`nodeLinker=isolated` ⇒ `.pnpm/<pkg>@<ver>/node_modules/<pkg>`）：
```
cp -r node_modules/.pnpm/pngjs@7.0.0/node_modules/pngjs      packages/core/node_modules/pngjs
cp -r node_modules/.pnpm/jpeg-js@0.4.4/node_modules/jpeg-js  packages/core/node_modules/jpeg-js
# 仓库根也放一份：`tmp/*.mts` 探针是从根目录解析模块的
cp -r node_modules/.pnpm/pngjs@7.0.0/node_modules/pngjs      node_modules/pngjs
cp -r node_modules/.pnpm/jpeg-js@0.4.4/node_modules/jpeg-js  node_modules/jpeg-js
```
⚠️ Windows 下 `ln -s` 在本沙箱**静默失败**（exit 0 但没建），所以用 `cp -r`。

### 7.8 `build-server.sh` 的 `cp` 曾静默失败（同日已修）

`cp -f node_modules/.pnpm/jsdom@30.0.1/.../xhr-sync-worker.js` 把**版本目录名写死**了，
而 pnpm 实际目录是 `jsdom@30.0.1_@noble+hashes@2.4.0`（带 peer 后缀）⇒ `cp: cannot stat`
但脚本没有 `set -e` ⇒ 悄悄失败，`apps/desktop/` 下留着**过期副本**。已改为
`node -e "require.resolve(...)"` 解析真实路径，找不到时**显式打 warn**。

"""
s = s.replace(anchor, sec + anchor, 1)
io.open(P, 'wb').write(s.encode('utf-8'))
print('§7 追加 7.6/7.7/7.8 完成')
