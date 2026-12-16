import type { HtmlDeckSlot } from '../../shared/html-deck.js'

export class HtmlDeckView {
  private stop: (() => void) | undefined

  clear(): void {
    this.stop?.()
    this.stop = undefined
  }

  show(image: HTMLImageElement, slot: HtmlDeckSlot, interactive = false): void {
    this.clear()
    const listeners = new AbortController()
    const { signal } = listeners
    let revision = 0
    let source = ''
    let deckId = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const pressedKeys = new Map<string, { key: string; shift: boolean }>()
    const releaseKeys = (): void => {
      for (const key of pressedKeys.values()) {
        window.api.htmlDeck.input(slot, deckId, { type: 'keyUp', ...key })
      }
      pressedKeys.clear()
    }
    image.removeAttribute('src')
    image.classList.remove('hidden')

    const refresh = async (): Promise<void> => {
      const frame = await window.api.htmlDeck.frame(slot, revision).catch(() => null)
      if (signal.aborted) return
      if (frame) {
        const previous = source
        revision = frame.revision
        if (deckId !== frame.deckId) releaseKeys()
        deckId = frame.deckId
        source = URL.createObjectURL(new Blob([frame.bytes as BlobPart], { type: 'image/jpeg' }))
        image.src = source
        if (previous) URL.revokeObjectURL(previous)
      }
      timer = setTimeout(() => void refresh(), 40)
    }

    if (interactive) {
      image.tabIndex = 0
      image.dataset.htmlDeckInput = ''
      image.addEventListener('click', event => {
        if (!deckId) return
        image.focus({ preventScroll: true })
        const rect = image.getBoundingClientRect()
        const { naturalWidth, naturalHeight } = image
        if (!naturalWidth || !naturalHeight || !rect.width || !rect.height) return
        const fit = getComputedStyle(image).objectFit
        const scale = fit === 'cover'
          ? Math.max(rect.width / naturalWidth, rect.height / naturalHeight)
          : Math.min(rect.width / naturalWidth, rect.height / naturalHeight)
        const width = fit === 'fill' ? rect.width : naturalWidth * scale
        const height = fit === 'fill' ? rect.height : naturalHeight * scale
        const x = Math.floor((event.clientX - rect.left - (rect.width - width) / 2) * naturalWidth / width)
        const y = Math.floor((event.clientY - rect.top - (rect.height - height) / 2) * naturalHeight / height)
        window.api.htmlDeck.input(slot, deckId, { type: 'click', x, y, width: naturalWidth, height: naturalHeight })
      }, { signal })
      image.addEventListener('keydown', event => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.key === 'Tab') return
        event.preventDefault()
        event.stopPropagation()
        const code = event.code || event.key
        const pressed = pressedKeys.get(code)
        if (!deckId || (event.repeat && !pressed)) {
          if (event.key === 'Escape') image.blur()
          return
        }
        const key = pressed ?? { key: event.key, shift: event.shiftKey }
        pressedKeys.set(code, key)
        window.api.htmlDeck.input(slot, deckId, { type: 'keyDown', ...key })
        if (event.key === 'Escape') {
          releaseKeys()
          image.blur()
        }
      }, { signal })
      image.addEventListener('keyup', event => {
        const code = event.code || event.key
        const key = pressedKeys.get(code)
        if (!key) return
        event.preventDefault()
        event.stopPropagation()
        pressedKeys.delete(code)
        window.api.htmlDeck.input(slot, deckId, { type: 'keyUp', ...key })
      }, { signal })
      image.addEventListener('blur', releaseKeys, { signal })
      window.addEventListener('blur', releaseKeys, { signal })
    }

    this.stop = () => {
      listeners.abort()
      clearTimeout(timer)
      if (interactive) {
        releaseKeys()
        image.blur()
        image.removeAttribute('tabindex')
        delete image.dataset.htmlDeckInput
      }
      image.classList.add('hidden')
      image.removeAttribute('src')
      if (source) URL.revokeObjectURL(source)
    }
    void refresh()
  }
}
