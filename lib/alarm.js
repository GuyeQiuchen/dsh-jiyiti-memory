/**
 * 叫醒器（可整块删除的小模块）。
 *
 * 要解决的语义：分数够了才叫，不是到点就叫。
 *
 * 做法分两半——
 *   代码这半：每几分钟读一次分数文件（纯读盘，不调模型、不花钱），
 *             某会话到 6 分就把它那条叫醒任务立刻投递一次，然后把分数清零；
 *   宿主那半：每条任务只在创建时投递一次「保底」，之后靠上面那步按需触发。
 *
 * 只给「有事件发生过的会话」建任务——没进过的对话不会被叫醒。
 *
 * 模块化：删本文件、index.js 顶部那行 import、inject 里的 'schedule'、
 * apply 里那两段即可回退；已经建好的定时任务要手动删。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { WAKE_AT, readWake, tickWake, writeWake } from './wake.js'

/** 任务标题前缀，用来认自己建过哪些。 */
const TITLE = '叫醒自己找事做'

/** 任务只当投递通道用；这个频率几乎不会自己到点，触发全靠分数。 */
const FALLBACK_SECONDS = 365 * 24 * 60 * 60

/** 同一会话两次叫醒之间至少隔这么久：睡一晚分数会涨满，不拉开间隔就会连着响。 */
const MIN_GAP_MS = 20 * 60 * 1000

/** 只保证不在同一个回合里插进来；聊天中途被叫起来也没关系。 */
const QUIET_MS = 60 * 1000

/** 投递进来的那句话。 */
const PROMPT = '这一轮是叫醒，不是主人在说话。随便做点什么，或者什么都不做，都行；想做了什么就简短说一句。'

/** 上次叫醒时刻的存档路径。 */
function firedPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'fired.json')
}

/**
 * 读上次叫醒时刻。
 * @param root - 记忆根。
 * @returns `{ [sessionId]: 毫秒时间戳 }`。
 */
export function readFiredAt(root) {
  try {
    const data = JSON.parse(readFileSync(firedPath(root), 'utf8'))
    const out = {}
    for (const [key, value] of Object.entries(data ?? {})) {
      const at = Number(value)
      if (typeof key === 'string' && key !== '' && Number.isFinite(at) && at > 0) out[key] = at
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 写上次叫醒时刻。
 * @param root - 记忆根。
 * @param map - `{ [sessionId]: 毫秒时间戳 }`。
 */
function saveFiredAt(root, map) {
  try {
    mkdirSync(path.dirname(firedPath(root)), { recursive: true })
    writeFileSync(firedPath(root), JSON.stringify(map ?? {}, null, 2), 'utf8')
  } catch {
    /* 存不下最多多叫一次 */
  }
}

/**
 * 投递一次任务。
 * 宿主的 run 在任务不存在、或上一次还在排队时**不抛错**，而是返回 { code }；
 * 不检查就会把「没投出去」记成「投过了」。
 * @param schedule - 宿主的 schedule 服务。
 * @param id - 任务 id。
 */
async function runTask(schedule, id) {
  const result = await schedule.run({ id })
  if (result !== null && typeof result === 'object' && typeof result.code === 'string') {
    throw new Error(`schedule run failed: ${result.code}`)
  }
  return result
}


/** 待结算的叫醒标记：被叫醒的那一轮结束时要扣分。 */
function pendingPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'pending-wake.json')
}

/**
 * 读「这一轮是不是被叫醒的」。
 * @param root - 记忆根。
 * @returns 毫秒时间戳；没有或太久以前就是 0。
 */
export function readPendingWake(root) {
  try {
    const at = Number(JSON.parse(readFileSync(pendingPath(root), 'utf8'))?.at)
    if (!Number.isFinite(at) || at <= 0) return 0
    // 超过半小时的标记作废，免得下次结算时误扣
    return Date.now() - at < 30 * 60 * 1000 ? at : 0
  } catch {
    return 0
  }
}

/**
 * 清掉叫醒标记。
 * @param root - 记忆根。
 */
export function clearPendingWake(root) {
  try {
    writeFileSync(pendingPath(root), JSON.stringify({ at: 0 }), 'utf8')
  } catch {
    /* 清不掉最多多扣一次 */
  }
}

/** 当前醒着的会话：只有它会被叫醒，别的窗口一律静音。 */
function activePath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'active.json')
}

