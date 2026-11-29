/** 加载时自动补记录（2026-11-29）：旧库页在、记录空，不能一直报 missing。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { autoMigrate, readAutoMigrate } from '../lib/auto-migrate.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-auto-migrate-'))
  const store = new Store(root, {})
  store.ensureHome()
  return { root, store, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('加载时发现 missing 自动补 legacy，并落状态文件', () => {
  const { root, store, cleanup } = fresh()
  try {
    writeFileSync(path.join(root, 'projects', 'old.md'), '# old\n\n## [2026-11-29] 旧节\n正文\n', 'utf8')
    assert.equal(store.checkRecords().missing.length, 1)
    const result = autoMigrate(store)
    assert.equal(result.status, 'ok')
    assert.equal(result.beforeMissing, 1)
    assert.ok(result.added >= 1)
    assert.equal(store.checkRecords().missing.length, 0)
    const record = store.records().find((item) => item.page === 'projects/old.md')
    assert.ok(record)
    assert.equal(record.status, 'legacy')
    assert.equal(record.actor, 'system')
    const state = readAutoMigrate(root)
    assert.equal(state.beforeMissing, 1)
    assert.ok(state.added >= 1)
    assert.equal(JSON.parse(readFileSync(path.join(root, '.fish-memory', 'auto-migrate.json'), 'utf8')).beforeMissing, 1)
  } finally {
    cleanup()
  }
})

test('干净库不写 sidecar；已补过再跑直接跳过', () => {
  const { root, store, cleanup } = fresh()
  try {
    const first = autoMigrate(store)
    assert.equal(first.status, 'skipped')
    assert.equal(first.reason, 'no missing')
    writeFileSync(path.join(root, 'projects', 'old.md'), '# old\n\n## [2026-11-29] 旧节\n正文\n', 'utf8')
    assert.equal(autoMigrate(store).status, 'ok')
    const again = autoMigrate(store)
    assert.equal(again.status, 'skipped')
    assert.equal(again.reason, 'no missing')
  } finally {
    cleanup()
  }
})

test('dryRun 只算不写', () => {
  const { root, store, cleanup } = fresh()
  try {
    writeFileSync(path.join(root, 'projects', 'old.md'), '# old\n\n## [2026-11-29] 旧节\n正文\n', 'utf8')
    const result = autoMigrate(store, { dryRun: true })
    assert.equal(result.status, 'ok')
    assert.equal(result.dryRun, true)
    assert.ok(result.added >= 1)
    assert.equal(store.checkRecords().missing.length, 1)
  } finally {
    cleanup()
  }
})
