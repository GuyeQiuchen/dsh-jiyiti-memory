/**
 * 记忆记录（2026-11-29）：页里每个 `## [..]` 节对应 sidecar 一条记录。
 * 正文仍留在 Markdown；这里只存 id、来源、状态、有效期。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { withLock } from './lock.js'
import { today } from './day.js'

const DIR = '.memory'
const FILE = 'records.jsonl'
const STRUCTURE_RE = /^(index|log|SOUL|MEMORY|BOOTSTRAP|AGENTS)\.md$/i
/** 记录默认归属：旧记录、没进记录层的节都算这里。 */
export const DEFAULT_SCOPE = 'user:default'
/** 记录 scope 的格式：类型:名字，如 user:default / project:jiyiti / session:abc。 */
export const SCOPE_RE = /^[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*$/

/** 记录作用域；旧记录缺字段或值不合法时按默认作用域处理，不写回。 */
export function recordScope(record) {
  const scope = record !== null && typeof record === 'object' && typeof record.scope === 'string'
    ? record.scope.trim()
    : ''
  return SCOPE_RE.test(scope) ? scope : DEFAULT_SCOPE
}

/**
 * 归一化调用方给的 scope：'all' 原样保留（只读跨作用域），非法值回退 fallback。
 * @param scope - 调用方传的 scope。
 * @param fallback - 回退值，默认 user:default。
 */
export function normalizeScope(scope, fallback = DEFAULT_SCOPE) {
  const clean = typeof scope === 'string' ? scope.trim() : ''
  if (clean === 'all') return 'all'
  if (SCOPE_RE.test(clean)) return clean
  const back = typeof fallback === 'string' ? fallback.trim() : ''
  if (back === 'all') return 'all'
  return SCOPE_RE.test(back) ? back : DEFAULT_SCOPE
}

/** 页 → 标题 → 记录。同一页里不同节可以属于不同 scope。 */
export function recordsByPage(root) {
  const out = new Map()
  for (const record of readRecords(root)) {
    if (typeof record.page !== 'string' || typeof record.heading !== 'string') continue
    if (!out.has(record.page)) out.set(record.page, new Map())
    out.get(record.page).set(record.heading, record)
  }
  return out
}

/**
 * 算一页里哪些节要藏掉：失效节 + 不属于当前 scope 的节。
 *
 * 页里没有记录的节（结构页/未迁移节）视为 user:default；
 * scope='all' 只藏失效节，不按 scope 过滤。
 * @param text - 页全文。
 * @param pageRecords - 该页的记录 Map<heading, record>，可没有。
 * @param scope - 当前作用域或 'all'。
 * @param date - 判定过期用的日期。
 * @returns Set<heading>
 */
export function hiddenSectionsForPage(text, pageRecords, scope = DEFAULT_SCOPE, date = today()) {
  const out = new Set()
  const records = pageRecords instanceof Map ? pageRecords : new Map()
  if (scope === 'all') {
    for (const [heading, record] of records) {
      if (isInactiveRecord(record, date)) out.add(heading)
    }
    return out
  }
  // 默认作用域且这页没有记录：所有节都属于默认作用域，不用解析正文。
  if (records.size === 0 && scope === DEFAULT_SCOPE) return out
  for (const section of parseSections(text)) {
    const record = records.get(section.heading)
    if (record !== undefined && isInactiveRecord(record, date)) {
      out.add(section.heading)
      continue
    }
    const effective = record === undefined ? DEFAULT_SCOPE : recordScope(record)
    if (effective !== scope) out.add(section.heading)
  }
  return out
}

export function recordsPath(root) {
  return path.join(root, DIR, FILE)
}

/** 结构页（索引/日志/人格）不进记录层。 */
export function isContentPage(rel) {
  return !STRUCTURE_RE.test(String(rel ?? ''))
}

export function sectionId(page, heading) {
  const hash = createHash('sha1').update(`${page}\n${heading}`).digest('hex').slice(0, 12)
  return `mem_${hash}`
}

/** 只认带日期的节：`## [2026-11-29] ...` 或 `## [2026-11-29 16:15:03] ...`；`## 判断` 这类子标题不算记录。 */
export function parseSections(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^##\s+\[/.test(lines[i])) continue
    const heading = lines[i].replace(/^##\s+/, '').trim()
    let end = i + 1
    while (end < lines.length && !/^##\s+\[/.test(lines[end])) end += 1
    out.push({ heading, startLine: i + 1, endLine: end, text: lines.slice(i, end).join('\n') })
    i = end - 1
  }
  return out
}

export function readRecordsParsed(root) {
  const file = recordsPath(root)
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return { records: [], badLines: [] }
  }
  const records = []
  const badLines = []
  raw.split('\n').forEach((line, index) => {
    if (line.trim() === '') return
    try {
      const record = JSON.parse(line)
      if (record === null || typeof record !== 'object' || typeof record.id !== 'string') {
        badLines.push({ line: index + 1, reason: 'shape' })
        return
      }
      records.push(record)
    } catch {
      badLines.push({ line: index + 1, reason: 'json' })
    }
  })
  return { records, badLines }
}

export function readRecordsRaw(root) {
  return readRecordsParsed(root).records
}

export function readRecords(root) {
  return [...new Map(readRecordsRaw(root).map((record) => [record.id, record])).values()]
}

export function writeRecords(root, records) {
  const file = recordsPath(root)
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, records.map((record) => JSON.stringify(record)).join('\n') + (records.length === 0 ? '' : '\n'), 'utf8')
  renameSync(tmp, file)
}

