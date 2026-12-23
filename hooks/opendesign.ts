// Pure parsing and normalisation for OpenDesign Cloud (AMR / Vela) quota endpoints.
// No host APIs live here so the logic can be unit-tested directly.
import { percentText, remainingPercent } from './format';

export const OD_API_BASE = 'https://amr-api.open-design.ai/api';
export const OD_ACTIVATE_BASE = 'https://open-design.ai/cloud/cli/activate';

export interface HttpResponseLike {
  status: number;
  ok: boolean;
  text: string;
}

export interface OdWindow {
  policyId: string;
  label: string;
  durationSeconds: number;
  /** 0..100 */
  percent: number;
  used: number;
  remaining: number;
  cap: number;
  resetsAt: number | null;
  windowStart: number | null;
  exceeded: boolean;
}

export interface OpenDesignSnapshot {
  fetchedAt: number;
  tier: string;
  planName: string;
  eligible: boolean;
  account: string;
  workspaceId: string;
  balanceUsd: number | null;
  windows: OdWindow[];
  warnings: string[];
}

export type OdAnalyzeResult =
  | { ok: true; snapshot: OpenDesignSnapshot }
  | { ok: false; error: string; auth: boolean };

export interface OdRawResponses {
  wallet: HttpResponseLike;
  plan: HttpResponseLike;
}

export interface OdDeviceAuth {
  deviceId: string;
  deviceSecret: string;
  userCode: string;
  activationUrl: string;
  expiresAt: number | null;
  pollIntervalSeconds: number;
  status: string;
}

export interface OdTokenResult {
  status: string;
  controlKey: string;
  runtimeKey: string;
  account: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function timestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    return record(JSON.parse(raw));
  } catch {
    return null;
  }
}

function unwrapData(root: Record<string, unknown>): Record<string, unknown> {
  const inner = record(root.data);
  return inner ?? root;
}

export function planDisplayName(tier: string): string {
  const raw = tier.trim();
  if (raw === '') return '';
  const normalized = raw.toLowerCase().replace(/[\s_]+/g, '-');
  if (normalized === 'go') return 'Go';
  if (normalized === 'plus' || normalized === 'go-plus') return 'Go Plus';
  if (normalized === 'pro' || normalized === 'go-pro') return 'Go Pro';
  if (normalized === 'max' || normalized === 'go-max') return 'Go Max';
  if (normalized === 'ultra' || normalized === 'go-ultra') return 'Go Ultra';
  if (normalized === 'free') return 'Free';
  return raw;
}

export function windowLabel(durationSeconds: number): string {
  const seconds = Math.max(0, Math.round(durationSeconds));
  if (seconds === 18000) return '5 小时窗口';
  if (seconds === 604800) return '每周窗口';
  if (seconds === 2592000) return '月度额度';
  if (seconds > 0 && seconds % 86400 === 0) return `${seconds / 86400} 天窗口`;
  if (seconds > 0 && seconds % 3600 === 0) return `${seconds / 3600} 小时窗口`;
  return '额度窗口';
}

function shortWindowLabel(window: OdWindow): string {
  if (window.durationSeconds === 18000) return '5h';
  if (window.durationSeconds === 604800) return '周';
  if (window.durationSeconds === 2592000) return '月';
  if (window.durationSeconds > 0 && window.durationSeconds % 86400 === 0) {
    return `${window.durationSeconds / 86400}d`;
  }
  if (window.durationSeconds > 0 && window.durationSeconds % 3600 === 0) {
    return `${window.durationSeconds / 3600}h`;
  }
  return window.label;
}

function parseWindows(raw: unknown, warnings: string[]): OdWindow[] {
  const list = Array.isArray(raw) ? raw : [];
  const windows: OdWindow[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const item = record(list[index]);
    if (item === null) continue;
    const cap = numeric(item.limitCredits);
    if (cap === null || cap <= 0) continue;
    const remainingRaw = numeric(item.remainingCredits);
    const usedRaw = numeric(item.usedCredits);
    const used = usedRaw ?? (remainingRaw !== null ? cap - remainingRaw : 0);
    const remaining = remainingRaw ?? cap - used;
    const percent = clampPercent((used / cap) * 100);
    const durationSeconds = numeric(item.durationSeconds) ?? 0;
    const resetsAt = timestamp(item.resetsAt);
    const windowStart = timestamp(item.windowStart);
    windows.push({
      policyId: text(item.policyId) || `window-${index + 1}`,
      label: windowLabel(durationSeconds),
      durationSeconds,
      percent,
      used,
      remaining,
      cap,
      resetsAt,
      windowStart,
      exceeded: remaining <= 0 || percent >= 100,
    });
  }
  if (Array.isArray(raw) && windows.length === 0 && list.length > 0) {
    warnings.push('OpenDesign 返回的额度窗口缺少有效上限，已忽略。');
  }
  windows.sort((a, b) => a.durationSeconds - b.durationSeconds);
  return windows;
}

interface Parsed {
  ok: boolean;
  auth: boolean;
  data: Record<string, unknown> | null;
  error: string;
  status: number;
}

