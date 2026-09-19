<script setup lang="ts">
/**
 * 源登录对话框（对齐 Legado `SourceLoginDialog` + 工具栏）：
 *
 *  · `loginUi` 表单（text/password）→ 填写后点「登录」提交；
 *  · `loginUi` 按钮行（button/toggle）→ action 是**绝对 URL** 就直接打开登录页
 *    （Legado `handleButtonClick` 的 `openUrl(action)`），否则把 action 作为脚本回传执行；
 *  · `loginUrl` 是登录页链接 → 「打开登录页」让用户在真实浏览器完成人工/安全验证；
 *  · 脚本内部调用 `java.startBrowserAwait/webView` → 服务端返回 `action:'browser'` + url，
 *    前端同样引导打开登录页；
 *  · 顶部工具栏等价物：显示登录信息键名 / 清除登录信息（登录信息 + 登录头 + Cookie）。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { toast } from '../toast';

const props = defineProps<{ sourceId: string; sourceName?: string; autoWindow?: boolean }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'changed'): void }>();

interface LoginField {
  name: string;
  type: string;
  action?: string;
  chars?: string[];
  default?: string;
  hint?: string;
  options?: string[];
}

interface Plan {
  kind?: string;
  url?: string | null;
  needBrowser?: boolean;
  uiFields?: LoginField[];
  uiIsScript?: boolean;
  /** 是否存在 login() 登录脚本（决定 ✓ 按钮文案） */
  hasLoginScript?: boolean;
  loginInfoKeys?: string[];
  hasLoginInfo?: boolean;
  loginHeaderKeys?: string[];
  hasCookie?: boolean;
  cookieCount?: number;
}

interface LoginResult {
  ok?: boolean;
  action?: string;
  url?: string;
  fields?: LoginField[];
  needBrowser?: boolean;
  cookie?: string;
  count?: number;
  loginHeader?: string;
  hasLoginInfo?: boolean;
  message?: string;
  error?: string;
  /** 登录脚本执行期间 `java.toast` / `java.longToast` 弹出的文本（服务端收集回传） */
  toasts?: string[];
}

const plan = ref<Plan>({});
const fields = ref<LoginField[]>([]);
const info = ref<Record<string, string>>({});
const busy = ref(false);
const msg = ref('');
const lastUrl = ref('');
const loading = ref(true);
/** 交互式登录窗口（人工/安全验证 → Cookie 自动回传） */
const winOpen = ref(false);
const winBusy = ref(false);
const winMsg = ref('');
/** 窗口期静默回传到的 Cookie 条数（关闭窗口时用于给出结论） */
const harvested = ref(0);
/** 静默回传进行中（避免与手动 harvest 撞车） */
let harvestBusy = false;
let winPoll: ReturnType<typeof setInterval> | null = null;

const isAbsUrl = (s: string): boolean => /^https?:\/\//i.test(String(s ?? '').trim());

async function loadPlan(): Promise<void> {
  loading.value = true;
  try {
    const r = (await (await fetch(`/api/sources/${props.sourceId}/login`)).json()) as Plan;
    plan.value = r;
    fields.value = r.uiFields ?? [];
    // 表单默认值（Legado：`RowUi.default`；账号密码不回填——服务端不下发值）
    const init: Record<string, string> = {};
    for (const f of fields.value) if (f.default != null && f.default !== '') init[f.name] = f.default;
    info.value = init;
    lastUrl.value = r.url ?? '';
    if (r.kind === 'none') msg.value = '该源未配置登录';
    else if (r.uiIsScript && !fields.value.length) msg.value = '该源登录界面由脚本动态生成，直接点「登录」执行';
  } catch (e) {
    msg.value = '读取登录方案失败：' + (e instanceof Error ? e.message : String(e));
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await loadPlan();
  // 已在窗口中的会话要能回显
  try {
    const st = (await (await fetch(`/api/sources/${props.sourceId}/login/window`)).json()) as { open?: boolean };
    if (st.open) {
      winOpen.value = true;
      winMsg.value = '登录窗口已打开，请完成登录后点「完成并保存 Cookie」';
      startWinPoll();
    }
  } catch {
    /* ignore */
  }
  // 「只填了网站域名」的源：点登录即打开网站做人工登录/安全验证
  if (props.autoWindow && (plan.value.kind === 'url' || plan.value.kind === 'config-url')) {
    void openWindow(plan.value.url ?? undefined);
  }
});

