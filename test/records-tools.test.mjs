/** 记录工具的注册面（2026-11-29）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTools } from '../lib/tools/register.js'

test('mem_records / mem_audit 注册，且 source 不再允许省略', () => {
  const tools = buildTools({
    store: {},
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
  const names = tools.map((tool) => tool.name)
  assert.ok(names.includes('mem_records'))
  assert.ok(names.includes('mem_audit'))
  assert.ok(names.includes('mem_lifecycle'))
  const page = tools.find((tool) => tool.name === 'mem_page')
  assert.ok(page)
  assert.deepEqual(page.parameters.required.sort(), ['page', 'source', 'text'])
})
