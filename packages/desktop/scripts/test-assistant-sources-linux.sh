#!/usr/bin/env bash
set -euo pipefail

# Only the empty results directory is writable on the host. The home lives across cold restarts inside one run.
if [[ $# != 2 ]]; then
  echo 'Usage: bash scripts/test-assistant-sources-linux.sh LINUX_UNPACKED NEW_RESULTS_DIRECTORY' >&2
  exit 64
fi
package=$(cd "$(dirname "$0")/.." && pwd)
if [[ "$PWD" != "$package" ]]; then
  echo 'Run from packages/desktop' >&2
  exit 64
fi
root=$(cd ../.. && pwd)
candidate=$(realpath "$1")
if [[ ! -x "$candidate/ai.omnixa.desktop.dev" || ! -x "$candidate/resources/omnixa-cli" || ! -s "$candidate/resources/app.asar" ]]; then
  echo 'Expected a packaged Linux dev-channel Desktop with its bundled CLI' >&2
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
  --ro-bind "$candidate" /candidate --ro-bind "$package/scripts/assistant-sources-linux.cjs" /journey.cjs \
  --bind "$results" /results --chdir /profile/home \
  --clearenv --setenv HOME /profile/home --setenv XDG_RUNTIME_DIR /profile/runtime \
  --setenv XDG_CONFIG_HOME /profile/config --setenv XDG_DATA_HOME /profile/data \
  --setenv XDG_STATE_HOME /profile/state --setenv XDG_CACHE_HOME /profile/cache \
  --setenv PA6_OUTER_NET "$(readlink /proc/self/ns/net)" --setenv PA6_OUTER_PID "$(readlink /proc/self/ns/pid)" \
  --setenv SHELL /bin/sh --setenv LANG C.UTF-8 --setenv PATH /usr/bin:/bin --setenv OMNIXA_DISABLE_AUTOUPDATE true \
  -- /bin/sh -ec 'chmod 700 /profile/runtime; exec /usr/bin/timeout 240s /usr/bin/xvfb-run -a /opt/node /journey.cjs'
