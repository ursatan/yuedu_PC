/**
 * R78（D-13 第二档 S2）：`java` 桩的**工厂版**（真 TS）——模板里最大的一块（612 行）。
 *
 * ## 三条不变量（改这里先读，任一条破了都会在真机上演成「整个 worker 报废」）
 * ① **每次求值一份**：`ruleState` / `localVars` / `bindings` / `getFull` 都是 `runEval` 的局部状态，
 *    由装配行**逐次注入**；本工厂内不许把它们缓存成模块级常量（否则 `java.setContent` 跨请求串味）。
 * ② **禁用裸 `Proxy`**：`util` 那一层也必须用 `deps.hostProxy`（模块加载期捕获的原生 Proxy）。
 *    实测（#624 / R68）：非 vm 模式下源脚本写 `var Proxy = "1,2,3"` 会污染求值全局，裸 `new Proxy`
 *    直接抛 `Proxy is not a constructor` ⇒ worker 整个报废。
 * ③ **方法面逐字不变**：`Object.keys(java)` 迁移前后必须完全相同（含 `util`），因为源脚本会
 *    `typeof java.ajax === 'function'` 做特性探测（ajaxTestAll 一类的分支就是靠它）。
 *
 * ## 依赖为什么这么多（11 个顶层 + 5 个局部）
 * `java` 桩是整条链路的汇合点：HTTP（`httpRpcSpec`）、规则桥（`rpc('rule')`）、加解密
 * （`symCrypto` / `createAsymmetricCrypto` / `createSign`）、文件与 zip、字体反爬、简繁转换、
 * 渲染通道，全在这里。R70 已把加解密小助手搬进 `legacy-helpers.ts`，所以这里只需**注入名字**，
 * 不再抄第二份实现（铁律：同一判据只留一处）。
 *
 * ## 与宿主 L1 的关系
 * `selector/js.ts` 的 `makeJavaStub` 是宿主版（同步、直接拿 Store）。两边必须逐条同语义；
 * 差异只允许出现在「worker 无 UI」的那几条（`toast` / `startBrowser` / `getVerificationCode` 等回宿主）。
 * 契约锁见 `docs/ref/R71-d13-second-tier-design.md` §6（D8）。
 */
import type { KeyObject } from 'node:crypto';
import type { JavaStub, JavaStubDeps } from './worker-types';

