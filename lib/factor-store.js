/**
 * Persistence for calibrated factor weights.
 *
 * Weights live next to the ledger (`factors.json`) so a test that points
 * `DSH_STOCK_TRACKER_LEDGER` at a temporary directory is isolated from the
 * user's real calibration, and so the whole state of the plug-in is one folder.
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DEFAULT_LEDGER_PATH } from './ledger.js'

/** Calibration older than this is stale: fall back to equal weights. */
export const CALIBRATION_MAX_AGE_MS = 30 * 24 * 3600 * 1000

export function ledgerFilePath() {
  return process.env.DSH_STOCK_TRACKER_LEDGER ?? DEFAULT_LEDGER_PATH
}

export function factorsPath() {
  return join(dirname(ledgerFilePath()), 'factors.json')
}

/**
 * Read the saved calibration.
 * @returns {Promise<null | {computed_at: string, horizon: number, windows: number, sample: number, factors: object, weights: object}>}
 */
export async function loadCalibration() {
  let raw
  try {
    raw = await readFile(factorsPath(), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  try {
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

/** @param {object} result output of `calibrate()` */
export async function saveCalibration(result) {
  const file = factorsPath()
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  const payload = {
    version: 1,
    computed_at: result.computed_at,
    horizon: result.horizon,
    windows: result.windows,
    sample: result.sample,
    factors: result.factors,
    weights: result.weights,
  }
  await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  await rename(temporary, file)
  return payload
}

/** True when the calibration is missing, malformed, or older than the window. */
export function isStale(calibration, now = Date.now()) {
  if (calibration === null || calibration === undefined) return true
  const stamp = Date.parse(calibration.computed_at ?? '')
  if (!Number.isFinite(stamp)) return true
  return now - stamp > CALIBRATION_MAX_AGE_MS
}

/**
 * Weights for scoring, plus where they came from so the report can say it.
 * @returns {Promise<{weights: object, source: 'calibrated'|'equal'|'stale', computed_at: string|null}>}
 */
export async function weightsFor(now = Date.now()) {
  const calibration = await loadCalibration()
  if (calibration === null) return { weights: {}, source: 'equal', computed_at: null }
  if (isStale(calibration, now)) {
    return { weights: {}, source: 'stale', computed_at: calibration.computed_at ?? null }
  }
  return {
    weights: calibration.weights ?? {},
    source: 'calibrated',
    computed_at: calibration.computed_at ?? null,
  }
}
