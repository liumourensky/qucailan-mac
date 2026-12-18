import fs from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const rows=fs.readFileSync(join(process.env.QCX_SHOTS,'monitor.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x))
assert.ok(rows.some(x=>x.event==='start'))
const errors=rows.filter(x=>!['start','exit'].includes(x.event))
assert.deepEqual(errors,[])
console.log('monitored events',rows.length)

