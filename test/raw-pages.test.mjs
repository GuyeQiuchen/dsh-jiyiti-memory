/** 原话页：分页、完整性、SQLite 节检索（2026-12-02）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../app.js'
import { packPages, renderPage, extractTurns, verifyPage, runRawPages } from '../lib/raw-pages.js'
import { openRawIndex, parseRawPage, searchText } from '../lib/raw-index.js'
import { hybridSearch } from '../lib/hybrid-search.js'
import { buildTools } from '../lib/tools/register.js'
import { appendRecord, makeRecord } from '../lib/records.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-raw-'))
  const store = new Store(root, { scope: 'user:default' })
  store.ensureHome()
  return { root, store, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

function turnEvents(turn, user, assistant) {
  return [
    { type: 'turn/start', seq: turn * 10 + 1, data: { turn } },
    { type: 'user/message', seq: turn * 10 + 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: user }] } },
    { type: 'assistant/message', seq: turn * 10 + 3, data: { turn, message: { content: [{ type: 'text', text: assistant }] } } },
    { type: 'turn/end', seq: turn * 10 + 4, data: { turn } },
  ]
}

test('中文切词：词 + 单字（2026-12-12 改）', () => {
  // 词表命中给整词，单字保覆盖；老版本只有二元组，单字查询会整片漏
  assert.equal(searchText('压缩阈值'), '压缩 阈值 压 缩 阈 值')
  assert.equal(searchText('压缩'), '压缩 压 缩')
  assert.equal(searchText('DSH 压缩'), '压缩 压 缩 dsh')
})

test('单字也进索引（查「溯」有 98 节，二元组时只有 4 节）', () => {
  assert.equal(searchText('溯那边'), '溯 那 边')
  assert.ok(searchText('溯').includes('溯'))
})

test('按轮分页：短对话尽量多装，最多 20 轮', () => {
  const turns = Array.from({ length: 25 }, (_, i) => ({ turn: i + 1, chars: 100, seqFrom: i * 10 + 1, seqTo: i * 10 + 2, blocks: [{ seq: i * 10 + 1, role: '用户', text: `第${i + 1}轮` }] }))
  const pages = packPages(turns, { maxChars: 6000, maxTurns: 20 })
  assert.equal(pages.length, 2)
  assert.equal(pages[0].turnCount, 20)
  assert.equal(pages[1].units.length, 5)
})

test('单轮超过上限：拆子节，不截断', () => {
  const text = '这是一段很长的回答。\n\n'.repeat(700)
  const turns = [{ turn: 7, chars: text.length, seqFrom: 70, seqTo: 71, blocks: [{ seq: 71, role: '助手', text }] }]
  const pages = packPages(turns, { maxChars: 6000, maxTurns: 20 })
  assert.ok(pages.length > 1)
  const all = pages.flatMap((page) => page.units).map((unit) => unit.blocks.map((block) => block.text).join('')).join('')
  assert.equal(all, text)
  assert.ok(pages.every((page) => page.chars <= 6000))
  const rendered = renderPage(pages[0], '2026-12-02')
  assert.match(rendered.text, /## turn 7（1\//)
})

test('写页 + 节索引：turn/seq 完整，中文两字能搜到轮次', async () => {
  const { root, store, cleanup } = fresh()
  try {
    const events = [
      ...turnEvents(1, '压缩阈值怎么定', '先看窗口，再决定触发线。'),
      ...turnEvents(2, '那 0.5 合适吗', '当前体感比 0.35 好。'),
    ]
    const session = { snapshotEvents: () => events }
    const first = await runRawPages({ store, session, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(first.status, 'ok')
    const second = await runRawPages({ store, session, event: { data: { turn: 2 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(second.status, 'ok')
    assert.equal(store.listPages().some((rel) => rel.startsWith('journal/raw/')), false)
    assert.equal(store.listRawPages().length, 2)
    store.rebuildIndex()
    assert.doesNotMatch(store.read('index.md'), /journal\/raw\//)
    const page1 = store.read(first.pages[0].page)
    assert.match(page1, /\[seq 12\] 用户：压缩阈值怎么定/)
    assert.match(page1, /\[seq 13\] 助手：先看窗口/)
    assert.equal(verifyPage(page1, { units: extUnits(events, 1) }), true)

    const index = await openRawIndex(root)
    assert.notEqual(index, null)
    try {
      const hits = index.search('压缩')
      assert.equal(hits.length, 1)
      assert.equal(hits[0].turnFrom, 1)
      assert.equal(hits[0].seqFrom, 12)
      assert.match(hits[0].snippet, /压缩/)
    } finally {
      index.close()
    }

    // 重建：从页面解析后仍能搜到同一节
    const pageText = store.read(first.pages[0].page)
    const sections = parseRawPage(first.pages[0].page, pageText)
    assert.equal(sections.length, 1)
    assert.equal(sections[0].turnFrom, 1)
  } finally {
    cleanup()
  }
})

function extUnits(events, turn) {
  const turns = extractTurns(events)
  const found = turns.find((item) => item.turn === turn)
  return [{ ...found, part: 1, parts: 1 }]
}


test('幂等与重启续写：同一轮不重复，shadow 不落页', async () => {
  const { root, store, cleanup } = fresh()
  try {
    const events = [...turnEvents(1, '第一轮', '回答一'), ...turnEvents(2, '第二轮', '回答二')]
    const session = { snapshotEvents: () => events }
    const first = await runRawPages({ store, session, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(first.status, 'ok')
    const again = await runRawPages({ store, session, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(again.status, 'empty')
    const pages = () => store.storage.listPages().filter((rel) => rel.startsWith('journal/raw/'))
    assert.equal(pages().length, 1)

    // 模拟重启：新 Store 读同一 state，继续写第二轮
    const store2 = new Store(root, { scope: 'user:default' })
    const second = await runRawPages({ store: store2, session, event: { data: { turn: 2 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(second.status, 'ok')
    assert.equal(pages().length, 2)
    assert.match(store2.read(second.pages[0].page), /第二轮/)
  } finally {
    cleanup()
  }

  const shadow = fresh()
  try {
    const events = turnEvents(1, '不该落页', '也不该落页')
    const out = await runRawPages({ store: shadow.store, session: { snapshotEvents: () => events }, event: { data: { turn: 1 } }, config: {}, mode: 'shadow' })
    assert.equal(out.status, 'shadow')
    assert.deepEqual(shadow.store.storage.listPages().filter((rel) => rel.startsWith('journal/raw/')), [])
  } finally {
    shadow.cleanup()
  }
})


test('索引可重建、同页可替换：旧节不残留', async () => {
  const { root, cleanup } = fresh()
  try {
    const index = await openRawIndex(root)
    try {
      const one = { id: 'a:turn 1', heading: 'turn 1', turnFrom: 1, turnTo: 1, seqFrom: 1, seqTo: 1, text: '[seq 1] 用户：压缩阈值', chars: 20 }
      index.indexPage('journal/raw/a.md', [one])
      assert.equal(index.search('压缩').length, 1)
      const two = { ...one, id: 'a:turn 1', text: '[seq 1] 用户：记忆整理', chars: 20 }
      index.indexPage('journal/raw/a.md', [two])
      assert.equal(index.search('压缩').length, 0)
      assert.equal(index.search('记忆').length, 1)
      const rebuilt = index.rebuild([{ page: 'journal/raw/a.md', sections: [two] }])
      assert.equal(rebuilt, 1)
      assert.equal(index.search('记忆').length, 1)
    } finally {
      index.close()
    }
  } finally {
    cleanup()
  }
})


test('mem_recall 融合知识页与原话节；raw_rebuild 仍可重建', async () => {
  const { store, cleanup } = fresh()
  try {
    const events = turnEvents(1, '压缩阈值怎么定', '先看窗口。')
    const session = { snapshotEvents: () => events }
    await runRawPages({ store, session, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    store.storage.write('projects/hybrid.md', '# hybrid\n\n压缩 知识页\n')
    const tools = buildTools({ store, settings: {} })
    const search = tools.find((tool) => tool.name === 'mem_recall')
    const rebuild = tools.find((tool) => tool.name === 'raw_rebuild')
    assert.ok(search)
    assert.ok(rebuild)
    const out = JSON.parse((await search.execute({ query: '压缩' })).text)
    assert.equal(out.status, 'ok')
    assert.match(out.result, /知识：projects\/hybrid\.md/)
    assert.match(out.result, /原话：turn 1/)
    assert.match(out.result, /seq 12-13/)
    const hybrid = await hybridSearch(store, '压缩', { limit: 4 })
    assert.equal(hybrid.items.some((item) => item.source === 'knowledge'), true)
    assert.equal(hybrid.items.some((item) => item.source === 'raw'), true)
    const rebuilt = JSON.parse((await rebuild.execute({})).text)
    assert.equal(rebuilt.status, 'ok')
    assert.equal(rebuilt.sections, 1)
  } finally {
    cleanup()
  }
})


test('原话检索默认 auto：当前会话优先，旧会话补位；current 只查当前，all 跨会话', async () => {
  const { store, cleanup } = fresh()
  try {
    const main = { id: 'session-main-12345678', snapshotEvents: () => turnEvents(1, '共同词 主会话原话', '主回答') }
    const branch = { id: 'session-branch-87654321', snapshotEvents: () => turnEvents(1, '共同词 分会话原话', '分支回答') }
    await runRawPages({ store, session: main, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    await runRawPages({ store, session: branch, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    store.activeSession = main.id
    const search = buildTools({ store, settings: {} }).find((tool) => tool.name === 'mem_recall')

    const auto = JSON.parse((await search.execute({ query: '共同词' })).text)
    assert.equal(auto.status, 'ok')
    assert.match(auto.result, /主会话原话/)
    assert.match(auto.result, /分会话原话/)
    assert.match(auto.result, /旧会话/)
    assert.ok(auto.result.indexOf('主会话原话') < auto.result.indexOf('分会话原话'), '当前会话应排在旧会话前面')
    assert.match(auto.result, /会话 12345678/)
    assert.match(auto.result, /会话 87654321/)

    const current = JSON.parse((await search.execute({ query: '共同词', sessions: 'current' })).text)
    assert.match(current.result, /主会话原话/)
    assert.doesNotMatch(current.result, /分会话原话/)

    store.config.maxRecallResults = 1
    const filled = JSON.parse((await search.execute({ query: '共同词' })).text)
    assert.match(filled.result, /主会话原话/)
    assert.doesNotMatch(filled.result, /分会话原话/, '当前会话已经填满结果时不该再补旧会话')
    store.config.maxRecallResults = 6

    const all = JSON.parse((await search.execute({ query: '共同词', sessions: 'all' })).text)
    assert.match(all.result, /主会话原话/)
    assert.match(all.result, /分会话原话/)
    assert.match(all.result, /会话 87654321/)
  } finally {
    cleanup()
  }
})


test('auto 补位时旧会话原话最多补 3 条', async () => {
  const { store, cleanup } = fresh()
  try {
    for (let i = 1; i <= 4; i += 1) {
      const session = { id: `session-branch-0000000${i}`, snapshotEvents: () => turnEvents(1, `共同词 分线${i}`, '回答') }
      await runRawPages({ store, session, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    }
    store.activeSession = 'session-main-99999999'
    const search = buildTools({ store, settings: {} }).find((tool) => tool.name === 'mem_recall')
    const auto = JSON.parse((await search.execute({ query: '共同词' })).text)
    assert.equal((auto.result.match(/## 原话：/g) ?? []).length, 3)
    assert.equal((auto.result.match(/旧会话/g) ?? []).length, 3)
  } finally {
    cleanup()
  }
})


test('auto 补位时知识页不适用旧会话原话的 3 条上限', async () => {
  const { store, cleanup } = fresh()
  try {
    const heading = '[2026-12-02] 补位结论'
    for (let i = 1; i <= 4; i += 1) {
      const page = `projects/branch-${i}.md`
      store.storage.write(page, `# branch-${i}\n\n## ${heading}\n共同词 知识${i}\n`)
      appendRecord(store.root, makeRecord({ page, heading, session: `session-branch-0000000${i}` }))
    }
    store.activeSession = 'session-main-99999999'
    const search = buildTools({ store, settings: {} }).find((tool) => tool.name === 'mem_recall')
    const auto = JSON.parse((await search.execute({ query: '共同词' })).text)
    assert.equal((auto.result.match(/## 知识：/g) ?? []).length, 4)
    assert.equal((auto.result.match(/旧会话/g) ?? []).length, 4)
  } finally {
    cleanup()
  }
})


test('知识页默认 auto：当前会话优先，旧会话补位；current 只查当前', async () => {
  const { store, cleanup } = fresh()
  try {
    const heading = '[2026-12-02] 共同结论'
    store.storage.write('projects/main.md', `# main\n\n## ${heading}\n共同词 主会话知识\n`)
    store.storage.write('projects/branch.md', `# branch\n\n## ${heading}\n共同词 分会话知识\n`)
    appendRecord(store.root, makeRecord({ page: 'projects/main.md', heading, session: 'session-main-12345678' }))
    appendRecord(store.root, makeRecord({ page: 'projects/branch.md', heading, session: 'session-branch-87654321' }))
    store.activeSession = 'session-main-12345678'
    const search = buildTools({ store, settings: {} }).find((tool) => tool.name === 'mem_recall')

    const auto = JSON.parse((await search.execute({ query: '共同词' })).text)
    assert.match(auto.result, /主会话知识/)
    assert.match(auto.result, /分会话知识/)
    assert.match(auto.result, /旧会话/)
    assert.ok(auto.result.indexOf('主会话知识') < auto.result.indexOf('分会话知识'), '当前会话应排在旧会话前面')

    const current = JSON.parse((await search.execute({ query: '共同词', sessions: 'current' })).text)
    assert.match(current.result, /主会话知识/)
    assert.doesNotMatch(current.result, /分会话知识/)

    const all = JSON.parse((await search.execute({ query: '共同词', sessions: 'all' })).text)
    assert.match(all.result, /主会话知识/)
    assert.match(all.result, /分会话知识/)
    assert.match(all.result, /会话 87654321/)
  } finally {
    cleanup()
  }
})


test('子会话不写页；不同会话用不同目录', async () => {
  const { store, cleanup } = fresh()
  try {
    const events = turnEvents(1, '主会话', '回答')
    const sub = await runRawPages({ store, session: { id: 'sub-1', header: { delegationDepth: 1 }, snapshotEvents: () => events }, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(sub.status, 'subagent')
    assert.deepEqual(store.listRawPages(), [])
    const out = await runRawPages({ store, session: { id: 'main-1', snapshotEvents: () => events }, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
    assert.equal(out.status, 'ok')
    assert.match(out.pages[0].page, /journal\/raw\/main-1\//)
  } finally {
    cleanup()
  }
})


test('原话页默认开启', () => {
  const { store, cleanup } = fresh()
  try {
    assert.equal(store.config.rawPageMode, 'on')
    assert.equal(store.config.rawPageMaxChars, 6000)
  } finally {
    cleanup()
  }
})


test('跨回合缓冲：攒到目标才成页，不是一轮一页', async () => {
  const { store, cleanup } = fresh()
  try {
    const events = []
    for (let turn = 1; turn <= 5; turn += 1) {
      events.push(...turnEvents(turn, 'u'.repeat(500), 'a'.repeat(600)))
    }
    const session = { snapshotEvents: () => events }
    const cfg = { rawPageTargetChars: 4500, rawPageMaxTurns: 20 }
    for (let turn = 1; turn <= 4; turn += 1) {
      const out = await runRawPages({ store, session, event: { data: { turn } }, config: cfg, mode: 'on' })
      assert.equal(out.status, 'buffered')
      assert.equal(store.listRawPages().length, 0)
    }
    const fifth = await runRawPages({ store, session, event: { data: { turn: 5 } }, config: cfg, mode: 'on' })
    assert.equal(fifth.status, 'ok')
    assert.equal(fifth.pages[0].turns >= 4, true)
    assert.equal(store.listRawPages().length, fifth.pages.length)
    assert.match(fifth.pages[0].page, /turn-1-/)
  } finally {
    cleanup()
  }
})
