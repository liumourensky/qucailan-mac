import {launchPortable} from './portable.mjs'
import fs from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const home=fs.mkdtempSync(join(process.env.QA_ROOT,'中文 空格 '))
const app=await launchPortable(process.env.QCX_EXE,home)
try{
 let page
 for(let n=0;n<120&&!page;n++){await wait(75);page=app.context().pages().find(p=>p.url().endsWith('/index.html'))}
 await page.locator('.hero').waitFor()
 const data=await app.evaluate(({BaseWindow,Menu,app})=>{
  const w=BaseWindow.getAllWindows()[0]
  w.focus()
  return {title:w.getTitle(),traffic:w.getWindowButtonPosition(),menu:Menu.getApplicationMenu().items.length,version:app.getVersion(),cpu:process.arch}
 })
 assert.equal(data.title,'取菜篮');assert.equal(data.cpu,process.arch);assert.ok(data.menu>=5)
 assert.ok(data.traffic.x>=0 && data.traffic.x+62<88 && data.traffic.y+15<31)
 await page.getByRole('button',{name:'知道了'}).click()
 const rect=await page.locator('.brand').boundingBox()
 assert.ok(rect.y>=data.traffic.y+16)
 fs.writeFileSync(join(process.env.QCX_SHOTS,'cold.json'),JSON.stringify({...data,rect}))
 execFileSync('/usr/sbin/screencapture',['-x',join(process.env.QCX_SHOTS,'traffic.png')])
}finally{await app.close()}
assert.equal(app.process().exitCode,0)

