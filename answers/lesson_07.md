# Answer Key — Lesson 7: Đa luồng Java từ bản chất đến production

> Nguồn: `lessons/stage-02/lesson_07.html` (Stage 2 | Java Mastery | Lesson 7)
> Tài liệu tham khảo: Part 3 (code đã xác minh), Part 4–5 (first principles), Part 8 (failure), Part 9 (trade-off), Part 13 (flashcards).
> File này chỉ là đáp án gợi ý để đối chiếu — không sửa HTML bài học.

---

## 1. PART 12 — Đáp án Knowledge Assessment (11 câu)

### A. Câu hỏi hiểu biết (5)

**A1. Phân biệt `start()` và `run()`; gọi `run()` trực tiếp có tạo thread mới không? Log quan sát được?**

- `t.start()` tạo một thực thể thread OS mới (từ trạng thái NEW → RUNNABLE) và JVM tự gọi `run()` **trên thread đó**.
- Gọi `t.run()` **trực tiếp** chỉ là một hàm thường: chạy **trên chính thread gọi** (thường là main), **không tạo thread mới**.
- Quan sát trên log: với `run()` trực tiếp, tên thread in ra vẫn là `main` (hoặc tên thread gọi), dù bạn đặt tên "thread-2" cho object; concurrency biến mất mà không báo lỗi. Đây là bug "âm thầm" kinh điển.
- Điểm chốt: chỉ `start()` chuyển NEW → RUNNABLE; `run()` không đi qua transition nào.

**A2. `newCachedThreadPool` vs `newFixedThreadPool` — sizing (core/max/queue) và khi nào dùng?**

| | `newFixedThreadPool(n)` | `newCachedThreadPool` |
|---|---|---|
| core / max | n / n | 0 / `Integer.MAX_VALUE` |
| queue | `LinkedBlockingQueue` **unbounded** | `SynchronousQueue` (0 chỗ chứa) |
| keepAlive | 0 (core thread sống mãi) | 60s |
| Rủi ro | Queue phình vô hạn → **latency âm thầm** khi bão hòa (không bao giờ reject) | Burst ngắn → **thread explosion** → native OOM / context-switch storm |
| Dùng khi | Load ổn định, CPU-bound hoặc IO đoán trước được; cần giới hạn cứng tài nguyên | Task cực nhẹ (< ~1ms), không dự đoán burst — **tránh trong production** |

Nhớ chi tiết "pool chỉ vượt core khi **queue đầy**" — `newFixedThreadPool` (core=max, queue unbounded) **không bao giờ** kích hoạt rejection.

**A3. `thenApply` vs `thenCompose` — khi nào dùng? Mỗi loại trả về gì?**

- `thenApply(fn)` = **map**: `fn: T → U`, chuỗi tiếp theo nhận `U`. Trả về CF có giá trị `U`.
- `thenCompose(fn)` = **flatMap**: `fn: T → CompletionStage<U>` (một CF bất đồng bộ khác), chuỗi tiếp theo nhận thẳng `U`. Dùng khi bước sau **tùy thuộc** vào kết quả bước trước và chính nó là async (ví dụ: check inventory xong rồi mới gọi pricing).
- Nếu dùng `thenApply` với hàm trả CF, bạn được `CompletableFuture<CompletableFuture<U>>` lồng nhau → `thenCompose` để "flatten".
- Quy tắc: cùng mức độ độc lập → `thenApply`; phụ thuộc + async tiếp → `thenCompose`.

**A4. `shutdown()` vs `shutdownNow()`? Task đang chạy và task mới xử lý ra sao?**

- `shutdown()`: **từ chối task mới** (submit sau đó bị reject) nhưng **chạy hết** task đã nhận; trả về ngay, dùng `awaitTermination(timeout)` để chờ tới TERMINATED.
- `shutdownNow()`: từ chối task mới **+ gửi interrupt** cho các worker đang chạy, trả về danh sách task chưa chạy. Không force-kill được code **không tôn trọng interrupt** (đây là lý do nuốt `InterruptedException` là tội lớn — shutdown treo).
- Trạng thái: RUNNING → SHUTDOWN → TERMINATED (hoặc STOP/TIDYING bên trong ThreadPoolExecutor).

