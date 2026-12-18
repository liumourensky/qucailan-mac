import fs from 'node:fs'
import {execFileSync as run} from 'node:child_process'
const svg=fs.readFileSync('src/renderer/visual.tsx','utf8').match(/<svg[\s\S]*?<\/svg>/)[0]
 .replace(/width="36" height="36"/,'xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"')
 .replace('aria-hidden','').replaceAll('var(--solid)','#087C6A').replaceAll('strokeLinecap','stroke-linecap').replaceAll('strokeWidth','stroke-width')
fs.mkdirSync('build/basket.iconset',{recursive:true})
for(const size of [16,32,128,256,512])for(const scale of [1,2]){
  const n=size*scale
  const src=n===16?svg.replace('stroke-width="2"','stroke-width="2.45"'):svg
  fs.writeFileSync('build/mark.svg',src)
  run('sips',['-s','format','png','-z',String(n),String(n),'build/mark.svg','--out','build/basket.iconset/icon_'+size+'x'+size+(scale===2?'@2x':'')+'.png'])
}
run('iconutil',['-c','icns','build/basket.iconset','-o','build/basket.icns'])
fs.unlinkSync('build/mark.svg')

