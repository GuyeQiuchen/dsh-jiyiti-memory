/**
 * P3 多作用域回归（2026-11-29）：
 * 记录归属 scope、写页落 scope、召回排序前按 scope 过滤、旧记录兼容。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { buildTools } from '../lib/tools/register.js'
import { DEFAULT_SCOPE, readRecords, recordScope, writeRecords } from '../lib/records.js'

const fresh = (config = {}) => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-scope-'))
  const store = new Store(root, config)
  store.ensureHome()
  return { root, store }
}

/** 只建召回/记录相关的工具，其余模块关掉；deps 仍需齐全，buildTools 不默认。 */
function toolsFor(store) {
  return buildTools({
    store,
    settings: { mood: false, harvest: false, consolidate: false, diary: false },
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
}

async function run(tools, name, args = {}) {
  const tool = tools.find((item) => item.name === name)
  assert.ok(tool, `找不到工具 ${name}`)
  return JSON.parse((await tool.execute(args)).text)
}

test('默认 scope 只召回自己的节', () => {
  const { store } = fresh()
  assert.equal(store.config.scope, DEFAULT_SCOPE)
  store.appendPage('projects/default.md', '隔离词 默认内容', 'seq 1-2')
  store.appendPage('projects/project.md', '隔离词 项目内容', 'seq 3-4', undefined, undefined, 'project:jiyiti')
  const out = store.recall('隔离词')
  assert.equal(out.status, 'ok')
  assert.match(out.result, /默认内容/)
  assert.doesNotMatch(out.result, /项目内容/)
  // 排序前过滤：候选页里只剩默认 scope 的页。
  assert.deepEqual(store.searchHits('隔离词').hits.map((hit) => hit.rel), ['projects/default.md'])
})

test("scope='all' 跨作用域召回", () => {
  const { store } = fresh()
  store.appendPage('projects/default.md', '全量词 默认内容', 'seq 1-2')
  store.appendPage('projects/project.md', '全量词 项目内容', 'seq 3-4', undefined, undefined, 'project:jiyiti')
  const out = store.recall('全量词', 'all')
  assert.equal(out.status, 'ok')
  assert.match(out.result, /默认内容/)
  assert.match(out.result, /项目内容/)
  assert.equal(store.searchHits('全量词', 'all').hits.length, 2)
})

test('切到另一 scope 只召回另一节', () => {
  const { store } = fresh()
  store.appendPage('projects/default.md', '切换词 默认内容', 'seq 1-2')
  store.appendPage('projects/project.md', '切换词 项目内容', 'seq 3-4', undefined, undefined, 'project:jiyiti')
  store.config.scope = 'project:jiyiti'
  const out = store.recall('切换词')
  assert.equal(out.status, 'ok')
  assert.match(out.result, /项目内容/)
  assert.doesNotMatch(out.result, /默认内容/)
})

test('queryHint 用当前 config scope', () => {
  const { store } = fresh()
  store.appendPage('projects/default.md', '提示词 默认内容', 'seq 1-2')
  store.appendPage('projects/project.md', '提示词 项目内容', 'seq 3-4', undefined, undefined, 'project:jiyiti')
  store.lastQuery = '提示词'
  store.config.scope = 'project:jiyiti'
  const hint = store.queryHint()
  assert.match(hint, /projects\/project\.md/)
  assert.doesNotMatch(hint, /projects\/default\.md/)
})

test('旧记录缺 scope 按 user:default，且 checkRecords 不判 invalid', () => {
  const { root, store } = fresh()
  store.appendPage('projects/legacy-scope.md', '旧记录专用词', 'seq 1-2')
  // 模拟迁移前的 sidecar：删掉 scope 字段写回。
  writeRecords(root, readRecords(root).map(({ scope, ...rest }) => rest))
  assert.equal(readRecords(root)[0].scope, undefined)
  assert.equal(recordScope(readRecords(root)[0]), DEFAULT_SCOPE)
  // 只在读的时候补默认，不写回文件。
  assert.equal(store.records()[0].scope, DEFAULT_SCOPE)
  assert.equal(readRecords(root)[0].scope, undefined)
  assert.deepEqual(store.checkRecords().invalid, [])
  const out = store.recall('旧记录专用词')
  assert.equal(out.status, 'ok')
  // 别的 scope 不能把旧记录捡走。
  store.config.scope = 'project:jiyiti'
  assert.equal(store.recall('旧记录专用词').status, 'empty')
})

test('migrateRecords 给新 legacy 记录默认 scope', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fm-scope-migrate-'))
  try {
    mkdirSync(path.join(root, 'projects'), { recursive: true })
    writeFileSync(path.join(root, 'projects/legacy.md'), '## [2026-11-20] 旧节\n正文\n', 'utf8')
    // 即使当前 config 是别的 scope，迁移出来的旧内容仍归默认。
    const store = new Store(root, { scope: 'project:jiyiti' })
    assert.equal(store.migrateRecords().added, 1)
    assert.equal(store.records()[0].scope, DEFAULT_SCOPE)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('mem_page 不填 scope 落 config.scope，显式 scope 优先', async () => {
  const { store } = fresh({ scope: 'project:jiyiti' })
  const tools = toolsFor(store)
  const a = await run(tools, 'mem_page', { page: 'projects/tool.md', text: '工具写页正文', source: 'seq 1-2' })
  assert.equal(a.status, 'ok')
  assert.equal(store.records().find((record) => record.page === 'projects/tool.md').scope, 'project:jiyiti')
  const b = await run(tools, 'mem_page', {
    page: 'projects/tool2.md',
    text: '工具写页正文二',
    source: 'seq 3-4',
    scope: 'session:abc',
  })
  assert.equal(b.status, 'ok')
  assert.equal(store.records().find((record) => record.page === 'projects/tool2.md').scope, 'session:abc')
})

test('系统写页默认落 config.scope', () => {
  const { store } = fresh({ scope: 'project:jiyiti' })
  assert.equal(store.writeSystemPage('projects/system.md', '系统正文').status, 'ok')
  assert.equal(store.records().find((record) => record.page === 'projects/system.md').scope, 'project:jiyiti')
})

test('mem_records 按 scope 过滤并返回 scope；mem_audit 汇总各 scope', async () => {
  const { store } = fresh()
  store.appendPage('projects/a.md', '记录过滤词 甲', 'seq 1-2')
  store.appendPage('projects/b.md', '记录过滤词 乙', 'seq 3-4', undefined, undefined, 'project:jiyiti')
  const tools = toolsFor(store)
  const all = await run(tools, 'mem_records')
  assert.equal(all.total, 2)
  assert.deepEqual(all.records.map((record) => record.scope).sort(), ['project:jiyiti', DEFAULT_SCOPE])
  const onlyProject = await run(tools, 'mem_records', { scope: 'project:jiyiti' })
  assert.equal(onlyProject.total, 1)
  assert.equal(onlyProject.records[0].scope, 'project:jiyiti')
  const allScopes = await run(tools, 'mem_records', { scope: 'all' })
  assert.equal(allScopes.total, 2)
  const audit = await run(tools, 'mem_audit')
  assert.equal(audit.scopes[DEFAULT_SCOPE], 1)
  assert.equal(audit.scopes['project:jiyiti'], 1)
})

test('跨 scope 同关键词不互相污染（同页与不同页）', () => {
  const { store } = fresh()
  store.appendPage('projects/same.md', '污染词 默认甲', 'seq 1-2')
  store.appendPage('projects/same.md', '污染词 项目乙', 'seq 3-4', undefined, undefined, 'project:jiyiti')
  store.appendPage('projects/other-default.md', '污染词 默认丙', 'seq 5-6')
  store.appendPage('projects/other-project.md', '污染词 项目丁', 'seq 7-8', undefined, undefined, 'project:jiyiti')
  const dflt = store.recall('污染词')
  assert.match(dflt.result, /默认甲/)
  assert.match(dflt.result, /默认丙/)
  assert.doesNotMatch(dflt.result, /项目乙|项目丁/)
  const project = store.recall('污染词', 'project:jiyiti')
  assert.match(project.result, /项目乙/)
  assert.match(project.result, /项目丁/)
  assert.doesNotMatch(project.result, /默认甲|默认丙/)
  // 同页两节各归各的：默认命中里不能出现项目节的标记。
  assert.doesNotMatch(dflt.result, /项目乙/)
  assert.doesNotMatch(project.result, /默认甲/)
})

test('mem_conflicts 默认当前 scope，scope=all 跨作用域', async () => {
  const { store } = fresh()
  const shared = '共享行甲：这条判断在两边一字不差地出现'
  const shared2 = '共享行乙：第二行也完全相同用来凑够两条'
  store.appendPage('projects/conflict-a.md', `${shared}\n${shared2}`, 'seq 11-12')
  store.appendPage('projects/conflict-b.md', `${shared}\n${shared2}`, 'seq 13-14', undefined, undefined, 'project:jiyiti')
  assert.equal(store.findConflicts().total, 0)
  assert.equal(store.findConflicts({ scope: 'all' }).total, 1)
  const tools = toolsFor(store)
  const dflt = await run(tools, 'mem_conflicts')
  assert.equal(dflt.total, 0)
  const all = await run(tools, 'mem_conflicts', { scope: 'all' })
  assert.equal(all.total, 1)
})

test('同页跨 scope 的 queryHint 不指向被藏起来的节', () => {
  const { store } = fresh()
  store.appendPage('projects/mixed.md', '提示污染词 默认甲', 'seq 11-12')
  store.appendPage('projects/mixed.md', '提示污染词 项目乙', 'seq 13-14', undefined, undefined, 'project:jiyiti')
  store.lastQuery = '提示污染词'
  store.config.scope = 'project:jiyiti'
  const hint = store.queryHint()
  assert.match(hint, /seq 13-14/)
  assert.doesNotMatch(hint, /seq 11-12/)
})