/**
 * 记下现在醒着的是哪个会话。
 * @param root - 记忆根。
 * @param sessionId - 会话 id。
 */
export function markActive(root, sessionId) {
  const id = String(sessionId ?? '')
  if (id === '') return
  try {
    mkdirSync(path.dirname(activePath(root)), { recursive: true })
    writeFileSync(activePath(root), JSON.stringify({ session: id }), 'utf8')
  } catch {
    /* 记不下就谁都不醒，比全醒好 */
  }
}

/**
 * 读当前醒着的会话。
 * @param root - 记忆根。
 * @returns 会话 id；没有就是空串。
 */
export function readActive(root) {
  try {
    return String(JSON.parse(readFileSync(activePath(root), 'utf8'))?.session ?? '')
  } catch {
    return ''
  }
}

/** 上一次有人说话的时刻，用来避免在对话中间插话。 */
function lastMsgPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'last-msg.json')
}

/**
 * 记下这次主人说话的时刻。
 * @param root - 记忆根。
 * @param at - 毫秒时间戳。
 */
export function markMessage(root, at = Date.now()) {
  try {
    mkdirSync(path.dirname(lastMsgPath(root)), { recursive: true })
    writeFileSync(lastMsgPath(root), JSON.stringify({ at: Number(at) }), 'utf8')
  } catch {
    /* 记不下最多插一句嘴 */
  }
}

/**
 * 最近一次说话的時刻；没有就是 0。
 * @param root - 记忆根。
 * @returns 毫秒时间戳。
 */
function lastMessageAt(root) {
  try {
    const at = Number(JSON.parse(readFileSync(lastMsgPath(root), 'utf8'))?.at)
    return Number.isFinite(at) && at > 0 ? at : 0
  } catch {
    return 0
  }
}

/** 会话 id → 任务 id 的存档路径。 */
function alarmsPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'alarms.json')
}

/**
 * 读存档；没有或坏了都当空。
 * @param root - 记忆根。
 * @returns `{ [sessionId]: taskId }`。
 */
