# Lesson 58 — OS/Linux Process Model: fork/exec, Signals, Zombie/Orphan, File Descriptors, epoll

**Stage 1 — Computer Science Fundamentals | Bài trước: lesson_57 (SRE & Incident Management) | Bài sau: lesson_59 (gRPC and Protobuf)**

> *"Mọi process đều là bản sao của một process khác — cho đến PID 1."*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Giải thích chính xác cơ chế **fork()**: copy-on-write (COW), return value (0 ở child, PID ở parent, -1 lỗi), và tại sao fork trả về 2 giá trị khác nhau.
2. Phân biệt **exec family** (execl, execv, execle, execve, execlp, execvp) — cái nào search PATH, cái nào truyền environment, cái nào replace hoàn toàn process image.
3. Hiểu **signal model**: synchronous vs asynchronous, default actions (Term/Ign/Core/Stop/Cont), signal mask, race condition giữa check và delivery, reentrancy của signal handler.
4. Tạo ra và **reap zombie process** bằng waitpid(); giải thích tại sao SIGCHLD default là Ign nhưng parent phải chủ động wait.
5. Trace **orphan process** lifecycle: parent chết → reparent đến init/systemd (PID 1) → systemd tự động reap bằng prctl(PR_SET_CHILD_SUBREAPER) hoặc double-fork daemonize.
6. Manipulate **file descriptor table**: open, dup, dup2, dup3, FD_CLOEXEC, /proc/self/fd, và tại sao "everything is a file" lại liên quan đến process model.
7. Xây dựng **epoll-based event loop** so sánh với select/poll: EPOLL_CTL_ADD/MOD/DEL, edge-triggered (EPOLLET) vs level-triggered, EPOLLONESHOT, EPOLLEXCLUSIVE, và tại sao epoll là nền tảng của Nginx/Node.js/Netty.

**Completion criteria:** học viên viết được C/Java chương trình fork-exec có pipe giữa parent-child, xử lý SIGCHLD để không tạo zombie, dùng epoll phục vụ 10,000 concurrent connections với memory < 50MB, và giải thích được tại sao Apache (process-per-conn) thua Nginx (epoll) ở C10K.

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: Server "treo" lúc 3h sáng — không crash, không OOM, nhưng không nhận connection mới

Một Java service chạy trên Linux, 8 core, 32GB RAM. 3h sáng, CPU idle 90%, memory dùng 4GB/32GB, nhưng **không accept connection mới**. Thread dump cho thấy 2000 worker thread đều WAITING. Netstat: 18,000 connections ở trạng thái ESTABLISHED nhưng không có data flow.

Điều tra sâu hơn:

- Mỗi connection chiếm 1 thread, thread block ở `SocketInputStream.read()` (blocking I/O)
- Client đã disconnect nhưng server không biết (TCP half-open, không có keepalive)
- Thread pool full → accept queue tràn → connection mới bị reject ở SYN
- Không có signal handler cho SIGTERM → graceful shutdown không chạy
- Khi kill -9, 47 zombie process con (spawned by health-check script) vẫn còn trong process tree

**Root cause chain:** blocking I/O model + không xử lý signal + không reap child process + không dùng edge-triggered epoll = cascade failure mà monitoring không bắt được vì "process vẫn chạy".

### Ba câu hỏi mở bài

- Tại sao fork() trả về 2 giá trị khác nhau, và điều đó cho phép một process tạo ra process tree như thế nào?
- Signal SIGCHLD default là Ign — vậy ai có trách nhiệm "dọn dẹp" child process, và nếu không làm thì điều gì xảy ra với PID table?
- Tại sao cùng phục vụ 10,000 connections, Apache dùng ~800MB RAM còn Nginx chỉ ~50MB — sự khác biệt nằm ở system call nào?

**Roadmap giải quyết:** fork/exec (phần 5.1) → Signals (phần 5.2) → Zombie/Orphan (phần 5.3) → File Descriptors (phần 5.4) → epoll (phần 5.5) → Hands-on Labs (phần 10).

**Nối bài trước (lesson 57 — SRE):** sự cố "process chạy nhưng không phục vụ" chính là lý do SRE cần hiểu OS-level: SLI availability 99.9% vô nghĩa nếu process ở trạng thái zombie hoặc thread pool deadlock. Incident P0 bắt đầu từ system call, không phải từ application code.

---

## PART 3 — Runnable Code First

### 3.1 C — fork() + exec() cơ bản (chạy được)

```c
// fork_exec_demo.c
// Build: gcc -o fork_exec_demo fork_exec_demo.c
// Run: ./fork_exec_demo

#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

int main(void) {
    // Unbuffered stdout: tránh mất dòng in trong buffer trước khi execvp()
    // (khi stdout là pipe/file, printf bị fully-buffered → execvp discard buffer)
    setvbuf(stdout, NULL, _IONBF, 0);

    printf("[parent] PID = %d, PPID = %d\n", getpid(), getppid());

    pid_t pid = fork();
    if (pid < 0) {
        perror("fork");
        return 1;
    }

    if (pid == 0) {
        // CHILD: fork trả về 0
        printf("[child ] PID = %d, PPID = %d (fork returned 0)\n",
               getpid(), getppid());
        fflush(stdout); // chắc chắn flush trước khi replace process image
        // Thay thế toàn bộ process image bằng /bin/echo
        char *argv[] = {"echo", "child da exec xong!", NULL};
        execvp("echo", argv);
        // execvp chỉ trả về nếu THẤT BẠI
        perror("execvp");
        _exit(1);
    } else {
        // PARENT: fork trả về PID của child
        printf("[parent] fork returned child PID = %d\n", pid);
        int status;
        waitpid(pid, &status, 0);
        if (WIFEXITED(status))
            printf("[parent] child exited with code %d\n", WEXITSTATUS(status));
    }
    return 0;
}
```

**Cách chạy:**

```bash
gcc -o fork_exec_demo fork_exec_demo.c
./fork_exec_demo
```

**Expected output (minh họa, PID tùy máy):**

```
[parent] PID = 12340, PPID = 12300
[parent] fork returned child PID = 12341
[child ] PID = 12341, PPID = 12340 (fork returned 0)
child da exec xong!
[parent] child exited with code 0
```

**Giải thích:**

- Sau `fork()`, **2 tiến trình** cùng tiếp tục từ dòng lệnh kế tiếp — không phải 2 hàm được gọi, mà là 2 process với cùng instruction pointer, cùng code, cùng heap (ban đầu), cùng fd table.
- `fork()` trả về **0 trong child** (vì "con không có ID riêng để báo" — nó biết nó là con), **PID của child trong parent** (để parent biết ai là con), **-1 nếu lỗi** (ví dụ: vượt `RLIMIT_NPROC`).
- `execvp` search `PATH` và **không bao giờ trở về nếu thành công** — toàn bộ text segment, data segment, stack bị thay bằng binary mới; chỉ **PID, PPID, open file descriptors (trừ FD_CLOEXEC) được giữ lại**.

### 3.2 C — Signal SIGCHLD + reap zombie (chạy được)

```c
// sigchld_reaper.c
// Build: gcc -Wall -o sigchld_reaper sigchld_reaper.c
// Run: ./sigchld_reaper

#include <stdio.h>
#include <stdlib.h>
#include <signal.h>
#include <unistd.h>
#include <sys/wait.h>

volatile sig_atomic_t live_children = 0;

/* Trong signal handler CHỈ dùng hàm async-signal-safe (POSIX):
   write, _exit, waitpid, kill, sigprocmask... — cấm printf/stderr:
   stdio lock không reentrant → deadlock nếu signal ngắt đúng lúc
   main cũng đang trong printf (xem mục 5 Reentrancy). */
static void awrite(const char *s) {
    size_t n = 0;
    while (s[n]) n++;
    ssize_t r = write(STDERR_FILENO, s, n); /* write() = async-signal-safe */
    (void)r;
}
static void awrite_uint(unsigned v) {
    char b[16];
    int i = (int)sizeof(b);
    b[--i] = '\0'; /* tự viết số — snprintf cũng KHÔNG có trong danh sách safe */
    do { b[--i] = (char)('0' + v % 10); v /= 10; } while (v > 0);
    awrite(b + i);
}

void on_sigchld(int sig) {
    (void)sig;
    int status;
    pid_t pid;
    // WNOHANG: không block — chỉ reap child nào ĐÃ kết thúc
    while ((pid = waitpid(-1, &status, WNOHANG)) > 0) {
        live_children--;
        // printf bị cấm trong handler — thay bằng write(STDERR_FILENO, ...)
        awrite("[reap] child ");
        awrite_uint((unsigned)pid);
        awrite(" exited, status=");
        awrite_uint((unsigned)WEXITSTATUS(status));
        awrite("\n");
    }
}

int main(void) {
    struct sigaction sa;
    sa.sa_handler = on_sigchld;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_RESTART | SA_NOCLDSTOP; // restart syscall bị ngắt, không nhận SIGCHLD khi child Stop
    sigaction(SIGCHLD, &sa, NULL);

    for (int i = 0; i < 3; i++) {
        pid_t pid = fork();
        if (pid == 0) {
            usleep(100000 * (i + 1)); // 100ms, 200ms, 300ms
            _exit(i + 1);
        }
        live_children++;
        printf("[parent] spawned child %d (live=%d)\n", pid, live_children);
    }

    while (live_children > 0) {
        pause(); // chờ signal — tránh busy loop
    }
    printf("[parent] all children reaped, no zombie left\n");
    return 0;
}
```

**Cách chạy & verify không còn zombie:**

