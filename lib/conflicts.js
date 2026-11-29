/**
 * 内容重叠候选（2026-11-29）。
 *
 * 只做确定的事：把两节正文按行规范化，完全相同的行才算共享；
 * 不调模型、不判断语义矛盾、不写任何东西。候选怎么处理由调用方决定，
 * 真要改状态仍走 mem_lifecycle。
 */
import { parseSections, readRecords, recordScope, normalizeScope, DEFAULT_SCOPE } from './records.js'

const ACTIVE_STATUSES = new Set(['active', 'legacy'])

/** 行规范化：只 trim 和折叠空白，不转大小写。 */
function normalizeLine(line) {
  return String(line ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 取一节的候选行。
 * 丢掉空行、标题行、引用/来源行、分隔线，以及长度不足 minChars 的行；
 * 同一节里重复出现的同一行只算一次，避免相似度被复读撑大。
 */
function sectionLines(section, minChars) {
  const lines = []
  const set = new Set()
  for (const raw of String(section?.text ?? '').split(/\r?\n/)) {
    const line = normalizeLine(raw)
    if (line === '' || line.startsWith('#') || line.startsWith('>') || line.startsWith('|') || line === '---') continue
    if (line.length < minChars) continue
    if (set.has(line)) continue
    set.add(line)
    lines.push(line)
  }
  return { lines, set }
}

/** 数字选项统一收口：非法值回默认，负数夹到下限。 */
function optionNumber(value, fallback, min) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.floor(number))
}

/** 字典序比较；id 是 ASCII，不依赖 locale。 */
function compareIds(left, right) {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * 找内容高度重叠的节，只读。
 *
 * @param store - 需要 `root` 和 `read(page)`；和记录层其它函数一样按页读正文。
 * @param options.limit - 最多返回多少对；默认 10。
 * @param options.minShared - 至少共享几条规范化行；默认 2。
 * @param options.minChars - 行进入比较前至少要有多长；默认 16。
 * @param options.scope - 作用域；不填用 store.config.scope，'all' 跨作用域比较。
 * @returns `{ total, pairs }`；`total` 是截断前的候选总数，`pairs` 是最多 limit 对。
 */
export function findConflicts(store, { limit = 10, minShared = 2, minChars = 16, scope = undefined } = {}) {
  const maxPairs = optionNumber(limit, 10, 0)
  const sharedMin = optionNumber(minShared, 2, 1)
  const charsMin = optionNumber(minChars, 16, 1)
  const activeScope = normalizeScope(scope, normalizeScope(store.config?.scope, DEFAULT_SCOPE))
  const records = readRecords(store.root)
  // 同一页只读一次、只解析一次；读不到就整页跳过，不报错。
  const pageSections = new Map()
  const sections = []
  for (const record of records) {
    if (!ACTIVE_STATUSES.has(record.status)) continue
    // 默认只比当前作用域：跨 scope 的同一句话不一定冲突，'all' 才放进来。
    if (activeScope !== 'all' && recordScope(record) !== activeScope) continue
    if (typeof record.id !== 'string' || typeof record.page !== 'string' || typeof record.heading !== 'string') continue
    let parsed = pageSections.get(record.page)
    if (parsed === undefined) {
      let text = ''
      try {
        text = typeof store.read === 'function' ? store.read(record.page) : ''
      } catch {
        text = null
      }
      parsed = text === null ? null : parseSections(text)
      pageSections.set(record.page, parsed)
    }
    if (parsed === null) continue
    const section = parsed.find((item) => item.heading === record.heading)
    if (section === undefined) continue
    const { lines, set } = sectionLines(section, charsMin)
    if (lines.length === 0) continue
    sections.push({ record, lines, set })
  }

  const candidates = []
  for (let i = 0; i < sections.length; i += 1) {
    for (let j = i + 1; j < sections.length; j += 1) {
      const left = sections[i]
      const right = sections[j]
      if (left.record.id === right.record.id) continue
      // a/b 按 id 固定顺序，同一对候选的输出不随扫描顺序变。
      const [a, b] = compareIds(left.record.id, right.record.id) <= 0 ? [left, right] : [right, left]
      const sharedLines = a.lines.filter((line) => b.set.has(line))
      if (sharedLines.length < sharedMin) continue
      candidates.push({
        a,
        b,
        shared: sharedLines.length,
        similarity: Math.round((sharedLines.length / Math.min(a.lines.length, b.lines.length)) * 100) / 100,
        samples: sharedLines.slice(0, 2),
      })
    }
  }

  // shared / similarity 是主序；同分时跨页优先，再按 id 字典序，保证结果稳定。
  candidates.sort((left, right) => {
    if (right.shared !== left.shared) return right.shared - left.shared
    if (right.similarity !== left.similarity) return right.similarity - left.similarity
    const leftSamePage = left.a.record.page === left.b.record.page ? 1 : 0
    const rightSamePage = right.a.record.page === right.b.record.page ? 1 : 0
    if (leftSamePage !== rightSamePage) return leftSamePage - rightSamePage
    return compareIds(left.a.record.id, right.a.record.id) || compareIds(left.b.record.id, right.b.record.id)
  })

  const pairs = candidates.slice(0, maxPairs).map(({ a, b, shared, similarity, samples }) => {
    // suggested 只按 createdAt：通常先看旧的，不表示新的就是对的。
    const aOlder = String(a.record.createdAt ?? '') <= String(b.record.createdAt ?? '')
    return {
      a: { id: a.record.id, page: a.record.page, heading: a.record.heading },
      b: { id: b.record.id, page: b.record.page, heading: b.record.heading },
      shared,
      similarity,
      samples,
      suggested: aOlder
        ? { old: a.record.id, new: b.record.id }
        : { old: b.record.id, new: a.record.id },
    }
  })
  return { total: candidates.length, pairs }
}
