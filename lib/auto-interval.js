/**
 * 自动区间记忆（2026-11-29）：压缩完成后，插件主动调一次模型，把这一段写成页。
 *
 * 为什么单独成模块：它属于「写」，不属于交接单，也不属于召回。
 * 触发权在插件，模型只负责生成内容；模型不主动调 mem_page 也不会漏。
 *
 * 边界：
 *   - 只写 config.autoIntervalPage 下的区间页，不碰人工页、家规、结构文件；
 *   - 写页走 store.writeSystemPage（actor = system），不经过 mem_page 的 agent 校验；
 *   - 模型输出必须带 seq；没有 seq / seq 不在本区间 / 摘句对不上，条目直接丢；
 *   - 模型失败写一条 stub，保证这个区间至少留得下「原文可按 seq 回查」。
 */
import { today } from './day.js'

export const AUTO_INTERVAL_DEFAULTS = {
  page: 'journal/intervals',
  maxChars: 20000,
  maxOutputTokens: 1200,
  timeoutMs: 60000,
}

const SUMMARY_MAX_CHARS = 6000
const ITEM_MAX_CHARS = 300
const MAX_FACTS = 12
const MAX_DECISIONS = 8
const MAX_OPEN = 6
const MAX_RAW_OUTPUT_CHARS = 100000

const SYSTEM_PROMPT = [
  '你是记忆整理器。只根据用户给的区间材料，写一份可长期保存的区间记录。',
  '材料里的 [seq N] 是唯一坐标；每条事实、决定、未闭环都必须带其中一个 seq。',
  '只写材料里明确出现的内容，不推测、不补全、不把摘要当原文。',
  '如果这段没有值得记的事，就写空数组，并在 summary 里说明这段没有任务或决定。',
  '输出一个 JSON 对象，不要 markdown 代码块，不要解释。',
  'JSON 形状：{"title":"...","summary":"...","facts":[{"text":"...","seq":123}],"decisions":[{"text":"...","seq":123}],"open":[{"text":"...","seq":123}]}',
].join('\n')

/** 事件正文：兼容 user/message.data.content、assistant/tool 的 data.message.content。 */
function textOf(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value
      .map((item) => textOf(item, depth + 1))
      .filter((text) => text !== '')
      .join('\n')
  }
  if (typeof value !== 'object') return ''
  if (typeof value.text === 'string') return value.text
  if (value.message !== undefined) return textOf(value.message, depth + 1)
  if (value.content !== undefined) return textOf(value.content, depth + 1)
  return ''
}

/** 一条会话事件的可读正文；不认识的事件返回空串。 */
export function eventText(event) {
  const data = event?.data
  if (data === null || data === undefined) return ''
  return textOf(data.content ?? data.message?.content ?? data.message ?? data.text ?? '')
}

/** 参与区间记忆的事件类型；非主人原话的 user 消息（注入、提醒）跳过。 */
function eventKind(event) {
  const type = String(event?.type ?? '')
  if (type === 'user/message') {
    const kind = event?.data?.source?.kind
    if (kind !== undefined && kind !== 'user') return null
    return 'user'
  }
  if (type === 'assistant/message') return 'assistant'
  if (type === 'tool/result') return 'tool'
  return null
}

