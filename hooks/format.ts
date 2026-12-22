// Display helpers for the Command Code quota snapshot. Pure functions only.
import type { QuotaWindow, UsageSnapshot } from './usage';

export type BarColor = '#22c55e' | '#f59e0b' | '#ef4444';
export type LevelTone = 'danger' | 'warning' | null;
export const FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** DSH's blue for the remaining-time track. */
export const TIME_BAR_COLOR = '#5686fe';
export type TimeBarColor = '#5686fe';

/** Quota left (0..100) when `usedPercent` has been consumed. */
export function remainingPercent(usedPercent: number): number {
  if (!Number.isFinite(usedPercent)) return 0;
  return Math.max(0, Math.min(100, 100 - usedPercent));
}

/** One decimal at most: 87 -> "87%", 95.5 -> "95.5%". */
export function percentText(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded}%`;
}

export function isoWindowMs(startIso: string, endIso: string): number | null {
  if (!startIso || !endIso) return null;
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return end - start;
}

/** Share (0..100) of the window already elapsed: the blue fill; the unfilled track is the time left. */
export function timeElapsedPercent(
  resetsAt: number | null,
  windowMs: number | null,
  now: number,
): number | null {
  if (resetsAt === null || windowMs === null || !Number.isFinite(windowMs) || windowMs <= 0) {
    return null;
  }
  const fraction = 1 - (resetsAt - now) / windowMs;
  return Math.max(0, Math.min(100, fraction * 100));
}

export function remainingText(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return '重置时间未知';
  if (resetsAt <= now) return '即将重置';
  return `${duration(resetsAt - now)}后重置`;
}

export function parseSnapshot(raw: string): UsageSnapshot | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof (value as { fetchedAt?: unknown }).fetchedAt === 'number'
    ) {
      return value as UsageSnapshot;
    }
  } catch {
    return null;
  }
  return null;
}

export function pct(window: QuotaWindow): string {
  return `${window.percent.toFixed(1)}%`;
}

export function usd(value: number | null): string {
  return value === null ? '—' : `$${value.toFixed(2)}`;
}

export function credits(value: number): string {
  if (Math.abs(value) >= 1000) return grouped(value);
  return String(Math.round(value * 100) / 100);
}

export function grouped(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '即将重置';
  const totalMin = Math.floor(ms / 60000);
  if (totalMin < 1) return '不到 1 分钟';
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
  if (hours > 0) return mins > 0 ? `${hours} 小时 ${mins} 分` : `${hours} 小时`;
  return `${mins} 分钟`;
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function dateTime(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function isoDateTime(iso: string): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? dateTime(ms) : iso;
}

export function clockTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function resetText(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return '重置时间未知';
  if (resetsAt <= now) return `等待重置（${dateTime(resetsAt)}）`;
  return `${duration(resetsAt - now)}后重置 · ${dateTime(resetsAt)}`;
}

export function barColor(percent: number): BarColor {
  if (percent >= 100) return '#ef4444';
  if (percent >= 85) return '#f59e0b';
  return '#22c55e';
}

export function levelTone(percent: number, exceeded: boolean): LevelTone {
  if (exceeded || percent >= 100) return 'danger';
  if (percent >= 85) return 'warning';
  return null;
}

export function summaryLine(snapshot: UsageSnapshot): string {
  const parts: string[] = [];
  if (snapshot.fiveHour !== null) parts.push(`5h 剩余 ${percentText(remainingPercent(snapshot.fiveHour.percent))}`);
  if (snapshot.weekly !== null) parts.push(`周 剩余 ${percentText(remainingPercent(snapshot.weekly.percent))}`);
  if (snapshot.monthly !== null) parts.push(`月 剩余 ${percentText(remainingPercent(snapshot.monthly.percent))}`);
  const plan = snapshot.planName ? ` · ${snapshot.planName}` : '';
  return `Command Code${plan}：${parts.length > 0 ? parts.join(' · ') : '暂无窗口数据'}`;
}

export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '未知错误');
  return text.length > 180 ? `${text.slice(0, 180)}…` : text;
}
