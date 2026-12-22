// Pure parsing and normalisation for the Command Code quota endpoints.
// No host APIs live here so the logic can be unit-tested directly.

export const BASE_URL = 'https://api.commandcode.ai';

export interface HttpResponseLike {
  status: number;
  ok: boolean;
  text: string;
}

export interface QuotaWindow {
  /** 0..100 */
  percent: number;
  used: number;
  cap: number;
  resetsAt: number | null;
  exceeded: boolean;
}

export interface BalanceInfo {
  extra: number | null;
  purchased: number | null;
  free: number | null;
}

export interface TokenInfo {
  total: number | null;
  input: number | null;
  output: number | null;
}

export interface UsageSnapshot {
  fetchedAt: number;
  account: string;
  planId: string;
  planName: string;
  planStatus: string;
  periodStart: string;
  periodEnd: string;
  monthly: QuotaWindow | null;
  fiveHour: QuotaWindow | null;
  weekly: QuotaWindow | null;
  balance: BalanceInfo | null;
  tokens: TokenInfo | null;
  requests: number | null;
  successRate: number | null;
  cost: number | null;
  warnings: string[];
}

export type AnalyzeResult =
  | { ok: true; snapshot: UsageSnapshot }
  | { ok: false; error: string; auth: boolean };

export interface RawResponses {
  credits: HttpResponseLike;
  subscriptions: HttpResponseLike;
  whoami: HttpResponseLike;
  summary: HttpResponseLike;
}

/** Plan credit totals documented by the Command Code CLI; only used as a fallback. */
const PLAN_TOTALS: Record<string, number> = {
  'individual-go': 10,
  'individual-go-v1': 10,
  'individual-goat': 70,
  'individual-pro': 30,
  'individual-pro-v1': 80,
  'individual-provider': 15,
  'individual-max': 150,
  'individual-ultra': 300,
  'teams-pro': 40,
};

const PLAN_NAMES: Record<string, string> = {
  'individual-go': 'Go',
  'individual-go-v1': 'Go',
  'individual-goat': 'GOAT',
  'individual-pro': 'Pro',
  'individual-pro-v1': 'Pro',
  'individual-provider': 'Provider',
  'individual-max': 'Max',
  'individual-ultra': 'Ultra',
  'teams-pro': 'Teams Pro',
};

const PLAN_IDS = Object.keys(PLAN_TOTALS).sort((a, b) => b.length - a.length);

