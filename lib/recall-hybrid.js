/** 唯一检索入口：知识页 BM25 + 原话节 FTS5，RRF 融合后输出。 */
import { hybridSearch } from './hybrid-search.js'
import { bumpMetric } from './metrics.js'
import { clip } from './text.js'

const CROSS_SESSION_RAW_LIMIT = 3

function rawDate(page) {
  return /^journal\/raw\/[^/]+\/(\d{4}-\d{2}-\d{2})\//.exec(String(page ?? ''))?.[1] ?? ''
}

function itemKey(item) {
  if (item.source === 'knowledge') return `knowledge:${item.page}`
  return `raw:${item.page}:${item.turnFrom}:${item.turnTo}:${item.seqFrom}:${item.seqTo}`
}

function format(item) {
  if (item.source === 'knowledge') {
    const lines = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join('\n') : '（命中页，细节按需读页）'
    const sessions = Array.isArray(item.sessions) ? item.sessions.map((value) => String(value).slice(-8)).filter(Boolean) : []
    const label = `${sessions.length === 0 ? '' : ` · 会话 ${sessions.join(',')}`}${item.otherSession === true ? ' · 旧会话' : ''}`
    return `## 知识：${item.page}${label}\n${lines}`
  }
  const range = item.turnFrom === item.turnTo ? `turn ${item.turnFrom}` : `turn ${item.turnFrom}-${item.turnTo}`
  const session = String(item.session ?? '').trim()
  const parts = []
  if (item.otherSession === true) parts.push('旧会话')
  if (session !== '') parts.push(`会话 ${session}`)
  if (item.otherSession === true) {
    const date = rawDate(item.page)
    if (date !== '') parts.push(date)
  }
  const label = parts.length === 0 ? '' : ` · ${parts.join(' · ')}`
  return `## 原话：${range}（seq ${item.seqFrom}-${item.seqTo}）${label}\n${item.snippet}`
}

/** 给 mem_recall 用；返回和旧 recall 兼容的 `{status,result,more}`。 */
export async function hybridRecall(store, query, scope = undefined, options = {}) {
  bumpMetric(store.root, 'recall')
  const limit = Math.max(1, Number(store.config?.maxRecallResults ?? 6))
  const requested = String(options?.sessions ?? 'auto')
  const active = String(store.activeSession ?? '').replace(/[^A-Za-z0-9_-]/g, '')
  const activeShort = active === '' ? '' : active.slice(-8)
  const session = requested === 'all' ? undefined
    : requested === 'current' || requested === 'auto' ? (activeShort === '' ? undefined : activeShort)
      : requested.replace(/[^A-Za-z0-9_-]/g, '').slice(-8)
  const weights = { limit, scope, knowledgeWeight: 0.5, rawWeight: 0.5 }
  let search = await hybridSearch(store, query, { ...weights, session })
  if (requested === 'auto' && activeShort !== '' && search.items.length < limit) {
    const all = await hybridSearch(store, query, {
      ...weights,
      session: undefined,
      limit: Math.min(20, Math.max(limit * 3, 12)),
    })
    const seen = new Set(search.items.map(itemKey))
    const merged = [...search.items]
    let rawAdded = 0
    for (const item of all.items) {
      if (merged.length >= limit) break
      const key = itemKey(item)
      if (seen.has(key)) continue
      if (item.source === 'raw') {
        if (item.session === activeShort) continue
        if (rawAdded >= CROSS_SESSION_RAW_LIMIT) continue
        rawAdded += 1
      } else if (item.source !== 'knowledge') {
        continue
      }
      seen.add(key)
      merged.push({ ...item, otherSession: true })
    }
    search = { ...search, items: merged }
  }
  const { terms, items } = search
  const warning = typeof store.engineWarningText === 'function' ? store.engineWarningText() : ''
  if (!Array.isArray(terms) || terms.length === 0) {
    return { status: 'rejected', reason: 'query 不能为空', ...(warning === '' ? {} : { warning }) }
  }
  if (items.length === 0) {
    return {
      status: 'empty',
      hint: '知识页和原话页都没有命中；换关键词，或用 mem_seq 按 seq 直接读',
      ...(warning === '' ? {} : { warning }),
    }
  }
  bumpMetric(store.root, 'recallHit')
  const text = clip(items.map(format).join('\n\n'), Number(store.config?.recallMaxChars ?? 1600))
  return {
    status: 'ok',
    result: warning === '' ? text : `⚠ ${warning}\n\n${text}`,
    more: items.length >= limit,
    ...(warning === '' ? {} : { engineFallback: true }),
  }
}
