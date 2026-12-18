import type { Segment } from './studio.ts'
export function splitRegions(regions: Segment[], i: number, time: number) {
  const r = regions[i]
  if (!r || r.b - r.a < 0.08 || regions.length >= 60) return regions
  const t = time > r.a + 0.035 && time < r.b - 0.035 ? time : (r.a + r.b) / 2
  return [...regions.slice(0, i), { a: r.a, b: t }, { a: t, b: r.b }, ...regions.slice(i + 1)]
}
export function fromSilence(log: string, d: number) {
  const answer: Segment[] = []
  let at = 0
  for (const m of log.matchAll(/silence_(start|end):\s*([0-9.e+-]+)/g)) {
    const v = Number(m[2])
    if (!Number.isFinite(v)) continue
    if (m[1] === 'start') {
      if (v - at > 0.12) answer.push({ a: at, b: Math.min(d, v + 0.08) })
      at = d
    } else at = Math.max(0, v - 0.08)
  }
  if (d - at > 0.12) answer.push({ a: at, b: d })
  return answer
}
export function srtTime(s: number) {
  const t = Math.max(0, Math.round(s * 1000))
  return (
    [Math.floor(t / 3600000), Math.floor(t / 60000) % 60, Math.floor(t / 1000) % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':') +
    ',' +
    String(t % 1000).padStart(3, '0')
  )
}
export function subtitle(lines: { a: number; b: number; text: string }[]) {
  return (
    lines.map(({ a, b, text }, i) => [i + 1, srtTime(a) + ' --> ' + srtTime(b), text].join('\n')).join('\n\n') +
    '\n'
  )
}
