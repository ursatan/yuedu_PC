/**
 * `#1031` 写源向导（P2-1）：按站点形态生成**能直接用的源骨架**（纯函数，不联网）。
 *
 * ## 为什么是「生成骨架」而不是「生成源」
 * 真实源里唯一不能猜的是**选择器**（列表容器 / 行内字段 / 正文）—— 这要靠试跑物料去点
 * （`#1027` 拾取器）或手写。其余结构是**可以确定**的：
 *  · 形态 → `type` 与正文输出契约（`type=2` 只能出纯 URL，出 HTML 必黑屏）；
 *  · 线路池 + 测速 + `Referer` 跟随当前线路（换域名后规则不用改）；
 *  · `header` 必须是 JSON 字符串、`loginUi` 是 JSON 数组字符串、`sortUrl` 是 `名称::url` 多行；
 *  · 播放器 HTML 的「静音起播 / 解除静音 / 自动下一集 / 竖屏盒子」四件套。
 * 这些正是外部技能 `rss-video-source-authoring` 里反复踩过的点，固化成骨架比让每个源作者背下来可靠。
 *
 * ## 判据不在这里
 * 生成完照样过 `lintSource(raw, 'rss')`（`L100`–`L130`）—— 本模块**不新增**判据，
 * 只负责「按形态拼出合法结构 + 给出字段注释（`notes`）」。单测里对三种骨架跑 lint，
 * 要求 **0 个 error**（`packages/core/src/__tests__/source-skeleton-1031.test.ts`）。
 *
 * ## 诚实边界
 * 1. 选择器是占位值（`.list .item` 这类），必须用试跑物料改成站点真实结构；
 * 2. `loginUrl` 里的发布页解析（`encodedData` base64）只覆盖一类常见导航站，别的形态要自己改
 *    （改动点集中在 `LINE_fetchPub`，注释里标了）；
 * 3. 正文提取是**通用猜测**（`hlsUrl` / `videoUrl` / `x.m3u8` / 选集 JSON），站点写法不同就得改。
 */

export type SkeletonForm = 'video-line' | 'video-player' | 'article';

/** 形态选项（UI 选型卡片与 CLI 共用一份文案） */
export const SKELETON_FORMS: ReadonlyArray<{
  form: SkeletonForm;
  label: string;
  desc: string;
  /** 产出的 `type`（RSS 订阅源） */
  type: 0 | 2;
}> = [
  {
    form: 'video-line',
    label: '视频 · 线路池 + 直链（type=2）',
    desc: '播放页里有 hlsUrl/videoUrl/m3u8；正文规则只输出纯 URL（可带 ,{headers}），起播最快',
    type: 2,
  },
  {
    form: 'video-player',
    label: '视频 · 线路池 + 自绘播放器（type=0）',
    desc: '页面自带播放器 / 需要选集与自动下一集；正文规则输出整页 HTML（含播放器脚本）',
    type: 0,
  },
  {
    form: 'article',
    label: '网页 · 文章列表（type=0）',
    desc: '普通资讯/图文站：列表 ruleArticles + 正文 ruleContent 出 HTML',
    type: 0,
  },
];

export interface SkeletonSpec {
  form: SkeletonForm;
  /** 源名称（`sourceName`） */
  sourceName: string;
  /** 站点主页（`sourceUrl`，相对地址基准；同时作为默认线路） */
  sourceUrl: string;
  /** 线路池 / 发布页（一行一个；首个作为默认线路，全部写进 loginUrl 的发布页候选） */
  lines?: string[];
  /** 发布页 `encodedData` 里的站点标识（留空 = 取第一个站点的全部 url） */
  siteKey?: string;
  /** 请求头 UA（默认桌面 Chrome） */
  ua?: string;
  /** 列表容器（`ruleArticles`） */
  listSelector?: string;
  titleSelector?: string;
  linkSelector?: string;
  imageSelector?: string;
  /** 正文规则（article 形态用；留空给占位选择器） */
  contentSelector?: string;
  /** 搜索地址（留空则骨架里不写 `searchUrl`） */
  searchUrl?: string;
}

export interface SkeletonNote {
  /** 字段路径（与工坊字段同名，便于对照） */
  path: string;
  text: string;
}

export interface SkeletonStep {
  id: 'shape' | 'line' | 'list' | 'article' | 'lint';
  label: string;
  hint: string;
}