```bash
gcc -Wall -o sigchld_reaper sigchld_reaper.c
./sigchld_reaper &
sleep 0.2
ps -o pid,stat,cmd -p $(pgrep -P $! | tr '\n' ',' | sed 's/,$//') 2>/dev/null || echo "(không còn child — đã reap)"
wait
```

**Expected output (minh họa):**

```
[parent] spawned child 12350 (live=1)
[parent] spawned child 12351 (live=2)
[parent] spawned child 12352 (live=3)
[reap] child 12351 exited, status=1   # thứ tự tùy scheduler
[reap] child 12352 exited, status=2
[reap] child 12350 exited, status=3
[parent] all children reaped, no zombie left
```

> Lưu ý: dòng `[reap]` ghi qua **stderr** bằng `write()` (async-signal-safe), dòng `[parent]` qua **stdout** bằng `printf` — trên terminal cùng hiện ra xen kẽ như trên; nếu redirect stdout ra file riêng thì thứ tự 2 dòng có thể khác.

**Giải thích:**

- SIGCHLD **default action = Ign** — kernel vẫn báo, nhưng nếu parent không `wait()`, entry trong process table của child giữ lại (state Z = zombie) để parent **đọc exit status sau này**.
- `waitpid(-1, ..., WNOHANG)` trong handler = reap tất cả child đã chết mà không block. Vòng `while` bọc ngoài vì **mỗi SIGCHLD có thể gộp nhiều child** (standard signals không queue — nếu 3 child chết cùng lúc, handler có thể chỉ chạy 1 lần).
- **Không `printf` trong handler:** printf/stderr giữ stdio lock không reentrant → deadlock nếu signal ngắt đúng lúc main đang in (PART 5 Reentrancy). Handler chỉ dùng `write(STDERR_FILENO, ...)` + tự viết số — đúng danh sách async-signal-safe của POSIX. Cách khác: handler chỉ set `volatile sig_atomic_t` flag, main loop xử lý (pattern mục 5/6).
- `SA_NOCLDSTOP` tránh bị quấy rầy khi child chỉ *dừng* (SIGSTOP), chưa chết.

### 3.3 C — Tạo zombie và quan sát bằng ps (chạy được)

```c
// zombie_demo.c
// Build: gcc -o zombie_demo zombie_demo.c
// Run: ./zombie_demo &
//      ps -o pid,ppid,stat,cmd -p $CHILD   # cột STAT sẽ có 'Z'

#include <stdio.h>
#include <unistd.h>

int main(void) {
    pid_t pid = fork();
    if (pid == 0) {
        printf("[child ] %d — ra doi ngay, parent KHONG wait\n", getpid());
        _exit(0); // child chết, nhưng parent KHÔNG wait
    }
    printf("[parent] child %d da chet — toi KHONG waitpid. Sleep 30s de zombie ton tai.\n", pid);
    printf("[parent] chay: ps -o pid,ppid,stat,cmd -p %d  (STAT = Z)\n", pid);
    sleep(30);
    printf("[parent] gio moi reap\n");
    return 0;
}
```

**Cách chạy:**

```bash
gcc -o zombie_demo zombie_demo.c
./zombie_demo &
sleep 0.3
CHILD=$(pgrep -P $! zombie_demo)
ps -o pid,ppid,stat,cmd -p $CHILD
# Expected: STAT = Z (zombie), cmd = [zombie_demo] <defunct>
```

**Expected output:**

```
  PID  PPID STAT CMD
12401 12400 Z    [zombie_demo] <defunct>
```

### 3.4 C — File Descriptors: dup2 redirect stdout (chạy được)

```c
// fd_dup2_demo.c
// Build: gcc -o fd_dup2_demo fd_dup2_demo.c
// Run: ./fd_dup2_demo

#include <stdio.h>
#include <fcntl.h>
#include <unistd.h>

int main(void) {
    printf("Cau nay IN ra terminal (stdout = fd 1)\n");

    int fd = open("/tmp/fd_demo.txt", O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) { perror("open"); return 1; }

    // Đóng fd 1 (stdout), rồi dup2 fd -> 1: "stdout giờ trỏ vào file"
    close(1);
    if (dup2(fd, 1) < 0) { perror("dup2"); return 1; }
    close(fd); // bản copy trong table giờ thừa

    printf("Cau nay IN vao file /tmp/fd_demo.txt (van dung printf!)\n");
    // fd 1 giờ là file — mọi write(1, ...) đều vào file

    close(1);
    fprintf(stderr, "Sau close(1): write(1) that bai (EBADF), dung stderr\n");
    return 0;
}
```

**Cách chạy:**

```bash
gcc -o fd_dup2_demo fd_dup2_demo.c
./fd_dup2_demo
echo "--- noi dung file ---"; cat /tmp/fd_demo.txt
```

**Expected output:**

```
Cau nay IN ra terminal (stdout = fd 1)
Sau close(1): write(1) that bai (EBADF), dung stderr
--- noi dung file ---
Cau nay IN vao file /tmp/fd_demo.txt (van dung printf!)
```

**Giải thích:** `printf` chỉ là library gọi `write(1, ...)`. **Không có "stdout" trong kernel** — chỉ có fd table của process, mỗi entry trỏ tới một *open file description* (vị trí trong file, flags). `dup2(old, new)` = "đóng new nếu cần, rồi tạo bản copy của old tại ô new" — đây chính là cơ chế đằng sau shell `>` và `|`. Lưu ý: sau `close(1)`, printf vào stdout sẽ fail (EBADF) — thông báo cuối được ghi qua stderr để thấy rõ.

**Caveat khi dup2 với TTY:** demo trên trỏ stdout vào *file*; còn nếu new fd là TTY thì `dup2` **chỉ sửa fd table, không đổi session/job control** — controlling terminal, foreground process group và SIGHUP khi TTY đóng là state của *session* (kernel), không phải của fd. Hậu quả: daemon muốn "mở lại terminal" phải `open("/dev/tty")` (thất bại nếu đã mất controlling TTY) chứ không dup2 được từ fd khác; và mọi fd cùng trỏ TTY vẫn qua chung **line discipline** (echo, canonical mode) — muốn tắt echo phải `tcsetattr()` trên TTY fd, dup2 không làm gì tương tự. Ngoài ra sau `dup2(file, 1)` thì `isatty(1)` trả false (nhiều program dùng cờ này để tự bật màu/tương tác) — dup2 đổi hành vi program con, không chỉ đổi nơi ghi.

### 3.5 C — epoll echo server 10,000 connections (chạy được)

```c
// epoll_echo.c — Linux-only, epoll edge-triggered
// Build: gcc -O2 -Wall -o epoll_echo epoll_echo.c
// Run: ./epoll_echo 8080

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/epoll.h>
#include <sys/socket.h>
#include <netinet/in.h>

#define MAX_EVENTS 256
#define BACKLOG 1024

static void set_nonblocking(int fd) {
    int fl = fcntl(fd, F_GETFL, 0);
    fcntl(fd, F_SETFL, fl | O_NONBLOCK);
}

int main(int argc, char **argv) {
    int port = argc > 1 ? atoi(argv[1]) : 8080;

    int lfd = socket(AF_INET, SOCK_STREAM, 0);
    int opt = 1;
    setsockopt(lfd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
    struct sockaddr_in addr = {
        .sin_family = AF_INET,
        .sin_port = htons(port),
        .sin_addr.s_addr = htonl(INADDR_ANY)
    };
    if (bind(lfd, (struct sockaddr *)&addr, sizeof(addr)) < 0) { perror("bind"); return 1; }
    listen(lfd, BACKLOG);
    set_nonblocking(lfd);

    int epfd = epoll_create1(0);
    struct epoll_event ev = { .events = EPOLLIN | EPOLLET, .data.fd = lfd };
    epoll_ctl(epfd, EPOLL_CTL_ADD, lfd, &ev);

    struct epoll_event events[MAX_EVENTS];
    char buf[4096];
    printf("epoll echo server listening on :%d\n", port);

    for (;;) {
        int n = epoll_wait(epfd, events, MAX_EVENTS, -1);
        for (int i = 0; i < n; i++) {
            int fd = events[i].data.fd;
            if (fd == lfd) {
                // ET: phải accept đến EAGAIN
                for (;;) {
                    int cfd = accept(lfd, NULL, NULL);
                    if (cfd < 0) break;
                    set_nonblocking(cfd);
                    struct epoll_event cev = { .events = EPOLLIN | EPOLLET | EPOLLRDHUP, .data.fd = cfd };
                    epoll_ctl(epfd, EPOLL_CTL_ADD, cfd, &cev);
                }
            } else if (events[i].events & (EPOLLIN | EPOLLRDHUP)) {
                // ET: phải read đến EAGAIN
                for (;;) {
                    ssize_t r = read(fd, buf, sizeof(buf));
                    if (r > 0) {
                        write(fd, buf, r); // echo
                    } else if (r == 0 || (r < 0 && errno != EAGAIN)) {
                        epoll_ctl(epfd, EPOLL_CTL_DEL, fd, NULL);
                        close(fd);
                        break;
                    } else break; // r < 0 && errno == EAGAIN
                }
            }
        }
    }
}
```

**Cách chạy (test với 10,000 connections):**

```bash
gcc -O2 -Wall -o epoll_echo epoll_echo.c
./epoll_echo 8080 &
sleep 0.5
# 10,000 connection đồng thời (ulimit phải đủ)
ulimit -n 65535
for i in $(seq 1 10000); do
  (exec 3<>/dev/tcp/127.0.0.1/8080; printf 'ping\n' >&3; read -r _ <&3) &
done; wait
# Đo memory của server
ps -o pid,rss,cmd -C epoll_echo
```

**Expected output (minh họa):**

