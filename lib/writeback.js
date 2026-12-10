/**
 * 写回（2026-11-28 P3-S6 从 index.js 搬出）。
 *
 * log 追加、页追加、来源标签。参数校验与截断仍在这里，
 * 「写到哪」由 store.storage / store.read 决定，模块不自己碰文件系统。
 */
import path from 'node:path'
import { nowStamp } from './day.js'
import { pageHint } from './indexcheck.js'
import { isJudgmentPage, sourceKind } from './source.js'
import { parseSeqSource, verifySource } from './source-verify.js'
import { resolveSession } from './seqread.js'
import { appendRecord, makeRecord, normalizeScope, SCOPE_RE, DEFAULT_SCOPE } from './records.js'

export function appendLog(store, title, body, source) {
    const cleanTitle = String(title ?? '').trim().slice(0, 120)
    const cleanBody = String(body ?? '').trim().slice(0, 4000)
    if (!cleanTitle || !cleanBody) return { status: 'rejected', reason: 'title 和 text 都要有内容' }
    const tag = store.sourceTag(source)
    const entry = `\n## [${nowStamp()}] note | ${cleanTitle}${tag}\n- ${cleanBody.replace(/\r?\n/g, '\n- ')}\n`
    // log 也走存储适配器：页面 I/O 不在 writeback 里直接碰文件系统。
    store.storage.append('log.md', entry)
    return { status: 'ok', appended: cleanTitle, ...(tag === '' ? {} : { source: tag.trim() }) }
  }

  // 同一件事只记一次：重复发生的次数交给 loss 文件里的计数，不靠往 log 里堆条目
export function appendLogOnce(store, title, body) {
    const cleanBody = String(body ?? '').trim().slice(0, 600)
    if (!cleanBody) return
    if (!store.storage.exists('log.md')) return
    const tail = store.read('log.md').slice(-6000)
    if (tail.includes(cleanBody)) return
    store.appendLog(title, cleanBody)
  }

  /**
   * 来源标签：只在新建页时写一行，旧页一律不动。
   *
   * 为什么不给旧页补：批量重判等于把所有旧记忆重写一遍，
   * 而且旧页里哪些是推断已经无从查证了，硬标反而更假。
   * @param origin - stated / observed / inferred，其它值一律当没给。
   * @returns 形如 `> 来源：推断（未经核实）` 的一行；没给就是空串。
   */
export function originLine(origin) {
    const label = { stated: '主人亲口说的', observed: '自己查证过的', inferred: '推断，未经核实' }[origin]
    return label === undefined ? '' : `> 来源：${label}\n\n`
  }

/** 同一天、同一来源重复写时，给标题加序号，保证一节一 id。 */
function uniqueHeading(existingText, base) {
  let heading = base
  let n = 2
  while (existingText.includes(`\n## ${heading}\n`) || existingText.startsWith(`## ${heading}\n`)) {
    heading = `${base} · #${n}`
    n += 1
  }
  return heading
}

/**
 * 写页的作用域：没给就用 config.scope；非法值或 'all' 返回 null，让 appendPage 拒绝。
 * @param store - 记忆实例。
 * @param scope - 调用方传的 scope。
 * @returns 合法 scope 或 null。
 */
function resolveWriteScope(store, scope) {
  const configured = normalizeScope(store.config?.scope, DEFAULT_SCOPE)
  const fallback = configured === 'all' ? DEFAULT_SCOPE : configured
  if (scope === undefined || scope === null || String(scope).trim() === '') return fallback
  const clean = String(scope).trim()
  return SCOPE_RE.test(clean) ? clean : null
}

