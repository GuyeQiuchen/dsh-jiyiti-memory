/**
 * 内容重叠候选 + 生命周期审计（2026-11-29）。
 *
 * 这里只测「确定的重叠行」和「引用断裂」：不碰语义判断，也不改任何状态。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { appendRecord, makeRecord, writeRecords } from '../lib/records.js'
import { findConflicts } from '../lib/conflicts.js'
import { buildTools } from '../lib/tools/register.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-conflicts-'))
  const store = new Store(root, {})
  store.ensureHome()
  return { root, store }
}

/** 往页里追加一节，并落一条对应记录；返回记录，方便拿 id。 */
function addSection(root, { page, heading, lines, status = 'active', createdAt = '2026-11-01T00:00:00.000Z', validTo = null }) {
  const full = path.join(root, page)
  mkdirSync(path.dirname(full), { recursive: true })
  appendFileSync(full, `## ${heading}\n${lines.join('\n')}\n`, 'utf8')
  const record = makeRecord({ page, heading, status, createdAt, source: 'seq 1-2', sourceKind: 'seq' })
  if (validTo !== null) record.validTo = validTo
  appendRecord(root, record)
  return record
}

/** 只建页、不建记录；测试「记录找不到节」用。 */
function writePage(root, rel, text) {
  const full = path.join(root, rel)
  mkdirSync(path.dirname(full), { recursive: true })
  writeFileSync(full, text, 'utf8')
}

const SHARED_A = '旧结论：这条判断在两边一字不差地出现'
const SHARED_B = '第二行也完全相同，用来凑够两条共享行'
const OLD_ONLY = '只有旧页才有的补充，让两节行数相同'
const NEW_ONLY = '只有新页才有的补充，让两节行数相同'

test('两页各两行完全相同 → 报一对，shared=2，suggested 旧→新', () => {
  const { root, store } = fresh()
  const oldRecord = addSection(root, {
    page: 'projects/old.md',
    heading: '[2026-11-01] 旧结论',
    lines: [SHARED_A, SHARED_B, OLD_ONLY],
    createdAt: '2026-11-01T00:00:00.000Z',
  })
  const newRecord = addSection(root, {
    page: 'projects/new.md',
    heading: '[2026-11-02] 新结论',
    lines: [SHARED_B, SHARED_A, NEW_ONLY],
    createdAt: '2026-11-02T00:00:00.000Z',
  })

  const out = findConflicts(store)
  assert.equal(out.total, 1)
  assert.equal(out.pairs.length, 1)
  const pair = out.pairs[0]
  assert.equal(pair.shared, 2)
  assert.equal(pair.similarity, 0.67)
  assert.equal(pair.samples.length, 2)
  assert.deepEqual(new Set(pair.samples), new Set([SHARED_A, SHARED_B]))
  assert.deepEqual(pair.suggested, { old: oldRecord.id, new: newRecord.id })
  assert.deepEqual(new Set([pair.a.page, pair.b.page]), new Set(['projects/old.md', 'projects/new.md']))
})

test('只共享一行 / 共享的是短行、标题、来源行 → 不报；minShared=1 才报', () => {
  const { root, store } = fresh()
  addSection(root, {
    page: 'projects/one-a.md',
    heading: '[2026-11-01] A',
    lines: ['只有这一条长句完全相同，没有第二条'],
  })
  addSection(root, {
    page: 'projects/one-b.md',
    heading: '[2026-11-01] B',
    lines: ['只有这一条长句完全相同，没有第二条'],
  })
  // 这一对只剩短行、标题、引用行和分隔线；全部应在切行时丢掉。
  addSection(root, {
    page: 'projects/filter-a.md',
    heading: '[2026-11-01] A',
    lines: ['短', '> 来源：这条长句完全相同但它是引用行', '### 这条长标题完全相同但它是标题行', '---'],
  })
  addSection(root, {
    page: 'projects/filter-b.md',
    heading: '[2026-11-01] B',
    lines: ['短', '> 来源：这条长句完全相同但它是引用行', '### 这条长标题完全相同但它是标题行', '---'],
  })

  const strict = findConflicts(store)
  assert.equal(strict.total, 0)
  assert.deepEqual(strict.pairs, [])

  // 下限降到 1 时，只有「一条长句」的那对能进；过滤后空节仍然不参与。
  const loose = findConflicts(store, { minShared: 1 })
  assert.equal(loose.total, 1)
  assert.equal(loose.pairs[0].shared, 1)
})