```
epoll echo server listening on :8080
  PID   RSS CMD
 1501  4212 epoll_echo        # RSS ~4MB — KHÔNG có thread/connection nào cả
```

**Giải thích:** mỗi connection chỉ tốn 1 struct trong kernel epoll tree + buffer đọc, **không thread, không stack 1–8MB**. Edge-triggered yêu cầu loop đọc/accept đến `EAGAIN` — nếu không, data còn sót mà `epoll_wait` không báo lại → deadlock âm thầm (xem PART 8).

### 3.6 Java 17 — ProcessBuilder + đọc /proc (chạy được)

```java
// ProcModelDemo.java
// Build: javac ProcModelDemo.java
// Run: java ProcModelDemo

import java.io.*;
import java.nio.file.*;
import java.util.concurrent.TimeUnit;

public class ProcModelDemo {
    public static void main(String[] args) throws Exception {
        long t0 = System.nanoTime();

        // 1) Spawn process con — dưới lớp vỏ là fork()+execve()
        ProcessBuilder pb = new ProcessBuilder("bash", "-c",
            "echo hello-from-child; echo child-pid=$$");
        pb.redirectErrorStream(true);
        Process child = pb.start();

        // 2) "Everything is a file": đọc /proc/self/fd của CHÍNH process này
        System.out.println("[java] pid = " + ProcessHandle.current().pid());
        try (var fds = Files.list(Path.of("/proc/self/fd"))) {
            System.out.println("[java] open fds = " + fds.count());
        }

        // 3) Đọc output con qua pipe (fd 1 của child nối vào pipe của parent)
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(child.getInputStream()))) {
            br.lines().forEach(l -> System.out.println("[child] " + l));
        }

        // 4) Reap: waitFor() = waitpid() — nếu không gọi, child thành zombie
        boolean done = child.waitFor(5, TimeUnit.SECONDS);
        System.out.println("[java] exited=" + done + ", code=" + child.exitValue());
        System.out.println("[java] total ms = " + (System.nanoTime() - t0) / 1_000_000);
    }
}
```

**Cách chạy:**

```bash
javac ProcModelDemo.java && java ProcModelDemo
```

**Expected output (minh họa):**

```
[java] pid = 15234
[java] open fds = 23
[child] hello-from-child
[child] child-pid=15235
[java] exited=true, code=0
[java] total ms = 87
```

**Giải thích:** `ProcessBuilder.start()` = `fork()` + `execve("bash", ...)` (qua `posix_spawn` optimization trên một số JVM, nhưng semantics giống). `Process.waitFor()` chính là `waitpid()` — **JVM không auto-reap**; nếu bạn `start()` 10,000 process mà không `waitFor`/`onExit`, zombie tích lũy. `ProcessHandle` (Java 9+) cho phép enumerate cả process tree.

### 3.7 TypeScript/Node.js — child_process + event loop epoll (chạy được)

```ts
// child_fork_demo.ts
// Chạy: npx tsx child_fork_demo.ts   (hoặc: tsc && node child_fork_demo.js)

import { spawn } from "node:child_process";
import { totalmem } from "node:os";
import type { Socket } from "node:net";

function run(cmd: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // spawn = fork()+execve(); stdio là pipe (fd) nối parent↔child
    const p = spawn("bash", ["-c", cmd]);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code: code ?? -1, out: out.trim() }));
    // Không cần 'exit' handler để reap: Node/libuv tự gọi waitpid khi child exit
  });
}

async function main() {
  const { out } = await run("echo node-child-pid=$$; ps -o rss= -p $$");
  console.log("[child]", out.replace(/\n/g, " | "));

  // Event loop của Node = libuv trên Linux dùng epoll (level-triggered mặc định)
  const t0 = Date.now();
  const sockets: Socket[] = [];
  const net = await import("node:net");
  const server = net.createServer((s) => s.pipe(s)).listen(9090);

  await Promise.all(
    Array.from({ length: 10_000 }, () =>
      new Promise<void>((res) => {
        const c = net.connect(9090, "127.0.0.1", () => {
          sockets.push(c);
          res();
        });
        c.on("error", () => res()); // server chưa accept kịp cũng không sao
      })
    )
  );
  console.log(
    `[node] 10k connects in ${Date.now() - t0}ms, ` +
      `heap=${Math.round(process.memoryUsage().heapUsed / 1e6)}MB`
  );
  console.log(`[node] total mem=${Math.round(totalmem() / 1e6)}MB`);
  sockets.forEach((s) => s.destroy());
  server.close();
}

main();
```

**Cách chạy:**

```bash
npm i -D tsx typescript @types/node
npx tsx child_fork_demo.ts
```

**Expected output (minh họa):**

```
[child] node-child-pid=16002 | 9840
[node] 10k connects in 612ms, heap=18MB
[node] total mem=16777MB
```

**Giải thích:** Node **không** tạo thread per connection — `net.Server` đăng ký listen-socket vào epoll của libuv, một event loop duy nhất multiplex hàng nghìn socket. `spawn` vẫn là OS process: mỗi `bash -c` là 1 fork+exec thật, và libuv tự reap (không zombie). Đây là bằng chứng runtime-level cho completion criteria.

---

## PART 4 — First Principles

### Nguyên lý 1 — Process = Resource bundle + Execution context

Kernel không có khái niệm "program". Khi `fork()` thành công, kernel cấp một `task_struct` mới chứa: page tables (bản copy/COW), file descriptor table, signal handlers/mask, cwd, uid/gid, và một **thread of execution** (register state, kernel stack). Program text được chia sẻ *read-only* qua page cache — chỉ **metadata mới bị nhân bản**, không phải toàn bộ 4GB heap.

### Nguyên lý 2 — fork = "nhân bản trạng thái", exec = "thay thế trạng thái"

Hai phép tách bớt vì chúng tách hai loài biến đổi khác nhau: **tạo process mới** (thêm node vào process tree) và **chạy program mới** (đổi nội dung execution). Gộp thành 1 syscall (như `CreateProcess` trên Windows) khiến mọi thứ qua lại qua đường fork — Unix chọn tách để shell có thể `fork; exec; setup pipe; close fd` linh hoạt từng bước.

### Nguyên lý 3 — Signal = software interrupt với 3 câu hỏi

Mỗi signal trả lời: (1) **ai gửi** (kernel cho SIGCHLD/SIGSEGV, process khác cho kill(), chính nó cho raise()), (2) **khi nào được giao** — giữa 2 instruction, và nếu blocked thì queue (real-time signals) hoặc mất (standard signals gộp), (3) **giao cho ai** — thread nào trong process không block signal đó. Handler chạy trên **cùng stack** như code thường → reentrancy là vấn đề, không phải chi tiết.

### Nguyên lý 4 — Zombie = "biên lai chưa lấy"

Exit status của child phải được parent đọc (để biết exit code, signal). Kernel giữ 1 slot process table cho đến khi parent `wait()`. Đây là **IPC tối thiểu**: truyền 1 integer từ con sang cha. Orphan thì ngược lại: không còn ai quan tâm → init (PID 1) *vẫn* phải reap (vì init là người nhận "biên lai" cuối cùng), nên orphan không bao giờ tồn tại vĩnh viễn trên systemd.

### Nguyên lý 5 — epoll = "kernel notify, không phải userspace poll"

`select/poll` hỏi kernel mỗi lần: "fd nào sẵn sàng?" → O(n) scan, copy bitmap mỗi syscall. `epoll` **đảo ngược quyền sở hữu**: đăng ký fd vào cấu trúc dữ liệu của kernel (red-black tree + ready list), kernel push sự kiện khi fd đổi trạng thái → O(1) mỗi event, không phụ thuộc n. Đây là hình thái chung của optimization: **chuyển từ pull sang push, từ stateless query sang stateful subscription**.

---

## PART 5 — Deep Technical Exploration

### 5.1 fork/exec chi tiết

**Copy-on-Write (COW):** sau fork, page table của child trỏ vào cùng physical pages với **bit read-only**. Khi ai đó ghi, fault → kernel copy trang đó cho writer. Kết quả: `fork()` trên process 4GB heap chỉ mất vài ms và vài MB RSS, không phải 4GB. (Trừ khi parent vừa `memset` cả heap — COW vẫn copy khi *ai đó* ghi, và allocator có thể touch mọi trang.)

**6 biến thể exec:**

| Hàm | PATH search | Nhận env riêng | Kiểu args | Ghi chú |
|---|---|---|---|---|
| `execl(path, arg0, ..., NULL)` | không | không (inherit) | list varargs | tiện cho argv cố định |
| `execv(path, argv[])` | không | không | mảng | "v" = vector |
| `execle(path, ..., envp[])` | không | có | list | "e" = environment |
| `execve(path, argv[], envp[])` | không | có | mảng | **syscall gốc duy nhất** |
| `execlp(file, ..., NULL)` | **có** | không | list | "p" = PATH |
| `execvp(file, argv[])` | **có** | không | mảng | shell hay dùng |

Tất cả wrapper khác đều `execve` syscall. **exec không trả về khi thành công** — vì address space đã bị thay, instruction pointer giờ nằm trong binary mới. Return -1 + errno chỉ khi fail (ENOENT, EACCES, ENOEXEC...).

**Điều giữ lại qua exec:** PID, PPID, process group, session, controlling terminal, ruid/euid, signal dispositions (mọi handler thành default — handler là code, code đã bị xóa), open fds **trừ cái nào set FD_CLOEXEC**. Đó là lý do `O_CLOEXEC` (open flag) và `FD_CLOEXEC` (fcntl) tồn tại: tránh fd rò rỉ vào program con (ví dụ: fd listening socket của server bị `bash` trong `system()` thừa hưởng → port "bị giữ" khi con treo).

