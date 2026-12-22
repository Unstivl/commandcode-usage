// Pure SVG builders for the quota visuals in the pane.
// The host's Progress element always fills left-to-right; these SVGs carry a
// concentric dual ring instead: the inner arc is used quota (with its percentage
// written inside the ring) and the outer arc is elapsed reset time.
export const TRACK_COLOR = '#8b93a1';

const BASE_SIZE = 76;
const BASE_CX = 38;
const OUTER_RADIUS = 35;
const OUTER_STROKE = 4.5;
const INNER_RADIUS = 26;
const INNER_STROKE = 6;
const CENTER_RADIUS = 20.6;
const FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function round2(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function pctText(value: number): string {
  const safe = clampPercent(value);
  return `${Math.round(safe * 10) / 10}%`;
}

function trackCircle(cx: number, radius: number, stroke: number): string {
  return (
    `<circle cx="${round2(cx)}" cy="${round2(cx)}" r="${round2(radius)}" fill="none" stroke="${TRACK_COLOR}" stroke-opacity="0.22" stroke-width="${round2(stroke)}"/>`
  );
}

function arcCircle(cx: number, radius: number, stroke: number, color: string, percent: number): string {
  const safe = clampPercent(percent);
  if (safe <= 0) return '';
  const circumference = 2 * Math.PI * radius;
  const dash = (safe / 100) * circumference;
  return (
    `<circle cx="${round2(cx)}" cy="${round2(cx)}" r="${round2(radius)}" fill="none" stroke="${color}" stroke-width="${round2(stroke)}" stroke-linecap="round" stroke-dasharray="${round2(dash)} ${round2(circumference)}" transform="rotate(-90 ${round2(cx)} ${round2(cx)})"/>`
  );
}

/**
 * Two concentric rings, both starting at 12 o'clock and filling clockwise:
 * - inner ring (thicker): used quota percent, in `quotaColor`; its centre shows
 *   a dot in the same colour, "已用" and the used percentage
 * - outer ring (thinner): elapsed time percent toward reset, in `timeColor`
 * When the inner arc is longer than the outer one, quota is being consumed
 * faster than the window is counting down.
 */
export function dualRingSvg(
  usedPercent: number,
  elapsedPercent: number | null,
  quotaColor: string,
  timeColor = '#5686fe',
  size = BASE_SIZE,
): string {
  const scale = size / BASE_SIZE;
  const cx = size / 2;
  const outerRadius = OUTER_RADIUS * scale;
  const outerStroke = OUTER_STROKE * scale;
  const innerRadius = INNER_RADIUS * scale;
  const innerStroke = INNER_STROKE * scale;
  const outer =
    elapsedPercent === null ? '' : arcCircle(cx, outerRadius, outerStroke, timeColor, elapsedPercent);
  const inner = arcCircle(cx, innerRadius, innerStroke, quotaColor, usedPercent);
  const valueText = pctText(usedPercent);
  const valueSize = (valueText.length >= 5 ? 11 : valueText.length === 4 ? 12.5 : 14) * scale;
  const center =
    `<circle cx="${round2(cx)}" cy="${round2(cx)}" r="${round2(CENTER_RADIUS * scale)}" fill="#252831"/>` +
    `<circle cx="${round2(cx - 9.8 * scale)}" cy="${round2(cx - 6.8 * scale)}" r="${round2(2.2 * scale)}" fill="${quotaColor}"/>` +
    `<text x="${round2(cx - 6.4 * scale)}" y="${round2(cx - 4 * scale)}" text-anchor="start" font-family="${FONT_FAMILY}" font-size="${round2(8.5 * scale)}" font-weight="500" fill="#b9c1cf">已用</text>` +
    `<text x="${round2(cx)}" y="${round2(cx + 13.5 * scale)}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${round2(valueSize)}" font-weight="700" fill="#f5f7fb">${valueText}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    trackCircle(cx, outerRadius, outerStroke) +
    trackCircle(cx, innerRadius, innerStroke) +
    outer +
    inner +
    center +
    '</svg>'
  );
}
