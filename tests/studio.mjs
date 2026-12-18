import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { deflateSync, inflateSync } from 'node:zlib'
const req = createRequire(import.meta.url)
const { PDFDocument } = req('pdf-lib')

import { launchPortable } from './portable.mjs'
import { fixtures, probe } from './media-fixture.mjs'
import { zipSync, strToU8 } from 'fflate'
import fs from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { randomUUID, createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import path from 'node:path'
import os from 'node:os'
const exe = process.env.QCX_EXE,
  out = process.env.QCX_SHOTS
fs.mkdirSync(out, { recursive: true })
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qcx-s2-')),
  home = path.join(tmp, 'profile'),
  files = path.join(tmp, 'samples')
fs.mkdirSync(files)
const hash = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const checks = [],
  errors = []
function check(name, v) {
  checks.push({ name, pass: !!v })
  console.log(v ? 'PASS' : 'FAIL', name)
  if (!v) process.exitCode = 1
}
const app = await launchPortable(exe, home)
let cli
try {
  let ui
  for (let i = 0; i < 80 && !ui; i++) {
    ui = app
      .context()
      .pages()
      .find((p) => p.url().endsWith('/index.html'))
    await wait(100)
  }
  ui.on('console', (x) => {
    if (x.type() === 'error') errors.push('console')
  })
  ui.on('pageerror', (x) => errors.push('pageerror'))
  ui.setDefaultTimeout(12000)
  const call = (k, v) => ui.evaluate(([k, v]) => window.qcx.call(k, v), [k, v])
  const api = (op, x = {}) => call('studio', { op, job: randomUUID(), ...x })
  const snap = () => call('init')
  const click = async (t) => ui.getByText(t, { exact: true }).first().click()
  const shot = async (n) => {
    await wait(550)
    await ui.screenshot({ path: path.join(out, n + '.png'), scale: 'css' })
    const primaries = await ui.evaluate(() => {
      const scope = [...document.querySelectorAll('.dialog')].at(-1) || document.querySelector('main')
      return [...scope.querySelectorAll('button.primary')].filter(b=>b.getClientRects().length).map(b=>b.textContent)
    })
    assert.ok(primaries.length <= 1, n+' has multiple primary actions: '+primaries.join(', '))
  }
  await ui.locator('.hero').waitFor()
  await call('settings', { accepted: true })
  fixtures(tmp)
  const ff = path.join(path.join(path.dirname(exe), '../Resources/bin'), 'ffmpeg')
  fs.copyFileSync(path.join(tmp, 'lesson.mp4'), path.join(files, '折射演示.mp4'))
  execFileSync(
    ff,
    [
      '-loglevel',
      'error',
      '-i',
      path.join(tmp, 'lesson.mp4'),
      '-vn',
      '-af',
      "volume='0.12+0.8*abs(sin(2*PI*t/1.6))':eval=frame",
      path.join(files, '听力.m4a'),
    ],
    { windowsHide: true },
  )
  const img = Buffer.from(
    await ui.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 1440
      c.height = 900
      const g = c.getContext('2d')
      g.fillStyle = '#ffffff'
      g.fillRect(0, 0, 1440, 900)
      g.fillStyle = '#12685e'
      g.fillRect(0, 0, 1440, 12)
      g.font = 'bold 62px PingFang SC'
      g.fillText('课堂练习　光的折射', 72, 122)
      g.fillStyle = '#20313a'
      g.font = '44px PingFang SC'
      g.fillText('一束光从空气斜射入水中，折射角如何变化？', 72, 226)
      g.fillStyle = '#d3edf5'
      g.fillRect(110, 495, 1120, 200)
      g.strokeStyle = '#1677a2'
      g.lineWidth = 6
      g.beginPath()
      g.moveTo(110, 495)
      g.lineTo(1230, 495)
      g.stroke()
      g.strokeStyle = '#344852'
      g.setLineDash([12, 12])
      g.beginPath()
      g.moveTo(655, 270)
      g.lineTo(655, 719)
      g.stroke()
      g.setLineDash([])
      g.strokeStyle = '#e45434'
      g.beginPath()
      g.moveTo(360, 304)
      g.lineTo(655, 495)
      g.lineTo(780, 675)
      g.stroke()
      g.fillStyle = '#20313a'
      g.fillText('空气', 140, 466)
      g.fillText('水', 140, 560)
      g.fillText('参考答案　折射角小于入射角。', 90, 812)
      g.font = 'italic 58px Times New Roman'
      g.fillText('x² + y² = r²', 980, 811)
      return c.toDataURL().split(',')[1]
    }),
    'base64',
  )
  fs.writeFileSync(path.join(files, '光学练习.png'), img)
  fs.writeFileSync(path.join(files, '教材.txt'), '光的折射定律。学生观察玻璃砖。')
  function pdf(n) {
    let s = '%PDF-1.4\n',
      offsets = []
    const add = (x) => {
      offsets.push(s.length)
      s += offsets.length + ' 0 obj\n' + x + '\nendobj\n'
    }
    add('<< /Type /Catalog /Pages 2 0 R >>')
    add(
      '<< /Type /Pages /Count ' +
        n +
        ' /Kids [' +
        Array.from({ length: n }, (_, j) => 3 + j * 2 + ' 0 R').join(' ') +
        '] >>',
    )
    for (let j = 0; j < n; j++) {
      add(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
          (420 + j * 20) +
          ' 540] /Resources << >> /Contents ' +
          (4 + j * 2) +
          ' 0 R >>',
      )
      const code = '0.1 0.' + (4 + j) + ' 0.65 rg 20 340 380 160 re f\n'
      add('<< /Length ' + code.length + ' >>\nstream\n' + code + 'endstream')
    }
    const x = s.length
    s +=
      'xref\n0 ' +
      (offsets.length + 1) +
      '\n0000000000 65535 f \n' +
      offsets.map((i) => String(i).padStart(10, '0') + ' 00000 n \n').join('') +
      'trailer\n<< /Root 1 0 R /Size ' +
      (offsets.length + 1) +
      ' >>\nstartxref\n' +
      x +
      '\n%%EOF'
    return s
  }
  fs.writeFileSync(path.join(files, '试卷.pdf'), pdf(3))
  fs.writeFileSync(path.join(files, '附页.pdf'), pdf(1))
  for (const [ext, f] of [
    ['docx', 'word/document.xml'],
    ['pptx', 'ppt/slides/slide1.xml'],
    ['xlsx', 'xl/worksheets/sheet1.xml'],
  ])
    fs.writeFileSync(
      path.join(files, '课件.' + ext),
      zipSync({
        [f]: strToU8(
          '<doc><p><t>光的折射</t></p><row><c>光的折射</c></row><tbl><tr><tc><p><t>光线</t></p></tc><tc><p><t>方向</t></p></tc></tr><tr><tc><p><t>折射</t></p></tc><tc><p><t>入水</t></p></tc></tr></tbl></doc>',
        ),
        [f.split('/')[0] + '/media/photo.png']: img,
      }),
    )
  await call('drop', [files])
  const items = (await snap()).items
  check('九份独立素材导入', items.length === 9)
  const find = (n) => items.find((x) => x.name === n),
    file = (x) => path.join(home, x.parent ? '_ready' : '_originals', x.id, x.name)
  const originals = items.map((x) => hash(file(x)))
  const basket = async () => {
    if (!(await ui.locator('.dialog.basket').count())) await ui.locator('button.basket').click()
  }
  const edit = async (name) => {
    await basket()
    await ui.locator('.entry').filter({ hasText: name }).first().getByText('轻编辑').click()
    await ui.locator('.studio').waitFor()
  }
  const back = async () => ui.locator('.studioBar button').first().click()
  const ready = async (suffix, n = 1) => {
    for (let i = 0; i < 65; i++) {
      const arr = (await snap()).items.filter((x) => x.parent && x.name.endsWith(suffix))
      if (arr.length >= n) return arr
      await wait(120)
    }
    return []
  }
  await edit('光学练习.png')
  await ui.getByText(/1440 × 900/).waitFor()
  const canvas = ui.locator('canvas[aria-label="编辑画布"]')
  async function draw(a, b, x, y) {
    const r = await canvas.boundingBox()
    await ui.mouse.move(r.x + a * r.width, r.y + b * r.height)
    await ui.mouse.down()
    await ui.mouse.move(r.x + x * r.width, r.y + y * r.height, { steps: 4 })
    await ui.mouse.up()
  }
  await click('马赛克')
  await draw(0.215, 0.829, 0.495, 0.93)
  await click('框选')
  await draw(0.055, 0.824, 0.525, 0.942)
  await click('箭头')
  await draw(0.73, 0.42, 0.53, 0.535)
  await click('编号')
  await draw(0.75, 0.4, 0.75, 0.4)
  await wait(3080)
  await shot('image')
  await click('图层 · 3')
  await click('2 · 框选')
  check('图层多选', (await ui.locator('.inspector .choices button.picked').count()) >= 2)
  await draw(0.75, 0.4, 0.5, 0.5)
  await click('撤销')
  await click('旋转')
  check('图片旋转', await canvas.evaluate((c) => c.width === 900))
  await click('撤销')
  check('图片撤销', await canvas.evaluate((c) => c.width === 1440))
  await click('居中裁剪')
  await click('保存 PNG 副本')
  const pics = await ready('.png')
  check('裁剪后输出 PNG', pics.length && fs.readFileSync(file(pics[0])).readUInt32BE(20) === 810)
  await click('还原原件')
  check('还原原始画布', await canvas.evaluate((c) => c.height === 900))
  await click('四点矫正')
  await draw(0.04, 0.04, 0.11, 0.12)
  await click('应用矫正')
  check('四点透视应用', await canvas.evaluate((c) => c.width < 1440 && c.height < 900))
  await click('撤销')
  await click('去红蓝笔迹')
  check(
    '红色射线及蓝线去除，黑色题干保留',
    await canvas.evaluate((c) => {
      const g = c.getContext('2d'),
        p = (x, y) => g.getImageData(x, y, 1, 1).data
      return (
        p(400, 330)[1] > 245 &&
        p(305, 495)[0] > 245 &&
        g.getImageData(70, 180, 900, 60).data.some((v, i) => i % 4 === 0 && v < 60)
      )
    }),
  )
  await click('去阴影白底')
  await click('还原原件')
  await click('识别当前画面')
  await ui.locator('.inspector textarea').waitFor({ timeout: 35000 })
  const idPic = find('光学练习.png').id
  const sample = async () =>
    ui.evaluate(async (id) => {
      const data = await window.qcx.call('studio', { op: 'pixels', id })
      return await window.qcx.call('studio', { op: 'ocr', id, data, job: crypto.randomUUID() })
    }, idPic)
  const initial = await sample(),
    warm = await sample()
  fs.writeFileSync(
    path.join(out, 'recognition.json'),
    JSON.stringify(
      { blocks: warm.blocks, width: warm.width, height: warm.height, reused: initial.engine === warm.engine },
      null,
      2,
    ),
  )
  check(
    '常驻进程复用且文本四角及置信度有效',
    initial.engine === warm.engine &&
      warm.blocks.some((b) => b.text.includes('折射') && b.score > 0.7 && b.box.length === 4),
  )
  check(
    'MFD 检测与 MFR 公式解码',
    warm.blocks.some((b) => b.kind === 'math' && b.detection > 0 && b.text.includes('=') && b.text.includes('^')),
  )
  check(
    'KaTeX 预览与叠框',
    (await ui.locator('.mathPreview .katex').count()) && (await ui.locator('[data-ocr=text]').count()) > 0,
  )
  await shot('ocr')
  await click('导出 Markdown')
  const readback = (await ready('识别_光学练习.md'))[0]
  check(
    '试卷 Markdown 保留文字与数学定界符',
    !!readback && /折射[\s\S]+\$x[\s\S]+=.+\$/.test(fs.readFileSync(file(readback), 'utf8')),
  )
  await draw(0.25, 0.23, 0.25, 0.23)
  check('叠框点选题干', (await ui.getByLabel('校对选中块').inputValue()).includes('入水'))

  await back()
  await edit(pics[0].name)
  await ui.getByText(/1440 × 810/).waitFor()
  await click('还原原件')
  await ui.getByText(/1440 × 900/).waitFor()
  check('成品可追溯还原原图', true)
  await back()
  await edit('折射演示.mp4')
  await ui.locator('.wave').waitFor()
  await click('课堂 MP4')
  await ui.locator('.film').waitFor()
  const wave = ui.locator('.wave')
  async function position(v) {
    const p = await wave.boundingBox()
    await ui.mouse.click(p.x + p.width * v, p.y + p.height * 0.7)
    await wait(150)
  }
  await position(0.33)
  await click('刀片拆分')
  await position(0.67)
  await click('刀片拆分')
  await ui.locator('.sequence button').nth(1).click()
  await click('删段')
  await click('后移')
  await shot('timeline')
  await click('生成成品')
  const merged = (await ready('_拼接.mp4'))[0]
  const sequence = await ui.locator('.sequence button').allTextContents()
  const joined = merged && probe(file(merged))
  fs.writeFileSync(path.join(out, 'joined.json'), JSON.stringify({sequence,joined},null,2))
  console.log({sequence, duration:joined?.format?.duration})
  check(
    '删中段重排后导出约 4 秒',
    sequence.length === 2 &&
      !!joined && joined.streams.some(s=>s.codec_name==='h264') && joined.streams.some(s=>s.codec_name==='aac') &&
      Math.abs(+joined.format.duration - 4) < 0.2,
  )
  await shot('video')
  const vid = find('折射演示.mp4')
  const media = { regions: [{ a: 0, b: 3 }], volume: 0.8, rate: 1, fade: 0 }
  for (const mode of ['copy', 'mp4', 'frame', 'mute', 'mp3']) {
    const result = await api('media', { id: vid.id, media: { ...media, mode } })
    const x = (await snap()).items.find((x) => x.id === result[0])
    if (!x) {
      check(mode + ' 输出', false)
      continue
    }
    const parsed = probe(file(x))
    const names = parsed.streams.map((x) => x.codec_name)
    check(
      '媒体轨道 ' + mode,
      mode === 'mp3'
        ? names.includes('aac')
        : mode === 'frame'
          ? names.includes('png')
          : names.includes('h264') && names.includes('aac') === (mode !== 'mute'),
    )
    fs.writeFileSync(path.join(out, mode + '.json'), JSON.stringify(parsed, null, 2))
  }
  const longFile = path.join(tmp, '长演示.mp4')
  execFileSync(
    ff,
    ['-loglevel', 'error', '-stream_loop', '50', '-i', path.join(tmp, 'lesson.mp4'), '-c', 'copy', longFile],
    { windowsHide: true },
  )
  await call('drop', [longFile])
  const longVid = (await snap()).items.find((x) => x.name === '长演示.mp4')
  const transcode = (job) =>
    api('media', { id: longVid.id, job, media: { ...media, regions: [{ a: 0, b: 280 }], mode: 'mp4' } })
  const proc = app.process()
  const active = new Set()
  const host = mode => {
    if (mode==='network') return execFileSync('/usr/sbin/scutil',['--proxy'],{encoding:'utf8'})
    if (mode==='close') return proc.kill('SIGTERM')
    const rows=execFileSync('/bin/ps',['-axo','pid=,ppid=,comm='],{encoding:'utf8'}).trim().split('\n').map(x=>x.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    for (let n=0;n<6;n++)for(const [,id,ppid] of rows) if(+ppid===proc.pid||active.has(+ppid))active.add(+id)
    return JSON.stringify(rows.filter(x=>active.has(+x[1])).map(x=>({pid:+x[1],exe:path.basename(x[3])})))
  }
  const ffLive = async () => {
    for (let i = 0; i < 16; i++) {
      await wait(85)
      if (JSON.parse(host('children')).some((x) => x.exe.toLowerCase() === 'ffmpeg')) return true
    }
    return false
  }
  const token = randomUUID(),
    pending = transcode(token)
  check('取消前确认 FFmpeg 正在转码', await ffLive())
  await api('cancel', { job: token })
  const cancelled = await pending
  check('处理中途取消且无暂存', !!cancelled.error && !fs.readdirSync(path.join(home, '_basket')).length)
  await back()
  await edit('听力.m4a')
  await ui.locator('.wave').waitFor()
  await click('切分此段')
  const sliders = ui.locator('.inspector input[type=range]')
  for (const [i, n] of [0.8, 1.5, 0.2].entries())
    await sliders.nth(i).evaluate((el, x) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, x)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, n)
  await wait(3050)
  await shot('audio')
  await click('批量导出 M4A · 2')
  const sound = await ready('.m4a', 3)
  check('波形分段与编号输出', sound.filter((x) => /听力_0[12]/.test(x.name)).length === 2)
  fs.writeFileSync(
    path.join(out, 'slices.json'),
    JSON.stringify(
      sound.filter((x) => /听力_0[12]/.test(x.name)).map((x) => probe(file(x))),
      null,
      2,
    ),
  )
  check(
    '听力调速与淡入淡出导出',
    sound
      .filter((x) => /听力_0[12]/.test(x.name))
      .every((x) => Math.abs(+probe(file(x)).format.duration - 2) < 0.1) &&
      (await ui
        .locator('.inspector')
        .innerText()
        .then((x) => x.includes('0.2') && x.includes('0.8'))),
  )
  await back()
  const speech = path.join(tmp, '题间停顿.wav')
  execFileSync(
    ff,
    [
      '-v',
      'error',
      '-i',
      path.join(files, '听力.m4a'),
      '-af',
      "volume='if(between(t,1.2,2.1)+between(t,3.5,4.4),0,1)':eval=frame",
      speech,
    ],
    { windowsHide: true },
  )
  await call('drop', [speech])
  await edit('题间停顿.wav')
  await click('静音自动切题')
  await ui.locator('.sequence button').nth(2).waitFor()
  await wait(3000)
  await shot('silence')
  await click('批量导出 M4A · 3')
  const split = (await ready('.m4a', 6)).filter((x) => x.name.includes('题间停顿'))
  check(
    '静音检测切出三题并批量写入',
    split.length === 3 && split.every((x) => Number(probe(file(x)).format.duration) < 2),
  )
  await back()
  await edit('试卷.pdf')
  await ui.locator('.pages button').first().waitFor({ timeout: 8000 })
  await click('向后移')
  await ui.getByLabel('合并文档').selectOption(find('附页.pdf').id)
  await click('合并到末尾')
  await ui.getByText(/页面管理 · 4 页/).waitFor()
  await click('删除选页')
  await wait(2800)
  await shot('pdf')
  await click('保存所选 PDF')
  const p = await ready('.pdf')
  check('PDF 增删合并', p.length && fs.readFileSync(file(p[0])).subarray(0, 5).toString() === '%PDF-')
  await ui.getByLabel('输出页码').fill('1,3')
  await click('逐页拆分 PDF')
  check('PDF 拆分两页', (await ready('.pdf', 3)).length === 3)
  await click('导出高清 PNG')
  check(
    'PDF 高清图',
    (await ready('.png', 4)).filter((x) => fs.readFileSync(file(x)).readUInt32BE(16) === 2400).length === 2,
  )
  await click('转为 Markdown')
  await ui
    .locator('.output')
    .getByText(/第 1 \/ 2 页/)
    .waitFor({ timeout: 12000 })
  await click('取消任务')
  await ui.locator('.editGrid:not([inert])').waitFor({ timeout: 15000 })
  assert.equal(await ui.getByLabel('Markdown 正文').count(), 0)
  const startPdf = Date.now()
  await click('转为 Markdown')
  const timings = []
  let last = ''
  const field = ui.getByLabel('Markdown 正文')
  while (!(await field.isVisible()) && Date.now() - startPdf < 60000) {
    const line = await ui.locator('.output small').innerText()
    if (last !== line) {
      timings.push([Date.now() - startPdf, line])
      last = line
    }
    if (!(await ui.locator('.editGrid[inert]').count()) && Date.now() - startPdf > 900) break
    await wait(70)
  }
  const pdfTime = {
    ms: Date.now() - startPdf,
    stages: timings,
    cancelReturned: true,
    completed: await field.isVisible(),
  }
  fs.writeFileSync(path.join(out, 'pdf-progress.json'), JSON.stringify(pdfTime, null, 2))
  assert.ok(pdfTime.completed)
  await click('保存 Markdown')
  const notes = await ready('.md', 2)
  const exported = notes.find((x) => x.name.includes('试卷'))
  const links = exported
    ? [...fs.readFileSync(file(exported), 'utf8').matchAll(/\]\((images\/img-\d+\.png)\)/g)]
    : []
  check(
    'PDF 转文带本地页图',
    notes.length === 2 &&
      links.length === 2 &&
      links.every(
        (x) => fs.readFileSync(path.join(path.dirname(file(exported)), x[1])).readUInt32BE(16) === 1440,
      ),
  )
  await back()
  await edit(p[0].name)
  await ui.getByText(/页面管理 · 3 页/).waitFor()
  await ui.locator('.pages img').evaluateAll((xs) => Promise.all(xs.map((x) => x.decode())))
  const pages = await ui.locator('.pages img').evaluateAll((xs) => xs.map((x) => x.naturalHeight))
  check(
    '合并 PDF 重新打开且页序、页数正确',
    pages.length === 3 &&
      pages[0] > pages[1] &&
      pages[2] > pages[0] &&
      pages.join(',') === [440, 460, 420].map((w) => Math.round((182 * 540) / w)).join(','),
  )
  await back()
  for (const [n, ext] of ['docx', 'pptx', 'xlsx'].entries()) {
    await edit('课件.' + ext)
    await ui.getByLabel('Markdown 正文').waitFor()
    await click('保存 Markdown')
    const md = (await ready('.md', n + 3))[0]
    check(
      ext + ' 结构化与图片哈希一致',
      (ext === 'xlsx' || /\|\s*---/.test(fs.readFileSync(file(md), 'utf8'))) &&
        fs.readFileSync(file(md), 'utf8').includes('光的折射') &&
        hash(path.join(path.dirname(file(md)), 'images/img-1.png')) === hash(file(find('光学练习.png'))),
    )
    await back()
  }
  await edit('教材.txt')
  await click('摘要与校对')
  await click('本地生成草稿')
  await wait(240)
  await shot('assistant')
  await click('确认另存草稿')
  check('草稿确认落盘', (await ready('.md', 6)).length === 6)
  await ui.keyboard.press('Escape')
  await click('设置')
  await click('DeepSeek 与 WorkBuddy MCP')
  await ui.getByLabel('服务地址').waitFor()
  await click('保存并测试')
  await ui.getByText('本地模式', { exact: true }).waitFor()
  check('关闭 DeepSeek 时桌面连通测试本地返回', true)
  await wait(2550)
  await shot('deepseek')
  await click('WorkBuddy MCP')
  await ui.getByLabel('权限档位').waitFor()
  await shot('mcp')
  await ui.keyboard.press('Escape')
  const v = await api('state')
  const k = randomUUID()
  const stored = await api('config', { config: v.ai, key: k })
  check(
    '密钥 Keychain 加密与状态隔离',
    (stored.error && /加密不可用|钥匙串/.test(stored.error)) || stored.ai?.configured &&
      !JSON.stringify(stored).includes(k) &&
      !fs.readFileSync(path.join(home, 'profile', 'deepseek.bin')).includes(k) &&
      !(await api('backup')).includes(k),
  )
  check(
    '地址变更后无密钥',
    !(await api('config', { config: { ...v.ai, url: 'https://example.org' } })).ai.configured,
  )
  const id = find('教材.txt').id
  cli = spawn(exe, [path.join(path.dirname(exe), '../Resources/mcp.cjs')], {
    windowsHide: true,
    env: { ...process.env, QCX_HOME: home, ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1' },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const reader = createInterface({ input: cli.stdout })[Symbol.asyncIterator]()
  let seq = 0
  async function rpc(method, params = {}) {
    cli.stdin.write(JSON.stringify({ id: ++seq, jsonrpc: '2.0', method, params }) + '\n')
    const line = await Promise.race([reader.next(), wait(4000, undefined, { ref: false })])
    return JSON.parse(line.value).result
  }
  const tools = async () => (await rpc('tools/list')).tools
  const tool = (name, args) => rpc('tools/call', { name, arguments: args })
  await rpc('initialize', { protocolVersion: '2025-06-18' })
  check('MCP 默认关闭', !(await tools()).length)
  await api('permit', { level: 'read', ids: [id] })
  check(
    'MCP 仅授权检索',
    (await tools()).length === 2 && JSON.parse((await tool('basket_search', {})).content[0].text).length === 1,
  )
  check(
    '越权工具和路径参数被拒',
    (await tool('material_summary', { id })).isError &&
      (await tool('basket_search', { path: '..' })).isError &&
      (await tool('exec', {})).isError,
  )
  await api('permit', { level: 'prepare', ids: [id] })
  check(
    '仅允许指定 ID 的本地摘要',
    (await tool('material_summary', { id })).content[0].text.includes('折射') &&
      (await tool('material_summary', { id: vid.id })).isError,
  )
  check(
    'MCP 预检仅返回已授权材料',
    JSON.parse((await tool('preview_delivery', { topic: '声学', ids: [id] })).content[0].text).files.length === 1,
  )
  check(
    'MCP 严禁路径与未授权 ID',
    (await tool('export_delivery_bundle', { topic: '声学', ids: [id], path: 'secret' })).isError &&
      (await tool('preview_delivery', { topic: '声学', ids: [vid.id] })).isError,
  )
  const product = (await snap()).items.find((x) => x.parent && x.name.endsWith('.md')).id
  await api('permit', { level: 'prepare', ids: [product] })
  await tool('export_delivery_bundle', { topic: '声学', ids: [product] })
  const petition = (await api('state')).pending[0]
  check(
    'MCP 导出仅创建申请',
    petition.tool === 'export_delivery_bundle' &&
      !fs.existsSync(path.join(home, '送菜包', '声学.skdish.zip')) &&
      !!(await api('resolve', { ticket: petition.ticket, accept: true })).error,
  )
  const deliveryCall = (op, args = {}) =>
    ui.evaluate(([op, args]) => window.qcx.call('delivery', { op, ...args }), [op, args])
  await tool('export_delivery_bundle', { topic: '八年级 · 声学', ids: [product] })
  const ticketed = (await deliveryCall('start')).pending.find((x) => x.topic === '八年级 · 声学')
  const draft = await deliveryCall('preview', {
    request: { channel: 'zip', note: '', policy: 'rename', originals: false, ...ticketed },
  })
  check('MCP 带空格课题申请可预检', draft.count > 0 && draft.topic === '八年级_声学')
  const shipped = await deliveryCall('submit', { id: draft.id, confirm: false })
  check(
    '桌面确认后完成 MCP 申请并核销',
    shipped.result?.hash &&
      fs.existsSync(path.join(home, '送菜包', draft.filename)) &&
      !(await api('state')).pending.some((x) => x.ticket === ticketed.ticket),
  )
  const draft2 = await deliveryCall('preview', {
    request: { channel: 'zip', note: '', policy: 'rename', originals: false, ...petition },
  })
  await api('permit', { level: 'read', ids: [id] })
  check(
    'MCP 预检后撤权阻断提交',
    draft2.id &&
      !!(await deliveryCall('submit', { id: draft2.id, confirm: false })).error &&
      !fs.existsSync(path.join(home, '送菜包', draft2.filename)),
  )
  check(
    'MCP 撤权清空并禁用导出',
    !(await api('state')).pending.length &&
      (await tool('export_delivery_bundle', { topic: '声学', ids: [id] })).isError,
  )
  await api('permit', { level: 'prepare', ids: [id] })
  await tool('prepare_topic', { topic: '初中物理', ids: [id] })
  const st = await api('state')
  check(
    '归集请求先待确认',
    st.pending.length === 1 && !(await snap()).items.some((x) => x.name.startsWith('备菜_')),
  )
  await api('resolve', { ticket: st.pending[0].ticket, accept: true })
  check(
    '桌面确认后生成本地课题清单',
    (await snap()).items.some((x) => x.name.startsWith('备菜_')),
  )
  await api('rules', { rules: JSON.stringify({ version: 1, tools: ['basket_search'] }) })
  check('规则立即收紧', (await tools()).length === 1)
  fs.writeFileSync(path.join(home, 'workbuddy.rules.json'), '{')
  check('规则损坏自动禁用', !(await tools()).length)
  await api('reset')
  check('恢复默认关闭及审计', !(await tools()).length && (await api('state')).audit.length >= 5)
  const exit = once(cli, 'exit')
  cli.stdin.end()
  await Promise.race([exit, wait(6000, undefined, { ref: false })])
  check('stdio 关闭无子进程', cli.exitCode === 0)
  check(
    '全部原件哈希保持不变',
    items.every((v, i) => hash(file(v)) === originals[i]),
  )
  check('工作台页面与控制台错误为零', !errors.length)
  const paper = await PDFDocument.create(),
    page = paper.addPage([720, 450])
  page.drawImage(await paper.embedPng(img), { width: 720, height: 450 })
  const pdfpath = path.join(tmp, '折射测验.pdf')
  fs.writeFileSync(pdfpath, await paper.save())
  await call('drop', [pdfpath])
  await edit('折射测验.pdf')
  await click('截题与遮挡')
  const sheet = ui.getByLabel('截题画布')
  const area = async (a, b, c, d) => {
    const p = await sheet.boundingBox()
    await ui.mouse.move(p.x + p.width * a, p.y + p.height * b)
    await ui.mouse.down()
    await ui.mouse.move(p.x + p.width * c, p.y + p.height * d, { steps: 6 })
    await ui.mouse.up()
  }
  await click('盖白块')
  await area(0.2, 0.82, 0.5, 0.955)
  await click('全篇添加页眉与页码')
  await area(0.035, 0.058, 0.947, 0.802)
  await wait(3050)
  await shot('paper')
  await click('识别文字与公式')
  await ui.getByText(/识别校对 ·/).waitFor({ timeout: 25000 })
  check('PDF 截题中文返回', (await ui.locator('.blockList').innerText()).includes('折射'))
  await click('返回')
  await click('保存所选 PDF')
  const redact = (await ready('折射测验_编辑.pdf'))[0]
  await back()
  await edit(redact.name)
  await click('截题与遮挡')
  check(
    '写回后重新打开遮挡区仅白色像素',
    await sheet.evaluate((c) =>
      c
        .getContext('2d')
        .getImageData(0.22 * c.width, 0.84 * c.height, 0.25 * c.width, 0.09 * c.height)
        .data.every((v) => v === 255),
    ),
  )
  await area(0.04, 0.06, 0.91, 0.4)
  await click('送图片台精修')
  await ui.waitForFunction(() => document.querySelector('canvas[aria-label="编辑画布"]')?.width > 1000)
  check('截题送图片台再编辑', await ui.getByLabel('编辑画布').evaluate((c) => c.width > 1000 && c.height > 300))
  await back()
  const sub = path.join(tmp, '字幕测试.srt'),
    subvid = path.join(tmp, '原字幕.mp4')
  fs.writeFileSync(sub, '1\n00:00:00,200 --> 00:00:02,100\n物理课堂\n')
  execFileSync(
    ff,
    ['-v', 'error', '-i', path.join(files, '折射演示.mp4'), '-i', sub, '-c', 'copy', '-c:s', 'mov_text', subvid],
    { windowsHide: true },
  )
  await call('drop', [sub, subvid])
  const byName = async (name) => (await snap()).items.find((x) => x.name === name)
  const subtitle = await api('srt', { id: (await byName('原字幕.mp4')).id })
  check(
    '内置字幕提取',
    !!subtitle[0] &&
      fs.readFileSync(file((await snap()).items.find((x) => x.id === subtitle[0])), 'utf8').includes('物理课堂'),
  )
  const hardsub = await api('media', {
    id: vid.id,
    name: '字幕压制',
    media: { ...media, mode: 'mp4', subtitle: (await byName('字幕测试.srt')).id },
  })
  check('无字幕压制库时拒绝静默丢字幕', !!hardsub.error)
  const mix = await api('media', {
    id: find('听力.m4a').id,
    name: '混合',
    media: {
      ...media,
      mode: 'split',
      tracks: [{ id: (await byName('题间停顿.wav')).id, offset: 0.5, gain: 0.3 }],
    },
  })
  check('延迟多轨混音导出', !!mix[0])
  if (process.env.QCX_SAMPLE) {
    const sample = path.join(tmp, '朗读.wav')
    fs.copyFileSync(process.env.QCX_SAMPLE, sample)
    await call('drop', [sample])
    const trans = await api('asr', { id: (await byName('朗读.wav')).id })
    check(
      '中文语音模型离线生成 SRT',
      !!trans[0] &&
        fs.readFileSync(file((await snap()).items.find((x) => x.id === trans[0])), 'utf8').includes('研究'),
    )
  }
  check('新工作台无页面错误', !errors.length)
  const network = host('network')
  const closing = transcode(randomUUID()).catch(() => {})
  check('关闭前确认 FFmpeg 正在转码', await ffLive())
  const end = once(proc, 'exit')
  app.detach()
  host('close')
  await Promise.race([end, wait(11000, undefined, { ref: false })])
  if (proc.exitCode === null) proc.kill()
  await wait(540)
  check('编辑中 SIGTERM 退出且进程归零', proc.exitCode === 0 && !JSON.parse(host('children')).length)
  check(
    '编辑中退出暂存与代理检查',
    !fs.readdirSync(path.join(home, '_basket')).length && host('network') === network,
  )
  await closing
} catch (e) {
  console.log('at', e.stack?.match(/studio\.mjs:\d+:\d+/)?.[0], e.name, String(e.message).slice(0,500))
  check('集成执行', false)
  const ui = app
    .context()
    .pages()
    .find((p) => p.url().endsWith('index.html'))
  if (ui) await ui.screenshot({ path: path.join(out, 'failed.png') }).catch(() => {})
} finally {
  if (cli && cli.exitCode === null) cli.kill()
  if (app.process().exitCode === null && !app.process().killed) await app.close()
  fs.writeFileSync(path.join(out, 'studio.json'), JSON.stringify({ checks, errors }, null, 2))
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
