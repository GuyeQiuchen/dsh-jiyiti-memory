/**
 * 记忆留存提示（2026-12-11 主人定）：代号或关键词命中时，只在那一轮提一行。
 * 格式固定：『记忆留存』+ 关键词所在句的略缩 + seq；不写"用什么工具"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAliases, aliasHint, keywordHint } from '../lib/alias-hint.js'

const page = [
  '# 别名（代号 → 实体）',
  '',
  '- BC → billion-context（上下文压缩代理） | projects/dsh-plugins.md',
  '- 鲫鱼 → dsh-fish-jiyu | projects/dsh-plugins.md',
  '- 坏行没有箭头',
].join('\n')

const rawItems = [
  { source: 'knowledge', page: 'projects/x.md', score: 1 },
  { source: 'raw', session: 'aaaa', seqFrom: 17853, seqTo: 17855, snippet: '[seq 17853] 用户：不是，我觉得用处不大，你知道为什么吗\n[seq 17855] 助手：瓶颈不在留了多少印象' },
  { source: 'raw', session: 'self', seqFrom: 200, seqTo: 201, snippet: '[seq 200] 用户：当前会话的话不该提示' },
]

test('解析别名页：只认「代号 → 含义 | 去哪看」', () => {
  const list = parseAliases(page)
  assert.deepEqual(list.map((a) => a.alias), ['BC', '鲫鱼'])
  assert.equal(list[0].where, 'projects/dsh-plugins.md')
})

test('代号命中：格式是『记忆留存』+ 实体，不带工具提示', () => {
  const hint = aliasHint('像BC他们这种摘要压缩', parseAliases(page), { today: '2026-12-11', seen: {} })
  assert.match(hint.text, /^『记忆留存』BC = billion-context/)
  assert.doesNotMatch(hint.text, /mem_recall|mem_seq/, '不再写"用什么工具"')
  assert.equal(hint.key, 'alias:bc')
})

test('关键词命中：给关键词所在那一句 + seq', () => {
  const hint = keywordHint(rawItems, { today: '2026-12-11', seen: {}, activeSession: 'self' })
  assert.equal(hint.text, '『记忆留存』「不是，我觉得用处不大，你知道为什么吗」 seq 17853-17855')
  assert.equal(hint.key, 'raw:17853')
})

test('只提跨会话的命中，本会话刚说过的不提', () => {
  const onlySelf = rawItems.filter((item) => item.source === 'raw' && item.session === 'self')
  assert.equal(keywordHint(onlySelf, { activeSession: 'self' }).text, '')
})

test('同一天同一个命中只提一次', () => {
  const seen = { 'raw:17853': '2026-12-11', 'alias:bc': '2026-12-11' }
  assert.equal(keywordHint(rawItems, { today: '2026-12-11', seen, activeSession: 'self' }).text, '')
  assert.equal(aliasHint('BC 又来', parseAliases(page), { today: '2026-12-11', seen }).text, '')
})
