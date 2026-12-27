# Dilim

A free app for learning Azerbaijani (A1) from English or Russian: short lessons, streaks and spaced repetition. It works offline and needs no account; optional Google sign-in syncs progress between devices.

**Live:** https://mshatunov.github.io/dilim/

| Folder | What is in it |
|---|---|
| `web/` | the app: React, TypeScript, Vite, PWA |
| `ios/` | a native shell (SwiftUI + WKWebView) around the web build |
| `backend/` | Supabase schema and tests for progress sync |
| `.github/workflows/` | CI and deploy |

## Run

Node.js 26 is what CI uses.

```bash
# web (http://localhost:5173)
cd web && npm ci && npm run dev
npm test && npm run lint && npx tsc -b
npx playwright install chromium webkit && npm run e2e

# iOS (needs Xcode): build the bundle, then open the project
cd web && npm run build:ios && open ../ios/Dilim.xcodeproj
```

Backend (needs Docker): see [backend/README.md](backend/README.md). The app runs without it; sign-in appears only in builds that have `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`.

## Deploy

| Workflow | Runs on changes in | On `main` also |
|---|---|---|
| `web` | `web/` | publishes `build:pages` to GitHub Pages |
| `backend` | `backend/` | applies new migrations, if a Supabase project is configured |
| `ios` | `ios/`, `web/` | nothing: it only checks that the app builds |

The one-time setup of Supabase, Google sign-in and the repository settings is in [backend/README.md](backend/README.md#one-time-setup).

## License

All rights reserved. The code and course content are published for reading; no permission to copy, modify or redistribute them is granted.
