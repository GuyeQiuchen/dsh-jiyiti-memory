/**
 * 工具注册（2026-11-28 P3-S1 从 index.js 搬出）。
 *
 * 只建工具定义，不注册；注册仍由插件的 apply 做。
 * 依赖全部由调用方传入，模块本身不读配置、不碰 ctx。
 */
import { homedir } from 'node:os'
import path from 'node:path'
import { createMemoryTool } from './dispatch.js'
import { draftLine, pendingDrafts, readDraft, markDraft } from '../drafts.js'
import { recordScope } from '../records.js'
import { openRawIndex, parseRawPage } from '../raw-index.js'
import { hybridRecall } from '../recall-hybrid.js'

/** 一个只返回一段文本的工具：参数校验交给宿主，异常统一转成 error 文本。 */
function createTextTool(name, description, parameters, execute) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      render: (_args, result) => [{ type: 'text', text: result.text }],
    },
    async execute(args) {
      try {
        return { text: JSON.stringify(await execute(args ?? {})) }
      } catch (error) {
        return { text: JSON.stringify({ status: 'error', reason: String(error?.message ?? error) }) }
      }
    },
  }
}



/**
 * 建这一轮要注册的工具。
 * @param deps - store/settings/若干小工具；缺哪个会在调用时报错，不静默吞。
 * @returns 工具定义数组。
 */
