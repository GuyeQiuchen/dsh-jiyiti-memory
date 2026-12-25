/**
 * 原话页的节级索引（2026-12-02）。
 *
 * 原文永远在 journal/raw/**.md；这里只是可重建的 SQLite + FTS5 索引。
 * 中文按「词 + 单字」两次切分后进 FTS5（2026-12-12）：
 *   词（词表最大匹配）给精度，「记忆体」不会退化成「记忆」「体」；
 *   单字保覆盖，词表里没有的「溯」「逐级退」也能命中。
 * 之前只有二元组，单字查询只命中"前后是空格/标点"的那几行（「溯」98 节里只中 4 节）。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { segmentWords } from './cjk.js'

const SCHEMA_VERSION = '2'

/** 中文切成「词 + 单字」，英文/数字小写保留连续串（长度 ≥ 2）。 */
export function searchText(text) {
  const value = String(text ?? '').toLowerCase()
  const out = []
  for (const run of value.match(/[\u3400-\u9fff]+/gu) ?? []) {
    out.push(...segmentWords(run))
    for (const ch of run) out.push(ch)
  }
  for (const run of value.match(/[a-z0-9]+/gu) ?? []) if (run.length >= 2) out.push(run)
  return out.join(' ')
}

/** 页内一个节的稳定 id：同一页同一标题同一 seq 不重复。 */
function sectionId(page, heading, index) {
  return createHash('sha1').update(`${page}\u0000${heading}\u0000${index}`).digest('hex').slice(0, 20)
}

/** 解析一页 Markdown 为节；只认 `## turn ...`，正文按行保留。 */
export function parseRawPage(page, text) {
  const source = String(text ?? '')
  const lines = source.split(/\r?\n/)
  const sections = []
  let current = null
  const flush = () => {
    if (current === null) return
    const heading = current.heading.trim()
    const turn = Number((heading.match(/^turn\s+(\d+)/i) ?? [])[1] ?? 0)
    const body = current.lines.join('\n').trim()
    const seqs = [...body.matchAll(/\[seq\s+(\d+)\]/g)].map((m) => Number(m[1]))
    if (turn > 0 && body !== '' && seqs.length > 0) {
      sections.push({
        id: sectionId(page, heading, sections.length),
        page,
        heading,
        turnFrom: turn,
        turnTo: turn,
        seqFrom: Math.min(...seqs),
        seqTo: Math.max(...seqs),
        text: body,
        chars: body.length,
      })
    }
    current = null
  }
  for (const line of lines) {
    if (line.startsWith('## turn ')) { flush(); current = { heading: line.slice(3).trim(), lines: [] }; continue }
    if (current !== null) current.lines.push(line)
  }
  flush()
  return sections
}

