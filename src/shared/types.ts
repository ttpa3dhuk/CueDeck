/** A supported authored entrance between adjacent build pages. Normalized PDF coordinates. */
export interface SlideBuildAnimation {
  kind?: 'fade' | 'wipe-down' | 'wipe-up' | 'split-in-vertical' | 'fly-bottom' | 'appear' | 'native-frames'
  delayMs?: number
  framesFile?: string
  frameCount?: number
  durationMs: number
  rect: { x: number; y: number; w: number; h: number }
}

import { FADE_MAX_MS, type TakeTransition } from './take-transition.js'
import type { StartupSettings } from './startup-settings.js'
import type { ReportMarkerContext } from './report-recovery.js'
/**
 * Single source of truth for the state types shared by the main process and
 * the preload/renderer side. Type-only module — safe to import from any
 * process (everything is erased at compile time).
 *
 * main:    src/main/state.ts, layout.ts, ipc.ts re-export from here.
 * preload: src/preload/api.ts re-exports from here (renderers import from it).
 */

export type Layout = 'solo' | 'presenter-audience' | 'operator-speaker-audience'

export type Role = 'operator' | 'speaker' | 'audience'

export type DisplayMap = Partial<Record<Role, number>>

export interface TimerState {
  durationMs: number
  startedAt: number | null
  elapsedMs: number
  running: boolean
  /**
   * Completed loop rounds (timerLoop mode). Main increments it when the
   * countdown wraps and restarts; renderers watch the change to fire the
   * gong/flash even if they never observed remaining <= 0 between ticks.
   */
  cycles: number
}

export type TimerMode = 'countdown' | 'stopwatch' | 'clock'

// 'hidden' убирает таймер с суфлёра совсем — когда суфлёрский сигнал идёт
// через vMix и режиссёр накладывает свой таймер поверх.
// 'full' — обратный случай: весь суфлёрский экран отдан таймеру (чёрный фон,
// цифры по центру, больше ничего). Этот выход уходит по HDMI/NDI в микшер
// (Resolume/vMix), там его кадрируют и накладывают на свою картинку — не нужно
// поднимать ради таймера отдельную машину.
// 'full-noflash' — то же самое, но без белой вспышки на нуле: на чистом
// сигнале в микшер вспышка заливает весь кадр, и не всякому режиссёру это надо.
// Одна кнопка ⛶ перещёлкивает эти два состояния (синяя → зелёная → синяя).
export type TimerPosition =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'hidden'
  | 'full'
  | 'full-noflash'
  // 'free' — там, куда оператор перетащил таймер мышкой («Настройки → Суфлёр»);
  // координаты — AppState.timerFree.
  | 'free'

// 'live' — не файл, а внешний источник (USB-капчер/камера); путь у него
// псевдо-URI `live://…`, см. src/shared/live.ts.
export type FileKind = 'pdf' | 'image' | 'pptx' | 'video' | 'live' | 'list' | 'html'

/**
 * Элемент списка (kind='list'): фотография или ролик. Список — это пачка
 * материалов, которую крутят по кругу на сборе гостей или в перерыве, а не
 * отдельные записи плейлиста: иначе десять фотографий забивают весь список
 * спикеров.
 */
export type ListMode = 'loop' | 'shuffle' | 'once'

export const LIST_FADE_MAX_MS = FADE_MAX_MS

export interface ListItem {
  enabled?: boolean
  path: string
  fileName: string
  kind: 'image' | 'video'
}

/** Тема интерфейса оператора. Суфлёр и зал всегда тёмные — это выходные экраны. */
export type UiTheme = 'dark' | 'light'

/** Окна, чью картинку мониторим у оператора (мультивьюер под эфиром). */
export type MonitorRole = 'speaker' | 'audience'

/**
 * Что делать с роликом при выдаче в эфир. `play-start` — играть с In,
 * `play-resume` — с позиции превью (в границах), `hold-first` — встать на In
 * и ждать: первый кадр часто сам по себе заставка, а запускают ролик кликером,
 * как видео на слайде презентации.
 */
export type VideoTakeMode = 'play-start' | 'play-resume' | 'hold-first'

/**
 * Selected In/Out range of a standalone video, in seconds of the SOURCE media.
 * Frame accuracy is not implied: values come from the actual playhead or from
 * ffprobe frame timestamps, never from a fixed FPS assumption.
 */
export interface VideoRange {
  inSec: number
  outSec: number
}

/** Which deck a range/frame command applies to. */
export type VideoDeck = 'program' | 'preview'

export type FrameStepReason =
  | 'not-video'
  | 'unavailable'
  | 'timeout'
  | 'cancelled'
  | 'too-large'
  | 'no-video'
  | 'failed'
  | 'no-frame'
  | 'stale'
  | 'edge'

export interface FrameStepResult {
  ok: boolean
  position?: number
  reason?: FrameStepReason
}

/** Actual decoded-frame timecode labels for one deck; `--` means unknown. */
export interface FrameTimecode {
  current: string
  total: string
  in: string | null
  out: string | null
  identity: FrameStepIdentity
}

/** Identity captured at keypress, so a late arrow cannot hit a new card. */
export interface FrameStepIdentity {
  entryId: string | null
  path: string | null
  sha1: string | null
}

export type VideoRangeEdge = 'in' | 'out' | 'reset' | 'clear-in' | 'clear-out'

export type VideoRangeError = 'not-video' | 'no-entry' | 'list-unsupported' | 'no-duration' | 'invalid-range'

export interface VideoRangeUpdateResult {
  ok: boolean
  range?: VideoRange | null
  /** New bounds are applied immediately to every deck on this entry id. */
  applied?: 'immediate'
  code?: VideoRangeError
}

