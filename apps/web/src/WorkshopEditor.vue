<script setup lang="ts">
/**
 * WorkshopEditor —— 规则工坊嵌入版源编辑器（非浮窗）
 *
 * 三栏中的「中栏」：
 *  - Tab 按引擎类型加载（legado: 基本/搜索/发现/详情/目录/正文/段评；maccms: 基本/进阶）
 *  - JSON 源码（CodeField）+ 可视化字段表单（中文名(englishKey)，textarea）
 *  - 动作条：保存 / 另存为新源 / 导出 / 调试 / 回滚（+ 拷贝/粘贴/Cookie/登录/源变量/校验）
 *  - 字段编辑区双击进入增强编辑（CodeField：高亮/补全/字号/搜索）
 */
import { computed, onMounted, ref } from 'vue';
import { updateSource, setSourceState, verifySource, createSource, type SourceInfo, type SrcState } from './api';
import CodeField from './CodeField.vue';
import RuleFieldEditor from './RuleFieldEditor.vue';

const props = defineProps<{ source: SourceInfo }>();
const emit = defineEmits<{ (e: 'saved'): void; (e: 'debug'): void; (e: 'renamed', id: string): void }>();

const raw = ref<Record<string, unknown>>({});
const snapshot = ref(''); // 回滚基线（挂载时的源内容）
const tab = ref('json');
const jsonText = ref('');
const jsonError = ref('');
const saving = ref(false);
const saveMsg = ref('');

onMounted(async () => {
  try {
    const r = await fetch(`/api/sources/${encodeURIComponent(props.source.id)}`);
    const j = await r.json();
    raw.value = (j.raw ?? {}) as Record<string, unknown>;
  } catch {
    raw.value = {};
  }
  snapshot.value = JSON.stringify(raw.value, null, 2);
  jsonText.value = snapshot.value;
});

// ---- path 读写（支持 ruleSearch.bookList 等嵌套） ----
function getPath(path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), raw.value);
}
function setPath(path: string, val: unknown) {
  const keys = path.split('.');
  let o = raw.value as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] as string;
    if (o[k] == null || typeof o[k] !== 'object') o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1] as string] = val;
}
function field(path: string) {
  return computed<string>({
    get: () => {
      const v = getPath(path);
      return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    },
    set: (v: string) => setPath(path, v),
  });
}

// ---- Tab / 字段定义（字段集对照 Legado BookSource.kt / SearchRule / ExploreRule / BookInfoRule / TocRule / ContentRule 逐条提取） ----
interface FieldDef { path: string; label: string; rows?: number; long?: boolean }
interface TabDef { id: string; name: string; fields: FieldDef[]; note?: string }

