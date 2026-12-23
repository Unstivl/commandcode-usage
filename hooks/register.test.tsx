import { expect, findAll, find, mount, press, runCommand, test } from '@minimax/mcode-plugin-extension/testing';

import { parseCodexSnapshot, codexSummaryLine } from './codex';
import { FIVE_HOUR_MS, WEEK_MS, isoWindowMs, percentText, remainingPercent, timeElapsedPercent } from './format';
import { dualRingSvg } from './graphics';
import { register } from './register';
import { analyze, planInfo } from './usage';

const NOW = Date.parse('2026-12-21T12:30:00.000Z');
const CODEX_FETCHED_AT = 1700000000000;

const creditsBody = {
  credits: { monthlyCredits: 28.5, purchasedCredits: 0, freeCredits: 0 },
  windowLimits: {
    fiveHour: { used: 0.5, cap: 14, exceeded: false, resetAt: 3 * 3600_000 },
    weekly: { used: 5.25, cap: 35, exceeded: false, resetAt: 26 * 3600_000 },
  },
};
const subscriptionsBody = {
  success: true,
  data: {
    planId: 'individual-goat',
    status: 'active',
    currentPeriodStart: '1969-12-08T00:00:00.000Z',
    currentPeriodEnd: '1970-01-08T00:00:00.000Z',
  },
};
const summaryBody = {
  totalCount: 1234,
  totalCost: 15.5,
  successRate: 100,
  totalTokensIn: 1200000,
  totalTokensOut: 80000,
  totalTokens: 1280000,
  totalMonthlyCredits: 15.5,
  periodBasis: 'billing-period',
  periodStart: '1969-12-08T00:00:00.000Z',
};
const whoamiBody = { success: true, user: { name: 'tester' } };

const codexSnapshotBody = {
  fetchedAt: CODEX_FETCHED_AT,
  source: 'mcode-oauth',
  account: 'codex@example.com',
  planType: 'plus',
  windows: [
    { id: 'five-hour', label: '5 小时窗口', usedPercent: 13, windowMinutes: 300, resetsAt: 3 * 3600_000 },
    { id: 'weekly', label: '每周窗口', usedPercent: 29, windowMinutes: 10080, resetsAt: 26 * 3600_000 },
  ],
  credits: { hasCredits: false, unlimited: false, balance: '0' },
  resetCredits: 2,
  warnings: [],
};

function ok(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, text: JSON.stringify(body) };
}

function httpFor(options: { status?: number; codex?: 'ok' | 'error' | 'down' } = {}) {
  const urls: string[] = [];
  const auth: string[] = [];
  const codexUrls: string[] = [];
  const handler = async (request: { url: string; headers: Readonly<Record<string, string>> }) => {
    if (request.url.startsWith('http://127.0.0.1:')) {
      codexUrls.push(request.url);
      const mode = options.codex ?? 'ok';
      if (mode === 'down') throw new Error('ECONNREFUSED');
      if (!request.url.startsWith('http://127.0.0.1:17893/codex-usage')) {
        return { status: 404, text: '{}' };
      }
      if (mode === 'error') {
        return {
          text: JSON.stringify({ app: 'commandcode-usage-codex', ok: false, error: 'Codex 读取失败：测试错误' }),
        };
      }
      return {
        text: JSON.stringify({ app: 'commandcode-usage-codex', ok: true, snapshot: codexSnapshotBody }),
      };
    }
    urls.push(request.url);
    const header = request.headers.authorization ?? request.headers.Authorization ?? '';
    auth.push(header);
    if (options.status !== undefined) {
      return { status: options.status, text: JSON.stringify({ success: false, message: 'denied' }) };
    }
    if (request.url.includes('/alpha/billing/credits')) return { text: JSON.stringify(creditsBody) };
    if (request.url.includes('/alpha/billing/subscriptions')) return { text: JSON.stringify(subscriptionsBody) };
    if (request.url.includes('/alpha/usage/summary')) return { text: JSON.stringify(summaryBody) };
    if (request.url.includes('/alpha/whoami')) return { text: JSON.stringify(whoamiBody) };
    return { status: 404, text: '{}' };
  };
  return { handler, urls, auth, codexUrls };
}

