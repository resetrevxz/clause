#!/usr/bin/env sh
set -eu

HOST_NAME="com.clause.opencode"
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
LOCAL_MANIFEST="$SCRIPT_DIR/$HOST_NAME.json"
OS_NAME=$(uname -s)
REMOVED=0

remove_manifest_file() {
  target_file="$1"
  label="$2"
  if [ -f "$target_file" ]; then
    rm -f "$target_file"
    printf '%s\n' "Removed [$label]: $target_file"
    REMOVED=$((REMOVED + 1))
  fi
}

case "$OS_NAME" in
  Darwin)
    APP_SUPPORT="$HOME/Library/Application Support"
    remove_manifest_file "$APP_SUPPORT/Google/Chrome/NativeMessagingHosts/$HOST_NAME.json" "Chrome"
    remove_manifest_file "$APP_SUPPORT/Chromium/NativeMessagingHosts/$HOST_NAME.json" "Chromium"
    remove_manifest_file "$APP_SUPPORT/BraveSoftware/Brave-Browser/NativeMessagingHosts/$HOST_NAME.json" "Brave"
    remove_manifest_file "$APP_SUPPORT/Microsoft Edge/NativeMessagingHosts/$HOST_NAME.json" "Edge"
    ;;
  Linux)
    CFG="${XDG_CONFIG_HOME:-$HOME/.config}"
    remove_manifest_file "$CFG/google-chrome/NativeMessagingHosts/$HOST_NAME.json" "Chrome"
    remove_manifest_file "$CFG/chromium/NativeMessagingHosts/$HOST_NAME.json" "Chromium"
    remove_manifest_file "$CFG/BraveSoftware/Brave-Browser/NativeMessagingHosts/$HOST_NAME.json" "Brave"
    remove_manifest_file "$CFG/microsoft-edge/NativeMessagingHosts/$HOST_NAME.json" "Edge"
    ;;
  *)
    printf '%s\n' "Error: Unsupported OS '$OS_NAME'. On Windows, use uninstall-host.ps1." >&2
    exit 1
    ;;
esac

remove_manifest_file "$LOCAL_MANIFEST" "local"

if [ "$REMOVED" -eq 0 ]; then
  printf '%s\n' "No $HOST_NAME manifests found."
else
  printf '%s\n' "Clause OpenCode native bridge uninstalled cleanly ($REMOVED file(s) removed)."
fi