### 5.2 Signals chi tiết

**Synchronous vs asynchronous:**

- **Sync (trap):** generated *bởi* instruction đang chạy — SIGSEGV (deref NULL), SIGFPE, SIGILL, SIGBUS, SIGTRAP. Handler chạy ngay sau faulting instruction → giống exception handling của Java/C#.
- **Async:** đến từ bên ngoài — SIGINT (Ctrl-C), SIGTERM, SIGCHLD, SIGIO. Không thể dự đoán bằng cách đọc code.

**Bảng default actions (POSIX):**

| Signal | Default | Ý nghĩa thực tế |
|---|---|---|
| SIGINT/SIGTERM/SIGHUP | Term | Ctrl-C, kill mặc định, ssh disconnect |
| SIGKILL | Term | **Không thể catch/block** — escape hatch cuối |
| SIGSTOP/SIGTSTP | Stop | Dừng (không catch được STOP) |
| SIGCONT | Cont | Tiếp tục |
| SIGCHLD | Ign | Child đổi state — nhưng Ign ≠ "không cần làm gì" (xem 5.3) |
| SIGSEGV/SIGILL/SIGBUS | Core | Fault — tạo core dump |
| SIGPIPE | Term | Write vào pipe/socket đã đóng (default *kill* server! → hay dùng `MSG_NOSIGNAL` hoặc ignore) |
| SIGUSR1/2 | Term | Tự định nghĩa cho app |

**Race check-then-act:** code `if (flag) work();` với `flag` set trong handler — signal có thể đến **ngay giữa** check và work, hoặc work bị ngắt giữa chừng. Giải pháp: `sigprocmask` block signal quanh critical section, hoặc `pselect/sigwaitinfo` (đảo ngược: chính code *chờ* signal thay vì bị ngắt).

**Reentrancy:** handler chạy trên stack của thread bị ngắt → nếu handler gọi `printf` trong khi `printf` đang chạy ở main → deadlock (stdio lock không reentrant). Quy tắc POSIX async-signal-safe: chỉ `write, _exit, kill, waitpid, sigprocmask...` — **cấm** malloc, printf, pthread_mutex_lock. Làm gì đó phức tạp: set `sig_atomic_t` flag, xử lý ở main loop.

### 5.3 Zombie/Orphan chi tiết

**Zombie lifecycle:** child `_exit()` → kernel giữ task_struct (state Z) → parent nhận SIGCHLD → parent `waitpid()` → table entry giải phóng. Nếu parent không wait: **zombie tồn tại vô hạn**, chiếm PID. PID exhaustion (pid_max = 32768 mặc định, hay hơn 4 triệu với `kernel.pid_max`) → `fork()` fail `EAGAIN` → **server không thể spawn gì nữa** — đúng failure mode của câu chuyện mở bài (47 zombie từ health-check script).

**Khi nào parent chết trước:** child được **reparent** đến:

- PID 1 của PID namespace (init/systemd), hoặc
- **subreaper** đã `prctl(PR_SET_CHILD_SUBREAPER, 1)` — systemd dùng cơ chế này để quản lý tree services; mỗi daemon được systemd nhận làm "con nuôi" khi parent trung gian chết.

PID 1 có *nghĩa vụ* reap (nếu không, *toàn bộ system* đầy zombie) — nên orphan **không** phải vấn đề vĩnh viễn. Vấn đề thật: orphan *đang chạy* tiếp tục giữ fd, network connection, lock — chúng thành "background work không ai quản lý".

**Double-fork daemonize (cổ điển):**

```
fork() → child tiếp tục
child: setsid()          # thoát controlling terminal, thành leader mới
child: fork() again      # grandchild
child thứ nhất _exit()   # grandchild mất parent trực tiếp → reparent về init
grandchild: chdir, umask, close fds, loop chính
```

Kết quả: daemon không còn terminal làm control (nhận SIGHUP khi logout), và không bao giờ trở thành zombie vì init reaping ngay.

### 5.4 File Descriptors chi tiết

**3 tầng:** `fd table` (per-process, index 0..1023 hay `RLIMIT_NOFILE`) → `open file description` (shared: offset, flags O_APPEND...) → `inode/socket`. Hai process fork: **chia sẻ** open file description (offset socket cùng di chuyển — `sendfile` dựa vào đây), nhưng có **bảng fd riêng**.

- `dup(fd)` → ô trống thấp nhất trỏ vào cùng description.
- `dup2(old, new)` → atomic "close new + copy old" (atomicity quan trọng: nếu không atomic, có cửa sổ fd mới bị close bởi signal handler khác).
- `dup3` = dup2 + thêm flag `O_CLOEXEC` cho fd mới (tránh race: giữa dup2 và fcntl set CLOEXEC, nếu exec xảy ra → fd rò rỉ).

**/proc/self/fd:** symlink farm liệt kê mọi fd — `ls -l /proc/self/fd` là cách "nhìn thấy" process model đang mở gì. Node/Java "lấy fd 0/1/2" khi spawn, chính là thao tác trên bảng này.

**"Everything is a file":** socket, pipe, epoll instance, signalfd, timerfd, eventfd — tất cả trả về fd. Vì vậy: truyền fd qua unix socket (`SCM_RIGHTS`), redirect bằng dup2, wait readiness bằng epoll — **một bộ API thống nhất cho mọi loại I/O**. Đây là lý do epoll có thể theo dõi fd socket, fd pipe, fd timer cùng lúc.

### 5.5 epoll chi tiết

**API 3 lệnh:**

- `epoll_create1(0)` → fd của epoll instance (và đây cũng *là* fd — có thể dup/đóng).
- `epoll_ctl(epfd, EPOLL_CTL_ADD/MOD/DEL, fd, &event)` — thay đổi subscription.
- `epoll_wait(epfd, events, maxevents, timeout)` — trả về *chỉ* fd đang ready.

**Level-triggered (mặc định) vs Edge-triggered (EPOLLET):**

| | Level-Triggered | Edge-triggered |
|---|---|---|
| Báo khi | fd **còn** ready (mỗi epoll_wait) | **chỉ lần đầu** fd chuyển sang ready |
| Bắt buộc đọc hết? | Không — có thể đọc 1 phần, quay lại còn báo | **Có** — phải loop đến EAGAIN |
| Ngủ quên data? | Không | Có (nếu không drain → data kẹt, không báo lại) |
| Số epoll_wait | Nhiều hơn | Ít hơn — hợp với busy event loop |

**EPOLLONESHOT:** fd chỉ báo 1 lần sau ADD/MOD → sau khi 1 thread xử lý xong, phải `MOD` lại để "kích hoạt". Kết hợp non-blocking fd = **thread pool an toàn**: mỗi fd chỉ 1 thread xử lý tại 1 thời điểm, không 2 thread cùng đọc 1 socket.

**EPOLLEXCLUSIVE** (Linux 4.5+): khi N thread cùng `epoll_wait` trên cùng epoll với nhiều listen socket, chỉ 1 thread được đánh thức mỗi event → tránh "thundering herd" của accept.

**Tại sao Apache thua Nginx ở C10K:**

- **Apache prefork/worker:** 1 process hoặc 1 thread per connection. 10,000 conn → 10,000 × (stack 1–8MB + kernel task_struct) → hàng GB RSS, context switch O(n), và limit thread/process. (Apache 2.4 `event` MPM đã cải thiện bằng epoll cho keep-alive, nhưng mô hình gốc vẫn nặng.)
- **Nginx worker:** vài worker (thường = số core), mỗi worker 1 epoll loop, 10,000 conn = 10,000 entry trong epoll tree. RSS ~vài MB/worker. Non-blocking + ET: 1 thread không bao giờ chờ I/O → không cần 10,000 thread.

Cùng workload, khác **mô hình tương tác với kernel**: pull-per-thread (blocking syscall) vs push-per-event (epoll).

### 5.6 clone() vs fork() — gốc thật của pthread

**fork() chỉ là wrapper:** trên Linux, `fork()` ≈ `clone(SIGCHLD)` (copy page table, tách address space), `vfork()` = `clone(CLONE_VM | CLONE_VFORK | SIGCHLD)`. Primitive gốc là **`clone(flags, stack, ...)`** — cho phép chọn *cái gì chia sẻ* với process con thay vì "chia sẻ tất cả hay nhân bản tất cả".

| Flag | Ý nghĩa | fork() | pthread | vfork() |
|---|---|---|---|---|
| `CLONE_VM` | chia sẻ address space (tắt COW — ghi là ghi chung) | không | **có** | **có** |
| `CLONE_FILES` | chia sẻ fd table | không | **có** | không |
| `CLONE_FS` | chia sẻ cwd/root/umask | không | **có** | không |
| `CLONE_SIGHAND` | chia sẻ signal handlers + mask | không | **có** | không |
| `CLONE_THREAD` | cùng thread group, cùng TGID (không phải "con") | không | **có** | không |
| `CLONE_SYSVSEM` | chia sẻ semaphore undo list | không | **có** | không |
| `CLONE_VFORK` | block parent cho tới khi child exec/exit | không | không | **có** |
| `SIGCHLD` | gửi SIGCHLD khi exit | **có** | không | có |

`pthread_create()` trên Linux/glibc chính là:

```
clone(CLONE_VM|CLONE_FS|CLONE_FILES|CLONE_SIGHAND|CLONE_THREAD|
      CLONE_SYSVSEM|CLONE_SETTLS|CLONE_PARENT_SETTID|CLONE_CHILD_CLEARTID,
      stack_top, ...)
```

