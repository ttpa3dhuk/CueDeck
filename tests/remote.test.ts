import { initialState } from '../src/main/state'
import { describe, expect, it } from 'vitest'
import { createAudienceTimer } from '../src/shared/audience-timer'
import { encodeOscBundle, encodeOscMessage, parseOscPacket } from '../src/main/remote/osc'
import { parseDurationMs, rawUrlToUtf8, resolveRemote, type RemoteStateView } from '../src/main/remote/commands'
import { DEFAULT_OMT_SETTINGS, OMT_OUTPUT_OFF } from '../src/shared/types'
import { COMPANION_VARS, companionOfflineVars, companionVars, diffVars, type CompanionStateView } from '../src/main/remote/companion-vars'

const video = { playing: false, anchorSec: 0, anchorAt: null, durationSec: 0, muted: false }
const emptyDeck = {
  path: null,
  sha1: null,
  kind: null,
  totalSlides: 0,
  currentSlide: 0,
  notes: {},
  playlistId: null,
  slideMedia: [],
  video,
} as unknown as RemoteStateView['preview']
const entry = (id: string, kind = 'pdf') =>
  ({ id, kind, filePath: `/x/${id}`, fileName: id, durationMs: 0 }) as unknown as RemoteStateView['playlist'][number]

const state = (over: Partial<RemoteStateView> = {}): RemoteStateView => ({
  projectPath: null, audienceOutputEnabled: true, testScreen: { manual: false, automatic: false }, syphon: initialState().syphon,
  ndi: initialState().ndi,
  syphonPrompter: initialState().syphonPrompter,
  audienceTimer: createAudienceTimer(),
  timer: { durationMs: 600_000, startedAt: null, elapsedMs: 0, running: false, cycles: 0 },
  timerPosition: 'top-right',
  timerPresets: [5, 10, 15, 20],
  speakerMsgPresets: ['Заканчивайте', 'Ближе к микрофону', '', '', '', ''],
  fileKind: null,
  pdfPath: null,
  slideMedia: [],
  currentSlide: 0,
  blackout: false,
  video,
  videoLoop: false,
  playlist: [],
  currentPlaylistId: null,
  preview: emptyDeck,
  timerLoop: false,
  timerTickEnabled: false,
  timerGongEnabled: false,
  omt: { enabled: { timer: false, program: false, prompter: false } } as unknown as RemoteStateView['omt'],
  stream: { running: false, warn: false, destinations: [] } as unknown as RemoteStateView['stream'],
  ...over,
})
const channels = (r: ReturnType<typeof resolveRemote>) => (r.ok ? r.calls.map((c) => c.channel) : r.error)

const seg = (p: string): string[] => p.split('/').filter(Boolean)

describe('трансляция', () => {
  it('toggle/on/off по текущему состоянию', () => {
    const off = state()
    const on = state({ stream: { running: true, warn: false, destinations: [] } as unknown as RemoteStateView['stream'] })
    expect(channels(resolveRemote(seg('stream/toggle'), [], off))).toEqual(['stream:start'])
    expect(channels(resolveRemote(seg('stream/toggle'), [], on))).toEqual(['stream:stop'])
    expect(channels(resolveRemote(seg('stream/on'), [], on))).toEqual([])
    expect(channels(resolveRemote(seg('stream/off'), [], on))).toEqual(['stream:stop'])
  })
})

