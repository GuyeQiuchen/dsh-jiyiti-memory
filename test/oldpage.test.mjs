import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { oldPageLine } from '../lib/oldpage.js'

function fixture(ageDays) {
  const root = mkdtempSync(path.join(tmpdir(), 'oldpage-'))
  mkdirSync(path.join(root, 'pages'), { recursive: true })
  const file = path.join(root, 'pages', 'a.md')
  writeFileSync(file, '---\ntitle: A\n---\n\n正文\n', 'utf8')
  const now = Date.now()
  if (ageDays > 0) {
    const when = new Date(now - ageDays * 24 * 60 * 60 * 1000)
    utimesSync(file, when, when)
  }
  mkdirSync(path.join(root, '.fish-memory'), { recursive: true })
  writeFileSync(path.join(root, '.fish-memory', 'hits.json'), JSON.stringify({
    'pages/a.md': { count: 3, last: now - 20 * 24 * 60 * 60 * 1000 },
  }), 'utf8')
  return { root, now }
}

test('页面被编辑后，不按旧热度当成很久没翻', () => {
  const { root, now } = fixture(0)
  try {
    assert.equal(oldPageLine(root, { oldPageDays: 7 }, now), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('确实很久没改的页面仍会提醒', () => {
  const { root, now } = fixture(20)
  try {
    assert.match(oldPageLine(root, { oldPageDays: 7 }, now), /pages\/a\.md/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
