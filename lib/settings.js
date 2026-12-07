/**
 * Host-side settings for dsh-stock-tracker.
 *
 * The user edits these through the Harness settings surface (or the plugin's
 * own `/api/dsh-stock-tracker/settings` route). The quote-source credential is
 * a `secret` field: it is persisted under `~/.dsh/stock-tracker/settings.json`
 * or read from a local environment variable, and it is never included in a
 * tool parameter, tool result, log line, or error message.
 *
 * @module dsh-stock-tracker/settings
 */
import z from 'schemastery';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const PROVIDERS = ['eastmoney', 'tushare'];

/** Composition-time schema. Also projected by the Host Config inspector. */
export const Config = z.object({
  provider: z.union(PROVIDERS).default('eastmoney')
    .description('行情源：eastmoney 免费公开接口；tushare 需要本机配置凭证'),
  tushareToken: z.string().role('secret').default('')
    .description('Tushare 凭证。只保存在本机 ~/.dsh/stock-tracker/settings.json，不会进入对话或工具返回值'),
  tushareTokenEnv: z.string().default('TUSHARE_TOKEN')
    .description('读取 Tushare 凭证的环境变量名（优先于设置文件里的明文值）'),
  maxCandidates: z.number().step(1).min(4).max(120).default(40)
    .description('每轮扫描最多逐只打分的候选数'),
  limit: z.number().step(1).min(1).max(30).default(20),
  /** How long a scan may reuse the slow per-stock block (bars/flows/announcements). */
  cacheTtlMs: z.number().step(60_000).min(0).max(3_600_000).default(600_000)
    .description('默认返回的候选条数'),
  timeoutMs: z.number().step(500).min(2000).max(30000).default(10000)
    .description('单次上游请求超时（毫秒），默认 10 秒'),
  /** 0 turns the page's auto refresh off; otherwise the interval in seconds. */
  autoRefreshSec: z.number().step(1).min(0).max(3600).default(10)
    .description('页面数显刷新间隔（秒），默认 10 秒；0 表示不自动刷新'),
});

const NUMERIC_LIMITS = {
  maxCandidates: [4, 120],
  limit: [1, 30],
  cacheTtlMs: [0, 3_600_000],
  timeoutMs: [2000, 30000],
  autoRefreshSec: [0, 3600],
};

function dshHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

export function settingsPath() {
  return process.env.DSH_STOCK_TRACKER_SETTINGS ?? join(dshHome(), 'stock-tracker', 'settings.json');
}

function readPersisted() {
  try {
    const path = settingsPath();
    if (!existsSync(path)) return {};
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function clampNumber(key, value, fallback) {
  const [min, max] = NUMERIC_LIMITS[key];
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function normalizeProvider(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const found = PROVIDERS.find((provider) => provider === value.trim().toLowerCase());
  return found ?? fallback;
}

function normalizeText(value, fallback, maxLength) {
  if (typeof value !== 'string') return fallback;
  const text = value.trim();
  if (text.length === 0) return fallback;
  return text.slice(0, maxLength);
}

/**
 * Resolve the effective settings: composition config < persisted file < env.
 * The resolved `token` is deliberately not enumerable so it cannot leak
 * through `JSON.stringify` of the settings object.
 */
export function resolveSettings(entryConfig = {}) {
  const entry = entryConfig !== null && typeof entryConfig === 'object' ? entryConfig : {};
  const persisted = readPersisted();
  const pick = (key) => (persisted[key] !== undefined ? persisted[key] : entry[key]);

  const provider = normalizeProvider(pick('provider'), 'eastmoney');
  const tokenEnv = normalizeText(pick('tushareTokenEnv'), 'TUSHARE_TOKEN', 80);
  const fromEnv = typeof process.env[tokenEnv] === 'string' ? process.env[tokenEnv].trim() : '';
  const fromFile = normalizeText(pick('tushareToken'), '', 400);
  const token = fromEnv.length > 0 ? fromEnv : fromFile;
  const tokenSource = fromEnv.length > 0 ? `env:${tokenEnv}` : token.length > 0 ? 'file' : 'none';

  const settings = {
    provider,
    tushareTokenEnv: tokenEnv,
    maxCandidates: clampNumber('maxCandidates', pick('maxCandidates'), 40),
    limit: clampNumber('limit', pick('limit'), 20),
    cacheTtlMs: clampNumber('cacheTtlMs', pick('cacheTtlMs'), 600_000),
    timeoutMs: clampNumber('timeoutMs', pick('timeoutMs'), 10000),
    autoRefreshSec: clampNumber('autoRefreshSec', pick('autoRefreshSec'), 10),
    tokenSource,
  };
  Object.defineProperty(settings, 'token', { value: token, enumerable: false });
  return settings;
}

/** Settings safe to hand to a UI, a log line, or a tool result: no credential. */
/**
 * Eastmoney needs no credential; Tushare does.
 * @param {object} settings
 * @returns {boolean}
 */
export function isQuoteSourceConfigured(settings = {}) {
  const provider = settings.provider === 'tushare' ? 'tushare' : 'eastmoney'
  if (provider === 'eastmoney') return true
  return typeof settings.token === 'string' && settings.token.trim() !== ''
}

export function publicSettings(settings) {
  return {
    provider: settings.provider,
    tushareTokenEnv: settings.tushareTokenEnv,
    tokenConfigured: settings.token.length > 0,
    tokenSource: settings.tokenSource,
    maxCandidates: settings.maxCandidates,
    limit: settings.limit,
    cacheTtlMs: settings.cacheTtlMs,
    timeoutMs: settings.timeoutMs,
    autoRefreshSec: settings.autoRefreshSec,
  };
}

/** Persist a user-submitted patch (whitelisted keys only) and return the result. */
export function saveSettings(patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('settings patch must be an object');
  }
  const next = readPersisted();
  if ('provider' in patch) {
    const provider = normalizeProvider(patch.provider, undefined);
    if (provider === undefined) throw new Error(`provider must be one of ${PROVIDERS.join(', ')}`);
    next.provider = provider;
  }
  if ('tushareToken' in patch) {
    if (typeof patch.tushareToken !== 'string') throw new Error('tushareToken must be a string');
    const token = patch.tushareToken.trim().slice(0, 400);
    if (token.length > 0) next.tushareToken = token;
    else delete next.tushareToken;
  }
  if ('tushareTokenEnv' in patch) {
    const name = normalizeText(patch.tushareTokenEnv, undefined, 80);
    if (name === undefined) throw new Error('tushareTokenEnv must be a non-empty string');
    next.tushareTokenEnv = name;
  }
  for (const key of Object.keys(NUMERIC_LIMITS)) {
    if (key in patch) next[key] = clampNumber(key, patch[key], resolveSettings({})[key]);
  }
  const path = settingsPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return resolveSettings({});
}