describe('external network outputs', () => {
  it('switches each NDI output independently and retries explicit enable', () => {
    const initial = initialState()
    const ndi = { ...initial.ndi, enabled: { timer: false, program: true, prompter: false } }
    const calls = (path: string) => {
      const result = resolveRemote(seg(path), [], state({ ndi }))
      return result.ok && result.calls
    }
    expect(calls('ndi/program')).toEqual([{ channel: 'ndi:configure', args: [{ enabled: { program: false } }] }])
    expect(calls('ndi/program/on')).toEqual([{ channel: 'ndi:configure', args: [{ enabled: { program: true } }] }])
    expect(calls('ndi/timer/toggle')).toEqual([{ channel: 'ndi:configure', args: [{ enabled: { timer: true } }] }])
    expect(calls('ndi/prompter/off')).toEqual([{ channel: 'ndi:configure', args: [{ enabled: { prompter: false } }] }])
  })

  it('uses actual NDI state on Companion buttons and clears stale tally', () => {
    const initial = initialState()
    const program = { ...initial.ndi.outputs.program, receivers: 2, program: true, preview: true }
    const ndi = { ...initial.ndi, outputs: { ...initial.ndi.outputs, program } }
    expect(companionVars({ ...initial, ndi }, Date.now(), 0)).toMatchObject({
      cuedeck_ndi_program_state: 'off', cuedeck_ndi_program_program: '0', cuedeck_ndi_program_preview: '0',
      cuedeck_ndi_program_receivers: '0',
    })
    program.state = 'on'
    expect(companionVars({ ...initial, ndi }, Date.now(), 0)).toMatchObject({
      cuedeck_ndi_program_state: 'on', cuedeck_ndi_program_program: '1', cuedeck_ndi_program_preview: '1',
      cuedeck_ndi_program_receivers: '2',
    })
    expect(companionOfflineVars()).toMatchObject({
      cuedeck_ndi_program_state: 'off', cuedeck_ndi_program_program: '0', cuedeck_ndi_program_preview: '0',
      cuedeck_ndi_program_receivers: '0',
    })
  })

  it('switches the local GPU prompter without targeting the audience output', () => {
    const result = resolveRemote(seg('syphon-prompter/toggle'), [], state())
    expect(result.ok && result.calls).toEqual([
      { channel: 'syphon-prompter:configure', args: [{ enabled: true }] },
    ])
  })
})

describe('OSC', () => {
  it('сообщение без аргументов', () => {
    expect(parseOscPacket(encodeOscMessage('/cuedeck/timer/start'))).toEqual([
      { address: '/cuedeck/timer/start', args: [] },
    ])
  })

  it('аргументы i f s T F N', () => {
    const [m] = parseOscPacket(encodeOscMessage('/x', [5, 1.5, 'Вопросы', true, false, null]))
    expect(m.address).toBe('/x')
    expect(m.args).toEqual([5, 1.5, 'Вопросы', true, false, null])
  })

  it('бандл раскрывается в список сообщений', () => {
    const b = encodeOscBundle([encodeOscMessage('/a', [1]), encodeOscMessage('/b', ['x'])])
    expect(parseOscPacket(b).map((m) => m.address)).toEqual(['/a', '/b'])
  })

  it('адрес без тегов типов (старые отправители)', () => {
    const buf = Buffer.from('/cuedeck/timer/reset\0\0\0\0', 'ascii')
    expect(parseOscPacket(buf)).toEqual([{ address: '/cuedeck/timer/reset', args: [] }])
  })

  it('мусор — исключение, а не падение процесса', () => {
    expect(() => parseOscPacket(Buffer.from('hello'))).toThrow()
  })
})

describe('parseDurationMs', () => {
  it.each([
    ['15', 900_000],
    ['0.5', 30_000],
    ['1:30', 90_000],
    ['1:00:00', 3_600_000],
    ['90s', 90_000],
    ['5m', 300_000],
    ['2мин', 120_000],
    ['1h', 3_600_000],
    [10, 600_000],
  ])('%s → %i мс', (v, ms) => {
    expect(parseDurationMs(v)).toBe(ms)
  })

  it('минус только там, где разрешён', () => {
    expect(parseDurationMs('-1')).toBeNull()
    expect(parseDurationMs('-1', true)).toBe(-60_000)
    expect(parseDurationMs('−0:30', true)).toBe(-30_000)
  })

  it('мусор и перебор → null', () => {
    expect(parseDurationMs('abc')).toBeNull()
    expect(parseDurationMs('')).toBeNull()
    expect(parseDurationMs('999h')).toBeNull()
    expect(parseDurationMs(Number.NaN)).toBeNull()
  })
})

