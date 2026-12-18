import {launchPortable} from './portable.mjs'
import {join} from 'node:path'
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const home=fs.mkdtempSync(join(process.env.QA_ROOT,'钥匙串-')),app=await launchPortable(process.env.QCX_EXE,home)
try{
 let page
 for(let n=0;n<100&&!page;n++){await wait(90);page=app.context().pages().find(p=>p.url().endsWith('/index.html'))}
 await page.locator('.hero').waitFor()
 const api=(op,p={})=>page.evaluate(v=>window.qcx.call('studio',v),{op,...p})
 const key=crypto.randomUUID(),state=await api('state')
 assert.equal(state.ai.enabled,false)
 const config={...state.ai,enabled:true}
 await api('config',{config})
 const file=join(home,'profile','deepseek.bin')
 fs.writeFileSync(file,crypto.randomUUID())
 const bad=await api('test')
 assert.ok(!bad.online&&bad.notice.includes('钥匙串'))
 await app.evaluate(({safeStorage})=>{safeStorage.isEncryptionAvailable=()=>false})
 const locked=await api('config',{config,key})
 assert.ok(locked.error&&!JSON.stringify(locked).includes(key))
 const backup=await api('backup')
 assert.ok(!backup.includes(key)&&!backup.includes('deepseek.bin'))
 await api('config',{config:{...config,url:'https://example.org'}})
 assert.ok(!fs.existsSync(file))
 fs.writeFileSync(join(process.env.QCX_SHOTS,'keychain.json'),JSON.stringify({corrupt:bad.notice,locked:locked.error,secretInBackup:false}))
}finally{await app.close()}

