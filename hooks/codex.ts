// Types and helpers for the Codex (ChatGPT) quota snapshot served by the bundled MCP server.
import { percentText, remainingPercent } from './format';

export interface CodexWindow {
  id: string;
  label: string;
  usedPercent: number;
  windowMinutes: number | null;
  resetsAt: number | null;
}

export interface CodexCredits {
  hasCredits: boolean;
  unlimited: boolean;
  balance: string | null;
}

export interface CodexSnapshot {
  fetchedAt: number;
  source: string;
  account: string;
  planType: string;
  windows: CodexWindow[];
  credits: CodexCredits | null;
  resetCredits: number | null;
  warnings: string[];
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function parseCodexSnapshot(raw: string): CodexSnapshot | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const root = record(value);
  if (root === null) return null;
  const fetchedAt = finite(root.fetchedAt);
  if (fetchedAt === null) return null;

  const windows: CodexWindow[] = [];
  const rawWindows = Array.isArray(root.windows) ? root.windows : [];
  for (const item of rawWindows) {
    const win = record(item);
    if (win === null) continue;
    const usedPercent = finite(win.usedPercent);
    if (usedPercent === null) continue;
    windows.push({
      id: str(win.id) || `window-${windows.length + 1}`,
      label: str(win.label) || '限流窗口',
      usedPercent,
      windowMinutes: finite(win.windowMinutes),
      resetsAt: finite(win.resetsAt),
    });
  }

  const creditsObject = record(root.credits);
  const credits: CodexCredits | null =
    creditsObject === null
      ? null
      : {
          hasCredits: creditsObject.hasCredits === true,
          unlimited: creditsObject.unlimited === true,
          balance:
            typeof creditsObject.balance === 'string'
              ? creditsObject.balance
              : creditsObject.balance === null || creditsObject.balance === undefined
                ? null
                : String(creditsObject.balance),
        };

  const rawWarnings = Array.isArray(root.warnings) ? root.warnings : [];
  return {
    fetchedAt,
    source: str(root.source),
    account: str(root.account),
    planType: str(root.planType),
    windows,
    credits,
    resetCredits: finite(root.resetCredits),
    warnings: rawWarnings.filter((item): item is string => typeof item === 'string'),
  };
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  plus: 'Plus',
  pro: 'Pro',
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
  edu: 'Edu',
  go: 'Go',
};

export function codexPlanLabel(planType: string): string {
  const key = planType.trim().toLowerCase();
  if (key === '') return '';
  return PLAN_LABELS[key] ?? planType;
}

export function codexSourceLabel(source: string): string {
  if (source === 'mcode-oauth') return 'MCode OAuth';
  if (source === 'codex-app-server') return 'Codex CLI';
  return source === '' ? '未知来源' : source;
}

export function codexWindowShort(window: CodexWindow): string {
  if (window.windowMinutes === 300) return '5h';
  if (window.windowMinutes === 10080) return '周';
  return window.label;
}

export function codexSummaryLine(snapshot: CodexSnapshot): string {
  const plan = codexPlanLabel(snapshot.planType);
  const head = plan === '' ? 'Codex' : `Codex · ${plan}`;
  const parts = snapshot.windows.map(
    (win) => `${codexWindowShort(win)} 剩余 ${percentText(remainingPercent(win.usedPercent))}`,
  );
  return `${head}：${parts.length > 0 ? parts.join(' · ') : '暂无窗口数据'}`;
}
