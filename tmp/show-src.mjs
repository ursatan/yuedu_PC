import fs from 'node:fs';
const file = process.argv[2];
const keys = process.argv.slice(3);
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const k of keys) {
  const v = raw[k];
  console.log(`\n===== ${k} =====`);
  console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
}
