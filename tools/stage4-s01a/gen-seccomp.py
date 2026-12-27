#!/usr/bin/env python3
"""Generate the two classic-BPF seccomp programs used by the S01-a probe.

Layer 1 (seccomp-bwrap.bpf): loaded by bubblewrap via `--seccomp FD` just before
it execs the sandbox runtime.  It allows the initial `execve` (bwrap must exec
the runtime after loading the filter) but rejects process creation, ptrace,
mount, bpf, keyctl, unshare and setns.

Layer 2 (seccomp-runtime.bpf): installed by the child runtime itself through
prctl(PR_SET_NO_NEW_PRIVS) + prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER).  It
additionally rejects execve/execveat, so the running runtime cannot replace
itself or spawn a shell/interpreter.

Both filters allow thread creation (`clone` with CLONE_THREAD) because Bun's
thread pool / Worker support needs it.  `clone3` returns ENOSYS so glibc falls
back to the legacy `clone` syscall, where the CLONE_THREAD check applies.
Non-thread `clone`, `fork` and `vfork` return EPERM.

Output format: raw concatenated `struct sock_filter` (8 bytes each, native
little-endian x86_64), matching seccomp_export_bpf and bwrap's `--seccomp`.
"""
import argparse
import struct

ALLOW = 0x7FFF0000
ERRNO = 0x00050000
KILL_PROCESS = 0x80000000

AUDIT_ARCH_X86_64 = 0xC000003E

# x86_64 syscall numbers
SYS = {
    "bind": 49,
    "listen": 50,
    "clone": 56,
    "fork": 57,
    "vfork": 58,
    "execve": 59,
    "ptrace": 101,
    "mount": 165,
    "umount2": 166,
    "keyctl": 250,
    "unshare": 272,
    "setns": 308,
    "bpf": 321,
    "execveat": 322,
    "clone3": 435,
}

CLONE_THREAD = 0x00010000
EPERM = 1
ENOSYS = 38


def stmt(code, k):
    return struct.pack("<HBBI", code, 0, 0, k)


def jump(code, k, jt, jf):
    return struct.pack("<HBBI", code, jt, jf, k)


def build(deny_names):
    """Assemble a filter: arch check, clone-thread carve-out, clone3 ENOSYS, deny list."""
    deny = [SYS[n] for n in deny_names]
    prog = []
    # Load seccomp_data.arch (offset 4) and require x86_64, else kill.
    prog.append(stmt(0x20, 4))  # BPF_LD | BPF_W | BPF_ABS
    prog.append(jump(0x15, AUDIT_ARCH_X86_64, 1, 0))  # JEQ arch
    prog.append(stmt(0x06, KILL_PROCESS))
    # Load seccomp_data.nr (offset 0).
    prog.append(stmt(0x20, 0))
    # clone(56): allow only when args[0] has CLONE_THREAD.
    #   index 4: JEQ nr==56 ? fallthrough : skip 5 instructions (to index 10)
    prog.append(jump(0x15, SYS["clone"], 0, 5))
    #   index 5: load low 32 bits of args[0] (offset 16)
    prog.append(stmt(0x20, 16))
    #   index 6: JSET CLONE_THREAD ? fallthrough : skip 1
    prog.append(jump(0x45, CLONE_THREAD, 0, 1))
    #   index 7: allow thread clone
    prog.append(stmt(0x06, ALLOW))
    #   index 8: EPERM for non-thread clone
    prog.append(stmt(0x06, ERRNO | EPERM))
    #   index 9: unreachable padding so index 10 is the next check
    prog.append(stmt(0x06, ERRNO | EPERM))
    # clone3(435): return ENOSYS so glibc pthread falls back to clone(CLONE_THREAD).
    prog.append(jump(0x15, SYS["clone3"], 0, 1))
    prog.append(stmt(0x06, ERRNO | ENOSYS))
    # Explicit deny list -> EPERM.
    for nr in deny:
        prog.append(jump(0x15, nr, 0, 1))
        prog.append(stmt(0x06, ERRNO | EPERM))
    prog.append(stmt(0x06, ALLOW))
    return b"".join(prog)


LAYER1_DENY = [
    "ptrace",
    "mount",
    "umount2",
    "bpf",
    "keyctl",
    "unshare",
    "setns",
    "fork",
    "vfork",
    "execveat",
]

# Layer 2 adds execve on top of layer 1.  Layer 1 must allow execve so bwrap can
# exec the runtime after loading the filter; layer 2 closes that window.
# Layer 2 also rejects bind/listen so the runtime cannot listen on any port
# (contract 2.3.1: 子进程不得监听任何网络端口), and execve closes the window
# layer 1 must leave open for bwrap's own exec of the runtime.
LAYER2_DENY = LAYER1_DENY + ["execve", "bind", "listen"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()
    import os

    os.makedirs(args.out_dir, exist_ok=True)
    for name, deny in (
        ("seccomp-bwrap.bpf", LAYER1_DENY),
        ("seccomp-runtime.bpf", LAYER2_DENY),
    ):
        data = build(deny)
        path = os.path.join(args.out_dir, name)
        with open(path, "wb") as f:
            f.write(data)
        assert len(data) % 8 == 0
        print(f"wrote {path} ({len(data)} bytes, {len(data) // 8} instructions)")
        print(f"  denied: {', '.join(deny)}")
        print(f"  clone: allow CLONE_THREAD only; clone3 -> ENOSYS; fork/vfork -> EPERM")


if __name__ == "__main__":
    main()
