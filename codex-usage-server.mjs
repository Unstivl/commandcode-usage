// Bundled local helper for the commandcode-usage extension.
// Reads ChatGPT/Codex plan limits through MCode's OpenAI Codex OAuth login
// (codex-auth.json -> chatgpt.com/backend-api/wham/usage), falling back to the
// local Codex CLI app-server (account/rateLimits/read). Exposes one MCP tool and
// serves the result to the extension over a loopback HTTP bridge. The bridge runs
// as a detached daemon so it keeps listening after MCode closes its MCP connection;
// the daemon exits by itself after 20 minutes without requests.
// No dependencies; no token leaves this machine except to chatgpt.com.
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ID = 'commandcode-usage-codex';
const PORTS = [17893, 17894, 17895, 17896, 17897, 17898, 17899, 17900];
const DAEMON_FLAG = '--bridge-daemon';
const IDLE_MS = 20 * 60 * 1000;
const TOOL = {
  name: 'read_usage',
  description:
    'Read ChatGPT/Codex plan rate limits (5-hour and weekly windows, credits, reset credits) through MCode OpenAI Codex OAuth login, with a Codex CLI app-server fallback.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}
function toMs(value) {
  const n = finite(value);
  if (n === null || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n;
}
function windowLabel(minutes) {
  if (minutes === 300) return '5 小时窗口';
  if (minutes === 10080) return '每周窗口';
  if (minutes % 1440 === 0) return `${minutes / 1440} 天窗口`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时窗口`;
  return `${minutes} 分钟窗口`;
}
function windowId(minutes) {
  if (minutes === 300) return 'five-hour';
  if (minutes === 10080) return 'weekly';
  return `window-${minutes}`;
}
function pushWindow(list, input) {
  const used = finite(input.usedPercent);
  if (used === null) return;
  const minutes = finite(input.windowMinutes);
  const hasMinutes = minutes !== null && minutes > 0;
  list.push({
    id: hasMinutes ? windowId(minutes) : `window-${list.length + 1}`,
    label: hasMinutes ? windowLabel(minutes) : '限流窗口',
    usedPercent: Math.max(0, Math.min(100, used)),
    windowMinutes: hasMinutes ? minutes : null,
    resetsAt: toMs(input.resetsAt),
  });
}
function sortWindows(windows) {
  windows.sort((a, b) => (a.windowMinutes ?? 0) - (b.windowMinutes ?? 0));
  return windows;
}

function mcodeDataDirs() {
  const dirs = [];
  for (const key of ['MINIMAX_DATA_DIR', 'MCODE_DATA_DIR', 'MINIMAX_CODE_DATA_DIR']) {
    const value = process.env[key];
    if (value) dirs.push(value);
  }
  dirs.push(join(homedir(), '.minimax'));
  return dirs;
}

function readMCodeOAuth() {
  for (const dir of mcodeDataDirs()) {
    let root;
    try {
      root = JSON.parse(readFileSync(join(dir, 'codex-auth.json'), 'utf8'));
    } catch {
      continue;
    }
    let entry = root && typeof root === 'object' ? root['openai-codex'] : null;
    if (!entry || typeof entry !== 'object') {
      const values = root && typeof root === 'object' ? Object.values(root) : [];
      entry = values.find((v) => v && typeof v === 'object' && v.type === 'oauth' && typeof v.access === 'string') ?? null;
    }
    if (!entry || entry.type !== 'oauth' || typeof entry.access !== 'string' || entry.access === '') continue;
    const rawExpires = entry.expires;
    const expires =
      typeof rawExpires === 'number'
        ? rawExpires < 1e12
          ? rawExpires * 1000
          : rawExpires
        : Date.parse(String(rawExpires ?? ''));
    if (Number.isFinite(expires) && expires <= Date.now() + 15000) {
      throw new Error('MCode 的 OpenAI Codex 登录已过期，请先在 MCode 里使用一次 OpenAI Codex 刷新登录');
    }
    return {
      access: entry.access,
      accountId: typeof entry.accountId === 'string' ? entry.accountId : '',
    };
  }
  throw new Error('没有找到 MCode 的 OpenAI Codex OAuth 登录（codex-auth.json）');
}

function normalizeWham(json) {
  const windows = [];
  const rate = json && typeof json === 'object' ? json.rate_limit : null;
  for (const key of ['primary_window', 'secondary_window']) {
    const w = rate && typeof rate === 'object' ? rate[key] : null;
    if (!w || typeof w !== 'object') continue;
    const seconds = finite(w.limit_window_seconds);
    pushWindow(windows, {
      usedPercent: w.used_percent,
      windowMinutes: seconds !== null && seconds > 0 ? seconds / 60 : null,
      resetsAt: w.reset_at,
    });
  }
  sortWindows(windows);
  const c = json && typeof json === 'object' ? json.credits : null;
  const credits =
    c && typeof c === 'object'
      ? {
          hasCredits: c.has_credits === true,
          unlimited: c.unlimited === true,
          balance: c.balance === undefined || c.balance === null ? null : String(c.balance),
        }
      : null;
  const rc = json && typeof json === 'object' ? finite(json.rate_limit_reset_credits?.available_count) : null;
  return {
    fetchedAt: Date.now(),
    source: 'mcode-oauth',
    account: text(json?.email),
    planType: text(json?.plan_type),
    windows,
    credits,
    resetCredits: rc,
    warnings: [],
  };
}

async function readViaMCodeOAuth() {
  const cred = readMCodeOAuth();
  let res;
  try {
    res = await fetch('https://chatgpt.com/backend-api/wham/usage', {
      headers: {
        authorization: `Bearer ${cred.access}`,
        accept: 'application/json',
        'chatgpt-account-id': cred.accountId,
        'user-agent': 'codex_cli_rs/0.146.0',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw new Error(`wham/usage 请求失败：${error?.message || error}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`MCode 的 OpenAI Codex 登录被拒绝（HTTP ${res.status}）`);
  }
  if (!res.ok) throw new Error(`wham/usage 返回 HTTP ${res.status}`);
  let json;
  try {
    json = await res.json();
  } catch {
    throw new Error('wham/usage 返回的不是有效 JSON');
  }
  const snapshot = normalizeWham(json);
  if (snapshot.windows.length === 0) throw new Error('wham/usage 没有返回限流窗口');
  return snapshot;
}

