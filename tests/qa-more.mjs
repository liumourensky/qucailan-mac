import { launchPortable } from './portable.mjs'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { PNG } from 'pngjs'
const root = process.env.QA_ROOT,
  home = fs.mkdtempSync(path.join(root, '再验-')),
  base = path.join(home, '送菜包'),
  docs = path.join(base, '本课', 'docs')
const src = path.join(root, '再验.txt'),
  store = process.env.QCX_SHOTS
const app = await launchPortable(process.env.QCX_EXE, home),
  rows = []
const test = (id, name, pass, detail, z = 3) => {
  rows.push({ id, z, name, pass: !!pass, detail })
  console.log(id, !!pass, detail)
  fs.writeFileSync(path.join(store, 'extra.json'), JSON.stringify(rows, null, 2))
}
try {
  let ui
  for (let i = 0; !ui && i < 100; i++) {
    ui = app
      .context()
      .pages()
      .find((x) => x.url().endsWith('index.html'))
    await wait(80)
  }
  await ui.locator('.hero').waitFor({ timeout: 6500 })
  const call = (k, v) => ui.evaluate(([k, v]) => window.qcx.call(k, v), [k, v])
  const d = (op, v = {}) => call('delivery', { op, ...v })
  await call('settings', { accepted: true })
  fs.writeFileSync(src, 'QA-illustration')
  await call('drop', [src])
  const seed = (await call('init')).items[0].id
  const save = async (name, data, images) =>
    (await call('studio', { op: 'save', job: randomUUID(), id: seed, type: 'md', name, data, images }))[0]
  const plan = (ids, v = {}) =>
    d('preview', {
      request: { ids, topic: '本课', policy: 'rename', channel: 'folder', originals: false, note: '', ...v },
    })
  const submit = (p) => d('submit', { id: p.id, confirm: true })
  const pic = (color) => {
    const g = new PNG({ width: 48, height: 24 })
    g.data.fill(color)
    return PNG.sync.write(g)
  }
  const one = pic(255),
    two = pic(84)
  const art = await save('图文', '![图](images/img-1.png)', { 'img-1.png': Array.from(one) })
  await d('start')
  const r1 = await submit(await plan([art]))
  const p = path.join(docs, art, 'images', 'img-1.png')
  test('C05', '成品首次投递保留插图相对路径', fs.existsSync(p) && fs.readFileSync(p).equals(one), {
    count: r1.result?.count,
  })
  fs.writeFileSync(p, two)
  const r2 = await plan([art])
  const sent = await submit(r2)
  const doc = path.join(base, '本课', r2.entries.find((x) => x.name.endsWith('.md')).name)
  const link = fs.readFileSync(doc, 'utf8').match(/\(([^)]+)\)/)[1]
  const linked = path.join(path.dirname(doc), link)
  test(
    'C06',
    '整组编号后新文档的实际引用字节与入篮一致，旧图不变',
    sent.result?.count === 2 && fs.readFileSync(linked).equals(one) && fs.readFileSync(p).equals(two),
    {
      actions: r2.entries.map((x) => x.action),
      linkedIsNew: fs.readFileSync(linked).equals(one),
      oldKept: fs.readFileSync(p).equals(two),
      result: sent.result?.result,
    },
  )
  const r3 = await submit(await plan([art]))
  test('C07', '插图冲突不变时再次投递幂等', r3.result?.count === 0, {
    count: r3.result?.count,
    numberedCopies: fs.readdirSync(path.dirname(p)).length - 1,
  })
  const txt = await save('教案', '作业')
  fs.writeFileSync(path.join(docs, '教案.md'), '')
  const pre = await plan([txt], { policy: 'overwrite' })
  const over = await submit(pre)
  test(
    'F18',
    '覆盖已明确确认的零字节旧文件',
    over.result?.count === 1,
    {
      precheck: pre.entries?.[0].action,
      rejected: !!over.error,
      afterBytes: fs.statSync(path.join(docs, '教案.md')).size,
    },
    4,
  )
  const dup = await plan([txt], { channel: 'zip', topic: '甲' })
  const first = await submit(dup)
  const b = await plan([art], { channel: 'zip', topic: '甲', policy: 'skip' })
  const second = await submit(b)
  test(
    'C08',
    '同名跳过显示可区分的摘要来源',
    !!second.result && (!second.result.hash || second.result.hash !== first.result.hash),
    { action: second.result?.result, hashEqualsPrior: second.result?.hash === first.result?.hash },
  )
  const blank = await plan([txt], { channel: 'zip', topic: '排错' })
  const tmp = path.join(base, blank.filename)
  fs.writeFileSync(tmp, 'test')
  const res = await submit(blank)
  test(
    'F19',
    '预检后目标新出现时不覆盖',
    !!res.error && fs.readFileSync(tmp, 'utf8') === 'test',
    { rejected: !!res.error },
    4,
  )
  const normal = await plan([txt], { channel: 'zip', topic: '标签', note: '普通教学文字' })
  await submit(normal)
  await ui.locator('button.basket').click()
  const press = (t) => ui.getByText(t, { exact: true }).first().click()
  await press('全选')
  await press('一键送菜')
  await press('历史台账')
  await wait(400)
  await ui.screenshot({ path: path.join(store, 'conflict-log.png') })
} finally {
  await app.close()
}

if (!rows.length || rows.some(x=>!x.pass)) throw Error('Failed cases: '+JSON.stringify(rows.filter(x=>!x.pass)))
