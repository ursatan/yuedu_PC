/**
 * `#326` RSS 正文 iframe 的「壳拼装」—— 从 `ReaderOverlay.vue` 抽出的**唯一实现**。
 *
 * 为什么抽：探针（tmp/*.mts）必须用与前端**逐字同一份**的拼装逻辑做端到端验证，
 * 复制一份必然漂移（铁律：同一判据写两处必然漂移）。SFC 与探针都 import 本模块。
 *
 * 背景（缺陷类别）：RSS 正文里的 `<script>` 是**源作者写的**（如饭团动漫播放器：
 * `fetch(playUrl)` 拉播放页 → 提取 m3u8 → hls.js 播放），跑在不透明 origin 的
 * `<iframe srcdoc sandbox>` 里 ⇒ 任何 `fetch`/XHR 都是跨源且读不到响应 ⇒
 * `Failed to fetch`。这类脚本是源数据，不能改语义 ⇒ 壳层两件事：
 *
 *  ① **跨域通路桥（NET）**：覆写 iframe 内 `fetch` / `XMLHttpRequest.open`，
 *     把绝对 http(s) 请求改写到 `/api/proxy`（服务端转发；响应对 `Origin: null`
 *     回 `ACAO: null`，见 `apps/server/src/index.ts` `/api/proxy` 路由）。
 *     相对路径、`data:`/`blob:`、已是代理地址的一律不动（防重入）。
 *  ② **hls.js 注入（HLS）**：源脚本调用 Hls API 但没自带库（Chromium 又没有
 *     原生 HLS）⇒ 注入静态资产；必须绝对地址 —— srcdoc 里有 `<base href>`，
 *     相对路径会被解析到正文站点域名下。
 */

/** 主页面所在 server 的 origin（http 开头才有效；file:// 态没有可代理的服务端） */
export function serverOriginOf(): string {
  return typeof window !== 'undefined' && window.location.origin.startsWith('http') ? window.location.origin : '';
}

/**
 * 跨域通路桥脚本文本。
 * ⚠️ 生成的脚本文本里不能出现反引号与字面的 script 闭合标签（srcdoc 拼接纪律）。
 */
export function buildNetBridge(origin: string, sid: string): string {
  const F = [
    '(function(){',
    'var ORG=' + JSON.stringify(origin) + ';',
    'var SID=' + JSON.stringify(sid) + ';',
    'function prox(u,ref){',
    'try{',
    'u=String(u);',
    "if(!/^https?:\\/\\//i.test(u)) return u;",
    "if(u.indexOf(ORG+'/api/proxy')===0) return u;",
    "var p=ORG+'/api/proxy?u='+encodeURIComponent(u);",
    "if(SID) p+='&sid='+encodeURIComponent(SID);",
    "if(ref) p+='&r='+encodeURIComponent(ref);",
    'return p;',
    '}catch(e){return u;}',
    '}',
    'var _f=window.fetch;',
    'if(_f){',
    'window.fetch=function(input,init){',
    'try{',
    "var u=(typeof input==='string')?input:((input&&input.url)||'');",
    "if(/^https?:\\/\\//i.test(u)){",
    'var ref="";',
    'if(init&&init.headers){',
    'var h=init.headers;',
    'try{ref=(typeof h.get==="function")?(h.get("referer")||""):(h["Referer"]||h["referer"]||"");}catch(e){}',
    '}',
    'return _f.call(window,prox(u,ref),init);',
    '}',
    '}catch(e){}',
    'return _f.apply(window,arguments);',
    '};',
    '}',
    'var _o=XMLHttpRequest.prototype.open;',
    'XMLHttpRequest.prototype.open=function(m,u){',
    'try{',
    "if(/^https?:\\/\\//i.test(String(u))) arguments[1]=prox(u);",
    '}catch(e){}',
    'return _o.apply(this,arguments);',
    '};',
    '})();',
  ].join('');
  return F;
}