/** 打开索引；node:sqlite 不可用时返回 null，写页仍继续。 */
export async function openRawIndex(root) {
  let DatabaseSync
  try { ({ DatabaseSync } = await import('node:sqlite')) } catch { return null }
  const dir = path.join(String(root ?? ''), '.memory')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(path.join(dir, 'raw-index.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS sections (
      id TEXT PRIMARY KEY,
      page TEXT NOT NULL,
      heading TEXT NOT NULL,
      turn_from INTEGER NOT NULL,
      turn_to INTEGER NOT NULL,
      seq_from INTEGER NOT NULL,
      seq_to INTEGER NOT NULL,
      text TEXT NOT NULL,
      search_text TEXT NOT NULL,
      chars INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS sections_fts USING fts5(
      section_id UNINDEXED,
      heading,
      body,
      tokenize = 'unicode61'
    );
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  const getMeta = (key) => {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
    return row === undefined ? null : String(row.value)
  }
  const setMeta = (key, value) => {
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value))
  }
  let stale = false
  if (getMeta('schemaVersion') !== SCHEMA_VERSION) {
    db.exec('DELETE FROM sections_fts; DELETE FROM sections;')
    setMeta('schemaVersion', SCHEMA_VERSION)
    stale = true
  }
  const api = {
    db,
    getMeta,
    setMeta,
    close: () => { try { db.close() } catch { /* 已关不重复报 */ } },
    /** 一页的节整页替换；失败回滚，页面文件不受影响。 */
    indexPage(page, sections, meta = {}) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const old = db.prepare('SELECT id FROM sections WHERE page = ?').all(page)
        const dropFts = db.prepare('DELETE FROM sections_fts WHERE section_id = ?')
        for (const row of old) dropFts.run(row.id)
        db.prepare('DELETE FROM sections WHERE page = ?').run(page)
        const insert = db.prepare('INSERT OR REPLACE INTO sections(id,page,heading,turn_from,turn_to,seq_from,seq_to,text,search_text,chars,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        const fts = db.prepare('INSERT INTO sections_fts(section_id,heading,body) VALUES(?,?,?)')
        const now = new Date().toISOString()
        for (const section of sections) {
          insert.run(section.id, page, section.heading, section.turnFrom, section.turnTo, section.seqFrom, section.seqTo, section.text, searchText(section.text), section.chars, now)
          fts.run(section.id, searchText(section.heading), searchText(section.text))
        }
        for (const [key, value] of Object.entries(meta)) setMeta(key, value)
        db.exec('COMMIT')
      } catch (error) {
        try { db.exec('ROLLBACK') } catch { /* 事务可能已结束 */ }
        throw error
      }
    },
    /** 全量重建：先解析页面，再由调用方传入。 */
    rebuild(pages) {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec('DELETE FROM sections_fts; DELETE FROM sections;')
        const insert = db.prepare('INSERT OR REPLACE INTO sections(id,page,heading,turn_from,turn_to,seq_from,seq_to,text,search_text,chars,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        const fts = db.prepare('INSERT INTO sections_fts(section_id,heading,body) VALUES(?,?,?)')
        const now = new Date().toISOString()
        let count = 0
        for (const page of pages) {
          for (const section of page.sections) {
            insert.run(section.id, page.page, section.heading, section.turnFrom, section.turnTo, section.seqFrom, section.seqTo, section.text, searchText(section.text), section.chars, now)
            fts.run(section.id, searchText(section.heading), searchText(section.text))
            count += 1
          }
        }
        setMeta('schemaVersion', SCHEMA_VERSION)
        db.exec('COMMIT')
        return count
      } catch (error) {
        try { db.exec('ROLLBACK') } catch { /* 事务可能已结束 */ }
        throw error
      }
    },
    search(query, options = {}) {
      const limit = Math.max(1, Math.min(50, Number(options.limit ?? 8)))
      const fromTurn = Number.isInteger(options.fromTurn) ? options.fromTurn : null
      const toTurn = Number.isInteger(options.toTurn) ? options.toTurn : null
      const session = String(options.session ?? '').replace(/[^A-Za-z0-9_-]/g, '')
      const filter = []
      const params = []
      if (fromTurn !== null) { filter.push('s.turn_to >= ?'); params.push(fromTurn) }
      if (toTurn !== null) { filter.push('s.turn_from <= ?'); params.push(toTurn) }
      // 原话页路径形如 journal/raw/<会话短id>/...；传 session 就只看该会话，不传则不按会话过滤。
      if (session !== '') { filter.push('s.page LIKE ?'); params.push(`journal/raw/${session}/%`) }
      const where = filter.length > 0 ? ` AND ${filter.join(' AND ')}` : ''
      const text = String(query ?? '').trim()
      if (text === '') {
        const rows = db.prepare(`SELECT s.* FROM sections s WHERE 1=1${where} ORDER BY s.turn_from DESC, s.seq_from DESC LIMIT ?`).all(...params, limit)
        return rows.map((row) => ({ ...shape(row), snippet: makeSnippet(row.text, ''), score: 0 }))
      }
      const tokens = searchText(text).split(' ').filter(Boolean)
      if (tokens.length === 0) return []
      const match = (joiner) => tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(joiner)
      let rows = db.prepare(`SELECT s.*, bm25(sections_fts, 3.0, 1.0) AS rank FROM sections_fts JOIN sections s ON s.id = sections_fts.section_id WHERE sections_fts MATCH ?${where} ORDER BY rank ASC LIMIT ?`).all(match(' AND '), ...params, limit)
      if (rows.length === 0 && tokens.length > 1) {
        rows = db.prepare(`SELECT s.*, bm25(sections_fts, 3.0, 1.0) AS rank FROM sections_fts JOIN sections s ON s.id = sections_fts.section_id WHERE sections_fts MATCH ?${where} ORDER BY rank ASC LIMIT ?`).all(match(' OR '), ...params, limit)
      }
      return rows.map((row) => ({ ...shape(row), snippet: makeSnippet(row.text, text), score: Math.round((-Number(row.rank ?? 0)) * 1000) / 1000 }))
    },
  }

  // 切法版本变了（老索引是二元组）：清空后立刻从磁盘重建，别让检索空着。
  if (stale) {
    const pages = []
    const base = path.join(String(root ?? ''), 'journal', 'raw')
    try {
      for (const rel of readdirSync(base, { recursive: true })) {
        const name = String(rel)
        if (!name.endsWith('.md')) continue
        const page = `journal/raw/${name.split(path.sep).join('/')}`
        pages.push({ page, sections: parseRawPage(page, readFileSync(path.join(base, name), 'utf8')) })
      }
      if (pages.length > 0) api.rebuild(pages)
    } catch { /* 磁盘上还没有原话页：下次写入时会自然补齐 */ }
  }
  return api
}

