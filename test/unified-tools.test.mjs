/**
 * 1.2.1-OA：mem_call 统一入口（action + args）回归。
 * 覆盖分发、参数校验、help/advanced、分组动作和条件模块。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildTools } from '../lib/tools/register.js'
import { writeDraft } from '../lib/drafts.js'

function makeDeps(root, overrides = {}) {
  const calls = []
  const store = {
    root,
    activeSession: 'session-self',
    appendLog(...args) { calls.push(['appendLog', ...args]); return { status: 'ok' } },
    appendPage(...args) { calls.push(['appendPage', ...args]); return { status: 'ok' } },
    addRule(args) { calls.push(['addRule', args]); return { status: 'ok' } },
    rulesStatus() { calls.push(['rulesStatus']); return { status: 'ok', chars: 12, budget: 500 } },
    status() { calls.push(['status']); return { status: 'ok', pages: 2 } },
    records() {
      calls.push(['records'])
      return [
        { id: 'r1', page: 'projects/a.md', section: 'A', status: 'active', scope: 'user:default', valid: true, expired: false },
        { id: 'r2', page: 'projects/b.md', section: 'B', status: 'active', scope: 'project:jiyiti', valid: true, expired: false },
      ]
    },
    checkRecords() {
      calls.push(['checkRecords'])
      return {
        complete: true, total: 2, pages: 2, sections: 2,
        missing: [], orphan: [], duplicate: [], invalid: [], expiredActive: [], dangling: [], badLines: [],
        scopes: ['user:default'],
      }
    },
    findConflicts(args) { calls.push(['findConflicts', args]); return { total: 0, pairs: [] } },
    supersede(...args) { calls.push(['supersede', ...args]); return { status: 'ok' } },
    archive(...args) { calls.push(['archive', ...args]); return { status: 'ok' } },
    expire(...args) { calls.push(['expire', ...args]); return { status: 'ok' } },
    migrateRecords(args) { calls.push(['migrateRecords', args]); return { skipped: false, added: 1 } },
    checkIndex() { calls.push(['checkIndex']); return [] },
    generateConsolidationDraft() { calls.push(['generateConsolidationDraft']); return null },
    listRawPages() { return [] },
    read() { return '' },
    ...(overrides.store ?? {}),
  }
  const deps = {
    store,
    settings: { toolMode: 'unified', harvest: true, consolidate: true, diary: true, ...(overrides.settings ?? {}) },
    harvest: () => ({ count: 1, total: 1, files: ['a.md'], scanned: 2, items: [{ t: Date.now(), text: '原话' }] }),
    shortSession: (id) => String(id ?? '').slice(0, 8),
    readSeqRange: (args) => ({ status: 'ok', session: args.session, events: [], chars: 2, text: '原文' }),
    readLive: () => [{ at: Date.now(), session: 'session-other-1234', seq: 3, topic: '并行任务' }],
    parsePointer: () => null,
    checkPointer: () => ({ ok: true }),
    moodLine: () => '',
    markTidy: () => { calls.push(['markTidy']) },
    markDiary: () => { calls.push(['markDiary']) },
    buildWorklist: () => ({ days: 7, pendingChecks: [], hints: [] }),
    diaryPageOf: () => 'journal/2026-12-25.md',
    writeMood: () => {},
    writeMoodScores: () => {},
    ...(overrides.deps ?? {}),
  }
  return { deps, calls }
}

function setup(overrides = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'jiyiti-unified-'))
  const { deps, calls } = makeDeps(root, overrides)
  const tools = buildTools(deps)
  return {
    root,
    calls,
    tools,
    tool: tools[0],
    async run(input) {
      const result = await tools[0].execute(input, {})
      let body = null
      try { body = JSON.parse(result.text) } catch {}
      return { text: result.text, body }
    },
    cleanup() { rmSync(root, { recursive: true, force: true }) },
  }
}

test('统一入口：只注册一个 mem_call，名字保留 mem_ 前缀，action 覆盖全部动作', () => {
  const t = setup()
  try {
    assert.equal(t.tools.length, 1)
    assert.equal(t.tools[0].name, 'mem_call')
    assert.ok(t.tool.name.startsWith('mem_'), '必须保留 mem_ 前缀以受 compact-carp 保护')
    const enumNames = t.tool.parameters.properties.action.enum
    for (const name of ['help', 'advanced', 'recall', 'seq', 'live', 'log', 'page', 'rule', 'drafts', 'consolidate', 'harvest', 'diary', 'inspect', 'lifecycle', 'migrate', 'rebuild']) {
      assert.ok(enumNames.includes(name), `缺少 action ${name}`)
    }
    assert.ok(t.tool.description.length < 1400, '统一描述不应比旧 18 个工具更臃肿')
    assert.match(t.tool.description, /找：recall/)
    assert.match(t.tool.description, /advanced/)
  } finally {
    t.cleanup()
  }
})

test('help：列出动作与参数；旧工具名也能查；未知/缺 action 给提示', async () => {
  const t = setup()
  try {
    const all = await t.run({ action: 'help' })
    assert.match(all.text, /mem_call 动作/)
    assert.match(all.text, /旧工具名/)
    assert.match(all.text, /mem_recall/)
    assert.match(all.text, /inspect/)

    const page = await t.run({ action: 'help', args: { name: 'page' } })
    assert.match(page.text, /动作：page/)
    assert.match(page.text, /参数（args）/)
    assert.match(page.text, /source/)
    assert.match(page.text, /scope/)

    const legacy = await t.run({ action: 'help', args: { name: 'mem_recall' } })
    assert.match(legacy.text, /旧工具：mem_recall/)
    assert.match(legacy.text, /advanced/)

    const unknown = await t.run({ action: 'nope' })
    assert.match(unknown.text, /未知 action/)
    const missing = await t.run({})
    assert.match(missing.text, /需要 action/)
  } finally {
    t.cleanup()
  }
})

test('直接动作：log/page/seq/live 走 args，也兼容参数平铺', async () => {
  const t = setup()
  try {
    const log = await t.run({ action: 'log', args: { title: '标题', text: '正文', source: 'seq 1-2' } })
    assert.equal(log.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'appendLog'), ['appendLog', '标题', '正文', 'seq 1-2'])

    const flatLog = await t.run({ action: 'log', title: '标题2', text: '正文2' })
    assert.equal(flatLog.body.status, 'ok')
    assert.equal(t.calls.filter((row) => row[0] === 'appendLog').length, 2)

    const page = await t.run({ action: 'page', args: { page: 'projects/a.md', text: '正文', source: 'seq 1-2', scope: 'project:jiyiti' } })
    assert.equal(page.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'appendPage'), ['appendPage', 'projects/a.md', '正文', 'seq 1-2', undefined, undefined, 'project:jiyiti'])

    const seq = await t.run({ action: 'seq', args: { from: 1, to: 2 } })
    assert.equal(seq.body.status, 'ok')
    assert.equal(seq.body.session, 'session-self')

    const live = await t.run({ action: 'live', args: { limit: 3 } })
    assert.equal(live.body.status, 'ok')
    assert.match(live.body.text, /并行任务/)
  } finally {
    t.cleanup()
  }
})

test('rule：op add/status 分发，缺必填与多余字段都会被拦下', async () => {
  const t = setup()
  try {
    const add = await t.run({ action: 'rule', args: { op: 'add', short: '别加后缀', raw: '以后别在句尾加后缀', force: true } })
    assert.equal(add.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'addRule'), ['addRule', { short: '别加后缀', raw: '以后别在句尾加后缀', force: true }])

    const status = await t.run({ action: 'rule', args: { op: 'status' } })
    assert.equal(status.body.status, 'ok')
    assert.equal(t.calls.some((row) => row[0] === 'rulesStatus'), true)

    const missing = await t.run({ action: 'rule', args: { op: 'add' } })
    assert.match(missing.text, /参数不合法/)
    assert.match(missing.text, /short 必填/)

    const extra = await t.run({ action: 'rule', args: { op: 'status', short: 'x' } })
    assert.equal(extra.body.status, 'rejected')
    assert.match(extra.body.reason, /不支持参数/)
  } finally {
    t.cleanup()
  }
})

test('inspect：op status/records/audit/conflicts 分发并过滤参数', async () => {
  const t = setup()
  try {
    const status = await t.run({ action: 'inspect', args: { op: 'status' } })
    assert.equal(status.body.status, 'ok')

    const records = await t.run({ action: 'inspect', args: { op: 'records', scope: 'project:jiyiti', limit: 5 } })
    assert.equal(records.body.status, 'ok')
    assert.equal(records.body.total, 1)
    assert.equal(records.body.records[0].id, 'r2')

    const audit = await t.run({ action: 'inspect', args: { op: 'audit' } })
    assert.equal(audit.body.status, 'ok')
    assert.equal(audit.body.complete, true)

    const conflicts = await t.run({ action: 'inspect', args: { op: 'conflicts', scope: 'all', limit: 3, minShared: 2 } })
    assert.equal(conflicts.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'findConflicts'), ['findConflicts', { limit: 3, minShared: 2, scope: 'all' }])

    const extra = await t.run({ action: 'inspect', args: { op: 'status', limit: 2 } })
    assert.equal(extra.body.status, 'rejected')

    const tooMany = await t.run({ action: 'inspect', args: { op: 'conflicts', limit: 60 } })
    assert.match(tooMany.text, /参数不合法/)
    const badScope = await t.run({ action: 'inspect', args: { op: 'records', scope: 'BAD' } })
    assert.match(badScope.text, /scope 格式不合法/)
  } finally {
    t.cleanup()
  }
})

test('drafts：op list/apply/drop 走整理草案模块', async () => {
  const t = setup()
  try {
    writeDraft(t.root, { markdown: '# 草案正文', drafts: [{ title: '标题' }] }, Date.now())
    const list = await t.run({ action: 'drafts', args: { op: 'list' } })
    assert.equal(list.body.status, 'ok')
    assert.equal(list.body.drafts.length, 1)
    assert.match(list.body.drafts[0].body, /草案正文/)
    const file = list.body.drafts[0].file

    const missingFile = await t.run({ action: 'drafts', args: { op: 'apply' } })
    assert.equal(missingFile.body.status, 'rejected')

    const apply = await t.run({ action: 'drafts', args: { op: 'apply', file } })
    assert.equal(apply.body.status, 'ok')
    assert.equal(apply.body.now, 'applied')
    assert.equal(apply.body.pending, 0)
  } finally {
    t.cleanup()
  }
})

test('lifecycle：op supersede/archive/expire 映射到原记录操作', async () => {
  const t = setup()
  try {
    const archive = await t.run({ action: 'lifecycle', args: { op: 'archive', id: 'r1' } })
    assert.equal(archive.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'archive'), ['archive', 'r1'])

    const supersede = await t.run({ action: 'lifecycle', args: { op: 'supersede', id: 'r1', newId: 'r2' } })
    assert.equal(supersede.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'supersede'), ['supersede', 'r1', 'r2'])

    const expire = await t.run({ action: 'lifecycle', args: { op: 'expire', id: 'r1', date: '2026-12-31' } })
    assert.equal(expire.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'expire'), ['expire', 'r1', '2026-12-31'])

    const missing = await t.run({ action: 'lifecycle', args: { op: 'supersede', id: 'r1' } })
    assert.equal(missing.body.status, 'rejected')
    assert.match(missing.body.reason, /newId/)
  } finally {
    t.cleanup()
  }
})

test('consolidate / harvest / diary / migrate 走统一动作并保留各自默认值', async () => {
  const t = setup()
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = t.root
  try {
    const work = await t.run({ action: 'consolidate', args: { days: 3 } })
    assert.equal(work.body.status, undefined)
    assert.equal(work.body.days, 7)
    assert.equal(t.calls.some((row) => row[0] === 'markTidy'), true)

    const raw = await t.run({ action: 'harvest', args: { hours: 2, limit: 5 } })
    assert.equal(raw.body.count, 1)
    assert.equal(raw.body.files, 1)

    const diary = await t.run({ action: 'diary' })
    assert.equal(diary.body.status, 'ok')
    assert.equal(diary.body.page, 'journal/2026-12-25.md')
    assert.equal(t.calls.some((row) => row[0] === 'markDiary'), true)

    const migrate = await t.run({ action: 'migrate', args: {} })
    assert.equal(migrate.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'migrateRecords'), ['migrateRecords', { dryRun: true }])
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    t.cleanup()
  }
})

test('参数校验：必填/枚举/未知字段在分发层拦下，不会进业务处理', async () => {
  const t = setup()
  try {
    const badPage = await t.run({ action: 'page', args: { page: 'projects/a.md', text: '正文' } })
    assert.match(badPage.text, /参数不合法/)
    assert.match(badPage.text, /source 必填/)

    const badOp = await t.run({ action: 'drafts', args: { op: 'bad' } })
    assert.match(badOp.text, /参数不合法/)
    assert.match(badOp.text, /op 只能是/)

    const badType = await t.run({ action: 'seq', args: { from: '1', to: 2 } })
    assert.match(badType.text, /from 应为整数/)

    const extra = await t.run({ action: 'log', args: { title: 't', text: 'b', nope: 1 } })
    assert.match(extra.text, /参数不合法/)
    assert.match(extra.text, /args\.nope 不支持/)
    assert.equal(t.calls.some((row) => row[0] === 'appendLog'), false)
  } finally {
    t.cleanup()
  }
})

test('advanced：按旧工具名应急调用，参数校验与映射保持兼容', async () => {
  const t = setup()
  try {
    const list = await t.run({ action: 'advanced', args: {} })
    assert.match(list.text, /旧工具名/)
    assert.match(list.text, /mem_recall/)

    const add = await t.run({ action: 'advanced', args: { name: 'rule_add', args: { short: '短句' } } })
    assert.equal(add.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'addRule'), ['addRule', { short: '短句' }])

    const records = await t.run({ action: 'advanced', args: { name: 'mem_records', args: { scope: 'all' } } })
    assert.equal(records.body.total, 2)

    const archive = await t.run({ action: 'advanced', args: { name: 'mem_lifecycle', args: { action: 'archive', id: 'r1' } } })
    assert.equal(archive.body.status, 'ok')
    assert.deepEqual(t.calls.find((row) => row[0] === 'archive'), ['archive', 'r1'])

    const drafts = await t.run({ action: 'advanced', args: { name: 'mem_drafts', args: { action: 'list' } } })
    assert.equal(drafts.body.status, 'ok')

    const bad = await t.run({ action: 'advanced', args: { name: 'rule_add', args: {} } })
    assert.match(bad.text, /参数不合法/)
    assert.match(bad.text, /short 必填/)

    const unknown = await t.run({ action: 'advanced', args: { name: 'mem_nope' } })
    assert.match(unknown.text, /未知旧工具/)
  } finally {
    t.cleanup()
  }
})

test('条件模块关闭时对应 action 与旧工具名一起隐藏；legacy 模式仍返回旧工具列表', () => {
  const t = setup({ settings: { harvest: false, consolidate: false, diary: false } })
  try {
    const enumNames = t.tool.parameters.properties.action.enum
    for (const name of ['harvest', 'consolidate', 'diary']) assert.equal(enumNames.includes(name), false)
    assert.equal(t.tool.description.includes('mem_harvest'), false)
  } finally {
    t.cleanup()
  }
  const legacyRoot = mkdtempSync(path.join(tmpdir(), 'jiyiti-legacy-'))
  try {
    const { deps } = makeDeps(legacyRoot, { settings: { toolMode: 'legacy' } })
    const legacy = buildTools(deps)
    assert.ok(legacy.length > 10)
    assert.ok(legacy.some((tool) => tool.name === 'mem_recall'))
    assert.equal(legacy.some((tool) => tool.name === 'mem_call'), false)
  } finally {
    rmSync(legacyRoot, { recursive: true, force: true })
  }
})