/**
 * `#345b` **动态资源改写桥**（24 系列「阅读页图片全部失败」的**唯一实现**）。
 *
 * ## 为什么不能只靠 `decorateRssHtml`（装饰期改写）
 * 24 系列（`www.myao.cc`）的 `ruleContent` 是**源作者写的脚本**：
 * ```
 * data="{{@@#imgData@value}}"; imgs=data.split("|");
 * for (...) html += '<img src="'+atob(imgs[i])+'" />';
 * box.innerHTML += html;
 * ```
 * 真实 `<img>` 是**脚本在 iframe 里运行后**才插入的 —— 装饰期 HTML 里只有那段模板
 * 字面量（`'<img src="'+atob(imgs[i])+'" />'`），`decorateRssHtml` 此刻**看不到真节点**
 * ⇒ 只能靠**内容侧观察**：MutationObserver 盯住后续插入/改属性的 img/video/source，
 * 把绝对 http(s) 地址换成 `/api/proxy`（服务端补源头 Referer/UA/Cookie）。
 *
 * ## 为什么要与 NET 桥**分开**（别合回去）
 * NET 桥按「正文含 `<script`」门控（没有脚本就没有 fetch/XHR 要桥接）；
 * 但「图片盗链」与「有没有脚本」是**两件事** —— 合在一起 = 同一判据写两处，
 * 哪天 NET 门控变了，动态图片能力会**静默消失**。故独立注入（有 origin 就注入）。
 *
 * ⚠️ 生成的脚本文本里不能出现反引号与字面的 script 闭合标签（srcdoc 拼接纪律）。
 */
export function buildResourceBridge(origin: string, sid: string): string {
  const F = [
    '(function(){',
    'var ORG=' + JSON.stringify(origin) + ';',
    'var SID=' + JSON.stringify(sid) + ';',
    'function prox(u){',
    'try{',
    'u=String(u);',
    "if(!/^https?:\\/\\//i.test(u)) return u;",
    "if(u.indexOf(ORG+'/api/proxy')===0) return u;",
    "var p=ORG+'/api/proxy?u='+encodeURIComponent(u);",
    "if(SID) p+='&sid='+encodeURIComponent(SID);",
    'return p;',
    '}catch(e){return u;}',
    '}',
    'function fixEl(el){',
    'try{',
    'if(!el||el.nodeType!==1) return;',
    'var tag=(el.tagName||"").toLowerCase();',
    'var attrs=[];',
    'if(tag==="img") attrs=["src","data-src","data-original"];',
    'else if(tag==="video"||tag==="audio"||tag==="source"||tag==="iframe"||tag==="embed") attrs=["src","poster"];',
    'for(var i=0;i<attrs.length;i++){',
    'var a=attrs[i];',
    'var v=el.getAttribute&&el.getAttribute(a);',
    'if(v&&/^https?:\\/\\//i.test(v)){el.setAttribute(a,prox(v));}',
    '}',
    'if(el.getAttribute&&el.getAttribute("srcset")) el.removeAttribute("srcset");',
    '}catch(e){}',
    '}',
    'function scan(root){',
    'try{',
    'if(!root) return;',
    'if(root.nodeType===1) fixEl(root);',
    'var list=root.querySelectorAll?root.querySelectorAll("img,video,audio,source,iframe,embed"):[];',
    'for(var i=0;i<list.length;i++) fixEl(list[i]);',
    '}catch(e){}',
    '}',
    'try{',
    'var mo=new MutationObserver(function(muts){',
    'for(var i=0;i<muts.length;i++){',
    'var m=muts[i];',
    'if(m.type==="childList"){for(var j=0;j<m.addedNodes.length;j++) scan(m.addedNodes[j]);}',
    'else if(m.type==="attributes"){fixEl(m.target);}',
    '}',
    '});',
    'mo.observe(document.documentElement||document,{childList:true,subtree:true,attributes:true,attributeFilter:["src","data-src","data-original","poster","srcset"]});',
    'document.addEventListener("DOMContentLoaded",function(){scan(document.body||document.documentElement);});',
    'scan(document.body||document.documentElement);',
    '}catch(e){}',
    '})();',
  ].join('');
  return F;
}