/** 同一 id 覆盖，不盲追加；并发用短锁，拿不到就报错让调用方看见。 */
export function appendRecord(root, record) {
  const locked = withLock(root, 'records', () => {
    const records = readRecords(root)
    const index = records.findIndex((item) => item.id === record.id)
    if (index >= 0) records[index] = record
    else records.push(record)
    writeRecords(root, records)
  })
  if (!locked.ok) throw new Error(`records lock busy after ${locked.waitedMs}ms`)
  return record
}

export function makeRecord(input) {
  const page = String(input.page ?? '')
  const heading = String(input.heading ?? '')
  return {
    id: sectionId(page, heading),
    page,
    heading,
    // P3：记录归属作用域；不填按默认，不让旧调用方被迫改。
    scope: recordScope({ scope: input.scope }),
    actor: input.actor === 'system' ? 'system' : 'agent',
    source: String(input.source ?? ''),
    sourceKind: String(input.sourceKind ?? ''),
    // seq 是按会话编号的：记录里一起存会话 id，以后复核时才知道去哪个日志找。
    session: typeof input.session === 'string' && input.session.trim() !== '' ? input.session.trim() : null,
    origin: input.origin ?? null,
    status: input.status ?? 'active',
    createdAt: input.createdAt ?? new Date().toISOString(),
    validFrom: input.validFrom === undefined ? new Date().toISOString().slice(0, 10) : input.validFrom,
    validTo: input.validTo ?? null,
    supersedes: Array.isArray(input.supersedes) ? input.supersedes : [],
  }
}

function mutateRecords(root, fn) {
  const locked = withLock(root, 'records', () => {
    const records = readRecords(root)
    const outcome = fn(records)
    if (outcome?.records !== undefined) writeRecords(root, outcome.records)
    return outcome?.value ?? outcome
  })
  if (!locked.ok) return { status: 'rejected', reason: `records lock busy after ${locked.waitedMs}ms` }
  return locked.result
}

export function supersede(root, oldId, newId) {
  return mutateRecords(root, (records) => {
    if (oldId === newId) return { value: { status: 'rejected', reason: 'oldId 与 newId 不能相同' } }
    const old = records.find((record) => record.id === oldId)
    const next = records.find((record) => record.id === newId)
    if (old === undefined || next === undefined) return { value: { status: 'rejected', reason: 'oldId/newId 都要存在' } }
    if (!['active', 'legacy'].includes(old.status)) return { value: { status: 'rejected', reason: `旧记录状态 ${old.status} 不能 supersede` } }
    if (next.status !== 'active') return { value: { status: 'rejected', reason: `新记录状态 ${next.status} 不是 active` } }
    if ((old.supersedes ?? []).includes(newId)) return { value: { status: 'rejected', reason: '会形成 A↔B 替换环' } }
    const updated = records.map((record) => {
      if (record.id === oldId) return { ...record, status: 'superseded', supersededBy: newId }
      if (record.id === newId) return { ...record, supersedes: [...new Set([...(record.supersedes ?? []), oldId])] }
      return record
    })
    return { records: updated, value: { status: 'ok', old: oldId, next: newId } }
  })
}