export interface SourceSkeleton {
  form: SkeletonForm;
  raw: Record<string, unknown>;
  notes: SkeletonNote[];
  steps: SkeletonStep[];
  /** 生成时发现的问题（不阻断：骨架仍然给，但必须让人看见） */
  warnings: string[];
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** 播放器 HTML（`type=0`）：只用双引号写属性，`__EPISODES__` 由规则侧替换成 JSON */
const PLAYER_LINES: readonly string[] = [
  '<style>',
  ' *{box-sizing:border-box}',
  ' body{margin:0;background:#0b0b0f;color:#eee;font-family:-apple-system,system-ui,sans-serif}',
  ' #stage{position:relative;width:100%;max-width:calc(72vh*16/9);margin:0 auto;aspect-ratio:16/9;max-height:72vh;background:#000;overflow:hidden}',
  ' #stage.port{width:calc(72vh*9/16);height:72vh;aspect-ratio:9/16;max-width:100%;margin:0 auto}',
  ' #v{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000}',
  ' .bar{padding:8px 12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-bottom:1px solid #222}',
  ' .sw{display:flex;align-items:center;gap:6px;font-size:13px;user-select:none}',
  ' #eps{padding:10px 12px;display:flex;gap:8px;flex-wrap:wrap;max-height:34vh;overflow:auto}',
  '</style>',
  '<div id="stage"><video id="v" controls autoplay muted playsinline webkit-playsinline></video></div>',
  '<div class="bar">',
  '  <b id="ttl"></b>',
  '  <button onclick="prevEp()">◀上一集</button>',
  '  <button onclick="nextEp()">下一集▶</button>',
  '  <label class="sw"><input type="checkbox" id="autonext">自动下一集</label>',
  '</div>',
  '<div id="msg"></div><div id="eps"></div>',
  '<script>',
  'var EPISODES = __EPISODES__, CUR = 0, hls = null;',
  "var v = document.getElementById('v'), msg = document.getElementById('msg');",
  "function show(t){ msg.textContent = t || ''; }",
  'function tryPlay(){',
  '  var p = v.play();',
  '  if (!p || !p.catch) { show(""); return; }',
  '  p.catch(function(){ v.muted = true; var q = v.play(); if (q && q.catch) q.catch(function(){ show("▶ 点击画面开始播放"); }); else show(""); });',
  '}',
  'function unmuteOnce(){',
  '  document.removeEventListener("click", unmuteOnce);',
  '  document.removeEventListener("touchstart", unmuteOnce);',
  '  try { v.muted = false; } catch (e) {}',
  '  try { var p = v.play(); if (p && p.catch) p.catch(function(){}); } catch (e) {}',
  '}',
  'document.addEventListener("click", unmuteOnce);',
  'document.addEventListener("touchstart", unmuteOnce);',
  'var AN = document.getElementById("autonext");',
  'try { AN.checked = localStorage.getItem("autoNext") === "1"; } catch (e) {}',
  'AN.onchange = function(){',
  '  try { localStorage.setItem("autoNext", AN.checked ? "1" : "0"); } catch (e) {}',
  '  show(AN.checked ? "自动下一集：开" : "自动下一集：关"); setTimeout(function(){ show(""); }, 1200);',
  '};',
  'v.addEventListener("ended", function(){ if (AN && AN.checked) nextEp(); });',
  'function play(i){',
  '  if (i < 0 || i >= EPISODES.length) { show("没有更多剧集"); return; }',
  '  CUR = i; var e = EPISODES[i];',
  '  document.getElementById("ttl").textContent = e.t;',
  '  show("加载中 " + e.t);',
  '  if (hls) { hls.destroy(); hls = null; }',
  '  if (window.Hls && Hls.isSupported()) {',
  '    hls = new Hls({ enableWorker: true, lowLatencyMode: false });',
  '    hls.loadSource(e.u); hls.attachMedia(v);',
  '    hls.on(Hls.Events.MANIFEST_PARSED, function(){ show(""); tryPlay(); });',
  '    hls.on(Hls.Events.ERROR, function(a, d){',
  '      if (!d.fatal) return;',
  '      show("错误：" + d.details);',
  '      if (d.type === "networkError" && hls) hls.startLoad();',
  '      else if (d.type === "mediaError" && hls) hls.recoverMediaError();',
  '    });',
  '  } else if (v.canPlayType("application/vnd.apple.mpegurl")) { v.src = e.u; tryPlay(); }',
  '}',
  'function prevEp(){ play(CUR - 1); }',
  'function nextEp(){ play(CUR + 1); }',
  'var box = document.getElementById("eps");',
  'for (var i = 0; i < EPISODES.length; i++) {',
  '  (function(idx){',
  '    var b = document.createElement("button");',
  '    b.textContent = EPISODES[idx].t;',
  '    b.onclick = function(){ play(idx); };',
  '    box.appendChild(b);',
  '  })(i);',
  '}',
  'v.addEventListener("loadedmetadata", function(){',
  '  document.getElementById("stage").className = (v.videoHeight > v.videoWidth) ? "port" : "";',
  '});',
  'play(0);',
  '</script>',
];

function normUrl(u: string): string {
  return String(u ?? '').trim().replace(/\/+$/, '');
}

function isHttp(u: string): boolean {
  return /^https?:\/\//i.test(u);
}

/** 线路池归一：去空、去重、只留 http(s)、去掉尾斜杠 */
export function normalizeLines(lines: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of lines ?? []) {
    for (const piece of String(raw ?? '').split(/[\n,，\s]+/)) {
      const u = normUrl(piece);
      if (!isHttp(u) || out.includes(u)) continue;
      out.push(u);
    }
  }
  return out;
}