describe('resolveRemote', () => {
  it('простая команда → свой ipc-канал', () => {
    expect(resolveRemote(seg('timer/start'), [], state())).toEqual({
      ok: true,
      command: 'timer/start',
      calls: [{ channel: 'timer:start', args: [] }],
    })
  })

  it('регистр в пути не важен, алиасы работают', () => {
    const r = resolveRemote(seg('Timer/STOP'), [], state())
    expect(r.ok && r.calls).toEqual([{ channel: 'timer:pause', args: [] }])
  })

  it('toggle смотрит на состояние', () => {
    const idle = resolveRemote(seg('timer/toggle'), [], state())
    const run = resolveRemote(
      seg('timer/toggle'),
      [],
      state({ timer: { durationMs: 1, startedAt: 1, elapsedMs: 0, running: true, cycles: 0 } }),
    )
    expect(idle.ok && idle.calls[0].channel).toBe('timer:start')
    expect(run.ok && run.calls[0].channel).toBe('timer:pause')
  })

  it('restart = сброс + старт', () => {
    const r = resolveRemote(seg('timer/restart'), [], state())
    expect(r.ok && r.calls.map((c) => c.channel)).toEqual(['timer:reset', 'timer:start'])
  })

  it('аргумент из хвоста пути и из OSC — одно и то же', () => {
    const a = resolveRemote(seg('timer/add/5'), [], state())
    const b = resolveRemote(seg('timer/add'), [5], state())
    expect(a).toEqual(b)
    expect(a.ok && a.calls).toEqual([{ channel: 'timer:adjust', args: [300_000] }])
  })

  it('timer/set: длительность и сброс прошедшего', () => {
    const r = resolveRemote(seg('timer/set/5'), [], state())
    expect(r.ok && r.calls.map((c) => c.channel)).toEqual(['timer:set-duration', 'timer:reset'])
  })

  it('sub убавляет', () => {
    const r = resolveRemote(seg('timer/sub/0:30'), [], state())
    expect(r.ok && r.calls).toEqual([{ channel: 'timer:adjust', args: [-30_000] }])
  })

  it('пресет берётся из текущих настроек оператора', () => {
    const r = resolveRemote(seg('timer/preset/2'), [], state({ timerPresets: [3, 7, 11, 13] }))
    // Длительность и сразу сброс прошедшего (без запуска): «5 мин» = ровно 05:00.
    expect(r.ok && r.calls).toEqual([
      { channel: 'timer:set-duration', args: [420_000] },
      { channel: 'timer:reset', args: [] },
    ])
    expect(resolveRemote(seg('timer/preset/9'), [], state()).ok).toBe(false)
    expect(resolveRemote(seg('timer/preset/0'), [], state()).ok).toBe(false)
  })

  it('режим и положение — только из списка', () => {
    expect(resolveRemote(seg('timer/mode/clock'), [], state()).ok).toBe(true)
    expect(resolveRemote(seg('timer/mode/rocket'), [], state()).ok).toBe(false)
    expect(resolveRemote(seg('timer/position/hidden'), [], state()).ok).toBe(true)
    expect(resolveRemote(seg('timer/position/center'), [], state()).ok).toBe(false)
  })

  it('full перещёлкивает как кнопка ⛶', () => {
    const a = resolveRemote(seg('timer/full'), [], state({ timerPosition: 'top-left' }))
    const b = resolveRemote(seg('timer/full'), [], state({ timerPosition: 'full' }))
    const c = resolveRemote(seg('timer/full'), [], state({ timerPosition: 'full-noflash' }))
    expect(a.ok && a.calls[0].args).toEqual(['full'])
    expect(b.ok && b.calls[0].args).toEqual(['full-noflash'])
    expect(c.ok && c.calls[0].args).toEqual(['full'])
  })

  it('отпускание кнопки (0/false) у команды без аргумента игнорируется', () => {
    const r = resolveRemote(seg('timer/toggle'), [0], state())
    expect(r).toMatchObject({ ok: true, calls: [], ignored: true })
    const press = resolveRemote(seg('timer/toggle'), [1], state())
    expect(press.ok && press.calls.length).toBe(1)
  })

  it('сообщение спикеру: пресет, текст (регистр и слэши сохраняются), сброс', () => {
    const p = resolveRemote(seg('message/preset/1'), [], state())
    expect(p.ok && p.calls).toEqual([{ channel: 'speaker-message:set', args: ['Заканчивайте'] }])
    expect(resolveRemote(seg('message/preset/3'), [], state()).ok).toBe(false) // пустой слот
    const t = resolveRemote(['message', 'text', 'Осталось', '5/10'], [], state())
    expect(t.ok && t.calls[0].args).toEqual(['Осталось/5/10'])
    const osc = resolveRemote(seg('message/text'), ['Вопросы из зала'], state())
    expect(osc.ok && osc.calls[0].args).toEqual(['Вопросы из зала'])
    const c = resolveRemote(seg('message/clear'), [], state())
    expect(c.ok && c.calls[0].args).toEqual([null])
  })

  it('неизвестное, пустое, лишний хвост, нет аргумента — ошибка с текстом', () => {
    for (const p of ['', 'nav/next', 'timer/start/now', 'timer/set', 'timer/set/abc', 'blackout/maybe']) {
      const r = resolveRemote(seg(p), [], state())
      expect(r.ok).toBe(false)
      expect(!r.ok && r.error.length).toBeGreaterThan(0)
    }
  })
})

