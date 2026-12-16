import { sanitizeHtmlCanvasSize } from '../shared/html-deck.js'
import { isPlaylistColor } from '../shared/playlist-colors.js'
import { timerFont } from '../shared/timer-font.js'
import { DEFAULT_TIMER_ADJUSTMENTS, timerAdjustments } from '../shared/timer-controls.js'
import { sanitizeSlideFadeMs } from '../shared/slide-transition.js'
import { sanitizeStoredVideoRange } from '../shared/video-range.js'
import { isPresentationBackend, type PresentationBackend } from '../shared/presentation-preparation.js'
import { sanitizeSpeakerToolbarScale } from '../shared/prompter-toolbar.js'
import { DEFAULT_TAKE_FADE_MS, sanitizeTakeFadeMs } from '../shared/take-transition.js'
import Store from 'electron-store'
import { startupSettings, DEFAULT_STARTUP_SETTINGS, type StartupSettings, type SessionCheckpoint } from '../shared/startup-settings.js'
import { audienceTimerConfig, DEFAULT_AUDIENCE_TIMER, type AudienceTimerConfig } from '../shared/audience-timer.js'
import { DEFAULT_MATERIAL_SETTINGS, sanitizeMaterialSettings, type MaterialSettings } from '../shared/material-settings.js'
import { screen } from 'electron'
import type { DisplayMap, Layout } from './layout.js'
import { sanitizePlaylistFolders } from '../shared/playlist-folders.js'
import type { PlaylistFolder, PlaylistEntry, RemoteSettings, VenueProfile, SlideTakeMode, TimerMode, TimerPosition, UiTheme, VideoTakeMode } from './state.js'
import { DEFAULT_SPEAKER_MSG_PRESETS, DEFAULT_TIMER_PRESETS } from './state.js'
import {
  DEFAULT_NDI_SETTINGS, NDI_FPS, NDI_OUTPUTS, NDI_RESOLUTIONS,
  type NdiFps, type NdiResolution, type NdiSettings,
  DEFAULT_OMT_SETTINGS,
  OMT_FPS,
  OMT_OUTPUTS,
  OMT_RESOLUTIONS,
  DEFAULT_REMOTE_SETTINGS,
  DEFAULT_STREAM_SETTINGS,
  STREAM_AUDIO_KBPS,
  STREAM_FPS,
  STREAM_HEIGHTS,
  STREAM_KEYFRAME_SEC,
  STREAM_MAX_DESTINATIONS,
  DEFAULT_SYPHON_SETTINGS,
  DEFAULT_SYPHON_PROMPTER_SETTINGS,
  SYPHON_NAME_MAX,
  type OmtFps,
  type OmtResolution,
  type OmtSettings,
  type StreamDestination,
  type StreamSettings,
  type SyphonSettings,
} from '../shared/types.js'
import { EN } from '../shared/i18n-en.js'
import { parseLang, t, type Lang } from '../shared/i18n.js'
import { cleanSyphonName } from '../shared/syphon.js'

interface SavedMapping {
  layout: Layout
  displayMap: DisplayMap
}