/**
 * jsLib：线路池的**纯函数**（读源变量、拼地址）。
 * ⚠️ jsLib 里看不到 `java`：发请求的函数必须写 `loginUrl`（技能 §2.3）。
 */
function lineLib(defaultLine: string): string {
  const def = JSON.stringify(defaultLine);
  return [
    '// 线路池（源变量）：{"line":"当前线路","lines":["候选线路…"]}',
    '// ⚠️ jsLib 里看不到 java：要发请求的函数写在 loginUrl',
    'function LINE_data() {',
    '  try {',
    "    var d = JSON.parse(String(source.getVariable() || '{}'));",
    "    return d && typeof d === 'object' ? d : {};",
    '  } catch (e) { return {}; }',
    '}',
    'function LINE_list() {',
    '  var d = LINE_data(), raw = d.lines, out = [];',
    "  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = []; } }",
    '  if (raw && raw.length) {',
    '    for (var i = 0; i < raw.length; i++) {',
    "      var u = String(raw[i] || '').replace(/\\/+$/, '');",
    "      if (u.indexOf('http') === 0 && out.indexOf(u) < 0) out.push(u);",
    '    }',
    '  }',
    '  return out;',
    '}',
    'function LINE_base() {',
    "  var d = LINE_data(), u = String(d.line || '').replace(/\\/+$/, '');",
    "  if (u.indexOf('http') !== 0) { var l = LINE_list(); u = l.length ? l[0] : ''; }",
    `  return u || ${def};`,
    '}',
    'function LINE_join(path) {',
    "  var p = String(path || ''), b = LINE_base.call(this);",
    "  if (p.indexOf('http') === 0) return p;",
    "  return b + (p.charAt(0) === '/' ? p : '/' + p);",
    '}',
  ].join('\n');
}

/**
 * loginUrl：线路面板（取线路 / 测速 / 切线路）。
 * 发请求的函数都在这里（`java.connect` / `java.ajaxAll` / `java.toast`）。
 */