export function planInfo(planId: string): { name: string; total: number | null } {
  const raw = planId.trim();
  if (raw === '') return { name: '', total: null };
  const normalized = raw.toLowerCase().replace(/_/g, '-');
  const id = PLAN_IDS.find((candidate) => normalized.startsWith(candidate));
  if (id === undefined) return { name: raw, total: null };
  return { name: PLAN_NAMES[id] ?? raw, total: PLAN_TOTALS[id] ?? null };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

interface Parsed {
  status: number;
  ok: boolean;
  data: Record<string, unknown> | null;
  error: string;
  rejected: boolean;
}

function parseResponse(res: HttpResponseLike, label: string): Parsed {
  let json: unknown = null;
  try {
    json = JSON.parse(res.text);
  } catch {
    json = null;
  }
  const root = record(json);
  const errorObject = root ? record(root.error) : null;
  const message = root ? text(errorObject?.message) || text(root.message) : '';
  if (res.status === 401 || res.status === 403) {
    return {
      status: res.status,
      ok: false,
      data: null,
      error: `${label}: HTTP ${res.status}（凭据无效或已过期）`,
      rejected: true,
    };
  }
  if (!res.ok) {
    return {
      status: res.status,
      ok: false,
      data: null,
      error: `${label}: HTTP ${res.status}${message ? ` ${message}` : ''}`,
      rejected: false,
    };
  }
  if (root === null) {
    return {
      status: res.status,
      ok: false,
      data: null,
      error: `${label}: 返回内容不是有效的 JSON`,
      rejected: false,
    };
  }
  if (root.success === false) {
    return {
      status: res.status,
      ok: false,
      data: null,
      error: `${label}: ${message || '接口返回 success: false'}`,
      rejected: false,
    };
  }
  const inner = record(root.data);
  return { status: res.status, ok: true, data: inner ?? root, error: '', rejected: false };
}

function readRollingWindow(limits: Record<string, unknown> | null, key: string): QuotaWindow | null {
  const limit = record(record(limits)?.[key]);
  const cap = finite(limit?.cap);
  const used = finite(limit?.used);
  if (cap === null || used === null || cap <= 0) return null;
  const percent = clampPercent((used / cap) * 100);
  const reset = finite(limit?.resetAt);
  return {
    percent,
    used,
    cap,
    resetsAt: reset !== null && reset > 0 ? reset : null,
    exceeded: limit?.exceeded === true || percent >= 100,
  };
}

/**
 * Turns the four endpoint responses into one snapshot.
 * Fails only when every core endpoint failed or the key was rejected; a partial
 * read still produces a snapshot plus warnings, so one flaky endpoint never
 * hides the numbers the others returned.
 */
export function analyze(input: RawResponses, now: number): AnalyzeResult {
  const credits = parseResponse(input.credits, 'billing/credits');
  const subscriptions = parseResponse(input.subscriptions, 'billing/subscriptions');
  const summary = parseResponse(input.summary, 'usage/summary');
  const whoami = parseResponse(input.whoami, 'whoami');

  const core = [credits, subscriptions, summary];
  const rejected = core.find((part) => part.rejected);
  if (rejected !== undefined) {
    return {
      ok: false,
      auth: true,
      error: `API Key 无效或已过期（HTTP ${rejected.status}），请点「更换 Key」重新填写。`,
    };
  }
  const failures = core.filter((part) => !part.ok);
  if (failures.length === core.length) {
    return {
      ok: false,
      auth: false,
      error: failures.map((part) => part.error).join('；') || '额度接口全部失败',
    };
  }
  const warnings = failures.map((part) => part.error);

  const sub = subscriptions.ok ? subscriptions.data : null;
  const sum = summary.ok ? summary.data : null;
  const creditsData = credits.ok ? credits.data : null;
  const who = whoami.ok ? whoami.data : null;

  const subStartRaw = text(sub?.currentPeriodStart);
  const subStart = subStartRaw === '' ? null : subStartRaw;
  const periodEnd = text(sub?.currentPeriodEnd);
  const planId = text(sub?.planId);
  const plan = planInfo(planId);
  const summaryStartRaw = text(sum?.periodStart);
  const summaryStart = summaryStartRaw === '' ? null : summaryStartRaw;
  const summaryBasis = text(sum?.periodBasis);
  const periodStart = subStart ?? summaryStart ?? '';
  const periodScoped =
    subStart !== null ||
    (summaryStart !== null && (summaryBasis === '' || summaryBasis === 'billing-period'));

  const creditsObj = record(creditsData?.credits);
  const monthlyRemaining = finite(creditsObj?.monthlyCredits);
  const purchased = finite(creditsObj?.purchasedCredits);
  const free = finite(creditsObj?.freeCredits);

  const planUsed = periodScoped ? finite(sum?.totalMonthlyCredits) : null;
  const totalCost = finite(sum?.totalCost);
  let planSpent =
    planUsed ??
    (plan.total !== null && monthlyRemaining !== null
      ? plan.total - Math.max(0, monthlyRemaining)
      : null);
  if (planSpent === null && periodScoped && totalCost !== null && monthlyRemaining !== null) {
    planSpent = totalCost;
  }

  let monthly: QuotaWindow | null = null;
  if (planSpent !== null && monthlyRemaining !== null) {
    const cap = planSpent + monthlyRemaining;
    if (cap > 0) {
      const percent = clampPercent((planSpent / cap) * 100);
      const endMs = periodEnd === '' ? NaN : Date.parse(periodEnd);
      monthly = {
        percent,
        used: planSpent,
        cap,
        resetsAt: Number.isFinite(endMs) ? endMs : null,
        exceeded: monthlyRemaining <= 0 || percent >= 100,
      };
    }
  }

  const windowLimits = record(creditsData?.windowLimits);
  const fiveHour = readRollingWindow(windowLimits, 'fiveHour');
  const weekly = readRollingWindow(windowLimits, 'weekly');

  const balance: BalanceInfo | null =
    purchased !== null || free !== null
      ? { extra: (purchased ?? 0) + (free ?? 0), purchased, free }
      : null;

  const tokensIn = finite(sum?.totalTokensIn);
  const tokensOut = finite(sum?.totalTokensOut);
  const totalTokens =
    finite(sum?.totalTokens) ??
    (tokensIn !== null && tokensOut !== null ? tokensIn + tokensOut : null);
  const requests = finite(sum?.totalCount);
  const successRate = finite(sum?.successRate);
  const hasUsage = totalTokens !== null || requests !== null || totalCost !== null;
  const tokens: TokenInfo | null = hasUsage
    ? { total: totalTokens, input: tokensIn, output: tokensOut }
    : null;

  const user = record(who?.user);
  const account = text(user?.name) || text(user?.userName);

  const snapshot: UsageSnapshot = {
    fetchedAt: now,
    account,
    planId,
    planName: plan.name,
    planStatus: text(sub?.status),
    periodStart,
    periodEnd,
    monthly,
    fiveHour,
    weekly,
    balance,
    tokens,
    requests,
    successRate,
    cost: totalCost,
    warnings,
  };
  return { ok: true, snapshot };
}