/**
 * С какого слайда презентация уходит в эфир по TAKE: с первого или с того,
 * на котором оператор остановился в превью. Дефолт «с первого» — оператор
 * мог полистать превью и забыть вернуть на начало (Б-3).
 */
export type SlideTakeMode = 'from-start' | 'from-current'

/**
 * Logical playback clock shared across all windows (like TimerState).
 * Current position is derived, never stored as a moving value:
 *   playing && anchorAt → anchorSec + (now - anchorAt) / 1000
 *   otherwise           → anchorSec
 * This keeps operator preview and audience output in sync without
 * streaming currentTime over IPC on every frame.
 */
export interface VideoState {
  playing: boolean
  anchorSec: number
  anchorAt: number | null
  durationSec: number
  muted: boolean
  /**
   * Applied In/Out snapshot. Absent/null = full source (old projects and loose
   * files). The snapshot is updated immediately when the matching playlist
   * entry is edited (same entry id in program and/or preview).
   */
  range?: VideoRange | null
  /**
   * Monotonic token for explicit seeks. `syncVideoElement` uses it to force a
   * seek even when the target differs by less than one drift threshold — one
   * frame step is much smaller than the usual 0.4 s correction.
   */
  seekSeq?: number
  /** Changes when the deck loads a new playback instance, even at the same path. */
  sourceRevision?: number
}

/** Прямоугольник видео-плейсхолдера в долях слайда; может выходить за его границы. */
export interface SlideMediaRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Видео, вшитое в слайд PPTX (2.10). При импорте main извлекает ролик в
 * pptx-cache и описывает его здесь; рендереры накладывают <video> поверх
 * отрендеренной страницы по rect. Плеером управляет общий клок VideoState —
 * тот же, что и для «файл целиком — видео».
 */
export interface SlideVideoLink {
  label?: string
  rect: SlideMediaRect
  slide: number
  triggerShape?: string
  /** A linked shape whose own click effect hides it for the rest of this show. */
  hideAfterVisit?: { shape: string; page: number }
}

export interface SlideForegroundStep {
  fill?: { original: string; from: string; to: string }
  dissolve?: boolean
  startMs: number
  durationMs: number
  from: { x: number; y: number; opacity: number }
  to: { x: number; y: number; opacity: number }
  rotations?: Array<{ timeMs: number; degrees: number }>
  opacityFrames?: Array<{ timeMs: number; value: number }>
  scaleFrames?: Array<{ timeMs: number; value: number }>
}

export interface SlideForegroundActor extends SlideForegroundStep {
  page: number
  rect: SlideMediaRect
  pivot: { x: number; y: number }
  following?: SlideForegroundStep[]
}

export interface SlideForegroundMotion {
  basePage: number
  actors: SlideForegroundActor[]
}

export type SlideVideoForeground = {
  file: string
  /** First page of the black/white pair for this state. */
  firstPage: number
  motion?: { entry?: SlideForegroundMotion; menu?: SlideForegroundMotion }
} & (
  | { kind: 'menu'; button: SlideMediaRect; links: SlideVideoLink[]; buttonDelayMs?: number }
  | { kind: 'return'; link: SlideVideoLink }
  | { kind: 'static'; links: SlideVideoLink[] }
)

export interface SlideInteractiveScene {
  retainOnReturn?: boolean
  file: string
  firstPage: number
  layers: SlideInteractiveLayer[]
  triggers: SlideTrigger[]
  /** Main-sequence effects that begin when this page enters program. */
  autoEffects?: Array<SlideForegroundStep & { shape: string }>
}

export interface SlideInteractiveLayer {
  page: number
  rect: SlideMediaRect
  shape?: string
  initiallyHidden?: boolean
  pivot?: { x: number; y: number }
}

export interface SlideTrigger {
  advanceOne?: boolean
  id: string
  shape: string
  rect: SlideMediaRect
  label: string
  restart: 'always' | 'whenNotActive' | 'never'
  durationMs: number
  effects: Array<SlideForegroundStep & { shape: string }>
}

export interface SlideTriggerState {
  positions?: Record<string, number>
  runs: Record<string, number>
  actors: Record<string, SlideForegroundStep[]>
}

export type SlideAudioCue = {
  exclusive?: boolean
  file: string
  volume: number
  loop: boolean
  delayMs?: number
} & ({ trigger: 'enter' | 'menu' } | { trigger: 'click'; shape: string } | { trigger: 'advance'; step: number })

export interface SlideMedia {
  audio?: SlideAudioCue[]
  clickActions?: Array<{ shape: string; rect: SlideMediaRect; label: string; restartVideo?: boolean }>
  volume?: number
  foreground?: SlideVideoForeground
  interactive?: SlideInteractiveScene
  /** Отсутствует у видео из прежних проектов. GIF играет независимо от видеотранспорта. */
  kind?: 'gif' | 'audio' | 'interactive'
  /** Номер страницы (1-based, совпадает с currentSlide). */
  slide: number
  rect: SlideMediaRect
  /** Обрезка исходного видеокадра, в долях его ширины/высоты (OOXML srcRect). */
  crop?: { left: number; top: number; right: number; bottom: number }
  /** Immediate slide-entry playback recognized from PPTX timing. */
  autoPlay?: boolean
  loop?: boolean
  /** Имя файла в pptx-cache/<sha1>.media/ (раздаётся через cuedeck-media://). */
  file: string
}

