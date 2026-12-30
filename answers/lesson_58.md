# Answer Key – Lesson 58: OS/Linux Process Model – fork/exec, Signals, Zombie/Orphan, File Descriptors, epoll

**Stage 01 | Computer Science Fundamentals | Lesson 58**
**Ngày tạo:** 2026-12-22
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + PART 10 (labs) + self-check trong bài
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm. File HTML thực tế nằm ở `lessons/stage-01/lesson_58.html` (không phải `lessons/stage-05/` như đường dẫn gợi ý) — answer key được xây dựng trực tiếp từ HTML đó; nội dung PART 12 (11 câu), PART 10 (3 lab), PART 13 (10 flashcard) khớp 1-1 với bài.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu ngắn (5 câu)

#### Câu 1: `fork()` trả về 0 ở child, PID ở parent, -1 khi lỗi. Vì sao thiết kế này hợp lý hơn việc trả về 1 ID duy nhất cho cả hai? Điều gì xảy ra nếu viết `if (fork()) child_code();` mà quên nhánh else?

**Đáp án:**

**Vì sao 0 / PID / -1 hợp lý:**
- **Child không cần "ID mới" để tự nhận diện** — nó *là* process đó, tiếp tục từ cùng instruction pointer. Điều nó cần biết là "tôi là con" → giá trị 0 (falsy trong C) chính là cờ nhận diện tối giản.
- **Parent cần PID thật** để làm việc với con: `waitpid(pid, ...)`, `kill(pid, ...)`, ghi log. Một ID duy nhất cho cả hai sẽ vô dụng — cả hai đều phải gọi `getpid()` riêng, và parent vẫn không biết PID của con.
- **-1 tách bạch lỗi với thành công** — không nhầm lẫn "PID 0 là hợp lệ" với lỗi. Hơn nữa trong C, `pid_t pid = fork(); if (pid == 0) child(); else if (pid > 0) parent(pid); else error();` là idiom chuẩn, kiểm tra theo đúng 3 trạng thái.

**Hậu quả của `if (fork()) child_code();` quên else:**
- Fork trả về **0 trong child** → `if (0)` là **false** → child **không chạy** `child_code()`.
- Fork trả về **PID (> 0) trong parent** → `if (true)` → **parent chạy** `child_code()`!
- Nghịch đảo logic: code của con chạy ở cha — nếu `child_code()` chứa `execvp`, **parent bị thay thế image** (mất server); trong khi child rơi xuống phần code phía dưới của parent (vòng lặp serve, biến toàn cục…) và chạy sai hoàn toàn. Đây là bug kinh điển khi quên nhánh else.

---

#### Câu 2: Liệt kê 6 hàm trong exec family; phân biệt cái nào search PATH, cái nào truyền environment array. Tại sao `execve` là syscall duy nhất?

**Đáp án:**

| Hàm | PATH search | env riêng | Kiểu args | Ghi chú |
|-----|------------|-----------|-----------|---------|
| `execl(path, arg0, ..., NULL)` | không | không (inherit) | list varargs | tiện cho argv cố định |
| `execv(path, argv[])` | không | không | mảng | "v" = vector |
| `execle(path, ..., envp[])` | không | **có** | list | "e" = environment |
| `execve(path, argv[], envp[])` | không | **có** | mảng | **syscall gốc duy nhất** |
| `execlp(file, ..., NULL)` | **có** | không | list | "p" = PATH |
| `execvp(file, argv[])` | **có** | không | mảng | shell hay dùng |

- **Search PATH:** `execlp`, `execvp` (chữ `p`).
- **Truyền environment array:** `execle`, `execve` (chữ `e`).
- **Tại sao `execve` là syscall duy nhất:** 5 hàm còn lại là **wrapper trong libc**, chỉ khác cách đóng gói args (list vs vector) và có/không tự search PATH — tất cả quy về cùng 1 hệ thống gọi `execve(path, argv, envp)`. Kernel không cần biết bạn gõ list hay mảng.
- **Nhắc thêm:** exec **không bao giờ trở về nếu thành công** (address space đã bị thay, instruction pointer nằm trong binary mới); chỉ trả về -1 + errno khi fail (ENOENT, EACCES, ENOEXEC…). Giữ lại qua exec: PID, PPID, fds (trừ `FD_CLOEXEC`), signal dispositions reset về default.

---

#### Câu 3: SIGCHLD default là Ign. Vậy tại sao kernel vẫn tạo zombie thay vì tự động xóa? Nếu parent không bao giờ wait, hệ quả cụ thể lên hệ thống (pid_max, fork fail) là gì?

**Đáp án:**

**Vì sao kernel không tự xóa:**
- Zombie là **"biên lai chưa lấy"** — exit status (exit code, signal) của child phải được parent đọc bằng `waitpid()`. Đây là **IPC tối thiểu** truyền 1 integer từ con sang cha.
- `SIGCHLD = Ign` chỉ nghĩa là kernel **không chạy handler nào** với signal đó (không tự động làm gì); **không** nghĩa là "không cần wait". Ign ≠ auto-reap.
- Kernel giữ slot trong process table cho đến khi parent đọc — nếu tự xóa, parent sẽ không bao giờ biết con exit bằng code bao nhiêu (không phân biệt `exit(1)` vs `exit(0)`, không biết bị signal nào kill).

**Hệ quả khi parent không bao giờ wait:**
1. **Zombie tồn tại vô hạn** — chiếm 1 slot process table vĩnh viễn (state `Z` trong `ps`).
2. **PID exhaustion:** `pid_max` mặc định 32768 (hoặc hàng triệu với `kernel.pid_max`) bị lấp dần → đến hạn mức, **`fork()` fail với `EAGAIN`** (`fork: retry: Resource temporarily unavailable`).
3. **Server không thể spawn gì nữa** — health-check script, CGI, subprocess đều fail → đúng failure mode của câu chuyện mở bài (47 zombie từ health-check script tích lũy 3 tuần).
4. *Lưu ý:* nếu **parent chết** khi còn zombie, zombie được reparent về PID 1 — systemd/init **bắt buộc** reaper → zombie chỉ tích lũy vô hạn khi **parent còn sống nhưng không wait**.

