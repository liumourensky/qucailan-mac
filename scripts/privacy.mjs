import {execFileSync as exec} from 'node:child_process'
import {createHash} from 'node:crypto'
const git=(...args)=>exec('git',args,{maxBuffer:64*1024*1024})
const rev=process.argv[2]||'HEAD'
const denied=[
 /(?:\bs[k]-[A-Za-z0-9_-]{6,}|gh[opusr]_[a-zA-Z0-9]{6,}|github_pat_[\w-]+|[Bb]earer[ \t]+|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[A-Z0-9]{16})/,
 /(?:[a-z]:[\\/]+(?:users|dev|documents and settings|workspace|program files)[\\/]|(?:\/Users\/|\/home\/)[^/\s]+\/|\badministra[t]or\b)/i,
 /(?:password|access_token|api[_-]?key|client_secret)\s*[:=]\s*['"][\w.-]{8,}['"]/i,
 /取菜[箱]|qucai[x]iang/i
]
const ok=/^(?:\.githooks\/pre-push|\.gitignore|\.gitattributes|\.github\/workflows\/[\w.-]+\.ya?ml|README\.md|package\.json|tsconfig\.json|pnpm-(?:workspace|lock)\.yaml|(?:src|tests|scripts|build|docs)\/[\w./-]+\.(?:cjs|mjs|js|ts|tsx|sh|py|json|plist|css|html|svg|md|swift|yml|yaml))$/
function check(name,b) {
 if(b.length>2*1024*1024||b.includes(0)) throw Error('binary/oversize '+name)
 const s=new TextDecoder('utf-8',{fatal:true}).decode(b)
 for(const [i,re] of denied.entries()) if(re.test(s)) throw Error('private pattern '+i+' in '+name+' line '+s.slice(0,s.search(re)).split('\n').length)
}
const seen=new Set(),trees=new Set(),audit=createHash('sha256')
const commits=git('rev-list',rev).toString().trim().split('\n').filter(Boolean)
if (!commits.length) throw Error('No commits')
for(const c of commits){
 check('commit',git('cat-file','commit',c))
 const tree=git('rev-parse',c+'^{tree}').toString().trim()
 if(trees.has(tree))continue
 trees.add(tree)
 for(const row of git('ls-tree','-rz',c).toString().split('\0').filter(Boolean)){
  const [meta,name]=row.split('\t'),[mode,kind,id]=meta.split(' ')
  if(!/^100(644|755)$/.test(mode)||kind!=='blob'||!ok.test(name)||/(?:credential|secret|passw|\.env|private[_-]?key)/i.test(name)||row.split('\t').length!==2)throw Error('blocked file '+name)
  check('path',Buffer.from(name))
  if(seen.has(id))continue
  seen.add(id)
  const b=git('cat-file','blob',id)
  check(name,b)
  audit.update(id).update(b)
 }
}
console.log(JSON.stringify({scan:'PASS',revision:git('rev-parse',rev).toString().trim(),trees:trees.size,blobs:seen.size,violations:0,sha256:audit.digest('hex')}))

