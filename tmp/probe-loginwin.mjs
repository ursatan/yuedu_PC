const API = 'http://127.0.0.1:3000';
const all = (await (await fetch(API + '/api/sources?kind=legado')).json()).sources;
const src = all.find((s) => (s.name || '').includes('腾讯漫画'));
const id = encodeURIComponent(src.id);
console.log('源:', src.name, '| id:', src.id);

const cnt = () => {
  const { execSync } = require('node:child_process');
  try { return execSync('tasklist /FI "IMAGENAME eq chrome.exe" /NH', { stdio: ['ignore','pipe','ignore'] }).toString().split('\n').filter(l=>l.includes('chrome.exe')).length; } catch { return -1; }
};
