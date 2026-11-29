/** 记录工具的注册面（2026-11-29）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { buildTools } from '../lib/tools/register.js'

const deps = (store) => ({
  store,
  settings: { mood: false, harvest: false, wake: false },
  harvest: () => ({}),
  shortSession: () => '',
  readSeqRange: () => ({}),
  readLive: () => [],
  parsePointer: () => null,
  checkPointer: () => ({}),
  moodLine: () => '',
  markTidy: () => {},
  markDiary: () => {},
  buildWorklist: () => ({}),
  diaryPageOf: () => 'journal/x.md',
  writeMood: () => {},
  writeMoodScores: () => {},
})

const callTool = async (tools, name, args = {}) => {
  const tool = tools.find((item) => item.name === name)
  assert.ok(tool, `缺工具 ${name}`)
  return JSON.parse((await tool.execute(args)).text)
}

test('mem_records / mem_audit / mem_migrate 注册，且 source 不再允许省略', () => {
  const tools = buildTools(deps({}))
  const names = tools.map((tool) => tool.name)
  assert.ok(names.includes('mem_records'))
  assert.ok(names.includes('mem_audit'))
  assert.ok(names.includes('mem_lifecycle'))
  assert.ok(names.includes('mem_migrate'))
  const page = tools.find((tool) => tool.name === 'mem_page')
  assert.ok(page)
  assert.deepEqual(page.parameters.required.sort(), ['page', 'source', 'text'])
})

test('mem_migrate 默认 dryRun；显式 false 才补 legacy 记录', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-migrate-'))
  const store = new Store(root, {})
  store.ensureHome()
  writeFileSync(path.join(root, 'projects', 'legacy.md'), '# legacy\n\n## [2026-11-29] 未登记\n正文\n', 'utf8')
  try {
    const tools = buildTools(deps(store))
    const dry = await callTool(tools, 'mem_migrate')
    assert.equal(dry.status, 'ok')
    assert.equal(dry.dryRun, true)
    assert.ok(dry.added >= 1)
    assert.equal(store.checkRecords().missing.length, 1)

    const applied = await callTool(tools, 'mem_migrate', { dryRun: false })
    assert.equal(applied.status, 'ok')
    assert.equal(applied.dryRun, false)
    assert.ok(applied.added >= 1)
    assert.equal(store.checkRecords().missing.length, 0)
    const record = store.records().find((item) => item.page === 'projects/legacy.md')
    assert.ok(record)
    assert.equal(record.status, 'legacy')
    assert.equal(record.actor, 'system')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
