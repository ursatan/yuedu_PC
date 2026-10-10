/**
 * `#315`：登录**执行流程**的共享件（上游 `BaseSource.login()` 主体，书源/订阅源共用一条）。
 *
 * 为什么下沉：与 `#314` 同理 —— 上游 BookSource 与 RssSource 继承同一个 `BaseSource`，
 * `login()` 的骨架（形态早退 → 表单闸门 → 拼 `login()` 脚本 → 跑 → 落盘 → 判 ok）只有一份；
 * 本仓两个引擎此前各写一遍，错误消息与判据已经在悄悄漂移（例如「该源 / 该订阅源」措辞、
 * `needBrowser` 正则抄了三处）。判据写两处必然漂移（`#247`）⇒ 骨架判据**只留一份**，
 * 引擎只保留各自真正不同的部分（legado：LoginUiV2 / 登录头 / `__browserUrl` 通路；rss：`prepare` / toastSink）。
 *
 * 边界（有意**不下沉**的部分）：
 * · v1 结尾的「ok 判据」两引擎语义确有差异（legado 比对 loadLoginHeader 快照、rss 直接比
 *   `__loginHeader` 变量与 cookie 串），强行统一 = 制造第二份真相源，留各自实现；
 * · LoginUiV2 流程只有 legado 有（rss 语料 0 例，rss 侧直接「暂不支持」告警）。
 */
import type { LoginField, LoginPlan } from './login-model';
import type { UnifiedLoginResult } from './contract/types';

/**
 * 错误消息是否指向「脚本调用了 WebView/浏览器交互 API」（⇒ 需桌面端 + 人工操作）。
 * ⚠️ 只看**错误本身**：此前曾按「脚本里出现过 startBrowser」判定 → 七猫那种（startBrowser
 * 只在无关函数里、真正报错是 `this.setcsh is not a function`）被误报成「依赖浏览器」。
 */
export function needBrowserFromError(msg: string): boolean {
  return /startBrowser|startBrowserAwait|webView|WebView|getVerificationCode|openVideoPlayer/i.test(msg);
}

/** 错误消息是否指向「脚本引用了本环境未提供的函数」（源作者依赖自定义函数 ⇒ 脚本可能已失效） */
export function notAFunctionFromError(msg: string): boolean {
  return /is not a function|undefined is not|not implemented/i.test(msg);
}

/**
 * 拼登录脚本（Legado `BaseSource.login`：按钮点击跑 `loginJs + action`；
 * 「确定」跑 `loginJs + login.apply(this)`，没有 login 函数则按上游报
 * `Function login not implements!!!`）。
 */
export function buildLoginScript(planJs: string, loginAction: string): string {
  return loginAction
    ? `${planJs}\n${loginAction}`
    : `${planJs}\nif (typeof login === 'function') { login.apply(this); } else { throw new Error('Function login not implements!!!'); }`;
}

/**
 * 形态早退：`none` / `url` / `config-url` 三种形态在跑任何脚本之前就能定结果。
 * 返回 null = 形态是 `js`/`ui`，继续走引擎各自的执行流程。
 * @param noun 名词（「源」/「订阅源」），仅用于 none 形态的提示文案。
 */
export function loginPlanEarlyResult(plan: LoginPlan, noun: string): UnifiedLoginResult | null {
  if (plan.kind === 'none') {
    return {
      ok: false,
      action: 'none',
      message: `该${noun}未配置登录（loginUrl / loginUi 都为空）`,
    };
  }
  if (plan.kind === 'url' || plan.kind === 'config-url') {
    return {
      ok: false,
      action: 'browser',
      url: plan.url,
      /**
       * `#393` 登录页型的目的就是**把登录 Cookie 带回引擎** ⇒ 只能是 `cookie`。
       * 别把它降级成应用内 iframe —— 跨域站点的 cookie 落在浏览器里，服务端引擎读不到。
       */
      browserKind: 'cookie',
      message: '该源用登录页登录：打开登录页完成人工/安全验证后，Cookie 会自动保存',
    };
  }
  return null;
}

/**
 * 表单闸门：有 text/password 行、还没填过登录信息、且本次不是按钮动作
 * ⇒ 先把表单回给前端（Legado：getLoginData 为空则落回登录 UI；不先给表单直接跑 login()
 * ⇒ 脚本拿不到输入）。⚠️ 必须带 `fields` 回前端，否则对话框是空的（`#347` 用户实测症状）。
 * 返回 null = 闸门通过，继续执行脚本。
 */
export function loginFormGate(
  fields: LoginField[],
  opts: { loginAction: string; hasLoginInfo: boolean },
): UnifiedLoginResult | null {
  const formFields = fields.filter((f) => f.type === 'text' || f.type === 'password');
  if (formFields.length && !opts.loginAction && !opts.hasLoginInfo) {
    return { ok: false, action: 'form', fields, message: '请先填写登录信息再登录' };
  }
  return null;
}
