# 变更日志（2026-10-06 第二本）

> 前一本 `agent-changelog-2026-10-06.md` 已 7706（贴近 8000 阈值）⇒ 按命名规则同日加 `-2`
> 换新文件（旧文件保留不动）。

## `#210` 自动化与运维：定时更新书架 / 崩溃日志 / 性能面板（2026-10-06）

**交付物**（改了服务端 ⇒ **bundle 已重打（15:10，17.3MB）⇒ 需重启 3000**；前端 dist 已重建 ⇒ 重启后刷新即可）：

| 块 | 文件 | 内容 |
|---|---|---|
| 崩溃日志 | `apps/server/src/crash-log.ts`（新） | `uncaughtException`/`unhandledRejection` 双路：console 照旧 + **内存 ring（50 条）+ 月度文件** `data/logs/crash-YYYY-MM.log`（同步追加写，防抖会丢）。`recordCrash` **绝不抛**（`JSON.stringify(undefined)` 返回 undefined 的坑被自家单测抓到） |
| 定时更新 | `apps/server/src/shelf-updater.ts`（新） | Legado「书架后台更新」对齐物：逐本重拉 detail 对比 `totalChapterNum`，记 `lastCheckCount`/`latestChapter*`；失败打 `BookType.updateError` 位、成功清掉（**不把失败伪装成没更新**）。串行 + 300ms 间隔，走 detail 池全部护栏。纯函数（`normalizeConfig`/`isUpdatableBook`/`diffToc`）与运行体分离 |
| 端点 | `index.ts` | `GET /api/shelf-update`（状态）· `POST /api/shelf-update/config` · `POST /api/shelf-update/run`（在跑返回 409）· `GET /api/system/errors` |
| 界面 | `SettingsView`「运维」分区 + `apps/web/src/ops-api.ts`（新） | 三卡：定时更新（开关/间隔/立即更新/结果表，5s 轮询仅停留该分区时）· 性能面板（mem/net/traffic/blocks）· 崩溃留痕（最近 20 条 + 日志文件列表） |

**三个刻意决定**（详见 shelf-updater.ts 顶部注释，别「顺手优化」掉）：
1. **只更新书行字段、不写章节表**——`UnifiedChapter` 无 `url`（只有引擎私有 `payload`），而 `ShelfChapter` 主键之一是 `url`；章节表留给阅读链路，没有定论前不造第二份真相源。
2. **配置落 JSON 文件**（`data/shelf-update.json`）同步立即写——`#238`：KV 300ms 防抖，进程被杀就丢。
3. **懒时钟 60s 一跳**到点才跑，不做 `setTimeout(interval)` 精确排程；启动后首个滴答跑首轮（~1 分钟内书架有新鲜度）。

**验证**（全真跑）：
- 服务端单测 **70/70**（含 shelf-updater 13 条：配置归一/过滤/diff/整轮并发自锁/全挂升级留痕/crash ring 上限）
- 冒烟 `tmp/210-smoke.mjs` **10/10**（临时实例 3199 + 独立数据目录：默认配置/config 落盘/关闭态 nextRunAt=null/run 空书架/自锁释放/system/errors/diag+engines 回归）
- `pnpm -r typecheck` 0 错 · `check:probes` 147 脚本 exit 0 · web dist 已重建（15:13）
- ⚠️ 全套件并发下 `webdav-sync` 一度偶发失败（单跑 12/12 过、文件未改动）——疑似套件级时序干扰，未定性，复现再查

**下一个可用号仍 `#299`。**
