// 改这个包之前先读 docs/ORIENTATION.md（取向、故意不做什么、什么情况该推翻）。
import { appendLive, readLive, shortSession, isNoiseTopic } from './lib/live.js'
import { parsePointer, checkPointer } from './lib/pointers.js'
import { readFileSync, statSync, readdirSync, writeFileSync, appendFileSync, mkdirSync, unlinkSync } from 'node:fs'
import { parseAliases, aliasHint, keywordHint } from './lib/alias-hint.js'
import { homedir } from 'node:os'
import path from 'node:path'
// —— 心情模块（可删）：删掉这一行、lib/mood.js、boot 里那一段和 app.js 的 inferMood 接线即可干净回退
import { inferMood, moodLine, moodLineWithin, writeMood, writeMoodScores } from './lib/mood.js'
// 2026-11-28 P3：引擎只从这里进；不许深引用 rank/tidy 等内部文件。
import { rank, answerable, parseLogEntries, draftConsolidation, draftMarkdown } from './lib/engine/api.js'
// —— 取原料模块（可删）：删掉这一行、lib/harvest.js 和 mem_harvest 工具即可
import { harvest } from './lib/harvest.js'
// —— 整理提醒模块（可删）：删掉这一行、lib/tidy.js、boot 里那一段和 markTidy 那行即可
import { tidyDue, markTidy } from './lib/tidy.js'
// —— 日记提醒模块（可删）：删掉这一行、lib/diary.js、boot 里那一段和 mem_diary 工具即可
import { markDiary, diaryPageOf } from './lib/diary.js'
// —— 整理模块（可删）：删掉这一行、lib/consolidate.js 和 mem_consolidate 工具即可
import { buildWorklist } from './lib/consolidate.js'
// —— 主动唤醒（可删）：删掉这一行、lib/wake.js、boot 里那段和 apply 里两个钩子即可
import { dropWake, wakeLine } from './lib/wake.js'
// —— 定时叫醒（可删）：删掉这一行、lib/alarm.js、inject 里的 'schedule' 和 apply 里那一段即可
import { clearPendingWake, ensureAlarm, markActive, markMessage, readPendingWake, tickAlarms } from './lib/alarm.js'
// —— 夜间追加（可删）：回合收尾时以 steer 追加「整理 + 日记」一步，不再用 schedule 叫醒
import { isNightlyTriggerKind, markNightly, nightlyPrompt, planNightly, turnTriggerKind } from './lib/nightly.js'
// —— 索引体检模块（可删）：删掉这一行、lib/indexcheck.js、appendPage 里的 hint 和 checkIndex 即可
import { indexPaths } from './lib/indexcheck.js'
import { buildTools } from './lib/tools/register.js'
import { ensureHome } from './lib/scaffold.js'
import { checkIndex, rebuildIndex, indexEntryFor } from './lib/index-edit.js'
import { ruleItems, rulesText, wrapRules, fitRules, rulesStatus, addRule, pushRuleRow, hardRulesText } from './lib/rules.js'
import { indexLines, logLines, growthText } from './lib/boot-display.js'
import { flattenText, clip } from './lib/text.js'
import { bootTextSync, workBrief } from './lib/boot.js'
import { headLines, seqNear, hitLines, recall, sourceTag } from './lib/recall-view.js'
import { appendLog, appendLogOnce, originLine, appendPage, writeSystemPage } from './lib/writeback.js'
import { findConflicts } from './lib/conflicts.js'
import { readRecords, checkRecords as auditRecords, supersede as supersedeRecord, archive as archiveRecord, expire as expireRecord, migrateRecords, hideSections, recordsByPage, hiddenSectionsForPage, normalizeScope, recordScope, DEFAULT_SCOPE } from './lib/records.js'
import { createStorage } from './lib/storage.js'
import { draftLine, expireDrafts, writeDraft } from './lib/drafts.js'
import { lossPath, mustKeepLines, looksLikeConstraint, termsOf, survivalCheck, liveText, recordLoss, clearLoss, lossWarning, lossPending } from './lib/survival.js'
// —— 硬信息判定（可删）：删掉这一行、lib/hardinfo.js、queryHint 里那两行即可
// —— 度量模块（可删）：删掉这一行、lib/metrics.js、recall 里两处 bumpMetric 和 status 里那行 metrics 即可
import { bumpMetric, metricsLine } from './lib/metrics.js'
// —— 压缩线模块（可删）：删掉这一行、lib/compact.js、boot 里那一段即可
import { compactionLine } from './lib/compact.js'
import { runAutoInterval, repairIntervalStubs } from './lib/auto-interval.js'
import { autoMigrate, readAutoMigrate } from './lib/auto-migrate.js'
import { readSeqRange } from './lib/seqread.js'
// —— 旧页提醒模块（可删）：删掉这一行、lib/oldpage.js、boot 里那一段即可
import { oldPageLine } from './lib/oldpage.js'
import { runRawPages } from './lib/raw-pages.js'
import { collectRawMaterial, groupRawMaterial } from './lib/raw-material.js'

