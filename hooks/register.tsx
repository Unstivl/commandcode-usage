import type { Register, RenderTree } from '@minimax/mcode-plugin-extension';
import { Box, Button, Input, Link, Spinner, Switch, Svg, Tag, Text } from '@minimax/mcode-plugin-extension/ui';
import { BASE_URL, analyze } from './usage';
import type { QuotaWindow } from './usage';
import { codexPlanLabel, codexSourceLabel, codexSummaryLine, parseCodexSnapshot } from './codex';
import { dualRingSvg } from './graphics';
import {
  OD_API_BASE,
  analyzeOpenDesign,
  odSummaryLine,
  openDesignWorkspaceId,
  parseOdDeviceStart,
  parseOdDeviceToken,
  parseOpenDesignSnapshot,
} from './opendesign';
import type { OpenDesignSnapshot } from './opendesign';
import {
  OC_USAGE_URL,
  OC_USER_AGENT,
  analyzeOpenCode,
  ocSummaryLine,
  parseOpenCodeSnapshot,
} from './opencode';
import type { OpenCodeSnapshot } from './opencode';
import {
  FIVE_HOUR_MS,
  TIME_BAR_COLOR,
  WEEK_MS,
  barColor,
  clockTime,
  credits,
  dateTime,
  errorText,
  grouped,
  isoDateTime,
  isoWindowMs,
  levelTone,
  parseSnapshot,
  percentText,
  remainingPercent,
  remainingText,
  summaryLine,
  timeElapsedPercent,
  usd,
} from './format';

export { state } from './state';

const PANE_ID = 'commandcode-usage';
const PANE_TITLE = '订阅额度';
const REFRESH_MS = 5 * 60 * 1000;
const CODEX_APP = 'commandcode-usage-codex';
const CODEX_PORTS = [17893, 17894, 17895, 17896, 17897, 17898, 17899, 17900];
const DIVIDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="2" viewBox="0 0 800 2"><line x1="0" y1="1" x2="800" y2="1" stroke="#8b93a1" stroke-opacity="0.4" stroke-width="1"/></svg>';
const SUCCESS_PLANS = ['plus', 'pro', 'business', 'enterprise'];
type Child = RenderTree | undefined;

interface QuotaBlockSpec {
  prefix: string;
  id: string;
  label: string;
  usedPercent: number;
  usedDetail: string;
  resetsAt: number | null;
  windowMs: number | null;
  now: number;
  tag: Child;
}

function windowBlock(spec: QuotaBlockSpec): RenderTree {
  const remaining = remainingPercent(spec.usedPercent);
  const color = barColor(spec.usedPercent);
  const elapsed = timeElapsedPercent(spec.resetsAt, spec.windowMs, spec.now);
  const labelRow: Child[] = [
    Text({ key: 'label', size: 'sm', weight: 'medium', children: spec.label }),
    spec.tag,
    Text({
      key: 'remaining',
      size: 'base',
      weight: 'medium',
      tabular: true,
      children: `剩余 ${percentText(remaining)}`,
    }),
  ];
  const infoChildren: Child[] = [
    Box({
      key: `${spec.prefix}-top-${spec.id}`,
      direction: 'row',
      wrap: true,
      align: 'center',
      justify: 'between',
      gap: '2',
      children: labelRow,
    }),
  ];
  if (elapsed !== null) {
    infoChildren.push(
      Box({
        key: `${spec.prefix}-legend-${spec.id}`,
        direction: 'row',
        wrap: true,
        gap: '2',
        align: 'center',
        children: [
          Box({
            key: 'legend-time',
            direction: 'row',
            gap: '1',
            align: 'center',
            children: [
              Text({ key: 'dot', size: 'xs', tone: TIME_BAR_COLOR, children: '●' }),
              Text({
                key: 'text',
                size: 'xs',
                tone: 'secondary',
                children: `重置已过 ${percentText(elapsed)}`,
              }),
            ],
          }),
        ],
      }),
    );
  }
  if (spec.usedDetail !== '') {
    infoChildren.push(
      Text({
        key: `${spec.prefix}-used-${spec.id}`,
        size: 'xs',
        tone: 'secondary',
        children: spec.usedDetail,
      }),
    );
  }
  const block: Child[] = [
    Box({
      key: `${spec.prefix}-head-${spec.id}`,
      direction: 'row',
      gap: '3',
      align: 'center',
      children: [
        Svg({
          key: `${spec.prefix}-ring-${spec.id}`,
          source: dualRingSvg(spec.usedPercent, elapsed, color, TIME_BAR_COLOR, 76),
          width: 76,
          height: 76,
          alt: `${spec.label} 内环已用额度 ${percentText(spec.usedPercent)}，外环重置已过 ${elapsed === null ? '未知' : percentText(elapsed)}`,
        }),
        Box({
          key: `${spec.prefix}-info-${spec.id}`,
          direction: 'column',
          gap: '1',
          grow: true,
          children: infoChildren,
        }),
      ],
    }),
  ];
  block.push(
    Box({
      key: `${spec.prefix}-meta-${spec.id}`,
      direction: 'row',
      wrap: true,
      gap: '2',
      align: 'center',
      justify: 'between',
      children: [
        Text({
          key: 'reset',
          size: 'xs',
          tone: 'secondary',
          children: spec.resetsAt === null ? '重置时间未知' : `重置于 ${dateTime(spec.resetsAt)}`,
        }),
        elapsed !== null
          ? Text({
              key: 'time-left',
              size: 'xs',
              tone: 'secondary',
              children: remainingText(spec.resetsAt, spec.now),
            })
          : undefined,
      ],
    }),
  );
  return Box({
    key: `${spec.prefix}-win-${spec.id}`,
    direction: 'column',
    gap: '2',
    children: block,
  });
}