export function archive(root, id) {
  return mutateRecords(root, (records) => {
    const index = records.findIndex((record) => record.id === id)
    if (index < 0) return { value: { status: 'rejected', reason: `record not found: ${id}` } }
    if (records[index].status === 'archived') return { value: { status: 'ok', record: records[index] } }
    if (!['active', 'legacy'].includes(records[index].status)) return { value: { status: 'rejected', reason: `状态 ${records[index].status} 不能 archive` } }
    records[index] = { ...records[index], status: 'archived', archivedAt: new Date().toISOString() }
    return { records, value: { status: 'ok', record: records[index] } }
  })
}

export function expire(root, id, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) return { status: 'rejected', reason: 'date 必须是 YYYY-MM-DD' }
  return mutateRecords(root, (records) => {
    const index = records.findIndex((record) => record.id === id)
    if (index < 0) return { value: { status: 'rejected', reason: `record not found: ${id}` } }
    if (records[index].status === 'expired') return { value: { status: 'ok', record: records[index] } }
    if (!['active', 'legacy'].includes(records[index].status)) return { value: { status: 'rejected', reason: `状态 ${records[index].status} 不能 expire` } }
    records[index] = { ...records[index], status: 'expired', validTo: String(date) }
    return { records, value: { status: 'ok', record: records[index] } }
  })
}

function scanContentPages(store) {
  if (typeof store.scanPages === 'function') {
    const scan = store.scanPages()
    return { pages: scan.pages.filter(isContentPage), complete: scan.complete !== false }
  }
  return { pages: store.listPages().filter(isContentPage), complete: true }
}

export function migrateRecords(store, options = {}) {
  const dryRun = options.dryRun === true
  const scan = scanContentPages(store)
  if (!scan.complete) return { skipped: true, reason: 'scan incomplete' }
  const existingRecords = readRecords(store.root)
  const kept = existingRecords.filter((record) => isContentPage(record.page))
  const pruned = existingRecords.length - kept.length
  const existing = new Set(kept.map((record) => record.id))
  const planned = new Set()
  const added = []
  for (const page of scan.pages) {
    let text = ''
    try {
      text = store.read(page)
    } catch {
      continue
    }
    for (const section of parseSections(text)) {
      const id = sectionId(page, section.heading)
      if (existing.has(id) || planned.has(id)) continue
      planned.add(id)
      added.push(makeRecord({
        page,
        heading: section.heading,
        actor: 'system',
        source: 'legacy',
        sourceKind: 'legacy',
        status: 'legacy',
        validFrom: null,
      }))
    }
  }
  if (!dryRun) {
    const locked = withLock(store.root, 'records', () => writeRecords(store.root, [...kept, ...added]))
    if (!locked.ok) return { skipped: true, reason: 'records lock busy' }
  }
  return { dryRun, added: added.length, pruned, total: kept.length + added.length }
}

