import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('../src/renderer/presenter/main.ts', import.meta.url), 'utf8')
function section(start: string, end: string): string {
  const from = source.indexOf(start)
  return source.slice(from, source.indexOf(end, from))
}

function harness() {
  const take = vi.fn()
  const activate = vi.fn()
  const showBanner = vi.fn()
  const takeBtn = new EventTarget()
  const fadeBtn = new EventTarget()
  const window = { api: { playlist: { activate }, preview: { take } } }
  const entries = [{ id: 'old', kind: 'pdf' }, { id: 'next', kind: 'pdf' }]
  const js = ts.transpileModule(`
    let pendingPlaylistClickTimer = null
    let playlistSelectionAnchor = null
    const selectedPlaylistIds = new Set()
    const cancelPlaylistActivation = () => { pendingPlaylistClickTimer = null }
    const paintPlaylistSelection = () => {}
    ${section('const playlistNodes =', '// Inline rename of a playlist entry')}
    ${section('function dispatchHotkey(', 'function toggleAudienceOutput(')}
    ${section("  takeBtn!.addEventListener('click'", '  const fadeControls')}
    return {
      activateEntry,
      dispatchHotkey,
      clickPending(pending) { pendingPlaylistClickTimer = pending ? 1 : null }
    }
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const presenter = new Function(
    'window', 'takeBtn', 'fadeBtn', 'getState', 'programHasVideo', 't', 'showBanner', js,
  )(window, takeBtn, fadeBtn, () => ({
    playlist: entries, playlistFolders: [], missingIds: [], preview: { playlistId: 'old' },
  }), () => false, (s: string) => s, showBanner)
  return {
    take, activate, showBanner, ...presenter,
    load(id: string) {
      let finish!: (result: { ok: boolean }) => void
      activate.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      const request = presenter.activateEntry({ id, kind: 'pdf' }, false)
      return async () => { finish({ ok: true }); await request }
    },
    cut() { takeBtn.dispatchEvent(new Event('click')) },
    fade() { fadeBtn.dispatchEvent(new Event('click')) },
  }
}

describe('taking the playlist preview', () => {
  it('blocks screen and keyboard or MIDI TAKE during activation and keeps the selected transition', async () => {
    const h = harness()
    const finish = h.load('new')

    h.cut()
    h.fade()
    h.dispatchHotkey('take')
    h.dispatchHotkey('takeAlt')
    expect(h.take).not.toHaveBeenCalled()
    expect(h.showBanner).toHaveBeenCalledTimes(4)

    await finish()
    h.cut()
    h.fade()
    h.dispatchHotkey('take')
    expect(h.take.mock.calls).toEqual([[undefined], ['fade'], [undefined]])
  })

  it('blocks TAKE while a playlist click is queued or a newer load still runs', async () => {
    const h = harness()
    h.clickPending(true)
    h.cut()
    expect(h.take).not.toHaveBeenCalled()
    h.clickPending(false)

    const finishFirst = h.load('first')
    const finishSecond = h.load('second')
    await finishFirst()
    h.fade()
    expect(h.take).not.toHaveBeenCalled()

    await finishSecond()
    h.fade()
    expect(h.take).toHaveBeenCalledWith('fade')
  })

  it('blocks screen and MIDI TAKE during the load requested by Playlist Next', async () => {
    const h = harness()
    let finish!: (result: { ok: boolean }) => void
    h.activate.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))

    h.dispatchHotkey('playlistNext')
    expect(h.activate).toHaveBeenCalledWith('next')
    h.fade()
    h.dispatchHotkey('take')
    expect(h.take).not.toHaveBeenCalled()

    finish({ ok: true })
    await Promise.resolve()
    h.fade()
    expect(h.take).toHaveBeenCalledWith('fade')
  })
})
