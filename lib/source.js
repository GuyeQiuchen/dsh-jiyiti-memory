/**
 * 写页来源的判定（2026-11-29）。
 * 只认坐标，不给「无 seq」后门。
 */
export function sourceKind(source) {
  const clean = String(source ?? '').trim()
  if (/^seq\s+\d+(?:\s*[-–]\s*\d+)?/i.test(clean)) return 'seq'
  if (/^file\s+\S+/i.test(clean)) return 'file'
  if (/^tool\s+\S+/i.test(clean)) return 'tool'
  if (/^journal\s+\d{4}-\d{2}-\d{2}/i.test(clean)) return 'journal'
  return null
}

export function isJudgmentPage(rel) {
  return rel.startsWith('projects/') || rel.startsWith('journal/')
}
