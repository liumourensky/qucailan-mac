import {validateDocument} from './validate.ts'
import fs, { promises as io } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  compensate,
  publishExclusive,
  diskHash,
  exists,
  fileIdentity,
  lessonState,
  resolve,
  type Journal,
} from './compensate.ts'
import { lock, rootFile, readLock, review, quarantine, releasePrevious, type LockReview } from './dishlock.ts'
import {
  guard,
  DishError,
  relative,
  leaf,
  metadata,
  digest,
  inspect,
  fingerprint,
  pack,
  type Manifest,
  type Part,
} from './dishzip.ts'
import { receiver, checkDir } from './receiver.ts'
import { clean } from '../shared/studio.ts'
import type { Store } from './storage'
type Request = {
  ids: string[]
  channel: 'live' | 'folder' | 'zip'
  topic: string
  policy: 'rename' | 'skip' | 'overwrite'
  note: string
  originals: boolean
  existing?: boolean
  ticket?: string
}
type Source = Part & { src: string; action?: string; prior?: string }
type Plan = {
  id: string
  base: string
  input: string
  runtime: string
  request: Request
  entries: Source[]
  files: Source[]
  matches: Map<string, string>
  manifest: Manifest
  filename: string
  output: string
  free: number
  needed: number
  seal: string
  newLesson: boolean
  existingZip: string
  importHash: string
}
const key = (x: string) => x.normalize('NFC').toLowerCase()
const cat = (k: string) =>
  k === 'image' ? 'images' : k === 'audio' ? 'audios' : k === 'video' ? 'videos' : 'docs'
