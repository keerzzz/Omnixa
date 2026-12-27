#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/magic.h>
#include <linux/sched.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/statvfs.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#if !defined(__linux__) || !defined(__x86_64__)
#error Only the audited Linux x86-64 syscall ABI is supported.
#endif

#define DENY(nr) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, nr, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)
#define COMMON_FILTER \
  BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0), \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS), \
  BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)), \
  BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1), \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_clone, 0, 7), \
  BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])), \
  BPF_STMT(BPF_ALU | BPF_AND | BPF_K, CLONE_THREAD | CLONE_VM | CLONE_SIGHAND), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, CLONE_THREAD | CLONE_VM | CLONE_SIGHAND, 0, 3), \
  BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])), \
  BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, CLONE_NEWNS | CLONE_NEWCGROUP | CLONE_NEWUTS | CLONE_NEWIPC | CLONE_NEWUSER | CLONE_NEWPID | CLONE_NEWNET, 1, 0), \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW), \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_clone3, 0, 1), \
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ENOSYS), \
  DENY(SYS_fork), DENY(SYS_vfork), DENY(SYS_execveat), DENY(SYS_ptrace), \
  DENY(SYS_process_vm_readv), DENY(SYS_process_vm_writev), DENY(SYS_mount), DENY(SYS_umount2), \
  DENY(SYS_unshare), DENY(SYS_setns), DENY(SYS_bpf), DENY(SYS_keyctl), DENY(SYS_add_key), DENY(SYS_request_key), \
  DENY(SYS_open_by_handle_at), DENY(SYS_name_to_handle_at), DENY(SYS_perf_event_open), \
  DENY(SYS_userfaultfd), DENY(SYS_personality), DENY(SYS_mknod), DENY(SYS_mknodat), \
  DENY(SYS_pidfd_getfd), DENY(SYS_io_uring_setup), DENY(SYS_io_uring_register), DENY(SYS_io_uring_enter), \
  DENY(SYS_open_tree), DENY(SYS_move_mount), DENY(SYS_fsopen), DENY(SYS_fsconfig), DENY(SYS_fsmount), \
  DENY(SYS_fspick), DENY(SYS_mount_setattr), DENY(SYS_reboot), DENY(SYS_swapon), DENY(SYS_swapoff), \
  DENY(SYS_init_module), DENY(SYS_finit_module), DENY(SYS_delete_module), DENY(SYS_kexec_load), \
  DENY(SYS_iopl), DENY(SYS_ioperm)

#ifndef OMNIXA_SEAL_LIBRARY
static const struct sock_filter initial_filter[] = {
  COMMON_FILTER,
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
};
#endif

static const struct sock_filter sealed_filter[] = {
  COMMON_FILTER,
  DENY(SYS_execve), DENY(SYS_socket), DENY(SYS_connect), DENY(SYS_bind), DENY(SYS_listen),
  DENY(SYS_accept), DENY(SYS_accept4),
  BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
};

/* Runs from the trusted bootstrap before loading any untrusted JavaScript. TSYNC includes
 * threads Bun created before the bootstrap ran; failure never falls back to per-thread prctl. */
__attribute__((visibility("default"))) int omnixa_seal(void) {
  const struct sock_fprog program = {
    .len = sizeof(sealed_filter) / sizeof(sealed_filter[0]),
    .filter = (struct sock_filter *)sealed_filter,
  };
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return -1;
  return syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &program) == 0 ? 0 : -1;
}

