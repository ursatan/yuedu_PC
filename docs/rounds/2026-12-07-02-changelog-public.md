# 2026-12-07 · 关于页更新日志收口 + `CHANGELOG.public.md`（#1002）

> 用户要求：关于页只留最近 **9 条**，其余「更多」→ **浏览器新标签**打开 GitHub 上的完整日志；
> 该文件同时承载发版记录与相关文档指针；**本轮不重做日终总结**（留 12-08）。

## 1. 新增 `CHANGELOG.public.md`（仓库根）

- 完整版本历史（1.0.26120701 回溯到 1.0.26110601），每版一段要点；
- 头部给出**相关文档**表：`README.md` / `NOTICE.md` / `docs/README.md` / GitHub Releases，
  并说明「逐轮细节在 `docs/rounds/`，不随发布包分发」；
- 版本号规则一并写在头部（`<MAJOR>.<MINOR>.<YYMMDD><NN>`）。

## 2. 关于页改动（`SettingsView.vue`）

```ts
const CHANGELOG_VISIBLE = 9;
const CHANGELOG_MORE_URL = 'https://github.com/ursatan/yuedu_PC/blob/main/CHANGELOG.public.md';
```

- 列表渲染 `CHANGELOG.slice(0, CHANGELOG_VISIBLE)`；
- 下方「更早的记录：在 GitHub 查看完整更新日志」是 `<a target="_blank" rel="noopener noreferrer">`
  —— 桌面端由主进程 `setWindowOpenHandler` 丢给**系统浏览器**（等价"新标签页"）；
- 链接样式补了品牌色（原来 `.about-note` 只有 muted 灰）。

## 3. 发布

- 公开树重建：root 文件默认保留（只剔除 `docs/` 等）⇒ `git ls-tree` 已确认含 `CHANGELOG.public.md`；
- 快照 `62a2136` 已 force push 到 `origin main`；
- 校验：`https://raw.githubusercontent.com/ursatan/yuedu_PC/main/CHANGELOG.public.md` → **HTTP 200**，含 `1.0.26120701`。

## 4. 门禁

web typecheck 0 · 用例 **801/801** · 构建 31s · `web-dist` 已同步（F5 刷新关于页即可看到 9 条 + 更多链接）。