export function buildTools(deps) {
  const {
    store, settings, harvest, shortSession, readSeqRange, readLive,
    parsePointer, checkPointer, moodLine, markTidy, markDiary,
    buildWorklist, diaryPageOf,
  } = deps
  const textTool = createTextTool
  const join = path.join
  const tools = [
    textTool(
      'mem_recall',
      '找旧事用这个：知识页和原话页一起搜，返回命中的那一节和 page/turn/seq。默认先查当前会话，不够时从其他会话补位；要读原文拿 seq 用 mem_seq。查询词用空格分开更准。scope 只影响知识页。',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 400 },
          scope: { type: 'string', minLength: 3, maxLength: 60, pattern: '^(all|[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*)$' },
          sessions: { type: 'string', minLength: 1, maxLength: 80, description: '原话检索范围：auto（默认，当前会话优先，不够时补其他会话）/ current（只当前会话）/ all（跨会话）/ 具体会话 id 或短 id' },
        },
        required: ['query'],
      },
      async (args) => hybridRecall(store, args.query, args.scope, { sessions: args.sessions }),
    ),
    textTool(
      'mem_live',
      '看别的窗口刚才在做什么（共享流水）。只返回其他会话最近几轮的话题，自己刚写的会被过滤掉；想了解并行会话的进度时用它，不必进 boot',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
      },
      (args) => {
        const rows = readLive(store.root, { exclude: store.activeSession, limit: Number(args.limit ?? 8) })
        if (rows.length === 0) return { status: 'ok', text: '没有其他窗口的记录（要么只有这一个会话在跑，要么流水还没写进来）' }
        const lines = rows.map((row) => {
          const time = new Date(Number(row.at ?? 0)).toTimeString().slice(0, 5)
          return `· ${time} 会话 ${shortSession(row.session)}（seq ${row.seq}）：${row.topic}`
        })
        return { status: 'ok', text: lines.join('\n') }
      },
    ),
    textTool(
      'mem_seq',
      '按 seq 区间把会话原文读回来（自带，不依赖压缩插件）。记忆页里写着 seq 时用它取原文；seq 是会话内的编号，跨会话要带 session。返回 nextOffset 时用同一个区间加 offset 继续',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          from: { type: 'integer', minimum: 0 },
          to: { type: 'integer', minimum: 0 },
          session: { type: 'string', maxLength: 80 },
          pointer: { type: 'string', maxLength: 120 },
        },
        required: [],
      },
      (args) => {
        // 指针优先：S:<会话>#from-to 自带会话，不会再指空。
        const parsed = args.pointer === undefined ? null : parsePointer(args.pointer)
        if (args.pointer !== undefined && parsed === null) {
          return { status: 'rejected', reason: '指针格式应是 S:<会话id>#from-to，例：S:afac32c7#19559-22545' }
        }
        const from = parsed === null ? args.from : parsed.from
        const to = parsed === null ? args.to : parsed.to
        if (from === undefined || to === undefined) {
          return { status: 'rejected', reason: '要么给 from/to，要么给 pointer' }
        }
        const session = parsed === null
          ? (String(args.session ?? '').trim() || String(store.activeSession ?? ''))
          : parsed.session
        const check = checkPointer(parsed ?? { session, from, to })
        if (check.ok === false) return { status: 'stale', reason: check.reason }
        const result = readSeqRange({ from, to, session })
        if (result.status !== 'ok') return result
        return {
          status: 'ok',
          session: result.session,
          events: result.events,
          chars: result.chars,
          text: result.text,
        }
      },
    ),
    textTool(
      'mem_log',
      '向记忆库的 log.md 追加一条带日期的经历或决定记录。只写真实发生且值得跨会话保留的事，标题一句话。知道这事出自哪段对话时，把 source 填上（例如 seq 13946-13981），以后能按编号翻回原话',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 120 },
          text: { type: 'string', minLength: 1, maxLength: 4000 },
          source: { type: 'string', maxLength: 60 },
        },
        required: ['title', 'text'],
      },
      (args) => store.appendLog(args.title, args.text, args.source),
    ),
    textTool(
      'mem_page',
      '往某个页面末尾追加一段（页面是记忆根内的 .md 路径，如 projects/x.md）。source 必填、要写坐标：seq 123-456 / 文件:行 / 工具名 @ 时间 / journal 日期。新建页时 origin 标来源：stated 主人说的、observed 自己查的、inferred 推断（推断只能写 projects 判断节或日记）。旧页不用标 origin。',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          page: { type: 'string', minLength: 3, maxLength: 200 },
          text: { type: 'string', minLength: 1, maxLength: 6000 },
          source: { type: 'string', minLength: 1, maxLength: 160 },
          origin: { type: 'string', enum: ['stated', 'observed', 'inferred'] },
          quote: { type: 'string', maxLength: 300, description: '可选：原文摘句，给了就核对是否真在 seq 原文里' },
          scope: { type: 'string', minLength: 3, maxLength: 60, pattern: '^[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*$', description: '可选：记录作用域，如 user:default、project:jiyiti；不填用 config.scope' },
        },
        required: ['page', 'text', 'source'],
      },
      // 旧调用只传 5 个参数；没给 scope 时保持原样，别让 deepEqual 类调用方看见多余 undefined。
      (args) => args.scope === undefined
        ? store.appendPage(args.page, args.text, args.source, args.origin, args.quote)
        : store.appendPage(args.page, args.text, args.source, args.origin, args.quote, args.scope),
    ),
    textTool(
      'mem_status',
      '查看记忆库状态：boot 块字符数、页面数、记录数、索引条数、最近一条记录，以及 boot 预览',
      { type: 'object', additionalProperties: false, properties: {} },
      () => store.status(),
    ),
    textTool(
      'mem_records',
      '只读：查看结构化记录（页/标题/来源/状态/有效期/作用域）。可按 page、status 或 scope 过滤；scope 不填返回所有作用域，填 all 等同不过滤；默认返回最近 20 条。记录只描述页里的节，不改正文',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          page: { type: 'string', maxLength: 200 },
          status: { type: 'string', enum: ['active', 'superseded', 'archived', 'expired', 'legacy'] },
          scope: { type: 'string', minLength: 3, maxLength: 60, pattern: '^(all|[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*)$' },
          limit: { type: 'integer', minimum: 1, maximum: 100 },
        },
      },
      (args) => {
        const limit = Number(args.limit ?? 20)
        const scope = typeof args.scope === 'string' ? args.scope.trim() : ''
        const records = store.records().filter((record) => {
          if (scope !== '' && scope !== 'all' && recordScope(record) !== scope) return false
          if (typeof args.page === 'string' && args.page !== '' && record.page !== args.page) return false
          if (typeof args.status === 'string' && args.status !== '' && record.status !== args.status) return false
          return true
        }).map((record) => ({ ...record, scope: recordScope(record) }))
        return { status: 'ok', total: records.length, records: records.slice(-limit) }
      },
    ),
    textTool(
      'mem_lifecycle',
      '改一条记录的生命周期：supersede（旧记录被新记录替换）、archive（归档）、expire（按日期过期）。只改 sidecar 记录，不改页正文；id 可从 mem_records 拿',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['supersede', 'archive', 'expire'] },
          id: { type: 'string', minLength: 1, maxLength: 80 },
          newId: { type: 'string', maxLength: 80 },
          date: { type: 'string', maxLength: 20 },
        },
        required: ['action', 'id'],
      },
      (args) => {
        if (args.action === 'supersede') {
          if (typeof args.newId !== 'string' || args.newId === '') return { status: 'rejected', reason: 'supersede 需要 newId' }
          return store.supersede(args.id, args.newId)
        }
        if (args.action === 'archive') return store.archive(args.id)
        if (typeof args.date !== 'string' || args.date === '') return { status: 'rejected', reason: 'expire 需要 date' }
        return store.expire(args.id, args.date)
      },
    ),
    textTool(
      'mem_audit',
      '只读：检查记录层和页面的对应关系，返回 missing（页里有节但没记录）、orphan（记录找不到节）、duplicate、invalid，以及生命周期对不上的 expiredActive/dangling 的计数和样例',
      { type: 'object', additionalProperties: false, properties: {} },
      () => {
        const audit = store.checkRecords()
        return {
          status: 'ok',
          complete: audit.complete,
          total: audit.total,
          pages: audit.pages,
          sections: audit.sections,
          missing: audit.missing.length,
          orphan: audit.orphan.length,
          duplicate: audit.duplicate.length,
          invalid: audit.invalid.length,
          expiredActive: audit.expiredActive.length,
          dangling: audit.dangling.length,
          badLines: audit.badLines.length,
          scopes: audit.scopes,
          samples: {
            missing: audit.missing.slice(0, 5),
            orphan: audit.orphan.slice(0, 5),
            duplicate: audit.duplicate.slice(0, 5),
            invalid: audit.invalid.slice(0, 5),
            expiredActive: audit.expiredActive.slice(0, 5),
            dangling: audit.dangling.slice(0, 5),
          },
        }
      },
    ),
    textTool(
      'mem_migrate',
      '修记录层：给有节没记录的补一条 legacy 记录，清掉指向非内容页的旧记录。默认 dryRun 只看不改，传 dryRun:false 才落盘；不动页正文。',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          dryRun: { type: 'boolean', description: '默认 true；只有 false 才真正写 sidecar' },
        },
      },
      (args) => {
        const result = store.migrateRecords({ dryRun: args.dryRun !== false })
        return result.skipped === true
          ? { status: 'skipped', ...result }
          : { status: 'ok', ...result }
      },
    ),
    textTool(
      'mem_conflicts',
      '只读：找内容高度重叠的节（重复/冲突候选）。只看规范化行是否完全相同，不判语义矛盾、不改状态。scope 不填只比当前作用域，填 all 比全部。',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 50 },
          minShared: { type: 'integer', minimum: 1, maximum: 10 },
          scope: { type: 'string', minLength: 3, maxLength: 60, pattern: '^(all|[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*)$' },
        },
      },
      (args) => {
        const result = store.findConflicts({ limit: args.limit, minShared: args.minShared, scope: args.scope })
        return { status: 'ok', total: result.total, pairs: result.pairs }
      },
    ),
    textTool(
      'rule_add',
      '把一条说话规矩写进家规（自动改 identity/house-rules.md）。short 是二十字以内的短语，每轮注入；raw 放原话，只进修正记录。超预算返回 over_budget，先合并旧条目。',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          short: { type: 'string', minLength: 1, maxLength: 40 },
          raw: { type: 'string', maxLength: 300 },
          force: { type: 'boolean' },
        },
        required: ['short'],
      },
      (args) => store.addRule(args),
    ),
    textTool(
      'rule_status',
      '查看家规注入区占用多少字符、剩多少预算、有没有被截断',
      { type: 'object', additionalProperties: false, properties: {} },
      () => store.rulesStatus(),
    ),
  ]

  // 心情模块（2026-12-12）：mood_set 工具已删除。
  // 情绪改成回合末的规则自动推断（lib/mood.js 的 inferMood，app.js 里接线），
  // 不再让我手填分数——自评的数值只是表演，还占着每轮 450 token 的 schema。
  // 要清零：删 <记忆根>/.fish-memory/mood.json；要关：配置 moodAuto: false。

  // —— 取原料模块（可删）：只读，不回写记忆；整理仍由 mem_log / mem_page 决定
  if (settings.harvest !== false) {
    tools.push(
      textTool(
        'mem_harvest',
        '从最近的会话日志里抽主人亲手打的字（原话，不是事后转述）。写日记、整理记忆之前先用它取原料，再动笔；只读，不写任何记忆文件',
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            hours: { type: 'number', minimum: 1, maximum: 720 },
            limit: { type: 'integer', minimum: 1, maximum: 300 },
          },
        },
        async (args) => {
          const home = String(process.env.DSH_HOME ?? '').trim() || path.join(homedir(), '.dsh')
          const result = harvest({ home, hours: args.hours, limit: args.limit })
          return {
            count: result.count,
            total: result.total,
            files: result.files.length,
            scanned: result.scanned,
            items: result.items.map((item) => ({
              at: new Date(item.t).toLocaleString('zh-CN', { hour12: false }),
              text: item.text.slice(0, 300),
            })),
          }
        },
      ),
    )
  }

  // —— 整理模块（可删）：只读，只摆材料不下判断；合并与写回仍由模型自己做
  if (settings.consolidate !== false) {
    tools.push(
      textTool(
        'mem_consolidate',
        '生成整理工作单（只读）：最近 N 天的 log、现有页、没进索引的页、久没改的页、当前会话原话页，外加几句提示。整理前先调它把材料摆齐。工作单跨所有 scope，不受当前作用域过滤。',
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            days: { type: 'integer', minimum: 1, maximum: 365 },
          },
        },
        async (args) => {
          const work = buildWorklist(store.root, { days: args.days })
          const issues = store.checkIndex()
          // 调它就算开始整理：打点，把「该整理了」那行清掉
          try {
            markTidy(store.root)
          } catch {
            /* 打点失败不影响工作单 */
          }
          // 2026-11-28 P4：顺手生成一份 A/B/C 草案（已有 pending 就不重复生成）。
          // 2026-11-28 起这件事到期会自动做；这里保留手动入口，方便随时重算。
          let created = null
          try {
            created = store.generateConsolidationDraft()
          } catch {
            /* 草案生成失败不影响工作单 */
          }
          return {
            ...work,
            indexIssues: issues,
            draftCreated: created,
            pendingChecks: work.pendingChecks,
            drafts: pendingDrafts(store.root).map((item) => ({ file: item.file, created: item.created, line: draftLine(store.root) })),
            hints: [...work.hints, ...(issues.length > 0 ? [`索引有 ${issues.length} 处对不上，先修索引`] : [])],
          }
        },
      ),
    )
  }

  // —— 整理草案（P4）：把引擎算好的 A/B/C 拿出来，处理完显式打点
  tools.push(
    textTool(
      'mem_drafts',
      '整理草案：list 取待处理的草案正文（A 变更表 / B 同题簇 / C 冲突），apply 或 drop 打点。拿到草案后按 A 表比对新旧、按 B 簇决定合并，再自己写回页；引擎不会自动写页。草案跨所有 scope 汇总，冲突检测不按 scope 过滤',
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['list', 'apply', 'drop'] },
          file: { type: 'string', maxLength: 120 },
        },
        required: ['action'],
      },
      (args) => {
        const action = String(args.action ?? 'list')
        if (action === 'list') {
          const pending = pendingDrafts(store.root)
          if (pending.length === 0) return { status: 'ok', drafts: [], text: '没有待处理的整理草案' }
          return {
            status: 'ok',
            drafts: pending.map((item) => ({ file: item.file, created: item.created, body: readDraft(store.root, item.file)?.body ?? '' })),
          }
        }
        const file = String(args.file ?? '').trim()
        if (file === '') return { status: 'rejected', reason: 'apply/drop 要带 file' }
        const marked = markDraft(store.root, file, action === 'apply' ? 'applied' : 'dropped')
        if (marked.status !== 'ok') return { status: 'rejected', reason: `找不到草案 ${file}` }
        return { status: 'ok', file, now: marked.statusNow, pending: pendingDrafts(store.root).length }
      },
    ),
  )

  // —— 日记模块（可删）：写完打点，把「该写日记」那行清掉
  if (settings.diary !== false) {
    tools.push(
      textTool(
        'mem_diary',
        '写完今天的日记之后调它打点：记下写完的时间，「该写日记」那行就会消失。只打点、不写正文——正文用 mem_page 落到 journal/当天日期.md',
        {
          type: 'object',
          additionalProperties: false,
          properties: {},
        },
        async () => {
          const page = diaryPageOf()
          try {
            markDiary(store.root)
          } catch {
            /* 打点失败也把页名给出去 */
          }
          return { status: 'ok', page }
        },
      ),
    )
  }

  // —— 原话索引维护：检索已并入 mem_recall，这里只保留重建。
  tools.push(
    textTool(
      'raw_rebuild',
      '从 journal/raw/**.md 重建原话节的 SQLite + FTS5 索引。DB 损坏、换机器或手工改页后用它；Markdown 是原文源，重建不会改页面',
      {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      async () => {
        const index = await openRawIndex(store.root)
        if (index === null) return { status: 'disabled', reason: '当前 Node 不支持 node:sqlite' }
        try {
          const pages = store.listRawPages()
            .map((rel) => ({ page: rel, sections: parseRawPage(rel, store.read(rel)) }))
          const sections = index.rebuild(pages)
          return { status: 'ok', pages: pages.length, sections }
        } finally {
          index.close()
        }
      },
    ),
  )

  const toolMode = String(settings?.toolMode ?? 'legacy')
  if (toolMode === 'legacy') return tools
  return [buildUnifiedTool(tools)]

}

