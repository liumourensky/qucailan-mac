import fs from 'node:fs'
import path from 'node:path'
import { guard, DishError } from './dishzip.ts'
import os from 'node:os'
import http from 'node:http'
export const vault = '02_加工素材库'
export function checkDir(p: string) {
  guard(
    path.isAbsolute(p) &&
      !p.startsWith('\\\\') &&
      fs.lstatSync(p).isDirectory() &&
      !fs.lstatSync(p).isSymbolicLink(),
    '请选择本地真实目录，不能使用链接',
  )
  for (let d = path.resolve(p); path.dirname(d) !== d; d = path.dirname(d))
    guard(!fs.lstatSync(d).isSymbolicLink(), '请选择不含链接的目录')
  return path.resolve(p)
}
export async function receiver(selected?: string) {
  const options = selected
    ? [selected]
    : [
        process.env.QUANKE_RUNTIME_FILE,
        ...[
          path.join(os.homedir(), 'Library', 'Application Support'),
          path.join(os.homedir(), 'Library', 'Application Support', '学科厨房', 'data', 'electron_user'),
          path.join(os.homedir(), 'AppData', 'Local'),
          path.join('/Applications', '学科厨房.app', 'Contents', 'MacOS', 'data', 'electron_user'),
          process.env.LOCALAPPDATA,
          process.env.QUANKE_HOME && path.join(process.env.QUANKE_HOME, 'electron_user'),
        ]
          .filter(Boolean)
          .flatMap((p) => ['runtime.json', 'runtime_gui.json'].map((n) => path.join(p!, 'Quanke', n))),
      ]
  const file = options.find((x) => x && fs.existsSync(x))
  guard(file, '厨房未启动或未发布运行文件，可改用离线包')
  try {
    checkDir(path.dirname(file))
    const st = fs.lstatSync(file)
    guard(
      st.isFile() && (!process.getuid || st.uid === process.getuid()) &&
        !st.isSymbolicLink() &&
        st.size < 8192 &&
        /^runtime(_gui)?\.json$/i.test(path.basename(file)),
    )
    const { port, pid, token, api_version } = JSON.parse(fs.readFileSync(file, 'utf8'))
    guard(
      Number.isInteger(port) &&
        port > 0 &&
        port <= 65535 &&
        Number.isSafeInteger(pid) &&
        pid > 0 &&
        String(api_version) === '2' &&
        /^[a-zA-Z0-9_-]{20,256}$/.test(token),
    )
    process.kill(pid, 0)
    const call = async (route: string, body?: any, method = body ? 'POST' : 'GET'): Promise<any> =>
      new Promise((resolve, reject) => {
        const data = body ? Buffer.from(JSON.stringify(body)) : null,
          err = () => reject(new DishError('厨房未响应或拒收，请核对工作区并重试'))
        const h: Record<string, string> = { Origin: 'http://127.0.0.1:' + port, Connection: 'close' }
        if (route !== '/health') h['X-Quanke-Token'] = token
        if (data) {
          h['Content-Length'] = String(data.length)
          h['Content-Type'] = 'application/json'
        }
        const req = http.request(
          { hostname: '127.0.0.1', port, path: '/api' + route, headers: h, method, agent: false },
          (res) => {
            const bytes: Buffer[] = []
            let size = 0
            res.on('data', (b) => {
              if ((size += b.length) > 8 * 1024 ** 2) res.destroy()
              else bytes.push(b)
            })
            res.on('error', err)
            res.on('aborted', err)
            res.on('end', () => {
              try {
                const j = JSON.parse(Buffer.concat(bytes).toString())
                if (res.statusCode !== 200 || j.ok === false) err()
                else resolve(j)
              } catch {
                err()
              }
            })
          },
        )
        req.setTimeout(route.includes('reindex') ? 60000 : 5000, () => req.destroy())
        req.on('error', err)
        req.end(data)
      })
    const health = await call('/health')
    guard(health.ok && health.service === 'quanke')
    const home = checkDir((await call('/status')).home)
    const base = checkDir(path.join(home, vault))
    const lessons = await call('/lessons')
    guard(Array.isArray(lessons.lessons))
    return {
      base,
      file,
      home,
      call,
      lessons: lessons.lessons.map((x: any) => ({ id: x.id, title: x.title })),
      version: health.version,
    }
  } catch {
    throw new DishError('厨房未启动、版本不兼容或运行文件失效，可切换离线包')
  }
}
