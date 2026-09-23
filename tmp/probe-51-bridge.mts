/**
 * ④ 🎨51漫画「单章目录 0 章」—— 复现**引擎内真实调用路径**：
 *     `java.getString(".btn-read@href", src)`，其中 `src` = `bridgeDom(目录内容)`。
 *
 * 直接调 AnalyzeRule 的规则桥（`env.javaExtra.getString`，即 ruleApi().getString），
 * 用四种 content 形态对照，定位是「求值器认不出内容」还是「规则被切错」。
 *
 * 用法：pnpm exec tsx tmp/probe-51-bridge.mts
 */
import { readFileSync } from 'node:fs';
import { AnalyzeRule } from '../packages/core/src/selector/analyze';
import { createVariableStore } from '../packages/core/src/index';

const html = readFileSync('tmp/51-10944.html', 'utf8');

function makeEnv() {
  const env: Record<string, unknown> = {
    baseUrl: 'https://51acgs.com/comic/10944',
    variables: createVariableStore(),
    javaExtra: {},
  };
  return env;
}

function run(label: string, content: unknown) {
  const env = makeEnv();
  // 构造 AnalyzeRule 时会把 ruleApi() 写进 env.javaExtra（analyze.ts:449）
  const ar = new AnalyzeRule(env as never).setContent(content, env['baseUrl'] as string);
  const api = env['javaExtra'] as Record<string, (r: string, c?: unknown) => unknown>;
  console.log(`\n=== ${label} ===`);
  console.log('  typeof content =', typeof content, '| instanceof String =', content instanceof String);
  try {
    console.log('  ca.syncGetString(".btn-read@href")     →', JSON.stringify(ar.syncGetString('.btn-read@href')));
  } catch (e) {
    console.log('  ca.syncGetString 抛错:', String((e as Error).message).slice(0, 90));
  }
  try {
    console.log('  java.getString(rule, content)          →', JSON.stringify(api['getString']?.('.btn-read@href', content)));
  } catch (e) {
    console.log('  java.getString 抛错:', String((e as Error).message).slice(0, 90));
  }
  try {
    console.log('  java.getString(rule)  [无第二参]        →', JSON.stringify(api['getString']?.('.btn-read@href')));
  } catch (e) {
    console.log('  java.getString(无第二参) 抛错:', String((e as Error).message).slice(0, 90));
  }
}

run('① 原始 HTML 字符串', html);

// ② 近似 bridgeDom(string)：String 包装 + toString 还原（与 strWithJsoup 同形态）
const wrapped = new String(html) as unknown as Record<string, unknown>;
Object.defineProperty(wrapped, 'toString', { value: () => html, writable: true, configurable: true });
Object.defineProperty(wrapped, Symbol.toPrimitive, { value: () => html, writable: true, configurable: true });
run('② String 包装对象（≈bridgeDom）', wrapped);

// ③ 普通对象（带 toString 还原）——验证 asNodes 的 String(v) 路径
run('③ 普通对象 {toString}', { toString: () => html });

// ④ 目录内容若被 parseResponse 变成了别的形态（对照）
run('④ 空字符串', '');
