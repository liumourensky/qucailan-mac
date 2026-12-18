import { promises as io } from 'node:fs'
import path from 'node:path'
import { http } from '../shared/rules'
import type { Source } from './downloads'
import { ordinary } from './storage'

// Only clear, finite transport-stream or fMP4 programmes. No keys or live polling.
export async function clearHLS(
  src: Source,
  dir: string,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
) {
  const base = new URL(src.url)
  function resolve(s: string, root: string) {
    const u = new URL(s, root)
    if (u.origin !== base.origin) throw Error('分片跨站，请使用已配置的外部下载器')
    return http(u.href)
  }
  async function request(url: string, limit: number) {
    const res = await src.session.fetch(url, {
      credentials: 'include',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      headers: { 'User-Agent': src.ua },
      ...(src.ref ? { referrer: src.ref } : {}),
    })
    if (!res.ok || !res.body || /text\/html/i.test(res.headers.get('content-type') || ''))
      throw Error('流媒体请求失败 HTTP ' + res.status)
    const reader = res.body.getReader(),
      parts = []
    let size = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) throw Error('单个分片过大')
        parts.push(Buffer.from(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    if (!size) throw Error('收到空分片')
    return Buffer.concat(parts)
  }
  let url = src.url,
    lines: string[] = []
  for (let depth = 0; depth < 3; depth++) {
    const md = (await request(url, 2 * 1024 * 1024)).toString('utf8').trim()
    if (!md.startsWith('#EXTM3U')) throw Error('链接未返回 M3U8 清单')
    if (/#EXT-X-(?:KEY|SESSION-KEY|BYTERANGE|DISCONTINUITY|I-FRAMES-ONLY)|#EXT-X-MEDIA:.*TYPE=AUDIO/i.test(md))
      throw Error('不支持加密、分离音轨或复杂分片清单')
    lines = md
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const versions = lines
      .map((l, i) => ({ index: i, rate: Number(l.match(/\bBANDWIDTH=(\d+)/)?.[1] || 0) }))
      .filter((x) => lines[x.index].startsWith('#EXT-X-STREAM-INF:'))
      .sort((a, b) => b.rate - a.rate)
    if (!versions.length) break
    url = resolve(lines[versions[0].index + 1], url)
  }
  if (!lines.includes('#EXT-X-ENDLIST')) throw Error('当前仅支持点播清单')
  const init = lines.filter((l) => l.startsWith('#EXT-X-MAP'))
  if (init.length > 1 || init.some((l) => l.includes('BYTERANGE'))) throw Error('不支持多初始化段或字节范围')
  const segments = lines.filter((l) => !l.startsWith('#')).map((l) => resolve(l, url))
  if (!segments.length || segments.length > 6000) throw Error('分片数量异常')
  if (init.length) {
    const uri = init[0].match(/URI="([^"]+)"/)?.[1]
    if (!uri) throw Error('缺少初始化片段')
    segments.unshift(resolve(uri, url))
  }
  const out = path.join(dir, init.length ? 'item.mp4' : 'item.ts')
  const stream = await io.open(out, 'wx')
  try {
    for (let i = 0; i < segments.length; i += 4) {
      signal.throwIfAborted()
      const results = await Promise.allSettled(
        segments.slice(i, i + 4).map((s) => request(s, 32 * 1024 * 1024)),
      )
      for (const [offset, r] of results.entries()) {
        if (r.status === 'rejected') throw r.reason
        if (!init.length && (r.value.length % 188 !== 0 || r.value[0] !== 71))
          throw Error('非 MPEG-TS 分片，未合并')
        await stream.writeFile(r.value)
        progress(i + offset + 1, segments.length)
      }
    }
    await stream.sync()
  } finally {
    await stream.close()
  }
  ordinary(out)
}