interface PersistedShape {
  startup: StartupSettings
  sessionCheckpoint?: SessionCheckpoint
  restorePending: boolean
  recoveryRun?: { active: boolean; crashes: number }
  audienceTimer: Partial<AudienceTimerConfig>
  materialSettings: MaterialSettings
  mappings: Record<string, SavedMapping>
  lastPdfPath: string | null
  lastDurationMs: number
  timerMode: TimerMode
  timerPosition: TimerPosition
  timerScale: number
  timerFree: { x: number; y: number }
  timerFont: string
  timerColor: string | null
  timerWarnColors: boolean
  speakerToolbarScale: number
  speakerLayout: { sidebarPct: number; nextPct: number | null }
  speakerMsgLayout: { pos: { x: number; y: number } | null; scale: number }
  videoTakeMode: VideoTakeMode
  slideTakeMode: SlideTakeMode
  takeFadeMs: number
  notesFontSize: number
  playlist: PlaylistEntry[]
  playlistFolders: PlaylistFolder[]
  currentPlaylistId: string | null
  playlistCompact: boolean
  autoAdvance: boolean
  keyVisualPath: string | null
  projectPath: string | null
  audienceWindowed: boolean
  audienceAlwaysOnTop: boolean
  audioOutputId: string | null
  previewAudioOutputId: string | null
  /** Путь к LibreOffice, указанный оператором вручную (установка вне стандартных папок). */
  pptxBackend: PresentationBackend
  powerpointPath: string | null
  sofficePath: string | null
  timerTickEnabled: boolean
  timerGongEnabled: boolean
  timerLoop: boolean
  askLayoutOnStartup: boolean
  clickerGlobal: boolean
  clickerGlobalArrows: boolean
  clickerArrowAxis: 'horizontal' | 'vertical'
  speakerMsgPresets: string[]
  timerAdjustments: number[]
  timerPresets: number[]
  outputMonitorsEnabled: boolean
  uiTheme: UiTheme
  /**
   * Язык интерфейса. Нет в файле — ещё не выбирали: при запуске спросим
   * (lang-dialog.ts). В STORE_DEFAULTS его нет сознательно — иначе он
   * записался бы в файл сам и вопрос не прозвучал бы никогда.
   */
  uiLang?: Lang
  /** Внешнее управление (remote/server.ts). */
  remote: RemoteSettings
  /** Встроенная трансляция (stream/streamer.ts); ключи площадок — здесь же, как у OBS. */
  stream: StreamSettings
  /** Выходы OMT (omt/outputs.ts). */
  omt: OmtSettings
  /** Syphon для Resolume/OBS (syphon-settings.ts). Нет в файле — не трогали (env QA). */
  syphon?: SyphonSettings
  ndi: NdiSettings
  syphonPrompter?: SyphonSettings
  /** MIDI-входы, которые слушает CueDeck — имена устройств («Настройки → MIDI»). */
  midiInputs: string[]
  /** Профили площадки (profiles.ts) — список, новые в конце. */
  venueProfiles: VenueProfile[]
  /** Время прошлого запуска — по нему пропускаем плашку при быстром рестарте. */
  lastLaunchAt: number
  /**
   * Штатно ли завершилась прошлая сессия (diag.ts): false на старте, true перед
   * app.exit. Запустились с false — значит в прошлый раз упали или убили.
   */
  cleanExit: boolean
}

// Leave cue flags absent until first restore so pre-hall settings can migrate.
const { tickEnabled: _tick, gongEnabled: _gong, loop: _loop, ...audienceTimerDefaults } = DEFAULT_AUDIENCE_TIMER
const STORE_DEFAULTS: PersistedShape = {
  startup: { ...DEFAULT_STARTUP_SETTINGS },
  restorePending: false,
  audienceTimer: audienceTimerDefaults,
  materialSettings: { ...DEFAULT_MATERIAL_SETTINGS },
  mappings: {},
  lastPdfPath: null,
  lastDurationMs: 30 * 60 * 1000,
  timerMode: 'countdown',
  timerPosition: 'top-right',
  timerScale: 1,
  timerFree: { x: 0.85, y: 0.12 },
  timerFont: 'system',
    timerColor: null,
  timerWarnColors: true,
  speakerToolbarScale: 1,
  speakerLayout: { sidebarPct: 37, nextPct: null },
  speakerMsgLayout: { pos: null, scale: 1 },
  videoTakeMode: 'play-start',
  slideTakeMode: 'from-start',
  takeFadeMs: DEFAULT_TAKE_FADE_MS,
  notesFontSize: 18,
  playlist: [],
  playlistFolders: [],
  currentPlaylistId: null,
  playlistCompact: false,
  autoAdvance: false,
  keyVisualPath: null,
  projectPath: null,
  audienceWindowed: false,
  audienceAlwaysOnTop: true,
  audioOutputId: null,
  previewAudioOutputId: null,
  pptxBackend: process.platform === 'darwin' || process.platform === 'win32' ? 'powerpoint-static' : 'libreoffice',
  powerpointPath: null,
  sofficePath: null,
  timerTickEnabled: false,
  timerGongEnabled: false,
  timerLoop: false,
  askLayoutOnStartup: true,
  clickerGlobal: false,
  clickerGlobalArrows: false,
  clickerArrowAxis: 'horizontal',
  speakerMsgPresets: [...DEFAULT_SPEAKER_MSG_PRESETS],
  timerAdjustments: [...DEFAULT_TIMER_ADJUSTMENTS],
    timerPresets: [...DEFAULT_TIMER_PRESETS],
  outputMonitorsEnabled: true,
  // Новые установки — светлая (Азат 2026-09-24). У старых тема уже записана в
  // файл настроек явно, их это не переключит.
  uiTheme: 'light',
  remote: { ...DEFAULT_REMOTE_SETTINGS },
  stream: { ...DEFAULT_STREAM_SETTINGS },
  omt: { ...DEFAULT_OMT_SETTINGS },
  ndi: { ...DEFAULT_NDI_SETTINGS },
  midiInputs: [],
  venueProfiles: [],
  lastLaunchAt: 0,
  cleanExit: true,
}

