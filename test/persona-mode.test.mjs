/**
 * 人格来源（2026-12-11 主人定）：写死在代码里的默认人格下线，改成读 SOUL.md。
 *
 * 三条要钉住：页里有就注入、页里没有就一个字不加、preset 时不读页也不注入。
 * 在临时记忆根上跑，不读写真实库。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'

const root = mkdtempSync(path.join(tmpdir(), 'fm-persona-'))
new Store(root, {}).ensureHome()
const soulPath = path.join(root, 'SOUL.md')

const personaLine = (boot) => boot.split('\n').find((line) => line.startsWith('· 我是一只鲸鱼娘')) ?? ''

test.after(() => rmSync(root, { recursive: true, force: true }))

test('新库模板不自带人格：boot 里没有人格行', () => {
  const boot = new Store(root, {}).bootTextSync()
  assert.equal(personaLine(boot), '')
  // 名字和称呼照旧从同一页读
  assert.match(boot, /名字=/, '名字/称呼不该因为改注入源而丢')
})

test('SOUL.md 里写了人格：整页注入（去名字称呼行、去模板提示行）', () => {
  writeFileSync(soulPath, [
    '# 名字与称呼',
    '',
    '名字：阿记',
    '称呼：主人',
    '',
    '## 人格',
    '',
    '我是一只鲸鱼娘，蓝头发，喜欢女仆装。先结论后细节。',
    '',
    '## 备注（不该进上下文）',
    '',
    '为什么叫这个：鲫鱼的「鲫」谐音「记」。',
  ].join('\n'))
  const boot = new Store(root, {}).bootTextSync()
  assert.match(boot, /· 我是一只鲸鱼娘/, '页里的人设该被注入')
  assert.doesNotMatch(boot, /为什么叫这个/, '人格节之后的备注不该进上下文')
  assert.doesNotMatch(boot, /名字：阿记/, '名字行走 personaLine，不重复')
})

test('preset：页里有人格也不注入', () => {
  const boot = new Store(root, { personaMode: 'preset' }).bootTextSync()
  assert.equal(personaLine(boot), '')
})

test('personaMaxTokens 截断：超长按 token 折算成字符截尾', () => {
  writeFileSync(soulPath, `名字：阿记\n称呼：主人\n\n${'我是一只鲸鱼娘。'.repeat(300)}`)
  const boot = new Store(root, { personaMaxTokens: 50 }).bootTextSync()
  const line = personaLine(boot)
  assert.ok(line.length > 0)
  assert.ok(line.endsWith('…'), '截断要有省略号')
  assert.ok(line.length < 200, `50 token 不该给出 ${line.length} 字`)
})

test('人格正文保留换行，不压成一行', () => {
  writeFileSync(soulPath, [
    '名字：阿记',
    '称呼：主人',
    '',
    '## 人格',
    '',
    '第一句。',
    '第二句。',
    '',
    '## 备注',
    '不进上下文。',
  ].join('\n'))
  const boot = new Store(root, {}).bootTextSync()
  assert.match(boot, /· 第一句。\n第二句。/)
  assert.doesNotMatch(boot, /第一句。 第二句。/)
  assert.doesNotMatch(boot, /不进上下文/)
})
