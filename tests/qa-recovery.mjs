import { launchPortable } from './portable.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const t = process.env.QA_ROOT,
  exe = process.env.QCX_EXE,
  results = []
const digest = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const record = (id, name, pass, detail) => {
  results.push({ z: 4, id, name, pass, detail })
  console.log(id, pass, detail)
  fs.writeFileSync(path.join(process.env.QCX_SHOTS, 'recovery.json'), JSON.stringify(results, null, 2))
}
for (const mode of ['normal', 'missing', 'corrupt', 'cancel']) {
  const dir = fs.mkdtempSync(path.join(t, '复原-')),
    home = path.join(dir, 'profile'),
    base = path.join(home, '送菜包'),
    src = path.join(dir, '测试.txt')
  let app, ui, call, d
  async function launch() {
    app = await launchPortable(exe, home)
    for (let j = 0; j < 80; j++) {
      ui = app
        .context()
        .pages()
        .find((x) => x.url().endsWith('index.html'))
      if (ui) break
      await wait(100)
    }
    await ui.locator('.hero').waitFor({ timeout: 6000 })
    call = (k, v) => ui.evaluate(([k, v]) => window.qcx.call(k, v), [k, v])
    d = (op, x = {}) => call('delivery', { op, ...x })
    await call('settings', { accepted: true })
    return d('start')
  }
  try {
    fs.writeFileSync(src, '原始题干')
    await launch()
    await call('drop', [src])
    const item = (await call('init')).items[0]
    const ids = []
    for (let i = 0; i < 38; i++) {
      const x = await call('studio', {
        op: 'save',
        job: randomUUID(),
        id: item.id,
        name: '章节' + i,
        type: 'md',
        data: '候选版本' + i + '\n' + 'abcdef'.repeat(3000),
      })
      ids.push(x[0])
    }
    const topic = '恢复课题',
      docs = path.join(base, topic, 'docs')
    fs.mkdirSync(docs, { recursive: true })
    const target = path.join(docs, '章节0.md')
    fs.writeFileSync(target, '既有教师批注')
    const old = digest(target)
    const request = { ids, topic, channel: 'folder', policy: 'overwrite', originals: false, note: '' }
    const plan = await d('preview', { request })
    assert.ok(plan.id && plan.overwrite)
    const stage = path.join(base, '.staging-' + plan.id),
      backup = path.join(stage, 'old-0')
    const pending = d('submit', { id: plan.id, confirm: true }).catch(() => null)
    let hit = false
    for (let j = 0; j < 8000; j++) {
      if (fs.existsSync(backup) && fs.existsSync(target)) {
        hit = true
        break
      }
      await wait(2)
    }
    assert.ok(hit)
    if (mode === 'cancel') {
      await d('cancel')
      const failed = await pending
      record(
        'F17',
        '覆盖落位过程中途取消，多件回退旧件',
        !!failed?.error &&
          fs.existsSync(target) &&
          digest(target) === old &&
          fs.readdirSync(docs).length === 1 &&
          !fs.existsSync(stage),
        { remaining: fs.readdirSync(docs).length, stage: fs.existsSync(stage) },
      )
    } else {
      const child = app.process(),
        end = once(child, 'exit')
      app.detach()
      child.kill('SIGKILL')
      await end
      await pending
      await wait(500)
      assert.ok(fs.existsSync(backup) && digest(backup) === old && fs.existsSync(target))
      const files = fs.readdirSync(docs).length
      if (mode === 'missing') fs.unlinkSync(backup)
      if (mode === 'corrupt') fs.writeFileSync(backup, '损坏的故障样本')
      const state = await launch()
      const detail = {
        atKill: files,
        remaining: fs.readdirSync(docs).length,
        targetExists: fs.existsSync(target),
        priorRestored: fs.existsSync(target) && digest(target) === old,
        pending: state.blocked,
        stage: fs.existsSync(stage),
        sourceOK: digest(path.join(home, '_originals', item.id, '测试.txt')) === digest(src),
        history: state.history.length,
      }
      const ok =
        detail.priorRestored && !detail.pending && detail.remaining === 1 && !detail.stage && detail.sourceOK
      if (mode === 'normal') record('F14', '多件覆盖后强杀，正常备份恢复', ok, detail)
      else {
        if (
          !state.blocked ||
          !state.issues?.length ||
          !detail.stage ||
          !detail.targetExists ||
          detail.priorRestored
        )
          throw Error('未保留现场')
        if (mode === 'missing') {
          await ui.locator('button.basket').click()
          await ui.getByText('全选', { exact: true }).first().click()
          await ui.getByText('一键送菜', { exact: true }).first().click()
          await ui.locator('.recovery').waitFor({ timeout: 8000 })
          await wait(300)
          await ui.screenshot({ path: path.join(process.env.QCX_SHOTS, 'recover.png') })
          await ui.keyboard.press('Escape')
          await wait(200)
        }
        const first = await d('recover')
        if (!first.error || !fs.existsSync(stage)) throw Error('误清理')
        fs.writeFileSync(backup, '既有教师批注')
        const recovered = await d('recover'),
          again = await d('recover')
        detail.repaired = !!(
          !recovered.blocked &&
          !again.blocked &&
          digest(target) === old &&
          !fs.existsSync(stage) &&
          fs.readdirSync(docs).length === 1
        )
        if (!detail.repaired) throw Error('补回旧件后未恢复')
        record(
          mode === 'missing' ? 'F15' : 'F16',
          mode === 'missing' ? '强杀后备份丢失应保留目标并报警' : '强杀后备份字节损坏应阻断恢复',
          ok || (detail.pending && detail.targetExists && detail.stage),
          detail,
        )
      }
    }
  } finally {
    if (app && app.process().exitCode === null && !app.process().signalCode) await app.close()
  }
}

if (!results.length || results.some(x=>!x.pass)) throw Error('Failed cases: '+JSON.stringify(results.filter(x=>!x.pass)))
