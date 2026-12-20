import type { ListItem } from '../../shared/types'
import { setupTimerHints } from './timer-hints'
import { DxvOverlayView } from '../shared/dxv-overlay-view'
import { dxvEnabled } from '../../shared/dxv-enabled'
import { DxvPlayback } from '../shared/dxv-playback'
import { midiButtonKey, midiButtonMessage, midiFaderMessage, readMidiButton, type MidiButton } from '../../shared/midi-hotkeys'
import { HtmlDeckView } from '../shared/html-deck'
import { DEFAULT_HTML_CANVAS, MAX_HTML_CANVAS_SIDE, MIN_HTML_CANVAS_SIDE, sanitizeHtmlCanvasSize } from '../../shared/html-deck'
import { PLAYLIST_COLORS, type PlaylistColor } from '../../shared/playlist-colors'
import { buildAudioPlayer } from './audio-player'
import { isAudioFile } from '../../shared/audio-file'
import { videoReportId } from '../../shared/program-source'
import { slidePosition, pageForSlideLabel } from '../../shared/slide-numbering'
import { slideActorAt } from '../../shared/slide-triggers'
import { SlideInteractive } from '../shared/slide-interactive'
import { SlideLinkButtons } from '../shared/slide-link-buttons'
import { SlideVisitedLinks, visitedLinkCrops } from '../shared/slide-visited-links'
import { shouldReloadPreviewDocument, shouldReloadProgramDocument } from '../shared/program-document-reload'
import { isVisitedLink } from '../../shared/slide-visited-links'
import { SlideAudio } from '../shared/slide-audio'
import { SlideVideoForeground } from '../shared/slide-video-foreground'
import { rejectAudioOnlyVideo } from '../shared/video-content'
import { SlideGifs } from '../shared/slide-gifs'
import { configureProgramMirror, loadProgramVideo, releaseProgramVideo, programVideoCanvas, programVideoReady, programClockOwner } from '../shared/program-mirror'
import { setupTestScreen } from '../shared/test-screen-controller'
import { testScreenVisible } from '../../shared/test-screen'
import { ProgramTimerAudio } from '../shared/program-timer-audio'
import { TakeFade } from '../shared/take-fade'
import { paddingBox } from '../shared/element-box'
import { SlidePaintTracker, overlayFrameReady } from '../shared/slide-paint'
import { safeDisplayLayout } from '../../shared/display-safety'
import { FADE_MAX_MS, sanitizeTakeFadeMs } from '../../shared/take-transition'
import { nextPlaylistFolderName, type PlaylistInsertPosition } from '../../shared/playlist-folders'
import { initBus, getState, subscribe } from '../shared/bus'
import { PreparationProgress } from '../shared/preparation-progress'
import { loadDocument, clearDocument, renderPageTo, prerender, totalPages, PdfLoader } from '../shared/pdf-frame-client'
import { remainingMs, startTick, timerView, type TimerView } from '../shared/timer'
import {
  applySinkId,
  crossfadeToImage,
  formatClock,
  isVideoPath,
  knownElementDuration,
  placeSlideOverlay,
  shouldMute,
  slideMediaAt,
  slideVideoSrc,
  syncVideoElement,
  videoPosition,
  videoSrc,
} from '../shared/video'
import { elementAudioStream, LiveMeter, LivePool, LiveView, listMediaDevices } from '../shared/live-stream'
import { liveDisplayName, liveFitFor, parseLiveUri, normalizeWindowFps } from '../../shared/live'
import { isMicrosoftFont } from '../../shared/ms-fonts'
import { WINDOW_TITLES } from '../../shared/window-titles'
import { getLang, t, type Lang } from '../../shared/i18n'
import { translateDom } from '../shared/i18n-dom'
import { LIST_FADE_MAX_MS } from '../../shared/types'
import { OMT_OUTPUTS } from '../../shared/types'
import type { NdiFps, NdiOutputId, NdiResolution, NdiStatus, ListMode, OmtFps, OmtOutputId, OmtResolution, OmtStatus, ProfileAudioOutput, ProfileGroup, RemoteStatus, SyphonReason, SyphonStatus, UiTheme, VenueProfile } from '../../shared/types'
import { DONATE_URL, SUPPORT_URL } from '../../preload/api'
import { initStreamUi } from './stream-ui'
import { setupSettingsWindow } from './settings-window'
import { timerFontCss } from '../../shared/timer-font'
import { refreshTimerFonts, syncTimerFontSelect, setupTimerFontBrowsing } from './timer-font-ui'
import { setupAudienceTimerUi } from './audience-timer-ui'
import { resolveFrameStepDeck, resolveRangeActionForKey } from '../shared/video-focus'
import { videoRangeLayout } from '../../shared/video-range'
import { formatFrameTimecode } from '../../shared/frame-timecode'
import { initOmtInputUi, openOmtInputModal } from './omt-input-ui'
import type {
  AppState,
  DisplayInfo,
  DisplayMap,
  Layout,
  LiveFit,
  PlaylistEntry,
  Role,
  SlideTakeMode,
  TimerMode,
  TimerPosition,
  VideoTakeMode,
  VideoDeck,
  VideoRange,
  VideoRangeEdge,
  VideoRangeUpdateResult,
  FrameStepIdentity,
  FrameTimecode,
} from '../../preload/api'

const role: Role = (new URL(location.href).searchParams.get('role') as Role) ?? 'operator'
document.body.dataset.role = role
// Одна страница на две роли, поэтому имя окна (по нему окно ищут в NDI/OBS/vMix)
// ставится тут, а не в <title>: статический заголовок перебил бы title окна.
document.title = WINDOW_TITLES[role]
// Статичный текст страницы — на язык интерфейса, пока код ниже не начал рисовать (i18n.ts).
translateDom()

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

// Имя файла из пути — и POSIX, и Windows-разделители
const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? ''

const slidePlaceholder = $('slide-placeholder')
const pdfName = $('pdf-name')
const slideCounter = $('slide-counter')
const slideRemaining = $('slide-remaining')
const timerDisplay = $('timer-display')
const timerToggle = $<HTMLButtonElement>('timer-toggle')
const timerReset = $<HTMLButtonElement>('timer-reset')
const blackoutToggle = $<HTMLButtonElement>('blackout-toggle')
const durationInput = role === 'operator' ? $<HTMLInputElement>('duration-input') : null
const durationSecInput = role === 'operator' ? $<HTMLInputElement>('duration-sec-input') : null
const modeSelect = role === 'operator' ? $<HTMLSelectElement>('mode-select') : null
const playlistList = role === 'operator' ? $<HTMLOListElement>('playlist-list') : null
const playlistEmpty = role === 'operator' ? $('playlist-empty') : null
const playlistAddBtn = role === 'operator' ? $<HTMLButtonElement>('playlist-add') : null
const addMenu = role === 'operator' ? $('add-menu') : null
const playlistCompactToggle = role === 'operator' ? $<HTMLInputElement>('playlist-compact-toggle') : null
const playlistAutoAdvanceToggle = role === 'operator' ? $<HTMLInputElement>('playlist-auto-advance-toggle') : null
const kvPreview = role === 'operator' ? $('kv-preview') : null
const kvSetBtn = role === 'operator' ? $<HTMLButtonElement>('kv-set') : null
const kvClearBtn = role === 'operator' ? $<HTMLButtonElement>('kv-clear-menu') : null

let sofficePresentCache: boolean | null = null

async function checkSoffice(): Promise<boolean> {
  if (sofficePresentCache !== null) return sofficePresentCache
  sofficePresentCache = await window.api.soffice.check()
  return sofficePresentCache
}

let kvBlobUrl: string | null = null
let kvLoadedForPath: string | null | undefined = undefined

async function refreshKeyVisualPreview(state: AppState): Promise<void> {
  if (!kvPreview || !kvClearBtn) return
  const path = state.keyVisualPath
  kvClearBtn.disabled = !path

  if (path === kvLoadedForPath) return
  kvLoadedForPath = path

  if (kvBlobUrl) {
    URL.revokeObjectURL(kvBlobUrl)
    kvBlobUrl = null
  }

  // Мини-превью в тулбаре: состояние передаём картинкой/рамкой + title,
  // текст в 57×32 не влезает.
  if (!path) {
    kvPreview.classList.add('kv-empty')
    kvPreview.classList.remove('kv-video')
    kvPreview.title = t('Нет заставки — Blackout покажет чёрный экран')
    kvPreview.style.backgroundImage = ''
    return
  }

  // Видео-заставку в мини-превью не показываем: тянуть ролик в память ради
  // 57×32 нельзя, а кадр из него взять нечем. Помечаем текстом и рамкой.
  if (isVideoPath(path)) {
    kvPreview.classList.remove('kv-empty')
    kvPreview.classList.add('kv-video')
    kvPreview.title = t('Видео-заставка: {name} — крутится в цикле, пока включён Blackout', { name: baseName(path) })
    kvPreview.style.backgroundImage = ''
    return
  }
  kvPreview.classList.remove('kv-video')

  const data = await window.api.keyvisual.read()
  if (!data) {
    kvPreview.classList.add('kv-empty')
    kvPreview.title = t('Не удалось загрузить файл заставки')
    kvPreview.style.backgroundImage = ''
    return
  }
  const blob = new Blob([data.bytes as BlobPart], { type: data.mime })
  kvBlobUrl = URL.createObjectURL(blob)
  kvPreview.classList.remove('kv-empty')
  kvPreview.title = t('Заставка: {name}', { name: baseName(path) })
  kvPreview.style.backgroundImage = `url(${kvBlobUrl})`
}
const currentCanvas = $<HTMLCanvasElement>('current-canvas')
const slideGifs = new SlideGifs(currentCanvas, 'program')
const currentImage = $<HTMLImageElement>('current-image')
let currentVideo = $<HTMLVideoElement>('current-video')
const currentLive = $<HTMLVideoElement>('current-live')
const currentLiveStatus = $('current-live-status')
const currentLiveInfo = $('current-live-info')
const currentMeterEl = $('current-meter')
const currentLiveFit = role === 'operator' ? $<HTMLSelectElement>('current-live-fit') : null
let mediaOverlay = $<HTMLVideoElement>('media-overlay')
const videoControls = role === 'operator' ? $('video-controls') : null
const videoPlayBtn = role === 'operator' ? $<HTMLButtonElement>('video-play') : null
const videoRestartBtn = role === 'operator' ? $<HTMLButtonElement>('video-restart') : null
const videoScrub = role === 'operator' ? $<HTMLInputElement>('video-scrub') : null
const videoTime = role === 'operator' ? $('video-time') : null
const videoMuteBtn = role === 'operator' ? $<HTMLButtonElement>('video-mute') : null
const previewSourceMuteBtn = role === 'operator' ? $<HTMLButtonElement>('preview-source-mute') : null
const videoError = $('video-error')

interface TimelineRefs {
  root: HTMLElement | null
  range: HTMLElement | null
  inMarker: HTMLElement | null
  outMarker: HTMLElement | null
}
function timelineRefs(root: HTMLElement | null): TimelineRefs {
  return {
    root,
    range: root?.querySelector<HTMLElement>('.timeline-range') ?? null,
    inMarker: root?.querySelector<HTMLElement>('.timeline-marker.in') ?? null,
    outMarker: root?.querySelector<HTMLElement>('.timeline-marker.out') ?? null,
  }
}
const programTimeline = timelineRefs(role === 'operator' ? $('program-timeline') : null)
const previewTimeline = timelineRefs(role === 'operator' ? $('preview-timeline') : null)
const timelineMenu = role === 'operator' ? $('timeline-menu') : null
let timelineMenuDeck: VideoDeck | null = null
const timecodeCache: Record<VideoDeck, FrameTimecode | null> = { program: null, preview: null }
const timecodeSeq: Record<VideoDeck, number> = { program: 0, preview: 0 }
const timecodePending: Record<VideoDeck, { seq: number; identity: FrameStepIdentity; key: string } | null> = {
  program: null,
  preview: null,
}
const timecodeKey: Record<VideoDeck, string> = { program: '', preview: '' }
const draggingScrub: Record<VideoDeck, boolean> = { program: false, preview: false }
const nextCanvas = $<HTMLCanvasElement>('next-canvas')
const nextGifs = new SlideGifs(nextCanvas, 'program')
let nextGifKey = ''
const nextEmpty = $('next-empty')
const notesInput = $<HTMLTextAreaElement>('notes-input')
const notesReadonly = $('notes-readonly')
const banner = $('banner')
// Раздел «Экраны» окна «Настройки» (бывшая модалка «Настройка экранов»).
const setupModal = $('setup-section')
const settingsModal = $('settings-modal')

let programLoadGeneration = 0
let docLoaded = false
let lastRenderedSlide = -1
const slidePaint = new SlidePaintTracker()
let currentImageBlobUrl: string | null = null
const currentImageUnder = role === 'operator' ? $<HTMLImageElement>('current-image-under') : null
let lastSinkId: string | null | undefined = undefined

// ── Preview deck (operator only) ───────────────────────────────────────────
const isOperator = role === 'operator'
const videoForeground = new SlideVideoForeground(currentCanvas, mediaOverlay, isOperator, () => updateMediaOverlay(getState()))
const slideAudio = new SlideAudio()
const slideInteractive = new SlideInteractive(currentCanvas, () => updateMediaOverlay(getState()))
const slideVisitedLinks = new SlideVisitedLinks(currentCanvas, () => updateMediaOverlay(getState()))
const slideLinks = new SlideLinkButtons(currentCanvas, 'slide-video-menu-button slide-pptx-link')
const previewCanvas = isOperator ? $<HTMLCanvasElement>('preview-canvas') : null
const previewGifs = previewCanvas ? new SlideGifs(previewCanvas, 'preview') : null
const previewImage = isOperator ? $<HTMLImageElement>('preview-image') : null
const previewVideo = isOperator ? $<HTMLVideoElement>('preview-video') : null
const previewLive = isOperator ? $<HTMLVideoElement>('preview-live') : null
const previewLiveStatus = isOperator ? $('preview-live-status') : null
const previewLiveInfo = isOperator ? $('preview-live-info') : null
const previewMeterEl = isOperator ? $('preview-meter') : null
const previewLiveFit = isOperator ? $<HTMLSelectElement>('preview-live-fit') : null
const previewPlaceholder = isOperator ? $('preview-placeholder') : null
const previewVideoControls = isOperator ? $('preview-video-controls') : null
const previewVideoPlay = isOperator ? $<HTMLButtonElement>('preview-video-play') : null
const previewVideoRestart = isOperator ? $<HTMLButtonElement>('preview-video-restart') : null
const previewVideoScrub = isOperator ? $<HTMLInputElement>('preview-video-scrub') : null
const previewVideoTime = isOperator ? $('preview-video-time') : null
const previewVideoError = isOperator ? $('preview-video-error') : null
const previewPrevBtn = isOperator ? $<HTMLButtonElement>('preview-prev') : null
const previewNextBtn = isOperator ? $<HTMLButtonElement>('preview-next') : null
const previewCounter = isOperator ? $('preview-counter') : null
const takeBtn = isOperator ? $<HTMLButtonElement>('take-btn') : null
const fadeBtn = isOperator ? $<HTMLButtonElement>('fade-btn') : null
const takeFadeInput = isOperator ? $<HTMLInputElement>('take-fade-ms') : null
const videoTakeModeSelect = isOperator ? $<HTMLSelectElement>('video-take-mode') : null
const slideTakeModeSelect = isOperator ? $<HTMLSelectElement>('slide-take-mode') : null

// ── Мониторы выходов + тема оператора ─────────────────────────────────────
const outputMonitors = isOperator ? $('output-monitors') : null

// ── Speaker flash message (1.1) ────────────────────────────────────────────
const speakerMessageOverlay = $('speaker-message')
const smInput = isOperator ? $<HTMLInputElement>('sm-input') : null
const smClear = isOperator ? $<HTMLButtonElement>('sm-clear') : null

const previewLoader = isOperator ? new PdfLoader() : null
let previewDocLoaded = false
let previewLastRenderedSlide = -1
let previewImageBlobUrl: string | null = null
let prevPreviewPath: string | null = null
let prevPreviewSha1: string | null = null
let prevPreviewHtmlDeckId: string | undefined
let previewLoadGeneration = 0

function clearCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')
  if (ctx) {
    canvas.width = 1
    canvas.height = 1
    ctx.clearRect(0, 0, 1, 1)
  }
}

/** Во время наплыва старый кадр ещё висит нижним слоем — освобождаем позже. */
function disposeCurrentImage(afterMs = 0): void {
  if (!currentImageBlobUrl) return
  const url = currentImageBlobUrl
  currentImageBlobUrl = null
  if (afterMs > 0) setTimeout(() => URL.revokeObjectURL(url), afterMs)
  else URL.revokeObjectURL(url)
}

function unloadCurrentVideo(): void {
  dxvProgram.clear()
  releaseProgramVideo(currentVideo)
  if (currentVideo.src) {
    currentVideo.pause()
    currentVideo.removeAttribute('src')
    currentVideo.load()
  }
  currentVideo.classList.add('hidden')
}

// ── Слайд-видео из PPTX (2.10) ───────────────────────────────────────────────
// Ролик извлечён в pptx-cache при импорте; накладываем <video> поверх канваса
// программы по прямоугольнику плейсхолдера. Управление — общий клок
// state.video (оператор — авторитет), как у «файл целиком — видео».

let overlaySrc: string | null = null
let overlaySlide = -1
let overlayAnchorAt: number | null = null
let overlaySinkId: string | null | undefined = undefined
// src, на котором <video> упал (кодек) — не перезаряжать его на каждом тике.
let overlayFailedSrc: string | null = null

function unloadMediaOverlay(clearAudio = true): void {
  if (clearAudio) { slideAudio.clear(); slideInteractive.clear() }
  videoForeground.clear()
  mediaOverlay.classList.remove('slide-video-wait-foreground')
  programVideoCanvas(mediaOverlay).classList.remove('slide-video-wait-foreground')
  releaseProgramVideo(mediaOverlay)
  if (mediaOverlay.src) {
    mediaOverlay.pause()
    mediaOverlay.removeAttribute('src')
    mediaOverlay.load()
  }
  mediaOverlay.classList.add('hidden')
  overlaySrc = null
  overlaySlide = -1
}

function updateMediaOverlay(state: AppState): void {
  const restarting = overlayAnchorAt !== state.video.anchorAt && state.video.playing &&
    state.video.anchorSec === 0 && mediaOverlay.currentTime > 0.35
  const leaving = overlaySlide >= 0 && (state.fileKind !== 'pptx' || overlaySlide !== state.currentSlide || restarting)
  if (leaving && slideAudio.output.holdForSwitch(mediaOverlay, () => updateMediaOverlay(getState()))) return
  slideAudio.updateTransition(state, role)
  slideGifs.update(state.fileKind, state.slideMedia, state.currentSlide, state.pdfSha1,
    docLoaded && !slidePaint.pending && lastRenderedSlide === state.currentSlide)
  if (state.fileKind === 'pptx' && (!docLoaded || slidePaint.pending || lastRenderedSlide !== state.currentSlide)) {
    slideLinks.update([])
    slideInteractive.clear()
    slideVisitedLinks.clear()
    slideAudio.clear()
    videoForeground.clear()
    mediaOverlay.muted = true
    mediaOverlay.pause()
    return
  }
  const interactive = state.fileKind === 'pptx' ? state.slideMedia.find(media => media.slide === state.currentSlide && media.interactive)?.interactive : undefined
  slideInteractive.update(interactive, state)
  slideVisitedLinks.update(state)
  if (isOperator) {
    const { pdfSha1, currentSlide } = state
    const canClick = docLoaded && !slidePaint.pending && lastRenderedSlide === currentSlide && state.fileKind === 'pptx' && pdfSha1 &&
      !state.slideMedia.some(media => media.slide === currentSlide && media.foreground)
    const links = canClick ? (state.slideLinks?.[currentSlide] ?? []).filter(link => !isVisitedLink(state, currentSlide, link)) : []
    const actions = canClick ? state.slideMedia.filter(media => media.slide === currentSlide).flatMap(media => media.clickActions ?? []) : []
    slideLinks.update([
      ...(canClick && slideInteractive.ready() ? interactive?.triggers ?? [] : []).filter(trigger => {
        const layer = interactive?.layers.find(item => item.shape === trigger.shape)
        return !layer || slideActorAt(layer, state.slideTriggerState, Date.now()).value.opacity > 0
      }).map(trigger => ({
        rect: trigger.rect,
        label: trigger.label,
        click: () => { void window.api.pptx.runTrigger(pdfSha1!, currentSlide, trigger.id, state.takeTransition?.id) },
      })),
      ...actions.filter(action => !interactive?.triggers.some(trigger => trigger.shape === action.shape)).map(action => ({
        rect: action.rect,
        label: action.label,
        click: () => { void window.api.pptx.clickShape(pdfSha1!, currentSlide, action.shape) },
      })),
      ...links.map(link => ({
        rect: link.rect,
        label: link.label || t('Перейти к слайду {n}', { n: link.slide }),
        click: () => { void window.api.pptx.followSlideLink(pdfSha1!, currentSlide, link.slide, link.hideAfterVisit?.shape ?? link.triggerShape) },
      })),
    ])
  }
  const soundMedia = state.fileKind === 'pptx' ? state.slideMedia.find(media => media.slide === state.currentSlide && media.audio?.length) : undefined
  slideAudio.update(soundMedia, state, role)
  const m = slideMediaAt(state.fileKind, state.slideMedia, state.currentSlide)
  if (!m || !state.pdfSha1 || currentCanvas.classList.contains('hidden')) {
    unloadMediaOverlay(false)
    return
  }
  const src = slideVideoSrc('program', m.file, state.pdfSha1)
  if (src === overlayFailedSrc) {
    unloadMediaOverlay(false)
    return
  }
  overlaySlide = state.currentSlide
  overlayAnchorAt = state.video.anchorAt
  if (overlaySrc !== src) {
    overlaySrc = src
    loadProgramVideo(mediaOverlay, src)
  }
  mediaOverlay.volume = m.volume ?? 1
  placeSlideOverlay(mediaOverlay, currentCanvas, m.rect, m.crop)
  const foregroundReady = videoForeground.update(m, state.pdfSha1, Boolean(state.slideMenuOpen), state.video.anchorAt, state.slideMenuOpenedAt, takeFade.active(state.takeTransition), state.takeTransition?.durationMs ?? 0)
  mediaOverlay.classList.toggle('slide-video-wait-foreground', !foregroundReady)
  programVideoCanvas(mediaOverlay).classList.toggle('slide-video-wait-foreground', !foregroundReady)
  mediaOverlay.classList.remove('hidden')
  syncVideoElement(mediaOverlay, state.video)
  const muted = shouldMute(state, role)
  const routed = slideAudio.output.configure(mediaOverlay, muted, state.audioOutputId)
  mediaOverlay.muted = muted
  if (!routed && overlaySinkId !== state.audioOutputId) {
    overlaySinkId = state.audioOutputId
    if (state.audioOutputId) void applySinkId(mediaOverlay, state.audioOutputId)
    else if (mediaOverlay.sinkId) void applySinkId(mediaOverlay, null)
  }
}

function overlayIsCurrent(): boolean {
  const state = getState()
  const media = slideMediaAt(state.fileKind, state.slideMedia, state.currentSlide)
  return !slidePaint.pending && overlaySlide === state.currentSlide && Boolean(media && state.pdfSha1 &&
    overlaySrc === slideVideoSrc('program', media.file, state.pdfSha1))
}

/** Есть ли в эфире видео, которым рулит транспорт: файл-видео или слайд-видео. */
function programHasVideo(state: AppState): boolean {
  return (
    state.fileKind === 'video' ||
    Boolean(slideMediaAt(state.fileKind, state.slideMedia, state.currentSlide))
  )
}

// ── Живой вход (2.13) ────────────────────────────────────────────────────────
// Эфирный источник открывают оба окна этого рендерера (оператор и суфлёр),
// превью — только оператор. Устройство от этого не «раздваивается»: Chromium
// держит его открытым один раз и раздаёт копию каждому клиенту.

let liveSinkId: string | null | undefined = undefined

const livePool = new LivePool()
const programLiveView = new LiveView(currentLive, livePool)
const previewLiveView = previewLive ? new LiveView(previewLive, livePool) : null
// Меряем звук по самому потоку, а не по элементу: превью немое, а в эфире
// звучит другое окно — на слух у оператора проверить нечего.
const programMeter = new LiveMeter()
const previewMeter = new LiveMeter()
// Измеритель эфира в solo — тогда озвучивает сам оператор.
const airMeter = new LiveMeter()
// Уровень эфира, присланный окном-озвучивателем (зал) по IPC.
const airLevel = { level: 0, at: 0 }

// Пул поднимает потоки асинхронно и сам переподключает упавшие — перерисовываем
// по его событиям, а не только по патчам состояния.
livePool.onChange(() => {
  const s = getState()
  applyProgramLive(s)
  applyPreviewLive(s)
})

// ── Предпрослушка (SOLO / PFL) ──────────────────────────────────────────────
// Звук эфира уходит своим трактом (HDMI на vMix, звуковая карта), а наушники
// оператора при этом свободны. `previewAudioOutputId` — второй выход: послушать
// принесённый ролик или живой вход в превью до выдачи в зал.
// null = выключено, превью немое (как было). Дефолта «системный выход» нет
// намеренно: на площадке он запросто окажется трактом зала.

// Счётчик применённого выхода — свой на каждый элемент: общий давал бы
// «выход уже применён» при переключении ролик ⇄ живой вход в превью.
const previewSinks = new Map<HTMLMediaElement, string | null>()

/** Приводит элемент превью к состоянию предпрослушки. */
function applyPreviewMonitoring(el: HTMLMediaElement | null, state: AppState): void {
  if (!el) return
  const out = state.previewAudioOutputId
  el.muted = out === null
  if (out !== null && previewSinks.get(el) !== out) {
    previewSinks.set(el, out)
    applySinkId(el, out)
  }
}

function statusText(s: { status: string; message: string | null }): string {
  return s.status === 'error' ? (s.message ?? '') : t('Подключаю захват…')
}

/**
 * Плашка «что реально приходит»: разрешение от устройства + измеренный fps.
 * Заявленное и фактическое расходятся — Continuity-камера по Wi-Fi первые
 * секунды отдаёт единицы кадров, разгоняясь до 30, а дешёвый капчер молча
 * встаёт на 640×480. Оператору это надо видеть до выдачи в эфир.
 */
function updateLiveInfo(
  el: HTMLElement | null,
  uri: string | null,
  view: LiveView,
): void {
  if (!el) return
  const st = uri ? livePool.settingsOf(uri) : null
  if (!st || livePool.stateOf(uri).status !== 'live') {
    el.classList.add('hidden')
    return
  }
  const fps = view.fps()
  el.textContent = `${st.width}×${st.height} · ${fps || '—'} ${t('к/с')}`
  el.classList.toggle('slow', fps > 0 && fps < st.frameRate * 0.7)
  el.classList.remove('hidden')
}

/**
 * Куда подключить измерители уровня. Источники разные, и это принципиально:
 *
 * - живой вход меряем по потоку с устройства из пула — работает всегда,
 *   элемент при этом может быть немым;
 * - ролик меряем по самому элементу, а с НЕМОГО элемента уровень не снимается
 *   (проверено спайком). Поэтому в превью индикатор для роликов появляется
 *   только с включённой предпрослушкой, а уровень эфира приходит по IPC из
 *   окна, которое реально озвучивает зал.
 */
function attachMeters(state: AppState): void {
  const p = state.preview
  if (p.kind === 'live') previewMeter.attach(livePool.get(p.path))
  else if (p.kind === 'video' && previewVideo && !previewVideo.muted) {
    previewMeter.attach(elementAudioStream(previewVideo))
  } else previewMeter.attach(null)

  // Эфирный живой вход меряем сами — поток устройства у нас уже есть.
  if (state.fileKind === 'live') programMeter.attach(livePool.get(state.pdfPath))
  else programMeter.attach(null)

  // Если это окно само озвучивает зал (solo), оно и рапортует уровень эфира —
  // ровно как это делает окно зала в остальных раскладках.
  const airEl =
    state.fileKind === 'video'
      ? currentVideo
      : mediaOverlay.classList.contains('hidden')
        ? null
        : mediaOverlay
  if (airEl && !airEl.muted) {
    airMeter.attach(elementAudioStream(airEl))
    if (airMeter.hasAudio()) window.api.meter.report(airMeter.level())
  } else {
    airMeter.attach(null)
  }
}

function paintMeter(
  meterEl: HTMLElement | null,
  meter: LiveMeter,
  /** Уровень из окна-озвучивателя (IPC); используется, когда мерить локально нечего. */
  remote?: { level: number; at: number },
  keepVisible = false,
): void {
  if (!meterEl) return
  // Пакеты приходят 10 раз в секунду; пауза дольше секунды = звука в эфире нет.
  const remoteFresh = remote !== undefined && Date.now() - remote.at < 1000
  if (!meter.hasAudio() && !remoteFresh && !keepVisible) {
    meterEl.classList.add('hidden')
    return
  }
  const level = meter.hasAudio() ? meter.level() : remoteFresh ? remote!.level : 0
  const bar = meterEl.firstElementChild as HTMLElement | null
  if (bar) bar.style.width = `${Math.min(100, Math.round(level * 100))}%`
  meterEl.classList.toggle('hot', level > 0.9)
  meterEl.classList.remove('hidden')
}

/**
 * Какие источники это окно держит открытыми. Оператор — все живые записи
 * плейлиста: просьба Азата, устройство должно быть занято приложением с
 * момента добавления и до удаления из списка, чтобы капчер не пересогласовывал
 * формат на каждом переключении, а айфон не выходил из режима показа.
 * Суфлёр показывает только эфир — ему хватает эфирного источника.
 */
function retainedLiveUris(state: AppState): string[] {
  const onAir = state.fileKind === 'live' && state.pdfPath ? [state.pdfPath] : []
  if (!isOperator) return onAir
  // Эфир добавлен отдельно от плейлиста: удаление строки из списка не должно
  // гасить картинку, которая прямо сейчас идёт в зал. Превью такой защиты не
  // получает — иначе удалённая запись продолжала бы держать устройство
  // занятым из невидимого деска.
  return [
    ...new Set([
      ...state.playlist.filter((e) => e.kind === 'live').map((e) => e.filePath),
      ...onAir,
    ]),
  ]
}

function applyDeckFit(
  elements: ReadonlyArray<HTMLElement | null>,
  select: HTMLSelectElement | null,
  state: AppState,
  path: string | null,
  playlistId: string | null,
): void {
  const fit = liveFitFor(state.playlist, playlistId, path, path ? state.standaloneContentFits?.[path] : undefined)
  for (const element of elements) {
    if (!element || element.style.objectFit === fit) continue
    element.style.objectFit = fit
    element.classList.toggle('deck-fit-full-box', fit !== 'contain')
  }
  if (!select) return
  const visible = Boolean(path && !isAudioFile(path))
  select.classList.toggle('hidden', !visible)
  if (visible && select.value !== fit) select.value = fit
}

function applyProgramLive(state: AppState): void {
  livePool.retain(retainedLiveUris(state))
  const uri = state.fileKind === 'live' ? state.pdfPath : null
  const s = programLiveView.show(uri)
  applyDeckFit([currentCanvas, currentImage, currentImageUnder, currentVideo, currentLive], currentLiveFit, state, state.pdfPath, state.currentPlaylistId)
  currentLiveStatus.classList.toggle('hidden', s.status === 'off' || s.status === 'live')
  currentLiveStatus.textContent = statusText(s)
  if (isOperator) updateLiveInfo(currentLiveInfo, uri, programLiveView)
  currentLive.muted = shouldMute(state, role)
  programLiveView.configureAudio(currentLive.muted, state.audioOutputId)
  // Счётчик выхода свой, не общий с файлом-видео: иначе при переключении
  // файл ⇄ живой вход setSinkId не переприменился бы и звук ушёл бы не туда.
  if (uri && state.audioOutputId !== liveSinkId) {
    liveSinkId = state.audioOutputId
    applySinkId(currentLive, state.audioOutputId)
  }
}

/** Превью звучит только в наушники оператора (предпрослушка), не в зал. */
function applyPreviewLive(state: AppState): void {
  if (!previewLiveView) return
  const p = state.preview
  const uri = p.kind === 'live' ? p.path : null
  applyPreviewMonitoring(previewLive, state)
  const s = previewLiveView.show(uri)
  previewLiveView.configureAudio(state.previewAudioOutputId === null, state.previewAudioOutputId)
  applyDeckFit([previewCanvas, previewImage, previewVideo, previewLive], previewLiveFit, state, p.path, p.playlistId)
  previewLiveStatus?.classList.toggle('hidden', s.status === 'off' || s.status === 'live')
  if (previewLiveStatus) previewLiveStatus.textContent = statusText(s)
  updateLiveInfo(previewLiveInfo, uri, previewLiveView)
}

const programHtml = new HtmlDeckView()

async function loadCurrentFile(): Promise<void> {
  dxvProgram.clear()
  programHtml.clear()
  takeFade.clearNative()
  clearDocument()
  const generation = ++programLoadGeneration
  const state = getState()
  const stale = (): boolean => generation !== programLoadGeneration || getState().pdfPath !== state.pdfPath
  {
    // Внутри списка с наплывом уходящий кадр ещё нужен нижнему слою.
    const listEntry = state.playlist.find((e) => e.id === state.currentPlaylistId)
    const fade = state.listIndex >= 0 ? (listEntry?.fadeMs ?? 0) : 0
    disposeCurrentImage(fade > 0 ? fade + 500 : 0)
  }
  docLoaded = false
  lastRenderedSlide = -1
  videoError.classList.add('hidden')

  if (state.fileKind === 'live') {
    // Поток поднимает applyProgramLive(); здесь только убираем файловые слои.
    unloadCurrentVideo()
    slidePlaceholder.classList.add('hidden')
    currentCanvas.classList.add('hidden')
    currentImage.classList.add('hidden')
    currentImage.removeAttribute('src')
    clearCanvas(nextCanvas)
    nextCanvas.classList.add('hidden')
    nextEmpty.classList.remove('hidden')
    await window.api.pdf.reportTotal(1)
    return
  }

  if (state.fileKind === 'video') {
    slidePlaceholder.classList.add('hidden')
    currentCanvas.classList.add('hidden')
    currentImage.classList.add('hidden')
    currentImage.removeAttribute('src')
    clearCanvas(nextCanvas)
    nextCanvas.classList.add('hidden')
    nextEmpty.classList.remove('hidden')
    currentVideo.classList.remove('hidden')
    currentVideo.muted = shouldMute(state, role)
    loadProgramVideo(currentVideo, videoSrc(state.pdfSha1 ?? '', 'program'))
    lastSinkId = state.audioOutputId
    applySinkId(currentVideo, state.audioOutputId)
    await window.api.pdf.reportTotal(1)
    syncVideoElement(currentVideo, state.video)
    return
  }

  unloadCurrentVideo()

  if (state.fileKind === 'html') {
    slidePlaceholder.classList.add('hidden')
    currentCanvas.classList.add('hidden')
    nextCanvas.classList.add('hidden')
    nextEmpty.classList.remove('hidden')
    programHtml.show(currentImage, 'program', isOperator)
    return
  }

  const data = await window.api.pdf.read()
  if (stale()) return
  if (!data) return

  slidePlaceholder.classList.add('hidden')

  if (state.fileKind === 'image') {
    const blob = new Blob([data.bytes as BlobPart], { type: data.mime })
    currentImageBlobUrl = URL.createObjectURL(blob)
    // Оператор должен видеть ровно то же, что зал, — включая наплыв.
    const entry = state.playlist.find((e) => e.id === state.currentPlaylistId)
    const fade = state.takeTransition?.durationMs ? 0 : state.listIndex >= 0 ? (entry?.fadeMs ?? 0) : 0
    await crossfadeToImage(currentImage, currentImageUnder, currentImageBlobUrl, fade)
    if (stale()) return
    currentImage.classList.remove('hidden')
    currentCanvas.classList.add('hidden')
    clearCanvas(nextCanvas)
    nextCanvas.classList.add('hidden')
    nextEmpty.classList.remove('hidden')
    await window.api.pdf.reportTotal(1)
    return
  }

  // PDF path (also covers pptx converted to pdf)
  currentImage.classList.add('hidden')
  currentImage.removeAttribute('src')
  currentCanvas.classList.remove('hidden')
  nextCanvas.classList.remove('hidden')
  nextEmpty.classList.add('hidden')
  if (!await loadDocument(data.pdf ?? data.bytes)) return
  if (stale()) return
  docLoaded = true
  await window.api.pdf.reportTotal(totalPages())
  await renderCurrent()
}

async function renderCurrent(): Promise<void> {
  const state = getState()
  if (state.fileKind === 'image' || state.fileKind === null) return
  if (!docLoaded) return
  const slide = state.currentSlide
  if (slide === lastRenderedSlide && !slidePaint.pending) return
  const path = state.pdfPath
  const generation = programLoadGeneration

  const slideEl = currentCanvas.parentElement!
  const { width: currentWidth, height: currentHeight } = paddingBox(slideEl)
  // Слайд спрятан (суфлёр в режиме «только таймер») — ширина 0, рисовать нечего.
  // Метку сбрасываем, чтобы страница отрисовалась, когда слайд снова покажут.
  if (currentWidth === 0) {
    lastRenderedSlide = -1
    return
  }
  const request = slidePaint.begin()
  await renderPageTo(slide, currentCanvas, currentWidth, currentHeight)
  if (generation !== programLoadGeneration || !docLoaded || getState().pdfPath !== path || getState().currentSlide !== slide) return
  if (!slidePaint.finish(request)) return
  lastRenderedSlide = slide
  const upcoming = Object.entries(state.slideBuilds ?? {}).filter(([page, build]) => Number(page) >= slide && Number(page) <= slide + 1 && build.kind === 'native-frames').sort((a,b)=>Number(a[0])-Number(b[0]))[0]?.[1]
  void takeFade.prepareNative(upcoming, state.pdfSha1)

  const { width: nextWidth, height: nextHeight } = paddingBox(nextCanvas.parentElement!)
  if (slide + 1 <= state.totalSlides) {
    void renderPageTo(slide + 1, nextCanvas, nextWidth, nextHeight)
      .then(() => {
        if (getState().pdfPath === path && getState().currentSlide === slide)
          nextGifs.update(state.fileKind, state.slideMedia, slide + 1, state.pdfSha1, true)
      })
      .then(() => {
        if (generation === programLoadGeneration && getState().pdfPath === path && getState().currentSlide === slide)
          return prerender(slide + 2, currentWidth)
      }).catch(() => undefined)
  } else {
    nextGifs.clear()
    clearCanvas(nextCanvas)
  }
}

function updateTimelineRange(
  refs: TimelineRefs,
  range: VideoRange | null | undefined,
  durationSec: number,
  labels?: FrameTimecode | null,
): void {
  const layout = videoRangeLayout(range, durationSec)
  refs.range?.classList.toggle('hidden', !layout)
  refs.inMarker?.classList.toggle('hidden', !layout || layout.inPct <= 0)
  refs.outMarker?.classList.toggle('hidden', !layout || layout.outPct >= 100)
  if (!layout) {
    if (refs.root) refs.root.title = ''
    return
  }
  if (refs.range) {
    refs.range.style.left = `${layout?.leftPct ?? 0}%`
    refs.range.style.width = `${layout?.widthPct ?? 100}%`
  }
  if (refs.inMarker) refs.inMarker.style.left = `${layout?.inPct ?? 0}%`
  if (refs.outMarker) refs.outMarker.style.left = `${layout?.outPct ?? 100}%`
  if (refs.root) {
    const inSec = durationSec * (layout?.inPct ?? 0) / 100
    const outSec = durationSec * (layout?.outPct ?? 100) / 100
    refs.root.title = `In ${labels?.in ?? formatFrameTimecode(inSec, null)} · Out ${labels?.out ?? formatFrameTimecode(outSec, null)}`
  }
}

function hideTimelineMenu(): void {
  timelineMenu?.classList.add('hidden')
  timelineMenuDeck = null
}

function openTimelineMenu(deck: VideoDeck, clientX: number, clientY: number): void {
  if (!timelineMenu) return
  timelineMenuDeck = deck
  timelineMenu.classList.remove('hidden')
  const box = timelineMenu.getBoundingClientRect()
  const x = Math.max(6, Math.min(clientX, window.innerWidth - box.width - 6))
  const y = Math.max(6, Math.min(clientY, window.innerHeight - box.height - 6))
  timelineMenu.style.left = `${x}px`
  timelineMenu.style.top = `${y}px`
}

function rangeErrorMessage(code: VideoRangeUpdateResult['code']): string {
  switch (code) {
    case 'not-video': return t('Границы доступны только для ролика')
    case 'no-entry': return t('Границы сохраняются у записи плейлиста — добавь ролик в список')
    case 'list-unsupported': return t('In/Out для роликов внутри списка не поддерживаются')
    case 'no-duration': return t('Длительность ролика ещё неизвестна — дождись загрузки')
    case 'invalid-range': return t('Нужно In раньше Out: выбери другую точку')
    default: return t('Не удалось изменить границы')
  }
}

/** After a context-menu action, hand focus back to that deck's transport. */
function focusVideoTransport(deck: VideoDeck): void {
  if (role !== 'operator') return
  if (!settingsModal.classList.contains('hidden')) return
  if (document.querySelector('.modal:not(.hidden)')) return
  if (isTypingTarget(document.activeElement)) return
  const controls = deck === 'program' ? videoControls : previewVideoControls
  if (!controls || controls.classList.contains('hidden')) return
  controls.focus({ preventScroll: true })
}

async function setTimelineRange(deck: VideoDeck, edge: VideoRangeEdge): Promise<void> {
  try {
    const result = await window.api.video.setRange(deck, edge)
    if (!result.ok) {
      showBanner(rangeErrorMessage(result.code), 6000)
      return
    }
    if (edge === 'reset') {
      showBanner(t('Границы сброшены — позиция и воспроизведение не меняются'), 5000)
    } else {
      showBanner(t('In/Out обновлены и сразу применены к этой записи'), 5000)
    }
  } catch (error) {
    showBanner(String(error), 6000)
  } finally {
    focusVideoTransport(deck)
  }
}

function sameFrameIdentity(a: FrameStepIdentity, b: FrameStepIdentity): boolean {
  return a.entryId === b.entryId && a.path === b.path && a.sha1 === b.sha1
}

function deckClockKey(deck: VideoDeck, state: AppState): string {
  const v = deck === 'preview' ? state.preview.video : state.video
  return [
    v.seekSeq ?? 0,
    v.durationSec,
    v.range?.inSec ?? 'null',
    v.range?.outSec ?? 'null',
  ].join('|')
}

function currentTimecode(deck: VideoDeck, state: AppState): FrameTimecode | null {
  const cached = timecodeCache[deck]
  if (!cached) return null
  if (!sameFrameIdentity(cached.identity, frameStepIdentity(deck, state))) return null
  if (timecodeKey[deck] !== deckClockKey(deck, state)) return null
  return cached
}

function scrubTotalLabel(deck: VideoDeck, state: AppState): string {
  const labels = currentTimecode(deck, state)
  if (labels) return labels.total
  const duration = deck === 'preview' ? state.preview.video.durationSec : state.video.durationSec
  return formatFrameTimecode(duration > 0 ? duration : Number.NaN, null)
}

/** While dragging show the selected second with an explicit unknown frame. */
function paintScrubDrag(deck: VideoDeck, value: number): void {
  const state = getState()
  if (deck === 'program') {
    if (videoTime) videoTime.textContent = `${formatFrameTimecode(value, null)} / ${scrubTotalLabel('program', state)}`
  } else if (previewVideoTime) {
    previewVideoTime.textContent = `${formatFrameTimecode(value, null)} / ${scrubTotalLabel('preview', state)}`
  }
}

function paintVideoTimecode(deck: VideoDeck, state: AppState): void {
  if (role !== 'operator') return
  const labels = currentTimecode(deck, state)
  if (deck === 'program') {
    const v = state.video
    if (videoTime && !draggingScrub.program) {
      videoTime.textContent = labels
        ? `${labels.current} / ${labels.total}`
        : `${formatFrameTimecode(videoPosition(v), null)} / ${formatFrameTimecode(v.durationSec > 0 ? v.durationSec : Number.NaN, null)}`
    }
    updateTimelineRange(programTimeline, v.range, v.durationSec, labels)
    return
  }
  const p = state.preview
  if (previewVideoTime && !draggingScrub.preview) {
    previewVideoTime.textContent = labels
      ? `${labels.current} / ${labels.total}`
      : `${formatFrameTimecode(videoPosition(p.video), null)} / ${formatFrameTimecode(p.video.durationSec > 0 ? p.video.durationSec : Number.NaN, null)}`
  }
  updateTimelineRange(previewTimeline, p.video.range, p.video.durationSec, labels)
}

function requestTimecode(deck: VideoDeck, state: AppState): void {
  if (role !== 'operator') return
  const isVideo = deck === 'preview' ? state.preview.kind === 'video' : state.fileKind === 'video'
  if (!isVideo) return
  const identity = frameStepIdentity(deck, state)
  const key = deckClockKey(deck, state)
  const pending = timecodePending[deck]
  if (pending && sameFrameIdentity(pending.identity, identity) && pending.key === key) return
  if (timecodeKey[deck] !== key) timecodeCache[deck] = null
  const seq = ++timecodeSeq[deck]
  timecodePending[deck] = { seq, identity, key }
  void window.api.video.timecode(deck).then((result) => {
    const current = timecodePending[deck]
    if (current?.seq === seq) timecodePending[deck] = null
    if (seq !== timecodeSeq[deck]) return
    const now = getState()
    if (!result || !sameFrameIdentity(result.identity, frameStepIdentity(deck, now))) {
      timecodeCache[deck] = null
      timecodeKey[deck] = ''
      paintVideoTimecode(deck, now)
      return
    }
    timecodeCache[deck] = result
    timecodeKey[deck] = key
    paintVideoTimecode(deck, now)
  }).catch(() => {
    if (timecodePending[deck]?.seq === seq) timecodePending[deck] = null
  })
}

// Reflects the shared video clock into the operator transport bar. Scrub/time
// also refresh on a tick (see bootstrap) so they advance live during playback.
function updateVideoUI(state: AppState): void {
  // Транспорт-бар работает и для файла-видео, и для слайд-видео из PPTX —
  // оба ведёт один клок state.video.
  const isVideo = programHasVideo(state)
  if (videoControls) videoControls.classList.toggle('hidden', !isVideo)
  if (role !== 'operator') return
  const v = state.video
  if (videoMuteBtn) {
    videoMuteBtn.textContent = v.muted ? '🔇' : '🔊'
    videoMuteBtn.setAttribute('aria-pressed', String(v.muted))
    const label = v.muted ? t('Включить звук эфира') : t('Выключить звук эфира')
    videoMuteBtn.title = label
    videoMuteBtn.setAttribute('aria-label', label)
  }
  paintVideoTimecode('program', state)
  if (!isVideo) return

  if (videoPlayBtn) videoPlayBtn.textContent = v.playing ? '⏸' : '▶'
  // Индикатор-кнопка LOOP: нажата = залита, отжата = полупрозрачная.
  document.getElementById('video-loop-btn')?.classList.toggle('on', state.videoLoop)
  const pos = videoPosition(v)
  const dur = v.durationSec || 0
  if (videoScrub && document.activeElement !== videoScrub && !draggingScrub.program) {
    videoScrub.max = String(dur > 0 ? dur : 100)
    videoScrub.value = String(dur > 0 ? Math.min(pos, dur) : pos)
  }
  requestTimecode('program', state)
}

// Mirrors the slide counter for video: shows elapsed/total in the center of the
// topbar plus remaining time. Visible to both operator and speaker. Refreshed on
// the tick so it counts down live; turns orange in the last 30s, red in the last 10s.
const VIDEO_WARN_SEC = 30
const VIDEO_DANGER_SEC = 10
function updateVideoHeader(state: AppState): void {
  if (state.fileKind !== 'video') return
  const v = state.video
  const pos = videoPosition(v)
  const dur = v.durationSec || 0
  slideCounter.classList.add('video')
  slideRemaining.classList.add('big')
  if (dur > 0) {
    slideCounter.textContent = `${t('Видео')} ${formatClock(pos)} / ${formatClock(dur)}`
    const remaining = Math.max(0, dur - pos)
    slideRemaining.textContent = formatClock(remaining)
    slideRemaining.classList.toggle('warn', remaining > VIDEO_DANGER_SEC && remaining <= VIDEO_WARN_SEC)
    slideRemaining.classList.toggle('ending', remaining <= VIDEO_DANGER_SEC)
  } else {
    slideCounter.textContent = t('Видео')
    slideRemaining.textContent = ''
    slideRemaining.classList.remove('warn', 'ending', 'big'); slideCounter.classList.remove('video')
  }
}

// ── Preview deck rendering (operator only) ─────────────────────────────────
// Mirrors the program-pane logic but against state.preview + its own PdfLoader.
// Preview audio is always muted; the clicker never touches it.

function disposePreviewImage(): void {
  if (previewImageBlobUrl) {
    URL.revokeObjectURL(previewImageBlobUrl)
    previewImageBlobUrl = null
  }
}

function unloadPreviewVideo(): void {
  if (!previewVideo) return
  if (previewVideo.src) {
    previewVideo.pause()
    previewVideo.removeAttribute('src')
    previewVideo.load()
  }
  previewVideo.classList.add('hidden')
}

function reportVideoDuration(deck: VideoDeck, seconds: number, actualSource?: string): void {
  const reportId = videoReportId(getState(), deck, 'duration', actualSource)
  if (reportId) void (deck === 'program' ? window.api.video : window.api.preview.video).setDuration(seconds, reportId)
}

function reportVideoEnded(deck: VideoDeck, actualSource?: string): void {
  const reportId = videoReportId(getState(), deck, 'ended', actualSource)
  if (reportId) void (deck === 'program' ? window.api.video : window.api.preview.video).ended(reportId)
}

const dxvPreview = previewCanvas ? new DxvPlayback(previewCanvas, 'preview', () => getState().preview.video, {
  duration: sec => reportVideoDuration('preview', sec),
  ended: () => reportVideoEnded('preview'),
  frame: () => previewVideoError?.classList.add('hidden'),
  error: () => previewVideoError?.classList.remove('hidden'),
}) : null

const previewHtml = new HtmlDeckView()

async function loadPreviewFile(): Promise<void> {
  previewHtml.clear()
  dxvPreview?.clear()
  if (!previewLoader || !previewVideo || !previewCanvas || !previewImage || !previewPlaceholder) return
  const generation = ++previewLoadGeneration
  previewLoader.clearDocument()
  const p = getState().preview
  const stale = (): boolean => generation !== previewLoadGeneration ||
    getState().preview.path !== p.path || getState().preview.sha1 !== p.sha1
  disposePreviewImage()
  previewDocLoaded = false
  previewLastRenderedSlide = -1
  previewVideoError?.classList.add('hidden')

  if (!p.path) {
    unloadPreviewVideo()
    previewCanvas.classList.add('hidden')
    previewImage.classList.add('hidden')
    previewImage.removeAttribute('src')
    previewPlaceholder.classList.remove('hidden')
    return
  }

  previewPlaceholder.classList.add('hidden')

  if (p.kind === 'live') {
    unloadPreviewVideo()
    previewCanvas.classList.add('hidden')
    previewImage.classList.add('hidden')
    previewImage.removeAttribute('src')
    await window.api.preview.reportTotal(1)
    return
  }

  if (p.kind === 'video') {
    previewCanvas.classList.add('hidden')
    previewImage.classList.add('hidden')
    previewImage.removeAttribute('src')
    previewVideo.classList.remove('hidden')
    applyPreviewMonitoring(previewVideo, getState())
    previewVideo.crossOrigin = 'anonymous'
    previewVideo.src = videoSrc(p.sha1 ?? '', 'preview')
    previewVideo.load()
    await window.api.preview.reportTotal(1)
    syncVideoElement(previewVideo, p.video)
    return
  }

  unloadPreviewVideo()

  if (p.kind === 'html') {
    previewCanvas.classList.add('hidden')
    previewHtml.show(previewImage, 'preview', true)
    return
  }

  const data = await window.api.preview.read()
  if (stale()) return
  if (!data) return

  if (p.kind === 'image') {
    const blob = new Blob([data.bytes as BlobPart], { type: data.mime })
    previewImageBlobUrl = URL.createObjectURL(blob)
    previewImage.src = previewImageBlobUrl
    previewImage.classList.remove('hidden')
    previewCanvas.classList.add('hidden')
    await window.api.preview.reportTotal(1)
    return
  }

  // PDF / converted PPTX
  previewImage.classList.add('hidden')
  previewImage.removeAttribute('src')
  previewCanvas.classList.remove('hidden')
  if (!await previewLoader.loadDocument(data.pdf ?? data.bytes)) return
  if (stale()) return
  previewDocLoaded = true
  await window.api.preview.reportTotal(previewLoader.totalPages())
  await renderPreview()
}

async function renderPreview(): Promise<void> {
  if (!previewLoader || !previewCanvas) return
  const p = getState().preview
  if (p.kind === 'image' || p.kind === null || p.kind === 'video') return
  if (!previewDocLoaded) return
  if (p.currentSlide === previewLastRenderedSlide) return
  previewLastRenderedSlide = p.currentSlide
  previewCanvas.dataset.gifPage = ''
  previewGifs?.update(p.kind, p.slideMedia, p.currentSlide, p.sha1, false)
  const width = previewCanvas.parentElement!.clientWidth
  await previewLoader.renderPageTo(p.currentSlide, previewCanvas, width)
  const actual = getState().preview
  if (actual.path === p.path && actual.sha1 === p.sha1 && actual.currentSlide === p.currentSlide) {
    previewCanvas.dataset.gifPage = `${p.sha1}:${p.currentSlide}`
    previewGifs?.update(p.kind, p.slideMedia, p.currentSlide, p.sha1, true)
  }
  if (p.currentSlide + 1 <= p.totalSlides) {
    previewLoader.prerender(p.currentSlide + 1, width).catch(() => undefined)
  }
}

function updatePreviewUI(state: AppState): void {
  if (!isOperator) return
  const p = state.preview
  if (previewSourceMuteBtn) {
    previewSourceMuteBtn.classList.toggle('hidden', !p.path)
    const muted = p.sourceMuted === true
    previewSourceMuteBtn.textContent = muted ? '🔇' : '🔊'
    previewSourceMuteBtn.setAttribute('aria-pressed', String(muted))
  }
  const overlayButton = $<HTMLButtonElement>('dxv-overlay-btn')
  overlayButton.classList.toggle('hidden', !dxvEnabled ||
    (!state.dxvOverlay && !(p.kind === 'video' && p.path?.toLowerCase().endsWith('.mov'))))
  overlayButton.textContent = state.dxvOverlay ? t('Снять наложение') : t('Поверх эфира')
  overlayButton.setAttribute('aria-pressed', String(Boolean(state.dxvOverlay)))
  paintVideoTimecode('preview', state)
  if (takeBtn) takeBtn.disabled = !p.path
  if (fadeBtn) fadeBtn.disabled = !p.path
  if (takeFadeInput && document.activeElement !== takeFadeInput) takeFadeInput.value = String(state.takeFadeMs)
  if (previewCounter) {
    previewCounter.textContent = p.path
      ? p.kind === 'video'
        ? t('видео')
        : p.kind === 'live'
          ? t('захват')
          : `${slidePosition(p).label} / ${slidePosition(p).total || '—'}`
      : '— / —'
  }
  const isVideo = p.kind === 'video'
  previewVideoControls?.classList.toggle('hidden', !isVideo)
  videoTakeModeSelect?.classList.toggle('hidden', !isVideo)
  if (videoTakeModeSelect && document.activeElement !== videoTakeModeSelect && videoTakeModeSelect.value !== state.videoTakeMode) {
    videoTakeModeSelect.value = state.videoTakeMode
  }
  // Плашка «с первого / с этого слайда» (Б-3) — только для слайдовых дек
  const isSlides = p.kind === 'pdf' || p.kind === 'pptx'
  slideTakeModeSelect?.classList.toggle('hidden', !isSlides)
  if (slideTakeModeSelect && document.activeElement !== slideTakeModeSelect && slideTakeModeSelect.value !== state.slideTakeMode) {
    slideTakeModeSelect.value = state.slideTakeMode
  }
  if (isVideo) {
    const v = p.video
    if (previewVideoPlay) previewVideoPlay.textContent = v.playing ? '⏸' : '▶'
    const pos = videoPosition(v)
    const dur = v.durationSec || 0
    if (previewVideoScrub && document.activeElement !== previewVideoScrub && !draggingScrub.preview) {
      previewVideoScrub.max = String(dur > 0 ? dur : 100)
      previewVideoScrub.value = String(dur > 0 ? Math.min(pos, dur) : pos)
    }
    requestTimecode('preview', state)

    // Цикл виден и правится прямо в превью: заряжаешь ролик кликом по записи —
    // и сразу видно, зациклен он или нет, не разворачивая компактный плейлист.
    const loopBtn = document.getElementById('preview-loop-btn')
    if (loopBtn) {
      const entry = p.playlistId ? state.playlist.find((e) => e.id === p.playlistId) : undefined
      loopBtn.classList.toggle('on', Boolean(entry?.loop))
      // Файл, открытый мимо плейлиста, флаг сохранить некуда — записи нет.
      const orphan = !entry
      loopBtn.classList.toggle('disabled', orphan)
      loopBtn.title = orphan
        ? t('Цикл сохраняется у записи плейлиста — добавь ролик в плейлист, чтобы включить')
        : t('Зациклить этот ролик: доиграв, начинается заново. Настройка сохраняется у записи плейлиста')
    }
  }
}

async function handlePreviewChange(state: AppState): Promise<void> {
  if (!isOperator || !previewVideo) return
  updatePreviewUI(state)
  const p = state.preview
  previewGifs?.update(p.kind, p.slideMedia, p.currentSlide, p.sha1,
    previewDocLoaded && p.path === prevPreviewPath && p.sha1 === prevPreviewSha1 && previewCanvas?.dataset.gifPage === `${p.sha1}:${p.currentSlide}`)
  if (shouldReloadPreviewDocument(prevPreviewPath, prevPreviewSha1, p) || p.htmlDeckId !== prevPreviewHtmlDeckId) {
    prevPreviewPath = p.path
    prevPreviewSha1 = p.sha1
    prevPreviewHtmlDeckId = p.htmlDeckId
    previewLastRenderedSlide = -1
    await loadPreviewFile()
  } else if (p.kind === 'video') {
    dxvPreview?.sync(p.video)
    applyPreviewMonitoring(previewVideo, state)
    const known = knownElementDuration(previewVideo, videoSrc(p.sha1 ?? '', 'preview'), p.video.durationSec)
    if (known !== null) reportVideoDuration('preview', known, previewVideo.currentSrc)
    syncVideoElement(previewVideo, p.video)
  } else if (p.currentSlide !== previewLastRenderedSlide) {
    await renderPreview()
  }
}

// Visual end cue for the independent speaker countdown.
const timerFlash = $('timer-flash')
function flashTimerEnd(): void {
  timerFlash.classList.remove('active')
  // reflow — перезапуск CSS-анимации, если вспышка уже играла
  void timerFlash.offsetWidth
  timerFlash.classList.add('active')
}
timerFlash.addEventListener('animationend', () => timerFlash.classList.remove('active'))

let lastTickSec = -1
let timerEndFired = false
let lastCycles: number | null = null

function fireTimerEndCues(state: AppState): void {
  // Таймер скрыт (суфлёр через vMix, у режиссёра свой) — вспышка тоже лишняя.
  // 'full-noflash' — чистый таймер в микшер, где вспышка залила бы весь кадр.
  const noFlash = state.timerPosition === 'hidden' || state.timerPosition === 'full-noflash'
  if (role === 'speaker' && !noFlash) flashTimerEnd()
}

// Вызывается из общего 250мс-тика: границы секунд ловим сравнением ceil(remaining).
function updateTimerCues(state: AppState): void {
  const t = state.timer

  // Рестарт круга в цикле (🔁) детектим по счётчику cycles из main — сам ноль
  // между 250мс-тиками можно не увидеть. timerEndFired гасит дубль гонга,
  // если ноль всё-таки успели заметить до прихода патча.
  if (lastCycles === null) lastCycles = t.cycles
  if (t.cycles !== lastCycles) {
    const wrapped = t.cycles > lastCycles
    lastCycles = t.cycles
    if (wrapped) {
      if (!timerEndFired) fireTimerEndCues(state)
      timerEndFired = false
      lastTickSec = -1
    }
  }

  if (state.timerMode !== 'countdown') return
  const rem = remainingMs(t)
  if (rem > 0) timerEndFired = false
  if (rem > 10 * 1000 + 500) lastTickSec = -1
  if (!t.running) return

  const sec = Math.ceil(rem / 1000)
  if (rem > 0 && sec <= 10 && sec !== lastTickSec) {
    lastTickSec = sec
  }
  if (rem <= 0 && !timerEndFired) {
    timerEndFired = true
    fireTimerEndCues(state)
  }
}

// «Далее: <имя>» (1.5) — следующая запись плейлиста после активной в эфире.
// Виден и оператору, и суфлёру; прячется, когда следующего нет.
const nextSpeakerEl = $('next-speaker')

function updateNextSpeaker(state: AppState): void {
  const idx = state.currentPlaylistId
    ? state.playlist.findIndex((e) => e.id === state.currentPlaylistId)
    : -1
  // Б-4: превью правдивее порядка плейлиста — оператор мог зарядить другое.
  // Но после TAKE в превью swap'ом возвращается ПРОШЛЫЙ спикер (раньше текущего
  // по списку) — его как «Далее» не показываем, берём фолбэк по порядку.
  const stagedIdx = state.preview.playlistId
    ? state.playlist.findIndex((e) => e.id === state.preview.playlistId)
    : -1
  const staged =
    stagedIdx >= 0 && stagedIdx !== idx && (idx < 0 || stagedIdx > idx)
      ? state.playlist[stagedIdx]
      : undefined
  const next =
    staged ?? (idx >= 0 && idx < state.playlist.length - 1 ? state.playlist[idx + 1] : undefined)
  if (next) {
    nextSpeakerEl.textContent = t('Далее: {name}', { name: next.speakerName || next.displayName || next.fileName })
    nextSpeakerEl.classList.remove('hidden')
  } else {
    nextSpeakerEl.textContent = ''
    nextSpeakerEl.classList.add('hidden')
  }
}

// Speaker flash message: overlay on the speaker monitor (blinks via CSS until
// cleared) + operator-side controls state (active preset highlight, «Снять»).
function updateSpeakerMessage(state: AppState): void {
  const msg = state.speakerMessage
  speakerMessageOverlay.textContent = msg ?? ''
  speakerMessageOverlay.classList.toggle('hidden', !msg)
  if (!isOperator) return
  let presetActive = false
  document.querySelectorAll<HTMLButtonElement>('button.sm-preset').forEach((btn, i) => {
    const label = state.speakerMsgPresets[i] ?? btn.dataset.msg ?? ''
    if (btn.dataset.msg !== label) {
      btn.dataset.msg = label
      btn.textContent = label || '+' // пустой слот показываем плюсиком
    }
    btn.classList.toggle('empty', !label)
    const active = msg !== null && label !== '' && btn.dataset.msg === msg
    btn.classList.toggle('active', active)
    btn.title = !label ? t('Создать сообщение для суфлёра')
      : active ? t('Снять сообщение с суфлёра. Правый клик — изменить текст')
      : t('Показать сообщение на суфлёре. Правый клик — изменить текст')
    if (!label) btn.setAttribute('aria-label', btn.title)
    else btn.removeAttribute('aria-label')
    if (active) presetActive = true
  })
  if (smClear) smClear.disabled = !msg
  if (smInput && document.activeElement !== smInput) {
    smInput.value = msg && !presetActive ? msg : ''
  }
}

function applyTimerView(view: TimerView): void {
  let cls = `timer ${view.color}`
  if (view.overtime) cls += ' overtime'
  timerDisplay.className = cls
  timerDisplay.textContent = view.text
  // Длина строки нужна режиму «только таймер» (timerPosition='full'): кегль там
  // считается от ширины экрана, а строка гуляет от «00:00» до «−01:02:33».
  const chars = String(view.text.length)
  if (timerDisplay.style.getPropertyValue('--timer-chars') !== chars) {
    timerDisplay.style.setProperty('--timer-chars', chars)
  }
}

const playlistNodes = new Map<string, HTMLLIElement>()
let pendingPlaylistPreview: { id: string } | null = null

// live=false → load into off-air preview deck; live=true → straight to program.
async function activateEntry(entry: PlaylistEntry, live: boolean): Promise<void> {
  if (live) {
    // Guard: don't cut a video that's live on the audience screen by accident.
    const st = getState()
    if (st.fileKind === 'video' && st.video.playing && st.currentPlaylistId !== entry.id) {
      const ok = window.confirm(
        t('Сейчас на экране идёт видео. Прервать его и выдать в эфир «{name}»?', { name: entry.displayName || entry.fileName }),
      )
      if (!ok) return
    }
  }
  // Slow source reads can take time even with a cached PDF; do not call that conversion.
  const convertTimer =
    entry.kind === 'pptx'
      ? window.setTimeout(() => showBanner(t('Открываю презентацию…'), 60_000), 600)
      : null
  const request = live ? null : { id: entry.id }
  if (request) pendingPlaylistPreview = request
  try {
    const res = live
      ? await window.api.playlist.activateLive(entry.id)
      : await window.api.playlist.activate(entry.id)
    if (request && pendingPlaylistPreview !== request) return
    if (convertTimer !== null) banner.classList.add('hidden')
    if (res.needsLibreOffice) showLoModal()
    else if (!res.ok && res.error) showBanner(t('Ошибка: {error}', { error: res.error }), 8000)
  } finally {
    if (convertTimer !== null) window.clearTimeout(convertTimer)
    if (request && pendingPlaylistPreview === request) pendingPlaylistPreview = null
  }
}

function takePreview(mode?: 'fade'): void {
  if (pendingPlaylistPreview || pendingPlaylistClickTimer !== null) {
    showBanner(t('Материал ещё открывается в превью'), 2500)
    return
  }
  void window.api.preview.take(mode)
}

async function stepPlaylistPreview(direction: -1 | 1): Promise<void> {
  const state = getState()
  const collapsed = new Set(state.playlistFolders.filter(folder => folder.collapsed).map(folder => folder.id))
  const missing = new Set(state.missingIds)
  const entries = state.playlist.filter(entry =>
    !missing.has(entry.id) && (!entry.folderId || !collapsed.has(entry.folderId)))
  const anchor = pendingPlaylistPreview?.id ?? state.preview.playlistId ?? state.currentPlaylistId
  const index = entries.findIndex(entry => entry.id === anchor)
  const target = entries[index < 0 ? (direction === 1 ? 0 : entries.length - 1) : index + direction]
  if (!target) return
  cancelPlaylistActivation()
  selectedPlaylistIds.clear()
  playlistSelectionAnchor = target.id
  paintPlaylistSelection()
  playlistNodes.get(target.id)?.scrollIntoView({ block: 'nearest' })
  try {
    await activateEntry(target, false)
  } catch (error) {
    folderError(error)
  }
}

// Inline rename of a playlist entry's display label (the file on disk is untouched).
function startRename(li: HTMLLIElement, entry: PlaylistEntry): void {
  const nameEl = li.querySelector<HTMLSpanElement>('.pdf-name')
  if (!nameEl || li.querySelector('.rename-input')) return
  const input = document.createElement('input')
  input.className = 'rename-input'
  input.type = 'text'
  input.value = entry.displayName || entry.fileName
  input.placeholder = entry.fileName
  const stop = (e: Event): void => e.stopPropagation()
  input.addEventListener('click', stop)
  input.addEventListener('mousedown', stop)
  input.addEventListener('dblclick', stop)
  let done = false
  const restore = (): void => {
    if (input.isConnected) input.replaceWith(nameEl)
  }
  const commit = (): void => {
    if (done) return
    done = true
    const val = input.value.trim()
    // Empty or equal to the real filename → store '' so we fall back to fileName.
    const displayName = val === '' || val === entry.fileName ? '' : val
    window.api.playlist.update(entry.id, { displayName })
    restore()
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') commit()
    else if (e.key === 'Escape') { done = true; restore() }
  })
  input.addEventListener('blur', commit)
  nameEl.replaceWith(input)
  input.focus()
  input.select()
}

/** Две стрелки по кругу — общий значок цикла для транспорта и карточки. */
const LOOP_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg>'

let pendingPlaylistClickTimer: number | null = null
function cancelPlaylistActivation(): void {
  if (pendingPlaylistClickTimer !== null) window.clearTimeout(pendingPlaylistClickTimer)
  pendingPlaylistClickTimer = null
}
const selectedPlaylistIds = new Set<string>()
let playlistSelectionAnchor: string | null = null
function selectedEntries(): string[] {
  return getState().playlist.filter((entry) => selectedPlaylistIds.has(entry.id)).map((entry) => entry.id)
}
function paintPlaylistSelection(): void {
  for (const [id, node] of playlistNodes) node.classList.toggle('selected', selectedPlaylistIds.has(id))
}
function draggedEntries(data: DataTransfer | null): string[] {
  let ids: string[] = []
  try { ids = JSON.parse(data?.getData('application/x-cuedeck-playlist') || '[]') } catch { /* external drag */ }
  if (!Array.isArray(ids)) ids = []
  if (!ids.length) ids = [data?.getData('text/plain') ?? '']
  const wanted = new Set(ids)
  return getState().playlist.filter((entry) => wanted.has(entry.id)).map((entry) => entry.id)
}
async function movePlaylistEntries(ids: string[], folderId: string | null, beforeId?: string | null): Promise<void> {
  if (!ids.length || (beforeId && ids.includes(beforeId))) return
  await window.api.playlist.setFolders(ids, folderId)
  if (beforeId === undefined) return
  const remaining = getState().playlist.map((entry) => entry.id).filter((id) => !ids.includes(id))
  const at = beforeId ? remaining.indexOf(beforeId) : remaining.length
  if (at < 0) return
  remaining.splice(at, 0, ...ids)
  await window.api.playlist.reorder(remaining)
}
function revealSourceLabel(): string {
  if (window.api.platform === 'darwin') return t('Показать в Finder')
  return window.api.platform === 'win32' ? t('Показать в Проводнике') : t('Показать в папке')
}
async function revealSource(id: string, itemPath?: string): Promise<void> {
  try {
    const result = await window.api.playlist.revealSource(id, itemPath)
    if (!result.ok) showBanner(result.error ?? t('Не удалось показать исходный файл'))
  } catch { showBanner(t('Не удалось показать исходный файл')) }
}
function editHtmlCanvasSize(entry: PlaylistEntry): void {
  const size = entry.htmlCanvasSize ?? DEFAULT_HTML_CANVAS
  const dialog = document.createElement('dialog')
  dialog.id = 'html-canvas-size-dialog'
  dialog.className = 'folder-name-panel'
  dialog.setAttribute('aria-labelledby', 'html-canvas-size-title')
  const form = document.createElement('form')
  const title = document.createElement('h3')
  title.id = 'html-canvas-size-title'
  title.textContent = t('Размер HTML-холста…')
  const dimension = (name: 'width' | 'height', label: string): HTMLInputElement => {
    const field = document.createElement('label')
    field.textContent = label
    const input = document.createElement('input')
    input.type = 'number'
    input.name = name
    input.min = String(MIN_HTML_CANVAS_SIDE)
    input.max = String(MAX_HTML_CANVAS_SIDE)
    input.required = true
    input.value = String(size[name])
    field.append(input)
    form.append(field)
    return input
  }

  form.append(title)
  const width = dimension('width', t('Ширина, пикс.'))
  const height = dimension('height', t('Высота, пикс.'))
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = t('Отмена')
  cancel.onclick = () => dialog.close()
  const save = document.createElement('button')
  save.type = 'submit'
  save.className = 'folder-primary'
  save.textContent = t('Сохранить')
  const footer = document.createElement('div')
  footer.className = 'folder-modal-footer'
  footer.append(cancel, save)
  form.append(footer)
  form.addEventListener('input', () => width.setCustomValidity(''))
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const next = sanitizeHtmlCanvasSize({ width: width.valueAsNumber, height: height.valueAsNumber })
    if (!next) {
      width.setCustomValidity(t('Размер холста слишком большой. Попробуйте уменьшить ширину или высоту.'))
      width.reportValidity()
      return
    }
    save.disabled = true
    try {
      if (!await window.api.playlist.setHtmlCanvasSize(entry.id, next)) {
        showBanner(t('Не удалось сохранить размер HTML-холста'))
      }
      dialog.close()
    } catch (error) {
      folderError(error)
      save.disabled = false
    }
  })
  dialog.addEventListener('keydown', event => event.stopPropagation())
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  dialog.append(form)
  document.body.append(dialog)
  dialog.showModal()
  width.select()
}

function playlistColorLabels(): Record<PlaylistColor, string> {
  return {
    blue: t('Синий'), cyan: t('Бирюзовый'), green: t('Зелёный'), yellow: t('Жёлтый'),
    orange: t('Оранжевый'), purple: t('Фиолетовый'), pink: t('Розовый'),
  }
}

function playlistContext(event: MouseEvent, entry: PlaylistEntry, node: HTMLLIElement, withRename: boolean): void {
  event.preventDefault(); event.stopPropagation()
  cancelPlaylistActivation()
  document.getElementById('playlist-context')?.dispatchEvent(new Event('playlist-context-close'))
  if (!selectedPlaylistIds.has(entry.id)) { selectedPlaylistIds.clear(); selectedPlaylistIds.add(entry.id); paintPlaylistSelection() }
  const menu = document.createElement('div'); menu.id = 'playlist-context'; menu.className = 'playlist-context'
  const close = (): void => { menu.remove(); document.removeEventListener('click', close) }
  menu.addEventListener('playlist-context-close', close)
  const action = (label: string, run: () => void, target = menu): void => {
    const button = document.createElement('button'); button.textContent = label
    button.setAttribute('role', 'menuitem')
    button.onclick = () => { close(); run() }; target.append(button)
  }
  menu.setAttribute('role', 'menu')
  const submenus = new Map<HTMLButtonElement, HTMLDivElement>()
  const openSubmenu = (button?: HTMLButtonElement): void => {
    for (const [trigger, panel] of submenus) {
      panel.hidden = trigger !== button
      trigger.setAttribute('aria-expanded', String(trigger === button))
      if (panel.hidden) continue
      panel.style.left = '100%'
      panel.style.top = `${trigger.offsetTop}px`
      const rect = panel.getBoundingClientRect()
      if (rect.right > window.innerWidth - 8) panel.style.left = `${-panel.offsetWidth}px`
      if (rect.bottom > window.innerHeight - 8) panel.style.top = `${trigger.offsetTop + window.innerHeight - 8 - rect.bottom}px`
    }
  }
  const submenu = (label: string): HTMLDivElement => {
    const button = document.createElement('button')
    button.textContent = `${label} ›`
    button.setAttribute('role', 'menuitem')
    button.setAttribute('aria-haspopup', 'menu')
    button.setAttribute('aria-expanded', 'false')
    const panel = document.createElement('div')
    panel.className = 'playlist-context playlist-settings-submenu'
    panel.setAttribute('role', 'menu')
    panel.setAttribute('aria-label', label)
    panel.hidden = true
    menu.append(button, panel)
    submenus.set(button, panel)
    button.onclick = (click) => {
      click.stopPropagation()
      openSubmenu(button)
      if (!panel.hidden) panel.querySelector<HTMLButtonElement>('button')?.focus()
    }
    button.addEventListener('mouseenter', () => openSubmenu(button))
    return panel
  }
  const settings = submenu(t('Настройки'))
  action(t('Таймер материала…'), () => editSelectedDuration(selectedEntries()), settings)
  if (entry.kind === 'pdf' || entry.kind === 'pptx') action('FADE', () => editSlideFade(entry), settings)
  if (entry.kind === 'html') action(t('Размер HTML-холста…'), () => editHtmlCanvasSize(entry), settings)
  if (entry.kind === 'pptx') action(t('Шрифты'), () => {
    const badge = node.querySelector<HTMLElement>('.kind-badge')
    if (badge) showFontPopup(badge, entry.filePath)
  }, settings)
  if (withRename) action(t('Переименовать'), () => startRename(node, getState().playlist.find((item) => item.id === entry.id) ?? entry))
  const colors = submenu(t('Цвет карточки'))
  const colorLabels = playlistColorLabels()
  for (const color of PLAYLIST_COLORS) {
    action(colorLabels[color], () => { void window.api.playlist.setColor(selectedEntries(), color).catch(folderError) }, colors)
    const swatch = document.createElement('span')
    swatch.className = 'playlist-color-swatch'
    swatch.dataset.playlistColor = color
    colors.lastElementChild?.prepend(swatch)
  }
  action(t('Без цвета'), () => { void window.api.playlist.setColor(selectedEntries(), null).catch(folderError) }, colors)
  const midiAction = `${midiPlaylistPrefix}${entry.id}`
  const midiBinding = midiHotkeys.get(midiAction)
  action(midiBinding
    ? t('Заменить MIDI для эфира ({button})', { button: midiHotkeyLabel(midiBinding) })
    : t('Назначить MIDI → сразу в эфир'), () => void startMidiCapture(midiAction))
  if (midiBinding) action(t('Снять назначение MIDI'), () => {
    try { saveMidiHotkey(midiAction, null) } catch (error) { folderError(error) }
  })
  if (dxvEnabled && entry.kind === 'video' && /\.mov$/i.test(entry.filePath)) {
    const overlayAction = `${midiOverlayPrefix}${entry.id}`
    const binding = midiHotkeys.get(overlayAction)
    action(binding
      ? t('Заменить MIDI для наложения ({button})', { button: midiHotkeyLabel(binding) })
      : t('Назначить MIDI → поверх эфира'), () => void startMidiCapture(overlayAction))
    if (binding) action(t('Снять MIDI для наложения'), () => {
      try { saveMidiHotkey(overlayAction, null) } catch (error) { folderError(error) }
    })
  }
  action(t('Дублировать'), () => { void window.api.playlist.duplicate(entry.id) })
  action(t('Группировать'), () => editPlaylistFolder(undefined, selectedEntries()))
  if (entry.kind !== 'live' && entry.kind !== 'list') {
    action(revealSourceLabel(), () => { void revealSource(entry.id) })
  }
  if (entry.kind === 'pptx' && /\.pptx$/i.test(entry.filePath)) {
    const engines = submenu(t('Пересобрать с помощью'))
    action('LibreOffice', () => { void rebuildPlaylistPptx('libreoffice', selectedEntries()) }, engines)
    if (['darwin', 'win32'].includes(window.api.platform)) {
      action('PowerPoint', () => { void rebuildPlaylistPptx('powerpoint-static', selectedEntries()) }, engines)
    }
  } else if (entry.kind === 'pptx') {
    action(t('Пересобрать'), () => { void rebuildPresentation(entry.filePath) })
  }
  for (const button of menu.querySelectorAll<HTMLButtonElement>(':scope > button')) {
    if (!submenus.has(button)) button.addEventListener('mouseenter', () => openSubmenu())
  }
  document.body.append(menu)
  menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8))}px`
  menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8))}px`
  menu.addEventListener('keydown', (keyboard) => {
    keyboard.stopPropagation()
    const trigger = document.activeElement as HTMLButtonElement
    const panel = submenus.get(trigger)
    if (keyboard.key === 'ArrowRight' && panel) {
      keyboard.preventDefault()
      openSubmenu(trigger)
      panel.querySelector<HTMLButtonElement>('button')?.focus()
      return
    }
    const opened = [...submenus].find(([, panel]) => !panel.hidden)
    if ((keyboard.key === 'ArrowLeft' || keyboard.key === 'Escape') && opened) {
      keyboard.preventDefault()
      openSubmenu()
      opened[0].focus()
      return
    }
    if (keyboard.key === 'Escape') { close(); node.focus() }
    const scope = opened?.[1].contains(document.activeElement) ? opened[1] : menu
    const buttons = [...scope.querySelectorAll<HTMLButtonElement>(':scope > button')]
    if (keyboard.key === 'ArrowDown' || keyboard.key === 'ArrowUp') {
      keyboard.preventDefault()
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(at + (keyboard.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
    }
  })
  menu.querySelector<HTMLButtonElement>('button')?.focus()
  setTimeout(() => { if (menu.isConnected) document.addEventListener('click', close, { once: true }) }, 0)
}

function createPlaylistItem(entry: PlaylistEntry): HTMLLIElement {
  // Узел живёт дольше объекта entry (стейт иммутабельный) — обработчики берут
  // свежую версию записи из стейта, иначе rename/confirm видят устаревшие поля.
  const fresh = (): PlaylistEntry =>
    getState().playlist.find((x) => x.id === entry.id) ?? entry
  const li = document.createElement('li')
  li.className = 'playlist-item'
  li.draggable = true
  li.dataset.id = entry.id

  const row1 = document.createElement('div')
  row1.className = 'row'

  const kindBadge = document.createElement('span')
  kindBadge.className = `kind-badge kind-${entry.kind}`
  kindBadge.textContent =
    entry.kind === 'pptx'
      ? 'PPTX'
      : entry.kind === 'image'
        ? 'IMG'
        : entry.kind === 'video'
          ? (isAudioFile(entry.filePath) ? 'AUDIO' : 'VIDEO')
          : entry.kind === 'live'
            ? t('ВХОД')
            : entry.kind === 'html' ? 'HTML' : 'PDF'

  // Цикл включается прямо в плейлисте, не выводя запись в эфир: у видео-заставки
  // это настройка «на подготовке», а не операция в бою. Значок один и тот же с
  // транспортом: нажат — залит, отжат — полупрозрачный.
  const loopBadge = document.createElement('button')
  loopBadge.className = 'loop-btn card'
  loopBadge.innerHTML = LOOP_ICON
  loopBadge.classList.toggle('on', Boolean(entry.loop))
  loopBadge.classList.toggle('hidden', entry.kind !== 'video' && entry.kind !== 'list')
  loopBadge.title = t('Зациклить ролик: доиграв, начинается заново')
  loopBadge.addEventListener('click', (e) => {
    e.stopPropagation()
    window.api.playlist.update(entry.id, { loop: !fresh().loop })
  })
  loopBadge.addEventListener('mousedown', (e) => e.stopPropagation())
  loopBadge.addEventListener('dblclick', (e) => e.stopPropagation())

  const name = document.createElement('span')
  name.className = 'pdf-name'
  name.textContent = entry.displayName || entry.fileName
  name.title = entry.filePath

  name.title = t('Правая кнопка по названию — переименовать')
  name.addEventListener('contextmenu', (event) => {
    playlistContext(event, fresh(), li, true)
  })

  const removeBtn = document.createElement('button')
  removeBtn.className = 'remove'
  removeBtn.textContent = '✕'
  removeBtn.title = t('Удалить из плейлиста')
  removeBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    window.api.playlist.remove(entry.id)
  })
  removeBtn.addEventListener('dblclick', (e) => e.stopPropagation())

  row1.append(kindBadge, loopBadge, name)
  const preparation = document.createElement('button')
  preparation.className = 'preparation-status hidden'
  preparation.type = 'button'
  preparation.addEventListener('click', (event) => {
    event.stopPropagation()
    if (getState().preparations?.[fresh().filePath]?.phase === 'error') {
      void window.api.playlist.prepare(entry.id).then((error) => {
        if (error) showBanner(t('Ошибка: {error}', { error }), 6000)
      }).catch((error) => showBanner(String(error), 6000))
    }
  })
  preparation.addEventListener('dblclick', (event) => event.stopPropagation())
  preparation.addEventListener('mousedown', (event) => event.stopPropagation())
  row1.append(preparation)

  // Список правится на месте: порядок, удаление, добавление, секунды на фото.
  if (entry.kind === 'list') {
    const listBtn = document.createElement('button')
    listBtn.className = 'rename'
    listBtn.textContent = '⚙'
    listBtn.title = t('Содержимое списка: порядок, удаление, секунды на фото')
    listBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      openListModal(fresh())
    })
    listBtn.addEventListener('mousedown', (e) => e.stopPropagation())
    listBtn.addEventListener('dblclick', (e) => e.stopPropagation())
    row1.append(listBtn)
  }

  // У живого входа устройство и аудиовход можно переназначить на месте —
  // иначе смена звука требовала бы удалить запись и завести заново.
  if (entry.kind === 'live') {
    const setupBtn = document.createElement('button')
    setupBtn.className = 'rename'
    setupBtn.textContent = '⚙'
    setupBtn.title = parseLiveUri(entry.filePath)?.kind === 'omt' ? t('Настройка приёма OMT')
      : parseLiveUri(entry.filePath)?.kind === 'window' ? t('Настройка захвата окна') : t('Настроить захват: устройство картинки и звука')
    setupBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const kind = parseLiveUri(fresh().filePath)?.kind
      if (kind === 'omt') openOmtInputModal(fresh())
      else void (kind === 'window' ? openWindowModal(fresh()) : openLiveModal(fresh())).catch(() => showBanner(t('Не удалось получить список устройств')))
    })
    setupBtn.addEventListener('dblclick', (e) => e.stopPropagation())
    row1.append(setupBtn)
  }

  row1.append(removeBtn)

  const speakerInput = document.createElement('input')
  speakerInput.type = 'text'
  speakerInput.className = 'speaker-name'
  // Поле свободное: имя спикера, пометка «после обеда» — что угодно (Б-6).
  // Текст попадает в «Далее: …» на суфлёре, если запись следующая.
  speakerInput.placeholder = t('Комментарий')
  speakerInput.title = t('Любая пометка: имя спикера, примечание. Показывается в «Далее: …», когда запись следующая')
  speakerInput.value = entry.speakerName
  speakerInput.addEventListener('click', (e) => e.stopPropagation())
  speakerInput.addEventListener('mousedown', (e) => e.stopPropagation())
  // Б-1: dblclick с полей карточки всплывал до li → «сразу в эфир»
  speakerInput.addEventListener('dblclick', (e) => e.stopPropagation())
  let speakerDebounce: number | null = null
  speakerInput.addEventListener('input', () => {
    if (speakerDebounce) window.clearTimeout(speakerDebounce)
    speakerDebounce = window.setTimeout(() => {
      window.api.playlist.update(entry.id, { speakerName: speakerInput.value })
    }, 400)
  })

  const durRow = document.createElement('div')
  durRow.className = 'duration-row'
  const durLabel = document.createElement('span')
  durLabel.textContent = t('Таймер:')
  const durInput = document.createElement('input')
  durInput.type = 'number'
  durInput.min = '0'
  durInput.step = '1'
  durInput.className = 'duration'
  durInput.value = String(Math.round(entry.durationMs / 60000))
  durInput.addEventListener('click', (e) => e.stopPropagation())
  durInput.addEventListener('mousedown', (e) => e.stopPropagation())
  durInput.addEventListener('dblclick', (e) => e.stopPropagation())
  let durDebounce: number | null = null
  durInput.addEventListener('input', () => {
    if (durDebounce) window.clearTimeout(durDebounce)
    durDebounce = window.setTimeout(() => {
      const min = Math.max(0, Math.floor(Number(durInput.value) || 0))
      window.api.playlist.update(entry.id, { durationMs: min * 60_000 })
    }, 400)
  })
  const durSuffix = document.createElement('span')
  durSuffix.textContent = t('мин')
  durRow.append(durLabel, durInput, durSuffix)

  // Строка пропавшего материала: видна только на записи с классом .missing
  // (см. renderPlaylist). Показывается вместо разговора с ENOENT в эфире.
  const missingRow = document.createElement('div')
  missingRow.className = 'missing-row'
  const missingLabel = document.createElement('span')
  missingLabel.className = 'missing-label'
  missingLabel.textContent = t('⚠ файл не найден')
  const relocateBtn = document.createElement('button')
  relocateBtn.className = 'relocate'
  relocateBtn.textContent = entry.kind === 'list' ? t('Открыть список…') : t('Указать файл…')
  relocateBtn.title = t('Материал переехал — указать его новое место. Комментарий и таймер записи сохранятся')
  relocateBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    // У списка пропасть может любой из элементов — чинить надо поимённо,
    // поэтому открываем редактор, а не один диалог выбора файла.
    if (fresh().kind === 'list') {
      openListModal(fresh())
      return
    }
    window.api.playlist.relocate(entry.id).then((ok) => {
      if (ok) showBanner(t('Файл перепривязан: {name}', { name: fresh().fileName }), 3000)
    })
  })
  relocateBtn.addEventListener('mousedown', (e) => e.stopPropagation())
  relocateBtn.addEventListener('dblclick', (e) => e.stopPropagation())
  missingRow.append(missingLabel, relocateBtn)

  li.append(row1, speakerInput, durRow, missingRow)

  // Both single and double clicks load preview; TAKE remains a separate action.
  li.addEventListener('contextmenu', (event) => playlistContext(event, fresh(), li, false))
  li.addEventListener('click', (event) => {
    const modifier = window.api.platform === 'darwin' ? event.metaKey : event.ctrlKey
    if (modifier || event.shiftKey) {
      if (pendingPlaylistClickTimer) { window.clearTimeout(pendingPlaylistClickTimer); pendingPlaylistClickTimer = null }
      if (event.shiftKey && playlistSelectionAnchor) {
        const entries = getState().playlist
        const from = entries.findIndex((item) => item.id === playlistSelectionAnchor)
        const to = entries.findIndex((item) => item.id === entry.id)
        if (!modifier) selectedPlaylistIds.clear()
        if (from >= 0 && to >= 0) for (const item of entries.slice(Math.min(from, to), Math.max(from, to) + 1)) selectedPlaylistIds.add(item.id)
      } else {
        if (selectedPlaylistIds.has(entry.id)) selectedPlaylistIds.delete(entry.id)
        else selectedPlaylistIds.add(entry.id)
        playlistSelectionAnchor = entry.id
      }
      paintPlaylistSelection(); return
    }
    selectedPlaylistIds.clear(); playlistSelectionAnchor = entry.id; paintPlaylistSelection()

    if (pendingPlaylistClickTimer) window.clearTimeout(pendingPlaylistClickTimer)
    pendingPlaylistClickTimer = window.setTimeout(() => {
      pendingPlaylistClickTimer = null
      activateEntry(fresh(), false)
    }, 220)
  })
  li.addEventListener('dblclick', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return
    if (pendingPlaylistClickTimer) {
      window.clearTimeout(pendingPlaylistClickTimer)
      pendingPlaylistClickTimer = null
    }
    activateEntry(fresh(), false)
  })

  li.addEventListener('dragstart', (e) => {
    cancelPlaylistActivation()
    li.classList.add('dragging')
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      if (!selectedPlaylistIds.has(entry.id)) { selectedPlaylistIds.clear(); selectedPlaylistIds.add(entry.id); paintPlaylistSelection() }
      e.dataTransfer.setData('text/plain', entry.id)
      e.dataTransfer.setData('application/x-cuedeck-playlist', JSON.stringify(selectedEntries()))
    }
  })
  li.addEventListener('dragend', () => {
    li.classList.remove('dragging')
    document
      .querySelectorAll('.playlist-item.drop-target')
      .forEach((n) => n.classList.remove('drop-target'))
  })
  li.addEventListener('dragover', (e) => {
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    li.classList.add('drop-target')
  })
  li.addEventListener('dragleave', () => {
    li.classList.remove('drop-target')
  })
  li.addEventListener('drop', (e) => {
    e.preventDefault()
    li.classList.remove('drop-target')
    if (e.dataTransfer?.types.includes('Files')) return
    e.stopPropagation()
    const draggedId = e.dataTransfer?.getData('text/plain')
    if (draggedId?.startsWith('folder:')) reorderFolderBlock(draggedId.slice(7), entry.id)
    else if (draggedId && draggedId !== entry.id) {
      const ids = draggedEntries(e.dataTransfer)
      if (ids.every((id) => (getState().playlist.find((item) => item.id === id)?.folderId ?? null) === (fresh().folderId ?? null))) void movePlaylistEntries(ids, fresh().folderId ?? null, entry.id).catch(folderError)
    }
  })

  return li
}

function updatePlaylistItem(node: HTMLLIElement, entry: PlaylistEntry): void {
  if (entry.color) node.dataset.playlistColor = entry.color
  else delete node.dataset.playlistColor
  const name = node.querySelector<HTMLSpanElement>('.pdf-name')
  if (name) {
    name.textContent = entry.displayName || entry.fileName
    name.title = `${t('Правая кнопка по названию — переименовать')}\n${entry.displayName ? entry.fileName + '\n' : ''}${entry.filePath}`
  }
  const speakerInput = node.querySelector<HTMLInputElement>('.speaker-name')
  if (speakerInput && document.activeElement !== speakerInput) {
    speakerInput.value = entry.speakerName
  }
  const durInput = node.querySelector<HTMLInputElement>('input.duration')
  if (durInput && document.activeElement !== durInput) {
    durInput.value = String(Math.round(entry.durationMs / 60000))
  }
  const loopBtn = node.querySelector<HTMLButtonElement>('.loop-btn')
  if (loopBtn) {
    loopBtn.classList.toggle('on', Boolean(entry.loop))
    loopBtn.classList.toggle('hidden', entry.kind !== 'video' && entry.kind !== 'list')
  }
}

function updateLibreOfficeNotice(state: AppState): void {
  const notice = document.getElementById('libreoffice-notice')
  if (!notice) return
  const hasPptx = state.playlist.some((e) => e.kind === 'pptx')
  if (hasPptx && sofficePresentCache === false) {
    notice.classList.remove('hidden')
  } else {
    notice.classList.add('hidden')
  }
}

function reorderFolderBlock(folderId: string, targetId: string): void {
  const entries = getState().playlist
  const target = entries.find((entry) => entry.id === targetId)
  if (!target || target.folderId === folderId) return
  const members = entries.filter((entry) => entry.folderId === folderId).map((entry) => entry.id)
  if (!members.length) return
  const remaining = entries.filter((entry) => entry.folderId !== folderId)
  const index = remaining.findIndex((entry) => target.folderId ? entry.folderId === target.folderId : entry.id === targetId)
  const ids = remaining.map((entry) => entry.id)
  ids.splice(index, 0, ...members)
  void window.api.playlist.reorder(ids).catch(folderError)
}

function folderError(error: unknown): void {
  showBanner(t('Ошибка: {error}', { error: error instanceof Error ? error.message : String(error) }), 6000)
}

const playlistFolderNodes = new Map<string, HTMLLIElement>()

function editPlaylistFolder(id?: string, groupIds: string[] = []): void {
  document.getElementById('folder-name-modal')?.remove()
  const modal = document.createElement('div')
  const previousFocus = document.activeElement as HTMLElement | null
  const close = (): void => { modal.remove(); if (previousFocus?.isConnected) previousFocus.focus() }
  modal.id = 'folder-name-modal'
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'folder-name-title')
  modal.className = 'modal-overlay'
  const panel = document.createElement('form')
  panel.className = 'folder-name-panel'
  const title = document.createElement('h3')
  title.id = 'folder-name-title'
  title.textContent = id ? t('Переименовать папку') : t('Новая папка')
  const input = document.createElement('input')
  input.type = 'text'; input.maxLength = 120
  input.placeholder = id ? t('Название папки') : t('Пустое название → Speaker 001, Speaker 002…'); input.setAttribute('aria-label', t('Название папки'))
  input.value = getState().playlistFolders?.find((f) => f.id === id)?.name ?? ''
  const cancel = document.createElement('button')
  cancel.type = 'button'; cancel.textContent = t('Отмена'); cancel.onclick = close
  const save = document.createElement('button')
  save.type = 'submit'; save.textContent = t('Сохранить')
  save.className = 'folder-primary'
  const footer = document.createElement('div'); footer.className = 'folder-modal-footer'; footer.append(cancel, save)
  panel.append(title, input, footer); modal.append(panel); document.body.append(modal)
  panel.addEventListener('submit', (event) => {
    event.preventDefault()
    const name = input.value.trim()
    if (id && !name) { close(); return }
    save.disabled = true
    void (async () => {
      if (id) await window.api.playlist.renameFolder(id, name)
      else {
        const folderId = await window.api.playlist.createFolder(name || nextPlaylistFolderName(getState().playlistFolders))
        const valid = groupIds.filter((itemId) => getState().playlist.some((entry) => entry.id === itemId))
        if (valid.length) await window.api.playlist.setFolders(valid, folderId)
      }
      close()
    })().catch((error) => { save.disabled = false; folderError(error) })
  })
  modal.addEventListener('click', (event) => { if (event.target === modal) close() })
  modal.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Escape') close()
    if (event.key === 'Tab') {
      if (event.shiftKey && document.activeElement === input) { event.preventDefault(); save.focus() }
      else if (!event.shiftKey && document.activeElement === save) { event.preventDefault(); input.focus() }
    }
  })
  input.focus(); input.select()
}

function removePlaylistFolderDialog(id: string): void {
  const previous = document.activeElement as HTMLElement | null
  const modal = document.createElement('div')
  modal.className = 'folder-action-modal'
  modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true')
  modal.setAttribute('aria-labelledby', 'folder-remove-title')
  const panel = document.createElement('div'); panel.className = 'folder-name-panel'
  const title = document.createElement('h3'); title.id = 'folder-remove-title'; title.textContent = t('Удалить папку')
  const name = document.createElement('p'); name.className = 'folder-modal-subtitle'; name.textContent = `«${getState().playlistFolders.find((f) => f.id === id)?.name ?? ''}» · ${t('Материалов: {n}', { n: getState().playlist.filter((entry) => entry.folderId === id).length })}`
  const hint = document.createElement('p'); hint.textContent = t('Файлы на диске останутся.')
  const close = (): void => { modal.remove(); if (previous?.isConnected) previous.focus() }
  const cancel = document.createElement('button'); cancel.textContent = t('Отмена'); cancel.onclick = close
  const keep = document.createElement('button'); keep.textContent = t('Оставить материалы')
  keep.onclick = () => { void window.api.playlist.removeFolder(id).catch(folderError); close() }
  const remove = document.createElement('button'); remove.textContent = t('Удалить с материалами')
  remove.onclick = () => { void window.api.playlist.removeFolder(id, true).catch(folderError); close() }
  keep.className = 'folder-choice'; remove.className = 'folder-choice folder-danger'
  const choices = document.createElement('div'); choices.className = 'folder-modal-choices'; choices.append(keep, remove)
  const footer = document.createElement('div'); footer.className = 'folder-modal-footer'; footer.append(cancel)
  panel.append(title, name, hint, choices, footer); modal.append(panel); document.body.append(modal)
  modal.addEventListener('click', (event) => { if (event.target === modal) close() })
  modal.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Escape') close()
    if (event.key === 'Tab' && event.shiftKey && document.activeElement === keep) { event.preventDefault(); cancel.focus() }
    else if (event.key === 'Tab' && !event.shiftKey && document.activeElement === cancel) { event.preventDefault(); keep.focus() }
  })
  cancel.focus()
}

let playlistRootDropWired = false
const playlistDropZones = new Map<string, HTMLLIElement>()
function playlistInsertionZone(key: string, beforeId: string | null, folderId: string | null): HTMLLIElement {
  let node = playlistDropZones.get(key)
  if (!node) {
    node = document.createElement('li'); playlistDropZones.set(key, node)
    node.className = 'playlist-insertion-drop'
    node.addEventListener('dragover', (event) => {
      if (event.dataTransfer?.types.includes('Files')) return
      event.preventDefault(); event.stopPropagation(); node!.classList.add('drop-target')
    })
    node.addEventListener('dragleave', () => node!.classList.remove('drop-target'))
    node.addEventListener('drop', (event) => {
      node!.classList.remove('drop-target')
      if (event.dataTransfer?.types.includes('Files')) return
      event.preventDefault(); event.stopPropagation()
      const id = event.dataTransfer?.getData('text/plain')
      if (!id) return
      const targetId = node!.dataset.beforeId || null
      if (id.startsWith('folder:')) { if (targetId) reorderFolderBlock(id.slice(7), targetId); return }
      const member = node!.dataset.folderId || null
      void movePlaylistEntries(draggedEntries(event.dataTransfer), member, targetId).catch(folderError)
    })
  }
  node.dataset.beforeId = beforeId ?? ''; node.dataset.folderId = folderId ?? ''
  return node
}

function createPlaylistFolder(id: string): HTMLLIElement {
  const node = document.createElement('li')
  node.className = 'playlist-folder'; node.dataset.folderId = id; node.draggable = true
  node.addEventListener('dragstart', (event) => {
    event.stopPropagation()
    event.dataTransfer?.setData('text/plain', `folder:${id}`)
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  })
  node.addEventListener('dragend', () => document.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target')))
  const toggle = document.createElement('button')
  toggle.className = 'folder-toggle'
  toggle.onclick = () => {
    const folder = getState().playlistFolders.find((f) => f.id === id)
    if (folder) void window.api.playlist.setFolderCollapsed(id, !folder.collapsed).catch(folderError)
  }
  toggle.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); editPlaylistFolder(id) })
  const remove = document.createElement('button')
  remove.textContent = '✕'; remove.title = t('Удалить папку')
  remove.onclick = () => removePlaylistFolderDialog(id)
  node.append(toggle, remove)
  node.addEventListener('dragover', (event) => { event.preventDefault(); node.classList.add('drop-target') })
  node.addEventListener('dragleave', () => node.classList.remove('drop-target'))
  node.addEventListener('drop', (event) => {
    node.classList.remove('drop-target')
    if (event.dataTransfer?.types.includes('Files')) return
    event.preventDefault(); event.stopPropagation()
    const entryId = event.dataTransfer?.getData('text/plain')
    if (entryId?.startsWith('folder:')) {
      const target = getState().playlist.find((entry) => entry.folderId === id)
      if (target) reorderFolderBlock(entryId.slice(7), target.id)
      return
    }
    if (entryId) void movePlaylistEntries(draggedEntries(event.dataTransfer), id).catch(folderError)
  })
  return node
}

function renderPlaylist(state: AppState): void {
  if (!playlistList || !playlistEmpty) return

  if (!playlistRootDropWired) {
    playlistRootDropWired = true
    playlistList.addEventListener('dragover', (event) => {
      if (event.target !== playlistList || event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
    })
    playlistList.addEventListener('drop', (event) => {
      if (event.target !== playlistList || event.dataTransfer?.types.includes('Files')) return
      event.preventDefault(); event.stopPropagation()
      const id = event.dataTransfer?.getData('text/plain')
      if (id) void movePlaylistEntries(draggedEntries(event.dataTransfer), null).catch(folderError)
    })
  }
  const entries = state.playlist
  $<HTMLButtonElement>('pptx-rebuild-all').disabled = rebuildingAllPptx || !entries.some(entry => entry.kind === 'pptx' && /\.pptx$/i.test(entry.filePath))
  playlistEmpty.classList.toggle('hidden', entries.length > 0)

  const wantedIds = new Set(entries.map((e) => e.id))
  for (const [id, node] of playlistNodes) {
    if (!wantedIds.has(id)) {
      node.remove()
      playlistNodes.delete(id)
    }
  }

  const folders = state.playlistFolders ?? []
  playlistEmpty.classList.toggle('hidden', entries.length > 0 || folders.length > 0)
  const validFolders = new Set(folders.map((folder) => folder.id))
  for (const [id, node] of playlistFolderNodes) {
    if (!validFolders.has(id)) { node.remove(); playlistFolderNodes.delete(id) }
  }
  const desired: HTMLElement[] = []
  const seenFolders = new Set<string>()
  const addFolder = (id: string): void => {
    const folder = folders.find((f) => f.id === id)
    if (!folder || seenFolders.has(id)) return
    seenFolders.add(id)
    let header = playlistFolderNodes.get(id)
    if (!header) { header = createPlaylistFolder(id); playlistFolderNodes.set(id, header) }
    const members = entries.filter((entry) => entry.folderId === id)
    const toggle = header.querySelector<HTMLButtonElement>('.folder-toggle')!
    const label = `${folder.collapsed ? '▸' : '▾'} 📁 ${folder.name} (${members.length})`
    if (toggle.textContent !== label) toggle.textContent = label
    toggle.title = folder.collapsed ? t('Раскрыть папку. Правый клик — переименовать')
      : t('Свернуть папку. Правый клик — переименовать')
    header.classList.toggle('on-air', members.some((e) => e.id === state.currentPlaylistId))
    header.classList.toggle('in-preview', members.some((e) => e.id === state.preview.playlistId))
    header.querySelector('.folder-toggle')!.setAttribute('aria-expanded', String(!folder.collapsed))
    desired.push(playlistInsertionZone(`folder:${id}`, members[0]?.id ?? null, null), header)
  }
  entries.forEach((entry, idx) => {
    if (entry.folderId) addFolder(entry.folderId)
    let node = playlistNodes.get(entry.id)
    if (!node) { node = createPlaylistItem(entry); playlistNodes.set(entry.id, node) }
    updatePlaylistItem(node, entry)
    const preparation = node.querySelector<HTMLButtonElement>('.preparation-status')!
    const status = entry.kind === 'pptx' ? state.preparations?.[entry.filePath] : undefined
    preparation.classList.toggle('hidden', !status || status.phase === 'ready')
    preparation.dataset.phase = status?.phase ?? ''
    preparation.disabled = status?.phase !== 'error'
    preparation.textContent = status?.phase === 'queued' ? t('Ожидает подготовки')
      : status?.phase === 'preparing' ? t('Подготовка…')
      : status?.phase === 'error' ? t('Повторить подготовку') : ''
    preparation.title = status?.error ? t('Ошибка подготовки: {error}', { error: status.error }) : preparation.textContent
    node.querySelector<HTMLElement>('.row')!.dataset.number = String(idx + 1)
    node.classList.toggle('folder-member', Boolean(entry.folderId))
    node.classList.toggle('hidden', Boolean(folders.find((f) => f.id === entry.folderId)?.collapsed))
    const previous = entries[idx - 1]
    const withinFolder = Boolean(entry.folderId && previous?.folderId === entry.folderId)
    const zone = playlistInsertionZone(`entry:${entry.id}`, entry.id, entry.folderId && (withinFolder || !previous || previous.folderId !== entry.folderId) ? entry.folderId : null)
    zone.classList.toggle('hidden', node.classList.contains('hidden'))
    desired.push(zone, node)
  })
  for (const folder of folders) addFolder(folder.id)
  desired.push(playlistInsertionZone('end', null, null))
  for (const [key, zone] of playlistDropZones) {
    if (!desired.includes(zone)) { zone.remove(); playlistDropZones.delete(key) }
  }
  desired.forEach((node, idx) => {
    const at = playlistList.children[idx]
    if (at !== node) playlistList.insertBefore(node, at ?? null)
  })

  const missing = new Set(state.missingIds)
  for (const selectedId of selectedPlaylistIds) if (!wantedIds.has(selectedId)) selectedPlaylistIds.delete(selectedId)
  paintPlaylistSelection()
  for (const [id, node] of playlistNodes) {
    node.classList.toggle('on-air', id === state.currentPlaylistId)
    node.classList.toggle('in-preview', id === state.preview.playlistId)
    node.classList.toggle('missing', missing.has(id))
  }

  updateLibreOfficeNotice(state)
  updateMissingNotice(state)
  updateFontNotice(state)
}

/** Названия шрифтов для подсказки: первые три, остальное счётом. */
function fontListText(fonts: string[]): string {
  const head = fonts.slice(0, 3).join(', ')
  return fonts.length > 3 ? `${head} ${t('и ещё {n}', { n: fonts.length - 3 })}` : head
}

/**
 * Окошко у значка ⚠: какие шрифты подменены и кнопка «Пересобрать» — после
 * установки шрифтов PDF из кэша устарел, его надо сконвертировать заново.
 */
async function rebuildPresentation(path: string): Promise<void> {
  showBanner(t('Пересобираю…'), 60_000)
  try {
    const res = await window.api.pptx.rebuild(path)
    if (!res.ok) showBanner(t('Ошибка: {error}', { error: res.error ?? '' }), 8000)
    else if (res.remaining && res.remaining.length > 0)
      showBanner(t('Шрифты всё ещё не найдены: {fonts}', { fonts: fontListText(res.remaining) }), 8000)
    else showBanner(t('Презентация пересобрана. Выбери материал заново, чтобы увидеть изменения'), 8000)
  } catch (error) {
    showBanner(t('Ошибка: {error}', { error: String(error) }), 8000)
  }
}

let rebuildingAllPptx = false
async function rebuildPlaylistPptx(backend: import('../../shared/presentation-preparation.js').PresentationBackend, ids?: string[]): Promise<void> {
  const button = $<HTMLButtonElement>('pptx-rebuild-all')
  if (ids === undefined) {
    rebuildingAllPptx = true
    button.disabled = true
  }
  showBanner(t('Пересобираю…'), 60_000)
  try {
    const result = await window.api.pptx.rebuildEntries(backend, ids)
    if (result.error) {
      showBanner(t('Пересобрано: {n}. Ошибок: {failed}. {error}', { n: result.rebuilt, failed: result.failed, error: result.error }), 8000)
    } else if (result.rebuilt) {
      showBanner(t('Пересобрано: {n}. Выбери материал заново, чтобы увидеть изменения.', { n: result.rebuilt }), 7000)
    }
  } catch (error) {
    showBanner(t('Ошибка: {error}', { error: String(error) }), 8000)
  } finally {
    if (ids === undefined) {
      rebuildingAllPptx = false
      button.disabled = !getState().playlist.some(entry => entry.kind === 'pptx' && /\.pptx$/i.test(entry.filePath))
    }
  }
}

function showFontPopup(anchor: HTMLElement, path: string): void {
  document.getElementById('font-popup')?.remove()
  const fonts = getState().fontIssues[path] ?? []

  const pop = document.createElement('div')
  pop.id = 'font-popup'
  pop.dataset.path = path
  const title = document.createElement('div')
  title.className = 'fp-title'
  title.textContent =
    fonts.length > 0
      ? t('Этих шрифтов нет на компьютере, вместо них подставлены другие. Текст на слайдах может переноситься иначе.')
      : t('Шрифты в порядке: всё, что просит презентация, найдено.')
  const list = document.createElement('ul')
  for (const f of fonts) {
    const li = document.createElement('li')
    li.textContent = f
    if (isMicrosoftFont(f)) {
      // Оператору — чтобы не гонялся: это шрифт Windows/Office, заказчика о нём не просим.
      const note = document.createElement('span')
      note.className = 'fp-note'
      note.textContent = t('шрифт Microsoft, идёт с Windows и Office')
      li.append(' ', note)
    }
    if (!isMicrosoftFont(f)) {
      const google = document.createElement('button')
      google.textContent = t('Найти в Google Fonts')
      let found = false
      google.addEventListener('click', async () => {
        google.disabled = true
        try {
          const result = await window.api.fonts.google(path, f, found)
          if (!result.found) {
            google.textContent = t('Нет в Google Fonts')
            return
          }
          if (!found) {
            found = true
            google.textContent = t('Скачать и добавить')
            google.disabled = false
          } else {
            google.textContent = result.added ? t('Шрифт добавлен') : t('Новых файлов шрифта нет')
          }
        } catch {
          google.disabled = false
          showBanner(t('Не удалось получить шрифт из Google Fonts'), 8000)
        }
      })
      li.append(' ', google)
    }
    list.append(li)
  }
  const hint = document.createElement('div')
  hint.className = 'fp-hint'
  hint.textContent =
    fonts.length > 0
      ? t('Поставил шрифты? Пересобери: старый PDF лежит в кэше. Открытый сейчас слайд не изменится, пока спикера не выберут снова.')
      : t('Шрифты менялись? Пересобери: старый PDF лежит в кэше. Открытый сейчас слайд не изменится, пока спикера не выберут снова.')
  const rebuild = document.createElement('button')
  rebuild.className = 'primary'
  rebuild.textContent = t('Пересобрать')
  const copyBtn = document.createElement('button')
  copyBtn.textContent = t('Скопировать список')
  copyBtn.title = t('Текст для заказчика: какие шрифты прислать')
  // Шрифты Microsoft заказчику не называем: они ставятся с Windows и Office.
  const customerFonts = fonts.filter((f) => !isMicrosoftFont(f))
  copyBtn.hidden = customerFonts.length === 0
  copyBtn.addEventListener('click', () => {
    const msg = t('В презентации «{name}» не хватает шрифтов: {fonts}. Пришлите, пожалуйста, файлы этих шрифтов (.ttf или .otf).', {
      name: baseName(path),
      fonts: customerFonts.join(', '),
    })
    void navigator.clipboard.writeText(msg)
    copyBtn.textContent = t('Скопировано')
  })
  const addBtn = document.createElement('button')
  addBtn.textContent = t('Добавить шрифты…')
  addBtn.hidden = true
  void window.api.fonts.info().then((i) => { addBtn.hidden = !i.supported }).catch(() => undefined)
  const close = document.createElement('button')
  close.textContent = t('Закрыть')
  const row = document.createElement('div')
  row.className = 'fp-row'
  row.append(copyBtn, addBtn, rebuild, close)
  pop.append(title, ...(fonts.length > 0 ? [list] : []), hint, row)
  document.body.append(pop)

  const r = anchor.getBoundingClientRect()
  pop.style.left = `${Math.min(r.left, window.innerWidth - pop.offsetWidth - 12)}px`
  pop.style.top = `${Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 12)}px`

  const dismiss = (): void => {
    pop.remove()
    document.removeEventListener('mousedown', onOutside, true)
    document.removeEventListener('keydown', onKey, true)
  }
  const onOutside = (e: MouseEvent): void => {
    if (!pop.contains(e.target as Node)) dismiss()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') dismiss()
  }
  document.addEventListener('mousedown', onOutside, true)
  document.addEventListener('keydown', onKey, true)
  close.addEventListener('click', dismiss)
  const runRebuild = async (): Promise<void> => {
    addBtn.disabled = true
    rebuild.disabled = true
    rebuild.textContent = t('Пересобираю…')
    dismiss()
    await rebuildPresentation(path)
  }
  rebuild.addEventListener('click', () => void runRebuild())
  addBtn.addEventListener('click', async () => {
    addBtn.disabled = true
    const res = await addFontsFromDialog()
    if (res === 'added') {
      // macOS замечает новые файлы шрифтов не мгновенно.
      await new Promise((r) => window.setTimeout(r, 1200))
      await runRebuild()
    } else {
      addBtn.disabled = false
    }
  })
}

/**
 * Выбрать папку или файлы шрифтов и скопировать их в папку шрифтов пользователя.
 * 'added' — что-то скопировано, 'none' — отмена или нечего добавлять.
 */
async function addFontsFromDialog(): Promise<'added' | 'none'> {
  const res = await window.api.fonts.add()
  if (res.cancelled) return 'none'
  if (!res.ok) {
    showBanner(t('Ошибка: {error}', { error: res.error ?? '' }), 8000)
    return 'none'
  }
  if (!res.found) {
    showBanner(t('В выбранном нет файлов шрифтов (.ttf, .otf, .ttc, .otc)'), 6000)
    return 'none'
  }
  if (res.failed && res.failed.length > 0) {
    showBanner(t('Не приняты системой: {fonts}', { fonts: fontListText(res.failed) }), 8000)
  }
  if (!res.added) {
    if (!res.failed?.length) showBanner(t('Эти шрифты уже стоят в папке шрифтов, ничего не копирую'), 6000)
    return 'none'
  }
  return 'added'
}

/** Пути PPTX, о подмене шрифтов в которых оператору уже сказали баннером. */
const fontWarned = new Set<string>()

/**
 * Подмена шрифтов в PPTX: на карточке плейлиста значок ⚠ с названиями, а при
 * завершении фоновой подготовки файла с проблемой — баннер. Узнать об этом надо на
 * подготовке, а не когда слайд с уехавшим текстом уже в зале.
 */
function updateFontNotice(state: AppState): void {
  if (!isOperator) return
  for (const entry of state.playlist) {
    const badge = playlistNodes.get(entry.id)?.querySelector<HTMLElement>('.kind-badge')
    if (!badge || entry.kind !== 'pptx') continue
    const fonts = state.fontIssues[entry.filePath]
    badge.textContent = fonts ? 'PPTX ⚠' : 'PPTX'
    const node = playlistNodes.get(entry.id)!
    // Healthy badges behave like the card. Font tools remain in its context menu.
    badge.onclick = fonts?.length ? (e): void => {
      e.stopPropagation()
      showFontPopup(badge, entry.filePath)
    } : null
    badge.style.cursor = fonts?.length ? 'pointer' : ''
    badge.title = fonts?.length ? t('Шрифты: добавить, пересобрать') : ''

  }
  for (const path of [...fontWarned]) if (!state.fontIssues[path]) fontWarned.delete(path)
  for (const [path, fonts] of Object.entries(state.fontIssues)) {
    if (fontWarned.has(path)) continue
    fontWarned.add(path)
    showBanner(t('⚠ {name}: нет шрифтов {fonts}. Слайды могут выглядеть иначе', { name: baseName(path), fonts: fontListText(fonts) }), 12000)
  }
}

/**
 * Плашка «файлы не найдены» над плейлистом: появляется только когда есть
 * пропавшие материалы, и даёт починить их все разом (шаг 3) — по одному через
 * «Указать файл…» на карточках чинить десять записей никто не станет.
 */
function updateMissingNotice(state: AppState): void {
  const notice = document.getElementById('missing-notice')
  const title = document.getElementById('missing-notice-title')
  if (!notice || !title) return
  const count = state.missingIds.length
  notice.classList.toggle('hidden', count === 0)
  if (count > 0) title.textContent = t('Не найдено файлов: {n} из {total}', { n: count, total: state.playlist.length })
}

// ── Монитор выхода под эфиром: живой снимок окна суфлёра (или зала) ───────
let monitorsShownPrev: boolean | null = null

// Суфлёр в приоритете (таймер/заметки/сообщение — главное, что мониторим):
// в solo это скрытое окно суфлёра (преднастройка без второго экрана),
// в 2-экранной раскладке суфлёра нет — показываем зал.
function activeMonitorRole(layout: Layout): 'speaker' | 'audience' {
  return layout === 'presenter-audience' ? 'audience' : 'speaker'
}

let lastTimerPosition: TimerPosition | null = null

// Два полноэкранных состояния таймера различаются только вспышкой на нуле;
// вёрстка, перерисовка суфлёра и подсветка кнопки смотрят на них одинаково.
function isFullTimer(pos: TimerPosition): boolean {
  return pos === 'full' || pos === 'full-noflash'
}

function updateOutputMonitors(state: AppState): void {
  if (!outputMonitors) return
  const mon = activeMonitorRole(state.layout)
  const show = state.outputMonitorsEnabled
  outputMonitors.classList.toggle('hidden', !show)
  document.querySelector('.grid')?.classList.toggle('with-monitors', show)
  $('monitor-speaker').classList.toggle('hidden', mon !== 'speaker')
  $('monitor-audience').classList.toggle('hidden', mon !== 'audience')
  if (monitorsShownPrev !== null && monitorsShownPrev !== show) {
    // Высота панели эфира изменилась — перерисовать оба деска чётко
    lastRenderedSlide = -1
    renderCurrent().catch(() => undefined)
    previewLastRenderedSlide = -1
    renderPreview().catch(() => undefined)
  }
  monitorsShownPrev = show
}

function applyProjectTransfer(state: AppState): void {
  const status = state.projectTransfer
  const row = document.getElementById('project-transfer')!
  row.classList.toggle('hidden', !status)
  if (!status) return
  row.dataset.phase = status.phase
  const text = document.getElementById('project-transfer-text')!
  const progress = document.getElementById('project-transfer-progress') as HTMLProgressElement
  const reveal = document.getElementById('project-transfer-reveal')!
  reveal.classList.toggle('hidden', status.phase !== 'done')
  progress.classList.toggle('hidden', status.phase === 'done' || status.phase === 'error')
  if (status.total) { progress.max = status.total; progress.value = status.completed }
  else progress.removeAttribute('value')
  const count = `${status.completed}/${status.total}`
  const phase = status.phase === 'copying' ? t('Копирую')
    : status.phase === 'preparing' ? t('Готовлю презентацию') : t('Проверяю')
  text.textContent = status.phase === 'choosing' ? t('Выбери папку для сборки проекта')
    : status.phase === 'done' ? t('Проект готов и проверен: {file}', { file: baseName(status.path ?? '') })
    : status.phase === 'error' ? t('Не удалось собрать: {error}', { error: status.error ?? '' })
    : `${phase} ${count}: ${status.file}`
  row.title = status.path ?? text.textContent
}

const preparationProgress = new PreparationProgress()
function applyState(state: AppState): void {
  const nextKey = `${state.fileKind}:${state.pdfSha1}:${state.currentSlide + 1}`
  if (nextKey !== nextGifKey) { nextGifKey = nextKey; nextGifs.clear() }
  if (isOperator) {
    const progress = preparationProgress.update(state.preparations)
    const label = $('preparation-progress')
    label.classList.toggle('hidden', !progress)
    label.textContent = progress ? t('Готово {ready} из {total}', progress) : ''
    const outputButton = $<HTMLButtonElement>('audience-output-toggle')
    const outputOn = state.layout !== 'solo' && state.audienceOutputEnabled
    outputButton.textContent = outputOn ? t('Зал вкл') : t('Зал выкл')
    outputButton.setAttribute('aria-pressed', String(outputOn))
    outputButton.classList.toggle('on', outputOn)
    outputButton.disabled = state.layout === 'solo'
    outputButton.title = outputOn ? t('Скрыть окно зала. На экране будет рабочий стол.') : t('Показать окно зала')
    const requested = state.testScreen.manual || state.testScreen.automatic
    const button = $('test-screen-toggle') as HTMLButtonElement
    button.textContent = requested ? t('Убрать тестовый экран') : t('Показать тестовый экран')
    button.setAttribute('aria-pressed', String(requested))
    const active = $('test-screen-active')
    active.classList.toggle('hidden', !requested)
    active.textContent = state.blackout ? t('Тестовый экран · скрыт blackout') : t('Тестовый экран · убрать')
    active.classList.toggle('test-screen-showing', testScreenVisible(state))

  }
  if (isOperator) {
    const list = state.listIndex >= 0 ? state.playlist.find(e => e.id === state.currentPlaylistId) : undefined
    const position = slidePosition(state)
    const total = list?.items?.length ?? position.total
    const current = list ? state.listPos + 1 : state.currentSlide
    const canNavigate = Boolean(state.pdfPath) && (Boolean(list) || state.fileKind === 'pdf' || state.fileKind === 'pptx')
    $('program-nav-current').textContent = canNavigate && total > 0 ? `${list ? current : position.label} / ${total}` : '— / —'
    $('program-nav-remaining').textContent = canNavigate && total > 0 ? t('(осталось {n})', { n: (list ? Math.max(0, total - current) : position.remaining) }) : ''
    $<HTMLButtonElement>('program-prev').disabled = !canNavigate || (!list && current <= 1)
    // Keep Next available on a last slide: it may start an embedded clip or
    // advance the playlist when the operator has enabled auto-advance.
    $<HTMLButtonElement>('program-next').disabled = !canNavigate
  }
  if (isOperator) applyProjectTransfer(state)
  // Номера на карточках плейлиста — только при внешнем управлении: по ним
  // настраивают кнопки «запись N» на Stream Deck (CSS-счётчик, style.css).
  if (isOperator) document.body.classList.toggle('remote-on', state.remote.enabled)
  if (state.pdfPath) {
    slidePlaceholder.classList.add('hidden')
    pdfName.textContent =
      state.fileKind === 'live' ? liveDisplayName(state.pdfPath) : baseName(state.pdfPath)
    if (state.fileKind === 'live') {
      // Листать нечего — вместо счётчика слайдов показываем, что в эфире вход.
      slideRemaining.classList.remove('warn', 'ending', 'big'); slideCounter.classList.remove('video')
      slideCounter.textContent = t('Захват')
      slideRemaining.textContent = ''
    } else if (state.listIndex >= 0) {
      // Список в эфире: важно не «слайд 1 из 1» текущего файла, а место в пачке.
      const list = state.playlist.find((e) => e.id === state.currentPlaylistId)
      const total = list?.items?.length ?? 0
      slideRemaining.classList.remove('warn', 'ending', 'big'); slideCounter.classList.remove('video')
      slideCounter.textContent = t('Список {n} из {total}', { n: state.listPos + 1, total: total || '—' })
      slideRemaining.textContent = state.fileKind === 'video' ? t('ролик') : t('фото')
    } else if (state.fileKind === 'video') {
      updateVideoHeader(state)
    } else {
      slideRemaining.classList.remove('warn', 'ending', 'big'); slideCounter.classList.remove('video')
      slideCounter.textContent = t('Слайд {n} из {total}', { n: slidePosition(state).label, total: slidePosition(state).total || '—' })
      const remaining = slidePosition(state).remaining
      slideRemaining.textContent = state.totalSlides > 0 ? t('(осталось {n})', { n: remaining }) : ''
    }
  } else {
    slidePlaceholder.classList.remove('hidden')
    pdfName.textContent = ''
    slideRemaining.classList.remove('warn', 'ending', 'big'); slideCounter.classList.remove('video')
    slideCounter.textContent = t('Слайд — из —')
    slideRemaining.textContent = ''
    currentCanvas.classList.add('hidden')
    currentImage.classList.add('hidden')
    currentImage.removeAttribute('src')
    currentVideo.classList.add('hidden')
    videoError.classList.add('hidden')
    nextCanvas.classList.add('hidden')
    nextEmpty.classList.add('hidden')
  }

  updateVideoUI(state)

  timerToggle.textContent = state.timer.running ? '⏸' : '▶'
  blackoutToggle.style.background = state.blackout ? 'var(--danger)' : ''
  blackoutToggle.title = state.blackout ? t('Вернуть текущий материал на экран зала')
    : t('Показать заставку или чёрный экран в зале')
  blackoutToggle.setAttribute('aria-label', blackoutToggle.title)
  blackoutToggle.setAttribute('aria-pressed', String(state.blackout))

  const editingDuration =
    document.activeElement === durationInput || document.activeElement === durationSecInput
  if (durationInput && durationSecInput && !editingDuration) {
    durationInput.value = String(Math.floor(state.timer.durationMs / 60000))
    durationSecInput.value = String(Math.floor((state.timer.durationMs % 60000) / 1000))
  }
  if (modeSelect && modeSelect.value !== state.timerMode) {
    modeSelect.value = state.timerMode
  }
  if (role === 'operator') {
    const reflectToggle = (id: string, value: boolean): void => {
      const el = document.getElementById(id) as HTMLInputElement | null
      if (el && el.checked !== value) el.checked = value
    }
    reflectToggle('timer-tick-toggle', state.audienceTimer.tickEnabled)
    reflectToggle('timer-gong-toggle', state.audienceTimer.gongEnabled)
    reflectToggle('timer-loop-toggle', state.audienceTimer.loop)
    reflectToggle('clicker-global-toggle', state.clickerGlobal)
    renderGlobalClicker(state.clickerGlobal)
    reflectToggle('clicker-arrows-toggle', state.clickerGlobalArrows)
    $<HTMLSelectElement>('clicker-arrow-axis').value = state.clickerArrowAxis
    document.querySelectorAll<HTMLButtonElement>('button.adjust').forEach((btn, i) => {
      const delta = state.timerAdjustments[i]
      btn.dataset.delta = String(delta)
      btn.textContent = `${delta > 0 ? '+' : '−'}${Math.abs(delta)}`
      btn.title = delta < 0 ? t('Убавить минуты. Правый клик — своё значение')
        : t('Добавить минуты. Правый клик — своё значение')
    })
    document.querySelectorAll<HTMLButtonElement>('button.preset').forEach((btn, i) => {
      const min = state.timerPresets[i]
      btn.title = t('Задать время таймера. Правый клик — своё значение')
      if (typeof min === 'number' && btn.dataset.min !== String(min)) {
        btn.dataset.min = String(min)
        btn.textContent = String(min)
      }
    })
  }
  // Вход и выход из «только таймера» прячет/показывает слайд без ресайза окна —
  // перерисовать вручную, иначе суфлёр вернётся к пустому канвасу.
  if (
    role === 'speaker' &&
    lastTimerPosition !== null &&
    isFullTimer(lastTimerPosition) !== isFullTimer(state.timerPosition)
  ) {
    lastRenderedSlide = -1
    renderCurrent().catch(() => undefined)
  }
  lastTimerPosition = state.timerPosition
  document.body.dataset.timerPosition = state.timerPosition
  document.documentElement.style.setProperty(
    '--notes-font-size',
    `${state.notesFontSize}px`,
  )
  document.documentElement.style.setProperty(
    '--timer-scale',
    String(state.timerScale),
  )
  document.documentElement.style.setProperty('--timer-x', String(state.timerFree.x))
  document.documentElement.style.setProperty('--timer-y', String(state.timerFree.y))
  applyPrompterVars(state)
  const notesFontValueEl = document.getElementById('notes-font-value')
  if (notesFontValueEl) notesFontValueEl.textContent = String(state.notesFontSize)
  const scaleValueEl = document.getElementById('timer-scale-value')
  if (scaleValueEl) scaleValueEl.textContent = `${Math.round(state.timerScale * 100)}%`
  const scaleInput = document.getElementById('timer-scale-input') as HTMLInputElement | null
  if (scaleInput && document.activeElement !== scaleInput) scaleInput.value = String(Math.round(state.timerScale * 100))
  if (role === 'operator') {
    document
      .querySelectorAll<HTMLButtonElement>('button.position-btn')
      .forEach((btn) => {
        const full = btn.dataset.pos === 'full' && isFullTimer(state.timerPosition)
        btn.classList.toggle('active', full || btn.dataset.pos === state.timerPosition)
        // Зелёная = «то же самое, но без вспышки на нуле».
        btn.classList.toggle('noflash', full && state.timerPosition === 'full-noflash')
      })
  }

  const noteText = state.notes[state.currentSlide] ?? ''
  if (role === 'operator') {
    if (document.activeElement !== notesInput) notesInput.value = noteText
  } else {
    notesReadonly.textContent = noteText
  }

  if (playlistCompactToggle && playlistCompactToggle.checked !== state.playlistCompact) {
    playlistCompactToggle.checked = state.playlistCompact
    playlistList?.classList.toggle('compact', state.playlistCompact)
  }
  if (playlistAutoAdvanceToggle && playlistAutoAdvanceToggle.checked !== state.autoAdvance) {
    playlistAutoAdvanceToggle.checked = state.autoAdvance
  }

  renderPlaylist(state)
  // Открытый редактор списка должен показывать актуальный порядок и то, какой
  // элемент сейчас в эфире.
  if (listEditingId) renderListItems()
  updateSpeakerMessage(state)
  updateNextSpeaker(state)
  if (isOperator && !settingsModal.classList.contains('hidden')) renderPrompterMock(state)
  refreshKeyVisualPreview(state).catch(() => undefined)

  if (isOperator) {
    document.body.dataset.theme = state.uiTheme
    const startupMode = document.getElementById('startup-mode') as HTMLSelectElement | null
    const autosave = document.getElementById('project-autosave') as HTMLButtonElement | null
    const testScreenAuto = document.getElementById('startup-test-screen') as HTMLInputElement | null
    if (startupMode) startupMode.value = state.startup.mode
    const autosaveActive = state.startup.autosaveMinutes > 0
    if (autosave) autosave.setAttribute('aria-pressed', String(autosaveActive))
    document.querySelectorAll<HTMLButtonElement>('[data-autosave-minutes]').forEach(button => {
      button.disabled = !autosaveActive
      button.setAttribute('aria-pressed', String(autosaveActive && Number(button.dataset.autosaveMinutes) === state.startup.autosaveMinutes))
    })
    if (testScreenAuto) testScreenAuto.checked = state.startup.autoTestScreen
    updateOutputMonitors(state)
  }
}

async function projectNew(): Promise<void> {
  const state = getState()
  if (state.playlist.length > 0 || state.keyVisualPath) {
    const ok = window.confirm(t('Очистить текущий плейлист и начать новый проект?'))
    if (!ok) return
  }
  await window.api.project.create()
  showBanner(t('Новый проект'), 2000)
  // Re-enable "Последний" so the user can go back to the previous session
  if (role === 'operator') {
    window.api.session.hasLast().then((has) => {
      $<HTMLButtonElement>('btn-last').disabled = !has
    }).catch(() => undefined)
  }
}

async function projectOpen(): Promise<void> {
  const res = await window.api.project.open()
  if (res.ok && res.path) {
    // Пропавшие материалы — важнее факта открытия: держим баннер дольше и
    // говорим прямо, сколько из скольких. Сами записи подсвечены красным.
    if (res.missing) {
      showBanner(
        t('⚠ Не найдено файлов: {n} из {total}. Записи отмечены красным — нажми «Указать файл…»', { n: res.missing, total: res.total ?? '—' }),
        12000,
      )
    } else {
      showBanner(t('Открыт: {name}', { name: baseName(res.path) }), 3000)
    }
  } else if (!res.ok && res.error) {
    showBanner(t('Ошибка: {error}', { error: res.error }), 6000)
  }
}

/**
 * «Собрать проект в папку» (шаг 4): копирует все материалы рядом с проектом.
 * На выходе самодостаточная папка под флешку — откроется на любой машине,
 * потому что пути внутри проекта станут относительными.
 */
async function projectConsolidate(): Promise<void> {
  const res = await window.api.project.consolidate()
  if (res.cancelled) return hideBanner()
  if (!res.ok) {
    showBanner(t('Не удалось собрать: {error}', { error: res.error ?? t('неизвестная ошибка') }), 8000)
    return
  }
  showBanner(t('Проект готов и проверен: {file}', { file: baseName(res.path ?? '') }), 20000)
}

async function projectSave(saveAs: boolean = false): Promise<void> {
  const res = await window.api.project.save(saveAs)
  if (res.ok && res.path) {
    showBanner(t('Сохранено: {name}', { name: baseName(res.path) }), 3000)
  } else if (!res.ok && res.error) {
    showBanner(t('Ошибка сохранения: {error}', { error: res.error }), 6000)
  }
}

const takeFade = new TakeFade(currentCanvas.parentElement!, () => [
  ...(currentImageUnder ? [currentImageUnder] : []), currentCanvas, currentImage, currentVideo, programVideoCanvas(currentVideo), currentLive, mediaOverlay, programVideoCanvas(mediaOverlay), videoForeground.layer, slideInteractive.layer, slideVisitedLinks.layer, ...slideGifs.elements(),
], retainPresenterVideo)

function retainPresenterVideo(video: HTMLVideoElement): HTMLVideoElement | null {
  if (video !== currentVideo && video !== mediaOverlay) return null
  const replacement = video.cloneNode(false) as HTMLVideoElement
  replacement.removeAttribute('src')
  releaseProgramVideo(video)
  programVideoCanvas(video).remove()
  video.replaceWith(replacement)
  video.removeAttribute('id')
  if (video === currentVideo) {
    currentVideo = replacement
    prevFilePath = null
    lastSinkId = undefined
  } else {
    mediaOverlay = replacement
    overlaySrc = null
    overlaySlide = -1
    overlaySinkId = undefined
  }
  bindPresenterVideo(replacement)
  return video
}

const dxvProgram = new DxvPlayback(currentCanvas, 'program', () => getState().video, {
  duration: sec => { if (isOperator) reportVideoDuration('program', sec) },
  ended: () => { if (isOperator) reportVideoEnded('program') },
  frame: () => videoError.classList.add('hidden'),
  error: () => { if (isOperator) videoError.classList.remove('hidden') },
})

function bindPresenterVideo(video: HTMLVideoElement): void {
  const active = (): boolean => video === currentVideo || video === mediaOverlay
  rejectAudioOnlyVideo(
    video,
    () => { if (active()) void window.api.video.pause() },
    () => video === currentVideo && isAudioFile(getState().pdfPath),
  )
  video.addEventListener('error', () => {
    if (!video.getAttribute('src')) return
    if (video === currentVideo && getState().fileKind === 'video') {
      window.api.diag.log('error', 'Program video failed', mediaErrorInfo(video))
      video.classList.add('hidden')
      if (isOperator) videoError.classList.remove('hidden')
      const s = getState()
      void dxvProgram.open(s.pdfPath, s.pdfSha1)
    } else if (video === mediaOverlay) {
      window.api.diag.log('error', 'Slide video failed', mediaErrorInfo(video))
      overlayFailedSrc = overlaySrc
      unloadMediaOverlay()
      if (isOperator) videoError.classList.remove('hidden')
    }
  })
  if (!isOperator) return
  const current = (): boolean => programClockOwner() &&
    ((video === currentVideo && getState().fileKind === 'video') || (video === mediaOverlay && overlayIsCurrent()))
  video.addEventListener('loadedmetadata', () => {
    if (current() && Number.isFinite(video.duration) && video.duration > 0) reportVideoDuration('program', video.duration, video.currentSrc)
  })
  video.addEventListener('ended', () => {
    if (current() && video.ended) reportVideoEnded('program', video.currentSrc)
  })
}

function programFrameReady(): boolean {
  const s = getState()
  if (s.fileKind === 'video') return dxvProgram.ready || programVideoReady(currentVideo)
  if (s.fileKind === 'live') return currentLive.readyState >= 2
  if (s.fileKind === 'image' || s.fileKind === 'html') return currentImage.complete && currentImage.naturalWidth > 0
  if (!docLoaded || slidePaint.pending || lastRenderedSlide !== s.currentSlide) return false
  if (!slideGifs.ready() || s.slideMedia.some(media => media.slide === s.currentSlide && media.interactive) && !slideInteractive.settled() ||
    visitedLinkCrops(s, s.currentSlide).length > 0 && !slideVisitedLinks.settled()) return false
  const media = slideMediaAt(s.fileKind, s.slideMedia, s.currentSlide)
  if (!media || !s.pdfSha1) return true
  const expected = slideVideoSrc('program', media.file, s.pdfSha1)
  return overlayFailedSrc === expected || (overlaySlide === s.currentSlide &&
    !mediaOverlay.classList.contains('slide-video-wait-foreground') &&
    overlayFrameReady(expected, overlaySrc, overlayFailedSrc, programVideoReady(mediaOverlay) ? 2 : 0, false))
}

let prevFilePath: string | null = null
let prevSlide = 0

async function handleStateChange(state: AppState, patch: Partial<AppState> | null): Promise<void> {
  if (isOperator && patch?.playlist) renderClickerPresentations()
  if (isOperator && patch?.recoveryStartup === false) showBanner(t('Последняя сессия восстановлена'), 5000)
  if (isOperator && patch?.autosaveError) showBanner(t('Автосохранение не удалось: {error}', { error: patch.autosaveError }), 12000)
  if (patch && Object.hasOwn(patch, 'takeTransition')) {
    takeFade.begin(patch.takeTransition ?? null, Boolean(state.preview.sha1 && state.preview.sha1 === state.pdfSha1) || state.preview.path === prevFilePath)
  } else if (!state.pdfPath || (patch && Object.hasOwn(patch, 'currentSlide'))) {
    takeFade.cancel()
  }
  applyState(state)
  applyProgramLive(state)
  applyPreviewLive(state)
  if (isOperator) attachMeters(state)

  if (isOperator) handlePreviewChange(state).catch(() => undefined)

  if (!state.pdfPath) {
    if (prevFilePath !== null) {
      // New/restoration can clear the deck. Hiding the element alone leaves its
      // decoder and audio running, and the same path would never reload later.
      prevFilePath = null
      prevSlide = 0
      ++programLoadGeneration
      docLoaded = false
      clearDocument()
      takeFade.clearNative()
      lastRenderedSlide = -1
      programHtml.clear()
      disposeCurrentImage()
      unloadCurrentVideo()
    }
  } else if (shouldReloadProgramDocument(prevFilePath, state, patch)) {
    prevFilePath = state.pdfPath
    // Slide numbers belong to this document. Keeping the previous document's
    // number can suppress navigation back to that number in the new one.
    prevSlide = state.currentSlide
    lastRenderedSlide = -1
    await loadCurrentFile()
  } else if (state.fileKind === 'video') {
    dxvProgram.sync(state.video)
    currentVideo.muted = shouldMute(state, role)
    if (state.audioOutputId !== lastSinkId) {
      lastSinkId = state.audioOutputId
      applySinkId(currentVideo, state.audioOutputId)
    }
    const known = role === 'operator'
      ? knownElementDuration(currentVideo, videoSrc(state.pdfSha1 ?? '', 'program'), state.video.durationSec)
      : null
    if (known !== null) reportVideoDuration('program', known, currentVideo.currentSrc)
    syncVideoElement(currentVideo, state.video)
  } else if (state.currentSlide !== prevSlide || patch === null) {
    prevSlide = state.currentSlide
    await renderCurrent()
  }

  updateMediaOverlay(getState())
  if (patch && (Object.hasOwn(patch, 'takeTransition') || Object.hasOwn(patch, 'pdfPath'))) {
    void takeFade.reveal(state.takeTransition, programFrameReady).then(() => updateMediaOverlay(getState()))
  }
}

async function openPdf(): Promise<void> {
  // Open stages into the off-air preview deck; Take (Tab/Enter) promotes it to air.
  const res = await window.api.preview.openDialog()
  if (res.needsLibreOffice) showLoModal()
  else if (!res.ok && !res.cancelled) showBanner(t('Не удалось открыть: {error}', { error: res.error }))
  if (res.ok && res.sha1Mismatch) showBanner(t('Заметки в sidecar-файле относятся к другому PDF. Перезаписать их.'))
  if (res.ok) {
    const key = takeKeyLabel()
    showBanner(key ? t('Загружено в превью — {key}, чтобы выдать в эфир', { key }) : t('Загружено в превью'), 4000)
  }
}

function showHelpModal(): void {
  openSettings('hotkeys')
}

function isHelpOpen(): boolean {
  const modal = document.getElementById('help-modal')
  return !!modal && !modal.classList.contains('hidden')
}

function hideHelpModal(): void {
  document.getElementById('help-modal')?.classList.add('hidden')
}

// ── Отчёт о проблеме (Help → Сообщить о проблеме…, main/diag.ts) ────────────

let reportMaterialToken: string | undefined

function renderReportMaterials(selection: import('../../shared/types').ReportMaterials): void {
  reportMaterialToken = selection.files.length ? selection.token : undefined
  const include = $<HTMLInputElement>('report-materials-include')
  include.disabled = !selection.files.length
  include.checked = !!selection.files.length
  $('report-materials-list').replaceChildren()
  selection.files.forEach((file, index) => {
    const item = document.createElement('li')
    const name = document.createElement('span')
    name.textContent = `${file.name} (${(file.bytes / 1000000).toFixed(2)} ${t('МБ')})`
    const remove = document.createElement('button')
    remove.textContent = '✕'
    remove.title = t('Удалить из отчёта')
    remove.setAttribute('aria-label', `${t('Удалить из отчёта')}: ${file.name}`)
    remove.addEventListener('click', async () => {
      const save = $<HTMLButtonElement>('report-save')
      const choose = $<HTMLButtonElement>('report-materials-choose')
      save.disabled = choose.disabled = true
      $('report-materials-list').querySelectorAll('button').forEach(button => { button.disabled = true })
      try {
        const next = await window.api.diag.removeMaterial(selection.token, index)
        renderReportMaterials(next)
      } catch (error) { $('report-materials-size').textContent = String(error) }
      finally {
        save.disabled = choose.disabled = false
        $('report-materials-list').querySelectorAll('button').forEach(button => { button.disabled = false })
      }
    })
    item.append(name, remove)
    $('report-materials-list').append(item)
  })
  $('report-materials-size').textContent = selection.files.length ? t('Размер материалов: {size} МБ', { size: (selection.bytes / 1000000).toFixed(2) }) : ''
}

async function chooseReportMaterials(): Promise<void> {
  const choose = $<HTMLButtonElement>('report-materials-choose')
  const save = $<HTMLButtonElement>('report-save')
  const include = $<HTMLInputElement>('report-materials-include')
  choose.disabled = true
  save.disabled = true
  include.checked = false
  include.disabled = true
  reportMaterialToken = undefined
  $('report-materials-list').replaceChildren()
  $('report-materials-size').textContent = ''
  try {
    const result = await window.api.diag.chooseMaterials()
    if (result.error) { $('report-materials-size').textContent = result.error; return }
    if (!result.selection?.files.length) return
    renderReportMaterials(result.selection)
  } catch (error) { $('report-materials-size').textContent = String(error) }
  finally { choose.disabled = false; save.disabled = false }
}

async function openReportModal(): Promise<void> {
  const modal = document.getElementById('report-modal')
  if (!modal) return
  reportMaterialToken = undefined
  $<HTMLInputElement>('report-materials-include').checked = false
  $<HTMLInputElement>('report-materials-include').disabled = true
  $('report-materials-list').replaceChildren()
  $('report-materials-size').textContent = ''
  const result = $('report-result')
  result.classList.add('hidden')
  result.textContent = ''
  $('report-reveal').classList.add('hidden')
  $('report-support').classList.add('hidden')
  $('report-save').classList.remove('hidden')
  $<HTMLButtonElement>('report-save').disabled = false

  const markersEl = $('report-markers')
  const info = await window.api.diag.info().catch(() => null)
  const markerSelect = $<HTMLSelectElement>('report-recovery-marker')
  markerSelect.replaceChildren(new Option(t('Состояние при сборке отчёта'), ''))
  for (const marker of info?.markers ?? []) markerSelect.append(new Option(`#${marker.n} ${marker.at}`, String(marker.n)))
  markerSelect.value = info?.markers.length ? String(info.markers.at(-1)!.n) : ''
  if (info && info.markers.length) {
    markersEl.textContent = t('⚑ Отмеченные моменты: {list} — они есть в журнале, опиши, что было в эти моменты.', { list: info.markers.map((m) => `#${m.n} ${m.at}`).join(', ') })
    markersEl.classList.remove('hidden')
  } else {
    markersEl.classList.add('hidden')
  }
  modal.classList.remove('hidden')
  $<HTMLTextAreaElement>('report-comment').focus()
}

function hideReportModal(): void {
  document.getElementById('report-modal')?.classList.add('hidden')
}

async function saveReport(): Promise<void> {
  const btn = $<HTMLButtonElement>('report-save')
  const result = $('report-result')
  btn.disabled = true
  result.className = 'report-result'
  result.textContent = t('Собираю отчёт…')
  result.classList.remove('hidden')
  const choose = $<HTMLButtonElement>('report-materials-choose')
  const include = $<HTMLInputElement>('report-materials-include')
  choose.disabled = true
  $('report-materials-list').querySelectorAll('button').forEach(button => { button.disabled = true })
  include.disabled = true
  const token = include.checked ? reportMaterialToken : undefined
  const selectedMarker = $<HTMLSelectElement>('report-recovery-marker').value
  const res = await window.api.diag.buildReport($<HTMLTextAreaElement>('report-comment').value, token, selectedMarker ? Number(selectedMarker) : 0)
    .catch((error) => ({ ok: false as const, error: String(error) }))
  choose.disabled = false
  $('report-materials-list').querySelectorAll('button').forEach(button => { button.disabled = false })
  include.disabled = !reportMaterialToken
  btn.disabled = false
  if (res.ok) {
    result.classList.add('ok')
    result.textContent = t('Сохранено на рабочий стол: {name}. Пришли этот файл в Telegram: @CueDeckSupport_Bot.', { name: baseName(res.path) })
    const reveal = $<HTMLButtonElement>('report-reveal')
    reveal.classList.remove('hidden')
    reveal.onclick = () => window.api.diag.showInFolder(res.path)
    // Отчёт готов: главная кнопка теперь «в бот» — человек сразу попадает в чат и кидает туда zip.
    btn.classList.add('hidden')
    $('report-support').classList.remove('hidden')
  } else {
    result.classList.add('err')
    result.textContent = t('Не удалось собрать отчёт: {error}', { error: res.error })
  }
}

/**
 * Команда установки зависит от платформы. Раньше здесь жёстко висела
 * macOS-строка с `brew`, и на Windows оператор копировал её в PowerShell
 * и получал «brew не распознано» (баг, найден Азатом 2026-08-02).
 */
function installCommandFor(platform: string): { label: string; cmd: string } | null {
  if (platform === 'darwin') {
    return { label: t('Если Homebrew уже установлен (терминал)'), cmd: 'brew install --cask libreoffice' }
  }
  if (platform === 'win32') {
    return {
      label: t('Вариант 2 — через winget (PowerShell)'),
      cmd: 'winget install --id TheDocumentFoundation.LibreOffice',
    }
  }
  return null
}

function showLoModal(): void {
  const modal = document.getElementById('lo-modal')
  const cmd = installCommandFor(window.api.platform)
  const cmdEl = document.getElementById('lo-cmd')
  const labelEl = document.getElementById('lo-option-label')
  const block = document.getElementById('lo-command-option')
  const pickHint = modal?.querySelector<HTMLElement>('[data-i18n-html="loPickHint"]')
  if (pickHint && window.api.platform === 'darwin') {
    pickHint.textContent = t('Если LibreOffice уже установлен, выбери LibreOffice.app в папке «Программы» или там, куда ты его перенёс.')
  }
  if (cmd && cmdEl && labelEl) {
    cmdEl.textContent = cmd.cmd
    labelEl.textContent = cmd.label
    labelEl.classList.remove('hidden')
    block?.classList.remove('hidden')
  } else {
    // Незнакомая платформа — показываем только кнопку скачивания.
    labelEl?.classList.add('hidden')
    block?.classList.add('hidden')
  }
  document.getElementById('lo-paths')?.classList.add('hidden')
  modal?.classList.remove('hidden')
}

/**
 * Указать LibreOffice вручную. Сканирование стандартных папок не спасает тех,
 * кто ставит программы не на системный диск — а таких хватает.
 */
async function pickLibreOffice(): Promise<void> {
  const res = await window.api.soffice.pick()
  if (!res.ok) {
    // Отмену диалога от неверного файла не отличаем — баннер нейтральный.
    showBanner(t('LibreOffice по этому пути не найден. Нужен soffice.com или soffice.exe из папки program'), 7000)
    return
  }
  sofficePresentCache = true
  document.getElementById('libreoffice-notice')?.classList.add('hidden')
  hideLoModal()
  showBanner(t('LibreOffice подключён: {path}', { path: res.path }), 5000)
}

/** «Проверить снова» после установки — без перезапуска приложения. */
async function recheckLibreOffice(): Promise<void> {
  const found = await window.api.soffice.recheck()
  sofficePresentCache = found
  document.getElementById('libreoffice-notice')?.classList.toggle('hidden', found)
  if (found) {
    hideLoModal()
    showBanner(t('LibreOffice найден — PPTX теперь откроются'), 4000)
    return
  }
  // Не нашли — показываем, где именно искали: чаще всего LibreOffice просто
  // установлен в нестандартную папку.
  const paths = await window.api.soffice.paths()
  const el = document.getElementById('lo-paths')
  if (el) {
    el.textContent = t('Не нашли. Искали здесь: {paths} — а также по PATH.', { paths: paths.join(' · ') })
    el.classList.remove('hidden')
  }
}

function hideLoModal(): void {
  const modal = document.getElementById('lo-modal')
  modal?.classList.add('hidden')
}

// Таймер один на баннер: без него длинный баннер («Ищу файлы…») гасился бы
// таймаутом предыдущего, короткого.
let bannerTimer: number | null = null

function showBanner(text: string, ms: number = 4000): void {
  banner.textContent = text
  banner.classList.remove('hidden')
  if (bannerTimer) window.clearTimeout(bannerTimer)
  bannerTimer = window.setTimeout(() => banner.classList.add('hidden'), ms)
}

function hideBanner(): void {
  if (bannerTimer) window.clearTimeout(bannerTimer)
  banner.classList.add('hidden')
}

// ── Custom hotkeys (operator) ──────────────────────────────────────────────
// Remappable single-key actions, persisted per-window in localStorage. The legacy
// hardware/clicker keys (PageUp/PageDown/Period) and modifier combos (Shift+T,
// Shift/Ctrl+digits) stay handled by the switch below and are NOT remappable.
// Любое действие можно выключить (крестик в настройках): в localStorage пишется
// пустая строка. У кликеров бывают кнопки, которые шлют Tab/Enter, — спикер
// не должен случайно выдавать превью в эфир.
interface HotkeyAction { id: string; label: string; def: string }
const HOTKEY_ACTIONS: HotkeyAction[] = [
  { id: 'take', label: t('ЭФИР / take (превью → эфир)'), def: 'Tab' },
  { id: 'mobileClickerToggle', label: t('Мобильный кликер: вкл / выкл'), def: 'KeyC' },
  { id: 'takeAlt', label: t('ЭФИР: вторая клавиша'), def: 'Enter' },
  { id: 'programNext', label: t('Эфир: следующий слайд'), def: 'ArrowRight' },
  { id: 'programPrev', label: t('Эфир: предыдущий слайд'), def: 'ArrowLeft' },
  { id: 'playlistPrev', label: t('Плейлист: предыдущий материал в превью'), def: '' },
  ...(dxvEnabled ? [{ id: 'dxvOverlay', label: t('Поверх эфира: включить или снять'), def: '' }] : []),
  { id: 'playlistNext', label: t('Плейлист: следующий материал в превью'), def: '' },
  { id: 'previewNext', label: t('Превью: следующий слайд'), def: 'BracketRight' },
  { id: 'previewPrev', label: t('Превью: предыдущий слайд'), def: 'BracketLeft' },
  { id: 'videoPlay', label: t('Видео: play / pause'), def: 'Space' },
  { id: 'mute', label: t('Эфир: звук вкл / выкл'), def: 'KeyM' },
  { id: 'timerToggle', label: t('Таймер суфлёра: старт / пауза'), def: 'KeyT' },
  { id: 'timerReset', label: t('Таймер суфлёра: сброс'), def: 'KeyR' },
  { id: 'speakerTimerStart', label: t('Таймер суфлёра: старт'), def: '' },
  { id: 'speakerTimerStop', label: t('Таймер суфлёра: стоп'), def: '' },
  { id: 'audienceTimerStart', label: t('Таймер зала: старт'), def: '' },
  { id: 'audienceTimerStop', label: t('Таймер зала: стоп'), def: '' },
  { id: 'audienceTimerReset', label: t('Таймер зала: сброс'), def: '' },
  { id: 'blackout', label: 'Blackout', def: 'KeyB' },
  { id: 'audienceOutput', label: t('Зал: вкл / выкл'), def: '' },
]
let hotkeyMap: Record<string, string> = {}
let codeToAction: Record<string, string> = {}

function readHotkeyOverrides(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem('cuedeck.hotkeys') || '{}') } catch { return {} }
}
function loadHotkeys(): void {
  const overrides = readHotkeyOverrides()
  hotkeyMap = {}
  codeToAction = {}
  // Сначала то, что пользователь назначил сам, потом умолчания — и только на
  // свободные клавиши: у кого Enter раньше был отдан другому действию, тот его
  // и сохранит, а новая строка «ЭФИР: вторая клавиша» встанет выключенной.
  for (const a of HOTKEY_ACTIONS) {
    if (!(a.id in overrides)) continue
    const code = overrides[a.id]
    hotkeyMap[a.id] = code
    if (code) codeToAction[code] = a.id
  }
  for (const a of HOTKEY_ACTIONS) {
    if (a.id in overrides) continue
    const code = codeToAction[a.def] ? '' : a.def
    hotkeyMap[a.id] = code
    if (code) codeToAction[code] = a.id
  }
  updateTakeHints()
}
/** Первая включённая клавиша ЭФИРа — для подсказок; '' если обе выключены. */
function takeKeyLabel(): string {
  const code = hotkeyMap.take || hotkeyMap.takeAlt
  return code ? keyLabel(code) : ''
}
function updateTakeHints(): void {
  const btn = document.getElementById('take-btn')
  if (!btn) return
  const key = takeKeyLabel()
  btn.title = key ? t('Выдать превью в эфир ({key})', { key }) : t('Выдать превью в эфир')
}
function saveHotkey(actionId: string, code: string): void {
  const o = readHotkeyOverrides()
  // Клавиша занята другим действием → отдаём ему нашу прежнюю (swap),
  // чтобы никогда не было двух действий на одной клавише.
  const prevCode = hotkeyMap[actionId]
  if (code) {
    for (const a of HOTKEY_ACTIONS) {
      if (a.id !== actionId && hotkeyMap[a.id] === code) o[a.id] = prevCode
    }
  }
  o[actionId] = code
  try { localStorage.setItem('cuedeck.hotkeys', JSON.stringify(o)) } catch { /* ignore */ }
  loadHotkeys()
}
function resetHotkeys(): void {
  try { localStorage.removeItem('cuedeck.hotkeys') } catch { /* ignore */ }
  loadHotkeys()
}
function keyLabel(code: string): string {
  const map: Record<string, string> = {
    Space: 'Space', Tab: 'Tab', Enter: 'Enter', Escape: 'Esc',
    ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓',
    BracketLeft: '[', BracketRight: ']', Period: '.', Comma: ',', Slash: '/',
    PageUp: 'PgUp', PageDown: 'PgDn',
  }
  if (map[code]) return map[code]
  return code.replace(/^Key/, '').replace(/^Digit/, '')
}
function dispatchHotkey(action: string): void {
  const state = getState()
  // Space управляет только видео; M глушит весь эфир, включая звук PPTX.
  // Стрелки остаются листанием даже при видео на слайде.
  const hasVideo = programHasVideo(state)
  switch (action) {
    case 'take':
    case 'takeAlt':
      takePreview()
      break
    case 'dxvOverlay': void toggleDxvOverlay(); break
    case 'playlistPrev': void stepPlaylistPreview(-1); break
    case 'playlistNext': void stepPlaylistPreview(1); break
    // Keyboard/clicker navigation cannot start or seek standalone videos.
    case 'mobileClickerToggle':
      void window.api.mobileClicker.status().then(s => window.api.mobileClicker.setEnabled(!s.enabled)).then(renderMobileClicker).catch(e => showBanner(String(e))); break
    case 'programNext': window.api.clicker.next(); break
    case 'programPrev': window.api.clicker.prev(); break
    case 'previewNext': window.api.preview.next(); break
    case 'previewPrev': window.api.preview.prev(); break
    case 'videoPlay': hasVideo ? window.api.video.toggle() : window.api.nav.next(); break
    case 'mute': window.api.video.toggleMuted(); break
    case 'speakerTimerStart': window.api.timer.start(); break
    case 'speakerTimerStop': window.api.timer.pause(); break
    case 'audienceTimerStart': window.api.audienceTimer.start(); break
    case 'audienceTimerStop': window.api.audienceTimer.pause(); break
    case 'audienceTimerReset': window.api.audienceTimer.reset(); break
    case 'timerToggle': toggleTimer(); break
    case 'timerReset': window.api.timer.reset(); break
    case 'blackout': window.api.blackout.toggle(); break
    case 'audienceOutput': toggleAudienceOutput(); break
  }
}

function toggleAudienceOutput(): void {
  const state = getState()
  if (state.layout === 'solo') return
  void window.api.audienceOutput.setEnabled(!state.audienceOutputEnabled)
    .catch(err => showBanner(String(err.message)))
}

let capturingHotkey: { actionId: string; btn: HTMLButtonElement } | null = null
let capturingMidi: string | null = null
let midiCaptureTimeout: number | undefined
const midiPlaylistPrefix = 'playlist-air:'
const midiOverlayPrefix = 'playlist-overlay:'

function isMidiPlaylistAction(action: string): boolean {
  return action.startsWith(midiPlaylistPrefix) || action.startsWith(midiOverlayPrefix)
}

async function toggleDxvOverlay(entryId?: string): Promise<void> {
  if (!dxvEnabled) return
  try {
    if (!await window.api.preview.toggleDxvOverlay(entryId)) {
      showBanner(t('Для наложения нужен DXV-ролик'))
    }
  } catch (error) {
    folderError(error)
  }
}
const volumeAction = { id: 'audioPlayerVolume', label: t('Громкость аудиоплеера') }
const midiHotkeysStorageKey = 'cuedeck.midiHotkeys'
const midiHotkeys = new Map<string, MidiButton>()

function loadMidiHotkeys(): void {
  midiHotkeys.clear()
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(midiHotkeysStorageKey) ?? '{}')
    if (!saved || typeof saved !== 'object') return
    const used = new Set<string>()
    const ids = [volumeAction.id, ...HOTKEY_ACTIONS.map(action => action.id), ...Object.keys(saved).filter(isMidiPlaylistAction)]
    for (const id of ids) {
      const button = readMidiButton((saved as Record<string, unknown>)[id])
      if (!button) continue
      const key = midiButtonKey(button)
      if (used.has(key)) continue
      used.add(key)
      midiHotkeys.set(id, button)
    }
  } catch { /* a bad local setting does not affect keyboard or MIDI input */ }
}

function saveMidiHotkey(action: string, button: MidiButton | null): void {
  const next = new Map(midiHotkeys)
  if (button) {
    const key = midiButtonKey(button)
    for (const [id, old] of next) if (midiButtonKey(old) === key) next.delete(id)
    next.set(action, button)
  } else {
    next.delete(action)
  }
  localStorage.setItem(midiHotkeysStorageKey, JSON.stringify(Object.fromEntries(next)))
  loadMidiHotkeys()
}

function midiHotkeyLabel(button: MidiButton): string {
  return `${button.kind === 'cc' ? 'CC' : t('Нота')} ${button.number} · CH ${button.channel + 1}`
}

async function startMidiCapture(action: string): Promise<void> {
  cancelHotkeyCapture()
  capturingMidi = action
  if (isMidiPlaylistAction(action)) {
    showBanner(t('Нажми кнопку MIDI для этого материала. Esc — отмена.'), 15_000)
    midiCaptureTimeout = window.setTimeout(cancelHotkeyCapture, 15_000)
  } else {
    renderHotkeysSection()
  }
  try {
    await initializeMidi()
    if (capturingMidi !== action) return
    if (![...midiAccess!.inputs.values()].some(input => input.state === 'connected' && midiEnabled.includes(input.name ?? ''))) {
      cancelHotkeyCapture()
      renderHotkeysSection()
      showBanner(t('Сначала отметь подключённый вход в настройках MIDI.'))
    }
  } catch (error) {
    if (capturingMidi !== action) return
    cancelHotkeyCapture()
    renderHotkeysSection()
    showBanner(t('Нет доступа к MIDI: {error}', { error: String(error) }))
  }
}
function renderHotkeysSection(): void {
  const list = $('hotkeys-list')
  list.innerHTML = ''
  for (const a of [...HOTKEY_ACTIONS, volumeAction]) {
    const fader = a.id === volumeAction.id
    const row = document.createElement('div')
    row.className = 'hk-row'
    const lbl = document.createElement('span')
    lbl.className = 'hk-label'
    lbl.textContent = a.label
    const code = hotkeyMap[a.id]
    const key = document.createElement('button')
    key.className = 'hk-key'
    key.dataset.keyboardAction = a.id
    key.classList.toggle('off', !code)
    key.textContent = code ? keyLabel(code) : t('выкл')
    key.addEventListener('click', () => {
      cancelHotkeyCapture()
      renderHotkeysSection()
      const current = list.querySelector<HTMLButtonElement>(`[data-keyboard-action="${a.id}"]`)!
      capturingHotkey = { actionId: a.id, btn: current }
      current.textContent = t('Нажми клавишу… (Esc — отмена)')
      current.classList.add('capturing')
      current.focus()
    })
    const off = document.createElement('button')
    off.className = 'hk-off'
    off.textContent = '✕'
    off.title = t('Выключить клавишу')
    off.disabled = !code
    off.addEventListener('click', () => {
      cancelHotkeyCapture()
      saveHotkey(a.id, '')
      renderHotkeysSection()
    })
    const assigned = midiHotkeys.get(a.id)
    const midi = document.createElement('button')
    midi.className = 'hk-key hk-midi'
    midi.dataset.midiAction = a.id
    midi.classList.toggle('capturing', capturingMidi === a.id)
    midi.classList.toggle('off', !assigned && capturingMidi !== a.id)
    const prompt = fader ? t('Подвигайте фейдер MIDI…') : t('Нажми кнопку MIDI…')
    midi.textContent = capturingMidi === a.id ? prompt : assigned ? midiHotkeyLabel(assigned) : 'MIDI'
    midi.title = assigned ? `${assigned.port} · ${midiHotkeyLabel(assigned)}` : fader ? t('Назначить фейдер MIDI (CC)') : t('Назначить кнопку MIDI')
    midi.setAttribute('aria-label', `${a.label}: ${midi.title}`)
    midi.addEventListener('click', () => void startMidiCapture(a.id))
    const midiOff = document.createElement('button')
    midiOff.className = 'hk-off'
    midiOff.textContent = '✕'
    midiOff.title = t('Снять назначение MIDI')
    midiOff.disabled = !assigned
    midiOff.addEventListener('click', () => {
      cancelHotkeyCapture()
      try { saveMidiHotkey(a.id, null) } catch (error) { folderError(error) }
      renderHotkeysSection()
    })
    row.append(lbl)
    if (!fader) row.append(key, off)
    row.append(midi, midiOff)
    list.appendChild(row)
  }
}
/** Ушли из раздела / закрыли настройки — перехват клавиши отменяется. */
function cancelHotkeyCapture(): void {
  capturingHotkey?.btn.classList.remove('capturing')
  capturingHotkey = null
  capturingMidi = null
  window.clearTimeout(midiCaptureTimeout)
  midiCaptureTimeout = undefined
}

// Клавиши глушим только когда пользователь реально печатает (текст/число),
// а не когда фокус случайно остался на галке/кнопке после клика мышкой —
// иначе кликер умирает после любой манипуляции в зоне таймера/плейлиста.
function isTypingTarget(t: EventTarget | null): boolean {
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true
  if (t instanceof HTMLInputElement)
    return ['text', 'number', 'search', 'password', 'email', 'url'].includes(t.type)
  return false
}

function focusedFrameDeck(): VideoDeck | null {
  const el = document.activeElement
  if (!(el instanceof Element)) return null
  const scope = el.closest<HTMLElement>('[data-frame-player]')
  if (scope?.dataset.framePlayer === 'program') return 'program'
  if (scope?.dataset.framePlayer === 'preview') return 'preview'
  return null
}

let frameStepsInFlight = 0
let frameStepWarningShown = false

function frameStepIdentity(deck: VideoDeck, state = getState()): FrameStepIdentity {
  return deck === 'preview'
    ? { entryId: state.preview.playlistId, path: state.preview.path, sha1: state.preview.sha1 }
    : { entryId: state.currentPlaylistId, path: state.pdfPath, sha1: state.pdfSha1 }
}

async function stepFrameInDeck(deck: VideoDeck, direction: -1 | 1, identity: FrameStepIdentity): Promise<void> {
  try {
    const result = await window.api.video.stepFrame(deck, direction, identity)
    const broken = result.reason === 'unavailable' || result.reason === 'failed' ||
      result.reason === 'timeout' || result.reason === 'too-large'
    if (!result.ok && broken && !frameStepWarningShown) {
      frameStepWarningShown = true
      showBanner(t('Покадровый шаг недоступен: встроенный ffprobe не запустился'), 9000)
    } else if (!result.ok && result.reason === 'no-video') {
      showBanner(t('Покадровый шаг недоступен: кодек не дал кадры'), 9000)
    } else if (!result.ok && result.reason === 'no-frame') {
      showBanner(t('Покадровый шаг не удался: соседний кадр не найден'), 6000)
    }
  } catch (error) {
    showBanner(String(error), 6000)
  }
}

/**
 * Capture the identity at keypress. Main serialises the actual steps, so a
 * burst still advances frame-by-frame; old arrows carry the old entry/path and
 * are discarded if the operator switches cards before they run.
 */
function enqueueFrameStep(deck: VideoDeck, direction: -1 | 1): void {
  if (frameStepsInFlight >= 8) return
  frameStepsInFlight++
  const identity = frameStepIdentity(deck)
  void stepFrameInDeck(deck, direction, identity).finally(() => { frameStepsInFlight-- })
}

/** Click a player stage to make its arrow keys step frames; outside focus clears. */
function setupFramePlayerFocus(): void {
  document.querySelectorAll<HTMLElement>('[data-frame-player]').forEach((section) => {
    section.addEventListener('pointerdown', (event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('input, select, textarea, button, a, [contenteditable="true"]')) return
      section.focus({ preventScroll: true })
    })
  })
  window.addEventListener('pointerdown', (event) => {
    const target = event.target
    if (target instanceof Element && target.closest('[data-frame-player]')) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('[data-frame-player]')) active.blur()
  }, true)
}

function setupKeyboard(): void {
  if (role !== 'operator') return
  loadHotkeys()

  // Клик по кнопке/галке/слайдеру не должен оставлять на ней фокус: Space бы
  // «нажимал» её заново вместо действия кликера. Текстовые поля не трогаем.
  window.addEventListener('click', () => {
    const el = document.activeElement
    if (!(el instanceof HTMLElement) || el === document.body) return
    // Native selects and editable fields must keep focus inside player stages too.
    // Moving focus on the opening click immediately dismisses the select popup.
    if (isTypingTarget(el) || el.closest('[data-html-deck-input]')) return
    const player = el.closest<HTMLElement>('[data-frame-player]')
    if (player) {
      // Controls/timeline must not keep the button focused (Space would press it
      // again), but the player surface itself becomes the frame-step focus.
      if (el !== player) player.focus({ preventScroll: true })
      return
    }
    if (!el.closest('.modal')) el.blur()
  })

  // Frame stepping owns Left/Right only while a player surface has focus. The
  // capture listener stops the event before the clicker/slide hotkey map below.
  window.addEventListener('keydown', (event) => {
    if (capturingHotkey || !settingsModal.classList.contains('hidden') || isTypingTarget(event.target)) return
    const state = getState()
    const deck = resolveFrameStepDeck({
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      focusedDeck: focusedFrameDeck(),
      // PPTX slide video has no per-entry range/timestamp scope here; arrows
      // must keep their usual slide/clicker meaning there.
      hasProgramVideo: state.fileKind === 'video',
      hasPreviewVideo: state.preview.kind === 'video',
    })
    if (deck) {
      event.preventDefault()
      event.stopPropagation()
      enqueueFrameStep(deck, event.code === 'ArrowRight' ? 1 : -1)
      return
    }

    if (event.repeat) return
    const rangeAction = resolveRangeActionForKey({
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      focusedDeck: focusedFrameDeck(),
      hasProgramVideo: state.fileKind === 'video',
      hasPreviewVideo: state.preview.kind === 'video',
    })
    if (!rangeAction) return
    event.preventDefault()
    event.stopPropagation()
    void setTimelineRange(rangeAction.deck, rangeAction.edge)
  }, true)

  window.addEventListener('keydown', (e) => {
    // ⚑ Маркер в журнале — Ctrl/Cmd+Shift+M по физической клавише (e.code), чтобы
    // срабатывало и на русской раскладке; работает даже из текстового поля.
    // Пункт меню с тем же акселератором может сработать параллельно — дубль
    // глушит main (diag.ts markMoment).
    if (isOperator && e.code === 'KeyM' && (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey) {
      e.preventDefault()
      void window.api.diag.mark()
      return
    }
    if (!settingsModal.classList.contains('hidden') || isTypingTarget(e.target)) return
    // Пока окно оператора в фокусе, main освобождает глобальные стрелки для
    // полей ввода. Вне полей кликер по-прежнему листает эфир даже при своей
    // переназначенной карте локальных горячих клавиш.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey &&
        getState().clickerGlobal && getState().clickerGlobalArrows) {
      const next = getState().clickerArrowAxis === 'vertical' ? 'ArrowDown' : 'ArrowRight'
      const prev = getState().clickerArrowAxis === 'vertical' ? 'ArrowUp' : 'ArrowLeft'
      if (e.code === next || e.code === prev) {
        e.preventDefault()
        if (e.code === next) window.api.clicker.next()
        else window.api.clicker.prev()
        return
      }
    }
    // Remappable actions fire on a bare keypress (no modifiers); modifier combos
    // below (Shift+T, Shift/Ctrl+digits) and clicker keys fall through to the switch.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const action = codeToAction[e.code]
      if (action) {
        e.preventDefault()
        dispatchHotkey(action)
        return
      }
    }
    // e.code — физическая позиция клавиши, не зависит от языка раскладки.
    // Одиночные клавиши обрабатывает карта хоткеев выше — в switch только
    // непереназначаемое: кликерные клавиши (PageDown/PageUp/Period — их шлют
    // Logitech R400 и т.п.) и комбинации с модификаторами.
    // Дублировать коды дефолтов карты здесь нельзя: иначе переназначенная
    // клавиша продолжит срабатывать по-старому.
    switch (e.code) {
      case 'PageDown':
        e.preventDefault()
        window.api.clicker.next()
        break
      case 'PageUp':
        e.preventDefault()
        window.api.clicker.prev()
        break
      case 'Period':
        e.preventDefault()
        window.api.blackout.toggle()
        break
      case 'KeyT':
        if (e.shiftKey) {
          e.preventDefault()
          window.api.timer.reset()
        }
        break
      case 'Digit1':
      case 'Digit3':
      case 'Digit5': {
        const min = e.code === 'Digit1' ? 1 : e.code === 'Digit3' ? 3 : 5
        if (e.shiftKey) {
          e.preventDefault()
          window.api.timer.adjust(min * 60_000)
        } else if (e.ctrlKey) {
          e.preventDefault()
          window.api.timer.adjust(-min * 60_000)
        }
        break
      }
      case 'Slash':
        if (e.shiftKey) { // Shift+/ = ?
          e.preventDefault()
          showHelpModal()
        }
        break
    }
  })
}

// Drag & drop files from Finder/Explorer into the playlist (1.3). Listens on
// the whole operator window; internal playlist reorder drags carry no Files
// type and pass through untouched.
function setupFileDrop(): void {
  if (!isOperator) return
  const playlistEl = document.querySelector<HTMLElement>('.playlist')
  const clearDropFeedback = (): void => {
    playlistEl?.classList.remove('file-drop')
    playlistEl?.querySelectorAll('.drop-target').forEach(node => node.classList.remove('drop-target'))
  }
  const isFileDrag = (e: DragEvent): boolean => Boolean(e.dataTransfer?.types.includes('Files'))
  const positionAt = (e: DragEvent): PlaylistInsertPosition | undefined => {
    const target = e.target instanceof Element ? e.target : null
    if (!target || !playlistEl?.contains(target)) return undefined
    const zone = target.closest<HTMLElement>('.playlist-insertion-drop')
    if (zone) return { beforeId: zone.dataset.beforeId || null, folderId: zone.dataset.folderId || null }
    const folder = target.closest<HTMLElement>('.playlist-folder')
    if (folder?.dataset.folderId) {
      const folderId = folder.dataset.folderId
      return { beforeId: getState().playlist.find((entry) => entry.folderId === folderId)?.id ?? null, folderId }
    }
    const item = target.closest<HTMLElement>('.playlist-item')
    if (item?.dataset.id) {
      const entries = getState().playlist
      const index = entries.findIndex((entry) => entry.id === item.dataset.id)
      if (index >= 0) {
        const rect = item.getBoundingClientRect()
        const below = e.clientY >= rect.top + rect.height / 2
        return { beforeId: below ? entries[index + 1]?.id ?? null : entries[index].id,
          folderId: entries[index].folderId ?? null }
      }
    }
    if (target.closest('.playlist-list, .playlist-empty')) return { beforeId: null, folderId: null }
    return undefined
  }

  window.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    playlistEl?.classList.add('file-drop')
  })
  window.addEventListener('dragleave', (e) => {
    // relatedTarget null → курсор покинул окно
    if (e.relatedTarget === null) clearDropFeedback()
  })
  window.addEventListener('dragend', clearDropFeedback)
  window.addEventListener('drop', (e) => {
    clearDropFeedback()
    if (!isFileDrag(e)) return
    e.preventDefault()
    const files = Array.from(e.dataTransfer?.files ?? [])
    const paths = files.map((f) => window.api.files.pathFor(f)).filter(Boolean)
    if (paths.length === 0) return
    const position = positionAt(e)
    window.api.playlist.addPaths(paths, position).then((added) => {
      if (added.length > 0) {
        showBanner(t('В плейлист добавлено: {n}', { n: added.length }), 3000)
      } else {
        showBanner(t('Формат не поддерживается (PDF / PPTX / видео / изображения)'), 5000)
      }
    })
  })
}

function toggleTimer(): void {
  const t = getState().timer
  if (t.running) window.api.timer.pause()
  else window.api.timer.start()
}

// Resolve the displayed source slide/step to an internal PDF page.
function wireGotoInput(input: HTMLInputElement, goto: (slide: number) => void): void {
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      const n = pageForSlideLabel(input.value, getState().preview)
      if (n !== null) goto(n)
      input.value = ''
      input.blur()
    } else if (e.key === 'Escape') {
      input.value = ''
      input.blur()
    }
  })
}

function setupOperatorControls(): void {
  if (role !== 'operator') return
  const mobileAction = (action: () => Promise<unknown>) => { void action().catch(e => showBanner(clickerErrorMessage(e))) }
  const connectCloudpub = (choose = false): void => mobileAction(async () => {
    $('mobile-clicker-cloud-status').textContent = t('Подключение CLOUDPUB…')
    const result = await (choose ? window.api.mobileClicker.chooseCloudpub() : window.api.mobileClicker.connectCloudpub())
    renderMobileClicker(result)
  })
  $('mobile-clicker-cloud-auto').addEventListener('click', () => connectCloudpub())
  $('mobile-clicker-cloud-choose').addEventListener('click', () => connectCloudpub(true))
  $('mobile-clicker-online').addEventListener('change', () => {
    if ($<HTMLInputElement>('mobile-clicker-online').checked) connectCloudpub()
    else mobileAction(async () => renderMobileClicker(await window.api.mobileClicker.configure(false, $<HTMLInputElement>('mobile-clicker-public').value.trim())))
  })
  $('mobile-clicker-pause').addEventListener('click', () => mobileAction(async () => {
    const status = await window.api.mobileClicker.status()
    renderMobileClicker(await window.api.mobileClicker.setEnabled(!status.enabled))
  }))
  $('mobile-clicker-cloud-save').addEventListener('click', () => mobileAction(async () => {
    renderMobileClicker(await window.api.mobileClicker.configure($<HTMLInputElement>('mobile-clicker-online').checked, $<HTMLInputElement>('mobile-clicker-public').value.trim()))
  }))
  $('mobile-clicker-all').addEventListener('change', () => {
    renderClickerPresentations()
  })
  $('mobile-clicker-guest-apply').addEventListener('click', () => mobileAction(async () => {
    const open = $<HTMLInputElement>('mobile-clicker-guest-open').checked
    const ids = open ? selectedClickerPresentations() : null
    if (ids !== undefined) renderMobileClicker(await window.api.mobileClicker.setGuestAccess(open, ids))
  }))
  $('mobile-clicker-refresh').addEventListener('click', () => mobileAction(async () => renderMobileClicker(await window.api.mobileClicker.status())))
  $('mobile-clicker-create').addEventListener('click', () => mobileAction(async () => {
    const ids = selectedClickerPresentations()
    if (ids === undefined) return
    const status = await window.api.mobileClicker.createGrant($<HTMLInputElement>('mobile-clicker-name').value, ids)
    renderMobileClicker(status)
    const grant = status.grants?.at(-1)
    if (grant) await showClickerInvitation(grant.id)
  }))
  $('mobile-clicker-reset').addEventListener('click', () => { void window.api.mobileClicker.resetLink().then(s => { $('mobile-clicker-invite').classList.add('hidden'); renderMobileClicker(s) }).catch(e => showBanner(String(e))) })
  const refreshClickerIndicator = (): void => {
    if (document.hidden) return
    void window.api.mobileClicker.status().then(status => {
      renderMobileClickerIndicator(status.enabled)
      renderClickerConnections(status)
      renderCloudpubConnection(status)
    }).catch(() => renderMobileClickerIndicator(false))
  }
  refreshClickerIndicator()
  window.setInterval(refreshClickerIndicator, 1000)
  const mobileEnabled = $<HTMLInputElement>('mobile-clicker-enabled')
  mobileEnabled.addEventListener('change', async () => {
    mobileEnabled.disabled = true
    try { renderMobileClicker(await window.api.mobileClicker.setEnabled(mobileEnabled.checked)) }
    catch (error) { showBanner(String(error)) }
    finally { mobileEnabled.disabled = false }
  })
  $<HTMLSelectElement>('mobile-clicker-host').addEventListener('change', async () => {
    const index = $<HTMLSelectElement>('mobile-clicker-host').selectedIndex
    const status = await window.api.mobileClicker.status()
    $<HTMLInputElement>('mobile-clicker-url').value = status.urls[index] ?? ''
    const qr = await window.api.mobileClicker.qr(index)
    const image = $<HTMLImageElement>('mobile-clicker-qr')
    if (qr) image.src = qr; else image.removeAttribute('src')
  })
  // Prev/№/Next из футера убраны (Б-5): эфиром рулят кликер и клавиши,
  // точечный переход по номеру остался в навигации превью.
  wireGotoInput($<HTMLInputElement>('preview-goto-input'), (n) => window.api.preview.goto(n))
  timerToggle.addEventListener('click', toggleTimer)
  timerReset.addEventListener('click', () => window.api.timer.reset())
  blackoutToggle.addEventListener('click', () => window.api.blackout.toggle())
  $('settings-btn').addEventListener('click', () => openSettings())
  $('program-prev').addEventListener('click', () => window.api.nav.prev())
  $('program-next').addEventListener('click', () => window.api.nav.next())

  // Duration inputs (мин + сек) — debounced, коммитим сумму обоих полей
  let durDebounce: number | null = null
  const scheduleDurationCommit = (): void => {
    if (durDebounce) window.clearTimeout(durDebounce)
    durDebounce = window.setTimeout(() => {
      const minutes = Math.max(0, Math.floor(Number(durationInput!.value) || 0))
      const seconds = Math.max(0, Math.min(59, Math.floor(Number(durationSecInput!.value) || 0)))
      window.api.timer.setDuration(minutes * 60_000 + seconds * 1000)
    }, 400)
  }
  durationInput!.addEventListener('input', scheduleDurationCommit)
  durationSecInput!.addEventListener('input', scheduleDurationCommit)

  // Presets (минуты; ПКМ по кнопке — своё значение)
  document.querySelectorAll<HTMLButtonElement>('button.preset').forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      const min = Number(btn.dataset.min ?? 0)
      window.api.timer.setDuration(min * 60_000)
    })
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      startTimerPresetEdit(btn, idx)
    })
  })

  // ПКМ по пресету таймера: кнопка на время превращается в числовое поле.
  // Enter/клик мимо — сохранить, Esc — отмена; мусор и пустоту не сохраняем.
  function startTimerPresetEdit(btn: HTMLButtonElement, idx: number): void {
    const input = document.createElement('input')
    input.type = 'number'
    input.className = 'preset-edit'
    input.min = '1'
    input.max = '999'
    input.value = btn.dataset.min ?? ''
    btn.style.display = 'none'
    btn.after(input)
    input.focus()
    input.select()
    let finished = false
    const done = (commit: boolean): void => {
      if (finished) return
      finished = true
      const val = Math.floor(Number(input.value))
      input.remove()
      btn.style.display = ''
      if (
        commit &&
        Number.isFinite(val) &&
        val >= 1 &&
        val <= 999 &&
        val !== Number(btn.dataset.min)
      ) {
        const presets = [...getState().timerPresets]
        presets[idx] = val
        void window.api.timer.setPresets(presets)
      }
    }
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') done(true)
      else if (e.key === 'Escape') done(false)
    })
    input.addEventListener('blur', () => done(true))
  }

  // Adjustments
  document.querySelectorAll<HTMLButtonElement>('button.adjust').forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      const delta = Number(btn.dataset.delta ?? 0)
      window.api.timer.adjust(delta * 60_000)
    })
    btn.addEventListener('contextmenu', (event) => {
      event.preventDefault()
      const input = document.createElement('input')
      input.type = 'number'
      input.className = 'preset-edit'
      input.min = '1'; input.max = '999'
      const sign = idx < 2 ? '−' : '+'
      const editor = document.createElement('label')
      editor.className = 'timer-adjust-editor'
      const signLabel = document.createElement('span')
      signLabel.textContent = sign
      input.setAttribute('aria-label', idx < 2 ? t('Убавить минут') : t('Добавить минут'))
      editor.append(signLabel, input)
      input.value = String(Math.abs(Number(btn.dataset.delta)))
      btn.hidden = true
      btn.after(editor)
      input.focus(); input.select()
      let finished = false
      const done = (save: boolean): void => {
        if (finished) return
        finished = true
        const magnitude = Math.floor(Number(input.value))
        editor.remove(); btn.hidden = false
        if (save && magnitude >= 1 && magnitude <= 999) {
          const values = [...getState().timerAdjustments]
          values[idx] = magnitude * (idx < 2 ? -1 : 1)
          void window.api.timer.setAdjustments(values)
        }
      }
      input.onkeydown = (event) => {
        event.stopPropagation()
        if (event.key === 'Enter') done(true)
        if (event.key === 'Escape') done(false)
      }
      input.onblur = () => done(true)
    })
  })

  // Mode selector (countdown / stopwatch / clock)
  modeSelect!.addEventListener('change', () => {
    window.api.timer.setMode(modeSelect!.value as TimerMode)
    modeSelect!.blur() // вернуть клавиши кликеру (фокус на select их глушит)
  })

  // Timer sound cues (tick / gong отдельно) + цикличный режим
  const tickToggle = $<HTMLInputElement>('timer-tick-toggle')
  tickToggle.addEventListener('change', () => {
    void window.api.audienceTimer.configure({ tickEnabled: tickToggle.checked })
  })
  const gongToggle = $<HTMLInputElement>('timer-gong-toggle')
  gongToggle.addEventListener('change', () => {
    void window.api.audienceTimer.configure({ gongEnabled: gongToggle.checked })
  })
  const loopToggle = $<HTMLInputElement>('timer-loop-toggle')
  loopToggle.addEventListener('change', () => {
    void window.api.audienceTimer.configure({ loop: loopToggle.checked })
  })

  // Глобальный кликер: main отвечает, что реально включилось (регистрация
  // PgUp/PgDn может не пройти) — стейт-патч вернёт галку в фактическое положение.
  const clickerGlobalToggle = $<HTMLInputElement>('clicker-global-toggle')
  const globalButton = $<HTMLButtonElement>('global-clicker-toggle')
  const setGlobalClicker = async (wanted: boolean): Promise<void> => {
    clickerGlobalToggle.disabled = true; globalButton.disabled = true
    try {
      const actual = await window.api.clicker.setGlobal(wanted)
      clickerGlobalToggle.checked = actual; renderGlobalClicker(actual)
      if (wanted && !actual) { signalGlobalClickerError(); showBanner(t('Глобальный кликер не включился: PgUp/PgDn заняты другим приложением'), 8000) }
      else { globalButton.classList.remove('global-clicker-error'); globalButton.removeAttribute('title'); renderGlobalClicker(actual) }
    } catch (error) { signalGlobalClickerError(); renderGlobalClicker(getState().clickerGlobal); showBanner(String(error)) }
    finally { clickerGlobalToggle.disabled = false; globalButton.disabled = false }
  }
  clickerGlobalToggle.addEventListener('change', () => { void setGlobalClicker(clickerGlobalToggle.checked) })
  globalButton.addEventListener('click', () => { void setGlobalClicker(!getState().clickerGlobal) })
  const clickerArrowsToggle = $<HTMLInputElement>('clicker-arrows-toggle')
  clickerArrowsToggle.addEventListener('change', async () => {
    const wanted = clickerArrowsToggle.checked
    const actual = await window.api.clicker.setGlobalArrows(wanted)
    if (wanted && !actual && getState().clickerGlobal) {
      showBanner(t('Выбранные стрелки заняты другим приложением'), 8000)
    }
  })

  // Timer scale (speaker overlay size)
  const clickerArrowAxis = $<HTMLSelectElement>('clicker-arrow-axis')
  clickerArrowAxis.addEventListener('change', async () => {
    const axis = clickerArrowAxis.value === 'vertical' ? 'vertical' : 'horizontal'
    const wanted = getState().clickerGlobal && getState().clickerGlobalArrows
    clickerArrowAxis.disabled = true
    try {
      const actual = await window.api.clicker.setArrowAxis(axis)
      if (wanted && !actual) showBanner(t('Выбранные стрелки заняты другим приложением'), 8000)
    } catch {
      clickerArrowAxis.value = getState().clickerArrowAxis
      showBanner(t('Не удалось изменить клавиши кликера'))
    } finally { clickerArrowAxis.disabled = false }
  })

  $<HTMLInputElement>('timer-scale-input').addEventListener('input', (event) => {
    void window.api.timer.setScale(Number((event.target as HTMLInputElement).value) / 100)
  })

  // Position buttons (4 corners for speaker view)
  document.querySelectorAll<HTMLButtonElement>('button.position-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pos = btn.dataset.pos as TimerPosition | undefined
      if (!pos) return
      // ⛶ — не позиция, а тумблер: первое нажатие включает полный экран со
      // вспышкой (синяя), следующее гасит вспышку (зелёная), дальше по кругу.
      // Выход из режима — любой другой кнопкой группы.
      if (pos === 'full') {
        const cur = getState().timerPosition
        window.api.timer.setPosition(cur === 'full' ? 'full-noflash' : 'full')
        return
      }
      window.api.timer.setPosition(pos)
    })
  })

  // Notes font size
  const notesFontDown = $<HTMLButtonElement>('notes-font-down')
  const notesFontUp = $<HTMLButtonElement>('notes-font-up')
  notesFontDown.addEventListener('click', () => {
    window.api.note.setFontSize(getState().notesFontSize - 2)
  })
  notesFontUp.addEventListener('click', () => {
    window.api.note.setFontSize(getState().notesFontSize + 2)
  })

  // «+» с меню: разновидностей добавления больше, чем влезает кнопками в шапку.
  // Вне playlist: её overflow обрезает меню при узкой левой колонке.
  if (addMenu) document.body.appendChild(addMenu)
  playlistAddBtn!.addEventListener('click', (e) => {
    e.stopPropagation()
    addMenu?.classList.toggle('hidden')
    if (addMenu && !addMenu.classList.contains('hidden')) {
      const anchor = playlistAddBtn!.getBoundingClientRect()
      const menu = addMenu.getBoundingClientRect()
      const edge = 8
      addMenu.style.left = `${Math.max(edge, Math.min(anchor.right - menu.width, window.innerWidth - menu.width - edge))}px`
      addMenu.style.top = `${Math.max(edge, Math.min(anchor.bottom + 4, window.innerHeight - menu.height - edge))}px`
    }
  })
  addMenu?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-add]') as HTMLButtonElement | null
    if (!btn) return
    addMenu.classList.add('hidden')
    if (btn.dataset.add === 'files') window.api.playlist.add()
    else if (btn.dataset.add === 'folder') editPlaylistFolder()
    else if (btn.dataset.add === 'list') window.api.playlist.addList()
    else if (btn.dataset.add === 'window') openWindowModal()
    else if (btn.dataset.add === 'omt') openOmtInputModal()
    else openLiveModal().catch(() => showBanner(t('Не удалось получить список устройств')))
  })
  // Клик мимо меню закрывает его — обычное поведение выпадашки.
  document.addEventListener('click', () => addMenu?.classList.add('hidden'))
  window.addEventListener('resize', () => addMenu?.classList.add('hidden'))
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') addMenu?.classList.add('hidden')
  })

  // Режим вписывания правится прямо на шине — просьбу «заполните весь экран»
  // отрабатываем, не уходя в настройки и не снимая источник с эфира.
  currentLiveFit?.addEventListener('change', () => {
    const state = getState()
    const id = state.currentPlaylistId ?? state.playlist.find(entry => entry.filePath === state.pdfPath)?.id
    const liveFit = currentLiveFit.value as LiveFit
    if (id) void window.api.playlist.update(id, { liveFit })
    else void window.api.setStandaloneFit('program', liveFit)
  })
  previewLiveFit?.addEventListener('change', () => {
    const state = getState()
    const id = state.preview.playlistId ?? state.playlist.find(entry => entry.filePath === state.preview.path)?.id
    const liveFit = previewLiveFit.value as LiveFit
    if (id) void window.api.playlist.update(id, { liveFit })
    else void window.api.setStandaloneFit('preview', liveFit)
  })

  $('window-cancel').addEventListener('click', closeWindowModal)
  $('window-change').addEventListener('click', () => { stopWindowEditor(); void refreshWindowSources() })
  for (const edge of windowCropEdges) $(`window-crop-${edge}`).addEventListener('input', () => drawWindowEditor(edge))
  window.addEventListener('beforeunload', stopWindowEditor)
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('window-modal').classList.contains('hidden')) {
      event.preventDefault(); event.stopImmediatePropagation(); closeWindowModal()
    }
  }, true)
  import.meta.hot?.dispose(stopWindowEditor)
  $('window-refresh').addEventListener('click', () => { void refreshWindowSources() })
  $('window-fps').addEventListener('change', () => {
    const crop = Object.fromEntries(windowCropEdges.map(edge => [edge, Number($<HTMLInputElement>(`window-crop-${edge}`).value)])) as Record<typeof windowCropEdges[number], number>
    void startWindowEditor({ ...crop, unit: 'px' })
  })
  $('window-add').addEventListener('click', () => { void confirmWindowModal() })

  $('live-cancel').addEventListener('click', () => $('live-modal').classList.add('hidden'))
  initOmtInputUi()
  $('live-add').addEventListener('click', () => {
    confirmLiveModal().catch(() => showBanner(t('Не удалось добавить захват')))
  })

  // Compact toggle
  playlistCompactToggle!.addEventListener('change', () => {
    const v = playlistCompactToggle!.checked
    playlistList?.classList.toggle('compact', v)
    window.api.playlist.setCompact(v)
  })

  // Auto-advance toggle
  playlistAutoAdvanceToggle!.addEventListener('change', () => {
    window.api.playlist.setAutoAdvance(playlistAutoAdvanceToggle!.checked)
  })

  // LibreOffice notice + install modal
  document.getElementById('lo-install-btn')?.addEventListener('click', showLoModal)
  document.getElementById('lo-recheck-btn')?.addEventListener('click', () => {
    recheckLibreOffice().catch(() => showBanner(t('Не удалось проверить LibreOffice')))
  })
  document.getElementById('lo-pick-btn')?.addEventListener('click', () => {
    pickLibreOffice().catch(() => showBanner(t('Не удалось указать LibreOffice')))
  })
  document.getElementById('lo-modal-close')?.addEventListener('click', hideLoModal)
  document.getElementById('lo-download-btn')?.addEventListener('click', () => {
    window.api.external.open('https://www.libreoffice.org/download/download-libreoffice/')
  })
  document.getElementById('lo-copy-btn')?.addEventListener('click', (e) => {
    // Берём то, что реально показано: команда зависит от платформы.
    const cmd = document.getElementById('lo-cmd')?.textContent ?? ''
    navigator.clipboard.writeText(cmd).catch(() => undefined)
    const btn = e.currentTarget as HTMLButtonElement
    const prev = btn.textContent
    btn.textContent = '✓'
    window.setTimeout(() => { btn.textContent = prev }, 1500)
  })

  // Video transport
  videoPlayBtn!.addEventListener('click', () => window.api.video.toggle())
  videoRestartBtn!.addEventListener('click', () => window.api.video.seek(0))
  videoMuteBtn!.addEventListener('click', () => window.api.video.toggleMuted())
  // Live label while dragging; commit the seek only on release to avoid
  // flooding every window with intermediate positions.
  videoScrub!.addEventListener('pointerdown', () => { draggingScrub.program = true })
  videoScrub!.addEventListener('input', () => {
    draggingScrub.program = true
    paintScrubDrag('program', Number(videoScrub!.value))
  })
  videoScrub!.addEventListener('change', () => {
    draggingScrub.program = false
    window.api.video.seek(Number(videoScrub!.value))
  })
  videoScrub!.addEventListener('pointercancel', () => { draggingScrub.program = false })
  videoScrub!.addEventListener('blur', () => { draggingScrub.program = false })

  window.addEventListener('pointerup', () => {
    draggingScrub.program = false
    draggingScrub.preview = false
  }, true)
  window.addEventListener('pointercancel', () => {
    draggingScrub.program = false
    draggingScrub.preview = false
  }, true)

  for (const refs of [programTimeline, previewTimeline]) {
    refs.root?.addEventListener('contextmenu', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const deck = refs.root?.dataset.deck === 'preview' ? 'preview' : 'program'
      openTimelineMenu(deck, event.clientX, event.clientY)
    })
  }
  timelineMenu?.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-range-action]')
    if (!button || !timelineMenuDeck) return
    const deck = timelineMenuDeck
    const edge = button.dataset.rangeAction as VideoRangeEdge | undefined
    hideTimelineMenu()
    if (edge === 'in' || edge === 'out' || edge === 'reset') void setTimelineRange(deck, edge)
  })
  document.addEventListener('pointerdown', (event) => {
    const menu = timelineMenu
    if (!menu || menu.classList.contains('hidden')) return
    const target = event.target
    if (target instanceof Node && menu.contains(target)) return
    hideTimelineMenu()
  })
  window.addEventListener('blur', hideTimelineMenu)
  window.addEventListener('resize', hideTimelineMenu)
  document.addEventListener('scroll', hideTimelineMenu, true)
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !timelineMenu || timelineMenu.classList.contains('hidden')) return
    event.preventDefault()
    event.stopPropagation()
    hideTimelineMenu()
  })

  $<HTMLButtonElement>('video-error-link').addEventListener('click', () => {
    window.api.external.open('https://handbrake.fr/')
  })

  // ── Preview deck controls ────────────────────────────────────────────────
  takeBtn!.addEventListener('click', () => takePreview())
  fadeBtn!.addEventListener('click', () => takePreview('fade'))
  const fadeControls = fadeBtn!.parentElement!
  fadeControls.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('#fade-btn') || !takeFadeInput!.readOnly) return
    fadeBtn!.click()
  })
  fadeControls.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    takeFadeInput!.readOnly = false
    takeFadeInput!.tabIndex = 0
    takeFadeInput!.focus()
    takeFadeInput!.select()
  })
  takeFadeInput!.addEventListener('blur', async () => {
    if (takeFadeInput!.readOnly) return
    const value = sanitizeTakeFadeMs(Number(takeFadeInput!.value))
    takeFadeInput!.value = String(value)
    takeFadeInput!.readOnly = true
    takeFadeInput!.tabIndex = -1
    await window.api.preview.setFadeMs(value)
  })
  takeFadeInput!.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') takeFadeInput!.value = String(getState().takeFadeMs)
    takeFadeInput!.blur()
  })
  slideTakeModeSelect!.addEventListener('change', () => {
    window.api.preview.setSlideTakeMode(slideTakeModeSelect!.value as SlideTakeMode)
    slideTakeModeSelect!.blur()
  })
  videoTakeModeSelect!.addEventListener('change', () => {
    window.api.preview.setVideoTakeMode(videoTakeModeSelect!.value as VideoTakeMode)
  })
  previewSourceMuteBtn!.addEventListener('click', () => {
    void window.api.preview.toggleSourceMuted(frameStepIdentity('preview'))
  })
  previewPrevBtn!.addEventListener('click', () => window.api.preview.prev())
  previewNextBtn!.addEventListener('click', () => window.api.preview.next())
  previewVideoPlay!.addEventListener('click', () => window.api.preview.video.toggle())
  previewVideoRestart!.addEventListener('click', () => window.api.preview.video.seek(0))
  previewVideoScrub!.addEventListener('pointerdown', () => { draggingScrub.preview = true })
  previewVideoScrub!.addEventListener('input', () => {
    draggingScrub.preview = true
    paintScrubDrag('preview', Number(previewVideoScrub!.value))
  })
  previewVideoScrub!.addEventListener('change', () => {
    draggingScrub.preview = false
    window.api.preview.video.seek(Number(previewVideoScrub!.value))
  })
  previewVideoScrub!.addEventListener('pointercancel', () => { draggingScrub.preview = false })
  previewVideoScrub!.addEventListener('blur', () => { draggingScrub.preview = false })
  // The operator's preview <video> is the authority for preview duration + end.
  previewVideo!.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(previewVideo!.duration) && previewVideo!.duration > 0) {
      reportVideoDuration('preview', previewVideo!.duration, previewVideo!.currentSrc)
    }
  })
  previewVideo!.addEventListener('ended', () => {
    if (previewVideo!.ended) reportVideoEnded('preview', previewVideo!.currentSrc)
  })
  rejectAudioOnlyVideo(previewVideo!, () => {
    void window.api.preview.video.pause()
  }, () => isAudioFile(getState().preview.path))
  previewVideo!.addEventListener('error', () => {
    if (getState().preview.kind !== 'video' || !previewVideo!.getAttribute('src')) return
    window.api.diag.log('error', `превью-видео не воспроизвелось: ${getState().preview.path}`, mediaErrorInfo(previewVideo!))
    previewVideo!.classList.add('hidden')
    previewVideoError?.classList.remove('hidden')
    const p = getState().preview
    void dxvPreview?.open(p.path, p.sha1)
  })

  // Speaker flash message: preset click = show (repeat click = снять),
  // free text via Enter, «Снять» clears. ПКМ по кнопке — изменить её текст.
  document.querySelectorAll<HTMLButtonElement>('button.sm-preset').forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      const msg = btn.dataset.msg ?? ''
      if (!msg) {
        // Пустой слот: клик = сразу вписать своё сообщение (как ПКМ).
        startPresetEdit(btn, idx)
        return
      }
      const active = getState().speakerMessage === msg
      window.api.speakerMessage.set(active ? null : msg)
    })
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      startPresetEdit(btn, idx)
    })
  })
  smInput!.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      window.api.speakerMessage.set(smInput!.value)
      smInput!.blur()
    } else if (e.key === 'Escape') {
      smInput!.blur()
    }
  })

  // ПКМ по пресету: кнопка на время превращается в поле ввода.
  // Enter/клик мимо — сохранить, Esc — отмена. Пустой текст очищает слот
  // (слоты 1–3 при этом откатываются на дефолт в main-процессе).
  function startPresetEdit(btn: HTMLButtonElement, idx: number): void {
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'sm-preset-edit'
    input.value = btn.dataset.msg ?? ''
    input.placeholder = t('Текст кнопки…')
    input.maxLength = 60
    btn.style.display = 'none'
    btn.after(input)
    input.focus()
    input.select()
    let finished = false
    const done = (commit: boolean): void => {
      if (finished) return
      finished = true
      const val = input.value.trim()
      input.remove()
      btn.style.display = ''
      if (commit && val !== (btn.dataset.msg ?? '')) {
        const presets = [...getState().speakerMsgPresets]
        presets[idx] = val
        void window.api.speakerMessage.setPresets(presets)
      }
    }
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') done(true)
      else if (e.key === 'Escape') done(false)
    })
    input.addEventListener('blur', () => done(true))
  }
  smClear!.addEventListener('click', () => {
    window.api.speakerMessage.set(null)
    if (smInput) smInput.value = ''
  })

  // Key visual
  kvSetBtn!.addEventListener('click', () => {
    window.api.keyvisual.set()
  })
  const kvMenu = $('kv-menu')
  const openKeyVisualMenu = (): void => {
    kvClearBtn!.disabled = !getState().keyVisualPath
    kvMenu.showPopover()
    const anchor = kvSetBtn!.getBoundingClientRect()
    kvMenu.style.left = `${Math.max(8, Math.min(anchor.right - kvMenu.offsetWidth, window.innerWidth - kvMenu.offsetWidth - 8))}px`
    kvMenu.style.top = `${Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - kvMenu.offsetHeight - 8))}px`
    if (kvClearBtn!.disabled) kvMenu.focus()
    else kvClearBtn!.focus()
  }
  kvSetBtn!.addEventListener('contextmenu', (event) => {
    event.preventDefault(); event.stopPropagation(); openKeyVisualMenu()
  })
  kvSetBtn!.addEventListener('keydown', (event) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); event.stopPropagation(); openKeyVisualMenu()
    }
  })
  // On macOS contextmenu fires on mouse-down. An auto popover is light-dismissed
  // by that same right button's mouse-up outside it. Own dismissal explicitly.
  const closeKeyVisualMenu = (): void => {
    if (kvMenu.matches(':popover-open')) kvMenu.hidePopover()
  }
  document.addEventListener('pointerdown', event => {
    const target = event.target as Node | null
    if (target && !kvMenu.contains(target) && !kvSetBtn!.contains(target)) closeKeyVisualMenu()
  }, true)
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && kvMenu.matches(':popover-open')) {
      event.preventDefault(); event.stopPropagation()
      closeKeyVisualMenu(); kvSetBtn!.focus()
    }
  }, true)
  window.addEventListener('blur', closeKeyVisualMenu)
  window.addEventListener('resize', closeKeyVisualMenu)
  kvMenu.addEventListener('toggle', () => kvSetBtn!.setAttribute('aria-expanded', String(kvMenu.matches(':popover-open'))))
  kvMenu.addEventListener('keydown', event => event.stopPropagation())
  kvClearBtn!.addEventListener('click', () => {
    kvMenu.hidePopover()
    kvSetBtn!.focus()
    void window.api.keyvisual.clear()
  })

  // Help button + menu
  $<HTMLButtonElement>('help-btn').addEventListener('click', showHelpModal)
  document.getElementById('help-modal-close')?.addEventListener('click', hideHelpModal)
  $('help-support-link').addEventListener('click', (e) => {
    e.preventDefault()
    void window.api.external.open(SUPPORT_URL)
  })
  $('help-report').addEventListener('click', () => {
    hideHelpModal()
    void openReportModal()
  })
  // Клик по затемнению вокруг окна и Esc тоже закрывают справку.
  document.getElementById('help-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) hideHelpModal()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isHelpOpen()) { e.preventDefault(); hideHelpModal() }
  })
  window.api.menu.onHelp(() => showHelpModal())

  // Отчёт о проблеме + маркеры (diag)
  window.api.menu.onReport(() => void openReportModal())
  // Статус внешнего управления меняется и без модалки (порт освободился после
  // рестарта и т. п.) — если «Настройка экранов» открыта, обновляем строку.
  subscribe((s, patch) => {
    if (patch?.remote && !settingsModal.classList.contains('hidden')) renderRemoteStatus(s.remote)
    if (patch?.omt && !settingsModal.classList.contains('hidden')) renderOmtStatus(s.omt)
    if (patch?.ndi && !settingsModal.classList.contains('hidden')) renderNdiStatus(s.ndi)
    if (patch?.syphon && !settingsModal.classList.contains('hidden')) renderSyphonStatus(s.syphon)
    if (patch?.syphonPrompter && !settingsModal.classList.contains('hidden')) renderSyphonStatus(s.syphonPrompter, true)
    if (patch?.omt || patch?.ndi || patch?.syphon || patch?.syphonPrompter) renderExternalButton(s)
  })
  renderExternalButton(getState())
  $('omt-btn').addEventListener('click', () => openSettings('omt'))
  $('report-close').addEventListener('click', hideReportModal)
  $('report-dismiss').addEventListener('click', hideReportModal)
  $('report-modal').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) hideReportModal()
  })
  $('report-modal').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideReportModal() }
  })
  $('report-save').addEventListener('click', () => void saveReport())
  $('report-recover').addEventListener('click', async () => {
    const button = $<HTMLButtonElement>('report-recover'); button.disabled = true
    try {
      const result = await window.api.diag.openRecovery()
      if (result.ok) {
        hideReportModal()
        showBanner(result.missing ? t('Снимок открыт в превью. Не хватает файлов: {n}.', { n: result.missing }) : t('Снимок открыт в превью. Выдай в эфир вручную, когда будешь готов.'), 8000)
      } else if (!result.cancelled && result.error) showBanner(result.error, 8000)
    } catch (error) { showBanner(String(error), 8000) }
    finally { button.disabled = false }
  })
  $('report-materials-choose').addEventListener('click', () => void chooseReportMaterials())
  // Из текстового поля: Cmd/Ctrl+Enter — сохранить, Esc — закрыть.
  $('report-comment').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void saveReport()
    } else if (e.key === 'Escape') {
      hideReportModal()
    }
  })
  $('report-logs').addEventListener('click', () => void window.api.diag.openLogFolder())
  $('report-support').addEventListener('click', () => window.api.external.open(SUPPORT_URL))
  window.api.diag.onMarked((n) =>
    showBanner(t('⚑ Момент #{n} отмечен в журнале. После шоу: Help → Сообщить о проблеме', { n }), 3000),
  )
  if (DONATE_URL) {
    document.getElementById('donate-note')?.classList.remove('hidden')
    document.getElementById('donate-link')?.addEventListener('click', (e) => {
      e.preventDefault()
      window.api.external.open(DONATE_URL)
    })
  }

  // Hotkeys editor
  $<HTMLButtonElement>('hotkeys-reset').addEventListener('click', () => { resetHotkeys(); renderHotkeysSection() })
  // Capture phase: intercept the next key while rebinding so it doesn't trigger an action.
  window.addEventListener('keydown', (e) => {
    if (capturingMidi && e.code === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancelHotkeyCapture()
      renderHotkeysSection()
      return
    }
    if (!capturingHotkey) return
    e.preventDefault()
    e.stopPropagation()
    if (e.code !== 'Escape') saveHotkey(capturingHotkey.actionId, e.code)
    capturingHotkey = null
    renderHotkeysSection()
  }, true)

  // Project menu (from macOS menubar)
  window.api.menu.onProjectNew(() => projectNew())
  window.api.menu.onProjectOpen(() => projectOpen())
  window.api.menu.onProjectSave(() => projectSave(false))
  window.api.menu.onProjectSaveAs(() => projectSave(true))
  window.api.menu.onProjectConsolidate(() => projectConsolidate())

  document.getElementById('video-loop-btn')?.addEventListener('click', () => {
    window.api.video.setLoop(!getState().videoLoop)
  })

  // Клавиши работают только при открытой модалке и выбранной строке. Гасим
  // всплытие: те же стрелки в операторе листают эфир.
  document.getElementById('list-modal')?.addEventListener('keydown', (e) => {
    if (!listEditingId || listSelectedIndex < 0) return
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    e.stopPropagation()
    reorderListItems(listSelectedIndex, listSelectedIndex + (e.key === 'ArrowUp' ? -1 : 1))
  })

  document.getElementById('list-close')?.addEventListener('click', () => {
    document.getElementById('list-modal')?.classList.add('hidden')
    listEditingId = null
  })
  document.getElementById('list-add-files')?.addEventListener('click', () => {
    if (listEditingId) window.api.playlist.addToList(listEditingId)
  })
  const listSecInput = document.getElementById('list-photo-sec') as HTMLInputElement | null
  const listFadeInput = document.getElementById('list-fade-ms') as HTMLInputElement | null
  const listModeSelect = document.getElementById('list-mode') as HTMLSelectElement | null

  /** FADE не длиннее 400 мс и половины паузы между кадрами. */
  function clampFade(fadeMs: number, photoSec: number): number {
    return Math.max(0, Math.min(LIST_FADE_MAX_MS, Math.round(photoSec * 500), Math.round(fadeMs)))
  }

  listSecInput?.addEventListener('change', () => {
    const v = Math.max(1, Math.min(600, Math.round(Number(listSecInput.value) || 8)))
    listSecInput.value = String(v)
    if (!listEditingId) return
    // Уменьшили паузу — длинный FADE может стать больше допустимого: поджимаем.
    const fade = clampFade(Number(listFadeInput?.value) || 0, v)
    if (listFadeInput) listFadeInput.value = String(fade)
    window.api.playlist.updateList(listEditingId, { photoSec: v, fadeMs: fade })
  })

  listFadeInput?.addEventListener('change', () => {
    const sec = Math.max(1, Number(listSecInput?.value) || 8)
    const v = clampFade(Number(listFadeInput.value) || 0, sec)
    listFadeInput.value = String(v)
    if (listEditingId) window.api.playlist.updateList(listEditingId, { fadeMs: v })
  })

  listModeSelect?.addEventListener('change', () => {
    if (!listEditingId) return
    const mode = listModeSelect.value as ListMode
    // Значок цикла на карточке отражает тот же смысл — держим их согласованными.
    window.api.playlist.updateList(listEditingId, { listMode: mode })
    window.api.playlist.update(listEditingId, { loop: mode !== 'once' })
  })

  document.getElementById('preview-loop-btn')?.addEventListener('click', () => {
    const s = getState()
    const id = s.preview.playlistId
    if (!id) return
    const entry = s.playlist.find((e) => e.id === id)
    if (entry) window.api.playlist.update(id, { loop: !entry.loop })
  })

  document.getElementById('relink-folder-btn')?.addEventListener('click', () => {
    showBanner(t('Ищу файлы в папке…'), 60000)
    window.api.playlist.relinkFolder().then((res) => {
      if (res.cancelled) return hideBanner()
      if (res.fixed === 0) {
        showBanner(t('В этой папке ничего не нашлось — попробуй папку уровнем выше'), 8000)
      } else if (res.remaining > 0) {
        showBanner(t('Найдено файлов: {n}. Осталось ненайденных: {left}', { n: res.fixed, left: res.remaining }), 8000)
      } else {
        showBanner(t('Все файлы найдены ({n}). Сохрани проект, чтобы запомнить пути', { n: res.fixed }), 8000)
      }
    })
  })

  // Update notification
  const updateBar = $('update-bar')
  const updateText = $('update-text')
  const updateDownload = $<HTMLButtonElement>('update-download')
  const updateDismiss = $<HTMLButtonElement>('update-dismiss')
  let updateUrl: string | null = null

  window.api.update.onAvailable((info) => {
    updateUrl = info.url
    updateText.textContent = t('Новая версия {v} доступна', { v: info.newerVersion })
    updateBar.classList.remove('hidden')
  })
  updateDownload.addEventListener('click', () => {
    if (updateUrl) window.api.external.open(updateUrl)
  })
  updateDismiss.addEventListener('click', () => {
    updateBar.classList.add('hidden')
  })

  // Notes
  let noteDebounce: number | null = null
  notesInput.addEventListener('input', () => {
    if (noteDebounce) window.clearTimeout(noteDebounce)
    const slide = getState().currentSlide
    const text = notesInput.value
    noteDebounce = window.setTimeout(() => window.api.note.update(slide, text), 300)
  })

  // Session buttons (top-left)
  $<HTMLButtonElement>('btn-new').addEventListener('click', () => projectNew())
  $<HTMLButtonElement>('btn-open').addEventListener('click', () => projectOpen())
  $<HTMLButtonElement>('btn-save').addEventListener('click', () => projectSave(false))
  $<HTMLButtonElement>('btn-last').addEventListener('click', async () => {
    const btn = $<HTMLButtonElement>('btn-last')
    btn.disabled = true
    const res = await window.api.session.restore()
    if (!res.ok && res.error) showBanner(t('Ошибка: {error}', { error: res.error }), 6000)
    else if (res.sha1Mismatch) showBanner(t('Заметки относятся к другому PDF — возможно файл изменился.'), 5000)
  })

  window.api.menu.onOpenPdf(() => { void window.api.playlist.add() })
  window.api.menu.onOpenDisplaySetup(() => openSettings('screens'))
  window.api.menu.onOpenSettings(() => openSettings('screens'))
  window.api.menu.onQuickSetting(async (action, value) => {
    const state = getState()
    if (action === 'audio') await window.api.audio.setOutput(value as string | null)
    else if (action === 'previewAudio') await window.api.audio.setPreviewOutput(value as string | null)
    else if (action === 'monitor') await window.api.monitor.setEnabled(Boolean(value))
    else if (action === 'testScreen') await window.api.testScreen.setEnabled(Boolean(value))
    else if (action === 'audienceOutput') await window.api.audienceOutput.setEnabled(Boolean(value))
    else if (action === 'layout' || action === 'display' || action === 'audienceWindowed') {
      const displays = await window.api.displays.list()
      const layout = action === 'layout' ? value as Layout : state.layout
      const mapping = { ...state.displayMap }
      if (action === 'display') {
        const choice = value as { role: 'operator' | 'audience' | 'speaker'; id: number }
        if (!displays.some(d => d.id === choice.id)) return
        mapping[choice.role] = choice.id
      }
      const used = new Set(Object.values(mapping))
      for (const role of ['operator', ...(layout !== 'solo' ? ['audience'] : []), ...(layout === 'operator-speaker-audience' ? ['speaker'] : [])] as const) {
        if (!displays.some(d => d.id === mapping[role as keyof typeof mapping])) {
          const display = displays.find(d => !used.has(d.id)) ?? displays[0]
          if (!display) return
          mapping[role as keyof typeof mapping] = display.id
          used.add(display.id)
        }
      }
      await window.api.layout.set(layout, mapping, action === 'audienceWindowed' ? Boolean(value) : state.audienceWindowed, state.audienceAlwaysOnTop)
    }
  })
  const refreshMenuAudio = async () => {
    const outputs = await navigator.mediaDevices.enumerateDevices()
    await window.api.menu.setAudioOutputs(outputs.filter(d => d.kind === 'audiooutput').map(d => ({ id: d.deviceId, label: d.label || t('Устройство {id}…', { id: d.deviceId.slice(0, 6) }) })))
  }
  navigator.mediaDevices.addEventListener('devicechange', () => { void refreshMenuAudio().catch(console.error) })
  void refreshMenuAudio().catch(console.error)
  window.api.menu.onTopologyChanged(() => {
    showBanner(t('Раскладка экранов изменилась. ⚙️ Настройки → Экраны (Cmd+,) — переназначить.'))
    if (!settingsModal.classList.contains('hidden') && !setupModal.classList.contains('hidden')) {
      void renderScreensSection(true)
    }
  })
}

type ScreenSetupDraft = Pick<AppState, 'layout' | 'displayMap' | 'audienceWindowed' | 'audienceAlwaysOnTop' | 'outputMonitorsEnabled'> & { askOnStartup: boolean }
let screenSetupRequest = 0

/** Refresh device choices without losing uncommitted settings on hotplug. */
async function renderScreensSection(preserveDraft = false): Promise<void> {
  const request = ++screenSetupRequest
  const displays = await window.api.displays.list()
  if (request !== screenSetupRequest || settingsModal.classList.contains('hidden')) return
  let draft: ScreenSetupDraft | undefined
  if (preserveDraft) {
    const displayMap: DisplayMap = {}
    setupModal.querySelectorAll<HTMLSelectElement>('select[data-role]').forEach(sel => {
      if (sel.value !== '') displayMap[sel.dataset.role as Role] = Number(sel.value)
    })
    draft = {
      layout: setupModal.querySelector<HTMLInputElement>('input[name="layout"]:checked')!.value as Layout,
      displayMap,
      audienceWindowed: $<HTMLInputElement>('audience-windowed-toggle').checked,
      audienceAlwaysOnTop: $<HTMLInputElement>('audience-always-on-top-toggle').checked,
      outputMonitorsEnabled: $<HTMLInputElement>('output-monitors-toggle').checked,
      askOnStartup: $<HTMLInputElement>('ask-layout-toggle').checked,
    }
  }
  buildSetupModal(displays, draft)
}

async function listAudioOutputs(): Promise<MediaDeviceInfo[]> {
  let devices = await navigator.mediaDevices.enumerateDevices()
  let outs = devices.filter((d) => d.kind === 'audiooutput')
  // Device labels stay empty until the page holds a media stream — grab the mic
  // for a moment to unlock readable names, then release it immediately.
  if (outs.length > 0 && outs.every((d) => !d.label)) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      devices = await navigator.mediaDevices.enumerateDevices()
      outs = devices.filter((d) => d.kind === 'audiooutput')
    } catch {
      /* mic denied — show whatever labels we have */
    }
  }
  await window.api.menu.setAudioOutputs(outs.map(d => ({ id: d.deviceId, label: d.label || t('Устройство {id}…', { id: d.deviceId.slice(0, 6) }) })))
  return outs
}

// ── Модалка «+ Вход»: выбор внешнего источника ──────────────────────────────

/** Выбранная камера в открытой модалке (метка, а не id — её и запоминаем). */
let liveChosenVideo: string | null = null
/** id редактируемой записи; null — заводим новую. */
let liveEditingId: string | null = null

/** Без аргумента — добавление нового входа, с записью — правка существующей. */
/**
 * Редактор списка: порядок, удаление, добавление файлов, секунды на фото.
 * Работает по свежей копии записи из состояния — модалка живёт долго, а
 * плейлист за это время может измениться (например, кликер листает эфир).
 */
let listEditingId: string | null = null
/** Кто перетаскивается сейчас и какая строка выбрана (её двигают ↑/↓). */
let listDragFrom: number | null = null
let listSelectedIndex = -1
const listVideoDurations = new Map<string, Promise<number | null>>()
let renderedListItems: readonly ListItem[] | undefined
let renderedListMissingPaths: readonly string[] | undefined

function renderListItems(): void {
  const box = document.getElementById('list-items')
  if (!box || !listEditingId) return
  const state = getState()
  const entry = state.playlist.find((e) => e.id === listEditingId)
  const items = entry?.items ?? []
  const playingIdx = state.currentPlaylistId === listEditingId ? state.listIndex : -1

  // Timer and playhead patches must not replace the target between the two clicks.
  if (renderedListItems === items && renderedListMissingPaths === state.missingPaths) {
    box.querySelectorAll('.list-row').forEach((row, i) => row.classList.toggle('playing', i === playingIdx))
    return
  }
  renderedListItems = items
  renderedListMissingPaths = state.missingPaths

  if (items.length === 0) {
    box.innerHTML = `<div class="list-empty">${t('Пусто — добавь фотографии или ролики.')}</div>`
    return
  }
  box.innerHTML = ''
  const listId = listEditingId
  const durations: Array<{ path: string; label: HTMLElement }> = []
  items.forEach((item, i) => {
    const row = document.createElement('div')
    row.className = 'list-row'
    row.draggable = true
    row.dataset.index = String(i)
    row.tabIndex = 0
    row.title = t('Двойной клик — показать в эфире')
    row.addEventListener('dblclick', async event => {
      if (!(event.target instanceof HTMLElement) || event.target.closest('button, input')) return
      event.stopPropagation()
      try {
        const result = await window.api.playlist.takeListItem(listId, i, item.path)
        if (!result.ok && result.error) showBanner(t('Ошибка: {error}', { error: result.error }), 8000)
      } catch (error) {
        showBanner(t('Ошибка: {error}', { error: String(error) }), 8000)
      }
    })
    row.classList.toggle('playing', i === playingIdx)
    row.classList.toggle('selected', i === listSelectedIndex)

    const idx = document.createElement('span')
    idx.className = 'idx'
    idx.textContent = String(i + 1)

    const nm = document.createElement('span')
    nm.className = 'nm'
    nm.textContent = item.fileName
    row.addEventListener('mouseenter', () => {
      row.title = nm.scrollWidth > nm.clientWidth ? item.fileName : t('Двойной клик — показать в эфире')
    })

    // Пропавший материал видно поимённо: в пачке из сорока фотографий «где-то
    // чего-то нет» бесполезно.
    const missing = state.missingPaths.includes(item.path)
    row.classList.toggle('missing', missing)
    let fix: HTMLButtonElement | null = null
    if (missing) {
      nm.title = `${item.path}\n${t('Файл не найден — переехал или удалён')}`
      fix = document.createElement('button')
      fix.className = 'fix'
      fix.textContent = t('Заменить…')
      fix.title = t('Указать, где теперь лежит этот файл')
      fix.addEventListener('click', (e) => {
        e.stopPropagation()
        window.api.playlist.relocateItem(listEditingId!, i)
      })
    }

    const sourceButton = document.createElement('button')
    sourceButton.textContent = '↗'
    sourceButton.title = revealSourceLabel()
    sourceButton.addEventListener('click', (event) => {
      event.stopPropagation()
      if (listEditingId) void revealSource(listEditingId, item.path)
    })

    const del = document.createElement('button')
    del.textContent = '✕'
    del.title = t('Убрать из списка')
    del.addEventListener('click', (e) => {
      e.stopPropagation()
      window.api.playlist.updateList(listEditingId!, { items: items.filter((_, k) => k !== i) })
    })

    // Выделение строки: дальше её двигают ↑/↓ с клавиатуры, значков не нужно.
    row.addEventListener('mousedown', () => {
      listSelectedIndex = i
      box.querySelectorAll('.list-row').forEach((r, k) => r.classList.toggle('selected', k === i))
    })

    row.addEventListener('dragstart', (e) => {
      listDragFrom = i
      row.classList.add('dragging')
      e.dataTransfer?.setData('text/plain', String(i))
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    })
    row.addEventListener('dragend', () => {
      listDragFrom = null
      box.querySelectorAll('.list-row').forEach((r) => r.classList.remove('dragging', 'drop-target'))
    })
    row.addEventListener('dragover', (e) => {
      if (listDragFrom === null) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      row.classList.add('drop-target')
    })
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'))
    row.addEventListener('drop', (e) => {
      e.preventDefault()
      row.classList.remove('drop-target')
      if (listDragFrom === null || listDragFrom === i) return
      reorderListItems(listDragFrom, i)
    })

    const enabled = document.createElement('input')
    enabled.type = 'checkbox'
    enabled.checked = item.enabled !== false
    enabled.title = t('Включить в воспроизведение')
    enabled.setAttribute('aria-label', `${enabled.title}: ${item.fileName}`)
    enabled.addEventListener('keydown', (event) => {
      if (event.key === ' ') event.stopPropagation()
    })
    enabled.addEventListener('change', () => {
      if (!listEditingId) return
      const currentItems = getState().playlist.find(entry => entry.id === listEditingId)?.items
      if (!currentItems?.[i]) return
      void window.api.playlist.updateList(listEditingId, {
        items: currentItems.map((current, index) => index === i ? { ...current, enabled: enabled.checked } : current),
      })
    })
    row.append(enabled, idx)
    if (item.kind === 'image') {
      const tag = document.createElement('span')
      tag.className = 'tag'
      tag.textContent = t('ФОТО')
      row.append(tag)
    }
    row.append(nm)
    if (item.kind === 'video') {
      const length = document.createElement('span')
      length.className = 'list-video-duration'
      length.textContent = '…'
      row.append(length)
      durations.push({ path: item.path, label: length })
    }
    if (fix) row.append(fix)
    row.append(sourceButton, del)
    box.append(row)
  })
  void (async () => {
    for (const { path, label } of durations) {
      if (!label.isConnected || listEditingId !== listId) break
      let pending = listVideoDurations.get(path)
      if (!pending) {
        pending = window.api.playlist.listVideoDuration(listId, path).catch(() => null)
        listVideoDurations.set(path, pending)
      }
      const seconds = await pending
      label.textContent = seconds === null ? '—' : formatClock(seconds)
      if (seconds === null) label.title = t('Не удалось определить длительность')
    }
  })()
}

/** Перенос элемента списка на новое место (мышью или клавишами). */
function reorderListItems(from: number, to: number): void {
  const entry = getState().playlist.find((e) => e.id === listEditingId)
  const items = [...(entry?.items ?? [])]
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return
  const [moved] = items.splice(from, 1)
  items.splice(to, 0, moved)
  listSelectedIndex = to
  window.api.playlist.updateList(listEditingId!, { items })
}

function openListModal(entry: PlaylistEntry): void {
  listVideoDurations.clear()
  renderedListItems = undefined
  listEditingId = entry.id
  listSelectedIndex = -1
  const sec = document.getElementById('list-photo-sec') as HTMLInputElement | null
  if (sec) sec.value = String(entry.photoSec ?? 8)
  const mode = document.getElementById('list-mode') as HTMLSelectElement | null
  if (mode) mode.value = entry.listMode ?? (entry.loop ? 'loop' : 'once')
  const fade = document.getElementById('list-fade-ms') as HTMLInputElement | null
  if (fade) fade.value = String(entry.fadeMs ?? 0)
  document.getElementById('list-modal')?.classList.remove('hidden')
  renderListItems()
}

let windowEditingId: string | null = null
let windowChosen: { id: string; name: string } | null = null
let windowListRequest = 0

const windowCropEdges = ['top', 'right', 'bottom', 'left'] as const
let windowEditorStream: MediaStream | null = null
let windowEditorOwnsStream = false
let windowEditorVideo: HTMLVideoElement | null = null
let windowEditorFrame = 0
let windowEditorRequest = 0
let windowEditorReady = false
let windowEditorDimensions = ''

function stopWindowEditor(): void {
  ++windowEditorRequest
  windowEditorReady = false
  windowEditorDimensions = ''
  if (windowEditorVideo && windowEditorFrame) windowEditorVideo.cancelVideoFrameCallback(windowEditorFrame)
  windowEditorFrame = 0
  if (windowEditorOwnsStream) windowEditorStream?.getTracks().forEach(track => track.stop())
  windowEditorOwnsStream = false
  windowEditorStream = null
  if (windowEditorVideo) { windowEditorVideo.pause(); windowEditorVideo.srcObject = null; windowEditorVideo.remove() }
  windowEditorVideo = null
}

function closeWindowModal(): void {
  ++windowListRequest
  stopWindowEditor()
  $('window-modal').classList.add('hidden')
}

function drawWindowEditor(changed?: string): void {
  const video = windowEditorVideo
  if (!video?.videoWidth || !video.videoHeight) return
  const read = (edge: string): number => Math.max(0, Math.round(Number($<HTMLInputElement>(`window-crop-${edge}`).value) || 0))
  const values = Object.fromEntries(windowCropEdges.map(edge => [edge, read(edge)])) as Record<string, number>
  for (const [first, second, size] of [['left', 'right', video.videoWidth], ['top', 'bottom', video.videoHeight]] as const) {
    const fixed = changed === first ? second : first
    const moving = fixed === first ? second : first
    values[fixed] = Math.min(size - 1, values[fixed])
    values[moving] = Math.min(size - 1 - values[fixed], values[moving])
    for (const edge of [first, second]) $<HTMLInputElement>(`window-crop-${edge}`).max = String(size - 1 - values[edge === first ? second : first])
  }
  const dimensions = `${video.videoWidth}x${video.videoHeight}`
  if (changed || dimensions !== windowEditorDimensions) {
    for (const edge of windowCropEdges) $<HTMLInputElement>(`window-crop-${edge}`).value = String(values[edge])
    windowEditorDimensions = dimensions
  }
  const width = video.videoWidth - values.left - values.right
  const height = video.videoHeight - values.top - values.bottom
  const canvas = $<HTMLCanvasElement>('window-editor-canvas')
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.getContext('2d')?.drawImage(video, values.left, values.top, width, height, 0, 0, width, height)
  $('window-editor-resolution').textContent = `${video.videoWidth} × ${video.videoHeight} → ${width} × ${height}`
}

async function startWindowEditor(crop?: { unit?: 'px'; top: number; right: number; bottom: number; left: number }): Promise<void> {
  stopWindowEditor()
  ++windowListRequest
  const request = windowEditorRequest
  const chosen = windowChosen
  if (!chosen) return
  $('window-capture-list').classList.add('hidden')
  $('window-refresh').classList.add('hidden')
  $('window-editor').classList.remove('hidden')
  $('window-editor-name').textContent = chosen.name
  $('window-editor-resolution').textContent = ''
  $('window-capture-status').textContent = t('Подключение к окну…')
  $<HTMLButtonElement>('window-add').disabled = true
  for (const edge of windowCropEdges) $<HTMLInputElement>(`window-crop-${edge}`).disabled = true
  const canvas = $<HTMLCanvasElement>('window-editor-canvas')
  canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
  const timeout = window.setTimeout(() => {
    if (request !== windowEditorRequest) return
    stopWindowEditor()
    $('window-capture-status').textContent = t('Окно не ответило. Выбери окно снова.')
  }, 8000)
  try {
    const id = await window.api.live.resolveWindow({ kind: 'window', windowId: chosen.id, videoLabel: chosen.name, audioLabel: null })
    if (request !== windowEditorRequest) return
    const fps = await window.api.live.windowFps(Number($<HTMLSelectElement>('window-fps').value))
    if (request !== windowEditorRequest) return
    const borrowed = livePool.borrowWindowSource(id, chosen.name)
    const stream = borrowed ?? await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 1920, maxHeight: 1080, maxFrameRate: fps } } as unknown as MediaTrackConstraints })
    if (request !== windowEditorRequest) { if (!borrowed) stream.getTracks().forEach(track => track.stop()); return }
    windowEditorStream = stream
    windowEditorOwnsStream = !borrowed
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none'
    video.setAttribute('aria-hidden', 'true')
    document.body.append(video)
    windowEditorVideo = video
    video.srcObject = stream
    await video.play()
    if (request !== windowEditorRequest) return
    for (const edge of windowCropEdges) {
      const dimension = edge === 'top' || edge === 'bottom' ? video.videoHeight : video.videoWidth
      $<HTMLInputElement>(`window-crop-${edge}`).value = String(Math.round((crop?.[edge] ?? 0) * (crop && crop.unit !== 'px' ? dimension / 100 : 1)))
    }
    window.clearTimeout(timeout)
    for (const edge of windowCropEdges) $<HTMLInputElement>(`window-crop-${edge}`).disabled = false
    windowEditorReady = true
    $('window-capture-status').textContent = ''
    $<HTMLButtonElement>('window-add').disabled = false
    let origin: number | null = null
    let lastSlot = -1
    const render = (now = performance.now()): void => {
      if (request !== windowEditorRequest) return
      origin ??= now
      const slot = Math.floor((now - origin + 0.01) * fps / 1000)
      if (slot > lastSlot) { drawWindowEditor(); lastSlot = slot }
      windowEditorFrame = video.requestVideoFrameCallback(render)
    }
    render()
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (request !== windowEditorRequest) return
      stopWindowEditor()
      $('window-capture-status').textContent = t('Окно недоступно. Выбери окно снова.')
      $<HTMLButtonElement>('window-add').disabled = true
    })
  } catch {
    if (request !== windowEditorRequest) return
    stopWindowEditor()
    $('window-capture-status').textContent = t('Не удалось открыть окно. Проверь разрешение на запись экрана или выбери другое окно.')
  } finally {
    window.clearTimeout(timeout)
  }
}

async function openWindowModal(entry?: PlaylistEntry): Promise<void> {
  const current = entry ? parseLiveUri(entry.filePath) : null
  $<HTMLSelectElement>('window-fps').value = String(normalizeWindowFps(current?.windowFps))
  windowEditingId = entry?.id ?? null
  windowChosen = current?.windowId ? { id: current.windowId, name: current.videoLabel } : null
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
    $<HTMLInputElement>(`window-crop-${edge}`).value = String(current?.windowCrop?.[edge] ?? 0)
  }
  $('window-modal-title').textContent = entry ? t('Настройка захвата окна') : t('Захват окна')
  $('window-add').textContent = entry ? t('Сохранить') : t('Добавить в плейлист')
  $('window-modal').classList.remove('hidden')
  if (windowChosen) await startWindowEditor(current?.windowCrop)
  else await refreshWindowSources()
}

async function refreshWindowSources(): Promise<void> {
  stopWindowEditor()
  $('window-editor').classList.add('hidden')
  $('window-capture-list').classList.remove('hidden')
  $('window-refresh').classList.remove('hidden')
  const request = ++windowListRequest
  const list = $('window-capture-list')
  const status = $('window-capture-status')
  const add = $<HTMLButtonElement>('window-add')
  add.disabled = true
  list.replaceChildren()
  status.textContent = t('Поиск окон…')
  try {
    const result = await window.api.live.listWindows()
    if (request !== windowListRequest) return
    status.textContent = result.permission === 'denied' || result.permission === 'restricted'
      ? t('Разреши CueDeck запись экрана в настройках системы и повтори поиск. Может понадобиться перезапуск CueDeck.')
      : result.sources.length === 0 ? t('Окон не найдено. Открой нужное приложение и обнови список.') : ''
    if (!result.sources.some((source) => source.id === windowChosen?.id)) windowChosen = null
    for (const source of result.sources) {
      const button = document.createElement('button')
      button.className = 'window-capture-card'
      button.type = 'button'
      button.setAttribute('aria-pressed', String(source.id === windowChosen?.id))
      const thumbnail = document.createElement('img')
      thumbnail.src = source.thumbnail
      thumbnail.alt = ''
      const name = document.createElement('span')
      name.textContent = source.name
      button.append(thumbnail, name)
      button.addEventListener('click', () => {
        windowChosen = { id: source.id, name: source.name }
        list.querySelectorAll('button').forEach((card) => card.setAttribute('aria-pressed', String(card === button)))
        void startWindowEditor()
      })
      list.append(button)
    }
    add.disabled = true
  } catch {
    if (request === windowListRequest) status.textContent = t('Не удалось получить список окон. Обнови список и проверь разрешение на запись экрана.')
  }
}

async function confirmWindowModal(): Promise<void> {
  if (!windowChosen || !windowEditorReady) return
  drawWindowEditor()
  const button = $<HTMLButtonElement>('window-add')
  button.disabled = true
  const cropValue = (edge: string): number => {
    const value = $<HTMLInputElement>(`window-crop-${edge}`).valueAsNumber
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  }
  const windowCrop = { unit: 'px' as const, top: cropValue('top'), right: cropValue('right'), bottom: cropValue('bottom'), left: cropValue('left') }
  const src = { kind: 'window' as const, windowId: windowChosen.id, videoLabel: windowChosen.name, audioLabel: null, windowCrop, windowFps: Number($<HTMLSelectElement>('window-fps').value) }
  stopWindowEditor()
  try {
    if (windowEditingId) await window.api.playlist.updateLive(windowEditingId, src)
    else {
      const added = await window.api.playlist.addLive(src)
      if (added[0]) await window.api.playlist.update(added[0].id, { liveFit: 'fill' })
    }
    closeWindowModal()
  } catch {
    showBanner(t('Не удалось добавить захват'))
  } finally {
    button.disabled = !windowEditorReady
  }
}

async function openLiveModal(entry?: PlaylistEntry): Promise<void> {
  const modal = $('live-modal')
  const list = $('live-video-list')
  const audioSelect = $<HTMLSelectElement>('live-audio-select')
  const current = entry ? parseLiveUri(entry.filePath) : null
  liveEditingId = entry?.id ?? null
  liveChosenVideo = current?.videoLabel ?? null
  $('live-modal-title').textContent = entry ? t('Настройка внешнего входа') : t('Внешний вход')
  $('live-add').textContent = entry ? t('Сохранить') : t('Добавить в плейлист')
  list.innerHTML = `<div class="audio-loading">${t('Поиск устройств…')}</div>`
  audioSelect.innerHTML = ''
  modal.classList.remove('hidden')

  // На macOS системный запрос доступа показывается один раз за жизнь приложения.
  await window.api.live.requestAccess()
  const devices = await listMediaDevices()
  const cams = devices.filter((d) => d.kind === 'videoinput')

  list.innerHTML = ''
  if (cams.length === 0) {
    list.innerHTML =
      `<div class="audio-loading">${t('Устройств не найдено. Проверь, что капчер воткнут и виден системе.')}<br/>` +
      `${t('Карты Blackmagic UltraStudio и DeckLink работают через свой драйвер и здесь не появляются — нужен UVC-капчер.')}</div>`
  }
  for (const d of cams) {
    const row = document.createElement('label')
    row.className = 'audio-device-row'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'live-video'
    radio.checked = d.label === liveChosenVideo
    radio.addEventListener('change', () => {
      if (radio.checked) liveChosenVideo = d.label
    })
    const span = document.createElement('span')
    span.textContent = d.label || t('Устройство без имени')
    row.append(radio, span)
    list.appendChild(row)
  }
  // Единственную камеру выбираем сразу — лишний клик оператору не нужен.
  if (cams.length === 1 && !liveChosenVideo) {
    liveChosenVideo = cams[0].label
    list.querySelector<HTMLInputElement>('input')!.checked = true
  }

  const none = document.createElement('option')
  none.value = ''
  none.textContent = t('Без звука (уходит в пульт напрямую)')
  audioSelect.appendChild(none)
  for (const d of devices.filter((x) => x.kind === 'audioinput')) {
    if (d.deviceId === 'default') continue
    const opt = document.createElement('option')
    opt.value = d.label
    opt.textContent = d.label || t('Вход без имени')
    audioSelect.appendChild(opt)
  }
  // Сохранённый аудиовход мог отвалиться вместе с железом — тогда останется
  // «Без звука», и это честнее, чем молча показать выбранным отсутствующее.
  audioSelect.value = current?.audioLabel ?? ''
}

async function confirmLiveModal(): Promise<void> {
  if (!liveChosenVideo) {
    showBanner(t('Сначала выбери устройство картинки'))
    return
  }
  const audioLabel = $<HTMLSelectElement>('live-audio-select').value || null
  const src = { videoLabel: liveChosenVideo, audioLabel }

  if (liveEditingId) {
    await window.api.playlist.updateLive(liveEditingId, src)
    $('live-modal').classList.add('hidden')
    showBanner(t('Внешний вход перенастроен'), 3000)
    return
  }

  const added = await window.api.playlist.addLive(src)
  $('live-modal').classList.add('hidden')
  if (added.length > 0) {
    showBanner(t('Внешний вход добавлен: {name}', { name: added[0].fileName }), 4000)
  }
}

async function renderAudioSection(): Promise<void> {
  const list = $('audio-device-list')
  list.innerHTML = `<div class="audio-loading">${t('Поиск устройств…')}</div>`

  const previewList = $('audio-preview-list')
  const outs = await listAudioOutputs()
  const state = getState()
  list.innerHTML = ''
  previewList.innerHTML = ''

  const makeRow = (
    group: 'main' | 'preview',
    value: string | null,
    label: string,
  ): HTMLLabelElement => {
    const current = group === 'main' ? state.audioOutputId : state.previewAudioOutputId
    const row = document.createElement('label')
    row.className = 'audio-device-row'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = `audio-output-${group}`
    radio.checked = (value ?? null) === (current ?? null)
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      if (group === 'main') window.api.audio.setOutput(value)
      else window.api.audio.setPreviewOutput(value)
    })
    const span = document.createElement('span')
    span.textContent = label
    row.append(radio, span)
    return row
  }

  list.appendChild(makeRow('main', null, t('Системный выход по умолчанию')))
  // У предпрослушки дефолта «системный выход» нет намеренно: на площадке он
  // запросто окажется трактом зала, и превью зазвучало бы в зал.
  previewList.appendChild(makeRow('preview', null, t('Выключена (превью без звука)')))
  for (const d of outs) {
    if (d.deviceId === 'default') continue // covered by our "default" option
    const label = d.label || t('Устройство {id}…', { id: d.deviceId.slice(0, 6) })
    list.appendChild(makeRow('main', d.deviceId, label))
    previewList.appendChild(makeRow('preview', d.deviceId, label))
  }
}

function buildSetupModal(displays: DisplayInfo[], draft?: ScreenSetupDraft): void {
  const state = draft ?? getState()
  const layoutInputs = setupModal.querySelectorAll<HTMLInputElement>('input[name="layout"]')
  const windowedToggle = $<HTMLInputElement>('audience-windowed-toggle')
  windowedToggle.checked = state.audienceWindowed
  const alwaysOnTopToggle = $<HTMLInputElement>('audience-always-on-top-toggle')
  alwaysOnTopToggle.checked = state.audienceAlwaysOnTop
  alwaysOnTopToggle.onchange = () => {
    $('audience-menu-warning').classList.toggle('hidden', window.api.platform !== 'darwin' || alwaysOnTopToggle.checked)
  }
  $('audience-menu-warning').classList.toggle('hidden', window.api.platform !== 'darwin' || alwaysOnTopToggle.checked)
  const monitorsToggle = $<HTMLInputElement>('output-monitors-toggle')
  monitorsToggle.checked = state.outputMonitorsEnabled
  const askLayoutToggle = $<HTMLInputElement>('ask-layout-toggle')
  if (draft) askLayoutToggle.checked = draft.askOnStartup
  else {
    const request = screenSetupRequest
    window.api.layout.getAskOnStartup().then((v) => {
      if (request === screenSetupRequest) askLayoutToggle.checked = v
    })
  }

  layoutInputs.forEach((input) => {
    input.checked = input.value === state.layout
    input.onchange = () => {
      renderRoleMapping(input.value as Layout, displays, state.displayMap)
      updateWindowedSection(input.value as Layout)
    }
  })
  renderRoleMapping(state.layout, displays, state.displayMap)
  windowedToggle.onchange = () => {
    const mapping: DisplayMap = {}
    setupModal.querySelectorAll<HTMLSelectElement>('select[data-role]').forEach(sel => {
      mapping[sel.dataset.role as Role] = Number(sel.value)
    })
    const selected = Array.from(layoutInputs).find(i => i.checked)?.value as Layout
    renderRoleMapping(selected, displays, mapping)
    updateWindowedSection(selected)
  }
  updateWindowedSection(state.layout)
  // «Отмена» и «Применить» касаются только раздела «Экраны»: раскладка
  // пересобирает окна, поэтому она не применяется на лету, как остальное.
  $<HTMLButtonElement>('setup-cancel').onclick = closeSettings
  $<HTMLButtonElement>('setup-apply').onclick = async () => {
    const selectedLayout = Array.from(layoutInputs).find((i) => i.checked)?.value as Layout
    const mapping: DisplayMap = {}
    setupModal.querySelectorAll<HTMLSelectElement>('select[data-role]').forEach((sel) => {
      const r = sel.dataset.role as Role
      mapping[r] = Number(sel.value)
    })
    const askOnStartup = askLayoutToggle.checked
    const monitorsEnabled = monitorsToggle.checked
    const audienceWindowed = windowedToggle.checked
    const audienceAlwaysOnTop = $<HTMLInputElement>('audience-always-on-top-toggle').checked
    const applyButton = $<HTMLButtonElement>('setup-apply')
    applyButton.disabled = true
    try {
      await window.api.layout.setAskOnStartup(askOnStartup)
      await window.api.monitor.setEnabled(monitorsEnabled)
      await window.api.layout.set(selectedLayout, mapping, audienceWindowed, audienceAlwaysOnTop)
      await renderScreensSection()
    } catch (error) {
      showBanner(t('Ошибка: {error}', { error: String(error) }), 6000)
    } finally {
      applyButton.disabled = false
    }
  }
}

// ── Окно «Настройки» ─────────────────────────────────────────────────────────
// Разделы слева, содержимое справа. Всё применяется сразу, кроме раздела
// «Экраны»: смена раскладки пересобирает окна — там своя кнопка «Применить».

function renderMaterialSettings(): void {
  const settings = getState().materialSettings
  const minutes = $<HTMLInputElement>('material-default-minutes')
  const auto = $<HTMLInputElement>('material-auto-timer')
  minutes.value = String(settings.defaultDurationMs / 60_000)
  auto.checked = settings.autoStartTimer
  $('material-settings-status').textContent = ''
  $<HTMLButtonElement>('material-settings-save').onclick = async () => {
    if (!minutes.reportValidity() || minutes.value === '') return
    try {
      await window.api.materials.configure({ defaultDurationMs: Number(minutes.value) * 60_000, autoStartTimer: auto.checked })
      $('material-settings-status').textContent = t('Настройки материалов сохранены.')
    } catch (error) { $('material-settings-status').textContent = String(error) }
  }
}

function editSelectedDuration(ids: string[]): void {
  if (!ids.length) return
  const overlay = document.createElement('div'); overlay.className = 'modal'; overlay.id = 'material-duration-modal'
  const form = document.createElement('form'); form.className = 'modal-content'
  const heading = document.createElement('h2'); heading.textContent = t('Время для выбранных записей: {n}', { n: ids.length })
  const label = document.createElement('label'); label.textContent = t('Длительность, мин')
  const input = document.createElement('input'); input.type = 'number'; input.min = '0'; input.max = '999'; input.step = '1'; input.required = true
  const entries = getState().playlist.filter(entry => ids.includes(entry.id))
  const same = entries.every(entry => entry.durationMs === entries[0]?.durationMs)
  input.value = same ? String((entries[0]?.durationMs ?? 0) / 60_000) : ''
  label.append(input)
  const hint = document.createElement('p'); hint.className = 'audio-hint'; hint.textContent = t('Изменятся только выбранные карточки. Текущий отсчёт в эфире продолжится без изменений.')
  const actions = document.createElement('div'); actions.className = 'modal-actions'
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = t('Отмена'); cancel.onclick = () => overlay.remove()
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'primary'; save.textContent = t('Применить')
  actions.append(cancel, save); form.append(heading, label, hint, actions); overlay.append(form); document.body.append(overlay)
  overlay.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Escape') overlay.remove() })
  form.onsubmit = async event => {
    event.preventDefault()
    if (!input.reportValidity()) return
    save.disabled = true
    try { await window.api.materials.setDurations(ids, Number(input.value) * 60_000); overlay.remove() }
    catch (error) { hint.textContent = String(error); save.disabled = false }
  }
  input.focus(); input.select()
}

function editSlideFade(entry: PlaylistEntry): void {
  const overlay = document.createElement('div'); overlay.className = 'modal'; overlay.id = 'slide-fade-modal'
  const form = document.createElement('form'); form.className = 'modal-content'
  const heading = document.createElement('h2'); heading.textContent = t('Фейд слайда')
  const label = document.createElement('label'); label.textContent = t('Переходы слайдов')
  const mode = document.createElement('select'); mode.id = 'slide-fade-mode'
  const choices = entry.kind === 'pptx' ? [['file', t('Из презентации')], ['custom', t('Свой FADE')], ['cut', t('Без переходов')]]
    : [['custom', t('Свой FADE')], ['cut', t('Без переходов')]]
  for (const [value, title] of choices) { const option = document.createElement('option'); option.value = value; option.textContent = title; mode.append(option) }
  mode.value = entry.slideFadeMode ?? (entry.slideFadeMs !== undefined ? (entry.slideFadeMs > 0 ? 'custom' : 'cut') : entry.kind === 'pptx' ? 'file' : 'cut')
  label.append(mode)
  const durationLabel = document.createElement('label'); durationLabel.textContent = t('Длительность, мс')
  const duration = document.createElement('input'); duration.type = 'number'; duration.id = 'slide-fade-duration'; duration.min = '100'; duration.max = String(FADE_MAX_MS); duration.step = '10'; duration.value = String(entry.slideFadeMs || 300); duration.disabled = mode.value !== 'custom'
  durationLabel.append(duration)
  mode.onchange = () => { duration.disabled = mode.value !== 'custom' }
  const hint = document.createElement('p'); hint.className = 'audio-hint'; hint.textContent = t('Из PPTX читается обычный Fade. Переходы пока ограничены 400 мс. Свой FADE заменяет переходы файла; «Без переходов» отключает их. Настройка сохраняется в проекте.')
  const actions = document.createElement('div'); actions.className = 'modal-actions'
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = t('Отмена'); cancel.onclick = () => overlay.remove()
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'primary'; save.textContent = t('Применить')
  actions.append(cancel, save); form.append(heading, label, durationLabel, hint, actions); overlay.append(form); document.body.append(overlay)
  overlay.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Escape') overlay.remove() })
  form.onsubmit = async event => {
    event.preventDefault(); if (!duration.reportValidity()) return
    save.disabled = true
    try { await window.api.playlist.update(entry.id, { slideFadeMode: mode.value as 'file' | 'custom' | 'cut', slideFadeMs: Number(duration.value) }); overlay.remove() }
    catch (error) { hint.textContent = String(error); save.disabled = false }
  }
  mode.focus()
}

type SettingsSection = 'materials' | 'profiles' | 'screens' | 'prompter' | 'audience-timer' | 'clicker' | 'audio' | 'hotkeys' | 'ui' | 'lo' | 'remote' | 'omt' | 'midi'
let settingsWired = false
let settingsWindow: ReturnType<typeof setupSettingsWindow> | null = null

let beginAudienceTimerEdit: (() => void) | undefined

function showSettingsSection(name: SettingsSection): void {
  if (name === 'clicker') void window.api.mobileClicker.status().then(renderMobileClicker).catch(() => undefined)
  if (name === 'audience-timer' || name === 'prompter') void refreshTimerFonts()
  if (name === 'audience-timer') beginAudienceTimerEdit?.()
  settingsModal.querySelectorAll<HTMLButtonElement>('.settings-nav button').forEach((b) => {
    b.classList.toggle('active', b.dataset.section === name)
  })
  settingsModal.querySelectorAll<HTMLElement>('.settings-section').forEach((sec) => {
    sec.classList.toggle('hidden', sec.dataset.section !== name)
  })
  if (name !== 'hotkeys') cancelHotkeyCapture()
  if (name === 'screens') void renderScreensSection()
  if (name === 'prompter') void openPrompterSection()
  if (name === 'audio') void renderAudioSection().catch(() => undefined)
  if (name === 'hotkeys') renderHotkeysSection()
  if (name === 'ui') renderUiSection()
  if (name === 'lo') void renderLoSection()
  if (name === 'midi') void renderMidiSection()
  if (name === 'profiles') void renderProfilesSection()
  if (name === 'materials') renderMaterialSettings()
}

function renderMobileClickerIndicator(enabled: boolean): void {
  const pause = $('mobile-clicker-pause')
  const label = enabled ? t('Онлайн кликер: включён') : t('Онлайн кликер: пауза')
  pause.title = label
  pause.setAttribute('aria-label', label)
  pause.setAttribute('aria-pressed', String(!enabled))
  $('program-prev').classList.toggle('mobile-clicker-active', enabled)
  $('program-next').classList.toggle('mobile-clicker-active', enabled)
}

function renderGlobalClicker(enabled: boolean): void {
  const button = $('global-clicker-toggle')
  const failed = !enabled && button.classList.contains('global-clicker-error')
  const label = failed ? t('Глобальный кликер: ошибка') : enabled ? t('Глобальный кликер: вкл') : t('Глобальный кликер: выкл')
  button.title = failed ? t('Не удалось включить глобальный кликер. Повторите попытку') : label
  button.setAttribute('aria-label', label)
  button.setAttribute('aria-pressed', String(enabled))
}
function signalGlobalClickerError(): void {
  const button = $('global-clicker-toggle')
  button.classList.add('global-clicker-error')
  button.title = t('Не удалось включить глобальный кликер. Повторите попытку')
  renderGlobalClicker(getState().clickerGlobal)
}

async function showClickerInvitation(id: string): Promise<void> {
  const invite = await window.api.mobileClicker.invitation(id)
  $<HTMLImageElement>('mobile-clicker-invite-qr').src = invite.qr
  $<HTMLInputElement>('mobile-clicker-invite-url').value = invite.url
  $('mobile-clicker-invite').classList.remove('hidden')
}
let clickerRequestsSignature = ''
let clickerRequestBusy = false
function renderClickerRequests(status: import('../../shared/mobile-clicker').MobileClickerStatus): void {
  if (clickerRequestBusy) return
  const requests = (status.clients ?? []).filter(c => c.pending && c.blocked && Date.now() - c.lastSeen < 15000)
  const playlist = getState().playlist.filter(e => e.kind === 'pdf' || e.kind === 'pptx')
  const signature = JSON.stringify([requests.map(c => [c.id, c.name, c.grantId, c.direct]), status.grants, playlist.map(e => [e.id, e.displayName, e.fileName])])
  if (signature === clickerRequestsSignature) return
  clickerRequestsSignature = signature
  const host = $('clicker-requests'); host.classList.toggle('hidden', requests.length === 0)
  const title = document.createElement('strong'); title.textContent = t('Запросы доступа') + ': ' + requests.length
  host.replaceChildren(title)
  for (const client of requests) {
    const row = document.createElement('div'); row.className = 'clicker-request'; row.dataset.clientId = client.id
    const name = document.createElement('strong'); name.textContent = client.name + ' ? ' + client.id.split(':').at(-1)?.slice(0, 8)
    const scope = document.createElement('span')
    const grant = status.grants?.find(g => g.id === client.grantId)
    const ids = grant?.presentations
    scope.textContent = client.direct ? t('Общая ссылка: выберите права') : ids === null ? t('Все презентации') : (ids ?? []).map(id => { const entry = playlist.find(e => e.id === id); return entry?.displayName || entry?.fileName || t('Материал удалён') }).join(', ')
    row.append(name, scope)
    const select = document.createElement('select'); select.setAttribute('aria-label', t('Презентация для гостя'))
    if (client.direct) {
      for (const [value, text] of [['', t('Выберите презентацию')], ['*', t('Все презентации')], ...playlist.map(e => [e.id, e.displayName || e.fileName])]) {
        const option = document.createElement('option'); option.value = value; option.textContent = text; select.append(option)
      }
      row.append(select)
    }
    const approve = document.createElement('button'); approve.textContent = t('Одобрить'); approve.className = 'clicker-request-approve'; approve.disabled = client.direct || !grant
    if (client.direct) select.onchange = () => { approve.disabled = !select.value }
    const reject = document.createElement('button'); reject.textContent = t('Отклонить'); reject.className = 'clicker-request-reject'
    const act = async (accept: boolean): Promise<void> => {
      clickerRequestBusy = true
      host.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select').forEach(el => { el.disabled = true })
      try {
        const result = accept ? client.direct ? await window.api.mobileClicker.approveClient(client.id, select.value === '*' ? null : [select.value]) : await window.api.mobileClicker.blockClient(client.id, false) : await window.api.mobileClicker.blockClient(client.id, true)
        clickerRequestBusy = false; clickerRequestsSignature = ''; renderClickerConnections(result)
      } catch (e) {
        clickerRequestBusy = false; clickerRequestsSignature = ''; showBanner(clickerErrorMessage(e))
        void window.api.mobileClicker.status().then(renderClickerConnections).catch(() => { host.replaceChildren(); host.classList.add('hidden') })
      }
    }
    approve.onclick = () => { void act(true) }; reject.onclick = () => { void act(false) }
    row.append(approve, reject); host.append(row)
  }
}
function renderClickerConnections(status: import('../../shared/mobile-clicker').MobileClickerStatus): void {
  renderClickerRequests(status)
  $('mobile-clicker-clients').replaceChildren(...(status.clients ?? []).map(client => {
    const row = document.createElement('div'); const text = document.createElement('span')
    text.textContent = client.name + ' · ' + client.id.split(':').at(-1)?.slice(0, 8) + ' · ' + (Date.now() - client.lastSeen < 15000 ? t('В сети') : t('Нет связи')) + (client.blocked ? ' · ' + t('Нет разрешения') : '')
    const button = document.createElement('button'); button.textContent = client.blocked ? client.direct ? t('Разрешить выбранные презентации') : t('Разрешить') : t('Заблокировать')
    button.onclick = () => {
      if (client.direct && client.blocked) {
        const ids = selectedClickerPresentations(); if (ids === undefined) return
        void window.api.mobileClicker.approveClient(client.id, ids).then(renderClickerConnections).catch(e => showBanner(clickerErrorMessage(e)))
      } else void window.api.mobileClicker.blockClient(client.id, !client.blocked).then(renderClickerConnections).catch(e => showBanner(clickerErrorMessage(e)))
    }
    row.append(text, button)
    if (client.direct) {
      const scope = document.createElement('span')
      scope.textContent = client.presentations === null ? t('Все презентации') : client.presentations?.length ? client.presentations.map(id => { const entry = getState().playlist.find(e => e.id === id); return entry?.displayName || entry?.fileName || t('Материал удалён') }).join(', ') : t('Ожидает выбора прав оператором')
      const update = document.createElement('button'); update.textContent = t('Применить выбранные права')
      update.onclick = () => { const ids = selectedClickerPresentations(); if (ids !== undefined) void window.api.mobileClicker.approveClient(client.id, ids).then(renderClickerConnections).catch(e => showBanner(clickerErrorMessage(e))) }
      const reject = document.createElement('button'); reject.textContent = t('Отключить')
      reject.onclick = () => { void window.api.mobileClicker.disconnectClient(client.id).then(renderClickerConnections).catch(e => showBanner(clickerErrorMessage(e))) }
      row.append(scope, update, reject)
    }
    return row
  }))
}
function renderMobileClicker(status: import('../../shared/mobile-clicker').MobileClickerStatus): void {
  renderMobileClickerIndicator(status.enabled)
  renderCloudpubConnection(status)
  $<HTMLInputElement>('mobile-clicker-online').checked = status.online ?? false
  $<HTMLInputElement>('mobile-clicker-guest-open').checked = status.guestOpen === true
  $('mobile-clicker-guest-status').textContent = status.guestOpen ? t('Гости подключаются без одобрения с выбранными правами. Пауза кликера запрещает команды всем.') : t('Каждое гостевое подключение требует одобрения оператора')
  $<HTMLInputElement>('mobile-clicker-public').value = status.publicUrl ?? ''
  $<HTMLInputElement>('mobile-clicker-general').value = status.online ? status.publicUrl ?? '' : ''
  $('mobile-clicker-general-wrap').classList.toggle('hidden', !status.online || !status.publicUrl)
  $('mobile-clicker-target').textContent = status.target ? t('Адрес для публикации в CLOUDPUB: ') + status.target : t('Сначала включите кликер')
  renderClickerPresentations()
  $('mobile-clicker-grants').replaceChildren(...(status.grants ?? []).map(grant => {
    const row = document.createElement('div'); const label = document.createElement('span')
    const names = grant.presentations?.map(id => { const entry = getState().playlist.find(e => e.id === id); return entry ? entry.displayName || entry.fileName : t('Материал удалён') })
    label.textContent = grant.name + ' · ' + (names ? names.join(', ') : t('Все презентации'))
    const qr = document.createElement('button'); qr.textContent = t('QR-код'); qr.onclick = () => { void showClickerInvitation(grant.id).catch(e => showBanner(String(e))) }
    const update = document.createElement('button'); update.textContent = t('Применить выбранные права')
    update.onclick = () => {
      const ids = selectedClickerPresentations()
      if (ids === undefined) return
      void window.api.mobileClicker.updateGrant(grant.id, ids).then(renderMobileClicker).catch(e => showBanner(clickerErrorMessage(e)))
    }
    const revoke = document.createElement('button'); revoke.textContent = t('Отозвать'); revoke.onclick = () => { void window.api.mobileClicker.revokeGrant(grant.id).then(s => { $('mobile-clicker-invite').classList.add('hidden'); renderMobileClicker(s) }).catch(e => showBanner(String(e))) }
    row.append(label, qr, update, revoke); return row
  }))
  renderClickerConnections(status)
  $<HTMLInputElement>('mobile-clicker-enabled').checked = status.enabled
  $('mobile-clicker-details').classList.toggle('hidden', !status.urls.length || Boolean(status.online))
  $('mobile-clicker-error').textContent = status.error ? t(status.error) : ''
  const host = $<HTMLSelectElement>('mobile-clicker-host')
  host.replaceChildren(...status.urls.map((url, index) => {
    const option = document.createElement('option'); option.value = String(index); option.textContent = new URL(url).host; return option
  }))
  host.classList.toggle('hidden', status.urls.length < 2)
  $<HTMLInputElement>('mobile-clicker-url').value = status.urls[0] ?? ''
  const image = $<HTMLImageElement>('mobile-clicker-qr')
  if (status.qr) image.src = status.qr; else image.removeAttribute('src')
}

function clickerErrorMessage(error: unknown): string {
  return String(error).replace(/^(?:Error:\s*)+/, '').replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^(?:Error:\s*)+/, '')
}

function selectedClickerPresentations(): string[] | null | undefined {
  if ($<HTMLInputElement>('mobile-clicker-all').checked) return null
  const ids = Array.from(document.querySelectorAll<HTMLInputElement>('#mobile-clicker-presentations input:checked')).map(input => input.value)
  if (!ids.length) { showBanner(t('Выберите хотя бы одну презентацию')); return undefined }
  return ids
}

function renderClickerPresentations(): void {
  const selected = new Set(Array.from(document.querySelectorAll<HTMLInputElement>('#mobile-clicker-presentations input:checked')).map(input => input.value))
  const entries = getState().playlist.filter(entry => entry.kind === 'pdf' || entry.kind === 'pptx')
  $('mobile-clicker-presentations').replaceChildren(...entries.map(entry => {
    const label = document.createElement('label'); const input = document.createElement('input'); input.type = 'checkbox'; input.value = entry.id; input.checked = selected.has(entry.id)
    label.append(input, document.createTextNode(entry.displayName || entry.fileName)); return label
  }))
  if (!entries.length) $('mobile-clicker-presentations').textContent = t('Добавьте презентацию PDF или PPTX в плейлист')
  $('mobile-clicker-presentations').classList.toggle('hidden', $<HTMLInputElement>('mobile-clicker-all').checked)
}

function renderCloudpubConnection(status: import('../../shared/mobile-clicker').MobileClickerStatus): void {
  const connecting = status.cloudpub?.state === 'connecting'
  $<HTMLButtonElement>('mobile-clicker-cloud-auto').disabled = connecting
  $<HTMLButtonElement>('mobile-clicker-cloud-choose').disabled = connecting
  $<HTMLButtonElement>('mobile-clicker-cloud-save').disabled = connecting
  $('mobile-clicker-cloud-status').textContent = connecting ? t('Подключение CLOUDPUB…') : status.cloudpub?.message ?? ''
}

// ── Профили площадки (раздел «Настройки → Профили площадки») ────────────────
// Сохранение и применение — в main (profiles.ts), через те же обработчики, что
// кнопки остальных разделов. Здесь только звук: выходы видит лишь рендерер, а
// id устройства у каждого компьютера свой — выход ищется по имени.

let profilesCache: VenueProfile[] = []
let profileRenaming: string | null = null

const PROFILE_GROUP_ORDER: ProfileGroup[] = ['screens', 'audio', 'prompter', 'timer', 'presets', 'take', 'clicker', 'remote', 'midi']
const PROFILE_GROUPS_KEY = 'cuedeck.profileGroups'

function groupLabel(g: ProfileGroup): string {
  switch (g) {
    case 'screens': return t('Экраны')
    case 'audio': return t('Звук')
    case 'prompter': return t('Суфлёр')
    case 'timer': return t('Режим таймера')
    case 'presets': return t('Пресеты')
    case 'take': return t('Выдача')
    case 'clicker': return t('Кликер')
    case 'remote': return t('Внешнее управление')
    case 'midi': return 'MIDI'
  }
}

function groupHint(g: ProfileGroup): string {
  switch (g) {
    case 'screens': return t('Раскладка окон, зал в окне, мониторы выходов')
    case 'audio': return t('Выход эфира и предпрослушки')
    case 'prompter': return t('Таймер на суфлёре: место, размер, цвет; колонки; сообщение спикеру')
    case 'timer': return t('Режим, тик, гонг, повтор')
    case 'presets': return t('Кнопки пресетов таймера и тексты сообщений спикеру')
    case 'take': return t('Как выдаются в эфир видео и слайды, автопереход')
    case 'clicker': return t('Глобальный кликер и стрелки')
    case 'remote': return t('Stream Deck / Companion / OSC')
    case 'midi': return t('Какие MIDI-устройства слушать')
  }
}

/** Отмеченные группы. Запоминается в окне (удобство оператора), по умолчанию — всё. */
let profileGroupsSel: Set<ProfileGroup> = loadProfileGroupsSel()

function loadProfileGroupsSel(): Set<ProfileGroup> {
  try {
    const raw = JSON.parse(localStorage.getItem(PROFILE_GROUPS_KEY) ?? 'null') as unknown
    if (Array.isArray(raw)) return new Set(PROFILE_GROUP_ORDER.filter((g) => raw.includes(g)))
  } catch {
    /* нет хранилища — по умолчанию всё */
  }
  return new Set(PROFILE_GROUP_ORDER)
}

function storeProfileGroupsSel(): void {
  try {
    localStorage.setItem(PROFILE_GROUPS_KEY, JSON.stringify([...profileGroupsSel]))
  } catch {
    /* не страшно */
  }
}

function selectedGroups(): ProfileGroup[] {
  return PROFILE_GROUP_ORDER.filter((g) => profileGroupsSel.has(g))
}

function renderProfileGroups(): void {
  const box = $('profile-groups')
  box.innerHTML = ''
  for (const g of PROFILE_GROUP_ORDER) {
    const l = document.createElement('label')
    l.title = groupHint(g)
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = profileGroupsSel.has(g)
    cb.addEventListener('change', () => {
      if (cb.checked) profileGroupsSel.add(g)
      else profileGroupsSel.delete(g)
      storeProfileGroupsSel()
      renderProfileGroups()
    })
    const span = document.createElement('span')
    span.textContent = groupLabel(g)
    l.append(cb, span)
    box.appendChild(l)
  }
  const all = profileGroupsSel.size === PROFILE_GROUP_ORDER.length
  const toggle = document.createElement('button')
  toggle.className = 'profile-groups-all'
  toggle.textContent = all ? t('Снять все') : t('Отметить все')
  toggle.addEventListener('click', () => {
    profileGroupsSel = all ? new Set() : new Set(PROFILE_GROUP_ORDER)
    storeProfileGroupsSel()
    renderProfileGroups()
  })
  box.appendChild(toggle)
}

function groupsText(groups: readonly ProfileGroup[]): string {
  return groups.length === PROFILE_GROUP_ORDER.length ? t('всё') : groups.map(groupLabel).join(', ')
}

function profileStatus(text: string, error = false): void {
  const el = $('profile-status')
  el.textContent = text
  el.classList.toggle('error', error)
}

async function renderProfilesSection(): Promise<void> {
  profilesCache = await window.api.profiles.list()
  renderProfileGroups()
  renderProfilePicker()
}

/** Выбранный в списке профиль (запоминается между открытиями окна). */
let profileSelectedId: string | null = null

function selectedProfile(): VenueProfile | undefined {
  return profilesCache.find((p) => p.id === profileSelectedId) ?? profilesCache[0]
}

/** Одна строка при любом числе профилей: список + «Применить» / «Обновить» / «⋯». */
function renderProfilePicker(): void {
  const select = $('profile-select') as HTMLSelectElement
  const cur = selectedProfile()
  profileSelectedId = cur?.id ?? null
  select.innerHTML = ''
  if (!cur) {
    const o = document.createElement('option')
    o.textContent = t('— профилей нет —')
    select.appendChild(o)
  }
  for (const p of profilesCache) {
    const o = document.createElement('option')
    o.value = p.id
    o.textContent = p.name
    o.selected = p.id === cur?.id
    select.appendChild(o)
  }
  const none = !cur
  select.disabled = none
  for (const id of ['profile-apply', 'profile-update', 'profile-more']) ($(id) as HTMLButtonElement).disabled = none
  $('profile-meta').textContent = cur
    ? profileMeta(cur)
    : t('Настрой экраны, звук и суфлёр под площадку, впиши название внизу и нажми «Сохранить как новый».')
  $('profile-menu').classList.add('hidden')
  $('profile-rename-row').classList.toggle('hidden', profileRenaming === null)
}

function startProfileRename(): void {
  const p = selectedProfile()
  if (!p) return
  profileRenaming = p.id
  const input = $('profile-rename-input') as HTMLInputElement
  input.value = p.name
  renderProfilePicker()
  input.focus()
  input.select()
}

async function finishProfileRename(save: boolean): Promise<void> {
  const id = profileRenaming
  profileRenaming = null
  const name = ($('profile-rename-input') as HTMLInputElement).value.trim()
  if (save && id && name) {
    const r = await window.api.profiles.rename(id, name)
    if (r.ok) profilesCache = r.profiles
    else profileStatus(r.error, true)
  }
  renderProfilePicker()
}

function layoutName(l: Layout): string {
  if (l === 'solo') return t('1 экран')
  if (l === 'presenter-audience') return t('2 экрана')
  return t('3 экрана')
}

function profileMeta(p: VenueProfile): string {
  const parts = [t('в профиле: {groups}', { groups: groupsText(p.groups) })]
  if (p.groups.includes('screens')) parts.push(layoutName(p.settings.layout))
  const d = p.savedAt ? new Date(p.savedAt) : null
  if (d && !Number.isNaN(d.getTime())) parts.push(d.toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : 'en-GB'))
  return parts.join(' · ')
}

/**
 * Имена выбранных сейчас звуковых выходов — для записи в профиль. Выбранный
 * выход сейчас не подключён — имени не узнать: в профиль уйдёт «системный» /
 * «выключена», и об этом надо сказать (`missing`).
 */
async function currentAudioLabels(): Promise<{ main: string | null; preview: string | null; missing: string[] }> {
  const s = getState()
  if (!s.audioOutputId && !s.previewAudioOutputId) return { main: null, preview: null, missing: [] }
  const outs = await listAudioOutputs().catch(() => [] as MediaDeviceInfo[])
  const labelOf = (id: string | null): string | null => (id ? outs.find((d) => d.deviceId === id)?.label || null : null)
  const main = labelOf(s.audioOutputId)
  const preview = labelOf(s.previewAudioOutputId)
  const missing: string[] = []
  if (s.audioOutputId && !main) missing.push(t('Выход эфира сейчас не подключён — в профиле будет системный выход'))
  if (s.previewAudioOutputId && !preview) missing.push(t('Выход предпрослушки сейчас не подключён — в профиле она будет выключена'))
  return { main, preview, missing }
}

async function saveNewProfile(): Promise<void> {
  const input = $('profile-name') as HTMLInputElement
  const name = input.value.trim()
  if (!name) {
    profileStatus(t('Впиши название площадки'), true)
    input.focus()
    return
  }
  const groups = selectedGroups()
  if (!groups.length) return profileStatus(t('Отметь, что сохранять'), true)
  const labels = await currentAudioLabels()
  if (!groups.includes('audio')) labels.missing = []
  const r = await window.api.profiles.save(name, labels, undefined, groups)
  if (!r.ok) return profileStatus(r.error, true)
  profilesCache = r.profiles
  profileSelectedId = r.profiles[r.profiles.length - 1].id
  input.value = ''
  renderProfilePicker()
  const saved = t('✅ Сохранён профиль «{name}»', { name: r.profiles[r.profiles.length - 1].name })
  profileStatus([saved, ...labels.missing.map((m) => '⚠ ' + m)].join('\n'))
}

async function overwriteProfile(p: VenueProfile): Promise<void> {
  const groups = selectedGroups()
  if (!groups.length) return profileStatus(t('Отметь, что сохранять'), true)
  const msg = t('Записать в профиль «{name}» текущие настройки: {groups}? Остальное в профиле останется как было.', {
    name: p.name,
    groups: groupsText(groups),
  })
  if (!window.confirm(msg)) return
  const labels = await currentAudioLabels()
  if (!groups.includes('audio')) labels.missing = []
  const r = await window.api.profiles.save(p.name, labels, p.id, groups)
  if (!r.ok) return profileStatus(r.error, true)
  profilesCache = r.profiles
  renderProfilePicker()
  profileStatus([t('✅ Профиль «{name}» обновлён', { name: p.name }), ...labels.missing.map((m) => '⚠ ' + m)].join('\n'))
}

async function deleteProfile(p: VenueProfile): Promise<void> {
  if (!window.confirm(t('Удалить профиль «{name}»?', { name: p.name }))) return
  const r = await window.api.profiles.remove(p.id)
  if (r.ok) profilesCache = r.profiles
  profileSelectedId = null
  renderProfilePicker()
  profileStatus('')
}

async function exportProfile(p: VenueProfile): Promise<void> {
  const r = await window.api.profiles.exportFile(p.id)
  if (r.ok && r.path) profileStatus(t('✅ Сохранено: {path}', { path: r.path }))
  else if (r.error) profileStatus(r.error, true)
}

async function importProfiles(): Promise<void> {
  const r = await window.api.profiles.importFile()
  if (r.profiles) {
    profilesCache = r.profiles
    if (r.added) profileSelectedId = r.profiles[r.profiles.length - 1].id
  }
  renderProfilePicker()
  const lines: string[] = []
  if (r.added) lines.push(t('✅ Загружено профилей: {n}', { n: r.added }))
  if (r.errors?.length) lines.push(...r.errors.map((e) => '⚠ ' + e))
  profileStatus(lines.join('\n'), !r.added && Boolean(r.errors?.length))
}

async function applyProfile(p: VenueProfile): Promise<void> {
  const s = getState()
  const groups = p.groups.filter((g) => profileGroupsSel.has(g))
  if (!groups.length) return profileStatus(t('В профиле нет ничего из отмеченного'), true)
  const screens = groups.includes('screens')
  if (screens && (s.layout !== p.settings.layout || s.audienceWindowed !== p.settings.audienceWindowed)) {
    const ok = window.confirm(
      t('Профиль «{name}» меняет раскладку экранов — окна зала и суфлёра пересоздадутся. Применить?', { name: p.name }),
    )
    if (!ok) return
  }
  profileStatus(t('Применяю…'))
  const r = await window.api.profiles.apply(p.id, groups)
  if (!r.ok) return profileStatus(r.error, true)
  if (groups.includes('midi')) void initializeMidi().catch(() => undefined)
  const warnings = r.audio ? await applyProfileAudio(r.audioMain, r.audioPreview) : []
  const done = t('✅ Из профиля «{name}» применено: {groups}', { name: r.name, groups: groupsText(r.groups) })
  profileStatus([done, ...warnings.map((w) => '⚠ ' + w)].join('\n'))
}

/**
 * Звук из профиля: выход ищется по имени (id — только если совпало и имя).
 * Не нашёлся — не трогаем, как решил Азат: лучше старый выход и предупреждение,
 * чем эфир, внезапно ушедший в системный динамик.
 */
async function applyProfileAudio(
  main: ProfileAudioOutput | null,
  preview: ProfileAudioOutput | null,
): Promise<string[]> {
  const warnings: string[] = []
  const outs = main || preview ? await listAudioOutputs().catch(() => [] as MediaDeviceInfo[]) : []
  const find = (want: ProfileAudioOutput): MediaDeviceInfo | undefined =>
    outs.find((d) => d.deviceId === want.id && d.label === want.label) ?? outs.find((d) => d.label === want.label)
  if (!main) await window.api.audio.setOutput(null)
  else {
    const d = find(main)
    if (d) await window.api.audio.setOutput(d.deviceId)
    else warnings.push(t('Нет выхода «{name}» — звук эфира оставлен как был', { name: main.label }))
  }
  if (!preview) await window.api.audio.setPreviewOutput(null)
  else {
    const d = find(preview)
    if (d) await window.api.audio.setPreviewOutput(d.deviceId)
    else warnings.push(t('Нет выхода «{name}» — предпрослушка оставлена как была', { name: preview.label }))
  }
  return warnings
}

function wireProfilesSection(): void {
  $('profile-save').addEventListener('click', () => void saveNewProfile())
  $('profile-name').addEventListener('keydown', (e) => {
    e.stopPropagation()
    if ((e as KeyboardEvent).key === 'Enter') void saveNewProfile()
  })
  $('profile-import').addEventListener('click', () => void importProfiles())
  $('profile-select').addEventListener('change', (e) => {
    profileSelectedId = (e.target as HTMLSelectElement).value
    renderProfilePicker()
  })
  const withSelected = (fn: (p: VenueProfile) => Promise<void>) => () => {
    const p = selectedProfile()
    if (p) void fn(p)
  }
  $('profile-apply').addEventListener('click', withSelected(applyProfile))
  $('profile-update').addEventListener('click', withSelected(overwriteProfile))
  const menu = $('profile-menu')
  $('profile-more').addEventListener('click', (e) => {
    e.stopPropagation()
    menu.classList.toggle('hidden')
  })
  settingsModal.addEventListener('click', () => menu.classList.add('hidden'))
  menu.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLButtonElement>('button')?.dataset.act
    menu.classList.add('hidden')
    if (act === 'rename') startProfileRename()
    else if (act === 'export') withSelected(exportProfile)()
    else if (act === 'delete') withSelected(deleteProfile)()
  })
  const rename = $('profile-rename-input')
  rename.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if ((e as KeyboardEvent).key === 'Enter') void finishProfileRename(true)
    if ((e as KeyboardEvent).key === 'Escape') void finishProfileRename(false)
  })
  $('profile-rename-ok').addEventListener('click', () => void finishProfileRename(true))
  $('profile-rename-cancel').addEventListener('click', () => void finishProfileRename(false))
}

function closeSettings(): void {
  cancelHotkeyCapture()
  settingsWindow?.onClose()
  settingsModal.classList.add('hidden')
}

function renderUiSection(): void {
  const theme = getState().uiTheme
  settingsModal.querySelectorAll<HTMLInputElement>('input[name="ui-theme"]').forEach((r) => {
    r.checked = r.value === theme
  })
  // Галка — на выбранном языке (он может ждать перезапуска), плашка
  // «перезапустить» — пока выбранный не совпадает с тем, на котором работаем.
  void window.api.ui.getLang().then((lang) => {
    settingsModal.querySelectorAll<HTMLInputElement>('input[name="ui-lang"]').forEach((r) => {
      r.checked = r.value === lang
    })
    $('ui-lang-restart-row').classList.toggle('hidden', lang === getLang())
  })
}

async function renderLoSection(): Promise<void> {
  $('pptx-backend-row').classList.toggle('hidden', !['darwin', 'win32'].includes(window.api.platform))
  const backend = await window.api.pptx.backend()
  ;($('pptx-backend') as HTMLSelectElement).value = backend
  $('lo-settings-explainer').textContent = backend === 'powerpoint-static'
    ? t('PowerPoint готовит только PPTX. Для PPT, ODP и KEY нужен LibreOffice.')
    : t('LibreOffice превращает PPTX, PPT, ODP и KEY в PDF. Без него открываются только PDF, картинки и видео.')
  const status = $('lo-settings-status')
  const path = await window.api.soffice.current()
  status.textContent = backend === 'powerpoint-static'
    ? t('PowerPoint выбран для PPTX; LibreOffice остаётся для PPT, ODP и KEY.')
    : path ? t('✅ Найден: {path}', { path }) : t('⚠ Не найден — PPTX не откроются.')
  const pathsEl = $('lo-settings-paths')
  if (path || backend === 'powerpoint-static') {
    pathsEl.classList.add('hidden')
  } else {
    const paths = await window.api.soffice.paths()
    pathsEl.textContent = t('Искали здесь: {paths} — а также по PATH. Установить: libreoffice.org.', { paths: paths.join(' · ') })
    pathsEl.classList.remove('hidden')
  }
  const showPowerpoint = backend === 'powerpoint-static'
  $('powerpoint-location').classList.toggle('hidden', !showPowerpoint)
  if (showPowerpoint) {
    const { path: selected, version } = await window.api.pptx.powerpointStatus()
    $('powerpoint-reset').classList.toggle('hidden', !selected)
    $('powerpoint-location-status').textContent = version
      ? selected ? t('✅ Найден: {path}', { path: selected }) : t('PowerPoint найден автоматически.')
      : selected ? t('PowerPoint по этому пути не найден: {path}', { path: selected }) : t('PowerPoint не найден. Укажите, где он установлен.')
  }
  await renderPptxCacheStatus()
  await renderFontsSettings()
}

function formatCacheBytes(bytes: number): string {
  const unit = bytes >= 1024 ** 3 ? 'gigabyte' : bytes >= 1024 ** 2 ? 'megabyte' : 'kilobyte'
  const divisor = unit === 'gigabyte' ? 1024 ** 3 : unit === 'megabyte' ? 1024 ** 2 : 1024
  return new Intl.NumberFormat(getLang() === 'ru' ? 'ru-RU' : 'en-US', {
    style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1,
  }).format(bytes / divisor)
}

async function renderPptxCacheStatus(): Promise<void> {
  const status = $('pptx-cache-status')
  const button = $<HTMLButtonElement>('pptx-cache-clear')
  try {
    const stats = await window.api.pptx.cacheStats()
    status.textContent = t('Размер: {size}. Открытые презентации: {open}.', {
      size: formatCacheBytes(stats.bytes), open: formatCacheBytes(stats.protectedBytes),
    })
    button.disabled = stats.bytes <= stats.protectedBytes
  } catch {
    status.textContent = t('Не удалось прочитать кэш презентаций')
    button.disabled = true
  }
}

/** Строка «Шрифты из презентаций» в Настройки → PPTX / LibreOffice (только мак). */
async function renderFontsSettings(): Promise<void> {
  const info = await window.api.fonts.info()
  $('fonts-settings').classList.toggle('hidden', !info.supported)
  $('fonts-settings-status').textContent =
    info.added > 0
      ? t('Добавлено файлов: {n}. Лежат в папке шрифтов пользователя, «Убрать» стирает только их.', { n: info.added })
      : t('Ничего не добавлено. Шрифты, которые принесли с презентацией, можно добавить сюда или из окошка у значка ⚠.')
  ;($('fonts-settings-remove') as HTMLButtonElement).disabled = info.added === 0
}

function openSettings(section: SettingsSection = 'screens'): void {
  if (!settingsWired) {
    settingsWired = true
    settingsModal.querySelectorAll<HTMLButtonElement>('.settings-nav button').forEach((b) => {
      b.addEventListener('click', () => showSettingsSection(b.dataset.section as SettingsSection))
    })
    $('settings-close').addEventListener('click', closeSettings)
    settingsWindow = setupSettingsWindow(settingsModal, closeSettings)
    wireProfilesSection()
    for (const id of ['timer-font', 'at-font']) setupTimerFontBrowsing($<HTMLSelectElement>(id))
    $('timer-font').addEventListener('change', () => void window.api.timer.setFont(($('timer-font') as HTMLSelectElement).value))
    for (const id of ['timer-font-add', 'at-font-add']) $(id).addEventListener('click', async () => {
      await addFontsFromDialog()
      await refreshTimerFonts(true)
    })
    for (const id of ['timer-font-refresh', 'at-font-refresh']) $(id).addEventListener('click', () => void refreshTimerFonts(true))
    settingsModal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSettings()
    })
    settingsModal.querySelectorAll<HTMLInputElement>('input[name="ui-theme"]').forEach((r) => {
      r.addEventListener('change', () => { if (r.checked) void window.api.ui.setTheme(r.value as UiTheme) })
    })
    settingsModal.querySelectorAll<HTMLInputElement>('input[name="ui-lang"]').forEach((r) => {
      r.addEventListener('change', async () => {
        if (!r.checked) return
        await window.api.ui.setLang(r.value as Lang)
        renderUiSection()
      })
    })
    $('ui-lang-restart').addEventListener('click', () => void window.api.ui.relaunch())
    $('powerpoint-pick').addEventListener('click', async () => {
      try {
        const result = await window.api.pptx.pickPowerpoint()
        if (result === 'invalid') showBanner(t('Выберите Microsoft PowerPoint.app или POWERPNT.EXE.'), 7000)
        if (result === 'ok') await renderLoSection()
      } catch (error) { folderError(error) }
    })
    $('powerpoint-reset').addEventListener('click', async () => {
      try {
        await window.api.pptx.resetPowerpoint()
        await renderLoSection()
      } catch (error) { folderError(error) }
    })
    $('lo-settings-install').addEventListener('click', showLoModal)
    $('pptx-backend').addEventListener('change', async () => {
      try {
        await window.api.pptx.setBackend(($('pptx-backend') as HTMLSelectElement).value as 'libreoffice' | 'powerpoint-static')
      } catch (error) {
        showBanner(t('Не удалось выбрать импорт PPTX: {error}', { error: String(error) }), 7000)
      }
      void renderLoSection()
    })
    $('pptx-rebuild-all').addEventListener('click', () => {
      const backend = $<HTMLSelectElement>('pptx-backend').value === 'powerpoint-static' ? 'powerpoint-static' : 'libreoffice'
      void rebuildPlaylistPptx(backend)
    })
    $('lo-settings-recheck').addEventListener('click', async () => {
      await recheckLibreOffice()
      void renderLoSection()
    })
    $('lo-settings-pick').addEventListener('click', async () => {
      await pickLibreOffice()
      void renderLoSection()
    })
    $('pptx-cache-open').addEventListener('click', async () => {
      try {
        const result = await window.api.pptx.openCacheFolder()
        if (!result.ok) showBanner(t('Не удалось открыть папку кэша: {error}', { error: result.error ?? '' }), 7000)
      } catch {
        showBanner(t('Не удалось открыть папку кэша'), 7000)
      }
    })
    $('pptx-cache-clear').addEventListener('click', async () => {
      const button = $<HTMLButtonElement>('pptx-cache-clear')
      button.disabled = true
      try {
        const result = await window.api.pptx.clearCache()
        if (result.ok) showBanner(t('Освобождено: {size}', { size: formatCacheBytes(result.clearedBytes ?? 0) }), 5000)
        else if (!result.cancelled) showBanner(t('Ошибка: {error}', { error: result.error ?? '' }), 7000)
      } catch {
        showBanner(t('Не удалось очистить кэш презентаций'), 7000)
      }
      await renderPptxCacheStatus()
    })
    $('fonts-settings-add').addEventListener('click', async () => {
      if ((await addFontsFromDialog()) === 'added') {
        showBanner(t('Шрифты добавлены. Чтобы презентация их подхватила, нажми «Пересобрать» у значка ⚠'), 8000)
      }
      void renderFontsSettings()
    })
    $('fonts-settings-remove').addEventListener('click', async () => {
      const res = await window.api.fonts.remove()
      if (!res.ok) showBanner(t('Ошибка: {error}', { error: res.error ?? '' }), 8000)
      else showBanner(t('Убрано шрифтов: {n}', { n: res.removed ?? 0 }), 5000)
      void renderFontsSettings()
    })
  }
  wireRemoteSection(getState().remote)
  wireOmtSection(getState().omt)
  wireNdiSection(getState().ndi)
  wireSyphonSection(getState().syphon)
  wireSyphonSection(getState().syphonPrompter, true)
  showSettingsSection(section)
  settingsModal.classList.remove('hidden')
  settingsWindow?.onOpen()
}

// ── Суфлёр (раздел «Настройки → Суфлёр») ────────────────────────────────────
// Макет экрана суфлёра в его пропорциях. Таймер тащится мышкой (→ режим
// 'free', центр в долях экрана), размер — уголком или колёсиком (timerScale).
// Геометрия копирует CSS суфлёра: кегль 88px·scale, поля 14/24px·scale,
// угловые отступы 24px — всё умножено на k = высота макета / высота экрана.

let prompterScreenH = 1080
/** Суфлёр тянет свой сплиттер — состояние не должно перебивать переменную на ходу. */
let speakerSplitterDragging = false
let prompterWired = false
let prompterTextTimer: number | null = null

async function openPrompterSection(): Promise<void> {
  const state = getState()
  const displays = await window.api.displays.list().catch(() => [] as DisplayInfo[])
  const id = state.displayMap.speaker
  const d = displays.find((x) => x.id === id)
  const w = d?.bounds.width ?? 1920
  const h = d?.bounds.height ?? 1080
  prompterScreenH = h
  $('prompter-stage').style.setProperty('--ps-ratio', `${w} / ${h}`)
  if (!prompterWired) wirePrompterMock()
  renderPrompterMock(getState())
  if (prompterTextTimer) window.clearInterval(prompterTextTimer)
  prompterTextTimer = window.setInterval(() => {
    if (settingsModal.classList.contains('hidden')) {
      window.clearInterval(prompterTextTimer!)
      prompterTextTimer = null
      return
    }
    const s = getState()
    $('prompter-timer').firstChild!.textContent = timerView(s.timer, s.timerMode).text
  }, 500)
}

/**
 * Переменные суфлёра из состояния: цвет таймера, колонки, сообщение спикеру.
 * Ставятся во всех окнах (в чужих они просто не используются).
 */
function applyPrompterVars(state: AppState): void {
  const root = document.documentElement.style
  root.setProperty('--speaker-timer-font', timerFontCss(state.timerFont))
  syncTimerFontSelect('timer-font', state.timerFont)
  root.setProperty('--speaker-toolbar-scale', String(state.speakerToolbarScale))
  const c = state.timerColor
  const setOrClear = (name: string, v: string | null): void => {
    if (v) root.setProperty(name, v)
    else root.removeProperty(name)
  }
  setOrClear('--speaker-timer-green', c)
  setOrClear('--speaker-timer-yellow', c && !state.timerWarnColors ? c : null)
  setOrClear('--speaker-timer-red', c && !state.timerWarnColors ? c : null)
  if (!speakerSplitterDragging) {
    root.setProperty('--speaker-sidebar', `${state.speakerLayout.sidebarPct}%`)
    setOrClear('--speaker-next-h', state.speakerLayout.nextPct === null ? null : `${state.speakerLayout.nextPct}%`)
  }
  const m = state.speakerMsgLayout
  root.setProperty('--msg-scale', String(m.scale))
  if (m.pos) {
    document.body.dataset.msgFree = '1'
    root.setProperty('--msg-x', String(m.pos.x))
    root.setProperty('--msg-y', String(m.pos.y))
  } else {
    delete document.body.dataset.msgFree
  }
}

/** Цвет цифр на макете — ровно как на суфлёре. */
function prompterTimerColor(state: AppState, color: TimerView['color']): string {
  const c = state.timerColor
  if (c && (color === 'green' || !state.timerWarnColors)) return c
  if (color === 'neutral') return '#fff'
  return `var(--timer-${color})`
}

// Зоны макета (доли), пересчитываются из speakerLayout.

function renderPrompterMock(state: AppState): void {
  const stage = $('prompter-stage')
  const el = $('prompter-timer')
  const msg = $('prompter-msg')
  const H = stage.clientHeight
  const W = stage.clientWidth
  if (!H) return
  const k = H / prompterScreenH

  const toolbarScale = state.speakerToolbarScale
  $<HTMLInputElement>('prompter-toolbar-scale').value = String(Math.round(toolbarScale * 100))
  $('prompter-toolbar-value').textContent = `${Math.round(toolbarScale * 100)}%`
  const toolbar = $('prompter-toolbar')
  toolbar.replaceChildren(...[slideCounter, slideRemaining, nextSpeakerEl].map((source) => {
    const copy = source.cloneNode(true) as HTMLElement
    copy.removeAttribute('id')
    const base = source === slideRemaining ? (source.classList.contains('big') ? 38 : 14)
      : source === slideCounter && source.classList.contains('video') ? 24 : 18
    copy.style.fontSize = `${base * toolbarScale * k}px`
    return copy
  }))
  toolbar.style.gap = `${8 * k}px ${14 * toolbarScale * k}px`
  toolbar.style.padding = `${8 * k}px ${16 * k}px`
  toolbar.style.minHeight = '0'
  toolbar.classList.toggle('masked', isFullTimer(state.timerPosition))
  const top = Math.min(0.9, (toolbar.offsetHeight + 16 * k) / H)
  const contentH = Math.max(0, 1 - top - 16 * k / H)

  // Колонки: слайд | «Дальше» / «Заметки»
  const side = state.speakerLayout.sidebarPct / 100
  const next = (state.speakerLayout.nextPct ?? 50) / 100
  const zone = (sel: string, l: number, t: number, w: number, h: number): void => {
    const z = stage.querySelector<HTMLElement>(sel)!
    z.style.left = `${l * 100}%`
    z.style.top = `${t * 100}%`
    z.style.width = `${w * 100}%`
    z.style.height = `${h * 100}%`
  }
  zone('.ps-slide', 0.01, top, 1 - side - 0.02, contentH)
  zone('.ps-next', 1 - side, top, side - 0.01, contentH * next - 0.005)
  zone('.ps-notes', 1 - side, top + contentH * next + 0.005, side - 0.01, contentH * (1 - next) - 0.005)
  const vdiv = stage.querySelector<HTMLElement>('.ps-vdiv')!
  vdiv.style.left = `${(1 - side - 0.005) * 100}%`
  vdiv.style.top = `${top * 100}%`
  vdiv.style.height = `${contentH * 100}%`
  const hdiv = stage.querySelector<HTMLElement>('.ps-hdiv')!
  hdiv.style.left = `${(1 - side) * 100}%`
  hdiv.style.width = `${(side - 0.01) * 100}%`
  hdiv.style.top = `${(top + contentH * next) * 100}%`

  // Сообщение спикеру
  if (!msg.classList.contains('dragging')) {
    const ml = state.speakerMsgLayout
    msg.firstChild!.textContent = state.speakerMessage || state.speakerMsgPresets[0] || t('Сообщение спикеру')
    msg.classList.toggle('idle', !state.speakerMessage)
    // В «только таймер» суфлёр сообщение не показывает — на макете оно едва видно.
    const masked = isFullTimer(state.timerPosition)
    msg.classList.toggle('masked', masked)
    msg.title = masked ? t('В режиме «только таймер» сообщение на суфлёре скрыто') : t('Потяни — положение; уголок или колёсико — размер')
    msg.style.fontSize = `${64 * ml.scale * k}px`
    msg.style.padding = `${20 * ml.scale * k}px ${44 * ml.scale * k}px`
    msg.style.borderRadius = `${16 * ml.scale * k}px`
    const mh = msg.offsetHeight
    msg.style.left = `${(ml.pos ? ml.pos.x : 0.5) * W}px`
    msg.style.top = `${ml.pos ? ml.pos.y * H : 64 * k + mh / 2}px`
  }

  // Таймер
  if (el.classList.contains('dragging')) return
  const sc = state.timerScale
  const pos = state.timerPosition
  const view = timerView(state.timer, state.timerMode)
  el.firstChild!.textContent = view.text
  el.style.color = prompterTimerColor(state, view.color)
  el.style.fontFamily = timerFontCss(state.timerFont)
  el.classList.toggle('off', pos === 'hidden')
  el.classList.toggle('full', pos === 'full' || pos === 'full-noflash')
  el.style.fontSize = `${88 * sc * k}px`
  el.style.padding = `${14 * sc * k}px ${24 * sc * k}px`
  const m = 24 * k
  const bw = el.offsetWidth
  const bh = el.offsetHeight
  let cx: number
  let cy: number
  if (pos === 'full' || pos === 'full-noflash') {
    el.style.fontSize = `${Math.min(0.46 * H * sc, 0.8 * H)}px`
    el.style.padding = '0'
    cx = W / 2
    cy = H / 2
  } else if (pos === 'free' || pos === 'hidden') {
    cx = state.timerFree.x * W
    cy = state.timerFree.y * H
  } else {
    cx = pos.endsWith('left') ? m + bw / 2 : W - m - bw / 2
    cy = pos.startsWith('top') ? m + bh / 2 : H - m - bh / 2
  }
  el.style.left = `${cx}px`
  el.style.top = `${cy}px`

  // Отметка выбранного цвета
  document.querySelectorAll<HTMLButtonElement>('#timer-color-swatches .color-swatch').forEach((b) => {
    b.classList.toggle('active', (b.dataset.color || null) === state.timerColor)
  })
  const warn = document.getElementById('timer-warn-colors') as HTMLInputElement | null
  if (warn) warn.checked = state.timerWarnColors
}

function wirePrompterMock(): void {
  prompterWired = true
  const stage = $('prompter-stage')
  const timerEl = $('prompter-timer')
  const msgEl = $('prompter-msg')
  let lastSent = 0
  const throttled = (fn: () => void): void => {
    const now = performance.now()
    if (now - lastSent > 40) {
      lastSent = now
      fn()
    }
  }
  const clampCenter = (el: HTMLElement, cx: number, cy: number): [number, number] => {
    const W = stage.clientWidth
    const H = stage.clientHeight
    const hw = Math.min(el.offsetWidth / 2, W / 2)
    const hh = Math.min(el.offsetHeight / 2, H / 2)
    return [Math.min(W - hw, Math.max(hw, cx)) / W, Math.min(H - hh, Math.max(hh, cy)) / H]
  }
  const clampScale = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v))

  /** Перетаскивание плашки: центр за курсором, координаты — доли макета. */
  const draggable = (el: HTMLElement, canDrag: () => boolean, send: (x: number, y: number) => void): void => {
    el.tabIndex = 0
    el.addEventListener('keydown', (event) => {
      const direction: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
      const delta = direction[event.key]
      if (!delta || !canDrag()) return
      event.preventDefault()
      event.stopPropagation()
      const step = (event.shiftKey ? 10 : 1) * stage.clientHeight / prompterScreenH
      const [x, y] = clampCenter(el, parseFloat(el.style.left) + delta[0] * step, parseFloat(el.style.top) + delta[1] * step)
      el.style.left = `${x * stage.clientWidth}px`
      el.style.top = `${y * stage.clientHeight}px`
      send(x, y)
    })
    const handle = el.querySelector<HTMLElement>('.pt-handle')!
    el.addEventListener('pointerdown' , (e) => {
      if (e.button !== 0 || e.target === handle || !canDrag()) return
      e.preventDefault()
      el.focus({ preventScroll: true })
      el.setPointerCapture(e.pointerId)
      el.classList.add('dragging')
      const r = el.getBoundingClientRect()
      const offX = e.clientX - (r.left + r.width / 2)
      const offY = e.clientY - (r.top + r.height / 2)
      const at = (ev: PointerEvent): [number, number] => {
        const s = stage.getBoundingClientRect()
        return clampCenter(el, ev.clientX - offX - s.left, ev.clientY - offY - s.top)
      }
      const move = (ev: PointerEvent): void => {
        const [x, y] = at(ev)
        el.style.left = `${x * stage.clientWidth}px`
        el.style.top = `${y * stage.clientHeight}px`
        throttled(() => send(x, y))
      }
      const up = (ev: PointerEvent): void => {
        el.removeEventListener('pointermove', move)
        el.removeEventListener('pointerup', up)
        el.classList.remove('dragging')
        const [x, y] = at(ev)
        send(x, y)
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', up)
    })
  }

  /** Уголок плашки: ширина за курсором, масштаб пропорционально (центр на месте → ×2). */
  const resizable = (el: HTMLElement, get: () => number, send: (v: number) => void, min: number, max: number): void => {
    const handle = el.querySelector<HTMLElement>('.pt-handle')!
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      handle.setPointerCapture(e.pointerId)
      const startX = e.clientX
      const startW = el.offsetWidth
      const start = get()
      const calc = (ev: PointerEvent): number =>
        clampScale((start * (startW + (ev.clientX - startX) * 2)) / startW, min, max)
      const move = (ev: PointerEvent): void => throttled(() => send(calc(ev)))
      const up = (ev: PointerEvent): void => {
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', up)
        send(calc(ev))
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', up)
    })
  }

  // Таймер
  draggable(timerEl, () => !isFullTimer(getState().timerPosition), (x, y) => void window.api.timer.setFree(x, y))
  resizable(timerEl, () => getState().timerScale, (v) => void window.api.timer.setScale(v), 0.3, 4)

  // Сообщение спикеру
  const setMsg = (patch: Partial<AppState['speakerMsgLayout']>): void =>
    void window.api.speakerMessage.setLayout({ ...getState().speakerMsgLayout, ...patch })
  draggable(msgEl, () => true, (x, y) => setMsg({ pos: { x, y } }))
  resizable(msgEl, () => getState().speakerMsgLayout.scale, (v) => setMsg({ scale: v }), 0.3, 3)
  $('prompter-timer-reset').addEventListener('click', () => { void window.api.timer.resetStyle().catch(error => showBanner(String(error))) })
  $('prompter-msg-reset').addEventListener('click', () => setMsg({ pos: null, scale: 1 }))

  // Колёсико: над сообщением — его размер, в остальном макете — таймер.
  stage.addEventListener('wheel', (e) => {
    e.preventDefault()
    const step = e.deltaY < 0 ? 0.05 : -0.05
    if (msgEl.contains(e.target as Node)) {
      setMsg({ scale: clampScale(getState().speakerMsgLayout.scale + step, 0.3, 3) })
    } else {
      void window.api.timer.setScale(getState().timerScale + step)
    }
  }, { passive: false })

  // Границы колонок
  const setLayout = (patch: Partial<AppState['speakerLayout']>): void =>
    void window.api.prompter.setLayout({ ...getState().speakerLayout, ...patch })
  const divDrag = (div: HTMLElement, calc: (ev: PointerEvent, s: DOMRect) => Partial<AppState['speakerLayout']>): void => {
    div.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      div.setPointerCapture(e.pointerId)
      div.classList.add('dragging')
      const move = (ev: PointerEvent): void => throttled(() => setLayout(calc(ev, stage.getBoundingClientRect())))
      const up = (ev: PointerEvent): void => {
        div.removeEventListener('pointermove', move)
        div.removeEventListener('pointerup', up)
        div.classList.remove('dragging')
        setLayout(calc(ev, stage.getBoundingClientRect()))
      }
      div.addEventListener('pointermove', move)
      div.addEventListener('pointerup', up)
    })
  }
  divDrag(stage.querySelector<HTMLElement>('.ps-vdiv')!, (ev, s) => ({
    sidebarPct: clampScale(((s.right - ev.clientX) / s.width) * 100, 18, 60),
  }))
  divDrag(stage.querySelector<HTMLElement>('.ps-hdiv')!, (ev, s) => {
    const margin = 16 * stage.clientHeight / prompterScreenH
    const top = $('prompter-toolbar').offsetHeight + margin
    const height = Math.max(1, stage.clientHeight - top - margin)
    return { nextPct: clampScale(((ev.clientY - s.top - top) / height) * 100, 15, 85) }
  })
  const toolbarScaleInput = $<HTMLInputElement>('prompter-toolbar-scale')
  const sendToolbarScale = (): void => { void window.api.prompter.setToolbarScale(Number(toolbarScaleInput.value) / 100) }
  toolbarScaleInput.addEventListener('input', sendToolbarScale)
  toolbarScaleInput.addEventListener('change', sendToolbarScale)
  $('prompter-layout-reset').addEventListener('click', () => setLayout({ sidebarPct: 37, nextPct: null }))

  // Цвет таймера: пресеты, «Свой…» — системная палитра (круг оттенков на маке).
  document.querySelectorAll<HTMLButtonElement>('#timer-color-swatches .color-swatch').forEach((b) => {
    b.addEventListener('click', () => void window.api.timer.setColor(b.dataset.color || null))
  })
  const picker = $<HTMLInputElement>('timer-color-input')
  picker.value = getState().timerColor ?? '#3fce7c'
  picker.addEventListener('pointerdown', () => { picker.value = getState().timerColor ?? '#3fce7c' })
  picker.addEventListener('input', () => throttled(() => void window.api.timer.setColor(picker.value)))
  picker.addEventListener('change', () => void window.api.timer.setColor(picker.value))
  $<HTMLInputElement>('timer-warn-colors').addEventListener('change', (e) => {
    void window.api.timer.setWarnColors((e.target as HTMLInputElement).checked)
  })

  // Макет меняет ширину вместе с окном настроек — пересчитать геометрию.
  new ResizeObserver(() => renderPrompterMock(getState())).observe(stage)
}

// ── MIDI (раздел «Настройки → MIDI») ─────────────────────────────────────────
// Один обработчик на порт слушает MIDI и вне настроек.
let midiAccess: MIDIAccess | null = null
let midiAccessRequest: Promise<MIDIAccess> | null = null
let midiEnabled: string[] = []
const midiDots = new Map<MIDIInput, HTMLElement>()
const midiHeld = new Map<MIDIInput, Set<string>>()

async function initializeMidi(): Promise<void> {
  midiEnabled = await window.api.midi.getEnabled()
  if (!navigator.requestMIDIAccess) throw new Error(t('MIDI в этой сборке недоступен.'))
  midiAccessRequest ??= navigator.requestMIDIAccess({ sysex: false }).catch(error => {
    midiAccessRequest = null
    throw error
  })
  const access = await midiAccessRequest
  if (midiAccess === access) return
  midiAccess = access
  access.onstatechange = () => {
    connectMidiInputs(access)
    if (!settingsModal.classList.contains('hidden') &&
        settingsModal.querySelector('[data-section="midi"]:not(.hidden).settings-section')) renderMidiList()
  }
  connectMidiInputs(access)
}

function connectMidiInputs(access: MIDIAccess): void {
  const connected = new Set([...access.inputs.values()].filter(input => input.state === 'connected'))
  for (const input of midiHeld.keys()) {
    if (connected.has(input)) continue
    input.onmidimessage = null
    midiHeld.delete(input)
    midiDots.delete(input)
  }
  for (const input of connected) {
    if (midiHeld.has(input)) continue
    const held = new Set<string>()
    midiHeld.set(input, held)
    input.onmidimessage = event => {
      const dot = midiDots.get(input)
      if (dot && !settingsModal.classList.contains('hidden')) {
        dot.classList.add('hit')
        requestAnimationFrame(() => requestAnimationFrame(() => dot.classList.remove('hit')))
      }
      const port = input.name
      if (!port || !event.data) return
      const cc = midiFaderMessage(port, event.data)
      if (capturingMidi === volumeAction.id) {
        if (!cc || !midiEnabled.includes(port)) return
        cancelHotkeyCapture()
        try { saveMidiHotkey(volumeAction.id, cc.button) } catch (error) { folderError(error) }
        renderHotkeysSection()
        return
      }
      const volumeBinding = midiHotkeys.get(volumeAction.id)
      if (!capturingMidi && cc && volumeBinding && midiButtonKey(cc.button) === midiButtonKey(volumeBinding)) {
        if (!midiEnabled.includes(port)) return
        const volume = document.querySelector<HTMLInputElement>('.audio-player-volume')
        if (volume) {
          volume.valueAsNumber = cc.position * 100
          volume.dispatchEvent(new Event('input'))
        }
        return
      }
      const message = midiButtonMessage(port, event.data)
      if (!message) return
      const key = midiButtonKey(message.button)
      if (!message.down) {
        held.delete(key)
        return
      }
      if (!midiEnabled.includes(port) || held.has(key)) return
      held.add(key)
      if (capturingMidi) {
        const action = capturingMidi
        cancelHotkeyCapture()
        try {
          saveMidiHotkey(action, message.button)
          if (isMidiPlaylistAction(action)) showBanner(t('MIDI назначен: {button}', { button: midiHotkeyLabel(message.button) }))
        } catch (error) { folderError(error) }
        renderHotkeysSection()
        return
      }
      if (!settingsModal.classList.contains('hidden')) return
      for (const [action, button] of midiHotkeys) {
        if (midiButtonKey(button) !== key) continue
        if (action.startsWith(midiOverlayPrefix)) {
          void toggleDxvOverlay(action.slice(midiOverlayPrefix.length))
        } else if (action.startsWith(midiPlaylistPrefix)) {
          const id = action.slice(midiPlaylistPrefix.length)
          if (getState().playlist.some(item => item.id === id)) {
            void window.api.playlist.activateLive(id, true).then(result => {
              if (result.needsLibreOffice) showLoModal()
              else if (!result.ok && result.error) showBanner(t('Ошибка: {error}', { error: result.error }))
            }).catch(folderError)
          }
        } else {
          dispatchHotkey(action)
        }
        break
      }
    }
  }
}

async function renderMidiSection(): Promise<void> {
  const status = $('midi-status')
  try {
    await initializeMidi()
    renderMidiList()
  } catch (err) {
    status.textContent = t('Нет доступа к MIDI: {error}', { error: err instanceof Error ? err.message : String(err) })
  }
}

function renderMidiList(): void {
  const list = $('midi-list')
  const status = $('midi-status')
  if (!midiAccess) return
  const inputs = [...midiAccess.inputs.values()].filter((i) => i.state === 'connected')
  const names = new Set(inputs.map((i) => i.name ?? ''))
  list.textContent = ''
  midiDots.clear()

  const row = (name: string, meta: string, present: boolean, input?: MIDIInput): void => {
    const el = document.createElement('label')
    el.className = 'midi-row' + (present ? '' : ' gone')
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = midiEnabled.includes(name)
    cb.onchange = () => {
      midiEnabled = cb.checked ? [...new Set([...midiEnabled, name])] : midiEnabled.filter((n) => n !== name)
      void window.api.midi.setEnabled(midiEnabled)
    }
    const dot = document.createElement('span')
    dot.className = 'midi-dot'
    const title = document.createElement('span')
    title.className = 'midi-name'
    title.textContent = name
    const info = document.createElement('span')
    info.className = 'midi-meta'
    info.textContent = meta
    el.append(cb, dot, title, info)
    list.append(el)
    if (input) midiDots.set(input, dot)
  }

  for (const i of inputs) row(i.name ?? t('без имени'), i.manufacturer ?? '', true, i)
  // Отмеченные, но сейчас не подключённые — чтобы галка не пропадала,
  // пока устройство едет в кейсе.
  for (const n of midiEnabled.filter((x) => !names.has(x))) row(n, t('не подключено'), false)

  status.textContent = inputs.length
    ? t('Подключено устройств: {n}. Отмечено: {checked}.', { n: inputs.length, checked: midiEnabled.filter((n) => names.has(n)).length })
    : t('MIDI-устройств не найдено. Подключи контроллер — список обновится сам.')
}

// ── Внешнее управление (Stream Deck / Companion / OSC, main/remote/) ─────────
// В отличие от остальной модалки применяется сразу: оператор включает, видит
// статус «работает» или «порт занят» и тут же открывает список команд.

function wireRemoteSection(remote: RemoteStatus): void {
  const toggle = $<HTMLInputElement>('remote-toggle')
  const httpPort = $<HTMLInputElement>('remote-http-port')
  const oscPort = $<HTMLInputElement>('remote-osc-port')
  const lan = $<HTMLInputElement>('remote-lan')
  const networkAuth = $<HTMLInputElement>('remote-network-auth')
  const keyStatus = $<HTMLElement>('remote-key-status')
  const companion = $<HTMLInputElement>('remote-companion')
  const companionHost = $<HTMLInputElement>('remote-companion-host')
  toggle.checked = remote.enabled
  companion.checked = remote.companionPush
  companionHost.value = remote.companionHost
  httpPort.value = String(remote.httpPort)
  oscPort.value = String(remote.oscPort)
  lan.checked = remote.lan
  networkAuth.checked = remote.networkAuth === true
  renderRemoteStatus(remote)

  const commit = async (): Promise<void> => {
    const res = await window.api.remote.configure({
      enabled: toggle.checked,
      httpPort: Number(httpPort.value),
      oscPort: Number(oscPort.value),
      lan: lan.checked,
      networkAuth: networkAuth.checked,
      companionPush: companion.checked,
      companionHost: companionHost.value,
    })
    if (!res.ok) {
      networkAuth.checked = getState().remote.networkAuth === true
      renderRemoteStatus(getState().remote, res.error)
      return
    }
    // Мусор в порту main заменил прежним значением — показываем, что реально стоит.
    httpPort.value = String(res.status.httpPort)
    oscPort.value = String(res.status.oscPort)
    companionHost.value = res.status.companionHost
    networkAuth.checked = res.status.networkAuth === true
  }
  toggle.onchange = () => void commit()
  lan.onchange = () => void commit()
  networkAuth.onchange = () => void commit()
  $<HTMLButtonElement>('remote-copy-key').onclick = async () => {
    const result = await window.api.remote.copyAccessKey()
    keyStatus.textContent = result.ok ? t('Ключ скопирован. Вставьте его в настройках подключения Companion.') : result.error ?? t('Не удалось скопировать ключ.')
  }
  httpPort.onchange = () => void commit()
  oscPort.onchange = () => void commit()
  companion.onchange = () => void commit()
  companionHost.onchange = () => void commit()
  for (const input of [httpPort, oscPort, companionHost]) {
    input.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') input.blur()
    }
  }
  $<HTMLButtonElement>('remote-help').onclick = () => void window.api.remote.openHelp()
  $<HTMLButtonElement>('remote-companion-page').onclick = () => void window.api.remote.saveCompanionPage()
}

// ── Выходы OMT (main/omt/) ───────────────────────────────────────────────────
// Применяется сразу; статус (получатели, эфир у vMix) приходит в state.omt.

function omtRows(): Array<{
  id: OmtOutputId
  row: HTMLElement
  on: HTMLInputElement
  name: HTMLInputElement
  size: HTMLSelectElement
  fps: HTMLSelectElement
  status: HTMLElement
}> {
  return Array.from(document.querySelectorAll<HTMLElement>('#omt-section .omt-row')).map((row) => ({
    id: row.dataset.omt as OmtOutputId,
    row,
    on: row.querySelector<HTMLInputElement>('.omt-on')!,
    name: row.querySelector<HTMLInputElement>('.omt-name')!,
    size: row.querySelector<HTMLSelectElement>('.omt-size')!,
    fps: row.querySelector<HTMLSelectElement>('.omt-fps')!,
    status: row.querySelector<HTMLElement>('.omt-status')!,
  }))
}

function wireOmtSection(omt: OmtStatus): void {
  const rows = omtRows()
  const message = $<HTMLInputElement>('omt-timer-message')
  for (const r of rows) {
    r.on.checked = omt.enabled[r.id]
    r.name.value = omt.names[r.id]
    r.size.value = String(omt.sizes[r.id])
    r.fps.value = String(omt.fps[r.id])
  }
  const audio = $<HTMLInputElement>('omt-program-audio')
  audio.checked = omt.programAudio
  message.checked = omt.timerMessage
  renderOmtStatus(omt)
  const commit = async (): Promise<void> => {
    const current = getState().omt
    const enabled = { ...current.enabled }
    const names = { ...current.names }
    const sizes = { ...current.sizes }
    const fps = { ...current.fps }
    for (const r of rows) {
      enabled[r.id] = r.on.checked
      names[r.id] = r.name.value
      sizes[r.id] = Number(r.size.value) as OmtResolution
      fps[r.id] = Number(r.fps.value) as OmtFps
    }
    const res = await window.api.omt.configure({
      enabled,
      names,
      sizes,
      fps,
      programAudio: audio.checked,
      timerMessage: message.checked,
    })
    // Пустое имя, скобки, совпадение с соседним — main поправил: показываем, что реально стоит.
    for (const r of rows) r.name.value = res.status.names[r.id]
  }
  message.onchange = () => void commit()
  audio.onchange = () => void commit()
  for (const r of rows) {
    r.on.onchange = () => void commit()
    r.name.onchange = () => void commit()
    r.size.onchange = () => void commit()
    r.fps.onchange = () => void commit()
    r.name.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') r.name.blur()
    }
  }
}

function renderOmtStatus(o: OmtStatus): void {
  for (const r of omtRows()) {
    const st = o.outputs[r.id]
    r.on.checked = o.enabled[r.id]
    if (document.activeElement !== r.name) r.name.value = o.names[r.id]
    if (document.activeElement !== r.size) r.size.value = String(o.sizes[r.id])
    if (document.activeElement !== r.fps) r.fps.value = String(o.fps[r.id])
    r.row.classList.toggle('off', !o.enabled[r.id])
    r.status.className = 'omt-status remote-status'
    r.status.title = st.address ?? ''
    if (st.state === 'error') {
      r.status.classList.add('error')
      r.status.textContent = o.available === false ? t('⚠ недоступно') : `⚠ ${st.error ?? ''}`
      continue
    }
    if (st.state !== 'on') {
      r.status.textContent = ''
      continue
    }
    r.status.classList.add('on')
    const parts = [t('● в сети')]
    parts.push(st.receivers > 0 ? t('смотрят: {n}', { n: st.receivers }) : t('никто не смотрит'))
    if (st.program) parts.push(t('в эфире'))
    else if (st.preview) parts.push(t('в превью'))
    r.status.textContent = parts.join(' · ')
  }
  $<HTMLInputElement>('omt-program-audio').checked = o.programAudio
  $<HTMLInputElement>('omt-timer-message').checked = o.timerMessage
  document.querySelector('.omt-sub[data-sub="timer"]')?.classList.toggle('off', !o.enabled.timer)
  document.querySelector('.omt-sub[data-sub="program"]')?.classList.toggle('off', !o.enabled.program)
  const err = document.getElementById('omt-error')
  if (err) {
    err.classList.toggle('hidden', o.available !== false)
    err.textContent = t('⚠ OMT недоступен на этом компьютере: {error}', { error: o.error ?? '' })
  }
}

function omtLabel(id: OmtOutputId): string {
  return id === 'timer' ? t('Таймер') : id === 'program' ? t('Зал') : t('Суфлёр')
}

// ── Syphon (main/syphon-gpu-audience.ts) ────────────────────────────────────
// Настройка одна: включён ли выход и как зовётся источник. Статус — фактический:
// requested enabled может быть true, пока выход заблокирован трансляцией или другой причиной.

function syphonReasonText(reason: SyphonReason | null): string {
  switch (reason) {
    case 'packaged': return t('в этой сборке видеовыход ещё не готов')
    case 'platform': return t('только macOS и Windows')
    case 'macos-version': return t('для Syphon нужна macOS 13 или новее')
    case 'native-missing': return t('не найден модуль видеовыхода')
    case 'synthetic': return t('включён тестовый GPU-режим')
    case 'cpu-bridge': return t('включён CPU-мост')
    case 'layout': return t('нужна раскладка Solo')
    case 'physical-audience': return t('открыт физический зал')
    case 'audience-lease': return t('выход зала уже занят')
    case 'stream': return t('идёт трансляция')
    case 'omt-program': return t('включён OMT «Зал»')
    case 'busy': return t('выход ещё завершает предыдущий кадр')
    case 'stop-timeout': return t('предыдущий кадр не завершился')
    case 'runtime': return t('внутренняя ошибка')
    case 'start-refused': return t('не удалось запустить')
    default: return t('неизвестная причина')
  }
}

function renderSyphonStatus(syphon: SyphonStatus, prompter = false): void {
  const prefix = prompter ? 'syphon-prompter' : 'syphon'
  const card = document.getElementById(prompter ? 'syphon-prompter-settings' : 'syphon-audience-settings')
  if (!card) return
  $('syphon-settings').classList.toggle('hidden', !['darwin', 'win32'].includes(window.api.platform))
  $('local-gpu-title').textContent = window.api.platform === 'win32' ? 'Spout' : 'Syphon'
  $('local-gpu-platform').textContent = window.api.platform === 'win32' ? 'Windows' : 'macOS'
  const enabled = $<HTMLInputElement>(`${prefix}-enabled`)
  const name = $<HTMLInputElement>(`${prefix}-name`)
  const status = $(`${prefix}-status`)
  const unavailable = syphon.state === 'unavailable'
  enabled.checked = syphon.enabled
  enabled.disabled = unavailable
  name.disabled = unavailable
  if (document.activeElement !== name) name.value = syphon.name
  card.classList.toggle('off', !syphon.enabled || syphon.state === 'off' ||
    syphon.state === 'blocked' || syphon.state === 'error')
  status.className = 'syphon-status remote-status'
  status.title = syphon.detail ?? ''
  if (syphon.state === 'on') {
    status.classList.add('on')
    status.textContent = t('Работает')
  } else if (syphon.state === 'starting') {
    status.textContent = t('Запускается…')
  } else if (syphon.state === 'off') {
    status.textContent = t('Выключено')
  } else if (syphon.state === 'blocked') {
    status.classList.add('warn')
    status.textContent = t('Не запущен: {reason}. Выключи и включи снова, когда причина уйдёт.', { reason: syphonReasonText(syphon.reason) })
  } else if (syphon.state === 'error') {
    status.classList.add('error')
    status.textContent = t('Ошибка: {error}', {
      error: syphon.detail ?? syphonReasonText(syphon.reason),
    })
  } else {
    status.classList.add('error')
    status.textContent = t('Недоступно: {reason}', { reason: syphonReasonText(syphon.reason) })
  }
}

async function showSpoutGraphicsHelp(): Promise<void> {
  if (window.api.platform !== 'win32') return
  const info = await window.api.spoutGraphicsHelp()
  const modal = $('spout-graphics-modal')
  const path = $<HTMLInputElement>('spout-exe-path')
  path.value = info.exePath
  path.onclick = () => path.select()
  const gpuChoice = $<HTMLSelectElement>('spout-gpu-choice')
  gpuChoice.replaceChildren(...info.options.map(option => {
    const mode = option.preference === 1 ? t('Энергосбережение') : t('Высокая производительность')
    return new Option(option.name ? `${option.name} — ${mode}` : mode, String(option.preference))
  }))
  gpuChoice.value = '2'
  const updateCommand = (): void => {
    $('spout-graphics-command').textContent = info.options.find(option => String(option.preference) === gpuChoice.value)!.powershell
    $('spout-command-copy').textContent = '⧉'
  }
  gpuChoice.onchange = updateCommand
  updateCommand()
  const close = (): void => {
    modal.classList.add('hidden')
    $('spout-graphics-help').focus()
  }
  for (const id of ['spout-exe-copy', 'spout-command-copy']) {
    const button = $(id)
    button.onclick = () => {
      const text = id === 'spout-exe-copy' ? path.value : $('spout-graphics-command').textContent ?? ''
      void navigator.clipboard.writeText(text).then(() => {
        button.textContent = '✓'
        window.setTimeout(() => { button.textContent = '⧉' }, 1500)
      }).catch(() => showBanner(t('Не удалось скопировать текст.'), 5000))
    }
  }
  $('spout-open-graphics').onclick = () => {
    void window.api.openSpoutGraphicsSettings().catch(() => showBanner(t('Не удалось открыть настройки графики Windows.'), 5000))
  }
  $('spout-graphics-close').onclick = close
  modal.onclick = (event) => { if (event.target === modal) close() }
  modal.onkeydown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  }
  modal.classList.remove('hidden')
  $('spout-graphics-close').focus()
}

function wireSyphonSection(syphon: SyphonStatus, prompter = false): void {
  const prefix = prompter ? 'syphon-prompter' : 'syphon'
  const key = prompter ? 'syphonPrompter' : 'syphon'
  const api = window.api[key]
  const render = (status: SyphonStatus): void => renderSyphonStatus(status, prompter)
  render(syphon)
  if (!prompter) {
    const help = $('spout-graphics-help')
    help.classList.toggle('hidden', window.api.platform !== 'win32')
    help.onclick = () => {
      void showSpoutGraphicsHelp().catch(() => showBanner(t('Не удалось открыть настройки графики Windows.'), 5000))
    }
  }
  const enabled = $<HTMLInputElement>(`${prefix}-enabled`)
  const name = $<HTMLInputElement>(`${prefix}-name`)
  enabled.onchange = () => {
    void (async () => {
      enabled.disabled = true
      try {
        const result = await api.configure({ enabled: enabled.checked })
        render(result.status)
        if (!result.ok) showBanner(result.error, 5000)
      } catch {
        render(getState()[key])
        showBanner(t('Не удалось изменить настройку видеовыхода'), 5000)
      }
    })()
  }
  name.onchange = () => {
    void (async () => {
      const value = name.value.trim()
      if (!value) {
        render(getState()[key])
        return
      }
      name.disabled = true
      try {
        const result = await api.configure({ name: value })
        render(result.status)
        if (!result.ok) showBanner(result.error, 5000)
      } catch {
        render(getState()[key])
        showBanner(t('Не удалось изменить имя видеовыхода'), 5000)
      }
    })()
  }
  name.onkeydown = (event) => {
    event.stopPropagation()
    if (event.key === 'Enter') name.blur()
  }
}

/**
 * Кнопка OMT на нижней панели всегда видна. Красная —
 * какой-то наш источник в эфире у vMix (tally), зелёная — в превью; в подписи —
 * какие именно. Подробности — во всплывающей подсказке, клик — в «Настройки».
 */
function renderExternalButton(state: AppState): void {
  const btn = document.getElementById('omt-btn')
  const tally = document.getElementById('omt-btn-tally')
  if (!btn || !tally) return
  let active = 0
  let program = false
  let preview = false
  let warning = false
  const descriptions: string[] = []
  const groupStatus = (id: string, count: number, broken: boolean, starting = false): void => {
    const el = document.getElementById(`${id}-group-status`)
    active += count
    warning ||= broken
    if (!el) return
    el.textContent = broken ? t('Требует внимания') : count ? `${t('Работает')} · ${count}` : starting ? t('Запускается…') : t('Выключено')
    el.classList.toggle('on', count > 0 && !broken)
    el.classList.toggle('warn', broken)
  }
  for (const [key, label, output] of [['omt', 'OMT', state.omt], ['ndi', 'NDI', state.ndi]] as const) {
    let count = 0
    let broken = false
    for (const id of OMT_OUTPUTS) {
      if (!output.enabled[id]) continue
      const st = output.outputs[id]
      if (st.state === 'on') { count++; program ||= st.program; preview ||= st.preview }
      broken ||= st.state === 'error'
      const detail = st.state === 'error' ? `⚠ ${st.error ?? ''}` : st.state === 'on'
        ? [t('Работает'), st.receivers > 0 ? t('смотрят: {n}', { n: st.receivers }) : t('никто не смотрит'),
          st.program ? t('в эфире') : st.preview ? t('в превью') : ''].filter(Boolean).join(' · ')
        : t('Выключено')
      descriptions.push(`${label} · ${omtLabel(id)} · ${detail}`)
    }
    groupStatus(key, count, broken)
  }
  const gpu = [state.syphon, state.syphonPrompter]
  const gpuLabel = window.api.platform === 'win32' ? 'Spout' : 'Syphon'
  for (const [index, output] of gpu.entries()) {
    if (!output.enabled) continue
    const detail = output.state === 'on' ? t('Работает') : output.state === 'starting' ? t('Запускается…')
      : output.reason ? syphonReasonText(output.reason) : t('Выключено')
    descriptions.push(`${gpuLabel} · ${omtLabel(index === 0 ? 'program' : 'prompter')} · ${detail}`)
  }
  groupStatus('syphon', gpu.filter(o => o.state === 'on').length,
    gpu.some(o => o.enabled && ['blocked', 'error', 'unavailable'].includes(o.state)),
    gpu.some(o => o.state === 'starting'))
  btn.classList.toggle('program', program)
  btn.classList.toggle('preview', !program && preview)
  btn.classList.toggle('warn', warning && !program && !preview)
  btn.classList.toggle('on', active > 0 && !program && !preview && !warning)
  tally.textContent = `${active || ''}${warning ? ' ⚠' : ''}`.trim()
  btn.title = descriptions.length ? descriptions.join('\n') : t('Внешние выходы выключены. Нажми, чтобы настроить.')
}

// ── Выходы NDI (main/ndi/) ───────────────────────────────────────────────────
// Применяется сразу; статус (получатели, эфир у принимающей программы) приходит
// в state.ndi.

function ndiRows(): Array<{
  id: NdiOutputId
  row: HTMLElement
  on: HTMLInputElement
  name: HTMLInputElement
  size: HTMLSelectElement
  fps: HTMLSelectElement
  status: HTMLElement
}> {
  return Array.from(document.querySelectorAll<HTMLElement>('#ndi-section .ndi-row')).map((row) => ({
    id: row.dataset.ndi as NdiOutputId,
    row,
    on: row.querySelector<HTMLInputElement>('.ndi-on')!,
    name: row.querySelector<HTMLInputElement>('.ndi-name')!,
    size: row.querySelector<HTMLSelectElement>('.ndi-size')!,
    fps: row.querySelector<HTMLSelectElement>('.ndi-fps')!,
    status: row.querySelector<HTMLElement>('.ndi-status')!,
  }))
}

function wireNdiSection(ndi: NdiStatus): void {
  const rows = ndiRows()
  $('ndi-site-link').onclick = () => void window.api.external.open('https://ndi.video/')
  $('ndi-runtime-link').onclick = () => void window.api.external.open(window.api.platform === 'win32'
    ? 'https://ndi.link/NDIRedistV6' : 'https://downloads.ndi.tv/SDK/NDI_SDK_Mac/libNDI_for_Mac.pkg')
  const message = $<HTMLInputElement>('ndi-timer-message')
  for (const r of rows) {
    r.on.checked = ndi.enabled[r.id]
    r.name.value = ndi.names[r.id]
    r.size.value = String(ndi.sizes[r.id])
    r.fps.value = String(ndi.fps[r.id])
  }
  const audio = $<HTMLInputElement>('ndi-program-audio')
  audio.checked = ndi.programAudio
  message.checked = ndi.timerMessage
  renderNdiStatus(ndi)
  const commit = async (): Promise<void> => {
    const current = getState().ndi
    const enabled = { ...current.enabled }
    const names = { ...current.names }
    const sizes = { ...current.sizes }
    const fps = { ...current.fps }
    for (const r of rows) {
      enabled[r.id] = r.on.checked
      names[r.id] = r.name.value
      sizes[r.id] = Number(r.size.value) as NdiResolution
      fps[r.id] = Number(r.fps.value) as NdiFps
    }
    const res = await window.api.ndi.configure({
      enabled,
      names,
      sizes,
      fps,
      programAudio: audio.checked,
      timerMessage: message.checked,
    })
    // Пустое имя, скобки, совпадение с соседним — main поправил: показываем, что реально стоит.
    for (const r of rows) r.name.value = res.status.names[r.id]
  }
  message.onchange = () => void commit()
  audio.onchange = () => void commit()
  for (const r of rows) {
    r.on.onchange = () => void commit()
    r.name.onchange = () => void commit()
    r.size.onchange = () => void commit()
    r.fps.onchange = () => void commit()
    r.name.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') r.name.blur()
    }
  }
}

function renderNdiStatus(o: NdiStatus): void {
  $<HTMLInputElement>('ndi-program-audio').checked = o.programAudio
  $<HTMLInputElement>('ndi-timer-message').checked = o.timerMessage
  for (const r of ndiRows()) {
    r.on.checked = o.enabled[r.id]
    const st = o.outputs[r.id]
    r.row.classList.toggle('off', !o.enabled[r.id])
    r.status.className = 'omt-status ndi-status remote-status'
    r.status.title = st.address ?? ''
    if (st.state === 'error') {
      r.status.classList.add('error')
      r.status.textContent = o.available === false ? t('⚠ недоступно') : `⚠ ${st.error ?? ''}`
      continue
    }
    if (st.state !== 'on') {
      r.status.textContent = ''
      continue
    }
    r.status.classList.add('on')
    const parts = [t('● в сети')]
    parts.push(st.receivers > 0 ? t('смотрят: {n}', { n: st.receivers }) : t('никто не смотрит'))
    if (st.program) parts.push(t('в эфире'))
    else if (st.preview) parts.push(t('в превью'))
    r.status.textContent = parts.join(' · ')
  }
  document.querySelector('.ndi-sub[data-sub="timer"]')?.classList.toggle('off', !o.enabled.timer)
  document.querySelector('.ndi-sub[data-sub="program"]')?.classList.toggle('off', !o.enabled.program)
  const err = document.getElementById('ndi-error')
  if (err) {
    err.classList.toggle('hidden', o.available !== false)
    err.textContent = t('⚠ NDI недоступен на этом компьютере: {error}', { error: o.error ?? '' })
  }
}

function renderRemoteStatus(r: RemoteStatus, error?: string): void {
  error ??= r.networkAuthError ?? undefined
  const el = document.getElementById('remote-status')
  if (!el) return
  const comp = document.getElementById('remote-companion-status')
  if (comp) {
    comp.className = 'remote-status'
    if (!r.enabled || !r.companionPush) comp.textContent = ''
    else if (r.companion === 'on') {
      comp.classList.add('on')
      comp.textContent = t('● Companion {host}: кнопки получают данные', { host: r.companionHost })
    } else if (r.companion === 'error') {
      comp.classList.add('error')
      comp.textContent = `⚠ ${r.companionError ?? t('нет связи с Companion')}`
    } else comp.textContent = t('Companion {host}: подключаюсь…', { host: r.companionHost })
  }
  document.getElementById('remote-section')?.classList.toggle('off', !r.enabled)
  const help = document.getElementById('remote-help') as HTMLButtonElement | null
  if (help) help.disabled = r.http !== 'on'
  el.className = 'remote-status'
  if (error) {
    el.classList.add('error')
    el.textContent = `⚠ ${error}`
    return
  }
  if (!r.enabled) {
    el.textContent = t('Выключено')
    return
  }
  const problems = [
    r.httpError ? `HTTP: ${r.httpError}` : '',
    r.oscError ? `OSC: ${r.oscError}` : '',
  ].filter(Boolean)
  if (problems.length) {
    el.classList.add('error')
    el.textContent = `⚠ ${problems.join(' · ')}`
    return
  }
  el.classList.add('on')
  const where = r.lan ? r.hosts.join(', ') : '127.0.0.1'
  el.textContent = t('● Работает — {where} · HTTP {http} · OSC {osc}', { where, http: r.httpPort, osc: r.oscPort }) +
    (r.networkAuth ? t(' · HTTP с ключом, OSC только локально') : '')
}

function updateWindowedSection(layout: Layout): void {
  const section = document.getElementById('audience-windowed-section')
  if (section) section.classList.toggle('hidden', layout === 'solo')
  const topSection = document.getElementById('audience-always-on-top-section')
  if (topSection) topSection.classList.toggle('hidden', layout === 'solo' || $<HTMLInputElement>('audience-windowed-toggle').checked)
}

function renderRoleMapping(layout: Layout, displays: DisplayInfo[], current: DisplayMap): void {
  current = safeDisplayLayout(layout, current, displays, $<HTMLInputElement>('audience-windowed-toggle').checked).displayMap
  const roles: Role[] =
    layout === 'solo'
      ? ['operator']
      : layout === 'presenter-audience'
        ? ['operator', 'audience']
        : ['operator', 'speaker', 'audience']

  const labels: Record<Role, string> = {
    operator: t('Operator (я)'),
    speaker: t('Speaker (суфлёр)'),
    audience: t('Audience (проектор)'),
  }

  const container = $('role-mapping')
  container.innerHTML = ''
  for (const r of roles) {
    const row = document.createElement('div')
    row.className = 'row'
    const lbl = document.createElement('label')
    lbl.textContent = labels[r]
    const sel = document.createElement('select')
    sel.dataset.role = r
    if (r === 'operator') sel.onchange = () => {
      const mapping: DisplayMap = {}
      container.querySelectorAll<HTMLSelectElement>('select[data-role]').forEach(s => {
        mapping[s.dataset.role as Role] = Number(s.value)
      })
      renderRoleMapping(layout, displays, mapping)
    }
    for (const d of displays) {
      const opt = document.createElement('option')
      opt.value = String(d.id)
      if (r === 'audience' && d.id === current.operator &&
          !(r === 'audience' && $<HTMLInputElement>('audience-windowed-toggle').checked)) opt.disabled = true
      opt.textContent = `${d.label} — ${d.bounds.width}×${d.bounds.height}` +
        (r === 'speaker' && d.id === current.operator ? ` (${t('В окне')})` : '')
      if (current[r] === d.id) opt.selected = true
      sel.appendChild(opt)
    }
    row.appendChild(lbl)
    row.appendChild(sel)
    container.appendChild(row)
  }
}

// OBS-style bottom bar: move notes + timer + big TAKE out of their original spots
// into #op-bottombar. Operator window only (speaker has its own DOM). Listeners
// stay attached through the move, so this can run after setupOperatorControls().
function buildOperatorBottomBar(): void {
  const bottom = $('op-bottombar')
  const notes = document.querySelector<HTMLElement>('.notes')
  const timerControlsRow = document.querySelector<HTMLElement>('.topbar-row.timer-controls')
  if (!notes || !timerControlsRow || !takeBtn) return


  const timerBox = document.createElement('div')
  timerBox.className = 'bottom-timer'

  const head = document.createElement('div')
  head.className = 'bottom-timer-head'
  const channel = document.createElement('label')
  channel.className = 'timer-channel'
  channel.append(t('Суфлёр'), $('mode-select'))
  const transport = document.createElement('div')
  transport.className = 'bt-transport'
  transport.append(timerToggle, timerReset)
  const audienceToggle = $('audience-timer-toggle')
  for (const id of ['timer-tick-toggle', 'timer-gong-toggle', 'timer-loop-toggle']) {
    const label = $(id).closest('label')!
    label.classList.add('timer-icon-toggle')
    audienceToggle.before(label)
  }
  head.append(channel, timerDisplay, transport)
  const duration = $('duration-input').closest('.group')!
  duration.classList.add('timer-duration-row')
  const quick = document.createElement('div')
  quick.className = 'timer-quick'
  quick.title = t('Минуты. Правый клик по кнопке — своё значение')
  for (const [selector, label] of [['button.preset', t('Задать время')], ['button.adjust[data-delta^="-"]', t('Убавить минуты')], ['button.adjust:not([data-delta^="-"])', t('Добавить минуты')]]) {
    const group = document.createElement('div')
    group.className = 'timer-quick-group'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', label)
    group.title = label
    document.querySelectorAll(selector).forEach(button => group.append(button))
    quick.append(group)
  }
  const adjustments = document.createElement('div')
  adjustments.className = 'timer-adjustments'
  Array.from(quick.children).slice(1).forEach(group => adjustments.append(group))
  quick.append(adjustments)
  const appearance = document.createElement('button')
  appearance.textContent = '⚙'
  appearance.id = 'speaker-timer-open'
  appearance.title = t('Оформление таймера суфлёра')
  appearance.setAttribute('aria-label', appearance.title)
  appearance.onclick = () => openSettings('prompter')
  duration.append(appearance)
  timerControlsRow.replaceChildren(duration, quick)
  const speakerPanel = document.createElement('div')
  speakerPanel.className = 'speaker-timer-panel'
  speakerPanel.append(head, timerControlsRow)
  const audiencePanel = $('audience-timer-panel')
  timerBox.append(speakerPanel, audiencePanel)
  setupTimerHints(audiencePanel)

  const takeControls = $('take-controls')
  // Order: timer (left), notes, speaker message, TAKE (far right).
  // The message box is already a child of #op-bottombar (declared in HTML);
  // append() moves it into the right slot.
  const speakerTools = document.createElement('div')
  speakerTools.className = 'speaker-tools'
  speakerTools.append(notes, $('speaker-msg-box'))
  bottom.append(timerBox, speakerTools, buildAudioPlayer(showBanner), takeControls)


}

// Сплиттеры суфлёра (Б-8): вертикальный — ширина колонки «Дальше/Заметки»,
// горизонтальный — дележ высоты между «Дальше» и «Заметками». Таскаются мышью
// (курсор дотягивается на экран суфлёра как на обычный extended-дисплей),
// проценты персистятся в localStorage, после перетаскивания — чёткий ререндер.
function setupSpeakerSplitters(): void {
  const sidebar = document.querySelector<HTMLElement>('.sidebar')
  const notes = sidebar?.querySelector<HTMLElement>('.notes')
  if (!sidebar || !notes) return

  // Раньше размеры жили в localStorage окна суфлёра. Переносим их в общие
  // настройки один раз — если там ещё значения по умолчанию.
  try {
    const oldW = Number(localStorage.getItem('cuedeck.speakerSideW'))
    const oldH = Number(localStorage.getItem('cuedeck.speakerNextH'))
    const cur = getState().speakerLayout
    if ((oldW || oldH) && cur.sidebarPct === 37 && cur.nextPct === null) {
      void window.api.prompter.setLayout({
        sidebarPct: oldW >= 18 && oldW <= 60 ? oldW : 37,
        nextPct: oldH >= 15 && oldH <= 85 ? oldH : null,
      })
    }
    localStorage.removeItem('cuedeck.speakerSideW')
    localStorage.removeItem('cuedeck.speakerNextH')
  } catch { /* localStorage unavailable — ignore */ }

  const setVar = (name: string, pct: number): void =>
    document.documentElement.style.setProperty(name, `${pct}%`)
  const wireDrag = (handle: HTMLElement, onMove: (e: MouseEvent) => void, onDone: () => void): void => {
    let dragging = false
    const move = (e: MouseEvent): void => {
      if (dragging) onMove(e)
    }
    const up = (): void => {
      if (!dragging) return
      dragging = false
      speakerSplitterDragging = false
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
      document.body.style.userSelect = ''
      onDone()
      // Размеры слайда/«Дальше» изменились — перерисовать чётко
      lastRenderedSlide = -1
      renderCurrent().catch(() => undefined)
    }
    handle.addEventListener('mousedown', (e) => {
      dragging = true
      speakerSplitterDragging = true
      document.body.style.userSelect = 'none'
      document.addEventListener('mousemove', move)
      document.addEventListener('mouseup', up)
      e.preventDefault()
    })
  }
  const clampPct = (pct: number, min: number, max: number): number =>
    Math.round(Math.max(min, Math.min(max, pct)) * 10) / 10

  // Вертикальная граница: ширина всей колонки (18–60% окна)
  const vHandle = document.createElement('div')
  vHandle.className = 'speaker-splitter'
  vHandle.title = t('Ширина колонки «Дальше / Заметки»')
  sidebar.appendChild(vHandle)
  let sideW = NaN
  wireDrag(
    vHandle,
    (e) => {
      sideW = clampPct(((window.innerWidth - e.clientX) / window.innerWidth) * 100, 18, 60)
      setVar('--speaker-sidebar', sideW)
    },
    () => {
      if (Number.isFinite(sideW)) void window.api.prompter.setLayout({ ...getState().speakerLayout, sidebarPct: sideW })
    },
  )

  // Горизонтальная граница: высота «Дальше» против «Заметок» (15–85% колонки)
  const hHandle = document.createElement('div')
  hHandle.className = 'speaker-hsplitter'
  hHandle.title = t('Высота «Дальше» / «Заметки»')
  notes.appendChild(hHandle)
  let nextH = NaN
  wireDrag(
    hHandle,
    (e) => {
      const r = sidebar.getBoundingClientRect()
      nextH = clampPct(((e.clientY - r.top) / r.height) * 100, 15, 85)
      setVar('--speaker-next-h', nextH)
    },
    () => {
      if (Number.isFinite(nextH)) void window.api.prompter.setLayout({ ...getState().speakerLayout, nextPct: nextH })
    },
  )
}

// Draggable splitter for the bottom bar height (persisted per-window in localStorage).
function setupPlaylistResize(): void {
  const grip = $('playlist-splitter')
  const grid = grip.parentElement!
  const playlist = grid.querySelector<HTMLElement>('.playlist')!
  const storageKey = 'cuedeck.playlistWidth'
  const min = 120
  let drag: { pointerId: number; x: number; width: number } | null = null

  const maxWidth = (): number => Math.max(min, Math.floor((grid.clientWidth - 24) * 0.45))
  const applyWidth = (width: number): void => {
    grid.style.setProperty('--playlist-width', `${Math.max(min, Math.min(maxWidth(), Math.round(width)))}px`)
  }
  const saveWidth = (): void => {
    try { localStorage.setItem(storageKey, grid.style.getPropertyValue('--playlist-width')) } catch { /* storage unavailable */ }
  }
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved && /^\d+px$/.test(saved)) grid.style.setProperty('--playlist-width', saved)
  } catch { /* storage unavailable */ }

  const updateAria = (): void => {
    grip.setAttribute('aria-valuemin', String(min))
    grip.setAttribute('aria-valuemax', String(maxWidth()))
    grip.setAttribute('aria-valuenow', String(playlist.offsetWidth))
  }
  new ResizeObserver(updateAria).observe(grid)
  new ResizeObserver(updateAria).observe(playlist)
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return
    event.preventDefault()
    drag = { pointerId: event.pointerId, x: event.clientX, width: playlist.offsetWidth }
    grip.setPointerCapture(event.pointerId)
    grip.classList.add('dragging')
  })
  grip.addEventListener('pointermove', event => {
    if (drag?.pointerId === event.pointerId) applyWidth(drag.width + event.clientX - drag.x)
  })
  grip.addEventListener('lostpointercapture', event => {
    if (drag?.pointerId !== event.pointerId) return
    drag = null
    grip.classList.remove('dragging')
    saveWidth()
  })
  grip.addEventListener('keydown', event => {
    if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    applyWidth(playlist.offsetWidth + (event.code === 'ArrowRight' ? 16 : -16))
    saveWidth()
  })
}

function setupBottomBarResize(): void {
  const bottom = $('op-bottombar')
  const handle = document.createElement('div')
  handle.className = 'op-bottombar-handle'
  bottom.appendChild(handle)

  // Минимум 160px: ниже блок таймера (цифры + пресеты + звук/цикл + суфлёр)
  // гарантированно не влезает и появляется внутренний скролл.
  const MIN_BOTTOM_H = 160
  let preferredHeight = 220
  const setH = (px: number): void => {
    preferredHeight = px
    const grid = bottom.parentElement!
    const limit = Math.max(MIN_BOTTOM_H, grid.clientHeight * 0.6)
    document.documentElement.style.setProperty('--bottom-h', `${Math.min(px, limit)}px`)
  }
  setH(preferredHeight)
  try {
    const saved = Number(localStorage.getItem('cuedeck.bottomH'))
    if (saved >= MIN_BOTTOM_H) setH(saved)
  } catch { /* localStorage unavailable — ignore */ }
  window.addEventListener('resize', () => setH(preferredHeight))

  let startY = 0
  let startH = 0
  let dragging = false
  const onMove = (e: MouseEvent): void => {
    if (!dragging) return
    const h = Math.max(MIN_BOTTOM_H, Math.min(window.innerHeight * 0.6, startH + (startY - e.clientY)))
    setH(h)
  }
  const onUp = (): void => {
    if (!dragging) return
    dragging = false
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    document.body.style.userSelect = ''
    const px = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--bottom-h'), 10)
    try { if (px >= MIN_BOTTOM_H) localStorage.setItem('cuedeck.bottomH', String(px)) } catch { /* ignore */ }
    // Pane heights changed → re-render both decks crisply.
    lastRenderedSlide = -1
    renderCurrent().catch(() => undefined)
    previewLastRenderedSlide = -1
    renderPreview().catch(() => undefined)
  }
  handle.addEventListener('mousedown', (e) => {
    dragging = true
    startY = e.clientY
    startH = bottom.getBoundingClientRect().height
    document.body.style.userSelect = 'none'
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    e.preventDefault()
  })
}

async function bootstrap(): Promise<void> {
  await initBus()
  await configureProgramMirror(role, getState)
  setupTestScreen(role === 'speaker' ? document.body : $('current-slide'), role === 'speaker' ? 'speaker' : 'audience')
  if (isOperator) {
    $('audience-output-toggle').addEventListener('click', toggleAudienceOutput)
    $('test-screen-toggle').addEventListener('click', () => {
      const state = getState()
      void window.api.testScreen.setEnabled(!(state.testScreen.manual || state.testScreen.automatic)).catch(err => showBanner(String(err.message)))
    })
    $('test-screen-active').addEventListener('click', () => void window.api.testScreen.setEnabled(false))

  }
  setupOperatorControls()
  setupKeyboard()
  if (isOperator) {
    setupFramePlayerFocus()
    loadMidiHotkeys()
    void initializeMidi().catch(() => undefined)
  }
  setupFileDrop()
  if (role === 'speaker') setupSpeakerSplitters()
  if (isOperator) {
    buildOperatorBottomBar()
    beginAudienceTimerEdit = setupAudienceTimerUi(() => openSettings('audience-timer'), showBanner)
    setupPlaylistResize()
    setupBottomBarResize()
    initStreamUi()
    // Кадры мониторов выходов (~2 fps с окон суфлёра/зала)
    window.api.monitor.onFrame(({ role: monRole, dataUrl }) => {
      const tile = document.getElementById(`monitor-${monRole}`)
      const img = document.getElementById(`monitor-${monRole}-img`) as HTMLImageElement | null
      if (!tile || !img) return
      img.src = dataUrl
      tile.classList.add('live')
    })
  }

  // Pre-check LibreOffice so the notice shows immediately if needed
  if (role === 'operator') {
    window.api.diag.info().then((info) => {
      if (info.abnormalPrevious) {
        showBanner(t('В прошлый раз CueDeck закрылся аварийно. Help → Сообщить о проблеме — соберёт журнал в zip'), 12000)
      }
    }).catch(() => undefined)

    checkSoffice().then((has) => {
      if (!has) updateLibreOfficeNotice(getState())
    }).catch(() => undefined)

    // Enable "Последний" if there is a saved session
    window.api.session.hasLast().then((has) => {
      const btn = $<HTMLButtonElement>('btn-last')
      btn.disabled = !has
    }).catch(() => undefined)
  }

  const dxvOverlayView = new DxvOverlayView(currentCanvas.parentElement!)
  dxvOverlayView.update(getState().dxvOverlay)
  if (isOperator) {
    $<HTMLButtonElement>('dxv-overlay-btn').addEventListener('click', () => void toggleDxvOverlay())
  }
  subscribe((state, patch) => {
    dxvOverlayView.update(state.dxvOverlay)
    handleStateChange(state, patch).catch((err) => showBanner(t('Ошибка: {error}', { error: err.message })))
  })

  bindPresenterVideo(currentVideo)
  bindPresenterVideo(mediaOverlay)

  const initial = getState()
  applyState(initial)
  // Восстановленная сессия могла закончиться на живом входе — поднимаем поток
  // сразу, не дожидаясь первого патча состояния.
  applyProgramLive(initial)
  applyPreviewLive(initial)
  if (initial.pdfPath) {
    prevFilePath = initial.pdfPath
    await loadCurrentFile()
    updateMediaOverlay(getState())
  }
  if (isOperator) {
    updatePreviewUI(initial)
    if (initial.preview.path) {
      prevPreviewPath = initial.preview.path
      prevPreviewSha1 = initial.preview.sha1
      prevPreviewHtmlDeckId = initial.preview.htmlDeckId
      await loadPreviewFile()
    }
  }

  if (isOperator) {
    window.api.meter.onProgramLevel((level) => {
      airLevel.level = level
      airLevel.at = Date.now()
    })
    window.setInterval(() => {
      attachMeters(getState())
      const state = getState()
      const fileAudio = state.fileKind === 'video' ||
        (state.fileKind === 'pptx' && state.slideMedia.some(media => media.slide === state.currentSlide))
      paintMeter(currentMeterEl, programMeter, airLevel, fileAudio)
      paintMeter(previewMeterEl, previewMeter)
    }, 80)
  }

  const programTimerAudio = new ProgramTimerAudio(role)
  startTick(250, () => {
    const s = getState()
    applyTimerView(timerView(s.timer, s.timerMode))
    updateTimerCues(s)
    programTimerAudio.update(s)
    if (s.fileKind === 'video') {
      if (!currentVideo.classList.contains('hidden')) {
        currentVideo.muted = shouldMute(s, role)
        syncVideoElement(currentVideo, s.video)
      }
      updateVideoHeader(s)
      if (role === 'operator') {
        updateVideoUI(s)
      }
    } else if (s.fileKind === 'pptx') {
      updateMediaOverlay(s)
      if (role === 'operator' && !mediaOverlay.classList.contains('hidden')) updateVideoUI(s)
    }
    if (isOperator) {
      // Плашка fps живёт на тике: пул шлёт события только на смену статуса,
      // а частота кадров меняется непрерывно (Continuity разгоняется).
      if (s.fileKind === 'live')
        updateLiveInfo(currentLiveInfo, s.pdfPath, programLiveView)
      if (s.preview.kind === 'live')
        updateLiveInfo(previewLiveInfo, s.preview.path, previewLiveView!)
      const pv = s.preview
      if (pv.kind === 'video' && previewVideo && !previewVideo.classList.contains('hidden')) {
        applyPreviewMonitoring(previewVideo, s)
        syncVideoElement(previewVideo, pv.video)
      }
      updatePreviewUI(s)
    }
  })

  // Материалы могут пропасть и при открытом приложении — выдернули флешку,
  // отвалилась сетевая шара. Перепроверяем на возврате фокуса: оператор
  // подошёл к ноуту, воткнул флешку — метки сами обновились, кнопки не нужно.
  if (isOperator) {
    window.addEventListener('focus', () => {
      if (getState().playlist.length > 0) window.api.playlist.checkFiles().catch(() => undefined)
    })
  }

  // Header scaling and sidebar splitters resize the deck without a window resize.
  let sizeFrame = 0
  const deckSizeObserver = new ResizeObserver(() => {
    cancelAnimationFrame(sizeFrame)
    sizeFrame = requestAnimationFrame(() => {
      lastRenderedSlide = -1
      void renderCurrent().then(() => updateMediaOverlay(getState())).catch(() => undefined)
      if (isOperator) {
        previewLastRenderedSlide = -1
        void renderPreview().catch(() => undefined)
      }
    })
  })
  deckSizeObserver.observe(currentCanvas.parentElement!)
  deckSizeObserver.observe(nextCanvas.parentElement!)

  window.addEventListener('cuedeck-pdf-recovered', () => {
    const state = getState()
    if (state.fileKind === 'pdf' || state.fileKind === 'pptx') void loadCurrentFile().catch(error => window.api.diag.log('error', 'PDF recovery failed', String(error)))
    if (isOperator && (state.preview.kind === 'pdf' || state.preview.kind === 'pptx')) void loadPreviewFile().catch(() => undefined)
  })
  window.addEventListener('resize', () => {
    const kind = getState().fileKind
    if (kind !== 'image' && kind !== 'video' && kind !== null) {
      lastRenderedSlide = -1
      renderCurrent()
        .then(() => updateMediaOverlay(getState()))
        .catch(() => undefined)
    }
    const pk = getState().preview.kind
    if (isOperator && pk !== 'image' && pk !== 'video' && pk !== null) {
      previewLastRenderedSlide = -1
      renderPreview().catch(() => undefined)
    }
  })
}

async function setupStartupPreferences(): Promise<void> {
  if (!isOperator) return
  const mode = $<HTMLSelectElement>('startup-mode')
  const autosave = $<HTMLButtonElement>('project-autosave')
  let lastInterval: 15 | 30 | 60 = getState().startup.autosaveMinutes || 15
  const autoTest = $<HTMLInputElement>('startup-test-screen')
  $<HTMLButtonElement>('session-restore-backup').addEventListener('click', async () => {
    const result = await window.api.session.restoreBackup()
    if (!result.ok && result.error) showBanner(t('Ошибка: {error}', { error: result.error }), 6000)
  })
  const configure = (): void => {
    void window.api.session.configureStartup({ mode: mode.value === 'last' ? 'last' : 'empty',
      autoTestScreen: autoTest.checked })
      .catch(error => showBanner(String(error)))
  }
  mode.addEventListener('change', configure)
  autosave.addEventListener('click', () => {
    void window.api.session.configureStartup({ autosaveMinutes: getState().startup.autosaveMinutes ? 0 : lastInterval })
      .catch(error => showBanner(String(error)))
  })
  document.querySelectorAll<HTMLButtonElement>('[data-autosave-minutes]').forEach(button => {
    button.addEventListener('click', () => {
      lastInterval = Number(button.dataset.autosaveMinutes) as 15 | 30 | 60
      void window.api.session.configureStartup({ autosaveMinutes: lastInterval }).catch(error => showBanner(String(error)))
    })
  })
  autoTest.addEventListener('change', configure)
  try {
    const result = await window.api.session.startup()
    if (result.recovery) showBanner(t('После двух аварий подряд автовосстановление пропущено. Для ручной попытки нажми «Последний».'), 15000)
    else if (!result.ok) showBanner(result.error ?? t('Не удалось восстановить последнюю сессию'), 12000)
  } catch (error) { showBanner(String(error), 12000) }
}

/** Код и текст MediaError — без них «видео не играет» в журнале бесполезно. */
function mediaErrorInfo(el: HTMLVideoElement): { code: number | null; message: string | null } {
  return { code: el.error?.code ?? null, message: el.error?.message ?? null }
}

bootstrap().then(setupStartupPreferences).catch((err) => {
  window.api.diag.log('error', 'bootstrap упал', String(err?.stack ?? err))
  showBanner(t('Не удалось запустить: {error}', { error: err.message }))
})

document.getElementById('project-transfer-reveal')?.addEventListener('click', () => { void window.api.project.revealTransfer() })
