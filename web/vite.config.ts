/// <reference types="vitest/config" />
import { cpSync, readFileSync, rmSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Build stamp — resolved once at config eval (i.e. per build). Rendered subtly in
// the Profile footer for support/debugging. Date is UTC yyyy-mm-dd; the short hash
// is derived from the build timestamp (no git — deploys are direct-upload with no
// repo integration, and the stamp only needs to change per build, not track a SHA).
const BUILD_NOW = new Date()
const BUILD_DATE = BUILD_NOW.toISOString().slice(0, 10)
const BUILD_HASH = BUILD_NOW.getTime().toString(36).slice(-6)

// `--mode ios`: the bundle for the native shell (../ios/www). Everything must load from
// inside the app, so fonts come from npm instead of the Google CDN, and the service
// worker, marketing pages and web-only <head> tags are left out.
const IOS_OUT = '../ios/www'
const FONTS = [
  ...[500, 600, 700, 800].map((w) => `@fontsource/baloo-2/${w}.css`),
  ...[400, 600, 700, 800, 900].map((w) => `@fontsource/nunito/${w}.css`),
]
function bundledFonts(id: string, code: string): string | undefined {
  if (id.endsWith('/src/main.tsx')) return FONTS.map((f) => `import '${f}';`).join('') + code
  if (id.endsWith('/src/index.css')) return code.replace(/^@import url\("https:\/\/fonts[^\n]*\n/, '')
}

// `--mode pages`: the app alone on GitHub Pages, under a sub-path. The marketing pages
// use root links and dilim.pages.dev (someone else's site), so they are left out.
const PAGES_OUT = 'dist-pages'
const PAGES_BASE = '/dilim/'
const PAGES_URL = 'https://mshatunov.github.io/dilim/'
function pagesBundle(): Plugin {
  return {
    name: 'dilim-pages-bundle',
    enforce: 'pre',
    transform: (code, id) => bundledFonts(id, code),
    transformIndexHtml: (html) => html.replace(/<!--[\s\S]*?-->/g, '').replaceAll('https://dilim.pages.dev/', PAGES_URL),
    writeBundle() {
      for (const f of ['start', 'ru', 'phrases', 'about', 'og', 'shots', 'audio', 'site.css', 'og-cover.svg', 'robots.txt', 'sitemap.xml', '_headers', '_redirects', '.well-known'])
        rmSync(`${PAGES_OUT}/${f}`, { recursive: true, force: true })
    },
  }
}

function iosBundle(): Plugin {
  return {
    name: 'dilim-ios-bundle',
    enforce: 'pre',
    transform: (code, id) => bundledFonts(id, code),
    transformIndexHtml: (html) =>
      html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\s*<(?:link rel="(?:icon|apple-touch-icon|canonical)"|meta (?:property="og:|name="(?:twitter:|apple-)))[^>]*>/g, ''),
    closeBundle() {
      // The "sample" clips are silent placeholders; ship audio only once it is real.
      if (/AUDIO_COVERAGE: AudioCoverage = "full"/.test(readFileSync('src/domain/audioManifest.ts', 'utf8')))
        cpSync('public/audio', `${IOS_OUT}/audio`, { recursive: true })
    },
  }
}

// https://vite.dev/config/
// Sign-in and sync exist only with both keys, and never in the iOS shell.
function cloudEnabled(mode: string): boolean {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return mode !== 'ios' && !!env.VITE_SUPABASE_URL && !!env.VITE_SUPABASE_KEY
}

export default defineConfig(({ mode }) => ({
  ...(mode === 'ios' && { publicDir: false as const, build: { outDir: IOS_OUT, emptyOutDir: true, target: 'safari16' } }),
  ...(mode === 'pages' && { base: PAGES_BASE, build: { outDir: PAGES_OUT, emptyOutDir: true } }),
  define: {
    __CLOUD__: JSON.stringify(cloudEnabled(mode)),
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
    __BUILD_HASH__: JSON.stringify(BUILD_HASH),
  },
  plugins: [
    react(),
    mode === 'pages' && pagesBundle(),
    mode === 'ios' ? iosBundle() : VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: mode === 'pages' ? PAGES_BASE : '/',
        name: 'Dilim — Learn Azerbaijani',
        short_name: 'Dilim',
        description: 'Learn Azerbaijani free — bite-sized A1 lessons, streaks, and spaced repetition. Works offline, no account needed.',
        lang: 'en',
        categories: ['education'],
        theme_color: '#C0143C',
        background_color: '#F4F6F8',
        display: 'standalone',
        orientation: 'portrait',
        start_url: mode === 'pages' ? PAGES_BASE : '/',
        scope: mode === 'pages' ? PAGES_BASE : '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
        // Populated by WF08 (Android TWA / store listing) — real device captures.
        screenshots: [],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // WF07: keep the static marketing + SEO site OUT of the app's precache. The
        // precache is the APP shell (what an installed PWA needs offline); the
        // landing (/start, /ru), phrasebook (/phrases), about page, their per-topic
        // OG images, and the landing screenshots are search/social ENTRY points —
        // visitors are online when they first hit them, and they're served fresh
        // from the edge (with _headers caching) and navigateFallbackDenylist'd so
        // the SW never rewrites them to the app shell. Excluding them keeps the SW
        // install lean (mirrors WF05 not precaching the audio corpus). The app's own
        // index.html, JS/CSS, PWA icons and og-cover stay precached.
        globIgnores: ['start/**', 'ru/**', 'phrases/**', 'about/**', 'og/**', 'shots/**'],
        // The display/body fonts (Baloo 2 + Nunito) load from the Google Fonts
        // CDN via the @import in index.css. Cache both origins at runtime so a
        // cold offline launch keeps the brand typography instead of falling back
        // to system-ui (closes the "Works offline" gap for fonts).
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-stylesheets' },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          // WF05: prerecorded az-AZ neural-voice clips. Deliberately NOT precached
          // (would balloon the SW install) — served CacheFirst at runtime so each
          // clip is cached on first play, and the Settings "Download audio pack"
          // action can warm them all up front. Content-hashed filenames are
          // immutable, so a 1-year TTL is safe; maxEntries covers the full corpus.
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/audio/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'dilim-audio',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 800, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
        // WF07: the marketing + SEO site (/start, /ru, /phrases, /about) are real
        // static documents generated by tools/site-gen.mjs. Keep the SPA navigation
        // fallback (which serves index.html — the app shell) from hijacking them, so
        // a crawler or a returning PWA user gets the actual marketing page, not the
        // app. They are precached as normal HTML and load offline either way.
        navigateFallbackDenylist: [/^\/start\//, /^\/ru\//, /^\/phrases\//, /^\/about\//],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
}))