function normalizeAppServer(result) {
  const rl = result && typeof result === 'object' ? result.rateLimits : null;
  if (!rl || typeof rl !== 'object') throw new Error('Codex app-server 没有返回 rateLimits');
  const windows = [];
  for (const key of ['primary', 'secondary']) {
    const w = rl[key];
    if (!w || typeof w !== 'object') continue;
    pushWindow(windows, {
      usedPercent: w.usedPercent,
      windowMinutes: w.windowDurationMins,
      resetsAt: w.resetsAt,
    });
  }
  sortWindows(windows);
  if (windows.length === 0) throw new Error('Codex app-server 没有返回限流窗口');
  const c = rl.credits;
  const credits =
    c && typeof c === 'object'
      ? {
          hasCredits: c.hasCredits === true,
          unlimited: c.unlimited === true,
          balance: c.balance === undefined || c.balance === null ? null : String(c.balance),
        }
      : null;
  const rc = result && typeof result === 'object' ? finite(result.rateLimitResetCredits?.availableCount) : null;
  return {
    fetchedAt: Date.now(),
    source: 'codex-app-server',
    account: '',
    planType: text(rl.planType),
    windows,
    credits,
    resetCredits: rc,
    warnings: [],
  };
}

function readViaAppServer() {
  return new Promise((resolve, reject) => {
    const bin = process.env.CODEX_USAGE_CODEX_BIN || (process.platform === 'win32' ? 'codex.cmd' : 'codex');
    let child;
    try {
      child = spawn(bin, ['app-server', '--stdio'], {
        shell: process.platform === 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      reject(new Error(`无法启动 Codex CLI：${error?.message || error}`));
      return;
    }
    let settled = false;
    let timer = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      try {
        child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
      if (error) reject(error);
      else resolve(value);
    };
    timer = setTimeout(() => finish(new Error('Codex app-server 响应超时')), 12000);
    child.on('error', (error) => finish(new Error(`无法启动 Codex CLI：${error?.message || error}`)));
    child.on('exit', (code) => {
      if (!settled) finish(new Error(`Codex app-server 提前退出（code ${code}）`));
    });
    const send = (obj) => {
      try {
        child.stdin.write(JSON.stringify(obj) + '\n');
      } catch (error) {
        finish(error);
      }
    };
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id === 1) {
        send({ jsonrpc: '2.0', method: 'initialized', params: {} });
        send({ id: 2, method: 'account/rateLimits/read', params: {} });
        return;
      }
      if (msg.id === 2) {
        if (msg.error) {
          finish(new Error(`Codex app-server 返回错误：${msg.error.message || 'unknown'}`));
          return;
        }
        try {
          finish(null, normalizeAppServer(msg.result));
        } catch (error) {
          finish(error);
        }
      }
    });
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'commandcode-usage', version: '0.3.0' }, capabilities: { experimentalApi: false } },
    });
  });
}

