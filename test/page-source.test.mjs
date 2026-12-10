/**
 * 写页来源回归（2026-11-29）：事实页必须有坐标，系统页自动补来源。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'

const fresh = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-page-'))
  const store = new Store(root, {})
  store.ensureHome()
  return { root, store }
}

test('写页没有 source：拒绝', () => {
  const { store } = fresh()
  const out = store.appendPage('projects/p.md', '正文')
  assert.equal(out.status, 'rejected')
})

test('写页用「无 seq」：拒绝', () => {
  const { store } = fresh()
  const out = store.appendPage('projects/p.md', '正文', '无 seq：今天聊的')
  assert.equal(out.status, 'rejected')
})

test('写页给 seq：接受，标题带来源', () => {
  const { root, store } = fresh()
  const out = store.appendPage('projects/p.md', '正文', 'seq 1-2')
  assert.equal(out.status, 'ok')
  const text = readFileSync(path.join(root, 'projects/p.md'), 'utf8')
  assert.match(text, /seq 1-2/)
})

test('写页标题带日期和时间，精确到秒', () => {
  const { root, store } = fresh()
  const out = store.appendPage('projects/timed.md', '带时间的正文', 'seq 1-2')
  assert.equal(out.status, 'ok')
  const text = readFileSync(path.join(root, 'projects/timed.md'), 'utf8')
  assert.match(text, /## \[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] 补充/)
})

test('写页给 file / tool：接受', () => {
  const { store } = fresh()
  assert.equal(store.appendPage('projects/f.md', '正文', 'file docs/x.md:3').status, 'ok')
  assert.equal(store.appendPage('projects/t.md', '正文', 'tool mem_status @ 2026-11-29T00:00:00Z').status, 'ok')
})

test('事实页 inferred：拒绝', () => {
  const { store } = fresh()
  const out = store.appendPage('identity/x.md', '推断正文', 'seq 1-2', 'inferred')
  assert.equal(out.status, 'rejected')
})

test('projects 判断节 inferred：接受', () => {
  const { store } = fresh()
  const out = store.appendPage('projects/judgment.md', '推断正文', 'seq 1-2', 'inferred')
  assert.equal(out.status, 'ok')
})

test('journal 日记 inferred：接受', () => {
  const { store } = fresh()
  const out = store.appendPage('journal/2026-11-29.md', '今天的反思', 'journal 2026-11-29', 'inferred')
  assert.equal(out.status, 'ok')
})

test('系统写页没有 source：自动补 tool system', () => {
  const { root, store } = fresh()
  const out = store.writeSystemPage('projects/system.md', '系统正文')
  assert.equal(out.status, 'ok')
  const text = readFileSync(path.join(root, 'projects/system.md'), 'utf8')
  assert.match(text, /tool system @/)
})
