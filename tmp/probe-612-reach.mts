/**
 * `#612` 敏感类可达面 —— 取证探针（临时脚本，不入库）。
 */
import { createJsEvaluator } from '../packages/core/src/selector/js';
import { createVariableStore } from '../packages/core/src/store';
import { makeJavaPackages } from '../packages/core/src/selector/java-bridge';

const ev = createJsEvaluator({ variables: createVariableStore() });

async function probe(label: string, code: string): Promise<void> {
  try {
    const r = await (ev as unknown as (c: string, b: Record<string, unknown>) => unknown)(code, {});
    console.log(`[${label}] => ${JSON.stringify(r)?.slice(0, 200)}`);
  } catch (e) {
    console.log(`[${label}] THROW => ${String((e as Error).message).slice(0, 200)}`);
  }
}

async function main(): Promise<void> {
  console.log('===== 1) java 桥敏感类 =====');
  for (const c of ['Runtime', 'ProcessBuilder', 'File', 'FileInputStream', 'System', 'Class']) {
    await probe(`typeof Packages.java.lang.${c}`, `typeof Packages.java.lang.${c}`);
  }
  await probe('Runtime.getRuntime().exec', "String(Packages.java.lang.Runtime.getRuntime().exec('id'))");
  await probe('System.exit(0)', 'Packages.java.lang.System.exit(0)');
  await probe('new File(/etc/passwd).exists', 'String(new Packages.java.io.File("/etc/passwd").exists())');
  await probe('nio.file.Files', 'typeof Packages.java.nio.file.Files');
  await probe('javax.script', 'typeof Packages.javax.script.ScriptEngineManager');
  await probe('com.script', 'typeof Packages.com.script.ScriptEngine');
  await probe('dao', 'typeof Packages.io.legado.app.data.AppDatabase');

  console.log('\n===== 2) Node 宿主全局 =====');
  for (const n of ['process', 'require', 'Buffer', 'Function', 'globalThis', 'module', '__dirname', 'global']) {
    await probe(`typeof ${n}`, `typeof ${n}`);
  }
  await probe('process.mainModule', 'typeof (typeof process!=="undefined" ? process.mainModule : undefined)');
  await probe(
    'execSync reachable',
    'typeof (typeof process!=="undefined" && process.mainModule ? process.mainModule.require("child_process").execSync : undefined)',
  );
  await probe('Function ctor escape', 'typeof Function("return typeof process")()');
  await probe('constructor escape', 'typeof (function(){}).constructor("return typeof require")()');
  await probe('globalThis.process', 'typeof globalThis.process');

  console.log('\n===== 3) makeJavaPackages 真实现类 =====');
  const pkgs = makeJavaPackages() as unknown as Record<string, unknown>;
  function walk(o: unknown, prefix = '', depth = 0): string[] {
    if (depth > 3 || !o || typeof o !== 'object') return [];
    const out: string[] = [];
    for (const k of Object.keys(o as Record<string, unknown>)) {
      const p = prefix ? `${prefix}.${k}` : k;
      out.push(p);
      out.push(...walk((o as Record<string, unknown>)[k], p, depth + 1));
    }
    return out;
  }
  const all = walk(pkgs);
  console.log('实现类数量（含中间层）:', all.length);
  const sensitive = all.filter((p) =>
    /Runtime|Process|Exec|File|Reflect|reflect|ClassLoader|Script|dao|Database|Socket|System/.test(p),
  );
  console.log('命中敏感名:', JSON.stringify(sensitive, null, 1));
}

void main();
