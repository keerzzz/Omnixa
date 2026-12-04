#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 2 ]]; then
  echo 'Usage: bash scripts/test-extension-preview-linux.sh LINUX_UNPACKED NEW_RESULTS_DIRECTORY' >&2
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
exec bwrap --die-with-parent --new-session --unshare-user --unshare-net --unshare-pid --unshare-ipc --unshare-uts \
  --ro-bind /usr /usr --ro-bind "$(realpath "$(command -v node)")" /opt/node \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --ro-bind /sys /sys --dev /dev --proc /proc \
  --tmpfs /tmp --tmpfs /run --tmpfs /profile --dir /profile/home --dir /profile/runtime \
  --ro-bind "$root/node_modules" /workspace/node_modules \
  --ro-bind "$root/packages/app/node_modules" /workspace/packages/app/node_modules \
  --ro-bind "$candidate" /candidate --ro-bind "$package/scripts/extension-preview-linux.cjs" /journey.cjs \
  --ro-bind "$package/node_modules" /workspace/packages/desktop/node_modules \
  --bind "$results" /results --chdir /profile/home \
  --clearenv --setenv HOME /profile/home --setenv XDG_RUNTIME_DIR /profile/runtime \
  --setenv XDG_CONFIG_HOME /profile/config --setenv XDG_DATA_HOME /profile/data \
  --setenv XDG_STATE_HOME /profile/state --setenv XDG_CACHE_HOME /profile/cache \
  --setenv SHELL /bin/sh --setenv LANG C.UTF-8 --setenv PATH /usr/bin:/bin --setenv OMNIXA_DISABLE_AUTOUPDATE true \
  -- /bin/sh -ec 'chmod 700 /profile/runtime; exec /usr/bin/timeout 240s /usr/bin/xvfb-run -a /opt/node /journey.cjs'