let _store: Store<PersistedShape> | null = null

function store(): Store<PersistedShape> {
  if (!_store) {
    _store = new Store<PersistedShape>({ name: 'cue-deck', defaults: STORE_DEFAULTS })
  }
  return _store
}

export const getStartupSettings = (): StartupSettings => startupSettings(store().get('startup'))
export const setStartupSettings = (value: StartupSettings): void => { store().set('startup', startupSettings(value)) }
export const getSessionCheckpoint = (): SessionCheckpoint | undefined => store().get('sessionCheckpoint')
export const setSessionCheckpoint = (value: SessionCheckpoint): void => { store().set('sessionCheckpoint', value) }
export const getRestorePending = (): boolean => store().get('restorePending') === true
export const setRestorePending = (value: boolean): void => { store().set('restorePending', value) }
export const getRecoveryRun = (): { active: boolean; crashes: number } | undefined => store().get('recoveryRun')
export const setRecoveryRun = (value: { active: boolean; crashes: number }): void => { store().set('recoveryRun', value) }

function topologyKey(displayIds: number[]): string {
  return [...displayIds].sort((a, b) => a - b).join(',')
}

export function currentTopologyKey(): string {
  return topologyKey(screen.getAllDisplays().map((d) => d.id))
}

export function getSavedMapping(): SavedMapping | null {
  const key = currentTopologyKey()
  const mappings = store().get('mappings')
  return mappings[key] ?? null
}

export function saveMapping(layout: Layout, displayMap: DisplayMap): void {
  const key = currentTopologyKey()
  const mappings = store().get('mappings')
  mappings[key] = { layout, displayMap }
  store().set('mappings', mappings)
}

export function getLastLaunchAt(): number {
  return store().get('lastLaunchAt')
}

export function setLastLaunchAt(ts: number): void {
  store().set('lastLaunchAt', ts)
}

export function getCleanExit(): boolean {
  return store().get('cleanExit')
}

export function setCleanExit(value: boolean): void {
  store().set('cleanExit', value)
}

/** Все сохранённые настройки целиком — для отчёта о проблеме (diag.ts). */
export function dumpPrefs(): PersistedShape {
  return store().store
}

export function getLastPdfPath(): string | null {
  return store().get('lastPdfPath')
}

export function setLastPdfPath(path: string | null): void {
  store().set('lastPdfPath', path)
}

export function getLastDurationMs(): number {
  return store().get('lastDurationMs')
}

export function setLastDurationMs(ms: number): void {
  store().set('lastDurationMs', ms)
}

export function getTimerMode(): TimerMode {
  return store().get('timerMode')
}

export function setTimerMode(mode: TimerMode): void {
  store().set('timerMode', mode)
}

export function getTimerPosition(): TimerPosition {
  return store().get('timerPosition')
}

export function setTimerPosition(pos: TimerPosition): void {
  store().set('timerPosition', pos)
}

export function getTimerScale(): number {
  return store().get('timerScale')
}

export function setTimerScale(scale: number): void {
  store().set('timerScale', scale)
}

const clamp01 = (v: unknown, def: number): number => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : def
}

export function getTimerFree(): { x: number; y: number } {
  const raw = (store().get('timerFree') ?? {}) as { x?: unknown; y?: unknown }
  return { x: clamp01(raw.x, 0.85), y: clamp01(raw.y, 0.12) }
}

export function setTimerFree(pos: { x: number; y: number }): void {
  store().set('timerFree', pos)
}

export function getTimerFont(): string { return timerFont(store().get('timerFont')) }
export function setTimerFont(value: string): void { store().set('timerFont', timerFont(value)) }

const HEX = /^#[0-9a-f]{6}$/i

export function getTimerColor(): string | null {
  const v = store().get('timerColor')
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null
}

export function setTimerColor(color: string | null): void {
  store().set('timerColor', color)
}