const UNIFIED_GROUPS = ['找', '写', '整理', '诊断']

const UNIFIED_META = {
  recall: { group: '找', risk: '只读', summary: '知识页 + 原话页一起搜，返回命中的节和 page/turn/seq' },
  seq: { group: '找', risk: '只读', summary: '按 seq 区间/pointer 读回会话原文，支持 offset 分页' },
  live: { group: '找', risk: '只读', summary: '看其他窗口最近几轮在做什么（共享流水）' },
  log: { group: '写', risk: '写入', summary: '向 log.md 追加一条经历或决定' },
  page: { group: '写', risk: '写入', summary: '向记忆页追加一段，source 必填；可标 origin/scope/quote' },
  rule: { group: '写', risk: '写入', summary: '家规：op add 记一条 / status 查看预算与占用' },
  drafts: { group: '整理', risk: '整理', summary: '整理草案：op list 取正文 / apply 或 drop 打点' },
  consolidate: { group: '整理', risk: '只读', summary: '生成整理工作单（最近 log、页、索引问题、草案提示）' },
  harvest: { group: '整理', risk: '只读', summary: '从最近会话日志抽主人原话（写日记/整理前取原料）' },
  diary: { group: '整理', risk: '打点', summary: '写完日记后打点（不写正文）' },
  inspect: { group: '诊断', risk: '只读', summary: 'op status/records/audit/conflicts：状态、记录、审计、冲突' },
  lifecycle: { group: '诊断', risk: '写入', summary: 'op supersede/archive/expire：改记录生命周期（只改 sidecar）' },
  migrate: { group: '诊断', risk: '维护', summary: '修记录层：补 legacy / 清旧记录，默认 dryRun' },
  rebuild: { group: '诊断', risk: '维护', summary: '从原话页重建 SQLite + FTS5 索引' },
}

