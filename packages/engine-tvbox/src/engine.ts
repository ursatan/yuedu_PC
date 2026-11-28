/**
 * TVBox 引擎（`kind = 'tvbox'`）
 *
 * ## 当前阶段（A：配置层）
 * 只实现 `detect` / `compile` / `validate` —— 这三个是**纯函数**（接入规范 §1：compile 必须可缓存、可并发，
 * 不做网络）。`capabilities` 因此是**空数组**：本引擎眼下还不能取数。
 *
 * 这不是占位摆烂，而是刻意的诚实边界：
 *   · type 0/1（CMS）站点**不经过本引擎**——导入期就投影成 `maccms` 源（见 `config/cms.ts`），
 *     那条路已经能跑，覆盖率的最大一块不需要在这里重复实现；
 *   · type 3/4 的 spider 要等 JS（阶段 C）与 JVM/CPython 侧车（阶段 D/E）接上，
 *     届时按下表逐项往 `capabilities` 里加，**没跑通的绝不提前声明**
 *     （`capabilities` 是 UI 入口显隐的依据，提前声明等于给用户一个点了报错的按钮）。
 *
 * ## 为什么不在这里做分诊之外的判断
 * 分诊（`triageSite`）只回答「该交给哪个运行时」；能不能真的跑起来，要等运行时那边
 * 检出 native 方法 / 加固 / 依赖缺失才知道。把「不确定」写成「不支持」是过度承诺，
 * 反过来写成「支持」是欺骗——所以本引擎对 `status='planned'` 的源**不声明能力**，
 * 由源管理页按 `status` 显示原因。
 */

import type {
  RuleEngine,
  CompileResult,
  ValidationIssue,
  EngineAction,
} from '@yuedu/core';
import { isTvBoxSite, normalizeSite, type TvBoxSite } from './config/model';
import { triageSite, type Triage } from './config/triage';

/** 编译产物：站点本体 + 分诊结论（分诊随规则一起缓存，避免每次请求重算） */
export interface CompiledTvBoxSite {
  site: TvBoxSite;
  triage: Triage;
}

export class TvBoxEngine implements RuleEngine<CompiledTvBoxSite, unknown> {
  readonly kind = 'tvbox';
  readonly version = '0.1.0';

  /**
   * 阶段 A：还没有可用的取数能力。
   * 阶段 C 起依次加 `home`/`category`/`search`/`detail`/`play`，加之前必须先在真实源上跑通。
   */
  readonly capabilities: EngineAction[] = [];

  detect(raw: unknown): boolean {
    return isTvBoxSite(raw);
  }

  /**
   * 编译：归一化字段 + 分诊。**纯函数**，无网络、无 IO。
   *
   * 失败判据只有两条（其余都是 warn）：
   *   · 不是一条 site（`normalizeSite` 返回 undefined）；
   *   · `api` 为空（分诊 `unknown` + `blocked`）。
   * 「归了 planned 运行时」**不算编译失败**——源是合法的，只是本仓还没接上。
   */
  compile(raw: unknown): CompileResult<CompiledTvBoxSite> {
    const issues: ValidationIssue[] = [];
    const site = normalizeSite(raw);
    if (!site) {
      return {
        ok: false,
        issues: [{ level: 'error', message: '这不是一条 TVBox 站点（缺 key/api，或根本不是对象）' }],
      };
    }

    const triage = triageSite(site);
    if (triage.status === 'blocked') {
      issues.push({ level: 'error', path: 'api', message: triage.reason });
      return { ok: false, issues };
    }
    if (triage.status === 'planned') {
      // 合法源、但运行时未接：给 warn 而不是 error，导入时仍然入库（用户能看到原因）
      issues.push({ level: 'warn', path: 'api', message: triage.reason });
    }
    if (triage.runtime === 'jar' && !site.jar) {
      issues.push({
        level: 'info',
        path: 'jar',
        message: '未声明 jar（使用内置 main jar）；桌面端需 JVM 侧车才能加载',
      });
    }

    return { ok: true, rule: { site, triage }, issues };
  }

  validate(rule: CompiledTvBoxSite): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const { site } = rule;

    if (!site.key.trim()) issues.push({ level: 'error', path: 'key', message: '缺少 key' });
    if (!site.api.trim()) issues.push({ level: 'error', path: 'api', message: '缺少 api' });
    if (![0, 1, 3, 4].includes(site.type)) {
      issues.push({
        level: 'warn',
        path: 'type',
        message: `type=${site.type} 不在 0/1/3/4 之内，上游会按未知类型处理`,
      });
    }
    if (site.type === 3 || site.type === 4) {
      if (!site.ext) {
        // 大量 spider 靠 ext 传站点参数，缺了通常表现为「首页空但列表能出」
        issues.push({ level: 'info', path: 'ext', message: '该 spider 站点未声明 ext（可能正常，也可能取不到数据）' });
      }
    }
    if (rule.triage.status === 'planned') {
      issues.push({ level: 'warn', path: 'api', message: rule.triage.reason });
    }
    return issues;
  }
}