describe('resolveRemote — эфир (сразу в эфир, решение 2026-09-24)', () => {
  it('далее/назад — те же каналы, что у кликера; короткие алиасы', () => {
    expect(channels(resolveRemote(seg('program/next'), [], state()))).toEqual(['nav:next'])
    expect(channels(resolveRemote(seg('next'), [], state()))).toEqual(['nav:next'])
    expect(channels(resolveRemote(seg('prev'), [], state()))).toEqual(['nav:prev'])
    const g = resolveRemote(seg('program/goto/7'), [], state())
    expect(g.ok && g.calls).toEqual([{ channel: 'nav:goto', args: [7] }])
  })

  it('ЭФИР — только если в превью что-то есть', () => {
    expect(resolveRemote(seg('take'), [], state()).ok).toBe(false)
    const withPreview = state({ preview: { ...emptyDeck, path: '/x/a.pdf' } })
    expect(channels(resolveRemote(seg('take'), [], withPreview))).toEqual(['preview:take'])
  })

  it('blackout: toggle всегда, on/off — только если нужно менять', () => {
    expect(channels(resolveRemote(seg('blackout'), [], state()))).toEqual(['blackout:toggle'])
    expect(channels(resolveRemote(seg('blackout/on'), [], state()))).toEqual(['blackout:toggle'])
    expect(channels(resolveRemote(seg('blackout/on'), [], state({ blackout: true })))).toEqual([])
    expect(channels(resolveRemote(seg('blackout/off'), [], state()))).toEqual([])
    expect(channels(resolveRemote(seg('blackout/off'), [], state({ blackout: true })))).toEqual(['blackout:toggle'])
  })

  it('видео: без ролика в эфире — внятная ошибка, а не тихий «успех»', () => {
    for (const p of ['video/play', 'video/toggle', 'video/restart', 'video/forward/10']) {
      const r = resolveRemote(seg(p), [], state({ fileKind: 'pdf' }))
      expect(r.ok).toBe(false)
    }
  })

  it('видео: файл-ролик и PPTX-слайд с видео считаются роликом', () => {
    const vid = state({ fileKind: 'video' })
    expect(channels(resolveRemote(seg('video/toggle'), [], vid))).toEqual(['video:toggle'])
    expect(channels(resolveRemote(seg('video/restart'), [], vid))).toEqual(['video:seek', 'video:play'])
    expect(channels(resolveRemote(seg('video/stop'), [], vid))).toEqual(['video:pause', 'video:seek'])
    const back = resolveRemote(seg('video/back/10'), [], vid)
    expect(back.ok && back.calls).toEqual([{ channel: 'video:seek-by', args: [-10] }])
    const pptx = state({
      fileKind: 'pptx',
      currentSlide: 3,
      slideMedia: [{ slide: 3, rect: { x: 0, y: 0, w: 1, h: 1 }, file: 'a.mp4' }] as RemoteStateView['slideMedia'],
    })
    expect(resolveRemote(seg('video/play'), [], pptx).ok).toBe(true)
    expect(resolveRemote(seg('video/play'), [], { ...pptx, currentSlide: 4 }).ok).toBe(false)
  })

  it('звук эфира: set-muted с нужным значением; работает и без ролика', () => {
    const r = resolveRemote(seg('video/mute'), [], state())
    expect(r.ok && r.calls).toEqual([{ channel: 'video:set-muted', args: [true] }])
    expect(channels(resolveRemote(seg('video/mute/on'), [], state({ video: { ...video, muted: true } })))).toEqual([])
  })

  it('цикл — только у ролика в эфире', () => {
    expect(resolveRemote(seg('video/loop'), [], state({ fileKind: 'pdf' })).ok).toBe(false)
    const r = resolveRemote(seg('video/loop/on'), [], state({ fileKind: 'video' }))
    expect(r.ok && r.calls).toEqual([{ channel: 'video:set-loop', args: [true] }])
  })

  it('плейлист: номер карточки → id записи; в превью или сразу в эфир', () => {
    const pl = state({ playlist: [entry('a'), entry('b'), entry('c')] })
    const sel = resolveRemote(seg('playlist/select/2'), [], pl)
    expect(sel.ok && sel.calls).toEqual([{ channel: 'playlist:activate', args: ['b'] }])
    const air = resolveRemote(seg('playlist/air/3'), [], pl)
    expect(air.ok && air.calls).toEqual([{ channel: 'playlist:activate-live', args: ['c'] }])
    expect(resolveRemote(seg('playlist/select/4'), [], pl).ok).toBe(false)
    expect(resolveRemote(seg('playlist/select/1'), [], state()).ok).toBe(false)
  })

  it('плейлист next/prev: от дальней из эфир/превью, эфир перешагивается', () => {
    const base = { playlist: [entry('a'), entry('b'), entry('c')] }
    const arg = (r: ReturnType<typeof resolveRemote>) => (r.ok ? r.calls[0]?.args[0] : r.error)
    expect(arg(resolveRemote(seg('playlist/next'), [], state(base)))).toBe('a')
    expect(arg(resolveRemote(seg('playlist/prev'), [], state(base)))).toBe('c')
    expect(arg(resolveRemote(seg('playlist/next'), [], state({ ...base, currentPlaylistId: 'a' })))).toBe('b')
    const inPreview = state({ ...base, currentPlaylistId: 'a', preview: { ...emptyDeck, playlistId: 'b' } })
    expect(arg(resolveRemote(seg('playlist/next'), [], inPreview))).toBe('c')
    // Край списка — не ошибка (иначе Companion вешает ⚠ на все кнопки), просто ничего не происходит.
    const atEnd = resolveRemote(seg('playlist/next'), [], state({ ...base, currentPlaylistId: 'c' }))
    expect(atEnd.ok && atEnd.calls).toEqual([])
    const atStart = resolveRemote(seg('playlist/prev'), [], state({ ...base, currentPlaylistId: 'b', preview: { ...emptyDeck, playlistId: 'a' } }))
    expect(atStart.ok && atStart.calls).toEqual([])
    // Пустой плейлист — по-прежнему ошибка.
    expect(resolveRemote(seg('playlist/next'), [], state()).ok).toBe(false)
    // После ЭФИРа прежний спикер (a) уехал в превью, в эфире b → следующий c, а не снова b.
    const swapped = state({ ...base, currentPlaylistId: 'b', preview: { ...emptyDeck, playlistId: 'a' } })
    expect(arg(resolveRemote(seg('playlist/next'), [], swapped))).toBe('c')
    // Назад из превью c при эфире b → a (b в эфире перешагиваем).
    const back = state({ ...base, currentPlaylistId: 'b', preview: { ...emptyDeck, playlistId: 'c' } })
    expect(arg(resolveRemote(seg('playlist/prev'), [], back))).toBe('a')
  })

  it('превью: листание и ролик', () => {
    expect(channels(resolveRemote(seg('preview/next'), [], state()))).toEqual(['preview:next'])
    expect(resolveRemote(seg('preview/video/toggle'), [], state()).ok).toBe(false)
    const pv = state({ preview: { ...emptyDeck, kind: 'video' } })
    expect(channels(resolveRemote(seg('preview/video/toggle'), [], pv))).toEqual(['preview:video:toggle'])
  })
})

