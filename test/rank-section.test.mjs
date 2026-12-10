import test from 'node:test'
import assert from 'node:assert/strict'
import { rank, pickedForHit } from '../lib/engine/rank.js'

const page = {
  rel: 'projects/x.md',
  text: [
    '# 项目笔记',
    '',
    '## 一、卡片',
    '卡片降级不再压行。',
    '卡片预算 1,200。',
    '',
    '## 二、压缩',
    '压缩每轮重投影。',
  ].join('\n'),
}

test('命中给整节：从小标题开始，到下一个标题前结束', () => {
  const { hits } = rank('卡片预算', [page], { mode: 'legacy' })
  const picked = hits[0].picked.join('\n')
  assert.match(picked, /## 一、卡片/)
  assert.match(picked, /卡片预算 1,200/)
  assert.ok(!picked.includes('## 二、压缩'), '不许把下一节也带进来')
  assert.ok(!picked.includes('压缩每轮重投影'))
})

test('没有小标题的页退回旧口径：最多 pickedLines 条命中行', () => {
  const flat = { rel: 'projects/y.md', text: '第一行提到卡片\n第二行也提卡片\n第三行还提卡片' }
  const { hits } = rank('卡片', [flat], { mode: 'legacy', pickedLines: 2 })
  assert.equal(hits[0].picked.length, 2)
})

test('节太长时按字符上限截断，不整节硬塞', () => {
  const long = Array.from({ length: 80 }, (_, i) => `第 ${i} 行都在讲卡片预算`).join('\n')
  const picked = pickedForHit(['## 长节', long.split('\n')[0], ...long.split('\n').slice(1)], 1, { sectionMaxChars: 200, sectionMaxLines: 50 })
  const chars = picked.join('\n').length
  assert.ok(chars <= 260, `截断后 ${chars} 字，超过上限`)
})