const LEGADO_TABS: TabDef[] = [
  { id: 'basic', name: '基本', fields: [
    { path: 'bookSourceUrl', label: '源 URL (bookSourceUrl)' },
    { path: 'bookSourceName', label: '源名称 (bookSourceName)' },
    { path: 'bookSourceGroup', label: '源分组 (bookSourceGroup)' },
    // 源类型取值以 Legado `BookSourceType.kt` 为准：0 文本 / 1 音频 / 2 图片 /
    // 3 只提供下载服务的网站（文件）/ 4 视频 —— 共 **5** 类（此处文案曾漏掉「4视频」）
    { path: 'bookSourceType', label: '源类型 (bookSourceType)：0文本 1音频 2图片 3文件(下载站) 4视频' },
    { path: 'bookSourceComment', label: '源注释 (bookSourceComment)', rows: 4 },
    { path: 'bookUrlPattern', label: '书籍 URL 正则 (bookUrlPattern)' },
    { path: 'customOrder', label: '手动排序 (customOrder)' },
    { path: 'weight', label: '权重 (weight)' },
    { path: 'concurrentRate', label: '并发率 (concurrentRate)' },
    { path: 'header', label: '请求头 (header)', rows: 4 },
    { path: 'jsLib', label: 'JS 库 (jsLib)', rows: 6 },
    { path: 'loginUrl', label: '登录地址/JS (loginUrl)', rows: 4 },
    { path: 'loginUi', label: '登录界面 (loginUi)', rows: 4 },
    { path: 'loginCheckJs', label: '登录校验 JS (loginCheckJs)', rows: 3 },
    { path: 'coverDecodeJs', label: '封面解密 JS (coverDecodeJs)', rows: 3 },
    { path: 'variableComment', label: '源变量说明 (variableComment)', rows: 3 },
    { path: 'exploreScreen', label: '发现筛选 (exploreScreen)', rows: 2 },
    { path: 'enabledCookieJar', label: '启用 CookieJar (enabledCookieJar)' },
  ]},
  { id: 'search', name: '搜索', fields: [
    { path: 'searchUrl', label: '搜索地址 (searchUrl)', rows: 4 },
    { path: 'ruleSearch.checkKeyWord', label: '校验关键字 (checkKeyWord)' },
    { path: 'ruleSearch.bookList', label: '书籍列表 (bookList)', rows: 4 },
    { path: 'ruleSearch.name', label: '书籍名 (name)', rows: 2 },
    { path: 'ruleSearch.author', label: '作者 (author)', rows: 2 },
    { path: 'ruleSearch.kind', label: '分类 (kind)', rows: 2 },
    { path: 'ruleSearch.intro', label: '简介 (intro)', rows: 3 },
    { path: 'ruleSearch.lastChapter', label: '最新章节 (lastChapter)', rows: 2 },
    { path: 'ruleSearch.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleSearch.bookUrl', label: '书籍地址 (bookUrl)', rows: 2 },
    { path: 'ruleSearch.coverUrl', label: '封面 (coverUrl)', rows: 2 },
    { path: 'ruleSearch.wordCount', label: '字数 (wordCount)', rows: 2 },
  ]},
  { id: 'explore', name: '发现', fields: [
    { path: 'exploreUrl', label: '发现地址 (exploreUrl)', rows: 6 },
    { path: 'ruleExplore.bookList', label: '书籍列表 (bookList)', rows: 4 },
    { path: 'ruleExplore.name', label: '书籍名 (name)', rows: 2 },
    { path: 'ruleExplore.author', label: '作者 (author)', rows: 2 },
    { path: 'ruleExplore.kind', label: '分类 (kind)', rows: 2 },
    { path: 'ruleExplore.intro', label: '简介 (intro)', rows: 3 },
    { path: 'ruleExplore.lastChapter', label: '最新章节 (lastChapter)', rows: 2 },
    { path: 'ruleExplore.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleExplore.bookUrl', label: '书籍地址 (bookUrl)', rows: 2 },
    { path: 'ruleExplore.coverUrl', label: '封面 (coverUrl)', rows: 2 },
    { path: 'ruleExplore.wordCount', label: '字数 (wordCount)', rows: 2 },
  ]},
  { id: 'detail', name: '详情', fields: [
    { path: 'ruleBookInfo.init', label: '预处理 (init)', rows: 3 },
    { path: 'ruleBookInfo.name', label: '书籍名 (name)', rows: 2 },
    { path: 'ruleBookInfo.author', label: '作者 (author)', rows: 2 },
    { path: 'ruleBookInfo.intro', label: '简介 (intro)', rows: 4 },
    { path: 'ruleBookInfo.kind', label: '分类 (kind)', rows: 2 },
    { path: 'ruleBookInfo.lastChapter', label: '最新章节 (lastChapter)', rows: 2 },
    { path: 'ruleBookInfo.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleBookInfo.coverUrl', label: '封面 (coverUrl)', rows: 2 },
    { path: 'ruleBookInfo.tocUrl', label: '目录地址 (tocUrl)', rows: 2 },
    { path: 'ruleBookInfo.wordCount', label: '字数 (wordCount)', rows: 2 },
    { path: 'ruleBookInfo.canReName', label: '允许改名 (canReName)', rows: 2 },
    { path: 'ruleBookInfo.downloadUrls', label: '下载地址 (downloadUrls)', rows: 3 },
  ]},
  { id: 'toc', name: '目录', fields: [
    { path: 'ruleToc.preUpdateJs', label: '目录前置 JS (preUpdateJs)', rows: 4 },
    { path: 'ruleToc.chapterList', label: '目录列表 (chapterList)', rows: 4 },
    { path: 'ruleToc.chapterName', label: '章节名称 (chapterName)', rows: 2 },
    { path: 'ruleToc.chapterUrl', label: '章节地址 (chapterUrl)', rows: 2 },
    { path: 'ruleToc.formatJs', label: '章节名整理 JS (formatJs)', rows: 3 },
    { path: 'ruleToc.isVolume', label: '卷名 (isVolume)', rows: 2 },
    { path: 'ruleToc.isVip', label: 'VIP 标记 (isVip)', rows: 2 },
    { path: 'ruleToc.isPay', label: '付费标记 (isPay)', rows: 2 },
    { path: 'ruleToc.updateTime', label: '更新时间 (updateTime)', rows: 2 },
    { path: 'ruleToc.nextTocUrl', label: '目录下一页 (nextTocUrl)', rows: 2 },
  ]},
  { id: 'content', name: '正文', fields: [
    { path: 'ruleContent.content', label: '正文 (content)', rows: 5 },
    { path: 'ruleContent.title', label: '正文章节名 (title)', rows: 2 },
    { path: 'ruleContent.subContent', label: '副文规则 (subContent)', rows: 3 },
    { path: 'ruleContent.nextContentUrl', label: '正文下一页 (nextContentUrl)', rows: 2 },
    { path: 'ruleContent.webJs', label: '网页 JS (webJs)', rows: 3 },
    { path: 'ruleContent.sourceRegex', label: '源正则 (sourceRegex)', rows: 2 },
    { path: 'ruleContent.replaceRegex', label: '净化规则 (replaceRegex)', rows: 4 },
    { path: 'ruleContent.imageStyle', label: '图片样式 (imageStyle)：0默认 1FULL' },
    { path: 'ruleContent.imageDecode', label: '图片解密 JS (imageDecode)', rows: 3 },
    { path: 'ruleContent.payAction', label: '购买操作 (payAction)', rows: 3 },
    { path: 'ruleContent.callBackJs', label: '事件回调 JS (callBackJs)', rows: 3 },
  ]},
  { id: 'review', name: '段评', fields: [], note: '段评（章节评论）规则字段待对照 Legado 源码逐条核对后开放——不做无依据的字段猜测。' },
];