export function validTimerColor(v: unknown): string | null {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null
}

export function getTimerWarnColors(): boolean {
  return store().get('timerWarnColors') !== false
}

export function setTimerWarnColors(v: boolean): void {
  store().set('timerWarnColors', v)
}

const clampRange = (v: unknown, min: number, max: number, def: number): number => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : def
}

export function sanitizeSpeakerLayout(v: unknown): { sidebarPct: number; nextPct: number | null } {
  const raw = (v ?? {}) as { sidebarPct?: unknown; nextPct?: unknown }
  return {
    sidebarPct: clampRange(raw.sidebarPct, 18, 60, 37),
    nextPct: raw.nextPct === null || raw.nextPct === undefined ? null : clampRange(raw.nextPct, 15, 85, 50),
  }
}

export function getSpeakerToolbarScale(): number {
  return sanitizeSpeakerToolbarScale(store().get('speakerToolbarScale'))
}

export function setSpeakerToolbarScale(v: number): void {
  store().set('speakerToolbarScale', v)
}

export function getSpeakerLayout(): { sidebarPct: number; nextPct: number | null } {
  return sanitizeSpeakerLayout(store().get('speakerLayout'))
}

export function setSpeakerLayout(v: { sidebarPct: number; nextPct: number | null }): void {
  store().set('speakerLayout', v)
}

export function sanitizeSpeakerMsgLayout(v: unknown): { pos: { x: number; y: number } | null; scale: number } {
  const raw = (v ?? {}) as { pos?: { x?: unknown; y?: unknown } | null; scale?: unknown }
  const pos = raw.pos && typeof raw.pos === 'object'
    ? { x: Math.round(clamp01(raw.pos.x, 0.5) * 1_000_000) / 1_000_000, y: Math.round(clamp01(raw.pos.y, 0.15) * 1_000_000) / 1_000_000 }
    : null
  return { pos, scale: clampRange(raw.scale, 0.3, 3, 1) }
}

export function getSpeakerMsgLayout(): { pos: { x: number; y: number } | null; scale: number } {
  return sanitizeSpeakerMsgLayout(store().get('speakerMsgLayout'))
}

export function setSpeakerMsgLayout(v: { pos: { x: number; y: number } | null; scale: number }): void {
  store().set('speakerMsgLayout', v)
}

export function getVideoTakeMode(): VideoTakeMode {
  return store().get('videoTakeMode')
}

export function setVideoTakeMode(mode: VideoTakeMode): void {
  store().set('videoTakeMode', mode)
}

export function getSlideTakeMode(): SlideTakeMode {
  return store().get('slideTakeMode') === 'from-current' ? 'from-current' : 'from-start'
}

export function setSlideTakeMode(mode: SlideTakeMode): void {
  store().set('slideTakeMode', mode)
}

export function getNotesFontSize(): number {
  return store().get('notesFontSize')
}

export function setNotesFontSize(px: number): void {
  store().set('notesFontSize', px)
}

export function getPlaylist(): PlaylistEntry[] {
  const raw = store().get('playlist') as unknown[]
  return raw.map((e) => {
    const v = e as Record<string, unknown>
    const storedRange = v.kind === 'video' ? sanitizeStoredVideoRange(v.inSec, v.outSec) : null
    return {
      id: String(v.id),
      kind: (v.kind as PlaylistEntry['kind']) ?? 'pdf',
      filePath: String(v.filePath ?? v.pdfPath ?? ''),
      fileName: String(v.fileName ?? v.pdfName ?? ''),
      displayName: String(v.displayName ?? ''),
      speakerName: String(v.speakerName ?? ''),
      durationMs: Number(v.durationMs ?? 30 * 60 * 1000),
      // Необязательные поля переносим как есть: раньше они здесь терялись —
      // после перезапуска у живого входа сбрасывался режим вписывания.
      ...(typeof v.folderId === 'string' ? { folderId: v.folderId } : {}),
    ...(v.liveFit ? { liveFit: v.liveFit as PlaylistEntry['liveFit'] } : {}),
      ...(isPlaylistColor(v.color) ? { color: v.color } : {}),
      ...(v.loop ? { loop: true } : {}),
      ...(typeof v.sourceMuted === 'boolean' ? { sourceMuted: v.sourceMuted } : {}),
      ...(v.kind === 'pptx' && isPresentationBackend(v.pptxBackend) ? { pptxBackend: v.pptxBackend } : {}),
      ...(v.kind === 'html' ? { htmlCanvasSize: sanitizeHtmlCanvasSize(v.htmlCanvasSize) } : {}),
      ...(typeof v.slideFadeMs === 'number' ? { slideFadeMs: sanitizeSlideFadeMs(v.slideFadeMs) } : {}),
      ...(Array.isArray(v.items) ? { items: v.items as PlaylistEntry['items'] } : {}),
      ...(typeof v.photoSec === 'number' ? { photoSec: v.photoSec } : {}),
      ...(storedRange ? { inSec: storedRange.inSec, outSec: storedRange.outSec } : {}),
    }
  })
}