test('archived / superseded / expired 记录不参与', () => {
  const { root, store } = fresh()
  addSection(root, {
    page: 'projects/live.md',
    heading: '[2026-11-01] 还活着',
    lines: [SHARED_A, SHARED_B],
    status: 'active',
  })
  for (const status of ['archived', 'superseded', 'expired']) {
    addSection(root, {
      page: `projects/${status}.md`,
      heading: `[2026-11-01] ${status}`,
      lines: [SHARED_A, SHARED_B],
      status,
    })
  }
  const out = findConflicts(store)
  assert.equal(out.total, 0)
  assert.deepEqual(out.pairs, [])
})

test('同一页两节重叠也能报', () => {
  const { root, store } = fresh()
  const first = addSection(root, {
    page: 'projects/same.md',
    heading: '[2026-11-01] 第一节',
    lines: [SHARED_A, SHARED_B],
  })
  const second = addSection(root, {
    page: 'projects/same.md',
    heading: '[2026-11-02] 第二节',
    lines: [SHARED_A, SHARED_B],
  })
  const out = findConflicts(store)
  assert.equal(out.total, 1)
  const pair = out.pairs[0]
  assert.equal(pair.a.page, 'projects/same.md')
  assert.equal(pair.b.page, 'projects/same.md')
  assert.deepEqual(new Set([pair.a.id, pair.b.id]), new Set([first.id, second.id]))
})

test('limit 生效，total 是截断前的候选数', () => {
  const { root, store } = fresh()
  for (const name of ['a', 'b', 'c', 'd']) {
    addSection(root, {
      page: `projects/${name}.md`,
      heading: `[2026-11-01] ${name}`,
      lines: [SHARED_A, SHARED_B, OLD_ONLY],
    })
  }
  const limited = findConflicts(store, { limit: 2 })
  assert.equal(limited.total, 6)
  assert.equal(limited.pairs.length, 2)
  const all = findConflicts(store, { limit: 50 })
  assert.equal(all.total, 6)
  assert.equal(all.pairs.length, 6)
})

test('checkRecords：expiredActive 与 dangling 四类分支', () => {
  const { root, store } = fresh()
  const make = (heading, patch = {}) => ({ ...makeRecord({ page: 'projects/life.md', heading }), ...patch })
  const expired = make('[2026-11-01] active 但到期', { validTo: '2020-01-01' })
  const legacyExpired = make('[2026-11-01] legacy 但到期', { status: 'legacy', validTo: '2020-01-01' })
  const missingSupersedes = make('[2026-11-01] supersedes 指向缺失', { supersedes: ['mem_000000000000'] })
  const missingSupersededBy = make('[2026-11-01] supersededBy 指向缺失', { supersededBy: 'mem_000000000001' })
  const wrongStatus = make('[2026-11-01] 状态不是 superseded', { supersededBy: missingSupersedes.id })
  const noSupersededBy = make('[2026-11-01] superseded 但缺字段', { status: 'superseded' })
  writeRecords(root, [expired, legacyExpired, missingSupersedes, missingSupersededBy, wrongStatus, noSupersededBy])

  const audit = store.checkRecords()
  assert.deepEqual(audit.expiredActive.map((item) => item.id), [expired.id, legacyExpired.id])
  assert.equal(audit.expiredActive[0].validTo, '2020-01-01')
  assert.deepEqual(audit.lifecycle, { expiredActive: 2, dangling: 4 })

  const reasons = new Map(audit.dangling.map((item) => [item.id, item.reason]))
  assert.match(reasons.get(missingSupersedes.id), /supersedes.*不存在/)
  assert.match(reasons.get(missingSupersededBy.id), /supersededBy.*不存在/)
  assert.match(reasons.get(wrongStatus.id), /状态是 active/)
  assert.match(reasons.get(noSupersededBy.id), /没有 supersededBy/)
})

