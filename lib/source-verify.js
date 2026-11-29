/**
 * 写页来源存在性校验（2026-11-29）。
 *
 * 来源格式对还不够：seq 是按会话编号的，同一个数字在别的会话里是另一段原文。
 * 这里只做一件事——写页前拿当前会话日志核对一遍；核对不了就返回「未核对」，
 * 让页里那句 `seq ...` 不再只是看起来像坐标。
 *
 * 只认 seq。file / tool / journal 这轮不校验：那三种来源的长度和读法都不同，
 * 硬套同一套会误杀（见 SPEC 的边界）。
 */
import { MAX_SPAN, readSeqRange } from './seqread.js'

/** 摘句上限：超过就不收，防止把整段原文当 quote 传进来。 */
export const MAX_QUOTE = 300

/** 空白折叠：只压空白，不转大小写（中文无大小写，英文保留严格）。 */
function collapseWhitespace(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 解析 `seq A-B` 来源；支持区间里带 `· 会话 xxx`。
 * 单个 seq（`seq 123`）按 123-123 处理，和 sourceKind 的接受范围保持一致。
 * @param source - 来源描述。
 * @returns `{ from, to, session }`；不是 seq 返回 null。
 */
export function parseSeqSource(source) {
  const clean = String(source ?? '').trim()
  const match = /^seq\s+(\d+)(?:\s*[-–]\s*(\d+))?/i.exec(clean)
  if (match === null) return null
  const from = Number(match[1])
  const to = match[2] === undefined ? from : Number(match[2])
  const session = /会话\s*[:：]?\s*([0-9a-zA-Z_-]+)/.exec(clean)
  return { from, to, session: session === null ? '' : session[1] }
}

/**
 * 核对 seq 来源是否真能在会话日志里落脚。
 * @param options.source - 写页来源。
 * @param options.quote - 可选摘句；给了就要求它真出现在该区间的原文里。
 * @param options.session - 当前会话 id；source 里自带会话时以 source 为准。
 * @param options.readRange - 注入的读日志函数；默认 readSeqRange，单测用假函数。
 * @returns `{ status: 'ok'|'rejected'|'skipped', reason?, warning?, session?, checked? }`
 */
export function verifySource({ source, quote, session, readRange } = {}) {
  const parsed = parseSeqSource(source)
  if (parsed === null) return { status: 'skipped' }

  const requestedSession = String(session ?? '').trim()
  const explicitSession = parsed.session !== ''
  const sessionId = explicitSession ? parsed.session : requestedSession
  const range = `seq ${parsed.from}-${parsed.to}`
  const coord = sessionId === '' ? range : `${range}（会话 ${sessionId}）`
  if (parsed.to < parsed.from) {
    return { status: 'rejected', reason: `seq 区间起止反了：${range}（from 应小于等于 to）` }
  }

  const rawQuote = String(quote ?? '')
  const hasQuote = rawQuote.trim() !== ''
  const cleanQuote = collapseWhitespace(rawQuote)

  // 空白 quote 当没给；非空且超长是调用方参数错，直接拒，不写页。
  if (hasQuote && rawQuote.length > MAX_QUOTE) {
    return {
      status: 'rejected',
      ...(sessionId === '' ? {} : { session: sessionId }),
      reason: `摘句最多 ${MAX_QUOTE} 字，实际 ${rawQuote.length} 字（${coord}）`,
    }
  }

  // 没有会话 id 就不知道 seq 属于哪本日志：不猜，照常写，但要说明未核对。
  if (sessionId === '') {
    return {
      status: 'skipped',
      warning: `来源 ${range} 没有会话 id，未核对原文是否存在`,
    }
  }

  // 取回层对超大区间有硬上限（MAX_SPAN）。这是取回限制，不是 seq 不存在，
  // 所以这里只能「未核对」，不能拿它当拒绝依据。
  if (parsed.to - parsed.from > MAX_SPAN) {
    return {
      status: 'skipped',
      session: sessionId,
      warning: `${coord} 区间过大（最多 ${MAX_SPAN} 条），未核对`,
    }
  }

  const read = typeof readRange === 'function' ? readRange : readSeqRange
  // 有摘句才要全文（可能落在 8000 字截断点之后）；只核对存在性时按取回层默认上限即可，
  // 少拼一份大文本。
  const readOptions = { from: parsed.from, to: parsed.to, session: sessionId }
  if (hasQuote) readOptions.maxChars = 0
  let result
  try {
    result = read(readOptions)
  } catch (error) {
    const message = String(error?.message ?? error)
    if (explicitSession) {
      return { status: 'rejected', session: sessionId, reason: `读取 ${coord} 失败：${message}` }
    }
    return { status: 'skipped', session: sessionId, warning: `读取 ${coord} 失败，未核对：${message}` }
  }

  if (result === null || typeof result !== 'object') {
    return { status: 'rejected', session: sessionId, reason: `读取 ${coord} 失败：没有返回结果` }
  }

  // 取回层自己也会拒绝超大区间；注入的 readRange 可能没做上面的预检。
  if (result.status === 'rejected' && (result.code === 'span_too_large' || /区间太大/.test(String(result.reason ?? '')))) {
    return {
      status: 'skipped',
      session: sessionId,
      warning: `${coord} 区间过大，未核对${result.reason ? `（${result.reason}）` : ''}`,
    }
  }

  const verifiedSession = String(result.session ?? '').trim() || sessionId
  const where = `seq ${parsed.from}-${parsed.to}（会话 ${verifiedSession}）`

  if (result.status === 'not_found') {
    // 来源自己写了会话却找不到：坐标是错的，硬拒；
    // 会话 id 是当前上下文自动带的、日志却找不到：环境问题，只告警，别让写页永久卡死。
    if (explicitSession) {
      return {
        status: 'rejected',
        session: verifiedSession,
        reason: `找不到 ${where} 的会话日志，无法核对${result.reason ? `（${result.reason}）` : ''}`,
      }
    }
    return {
      status: 'skipped',
      session: verifiedSession,
      warning: `找不到 ${where} 的会话日志，未核对${result.reason ? `（${result.reason}）` : ''}`,
    }
  }
  if (result.status === 'empty') {
    // 取回层被截断到一行都放不下时也会报 empty；这时候不能当「区间没有事件」拒。
    if (result.truncated === true) {
      return {
        status: 'skipped',
        session: verifiedSession,
        warning: `${where} 的原文被截断，未核对`,
      }
    }
    return {
      status: 'rejected',
      session: verifiedSession,
      reason: `${where} 里没有事件，区间是空的${result.reason ? `（${result.reason}）` : ''}`,
    }
  }
  if (result.status === 'no_text') {
    // 事件存在但都没有可读文本：存在性成立；摘句没有可核对的内容。
    if (!hasQuote) return { status: 'ok', session: verifiedSession, checked: 'exists' }
    return {
      status: 'skipped',
      session: verifiedSession,
      warning: `${where} 里有事件，但没有可读文本，摘句未核对`,
    }
  }
  if (result.status !== 'ok') {
    // 读失败/未知状态：来源显式写了会话就拒，自动带的会话只告警，避免日志损坏时写页永久卡死。
    if (explicitSession) {
      return {
        status: 'rejected',
        session: verifiedSession,
        reason: `读取 ${where} 失败：${String(result.reason ?? `status=${result.status}`)}`,
      }
    }
    return {
      status: 'skipped',
      session: verifiedSession,
      warning: `读取 ${where} 失败，未核对：${String(result.reason ?? `status=${result.status}`)}`,
    }
  }

  const text = typeof result.text === 'string' ? result.text : ''
  if (text.trim() === '') {
    return { status: 'rejected', session: verifiedSession, reason: `${where} 没有可读原文` }
  }

  if (!hasQuote) return { status: 'ok', session: verifiedSession, checked: 'exists' }

  // 两边都折叠空白再 includes；不做大小写转换。
  if (collapseWhitespace(text).includes(cleanQuote)) {
    return { status: 'ok', session: verifiedSession, checked: 'both' }
  }
  // 读回来的文本被截断时，找不到摘句不能算证据——判「未核对」而不是「不在」。
  if (result.truncated === true) {
    return {
      status: 'skipped',
      session: verifiedSession,
      warning: `${where} 的原文被截断，摘句未核对`,
    }
  }
  return { status: 'rejected', session: verifiedSession, reason: `摘句不在原文里（${where}）` }
}