export function appendPage(store, page, body, source, origin, actor = 'agent', quote = '', scope = undefined) {
    const rel = String(page ?? '').trim()
    const cleanBody = String(body ?? '').trim().slice(0, 6000)
    const cleanSource = String(source ?? '').trim()
    if (cleanSource === '') {
      return {
        status: 'rejected',
        reason: '写页必须带来源：seq 123-456、file path:line、tool name @ time 或 journal YYYY-MM-DD；不接受「无 seq」',
      }
    }
    if (sourceKind(cleanSource) === null) {
      return {
        status: 'rejected',
        reason: '来源要能指回原文：seq 123-456、file path:line、tool name @ time 或 journal YYYY-MM-DD；不接受「无 seq」或自由文本',
      }
    }
    if (!rel.endsWith('.md') || rel.startsWith('/') || rel.includes('..')) {
      return { status: 'rejected', reason: 'page 必须是记忆根内的 .md 相对路径' }
    }
    // 索引、日志、人格这些是结构文件，用专门工具写；mem_page 只写内容页
    if (/^(index|log|SOUL|MEMORY|BOOTSTRAP|AGENTS)\.md$/i.test(rel)) {
      return { status: 'rejected', reason: '这是结构文件，用对应工具或直接编辑，不要用 mem_page 追加' }
    }
    // 事实页不接受 inferred；推断只能进 projects/ 的判断节或 journal 日记
    if (origin === 'inferred' && !isJudgmentPage(rel)) {
      return { status: 'rejected', reason: '事实页不接受 inferred；推断只能写 projects/ 判断节或 journal 日记，事实页请给 seq/file/tool' }
    }
    if (!cleanBody) return { status: 'rejected', reason: 'text 不能为空' }
    // P3：写页也要落 scope；不填用 config.scope，非法值直接拒绝而不是悄悄写错归属。
    const cleanScope = resolveWriteScope(store, scope)
    if (cleanScope === null) {
      return { status: 'rejected', reason: 'scope 必须形如 类型:名字（如 user:default、project:jiyiti）；不填用 config.scope' }
    }
    // 来源格式对还不够：agent 写页时到会话日志里核对 seq 真能落脚（quote 给了还要核对摘句）。
    // 系统写页、file/tool/journal 来源不做这项校验——类型不同，且系统页不该被会话是否在而卡住。
    let verify = { status: 'skipped' }
    if (actor === 'agent') {
      verify = verifySource({ source: cleanSource, quote, session: store.activeSession })
      if (verify.status === 'rejected') return verify
    }
    // P4：页面读写走存储适配器，模块不再自己 mkdir/appendFile。
    store.storage.ensureDir(path.dirname(rel))
    const existingText = store.read(rel)
    if (!store.storage.exists(rel)) {
      store.storage.append(rel, `# ${rel.replace(/\.md$/, '')}\n\n${originLine(origin)}`)
    }
    const tag = store.sourceTag(cleanSource)
    const heading = uniqueHeading(existingText, `[${nowStamp()}] 补充${tag}`)
    store.storage.append(rel, `\n## ${heading}\n${cleanBody}\n`)
    // 记录里带上核对用的会话 id，以后复核不用再从页里猜；没有就 null。
    const parsedSource = parseSeqSource(cleanSource)
    let recordSession = typeof verify.session === 'string' && verify.session !== '' ? verify.session : null
    if (recordSession === null && parsedSource !== null) {
      recordSession = resolveSession(parsedSource.session !== '' ? parsedSource.session : store.activeSession) || null
    }
    let recordWarning = null
    try {
      appendRecord(store.root, makeRecord({
        page: rel,
        heading,
        scope: cleanScope,
        actor,
        source: cleanSource,
        sourceKind: sourceKind(cleanSource),
        origin,
        session: recordSession,
      }))
    } catch (error) {
      // 页已经写进去了；记录失败要告警，不能把成功报成“记录也成功了”
      recordWarning = `记录写入失败：${String(error?.message ?? error)}`
      console.warn(`[memory] record write failed for ${rel}: ${recordWarning}`)
    }
    store.invalidate(rel)
    let hint = null
    try {
      if (store.storage.exists('index.md')) hint = pageHint(store.read('index.md'), rel)
    } catch {
      /* 读不到索引就不提示 */
    }
    const out = hint === null ? { status: 'ok', page: rel } : { status: 'ok', page: rel, hint }
    // 旧的 warning 字段合并所有告警，只认它的调用方不会漏；recordWarning 另留一份细分。
    const warnings = []
    if (typeof verify.warning === 'string' && verify.warning !== '') warnings.push(verify.warning)
    if (recordWarning !== null) warnings.push(recordWarning)
    if (warnings.length > 0) out.warning = warnings.join('；')
    if (recordWarning !== null) out.recordWarning = recordWarning
    return out
  }

  /**
   * 系统/插件写页：来源自动补，不要求人给 seq。
   * 只用于自动整理、脚手架、工具落页；不经过 mem_page。
   * @param page - 页相对路径。
   * @param body - 正文。
   * @param source - 可省；省了写 tool system @ 时间。
   * @param scope - 可省；省了用 store.config.scope。
   * @returns 同 appendPage。
   */
export function writeSystemPage(store, page, body, source, scope = undefined) {
    const auto = String(source ?? '').trim() || `tool system @ ${new Date().toISOString()}`
    return appendPage(store, page, body, auto, undefined, 'system', '', scope)
  }

  // 索引体检：只报不改，改不改由模型决定
