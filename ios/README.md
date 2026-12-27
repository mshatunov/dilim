# Dilim for iOS

A small native shell (SwiftUI + WKWebView, no third-party code) around the web app in `../web`. The web build is copied into the app and served from `dilim://app/`, so there is one codebase and no network use.

| File | Role |
|---|---|
| `Dilim/BundleSchemeHandler.swift` | serves `www/` |
| `Dilim/WebAppView.swift` | web view, external links, alerts, microphone permission |
| `Dilim/NativeBridge.swift` | haptics, share sheet, daily reminders, progress backup (pairs with `web/src/lib/native.ts`) |

Build: `npm run build:ios` in `../web`, then open `Dilim.xcodeproj`. CI builds it for the Simulator without signing. To upload to App Store Connect, put `DEVELOPMENT_TEAM = <team id>` in `Local.xcconfig` (git-ignored) and run `./release.sh`.

What differs from the web in `--mode ios`: bundled fonts, no service worker or marketing pages, no analytics, feedback buttons hidden until `VITE_FEEDBACK_EMAIL` is set, the silent placeholder clips are not shipped, and speaking exercises use record + self-rating because iOS cannot recognize Azerbaijani.

**Google sign-in and sync are off on iOS**, even when the Supabase variables are set: Google refuses OAuth inside a web view.

`@fontsource/*` are dev dependencies: only the font files ship.
