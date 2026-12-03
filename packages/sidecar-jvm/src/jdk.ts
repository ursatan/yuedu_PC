/**
 * JDK 探测（`#891` 打包约束的一半）
 *
 * ## 为什么需要
 * jar 路线要在运行时**编译** `SpiderRunner.java` 与桩（`javac`），所以用户机器必须装 **JDK**，
 * 不是 JRE。缺的时候现状是一句 `spawnSync javac ENOENT`——既不好看也不好懂，
 * 用户以为「源坏了」。这里提前探测并给出可执行的指引。
 *
 * ## 为什么要缓存
 * 探测要起子进程（`javac -version` 约 100~400ms）。第一个 jar 源就会触发，
 * 多仓展开时几十条源会重复问，缓存一次即可；失败结果**也缓存**（同一进程内环境不会变），
 * 需要重试时用 `force`。
 */
import { execFileSync } from 'node:child_process';

import { findJavaBin } from './index';

export interface JdkProbe {
  ok: boolean;
  java: string;
  javac: string;
  jar: string;
  /** `javac -version` 的首行（如 `javac 25.0.5`） */
  version?: string;
  /** 失败原因（给用户看的原文） */
  reason?: string;
}

let cached: JdkProbe | undefined;

/** 探测 JDK 是否可用（缓存；`force` 强制重新探测） */
export function probeJdk(opts: { java?: string; javac?: string; force?: boolean } = {}): JdkProbe {
  if (cached && !opts.force) return cached;

  const java = findJavaBin('java', opts.java);
  const javac = findJavaBin('javac', opts.javac);
  const jar = findJavaBin('jar');
  const fail = (reason: string): JdkProbe => {
    cached = { ok: false, java, javac, jar, reason };
    return cached;
  };

  try {
    const out = execFileSync(javac, ['-version'], { stdio: 'pipe', timeout: 8_000, encoding: 'utf8' });
    // javac 的版本信息走 **stderr**（1.8 之后也是如此），execFileSync 的返回值里可能是空串
    const version = String(out ?? '').trim();
    cached = { ok: true, java, javac, jar, ...(version ? { version } : {}) };
    return cached;
  } catch (e) {
    const err = e as { code?: string; stderr?: Buffer | string; message?: string };
    if (err.code === 'ENOENT') {
      return fail(
        '未找到 javac：jar 源需要在运行时编译适配层，请安装 JDK 17+（仅装 JRE 不够），'
        + '并把 JAVA_HOME 指向 JDK 目录，或把 bin 加进 PATH',
      );
    }
    const stderr = err.stderr ? String(err.stderr).trim().slice(0, 200) : '';
    return fail(`javac 不可用：${stderr || err.message || '未知错误'}`);
  }
}

/** 测试用：清掉缓存 */
export function __resetJdkProbeForTest(): void {
  cached = undefined;
}
