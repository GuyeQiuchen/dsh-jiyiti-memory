/**
 * P4 存储适配回归（2026-11-29）：
 * markdown 适配器读写/追加/扫描、缓存失效、Store 注入内存适配器、未知类型报错。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../index.js'
import { createStorage } from '../lib/storage.js'

const tempRoot = () => mkdtempSync(path.join(tmpdir(), 'fm-storage-'))

test('markdown 适配器：写 / 追加 / 读 / 列表 / 扫描', () => {
  const root = tempRoot()
  try {
    const storage = createStorage({ root, cache: new Map() })
    assert.equal(storage.kind, 'markdown')
    assert.equal(storage.root, root)
    assert.equal(storage.file('notes/a.md'), path.join(root, 'notes/a.md'))
    storage.write('notes/a.md', '# A\n')
    storage.append('notes/a.md', '第二行\n')
    assert.equal(storage.read('notes/a.md'), '# A\n第二行\n')
    assert.equal(storage.readStrict('notes/a.md'), '# A\n第二行\n')
    assert.equal(storage.exists('notes/a.md'), true)
    assert.equal(storage.exists('notes/missing.md'), false)
    storage.ensureDir('empty/dir')
    assert.equal(existsSync(path.join(root, 'empty/dir')), true)
    storage.write('b.md', 'B')
    assert.deepEqual(storage.listPages().sort(), ['b.md', 'notes/a.md'])
    assert.deepEqual(storage.scanPages(), { pages: ['b.md', 'notes/a.md'], complete: true })
    // 读不到：read 返回空串，readStrict 抛错。
    assert.equal(storage.read('notes/missing.md'), '')
    assert.throws(() => storage.readStrict('notes/missing.md'), /ENOENT/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('write / append 后缓存失效，read 能读到新内容', () => {
  const root = tempRoot()
  try {
    const cache = new Map()
    const storage = createStorage({ root, cache })
    storage.write('p.md', '旧内容')
    assert.equal(storage.read('p.md'), '旧内容')
    assert.ok(cache.size > 0)
    // 同样长度、紧接着写：如果缓存没失效，read 会拿到旧文本。
    storage.write('p.md', '新内容')
    assert.equal(storage.read('p.md'), '新内容')
    storage.append('p.md', '尾巴')
    assert.equal(storage.read('p.md'), '新内容尾巴')
    // invalidate 清掉这一页的缓存键。
    assert.equal(cache.has(storage.file('p.md')), true)
    storage.invalidate('p.md')
    assert.equal(cache.has(storage.file('p.md')), false)
    assert.equal(storage.read('p.md'), '新内容尾巴')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Store 注入内存适配器后 read/listPages/scanPages/invalidate 全走适配器', () => {
  const files = new Map([['notes/a.md', '# A']])
  const calls = { file: 0, read: 0, listPages: 0, scanPages: 0, invalidate: 0 }
  const adapter = {
    kind: 'memory',
    root: '/virtual',
    file(rel) { calls.file += 1; return `/virtual/${rel}` },
    read(rel) { calls.read += 1; return files.get(rel) ?? '' },
    listPages() { calls.listPages += 1; return [...files.keys()] },
    scanPages() { calls.scanPages += 1; return { pages: [...files.keys()], complete: true } },
    invalidate() { calls.invalidate += 1 },
  }
  const store = new Store('/virtual-root', {}, { storage: adapter })
  assert.equal(store.storage, adapter)
  assert.equal(store.file('x.md'), '/virtual/x.md')
  assert.equal(calls.file, 1)
  assert.equal(store.read('notes/a.md'), '# A')
  assert.equal(calls.read, 1)
  assert.deepEqual(store.listPages(), ['notes/a.md'])
  assert.equal(calls.listPages, 1)
  assert.deepEqual(store.scanPages(), { pages: ['notes/a.md'], complete: true })
  assert.equal(calls.scanPages, 1)
  store.invalidate('notes/a.md')
  assert.equal(calls.invalidate, 1)
  // config.storage 直接给对象也认（测试注入的另一条路）。
  const viaConfig = new Store('/virtual-root', { storage: adapter })
  assert.equal(viaConfig.storage, adapter)
})

test('未知 storage 类型报清晰错误', () => {
  const root = tempRoot()
  try {
    assert.throws(() => createStorage({ root, kind: 'sqlite' }), /不支持的 storage 类型：sqlite/)
    assert.throws(() => new Store(root, { storage: 'sqlite' }), /不支持的 storage 类型：sqlite/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('路径越界 / 根不存在：保持现状不崩', () => {
  const root = tempRoot()
  try {
    const storage = createStorage({ root })
    // 不拦路径，也不崩；越界且不存在就按空页处理（和旧 store.read 一致）。
    assert.equal(storage.read('../fm-storage-outside.md'), '')
    assert.equal(storage.exists('../fm-storage-outside.md'), false)
    const missing = createStorage({ root: path.join(root, 'missing-dir') })
    assert.deepEqual(missing.listPages(), [])
    assert.deepEqual(missing.scanPages(), { pages: [], complete: false })
    assert.equal(missing.read('a.md'), '')
    // 目录当页读也返回空串，和旧 Store.read 一致。
    mkdirSync(path.join(root, 'dir.md'))
    assert.equal(storage.read('dir.md'), '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
