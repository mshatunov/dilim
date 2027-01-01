# Dilim for iOS

A small native shell (SwiftUI + WKWebView, no third-party code) around the web app in `../web`. The web build is copied into the app and served from `dilim://app/`, so there is one codebase; the network is used only for the optional sign-in and sync.

| File | Role |
|---|---|
| `Dilim/BundleSchemeHandler.swift` | serves `www/` |
| `Dilim/WebAppView.swift` | web view, external links, alerts, microphone permission |
| `Dilim/NativeBridge.swift` | haptics, share sheet, sign-in sheet, daily reminders, progress backup (pairs with `web/src/lib/native.ts`) |

Build: `npm run build:ios` in `../web`, then open `Dilim.xcodeproj`. CI builds it for the Simulator without signing. To upload to App Store Connect, put `DEVELOPMENT_TEAM = <team id>` in `Local.xcconfig` (git-ignored) and run `./release.sh`.

**Release keys.** For a release with sign-in, put the hosted project's values (the same as the GitHub variables in `../backend/README.md`, step 5) in `../web/.env.ios.local` (git-ignored):

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_KEY=<publishable key>
```

It wins over `web/.env.local`, which may point at a local stack; variables set in the shell win over both. `release.sh` prints the address it will build with and stops if it is not `https`. Without the keys the release has no sign-in.

What differs from the web in `--mode ios`: bundled fonts, no service worker or marketing pages, no analytics, feedback buttons hidden until `VITE_FEEDBACK_EMAIL` is set, the silent placeholder clips are not shipped, and speaking exercises use record + self-rating because iOS cannot recognize Azerbaijani.

**Google sign-in and sync** appear when the build has `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`, as on the web. Google refuses OAuth inside a web view, so `NativeBridge` opens the system sheet (`ASWebAuthenticationSession`) and the page finishes the PKCE exchange with the code from `dilim://auth`. That address must be in the Supabase Redirect URLs.

Before App Store review: guideline 4.8 asks apps with a third-party login to also offer an equivalent privacy-focused one, such as Sign in with Apple. It is not built yet.

`@fontsource/*` are dev dependencies: only the font files ship.
