// The packaged Electron entry does not load Playwright's development preload.
// Both ephemeral debug sockets are restricted to this child and test profile.
import path from 'node:path'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { setTimeout as sleep } from 'node:timers/promises'
export async function launchPortable(exe, home) {
  const env = { ...process.env, QCX_HOME: home }
  delete env.QCX_ASSETS
  delete env.QCX_FF_SOURCE
  const offline = env.QCX_OFFLINE === '1'
  if (offline) {
    for (const key of Object.keys(env))
      if (/^(path|node_path|qcx_python|pythonpath|pythonhome)$/i.test(key)) delete env[key]
    env.PATH = ''
  }
  const proc = spawn(
    exe,
    [
      ...(offline ? ['--host-resolver-rules=MAP * ~NOTFOUND' + (env.QA_LOCAL_HTTP === '1' ? ', EXCLUDE 127.0.0.1' : '')] : []),
      '--inspect=127.0.0.1:0',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
    ],
    {
      shell: false,
      windowsHide: true,
      env,
      cwd: path.dirname(exe),
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  )
  const monitor = process.env.QCX_SHOTS && path.join(process.env.QCX_SHOTS, 'monitor.jsonl')
  const emit = (event, data = {}) => {
    if (monitor)
      fs.appendFileSync(
        monitor,
        JSON.stringify({ at: new Date().toISOString(), pid: proc.pid, event, ...data }) + '\n',
      )
  }
  proc.once('exit', (code, signal) => emit('exit', { code, signal }))
  try {
    let buf = ''
    proc.stderr.on('data', (chunk) => {
      buf = (buf + chunk).slice(-5000)
      if (
        /UnhandledPromiseRejection|Uncaught Exception|FATAL:|Uncaught Error|ERR_FILE_NOT_FOUND/.test(
          String(chunk),
        )
      )
        emit('mainException')
    })
    for (let i = 0; i < 100 && (!buf.includes('DevTools listening') || !buf.includes('Debugger listening')); i++)
      await sleep(80)
    const control = buf.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+)/)?.[1]
    const debug = buf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+)/)?.[1]
    if (!control || !debug) throw Error('无法建立测试连接，退出状态 ' + proc.exitCode + ' ' + proc.signalCode + ' ' + buf.replace(/ws:\/\/\S+/g,'[debug]').slice(-850))
    const socket = new WebSocket(control)
    await once(socket, 'open')
    const browser = await chromium.connectOverCDP(debug, { timeout: 18000 })
    emit('start', { ports: [Number(new URL(control).port), Number(new URL(debug).port)] })
    const watch = (p) => {
      p.on('console', (m) => {
        if (m.type() === 'error') emit('console', { shell: p.url().startsWith('file:') })
      })
      p.on('pageerror', () => emit('pageerror'))
      p.on('crash', () => emit('crash'))
    }
    for (const ctx of browser.contexts()) {
      ctx.on('page', watch)
      for (const p of ctx.pages()) watch(p)
    }
    const callbacks = new Map()
    let serial = 0
    socket.onmessage = (ev) => {
      const { id, result, error } = JSON.parse(ev.data)
      if (!callbacks.has(id)) return
      const { resolve, reject } = callbacks.get(id)
      callbacks.delete(id)
      if (error || result?.exceptionDetails)
        reject(Error(error?.message || result.exceptionDetails.exception?.description || 'test eval failed'))
      else resolve(result.result.value)
    }
    async function evaluate(fn) {
      const expression = '(' + String(fn) + ')(process.mainModule.require("electron"))'
      return new Promise((resolve, reject) => {
        const id = ++serial
        callbacks.set(id, { resolve, reject })
        socket.send(
          JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: { expression, awaitPromise: true, returnByValue: true },
          }),
        )
      })
    }
    return {
      evaluate,
      ports: [Number(new URL(control).port), Number(new URL(debug).port)],
      context: () => browser.contexts()[0],
      process: () => proc,
      detach() {
        socket.close()
      },
      async close() {
        if (proc.exitCode !== null || proc.signalCode) return
        await evaluate(({ app }) => {
          setTimeout(() => app.quit(), 80)
        }).catch(() => {})
        socket.close()
        await Promise.race([once(proc, 'exit'), sleep(12000, null, { ref: false })])
        if (proc.exitCode === null) proc.kill()
      },
    }
  } catch (e) {
    proc.kill()
    throw e
  }
}
