import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,symlinkSync,unlinkSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {safeName} from '../src/shared/rules.ts'
import {leaf,relative,fingerprint,pack,inspect,metadata} from '../src/main/dishzip.ts'
import {Delivery} from '../src/main/delivery.ts'
import {Store} from '../src/main/storage.ts'
import {Gateway} from '../src/main/gateway.ts'
import {defaults} from '../src/shared/studio.ts'
import {validateDocument} from '../src/main/validate.ts'
const cases=['CON','NUL.txt','PRN','.','   ','a:<>?*|"','单'.repeat(260),'🧺'.repeat(100),'é','e\u0301','<svg onload=alert(1)>','../../秘密','LPT¹.log','COM9','a\u202eb','a\0b']
for(const [i,s] of cases.entries())test('NFC and portable leaf '+i,()=>{
 const n=leaf(s)
 assert.equal(n,n.normalize('NFC'))
 assert.ok(n.length && Buffer.byteLength(n)<=255 && [...n].length<=64)
 assert.doesNotMatch(n,/^(CON|NUL|PRN|LPT¹|COM9)(\.|$)|[<>?*|:"/\\\0]/i)
 assert.equal(safeName(n),n)
})
test('NFD and NFC share one name',()=>assert.equal(leaf('e\u0301.pdf'),leaf('é.pdf')))
test('compound path budget',()=>assert.throws(()=>relative(Array(5).fill('题'.repeat(50)).join('/'))))
test('bad PDF and zero bytes',async()=>{
 const d=mkdtempSync(join(tmpdir(),'doc-'))
 try{const f=join(d,'test.pdf');writeFileSync(f,'');await assert.rejects(fingerprint(f));writeFileSync(f,'%PDF-1.7\ntruncated');await assert.rejects(validateDocument(f,f))}finally{rmSync(d,{recursive:true})}
})
test('STORE canonical, UNIX symlink, encrypted, traversal, corrupt CRC, truncation and duplicate rejection',async()=>{
 const d=mkdtempSync(join(tmpdir(),'zip-'))
 try{
  const s=join(d,'a.txt'),z=join(d,'a.skdish.zip'),bad=join(d,'bad.zip'),sig=new AbortController().signal
  writeFileSync(s,'合成试验')
  const a=await fingerprint(s)
  const m={format:'skdish',version:1,batch:randomUUID(),topic:'齐',note:'',includesOriginals:false,oxum:{count:2,bytes:2*a.bytes},files:['a','b'].map(x=>({path:'docs/'+x+'.txt',original:false,...a}))}
  await pack(z,m,[s,s],sig,()=>{})
  assert.deepEqual(await inspect(z,sig),m)
  for(const b of Object.values(metadata(m))){assert.ok(!b.includes(13)&&b.at(-1)===10&&b[0]!==239)}
  const b=readFileSync(z),c=b.lastIndexOf(Buffer.from('504b0102','hex'))
  assert.ok(c>0)
  for(const change of [
    x=>{x[c+5]=3;x.writeUInt32LE(0xa1ff0000,c+38)},
    x=>{x[c+8]|=1},x=>{x.write('../../evil',c+46)},x=>{x[x.indexOf(Buffer.from('合成试验'))]^=1},
    x=>{x.write('payload/docs/a.txt',c+46)},x=>{x.write('payload/docs/b.exe',c+46)}
  ]){const v=Buffer.from(b);change(v);writeFileSync(bad,v);await assert.rejects(inspect(bad,sig))}
  writeFileSync(bad,b.subarray(0,-18));await assert.rejects(inspect(bad,sig))
 }finally{rmSync(d,{recursive:true})}
})
for(const mode of ['missing','bitflip','symlink'])test('protect overwritten bytes with '+mode+' backup',async()=>{
 const root=mkdtempSync(join(tmpdir(),'replace-')),store=new Store(join(root,'profile')),base=join(root,'target'),f=join(base,'课题','docs','页.md')
 try{
  mkdirSync(join(base,'课题','docs'),{recursive:true});writeFileSync(f,'old')
  const tmp=join(root,'draft');writeFileSync(tmp,'original');const parent=await store.commit(tmp,'源.txt')
  writeFileSync(tmp,'new');const id=await store.commit(tmp,'页.md','','',undefined,parent)
  const d=new Delivery(store),r={channel:'folder',topic:'课题',ids:[id],originals:false,policy:'overwrite',note:''}
  let backup
  d.hook=async phase=>{if(phase==='published'){
   backup=join(store.pref('dish.journal',null).stage,'old-0')
   if(mode==='bitflip')writeFileSync(backup,'ole')
   else{unlinkSync(backup);if(mode==='symlink'){writeFileSync(tmp,'old');symlinkSync(tmp,backup,'file')}}
   throw Error('injected')
  }}
  await assert.rejects(d.submit(await d.preview(r,base),true,new AbortController().signal))
  assert.ok(backup)
  await assert.rejects(d.recover())
  assert.equal(readFileSync(f,'utf8'),'new');assert.ok(store.pref('dish.journal',null))
  if(existsSync(backup))unlinkSync(backup)
  writeFileSync(backup,'old');await d.recover();assert.equal(readFileSync(f,'utf8'),'old')
  assert.equal(store.pref('dish.journal',null),null)
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
})
test('reject missing finish on free text',async()=>{
 const g=new Gateway({...defaults,enabled:true},{read:()=>({url:defaults.url,key:randomUUID()}),write(){}},async()=>Response.json({choices:[{message:{content:'未完成'}}]}))
 assert.equal((await g.request('summary','abc')).online,false)
})
test('keychain failures do not leak',async()=>{
 const key=randomUUID(),g=new Gateway({...defaults,enabled:true},{read(){throw Error(key)},write(){}})
 const r=await g.request('summary','abc');assert.ok(!r.online&&!JSON.stringify(r).includes(key));assert.match(r.notice,/钥匙串/)
})

