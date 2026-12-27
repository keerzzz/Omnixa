# S01-a 最小隔离原型（stage4-s01a）

S01-a 的**最小隔离原型**：在 VM 上用 `bubblewrap + systemd-run scope + seccomp + rlimit`
把第三方插件服务放进独立沙箱进程，并用长度前缀 JSON 协议验证握手、在途身份（`inflightID`）、
fence/drain/teardown 与协议违规硬撤回。原型只做隔离与协议探针，不接入 Core/Rpc，也不实现
完整 HTTP 代理策略（属 S01-b）。

## 文件

| 文件             | 作用                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protocol.ts`    | 共享帧编解码（4 字节大端长度前缀）、`FrameReader`、严格 JSON 解析（拒绝 NaN/Infinity、重复键、`__proto__`/`constructor`/`prototype`、超深/超宽、非法 UTF-8）。 |
| `probe-child.ts` | 沙箱子进程运行时：启动即安装第二层 seccomp 与 rlimit，stdin/stdout 跑帧循环；支持 OS 报告、握手、协议、资源与违规场景。                                        |
| `probe-host.ts`  | 宿主侧编排：创建 fixtures、起 TCP/Unix 监听、经 `systemd-run` + `bwrap` 启动子进程、执行各场景断言、写证据。                                                   |
| `gen-seccomp.py` | 生成两个经典 BPF 过滤器：`seccomp-bwrap.bpf`（第一层，bwrap 加载）与 `seccomp-runtime.bpf`（第二层，子进程加载）。                                             |
| `run-in-vm.sh`   | VM 内执行脚本：准备目录、生成 BPF、跑 `probe-host.ts`、输出前后状态与残留检查。                                                                                |
| `run-vm.sh`      | 宿主侧入口：上传工具、SSH 执行、取回证据到 `docs/review/evidence/stage4-sandbox/s01a/`、检查宿主工作树。                                                       |

## 运行

```bash
# 宿主上执行；需要 /tmp/omnixa-vm/vmkey 与 VM 2222 端口
S01A_TIMEOUT=220 bash tools/stage4-s01a/run-vm.sh
# 只跑部分场景（逗号分隔）：
S01A_ONLY=ns-fs,limits,first-request bash tools/stage4-s01a/run-vm.sh
```

VM 内也可直接跑：

```bash
export XDG_RUNTIME_DIR=/run/user/$(id -u) DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u)/bus
bash /tmp/s01a-probe-tools/run-in-vm.sh
```

## 沙箱配置（实测值）

- 命名空间：`--unshare-user --unshare-pid --unshare-net --unshare-ipc --unshare-uts --unshare-cgroup-try`，`--hostname s01a-sandbox`，`--cap-drop ALL`，`--die-with-parent`。
- 文件系统：最小 libc 绑定（libc/libpthread/libdl/libm/ld-linux）+ `/runtime/{bun,probe-child.ts,protocol.ts,seccomp-runtime.bpf}` 逐文件只读绑定 + `/bin/sh`（dash）+ `/install`、`/data` 只读 + `--proc /proc --dev /dev` + `--size 64MiB --tmpfs /tmp`（`limits` 场景用 128MiB）+ 仅代理 socket 绑定到 `/run/omnixa-net/proxy.sock`。
- 环境：`--clearenv` + `HOME=/data`、`TMPDIR=/tmp`、`PATH=/runtime`、`OMNIXA_NET_PROXY=/run/omnixa-net/proxy.sock`；宿主 `env -i` 启动 `bwrap`。
- cgroup（systemd user scope）：`MemoryMax=512M`、`TasksMax=64`、`CPUQuota=100%`。
- rlimit（子进程内）：`NOFILE=256`、`FSIZE=64MiB`、`CPU=30s`（`SIGXFSZ` 忽略，超限返回 `EFBIG`）。
- seccomp 两层：第一层 deny `ptrace,mount,umount2,bpf,keyctl,unshare,setns,fork,vfork,execveat`，`clone` 仅允许 `CLONE_THREAD`，`clone3`→ENOSYS；第二层追加 deny `execve,bind,listen`。
- 设计值：握手超时 10s、心跳 5s/15s 看门狗、单 RPC 超时 30s、最大在途 8、最大帧 256KiB、dispose 宽限 2s。

## 场景清单

OS/资源：`ns-fs`、`limits`、`pids-limit`、`mem-limit`、`cpu-limit`、`env-sanitized`、`env-leak-control`（对照：不经 `env -i` 时 `/proc/1/environ` 确实泄漏 canary，证明检测器有效）。

握手：`hello-silent`、`hello-mismatch-version`、`hello-mismatch-instance`、`hello-mismatch-generation`。

协议：`first-request`、`fence-first-request`、`backpressure`、`drain`、`timeout-cancel`、`duplicate`、`teardown-late`、`declared-errors`、`out-of-scope`、`expired-inflight`、`reuse-inflight`、`cross-instance`、`forged-inflight`。

违规硬撤回：`violation-{malformed-json,non-finite-nan,non-finite-infinity,duplicate-key,proto-key,constructor-key,prototype-key,oversize,oversize-body,unknown-type,wrong-instance,wrong-generation,missing-inflight,unknown-inflight,invalid-utf8}`。

看门狗：`no-heartbeat`、`heartbeat-keepalive`。

## 结果与证据

最近一次运行：41 个场景、189 项检查，**189 PASS / 0 FAIL / 0 UNVERIFIED**，退出码 0。
本地生成的证据保存在 `docs/review/evidence/stage4-sandbox/s01a/`，包括
`probe.log`、`checks.json`、`bwrap-args.txt`、`limits.json`、`proxy-protocol.log`、`seccomp-bwrap.bpf`、`seccomp-runtime.bpf`、`README.md`。

## 原型边界（未覆盖 / 不适用）

- 不接入 Core/Rpc，不是 S01-a 的完整实现；`inflightID` 只验证探针协议语义。
- 代理只验证 Unix socket 可达与“按目的地址拒绝”的探针策略，不是完整 HTTP 代理策略/审计（S01-b）。
- 未验证：真实 30s RPC 超时（探针用 150/300/100ms 短截止验证超时与取消路径）；`RLIMIT_CPU=30s` 实际耗尽（仅安装与回读）；跨实例用外部伪造 `inflight` 模拟，未同时运行两个真实实例；崩溃/信号/升级/回退/重连场景；宿主直接运行 `bwrap`（宿主 AppArmor 仍阻断非特权 userns，本原型只在 VM 内验证）；`limits` 场景 tmpfs 用 128MiB 以容纳 65MiB 的 FSIZE 探测（其余场景 64MiB），与设计值 64MiB 的差异仅为此探测服务。
- 内存/CPU/pids 上限依赖 systemd user scope（cgroup v2）；无 systemd 的环境不适用。
