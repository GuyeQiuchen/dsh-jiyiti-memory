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
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { today } from './day.js'

export const AUTO_INTERVAL_DEFAULTS = {
  page: 'journal/intervals',
  maxChars: 20000,
  // 1200 对 20k 输入太紧：模型常写到一半被截断，JSON 不完整。
  // 2400 只提高上限，不要求写满；prompt 同时把条目数压到可完成的量。
  maxOutputTokens: 2400,
  timeoutMs: 60000,
}

const SUMMARY_MAX_CHARS = 1200
const ITEM_MAX_CHARS = 160
const MAX_FACTS = 8
const MAX_DECISIONS = 6
const MAX_OPEN = 4
const MAX_RAW_OUTPUT_CHARS = 100000
const RETRY_INPUT_CHARS = 6000

const SYSTEM_PROMPT = [
  '你是记忆整理器。只根据用户给的区间材料，写一份可长期保存的区间记录。',
  '材料里的 [seq N] 是唯一坐标；每条事实、决定、未闭环都必须带其中一个 seq。',
  '只写材料里明确出现的内容，不推测、不补全、不把摘要当原文。',
  '输出必须是一个完整、可解析的 JSON 对象；不要 markdown 代码块、不要解释、不要注释、不要尾逗号。',
  '上限：事实最多 6 条，决定最多 4 条，未闭环最多 3 条；每条 text 不超过 120 字；summary 不超过 400 字；title 不超过 40 字。',
  '宁可少写。材料不够就写空数组；如果整段没有可记内容，就在 summary 里说明。',
  'JSON 形状：{"title":"...","summary":"...","facts":[{"text":"...","seq":123}],"decisions":[{"text":"...","seq":123}],"open":[{"text":"...","seq":123}]}',
].join('\n')

// 第一次失败后的短重试：只求完整 JSON，不再追求覆盖。
const RETRY_SYSTEM_PROMPT = [
  '只输出一个 JSON 对象，不要任何解释、代码块或前后文字。',
  '事实最多 3 条，决定最多 2 条，未闭环最多 2 条；每条 text 不超过 80 字；summary 不超过 200 字。',
  '每条都必须带材料里的真实 seq。',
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

/** 文本里最外层的 JSON 对象候选；跳过字符串里的括号。 */
function jsonObjectCandidates(text) {
  const out = []
  let start = -1
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{') {
      if (depth === 0) start = index
      depth += 1
    } else if (char === '}') {
      if (depth > 0) depth -= 1
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, index + 1))
        start = -1
      }
    }
  }
  return out
}

function parseObject(candidate) {
  const variants = [candidate, candidate.replace(/,\s*([}\]])/g, '$1')]
  for (const variant of variants) {
    try {
      const parsed = JSON.parse(variant)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      /* 试下一个变体 */
    }
  }
  return null
}

/** 从模型输出里取第一个完整 JSON 对象；解析不了返回 null。 */
export function parseIntervalOutput(raw) {
  let text = String(raw ?? '').trim()
  if (text === '') return null
  text = text
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim()
  for (const candidate of jsonObjectCandidates(text)) {
    const parsed = parseObject(candidate)
    if (parsed !== null) return parsed
  }
  return null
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

function findIntervalSection(store, page, source) {
  try {
    if (!store.storage.exists(page)) return null
    const lines = store.read(page).split('\n')
    const marker = `补充 · ${source}`
    let start = -1
    let heading = ''
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].startsWith('## ') && lines[index].includes(marker)) {
        start = index
        heading = lines[index].slice(3)
        break
      }
    }
    if (start < 0) return null
    let end = lines.length
    for (let index = start + 1; index < lines.length; index += 1) {
      if (lines[index].startsWith('## ')) {
        end = index
        break
      }
    }
    return { heading, body: lines.slice(start + 1, end).join('\n'), start, end }
  } catch {
    return null
  }
}

function intervalState(store, page, source) {
  const section = findIntervalSection(store, page, source)
  if (section === null) return { state: 'missing', section: null }
  return {
    state: /自动整理未完成/.test(section.body) ? 'stub' : 'done',
    section,
  }
}

/** 用模型结果替换旧 stub，保留同一个 heading/记录，不产生重复节。 */
function replaceIntervalSection(store, page, section, body) {
  const lines = store.read(page).split('\n')
  const replacement = [`## ${section.heading}`, ...String(body).split('\n'), '']
  const next = [...lines.slice(0, section.start), ...replacement, ...lines.slice(section.end)]
  store.storage.write(page, next.join('\n'))
  return { status: 'ok', page, replaced: 'stub' }
}

/** 压缩引擎自己的 provider/model 不是聊天模型，不能拿来写区间页。 */
function isCompactionRoute(provider, model) {
  const p = String(provider ?? '').toLowerCase()
  const m = String(model ?? '').toLowerCase()
  return /(^|[-_])compaction([-_]|$)/.test(p) || p.includes('jiyu') || p.includes('vcc') ||
    m.includes('jiyu') || m.includes('vcc-compiler') || m.includes('compiler')
}

