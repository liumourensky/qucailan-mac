import pdfLib from 'pdf-lib'
const {PDFDocument}=pdfLib
import { promises as fs } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { extension,kindOf } from '../shared/rules.ts'
export async function validateDocument(file:string, name:string) {
  if(extension(name)!=='pdf')return
  if((await fs.stat(file)).size>100*1024*1024)throw Error('PDF 超过 100 MB')
  const data=await fs.readFile(file)
  if(!data.subarray(0,5).equals(Buffer.from('%PDF-'))||!data.subarray(-4096).includes('%%EOF')) throw Error('PDF 不完整')
  try{
    const pdf=await PDFDocument.load(data,{updateMetadata:false,throwOnInvalidObject:true})
    if(!pdf.getPageCount() || !pdf.getPage(0).getWidth())throw Error()
  }catch{throw Error('PDF 损坏或已加密')}
}
export async function validateImport(file:string,name:string,probe:string) {
  await validateDocument(file,name)
  const kind=kindOf(extension(name))
  if(kind!=='video'&&kind!=='audio')return
  const {stdout}=await promisify(execFile)(probe,['-v','error','-protocol_whitelist','file','-show_entries','stream=codec_type,codec_name,width,height:format=format_name','-of','json',file],{timeout:15000,maxBuffer:65536})
  const data=JSON.parse(stdout)
  if(!data.streams?.some((s:any)=>s.codec_name&&s.codec_type===kind && (kind==='audio'||s.height>0&&s.width>0))||/(?:image2|_pipe|^gif$)/.test(data.format?.format_name||''))throw Error('媒体内容与扩展名不符')
}

