/**
 * 中文分词（检索用，2026-12-12）。
 *
 * 为什么不复用鲫鱼那份：那份 `segmentChinese()` 是给"挑关键词"设计的——
 * 只留 2 字以上的实词，单字直接丢。检索不能丢字，否则查「溯」永远 0 命中。
 * 所以这里只借词表，输出一律是"词 + 单字"两份都给：
 *   词  给出精度（「记忆体」不会被切成「记忆」+「体」）
 *   字  保住覆盖（「溯」「逐级退」这类词表里没有的，靠字也能命中）
 *
 * 词表同鲫鱼：jieba 常用词表，Brotli 压缩，约 14 万条。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

let cache = null

/** `word -> 词频桶`，懒加载只读一次。 */
export function wordFreqs() {
  if (cache !== null) return cache
  const file = path.join(import.meta.dirname, 'data', 'zh-words.txt.br')
  const raw = brotliDecompressSync(readFileSync(file)).toString('utf8')
  const map = new Map()
  // 每行「词 + 一位数字」：数字是 log10(词频) 的桶（9=最常见），不参与检索，只留作以后排序用。
  for (const line of raw.split('\n')) {
    if (line.length < 3) continue
    const bucket = Number(line.slice(-1))
    if (!Number.isFinite(bucket)) continue
    map.set(line.slice(0, -1), bucket)
  }
  cache = map
  return map
}

/** 前置最大匹配：词表里有的、长度 2~4 的整词；匹配不到就推进一个字。 */
export function segmentWords(text) {
  const freq = wordFreqs()
  const out = []
  for (const run of String(text ?? '').match(/[\u4e00-\u9fff]+/gu) ?? []) {
    let i = 0
    while (i < run.length) {
      let matched = ''
      for (let n = Math.min(4, run.length - i); n >= 2; n -= 1) {
        const chunk = run.slice(i, i + n)
        if (freq.has(chunk)) { matched = chunk; break }
      }
      if (matched === '') { i += 1; continue }
      out.push(matched)
      i += matched.length
    }
  }
  return out
}
