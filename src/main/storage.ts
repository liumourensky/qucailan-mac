import fs from 'node:fs'
import { promises as io } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { extension, kindOf, originInfo, safeName, strictLeaf } from '../shared/rules.ts'
import type { Item } from '../shared/model'
export function directory(root: string) {
  if (!path.isAbsolute(root) || /^\\\\/.test(root)) throw Error('请使用本地目录')
  let current = path.parse(root).root
  for (const level of root.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, level)
    if (!fs.existsSync(current)) fs.mkdirSync(current)
    const st = fs.lstatSync(current)
    if (st.isSymbolicLink() || !st.isDirectory()) throw Error('不支持链接目录')
  }
  return root
}
export function ordinary(file: string) {
  const st = fs.lstatSync(file)
  if (!st.isFile() || st.isSymbolicLink() || !st.size) throw Error('空文件或文件类型不支持')
  return st.size
}
export function syncFile(p: string) {
  const fd = fs.openSync(p, 'r+')
  try {
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}
export async function checksum(p: string) {
  const hash = createHash('sha256')
  for await (const part of fs.createReadStream(p)) hash.update(part)
  return hash.digest('hex')
}
export function unique(root: string, name: string) {
  for (let i = 1; i <= 9999; i++) {
    const p = path.join(root, strictLeaf(safeName(name, i)))
    if (!fs.existsSync(p)) return p
  }
  throw Error('同名文件过多')
}
export async function copyAtomic(source: string, folder: string, name: string) {
  directory(folder)
  ordinary(source)
  const temp = path.join(folder, '.' + randomUUID() + '.part')
  try {
    await pipeline(fs.createReadStream(source), fs.createWriteStream(temp, { flags: 'wx' }))
    ordinary(temp)
    syncFile(temp)
    const out = unique(folder, name)
    // A same-volume hard link publishes the finished file atomically with no overwrite.
    try {
      fs.linkSync(temp, out)
    } catch (e: any) {
      if (!['ENOSYS', 'EPERM', 'ENOTSUP', 'EINVAL'].includes(e.code) || fs.existsSync(out)) throw e
      fs.renameSync(temp, out)
    }
    return out
  } finally {
    await io.rm(temp, { force: true })
  }
}
export class Store {
  db: DatabaseSync
  orig: string
  stage: string
  ready: string
  root: string
  verify?: (file:string,name:string)=>Promise<void>
  constructor(root: string) {
    this.root = root
    directory(root)
    this.orig = directory(path.join(root, '_originals'))
    this.stage = directory(path.join(root, '_basket'))
    this.ready = directory(path.join(root, '_ready'))
    for (const f of fs.readdirSync(this.stage, { withFileTypes: true })) {
      if (!f.isSymbolicLink() && /^qc-[a-f0-9-]{36}$/.test(f.name))
        fs.rmSync(path.join(this.stage, f.name), { force: true, recursive: true })
    }
    this.db = new DatabaseSync(path.join(root, 'basket.sqlite'))
    this.db.exec(
      'PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,name TEXT,kind TEXT,bytes INTEGER,sha256 TEXT,source TEXT,title TEXT,created INTEGER);CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY,v TEXT)',
    )
  }
  result(id: string) {
    return this.pref<string>('parent:' + id, '')
  }
  rows() {
    return (this.db.prepare('SELECT * FROM items ORDER BY created DESC').all() as unknown as Item[]).map((x) => ({
      ...x,
      parent: this.result(x.id),
    }))
  }
  pref<T>(k: string, fallback: T): T {
    const row = this.db.prepare('SELECT v FROM prefs WHERE k=?').get(k)
    return row ? JSON.parse(String(row.v)) : fallback
  }
  set(k: string, v: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO prefs VALUES(?,?)').run(k, JSON.stringify(v))
  }
  scratch() {
    return directory(path.join(this.stage, 'qc-' + randomUUID()))
  }
  item(id: string) {
    const item = this.db.prepare('SELECT * FROM items WHERE id=?').get(id) as unknown as Item
    if (!item || !/^[0-9a-f-]{36}$/.test(item.id)) throw Error('素材不存在')
    return item
  }
  file(id: string, asset = '') {
    const item = this.item(id),
      folder = directory(path.join(this.result(id) ? this.ready : this.orig, item.id))
    if (asset && !/^img-\d+\.(png|jpg|jpeg|webp|gif|avif|bmp|tiff?)$/.test(asset)) throw Error('插图名称无效')
    const p = asset
      ? path.join(directory(path.join(folder, 'images')), asset)
      : path.join(folder, strictLeaf(item.name))
    ordinary(p)
    return p
  }
  async commit(temp: string, name: string, url = '', title = '', images?: string, parent = '') {
    if(this.verify) await this.verify(temp,name).catch(()=>{throw Error('文件内容未通过检查')})
    const bytes = ordinary(temp),
      sha = await checksum(temp)
    const kind = kindOf(extension(name))
    if (!kind || kind === 'stream') throw Error('素材格式不支持')
    const source = originInfo(url)
    const attachments: Record<string, string> = {}
    if (images) {
      directory(images)
      for (const name of await io.readdir(images)) {
        if (!/^img-\d+\.(png|jpg|jpeg|webp|gif|avif|bmp|tiff?)$/.test(name)) throw Error('附图格式不支持')
        const file = path.join(images, name)
        ordinary(file)
        attachments[name] = await checksum(file)
      }
    }
    const existing = this.db
      .prepare(
        "SELECT id FROM items WHERE sha256=? AND source=? AND NOT EXISTS (SELECT 1 FROM prefs WHERE k='parent:'||items.id)",
      )
      .get(sha, source)
    if (
      !parent &&
      existing &&
      !images &&
      fs.existsSync(
        path.join(
          this.result(String(existing.id)) ? this.ready : this.orig,
          String(existing.id),
          this.item(String(existing.id)).name,
        ),
      )
    )
      return String(existing.id)
    const id = randomUUID(),
      folder = directory(path.join(parent ? this.ready : this.orig, id))
    try {
      const leaf = strictLeaf(safeName(name))
      syncFile(temp)
      if (images) fs.renameSync(images, path.join(folder, 'images'))
      fs.renameSync(temp, path.join(folder, leaf))
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db
          .prepare('INSERT INTO items VALUES(?,?,?,?,?,?,?,?)')
          .run(
            id,
            leaf,
            kind,
            bytes,
            sha,
            source,
            title.replace(/https?:\/\/[^\s]+/gi, (u) => originInfo(u)).slice(0, 300),
            Date.now(),
          )
        if (images) this.set('attachments:' + id, attachments)
        if (parent) this.set('parent:' + id, this.result(parent) || parent)
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
      return id
    } catch (e) {
      fs.rmSync(folder, { force: true, recursive: true })
      throw e
    }
  }
  async import(paths: string[]) {
    let count = 0,
      skipped = 0
    const walk = async (p: string, depth = 0): Promise<void> => {
      if (
        !p ||
        !path.isAbsolute(p) ||
        /^\\\\/.test(p) ||
        depth > 15 ||
        count >= 1000 ||
        (path.resolve(p).toLowerCase() + path.sep).startsWith(this.root.toLowerCase() + path.sep)
      ) {
        skipped++
        return
      }
      const st = await io.lstat(p)
      if (st.isSymbolicLink()) {
        skipped++
        return
      }
      if (st.isDirectory()) {
        for (const file of await io.readdir(p)) await walk(path.join(p, file), depth + 1)
      } else if (st.isFile() && st.size && kindOf(extension(p)) && kindOf(extension(p)) !== 'stream') {
        const folder = this.scratch()
        try {
          const tmp = path.join(folder, 'data')
          await io.copyFile(p, tmp)
          try { await this.commit(tmp, path.basename(p).normalize('NFC')) } catch (e:any) {
            if (e?.message==='文件内容未通过检查') { skipped++; return }
            throw e
          }
          count++
        } finally {
          await io.rm(folder, { recursive: true, force: true })
        }
      } else skipped++
    }
    for (const p of paths) await walk(p)
    return '已处理 ' + count + ' 份素材' + (skipped ? '，跳过 ' + skipped + ' 项' : '')
  }
  async export(ids: string[], target: string) {
    let last = ''
    for (const id of new Set(ids)) {
      const file = this.file(id),
        imgs = path.join(path.dirname(file), 'images')
      if (fs.existsSync(imgs)) {
        const folder = unique(target, path.parse(file).name)
        fs.mkdirSync(folder)
        try {
          last = await copyAtomic(file, folder, path.basename(file))
          for (const f of fs.readdirSync(imgs)) await copyAtomic(this.file(id, f), path.join(folder, 'images'), f)
        } catch (e) {
          fs.rmSync(folder, { recursive: true, force: true })
          throw e
        }
      } else last = await copyAtomic(file, target, path.basename(file))
    }
    return last
  }
  close() {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    this.db.close()
  }
}