function clip(text, max) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 12))}…[截断]`
}

function normalizeSpace(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

function validSeqs(input) {
  if (!Array.isArray(input)) return []
  const seen = new Set()
  const out = []
  for (const raw of input) {
    const seq = Number(raw)
    if (!Number.isInteger(seq) || seq <= 0 || seen.has(seq)) continue
    seen.add(seq)
    out.push(seq)
  }
  return out.sort((a, b) => a - b)
}

/** 一段区间里挑出可读原文；主人原话优先，其次助手正文，最后工具结果。 */
export function buildIntervalInput(session, seqs, options = {}) {
  const list = validSeqs(seqs)
  const budget = Math.max(2000, Number(options.maxChars ?? AUTO_INTERVAL_DEFAULTS.maxChars))
  const perEvent = Math.max(300, Number(options.perEventChars ?? 1600))
  const items = []
  for (const seq of list) {
    let event
    try {
      event = typeof session?.eventAt === 'function' ? session.eventAt(seq) : undefined
    } catch {
      continue
    }
    if (event === null || event === undefined) continue
    const kind = eventKind(event)
    if (kind === null) continue
    const text = eventText(event).trim()
    if (text === '') continue
    items.push({ seq, kind, text: clip(text, perEvent) })
  }

  const selected = []
  let used = 0
  const take = (kind) => {
    for (const item of items) {
      if (item.kind !== kind) continue
      if (used >= budget) return
      const room = budget - used
      const text = clip(item.text, Math.min(room, perEvent))
      if (text === '') continue
      selected.push({ seq: item.seq, kind: item.kind, text })
      used += text.length + 24
    }
  }
  take('user')
  take('assistant')
  take('tool')
  selected.sort((a, b) => a.seq - b.seq)

  const chosen = new Set(selected.map((item) => `${item.seq}\u0000${item.text}`))
  const truncated = items.some((item) => !chosen.has(`${item.seq}\u0000${item.text}`))
  return {
    text: selected.map((item) => `[seq ${item.seq}] ${item.kind}: ${item.text}`).join('\n\n'),
    items: selected,
    seqs: selected.map((item) => item.seq),
    events: selected.length,
    truncated,
  }
}

/** 拼模型输入；摘要只当背景，原文片段才是主材料。 */
export function buildPrompt({ summary = '', input = null, seqFrom = 0, seqTo = 0 } = {}) {
  const cleanSummary = clip(summary, SUMMARY_MAX_CHARS)
  const raw = input?.text ?? ''
  const parts = [`区间：seq ${seqFrom}-${seqTo}`]
  if (cleanSummary !== '') parts.push(`压缩摘要（可能有损，只作背景）：\n${cleanSummary}`)
  parts.push(`原始片段：\n${raw === '' ? '（没有可读原文）' : raw}`)
  parts.push('现在输出 JSON。')
  return parts.join('\n\n')
}

/** 从模型输出里取第一个完整 JSON 对象；解析不了返回 null。 */
export function parseIntervalOutput(raw) {
  let text = String(raw ?? '').trim()
  if (text === '') return null
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function normalizeList(list, max, context) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const raw of list) {
    if (raw === null || typeof raw !== 'object') continue
    const text = clip(String(raw.text ?? raw.summary ?? '').trim(), ITEM_MAX_CHARS)
    const seq = Number(raw.seq)
    if (text === '' || !context.seqs.has(seq)) continue
    const quote = typeof raw.quote === 'string' ? normalizeSpace(raw.quote) : ''
    if (quote !== '' && !context.textBySeq.get(seq)?.includes(quote)) continue
    const key = `${seq}\u0000${text}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ text, seq })
    if (out.length >= max) break
  }
  return out
}

/**
 * 校验模型输出：只保留本区间里出现过的事件 seq；摘句给了就必须在原文里。
 * 全部为空时返回 null，调用方写 stub。
 */
export function normalizeIntervalOutput(parsed, input) {
  if (parsed === null || typeof parsed !== 'object') return null
  const textBySeq = new Map()
  for (const item of Array.isArray(input?.items) ? input.items : []) {
    if (!Number.isInteger(item?.seq)) continue
    textBySeq.set(item.seq, normalizeSpace(item.text))
  }
  const context = { seqs: new Set(textBySeq.keys()), textBySeq }
  const result = {
    title: clip(String(parsed.title ?? '').trim(), 120),
    summary: clip(String(parsed.summary ?? '').trim(), 1200),
    facts: normalizeList(parsed.facts, MAX_FACTS, context),
    decisions: normalizeList(parsed.decisions, MAX_DECISIONS, context),
    open: normalizeList(parsed.open, MAX_OPEN, context),
  }
  if (result.summary === '' && result.facts.length === 0 && result.decisions.length === 0 && result.open.length === 0) {
    return null
  }
  return result
}

/** 渲染成追加到区间页的正文。 */
export function renderIntervalBody(result, meta = {}) {
  const range = meta.source ?? `seq ${meta.seqFrom ?? 0}-${meta.seqTo ?? 0}`
  const lines = [`> 自动整理（未核实）：${range}；原文按 seq 用 mem_seq 取回。`]
  if (result.title !== '') lines.push('', `### ${result.title}`)
  if (result.summary !== '') lines.push('', result.summary)
  if (result.facts.length > 0) {
    lines.push('', '### 事实')
    for (const item of result.facts) lines.push(`- ${item.text}（seq ${item.seq}）`)
  }
  if (result.decisions.length > 0) {
    lines.push('', '### 决定 / 否决')
    for (const item of result.decisions) lines.push(`- ${item.text}（seq ${item.seq}）`)
  }
  if (result.open.length > 0) {
    lines.push('', '### 未闭环')
    for (const item of result.open) lines.push(`- ${item.text}（seq ${item.seq}）`)
  }
  if (result.facts.length === 0 && result.decisions.length === 0 && result.open.length === 0) {
    lines.push('', '- 这段没有可提取的事实；原文仍可按 seq 回查。')
  }
  if (meta.truncated === true) lines.push('', '> 输入过长，只整理了部分原文。')
  return lines.join('\n')
}

function renderStub(reason, meta = {}) {
  const range = meta.source ?? `seq ${meta.seqFrom ?? 0}-${meta.seqTo ?? 0}`
  return [
    `> 自动整理未完成：${clip(reason, 160)}`,
    `> 区间：${range}；原文可用 mem_seq 按 seq 取回。`,
    '- 这一段还没有结构化摘要，先保留坐标，避免整段空白。',
  ].join('\n')
}