describe('rawUrlToUtf8 — сырой UTF-8 в пути', () => {
  it('сырые байты UTF-8, прочитанные как latin1, возвращаются в кириллицу', () => {
    const raw = Buffer.from('/api/message/text/Время! ok', 'utf8').toString('latin1')
    expect(rawUrlToUtf8(raw)).toBe('/api/message/text/Время! ok')
  })
  it('ASCII и %-кодированный путь не трогает', () => {
    expect(rawUrlToUtf8('/api/message/text/%D0%92')).toBe('/api/message/text/%D0%92')
    expect(rawUrlToUtf8('/api/timer/set/5')).toBe('/api/timer/set/5')
  })
  it('уже нормальную кириллицу (коды > 255) не ломает', () => {
    expect(rawUrlToUtf8('/api/message/text/Время')).toBe('/api/message/text/Время')
  })
})

describe('companionVars — что уходит на кнопки Companion', () => {
  const cstate = (over: Partial<CompanionStateView> = {}): CompanionStateView => ({
    ...state(),
    timerMode: 'countdown',
    totalSlides: 0,
    speakerMessage: null,
    omt: {
      ...DEFAULT_OMT_SETTINGS,
      available: null,
      error: null,
      outputs: { timer: OMT_OUTPUT_OFF, program: OMT_OUTPUT_OFF, prompter: OMT_OUTPUT_OFF },
    },
    ...over,
  })

  it('таймер: текст, цвет, «вышло», идёт ли', () => {
    const now = 1_000_000
    const over = companionVars(
      cstate({ timer: { durationMs: 60_000, startedAt: now - 72_000, elapsedMs: 0, running: true, cycles: 0 } }),
      now,
      0,
    )
    expect(over.cuedeck_timer).toBe('−00:12')
    expect(over.cuedeck_timer_color).toBe('red')
    expect(over.cuedeck_timer_over).toBe('1')
    expect(over.cuedeck_timer_running).toBe('1')
    const idle = companionVars(cstate(), now, 0)
    expect(idle.cuedeck_timer).toBe('10:00')
    expect(idle.cuedeck_timer_over).toBe('0')
  })

  it('слайды и остаток; у ролика слайдов нет, зато есть остаток времени', () => {
    const pdf = companionVars(cstate({ fileKind: 'pdf', pdfPath: '/x/a.pdf', totalSlides: 12, currentSlide: 3 }), 0, 0)
    expect([pdf.cuedeck_slide, pdf.cuedeck_slides_left, pdf.cuedeck_video]).toEqual(['3/12', '9', ''])
    const vid = companionVars(
      cstate({ fileKind: 'video', pdfPath: '/x/r.mp4', totalSlides: 1, currentSlide: 1, video: { ...video, durationSec: 21, playing: true } }),
      0,
      8,
    )
    expect([vid.cuedeck_slide, vid.cuedeck_video, vid.cuedeck_video_playing]).toEqual(['', '00:13', '1'])
  })

  it('имена: эфир, превью, следующий спикер — без расширений', () => {
    const e = (id: string, name: string) =>
      ({ ...entry(id), fileName: name, displayName: '' }) as RemoteStateView['playlist'][number]
    const v = companionVars(
      cstate({
        playlist: [e('a', 'Иванов.pdf'), e('b', 'Петров.pptx'), e('c', 'Ролик.mp4')],
        currentPlaylistId: 'a',
        pdfPath: '/x/Иванов.pdf',
        preview: { ...emptyDeck, path: '/x/Петров.pptx', playlistId: 'b' },
      }),
      0,
      0,
    )
    expect([v.cuedeck_program, v.cuedeck_preview, v.cuedeck_next]).toEqual(['Иванов', 'Петров', 'Ролик'])
  })

  it('пресеты таймера уходят минутами строкой, нет пресета — пусто', () => {
    const v = companionVars(cstate({ timerPresets: [5, 10] }), 0, 0)
    expect([v.cuedeck_timer_preset_1, v.cuedeck_timer_preset_2, v.cuedeck_timer_preset_3, v.cuedeck_timer_preset_4]).toEqual(['5', '10', '', ''])
  })

  it('номера записей в эфире и превью — как на карточке, с 1', () => {
    const v = companionVars(
      cstate({ playlist: [entry('a'), entry('b'), entry('c')], currentPlaylistId: 'c', preview: { ...emptyDeck, playlistId: 'a' } }),
      0,
      0,
    )
    expect([v.cuedeck_program_index, v.cuedeck_preview_index]).toEqual(['3', '1'])
    const none = companionVars(cstate({ playlist: [entry('a')] }), 0, 0)
    expect([none.cuedeck_program_index, none.cuedeck_preview_index]).toEqual(['', ''])
  })

  it('тексты пресетов сообщений уходят как есть, нет пресета — пусто', () => {
    const v = companionVars(cstate({ speakerMsgPresets: ['Заканчивайте', ' Ближе к микрофону ', ''] }), 0, 0)
    expect([1, 2, 3, 4, 5, 6].map((i) => v[`cuedeck_message_preset_${i}` as keyof typeof v])).toEqual([
      'Заканчивайте',
      'Ближе к микрофону',
      '',
      '',
      '',
      '',
    ])
  })

  it('лампа OMT: только «Зал», tally горит лишь у включённого выхода', () => {
    const omt = (program: Partial<typeof OMT_OUTPUT_OFF>): CompanionStateView['omt'] => ({
      ...DEFAULT_OMT_SETTINGS,
      available: true,
      error: null,
      outputs: { timer: { ...OMT_OUTPUT_OFF, state: 'on', program: true }, program: { ...OMT_OUTPUT_OFF, ...program }, prompter: OMT_OUTPUT_OFF },
    })
    const pick = (o: CompanionStateView['omt']) => {
      const v = companionVars(cstate({ omt: o }), 0, 0)
      return [v.cuedeck_omt_on, v.cuedeck_omt_program, v.cuedeck_omt_preview, v.cuedeck_omt_receivers]
    }
    expect(pick(omt({}))).toEqual(['0', '0', '0', '0'])
    expect(pick(omt({ state: 'on', receivers: 2, program: true }))).toEqual(['1', '1', '0', '2'])
    expect(pick(omt({ state: 'on', receivers: 1, preview: true }))).toEqual(['1', '0', '1', '1'])
    // Выход выключили, а старый tally ещё не сброшен — лампа не горит.
    expect(pick(omt({ state: 'off', program: true, preview: true }))).toEqual(['0', '0', '0', '0'])
  })

  it('отправляется только разница', () => {
    const last = new Map([['cuedeck_timer', '10:00'], ['cuedeck_blackout', '0']])
    expect(diffVars({ cuedeck_timer: '09:59', cuedeck_blackout: '0' }, last)).toEqual([['cuedeck_timer', '09:59']])
  })

  it('имена переменных годятся для Companion (буквы, цифры, _)', () => {
    for (const k of Object.keys(COMPANION_VARS)) expect(k).toMatch(/^[a-z0-9_]+$/)
    expect(Object.keys(companionVars(cstate(), 0, 0)).sort()).toEqual(Object.keys(COMPANION_VARS).sort())
  })
})

