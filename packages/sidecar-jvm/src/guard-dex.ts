/**
 * `#941` 已脱壳 wexguard DEX → 可加载 JVM jar。
 *
 * 加固壳 `wexshinidie.guard` 解出来的明文 dex 里，R8 省略了「无状态默认构造器」，
 * 并把调用点写成对**祖先类构造器**的 `invoke-direct`（DEX 允许，JVM 不允许）。
 * dex2jar 遇到这种写法会把 `new-instance` 类型误判成 `java/lang/Object`，
 * 表现为 `IncompatibleClassChangeError`（OkHttp 的 X509TrustManager）或
 * `InstantiationError`（抽象类）—— 直接转出来的 jar 不能跑。
 *
 * 这里在 baksmali 产物上做一次**可复现的修复**：
 *   1. 给「被实例化但没有任何 <init>」的类补一个转发构造器；
 *   2. 把这些调用点从祖先构造器改到目标类的构造器；
 *   3. 移除 d2j-smali 写回时不支持的注解（AnnotationDefault / Target / Documented），
 *      但保留 `Retention(RUNTIME)` —— 否则 Gson 读不到 `@SerializedName`；
 *   4. 用 dex2jar 转 jar 后，把 AnnotationDefault 对应的注解类从「原始 dex 直转 jar」
 *      覆盖回来（Gson 会调 `alternate()`，缺默认值会 IncompleteAnnotationException）；
 *   5. 再跑 `GuardJarFix`（ASM）修正接口静态/默认方法引用：
 *      `invoke-static Comparator.comparing` 被 dex2jar 写成 Methodref，JVM 要求
 *      InterfaceMethodref，否则运行期 `IncompatibleClassChangeError`。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';

import { readZip } from '@yuedu/core';
import { createDexTool } from './dex';
import { findJavaBin } from './java-bin';

/** 修复逻辑版本：改算法必须 +1，否则旧 jar 会命中缓存 */
export const GUARD_DEX_VERSION = 2;

export interface GuardDexOptions {
  /** dex2jar 资产目录（与 createDexTool 同一个） */
  assetsDir: string;
  /** 包内 assets 目录（`GuardJarFix.java` 所在）；缺省 `resolve('assets')` */
  sourceDir?: string;
  java?: string;
  javac?: string;
  jar?: string;
  onLog?: (msg: string) => void;
}

export interface GuardDexTool {
  readonly toolDir: string;
  /** 输入含 `classes.dex` 的 jar（脱壳后的 payload） */
  prepare(jarPath: string): Promise<string>;
  prepareDex(dexPath: string): Promise<string>;
  cached(jarPath: string): string | undefined;
}

/** `csp_WexAiReBoGuard` → `com.github.catvod.spider.WexAiReBo`（脱壳 dex 的真实类名） */
export function guardRealClassOf(api: string): string {
  let a = String(api ?? '').trim();
  if (!a) return '';
  if (a.includes('.')) return a;
  if (a.startsWith('csp_')) a = a.slice(4);
  if (a.endsWith('Guard')) a = a.slice(0, -5);
  return `com.github.catvod.spider.${a}`;
}

/** 已脱壳的 payload：有 classes.dex + assets/libwex_v*.so，且没有 wexguard_v*.so */
export function isDecryptedGuardJar(path: string): boolean {
  try {
    const z = readZip(readFileSync(path));
    if (!z.ok) return false;
    const names = z.entries.map((e) => e.name);
    const hasDex = names.some((n) => /^classes\d*\.dex$/i.test(n));
    const hasLibwex = names.some((n) => /^assets\/libwex_v\d+\.so$/i.test(n));
    const hasGuardSo = names.some((n) => /^assets\/wexguard_v\d+\.so$/i.test(n));
    return hasDex && hasLibwex && !hasGuardSo;
  } catch {
    return false;
  }
}

function sha(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 20);
}

function walkSmali(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.smali')) out.push(p);
    }
  };
  walk(root);
  return out;
}

/** 参数描述符占用的寄存器字数（long/double = 2） */
function paramWords(desc: string): number {
  let i = 0;
  let n = 0;
  while (i < desc.length) {
    const c = desc[i]!;
    if (c === '[') {
      while (i < desc.length && desc[i] === '[') i++;
      if (desc[i] === 'L') {
        while (i < desc.length && desc[i] !== ';') i++;
        i++;
      } else i++;
      n += 1;
    } else if (c === 'J' || c === 'D') {
      n += 2;
      i++;
    } else if (c === 'L') {
      while (i < desc.length && desc[i] !== ';') i++;
      i++;
      n += 1;
    } else {
      n += 1;
      i++;
    }
  }
  return n;
}

