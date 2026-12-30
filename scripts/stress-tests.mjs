#!/usr/bin/env node
/**
 * 并发压力跑测试（R33 Task 4）。**纯 Node，零依赖**（只用 `node:child_process` / `node:path`）。
 *
 * 为什么要有它：R31 / R32 的「偶发红」全是**观察项**（`hybrid-worker-source` 0/190、
 * `source-lib-map-shim-601` 0/75、`cache-cross-request` 0/75）—— 没有样本就没法改，也没有
 * 一个可复算的口径。这个脚本只做一件事：把同一批用例**并发重复跑 N 次**，逐条给出「红/N」。
 *
 * 用法：
 *   node scripts/stress-tests.mjs --rounds 5 --par 3 \
 *     --files packages/core/src/__tests__/traffic-guard.test.ts,packages/core/src/__tests__/cache-cross-request.test.ts
 *   node scripts/stress-tests.mjs --rounds 5 --par 3 --files a.ts --files b.ts --json
 *
 * 口径（写死在代码里，不在外面加开关）：
 *   · 每条文件跑 **--rounds 次**，同一时刻最多 **--par 个进程**在跑 ——「并发」压的是
 *     测试自身的资源竞争（worker 池 / 文件锁 / 端口），所以每次都是**独立进程**；
 *   · 每次执行的判红**只看退出码**（`tsx --test` 非 0 即红）；进程被杀 / 超时也算红；
 *   · 路径写法与仓库根一致（`packages/core/src/__tests__/x.test.ts`）。真正执行时按包内相对路径
 *     传给 `tsx`（`pnpm --filter` 的 cwd 是包目录，给根相对路径会 `Could not find '…'`）；
 *   · 只跑测试，不改测试、不写仓库内任何文件（结果只在 stdout）。
 *
 * 退出码：0 全绿 / 1 出现过红 / 2 用法错误（没给 --files 等）。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 只压 `@yuedu/core`：偶发红的三条线索都在这个包，命令形态由任务书钉死 */
const PKG = '@yuedu/core';
const PKG_DIR = 'packages/core';
const DEFAULT_TIMEOUT_MS = 300_000;
/** 失败样本首行截断长度（任务书要求 200 字） */
const SAMPLE_MAX = 200;

function usage(msg) {
  if (msg) process.stderr.write(`[stress] ${msg}\n`);
  process.stderr.write(
    '用法：node scripts/stress-tests.mjs --rounds 5 --par 3 --files <a.test.ts,b.test.ts> [--json] [--timeout 300000]\n' +
      '  --rounds  每条文件重复次数（默认 5）\n' +
      '  --par     同时在跑的进程数（默认 1）\n' +
      '  --files   逗号分隔，或用多次 --files；路径同仓库根（packages/core/src/__tests__/x.test.ts）\n' +
      '  --timeout 单次执行超时毫秒（默认 300000，超时算红）\n' +
      '  --json    结构化结果（给回执引用）\n',
  );
  process.exit(2);
}

/** `--k v` / `--k=v` 都认；`--files` 可重复 */
function parseArgs(argv) {
  const out = { rounds: 5, par: 1, files: [], json: false, timeout: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (raw === '--json') {
      out.json = true;
      continue;
    }
    if (raw === '--help' || raw === '-h') usage();
    const eq = raw.indexOf('=');
    const key = eq > 0 ? raw.slice(0, eq) : raw;
    const val = eq > 0 ? raw.slice(eq + 1) : argv[i + 1];
    const take = () => {
      if (val === undefined) usage(`${key} 缺少取值`);
      if (eq < 0) i += 1;
      return val;
    };
    if (key === '--rounds' || key === '-r') out.rounds = Number(take());
    else if (key === '--par' || key === '-p') out.par = Number(take());
    else if (key === '--timeout') out.timeout = Number(take());
    else if (key === '--files' || key === '-f') {
      for (const f of take().split(',')) if (f.trim()) out.files.push(f.trim());
    } else usage(`不认识的参数：${raw}`);
  }
  if (!Number.isInteger(out.rounds) || out.rounds < 1) usage('--rounds 必须是 >=1 的整数');
  if (!Number.isInteger(out.par) || out.par < 1) usage('--par 必须是 >=1 的整数');
  if (!Number.isFinite(out.timeout) || out.timeout < 1000) usage('--timeout 必须是 >=1000 的毫秒数');
  if (!out.files.length) usage('必须给 --files（至少一条测试文件）');
  return out;
}

