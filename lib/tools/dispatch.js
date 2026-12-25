/**
 * 统一记忆工具壳（1.2.1-OA）。
 *
 * 照 dsh-whale-eye 的 dispatch 形态：对外只注册一个 mem_call 工具，用 action 选动作、
 * args 放参数；help 查说明，advanced 按旧工具名应急调用。真正的执行逻辑仍在
 * register.js 里组装，这里只负责分发、参数校验和说明文本。
 *
 * 工具名刻意以 mem_ 开头：dsh-compack-carp 的 PROTECTED_PREFIXES 保护 mem_ 前缀，
 * 改名成 mem 会让 event 模式下大输出有被即时小切的风险。
 */
export const MEM_TOOL_NAME = 'mem_call'

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 参数既可能是 JSON Schema，也可能是简写映射；统一成 JSON Schema 形状。 */
export function normalizeParameters(parameters) {
  if (!isObject(parameters)) return { type: 'object', properties: {} }
  if (parameters.type === 'object' || isObject(parameters.properties)) {
    return normalizeNode(parameters)
  }
  return normalizePropertyMap(parameters)
}

function normalizePropertyMap(map) {
  const properties = {}
  const required = []
  for (const [key, value] of Object.entries(map)) {
    properties[key] = normalizeNode(value)
    if (isObject(value) && value.required === true) required.push(key)
  }
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  }
}

function normalizeNode(node) {
  if (!isObject(node)) return node
  const out = { ...node }
  if (isObject(node.properties)) {
    const properties = {}
    const required = Array.isArray(node.required) ? [...node.required] : []
    for (const [key, value] of Object.entries(node.properties)) {
      properties[key] = normalizeNode(value)
      if (isObject(value) && value.required === true && !required.includes(key)) required.push(key)
    }
    out.properties = properties
    if (required.length > 0) out.required = required
    else delete out.required
  }
  if (Array.isArray(node.required) && !isObject(node.properties)) out.required = [...node.required]
  if (isObject(node.items)) out.items = normalizeNode(node.items)
  if (typeof node.required === 'boolean') delete out.required
  return out
}

function typeMatches(type, value) {
  if (type === 'object') return isObject(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'integer') return Number.isInteger(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'null') return value === null
  return true
}

const TYPE_LABEL = {
  string: '文本',
  number: '数字',
  integer: '整数',
  boolean: '布尔值',
  array: '数组',
  object: '对象',
}

function typeLabel(schema) {
  if (Array.isArray(schema?.enum)) return '可选值'
  if (!schema?.type) return '任意'
  return TYPE_LABEL[schema.type] ?? schema.type
}

function validateNode(schema, value, path, errors) {
  if (!isObject(schema)) return
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${path} 只能是 ${schema.enum.join(' / ')}`)
    return
  }
  if (schema.type && !typeMatches(schema.type, value)) {
    errors.push(`${path} 应为${typeLabel(schema)}`)
    return
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path} 至少 ${schema.minLength} 字符`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} 最多 ${schema.maxLength} 字符`)
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(`${path} 格式不合法`)
      } catch {}
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} 不能小于 ${schema.minimum}`)
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} 不能大于 ${schema.maximum}`)
  }
  if (schema.type === 'object' && isObject(value)) {
    const required = Array.isArray(schema.required) ? schema.required : []
    for (const key of required) {
      if (value[key] === undefined) errors.push(`${path}.${key} 必填`)
    }
    const properties = isObject(schema.properties) ? schema.properties : {}
    for (const [key, item] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) {
        validateNode(properties[key], item, `${path}.${key}`, errors)
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${key} 不支持`)
      } else if (isObject(schema.additionalProperties)) {
        validateNode(schema.additionalProperties, item, `${path}.${key}`, errors)
      }
    }
  } else if (schema.type === 'array' && Array.isArray(value) && isObject(schema.items)) {
    value.forEach((item, index) => validateNode(schema.items, item, `${path}[${index}]`, errors))
  }
}

export function validateCommandArgs(parameters, args) {
  const errors = []
  validateNode(normalizeParameters(parameters), args, 'args', errors)
  return errors
}

