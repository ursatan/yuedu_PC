# 变更日志 2026-10-06（第 3 本，承接 -2）

## 2026-10-06 深夜②：`#303` 交付（D9 选 A + 分块 + bak）

用户拍板：**D9 选 A**，附加两要求——源 >1000 自动分块、bak 备份机制。一并交付：

- **打包态数据目录**（`main.js`）：打包态且未显式覆盖时设 `YUEDU_DATA_DIR` = `userData/yuedu-data`
  （便携版 = exe 同目录 userData，稳定不随删）+ `YUEDU_KV_FILE`；开发态不变（仓库 `data/`）。
- **覆盖层分块**（`source-overlay.ts`）：persist 时 **>1000 条**自动拆 `imported-sources-<i>.json`
  （主文件只留 `chunked:{count,size}` + 墓碑/开关）；**先写块、最后写主**（主文件=提交点，崩溃后
  多余块由读端 Map 按 id 去重兜住）；读端**不依赖元数据**按序扫块；库缩回阈值内自动清块回单文件。
  硬上限 5000→20000（触顶截断+警告）。
- **`.bak` 备份**：overlay 主/分块文件 + kv（`store.ts` flush）写前把旧内容复制成 `<file>.bak`。
  kv 是防抖写（#238 教训：进程被杀丢 300ms 窗口），bak 让上一版永远可手工救回。
- **验证**：单测 **76/76**（新 5 条：小库单文件+bak 时序 / 1200 分块+读回 / 缩容清块 / 分块+墓碑共存 /
  kv bak）· core **126/126** · desktop 桩 **31/31** · 真数据冒烟 **8/8**（148 源副本实例：读回 615 源、
  切开关→`.bak` 生成、不分块、bak 可解析；顺带确认 rss 引擎已进注册表）。
- **SQLite Ask 结论**（已答用户）：SQLite 存书架运行时数据（books/chapters/bookmarks/highlights/
  替换规则/阅读记录/caches/prefs 十一类），**不含源**；源维持文件制——低频写、大 JSON、要与上游
  legado 格式互导互操作；若未来源量巨大需要索引，可用 SQLite 只存**元数据索引**、raw 留文件（未做）。
- bundle 已重打 ⇒ **需重启 3000**；`main.js` 的 userData 改动随下一轮 portable 重打包生效。