const MACCMS_TABS: TabDef[] = [
  { id: 'basic', name: '基本', fields: [
    { path: 'apiUrl', label: '接口地址 (apiUrl)' },
    { path: 'format', label: '接口类型 (format)：json / xml，留空自动推断' },
    { path: 'name', label: '名称 (name)' },
  ]},
  { id: 'adv', name: '进阶', fields: [
    { path: 'acClass', label: '分类接口 (acClass)' },
    { path: 'acList', label: '列表接口 (acList)' },
    { path: 'acDetail', label: '详情接口 (acDetail)' },
    { path: 'pgParam', label: '分页参数名 (pgParam)' },
    { path: 'playUrl', label: '播放解析 (playUrl)', long: true },
    { path: 'encode', label: '编码 (encode)' },
    { path: 'header', label: '请求头 (header)', long: true },
  ]},
];

const isCms = computed(() => props.source.kind === 'maccms');
const tabs = computed<TabDef[]>(() =>
  [{ id: 'json', name: 'JSON 源码', fields: [] as FieldDef[] }].concat(isCms.value ? MACCMS_TABS : LEGADO_TABS),
);
const curTab = computed(() => tabs.value.find((t) => t.id === tab.value));

// ---- 设置栏开关（SourceState，走 API 实时生效） ----
async function toggleState(field: keyof SrcState, val: boolean) {
  const r = await setSourceState(props.source.id, { [field]: val });
  props.source.state = r.state;
}

