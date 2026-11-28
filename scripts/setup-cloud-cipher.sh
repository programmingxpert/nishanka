#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT_DIR/lavalink"
DENO_VERSION="v2.9.8"
CIPHER_REV="91d55a24fafd83fa85f72dfe6914626b05f799f6"
EJS_REV="c47fb1b54215afa4f6a3d557ad65bb724022f6ba"
mkdir -p "$DIR/bin"
if [[ ! -x "$DIR/bin/deno" ]]; then
  curl --fail --location --retry 3 "https://github.com/denoland/deno/releases/download/$DENO_VERSION/deno-x86_64-unknown-linux-gnu.zip" -o "$DIR/bin/deno.zip"
  unzip -o "$DIR/bin/deno.zip" -d "$DIR/bin"
  chmod 755 "$DIR/bin/deno"
fi
if [[ ! -d "$DIR/cipher/.git" ]]; then
  git clone https://github.com/kikkia/yt-cipher.git "$DIR/cipher"
fi
git -C "$DIR/cipher" fetch origin "$CIPHER_REV"
git -C "$DIR/cipher" checkout --detach "$CIPHER_REV"
if [[ ! -d "$DIR/cipher/ejs/.git" ]]; then
  git clone https://github.com/yt-dlp/ejs.git "$DIR/cipher/ejs"
fi
if [[ ! -f "$DIR/cipher/.nishanka-patched" ]]; then
  git -C "$DIR/cipher/ejs" checkout --detach "$EJS_REV"
  (cd "$DIR/cipher" && "$DIR/bin/deno" run --allow-read --allow-write scripts/patch-ejs.ts)
  touch "$DIR/cipher/.nishanka-patched"
fi
# Isolate Deno from the parent bot's package.json/node_modules.
(cd "$DIR/cipher" && DENO_NO_PACKAGE_JSON=1 "$DIR/bin/deno" cache --no-config --node-modules-dir=none server.ts worker.ts)
CIPHER_ENV="$DIR/cipher.env" node <<'NODE'
const fs = require('fs');
const target = process.env.CIPHER_ENV;
if (!fs.existsSync(target)) {
  const secret = require('crypto').randomBytes(32).toString('hex');
  fs.writeFileSync(target, `CIPHER_PASSWORD=${secret}\nAPI_TOKEN=${secret}\n`, { mode: 0o600 });
}
fs.chmodSync(target, 0o600);
NODE
sudo cp "$DIR/nishanka-cipher.service" /etc/systemd/system/nishanka-cipher.service
sudo systemctl daemon-reload
sudo systemctl enable nishanka-cipher >/dev/null
sudo systemctl restart nishanka-cipher
for _ in $(seq 1 30); do
  if curl --silent --fail http://127.0.0.1:8001/ >/dev/null; then
    echo "Private cloud stream resolver ready"
    exit 0
  fi
  sleep 2
done
echo "Private cloud stream resolver did not become ready" >&2
exit 1
