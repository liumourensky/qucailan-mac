import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
const root = path.resolve(process.env.QCX_ASSETS || 'vendor')
const lock = JSON.parse(fs.readFileSync('docs/ASSET_LOCK.json'))
export const digest = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
export function stage() {
  for (const [name, row] of Object.entries(lock)) {
    const s = path.join(root, name),
      dest = 'resources/' + name
    if (!fs.existsSync(s) || digest(s) !== row.sha256) throw Error('资产未就绪或指纹不匹配 ' + name)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(s, dest)
  }
}
export async function engine() {
  stage()
  await build({
    entryPoints: ['src/main/infer.cjs'],
    platform: 'node',
    bundle: true,
    format: 'cjs',
    target: 'node24',
    outfile: 'resources/infer.cjs',
    plugins: [
      {
        name: 'cpu-ort',
        setup(b) {
          b.onLoad({ filter: /onnxruntime-node[\\/]dist[\\/]binding.js$/ }, ({ path }) => ({
            contents: fs
              .readFileSync(path, 'utf8')
              .replace(
                /require\(\x60\.\.\/bin\/.*?\x60\)/,
                "require(require('node:path').join(__dirname,'ort','onnxruntime_binding.node'))",
              ),
          }))
        },
      },
    ],
  })
}