function lineLoginJs(pubs: string[], siteKey: string): string {
  return [
    '// 线路面板：发布页 → 线路池 → 并发测速 → 选最快（结果写进源变量）',
    '// ⚠️ 这里的函数可以用 java.*；纯逻辑（LINE_base / LINE_list）在 jsLib',
    `var LINE_PUBS = ${JSON.stringify(pubs)};`,
    `var LINE_SITE = ${JSON.stringify(siteKey)};`,
    'function LINE_saveLines(list) {',
    '  var d = LINE_data();',
    "  d.lines = JSON.stringify(list || []);",
    '  source.setVariable(JSON.stringify(d));',
    '}',
    'function LINE_fetchPub() {',
    '  // ★ 发布页解析只覆盖「encodedData = base64(JSON)」这一种导航站；别家形态改这里',
    '  for (var i = 0; i < LINE_PUBS.length; i++) {',
    '    try {',
    "      var body = String(java.connect(LINE_PUBS[i], source.getHeaderMap()).body() || '');",
    '      var m = body.match(/encodedData\\s*=\\s*([\'"])([^\'"]+)\\1/);',
    '      if (!m) continue;',
    '      var arr = JSON.parse(decodeURIComponent(java.base64Decode(m[2])));',
    '      for (var k = 0; k < arr.length; k++) {',
    '        if (LINE_SITE && String(arr[k].name) !== LINE_SITE) continue;',
    '        var urls = arr[k].urls || [], out = [];',
    '        for (var u = 0; u < urls.length; u++) {',
    "          var x = String(urls[u].url || '').replace(/\\/+$/, '');",
    "          if (x.indexOf('http') === 0 && out.indexOf(x) < 0) out.push(x);",
    '        }',
    '        if (out.length) return out;',
    '      }',
    '    } catch (e) {}',
    '  }',
    '  return [];',
    '}',
    'function LINE_writeLine(u) {',
    '  var d = LINE_data();',
    "  d.line = String(u || '').replace(/\\/+$/, '');",
    '  source.setVariable(JSON.stringify(d));',
    '  return d.line;',
    '}',
    'function LINE_pickFastest() {',
    '  var list = LINE_list();',
    '  if (!list.length) return null;',
    '  var hdr = JSON.stringify(source.getHeaderMap() || {});',
    '  var reqs = [];',
    '  for (var i = 0; i < list.length; i++) {',
    '    reqs.push(list[i] + "/?t=" + Date.now() + ",{\\"headers\\":" + hdr + ",\\"timeout\\":8000}");',
    '  }',
    '  var best = -1, bestMs = 1e9;',
    '  try {',
    '    var rs = java.ajaxAll(reqs) || [];',
    '    for (var j = 0; j < rs.length; j++) {',
    '      var ms = rs[j] && rs[j].callTime ? parseInt(rs[j].callTime(), 10) : 1e9;',
    "      var got = rs[j] && rs[j].body ? String(rs[j].body() || '') : '';",
    '      if (!(ms >= 0) || !got) ms = 1e9;',
    "      try { source.put('sp' + j, ms === 1e9 ? '超时' : ms + 'ms'); } catch (e2) {}",
    '      if (ms < bestMs) { bestMs = ms; best = j; }',
    '    }',
    '  } catch (e) {}',
    '  if (best < 0) return null;',
    '  LINE_writeLine(list[best]);',
    '  return { line: list[best], ms: bestMs };',
    '}',
    'function LINE_fetch() {',
    '  var got = LINE_fetchPub();',
    '  if (got.length) LINE_saveLines(got);',
    '  var r = LINE_pickFastest();',
    '  java.toast(r ? "已选最快线路：" + r.line + " " + r.ms + "ms" : "没测出可用线路：检查发布页或手填线路");',
    '}',
    'function LINE_test() {',
    '  var r = LINE_pickFastest();',
    '  java.toast(r ? "最快线路：" + r.line + " " + r.ms + "ms" : "测速失败：线路都不通");',
    '}',
    'function LINE_switch(i) {',
    '  var list = LINE_list();',
    '  if (!list[i]) { java.toast("没有这条线路"); return; }',
    '  java.toast("已切换到 " + LINE_writeLine(list[i]));',
    '}',
    'function LINE_label(i) {',
    '  var list = LINE_list();',
    "  var ms = '';",
    "  try { ms = String(source.get('sp' + i) || ''); } catch (e) {}",
    '  var u = list[i] ? String(list[i]).replace(/^https?:\\/\\//, "") : "（未获取）";',
    '  return "线路" + (i + 1) + "：" + u + (ms ? " ⚡" + ms : "");',
    '}',
  ].join('\n');
}

function loginUiJson(lineCount: number): string {
  const rows: Array<Record<string, string>> = [
    { name: 'pub', type: 'text', action: '', helpText: '发布页/导航页地址（多个用逗号分隔）' },
    { name: 'fetchBtn', type: 'button', action: 'LINE_fetch()', viewName: "'🧭 一键获取线路并测速'" },
    { name: 'testBtn', type: 'button', action: 'LINE_test()', viewName: "'⏱ 重新测速'" },
  ];
  for (let i = 0; i < Math.min(Math.max(lineCount, 1), 4); i++) {
    rows.push({ name: `line${i}`, type: 'button', action: `LINE_switch(${i})`, viewName: `LINE_label(${i})` });
  }
  return JSON.stringify(rows);
}

