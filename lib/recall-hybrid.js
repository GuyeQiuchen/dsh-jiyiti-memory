/** 唯一检索入口：知识页 BM25 + 原话节 FTS5，RRF 融合后输出。 */
import { hybridSearch } from './hybrid-search.js'
import { bumpMetric } from './metrics.js'
import { clip } from './text.js'

function format(item) {
  if (item.source === 'knowledge') {
    const lines = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join('\n') : '（命中页，细节按需读页）'
    const sessions = Array.isArray(item.sessions) ? item.sessions.map((value) => String(value).slice(-8)).filter(Boolean) : []
    const label = sessions.length === 0 ? '' : ` · 会话 ${sessions.join(',')}`
    return `## 知识：${item.page}${label}\n${lines}`
  }
  const range = item.turnFrom === item.turnTo ? `turn ${item.turnFrom}` : `turn ${item.turnFrom}-${item.turnTo}`
  const session = String(item.session ?? '').trim()
  const label = session === '' ? '' : ` · 会话 ${session}`
  return `## 原话：${range}（seq ${item.seqFrom}-${item.seqTo}）${label}\n${item.snippet}`
}

/** 给 mem_recall 用；返回和旧 recall 兼容的 `{status,result,more}`。 */
export async function hybridRecall(store, query, scope = undefined, options = {}) {
  bumpMetric(store.root, 'recall')
  const limit = Math.max(1, Number(store.config?.maxRecallResults ?? 6))
  const requested = String(options?.sessions ?? 'current')
  const active = String(store.activeSession ?? '').replace(/[^A-Za-z0-9_-]/g, '')
  const session = requested === 'all' ? undefined
    : requested === 'current' ? (active === '' ? undefined : active.slice(-8))
      : requested.replace(/[^A-Za-z0-9_-]/g, '').slice(-8)
  const { terms, items } = await hybridSearch(store, query, { limit, scope, knowledgeWeight: 0.5, rawWeight: 0.5, session })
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
