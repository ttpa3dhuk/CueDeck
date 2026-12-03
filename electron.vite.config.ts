import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: { 'mobile-clicker-worker': resolve(__dirname, 'src/main/mobile-clicker-worker.ts'), index: resolve(__dirname, 'src/main/index.ts'), 'input-worker': resolve(__dirname, 'src/main/omt/input-worker.ts'),
          'presentation-preparation-worker': resolve(__dirname, 'src/main/presentation-preparation-worker.ts') },
        // Нативный модуль (FFI к libomt) — не бандлится, грузится из node_modules.
        external: ['koffi'],
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts'), 'pdf-owner': resolve(__dirname, 'src/preload/pdf-owner.ts'),
          'network-video': resolve(__dirname, 'src/preload/network-video.ts') },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: {
        input: {
          presenter: resolve(__dirname, 'src/renderer/presenter/index.html'),
          'pdf-owner': resolve(__dirname, 'src/renderer/pdf-owner/index.html'),
          audience: resolve(__dirname, 'src/renderer/audience/index.html'),
          'gpu-view': resolve(__dirname, 'src/renderer/gpu-view/index.html'),
          stream: resolve(__dirname, 'src/renderer/stream/index.html'),
          overlay: resolve(__dirname, 'src/renderer/overlay/index.html'),
          'omt-audio': resolve(__dirname, 'src/renderer/omt-audio/index.html'),
          'network-video': resolve(__dirname, 'src/renderer/network-video/index.html'),
        },
      },
    },
    server: {
      fs: {
        allow: [resolve(__dirname)],
      },
    },
  },
})
