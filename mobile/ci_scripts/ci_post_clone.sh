#!/bin/bash
# Xcode Cloud's TestFlight builds of main build ../TinfoilKit.xcworkspace, which holds the iOS project and its pods, and
# run this once they've cloned the repo. Both sit beside ios/, not in it, as prebuild clears an ios/ without a project.
# The project comes from app.json, as in CI (mobile.yml), with the Node in .nvmrc, and each upload takes Xcode Cloud's
# build number, since TestFlight takes each number once. Apple signs the build with a key it keeps, so the repo stays
# free of secrets.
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
[ -x "$node" ] || { echo "nvm didn't install the Node in .nvmrc" >&2; exit 1; }
PATH="$(dirname "$node"):$PATH"

cd mobile
npm ci --ignore-scripts
npx expo prebuild --platform ios --no-install
# Xcode's step that bundles the JavaScript reads Node's place here, as it isn't on the PATH Xcode builds with
echo "export NODE_BINARY=$node" > ios/.xcode.env.local
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $CI_BUILD_NUMBER" ios/TinfoilKit/Info.plist
cd ios && pod install
