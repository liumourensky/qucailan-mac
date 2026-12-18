import { engine } from './engine.mjs'
import { build as bundle } from 'esbuild'
import { build } from 'vite'
import tailwindcss from '@tailwindcss/vite'

import path from 'node:path'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
// On Windows TEMP can use an 8.3 name. Use one module identity for entry points
// and aliases, otherwise the document chunk can include two copies of fflate.
const project = realpathSync.native(process.cwd())
process.chdir(project)
await engine()
mkdirSync('dist', { recursive: true })
await bundle({
  entryPoints: { main: 'src/main/index.ts', preload: 'src/preload/index.ts', mcp: 'src/main/mcp.ts' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  external: ['electron'],
  format: 'cjs',
  outExtension: { '.js': '.cjs' },
  outdir: 'dist',
})
await bundle({
  entryPoints: ['src/browser/extract.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'QCXExtractor',
  target: 'chrome140',
  outfile: 'dist/extract.js',
  minify: true,
})
await build({
  root: path.join(project, 'src/renderer'),
  base: './',
  plugins: [tailwindcss()],
  resolve: { alias: { pako: path.join(project, 'src/renderer/compression.ts') } },
  build: { outDir: '../../dist/ui', emptyOutDir: true, chunkSizeWarningLimit: 1600 },
})
// Avoid recursive cpSync with non-ASCII destinations on Windows Node 22.
// PDF.js ships a flat directory of binary maps and its license.
const maps = 'node_modules/pdfjs-dist/cmaps'
const dest = 'dist/ui/cmaps'
mkdirSync(dest, { recursive: true })
for (const entry of readdirSync(maps, { withFileTypes: true })) {
  if (!entry.isFile()) throw Error('PDF 字符映射目录包含非文件项')
  const source = path.join(maps, entry.name)
  const target = path.join(dest, entry.name)
  copyFileSync(source, target)
  if (!readFileSync(source).equals(readFileSync(target))) throw Error('PDF 字符映射复制校验失败')
}