---

#### Câu 4: Phân biệt orphan process và zombie process theo: (a) state trong bảng process, (b) ai có trách nhiệm reap, (c) có tự biến mất được không.

**Đáp án:**

| Tiêu chí | Zombie | Orphan |
|----------|--------|--------|
| **(a) State trong bảng process** | **Đã chết** nhưng entry giữ lại — state `Z` (`<defunct>`), chỉ còn exit status | **Còn sống** (Running) — mất parent, được **reparent** về PID 1 hoặc subreaper (`prctl(PR_SET_CHILD_SUBREAPER)`) |
| **(b) Ai có trách nhiệm reap** | **Parent ban đầu** phải `waitpid()`; nếu parent chết trước → PID 1/subreaper reap khi nó biết child đã chết | **PID 1 / subreaper** reap **khi orphan tự thoát** (exit) — không ai reap nó "ngay lúc này" vì nó chưa chết |
| **(c) Tự biến mất được không** | **Không** — zombie đã chết nhưng không tự giải phóng; chỉ `waitpid()` mới gỡ entry. Nếu parent sống mà không wait → zombie tồn tại vô hạn | **Không "tự biến mất" khi còn sống** — orphan tiếp tục chạy (giữ fd, connection, lock — "background work không ai quản lý"); đến khi exit thì PID 1 reap ngay → **không bao giờ tồn tại vô hạn** như zombie |

**Tóm tắt 1 câu:** zombie = *đã chết, chưa được lấy biên lai*; orphan = *còn sống, mất cha* — orphan không phải vấn đề PID table, mà là vấn đề "process chạy tiếp mà không ai quản lý".

---

#### Câu 5: `dup2` dùng để làm gì trong shell `cmd > file`? Giải thích bằng fd table, tại sao dup2 phải atomic.

**Đáp án:**

**Trong shell `cmd > file`:**
1. Shell `open("file", O_WRONLY|O_CREAT|O_TRUNC)` → nhận fd mới (ví dụ fd 3).
2. Fork child; trong child: **`dup2(3, 1)`** — fd table của child: ô **1 (stdout)** giờ trỏ vào cùng *open file description* với fd 3 (file).
3. Đóng fd thừa; `execvp("cmd")` — fd 1 **giữ lại** (không CLOEXEC) → mọi `write(1, ...)` của cmd (kể cả `printf`) đi vào file.
4. Tương tự `|`: `dup2(pipefd[1], 1)` cho bên gửi, `dup2(pipefd[0], 0)` cho bên nhận.

**Fd table:** kernel không có khái niệm "stdout" — chỉ có **mảng index → open file description** (offset, flags). `printf` chỉ là library gọi `write(1, ...)`. `dup2(old, new)` = "đóng `new` nếu đang mở, rồi tạo bản copy của `old` tại ô `new`".

**Tại sao phải atomic:**
- `dup2` thực hiện **close(new) + copy(old→new) trong 1 thao tác kernel nguyên tử**.
- Nếu không atomic (close riêng, dup riêng), có **cửa sổ race**: giữa 2 lệnh, fd `new` ở trạng thái "đã đóng, chưa copy" — signal handler khác có thể `open()` và **chiếm mất ô fd `new`** (ví dụ handler mở log file lấy luôn fd 1) → `dup2` sau đó ghi đè sai, hoặc stdout trỏ nhầm.
- Đây cũng là lý do có `dup3(old, new, O_CLOEXEC)` — copy có gắn cờ CLOEXEC ngay lúc tạo, tránh race giữa dup2 và `fcntl(FD_CLOEXEC)`.

---

### B. Câu tình huống (3 câu)

#### Câu 6: Server Node.js trong Docker, deploy bằng `sh -c "node server.js"`, `docker stop` luôn mất 10s rồi kill -9, client thấy kết nối bị cắt đột ngột. Phân tích signal flow từ PID 1 đến node và đề xuất 2 cách sửa.

**Đáp án:**

**Signal flow phân tích:**
1. `docker stop` gửi **SIGTERM đến PID 1 của PID namespace** (entrypoint).
2. Entry `sh -c "node server.js"` → **sh là PID 1**, node là **con** của sh.
3. **Shell không tương tác (sh/dash, bash non-interactive) KHÔNG tự forward signal sang con** — nó không có `trap` SIGTERM → **node không bao giờ nhận được SIGTERM**.
4. Node chờ mãi không được tín hiệu → sau **timeout 10s mặc định của Docker**, Docker gửi **SIGKILL đến PID 1** → kill cả namespace → node chết cứng → TCP connection bị RST cắt đột ngột, không drain.
5. Kèm vấn đề phụ: sh (PID 1) không reap → nếu node có spawn subprocess thì **zombie trong namespace** (FS-7).

**2 cách sửa:**

**Cách 1 — Để node trở thành PID 1 (khuyến nghị):**
```dockerfile
ENTRYPOINT ["node", "server.js"]   # exec form — KHÔNG dùng shell form
```
- Node nhận **trực tiếp SIGTERM** từ Docker.
- Bắt buộc viết **SIGTERM handler trong app**: đóng listening socket trước, chờ in-flight request tối đa N giây, `process.exit(0)`.
- (`STOPSIGNAL SIGTERM` trong Dockerfile để rõ ràng.)

**Cách 2 — Dùng tini/`--init` làm PID 1:**
```bash
docker run --init ...        # hoặc Dockerfile: ENTRYPOINT ["tini", "--", "node", "server.js"]
```
- **tini** (PID 1) **forward signal** từ Docker xuống node, đồng thời **reap zombie**.
- Vẫn phải có SIGTERM handler trong node để *graceful* (tini chỉ chuyển signal, không tự drain connection).

**Bonus kiểm chứng:** `docker stop` phải trả về < N giây với exit code 0; log server thấy "draining..." trước khi exit.

---

#### Câu 7: Port code từ `select` sang `epoll` với EPOLLET. Sau deploy, ~1% connection treo — client đã gửi data, server không phản hồi, không có error log. Nguyên nhân ET nhiều khả năng nhất + cách sửa + test regression.

**Đáp án:**

