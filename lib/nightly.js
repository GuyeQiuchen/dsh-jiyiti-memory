/**
 * 夜间整理 + 日记：只在回合自然收尾时追加一步。
 *
 * 为什么不走 schedule：schedule 会把一条用户消息塞进会话，时机不可控，
 * 还可能插到一次回答中间。这里改用 agent/turn-stopping 的 steer：回答已经交出去，
 * 再在同一回合补一步，用户窗口不会被抢。
 *
 * 规则：只在 20:00–24:00 之间按 hash 概率选中，越晚概率越高；过午夜不再补做。
 * 只接受普通用户回合和定时任务回合触发；每天只尝试一次。
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { diaryPageOf } from './diary.js'
import { tidyDue } from './tidy.js'
import { pendingDrafts } from './drafts.js'

/** 晚上八点开始参与伪随机。 */
export const NIGHT_START_HOUR = 20

/** 允许触发夜间追加的回合来源。 */
export const NIGHTLY_TRIGGER_KINDS = Object.freeze(['user', 'schedule'])

/** 这个来源是否在夜间追加的白名单里。 */
export function isNightlyTriggerKind(kind) {
  return NIGHTLY_TRIGGER_KINDS.includes(kind)
}

/**
 * 找出一回合第一条用户消息的来源。只看该回合 turn/start 之后、turn/end 之前。
 * 读不到事件或没有起始消息时返回 null。
 * @param events - 会话事件列表。
 * @param turn - 回合号。
 * @returns 来源 kind，读不到为 null。
 */
export function turnTriggerKind(events, turn) {
  const list = Array.isArray(events) ? events : []
  const target = Number(turn)
  let start = -1
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i]
    if (event?.type === 'turn/start' && Number(event?.data?.turn) === target) {
      start = i
      break
    }
  }
  if (start < 0) return null
  for (let i = start + 1; i < list.length; i += 1) {
    const event = list[i]
    if (event?.type === 'turn/end') break
    if (event?.type === 'user/message') return String(event?.data?.source?.kind ?? '')
  }
  return null
}

function pad(n) {
  return String(n).padStart(2, '0')
}

/** 本地日期键，和 diaryPageOf 用同一套本地时间。 */
function dateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function clamp01(n) {
  if (!Number.isFinite(n)) return 0
  return Math.min(1, Math.max(0, n))
}

/**
 * 根据当前时刻决定今晚要写哪一天，以及这一回合被选中的概率。
 * 20:00–24:00：目标为今天，概率从 0 线性升到 1；其他时间不触发。
 * @param {number} now - 当前毫秒时间戳。
 * @returns {{ date: string, page: string, probability: number, forced: boolean } | null}
 */
export function targetNight(now = Date.now()) {
  const d = new Date(now)
  if (d.getHours() < NIGHT_START_HOUR) return null
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), NIGHT_START_HOUR, 0, 0, 0).getTime()
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime()
  const noon = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime()
  return {
    date: dateKey(d),
    page: diaryPageOf(noon),
    probability: clamp01((now - start) / (end - start)),
    forced: false,
  }
}

/** 夜间状态文件。 */
export function nightlyPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'nightly.json')
}

/** 读「最后一次追加是哪一晚」。坏了当没有。 */
export function readNightly(root) {
  try {
    const data = JSON.parse(readFileSync(nightlyPath(root), 'utf8'))
    return {
      lastDate: typeof data?.lastDate === 'string' ? data.lastDate : '',
      at: Number.isFinite(Number(data?.at)) ? Number(data.at) : null,
    }
  } catch {
    return { lastDate: '', at: null }
  }
}

/** 写夜间状态，先写临时文件再改名。 */
export function writeNightly(root, state) {
  const file = nightlyPath(root)
  const tmp = `${file}.tmp-${process.pid}`
  mkdirSync(path.dirname(file), { recursive: true })
  try {
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, file)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 临时文件可能没建出来 */
    }
    throw error
  }
}

/** 同一晚只记账一次，避免追加出来的新回合再次触发。 */
export function markNightly(root, plan, now = Date.now()) {
  writeNightly(root, {
    lastDate: String(plan?.date ?? ''),
    at: now,
    page: String(plan?.page ?? ''),
    forced: plan?.forced === true,
  })
}

/** 用会话和回合号做种子，重启后同一回合仍得到同一结果。 */
function seededUnit(seed) {
  const hash = createHash('sha256').update(String(seed)).digest()
  return hash.readUInt32BE(0) / 0x100000000
}

/**
 * 决定这一回合要不要追加夜间步骤。
 * 可选参数用于测试；默认直接用真实文件状态。
 * @param {string} root - 记忆根。
 * @param {object} options - now/session/turn/config/readPage/tidyDueFn/pendingDraftsFn。
 * @returns {object|null} 需要追加时返回计划，否则 null。
 */
export function planNightly(root, options = {}) {
  const {
    now = Date.now(),
    session = '',
    turn = 0,
    config = {},
    readPage = () => '',
    tidyDueFn = tidyDue,
    pendingDraftsFn = pendingDrafts,
  } = options
  const night = targetNight(now)
  if (night === null) return null
  if (readNightly(root).lastDate === night.date) return null

  let hasDiary = false
  try {
    hasDiary = String(readPage(night.page) ?? '').trim() !== ''
  } catch {
    hasDiary = false
  }
  const diaryWanted = config?.diary !== false && !hasDiary

  let tidyWanted = false
  try {
    tidyWanted = tidyDueFn(root, config).due === true || pendingDraftsFn(root).length > 0
  } catch {
    tidyWanted = false
  }
  if (!diaryWanted && !tidyWanted) return null

  const unit = seededUnit(`${night.date}|${session}|${turn}`)
  if (unit >= night.probability) return null

  return {
    ...night,
    diary: diaryWanted,
    tidy: diaryWanted || tidyWanted,
    unit,
    at: now,
  }
}

/** 拼出追加给模型的工作指令。以 [记忆体] 开头，共享流水会把它当系统注入过滤。 */
export function nightlyPrompt(plan) {
  const page = String(plan?.page ?? '')
  const lines = [
    '[记忆体] 这一轮是夜间自动整理与日记，不是主人在说话。不要等主人回复，也不要在过程中向主人汇报。',
  ]
  if (plan?.tidy) {
    lines.push(
      '先整理：看 mem_call(action:"drafts", op:"list") 有没有待处理草案；有就按 A/B/C 处理并写回记忆页，没有就翻最近的记忆页和流水，把值得留的提炼成判断写进页。',
    )
  }
  if (plan?.diary) {
    lines.push(
      `整理完再写日记：这一篇写到 ${page}（一天一份，新的一天就是新的一页）。写这一天实际发生了什么、你当时怎么想的，别写成纪要；写完调 mem_call(action:"diary") 打点。`,
    )
    lines.push('完成后只回复一句「我写了日记」，不要多回复。')
  } else {
    lines.push('这一步只整理，不写日记。')
  }
  return lines.join('\n')
}
