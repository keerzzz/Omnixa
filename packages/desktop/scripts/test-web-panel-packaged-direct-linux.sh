#!/usr/bin/env bash
set -euo pipefail
# Direct fallback when the host kernel/AppArmor refuses bwrap user namespaces. It still isolates
# HOME/XDG/userData and runs the same journey; it is not an OS-sandbox or bwrap-equivalent result.
if [[ $# != 2 ]]; then
  echo 'Usage: bash scripts/test-web-panel-packaged-direct-linux.sh LINUX_UNPACKED NEW_RESULTS_DIRECTORY' >&2
  exit 64
fi
package=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$package/../.." && pwd)
if [[ "$PWD" != "$root/packages/desktop" ]]; then
  echo 'Run from packages/desktop' >&2
  exit 64
fi
candidate=$(realpath "$1")
if [[ ! -x "$candidate/ai.omnixa.desktop.dev" || ! -s "$candidate/resources/app.asar" || ! -x "$candidate/resources/omnixa-cli" ]]; then
  echo 'Expected the packaged dev-channel Linux candidate and bundled CLI' >&2
  exit 65
fi
pilot_mode=${OMNIXA_WEBPANEL_PILOT:-0}
if [[ "$pilot_mode" != "0" && "$pilot_mode" != "1" ]]; then
  echo 'OMNIXA_WEBPANEL_PILOT must be 0 or 1' >&2
  exit 64
fi
if [[ "$pilot_mode" == "1" || -v OMNIXA_PACKAGE_PILOT ]]; then
  echo 'The package pilot requires the bwrap wrapper; the direct fallback is not pilot evidence' >&2
  exit 69
fi
mkdir -- "$2"
results=$(realpath "$2")
if [[ "${OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV:-}" == "1" ]]; then
  os_sandbox_enabled=false
else
  os_sandbox_enabled=true
fi
build_receipt=${OMNIXA_WEBPANEL_BUILD_RECEIPT:-}
if [[ -z "$build_receipt" || ! -s "$build_receipt" ]]; then
  echo 'OMNIXA_WEBPANEL_BUILD_RECEIPT must point to the build-receipt.json produced by build-web-panel-packaged-linux.cjs' >&2
  exit 66
fi
build_receipt=$(realpath "$build_receipt")

node_bin=$(command -v node)
profile=$(mktemp -d /tmp/omnixa-webpanel-profile-XXXXXX)
mkdir -p "$profile/home" "$profile/runtime" "$profile/config" "$profile/data" "$profile/state" "$profile/cache" "$profile/tmp"
chmod 700 "$profile/runtime"
cleanup() {
  rm -rf "$profile"
}
trap cleanup EXIT

node "$package/scripts/web-panel-packaged-source-identity.cjs" "$root" "$results/host-source-identity.json"
if [[ ! -s "$results/host-source-identity.json" ]]; then
  echo 'Source identity was not written' >&2
  exit 67
fi
cat > "$results/host-environment.json" <<EOF
{
  "runner": "direct",
  "wrapper": "packages/desktop/scripts/test-web-panel-packaged-direct-linux.sh",
  "workspace": "$root",
  "candidate": "$candidate",
  "profile": "$profile",
  "bwrap": {
    "available": false,
    "note": "bwrap user namespaces were unavailable on this host (AppArmor restriction); this run used the direct fallback with isolated HOME/XDG/userData, not bwrap."
  },
  "pilot": { "requested": false, "fixtureDigest": "" },
  "osSandbox": {
    "enabled": $os_sandbox_enabled,
    "note": "Electron OS sandbox depends on chrome-sandbox; --no-sandbox is only passed when OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV=1 is set explicitly."
  }
}
EOF

set +e
env -u ELECTRON_RUN_AS_NODE -u LANGUAGE \
  -u OMNIXA_WEBPANEL_PILOT -u OMNIXA_PACKAGE_PILOT_SHA256 -u OMNIXA_PACKAGE_COMPOSER_SHA256 \
  HOME="$profile/home" \
  XDG_RUNTIME_DIR="$profile/runtime" \
  XDG_CONFIG_HOME="$profile/config" \
  XDG_DATA_HOME="$profile/data" \
  XDG_STATE_HOME="$profile/state" \
  XDG_CACHE_HOME="$profile/cache" \
  TMPDIR="$profile/tmp" \
  LANG=C.UTF-8 \
  LC_ALL=C.UTF-8 \
  OMNIXA_DISABLE_AUTOUPDATE=true \
  OMNIXA_WEBPANEL_WORKSPACE="$root" \
  OMNIXA_WEBPANEL_CANDIDATE="$candidate" \
  OMNIXA_WEBPANEL_RESULTS="$results" \
  OMNIXA_WEBPANEL_PROFILE="$profile" \
  OMNIXA_WEBPANEL_TMP="$profile/tmp" \
  OMNIXA_WEBPANEL_SOURCE_IDENTITY="$results/host-source-identity.json" \
  OMNIXA_WEBPANEL_BUILD_RECEIPT="$build_receipt" \
  OMNIXA_WEBPANEL_HOST_ENVIRONMENT="$results/host-environment.json" \
  OMNIXA_WEBPANEL_RUNNER=direct \
  OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV="${OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV:-}" \
  timeout 300s xvfb-run -a "$node_bin" "$package/scripts/web-panel-packaged-linux.cjs"
code=$?
set -e
echo "journey-exit=$code"
exit $code