/**
 * Как вписывать картинку живого входа в экран 16:9 (2.13). Гости приносят
 * ноуты 4:3 и 16:10 — по умолчанию поля по краям, но иногда просят заполнить.
 * - `contain` — вписать целиком, поля по краям (безопасный дефолт)
 * - `cover`   — увеличить до заполнения, края обрезаются, пропорции целы
 * - `fill`    — растянуть до 16:9, пропорции искажаются
 */
export type LiveFit = 'contain' | 'cover' | 'fill'

export const DEFAULT_LIVE_FIT: LiveFit = 'contain'

export interface PlaylistFolder {
  id: string
  name: string
  collapsed?: boolean
}

export interface PlaylistEntry {
  color?: import('./playlist-colors.js').PlaylistColor
  pptxBackend?: import('./presentation-preparation.js').PresentationBackend
  htmlCanvasSize?: import('./html-deck.js').HtmlCanvasSize
  /** Per-input audio switch, independent of the program mix mute. Missing = audible. */
  sourceMuted?: boolean
  folderId?: string
  id: string
  kind: FileKind
  filePath: string
  fileName: string
  /** User-given label shown in the playlist instead of fileName. '' → use fileName. */
  displayName: string
  speakerName: string
  durationMs: number
  /** Только для kind='live'. Отсутствует у старых сохранённых плейлистов. */
  liveFit?: LiveFit
  /** Содержимое списка (kind='list'): фото и ролики по порядку. */
  items?: ListItem[]
  /** Сколько секунд держать одну фотографию (kind='list'). По умолчанию 8. */
  photoSec?: number
  /**
   * Режим проигрывания списка: по кругу, вперемешку (тоже по кругу, но порядок
   * тасуется на каждом проходе) или один проход с остановкой на последнем.
   */
  listMode?: ListMode
  /**
   * Плавный переход между фотографиями, мс. 0 — резкая смена. Ограничен сверху
   * 400 мс и половиной паузы между кадрами: затемнение длиннее самого показа
   * превращает слайдшоу в мигание.
   */
  fadeMs?: number
  /** PDF/PPTX slide crossfade; absent/zero keeps a cut. */
  slideFadeMs?: number
  slideFadeMode?: 'file' | 'custom' | 'cut'
  /**
   * Зациклить ролик этой записи: видео-заставка крутится, пока спикер на
   * сцене, а обычный ролик доигрывает и встаёт. Настройка живёт у записи, а не
   * глобально, — иначе забытая галка зациклила бы следующий ролик.
   */
  loop?: boolean
  /**
   * Границы показа ролика этой записи, секунды исходника. Обе заданы вместе
   * (одна без другой = полный ролик). Только kind='video': у списка границы
   * были бы общими для всей пачки, а у видео внутри PPTX своей записи нет.
   * Файл не меняется — границы живут в проекте/плейлисте и применяются сразу
   * к декам, где открыта эта же запись (по id, не по пути).
   */
  inSec?: number
  outSec?: number
}

/**
 * A single loaded deck (file + position). The top-level AppState fields
 * (pdfPath/fileKind/currentSlide/video/notes/currentPlaylistId) ARE the PROGRAM
 * deck — what the audience sees, driven by the clicker. `AppState.preview` is a
 * second, independent deck the operator stages off-air; `take` copies it into the
 * program fields. Keeping program top-level avoids touching audience/speaker code.
 */
export interface DeckState {
  /** Applied input mute, retained even if its playlist card is removed. */
  sourceMuted?: boolean
  /** Transient staging of a report snapshot; never a venue/project preference. */
  recoveryTake?: boolean
  path: string | null
  sha1: string | null
  kind: FileKind | null
  htmlDeckId?: string
  htmlCanvasSize?: import('./html-deck.js').HtmlCanvasSize
  totalSlides: number
  currentSlide: number
  video: VideoState
  notes: Record<number, string>
  playlistId: string | null
  /** Видео, вшитые в слайды (только PPTX; пусто для остальных форматов). */
  slideMedia: SlideMedia[]
  slideTransitions?: Record<number, import('./pptx-transition.js').PptxSlideTransition>
  slideBuilds?: Record<number, SlideBuildAnimation>
  slideLinks?: Record<number, SlideVideoLink[]>
  slideKiosk?: boolean
  slideNumbering?: import('./slide-numbering').SlideNumbering
}

export interface ProjectTransferStatus {
  phase: 'choosing' | 'copying' | 'preparing' | 'checking' | 'done' | 'error'
  completed: number
  total: number
  file: string
  path?: string
  error?: string
}