export function getPlaylistFolders(): PlaylistFolder[] {
  return sanitizePlaylistFolders(store().get('playlistFolders'))
}

export function setPlaylistFolders(folders: PlaylistFolder[]): void {
  store().set('playlistFolders', folders)
}

export function setPlaylist(playlist: PlaylistEntry[]): void {
  store().set('playlist', playlist)
}

export function getCurrentPlaylistId(): string | null {
  return store().get('currentPlaylistId')
}

export function setCurrentPlaylistId(id: string | null): void {
  store().set('currentPlaylistId', id)
}

export function getKeyVisualPath(): string | null {
  return store().get('keyVisualPath')
}

export function setKeyVisualPath(path: string | null): void {
  store().set('keyVisualPath', path)
}

export function getProjectPath(): string | null {
  return store().get('projectPath')
}

export function setProjectPath(path: string | null): void {
  store().set('projectPath', path)
}

export function getPlaylistCompact(): boolean {
  return Boolean(store().get('playlistCompact'))
}

export function setPlaylistCompact(value: boolean): void {
  store().set('playlistCompact', value)
}

export function getAutoAdvance(): boolean {
  return Boolean(store().get('autoAdvance'))
}

export function setAutoAdvance(value: boolean): void {
  store().set('autoAdvance', value)
}

export function getAudienceWindowed(): boolean {
  return Boolean(store().get('audienceWindowed'))
}

export function setAudienceWindowed(value: boolean): void {
  store().set('audienceWindowed', value)
}

export function getAudienceAlwaysOnTop(): boolean {
  return store().get('audienceAlwaysOnTop') !== false
}

export function setAudienceAlwaysOnTop(value: boolean): void {
  store().set('audienceAlwaysOnTop', value)
}

export function getAudioOutputId(): string | null {
  return store().get('audioOutputId')
}

export function setAudioOutputId(id: string | null): void {
  store().set('audioOutputId', id)
}

export function getAudienceTimer(): AudienceTimerConfig {
  const raw = store().get('audienceTimer')
  const config = audienceTimerConfig({ ...raw,
    tickEnabled: raw.tickEnabled ?? getTimerTickEnabled(),
    gongEnabled: raw.gongEnabled ?? getTimerGongEnabled(),
    loop: raw.loop ?? getTimerLoop(),
  })
  // Persist the migrated flags once; old speaker preferences no longer run a hidden loop.
  setAudienceTimer(config)
  return config
}
export function setAudienceTimer(config: AudienceTimerConfig): void {
  store().set('audienceTimer', audienceTimerConfig(config))
}

export function getPptxBackend(): PresentationBackend {
  const backend = store().get('pptxBackend')
  if (backend === 'powerpoint-static' && (process.platform === 'darwin' || process.platform === 'win32')) return backend
  return 'libreoffice'
}

export function setPptxBackend(backend: PresentationBackend): void {
  store().set('pptxBackend', backend)
}

export function getPowerpointPath(): string | null { return store().get('powerpointPath') }
export function setPowerpointPath(path: string | null): void { store().set('powerpointPath', path) }

export function getSofficePath(): string | null {
  return store().get('sofficePath')
}

export function setSofficePath(path: string | null): void {
  store().set('sofficePath', path)
}

export function getPreviewAudioOutputId(): string | null {
  return store().get('previewAudioOutputId')
}

export function setPreviewAudioOutputId(id: string | null): void {
  store().set('previewAudioOutputId', id)
}

export function getTimerTickEnabled(): boolean {
  return Boolean(store().get('timerTickEnabled'))
}

export function setTimerTickEnabled(value: boolean): void {
  store().set('timerTickEnabled', value)
}

