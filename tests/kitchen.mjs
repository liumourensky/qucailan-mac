import {launchPortable} from './portable.mjs'
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
const tmp=fs.mkdtempSync(join(process.env.QA_ROOT,'接收端-')),home=join(tmp,'用户'),base=join(tmp,'服务'),topic='折射课堂'
process.env.QUANKE_RUNTIME_FILE=join(base,'runtime.json')
let server,app,call,delivery
async function start(){
 server=spawn('python3',['tests/kitchen.py',base],{stdio:['ignore','pipe','inherit']})
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('receiver closed before start')})])
}
async function launch(){
 app=await launchPortable(process.env.QCX_EXE,home)
 let page
 for(let i=0;!page&&i<100;i++){await wait(90);page=app.context().pages().find(p=>p.url().endsWith('index.html'))}
 await page.locator('.hero').waitFor()
 call=(k,v)=>page.evaluate(([k,v])=>window.qcx.call(k,v),[k,v])
 await call('settings',{accepted:true})
 delivery=(op,x={})=>call('delivery',{op,...x})
 const probe=await delivery('probe')
 assert.equal(probe.version,'7.3.0')
}
async function send(id,existing=true){
 const request={channel:'live',topic,existing,ids:[id],originals:false,policy:'rename',note:''}
 const p=await delivery('preview',{request});assert.ok(p.id,p.error)
 return delivery('submit',{id:p.id,confirm:true})
}
try{
 await start();await launch()
 const file=join(tmp,'源.txt');fs.writeFileSync(file,'合成内容')
 await call('drop',[file]);const seed=(await call('init')).items[0].id
 const make=async name=>(await call('studio',{op:'save',job:randomUUID(),name,type:'md',id:seed,data:'# '+name}))[0]
 const a=await make('第一页'),b=await make('第二页'),c=await make('第三页')
 assert.equal((await send(a,false)).result.count,1)
 assert.equal((await send(b)).result.count,1);assert.equal((await send(b)).result.count,0)
 fs.writeFileSync(join(base,'interrupt'),'')
 const interrupted=await send(c)
 assert.ok(interrupted.error&&!interrupted.result)
 assert.ok((await delivery('info')).blocked)
 assert.ok(fs.readdirSync(join(base,'02_加工素材库')).some(x=>x.startsWith('.staging-')))
 await app.close();await start();await launch()
 assert.ok(!(await delivery('start')).blocked)
 assert.equal((await send(c)).result.count,1);assert.equal((await send(c)).result.count,0)
 await app.close()
 const summary={}
 for(const f of ['lessons.sqlite','library.sqlite']){
  const db=new DatabaseSync(join(base,f),{readOnly:true})
  const integrity=db.prepare('pragma integrity_check').get().integrity_check
  const fk=db.prepare('pragma foreign_key_check').all().length
  const n=db.prepare('select count(*) as n from '+(f==='library.sqlite'?'assets':'lessons')).get().n
  db.close();assert.equal(integrity,'ok');assert.equal(fk,0);assert.equal(n,f==='library.sqlite'?3:1)
  summary[f]={integrity,fk,n}
 }
 fs.writeFileSync(join(process.env.QCX_SHOTS,'kitchen.json'),JSON.stringify({summary,interrupted:true,repeat:0}))
}finally{await app?.close();server?.kill()}

