/**
 * Test-only module hook: makes the bare specifier `schemastery` resolvable
 * while a plugin runs from the workspace instead of from the profile.
 *
 * The Host installs `schemastery` next to the profile's `node_modules`, so an
 * installed copy of this plugin resolves it natively. A workspace checkout has
 * no such dependency, so the tests point the specifier at the profile's own
 * copy through a resolve hook — no package is added to the plugin manifest.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

/** Finds the profile's copy of schemastery, or null when none is installed. */
export function findSchemastery() {
  const roots = [process.env.DSH_HOME, join(homedir(), '.dsh')].filter(Boolean)
  for (const root of roots) {
    const profiles = join(root, 'profiles')
    if (!existsSync(profiles)) continue
    for (const name of readdirSync(profiles)) {
      for (const entry of ['lib/index.js', 'lib/index.cjs', 'index.js', 'dist/index.js']) {
        const candidate = join(profiles, name, 'node_modules', 'schemastery', entry)
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return null
}

/**
 * Registers the resolve hook. Call it before importing any module that pulls
 * in `schemastery` (the settings module).
 */
export function installSchemasteryHook() {
  const target = findSchemastery()
  if (target === null) {
    throw new Error('测试需要 profile 里已安装的 schemastery，但没有找到；请先启动一次桌面应用')
  }
  const hookSource = `
export async function resolve(specifier, context, next) {
  if (specifier === 'schemastery') {
    return { url: ${JSON.stringify(pathToFileURL(target).href)}, shortCircuit: true }
  }
  return next(specifier, context)
}
`
  const hookPath = join(tmpdir(), `dsh-stock-tracker-schemastery-hook-${process.pid}.mjs`)
  writeFileSync(hookPath, hookSource, 'utf8')
  register(pathToFileURL(hookPath))
  return target
}
