import { expect, it } from 'vitest'
import { parseHtmlPackage } from '../src/main/html-package'
const pack = (paths: string[]) => Buffer.from(JSON.stringify({
  version: 1, entry: 'index.html', files: paths.map(path => ({ path, base64: 'AA==' })),
}))
it('keeps resources under their relative paths with the correct media types', () => {
  const bundle = parseHtmlPackage(pack(['index.html', 'images/thumb.png', 'video/clip.mp4']))
  expect(bundle.files.get('video/clip.mp4')?.type).toBe('video/mp4')
  expect(bundle.files.get('images/thumb.png')?.bytes).toEqual(Buffer.from([0]))
})
it.each(['../escape.png', 'images/../../escape.png', 'images/evil%2fother.png', 'index.html'])(
  'rejects unsafe or duplicate paths such as %s', path => {
    expect(() => parseHtmlPackage(pack(['index.html', path]))).toThrow()
  },
)
