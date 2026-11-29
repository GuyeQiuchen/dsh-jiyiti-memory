/**
 * 加载护栏（P2-4）：主体缺文件时必须先落盘再抛，不许静默。
 * 用临时副本跑，不碰真安装。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, cpSync, renameSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pkg = path.join(import.meta.dirname, '..')

test('缺模块时：写 load-error.txt 并抛出', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mem-load-'))
  const home = path.join(dir, 'home')
  const copy = path.join(dir, 'pkg')
  // 只跳过包内的 node_modules；包本身可能就装在某个 node_modules 下，不能按整条路径过滤。
  cpSync(pkg, copy, { recursive: true, filter: (src) => !path.relative(pkg, src).split(path.sep).includes('node_modules') })
  renameSync(path.join(copy, 'lib', 'survival.js'), path.join(copy, 'lib', 'survival.off'))
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    // Node 26 起动态 import 的绝对路径参数必须是 file:// URL，Windows 盘符路径会报 ERR_UNSUPPORTED_ESM_URL_SCHEME。
    await assert.rejects(() => import(pathToFileURL(path.join(copy, 'index.js')).href), /ERR_MODULE_NOT_FOUND|Cannot find module/)
    const file = path.join(home, 'fish-memory', 'load-error.txt')
    assert.ok(existsSync(file), 'load-error.txt 没写出来')
    assert.match(readFileSync(file, 'utf8'), /survival\.js/)
  } finally {
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
    rmSync(dir, { recursive: true, force: true })
  }
})
