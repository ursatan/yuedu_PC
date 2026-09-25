/**
 * webp 解码验证（合成样本 + 可选真实样本）。
 * 用法：pnpm exec tsx tmp/probe-webp.mts
 */
import { readFileSync, existsSync } from 'node:fs';
import { decodeWebp } from '../packages/core/src/selector/webp';

const samples: Array<{ name: string; path: string; expect?: [number, number] }> = [
  { name: '合成样本（仓库 fixture，VP8X+有损VP8）', path: 'packages/core/src/__tests__/fixtures/sample.webp', expect: [64, 120] },
  { name: '真实样本（禁漫天堂，216KB 有损 webp）', path: 'tmp/jm-raw.webp', expect: [1280, 1790] },
];

for (const s of samples) {
  if (!existsSync(s.path)) {
    console.log(`- 跳过 ${s.name}（文件不存在）`);
    continue;
  }
  const b = readFileSync(s.path);
  const t0 = Date.now();
  try {
    const img = decodeWebp(new Uint8Array(b));
    const ms = Date.now() - t0;
    const okLen = img.data.length === img.width * img.height * 4;
    const okSize = !s.expect || (img.width === s.expect[0] && img.height === s.expect[1]);
    console.log(`✓ ${s.name}`);
    console.log(`  输入 ${b.length} 字节 → ${img.width}x${img.height}，RGBA ${img.data.length} 字节，耗时 ${ms}ms`);
    console.log(`  长度自洽=${okLen} 尺寸符合预期=${okSize} ${okLen && okSize ? '✅' : '❌'}`);
  } catch (e) {
    console.log(`✗ ${s.name} → ${String(e instanceof Error ? e.message : e)}`);
  }
}

// 反向：非法数据必须抛错（不得静默）
try {
  const fake = new Uint8Array(24);
  fake.set([0x52, 0x49, 0x46, 0x46], 0);
  fake.set([0x57, 0x45, 0x42, 0x50], 8);
  decodeWebp(fake);
  console.log('❌ 非法 webp 竟然没抛错');
} catch (e) {
  console.log(`✓ 非法 webp 抛错（带原因）：${String(e instanceof Error ? e.message : e).slice(0, 80)}`);
}
