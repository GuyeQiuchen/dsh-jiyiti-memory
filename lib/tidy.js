/**
 * 整理状态模块：自包含，可整块删除。
 *
 * 只读写 .fish-memory/tidy.json，记录上次整理时间。
 * 自动草案和夜间追加会读取它判断是否到期；不再往 boot 里顶提醒行，
 * 也不再为整理创建独立的 schedule 唤醒任务。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

/**
 * 状态文件的路径。
 * @param root - 记忆根。
 * @returns 绝对路径。
 */
export function tidyPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'tidy.json')
}

/**
 * 读状态；文件不存在或坏了都返回 null。
 * @param root - 记忆根。
 * @returns `{ at, count }` 或 null。
 */
export function readTidy(root) {
  try {
    const data = JSON.parse(readFileSync(tidyPath(root), 'utf8'))
    const at = Number(data?.at)
    const count = Number(data?.count)
    return {
      at: Number.isFinite(at) ? at : null,
      count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
    }
  } catch {
    return null
  }
}

/**
 * 打点：记下这次整理。
 * @param root - 记忆根。
 * @returns 写入后的状态。
 */
export function markTidy(root) {
  const previous = readTidy(root)
  const state = { at: Date.now(), count: (previous?.count ?? 0) + 1 }
  const file = tidyPath(root)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(state, null, 2), 'utf8')
  return state
}

/**
 * 多久算该整理一次：默认 24 小时。
 * @param config - 插件配置。
 * @returns 毫秒。
 */
export function tidyInterval(config) {
  const hours = Number(config?.tidyHours)
  return (Number.isFinite(hours) && hours > 0 ? hours : 24) * 60 * 60 * 1000
}

/**
 * 是否到期。没整理过也算到期（新装的一直没整理，更该提）。
 * @param root - 记忆根。
 * @param config - 插件配置。
 * @returns `{ due, first, hoursSince, count }`。
 */
export function tidyDue(root, config) {
  const state = readTidy(root)
  const span = tidyInterval(config)
  if (state === null || state.at === null) return { due: true, first: true, hoursSince: null, count: 0 }
  const gap = Date.now() - state.at
  return { due: gap >= span, first: false, hoursSince: Math.floor(gap / 3600000), count: state.count }
}