function ctorBody(sup: string, desc: string): string {
  const w = 1 + paramWords(desc);
  const invoke = w <= 5
    ? `    invoke-direct {${Array.from({ length: w }, (_, k) => `p${k}`).join(', ')}}, ${sup}-><init>(${desc})V`
    : `    invoke-direct/range {p0 .. p${w - 1}}, ${sup}-><init>(${desc})V`;
  return `.method public constructor <init>(${desc})V\n    .registers ${w}\n${invoke}\n    return-void\n.end method\n`;
}

interface ClassInfo {
  sup: string;
  ctors: Set<string>;
  iface: boolean;
  path: string;
  hasAnnotationDefault: boolean;
}

const NEW_INST = /^(\s*)new-instance\s+([vp]\d+),\s*(L[^;]+;)\s*$/;
const INVOKE_CTOR = /^(\s*)invoke-direct(?:\/range)?\s+\{\s*([vp]\d+)(?:\s*(?:,\s*[vp]\d+|\.\.\s*[vp]\d+))*\s*\},\s*(L[^;]+;)-><init>\((.*?)\)V\s*$/;

function isRedef(line: string, reg: string): boolean {
  return new RegExp(
    `^\\s*(?:move[a-z0-9-]*|move-result[a-z-]*|const[a-z0-9-]*|iget[a-z0-9-]*|sget[a-z0-9-]*|aget[a-z0-9-]*|array-length|instance-of|check-cast|new-array|filled-new-array|unop[a-z0-9-]*|binop[a-z0-9-]*|cmp[a-z0-9-]*)\\s+${reg}\\b`,
  ).test(line);
}

/** 去掉 d2j-smali 写回不支持的注解块；保留 Retention，保证 Gson 仍能看到 SerializedName */
function stripAnnotations(text: string): { text: string; strippedDefault: boolean } {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let skip = false;
  let strippedDefault = false;
  for (const ln of lines) {
    const s = ln.trim();
    if (!skip && s === '.annotation system Ldalvik/annotation/AnnotationDefault;') {
      skip = true;
      strippedDefault = true;
      continue;
    }
    if (!skip && (s === '.annotation runtime Ljava/lang/annotation/Target;'
      || s === '.annotation runtime Ljava/lang/annotation/Documented;')) {
      skip = true;
      continue;
    }
    if (skip) {
      if (s === '.end annotation') skip = false;
      continue;
    }
    out.push(ln);
  }
  return { text: out.join('\n') + '\n', strippedDefault };
}