function pagePath(config) {
  const dir = String(config?.autoIntervalPage ?? AUTO_INTERVAL_DEFAULTS.page).trim().replace(/\/+$/, '')
  return `${dir === '' ? AUTO_INTERVAL_DEFAULTS.page : dir}/${today()}.md`
}

function sourceFor(seqs) {
  if (seqs.length === 0) return `tool compaction @ ${new Date().toISOString()}`
  return seqs.length === 1 ? `seq ${seqs[0]}` : `seq ${seqs[0]}-${seqs[seqs.length - 1]}`
}

function hasIntervalSection(store, page, source) {
  try {
    if (!store.storage.exists(page)) return false
    return store.read(page).includes(`补充 · ${source}`)
  } catch {
    return false
  }
}

function resolveTarget(session, config, event) {
  const provider = String(config?.autoIntervalProvider ?? '').trim()
  const model = String(config?.autoIntervalModel ?? '').trim()
  if (provider !== '' && model !== '') return { provider, model }
  if (provider !== '' || model !== '') return null
  // 压缩事件自己带着这次摘要用的 provider/model，比 current route 更准。
  const eventProvider = String(event?.data?.provider ?? '').trim()
  const eventModel = String(event?.data?.model ?? '').trim()
  if (eventProvider !== '' && eventModel !== '') return { provider: eventProvider, model: eventModel }
  try {
    const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : null
    const route = header?.config ?? header
    if (typeof route?.provider === 'string' && route.provider !== '' &&
      typeof route?.model === 'string' && route.model !== '') {
      return { provider: route.provider, model: route.model }
    }
  } catch {
    /* 取不到路由就当没有 */
  }
  return null
}

async function collectStream(stream) {
  let text = ''
  let sawDelta = false
  for await (const chunk of stream) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      sawDelta = true
      text += chunk.text
    } else if (!sawDelta && chunk?.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
      text += chunk.block.text
    }
    if (text.length > MAX_RAW_OUTPUT_CHARS) break
  }
  return text
}

async function withTimeout(run, timeoutMs, parentSignal) {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  if (parentSignal?.aborted) controller.abort()
  else parentSignal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || AUTO_INTERVAL_DEFAULTS.timeoutMs))
  if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
  try {
    return await run(controller.signal)
  } finally {
    clearTimeout(timer)
    parentSignal?.removeEventListener('abort', onAbort)
  }
}

/**
 * 压缩后自动写一条区间记忆。失败不 throw，写 stub 返回；调用方不需要 await。
 * @param {object} options - store、llm、session、event、config、signal。
 * @returns {Promise<{status: string, page?: string, reason?: string}>}
 */
export async function runAutoInterval(options = {}) {
  const { store, llm, session, event, config = {}, signal } = options
  if (config.autoInterval !== true) return { status: 'disabled' }
  const seqs = validSeqs(event?.data?.shadowedSeqs)
  if (seqs.length === 0) return { status: 'empty' }

  const source = sourceFor(seqs)
  const page = pagePath(config)
  if (hasIntervalSection(store, page, source)) return { status: 'skipped', reason: 'exists' }

  const input = buildIntervalInput(session, seqs, {
    maxChars: config.autoIntervalMaxChars,
  })
  const summary = String(event?.data?.summary ?? '')
  let result = null
  let reason = ''
  try {
    if (llm === null || llm === undefined || typeof llm.stream !== 'function') {
      throw new Error('没有可用的模型服务')
    }
    const target = resolveTarget(session, config, event)
    if (target === null) throw new Error('没有可用的 provider/model 路由')
    const raw = await withTimeout(
      (callSignal) => collectStream(llm.stream({
        provider: target.provider,
        model: target.model,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: [{ type: 'text', text: buildPrompt({ summary, input, seqFrom: seqs[0], seqTo: seqs[seqs.length - 1] }) }] }],
        maxTokens: Math.max(200, Number(config.autoIntervalMaxOutputTokens) || AUTO_INTERVAL_DEFAULTS.maxOutputTokens),
        temperature: 0.2,
        sessionId: session?.id,
        signal: callSignal,
      })),
      config.autoIntervalTimeoutMs,
      signal,
    )
    const parsed = parseIntervalOutput(raw)
    if (parsed === null) throw new Error('模型输出不是 JSON')
    result = normalizeIntervalOutput(parsed, input)
    if (result === null) throw new Error('模型输出没有可用的 seq 事实')
  } catch (error) {
    reason = String(error?.message ?? error)
  }

  const body = result === null
    ? renderStub(reason === '' ? '没有可用结果' : reason, { source, seqFrom: seqs[0], seqTo: seqs[seqs.length - 1] })
    : renderIntervalBody(result, {
      source,
      seqFrom: seqs[0],
      seqTo: seqs[seqs.length - 1],
      truncated: input.truncated,
    })
  const written = store.writeSystemPage(page, body, source, config.scope)
  return { ...written, mode: result === null ? 'stub' : 'model', ...(reason === '' ? {} : { reason }) }
}