const DEFAULTS = {
  // 1.2.1-OA：默认只注册一个 mem_call 统一工具（action + args）；要回旧 18 个独立工具写 'legacy'。
  toolMode: 'unified',
  // 人格从哪来：inline = 插件注入（默认，现状）；preset = 由 agent preset 提供，插件不再注入。
  // 2026-11-28 加这个开关是为了「搬家」：切换只改配置，不用去删三处代码。
  personaMode: 'inline',
  personaPage: 'SOUL.md',
  personaMaxTokens: 2000,
  // 2026-11-28：bm25 / strict 是默认口径；legacy 只在引擎抛错时自动兜底。
  // 配置里仍可写 legacy，作为排障时的临时手动覆盖，但正常路径不再用它。
  searchMode: 'bm25',
  answerMode: 'strict',
  // 到期自动生成整理草案；关掉就回到「模型自己调 mem_consolidate」的旧流程。
  autoConsolidate: true,
  // 压缩后主动调模型写一条区间记忆。默认打开；关掉后每次压缩不再多一次模型调用。
  autoInterval: true,
  autoIntervalPage: 'journal/intervals',
  autoIntervalMaxChars: 20000,
  autoIntervalMaxOutputTokens: 2400,
  autoIntervalTimeoutMs: 60000,
  autoIntervalProvider: '',
  autoIntervalModel: '',
  bootMaxChars: 1400,
  moodMaxChars: 320,
  // 2026-12-12：心情改成规则自动推断（只看主人这一轮的话）。
  // 默认 **关**：装完就往 boot 里塞一行情绪，这是主人该自己决定的事，不该是默认行为。
  moodAuto: false,
  moodTtlHours: 8,
  recallMaxChars: 1600,
  maxRecallResults: 6,
  maxIndexLines: 10,
  maxLogEntries: 2,
  rulesPage: 'identity/house-rules.md',
  growthPage: 'identity/growth.md',
  mustKeepPage: 'identity/must-keep.md',
  survivalCoverage: 0.6,
  // 投影式压缩（远段只剩关键词）下，按「所在行」核对时用的覆盖率阈值
  keywordCoverage: 0.5,
  maxWarnChars: 180,
  // 警告的保质期：超过这个时间就不在 boot 里念了。每次重新核对到丢失会刷新它
  warnMaxAgeMs: 2 * 60 * 60 * 1000,
  maxGrowthChars: 220,
  maxRulesChars: 500,
  maxRuleChars: 22,
  // 自动提示最多占多少字：命中强的时候会带几行正文，别让它把 boot 撑爆
  // 2026-11-22 为什么默认关：线上度量是「自动提示 15 次、0 次真去读」，
  rulesHint: true,
  // 定时叫醒 / 整理轮的开关：false 就不给会话挂任务，也不跑「分数够了才叫」的轮询。
  // 关掉不影响记忆本身（boot、回忆、写回照旧），只是不再主动开新会话找事做。
  alarm: true,
  // 日记：默认开、一天一篇。关掉只是不再提醒，写过的页照旧。
  diary: true,
  diaryHours: 24,
  // P3：记录归属的作用域。写页不填 scope 落这里；召回默认只看这里，'all' 跨作用域。
  scope: DEFAULT_SCOPE,
  // P4：页面存储实现。当前只认 markdown；Store 构造时也可直接注入适配器（测试用）。
  storage: 'markdown',
  // 2026-12-02 原话页：只写 user/assistant 正文，默认关；先 shadow 观察再开 on。
  rawPageMode: 'on',
  rawPageDir: 'journal/raw',
  rawPageTargetChars: 4500,
  rawPageMaxChars: 6000,
  rawPageMaxTurns: 20,
}



// 事件里的正文形状有时是字符串、有时是块数组，压成纯文本再比对
/**
 * 整文件写入走临时文件再改名：写到一半断电也不会留下半截页
 * 追加写（log）不需要这个，追加失败最多多一行
 * @param file - 目标文件
 * @param data - 要写的文本
 */

// 人格不再写死在代码里（2026-12-11 主人定）：从 SOUL.md 读，别人改页就能换人设。
// 插件只负责「读这一页、按 personaMaxTokens 截断、注入一行」，不自带任何性格。
// 名字和称呼仍从同一页解析（personaLine），这两样单独成句，不进人格正文。

function resolveRoot(config) {
  const configured = typeof config?.memoryRoot === 'string' ? config.memoryRoot.trim() : ''
  if (configured) return configured.startsWith('~') ? path.join(homedir(), configured.slice(1)) : configured
  return process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'memory') : path.join(homedir(), '.memory')
}

class Store {
  constructor(root, config, options = {}) {
    this.root = root
    // 合并默认值：单测和外部调用常只传 {}，裸 config 会让 clip(text, undefined) 把 boot 截成空壳
    this.config = { ...DEFAULTS, ...(config ?? {}) }
    this.cache = new Map()
    // P4：页面 I/O 全交给存储适配器。第三种参数或 config.storage 是对象时直接注入（测试用内存适配器）。
    const opts = options !== null && typeof options === 'object' && typeof options.read === 'function'
      ? { storage: options }
      : (options ?? {})
    const configured = this.config?.storage
    const injected = opts.storage !== undefined
      ? opts.storage
      : (configured !== null && typeof configured === 'object' ? configured : null)
    this.storage = injected ?? createStorage({
      kind: typeof configured === 'string' ? configured : 'markdown',
      root,
      cache: this.cache,
    })
    // 最近一条主人说的话：自动提示拿它去检索，没有就不提示
    this.lastQuery = ''
    // 上一次提示过的「话+页」，同一对只记一次热度
    this.hintedFor = ''
    // 最近有事件的会话 id：唤醒分数按会话分开存，boot 时用它找自己那份
    this.activeSession = ''
    // 上一轮顶过的提示，等这一轮结束再结算「有没有被用上」
    this.pendingHint = null
    // 引擎兜底：只记这次进程里发生过的异常，成功一次就清掉对应那条。
    // ranker / answerer 留成实例字段，测试可以替换成会抛错的假引擎。
    this.ranker = rank
    this.answerer = answerable
    this.engineFallback = { rank: null, answer: null }
  }

  /** 引擎异常日志：写进记忆根的隐藏文件，不占页、不进索引。 */
  engineFallbackLogPath() { return path.join(this.root, '.engine-fallback.log') }

  /** 把一次引擎异常记下来：控制台一条、落盘一条；同一个错不重复刷。 */
  noteEngineFallback(area, error) {
    const message = String(error?.message ?? error ?? 'unknown').replace(/\s+/g, ' ').slice(0, 200)
    const prev = this.engineFallback?.[area] ?? null
    const entry = { at: new Date().toISOString(), area, message, count: (prev?.count ?? 0) + 1 }
    this.engineFallback = { rank: this.engineFallback?.rank ?? null, answer: this.engineFallback?.answer ?? null, [area]: entry }
    if (prev !== null && prev.message === message) return
    console.warn(`[memory] ${area} 引擎异常，已回退 legacy：${message}`)
    try {
      mkdirSync(this.root, { recursive: true })
      const file = this.engineFallbackLogPath()
      try {
        if (statSync(file).size > 64 * 1024) writeFileSync(file, readFileSync(file, 'utf8').slice(-32 * 1024), 'utf8')
      } catch { /* 文件还不存在，正常 */ }
      appendFileSync(file, `${entry.at} ${area} ${message}\n`, 'utf8')
    } catch { /* 日志写不进去，也不能拦住回退 */ }
  }