/** 正文是否真的在调用 Hls API（没用就不白注入 600KB） */
export function bodyUsesHls(raw: string): boolean {
  return /Hls\.isSupported|new Hls\(|hls\.loadSource/i.test(raw);
}

/** 正文有没有自带 hls.js（自带就用源的，不重复注入） */
export function bodyHasHlsLib(raw: string): boolean {
  return /<script[^>]*src=[^>]*hls/i.test(raw);
}

/**
 * `#336` **页内导航桥**：把正文里的跳转**留在阅读页内**（不跳系统浏览器新标签）。
 *
 * ## 缺陷类别（用户实测）
 * 阅读页点链接 ⇒ 浏览器新标签打开（`<a target="_blank">` / `window.open`），
 * 用户被带离阅读器，且**没有返回的路**。上游 `ReadRssActivity` 是 WebView
 * ⇒ 点击就在同一个 WebView 里前进/后退。本仓补上同一语义。
 *
 * ## 三件事
 *  ① 捕获 `<a>` 点击（含 `target=_blank`）：`preventDefault` + `postMessage` 给父窗口；
 *  ② 覆写 `window.open`：改为 postMessage，不真开窗；
 *  ③ `legado://` / `yuedu://` 协议（如 `legado://import/bookSource?src=…`）单独标记 ⇒ 父窗口唤起
 *     一键导入（`#343`：上游 Manifest 406-407 两 scheme 等价，kind 统一 'legado'）。
 *
 * ## ⚠️ 不拦的三种
 *  · `#` 锚点（页内定位，本来就在页内）；
 *  · `javascript:` / `mailto:` / `tel:` 等（不是导航，交给浏览器默认行为）；
 *  · `data:` / `blob:` / `about:`（同上）。
 *
 * ## 为什么必须由壳层注入而不是父窗口监听
 * iframe 是 **opaque origin**（`sandbox` 无 `allow-same-origin`）⇒ 父页**读不到**内部 DOM，
 * 只能在内容侧装钩子再 `postMessage` 出来（`#326` 跨域桥同型号坑）。
 */
export function buildNavBridge(): string {
  const F = [
    '(function(){',
    'function abs(h){try{return new URL(h,document.baseURI||location.href).href;}catch(e){return "";}}',
    'function kind(u){',
    "if(/^(legado|yuedu):/i.test(u)) return 'legado';",
    "if(/^https?:\\/\\//i.test(u)) return 'http';",
    "return '';",
    '}',
    'function send(u,k){',
    "try{parent.postMessage({yueduNav:{url:u,kind:k}},'*');}catch(e){}",
    '}',
    'function hit(href){',
    'if(!href) return false;',
    "if(/^#/.test(href)) return false;",
    'var u=abs(href);',
    'if(!u) return false;',
    'var k=kind(u);',
    'if(!k) return false;',
    'send(u,k);',
    'return true;',
    '}',
    'document.addEventListener("click",function(e){',
    'var t=e.target;',
    'while(t&&t!==document){',
    'if(t.nodeType===1){',
    "var h=t.getAttribute?t.getAttribute('href'):'';",
    'if(h){if(hit(h)){e.preventDefault();e.stopPropagation();}return;}',
    '}',
    't=t.parentNode;',
    '}',
    '},true);',
    'var _open=window.open;',
    'window.open=function(u){',
    'try{',
    'var s=String(u||"");',
    'if(s){var a=abs(s);if(a){var k=kind(a);if(k){send(a,k);return null;}}}',
    '}catch(e){}',
    'try{return _open.apply(window,arguments);}catch(e){return null;}',
    '};',
    '})();',
  ].join('');
  return F;
}

/** 高度回报脚本（`#308`：iframe 不会自己撑高） */
const REPORT =
  "<script>(function(){function p(){try{parent.postMessage({yueduHtmlH:document.documentElement.scrollHeight},'*');}catch(e){}}window.addEventListener('load',p);setInterval(p,800);document.addEventListener('DOMContentLoaded',p);})();<\/script>";

const STYLE =
  'img,video{max-width:100% !important;height:auto}body{word-wrap:break-word;margin:0;padding:8px;font-size:16px;line-height:1.7;color:#222;background:#fff}';

export interface HtmlShellOpts {
  /** `<base href>`（= 引擎的 htmlBaseUrl，相对资源补全基准） */
  base?: string;
  /** 源 id（跨域桥改写到 /api/proxy 时带给服务端取源 Referer/UA） */
  sid?: string;
  /** server origin（空 = file:// 态 ⇒ 不注入 NET/HLS，保持旧行为） */
  origin?: string;
  /** hls.js 构建产物地址（vite `?url`，形如 /assets/hls.min-<hash>.js） */
  hlsAssetUrl?: string;
}

/**
 * 给 HTML 正文补壳：文档补全 + 基础样式 + 高度回报 +（按需）跨域通路桥 / hls.js。
 * 与前端ReaderOverlay 的 `htmlDoc` computed 是同一份逻辑（抽到本模块前为逐字复制）。
 */
export function buildHtmlDoc(raw: string, opts: HtmlShellOpts = {}): string {
  if (!raw) return '';
  const base = opts.base ?? '';
  const tag = base ? '<base href="' + base + '">' : '';
  const hasHead = /<head[\s>]/i.test(raw);
  const META = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
  // 跨域通路桥：只有确定 server origin 且正文含脚本才注入（纯图集/文本没有请求需求）
  const origin = opts.origin ?? '';
  const sid = opts.sid ?? '';
  const NET = origin && /<script/i.test(raw) ? '<script>' + buildNetBridge(origin, sid) + '<\/script>' : '';
  // `#345b` 动态资源改写桥：**与 NET 分开**（有 origin 就注入；盗链与「有没有脚本」无关）。
  // 静态 img 已由 `decorateRssHtml` 在装饰期处理；这里专治**脚本运行后**才插入的资源。
  const RES = origin ? '<script>' + buildResourceBridge(origin, sid) + '<\/script>' : '';
  // `#336` 页内导航桥：**无条件注入**（只依赖 `parent.postMessage`，与 origin 无关）
  const NAV = '<script>' + buildNavBridge() + '<\/script>';
  // hls.js：正文脚本调用 Hls API 但没自带库 ⇒ 注入静态资产（绝对地址，理由见文件头）
  const hlsUrl = opts.hlsAssetUrl ?? '';
  const HLS = origin && hlsUrl && bodyUsesHls(raw) && !bodyHasHlsLib(raw) ? '<script src="' + origin + hlsUrl + '"><\/script>' : '';
  const headInject = META + tag + '<style>' + STYLE + '</style>' + NAV + HLS + RES + NET;
  if (/<html[\s>]/i.test(raw)) {
    // 已是完整文档：只在缺 head 时补一个；有 head 就把注入件插到开标签后
    const withHead = hasHead
      ? raw.replace(/<head([^>]*)>/i, '<head$1>' + headInject)
      : raw.replace(/<html([^>]*)>/i, '<html$1><head>' + headInject + '</head>');
    // 回报脚本插在 body 闭合前；没有就追加到末尾
    return /<\/body>/i.test(withHead) ? withHead.replace(/<\/body>/i, REPORT + '</body>') : withHead + REPORT;
  }
  return '<!doctype html><html><head>' + headInject + '</head><body>' + raw + REPORT + '</body></html>';
}
