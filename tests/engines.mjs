import fs from 'node:fs'
import {join,dirname} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {fixtures,probe} from './media-fixture.mjs'
import {launchPortable} from './portable.mjs'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
const exe=process.env.QCX_EXE,root=fs.mkdtempSync(join(process.env.QA_ROOT,'离线-')),ff=join(dirname(exe),'../Resources/bin/ffmpeg')
fixtures(root)
const run=(...a)=>execFileSync(ff,['-v','error',...a],{cwd:root,env:{PATH:''}})
for(let i=0;i<2;i++)run('-ss',String(i*4),'-i','lesson.mp4','-t','1','-c:v','libopenh264','-b:v','1M','-c:a','aac',i+'.mp4')
fs.writeFileSync(join(root,'list.txt'),'file 0.mp4\nfile 1.mp4\n')
run('-f','concat','-i','list.txt','-c','copy','joined.mp4')
run('-i','joined.mp4','-vn','-c:a','aac','track.m4a')
const parsed=probe(join(root,'joined.mp4'))
assert.deepEqual(parsed.streams.map(x=>x.codec_name),['h264','aac'])
assert.ok(Math.abs(parsed.format.duration-2)<0.2)
assert.equal(probe(join(root,'track.m4a')).streams[0].codec_name,'aac')
const voices=execFileSync('/usr/bin/say',['-v','?'],{encoding:'utf8'})
const voice=voices.split('\n').find(s=>/\szh_CN\s/.test(s))?.split(/\s+zh_CN/)[0].trim()
assert.ok(voice,'需要本机合成普通话语音')
execFileSync('/usr/bin/say',['-v',voice,'-o',join(root,'sample.aiff'),'今天我们一起研究光的折射。请同学们观察实验现象。'])
run('-i','sample.aiff','-ac','1','-ar','16000','合成.wav')
const app=await launchPortable(exe,join(root,'data'))
try{
 let page
 for(let i=0;i<100&&!page;i++){await wait(90);page=app.context().pages().find(x=>x.url().endsWith('/index.html'))}
 await page.locator('.hero').waitFor()
 const call=(k,v)=>page.evaluate(([k,v])=>window.qcx.call(k,v),[k,v])
 await call('settings',{accepted:true})
 await call('drop',[join(root,'合成.wav')])
 const id=(await call('init')).items[0].id
 const result=await call('studio',{op:'asr',job:crypto.randomUUID(),id})
 assert.ok(result[0])
 const item=(await call('init')).items.find(x=>x.id===result[0])
 const transcript=fs.readFileSync(join(root,'data','_ready',item.id,item.name),'utf8')
 assert.match(transcript,/研究|折射|实验|同学/)
 const picture=await page.evaluate(()=>{
  const c=document.createElement('canvas');c.width=820;c.height=180
  const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='black';ctx.font='italic 88px Times';ctx.fillText('x + y = 2',90,115)
  return c.toDataURL().split(',')[1]
 })
 const png=join(root,'公式.png');fs.writeFileSync(png,Buffer.from(picture,'base64'));await call('drop',[png])
 const img=(await call('init')).items.find(x=>x.name==='公式.png')
 const math=await page.evaluate(async id=>{
  const data=await window.qcx.call('studio',{op:'pixels',id})
  return window.qcx.call('studio',{op:'ocr',id,job:crypto.randomUUID(),mode:'math',data})
 },img.id)
 assert.match(JSON.stringify(math.blocks),/x.*y.*2/i)
 fs.writeFileSync(join(process.env.QCX_SHOTS,'engines.json'),JSON.stringify({parsed,transcript,formula:math.blocks}))
}finally{await app.close()}

