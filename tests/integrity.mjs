// In a new, disposable copy only. Do not modify the tested installation.
import {execFileSync} from 'node:child_process'
import { launchPortable } from './portable.mjs'
import { mkdtempSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const tmp = mkdtempSync(join(tmpdir(), '自检 异常样本-'))
const copy = join(tmp, '取菜篮.app')
let app
try {
  const exe = process.env.QCX_EXE
  const dir = dirname(dirname(dirname(exe)))
  execFileSync('ditto',[dir,copy])
  const target = join(copy, 'Contents/Resources/models/rapid/keys.txt')
  const original = readFileSync(target)
  const changed = Buffer.from(original)
  changed[4] ^= 1
  writeFileSync(target, changed)
  app = await launchPortable(join(copy, 'Contents/MacOS',basename(exe)), join(tmp, 'profile'))
  let ui
  for (let i = 0; !ui && i < 70; i++) {
    ui = app
      .context()
      .pages()
      .find((p) => p.url().endsWith('/index.html'))
    await delay(90)
  }
  await ui.locator('.hero').waitFor({ timeout: 8000 })
  const call = (k, v) => ui.evaluate(([k, v]) => window.qcx.call(k, v), [k, v])
  await call('settings', { accepted: true })
  const img = join(tmp, '表格.png')
  const png = await ui.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 1400
    c.height = 750
    const g = c.getContext('2d')
    g.fillStyle = 'white'
    g.fillRect(0, 0, 1400, 750)
    g.fillStyle = 'black'
    g.font = 'bold 60px PingFang SC'
    g.fillText('物理课堂实验记录表', 80, 110)
    g.font = '52px PingFang SC'
    ;[
      ['实验对象', '测量温度', '实验时间'],
      ['冰块样品', '零下五度', '上午九点'],
      ['温水样品', '四十摄氏度', '上午十点'],
    ].forEach((r, i) => r.forEach((s, j) => g.fillText(s, 80 + 430 * j, 275 + 165 * i)))
    return c.toDataURL().split(',')[1]
  })
  writeFileSync(img, Buffer.from(png, 'base64'))
  await call('drop', [img])
  const id = (await call('init')).items.find((x) => x.name === '表格.png').id
  const self = () => call('studio', { op: 'checkEngine', job: randomUUID(), id })
  const recognize = () =>
    ui.evaluate(async (id) => {
      const data = await window.qcx.call('studio', { op: 'pixels', id })
      return await window.qcx.call('studio', { op: 'ocr', job: crypto.randomUUID(), id, data })
    }, id)
  const check = await self(),
    bad = await recognize()
  console.log('rejection', check.error, bad.error)
  assert.match(check.error, /模型校验失败/)
  assert.match(bad.error, /模型校验失败/)
  assert.ok(!bad.blocks)
  writeFileSync(target, original)
  const verified = await self()
  assert.equal(verified.models.length, 7)
  const result = await recognize()
  await ui.locator('button.basket').click()
  await ui.locator('.entry').filter({ hasText: '表格.png' }).first().getByText('轻编辑').click()
  await ui.getByText(/1400 × 750/).waitFor()
  await ui.getByText('识别当前画面', { exact: true }).click()
  await ui.locator('.inspector textarea').waitFor({ timeout: 30000 })
  await ui.getByText('导出 Markdown', { exact: true }).click()
  let output
  for (let i = 0; i < 80 && !output; i++) {
    await delay(100)
    output = (await call('init')).items.find((x) => x.parent && x.name.endsWith('.md'))
  }
  const table = readFileSync(join(tmp, 'profile', '_ready', output.id, output.name), 'utf8')
  console.log(table)
  assert.ok(
    table.includes('| 实验对象 | 测量温度 | 实验时间 |') &&
      table.includes('| 温水样品 | 四十摄氏度 | 上午十点 |') &&
      table.includes('---'),
  )
  const report = {
    table,
    selfCheck: check.error,
    onOcr: bad.error,
    blocked: !bad.blocks,
    modelsAfterRepair: verified.models.length,
    blocks: result.blocks,
  }
  writeFileSync(join(process.env.QCX_SHOTS, 'integrity.json'), JSON.stringify(report, null, 2))
  console.log(
    '恢复后',
    verified.models.length,
    '个模型',
    result.blocks.map((x) => x.text),
  )
  assert.ok(result.blocks.some(b=>b.box.length===4 && b.score>=0.85 && b.text.includes('实验')))
} finally {
  if (app) await app.close()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 })
}
