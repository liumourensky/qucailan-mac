import {metadata,inspect,pack,fingerprint} from '../src/main/dishzip.ts'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import fs from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const dir=fs.mkdtempSync(join(tmpdir(),'互验-'))
const source=join(dir,'sample'),dest=join(dir,'mac.skdish.zip'),other=join(dir,'reference.skdish.zip')
try{
 fs.writeFileSync(source,'# 合成课题\n\n圆的面积与半径。\n')
 const f=await fingerprint(source),sig=new AbortController().signal
 const m={format:'skdish',version:1,batch:'00000000-0000-4000-8000-000000000000',topic:'课堂',note:'合成',includesOriginals:false,oxum:{bytes:f.bytes,count:1},files:[{path:'docs/合成.md',original:false,...f}]}
 const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
 await pack(dest,m,[source],sig,()=>{})
 assert.deepEqual(await inspect(dest,sig),m)
 if(process.env.RC2_REF){
  const win=await import(pathToFileURL(process.env.RC2_REF))
  await win.pack(other,m,[source],sig,()=>{})
  assert.deepEqual(await inspect(other,sig),m)
  assert.deepEqual(await win.inspect(dest,sig),m)
  assert.deepEqual(metadata(m),win.metadata(m))
  assert.equal(sha(dest),sha(other))
  console.log('Windows RC2 -> macOS and macOS -> Windows RC2 byte equality',sha(dest))
 }else assert.equal(sha(dest),'63147c0ad8b2837e24a4426761ac14ca58624f72fffde1918f88256bbd4d1e22')
 console.log('Golden archive',sha(dest))
}finally{fs.rmSync(dir,{recursive:true,force:true})}

