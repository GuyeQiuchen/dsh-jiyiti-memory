/**
 * 自动区间记忆回归（2026-11-29）：压缩后插件主动写页，不靠模型调 mem_page。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { today } from '../lib/day.js'
import {
  buildIntervalInput,
  normalizeIntervalOutput,
  parseIntervalOutput,
  runAutoInterval,
} from '../lib/auto-interval.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-auto-'))
  const store = new Store(root, { scope: 'user:default' })
  store.ensureHome()
  return { root, store, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const events = new Map([
  [1, { type: 'user/message', data: { content: [{ type: 'text', text: '把记忆体停在 1.1.1，不要再加交接单。' }] } }],
  [2, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '好，先做区间写页，鲫鱼不动。' }] } } }],
  [3, { type: 'tool/result', data: { message: { content: [{ type: 'text', text: '117 tests pass' }] } } }],
  [4, { type: 'user/message', data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '这段是注入，不该当主人原话' }] } }],
])

const session = {
  id: 'session-auto-test',
  requestHeader: () => ({ config: { provider: 'test-provider', model: 'test-model' } }),
  eventAt: (seq) => events.get(seq),
}

const event = {
  data: {
    summary: '这次压缩覆盖了记忆体收口与区间写页的决定。',
    shadowedSeqs: [1, 2, 3, 4],
  },
}

const config = {
  autoInterval: true,
  autoIntervalPage: 'journal/intervals',
  autoIntervalMaxChars: 8000,
  autoIntervalMaxOutputTokens: 500,
  autoIntervalTimeoutMs: 5000,
  scope: 'user:default',
}

const output = {
  title: '记忆体 1.1.1',
  summary: '先做区间写页，鲫鱼保持不动。',
  facts: [{ text: '117 项测试通过', seq: 3 }],
  decisions: [{ text: '先做区间写页，鲫鱼不动', seq: 2 }],
  open: [{ text: '还没重启加载', seq: 3 }],
}

const fakeLlm = (payload, calls = { count: 0 }) => ({
  stream: async function* () {
    calls.count += 1
    yield { type: 'text-delta', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }
    yield { type: 'finish', reason: 'stop' }
  },
})

test('压缩后自动写区间页：system 记录、seq 来源、页面带事实', async () => {
  const { store, cleanup } = fresh()
  try {
    const out = await runAutoInterval({ store, llm: fakeLlm(output), session, event, config })
    assert.equal(out.status, 'ok')
    assert.equal(out.mode, 'model')
    const page = `journal/intervals/${today()}.md`
    const text = store.read(page)
    assert.match(text, /自动整理/)
    assert.match(text, /117 项测试通过（seq 3）/)
    assert.match(text, /补充 · seq 1-4/)
    const records = store.records()
    assert.equal(records.length, 1)
    assert.equal(records[0].actor, 'system')
    assert.equal(records[0].sourceKind, 'seq')
    assert.equal(records[0].source, 'seq 1-4')
  } finally {
    cleanup()
  }
})

test('同一区间重复触发：不再调模型，也不重复写页', async () => {
  const { store, cleanup } = fresh()
  try {
    const calls = { count: 0 }
    const llm = fakeLlm(output, calls)
    assert.equal((await runAutoInterval({ store, llm, session, event, config })).status, 'ok')
    const again = await runAutoInterval({ store, llm, session, event, config })
    assert.equal(again.status, 'skipped')
    assert.equal(calls.count, 1)
    assert.equal(store.records().length, 1)
  } finally {
    cleanup()
  }
})

test('模型失败写 stub，区间不空白', async () => {
  const { store, cleanup } = fresh()
  try {
    const llm = {
      stream: async function* () {
        throw new Error('模型超时')
      },
    }
    const out = await runAutoInterval({ store, llm, session, event, config })
    assert.equal(out.status, 'ok')
    assert.equal(out.mode, 'stub')
    const text = store.read(`journal/intervals/${today()}.md`)
    assert.match(text, /自动整理未完成/)
    assert.match(text, /模型超时/)
    assert.match(text, /seq 1-4/)
  } finally {
    cleanup()
  }
})

test('关掉开关时不写页、不调模型', async () => {
  const { store, cleanup } = fresh()
  try {
    const calls = { count: 0 }
    const out = await runAutoInterval({ store, llm: fakeLlm(output, calls), session, event, config: { ...config, autoInterval: false } })
    assert.equal(out.status, 'disabled')
    assert.equal(calls.count, 0)
    assert.equal(store.records().length, 0)
  } finally {
    cleanup()
  }
})

test('区间输入跳过非 user 来源，主人原话优先', () => {
  const input = buildIntervalInput(session, [4, 3, 2, 1], { maxChars: 8000 })
  assert.equal(input.seqs.length, 3)
  assert.match(input.text, /把记忆体停在 1.1.1/)
  assert.doesNotMatch(input.text, /这段是注入/)
  assert.ok(input.text.indexOf('[seq 1]') < input.text.indexOf('[seq 3]'))
})

test('解析只认真实 JSON；越界 seq 和假摘句被丢掉', () => {
  assert.equal(parseIntervalOutput('前言 ```json\n{"summary":"x"}\n``` 后记').summary, 'x')
  assert.equal(parseIntervalOutput('不是 JSON'), null)

  const input = buildIntervalInput(session, [1, 2, 3], { maxChars: 8000 })
  const parsed = {
    summary: '有摘要',
    facts: [
      { text: '越界', seq: 999 },
      { text: '真摘句', seq: 1, quote: '把记忆体停在 1.1.1' },
      { text: '假摘句', seq: 1, quote: '这句话原文没有' },
    ],
  }
  const normalized = normalizeIntervalOutput(parsed, input)
  assert.ok(normalized)
  assert.deepEqual(normalized.facts.map((item) => item.text), ['真摘句'])
})
