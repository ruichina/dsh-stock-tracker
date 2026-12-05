/**
 * One-off maintenance: archive the current ledger state and reset it to empty.
 *
 * Run: node tools/clear-ledger.mjs
 * Backups land next to the ledger in `backup/testdata-<timestamp>/`, so the
 * cleared test data stays recoverable.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const root = join(homedir(), '.dsh', 'stock-tracker')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backupDir = join(root, 'backup', `testdata-${stamp}`)
mkdirSync(backupDir, { recursive: true })

const files = ['ledger.json', 'recommendations.json', 'scan-history.jsonl']
for (const name of files) {
  const from = join(root, name)
  if (existsSync(from)) {
    copyFileSync(from, join(backupDir, name))
    console.log(`archived ${name}`)
  }
}

const ledgerPath = join(root, 'ledger.json')
const ledger = existsSync(ledgerPath)
  ? JSON.parse(readFileSync(ledgerPath, 'utf8'))
  : { version: 1, positions: [], closed: [] }
const cleared = { positions: ledger.positions?.length ?? 0, closed: ledger.closed?.length ?? 0 }

ledger.version = ledger.version ?? 1
ledger.updated_at = new Date().toISOString()
ledger.positions = []
ledger.closed = []
writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`)

const recoPath = join(root, 'recommendations.json')
if (existsSync(recoPath)) {
  writeFileSync(recoPath, `${JSON.stringify({ version: 1, days: {} }, null, 2)}\n`)
}

const historyPath = join(root, 'scan-history.jsonl')
if (existsSync(historyPath)) writeFileSync(historyPath, '')

console.log(JSON.stringify({ backup: backupDir, cleared, root: dirname(ledgerPath) }, null, 2))
