/** The transport uses both buttons and labels with a visually hidden checkbox. */
export function setupTimerHints(panel: HTMLElement): void {
  const hint = document.createElement('div')
  hint.className = 'timer-control-hint'
  hint.setAttribute('role', 'tooltip')
  hint.hidden = true
  document.body.append(hint)
  let pending: number | undefined
  function hide(): void {
    window.clearTimeout(pending)
    hint.hidden = true
  }
  for (const control of panel.querySelectorAll<HTMLElement>('button, select, input[type=number], .timer-icon-toggle')) {
    const text = control.title || control.getAttribute('aria-label')
    if (!text) continue
    control.removeAttribute('title')
    const input = control.querySelector('input') ?? control
    if (!input.hasAttribute('aria-label')) input.setAttribute('aria-label', text)
    const show = (): void => {
      hide()
      pending = window.setTimeout(() => {
        const rect = control.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        hint.textContent = text
        hint.hidden = false
        const left = Math.min(rect.left, window.innerWidth - hint.offsetWidth - 8)
        hint.style.left = Math.max(8, left) + 'px'
        hint.style.top = (rect.top > hint.offsetHeight + 8 ? rect.top - hint.offsetHeight - 6 : rect.bottom + 6) + 'px'
      }, 350)
    }
    control.addEventListener('pointerenter', show)
    control.addEventListener('pointerleave', hide)
    control.addEventListener('pointerdown', hide)
    control.addEventListener('focusin', () => { if (input.matches(':focus-visible')) show() })
    control.addEventListener('focusout', hide)
  }
  window.addEventListener('blur', hide)
  window.addEventListener('keydown', hide)
  window.addEventListener('resize', hide)
}
