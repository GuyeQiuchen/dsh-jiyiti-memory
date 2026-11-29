/**
 * 按 seq 区间把会话原文读回来（自带，不依赖压缩插件）。
 *
 * 2026-11-22 为什么自带：记忆页里存的是「页 + 会话 + seq」，取原文这一步以前
 * 借的是鲫鱼的 jiyu_recall。可记忆体不该绑定某个压缩引擎——换成 basic、vcc 或者
 * 干脆不压缩，seq 仍然存在于宿主的 append-only 会话日志里。这层只认日志文件，
 * 谁在压缩都不影响。
 *
 * 另一个必须一起带的：seq 是**按会话**编号的。同一个数字在别的会话里是别的内容，
 * 所以取回时要带会话 id，页里也要一起记。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

/** 一次最多取回多少字符，防止一次把整段日志摊进上下文。 */
export const MAX_CHARS = 8000
/** 一次最多跨多少 seq，防止 from/to 写错把整个会话拉出来。 */
export const MAX_SPAN = 4000

function sessionsRoot() {
  const home = String(process.env.DSH_HOME ?? '').trim() || path.join(homedir(), '.dsh')
  return path.join(home, 'sessions')
}

/**
 * 找出某个会话的日志文件。
 * @param session - 会话 id（可以只给前几位）。
 * @returns 绝对路径；找不到就是空串。
 */
export function findSessionFile(session = '') {
  const root = sessionsRoot()
  if (!existsSync(root)) return ''
  const want = String(session ?? '').trim()
  const found = []
  const walk = (dir, depth) => {
    if (depth > 3) return
    let entries = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      const full = path.join(dir, name)
      let stat = null
      try {
        stat = statSync(full)
      } catch {
        continue
      }
      if (stat.isDirectory()) {
        walk(full, depth + 1)
        continue
      }
      if (!/\.jsonl(\.zstd)?$/.test(name)) continue
      found.push(full)
    }
  }
  walk(root, 0)
  if (found.length === 0) return ''
  if (want === '') return found.sort().pop() ?? ''
  // 精确匹配优先；短 token 只当前缀，且必须唯一，避免工作区名/单个字母串到别的会话。
  const idOf = (file) => sessionIdOf(file).replace(/^session-/, '')
  const w = want.replace(/^session-/, '')
  const exact = found.filter((f) => idOf(f) === w || f.includes(`session-${w}.jsonl`))
  if (exact.length > 0) return exact.sort().pop() ?? ''
  if (w.length < 6) return ''
  const prefix = found.filter((f) => idOf(f).startsWith(w) || path.basename(f).startsWith(`session-${w}`))
  if (prefix.length === 1) return prefix[0]
  return ''
}

function readLines(file) {
  try {
    const buf = readFileSync(file)
    const text = file.endsWith('.zstd') ? zlib.zstdDecompressSync(buf).toString('utf8') : buf.toString('utf8')
    return text.split('\n')
  } catch {
    // 读不了要和「区间里没有事件」分开：前者是读失败，后者只是空区间。
    return null
  }
}

/** 从日志文件推会话 id：嵌套布局取会话目录名，早期布局取 session-<id>.jsonl 的文件名。 */
export function sessionIdOf(file) {
  const name = path.basename(file)
  const matched = /^session-(.+?)\.jsonl(?:\.zstd)?$/.exec(name)
  return matched !== null ? matched[1] : path.basename(path.dirname(file))
}

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
}

function clip(text, max) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/**
 * 读 seq 区间原文。
 * @param options - `{ from, to, session, maxChars }`；maxChars=0 表示不限量（写页核对摘句时用，
 *   默认仍按 MAX_CHARS 截断，并且截断时会带 truncated=true）。
 * @returns `{ status, text, events, session, chars, truncated }`
 */
export function readSeqRange({ from = 0, to = 0, session = '', maxChars = MAX_CHARS } = {}) {
  const start = Math.max(0, Number(from) || 0)
  const end = Math.max(start, Number(to) || 0)
  if (end - start > MAX_SPAN) {
    return { status: 'rejected', code: 'span_too_large', reason: `区间太大了（最多 ${MAX_SPAN} 条），缩小 from/to` }
  }
  const file = findSessionFile(session)
  if (file === '') {
    return { status: 'not_found', reason: session === '' ? '没找到会话日志（不能确定是哪个会话）' : `没找到会话 ${session} 的日志` }
  }
  const lines = readLines(file)
  if (lines === null) {
    return { status: 'rejected', code: 'read_failed', session: sessionIdOf(file), reason: `会话日志读不了：${file}` }
  }
  // maxChars=0 = 不限；其余值按调用方上限，非法值退回默认上限。
  // 只有明确的 0 / '0' 才表示不限；null/undefined/空串都回默认上限，别把脚枪留给内部调用。
  const asked = maxChars === 0 || maxChars === '0' ? 0 : Number(maxChars)
  const unlimited = asked === 0
  const cap = unlimited ? 0 : (Number.isFinite(asked) && asked > 0 ? Math.floor(asked) : MAX_CHARS)
  const part = (text, max) => (unlimited ? text : clip(text, max))
  const rows = []
  for (const line of lines) {
    if (!line.trim()) continue
    let event = null
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    const seq = Number(event?.seq)
    if (!Number.isFinite(seq) || seq < start || seq > end) continue
    rows.push(event)
  }
  if (rows.length === 0) return { status: 'empty', reason: '这个区间里没有事件', session: sessionIdOf(file) }
  const out = []
  let used = 0
  let truncated = false
  for (const event of rows) {
    let text = ''
    if (event.type === 'user/message' || event.type === 'assistant/message') {
      const data = event.data ?? {}
      text = textOfContent(data.content ?? data.message?.content)
    } else if (event.type === 'tool/call') {
      const data = event.data ?? {}
      text = `[调用 ${data.name ?? '?'}] ${part(JSON.stringify(data.arguments ?? {}), 300)}`
    } else if (event.type === 'tool/result') {
      const data = event.data ?? {}
      text = `[结果] ${part(textOfContent(data.message?.content ?? data.content), 400)}`
    }
    if (text === '') continue
    const line = `[seq ${event.seq}] ${text}`
    if (!unlimited && used + line.length > cap) {
      truncated = true
      break
    }
    used += line.length + 1
    out.push(line)
  }
  // 区间里有事件但都没有可读文本（turn/start、图片消息等）不是「区间空」：
  // 存在性核对应当通过；摘句核对只能判「没有可读文本」。
  if (out.length === 0) {
    return { status: 'no_text', reason: '区间里有事件，但没有可读文本', session: sessionIdOf(file), events: rows.length, chars: 0, text: '', truncated }
  }
  return {
    status: 'ok',
    session: sessionIdOf(file),
    events: rows.length,
    chars: used,
    text: out.join('\n'),
    truncated,
  }
}


/** 把短会话 token 解析成日志里的真实会话 id；找不到就原样返回（用于记录）。 */
export function resolveSession(session = '') {
  const want = String(session ?? '').trim()
  if (want === '') return ''
  const file = findSessionFile(want)
  return file === '' ? want : sessionIdOf(file)
}