- `CLONE_THREAD`: cùng TGID → **không** có "child" để báo SIGCHLD; `pthread_join` chờ bằng futex (`CLONE_CHILD_CLEARTID` — kernel ghi 0 vào `tid` khi thread chết, signal futex đang chờ).
- `CLONE_SETTLS`: ghi thread-local storage (địa chỉ `%fs`/`%gs` base riêng cho mỗi thread).
- Container thật sự còn thêm namespace: `runc` dùng `clone3` với `CLONE_NEWPID|CLONE_NEWNS|CLONE_NEWNET|CLONE_NEWUTS|CLONE_NEWIPC|CLONE_NEWUSER|CLONE_INTO_CGROUP`.

**Code nhỏ — bằng chứng CLONE_VM (chạy được):**

```c
// clone_flags_demo.c
// Build: gcc -pthread -o clone_flags_demo clone_flags_demo.c
// Trace: strace -f -e clone ./clone_flags_demo

#include <stdio.h>
#include <pthread.h>
#include <unistd.h>

static int shared = 0;
static void *inc(void *arg) { (void)arg; shared++; return NULL; }

int main(void) {
    printf("before: shared=%d, pid=%d\n", shared, getpid());
    pthread_t t;
    pthread_create(&t, NULL, inc, NULL);
    pthread_join(t, NULL);
    // Nếu là fork: child có bản copy → in 1, parent in 0.
    // Với CLONE_VM: ghi chung → in 1.
    printf("after : shared=%d (CLONE_VM — ghi chung address space)\n", shared);
    return 0;
}
```

**Expected strace (minh họa — flags là thứ quan trọng):**

```
# pthread_create:
clone(child_stack=0x7f..., flags=CLONE_VM|CLONE_FS|CLONE_FILES|CLONE_SIGHAND|
     CLONE_THREAD|CLONE_SYSVSEM|CLONE_SETTLS|CLONE_PARENT_SETTID|CLONE_CHILD_CLEARTID) = 15432

# fork() tương ứng (đối chiếu):
clone(child_stack=0x7f..., flags=SIGCHLD) = 15433
```

```mermaid
flowchart TD
    C[clone flags, stack — primitive goc] --> F[fork = clone SIGCHLD + copy_mm COW]
    C --> V[vfork = CLONE_VM + CLONE_VFORK]
    C --> T[pthread_create = CLONE_VM FILES FS SIGHAND THREAD SETTLS ...]
    C --> R[runc clone3 = them CLONE_NEWPID NEWNS NEWNET NEWUSER CLONE_INTO_CGROUP]
    F -->|"tach address space"| F2[2 process, memory copy-on-write]
    T -->|"chia sẻ VM + thread group"| T2[1 process, N thread, chung fd table]
    R -->|"đóng gói namespace + throttle cgroup"| R2[Container]
```

### 5.7 CFS scheduler + OOM killer — 2 "sự cố hệ thống" hay gặp

**CFS (Completely Fair Scheduler) — 1 dòng:** mỗi task mang `vruntime` (CPU time đã chạy, chia theo weight của nice/`cpu.weight`), scheduler luôn chọn task có **vruntime nhỏ nhất** → "công bằng" kiểu weighted fair queueing, không timeslice cứng như scheduler đời cũ.

Hệ quả thực tế: 2 process nice=0 chạy song song trên 1 core sẽ ~50/50; process nice=19 được weight nhỏ hơn nhiều → ít CPU hơn. Trong cgroup, `cpu.weight` (hoặc `cpu.max` quota) override nice riêng cho nhóm — đây là chỗ Docker/K8s "giữ" app.

**OOM killer — khi nào bị trigger:**

1. **System-level:** `__alloc_pages` fail sau khi reclaim cả anonymous + file cache và swap hết/không có → kernel chọn victim rồi **SIGKILL** (không catch, không graceful).
2. **Cgroup-level:** chạm `memory.max` → reclaim *trong cgroup* không đủ → OOM **chỉ trong cgroup đó** (không giết cả máy) — đây là thứ container dùng.
3. **Chọn victim:** `oom_score ≈ (RAM đang dùng / tổng RAM)` điều chỉnh bởi `oom_score_adj` (−1000..1000). `oom_score_adj = -1000` (OOM_SCORE_ADJ_MIN) = **bị bỏ qua** — DB cache / OOM-protected process hay đặt ở mức này.

```bash
# Quan sát & điều khiển OOM
dmesg | grep -i "killed process"        # "Out of memory: Killed process 1234 (app)"
cat /proc/$(pidof app)/oom_score        # điểm hiện tại (0..1000+)
echo -500 > /proc/$(pidof app)/oom_score_adj   # giảm xác suất bị chọn
grep oom_kill /sys/fs/cgroup/<path>/memory.events   # cgroup v2: số lần OOM kill
```

Triệu chứng quen thuộc: process "tự nhiên biến mất" với exit code **137** (= 128 + 9 SIGKILL) — không phải bug code bạn, mà là kernel dọn RAM. Phân biệt với segfault (139 = 128+11 SIGSEGV).

### 5.8 cgroups v2 — tầng tài nguyên đằng sau container

**Container = 3 lớp:** namespace (đóng gói *view*: pid/net/mnt/uts/ipc/user) + **cgroup** (throttle *tài nguyên*) + capability/seccomp (quyền). Namespace không giới hạn RAM/CPU — thứ giới hạn là cgroup.

**cgroup v2** (unified hierarchy, systemd dùng làm mặc định): một cây duy nhất tại `/sys/fs/cgroup`, mọi controller (`cpu`, `memory`, `io`, `pids`...) gắn trên cùng mount.

```bash
# Tạo cgroup và limit — runc/Docker làm y hệt phía dưới
mkdir /sys/fs/cgroup/demo
echo "100000 100000" > /sys/fs/cgroup/demo/cpu.max    # quota 100ms / period 100ms = 1 CPU
echo "268435456"     > /sys/fs/cgroup/demo/memory.max  # hard limit 256MB
echo "268435456"     > /sys/fs/cgroup/demo/memory.high # soft: throttle trước khi OOM
echo $PID > /sys/fs/cgroup/demo/cgroup.procs           # đưa process vào cgroup

# Chạm memory.max → reclaim không đủ → OOM kill trong cgroup:
grep oom_kill /sys/fs/cgroup/demo/memory.events
```

| File | Ý nghĩa | Dịch sang Kubernetes |
|---|---|---|
| `cpu.max` = `"MAX PERIOD"` (µs) | tối đa MAX µs CPU mỗi PERIOD µs | `resources.limits.cpu: "1"` |
| `memory.max` | hard limit → OOM kill khi vượt | `resources.limits.memory: 256Mi` → pod **OOMKilled** (exit 137) |
| `memory.high` | soft limit: throttle trước, không giết | (ít expose trực tiếp) |
| `memory.events` (`oom_kill`) | counter OOM trong cgroup | metric `container_oom` / kubelet event |
| `pids.max` | giới hạn số process/thread | tránh fork bomb trong pod |

**CPU throttling — "CPU còn idle nhưng app chậm":** quá `cpu.max` quota mỗi period, cgroup bị *đóng băng* tới period kế tiếp dù core còn rảnh → latency p99 spike. Đây là lý do K8s limit CPU thấp gây "đứng hình" khó chẩn đoán — `cpu.stat` trong cgroup có cột `nr_throttled`/`throttled_usec` để đo.

### 5.9 io_uring — khi epoll không còn đủ

**Vấn đề của epoll:** epoll chỉ báo *readiness* — mỗi I/O vẫn là 1 syscall riêng (`read`/`write`/`accept`). 10k thao tác ≈ 10k syscall + context switch (epoll_wait + N×read/write).

**io_uring (Linux 5.1+, 2019):** 2 **ring buffer shared** giữa userspace và kernel (mmap, không copy descriptor mỗi lần):

- **SQ (Submission Queue):** user ghi hàng loạt *SQE* (thao tác: read, write, accept, timeout, send...) vào ô trống → `io_uring_enter()` submit batch (hoặc kernel thread **SQPOLL** poll SQ tự động → gần như 0 syscall).
- **CQ (Completion Queue):** kernel ghi kết quả (kèm `user_data` để map về request) — user đọc CQ, không blocked trong syscall nào.

| | epoll | io_uring |
|---|---|---|
| Mô hình | notify readiness → **bạn** read/write (syscall riêng mỗi bên) | submit I/O vào SQ → kernel xử lý async → đọc CQ |
| Syscall/event | ≥2 (`epoll_wait` + `read`) | batch: 1 `io_uring_enter` cho N SQE (SQPOLL: ~0) |
| Non-blocking | **bắt buộc** (nhất là ET) | không bắt buộc — kernel tự chờ I/O |
| Mới/mẻ | 2002, mọi runtime đều có | 5.1+, cần kernel mới + liburing |
| Debug | quen, strace dễ | ít tool, bug kernel hiếm nhưng khó hơn |

**Khi nào dùng:**

- **io_uring:** I/O volume cực cao (proxy, DB storage engine, NVMe io, batch networking), muốn giảm syscall overhead và latency tail.
- **epoll:** đủ cho hầu hết web server/event loop (Node, Nginx, Netty, Go runtime trên Linux vẫn epoll/kqueue); ecosystem đã trưởng thành, dễ debug, không cần kernel mới.

