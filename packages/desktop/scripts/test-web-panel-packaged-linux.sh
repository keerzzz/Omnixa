#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 2 ]]; then
  echo 'Usage: bash scripts/test-web-panel-packaged-linux.sh LINUX_UNPACKED NEW_RESULTS_DIRECTORY' >&2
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

# Source and host identity are computed on the host: the sandbox does not mount the source tree.
node "$package/scripts/web-panel-packaged-source-identity.cjs" "$root" "$results/host-source-identity.json"
if [[ ! -s "$results/host-source-identity.json" ]]; then
  echo 'Source identity was not written' >&2
  exit 67
fi
if [[ "$(realpath "$build_receipt")" != "$(realpath "$results/build-receipt.json" 2>/dev/null || echo /nonexistent)" ]]; then
  cp -- "$build_receipt" "$results/build-receipt.json"
fi
cat > "$results/host-environment.json" <<EOF
{
  "runner": "bwrap",
  "wrapper": "packages/desktop/scripts/test-web-panel-packaged-linux.sh",
  "workspace": "$root",
  "candidate": "$candidate",
  "bwrap": {
    "available": true,
    "note": "Journey executed inside bwrap user/mount/net/pid/ipc/uts namespaces with a cleared environment and private profile."
  },
  "osSandbox": {
    "enabled": $os_sandbox_enabled,
    "note": "The wrapper isolates the journey; Electron OS sandbox depends on chrome-sandbox and is only disabled when OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV=1 is passed explicitly."
  }
}
EOF

sandbox_env=()
if [[ "${OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV:-}" == "1" ]]; then
  sandbox_env+=(--setenv OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV 1)
fi

exec bwrap --die-with-parent --new-session --unshare-user --unshare-net --unshare-pid --unshare-ipc --unshare-uts \
  --ro-bind /usr /usr --ro-bind "$(realpath "$(command -v node)")" /opt/node \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --ro-bind /sys /sys --dev /dev --proc /proc \
  --tmpfs /tmp --tmpfs /run --tmpfs /profile --dir /profile/home --dir /profile/runtime \
  --ro-bind "$root/node_modules" /workspace/node_modules \
  --ro-bind "$root/packages/app/package.json" /workspace/packages/app/package.json \
  --ro-bind "$root/packages/app/node_modules" /workspace/packages/app/node_modules \
  --ro-bind "$root/packages/desktop/package.json" /workspace/packages/desktop/package.json \
  --ro-bind "$candidate" /candidate --ro-bind "$package/scripts/web-panel-packaged-linux.cjs" /journey.cjs \
  --ro-bind "$package/scripts/web-panel-packaged-identity.cjs" /workspace/packages/desktop/scripts/web-panel-packaged-identity.cjs \
  --ro-bind "$package/node_modules" /workspace/packages/desktop/node_modules \
  --bind "$results" /results --chdir /profile/home \
  --clearenv --setenv HOME /profile/home --setenv XDG_RUNTIME_DIR /profile/runtime \
  --setenv XDG_CONFIG_HOME /profile/config --setenv XDG_DATA_HOME /profile/data \
  --setenv XDG_STATE_HOME /profile/state --setenv XDG_CACHE_HOME /profile/cache \
  --setenv SHELL /bin/sh --setenv LANG C.UTF-8 --setenv PATH /usr/bin:/bin --setenv OMNIXA_DISABLE_AUTOUPDATE true \
  --setenv OMNIXA_WEBPANEL_WORKSPACE /workspace --setenv OMNIXA_WEBPANEL_CANDIDATE /candidate \
  --setenv OMNIXA_WEBPANEL_RESULTS /results --setenv OMNIXA_WEBPANEL_PROFILE /profile --setenv OMNIXA_WEBPANEL_TMP /tmp \
  --setenv OMNIXA_WEBPANEL_SOURCE_IDENTITY /results/host-source-identity.json \
  --setenv OMNIXA_WEBPANEL_BUILD_RECEIPT /results/build-receipt.json \
  --setenv OMNIXA_WEBPANEL_HOST_ENVIRONMENT /results/host-environment.json \
  --setenv OMNIXA_WEBPANEL_RUNNER bwrap \
  "${sandbox_env[@]}" \
  -- /bin/sh -ec 'chmod 700 /profile/runtime; exec /usr/bin/timeout 300s /usr/bin/xvfb-run -a /opt/node /journey.cjs'
