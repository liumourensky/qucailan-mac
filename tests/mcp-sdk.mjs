import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {Store} from '../src/main/storage.ts'
import {grants} from '../src/shared/studio.ts'
import {join,dirname,resolve} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import os from 'node:os'
const exe=process.env.QCX_EXE, report=[]
const home=fs.mkdtempSync(join(os.tmpdir(),'MCP-')),rule=join(home,'workbuddy.rules.json')
const store=new Store(home)
try{
 const f=join(home,'text'); fs.writeFileSync(f,'光学练习')
 const parent=await store.commit(f,'合成.txt');fs.writeFileSync(f,'课内练习');const id=await store.commit(f,'课堂.md','','',undefined,parent)
 for(let i=0;i<3;i++){
  store.set('level','off');store.set('granted',[id]);store.set('pending',[])
  const transport=new StdioClientTransport({command:exe||process.execPath,args:[exe?join(dirname(exe),'../Resources/mcp.cjs'):resolve('dist/mcp.cjs')],env:{QCX_HOME:home,ELECTRON_RUN_AS_NODE:'1',NODE_NO_WARNINGS:'1'}})
  const client=new Client({name:'qucailan-ci',version:'1.0.0'})
  try{
   const start=performance.now();await client.connect(transport);const ms=performance.now()-start
   assert.ok(ms<2000,'handshake too slow '+ms)
   const tools=async()=> (await client.listTools()).tools.map(t=>t.name).sort()
   for(const [level,n] of [['off',0],['read',2],['draft',3],['prepare',5]]){
    store.set('level',level);assert.deepEqual(await tools(),grants.slice(0,n).sort())
   }
   const call=(name,args={})=>client.callTool({name,arguments:args})
   for(const name of grants){
    const args=name==='basket_search'?{}:name==='material_summary'?{id}:{topic:'课堂',ids:[id]}
    const r=await call(name,args)
    assert.ok(!r.isError,name)
   }
   assert.equal(store.pref('pending',[]).length,2)
   assert.equal(store.rows().length,2);assert.equal(fs.existsSync(join(home,'送菜包')),false)
   fs.writeFileSync(rule,JSON.stringify({version:1,tools:['basket_search']}));assert.deepEqual(await tools(),['basket_search'])
   fs.writeFileSync(rule,'{');assert.deepEqual(await tools(),[])
   assert.ok((await call('basket_search')).isError)
   fs.unlinkSync(rule);store.set('level','off');assert.ok((await call('basket_search')).isError)
   report.push({ms,tools:5,pending:2,revoked:true})
  }finally{await client.close()}
 }
 console.log(report);fs.writeFileSync(join(process.env.QCX_SHOTS,'mcp-sdk.json'),JSON.stringify(report))
}finally{store.close();fs.rmSync(home,{recursive:true,force:true,maxRetries:5})}

