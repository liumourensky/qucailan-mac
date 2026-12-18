import { launchPortable } from './portable.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { inspect } from '../src/main/dishzip.ts'
const home = fs.mkdtempSync(path.join(os.tmpdir(), '试用送菜-')),
  out = process.env.QCX_SHOTS
fs.mkdirSync(out, { recursive: true })
const app = await launchPortable(process.env.QCX_EXE, home)
let ui
const errors = []
try {
  for (let i = 0; i < 100 && !ui; i++) {
    ui = app
      .context()
      .pages()
      .find((p) => p.url().endsWith('/index.html'))
    await pause(80)
  }
  ui.on('console', (m) => {
    if (m.type() === 'error') errors.push('console')
  })
  ui.on('pageerror', () => errors.push('pageerror'))
  ui.setDefaultTimeout(10000)
  const call = (k, v) => ui.evaluate(([k, v]) => window.qcx.call(k, v), [k, v])
  const click = (t) => ui.getByText(t, { exact: true }).first().click()
  const shot = async (n) => {
    await pause(450)
    assert.ok(await ui.locator('.dialog').evaluate((x) => x.scrollWidth <= x.clientWidth + 1))
    await ui.screenshot({ path: path.join(out, n + '.png'), scale: 'css' })
  }
  await ui.locator('.hero').waitFor()
  await call('settings', { accepted: true })
  const src = path.join(path.dirname(home), '教学样例-' + crypto.randomUUID() + '.txt')
  fs.writeFileSync(src, '折射实验原稿')
  try {
    await call('drop', [src])
  } finally {
    fs.unlinkSync(src)
  }
  const root = (await call('init')).items[0]
  for (const [name, data] of [
    ['实验记录', '记录入射角和折射角。'],
    ['光的折射', '学生版练习'],
    ['光的折射', '教师版练习'],
    ['记录副本', '记录入射角和折射角。'],
    ['课堂摘要', '观察光从空气斜射入水中的现象。'],
  ]) {
    const a = await call('studio', {
      op: 'save',
      id: root.id,
      job: crypto.randomUUID(),
      type: 'md',
      name,
      data,
    })
    assert.ok(a[0])
  }
  await ui.locator('button.basket').click()
  await click('全选')
  await click('一键送菜')
  await ui.getByLabel('课题名称').fill('八年级物理 · 光的折射')
  await ui.getByLabel('送菜说明').fill('实验探究课｜含教师版、学生版与观察记录')
  await click('生成预检单')
  await ui.locator('.dplan').waitFor()
  assert.ok((await ui.locator('.dtable').innerText()).includes('同内容跳过'))
  assert.ok((await ui.locator('.dtable').innerText()).includes('自动编号'))
  await ui.locator('.dtable').evaluate((x) => {
    x.scrollTop = x.scrollHeight
  })
  const clearControls = () =>
    ui.evaluate(() => {
      const button = document.querySelector('.dishBox .primary').getBoundingClientRect()
      const alerts = Array.from(document.querySelectorAll('.toast,.dialogNotice')).map((x) =>
        x.getBoundingClientRect(),
      )
      return (
        document.querySelector('.tableHead').getBoundingClientRect().bottom <=
          document.querySelector('.dtable').getBoundingClientRect().top + 1 &&
        alerts.every(
          (r) =>
            r.bottom <= button.top ||
            r.top >= button.bottom ||
            r.right <= button.left ||
            r.left >= button.right,
        )
      )
    })
  assert.ok(await clearControls(), '提示与表头不得遮挡操作区')
  await pause(2000)
  assert.ok(await clearControls(), '滚动后仍可操作')
  await shot('preflight')
  await click('确认送菜')
  await ui.locator('.dreceipt').waitFor()
  await shot('receipt')
  const folder = path.join(home, '送菜包'),
    name = fs.readdirSync(folder).find((x) => x.endsWith('.zip'))
  const m = await inspect(path.join(folder, name), new AbortController().signal)
  assert.equal(m.files.length, 4)
  assert.ok(!m.includesOriginals)
  fs.copyFileSync(path.join(folder, name), path.join(out, 'example.skdish.zip'))
  await ui.keyboard.press('Escape')
  await click('设置')
  await click('DeepSeek 与 WorkBuddy MCP')
  await ui.getByLabel('服务地址').waitFor()
  await shot('deepseek-s3')
  await click('WorkBuddy MCP')
  await ui.getByLabel('权限档位').selectOption('prepare')
  await ui.locator('.scope input').first().check()
  await click('应用授权')
  await ui.getByText('权限已生效', { exact: true }).waitFor()
  await shot('permissions')
  assert.equal(errors.length, 0)
  fs.writeFileSync(
    path.join(out, 'dispatch.json'),
    JSON.stringify(
      {
        count: m.files.length,
        errors,
        overflow: false,
        receipt: true,
        duplicate: true,
        rename: true,
        originals: m.includesOriginals,
      },
      null,
      2,
    ),
  )
  console.log('PASS dispatch')
} catch (e) {
  if (ui) await ui.screenshot({ path: path.join(out, 'bad-ui.png') })
  throw e
} finally {
  await app.close()
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 8 })
}