// ---- JSON 视图 ----
function syncJsonToRaw() {
  jsonError.value = '';
  try {
    raw.value = JSON.parse(jsonText.value) as Record<string, unknown>;
  } catch (e) {
    jsonError.value = 'JSON 语法错误：' + String(e instanceof Error ? e.message : e);
  }
}
function switchTab(id: string) {
  if (tab.value === 'json' && id !== 'json') syncJsonToRaw();
  if (jsonError.value) return; // JSON 有错时不允许切走
  tab.value = id;
  if (id === 'json') jsonText.value = JSON.stringify(raw.value, null, 2);
}

// ---- 动作条 ----
async function save() {
  saving.value = true;
  saveMsg.value = '';
  if (tab.value === 'json') syncJsonToRaw();
  if (jsonError.value) { saving.value = false; return; }
  try {
    await updateSource(props.source.id, raw.value);
    snapshot.value = JSON.stringify(raw.value, null, 2);
    saveMsg.value = '已保存并重新编译';
    emit('saved');
  } catch (e) {
    saveMsg.value = '保存失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    saving.value = false;
  }
}

async function saveAsNew() {
  if (tab.value === 'json') syncJsonToRaw();
  if (jsonError.value) return;
  try {
    const r = await createSource(raw.value);
    saveMsg.value = `已另存为新源：${r.name || r.id}（id: ${r.id}）`;
    emit('renamed', r.id);
  } catch (e) {
    saveMsg.value = '另存失败：' + String(e instanceof Error ? e.message : e);
  }
}

function exportSource() {
  if (tab.value === 'json') syncJsonToRaw();
  const blob = new Blob([JSON.stringify(raw.value, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(props.source.name || props.source.id).replace(/[\\/:*?"<>|]/g, '_')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  saveMsg.value = '已导出源 JSON';
}

function rollback() {
  if (!confirm('回滚到打开编辑器时的内容？（之后的修改将丢失）')) return;
  raw.value = JSON.parse(snapshot.value) as Record<string, unknown>;
  jsonText.value = snapshot.value;
  jsonError.value = '';
  saveMsg.value = '已回滚';
}

function doDebug() {
  if (tab.value === 'json') syncJsonToRaw();
  if (jsonError.value) return;
  emit('debug');
}

// ---- 拷贝源 / 粘贴源 ----
async function copySource() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(raw.value, null, 2));
    saveMsg.value = '已拷贝源 JSON 到剪贴板';
  } catch {
    saveMsg.value = '拷贝失败（剪贴板不可用）';
  }
}
async function pasteSource() {
  try {
    const text = await navigator.clipboard.readText();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    raw.value = parsed;
    if (tab.value === 'json') jsonText.value = JSON.stringify(parsed, null, 2);
    saveMsg.value = '已从剪贴板粘贴';
  } catch (e) {
    saveMsg.value = '粘贴失败：' + String(e instanceof Error ? e.message : e);
  }
}

// ---- 源变量 ----
async function editVariable() {
  try {
    const r = await fetch(`/api/sources/${encodeURIComponent(props.source.id)}/variable`);
    const j = await r.json();
    const v = prompt('设置源变量（source.getVariable() 读取；聚合类源通常粘贴 JSON 配置）', j.value ?? '');
    if (v === null) return;
    await fetch(`/api/sources/${encodeURIComponent(props.source.id)}/variable`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: v }),
    });
    saveMsg.value = '源变量已保存（对下一次搜索生效）';
  } catch (e) {
    saveMsg.value = '源变量保存失败：' + String(e);
  }
}

