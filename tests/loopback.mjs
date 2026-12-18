import {Gateway} from '../src/main/gateway.ts'
import {defaults} from '../src/shared/studio.ts'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
const rows=[],key=randomUUID()
let mode,body
const server=createServer(async(req,res)=>{
 let data='';for await(const part of req)data+=part
 body=JSON.parse(data)
 res.writeHead(typeof mode==='number'?mode:200,{'content-type':'application/json'})
 const content=mode==='spaces'?' '.repeat(512):JSON.stringify({text:mode==='empty'?' ':'结果 '+key})
 res.end(JSON.stringify({error:{message:key},choices:[{message:{content},finish_reason:mode==='cut'?'length':mode==='absent'?undefined:'stop'}]}))
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
try{
 let entry={url:defaults.url,key}
 const g=new Gateway({...defaults,enabled:true},{read:()=>entry,write:x=>entry=x},(_,options)=>fetch('http://127.0.0.1:'+server.address().port+'/chat/completions',options))
 for(mode of [400,401,402,403,404,408,413,422,429,500,502,503,504,'spaces','empty','cut','absent','ok']){
  const v=await g.request('group','练习 '+key)
  assert.equal(body.thinking.type,'disabled');assert.equal(body.response_format.type,'json_object')
  assert.ok(!JSON.stringify([v,body]).includes(key))
  assert.equal(v.online,mode==='ok')
  rows.push({mode,notice:v.notice,online:v.online})
 }
 g.save({...defaults,url:'https://example.org'});assert.equal(entry,undefined)
 console.log('loopback',rows.length)
 fs.writeFileSync(join(process.env.QCX_SHOTS,'http.json'),JSON.stringify(rows,null,2))
}finally{server.close()}

