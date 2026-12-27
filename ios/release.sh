#!/bin/bash
# Build the web bundle, archive the app and upload it to App Store Connect.
# Needs: Xcode signed in with the Developer Program account, DEVELOPMENT_TEAM in
# Local.xcconfig, and an app record for az.dilim.app. Raise CURRENT_PROJECT_VERSION in
# Config.xcconfig before each new upload.
set -euo pipefail
cd "$(dirname "$0")"
grep -q '^DEVELOPMENT_TEAM' Local.xcconfig 2>/dev/null || { echo "Set DEVELOPMENT_TEAM in ios/Local.xcconfig" >&2; exit 1; }
(cd ../web && npm test && npm run build:ios)
xcodebuild -project Dilim.xcodeproj -scheme Dilim -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Dilim.xcarchive \
  -allowProvisioningUpdates archive
xcodebuild -exportArchive -archivePath build/Dilim.xcarchive -exportPath build/export \
  -exportOptionsPlist ExportOptions.plist -allowProvisioningUpdates
