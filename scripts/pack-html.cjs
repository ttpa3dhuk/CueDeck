const { readdir, readFile, lstat, writeFile } = require('node:fs/promises')
const { join, resolve, relative, sep } = require('node:path')

async function main() {
  const [folder, entry, output] = process.argv.slice(2)
  if (!folder || !entry || !output?.endsWith('.cdhtml')) {
    throw new Error('Usage: node scripts/pack-html.cjs <folder> <entry.html> <output.cdhtml>')
  }
  const root = resolve(folder)
  const files = []
  let bytes = 0
  async function collect(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const file = join(dir, item.name)
      if (item.name.startsWith('.') || !/^[\p{L}\p{N}_ -][\p{L}\p{N}_. -]*$/u.test(item.name)) continue
      if (item.isDirectory()) await collect(file)
      else if (item.isFile() && /\.(?:html?|css|js|png|jpe?g|webp|gif|mp4|webm|mp3|woff2?)$/i.test(file)) {
        bytes += (await lstat(file)).size
        if (bytes > 47 * 1024 * 1024 || files.length >= 512) throw new Error('HTML package is too large')
        files.push({ path: relative(root, file).split(sep).join('/'), base64: (await readFile(file)).toString('base64') })
      }
    }
  }
  await collect(root)
  if (!/\.html?$/i.test(entry) || !files.some(file => file.path === entry)) throw new Error('Entry HTML file is missing')
  const bundle = JSON.stringify({ version: 1, entry, files })
  if (Buffer.byteLength(bundle) > 64 * 1024 * 1024) throw new Error('HTML package exceeds 64 MiB')
  await writeFile(output, bundle, { flag: 'wx' })
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