/** 播放器 jsLib：把 `PLAYER_LINES` 拼成 HTML（`__EPISODES__` 运行时替换） */
function playerLib(): string {
  return [
    '// 自绘播放器：只替换 EPISODES 占位符，其余是静态 HTML',
    `var PLAYER_LINES = ${JSON.stringify(PLAYER_LINES)};`,
    'function PLAYER_html(eps) {',
    "  return PLAYER_LINES.join('\\n').replace('__EPISODES__', JSON.stringify(eps || []));",
    '}',
  ].join('\n');
}

/** 正文/文章默认占位选择器 */
const DEFAULTS = {
  list: '.list .item',
  title: '.title@text',
  link: 'a@href',
  image: 'img@data-src',
  content: '.article-content',
} as const;

function notesFor(form: SkeletonForm): SkeletonNote[] {
  const common: SkeletonNote[] = [
    { path: 'sourceUrl', text: '站点主页；相对地址的拼接基准（RSS 源叫 sourceUrl，不是 bookSourceUrl）' },
    { path: 'header', text: '必须是 JSON 对象字符串（写成对象会被静默丢弃）；UA 与真实访问一致才不容易被风控' },
  ];
  if (form === 'article') {
    return common.concat([
      { path: 'type', text: '0 = 网页/订阅：正文规则输出 HTML（可含脚本）' },
      { path: 'ruleArticles', text: '列表容器：命中的是「每一条」的根；命中 1 个（整页大盒）= 列表只有 1 条' },
      { path: 'ruleLink', text: '相对列表节点取链接；懒加载图优先 @data-src / @data-original' },
      { path: 'ruleNextPage', text: '配了就必须让入口地址有 {{page}} 或规则能取到下一页链接，否则永远第一页（L122）' },
      { path: 'ruleContent', text: '正文在文章页上求值；要剥导航就把选择器收紧到正文容器' },
    ]);
  }
  const line: SkeletonNote[] = [
    { path: 'type', text: form === 'video-line' ? '2 = 视频直链：ruleContent 必须只输出 URL（出 HTML = 黑屏 0:00，L125）' : '0 = 网页/订阅：ruleContent 输出整页 HTML 播放器' },
    { path: 'loginUi', text: 'JSON 数组字符串；按钮 action 是 loginUrl 里的函数名（LINE_fetch / LINE_test / LINE_switch）' },
    { path: 'loginUrl', text: '线路面板脚本：发布页解析 + 并发测速 + 写回源变量；只有这里能用 java.*' },
    { path: 'jsLib', text: '纯函数（LINE_base/LINE_list）：读源变量、拼地址；规则里用 LINE_base.call(this) 调' },
    { path: 'sortUrl', text: '分类表：`名称::地址` 多行；这里用 @js: 按当前线路拼，换线路不用改规则' },
    { path: 'variableComment', text: '源变量说明（line = 当前线路；lines = 候选线路 JSON）' },
    { path: 'ruleArticles', text: '列表容器：站点真实结构要在「列表」tab 取一页后改成命中的选择器' },
    { path: 'ruleNextPage', text: '下一页：`{{page}}` 递增或 `.pager a.next@href`；都不给就只第一页（L122）' },
  ];
  return common.concat(line);
}

function stepsFor(form: SkeletonForm): SkeletonStep[] {
  const steps: SkeletonStep[] = [
    { id: 'shape', label: '① 选型与站点', hint: '形态决定 type 与正文输出契约；错型则后面全白做' },
  ];
  if (form !== 'article') {
    steps.push({ id: 'line', label: '② 线路与测速', hint: '发布页 → 线路池 → 并发测速选最快；测速看的是 callTime 而不是 HTTP 200' });
  }
  steps.push({ id: 'list', label: form === 'article' ? '② 列表页' : '③ 列表页', hint: 'ruleArticles 命中条数 = 列表是否成立' });
  steps.push({ id: 'article', label: form === 'article' ? '③ 正文页' : '④ 正文页', hint: form === 'video-line' ? '正文要输出纯直链（可带 ,{headers}），不是 HTML' : '正文/播放器能出可播地址' });
  steps.push({ id: 'lint', label: form === 'article' ? '④ 自检并应用' : '⑤ 自检并应用', hint: '同一份 lint 判据（L100–L130）：ERROR 必须清零再保存' });
  return steps;
}

