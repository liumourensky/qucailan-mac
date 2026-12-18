import { Gateway } from '../src/main/gateway.ts'
import { defaults } from '../src/shared/studio.ts'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
const checks = []
for (const status of [
  400,
  401,
  402,
  403,
  404,
  408,
  413,
  422,
  429,
  500,
  502,
  503,
  504,
  'blank',
  'cut',
  'blankField',
  'ok',
  'noFinish',
]) {
  const value = randomUUID()
  let prompt, redirect
  const gateway = new Gateway(
    { ...defaults, enabled: true },
    { read: () => ({ url: defaults.url, key: value }), write() {} },
    async (url, setup) => {
      const body = JSON.parse(setup.body)
      prompt =
        body.thinking?.type === 'disabled' &&
        body.response_format?.type === 'json_object' &&
        !JSON.stringify(body).includes(value)
      redirect = setup.redirect === 'error'
      const text =
        status === 'blank'
          ? ' '.repeat(1024)
          : JSON.stringify({ text: status === 'blankField' ? '   ' : '结果 ' + value })
      return Response.json(
        typeof status === 'number'
          ? { error: value }
          : {
              choices: [
                {
                  message: { content: text },
                  finish_reason: status === 'noFinish' ? undefined : status === 'cut' ? 'length' : 'stop',
                },
              ],
            },
        { status: typeof status === 'number' ? status : 200 },
      )
    },
  )
  const v = await gateway.request('group', '课堂笔记 ' + value)
  checks.push({
    status,
    notice: v.notice,
    online: v.online,
    pass: !!prompt && redirect && v.online === (status === 'ok') && !JSON.stringify(v).includes(value),
  })
}
if (checks.some(x=>!x.pass)) throw Error('gateway matrix failed')
console.log(
  'Gateway',
  checks.length,
  checks.filter((x) => !x.pass),
)
fs.writeFileSync(path.join(process.env.QCX_SHOTS, 'gate.json'), JSON.stringify(checks, null, 2))
