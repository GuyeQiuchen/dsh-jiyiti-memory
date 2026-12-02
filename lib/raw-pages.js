/**
 * 原话页写入器（2026-12-02）。
 *
 * 只收 user / assistant 的可见 text，按 turn 分节；页是容器，节是检索单位。
 * 页面写完再写 SQLite；SQL 失败不回滚页面，下次按同一 turn 重写并重建索引。
 */
import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './fs-atomic.js'
import { today } from './day.js'
import { openRawIndex, parseRawPage } from './raw-index.js'

const RAW_DEFAULTS = {
  targetChars: 4500,
  maxChars: 6000,
  maxTurns: 20,
  dir: 'journal/raw',
}

function sessionEvents(session, fromSeq, toSeq) {
  if (session === null || session === undefined) return []
  if (typeof session.snapshotEvents === 'function') {
    return fromSeq === undefined ? (session.snapshotEvents() ?? []) : (session.snapshotEvents(fromSeq, toSeq) ?? [])
  }
  const all = Array.isArray(session.events) ? session.events : []
  return fromSeq === undefined ? all : all.filter((event) => Number(event?.seq) >= fromSeq && Number(event?.seq) < toSeq)
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n')
}

/** 从事件流里抽出完整 turn：turn/start..turn/end 之间，只收真实 user 和 assistant text。 */
export function extractTurns(events) {
  const turns = []
  let current = null
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type === 'turn/start') {
      current = { turn: Number(event.data?.turn), startSeq: Number(event.seq), blocks: [] }
      continue
    }
    if (event?.type === 'turn/end') {
      if (current !== null && Number(event.data?.turn) === current.turn) {
        const blocks = current.blocks.filter((block) => block.text.trim() !== '')
        if (blocks.length > 0) {
          turns.push({
            turn: current.turn,
            seqFrom: Math.min(...blocks.map((block) => block.seq)),
            seqTo: Math.max(...blocks.map((block) => block.seq)),
            chars: blocks.reduce((sum, block) => sum + block.text.length, 0),
            blocks,
          })
        }
      }
      current = null
      continue
    }
    if (current === null) continue
    if (event?.type === 'user/message') {
      if (event.data?.source?.kind !== 'user') continue
      const text = textOf(event.data?.content)
      if (text !== '') current.blocks.push({ seq: Number(event.seq), role: '用户', text })
      continue
    }
    if (event?.type === 'assistant/message') {
      if (Number(event.data?.turn) !== current.turn) continue
      const text = textOf(event.data?.message?.content)
      if (text !== '') current.blocks.push({ seq: Number(event.seq), role: '助手', text })
    }
  }
  return turns
}

/** 把一段长文本按段落切成不超过 max 的块；不截断，只换块。 */
function splitText(text, max) {
  const source = String(text)
  if (source.length <= max) return [source]
  const parts = []
  let rest = source
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max)
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max)
    if (cut < max * 0.5) cut = max
    // 避免切断代理对
    if (cut > 0 && /[\uD800-\uDBFF]/.test(rest[cut - 1] ?? '')) cut -= 1
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest !== '') parts.push(rest)
  return parts
}

/** 一轮超长时拆成多个 part；每 part 仍带同一个 turn 和真实 seq。 */
function splitTurn(turn, maxChars) {
  const parts = []
  let current = []
  let currentChars = 0
  const push = (block) => {
    const room = maxChars - currentChars
    if (current.length > 0 && block.text.length > room) {
      parts.push(current)
      current = []
      currentChars = 0
    }
    if (block.text.length > maxChars) {
      if (current.length > 0) { parts.push(current); current = []; currentChars = 0 }
      for (const piece of splitText(block.text, maxChars)) {
        parts.push([{ ...block, text: piece }])
      }
      return
    }
    current.push(block)
    currentChars += block.text.length
  }
  for (const block of turn.blocks) push(block)
  if (current.length > 0) parts.push(current)
  return parts.map((blocks, index) => ({
    turn: turn.turn,
    part: index + 1,
    parts: parts.length,
    blocks,
    chars: blocks.reduce((sum, block) => sum + block.text.length, 0),
    seqFrom: Math.min(...blocks.map((block) => block.seq)),
    seqTo: Math.max(...blocks.map((block) => block.seq)),
  }))
}