/** 由模板提供（函数声明提升 ⇒ 装配行写在哪里都能调用） */
function createWorkerJavaStub(deps: JavaStubDeps): JavaStub {
  // —— 顶层依赖（模块级、无状态）——
  const rpc = deps.rpc;
  const rpcNoWait = deps.rpcNoWait;
  const httpRpcSpec = deps.httpRpcSpec;
  const strResponse = deps.strResponse;
  const symCrypto = deps.symCrypto;
  const symIv = deps.symIv;
  const b64Bytes = deps.b64Bytes;
  const digestAlgoName = deps.digestAlgoName;
  const toKeyBytes = deps.toKeyBytes;
  const signCharset = deps.signCharset;
  const readSignKey = deps.readSignKey;
  const wrapPkcs1Private = deps.wrapPkcs1Private;
  const wrapPkcs1Public = deps.wrapPkcs1Public;
  const timeFmt = deps.timeFmt;
  const redact = deps.redact;
  const jsoupNs = deps.jsoup;
  const attachJsonMap = deps.attachJsonMap;
  const jsonPathGetLocal = deps.jsonPathGetLocal;
  const hostProxy = deps.hostProxy;
  const { createHash, createHmac, createSign, verify, createPrivateKey, createPublicKey, privateDecrypt, publicDecrypt, privateEncrypt, publicEncrypt } = deps.crypto;
  // —— 每次求值一份的局部状态（由装配行注入，本工厂不缓存）——
  const ruleState = deps.ruleState;
  const localVars = deps.localVars;
  const bindings = deps.bindings;
  const getFull = deps.getFull;
  const diagSrc = deps.diagSrc;
  const diagSeen = deps.diagSeen;
  const javaProbe = deps.javaProbe;

  const impl: Record<PropertyKey, unknown> = {
    log: (...a: unknown[]) => console.log('[sandbox-js]', ...a.map((x) => redact(String(x)))),
    // java.toast / java.longToast → 宿主（引擎侧收集后回传前端）
    // 用**同步** rpc 而不是 rpcNoWait：把消息交到宿主是让调用方拿到 toast 的前提，
    // 而 rpcNoWait 是「发完就走」，宿主处理发生在下一个事件循环 tick ——
    // 若引擎已返回、宿主已把结果发走，尾部 toast 就丢了（这正是旧实现的缺陷形状）。
    // 空文本在 worker 内挡掉（源脚本常 toast 一个可能为空的变量）：省一次 RPC 往返。
    toast: (m: unknown) => { var s = String(m == null ? '' : m).trim(); if (s) rpc('toast', { msg: s, long: false }); return ''; },
    longToast: (m: unknown) => { var s = String(m == null ? '' : m).trim(); if (s) rpc('toast', { msg: s, long: true }); return ''; },
    base64Encode: (s: unknown) => Buffer.from(String(s), 'utf-8').toString('base64'),
    base64Decode: (s: unknown) => Buffer.from(String(s), 'base64').toString('utf-8'),
    md5Encode: (s: unknown) => createHash('md5').update(String(s)).digest('hex'),
    // #361：与 L1（selector/js.ts 的 java 桩）**同一语义** —— 上游 MD5Utils.md5Encode16
    // = md5Encode(str).substring(8, 24)。两处需同步维护。
    md5Encode16: (s: unknown) => createHash('md5').update(String(s)).digest('hex').slice(8, 24),
    sha1Encode: (s: unknown) => createHash('sha1').update(String(s)).digest('hex'),
    string: (s: unknown) => String(s),
    // #1040 java.toURL：与 L1（selector/js.ts 的 toUrlStrict）**同一语义** —— 返回 WHATWG URL
    // （语料只用 .origin 拼同源地址），非法/空地址抛错而不是给空串（空串会让 .origin 变 undefined）。
    toURL: (u: unknown) => {
      var s = String(u == null ? '' : u).trim();
      if (!s) throw new Error('java.toURL: 空地址');
      return new URL(s.indexOf('//') === 0 ? 'https:' + s : s);
    },
    // #1040 java.sleep：阻塞本 worker 线程（Atomics.wait 不烧 CPU），封顶 5s；
    // 与 L1 同一语义（见 js.ts 的 sleepSync）。
    sleep: (ms: unknown) => {
      var n = Math.min(5000, Math.max(0, Math.floor(Number(ms) || 0)));
      if (n > 0) {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n); } catch (e) { /* 无 SharedArrayBuffer 就退化为不睡 */ }
      }
      return undefined;
    },
    put: (k: unknown, v: unknown) => {
      // 本脚本内可见 + 回流宿主（= L1 的 java.put：写本地并持久化到按源变量）
      localVars.set(String(k), String(v));
      try { rpc('javaVarPut', { k: String(k), v: String(v) }); } catch (e) { /* 宿主不可达：本脚本内仍可见 */ }
      return v;
    },
    get: (...a: unknown[]) => {
      // 双语义：java.get(url, headers) → HTTP；java.get(key) → 取变量（对齐宿主）
      // #387c：HTTP 分支不跟随重定向（上游 java.get = followRedirects(false)）
      if (a.length >= 2 || /^https?:\/\//i.test(String(a[0] ?? ''))) return httpRpcSpec(a[0], { headers: a[1], noRedirect: true });
      var k = String(a[0]);
      var local = localVars.get(k);
      if (local !== undefined && local !== '') return local;
      // 回落到宿主变量表 / 按源持久变量（跨阶段可读）——不回落则 worker 路由的规则读不到
      // 上一阶段 java.put 的键（如七猫系 headers），表现为「请求不带签名字段」的静默失败
      try { return rpc('javaVarGet', { k: k }) || ''; } catch (e) { return ''; }
    },
    /**
     * 'java.setContent / getElements / getElement / getStringList' —— **规则桥**（#108）。
     *
     * 旧实现在 worker 里**这四个方法都不存在** ⇒ 落到 java Proxy 的「未实现 → 返回空串」兜底 ⇒
     * 静默失效（用户可见症状：🎨快看漫画「详情通了但目录 0 章」）。当时的对策是
     * 'JAVA_RULE_API_RE' 把用这四个 API 的脚本**强制留 L1**，代价是其中 18 个同时用
     * 'java.ajax' 的源也跟着回 L1 —— 而 L1 的 java.ajax 用 execFileSync **同步阻塞进程**。
     *
     * 现在改成与 '__yueduJsoup' 同一模式：**求值仍回宿主**（那边才有 jsdom 与 AnalyzeRule），
     * 返回值是可序列化描述符，再用 'jsoup.list' 在 worker 内重建出「带 jsoup 方法的活列表」
     * ⇒ 脚本后续 '.select()/.attr()/.toArray()' 照常可用（只回一次性快照会让 '.select()' 失效，
     * 那是另一种静默失败）。
     */
    setContent: (content: unknown) => {
      ruleState.content = content == null ? '' : String(content);
      return content;
    },
    getStringList: (rule: unknown, mContent?: unknown) => {
      var c = mContent === undefined || mContent === null ? ruleState.content : String(mContent);
      return rpc('rule', { op: 'strings', rule: String(rule == null ? '' : rule), content: String(c) }) || [];
    },
    getElements: (rule: unknown, mContent?: unknown) => {
      var c = mContent === undefined || mContent === null ? ruleState.content : String(mContent);
      var r = rpc('rule', { op: 'elements', rule: String(rule == null ? '' : rule), content: String(c) }) as { kind?: string; list?: unknown[] };
      /**
       * [#406] 宿主判定为「Json 段的纯值列表」（点路径通配，如 data 数组）⇒ **原样给回 JSON 数组**，
       * 不再套 jsoup 元素包装。原因（实测 🎨快看漫画：同一份源 L1=176 章、worker=0 章）：
       *   ① 包装的字段是 outerHTML = JSON.stringify(x) ⇒ 脚本/引擎取不到 title 字段；
       *   ② 包装元素带**可枚举函数**（html/text/attr/select…）⇒ structuredClone 失败
       *      ⇒ __yueduSendable 退化成 String(v) ⇒ 整表被 join 成 1 个字符串。
       * 与 L1 的 java.getElements 语义一致：JSON 列表给的就是 JSON 值本身。
       * 方法挂载走 __yueduAttachJsonMap（非枚举 ⇒ 可克隆），与 java.getElement 的纯值分支同路。
       */
      if (r && r.kind === 'values') return attachJsonMap(r.list || []);
      var list = r || [];
      return jsoupNs.list(list, null, '');
    },
    getElement: (rule: unknown, mContent?: unknown) => {
      var c = mContent === undefined || mContent === null ? ruleState.content : String(mContent);
      /**
       * [#313] 对齐上游 'AnalyzeRule.getElement'（AnalyzeRule.kt:384-414）的**两种**返回值 ——
       *   · Css/XPath  -> 'getElements(rule)' = 整个 Elements 列表（重建活列表）；
       *   · Json       -> 'getObject(rule)'   = **原值**（对象/标量/数组都算命中）；
       *   · Regex/Js   -> 单值。
       * 旧实现一律发 op='elements'（= 'getList'，只认数组）⇒ ① 'java.getElement("$.某对象")'
       * 静默为空；② 即使命中数组也被包成「元素列表」，'java.getElement("$.data").field' 取不到字段。
       * ⚠️ 所以**不能**再用 'Array.from(java.getElement(...))' 那句老注释当依据 —— 上游
       * 只有 Css/XPath 分支才是列表。
       */
      var r = rpc('rule', { op: 'object', rule: String(rule == null ? '' : rule), content: String(c) }) as { kind?: string; list?: unknown[]; value?: unknown };
      if (r && r.kind === 'nodes') return jsoupNs.list(r.list, null, '');
      // JSON 单值：挂 Java Map/List 方法（与宿主 attachJsonMapMethods **同一份注入源码**）——
      // 上游 Json 分支给脚本的是 fastjson 的 JSONArray/JSONObject，脚本会写 .size() / .get(k)；
      // 而 Map 方法是非枚举的、过不了 structuredClone，所以两侧各自挂一次。
      if (r && r.kind === 'value') return attachJsonMap(r.value);
      return null;
    },
    // ⚠️ ajax / connect / post 的**唯一实现**在下方的 http 段 ——
    //   本桩此前这里还有一份同名键，被后者静默覆盖 ⇒ 「改一处不生效」（已删，勿再加回来）。
    // webView / startBrowserAwait：回宿主 render 通道（有 WebViewProvider 时真渲染，否则静态抓取）。
    // #374 空地址守卫：站点无播放数据时 url_next 是空串（实测 🎬茶杯狐狸），
    // 空地址进 render 通道会白等整个渲染超时（15s/次）⇒ 立即给空响应。
    webView: (htmlOrUrl: unknown, url?: unknown, js?: unknown) => {
      var a = htmlOrUrl == null ? '' : String(htmlOrUrl);
      var b = url == null ? '' : String(url);
      var c = js == null ? '' : String(js);
      if (!b && !c) {
        var u = a.trim();
        if (!u) return strResponse('', {}, 0, { url: '', method: 'GET', body: '', headers: {} });
        var r0 = rpc('render', { url: u, kind: 'cookie' }) as { body?: unknown; headers?: unknown; code?: unknown };
        return strResponse(r0.body, r0.headers || {}, r0.code || 0, { url: u, method: 'GET', body: '', headers: {} });
      }
      /**
       * #676 三参形态（上游 JsExtensions.kt:279-304）：把 html 当文档、url 当 origin、跑 js 取返回值。
       * 宿主那条是异步 CDP，这里靠 rpc 的同步等待（Atomics.wait）保持脚本的同步语义。
       */
      var rr = rpc('renderHtmlJs', { html: a, base: b, js: c }) as { text?: unknown; body?: unknown };
      return rr && typeof rr.text === 'string' ? rr.text : String((rr && rr.body) || '');
    },
    startBrowserAwait: (url: unknown) => {
      const u = String(url ?? '').trim();
      if (!u) return strResponse('', {}, 0, { url: '', method: 'GET', body: '', headers: {} });
      const r = rpc('render', { url: u, kind: 'cookie' }) as { body?: unknown; headers?: unknown; code?: unknown };
      return strResponse(r.body, r.headers || {}, r.code || 0, { url: u, method: 'GET', body: '', headers: {} });
    },
    // Legado startBrowser 是 fire-and-forget（startActivity 后立即返回，不等待页面）——
    // 必须用 rpcNoWait：用同步 rpc 去等渲染会把 10s JS 预算吃光（实测麻豆传媒AI 正文）。
    // #393：kind='show' —— 上游 startBrowser 是 fire-and-forget「打开给人看」（前端用应用内浏览器）
    startBrowser: (url: unknown) => { rpcNoWait('browser', { url: String(url), kind: 'show' }); return ''; },
    /**
     * #582 java.showBrowser(url, html)：把一段 HTML 交给浏览器（七猫评论面板 jsLib 自绘）。
     * 与宿主 selector/js.ts 同语义：html 转 data URL，http base 补 <base href>，kind='show'。
     */
    showBrowser: (url: unknown, html: unknown) => {
      var u = String(url == null ? '' : url).trim();
      var h = html == null ? '' : String(html);
      if (h.trim()) {
        if (/^https?:\/\//i.test(u) && !/<base\s/i.test(h)) h = '<base href="' + u.replace(/"/g, '&quot;') + '">' + h;
        u = 'data:text/html;base64,' + Buffer.from(h, 'utf8').toString('base64');
      }
      if (u) rpcNoWait('browser', { url: u, kind: 'show' });
      return '';
    },
    /**
     * Legado java.openUrl(url, mimeType?)（JsExtensions.kt:1239-1269）：
     * 交给系统打开（legado://import/addToBookshelf 一键加书架、lofter:// 深链、http 浏览器）。
     * 与宿主 selector/js.ts 同语义：超长抛错；UI 不可用静默返回（源普遍 try/catch 改文案）；
     * 返回 Unit → 给空串。走 rpcNoWait 的 browser 通道（fire-and-forget，不占 JS 预算）。
     */
    openUrl: (url: unknown, _mimeType?: unknown) => {
      var u = String(url == null ? '' : url);
      if (u.length >= 65536) throw new Error('java.openUrl: parameter url too long');
      if (u) rpcNoWait('browser', { url: u, kind: 'show' });
      return '';
    },
    // java.webViewGetSource(html?, url?, js?, sourceRegex)（JsExtensions.kt:261-289）
    // → 宿主 renderSource 通道：渲染 + js 注入（CDP 层）+ sourceRegex 取资源 URL
    webViewGetSource: (html: unknown, url: unknown, js: unknown, sourceRegex: unknown) => {
      const r = rpc('renderSource', {
        html: html == null ? '' : String(html),
        url: url == null ? '' : String(url),
        js: js == null ? '' : String(js),
        sourceRegex: sourceRegex == null ? '' : String(sourceRegex),
      }) as { body?: unknown; headers?: unknown; code?: unknown };
      return strResponse(r.body, r.headers || {}, r.code || 0, { url: String(url ?? ''), method: 'GET', body: '', headers: {} });
    },
    /**
     * java.getString(ruleStr, mContent?)：回宿主按规则引擎求值（宿主侧同步、无网络）。
     * #341：mContent 与 L1 同语义 —— null/undefined =「未传」⇒ 用当前 bindings.$
     * （上游 AnalyzeRule.kt:322 的 mContent ?: this.content）；显式传非 null 内容才覆盖。
     * 此前签名只有单参，源脚本 java.getString(rule, content) 的 content 在 worker 被静默丢弃。
     *
     * #657 **纯 $.x 取值在 worker 内算，不回宿主**（目录求值的最大头）。
     *
     * 实测 qimao 聚合 MD3（1652 章）：[toc] 33.10s · worker · worker=3302（每章 2 次求值、
     * 每次 1~3 次 java.getString('$.xxx')）⇒ 6600+ 次 Atomics.wait 往返；而 worker 侧的
     * 计算本身只占 2.6s，其余全在**等宿主回信**（宿主同时还在跑别的请求/求值）。
     * 取一条 JSON 字段不需要宿主的 DOM/正则/JS 引擎 —— 这里就地算，语义与 jsonGetString
     * 一致（只接受**最朴素**的 $.a.b[0] 形态，其余一律照旧回宿主，绝不猜）。
     */
    getString: (ruleStr: unknown, mContent?: unknown) => {
      var ruleTxt = String(ruleStr == null ? '' : ruleStr);
      var val = mContent != null ? mContent : (bindings && bindings.$ !== undefined ? bindings.$ : null);
      var got = jsonPathGetLocal(val, ruleTxt);
      if (got !== undefined) return got;
      return rpc('evalRule', { rule: ruleTxt, value: val });
    },
    // —— 对称加密：与 L1 createSymmetricCrypto 全对齐（encrypt/decrypt 返回字节数组、
    //    ByteArray key、nopadding、decryptStr 自动 hex/base64）——此前缺 encrypt/decrypt，
    //    Proxy 兜底返回 '' → 源 header JS（java.createSymmetricCrypto(...).encrypt(body)）
    //    产出空密文，站点返回错误页（点众阅读 71 字节）——worker 池改坏 JS 构造请求的根源。
    createSymmetricCrypto: symCrypto,
    randomUUID: () => (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2)),
    base64DecodeToByteArray: (s: unknown) => new Uint8Array(Buffer.from(String(s ?? ''), 'base64')),
    /**
     * #400 与 L1 js.ts 的 hexStrict **同一语义**（曾漂移：此处 try/catch 静默返回空串，
     * L1 抛错）。上游 JsExtensions.kt:721 → Hutool HexUtil.decodeHexStr → Base16Codec.toDigit
     * **对非法 hex 字符抛 UtilException**，对空串原样返回、奇数长度前补 0。
     * 静默返回空串会让源脚本拿空值继续拼 URL（排查成本极高的静默错值）⇒ 这里改成抛错。
     */
    hexDecodeToString: (s: unknown) => {
      var t = String(s == null ? '' : s).replace(/\s+/g, '');
      if (!t) return '';
      if (t.length % 2) t = '0' + t;
      if (!/^[0-9a-fA-F]+$/.test(t)) {
        var i = t.search(/[^0-9a-fA-F]/);
        throw new Error('Illegal hexadecimal character ' + JSON.stringify(t.charAt(i)) + ' at index ' + i);
      }
      return Buffer.from(t, 'hex').toString('utf-8');
    },
    hexEncodeToString: (s: unknown) => Buffer.from(String(s ?? ''), 'utf-8').toString('hex'),
    digestBase64Str: (data: unknown, algorithm: unknown) => {
      try { return createHash(digestAlgoName(algorithm)).update(String(data ?? ''), 'utf-8').digest('base64'); }
      catch { return ''; }
    },
    HMacHex: (data: unknown, algorithm: unknown, key: unknown) => {
      try { return createHmac(digestAlgoName(algorithm), toKeyBytes(key)).update(String(data ?? ''), 'utf-8').digest('hex'); }
      catch { return ''; }
    },
    HMacBase64: (data: unknown, algorithm: unknown, key: unknown) => {
      try { return createHmac(digestAlgoName(algorithm), toKeyBytes(key)).update(String(data ?? ''), 'utf-8').digest('base64'); }
      catch { return ''; }
    },
    encodeURI: (s: unknown) => encodeURIComponent(String(s)),
    decodeURI: (s: unknown) => { try { return decodeURIComponent(String(s)); } catch { return String(s); } },
    // 类CA（2026-10-26）java.urlEncode / java.urlDecode：上游 JsExtensions.kt 无这两个
    // （本仓自有扩展），但语料里有源写成 try{java.urlEncode(s)}catch{encodeURIComponent(s)}。
    // Proxy 兜底是返回空串（不抛）=> 不补就静默把搜索词变空（实测 笔趣阁·恋爱呀 q= 空）。
    // 语义与 encodeURI 同源（percent-encoding / UTF-8）。
    urlEncode: (s: unknown) => encodeURIComponent(String(s == null ? '' : s)),
    urlDecode: (s: unknown) => { try { return decodeURIComponent(String(s == null ? '' : s)); } catch { return String(s == null ? '' : s); } },
    getWebViewUA: () => 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    /**
     * Legado JsEncodeUtils.kt:188-192 = createSymmetricCrypto(transformation, key, iv).decryptStr(str)。
     *
     * ⚠️ 此前这里是**另一份手写实现**（自己拼 alg-bits-mode、固定按 base64 解），与
     * L1 的 createSymmetricCrypto 委托版**漂移**，于是两件事同时坏掉：
     *   · 不支持 DES/DESede（算法名拼成 des-64-cbc → OpenSSL 报不支持 → 被 catch 吞成 空串）；
     *   · 固定按 base64 解，传 hex 密文的源解不出来。
     * 实测（宜搜小说正文用 java.aesBase64DecodeToString(...,"DES/CBC/PKCS5Padding",...)）：
     * L1 路径能出正文、worker 路径**恒空** —— 就是这份漂移。
     * 现在与 L1 完全一致：委托 createSymmetricCrypto，用 hutool 语义的 decryptStr（全 hex 按 hex、否则 base64）。
     */
    aesBase64DecodeToString: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try {
        const c = symCrypto(String(transformation), key, iv === undefined || iv === null ? undefined : String(iv));
        return c.decryptStr(String(data));
      } catch { return ''; }
    },
    /**
     * #540 aes/des 旧 API 家族补全（上游 JsEncodeUtils.kt deprecated 组，「web 需要调用」）。
     * 与 L1（selector/js.ts 同批）逐条同面：全部委托 symCrypto，不另写加解密。
     * 重探 733 源：11 源在调；阅文的 tripleDESEncodeBase64Str 是 #538 okhttp3 闭链一环。
     * ArgsBase64 变体的 key/iv 先 base64 解成字节再进工厂。
     */
    aesDecodeToByteArray: (str: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return new Uint8Array(symCrypto(String(transformation), key, symIv(iv)).decrypt(String(str))); }
      catch { return new Uint8Array(0); }
    },
    aesDecodeToString: (str: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return symCrypto(String(transformation), key, symIv(iv)).decryptStr(String(str)); } catch { return ''; }
    },
    aesDecodeArgsBase64Str: (data: unknown, key: unknown, mode: unknown, padding: unknown, iv?: unknown) => {
      try {
        return symCrypto('AES/' + String(mode) + '/' + String(padding), b64Bytes(key), b64Bytes(iv)).decryptStr(String(data));
      } catch { return ''; }
    },
    aesBase64DecodeToByteArray: (str: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return new Uint8Array(symCrypto(String(transformation), key, symIv(iv)).decrypt(String(str))); }
      catch { return new Uint8Array(0); }
    },
    desDecodeToString: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return symCrypto(String(transformation), key, symIv(iv)).decryptStr(String(data)); } catch { return ''; }
    },
    desBase64DecodeToString: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return symCrypto(String(transformation), key, symIv(iv)).decryptStr(String(data)); } catch { return ''; }
    },
    tripleDESDecodeStr: (data: unknown, key: unknown, mode: unknown, padding: unknown, iv?: unknown) => {
      try {
        return symCrypto('DESede/' + String(mode) + '/' + String(padding), key, symIv(iv)).decryptStr(String(data));
      } catch { return ''; }
    },
    tripleDESDecodeArgsBase64Str: (data: unknown, key: unknown, mode: unknown, padding: unknown, iv?: unknown) => {
      try {
        return symCrypto('DESede/' + String(mode) + '/' + String(padding), b64Bytes(key), b64Bytes(iv)).decryptStr(String(data));
      } catch { return ''; }
    },
    aesEncodeToByteArray: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return new Uint8Array(symCrypto(String(transformation), key, symIv(iv)).encrypt(String(data))); }
      catch { return new Uint8Array(0); }
    },
    aesEncodeToString: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return String(symCrypto(String(transformation), key, symIv(iv)).encrypt(String(data))); } catch { return ''; }
    },
    aesEncodeToBase64ByteArray: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return new Uint8Array(Buffer.from(symCrypto(String(transformation), key, symIv(iv)).encryptBase64(String(data)), 'base64')); }
      catch { return new Uint8Array(0); }
    },
    aesEncodeToBase64String: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return symCrypto(String(transformation), key, symIv(iv)).encryptBase64(String(data)); } catch { return ''; }
    },
    aesEncodeArgsBase64Str: (data: unknown, key: unknown, mode: unknown, padding: unknown, iv?: unknown) => {
      try {
        return symCrypto('AES/' + String(mode) + '/' + String(padding), b64Bytes(key), b64Bytes(iv)).encryptBase64(String(data));
      } catch { return ''; }
    },
    desEncodeToString: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return String(symCrypto(String(transformation), key, symIv(iv)).encrypt(String(data))); } catch { return ''; }
    },
    desEncodeToBase64String: (data: unknown, key: unknown, transformation: unknown, iv?: unknown) => {
      try { return symCrypto(String(transformation), key, symIv(iv)).encryptBase64(String(data)); } catch { return ''; }
    },
    tripleDESEncodeBase64Str: (data: unknown, key: unknown, mode: unknown, padding: unknown, iv?: unknown) => {
      try {
        return symCrypto('DESede/' + String(mode) + '/' + String(padding), key, symIv(iv)).encryptBase64(String(data));
      } catch { return ''; }
    },
    tripleDESEncodeArgsBase64Str: (data: unknown, key: unknown, mode: unknown, padding: unknown, iv?: unknown) => {
      try {
        return symCrypto('DESede/' + String(mode) + '/' + String(padding), b64Bytes(key), b64Bytes(iv)).encryptBase64(String(data));
      } catch { return ''; }
    },
    /**
     * #540 htmlFormat（上游 JsExtensions.kt:770 = HtmlFormatter.formatKeepImg）。
     * 走 convert 通道回宿主（与 t2s/s2t 同一条）⇒ formatText 正则链只有宿主一份，不漂移。
     * 重探 733 源：6 源在用（红牛/U酷/pixiv 系）。
     */
    htmlFormat: (html: unknown) => rpc('convert', { dir: 'htmlFormat', text: String(html == null ? '' : html) }),
    /**
     * #540 createAsymmetricCrypto（上游 JsEncodeUtils.kt:80 + help/crypto/AsymmetricCrypto.kt）。
     * 与 L1（selector/js.ts 同批）逐条同面：setPrivateKey/setPublicKey 链式 + decrypt/decryptStr/
     * encrypt/encryptBase64/encryptHex，usePublicKey 默认 true（照抄 hutool 怪默认）。
     * 密钥 = hutool KeyUtil 口径（PKCS8 私 / SPKI 公；PKCS1 自动包一层）。重探 3 源在用。
     */
    createAsymmetricCrypto: (transformation: unknown) => {
      var parts = String(transformation == null ? '' : transformation).split('/');
      var alg = (parts[0] || 'RSA').toUpperCase();
      if (alg !== 'RSA') throw new Error('createAsymmetricCrypto: 仅支持 RSA（上游 hutool 同限），当前 ' + alg);
      var padName = (parts[2] || 'PKCS1Padding').toUpperCase();
      var padding = padName.indexOf('OAEP') >= 0 ? 4 : padName.indexOf('NOPADDING') >= 0 ? 3 : 1; // 1=PKCS1 3=NO 4=OAEP
      var priv: KeyObject | null = null, pub: KeyObject | null = null;
      function toBuf(v: unknown): Buffer {
        if (v instanceof Uint8Array) return Buffer.from(v);
        if (Buffer.isBuffer(v)) return v;
        return Buffer.from(String(v == null ? '' : v), 'utf-8');
      }
      var self = {
        setPrivateKey: function (k: unknown) {
          var der = toBuf(k);
          try { priv = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }); }
          catch (e) { priv = createPrivateKey({ key: wrapPkcs1Private(der), format: 'der', type: 'pkcs8' }); }
          return self;
        },
        setPublicKey: function (k: unknown) {
          var der = toBuf(k);
          try { pub = createPublicKey({ key: der, format: 'der', type: 'spki' }); }
          catch (e) { pub = createPublicKey({ key: wrapPkcs1Public(der), format: 'der', type: 'pkcs8' }); }
          return self;
        },
        decrypt: function (data: unknown, usePublicKey?: unknown) {
          var buf = toBuf(data);
          if (usePublicKey === false || usePublicKey === 'false') {
            if (!priv) throw new Error('createAsymmetricCrypto: usePublicKey=false 但未 setPrivateKey');
            return new Uint8Array(privateDecrypt(priv, buf, { padding }));
          }
          if (!pub) throw new Error('createAsymmetricCrypto: usePublicKey=true 但未 setPublicKey');
          return new Uint8Array(publicDecrypt(pub, buf, { padding }));
        },
        decryptStr: function (data: unknown, usePublicKey?: unknown) {
          return Buffer.from(self.decrypt(data, usePublicKey)).toString('utf-8');
        },
        encrypt: function (data: unknown, usePublicKey?: unknown) {
          var buf = toBuf(data);
          if (usePublicKey === false || usePublicKey === 'false') {
            if (!priv) throw new Error('createAsymmetricCrypto: usePublicKey=false 但未 setPrivateKey');
            return new Uint8Array(privateEncrypt(priv, buf, { padding }));
          }
          if (!pub) throw new Error('createAsymmetricCrypto: usePublicKey=true 但未 setPublicKey');
          return new Uint8Array(publicEncrypt(pub, buf, { padding }));
        },
        encryptBase64: function (data: unknown, usePublicKey?: unknown) {
          return Buffer.from(self.encrypt(data, usePublicKey)).toString('base64');
        },
        encryptHex: function (data: unknown, usePublicKey?: unknown) {
          return Buffer.from(self.encrypt(data, usePublicKey)).toString('hex');
        },
      };
      return self;
    },
    /**
     * B-12 createSign(charset, content, privateKey, publicKey?, type?)
     * 与 L1（selector/js.ts 同批）逐条同面：SHA256withRSA 缺省、RSA=SHA1withRSA、
     * 返回 base64 签名、传 publicKey 先验签；未知类型/charset 抛可读错误。
     */
    createSign: (charset: unknown, content: unknown, privateKey: unknown, publicKey?: unknown, type?: unknown) => {
      var javaType = String(type == null ? '' : type).trim() || 'SHA256withRSA';
      var algMap: Record<string, string> = { RSA: 'RSA-SHA1', SHA1WITHRSA: 'RSA-SHA1', SHA224WITHRSA: 'RSA-SHA224', SHA256WITHRSA: 'RSA-SHA256', SHA384WITHRSA: 'RSA-SHA384', SHA512WITHRSA: 'RSA-SHA512', MD5WITHRSA: 'RSA-MD5' };
      var alg = algMap[javaType.replace(/[\s_-]/g, '').toUpperCase()];
      if (!alg) throw new Error('createSign: 不支持的签名类型「' + javaType + '」（可用：SHA256withRSA / SHA1withRSA / SHA224withRSA / SHA384withRSA / SHA512withRSA / MD5withRSA / RSA）');
      var data = Buffer.from(String(content == null ? '' : content), signCharset(charset) as BufferEncoding);
      var signer = createSign(alg);
      signer.update(data);
      var sig = signer.sign(readSignKey(privateKey, true) as KeyObject);
      if (publicKey != null && String(publicKey).trim() !== '') {
        if (!verify(alg, data, readSignKey(publicKey, false) as KeyObject, sig)) return '';
      }
      return sig.toString('base64');
    },
    androidId: () => '0000000000000000',
    timeFormat: (t: unknown, fmt?: unknown) => timeFmt(Number(t), typeof fmt === 'string' ? fmt : 'yyyy/MM/dd HH:mm'),
    timeFormatUTC: (t: unknown, fmt?: unknown, sh?: unknown) => timeFmt(Number(t) + Number(sh ?? 0) * 3600000, typeof fmt === 'string' ? fmt : 'yyyy-MM-dd'),
    // —— 简繁/源 cookie：回宿主（opencc 字典/源级 CookieStore 在宿主侧）——
    t2s: (t: unknown) => rpc('convert', { dir: 't2s', text: String(t ?? '') }),
    s2t: (t: unknown) => rpc('convert', { dir: 's2t', text: String(t ?? '') }),
    getCookie: (_tag: unknown, key?: unknown) => rpc('getCookie', { key: key === undefined ? null : String(key) }),
    // —— [#411] 脚本文件 API（Legado JsExtensions.kt:455-493 / :826-851）——
    // 与 L1（selector/js.ts 的 makeScriptFileApi + selector/js-file.ts 的共享判据）同语义：
    //   命中文件层即返回；importScript 的 http 分支下载并缓存、非 http 分支读本地；
    //   **内容空即抛**（宿主侧 importScriptEnsure 抛，经 rpc 的 error 通道回到本线程）。
    // 传输由宿主异步执行（= java.ajax 的同一出口 hostRpc('http')），本线程用 SAB 同步等待。
    cacheFile: (urlStr: unknown, saveTime?: unknown) => rpc('cacheFile', { url: String(urlStr == null ? '' : urlStr), saveTime: Number(saveTime || 0) }),
    readTxtFile: (path: unknown) => rpc('readTxtFile', { path: String(path == null ? '' : path) }),
    deleteFile: (path: unknown) => rpc('deleteFile', { path: String(path == null ? '' : path) }),
    importScript: (path: unknown) => rpc('importScript', { path: String(path == null ? '' : path) }),
    /**
     * Legado java.downloadFile(hexContent, url) / downloadFile(url)（#604）：
     * 内容可以是十六进制或 data: URI；返回 <md5Encode16(url)>.<type> 形式的相对路径。
     * 判据全在宿主（与 L1 同一份 js-file.ts），这里只搬运参数。
     * 单参形态把 url 放在 url 位（宿主据此判断是「下载」还是「内联 data:」）。
     */
    downloadFile: (content: unknown, url?: unknown) =>
      typeof url === 'undefined' && !/^data:/i.test(String(content == null ? '' : content))
        ? rpc('downloadFile', { url: String(content == null ? '' : content) })
        : rpc('downloadFile', { content: content == null ? '' : String(content), url: String(url == null ? '' : url) }),
    /* #613 java 文件面（宿主实现，判据同源）：getFile 在 worker 里退化为绝对路径字符串
       （File 形态对象带方法，不可结构化克隆），readFile 返回 Uint8Array 或 null。 */
    getFile: (p: unknown) => rpc('getFile', { path: String(p == null ? '' : p) }),
    readFile: (p: unknown) => rpc('readFile', { path: String(p == null ? '' : p) }),
    getTxtInFolder: (p: unknown) => rpc('getTxtInFolder', { path: String(p == null ? '' : p) }),
    /* #614 字体反爬（宿主实现）：TTF 解析在宿主（core/font/ttf.ts），
       worker 只拿到句柄 {__ttfId}（与 getFile 退化成路径字符串同一手法）。
       字节用 structured clone 直传（Uint8Array 可克隆），不额外编码。 */
    queryTTF: (data: unknown, useCache?: unknown) =>
      rpc('queryTTF', { data: data, useCache: useCache === undefined ? true : useCache }),
    queryBase64TTF: (data: unknown) => rpc('queryBase64TTF', { data: data }),
    replaceFont: (text: unknown, errTtf: { __ttfId?: unknown } | null | undefined, corrTtf: { __ttfId?: unknown } | null | undefined, filter: unknown) =>
      rpc('replaceFont', {
        text: String(text == null ? '' : text),
        errId: errTtf && errTtf.__ttfId ? errTtf.__ttfId : '',
        corrId: corrTtf && corrTtf.__ttfId ? corrTtf.__ttfId : '',
        filter: filter === true || filter === 'true' || filter === 1,
      }),
    /* #615 zip（宿主实现）：unzipFile 返回相对路径；getZip* 走宿主解码 */
    unzipFile: (p: unknown) => rpc('unzipFile', { path: String(p == null ? '' : p) }),
    unArchiveFile: (p: unknown) => rpc('unArchiveFile', { path: String(p == null ? '' : p) }),
    un7zFile: (p: unknown) => rpc('un7zFile', { path: String(p == null ? '' : p) }),
    unrarFile: (p: unknown) => rpc('unrarFile', { path: String(p == null ? '' : p) }),
    getZipStringContent: (u: unknown, p: unknown, c: unknown) => rpc('getZipStringContent', { url: String(u == null ? '' : u), path: String(p == null ? '' : p), charset: c == null ? '' : String(c) }),
    getZipByteArrayContent: (u: unknown, p: unknown) => rpc('getZipByteArrayContent', { url: String(u == null ? '' : u), path: String(p == null ? '' : p) }),
    // —— 摘要（node crypto 自足；算法名归一对齐 L1 digestAlgoName）——
    digestHex: (data: unknown, algorithm: unknown) => {
      try { return createHash(digestAlgoName(algorithm)).update(String(data ?? ''), 'utf-8').digest('hex'); }
      catch { return ''; }
    },
    // —— HEAD（上游 JsExtensions.kt:600-620：HEAD + followRedirects(false)，js 自己拦 3xx、不取 body）——
    //    与 L1 的 java.head 同一实现（httpRpcSpec 内含 AnalyzeUrl 语义的 URL/选项解析）
    head: (url: unknown, headers?: unknown) => httpRpcSpec(url, { method: 'HEAD', headers: headers, noRedirect: true }),
    getStrResponse: (url: unknown, headers?: unknown) => httpRpcSpec(url, { headers: headers }),
    /**
     * Legado java.ajaxTestAll(urlList, timeout, skipRateLimit?)（#604）：
     * 并发抓一组 URL 返回 StrResponse 数组。上游正式版有它，且兽人小说站/Linpx 用它做
     * 「是否 Sigma 版」的特性探测（typeof java.ajaxTestAll === function）。
     * worker 里逐个走 rpc 的 http 通道（宿主侧已对齐 60s 超时）；单项失败仍返回空响应项，
     * 保持数组下标语义与上游一致。
     */
    ajaxTestAll: (urlList: unknown, _timeout?: unknown) => {
      var list = Object.prototype.toString.call(urlList) === '[object Array]' ? urlList as unknown[] : [urlList];
      var out: unknown[] = [];
      for (var i = 0; i < list.length; i++) {
        var u = String(list[i] == null ? '' : list[i]);
        var one;
        try {
          one = rpc('http', { url: u }) as { body?: unknown; headers?: unknown; code?: unknown };
          out.push(strResponse(one.body, one.headers || {}, one.code || 0, { url: u, method: 'GET', body: '', headers: {} }));
        } catch (e) {
          out.push(strResponse('', {}, 0, { url: u, method: 'GET', body: '', headers: {} }));
        }
      }
      return out;
    },
    // java.ajax/connect 一律经 httpRpcSpec（AnalyzeUrl 语义，**跟随**重定向 —— 与上游 AnalyzeUrl 一致）
    ajax: (url: unknown) => httpRpcSpec(url),
    connect: (url: unknown) => httpRpcSpec(url),
    // 上游 JsExtensions.kt:645 java.post = followRedirects(false)（#387c）
    post: (url: unknown, body?: unknown, headers?: unknown) => httpRpcSpec(url, { method: 'POST', body: body === undefined ? undefined : String(body), headers: headers, noRedirect: true }),
    // java.upLoginData(data)：脚本要求实时更新登录界面字段值（Legado SourceLoginJsExtensions.kt:35-37）。
    // 本线程无 UI，回宿主（宿主把它收成 map 随登录结果回传前端回填）——与 L1 走同一条 onUpLoginData。
    upLoginData: (data: unknown) => rpc('upLoginData', { data: data === undefined ? null : data }),
    /**
     * java.refreshBookInfo / refreshBookToc / refreshContent（上游 JsExtensions.kt:157-167）：
     * 上游只是 EventBus 发射（通知 App 重拉详情/目录/正文），返回 Unit、不抛。
     * 本线程无阅读界面 => 回宿主记录（rpcNoWait，不占同步预算），脚本侧保持调用即成功。
     */
    refreshBookInfo: () => { rpcNoWait('refreshBook', { kind: 'info' }); return ''; },
    refreshBookToc: () => { rpcNoWait('refreshBook', { kind: 'toc' }); return ''; },
    refreshContent: () => { rpcNoWait('refreshBook', { kind: 'content' }); return ''; },
    // java.canOpenSourceUi()（上游是 private）：回宿主判据（缺省 false）。
    canOpenSourceUi: () => rpc('canOpenSourceUi', {}) === true,
    // java.getSource() / java.getTag()（上游 JsExtensions.kt:127-128）：
    // getSource 返回源对象；getTag = BookSource.getTag() = bookSourceName。
    // getFull 是本函数后面声明的 full 的惰性读取（这两个方法只在求值期被调用，那时已初始化）。
    getSource: () => getFull().source,
    getTag: () => {
      var s = getFull().source;
      if (!s) return '';
      try {
        if (typeof s.getBookSourceName === 'function') {
          var n = s.getBookSourceName();
          if (n) return String(n);
        }
      } catch (e) { /* 源桩异常不致命 */ }
      return String(s.bookSourceName == null ? '' : s.bookSourceName);
    },
    /**
     * java.getVerificationCode(imageUrl)（上游 :442-449）：上游弹图片验证码框、阻塞等人输入。
     *
     * [#727] 本仓把这个「同步等人输入」做成 **有界同步 RPC**：worker 用 Atomics.wait 阻塞
     * 自己的线程（宿主等待期间暂停 JS 预算），宿主拉起/复用该源 Chromium、把画面推给桌面端
     * 内置窗口，用户输入后收回 Cookie 并把 code 回给脚本。超时/取消/关窗都由宿主 reject
     * ⇒ 这里的 rpc 原样抛错（不会永久阻塞）。
     */
    getVerificationCode: (imageUrl: unknown) => {
      const code = rpc('verificationCode', { url: String(imageUrl ?? '') });
      if (typeof code !== 'string') throw new Error('java.getVerificationCode 未收到验证码（用户取消或超时）');
      return code;
    },
    ajaxAll: (urls: unknown) => {
      var arr = Array.isArray(urls) ? urls : [];
      // 与 L1 同形态：同序 StrResponse 数组（Legado JsExtensions.ajaxAll :154-168）
      return arr.map(function (u: unknown) {
        var _t0 = Date.now();
        var t = httpRpcSpec(u);
        return strResponse(t, {}, 200, { url: String(u), method: 'GET', body: '', headers: {} }, Date.now() - _t0);
      });
    },
    // —— 字节桥（Buffer 自足）——
    strToBytes: (s: unknown, charset?: unknown) => { try { return Buffer.from(String(s), (charset || 'utf-8') as BufferEncoding); } catch { return Buffer.alloc(0); } },
    bytesToStr: (b: unknown, charset?: unknown) => { try { return Buffer.from(b as Uint8Array).toString((charset || 'utf-8') as BufferEncoding); } catch { return ''; } },
    hexDecodeToByteArray: (hex: unknown) => { try { return Buffer.from(String(hex), 'hex'); } catch { return Buffer.alloc(0); } },
    // —— 章节数转数字（对齐宿主 attachExtendedJavaApi）——
    toNumChapter: (() => {
      const cnMap: Record<string, number> = {
        '〇':0,'零':0,'一':1,'壹':1,'二':2,'贰':2,'三':3,'叁':3,'四':4,'肆':4,
        '五':5,'伍':5,'六':6,'陆':6,'七':7,'柒':7,'八':8,'捌':8,'九':9,'玖':9,
        '十':10,'拾':10,'百':100,'佰':100,'千':1000,'仟':1000,'万':10000,'亿':100000000,'两':2,
      };
      return (s: unknown) => {
        const str = s == null ? null : String(s);
        if (!str) return null;
        const m = /第([〇零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟万亿]+)(章)/.exec(str);
        if (!m) return str;
        const raw = m[1] as string;
        let total = 0, section = 0, digit = 0;
        for (const ch of raw) {
          const d = cnMap[ch] ?? -1;
          if (d < 0) return str;
          if (d >= 10000) { total = (total + section + digit) * d; section = 0; digit = 0; }
          else if (d >= 10) { section += (digit || 1) * d; digit = 0; }
          else digit = d;
        }
        return '第' + (total + section + digit) + m[2];
      };
    })(),
    getUserAgent: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    // —— java.util.Base64 / UUID（源常用 Rhino 原生包访问）——
    // ⚠️ 这一层也**必须**用 deps.hostProxy：裸 Proxy 会被源脚本的 `var Proxy = "1,2,3"` 污染。
    util: new hostProxy({
      Base64: {
        getEncoder: () => ({ encodeToString: (s: unknown) => Buffer.from(String(s ?? ''), 'utf-8').toString('base64'), encode: (s: unknown) => Buffer.from(String(s ?? ''), 'utf-8').toString('base64') }),
        getDecoder: () => ({ decode: (s: unknown) => Buffer.from(String(s ?? ''), 'base64').toString('utf-8'), decodeToString: (s: unknown) => Buffer.from(String(s ?? ''), 'base64').toString('utf-8') }),
        encode: (s: unknown) => Buffer.from(String(s ?? ''), 'utf-8').toString('base64'),
        decode: (s: unknown) => Buffer.from(String(s ?? ''), 'base64').toString('utf-8'),
      },
      UUID: { randomUUID: () => (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2)) },
    }, { get: (t, p) => (p in t ? (t as Record<PropertyKey, unknown>)[p] : () => '') }),
  };
  return new hostProxy(impl, {
    get: (t, p) => {
      if (p in t) return t[p];
      if (typeof p === 'string' && !javaProbe[p] && !diagSeen[p]) { diagSeen[p] = 1; rpcNoWait('javaMemberDiag', { source: diagSrc, member: p }); }
      return () => '';
    },
  }) as unknown as JavaStub;
}

/**
 * 本文件里没有调用点（由模板的装配行调用）⇒ 用一条纯类型声明让 `noUnusedLocals` 认可，
 * **不发射任何代码**。
 */
declare const __yueduWorkerPartsSurfaceJava: readonly [typeof createWorkerJavaStub];