export function getTimerGongEnabled(): boolean {
  return Boolean(store().get('timerGongEnabled'))
}

export function setTimerGongEnabled(value: boolean): void {
  store().set('timerGongEnabled', value)
}

export function getTimerLoop(): boolean {
  return Boolean(store().get('timerLoop'))
}

export function setTimerLoop(value: boolean): void {
  store().set('timerLoop', value)
}

export function getClickerGlobal(): boolean {
  return Boolean(store().get('clickerGlobal'))
}

export function setClickerGlobal(value: boolean): void {
  store().set('clickerGlobal', value)
}

export function getClickerArrowAxis(): 'horizontal' | 'vertical' {
  return store().get('clickerArrowAxis') === 'vertical' ? 'vertical' : 'horizontal'
}
export function setClickerArrowAxis(value: 'horizontal' | 'vertical'): void { store().set('clickerArrowAxis', value) }

export function getClickerGlobalArrows(): boolean {
  return Boolean(store().get('clickerGlobalArrows'))
}

export function setClickerGlobalArrows(value: boolean): void {
  store().set('clickerGlobalArrows', value)
}

/** Always exactly 3 non-empty texts: holes are backfilled with the defaults. */
export function getSpeakerMsgPresets(): string[] {
  const raw = store().get('speakerMsgPresets')
  const arr = Array.isArray(raw) ? raw : []
  return DEFAULT_SPEAKER_MSG_PRESETS.map((def, i) => {
    const v = typeof arr[i] === 'string' ? String(arr[i]).trim() : ''
    // Заводской текст (на любом из языков) — показываем на текущем:
    // «Заканчивайте» у английского интерфейса становится «Wrap up».
    return !v || v === def || v === EN[def] ? t(def) : v
  })
}

export function setSpeakerMsgPresets(presets: string[]): void {
  store().set('speakerMsgPresets', presets)
}

/** Always exactly 4 valid minute values: holes are backfilled with the defaults. */
export function getTimerPresets(): number[] {
  const raw = store().get('timerPresets')
  const arr = Array.isArray(raw) ? raw : []
  return DEFAULT_TIMER_PRESETS.map((def, i) => {
    const v = Math.floor(Number(arr[i]))
    return Number.isFinite(v) && v >= 1 && v <= 999 ? v : def
  })
}

export function setTimerPresets(presets: number[]): void {
  store().set('timerPresets', presets)
}

export function getOutputMonitorsEnabled(): boolean {
  return Boolean(store().get('outputMonitorsEnabled'))
}

export function setOutputMonitorsEnabled(value: boolean): void {
  store().set('outputMonitorsEnabled', value)
}

export function getUiTheme(): UiTheme {
  return store().get('uiTheme') === 'dark' ? 'dark' : 'light'
}

export function setUiTheme(theme: UiTheme): void {
  store().set('uiTheme', theme)
}

/** Выбранный язык интерфейса; null — ещё не выбирали (первый запуск). */
export function getUiLang(): Lang | null {
  return parseLang(store().get('uiLang'))
}

export function setUiLang(lang: Lang): void {
  store().set('uiLang', lang)
}


/** Порт вне 1024–65535 или мусор в файле настроек → дефолт. */
function validPort(v: unknown, def: number): number {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n >= 1024 && n <= 65535 ? n : def
}

export function getRemoteSettings(): RemoteSettings {
  const raw = (store().get('remote') ?? {}) as Partial<RemoteSettings>
  return {
    enabled: raw.enabled === true,
    httpPort: validPort(raw.httpPort, DEFAULT_REMOTE_SETTINGS.httpPort),
    oscPort: validPort(raw.oscPort, DEFAULT_REMOTE_SETTINGS.oscPort),
    lan: raw.lan === true,
    networkAuth: raw.networkAuth === true,
    companionPush: raw.companionPush !== false,
    companionHost: validHost(raw.companionHost) ?? DEFAULT_REMOTE_SETTINGS.companionHost,
  }
}

/** `хост:порт` без схемы и пути; мусор → null. */
export function validHost(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  return /^[a-z0-9.-]+(:\d{2,5})?$/i.test(t) ? t : null
}

function oneOf<T extends number>(v: unknown, allowed: readonly T[], def: T): T {
  return allowed.includes(Number(v) as T) ? (Number(v) as T) : def
}