function pickDefined(source, keys) {
  const out = {}
  for (const key of keys) {
    if (source?.[key] !== undefined) out[key] = source[key]
  }
  return out
}

function rejectedText(reason) {
  return { text: JSON.stringify({ status: 'rejected', reason }) }
}

function rejectUnknownArgs(args, allowed, label) {
  const extra = Object.keys(args ?? {}).filter((key) => !allowed.includes(key))
  return extra.length > 0 ? rejectedText(`${label} 不支持参数：${extra.join(', ')}`) : null
}

/** 把旧的 18 个工具收成一个 mem_call + 少量分组动作。 */
function buildUnifiedTool(legacyTools) {
  const byName = new Map(legacyTools.map((tool) => [tool.name, tool]))
  const commands = []
  const addDirect = (action, primitiveName) => {
    const primitive = byName.get(primitiveName)
    if (!primitive) return
    commands.push({
      name: action,
      description: primitive.description,
      parameters: primitive.parameters,
      execute: (args, exec) => primitive.execute(args, exec),
    })
  }

  addDirect('recall', 'mem_recall')
  addDirect('seq', 'mem_seq')
  addDirect('live', 'mem_live')
  addDirect('log', 'mem_log')
  addDirect('page', 'mem_page')

  if (byName.has('rule_add') || byName.has('rule_status')) {
    commands.push({
      name: 'rule',
      description: '家规：op="add" 把一条说话规矩写进家规（short 为 1-40 字短语、每轮注入；raw 放原话只进修正记录；超预算返回 over_budget，可用 force 强制写入）；op="status" 查看家规区占用、剩余预算和是否截断。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          op: { type: 'string', enum: ['add', 'status'], description: 'add 记家规 / status 查预算' },
          short: { type: 'string', minLength: 1, maxLength: 40, description: 'add：二十字以内的短语' },
          raw: { type: 'string', maxLength: 300, description: 'add：原话，只进修正记录' },
          force: { type: 'boolean', description: 'add：超预算时强制写入' },
        },
        required: ['op'],
      },
      async execute(args, exec) {
        if (args.op === 'status') {
          const bad = rejectUnknownArgs(args, ['op'], 'rule status')
          if (bad) return bad
          const tool = byName.get('rule_status')
          return tool ? tool.execute({}, exec) : rejectedText('rule_status 未启用')
        }
        const bad = rejectUnknownArgs(args, ['op', 'short', 'raw', 'force'], 'rule add')
        if (bad) return bad
        if (typeof args.short !== 'string' || args.short.trim() === '') {
          return {
            text: 'action "rule" 参数不合法：\n- args.short 必填（op=add）\n用 mem_call({action:"help", args:{name:"rule"}}) 查看完整参数。',
          }
        }
        const tool = byName.get('rule_add')
        return tool ? tool.execute(pickDefined(args, ['short', 'raw', 'force']), exec) : rejectedText('rule_add 未启用')
      },
    })
  }

  addDirect('consolidate', 'mem_consolidate')
  addDirect('harvest', 'mem_harvest')
  addDirect('diary', 'mem_diary')

  if (byName.has('mem_status') || byName.has('mem_records') || byName.has('mem_audit') || byName.has('mem_conflicts')) {
    commands.push({
      name: 'inspect',
      description: '只读诊断：op="status" 看记忆库状态与 boot 预览；op="records" 查结构化记录（可按 page/status/scope 过滤，limit 默认 20）；op="audit" 检查记录层与页面对应关系；op="conflicts" 找重复/冲突候选（limit/minShared/scope）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          op: { type: 'string', enum: ['status', 'records', 'audit', 'conflicts'], description: '要做的只读检查' },
          page: { type: 'string', maxLength: 200, description: 'records：按页过滤' },
          status: { type: 'string', enum: ['active', 'superseded', 'archived', 'expired', 'legacy'], description: 'records：按状态过滤' },
          scope: { type: 'string', minLength: 3, maxLength: 60, pattern: '^(all|[a-z][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*)$', description: 'records/conflicts：作用域，all 表示全部' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'records（默认 20）/ conflicts（默认 50）返回上限' },
          minShared: { type: 'integer', minimum: 1, maximum: 10, description: 'conflicts：最少共享行数' },
        },
        required: ['op'],
      },
      async execute(args, exec) {
        if (args.op === 'status') {
          const bad = rejectUnknownArgs(args, ['op'], 'inspect status')
          if (bad) return bad
          const tool = byName.get('mem_status')
          return tool ? tool.execute({}, exec) : rejectedText('mem_status 未启用')
        }
        if (args.op === 'records') {
          const bad = rejectUnknownArgs(args, ['op', 'page', 'status', 'scope', 'limit'], 'inspect records')
          if (bad) return bad
          const tool = byName.get('mem_records')
          return tool ? tool.execute(pickDefined(args, ['page', 'status', 'scope', 'limit']), exec) : rejectedText('mem_records 未启用')
        }
        if (args.op === 'audit') {
          const bad = rejectUnknownArgs(args, ['op'], 'inspect audit')
          if (bad) return bad
          const tool = byName.get('mem_audit')
          return tool ? tool.execute({}, exec) : rejectedText('mem_audit 未启用')
        }
        if (args.op === 'conflicts') {
          const bad = rejectUnknownArgs(args, ['op', 'limit', 'minShared', 'scope'], 'inspect conflicts')
          if (bad) return bad
          if (args.limit !== undefined && args.limit > 50) {
            return { text: 'action "inspect" 参数不合法：\n- args.limit 不能大于 50（op=conflicts）\n用 mem_call({action:"help", args:{name:"inspect"}}) 查看完整参数。' }
          }
          const tool = byName.get('mem_conflicts')
          return tool ? tool.execute(pickDefined(args, ['limit', 'minShared', 'scope']), exec) : rejectedText('mem_conflicts 未启用')
        }
        return rejectedText(`inspect 未知 op：${args.op}`)
      },
    })
  }

  if (byName.has('mem_drafts')) {
    const primitive = byName.get('mem_drafts')
    commands.push({
      name: 'drafts',
      description: '整理草案：op="list" 取待处理草案正文（A 变更表 / B 同题簇 / C 冲突）；op="apply" 或 op="drop" 需带 file 打点。拿到草案后按 A 表比对新旧、按 B 簇决定合并，再自己写回页；引擎不会自动写页。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          op: { type: 'string', enum: ['list', 'apply', 'drop'], description: 'list 取草案 / apply 或 drop 打点' },
          file: { type: 'string', maxLength: 120, description: 'apply/drop 要带的草案文件名' },
        },
        required: ['op'],
      },
      async execute(args, exec) {
        const bad = rejectUnknownArgs(args, ['op', 'file'], `drafts ${args.op}`)
        if (bad) return bad
        if (args.op === 'list') return primitive.execute({ action: 'list' }, exec)
        const file = String(args.file ?? '').trim()
        if (file === '') return rejectedText('drafts apply/drop 要带 file')
        return primitive.execute({ action: args.op, file }, exec)
      },
    })
  }

  if (byName.has('mem_lifecycle')) {
    const primitive = byName.get('mem_lifecycle')
    commands.push({
      name: 'lifecycle',
      description: '改一条记录的生命周期：op="supersede"（旧记录被新记录替换，需 newId）、op="archive"（归档）、op="expire"（按日期过期，需 date）。id 可从 inspect op=records 拿；只改 sidecar 记录，不改页正文。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          op: { type: 'string', enum: ['supersede', 'archive', 'expire'], description: '生命周期动作' },
          id: { type: 'string', minLength: 1, maxLength: 80, description: '目标记录 id' },
          newId: { type: 'string', maxLength: 80, description: 'supersede：替换后的新记录 id' },
          date: { type: 'string', maxLength: 20, description: 'expire：过期日期' },
        },
        required: ['op', 'id'],
      },
      async execute(args, exec) {
        const allowed = args.op === 'supersede'
          ? ['op', 'id', 'newId']
          : args.op === 'expire'
            ? ['op', 'id', 'date']
            : ['op', 'id']
        const bad = rejectUnknownArgs(args, allowed, `lifecycle ${args.op}`)
        if (bad) return bad
        return primitive.execute({ action: args.op, ...pickDefined(args, ['id', 'newId', 'date']) }, exec)
      },
    })
  }

  addDirect('migrate', 'mem_migrate')
  addDirect('rebuild', 'raw_rebuild')

  const order = ['recall', 'seq', 'live', 'log', 'page', 'rule', 'drafts', 'consolidate', 'harvest', 'diary', 'inspect', 'lifecycle', 'migrate', 'rebuild']
  commands.sort((a, b) => {
    const ai = order.indexOf(a.name)
    const bi = order.indexOf(b.name)
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
  })

  const actionByName = new Map(commands.map((command) => [command.name, command]))
  const hiddenCommands = legacyTools.map((primitive) => ({
    name: primitive.name,
    description: primitive.description,
    parameters: primitive.parameters,
    action: legacyActionOf(primitive.name),
    execute: (args, exec) => {
      const route = legacyRoute(primitive.name, args)
      const command = actionByName.get(route.action)
      if (!command) return rejectedText(`当前未启用动作 ${route.action}（旧工具 ${primitive.name}）`)
      return command.execute(route.args, exec)
    },
  }))

  return createMemoryTool({
    commands,
    meta: UNIFIED_META,
    groups: UNIFIED_GROUPS,
    hiddenCommands,
  })
}