onBeforeUnmount(stopWinPoll);
watch(
  () => props.sourceId,
  () => {
    msg.value = '';
    void loadPlan();
  },
);

function openPage(url: string): void {
  if (!url) return;
  window.open(url, '_blank', 'noopener');
  msg.value = '已在新标签页打开登录页：完成登录/验证后回到这里点「重新检测」';
  toast(msg.value, 'info');
}

/**
 * 打开本机交互式登录窗口（真 Chromium + 独立临时 profile，零 npm 依赖）。
 * 适合：登录页链接、需要人工/验证码、或脚本内部 startBrowserAwait 的源。
 * 「自动回传」= 用户完成登录后点「完成并保存 Cookie」→ 服务端经 CDP 读回 cookie 写进源。
 */
async function openWindow(url?: string): Promise<void> {
  if (winBusy.value) return;
  winBusy.value = true;
  winMsg.value = '正在启动登录窗口…';
  try {
    const r = (await (
      await fetch(`/api/sources/${props.sourceId}/login/window`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(url ? { url } : {}),
      })
    ).json()) as { ok?: boolean; url?: string; error?: string };
    if (!r.ok) {
      winMsg.value = `打开失败：${r.error ?? '未知原因'}`;
      toast(winMsg.value, 'warn');
      return;
    }
    winOpen.value = true;
    winMsg.value = `登录窗口已打开：${r.url}　请在其中完成登录/安全验证，完成后点「完成并保存 Cookie」`;
    toast('登录窗口已打开，请在其中完成登录后点「完成并保存 Cookie」', 'ok');
    startWinPoll();
  } catch (e) {
    winMsg.value = '打开登录窗口失败：' + (e instanceof Error ? e.message : String(e));
    toast(winMsg.value, 'error');
  } finally {
    winBusy.value = false;
  }
}

/**
 * 轮询登录窗口状态 + **周期性回传 Cookie**。
 *
 * ⚠️ 为什么必须周期回传（用户实测：「在登录窗口里填完信息、直接把窗口关掉 → 信息没被保存」）：
 * 用户关掉窗口 = 那个 Chromium 进程结束，CDP 会话随之消失 → **关闭后无法再抓 Cookie**。
 * 对齐 Legado 的语义：它在 WebView 里登录时 Cookie 是**随写随存**（共享 CookieStore），
 * 所以这里窗口开着时每 5s 静默 harvest 一次；用户随手关窗也不会丢登录态。
 */
function startWinPoll(): void {
  if (winPoll) return;
  winPoll = setInterval(() => {
    void fetch(`/api/sources/${props.sourceId}/login/window`)
      .then((x) => x.json())
      .then(async (st: { open?: boolean }) => {
        if (!st.open) {
          if (winOpen.value) {
            winOpen.value = false;
            stopWinPoll();
            // 关窗前的那次静默 harvest 已经把 Cookie 落库；这里只提示结果
            winMsg.value = harvested.value
              ? `登录窗口已关闭；已回传 Cookie ${harvested.value} 条 ✅`
              : '登录窗口已关闭。若尚未登录成功，可重新打开窗口或导入 Cookie。';
          }
          return;
        }
        await silentHarvest();
      })
      .catch(() => undefined);
  }, 5000);
}

