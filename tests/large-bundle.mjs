// Exercise a >4 GiB STORE payload with a small V8 heap. Run under tests/large-check.py.
import { pack, inspect, fingerprint } from '../src/main/dishzip.ts'
import { randomUUID } from 'node:crypto'
import { join, basename } from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir = process.env.QCX_LARGE_TMP
assert.ok(basename(dir).startsWith('大包测试-'))
const bytes = 2 ** 32 + 73
const source = join(dir, '课堂.mp4'),
  tail = join(dir, '附页.txt'),
  result = join(dir, 'sample.skdish.zip')
fs.writeFileSync(source, 'QCX', { flag: 'wx' })
fs.truncateSync(source, bytes)
fs.writeFileSync(tail, 'ZIP64 尾部条目', { flag: 'wx' })
const files = [
  { path: 'videos/课堂.mp4', original: false, ...(await fingerprint(source)) },
  { path: 'docs/附页.txt', original: false, ...(await fingerprint(tail)) },
]
const m = {
  format: 'skdish',
  version: 1,
  batch: randomUUID(),
  topic: '大包测试',
  note: '合成载荷',
  includesOriginals: false,
  oxum: { bytes: bytes + files[1].bytes, count: 2 },
  files,
}
const signal = new AbortController().signal
const rssFingerprint=process.resourceUsage().maxRSS
await pack(result, m, [source, tail], signal, () => {})
const rssPack=process.resourceUsage().maxRSS
assert.deepEqual(await inspect(result, signal), m)
console.log(
  JSON.stringify({
    payloadBytes: m.oxum.bytes,
    zipBytes: fs.statSync(result).size,
    maxRSSKiB: process.resourceUsage().maxRSS,
    rssFingerprint, rssPack, heapLimitMiB: 128,
  }),
)