// ---- Cookie（源登录态；Legado CookieStore 的文本形式）----
/**
 * 工具栏「Cookie」按钮：读/写该源的 Cookie。
 *
 * 此前模板里 @click="editCookies" 指向了一个**不存在的函数**——按钮点下去毫无反应
 * （Vue 只在控制台警告 property was accessed but is not defined）。这里补齐实现。
 * 接受两种输入（都归一成 `k=v; k=v` 再提交，服务端就是按这个文本形式存的）：
 *   · 文本 `a=b; c=d`（从浏览器 DevTools 直接拷）
 *   · JSON 对象 `{"a":"b"}`（从「编辑此 Cookie」类插件导出）
 */
async function editCookies() {
  const id = encodeURIComponent(props.source.id);
  try {
    const cur = (await (await fetch(`/api/sources/${id}/cookies`)).json()) as { cookie?: string };
    const v = prompt(
      '设置该源的 Cookie（登录态）。\n· 可直接粘贴 "a=b; c=d" 文本\n· 也可粘贴 JSON 对象 {"a":"b"}\n· 清空该源 Cookie：把内容删光后点确定',
      cur.cookie ?? '',
    );
    if (v === null) return;
    let text = v.trim();
    if (text.startsWith('{')) {
      try {
        const o = JSON.parse(text) as Record<string, unknown>;
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('不是对象');
        text = Object.entries(o).map(([k, val]) => `${k}=${String(val)}`).join('; ');
      } catch {
        saveMsg.value = 'Cookie 不是合法 JSON 对象，已取消保存';
        return;
      }
    }
    const r = await fetch(`/api/sources/${id}/cookies`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cookie: text }),
    });
    const j = (await r.json()) as { error?: string; cookie?: string };
    if (!r.ok) throw new Error(String(j.error ?? r.status));
    const n = (j.cookie ?? '').split(';').filter((x) => x.includes('=')).length;
    saveMsg.value = n ? `Cookie 已保存（${n} 条，对后续请求生效）` : 'Cookie 已清空';
  } catch (e) {
    saveMsg.value = 'Cookie 保存失败：' + String(e instanceof Error ? e.message : e);
  }
}

// ---- 登录（Legado BaseSource.login）：服务端优先，需浏览器时转桌面桥 ----
const desktopLogin = (
  window as unknown as {
    yuedu?: { login?: (id: string, url: string, bookSourceUrl?: string) => Promise<{ ok: boolean; cookie?: string; error?: string }> };
  }
).yuedu;
const loginable = computed(() => !!props.source.loginUrl);
const logining = ref(false);

async function saveLoginCookie(cookie: string) {
  const r = await fetch(`/api/sources/${encodeURIComponent(props.source.id)}/cookies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cookie }),
  });
  if (!r.ok) throw new Error(String((await r.json()).error ?? r.status));
}

async function doLogin() {
  if (logining.value) return;
  logining.value = true;
  const id = encodeURIComponent(props.source.id);
  try {
    const info = (await (await fetch(`/api/sources/${id}/login`)).json()) as {
      kind?: string;
      needBrowser?: boolean;
      url?: string | null;
    };
    if (info.kind === 'none' || !info.kind) {
      saveMsg.value = '该源未配置 loginUrl（可直接导入 Cookie）';
      return;
    }
    // ① 服务端能跑的纯 HTTP 登录脚本 → 直接执行（桌面端没开也能用）
    if (info.kind === 'js') {
      const r = (await (
        await fetch(`/api/sources/${id}/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).json()) as { ok?: boolean; action?: string; count?: number; message?: string };
      if (r.ok) {
        saveMsg.value = `登录成功，已保存 ${r.count ?? 0} 条 Cookie`;
        return;
      }
      if (r.action !== 'browser') {
        saveMsg.value = '登录未完成：' + (r.message ?? '未知原因');
        return;
      }
    }
    // ② 需要浏览器：桌面端有桥就走桥（登录页 URL 由服务端给出）
    if (!desktopLogin?.login) {
      saveMsg.value = info.needBrowser
        ? '该源登录依赖浏览器（java.startBrowserAwait 等），请在桌面端完成登录'
        : `该源用登录页登录（${info.url ?? props.source.loginUrl}），请在桌面端打开登录窗口`;
      return;
    }
    const r = await desktopLogin.login(props.source.id, info.url || props.source.loginUrl || props.source.id, props.source.id);
    if (!r.ok || !r.cookie) {
      saveMsg.value = '登录未完成：' + (r.error ?? '未获取到 Cookie');
      return;
    }
    await saveLoginCookie(r.cookie);
    saveMsg.value = `登录成功，已保存 ${r.cookie.split(';').length} 条 Cookie`;
  } catch (e) {
    saveMsg.value = '登录失败：' + String(e instanceof Error ? e.message : e);
  } finally {
    logining.value = false;
  }
}

