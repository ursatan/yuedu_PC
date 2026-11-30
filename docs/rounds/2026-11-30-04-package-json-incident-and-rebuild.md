# 2026-11-30 · 04 — package.json 误清空事故与恢复 + 好包重出

## 事故（提交 `57a4a56` 修复）

`start-server.bat` 报 `ERR_INVALID_PACKAGE_CONFIG`，服务起不来。

**根因是我自己造成的**：上一轮验证命令里误写了 `open(p,'w').close()`——
`open(p,'w')` 即截断，把 `apps/desktop/package.json` 清成 **0 字节**，
且空文件随 `94a7834` 一起提交进了仓库。jsdom 延迟 require 时
`trySelf` 读最近的 package.json → 读到空文件 → 启动崩溃。

**恢复**：

1. `git show 81a215e:apps/desktop/package.json`（2109 字节，含 17 项打包配置）取回
2. version 改回 `1.0.26113001`
3. `git diff --numstat 81a215e HEAD` 排查：内容被清零的文件**仅此一个**
4. bundle 冒烟（模拟 start-server.bat 的调用）：`health=200`、`index=200`、
   `Invalid package config` 出现 **0 次**

**硬规则（已入 memory，必须遵守）**：对已知有内容的文件做 python 写操作，
禁止「先截断」形态——必须「读全 → 改 → 写全」或字节级替换；写完必须
`JSON.parse`/`require()` 回验再继续。

## 重新出包（坏包已替换）

第一次重跑 electron-builder 时 `safe-delete`（genie-trash）清理旧 `win-unpacked`
失败且 **fail-closed**；坏目录里 `app.asar` 还被死进程句柄锁住（`rd` / `rename` 都不行）。
最快绕过：**换输出目录名** `release-1.0.26113001b`（zip 名只跟 package.json version 走），
2m50s 出包成功。

新包验证：

| 项 | 结果 |
|---|---|
| 包内 package.json version | `1.0.26113001`（字节搜索确认，无旧版本残留） |
| sidecar-assets | `SpiderRunner.java` + `stubs/` 完整 |
| check-release-clean | ✅ 未携带源 |

**请使用 `release-1.0.26113001b` 里的 zip**；坏目录
`release-1.0.26113001`（含锁死的 `win-unpacked`）删不掉，待你手动清——
连同旧 release `26112701 / 26112702 / 26112801`，现在共有 7 个目录了。

## 检查

用例不变：engine-tvbox 155 / facade 158 / server 344 / sidecar 16 / core 1392，typecheck 全过。
