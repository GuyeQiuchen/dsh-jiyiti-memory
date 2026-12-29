/**
 * 日记状态模块：自包含，可整块删除。
 *
 * 只读写 .fish-memory/diary.json，记录上次写完时间和篇数；
 * diaryPageOf 用于计算当天的日记页。日记由夜间追加步骤触发，
 * 不再创建独立的 schedule 唤醒任务，也不再往 boot 里顶提醒行。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

/** 状态文件：上次写完的时间。 */
export function diaryPath(root) {
  return path.join(String(root ?? ''), '.fish-memory', 'diary.json')
}

/**
 * 读状态；没有或坏了都返回 null。
 * @param root - 记忆根。
 * @returns `{ at, count }` 或 null。
 */
export function readDiary(root) {
  try {
    const data = JSON.parse(readFileSync(diaryPath(root), 'utf8'))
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
 * 打点：记下这篇日记写完了。
 * @param root - 记忆根。
 * @returns 写入后的状态。
 */
export function markDiary(root) {
  const previous = readDiary(root)
  const state = { at: Date.now(), count: (previous?.count ?? 0) + 1 }
  const file = diaryPath(root)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(state, null, 2), 'utf8')
  return state
}

/**
 * 今天这篇日记该写在哪个页：`journal/YYYY-MM-DD.md`，一天一份。
 * @param now - 毫秒时间戳，默认此刻。
 * @returns 记忆根下的相对路径。
 */
export function diaryPageOf(now = Date.now()) {
  const d = new Date(now)
  const pad = (n) => String(n).padStart(2, '0')
  return `journal/${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.md`
}
