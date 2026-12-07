/**
 * Minimal Tushare Pro client.
 *
 * Only the endpoints the scanner needs are implemented. The credential is
 * passed in by the caller (resolved from local settings) and is redacted from
 * every error message this module produces.
 *
 * @module dsh-stock-tracker/tushare
 */
const ENDPOINT = 'https://api.tushare.pro';

/** Map a 6 digit A-share code to a Tushare `ts_code`. */
export function toTsCode(code) {
  if (/^(600|601|603|605)/.test(code)) return `${code}.SH`;
  if (/^(000|001|002|003)/.test(code)) return `${code}.SZ`;
  if (/^(300|301)/.test(code)) return `${code}.SZ`;
  if (/^(688|689)/.test(code)) return `${code}.SH`;
  return `${code}.BJ`;
}

export class TushareError extends Error {
  constructor(message, { api = '', permission = false } = {}) {
    super(message);
    this.name = 'TushareError';
    this.code = 'TUSHARE_ERROR';
    this.api = api;
    this.permission = permission;
  }
}

function redact(text, token) {
  if (typeof text !== 'string') return '';
  if (typeof token === 'string' && token.length >= 6) return text.split(token).join('***');
  return text;
}

/**
 * @param {{ token: string, timeoutMs?: number, fetchImpl?: typeof fetch, endpoint?: string }} options
 */
export function createTushare(options) {
  const token = typeof options?.token === 'string' ? options.token : '';
  const timeoutMs = Number.isFinite(options?.timeoutMs) ? options.timeoutMs : 10000;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const endpoint = options?.endpoint ?? ENDPOINT;

  async function call(apiName, params, fields) {
    if (token.length === 0) {
      throw new TushareError('行情源 tushare 未配置凭证（设置里填写 tushareToken，或用 tushareTokenEnv 指定的环境变量）', { api: apiName });
    }
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ api_name: apiName, token, params, fields }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new TushareError(`tushare 请求 ${apiName} 失败（网络或超时）`, { api: apiName });
    }
    if (!response.ok) {
      throw new TushareError(`tushare 请求 ${apiName} 返回 HTTP ${response.status}`, { api: apiName });
    }
    const payload = await response.json().catch(() => null);
    if (payload === null || typeof payload !== 'object') {
      throw new TushareError(`tushare ${apiName} 返回了无法解析的响应`, { api: apiName });
    }
    if (payload.code !== 0) {
      const message = redact(String(payload.msg ?? 'unknown error'), token).slice(0, 200);
      const permission = /权限|积分|没有访问|permission/i.test(message);
      throw new TushareError(`tushare ${apiName}: ${message}`, { api: apiName, permission });
    }
    const fieldsOut = Array.isArray(payload.data?.fields) ? payload.data.fields : [];
    const items = Array.isArray(payload.data?.items) ? payload.data.items : [];
    return items.map((row) => Object.fromEntries(fieldsOut.map((field, index) => [field, row[index]])));
  }

  /** Daily bars, oldest first. */
  async function daily(code, bars = 60) {
    const rows = await call(
      'daily',
      { ts_code: toTsCode(code), limit: bars },
      ['trade_date', 'open', 'high', 'low', 'close', 'vol', 'amount'],
    );
    return rows
      .map((row) => ({
        date: String(row.trade_date),
        close: Number(row.close),
        amount: Number(row.amount) * 1000,
      }))
      .filter((row) => Number.isFinite(row.close))
      .sort((left, right) => left.date.localeCompare(right.date));
  }

  /** Daily main-capital flow (万元 → 元), oldest first. */
  async function moneyflow(code, bars = 6) {
    const rows = await call('moneyflow', { ts_code: toTsCode(code), limit: bars }, ['trade_date', 'net_mf_amount']);
    return rows
      .map((row) => ({ date: String(row.trade_date), netAmount: Number(row.net_mf_amount) * 10000 }))
      .filter((row) => Number.isFinite(row.netAmount))
      .sort((left, right) => left.date.localeCompare(right.date));
  }

  /** Latest financial indicator row. */
  async function finaIndicator(code) {
    const rows = await call('fina_indicator', { ts_code: toTsCode(code) }, ['end_date', 'roe', 'netprofit_yoy', 'or_yoy']);
    const latest = rows
      .filter((row) => row.end_date !== undefined && row.end_date !== null)
      .sort((left, right) => String(right.end_date).localeCompare(String(left.end_date)))[0];
    if (latest === undefined) return null;
    return {
      period: String(latest.end_date),
      revenueYoy: Number(latest.or_yoy),
      profitYoy: Number(latest.netprofit_yoy),
      roe: Number(latest.roe),
    };
  }

  /** Announcements since `startDate` (YYYYMMDD). */
  async function announcements(code, startDate) {
    const rows = await call('anns_d', { ts_code: toTsCode(code), start_date: startDate }, ['ann_date', 'title']);
    return rows
      .filter((row) => typeof row.title === 'string')
      .map((row) => ({ date: `${String(row.ann_date).slice(0, 4)}-${String(row.ann_date).slice(4, 6)}-${String(row.ann_date).slice(6, 8)}`, title: row.title }));
  }

  return { call, daily, moneyflow, finaIndicator, announcements, tokenless: token.length === 0 };
}