```c
// uring_echo_min.c — sơ đồ tối giản liburing: submit batch, đọc CQ
// Build: apt install liburing-dev; gcc -O2 -o uring_echo_min uring_echo_min.c -luring
#include <liburing.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>
#include <netinet/in.h>

#define QDEPTH 256

int main(void) {
    struct io_uring ring;
    io_uring_queue_init(QDEPTH, &ring, 0);

    int lfd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons(9090),
                             .sin_addr.s_addr = htonl(INADDR_ANY) };
    bind(lfd, (struct sockaddr *)&a, sizeof a);
    listen(lfd, 128);

    // Gom accept vào SQ — không cần epoll_wait trước
    struct io_uring_sqe *sqe = io_uring_get_sqe(&ring);
    io_uring_prep_accept(sqe, lfd, NULL, NULL, 0);
    sqe->user_data = 1;                    // định danh request trong CQ
    io_uring_submit(&ring);                // 1 syscall cho batch

    struct io_uring_cqe *cqe;
    io_uring_wait_cqe(&ring, &cqe);        // chờ kernel trả kết quả qua CQ
    int cfd = cqe->res;                    // fd đã accept (hoặc -errno)
    io_uring_cqe_seen(&ring, cqe);

    // Tương tự: prep_read(sqe, cfd, ...) + prep_send(...) đều là SQE
    // kernel tự xử lý, ta chỉ đọc CQ — không block trong read() từng cái
    close(cfd); close(lfd);
    io_uring_queue_exit(&ring);
    return 0;
}
```

```mermaid
flowchart LR
    subgraph EP["epoll — notify rồi tự đọc"]
        A1[epoll_wait] --> B1{fd ready?}
        B1 --> C1[read/write syscall<br/>1 thao tác = 1 syscall]
        C1 --> A1
    end
    subgraph UR["io_uring — submit batch, nhận completion"]
        A2[xep SQE: accept + read + send] --> B2[io_uring_enter<br/>batch 1 lần]
        B2 --> C2[kernel xử lý async<br/>I/O thật]
        C2 --> D2[ghi CQ + user_data]
        D2 --> E2[đọc CQ<br/>không syscall read lẻ]
        E2 --> A2
    end
    W[10k I/O per giây] --> EP
    W --> UR
```

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 Lifecycle fork → exec → wait (sequence)

```mermaid
sequenceDiagram
    participant P as Parent (PID 100)
    participant K as Kernel
    participant C as Child (PID 101)

    P->>K: fork()
    K->>K: copy task_struct, COW page tables, dup fd table
    K-->>P: return 101 (PID của child)
    K-->>C: return 0
    Note over C: cùng instruction pointer với parent
    C->>K: execve("/bin/echo", argv, envp)
    K->>K: thay text/data/stack, giữ PID + fds (trừ CLOEXEC), reset handlers
    Note over C: process image MỚI — fork/exec đã tách
    C->>K: write(1, "hello") rồi exit(0)
    K->>P: SIGCHLD (default = Ign)
    K->>K: child chuyển state Z (zombie)
    P->>K: waitpid(pid, &status, 0)
    K-->>P: return pid + status, giải phóng table entry
```

### 6.2 State machine: Running → Zombie → Reaped; Orphan path

```mermaid
stateDiagram-v2
    [*] --> Running: fork()
    Running --> Running: execve() (cùng PID)
    Running --> Zombie: exit() / _exit()
    Zombie --> Reaped: parent waitpid()
    Zombie --> Zombie: parent khong wait (PID table bi chan)

    Running --> Orphan: parent chet truoc
    Orphan --> Running: reparent ve PID 1 / subreaper
    Running --> Zombie: exit()
    Zombie --> Reaped: PID 1 / subreaper waitpid()
    Reaped --> [*]
```

### 6.3 Signal delivery & mask

```mermaid
flowchart LR
    A[Sender: kernel / kill / raise] --> B{Signal blocked<br/>trong sigmask?}
    B -- Co --> C[Dua pending bit<br/>standard signals: GOP lai]
    B -- Khong --> D{Handler da<br/>dang ky?}
    D -- Handler --> E[Chay handler<br/>TREN STACK cua thread]
    D -- SIG_IGN --> F[Bo qua]
    D -- SIG_DFL --> G[Default action<br/>Term / Core / Stop / Ign]
    E --> H[Tro lai instruction bi ngat]
    H --> I[Main loop: doc flag sig_atomic_t<br/>xu ly an toan - KHONG printf trong handler]
```

### 6.4 epoll event loop vs thread-per-connection

```mermaid
flowchart TB
    subgraph Apache_prefork["Apache prefork (mo hinh cu)"]
        T1[Thread 1<br/>block read conn 1] --> M1[(10k threads<br/>~GB RAM<br/>context switch O n)]
        T2[Thread 2<br/>block read conn 2] --> M1
        T3[Thread N ...] --> M1
    end

    subgraph Nginx_epoll["Nginx/Node/Netty (epoll)"]
        E[epoll_wait<br/>kernel ready-list] --> L{Event}
        L -- accept --> A[drain accept den EAGAIN]
        L -- readable --> R[drain read den EAGAIN]
        L -- RDHUP --> C[EPOLL_CTL_DEL + close]
        R --> E
        A --> E
        C --> E
    end

    W[10,000 connections] --> Apache_prefork
    W --> Nginx_epoll
```

---

## PART 7 — Real-World Engineering

### 7.1 Nginx — worker model + epoll ET

Nginx mỗi worker: 1 thread, 1 epoll loop (thêm eventfd để master signal worker). Connection không blocked: đọc header → state machine → upstream (có thể non-blocking qua another epoll registration) → ghi response. `worker_rlimit_nofile` phải ≥ connections. Bài học: **số worker = số core**, không = số connection.

### 7.2 systemd — subreaper + sd_notify

systemd `prctl(PR_SET_CHILD_SUBREAPER)` trước khi spawn service tree. Khi intermediate daemon chết, grandchild (worker) reparent về systemd → systemd reap, restart theo policy. Ngoài ra `Type=notify`: daemon gửi `READY=1` qua socket (unix socket — fd!) thay vì systemd đoán qua PID. Đây là "PID 1 có trách nhiệm" được cụ thể hóa bằng code.

### 7.3 JVM & Netty — từ thread-per-conn sang epoll

Servlet blocking model (Tomcat) → thread pool. **Netty** dùng `EPollEventLoopGroup` (Linux) hoặc kqueue (macOS): 1 EventLoop = 1 thread epoll, thousands of Channel. `ServerSocketChannel` non-blocking, `OP_ACCEPT/OP_READ` tương ứng EPOLLIN. Đây là lý do Netty xử lý Kafka/gRPC volume cao với vài thread.

### 7.4 Docker/container — pid namespace + reaping

Container PID 1 **phải** reaping: nếu entrypoint là `sh -c "app"` mà sh không wait, app con chết → zombie *trong namespace*. Best practice: `tini` (`docker run --init`) làm PID 1 nhỏ, chỉ reaping + forwarding signals. Ngoài ra signal propagation — `docker stop` gửi SIGTERM đến PID 1; nếu PID 1 ignore SIGTERM (nhiều program default Ign vì không quan tâm) → docker kill -9 sau timeout → **graceful shutdown không bao giờ chạy** — đúng failure của câu chuyện mở bài.

### 7.5 Shell pipeline = dup2 + fork + wait

```bash
grep ERROR app.log | wc -l
```

Shell: `pipe()` → fd[0], fd[1]; fork grep: `dup2(fd[1], 1)`; fork wc: `dup2(fd[0], 0)`; close tất cả ở cả 2; exec. Bằng chứng: **toàn bộ "tính năng shell" được dựng từ fork + dup2 + exec + waitpid** — không primitive nào khác.

---

## PART 8 — Failure Scenarios (phần quan trọng — "khi nào thì đau")

### FS-1 — Zombie storm do script health-check

**Triệu chứng:** `ps aux | grep defunct` hàng nghìn dòng; cuối cùng `fork: retry: Resource temporarily unavailable` (EAGAIN).
**Mechanism:** parent (agent Java) spawn `sh -c "curl health"` rồi không wait. Exit status không bao giờ lấy → slot không giải phóng.
**Fix:** `Process.waitFor()` / SIGCHLD handler với `WNOHANG` loop. **Verify:** `ps -o stat= -p PID` không có Z.

### FS-2 — Signal handler reentrancy deadlock

**Triệu chứng:** service treo ngẫu nhiên sau vài ngày, chỉ khi có traffic cao + SIGTERM/SIGUSR1 (reload).
**Mechanism:** handler gọi `logger.info()` (malloc + pthread lock) trong khi main thread cũng đang trong `logger.info()` → lock deadlock; hoặc printf stdio lock.
**Fix:** handler chỉ set `volatile sig_atomic_t`; main loop poll. Hoặc signalfd: đưa signal vào epoll như 1 fd — **signal cũng là "file"**.

### FS-3 — Edge-triggered không drain → data kẹt vĩnh viễn

**Triệu chứng:** connection ESTABLISHED, có data trong kernel buffer, nhưng server không bao giờ xử lý, client treo.
**Mechanism:** EPOLLET báo 1 lần; handler đọc 1 message rồi return; message thứ 2 đến TRƯỚC khi epoll_wait quay lại → edge đã xảy ra, level còn ready nhưng ET không báo nữa.
**Fix:** loop `while ((n = read(fd, buf, sz)) > 0) ...;` đến `EAGAIN` (hoặc dùng LT cho đơn giản). Đây là lỗi ET kinh điển khi port code từ poll sang epoll.

### FS-4 — FD leak qua fork+exec (thiếu CLOEXEC)

**Triệu chứng:** sau 1000 lần `system("something")`, server hết file handles (`EMFILE: Too many open files`), hoặc không nhận được SIGCHLD (fd signal đã rò vào child).
**Mechanism:** listening socket/log fd không có O_CLOEXEC → mỗi `system()` copy fd vào child; child treo → fd giữ port/lock.
**Fix:** `socket(..., SOCK_NONBLOCK|SOCK_CLOEXEC)`, `open(..., O_CLOEXEC)`, `fcntl(FD_CLOEXEC)` cho fd cũ; `dup3` khi cần copy có CLOEXEC.