function clampNum(v: unknown, min: number, max: number, def: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

function str(v: unknown, max = 2048): string {
  return typeof v === 'string' ? v.slice(0, max) : ''
}

/** Приводит что угодно (файл настроек, IPC) к допустимым настройкам трансляции. */
export function sanitizeStreamSettings(raw: Partial<StreamSettings> | undefined): StreamSettings {
  const d = DEFAULT_STREAM_SETTINGS
  const r = raw ?? {}
  const dests: StreamDestination[] = Array.isArray(r.destinations)
    ? r.destinations.slice(0, STREAM_MAX_DESTINATIONS).map((x, i) => ({
        id: str(x?.id, 64) || `d${Date.now().toString(36)}${i}`,
        name: str(x?.name, 64),
        url: str(x?.url).trim(),
        key: str(x?.key).trim(),
        enabled: x?.enabled !== false,
      }))
    : []
  return {
    destinations: dests,
    height: oneOf(r.height, STREAM_HEIGHTS, d.height as (typeof STREAM_HEIGHTS)[number]),
    fps: oneOf(r.fps, STREAM_FPS, d.fps as (typeof STREAM_FPS)[number]),
    videoKbps: Math.round(clampNum(r.videoKbps, 300, 60000, d.videoKbps)),
    audioKbps: oneOf(r.audioKbps, STREAM_AUDIO_KBPS, d.audioKbps as (typeof STREAM_AUDIO_KBPS)[number]),
    keyframeSec: oneOf(r.keyframeSec, STREAM_KEYFRAME_SEC, d.keyframeSec as (typeof STREAM_KEYFRAME_SEC)[number]),
    programOn: r.programOn !== false,
    programGainDb: clampNum(r.programGainDb, -60, 12, d.programGainDb),
    inputLabel: typeof r.inputLabel === 'string' && r.inputLabel ? r.inputLabel.slice(0, 256) : null,
    inputOn: r.inputOn !== false,
    inputGainDb: clampNum(r.inputGainDb, -60, 12, d.inputGainDb),
  }
}

export function getStreamSettings(): StreamSettings {
  return sanitizeStreamSettings(store().get('stream') as Partial<StreamSettings> | undefined)
}

export function setStreamSettings(value: StreamSettings): void {
  store().set('stream', value)
}

/** Имя источника OMT: печатные символы, без скобок (их добавляет сама OMT: «КОМПЬЮТЕР (имя)»), ≤ 64. */
export function cleanOmtName(v: unknown, def: string): string {
  if (typeof v !== 'string') return def
  const s = v.replace(/[\u0000-\u001f()]/g, '').trim().slice(0, 64)
  return s || def
}

/** Разрешение выхода OMT: только 720 / 1080, иначе дефолт. */
export function cleanOmtResolution(v: unknown, def: OmtResolution): OmtResolution {
  return OMT_RESOLUTIONS.includes(v as OmtResolution) ? (v as OmtResolution) : def
}

/** Частота кадров выхода OMT: только из списка OMT_FPS, иначе дефолт. */
export function cleanOmtFps(v: unknown, def: OmtFps): OmtFps {
  return OMT_FPS.includes(v as OmtFps) ? (v as OmtFps) : def
}

export function getOmtSettings(): OmtSettings {
  const raw = (store().get('omt') ?? {}) as Partial<OmtSettings>
  const d = DEFAULT_OMT_SETTINGS
  const out: OmtSettings = {
    enabled: { ...d.enabled },
    names: { ...d.names },
    sizes: { ...d.sizes },
    fps: { ...d.fps },
    programAudio: raw.programAudio !== false,
    timerMessage: raw.timerMessage !== false,
  }
  for (const id of OMT_OUTPUTS) {
    out.enabled[id] = raw.enabled?.[id] === true
    out.names[id] = cleanOmtName(raw.names?.[id], d.names[id])
    out.sizes[id] = cleanOmtResolution(raw.sizes?.[id], d.sizes[id])
    out.fps[id] = cleanOmtFps(raw.fps?.[id], d.fps[id])
  }
  return out
}

export function setOmtSettings(value: OmtSettings): void {
  store().set('omt', value)
}

export function getSyphonSettings(): SyphonSettings {
  const raw = (store().get('syphon') ?? {}) as Partial<SyphonSettings>
  return {
    enabled: raw.enabled === true,
    name: cleanSyphonName(raw.name, DEFAULT_SYPHON_SETTINGS.name),
  }
}

/** Была ли настройка уже записана: env старого QA только заполняет пустой профиль. */
export function hasSyphonSettings(): boolean {
  return store().has('syphon')
}

export function setSyphonSettings(value: SyphonSettings): void {
  store().set('syphon', {
    enabled: value.enabled === true,
    name: cleanSyphonName(value.name, DEFAULT_SYPHON_SETTINGS.name),
  })
}

export function getSyphonPrompterSettings(): SyphonSettings {
  const raw = (store().get('syphonPrompter') ?? {}) as Partial<SyphonSettings>
  return { enabled: raw.enabled === true,
    name: cleanSyphonName(raw.name, DEFAULT_SYPHON_PROMPTER_SETTINGS.name) }
}

export function setSyphonPrompterSettings(value: SyphonSettings): void {
  store().set('syphonPrompter', { enabled: value.enabled === true,
    name: cleanSyphonName(value.name, DEFAULT_SYPHON_PROMPTER_SETTINGS.name) })
}

/** Имя источника NDI: печатные символы, без скобок (их добавляет сама NDI: «КОМПЬЮТЕР (имя)»), ≤ 64. */
export function cleanNdiName(v: unknown, def: string): string {
  if (typeof v !== 'string') return def
  const s = v.replace(/[\u0000-\u001f()]/g, '').trim().slice(0, 64)
  return s || def
}

/** Разрешение выхода NDI: только 720 / 1080 / 2160, иначе дефолт. */
export function cleanNdiResolution(v: unknown, def: NdiResolution): NdiResolution {
  return NDI_RESOLUTIONS.includes(v as NdiResolution) ? (v as NdiResolution) : def
}

/** Частота кадров выхода NDI: только из списка NDI_FPS, иначе дефолт. */
export function cleanNdiFps(v: unknown, def: NdiFps): NdiFps {
  return NDI_FPS.includes(v as NdiFps) ? (v as NdiFps) : def
}

export function getNdiSettings(): NdiSettings {
  const raw = (store().get('ndi') ?? {}) as Partial<NdiSettings>
  const d = DEFAULT_NDI_SETTINGS
  const out: NdiSettings = {
    enabled: { ...d.enabled },
    names: { ...d.names },
    sizes: { ...d.sizes },
    fps: { ...d.fps },
    programAudio: raw.programAudio !== false,
    timerMessage: raw.timerMessage !== false,
  }
  for (const id of NDI_OUTPUTS) {
    out.enabled[id] = raw.enabled?.[id] === true
    out.names[id] = cleanNdiName(raw.names?.[id], d.names[id])
    out.sizes[id] = cleanNdiResolution(raw.sizes?.[id], d.sizes[id])
    out.fps[id] = cleanNdiFps(raw.fps?.[id], d.fps[id])
  }
  return out
}

export function setNdiSettings(value: NdiSettings): void {
  store().set('ndi', value)
}

export function setRemoteSettings(value: RemoteSettings): void {
  store().set('remote', value)
}

export function getAskLayoutOnStartup(): boolean {
  return Boolean(store().get('askLayoutOnStartup'))
}

export function setAskLayoutOnStartup(value: boolean): void {
  store().set('askLayoutOnStartup', value)
}

export function getMidiInputs(): string[] {
  const raw = store().get('midiInputs')
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
}

export function setMidiInputs(names: string[]): void {
  store().set('midiInputs', [...new Set(names.filter((x) => typeof x === 'string' && x.length > 0))].slice(0, 32))
}

export function getVenueProfiles(): unknown {
  return store().get('venueProfiles')
}

export function setVenueProfiles(list: VenueProfile[]): void {
  store().set('venueProfiles', list)
}

export function getTakeFadeMs(): number {
  return sanitizeTakeFadeMs(store().get('takeFadeMs'))
}

export function setTakeFadeMs(value: number): void {
  store().set('takeFadeMs', sanitizeTakeFadeMs(value))
}

export function getMaterialSettings(): MaterialSettings { return sanitizeMaterialSettings(store().get('materialSettings')) }
export function setMaterialSettings(value: MaterialSettings): void { store().set('materialSettings', sanitizeMaterialSettings(value)) }

export function getTimerAdjustments(): number[] { return timerAdjustments(store().get('timerAdjustments')) }
export function setTimerAdjustments(values: number[]): void { store().set('timerAdjustments', values) }