/* Deterministic negative controls execute while only the trusted bootstrap is alive. */
__attribute__((visibility("default"))) int omnixa_probe(void) {
  char *const arguments[] = { "nonexistent", NULL };
  if (syscall(SYS_execve, "/nonexistent", arguments, NULL) != -1 || errno != EPERM) return -1;
  const long forked = syscall(SYS_fork);
  if (forked == 0) _exit(91);
  if (forked > 0) { waitpid((pid_t)forked, NULL, 0); return -1; }
  if (errno != EPERM) return -1;
  const long cloned = syscall(SYS_clone, SIGCHLD, NULL, NULL, NULL, 0);
  if (cloned == 0) _exit(92);
  if (cloned > 0) { waitpid((pid_t)cloned, NULL, 0); return -1; }
  if (errno != EPERM) return -1;
  const int socket_fd = socket(AF_INET, SOCK_STREAM, 0);
  if (socket_fd >= 0) { close(socket_fd); return -1; }
  if (errno != EPERM) return -1;
  if (syscall(SYS_unshare, CLONE_NEWUSER) != -1 || errno != EPERM) return -1;
  int fd = open("/etc/hostname", O_RDONLY | O_CLOEXEC);
  if (fd >= 0) { close(fd); return -1; }
  if (errno != ENOENT) return -1;
  fd = open("/install/.omnixa-sandbox-probe", O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
  if (fd >= 0) { close(fd); unlink("/install/.omnixa-sandbox-probe"); return -1; }
  if (errno != EROFS) return -1;
  struct statfs fs;
  struct statvfs root;
  if (statvfs("/home", &root) || !(root.f_flag & ST_RDONLY) ||
      statfs("/tmp", &fs) || fs.f_type != TMPFS_MAGIC ||
      (uint64_t)fs.f_blocks * fs.f_bsize != 67108864 || statvfs("/", &root) || !(root.f_flag & ST_RDONLY)) return -1;
  const int first = open("/tmp/.omnixa-quota-a", O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
  if (first < 0) return -1;
  const int second = open("/tmp/.omnixa-quota-b", O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
  int result = -1;
  if (second >= 0 && posix_fallocate(first, 0, 33554432) == 0 &&
      posix_fallocate(second, 0, 33554432) == 0 && posix_fallocate(second, 33554432, 4096) == ENOSPC) result = 0;
  close(first);
  if (second >= 0) close(second);
  unlink("/tmp/.omnixa-quota-a");
  unlink("/tmp/.omnixa-quota-b");
  return result;
}

#ifndef OMNIXA_SEAL_LIBRARY
static int equals(const char *file, const char *expected) {
  char value[4096];
  const int fd = open(file, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0) return 0;
  const ssize_t length = read(fd, value, sizeof(value) - 1);
  close(fd);
  if (length <= 0) return 0;
  value[length] = '\0';
  return strcmp(value, expected) == 0;
}

static int limited(int resource, rlim_t value) {
  const struct rlimit limit = { .rlim_cur = value, .rlim_max = value };
  return setrlimit(resource, &limit);
}

static int scope_valid(const char *unit) {
  char line[4096];
  FILE *file = fopen("/proc/self/cgroup", "re");
  if (!file) return 0;
  char group[4096] = {0};
  while (fgets(line, sizeof(line), file)) {
    if (strncmp(line, "0::/", 4) != 0) continue;
    const size_t length = strlen(line + 3);
    if (length >= sizeof(group) || length < 2) break;
    memcpy(group, line + 3, length - 1);
    break;
  }
  fclose(file);
  const char *last = strrchr(group, '/');
  if (!last || strcmp(last + 1, unit) != 0 || strstr(group, "/../")) return 0;
  const char *names[] = { "memory.max", "memory.swap.max", "pids.max", "cpu.max" };
  const char *values[] = { "536870912\n", "0\n", "64\n", "100000 100000\n" };
  for (unsigned i = 0; i < 4; i++) {
    char name[8192];
    const int size = snprintf(name, sizeof(name), "/sys/fs/cgroup%s/%s", group, names[i]);
    if (size < 0 || size >= (int)sizeof(name) || !equals(name, values[i])) return 0;
  }
  return 1;
}

int main(int argc, char **argv) {
  if (argc < 4 || !scope_valid(argv[1]) || argv[2][0] != '/') return 78;
  const pid_t parent = getppid();
  if (parent <= 1 || prctl(PR_SET_PDEATHSIG, SIGKILL) || getppid() != parent ||
      prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || limited(RLIMIT_NOFILE, 256) ||
      limited(RLIMIT_FSIZE, 67108864) || limited(RLIMIT_CPU, 30) || limited(RLIMIT_CORE, 0) ||
      limited(RLIMIT_MEMLOCK, 0)) return 78;
  umask(077);
  const int fd = memfd_create("omnixa-initial-seccomp", 0);
  if (fd < 0) return 78;
  if (write(fd, initial_filter, sizeof(initial_filter)) != (ssize_t)sizeof(initial_filter) ||
      lseek(fd, 0, SEEK_SET) != 0 || (fd != 3 && dup2(fd, 3) != 3) || fcntl(3, F_SETFD, 0)) return 78;
  if (fd != 3) close(fd);
  /* systemd-run's bus variables belong outside the sandbox ancestry. bwrap itself gets no host env. */
  char *const environment[] = { NULL };
  execve(argv[2], argv + 2, environment);
  return 78;
}
#endif
