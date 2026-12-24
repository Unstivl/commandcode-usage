import { expect, findAll, find, mount, press, runCommand, test } from '@minimax/mcode-plugin-extension/testing';

import { parseCodexSnapshot, codexSummaryLine } from './codex';
import { FIVE_HOUR_MS, WEEK_MS, isoWindowMs, percentText, remainingPercent, timeElapsedPercent } from './format';
import { dualRingSvg } from './graphics';
import { register } from './register';
import { analyze, planInfo } from './usage';
import {
  analyzeOpenDesign,
  odSummaryLine,
  parseOdDeviceStart,
  parseOdDeviceToken,
  parseOpenDesignSnapshot,
  planDisplayName,
} from './opendesign';
import { analyzeOpenCode, ocSummaryLine, parseOpenCodeSnapshot } from './opencode';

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
const OD_WORKSPACE = 'ws_demo_001';
const odWalletBody = {
  balanceUsd: '12.30',
  expiresAt: '2099-01-01T00:00:00.000Z',
  updatedAt: '2026-12-21T12:00:00.000Z',
  billingScopeVersion: 2,
  workspaceId: OD_WORKSPACE,
  workspaceMemberId: 'wm_demo_001',
};
const odPreflightBody = {
  schemaVersion: 1,
  workspaceId: OD_WORKSPACE,
  workspaceMemberId: 'wm_demo_001',
  modelId: null,
  generatedAt: '2026-12-21T12:30:00.000Z',
  balanceUsd: '12.30',
  codingPlan: {
    workspaceId: OD_WORKSPACE,
    generatedAt: '2026-12-21T12:30:00.000Z',
    eligible: true,
    tier: 'go',
    windows: [
      {
        policyId: 'five',
        durationSeconds: 18000,
        resetMode: 'rolling',
        usedCredits: '4.5',
        limitCredits: '18',
        remainingCredits: '13.5',
        windowStart: '2026-12-21T10:00:00.000Z',
        resetsAt: '2026-12-21T15:00:00.000Z',
      },
      {
        policyId: 'week',
        durationSeconds: 604800,
        resetMode: 'rolling',
        usedCredits: '20',
        limitCredits: '55',
        remainingCredits: '35',
        windowStart: '2026-12-17T12:30:00.000Z',
        resetsAt: '2026-12-24T12:30:00.000Z',
      },
    ],
  },
  modelCovered: null,
  funding: 'coding_plan',
  fundingCheck: 'ok',
};
const odDeviceStartBody = {
  deviceId: 'dev_demo_001',
  userCode: 'DEMO42',
  status: 'pending',
  cliVersion: '0.3.0',
  host: 'MCode',
  profile: 'prod',
  expiresAt: '2099-01-01T00:00:00.000Z',
  deviceSecret: 'device_secret_demo',
  activationUrl: 'https://open-design.ai/cloud/cli/activate?deviceId=dev_demo_001&userCode=DEMO42',
  pollIntervalSeconds: 2,
};
const odApprovedBody = {
  deviceId: 'dev_demo_001',
  userCode: 'DEMO42',
  status: 'approved',
  cliVersion: '0.3.0',
  host: 'MCode',
  profile: 'prod',
  expiresAt: '2099-01-01T00:00:00.000Z',
  controlKeyId: 'ck_demo',
  controlKey: 'ctrl_demo_secret',
  runtimeKey: 'rt_demo_secret',
  user: {
    id: 'usr_demo',
    authUserId: 'auth_demo',
    email: 'designer@example.com',
    name: 'Demo Designer',
    image: '',
    status: 'active',
    plan: 'go',
  },
};
const odPendingBody = {
  ...odApprovedBody,
  status: 'pending',
  controlKey: null,
  controlKeyId: null,
  runtimeKey: null,
  user: null,
};
const ocUsageBody = {
  useBalance: true,
  usage: {
    rolling: { status: 'ok', percent: 35, resetsAt: '2026-12-21T15:15:00.000Z' },
    weekly: { status: 'ok', percent: 50, resetsAt: '2026-12-28T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 20, resetsAt: '2027-01-01T00:00:00.000Z' },
  },
};

function ok(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, text: JSON.stringify(body) };
}