test('analyze normalises the four Command Code responses', () => {
  const result = analyze(
    {
      credits: ok(200, creditsBody),
      subscriptions: ok(200, subscriptionsBody),
      summary: ok(200, summaryBody),
      whoami: ok(200, whoamiBody),
    },
    NOW,
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const snapshot = result.snapshot;
  expect(snapshot.planId).toBe('individual-goat');
  expect(snapshot.planName).toBe('GOAT');
  expect(snapshot.planStatus).toBe('active');
  expect(snapshot.account).toBe('tester');
  expect(snapshot.warnings).toEqual([]);
  expect(Math.round(snapshot.monthly!.percent * 10) / 10).toBe(35.2);
  expect(Math.round(snapshot.fiveHour!.percent * 10) / 10).toBe(3.6);
  expect(snapshot.weekly!.used).toBe(5.25);
  expect(snapshot.weekly!.cap).toBe(35);
  expect(snapshot.tokens!.total).toBe(1280000);
  expect(snapshot.requests).toBe(1234);
  expect(snapshot.cost).toBe(15.5);
  expect(snapshot.balance!.extra).toBe(0);
  expect(planInfo('individual-go')).toEqual({ name: 'Go', total: 10 });
});

test('analyze treats a 401 as an auth error and keeps partial reads', () => {
  const denied = analyze(
    {
      credits: ok(401, {}),
      subscriptions: ok(200, subscriptionsBody),
      summary: ok(200, summaryBody),
      whoami: ok(200, whoamiBody),
    },
    NOW,
  );
  expect(denied.ok).toBe(false);
  if (!denied.ok) {
    expect(denied.auth).toBe(true);
    expect(denied.error).toContain('401');
  }

  const partial = analyze(
    {
      credits: { status: 500, ok: false, text: 'boom' },
      subscriptions: ok(200, subscriptionsBody),
      summary: ok(200, summaryBody),
      whoami: { status: 0, ok: false, text: '' },
    },
    NOW,
  );
  expect(partial.ok).toBe(true);
  if (partial.ok) {
    expect(partial.snapshot.fiveHour).toBe(null);
    expect(partial.snapshot.monthly).toBe(null);
    expect(partial.snapshot.tokens!.total).toBe(1280000);
    expect(partial.snapshot.warnings.length).toBe(1);
  }
});

test('parseCodexSnapshot normalises a payload and rejects malformed data', () => {
  const parsed = parseCodexSnapshot(JSON.stringify(codexSnapshotBody));
  expect(parsed).not.toBe(null);
  if (parsed !== null) {
    expect(parsed.source).toBe('mcode-oauth');
    expect(parsed.planType).toBe('plus');
    expect(parsed.windows.length).toBe(2);
    expect(parsed.windows[0].usedPercent).toBe(13);
    expect(parsed.windows[1].resetsAt).toBe(26 * 3600_000);
    expect(parsed.credits!.balance).toBe('0');
    expect(parsed.resetCredits).toBe(2);
    expect(codexSummaryLine(parsed)).toBe('Codex · Plus：5h 剩余 87% · 周 剩余 71%');
  }
  expect(parseCodexSnapshot('not json')).toBe(null);
  expect(parseCodexSnapshot('')).toBe(null);
  expect(parseCodexSnapshot('{"windows":[]}')).toBe(null);
});

test('pane guides key setup and shows Codex above Command Code after saving a key', async () => {
  const { handler, urls, auth, codexUrls } = httpFor();
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  expect(find(site, { text: '配置 API Key' })).toBeDefined();
  expect(site.state().status).toBe('needs-key');
  expect(site.state().codexStatus).toBe('ready');
  expect(codexUrls.some((url) => url.endsWith(':17893/codex-usage'))).toBe(true);
  expect(find(site, { text: /Codex（ChatGPT）/ })).toBeDefined();

  await press(site, { type: 'Input' }, 'cc_test_key');

  expect(site.state().status).toBe('ready');
  expect(site.state().hasKey).toBe(true);
  expect(urls.length).toBe(4);
  expect(urls.some((url) => url.endsWith('/alpha/billing/credits'))).toBe(true);
  expect(urls.some((url) => url.includes('/alpha/usage/summary?since=1969-12-08T00%3A00%3A00.000Z'))).toBe(true);
  expect(auth.every((value) => value === 'Bearer cc_test_key')).toBe(true);
  expect(find(site, { text: /Codex · Command Code 额度/ })).toBeDefined();
  expect(find(site, { label: 'Plus' })).toBeDefined();
  expect(find(site, { label: 'MCode OAuth' })).toBeDefined();
  expect(find(site, { text: /账号 codex@example.com/ })).toBeDefined();
  expect(find(site, { text: /Credits：无 · 重置卡：2 张/ })).toBeDefined();
  expect(findAll(site, { type: 'Progress' }).length).toBe(0);
  const svgs = findAll(site, { type: 'Svg' });
  expect(svgs.length).toBe(6);
  const divider = find(site, { key: 'divider' });
  expect(divider).toBeDefined();
  if (divider) {
    expect(String((divider.node.props as Record<string, unknown>).source)).toContain('<line');
  }
  const sourceOf = (key: string): string => {
    const found = find(site, { key });
    return found ? String((found.node.props as Record<string, unknown>).source ?? '') : '';
  };
  const ring = sourceOf('codex-ring-five-hour');
  expect(ring).toContain('stroke="#22c55e"');
  expect(ring).toContain('stroke="#5686fe"');
  expect(ring).toContain('rotate(-90');
  expect(ring).toContain('已用');
  expect(ring).toContain('>13%</text>');
  expect(ring).toContain('fill="#22c55e"');
  expect(ring).toContain('fill="#252831"');
  const ringArcs = ring.split('stroke-dasharray=').length - 1;
  expect(ringArcs).toBe(2);
  const ccRingFive = sourceOf('cc-ring-five');
  const ccRingWeek = sourceOf('cc-ring-week');
  const ccRingMonth = sourceOf('cc-ring-month');
  expect(ccRingFive).toContain('>3.6%</text>');
  expect(ccRingWeek).toContain('>15%</text>');
  expect(ccRingMonth).toContain('stroke="#22c55e"');
  expect(ccRingMonth).toContain('stroke="#5686fe"');
  expect(ccRingMonth).toContain('>35.2%</text>');
  expect(find(site, { key: 'codex-time-five-hour' })).not.toBeDefined();
  expect(find(site, { key: 'cc-time-month' })).not.toBeDefined();
  expect(find(site, { text: /剩余 87%/ })).toBeDefined();
  expect(find(site, { text: /剩余 71%/ })).toBeDefined();
  expect(find(site, { text: /剩余 96.4%/ })).toBeDefined();
  expect(find(site, { text: /0.5 \/ 14 credits/ })).toBeDefined();
  expect(find(site, { text: /剩余 85%/ })).toBeDefined();
  expect(find(site, { text: /5.25 \/ 35 credits/ })).toBeDefined();
  expect(find(site, { text: /剩余 64.8%/ })).toBeDefined();
  expect(find(site, { text: /15.5 \/ 44 credits/ })).toBeDefined();
  expect(findAll(site, { text: /重置已过 40%/ }).length).toBe(2);
  expect(findAll(site, { text: /重置已过 84.5%/ }).length).toBe(2);
  expect(find(site, { text: /重置已过 77.4%/ })).toBeDefined();
  expect(findAll(site, { text: /3 小时后重置/ }).length).toBe(2);
  expect(findAll(site, { text: /1 天 2 小时后重置/ }).length).toBe(2);
  expect(find(site, { text: /7 天后重置/ })).toBeDefined();
  expect(find(site, { text: /套餐与余额/ })).toBeDefined();
  expect(find(site, { text: /GOAT/ })).toBeDefined();
  expect(find(site, { text: /账号 tester/ })).toBeDefined();
  expect(find(site, { text: /1,280,000/ })).toBeDefined();
  expect(find(site, { text: /1,234/ })).toBeDefined();
  expect(find(site, { text: /刷新失败/ })).not.toBeDefined();
  expect(find(site, { label: '更换 Key' })).toBeDefined();
});

test('pane surfaces a rejected Command Code key while keeping the Codex section', async () => {
  const { handler } = httpFor({ status: 401 });
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  await press(site, { type: 'Input' }, 'bad_key');

  expect(site.state().status).toBe('error');
  expect(site.state().codexStatus).toBe('ready');
  expect(String(site.state().error)).toContain('401');
  expect(find(site, { text: /API Key 无效或已过期/ })).toBeDefined();
  expect(find(site, { label: '重试' })).toBeDefined();
  expect(find(site, { label: 'MCode OAuth' })).toBeDefined();
  expect(find(site, { text: /剩余 87%/ })).toBeDefined();
  expect(find(site, { text: /重置已过 40%/ })).toBeDefined();
  expect(find(site, { text: /剩余 71%/ })).toBeDefined();
  expect(find(site, { text: /重置已过 84.5%/ })).toBeDefined();
  const svgSources = findAll(site, { type: 'Svg' }).map((found) =>
    String((found.node.props as Record<string, unknown>).source ?? ''),
  );
  expect(svgSources.some((source) => source.includes('>13%</text>'))).toBe(true);
  expect(svgSources.some((source) => source.includes('>29%</text>'))).toBe(true);
});

test('codex failure shows a retry hint without hiding Command Code data', async () => {
  const { handler } = httpFor({ codex: 'error' });
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  await press(site, { type: 'Input' }, 'cc_test_key');

  expect(site.state().status).toBe('ready');
  expect(site.state().codexStatus).toBe('error');
  expect(String(site.state().codexError)).toContain('Codex 读取失败：测试错误');
  expect(find(site, { label: '重试 Codex' })).toBeDefined();
  expect(find(site, { text: /Codex 读取失败：测试错误/ })).toBeDefined();
  expect(find(site, { text: /GOAT/ })).toBeDefined();
  expect(find(site, { text: /Codex（ChatGPT）/ })).toBeDefined();
});


test('retry Codex only refreshes Codex and never touches Command Code', async () => {
  let codexCalls = 0;
  let codexDown = true;
  const { handler, urls } = httpFor();
  const flaky = async (request: { url: string; headers: Readonly<Record<string, string>> }) => {
    if (request.url.startsWith('http://127.0.0.1:')) {
      codexCalls += 1;
      if (codexDown) {
        return {
          text: JSON.stringify({ app: 'commandcode-usage-codex', ok: false, error: 'Codex 读取失败：暂不可用' }),
        };
      }
    }
    return handler(request);
  };
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: flaky });
  await press(site, { type: 'Input' }, 'cc_test_key');
  expect(site.state().status).toBe('ready');
  expect(site.state().codexStatus).toBe('error');
  expect(urls.length).toBe(4);
  const callsBefore = codexCalls;
  codexDown = false;
  await press(site, { label: '重试 Codex' });
  expect(site.state().codexStatus).toBe('ready');
  expect(site.state().codexError).toBe('');
  expect(codexCalls > callsBefore).toBe(true);
  expect(urls.length).toBe(4);
  expect(site.state().status).toBe('ready');
});

