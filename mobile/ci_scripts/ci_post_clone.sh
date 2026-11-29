#!/bin/bash
# Xcode Cloud's TestFlight builds of main build ../TinfoilKit.xcworkspace, which holds the iOS project and its pods, and
# run this once they've cloned the repo. Both sit beside ios/, not in it, as prebuild clears an ios/ without a project.
# The project comes from app.json, as in CI (mobile.yml), and each upload takes Xcode Cloud's build number, since
# TestFlight takes each number once. Apple signs the build with a key it keeps, so the repo stays free of secrets.
set -euo pipefail
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
brew install --quiet node@22 cocoapods
node="$(brew --prefix node@22)/bin"
export PATH="$node:$PATH"

cd "$CI_PRIMARY_REPOSITORY_PATH/mobile"
npm ci --ignore-scripts
npx expo prebuild --platform ios --no-install
# Xcode's step that bundles the JavaScript reads Node's place here, as it isn't on the PATH Xcode builds with
echo "export NODE_BINARY=$node/node" > ios/.xcode.env.local
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $CI_BUILD_NUMBER" ios/TinfoilKit/Info.plist
cd ios && pod install