// ---- 登录信息（账号/密码）：免浏览器登录脚本经 source.getLoginInfoMap() 读取 ----
async function editLoginInfo() {
  try {
    const id = encodeURIComponent(props.source.id);
    const cur = (await (await fetch(`/api/sources/${id}/login-info`)).json()) as { info?: Record<string, string> };
    const v = prompt(
      '填写该源的登录信息（JSON，键名须与源脚本一致，例：{"账号":"xxx","密码":"yyy"}）。\n脚本里用 source.getLoginInfoMap().get("账号") 读取。',
      JSON.stringify(cur.info ?? {}),
    );
    if (v === null) return;
    let parsed: Record<string, string>;
    try {
      parsed = JSON.parse(v) as Record<string, string>;
    } catch {
      saveMsg.value = '登录信息必须是合法 JSON';
      return;
    }
    const r2 = await fetch(`/api/sources/${id}/login-info`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ info: parsed }),
    });
    if (!r2.ok) throw new Error(String((await r2.json()).error ?? r2.status));
    saveMsg.value = '登录信息已保存（对下一次登录生效）';
  } catch (e) {
    saveMsg.value = '登录信息保存失败：' + String(e);
  }
}

// ---- 在线校验 ----
const verifying = ref(false);
const verifyMsg = ref('');
async function doVerify() {
  verifying.value = true;
  verifyMsg.value = '';
  try {
    const r = await verifySource(props.source.id, { keyword: '我的' });
    const stageText = Object.entries(r.stages)
      .map(([k, v]) => `${k}:${v?.ok ? '✓' : '✗' + (v?.error ?? '')}`)
      .join(' ');
    verifyMsg.value = `${r.ok ? '✅' : '❌'} ${r.message}（${r.respondTime}ms） ${stageText}`;
  } catch (e) {
    verifyMsg.value = '校验失败：' + String(e);
  } finally {
    verifying.value = false;
  }
}

defineExpose({ syncJsonToRaw });
</script>

