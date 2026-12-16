#!/bin/bash
set -euo pipefail
version=$(node -p "require('./package.json').version")
out="Release/$version"
mkdir -p "$out"
ditto src-tauri/target/universal-apple-darwin/release/bundle/macos/DarkBurn.app "$out/DarkBurn.app"
mkdir -p "$out/DarkBurn.app/Contents/Resources"
cp artifacts/ThirdParty.txt "$out/DarkBurn.app/Contents/Resources/"
codesign -fs - "$out/DarkBurn.app"
codesign --verify --deep --strict "$out/DarkBurn.app"
archs=$(lipo -archs "$out/DarkBurn.app/Contents/MacOS/darkburn")
[[ $archs == *x86_64* && $archs == *arm64* ]]
ditto -c -k --keepParent "$out/DarkBurn.app" "$out/DarkBurn-macOS-Universal.zip"
COPYFILE_DISABLE=1 tar -C "$out" -czf "$out/DarkBurn.app.tar.gz" DarkBurn.app
