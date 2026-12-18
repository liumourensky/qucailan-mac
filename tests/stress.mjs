import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run = promisify(execFile)
import {join} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const log=join(process.env.QCX_SHOTS,'trials.jsonl')
fs.writeFileSync(log,'')
let totals={}
let next=0
async function worker(){
 while(next<31){
 const i=next++
 const p=await run(process.execPath,['tests/endurance.mjs'],{encoding:'utf8',env:{...process.env,QA_TRIALS:'100',QA_SEED:String(3771+97*i)}})
 
 const row=JSON.parse(p.stdout)
 assert.equal(row.accepted+row.aborted+row.skipped,100)
 for(const [k,v] of Object.entries(row))if(k!=='seed')totals[k]=(totals[k]||0)+v
 fs.appendFileSync(log,JSON.stringify(row)+'\n')
 console.error('batch',i+1,'accepted',row.accepted,'aborted',row.aborted,'repaired',row.repaired)
 }
}
await Promise.all([worker(), worker(), worker()])
assert.ok(totals.rounds>=3000&&totals.aborted>0&&totals.repaired>0&&totals.checks>0&&totals.packs>0&&totals.retries>0)
console.log(JSON.stringify(totals))

