# 2026-11-06-09 桌面歌词「同下标换文本」重绘（`D7` / `#800`）

> 轮次 **800**（`node scripts/rounds-index.mjs --next` 返回 800）。
> 用户批准的「可直接做」第 1 项（外部能力汇总 D7）；不 push、不 amend，
> 不重启 3000、不重打 exe。

## 0. 缺陷与修法

**缺陷**：`apps/web/src/desktop.ts` 的歌词上报 watch 依赖只有
`[state, index, innerPos, sentences.length]`。换章后若新章句数与旧章相同、`index` 也没变，
依赖逐项相等 ⇒ 不触发 ⇒ 歌词窗继续显示上一章文本（不报错、静默错内容）。

**修法**（抽到 `apps/web/src/utils/desktop-lyrics.ts`，便于单测）：

- 依赖改为「句数 + 当前句前后文本」：`[state, index, innerPos, sentences.length, prev, current, next]`
  —— 换章句数相同但文本不同时，依赖值必然变化 ⇒ 触发重绘。
- 推送前再按 payload 指纹（`active/playing/paused/index/innerPos/prev/current/next`）
  与上次比对，内容完全一致不重复发送。
- `desktop.ts` 的 `DesktopLyricsState` 改为复用该模块的 `DesktopLyricsPayload`（结构不变）。

> 单独拆模块的原因：`desktop.ts` 会拉起 router（`.vue`），单测无法直接加载；
> 而这条判据必须由单测锁住。

## 1. 测试

- 新增 `apps/web/tests/desktop-lyrics.test.ts`（3 条）：
  1. payload 下标夹取 + 前后句取邻近项；
  2. **句数相同、文本不同 ⇒ 指纹必不同**（反例：内容一致 ⇒ 指纹一致）；
  3. 真跑 `startLyricsPublisher`：immediate 先推旧章；把 `sentences` 换成同句数的新章文本后
     必须再推一次新文本；payload 未变不重复推。
- `pnpm --filter @yuedu/web test`：**638/638 通过**。
- `pnpm --filter @yuedu/web typecheck`：通过。

## 2. 影响面 / 未做

- 仅 `apps/web`（`desktop.ts` + 新增 `utils/desktop-lyrics.ts`），未触碰
  `ReaderOverlay.vue`。
- 本轮只改代码与单测；Web 产物未重建（本轮不涉及 `pnpm --filter web build` 的验收要求）。
  `apps/desktop` 未改动 ⇒ 便携 exe 无需重打。