function httpFor(
  options: {
    status?: number;
    codex?: 'ok' | 'error' | 'down';
    od?: 'approve' | 'pending' | 'expired';
    oc?: 'ok' | 'unauthorized' | 'nosub' | 'cloudflare';
  } = {},
) {
  const urls: string[] = [];
  const auth: string[] = [];
  const codexUrls: string[] = [];
  const odUrls: string[] = [];
  const odAuth: string[] = [];
  const ocUrls: string[] = [];
  const ocAuth: string[] = [];
  const handler = async (request: {
    url: string;
    method?: string;
    headers: Readonly<Record<string, string>>;
    body?: string;
  }) => {
    if (request.url.startsWith('https://amr-api.open-design.ai/')) {
      odUrls.push(request.url);
      const odHeader = request.headers.authorization ?? request.headers.Authorization ?? '';
      odAuth.push(odHeader);
      if (request.url.endsWith('/api/v1/cli/device-authorizations')) {
        return { status: 201, headers: { 'content-type': 'application/json' }, text: JSON.stringify(odDeviceStartBody) };
      }
      if (request.url.includes('/cli/device-authorizations/') && request.url.endsWith('/token')) {
        const mode = options.od ?? 'approve';
        const body = mode === 'pending' ? odPendingBody : mode === 'expired' ? { ...odPendingBody, status: 'expired' } : odApprovedBody;
        return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(body) };
      }
      if (request.url.endsWith('/v1/wallet/balance')) {
        return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(odWalletBody) };
      }
      if (request.url.includes('/billing/preflight')) {
        return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(odPreflightBody) };
      }
      if (request.url.includes('/billing/coding-plan-usage')) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ ...odPreflightBody.codingPlan, workspaceId: OD_WORKSPACE }),
        };
      }
      return { status: 404, text: '{}' };
    }
    if (request.url.startsWith('https://opencode.ai/')) {
      ocUrls.push(request.url);
      const ocHeader = request.headers.authorization ?? request.headers.Authorization ?? '';
      ocAuth.push(ocHeader);
      const mode = options.oc ?? 'ok';
      if (mode === 'unauthorized') {
        return {
          status: 401,
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ type: 'error', error: { type: 'AuthError', message: 'Unauthorized' } }),
        };
      }
      if (mode === 'nosub') {
        return {
          status: 403,
          headers: { 'content-type': 'application/json' },
          text: JSON.stringify({ type: 'error', error: { type: 'EntitlementError', message: 'OpenCode Go subscription required.' } }),
        };
      }
      if (mode === 'cloudflare') {
        return { status: 403, headers: { 'content-type': 'application/json', 'cf-mitigated': 'challenge' }, text: 'blocked' };
      }
      return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(ocUsageBody) };
    }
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
  return { handler, urls, auth, codexUrls, odUrls, odAuth, ocUrls, ocAuth };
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

  await press(site, { type: 'Input', key: 'api-key' }, 'cc_test_key');

  expect(site.state().status).toBe('ready');
  expect(site.state().hasKey).toBe(true);
  expect(urls.length).toBe(4);
  expect(urls.some((url) => url.endsWith('/alpha/billing/credits'))).toBe(true);
  expect(urls.some((url) => url.includes('/alpha/usage/summary?since=1969-12-08T00%3A00%3A00.000Z'))).toBe(true);
  expect(auth.every((value) => value === 'Bearer cc_test_key')).toBe(true);
  expect(find(site, { text: /Codex · OpenDesign · OpenCode · Command Code 额度/ })).toBeDefined();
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
  await press(site, { type: 'Input', key: 'api-key' }, 'bad_key');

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
  await press(site, { type: 'Input', key: 'api-key' }, 'cc_test_key');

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
  await press(site, { type: 'Input', key: 'api-key' }, 'cc_test_key');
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
  await press(pane, { type: 'Input', key: 'api-key' }, 'cc_test_key');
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
test('analyzeOpenDesign normalises preflight windows, wallet balance and device auth payloads', () => {
  const result = analyzeOpenDesign(
    { wallet: ok(200, odWalletBody), plan: ok(200, odPreflightBody) },
    NOW,
    'designer@example.com',
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const snapshot = result.snapshot;
  expect(snapshot.tier).toBe('go');
  expect(snapshot.planName).toBe('Go');
  expect(snapshot.workspaceId).toBe(OD_WORKSPACE);
  expect(snapshot.balanceUsd).toBe(12.3);
  expect(snapshot.account).toBe('designer@example.com');
  expect(snapshot.windows.length).toBe(2);
  expect(snapshot.windows[0].label).toBe('5 小时窗口');
  expect(snapshot.windows[0].used).toBe(4.5);
  expect(snapshot.windows[0].cap).toBe(18);
  expect(Math.round(snapshot.windows[0].percent * 10) / 10).toBe(25);
  expect(snapshot.windows[1].label).toBe('每周窗口');
  expect(Math.round(snapshot.windows[1].percent * 10) / 10).toBe(36.4);
  expect(odSummaryLine(snapshot)).toBe('OpenDesign · Go：5h 剩余 75% · 周 剩余 63.6%');
  expect(planDisplayName('go_plus')).toBe('Go Plus');
  const parsed = parseOpenDesignSnapshot(JSON.stringify(snapshot));
  expect(parsed).not.toBe(null);
  if (parsed !== null) expect(parsed.windows.length).toBe(2);

  const denied = analyzeOpenDesign(
    { wallet: ok(401, { error: 'unauthenticated' }), plan: ok(200, odPreflightBody) },
    NOW,
  );
  expect(denied.ok).toBe(false);
  if (!denied.ok) expect(denied.auth).toBe(true);

  const planFailed = analyzeOpenDesign(
    { wallet: ok(200, odWalletBody), plan: { status: 500, ok: false, text: 'boom' } },
    NOW,
  );
  expect(planFailed.ok).toBe(false);
  if (!planFailed.ok) expect(planFailed.auth).toBe(false);

  const topLevel = analyzeOpenDesign(
    { wallet: ok(200, odWalletBody), plan: ok(200, { ...odPreflightBody.codingPlan, workspaceId: OD_WORKSPACE }) },
    NOW,
  );
  expect(topLevel.ok).toBe(true);
  if (topLevel.ok) expect(topLevel.snapshot.windows.length).toBe(2);

  const start = parseOdDeviceStart(JSON.stringify(odDeviceStartBody));
  expect(start).not.toBe(null);
  if (start !== null) {
    expect(start.userCode).toBe('DEMO42');
    expect(start.activationUrl).toContain('userCode=DEMO42');
  }
  const token = parseOdDeviceToken(JSON.stringify(odApprovedBody));
  expect(token).not.toBe(null);
  if (token !== null) {
    expect(token.status).toBe('approved');
    expect(token.controlKey).toBe('ctrl_demo_secret');
    expect(token.account).toBe('designer@example.com');
  }
});

test('pane connects OpenDesign with device authorization and shows its card between Codex and Command Code', async () => {
  const { handler, odUrls, odAuth } = httpFor({ od: 'approve' });
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  expect(site.state().odStatus).toBe('needs-auth');
  expect(find(site, { label: '连接 OpenDesign' })).toBeDefined();

  await press(site, { label: '连接 OpenDesign' });
  expect(site.state().odStatus).toBe('pending');
  expect(site.state().odUserCode).toBe('DEMO42');
  expect(String(site.state().odAuthUrl)).toContain('userCode=DEMO42');
  expect(find(site, { text: /授权码/ })).toBeDefined();
  expect(find(site, { text: 'DEMO42' })).toBeDefined();
  expect(find(site, { label: '打开 OpenDesign 授权页' })).toBeDefined();

  await press(site, { label: '我已完成授权' });
  expect(site.state().odStatus).toBe('ready');
  expect(site.state().odHasAuth).toBe(true);
  expect(String(site.state().odAccount)).toBe('designer@example.com');
  expect(odUrls.some((url) => url.endsWith('/api/v1/cli/device-authorizations'))).toBe(true);
  expect(odUrls.some((url) => url.endsWith('/token'))).toBe(true);
  expect(odUrls.some((url) => url.endsWith('/v1/wallet/balance'))).toBe(true);
  expect(odUrls.some((url) => url.includes('/billing/preflight'))).toBe(true);
  expect(odAuth.some((value) => value === 'Bearer ctrl_demo_secret')).toBe(true);
  expect(find(site, { label: 'Go' })).toBeDefined();
  expect(find(site, { text: /账号 designer@example.com/ })).toBeDefined();
  expect(find(site, { text: /API 钱包/ })).toBeDefined();
  expect(find(site, { text: /\$12\.30/ })).toBeDefined();
  expect(find(site, { text: /剩余 75%/ })).toBeDefined();
  expect(find(site, { text: /剩余 63.6%/ })).toBeDefined();
  expect(find(site, { text: /\$4\.50 \/ \$18\.00/ })).toBeDefined();
  expect(find(site, { text: /\$20\.00 \/ \$55\.00/ })).toBeDefined();
  const sourceOf = (key: string): string => {
    const found = find(site, { key });
    return found ? String((found.node.props as Record<string, unknown>).source ?? '') : '';
  };
  expect(sourceOf('od-ring-five')).toContain('>25%</text>');
  expect(sourceOf('od-ring-week')).toContain('>36.4%</text>');

  const treeJson = JSON.stringify(site.tree());
  const codexAt = treeJson.indexOf('codex-group');
  const odAt = treeJson.indexOf('od-group');
  const dividerAt = treeJson.indexOf('divider');
  expect(codexAt >= 0 && odAt > codexAt && dividerAt > odAt).toBe(true);

  const answer = await runCommand(site, 'ccusage');
  const commandText = String(answer.text ?? '');
  expect(commandText).toContain('OpenDesign · Go：5h 剩余 75% · 周 剩余 63.6%');
});

test('OpenDesign device authorization stays pending quietly and reports expired codes', async () => {
  const pending = httpFor({ od: 'pending' });
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: pending.handler });
  await press(site, { label: '连接 OpenDesign' });
  await press(site, { label: '我已完成授权' });
  expect(site.state().odStatus).toBe('pending');
  expect(site.state().odHasAuth).toBe(false);
  await press(site, { label: '取消' });
  expect(site.state().odStatus).toBe('needs-auth');

  const expired = httpFor({ od: 'expired' });
  const second = await mount({ register, site: 'pane', id: 'commandcode-usage', http: expired.handler });
  await press(second, { label: '连接 OpenDesign' });
  await press(second, { label: '我已完成授权' });
  expect(second.state().odStatus).toBe('needs-auth');
  expect(String(second.state().odError)).toContain('过期');
});


