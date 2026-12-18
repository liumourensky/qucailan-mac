import { observe, terminate } from './processes'
import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import lock from '../../docs/ASSET_LOCK.json'
const base = app.isPackaged ? process.resourcesPath : join(__dirname, '../resources')
let child: ChildProcessWithoutNullStreams | undefined
let busy = false,
  serial = '',
  terminated = false
export function closeEngine() {
  terminated = true
  const proc = child
  child = undefined
  if (!proc || proc.exitCode !== null) return
  return terminate(proc)
}
export async function infer(mode: string, data: Buffer, signal: AbortSignal) {
  if (busy || terminated) throw Error()
  busy = true
  try {
    {
      for (const [f, v] of Object.entries(lock)) {
        if (child && mode !== 'check' && v.bytes > 1000000) continue
        signal.throwIfAborted()
        const b = await fs.readFile(join(base, f)).catch(() => Buffer.alloc(0))
        if (b.length !== v.bytes || createHash('sha256').update(b).digest('hex') !== v.sha256) {
          if (child) await terminate(child)
          child = undefined
          throw Error('模型校验失败，请重新安装完整应用')
        }
      }
    }
    signal.throwIfAborted()
    if (!child) {
      const proc = spawn(process.execPath, [join(base, 'infer.cjs')], {
        cwd: base, detached: true,
        windowsHide: true,
        shell: false,
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          NODE_NO_WARNINGS: '1',
          PATH: '', TMPDIR: process.env.TMPDIR, HOME: process.env.HOME,
        },
      })
      observe(proc)
      proc.stderr.resume()
      proc.stdin.on('error', () => {})
      proc.on('error', () => {})
      proc.once('exit', () => {
        if (child === proc) child = undefined
      })
      serial = randomUUID()
      child = proc
    }
    const proc = child
    return await new Promise<any>((resolve, reject) => {
      const reader = createInterface({ input: proc.stdout })
      const stop = () => {
        if (child === proc) child = undefined
        void terminate(proc)
        done()
      }
      const timer = setTimeout(stop, 240000)
      function done(result?: any) {
        clearTimeout(timer)
        reader.close()
        signal.removeEventListener('abort', stop)
        proc.off('exit', doneExit)
        proc.off('error', doneExit)
        if (result) resolve({ ...result, engine: serial })
        else reject(Error())
      }
      function doneExit() {
        done()
      }
      proc.once('exit', doneExit)
      proc.once('error', doneExit)
      signal.addEventListener('abort', stop, { once: true })
      reader.once('line', (line) => {
        try {
          done(JSON.parse(line).result)
        } catch {
          stop()
        }
      })
      proc.stdin.write(JSON.stringify({ mode, data: data.toString('base64') }) + '\n')
    })
  } finally {
    busy = false
  }
}