/** 仓库根相对路径 ⇒ 包内相对路径（`packages/core/src/x.ts` → `src/x.ts`） */
function toPkgRelative(file) {
  const norm = file.split('\\').join('/').replace(/^\.\//, '');
  const prefix = `${PKG_DIR}/`;
  if (norm.startsWith(prefix)) return norm.slice(prefix.length);
  if (path.isAbsolute(file)) {
    const rel = path.relative(path.join(ROOT, PKG_DIR), file).split('\\').join('/');
    if (!rel.startsWith('..')) return rel;
  }
  return norm;
}

/**
 * 失败样本首行：优先 TAP 的 `not ok N - <名字>`，否则第一条不像 TAP 噪声的输出行。
 * 截 200 字（任务书口径）。
 */
function firstFailureLine(output) {
  const lines = output.split('\n').map((l) => l.replace(/\u001b\[[0-9;]*m/g, '').trim());
  const notOk = lines.find((l) => /^not ok\b/.test(l));
  const picked =
    notOk?.replace(/^not ok\s+\d+\s*-\s*/, '') ||
    lines.find((l) => l && !/^(TAP version|1\.\.|#|ok \d)/.test(l)) ||
    '';
  return picked.length > SAMPLE_MAX ? `${picked.slice(0, SAMPLE_MAX)}…` : picked;
}

/** 跑一次：`pnpm --filter @yuedu/core exec tsx --test <包内相对路径>` */
function runOnce(pkgRelative, timeoutMs) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const child = spawn(
      process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
      ['--filter', PKG, 'exec', 'tsx', '--test', pkgRelative],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CI: 'true', FORCE_COLOR: '0' },
        /**
         * ⚠️ Windows 必须走 shell（R33 合并实测 `spawn EINVAL`）：Node 18.20 / 20.12 起，
         * 不带 shell 直接 spawn `.cmd`/`.bat` 会抛 EINVAL（CVE-2024-27980 的修法）。
         * 这里的参数都不含空格（`@yuedu/core`、包内相对路径），所以不必担心引号被 shell 拆开。
         */
        shell: process.platform === 'win32',
      },
    );
    let out = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      out += String(d);
    });
    child.stderr.on('data', (d) => {
      out += String(d);
    });
    const finish = (code, signal) => {
      clearTimeout(timer);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      // 判红只看退出码；超时 / 被信号杀掉同样是红
      const ok = !timedOut && code === 0;
      resolve({
        ok,
        code,
        signal: signal ?? null,
        timedOut,
        ms: Math.round(ms),
        sample: ok ? '' : timedOut ? `TIMEOUT>${timeoutMs}ms` : firstFailureLine(out),
      });
    };
    child.on('error', (e) => finish(-1, e?.message ?? 'spawn-error'));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

/** 简易并发池：最多 par 个 promise 同时在跑 */
async function pool(tasks, par) {
  const results = new Array(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(par, tasks.length) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= tasks.length) return;
      results[i] = await tasks[i]();
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const files = [...new Set(opt.files)];
  /** 任务项 = (文件 × 轮次)，按「轮次优先」排：同一轮里各文件都能被压到 */
  const tasks = [];
  for (let round = 1; round <= opt.rounds; round += 1) {
    for (const file of files) tasks.push({ file, round });
  }

  const startedAt = Date.now();
  const raw = await pool(
    tasks.map((t) => async () => {
      const rel = toPkgRelative(t.file);
      const r = await runOnce(rel, opt.timeout);
      if (!opt.json) {
        const mark = r.ok ? 'ok' : 'RED';
        process.stderr.write(`[stress] round ${t.round}/${opt.rounds} ${rel} ${mark} ${r.ms}ms\n`);
      }
      return { ...t, rel, ...r };
    }),
    opt.par,
  );
  const elapsedMs = Date.now() - startedAt;

  const perFile = files.map((file) => {
    const runs = raw.filter((r) => r.file === file);
    const reds = runs.filter((r) => !r.ok);
    return {
      file,
      red: reds.length,
      total: runs.length,
      /** 总耗时 = 该文件全部轮次的实际墙钟之和（并发下单个进程的耗时之和，不是 elapsed） */
      ms: runs.reduce((n, r) => n + r.ms, 0),
      samples: reds.map((r) => `#${r.round} ${r.sample}`).slice(0, 5),
    };
  });
  const redTotal = perFile.reduce((n, f) => n + f.red, 0);
  const ok = redTotal === 0;

  if (opt.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok,
          rounds: opt.rounds,
          par: opt.par,
          files: perFile,
          redTotal,
          runs: raw.length,
          elapsedMs,
          command: `pnpm --filter ${PKG} exec tsx --test <file>`,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    const nameW = Math.max(4, ...perFile.map((f) => f.file.length));
    const head = `${'文件'.padEnd(nameW)}  ${'红/N'.padStart(8)}  ${'耗时'.padStart(10)}  失败样本首行`;
    const lines = [head, '-'.repeat(head.length + 40)];
    for (const f of perFile) {
      lines.push(
        `${f.file.padEnd(nameW)}  ${`${f.red}/${f.total}`.padStart(8)}  ${`${f.ms} ms`.padStart(10)}  ${f.samples[0] ?? '—'}`,
      );
      for (const s of f.samples.slice(1)) lines.push(`${' '.repeat(nameW)}  ${''.padStart(8)}  ${''.padStart(10)}  ${s}`);
    }
    lines.push('');
    lines.push(
      `合计 ${perFile.length} 条文件 × ${opt.rounds} 轮 = ${raw.length} 次执行（并发 ${opt.par}）· 红 ${redTotal} · 墙钟 ${elapsedMs} ms`,
    );
    lines.push(ok ? '全部绿：无失败样本' : '出现过红：把上面的「失败样本首行」连同红/N 一起报，别盲改');
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  process.stderr.write(`[stress] 崩了：${String(e?.stack ?? e)}\n`);
  process.exit(2);
});
