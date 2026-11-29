/**
 * seq 来源存在性 + 摘句核对回归（2026-11-29）。
 *
 * 单元部分全部注入假 readRange，不读真实会话日志；最后一条接线测试
 * 用临时 DSH_HOME 造一份日志，验证 appendPage 的默认路径。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { MAX_QUOTE, parseSeqSource, verifySource } from '../lib/source-verify.js'
import { MAX_SPAN, readSeqRange } from '../lib/seqread.js'
import { makeRecord } from '../lib/records.js'
import { buildTools } from '../lib/tools/register.js'

/** 假 readRange：记录调用参数，返回给定结果（或按参数现算）。 */
function fakeRead(result) {
  const calls = []
  const readRange = (options) => {
    calls.push(options)
    return typeof result === 'function' ? result(options) : result
  }
  return { readRange, calls }
}

test('parseSeqSource：认 seq 区间与会话后缀，不认别的来源', () => {
  assert.deepEqual(parseSeqSource('seq 123-456'), { from: 123, to: 456, session: '' })
  assert.deepEqual(parseSeqSource('seq 123-456 · 会话 sess-a1'), { from: 123, to: 456, session: 'sess-a1' })
  assert.deepEqual(parseSeqSource('seq 12 – 34'), { from: 12, to: 34, session: '' })
  assert.deepEqual(parseSeqSource('seq 7'), { from: 7, to: 7, session: '' })
  assert.equal(parseSeqSource('file docs/x.md:3'), null)
  assert.equal(parseSeqSource('无 seq：自由文本'), null)
})

test('seq 存在 + 摘句命中（空白折叠后）→ ok / both', () => {
  const { readRange, calls } = fakeRead({
    status: 'ok',
    session: 'sess-a',
    events: 2,
    text: '[seq 123] 第一行\n第二行 内容',
    truncated: false,
  })
  const out = verifySource({ source: 'seq 123-125', quote: '第一行   第二行', session: 'sess-a', readRange })
  assert.equal(out.status, 'ok')
  assert.equal(out.checked, 'both')
  assert.equal(out.session, 'sess-a')
  assert.equal(calls.length, 1)
  // maxChars: 0 让取回层不要用 8000 字截断来判摘句
  assert.deepEqual(calls[0], { from: 123, to: 125, session: 'sess-a', maxChars: 0 })
})

test('seq 存在但摘句不在原文里 → rejected', () => {
  const { readRange } = fakeRead({ status: 'ok', session: 'sess-a', text: '[seq 1] 别的话' })
  const out = verifySource({ source: 'seq 1-3', quote: '这句话原文没有', session: 'sess-a', readRange })
  assert.equal(out.status, 'rejected')
  assert.match(out.reason, /摘句不在原文里/)
  assert.match(out.reason, /seq 1-3/)
  assert.match(out.reason, /sess-a/)
})

test('自动会话找不到日志 → skipped 告警；区间为空 → rejected，两种 reason 能区分', () => {
  const notFound = fakeRead({ status: 'not_found', reason: '没找到会话 sess-a 的日志' })
  const missing = verifySource({ source: 'seq 1-2', session: 'sess-a', readRange: notFound.readRange })
  assert.equal(missing.status, 'skipped')
  assert.match(missing.warning, /未核对/)
  assert.match(missing.warning, /seq 1-2/)
  assert.match(missing.warning, /sess-a/)

  const empty = fakeRead({ status: 'empty', reason: '这个区间里没有事件' })
  const blank = verifySource({ source: 'seq 1-2', session: 'sess-a', readRange: empty.readRange })
  assert.equal(blank.status, 'rejected')
  assert.match(blank.reason, /没有事件/)
  assert.notEqual(missing.warning, blank.reason)
})

test('自动会话读日志抛错 → skipped 告警；显式会话抛错 → rejected', () => {
  const boom = () => {
    throw new Error('会话日志坏了')
  }
  const auto = verifySource({ source: 'seq 1-2', session: 'sess-a', readRange: boom })
  assert.equal(auto.status, 'skipped')
  assert.match(auto.warning, /会话日志坏了/)
  const explicit = verifySource({ source: 'seq 1-2 · 会话 sess-a', session: 'sess-other', readRange: boom })
  assert.equal(explicit.status, 'rejected')
  assert.match(explicit.reason, /会话日志坏了/)
})

