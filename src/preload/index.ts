import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { PresenterApi } from './api'
import type { StreamSettings } from '../shared/types'

// Роль окна — метка строк журнала, которые шлёт этот рендерер.
const ROLE = new URLSearchParams(location.search).get('role') ?? 'unknown'
ipcRenderer.on('pdf-frames:port', (event, metadata) => {
  window.postMessage({ type: 'cuedeck-pdf-port', metadata }, '*', event.ports)
})
ipcRenderer.on('pdf-frames:reset', (_event, metadata) => {
  window.postMessage({ type: 'cuedeck-pdf-reset', metadata }, '*')
})

ipcRenderer.on('program-mirror:port', (event, metadata) => {
  window.postMessage({ type: 'cuedeck-program-port', metadata }, '*', event.ports)
})
ipcRenderer.on('program-mirror:reset', (_event, metadata) => {
  window.postMessage({ type: 'cuedeck-program-reset', metadata }, '*')
})

// One direct media port per renderer; replaced after a receiver-helper restart.
let omtInputPort: MessagePort | undefined
const omtFrameListeners = new Set<(packet: import('../shared/omt-input').OmtInputPacket) => void>()
ipcRenderer.on('omt-input:port', event => {
  omtInputPort?.close()
  omtInputPort = event.ports[0]
  if (!omtInputPort) return
  omtInputPort.onmessage = event => {
    const packet = event.data as import('../shared/omt-input').OmtInputPacket
    if (!omtFrameListeners.size) { omtInputPort?.postMessage({ type: 'ack', sequence: packet.sequence }); return }
    for (const listener of omtFrameListeners) listener(packet)
  }
  omtInputPort.start()
})

// GPU frames cross isolation as transferable VideoFrame objects, never as copied pixels.
const gpuApi = (require('electron') as { sharedTexture?: {
  setSharedTextureReceiver(callback: (value: { importedSharedTexture: { getVideoFrame(): VideoFrame; release(): void } }, metadata: unknown) => Promise<void>): void
} }).sharedTexture
if (gpuApi) gpuApi.setSharedTextureReceiver(async ({ importedSharedTexture }, metadata) => {
  const frame = importedSharedTexture.getVideoFrame()
  importedSharedTexture.release()
  const kind = (metadata as { kind?: string })?.kind
  try { window.postMessage({ type: kind === 'audience-gpu' ? 'cuedeck-audience-gpu' : 'cuedeck-omt-gpu', frame, metadata }, '*', [frame]) }
  catch (error) { frame.close(); throw error }
})