### FS-5 — SIGPIPE kill server

**Triệu chứng:** server chết ngay khi client ngắt kết nối giữa chừng, không log gì.
**Mechanism:** `write()` vào socket đã đóng → kernel gửi SIGPIPE → default **Term**. Process biến mất như bị kill.
**Fix:** `signal(SIGPIPE, SIG_IGN)` (hoặc `send(..., MSG_NOSIGNAL)`), rồi kiểm tra `EPIPE` bằng return value. Node/Java đã ignore sẵn — đây là đặc quyền của runtime.

### FS-6 — Thread-per-conn → C10K (câu chuyện mở bài)

**Mechanism chain:** blocking read × 10k thread → memory (stack) + context switch + accept queue tràn → half-open connections chiếm slot vì không keepalive/timeout → "CPU idle, không nhận connection".
**Fix:** epoll/kqueue event loop + non-blocking + read timeout (TCP keepalive / `EPOLLRDHUP`) + graceful shutdown qua SIGTERM handler.

### FS-7 — PID 1 trong container không reap

**Triệu chứng:** container "sạch" nhưng `docker exec ps` thấy defunct; restart container mới hết (vì namespace bị destroy).
**Fix:** `--init` / tini / viết entrypoint bằng program có wait loop.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

| Quyết định | Lựa A | Lựa B | Khi nào chọn | Cái phải trả |
|---|---|---|---|---|
| Tạo process con | fork + exec (Unix) | posix_spawn / vfork | Spawn hàng nghìn lần/giây → spawn (tránh copy page table); cần sửa fd trước exec → fork | fork linh hoạt từng bước; spawn nhanh nhưng ít bước trung gian |
| I/O model | Blocking thread-per-conn | Non-blocking epoll event loop | C10K+, memory tight → epoll; <100 conn, code đơn giản → thread | ET phải drain đúng (bug khó tìm); thread dễ code hơn |
| Trigger mode | Level-triggered (mặc định) | Edge-triggered (EPOLLET) | Ít epoll_wait, control chặt → ET; muốn code "quên được" → LT | ET sai = data kẹt; LT an toàn hơn khi sai |
| Reap child | SIGCHLD handler + WNOHANG | waitpid blocking trong vòng lặp | Server phải tiếp tục serve → handler; script đơn giản 1 child → waitpid | Handler phải async-signal-safe; waitpid block thì không serve gì |
| Signal handling | Handler truyền thống | signalfd + epoll | App đã có epoll loop → signalfd (1 model cho cả signal + I/O) | signalfd Linux-specific; handler quen thuộc hơn |
| Đóng fd khi exec | FD_CLOEXEC từng fd | Đóng thủ công trước system() | Mọi fd mới → CLOEXEC mặc định (đa số ngôn ngữ đã làm) | Code cũ không CLOEXEC → leak; đóng thủ công có race window |
| Daemonize | Double-fork + setsid | systemd (Type=notify) | systemd có mặt → tin cậy systemd reaping/restart; embedded không systemd → double-fork | systemd lock-in nhẹ; double-fork tự lo mọi thứ nhưng tự viết restart |
| Container PID 1 | tini / --init | Entrypoint tự reap | Shell script entrypoint → BẮT BUỘC tini; Go program entrypoint → tự wait | Thêm 1 process nhỏ; quên → zombie trong namespace |
| 10k conn memory | Thread stack 1–8MB | Epoll entry ~vài trăm byte | Luôn epoll ở quy mô lớn | Phải học non-blocking state machine |

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 58.1 — Mini shell: fork + exec + pipe + zombie-free

**Mục tiêu:** viết shell 1 dòng lệnh (`cmd1 | cmd2`) bằng C/Java, không zombie sau 100 lần chạy.

**Bước:**

1. Parse `argv` thành 2 command.
2. `pipe()` → 2 fd.
3. `fork()` child A: `dup2(pipefd[1], 1)`, close cả 2 fd, `execvp(cmd1)`.
4. `fork()` child B: `dup2(pipefd[0], 0)`, close, `execvp(cmd2)`.
5. Parent: close 2 fd, `waitpid` cả 2 (hoặc SIGCHLD + WNOHANG), in exit code.
6. Stress: loop 100 lần `echo hello | wc -l`.

**Acceptance criteria:**

- [ ] `echo hello | wc -l` in đúng output của shell thật (`1`).
- [ ] Sau 100 lần chạy: không có trạng thái `Z` trong `ps` của child (0 zombie).
- [ ] fd sau khi fork được close đúng cả 2 phía — verify bằng `ls -l /proc/self/fd` trong child (tùy chọn: log số fd).
- [ ] Nếu `cmd1` không tồn tại, shell in lỗi rõ ràng, không crash, vẫn reap child B.
- [ ] Chạy `strace -f -e trace=clone,execve,wait4 ./minishell` và chỉ ra đúng 2 clone + 2 execve + wait.

### Lab 58.2 — C10K epoll benchmark: chứng minh < 50MB

**Mục tiêu:** chạy server epoll (3.5) với 10,000 kết nối đồng thời, đo RSS, so sánh với mô hình thread-per-conn bằng Java.

**Bước:**

1. Build `epoll_echo`, chạy với `ulimit -n 65535`.
2. Script bash/Python mở 10,000 socket, mỗi socket gửi `ping\n`, đọc reply.
3. Ghi lại: `ps -o rss= -p SERVER_PID`, thời gian hoàn tất, số thread (`ls /proc/PID/task | wc -l`).
4. (So sánh) Java `ThreadPoolExecutor(10000)` với 10,000 socket blocking — đo RSS.
5. Test LT vs ET: sửa handler ET không drain (chỉ read 1 lần) → tạo 2 messages, quan sát message 2 bị kẹt (FS-3).

**Acceptance criteria:**

- [ ] 10,000/10,000 echo thành công (mỗi client nhận đúng `ping`).
- [ ] RSS epoll server **< 50MB** (thường < 10MB); `task/` chỉ **1 thread**.
- [ ] Java thread-per-conn cùng load: RSS > 500MB (với stack mặc định) — ghi số liệu thật vào báo cáo.
- [ ] Demo bug ET: log chứng minh message bị bỏ sót khi không drain, rồi sửa bằng loop-EAGAIN → pass.
- [ ] `strace -c` cho thấy số `epoll_wait` không tăng tuyến tính theo số connection (so với `select` nếu thêm).

### Lab 58.3 (bonus) — Graceful shutdown bằng signal

**Acceptance criteria:**

- [ ] Server Java/C bắt SIGTERM, in "draining...", đóng listening socket trước, chờ request đang chạy xong tối đa N giây, rồi exit 0.
- [ ] `kill -TERM` không để lại zombie con (nếu có spawn subprocess); `kill -9` được ghi nhận là "không graceful" trong log.
- [ ] Trong Docker: `docker stop` trả về trong < N giây, container exit code 0.

---

## PART 11 — Staff Engineer Perspective

### Case cụ thể: "47 zombie + 18,000 ESTABLISHED" — từ incident P0 đến thay đổi kiến trúc

**Bối cảnh:** team backend 8 người vận hành Java payment gateway trên Linux. Đúng 03:12, pager fire: health-check báo upstream không trả lời. Dashboard CPU/RAM xanh. Postmortem (theo quy trình blameless của lesson 57) phát hiện 3 lỗi **cùng cấp** — và đây là chỗ Staff Engineer tạo giá trị: biến 3 "bug rời" thành 1 **kiến trúc tránh được**.

**Timeline phân tích ở 3 lớp:**

1. **Lớp OS (ai reap?):** health-check là `bash -c "curl ..."` spawn từ Java qua `Runtime.exec()` — code chỉ `Process.destroy()` khi *còn sống*, không bao giờ `waitFor()` khi nó đã exit trước. 47 zombie tích lũy qua 3 tuần (curl treo thỉnh thoảng). Đủ để Staff hỏi: *"tại sao review không bắt? vì không ai có checklist 'mọi spawn phải waitFor'"* → action item: lint rule (Error Prone / SpotBugs custom) chặn `Runtime.exec` không kèm waitFor trong vòng 50 dòng.

2. **Lớp I/O (tại sao idle mà không serve?):** thread-per-conn + không TCP keepalive → 18k half-open. Staff quyết định **không** vá bằng "tăng thread pool lên 5000" (band-aid), mà chuyển sang Netty `EPollEventLoopGroup` — 2 event loop, 16k channels, RSS từ ~6GB xuống ~400MB. Trade-off table PART 9 được dùng để trình bày với team: cost = state machine code khó đọc hơn; benefit = C10K thật sự + không cần "auto-scale thread pool".

3. **Lớp vận hành (signal):** không có SIGTERM handler → `kubectl rollout` kill cứng → client retry storm. Thêm shutdown hook: drain accept trước, chờ in-flight, exit 0.

**Quyết định Staff (không chỉ code):**

- Viết **runbook 1 trang**: "Khi thấy Z trong ps → check spawn site; khi thấy ESTABLISHED idle → check keepalive; khi EMFILE → check CLOEXEC".
- Thêm **SLO đúng như lesson 57**: không phải "CPU < 80%" mà là "accept latency p99 < 50ms" — SLI này *bắt* được failure mode trước khi user kêu.
- **Đào tạo 2 buổi** về process model cho 8 engineer — vì root cause cuối cùng là *kiến thức*, không phải code.

