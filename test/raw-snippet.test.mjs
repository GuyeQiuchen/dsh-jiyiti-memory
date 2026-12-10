import test from 'node:test'
import assert from 'node:assert/strict'
import { makeSnippet, headOf, sectionLines } from '../lib/raw-index.js'

const sec = [
  '[seq 40629] 用户：所以其实目前的记忆插件谁也没有走到更进一步，甚至有些人走歪了没有也不知道',
  '[seq 40632] 助手：大体同意，但我想把“更进一步”定义得更清楚，否则这句话容易变成情绪。',
  '',
  '**没人真正解决的几件事**',
  '```text',
  '① 保真度可测 现在所有 benchmark 测的是答题准不准',
  '```',
].join('\n')

test('节首语：命中用户行，先给用户那句，再给助手开头', () => {
  const out = makeSnippet(sec, '记忆插件')
  const lines = out.split('\n')
  assert.equal(lines.length, 2)
  assert.match(lines[0], /^\[seq 40629\] 用户：所以其实目前的记忆插件/)
  assert.match(lines[1], /^\[seq 40632\] 助手：大体同意/)
})

test('节首语：命中助手行，先给助手那句，再给这节的问题', () => {
  const out = makeSnippet(sec, '定义得更清楚')
  const lines = out.split('\n')
  assert.match(lines[0], /^\[seq 40632\] 助手：/)
  assert.match(lines[1], /^\[seq 40629\] 用户：/)
})

test('节首语：不带代码块和 markdown 记号，也不超过两行', () => {
  const out = makeSnippet(sec, '保真度')
  assert.ok(!out.includes('```'))
  assert.ok(!out.includes('**'))
  assert.ok(out.split('\n').length <= 2)
})

test('老格式（没有 seq 行）退回窗口截取，不抛错', () => {
  const out = makeSnippet(`${'前缀'.repeat(40)}命中词${'后缀'.repeat(40)}`, '命中词')
  assert.ok(out.includes('命中词'))
  assert.ok(out.startsWith('…'))
})

test('sectionLines 把续行并进上一条，headOf 截到第一句', () => {
  const lines = sectionLines('[seq 1] 用户：第一句\n第二句\n[seq 2] 助手：答')
  assert.equal(lines.length, 2)
  assert.ok(lines[0].body.includes('第二句'))
  assert.equal(headOf('第一句话。第二句话。'), '第一句话。')
  assert.ok(headOf('无句号的超长句子'.repeat(40)).endsWith('…'))
})