test('analyzeOpenCode normalises usage windows, rate limits and auth errors', () => {
  const good = analyzeOpenCode({ status: 200, ok: true, text: JSON.stringify(ocUsageBody) }, NOW);
  expect(good.ok).toBe(true);
  if (good.ok) {
    expect(good.snapshot.useBalance).toBe(true);
    expect(good.snapshot.windows.length).toBe(3);
    expect(good.snapshot.windows[0].label).toBe('5 小时窗口');
    expect(good.snapshot.windows[0].percent).toBe(35);
    expect(good.snapshot.windows[0].resetsAt).toBe(Date.parse('2026-12-21T15:15:00.000Z'));
    expect(good.snapshot.windows[1].label).toBe('每周窗口');
    expect(good.snapshot.windows[2].label).toBe('月度额度');
    expect(ocSummaryLine(good.snapshot)).toBe('OpenCode Go：5h 剩余 65% · 周 剩余 50% · 月 剩余 80%');
    expect(parseOpenCodeSnapshot(JSON.stringify(good.snapshot))).not.toBe(null);
  }

  const limited = analyzeOpenCode(
    {
      status: 200,
      ok: true,
      text: JSON.stringify({
        usage: {
          rolling: { status: 'rate-limited', percent: 100, resetsAt: '2026-12-21T15:15:00.000Z' },
          weekly: { status: 'ok', percent: 10, resetsAt: '2026-12-28T00:00:00.000Z' },
          monthly: { status: 'ok', percent: 5, resetsAt: '2027-01-01T00:00:00.000Z' },
        },
      }),
    },
    NOW,
  );
  expect(limited.ok).toBe(true);
  if (limited.ok) {
    expect(limited.snapshot.windows[0].rateLimited).toBe(true);
    expect(limited.snapshot.windows[0].percent).toBe(100);
  }

  const unstarted = analyzeOpenCode(
    {
      status: 200,
      ok: true,
      text: JSON.stringify({
        usage: {
          rolling: { status: 'ok', percent: 0, resetsAt: '2026-12-21T17:30:00.000Z' },
          weekly: { status: 'ok', percent: 10, resetsAt: '2026-12-28T00:00:00.000Z' },
          monthly: { status: 'ok', percent: 5, resetsAt: '2027-01-01T00:00:00.000Z' },
        },
      }),
    },
    NOW,
  );
  expect(unstarted.ok).toBe(true);
  if (unstarted.ok) expect(unstarted.snapshot.windows[0].resetsAt).toBe(null);

  const unauthorized = analyzeOpenCode({ status: 401, ok: false, text: '{}' }, NOW);
  expect(unauthorized.ok).toBe(false);
  if (!unauthorized.ok) {
    expect(unauthorized.auth).toBe(true);
    expect(unauthorized.error).toContain('API Key');
  }
  const nosub = analyzeOpenCode({ status: 403, ok: false, text: '{}', headers: {} }, NOW);
  expect(nosub.ok).toBe(false);
  if (!nosub.ok) {
    expect(nosub.noSubscription).toBe(true);
    expect(nosub.error).toContain('OpenCode Go 订阅');
  }
  const blocked = analyzeOpenCode({ status: 403, ok: false, text: '', headers: { 'cf-mitigated': 'challenge' } }, NOW);
  expect(blocked.ok).toBe(false);
  if (!blocked.ok) {
    expect(blocked.noSubscription).toBe(false);
    expect(blocked.error).toContain('Cloudflare');
  }
});