**Bài học Staff:** failure OS-level thường bị "đóng khung" là bug application. Người Staff đọc `ps`/`strace`/`/proc` được, nên **đổi nhãn sự cố từ "code sai" thành "model sai"** — và model sai chỉ sửa bằng thay đổi kiến trúc + checklist + lint, không bằng patch lẻ.

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** `fork()` trả về 0 ở child, PID ở parent, -1 khi lỗi. Giải thích tại sao thiết kế này hợp lý hơn (ví dụ) việc trả về 1 ID duy nhất cho cả hai, và điều gì xảy ra nếu bạn viết `if (fork()) child_code();` mà quên nhánh else.

**Câu 2:** Liệt kê 6 hàm trong exec family; phân biệt cái nào search PATH, cái nào truyền environment array. Tại sao `execve` là syscall duy nhất?

**Câu 3:** SIGCHLD default là Ign. Vậy tại sao kernel vẫn tạo zombie thay vì tự động xóa? Nếu parent không bao giờ wait, hệ quả cụ thể lên hệ thống (pid_max, fork fail) là gì?

**Câu 4:** Phân biệt orphan process và zombie process theo: (a) state trong bảng process, (b) ai có trách nhiệm reap, (c) có tự biến mất được không.

**Câu 5:** `dup2` dùng để làm gì trong shell `cmd > file`? Giải thích bằng fd table, tại sao dup2 phải atomic.

### Câu hỏi tình huống (3 câu)

**Câu 6:** Server Node.js chạy tốt, sau khi deploy bằng `sh -c "node server.js"` trong Docker, `docker stop` luôn mất 10s rồi kill -9, client thấy kết nối bị cắt đột ngột. Phân tích signal flow từ PID 1 đến node và đề xuất 2 cách sửa.

**Câu 7:** Bạn port code từ `select` sang `epoll` với EPOLLET. Sau khi deploy, khoảng 1% connection treo — client đã gửi data, server không phản hồi, không có error log. Nêu nguyên nhân ET nhiều khả năng nhất và cách sửa + cách viết test regression cho nó.

**Câu 8:** Team viết script spawn 500 `ffmpeg` song song từ 1 Java service; sau vài ngày service báo `Cannot run program "ffmpeg": error=11, Resource temporarily unavailable`. Giải thích chuỗi lý luận từ symptom → mechanism → 3 fix (tạm thời, gốc, phòng ngừa).

### Câu hỏi phân tích (2 câu)

**Câu 9:** Phân tích đầy đủ mô hình Apache prefork vs Nginx epoll cho C10K: đếm RAM (stack/conn, task_struct), số syscall per request, behavior khi client half-open. Vì sao Apache 2.4 event MPM "gần hơn" Nginx nhưng vẫn khác biệt?

**Câu 10:** Mối quan hệ giữa 5 khái niệm: fd table, pipe, dup2, epoll, signalfd. Trình bày một sơ đồ lập luận cho câu: "trên Unix, signal, I/O readiness, và IPC đều là fd — đây là lý do 1 event loop xử lý được tất cả".

### Câu hỏi Staff (1 câu)

**Câu 11:** Bạn là Staff, service Java của team đã 3 lần cùng kiểu sự cố (zombie / thread explosion / không graceful shutdown) trong 6 tháng. Thiết kế chương trình 90 ngày: 3 thay đổi kỹ thuật code-level, 2 thay đổi quy trình (review/lint/CI), 2 SLI mới, và 1 "kiến thức OS-level" nào mỗi engineer phải demonstrate trong tech talk — kèm metric chứng minh chương trình thành công.

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** fork() trả về gì ở parent, child, và lỗi? Vì sao 0 ở child?
- **A:** Parent: PID của child. Child: 0. Lỗi: -1 (vd EAGAIN). Child nhận 0 vì nó đã *là* process đó — không cần "ID mới" để tự nhận diện; parent cần PID thật để wait/kill.

**Flashcard 2:**
- **Q:** exec nào search PATH, exec nào nhận envp riêng?
- **A:** Search PATH: execlp, execvp. Nhận envp: execle, execve. Còn lại (execl, execv) không có 2 tính năng đó. Tất cả quy về 1 syscall execve.

**Flashcard 3:**
- **Q:** Tại sao SIGCHLD default = Ign nhưng vẫn phải waitpid()?
- **A:** Ign chỉ nghĩa là kernel không *làm gì* với handler; exit status vẫn phải parent đọc. Không wait → zombie chiếm PID table. Ign ≠ auto-reap.

**Flashcard 4:**
- **Q:** Orphan khác zombie thế nào, ai reap orphan?
- **A:** Zombie = đã chết, chưa được reap, giữ bảng process. Orphan = còn sống, mất parent → reparent về PID 1 (hoặc subreaper qua PR_SET_CHILD_SUBREAPER); PID 1 reap khi nó chết. Orphan không tự tồn tại vô hạn như zombie.

**Flashcard 5:**
- **Q:** FD_CLOEXEC giải quyết vấn đề gì?
- **A:** fd rò vào program sau exec (vd listening socket bị shell/con giữ). CLOEXEC = kernel tự close fd khi execve thành công. Bật bằng fcntl hoặc open flag O_CLOEXEC (an toàn hơn vì không có race với exec).

**Flashcard 6:**
- **Q:** Level-triggered vs edge-triggered epoll: khác 1 câu, và lỗi kinh điển của ET?
- **A:** LT: báo mỗi lần fd còn ready (không cần drain hết). ET: báo 1 lần khi *chuyển* sang ready → phải loop read/accept đến EAGAIN, nếu không data kẹt không báo lại.

**Flashcard 7:**
- **Q:** dup2 dùng ở đâu trong lịch sử Unix?
- **A:** Redirect `>` `>>` `<` `|` trong shell, swap stdout ra file/pipe/socket (logger, CGI), và trong socketpair trick. Atomic close+copy của dup2 tránh race mất fd mới.

**Flashcard 8:**
- **Q:** Vì sao handler signal không được printf/malloc?
- **A:** Reentrancy: handler có thể ngắt code đang giữ stdio/heap lock → deadlock; malloc không async-signal-safe. Chỉ dùng write/_exit/sig_atomic_t flag, xử lý chính ở main loop.

**Flashcard 9:**
- **Q:** EPOLLONESHOT và EPOLLEXCLUSIVE giải quyết gì?
- **A:** ONESHOT: fd báo 1 lần rồi "tắt" → mỗi lúc chỉ 1 thread xử lý 1 fd (an toàn với thread pool). EPOLLEXCLUSIVE: khi nhiều thread chờ cùng epoll, chỉ đánh thức 1 thread mỗi event → tránh thundering herd.

**Flashcard 10:**
- **Q:** Vì sao Nginx 10k conn ~50MB còn Apache prefork ~800MB+?
- **A:** Prefork = 1 process/conn (stack + task_struct + page tables nhân bản). Nginx = vài worker epoll, mỗi conn chỉ là 1 entry trong epoll tree của kernel — không stack userspace riêng.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 ý chính

1. **fork nhân bản trạng thái, exec thay thế nội dung** — return value 0/PID/-1 cho 2 process cùng code; COW làm fork rẻ; 6 biến thể exec chỉ là wrapper của 1 syscall execve, khác PATH và env.

2. **Signal = software interrupt với luật async-signal-safe** — sync (SIGSEGV) vs async (SIGTERM), default actions table, mask/pending, và câu thần chú: handler chỉ set flag, không printf.

3. **Zombie = biên lai chưa lấy; orphan = con mất cha** — waitpid/WNOHANG/SIGCHLD reaping; PID 1 + PR_SET_CHILD_SUBREAPER; double-fork daemonize; container cần tini.

4. **Everything is a file: fd table là ngôn ngữ chung** — dup2 = shell redirect, CLOEXEC chống leak, /proc/self/fd soi process, signalfd/epollfd/eventfd đều là fd.

5. **epoll đảo chiều pull → push** — EPOLL_CTL_ADD/MOD/DEL, LT vs ET (drain đến EAGAIN), ONESHOT/EXCLUSIVE; Nginx/Node/Netty thắng C10K vì không thread-per-conn.

### Completion criteria (đạt bài)

- [ ] Viết được C program fork+exec với pipe parent-child, chạy đúng, giải thích từng return value (Lab 58.1).
- [ ] Xử lý SIGCHLD không tạo zombie: chứng minh bằng `ps` state không có `Z` sau 100 lần spawn.
- [ ] Diễn giải được 6 biến thể exec (PATH/env/kiểu args) trong bảng, không tra tài liệu.
- [ ] Trace được orphan lifecycle đến PID 1/subreaper và giải thích double-fork daemonize.
- [ ] Dùng dup2 chuyển stdout vào file và giải thích fd table qua `/proc/self/fd`.
- [ ] Chạy epoll server 10,000 connections: RSS < 50MB, 1 thread, 100% echo OK (Lab 58.2).
- [ ] Chỉ ra bug ET không-drain và sửa bằng loop-EAGAIN; có test regression.
- [ ] Giải thích được câu chuyện mở bài: từ blocking I/O + không signal + không reap → incident P0 (PART 2 ↔ PART 8).
- [ ] Trả lời được câu 6–8 và câu Staff 11 không cần tài liệu.

### Nối sang bài sau

Lesson 59 (gRPC and Protobuf) dùng lại **nguyên lý fd/pipe/epoll**: HTTP/2 multiplexing trên 1 connection = 1 socket + event loop; gRPC Java (Netty) đăng ký channel vào epoll/kqueue. Bạn đã có vocabulary OS để hỏi: *"mỗi RPC có phải 1 thread không?"* — câu trả lời sẽ là không, và lý do nằm đúng ở bài này.

---

**Hết Lesson 58.**