describe('новые команды пульта', () => {
  const run = (path: string, args: (string | number | boolean)[] = [], over: Partial<RemoteStateView> = {}) =>
    resolveRemote(seg(path), args, state(over))

  it('Fade использует отдельный режим TAKE, обычный TAKE остаётся мгновенным', () => {
    const preview = { ...emptyDeck, path: '/x/live', kind: 'live' as const }
    expect(run('take/fade', [1], { preview })).toMatchObject({ ok: true, calls: [{ channel: 'preview:take', args: ['fade'] }] })
    expect(run('take', [], { preview })).toMatchObject({ ok: true, calls: [{ channel: 'preview:take', args: [] }] })
    expect(run('take/fade')).toMatchObject({ ok: false })
    expect(run('take/fade', [0], { preview })).toMatchObject({ ok: true, ignored: true, calls: [] })
  })

  it('длительность Fade одинакова для HTTP и числового OSC, ошибки не доходят до IPC', () => {
    for (const ms of [100, 300, 400]) {
      expect(run(`take/fade-ms/${ms}`)).toEqual(run('take/fade-ms', [ms]))
      expect(run('take/fade-ms', [ms])).toMatchObject({ ok: true, calls: [{ channel: 'preview:set-fade-ms', args: [ms] }] })
    }
    for (const ms of [0, 99, 401, 500, 2000, 300.5, Infinity, 'abc']) expect(run('take/fade-ms', [ms])).toMatchObject({ ok: false })
  })

  it('режимы выдачи принимают только известные значения', () => {
    for (const mode of ['play-start', 'play-resume', 'hold-first'])
      expect(run('take/video-mode', [mode])).toMatchObject({ ok: true, calls: [{ channel: 'preview:set-video-take-mode', args: [mode] }] })
    for (const mode of ['from-start', 'from-current'])
      expect(run('take/slide-mode', [mode])).toMatchObject({ ok: true, calls: [{ channel: 'preview:set-slide-take-mode', args: [mode] }] })
    expect(run('take/video-mode', ['other'])).toMatchObject({ ok: false })
    expect(run('take/slide-mode', ['other'])).toMatchObject({ ok: false })
  })

  it('перемотка превью не меняет эфир', () => {
    const preview = { ...emptyDeck, path: '/x/a.mp4', kind: 'video' as const }
    expect(run('preview/video/back', [2.5], { preview })).toMatchObject({ ok: true, calls: [{ channel: 'preview:video:seek-by', args: [-2.5] }] })
    expect(run('preview/video/forward/1:30', [], { preview })).toMatchObject({ ok: true, calls: [{ channel: 'preview:video:seek-by', args: [90] }] })
    expect(run('preview/video/back/10')).toMatchObject({ ok: false })
  })

  it.each([
    ['loop', 'timerLoop', 'timer:set-loop'],
    ['tick', 'timerTickEnabled', 'timer:set-tick-sound'],
    ['gong', 'timerGongEnabled', 'timer:set-gong-sound'],
  ] as const)('таймер %s: toggle, on/off и отпускание', (path, field, channel) => {
    expect(run(`timer/${path}/toggle`)).toMatchObject({ ok: true, calls: [{ channel, args: [true] }] })
    expect(run(`timer/${path}/on`, [], { [field]: true })).toMatchObject({ ok: true, calls: [] })
    expect(run(`timer/${path}/off`, [], { [field]: true })).toMatchObject({ ok: true, calls: [{ channel, args: [false] }] })
    expect(run(`timer/${path}/toggle`, [0])).toMatchObject({ ok: true, ignored: true })
  })

  it.each(['timer', 'program', 'prompter'] as const)('OMT %s меняет только выбранный выход', (id) => {
    expect(run(`omt/${id}/on`)).toMatchObject({ ok: true, calls: [{ channel: 'omt:configure', args: [{ enabled: { [id]: true } }] }] })
    const omt = { enabled: { timer: true, program: true, prompter: true } } as unknown as RemoteStateView['omt']
    expect(run(`omt/${id}/on`, [], { omt })).toMatchObject({ ok: true, calls: [] })
    expect(run(`omt/${id}/toggle`, [], { omt })).toMatchObject({ ok: true, calls: [{ channel: 'omt:configure', args: [{ enabled: { [id]: false } }] }] })
    expect(run(`omt/${id}/off`, [false], { omt })).toMatchObject({ ok: true, ignored: true })
  })
})