function legacyActionOf(name) {
  if (name === 'rule_add' || name === 'rule_status') return 'rule'
  if (name === 'mem_status' || name === 'mem_records' || name === 'mem_audit' || name === 'mem_conflicts') return 'inspect'
  if (name === 'mem_lifecycle') return 'lifecycle'
  if (name === 'mem_drafts') return 'drafts'
  if (name === 'raw_rebuild') return 'rebuild'
  return String(name ?? '').replace(/^mem_/, '')
}

function legacyRoute(name, args) {
  const raw = args ?? {}
  if (name === 'mem_status') return { action: 'inspect', args: { op: 'status' } }
  if (name === 'mem_records') return { action: 'inspect', args: { op: 'records', ...pickDefined(raw, ['page', 'status', 'scope', 'limit']) } }
  if (name === 'mem_audit') return { action: 'inspect', args: { op: 'audit' } }
  if (name === 'mem_conflicts') return { action: 'inspect', args: { op: 'conflicts', ...pickDefined(raw, ['limit', 'minShared', 'scope']) } }
  if (name === 'rule_add') return { action: 'rule', args: { op: 'add', ...pickDefined(raw, ['short', 'raw', 'force']) } }
  if (name === 'rule_status') return { action: 'rule', args: { op: 'status' } }
  if (name === 'mem_lifecycle') return { action: 'lifecycle', args: { op: raw.action, ...pickDefined(raw, ['id', 'newId', 'date']) } }
  if (name === 'mem_drafts') return { action: 'drafts', args: { op: raw.action, ...pickDefined(raw, ['file']) } }
  return { action: legacyActionOf(name), args: raw }
}