function propertyLine(key, schema, required) {
  const value = isObject(schema) ? schema : {}
  const bits = [`- ${key} (${typeLabel(value)}${required ? '，必填' : ''})`]
  if (Array.isArray(value.enum) && value.type !== 'boolean') {
    bits.push('可选：' + value.enum.join(' / '))
  }
  if (value.description) bits.push(value.description)
  if (value.type === 'object' && isObject(value.properties)) {
    bits.push('子字段：' + Object.keys(value.properties).join(', '))
  }
  if (value.type === 'array' && isObject(value.items)) {
    if (isObject(value.items.properties)) bits.push('每项字段：' + Object.keys(value.items.properties).join(', '))
    else if (value.items.type) bits.push('每项类型：' + typeLabel(value.items))
  }
  return bits.join('：')
}

function formatParameterList(parameters) {
  const schema = normalizeParameters(parameters)
  const properties = isObject(schema.properties) ? schema.properties : {}
  const required = Array.isArray(schema.required) ? schema.required : []
  const keys = Object.keys(properties)
  if (keys.length === 0) return '（这个动作不需要参数）'
  return keys.map((key) => propertyLine(key, properties[key], required.includes(key))).join('\n')
}

function buildDescription(commands, { groups, meta }) {
  const grouped = new Map(groups.map((group) => [group, []]))
  for (const command of commands) {
    const item = meta[command.name]
    const group = item?.group ?? '其他'
    if (!grouped.has(group)) grouped.set(group, [])
    grouped.get(group).push(`${command.name}（${item?.risk ?? '动作'}）：${item?.summary ?? '内置动作'}`)
  }
  const lines = [
    'dsh-jiyiti-memory 的唯一入口：用 action 选择动作，参数放在 args 对象（没有参数可省略 args；也兼容把参数直接平铺在调用里，推荐用 args）。',
    '',
  ]
  for (const group of groups) {
    const items = grouped.get(group)
    if (items?.length) lines.push(`${group}：${items.join('；')}`)
  }
  lines.push(
    '',
    'help：查看动作列表；传 args.name（例如 page）看某个动作的完整参数说明。',
    'advanced：应急按旧工具名调用（如 mem_recall、mem_page、rule_add），正常任务优先用上面的 action。',
    '规则：找旧事先用 recall；要原文用 seq；写日志/页/家规用 log/page/rule；整理用 drafts/consolidate；诊断用 inspect。',
  )
  return lines.join('\n')
}

function helpText(commands, byName, args, { meta, hiddenCommands, hiddenByName }) {
  const target = typeof args?.name === 'string' && args.name.trim() ? args.name.trim() : ''
  if (!target) {
    const lines = [
      'mem_call 动作（统一入口 action）：',
      ...commands.map((command) => {
        const item = meta[command.name]
        return `- ${command.name} [${item?.group ?? '其他'}/${item?.risk ?? '动作'}]${item?.summary ? '：' + item.summary : ''}`
      }),
    ]
    if (hiddenCommands.length > 0) {
      lines.push(
        '',
        '旧工具名（用 advanced 应急调用；也可用 help 查某个名字）：' + hiddenCommands.map((item) => item.name).join(', '),
      )
    }
    lines.push('', `看某个动作的完整参数：mem_call({action:"help", args:{name:"${commands[0]?.name ?? 'help'}"}})。`)
    return lines.join('\n')
  }
  const command = byName.get(target)
  if (command) {
    const item = meta[command.name]
    return [
      `动作：${command.name}`,
      `分组：${item?.group ?? '其他'}；风险：${item?.risk ?? '动作'}`,
      `说明：${command.description}`,
      '参数（args）：',
      formatParameterList(command.parameters),
      '',
      `调用示例：mem_call({action:"${command.name}", args:{…}})`,
    ].join('\n')
  }
  const hidden = hiddenByName.get(target)
  if (!hidden) {
    return `未知动作 "${target}"。可用：${commands.map((item) => item.name).join(', ')}`
  }
  const item = meta[hidden.action ?? hidden.name]
  return [
    `旧工具：${target}（通过 advanced 调用，等价于 action "${hidden.action ?? target}"）`,
    `分组：${item?.group ?? '其他'}；风险：${item?.risk ?? '动作'}`,
    `说明：${hidden.description}`,
    '参数（args）：',
    formatParameterList(hidden.parameters),
    '',
    `调用示例：mem_call({action:"advanced", args:{name:"${target}", args:{…}}})`,
  ].join('\n')
}