function resolveTarget(session, config, event) {
  const provider = String(config?.autoIntervalProvider ?? '').trim()
  const model = String(config?.autoIntervalModel ?? '').trim()
  if (provider !== '' && model !== '') return { provider, model }
  if (provider !== '' || model !== '') return null

  // 先用当前会话真正在用的聊天路由。压缩事件里的 provider/model 是
  // 「哪个引擎压的」，不是「哪个模型能聊天」——用它会去调 dsh-fish-jiyu /
  // jiyu-v1 这种不存在的聊天模型，最后只拿到空文本。
  try {
    const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : null
    const route = header?.config ?? header
    if (typeof route?.provider === 'string' && route.provider !== '' &&
      typeof route?.model === 'string' && route.model !== '') {
      return { provider: route.provider, model: route.model }
    }
  } catch {
    /* 取不到路由再退到事件 */
  }

  // 只有没有会话路由时才看压缩事件；压缩引擎的 provider 直接排除。
  const eventProvider = String(event?.data?.provider ?? '').trim()
  const eventModel = String(event?.data?.model ?? '').trim()
  if (eventProvider !== '' && eventModel !== '' && !isCompactionRoute(eventProvider, eventModel)) {
    return { provider: eventProvider, model: eventModel }
  }
  return null
}

/** finish.reason 可能是字符串，也可能是对象；不要把它写成 [object Object]。 */
function finishText(reason) {
  if (typeof reason === 'string') return reason
  if (reason !== null && typeof reason === 'object') {
    for (const key of ['type', 'reason', 'stopReason', 'kind']) {
      if (typeof reason[key] === 'string' && reason[key] !== '') return reason[key]
    }
  }
  return ''
}

async function collectStream(stream) {
  let text = ''
  let finish = ''
  let sawDelta = false
  for await (const chunk of stream) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      sawDelta = true
      text += chunk.text
    } else if (!sawDelta && chunk?.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
      text += chunk.block.text
    } else if (chunk?.type === 'finish') {
      finish = finishText(chunk.reason)
    }
    if (text.length > MAX_RAW_OUTPUT_CHARS) break
  }
  return { text, finish }
}

/** 失败时留一份原始输出到隐藏文件，下一次能看见到底是截断、空回复还是格式坏。 */
function writeDiagnostic(store, payload) {
  try {
    const root = String(store?.root ?? '').trim()
    if (root === '') return
    const file = path.join(root, '.memory', 'auto-interval-last.json')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...payload }, null, 2), 'utf8')
  } catch {
    /* 诊断写不进去不能挡住写页 */
  }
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