describe('output and project commands', () => {
  it('retries explicitly requested but unavailable GPU output and always permits off', () => {
    const s = state({ syphon: { ...initialState().syphon, enabled: true, state: 'unavailable' } })
    expect(resolveRemote(seg('syphon/on'), [], s)).toMatchObject({ ok: true, calls: [{ channel: 'syphon:configure', args: [{ enabled: true }] }] })
    expect(resolveRemote(seg('syphon/toggle'), [], s)).toMatchObject({ calls: [{ args: [{ enabled: false }] }] })
    expect(resolveRemote(seg('syphon/off'), [], state())).toMatchObject({ calls: [{ args: [{ enabled: false }] }] })
  })
  it('switches hall and test output without touching blackout', () => {
    expect(resolveRemote(seg('audience-output/toggle'), [], state())).toMatchObject({ calls: [{ channel: 'audience-output:set-enabled', args: [false] }] })
    expect(resolveRemote(seg('test-screen/off'), [], state({ testScreen: { manual: false, automatic: true } }))).toMatchObject({ calls: [{ channel: 'test-screen:set-enabled', args: [false] }] })
  })
  it('requires a named project so a remote save never opens a blocking picker', () => {
    expect(resolveRemote(seg('project/save'), [], state())).toMatchObject({ ok: false })
    expect(resolveRemote(seg('project/save'), [], state({ projectPath: '/show.pdpres' }))).toMatchObject({ calls: [{ channel: 'project:save', args: [] }] })
  })
})