export interface AppState {
  programOverlay?: import('./program-overlay').ProgramOverlayConfig
  /** Runtime conversion status by source path; never stored in project/session files. */
  preparations: Record<string, { phase: 'queued' | 'preparing' | 'ready' | 'error'; error?: string }>
  /** Applied program input mute; video.muted remains the independent mix switch. */
  sourceMuted?: boolean
  startup: StartupSettings
  recoveryStartup: boolean
  autosaveError: string | null
  /** Session-only local audience visibility; capture and playback keep running. */
  audienceOutputEnabled: boolean
  testScreen: import('./test-screen.js').TestScreenState
  pdfPath: string | null
  pdfSha1: string | null
  fileKind: FileKind | null
  htmlDeckId?: string
  htmlCanvasSize?: import('./html-deck.js').HtmlCanvasSize
  totalSlides: number
  currentSlide: number
  slideMenuOpen?: boolean
  slideMenuOpenedAt?: number
  slideTriggerState?: SlideTriggerState
  slideTriggerHistory?: Record<number, SlideTriggerState>
  slideEnteredAt?: number
  slideAudioClick?: { id: string; sha: string; slide: number; takeId?: string; at: number; cues: SlideAudioCue[] }
  /** Number of audio-only main-sequence clicks consumed on the current PPTX page. */
  slideAdvanceStep?: number
  /** Linked board cells already visited during the current program take. */
  slideVisitedLinks?: Record<number, string[]>
  /** Off-air staging deck (operator only). `take` promotes it to program. */
  preview: DeckState
  blackout: boolean
  video: VideoState
  /** Видео, вшитые в слайды программного PPTX (см. SlideMedia). */
  slideMedia: SlideMedia[]
  slideTransitions?: Record<number, import('./pptx-transition.js').PptxSlideTransition>
  slideBuilds?: Record<number, SlideBuildAnimation>
  slideLinks?: Record<number, SlideVideoLink[]>
  slideKiosk?: boolean
  slideNumbering?: import('./slide-numbering').SlideNumbering
  materialSettings: import('./material-settings.js').MaterialSettings
  timer: TimerState
  /** Independent countdown over the audience feed; speaker timer is unaffected. */
  audienceTimer: import('./audience-timer.js').AudienceTimerState
  timerMode: TimerMode
  timerPosition: TimerPosition
  timerScale: number
  /**
   * Центр таймера в режиме 'free' — доли экрана суфлёра (0..1), а не пиксели:
   * переживает смену разрешения и переезд на другой дисплей.
   */
  timerFree: { x: number; y: number }
  /** Свой цвет цифр таймера на суфлёре (#rrggbb); null — стандартный зелёный. */
  timerFont: string
  timerColor: string | null
  /** Жёлтый/красный в конце отсчёта поверх своего цвета (по умолчанию да). */
  timerWarnColors: boolean
  /**
   * Колонки суфлёра: ширина «Дальше/Заметки» в % окна (18–60) и доля «Дальше»
   * по высоте колонки (15–85; null — поровну). Раньше жили в localStorage окна
   * суфлёра — их нельзя было менять от оператора.
   */
  speakerToolbarScale: number
  speakerLayout: { sidebarPct: number; nextPct: number | null }
  /** Сообщение спикеру: центр в долях экрана (null — сверху по центру) и масштаб. */
  speakerMsgLayout: { pos: { x: number; y: number } | null; scale: number }
  videoTakeMode: VideoTakeMode
  slideTakeMode: SlideTakeMode
  takeFadeMs: number
  takeTransition: TakeTransition | null
  dxvOverlay: { path: string; sha1: string; id: string; at: number; durationSec: number } | null
  notesFontSize: number
  notes: Record<number, string>
  layout: Layout
  displayMap: DisplayMap
  playlist: PlaylistEntry[]
  playlistFolders: PlaylistFolder[]
  /**
   * id записей плейлиста, чьи файлы сейчас не находятся на диске (материал
   * переехал, флешка не та, проект приехал с другой машины). Пересчитывается
   * при открытии проекта, восстановлении сессии, добавлении файлов и по кнопке
   * «Проверить файлы». Оператор должен узнать о пропаже при подготовке, а не в
   * момент выдачи в зал.
   */
  missingIds: string[]
  /**
   * Пути материалов, которых нет на диске, — включая элементы списков.
   * По ним редактор списка помечает конкретную пропавшую фотографию: id
   * записи для пачки из сорока файлов ничего не говорит оператору.
   */
  missingPaths: string[]
  /**
   * PPTX, у которых LibreOffice подставил другие шрифты (путь → названия из
   * презентации). Вёрстка таких слайдов может отличаться от PowerPoint.
   */
  fontIssues: Record<string, string[]>
  currentPlaylistId: string | null
  standaloneContentFits?: Record<string, LiveFit>
  playlistCompact: boolean
  autoAdvance: boolean
  audioPlayerFiles: import('./audio-file.js').AudioPlayerFiles
  keyVisualPath: string | null
  projectPath: string | null
  projectTransfer: ProjectTransferStatus | null
  audienceWindowed: boolean
  audienceAlwaysOnTop: boolean
  /** Output device id for video sound (setSinkId). null = system default. */
  audioOutputId: string | null
  /**
   * Предпрослушка (SOLO/PFL): отдельный выход под наушники оператора, чтобы
   * послушать ролик или живой вход в превью, пока эфир идёт своим трактом.
   * null = предпрослушка ВЫКЛЮЧЕНА (превью немое). Именно выключена, а не
   * «системный по умолчанию»: на площадке дефолтный выход запросто окажется
   * трактом зала, и превью зазвучало бы в зал.
   */
  previewAudioOutputId: string | null
  /** Flash message on the speaker monitor; stays (blinking) until cleared. null = none. */
  speakerMessage: string | null
  /** User-editable texts of the six speaker-message preset buttons (ПКМ по кнопке); '' = пустой слот. */
  speakerMsgPresets: string[]
  /** Sound cue on the operator: ticks in the last 10s of a countdown. */
  timerTickEnabled: boolean
  /** Sound cue on the operator: gong when the countdown hits zero / wraps a loop round. */
  timerGongEnabled: boolean
  /** Loop mode: countdown restarts automatically on zero (15/30-second rounds etc.). */
  timerLoop: boolean
  /**
   * Зациклен ли ролик, который сейчас в эфире. Это **производная** от записи
   * плейлиста (`PlaylistEntry.loop`) — состояние держит её для рендереров,
   * источник истины и персист живут в записи. Файл, открытый мимо плейлиста
   * (Cmd+O), хранит флаг только на время показа.
   */
  videoLoop: boolean
  /**
   * Какой элемент списка сейчас в эфире (kind='list'), −1 = список не играет.
   * Проигрывателем списка рулит main: он же держит таймер фотографий и ловит
   * конец ролика, а рендереры просто показывают текущий файл как обычно.
   */
  listIndex: number
  /**
   * Позиция в очереди обхода (в режиме «вперемешку» она не совпадает с
   * listIndex). Нужна и оператору: «Список 3 из 12» считается по ней.
   */
  listPos: number
  /**
   * Какой элемент списка показан в превью (−1 — превью не держит список).
   * Оператор листает пачку теми же ◀ ▶, что и слайды, — посмотреть с клиентом
   * до выдачи в зал.
   */
  previewListIndex: number
  /** User-editable minutes of the four timer preset buttons (ПКМ по кнопке). */
  timerAdjustments: number[]
  timerPresets: number[]
  /** Opt-in double-click TAKE; false keeps playlist activation in Preview. */
  /**
   * Global clicker: PgUp/PgDn switch program slides system-wide (globalShortcut),
   * so the speaker keeps clicking while the operator works in a browser/Finder.
   * While on, PgUp/PgDn are unavailable to other apps. Blank (.) and Take stay local.
   */
  clickerGlobal: boolean
  /**
   * Also grab ←/→ arrows globally — for clickers that send arrows instead of
   * PgUp/PgDn (Logitech Spotlight without Logi Options). Steals arrows from
   * every other app while active, so it's a separate opt-in.
   */
  clickerGlobalArrows: boolean
  clickerArrowAxis: 'horizontal' | 'vertical'
  /**
   * Мониторы выходов под эфиром: живые снимки окон суфлёра и зала (~2 fps),
   * чтобы оператор видел, что реально ушло на внешние экраны — таймер,
   * заметки, неснятое сообщение спикеру. Выключается в «Настройке экранов».
   */
  outputMonitorsEnabled: boolean
  /** Тема окна оператора; персистится. */
  uiTheme: UiTheme
  /** Внешнее управление (Stream Deck / Companion / OSC): настройки + живой статус. */
  remote: RemoteStatus
  /** Встроенная трансляция: настройки + живой статус. */
  stream: StreamStatus
  /** Выходы OMT (Open Media Transport) в сеть: настройки + живой статус. */
  omt: OmtStatus
  /** Syphon/Spout для Resolume/OBS: настройка + фактический статус. */
  syphon: SyphonStatus
  /** Independent local GPU output of the confidence monitor. */
  syphonPrompter: SyphonStatus
  ndi: NdiStatus
}

