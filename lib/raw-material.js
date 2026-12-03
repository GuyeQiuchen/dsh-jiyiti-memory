/**
 * 原话素材（2026-12-03）：把 journal/raw 的节读成整理引擎的原料。
 *
 * 只读；不写页，不改索引。原话页是 Markdown 原文，SQLite 只是检索索引，
 * 这里直接读页面，和 raw_search 走的是同一份原文。
 *
 * 归组规则：同一天内 turn 相邻（默认差 <= 2）的原话节放一组；
 * 每组有上限，避免一份草案把整段历史都塞进来。
 */
import { parseRawPage } from './raw-index.js'

const DEFAULTS = {
  maxPages: 20,
  maxSections: 30,
  maxChars: 6000,
  maxTurnGap: 2,
  maxGroupEntries: 6,
  maxGroupChars: 2400,
}

function clip(value, max) {
  const text = String(value ?? '').trim()
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

/** 从页面路径取会话短 id；不是原话页返回空串。 */
export function rawPageSession(page) {
  const match = /^journal\/raw\/([^/]+)\//.exec(String(page ?? ''))
  return match === null ? '' : String(match[1])
}

/** 从页面路径或 frontmatter 取日期。 */
export function rawPageDate(page, text = '') {
  const front = /^---[\s\S]*?\n---/.exec(String(text ?? ''))
  const dateLine = front === null ? null : /\bdate:\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(front[0])
  if (dateLine !== null) return dateLine[1]
  const match = /(?:^|\/)([0-9]{4}-[0-9]{2}-[0-9]{2})(?:\/|$)/.exec(String(page ?? ''))
  return match === null ? '' : match[1]
}

/** 原话节的第一句用户话，当这一节的标题。 */
export function rawSectionTitle(text) {
  const body = String(text ?? '')
  const user = /\[seq\s+\d+\]\s*用户[:：]\s*([^\n]+)/.exec(body)
  if (user !== null) return clip(user[1], 60)
  const line = body.split(/\r?\n/).map((item) => item.trim()).find((item) => item !== '')
  return clip(line ?? '', 60)
}

/**
 * 读原话页，返回可供整理引擎使用的节。
 * @param store - 记忆 Store（用 listRawPages / read）。
 * @param options - `{ session, maxPages, maxSections, maxChars }`
 *   session 为短 id 或完整会话 id；不填时用 store.activeSession。
 * @returns `{ page, date, turnFrom, turnTo, seqFrom, seqTo, title, text, chars }[]`
 */
export function collectRawMaterial(store, options = {}) {
  const cfg = { ...DEFAULTS, ...(options ?? {}) }
  const source = Object.hasOwn(options ?? {}, 'session') ? options.session : store?.activeSession
  const active = String(source ?? '').replace(/[^A-Za-z0-9_-]/g, '')
  // 没有当前会话就不取原话：宁可这份草案没有 D 段，也不把分会话的对话混进来。
  if (active === '') return []
  const session = active.slice(-8)
  const pages = (typeof store?.listRawPages === 'function' ? store.listRawPages() : [])
    .filter((page) => session === '' || rawPageSession(page) === session)
    .slice(-Math.max(1, Number(cfg.maxPages) || DEFAULTS.maxPages))
  const out = []
  let total = 0
  for (const page of pages) {
    let text = ''
    try {
      text = store.read(page)
    } catch {
      continue
    }
    const date = rawPageDate(page, text)
    for (const section of parseRawPage(page, text)) {
      const body = String(section.text ?? '').trim()
      if (body === '') continue
      const chars = body.length
      if (out.length >= cfg.maxSections || total + chars > cfg.maxChars) break
      out.push({
        page,
        date,
        turnFrom: section.turnFrom,
        turnTo: section.turnTo,
        seqFrom: section.seqFrom,
        seqTo: section.seqTo,
        title: rawSectionTitle(body),
        text: body,
        chars,
      })
      total += chars
    }
    if (out.length >= cfg.maxSections || total >= cfg.maxChars) break
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.turnFrom - b.turnFrom)
}

/**
 * 把原话节按日期 + turn 邻近度归组。
 * @param entries - collectRawMaterial 的结果。
 * @param options - `{ maxTurnGap, maxGroupEntries, maxGroupChars }`
 * @returns 草案里的 rawDrafts。
 */
export function groupRawMaterial(entries, options = {}) {
  const cfg = { ...DEFAULTS, ...(options ?? {}) }
  const list = Array.isArray(entries) ? [...entries] : []
  list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.turnFrom - b.turnFrom)
  const groups = []
  let current = null
  for (const entry of list) {
    const canJoin = current !== null
      && current.date === entry.date
      && entry.turnFrom - current.turnTo <= cfg.maxTurnGap
      && current.entries.length < cfg.maxGroupEntries
      && current.chars + entry.chars <= cfg.maxGroupChars
    if (canJoin) {
      current.entries.push(entry)
      current.turnTo = Math.max(current.turnTo, entry.turnTo)
      current.chars += entry.chars
      continue
    }
    current = {
      date: entry.date,
      turnFrom: entry.turnFrom,
      turnTo: entry.turnTo,
      chars: entry.chars,
      entries: [entry],
    }
    groups.push(current)
  }
  return groups.map((group) => ({
    origin: 'raw',
    title: `原话 ${group.date} turn ${group.turnFrom}-${group.turnTo}`,
    date: group.date,
    count: group.entries.length,
    chars: group.chars,
    body: group.entries.map((entry) => `### turn ${entry.turnFrom}\n${entry.text}`).join('\n\n'),
    sources: group.entries.map((entry) => ({
      date: entry.date,
      title: entry.title,
      page: entry.page,
      turnFrom: entry.turnFrom,
      turnTo: entry.turnTo,
      seqFrom: entry.seqFrom,
      seqTo: entry.seqTo,
    })),
  }))
}

export { DEFAULTS as RAW_MATERIAL_DEFAULTS }