/** 生成骨架（纯函数：同输入同输出，不联网、不读盘） */
export function buildSourceSkeleton(spec: SkeletonSpec): SourceSkeleton {
  const warnings: string[] = [];
  const form: SkeletonForm = SKELETON_FORMS.some((f) => f.form === spec.form) ? spec.form : 'video-line';
  const sourceUrl = normUrl(spec.sourceUrl);
  const lines = normalizeLines(spec.lines?.length ? spec.lines : [sourceUrl]);
  const sourceName = String(spec.sourceName ?? '').trim() || '·新建源';
  const ua = String(spec.ua ?? '').trim() || DEFAULT_UA;
  const header = JSON.stringify({ 'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9' });

  if (!isHttp(sourceUrl)) {
    warnings.push('站点主页不是 http(s) 地址：相对地址无法补全，保存前必须填真实地址（L102）');
  }
  if (!lines.length) {
    warnings.push('线路池为空：骨架用站点主页当默认线路；换域名时要改这里或走「发布页取线路」');
  }
  if (!String(spec.listSelector ?? '').trim()) {
    warnings.push('列表容器用的是占位选择器 —— 必须在「列表」tab 取一页试跑后改成真实结构');
  }
  if (form === 'video-line') {
    warnings.push('正文提取是按 `hlsUrl` / `videoUrl` / `*.m3u8` 的通用猜测：站点写法不同就得改 ruleContent');
  }

  const pick = (v: string | undefined, d: string): string => String(v ?? '').trim() || d;

  if (form === 'article') {
    const raw: Record<string, unknown> = {
      sourceUrl,
      sourceName,
      type: 0,
      enabled: true,
      enabledCookieJar: true,
      singleUrl: false,
      articleStyle: 0,
      enableJs: true,
      loadWithBaseUrl: true,
      showWebLog: false,
      preload: false,
      cacheFirst: false,
      header,
      ruleArticles: pick(spec.listSelector, DEFAULTS.list),
      ruleTitle: pick(spec.titleSelector, DEFAULTS.title),
      ruleLink: pick(spec.linkSelector, DEFAULTS.link),
      ruleImage: pick(spec.imageSelector, DEFAULTS.image),
      ruleNextPage: '.pager a.next@href',
      ruleContent: pick(spec.contentSelector, DEFAULTS.content),
      ...(String(spec.searchUrl ?? '').trim() ? { searchUrl: String(spec.searchUrl).trim() } : {}),
      sourceComment: '向导生成（#1031）：普通文章列表源。占位选择器需在「列表」tab 试跑后改。',
    };
    return { form, raw, notes: notesFor(form), steps: stepsFor(form), warnings };
  }

  const lineBase = lineLib(lines[0] ?? sourceUrl);
  const isPlayer = form === 'video-player';
  const jsLib = isPlayer ? `${lineBase}\n\n${playerLib()}` : lineBase;
  const noteList = notesFor(form);

  const sortUrlJs = [
    '@js:',
    '(function () {',
    '  var base = LINE_base.call(this);',
    "  return ['最近更新::' + base + '/latest/', '热门::' + base + '/hot/', '分类一::' + base + '/c/one/'].join('\\n');",
    '})()',
  ].join('\n');

  /** `type=2`：只输出纯 URL（可带 ,{headers}）；`type=0`：输出播放器 HTML */
  const contentJs = isPlayer
    ? [
        '@js:',
        '(function () {',
        "  var h = String(typeof result !== 'undefined' && String(result).trim() ? result : src);",
        '  var base = LINE_base.call(this), eps = [];',
        '  function pick(u) {',
        "    u = String(u || '').replace(/\\\\/g, '');",
        '    if (!u) return "";',
        "    if (u.indexOf('http') === 0) return u;",
        "    if (u.indexOf('//') === 0) return 'https:' + u;",
        "    return base + '/' + u.replace(/^\\/+/, '');",
        '  }',
        '  // ① 选集/播放列表 JSON：{name|title|t, url}（站点命名不同时改这条正则）',
        '  var re = /\\{[^{}]*"url"\\s*:\\s*"([^"]+)"[^{}]*\\}/g, mm;',
        '  while ((mm = re.exec(h))) {',
        '    var tm = mm[0].match(/"(?:name|title|t)"\\s*:\\s*"([^"]*)"/);',
        "    eps.push({ t: tm ? tm[1] : '第' + (eps.length + 1) + '集', u: pick(mm[1]) });",
        '  }',
        '  // ② 单直链：hlsUrl / videoUrl / *.m3u8|mp4',
        '  if (!eps.length) {',
        '    var sm = h.match(/["\\\'](?:hlsUrl|videoUrl|src|url)["\\\']\\s*[:=]\\s*["\\\']([^"\\\']+\\.(?:m3u8|mp4)[^"\\\']*)["\\\']/i);',
        "    if (sm) eps.push({ t: '正片', u: pick(sm[1]) });",
        '  }',
        '  if (!eps.length) {',
        '    return \'<div style="padding:16px;font-size:14px;line-height:1.7">没有从这一页解出播放地址。' +
          '<br>骨架的提取逻辑是通用猜测：把 ruleContent 里的 ① 选集 JSON / ② 单直链 换成站点的真实取法。</div>\';',
        '  }',
        '  return PLAYER_html(eps);',
        '})()',
      ].join('\n')
    : [
        '@js:',
        '(function () {',
        "  var h = String(typeof result !== 'undefined' && String(result).trim() ? result : src);",
        '  // ① 页面里写在 JS 变量里的直链（站点命名不同时改这条正则）',
        '  var m = h.match(/["\\\'](?:hlsUrl|videoUrl|url|src)["\\\']\\s*[:=]\\s*["\\\']([^"\\\']+\\.(?:m3u8|mp4)[^"\\\']*)["\\\']/i);',
        "  if (!m) return '';",
        "  var u = String(m[1]).replace(/\\\\/g, '');",
        "  if (u.indexOf('//') === 0) u = 'https:' + u;",
        "  if (u.indexOf('http') !== 0) u = LINE_join.call(this, u);",
        '  // ★ Referer 跟随当前线路（写死主域名 ⇒ 换线路后 403）；选项串是「一个逗号 + 一个 JSON」',
        "  var ref = LINE_base.call(this) + '/';",
        '  return u + \',{"headers":{"Referer":"\' + ref + \'","User-Agent":"\' + ' +
          JSON.stringify(ua) +
          ' + \'"}}\';',
        '})()',
      ].join('\n');

  const raw: Record<string, unknown> = {
    sourceUrl,
    sourceName,
    type: isPlayer ? 0 : 2,
    enabled: true,
    enabledCookieJar: true,
    singleUrl: false,
    articleStyle: 0,
    enableJs: true,
    loadWithBaseUrl: true,
    showWebLog: false,
    preload: false,
    cacheFirst: false,
    header,
    variableComment: '线路池：line = 当前线路；lines = 候选线路 JSON 数组（由 loginUrl 的「一键获取线路」写入）',
    loginUi: loginUiJson(lines.length),
    loginUrl: lineLoginJs(lines, String(spec.siteKey ?? '').trim()),
    jsLib,
    sortUrl: sortUrlJs,
    ruleArticles: pick(spec.listSelector, DEFAULTS.list),
    ruleTitle: pick(spec.titleSelector, DEFAULTS.title),
    ruleLink: pick(spec.linkSelector, DEFAULTS.link),
    ruleImage: pick(spec.imageSelector, DEFAULTS.image),
    ruleNextPage: '',
    ruleContent: contentJs,
    ...(String(spec.searchUrl ?? '').trim() ? { searchUrl: String(spec.searchUrl).trim() } : {}),
    sourceComment:
      '向导生成（#1031）：' +
      (isPlayer ? '线路池 + 自绘播放器（type=0）' : '线路池 + 直链（type=2）') +
      '。占位选择器与正文提取需按站点真实结构改写。',
  };

  // 线路数超过 4 时提示：面板按钮是静态行，多了应该改成动态 loginUi
  if (lines.length > 4) {
    noteList.push({
      path: 'loginUi',
      text: `线路池有 ${lines.length} 条，面板只给前 4 个切换按钮；再多就把 loginUi 改成 @js: 动态生成`,
    });
  }

  return { form, raw, notes: noteList, steps: stepsFor(form), warnings };
}