/** 按回合边界装箱：目标 4500、硬上限 6000、最多 20 轮。 */
export function packPages(turns, options = {}) {
  const cfg = { ...RAW_DEFAULTS, ...(options ?? {}) }
  const pages = []
  let page = null
  const flush = () => {
    if (page !== null && page.units.length > 0) pages.push(page)
    page = null
  }
  const ensure = () => {
    if (page === null) page = { units: [], turns: new Set(), chars: 0 }
  }
  const splitLimit = Math.max(800, cfg.maxChars - 300)
  for (const turn of Array.isArray(turns) ? turns : []) {
    const units = turn.chars > splitLimit ? splitTurn(turn, splitLimit) : [{ ...turn, part: 1, parts: 1 }]
    for (const unit of units) {
      ensure()
      const nextTurns = new Set(page.turns)
      nextTurns.add(unit.turn)
      const overhead = 300 + page.units.length * 15
      if (page.units.length > 0 && (page.chars + unit.chars + overhead > cfg.maxChars || nextTurns.size > cfg.maxTurns)) flush()
      ensure()
      page.units.push(unit)
      page.turns.add(unit.turn)
      page.chars += unit.chars
      if (page.turns.size >= cfg.maxTurns) flush()
    }
  }
  flush()
  return pages.map((item, index) => {
    const units = item.units
    return {
      index,
      units,
      turnFrom: Math.min(...units.map((unit) => unit.turn)),
      turnTo: Math.max(...units.map((unit) => unit.turn)),
      seqFrom: Math.min(...units.map((unit) => unit.seqFrom)),
      seqTo: Math.max(...units.map((unit) => unit.seqTo)),
      chars: item.chars,
      turnCount: item.turns.size,
    }
  })
}

function headingOf(unit) {
  return unit.parts > 1 ? `turn ${unit.turn}（${unit.part}/${unit.parts}）` : `turn ${unit.turn}`
}

/** 渲染一页；sections 与页面正文一一对应，供索引直接使用。 */
export function renderPage(page, date = today()) {
  const title = `原话 turn ${page.turnFrom}-${page.turnTo}`
  const head = [
    '---',
    `title: ${title}`,
    `date: ${date}`,
    'type: raw-dialogue',
    `turnFrom: ${page.turnFrom}`,
    `turnTo: ${page.turnTo}`,
    `seqFrom: ${page.seqFrom}`,
    `seqTo: ${page.seqTo}`,
    '---',
    '',
    `# ${title}`,
    '',
    '> 来源：session log；只收 user / assistant 正文；工具细节按 seq 取。',
    '',
  ].join('\n')
  const sections = []
  const body = []
  for (const unit of page.units) {
    const heading = headingOf(unit)
    const lines = unit.blocks.map((block) => `[seq ${block.seq}] ${block.role}：${block.text}`)
    const sectionText = lines.join('\n')
    body.push(`## ${heading}`, '', sectionText, '')
    sections.push({
      id: `${title}:${heading}`,
      heading,
      turnFrom: unit.turn,
      turnTo: unit.turn,
      seqFrom: unit.seqFrom,
      seqTo: unit.seqTo,
      text: sectionText,
      chars: sectionText.length,
    })
  }
  const text = `${head}${body.join('\n')}`.replace(/\n{3,}$/g, '\n\n')
  return { text, sections, title }
}

/** 页内每个 seq 和正文都要出现；失败不写状态，下次重试。 */
export function verifyPage(text, page) {
  const value = String(text ?? '')
  for (const unit of page.units) {
    for (const block of unit.blocks) {
      if (!value.includes(block.text)) throw new Error(`raw page missing text for seq ${block.seq}`)
      if (!value.includes(`[seq ${block.seq}]`)) throw new Error(`raw page missing seq ${block.seq}`)
    }
  }
  return true
}

function sessionKey(session) {
  const id = String(session?.id ?? session?.sessionId ?? 'session').replace(/[^A-Za-z0-9_-]/g, '')
  return id === '' ? 'session' : id.slice(-8)
}

function statePath(root, key) {
  return path.join(String(root ?? ''), '.memory', `raw-writer-state-${key}.json`)
}

