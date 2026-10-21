// 临时实例验证：次元小镇（cookie harvest 修复）
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const PORT = 3401;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), 'yuedu344-'));
cpSync('data', dataDir, { recursive: true });
const proc = spawn(process.execPath, ['apps/desktop/server-bundle.mjs'], {
  env: { ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: dataDir, YUEDU_KV_FILE: join(dataDir, 'kv.json'), YUEDU_BOOK_DIR: join(dataDir, 'sources', 'book-482'), YUEDU_CMS_DIR: 'F:/yuedu_PC/apps/server/sources/cms', NODE_OPTIONS: '--no-network-family-autoselection' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = ''; proc.stdout.on('data', d => out += d); proc.stderr.on('data', d => out += d);
async function ready() { for (let i=0;i<40;i++){ try{ const r=await fetch(`${BASE}/api/engines`,{signal:AbortSignal.timeout(800)}); if(r.ok)return true; }catch{} await new Promise(r=>setTimeout(r,500)); } return false; }
try {
  if (!(await ready())) { console.log('未就绪'); console.log(out.slice(-800)); process.exit(1); }
  const r = await (await fetch(`${BASE}/api/run`, { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ sourceId:'https___dimtown.com_', action:'category', filters:{explore:'https://dimtown.com/vip-illustration/page/{{page}}'}, page:1 }) })).json();
  console.log('次元小镇 category: items=', r.items?.length, 'err=', r.error ?? '(无)');
  if (r.items?.length) console.log('  首条:', JSON.stringify(r.items[0].title));
  console.log('  err detail:', r.detail?.input ?? '');
} catch (e) { console.log('中断:', e.message); } finally { proc.kill(); }
