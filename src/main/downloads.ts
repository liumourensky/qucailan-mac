import { mediaArgs, biliPage, courseName, type MediaOptions } from '../shared/sites'
import { verifyVideo } from './channels'
import { unpackDocuments } from './archive'
import { app } from 'electron'
import { cookieText } from '../shared/cookies'
import { clearHLS } from './hls'
import { net, type Session } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import fs, { promises as io } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { engine, extension, kindOf, identify, http, originInfo, safeName, basename } from '../shared/rules'
import type { Job, Engine, Kind } from '../shared/model'
import { Store, ordinary, syncFile, directory } from './storage'

export interface Source {
  session: Session
  url: string
  ref: string
  title: string
  ua: string
  name?: string
  special?: 'original' | 'part' | 'course'
  options?: MediaOptions
  unzip?: boolean
  creator?: boolean
  native?: Electron.DownloadItem
  kind?: Kind
}
interface Task {
  job: Job
  src: Source
  dir: string
  abort: AbortController
  running?: Promise<void>
  etag?: string
  pause?: boolean
  clip?: Article
}
export interface Article {
  title: string
  author: string
  date: string
  md: string
  sources: string[]
  token: string
}
const bin = app.isPackaged
  ? path.join(process.resourcesPath, 'bin')
  : path.resolve(__dirname, '../resources/bin')
