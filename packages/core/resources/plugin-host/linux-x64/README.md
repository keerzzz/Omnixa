# S01-a Linux x64 candidate carrier

This resource is an unintegrated candidate. The trusted bootstrap must call `sealPluginHost()` before loading the package entry. It runs under a separately packaged Bun binary; a compiled CLI binary cannot serve as the JavaScript interpreter. Neither runtime paths nor their expected hashes may come from an extension manifest.

The launcher uses an ordinary transient `systemd-run --user --scope` with memory, swap, task and CPU properties. It does not request delegation or change any service, sysctl, AppArmor or release configuration. The native helper requires the exact resulting cgroup values before `execve(bwrap)`. Absent user systemd, controllers, unprivileged namespaces, bubblewrap features, native resources or kernel state cause startup refusal.

The sandbox receives only its reviewed runtime image, read-only installation, a private 64 MiB tmpfs, PID-local read-only `/proc`, four device files and stdin/stdout/stderr pipes. It has no host home, project, host module tree, data directory or socket. Network capability requests must use the framed stdio host proxy. The initial filter permits only the trusted first exec; the bootstrap installs the full filter with `SECCOMP_FILTER_FLAG_TSYNC`, including Bun threads. It denies interpreter replacement, non-thread process creation, namespace/mount mutation, socket/connect/listen, ptrace, io_uring and privilege-related operations.

`omnixa_probe()` executes negative controls for exec/fork/clone/socket/user namespaces, host filesystem access and installation writes. It verifies tmpfs type/size, fills two files to the actual 64 MiB quota, observes ENOSPC and removes them. The sealed marker is withheld on any failure. Before releasing the one-byte stdin gate, the host verifies cgroup controller values, seven distinct namespaces, no capabilities, NoNewPrivs, both seccomp layers, the exact environment and frozen resources. The protocol sees stdout only after this prelude.

The 512 MiB memory, 64 total tasks, one CPU, 256 open files, 64 MiB single file/tmpfs, 30 seconds cumulative per-process CPU, ten-second startup and 64 KiB lifetime stderr limits remain candidate values. Termination addresses the complete random systemd scope. Scope or authority loss triggers teardown; the transport does not restart or replay. Contribution admission, heartbeat, fence/drain and request identity remain in `isolated-session.ts`.

## Build and verify in an isolated Linux VM

These commands write only a fresh output directory. Run them through the repository verification scope; do not disable host sandbox policy to make them pass. The host bootstrap must already be bundled with its local trusted SDK adapter and no adjacent dependencies.

```sh
bun build --target=bun --format=esm /ABS/TRUSTED/bootstrap.ts --outfile=/ABS/TEMP/bootstrap.mjs
node /ABS/CANDIDATE/packages/core/resources/plugin-host/linux-x64/build.cjs /ABS/TEMP/carrier /ABS/TRUSTED/bun /ABS/TEMP/bootstrap.mjs
```

`resources.json` binds each trusted tool and every runtime-image file to SHA-256. Build records must also retain the C/prelude/bootstrap source hashes, compiler/Bun/bwrap/systemd versions and full commands. Installations are separate exact inventories with every file and directory read-only. Pass the parsed trusted resources, `installation`, relative `entry` and owning `assertCurrent` callback to `IsolatedLinux.launch`. Connect the returned transport directly to `IsolatedSession.create`.

The VM acceptance must run real allowed SDK requests and denial controls, then force startup failure, protocol failure, OOM/task/file/tmpfs/CPU limits and hard revoke. It must prove zero residual cgroup processes, zero host secret reads, no direct network, and no execution before the host gate. Static planning tests and prototype receipts do not grant platform admission.
