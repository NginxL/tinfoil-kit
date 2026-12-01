#!/bin/bash
# Xcode Cloud's TestFlight builds of main build ../TinfoilKit.xcworkspace, which holds the iOS project and its pods, and
# run this once they've cloned the repo. Both sit beside ios/, not in it, as prebuild clears an ios/ without a project.
# The project comes from app.json, as in CI (mobile.yml), with the Node in .nvmrc, and each upload takes Xcode Cloud's
# build number, since TestFlight takes each number once. Apple signs the build with a key it keeps, and Xcode Cloud keeps
# Sentry's token, so the repo stays free of secrets.
set -euo pipefail
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
brew install --quiet nvm cocoapods

cd "$CI_PRIMARY_REPOSITORY_PATH"
# nvm isn't written for set -euo pipefail
set +eu +o pipefail
export NVM_DIR="$HOME/.nvm"
mkdir -p "$NVM_DIR"
# shellcheck source=/dev/null
. "$(brew --prefix nvm)/nvm.sh"
nvm install
node=$(nvm which current)
set -eu -o pipefail
[ -x "$node" ] || {
  echo "nvm didn't install the Node in .nvmrc" >&2
  exit 1
}
PATH="$(dirname "$node"):$PATH"

cd mobile
npm ci --ignore-scripts
npx expo prebuild --platform ios --no-install
# Xcode's step that bundles the JavaScript reads Node's place here, as it isn't on the PATH Xcode builds with. Sentry's
# step that sends the symbols looks for its script with Node before it reads this file, so the project names it there.
echo "export NODE_BINARY=$node" > ios/.xcode.env.local
pbxproj=ios/TinfoilKit.xcodeproj/project.pbxproj
sed -i.bak "s|\${NODE_BINARY:-node}|$node|" "$pbxproj"
rm "$pbxproj.bak"
# Crash reports name the app's code once the build has sent Sentry its symbols and source maps, with the token kept as a
# secret in this workflow's settings (SENTRY_AUTH_TOKEN). It goes in sentry.properties, not .xcode.env.local, whose
# lines the upload step prints, on a line of its own: the file Expo writes ends in a comment with no newline. Without it
# the build goes on and sends nothing, and a failed upload doesn't stop it.
echo "export SENTRY_ALLOW_FAILURE=true" >> ios/.xcode.env.local
if [ -n "${SENTRY_AUTH_TOKEN:-}" ]; then
  printf '\nauth.token=%s\n' "$SENTRY_AUTH_TOKEN" >> ios/sentry.properties
else
  echo "No SENTRY_AUTH_TOKEN in this workflow's environment, so the build sends Sentry nothing"
  echo "export SENTRY_DISABLE_AUTO_UPLOAD=true" >> ios/.xcode.env.local
fi
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $CI_BUILD_NUMBER" ios/TinfoilKit/Info.plist
(cd ios && pod install)
# Xcode Cloud's own step that fetches the Swift packages, MapLibre Native from GitHub's downloads, tries once, and such a
# download now and then fails for a moment (build 9 got a 618 for MapLibre's). Fetched here first, where it can try
# again, they're in place when that step looks: in the build's derived data and Swift's own cache.
for wait in 30 60 120 0; do
  xcodebuild -resolvePackageDependencies -workspace TinfoilKit.xcworkspace -scheme TinfoilKit \
    -derivedDataPath "${CI_DERIVED_DATA_PATH:-/Volumes/workspace/DerivedData}" -disableAutomaticPackageResolution && break
  [ "$wait" = 0 ] && echo "The Swift packages couldn't be fetched: Xcode Cloud's own step tries once more" && break
  echo "Fetching the Swift packages failed: trying again in $wait seconds"
  sleep "$wait"
done
