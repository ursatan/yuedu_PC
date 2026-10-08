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
export function buildResourceBridge(origin: string, sid: string, base: string): string {
  const F = [
    '(function(){',
    'var ORG=' + JSON.stringify(origin) + ';',
    'var SID=' + JSON.stringify(sid) + ';',
    'var BASE=' + JSON.stringify(base || '') + ';',
    // 相对地址 → 绝对：优先 `<base href>`（srcdoc 里 document.baseURI 已是它），
    // 没有 `<base>` 时用构造时传入的正文地址兜底（否则相对图会被解析到 about:srcdoc）。
    'function abs(u){',
    'try{',
    "u=String(u).trim();",
    "if(!u) return '';",
    "if(/^(data:|blob:|javascript:|mailto:|tel:|#|about:)/i.test(u)) return '';",
    "if(/^https?:\\/\\//i.test(u)) return u;",
    'var b=document.baseURI||BASE||location.href;',
    "if(!/^https?:\\/\\//i.test(b)) b=BASE||b;",
    'return new URL(u,b).href;',
    '}catch(e){return "";}',
    '}',
    /**
     * `#363`：**iframe / embed 的 `src` 要带 `r`（正文页 Referer）**。
     *
     * 实测（AGE 动漫）：`ruleContent` 生成 `<iframe src="https://jx.ejtsyc.com:8443/m3u8/?url=<密文>">`。
     * 这个解析站**按 Referer 分流**：
     *   · 直连（任何 UA，带不带父页 Referer 都一样）→ 6382 字节「云播放器」页（含 m3u8）✅
     *   · 经 `/api/proxy` **不带 r** → 45725 字节「88影视网」首页（无 m3u8/无 video）❌
     *   · 经 `/api/proxy` **带 r=正文页** → 「云播放器」✅
     * 即：不带 `r` 时服务端 `refererChain` 落到一个**它不接受**的 Referer ⇒ 解析站回首页
     * ⇒ 用户看到「播放区域变成了内嵌网页」（#358 的用户原话）。
     *
     * 为什么只给 iframe/embed 加：浏览器里 iframe 导航的 Referer 就是**父文档 URL**，
     * 这个语义是确定的；而 img/video 现在跑得好好的，不为修一处去动它们的 Referer 阶梯
     * （`refererChain` 对 4xx 有换 Referer 重试的兜底，但能不动就不动）。
     */
    'function prox(u,ref){',
    'try{',
    'u=abs(u);',
    "if(!u) return '';",
    "if(u.indexOf(ORG+'/api/proxy')===0) return u;",
    "var p=ORG+'/api/proxy?u='+encodeURIComponent(u);",
    "if(SID) p+='&sid='+encodeURIComponent(SID);",
    "if(ref&&/^https?:\\/\\//i.test(ref)) p+='&r='+encodeURIComponent(ref);",
    'return p;',
    '}catch(e){return "";}',
    '}',
    // 需要改写的属性集合：
    //  · img：`src` + 各种懒加载真地址（`data-original`/`data-src`/`data-lazy`/`data-echo`）
    //    —— 24 系列站点用 `jquery.lazyload`：`src` 是 `/grey.gif` 占位、真地址在 `data-original`。
    //    **必须同时改写 `src` 与这些 data-* **：只改 src 会让 lazyload 认不出占位 ⇒ 真图永不换上（`#345` 实测 0/13）。
    //  · video/audio/source/iframe/embed：`src` + `poster`。
    'function attrsOf(tag){',
    'if(tag==="img") return ["src","data-original","data-src","data-lazy","data-echo"];',
    'if(tag==="video"||tag==="audio"||tag==="source"||tag==="iframe"||tag==="embed") return ["src","poster"];',
    'return [];',
    '}',
    'function fixEl(el){',
    'try{',
    'if(!el||el.nodeType!==1) return;',
    'var tag=(el.tagName||"").toLowerCase();',
    'var attrs=attrsOf(tag);',
    'for(var i=0;i<attrs.length;i++){',
    'var a=attrs[i];',
    'var v=el.getAttribute&&el.getAttribute(a);',
    'if(!v) continue;',
    // 占位图（grey.gif / blank 等）不动：换掉它会让 lazyload 失效（见上）
    'if(/\\/grey\\.gif|^about:blank$/i.test(v)) continue;',
    // `#363`：只有 iframe/embed 带正文页 Referer（见 `prox` 的注释）；img/video 保持原样。
    'var ref="";',
    'if(tag==="iframe"||tag==="embed") ref=BASE||(document.baseURI||"");',
    'var p=prox(v,ref);',
    // ★★ 只在**值真的变了**时才写回：`setAttribute` 即使写入同值也会产生 attribute
    // mutation record（Chromium 行为）⇒ 会再次触发本函数 ⇒ **无限回路**（页面卡死，
    // 实测 `Runtime.evaluate` 永不返回）。`prox` 对已是代理地址的输入返回原串，
    // 没有这道守卫就会自激。（`#350`）
    'if(p&&p!==v) el.setAttribute(a,p);',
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
    'mo.observe(document.documentElement||document,{childList:true,subtree:true,attributes:true,attributeFilter:["src","data-original","data-src","data-lazy","data-echo","poster","srcset"]});',
    'document.addEventListener("DOMContentLoaded",function(){scan(document.body||document.documentElement);});',
    // 图片可能由站点脚本在任意时刻插入（如 24 系列的 `#imgData` base64 解码）⇒ 多扫几轮兜住
    'scan(document.body||document.documentElement);',
    'setInterval(function(){scan(document.body||document.documentElement);},1200);',
    'window.addEventListener("load",function(){scan(document.body||document.documentElement);});',
    '}catch(e){}',
    '})();',
  ].join('');
  return F;
}

/**
 * `#352` 判据下沉：`bodyUsesHls` / `bodyHasHlsLib` 移到 core 的**零依赖叶子模块**
 * `media-shape.ts` —— 引擎的嗅探门控（`bodySelfPlaying`）与前端壳层的 hls.js 注入
 * 必须共用**同一份**判据（铁律：同一判据写两处必然漂移）。
 * ⚠️ 前端必须走**窄子路径** `@yuedu/core/media-shape`（core exports）：从 index 导入
 * 会把整个 core（user-store 的 node:fs、net 的 undici…）拉进浏览器 bundle ⇒
 * rollup `copyFileSync is not exported` 构建失败（2026-10-08 实测）。
 */
import { bodyUsesHls, bodyHasHlsLib } from '@yuedu/core/media-shape';
export { bodyUsesHls, bodyHasHlsLib };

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
  // `#345b` 动态资源改写桥（`#349` 起它成为**唯一**的资源改写点）：
  // 与 NET 分开（有 origin 就注入；盗链与「有没有脚本」无关）。
  // `decorateRssHtml` 已于 `#349` 从两条渲染通路撤除（装饰期改 `src` 会破坏 lazyload，实测 0/13），
  // 静态与动态资源统一在这里按「相对地址 + 懒加载 data-*」处理。
  const RES = origin ? '<script>' + buildResourceBridge(origin, sid, base) + '<\/script>' : '';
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
