import { open, type ZipFile, type Entry } from 'yauzl'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { crc32 } from 'node:zlib'
import { createWriteStream } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { safeName, strictLeaf } from '../shared/rules.ts'
export async function unpackDocuments(zipPath: string, target: string, signal: AbortSignal) {
  const zip = await new Promise<ZipFile>((resolve, reject) =>
    open(
      zipPath,
      {
        lazyEntries: true,
        strictFileNames: true,
        autoClose: false,
        validateEntrySizes: true,
        decodeStrings: false,
      },
      (err, file) => (err ? reject(err) : resolve(file!)),
    ),
  )
  let bytes = 0
  const files: { path: string; name: string }[] = []
  try {
    if (zip.entryCount > 500) throw Error('ZIP 条目数超过 500')
    await new Promise<void>((resolve, reject) => {
      zip.once('end', resolve)
      zip.on('error', reject)
      zip.on('entry', async (entry: Entry) => {
        try {
          signal.throwIfAborted()
          const name = new TextDecoder(entry.generalPurposeBitFlag & 2048 ? 'utf-8' : 'gb18030', {
            fatal: true,
          }).decode(entry.fileName as unknown as Uint8Array)
          const segments = name.replace(/\/$/, '').split('/')
          if (
            name.length > 400 ||
            segments.length > 12 ||
            segments.some((s) => !s || s === '.' || s === '..' || /[:\\\0]|%(?:2e|2f|5c|25)/i.test(s)) ||
            ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000 ||
            entry.isEncrypted()
          )
            throw Error('ZIP 路径不安全或条目已加密')
          if (/\.(pdf|docx?|pptx?|xlsx?|rtf|wps|txt|md)$/i.test(name) && !name.includes('__MACOSX/')) {
            bytes += entry.uncompressedSize
            if (
              !entry.uncompressedSize ||
              bytes > 512 * 1024 * 1024 ||
              entry.uncompressedSize > 128 * 1024 * 1024 ||
              entry.uncompressedSize > Math.max(1000000, entry.compressedSize * 350)
            )
              throw Error('ZIP 文档大小或压缩比异常')
            const dest = path.join(target, randomUUID() + '.part')
            const stream = await new Promise<NodeJS.ReadableStream>((ok, bad) =>
              zip.openReadStream(entry, (e, r) => (e ? bad(e) : ok(r!))),
            )
            let crc = 0
            await pipeline(
              stream,
              new Transform({
                transform(chunk, _, next) {
                  crc = crc32(chunk, crc)
                  next(null, chunk)
                },
              }),
              createWriteStream(dest, { flags: 'wx' }),
              { signal },
            )
            if (crc !== entry.crc32) throw Error('文档 CRC 校验失败')
            files.push({ path: dest, name: strictLeaf(safeName(segments.at(-1)!)) })
          }
          zip.readEntry()
        } catch (e) {
          reject(e)
        }
      })
      zip.readEntry()
    })
    return files
  } finally {
    zip.close()
  }
}
