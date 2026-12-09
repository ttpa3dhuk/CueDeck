import { sanitizeHtmlCanvasSize } from '../shared/html-deck.js'
import { isPlaylistColor } from '../shared/playlist-colors.js'
import { audioPlayerFiles, type AudioPlayerFiles } from '../shared/audio-file.js'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { isLiveUri } from '../shared/live.js'
import { t } from '../shared/i18n.js'
import { normalizeFolderPlaylist, sanitizePlaylistFolders } from '../shared/playlist-folders.js'
import type { PlaylistFolder, PlaylistEntry } from './state.js'
import { audienceTimerConfig, type AudienceTimerConfig } from '../shared/audience-timer.js'
import { sanitizeSlideFadeMs } from '../shared/slide-transition.js'
import { sanitizeStoredVideoRange } from '../shared/video-range.js'
import { programOverlay, type ProgramOverlayConfig } from '../shared/program-overlay.js'
import { isPresentationBackend } from '../shared/presentation-preparation.js'

/** 2 — пути к материалам внутри папки проекта пишутся относительными. */
export const PROJECT_SCHEMA_VERSION = 2
export const PROJECT_EXTENSION = 'pdpres'

/**
 * Путь для записи в файл проекта. Материал, лежащий рядом с .pdpres (в той же
 * папке или её подпапках), сохраняется **относительным** — тогда папку проекта
 * можно унести на флешке на другую машину и даже в другую ОС, и пути не
 * рассыплются. Всё, что лежит выше или на другом диске, остаётся абсолютным.
 *
 * Разделитель в относительных путях всегда `/`: проект, сохранённый на Windows,
 * должен открываться на маке. `resolve()` при чтении понимает оба.
 * Живые входы (`live://…`) — не файлы, их не трогаем.
 */
export function toStoredPath(filePath: string, projectPath: string): string {
  if (!filePath || isLiveUri(filePath)) return filePath
  if (!isAbsolute(filePath)) return filePath
  const rel = relative(dirname(projectPath), filePath)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return filePath
  return rel.split(sep).join('/')
}

/** Обратное преобразование: относительный путь разворачивается от папки проекта. */
export function fromStoredPath(stored: string, projectPath: string): string {
  if (!stored || isLiveUri(stored) || isAbsolute(stored)) return stored
  return resolve(dirname(projectPath), stored)
}

export interface ProjectFile {
  audioPlayerFiles?: AudioPlayerFiles
  programOverlay?: ProgramOverlayConfig
  audienceTimer?: AudienceTimerConfig
  schemaVersion: number
  createdAt: string
  updatedAt: string
  playlist: PlaylistEntry[]
  playlistFolders?: PlaylistFolder[]
  keyVisualPath: string | null
}

export interface LoadedProject {
  audioPlayerFiles: AudioPlayerFiles
  programOverlay?: ProgramOverlayConfig
  audienceTimer?: AudienceTimerConfig
  playlist: PlaylistEntry[]
  playlistFolders: PlaylistFolder[]
  keyVisualPath: string | null
}

function migrateEntry(raw: unknown): PlaylistEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const filePath = String(v.filePath ?? v.pdfPath ?? '')
  // У списка своего файла нет — материалы лежат в items, и пустой путь для
  // него нормален. Для остальных записей пустой путь по-прежнему брак.
  const hasItems = Array.isArray(v.items) && v.items.length > 0
  if (!filePath && !hasItems) return null
  const kind = (v.kind as PlaylistEntry['kind']) ?? 'pdf'
  const range = kind === 'video' ? sanitizeStoredVideoRange(v.inSec, v.outSec) : null
  return {
    id: String(v.id ?? cryptoRandomId()),
    kind,
    filePath,
    fileName: String(v.fileName ?? v.pdfName ?? (filePath ? basename(filePath) : t('Список'))),
    displayName: String(v.displayName ?? ''),
    speakerName: String(v.speakerName ?? ''),
    durationMs: Number(v.durationMs ?? 30 * 60 * 1000),
    ...(typeof v.folderId === 'string' ? { folderId: v.folderId } : {}),
    ...(v.liveFit ? { liveFit: v.liveFit as PlaylistEntry['liveFit'] } : {}),
    ...(isPlaylistColor(v.color) ? { color: v.color } : {}),
    ...(v.loop ? { loop: true } : {}),
    ...(typeof v.sourceMuted === 'boolean' ? { sourceMuted: v.sourceMuted } : {}),
    ...(kind === 'pptx' && isPresentationBackend(v.pptxBackend) ? { pptxBackend: v.pptxBackend } : {}),
    ...(kind === 'html' ? { htmlCanvasSize: sanitizeHtmlCanvasSize(v.htmlCanvasSize) } : {}),
    ...(typeof v.slideFadeMs === 'number' ? { slideFadeMs: sanitizeSlideFadeMs(v.slideFadeMs) } : {}),
    ...(['file', 'custom', 'cut'].includes(v.slideFadeMode as string) ? { slideFadeMode: v.slideFadeMode as PlaylistEntry['slideFadeMode'] } : {}),
    ...(Array.isArray(v.items) ? { items: v.items as PlaylistEntry['items'] } : {}),
    ...(typeof v.photoSec === 'number' ? { photoSec: v.photoSec } : {}),
    ...(range ? { inSec: range.inSec, outSec: range.outSec } : {}),
  }
}