const api: PresenterApi = {
  pdfFrames: {
    connect: (requestId, clientId) => ipcRenderer.invoke('pdf-frames:connect', requestId, clientId),
    describe: (id, page) => ipcRenderer.invoke('pdf-frames:describe', id, page),
    stats: () => ipcRenderer.invoke('pdf-frames:stats'),
  },
  audioPlayer: {
    sendMix: mix => ipcRenderer.send('audio-player:mix', mix),
    getMix: () => ipcRenderer.invoke('audio-player:get-mix'),
    onMix: cb => {
      const listener = (_event: Electron.IpcRendererEvent, mix: import('../shared/audio-file.js').AudioPlayerMix) => cb(mix)
      ipcRenderer.on('audio-player:mix', listener)
      return () => ipcRenderer.removeListener('audio-player:mix', listener)
    },
    reportLevel: level => ipcRenderer.send('audio-player:level', level),
    onLevel: cb => {
      const listener = (_event: Electron.IpcRendererEvent, level: number) => cb(level)
      ipcRenderer.on('audio-player:level', listener)
      return () => ipcRenderer.removeListener('audio-player:level', listener)
    },
    setFiles: (projectPath, files) => ipcRenderer.invoke('audio-player:set-files', projectPath, files),
    onCommand: cb => {
      const listener = (_event: Electron.IpcRendererEvent, command: import('../shared/audio-player-command.js').AudioPlayerCommand) => cb(command)
      ipcRenderer.on('audio-player:command', listener)
      return () => ipcRenderer.removeListener('audio-player:command', listener)
    },
  },
  gpuMirror: { ready: result => ipcRenderer.send('gpu-view:ready', result) },
  programMirror: {
    available: () => ipcRenderer.invoke('program-mirror:available'),
    forced: () => ipcRenderer.invoke('program-mirror:forced'),
    register: source => ipcRenderer.send('program-mirror:register', source),
  },
  state: {
    get: () => ipcRenderer.invoke('state:get'),
    onPatch: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, patch: object) => cb(patch as never)
      ipcRenderer.on('state:patch', listener)
      return () => ipcRenderer.removeListener('state:patch', listener)
    },
    onFull: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, full: object) => cb(full as never)
      ipcRenderer.on('state:full', listener)
      return () => ipcRenderer.removeListener('state:full', listener)
    },
  },
  setStandaloneFit: (deck, fit) => ipcRenderer.invoke('media:set-standalone-fit', deck, fit),
  htmlDeck: {
    frame: (slot, revision) => ipcRenderer.invoke('html-deck:frame', slot, revision),
    input: (slot, deckId, event) => ipcRenderer.send('html-deck:input', slot, deckId, event),
  },
  pdf: {
    openDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
    openPath: (path) => ipcRenderer.invoke('pdf:open-path', path),
    read: () => ipcRenderer.invoke('pdf:read'),
    reportTotal: (total) => ipcRenderer.invoke('pdf:report-total', total),
  },
  nav: {
    goto: (slide) => ipcRenderer.invoke('nav:goto', slide),
    next: () => ipcRenderer.invoke('nav:next'),
    prev: () => ipcRenderer.invoke('nav:prev'),
  },
  clicker: {
    next: () => ipcRenderer.invoke('clicker:next'),
    prev: () => ipcRenderer.invoke('clicker:prev'),
    setGlobal: (value) => ipcRenderer.invoke('clicker:set-global', Boolean(value)),
    setArrowAxis: (value) => ipcRenderer.invoke('clicker:set-arrow-axis', value),
    setGlobalArrows: (value) => ipcRenderer.invoke('clicker:set-global-arrows', Boolean(value)),
  },
  mobileClicker: {
    connectCloudpub: () => ipcRenderer.invoke('mobile-clicker:cloudpub-connect'),
    chooseCloudpub: () => ipcRenderer.invoke('mobile-clicker:cloudpub-choose'),
    configure: (online, url) => ipcRenderer.invoke('mobile-clicker:configure', online, url),
    createGrant: (name, ids) => ipcRenderer.invoke('mobile-clicker:grant', name, ids),
    revokeGrant: (id) => ipcRenderer.invoke('mobile-clicker:revoke', id),
    updateGrant: (id, ids) => ipcRenderer.invoke('mobile-clicker:update-grant', id, ids),
    blockClient: (id, blocked) => ipcRenderer.invoke('mobile-clicker:block', id, blocked),
    approveClient: (id, ids) => ipcRenderer.invoke('mobile-clicker:approve-client', id, ids),
    setGuestAccess: (open, ids) => ipcRenderer.invoke('mobile-clicker:guest-access', open, ids),
    disconnectClient: (id) => ipcRenderer.invoke('mobile-clicker:disconnect-client', id),
    invitation: (id) => ipcRenderer.invoke('mobile-clicker:invitation', id),
    resetLink: () => ipcRenderer.invoke('mobile-clicker:reset'),
    status: () => ipcRenderer.invoke('mobile-clicker:status'),
    qr: (index) => ipcRenderer.invoke('mobile-clicker:qr', index),
    setEnabled: (enabled) => ipcRenderer.invoke('mobile-clicker:enabled', enabled),
  },
  programOverlay: {
    set: (config) => ipcRenderer.invoke('program-overlay:set', config),
    chooseImage: () => ipcRenderer.invoke('program-overlay:choose'),
    read: () => ipcRenderer.invoke('program-overlay:read'),
  },
  preview: {
    toggleSourceMuted: (identity) => ipcRenderer.invoke('preview:toggle-source-muted', identity),
    openDialog: () => ipcRenderer.invoke('preview:open-dialog'),
    openPath: (path) => ipcRenderer.invoke('preview:open-path', path),
    read: () => ipcRenderer.invoke('preview:read'),
    reportTotal: (total) => ipcRenderer.invoke('preview:report-total', total),
    goto: (slide) => ipcRenderer.invoke('preview:goto', slide),
    next: () => ipcRenderer.invoke('preview:next'),
    prev: () => ipcRenderer.invoke('preview:prev'),
    clear: () => ipcRenderer.invoke('preview:clear'),
    take: (transition) => ipcRenderer.invoke('preview:take', transition),
    toggleDxvOverlay: entryId => ipcRenderer.invoke('preview:toggle-dxv-overlay', entryId),
    setFadeMs: (ms) => ipcRenderer.invoke('preview:set-fade-ms', ms),
    setVideoTakeMode: (mode) => ipcRenderer.invoke('preview:set-video-take-mode', mode),
    setSlideTakeMode: (mode) => ipcRenderer.invoke('preview:set-slide-take-mode', mode),
    video: {
      toggle: () => ipcRenderer.invoke('preview:video:toggle'),
      pause: () => ipcRenderer.invoke('preview:video:pause'),
      seek: (sec) => ipcRenderer.invoke('preview:video:seek', sec),
      seekBy: (deltaSec) => ipcRenderer.invoke('preview:video:seek-by', deltaSec),
      setDuration: (sec, reportId) => ipcRenderer.invoke('preview:video:set-duration', sec, reportId),
      ended: (reportId) => ipcRenderer.invoke('preview:video:ended', reportId),
    },
  },
  note: {
    update: (slide, text) => ipcRenderer.invoke('note:update', { slide, text }),
    setFontSize: (px) => ipcRenderer.invoke('notes:set-font-size', px),
  },
  timer: {
    resetStyle: () => ipcRenderer.invoke('timer:reset-style'),
    start: () => ipcRenderer.invoke('timer:start'),
    pause: () => ipcRenderer.invoke('timer:pause'),
    reset: () => ipcRenderer.invoke('timer:reset'),
    setDuration: (ms) => ipcRenderer.invoke('timer:set-duration', ms),
    adjust: (deltaMs) => ipcRenderer.invoke('timer:adjust', deltaMs),
    setMode: (mode) => ipcRenderer.invoke('timer:set-mode', mode),
    setPosition: (pos) => ipcRenderer.invoke('timer:set-position', pos),
    setScale: (scale) => ipcRenderer.invoke('timer:set-scale', scale),
    setFree: (x, y) => ipcRenderer.invoke('timer:set-free', x, y),
    setFont: (font) => ipcRenderer.invoke('timer:set-font', font),
    setColor: (color) => ipcRenderer.invoke('timer:set-color', color),
    setWarnColors: (on) => ipcRenderer.invoke('timer:set-warn-colors', on),
    setTickSound: (enabled) => ipcRenderer.invoke('timer:set-tick-sound', enabled),
    setGongSound: (enabled) => ipcRenderer.invoke('timer:set-gong-sound', enabled),
    setLoop: (enabled) => ipcRenderer.invoke('timer:set-loop', enabled),
    setPresets: (presets) => ipcRenderer.invoke('timer:set-presets', presets),
    setAdjustments: (values) => ipcRenderer.invoke('timer:set-adjustments', values),
  },
  audienceTimer: {
    start: () => ipcRenderer.invoke('audience-timer:start'),
    pause: () => ipcRenderer.invoke('audience-timer:pause'),
    reset: () => ipcRenderer.invoke('audience-timer:reset'),
    setVisible: (visible) => ipcRenderer.invoke('audience-timer:visible', visible),
    configure: (config) => ipcRenderer.invoke('audience-timer:configure', config),
  },
  blackout: {
    toggle: () => ipcRenderer.invoke('blackout:toggle'),
  },
  speakerMessage: {
    setLayout: (layout) => ipcRenderer.invoke('speaker-message:set-layout', layout),
    set: (text) => ipcRenderer.invoke('speaker-message:set', text),
    setPresets: (presets) => ipcRenderer.invoke('speaker-message:set-presets', presets),
  },
  video: {
    play: () => ipcRenderer.invoke('video:play'),
    pause: () => ipcRenderer.invoke('video:pause'),
    toggle: () => ipcRenderer.invoke('video:toggle'),
    seek: (sec) => ipcRenderer.invoke('video:seek', sec),
    seekBy: (deltaSec) => ipcRenderer.invoke('video:seek-by', deltaSec),
    setDuration: (sec, reportId) => ipcRenderer.invoke('video:set-duration', sec, reportId),
    ended: (reportId) => ipcRenderer.invoke('video:ended', reportId),
    setMuted: (muted) => ipcRenderer.invoke('video:set-muted', muted),
    setLoop: (enabled) => ipcRenderer.invoke('video:set-loop', Boolean(enabled)),
    toggleMuted: () => ipcRenderer.invoke('video:toggle-muted'),
    stepFrame: (deck, direction, identity) => ipcRenderer.invoke('video:step-frame', { deck, direction, identity }),
    timecode: (deck) => ipcRenderer.invoke('video:timecode', deck),
    setRange: (deck, edge) => ipcRenderer.invoke('video:set-range', { deck, edge }),
  },
  audio: {
    setOutput: (deviceId) => ipcRenderer.invoke('audio:set-output', deviceId),
    setPreviewOutput: (deviceId) => ipcRenderer.invoke('audio:set-preview-output', deviceId),
  },
  testScreen: {
    setEnabled: (enabled) => ipcRenderer.invoke('test-screen:set-enabled', enabled),
    info: (role) => ipcRenderer.invoke('test-screen:info', role),
  },
  audienceOutput: {
    setEnabled: (enabled) => ipcRenderer.invoke('audience-output:set-enabled', enabled),
  },
  displays: {
    list: () => ipcRenderer.invoke('displays:list'),
  },
  layout: {
    set: (layout, displayMap, audienceWindowed, audienceAlwaysOnTop) => ipcRenderer.invoke('layout:set', { layout, displayMap, audienceWindowed: Boolean(audienceWindowed), audienceAlwaysOnTop }),
    getAskOnStartup: () => ipcRenderer.invoke('layout:get-ask-on-startup'),
    setAskOnStartup: (value) => ipcRenderer.invoke('layout:set-ask-on-startup', Boolean(value)),
  },
  monitor: {
    audienceSize: () => ipcRenderer.invoke('monitor:audience-size'),
    setEnabled: (value) => ipcRenderer.invoke('monitor:set-enabled', Boolean(value)),
    onFrame: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, frame: { role: 'speaker' | 'audience'; dataUrl: string }) => cb(frame)
      ipcRenderer.on('monitor:frame', listener)
      return () => ipcRenderer.removeListener('monitor:frame', listener)
    },
  },
  ui: {
    setTheme: (theme) => ipcRenderer.invoke('ui:set-theme', theme),
    getLang: () => ipcRenderer.invoke('ui:get-lang'),
    setLang: (lang) => ipcRenderer.invoke('ui:set-lang', lang),
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
  },
  prompter: {
    setToolbarScale: (scale) => ipcRenderer.invoke('prompter:set-toolbar-scale', scale),
    setLayout: (layout) => ipcRenderer.invoke('prompter:set-layout', layout),
  },
  midi: {
    getEnabled: () => ipcRenderer.invoke('midi:get-enabled'),
    setEnabled: (names) => ipcRenderer.invoke('midi:set-enabled', names),
  },
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    save: (name, labels, id, groups) => ipcRenderer.invoke('profiles:save', name, labels, id, groups),
    rename: (id, name) => ipcRenderer.invoke('profiles:rename', id, name),
    remove: (id) => ipcRenderer.invoke('profiles:delete', id),
    apply: (id, groups) => ipcRenderer.invoke('profiles:apply', id, groups),
    exportFile: (id) => ipcRenderer.invoke('profiles:export', id),
    importFile: () => ipcRenderer.invoke('profiles:import'),
  },
  remote: {
    copyAccessKey: () => ipcRenderer.invoke('remote:copy-access-key'),
    configure: (settings) => ipcRenderer.invoke('remote:configure', settings),
    openHelp: () => ipcRenderer.invoke('remote:open-help'),
    saveCompanionPage: () => ipcRenderer.invoke('remote:save-companion-page'),
  },
  omt: {
    configure: (settings) => ipcRenderer.invoke('omt:configure', settings),
    sendAudio: (chunk) => ipcRenderer.send('omt:audio', chunk),
  },
  syphon: {
    status: () => ipcRenderer.invoke('syphon:status'),
    configure: (settings) => ipcRenderer.invoke('syphon:configure', settings),
  },
  spoutGraphicsHelp: () => ipcRenderer.invoke('spout:graphics-help'),
  openSpoutGraphicsSettings: () => ipcRenderer.invoke('spout:open-graphics-settings'),
  ndi: { configure: (settings) => ipcRenderer.invoke('ndi:configure', settings) },
  syphonPrompter: {
    status: () => ipcRenderer.invoke('syphon-prompter:status'),
    configure: (settings) => ipcRenderer.invoke('syphon-prompter:configure', settings),
  },
  files: {
    // Sandboxed renderer has no File.path (removed in Electron 32) — this is
    // the only way to resolve a dropped File to its filesystem path.
    pathFor: (file) => webUtils.getPathForFile(file),
  },
  playlist: {
    prepare: (id) => ipcRenderer.invoke('playlist:prepare', id),
    revealSource: (id, itemPath) => ipcRenderer.invoke('playlist:reveal-source', id, itemPath),
    add: () => ipcRenderer.invoke('playlist:add'),
    addPaths: (paths, position) => ipcRenderer.invoke('playlist:add-paths', paths, position),
    addLive: (src) => ipcRenderer.invoke('playlist:add-live', src),
    updateLive: (id, src) => ipcRenderer.invoke('playlist:update-live', { id, src }),
    createFolder: (name) => ipcRenderer.invoke('playlist:folder-create', name),
    renameFolder: (id, name) => ipcRenderer.invoke('playlist:folder-rename', { id, name }),
    removeFolder: (id, removeContents = false) => ipcRenderer.invoke('playlist:folder-remove', { id, removeContents }),
    setFolder: (id, folderId) => ipcRenderer.invoke('playlist:folder-assign', { id, folderId }),
    setColor: (ids, color) => ipcRenderer.invoke('playlist:set-color', ids, color),
    setFolders: (ids, folderId) => ipcRenderer.invoke('playlist:folders-assign', { ids, folderId }),
    setFolderCollapsed: (id, collapsed) => ipcRenderer.invoke('playlist:folder-collapse', { id, collapsed }),
    remove: (id) => ipcRenderer.invoke('playlist:remove', id),
    duplicate: (id) => ipcRenderer.invoke('playlist:duplicate', id),
    reorder: (ids) => ipcRenderer.invoke('playlist:reorder', ids),
    update: (id, payload) => ipcRenderer.invoke('playlist:update', { id, ...payload }),
    setHtmlCanvasSize: (id, size) => ipcRenderer.invoke('playlist:html-canvas-size', id, size),
    activate: (id) => ipcRenderer.invoke('playlist:activate', id),
    activateLive: (id, play) => ipcRenderer.invoke('playlist:activate-live', id, play),
    setCompact: (value) => ipcRenderer.invoke('playlist:set-compact', value),
    setAutoAdvance: (value) => ipcRenderer.invoke('playlist:set-auto-advance', value),
    checkFiles: () => ipcRenderer.invoke('playlist:check-files'),
    relocate: (id) => ipcRenderer.invoke('playlist:relocate', id),
    relinkFolder: () => ipcRenderer.invoke('playlist:relink-folder'),
    addList: () => ipcRenderer.invoke('playlist:add-list'),
    takeListItem: (id, index, path) => ipcRenderer.invoke('playlist:take-list-item', id, index, path),
    listVideoDuration: (id, path) => ipcRenderer.invoke('playlist:list-video-duration', id, path),
    updateList: (id, payload) => ipcRenderer.invoke('playlist:update-list', { id, ...payload }),
    addToList: (id) => ipcRenderer.invoke('playlist:add-to-list', id),
    relocateItem: (id, index) => ipcRenderer.invoke('playlist:relocate-item', { id, index }),
  },
  keyvisual: {
    set: () => ipcRenderer.invoke('keyvisual:set'),
    clear: () => ipcRenderer.invoke('keyvisual:clear'),
    read: () => ipcRenderer.invoke('keyvisual:read'),
  },
  project: {
    revealTransfer: () => ipcRenderer.invoke('project:reveal-transfer'),
    create: () => ipcRenderer.invoke('project:new'),
    save: (saveAs) => ipcRenderer.invoke('project:save', { saveAs: Boolean(saveAs) }),
    open: () => ipcRenderer.invoke('project:open'),
    consolidate: () => ipcRenderer.invoke('project:consolidate'),
  },
  menu: {
    onQuickSetting: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, action: string, value: unknown) => cb(action, value)
      ipcRenderer.on('menu:quick-setting', listener)
      return () => ipcRenderer.removeListener('menu:quick-setting', listener)
    },
    setAudioOutputs: outputs => ipcRenderer.invoke('menu:audio-outputs', outputs),
    onOpenPdf: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:open-pdf', listener)
      return () => ipcRenderer.removeListener('menu:open-pdf', listener)
    },
    onOpenDisplaySetup: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:open-display-setup', listener)
      return () => ipcRenderer.removeListener('menu:open-display-setup', listener)
    },
    onOpenSettings: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:open-settings', listener)
      return () => ipcRenderer.removeListener('menu:open-settings', listener)
    },
    onTopologyChanged: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('display:topology-changed', listener)
      return () => ipcRenderer.removeListener('display:topology-changed', listener)
    },
    onProjectNew: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:project-new', listener)
      return () => ipcRenderer.removeListener('menu:project-new', listener)
    },
    onProjectOpen: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:project-open', listener)
      return () => ipcRenderer.removeListener('menu:project-open', listener)
    },
    onProjectSave: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:project-save', listener)
      return () => ipcRenderer.removeListener('menu:project-save', listener)
    },
    onProjectSaveAs: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:project-save-as', listener)
      return () => ipcRenderer.removeListener('menu:project-save-as', listener)
    },
    onProjectConsolidate: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:project-consolidate', listener)
      return () => ipcRenderer.removeListener('menu:project-consolidate', listener)
    },
    onHelp: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:help', listener)
      return () => ipcRenderer.removeListener('menu:help', listener)
    },
    onReport: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('menu:report', listener)
      return () => ipcRenderer.removeListener('menu:report', listener)
    },
  },
  update: {
    onAvailable: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, info: { newerVersion: string; url: string }) =>
        cb(info)
      ipcRenderer.on('update:available', listener)
      return () => ipcRenderer.removeListener('update:available', listener)
    },
  },
  session: {
    configureStartup: (settings) => ipcRenderer.invoke('session:configure-startup', settings),
    startup: () => ipcRenderer.invoke('session:startup'),
    hasLast: () => ipcRenderer.invoke('session:has-last'),
    restore: () => ipcRenderer.invoke('session:restore'),
    restoreBackup: () => ipcRenderer.invoke('session:restore-backup'),
  },
  fonts: {
    google: (path, name, install) => ipcRenderer.invoke('fonts:google', path, name, install),
    info: () => ipcRenderer.invoke('fonts:info'),
    add: () => ipcRenderer.invoke('fonts:add'),
    remove: () => ipcRenderer.invoke('fonts:remove'),
  },
  pptx: {
    powerpointStatus: () => ipcRenderer.invoke('pptx:powerpoint-status'),
    pickPowerpoint: () => ipcRenderer.invoke('pptx:powerpoint-pick'),
    resetPowerpoint: () => ipcRenderer.invoke('pptx:powerpoint-reset'),
    followSlideLink: (sha, from, target, shape) => ipcRenderer.invoke('pptx:follow-slide-link', sha, from, target, shape),
    followVideoLink: (sha, from, target, shape) => ipcRenderer.invoke('pptx:follow-video-link', sha, from, target, shape),
    clickShape: (sha, slide, shape) => ipcRenderer.invoke('pptx:click-shape', sha, slide, shape),
    runTrigger: (sha, slide, id, takeId) => ipcRenderer.invoke('pptx:run-trigger', sha, slide, id, takeId),
    showMenu: (sha, slide) => ipcRenderer.invoke('pptx:show-menu', sha, slide),
    composeAnimation: (asset,scene) => ipcRenderer.invoke('pdf-frames:compose',asset,scene),
    sharedAnimation: process.env.CUEDECK_SHARED_PDF === '0' ? undefined : (asset, region) => ipcRenderer.invoke('pdf-frames:animation', asset, region),
    readAnimationFrames: (file, sha) => ipcRenderer.invoke('pptx:read-animation', file, sha),
    readGif: (file, sha, deck) => ipcRenderer.invoke('pptx:read-gif', file, sha, deck),
    backend: () => ipcRenderer.invoke('pptx:backend'),
    setBackend: (backend) => ipcRenderer.invoke('pptx:set-backend', backend),
    rebuild: (path: string) => ipcRenderer.invoke('pptx:rebuild', path),
    rebuildEntries: (backend, ids) => ipcRenderer.invoke('pptx:rebuild-entries', backend, ids),
    cacheStats: () => ipcRenderer.invoke('pptx-cache:stats'),
    openCacheFolder: () => ipcRenderer.invoke('pptx-cache:open-folder'),
    clearCache: () => ipcRenderer.invoke('pptx-cache:clear'),
  },
  soffice: {
    current: () => ipcRenderer.invoke('soffice:current'),
    check: () => ipcRenderer.invoke('soffice:check'),
    recheck: () => ipcRenderer.invoke('soffice:recheck'),
    paths: () => ipcRenderer.invoke('soffice:paths'),
    pick: () => ipcRenderer.invoke('soffice:pick'),
  },
  live: {
    listWindows: () => ipcRenderer.invoke('live:list-windows'),
    windowFps: (requested) => ipcRenderer.invoke('live:window-fps', requested),
    resolveWindow: (src) => ipcRenderer.invoke('live:resolve-window', src),
    requestAccess: () => ipcRenderer.invoke('live:request-access'),
  },
  omtInput: {
    discover: () => ipcRenderer.invoke('omt-input:discover'),
    retain: (addresses) => ipcRenderer.invoke('omt-input:retain', addresses),
    onFrame: (cb) => {
      omtFrameListeners.add(cb)
      return () => omtFrameListeners.delete(cb)
    },
    ack: (sequence) => omtInputPort?.postMessage({ type: 'ack', sequence }),
    onError: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, error: { addresses: string[]; message: string }) => cb(error)
      ipcRenderer.on('omt-input:error', listener)
      return () => ipcRenderer.removeListener('omt-input:error', listener)
    },
  },
  meter: {
    report: (level) => ipcRenderer.send('meter:report', level),
    onProgramLevel: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, level: number) => cb(level)
      ipcRenderer.on('meter:program-level', listener)
      return () => ipcRenderer.removeListener('meter:program-level', listener)
    },
  },
  stream: {
    setSettings: (patch) => ipcRenderer.invoke('stream:set-settings', patch),
    start: () => ipcRenderer.invoke('stream:start'),
    stop: () => ipcRenderer.invoke('stream:stop'),
    saveLog: () => ipcRenderer.invoke('stream:save-log'),
    onLevel: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, level: [number, number]) => cb(level)
      ipcRenderer.on('stream:level', listener)
      return () => ipcRenderer.removeListener('stream:level', listener)
    },
  },
  streamEnc: {
    sendProgramAudio: data => ipcRenderer.send('stream-enc:program-audio-pcm', data),
    onProgramAudio: cb => {
      const listener = (_event: Electron.IpcRendererEvent, data: Float32Array) => cb(data)
      ipcRenderer.on('stream-enc:program-audio-pcm', listener)
      return () => ipcRenderer.removeListener('stream-enc:program-audio-pcm', listener)
    },
    init: () => ipcRenderer.invoke('stream-enc:init'),
    onSettings: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, s: StreamSettings) => cb(s)
      ipcRenderer.on('stream-enc:settings', listener)
      return () => ipcRenderer.removeListener('stream-enc:settings', listener)
    },
    onKeyframe: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('stream-enc:keyframe', listener)
      return () => ipcRenderer.removeListener('stream-enc:keyframe', listener)
    },
    config: (cfg) => ipcRenderer.send('stream-enc:config', cfg),
    video: (ts, key, data) => ipcRenderer.send('stream-enc:video', ts, key, data),
    audio: (ts, data) => ipcRenderer.send('stream-enc:audio', ts, data),
    status: (st) => ipcRenderer.send('stream-enc:status', st),
    level: (l) => ipcRenderer.send('stream-enc:level', l),
  },
  platform: process.platform,
  external: {
    open: (url) => ipcRenderer.invoke('external:open', url),
  },
  materials: {
    configure: (settings) => ipcRenderer.invoke('materials:configure', settings),
    setDurations: (ids, durationMs) => ipcRenderer.invoke('materials:set-durations', ids, durationMs),
  },
  diag: {
    log: (level, message, data) => ipcRenderer.send('diag:log', ROLE, level, message, data),
    mark: () => ipcRenderer.invoke('diag:mark'),
    info: () => ipcRenderer.invoke('diag:info'),
    removeMaterial: (token, index) => ipcRenderer.invoke('diag:remove-material', token, index),
    chooseMaterials: () => ipcRenderer.invoke('diag:choose-materials'),
    buildReport: (comment, token, markerN) => ipcRenderer.invoke('diag:build-report', comment, token, markerN),
    openRecovery: () => ipcRenderer.invoke('diag:open-recovery'),
    showInFolder: (path) => ipcRenderer.invoke('diag:show-in-folder', path),
    openLogFolder: () => ipcRenderer.invoke('diag:open-log-folder'),
    onMarked: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, n: number) => cb(n)
      ipcRenderer.on('diag:marked', listener)
      return () => ipcRenderer.removeListener('diag:marked', listener)
    },
  },
}

contextBridge.exposeInMainWorld('api', api)