  /** 主引擎成功一次就清掉对应告警；另一个引擎的告警不受影响。 */
  clearEngineFallback(area) {
    if (this.engineFallback?.[area]) this.engineFallback[area] = null
  }

  /** 当前还在兜底的引擎，给 boot / recall / mem_status 共用。 */
  engineWarningText() {
    const names = { rank: '检索', answer: '拒答' }
    const active = Object.entries(this.engineFallback ?? {}).filter(([, value]) => value !== null)
    return active.map(([area, value]) => `${names[area] ?? area}：${value.message}`).join('；')
  }

  /** boot 里的一行告警；没有异常就是空串，不占预算。 */
  engineWarningLine() {
    const text = this.engineWarningText()
    if (text === '') return ''
    return `· ⚠ 引擎出错，已回退旧口径：${clip(text, 80)}（详见 .engine-fallback.log）`
  }

  /** 生成一份 A/B/C 草案；mem_consolidate 和到期自动整理共用这一条。 */
  generateConsolidationDraft() {
    const pages = this.listPages().map((rel) => ({ rel, text: this.read(rel) }))
    const entries = parseLogEntries(this.read('log.md'))
    // 2026-12-03：原话页也是整理原料；只取当前会话，避免分会话的对话混进主会话的判断。
    let rawDrafts = []
    try {
      rawDrafts = groupRawMaterial(collectRawMaterial(this, { session: this.activeSession }))
    } catch {
      rawDrafts = []
    }
    const result = draftConsolidation({ entries, pages, rawDrafts, minGroup: 3, maxSpanDays: 30, threshold: 0.5 })
    result.markdown = draftMarkdown(result)
    expireDrafts(this.root)
    return writeDraft(this.root, result)
  }

  /**
   * 到期就自动出草案，不要求模型先调工具。
   * 生成成功或「没材料」都打点，避免每轮 boot 重复算；生成失败则不打点，下一轮重试。
   * @returns `{ ran, created? , reason?, error? }`
   */
  autoConsolidate() {
    if (this.config?.autoConsolidate === false) return { ran: false, reason: 'disabled' }
    const due = tidyDue(this.root, this.config)
    if (!due.due) return { ran: false, reason: 'not-due' }
    let created
    try {
      created = this.generateConsolidationDraft()
    } catch (error) {
      const message = String(error?.message ?? error)
      console.warn(`[memory] 自动整理草案失败：${message}`)
      return { ran: false, reason: 'error', error: message }
    }
    try {
      markTidy(this.root)
    } catch {
      /* 打点失败也不影响草案 */
    }
    return { ran: true, created }
  }

  /** 拒答判定：strict 抛错才回退 legacy；ok=false 是正常判定，不触发回退。 */
  answerVerdict(terms, hits) {
    const mode = this.config?.answerMode === 'legacy' ? 'legacy' : 'strict'
    if (mode === 'legacy') return this.answerer({ terms, hits }, { mode: 'legacy' })
    try {
      const verdict = this.answerer({ terms, hits }, { mode: 'strict' })
      if (!verdict || typeof verdict.ok !== 'boolean') throw new Error('answerable 返回结构不对')
      this.clearEngineFallback('answer')
      return verdict
    } catch (error) {
      this.noteEngineFallback('answer', error)
      return this.answerer({ terms, hits }, { mode: 'legacy' })
    }
  }

  /**
   * 库不存在就先把骨架铺出来：目录、索引、SOUL、近况、家规。
   *
   * 只在 index.md 缺失时动手，已有的一个字都不覆盖。
   * 装好第一次跑、或者主人换了新的记忆根，都靠这一下自己站起来。
   * @returns 建了就返回 true。
   */
  ensureHome() { return ensureHome(this) }

