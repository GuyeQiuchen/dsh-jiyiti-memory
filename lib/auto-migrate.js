/**
 * 自动补记录（2026-11-29）：加载时发现「页里有节、记录层没有」就补一次。
 *
 * 为什么放在加载而不是等人调工具：旧库换插件、或者从别的版本搬过来时，
 * 记录文件可能是空的；只给 mem_audit 看、不给自动修复，missing 会一直挂着。
 *
 * 边界：
 *   - 只在 missing > 0 时动；干净库不写 sidecar；
 *   - 只补 legacy 记录、清非内容页旧记录，不改页正文；
 *   - 不修 orphan / duplicate / invalid；
 *   - 扫描不完整就跳过，不猜。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** 加载时的自动迁移结果落在这里，方便事后核对；不占页、不进索引。 */
function statePath(root) {
  return path.join(root, '.fish-memory', 'auto-migrate.json')
}

function saveState(root, state) {
  try {
    mkdirSync(path.dirname(statePath(root)), { recursive: true })
    writeFileSync(statePath(root), JSON.stringify(state, null, 2), 'utf8')
  } catch {
    /* 状态文件写不出来不影响迁移本身 */
  }
}

/** 读最近一次自动迁移结果；没跑过返回 null。 */
export function readAutoMigrate(root) {
  try {
    const parsed = JSON.parse(readFileSync(statePath(root), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * 发现 missing 就补记录。默认落盘；dryRun 只给测试/诊断用。
 * @param store - Store 实例。
 * @param options - `{ dryRun?: boolean }`。
 * @returns 迁移结果；跳过时带 reason。
 */
export function autoMigrate(store, options = {}) {
  if (store === null || store === undefined ||
    typeof store.checkRecords !== 'function' ||
    typeof store.migrateRecords !== 'function') {
    return { status: 'skipped', reason: 'store unsupported' }
  }
  let audit
  try {
    audit = store.checkRecords()
  } catch (error) {
    return { status: 'skipped', reason: `audit failed: ${String(error?.message ?? error)}` }
  }
  if (audit.complete === false) return { status: 'skipped', reason: 'scan incomplete' }
  if (audit.missing.length === 0) return { status: 'skipped', reason: 'no missing' }

  const dryRun = options.dryRun === true
  let result
  try {
    result = store.migrateRecords({ dryRun })
  } catch (error) {
    return { status: 'error', reason: `migrate failed: ${String(error?.message ?? error)}`, beforeMissing: audit.missing.length }
  }
  const out = {
    status: result.skipped === true ? 'skipped' : 'ok',
    beforeMissing: audit.missing.length,
    ...result,
  }
  if (dryRun !== true) saveState(store.root, { at: new Date().toISOString(), ...out })
  return out
}