export const ff = path.join(bin, 'ffmpeg')
export const ffprobe = path.join(bin, 'ffprobe')
export const external = [ff, ffprobe].every(p => fs.existsSync(p) && fs.lstatSync(p).isFile())
const tools = {external, yt: false, hls: true}
function header(res: Electron.IncomingMessage, key: string) {
  return String(res.headers[key] || '').split(',')[0]
}
async function direct(
  src: Source,
  dest: string,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
  task?: Task,
) {
  signal.throwIfAborted()
  const offset = task?.etag && fs.existsSync(dest) ? fs.statSync(dest).size : 0
  const req = net.request({
    url: http(src.url),
    session: src.session,
    useSessionCookies: true,
    redirect: 'follow',
  })
  req.setHeader('User-Agent', src.ua)
  req.setHeader('Accept-Encoding', 'identity')
  if (src.ref) req.setHeader('Referer', http(src.ref))
  if (offset) {
    req.setHeader('Range', 'bytes=' + offset + '-')
    req.setHeader('If-Range', task!.etag!)
  }
  const stop = () => req.abort()
  const timeout = setTimeout(stop, 45000)
  signal.addEventListener('abort', stop, { once: true })
  try {
    const response = await new Promise<Electron.IncomingMessage>((resolve, reject) => {
      req.once('error', reject)
      req.once('abort', () => reject(Error('已取消')))
      req.once('response', resolve)
      req.end()
    })
    clearTimeout(timeout)
    if (![200, 206].includes(response.statusCode)) throw Error('资源返回 HTTP ' + response.statusCode)
    const range = header(response, 'content-range'),
      partial = response.statusCode === 206
    if (partial && !range.startsWith('bytes ' + offset + '-')) throw Error('分段位置不一致，请重新下载')
    const type = header(response, 'content-type')
    const info = identify(src.url, type, header(response, 'content-disposition'))
    if (!info || info.kind === 'stream' || (!task && info.kind !== 'image'))
      throw Error('收到的格式不符合预期，请确认登录或更换下载方式')
    if (src.special === 'original' && info.kind !== 'image') throw Error('原始链接未返回图片')
    if (task) task.etag = header(response, 'etag') || header(response, 'last-modified')
    let done = partial ? offset : 0
    const total = Number(range.split('/')[1]) || Number(header(response, 'content-length')) + done || 0
    const meter = new Transform({
      transform(part, _, next) {
        done += part.length
        if (!task && done > 32 * 1024 * 1024) return next(Error('插图超过 32 MB'))
        progress(done, total)
        next(null, part)
      },
    })
    await pipeline(
      response as unknown as import('node:stream').Readable,
      meter,
      fs.createWriteStream(dest, { flags: partial && offset ? 'a' : 'w' }),
      { signal },
    )
    if (total && done !== total) throw Error('资源长度不完整')
    ordinary(dest)
    return info
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', stop)
    req.abort()
  }
}
async function clipArticle(t: Task, store: Store, update: () => void) {
  const {
      src,
      dir,
      job,
      abort: { signal },
    } = t,
    a = t.clip!
  if (!a.md.trim()) throw Error('未找到可剪藏的正文')
  if (a.sources.length > 160) throw Error('正文插图过多，建议分段摘录')
  let md = a.md
  const folder = directory(path.join(dir, 'images'))
  job.total = a.sources.length
  job.done = 0
  let next = 0
  const work = async () => {
    while (next < a.sources.length) {
      const i = next++,
        raw = a.sources[i],
        temp = path.join(dir, 'img' + i + '.part')
      signal.throwIfAborted()
      let ext = ''
      const inline = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/i.exec(raw)
      if (inline) {
        ext = inline[1].toLowerCase()
        await io.writeFile(temp, Buffer.from(inline[2], 'base64'))
      } else ext = (await direct({ ...src, url: http(raw) }, temp, signal, () => {})).ext
      ordinary(temp)
      syncFile(temp)
      const filename = 'img-' + (i + 1) + '.' + ext
      await io.rename(temp, path.join(folder, filename))
      md = md.replaceAll('QCX' + a.token + 'i' + i + 'END', 'images/' + filename)
      job.done++
      update()
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(4, a.sources.length) }, work))
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) throw Error('插图未完整下载，未保存残缺正文。' + failed.reason.message)
  signal.throwIfAborted()
  const metadata = [a.author, a.date, originInfo(src.url)].filter(Boolean).join(' · ')
  const dest = path.join(dir, 'article.md')
  await io.writeFile(dest, '# ' + a.title + '\n\n' + metadata + '\n\n' + md + '\n')
  return store.commit(dest, job.name, src.url, a.title, folder)
}
export class Queue {
  tasks = new Map<string, Task>()
  tools = tools
  closing = false
  constructor(
    private store: Store,
    private update: () => void,
    private finished: (id: string) => void,
  ) {}
  adopt(src: Source, item: Electron.DownloadItem, name: string, unzip: boolean) {
    if (this.closing) return false
    const dir = this.store.scratch(),
      file = path.join(dir, 'transfer.part')
    item.setSavePath(file)
    const job: Job = {
      id: randomUUID(),
      name,
      state: '下载中',
      engine: 'direct',
      done: 0,
      total: item.getTotalBytes(),
      error: '',
    }
    src.native = item
    const t: Task = { job, src, dir, abort: new AbortController() }
    this.tasks.set(job.id, t)
    const signal = t.abort.signal
    const stop = () => {
      try {
        item.cancel()
      } catch {}
    }
    signal.addEventListener('abort', stop, { once: true })
    t.running = new Promise<void>((resolve) => {
      item.on('updated', () => {
        job.done = item.getReceivedBytes()
        this.update()
      })
      item.once('done', async (_, state) => {
        signal.removeEventListener('abort', stop)
        try {
          if (state !== 'completed') throw Error('网页下载未完成，请返回来源页面重新下载')
          signal.throwIfAborted()
          const extracted = unzip && extension(name) === 'zip' ? await unpackDocuments(file, dir, signal) : []
          signal.throwIfAborted()
          if (src.creator) await verifyVideo(ffprobe, file, signal)
          signal.throwIfAborted()
          const id = await this.store.commit(file, name, src.url, src.title)
          for (const doc of extracted) await this.store.commit(doc.path, doc.name, src.url, src.title)
          job.state = '完成'
          this.finished(id)
        } catch (e: any) {
          job.state = signal.aborted ? '已取消' : '失败'
          job.error = signal.aborted ? '' : '下载或文档校验失败，请从网页重试'
        } finally {
          await io.rm(dir, { force: true, recursive: true, maxRetries: 4 }).catch(() => {})
          src.url = ''
          src.ref = ''
          t.running = undefined
          this.update()
          this.pump()
          resolve()
        }
      })
    })
    this.update()
    return true
  }
  list() {
    return Array.from(this.tasks.values(), (t) => t.job).reverse()
  }
  add(src: Source, mode: Engine | 'auto' = 'auto', clip?: Article) {
    if (this.closing) return
    src.url = http(src.url)
    let route: Engine = clip ? 'direct' : engine(src.url, mode, src.kind)
    if (!clip && biliPage(src.url)) route = 'yt-dlp'
    if (route === 'N_m3u8DL-RE' && extension(basename(src.url)) === 'mpd' && mode === 'auto') route = 'yt-dlp'
    if (route === 'N_m3u8DL-RE' && !tools.external)
      route = extension(basename(src.url)) === 'mpd' ? 'yt-dlp' : 'HLS'
    if (
      Array.from(this.tasks.values()).some(
        (t) =>
          t.src.session === src.session &&
          t.src.url === src.url &&
          !!clip === !!t.clip &&
          ['等待', '下载中', '暂停'].includes(t.job.state),
      )
    )
      return
    const name = clip
      ? safeName((clip.title || '网页剪藏').slice(0, 128) + '.md')
      : src.name || identify(src.url)?.name || safeName(basename(src.url) || src.title || '网页视频')
    const job: Job = { id: randomUUID(), name, state: '等待', engine: route, done: 0, total: 0, error: '' }
    this.tasks.set(job.id, { job, src, clip, dir: this.store.scratch(), abort: new AbortController() })
    this.pump()
  }
  private pump() {
    if (this.closing) return
    let busy = Array.from(this.tasks.values()).filter((t) => t.running).length
    for (const task of this.tasks.values()) {
      if (busy >= 3) break
      if (task.running || task.job.state !== '等待') continue
      busy++
      task.job.state = '下载中'
      task.running = this.execute(task).finally(() => {
        task.running = undefined
        this.pump()
      })
    }
    this.update()
  }
  private async execute(t: Task) {
    const {
      src,
      dir,
      job,
      abort: { signal },
    } = t
    const progress = (done: number, total: number) => {
      job.done = done
      job.total = total
      this.update()
    }
    try {
      let result = ''
      if (t.clip) result = await clipArticle(t, this.store, this.update)
      else if (job.engine === 'direct') {
        const temp = path.join(dir, 'source.part')
        const info = await direct(src, temp, signal, progress, t)
        signal.throwIfAborted()
        job.name =
          src.special === 'original' || src.special === 'course'
            ? courseName(
                src.special === 'course' ? src.title : (src.name || '高清原图').replace(/\.[^.]+$/, ''),
                info.ext,
              )
            : info.name
        if (src.creator) {
          if (info.kind !== 'video') throw Error('未收到视频')
          await verifyVideo(ffprobe, temp, signal)
          signal.throwIfAborted()
          job.name = courseName('视频号_' + src.title, info.ext)
        }
        result = await this.store.commit(temp, job.name, src.url, src.title)
      } else {
        if (job.engine === 'HLS' || (job.engine === 'N_m3u8DL-RE' && extension(basename(src.url)) === 'm3u8'))
          await clearHLS(src, dir, signal, progress)
        else throw Error('请使用网站授权下载或直接媒体链接')
        signal.throwIfAborted()
        const files = (await io.readdir(dir)).filter(
          (n) => /^item[. _-]/.test(n) && kindOf(extension(n)) && kindOf(extension(n)) !== 'stream',
        )
        if (!files.length) throw Error('下载器没有输出可用的音视频')
        for (const n of files) {
          const file = path.join(dir, n),
            name =
              src.special === 'course'
                ? courseName(src.title, extension(n))
                : safeName(
                    (src.special === 'part' && src.name
                      ? path.parse(src.name).name
                      : src.title || path.parse(job.name).name || '视频') + n.slice(4),
                  )
          job.name = name
          progress(ordinary(file), ordinary(file))
          result = await this.store.commit(file, name, src.url, src.title)
        }
      }
      job.state = '完成'
      this.finished(result)
    } catch (e: any) {
      job.state = signal.aborted ? (t.pause ? '暂停' : '已取消') : '失败'
      job.error = signal.aborted
        ? ''
        : (e.message || '下载失败').replace(/https?:\/\/\S+|[A-Z]:\\.+/gi, '[已隐藏]').slice(0, 130)
    } finally {
      if (job.state !== '暂停')
        await io.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {
          job.error = '暂存目录将在下次启动时清理'
        })
      if (['完成', '已取消'].includes(job.state)) {
        t.clip = undefined
        src.ref = ''
        src.url = ''
      }
    }
  }
  async control(id: string, action: string) {
    const t = this.tasks.get(id)
    if (!t) return
    if (action === 'clear' && !t.running && !['等待', '暂停'].includes(t.job.state)) this.tasks.delete(id)
    if (t.src.native && action === 'pause' && t.running) {
      t.src.native.pause()
      t.job.state = '暂停'
      this.update()
      return
    }
    if (t.src.native && action === 'retry') {
      if (t.running && t.job.state === '暂停') {
        t.src.native.resume()
        t.job.state = '下载中'
        this.update()
        return
      }
      throw Error('请在原网页重新点击下载')
    }
    if (action === 'retry' && !t.running && ['失败', '暂停'].includes(t.job.state)) {
      if (t.job.state === '失败') {
        t.dir = this.store.scratch()
        t.etag = undefined
      }
      t.abort = new AbortController()
      t.pause = false
      t.job.error = ''
      t.job.state = '等待'
      this.pump()
    }
    if (['pause', 'cancel'].includes(action) && ['下载中', '等待', '暂停'].includes(t.job.state)) {
      t.pause = action === 'pause'
      if (t.running) {
        t.abort.abort()
        await t.running
      } else {
        t.job.state = t.pause ? '暂停' : '已取消'
        if (!t.pause) await io.rm(t.dir, { force: true, recursive: true })
      }
    }
    this.update()
  }
  async close() {
    this.closing = true
    await Promise.allSettled(
      Array.from(this.tasks.values(), async (t) => {
        t.pause = false
        t.abort.abort()
        await t.running
        await io.rm(t.dir, { force: true, recursive: true, maxRetries: 5 })
      }),
    )
  }
}
