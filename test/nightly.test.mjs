import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { isNightlyTriggerKind, markNightly, nightlyPrompt, planNightly, targetNight, turnTriggerKind } from '../lib/nightly.js'

function root() {
  return mkdtempSync(path.join(tmpdir(), 'memory-nightly-'))
}
function localTime(y, m, d, h, min = 0) {
  return new Date(y, m - 1, d, h, min, 0, 0).getTime()
}

test('targetNight：20:00 开始，概率线性升到午夜，早上不补做', () => {
  assert.equal(targetNight(localTime(2026, 12, 27, 19, 59)), null)
  assert.equal(targetNight(localTime(2026, 12, 27, 20, 0)).probability, 0)
  assert.equal(targetNight(localTime(2026, 12, 27, 20, 0)).date, '2026-12-27')
  assert.equal(targetNight(localTime(2026, 12, 27, 22, 0)).probability, 0.5)
  assert.ok(targetNight(localTime(2026, 12, 27, 23, 59)).probability > 0.99)
  assert.equal(targetNight(localTime(2026, 12, 28, 0, 1)), null)
  assert.equal(targetNight(localTime(2026, 12, 28, 11, 37)), null)
})

test('planNightly：20:00 概率为 0 时不追加', () => {
  const r = root()
  const plan = planNightly(r, {
    now: localTime(2026, 12, 27, 20, 0),
    config: { diary: true },
    readPage: () => '',
    tidyDueFn: () => ({ due: false }),
    pendingDraftsFn: () => [],
  })
  assert.equal(plan, null)
})

test('夜间来源白名单：普通用户和定时任务可以，其他来源不行', () => {
  assert.equal(isNightlyTriggerKind('user'), true)
  assert.equal(isNightlyTriggerKind('schedule'), true)
  assert.equal(isNightlyTriggerKind('dsh-jiyiti-memory'), false)
  assert.equal(isNightlyTriggerKind(''), false)
  const events = [
    { type: 'turn/start', data: { turn: 3 } },
    { type: 'user/message', data: { source: { kind: 'dsh-jiyiti-memory' } } },
    { type: 'turn/end', data: { turn: 3 } },
    { type: 'turn/start', data: { turn: 4 } },
    { type: 'user/message', data: { source: { kind: 'schedule' } } },
    { type: 'user/message', data: { source: { kind: 'user' } } },
  ]
  assert.equal(turnTriggerKind(events, 3), 'dsh-jiyiti-memory')
  assert.equal(turnTriggerKind(events, 4), 'schedule')
  assert.equal(turnTriggerKind(events, 5), null)
  assert.equal(turnTriggerKind([], 4), null)
})

test('planNightly：午夜后不再追加', () => {
  const r = root()
  const plan = planNightly(r, {
    now: localTime(2026, 12, 28, 0, 5),
    config: { diary: true },
    readPage: () => '',
    tidyDueFn: () => ({ due: false }),
    pendingDraftsFn: () => [],
  })
  assert.equal(plan, null)
  assert.equal(planNightly(r, {
    now: localTime(2026, 12, 28, 11, 37),
    config: { diary: true },
    readPage: () => '',
    tidyDueFn: () => ({ due: true }),
    pendingDraftsFn: () => [{ file: 'a.md' }],
  }), null)
})

test('planNightly：当天已经记过就不再追加', () => {
  const r = root()
  const plan = planNightly(r, {
    now: localTime(2026, 12, 27, 23, 55),
    config: { diary: true },
    readPage: () => '',
    tidyDueFn: () => ({ due: false }),
    pendingDraftsFn: () => [],
  })
  markNightly(r, plan, localTime(2026, 12, 27, 23, 55))
  const again = planNightly(r, {
    now: localTime(2026, 12, 27, 23, 59),
    config: { diary: true },
    readPage: () => '',
    tidyDueFn: () => ({ due: false }),
    pendingDraftsFn: () => [],
  })
  assert.equal(again, null)
})

test('planNightly：日记页已存在，但有待处理草案时仍只整理', () => {
  const r = root()
  const plan = planNightly(r, {
    now: localTime(2026, 12, 27, 22, 0),
    config: { diary: true },
    readPage: () => '# 昨天的日记\n\n已经写了。',
    tidyDueFn: () => ({ due: false }),
    pendingDraftsFn: () => [{ file: 'a.md' }],
  })
  assert.equal(plan?.diary, false)
  assert.equal(plan?.tidy, true)
})

test('夜间提示：先整理再写日记，完成后只说一句我写了日记', () => {
  const plan = { page: 'journal/2026-12-27.md', diary: true, tidy: true }
  const text = nightlyPrompt(plan)
  assert.match(text, /先整理/)
  assert.match(text, /整理完再写日记/)
  assert.match(text, /journal\/2026-12-27\.md/)
  assert.match(text, /mem_call\(action:"diary"\)/)
  assert.match(text, /完成后只回复一句「我写了日记」，不要多回复/)
  assert.doesNotMatch(text, /可以先跟主人说一句/)
})
