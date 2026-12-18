import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Store } from './storage.ts'
import { safeName } from '../shared/rules.ts'
import { lstatSync, mkdirSync } from 'node:fs'
const probe = promisify(execFile)
export async function verifyVideo(exe: string, file: string, signal: AbortSignal) {
  const r = await probe(
    exe,
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      'mov,matroska,webm',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width',
      '-of',
      'json',
      file,
    ],
    { timeout: 15000, windowsHide: true, signal },
  )
  if (!JSON.parse(r.stdout).streams?.[0]?.width) throw Error('视频号文件缺少可读取的视频轨')
}
// Only watch the app's own staging folder. No proxy, client process, certificate or system state is touched.
export class ChannelInbox {
  private token?: AbortController
  private timer?: NodeJS.Timeout
  private active?: Promise<void>
  private seen = new Map<string, string>()
  private size = new Map<string, string>()
  count = 0
  private store: Store
  private ffprobe: string
  private update: () => void
  private tell: (text: string) => void
  constructor(store: Store, ffprobe: string, update: () => void, tell: (text: string) => void) {
    this.store = store
    this.ffprobe = ffprobe
    this.update = update
    this.tell = tell
  }
  get enabled() {
    return Boolean(this.token)
  }
  folder() {
    const dir = path.join(this.store.root, '视频号_授权导入')
    mkdirSync(dir, { recursive: true })
    const st = lstatSync(dir)
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error('不支持链接目录')
    return dir
  }
  async start() {
    if (this.token) return
    const token = (this.token = new AbortController())
    this.count = 0
    this.seen.clear()
    this.size.clear()
    try {
      for (const name of await fs.readdir(this.folder())) this.seen.set(name, 'existing')
      if (this.token !== token) return
      this.timer = setInterval(() => {
        if (this.active || token.signal.aborted) return
        this.active = this.poll(token.signal)
          .catch(() => {
            if (!token.signal.aborted) this.tell('请检查视频号导入目录和视频完整性')
          })
          .finally(() => {
            this.active = undefined
          })
      }, 1100)
    } catch (e) {
      this.token = undefined
      throw e
    }
  }
  private async poll(signal: AbortSignal) {
    const dir = this.folder()
    for (const name of await fs.readdir(dir)) {
      if (signal.aborted) return
      if (!/\.(mp4|mov|m4v|webm)$/i.test(name) || this.seen.has(name)) continue
      const p = path.join(dir, name),
        st = await fs.lstat(p)
      if (!st.isFile() || st.isSymbolicLink() || !st.size) continue
      const stamp = st.size + ':' + st.mtimeMs
      if (this.size.get(name) !== stamp) {
        this.size.set(name, stamp)
        continue
      }
      const temp = this.store.scratch()
      try {
        const out = path.join(temp, 'in.' + name.split('.').pop())
        await fs.copyFile(p, out)
        const after = await fs.lstat(p)
        if (after.size !== st.size || st.mtimeMs !== after.mtimeMs) continue
        await verifyVideo(this.ffprobe, out, signal)
        signal.throwIfAborted()
        await this.store.commit(out, safeName(name), '', '视频号 · 授权导入')
        this.seen.set(name, stamp)
        this.count++
        this.tell('视频号素材已收入菜篮')
        this.update()
      } catch {
        if (!signal.aborted) {
          this.seen.set(name, stamp)
          this.tell('视频未能读取，请检查文件后换名重试')
        }
      } finally {
        await fs.rm(temp, { force: true, recursive: true, maxRetries: 4 })
      }
    }
  }
  async stop() {
    this.token?.abort()
    this.token = undefined
    clearInterval(this.timer)
    await this.active
  }
}
