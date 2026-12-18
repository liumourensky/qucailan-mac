import {readFileSync,writeFileSync,realpathSync,readdirSync,existsSync,mkdirSync,statSync} from 'node:fs'
import {join,dirname,resolve,basename} from 'node:path'
import {createHash} from 'node:crypto'
const read=f=>readFileSync(f,'utf8')
const seen=new Set(),rows=[],notes=[],errors=[]
const json=f=>JSON.parse(read(f))
function visit(p) {
  const d=realpathSync(p)
  if(d===resolve('src/zlib')){visit('node_modules/fflate');return}
  if(seen.has(d))return
  seen.add(d)
  const pkg=json(join(d,'package.json'))
  const lic=pkg.license
  const pass=typeof lic==='string'&&lic.replace(/^\(([^()]+)\)$/,'$1').split(/ AND /).every(x=>/^(MIT|BSD-[23]-Clause|Apache-2\.0|MPL-2\.0|ISC|0BSD)$/i.test(x))
  const file=readdirSync(d).find(x=>/^licen[cs]e(\..+)?$/i.test(x))
  if(!pass)errors.push(pkg.name+' '+lic)
  rows.push([pkg.name,pkg.version,lic,pass?'PASS':'FAIL','production'])
  if(file)notes.push(pkg.name+' '+pkg.version+'\n'+read(join(d,file)))
  else if(/^onnxruntime-(node|common)$/.test(pkg.name))notes.push(read('docs/ORT-LICENSE.md'))
  else errors.push('missing license '+pkg.name)
  if(pkg.name==='electron')return
  for(const k of Object.keys({...pkg.dependencies,...pkg.optionalDependencies})){
    if(pkg.name==='onnxruntime-node'&&k!=='onnxruntime-common')continue
    const q=join(dirname(pkg.name.startsWith('@')?dirname(d):d),k)
    if(existsSync(q))visit(q)
    else if(!pkg.optionalDependencies?.[k])throw Error(k)
  }
}
const pkg=json('package.json')
for(const k of Object.keys(pkg.dependencies))visit('node_modules/'+k)
for(const k of ['electron','onnxruntime-node'])visit('node_modules/'+k)
notes.push(read('node_modules/pdfjs-dist/cmaps/LICENSE'))
const ort=realpathSync('node_modules/onnxruntime-node')
for(const name of ['ThirdPartyNotices.txt','ThirdPartyNotices','ThirdPartyNotices.md']){
  if(existsSync(join(ort,name)))notes.push(read(join(ort,name)))
}
for(const [name,data] of Object.entries(json('docs/ASSET_LOCK.json'))){
  const file=join('resources',name),sha=createHash('sha256').update(readFileSync(file)).digest('hex')
  if(!['MIT','Apache-2.0'].includes(data.license)||sha!==data.sha256||statSync(file).size!==data.bytes)errors.push(name)
  rows.push([name,data.component,data.license,sha===data.sha256?'PASS':'FAIL',sha])
}
for(const [id,ver,lic,file] of [['FFmpeg','7.1.2','LGPL-3.0-or-later','FFMPEG_LICENSE.txt'],['OpenH264','2.6.0','BSD-2-Clause','OpenH264-LICENSE.txt']]){
  const path=join('resources/bin',file),ok=existsSync(path)
  if(!ok && process.argv[2]!=='--local')errors.push(file)
  if(ok)notes.push(read(path))
  rows.push([id,ver,lic,ok?'NOTICE':'PENDING','native audit required'])
}
notes.unshift(read('docs/QUCAILAN_MAC_ARCHITECTURE_AND_OSS_AUDIT.md'))
mkdirSync('evidence',{recursive:true})
writeFileSync('evidence/LICENSES_AUDIT.csv','component,version,license,status,scope_or_sha256\n'+rows.map(r=>r.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n')+'\n')
writeFileSync('evidence/THIRD_PARTY_NOTICES.txt',notes.join('\n\n----------------\n\n').replaceAll('\r','').replaceAll('\uFEFF','')+'\n')
console.log(rows.length,'components',errors)
if(errors.length)process.exitCode=1

