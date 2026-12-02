/**
 * 混合检索（2026-12-02）：知识页 BM25 + 原话节 FTS5，只出一个结果列表。
 *
 * 两个索引仍分开存；这里只做排序融合。默认 RRF，不直接相加两边原始分
 * （BM25 和 FTS5 bm25 量纲不同，直接加会一边吃掉另一边）。
 */
import { openRawIndex } from './raw-index.js'

const DEFAULTS = {
  limit: 8,
  knowledgeWeight: 0.5,
  rawWeight: 0.5,
  k: 60,
  method: 'rrf', // rrf | score
}

function normalize(scores) {
  if (scores.length === 0) return []
  const min = Math.min(...scores)
  const max = Math.max(...scores)
  if (max === min) return scores.map(() => 1)
  return scores.map((value) => (value - min) / (max - min))
}

/**
 * 检索并融合。
 * @param store - 记忆 Store（用 searchHits / root）
 * @param query - 查询
 * @param options - limit / weights / method / scope / fromTurn / toTurn / index
 * @returns `{ terms, items }`，item.source = knowledge | raw
 */
export async function hybridSearch(store, query, options = {}) {
  const cfg = { ...DEFAULTS, ...(options ?? {}) }
  const limit = Math.max(1, Math.min(20, Number(cfg.limit)))
  const text = String(query ?? '').trim()
  const terms = text === '' ? [] : String(text).toLowerCase().split(/\s+/).filter(Boolean)
  const kw = Math.max(0, Number(cfg.knowledgeWeight))
  const rw = Math.max(0, Number(cfg.rawWeight))
  const knowledge = text === '' ? [] : (store.searchHits(text, cfg.scope, { session: cfg.session }).hits ?? [])
  let index = cfg.index ?? null
  let owns = false
  if (index === null) {
    try { index = await openRawIndex(store.root); owns = true } catch { index = null }
  }
  try {
    const raw = index === null ? [] : index.search(text, {
      limit: Math.max(limit * 3, 12),
      fromTurn: cfg.fromTurn,
      toTurn: cfg.toTurn,
      session: cfg.session,
    })
    const kHits = knowledge.slice(0, Math.max(limit * 3, 12))
    const rHits = raw.slice(0, Math.max(limit * 3, 12))
    const items = []
    if (cfg.method === 'score') {
      const kNorm = normalize(kHits.map((hit) => Number(hit.score ?? 0)))
      const rNorm = normalize(rHits.map((hit) => Number(hit.score ?? 0)))
      kHits.forEach((hit, i) => items.push({
        source: 'knowledge',
        page: String(hit.rel ?? ''),
        sessions: Array.isArray(hit.sessions) ? hit.sessions : [],
        score: kw * (kNorm[i] ?? 0),
        lines: Array.isArray(hit.picked) ? hit.picked.slice(0, 3) : [],
      }))
      rHits.forEach((hit, i) => items.push({
        source: 'raw',
        page: hit.page,
        session: hit.session,
        heading: hit.heading,
        turnFrom: hit.turnFrom,
        turnTo: hit.turnTo,
        seqFrom: hit.seqFrom,
        seqTo: hit.seqTo,
        snippet: hit.snippet,
        score: rw * (rNorm[i] ?? 0),
      }))
    } else {
      kHits.forEach((hit, i) => items.push({
        source: 'knowledge',
        page: String(hit.rel ?? ''),
        sessions: Array.isArray(hit.sessions) ? hit.sessions : [],
        // RRF：知识页权重 = 1 - rawWeight
        score: kw / (Number(cfg.k) + i + 1),
        lines: Array.isArray(hit.picked) ? hit.picked.slice(0, 3) : [],
      }))
      rHits.forEach((hit, i) => items.push({
        source: 'raw',
        page: hit.page,
        session: hit.session,
        heading: hit.heading,
        turnFrom: hit.turnFrom,
        turnTo: hit.turnTo,
        seqFrom: hit.seqFrom,
        seqTo: hit.seqTo,
        snippet: hit.snippet,
        score: rw / (Number(cfg.k) + i + 1),
      }))
    }
    items.sort((a, b) => b.score - a.score || (a.source < b.source ? -1 : 1))
    const max = items[0]?.score || 1
    return { terms, items: items.slice(0, limit).map((item) => ({ ...item, score: Math.round((item.score / max) * 1000) / 1000 })) }
  } finally {
    if (owns && index !== null) index.close()
  }
}

export { DEFAULTS as HYBRID_DEFAULTS }