**Nguyên nhân nhiều khả năng nhất — ET không drain đến EAGAIN (FS-3):**
- **EPOLLET chỉ báo 1 lần** khi fd *chuyển* sang ready; nếu handler đọc **một phần** (1 message / 1 lần `read`) rồi return, mà **dữ liệu còn sót trong kernel buffer** — edge đã xảy ra, level vẫn ready nhưng **ET sẽ không báo lại**.
- Data "kẹt" vĩnh viễn: connection ESTABLISHED, buffer có data, **không error log** (không phải bug network, không phải crash) → đúng triệu chứng ~1% connection treo (phụ thuộc scheduling: race giữa data đến và lần `epoll_wait` kế tiếp).
- Đây là lỗi kinh điển khi port từ `select`/`poll` (level-triggered, "quên được") sang ET.

**Cách sửa:**
```c
// Trong handler EPOLLIN — PHẢI loop đến EAGAIN:
for (;;) {
    ssize_t n = read(fd, buf, sizeof(buf));
    if (n > 0) { process(buf, n); }
    else if (n == 0 || (n < 0 && errno != EAGAIN)) { /* EOF hoặc lỗi → close */ break; }
    else break;  // n < 0 && errno == EAGAIN → hết data, an toàn return
}
```
- Tương tự cho `accept`: `for(;;) { cfd = accept(lfd,...); if (cfd < 0) break; ... }`.
- Hoặc **dùng LT** nếu không muốn gánh trách nhiệm drain (PART 9: LT an toàn hơn khi sai).

**Test regression:**
1. **Unit test protocol:** client gửi **2 message trong 1 burst** (write msg1 + write msg2 **không chờ ack**), server phải echo đủ **cả 2** trong thời hạn (timeout 2s) → nếu handler chỉ đọc 1 lần, msg2 bị kẹt → test fail.
2. **Stress test:** 10k connection, mỗi connection gửi ngẫu nhiên 1–10 message liên tiếp không chờ → assert 100% message được echo.
3. **Chạy trên CI** với cả 2 mode LT/ET (biến compile) để bắt hồi quy nếu ai đó "tối ưu" bỏ loop-EAGAIN.

---

#### Câu 8: Team spawn 500 `ffmpeg` song song từ Java service; sau vài ngày báo `Cannot run program "ffmpeg": error=11, Resource temporarily unavailable`. Giải thích chuỗi symptom → mechanism → 3 fix (tạm thời, gốc, phòng ngừa).

**Đáp án:**

**Chuỗi lý luận:**

1. **Symptom:** `error=11` = **EAGAIN** — không phải ffmpeg thiếu, mà **`fork()`/`posix_spawn` thất bại** vì hệ thống từ chối tạo process mới.
2. **Mechanism (xếp theo xác suất):**
   - **Zombie tích lũy:** code `ProcessBuilder.start()` **không `waitFor()`/`onExit()`** → mỗi ffmpeg chết để lại zombie; qua hàng nghìn lần spawn, **PID table đầy** → `fork()` trả EAGAIN (đúng pattern FS-1, giống 47 zombie trong câu chuyện mở bài).
   - **`RLIMIT_NPROC` (ulimit -u) thấp:** 500 process đồng thời + process tích lũy vượt giới hạn process của user (đặc biệt trong container có limit chặt).
   - **Chưa tới pid_max nhưng vượt ulimit -u** — 500 song song + con nuôi của ffmpeg → chạm nproc trước pid_max.
3. **Cơ chế chi tiết:** `Runtime.exec`/`ProcessBuilder.start()` = fork+exec; EAGAIN ở bước fork → Java ném `IOException: error=11`. Service "chết dần" vì càng spawn càng nhiều slot bị giữ (zombie + process sống song song không giới hạn).

**3 fix:**

| Cấp | Fix | Chi tiết |
|-----|-----|----------|
| **Tạm thời (ngay)** | Giảm concurrency + tăng limit + dọn zombie | (1) Đặt **semaphore/fixed pool ≤ 32–64** ffmpeg đồng thời; (2) `ulimit -u` / `--ulimit nproc` trong Docker / `limits.conf`; (3) tìm & reap zombie: `ps -o stat= \| grep Z`, kill parent rác hoặc chờ `waitFor` các process còn treo |
| **Gốc (root cause)** | **Mọi spawn phải `waitFor()`** | `Process p = pb.start(); ... p.waitFor(timeout);` hoặc `p.onExit()` — reaper ngay khi ffmpeg thoát; giới hạn `ExecutorService` cố định; `destroyForcibly()` khi timeout |
| **Phòng ngừa** | Lint + monitor + runbook | (1) Lint rule (Error Prone/SpotBugs custom) chặn `Runtime.exec`/`ProcessBuilder.start` **không kèm waitFor trong 50 dòng** (đúng action item PART 11); (2) Alert: `ps` có state Z > 0, hoặc log EAGAIN; (3) Runbook: "EAGAIN → check zombies → check ulimit -u → check concurrency" |

---

### C. Câu phân tích (2 câu)

#### Câu 9: Phân tích đầy đủ mô hình Apache prefork vs Nginx epoll cho C10K: đếm RAM, số syscall per request, behavior khi client half-open. Vì sao Apache 2.4 event MPM "gần hơn" Nginx nhưng vẫn khác biệt?

**Đáp án:**

**1. Đếm RAM (10,000 connections):**

| | Apache prefork (/ worker) | Nginx epoll |
|--|--------------------------|-------------|
| Mô hình | **1 process (hoặc 1 thread) per connection** | **Vài worker** (= số core), mỗi worker 1 epoll loop |
| RAM userspace | 10k × stack 1–8MB ≈ **hàng trăm MB – vài GB** (bài: ~**800MB+**) | Stack chỉ cho vài worker + buffer đọc → tổng ~**5–50MB** (bài: ~**50MB**) |
| RAM kernel | 10k × `task_struct` + kernel stack 16KB + page tables nhân bản | 10k × **entry trong epoll rbtree** (vài trăm byte/conn) + buffer kernel |
| Context switch | O(n) — 10k thread/process luân phiên | O(1)/event — 1 thread multiplex hàng nghìn fd |

