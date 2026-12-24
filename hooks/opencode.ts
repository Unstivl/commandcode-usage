// Pure parsing and normalisation for the OpenCode Go usage endpoint.
// No host APIs live here so the logic can be unit-tested directly.
import { FIVE_HOUR_MS, WEEK_MS, percentText, remainingPercent } from './format';

export const OC_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
export const OC_USER_AGENT = 'mcode-quota/0.4.0';

export interface HttpResponseLike {
  status: number;
  ok: boolean;
  text: string;
  headers?: Readonly<Record<string, string>>;
}

export interface OcWindow {
  key: string;
  label: string;
  /** 0..100 used */
  percent: number;
  resetsAt: number | null;
  windowMs: number | null;
  status: string;
  rateLimited: boolean;
}

export interface OpenCodeSnapshot {
  fetchedAt: number;
  useBalance: boolean | null;
  windows: OcWindow[];
  warnings: string[];
}

export type OcAnalyzeResult =
  | { ok: true; snapshot: OpenCodeSnapshot }
  | { ok: false; error: string; auth: boolean; noSubscription: boolean };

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
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const ms = Date.parse(value.trim());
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

function hasCloudflareMitigation(headers: Readonly<Record<string, string>> | undefined): boolean {
  if (!headers) return false;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'cf-mitigated') return true;
  }
  return false;
}

export function monthlyWindowMs(resetsAt: number | null): number | null {
  if (resetsAt === null) return null;
  const end = new Date(resetsAt);
  const start = new Date(resetsAt);
  start.setMonth(start.getMonth() - 1);
  const ms = end.getTime() - start.getTime();
  return ms > 0 ? ms : null;
}

interface OcBlock {
  percent: number | null;
  resetsAt: number | null;
  status: string;
}

function readBlock(value: unknown): OcBlock | null {
  const block = record(value);
  if (block === null) return null;
  let percent = numeric(block.percent);
  if (percent === null) percent = numeric(block.usedPercent);
  if (percent === null) {
    const used = numeric(block.used);
    const limit = numeric(block.limit);
    if (used !== null && limit !== null && limit > 0) percent = (used / limit) * 100;
  }
  const resetsAt = timestamp(block.resetsAt ?? block.resetAt ?? block.resets_at);
  const status = text(block.status);
  return { percent, resetsAt, status };
}

function isRateLimited(status: string): boolean {
  return status.toLowerCase().replace(/[\s_]+/g, '-') === 'rate-limited';
}

export function analyzeOpenCode(res: HttpResponseLike, now: number): OcAnalyzeResult {
  if (res.status === 401) {
    return {
      ok: false,
      auth: true,
      noSubscription: false,
      error: 'OpenCode API Key 无效或已过期，请重新填写。',
    };
  }
  if (res.status === 403) {
    if (hasCloudflareMitigation(res.headers)) {
      return { ok: false, auth: false, noSubscription: false, error: '请求被 Cloudflare 拦截（HTTP 403），请稍后重试。' };
    }
    return {
      ok: false,
      auth: false,
      noSubscription: true,
      error: '当前账号没有 OpenCode Go 订阅，或该 API Key 没有 Go 使用权（HTTP 403）。',
    };
  }
  if (!res.ok) {
    return { ok: false, auth: false, noSubscription: false, error: `OpenCode Go 请求失败（HTTP ${res.status}）。` };
  }
  const root = parseJsonObject(res.text);
  if (root === null) {
    return { ok: false, auth: false, noSubscription: false, error: 'OpenCode Go 返回的数据格式无效。' };
  }
  const usage = record(root.usage) ?? root;
  const useBalanceValue = root.useBalance ?? usage.useBalance;
  const useBalance = typeof useBalanceValue === 'boolean' ? useBalanceValue : null;
  const specs: Array<{ key: string; label: string; aliases: string[]; windowMs: (resetsAt: number | null) => number | null }> = [
    { key: 'rolling', label: '5 小时窗口', aliases: ['rolling', 'rollingUsage'], windowMs: () => FIVE_HOUR_MS },
    { key: 'weekly', label: '每周窗口', aliases: ['weekly', 'weeklyUsage'], windowMs: () => WEEK_MS },
    { key: 'monthly', label: '月度额度', aliases: ['monthly', 'monthlyUsage'], windowMs: monthlyWindowMs },
  ];
  const windows: OcWindow[] = [];
  for (const spec of specs) {
    let rawBlock: unknown;
    for (const alias of spec.aliases) {
      rawBlock = usage[alias];
      if (rawBlock !== undefined && rawBlock !== null) break;
    }
    const block = readBlock(rawBlock);
    if (block === null || block.percent === null) continue;
    const rateLimited = isRateLimited(block.status);
    let percent = clampPercent(rateLimited ? Math.max(block.percent, 100) : block.percent);
    let resetsAt = block.resetsAt;
    if (spec.key === 'rolling' && percent === 0 && resetsAt !== null && resetsAt - now >= FIVE_HOUR_MS - 120000) {
      // An unused rolling window comes back with a placeholder reset a full window out.
      resetsAt = null;
    }
    windows.push({
      key: spec.key,
      label: spec.label,
      percent,
      resetsAt,
      windowMs: spec.windowMs(resetsAt),
      status: block.status,
      rateLimited,
    });
  }
  if (windows.length === 0) {
    return { ok: false, auth: false, noSubscription: false, error: 'OpenCode Go 返回的数据里没有可用的额度窗口。' };
  }
  return {
    ok: true,
    snapshot: {
      fetchedAt: now,
      useBalance,
      windows,
      warnings: [],
    },
  };
}

export function parseOpenCodeSnapshot(raw: string): OpenCodeSnapshot | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    const obj = record(value);
    if (obj === null || typeof obj.fetchedAt !== 'number' || !Array.isArray(obj.windows)) return null;
    return value as OpenCodeSnapshot;
  } catch {
    return null;
  }
}

export function ocSummaryLine(snapshot: OpenCodeSnapshot): string {
  const names: Record<string, string> = { rolling: '5h', weekly: '周', monthly: '月' };
  const parts = snapshot.windows.map((win) => {
    const name = names[win.key] ?? win.label;
    return `${name} 剩余 ${percentText(remainingPercent(win.percent))}`;
  });
  return `OpenCode Go：${parts.length > 0 ? parts.join(' · ') : '暂无窗口数据'}`;
}