export const register: Register = (on) => {
  on('session.start', async (ctx) => {
    const refreshOpenDesign = async (): Promise<void> => {
      if (ctx.state.get('odStatus') === 'loading') return;
      const stored = await ctx.store.get('opendesignControlKey');
      const key = typeof stored === 'string' ? stored.trim() : '';
      if (key === '') {
        await ctx.state.set('odHasAuth', false);
        if (ctx.state.get('odStatus') !== 'pending') {
          await ctx.state.set('odStatus', 'needs-auth');
          if (ctx.state.get('odData') !== '') {
            await ctx.state.set('odData', '');
            await ctx.state.set('odFetchedAt', 0);
          }
        }
        return;
      }
      await ctx.state.set('odHasAuth', true);
      await ctx.state.set('odStatus', 'loading');
      await ctx.state.set('odError', '');
      try {
        const headers = { authorization: 'Bearer ' + key, accept: 'application/json' };
        const account = ctx.state.get('odAccount') || '';
        const now = ctx.clock.now();
        const walletRes = await ctx.http.fetch(OD_API_BASE + '/v1/wallet/balance', { headers });
        let result = analyzeOpenDesign(
          { wallet: walletRes, plan: { status: 0, ok: false, text: '' } },
          now,
          account,
        );
        if (walletRes.ok) {
          const workspaceId = openDesignWorkspaceId(walletRes.text);
          if (workspaceId !== '') {
            const planBase = OD_API_BASE + '/v1/workspaces/' + encodeURIComponent(workspaceId) + '/billing';
            let planRes = await ctx.http.fetch(planBase + '/preflight', { headers });
            if (planRes.status === 404 || planRes.status === 405) {
              planRes = await ctx.http.fetch(planBase + '/coding-plan-usage', { headers });
            }
            result = analyzeOpenDesign({ wallet: walletRes, plan: planRes }, now, account);
          }
        }
        if (!result.ok) {
          const message = result.error;
          if (result.auth) {
            await ctx.store.delete('opendesignControlKey');
            await ctx.store.delete('opendesignSnapshot');
            await ctx.store.delete('opendesignFetchedAt');
            await ctx.state.set('odHasAuth', false);
            await ctx.state.set('odData', '');
            await ctx.state.set('odFetchedAt', 0);
            await ctx.state.set('odError', message);
            await ctx.state.set('odStatus', 'needs-auth');
          } else {
            await ctx.state.set('odError', message);
            await ctx.state.set('odStatus', 'error');
          }
          return;
        }
        const json = JSON.stringify(result.snapshot);
        await ctx.state.set('odData', json);
        await ctx.state.set('odFetchedAt', result.snapshot.fetchedAt);
        await ctx.state.set('odError', '');
        await ctx.state.set('odStatus', 'ready');
        await ctx.store.set('opendesignSnapshot', json);
        await ctx.store.set('opendesignFetchedAt', result.snapshot.fetchedAt);
      } catch (error) {
        await ctx.state.set('odError', '请求失败：' + errorText(error));
        await ctx.state.set('odStatus', 'error');
      }
    };
    const pollOpenDesignAuth = async (): Promise<void> => {
      if (ctx.state.get('odStatus') !== 'pending') return;
      const deviceId = ctx.state.get('odAuthDeviceId');
      const storedSecret = await ctx.store.get('opendesignDeviceSecret');
      const secret = typeof storedSecret === 'string' ? storedSecret : '';
      if (deviceId === '' || secret === '') return;
      const expiresAt = ctx.state.get('odAuthExpiresAt');
      if (expiresAt > 0 && expiresAt <= ctx.clock.now()) {
        await ctx.store.delete('opendesignDeviceId');
        await ctx.store.delete('opendesignDeviceSecret');
        await ctx.store.delete('opendesignUserCode');
        await ctx.store.delete('opendesignAuthUrl');
        await ctx.store.delete('opendesignAuthExpiresAt');
        await ctx.state.set('odAuthDeviceId', '');
        await ctx.state.set('odUserCode', '');
        await ctx.state.set('odAuthUrl', '');
        await ctx.state.set('odAuthExpiresAt', 0);
        await ctx.state.set('odStatus', 'needs-auth');
        await ctx.state.set('odError', 'OpenDesign 授权码已过期，请重新连接。');
        await ctx.ui.toast('OpenDesign 授权码已过期，请重新生成。', { tone: 'warning' });
        return;
      }
      try {
        const res = await ctx.http.fetch(
          OD_API_BASE + '/v1/cli/device-authorizations/' + encodeURIComponent(deviceId) + '/token',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ deviceSecret: secret }),
          },
        );
        if (!res.ok) {
          if (res.status === 400 || res.status === 404 || res.status === 409 || res.status === 410) {
            await ctx.store.delete('opendesignDeviceId');
            await ctx.store.delete('opendesignDeviceSecret');
            await ctx.store.delete('opendesignUserCode');
            await ctx.store.delete('opendesignAuthUrl');
            await ctx.store.delete('opendesignAuthExpiresAt');
            await ctx.state.set('odAuthDeviceId', '');
            await ctx.state.set('odUserCode', '');
            await ctx.state.set('odAuthUrl', '');
            await ctx.state.set('odAuthExpiresAt', 0);
            await ctx.state.set('odStatus', 'needs-auth');
            await ctx.state.set('odError', 'OpenDesign 授权失败（HTTP ' + res.status + '），请重新连接。');
          }
          return;
        }
        const token = parseOdDeviceToken(res.text);
        if (token === null) return;
        if (token.status === 'approved') {
          if (token.controlKey === '') {
            await ctx.state.set('odError', 'OpenDesign 授权响应缺少 controlKey，请重新连接。');
            return;
          }
          await ctx.store.set('opendesignControlKey', token.controlKey);
          await ctx.store.set('opendesignAccount', token.account);
          await ctx.store.delete('opendesignDeviceId');
          await ctx.store.delete('opendesignDeviceSecret');
          await ctx.store.delete('opendesignUserCode');
          await ctx.store.delete('opendesignAuthUrl');
          await ctx.store.delete('opendesignAuthExpiresAt');
          await ctx.state.set('odAuthDeviceId', '');
          await ctx.state.set('odUserCode', '');
          await ctx.state.set('odAuthUrl', '');
          await ctx.state.set('odAuthExpiresAt', 0);
          await ctx.state.set('odAccount', token.account);
          await ctx.state.set('odHasAuth', true);
          await ctx.state.set('odError', '');
          await ctx.ui.toast('OpenDesign 已连接，正在读取额度…');
          await refreshOpenDesign();
        } else if (token.status === 'expired' || token.status === 'rejected') {
          await ctx.store.delete('opendesignDeviceId');
          await ctx.store.delete('opendesignDeviceSecret');
          await ctx.store.delete('opendesignUserCode');
          await ctx.store.delete('opendesignAuthUrl');
          await ctx.store.delete('opendesignAuthExpiresAt');
          await ctx.state.set('odAuthDeviceId', '');
          await ctx.state.set('odUserCode', '');
          await ctx.state.set('odAuthUrl', '');
          await ctx.state.set('odAuthExpiresAt', 0);
          await ctx.state.set('odStatus', 'needs-auth');
          await ctx.state.set(
            'odError',
            token.status === 'expired' ? 'OpenDesign 授权码已过期，请重新连接。' : 'OpenDesign 授权被拒绝，请重新连接。',
          );
          await ctx.ui.toast('OpenDesign 授权未完成，请重新连接。', { tone: 'warning' });
        }
      } catch (error) {
        await ctx.state.set('odError', '轮询授权状态失败：' + errorText(error));
      }
    };
    const refreshCommandCode = async (): Promise<void> => {
      if (ctx.state.get('status') !== 'loading') {
        const stored = await ctx.store.get('apiKey');
        const key = typeof stored === 'string' ? stored.trim() : '';
        if (key === '') {
          await ctx.state.set('hasKey', false);
          await ctx.state.set('status', 'needs-key');
        } else {
          await ctx.state.set('hasKey', true);
          await ctx.state.set('status', 'loading');
          await ctx.state.set('error', '');
          try {
            const headers = { authorization: `Bearer ${key}`, accept: 'application/json' };
            const [creditsRes, subsRes, whoamiRes] = await Promise.all([
              ctx.http.fetch(`${BASE_URL}/alpha/billing/credits`, { headers }),
              ctx.http.fetch(`${BASE_URL}/alpha/billing/subscriptions`, { headers }),
              ctx.http.fetch(`${BASE_URL}/alpha/whoami`, { headers }),
            ]);
            let since = '';
            try {
              const parsed = JSON.parse(subsRes.text) as {
                data?: { currentPeriodStart?: unknown };
                currentPeriodStart?: unknown;
              };
              const nested = parsed?.data?.currentPeriodStart;
              const direct = parsed?.currentPeriodStart;
              if (typeof nested === 'string' && nested !== '') since = nested;
              else if (typeof direct === 'string') since = direct;
            } catch {
              since = '';
            }
            const query = since === '' ? '' : `?since=${encodeURIComponent(since)}`;
            const summaryRes = await ctx.http.fetch(`${BASE_URL}/alpha/usage/summary${query}`, { headers });
            const result = analyze(
              { credits: creditsRes, subscriptions: subsRes, whoami: whoamiRes, summary: summaryRes },
              ctx.clock.now(),
            );
            if (!result.ok) {
              await ctx.state.set('error', result.error);
              await ctx.state.set('status', 'error');
            } else {
              const json = JSON.stringify(result.snapshot);
              await ctx.state.set('data', json);
              await ctx.state.set('fetchedAt', result.snapshot.fetchedAt);
              await ctx.state.set('error', '');
              await ctx.state.set('status', 'ready');
              await ctx.store.set('snapshot', json);
              await ctx.store.set('fetchedAt', result.snapshot.fetchedAt);
            }
          } catch (error) {
            await ctx.state.set('error', `请求失败：${errorText(error)}`);
            await ctx.state.set('status', 'error');
          }
        }
      }
    };
    const refreshCodex = async (): Promise<void> => {
      if (ctx.state.get('codexStatus') !== 'loading') {
        await ctx.state.set('codexStatus', 'loading');
        await ctx.state.set('codexError', '');
        try {
          const cachedPort = ctx.state.get('codexPort');
          const ports =
            cachedPort > 0 ? [cachedPort, ...CODEX_PORTS.filter((port) => port !== cachedPort)] : CODEX_PORTS;
          let envelope: { ok: boolean; error: string; snapshot: unknown } | null = null;
          for (const port of ports) {
            try {
              const res = await ctx.http.fetch(`http://127.0.0.1:${port}/codex-usage`, {
                headers: { accept: 'application/json' },
              });
              if (!res.ok) continue;
              let parsed: unknown = null;
              try {
                parsed = JSON.parse(res.text);
              } catch {
                parsed = null;
              }
              if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
              const root = parsed as Record<string, unknown>;
              if (root.app !== CODEX_APP) continue;
              await ctx.state.set('codexPort', port);
              envelope = {
                ok: root.ok === true,
                error: typeof root.error === 'string' ? root.error : '',
                snapshot: root.snapshot,
              };
              break;
            } catch {
              // The helper is not listening on this port yet; try the next one.
            }
          }
          if (envelope === null) {
            throw new Error('Codex 额度助手尚未启动：在 MCode 里发送任意一条消息或重启 MCode 后会自动拉起，随后点「重试 Codex」。');
          }
          if (!envelope.ok || envelope.snapshot === undefined) {
            throw new Error(envelope.error || 'Codex 读取失败');
          }
          const snapshot = parseCodexSnapshot(JSON.stringify(envelope.snapshot));
          if (snapshot === null) throw new Error('Codex 返回的数据格式无效');
          const json = JSON.stringify(snapshot);
          await ctx.state.set('codexData', json);
          await ctx.state.set('codexFetchedAt', snapshot.fetchedAt);
          await ctx.state.set('codexError', '');
          await ctx.state.set('codexStatus', 'ready');
          await ctx.store.set('codexSnapshot', json);
          await ctx.store.set('codexFetchedAt', snapshot.fetchedAt);
        } catch (error) {
          await ctx.state.set('codexError', errorText(error));
          await ctx.state.set('codexStatus', 'error');
        }
      }
    };
    const refreshOpenCode = async (): Promise<void> => {
      if (ctx.state.get('ocStatus') !== 'loading') {
        const stored = await ctx.store.get('opencodeApiKey');
        const key = typeof stored === 'string' ? stored.trim() : '';
        if (key === '') {
          await ctx.state.set('ocHasKey', false);
          await ctx.state.set('ocStatus', 'needs-key');
          if (ctx.state.get('ocData') !== '') {
            await ctx.state.set('ocData', '');
            await ctx.state.set('ocFetchedAt', 0);
          }
        } else {
          await ctx.state.set('ocHasKey', true);
          await ctx.state.set('ocStatus', 'loading');
          await ctx.state.set('ocError', '');
          try {
            const res = await ctx.http.fetch(OC_USAGE_URL, {
              headers: { authorization: 'Bearer ' + key, accept: 'application/json', 'user-agent': OC_USER_AGENT },
            });
            const result = analyzeOpenCode(res, ctx.clock.now());
            if (!result.ok) {
              await ctx.state.set('ocError', result.error);
              await ctx.state.set('ocStatus', 'error');
              if (result.auth) await ctx.state.set('ocShowKey', true);
            } else {
              const json = JSON.stringify(result.snapshot);
              await ctx.state.set('ocData', json);
              await ctx.state.set('ocFetchedAt', result.snapshot.fetchedAt);
              await ctx.state.set('ocError', '');
              await ctx.state.set('ocStatus', 'ready');
              await ctx.state.set('ocShowKey', false);
              await ctx.store.set('opencodeSnapshot', json);
              await ctx.store.set('opencodeFetchedAt', result.snapshot.fetchedAt);
            }
          } catch (error) {
            await ctx.state.set('ocError', '请求失败：' + errorText(error));
            await ctx.state.set('ocStatus', 'error');
          }
        }
      }
    };
    const refresh = async (): Promise<void> => {
      await refreshCommandCode();
      await refreshCodex();
      await refreshOpenDesign();
      await refreshOpenCode();
    };
    if (ctx.state.get('status') === 'loading') await ctx.state.set('status', 'idle');
    if (ctx.state.get('codexStatus') === 'loading') await ctx.state.set('codexStatus', 'idle');
    if (ctx.state.get('odStatus') === 'loading') await ctx.state.set('odStatus', 'idle');
    if (ctx.state.get('ocStatus') === 'loading') await ctx.state.set('ocStatus', 'idle');

    const storedKey = await ctx.store.get('apiKey');
    const key = typeof storedKey === 'string' ? storedKey.trim() : '';
    await ctx.state.set('hasKey', key !== '');
    if (ctx.state.get('data') === '') {
      const cached = await ctx.store.get('snapshot');
      if (typeof cached === 'string') {
        const snapshot = parseSnapshot(cached);
        if (snapshot !== null) {
          await ctx.state.set('data', cached);
          await ctx.state.set('fetchedAt', snapshot.fetchedAt);
          await ctx.state.set('status', 'ready');
        }
      }
    }
    if (ctx.state.get('codexData') === '') {
      const cachedCodex = await ctx.store.get('codexSnapshot');
      if (typeof cachedCodex === 'string') {
        const snapshot = parseCodexSnapshot(cachedCodex);
        if (snapshot !== null) {
          await ctx.state.set('codexData', cachedCodex);
          await ctx.state.set('codexFetchedAt', snapshot.fetchedAt);
          await ctx.state.set('codexStatus', 'ready');
        }
      }
    }
    const storedOdKey = await ctx.store.get('opendesignControlKey');
    const hasOdKey = typeof storedOdKey === 'string' && storedOdKey.trim() !== '';
    await ctx.state.set('odHasAuth', hasOdKey);
    const storedOdAccount = await ctx.store.get('opendesignAccount');
    if (typeof storedOdAccount === 'string') await ctx.state.set('odAccount', storedOdAccount);
    if (ctx.state.get('odData') === '') {
      const cachedOd = await ctx.store.get('opendesignSnapshot');
      if (typeof cachedOd === 'string') {
        const snapshot = parseOpenDesignSnapshot(cachedOd);
        if (snapshot !== null) {
          await ctx.state.set('odData', cachedOd);
          await ctx.state.set('odFetchedAt', snapshot.fetchedAt);
          await ctx.state.set('odStatus', 'ready');
        }
      }
    }
    const storedOdDeviceId = await ctx.store.get('opendesignDeviceId');
    const storedOdSecret = await ctx.store.get('opendesignDeviceSecret');
    if (
      typeof storedOdDeviceId === 'string' &&
      storedOdDeviceId !== '' &&
      typeof storedOdSecret === 'string' &&
      storedOdSecret !== ''
    ) {
      const storedOdExpires = await ctx.store.get('opendesignAuthExpiresAt');
      const expiresAt = typeof storedOdExpires === 'number' ? storedOdExpires : 0;
      if (expiresAt <= 0 || expiresAt > ctx.clock.now()) {
        await ctx.state.set('odAuthDeviceId', storedOdDeviceId);
        await ctx.state.set('odAuthExpiresAt', expiresAt);
        const storedOdCode = await ctx.store.get('opendesignUserCode');
        if (typeof storedOdCode === 'string') await ctx.state.set('odUserCode', storedOdCode);
        const storedOdUrl = await ctx.store.get('opendesignAuthUrl');
        if (typeof storedOdUrl === 'string') await ctx.state.set('odAuthUrl', storedOdUrl);
        if (!hasOdKey) await ctx.state.set('odStatus', 'pending');
      } else {
        await ctx.store.delete('opendesignDeviceId');
        await ctx.store.delete('opendesignDeviceSecret');
        await ctx.store.delete('opendesignUserCode');
        await ctx.store.delete('opendesignAuthUrl');
        await ctx.store.delete('opendesignAuthExpiresAt');
      }
    }
    const storedOcKey = await ctx.store.get('opencodeApiKey');
    const hasOcKey = typeof storedOcKey === 'string' && storedOcKey.trim() !== '';
    await ctx.state.set('ocHasKey', hasOcKey);
    if (ctx.state.get('ocData') === '') {
      const cachedOc = await ctx.store.get('opencodeSnapshot');
      if (typeof cachedOc === 'string') {
        const snapshot = parseOpenCodeSnapshot(cachedOc);
        if (snapshot !== null) {
          await ctx.state.set('ocData', cachedOc);
          await ctx.state.set('ocFetchedAt', snapshot.fetchedAt);
          await ctx.state.set('ocStatus', 'ready');
        }
      }
    }
    const storedFoldCodex = await ctx.store.get('foldCodex');
    if (typeof storedFoldCodex === 'string') await ctx.state.set('foldCodex', storedFoldCodex === '1');
    const storedFoldOd = await ctx.store.get('foldOd');
    if (typeof storedFoldOd === 'string') await ctx.state.set('foldOd', storedFoldOd === '1');
    const storedFoldOc = await ctx.store.get('foldOc');
    if (typeof storedFoldOc === 'string') await ctx.state.set('foldOc', storedFoldOc === '1');
    const storedFoldCc = await ctx.store.get('foldCc');
    if (typeof storedFoldCc === 'string') await ctx.state.set('foldCc', storedFoldCc === '1');
    const storedBand = await ctx.store.get('showBand');
    if (typeof storedBand === 'string') {
      await ctx.state.set('showBand', storedBand === '1');
    }
    const storedKeepOpen = await ctx.store.get('keepOpen');
    if (typeof storedKeepOpen === 'string') {
      await ctx.state.set('keepOpen', storedKeepOpen !== '0');
    }
    await refresh();
    if (ctx.state.get('codexStatus') === 'error') {
      ctx.clock.after(4000, async () => {
        if (ctx.state.get('codexStatus') !== 'error') return;
        await refreshCodex();
        ctx.ui.invalidate();
      });
    }
    await ctx.ui.open({ id: PANE_ID, title: PANE_TITLE });
    try {
      await ctx.command.register({
        name: 'ccusage',
        description: '查看 Codex（ChatGPT）、OpenDesign、OpenCode Go 与 Command Code 套餐额度',
      });
    } catch {
      // The name is taken by a built-in, a skill or another plugin; the pane still works.
    }
    ctx.clock.every(60_000, () => ctx.ui.invalidate());
    ctx.clock.every(REFRESH_MS, async () => {
      await refresh();
      ctx.ui.invalidate();
    });
    ctx.clock.every(30_000, async () => {
      if (ctx.state.get('codexStatus') !== 'error') return;
      await refreshCodex();
      ctx.ui.invalidate();
    });
    ctx.clock.every(3000, async () => {
      if (ctx.state.get('odStatus') !== 'pending') return;
      await pollOpenDesignAuth();
      ctx.ui.invalidate();
    });
  });

  on('ui.close', { id: 'commandcode-usage' }, async (ctx) => {
    // The user closed the quota tab. Reopen it unless they turned the keep-open switch off.
    if (!ctx.state.get('keepOpen')) return;
    await ctx.ui.open({ id: PANE_ID, title: PANE_TITLE });
    if (!ctx.state.get('keepHintShown')) {
      await ctx.state.set('keepHintShown', true);
      await ctx.ui.toast('已自动重新打开「订阅额度」。想真正关闭：先在面板底部关掉「关闭后自动重开」开关；关闭后可输入 /ccusage 重新打开。', {
        tone: 'secondary',
      });
    }
  });

  on('ui.render', { site: 'above-prompt' }, (ctx) => {
    // Off by default: the wide quota row used to crowd the band above the message box.
    // The pane tab is the primary surface; this compact badge is opt-in from the pane.
    if (!ctx.state.get('showBand')) return undefined;
    const snapshot = parseSnapshot(ctx.state.get('data'));
    const codexSnapshot = parseCodexSnapshot(ctx.state.get('codexData'));
    const odSnapshot = parseOpenDesignSnapshot(ctx.state.get('odData'));
    const status = ctx.state.get('status');
    const codexStatus = ctx.state.get('codexStatus');
    const ocSnapshot = parseOpenCodeSnapshot(ctx.state.get('ocData'));
    const odStatus = ctx.state.get('odStatus');
    const ocStatus = ctx.state.get('ocStatus');
    const hasKey = ctx.state.get('hasKey');
    const odHasAuth = ctx.state.get('odHasAuth');
    const ocHasKey = ctx.state.get('ocHasKey');
    const percents: number[] = [];
    if (snapshot !== null) {
      for (const win of [snapshot.fiveHour, snapshot.weekly, snapshot.monthly]) {
        if (win !== null) percents.push(win.percent);
      }
    }
    if (codexSnapshot !== null) {
      for (const win of codexSnapshot.windows) percents.push(win.usedPercent);
    }
    if (odSnapshot !== null) {
      for (const win of odSnapshot.windows) percents.push(win.percent);
    }
    if (ocSnapshot !== null) {
      for (const win of ocSnapshot.windows) percents.push(win.percent);
    }
    const loading = status === 'loading' || codexStatus === 'loading' || odStatus === 'loading' || ocStatus === 'loading';
    let label = '额度 未配置';
    let icon: 'list' | 'settings' | 'warning' = 'settings';
    if (percents.length > 0) {
      const peak = Math.max(...percents);
      label = `额度 剩余 ${percentText(remainingPercent(peak))}`;
      if (loading) label = `${label} · 刷新中`;
      icon = 'list';
    } else if (loading) {
      label = '额度 读取中…';
      icon = 'list';
    } else if (status === 'error' || codexStatus === 'error' || odStatus === 'error' || ocStatus === 'error') {
      label = '额度 读取失败';
      icon = 'warning';
    } else if (hasKey || odHasAuth || ocHasKey) {
      label = '额度';
      icon = 'list';
    }
    return Box({
      direction: 'row',
      wrap: true,
      gap: '2',
      align: 'center',
      children: [
        Button({
          key: 'cc-badge',
          label,
          icon,
          onPress: () => ctx.ui.open({ id: PANE_ID, title: PANE_TITLE, focus: true }),
        }),
      ],
    });
  });

  on('ui.render', { site: 'pane', id: 'commandcode-usage' }, async (ctx, e, next) => {
    const refreshOpenDesign = async (): Promise<void> => {
      if (ctx.state.get('odStatus') === 'loading') return;
      const stored = await ctx.store.get('opendesignControlKey');
      const key = typeof stored === 'string' ? stored.trim() : '';
      if (key === '') {
        await ctx.state.set('odHasAuth', false);
        if (ctx.state.get('odStatus') !== 'pending') {
          await ctx.state.set('odStatus', 'needs-auth');
          if (ctx.state.get('odData') !== '') {
            await ctx.state.set('odData', '');
            await ctx.state.set('odFetchedAt', 0);
          }
        }
        return;
      }
      await ctx.state.set('odHasAuth', true);
      await ctx.state.set('odStatus', 'loading');
      await ctx.state.set('odError', '');
      try {
        const headers = { authorization: 'Bearer ' + key, accept: 'application/json' };
        const account = ctx.state.get('odAccount') || '';
        const now = ctx.clock.now();
        const walletRes = await ctx.http.fetch(OD_API_BASE + '/v1/wallet/balance', { headers });
        let result = analyzeOpenDesign(
          { wallet: walletRes, plan: { status: 0, ok: false, text: '' } },
          now,
          account,
        );
        if (walletRes.ok) {
          const workspaceId = openDesignWorkspaceId(walletRes.text);
          if (workspaceId !== '') {
            const planBase = OD_API_BASE + '/v1/workspaces/' + encodeURIComponent(workspaceId) + '/billing';
            let planRes = await ctx.http.fetch(planBase + '/preflight', { headers });
            if (planRes.status === 404 || planRes.status === 405) {
              planRes = await ctx.http.fetch(planBase + '/coding-plan-usage', { headers });
            }
            result = analyzeOpenDesign({ wallet: walletRes, plan: planRes }, now, account);
          }
        }
        if (!result.ok) {
          const message = result.error;
          if (result.auth) {
            await ctx.store.delete('opendesignControlKey');
            await ctx.store.delete('opendesignSnapshot');
            await ctx.store.delete('opendesignFetchedAt');
            await ctx.state.set('odHasAuth', false);
            await ctx.state.set('odData', '');
            await ctx.state.set('odFetchedAt', 0);
            await ctx.state.set('odError', message);
            await ctx.state.set('odStatus', 'needs-auth');
          } else {
            await ctx.state.set('odError', message);
            await ctx.state.set('odStatus', 'error');
          }
          return;
        }
        const json = JSON.stringify(result.snapshot);
        await ctx.state.set('odData', json);
        await ctx.state.set('odFetchedAt', result.snapshot.fetchedAt);
        await ctx.state.set('odError', '');
        await ctx.state.set('odStatus', 'ready');
        await ctx.store.set('opendesignSnapshot', json);
        await ctx.store.set('opendesignFetchedAt', result.snapshot.fetchedAt);
      } catch (error) {
        await ctx.state.set('odError', '请求失败：' + errorText(error));
        await ctx.state.set('odStatus', 'error');
      }
    };
    const pollOpenDesignAuth = async (): Promise<void> => {
      if (ctx.state.get('odStatus') !== 'pending') return;
      const deviceId = ctx.state.get('odAuthDeviceId');
      const storedSecret = await ctx.store.get('opendesignDeviceSecret');
      const secret = typeof storedSecret === 'string' ? storedSecret : '';
      if (deviceId === '' || secret === '') return;
      const expiresAt = ctx.state.get('odAuthExpiresAt');
      if (expiresAt > 0 && expiresAt <= ctx.clock.now()) {
        await ctx.store.delete('opendesignDeviceId');
        await ctx.store.delete('opendesignDeviceSecret');
        await ctx.store.delete('opendesignUserCode');
        await ctx.store.delete('opendesignAuthUrl');
        await ctx.store.delete('opendesignAuthExpiresAt');
        await ctx.state.set('odAuthDeviceId', '');
        await ctx.state.set('odUserCode', '');
        await ctx.state.set('odAuthUrl', '');
        await ctx.state.set('odAuthExpiresAt', 0);
        await ctx.state.set('odStatus', 'needs-auth');
        await ctx.state.set('odError', 'OpenDesign 授权码已过期，请重新连接。');
        await ctx.ui.toast('OpenDesign 授权码已过期，请重新生成。', { tone: 'warning' });
        return;
      }
      try {
        const res = await ctx.http.fetch(
          OD_API_BASE + '/v1/cli/device-authorizations/' + encodeURIComponent(deviceId) + '/token',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ deviceSecret: secret }),
          },
        );
        if (!res.ok) {
          if (res.status === 400 || res.status === 404 || res.status === 409 || res.status === 410) {
            await ctx.store.delete('opendesignDeviceId');
            await ctx.store.delete('opendesignDeviceSecret');
            await ctx.store.delete('opendesignUserCode');
            await ctx.store.delete('opendesignAuthUrl');
            await ctx.store.delete('opendesignAuthExpiresAt');
            await ctx.state.set('odAuthDeviceId', '');
            await ctx.state.set('odUserCode', '');
            await ctx.state.set('odAuthUrl', '');
            await ctx.state.set('odAuthExpiresAt', 0);
            await ctx.state.set('odStatus', 'needs-auth');
            await ctx.state.set('odError', 'OpenDesign 授权失败（HTTP ' + res.status + '），请重新连接。');
          }
          return;
        }
        const token = parseOdDeviceToken(res.text);
        if (token === null) return;
        if (token.status === 'approved') {
          if (token.controlKey === '') {
            await ctx.state.set('odError', 'OpenDesign 授权响应缺少 controlKey，请重新连接。');
            return;
          }
          await ctx.store.set('opendesignControlKey', token.controlKey);
          await ctx.store.set('opendesignAccount', token.account);
          await ctx.store.delete('opendesignDeviceId');
          await ctx.store.delete('opendesignDeviceSecret');
          await ctx.store.delete('opendesignUserCode');
          await ctx.store.delete('opendesignAuthUrl');
          await ctx.store.delete('opendesignAuthExpiresAt');
          await ctx.state.set('odAuthDeviceId', '');
          await ctx.state.set('odUserCode', '');
          await ctx.state.set('odAuthUrl', '');
          await ctx.state.set('odAuthExpiresAt', 0);
          await ctx.state.set('odAccount', token.account);
          await ctx.state.set('odHasAuth', true);
          await ctx.state.set('odError', '');
          await ctx.ui.toast('OpenDesign 已连接，正在读取额度…');
          await refreshOpenDesign();
        } else if (token.status === 'expired' || token.status === 'rejected') {
          await ctx.store.delete('opendesignDeviceId');
          await ctx.store.delete('opendesignDeviceSecret');
          await ctx.store.delete('opendesignUserCode');
          await ctx.store.delete('opendesignAuthUrl');
          await ctx.store.delete('opendesignAuthExpiresAt');
          await ctx.state.set('odAuthDeviceId', '');
          await ctx.state.set('odUserCode', '');
          await ctx.state.set('odAuthUrl', '');
          await ctx.state.set('odAuthExpiresAt', 0);
          await ctx.state.set('odStatus', 'needs-auth');
          await ctx.state.set(
            'odError',
            token.status === 'expired' ? 'OpenDesign 授权码已过期，请重新连接。' : 'OpenDesign 授权被拒绝，请重新连接。',
          );
          await ctx.ui.toast('OpenDesign 授权未完成，请重新连接。', { tone: 'warning' });
        }
      } catch (error) {
        await ctx.state.set('odError', '轮询授权状态失败：' + errorText(error));
      }
    };
    const startOpenDesignAuth = async (): Promise<void> => {
      await ctx.store.delete('opendesignDeviceId');
      await ctx.store.delete('opendesignDeviceSecret');
      await ctx.store.delete('opendesignUserCode');
      await ctx.store.delete('opendesignAuthUrl');
      await ctx.store.delete('opendesignAuthExpiresAt');
      await ctx.state.set('odAuthDeviceId', '');
      await ctx.state.set('odUserCode', '');
      await ctx.state.set('odAuthUrl', '');
      await ctx.state.set('odAuthExpiresAt', 0);
      await ctx.state.set('odStatus', 'pending');
      await ctx.state.set('odError', '');
      try {
        const res = await ctx.http.fetch(OD_API_BASE + '/v1/cli/device-authorizations', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ cliVersion: '0.4.0', host: 'MCode', profile: 'prod' }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const parsed = parseOdDeviceStart(res.text);
        if (parsed === null) throw new Error('授权接口返回的数据格式无效');
        await ctx.state.set('odAuthDeviceId', parsed.deviceId);
        await ctx.state.set('odUserCode', parsed.userCode);
        await ctx.state.set('odAuthUrl', parsed.activationUrl);
        await ctx.state.set('odAuthExpiresAt', parsed.expiresAt ?? 0);
        await ctx.store.set('opendesignDeviceId', parsed.deviceId);
        await ctx.store.set('opendesignDeviceSecret', parsed.deviceSecret);
        await ctx.store.set('opendesignUserCode', parsed.userCode);
        await ctx.store.set('opendesignAuthUrl', parsed.activationUrl);
        await ctx.store.set('opendesignAuthExpiresAt', parsed.expiresAt ?? 0);
        await ctx.ui.toast('OpenDesign 授权码：' + parsed.userCode + '，请在浏览器打开授权页确认。');
      } catch (error) {
        await ctx.store.delete('opendesignDeviceId');
        await ctx.store.delete('opendesignDeviceSecret');
        await ctx.store.delete('opendesignUserCode');
        await ctx.store.delete('opendesignAuthUrl');
        await ctx.store.delete('opendesignAuthExpiresAt');
        await ctx.state.set('odAuthDeviceId', '');
        await ctx.state.set('odUserCode', '');
        await ctx.state.set('odAuthUrl', '');
        await ctx.state.set('odAuthExpiresAt', 0);
        await ctx.state.set('odStatus', 'needs-auth');
        await ctx.state.set('odError', '生成授权码失败：' + errorText(error));
        await ctx.ui.toast('生成 OpenDesign 授权码失败，请稍后重试。', { tone: 'warning' });
      }
    };
    const cancelOpenDesignAuth = async (): Promise<void> => {
      await ctx.store.delete('opendesignDeviceId');
      await ctx.store.delete('opendesignDeviceSecret');
      await ctx.store.delete('opendesignUserCode');
      await ctx.store.delete('opendesignAuthUrl');
      await ctx.store.delete('opendesignAuthExpiresAt');
      await ctx.state.set('odAuthDeviceId', '');
      await ctx.state.set('odUserCode', '');
      await ctx.state.set('odAuthUrl', '');
      await ctx.state.set('odAuthExpiresAt', 0);
      await ctx.state.set('odStatus', ctx.state.get('odHasAuth') ? 'ready' : 'needs-auth');
      await ctx.state.set('odError', '');
    };
    const disconnectOpenDesign = async (): Promise<void> => {
      await ctx.store.delete('opendesignDeviceId');
      await ctx.store.delete('opendesignDeviceSecret');
      await ctx.store.delete('opendesignUserCode');
      await ctx.store.delete('opendesignAuthUrl');
      await ctx.store.delete('opendesignAuthExpiresAt');
      await ctx.state.set('odAuthDeviceId', '');
      await ctx.state.set('odUserCode', '');
      await ctx.state.set('odAuthUrl', '');
      await ctx.state.set('odAuthExpiresAt', 0);
      await ctx.store.delete('opendesignControlKey');
      await ctx.store.delete('opendesignSnapshot');
      await ctx.store.delete('opendesignFetchedAt');
      await ctx.store.delete('opendesignAccount');
      await ctx.state.set('odHasAuth', false);
      await ctx.state.set('odStatus', 'needs-auth');
      await ctx.state.set('odData', '');
      await ctx.state.set('odFetchedAt', 0);
      await ctx.state.set('odError', '');
      await ctx.state.set('odAccount', '');
      await ctx.ui.toast('已断开 OpenDesign 账号');
    };
    const refreshCommandCode = async (): Promise<void> => {
      if (ctx.state.get('status') !== 'loading') {
        const stored = await ctx.store.get('apiKey');
        const key = typeof stored === 'string' ? stored.trim() : '';
        if (key === '') {
          await ctx.state.set('hasKey', false);
          await ctx.state.set('status', 'needs-key');
        } else {
          await ctx.state.set('hasKey', true);
          await ctx.state.set('status', 'loading');
          await ctx.state.set('error', '');
          try {
            const headers = { authorization: `Bearer ${key}`, accept: 'application/json' };
            const [creditsRes, subsRes, whoamiRes] = await Promise.all([
              ctx.http.fetch(`${BASE_URL}/alpha/billing/credits`, { headers }),
              ctx.http.fetch(`${BASE_URL}/alpha/billing/subscriptions`, { headers }),
              ctx.http.fetch(`${BASE_URL}/alpha/whoami`, { headers }),
            ]);
            let since = '';
            try {
              const parsed = JSON.parse(subsRes.text) as {
                data?: { currentPeriodStart?: unknown };
                currentPeriodStart?: unknown;
              };
              const nested = parsed?.data?.currentPeriodStart;
              const direct = parsed?.currentPeriodStart;
              if (typeof nested === 'string' && nested !== '') since = nested;
              else if (typeof direct === 'string') since = direct;
            } catch {
              since = '';
            }
            const query = since === '' ? '' : `?since=${encodeURIComponent(since)}`;
            const summaryRes = await ctx.http.fetch(`${BASE_URL}/alpha/usage/summary${query}`, { headers });
            const result = analyze(
              { credits: creditsRes, subscriptions: subsRes, whoami: whoamiRes, summary: summaryRes },
              ctx.clock.now(),
            );
            if (!result.ok) {
              await ctx.state.set('error', result.error);
              await ctx.state.set('status', 'error');
            } else {
              const json = JSON.stringify(result.snapshot);
              await ctx.state.set('data', json);
              await ctx.state.set('fetchedAt', result.snapshot.fetchedAt);
              await ctx.state.set('error', '');
              await ctx.state.set('status', 'ready');
              await ctx.store.set('snapshot', json);
              await ctx.store.set('fetchedAt', result.snapshot.fetchedAt);
            }
          } catch (error) {
            await ctx.state.set('error', `请求失败：${errorText(error)}`);
            await ctx.state.set('status', 'error');
          }
        }
      }
    };
    const refreshCodex = async (): Promise<void> => {
      if (ctx.state.get('codexStatus') !== 'loading') {
        await ctx.state.set('codexStatus', 'loading');
        await ctx.state.set('codexError', '');
        try {
          const cachedPort = ctx.state.get('codexPort');
          const ports =
            cachedPort > 0 ? [cachedPort, ...CODEX_PORTS.filter((port) => port !== cachedPort)] : CODEX_PORTS;
          let envelope: { ok: boolean; error: string; snapshot: unknown } | null = null;
          for (const port of ports) {
            try {
              const res = await ctx.http.fetch(`http://127.0.0.1:${port}/codex-usage`, {
                headers: { accept: 'application/json' },
              });
              if (!res.ok) continue;
              let parsed: unknown = null;
              try {
                parsed = JSON.parse(res.text);
              } catch {
                parsed = null;
              }
              if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
              const root = parsed as Record<string, unknown>;
              if (root.app !== CODEX_APP) continue;
              await ctx.state.set('codexPort', port);
              envelope = {
                ok: root.ok === true,
                error: typeof root.error === 'string' ? root.error : '',
                snapshot: root.snapshot,
              };
              break;
            } catch {
              // The helper is not listening on this port yet; try the next one.
            }
          }
          if (envelope === null) {
            throw new Error('Codex 额度助手尚未启动：在 MCode 里发送任意一条消息或重启 MCode 后会自动拉起，随后点「重试 Codex」。');
          }
          if (!envelope.ok || envelope.snapshot === undefined) {
            throw new Error(envelope.error || 'Codex 读取失败');
          }
          const snapshot = parseCodexSnapshot(JSON.stringify(envelope.snapshot));
          if (snapshot === null) throw new Error('Codex 返回的数据格式无效');
          const json = JSON.stringify(snapshot);
          await ctx.state.set('codexData', json);
          await ctx.state.set('codexFetchedAt', snapshot.fetchedAt);
          await ctx.state.set('codexError', '');
          await ctx.state.set('codexStatus', 'ready');
          await ctx.store.set('codexSnapshot', json);
          await ctx.store.set('codexFetchedAt', snapshot.fetchedAt);
        } catch (error) {
          await ctx.state.set('codexError', errorText(error));
          await ctx.state.set('codexStatus', 'error');
        }
      }
    };
    const refreshOpenCode = async (): Promise<void> => {
      if (ctx.state.get('ocStatus') !== 'loading') {
        const stored = await ctx.store.get('opencodeApiKey');
        const key = typeof stored === 'string' ? stored.trim() : '';
        if (key === '') {
          await ctx.state.set('ocHasKey', false);
          await ctx.state.set('ocStatus', 'needs-key');
          if (ctx.state.get('ocData') !== '') {
            await ctx.state.set('ocData', '');
            await ctx.state.set('ocFetchedAt', 0);
          }
        } else {
          await ctx.state.set('ocHasKey', true);
          await ctx.state.set('ocStatus', 'loading');
          await ctx.state.set('ocError', '');
          try {
            const res = await ctx.http.fetch(OC_USAGE_URL, {
              headers: { authorization: 'Bearer ' + key, accept: 'application/json', 'user-agent': OC_USER_AGENT },
            });
            const result = analyzeOpenCode(res, ctx.clock.now());
            if (!result.ok) {
              await ctx.state.set('ocError', result.error);
              await ctx.state.set('ocStatus', 'error');
              if (result.auth) await ctx.state.set('ocShowKey', true);
            } else {
              const json = JSON.stringify(result.snapshot);
              await ctx.state.set('ocData', json);
              await ctx.state.set('ocFetchedAt', result.snapshot.fetchedAt);
              await ctx.state.set('ocError', '');
              await ctx.state.set('ocStatus', 'ready');
              await ctx.state.set('ocShowKey', false);
              await ctx.store.set('opencodeSnapshot', json);
              await ctx.store.set('opencodeFetchedAt', result.snapshot.fetchedAt);
            }
          } catch (error) {
            await ctx.state.set('ocError', '请求失败：' + errorText(error));
            await ctx.state.set('ocStatus', 'error');
          }
        }
      }
    };
    const refresh = async (): Promise<void> => {
      await refreshCommandCode();
      await refreshCodex();
      await refreshOpenDesign();
      await refreshOpenCode();
    };

    const saveKey = async (typed?: string): Promise<void> => {
      const source = typeof typed === 'string' ? typed : ctx.state.get('keyDraft');
      const draft = source.trim();
      if (draft === '') {
        await ctx.ui.toast('请先粘贴 Command Code API Key', { tone: 'warning' });
        return;
      }
      await ctx.store.set('apiKey', draft);
      await ctx.state.set('keyDraft', '');
      await ctx.state.set('showKey', false);
      await ctx.state.set('hasKey', true);
      await ctx.ui.toast('API Key 已保存，正在读取额度…');
      await refresh();
    };

    const toggleFoldCodex = async (): Promise<void> => {
      const next = !ctx.state.get('foldCodex');
      await ctx.state.set('foldCodex', next);
      await ctx.store.set('foldCodex', next ? '1' : '0');
    };
    const toggleFoldOd = async (): Promise<void> => {
      const next = !ctx.state.get('foldOd');
      await ctx.state.set('foldOd', next);
      await ctx.store.set('foldOd', next ? '1' : '0');
    };
    const toggleFoldOc = async (): Promise<void> => {
      const next = !ctx.state.get('foldOc');
      await ctx.state.set('foldOc', next);
      await ctx.store.set('foldOc', next ? '1' : '0');
    };
    const toggleFoldCc = async (): Promise<void> => {
      const next = !ctx.state.get('foldCc');
      await ctx.state.set('foldCc', next);
      await ctx.store.set('foldCc', next ? '1' : '0');
    };
    const saveOpenCodeKey = async (typed?: string): Promise<void> => {
      const source = typeof typed === 'string' ? typed : ctx.state.get('ocKeyDraft');
      const draft = source.trim();
      if (draft === '') {
        await ctx.ui.toast('请先粘贴 OpenCode Go API Key', { tone: 'warning' });
        return;
      }
      await ctx.store.set('opencodeApiKey', draft);
      await ctx.state.set('ocKeyDraft', '');
      await ctx.state.set('ocShowKey', false);
      await ctx.state.set('ocHasKey', true);
      await ctx.ui.toast('OpenCode Go API Key 已保存，正在读取额度…');
      await refreshOpenCode();
    };

    const snapshot = parseSnapshot(ctx.state.get('data'));
    const status = ctx.state.get('status');
    const error = ctx.state.get('error');
    const hasKey = ctx.state.get('hasKey');
    const showKey = ctx.state.get('showKey');
    const keyDraft = ctx.state.get('keyDraft');
    const fetchedAt = ctx.state.get('fetchedAt');
    const codexSnapshot = parseCodexSnapshot(ctx.state.get('codexData'));
    const codexStatus = ctx.state.get('codexStatus');
    const codexError = ctx.state.get('codexError');
    const codexFetchedAt = ctx.state.get('codexFetchedAt');
    const odSnapshot = parseOpenDesignSnapshot(ctx.state.get('odData'));
    const odStatus = ctx.state.get('odStatus');
    const odError = ctx.state.get('odError');
    const odFetchedAt = ctx.state.get('odFetchedAt');
    const odHasAuth = ctx.state.get('odHasAuth');
    const odAccount = ctx.state.get('odAccount');
    const odUserCode = ctx.state.get('odUserCode');
    const odAuthUrl = ctx.state.get('odAuthUrl');
    const odAuthExpiresAt = ctx.state.get('odAuthExpiresAt');
    const ocSnapshot = parseOpenCodeSnapshot(ctx.state.get('ocData'));
    const ocStatus = ctx.state.get('ocStatus');
    const ocError = ctx.state.get('ocError');
    const ocFetchedAt = ctx.state.get('ocFetchedAt');
    const ocHasKey = ctx.state.get('ocHasKey');
    const ocKeyDraft = ctx.state.get('ocKeyDraft');
    const ocShowKey = ctx.state.get('ocShowKey');
    const foldCodex = ctx.state.get('foldCodex');
    const foldOd = ctx.state.get('foldOd');
    const foldOc = ctx.state.get('foldOc');
    const foldCc = ctx.state.get('foldCc');
    const now = ctx.clock.now();
    const groups: RenderTree[] = [];

    const codexBody: Child[] = [];
    const codexTags: Child[] = [
      Text({ key: 'codex-title', size: 'base', weight: 'medium', children: 'Codex（ChatGPT）' }),
    ];
    if (codexSnapshot !== null) {
      const planLabel = codexPlanLabel(codexSnapshot.planType);
      if (planLabel !== '') {
        codexTags.push(
          Tag({
            key: 'codex-plan',
            label: planLabel,
            ...(SUCCESS_PLANS.indexOf(codexSnapshot.planType.trim().toLowerCase()) >= 0 ? { tone: 'success' } : {}),
          }),
        );
      }
      codexTags.push(Tag({ key: 'codex-source', label: codexSourceLabel(codexSnapshot.source) }));
      if (codexStatus === 'loading') {
        codexTags.push(Tag({ key: 'codex-busy', label: '刷新中', tone: 'accent' }));
      } else if (codexStatus === 'error') {
        codexTags.push(Tag({ key: 'codex-stale', label: '刷新失败', tone: 'warning' }));
      }
    } else if (codexStatus === 'loading') {
      codexTags.push(Tag({ key: 'codex-busy', label: '读取中', tone: 'accent' }));
    } else if (codexStatus === 'error') {
      codexTags.push(Tag({ key: 'codex-failed', label: '读取失败', tone: 'danger' }));
    }
    codexTags.push(Button({ key: 'codex-fold', label: foldCodex ? '展开' : '收起', icon: foldCodex ? 'chevron-right' : 'chevron-down', variant: 'plain', size: 'xs', onPress: toggleFoldCodex }));
    const codexHeader = Box({ key: 'codex-header', direction: 'row', wrap: true, gap: '2', align: 'center', children: codexTags });

    if (codexSnapshot !== null) {
      if (codexSnapshot.account !== '') {
        codexBody.push(
          Text({ key: 'codex-account', size: 'sm', tone: 'secondary', children: `账号 ${codexSnapshot.account}` }),
        );
      }
      if (codexSnapshot.windows.length === 0) {
        codexBody.push(
          Text({
            key: 'codex-no-windows',
            size: 'sm',
            tone: 'secondary',
            children: '本次没有取到 Codex 限流窗口数据。',
          }),
        );
      }
      for (const win of codexSnapshot.windows) {
        const windowMs = win.windowMinutes !== null && win.windowMinutes > 0 ? win.windowMinutes * 60000 : null;
        const tag =
          win.usedPercent >= 100
            ? Tag({ key: 'exhausted', label: '已用尽', tone: 'danger' })
            : win.usedPercent >= 85
              ? Tag({ key: 'warn', label: '接近上限', tone: 'warning' })
              : undefined;
        codexBody.push(
          windowBlock({
            prefix: 'codex',
            id: win.id,
            label: win.label,
            usedPercent: win.usedPercent,
            usedDetail: '',
            resetsAt: win.resetsAt,
            windowMs,
            now,
            tag,
          }),
        );
      }
      const creditParts: string[] = [];
      if (codexSnapshot.credits !== null) {
        const info = codexSnapshot.credits;
        let value = '无';
        if (info.unlimited) value = '无限';
        else if (info.hasCredits || (info.balance !== null && info.balance !== '' && info.balance !== '0')) {
          value = `余额 ${info.balance ?? '—'}`;
        }
        creditParts.push(`Credits：${value}`);
      }
      if (codexSnapshot.resetCredits !== null) {
        creditParts.push(`重置卡：${codexSnapshot.resetCredits} 张`);
      }
      if (creditParts.length > 0) {
        codexBody.push(
          Text({ key: 'codex-credits', size: 'sm', tone: 'secondary', children: creditParts.join(' · ') }),
        );
      }
      for (let index = 0; index < codexSnapshot.warnings.length; index += 1) {
        codexBody.push(
          Text({
            key: `codex-warning-${index}`,
            size: 'xs',
            tone: 'secondary',
            children: codexSnapshot.warnings[index],
          }),
        );
      }
      if (codexStatus === 'error') {
        codexBody.push(
          Text({ key: 'codex-error', size: 'sm', tone: 'secondary', children: codexError || '未知错误' }),
        );
        codexBody.push(
          Button({ key: 'codex-retry', label: '重试 Codex', icon: 'refresh', variant: 'plain', onPress: refreshCodex }),
        );
      }
    } else if (codexStatus === 'loading') {
      codexBody.push(Spinner({ key: 'codex-spinner', label: '正在读取 Codex 额度…' }));
    } else if (codexStatus === 'error') {
      codexBody.push(
        Text({ key: 'codex-error', size: 'sm', tone: 'secondary', children: codexError || '未知错误' }),
      );
      codexBody.push(Button({ key: 'codex-retry', label: '重试 Codex', icon: 'refresh', onPress: refreshCodex }));
    } else {
      codexBody.push(
        Text({ key: 'codex-idle', size: 'sm', tone: 'secondary', children: '尚未读取 Codex 额度。' }),
      );
    }

    const odBody: Child[] = [];
    const odTags: Child[] = [
      Text({ key: 'od-title', size: 'base', weight: 'medium', children: 'OpenDesign' }),
    ];
    if (odSnapshot !== null) {
      if (odSnapshot.planName !== '') {
        const isFree = odSnapshot.tier.trim().toLowerCase() === 'free';
        odTags.push(
          Tag({ key: 'od-plan', label: odSnapshot.planName, ...(isFree ? {} : { tone: 'success' }) }),
        );
      }
      if (odStatus === 'loading') {
        odTags.push(Tag({ key: 'od-busy', label: '刷新中', tone: 'accent' }));
      } else if (odStatus === 'error') {
        odTags.push(Tag({ key: 'od-stale', label: '刷新失败', tone: 'warning' }));
      }
    } else if (odStatus === 'loading') {
      odTags.push(Tag({ key: 'od-busy', label: '读取中', tone: 'accent' }));
    } else if (odStatus === 'pending') {
      odTags.push(Tag({ key: 'od-pending', label: '等待授权', tone: 'warning' }));
    } else if (odStatus === 'error') {
      odTags.push(Tag({ key: 'od-failed', label: '读取失败', tone: 'danger' }));
    } else if (odStatus === 'needs-auth') {
      odTags.push(Tag({ key: 'od-needs-auth', label: '未连接', tone: 'warning' }));
    }
    odTags.push(Button({ key: 'od-fold', label: foldOd ? '展开' : '收起', icon: foldOd ? 'chevron-right' : 'chevron-down', variant: 'plain', size: 'xs', onPress: toggleFoldOd }));
    const odHeader = Box({ key: 'od-header', direction: 'row', wrap: true, gap: '2', align: 'center', children: odTags });

    if (odSnapshot !== null) {
      const account = odSnapshot.account || odAccount;
      if (account !== '') {
        odBody.push(Text({ key: 'od-account', size: 'sm', tone: 'secondary', children: `账号 ${account}` }));
      }
      odBody.push(
        Box({
          key: 'od-wallet-row',
          direction: 'row',
          align: 'center',
          justify: 'between',
          padding: '2',
          radius: 'sm',
          hover: { background: 'secondary' },
          children: [
            Text({ key: 'od-wallet-label', size: 'sm', tone: 'secondary', children: 'API 钱包' }),
            Text({ key: 'od-wallet-value', size: 'base', tabular: true, children: usd(odSnapshot.balanceUsd) }),
          ],
        }),
      );
      if (odSnapshot.windows.length === 0) {
        odBody.push(
          Text({
            key: 'od-no-windows',
            size: 'sm',
            tone: 'secondary',
            children: odSnapshot.eligible
              ? '本次没有取到 OpenDesign 额度窗口数据，可稍后刷新重试。'
              : '当前账号没有 Coding Plan 额度窗口；API 钱包仍可单独使用。',
          }),
        );
      }
      for (let index = 0; index < odSnapshot.windows.length; index += 1) {
        const win = odSnapshot.windows[index];
        const level = levelTone(win.percent, win.exceeded);
        const tag = win.exceeded
          ? Tag({ key: 'exhausted', label: '已用尽', tone: 'danger' })
          : level === 'warning'
            ? Tag({ key: 'warn', label: '接近上限', tone: 'warning' })
            : undefined;
        odBody.push(
          windowBlock({
            prefix: 'od',
            id: win.policyId || String(index),
            label: win.label,
            usedPercent: win.percent,
            usedDetail: `${usd(win.used)} / ${usd(win.cap)}`,
            resetsAt: win.resetsAt,
            windowMs: win.durationSeconds > 0 ? win.durationSeconds * 1000 : null,
            now,
            tag,
          }),
        );
      }
      for (let index = 0; index < odSnapshot.warnings.length; index += 1) {
        odBody.push(
          Text({ key: `od-warning-${index}`, size: 'xs', tone: 'secondary', children: odSnapshot.warnings[index] }),
        );
      }
      if (odStatus === 'error') {
        odBody.push(Text({ key: 'od-error', size: 'sm', tone: 'secondary', children: odError || '未知错误' }));
        odBody.push(
          Button({ key: 'od-retry', label: '重试 OpenDesign', icon: 'refresh', variant: 'plain', onPress: refreshOpenDesign }),
        );
      }
      odBody.push(
        Box({
          key: 'od-actions',
          direction: 'row',
          wrap: true,
          gap: '2',
          align: 'center',
          children: [
            Tag({ key: 'od-connected', label: '账号已连接' }),
            Button({
              key: 'od-disconnect',
              label: '断开 OpenDesign',
              icon: 'close',
              variant: 'plain',
              onPress: disconnectOpenDesign,
            }),
          ],
        }),
      );
    } else if (odStatus === 'loading') {
      odBody.push(Spinner({ key: 'od-spinner', label: '正在读取 OpenDesign 额度…' }));
    } else if (odStatus === 'pending') {
      if (odAuthUrl === '') {
        odBody.push(Spinner({ key: 'od-auth-spinner', label: '正在生成 OpenDesign 授权码…' }));
      } else {
        odBody.push(
          Text({
            key: 'od-auth-hint',
            size: 'sm',
            tone: 'secondary',
            children: '在浏览器打开授权页并确认授权码，完成后会自动读取额度。',
          }),
        );
        odBody.push(
          Box({
            key: 'od-code-row',
            direction: 'row',
            wrap: true,
            gap: '2',
            align: 'center',
            children: [
              Text({ key: 'od-code-label', size: 'sm', tone: 'secondary', children: '授权码' }),
              Text({ key: 'od-code-value', size: 'base', weight: 'semibold', tabular: true, children: odUserCode || '—' }),
              odAuthExpiresAt > 0
                ? Text({
                    key: 'od-code-expiry',
                    size: 'xs',
                    tone: 'secondary',
                    children: `有效期至 ${clockTime(odAuthExpiresAt)}`,
                  })
                : undefined,
            ],
          }),
        );
        odBody.push(
          Link({
            key: 'od-auth-link',
            href: odAuthUrl,
            label: '打开 OpenDesign 授权页',
            size: 'sm',
          }),
        );
        if (odError !== '') {
          odBody.push(Text({ key: 'od-auth-error', size: 'sm', tone: 'secondary', children: odError }));
        }
        odBody.push(
          Box({
            key: 'od-auth-actions',
            direction: 'row',
            wrap: true,
            gap: '2',
            align: 'center',
            children: [
              Button({ key: 'od-auth-done', label: '我已完成授权', icon: 'check', onPress: pollOpenDesignAuth }),
              Button({
                key: 'od-auth-cancel',
                label: '取消',
                icon: 'close',
                variant: 'plain',
                onPress: cancelOpenDesignAuth,
              }),
            ],
          }),
        );
      }
    } else if (odStatus === 'error') {
      odBody.push(Text({ key: 'od-error', size: 'sm', tone: 'secondary', children: odError || '未知错误' }));
      odBody.push(
        Button({ key: 'od-retry', label: '重试 OpenDesign', icon: 'refresh', onPress: refreshOpenDesign }),
      );
    } else if (odStatus === 'needs-auth') {
      if (odError !== '') {
        odBody.push(Text({ key: 'od-auth-error', size: 'sm', tone: 'secondary', children: odError }));
      }
      odBody.push(
        Text({
          key: 'od-auth-desc',
          size: 'sm',
          tone: 'secondary',
          children:
            '连接 OpenDesign 账号后读取 Coding Plan 额度（5 小时 / 7 天窗口）与 API 钱包余额。使用官方设备授权，不会读取或改动 MCode 的模型 Key。',
        }),
      );
      odBody.push(
        Button({ key: 'od-connect', label: '连接 OpenDesign', icon: 'link', onPress: startOpenDesignAuth }),
      );
    } else {
      odBody.push(Text({ key: 'od-idle', size: 'sm', tone: 'secondary', children: '尚未读取 OpenDesign 额度。' }));
    }

    const ocBody: Child[] = [];
    const ocTags: Child[] = [
      Text({ key: 'oc-title', size: 'base', weight: 'medium', children: 'OpenCode Go' }),
    ];
    if (ocSnapshot !== null) {
      if (ocSnapshot.windows.some((win) => win.rateLimited)) {
        ocTags.push(Tag({ key: 'oc-limited', label: '已限流', tone: 'danger' }));
      }
      if (ocStatus === 'loading') {
        ocTags.push(Tag({ key: 'oc-busy', label: '刷新中', tone: 'accent' }));
      } else if (ocStatus === 'error') {
        ocTags.push(Tag({ key: 'oc-stale', label: '刷新失败', tone: 'warning' }));
      }
    } else if (ocStatus === 'loading') {
      ocTags.push(Tag({ key: 'oc-busy', label: '读取中', tone: 'accent' }));
    } else if (ocStatus === 'error') {
      ocTags.push(Tag({ key: 'oc-failed', label: '读取失败', tone: 'danger' }));
    } else if (ocStatus === 'needs-key') {
      ocTags.push(Tag({ key: 'oc-needs-key', label: '未配置 Key', tone: 'warning' }));
    }
    ocTags.push(Button({ key: 'oc-fold', label: foldOc ? '展开' : '收起', icon: foldOc ? 'chevron-right' : 'chevron-down', variant: 'plain', size: 'xs', onPress: toggleFoldOc }));
    const ocHeader = Box({ key: 'oc-header', direction: 'row', wrap: true, gap: '2', align: 'center', children: ocTags });

    if (!ocHasKey || ocShowKey) {
      ocBody.push(
        Text({
          key: 'oc-key-hint',
          size: 'sm',
          tone: 'secondary',
          children: ocHasKey
            ? '保存后立即重新读取 OpenCode Go 额度。'
            : '粘贴 OpenCode Go API Key（OpenCode Console → Go subscription 里复制的 Key）。Key 只保存在本机插件存储，仅用于向 opencode.ai 查询额度。',
        }),
      );
      ocBody.push(
        Input({
          key: 'oc-api-key',
          label: 'OpenCode Go API Key',
          placeholder: '粘贴 OpenCode Go API Key…',
          value: ocKeyDraft,
          onInput: (value) => ctx.state.set('ocKeyDraft', value),
          onSubmit: saveOpenCodeKey,
        }),
      );
      ocBody.push(
        Box({
          key: 'oc-key-actions',
          direction: 'row',
          wrap: true,
          gap: '2',
          align: 'center',
          children: [
            Button({ key: 'oc-save-key', label: '保存并读取', icon: 'check', onPress: saveOpenCodeKey }),
            ocHasKey
              ? Button({
                  key: 'oc-cancel-key',
                  label: '取消',
                  icon: 'close',
                  variant: 'plain',
                  onPress: () => ctx.state.set('ocShowKey', false),
                })
              : undefined,
          ],
        }),
      );
    }
    if (ocSnapshot !== null) {
      if (ocSnapshot.useBalance) {
        ocBody.push(
          Text({
            key: 'oc-usebalance',
            size: 'xs',
            tone: 'secondary',
            children: '已开启 Use balance：超出 Go 额度后会继续使用工作区余额。',
          }),
        );
      }
      for (let index = 0; index < ocSnapshot.windows.length; index += 1) {
        const win = ocSnapshot.windows[index];
        const level = levelTone(win.percent, win.rateLimited);
        const tag = win.rateLimited
          ? Tag({ key: 'exhausted', label: '已限流', tone: 'danger' })
          : level === 'warning'
            ? Tag({ key: 'warn', label: '接近上限', tone: 'warning' })
            : undefined;
        ocBody.push(
          windowBlock({
            prefix: 'oc',
            id: win.key || String(index),
            label: win.label,
            usedPercent: win.percent,
            usedDetail: '',
            resetsAt: win.resetsAt,
            windowMs: win.windowMs,
            now,
            tag,
          }),
        );
      }
      if (ocStatus === 'error') {
        ocBody.push(Text({ key: 'oc-error', size: 'sm', tone: 'secondary', children: ocError || '未知错误' }));
        ocBody.push(
          Box({
            key: 'oc-actions',
            direction: 'row',
            wrap: true,
            gap: '2',
            align: 'center',
            children: [
              Button({ key: 'oc-retry', label: '重试 OpenCode', icon: 'refresh', variant: 'plain', onPress: refreshOpenCode }),
              !ocShowKey && ocHasKey
                ? Button({
                    key: 'oc-change-key',
                    label: '更换 Key',
                    icon: 'edit',
                    variant: 'plain',
                    onPress: () => ctx.state.set('ocShowKey', true),
                  })
                : undefined,
            ],
          }),
        );
      }
    } else if (ocStatus === 'loading') {
      ocBody.push(Spinner({ key: 'oc-spinner', label: '正在读取 OpenCode Go 额度…' }));
    } else if (ocStatus === 'error') {
      ocBody.push(Text({ key: 'oc-error', size: 'sm', tone: 'secondary', children: ocError || '未知错误' }));
      ocBody.push(
        Box({
          key: 'oc-actions',
          direction: 'row',
          wrap: true,
          gap: '2',
          align: 'center',
          children: [
            Button({ key: 'oc-retry', label: '重试 OpenCode', icon: 'refresh', onPress: refreshOpenCode }),
            !ocShowKey && ocHasKey
              ? Button({
                  key: 'oc-change-key',
                  label: '更换 Key',
                  icon: 'edit',
                  variant: 'plain',
                  onPress: () => ctx.state.set('ocShowKey', true),
                })
              : undefined,
          ],
        }),
      );
    } else if (ocStatus === 'needs-key') {
      ocBody.push(
        Text({
          key: 'oc-empty',
          size: 'sm',
          tone: 'secondary',
          children: '配置 OpenCode Go API Key 后，这里会显示 5 小时、每周与月度额度。',
        }),
      );
    } else {
      ocBody.push(Text({ key: 'oc-idle', size: 'sm', tone: 'secondary', children: '尚未读取 OpenCode Go 额度。' }));
    }

    if (!hasKey || showKey) {
      const setupChildren: Child[] = [
        Text({
          key: 'setup-title',
          size: 'sm',
          weight: 'medium',
          children: hasKey ? '更换 API Key' : '配置 API Key',
        }),
        Text({
          key: 'setup-hint',
          size: 'sm',
          tone: 'secondary',
          children: hasKey
            ? '保存后立即重新读取额度。'
            : '粘贴 Command Code CLI 的 API Key（环境变量 COMMANDCODE_API_KEY 或 ~/.commandcode/auth.json 里的值）。Key 只保存在本机插件存储，仅用于向 api.commandcode.ai 查询额度；查询额度本身不消耗额度。',
        }),
        Input({
          key: 'api-key',
          label: 'Command Code API Key',
          placeholder: '粘贴 API Key…',
          value: keyDraft,
          onInput: (value) => ctx.state.set('keyDraft', value),
          onSubmit: saveKey,
        }),
        Box({
          key: 'setup-actions',
          direction: 'row',
          gap: '2',
          align: 'center',
          children: [
            Button({ key: 'save-key', label: '保存并读取', icon: 'check', onPress: saveKey }),
            showKey
              ? Button({
                  key: 'cancel-key',
                  label: '取消',
                  icon: 'close',
                  variant: 'plain',
                  onPress: () => ctx.state.set('showKey', false),
                })
              : undefined,
          ],
        }),
      ];
      groups.push(
        Box({
          key: 'setup',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: setupChildren,
        }),
      );
    }

    if (snapshot !== null) {
      const planChildren: Child[] = [];
      const titleRow: Child[] = [
        Text({ key: 'plan', size: 'base', weight: 'medium', children: snapshot.planName || 'Command Code' }),
      ];
      if (snapshot.planStatus !== '') {
        const active = snapshot.planStatus === 'active';
        titleRow.push(
          Tag({
            key: 'plan-status',
            label: active ? '生效中' : snapshot.planStatus,
            ...(active ? { tone: 'success' } : {}),
          }),
        );
      }
      if (status === 'loading') {
        titleRow.push(Tag({ key: 'busy', label: '刷新中', tone: 'accent' }));
      } else if (status === 'error') {
        titleRow.push(Tag({ key: 'stale', label: '刷新失败', tone: 'warning' }));
      }
      planChildren.push(
        Box({ key: 'plan-row', direction: 'row', wrap: true, gap: '2', align: 'center', children: titleRow }),
      );
      if (snapshot.account !== '') {
        planChildren.push(Text({ key: 'account', size: 'sm', tone: 'secondary', children: `账号 ${snapshot.account}` }));
      }
      planChildren.push(
        Box({
          key: 'balance-row',
          direction: 'row',
          align: 'center',
          justify: 'between',
          padding: '2',
          radius: 'sm',
          hover: { background: 'secondary' },
          children: [
            Text({ key: 'balance-label', size: 'sm', tone: 'secondary', children: '充值余额' }),
            Text({ key: 'balance-value', size: 'base', tabular: true, children: usd(snapshot.balance?.extra ?? null) }),
          ],
        }),
      );
      if (snapshot.balance !== null && (snapshot.balance.purchased !== null || snapshot.balance.free !== null)) {
        planChildren.push(
          Text({
            key: 'balance-split',
            size: 'xs',
            tone: 'secondary',
            children: `购买 ${usd(snapshot.balance.purchased ?? 0)} + 赠送 ${usd(snapshot.balance.free ?? 0)}`,
          }),
        );
      }
      if (snapshot.periodStart !== '' || snapshot.periodEnd !== '') {
        planChildren.push(
          Text({
            key: 'period',
            size: 'sm',
            tone: 'secondary',
            children: `计费周期 ${isoDateTime(snapshot.periodStart)} → ${isoDateTime(snapshot.periodEnd)}`,
          }),
        );
      }
      planChildren.push(
        Box({
          key: 'key-row',
          direction: 'row',
          wrap: true,
          gap: '2',
          align: 'center',
          children: [
            hasKey
              ? Tag({ key: 'key-ok', label: 'Key 已配置' })
              : Tag({ key: 'key-missing', label: 'Key 未配置', tone: 'warning' }),
            hasKey && !showKey
              ? Button({
                  key: 'change-key',
                  label: '更换 Key',
                  icon: 'edit',
                  variant: 'plain',
                  onPress: () => ctx.state.set('showKey', true),
                })
              : undefined,
          ],
        }),
      );
      groups.push(
        Box({
          key: 'plan-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: [
            Text({ key: 'plan-title', size: 'sm', weight: 'medium', children: '套餐与余额' }),
            ...planChildren,
          ],
        }),
      );

      const windowChildren: Child[] = [];
      const addWindow = (id: string, label: string, win: QuotaWindow | null, windowMs: number | null): void => {
        if (win === null) return;
        const level = levelTone(win.percent, win.exceeded);
        const tag = win.exceeded
          ? Tag({ key: 'exceeded', label: '已用尽', tone: 'danger' })
          : level === 'warning'
            ? Tag({ key: 'warn', label: '接近上限', tone: 'warning' })
            : undefined;
        windowChildren.push(
          windowBlock({
            prefix: 'cc',
            id,
            label,
            usedPercent: win.percent,
            usedDetail: `${credits(win.used)} / ${credits(win.cap)} credits`,
            resetsAt: win.resetsAt,
            windowMs,
            now,
            tag,
          }),
        );
      };
      addWindow('five', '5 小时窗口', snapshot.fiveHour, FIVE_HOUR_MS);
      addWindow('week', '每周窗口', snapshot.weekly, WEEK_MS);
      addWindow('month', '月度额度', snapshot.monthly, isoWindowMs(snapshot.periodStart, snapshot.periodEnd));
      if (windowChildren.length === 0) {
        windowChildren.push(
          Text({ key: 'no-windows', size: 'sm', tone: 'secondary', children: '本次没有取到额度窗口数据，可稍后刷新重试。' }),
        );
      }
      groups.push(
        Box({
          key: 'window-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: [
            Text({ key: 'window-title', size: 'sm', weight: 'medium', children: '额度窗口' }),
            ...windowChildren,
          ],
        }),
      );

      const row = (key: string, label: string, value: string): RenderTree =>
        Box({
          key,
          direction: 'row',
          align: 'center',
          justify: 'between',
          gap: '2',
          children: [
            Text({ key: 'label', size: 'sm', tone: 'secondary', children: label }),
            Text({ key: 'value', size: 'base', tabular: true, children: value }),
          ],
        });
      const usageChildren: Child[] = [];
      if (snapshot.tokens !== null) {
        usageChildren.push(
          row('tokens-total', '总 Token', snapshot.tokens.total === null ? '—' : grouped(snapshot.tokens.total)),
        );
        usageChildren.push(
          row(
            'tokens-io',
            '输入 / 输出',
            `${snapshot.tokens.input === null ? '—' : grouped(snapshot.tokens.input)} / ${snapshot.tokens.output === null ? '—' : grouped(snapshot.tokens.output)}`,
          ),
        );
      }
      if (snapshot.requests !== null) {
        usageChildren.push(
          row(
            'requests',
            '请求数',
            snapshot.successRate === null
              ? grouped(snapshot.requests)
              : `${grouped(snapshot.requests)}（成功率 ${snapshot.successRate}%）`,
          ),
        );
      }
      if (snapshot.cost !== null) usageChildren.push(row('cost', '周期花费', usd(snapshot.cost)));
      if (usageChildren.length === 0) {
        usageChildren.push(
          Text({ key: 'no-usage', size: 'sm', tone: 'secondary', children: '本次没有取到计费周期用量。' }),
        );
      } else {
        usageChildren.push(
          Text({
            key: 'usage-note',
            size: 'sm',
            tone: 'secondary',
            children: 'Token 与请求数是 2–3 分钟一批的聚合值，额度窗口为实时值。',
          }),
        );
      }
      groups.push(
        Box({
          key: 'usage-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: [
            Text({ key: 'usage-title', size: 'sm', weight: 'medium', children: '计费周期用量' }),
            ...usageChildren,
          ],
        }),
      );

      const notes: string[] = [];
      if (status === 'error' && error !== '') notes.push(error);
      for (const warning of snapshot.warnings) notes.push(warning);
      if (notes.length > 0) {
        groups.push(
          Box({
            key: 'warn-group',
            direction: 'column',
            border: true,
            radius: 'md',
            padding: '4',
            gap: '2',
            children: [
              Tag({
                key: 'warn-tag',
                label: status === 'error' ? '刷新失败，显示上次数据' : '部分数据缺失',
                tone: status === 'error' ? 'danger' : 'warning',
              }),
              ...notes.map((note, index) => Text({ key: `note-${index}`, size: 'sm', tone: 'secondary', children: note })),
            ],
          }),
        );
      }
    } else if (status === 'loading') {
      groups.push(
        Box({
          key: 'loading-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: [Spinner({ key: 'spinner', label: '正在读取 Command Code 额度…' })],
        }),
      );
    } else if (status === 'error') {
      groups.push(
        Box({
          key: 'error-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: [
            Box({
              key: 'error-head',
              direction: 'row',
              gap: '2',
              align: 'center',
              children: [Tag({ key: 'error-tag', label: '读取失败', tone: 'danger' })],
            }),
            Text({ key: 'error-text', size: 'sm', tone: 'secondary', children: error || '未知错误' }),
            Button({ key: 'pane-retry', label: '重试', icon: 'refresh', onPress: refreshCommandCode }),
          ],
        }),
      );
    } else if (status === 'needs-key') {
      groups.push(
        Box({
          key: 'empty-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '2',
          children: [
            Text({
              key: 'empty-text',
              size: 'sm',
              tone: 'secondary',
              children: '配置 API Key 后，这里会显示 5 小时、每周与月度额度。',
            }),
          ],
        }),
      );
    } else if (hasKey) {
      groups.push(
        Box({
          key: 'idle-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: [
            Text({ key: 'idle-text', size: 'sm', tone: 'secondary', children: '尚未读取额度。' }),
            Button({ key: 'pane-refresh-idle', label: '刷新', icon: 'refresh', onPress: refresh }),
          ],
        }),
      );
    }

    const showBand = ctx.state.get('showBand');
    const toggleBand = async (checked: boolean): Promise<void> => {
      await ctx.state.set('showBand', checked);
      await ctx.store.set('showBand', checked ? '1' : '0');
    };
    const keepOpen = ctx.state.get('keepOpen');
    const toggleKeepOpen = async (checked: boolean): Promise<void> => {
      await ctx.state.set('keepOpen', checked);
      await ctx.store.set('keepOpen', checked ? '1' : '0');
      if (checked) await ctx.ui.toast('已开启：关闭面板后会自动重新打开');
    };
    const updatedText =
      codexFetchedAt > 0 || odFetchedAt > 0 || ocFetchedAt > 0 || fetchedAt > 0
        ? `Codex ${codexFetchedAt > 0 ? clockTime(codexFetchedAt) : '—'} · OpenDesign ${odFetchedAt > 0 ? clockTime(odFetchedAt) : '—'} · OpenCode ${ocFetchedAt > 0 ? clockTime(ocFetchedAt) : '—'} · Command Code ${fetchedAt > 0 ? clockTime(fetchedAt) : '—'}`
        : '尚未读取';
    const footer = Box({
      key: 'footer',
      direction: 'column',
      gap: '2',
      children: [
        Switch({
          key: 'keep-open-switch',
          label: '关闭面板后自动重新打开（保持侧栏常开）',
          checked: keepOpen,
          onChange: toggleKeepOpen,
        }),
        Switch({
          key: 'band-switch',
          label: '在消息框上方显示紧凑徽标，点击可重新打开面板（如 额度 剩余 64.8%）',
          checked: showBand,
          onChange: toggleBand,
        }),
        Box({
          key: 'footer-row',
          direction: 'row',
          wrap: true,
          gap: '2',
          align: 'center',
          justify: 'between',
          children: [
            Text({
              key: 'updated',
              size: 'xs',
              tone: 'secondary',
              children: updatedText,
            }),
            Box({
              key: 'footer-actions',
              direction: 'row',
              gap: '2',
              align: 'center',
              children: [
                Button({
                  key: 'pane-refresh',
                  label: '刷新',
                  icon: 'refresh',
                  disabled: status === 'loading' || codexStatus === 'loading' || odStatus === 'loading' || ocStatus === 'loading',
                  onPress: refresh,
                }),
              ],
            }),
          ],
        }),
      ],
    });

    return Box({
      direction: 'column',
      gap: '4',
      children: [
        Text({ key: 'title', size: 'lg', weight: 'semibold', children: 'Codex · OpenDesign · OpenCode · Command Code 额度' }),
        Text({
          key: 'desc',
          size: 'sm',
          tone: 'secondary',
          children:
            'Codex（ChatGPT）读取本机 MCode 的 OpenAI Codex 登录（失败时回退本机 Codex CLI）；OpenDesign 使用官方设备授权读取 Coding Plan 窗口与 API 钱包；OpenCode Go 使用 Go API Key 读取 5 小时 / 每周 / 月度额度；Command Code 数据来自 api.commandcode.ai。点击各分组右上角可折叠收起，状态会记住。同心双环：内环中心（绿点 + 已用 + 百分比）是已用额度，环旁蓝点标注重置已过比例；内环超过外环说明消耗快于时间。',
        }),
        Box({
          key: 'codex-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: foldCodex
            ? [
                codexHeader,
                Text({
                  key: 'codex-folded-summary',
                  size: 'sm',
                  tone: 'secondary',
                  children:
                    codexSnapshot !== null
                      ? codexSummaryLine(codexSnapshot)
                      : codexStatus === 'loading'
                        ? '正在读取 Codex 额度…'
                        : codexStatus === 'error'
                          ? codexError || 'Codex 读取失败'
                          : '尚未读取 Codex 额度。',
                }),
              ]
            : [codexHeader, ...codexBody],
        }),
        Box({
          key: 'od-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: foldOd
            ? [
                odHeader,
                Text({
                  key: 'od-folded-summary',
                  size: 'sm',
                  tone: 'secondary',
                  children:
                    odSnapshot !== null
                      ? odSummaryLine(odSnapshot)
                      : odStatus === 'loading'
                        ? '正在读取 OpenDesign 额度…'
                        : odStatus === 'pending'
                          ? '等待 OpenDesign 授权…'
                          : odStatus === 'needs-auth'
                            ? odError || '未连接 OpenDesign 账号'
                            : odStatus === 'error'
                              ? odError || 'OpenDesign 读取失败'
                              : '尚未读取 OpenDesign 额度。',
                }),
              ]
            : [odHeader, ...odBody],
        }),
        Box({
          key: 'oc-group',
          direction: 'column',
          border: true,
          radius: 'md',
          padding: '4',
          gap: '3',
          children: foldOc
            ? [
                ocHeader,
                Text({
                  key: 'oc-folded-summary',
                  size: 'sm',
                  tone: 'secondary',
                  children:
                    ocSnapshot !== null
                      ? ocSummaryLine(ocSnapshot)
                      : ocStatus === 'loading'
                        ? '正在读取 OpenCode Go 额度…'
                        : ocStatus === 'error'
                          ? ocError || 'OpenCode Go 读取失败'
                          : ocStatus === 'needs-key'
                            ? '未配置 OpenCode Go API Key'
                            : '尚未读取 OpenCode Go 额度。',
                }),
              ]
            : [ocHeader, ...ocBody],
        }),
        Svg({ key: 'divider', source: DIVIDER_SVG, width: '100%', height: 2 }),
        Box({
          key: 'cc-section',
          direction: 'column',
          gap: '3',
          children: [
            Box({
              key: 'cc-section-head',
              direction: 'row',
              wrap: true,
              gap: '2',
              align: 'center',
              justify: 'between',
              children: [
                Box({
                  key: 'cc-title-row',
                  direction: 'row',
                  wrap: true,
                  gap: '2',
                  align: 'center',
                  children: [
                    Text({ key: 'cc-title', size: 'base', weight: 'medium', children: 'Command Code' }),
                    snapshot !== null && snapshot.planStatus !== ''
                      ? Tag({
                          key: 'cc-plan-tag',
                          label: snapshot.planName || snapshot.planStatus,
                          ...(snapshot.planStatus === 'active' ? { tone: 'success' } : {}),
                        })
                      : undefined,
                  ],
                }),
                Button({ key: 'cc-fold', label: foldCc ? '展开' : '收起', icon: foldCc ? 'chevron-right' : 'chevron-down', variant: 'plain', size: 'xs', onPress: toggleFoldCc }),
              ],
            }),
            foldCc
              ? Text({
                  key: 'cc-folded-summary',
                  size: 'sm',
                  tone: 'secondary',
                  children:
                    snapshot !== null
                      ? summaryLine(snapshot)
                      : status === 'loading'
                        ? '正在读取 Command Code 额度…'
                        : status === 'error'
                          ? error || 'Command Code 读取失败'
                          : status === 'needs-key'
                            ? '未配置 Command Code API Key'
                            : '尚未读取 Command Code 额度。',
                })
              : Box({ key: 'cc-body', direction: 'column', gap: '3', children: groups }),
          ],
        }),
        footer,
        await next(),
      ],
    });
  });

  on('command.run', { command: 'ccusage' }, async (ctx) => {
    await ctx.ui.open({ id: PANE_ID, title: PANE_TITLE, focus: true });
    const snapshot = parseSnapshot(ctx.state.get('data'));
    const codexSnapshot = parseCodexSnapshot(ctx.state.get('codexData'));
    const odSnapshot = parseOpenDesignSnapshot(ctx.state.get('odData'));
    const ocSnapshot = parseOpenCodeSnapshot(ctx.state.get('ocData'));
    const parts: string[] = [];
    if (codexSnapshot !== null) parts.push(codexSummaryLine(codexSnapshot));
    if (odSnapshot !== null) parts.push(odSummaryLine(odSnapshot));
    if (ocSnapshot !== null) parts.push(ocSummaryLine(ocSnapshot));
    if (snapshot !== null) parts.push(summaryLine(snapshot));
    if (parts.length > 0) return { text: parts.join(' ｜ ') };
    const status = ctx.state.get('status');
    const codexStatus = ctx.state.get('codexStatus');
    const odStatus = ctx.state.get('odStatus');
    const ocStatus = ctx.state.get('ocStatus');
    if (status === 'error' || codexStatus === 'error' || odStatus === 'error' || ocStatus === 'error') {
      const messages: string[] = [];
      if (status === 'error') messages.push(`Command Code：${ctx.state.get('error') || '未知错误'}`);
      if (codexStatus === 'error') messages.push(`Codex：${ctx.state.get('codexError') || '未知错误'}`);
      if (odStatus === 'error') messages.push(`OpenDesign：${ctx.state.get('odError') || '未知错误'}`);
      if (ocStatus === 'error') messages.push(`OpenCode Go：${ctx.state.get('ocError') || '未知错误'}`);
      return { text: `额度读取失败：${messages.join('；')}`.slice(0, 300) };
    }
  });
};