test('dual ring encodes used quota and elapsed time as inner and outer arcs', () => {
  const svg = dualRingSvg(25, 50, '#22c55e', '#5686fe');
  expect(svg).toContain('stroke="#22c55e"');
  expect(svg).toContain('stroke="#5686fe"');
  expect(svg).toContain('rotate(-90');
  expect(svg).toContain('已用');
  expect(svg).toContain('>25%</text>');
  expect(svg).toContain('fill="#252831"');
  expect(svg.split('stroke-dasharray=').length - 1).toBe(2);
  const outerC = Math.round(2 * Math.PI * 35 * 100) / 100;
  const outerDash = Math.round(0.5 * 2 * Math.PI * 35 * 100) / 100;
  expect(svg).toContain(`stroke-dasharray="${outerDash} ${outerC}"`);
  const innerC = Math.round(2 * Math.PI * 26 * 100) / 100;
  const innerDash = Math.round(0.25 * 2 * Math.PI * 26 * 100) / 100;
  expect(svg).toContain(`stroke-dasharray="${innerDash} ${innerC}"`);
  expect(dualRingSvg(0, 30, '#22c55e', '#5686fe')).not.toContain('stroke="#22c55e"');
  expect(dualRingSvg(10, null, '#22c55e', '#5686fe')).not.toContain('stroke="#5686fe"');
  const full = dualRingSvg(120, 100, '#22c55e', '#5686fe');
  expect(full).toContain(`stroke-dasharray="${innerC} ${innerC}"`);
  expect(full).toContain(`stroke-dasharray="${outerC} ${outerC}"`);
  expect(full).toContain('>100%</text>');
  expect(remainingPercent(13)).toBe(87);
  expect(percentText(95.5)).toBe('95.5%');
  expect(percentText(87)).toBe('87%');
});

