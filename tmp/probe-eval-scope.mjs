/**
 * ③ 独阅读网根因验证：**`eval(src)` 里的函数声明，能否被同一函数体内的后续语句看见？**
 *
 * 源 jsLib 的 `URL()` 里写了：
 *   eval(String(source.loginUrl));   // 定义 function login(){…}
 *   login.call(this);                 // 同一函数体内调用
 *
 * 本探针只回答「V8 语义」，不掺杂任何引擎代码 —— 避免用引擎的缺陷解释引擎的缺陷。
 * 三种包裹方式都试：slopy `new Function` / strict `new Function` / 模块顶层。
 */
const LOGIN_SRC = 'function login(){ return 7 }';

// A: 与引擎一致 —— new Function 体内定义 URL，体内 direct eval
const libA = 'function URL(p){ const s = globalThis.__LU; eval(String(s)); return typeof login; }';
const fnA = new Function(libA + '; return eval(String(URL(1)));');
globalThis.__LU = LOGIN_SRC;
console.log('A sloppy new Function →', (() => { try { return fnA.call(globalThis); } catch (e) { return `抛错: ${e.message}`; } })());

// B: strict 变体（若 lib 自带 "use strict" 就会走这条）
const fnB = new Function('"use strict";' + libA + '; return eval(String(URL(1)));');
console.log('B strict new Function →', (() => { try { return fnB.call(globalThis); } catch (e) { return `抛错: ${e.message}`; } })());

// C: 能否调用（不只 typeof）
const libC = 'function URL(p){ const s = globalThis.__LU; eval(String(s)); return String(login.call({ __ok: 1 })); }';
globalThis.__LU2 = LOGIN_SRC;
globalThis.__LU = LOGIN_SRC;
const fnC = new Function(libC + '; return eval(String(URL(1)));');
console.log('C 能否真的 call →', (() => { try { return fnC.call(globalThis); } catch (e) { return `抛错: ${e.message}`; } })());

// D: 关键 —— eval 的**入参不是字符串字面量**时（源里正是 String(source.loginUrl)），是否退化？
const libD = 'function URL(p){ const s = String(globalThis.__LUVAR); eval(s); return String(login.call({})); }';
globalThis.__LUVAR = LOGIN_SRC;
const fnD = new Function(libD + '; return eval(String(URL(1)));');
console.log('D 入参为变量 →', (() => { try { return fnD.call(globalThis); } catch (e) { return `抛错: ${e.message}`; } })());