test('legacy 正常记录没有 supersededBy 也不误报', () => {
  const { root, store } = fresh()
  writeRecords(root, [
    makeRecord({ page: 'projects/ok.md', heading: '[2026-11-01] 新结论' }),
    makeRecord({ page: 'projects/ok.md', heading: '[2026-11-01] 旧结论', status: 'legacy', validFrom: null }),
  ])
  const audit = store.checkRecords()
  assert.deepEqual(audit.expiredActive, [])
  assert.deepEqual(audit.dangling, [])
  assert.deepEqual(audit.lifecycle, { expiredActive: 0, dangling: 0 })
})

test('页读不到 / 记录找不到节 → 跳过，不报错', () => {
  const { root, store } = fresh()
  writePage(root, 'projects/other.md', '## [2026-11-01] 另一个节\n这一行只属于另一个节，长度足够\n')
  writeRecords(root, [
    makeRecord({ page: 'projects/not-exist.md', heading: '[2026-11-01] 不存在的页' }),
    makeRecord({ page: 'projects/other.md', heading: '[2026-11-01] 不存在的节' }),
  ])
  assert.deepEqual(findConflicts(store), { total: 0, pairs: [] })

  // Store.read 自己吞错误；这里用会抛的假 store 覆盖 catch 分支。
  const throwing = { root, read: () => { throw new Error('denied') } }
  assert.deepEqual(findConflicts(throwing), { total: 0, pairs: [] })
})


test('mem_conflicts / mem_audit 工具输出计数和样例', async () => {
  const { root, store } = fresh()
  addSection(root, {
    page: 'projects/tool-a.md',
    heading: '[2026-11-01] 甲',
    lines: [SHARED_A, SHARED_B],
  })
  addSection(root, {
    page: 'projects/tool-b.md',
    heading: '[2026-11-01] 乙',
    lines: [SHARED_A, SHARED_B],
  })
  appendRecord(root, { ...makeRecord({ page: 'projects/tool-c.md', heading: '[2026-11-01] 过期未标' }), validTo: '2020-01-01' })
  appendRecord(root, { ...makeRecord({ page: 'projects/tool-d.md', heading: '[2026-11-01] 缺 supersededBy' }), status: 'superseded' })

  const tools = buildTools({
    store,
    settings: { mood: false, harvest: false, consolidate: false, diary: false },
  })
  const conflictsTool = tools.find((tool) => tool.name === 'mem_conflicts')
  const auditTool = tools.find((tool) => tool.name === 'mem_audit')
  assert.ok(conflictsTool)
  assert.ok(auditTool)
  assert.equal(conflictsTool.parameters.properties.limit.maximum, 50)
  assert.equal(conflictsTool.parameters.properties.minShared.maximum, 10)

  const conflicts = JSON.parse((await conflictsTool.execute({ limit: 1 })).text)
  assert.equal(conflicts.status, 'ok')
  assert.equal(conflicts.total, 1)
  assert.equal(conflicts.pairs.length, 1)
  assert.equal(conflicts.pairs[0].shared, 2)

  const audit = JSON.parse((await auditTool.execute({})).text)
  assert.equal(audit.status, 'ok')
  assert.equal(audit.expiredActive, 1)
  assert.equal(audit.dangling, 1)
  assert.equal(audit.samples.expiredActive.length, 1)
  assert.equal(audit.samples.dangling.length, 1)
})
