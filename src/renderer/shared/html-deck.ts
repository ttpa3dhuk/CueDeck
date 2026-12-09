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
    image.removeAttribute('src')
    image.classList.remove('hidden')

    const refresh = async (): Promise<void> => {
      const frame = await window.api.htmlDeck.frame(slot, revision).catch(() => null)
      if (signal.aborted) return
      if (frame) {
        const previous = source
        revision = frame.revision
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
      for (const type of ['keydown', 'keyup'] as const) {
        image.addEventListener(type, event => {
          if (event.metaKey || event.ctrlKey || event.altKey || event.key === 'Tab') return
          event.preventDefault()
          event.stopPropagation()
          window.api.htmlDeck.input(slot, deckId, {
            type: type === 'keydown' ? 'keyDown' : 'keyUp', key: event.key, shift: event.shiftKey,
          })
          if (event.key === 'Escape') image.blur()
        }, { signal })
      }
    }

    this.stop = () => {
      listeners.abort()
      clearTimeout(timer)
      if (interactive) {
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