test('没有会话 id → skipped + warning，且不去读日志', () => {
  const { readRange, calls } = fakeRead({ status: 'ok', text: '不该被读到' })
  const out = verifySource({ source: 'seq 1-2', readRange })
  assert.equal(out.status, 'skipped')
  assert.match(out.warning, /没有会话 id/)
  assert.match(out.warning, /未核对/)
  assert.equal(calls.length, 0)
})

test('file / tool / journal 来源 → skipped，不调用 readRange', () => {
  for (const source of ['file docs/x.md:3', 'tool mem_status @ 2026-11-29T00:00:00Z', 'journal 2026-11-29']) {
    const { readRange, calls } = fakeRead({ status: 'ok', text: '不该被读到' })
    const out = verifySource({ source, session: 'sess-a', readRange })
    assert.equal(out.status, 'skipped', source)
    assert.equal(out.warning, undefined, source)
    assert.equal(calls.length, 0, source)
  }
})

test('区间超过 MAX_SPAN → skipped + warning，不误判为 seq 不存在', () => {
  const { readRange, calls } = fakeRead({ status: 'ok', text: '不该被读到' })
  const out = verifySource({ source: `seq 1-${MAX_SPAN + 2}`, session: 'sess-a', readRange })
  assert.equal(out.status, 'skipped')
  assert.match(out.warning, /区间过大/)
  assert.match(out.warning, /未核对/)
  assert.equal(calls.length, 0)

  // 注入的 readRange 自己报取回上限（没有走上面的预检）时，也不能当 rejected
  const injected = verifySource({
    source: 'seq 1-2',
    session: 'sess-a',
    readRange: () => ({ status: 'rejected', reason: `区间太大了（最多 ${MAX_SPAN} 条），缩小 from/to` }),
  })
  assert.equal(injected.status, 'skipped')
  assert.match(injected.warning, /区间过大/)
})

test('读回文本被截断时摘句找不到 → skipped（不判「不在」）', () => {
  const { readRange } = fakeRead({ status: 'ok', session: 'sess-a', text: '[seq 1] 短文本', truncated: true })
  const out = verifySource({ source: 'seq 1-2', quote: '落在截断点后面的摘句', session: 'sess-a', readRange })
  assert.equal(out.status, 'skipped')
  assert.match(out.warning, /截断/)
  assert.match(out.warning, /未核对/)

  // 区间里第一条就超过上限、一行都放不下时，取回层也会报 empty；同样不能误拒
  const emptyButTruncated = verifySource({
    source: 'seq 1-2',
    session: 'sess-a',
    readRange: () => ({ status: 'empty', reason: '这个区间里没有事件', truncated: true }),
  })
  assert.equal(emptyButTruncated.status, 'skipped')
  assert.match(emptyButTruncated.warning, /未核对/)
})

test('quote 超长 → rejected；空白 quote 当没给 → ok / exists', () => {
  const { readRange, calls } = fakeRead({ status: 'ok', session: 'sess-a', text: '[seq 1] 正文' })
  const over = verifySource({ source: 'seq 1-2', quote: '长'.repeat(MAX_QUOTE + 1), session: 'sess-a', readRange })
  assert.equal(over.status, 'rejected')
  assert.match(over.reason, /摘句最多 300 字/)
  assert.equal(calls.length, 0)

  const blank = verifySource({ source: 'seq 1-2', quote: '  \n\t ', session: 'sess-a', readRange })
  assert.equal(blank.status, 'ok')
  assert.equal(blank.checked, 'exists')
  assert.equal(calls.length, 1)
})