function parseResponse(res: HttpResponseLike, label: string): Parsed {
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      auth: true,
      data: null,
      status: res.status,
      error: `${label}: HTTP ${res.status}（登录已过期）`,
    };
  }
  if (!res.ok) {
    let message = '';
    const root = parseJsonObject(res.text);
    if (root !== null) {
      const errorObject = record(root.error);
      message = text(errorObject?.message) || text(root.message) || text(root.error);
    }
    return {
      ok: false,
      auth: false,
      data: null,
      status: res.status,
      error: `${label}: HTTP ${res.status}${message ? ` ${message}` : ''}`,
    };
  }
  const root = parseJsonObject(res.text);
  if (root === null) {
    return { ok: false, auth: false, data: null, status: res.status, error: `${label}: 返回内容不是有效的 JSON` };
  }
  return { ok: true, auth: false, data: unwrapData(root), error: '', status: res.status };
}

/** Reads workspaceId from a wallet/balance response (top-level or { data }). */
export function openDesignWorkspaceId(raw: string): string {
  const root = parseJsonObject(raw);
  if (root === null) return '';
  return text(unwrapData(root).workspaceId);
}

/** Accepts both /billing/preflight ({ codingPlan: {...} }) and /billing/coding-plan-usage (top-level). */
export function analyzeOpenDesign(input: OdRawResponses, now: number, account = ''): OdAnalyzeResult {
  const wallet = parseResponse(input.wallet, 'OpenDesign 钱包');
  if (!wallet.ok || wallet.data === null) {
    if (wallet.auth) {
      return { ok: false, auth: true, error: 'OpenDesign 登录已过期，请重新连接账号。' };
    }
    return { ok: false, auth: false, error: wallet.error };
  }
  const workspaceId = text(wallet.data.workspaceId);
  if (workspaceId === '') {
    return { ok: false, auth: false, error: 'OpenDesign 钱包接口未返回工作区 ID' };
  }

  const plan = parseResponse(input.plan, 'OpenDesign Coding Plan');
  if (!plan.ok || plan.data === null) {
    if (plan.auth) {
      return { ok: false, auth: true, error: 'OpenDesign 登录已过期，请重新连接账号。' };
    }
    return { ok: false, auth: false, error: plan.error };
  }

  const warnings: string[] = [];
  const root = plan.data;
  const codingPlan = record(root.codingPlan) ?? root;
  const windows = parseWindows(codingPlan.windows, warnings);
  const tier = text(codingPlan.tier) || text(root.tier);
  const eligibleFlag = typeof codingPlan.eligible === 'boolean' ? codingPlan.eligible : null;
  const eligible =
    windows.length > 0 ||
    eligibleFlag === true ||
    (eligibleFlag === null && tier !== '' && tier.toLowerCase() !== 'free');

  const walletBalance = numeric(wallet.data.balanceUsd);
  const planBalance = numeric(root.balanceUsd);
  const balanceUsd = walletBalance ?? planBalance;

  return {
    ok: true,
    snapshot: {
      fetchedAt: now,
      tier,
      planName: planDisplayName(tier),
      eligible,
      account: account.trim(),
      workspaceId,
      balanceUsd,
      windows,
      warnings,
    },
  };
}

export function parseOpenDesignSnapshot(raw: string): OpenDesignSnapshot | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    const root = record(value);
    if (root === null || typeof root.fetchedAt !== 'number' || !Array.isArray(root.windows)) return null;
    return value as OpenDesignSnapshot;
  } catch {
    return null;
  }
}

export function parseOdDeviceStart(raw: string): OdDeviceAuth | null {
  const root = parseJsonObject(raw);
  if (root === null) return null;
  const deviceId = text(root.deviceId);
  const deviceSecret = text(root.deviceSecret);
  const userCode = text(root.userCode);
  if (deviceId === '' || deviceSecret === '' || userCode === '') return null;
  const activation =
    text(root.activationUrl) ||
    `${OD_ACTIVATE_BASE}?deviceId=${encodeURIComponent(deviceId)}&userCode=${encodeURIComponent(userCode)}`;
  const poll = numeric(root.pollIntervalSeconds);
  return {
    deviceId,
    deviceSecret,
    userCode,
    activationUrl: activation,
    expiresAt: timestamp(root.expiresAt),
    pollIntervalSeconds: poll !== null && poll > 0 ? poll : 2,
    status: text(root.status) || 'pending',
  };
}

export function parseOdDeviceToken(raw: string): OdTokenResult | null {
  const root = parseJsonObject(raw);
  if (root === null) return null;
  const status = text(root.status);
  if (status === '') return null;
  const user = record(root.user);
  const account = text(user?.email) || text(user?.name);
  return {
    status,
    controlKey: text(root.controlKey),
    runtimeKey: text(root.runtimeKey),
    account,
  };
}

export function odSummaryLine(snapshot: OpenDesignSnapshot): string {
  const parts: string[] = [];
  for (const win of snapshot.windows) {
    parts.push(`${shortWindowLabel(win)} 剩余 ${percentText(remainingPercent(win.percent))}`);
  }
  const plan = snapshot.planName ? ` · ${snapshot.planName}` : '';
  return `OpenDesign${plan}：${parts.length > 0 ? parts.join(' · ') : '暂无窗口数据'}`;
}