function collectArgs(input) {
  if (!isObject(input)) return { action: undefined, args: {} }
  const { action, args, ...flat } = input
  if (args === undefined || args === null) return { action, args: flat }
  if (!isObject(args)) return { action, args }
  return { action, args: { ...flat, ...args } }
}

function normalizeResult(value) {
  if (typeof value === 'string') return { text: value }
  if (isObject(value)) {
    return { text: typeof value.text === 'string' ? value.text : '' }
  }
  return { text: String(value ?? '') }
}

export function createMemoryTool({
  commands,
  meta = {},
  groups = [],
  hiddenCommands = [],
  toolName = MEM_TOOL_NAME,
}) {
  const list = Array.from(commands instanceof Map ? commands.values() : commands)
  const byName = new Map(list.map((command) => [command.name, command]))
  const hiddenList = Array.from(hiddenCommands instanceof Map ? hiddenCommands.values() : hiddenCommands)
  const hiddenByName = new Map(hiddenList.map((command) => [command.name, command]))
  const sorted = list.slice().sort((a, b) => {
    const ai = groups.indexOf(meta[a.name]?.group ?? '其他')
    const bi = groups.indexOf(meta[b.name]?.group ?? '其他')
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
  })
  const actionNames = ['help', 'advanced', ...sorted.map((command) => command.name)]
  return {
    name: toolName,
    description: buildDescription(sorted, { groups, meta }),
    parameters: {
      type: 'object',
      additionalProperties: true,
      properties: {
        action: {
          type: 'string',
          enum: actionNames,
          description: '动作名；help 查看动作说明和参数，advanced 按旧工具名应急调用',
        },
        args: {
          type: 'object',
          additionalProperties: true,
          description: '动作参数对象；不同 action 字段不同，没有参数时可省略或传 {}；也兼容直接平铺在调用里',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      render: (_args, result) => [{ type: 'text', text: result.text }],
    },
    async execute(input, exec) {
      const { action, args } = collectArgs(input)
      if (!action) return { text: 'mem_call 需要 action；用 action:"help" 查看可用动作。' }
      if (action === 'help') return { text: helpText(sorted, byName, args, { meta, hiddenCommands: hiddenList, hiddenByName }) }
      if (action === 'advanced') {
        if (!isObject(args)) return { text: 'advanced 的 args 必须是对象。' }
        const target = typeof args.name === 'string' ? args.name.trim() : ''
        if (!target) {
          return {
            text: [
              '旧工具名（通过 advanced 调用）：',
              ...hiddenList.map((item) => `- ${item.name}：${String(item.description ?? '').split('。')[0]}`),
            ].join('\n'),
          }
        }
        const hidden = hiddenByName.get(target)
        if (!hidden) return { text: `advanced: 未知旧工具 "${target}"；不带 name 调用 advanced 可查看列表。` }
        const { name: _name, args: nested, ...flat } = args
        const primitiveArgs = { ...flat, ...(isObject(nested) ? nested : {}) }
        const errors = validateCommandArgs(hidden.parameters, primitiveArgs)
        if (errors.length > 0) {
          return {
            text: `旧工具 "${target}" 参数不合法：\n- ${errors.join('\n- ')}\n用 mem_call({action:"help", args:{name:"${target}"}}) 查看完整参数。`,
          }
        }
        return normalizeResult(await hidden.execute(primitiveArgs, exec))
      }
      const command = byName.get(action)
      if (!command) return { text: `未知 action "${action}"；用 action:"help" 查看可用动作。` }
      if (!isObject(args)) return { text: 'args 必须是对象；没有参数可省略或传 {}。' }
      const errors = validateCommandArgs(command.parameters, args)
      if (errors.length > 0) {
        return {
          text: `action "${action}" 参数不合法：\n- ${errors.join('\n- ')}\n用 mem_call({action:"help", args:{name:"${action}"}}) 查看完整参数。`,
        }
      }
      return normalizeResult(await command.execute(args, exec))
    },
  }
}