function repairSmali(smaliDir: string): string[] {
  const files = walkSmali(smaliDir);
  const classes = new Map<string, ClassInfo>();
  for (const p of files) {
    const text = readFileSync(p, 'utf8');
    const cm = /^\.class\s+(.*)$/m.exec(text);
    const dm = cm ? /(L[^;]+;)\s*$/.exec(cm[1]!) : null;
    if (!dm) continue;
    const desc = dm[1]!;
    const sm = /^\.super\s+(L[^;]+;)/m.exec(text);
    const ctors = new Set<string>();
    for (const m of text.matchAll(/^\.method\s+[^\n]*?constructor\s+<init>\((.*?)\)V/gm)) ctors.add(m[1] ?? '');
    classes.set(desc, {
      sup: sm ? sm[1]! : '',
      ctors,
      iface: /\.class\s+.*\binterface\b/.test(cm![1]!),
      path: p,
      hasAnnotationDefault: text.includes('.annotation system Ldalvik/annotation/AnnotationDefault;'),
    });
  }

  // pass 1：找「new-instance 的类型 ≠ 实际调用的 <init> 所有者」
  const rewrites = new Map<string, { line: number; from: string; to: string }[]>();
  const needed = new Map<string, Set<string>>();
  for (const p of files) {
    const lines = readFileSync(p, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = NEW_INST.exec(lines[i]!);
      if (!m) continue;
      const reg = m[2]!;
      const cls = m[3]!;
      const info = classes.get(cls);
      if (!info || info.iface) continue;
      for (let j = i + 1; j < Math.min(i + 300, lines.length); j++) {
        const raw = lines[j]!;
        const im = INVOKE_CTOR.exec(raw);
        if (im) {
          const ireg = im[2]!;
          const sup = im[3]!;
          const desc = im[4]!;
          if (ireg !== reg) continue;
          if (sup !== cls) {
            if (!needed.has(cls)) needed.set(cls, new Set());
            needed.get(cls)!.add(`${sup}\u0000${desc}`);
            if (!rewrites.has(p)) rewrites.set(p, []);
            rewrites.get(p)!.push({
              line: j,
              from: `${sup}-><init>(${desc})V`,
              to: `${cls}-><init>(${desc})V`,
            });
          }
          break;
        }
        if (NEW_INST.test(raw) || isRedef(raw, reg)) break;
      }
    }
  }

  // pass 2：改写调用点
  for (const [p, items] of rewrites) {
    const lines = readFileSync(p, 'utf8').split(/\r?\n/);
    for (const it of items) lines[it.line] = lines[it.line]!.replace(it.from, it.to);
    writeFileSync(p, lines.join('\n') + '\n');
  }

  // pass 3：给目标类补构造器（只补到各自的类文件，不能补到调用方）
  for (const [cls, reqs] of needed) {
    const info = classes.get(cls);
    if (!info) continue;
    let text = readFileSync(info.path, 'utf8');
    let add = '';
    for (const key of [...reqs].sort()) {
      const [sup, desc] = key.split('\u0000') as [string, string];
      if (info.ctors.has(desc)) continue;
      if (new RegExp(`^\\.method\\s+[^\\n]*?constructor\\s+<init>\\(${desc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)V`, 'm').test(text)) continue;
      add += ctorBody(sup, desc) + '\n';
      info.ctors.add(desc);
    }
    if (add) {
      const idx = text.indexOf('\n.method ');
      text = idx < 0 ? `${text.trimEnd()}\n\n${add}` : `${text.slice(0, idx + 1)}${add}${text.slice(idx + 1)}`;
      writeFileSync(info.path, text);
    }
  }

  // 去掉不支持的注解；记录需要从 raw jar 覆盖回来的类
  const restore: string[] = [];
  for (const [desc, info] of classes) {
    const text = readFileSync(info.path, 'utf8');
    const r = stripAnnotations(text);
    if (r.text !== text) writeFileSync(info.path, r.text);
    if (info.hasAnnotationDefault) {
      restore.push(`${desc.slice(1, -1)}.class`);
    }
  }
  return restore;
}

