#!/usr/bin/env bash
# Host-side orchestrator for the S01-a isolation probe.
# Uploads tools/stage4-s01a to the VM, runs run-in-vm.sh over SSH, copies the
# evidence back to docs/review/evidence/stage4-sandbox/s01a/, and checks that
# VM state and the host working tree are unchanged.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS_DIR="$REPO_ROOT/tools/stage4-s01a"
EVIDENCE_DIR="$REPO_ROOT/docs/review/evidence/stage4-sandbox/s01a"

SSH_KEY="${S01A_SSH_KEY:-/tmp/omnixa-vm/vmkey}"
SSH_PORT="${S01A_SSH_PORT:-2222}"
SSH_OPTS=(-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=10 -i "$SSH_KEY" -p "$SSH_PORT")
SSH_TARGET="ubuntu@127.0.0.1"

REMOTE_TOOLS=/tmp/s01a-probe-tools
REMOTE_EVIDENCE=/tmp/s01a-probe-evidence

echo "== host pre-state"
git -C "$REPO_ROOT" status --short

echo "== upload tools"
ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "rm -rf $REMOTE_TOOLS $REMOTE_EVIDENCE && mkdir -p $REMOTE_TOOLS"
scp -q -r -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i "$SSH_KEY" -P "$SSH_PORT" \
  "$TOOLS_DIR"/gen-seccomp.py "$TOOLS_DIR"/protocol.ts "$TOOLS_DIR"/probe-child.ts "$TOOLS_DIR"/probe-host.ts "$TOOLS_DIR"/run-in-vm.sh \
  "$SSH_TARGET:$REMOTE_TOOLS/"

echo "== run in VM"
set +e
ssh "${SSH_OPTS[@]}" "$SSH_TARGET" "chmod +x $REMOTE_TOOLS/run-in-vm.sh && S01A_ONLY='${S01A_ONLY:-}' S01A_TIMEOUT='${S01A_TIMEOUT:-240}' bash $REMOTE_TOOLS/run-in-vm.sh"
RC=$?
set -e
echo "== remote rc=$RC"

echo "== fetch evidence"
mkdir -p "$EVIDENCE_DIR"
scp -q -r -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i "$SSH_KEY" -P "$SSH_PORT" \
  "$SSH_TARGET:$REMOTE_EVIDENCE/." "$EVIDENCE_DIR/" || echo "WARN: evidence fetch failed"

echo "== host post-state"
git -C "$REPO_ROOT" status --short
ls -la "$EVIDENCE_DIR"
exit "$RC"