test('timeElapsedPercent grows as a window approaches its reset', () => {
  expect(Math.round(timeElapsedPercent(NOW + 3 * 3600_000, FIVE_HOUR_MS, NOW)! * 10) / 10).toBe(40);
  expect(Math.round(timeElapsedPercent(NOW + 26 * 3600_000, WEEK_MS, NOW)! * 10) / 10).toBe(84.5);
  expect(timeElapsedPercent(NOW - 1000, FIVE_HOUR_MS, NOW)).toBe(100);
  expect(timeElapsedPercent(NOW + 99 * 3600_000, FIVE_HOUR_MS, NOW)).toBe(0);
  expect(timeElapsedPercent(null, FIVE_HOUR_MS, NOW)).toBe(null);
  expect(timeElapsedPercent(NOW + 1000, null, NOW)).toBe(null);
  expect(isoWindowMs('2026-12-08T10:55:05.000Z', '2027-01-08T10:55:05.000Z')).toBe(31 * 24 * 3600_000);
});

test('band row is hidden by default and shows a compact setup badge only when enabled', async () => {
  const hidden = await mount({ register, site: 'above-prompt' });
  expect(find(hidden, { type: 'Button' })).not.toBeDefined();

  const shown = await mount({
    register,
    site: 'above-prompt',
    http: httpFor({ codex: 'down' }).handler,
    state: { showBand: true },
  });
  expect(find(shown, { label: '额度 读取失败' })).toBeDefined();
  await press(shown, { label: '额度 读取失败' });
  const opens = shown.effects.filter((effect) => effect.type === 'ui.open');
  const last = opens[opens.length - 1];
  expect(last).toBeDefined();
  if (last && last.type === 'ui.open') {
    expect(last.id).toBe('commandcode-usage');
    expect(last.focus).toBe(true);
  }
});