function sessionOfPage(page) {
  const match = /^journal\/raw\/([^/]+)\//.exec(String(page ?? ''))
  return match === null ? '' : String(match[1])
}

function shape(row) {
  return {
    page: String(row.page),
    session: sessionOfPage(row.page),
    heading: String(row.heading),
    turnFrom: Number(row.turn_from),
    turnTo: Number(row.turn_to),
    seqFrom: Number(row.seq_from),
    seqTo: Number(row.seq_to),
  }
}

/** 取一段正文的"题头"：去掉代码块与 markdown 记号，截到第一句结束。 */
export function headOf(text, max = 110) {
  const flat = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cut = /^[\s\S]{0,110}?[。！？!?]/.exec(flat)
  const picked = cut === null ? flat : cut[0]
  return picked.length <= max ? picked : `${picked.slice(0, max)}…`
}

/** 把一节拆成 `[seq N] 用户/助手：…` 的行（续行并进上一行）。 */
export function sectionLines(text) {
  const out = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*\[seq\s+(\d+)\]\s*(用户|助手)\s*[:：]\s*(.*)$/.exec(line)
    if (match !== null) {
      out.push({ seq: match[1], role: match[2], body: match[3] })
      continue
    }
    if (out.length > 0 && line.trim() !== '') out[out.length - 1].body += `\n${line.trim()}`
  }
  return out
}

/**
 * 节摘录（2026-12-10 主人定）：命中在哪一方，就给那一方的第一句话，
 * 再补上另一方的开头——模型一眼能看出"这节在谈什么、谁在说"。
 * 解析不出 [seq] 行（老页/手工页）时退回窗口截取。
 */
export function makeSnippet(text, query) {
  const body = String(text ?? '')
  const lines = sectionLines(body)
  if (lines.length === 0) return legacySnippet(body, query)
  const tokens = searchText(query).split(' ').filter(Boolean)
  let hit = lines[0]
  for (const token of tokens) {
    const found = lines.find((item) => item.body.includes(token))
    if (found !== undefined) { hit = found; break }
  }
  const partner = hit.role === '用户'
    ? lines.find((item) => item.role === '助手')
    : lines.find((item) => item.role === '用户')
  const rows = [`[seq ${hit.seq}] ${hit.role}：${headOf(hit.body)}`]
  if (partner !== undefined && partner !== hit) rows.push(`[seq ${partner.seq}] ${partner.role}：${headOf(partner.body)}`)
  return rows.join('\n')
}

/** 老格式兜底：命中词前 50 字、后 150 字的窗口。 */
function legacySnippet(text, query) {
  const body = String(text ?? '')
  const raw = String(query ?? '').trim()
  let at = raw === '' ? -1 : body.toLowerCase().indexOf(raw.toLowerCase())
  if (at < 0) {
    for (const token of searchText(raw).split(' ').filter(Boolean)) {
      at = body.toLowerCase().indexOf(token)
      if (at >= 0) break
    }
  }
  if (at < 0) at = 0
  const start = Math.max(0, at - 50)
  const end = Math.min(body.length, at + 150)
  return `${start > 0 ? '…' : ''}${body.slice(start, end).replace(/\s+/g, ' ')}${end < body.length ? '…' : ''}`
}