/**
 * Выходы OMT (main/omt/) — источники в локальной сети для vMix 29+, OBS
 * (плагин OMT) и других программ: таймер на прозрачном фоне (кладётся поверх
 * картинки без ключа), зал (то, что на проекторе) и суфлёр.
 */
export type OmtOutputId = 'timer' | 'program' | 'prompter'

export const OMT_OUTPUTS: readonly OmtOutputId[] = ['timer', 'program', 'prompter']

/** Разрешение выхода — высота кадра 16:9: 720p, 1080p. */
export type OmtResolution = 720 | 1080

export const OMT_RESOLUTIONS: readonly OmtResolution[] = [720, 1080]

/**
 * Частота кадров выхода. Неподвижную картинку мы повторяем с этой частотой,
 * а кодек VMX сжимает каждый кадр целиком — поток пропорционален частоте.
 */
export type OmtFps = 15 | 25 | 30

export const OMT_FPS: readonly OmtFps[] = [15, 25, 30]

export interface OmtSettings {
  /** Какие выходы отдавать в сеть. */
  enabled: Record<OmtOutputId, boolean>
  /** Имена источников; у получателя — «КОМПЬЮТЕР (имя)». */
  names: Record<OmtOutputId, string>
  /**
   * Разрешение. Таймер рисуется ровно в нём; зал и суфлёр больше него
   * ужимаются, а меньше — уходят как есть (получатель растянет сам).
   */
  sizes: Record<OmtOutputId, OmtResolution>
  /** Частота кадров. */
  fps: Record<OmtOutputId, OmtFps>
  /** Отдавать в выход «Зал» звук эфира. */
  programAudio: boolean
  /** Показывать на таймере сообщение спикеру. */
  timerMessage: boolean
}

export type OmtOutputState = 'off' | 'on' | 'error'

export interface OmtOutputStatus {
  state: OmtOutputState
  /** Полное имя в сети: «КОМПЬЮТЕР (CueDeck Timer)». */
  address: string | null
  /** Сколько программ смотрят источник. */
  receivers: number
  /** Tally от vMix: источник в эфире / в превью у получателя. */
  program: boolean
  preview: boolean
  error: string | null
}

export interface OmtStatus extends OmtSettings {
  /** Библиотека libomt загрузилась (null — ещё не пробовали: ни один выход не включали). */
  available: boolean | null
  /** Почему libomt недоступна. */
  error: string | null
  outputs: Record<OmtOutputId, OmtOutputStatus>
}

export const OMT_OUTPUT_OFF: OmtOutputStatus = {
  state: 'off', address: null, receivers: 0, program: false, preview: false, error: null,
}

export const DEFAULT_OMT_SETTINGS: OmtSettings = {
  enabled: { timer: false, program: false, prompter: false },
  names: { timer: 'CueDeck Timer', program: 'CueDeck Program', prompter: 'CueDeck Prompter' },
  sizes: { timer: 1080, program: 1080, prompter: 1080 },
  fps: { timer: 30, program: 30, prompter: 30 },
  programAudio: true,
  timerMessage: true,
}

/**
 * Syphon (main/syphon-settings.ts, main/syphon-gpu-audience.ts) — локальный видеовыход зала для
 * Resolume/OBS: Syphon на macOS, Spout на Windows. Только картинка, без звука. Настройка живёт в
 * electron-store; runtime-состояние отдельное: requested enabled может быть
 * true, пока выход заблокирован физическим залом, OMT «Зал» или стримом.
 */
