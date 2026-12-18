import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { digest, DishError, guard } from './dishzip.ts'
import { checkDir } from './receiver.ts'
import { exists } from './compensate.ts'

const machine = digest(os.hostname().toLowerCase())
const instance = randomUUID()
const started = Date.now() - Math.floor(process.uptime() * 1000)
export const rootFile = (base: string) => path.join(base, '.skdish-lock')
export function readLock(base: string) {
  const f = rootFile(checkDir(base))
  const st = exists(f)
  if (!st) return
  guard(st.isFile() && !st.isSymbolicLink() && st.size <= 4096, '目标锁文件异常，请核查原目录')
  const bytes = fs.readFileSync(f)
  let row: any
  try {
    row = JSON.parse(bytes.toString())
  } catch {}
  const pid = row?.pid
  let active = false
  if (Number.isSafeInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0)
      active = true
    } catch (e: any) {
      active = e.code !== 'ESRCH'
    }
  }
  return {
    stamp: digest(bytes) + ':' + st.birthtimeMs + ':' + st.ino,
    active,
    remote: !!row?.machine && row.machine !== machine,
    id: row?.id,
    instance: row?.instance,
    legacy: !row?.machine,
  }
}
export function lock(base: string, id: string) {
  const f = rootFile(base)
  let created = false
  try {
    const fd = fs.openSync(f, 'wx')
    created = true
    try {
      fs.writeFileSync(fd, JSON.stringify({ machine, instance, pid: process.pid, started, id }))
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    if (created) fs.rmSync(f, { force: true })
    throw new DishError('收件目录忙或不可写，请核查其他实例后重投')
  }
  let released = false
  return () => {
    if (released) return
    const info = readLock(base)
    if (info?.instance === instance && info.id === id) fs.unlinkSync(f)
    released = true
  }
}
export type LockReview = { base: string; stamp: string }
export function review(base: string) {
  const info = readLock(base)
  if (info && !info.active && !info.remote) return { base, stamp: info.stamp }
}
export function quarantine(x: LockReview) {
  const now = review(checkDir(x.base))
  guard(now && x.stamp === now.stamp, '锁已变化，请重新核查')
  guard(!fs.readdirSync(x.base).some((n) => n.startsWith('.staging-')), '存在未完成的批次，请使用原发送端恢复')
  const dest = path.join(x.base, '.skdish-review-' + randomUUID())
  guard(review(x.base)?.stamp === x.stamp, '锁已变化')
  fs.renameSync(rootFile(x.base), dest)
}
// Only an inactive lock matching this workspace's durable transaction may be reclaimed automatically.
export function releasePrevious(base: string, id: string) {
  const info = readLock(base)
  if (!info) return
  guard(
    info.id === id && !info.remote && (!info.active || info.instance === instance),
    '收件目录仍有未核实的写入锁',
  )
  guard(readLock(base)?.stamp === info.stamp, '锁已变化')
  fs.unlinkSync(rootFile(base))
}