**2. Số syscall per request (mô hình tương tác với kernel):**
- **Apache blocking (pull-per-thread):** mỗi thread block trong `read()`/`accept()` — **1 thread = 1 syscall đang chờ**, kernel phải quản lý 10k waiter; context switch cao.
- **Nginx epoll (push-per-event):** `epoll_wait` trả về **chỉ fd ready** — 1 syscall gom nhiều event; `select` sẽ O(n) scan mỗi lần, **epoll O(1) per event** (kernel giữ ready-list). Read/write non-blocking → thread không bao giờ chờ I/O.
- Về số lượng syscall tuyệt đối mỗi request (accept/read/write/close) tương đương — **khác biệt là mỗi syscall có block thread nào không và chi phí chờ đợi**.

**3. Behavior khi client half-open (gửi FIN một chiều / mất mạng):**
- **Apache:** thread/process **block vĩnh viễn trong `read()`** không data, không FIN → **1 slot/thread bị chiếm mãi** → thread pool full → accept queue tràn → connection mới reject (đúng chuỗi PART 2: 18k ESTABLISHED idle, CPU idle 90%, không nhận connection mới). Thiếu keepalive/timeouts thì không có gì cắt.
- **Nginx:** connection chỉ là **entry trong epoll tree** — không thread nào bị giữ. Dùng **TCP keepalive, `EPOLLRDHUP` (FIN), read timeout** để detect half-open rồi `EPOLL_CTL_DEL + close` → giải phóng slot, thread rảnh tiếp event khác.

**4. Vì sao Apache 2.4 event MPM gần hơn nhưng vẫn khác:**
- **Gần hơn:** event MPM **dùng epoll/poll cho keep-alive idle** — không giữ thread khi connection im lặng (khắc phục điểm yếu lớn nhất của worker MPM).
- **Vẫn khác biệt:**
  1. Vẫn **thread-per-request khi đang xử lý** (active request cần 1 thread) → giới hạn concurrency theo thread, stack vẫn tốn cho request đang chạy — Nginx dùng **state machine hoàn toàn non-blocking** (kể cả khi chờ upstream/DB).
  2. Mô hình **process/thread truyền thống** — mỗi request là thread với stack + TLS context; Nginx worker xử lý hàng nghìn conn bằng **1 thread event loop**.
  3. **Apache vẫn pull-block syscall cho request đang phục vụ**; Nginx hoàn toàn push. Event MPM là "epoll cho phần idle", không phải "toàn bộ I/O non-blocking".
- **Kết luận C10K:** cùng workload, khác **mô hình tương tác với kernel**: pull-per-thread (blocking) vs push-per-event (epoll) — lý do Nginx ~50MB vs Apache ~800MB+.

---

#### Câu 10: Mối quan hệ giữa 5 khái niệm: fd table, pipe, dup2, epoll, signalfd. Trình bày sơ đồ lập luận cho câu: "trên Unix, signal, I/O readiness, và IPC đều là fd — đây là lý do 1 event loop xử lý được tất cả".

**Đáp án:**

**Sơ đồ lập luận (chuỗi nhân quả):**

```
[Everything is a file]
    │  kernel objects (file, socket, pipe, signalfd, timerfd, eventfd, epoll instance)
    │  đều được represent bằng 1 entry trong fd table (index → open file description)
    ▼
[fd table — ngôn ngữ chung] ── API thống nhất: read / write / close / poll
    │
    ├── pipe() ──────── tạo 2 fd (read end, write end) ──► IPC = truyền fd
    │                     shell "|" = pipe + dup2(fd, 0/1) + fork + exec + waitpid
    │
    ├── dup2(old,new) ─ thao tác trên fd table ──► shell ">", "<", redirect
    │                     (atomic close+copy → không race mất fd)
    │
    ├── signalfd(mask) ─ biến signal delivery thành "fd readable"
    │                     signal giờ cũng là 1 fd → không cần handler truyền thống
    │
    └── epoll_ctl(epfd, ADD, fd, ...) ─ đăng ký BẤT KỲ fd nào vào interest set
                          │  (vì fd uniform → socket fd, pipe fd, signalfd, timerfd
                          │   đều add được vào CÙNG 1 epoll instance)
                          ▼
              [1 event loop]: epoll_wait trả về list fd ready
                          │
                          ▼
              switch (fd):
                socket ready → đọc/ghi I/O mạng
                pipe ready   → xử lý IPC
                signalfd     → xử lý signal như 1 event
                timerfd      → timeout/timer
```

**Trình bày thành lời:**
1. **Bước 1 — fd table là ngôn ngữ chung:** mọi thứ kernel cho phép user-space thao tác (file, socket, pipe, signal, timer, epoll chính nó) đều trả về **fd** → cùng bộ syscall `read/write/close`.
2. **Bước 2 — IPC bằng fd:** `pipe()` trả 2 fd; truyền fd qua unix socket (`SCM_RIGHTS`) → IPC không cần primitive riêng.
3. **Bước 3 — điều khiển bằng fd table:** `dup2` chuyển hướng 0/1/2 → toàn bộ "tính năng shell" (redirect, pipeline) dựng từ fd table + fork + exec, không primitive nào khác.
4. **Bước 4 — readiness bằng fd:** epoll **không quan tâm fd là gì** — chỉ theo dõi trạng thái ready của fd → có thể theo dõi socket + pipe + timer **cùng lúc**.
5. **Bước 5 — signal thành fd:** `signalfd` biến signal thành event readability → **signal, I/O, IPC, timer đều là event trên fd**.

**Kết luận:** *"signal, I/O readiness, và IPC đều là fd"* → **đúng 1 event loop (`epoll_wait`) xử lý tất cả**: Nginx, Node (libuv), systemd (`sd_notify` qua unix socket — cũng là fd!) đều vận hành theo cách này. Đây là lý do Node không cần thread-per-connection: listen-socket, child pipe, signal, timer đều đăng ký vào cùng epoll của libuv.

---

### D. Câu Staff (1 câu)

#### Câu 11: Service Java đã 3 lần cùng kiểu sự cố (zombie / thread explosion / không graceful shutdown) trong 6 tháng. Thiết kế chương trình 90 ngày: 3 thay đổi kỹ thuật code-level, 2 thay đổi quy trình (review/lint/CI), 2 SLI mới, 1 "kiến thức OS-level" mỗi engineer phải demonstrate trong tech talk — kèm metric chứng minh thành công.

