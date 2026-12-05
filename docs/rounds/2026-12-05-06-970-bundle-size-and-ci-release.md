# 2026-12-05-06 · `#970` 三个 bundle 体积评估 + GitHub Actions 自动发布落地

> 用户两问：① `batch-child 18.3MB / dom-worker 12.4MB / server-bundle 20.4MB` 为什么这么大、要不要拆/精简？
> ② GitHub 的 Release 能不能用 Actions 自动发？

## 1. 体积构成（esbuild metafile 实测）

| 模块 | server-bundle | batch-child | dom-worker |
|---|---|---|---|
| **jsdom** | **7.31MB** | **7.31MB** | **7.31MB** |
| 本仓代码 | 2.85MB | 1.65MB | — |
| opencc-js（简繁字典） | 2.16MB | 2.16MB | — |
| undici | 1.82MB | 1.82MB | 1.07MB |
| css-tree | 0.61 | 0.61 | 0.61 |
| iconv-lite / mdn-data / @exodus/bytes / parse5 / tr46 | 0.53 / 0.42 / 0.41 / 0.25 / 0.26 | 同 | 同 |
| fastify + ajv | 0.31 / 0.27 | — | — |
| **产物** | 20.4MB | 17.9MB | 12.4MB |

结论：**不是「代码写得臃肿」，而是三个入口各自内联了同一套 DOM 栈**——
jsdom 一份 7.31MB × 3 = **21.9MB 重复**；opencc 字典 2.16MB × 2 也是重复。
这是「单文件可搬运」的代价：`electron-builder` 只打 app.asar，不装 node_modules，
所以每个进程入口都必须自带依赖。

## 2. 拆不拆？实测过的两条路

| 方案 | 实测 | 结论 |
|---|---|---|
| `--minify-whitespace --minify-syntax`（保留标识符） | **20.4 → 14.4MB（-29%）** | 可行，但**必须先改 `patch-bundle.mjs`**：现在的补丁按 `import_meta = {}`、`__dirname` 字面匹配，压缩后失效（实测启动即 `ReferenceError: __dirname is not defined`） |
| `--minify`（全量改名） | **20.4 → 11.3MB（-45%）** | 不建议：栈变 `a.b.c`，我们排障全靠 `server-bundle.mjs:422080` 这种行号 |
| 拆成多文件 / 共享 chunk | 未实施 | 收益有限、风险高：worker 通过同目录路径加载，asar 内相对 chunk 需重验；且 zip 112MB 里 Electron 运行时占 ~100MB |
| 依赖外置 + 打包 node_modules 子集 | 未实施 | 体积不降（同样字节进 zip），只增加打包复杂度 |

**建议（按收益/成本排序，都是低优先级）**：
1. **P2**：发布构建开 `--minify-whitespace --minify-syntax` + `--sourcemap`，同时把 `patch-bundle.mjs` 改成结构化补丁（不依赖具体变量名）；预计 -29%，排障靠 sourcemap；
2. **P2**：`opencc-js` 改惰性加载（只有简繁转换路径需要），配合 `--splitting` 拆独立 chunk，server/batch 各省 ~2MB；
3. **P3**：三个入口共享 jsdom chunk（esbuild splitting + worker 路径验证），理论再省 ~14MB；
4. **不做**：把三个 bundle 拆成很多小文件——启动解析开销的收益远小于打包/加载路径的风险。

> 一句话：**20MB 是「自包含」的必然，不是浪费**；要省就省重复的 jsdom（-14MB 上限），
> 而不是把它切碎。当前 zip 112MB，压缩后 bundle 的边际收益约 4~6MB，优先级低。

## 3. GitHub Actions 自动发布（`#970` 已落地）

新增 `.github/workflows/release.yml`（已进公开树并推送）：

```
触发：push tag v*   或   workflow_dispatch（手填 tag）
runner：windows-latest（40min 超时）
步骤：checkout → pnpm 11.24.0 → node 22(cache) → pnpm i --frozen-lockfile
     → 版本一致性校验（tag 必须 == package.json version）
     → node apps/desktop/build-server.mjs
     → YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs
     → node scripts/check-release-clean.mjs（产物无源，exit≠0 即失败）
     → npx electron-builder --win --config.directories.output=release-ci
     → upload-artifact（7 天）
     → softprops/action-gh-release（tag v<版本>，正文含说明，generate_release_notes）
```

要点：
- **不需要任何 secret**（包不签名）；用 `GITHUB_TOKEN`（`permissions: contents: write`）；
- 公开树已包含 `build-server.mjs` / `prepare-dist.mjs` / `patch-bundle.mjs` 与
  `check-release-clean.mjs`（`scripts/` 白名单里那两个），所以 CI 能完整跑；
- 版本号仍以 `apps/desktop/package.json` 为准：**先升版本 → 推快照 → 打 tag**，tag 不符会直接失败；
- 首次使用建议先 `workflow_dispatch` 跑一遍（只出 artifact），确认 windows runner 上
  electron-builder 与 mirror 行为正常，再打正式 tag。

## 4. 变更

- 新增 `.github/workflows/release.yml`（`#970`）；公开快照已推（`e8ba8d2`）。
- 无其它代码改动。

---

## 5. 结案（21:25~21:40）

**① 体积/压缩：结案，不做。**
用户判定收益不大 ⇒ 不拆分、不压缩。理由已固化在 §1/§2：jsdom×3 是「自包含」必然，
上限 ~14MB，而 zip 112MB 里 Electron 运行时占 ~100MB，边际收益 4~6MB；压缩还要改补丁脚本、
牺牲行号排障。**后续不再重提**，除非出现「启动明显变慢」的实测证据。

**② CI dry-run 实测通过（不发布）。**

```
run 47525416191  workflow_dispatch  dry_run=true  → success
步骤：Checkout ✓ pnpm ✓ Node ✓ Install ✓ Verify version ✓ Build server ✓ Prepare dist ✓
     Guard(无源) ✓ electron-builder ✓ Upload artifact ✓ Publish(skipped) ✓
artifact：yuedu-1.0.26120502-win  112.4MB（与本机 zip 112.5MB 一致）
Releases：未新增（仍 11 条，最新 v1.0.26120502）
```

**首跑发现并修掉的问题**：`Verify version` 用了 `github.event.inputs.tag || github.ref_name`，
手动触发时 `ref_name=main` ⇒ 与 `v1.0.26120502` 不等 ⇒ 直接失败。
修法：按事件类型取 tag（push 用 `ref_name`，dispatch 只用输入框；留空则跳过校验）。

**另一个环境问题**：本机 `git push` 走 HTTP 代理持续 `CONNECT tunnel failed, response 502`，
而 `api.github.com` 正常 ⇒ 本次公开仓 `main` 的两次更新改用 **Contents API**（`PUT /contents`）完成，
本地 `public` 分支暂时落后于远端，下次数通时再 `push --force` 对齐。