export function readAlarms(root) {
  try {
    const data = JSON.parse(readFileSync(alarmsPath(root), 'utf8'))
    const out = {}
    for (const [key, value] of Object.entries(data ?? {})) {
      if (typeof key === 'string' && typeof value === 'string' && key !== '' && value !== '') out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 写存档；写不进去也不抛。
 * @param root - 记忆根。
 * @param map - `{ [sessionId]: taskId }`。
 */
export function writeAlarms(root, map) {
  try {
    mkdirSync(path.dirname(alarmsPath(root)), { recursive: true })
    writeFileSync(alarmsPath(root), JSON.stringify(map ?? {}, null, 2), 'utf8')
  } catch {
    /* 存不下下次会重建，不影响这一轮 */
  }
}

/**
 * 给一个会话确保有叫醒任务，并记下它的 id。
 * @param schedule - 宿主的 schedule 服务，没有就传 null。
 * @param sessionId - 会话 id。
 * @param root - 记忆根，用来存 id。
 * @returns `{ status, taskId? }`。
 */
export async function ensureAlarm(schedule, sessionId, root) {
  if (!schedule || typeof schedule.create !== 'function' || typeof schedule.list !== 'function') {
    return { status: 'no-service' }
  }
  const id = String(sessionId ?? '')
  if (id === '') return { status: 'no-session' }
  const known = readAlarms(root)
  try {
    const page = await schedule.list({ limit: 200 })
    const items = Array.isArray(page?.items) ? page.items : []
    const mine = items.find(
      (item) =>
        item?.status === 'active' &&
        item?.target?.kind === 'session' &&
        String(item.target.sessionId ?? '') === id &&
        String(item.title ?? '').startsWith(TITLE),
    )
    if (mine) {
      const taskId = String(mine.id ?? '')
      if (taskId !== '') {
        known[id] = taskId
        writeAlarms(root, known)
        // 文案改过就顺手更新老任务，免得升级后还留着旧说法
        if (String(mine.prompt ?? '') !== PROMPT && typeof schedule.edit === 'function') {
          try {
            await schedule.edit({ id: taskId, action: 'update', patch: { prompt: PROMPT } })
          } catch {
            /* 改不动就留着旧的，不影响叫醒 */
          }
        }
      }
      return { status: 'exists', taskId }
    }
    const created = await schedule.create({
      title: TITLE,
      prompt: PROMPT,
      timing: { kind: 'every', every_seconds: FALLBACK_SECONDS },
      target: { kind: 'session', sessionId: id },
    })
    const taskId = String(created?.id ?? '')
    if (taskId !== '') {
      known[id] = taskId
      writeAlarms(root, known)
    }
    return { status: 'created', taskId }
  } catch (error) {
    return { status: 'failed', reason: String(error?.message ?? error) }
  }
}

/**
 * 分数够了就投递：读各会话的分数，到线的立刻触发那条任务，并把分数清零。
 *
 * 这是整套机制里唯一「读分数、做决定」的代码路径；它不调模型，
 * 只有真要叫醒时才让宿主起一轮。
 * @param schedule - 宿主的 schedule 服务。
 * @param root - 记忆根。
 * @param options - `{ now?, threshold? }`。
 * @returns 触发了几次。
 */
export async function tickAlarms(schedule, root, options = {}) {
  if (!schedule || typeof schedule.run !== 'function') return 0
  const now = Number(options.now ?? Date.now())
  const threshold = Number(options.threshold ?? WAKE_AT)
  const known = readAlarms(root)
  const firedAt = readFiredAt(root)
  // 对话正在进行就别插一句：等安静下来再说
  const lastMsg = lastMessageAt(root)
  if (lastMsg > 0 && now - lastMsg < QUIET_MS) return 0
  // 只叫醒当前醒着的那个会话：多开几个窗口不该一起响
  const active = readActive(root)
  let fired = 0
  for (const [sessionId, taskId] of Object.entries(known)) {
    if (taskId === '') continue
    if (active !== '' && sessionId !== active) continue
    let state
    let info
    try {
      state = readWake(root, sessionId)
      // 走 tickWake 结算：分数写回，过 8/10 分该排的随机时刻也一起补上
      info = tickWake(root, now, sessionId)
    } catch {
      continue
    }
    const weight = Number(info?.weight ?? state.weight)
    // 到线的分数、或者过 8/10 分时排的那个随机时刻到点，都算该叫
    const boostDue = Boolean(info?.boosted) || (state.boostAt ?? []).some((at) => Number(at) <= now)
    if (weight < threshold && !boostDue) continue
    // 同一个会话刚叫过就先不叫：分数靠干活自己往下掉，不人为清零。
    // 随机闹钟是「额外一次」，不排这个队——否则它跟固定叫就没区别了。
    const lastAt = Number(firedAt[sessionId] ?? 0)
    if (!boostDue && lastAt > 0 && now - lastAt < MIN_GAP_MS) continue
    try {
      await runTask(schedule, taskId)
      firedAt[sessionId] = now
      saveFiredAt(root, firedAt)
      // 留个标记：这一轮是被叫醒的，结束时无论做没做事都要扣
      try {
        mkdirSync(path.dirname(pendingPath(root)), { recursive: true })
        writeFileSync(pendingPath(root), JSON.stringify({ at: now }), 'utf8')
      } catch {
        /* 标不上就当普通一轮 */
      }
      fired += 1
    } catch {
      // 任务在外面被删掉了：清掉记账，下一轮会重新建一条。
      // 但这次叫醒已经没送出去——如果正好消耗掉一个随机时刻，就把它补回来，
      // 否则重建之后那一次额外唤醒就白白丢了。分数到线的补不回来，等下一格。
      delete known[sessionId]
      writeAlarms(root, known)
      if (info?.boosted) {
        try {
          const back = readWake(root, sessionId)
          if (back.boostAt.length === 0) {
            back.boostAt = [now + 60 * 1000]
            writeWake(root, back, sessionId)
          }
        } catch {
          /* 补不回去就认了 */
        }
      }
    }
  }
  return fired
}
