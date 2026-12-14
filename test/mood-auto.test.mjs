import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { inferMood, readMood } from '../lib/mood.js'

const fresh = () => mkdtempSync(path.join(tmpdir(), 'mood-auto-'))

test('主人夸一句 → 喜 +1，trigger 留原句', () => {
  const root = fresh()
  const r = inferMood(root, '这个包做得不错，辛苦了', { moodAuto: true })
  assert.equal(r.status, 'hit')
  assert.equal(r.scores.喜, 1)
  assert.match(r.trigger, /不错|辛苦了/u)
  const saved = readMood(root)
  assert.equal(saved.scores.喜, 1)
})

test('主人挑错 → 怒 +1，不是「思」', () => {
  const root = fresh()
  const r = inferMood(root, '你错了吧，那张卡片我根本没要', { moodAuto: true })
  assert.equal(r.scores.怒, 1)
})

test('每轮每项最多 +1，误判不会叠加', () => {
  const root = fresh()
  inferMood(root, '谢谢谢谢，真好真好真不错', { moodAuto: true })
  const r = inferMood(root, '谢谢谢谢，真好真好真不错', { moodAuto: true })
  assert.equal(r.scores.喜, 2, '两轮各 +1，不会一轮跳三级')
})

test('没命中就衰减一分，衰减到 0 就清掉', () => {
  const root = fresh()
  inferMood(root, '干得不错', { moodAuto: true })
  assert.equal(readMood(root).scores.喜, 1)
  const r1 = inferMood(root, '今天几号', { moodAuto: true })
  assert.equal(r1.status, 'decay')
  assert.equal(readMood(root), null, '1 → 0 后清空')
})

test('默认关：不填 moodAuto 就一条都不写（2026-12-12 主人定）', () => {
  const root = fresh()
  assert.equal(inferMood(root, '这个包做得不错', {}).status, 'off')
  assert.equal(inferMood(root, '这个包做得不错', { moodAuto: false }).status, 'off')
  assert.equal(readMood(root), null)
})

test('太长的文本不评（防止把整段日志当语气）', () => {
  const root = fresh()
  const r = inferMood(root, `谢谢${'啊'.repeat(5000)}`, { moodAuto: true })
  assert.equal(r.status, 'skip')
})

test('这一轮没命中的维度也退一分（不许每样都留 1 分）', () => {
  const root = fresh()
  inferMood(root, '这个包不错', { moodAuto: true })
  inferMood(root, '万一挂了你负责吗', { moodAuto: true })
  const s = readMood(root).scores
  assert.equal(s.喜, 0, '喜没再命中，退到 0')
  assert.equal(s.忧, 1)
})

test('过期的心情不复活：衰减不许把陈年记录续命', () => {
  const root = fresh()
  mkdirSync(path.join(root, '.fish-memory'), { recursive: true })
  writeFileSync(path.join(root, '.fish-memory', 'mood.json'), JSON.stringify({
    scores: { 喜: 2 }, trigger: '八天前的事', at: Date.now() - 8 * 24 * 3600 * 1000,
  }))
  const r = inferMood(root, '今天几号', { moodAuto: true })
  assert.equal(r.status, 'idle', '过期记录按全 0 处理，没命中就什么都不写')
  assert.equal(readMood(root), null)
})

test('技术词汇不算情绪：删了工具/留着算了 都不该记分', () => {
  const root = fresh()
  assert.equal(inferMood(root, '删了工具之后那一轮掉了命中', { moodAuto: true }).status, 'idle')
  assert.equal(inferMood(root, '才300字符，留着算了', { moodAuto: true }).status, 'idle')
  assert.equal(readMood(root), null)
})
