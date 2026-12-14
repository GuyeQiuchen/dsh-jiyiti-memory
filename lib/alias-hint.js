/**
 * 别名命中提示（2026-12-11 主人定）。
 *
 * 解决的问题：主人说「BC」，我知道那是 billion-context——但我忘了，空问了一句「BC 指谁」。
 * 记忆里写过的东西，靠模型自己想起来不可靠；靠每轮都念又会被当背景。
 * 折中：只在**这一轮真的出现代号**时，往回合里塞一行提示，动完就沉进历史。
 *
 * 为什么能这么便宜：注入走 `agent/pre-step` 追加一条消息（跟每日快照同一条路），
 * 不改 system prompt，所以前缀缓存一个字都不受影响。
 *
 * 页格式（`identity/aliases.md`，一行一条）：
 *   - BC → billion-context | projects/dsh-plugins.md（seq 17853-17855）
 * 箭头右面是实体的意思，竖线后面是可选的"去哪儿看"。两者都缺的行会被忽略。
 */

/** 一行别名的解析：`- 别名 → 含义 | 去哪儿看`。 */
const ALIAS_LINE_RE = /^\s*[-*]\s*([^\s→|=]+)\s*(?:→|->|=)\s*([^|]+?)\s*(?:\|\s*(.+?))?\s*$/

/**
 * 把别名页解析成数组。
 * @param text - `identity/aliases.md` 的正文。
 * @returns `{ alias, meaning, where }[]`；空页返回空数组。
 */
export function parseAliases(text) {
  const out = []
  const seen = new Set()
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (line.trim().startsWith('#') || line.trim() === '') continue
    const match = ALIAS_LINE_RE.exec(line)
    if (match === null) continue
    const alias = match[1].trim()
    const meaning = match[2].trim()
    const where = (match[3] ?? '').trim()
    if (alias === '' || meaning === '') continue
    const key = alias.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ alias, meaning, where })
  }
  return out
}

/** 别名在句子里出现的位置：ASCII 要求词边界，中文直接找。 */
function located(text, alias) {
  const body = String(text ?? '')
  const needle = String(alias ?? '')
  if (body === '' || needle === '') return false
  const isAscii = /^[A-Za-z0-9_.\-]+$/.test(needle)
  if (!isAscii) return body.includes(needle)
  const lower = body.toLowerCase()
  const target = needle.toLowerCase()
  let from = 0
  while (from <= lower.length) {
    const at = lower.indexOf(target, from)
    if (at < 0) return false
    const before = at === 0 ? '' : lower[at - 1]
    const after = lower[at + target.length] ?? ''
    const wordChar = (ch) => ch !== '' && /[a-z0-9_.\-]/.test(ch)
    if (!wordChar(before) && !wordChar(after)) return true
    from = at + 1
  }
  return false
}

/**
 * 找出这句话命中的第一个别名，给出提示文本。
 *
 * 只给一条：同一轮塞两条以上就变成"念目录"，反而没人看。
 * 同一天同一个别名只提一次（`seen` 由调用方持久化），避免复读。
 *
 * @param text - 主人这一轮说的话。
 * @param aliases - `parseAliases()` 的结果。
 * @param options - `{ today, seen }`：`seen` 是 `alias(小写) → 日期` 的映射。
 * @returns 提示文本；没命中返回空串。
 */
export function aliasHint(text, aliases, options = {}) {
  const today = String(options.today ?? '')
  const seen = options.seen ?? {}
  for (const item of Array.isArray(aliases) ? aliases : []) {
    if (!located(text, item.alias)) continue
    if (today !== '' && seen[`alias:${item.alias.toLowerCase()}`] === today) continue
    const where = item.where === '' ? '' : ` ${item.where}`
    const key = `alias:${item.alias.toLowerCase()}`
    return { alias: item.alias, text: `『记忆留存』${item.alias} = ${item.meaning}${where}`, key }
  }
  return { alias: '', text: '', key: '' }
}

/**
 * 关键词命中提示（2026-12-11 主人定）：触发不只认代号，也看你这句话里的词。
 *
 * 格式固定成三件：标记 + 关键词所在句的略缩 + seq，不加任何"用什么工具"的提示
 * （那些话模型自己会查，写进提示只是占地方）。
 *
 * 只在**跨会话**的原话命中时提：同一个会话里刚说过的话再提一遍就是复读。
 *
 * @param items - `hybridSearch()` 的 items。
 * @param options - `{ today, seen, activeSession, maxChars }`。
 * @returns `{ text, key }`；没命中时两者都是空串。
 */
export function keywordHint(items, options = {}) {
  const today = String(options.today ?? '')
  const seen = options.seen ?? {}
  const active = String(options.activeSession ?? '')
  const maxChars = Math.max(10, Number(options.maxChars ?? 40))
  const terms = (Array.isArray(options.terms) ? options.terms : []).map((t) => String(t).toLowerCase()).filter((t) => t.length >= 2)
  // 相关性闸：一句话里有几个词真落在这条摘录里。RRF 的第一名经常是"弱相关"，不提比错提好。
  const needed = terms.length <= 2 ? 1 : 2
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.source !== 'raw') continue
    if (terms.length > 0) {
      const body = String(item.snippet ?? '').toLowerCase()
      const hit = terms.filter((term) => body.includes(term)).length
      if (hit < needed) continue
    }
    const session = String(item.session ?? '')
    if (active !== '' && session === active) continue
    const key = `raw:${Number(item.seqFrom ?? 0)}`
    if (today !== '' && seen[key] === today) continue
    const sentence = firstSentence(item.snippet, maxChars)
    if (sentence === '') continue
    const from = Number(item.seqFrom ?? 0)
    const to = Number(item.seqTo ?? from)
    const where = from > 0 ? ` seq ${from}-${to}` : ''
    return { text: `『记忆留存』「${sentence}」${where}`, key }
  }
  return { text: '', key: '' }
}

/** 从原话节摘录里取「关键词所在的那一句」，去掉 `[seq N] 角色：` 前缀并压到 maxChars。 */
function firstSentence(snippet, maxChars) {
  const lines = String(snippet ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')
  for (const line of lines) {
    const body = line.replace(/^\[seq\s+\d+[^\]]*\]\s*/, '').replace(/^[^：:]{1,8}[：:]\s*/, '')
    if (body === '') continue
    const cut = body.split(/(?<=[。！？!?])/)[0] ?? body
    const text = cut.length > maxChars ? `${cut.slice(0, maxChars)}…` : cut
    return text.trim()
  }
  return ''
}