**A5. Vì sao `counter++` không thread-safe dù "1 dòng"? `volatile` có đủ không?**

- `counter++` là **read-modify-write** không nguyên tử: đọc giá trị vào register → +1 → ghi lại. Hai thread cùng đọc 5000 → cả hai ghi 5001 → **mất update**.
- `volatile` chỉ đảm bảo **visibility** (thread khác thấy đọc/ghi đơn lẻ mới nhất), **không** làm compound action atomic. Nó sửa được race *đọc-trước-khi-ghi-sau* (flag, snapshot), không sửa được race *mất update*.
- Fix: `AtomicInteger` (CAS retry), `synchronized`, hoặc `LongAdder` cho counter write-heavy.

### B. Phân tích tình huống (3)

**B1. 40 thread BLOCKED cùng chờ monitor của cùng 1 object — deadlock hay starvation?**

- **Starvation nhiều hơn khả năng**: 40 thread chờ **cùng một lock** mà lock được giữ bởi 1 thread đang chạy thì không có chu kỳ — chỉ là contention một phía (một thread giữ lâu, 40 chờ).
- **Deadlock cần bằng chứng chu kỳ**: thread dump phải có ≥ 2 lock tạo vòng (thread X giữ lock A chờ B, thread Y giữ B chờ A). `jstack` sẽ in `"Found one Java-level deadlock"` kèm stack cả 2 phía. Nếu chỉ có 1 lock trong cảnh báo → không phải deadlock.
- Phân biệt bằng evidence: (a) tìm deadlock section của dump; (b) `ThreadMXBean.findDeadlockedThreads()` trả mảng thread-id (null nếu không có chu kỳ); (c) xem thread **giữ** lock đang ở đâu — nếu đang chạy/held bình thường → starvation.
- Sửa: giảm thời gian giữ lock (critical section ngắn), tách lock, `tryLock(timeout)` + backoff, xem lại lock granularity; nếu đúng là contention thì cân nhắc giảm tải/queue ở tầng trên.

**B2. Pool 10, task IO 2s, arrival 20 req/s — tính và đề xuất.**

- Little's Law: `L ≈ λ × S = 20 × 2 = 40` job cần xử lý **song song bất kỳ lúc nào**; pool chỉ có 10 → **còn thiếu 30** → queue tăng đều ~30 job/lần tính → queue phình vô định.
- Utilization: xử lý được `10 / 2 = 5 req/s`, arrival 20 req/s → **overload 4×** (λ > μ). Queue growth = `20 − 5 = 15 req/s` tích lũy.
- **Không** chỉ "tăng pool" mù: tính lại bằng Little's Law (`threads ≈ cores × (1 + wait/compute)` cho IO-bound). Đề xuất cụ thể:
  1. Tính sizing đúng cho IO-bound (ví dụ 16 core, ratio 20 → ~176 threads) **hoặc** chuyển sang async để không giữ thread khi chờ.
  2. **Bounded queue** + rejection policy (CallerRuns/Abort) → backpressure thật sự, fail fast thay vì queue nuốt memory.
  3. Đặt **timeout** cho mỗi task + admission control ở tầng nhận request.
  4. Metric: `getQueue().size()`, `active == poolSize` kéo dài → alert trước khi sập.

**B3. `exceptionally` không bao giờ chạy dù backend hay lỗi — tại sao?**

- Cơ chế: exception complete CF **exceptionally** và **lan truyền dọc chuỗi** dependent node — mỗi node downstream chuyển exceptional với cùng cause, **cho tới khi** một node `exceptionally`/`handle` nuốt nó. Nếu không ai handle → exception **im lặng** (không log, không fallback), request treo tới timeout.
- 2 lý do phổ biến:
  1. **Handler đặt sai chỗ / không có trên đường lan truyền**: ví dụ `exceptionally` gắn vào nhánh `invPrice` trong khi lỗi xảy ra ở nhánh `charge`, hoặc gắn **trước** step ném lỗi (handler đã chạy với kết quả thành công ban đầu). Fix: gắn `exceptionally`/`handle` **sau** step có thể fail, hoặc áp cho từng future riêng trước khi `allOf`/`thenCombine`.
  2. **Handler tự ném exception mới** (hoặc `allOf` nuốt lỗi của 1 future nhưng callback `join()` bên trong ném lại mà không được bắt) → exceptional thứ cấp lại bị quên. Fix: `exceptionally` phải **luôn trả giá trị** (không throw); mọi chain kết thúc bằng `whenComplete` (log) hoặc `exceptionally` (fallback); dùng `handle((r, ex) -> ...)` khi cần xử lý cả 2 nhánh.