function catForPath(rel: string) {
  const ext = path.extname(rel).toLowerCase()
  if (/^\.(png|jpe?g|gif|bmp|tiff?|webp|avif)$/.test(ext)) return 'images'
  if (/^\.(mp4|webm|m4v|mov|ts|mkv|avi|wmv)$/.test(ext)) return 'videos'
  if (/^\.(mp3|aac|m4a|flac|opus|wav|ogg)$/.test(ext)) return 'audios'
  return 'docs'
}
const stable = (x: any) => digest(JSON.stringify(x))
async function stageCopy(
  src: string,
  dst: string,
  signal: AbortSignal,
  meter: (n: number) => void,
  opened: (path: string) => void,
) {
  const f = await io.open(dst, 'wx')
  try {
    opened(dst)
    for await (const b of fs.createReadStream(src, { signal, highWaterMark: 512 * 1024 })) {
      await f.writeFile(b)
      meter(b.length)
    }
    await f.sync()
  } finally {
    await f.close()
  }
}
export class Delivery {
  store: Store
  probe?: string
  authorize: (r: Request) => boolean
  controller?: AbortController
  plan?: Plan
  pending?: Promise<any>
  status = { phase: '就绪', done: 0, total: 0 }
  hook?: (phase: string, p: string) => Promise<void>
  constructor(store: Store, probe?: string, authorize: (r: Request) => boolean = () => false) {
    this.store = store
    this.probe = probe
    this.authorize = authorize
  }
  cancel() {
    this.controller?.abort()
  }
  async perform(fn: (s: AbortSignal) => Promise<any>) {
    guard(!this.controller, '正在处理另一批素材')
    this.controller = new AbortController()
    try {
      return await (this.pending = fn(this.controller.signal))
    } finally {
      this.controller = undefined
      this.pending = undefined
    }
  }
  history() {
    return this.store.pref<any[]>('dish.records', [])
  }
  record(r: any) {
    this.store.set('dish.records', [r, ...this.history().filter((x) => x.id !== r.id)].slice(0, 80))
  }
  async media(src: string, category: string, signal: AbortSignal) {
    const meta = {
      width: null as null | number,
      height: null as null | number,
      duration: null as null | number,
    }
    if (!['images', 'videos', 'audios'].includes(category)) return meta
    guard(this.probe, '缺少媒体校验工具，请先完成资源自检')
    try {
      const { stdout } = await promisify(execFile)(
        this.probe,
        [
          '-v',
          'error',
          '-protocol_whitelist',
          'file',
          '-show_entries',
          'stream=codec_type,codec_name,width,height:format=duration,format_name',
          '-of',
          'json',
          src,
        ],
        { windowsHide: true, signal, timeout: 15000, maxBuffer: 65536 },
      )
      const info = JSON.parse(stdout),
        stream = info.streams?.find(
          (s: any) => s.codec_name && s.codec_type === (category === 'audios' ? 'audio' : 'video'),
        )
      guard(stream)
      if (category !== 'audios') guard(stream.width > 0 && stream.height > 0)
      if (category === 'videos') guard(!/(?:image2|_pipe|^gif$)/.test(info.format?.format_name || ''))
      if (category === 'images') guard(/^(png|mjpeg|gif|webp|av1|bmp|tiff|apng)$/.test(stream.codec_name))
      meta.width = stream.width || null
      meta.height = stream.height || null
      meta.duration = Number(info.format?.duration) || null
      return meta
    } catch {
      signal.throwIfAborted()
      throw new DishError('媒体格式与内容不符或无法读取，请检查素材后重新预检')
    }
  }
  async sources(r: Request, signal: AbortSignal) {
    const parts: Source[] = []
    guard(Array.isArray(r.ids) && r.ids.length && r.ids.length <= 500, '请先勾选成品素材')
    const used = new Set<string>()
    const add = async (id: string, extra = false) => {
      if (used.has(id)) return
      used.add(id)
      const item = this.store.item(id),
        parent = this.store.result(id),
        orig = parent ? this.store.item(parent) : item
      guard(parent || r.originals, '所选含原件，请勾选附带原件或仅选成品')
      const src = this.store.file(id),
        folder = path.dirname(src),
        info = await fingerprint(src, signal)
      guard(info.sha256 === item.sha256 && info.bytes === item.bytes, '素材与入篮时的校验值不符')
      const images = path.join(folder, 'images'),
        has = !!exists(images)
      const attachments = this.store.pref<Record<string, string> | null>('attachments:' + id, null)
      guard(!attachments || has, '图文附件目录缺失，请还原原件后再送菜')
      const category = cat(item.kind),
        prefix = (extra ? 'originals/' : '') + category + '/' + (has ? id + '/' : '')
      let site = ''
      try {
        site = new URL(orig.source).hostname
      } catch {}
      const text =
        /\.(md|txt|srt|vtt)$/i.test(item.name) && item.bytes <= 1024 ** 2
          ? clean((await io.readFile(src, 'utf8')).slice(0, 8000))
          : ''
      if (/\.pdf$/i.test(item.name)) await validateDocument(src,item.name)
      const meta = await this.media(src, category, signal)
      const annotation = this.store.pref<any>('dish.meta:' + id, {})
      parts.push({
        ...info,
        src,
        path: prefix + leaf(item.name),
        category,
        site,
        title: clean(orig.title || orig.name).slice(0, 240),
        original: !parent,
        ...meta,
        ocr: clean(annotation.ocr || (/^识别/.test(item.name) ? text : '')),
        latex: annotation.latex || Array.from(text.matchAll(/\$([^\n$]+)\$/g), (v) => v[1]),
        subtitles: /\.(srt|vtt)$/i.test(item.name) ? text : '',
        summary: clean(annotation.summary || ''),
        description: r.note,
      })
      if (has) {
        checkDir(images)
        const names = (await io.readdir(images)).sort()
        if (attachments) guard(names.length === Object.keys(attachments).length, '插图数量已变化，请检查原件')
        for (const n of names) {
          const a = this.store.file(id, n)
          const image = await fingerprint(a, signal)
          if (attachments) guard(image.sha256 === attachments[n], '插图与入篮时不一致，请还原原图再试')
          if (this.probe) await this.media(a, 'images', signal)
          parts.push({
            src: a,
            path: prefix + 'images/' + leaf(n),
            original: !parent,
            category: 'images',
            related: id,
            ...image,
          })
        }
      }
      if (parent && r.originals) await add(parent, true)
    }
    for (const id of r.ids) await add(id)
    return parts
  }
  async preview(
    req: Request,
    base: string,
    runtime = '',
    input = '',
    signal = new AbortController().signal,
  ): Promise<Plan> {
    const r = { ...req, note: clean(req.note || '').slice(0, 1200), topic: leaf(req.topic) }
    guard(
      req.topic?.trim() &&
        ['rename', 'skip', 'overwrite'].includes(r.policy) &&
        ['live', 'zip', 'folder'].includes(r.channel),
      '请填写课题并选择投递方式',
    )
    if (r.ticket) guard(!input && this.authorize(r), 'MCP 授权已变更，请重新申请')
    this.status = { phase: '校验素材与目标', done: 0, total: 0 }
    let live
    if (r.channel === 'live') {
      live = await receiver(runtime)
      runtime = live.file
      base = live.base
    }
    base = checkDir(base)
    guard(
      (key(base) !== key(this.store.root) && !key(base).startsWith(key(this.store.root) + path.sep)) ||
        base === path.join(this.store.root, '送菜包'),
      '请勿投递到内部数据目录',
    )
    const zipped = r.channel === 'zip'
    const target = resolve(base, r.topic),
      newLesson = !!live && !exists(target)
    if (live)
      guard(
        r.existing
          ? !!live.lessons.find((x: any) => x.id.normalize("NFC") === r.topic) && !newLesson
          : newLesson &&
              !live.lessons.some((x: any) => key(x.id) === key(r.topic)) &&
              !exists(path.join(live.home, '03_最终成品知识库', r.topic)),
        '该课题状态已改变，请选择已有课题或更换名称',
      )
    const loaded = input ? await inspect(input, signal) : undefined
    guard(!input || !zipped, '已选送菜包，请投到目录或厨房')
    const importHash = input ? (await fingerprint(input, signal)).sha256 : ''
    const entries: Source[] = loaded
      ? loaded.files.map((f, i) => ({ ...f, src: String(i) }))
      : await this.sources(r, signal)
    guard(entries.length > 0 && entries.length <= 1000, '每批最多 1000 份文件')
    const known = new Map<string, string>(),
      names = new Map<string, string>(),
      occupied = new Set<string>()
    async function scan(dir: string, prefix = '') {
      checkDir(dir)
      for (const d of await io.readdir(dir, { withFileTypes: true })) {
        signal.throwIfAborted()
        if (d.name.startsWith('.') || d.name === 'lesson_meta.json') continue
        const f = path.join(dir, d.name),
          k = prefix + d.name.normalize("NFC")
        guard(!d.isSymbolicLink(), '目标含链接，已停止送菜')
        if (d.isDirectory()) {
          guard(k.length < 200)
          await scan(f, k + '/')
        } else if (d.isFile()) {
          const hash = (await io.stat(f)).size ? (await fingerprint(f, signal)).sha256 : digest('')
          known.set(hash, k)
          names.set(key(k), hash)
        }
      }
    }
    if (!zipped && exists(target)) await scan(target)
    // Never overwrite the last existing copy of a hash needed by this batch.
    const requestedHashes = new Set(entries.map((x) => x.sha256))
    const files: Source[] = []
    // Article and related assets form one version. Never rename an individual referenced image.
    const groups = new Map<string, Source[]>()
    for (const f of entries) {
      const match = /^((?:originals\/)?docs\/[a-z0-9-]+)\/(?:images\/)?[^/]+$/i.exec(f.path)
      if (!match) continue
      const group = groups.get(match[1]) || []
      group.push(f)
      groups.set(match[1], group)
    }
    for (const [prefix, group] of groups) {
      const suffix = group.map((f) => f.path.slice(prefix.length))
      const version = stable(group.map((f, i) => [suffix[i], f.sha256]).sort()).slice(0, 14)
      const full = (dir: string) => group.every((f, i) => names.get(key(dir + suffix[i])) === f.sha256)
      const busy = (dir: string) => [...names.keys(), ...occupied].some((n) => n.startsWith(key(dir + '/')))
      let dest = prefix
      if (!full(dest) && busy(dest)) {
        if (r.policy === 'skip') {
          group.forEach((f) => (f.action = '重名跳过'))
          continue
        }
        if (
          r.policy === 'rename' ||
          group.some((f, i) => {
            const old = names.get(key(dest + suffix[i]))
            return old && old !== f.sha256 && requestedHashes.has(old)
          })
        ) {
          for (let i = 1; i <= 1000; i++) {
            dest =
              path.posix.dirname(prefix) +
              '/' +
              path.posix.basename(prefix).slice(0, 42) +
              '-' +
              version +
              (i === 1 ? '' : '-' + i)
            if (full(dest) || !busy(dest)) break
            guard(i < 1000, '图文版本过多，请更换目录')
          }
        }
      }
      for (const [i, f] of group.entries()) {
        f.path = dest + suffix[i]
        const prior = names.get(key(f.path))
        if (prior === f.sha256) {
          f.action = '同内容跳过'
          continue
        }
        if (prior) {
          guard(r.policy === 'overwrite')
          f.prior = prior
          f.action = '覆盖'
        } else f.action = dest === prefix ? '新增' : '整组编号'
        guard(!occupied.has(key(f.path)), '图文路径冲突')
        resolve(base, r.topic + '/' + f.path)
        occupied.add(key(f.path))
        files.push(f)
      }
    }
    for (const f of entries) {
      if (f.action) continue
      const name = f.path,
        dir = path.posix.dirname(name),
        n = path.posix.basename(name)
      relative(name)
      if (known.has(f.sha256) && (!/\/[-a-f0-9]{36}\//.test(name) || names.get(key(name)) === f.sha256)) {
        f.action = '同内容跳过'
        continue
      }
      const prior = names.get(key(name))
      if (prior || occupied.has(key(name))) {
        if (r.policy === 'skip') {
          f.action = '重名跳过'
          continue
        }
        if (prior && !requestedHashes.has(prior) && r.policy === 'overwrite' && !occupied.has(key(name))) {
          f.prior = prior
          f.action = '覆盖'
        } else {
          let i = 2
          do {
            f.path = dir + '/' + leaf(n, i++)
          } while (names.has(key(f.path)) || occupied.has(key(f.path)))
          f.action = '自动编号'
        }
      } else f.action = '新增'
      resolve(base, r.topic + '/' + f.path)
      known.set(f.sha256, f.path)
      occupied.add(key(f.path))
      files.push(f)
    }
    const cleanFiles = files.map(({ src, action, prior, ...p }) => p)
    const oxum = { count: files.length, bytes: files.reduce((v, f) => v + f.bytes, 0) }
    const seal = stable({ base, request: r, importHash, entries: entries.map(({ src, ...p }) => p) })
    const m: Manifest = {
      format: 'skdish',
      version: 1,
      batch: randomUUID(),
      topic: r.topic,
      note: r.note,
      includesOriginals: files.some((f) => f.original),
      oxum,
      files: cleanFiles,
    }
    const meta = metadata(m)
    let filename = leaf(Array.from(r.topic).slice(0, 48).join('') + '.skdish.zip'),
      output = zipped ? resolve(base, filename) : target
    if (zipped) {
      let i = 1
      while (exists(output)) {
        guard(exists(output)?.isFile())
        let prev
        try {
          prev = await inspect(output, signal)
        } catch {
          signal.throwIfAborted()
        }
        if (prev?.topic === m.topic && prev.note === m.note && stable(prev.files) === stable(m.files)) {
          entries.forEach((x) => (x.action = '同内容跳过'))
          files.length = 0
          break
        }
        if (r.policy === 'skip') {
          entries.forEach((x) => (x.action = '重名跳过'))
          files.length = 0
          break
        }
        if (r.policy === 'overwrite') {
          for (const f of files) f.action = '覆盖'
          break
        }
        filename = leaf(Array.from(r.topic).slice(0, 42).join('') + '_' + ++i + '.skdish.zip')
        output = resolve(base, filename)
      }
    }
    const stats = await io.statfs(base),
      free = stats.bavail * stats.bsize,
      needed = files.length
        ? (loaded?.oxum.bytes ?? oxum.bytes) +
          meta.body.length +
          meta.sums.length +
          entries.length * 8192 +
          1048576
        : 0
    guard(free >= needed, '目标磁盘空间不足，请更换收件目录')
    const existingZip = zipped ? (await diskHash(output, signal)) || '' : ''
    signal.throwIfAborted()
    return {
      id: m.batch,
      base,
      runtime,
      input,
      request: r,
      files,
      matches: known,
      entries,
      manifest: m,
      filename,
      output,
      free,
      needed,
      seal: stable([seal, filename, existingZip, files.length]),
      newLesson,
      existingZip,
      importHash,
    }
  }
  async rollback(j: Journal) {
    return compensate(j, (value) => this.store.set('dish.journal', value))
  }
  recoveryInfo() {
    const j = this.store.pref<Journal | null>('dish.journal', null)
    const obstacle = this.store.pref<LockReview | null>('dish.obstacle', null)
    return {
      blocked: !!j || !!obstacle,
      lockReview: !!obstacle,
      cleanupOnly: !!j?.finished,
      issues: j?.issues || [],
      batch: j?.id || '',
      topic: j?.topic || '',
    }
  }
  async recover(confirmed = false) {
    const obstacle = this.store.pref<LockReview | null>('dish.obstacle', null)
    if (obstacle) {
      if (exists(rootFile(obstacle.base))) {
        if (!confirmed) return
        quarantine(obstacle)
      }
      this.store.set('dish.obstacle', null)
    }
    const j = this.store.pref<Journal | null>('dish.journal', null)
    if (!j) return
    checkDir(j.base)
    const info = readLock(j.base)
    if (info && info.id !== j.id) {
      const candidate = review(j.base)
      if (candidate) this.store.set('dish.obstacle', candidate)
      return
    }
    releasePrevious(j.base, j.id)
    const release = lock(j.base, j.id)
    try {
      await this.rollback(j)
      release()
      this.store.set('dish.journal', null)
    } finally {
      release()
    }
  }
  async submit(p: Plan, overwrite: boolean, signal: AbortSignal) {
    const r = p.request,
      zip = r.channel === 'zip'
    guard(!p.files.some((x) => x.action === '覆盖') || overwrite, '请明确确认覆盖')
    const j: Journal = {
      id: p.id,
      stage: path.join(p.base, '.staging-' + p.id),
      base: p.base,
      topic: r.topic,
      runtime: r.channel === 'live' ? p.runtime : '',
      dirs: [],
      actions: [],
      creating: false,
      index: false,
    }
    // A colliding staging directory must never become ours during compensation.
    j.stageOwned = false
    const save = () => this.store.set('dish.journal', j)
    const rec = {
      id: p.id,
      topic: r.topic,
      request: r,
      destination: p.output,
      base: p.base,
      input: p.input,
      runtime: p.runtime,
      time: Date.now(),
      count: p.files.length,
      bytes: p.files.reduce((a, b) => a + b.bytes, 0),
      hash: digest(metadata(p.manifest).body),
      hashLabel: zip ? '送菜包' : '本批清单',
    }
    guard(!this.store.pref('dish.journal', null), '请先完成上次恢复')
    const reviewPending = this.store.pref<LockReview | null>('dish.obstacle', null)
    guard(!reviewPending || !exists(rootFile(reviewPending.base)), '请先核查上次送菜留下的收件锁')
    save()
    let release: () => void
    try {
      release = lock(p.base, p.id)
    } catch (e) {
      this.store.set('dish.journal', null)
      const orphan = review(p.base)
      if (orphan) this.store.set('dish.obstacle', orphan)
      throw e
    }
    try {
      this.store.set('dish.obstacle', null)
      // A different installation may not have this sender's recovery journal.
      guard(
        !fs.readdirSync(p.base).some((n) => /^\.staging-/i.test(n)),
        '收件目录有未恢复批次，请回到原发送端恢复，或选择其他收件目录',
      )
      const fresh = await this.preview(r, p.base, p.runtime, p.input, signal)
      guard(fresh.seal === p.seal, '目标或素材已变化，请重新预检')
      const verifyDelivery = async () => {
        if (zip) return
        const seen = new Set<string>()
        for (const f of p.entries) {
          if (f.action === '重名跳过') continue
          const group = /^(?:originals\/)?docs\/[a-z0-9-]+\//i.test(f.path)
          const rel = f.action === '同内容跳过' && !group ? fresh.matches.get(f.sha256) : f.path
          guard(rel, '请重新预检同内容文件')
          if (seen.has(key(rel))) continue
          guard(
            (await diskHash(resolve(p.base, r.topic + '/' + rel), signal)) === f.sha256,
            '送达后内容已变化，请核查目标文件',
          )
          seen.add(key(rel))
        }
      }
      if (!p.files.length) {
        await verifyDelivery()
        signal.throwIfAborted()
        if (r.ticket) guard(this.authorize(r), 'MCP 授权已撤销')
        const same = !!p.existingZip && p.entries.every((f) => f.action === '同内容跳过')
        const done = {
          ...rec,
          hash: same ? p.existingZip : rec.hash,
          priorHash: p.existingZip,
          hashLabel: same ? '已核对的既有包' : p.existingZip ? '待送清单' : '本批清单',
          result: '全部跳过',
        }
        this.store.db.exec('BEGIN IMMEDIATE')
        try {
          this.record(done)
          if (r.ticket)
            this.store.set(
              'pending',
              this.store.pref<any[]>('pending', []).filter((x) => x.ticket !== r.ticket),
            )
          j.finished = true
          save()
          this.store.db.exec('COMMIT')
        } catch (e) {
          j.finished = false
          this.store.db.exec('ROLLBACK')
          throw e
        }
        release()
        this.store.set('dish.journal', null)
        return done
      }
      this.status = { phase: '写入暂存区', done: 0, total: rec.bytes * 2 }
      const meter = (n: number) => {
        this.status.done += n
      }
      j.stageCount = zip ? 'bundle' : p.input ? p.entries.length : p.files.length
      j.opened = []
      // Register only files actually acquired through exclusive creation, never names merely planned.
      const opened = (file: string) => {
        j.opened!.push({ name: path.basename(file), identity: fileIdentity(file) })
        save()
      }
      j.stageReserved = true
      save()
      await io.mkdir(j.stage)
      j.stageOwned = true
      save()
      await this.hook?.('begin', j.stage)
      if (zip) {
        const dst = path.join(j.stage, 'bundle')
        await pack(
          dst,
          p.manifest,
          p.files.map((f) => f.src),
          signal,
          meter,
          opened,
        )
        await this.hook?.('packed', dst)
        this.status.phase = '校验送菜包'
        const m = await inspect(dst, signal, undefined, meter)
        guard(stable(m) === stable(p.manifest))
        rec.hash = (await fingerprint(dst, signal)).sha256
      } else {
        if (p.input) {
          const loaded = await inspect(p.input, signal, j.stage, meter, opened)
          guard(
            (await fingerprint(p.input, signal)).sha256 === p.importHash &&
              loaded.files.length === p.entries.length,
          )
        }
        for (const [idx, f] of p.files.entries()) {
          const dst = path.join(j.stage, p.input ? f.src : String(idx))
          if (!p.input) await stageCopy(f.src, dst, signal, meter, opened)
          else if (this.probe) {
            const type = catForPath(f.path)
            if (type !== 'docs') await this.media(dst, type, signal)
          }
          if (/\.pdf$/i.test(f.path)) await validateDocument(dst,f.path)
          await this.hook?.('copied', dst)
          guard((await fingerprint(dst, signal, meter)).sha256 === f.sha256, '暂存校验失败，已撤回')
        }
      }
      signal.throwIfAborted()
      const live = j.runtime ? await receiver(j.runtime) : null
      if (live) {
        guard(live.base === p.base)
        if (p.newLesson) {
          guard(!exists(p.output), '课题已变化')
          j.creating = true
          j.marker = '取菜篮待接收-' + j.id
          save()
          const data = await live.call('/lessons', { lesson_id: r.topic, title: j.marker })
          await this.hook?.('created', p.output)
          guard(data.lesson.title === j.marker, '课题归属未确认')
          j.created = data.lesson.id
          j.lessonState = lessonState(data.lesson)
          save()
          guard(j.created === r.topic, '接收端课题重名')
        }
      }
      this.status.phase = '提交并复核'
      const publish = async (rel: string, src: string, sha: string, before?: string) => {
        signal.throwIfAborted()
        const target = resolve(p.base, rel)
        let dir = ''
        for (const n of rel.split('/').slice(0, -1)) {
          dir = dir ? dir + '/' + n : n
          const d = resolve(p.base, dir)
          if (!exists(d)) {
            j.dirs.push(dir)
            save()
            fs.mkdirSync(d)
          }
          checkDir(d)
        }
        if (before) guard(exists(target) && (await diskHash(target, signal)) === before, '同名文件已变化')
        else guard(!exists(target), '目标出现新文件，请重新预检')
        const slot = 'old-' + j.actions.length
        const publishedIdentity = fileIdentity(src)
        guard(
          j.opened!.find((x) => x.name === path.basename(src))?.identity === publishedIdentity,
          '暂存文件已更换，请先核查',
        )
        // Write ahead of publication. A hard link has the same identity as
        // the staged file, even if the process dies just after linkSync.
        const action = { rel, sha, before, slot, publishedIdentity }
        j.actions.push(action)
        save()
        if (before) {
          const backup = path.join(j.stage, slot)
          guard(!exists(backup))
          fs.renameSync(target, backup)
          guard((await diskHash(backup, signal)) === before, '旧件校验失败')
        }
        guard(!exists(target), '目标已被修改')
        if (publishExclusive(src, target) === 'copy') {
          action.publishedIdentity = fileIdentity(target)
          save()
        }
        await this.hook?.('published', target)
        guard((await fingerprint(target, signal)).sha256 === sha, '落盘校验失败')
        guard(fileIdentity(target) === action.publishedIdentity, '落盘文件被其他副本替换')
      }
      if (zip) await publish(p.filename, path.join(j.stage, 'bundle'), rec.hash, p.existingZip || undefined)
      else
        for (const [i, f] of p.files.entries())
          await publish(
            r.topic + '/' + f.path,
            path.join(j.stage, p.input ? f.src : String(i)),
            f.sha256,
            f.prior,
          )
      if (live) {
        const endpoint = '/lessons/' + encodeURIComponent(r.topic)
        if (j.created) {
          const before = await live.call(endpoint)
          guard(
            before.lesson.title === j.marker && lessonState(before.lesson) === j.lessonState,
            '课题已被编辑',
          )
          j.patched = true
          save()
          const update = await live.call(endpoint, { title: r.topic }, 'PATCH')
          guard(
            update.lesson.title === r.topic && lessonState(update.lesson) === j.lessonState,
            '课题信息不符',
          )
          j.completeTitle = true
          save()
        }
        const data = await live.call(endpoint)
        guard(
          p.files.every((f) =>
            data.files.processed.some((x: any) => x.rel_path.normalize('NFC') === f.path.normalize('NFC') && x.size === f.bytes),
          ),
          '接收端未确认全部文件',
        )
        j.index = true
        save()
        await live.call('/library/reindex', { force: false })
      }
      await verifyDelivery()
      signal.throwIfAborted()
      if (r.ticket) guard(this.authorize(r), 'MCP 授权已撤销')
      const done = { ...rec, result: '已送达' }
      this.store.db.exec('BEGIN IMMEDIATE')
      try {
        this.record(done)
        j.finished = true
        save()
        if (r.ticket)
          this.store.set(
            'pending',
            this.store.pref<any[]>('pending', []).filter((t) => t.ticket !== r.ticket),
          )
        this.store.db.exec('COMMIT')
      } catch (e) {
        j.finished = false
        this.store.db.exec('ROLLBACK')
        throw e
      }
      await this.rollback(j)
      release()
      this.store.set('dish.journal', null)
      return done
    } catch (e) {
      if (this.store.pref<any>('dish.journal', null)?.id === p.id) {
        await this.rollback(j)
        release()
        this.store.set('dish.journal', null)
      }
      throw e
    } finally {
      release()
    }
  }
}
