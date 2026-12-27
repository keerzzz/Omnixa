#!/usr/bin/env bash
# Runs inside the VM (invoked by run-vm.sh over SSH). Prepares the probe
# fixtures, generates the BPF filters, runs probe-host.ts, and leaves evidence
# in /tmp/s01a-probe-evidence.
set -u

TOOLS=/tmp/s01a-probe-tools
BPF=/tmp/s01a-probe-bpf
ROOT=/tmp/s01a-probe
EVIDENCE=/tmp/s01a-probe-evidence
ONLY="${S01A_ONLY:-}"
TIMEOUT_SECS="${S01A_TIMEOUT:-240}"

export PATH=/home/ubuntu:/usr/bin:/bin
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u)/bus"

rm -rf "$ROOT" "$EVIDENCE" "$BPF"
mkdir -p "$ROOT" "$EVIDENCE" "$BPF"
cp -f /home/ubuntu/bun "$TOOLS/bun"
chmod +x "$TOOLS/bun"

echo "== tools: $(ls -1 "$TOOLS" | tr '\n' ' ')"
echo "== bpf generation"
python3 "$TOOLS/gen-seccomp.py" --out-dir "$BPF" || exit 1

echo "== pre-state"
cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || true
sudo -n cat /sys/kernel/security/apparmor/profiles 2>/dev/null | grep -E '^bwrap ' || true
/usr/bin/bwrap --version || true
/home/ubuntu/bun --version || true

echo "== probe-host"
ARGS=(--root "$ROOT" --evidence-dir "$EVIDENCE" --tools-dir "$TOOLS" --bpf-dir "$BPF")
if [ -n "$ONLY" ]; then ARGS+=(--only "$ONLY"); fi
set +e
timeout --kill-after=10 "$TIMEOUT_SECS" /home/ubuntu/bun "$TOOLS/probe-host.ts" "${ARGS[@]}" >"$EVIDENCE/console.log" 2>&1
RC=$?
set -e
echo "== probe-host exit=$RC"
cp -f "$BPF/seccomp-bwrap.bpf" "$BPF/seccomp-runtime.bpf" "$EVIDENCE/" 2>/dev/null || true
tail -40 "$EVIDENCE/console.log" || true

echo "== post-state"
cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || true
sudo -n cat /sys/kernel/security/apparmor/profiles 2>/dev/null | grep -E '^bwrap ' || true
echo "-- leftover processes:"
ps -eo pid,pgid,args | grep -E '/runtime/bun|bwrap --seccomp|s01a-' | grep -v grep || echo "(none)"
echo "-- leftover scopes:"
ls /sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/ 2>/dev/null | grep -E 's01a-' || echo "(none)"
echo "-- protected dirs:"
ls -d /home/ubuntu/workspace /home/ubuntu/omnixa-webpanel-build-v15 /home/ubuntu/results-v15 2>/dev/null || true
echo "== done rc=$RC"
exit "$RC"
