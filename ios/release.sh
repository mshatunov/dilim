#!/bin/bash
# Build the web bundle, archive the app and upload it to App Store Connect.
# Needs: Xcode signed in with the Developer Program account, DEVELOPMENT_TEAM in
# Local.xcconfig, and an app record for az.dilim.app. Raise CURRENT_PROJECT_VERSION in
# Config.xcconfig before each new upload.
set -euo pipefail
cd "$(dirname "$0")"
grep -q '^DEVELOPMENT_TEAM' Local.xcconfig 2>/dev/null || { echo "Set DEVELOPMENT_TEAM in ios/Local.xcconfig" >&2; exit 1; }
# The URL as Vite will see it (web/.env* files and the environment): a local stack's address
# in web/.env.local must not get into a release. Unset is fine: a release without sign-in.
(cd ../web && node --input-type=module -e '
  import { loadEnv } from "vite";
  const url = loadEnv("ios", process.cwd(), "VITE_").VITE_SUPABASE_URL;
  if (url && !/^https:\/\/[^/]/i.test(url)) {
    console.error(`VITE_SUPABASE_URL must be https for a release, got ${url} (see "Release keys" in ios/README.md)`);
    process.exit(1);
  }
  console.log(url ? `Sign-in server: ${url}` : "VITE_SUPABASE_URL is not set: this release has no sign-in");
')
(cd ../web && npm test && npm run build:ios)
xcodebuild -project Dilim.xcodeproj -scheme Dilim -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Dilim.xcarchive \
  -allowProvisioningUpdates archive
xcodebuild -exportArchive -archivePath build/Dilim.xcarchive -exportPath build/export \
  -exportOptionsPlist ExportOptions.plist -allowProvisioningUpdates
