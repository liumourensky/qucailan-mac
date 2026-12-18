import { launchPortable } from './portable.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
const root = process.env.QA_ROOT,
  out = process.env.QCX_SHOTS
process.env.QUANKE_HOME = path.join(root, '离线')
process.env.QUANKE_RUNTIME_FILE = path.join(root, 'runtime.json')
const results = []
const app = await launchPortable(process.env.QCX_EXE, fs.mkdtempSync(path.join(root, '窗口-')))
try {
  let p
  for (let i = 0; i < 100 && !p; i++) {
    p = app
      .context()
      .pages()
      .find((x) => x.url().endsWith('index.html'))
    await wait(80)
  }
  p.setDefaultTimeout(12000)
  await p.locator('.hero').waitFor()
  async function check(label, save = false) {
    await wait(260)
    const r = await p.evaluate(() => {
      const $ = (s) => [...document.querySelectorAll(s)]
      // Guard the basket palette separately from shared workbench dimensions.
      const dark = document.documentElement.dataset.theme === 'dark'
      const root = getComputedStyle(document.documentElement)
      const palette = Object.fromEntries(['accent', 'solid', 'bg', 'panel', 'rail', 'tint', 'spot'].map(
        name => [name, root.getPropertyValue('--' + name).trim()]
      ))
      const primary = getComputedStyle(document.querySelector('.searchbox button.primary')).backgroundColor
      const expected = dark
        ? ['#7edcc4', '#087965', '#192123', '#202b2e', '#1b2528', '#1c4842', '#1c4842']
        : ['#087c6a', '#087c6a', '#f5f7f8', '#fff', '#f1f5f5', '#e1f3ed', '#e1f3ed']
      const brand = Object.values(palette).every((value, i) => value === expected[i]) &&
        primary === (dark ? 'rgb(8, 121, 101)' : 'rgb(8, 124, 106)')
      const overflow = $(
        'html,main,.tools,.home,.rail-scroll,.dialog,.dialogfoot,.scroll,.filters,.picturebar,.sect,.address,.searchbox,.site-link,.recent,.import-hint,.entry,.results,.right,.dockpane,.connections,.inspector,.studio,.output,.field:not(input,textarea)',
      )
        .filter((x) => x.clientWidth && x.scrollWidth - x.clientWidth > 1)
        .map((x) => [x.className, x.scrollWidth - x.clientWidth])
      const clipped = $(
        '.site-link span.cut,.sect h2,.slogan h1,.tools button,.dialoghead h2,.docktitle,.filters button,.picturebar button,.rail-actions button',
      )
        .filter((x) => x.clientWidth && x.scrollWidth - x.clientWidth > 1)
        .map((x) => x.textContent.slice(0, 12))
      const solid = $('.dialog').every((x) => getComputedStyle(x).backgroundColor.startsWith('rgb('))
      const blur = $('*').some((x) => getComputedStyle(x).backdropFilter !== 'none')
      return {
        palette, primary, brand,
        mainButtons: $(document.querySelector('.dialog') ? '.dialog button.primary' : 'main button.primary').filter(x=>x.getClientRects().length).length,
        trafficSafe: $('.brand,.rail button,header button,header input').every(x=>{const b=x.getBoundingClientRect();return !b.width||b.left>=88 || b.top>=31}),
        width: innerWidth,
        height: innerHeight,
        theme: document.documentElement.dataset.theme,
        overflow,
        clipped,
        solid,
        blur,
        homeScroll:
          document.querySelector('.home')?.scrollHeight - document.querySelector('.home')?.clientHeight,
      }
    })
    if (save)
      await p.screenshot({ path: path.join(out, label + '.png'), scale: 'css', animations: 'disabled' })
    results.push({
      label,
      ...r,
      pass:
        r.trafficSafe && r.mainButtons<=1 && r.brand &&
        r.solid &&
        !r.blur &&
        !r.overflow.length &&
        !r.clipped.length &&
        (label === 'welcome' || r.homeScroll === 0),
    })
    fs.writeFileSync(path.join(out, 'layout.json'), JSON.stringify(results, null, 2))
  }
  const size = async (w, h) => {
    await app.evaluate(Function('e', 'e.BaseWindow.getAllWindows()[0].setSize(' + w + ',' + h + ')'))
    await wait(250)
  }
  const button = (t) => p.getByRole('button', { name: t, exact: true }).first()
  const close = async () => {
    await p.keyboard.press('Escape')
    await p.locator('.dialog').waitFor({ state: 'hidden' })
    assert.ok(await p.evaluate(() => !!document.activeElement?.closest('main')))
  }
  await check('welcome', true)
  await button('知道了').click()
  for (const dark of [false, true]) {
    const style = dark ? 'night' : 'paper'
    if (dark) await button('深色模式').click()
    await p.waitForFunction((t) => document.documentElement.dataset.theme === t, dark ? 'dark' : 'light')
    for (const [w, h] of [
      [1340, 820],
      [1440, 900],
      [1366, 768],
      [1320, 768],
      [1290, 768],
      [1280, 720],
      [1258, 740],
      [1200, 760],
      [1152, 720],
      [1170, 740],
      [1100, 680],
      [1030, 702],
      [1020, 740],
      [1020, 820],
      [1020, 640],
    ]) {
      await size(w, h)
      await check(style + '-' + w, [1340, 1020, 1280].includes(w))
    }
    await button('切换右侧栏').click()
    await check(style + '-wide', true)
    await button('切换右侧栏').click()
    for (const [label, name] of [
      ['site', '管理常用站'],
      ['import', '导入本地素材'],
      ['batch', '批量下载'],
      ['settings', '设置'],
    ]) {
      await button(name).click()
      await p.locator('.dialog').waitFor()
      await check(style + '-' + label, true)
      await p.keyboard.press('Shift+Tab')
      await p.keyboard.press('Tab')
      assert.ok(
        await p.evaluate(
          () => !!document.activeElement?.closest('.dialog') && !!document.querySelector('main[inert]'),
        ),
      )
      if (label === 'settings') {
        await button('DeepSeek 与 WorkBuddy MCP').click()
        await check(style + '-ai', true)
      }
      await close()
    }
    await p.locator('.docktitle').filter({ hasText: '下载队列' }).first().focus()
    await p.keyboard.press('Enter')
    await p.locator('.dv-active-tab .docktitle').filter({ hasText: '下载队列' }).waitFor()
    await check(style + '-queue', true)
    await p.locator('.docktitle').filter({ hasText: '资源雷达' }).first().focus()
    await p.keyboard.press('Space')
    await p.locator('.dv-active-tab .docktitle').filter({ hasText: '资源雷达' }).waitFor()
    await p.locator('button.basket').first().click()
    await check(style + '-basket', true)
    await close()
    await size(1340, 820)
  }
  console.log(
    results.length,
    results.filter((x) => !x.pass),
  )
  assert.ok(results.every((x) => x.pass))
} finally {
  await app.close()
}