test('pane connects OpenCode Go with an API key and remembers folded sections', async () => {
  const { handler, ocUrls, ocAuth } = httpFor();
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: handler });
  expect(site.state().ocStatus).toBe('needs-key');
  expect(find(site, { text: /OpenCode Go/ })).toBeDefined();
  expect(find(site, { key: 'oc-api-key' })).toBeDefined();

  await press(site, { type: 'Input', key: 'oc-api-key' }, 'oc_test_key');
  expect(site.state().ocStatus).toBe('ready');
  expect(site.state().ocHasKey).toBe(true);
  expect(ocUrls.some((url) => url.endsWith('/zen/go/v1/usage'))).toBe(true);
  expect(ocAuth.some((value) => value === 'Bearer oc_test_key')).toBe(true);
  expect(find(site, { text: /剩余 65%/ })).toBeDefined();
  expect(find(site, { text: /剩余 50%/ })).toBeDefined();
  expect(find(site, { text: /剩余 80%/ })).toBeDefined();
  expect(find(site, { text: /Use balance/ })).toBeDefined();
  expect(find(site, { key: 'oc-ring-rolling' })).toBeDefined();

  const treeJson = JSON.stringify(site.tree());
  const order = ['codex-group', 'od-group', 'oc-group', 'divider', 'cc-section'];
  const positions = order.map((key) => treeJson.indexOf('"' + key + '"'));
  expect(positions.every((value) => value >= 0)).toBe(true);
  for (let index = 1; index < positions.length; index += 1) {
    expect(positions[index] > positions[index - 1]).toBe(true);
  }

  const answer = await runCommand(site, 'ccusage');
  expect(String(answer.text ?? '')).toContain('OpenCode Go：5h 剩余 65% · 周 剩余 50% · 月 剩余 80%');

  await press(site, { key: 'oc-fold' });
  expect(site.state().foldOc).toBe(true);
  expect(find(site, { key: 'oc-ring-rolling' })).not.toBeDefined();
  expect(find(site, { text: /OpenCode Go：5h 剩余 65% · 周 剩余 50% · 月 剩余 80%/ })).toBeDefined();
  await press(site, { key: 'oc-fold' });
  expect(site.state().foldOc).toBe(false);
  expect(find(site, { key: 'oc-ring-rolling' })).toBeDefined();

  await press(site, { key: 'codex-fold' });
  expect(site.state().foldCodex).toBe(true);
  expect(find(site, { key: 'codex-ring-five-hour' })).not.toBeDefined();
  expect(find(site, { text: /Codex · Plus：5h 剩余 87% · 周 剩余 71%/ })).toBeDefined();

  await press(site, { key: 'od-fold' });
  expect(site.state().foldOd).toBe(true);
  await press(site, { key: 'cc-fold' });
  expect(site.state().foldCc).toBe(true);
  expect(find(site, { text: /未配置 Command Code API Key/ })).toBeDefined();
});

test('OpenCode Go reports invalid keys and accounts without a subscription', async () => {
  const denied = httpFor({ oc: 'unauthorized' });
  const site = await mount({ register, site: 'pane', id: 'commandcode-usage', http: denied.handler });
  await press(site, { type: 'Input', key: 'oc-api-key' }, 'bad_oc_key');
  expect(site.state().ocStatus).toBe('error');
  expect(String(site.state().ocError)).toContain('API Key 无效');
  expect(site.state().ocShowKey).toBe(true);
  expect(find(site, { text: /API Key 无效或已过期/ })).toBeDefined();
  expect(find(site, { label: '重试 OpenCode' })).toBeDefined();

  const nosub = httpFor({ oc: 'nosub' });
  const second = await mount({ register, site: 'pane', id: 'commandcode-usage', http: nosub.handler });
  await press(second, { type: 'Input', key: 'oc-api-key' }, 'no_go_key');
  expect(second.state().ocStatus).toBe('error');
  expect(String(second.state().ocError)).toContain('没有 OpenCode Go 订阅');
  expect(find(second, { label: '重试 OpenCode' })).toBeDefined();
});