export type SyphonRuntimeState = 'off' | 'starting' | 'on' | 'blocked' | 'error' | 'unavailable'

export type SyphonReason =
  | 'packaged'
  | 'macos-version'
  | 'platform'
  | 'native-missing'
  | 'synthetic'
  | 'cpu-bridge'
  | 'layout'
  | 'physical-audience'
  | 'audience-lease'
  | 'stream'
  | 'omt-program'
  | 'busy'
  | 'stop-timeout'
  | 'runtime'
  | 'start-refused'

export interface SyphonSettings {
  /** Оператор просит выход работать; фактическое состояние — в status. */
  enabled: boolean
  /** Имя источника в Resolume/OBS. */
  name: string
}

export interface SyphonStatus extends SyphonSettings {
  state: SyphonRuntimeState
  /** Почему выход не работает; null у off/starting/on. */
  reason: SyphonReason | null
  /** Техническая подробность для error/unavailable (английский текст). */
  detail: string | null
  /** Физический размер кадра; всегда 1920×1080. */
  target: { width: number; height: number }
  /** Фактический размер последнего кадра; null до первого кадра. */
  actual: { width: number; height: number } | null
}

export const SYPHON_TARGET = { width: 1920, height: 1080 } as const
export const SYPHON_NAME_MAX = 64

export const DEFAULT_SYPHON_SETTINGS: SyphonSettings = {
  enabled: false,
  name: 'CueDeck Program',
}

export const DEFAULT_SYPHON_PROMPTER_SETTINGS: SyphonSettings = {
  enabled: false,
  name: 'CueDeck Prompter',
}

export function defaultSyphonStatus(): SyphonStatus {
  return {
    ...DEFAULT_SYPHON_SETTINGS,
    state: 'off',
    reason: null,
    detail: null,
    target: { ...SYPHON_TARGET },
    actual: null,
  }
}

/**
 * Выходы NDI (main/ndi/) — источники в локальной сети, которые видят OBS,
 * vMix, Wirecast и другие NDI-совместимые программы: таймер на прозрачном
 * фоне, зал (то, что на проекторе) и суфлёр. В отличие от OMT, NDI сам кодирует
 * кадр, поэтому мы отдаём сырой BGRA без своего кодека.
 */
export type NdiOutputId = 'timer' | 'program' | 'prompter'

export const NDI_OUTPUTS: readonly NdiOutputId[] = ['timer', 'program', 'prompter']

/** Разрешение выхода — высота кадра 16:9: 720p, 1080p, 4K. */
export type NdiResolution = 720 | 1080 | 2160

export const NDI_RESOLUTIONS: readonly NdiResolution[] = [720, 1080, 2160]

/** Частота кадров выхода — с ней повторяем кадры в NDI. */
export type NdiFps = 15 | 25 | 30 | 50 | 60

export const NDI_FPS: readonly NdiFps[] = [15, 25, 30, 50, 60]

export interface NdiSettings {
  /** Какие выходы отдавать в сеть. */
  enabled: Record<NdiOutputId, boolean>
  /** Имена источников; у получателя — «КОМПЬЮТЕР (имя)». */
  names: Record<NdiOutputId, string>
  /**
   * Разрешение. Таймер рисуется ровно в нём; зал и суфлёр больше него
   * ужимаются, а меньше — уходят как есть (получатель растянет сам).
   */
  sizes: Record<NdiOutputId, NdiResolution>
  /** Частота кадров. */
  fps: Record<NdiOutputId, NdiFps>
  /** Отдавать в выход «Зал» звук эфира. */
  programAudio: boolean
  /** Показывать на таймере сообщение спикеру. */
  timerMessage: boolean
}

export type NdiOutputState = 'off' | 'on' | 'error'

export interface NdiOutputStatus {
  state: NdiOutputState
  /** Полное имя в сети: «КОМПЬЮТЕР (CueDeck Timer)». */
  address: string | null
  /** Сколько программ смотрят источник. */
  receivers: number
  /** Tally от получателя: источник в эфире / в превью. */
  program: boolean
  preview: boolean
  error: string | null
}

export interface NdiStatus extends NdiSettings {
  /** Библиотека NDI загрузилась (null — ещё не пробовали: ни один выход не включали). */
  available: boolean | null
  /** Почему NDI недоступна. */
  error: string | null
  outputs: Record<NdiOutputId, NdiOutputStatus>
}

export const NDI_OUTPUT_OFF: NdiOutputStatus = {
  state: 'off', address: null, receivers: 0, program: false, preview: false, error: null,
}

export const DEFAULT_NDI_SETTINGS: NdiSettings = {
  enabled: { timer: false, program: false, prompter: false },
  names: { timer: 'CueDeck Timer', program: 'CueDeck Program', prompter: 'CueDeck Prompter' },
  sizes: { timer: 1080, program: 1080, prompter: 1080 },
  fps: { timer: 30, program: 30, prompter: 30 },
  programAudio: true,
  timerMessage: true,
}

/**
 * Внешнее управление (main/remote/). Слушатели живут в main, поэтому
 * команды доходят независимо от того, какое окно в фокусе и в фокусе ли
 * CueDeck вообще. По умолчанию выключено; `lan: false` — слушаем только
 * 127.0.0.1 (Stream Deck воткнут в этот же компьютер), `true` — все сетевые
 * интерфейсы (Companion на другой машине).
 */
