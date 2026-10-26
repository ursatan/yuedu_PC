import fs from 'node:fs';
import { needsJavaBridgeL1 } from '../packages/core/src/selector/java-bridge';
const lib = fs.readFileSync('tmp/jslib636/jsLib.js', 'utf8') + '\n' + fs.readFileSync('tmp/jslib636/common.js', 'utf8');
console.log('lib 强制L1?', needsJavaBridgeL1(lib));
const code = `eval(String(Reload('https://qyyuapi.com/sy/js/包子漫画/searchUrl.js')));`;
console.log('code 强制L1?', needsJavaBridgeL1(code));
