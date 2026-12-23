#!/usr/bin/env sh
set -eu

HOST_NAME="com.clause.opencode"
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
HOST_SCRIPT="$SCRIPT_DIR/clause-opencode-host.mjs"
LOCAL_MANIFEST="$SCRIPT_DIR/$HOST_NAME.json"

if [ ! -f "$HOST_SCRIPT" ]; then
  printf '%s\n' "Error: Could not find $HOST_SCRIPT" >&2
  exit 1
fi

NODE_BIN=$(command -v node || true)
if [ -z "$NODE_BIN" ]; then
  printf '%s\n' "Error: Node.js was not found on PATH." >&2
  exit 1
fi

EXT_ID="${1:-}"
if [ -z "$EXT_ID" ]; then
  printf '%s\n' "Open chrome://extensions, enable Developer Mode, and copy your Clause 32-letter Extension ID."
  printf '%s' "Paste your Clause Chrome Extension ID: "
  IFS= read -r EXT_ID
fi

EXT_ID=$(printf '%s' "$EXT_ID" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
case "$EXT_ID" in
  [a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p][a-p])
    ;;
  *)
    printf '%s\n' "Error: Invalid Chrome Extension ID '$EXT_ID'. Expected 32 lowercase letters (a-p)." >&2
    exit 1
    ;;
esac

chmod +x "$HOST_SCRIPT"

"$NODE_BIN" -e '
const fs = require("node:fs");
const [outPath, hostName, hostScript, extId] = process.argv.slice(1);
const manifest = {
  name: hostName,
  description: "Clause on-demand OpenCode CLI bridge (0 MB idle RAM)",
  path: hostScript,
  type: "stdio",
  allowed_origins: [`chrome-extension://${extId}/`]
};
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
' "$LOCAL_MANIFEST" "$HOST_NAME" "$HOST_SCRIPT" "$EXT_ID"

OS_NAME=$(uname -s)
REGISTERED=0

install_manifest_dir() {
  parent_dir="$1"
  target_dir="$2"
  browser_label="$3"
  if [ -d "$parent_dir" ]; then
    mkdir -p "$target_dir"
    cp "$LOCAL_MANIFEST" "$target_dir/$HOST_NAME.json"
    printf '%s\n' "  [$browser_label] $target_dir/$HOST_NAME.json"
    REGISTERED=$((REGISTERED + 1))
  fi
}

printf '%s\n' "Registering Native Messaging Host (no sudo required):"

case "$OS_NAME" in
  Darwin)
    APP_SUPPORT="$HOME/Library/Application Support"
    install_manifest_dir "$APP_SUPPORT/Google/Chrome" "$APP_SUPPORT/Google/Chrome/NativeMessagingHosts" "Chrome"
    install_manifest_dir "$APP_SUPPORT/Chromium" "$APP_SUPPORT/Chromium/NativeMessagingHosts" "Chromium"
    install_manifest_dir "$APP_SUPPORT/BraveSoftware/Brave-Browser" "$APP_SUPPORT/BraveSoftware/Brave-Browser/NativeMessagingHosts" "Brave"
    install_manifest_dir "$APP_SUPPORT/Microsoft Edge" "$APP_SUPPORT/Microsoft Edge/NativeMessagingHosts" "Edge"
    if [ "$REGISTERED" -eq 0 ]; then
      TARGET="$APP_SUPPORT/Google/Chrome/NativeMessagingHosts"
      mkdir -p "$TARGET"
      cp "$LOCAL_MANIFEST" "$TARGET/$HOST_NAME.json"
      printf '%s\n' "  [Chrome (default)] $TARGET/$HOST_NAME.json"
      REGISTERED=1
    fi
    ;;
  Linux)
    CFG="${XDG_CONFIG_HOME:-$HOME/.config}"
    install_manifest_dir "$CFG/google-chrome" "$CFG/google-chrome/NativeMessagingHosts" "Chrome"
    install_manifest_dir "$CFG/chromium" "$CFG/chromium/NativeMessagingHosts" "Chromium"
    install_manifest_dir "$CFG/BraveSoftware/Brave-Browser" "$CFG/BraveSoftware/Brave-Browser/NativeMessagingHosts" "Brave"
    install_manifest_dir "$CFG/microsoft-edge" "$CFG/microsoft-edge/NativeMessagingHosts" "Edge"
    if [ "$REGISTERED" -eq 0 ]; then
      TARGET="$CFG/google-chrome/NativeMessagingHosts"
      mkdir -p "$TARGET"
      cp "$LOCAL_MANIFEST" "$TARGET/$HOST_NAME.json"
      printf '%s\n' "  [Chrome (default)] $TARGET/$HOST_NAME.json"
      REGISTERED=1
    fi
    ;;
  *)
    printf '%s\n' "Error: Unsupported OS '$OS_NAME'. On Windows, use install-host.ps1." >&2
    exit 1
    ;;
esac

printf '%s\n' "  Origin: chrome-extension://$EXT_ID/"
printf '%s\n' "Running self-test (ping)..."

"$NODE_BIN" --input-type=module -e '
import { spawn } from "node:child_process";
const child = spawn(process.execPath, [process.argv[1]], { stdio: ["pipe", "pipe", "pipe"] });
const msg = Buffer.from(JSON.stringify({ action: "ping" }), "utf8");
const hdr = Buffer.alloc(4);
hdr.writeUInt32LE(msg.length, 0);
const chunks = [];
child.stdout.on("data", (d) => chunks.push(d));
child.on("error", (err) => { console.error(err.message); process.exit(1); });
child.on("close", () => {
  const buf = Buffer.concat(chunks);
  if (buf.length < 4) { console.error("No response from host"); process.exit(1); }
  const len = buf.readUInt32LE(0);
  const res = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : 1);
});
child.stdin.write(Buffer.concat([hdr, msg]));
child.stdin.end();
' "$HOST_SCRIPT"

printf '%s\n' "Self-test PASSED. Open Clause in your browser and click 'Re-check' in Settings."