export interface RemoteSettings {
  enabled: boolean
  httpPort: number
  oscPort: number
  lan: boolean
  /** Device-local opt-in; old settings/profiles omit it. Never contains the key. */
  networkAuth?: boolean
  /** Отправлять состояние (таймер, слайды, ролик) в Bitfocus Companion — кнопки его показывают. */
  companionPush: boolean
  /** Где Companion: `хост:порт` его веб-интерфейса (по умолчанию тот же компьютер). */
  companionHost: string
}

export type RemoteListenerState = 'off' | 'on' | 'error'

export interface RemoteStatus extends RemoteSettings {
  networkAuthError?: string | null
  http: RemoteListenerState
  osc: RemoteListenerState
  httpError: string | null
  oscError: string | null
  /** Адреса, по которым нас видно: 127.0.0.1, а при lan — IPv4 сетевых карт. */
  hosts: string[]
  companion: RemoteListenerState
  companionError: string | null
}

export const DEFAULT_REMOTE_SETTINGS: RemoteSettings = {
  enabled: false,
  httpPort: 9420,
  oscPort: 9421,
  lan: false,
  networkAuth: false,
  companionPush: true,
  companionHost: '127.0.0.1:8000',
}

/**
 * Встроенная трансляция RTMP/RTMPS (main/stream/). Кодирует окно
 * зала (аппаратный H.264 + AAC средствами Chromium, без ffmpeg) и раздаёт
 * одни и те же пакеты на несколько площадок сразу.
 */
export interface StreamDestination {
  id: string
  /** Подпись для оператора: «VK», «YouTube»… */
  name: string
  /** Адрес сервера: rtmp://… или rtmps://… (без ключа). */
  url: string
  /** Ключ потока. Секрет: в отчёт о проблеме не попадает. */
  key: string
  enabled: boolean
}

export interface StreamSettings {
  destinations: StreamDestination[]
  /** Высота кадра, ширина — по 16:9: 480/720/1080. */
  height: number
  /** 25/30. */
  fps: number
  videoKbps: number
  audioKbps: number
  /** Интервал ключевых кадров, с: 2 — стандарт, 1 — просит Rutube. */
  keyframeSec: number
  /** Звук эфира (ролики, живой вход — то, что звучит в зале). */
  programOn: boolean
  programGainDb: number
  /** Аудиовход с пульта — по метке устройства (id меняется при перевтыкании). */
  inputLabel: string | null
  inputOn: boolean
  inputGainDb: number
}

export const STREAM_HEIGHTS = [480, 720, 1080] as const
export const STREAM_FPS = [25, 30] as const
export const STREAM_VIDEO_KBPS = [1500, 2500, 3000, 4500, 6000, 8000, 10000, 12000, 16000, 20000, 30000, 40000] as const
export const STREAM_AUDIO_KBPS = [96, 128, 160, 192, 256, 320] as const
export const STREAM_KEYFRAME_SEC = [1, 2, 4] as const
export const STREAM_MAX_DESTINATIONS = 5

export const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  destinations: [],
  height: 1080,
  fps: 30,
  videoKbps: 6000,
  audioKbps: 160,
  keyframeSec: 2,
  programOn: true,
  programGainDb: 0,
  inputLabel: null,
  inputOn: true,
  inputGainDb: 0,
}

/** Параметры кодеков от окна-кодировщика: из них main строит заголовки FLV. */
export interface StreamEncoderConfig {
  width: number
  height: number
  fps: number
  /** AVCDecoderConfigurationRecord (decoderConfig.description). */
  avcC: Uint8Array
  sampleRate: number
  channels: number
  /** AudioSpecificConfig AAC. */
  asc: Uint8Array
  /** Date.now() в момент, от которого кодировщик считает метки времени. */
  t0: number
}

export interface StreamEncoderStatus {
  state: 'starting' | 'ok' | 'error'
  error?: string
  fps: number
  /** Кадров за секунду пропущено: кодер не успевал. */
  skipped: number
  /** Есть ли картинка с окна зала (false — шлём последний кадр/чёрный). */
  video: boolean
}

export type StreamDestState = 'off' | 'connecting' | 'live' | 'reconnecting' | 'error'

export interface StreamDestStatus {
  id: string
  state: StreamDestState
  error: string | null
  /** Фактический поток на площадку, кбит/с. */
  kbps: number
  /** Сколько кадров выброшено из-за медленной сети (с начала трансляции). */
  dropped: number
  /** Кадров видео отправлено в это соединение. */
  framesSent: number
  /** Очередь отправки в сокете, мс потока: растёт — канал не успевает. */
  backlogMs: number
  /** Сколько байт сервер подтвердил (RTMP Acknowledgement), МБ; null — сервер не шлёт. */
  ackedMB: number | null
  reconnects: number
  /** С какого момента в эфире (текущее соединение). */
  liveSince: number | null
}

/** Чья сторона: компьютер (кодирование, захват), сеть (канал), площадка (сервер). */
export type StreamSide = 'local' | 'network' | 'remote'

export interface StreamLogEntry {
  at: number
  level: 'info' | 'warn' | 'error'
  side?: StreamSide
  text: string
}

export interface StreamReason {
  side: StreamSide
  text: string
}

export interface StreamStatus {
  settings: StreamSettings
  /** Оператор нажал «Старт» и ещё не нажал «Стоп». */
  running: boolean
  startedAt: number | null
  encoder: 'off' | 'starting' | 'ok' | 'error'
  encoderError: string | null
  /** Фактическая частота кодирования. */
  fps: number
  destinations: StreamDestStatus[]
  /** Кнопке Stream мигать жёлтым: ошибка, переподключение, потери кадров за последние секунды. */
  warn: boolean
  /** Почему мигает — с пометкой, чья сторона. */
  reasons: StreamReason[]
  /** Кадров/с пропущено кодировщиком (компьютер не успевает). */
  encoderSkipped: number
  /** Захвачено ли окно зала. */
  capture: boolean
  /** Журнал событий трансляции, новые сверху (до 200). */
  log: StreamLogEntry[]
}

