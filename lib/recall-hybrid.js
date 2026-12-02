/** 唯一检索入口：知识页 BM25 + 原话节 FTS5，RRF 融合后输出。 */
import { hybridSearch } from './hybrid-search.js'
import { bumpMetric } from './metrics.js'
import { clip } from './text.js'

function format(item) {
  if (item.source === 'knowledge') {
    const lines = Array.isArray(item.lines) && item.lines.length > 0 ? item.lines.join('\n') : '（命中页，细节按需读页）'
    return `## 知识：${item.page}\n${lines}`
  }
  const range = item.turnFrom === item.turnTo ? `turn ${item.turnFrom}` : `turn ${item.turnFrom}-${item.turnTo}`
  return `## 原话：${range}（seq ${item.seqFrom}-${item.seqTo}）\n${item.snippet}`
}

/** 给 mem_recall 用；返回和旧 recall 兼容的 `{status,result,more}`。 */
export async function hybridRecall(store, query, scope = undefined) {
  bumpMetric(store.root, 'recall')
  const limit = Math.max(1, Number(store.config?.maxRecallResults ?? 6))
  const { terms, items } = await hybridSearch(store, query, { limit, scope, knowledgeWeight: 0.5, rawWeight: 0.5 })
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