export function createGuardDexTool(opts: GuardDexOptions): GuardDexTool {
  const assetsDir = resolve(opts.assetsDir);
  const cacheRoot = join(assetsDir, 'guard-dex', `v${GUARD_DEX_VERSION}`);
  const java = findJavaBin('java', opts.java);
  const javac = findJavaBin('javac', opts.javac);
  const jar = findJavaBin('jar', opts.jar);
  const dexTool = createDexTool({ assetsDir, java, ...(opts.onLog ? { onLog: opts.onLog } : {}) });
  const log = (m: string): void => opts.onLog?.(m);
  const sourceFile = join(resolve(opts.sourceDir ?? 'assets'), 'GuardJarFix.java');
  let fixerPromise: Promise<string> | undefined;

  /** 编译并缓存 `GuardJarFix`（改源码后按内容哈希自动重编） */
  const ensureFixer = (): Promise<string> => {
    if (fixerPromise) return fixerPromise;
    fixerPromise = (async () => {
      if (!existsSync(sourceFile)) throw new Error(`找不到 GuardJarFix.java：${sourceFile}`);
      const src = readFileSync(sourceFile);
      const dir = join(assetsDir, 'guard-dex', 'tools', sha(src));
      const stamp = join(dir, '.compiled');
      if (existsSync(stamp)) return dir;
      mkdirSync(dir, { recursive: true });
      const toolDir = await dexTool.ensure();
      execFileSync(javac, ['-encoding', 'UTF-8', '-cp', join(toolDir, 'lib', '*'), '-d', dir, sourceFile], {
        stdio: 'pipe',
        timeout: 120_000,
      });
      writeFileSync(stamp, sha(src));
      return dir;
    })().catch((e) => {
      fixerPromise = undefined; // 失败允许重试
      throw e;
    });
    return fixerPromise;
  };

  const cached = (jarPath: string): string | undefined => {
    try {
      const dex = readZip(readFileSync(jarPath)).entries.find((e) => /^classes\d*\.dex$/i.test(e.name))?.data;
      if (!dex) return undefined;
      const out = join(cacheRoot, sha(dex), 'classes.jar');
      return existsSync(out) ? out : undefined;
    } catch {
      return undefined;
    }
  };

  const run = (args: string[]): void => {
    execFileSync(java, args, { stdio: 'pipe', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  };

  const prepareDex = async (dexPath: string): Promise<string> => {
    const dexBuf = readFileSync(dexPath);
    const key = sha(dexBuf);
    const work = join(cacheRoot, key);
    const outJar = join(work, 'classes.jar');
    if (existsSync(outJar)) return outJar;
    mkdirSync(work, { recursive: true });

    const toolDir = await dexTool.ensure();
    const cp = join(toolDir, 'lib', '*');
    const srcDex = join(work, 'classes.dex');
    if (!existsSync(srcDex) || statSync(srcDex).size !== dexBuf.length) writeFileSync(srcDex, dexBuf);

    const rawJar = join(work, 'raw.jar');
    const smaliDir = join(work, 'smali');
    const fixedDex = join(work, 'classes.fixed.dex');
    const fixedJar = join(work, 'fixed.jar');
    const patchedJar = join(work, 'fixed.patched.jar');

    log(`[guard-dex] dex ${dexBuf.length}B → ${work}`);
    if (!existsSync(rawJar)) {
      run(['-cp', cp, 'com.googlecode.dex2jar.tools.Dex2jarCmd', '-f', '-o', rawJar, srcDex]);
    }
    // 上一次可能崩在修复中途：smali 已被改写，必须重新 baksmali，不能复用
    if (existsSync(smaliDir)) rmSync(smaliDir, { recursive: true, force: true });
    run(['-cp', cp, 'com.googlecode.d2j.smali.BaksmaliCmd', '--force', srcDex, '-o', smaliDir]);
    const restore = repairSmali(smaliDir);
    run(['-cp', cp, 'com.googlecode.d2j.smali.SmaliCmd', smaliDir, '-o', fixedDex]);
    run(['-cp', cp, 'com.googlecode.dex2jar.tools.Dex2jarCmd', '-f', '-o', fixedJar, fixedDex]);

    // 接口静态/默认方法的常量池归属修正（Comparator.comparing 等），见文件头第 5 条
    const fixerDir = await ensureFixer();
    rmSync(patchedJar, { force: true });
    const fixOut = execFileSync(
      java,
      ['-cp', [fixerDir, join(toolDir, 'lib', '*')].join(delimiter), 'GuardJarFix', fixedJar, patchedJar],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
    );
    log(`[guard-dex] 接口方法归属修正：${String(fixOut).trim()}`);

    // 注解类用 raw jar 覆盖：保留 AnnotationDefault（Gson SerializedName.alternate 等）。
    // 用「解包到 staging → 覆盖 → jar cf」而不是 `jar uf`：Windows 上 -C + 多条目
    // 偶发「找不到文件」，重建最稳。
    const tmp = `${outJar}.tmp`;
    if (restore.length) {
      const raw = readZip(readFileSync(rawJar));
      const staging = join(work, 'staging');
      rmSync(staging, { recursive: true, force: true });
      mkdirSync(staging, { recursive: true });
      const fixed = readZip(readFileSync(patchedJar));
      if (!fixed.ok) throw new Error(`修复后 jar 解包失败：${fixed.reason}`);
      for (const e of fixed.entries) {
        const target = join(staging, e.name);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, e.data);
      }
      let restored = 0;
      for (const name of restore) {
        const e = raw.ok ? raw.entries.find((x) => x.name === name) : undefined;
        if (!e) continue;
        const target = join(staging, name);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, e.data);
        restored += 1;
      }
      rmSync(tmp, { force: true });
      execFileSync(jar, ['cf', tmp, '-C', staging, '.'], { stdio: 'pipe' });
      copyFileSync(tmp, outJar);
      rmSync(tmp, { force: true });
      log(`[guard-dex] 覆盖注解类 ${restored} 个`);
    } else {
      copyFileSync(patchedJar, outJar);
    }
    return outJar;
  };

  return {
    get toolDir() { return dexTool.toolDir; },
    cached,
    prepareDex,
    async prepare(jarPath: string) {
      const hit = cached(jarPath);
      if (hit) return hit;
      const z = readZip(readFileSync(resolve(jarPath)));
      const entry = z.ok ? z.entries.find((e) => /^classes\d*\.dex$/i.test(e.name)) : undefined;
      if (!entry) throw new Error(`脱壳 jar 里没有 classes.dex：${jarPath}`);
      const tmpDex = join(cacheRoot, `${sha(entry.data)}.dex`);
      mkdirSync(cacheRoot, { recursive: true });
      if (!existsSync(tmpDex)) writeFileSync(tmpDex, entry.data);
      return prepareDex(tmpDex);
    },
  };
}
