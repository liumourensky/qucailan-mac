import fs from 'node:fs'
import {join,basename} from 'node:path'
import {once} from 'node:events'
import net from 'node:net'
import http from 'node:http'
import {execFileSync} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {launchPortable} from './portable.mjs'
import {fixtures} from './media-fixture.mjs'
const reports=[],root=fs.mkdtempSync(join(process.env.QA_ROOT,'退出-'))
const proxy=()=>execFileSync('/usr/sbin/scutil',['--proxy'],{encoding:'utf8'})
const initial=proxy()
process.env.QA_LOCAL_HTTP='1'
const children=pid=>{
 const all=execFileSync('/bin/ps',['-axo','pid=,ppid=,comm='],{encoding:'utf8'}).split('\n').map(x=>x.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
 const seen=new Map()
 for(let i=0;i<6;i++)for(const [,id,p,exe] of all)if(+p===pid||seen.has(+p))seen.set(+id,basename(exe))
 return seen
}
const video=fixtures(root),file=join(root,'大型.mp4')
execFileSync(join(process.env.QCX_EXE,'../../Resources/bin/ffmpeg'),['-v','error','-stream_loop','100','-i',join(root,'lesson.mp4'),'-c','copy',file])
const txt=join(root,'题目.txt');fs.writeFileSync(txt,'听力练习')
for(const mode of ['before-quit','SIGTERM','before-quit','SIGTERM']){
 const home=fs.mkdtempSync(join(root,'data-'))
 let downloading=false
 const server=http.createServer((req,res)=>{downloading=true;res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':video.length*50});res.write(video.subarray(0,4096))})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const app=await launchPortable(process.env.QCX_EXE,home),proc=app.process()
 try{
  let page
  for(let i=0;i<100&&!page;i++){await wait(80);page=app.context().pages().find(x=>x.url().endsWith('/index.html'))}
  await page.locator('.hero').waitFor()
  const call=(k,v)=>page.evaluate(([k,v])=>window.qcx.call(k,v),[k,v])
  const job=(op,x={})=>call('studio',{op,job:crypto.randomUUID(),...x})
  await call('settings',{accepted:true});await call('drop',[file,txt])
  const state=await call('init'),v=state.items.find(x=>x.kind==='video').id,id=state.items.find(x=>x.name==='题目.txt').id
  assert.ok((await job('checkEngine',{id})).ok)
  const ids=[]
  for(let j=0;j<32;j++)ids.push((await job('save',{id,type:'md',name:'合成'+j,data:'同步'.repeat(65000)+j}))[0])
  const plan=await call('delivery',{op:'preview',request:{ids,channel:'folder',topic:'试验',policy:'rename',note:'',originals:false}})
  assert.ok(plan.id,plan.error)
  const url='http://127.0.0.1:'+server.address().port+'/slow.mp4'
  await call('batch',{urls:[url],mode:'direct'})
  let transfer
  for(let n=0;n<140;n++){
   transfer=(await call('init')).jobs.find(j=>j.engine==='direct')
   if(transfer?.done>0 || transfer?.state==='失败')break
   await wait(50)
  }
  console.log('Transfer',mode,downloading,transfer?.state,transfer?.done,transfer?.error)
  assert.ok(downloading && transfer?.state==='下载中' && transfer.done>0 && transfer.total>transfer.done,'download was not active')
  const media=job('media',{id:v,media:{mode:'mp4',regions:[{a:0,b:530}],volume:1,rate:1,fade:0}}).catch(()=>{})
  let active
  for(let n=0;n<100;n++){active=children(proc.pid);if([...active.values()].includes('ffmpeg'))break;await wait(40)}
  console.log('Live children',Array.from(active.values()))
  assert.ok([...active.values()].includes('ffmpeg'))
  assert.ok([...active.values()].includes('取菜篮'))
  const pending=call('delivery',{op:'submit',id:plan.id,confirm:true}).catch(()=>{})
  const lock=join(home,'送菜包','.skdish-lock')
  for(let n=0;n<400&&!fs.existsSync(lock);n++)await wait(2)
  assert.ok(fs.existsSync(lock),'delivery lock missing')
  console.log('Closing during delivery',mode)
  const end=once(proc,'exit')
  if(mode==='before-quit')await app.evaluate(({app})=>{setTimeout(()=>app.quit(),10)})
  app.detach();if(mode==='SIGTERM')proc.kill('SIGTERM')
  await Promise.race([end,wait(18000,undefined,{ref:false})])
  assert.equal(proc.exitCode,0)
  await Promise.allSettled([pending,media]);await wait(800)
  const residual=[...active.keys()].filter(pid=>{try{process.kill(pid,0);return true}catch{return false}})
  assert.deepEqual(residual,[])
  for(const port of app.ports){
   const sock=net.connect(port,'127.0.0.1')
   await assert.rejects(once(sock,'connect'));sock.destroy()
  }
  assert.deepEqual(fs.readdirSync(join(home,'_basket')),[])
  assert.ok(!fs.readdirSync(join(home,'送菜包')).some(x=>x.startsWith('.')))
  assert.ok(!fs.existsSync(join(home,'basket.sqlite-wal')))
  assert.equal(proxy(),initial)
  reports.push({mode,exit:proc.exitCode,children:active.size,downloadBytes:transfer.done,deliveryLocked:true,residual:residual.length,ports:0,proxyUnchanged:true})
  fs.writeFileSync(join(process.env.QCX_SHOTS,'shutdown.json'),JSON.stringify(reports,null,2))
 }finally{
  server.closeAllConnections();server.close()
  if(proc.exitCode===null&&!proc.signalCode)await app.close()
 }
}
fs.writeFileSync(join(process.env.QCX_SHOTS,'shutdown.json'),JSON.stringify(reports,null,2))

