# Dilim web app

A1 Azerbaijani in short lessons, for English and Russian speakers. React,
TypeScript, Vite, installable as a PWA. Progress is kept on the device.

## Run

```sh
npm ci
npm run dev
```

## Check

```sh
npm test
npx tsc -b
npm run lint
npm run e2e   # builds, then runs Playwright (npx playwright install first)
```

## Builds

| Command | Output | For |
|---|---|---|
| `npm run build` | `dist/` | the web app with the marketing pages |
| `npm run build:pages` | `dist-pages/` | GitHub Pages, under `/dilim/` |
| `npm run build:ios` | `../ios/www` | the iOS shell |

## Optional sign-in

With `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` set (see `.env.example`), the
web builds offer Google sign-in that syncs progress between devices; the backend
is in `../backend`. Without them there is no sign-in UI, no network call for it
and no client library in the bundle. The iOS build never has it.

How sync works: `src/domain/merge.ts` (three-way merge against the last synced
copy), `src/store/syncEngine.ts` (one cycle), `src/store/useCloudSync.ts` (when
it runs).
