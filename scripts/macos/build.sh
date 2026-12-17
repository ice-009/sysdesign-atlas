#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
repo="$PWD"
output="$repo/dist/macos"
staging="$(mktemp -d "${TMPDIR:-/tmp}/atlas-macos.XXXXXXXX")"
trap 'rm -rf "$staging"' EXIT

version="$(node -p 'require("./package.json").version')"
app_name="SysDesign Atlas"
app="$staging/image/$app_name.app"
contents="$app/Contents"
resources="$contents/Resources"
mkdir -p "$contents/MacOS" "$resources" "$output"

node scripts/ipad/build.mjs --out "$resources/Atlas"

iconset="$staging/Atlas.iconset"
mkdir "$iconset"
for size in 16 32 128 256; do
  sips -z "$size" "$size" ipad/icons/icon-512.png --out "$iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" ipad/icons/icon-512.png --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
cp ipad/icons/icon-512.png "$iconset/icon_512x512.png"
iconutil -c icns "$iconset" -o "$resources/Atlas.icns"

cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>app.sysdesignatlas.mac</string>
  <key>CFBundleName</key><string>SysDesign Atlas</string>
  <key>CFBundleDisplayName</key><string>SysDesign Atlas</string>
  <key>CFBundleExecutable</key><string>SysDesignAtlas</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>Atlas</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHumanReadableCopyright</key><string>SysDesign Atlas</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

sdk="$(xcrun --sdk macosx --show-sdk-path)"
for architecture in arm64 x86_64; do
  xcrun --sdk macosx swiftc -O -sdk "$sdk" -target "$architecture-apple-macosx13.0" \
    macos/*.swift -o "$staging/SysDesignAtlas-$architecture"
done
lipo -create "$staging"/SysDesignAtlas-* -output "$contents/MacOS/SysDesignAtlas"
codesign --force --sign - "$app"
codesign --verify --strict "$app"

ln -s /Applications "$staging/image/Applications"
hdiutil create -quiet -ov -format UDZO -volname "$app_name" \
  -srcfolder "$staging/image" "$output/$app_name.dmg"
rm -rf "$output/$app_name.app"
ditto "$app" "$output/$app_name.app"
printf 'macOS app and disk image in %s\n' "$output"
