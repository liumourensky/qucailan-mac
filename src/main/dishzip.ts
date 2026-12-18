import fs, { promises as io } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import yauzl from 'yauzl'
import { safeName } from '../shared/rules.ts'
import { clean } from '../shared/studio.ts'
export class DishError extends Error {}
export function guard(ok: unknown, msg = '送菜包损坏或文件不安全'): asserts ok {
  if (!ok) throw new DishError(msg)
}
export function leaf(name: string, n = 1) {
  const v = safeName(clean(name), n)
  guard(v.length > 0 && !/[\\/:*?"<>|\x00-\x1f]/.test(v) && !/[. ]$/.test(v))
  return v
}
export function relative(name: string) {
  const parts = name.split('/')
  guard(
    name.length <= 200 &&
      parts.length <= 7 &&
      parts.every((p) => !!p && p !== '.' && p !== '..' && p === leaf(p)),
  )
  return name
}
export const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
export type Meter = (n: number) => void
// Consumers finish processing a block before advancing. Never retain the shared slab.
async function* blocks(file: string, signal?: AbortSignal, offset = 0, length?: number) {
  const input = await io.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const stat = await input.stat()
    guard(stat.isFile())
    let left = length ?? stat.size
    guard(Number.isSafeInteger(offset + left) && offset >= 0 && left >= 0 && offset + left <= stat.size)
    const slab = Buffer.allocUnsafe(Math.min(1024 * 1024, left))
    while (left > 0) {
      signal?.throwIfAborted()
      const {bytesRead} = await input.read(slab,0,Math.min(left,slab.length),offset)
      guard(bytesRead > 0, '文件在读取时被截断')
      left -= bytesRead
      offset += bytesRead
      yield slab.subarray(0,bytesRead)
    }
    if (length === undefined) guard((await input.stat()).size === stat.size,'读取时文件大小改变')
  } finally { await input.close() }
}
async function memberStart(file:string, entry:yauzl.Entry){
  const pos=entry.relativeOffsetOfLocalHeader
  const handle=await io.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  try {
    const header=Buffer.alloc(30)
    guard(Number.isSafeInteger(pos)&&pos>=0&&(await handle.read(header,0,30,pos)).bytesRead===30)
    guard(header.readUInt32LE(0)===0x04034b50 && header.readUInt16LE(8)===0 && header.readUInt16LE(6)===entry.generalPurposeBitFlag)
    const n=header.readUInt16LE(26),extra=header.readUInt16LE(28)
    const name=Buffer.alloc(n)
    guard((await handle.read(name,0,n,pos+30)).bytesRead===n&&name.equals(Buffer.from(entry.fileName)))
    guard(entry.compressedSize===entry.uncompressedSize)
    return pos+30+n+extra
  } finally {await handle.close()}
}
export async function fingerprint(file: string, signal?: AbortSignal, meter?: Meter) {
  const st = await io.lstat(file)
  guard(st.isFile() && !st.isSymbolicLink() && st.size > 0, '素材缺失、为空或为链接')
  const h = createHash('sha256')
  let bytes = 0
  for await (const b of blocks(file,signal)) {
    h.update(b)
    bytes += b.length
    meter?.(b.length)
  }
  guard(bytes === st.size, '文件已变化，请重新预检')
  return { sha256: h.digest('hex'), bytes }
}
export type Part = { path: string; bytes: number; sha256: string; original: boolean; [k: string]: any }
export type Manifest = {
  format: string
  version: number
  batch: string
  topic: string
  note: string
  includesOriginals: boolean
  oxum: { count: number; bytes: number }
  files: Part[]
}
export function metadata(m: Manifest) {
  const body = Buffer.from(JSON.stringify(m, null, 2) + '\n')
  guard(body.length <= 8 * 1024 ** 2, '清单过大，请分批导出')
  const sums = Buffer.from(
    [digest(body) + '  delivery-manifest.json', ...m.files.map((x) => x.sha256 + '  payload/' + x.path)].join(
      '\n',
    ) + '\n',
  )
  return { body, sums }
}
// STORE, UTF-8 and data descriptors. Carry only directory headers in memory.
export async function pack(
  dest: string,
  m: Manifest,
  sources: string[],
  signal: AbortSignal,
  meter: Meter,
  opened?: (path: string) => void,
) {
  const { body, sums } = metadata(m)
  const file = await io.open(dest, 'wx')
  let offset = 0
  const write = async (b: Buffer) => {
    signal.throwIfAborted()
    let i = 0
    while (i < b.length) {
      const r = await file.write(b, i, b.length - i)
      guard(r.bytesWritten)
      i += r.bytesWritten
      offset += r.bytesWritten
    }
  }
  const central: Buffer[] = []
  const max = 0xffffffff
  const extra = (nums: number[]) => {
    if (!nums.length) return Buffer.alloc(0)
    const a = Buffer.alloc(4 + nums.length * 8)
    a.writeUInt16LE(1)
    a.writeUInt16LE(a.length - 4, 2)
    nums.forEach((v, i) => a.writeBigUInt64LE(BigInt(v), 4 + i * 8))
    return a
  }
  async function add(name: string, data: string | Buffer, size: number, sha: string) {
    const start = offset,
      large = size >= max,
      n = Buffer.from(name),
      e = extra(large ? [size, size] : []),
      h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50)
    h.writeUInt16LE(large ? 45 : 20, 4)
    h.writeUInt16LE(0x808, 6)
    h.writeUInt16LE(33, 12)
    if (large) h.fill(255, 18, 26)
    h.writeUInt16LE(n.length, 26)
    h.writeUInt16LE(e.length, 28)
    await write(Buffer.concat([h, n, e]))
    let crc = 0,
      total = 0
    const hash = createHash('sha256')
    for await (const b of typeof data === 'string'
      ? blocks(data,signal)
      : [data]) {
      crc = crc32(b, crc)
      total += b.length
      hash.update(b)
      await write(b)
      meter(b.length)
    }
    guard(total === size && hash.digest('hex') === sha, '源文件发生变化，已停止打包')
    const d = Buffer.alloc(large ? 24 : 16)
    d.writeUInt32LE(0x08074b50)
    d.writeUInt32LE(crc, 4)
    for (const p of large ? [8, 16] : [8, 12]) {
      if (large) d.writeBigUInt64LE(BigInt(size), p)
      else d.writeUInt32LE(size, p)
    }
    await write(d)
    const info = extra([...(large ? [size, size] : []), ...(start >= max ? [start] : [])])
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50)
    c.writeUInt16LE(45, 4)
    h.copy(c, 6, 4, 30)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(Math.min(size, max), 20)
    c.writeUInt32LE(Math.min(size, max), 24)
    c.writeUInt16LE(info.length, 30)
    c.writeUInt32LE(Math.min(start, max), 42)
    central.push(Buffer.concat([c, n, info]))
  }
  try {
    opened?.(dest)
    await add('delivery-manifest.json', body, body.length, digest(body))
    await add('SHA256SUMS.txt', sums, sums.length, digest(sums))
    for (const [i, x] of m.files.entries())
      await add('payload/' + relative(x.path), sources[i], x.bytes, x.sha256)
    const begin = offset
    for (const b of central) await write(b)
    const len = offset - begin,
      count = central.length
    if (begin >= max || len >= max || count >= 65535) {
      const z = Buffer.alloc(76)
      z.writeUInt32LE(0x06064b50)
      z.writeBigUInt64LE(44n, 4)
      z.writeUInt16LE(45, 12)
      z.writeUInt16LE(45, 14)
      ;[count, count, len, begin].forEach((v, i) => z.writeBigUInt64LE(BigInt(v), 24 + i * 8))
      z.writeUInt32LE(0x07064b50, 56)
      z.writeBigUInt64LE(BigInt(offset), 64)
      z.writeUInt32LE(1, 72)
      await write(z)
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50)
    end.writeUInt16LE(Math.min(65535, count), 8)
    end.writeUInt16LE(Math.min(65535, count), 10)
    end.writeUInt32LE(Math.min(len, max), 12)
    end.writeUInt32LE(Math.min(begin, max), 16)
    await write(end)
    await file.sync()
  } finally {
    await file.close()
  }
}
export async function inspect(
  file: string,
  signal: AbortSignal,
  extract?: string,
  meter?: Meter,
  opened?: (path: string) => void,
) {
  const z = await new Promise<yauzl.ZipFile>((ok, no) =>
    yauzl.open(
      file,
      { lazyEntries: true, strictFileNames: true, autoClose: false, validateEntrySizes: true },
      (e, x) => (e ? no(e) : ok(x!)),
    ),
  )
  try {
    guard(z.entryCount > 2 && z.entryCount <= 1002)
    let m: Manifest | undefined,
      idx = 0
    const seen = new Set<string>()
    const next = () =>
      new Promise<yauzl.Entry | null>((ok, no) => {
        const done = (e?: Error, x?: yauzl.Entry) => {
          z.off('entry', entry)
          z.off('error', err)
          z.off('end', end)
          e ? no(e) : ok(x || null)
        }
        const entry = (x: yauzl.Entry) => done(undefined, x),
          err = (e: Error) => done(e),
          end = () => done()
        z.once('entry', entry).once('error', err).once('end', end)
        z.readEntry()
      })
    while (true) {
      signal.throwIfAborted()
      const x = await next()
      if (!x) break
      const n = x.fileName
      guard(
        !x.isEncrypted() &&
          x.compressionMethod === 0 &&
          [0,0x8000].includes((x.externalFileAttributes >>> 16) & 0xf000) &&
          !seen.has(n.normalize('NFC').toLowerCase()),
      )
      seen.add(n.normalize('NFC').toLowerCase())
      const part: Part | undefined = idx >= 2 ? m?.files[idx - 2] : undefined
      guard(
        n ===
          (idx === 0
            ? 'delivery-manifest.json'
            : idx === 1
              ? 'SHA256SUMS.txt'
              : 'payload/' + relative(part?.path || '')),
      )
      guard(
        part
          ? Number.isSafeInteger(part.bytes) && part.bytes > 0 && part.bytes === x.uncompressedSize
          : x.uncompressedSize <= 8 * 1024 ** 2,
      )
      const start=await memberStart(file,x)
      const reader=blocks(file,signal,start,x.uncompressedSize)
      const hash = createHash('sha256'),
        chunks: Buffer[] = []
      let crc = 0,
        total = 0
      const dst = extract && part ? await io.open(path.join(extract, String(idx - 2)), 'wx') : null
      try {
        if (dst) opened?.(path.join(extract!, String(idx - 2)))
        for await (const b of reader) {
          signal.throwIfAborted()
          crc = crc32(b, crc)
          total += b.length
          hash.update(b)
          meter?.(b.length)
          if (!part) chunks.push(Buffer.from(b))
          if (dst) await dst.writeFile(b)
        }
        if (dst) await dst.sync()
      } finally {
        await dst?.close()
      }
      guard(total === x.uncompressedSize && crc === x.crc32, '送菜包 CRC 校验失败')
      if (idx === 0) {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Manifest
        guard(
          v.format === 'skdish' &&
            v.version === 1 &&
            /^[0-9a-f-]{36}$/.test(v.batch) &&
            typeof v.topic === 'string' &&
            v.topic === leaf(v.topic) &&
            typeof v.note === 'string' &&
            v.note.length <= 1200 &&
            typeof v.includesOriginals === 'boolean' &&
            Array.isArray(v.files) &&
            v.files.length === z.entryCount - 2 &&
            v.includesOriginals === v.files.some((p) => p.original),
        )
        guard(
          v.oxum.count === v.files.length &&
            v.oxum.bytes === v.files.reduce((t, p) => t + p.bytes, 0) &&
            Number.isSafeInteger(v.oxum.bytes),
        )
        for (const p of v.files) {
          guard(
            !('src' in p || 'action' in p || 'prior' in p || Object.hasOwn(p, '__proto__')) &&
              typeof p.path === 'string' &&
              typeof p.sha256 === 'string' &&
              Number.isSafeInteger(p.bytes) &&
              p.bytes > 0 &&
              (!p.path.startsWith('originals/') || p.original) &&
              typeof p.original === 'boolean' &&
              /^[a-f0-9]{64}$/.test(p.sha256) &&
              /^(?:originals\/)?(?:docs|images|audios|videos)\/(?:[a-z0-9-]+\/(?:images\/)?)?[^/]+\.(?:pdf|docx?|pptx?|xlsx?|png|jpe?g|webp|gif|bmp|tiff?|md|txt|srt|vtt|ass|rtf|wps|mp4|mkv|mov|avi|wmv|webm|m4v|mp3|wav|aac|ogg|flac|m4a|zip|avif|opus|ts)$/i.test(
                relative(p.path),
              ),
          )
        }
        guard(Buffer.concat(chunks).equals(metadata(v).body))
        m = v
      } else if (idx === 1) guard(Buffer.concat(chunks).equals(metadata(m!).sums), '清单校验失败')
      else guard(hash.digest('hex') === part!.sha256, '载荷 SHA-256 不一致')
      idx++
    }
    guard(m && idx === z.entryCount)
    return m
  } finally {
    z.close()
  }
}
