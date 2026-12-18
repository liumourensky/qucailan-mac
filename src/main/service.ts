import { dialog, shell, type BaseWindow } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { Delivery } from './delivery'
import { DishError, guard, inspect, leaf } from './dishzip'
import { receiver } from './receiver'
import type { Store } from './storage'
export function service(store: Store, state: () => any, win: BaseWindow, probe: string) {
  const authorize = (r: any) => {
    const s = state(),
      t = s.pending.find((x: any) => x.ticket === r.ticket && x.tool === 'export_delivery_bundle')
    return (
      !!t &&
      s.tools.includes(t.tool) &&
      r.channel === 'zip' &&
      !r.originals &&
      t.ids.every((id: string) => s.granted.includes(id)) &&
      JSON.stringify(t.ids) === JSON.stringify(r.ids) &&
      leaf(t.topic) === r.topic
    )
  }
  const d = new Delivery(store, probe, authorize)
  const ready = d.recover().catch(() => {})
  const folder = path.join(store.root, '送菜包')
  let dest = store.pref('dish.dest', folder),
    runtime = store.pref('dish.runtime', ''),
    input = '',
    request: any
  const label = (file: string) => path.basename(file)
  function history() {
    return d.history().map(({ id, topic, result, bytes, time, count, hash, hashLabel, priorHash }) => ({
      id,
      topic,
      result,
      bytes,
      time,
      count,
      hash,
      hashLabel,
      priorHash,
    }))
  }
  function info() {
    return {
      dest: label(dest),
      input: input ? label(input) : '',
      request,
      history: history(),
      pending: state().pending.filter((x: any) => x.tool === 'export_delivery_bundle'),
      ...d.recoveryInfo(),
    }
  }
  function view(p: any) {
    return {
      id: p.id,
      topic: p.request.topic,
      channel: p.request.channel,
      filename: p.filename,
      bytes: p.files.reduce((t: number, x: any) => t + x.bytes, 0),
      free: p.free,
      needed: p.needed,
      count: p.files.length,
      entries: p.entries.map((x: any) => ({
        name: x.path,
        bytes: x.bytes,
        action: x.action,
        hash: x.sha256,
        original: x.original,
      })),
      overwrite: p.files.some((x: any) => x.action === '覆盖'),
    }
  }
  return {
    async stop() {
      d.cancel()
      await ready
      await d.pending?.catch(() => {})
    },
    async call(a: any) {
      try {
        await ready
        if (a.op === 'status') return { ...d.status, busy: !!d.controller }
        if (a.op === 'cancel') {
          d.cancel()
          return true
        }
        if (a.op === 'open') {
          const row = d.history().find((x) => x.id === a.id)
          guard(row && row.hash && fs.existsSync(row.destination))
          shell.showItemInFolder(row.destination)
          return true
        }
        guard(!d.controller, '正在处理另一批素材')
        if (a.op === 'submit') {
          const p = d.plan
          guard(p && p.id === a.id, '请重新预检')
          d.plan = undefined
          try {
            const result = await d.perform((s) => d.submit(p, a.confirm === true, s))
            return { result: history().find((x) => x.id === result.id), history: history() }
          } catch (e) {
            if (d.history().some((x) => x.id === p.id && x.hash))
              return { ...info(), result: history().find((x) => x.id === p.id) }
            d.record({
              id: p.id,
              topic: p.request.topic,
              request: p.request,
              base: p.base,
              input: p.input,
              runtime: p.runtime,
              destination: p.output,
              time: Date.now(),
              result: '未完成',
              count: p.files.length,
              bytes: p.manifest.oxum.bytes,
            })
            throw e
          }
        }
        d.plan = undefined
        if (a.op === 'start') {
          input = ''
          request = null
          return info()
        }
        if (a.op === 'info') return info()
        if (a.op === 'recover') {
          const { lockReview } = d.recoveryInfo()
          if (lockReview) {
            const choice = await dialog.showMessageBox(win, {
              type: 'warning',
              buttons: ['返回', '隔离旧锁并重试'],
              defaultId: 0,
              cancelId: 0,
              message: '请确认原发送端已停止，且收件盘没有其他写入任务。',
              detail: '不会直接删除未知锁。确认后会再核验锁摘要和暂存目录，符合条件才将旧锁移到同盘检查区。',
            })
            if (choice.response !== 1) return info()
          }
          await d.perform(() => d.recover(lockReview))
          return info()
        }
        if (a.op === 'locateRecovery') {
          const row = store.pref<any>('dish.journal', null) || store.pref<any>('dish.obstacle', null)
          guard(row && fs.existsSync(row.base))
          shell.showItemInFolder(row.stage && fs.existsSync(row.stage) ? row.stage : row.base)
          return true
        }
        if (a.op === 'retry') {
          const row = d.history().find((x) => x.id === a.id)
          guard(row)
          request = row.request
          input = row.input
          if (request.channel !== 'live') dest = row.base
          runtime = row.runtime
          return info()
        }
        if (a.op === 'choose' || a.op === 'input' || a.op === 'runtime') {
          const directory = a.op === 'choose'
          const c = await dialog.showOpenDialog(win, {
            title: directory
              ? '选择收件目录'
              : a.op === 'input'
                ? '验证并接收离线送菜包'
                : '选择厨房运行文件',
            properties: directory ? ['openDirectory', 'createDirectory'] : ['openFile'],
            filters: directory ? [] : [{ name: '取菜篮', extensions: [a.op === 'input' ? 'zip' : 'json'] }],
          })
          if (!c.canceled) {
            const file = c.filePaths[0]
            if (directory) {
              dest = file
              store.set('dish.dest', dest)
            } else if (a.op === 'runtime') {
              await receiver(file)
              runtime = file
              store.set('dish.runtime', runtime)
            } else {
              const m = await d.perform((s) => inspect(file, s))
              input = file
              request = {
                topic: m.topic,
                note: m.note,
                channel: 'folder',
                ids: [],
                policy: 'rename',
                originals: false,
              }
            }
          }
          return info()
        }
        if (a.op === 'probe') {
          const v = await receiver(runtime)
          return { version: v.version, lessons: v.lessons }
        }
        if (a.op === 'preview') {
          if (input) guard(!a.request.ticket)
          guard(!store.pref('dish.journal', null), '还有未恢复的事务，请先恢复')
          request = a.request
          if (!fs.existsSync(folder) && dest === folder && request.channel !== 'live') fs.mkdirSync(folder)
          const p = await d.perform((s) => d.preview(request, dest, runtime, input, s))
          d.plan = p
          return view(p)
        }
        throw Error()
      } catch (e: any) {
        return {
          error:
            e instanceof DishError
              ? e.message
              : e.name === 'AbortError'
                ? '操作已取消，已清理暂存'
                : e.code === 'ENOSPC'
                  ? '磁盘空间不足，已停止'
                  : '未能完成，请核对授权、文件完整性或目标目录',
        }
      }
    },
  }
}