function cryptoRandomId(): string {
  return Array.from({ length: 8 })
    .map(() => Math.random().toString(36).slice(2, 6))
    .join('')
}

export async function loadProjectFile(path: string): Promise<LoadedProject> {
  const raw = await readFile(path, 'utf-8')
  const parsed = JSON.parse(raw) as Partial<ProjectFile>
  const playlist = Array.isArray(parsed.playlist)
    ? (parsed.playlist
        .map(migrateEntry)
        .filter((e): e is PlaylistEntry => e !== null)
        .map((e) => ({
          ...e,
          filePath: fromStoredPath(e.filePath, path),
          ...(e.items
            ? { items: e.items.map((it) => ({ ...it, path: fromStoredPath(it.path, path) })) }
            : {}),
        })))
    : []
  const keyVisual =
    typeof parsed.keyVisualPath === 'string' ? parsed.keyVisualPath : null
  const playlistFolders = sanitizePlaylistFolders(parsed.playlistFolders)
  const overlay = programOverlay(parsed.programOverlay)
  return {
    ...(parsed.audienceTimer ? { audienceTimer: audienceTimerConfig(parsed.audienceTimer) } : {}),
    ...(parsed.programOverlay ? { programOverlay: { ...overlay, path: overlay.path ? fromStoredPath(overlay.path, path) : null } } : {}),
    audioPlayerFiles: audioPlayerFiles(parsed.audioPlayerFiles, file => fromStoredPath(file, path)),
    playlistFolders,
    playlist: normalizeFolderPlaylist(playlist, playlistFolders),
    keyVisualPath: keyVisual ? fromStoredPath(keyVisual, path) : null,
  }
}

let saveChain: Promise<void> = Promise.resolve()

/** Wait for queued writes before app.exit; each caller still receives its error. */
export async function flushProjectWrites(): Promise<void> {
  let pending: Promise<void>
  do {
    pending = saveChain
    await pending
  } while (pending !== saveChain)
}

/** Manual saves and autosaves share one queue; atomic renames cannot race. */
export function saveProjectFile(
  path: string,
  data: { playlist: PlaylistEntry[]; playlistFolders?: PlaylistFolder[]; keyVisualPath: string | null; audienceTimer?: AudienceTimerConfig; programOverlay?: ProgramOverlayConfig; audioPlayerFiles?: AudioPlayerFiles },
): Promise<void> {
  const write = saveChain.then(() => writeProjectFile(path, data))
  saveChain = write.catch(() => undefined)
  return write
}

async function writeProjectFile(
  path: string,
  data: { playlist: PlaylistEntry[]; playlistFolders?: PlaylistFolder[]; keyVisualPath: string | null; audienceTimer?: AudienceTimerConfig; programOverlay?: ProgramOverlayConfig; audioPlayerFiles?: AudioPlayerFiles },
): Promise<void> {
  const project: ProjectFile = {
    ...(data.audioPlayerFiles ? { audioPlayerFiles: audioPlayerFiles(data.audioPlayerFiles, file => toStoredPath(file, path)) } : {}),
    ...(data.programOverlay ? { programOverlay: { ...programOverlay(data.programOverlay),
      path: data.programOverlay.path ? toStoredPath(data.programOverlay.path, path) : null } } : {}),
    ...(data.audienceTimer ? { audienceTimer: audienceTimerConfig(data.audienceTimer) } : {}),
    schemaVersion: PROJECT_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    playlistFolders: sanitizePlaylistFolders(data.playlistFolders),
    playlist: data.playlist.map((e) => ({
      ...e,
      filePath: toStoredPath(e.filePath, path),
      // У списка материалы лежат в items — им нужны те же относительные пути,
      // иначе папка проекта на флешке приедет с мёртвой пачкой фотографий.
      ...(e.items ? { items: e.items.map((it) => ({ ...it, path: toStoredPath(it.path, path) })) } : {}),
    })),
    keyVisualPath: data.keyVisualPath
      ? toStoredPath(data.keyVisualPath, path)
      : data.keyVisualPath,
  }
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, JSON.stringify(project, null, 2), 'utf-8')
  await rename(tmp, path)
}