### C. Thiết kế hệ thống (2)

**C1. Checkout 1000 req/s, 5 dependency × 50ms, p99 < 500ms.**

- **Model**: async non-blocking với `CompletableFuture` + **executor riêng per-dependency (bulkhead)** — 5 call chạy song song, wall-clock ≈ max(50ms) + overhead ≈ 60–100ms, dư budget cho 500ms. (Thread-per-request sẽ cần ~1000 thread = không khả thi; pool+queue tuần tự thì 250ms baseline + jitter gần SLO.)
- **Sizing pool**: mỗi dependency IO-bound, wait 50ms / compute ~1ms → ratio ~50 → `threads ≈ cores × (1 + 50)`; nhưng vì **giới hạn bởi resource downstream** (DB, HTTP backend) nên sizing theo backend capacity, không theo cores. Practical: pool riêng ~32–64/backend với **bounded queue**. Dùng Little's Law kiểm tra: λ=1000/s × S=0.05s = **50 job song song mỗi dependency** → pool ≥ 50 (hoặc async để không giữ thread).
- **Timeout/retry**: `orTimeout(100–150ms)` mỗi hop (budget = 500ms / số hop), retry **chỉ cho charge** (idempotent), backoff, retry 1 lần max.
- **Failure strategy**: inventory fail → reject/giữ đơn; fraud fail → `holdForReview` (degrade có kiểm soát); charge fail → retry rồi `holdForReview`; guard cuối `orTimeout(500ms)`.
- **Trade-off chấp nhận**: phức tạp hơn sync (callback, distributed tracing), nhiều pool phải quản lý; đổi lấy p99 ~100–200ms thay vì 250–600ms.

**C2. Batch nightly 1M record, 50 DB connections.**

- **Executor**: `ThreadPoolExecutor` cố định 50 worker (core=max=50) — sizing **bằng resource pool DB**, không phải cores. (Hoặc virtual threads Java 21+ vẫn chỉ chạy 50 job đồng thời nhờ connection pool.)
- **Bounded queue**: `ArrayBlockingQueue(1000–5000)` + `CallerRunsPolicy` (hoặc Abort + retry) → backpressure tự nhiên: consumer chậm thì producer chậm lại, không OOM.
- **Backpressure**: đọc DB theo **batch** (stream/`fetchSize`), không nạp 1M vào heap; dừng đọc khi queue gần đầy.
- **Graceful shutdown**: `shutdown()` → `awaitTermination(30–60s)` → `shutdownNow()`; flush checkpoint cuối; tôn trọng `InterruptedException`.
- **Giám sát**: `getQueue().size()` (ngưỡng alert > 80% capacity), `activeCount`, throughput record/s, error rate, DB connection wait time. Ngưỡng: queue > 4000 liên tục 5 phút → alert; error rate > 1% → dừng job.

### D. Bài tổng hợp (1) — Proposal 1 trang (gợi ý cấu trúc + nội dung)

Chấm theo: **độ cụ thể, khả năng đo lường, mọi claim đi kèm con số**.

