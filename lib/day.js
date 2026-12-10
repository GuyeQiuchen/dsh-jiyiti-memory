/** 本地日期，`YYYY-MM-DD`。日期字段用它，别各处 re-invent。 */
export function today() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * 本地日期时间，`YYYY-MM-DD HH:mm:ss`。
 *
 * 记忆页的每一节都用它做标题：只写日期时，同一天多次写入无法排序，
 * 跨天回看也分不清先后。时间精确到秒，同一分钟内连续写也不会撞标题。
 */
export function nowStamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `
    + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