test('pane opens a background tab on session start and carries a compact badge switch', async () => {
  const { handler } = httpFor();
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  const opened = site.effects.find((effect) => effect.type === 'ui.open');
  expect(opened).toBeDefined();
  if (opened && opened.type === 'ui.open') {
    expect(opened.id).toBe('commandcode-usage');
    expect(opened.focus ?? false).toBe(false);
  }
  expect(find(site, { type: 'Switch' })).toBeDefined();
  expect(findAll(site, { type: 'Switch' }).length).toBe(2);
  expect(site.state().keepOpen).toBe(true);
  expect(find(site, { text: /关闭面板后自动重新打开（保持侧栏常开）/ })).toBeDefined();
});

test('compact badge shows the busiest window across both services and /ccusage reports both summaries', async () => {
  const { handler } = httpFor();
  const pane = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  await press(pane, { type: 'Input' }, 'cc_test_key');
  const cached = String(pane.state().data);
  const cachedCodex = String(pane.state().codexData);
  expect(cached.length > 0).toBe(true);
  expect(cachedCodex.length > 0).toBe(true);

  const band = await mount({
    register,
    site: 'above-prompt',
    http: httpFor().handler,
    state: {
      data: cached,
      codexData: cachedCodex,
      status: 'ready',
      codexStatus: 'ready',
      hasKey: true,
      fetchedAt: NOW,
      codexFetchedAt: CODEX_FETCHED_AT,
      showBand: true,
    },
  });
  expect(find(band, { label: '额度 剩余 64.8%' })).toBeDefined();

  const answer = await runCommand(band, 'ccusage');
  const text = String(answer.text ?? '');
  expect(text).toContain('Codex · Plus：5h 剩余 87% · 周 剩余 71%');
  expect(text).toContain(' ｜ ');
  expect(text).toContain('Command Code · GOAT');
  expect(text).toContain('5h 剩余 96.4%');
  expect(text).toContain('周 剩余 85%');
  expect(text).toContain('月 剩余 64.8%');
  const opened = band.effects.find((effect) => effect.type === 'ui.open');
  expect(opened).toBeDefined();
});