<template>
  <div class="we card">
    <!-- 头：源标识 + 开关 -->
    <div class="we-head">
      <strong>编辑{{ isCms ? ' MacCMS 影视源' : '书源' }}</strong>
      <span class="tag acc">{{ source.kind }}</span>
      <label class="we-toggle"><input type="checkbox" :checked="source.state.enabled" @change="toggleState('enabled', ($event.target as HTMLInputElement).checked)" /> 启用</label>
      <label class="we-toggle"><input type="checkbox" :checked="source.state.searchEnabled" @change="toggleState('searchEnabled', ($event.target as HTMLInputElement).checked)" /> 搜索</label>
      <label class="we-toggle"><input type="checkbox" :checked="source.state.exploreEnabled" @change="toggleState('exploreEnabled', ($event.target as HTMLInputElement).checked)" /> 发现</label>
      <span style="flex: 1"></span>
      <button class="btn mini" @click="editVariable">源变量</button>
      <button class="btn mini" @click="editCookies">Cookie</button>
      <button v-if="loginable" class="btn mini" @click="editLoginInfo">登录信息</button>
      <button v-if="loginable" class="btn mini" :disabled="logining" @click="doLogin">{{ logining ? '登录中…' : '登录' }}</button>
    </div>

    <!-- Tab 行 -->
    <div class="we-tabs">
      <button v-for="t in tabs" :key="t.id" class="we-tab" :class="{ on: tab === t.id }" @click="switchTab(t.id)">{{ t.name }}</button>
    </div>

    <!-- 编辑区 -->
    <div class="we-body">
      <template v-if="tab === 'json'">
        <CodeField v-model="jsonText" :rows="26" />
        <div v-if="jsonError" class="err-text" style="margin-top: 6px">{{ jsonError }}</div>
      </template>
      <template v-else-if="curTab">
        <div v-if="curTab.note" class="card empty">{{ curTab.note }}</div>
        <div v-for="f in curTab.fields" :key="f.path" class="we-field">
          <label>{{ f.label }}</label>
          <RuleFieldEditor
            v-model="field(f.path).value"
            :rows="f.rows ?? (f.long ? 5 : 2)"
            :label="f.label"
          />
        </div>
        <div class="we-hint">所有字段均支持 JS 规则；双击编辑区进入增强编辑（语法高亮 / 补全 / 字号 / 快捷符号 / 格式化）。</div>
      </template>
    </div>

    <!-- 动作条 -->
    <div class="we-actions">
      <button class="btn sm primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '💾 保存' }}</button>
      <button class="btn sm" @click="saveAsNew">另存为新源</button>
      <button class="btn sm" @click="exportSource">导出</button>
      <button class="btn sm" @click="doDebug">▶ 调试</button>
      <button class="btn sm" @click="rollback">↩ 回滚</button>
      <span class="v-sep"></span>
      <button class="btn sm ghost" @click="copySource">拷贝源</button>
      <button class="btn sm ghost" @click="pasteSource">粘贴源</button>
      <button class="btn sm" :disabled="verifying" @click="doVerify">{{ verifying ? '校验中…' : '✓ 校验' }}</button>
      <span style="flex: 1"></span>
      <span v-if="saveMsg" class="we-msg" :class="{ err: saveMsg.includes('失败') }">{{ saveMsg }}</span>
      <span v-if="verifyMsg" class="we-msg" :class="{ err: verifyMsg.startsWith('❌') }">{{ verifyMsg }}</span>
    </div>
  </div>
</template>

<style scoped>
.we { display: flex; flex-direction: column; overflow: hidden; }
.we-head { display: flex; gap: 10px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 14px; flex-wrap: wrap; }
.we-toggle { display: flex; gap: 3px; align-items: center; font-size: 12px; color: var(--muted); cursor: pointer; }
.we-tabs { display: flex; gap: 2px; padding: 8px 14px 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.we-tab {
  background: none; color: var(--muted); padding: 6px 12px; font-size: 13px;
  border-radius: 8px 8px 0 0; border: none; border-bottom: 2px solid transparent; cursor: pointer;
  font-family: var(--font);
}
.we-tab.on { color: var(--text-0); border-bottom-color: var(--acc); background: var(--bg-2); }
.we-body { padding: 14px; overflow: auto; flex: 1; }
.we-field { margin-bottom: 10px; }
.we-field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 3px; }
.we-hint { font-size: 12px; color: var(--faint); margin-top: 4px; }
.we-actions {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  padding: 10px 14px; border-top: 1px solid var(--border);
}
.v-sep { width: 1px; height: 18px; background: var(--border-strong); }
.we-msg { font-size: 12px; color: var(--green); }
.we-msg.err { color: var(--red); }
</style>