export function checkRecords(store) {
  const { records: rawRecords, badLines } = readRecordsParsed(store.root)
  const contentRecords = rawRecords.filter((record) => isContentPage(record.page))
  const scan = scanContentPages(store)
  const byId = new Map()
  const seen = new Map()
  for (const record of contentRecords) {
    seen.set(record.id, (seen.get(record.id) ?? 0) + 1)
    byId.set(record.id, record)
  }
  const expected = new Map()
  for (const page of scan.pages) {
    let text = ''
    try {
      text = store.read(page)
    } catch {
      continue
    }
    for (const section of parseSections(text)) {
      expected.set(sectionId(page, section.heading), { page, heading: section.heading })
    }
  }
  const missing = []
  const orphan = []
  if (scan.complete) {
    for (const [id, section] of expected) {
      if (!byId.has(id)) missing.push({ id, ...section })
    }
    for (const record of byId.values()) {
      if (!expected.has(record.id)) orphan.push({ id: record.id, page: record.page, heading: record.heading })
    }
  }
  const duplicate = [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id)
  // 生命周期审计（只读）：状态说「还活着」，但有效期已经过；或者替换链指向的记录不见了。
  // 用 byId 而不是 contentRecords，避免同 id 的重复行把同一条记录报两遍。
  const date = today()
  const expiredActive = []
  const dangling = []
  for (const record of byId.values()) {
    if (['active', 'legacy'].includes(record.status) &&
      typeof record.validTo === 'string' &&
      record.validTo !== '' &&
      record.validTo <= date) {
      expiredActive.push({ id: record.id, page: record.page, heading: record.heading, validTo: record.validTo })
    }
    if (Array.isArray(record.supersedes)) {
      for (const ref of record.supersedes) {
        if (byId.has(ref)) continue
        dangling.push({
          id: record.id,
          page: record.page,
          heading: record.heading,
          reason: `supersedes 里的 ${String(ref)} 不存在`,
        })
      }
    }
    const successor = record.supersededBy
    if (typeof successor === 'string' && successor !== '') {
      if (!byId.has(successor)) {
        dangling.push({
          id: record.id,
          page: record.page,
          heading: record.heading,
          reason: `supersededBy 指向的 ${successor} 不存在`,
        })
      } else if (record.status !== 'superseded') {
        dangling.push({
          id: record.id,
          page: record.page,
          heading: record.heading,
          reason: `状态是 ${record.status}，但 supersededBy 指向 ${successor}`,
        })
      }
    } else if (record.status === 'superseded') {
      dangling.push({
        id: record.id,
        page: record.page,
        heading: record.heading,
        reason: '状态是 superseded，但没有 supersededBy',
      })
    }
  }
  const statuses = ['active', 'superseded', 'archived', 'expired', 'legacy']
  const kinds = ['seq', 'file', 'tool', 'journal', 'legacy']
  // 各作用域的记录数：给 mem_audit 一个总览；旧记录缺 scope 计入默认。
  const scopes = {}
  for (const record of contentRecords) {
    const scope = recordScope(record)
    scopes[scope] = (scopes[scope] ?? 0) + 1
  }
  const invalid = contentRecords.filter((record) => {
    return typeof record.id !== 'string' ||
      !/^mem_[0-9a-f]{12}$/.test(record.id) ||
      typeof record.page !== 'string' ||
      typeof record.heading !== 'string' ||
      record.id !== sectionId(record.page, record.heading) ||
      // 旧记录没有 scope 字段是合法的；只拒绝类型不对的新值。
      !(record.scope === null || record.scope === undefined || typeof record.scope === 'string') ||
      !['agent', 'system'].includes(record.actor) ||
      !statuses.includes(record.status) ||
      !kinds.includes(record.sourceKind) ||
      !(record.validFrom === null || typeof record.validFrom === 'string') ||
      !(record.validTo === null || typeof record.validTo === 'string') ||
      !(record.session === null || record.session === undefined || typeof record.session === 'string') ||
      !Array.isArray(record.supersedes) ||
      !(record.origin === null || ['stated', 'observed', 'inferred'].includes(record.origin))
  }).map((record) => record.id)
  return {
    complete: scan.complete,
    total: contentRecords.length,
    pages: scan.pages.length,
    sections: expected.size,
    missing,
    orphan,
    duplicate,
    invalid,
    scopes,
    badLines,
    expiredActive,
    dangling,
    lifecycle: { expiredActive: expiredActive.length, dangling: dangling.length },
  }
}


/** 一条记录是否已失效：归档、被替换、过期（validTo 到期）。 */
export function isInactiveRecord(record, date = today()) {
  if (record === null || typeof record !== 'object') return false
  if (['archived', 'superseded', 'expired'].includes(record.status)) return true
  return typeof record.validTo === 'string' && record.validTo !== '' && record.validTo <= date
}

/**
 * 页 → 已失效节的标题集合。
 *
 * 召回时按节剔除，而不是整页剔除：同一页里有效节还要能命中。
 * 返回 Map<page, Set<heading>>；读不到记录就返回空 Map，召回照常。
 */
export function inactiveSections(root, date = today()) {
  const out = new Map()
  let records = []
  try {
    records = readRecords(root)
  } catch {
    return out
  }
  for (const record of records) {
    if (!isInactiveRecord(record, date)) continue
    if (typeof record.page !== 'string' || typeof record.heading !== 'string') continue
    if (!out.has(record.page)) out.set(record.page, new Set())
    out.get(record.page).add(record.heading)
  }
  return out
}

/**
 * 从页正文里去掉指定的日期节（`## [..]`），其余内容原样保留。
 * 只认 parseSections 同款标题；非日期子节跟着它所在的日期节一起被去掉。
 */
export function hideSections(text, hidden) {
  if (!(hidden instanceof Set) || hidden.size === 0) return String(text ?? '')
  const lines = String(text ?? '').split(/\r?\n/)
  const kept = []
  let skipping = false
  for (const line of lines) {
    if (/^##\s+\[/.test(line)) {
      const heading = line.replace(/^##\s+/, '').trim()
      skipping = hidden.has(heading)
      if (skipping) continue
    }
    if (!skipping) kept.push(line)
  }
  return kept.join('\n')
}