/** Slots 4–6 are empty by default — free rows the user fills in via ПКМ. */
export const DEFAULT_SPEAKER_MSG_PRESETS = [
  'Заканчивайте', // i18n-ok: ключ словаря, t() при показе
  'Ближе к микрофону', // i18n-ok: ключ словаря, t() при показе
  'Финальный слайд', // i18n-ok: ключ словаря, t() при показе
  '',
  '',
  '',
]

export const DEFAULT_TIMER_PRESETS = [5, 10, 15, 20]

/**
 * Donation page URL. Empty string hides every donate entry point
 * (Help menu item + link in the hotkeys modal).
 */
export const DONATE_URL = 'https://pay.cloudtips.ru/p/b79fa042'

/** Бот поддержки в Telegram: сюда присылают zip из «Сообщить о проблеме», вопросы и идеи. */
export const SUPPORT_URL = 'https://t.me/CueDeckSupport_Bot'

export interface DisplayInfo {
  id: number
  label: string
  internal: boolean
  bounds: { x: number; y: number; width: number; height: number }
}

export interface OpenPdfResult {
  ok: boolean
  needsLibreOffice?: boolean
  path?: string
  totalSlides?: number
  sha1?: string
  sha1Mismatch?: boolean
  cancelled?: boolean
  error?: string
  kind?: FileKind
}

// ── Диагностика (diag.ts): журнал, маркеры, отчёт о проблеме ────────────────

/** Момент, отмеченный оператором по хоткею/меню: «здесь было что-то не то». */
export interface DiagMarker {
  n: number
  /** Локальное время «HH:MM:SS» — так же, как в журнале. */
  at: string
  context?: ReportMarkerContext
}

export interface ReportMaterials {
  token: string
  files: { name: string; bytes: number }[]
  bytes: number
}

export interface DiagInfo {
  /** Прошлая сессия завершилась не через штатный выход (краш, kill, питание). */
  abnormalPrevious: boolean
  markers: DiagMarker[]
  logPath: string
}

export type ReportResult = { ok: true; path: string } | { ok: false; error: string }

// ── Профили площадки ─────────────────────────────────────────────────────────

/**
 * Звуковой выход в профиле. id устройства у Chromium свой на каждом компьютере
 * (и меняется после переустановки драйвера), поэтому главное — имя: по нему
 * выход ищется при применении. id — подсказка для той же машины.
 * null — «системный по умолчанию» у эфира и «выключена» у предпрослушки.
 */
export interface ProfileAudioOutput {
  id: string
  label: string
}

/**
 * Настройки площадки: всё, что оператор выставляет под конкретный зал и
 * конкретные экраны. НЕ входят: плейлист и заставка (это проект), тема, язык,
 * кегль заметок и горячие клавиши (это вкусы оператора, а не площадка), путь к
 * LibreOffice (это компьютер), длительность таймера (она у каждого спикера своя —
 * профиль, применённый посреди выступления, не должен её трогать).
 */
export interface VenueProfileSettings {
  layout: Layout
  audienceWindowed: boolean
  audienceAlwaysOnTop: boolean
  outputMonitorsEnabled: boolean
  audioMain: ProfileAudioOutput | null
  audioPreview: ProfileAudioOutput | null
  timerMode: TimerMode
  timerPosition: TimerPosition
  timerScale: number
  timerFree: { x: number; y: number }
  timerFont: string
  timerColor: string | null
  timerWarnColors: boolean
  timerTickEnabled: boolean
  timerGongEnabled: boolean
  timerLoop: boolean
  timerPresets: number[]
  speakerToolbarScale: number
  speakerLayout: { sidebarPct: number; nextPct: number | null }
  speakerMsgLayout: { pos: { x: number; y: number } | null; scale: number }
  speakerMsgPresets: string[]
  videoTakeMode: VideoTakeMode
  slideTakeMode: SlideTakeMode
  autoAdvance: boolean
  clickerGlobal: boolean
  clickerGlobalArrows: boolean
  clickerArrowAxis: 'horizontal' | 'vertical'
  remote: RemoteSettings
  midiInputs: string[]
}

/**
 * Группы настроек профиля — оператор выбирает, какие сохранять: «обновить в
 * своём профиле только пресеты, не трогая звук и экраны» (Азат 2026-09-28).
 * Применяются только группы, которые в профиле есть.
 */
export type ProfileGroup = 'screens' | 'audio' | 'prompter' | 'timer' | 'presets' | 'take' | 'clicker' | 'remote' | 'midi'

export interface VenueProfile {
  id: string
  name: string
  /** Какие группы профиль хранит; остальные поля settings при применении не трогаются. */
  groups: ProfileGroup[]
  /** Когда сохранён (ISO). */
  savedAt: string
  settings: VenueProfileSettings
}

/** Что осталось сделать окну оператора после применения профиля (звук — там). */
export type ProfileApplyResult =
  | {
      ok: true
      name: string
      /** Что применено на самом деле: отмеченное ∩ то, что есть в профиле. */
      groups: ProfileGroup[]
      /** Применять ли звук; нет — окно оператора звук не трогает. */
      audio: boolean
      audioMain: ProfileAudioOutput | null
      audioPreview: ProfileAudioOutput | null
      /** Раскладка отличалась — окна зала/суфлёра пересобраны. */
      layoutChanged: boolean
    }
  | { ok: false; error: string }