function readState(root, key) {
  try {
    const raw = readFileSync(statePath(root, key), 'utf8')
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeState(root, state, key) {
  const file = statePath(root, key)
  mkdirSync(path.dirname(file), { recursive: true })
  writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`)
}

/**
 * 写一段新完成的 turn。
 * @param mode - off / shadow / on；shadow 只算不写。
 * @returns 统计；失败抛错，由调用方记录，不影响主流程。
 */
const queues = new Map()

/** 同一会话串行写，避免两个 turn/end 同时读改写 state。 */
export function runRawPages(args) {
  const key = `${String(args?.store?.root ?? '')}\u0000${sessionKey(args?.session)}`
  const prev = queues.get(key) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => runRawPagesInner(args))
  queues.set(key, next)
  next.finally(() => { if (queues.get(key) === next) queues.delete(key) }).catch(() => {})
  return next
}

async function runRawPagesInner({ store, session, event, config = {}, mode = 'off' }) {
  if (mode !== 'shadow' && mode !== 'on') return { status: 'off' }
  const currentTurn = Number(event?.data?.turn)
  if (!Number.isInteger(currentTurn) || currentTurn < 1) return { status: 'no-turn' }
  const key = sessionKey(session)
  if (Number(session?.header?.delegationDepth ?? 0) > 0) return { status: 'subagent' }
  const state = readState(store.root, key)
  const lastTurn = Number.isInteger(state.lastTurn) ? state.lastTurn : currentTurn - 1
  const fromSeq = Number.isInteger(state.lastSeq) && state.lastSeq > 0 ? state.lastSeq + 1 : undefined
  const events = sessionEvents(session, fromSeq, Number(event?.seq) + 1)
  const newTurns = extractTurns(events).filter((turn) => turn.turn > lastTurn && turn.turn <= currentTurn)
  const cfg = {
    targetChars: Number(config.rawPageTargetChars ?? RAW_DEFAULTS.targetChars),
    maxChars: Number(config.rawPageMaxChars ?? RAW_DEFAULTS.maxChars),
    maxTurns: Number(config.rawPageMaxTurns ?? RAW_DEFAULTS.maxTurns),
    dir: String(config.rawPageDir ?? RAW_DEFAULTS.dir),
  }
  const buffered = Array.isArray(state.buffer) ? state.buffer : []
  const merged = new Map()
  for (const turn of [...buffered, ...newTurns]) merged.set(Number(turn.turn), turn)
  const allTurns = [...merged.values()].sort((a, b) => a.turn - b.turn)
  if (allTurns.length === 0) return { status: 'empty', lastTurn }
  const pages = packPages(allTurns, cfg)
  const first = pages[0]
  const force = pages.length > 1 || (first !== undefined && (first.chars >= cfg.targetChars || first.turnCount >= cfg.maxTurns || first.units.some((unit) => unit.parts > 1)))
  if (mode === 'shadow') return { status: 'shadow', pages: pages.length, chars: pages.reduce((sum, page) => sum + page.chars, 0), force }
  if (!force) {
    writeState(store.root, {
      lastTurn: allTurns.at(-1).turn,
      lastSeq: allTurns.at(-1).seqTo,
      lastPage: String(state.lastPage ?? ''),
      pendingPages: Array.isArray(state.pendingPages) ? state.pendingPages : [],
      buffer: allTurns,
      updatedAt: new Date().toISOString(),
    }, key)
    return { status: 'buffered', turns: allTurns.length, chars: pages.reduce((sum, page) => sum + page.chars, 0) }
  }
  const date = today()
  const written = []
  const pending = Array.isArray(state.pendingPages) ? [...state.pendingPages] : []
  let index = null
  if (mode === 'on') {
    try { index = await openRawIndex(store.root) } catch { index = null }
  }
  try {
    // 上一次页面写成功但索引失败：先把待补页补上，再写新页。
    if (mode === 'on' && index !== null && pending.length > 0) {
      for (const rel of [...pending]) {
        try {
          const text = store.read(rel)
          if (text === '') { pending.splice(pending.indexOf(rel), 1); continue }
          const sections = parseRawPage(rel, text)
          for (const section of sections) section.id = `${rel}:${section.heading}`
          index.indexPage(rel, sections)
          pending.splice(pending.indexOf(rel), 1)
        } catch { /* 留到下一次 */ }
      }
    }
    for (const page of pages) {
      const rendered = renderPage(page, date)
      verifyPage(rendered.text, page)
      const rel = path.posix.join(cfg.dir, key, date, `turn-${page.turnFrom}-${page.turnTo}${page.index > 0 ? `-${page.index + 1}` : ''}.md`)
      if (mode === 'on') {
        for (const section of rendered.sections) section.id = `${rel}:${section.heading}`
        store.storage.ensureDir(path.posix.dirname(rel))
        store.storage.write(rel, rendered.text)
        if (index !== null) {
          try {
            index.indexPage(rel, rendered.sections, { lastTurn: page.turnTo, lastSeq: page.seqTo })
          } catch {
            if (!pending.includes(rel)) pending.push(rel)
          }
        }
      }
      written.push({ page: rel, turns: page.turnCount, chars: page.chars, seqFrom: page.seqFrom, seqTo: page.seqTo })
    }
    if (mode === 'on') {
      writeState(store.root, {
        lastTurn: written.length > 0 ? pages.at(-1).turnTo : lastTurn,
        lastSeq: written.length > 0 ? pages.at(-1).seqTo : Number(state.lastSeq ?? 0),
        lastPage: written.at(-1)?.page ?? String(state.lastPage ?? ''),
        pendingPages: pending,
        buffer: [],
        updatedAt: new Date().toISOString(),
      }, key)
    }
    return { status: 'ok', mode, pages: written, chars: written.reduce((sum, item) => sum + item.chars, 0) }
  } finally {
    if (index !== null) index.close()
  }
}

export { RAW_DEFAULTS }
