/**
 * `app.ts` 的**启动期基础设施**（R42：从 `app.ts` 原样搬移，语义未改）。
 *
 * 这里只放「与业务闭包无关」的四样：
 *   1. Windows 控制台代码页自愈（`assertUtf8Console`，模块加载即执行）；
 *   2. 模块目录 / 仓库根解析（`SERVER_DIR` / `REPO_ROOT`，桌面 bundle 双形态兼容）；
 *   3. 对外句柄 `AppHandle`（`index.ts` 与测试只认这五样）；
 *   4. 导入抓取的默认出口 `importHttp` 与 `fetchImportOnce`。
 *
 * ⚠️ 路径常量（`DATA_DIR` 派生的一批）**故意不搬**：`resolveDataDir` 与
 * `process.env.YUEDU_DATA_DIR ||= …` 是历史禁区里的同一处读取点，留在 `app.ts` 便于对照。
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { createHttpClient } from '@yuedu/core';
import type { HttpClient } from '@yuedu/core';
import { findRepoRoot } from './repo-root';
import { describeFetchError } from './import-fetch';

/**
 * `#868` **控制台代码页自愈**（Windows）。
 *
 * 现象：服务被「非 start-server.bat」的入口拉起时（例如会话里的临时 `Start-Process` 脚本、
 * 或任何给子进程新建控制台的启动器），新 conhost 的默认代码页是 936(GBK)，而
 * `log-sink.ts` 往 fd 1/2 **裸写 UTF-8 字节** ⇒ 中文变成「娓叉煋灞傦細」这类乱码。
 *
 * 为什么放在服务端而不是只靠启动脚本：代码页是**控制台属性**，谁建了这个控制台就得由谁设。
 * `start-server.bat` / `run-node-cpu.ps1` 已在各自路径上设过（#830），但**外部入口**绕不过去；
 * 服务进程在启动瞬间把自己的控制台改成 65001，才能做到「无论从哪条路径启动/重启，输出一致」。
 *
 * 边界（重要）：
 *  · 输出已重定向到文件/管道（`isTTY=false`）时**跳过** —— 那里没有 conhost 解码，不存在乱码，
 *    也免得在无控制台环境里多起一个 chcp 进程；
 *  · `windowsHide` 必须为 false：true 会给 chcp 一个 **CREATE_NO_WINDOW**（没有控制台），
 *    设不到父进程的 conhost 上，等于白跑；
 *  · 不引入第三方编码库，只用系统自带的 `chcp.com`（与启动脚本同一手段）。
 */
function assertUtf8Console(): void {
  if (process.platform !== 'win32') return;
  if (process.stdout.isTTY !== true && process.stderr.isTTY !== true) return;
  try {
    execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'chcp.com'), ['65001'], {
      stdio: 'ignore',
      windowsHide: false,
    });
  } catch {
    /* chcp 不可用（被策略拦/文件缺失）⇒ 保持原样；调用方日志里仍能看到中文是否正常 */
  }
}
// 必须早于任何中文日志输出（log-sink 按控制台 CP 解码裸 UTF-8 字节）
assertUtf8Console();

/**
 * 桌面 bundle 中 import.meta.url 会被 esbuild 替换为 __filename（裸路径，非 file URL）→ 双形态兼容；
 * 桌面端也可通过 YUEDU_SERVER_DIR 直接指定目录
 */
function computeServerDir(): string {
  if (process.env.YUEDU_SERVER_DIR) return process.env.YUEDU_SERVER_DIR;
  try {
    const u = import.meta.url;
    if (typeof u === 'string' && u.startsWith('file:')) return path.dirname(fileURLToPath(u));
    if (typeof u === 'string' && u) return path.dirname(u);
  } catch {
    /* fallthrough */
  }
  return process.cwd();
}

/** 当前模块所在目录（`app.ts` 时代的 `__dirname`，逐字保留名字便于对照） */
export const SERVER_DIR = computeServerDir();

/**
 * 仓库根 = 从 `SERVER_DIR` 向上找第一个含 `pnpm-workspace.yaml` 的目录。
 * 为什么不能写死 `path.resolve(__dirname, '../../..')`：
 *  - 源码运行时 `__dirname` = `<repo>/apps/server/src` → 上跳 3 层正好是 repo；
 *  - 桌面 bundle 运行时 `YUEDU_SERVER_DIR=apps/desktop` 是**相对路径**，`path.resolve` 会按 cwd
 *    展开成 `<repo>/apps/desktop`，再上跳 3 层就落到了**盘根**（曾把 imported-sources.json
 *    写到 F://data//）。按标志文件向上找是确定性做法。
 */
export const REPO_ROOT = findRepoRoot(SERVER_DIR);

// ---------------------------------------------------------------------------
// 对外句柄：启动侧（index.ts）只需要这五样
// ---------------------------------------------------------------------------
export interface AppHandle {
  /** Fastify 实例（未 listen；测试用 `app.inject()`） */
  app: FastifyInstance;
  /** 监听端口（`PORT` 环境变量，默认 3000） */
  port: number;
  /** 崩溃日志目录（`DATA_DIR/logs`，进程级容错 handler 用） */
  crashLogDir: string;
  /** listen 成功后要做的事：落 PID / 排巡检 / DOM 预热 */
  onListened(): void;
  /** 退出前的收尾：KV 与源库 flush / 关浏览器会话 / 关库 / 清 PID */
  dispose(): void;
}

/** R39：导入抓取默认出口（裸 fetch → HttpClient；测试可注入 client） */
const importHttp = createHttpClient();

/** 服务端抓取导入 URL（限 http(s)、10MB、15s） */
export async function fetchImportOnce(
  url: string,
  ua: string,
  client: HttpClient = importHttp,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const res = await client.request(url, {
      headers: { 'User-Agent': ua, Accept: 'application/json,text/plain,*/*' },
      timeout: 30_000,
      responseType: 'arraybuffer',
      // 多读 1 字节：与改前「buf.length > 60MB 才拒」同口径
      maxBodyBytes: 60 * 1024 * 1024 + 1,
    });
    if (res.status < 200 || res.status >= 300) return { ok: false, error: describeFetchError(res.status) };
    const buf = Buffer.from(res.body as ArrayBuffer);
    if (buf.length > 60 * 1024 * 1024) return { ok: false, error: '文件超过 60MB，请改用「上传文件」' };
    return { ok: true, text: buf.toString('utf-8') };
  } catch (e) {
    return { ok: false, error: `抓取失败：${String(e instanceof Error ? e.message : e)}` };
  }
}
