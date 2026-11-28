#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT_DIR/lavalink"
BUILD="$DIR/quality-build"
SABR_REV="02f536d9ac05b4bb0f91dedc19f964f30fc18559"
TV_FIX_REV="b33460b38ad13b5cd07da75e46444397cf0ea2df"
PLUGIN="$DIR/plugins/youtube-plugin-$SABR_REV.jar"
BUILD_KEY="$SABR_REV:$TV_FIX_REV:$(sha256sum "$DIR/Lavalink.jar" "$ROOT_DIR/scripts/BuildYouTubePlugin.java" | cut -d ' ' -f 1 | tr '\n' ':')"
mkdir -p "$BUILD" "$DIR/plugins"
if [[ -s "$PLUGIN" && -s "$BUILD/installed.sha256" && -d "$BUILD/BOOT-INF/lib" ]] \
  && [[ "$(cat "$BUILD/version" 2>/dev/null || true)" == "$BUILD_KEY" ]] \
  && sha256sum --status -c "$BUILD/installed.sha256"; then
  echo "Pinned high-quality YouTube plugin already installed"
  exit 0
fi
curl --fail --location --retry 3 \
  "https://maven.lavalink.dev/snapshots/dev/lavalink/youtube/youtube-plugin/$SABR_REV/youtube-plugin-$SABR_REV.jar" \
  -o "$BUILD/youtube-base.jar"
curl --fail --location --retry 3 \
  "https://raw.githubusercontent.com/lavalink-devs/youtube-source/$TV_FIX_REV/common/src/main/java/dev/lavalink/youtube/clients/Tv.java" \
  -o "$BUILD/Tv.java"
unzip -q -o "$DIR/Lavalink.jar" 'BOOT-INF/lib/*' -d "$BUILD"
java -Xmx256M "$ROOT_DIR/scripts/BuildYouTubePlugin.java" "$BUILD" "$PLUGIN.tmp"
mv "$PLUGIN.tmp" "$PLUGIN"
sha256sum "$PLUGIN" > "$BUILD/installed.sha256"
printf '%s\n' "$BUILD_KEY" > "$BUILD/version"