  /**
   * 记住主人这轮说了什么，供自动提示检索用
   * @param text - 用户消息纯文本
   */
  rememberQuery(text) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
    if (clean !== '') this.lastQuery = clean.slice(0, 400)
  }

  /** P4：页面寻址委托给存储适配器，上层不再自己拼根目录。 */
  file(rel) {
    return this.storage.file(rel)
  }

  /** 读一页；读不到返回空串（旧行为）。缓存由适配器维护。 */
  read(rel) {
    return this.storage.read(rel)
  }

  /** 清掉一页的读缓存（rel 是记忆根内相对路径）。 */
  invalidate(rel) {
    return this.storage.invalidate(rel)
  }

  /** 记忆页（不含原话页）；原话页单独走 raw_*，不混进 BM25/整理。 */
  listPages() {
    return this.storage.listPages().filter((rel) => !rel.startsWith('journal/raw/'))
  }

  /** 原话页；只给 raw_rebuild/诊断用，不参与普通记忆检索。 */
  listRawPages() {
    return this.storage.listPages().filter((rel) => rel.startsWith('journal/raw/'))
  }

  /**
   * 扫所有记忆页，并报告这次扫得全不全。
   * 实现已搬进存储适配器；Store 只转交，调用方口径不变。
   * @returns {{pages: string[], complete: boolean}}
   */
  scanPages() {
    return this.storage.scanPages()
  }

  personaLine() {
    const soul = this.read('SOUL.md')
    // 名字和称呼随时会换，留给记忆库；人格正文由 personaText 从同一页另读。
    // 模板写的是「名字：」「称呼：」，老页可能带「我的名字**：」；两种都认
    const nameMatch = soul ? soul.match(/^(?:[-*]\s*)?(?:\*\*)?(?:我的)?名字(?:\*\*)?[：:]\s*(.+)$/m) : null
    const callMatch = soul ? soul.match(/^(?:[-*]\s*)?(?:\*\*)?(?:你的)?称呼(?:\*\*)?[：:]\s*(.+)$/m) : null
    const parts = []
    if (nameMatch) parts.push(`名字=${nameMatch[1].trim()}`)
    if (callMatch) parts.push(`称呼对方=${callMatch[1].trim()}`)
    return parts.join('；')
  }

  /**
   * 人设正文：从 SOUL.md（或 `personaPage`）读整页，去掉不影响人格的几类行。
   *
   * 2026-12-11（主人定）：人格交给页面，插件不再自带性格——别人改页就是改人设，
   * 不改页就按页里的写。去掉的是：frontmatter、`名字：`/`称呼：`（它们由 personaLine
   * 单独注入，留着会重复）、模板提示行。
   * @returns 注入用的人设正文；页不存在或只有模板时返回空串。
   */
  personaText() {
    const rel = String(this.config?.personaPage ?? 'SOUL.md').trim() || 'SOUL.md'
    let raw = ''
    try {
      raw = this.read(rel)
    } catch {
      return ''
    }
    if (typeof raw !== 'string' || raw === '') return ''
    let body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    // 有「## 人格」这一节就只注入这一节（到下一个同级或更高级标题为止）；
    // 没有这一节，就把整页当人格。这样页里可以写备注、来历，不会被念进上下文。
    const lines = body.split(/\r?\n/)
    const startAt = lines.findIndex((line) => /^#{1,6}\s*人格\s*$/.test(line.trim()))
    if (startAt >= 0) {
      const level = (lines[startAt].trim().match(/^#+/) ?? ['#'])[0].length
      let endAt = lines.length
      for (let i = startAt + 1; i < lines.length; i += 1) {
        const match = lines[i].trim().match(/^(#+)\s/)
        if (match !== null && match[1].length <= level) {
          endAt = i
          break
        }
      }
      body = lines.slice(startAt + 1, endAt).join('\n')
    }
    const drop = [
      /^(?:[-*]\s*)?(?:\*\*)?(?:我的)?名字(?:\*\*)?[：:]/,
      /^(?:[-*]\s*)?(?:\*\*)?(?:你的)?称呼(?:\*\*)?[：:]/,
      /^这里是给记忆库改的/,
    ]
    // 小标题只是页里的分节记号，不是人设内容；保留原行换行，不再压成一行。
    body = body.split(/\r?\n/)
      .map((line) => line.trim().replace(/\s+/g, ' '))
      .filter((text) => {
        if (text === '' || text.startsWith('#')) return false
        return !drop.some((pattern) => pattern.test(text))
      })
      .join('\n')
      .trim()
    if (body === '') return ''
    // 预算按 token 给（主人 2026-12-11：上限 2,000 token）。中文按 ~1.7 字符/token 折算，
    // 宁可少给一点，也不要把一行切成半句还占满预算。
    const maxTokens = Math.max(0, Number(this.config?.personaMaxTokens ?? 2000))
    if (maxTokens === 0) return ''
    const maxChars = Math.floor(maxTokens * 1.7)
    if (body.length <= maxChars) return body
    return `${body.slice(0, maxChars).trimEnd()}…`
  }

  // 2026-11-28 P3-S2：实现在 lib/rules.js，这里只留薄委托，调用点不用改。
  ruleItems() { return ruleItems(this) }

  rulesText() { return rulesText(this) }

  // 2026-12-05：铁律（写死在代码里、不受家规预算裁剪）。
  hardRulesText() { return hardRulesText(this) }

  wrapRules(text, perLine = 6) { return wrapRules(text, perLine) }

  fitRules(max) { return fitRules(this, max) }

  rulesStatus() { return rulesStatus(this) }

  addRule(input = {}) { return addRule(this, input) }

  pushRuleRow(text, short, raw) { return pushRuleRow(text, short, raw) }

  // 2026-11-28 P3-S3a：实现在 lib/boot-display.js。
  indexLines() { return indexLines(this) }

  logLines() { return logLines(this) }

  growthText() { return growthText(this) }

  // 2026-11-28 P3-S3b：实现在 lib/survival.js。
  lossPath() { return lossPath(this) }

  mustKeepLines() { return mustKeepLines(this) }

  termsOf(text) { return termsOf(text) }

  survivalCheck(summaryText, constraints, extraText = '') { return survivalCheck(this, summaryText, constraints, extraText) }

  liveText(session, shadowed) { return liveText(session, shadowed) }

  recordLoss(lost) { return recordLoss(this, lost) }

  clearLoss() { return clearLoss(this) }

  lossWarning() { return lossWarning(this) }

  lossPending() { return lossPending(this) }

  // 收到压缩事件时核对：被压掉的历史里那些「别这样」「以后都」还在不在
  // 只认主人亲手打的字：检查点、时间注入、运行时上下文也都是 user/message，
  // 但它们不是约束，混进来就会把记忆体自己的 boot 块也当成要求抓走。
  /**
   * 把这次压缩的检查点、约束与判定存成回放样本（本地，只在 .fish-memory/replay）。
   * 只留最近 10 份，避免把磁盘当日记本。
   */
  saveReplayFixture(summary, constraints, verdicts) {
    const text = String(summary ?? '')
    if (text === '' || constraints.length === 0) return
    const dir = path.join(this.root, '.fish-memory', 'replay')
    mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const file = path.join(dir, `compaction-${stamp}.json`)
    writeFileSync(file, JSON.stringify({
      created: new Date().toISOString(),
      source: '自动保存：压缩钩子',
      summary: text.slice(0, 400000),
      constraints,
      verdicts,
    }, null, 1), 'utf8')
    // 只留最近 10 份
    try {
      const files = readdirSync(dir).filter((name) => name.startsWith('compaction-') && name.endsWith('.json')).sort()
      for (const old of files.slice(0, Math.max(0, files.length - 10))) unlinkSync(path.join(dir, old))
    } catch {
      /* 清理失败不挡保存 */
    }
  }

  handleCompaction(session, event) {
    const data = event?.data ?? {}
    const summary = flattenText(data.summary)
    const seqs = Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs : []
    const seen = new Set()
    const constraints = []
    for (const seq of seqs) {
      const ev = typeof session?.eventAt === 'function' ? session.eventAt(seq) : undefined
      if (!ev || ev.type !== 'user/message') continue
      const kind = ev?.data?.source?.kind
      if (kind !== undefined && kind !== 'user') continue
      const body = flattenText(ev.data)
      for (const line of body.split(/\r?\n/)) {
        const text = line.trim()
        // 判定口径在 lib/survival.js：中文的「差别/别人/分别」不算约束
        if (!looksLikeConstraint(text)) continue
        if (seen.has(text)) continue
        seen.add(text)
        constraints.push({ text, seq })
      }
    }
    if (!constraints.length) {
      this.clearLoss()
      return { checked: 0, lost: 0 }
    }
    const verdicts = this.survivalCheck(summary, constraints, this.liveText(session, seqs))
    // 留一份可回放的样本：下次改切词/阈值时，拿它比对，不靠印象
    try {
      this.saveReplayFixture(summary, constraints, verdicts)
    } catch {
      /* 样本落盘失败不影响核对 */
    }
    const lost = verdicts.filter((v) => !v.kept)
    if (lost.length) {
      this.recordLoss(lost)
      // 2026-12-06（主人定）：标题带上原话前 12 字，别让 log 里堆一串同名条目，
      // 以后翻账时能直接看出"这条记的是哪句话"。
      const head = Array.from(String(lost[0]?.text ?? '')).slice(0, 12).join('')
      const more = lost.length > 1 ? `（+${lost.length - 1}）` : ''
      this.appendLogOnce(`压缩可能压丢约束：${head}${more}`, lost.map((v) => v.text).join('；').slice(0, 600))
    } else {
      this.clearLoss()
    }
    return { checked: verdicts.length, lost: lost.length, broken: lost.slice(0, 3).map((v) => v.text) }
  }

  /**
   * 整理工作单的摘要：到期时直接塞进 boot，材料就在眼前，不用先调工具再等一轮。
   * 只读，几毫秒；出错就当没有，不影响别的注入。
   * @returns 多行文本，或空串。
   */
  workBrief() { return workBrief(this) }


  // 2026-11-28 P3-S4：实现在 lib/boot.js。
  bootTextSync(options = {}) {
    return bootTextSync(this, { personaText: this.personaText(), wakeLine, moodLineWithin, tidyDue, oldPageLine, compactionLine, bumpMetric, clip, draftLine, personaMode: String(this.config?.personaMode ?? 'inline'), autoConsolidate: options.autoConsolidate !== false })
  }


  /**
   * 检索的原始结果：每页命中几个词、几行、分数多少。recall 和自动提示共用
   * @param query - 查询
   * @param scope - 作用域；不填用 config.scope，'all' 表示跨作用域
   * @returns `{ terms, hits }`
   */
  searchHits(query, scope, options = {}) {
    // 2026-11-28 P3：检索打分搬进 lib/engine/rank.js，这里只负责「把页读好递过去」。
    // legacy 模式与改造前逐字节等价（同一套分词、同一公式、log.md 同样排最后）。
    const activeScope = normalizeScope(scope, normalizeScope(this.config?.scope, DEFAULT_SCOPE))
    const wantedSession = typeof options?.session === 'string' ? options.session.replace(/[^A-Za-z0-9_-]/g, '').slice(-8) : ''
    const rels = this.listPages().filter((rel) => rel !== 'MEMORY.md' && rel !== 'index.md')
    // P3：排序前先按「失效 + 作用域」把节剔掉——命中行数、挑出的行、BM25 的长度
    // 都按可见内容算。页里没有记录的节视为 user:default；记录缺 scope 也一样。
    let byPage = new Map()
    try {
      byPage = recordsByPage(this.root)
    } catch {
      byPage = new Map()
    }
    // 页级会话归属：一个页里的节可能来自不同会话；只把「有记录且全部属于别的会话」的页排除。
    // 没有记录的老页仍按共享页处理，避免把整理过的知识页误伤。
    const pageSessions = new Map()
    for (const [rel, map] of byPage) {
      const sessions = new Set()
      for (const record of map.values()) {
        const session = String(record?.session ?? '').trim()
        if (session !== '') sessions.add(session)
      }
      if (sessions.size > 0) pageSessions.set(rel, sessions)
    }
    const pages = []
    for (const rel of rels) {
      try {
        const text = this.read(rel)
        const hidden = hiddenSectionsForPage(text, byPage.get(rel), activeScope)
        const visible = hidden.size > 0 ? hideSections(text, hidden) : text
        const dated = (value) => (String(value).match(/^##\s+\[/gm) ?? []).length
        const totalSections = dated(text)
        // 非默认作用域下，没有记录归属的整页（纯正文页/结构页）视为 user:default，直接跳过。
        if (totalSections === 0 && activeScope !== 'all' && activeScope !== DEFAULT_SCOPE) continue
        // 整页的日期节都被藏掉时，标题/frontmatter 不该单独把页留在候选里。
        if (totalSections > 0 && dated(visible) === 0) continue
        // 非默认作用域下，页首的标题/旧摘要没有 scope 归属，一并排除，避免跨作用域串词。
        const scoped = activeScope !== 'all' && activeScope !== DEFAULT_SCOPE && totalSections > 0
          ? visible.slice(visible.search(/^##\s+\[/m))
          : visible
        if (scoped.split(/\r?\n/).some((line) => line.trim() !== '' && !/^(title|tags|type|date|salience|last_access|summary|sources):|^---$/.test(line.trim()))) {
          pages.push({ rel, text: scoped })
        }
      } catch {
        /* 读不到的页跳过，和以前一样不影响其它页 */
      }
    }
    const finish = (result) => {
      const hits = (Array.isArray(result.hits) ? result.hits : [])
        .filter((hit) => {
          if (wantedSession === '') return true
          const known = pageSessions.get(String(hit?.rel ?? ''))
          if (known === undefined) return true
          return [...known].some((session) => session.slice(-8) === wantedSession)
        })
        .map((hit) => {
          const known = pageSessions.get(String(hit?.rel ?? ''))
          return known === undefined ? hit : { ...hit, sessions: [...known] }
        })
      return { terms: result.terms, hits }
    }
    const mode = this.config?.searchMode === 'legacy' ? 'legacy' : 'bm25'
    const run = (m) => this.ranker(query, pages, { mode: m })
    if (mode === 'legacy') {
      const result = run('legacy')
      return finish(result)
    }
    try {
      const result = run('bm25')
      if (!result || !Array.isArray(result.terms) || !Array.isArray(result.hits)) throw new Error('rank 返回结构不对')
      this.clearEngineFallback('rank')
      return finish(result)
    } catch (error) {
      this.noteEngineFallback('rank', error)
      const result = run('legacy')
      return finish(result)
    }
  }

  // 2026-11-28 P3-S5：实现在 lib/recall-view.js。
  headLines(rel, max = 6) { return headLines(this, rel, max) }

  seqNear(rel, terms, text = undefined) { return seqNear(this, rel, terms, text) }

  hitLines(rel, terms, max = 3) { return hitLines(this, rel, terms, max) }


  recall(query, scope) { return recall(this, query, scope) }

  sourceTag(source) { return sourceTag(this, source) }

  // 2026-11-28 P3-S6：实现在 lib/writeback.js。
  appendLog(title, body, source) { return appendLog(this, title, body, source) }

  appendLogOnce(title, body) { return appendLogOnce(this, title, body) }

  originLine(origin) { return originLine(origin) }

  appendPage(page, body, source, origin, quote = '', scope = undefined) { return appendPage(this, page, body, source, origin, 'agent', quote, scope) }

  // 2026-11-29：系统/插件写页走这条，不要求人给 seq，来源自动补。
  writeSystemPage(page, body, source, scope = undefined) { return writeSystemPage(this, page, body, source, scope) }

  // 2026-11-29：记录层只读/生命周期，不改页正文。
  // 返回前在内存里补默认 scope（旧记录缺字段也照样显示 user:default），不写回文件。
  records() { return readRecords(this.root).map((record) => ({ ...record, scope: recordScope(record) })) }

  checkRecords() { return auditRecords(this) }

  findConflicts(options) { return findConflicts(this, options) }

  migrateRecords(options) { return migrateRecords(this, options) }

  supersede(oldId, newId) { return supersedeRecord(this.root, oldId, newId) }

  archive(id) { return archiveRecord(this.root, id) }

  expire(id, date) { return expireRecord(this.root, id, date) }

  // 2026-11-28 A2：实现在 lib/index-edit.js，这里只留薄委托。
  checkIndex() { return checkIndex(this) }

  rebuildIndex() { return rebuildIndex(this) }

  indexEntryFor(rel) { return indexEntryFor(this, rel) }

  status() {
    // 诊断只看不动：不因为一次 mem_status 就把整理打点掉
    const boot = this.bootTextSync({ autoConsolidate: false })
    const pages = this.listPages()
    const index = this.indexLines()
    const log = this.logLines()
    return {
      status: 'ok',
      root: this.root,
      bootChars: boot.length,
      bootMaxChars: this.config.bootMaxChars,
      rulesChars: this.rulesText().length,
      rulesMaxChars: this.config.maxRulesChars,
      growthChars: this.growthText().length,
      growthMaxChars: this.config.maxGrowthChars,
      pages: pages.length,
      records: this.records().length,
      indexEntries: indexPaths(this.read('index.md')).length,
      // 2026-11-22 为什么改：logLines() 是按文件顺序返回的（新的在后），取 [0] 拿到的是
      // 倒数第二条。写一条 log 再 mem_status 核对，会以为没写进去、于是重复写。
      recentLog: log[log.length - 1] ?? '',
      // —— 引擎兜底状态：正常时两条都是 null，兜底过才带错误摘要
      engineFallback: this.engineFallback,
      // 自动区间记忆：打开后，压缩事件会主动写 journal/intervals/。
      autoInterval: this.config?.autoInterval === true,
      autoIntervalPage: String(this.config?.autoIntervalPage ?? 'journal/intervals'),
      autoMigrate: readAutoMigrate(this.root),
      // —— 度量模块（可删）：一次都没调过召回就是空串，不占地方
      metrics: metricsLine(this.root),
      bootPreview: boot,
    }
  }
}

export const inject = ['tools', 'systemPrompt']

export { Store }

/**
 * 别名提示的去重状态：`别名(小写) → 上次提示的日期`。
 * 存成一个小 JSON；坏了就当没有，重提一次也无害。
 * @param root - 记忆根。
 * @returns 映射；读不到返回 `{}`。
 */
function readHintState(root) {
  try {
    const raw = readFileSync(path.join(root, '.memory', 'alias-hints.json'), 'utf8')
    const data = JSON.parse(raw)
    return data !== null && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

/**
 * 记下「今天已经提过这个别名」。
 * @param root - 记忆根。
 * @param state - 新的映射。
 */
function writeHintState(root, state) {
  try {
    const dir = path.join(root, '.memory')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'alias-hints.json'), `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  } catch {
    /* 写不了就下次再提，不影响这一轮 */
  }
}

export function apply(ctx, config = {}) {
  const settings = { ...DEFAULTS, ...config }
  const store = new Store(resolveRoot(config), settings)
  // 插件卸载时打断还在跑的模型调用；不打断也不会写坏页，只是白花一次。
  const autoIntervalAbort = new AbortController()
  // 旧 stub 只修一次：第一次压缩事件时先扫已落 stub 的区间，再处理当前区间。
  let stubRepairStarted = false
  ctx.effect(() => () => autoIntervalAbort.abort())
  // 旧库/搬来的库可能只有页、没有记录：加载时补一次 legacy 记录，
  // 不然 mem_audit 会一直报 missing，而模型只能看不能修。
  try {
    store.ensureHome()
    autoMigrate(store)
  } catch (error) {
    console.warn(`[dsh-jiyiti-memory] auto migrate failed: ${String(error?.message ?? error)}`)
  }
  // 2026-11-27 M0-1：装完/加载后留一行「时间 + 版本」，装没装、什么时候加载的一眼可见。
  // 和鲫鱼那边同一个思路：文件在，就说明这次真加载了；诊断失败不许影响加载。
  try {
    const meta = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    const home = String(process.env.DSH_HOME ?? '').trim() || path.join(homedir(), '.dsh')
    const dir = path.join(home, 'fish-memory')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'loaded.txt'), `${new Date().toISOString()} ${String(meta.version ?? '?')}\n`, 'utf8')
  } catch {
    /* 诊断文件写不出来不影响插件 */
  }
  // 共享流水的话题：这一轮主人最后说的话。写在 turn/end，不进 boot。
  let lastUserText = ''
  // 叫醒/整理轮的总开关：关掉就既不挂任务、也不轮询，其余功能不受影响
  const alarmOn = settings.alarm !== false

  ctx.effect(() =>
    ctx.systemPrompt.context({
      name: 'fish-memory',
      order: 850,
      text: () => store.bootTextSync(),
    }),
  )

  // —— 自动提示的输入（可删）：记下主人这轮说了什么，boot 里那段才有东西可检索
  ctx.effect(() => {
    const remember = (payload) => {
      try {
        const content = payload?.message?.content
        const text = Array.isArray(content)
          ? content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join(' ')
          : typeof content === 'string'
            ? content
            : ''
        store.rememberQuery(text)
        // 共享流水用：这一轮在讨论什么，写的是主人的问题（比自己复述准）。
        // 系统注入（定时提醒、runtime context 之类）不能覆盖——12:17 那次
        // 「现在重启了」就是被随后的 [SCHEDULE CHANGE] 顶掉的。
        if (text.trim() !== '' && !isNoiseTopic(text)) lastUserText = text
        // 记下这一刻：叫醒器靠它判断对话是不是还在进行
        if (text !== '') markMessage(store.root)
      } catch {
        /* 记不下就不提示，不影响别的 */
      }
    }
    return ctx.on('agent/inbox/inserted', remember)
  })

  // —— 别名命中提示（2026-12-11 主人定）：主人说「BC」我就该知道是 billion-context，
  //     但记忆里写过的东西靠自觉想起来不可靠，所以在这一轮真的出现代号时塞一行提示。
  //     走 agent/pre-step 追加一条消息（跟每日快照同一条路），不改 system prompt，前缀不动。
  //     source.kind 复用 'daily-snapshot'：鲫鱼压缩时按 kind 把这类注入整条剔掉，
  //     不必为此新开一个类型（主人 2026-12-11 定）。
  ctx.effect(() =>
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision === undefined || decision?.kind === 'reject') return decision
      try {
        const said = String(store.lastQuery ?? '')
        if (said === '') return decision
        const aliases = parseAliases(store.read('identity/aliases.md'))
        if (aliases.length === 0) return decision
        const today = new Date().toISOString().slice(0, 10)
        const seen = readHintState(store.root)
        // 先看代号（最准、最便宜），没有再按你这句话里的词去原话页找一次。
        let hint = aliasHint(said, aliases, { today, seen })
        if (hint.text === '' && said.length >= 8 && !isNoiseTopic(said)) {
          try {
            const { hybridSearch } = await import('./lib/hybrid-search.js')
            const search = await hybridSearch(store, said, { limit: 4, session: undefined })
            const active = String(store.activeSession ?? '').replace(/^session-/, '').slice(-8)
            hint = keywordHint(search.items, { today, seen, activeSession: active, terms: search.terms })
          } catch {
            /* 检索坏了就当没命中 */
          }
        }
        if (hint.text === '') return decision
        // 宿主模块按需取：这一层不该让整个包在「没有宿主依赖」的环境里加载失败
        // （load-entry 测试就是那样跑的）。
        const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
        writeHintState(store.root, { ...seen, [hint.key]: today })
        return {
          ...decision,
          messages: [...(decision.messages ?? []), createUserMessage({ content: [{ type: 'text', text: hint.text }], source: { kind: 'daily-snapshot' } })],
        }
      } catch {
        /* 提示坏了不能影响这一轮 */
        return decision
      }
    }),
  )

  // —— 共享流水（可删）：每轮结束写一行「这个会话刚才在干什么」。
  //     2026-11-25 为什么：主人同时开两个窗口交替说话，各自看不到对方。
  //     不进 boot（会按对方节奏打断前缀缓存），要读用 mem_live 主动读。
  ctx.effect(() =>
    ctx.on('session/event', (session, event) => {
      try {
        const sid = String(session?.id ?? session?.sessionId ?? '')
        if (sid !== '') store.activeSession = sid
        if (event?.type !== 'turn/end') return
        appendLive(store.root, { session: sid, seq: Number(event?.seq ?? 0), topic: lastUserText })
        // 心情自动推断（2026-12-12 主人定，规则版；默认关，配置里写 moodAuto: true 才跑）：
        // 只用主人这一轮的原话，命中留原句，没命中就衰减一分。
        try {
          if (lastUserText !== '') inferMood(store.root, lastUserText, settings)
        } catch (error) {
          console.warn(`[dsh-jiyiti-memory] mood infer failed: ${String(error?.message ?? error)}`)
        }
        lastUserText = ''
      } catch {
        /* 写不进流水不影响这一轮 */
      }
    }),
  )

  // —— 主动唤醒（可删）：数这一轮调了几次工具，这一轮回答完（turn/end）再按量扣分
  if (alarmOn && typeof ctx.on === 'function') {
    let turnTools = 0
    // 已经挂过叫醒任务的会话，避免每轮都去查一遍
    const alarmed = new Set()
    ctx.effect(() =>
      ctx.on('session/event', (session, event) => {
        try {
          // 唤醒分数按会话分开存：别的窗口在动，不该算到这个窗口头上
          store.activeSession = String(session?.id ?? session?.sessionId ?? store.activeSession ?? '')
          // —— 定时叫醒（可删）：这个会话第一次有事件时，给它挂一个每小时的任务
          try {
            const sid = String(session?.id ?? session?.sessionId ?? '')
            // 这个会话是现在醒着的那个；其余窗口从此静音
            if (sid !== '') markActive(store.root, sid)
            if (sid !== '' && !alarmed.has(sid)) {
              alarmed.add(sid)
              const scheduleService = typeof ctx.get === 'function' ? ctx.get('schedule') : undefined
              ensureAlarm(scheduleService, sid, store.root).catch(() => {})
            }
          } catch {
            /* 建不出任务不影响这一轮 */
          }
          if (event?.type === 'tool/call') {
            turnTools += 1
            return
          }
          if (event?.type !== 'turn/end') return
          // 被叫醒的那一轮先记账：做不做都要付代价，混过去下次要等更久
          if (readPendingWake(store.root) > 0) {
            dropWake(store.root, turnTools >= 3 ? 'long' : 'wake', store.activeSession)
            clearPendingWake(store.root)
            turnTools = 0
            return
          }
          // 按这一轮的长短扣分；主人叫的不扣，否则他一直在我就永远到不了线
          if (turnTools >= 3) dropWake(store.root, 'long', store.activeSession)
          else if (turnTools >= 1) dropWake(store.root, 'short', store.activeSession)
          else dropWake(store.root, 'chat', store.activeSession)
          turnTools = 0
        } catch {
          /* 数不清就不扣 */
        }
      }),
    )
  }

  // —— 夜间整理+日记（可删）：只在回合自然收尾时追加一步。
  // 用 agent/turn-stopping 的 agent.steer：回答已经给出，不会插进用户正在等的那段回复。
  if (alarmOn && typeof ctx.on === 'function') {
    ctx.effect(() =>
      ctx.on('agent/turn-stopping', async (payload) => {
        try {
          const agent = payload?.agent
          if (!agent || typeof agent.steer !== 'function') return
          if (payload?.signal?.aborted) return
          // 子代理的回合不追加夜间步骤；它们没有主会话的记忆工作，不能消耗当天这一次。
          if (Number(agent.session?.header?.delegationDepth ?? 0) > 0) return
          // 用户已经有下一句话在排队时让路：追加步骤不抢用户的下一轮。
          const pendingTurns = agent.inbox?.nextTurn
          if (Array.isArray(pendingTurns) && pendingTurns.length > 0) return
          const plan = planNightly(store.root, {
            now: Date.now(),
            session: String(agent.id ?? agent.session?.id ?? store.activeSession ?? ''),
            turn: payload?.turn ?? 0,
            config: store.config,
            readPage: (rel) => store.read(rel),
          })
          if (!plan) return
          // 只认普通用户回合和定时任务回合；其它注入不触发夜间追加。
          let events = []
          try {
            events = Array.isArray(agent.session?.events) ? agent.session.events : []
            if (events.length === 0 && typeof agent.session?.snapshotEvents === 'function') {
              const snapshot = agent.session.snapshotEvents()
              if (Array.isArray(snapshot)) events = snapshot
            }
          } catch {
            events = []
          }
          if (!isNightlyTriggerKind(turnTriggerKind(events, payload?.turn))) return
          // 宿主模块按需取：没有宿主依赖的测试环境仍能加载这个包。
          const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
          const message = createUserMessage({
            content: [{ type: 'text', text: nightlyPrompt(plan) }],
            source: { kind: 'dsh-jiyiti-memory', form: 'notice', summary: '夜间整理与日记' },
          })
          agent.steer(message)
          markNightly(store.root, plan)
        } catch (error) {
          console.warn(`[dsh-jiyiti-memory] nightly step failed: ${String(error?.message ?? error)}`)
        }
      }),
    )
  }

  // —— 回到前台补叫（可删）：Android 会在 App 退到后台后回收进程，定时器随之消失。
  // 进程一回来（插件重新加载）先看一眼分数，过线且够久没叫就补一次。
  // 等 90 秒再判：刚打开 App 往往是要说话，安静期会挡住；只有开了又没说话才补叫——
  // 不然整个后台时段都是哑的，早上打开 App 也不会自己醒。
  if (alarmOn && typeof ctx.get === 'function') {
    ctx.effect(() => {
      const catchUp = setTimeout(() => {
        try {
          tickAlarms(ctx.get('schedule'), store.root).catch(() => {})
        } catch {
          /* 补叫失败不影响加载 */
        }
      }, 90000)
      // 不让一个待触发的补叫把进程吊住（测试、CLI 场景会因此退不出去）。
      if (typeof catchUp === 'object' && typeof catchUp.unref === 'function') catchUp.unref()
      return () => clearTimeout(catchUp)
    })
  }

  // —— 分数够了才叫醒（可删）：代码每 3 分钟看一眼分数，到线才让宿主起一轮
  if (alarmOn && typeof ctx.get === 'function') {
    ctx.effect(() => {
      const timer = setInterval(() => {
        try {
          const service = ctx.get('schedule')
          tickAlarms(service, store.root).catch(() => {})
        } catch {
          /* 看不成就算了，下一轮再看 */
        }
      }, 3 * 60 * 1000)
      if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
      return () => clearInterval(timer)
    })
  }

  // 只挂宿主的压缩事件，不认具体引擎：换压缩插件照样能核
  if (typeof ctx.on === 'function') {
    ctx.effect(() =>
      ctx.on('session/event', (session, event) => {
        try {
          if (event?.type !== 'compaction/summary') return
          store.handleCompaction(session, event)
          if (settings.autoInterval === true) {
            let llm
            try {
              llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
            } catch {
              llm = undefined
            }
            const runCurrent = () => runAutoInterval({
              store,
              llm,
              session,
              event,
              config: settings,
              signal: autoIntervalAbort.signal,
            }).catch((error) => {
              console.warn(`[dsh-jiyiti-memory] auto interval failed: ${String(error?.message ?? error)}`)
            })
            if (stubRepairStarted) {
              runCurrent()
            } else {
              stubRepairStarted = true
              // 当前区间先写，历史 stub 在后台补；不拿旧账拖住这次压缩。
              runCurrent().then(() => repairIntervalStubs({
                store,
                llm,
                session,
                config: settings,
                signal: autoIntervalAbort.signal,
              })).catch((error) => {
                console.warn(`[dsh-jiyiti-memory] interval stub repair failed: ${String(error?.message ?? error)}`)
              })
            }
          }
        } catch (error) {
          console.warn(`[dsh-jiyiti-memory] survival check failed: ${String(error?.message ?? error)}`)
        }
      }),
    )
  }

  // —— 原话页写入（可删）：turn/end 后按完成轮次装箱；默认 off，shadow 只算不写。
  if (typeof ctx.on === 'function') {
    ctx.effect(() => ctx.on('session/event', (session, event) => {
      try {
        if (event?.type !== 'turn/end') return
        const mode = String(settings.rawPageMode ?? 'on')
        if (mode !== 'shadow' && mode !== 'on') return
        void runRawPages({ store, session, event, config: settings, mode }).catch((error) => {
          console.warn(`[dsh-jiyiti-memory] raw pages failed: ${String(error?.message ?? error)}`)
        })
      } catch (error) {
        console.warn(`[dsh-jiyiti-memory] raw pages hook failed: ${String(error?.message ?? error)}`)
      }
    }))
  }

  // 2026-11-28 P3-S1：工具定义搬进 lib/tools/register.js，这里只负责注册。
  const tools = buildTools({
    store, settings, harvest, shortSession, readSeqRange, readLive,
    parsePointer, checkPointer, moodLine, markTidy, markDiary,
    buildWorklist, diaryPageOf, writeMood, writeMoodScores,
  })
  for (const definition of tools) {
    ctx.effect(() => ctx.tools.register(definition))
  }
}
