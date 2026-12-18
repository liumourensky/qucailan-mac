import {build,Platform,Arch} from 'electron-builder'
import {execFileSync as run} from 'node:child_process'
import fs from 'node:fs'
import {join} from 'node:path'
if(process.platform!=='darwin'||!['arm64','x64'].includes(process.arch))throw Error('macOS required')
const arch=process.arch
const runTool=(f,...a)=>run(f,a,{stdio:'inherit'})
runTool('node','scripts/icons.mjs')
const native='node_modules/onnxruntime-node/bin/napi-v6/darwin/'+arch
fs.mkdirSync('resources/ort',{recursive:true})
for(const name of fs.readdirSync(native)){
  if(/\.(node|dylib)$/.test(name))fs.copyFileSync(join(native,name),'resources/ort/'+name)
}
runTool('python3','scripts/relocate.py','resources/ort')
runTool('node','scripts/audit.mjs')
for(const name of ['LICENSES_AUDIT.csv','THIRD_PARTY_NOTICES.txt'])fs.copyFileSync('evidence/'+name,'resources/'+name)
fs.copyFileSync('dist/mcp.cjs','resources/mcp.cjs')
fs.mkdirSync('out/app',{recursive:true})
fs.cpSync('dist','out/app/dist',{recursive:true})
fs.writeFileSync('out/app/package.json',JSON.stringify({name:'qucailan',productName:'取菜篮',version:'1.0.0-mac',main:'dist/main.cjs',description:'取菜篮 macOS 版',author:'Qucailan'}))
const version=JSON.parse(fs.readFileSync('package.json')).devDependencies.electron
const electronFile='electron-v'+version+'-darwin-'+arch+'.zip'
const sha=JSON.parse(fs.readFileSync('node_modules/electron/checksums.json'))[electronFile]
if(!/^[a-f0-9]{64}$/.test(sha))throw Error('Missing Electron checksum')
const electronDist=join('vendor',electronFile)
fs.mkdirSync('vendor',{recursive:true})
if(!fs.existsSync(electronDist)){
  if(process.env.OFFLINE_MODE==='1')throw Error('Electron distribution missing from offline cache')
  runTool('curl','--proto','=https','--retry','4','-fsSL','https://github.com/electron/electron/releases/download/v'+version+'/'+electronFile,'-o',electronDist+'.tmp')
  fs.renameSync(electronDist+'.tmp',electronDist)
}
const actual=run('shasum',['-a','256',electronDist],{encoding:'utf8'}).split(' ')[0]
if(actual!==sha)throw Error('Electron distribution checksum mismatch')
fs.writeFileSync('evidence/electron.sha256',actual+'  '+electronFile+'\n')
await build({
 publish:'never',
 targets:Platform.MAC.createTarget('dir',arch==='arm64'?Arch.arm64:Arch.x64),
 config:{
  appId:'org.qucailan.desktop',productName:'取菜篮',electronVersion:version,electronDist,asar:true,npmRebuild:false,
  directories:{app:'out/app',output:'out/packed',buildResources:'build'},
  files:['dist/**/*','package.json'],
  extraResources:[{from:'resources',to:'.',filter:['**/*']}],
  mac:{category:'public.app-category.education',icon:'build/basket.icns',identity:null,entitlements:'build/entitlements.mac.plist',entitlementsInherit:'build/entitlements.mac.inherit.plist',hardenedRuntime:true,notarize:false}
 }
})
const folder=fs.readdirSync('out/packed').find(x=>fs.existsSync('out/packed/'+x+'/取菜篮.app'))
if(!folder)throw Error('Application not found')
fs.mkdirSync('out/image',{recursive:true})
const app='out/image/取菜篮.app'
runTool('ditto','out/packed/'+folder+'/取菜篮.app',app)
const r=app+'/Contents/Resources'
fs.copyFileSync('build/basket.icns',r+'/basket.icns')
runTool('/usr/libexec/PlistBuddy','-c','Set :CFBundleIconFile basket.icns',app+'/Contents/Info.plist')
runTool('bash','scripts/sign.sh',app)
runTool('bash','scripts/native-audit.sh',app)

