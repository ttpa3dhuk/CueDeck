import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const repository = 'https://raw.githubusercontent.com/google/fonts/main'
const catalogues = ['ofl', 'apache', 'ufl']
const maxFontBytes = 32 * 1024 * 1024
type GoogleFontRequest = (url: string, options: RequestInit) => Promise<Response>

interface GoogleFontFamily {
  root: string
  name: string
  filenames: string[]
}

const normalizedName = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

async function readGoogleFile(url: string, limit: number, request: GoogleFontRequest): Promise<Buffer | null> {
  const response = await request(url, { signal: AbortSignal.timeout(limit === maxFontBytes ? 30_000 : 12_000), redirect: 'error' })
  if (response.status === 404) return null
  if (!response.ok || !response.body) throw new Error(`Google Fonts HTTP ${response.status}`)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > limit) throw new Error('Google Fonts response too large')
      chunks.push(value)
    }
    return Buffer.concat(chunks, bytes)
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export async function findGoogleFont(name: string, request: GoogleFontRequest): Promise<GoogleFontFamily | null> {
  const slug = normalizedName(name).normalize('NFKD').replace(/[^a-z0-9]/g, '')
  if (!slug || slug.length > 100) return null
  const results = await Promise.all(catalogues.map(async catalogue => {
    const root = `${repository}/${catalogue}/${slug}`
    const buffer = await readGoogleFile(`${root}/METADATA.pb`, 128 * 1024, request)
    if (!buffer) return null
    const metadata = buffer.toString('utf8')
    const family = /^name:\s*"([^"]+)"/m.exec(metadata)?.[1]
    if (!family || normalizedName(family) !== normalizedName(name)) return null
    const filenames = [...new Set(Array.from(metadata.matchAll(/^\s*filename:\s*"([a-z0-9_.\[\], -]+\.ttf)"\s*$/gim), match => match[1]))]
    return filenames.length > 0 && filenames.length <= 32 ? { root, name: family, filenames } : null
  }))
  return results.find(result => result !== null) ?? null
}

/** Match the actual sfnt family, including typographic family for variable fonts. */
export function matchesGoogleFontFamily(bytes: Buffer, family: string): boolean {
  if (bytes.length < 12 || bytes.readUInt32BE(0) !== 0x00010000) return false
  const tables = bytes.readUInt16BE(4)
  for (let i = 0; i < tables && 12 + (i + 1) * 16 <= bytes.length; i++) {
    const entry = 12 + i * 16
    if (bytes.toString('ascii', entry, entry + 4) !== 'name') continue
    const offset = bytes.readUInt32BE(entry + 8)
    const length = bytes.readUInt32BE(entry + 12)
    if (length < 6 || offset + length > bytes.length) return false
    const count = bytes.readUInt16BE(offset + 2)
    const strings = bytes.readUInt16BE(offset + 4)
    for (let j = 0; j < count && 6 + (j + 1) * 12 <= length; j++) {
      const record = offset + 6 + j * 12
      const platform = bytes.readUInt16BE(record)
      const id = bytes.readUInt16BE(record + 6)
      if ((platform !== 0 && platform !== 3) || (id !== 1 && id !== 16)) continue
      const size = bytes.readUInt16BE(record + 8)
      const start = strings + bytes.readUInt16BE(record + 10)
      if (size % 2 || start + size > length) continue
      const value = Buffer.from(bytes.subarray(offset + start, offset + start + size)).swap16().toString('utf16le')
      if (normalizedName(value) === normalizedName(family)) return true
    }
    return false
  }
  return false
}

export async function withGoogleFontFiles<T>(family: GoogleFontFamily, request: GoogleFontRequest, use: (paths: string[]) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'cuedeck-google-fonts-'))
  try {
    const paths: string[] = []
    for (const filename of family.filenames) {
      const bytes = await readGoogleFile(`${family.root}/${encodeURIComponent(filename)}`, maxFontBytes, request)
      if (!bytes || !matchesGoogleFontFamily(bytes, family.name)) throw new Error('Google Fonts family mismatch')
      const path = join(directory, filename)
      await writeFile(path, bytes)
      paths.push(path)
    }
    return await use(paths)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
