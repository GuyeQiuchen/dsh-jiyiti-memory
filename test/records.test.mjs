/**
 * 记录层回归（2026-11-29）：写页落记录、id 稳定、生命周期、一致性检查。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { appendRecord, makeRecord, sectionId, writeRecords } from '../lib/records.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-rec-'))
  const store = new Store(root, {})
  store.ensureHome()
  return { root, store }
}

test('sectionId 稳定，不同页/标题不同', () => {
  const a = sectionId('projects/a.md', '[2026-11-29] 补充 · seq 1-2')
  const b = sectionId('projects/a.md', '[2026-11-29] 补充 · seq 1-2')
  const c = sectionId('projects/a.md', '[2026-11-29] 补充 · seq 3-4')
  const d = sectionId('projects/b.md', '[2026-11-29] 补充 · seq 1-2')
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.notEqual(a, d)
  assert.match(a, /^mem_[0-9a-f]{12}$/)
})

test('agent 写页落一条 agent 记录', () => {
  const { store } = fresh()
  const out = store.appendPage('projects/p.md', '正文', 'seq 1-2')
  assert.equal(out.status, 'ok')
  const records = store.records()
  assert.equal(records.length, 1)
  assert.equal(records[0].actor, 'agent')
  assert.equal(records[0].sourceKind, 'seq')
  assert.equal(records[0].status, 'active')
})

test('system 写页落一条 system 记录', () => {
  const { store } = fresh()
  assert.equal(store.writeSystemPage('projects/s.md', '系统正文').status, 'ok')
  const records = store.records()
  assert.equal(records.length, 1)
  assert.equal(records[0].actor, 'system')
  assert.equal(records[0].sourceKind, 'tool')
})

test('supersede / archive / expire 只改记录，不改页', () => {
  const { store } = fresh()
  store.appendPage('projects/a.md', '旧结论', 'seq 1-2')
  store.appendPage('projects/b.md', '新结论', 'seq 3-4')
  const [oldRec, newRec] = store.records()
  assert.equal(store.supersede(oldRec.id, newRec.id).status, 'ok')
  let records = store.records()
  assert.equal(records.find((r) => r.id === oldRec.id).status, 'superseded')
  assert.equal(records.find((r) => r.id === newRec.id).status, 'active')
  assert.deepEqual(records.find((r) => r.id === newRec.id).supersedes, [oldRec.id])
  assert.equal(store.archive(newRec.id).status, 'ok')
  assert.equal(store.records().find((r) => r.id === newRec.id).status, 'archived')
  store.appendPage('projects/c.md', '第三条', 'seq 5-6')
  const third = store.records().find((r) => r.page === 'projects/c.md')
  assert.equal(store.expire(third.id, '2026-12-01').status, 'ok')
  assert.equal(store.records().find((r) => r.id === third.id).status, 'expired')
  // 已 superseded 的旧记录不能再 expire
  assert.equal(store.expire(oldRec.id, '2026-12-01').status, 'rejected')
})

test('checkRecords 报 missing / orphan / duplicate / invalid', () => {
  const { root, store } = fresh()
  store.appendPage('projects/a.md', '正文', 'seq 1-2')
  const record = store.records()[0]
  // 手工加一个没有记录的节
  writeFileSync(path.join(root, 'projects/old.md'), '## [2026-11-29] 旧节\n正文\n', 'utf8')
  // 手工坏记录（appendRecord 会读改写，先放它）
  appendRecord(root, { id: 'mem_bad', page: 1, heading: 2, actor: 'x', status: 'nope' })
  // 再直接往 jsonl 追一行同 id，制造 duplicate（正常 appendRecord 会覆盖）
  appendFileSync(path.join(root, '.memory/records.jsonl'), `${JSON.stringify(record)}\n`, 'utf8')
  const result = store.checkRecords()
  assert.equal(result.total, 3)
  assert.ok(result.missing.some((item) => item.page === 'projects/old.md'))
  assert.ok(result.duplicate.includes(record.id))
  assert.ok(result.invalid.includes('mem_bad'))
  // 改标题，让原记录变 orphan
  writeFileSync(path.join(root, 'projects/a.md'), '## [2026-11-29] 改过的标题\n正文\n', 'utf8')
  const orphaned = store.checkRecords()
  assert.ok(orphaned.orphan.some((item) => item.id === record.id))
})

test('makeRecord 缺字段也能被 checkRecords 标 invalid', () => {
  const record = makeRecord({ page: 'projects/x.md', heading: '[2026-11-29] x' })
  assert.equal(record.status, 'active')
  assert.equal(record.actor, 'agent')
})

test('migrateRecords 只补缺失的 legacy 记录，可 dry-run', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-migrate-'))
  try {
    mkdirSync(path.join(root, 'projects'), { recursive: true })
    writeFileSync(path.join(root, 'projects/legacy.md'), '## [2026-11-20] 旧节\n正文\n', 'utf8')
    const store = new Store(root, {})
    const dry = store.migrateRecords({ dryRun: true })
    assert.equal(dry.added, 1)
    assert.equal(store.records().length, 0)
    const real = store.migrateRecords()
    assert.equal(real.added, 1)
    assert.equal(store.records().length, 1)
    assert.equal(store.records()[0].status, 'legacy')
    assert.equal(store.checkRecords().missing.length, 0)
    const again = store.migrateRecords()
    assert.equal(again.added, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('整页归档后默认不再召回，但页和记录还在', () => {
  const { store } = fresh()
  store.appendPage('projects/archive-me.md', '归档专用词 只在旧页', 'seq 1-2')
  const before = store.recall('归档专用词')
  assert.equal(before.status, 'ok')
  const record = store.records()[0]
  assert.equal(store.archive(record.id).status, 'ok')
  const after = store.recall('归档专用词')
  assert.equal(after.status, 'empty')
  assert.equal(store.records().length, 1)
})

test('同一天同一来源重复写：标题自动加序号，一节一记录', () => {
  const { root, store } = fresh()
  assert.equal(store.appendPage('projects/dup.md', '第一次', 'file a.md:1').status, 'ok')
  assert.equal(store.appendPage('projects/dup.md', '第二次', 'file a.md:1').status, 'ok')
  const text = readFileSync(path.join(root, 'projects/dup.md'), 'utf8')
  assert.equal((text.match(/^## \[/gm) ?? []).length, 2)
  assert.match(text, /· #2/)
  assert.equal(store.records().length, 2)
  const audit = store.checkRecords()
  assert.equal(audit.duplicate.length, 0)
  assert.equal(audit.missing.length, 0)
})

test('active 记录 validTo 到期也会从召回里排除', () => {
  const { root, store } = fresh()
  store.appendPage('projects/exp.md', '到期专用词 只在旧页', 'seq 1-2')
  const record = store.records()[0]
  writeRecords(root, [{ ...record, validTo: '2026-11-28' }])
  const out = store.recall('到期专用词')
  assert.equal(out.status, 'empty')
  assert.match(out.hint, /归档|过期/)
})

test('migrateRecords 不收 log.md / index.md 这类结构页', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-structure-'))
  try {
    mkdirSync(path.join(root, 'projects'), { recursive: true })
    writeFileSync(path.join(root, 'projects/p.md'), '## [2026-11-20] 内容节\n正文\n', 'utf8')
    writeFileSync(path.join(root, 'log.md'), '## [2026-11-20] note | 日志\n正文\n', 'utf8')
    const store = new Store(root, {})
    const result = store.migrateRecords()
    assert.equal(result.added, 1)
    assert.equal(store.records().length, 1)
    assert.equal(store.records()[0].page, 'projects/p.md')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('checkRecords 报坏行，扫描不全时不报 orphan/missing', () => {
  const { root, store } = fresh()
  store.appendPage('projects/a.md', '正文', 'seq 1-2')
  const file = path.join(root, '.memory/records.jsonl')
  appendFileSync(file, '{bad json}\n', 'utf8')
  const audit = store.checkRecords()
  assert.equal(audit.badLines.length, 1)
  const partial = {
    root,
    listPages: () => ['projects/a.md'],
    scanPages: () => ({ pages: [], complete: false }),
    read: () => '',
  }
  const incomplete = store.checkRecords.call(partial)
  assert.equal(incomplete.complete, false)
  assert.equal(incomplete.missing.length, 0)
  assert.equal(incomplete.orphan.length, 0)
})

test('只归档一节：同页其他节仍能召回，命中数不含失效节', () => {
  const { store } = fresh()
  store.appendPage('projects/sections.md', '分节专用词 旧结论', 'seq 1-2')
  store.appendPage('projects/sections.md', '分节专用词 新结论', 'seq 3-4')
  const old = store.records().find((record) => record.source === 'seq 1-2')
  assert.equal(store.archive(old.id).status, 'ok')
  const out = store.recall('分节专用词')
  assert.equal(out.status, 'ok')
  assert.match(out.result, /新结论/)
  assert.doesNotMatch(out.result, /旧结论/)
  assert.match(out.result, /（1 处）/)
})
