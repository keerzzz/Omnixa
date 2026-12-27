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
pilot_mode=${OMNIXA_WEBPANEL_PILOT:-0}
if [[ "$pilot_mode" != "0" && "$pilot_mode" != "1" ]]; then
  echo 'OMNIXA_WEBPANEL_PILOT must be 0 or 1' >&2
  exit 64
fi
if [[ "$pilot_mode" == "1" && "${OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV:-}" == "1" ]]; then
  echo 'The package pilot requires the sandboxed bwrap run; OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV=1 is not pilot evidence' >&2
  exit 69
fi
# The exact reviewed closure fixture archive digest. The pilot is a revocable test mode for this
# one archive; it never substitutes for the ordinary packaged-service journey or a production admission.
fixture_digest=6f714e19a1b94caff9f4927070db8aa7cb6ea4543305850d2eb94e76833c4a6e
if [[ "$pilot_mode" == "1" ]]; then
  pilot_requested=true
  pilot_fixture_digest=$fixture_digest
  journey_tmp=/profile/tmp
  journey_timeout=420
else
  pilot_requested=false
  pilot_fixture_digest=""
  journey_tmp=/tmp
  journey_timeout=300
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

# Claim bwrap only after a real user/mount/network namespace probe succeeds. The journey below
# records this host as runner="bwrap" and osSandbox.enabled=true, so a failed probe must not leave a
# host-environment.json that looks like a sandboxed run.
if ! bwrap --unshare-user --unshare-net --ro-bind / / -- /bin/true >/dev/null 2>&1; then
  echo 'bwrap user/mount/network namespace probe failed; refusing to claim an OS-sandbox run' >&2
  exit 68
fi

# Electron's namespace sandbox creates a nested user namespace inside the bwrap namespace. Record
# whether the host policy allows that nested creation so the journey can distinguish the namespace
# sandbox from the SUID-helper path instead of treating chrome-sandbox as the only mechanism.
if bwrap --unshare-user --unshare-pid --unshare-net --ro-bind /usr /usr \
    --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin --symlink usr/sbin /sbin \
    --ro-bind /etc /etc --dev /dev --proc /proc --tmpfs /tmp \
    -- /usr/bin/unshare --user --map-root-user -- /bin/true >/dev/null 2>&1; then
  nested_userns=true
else
  nested_userns=false
fi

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
  "host": {
    "kernel": "$(uname -sr)",
    "apparmorRestrictUnprivilegedUserns": "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo unknown)",
    "bwrapVersion": "$(bwrap --version 2>/dev/null || echo unknown)",
    "bwrapBinary": "$(command -v bwrap)",
    "bwrapOwnership": "$(stat -c '%a %u:%g' "$(command -v bwrap)" 2>/dev/null || echo unknown)",
    "bwrapAppArmorProfile": "$(if [[ -f /etc/apparmor.d/bwrap ]]; then echo present; else echo absent; fi)",
    "nestedUserNamespace": $nested_userns,
    "chromeSandbox": "$(stat -c '%a %u:%g' "$candidate/chrome-sandbox" 2>/dev/null || echo unknown)"
  },
  "bwrap": {
    "available": true,
    "note": "Journey executed inside bwrap user/mount/net/pid/ipc/uts namespaces with a cleared environment and private profile."
  },
  "pilot": {
    "requested": $pilot_requested,
    "fixtureDigest": "$pilot_fixture_digest"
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
pilot_env=()
if [[ "$pilot_mode" == "1" ]]; then
  pilot_env+=(
    --setenv OMNIXA_PACKAGE_PILOT /profile
    --setenv OMNIXA_PACKAGE_PILOT_SHA256 "$fixture_digest"
    --setenv OMNIXA_WEBPANEL_PILOT 1
  )
fi

exec bwrap --die-with-parent --new-session --unshare-user --unshare-net --unshare-pid --unshare-ipc --unshare-uts \
  --ro-bind /usr /usr --ro-bind "$(realpath "$(command -v node)")" /opt/node \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/bin /bin --symlink usr/sbin /sbin \
  --ro-bind /etc /etc --ro-bind /sys /sys --dev /dev --proc /proc \
  --tmpfs /tmp --tmpfs /run --tmpfs /profile --dir /profile/home --dir /profile/runtime \
  --dir /profile/config --dir /profile/data --dir /profile/state --dir /profile/cache --dir /profile/tmp \
  --dir /profile/desktop --dir /profile/session --dir /profile/projects --dir /profile/projects/a --dir /profile/projects/b \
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
  --setenv TMPDIR "$journey_tmp" \
  --setenv SHELL /bin/sh --setenv LANG C.UTF-8 --setenv PATH /usr/bin:/bin --setenv OMNIXA_DISABLE_AUTOUPDATE true \
  --setenv OMNIXA_WEBPANEL_WORKSPACE /workspace --setenv OMNIXA_WEBPANEL_CANDIDATE /candidate \
  --setenv OMNIXA_WEBPANEL_RESULTS /results --setenv OMNIXA_WEBPANEL_PROFILE /profile --setenv OMNIXA_WEBPANEL_TMP "$journey_tmp" \
  --setenv OMNIXA_WEBPANEL_SOURCE_IDENTITY /results/host-source-identity.json \
  --setenv OMNIXA_WEBPANEL_BUILD_RECEIPT /results/build-receipt.json \
  --setenv OMNIXA_WEBPANEL_HOST_ENVIRONMENT /results/host-environment.json \
  --setenv OMNIXA_WEBPANEL_RUNNER bwrap \
  "${sandbox_env[@]}" \
  "${pilot_env[@]}" \
  -- /bin/sh -ec "chmod 700 /profile/runtime; exec /usr/bin/timeout ${journey_timeout}s /usr/bin/xvfb-run -a /opt/node /journey.cjs"
