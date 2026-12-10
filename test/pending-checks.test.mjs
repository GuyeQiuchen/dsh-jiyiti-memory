/**
 * 2026-12-04：压缩后「可能压丢的约束」不再顶进 boot 的 ⚠ 行，
 * 改成待核清单进整理工作单，由模型逐句判断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../app.js'
import { buildWorklist } from '../lib/consolidate.js'
import { bootTextSync } from '../lib/boot.js'

function makeStore(lost) {
  const root = mkdtempSync(path.join(tmpdir(), 'memory-pending-'))
  writeFileSync(path.join(root, 'log.md'), '## [2026-12-04] 甲\n乙\n')
  mkdirSync(path.join(root, '.fish-memory'), { recursive: true })
  writeFileSync(
    path.join(root, '.fish-memory', 'compaction-loss.json'),
    JSON.stringify({ at: new Date().toISOString(), lost }),
  )
  return new Store(root, {})
}

const LOST = [
  { text: '凡引述过去必须带坐标', seqs: [84230], count: 1 },
  { text: '第2条能做到以后让旧会话一直不崩吗', seqs: [429], count: 1 },
]

test('boot 不再念「可能压丢的约束」', () => {
  const store = makeStore(LOST)
  const boot = bootTextSync(store)
  assert.equal(/可能压丢/.test(boot), false, '这行不该再进 boot')
})

test('待核清单进整理工作单', () => {
  const store = makeStore(LOST)
  const work = buildWorklist(store.root, { days: 7 })
  assert.equal(work.pendingChecks.length, 2)
  assert.equal(work.pendingChecks[0].text, '凡引述过去必须带坐标')
  assert.deepEqual(work.pendingChecks[1].seqs, [429])
  assert.ok(work.hints.some((h) => h.includes('待核')), '提示里要说清是规则猜的')
})

test('没有待核时不出噪音', () => {
  const store = makeStore([])
  const work = buildWorklist(store.root, { days: 7 })
  assert.equal(work.pendingChecks.length, 0)
  assert.equal(work.hints.some((h) => h.includes('待核')), false)
})