- **(a) Baseline đo được**: trước khi đổi — p50 = __ms, p99 = __ms (histogram HdrHistogram/Micrometer), thread count = __ (ps -o nlwp), error rate = __%, peak native threads khi 200 concurrent → OOM. *Phải chạy đo 1 tuần traffic thật.*
- **(b) Phương án + sizing**: chuyển sang `ThreadPoolExecutor` bounded (core/max/queue theo Little's Law: λ × S) + `CompletableFuture` song song các dependency độc lập; nêu công thức và con số cụ thể (ví dụ 16 core, ratio wait/compute = 10 → 176 threads, queue 500, CallerRuns).
- **(c) Rủi ro + mitigation**: deadlock → lock ordering/`tryLock`; thread leak → shutdown contract + singleton executor; starvation → bounded queue + metric `getQueue().size()`; swallowed exception → `whenComplete` bắt buộc.
- **(d) Rollout canary**: tuần tự 1% → 10% → 50% → 100%, mỗi bước giữ 24h, so sánh p99/error rate với baseline.
- **(e) Tiêu chí rollback**: p99 tăng > 20% so với baseline trong 15 phút, hoặc error rate tăng > 1 điểm phần trăm, hoặc queue size > ngưỡng → revert về version cũ ngay.

---

## 2. PART 10 — Gợi ý / đáp án chi tiết các Lab + Rubric

### Lab 1 — Sửa "Payment Checkout" đang sập (~40–60 phút)

**Đáp án gợi ý (4 TODO):**

```java
// TODO(1): ThreadPoolExecutor bounded — KHÔNG dùng Executors.newFixedThreadPool (queue unbounded)
ExecutorService pool = new ThreadPoolExecutor(
        10, 50, 60L, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(100),
        r -> { Thread t = new Thread(r, "checkout-" + SEQ.incrementAndGet()); return t; },
        new ThreadPoolExecutor.CallerRunsPolicy());

// TODO(2): pipeline gộp 3 call (mỗi call supplyAsync trên pool riêng, hoặc chung)
CompletableFuture<String> inv  = CompletableFuture.supplyAsync(() -> checkInventory(sku), pool);
CompletableFuture<Double> pr   = CompletableFuture.supplyAsync(() -> priceOrder(sku), pool);
CompletableFuture<String> auth = CompletableFuture.supplyAsync(() -> authorizePayment(id), pool);

CompletableFuture<Order> order = inv
        .thenCombine(pr,  (s, p) -> s + "@" + p)
        .thenCombine(auth, (s, a) -> new Order(id, OrderStatus.OK, s + "/" + a));

// TODO(3): timeout 500ms/call + fallback PENDING_REVIEW
order = order.orTimeout(500, TimeUnit.MILLISECONDS)
             .exceptionally(ex -> new Order(id, OrderStatus.PENDING_REVIEW,
                     ex.getClass().getSimpleName()));

// TODO(4): log thread name + đo p99
// trong callback: System.out.println(Thread.currentThread().getName());
// main: long t0 = ...; submit 200 request; sort latencies; p99 = arr[(int)(0.99*200)]

// shutdown
pool.shutdown();
boolean clean = pool.awaitTermination(5, TimeUnit.SECONDS);
```

**Cách sửa điểm mấu chốt so với code hỏng:** thay `new Thread(...).start()` bằng `pool.submit(...)`; thay `ArrayList` chung bằng kết quả trả về qua `CompletableFuture` (mỗi request tự sở hữu Order của mình — không share mutable list, hoặc dùng `Collections.synchronizedList`/`ConcurrentLinkedQueue` nếu vẫn muốn tập hợp); `shutdown()` + `awaitTermination` để JVM exit.

**Test cases (từ bài):** (a) inventory ném exception → `PENDING_REVIEW`, không 500; (b) authorize sleep 600ms → `orTimeout` → `PENDING_REVIEW`; (c) 200 request song song → `orders.size() == 200`; (d) `awaitTermination(5s)` trả true, JVM tự exit.

**Rubric chấm (10 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 5 | 4/4 test pass: 200/200 đơn, timeout → PENDING_REVIEW, exception → PENDING_REVIEW, shutdown clean; không `new Thread` trong hot path |
| **Performance** | 2 | ≤ 50 thread sống quanh pool (đo `Thread.activeCount()` / `getPoolSize()`); p99 < 700ms với 200 request; shutdown < 5s |
| **Code quality** | 3 | Dùng `ThreadPoolExecutor` bounded đúng tham số (10/50/100/CallerRuns); log thread name; có đo p99 thực sự (không hardcode); không nuốt interrupt; naming thread có quy ước |

### Lab 2 — Pipeline CompletableFuture cho Aggregation API (~30–45 phút)

**Đáp án gợi ý:**

```java
CompletableFuture<Dashboard> getDashboard(long userId) {
    ExecutorService ioPool = Executors.newFixedThreadPool(8, namedFactory("agg-io"));
    CompletableFuture<String> user = CompletableFuture.supplyAsync(() -> fetchUser(userId), ioPool)
            .orTimeout(2, TimeUnit.SECONDS)
            .exceptionally(ex -> "default-user");
    // tương tự profile, recs, notifications (mỗi cái có fallback default riêng)

    return CompletableFuture.allOf(user, profile, recs, notifications)
            .thenApply(v -> new Dashboard(
                    user.join(), profile.join(), recs.join(), notifications.join()));
}
```

Điểm chốt:
- `supplyAsync(fn, ioPool)` — **không** để mặc định `commonPool` cho task IO dài (ngộ độc chéo với `parallelStream`).
- Fallback gắn **từng future** trước `allOf` — vì `allOf` hoàn thành cả khi 1 cái exceptional, nhưng `join()` bên trong `thenApply` sẽ ném lại nếu chưa handle.
- Chứng minh wall-clock: `elapsed ≈ max(500ms) + overhead < 2.5s`, không phải 2s (sum).

**Test cases:** (a) 1 backend fail → dashboard vẫn render với default section; (b) backend sleep 3s → section "unavailable" nhưng trả về < 2.2s; (c) elapsed < 2.5s với mỗi backend 500ms.

**Rubric chấm (10 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 5 | 3 test pass: fail → default, timeout → unavailable, elapsed < 2.5s; mọi section luôn có giá trị (không null) |
| **Performance** | 2 | Wall-clock ≈ max (chứng minh parallel, < 2.5s); main thread không block — in "main continues" ngay sau `getDashboard` trước `join` |
| **Code quality** | 2 | Executor riêng (không commonPool cho IO); timeout + fallback mỗi future; naming thread |
| **Extension (bonus)** | 1 | Version `newVirtualThreadPerTaskExecutor()` (Java 21+) + benchmark so sánh |

### Lab 3 (bonus) — Deadlock chuyển khoản (~30–45 phút)

**Đáp án gợi ý:**

```java
// (1) Tái hiện: 2 thread a.transfer(b) / b.transfer(a) → chờ 3s
long[] ids = ManagementFactory.getThreadMXBean().findDeadlockedThreads();
// ids != null (2 id) trước fix — hoặc jstack: "Found one Java-level deadlock"

// (2) Fix bằng lock ordering theo accountId tăng dần
void transfer(Account to, int amount) {
    Account first  = this.id < to.id ? this : to;
    Account second = this.id < to.id ? to   : this;
    synchronized (first) {
        synchronized (second) {
            // cùng critical section — LUÔN cùng thứ tự
        }
    }
}

// (3) Chứng minh: 10.000 transfer song song trên pool 20
// findDeadlockedThreads() == null sau fix
// invariant: sum(balance) == ban đầu (trừ phí nếu có)
```

**Test cases:** (a) deadlock tái hiện được trước fix (assert `findDeadlockedThreads()` non-null trong điều kiện chủ đích); (b) sau fix: 10k transfer không deadlock, tổng tiền giữ nguyên; (c) (nâng cao) interrupt thread đang transfer → thoát sạch nếu dùng `tryLock` + restore cờ.

**Rubric chấm (10 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 5 | Tái hiện được deadlock trước fix (bằng chứng `findDeadlockedThreads`/jstack); sau fix: 10k transfer pass, `findDeadlockedThreads()` trả null, tổng balance invariant |
| **Performance** | 2 | Không treo sau fix (10k xong trong thời gian hợp lý); nếu làm `tryLock(500ms)` extension → chứng minh không bao giờ treo |
| **Code quality** | 3 | Lock ordering đúng và nhất quán (cùng helper/block, không có nhánh thứ tự khác); có giải thích bằng evidence từ thread dump; extension `tryLock` + backoff nếu làm |

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Ước lượng | Ghi chú |
|---|---|---|
| Lab 1 — Sửa Checkout | **40–60 phút** (nâng cao +15p với HttpClient async + Micrometer) | Phần lớn thời gian: viết test 200 request + đo p99 + verify shutdown |
| Lab 2 — Aggregation pipeline | **30–45 phút** (extension virtual threads +15–20p) | Pipeline ngắn; cẩn thận chỗ fallback từng future trước `allOf` |
| Lab 3 (bonus) — Deadlock | **30–45 phút** (extension tryLock +10–15p) | Tái hiện deadlock nhanh; phần chứng minh 10k transfer cần kiên nhẫn debug invariant |

**Tổng lab chính (Lab 1 + Lab 2): ~70–105 phút** — khớp với "Estimated time: 60–90 phút lab" của bài (Lab 3 là bonus).

---

## 4. Đáp án nhanh — Tự kiểm trong bài

### Checklist tự đánh giá (Part 14) — đáp án nhanh

1. **RaceDemo**: AtomicInteger luôn = 200000 (CAS không mất update); race < 200000 vì read-modify-write ghi đè nhau — sai số non-deterministic, dao động mỗi lần chạy.
2. **Lab 1**: 200 order không mất (không share mutable list sai cách / có synchronization), ≤ 50 thread (= maxPoolSize), shutdown < 5s (`awaitTermination` trả true).
3. **Fixed vs Cached**: Fixed = core=max=n, queue unbounded → giới hạn cứng nhưng latency âm thầm khi bão hòa; Cached = max=Integer.MAX_VALUE, SynchronousQueue → nổ thread khi burst. Dùng Fixed cho load ổn định, tránh Cached trong production.
4. **Thread dump**: BLOCKED = chờ monitor lock (`synchronized`); WAITING = chờ notify/join vô thời hạn (`wait()`, `join()`, `park()`); TIMED_WAITING = chờ có hạn (`sleep(ms)`). Chỉ BLOCKED trỏ tới contention lock — dùng để chẩn đoán deadlock vs logic chờ sai.
5. **Pool cho 1000 req/s**: phải nêu công thức (Little's Law `L=λ×S` cho IO; `cores+1` cho CPU; `cores×(1+wait/compute)` cho IO) + con số + lý do — không chỉ đưa số.
6. **10 flashcards**: xem Part 13 (đáp án đầy đủ trong bài).
7. **Virtual threads**: giải quyết tạo rẻ cho IO-bound (code đồng bộ, scale 1M); KHÔNG tăng throughput CPU-bound, KHÔNG thay resource pool (DB 50 connection vẫn 50); pinning với `synchronized`/JNI (JEP 491 bỏ pin từ Java 24). Trạng thái: **preview Java 17 (JEP 425), final Java 21 (JEP 444)**.

### Flashcards (Part 13) — đáp án nhanh 10 câu

1. NEW → RUNNABLE ⇄ {BLOCKED, WAITING, TIMED_WAITING} → TERMINATED.
2. `synchronized` = mutual exclusion **+ happens-before** (read sau acquire thấy write trước release cùng monitor).
3. `volatile` = visibility/ordered cho **1 biến** (flag); **không** atomic hóa `counter++`.
4. `thenApply` = map (T→U); `thenCompose` = flatMap (T→CompletionStage<U>) — tránh CF lồng nhau.
5. Tránh `newCachedThreadPool` trong production: max = Integer.MAX_VALUE + SynchronousQueue → burst tạo hàng nghìn thread → native OOM.
6. `CallerRunsPolicy` = **backpressure**: queue đầy thì submitter tự chạy → tự throttle, không ném exception/nuốt task.
7. Dấu hiệu thread leak: JVM không exit sau main; số thread tăng đều; thread dump hàng loạt WAITING ở `ThreadPoolExecutor.getTask`.
8. `thenCombine` cho đúng 2 future; `allOf` cho n future (cẩn thận: `allOf` hoàn thành cả khi 1 exceptional — vẫn handle lỗi từng future).
9. Deadlock = vòng chờ (cycle), không ai tiến; Starvation = có thread tiến nhưng bị giành liên tục; Livelock = đổi trạng thái liên tục nhưng không ai tiến (vẫn chạy CPU).
10. Virtual threads giải quyết: tạo rẻ IO-bound, 1M connection; không giải quyết: CPU-bound throughput, resource pool, pinning ở `synchronized`/JNI (Java 17/21 vẫn bị).

---

**Liên hệ:** Bài trước Lesson 06 (Collections thread-safe — *ai* truy cập cấu trúc đó) · Bài sau Lesson 08 (JMM & GC — *tại sao* happens-before/visibility hoạt động như vậy).