**Đáp án mẫu (Staff/Principal level):**

**3 thay đổi kỹ thuật code-level:**

1. **Chuẩn hóa mọi spawn site — không còn zombie:**
   - Mọi `Runtime.exec`/`ProcessBuilder.start()` **bắt buộc** `waitFor(timeout)` hoặc `onExit()` trong vòng 50 dòng; mọi fd mới mở với `O_CLOEXEC`/`FD_CLOEXEC`; `signal(SIGPIPE, SIG_IGN)` + check `EPIPE`.
   - Migrate service I/O từ thread-per-conn sang **Netty `EPollEventLoopGroup`** (2 event loop, non-blocking) + TCP keepalive + read timeout — giải quyết thread explosion và half-open (bài: RSS ~6GB → ~400MB).
   - **Graceful shutdown:** SIGTERM handler — drain accept trước, chờ in-flight tối đa N giây, exit 0; Docker `--init`/tini để PID 1 forward signal + reap.

**2 thay đổi quy trình (review/lint/CI):**

1. **Lint + CI gate:** custom rule (Error Prone/SpotBugs) **chặn** `Runtime.exec` không kèm waitFor; CI smoke test: integration test xong rồi chạy `ps -o stat=` assert **0 zombie**; strace count check (2 clone + 2 execve + wait) như Lab 58.1.
2. **Review checklist + runbook 1 trang + postmortem template:** checklist PR spawn/fd/signal; runbook: *"Z trong ps → check spawn site; ESTABLISHED idle → check keepalive; EMFILE/EAGAIN → check CLOEXEC + ulimit"*; blameless postmortem (lesson 57) **bắt buộc có bằng chứng OS-level** (ps/strace//proc), không nhận "code sai" suông.

**2 SLI mới:**

1. **Accept latency p99 < 50ms** — bắt được failure mode "không nhận connection" trước khi user kêu (đúng SLI PART 11).
2. **Process hygiene: zombie count = 0 trong prod + fork EAGAIN rate = 0** — đo bằng agent quét `ps` định kỳ; alert khi Z > 0.

**1 kiến thức OS-level mỗi engineer demonstrate trong tech talk:**
- Mỗi engineer **10 phút live demo trên staging**: dùng `ps`/`strace -f -e trace=clone,execve,wait4`/`/proc/self/fd` **tự chẩn đoán 1 incident giả lập** (một là zombie storm, một là ET hang) — chứng minh đọc được process model, không chỉ code application.

**Metric chứng minh chương trình thành công (sau 90 ngày):**
- **0 lần tái phát** 3 loại sự cố trong 6 tháng tiếp theo.
- **Zombie count = 0** ở prod 90 ngày liên tục (SLI 2 green).
- **Accept latency p99 < 50ms** ổn định (SLI 1 green).
- **100% spawn site** pass lint rule (CI block 0 bypass).
- **8/8 engineer** pass tech talk OS-level demo (rubric: chẩn đoán đúng 2/2 tình huống).
- **Graceful shutdown success rate > 99%**: `docker stop` exit 0 trong < N giây.

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 58.1 — Mini shell: fork + exec + pipe + zombie-free (60–90 phút)

**Mục tiêu:** Viết shell 1 dòng lệnh (`cmd1 | cmd2`) bằng C, không zombie sau 100 lần chạy.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Cấu trúc chính (`minishell.c`):**
```c
// gcc -Wall -o minishell minishell.c
// Hỗ trợ: ./minishell "echo hello | wc -l"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: minishell \"cmd1 | cmd2\"\n"); return 1; }

    // Bước 1: parse argv thành 2 command (đơn giản: tách theo " | ")
    char *line = argv[1];
    char *pipe_pos = strstr(line, " | ");
    if (!pipe_pos) { fprintf(stderr, "need: cmd1 | cmd2\n"); return 1; }
    *pipe_pos = '\0';
    char *cmd1 = line, *cmd2 = pipe_pos + 3;

    // Bước 2: pipe() → 2 fd
    int pfd[2];
    if (pipe(pfd) < 0) { perror("pipe"); return 1; }

    // Bước 3: fork child A — ghi vào pipe
    pid_t a = fork();
    if (a < 0) { perror("fork"); return 1; }
    if (a == 0) {
        dup2(pfd[1], 1);          // stdout → pipe write end
        close(pfd[0]); close(pfd[1]);
        execlp("sh", "sh", "-c", cmd1, NULL);  // hoặc split argv thủ công
        perror("exec cmd1"); _exit(127);       // exec chỉ trả về khi THẤT BẠI
    }

    // Bước 4: fork child B — đọc từ pipe
    pid_t b = fork();
    if (b < 0) { perror("fork"); return 1; }
    if (b == 0) {
        dup2(pfd[0], 0);          // stdin ← pipe read end
        close(pfd[0]); close(pfd[1]);
        execlp("sh", "sh", "-c", cmd2, NULL);
        perror("exec cmd2"); _exit(127);
    }

    // Bước 5: parent — close cả 2 fd (quan trọng: nếu không close, cmd2 không nhận EOF!)
    close(pfd[0]); close(pfd[1]);

    // waitpid cả 2 (hoặc SIGCHLD + WNOHANG), in exit code
    int status; pid_t w;
    while ((w = waitpid(-1, &status, 0)) > 0)
        printf("[minishell] child %d exited code=%d\n", w,
               WIFEXITED(status) ? WEXITSTATUS(status) : -1);
    return 0;
}
```

**Bước 6 — Stress 100 lần + verify không zombie:**
```bash
for i in $(seq 1 100); do ./minishell "echo hello | wc -l"; done
# Verify: trong lúc loop, hoặc sau đó — không có Z
ps -o pid,stat,cmd -C minishell | grep -c 'Z' || echo "0 zombie ✓"
# Chi tiết hơn: đếm child của minishell
```

**Bước 7 — Verify strace:**
```bash
strace -f -e trace=clone,execve,wait4 ./minishell "echo hello | wc -l"
# Expected: đúng 2 clone (hoặc clone3) + 2 execve + wait4 (parent)
```

**Bước 8 — Test lỗi cmd không tồn tại:**
```bash
./minishell "nonexistent_cmd | wc -l"
# Expected: in lỗi rõ ràng (exec cmd1: ...), không crash, vẫn reap child B (in exit code 127)
```

**Acceptance criteria (checklist):**
- [x] `echo hello | wc -l` in đúng output của shell thật (`1`)
- [x] Sau 100 lần chạy: **0 zombie** (không có `Z` trong `ps`)
- [x] fd sau fork được close đúng cả 2 phía (parent close 2 fd trước khi wait; child close cả 2 sau dup2) — verify bằng `ls -l /proc/self/fd` trong child (tùy chọn log)
- [x] `cmd1` không tồn tại → in lỗi rõ ràng, không crash, vẫn reap child B
- [x] `strace -f -e trace=clone,execve,wait4` cho thấy đúng 2 clone + 2 execve + wait

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Pipeline chạy đúng, error handling, 0 zombie sau 100 lần |
| **Performance** | 20% | 100 lần chạy không rò fd, không tích lũy process; stress pass |
| **Code quality** | 30% | Đóng fd đúng cả 2 phía, exec error path, không busy-wait |

**Điểm chi tiết:**
- **Functional (50%):**
  - 15%: `echo hello | wc -l` in đúng `1`
  - 15%: 0 zombie sau 100 lần (verify bằng `ps` state không có `Z`)
  - 10%: cmd không tồn tại → lỗi rõ ràng, không crash, child B vẫn reap
  - 10%: strace: 2 clone + 2 execve + wait khớp
- **Performance (20%):**
  - 10%: fd close đúng — parent close 2 fd trước wait (nếu không: cmd2 không bao giờ nhận EOF → treo); child close cả 2 sau dup2
  - 10%: Loop 100 lần không tăng số process rác (so `ps` trước/sau)
- **Code quality (30%):**
  - 10%: `dup2` + close đúng thứ tự; dùng `_exit(127)` sau exec fail (không dùng `return` trong path đã fork)
  - 10%: `waitpid` reap cả 2 child, in exit code
  - 10%: Code sạch, có check lỗi fork/pipe, không memory leak (strdup khi parse nếu có)

---

### Lab 58.2 — C10K epoll benchmark: chứng minh < 50MB (60–90 phút)

**Mục tiêu:** Chạy server epoll (code 3.5) với 10,000 kết nối đồng thời, đo RSS, so sánh với mô hình thread-per-conn bằng Java.

**Gợi ý đáp án:**

**Bước 1 — Build & chạy epoll server:**
```bash
gcc -O2 -Wall -o epoll_echo epoll_echo.c   # code trong PART 3.5
ulimit -n 65535
./epoll_echo 8080 &
SERVER_PID=$!
sleep 0.5
```

**Bước 2 — Mở 10,000 socket, gửi `ping\n`, đọc reply:**
```bash
# Bash (đơn giản, mỗi connection 1 subshell):
for i in $(seq 1 10000); do
  (exec 3<>/dev/tcp/127.0.0.1/8080; printf 'ping\n' >&3; read -r _ <&3) &
done; wait

# Hoặc Python asyncio cho ổn định hơn — mỗi client gửi "ping\n", assert nhận lại "ping\n"
```

**Bước 3 — Đo metrics:**
```bash
ps -o pid,rss,cmd -p $SERVER_PID            # RSS (KB) — mong đợi < 50MB, thường < 10MB
ls /proc/$SERVER_PID/task | wc -l           # số thread — mong đợi = 1
# Thời gian hoàn tất: time ở script client
```

**Bước 4 — So sánh Java thread-per-conn:**
```java
// ThreadPoolExecutor(10000) + ServerSocket accept → mỗi connection 1 thread block read
// Cùng load 10k socket → đo: ps -o rss= -p JAVA_PID
// Mong đợi: RSS > 500MB (stack mặc định 1MB × 10k ≈ 10GB theoretical, thực tế bị giới hạn
//             bởi pool size — nếu pool = 10000 thread → > 500MB–GB; ghi số liệu THẬT vào báo cáo)
```

**Bước 5 — Test LT vs ET (bug FS-3):**
- Sửa handler ET **không drain** (chỉ `read` 1 lần, return) → client gửi **2 messages** (`msg1\nmsg2\n` trong 1 write hoặc 2 write liên tiếp) → quan sát **msg2 bị kẹt** (server echo msg1, không echo msg2).
- Sửa bằng `while ((n = read(...)) > 0)` đến EAGAIN → 2 messages đều echo → pass.

**Acceptance criteria (checklist):**
- [x] 10,000/10,000 echo thành công (mỗi client nhận đúng `ping`)
- [x] RSS epoll server **< 50MB** (thường < 10MB); `task/` chỉ **1 thread**
- [x] Java thread-per-conn cùng load: RSS **> 500MB** (với stack mặc định) — ghi số liệu thật vào báo cáo
- [x] Demo bug ET: log chứng minh message bị bỏ sót khi không drain, rồi sửa bằng loop-EAGAIN → pass
- [x] `strace -c` cho thấy số `epoll_wait` không tăng tuyến tính theo số connection (so với `select` nếu thêm)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 40% | 10k echo OK, 1 thread, 0 zombie/leak |
| **Performance** | 35% | RSS < 50MB, so sánh Java, ET demo + fix pass |
| **Code quality** | 25% | Strace/đo đạc đúng, giải thích LT vs ET, báo cáo số liệu thật |

**Điểm chi tiết:**
- **Functional (40%):**
  - 15%: 10,000/10,000 connection echo đúng (tỷ lệ 100%, không timeout)
  - 10%: RSS server < 50MB (đo bằng `ps -o rss=`)
  - 10%: `ls /proc/PID/task | wc -l` = 1 (không thread/conn)
  - 5%: Server không crash/leak fd sau test (kiểm tra `/proc/PID/fd` count ổn định)
- **Performance (35%):**
  - 15%: So sánh với Java thread-per-conn: RSS Java > 500MB (số liệu thật, có log)
  - 10%: Ghi thời gian hoàn tất 10k connect (benchmark reproducible)
  - 10%: Demo ET bug: log chứng minh msg2 kẹt → fix loop-EAGAIN → cả 2 msg pass
- **Code quality (25%):**
  - 10%: `strace -c` chứng minh epoll_wait không O(n) theo connections
  - 10%: Giải thích được tại sao RSS thấp (không stack/conn, entry kernel epoll tree)
  - 5%: Báo cáo có số đo thật, không số bịa; script test chạy lại được

---

### Lab 58.3 (bonus) — Graceful shutdown bằng signal (30–45 phút)

**Mục tiêu:** Server Java/C bắt SIGTERM, drain, exit 0; verify trong Docker.

**Gợi ý đáp án:**

**Bước 1 — C server bắt SIGTERM:**
```c
volatile sig_atomic_t shutting_down = 0;
void on_term(int sig) { (void)sig; shutting_down = 1; }  // chỉ set flag — async-signal-safe!

// main:
struct sigaction sa = { .sa_handler = on_term, .sa_flags = SA_RESTART };
sigaction(SIGTERM, &sa, NULL);

for (;;) {
    int n = epoll_wait(...);
    if (shutting_down) {
        fprintf(stderr, "draining...\n");
        close(lfd);                       // đóng listening socket TRƯỚC
        // chờ request đang chạy xong tối đa N giây (deadline)
        time_t deadline = time(NULL) + N;
        while (active_requests > 0 && time(NULL) < deadline)
            drain_one_event_with_timeout(...);
        _exit(0);                         // exit 0
    }
    // ... handle events ...
}
```

**Bước 2 — Java tương đương:** `Runtime.getRuntime().addShutdownHook(...)` (JVM bắt SIGTERM) → drain accept, `serverChannel.close()`, chờ executor quiesce N giây, `System.exit(0)`.

**Bước 3 — Verify:**
```bash
./epoll_echo 8080 & PID=$!
sleep 0.5
kill -TERM $PID
wait $PID; echo "exit code = $?"    # Expected: 0, log thấy "draining..."
# Không có zombie con: ps -o stat= -p children | grep -c Z → 0
# kill -9 được ghi nhận là "không graceful" trong log (nếu app có logging)
```

**Bước 4 — Docker:**
```dockerfile
# ENTRYPOINT ["node", "server.js"] hoặc tini — KHÔNG dùng sh -c (Câu 6)
STOPSIGNAL SIGTERM
```
```bash
docker run -d --name svc myapp
time docker stop svc                 # Expected: < N giây
docker inspect svc --format '{{.State.ExitCode}}'   # Expected: 0
```

**Acceptance criteria (checklist):**
- [x] Server Java/C bắt SIGTERM, in "draining...", đóng listening socket trước, chờ request đang chạy xong tối đa N giây, rồi exit 0
- [x] `kill -TERM` không để lại zombie con (nếu có spawn subprocess); `kill -9` được ghi nhận là "không graceful" trong log
- [x] Trong Docker: `docker stop` trả về trong < N giây, container exit code 0

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | SIGTERM → drain → exit 0; Docker stop < N giây, exit 0 |
| **Performance** | 20% | Drain có deadline N giây (không treo vô hạn); không zombie sau shutdown |
| **Code quality** | 30% | Handler async-signal-safe (flag, không printf trong handler C); có shutdown hook/Docker config đúng |

**Điểm chi tiết:**
- **Functional (50%):**
  - 15%: `kill -TERM` → log "draining..." → listening socket đóng trước → exit 0
  - 15%: Trong Docker: `docker stop` < N giây, exit code 0
  - 10%: Không zombie sau `kill -TERM` (có spawn subprocess)
  - 10%: `kill -9` được ghi nhận "không graceful" trong log (phân biệt 2 chế độ kill)
- **Performance (20%):**
  - 10%: Drain có deadline N giây — request treo không block shutdown vĩnh viễn
  - 10%: In-flight request đang chạy được hoàn tất (hoặc abort có chủ đích) trước exit
- **Code quality (30%):**
  - 10%: C: handler chỉ set `volatile sig_atomic_t` (async-signal-safe, không printf/malloc)
  - 10%: Java: dùng shutdown hook / SIGTERM handler đúng (không dựa vào kill -9)
  - 10%: Dockerfile: ENTRYPOINT exec-form hoặc `--init`, có `STOPSIGNAL` — giải thích được tại sao `sh -c` fail (Câu 6)

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian (toàn bài):** 10 giờ (theo lesson header "Thời gian ước tính: 10 giờ" — mức Senior/Staff, học sâu)

**Phân bổ gợi ý:**
- **PART 1–2 (Learning Objectives + Problem First):** 20 phút
- **PART 3 (Runnable Code First — 7 đoạn code C/Java/TS):** 90 phút *(chạy lại từng demo: fork_exec, sigchld, zombie, dup2, epoll_echo, ProcModelDemo, child_fork_demo)*
- **PART 4–5 (First Principles + Deep Technical — COW, exec table, signals, fd, epoll):** 90 phút
- **PART 6–9 (Mermaid + Real-World + Failure FS-1..7 + Trade-offs):** 60 phút
- **PART 10 (Labs):** 150–225 phút (2h30–3h45)
- **PART 11–12 (Staff case + Assessment 11 câu):** 60 phút *(làm assessment sau khi đọc xong, tự chấm)*
- **PART 13–14 (10 Flashcards + Summary):** 30 phút

**Chi tiết Labs:**
- **Lab 58.1 (Mini shell fork+exec+pipe):** 60–90 phút *(phần lớn: parse args, đúng thứ tự close fd, strace verify)*
- **Lab 58.2 (C10K epoll <50MB):** 60–90 phút *(cần build epoll_echo, script 10k client, đo RSS + so Java + demo ET bug)*
- **Lab 58.3 (Graceful shutdown, bonus):** 30–45 phút *(dựa trên server có sẵn, thêm SIGTERM handler + Docker test)*

**Recommendation:** Làm **Lab 58.1 + Lab 58.2** (120–180 phút) là đạt completion criteria cốt lõi (fork-exec pipe + epoll 10k < 50MB); **Lab 58.3** làm nếu cần đủ graceful shutdown cho production/Staff track. Đánh giá 11 câu PART 12 nên làm **sau** labs để tự chấm ≥ 8/11.

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Không có câu tự kiểm tra riêng ngoài PART 12** — 11 câu assessment (5 ngắn + 3 tình huống + 2 phân tích + 1 Staff) cover toàn bộ kiến thức cần thiết.

**Flashcards (PART 13) — 10 cards, đáp án để tự chấm:**

| # | Câu | Đáp án |
|---|-----|--------|
| 1 | `fork()` trả về gì ở parent, child, lỗi? Vì sao 0 ở child? | Parent: PID của child. Child: 0. Lỗi: -1 (vd EAGAIN). Child nhận 0 vì nó đã *là* process đó — không cần "ID mới" để tự nhận diện; parent cần PID thật để wait/kill |
| 2 | Exec nào search PATH, exec nào nhận envp riêng? | Search PATH: `execlp`, `execvp`. Nhận envp: `execle`, `execve`. Còn lại (`execl`, `execv`) không. Tất cả quy về 1 syscall `execve` |
| 3 | Tại sao SIGCHLD default = Ign nhưng vẫn phải `waitpid()`? | Ign chỉ nghĩa là kernel không *làm gì* với handler; exit status vẫn phải parent đọc. Không wait → zombie chiếm PID table. **Ign ≠ auto-reap** |
| 4 | Orphan khác zombie thế nào, ai reap orphan? | Zombie = đã chết, chưa reap, giữ bảng process (Z). Orphan = còn sống, mất parent → reparent về PID 1 (hoặc subreaper qua `PR_SET_CHILD_SUBREAPER`); PID 1 reap khi orphan *chết*. Orphan không tồn tại vô hạn như zombie |
| 5 | `FD_CLOEXEC` giải quyết vấn đề gì? | fd rò vào program sau exec (vd listening socket bị shell/con giữ). CLOEXEC = kernel tự close fd khi execve thành công. Bật bằng fcntl hoặc open flag `O_CLOEXEC` (an toàn hơn — không race với exec) |
| 6 | Level-triggered vs edge-triggered epoll: khác 1 câu, lỗi kinh điển của ET? | LT: báo mỗi lần fd còn ready (không cần drain hết). ET: báo 1 lần khi *chuyển* sang ready → **phải loop read/accept đến EAGAIN**, nếu không data kẹt không báo lại |
| 7 | `dup2` dùng ở đâu trong lịch sử Unix? | Redirect `>` `>>` `<` `\|` trong shell, swap stdout ra file/pipe/socket (logger, CGI), socketpair trick. **Atomic close+copy** của dup2 tránh race mất fd mới |
| 8 | Vì sao handler signal không được printf/malloc? | Reentrancy: handler có thể ngắt code đang giữ stdio/heap lock → deadlock; malloc không async-signal-safe. Chỉ dùng `write`/`_exit`/`sig_atomic_t` flag, xử lý chính ở main loop |
| 9 | `EPOLLONESHOT` và `EPOLLEXCLUSIVE` giải quyết gì? | ONESHOT: fd báo 1 lần rồi "tắt" → mỗi lúc chỉ 1 thread xử lý 1 fd (an toàn với thread pool). EPOLLEXCLUSIVE: nhiều thread chờ cùng epoll → chỉ đánh thức 1 thread mỗi event → tránh thundering herd |
| 10 | Vì sao Nginx 10k conn ~50MB còn Apache prefork ~800MB+? | Prefork = 1 process/conn (stack + task_struct + page tables nhân bản). Nginx = vài worker epoll, mỗi conn chỉ là 1 entry trong epoll tree của kernel — không stack userspace riêng |

**Completion Criteria (PART 14) — self-check:**
- [ ] Viết được C program fork+exec với pipe parent-child, chạy đúng, giải thích từng return value (Lab 58.1)
- [ ] Xử lý SIGCHLD không tạo zombie: chứng minh bằng `ps` state không có `Z` sau 100 lần spawn
- [ ] Diễn giải được 6 biến thể exec (PATH/env/kiểu args) trong bảng, không tra tài liệu
- [ ] Trace được orphan lifecycle đến PID 1/subreaper và giải thích double-fork daemonize
- [ ] Dùng dup2 chuyển stdout vào file và giải thích fd table qua `/proc/self/fd`
- [ ] Chạy epoll server 10,000 connections: RSS < 50MB, 1 thread, 100% echo OK (Lab 58.2)
- [ ] Chỉ ra bug ET không-drain và sửa bằng loop-EAGAIN; có test regression
- [ ] Giải thích được câu chuyện mở bài: từ blocking I/O + không signal + không reap → incident P0 (PART 2 ↔ PART 8)
- [ ] Trả lời được câu 6–8 và câu Staff 11 không cần tài liệu

**Benchmark tự chấm:** ≥ 8/11 câu PART 12 + ≥ 8/10 flashcard + Lab 58.1 (5 checklist) & Lab 58.2 (5 checklist) pass = hoàn thành bài.

---

## GHI CHÚ CUỐI

**Về file HTML:** `lesson_58.html` **đã tồn tại** nhưng tại `lessons/stage-01/lesson_58.html` (Stage 1 — Computer Science Fundamentals), **không** phải `lessons/stage-05/lesson_58.html` như đường dẫn gợi ý trong task. Answer key này được xây dựng từ HTML thật đó — khớp 11 câu PART 12 (5 ngắn + 3 tình huống + 2 phân tích + 1 Staff), 3 lab PART 10 (58.1, 58.2, 58.3), 10 flashcard PART 13, completion criteria PART 14. **KHÔNG sửa HTML.**

**Về numbering/stage:** HTML breadcrumb ghi "Stage 1" nhưng lesson-nav link "Bài trước: `../stage-05/lesson_57.html`" và "Bài sau: `../stage-03/lesson_59.html`" — có sự không nhất quán numbering/stage trong dự án (giống case đã ghi ở answer key lesson_59). Answer key này theo **nội dung HTML thực tế** (Lesson 58 — OS/Linux Process Model); cần reconcile stage path khi migrate.
