import { extname } from 'node:path'

export const MAX_HTML_PACKAGE_BYTES = 64 * 1024 * 1024
const mediaTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
  '.woff': 'font/woff', '.woff2': 'font/woff2',
}
export function htmlResourceType(path: string): string | undefined {
  return Object.hasOwn(mediaTypes, extname(path).toLowerCase()) ? mediaTypes[extname(path).toLowerCase()] : undefined
}

export function parseHtmlPackage(bytes: Buffer) {
  if (bytes.length > MAX_HTML_PACKAGE_BYTES) throw new Error('HTML package exceeds 64 MiB')
  const bundle = JSON.parse(bytes.toString('utf8'))
  if (bundle?.version !== 1 || typeof bundle.entry !== 'string' || !Array.isArray(bundle.files) || bundle.files.length > 512) {
    throw new Error('Invalid HTML package')
  }
  const files = new Map<string, { bytes: Buffer; type: string }>()
  for (const { path, base64 } of bundle.files) {
    const type = typeof path === 'string' ? htmlResourceType(path) : undefined
    if (!type || !path.split('/').every((part: string) => /^[\p{L}\p{N}_ -][\p{L}\p{N}_. -]*$/u.test(part)) ||
        typeof base64 !== 'string' || files.has(path)) throw new Error('Invalid HTML package resource')
    const data = Buffer.from(base64, 'base64')
    if (data.toString('base64') !== base64) throw new Error('Invalid HTML package data')
    files.set(path, { bytes: data, type })
  }
  if (!files.get(bundle.entry)?.type.startsWith('text/html')) throw new Error('Missing HTML package entry')
  return { entry: bundle.entry as string, files }
}
