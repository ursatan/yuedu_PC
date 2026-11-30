# 2026-11-30 · 03 — 影院收尾 + #893 立项 + 出包 1.0.26113001

## 收尾两件（提交 `e193ea4`、`48a2f71`）

**搜索门控与能力对齐**：此前门控放行 tvbox（`computeHasSearch` 缺省 true），但引擎 jar 搜索没接——
点搜索报「尚未接通」。已接通 `searchContent(key, quick)` 2 参为主流；翻页先试 3 参
`(key, quick, pg)`，`NoSuchMethod` 回落 2 参（不支持分页的 spider 第 2 页起重复第 1 页，hasMore 如实）。

**分页验证**（真实 jar 花卷站 tid=22）：page 1→2 各 40 条、id 不重复、pageCount=2→3、
hasMore 正确——page+1 契约本就通了，这次是实测确认。搜索「斗罗」返回 8 条真实结果。

## #893 立项：TVBox 登录态透传

- 现象：B 站类/需登录 spider `homeContent` 返回空，根因缺 cookie。
- 方案：设置页存「TVBox Cookie」（`<DATA_DIR>/tvbox-cookies.json`，按站点 key / 全局两级）
  → `JarRuntime.prepare` 注入 ext（`{"cookie": …}`）或请求头；SpiderDebug 确认 spider 读到。
- 验收：B 站类配 cookie 后出内容。
- 风险：cookie 过期需手动更新（不做自动刷新——WebView 登录另计成本）。

## 出包 `1.0.26113001`（117MB，提交 `94a7834`）

- build-server（21MB+，含协议修复与 jar 搜索）→ prepare-dist（29.8s，发布守卫 ✅ 未携带源）→
  electron-builder 5m09s（npmmirror 镜像）
- 包内 `app.asar.unpacked/sidecar-assets/{SpiderRunner.java, stubs/}` 确认在
- `check-release-clean` ✅

## 用例

engine-tvbox **155**（+3 jar 搜索）/ facade 158 / server 344 / sidecar 16 / core 1392，全 0 失败，typecheck 全过。

## 提醒

- release 目录现有 6 个（26112701 ~ 26113001），超出「只留最近三个」——用户自行清理
  （环境删除被回收站 shim 拦，未硬来）。
- 下一步：C4 catvod（35 站）→ drpy detail → E CPython → G 直播；#893 登录态透传待排。