async function readCodexSnapshot() {
  let primaryError = null;
  try {
    return await readViaMCodeOAuth();
  } catch (error) {
    primaryError = error;
  }
  try {
    const snapshot = await readViaAppServer();
    snapshot.warnings.push(`MCode OAuth 读取失败：${primaryError?.message || primaryError}；已改用本机 Codex CLI`);
    return snapshot;
  } catch (fallbackError) {
    throw new Error(
      `MCode OAuth：${primaryError?.message || primaryError}；Codex CLI 回退：${fallbackError?.message || fallbackError}`,
    );
  }
}

let inflight = null;
async function readEnvelope() {
  if (inflight !== null) return inflight;
  const p = readCodexSnapshot()
    .then((snapshot) => ({ app: APP_ID, ok: true, snapshot }))
    .catch((error) => ({ app: APP_ID, ok: false, error: String(error?.message || error) }))
    .finally(() => {
      if (inflight === p) inflight = null;
    });
  inflight = p;
  return p;
}

let lastActivity = Date.now();

function startBridge() {
  const server = createServer(async (req, res) => {
    lastActivity = Date.now();
    const path = (req.url || '').split('?')[0];
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.end(JSON.stringify({ app: APP_ID, ok: false, error: 'method not allowed' }));
      return;
    }
    if (path === '/health') {
      res.end(JSON.stringify({ app: APP_ID, ok: true }));
      return;
    }
    if (path === '/codex-usage') {
      const envelope = await readEnvelope();
      res.end(JSON.stringify(envelope));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ app: APP_ID, ok: false, error: 'not found' }));
  });
  let index = 0;
  const tryListen = () => {
    if (index >= PORTS.length) {
      console.error('[commandcode-usage] no free loopback port for the Codex bridge');
      return;
    }
    const port = PORTS[index++];
    server.once('error', (error) => {
      if (error && error.code === 'EADDRINUSE') {
        tryListen();
        return;
      }
      console.error('[commandcode-usage] bridge error:', error?.message || error);
    });
    server.listen(port, '127.0.0.1');
  };
  tryListen();
}

function answer(method, params) {
  if (method === 'initialize') {
    return {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'commandcode-usage', version: '0.3.0' },
    };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: [TOOL] };
  if (method === 'tools/call') {
    if (params?.name !== TOOL.name) {
      return { content: [{ type: 'text', text: `Unknown tool ${params?.name}` }], isError: true };
    }
    return readEnvelope().then((envelope) => ({
      content: [{ type: 'text', text: JSON.stringify(envelope) }],
      ...(envelope.ok === true ? {} : { isError: true }),
    }));
  }
  return undefined;
}

async function bridgeAlive() {
  for (const port of PORTS) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
      if (!res.ok) continue;
      const json = await res.json().catch(() => null);
      if (json && json.app === APP_ID && json.ok === true) return true;
    } catch {
      // No bridge on this port; try the next one.
    }
  }
  return false;
}

async function ensureBridgeDaemon() {
  if (await bridgeAlive()) return;
  try {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), DAEMON_FLAG], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    // The MCP tool still works in-process even if the daemon cannot be started.
  }
}

if (process.argv.includes(DAEMON_FLAG)) {
  // Detached bridge daemon: survives the parent MCP connection closing and
  // exits on its own after IDLE_MS without requests.
  if (await bridgeAlive()) {
    process.exit(0);
  }
  startBridge();
  setInterval(() => {
    if (Date.now() - lastActivity > IDLE_MS) process.exit(0);
  }, 60_000);
} else {
  await ensureBridgeDaemon();
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params } = parsed;
    if (id === undefined) return;
    Promise.resolve()
      .then(() => answer(method, params))
      .then((result) => {
        const reply =
          result === undefined
            ? { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } }
            : { jsonrpc: '2.0', id, result };
        process.stdout.write(JSON.stringify(reply) + '\n');
      })
      .catch((error) => {
        process.stdout.write(
          JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message: String(error?.message || error) } }) + '\n',
        );
      });
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
