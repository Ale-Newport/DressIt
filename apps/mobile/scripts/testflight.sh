#!/usr/bin/env bash
# Builds the iOS app for TestFlight on this Mac, without EAS (docs/testflight.md).
#
#   apps/mobile/scripts/testflight.sh            # archive + .ipa signed for App Store Connect
#   apps/mobile/scripts/testflight.sh --upload   # the same, then upload it to App Store Connect
#
# - Bundle id com.alejandronewport.dressit and team SM3MGV3PY8 by default (DRESSIT_BUNDLE_ID,
#   DRESSIT_TEAM_ID override them); the share extension gets <bundle id>.share-extension and both
#   share the App Group group.<bundle id>.
# - The API is the DressIt staging Worker on Cloudflare, or EXPO_PUBLIC_API_URL. RevenueCat and
#   Sentry keys come from apps/mobile/.env.local (see .env.example); a service without
#   its key stays off. SENTRY_AUTH_TOKEN (+ SENTRY_ORG, SENTRY_PROJECT) uploads dSYMs and source maps.
# - Signing is automatic with the Apple account signed in to Xcode (-allowProvisioningUpdates): Xcode
#   registers the identifiers and the App Group and makes the profiles.
# - Upload needs the app to exist in App Store Connect with the same bundle id.
# The development ios/ folder (com.dressit.app) is set aside during the build and put back afterwards.
set -euo pipefail
# CocoaPods fails without a UTF-8 locale (shells started by launchd or other tools have none).
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

MOBILE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$MOBILE/build-testflight"
UPLOAD=0
[ "${1:-}" = "--upload" ] && UPLOAD=1

export DRESSIT_BUNDLE_ID="${DRESSIT_BUNDLE_ID:-com.alejandronewport.dressit}"
TEAM_ID="${DRESSIT_TEAM_ID:-SM3MGV3PY8}"
export EXPO_PUBLIC_API_URL="${EXPO_PUBLIC_API_URL:-https://dressit-api-staging.anewportd.workers.dev}"
export EXPO_PUBLIC_APP_ENV="${EXPO_PUBLIC_APP_ENV:-production}"
# yyDDDHHMM: grows with every build and fits Android's versionCode limit too.
export DRESSIT_BUILD_NUMBER="${DRESSIT_BUILD_NUMBER:-$(date -u +%y%j%H%M | sed 's/^0*//')}"
export NODE_ENV=production
# Simulator-only shortcuts must never reach a store build. Expo loads apps/mobile/.env* itself after this
# script, filling any variable the shell does not define: refuse to build while one of them sets them.
export EXPO_PUBLIC_DEV_EMAIL= EXPO_PUBLIC_DEV_PASSWORD=
for f in "$(dirname "$0")"/../.env*; do
  [ -f "$f" ] && [ "$(basename "$f")" != ".env.example" ] || continue
  if grep -qE '^[[:space:]]*EXPO_PUBLIC_DEV_(EMAIL|PASSWORD)=[^[:space:]]' "$f"; then
    echo "$(basename "$f") define EXPO_PUBLIC_DEV_*: quítalo antes de una build para TestFlight." >&2
    exit 1
  fi
done

if [[ "$EXPO_PUBLIC_API_URL" != https://* ]]; then
  echo "EXPO_PUBLIC_API_URL debe ser https://" >&2
  exit 1
fi
# The privacy and terms links (Apple 3.1.2, 5.1.1) need the website's address in the build.
if [ -z "${EXPO_PUBLIC_SITE_URL:-}" ] && ! grep -qsE '^[[:space:]]*EXPO_PUBLIC_SITE_URL=https://' "$(dirname "$0")"/../.env*; then
  echo "AVISO: sin EXPO_PUBLIC_SITE_URL la app no enlaza la privacidad ni las condiciones. Vale para TestFlight; no envíes esta build a revisión." >&2
fi
echo "Bundle id: $DRESSIT_BUNDLE_ID · equipo $TEAM_ID · build $DRESSIT_BUILD_NUMBER"
echo "API: $EXPO_PUBLIC_API_URL · entorno $EXPO_PUBLIC_APP_ENV"

cd "$MOBILE"
BACKUP=""
if [ -d ios ]; then
  BACKUP="$MOBILE/.ios-dev.$$"
  mv ios "$BACKUP"
fi
restore() {
  rm -rf "$MOBILE/ios"
  [ -n "$BACKUP" ] && [ -d "$BACKUP" ] && mv "$BACKUP" "$MOBILE/ios"
}
trap restore EXIT

# Store build: no development-only network settings in Info.plist (app.config.ts). CocoaPods needs UTF-8.
export DRESSIT_STORE_BUILD=1 LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
npx expo prebuild --platform ios --no-install >/dev/null
(cd ios && pod install >/dev/null)

rm -rf "$OUT" && mkdir -p "$OUT"
xcodebuild -workspace ios/DressIt.xcworkspace -scheme DressIt -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$OUT/DressIt.xcarchive" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic \
  archive | tee "$OUT/archive.log" | grep -E '^(\*\*|error:|.*: error:)' || true
[ -d "$OUT/DressIt.xcarchive" ] || { echo "Falló el archivo; mira $OUT/archive.log" >&2; exit 1; }
# Nothing for development may reach a store build (app.config.ts removes these keys).
if plutil -p "$OUT/DressIt.xcarchive/Products/Applications/DressIt.app/Info.plist" | grep -E 'NSLocalNetworkUsageDescription|NSBonjourServices' >&2; then
  echo "La app declara permisos de red local de desarrollo: no se exporta." >&2
  exit 1
fi

destination=export
[ "$UPLOAD" = 1 ] && destination=upload
cat > "$OUT/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>${destination}</string>
  <key>teamID</key><string>${TEAM_ID}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>testFlightInternalTestingOnly</key><false/>
</dict>
</plist>
PLIST
xcodebuild -exportArchive -archivePath "$OUT/DressIt.xcarchive" -exportPath "$OUT" \
  -exportOptionsPlist "$OUT/ExportOptions.plist" -allowProvisioningUpdates | tee "$OUT/export.log" | grep -E '^(\*\*|error:)|Upload' || true
grep -q 'EXPORT SUCCEEDED' "$OUT/export.log" || { echo "Falló la exportación; mira $OUT/export.log" >&2; exit 1; }
if [ "$UPLOAD" = 1 ]; then
  echo "Subido a App Store Connect (build $DRESSIT_BUILD_NUMBER). Aparecerá en TestFlight tras el procesado (5-30 min)."
else
  ls -la "$OUT"/*.ipa
fi
