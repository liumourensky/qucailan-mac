import { closeEngine } from './engine'
import { safeStorage, clipboard } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { Gateway } from './gateway'
import { Editor } from './edit'
import { defaults, clean, levels, allowed, validRule, grants } from '../shared/studio'
import type { Store } from './storage'
export function integration(store: Store, refresh: () => void) {
  const ed = new Editor(store, refresh)
  const vault = path.join(store.root, 'profile', 'deepseek.bin')
  const gateway = new Gateway(store.pref('ai', defaults), {
    read() {
      if (!fs.existsSync(vault)) return undefined
      if (!safeStorage.isEncryptionAvailable()) throw Error('钥匙串不可用')
      if (fs.lstatSync(vault).isFile())
        return JSON.parse(safeStorage.decryptString(fs.readFileSync(vault)))
    },
    write(data) {
      if (!data) {
        fs.rmSync(vault, { force: true })
        return
      }
      try { if (!safeStorage.isEncryptionAvailable()) throw Error() } catch { throw Error("系统加密不可用，密钥未保存") }
      const tmp = vault + '.new'
      try {
        fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(data)), { flag: 'wx', mode: 0o600 })
        fs.renameSync(tmp, vault)
      } catch {
        throw Error("系统加密不可用，请解锁钥匙串后再试")
      } finally {
        fs.rmSync(tmp, { force: true })
      }
    },
  })
  const file = path.join(store.root, 'workbuddy.rules.json')
  function state() {
    let rule,
      status = '内置规则'
    try {
      if (fs.existsSync(file)) {
        const st = fs.lstatSync(file)
        if (st.isSymbolicLink() || !st.isFile() || st.size > 4096) throw Error()
        rule = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (!validRule(rule)) throw Error()
        status = '规则已校验'
      }
    } catch {
      rule = null
      status = '规则无效，已拒绝全部工具'
    }
    const level = store.pref('level', 'off')
    return {
      ai: gateway.status(),
      level,
      granted: store.pref('granted', []),
      pending: store.pref<any[]>('pending', []),
      audit: store.pref('audit', []).slice(0, 12),
      status,
      tools: allowed(level, rule),
      rules: JSON.stringify(rule || { version: 1, tools: grants }, null, 2),
    }
  }
  const act = async (a: any) => {
    switch (a.op) {
      case 'state':
        return state()
      case 'config': {
        const ai = gateway.save(a.config, a.key, a.clear)
        const { configured, ...cfg } = ai
        store.set('ai', cfg)
        return state()
      }
      case 'backup':
        return JSON.stringify({ deepseek: { ...gateway.c, enabled: false }, permission: 'off' }, null, 2)
      case 'test':
        return gateway.request('summary', '', true)
      case 'draft':
        return gateway.request(a.goal, a.text, false, a.offline !== false)
      case 'cancelAI':
        gateway.cancel()
        return true
      case 'permit': {
        if (!levels.includes(a.level) || !Array.isArray(a.ids) || a.ids.length > 100) throw Error()
        const ids = a.level === 'off' ? [] : [...new Set<string>(a.ids)]
        const extracts = new Map()
        for (const id of ids) {
          const item = store.item(id)
          if (
            /\.(md|txt|srt|vtt)$/i.test(item.name) &&
            item.bytes < 1024 * 1024 &&
            ['draft', 'prepare'].includes(a.level)
          ) {
            extracts.set(id, clean(fs.readFileSync(store.file(id), 'utf8').slice(0, 1600)))
          }
        }
        store.db.exec('BEGIN IMMEDIATE')
        try {
          store.db.exec("DELETE FROM prefs WHERE k LIKE 'extract:%'")
          for (const [id, t] of extracts) store.set('extract:' + id, t)
          store.set('granted', ids)
          store.set('pending', [])
          store.set('level', a.level)
          store.db.exec('COMMIT')
        } catch {
          store.db.exec('ROLLBACK')
          throw Error()
        }
        return state()
      }
      case 'rules': {
        const rule = JSON.parse(a.rules)
        if (!validRule(rule)) throw Error()
        const tmp = file + '.new'
        try {
          fs.writeFileSync(tmp, JSON.stringify(rule), { flag: 'wx' })
          fs.renameSync(tmp, file)
        } finally {
          fs.rmSync(tmp, { force: true })
        }
        return state()
      }
      case 'reset':
        fs.rmSync(file, { force: true })
        store.set('level', 'off')
        store.set('granted', [])
        store.set('pending', [])
        store.db.exec("DELETE FROM prefs WHERE k LIKE 'extract:%'")
        return state()
      case 'permissions': {
        const active = state().tools
        const prefix = (name: string) => 'mcp__qucailan__' + name
        const rw = ['prepare_topic', 'export_delivery_bundle']
        const permissions = {
          allow: active.filter((k) => !rw.includes(k)).map(prefix),
          ask: active.filter((k) => rw.includes(k)).map(prefix),
          deny: grants.filter((k) => !active.includes(k)).map(prefix),
        }
        clipboard.writeText(JSON.stringify({ permissions }, null, 2))
        return true
      }
      case 'stdio': {
        const config = {
          mcpServers: {
            qucailan: {
              type: 'stdio',
              command: process.execPath,
              args: [path.join(process.resourcesPath, 'mcp.cjs')],
              env: { ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', QCX_HOME: store.root },
            },
          },
        }
        clipboard.writeText(JSON.stringify(config, null, 2))
        return true
      }
      case 'resolve': {
        const current = state(),
          req = current.pending.find((x: any) => x.ticket === a.ticket)
        if (!req) throw Error()
        if (a.accept) {
          if (req.tool === 'export_delivery_bundle') throw Error()
          if (
            !current.tools.includes('prepare_topic') ||
            !req.ids.every((id: string) => (current.granted as string[]).includes(id))
          )
            throw Error()
          const text =
            '# ' +
            clean(req.topic) +
            '\n\n' +
            req.ids.map((id: string) => '- ' + clean(store.item(id).name)).join('\n')
          await ed.edit({
            op: 'save',
            id: req.ids[0],
            job: req.ticket,
            type: 'md',
            name: '备菜_' + clean(req.topic),
            data: text,
          })
        }
        store.set(
          'pending',
          store.pref<any[]>('pending', []).filter((x) => x.ticket !== a.ticket),
        )
        return state()
      }
      case 'cancel':
        if (a.job) ed.stop(a.job)
        return true
      case 'pixels':
      case 'save':
      case 'checkEngine':
      case 'silence':
      case 'srt':
      case 'asr':
      case 'film':
      case 'ocr':
      case 'probe':
      case 'media':
      case 'document': {
        const out = await ed.edit(a)
        if (a.op === 'save' && Array.isArray(out) && out[0] && typeof a.data === 'string' && a.type === 'md') {
          const value = clean(a.data.slice(0, 8000))
          store.set('dish.meta:' + out[0], a.name?.startsWith('识别_') ? { ocr: value } : { summary: value })
        }
        return out
      }
      default:
        throw Error()
    }
  }
  return {
    state,
    async call(a: any) {
      try {
        return await act(a)
      } catch (e: any) {
        const message = String(e?.message)
        if (
          /^(模型校验失败|离线识别|没有可提取|未找到语音|本地 OCR 未完成|任务已取消|未找到已校验|保存失败，请检查|媒体处理失败|请检查模型名称|系统加密不可用|密钥格式不正确|请填写无参数|仅支持 100 MB)/.test(
            message,
          )
        )
          return { error: message }
        return {
          error:
            a.op === 'rules'
              ? '规则无效，保留原有权限'
              : a.op === 'config'
                ? '请检查 HTTPS 地址、模型或密钥'
                : '无法处理，请核对授权、素材和输入',
        }
      }
    },
    stop() {
      gateway.cancel()
      ed.stop()
      return closeEngine()
    },
  }
}
