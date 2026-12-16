import { audioPlayerGain } from '../../shared/audio-player-gain'
import { t } from '../../shared/i18n'
import { audioPlayerFiles, audioPlayerMediaUrl, AUDIO_FILE_EXTENSIONS, isAudioFile, type AudioPlayerFiles } from '../../shared/audio-file'
import { getState, subscribe } from '../shared/bus'
import { applySinkId, formatClock, shouldMuteMix } from '../shared/video'
import { elementAudioStream, LiveMeter } from '../shared/live-stream'

export function buildAudioPlayer(showError: (message: string) => void): HTMLElement {
  const panel = document.createElement('section')
  panel.className = 'audio-player'
  panel.setAttribute('aria-label', t('Аудиоплеер'))
  const playlist = document.createElement('div')
  playlist.className = 'audio-player-playlist'
  const playlistHeader = document.createElement('div')
  playlistHeader.className = 'audio-player-playlist-header'
  const playlistLabel = document.createElement('span')
  playlistLabel.textContent = t('Плейлист аудио')
  const playlistRows = document.createElement('div')
  playlistRows.className = 'audio-player-playlist-rows'
  const playlistViewport = document.createElement('div')
  playlistViewport.className = 'audio-player-playlist-viewport'
  const scrollThumb = document.createElement('div')
  scrollThumb.className = 'audio-player-scroll-thumb'
  scrollThumb.setAttribute('aria-hidden', 'true')
  playlistViewport.append(playlistRows, scrollThumb)
  let scrollDrag: { pointerId: number; y: number; top: number } | undefined

  function updatePlaylistScroll(): void {
    const visibleHeight = playlistRows.clientHeight
    const scrollRange = playlistRows.scrollHeight - visibleHeight
    scrollThumb.hidden = visibleHeight === 0 || scrollRange <= 0
    if (scrollThumb.hidden) return
    const rowHeight = playlistRows.firstElementChild?.getBoundingClientRect().height ?? 22
    const thumbHeight = Math.min(visibleHeight, rowHeight * 1.5)
    const thumbTop = (visibleHeight - thumbHeight) * playlistRows.scrollTop / scrollRange
    scrollThumb.style.height = `${thumbHeight}px`
    scrollThumb.style.top = `${thumbTop}px`
  }

  playlistRows.addEventListener('scroll', updatePlaylistScroll, { passive: true })
  new ResizeObserver(updatePlaylistScroll).observe(playlistViewport)
  scrollThumb.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    event.preventDefault()
    scrollDrag = { pointerId: event.pointerId, y: event.clientY, top: playlistRows.scrollTop }
    scrollThumb.setPointerCapture(event.pointerId)
    scrollThumb.classList.add('dragging')
  })
  scrollThumb.addEventListener('pointermove', event => {
    if (scrollDrag?.pointerId !== event.pointerId) return
    const travel = playlistRows.clientHeight - scrollThumb.getBoundingClientRect().height
    if (travel <= 0) return
    const scrollRange = playlistRows.scrollHeight - playlistRows.clientHeight
    playlistRows.scrollTop = scrollDrag.top + (event.clientY - scrollDrag.y) * scrollRange / travel
  })
  scrollThumb.addEventListener('lostpointercapture', () => {
    scrollDrag = undefined
    scrollThumb.classList.remove('dragging')
  })
  const pads = document.createElement('div')
  pads.className = 'audio-player-pads'
  const transport = document.createElement('div')
  transport.className = 'audio-player-transport'
  const playhead = document.createElement('input')
  playhead.title = t('Перемотка трека')
  playhead.type = 'range'
  playhead.className = 'audio-player-playhead'
  playhead.min = '0'
  playhead.max = '0'
  playhead.step = '0.1'
  playhead.setAttribute('aria-label', t('Перемотка трека'))
  const status = document.createElement('div')
  status.className = 'audio-player-status'
  const trackName = document.createElement('span')
  trackName.className = 'audio-player-track-name'
  const trackTime = document.createElement('button')
  trackTime.type = 'button'
  trackTime.className = 'audio-player-track-time'
  trackTime.title = t('Показать оставшееся время')
  trackTime.setAttribute('aria-pressed', 'false')
  let showRemaining = false
  trackTime.addEventListener('click', () => {
    showRemaining = !showRemaining
    trackTime.title = showRemaining ? t('Показать прошедшее время') : t('Показать оставшееся время')
    trackTime.setAttribute('aria-pressed', String(showRemaining))
    update()
  })
  status.append(trackName, trackTime)
  const level = document.createElement('div')
  level.className = 'audio-player-level'
  level.setAttribute('role', 'meter')
  level.setAttribute('aria-label', t('Уровень аудиоплеера'))
  level.setAttribute('aria-valuemin', '0')
  level.setAttribute('aria-valuemax', '100')
  level.setAttribute('aria-valuenow', '0')
  const volume = document.createElement('input')
  volume.type = 'range'
  volume.className = 'audio-player-volume'
  volume.min = '0'
  volume.max = '100'
  volume.step = 'any'
  volume.value = '100'
  volume.setAttribute('aria-label', t('Громкость аудиоплеера'))
  function updateVolumeLabel(): void {
    const gain = audioPlayerGain(volume.valueAsNumber / 100)
    const value = gain ? (20 * Math.log10(gain)).toFixed(1) : '−∞'
    const level = `${value} dB`
    volume.setAttribute('aria-valuetext', level)
    volume.title = `${t('Громкость аудиоплеера')} · ${level}`
  }
  updateVolumeLabel()
  const levelControls = document.createElement('div')
  levelControls.className = 'audio-player-level-controls'
  levelControls.append(level, volume)
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = AUDIO_FILE_EXTENSIONS.map(extension => `.${extension}`).join(',')
  input.hidden = true

  function createPlayer(): HTMLAudioElement {
    const player = new Audio()
    // The project media protocol is a separate origin. Request CORS before
    // setting src so Chromium lets the level meter capture the audio track.
    player.crossOrigin = 'anonymous'
    return player
  }

  const audio = createPlayer()
  audio.preload = 'metadata'
  const padCount = 4
  const padAudio = Array.from({ length: padCount }, createPlayer)
  const tracks: Array<{ name: string; path: string; url: string } | undefined> = Array(padCount).fill(undefined)
  const playlistButtons = new Map<number, HTMLButtonElement>()
  let current = -1
  let selectedTrack: number | undefined
  const selectedRows = new Set<number>()
  let selectionAnchor: number | undefined
  let draggedRows: HTMLElement[] = []
  let dropTarget: HTMLElement | undefined
  let selection = 0
  let repeat: 'off' | 'track' | 'playlist' = 'off'
  let shuffled = false
  const played = new Set<number>()
  let playingQueue = false
  let output = getState().audioOutputId
  let playerMuted = false
  let queueGain = 1
  let queueFadeFrame: number | undefined
  let queueExit: 'pause' | 'stop' | undefined
  let pausedByTransport = false

  function button(icon: string, label: string, onClick: (event: MouseEvent) => void): HTMLButtonElement {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = icon
    control.title = label
    control.setAttribute('aria-label', control.title)
    control.addEventListener('click', onClick)
    return control
  }

  function choose(index: number): void {
    selection = index
    input.multiple = index < 0
    input.click()
  }

  const addTracks = button('+', t('Добавить треки'), () => choose(-1))
  playlistHeader.append(playlistLabel, addTracks)
  playlist.append(playlistHeader, playlistViewport)

  const padButtons = padAudio.map((player, index) => {
    const pad = button('+', t('Добавить трек'), () => {
      const track = tracks[index]
      if (!track) {
        choose(index)
        return
      }
      if (player.src !== track.url) player.src = track.url
      else if (player.readyState > 0) player.currentTime = 0
      playAudio(player)
      updatePad()
    })
    function updatePad(): void {
      const playing = !player.paused && !player.ended
      pad.setAttribute('aria-pressed', String(playing))
      pad.style.setProperty('--track-progress', `${playing ? progressOf(player) : 0}%`)
    }
    pad.addEventListener('contextmenu', event => {
      event.preventDefault()
      if (player.paused || player.ended) {
        choose(index)
        return
      }
      player.pause()
      if (player.readyState > 0) player.currentTime = 0
      updatePad()
    })
    for (const event of ['play', 'pause', 'ended', 'error', 'timeupdate', 'loadedmetadata', 'emptied']) player.addEventListener(event, updatePad)
    updatePad()
    pads.append(pad)
    return pad
  })

  const queueOrder = () => Array.from(playlistRows.children, row => Number((row as HTMLElement).dataset.trackIndex))
  const hasPendingSelection = () => selectedTrack !== undefined && selectedTrack !== current

  function setQueueGain(gain: number): void {
    queueGain = gain
    audio.volume = audioPlayerGain(volume.valueAsNumber / 100) * gain
  }

  function cancelQueueFade(): void {
    if (queueFadeFrame !== undefined) cancelAnimationFrame(queueFadeFrame)
    queueFadeFrame = undefined
    queueExit = undefined
  }

  function fadeQueueTo(target: number, done: () => void): void {
    const from = queueGain
    const started = performance.now()
    const step = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - started) / 1000))
      setQueueGain(from + (target - from) * progress)
      if (progress < 1) queueFadeFrame = requestAnimationFrame(step)
      else {
        queueFadeFrame = undefined
        done()
      }
    }
    queueFadeFrame = requestAnimationFrame(step)
  }

  function playQueue(): void {
    if (!audio.paused && !hasPendingSelection() && !queueExit) return
    const index = selectedTrack ?? (current < 0 ? queueOrder()[0] : current)
    if (index === undefined) return
    const resume = index === current && !audio.ended && (pausedByTransport || queueExit === 'pause')
    cancelQueueFade()
    pausedByTransport = false
    if (index !== current || !playingQueue || audio.ended || audio.currentTime === 0) played.clear()
    playingQueue = index >= padCount
    if (playingQueue) {
      selectedTrack = index
      if (selectedRows.size === 0) {
        selectedRows.add(index)
        selectionAnchor = index
      }
    }
    if (!resume) setQueueGain(1)
    play(index, false)
    if (resume) fadeQueueTo(1, () => {})
  }

  function exitQueue(mode: 'pause' | 'stop'): void {
    if (current < 0 || queueExit === mode || (mode === 'pause' && audio.paused)) return
    cancelQueueFade()
    queueExit = mode
    if (mode === 'stop') playingQueue = false
    const finish = () => {
      queueExit = undefined
      pausedByTransport = mode === 'pause'
      audio.pause()
      if (mode === 'stop' && audio.readyState > 0) audio.currentTime = 0
      setQueueGain(mode === 'pause' ? 0 : 1)
      update()
    }
    if (audio.paused || audio.ended) finish()
    else fadeQueueTo(0, finish)
    update()
  }

  const playButton = button('▶', t('Играть / пауза'), () => {
    if (!audio.paused && !hasPendingSelection() && !queueExit) exitQueue('pause')
    else playQueue()
  })
  const stop = button('■', t('Стоп'), () => exitQueue('stop'))
  const loop = button('↻', t('Повтор выключен'), () => {
    repeat = repeat === 'off' ? 'track' : repeat === 'track' ? 'playlist' : 'off'
    audio.loop = repeat === 'track'
    publishMix()
    loop.textContent = repeat === 'track' ? '↻¹' : repeat === 'playlist' ? '↻≡' : '↻'
    loop.title = repeat === 'track' ? t('Повтор текущего трека')
      : repeat === 'playlist' ? t('Повтор плейлиста') : t('Повтор выключен')
    loop.setAttribute('aria-label', loop.title)
    loop.setAttribute('aria-pressed', String(repeat !== 'off'))
  })
  loop.className = 'audio-player-repeat'
  const shuffle = button('⇄', t('Перемешивание'), () => {
    shuffled = !shuffled
    shuffle.setAttribute('aria-pressed', String(shuffled))
  })
  loop.setAttribute('aria-pressed', 'false')
  shuffle.setAttribute('aria-pressed', 'false')
  transport.append(playButton, stop, loop, shuffle)
  const controls = document.createElement('div')
  controls.className = 'audio-player-controls'
  controls.append(playlist, pads, transport, playhead, status, input)
  panel.append(controls, levelControls)
  playhead.addEventListener('input', () => {
    if (playhead.disabled) return
    audio.currentTime = playhead.valueAsNumber
    update()
  })

  function progressOf(player: HTMLAudioElement): number {
    if (!Number.isFinite(player.duration) || player.duration <= 0) return 0
    return Math.min(100, 100 * player.currentTime / player.duration)
  }

  function update(): void {
    const track = tracks[current]
    trackName.textContent = track?.name ?? t('Аудиоплеер')
    trackName.title = track?.name ?? ''
    playButton.disabled = !track && !tracks.some((item, index) => index >= padCount && Boolean(item))
    stop.disabled = !track
    playButton.textContent = audio.paused || hasPendingSelection() || queueExit ? '▶' : '⏸'
    const duration = track && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
    const position = showRemaining && duration > 0
      ? `−${formatClock(Math.ceil(Math.max(0, duration - audio.currentTime)))}`
      : formatClock(audio.currentTime)
    trackTime.hidden = !track
    trackTime.disabled = duration === 0
    trackTime.textContent = track ? `${position} / ${formatClock(duration)}` : ''
    playhead.disabled = duration === 0
    playhead.max = String(duration)
    playhead.value = String(audio.currentTime)
    playhead.setAttribute('aria-valuetext', formatClock(audio.currentTime))
    const progress = progressOf(audio)
    for (const [index, control] of playlistButtons) {
      control.setAttribute('aria-pressed', String(selectedRows.has(index) || (selectedRows.size === 0 && index === selectedTrack)))
      control.classList.toggle('playing', index === current && !audio.paused)
      control.style.setProperty('--track-progress', `${index === current ? progress : 0}%`)
    }
  }

  function play(index: number, restart = true): void {
    const track = tracks[index]
    if (!track) return
    played.add(index)
    if (current !== index || audio.src !== track.url) {
      current = index
      audio.src = track.url
    } else if (restart && audio.readyState > 0) {
      audio.currentTime = 0
    }
    playAudio(audio)
    update()
  }

  function playAudio(player: HTMLAudioElement): void {
    void player.play().catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return
      showError(t('Не удалось воспроизвести аудио'))
    })
  }

  function clearTrack(index: number): void {
    if (index === current) {
      cancelQueueFade()
      pausedByTransport = false
      audio.pause()
      setQueueGain(1)
      audio.removeAttribute('src')
      audio.load()
      current = -1
      playingQueue = false
    }
    if (index === selectedTrack) selectedTrack = undefined
    tracks[index] = undefined
  }

  function selectTrack(index: number, event: MouseEvent): void {
    const order = queueOrder()
    if (event.shiftKey && selectionAnchor !== undefined) {
      const anchor = order.indexOf(selectionAnchor)
      const target = order.indexOf(index)
      if (!event.metaKey && !event.ctrlKey) selectedRows.clear()
      for (const item of order.slice(Math.min(anchor, target), Math.max(anchor, target) + 1)) selectedRows.add(item)
    } else {
      if (event.metaKey || event.ctrlKey) {
        if (selectedRows.has(index)) selectedRows.delete(index)
        else selectedRows.add(index)
      } else {
        selectedRows.clear()
        selectedRows.add(index)
      }
      selectionAnchor = index
    }
    selectedTrack = selectedRows.has(index) ? index : order.find(item => selectedRows.has(item))
    if (selectedTrack !== undefined && selectedTrack !== current && (audio.paused || audio.ended)) {
      const track = tracks[selectedTrack]
      if (track) {
        cancelQueueFade()
        pausedByTransport = false
        playingQueue = false
        current = selectedTrack
        setQueueGain(1)
        audio.src = track.url
        audio.load()
      }
    }
    update()
  }

  function removeTracks(indices: Iterable<number>): void {
    for (const index of indices) {
      clearTrack(index)
      playlistButtons.get(index)?.parentElement?.remove()
      playlistButtons.delete(index)
      selectedRows.delete(index)
      if (index === selectionAnchor) selectionAnchor = undefined
    }
    selectedTrack ??= queueOrder().find(index => selectedRows.has(index))
    updatePlaylistScroll()
    update()
    saveFiles()
  }

  playlistRows.addEventListener('keydown', event => {
    if ((event.key !== 'Backspace' && event.key !== 'Delete') || selectedRows.size === 0) return
    event.preventDefault()
    event.stopPropagation()
    removeTracks(selectedRows)
  })

  function makeTrack(path: string) {
    const name = path.split(/[\\/]/).pop() ?? path
    return { name, path, url: audioPlayerMediaUrl(path) }
  }

  function addTrack(path: string): void {
    const item = makeTrack(path)
    const index = tracks.push(item) - 1
    const row = document.createElement('div')
    row.className = 'audio-player-track'
    row.dataset.trackIndex = String(index)
    row.draggable = true
    const track = button(item.name, item.name, event => selectTrack(index, event))
    playlistButtons.set(index, track)
    row.append(track, button('×', t('Убрать трек'), () => {
      removeTracks(selectedRows.has(index) ? selectedRows : [index])
    }))
    playlistRows.append(row)
  }

  function assignPad(index: number, path: string | null): void {
    const player = padAudio[index]
    player.pause()
    player.removeAttribute('src')
    player.load()
    const item = path ? makeTrack(path) : undefined
    tracks[index] = item
    const pad = padButtons[index]
    pad.textContent = item?.name ?? '+'
    pad.title = item ? `${item.name} · ${t('ПКМ — остановить или заменить трек')}` : t('Добавить трек')
    pad.setAttribute('aria-label', item?.name ?? pad.title)
  }

  function currentFiles(): AudioPlayerFiles {
    return {
      queue: queueOrder().flatMap(index => tracks[index]?.path ?? []),
      pads: padAudio.map((_, index) => tracks[index]?.path ?? null),
    }
  }

  let projectPath = getState().projectPath
  let pendingFileUpdates = 0
  function saveFiles(): void {
    pendingFileUpdates++
    void window.api.audioPlayer.setFiles(projectPath, currentFiles()).then(ok => {
      if (!ok) showError(t('Не удалось сохранить треки аудиоплеера'))
    }).catch(() => showError(t('Не удалось сохранить треки аудиоплеера')))
      .finally(() => { pendingFileUpdates-- })
  }

  function restoreFiles(files: AudioPlayerFiles): void {
    if (current >= 0) clearTrack(current)
    selectedRows.clear()
    selectedTrack = undefined
    selectionAnchor = undefined
    playlistRows.replaceChildren()
    playlistButtons.clear()
    tracks.length = padCount
    audioPlayerFiles(files).queue.forEach(addTrack)
    padAudio.forEach((_, index) => assignPad(index, files.pads[index] ?? null))
    updatePlaylistScroll()
    update()
  }

  input.addEventListener('change', () => {
    const paths = Array.from(input.files ?? []).map(file => window.api.files.pathFor(file)).filter(isAudioFile)
    input.value = ''
    if (!paths.length) return
    if (selection < 0) {
      paths.forEach(addTrack)
      updatePlaylistScroll()
    } else {
      assignPad(selection, paths[0])
    }
    update()
    saveFiles()
  })

  function clearDropTarget(): void {
    dropTarget?.classList.remove('drop-before', 'drop-after')
    dropTarget = undefined
  }

  playlistRows.addEventListener('dragstart', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.audio-player-track')
    if (!row || !event.dataTransfer) return
    const index = Number(row.dataset.trackIndex)
    draggedRows = selectedRows.has(index)
      ? Array.from(playlistRows.querySelectorAll<HTMLElement>('.audio-player-track'))
        .filter(item => selectedRows.has(Number(item.dataset.trackIndex)))
      : [row]
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-cuedeck-audio-track', row.dataset.trackIndex ?? '')
  })
  playlistRows.addEventListener('dragover', event => {
    if (!draggedRows.length) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    clearDropTarget()
    const row = (event.target as HTMLElement).closest<HTMLElement>('.audio-player-track')
    if (!row || draggedRows.includes(row)) return
    const bounds = row.getBoundingClientRect()
    row.classList.add(event.clientY < bounds.top + bounds.height / 2 ? 'drop-before' : 'drop-after')
    dropTarget = row
  })
  playlistRows.addEventListener('drop', event => {
    if (!draggedRows.length) return
    event.preventDefault()
    if (dropTarget?.classList.contains('drop-before')) dropTarget.before(...draggedRows)
    else if (dropTarget) dropTarget.after(...draggedRows)
    clearDropTarget()
    draggedRows = []
    saveFiles()
  })
  playlistRows.addEventListener('dragend', () => {
    clearDropTarget()
    draggedRows = []
  })

  audio.addEventListener('ended', () => {
    const exiting = queueExit
    cancelQueueFade()
    pausedByTransport = false
    setQueueGain(1)
    if (exiting) {
      playingQueue = false
      if (exiting === 'stop' && audio.readyState > 0) audio.currentTime = 0
      update()
      return
    }
    const order = queueOrder()
    const following = shuffled ? order : order.slice(order.indexOf(current) + 1)
    let pending = following.filter(index => !played.has(index))
    if (pending.length === 0 && playingQueue && repeat === 'playlist') {
      played.clear()
      pending = shuffled && order.length > 1 ? order.filter(index => index !== current) : order
    }
    const next = shuffled ? pending[Math.floor(Math.random() * pending.length)] : pending[0]
    if (playingQueue && next !== undefined) {
      if (!hasPendingSelection()) {
        if (selectedRows.size === 1) {
          selectedRows.clear()
          selectedRows.add(next)
          selectionAnchor = next
        }
        selectedTrack = next
      }
      play(next)
    } else {
      update()
    }
  })
  for (const event of ['play', 'pause', 'timeupdate', 'loadedmetadata', 'durationchange', 'emptied', 'seeked']) audio.addEventListener(event, update)

  const players = [audio, ...padAudio]
  const seekRevision = players.map(() => 0)
  let mixFrame: number | undefined
  function publishMix(): void {
    if (mixFrame !== undefined) return
    mixFrame = requestAnimationFrame(() => {
      mixFrame = undefined
      window.api.audioPlayer.sendMix({
        at: Date.now(),
        muted: playerMuted,
        voices: players.map((player, index) => {
          const source = tracks[index === 0 ? current : index - 1]
          if (!source || player.src !== source.url) return null
          return {
            path: source.path,
            position: player.currentTime,
            playing: !player.paused && !player.ended,
            volume: player.volume,
            loop: player.loop,
            seek: seekRevision[index],
          }
        }),
      })
    })
  }

  players.forEach((player, index) => {
    player.addEventListener('seeking', () => {
      seekRevision[index]++
      publishMix()
    })
    for (const event of ['play', 'pause', 'ended', 'emptied', 'timeupdate', 'volumechange', 'loadedmetadata']) {
      player.addEventListener(event, publishMix)
    }
  })
  const mute = button('🔊', t('Приглушить аудиоплеер'), () => {
    playerMuted = !playerMuted
    mute.textContent = playerMuted ? '🔇' : '🔊'
    mute.title = playerMuted ? t('Включить звук аудиоплеера') : t('Приглушить аудиоплеер')
    mute.setAttribute('aria-label', mute.title)
    mute.setAttribute('aria-pressed', String(playerMuted))
    updateOutput(getState())
    publishMix()
  })
  mute.className = 'audio-player-mute'
  mute.setAttribute('aria-pressed', 'false')
  levelControls.append(mute)
  volume.addEventListener('input', () => {
    setQueueGain(queueGain)
    for (const player of padAudio) player.volume = audioPlayerGain(volume.valueAsNumber / 100)
    updateVolumeLabel()
  })
  const meters = players.map(() => new LiveMeter())
  let meterTimer: number | undefined

  function sampleLevel(): void {
    let active = false
    let peak = 0
    players.forEach((player, index) => {
      const playing = !player.paused && !player.ended
      active ||= playing
      const meter = meters[index]
      meter.attach(playing && !player.muted ? elementAudioStream(player) : null)
      peak = Math.max(peak, meter.level())
    })
    if (!shouldMuteMix(getState(), 'operator')) paintLevel(peak)
    if (!active) {
      window.clearInterval(meterTimer)
      meterTimer = undefined
    }
  }

  function paintLevel(peak: number): void {
    const percent = Math.round(Math.min(1, Math.max(0, peak)) * 100)
    level.style.setProperty('--audio-level', `${percent}%`)
    level.setAttribute('aria-valuenow', String(percent))
  }

  window.api.audioPlayer.onLevel(peak => {
    if (shouldMuteMix(getState(), 'operator')) paintLevel(peak)
  })

  for (const player of players) {
    player.addEventListener('playing', () => {
      meterTimer ??= window.setInterval(sampleLevel, 50)
    })
  }
  const updateOutput = (state: ReturnType<typeof getState>): void => {
    const muted = playerMuted || shouldMuteMix(state, 'operator')
    if (playerMuted || state.video.muted || state.blackout || state.testScreen?.manual) paintLevel(0)
    for (const player of players) player.muted = muted
    if (state.audioOutputId === output) return
    output = state.audioOutputId
    for (const player of players) void applySinkId(player, output)
  }
  for (const player of players) void applySinkId(player, output)
  updateOutput(getState())
  restoreFiles(audioPlayerFiles(getState().audioPlayerFiles))
  subscribe((state, patch) => {
    updateOutput(state)
    const switchedProject = state.projectPath !== projectPath
    projectPath = state.projectPath
    if (!switchedProject && (pendingFileUpdates || (patch && !('audioPlayerFiles' in patch)))) return
    const files = audioPlayerFiles(state.audioPlayerFiles)
    if (JSON.stringify(files) !== JSON.stringify(currentFiles())) restoreFiles(files)
  })
  window.api.audioPlayer.onCommand(command => {
    switch (command) {
      case 'play': playQueue(); break
      case 'pause': exitQueue('pause'); break
      case 'stop': stop.click(); break
      case 'mute': mute.click(); break
      default: {
        const index = Number(command.slice('pad/'.length)) - 1
        if (tracks[index]) padButtons[index].click()
      }
    }
  })
  publishMix()
  update()
  return panel
}