test('appendPage：agent 没有会话时照常写页，返回带未核对 warning', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-seq-nosession-'))
  try {
    const store = new Store(root, {})
    store.ensureHome()
    const out = store.appendPage('projects/no-session.md', '正文', 'seq 1-2')
    assert.equal(out.status, 'ok')
    assert.match(String(out.warning), /未核对/)
    assert.equal(existsSync(path.join(root, 'projects/no-session.md')), true)
    assert.equal(store.records()[0].session, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('writeSystemPage：系统页即使给假 seq 也照常写，不带核对 warning', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-seq-system-'))
  try {
    const store = new Store(root, {})
    store.ensureHome()
    store.activeSession = 'sess-does-not-exist'
    const out = store.writeSystemPage('projects/system.md', '系统正文', 'seq 9999999-10000000')
    assert.equal(out.status, 'ok')
    assert.equal(out.warning, undefined)
    assert.equal(existsSync(path.join(root, 'projects/system.md')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('appendPage：有会话时用默认 readRange 核对，记录带 session', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'fm-seq-home-'))
  const root = mkdtempSync(path.join(tmpdir(), 'fm-seq-root-'))
  const oldHome = process.env.DSH_HOME
  try {
    const sessionDir = path.join(home, 'sessions', 'ws', 'sess-abc')
    mkdirSync(sessionDir, { recursive: true })
    const longTail = `${'长'.repeat(9000)}长原文结尾标记`
    writeFileSync(path.join(sessionDir, 'session.v4.jsonl'), [
      JSON.stringify({ seq: 5, type: 'user/message', data: { content: '原文在这里：今天聊了 seq 校验' } }),
      JSON.stringify({ seq: 6, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '收到，继续' }] } } }),
      JSON.stringify({ seq: 7, type: 'user/message', data: { content: longTail } }),
    ].join('\n') + '\n', 'utf8')
    process.env.DSH_HOME = home

    const store = new Store(root, {})
    store.ensureHome()
    store.activeSession = 'sess-abc'
    const out = store.appendPage('projects/verified.md', '正文', 'seq 5-6', undefined, '原文在这里')
    assert.equal(out.status, 'ok')
    assert.equal(out.warning, undefined)
    const record = store.records()[0]
    assert.equal(record.session, 'sess-abc')
    assert.equal(store.checkRecords().invalid.includes(record.id), false)

    // 来源自带会话时，即使 store.activeSession 是空的也能核对
    const oldActive = store.activeSession
    store.activeSession = ''
    const embedded = store.appendPage('projects/embedded-session.md', '正文', 'seq 5-6 · 会话 sess-abc', undefined, '原文在这里')
    assert.equal(embedded.status, 'ok')
    assert.equal(store.records().find((item) => item.page === 'projects/embedded-session.md').session, 'sess-abc')
    store.activeSession = oldActive

    // 默认 8000 字上限会截在摘句之前；maxChars: 0 要能读到完整区间
    const capped = readSeqRange({ from: 7, to: 7, session: 'sess-abc' })
    assert.equal(capped.truncated, true)
    assert.equal(capped.text.includes('长原文结尾标记'), false)
    const full = readSeqRange({ from: 7, to: 7, session: 'sess-abc', maxChars: 0 })
    assert.equal(full.truncated, false)
    assert.match(full.text, /长原文结尾标记/)
    const longQuote = store.appendPage('projects/long-quote.md', '正文', 'seq 7-7', undefined, '长原文结尾标记')
    assert.equal(longQuote.status, 'ok')

    const bad = store.appendPage('projects/bad-quote.md', '正文', 'seq 5-6', undefined, '原文里没有这句')
    assert.equal(bad.status, 'rejected')
    assert.match(bad.reason, /摘句不在原文里/)
    assert.equal(existsSync(path.join(root, 'projects/bad-quote.md')), false)
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    rmSync(home, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('mem_page schema 收 quote（≤300）并透传给 appendPage', async () => {
  const calls = []
  const tools = buildTools({
    store: {
      appendPage: (...args) => {
        calls.push(args)
        return { status: 'ok' }
      },
    },
    settings: { mood: false, harvest: false },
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
  const page = tools.find((tool) => tool.name === 'mem_page')
  assert.ok(page)
  assert.equal(page.parameters.properties.quote.type, 'string')
  assert.equal(page.parameters.properties.quote.maxLength, 300)
  assert.match(page.parameters.properties.quote.description, /可选：原文摘句/)
  const result = await page.execute({ page: 'projects/x.md', text: '正文', source: 'seq 1-2', quote: '摘句' })
  assert.equal(JSON.parse(result.text).status, 'ok')
  assert.deepEqual(calls, [['projects/x.md', '正文', 'seq 1-2', undefined, '摘句']])
})

test('makeRecord：session 有就存、没有就 null，老记录缺字段不算 invalid', () => {
  assert.equal(makeRecord({ page: 'projects/a.md', heading: '[2026-11-29] a', session: 'sess-a' }).session, 'sess-a')
  assert.equal(makeRecord({ page: 'projects/a.md', heading: '[2026-11-29] b' }).session, null)
})

test('区间有事件但无可读文本：存在性通过，摘句跳过', () => {
  const { readRange } = fakeRead({ status: 'no_text', session: 'sess-a', events: 2, text: '', truncated: false })
  const exists = verifySource({ source: 'seq 10-11', session: 'sess-a', readRange })
  assert.equal(exists.status, 'ok')
  assert.equal(exists.checked, 'exists')
  const quoted = verifySource({ source: 'seq 10-11', quote: '任意摘句', session: 'sess-a', readRange })
  assert.equal(quoted.status, 'skipped')
  assert.match(quoted.warning, /没有可读文本/)
})

test('seq 起止反了：拒绝，不静默夹成单点', () => {
  const { readRange, calls } = fakeRead({ status: 'ok', text: 'x' })
  const out = verifySource({ source: 'seq 500-100', session: 'sess-a', readRange })
  assert.equal(out.status, 'rejected')
  assert.match(out.reason, /起止反了/)
  assert.equal(calls.length, 0)
})

test('找不到会话：显式会话拒绝，自动会话只告警', () => {
  const explicit = verifySource({ source: 'seq 1-2 · 会话 sess-nope', session: 'sess-a', readRange: () => ({ status: 'not_found' }) })
  assert.equal(explicit.status, 'rejected')
  assert.match(explicit.reason, /找不到/)
  const automatic = verifySource({ source: 'seq 1-2', session: 'sess-nope', readRange: () => ({ status: 'not_found' }) })
  assert.equal(automatic.status, 'skipped')
  assert.match(automatic.warning, /未核对/)
})

test('readSeqRange：事件都在但无文本，返回 no_text 而不是 empty', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'fm-seq-notext-'))
  const oldHome = process.env.DSH_HOME
  try {
    const dir = path.join(home, 'sessions', 'ws', 'session-abc12345')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'session.v4.jsonl'), [
      JSON.stringify({ seq: 10, type: 'turn/start', data: {} }),
      JSON.stringify({ seq: 11, type: 'step/start', data: {} }),
    ].join('\n') + '\n', 'utf8')
    process.env.DSH_HOME = home
    const out = readSeqRange({ from: 10, to: 11, session: 'abc12345' })
    assert.equal(out.status, 'no_text')
    assert.equal(out.events, 2)
    assert.equal(out.chars, 0)
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    rmSync(home, { recursive: true, force: true })
  }
})

test('findSessionFile：短前缀必须唯一，歧义不猜', async () => {
  const { findSessionFile } = await import('../lib/seqread.js')
  const home = mkdtempSync(path.join(tmpdir(), 'fm-seq-match-'))
  const oldHome = process.env.DSH_HOME
  try {
    for (const id of ['session-aaaa1111', 'session-aaaa2222']) {
      const dir = path.join(home, 'sessions', 'ws', id)
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'session.v4.jsonl'), '', 'utf8')
    }
    process.env.DSH_HOME = home
    assert.notEqual(findSessionFile('aaaa1111'), '')
    assert.equal(findSessionFile('aaaa'), '')
    assert.equal(findSessionFile('session-aaaa1111'), findSessionFile('aaaa1111'))
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    rmSync(home, { recursive: true, force: true })
  }
})
