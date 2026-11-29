/**
 * 页面存储适配（2026-11-29 P4）。
 *
 * 页面 I/O 从 Store 里抽出来：以后接 SQLite 只加一个适配器，上层不改。
 * 当前只有 markdown：根目录 + 相对路径 + 原子写，行为和改造前逐项对齐。
 *
 * 约定：
 * - `read(rel)` 读不到返回空串（旧行为），目录也返回空串；
 * - `readStrict(rel)` 读不到直接抛错，给内部/测试用；
 * - `write` 建目录后 tmp+rename，`append` 建目录后追加；
 * - 页面扫描只收 `.md`，跳过隐藏目录和 node_modules，扫不全时 complete=false。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './fs-atomic.js'

/** 当前唯一实现的存储类型。以后 SQLite 从这里加。 */
export const STORAGE_KINDS = ['markdown']

/**
 * Markdown 适配器：直接读写记忆根里的 .md。
 * @param root - 记忆根。
 * @param cache - 可选 Map，沿用 Store 的 read 缓存（键是绝对路径）。
 * @returns 适配器对象。
 */
export function createMarkdownStorage({ root, cache } = {}) {
  const base = String(root ?? '')
  const memo = cache instanceof Map ? cache : new Map()

  const file = (rel) => path.join(base, String(rel ?? ''))
  const invalidate = (rel) => { memo.delete(file(rel)) }

  const read = (rel) => {
    const full = file(rel)
    try {
      const stat = statSync(full)
      const cached = memo.get(full)
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.text
      if (stat.isDirectory()) return ''
      const text = readFileSync(full, 'utf8')
      memo.set(full, { mtimeMs: stat.mtimeMs, size: stat.size, text })
      return text
    } catch {
      return ''
    }
  }

  const readStrict = (rel) => readFileSync(file(rel), 'utf8')

  /** 建目录；传进来的是目录相对路径。 */
  const ensureDir = (rel) => { mkdirSync(file(rel), { recursive: true }) }

  const write = (rel, text) => {
    const full = file(rel)
    mkdirSync(path.dirname(full), { recursive: true })
    writeAtomic(full, String(text ?? ''))
    memo.delete(full)
  }

  const append = (rel, text) => {
    const full = file(rel)
    mkdirSync(path.dirname(full), { recursive: true })
    appendFileSync(full, String(text ?? ''), 'utf8')
    memo.delete(full)
  }

  const exists = (rel) => existsSync(file(rel))

  const scanPages = () => {
    const out = []
    let complete = true
    const walk = (dir, prefix) => {
      let entries = []
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        complete = false
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path.join(dir, entry.name), rel)
        else if (entry.name.endsWith('.md')) out.push(rel)
      }
    }
    walk(base, '')
    return { pages: out, complete }
  }

  const listPages = () => scanPages().pages

  return {
    kind: 'markdown',
    root: base,
    file,
    read,
    readStrict,
    write,
    append,
    exists,
    ensureDir,
    listPages,
    scanPages,
    invalidate,
  }
}

/**
 * 建存储适配器。
 * @param kind - 存储类型，默认 markdown；未知类型报清晰错误（未来 SQLite 从这里接）。
 * @param storage - kind 的别名，兼容「配置项就叫 storage」的调用。
 * @param root - 记忆根。
 * @param cache - 可选 Map，供读缓存。
 * @returns 适配器对象。
 */
export function createStorage({ kind = undefined, storage = undefined, root, cache } = {}) {
  const raw = kind ?? storage ?? 'markdown'
  const requested = typeof raw === 'string' && raw.trim() !== '' ? raw.trim().toLowerCase() : 'markdown'
  if (!STORAGE_KINDS.includes(requested)) {
    throw new Error(`不支持的 storage 类型：${requested}（当前只支持 ${STORAGE_KINDS.join(' / ')}；SQLite 以后从这里接）`)
  }
  return createMarkdownStorage({ root, cache })
}

export default createStorage