/** 静默回传（不弹 toast、不关窗）：窗口开着时周期性执行，保证「随手关窗」也不丢登录态 */
async function silentHarvest(): Promise<void> {
  if (winBusy.value || harvestBusy) return;
  harvestBusy = true;
  try {
    const r = (await (
      await fetch(`/api/sources/${props.sourceId}/login/harvest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { ok?: boolean; count?: number };
    if (r.ok && (r.count ?? 0) > 0 && (r.count ?? 0) !== harvested.value) {
      harvested.value = r.count ?? 0;
      winMsg.value = `已回传 Cookie ${harvested.value} 条（窗口关闭后仍保留）`;
      emit('changed');
    }
  } catch {
    /* 窗口未就绪 / CDP 抖动：下一轮再试 */
  } finally {
    harvestBusy = false;
  }
}

function stopWinPoll(): void {
  if (winPoll) {
    clearInterval(winPoll);
    winPoll = null;
  }
}

/** 抓取窗口里的 Cookie → 写进源（人工登录的自动回传） */
async function harvest(): Promise<void> {
  if (winBusy.value) return;
  winBusy.value = true;
  winMsg.value = '正在读取 Cookie…';
  try {
    const r = (await (
      await fetch(`/api/sources/${props.sourceId}/login/harvest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { ok?: boolean; count?: number; picked?: string[]; error?: string; message?: string };
    winOpen.value = false;
    stopWinPoll();
    if (r.ok) {
      winMsg.value = `✅ 已回传 ${r.count ?? 0} 条 Cookie：${(r.picked ?? []).slice(0, 6).join('、')}`;
      toast(winMsg.value, 'ok');
      emit('changed');
      void loadPlan();
    } else {
      winMsg.value = r.error ?? r.message ?? '没有取到匹配的 Cookie';
      toast(winMsg.value, 'warn');
    }
  } catch (e) {
    winMsg.value = '读取 Cookie 失败：' + (e instanceof Error ? e.message : String(e));
  } finally {
    winBusy.value = false;
  }
}

async function closeWindow(): Promise<void> {
  // 关窗前先回传一次：用户关掉窗口 = Chromium 进程结束 → CDP 会话消失，之后再也抓不到 Cookie
  await silentHarvest();
  try {
    await fetch(`/api/sources/${props.sourceId}/login/window`, { method: 'DELETE' });
  } catch {
    /* ignore */
  }
  winOpen.value = false;
  stopWinPoll();
  winMsg.value = '已关闭登录窗口';
}

/**
 * 表单当前值（Legado `SourceLoginDialog.kt:811-824 getLoginData(rowUis)`）：
 * **每个 text/password 行都取**，空文本存空字符串（而不是删键）；服务端 `setSourceLoginInfo`
 * 会与已存信息**合并**，所以只填一部分字段不会清掉其它键。
 */
function currentFormValues(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields.value) {
    if (f.type === 'text' || f.type === 'password') out[f.name] = info.value[f.name] ?? '';
  }
  return out;
}

/** 提交表单登录（`result` = 登录信息 map，Legado `getLoginData`） */
async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  msg.value = '';
  try {
    const body: Record<string, unknown> = {};
    const payload = currentFormValues();
    if (Object.keys(payload).length) body['info'] = payload;
    await post(body);
  } finally {
    busy.value = false;
  }
}

/**
 * 点击 loginUi 的按钮/开关行（Legado `handleButtonClick`，`SourceLoginDialog.kt:785-809`）。
 *
 * ⚠️ Legado 会把**表单当前值**作为 `result` 一起传给按钮脚本（`put("result", getLoginData(rowUis))`）——
 * 源里的按钮函数常写 `result.账号` / `result.密码`。此前我们只发 `{action}`，
 * 脚本读不到用户刚填的内容（按钮「点了没反应」的真因之一）。这里连同 `info` 一起发：
 * 服务端既把它作为脚本 `result`，也顺手落库（避免「填了没保存」）。
 */
async function runField(f: LoginField): Promise<void> {
  const action = String(f.action ?? '').trim();
  if (isAbsUrl(action)) {
    openPage(action);
    return;
  }
  if (!action) {
    msg.value = `「${f.name}」没有配置动作`;
    toast(msg.value, 'warn');
    return;
  }
  if (busy.value) return;
  busy.value = true;
  msg.value = '';
  try {
    const vals = currentFormValues();
    await post({ action, ...(Object.keys(vals).length ? { info: vals } : {}) });
  } finally {
    busy.value = false;
  }
}

/**
 * 执行登录动作并给出**双通道反馈**：
 *  ① 对话框内一行状态文字（msg，保持原有行为）；
 *  ② 全局 toast —— 源脚本自己 `java.toast/longToast` 的原话优先（服务端在 `r.toasts` 回传），
 *     其次才是引擎/UI 的结论。禁漫天堂那类「按钮只改源变量」的源，反馈全在 toast 里。
 */
async function post(body: Record<string, unknown>): Promise<void> {
  try {
    const r = (await (
      await fetch(`/api/sources/${props.sourceId}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    ).json()) as LoginResult;
    if (r.fields?.length) fields.value = r.fields;
    // 脚本自己弹的 toast：逐条弹（源作者写的中文提示，信息量最大）
    const said = (r.toasts ?? []).filter((t) => String(t ?? '').trim());
    for (const t of said) toast(t, 'info');
    if (r.action === 'browser' && r.url) {
      lastUrl.value = r.url;
      msg.value = `${r.message ?? '需要浏览器'}（可用下方「登录窗口」完成人工登录）`;
      toast(msg.value, 'warn');
      return;
    }
    if (r.ok) {
      msg.value = `✅ 登录成功${r.count ? `（Cookie ${r.count} 条）` : ''}`;
      // 有脚本 toast 时不再重复弹结论（避免「已切换分流」+「✅ 登录成功」两条并存造成误解）
      if (!said.length) toast(msg.value, 'ok');
      emit('changed');
      void loadPlan();
      return;
    }
    msg.value = r.message ?? r.error ?? '登录未完成';
    if (!said.length) toast(msg.value, 'warn');
  } catch (e) {
    msg.value = '登录请求失败：' + (e instanceof Error ? e.message : String(e));
    toast(msg.value, 'error');
  }
}

/** 清除登录（Legado 工具栏「清除登录信息」：登录信息 + 登录头 + Cookie） */
async function clearLogin(): Promise<void> {
  try {
    await fetch(`/api/sources/${props.sourceId}/login`, { method: 'DELETE' });
    msg.value = '已清除登录信息、登录头与 Cookie';
    toast(msg.value, 'ok');
    emit('changed');
    void loadPlan();
  } catch (e) {
    msg.value = '清除失败：' + (e instanceof Error ? e.message : String(e));
    toast(msg.value, 'error');
  }
}

defineExpose({ loadPlan });
</script>

<template>
  <div class="lg-mask" @click.self="emit('close')">
    <div class="lg-panel card">
      <div class="lg-head">
        <h4>登录 · {{ sourceName || sourceId }}</h4>
        <button class="btn sm" @click="emit('close')">关闭</button>
      </div>

      <div v-if="loading" class="lg-hint">读取登录方案…</div>
      <template v-else>
        <div class="lg-state">
          <span class="tag" :class="{ acc: plan.hasCookie || plan.hasLoginInfo }">
            {{ plan.hasCookie || plan.hasLoginInfo ? '已登录' : '未登录' }}
          </span>
          <span v-if="plan.cookieCount" class="tag">Cookie {{ plan.cookieCount }}</span>
          <span v-if="plan.loginInfoKeys?.length" class="tag">信息：{{ plan.loginInfoKeys.join('/') }}</span>
          <span v-if="plan.loginHeaderKeys?.length" class="tag">登录头：{{ plan.loginHeaderKeys.join('/') }}</span>
          <span class="tag">形态：{{ plan.kind }}</span>
        </div>

        <!-- 表单行（text/password） -->
        <div v-for="f in fields.filter((x) => x.type === 'text' || x.type === 'password')" :key="f.name" class="lg-row">
          <label class="lg-label">{{ f.name }}</label>
          <input
            class="lg-input"
            :type="f.type === 'password' ? 'password' : 'text'"
            :placeholder="f.hint || f.default || ''"
            v-model="info[f.name]"
          />
        </div>

        <!-- 动作行（button/toggle/select） -->
        <div v-if="fields.some((x) => x.type === 'button' || x.type === 'toggle')" class="lg-actions">
          <button
            v-for="f in fields.filter((x) => x.type === 'button' || x.type === 'toggle')"
            :key="f.name"
            class="btn sm"
            :disabled="busy"
            :title="f.action || ''"
            @click="runField(f)"
          >
            {{ f.name }}{{ isAbsUrl(String(f.action ?? '')) ? ' ↗' : '' }}
          </button>
        </div>

        <!-- 登录窗口（人工/安全验证 → Cookie 自动回传）：登录页型的源主打这条路 -->
        <div class="lg-win" :class="{ primary: plan.kind === 'url' || plan.kind === 'config-url' }">
          <div class="lg-win-head">
            <b>登录窗口</b>
            <span class="lg-win-sub">在本机打开真浏览器（独立临时配置，不影响你日常浏览器），完成登录/验证码后一键把 Cookie 回传到该源</span>
          </div>
          <div class="lg-foot">
            <button class="btn sm primary" :disabled="winBusy" @click="openWindow(lastUrl || plan.url || undefined)">
              {{ winOpen ? '重新打开登录窗口 ↗' : '打开登录窗口 ↗' }}
            </button>
            <button v-if="winOpen" class="btn sm acc" :disabled="winBusy" @click="harvest">完成并保存 Cookie</button>
            <button v-if="winOpen" class="btn sm" :disabled="winBusy" @click="closeWindow">关闭窗口</button>
            <span v-if="winOpen" class="tag acc">窗口已打开</span>
          </div>
          <div v-if="winMsg" class="lg-hint">{{ winMsg }}</div>
        </div>

        <div class="lg-foot">
          <button class="btn sm primary" :disabled="busy" @click="submit">
            {{ busy ? '⟳ 处理中…' : plan.hasLoginScript ? '✓ 保存并登录' : '✓ 保存登录信息' }}
          </button>
          <button v-if="lastUrl" class="btn sm" @click="openPage(lastUrl)">浏览器新标签打开 ↗</button>
          <button class="btn sm" :disabled="busy" @click="loadPlan">重新检测</button>
          <button class="btn sm" :disabled="busy" @click="clearLogin">清除登录</button>
        </div>

        <div v-if="msg" class="lg-hint">{{ msg }}</div>
        <div class="lg-tip">
          说明：<b>✓ 保存并登录</b> 对齐 Legado 登录对话框的「✓」—— 先**保存**表单里的账号/密码
          （只填一部分不会清掉其它已存字段），源里有 `login()` 脚本时再执行它；
          源没有登录脚本时该按钮就是纯「保存登录信息」（值供规则里的 `getLoginInfo()` 使用）。<br />
          <b>登录窗口</b>解决人工登录/验证码 —— 本机真浏览器打开登录页，**窗口开着时 Cookie 会自动回传**
          （每 5 秒一次，随手关窗也不会丢），也可手动点「完成并保存 Cookie」。<br />
          浏览器新标签打开只能人工登录、Cookie 不会自动回传，故仅作为备选。
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.lg-mask {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.35);
  display: flex; align-items: center; justify-content: center; z-index: 60;
}
.lg-panel { width: min(560px, 92vw); max-height: 84vh; overflow: auto; padding: 16px 18px; background: var(--bg); }
.lg-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.lg-head h4 { margin: 0; font-size: 14px; }
.lg-state { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.lg-row { display: flex; align-items: center; gap: 10px; margin: 8px 0; }
.lg-label { width: 84px; flex: 0 0 auto; color: var(--muted); font-size: 12.5px; }
.lg-input {
  flex: 1; min-width: 0; padding: 6px 10px; border: 1px solid var(--border);
  border-radius: 6px; background: var(--bg); color: var(--fg); font-size: 13px;
}
.lg-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
.lg-foot { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.lg-win {
  margin-top: 12px; padding: 10px 12px; border: 1px dashed var(--border); border-radius: 8px;
  background: color-mix(in srgb, var(--bg) 92%, var(--fg) 8%);
}
.lg-win.primary { border-style: solid; border-color: var(--green); }
.lg-win-head { display: flex; flex-direction: column; gap: 4px; }
.lg-win-head b { font-size: 13px; }
.lg-win-sub { font-size: 11.5px; color: var(--muted); line-height: 1.6; }
.lg-hint { margin-top: 10px; font-size: 12px; color: var(--muted); line-height: 1.6; word-break: break-all; }
.lg-tip { margin-top: 10px; font-size: 11.5px; color: var(--muted); line-height: 1.7; border-top: 1px dashed var(--border); padding-top: 8px; }
</style>