/** 旧区间页里的 stub：只有同一区间再次处理时才会被替换。 */
export async function repairIntervalStubs(options = {}) {
  const { store, llm, session, config = {}, signal, limit = 3 } = options
  if (config.autoInterval !== true) return { status: 'disabled', attempted: 0, repaired: 0 }
  if (llm === null || llm === undefined || typeof llm.stream !== 'function') {
    return { status: 'no-llm', attempted: 0, repaired: 0 }
  }
  const dir = String(config.autoIntervalPage ?? AUTO_INTERVAL_DEFAULTS.page).trim().replace(/\/+$/, '')
  let pages = []
  try {
    pages = store.storage.listPages().filter((page) => page.startsWith(`${dir}/`) && page.endsWith('.md'))
  } catch {
    pages = []
  }
  if (pages.length === 0) return { status: 'empty', attempted: 0, repaired: 0 }

  const sourceForEvent = (event) => sourceFor(validSeqs(event?.data?.shadowedSeqs))
  const findEvent = (source) => {
    const length = Number(session?.seq)
    if (Number.isFinite(length) && length > 0 && typeof session?.eventAt === 'function') {
      for (let seq = 0; seq < length; seq += 1) {
        let event
        try {
          event = session.eventAt(seq)
        } catch {
          continue
        }
        if (event?.type === 'compaction/summary' && sourceForEvent(event) === source) return event
      }
      return null
    }
    let events = Array.isArray(session?.events) ? session.events : []
    if (events.length === 0 && typeof session?.snapshotEvents === 'function') {
      try {
        const snapshot = session.snapshotEvents()
        if (Array.isArray(snapshot)) events = snapshot
      } catch {
        /* 取不到就不修历史 stub */
      }
    }
    return events.find((event) => event?.type === 'compaction/summary' && sourceForEvent(event) === source) ?? null
  }

  let attempted = 0
  let repaired = 0
  for (const page of pages) {
    const text = store.read(page)
    const sources = [...text.matchAll(/^## .*?补充 · (seq \d+(?:-\d+)?)/gm)].map((match) => match[1])
    for (const source of sources) {
      if (attempted >= limit) break
      const state = intervalState(store, page, source)
      if (state.state !== 'stub') continue
      const event = findEvent(source)
      if (event === null) continue
      attempted += 1
      const out = await runAutoInterval({ store, llm, session, event, config, signal, page })
      if (out.mode === 'model') repaired += 1
    }
  }
  return { status: 'ok', attempted, repaired }
}

/**
 * 压缩后自动写一条区间记忆。失败不 throw，写 stub 返回；调用方不需要 await。
 * @param {object} options - store、llm、session、event、config、signal。
 * @returns {Promise<{status: string, page?: string, reason?: string}>}
 */
async function callIntervalModel({ llm, target, session, system, prompt, maxTokens, config, signal }) {
  return withTimeout(
    async (callSignal) => {
      const stream = llm.stream({
        provider: target.provider,
        model: target.model,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        maxTokens: Math.max(200, Number(maxTokens) || AUTO_INTERVAL_DEFAULTS.maxOutputTokens),
        temperature: 0.2,
        sessionId: session?.id,
        signal: callSignal,
      })
      return collectStream(stream)
    },
    config.autoIntervalTimeoutMs,
    signal,
  )
}

function outputFailureReason({ raw, finish, parsed }) {
  if (String(raw ?? '').trim() === '') {
    return finish === '' ? '模型没有返回文本' : `模型没有返回文本（finish=${finish}）`
  }
  if (finish === 'length') return '模型输出被截断（finish=length；可调大 autoIntervalMaxOutputTokens）'
  if (parsed === null) return '模型输出不是 JSON'
  return '模型输出没有可用的 seq 事实'
}

export async function runAutoInterval(options = {}) {
  const { store, llm, session, event, config = {}, signal, page: pageOverride } = options
  if (config.autoInterval !== true) return { status: 'disabled' }
  const seqs = validSeqs(event?.data?.shadowedSeqs)
  if (seqs.length === 0) return { status: 'empty' }

  const source = sourceFor(seqs)
  const page = String(pageOverride ?? pagePath(config))
  const existing = intervalState(store, page, source)
  if (existing.state === 'done') return { status: 'skipped', reason: 'exists' }

  const input = buildIntervalInput(session, seqs, {
    maxChars: config.autoIntervalMaxChars,
  })
  const summary = String(event?.data?.summary ?? '')
  let result = null
  let reason = ''
  let raw = ''
  let finish = ''
  let parsed = null
  let attempts = 0
  let target = null
  try {
    if (llm === null || llm === undefined || typeof llm.stream !== 'function') {
      throw new Error('没有可用的模型服务')
    }
    target = resolveTarget(session, config, event)
    if (target === null) throw new Error('没有可用的 provider/model 路由')
    const maxTokens = Math.max(200, Number(config.autoIntervalMaxOutputTokens) || AUTO_INTERVAL_DEFAULTS.maxOutputTokens)
    const first = await callIntervalModel({
      llm,
      target,
      session,
      system: SYSTEM_PROMPT,
      prompt: buildPrompt({ summary, input, seqFrom: seqs[0], seqTo: seqs[seqs.length - 1] }),
      maxTokens,
      config,
      signal,
    })
    attempts = 1
    raw = first.text
    finish = first.finish
    parsed = parseIntervalOutput(raw)
    if (parsed !== null) result = normalizeIntervalOutput(parsed, input)

    // 第一次 JSON 坏了或没有可用条目：用更短的输入和更短的回答再试一次。
    // 只重试一次，避免模型/网络问题时无限多花调用。
    if (parsed === null || result === null) {
      const retryInput = {
        ...input,
        text: clip(input.text, RETRY_INPUT_CHARS),
        truncated: input.truncated || input.text.length > RETRY_INPUT_CHARS,
      }
      const second = await callIntervalModel({
        llm,
        target,
        session,
        system: RETRY_SYSTEM_PROMPT,
        prompt: buildPrompt({ summary, input: retryInput, seqFrom: seqs[0], seqTo: seqs[seqs.length - 1] }),
        maxTokens: Math.min(maxTokens, 1800),
        config,
        signal,
      })
      attempts = 2
      raw = second.text
      finish = second.finish
      parsed = parseIntervalOutput(raw)
      result = parsed === null ? null : normalizeIntervalOutput(parsed, input)
    }
    if (parsed === null || result === null) {
      throw new Error(outputFailureReason({ raw, finish, parsed }))
    }
  } catch (error) {
    reason = String(error?.message ?? error)
  }

  if (result === null) {
    writeDiagnostic(store, {
      seqFrom: seqs[0],
      seqTo: seqs[seqs.length - 1],
      target,
      attempts,
      finish,
      reason,
      raw: clip(raw, 20000),
    })
  }

  const body = result === null
    ? renderStub(reason === '' ? '没有可用结果' : reason, { source, seqFrom: seqs[0], seqTo: seqs[seqs.length - 1] })
    : renderIntervalBody(result, {
      source,
      seqFrom: seqs[0],
      seqTo: seqs[seqs.length - 1],
      truncated: input.truncated,
    })
  const written = existing.state === 'stub'
    ? replaceIntervalSection(store, page, existing.section, body)
    : store.writeSystemPage(page, body, source, config.scope)
  return {
    ...written,
    mode: result === null ? 'stub' : 'model',
    attempts,
    ...(reason === '' ? {} : { reason }),
    ...(result === null ? { diagnostic: 'auto-interval-last.json' } : {}),
  }
}
