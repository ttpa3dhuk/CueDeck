import type { AppState, Role, VideoDeck } from './types'

type ProgramOutputs = Pick<AppState, 'stream' | 'omt'> & Partial<Pick<AppState, 'ndi'>>

export function programAudioCaptured(s: ProgramOutputs): boolean {
  return Boolean(s.stream?.running) || (s.omt?.outputs?.program?.state === 'on' && s.omt.programAudio)
    || (s.ndi?.outputs?.program?.state === 'on' && s.ndi.programAudio)
}

export function programVideoOwner(s: ProgramOutputs & Pick<AppState, 'layout'>): Role {
  return s.layout === 'solo' && !programAudioCaptured(s) ? 'operator' : 'audience'
}

/** Canonical identity of the active file-backed program video. */
export function programVideoSource(s: Pick<AppState, 'pdfSha1' | 'fileKind' | 'slideMedia' | 'currentSlide'>): string | null {
  if (!s.pdfSha1) return null
  if (s.fileKind === 'video') return `cuedeck-media://stream/program?v=${encodeURIComponent(s.pdfSha1)}`
  const media = s.fileKind === 'pptx' ? s.slideMedia.find(m => m.slide === s.currentSlide && m.kind === undefined) : null
  return media ? `cuedeck-media://stream/slide/program/${encodeURIComponent(media.file)}?v=${encodeURIComponent(s.pdfSha1)}` : null
}

/** Match native decoder reports to the playback that produced them. An EOF
 * also belongs to one seek, while the metadata still applies after a seek. */
export function videoReportId(s: AppState, deck: VideoDeck, report: 'duration' | 'ended', actualSource?: string): string | null {
  const { preview } = s
  const video = deck === 'program' ? s.video : preview.video
  const source = deck === 'program' ? programVideoSource(s)
    : preview.kind === 'video' && preview.sha1 ? `cuedeck-media://stream/preview?v=${encodeURIComponent(preview.sha1)}` : null
  if (!source || (actualSource !== undefined && actualSource !== source)) return null
  return JSON.stringify([source, video.sourceRevision, report === 'ended' ? video.seekSeq : undefined])
}
