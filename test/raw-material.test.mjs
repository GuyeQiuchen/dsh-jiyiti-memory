/** 原话页作为整理原料（2026-12-03）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../app.js'
import { runRawPages } from '../lib/raw-pages.js'
import { collectRawMaterial, groupRawMaterial } from '../lib/raw-material.js'
import { draftConsolidation, draftMarkdown } from '../lib/engine/tidy.js'
import { buildWorklist } from '../lib/consolidate.js'
import { pendingDrafts } from '../lib/drafts.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-raw-material-'))
  const store = new Store(root, {})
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

async function writeTwoTurns(store, sessionId) {
  const session = { id: sessionId, snapshotEvents: () => [...turnEvents(1, '原话第一轮', '回答一'), ...turnEvents(2, '原话第二轮', '回答二')] }
  await runRawPages({ store, session, event: { data: { turn: 1 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
  await runRawPages({ store, session, event: { data: { turn: 2 } }, config: { rawPageTargetChars: 1, rawPageMaxTurns: 1 }, mode: 'on' })
  store.activeSession = sessionId
}

test('原话页只取当前会话，并按日期 + turn 归组', async () => {
  const { store, cleanup } = fresh()
  try {
    await writeTwoTurns(store, 'session-main-12345678')
    await writeTwoTurns(store, 'session-branch-87654321')
    store.activeSession = 'session-main-12345678'
    const material = collectRawMaterial(store)
    assert.equal(material.length, 2)
    assert.ok(material.every((item) => item.page.includes('/12345678/')))
    const groups = groupRawMaterial(material)
    assert.equal(groups.length, 1)
    assert.equal(groups[0].count, 2)
    assert.equal(groups[0].origin, 'raw')
    assert.match(groups[0].body, /turn 1/)
    assert.match(groups[0].body, /原话第二轮/)
  } finally {
    cleanup()
  }
})

test('整理草案 D 段带原话素材；只有原话也能落草案', async () => {
  const { store, cleanup } = fresh()
  try {
    await writeTwoTurns(store, 'session-main-12345678')
    const material = collectRawMaterial(store)
    const rawDrafts = groupRawMaterial(material)
    const result = draftConsolidation({ entries: [], pages: [], rawDrafts })
    const markdown = draftMarkdown(result)
    assert.match(markdown, /## D\. 原话素材/)
    assert.match(markdown, /原话 \d{4}-\d{2}-\d{2} turn 1-2/)
    assert.match(markdown, /seq 12-13/)
    assert.match(markdown, /seq 22-23/)
    const created = store.generateConsolidationDraft()
    assert.equal(created.created, true)
    assert.equal(pendingDrafts(store.root).length, 1)
  } finally {
    cleanup()
  }
})

test('工作单不把原话页算成未进索引，但会单独列出', async () => {
  const { store, cleanup } = fresh()
  try {
    await writeTwoTurns(store, 'session-main-12345678')
    const work = buildWorklist(store.root)
    assert.equal(work.rawPages.length, 2)
    assert.equal(work.unindexed.some((page) => page.startsWith('journal/raw/')), false)
    assert.ok(work.hints.some((hint) => hint.includes('原话页 2 个')))
  } finally {
    cleanup()
  }
})
