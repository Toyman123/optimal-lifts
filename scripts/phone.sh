#!/bin/bash
# Puts Optimal Lifts on your iPhone. Run it, plug the phone in, and leave it unlocked.
set -euo pipefail
cd "$(dirname "$0")/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
APP_ID=com.troygoetz.optimallifts
WORK=ios/.phone
mkdir -p "$WORK"
stop() { echo; echo "Stopped: $1"; exit 1; }

[ -d "$DEVELOPER_DIR" ] || stop "Xcode isn't installed. Get it from the App Store, open it once, then run this again."
TEAM="${APPLE_TEAM_ID:-$(security find-certificate -c 'Apple Development' -p 2>/dev/null | openssl x509 -noout -subject -nameopt multiline 2>/dev/null | awk -F'= ' '/organizationalUnitName/{print $2; exit}')}"
[ -n "$TEAM" ] || stop "No Apple signing certificate. In Xcode, open Settings, then Accounts, and sign in with your Apple ID."

echo "1 of 3  Building the app"
npm run build >"$WORK/web.log" 2>&1 || { tail -20 "$WORK/web.log"; stop "The web build failed."; }
npx cap sync ios >"$WORK/sync.log" 2>&1 || { tail -20 "$WORK/sync.log"; stop "Copying the app into the iPhone project failed."; }
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath "$WORK/build" -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" build >"$WORK/xcode.log" 2>&1 ||
  { grep -E "error:" "$WORK/xcode.log" | sort -u | head; stop "Xcode couldn't build it. Full log: $PWD/$WORK/xcode.log"; }
[ "${1:-}" = build ] && { echo "Built and signed."; exit 0; }

echo "2 of 3  Looking for your iPhone. Plug it in and unlock it."
find_phone() {
  xcrun devicectl list devices --json-output "$WORK/devices.json" >/dev/null 2>&1 || return 1
  node -e '
    const { result } = JSON.parse(require("fs").readFileSync(process.argv[1]))
    const phone = result.devices.find(d => d.hardwareProperties?.platform === "iOS" && d.hardwareProperties?.reality !== "simulated" && d.connectionProperties?.transportType === "wired")
    if (!phone) process.exit(1)
    console.log(phone.identifier)' "$WORK/devices.json"
}
for _ in $(seq 1 200); do PHONE=$(find_phone) && break; sleep 3; done
[ -n "${PHONE:-}" ] || stop "No iPhone was plugged in after 10 minutes. If it is plugged in, unlock it and tap Trust."

echo "3 of 3  Installing"
xcrun devicectl device install app --device "$PHONE" "$WORK/build/Build/Products/Release-iphoneos/App.app" >"$WORK/install.log" 2>&1 || {
  tail -5 "$WORK/install.log"
  stop "The iPhone refused it. Turn on Settings > Privacy & Security > Developer Mode, restart the phone, and run this again."
}
xcrun devicectl device process launch --device "$PHONE" "$APP_ID" >/dev/null 2>&1 && echo "Done. Optimal Lifts is open on your iPhone." ||
  echo "Installed. If it won't open, unlock the phone, or trust your Apple ID in Settings > General > VPN & Device Management."
