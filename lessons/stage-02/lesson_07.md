# Đa luồng Java từ bản chất đến production: Thread, Executor và CompletableFuture

> **Stage 2 | Java Mastery | Lesson 7**
> Bài trước: [Lesson 06 — Java Collections Framework Deep Dive](./lesson_06.html) · Bài sau: [Lesson 08 — JVM Internals: Memory Model, Garbage Collection](./lesson_08.html)

---

## PART 1 – Learning Objectives

**Tên bài:** Đa luồng Java từ bản chất đến production: Thread, Executor và CompletableFuture
(Phương án phụ: *Từ Thread sống sót đến pipeline bất đồng bộ: làm chủ concurrency trong Java 17*.)

**Module:** Java Mastery (Stage 2), Lesson 7 của module.

**Objectives (đo được):**

1. Giải thích được vòng đời thread, cơ chế thread-per-request vs thread pool, và cái giá của việc tạo thread tùy tiện.
2. Chạy được và phân biệt 3 kiểu ExecutorService (`newFixedThreadPool`, `newCachedThreadPool`, `newScheduledThreadPool`) + virtual threads — nêu rõ trạng thái theo Java 17: **preview trong 17 (JEP 425), ổn định (final) từ Java 21**.
3. Viết được pipeline CompletableFuture (`thenApply` / `thenCompose` / `thenCombine` / `allOf` / `exceptionally`) không block main thread.
4. Phát hiện và sửa được deadlock, race condition, thread starvation, memory leak do thread không terminate.
5. Chọn được chiến lược concurrency cho một API high-traffic: khi nào pool, khi nào async, khi nào queue.

**Prerequisites:** Lesson 06 (Collections — đặc biệt `Map`, `BlockingQueue`, cấu trúc thread-safe); lambda/method reference; IO/network cơ bản.

**Estimated time:** 90–120 phút đọc + 60–90 phút lab.

**Liên hệ bài trước/sau:** Lesson 06 cung cấp cấu trúc dữ liệu thread-safe sẵn (`CopyOnWriteArrayList`, `ConcurrentHashMap`, `BlockingQueue`) — bài này trả lời *"ai là thread nào truy cập cấu trúc đó"*. Bài sau đi vào JMM & GC giải thích **tại sao** visibility/atomicity hoạt động như vậy: khái niệm happens-before được "mở ngoặc" ở đây và sẽ được trả bài ở Lesson 08.

---

## PART 2 – Problem First

### Scenario production

Endpoint thanh toán `/v1/checkout` của một e-commerce bị timeout khi **200 user đồng thời** gọi. Code hiện tại tạo `new Thread(...)` cho mỗi request, mỗi thread `Thread.sleep(500)` để mô phỏng gọi bank:

```java
// "gãy" — version chạy được nhưng sập service dưới load
public class BrokenCheckout {
    static final List<Order> orders = new ArrayList<>();   // shared, KHÔNG đồng bộ
    static int lostUpdates = 0;

    public void handle(Request req) {
        new Thread(() -> {
            Order o = new Order(req.id, chargeBank(req)); // 500ms IO
            orders.add(o);                                 // race: mất đơn hàng
            System.out.println("done " + req.id);          // log xen kẽ, không đúng thứ tự
        }).start();                                        // 200 thread = 200 * 1MB stack
    }
}
```

**Triệu chứng quan sát được:**

- Server chạm giới hạn thread của OS; log `OutOfMemoryError: unable to create new native thread`.
- Context switch CPU chiếm ~40% (chỉ để scheduler hoán đổi 200 thread, không tính toán gì cả).
- Latency p99 nhảy từ 300ms lên **12 giây**.
- Đơn hàng "biến mất": `orders.size()` < số request — vì `ArrayList.add` không thread-safe, hai thread có thể ghi đè vùng buffer của nhau.

### Câu hỏi Socratic mở

> **Vì sao 200 thread "đơn giản" làm sập service, trong khi 200 request tuần tự chỉ mất 100 giây? Điều gì đang thực sự xảy ra bên trong JVM và OS?**

Gợi ý hướng suy nghĩ (không phải đáp án cuối): thread không phải "miễn phí" — mỗi thread là một thực thể nhân (kernel entity) có stack ~1MB, và chi phí thật nằm ở **context switch** và **shared state**, không phải ở số dòng code. Part 3 sẽ viết lại bằng Executor + CompletableFuture và **đo** sự khác biệt bằng số.

---

## PART 3 – Runnable Code First (Java 17)

Toàn bộ code bên dưới đã được biên dịch và chạy xác minh trên OpenJDK (cùng family Java 17/21, các API đều có sẵn từ Java 17 trở về trước; `orTimeout` là Java 9+).

### Code 1 — Demo Race Condition

**Source** (`RaceDemo.java`):

```java
import java.util.concurrent.atomic.AtomicInteger;

public class RaceDemo {
    private static final int LOOPS = 100_000;
    private static int counter = 0;            // shared, KHÔNG synchronized

    public static void main(String[] args) throws Exception {
        // --- Phase 1: race condition ---
        Thread t1 = new Thread(() -> {
            for (int i = 0; i < LOOPS; i++) counter++;   // read-modify-write
        }, "worker-1");
        Thread t2 = new Thread(() -> {
            for (int i = 0; i < LOOPS; i++) counter++;
        }, "worker-2");

        t1.start(); t2.start();
        t1.join(); t2.join();
        System.out.println("Race result      = " + counter + " (expected 200000)");

        // --- Phase 2: fix bằng AtomicInteger ---
        AtomicInteger safe = new AtomicInteger(0);
        Thread s1 = new Thread(() -> { for (int i = 0; i < LOOPS; i++) safe.incrementAndGet(); }, "atomic-1");
        Thread s2 = new Thread(() -> { for (int i = 0; i < LOOPS; i++) safe.incrementAndGet(); }, "atomic-2");
        s1.start(); s2.start();
        s1.join(); s2.join();
        System.out.println("AtomicInteger    = " + safe.get() + " (expected 200000)");
    }
}
```

**Cách chạy:**

```bash
javac RaceDemo.java && java RaceDemo
```

**Expected output (đã xác minh — con số race dao động mỗi lần chạy):**

```
Race result      = 121339 (expected 200000)
AtomicInteger    = 200000 (expected 200000)
```

**Giải thích từng bước:**

1. `counter++` **không phải** một thao tác nguyên tử. Nó là **read-modify-write**: đọc `counter` vào register của luồng → cộng 1 → ghi lại. Hai thread có thể cùng đọc giá trị 5000, cùng ghi 5001 → mất 1 update.
2. `t1.join()` và `t2.join()` đảm bảo main chờ cả hai xong — nên sai số **không phải do main đọc sớm**, mà do mất update thật sự bên trong.
3. Kết quả 121339 (thay đổi mỗi lần chạy, đôi khi ~199000) chứng minh: **sai số không deterministic** — đó chính là đặc trưng của race condition, khiến nó khó tái hiện trong môi trường dev single-thread.
4. `AtomicInteger.incrementAndGet()` dùng **CAS (Compare-And-Swap)**: đọc giá trị, so sánh, ghi — nếu bị đổi giữa chừng thì retry. Không mất update, luôn đúng 200000.

**Cách kiểm chứng:** chạy `for i in {1..10} do java RaceDemo; done` — số race luôn ≤ 200000 và thường < 200000; số AtomicInteger luôn đúng 200000. Đây là assertion tự động bạn có thể viết trong test.

### Code 2 — Thread Pool vs raw Thread

**Source** (`PoolVsRaw.java`):

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

public class PoolVsRaw {
    static final int TASKS = 1000;

    public static void main(String[] args) throws Exception {
        // ---------- A. new Thread cho MỖI task ----------
        long t0 = System.nanoTime();
        AtomicInteger created = new AtomicInteger();
        Thread[] raw = new Thread[TASKS];
        for (int i = 0; i < TASKS; i++) {
            raw[i] = new Thread(() -> {
                created.incrementAndGet();
                busyWork(2); // ~2ms CPU-sim
            }, "raw-" + i);
            raw[i].start();
        }
        for (Thread t : raw) t.join();
        long rawMs = (System.nanoTime() - t0) / 1_000_000;
        System.out.println("[raw Thread ] tasks=" + TASKS
                + "  threadsCreated=" + created.get()
                + "  activeCount=" + Thread.activeCount()
                + "  elapsed=" + rawMs + "ms");

        // ---------- B. FixedThreadPool(20) ----------
        ExecutorService pool = Executors.newFixedThreadPool(20, r -> {
            Thread t = new Thread(r, "pool-worker");
            return t;
        });
        long t1 = System.nanoTime();
        for (int i = 0; i < TASKS; i++) pool.submit(PoolVsRaw::busyWorkTask);
        pool.shutdown();
        pool.awaitTermination(60, TimeUnit.SECONDS);
        long poolMs = (System.nanoTime() - t1) / 1_000_000;
        int maxPoolSize = ((ThreadPoolExecutor) pool).getMaximumPoolSize();
        System.out.println("[FixedPool  ] tasks=" + TASKS
                + "  maxPoolSize=" + maxPoolSize
                + "  elapsed=" + poolMs + "ms"
                + "  (thread reuse: 20 workers xu ly 1000 task)");
    }

    static void busyWork(int ms) {
        long end = System.nanoTime() + ms * 1_000_000L;
        while (System.nanoTime() < end) { /* spin ~ms */ }
    }

    static void busyWorkTask() { busyWork(2); }
}
```

**Cách chạy:** `javac PoolVsRaw.java && java PoolVsRaw`

**Expected output (đã xác minh):**

```
[raw Thread ] tasks=1000  threadsCreated=1000  activeCount=1  elapsed=286ms
[FixedPool  ] tasks=1000  maxPoolSize=20  elapsed=189ms  (thread reuse: 20 workers xu ly 1000 task)
```

**Giải thích từng bước:**

1. **Branch A** tạo đúng 1000 thread (mỗi thread stack mặc định 1MB → ~1GB commit ảo chỉ để *tồn tại*), rồi join cả 1000. Thời gian 286ms gồm: tạo thread (syscall `pthread_create`), schedule 1000 lần, context switch liên tục.
2. **Branch B** chỉ tạo tối đa 20 worker; 1000 task đi qua **work queue** (`LinkedBlockingQueue`), 20 thread xử lý lặp lại. `pool.shutdown()` + `awaitTermination` chờ hết task rồi terminate sạch — không leak thread.
3. `Thread.activeCount() = 1` sau branch A là bằng chứng các thread đã terminate — nhưng chi phí thì đã trả (286ms và peak 1000 native thread).
4. `((ThreadPoolExecutor) pool).getMaximumPoolSize()` = 20 cho thấy **giới hạn cứng**: đây là điểm khác biệt cốt lõi với `new Thread` không giới hạn.
5. Tên thread `pool-worker` lặp lại chứng minh **reuse**: cùng 20 tên thread xử lý 1000 task (in tên trong task nếu muốn thấy trực tiếp).

### Code 3 — CompletableFuture Pipeline

**Source** (`CheckoutPipeline.java`):

```java
import java.util.concurrent.*;

public class CheckoutPipeline {
    // 3 "dịch vụ" giả lập, mỗi cái block ~150ms (mô phỏng IO)
    static CompletableFuture<String> inventory(String sku) {
        return CompletableFuture.supplyAsync(() -> { sleep(150); return "IN_STOCK:" + sku; });
    }
    static CompletableFuture<Double> pricing(String sku) {
        return CompletableFuture.supplyAsync(() -> { sleep(150); return 99.50; });
    }
    static CompletableFuture<String> shipping(String city) {
        return CompletableFuture.supplyAsync(() -> { sleep(150); return "EXPRESS:" + city; });
    }
    static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) {
            Thread.currentThread().interrupt(); // tôn trọng interrupt
        }
    }

    public static void main(String[] args) throws Exception {
        long wallStart = System.nanoTime();

        CompletableFuture<String> inv = inventory("SKU-1");
        CompletableFuture<Double> pr  = pricing("SKU-1");
        CompletableFuture<String> sh  = shipping("Hanoi");

        // 1) gộp 2 future: thenCombine
        CompletableFuture<String> invPrice =
            inv.thenCombine(pr, (s, p) -> s + " @ " + p);

        // 2) gộp 3 future: allOf + lấy kết quả
        CompletableFuture<String> all = CompletableFuture.allOf(inv, pr, sh)
            .thenApply(v -> String.join(" | ",
                inv.join(), pr.join().toString(), sh.join()));

        // 3) timeout + fallback
        CompletableFuture<String> guarded = all
            .orTimeout(1, TimeUnit.SECONDS)                 // Java 9+
            .exceptionally(ex -> "FALLBACK: " + ex.getClass().getSimpleName());

        System.out.println("invPrice = " + invPrice.join());
        System.out.println("all      = " + guarded.join());

        long elapsedMs = (System.nanoTime() - wallStart) / 1_000_000;
        System.out.println("wall-clock = " + elapsedMs + "ms (3 x 150ms tuan to ~450ms)");
        System.out.println("main thread done, pool common parallelism: "
            + ForkJoinPool.getCommonPoolParallelism());
    }
}
```

**Cách chạy:** `javac CheckoutPipeline.java && java CheckoutPipeline`

**Expected output (đã xác minh):**

```
invPrice = IN_STOCK:SKU-1 @ 99.5
all      = IN_STOCK:SKU-1 | 99.5 | EXPRESS:Hanoi
wall-clock = 169ms (3 x 150ms tuan to ~450ms)
main thread done, pool common parallelism: 15
```

**Giải thích từng步骤 — từng bước:**

1. `supplyAsync` đẩy callable lên **ForkJoinPool.commonPool** (mặc định, song song độ = số core − 1) và **trả về ngay** một `CompletableFuture` — main thread không chờ.
2. `inv.thenCombine(pr, ...)` chạy khi **cả hai** hoàn thành; function được thực thi trên thread hoàn thành cái cuối cùng.
3. `CompletableFuture.allOf(inv, pr, sh)` hoàn thành khi cả 3 xong; `thenApply` lấy kết quả bằng `join()` (an toàn tại đây vì tất cả đã complete — `join()` không block vô hạn).
4. **Wall-clock = 169ms ≈ max(150,150,150) + overhead**, không phải sum (450ms). Đây là bằng chứng định lượng cho toàn bộ bài học.
5. `orTimeout(1, SECONDS)` ném `TimeoutException` nếu quá 1s → `exceptionally` chuyển thành giá trị fallback, chain **không bao giờ chết im lặng**.
6. `ForkJoinPool.getCommonPoolParallelism() = 15` trên máy 16 core — chứng minh code chạy trên common pool, không phải main thread.

**Cách kiểm tra chung:** thêm `System.out.println(Thread.currentThread().getName())` bên trong mỗi lambda để thấy tên thread (ví dụ `ForkJoinPool.commonPool-worker-3`); thêm assertion `assert elapsedMs < 450` để chứng minh parallelism.

---

## PART 4 – First Principles Explanation

### Bản chất của concurrency

Concurrency = **nhiều luồng thực thi chia sẻ tài nguyên trong cùng một tiến trình**. Đa luồng **không** đồng nghĩa đa lõi: scheduler của OS chia time-slice trên 1 lõi vẫn tạo ra concurrency (mất mát mỗi lần switch, nhưng vẫn "chạy cùng lúc" về mặt quan sát). Parallelism thật sự chỉ xảy ra khi ≥ 2 luồng chạy đồng thời trên ≥ 2 lõi. Hiểu đúng phân biệt này tránh 2 sai lầm: (a) tin rằng thêm thread luôn nhanh hơn, (b) tin rằng code chạy đúng trên dev 1 core thì production nhiều core cũng đúng — thực tế **đúng ngược lại**: nhiều lõi làm race condition hay bộc lộ hơn.

### Vòng đời thread Java

```
NEW → start() → RUNNABLE ⇄ (BLOCKED | WAITING | TIMED_WAITING) → TERMINATED
```

- **NEW**: `new Thread(...)` đã tạo object nhưng chưa có thực thể OS thread.
- **RUNNABLE**: đang chạy hoặc sẵn sàng được scheduler chọn (JVM không phân biệt "running" vs "ready" trong API).
- **BLOCKED**: đang chờ **monitor lock** (vào khối `synchronized` mà lock đã bị giữ).
- **WAITING**: chờ vô thời hạn — `Object.wait()`, `Thread.join()`, `LockSupport.park()`.
- **TIMED_WAITING**: chờ có thời hạn — `Thread.sleep(ms)`, `wait(ms)`, `join(ms)`.
- **TERMINATED**: `run()` kết thúc — không thể `start()` lại.

**Lỗi kinh điển `start()` vs `run()`:** `t.start()` tạo thread mới và JVM gọi `run()` trên thread đó. Gọi `t.run()` **trực tiếp** chỉ là một hàm thường — chạy trên **cùng thread** gọi, không có thread nào mới. Symptom: log "thread-2" xuất hiện nhưng lại in trên main; concurrency biến mất mà không báo lỗi.

### Monitor: synchronized / wait / notify

Mỗi object có một **monitor** (khóa ẩn). `synchronized (obj)` hay `synchronized` method: thread phải **acquire** monitor mới vào được; thoát khối thì **release**. Hai tập con của monitor:

- **Entry set**: các thread đang chờ acquire → khi release, JVM chọn (không đảm bảo fairness mặc định) một thread vào.
- **Wait set**: thread đã sở hữu lock nhưng gọi `obj.wait()` → nhả lock, gia nhập wait set; chỉ thoát khi `notify()`/`notifyAll()` + được chọn lại acquire.

Đây là nền tảng cho deadlock (Part 8) và cho happens-before (phần dưới).

### JMM — mở ngoặc (trả bài ở Lesson 08)

Java Memory Model (JMM) quy định khi nào một thread **bắt buộc** thấy viết của thread khác:

- **Visibility**: mỗi thread có thể cache giá trị biến vào working memory (compiler/ CPU register, L1 cache). Không có ràng buộc, thread B có thể lặp vô hạn đọc giá trị cũ dù thread A đã ghi.
- **Happen-before**: nếu action A happen-before B thì B thấy mọi write của A. `synchronized` release happen-before acquire tiếp theo; `volatile` write happen-before read tiếp theo.
- **Vì sao `volatile` đủ cho flag nhưng không đủ cho `counter++`:** `volatile` đảm bảo visibility của *việc đọc/ghi đơn lẻ*, nhưng `counter++` vẫn là read-modify-write **không atomic** — hai thread có thể cùng đọc trước khi ghi. `volatile` sửa được race *đọc-trước-khi-ghi-sau*, không sửa được race *mất update*.

### ExecutorService lifecycle

```
submit(task) → workQueue (BlockingQueue) → worker thread → Future
```

- `shutdown()`: từ chối task mới, **chạy hết** task đã nhận → `awaitTermination(timeout)` chờ tới khi tất cả TERMINATED.
- `shutdownNow()`: từ chối task mới + **ngắt** các worker đang chạy (gửi interrupt), trả về danh sách task chưa chạy. Không force-kill được code không tôn trọng interrupt.
- Ba trạng thái: RUNNING → SHUTDOWN → TERMINATED (hoặc STOP/TIDYING bên trong ThreadPoolExecutor).

### CompletableFuture internals

- Mỗi CF có một **completion stack** (danh sách node phụ thuộc — dependent nodes) được đẩy/xếp chồng khi bạn gọi `thenApply`… Khi CF complete (bình thường hoặc exceptional), node được pop và chạy.
- **Completion executor**: mặc định là `ForkJoinPool.commonPool()`; nếu `commonPool` bị tắt (parallelism=0) thì dùng một thread mới per completion (trong JDK cũ) — lý do nên set executor riêng cho workload nặng.
- **Exceptional completion lan truyền dọc chuỗi**: nếu `thenApply` ném exception (hoặc upstream complete exceptionally), CF downstream chuyển sang exceptional với cùng cause — *cho tới khi* một node `exceptionally`/`handle` nuốt nó. Nếu không ai handle → exception **im lặng** (phải log bằng `whenComplete`).

### Giả định & memory model thực tế

- **Giả định của model bất đồng bộ**: task độc lập, không chia sẻ mutable state không đồng bộ; nếu chia sẻ → dùng cấu trúc thread-safe từ Lesson 06.
- **Stack vs heap**: mỗi thread có stack riêng (~1MB default, qua `-Xss`), chứa frame local/operand; **heap là chung** — mọi object (`ArrayList`, `Order`) nằm trên heap → chính là nơi race xảy ra. Tạo 1000 thread ≈ 1000MB stack + 1000 kernel thread object.

---

## PART 5 – Deep Technical Exploration

### Architecture: 3 mô hình phục vụ request

| Mô hình | Cách hoạt động | Áp lực khi traffic tăng |
|---|---|---|
| **Thread-per-request** (servlet đồng bộ cổ điển) | Mỗi request = 1 thread, giữ kết nối suốt thời gian xử lý | Giới hạn OS thread + memory stack → sập ở vài nghìn concurrent |
| **Worker pool + queue** (Tomcat executor) | Nhận request → đưa vào queue → N worker xử lý | Queue phình → **latency** (chờ trong queue) trước khi sập |
| **Async non-blocking** (CompletableFuture / Reactive) | Thread trả về Future, event loop/ callback hoàn thành sau | Kết nối socket được giải phóng sớm; bottleneck chuyển sang event loop + backend |

Bài toán đổi tên: từ *"mở bao nhiêu thread?"* sang *"task của tôi block ở đâu, và ai trả tiền cho chỗ block đó?"*.

### Algorithms & data structures cốt lõi

- **ForkJoinPool — work-stealing**: mỗi worker có deque riêng; worker rảnh **steal** task từ **tail** deque của worker khác (trong khi owner push/pop ở head) → giảm contention, phân bố đều. Đây là xương sống của `parallelStream()` và `CompletableFuture.supplyAsync` mặc định.
- **BlockingQueue — backbone của executor**: `ArrayBlockingQueue` (cố định, 1 lock), `LinkedBlockingQueue` (có thể unbounded — **nguy hiểm**, mặc định của `newFixedThreadPool`!), `SynchronousQueue` (0 chỗ chứa, handoff trực tiếp — dùng bởi `newCachedThreadPool`), `PriorityBlockingQueue`, `DelayQueue`.
- **Completion stack của CF**: singly-linked list các node phụ thuộc, thao tác push/pop lock-free (CAS) ở head.

### Concurrency primitives nâng cao

- **AtomicInteger / CAS**: compare-and-swap. Vấn đề **ABA** (giá trị đổi A→B→A, CAS không nhận ra) — giải quyết bằng `AtomicStampedReference` (stamp/version). Brief: thực tế hiếm gặp với integer counter.
- **LongAdder** (Java 8+): thay vì 1 ô như AtomicLong bị contention cao, LongAdder **phân tán** sang nhiều cell (mỗi thread ghi vào cell của mình, sum khi đọc). Phù hợp **write-heavy counter** (metrics, QPS); `get()` là giá trị tổng, không chính xác tức thì trong lúc đang ghi (điều trade-off chấp nhận được cho monitoring).
- **ReentrantLock vs synchronized**: `tryLock(timeout)` (chống deadlock chủ động), fairness option, `Condition` (thay `wait/notify` linh hoạt hơn, nhiều wait-set), lock có thể unlock từ thread khác (không nên). `synchronized` ngày nay đã nhanh (biased locking đã gỡ ở JDK 15+, nhưng lock coarsening/adaptive still tốt) — **chọn synchronized làm mặc định, ReentrantLock khi cần tính năng**.

### Failure handling

- **UncaughtExceptionHandler**: set cho thread/pool để bắt exception ngoài ý muốn trong `run()` — nếu không, default chỉ in stderr, thread chết âm thầm (task "biến mất" trong pool).
- **`exceptionally` / `handle` / `whenComplete`**: `exceptionally(ex -> fallback)` trả giá trị thay thế; `handle((r, ex) -> ...)` nhận cả 2 nhánh (viết được logic cho cả success lẫn failure); `whenComplete((r, ex) -> log)` **side-effect** không đổi kết quả — dùng để log luôn.
- **InterruptedException policy**: **không bao giờ nuốt**. Nếu không làm gì được → `Thread.currentThread().interrupt()` (restore cờ) để caller phía trên còn biết; hoặc trả lời sớm bằng cách exit. Nuốt interrupt → `shutdownNow()` không thể dừng thread → **shutdown treo**.
- **Timeout**: `orTimeout(timeout, unit)` (Java 9+) ném `TimeoutException`; `completeOnTimeout(value, timeout, unit)` trả giá trị mặc định thay vì throw. Mọi blocking call trong production cần timeout.

### Scalability: sizing pool bằng toán

- **Little's Law**: `W ≈ L × S` — số job trung bình trong hệ thống (L) = arrival rate (λ) × thời gian xử lý (S). Ví dụ: 20 req/s × 2s xử lý = **40 job đang xử lý bất kỳ lúc nào** → pool 10 threads thì queue dài ~30 và tiếp tục phình → timeout hàng loạt. Đây là công cụ dự báo **trước** khi sập.
- **CPU-bound**: `threads ≈ N_cores + 1` (bù cho thread bị preempt). **IO-bound**: `threads ≈ cores × (1 + wait/compute ratio)` — với wait 2s, compute 0.1s → ratio = 20 → mỗi lõi ~21 threads. Đây là lý do pool IO lớn hơn pool CPU nhiều lần.
- **Amdahl**: tốc độ tối đa bị chặn bởi phần tuần tự — tăng thread vô hạn không tăng throughput sau điểm bão hòa; chỉ tăng latency queue.
- **Pool bão hòa** → queue phình → latency = queue_wait + service_time, phình vô định nếu λ > μ (arrival > capacity) → cần **backpressure** (bounded queue + rejection policy) chứ không phải tăng queue.
- **Virtual threads (Project Loom)**: JEP 425 — **preview trong Java 17**, **final từ Java 21**. Tạo 1M thread rẻ (stack heap-allocated, scheduler của JVM mount lên carrier threads ~ số core). Đổi bài toán: không còn "tuning pool" cho IO-bound. **Trade-off**: (a) **pinning** — khi thread inside `synchronized` (hoặc JNI) mount carrier bị block, mất benefit (JDK 20+ cải thiện một phần, JEP 453 hoàn thiện ở 21); (b) **không tăng throughput CPU-bound** (vẫn bị giới hạn core); (c) **không thay thế pool cho resource-bound** — DB connection pool 50 thì vẫn chỉ50: 1M virtual threads gọi DB = queue ở tầng connection. Trong Java 17: dùng `--enable-preview` nếu muốn thử; code production Java 17 nên viết interface sẵn để đổi sang Loom sau.

---

## PART 6 – Visual Explanation

### 6.1 Vòng đời Thread

```mermaid
stateDiagram-v2
    [*] --> NEW: new Thread()
    NEW --> RUNNABLE: start()
    RUNNABLE --> BLOCKED: chờ acquire monitor lock (synchronized)
    BLOCKED --> RUNNABLE: được release lock
    RUNNABLE --> WAITING: wait() / join() / park()
    WAITING --> RUNNABLE: notify() / thread kết thúc
    RUNNABLE --> TIMED_WAITING: sleep(ms) / wait(ms) / join(ms)
    TIMED_WAITING --> RUNNABLE: hết thời gian / được notify
    RUNNABLE --> TERMINATED: run() kết thúc
    TERMINATED --> [*]
```

**Đọc sơ đồ:** trạng thái duy nhất bạn *kiểm soát được* là NEW→RUNNABLE (`start()`, không phải `run()`). Ba trạng thái chờ (BLOCKED/WAITING/TIMED_WAITING) đều **không tiêu tốn CPU** nhưng **tiêu tốn một native thread** — đó là lý do thread-per-request lãng phí: 99% thời gian request đang *chờ* IO, mà mỗi request vẫn giữ trọn 1 thread. Khác biệt BLOCKED vs WAITING: BLOCKED = chờ **lock** (ai đó đang giữ monitor), WAITING = chờ **sự kiện** (notify/join) — thread dump phân biệt rõ hai loại, dùng để chẩn đoán deadlock vs logic chờ sai.

### 6.2 Kiến trúc ExecutorService

```mermaid
flowchart LR
    C[Client] -->|submit(Callable/Runnable)| Q[WorkQueue<br/>BlockingQueue<br/>bounded?]
    Q --> W1[Worker Thread 1]
    Q --> W2[Worker Thread 2]
    Q --> WN[Worker Thread N<br/>core/max/keepAlive]
    W1 -->|complete| F[Future<br/>get/complete]
    W2 --> F
    WN --> F
    Q -.->|queue đầy| P[RejectionPolicy<br/>Abort / CallerRuns / Discard]
```

**Đọc sơ đồ:** `ThreadPoolExecutor` có **corePoolSize** (số thread sống tối thiểu, luôn giữ), **maximumPoolSize** (trần khi queue đã đầy — chi tiết quan trọng: pool chỉ tăng vượt core khi **queue đầy**, không phải khi có task mới), **keepAliveTime** (thread vượt core sống thêm bao lâu nếu rảnh). Khi submit: tạo thread mới nếu < core → nếu đủ core thì **đưa vào queue** → chỉ khi queue đầy mới tạo thêm tới max → nếu vẫn đầy → **RejectionPolicy**. Sơ đồ này giải thích tại sao `newFixedThreadPool` (core=max, queue unbounded) **không bao giờ** kích hoạt rejection: nó ưu tiên giữ tối đa N thread và để queue phình vô hạn — đúng cho task nhẹ, sai cho task nặng.

### 6.3 Sequence: CompletableFuture pipeline

```mermaid
sequenceDiagram
    participant M as Main thread
    participant A as supplyAsync (commonPool)
    participant B as thenApply callback
    participant E as exceptionally
    M->>A: supplyAsync(task) — trả về CF ngay, KHÔNG chờ
    M->>M: tiếp tục việc khác (non-blocking)
    A-->>B: complete(result) → callback chạy TRÊN THREAD hoàn thành
    B-->>E: nếu ném exception → exceptional completion lan xuống
    E-->>M: join() nhận fallback
```

**Đọc sơ đồ:** điểm mấu chốt — **callback chạy trên thread hoàn thành upstream, không phải main thread**. Hệ quả: (1) không được block trong callback (nó đang giữ thread của worker khác); (2) thread-name log trong callback sẽ là `ForkJoinPool.commonPool-worker-X`, không phải `main`; (3) `join()` ở main chỉ block *đến khi* chuỗi complete — với task async thật sự, main thường đã nhận CF và trả response trước.

### 6.4 Ba mô hình phục vụ request & điểm nghẽn

```mermaid
graph LR
    subgraph T1["Thread-per-request"]
        R1[Request 1] --> TH1[Thread 1]
        R2[Request 2] --> TH2[Thread 2]
        R3[Request N] --> TH3[Thread N]
        TH3 -.->|OS thread limit / 1MB stack mỗi thread| B1[❌ BOTTLENECK: native thread + memory]
    end
    subgraph T2["Pool + Queue"]
        R4[Requests] --> Q2[Bounded Queue] --> P2[Pool N workers]
        Q2 -.->|queue chờ| B2[⏳ BOTTLENECK: queue latency p99]
    end
    subgraph T3["Async non-blocking"]
        R5[Requests] --> EL[Event loop / CF callbacks]
        EL --> B3[🔥 BOTTLENECK: event loop + downstream]
    end
```

**Đọc sơ đồ:** điểm nghẽn **dịch chuyển**, không biến mất. Thread-per-request chết ở tài nguyên OS; Pool+Queue chết bằng **latency âm thầm** (request không lỗi, chỉ chậm — p99 tăng); async chết ở event loop (một thread CPU-bound callback làm nghẽn tất cả) và ở backend. Chọn mô hình = chọn *nơi bạn muốn trả tiền*, và đặt **metrics** đúng chỗ đó (queue size cho mô hình 2, event-loop lag cho mô hình 3).

---

## PART 7 – Real-World Engineering

### Tình huống chính — Payment orchestration (production)

**Bối cảnh:** endpoint `POST /v1/checkout` phải gọi **3 dependency**: inventory check, fraud scoring, charge authorize. **SLO: p99 < 500ms.** Mỗi dependency latency ~150ms.

**Phương án A — tuần tự (đang chạy):** `150 × 3 = 450ms` — chạm SLO, thêm jitter từ backend là vượt. Với retry 1 lần cho charge → 600ms, **vi phạm SLO**.

**Phương án B — song song với CompletableFuture:**

```java
CompletableFuture<InventoryResult> inv = CompletableFuture
        .supplyAsync(() -> inventoryClient.check(order), ioPool)
        .orTimeout(200, TimeUnit.MILLISECONDS);

CompletableFuture<FraudResult> fraud = CompletableFuture
        .supplyAsync(() -> fraudClient.score(order), ioPool)
        .orTimeout(200, TimeUnit.MILLISECONDS);

CompletableFuture<ChargeResult> charge = CompletableFuture
        .supplyAsync(() -> chargeClient.authorize(order), ioPool)
        .orTimeout(200, TimeUnit.MILLISECONDS)
        .thenCompose(r -> retryWithBackoff(r, 2))          // retry trong chuỗi
        .exceptionally(ex -> ChargeResult.holdForReview()); // fraud/charge down → giữ đơn chờ review

CompletableFuture<CheckoutResult> result = inv
        .thenCombine(fraud, CheckoutResult::withInventoryFraud)
        .thenCombine(charge, CheckoutResult::withCharge)
        .orTimeout(500, TimeUnit.MILLISECONDS);            // SLO guard cuối
```

- Wall-clock lý tưởng ≈ **max(150,150,150) + overhead ≈ 160–200ms** (đã đo trong Code 3: 169ms cho 3 call 150ms), dư dả budget cho SLO 500ms.
- **Fallback semantics:** fraud service down → `exceptionally` trả `holdForReview` (đơn chờ duyệt tay) thay vì 500 toàn endpoint — **degrade có kiểm soát**.
- Đo **p50/p99 trước/sau** bằng histogram (HdrHistogram/Micrometer): trước p99 ~470ms, sau p99 ~210ms (số liệu mẫu minh họa — luôn đo trên hệ thống của bạn).

### Tình huống phụ — High-traffic aggregator

Aggregator gọi **10 backend** để dựng dashboard. Bài học cụ thể:

1. **Không dùng `commonPool` cho task IO dài.** `CompletableFuture.supplyAsync(fn)` mặc định dùng `ForkJoinPool.commonPool()` — pool chung với `parallelStream()`. Nếu10 backend × nhiều request đều block trên common pool → **pool chết cứng, cả JVM ảnh hưởng**. Fix: `supplyAsync(fn, dedicatedIoPool)` với `Executors.newFixedThreadPool(32, namedThreadFactory)` cho mỗi loại dependency (bulkhead).
2. **Biết cách tắt commonPool** để kiểm chứng: `-Djava.util.concurrent.ForkJoinPool.common.parallelism=0` → các CF mặc định rơi vào chế độ fallback (mỗi completion tạo thread mới) — dùng khi debug ai đang dùng common pool.
3. **Per-future timeout** (`orTimeout` 2s mỗi cái) + `allOf` gộp: backend chậm nhất không kéo sập cả dashboard.
4. **Bulkhead pattern**: pool riêng cho inventory / payment / notification — crash hoặc chậm ở dependency này không nuốt hết thread của dependency kia.
5. **Graceful shutdown**: trong Spring implement `DisposableBean` (hoặc `@PreDestroy`):

```java
public void destroy() throws InterruptedException {
    ioPool.shutdown();                          // không nhận task mới
    if (!ioPool.awaitTermination(30, TimeUnit.SECONDS)) {
        ioPool.shutdownNow();                   // interrupt những gì còn lại
    }
}
```

Không có bước này → JVM không thoát (non-daemon threads), container redeploy treo 10 phút chờ kill -9.

---

## PART 8 – Failure Scenarios

### 1. Race condition / visibility
- **Lỗi:** `counter++` mất update; `ArrayList.add` mất phần tử (đó là đơn hàng "biến mất" ở Part 2).
- **Detect:** assertion trong test (`assertEquals(200_000, counter)` fail không ổn định); chạy stress loop; tool chuyên dụng như **jcstress** (OpenJDK) để tìm interleaving hiếm.
- **Handle:** `synchronized` / `AtomicInteger` (counter thấp contention) / `LongAdder` (counter write-heavy) / dữ liệu bất biến (immutable object, copy-on-write) — ghép Lesson 06.

### 2. Deadlock
- **Lỗi:** 2 thread, 2 lock, acquire **ngược thứ tự** (transfer `a→b` giữ lock a chờ b; `b→a` giữ b chờ a) → cả hai vĩnh viễn BLOCKED.
- **Detect:** `jstack <pid>` in `"Found one Java-level deadlock"` kèm cả hai stack; programmatic: `ThreadMXBean.findDeadlockedThreads()` trả về mảng thread-id.
- **Handle:** (a) **lock ordering** toàn cục (luôn lock theo `accountId` tăng dần); (b) `tryLock(timeout)` và backoff; (c) gom một lock duy nhất nếu critical section ngắn.

### 3. Thread starvation / pool sizing sai
- **Lỗi:** pool=20, mỗi task block 5s chờ DB, arrival 20 req/s → xử lý được 4 req/s, queue 16 req/s× tăng → queue 10k → timeout hàng loạt. **Service "sống" nhưng không serve ai.**
- **Detect:** `((ThreadPoolExecutor)p).getQueue().size()` tăng đều; metric `active == poolSize` kéo dài; Little's Law: `20 × 5s = 100 job cần xử lý song song » 20`.
- **Handle:** tính lại sizing bằng Little's Law; tách **IO pool riêng**; hoặc chuyển sang async để không giữ thread khi chờ.

### 4. Resource exhaustion
- **Lỗi:** `new Thread` per request → `OutOfMemoryError: unable to create new native thread` (thường gặp trước cả heap OOM).
- **Detect:** log OOM này; `ps -o nlwp= -p <pid>` (số thread của process) tăng không dừng; thread dump khổng lồ.
- **Handle:** luôn qua ExecutorService có **bounded max**; đặt giới hạn ở tầng nhận request (admission control).

### 5. Thread leak
- **Lỗi:** vòng lặp `submit()` không bao giờ `shutdown()`; hoặc tạo `SingleThreadExecutor` trong mỗi request mà không tắt → thread tích lũy → JVM **không exit** sau khi main xong (pool threads là non-daemon).
- **Detect:** JVM không tắt; số thread tăng đều theo thời gian (monitor qua `Thread.activeCount()` / JMX); thread dump thấy hàng loạt `WAITING` trong `ThreadPoolExecutor.getTask`.
- **Handle:** try-finally với `shutdown()` + `awaitTermination`; dùng executor **singleton** cấp application, không tạo per-request.

### 6. Nuốt InterruptedException
- **Lỗi:** `catch (InterruptedException e) { log.warn(...); }` rồi tiếp tục → mất khả năng cancel → `shutdownNow()` vô hiệu, deploy treo.
- **Detect:** code review (pattern search); `awaitTermination` luôn trả false dù timeout ngắn.
- **Handle:** restore cờ: `Thread.currentThread().interrupt();` rồi thoát/return sớm.

### 7. CompletableFuture nuốt exception
- **Lỗi:** `thenApply` ném lỗi hoặc upstream exceptional, **không ai** gọi `exceptionally`/`handle` → future forgotten, không log, không fallback, request treo tới timeout.
- **Detect:** `whenComplete` log mãi không thấy; exception "biến mất" không có ở đâu; alert p99 tăng mà error-rate không tăng.
- **Handle:** nguyên tắc — **mỗi chain kết thúc bằng `whenComplete` (log) hoặc `exceptionally` (fallback)**; dùng `handle` khi cần xử lý cả 2 nhánh.

### 8. Data consistency trên Map nhiều thread (ghép Lesson 06)
- **Lỗi:** `if (map.get(k) == null) map.put(k, v)` — hai thread cùng thấy null → cả hai put, hoặc lost update. Pattern **check-then-act** không atomic.
- **Detect:** duplicate/tính toán sai dưới concurrency; stress test.
- **Handle:** `map.computeIfAbsent(k, factory)` — thao tác **atomic** trong ConcurrentHashMap; `merge`, `putIfAbsent`.

### 9. Security & abuse
- **Lỗi:** credential để trong `static non-final` field → thread khác đọc được khi thay đổi; **submit vô hạn** từ untrusted input (user-controlled job) → queue phình = **DoS nội bộ**.
- **Detect:** security review; queue size metric bất thường theo request rate của attacker.
- **Handle:** immutable credential (final, không expose ra ngoài); **bounded queue + rejection policy** để submitter nhận exception ngay (fail fast) thay vì queue nuốt memory; giới hạn concurrency per user/tenant.

---

## PART 9 – Engineering Trade-offs

### Bảng chính — Giải pháp concurrency

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Thread-per-request** (`new Thread`) | Đơn giản, dễ hiểu, debug dễ | Thread explosion,1MB stack/thread, context switch cao, không giới hạn → OOM native | Thấp | Kém dưới load (p99 phình) | Rất cao (crash, capacity planning tồi) | Script ngắn, prototype, **không bao giờ** trong hot path production |
| **FixedThreadPool** | Giới hạn cứng tài nguyên, dự đoán được, reuse | Queue mặc định **unbounded** → latency âm thầm khi bão hòa | Thấp | Tốt cho load ổn định | Thấp | CPU-bound hoặc IO có thể đoán trước, load tương đối đều |
| **CachedThreadPool** | Không backlog, task nhanh xong ngay | `SynchronousQueue` + max = `Integer.MAX_VALUE` → **thread explosion** khi burst | Thấp | Tốt khi task <1ms | Cao khi burst (crash tiềm ẩn) | Task cực nhẹ, không dự đoán burst — **tránh trong production** |
| **ThreadPoolExecutor tùy chỉnh** (bounded queue + CallerRunsPolicy) | Backpressure thật sự, queue có giới hạn, rejection minh bạch | Phức tạp hơn, phải tune tham số bằng số liệu | Trung bình | Tốt nhất có thể kiểm soát | Trung bình (cần monitor queue) | **Mặc định khuyến nghị** cho service production |
| **ForkJoinPool / parallelStream** | Work-stealing tối ưu cho CPU-bound, song song hóa divide-and-conquer | `parallelStream` **không** dành cho IO; common pool chung gây ngộ độc chéo | Trung bình | Cấp speedup theo core cho CPU-bound | Thấp | CPU-heavy trên collection lớn (tính toán, transform thuần), KHÔNG cho call mạng |
| **CompletableFuture + executor riêng** | Composition khai báo, non-blocking, timeout/fallback rõ ràng, đo wall-clock được | Callback hell nếu chuỗi dài; exception phải chủ động handle; debug khó hơn synchronous stack | Trung bình–cao | Cao (song song IO thật) | Trung bình (nhiều pool phải quản lý) | Gọi nhiều dependency song song, aggregator, SLO chặt |
| **Virtual threads (Java 21+; preview ở 17)** | Tạo rẻ, code đồng bộ viết như blocking nhưng scale 1M IO-bound | Pinning (synchronized/JNI), không tăng throughput CPU-bound, không thay resource pool; ở 17 phải `--enable-preview` | Thấp (code như sync) | Rất tốt cho IO-bound số lượng lớn | Thấp (bỏ qua pool tuning) | Service IO-bound many-connections; **benchmark trước**; không dùng cho CPU-bound hay DB-connection-bound |
| **Message queue / external async** (Kafka, SQS…) | Đặt ranh giới process, durable, scale độc lập, chống crash lan | Độ trễ thêm, eventual consistency, vận hành phức tạp (broker) | Cao | Throughput cao theo batch | Cao (infra broker) | Decouple giữa service, xử lý bất kỳ khi nào cần độ bền/ghi lại |

### Bảng phụ — Blocking vs Non-blocking API style (high-traffic)

| Tiêu chí | Blocking (sync controller giữ thread) | Non-blocking (trả Future/CompletionStage) |
|---|---|---|
| Model tinh thần | "Mỗi request một luồng sống sót" | "Trả lời khi có dữ liệu, trả thread về pool" |
| Threads cần cho 10k concurrent | ~10.000 (không khả thi) | ~50–200 (pool worker + event) |
| Latency p99 khi queue phình | Tăng tuyến tính theo queue | Chỉ tăng nếu thật sự nghẽn CPU/backend |
| Debuggability | Stack trace trực quan | Cần distributed tracing (thread id vô nghĩa khi di chuyển giữa callback) |
| Error handling | try/catch bình thường | `exceptionally`/`handle` — dễ bỏ sót (Part 8.7) |
| Khi nào chọn | Monolith vừa, IO ngắn, team chưa vững async | Service high-traffic, SLO chặt, nhiều dependency song song |

### Khuyến nghị chọn theo workload

- **CPU-bound:** `threads ≈ N_cpu + 1`. 16 core → pool ~17. Thêm nữa chỉ tăng context switch.
- **IO-bound:** `threads ≈ cores × (1 + wait/compute ratio)`. Ví dụ wait 100ms, compute 10ms → ratio 10 → `16 × 11 ≈ 176` threads — và đây mới là nơi **bounded queue + metric** bắt buộc.
- Quy tắc phụ: luôn đặt **timeout** = budget của bạn / số hop; luôn đặt **rejection** = báo hiệu trước khi sập.

---

## PART 10 – Hands-on Labs

### Lab 1 — Sửa "Payment Checkout" đang sập (gần production)

**Problem statement:** `CheckoutService` dùng `new Thread` mỗi request + shared `List<Order>`导致 mất đơn và thread leak (code hỏng ở Part 2). Sửa để chịu được 200 request đồng thời.

**Requirements:**

1. Dùng `ThreadPoolExecutor` **bounded**: core=10, max=50, queue=100, `CallerRunsPolicy`.
2. Trả `CompletableFuture<Order>` gộp 3 call (inventory, pricing, authorize).
3. Timeout 500ms mỗi call; exceptional → `OrderStatus.PENDING_REVIEW`.
4. Graceful shutdown trong `< 5s`; log thread name + đo p99.

**Starter code:**

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

public class CheckoutService {
    public enum OrderStatus { OK, PENDING_REVIEW }
    public record Order(String id, OrderStatus status, String detail) {}

    // 3 dependency giả lập (Thread.sleep 100–300ms = IO mô phỏng)
    String checkInventory(String sku) throws Exception { Thread.sleep(150); return "IN_STOCK"; }
    double priceOrder(String sku)     throws Exception { Thread.sleep(100); return 99.5; }
    String authorizePayment(String id) throws Exception { Thread.sleep(300); return "CHARGED"; }

    // TODO(1): thay new Thread bằng ThreadPoolExecutor bounded
    // TODO(2): pipeline thenCombine/thenCombine gộp 3 kết quả
    // TODO(3): orTimeout(500ms) + exceptionally → PENDING_REVIEW
    // TODO(4): log Thread.currentThread().getName() + đo p99
    public Object handleBroken(String orderId, String sku) {
        List<Order> orders = Collections.synchronizedList(new ArrayList<>());
        new Thread(() -> { /* ... race + leak ... */ }).start();
        return null;
    }

    public static void main(String[] args) throws Exception {
        // gọi 200 lần, đếm orders.size() == 200, đo p99, assert shutdown < 5s
    }
}
```

**Tasks:** (1) thay thread-per-request; (2) pipeline `thenCombine`; (3) thêm `exceptionally` trả `PENDING_REVIEW`; (4) log thread name + đo p99.

**Expected behavior:** 200 đơn được xử lý, ≤ 50 thread sống (`Thread.activeCount()` quanh pool), **không mất đơn**, JVM exit sạch sau shutdown.

**Test cases:**

| # | Case | Expected |
|---|---|---|
| a | inventory ném exception | đơn về `PENDING_REVIEW`, không 500 |
| b | authorize vượt 500ms (sleep 600ms trong test) | `orTimeout` → `PENDING_REVIEW` |
| c | 200 request song song | `orders.size() == 200` (không mất đơn) |
| d | sau `shutdown()` + `awaitTermination(5s)` | trả true; JVM tự exit |

**Hints:** `Executors.newFixedThreadPool` **không đủ kiểm soát** (queue unbounded) → dùng constructor `ThreadPoolExecutor(10, 50, 60L, SECONDS, new ArrayBlockingQueue<>(100), factory, new CallerRunsPolicy())`. `orTimeout` cần Java 9+ (OK với Java 17).

**Acceptance criteria:** không `new Thread` trong hot path; 4 test pass; shutdown trong < 5s; p99 < 700ms với 200 request.

**Extension:** thay `Thread.sleep` bằng `HttpClient` bất đồng bộ (`sendAsync`) với executor riêng; thêm Micrometer timer per dependency.

---

### Lab 2 — Pipeline CompletableFuture cho Aggregation API

**Problem:** aggregator gọi 4 backend (user, profile, recommendations, notifications), mỗi backend 500ms, backend chậm nhất 2s, **SLO 2.2s**. Code hiện tại tuần tự → 4×500ms = 2s+, vượt khi có jitter.

**Requirements:** chạy song song bằng `allOf`, timeout 2s từng cái, `exceptionally` trả default, log tổng thời gian < 2.2s.

**Starter code:**

```java
import java.util.concurrent.*;

public class AggregatorService {
    // mỗi method: sleep 500ms rồi trả "data-<name>"; version fail/timeout để test
    CompletableFuture<String> fetchUser(long userId) { ... }
    CompletableFuture<String> fetchProfile(long userId) { ... }
    CompletableFuture<String> fetchRecs(long userId) { ... }
    CompletableFuture<String> fetchNotifications(long userId) { ... }

    // TODO(1): supplyAsync × 4 (executor riêng, KHÔNG commonPool mặc định nếu IO dài)
    // TODO(2): allOf(...).thenApply(v -> ...) gộp 4 kết quả
    // TODO(3): orTimeout(2s) từng future + exceptionally → default section
    // TODO(4): chứng minh wall-clock ≈ max (500ms) không phải sum (2s)
    CompletableFuture<Dashboard> getDashboard(long userId) { ... }
}
```

**Tasks:** (1) `supplyAsync`×4; (2) `allOf(...).thenApply(...)`; (3) timeout + fallback; (4) chứng minh wall-clock ≈ max.

**Test cases:** (a) 1 backend fail → dashboard vẫn render với default section; (b) backend nào đó sleep 3s → section "unavailable" nhưng dashboard trả về trong < 2.2s; (c) elapsed đo được < 2.5s với mỗi backend 500ms.

**Acceptance:** elapsed < 2.5s với mỗi backend 500ms; main thread không block (in "main continues" ngay sau khi gọi `getDashboard` trước khi `join`); mọi section luôn có giá trị (không null).

**Extension:** viết version dùng virtual threads (`Executors.newVirtualThreadPerTaskExecutor()` — Java 21+) và benchmark so sánh với platform-thread pool.

---

### Lab 3 (bonus, nâng cao) — Phát hiện & sửa Deadlock trong hệ thống chuyển khoản

**Problem:**

```java
class Account {
    synchronized void transfer(Account to, int amount) {
        // lock THIS rồi chờ lock TO — 2 thread làm ngược nhau → deadlock
        synchronized (to) { this.balance -= amount; to.balance += amount; }
    }
}
// thread A: a.transfer(b, 100);  thread B: b.transfer(a, 100);
```

**Tasks:**

1. **Tái hiện deadlock:** chạy 2 thread contrary, chờ 3 giây rồi lấy thread dump:
   - `jstack <pid>` → tìm mục `"Found one Java-level deadlock"`; hoặc
   - programmatic: `ManagementFactory.getThreadMXBean().findDeadlockedThreads()` trả về 2 id.
2. **Sửa bằng lock ordering:** trong `transfer`, lock 2 account theo **`accountId` tăng dần** (`if (this.id < to.id) { lock this then to } else { lock to then this }` — cẩn thận luôn cùng thứ tự, dùng block trùng hoặc helper `withTwoLocks`).
3. **Chứng minh:** chạy 10.000 transfer song song trên pool 20 thread, `findDeadlockedThreads()` trả **null** sau fix, số dư tổng bảo toàn (`sum == ban đầu`).

**Test cases:** (a) deadlock tái hiện được trước fix (assert non-null trong điều kiện có chủ đích); (b) sau fix: 10k transfer không deadlock, tổng tiền giữ nguyên; (c) interrupt một thread đang transfer → thoát sạch (nếu làm nâng cao với `tryLock`).

**Acceptance:** `findDeadlockedThreads()` trả null sau fix; test 10k pass; tổng balance invariant.

**Extension:** thử `tryLock(500ms)` cho cả 2 lock theo thứ tự — nếu không lấy được thì **khóa cả 2 lại từ đầu** (hoặc retry), chứng minh không bao giờ treo; so sánh chi phí với synchronized.

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì để ship:**
Làm chủ API của `Executor`/`ThreadPoolExecutor` (biết core/max/queue/policy tác động gì), viết được pipeline `CompletableFuture` đúng compose/combine/error, debug được bằng `jstack`/thread dump, sizing pool bằng workload (Little's Law, CPU vs IO ratio). Đây là ngưỡng đủ để **feature có concurrency đúng** — không sập production vì leak hay deadlock.

**Staff cần sâu hơn gì:**
- **Đo lường trước tối ưu:** latency breakdown (queue wait vs execution), `getQueue().size()` làm metric, context-switch cost (`pidstat -w`), p99 phân theo dependency. Quyết định "tăng pool" phải đến từ số liệu, không từ cảm giác.
- **Thiết kế cho nhiều team dùng:** executor **naming convention** (`"payments-io-%d"` — thread name xuất hiện trong mọi thread dump, là cứu tinh khi chẩn đoán), shutdown contract rõ (ai sở hữu, bao lâu được kill), review anti-pattern (new Thread, commonPool cho IO, nuốt interrupt).
- Quyết định **pool-per-dependency (bulkhead) vs shared pool**: shared pool đơn giản nhưng ngộ độc chéo (dependency chậm nuốt hết thread); per-dependency tốn resource nhưng cách ly thất bại. Staff cân bằng bằng dữ liệu failure-mode.
- Cân nhắc chuyển **virtual threads**: viết benchmark trước, đo pinning, giữ interface unchanged để rollback.

**Principal quan tâm chiến lược:**
- **Concurrency model gắn với kiến trúc tổng thể:** thread-per-request vẫn OK cho monolith vừa với traffic vừa; event-driven/reactive hoặc virtual threads cho service lớn — nhưng đó là quyết định **platform-wide**, không phải per-team.
- **Chi phí vận hành:** văn hóa thread dump (ai đọc, đọc thế nào, runbook), SLO p99 làm tiêu chí, capacity planning gắn với Little's Law.
- **Tiêu chuẩn hóa giữa team:** có nên có một `ExecutorsFactory` chung từ platform team? Câu trả lời phải cân bằng: chuẩn hóa **guardrail** (bounded queue, naming, metrics, shutdown) nhưng cho phép **tuning per workload**.
- **Rủi ro tổ chức:** mỗi team tự tạo executor → mỗi JVM vài chục pool không ai quản → resource contention chung, port/file descriptor exhaustion → cần platform-level policy về giới hạn tổng số thread mỗi process.

**Câu hỏi dẫn dắt (không gán checklist cứng):**

- *"Điều gì thay đổi nếu team khác deploy chung JVM (sidecar, plugin)?"* — pool của bạn không còn của riêng bạn.
- *"Ai chịu trách nhiệm khi queue phình?"* — nếu câu trả lời là "team nào thấy alert", thì chưa ai chịu trách nhiệm.
- *"Chúng ta có đo được chi phí context switch chưa, hay chỉ đang đoán?"*
- *"Giá trị của việc rewrite async là bao nhiêu p99 points — đã đo baseline chưa?"* — quyết định đầu tư phải gắn với số đo được, không phải trào lưu.

---

## PART 12 – Knowledge Assessment

*(Không hiện đáp án — tự trả lời trước khi mở phần gợi ý ở cuối chương trình.)*

### A. Câu hỏi hiểu biết (5)

1. Phân biệt `start()` và `run()`; gọi `run()` trực tiếp có tạo thread mới không? Điều gì quan sát được trên log thread name?
2. `newCachedThreadPool` và `newFixedThreadPool` khác nhau thế nào về sizing thread (core/max/queue) và khi nào dùng từng loại?
3. `thenApply` vs `thenCompose` — khi nào dùng từng loại? (gợi ý hình ảnh: map vs flatMap)
4. `shutdown()` và `shutdownNow()` khác nhau thế nào? Sau `shutdown()`, task đang chạy xử lý ra sao? Task mới thì sao?
5. Vì sao `counter++` không thread-safe dù mỗi thao tác "chỉ 1 dòng"? Giải thích bằng read-modify-write và tại sao `volatile` không đủ.

### B. Phân tích tình huống (3)

1. Thread dump cho thấy **40 thread BLOCKED** chờ monitor của **cùng một object**. Nhận định: deadlock hay starvation? Giải thích bằng **evidence từ dump** (40 thread chờ cùng lock thì deadlock chỉ có chu kỳ — làm sao phân biệt?) và đề xuất cách sửa.
2. Hệ thống có pool 10 threads, mỗi task IO 2s, arrival rate 20 req/s. Tính utilization, tiên đoán queue growth bằng Little's Law, và đề xuất xử lý cụ thể (tăng pool? bounded queue? backpressure? async?).
3. Log thấy `exceptionally` **không bao giờ chạy** dù backend hay lỗi. Giải thích cơ chế exceptional completion lan truyền trong CompletableFuture và chỉ ra2 lý do phổ biến khiến handler không chạy + cách fix.

### C. Thiết kế hệ thống (2)

1. **Checkout service 1000 req/s** với 5 dependency calls (mỗi 50ms), yêu cầu p99 < 500ms: chọn concurrency model, sizing pool (nêu công thức + số), timeout/retry policy, failure strategy (fallback nào cho dependency nào). Vẽ kiến trúc và giải thích trade-off đã chấp nhận.
2. **Job batch nightly** xử lý 1M record từ DB song song với giới hạn **50 connection DB**: chọn executor, bounded queue, backpressure, graceful shutdown, giám sát (metric nào, ngưỡng nào).

### D. Bài tổng hợp (1)

- Viết **proposal kỹ thuật 1 trang** chuyển 1 service từ thread-per-request sang model bạn chọn: (a) baseline đo được (p50/p99, thread count, error rate); (b) phương án + sizing kèm lý do; (c) rủi ro cụ thể (deadlock/leak/starvation) và mitigation; (d) plan rollout canary (% traffic, tuần tự); (e) tiêu chí rollback (metric nào, ngưỡng nào). *Chấm theo: độ cụ thể, khả năng đo lường, mọi claim đi kèm con số.*

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | Vòng đời thread Java gồm những state nào? | NEW → RUNNABLE ⇄ {BLOCKED, WAITING, TIMED_WAITING} → TERMINATED. BLOCKED = chờ monitor lock; WAITING = chờ notify/join (vô thời hạn); TIMED_WAITING = chờ có thời hạn (sleep/wait(ms)). |
| 2 | `synchronized` guarantee gì theo JMM? | Mutual exclusion **+ happens-before**: read sau acquire thấy mọi write trước release của cùng monitor. |
| 3 | `volatile` dùng cho gì, không dùng cho gì? | Visibility/ordered cho **1 biến** (flag, snapshot); **không** atomic hóa compound action (`counter++` vẫn race mất update). |
| 4 | Khác biệt `thenApply` vs `thenCompose`? | `thenApply` = map (Function T→U); `thenCompose` = flatMap (Function T→CompletionStage<U>) — tránh `CompletableFuture<CompletableFuture<U>>` lồng nhau. |
| 5 | Vì sao tránh `Executors.newCachedThreadPool` trong production? | Max = `Integer.MAX_VALUE` thread + `SynchronousQueue` → burst ngắn tạo hàng nghìn thread → native OOM/context switch storm. |
| 6 | `CallerRunsPolicy` giải quyết vấn đề gì? | **Backpressure**: khi queue đầy, submitter tự chạy task → tự nhiên throttle (submitter chậm lại) thay vì ném exception hay nuốt task. |
| 7 | Dấu hiệu thread leak? | JVM không exit sau main; số thread tăng đều theo thời gian; thread dump hàng loạt WAITING tại `ThreadPoolExecutor.getTask` (pool không shutdown). |
| 8 | Khi nào dùng `allOf` vs `thenCombine`? | `thenCombine` cho **đúng 2** future và map kết quả liền; `allOf` cho **n** future rồi `thenApply` lấy kết quả từng cái (lưu ý: `allOf` hoàn thành cả khi 1 cái exceptional — vẫn phải handle lỗi từng future). |
| 9 | Phân biệt deadlock / starvation / livelock? | Deadlock: vòng chờ vô hạn (cycle), không thread nào tiến. Starvation: có thread tiến nhưng bị giành liên tục bởi ưu tiên khác. Livelock: các thread đổi trạng thái liên tục nhưng không ai tiến (vẫn chạy CPU). |
| 10 | Virtual threads giải quyết gì và không giải quyết gì? | Giải quyết: tạo rẻ cho **IO-bound**, viết code đồng bộ mà scale 1M connection. Không giải quyết: throughput **CPU-bound** (vẫn bị core chặn), **resource pool** (DB 50 connection thì vẫn 50), và pinning khi pin trong `synchronized`/JNI (trước các fix của JDK). |

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Thread lifecycle** (NEW/RUNNABLE/BLOCKED/WAITING/TIMED_WAITING/TERMINATED) và cái giá thật của thread (native + stack + context switch).
- **Monitor & JMM mở ngoặc**: `synchronized` = mutual exclusion + happens-before; `volatile` = visibility, không phải atomicity — chi tiết trả bài ở Lesson 08 (JMM, GC).
- **ThreadPoolExecutor anatomy**: core / max / queue / keepAlive / rejection policy — và sự thật "pool chỉ vượt core khi queue đầy".
- **ForkJoinPool & work-stealing** — backbone của commonPool, `parallelStream`.
- **CompletableFuture composition**: `thenApply` (map), `thenCompose` (flatMap), `thenCombine` (2), `allOf` (n), `exceptionally`/`handle`/`whenComplete`, `orTimeout`.
- **Virtual threads** (preview Java 21 JEP 425, final Java 21) — đổi sizing bài toán IO-bound nhưng không thay resource pool.
- **Sizing bằng Little's Law** `W ≈ L×S` và công thức CPU vs IO.
- **Các pattern thất bại**: deadlock, starvation, resource exhaustion, thread leak, swallowed interrupt, swallowed exception.

### Takeaways

1. **Đừng tạo thread thủ công trong hot path** — luôn qua pool có bound (bounded queue + rejection policy).
2. **CPU-bound vs IO-bound quyết định sizing**, không phải "càng nhiều càng tốt"; tính bằng công thức, kiểm chứng bằng queue metrics.
3. **CompletableFuture:** compose bằng `thenCompose`, gộp bằng `thenCombine`/`allOf`, và **không bao giờ bỏ qua `exceptionally`/`whenComplete`**.
4. **Mọi blocking call cần timeout; mọi interrupt cần được tôn trọng** (restore cờ, không nuốt).
5. **Đo trước khi optimize**: thread dump, queue size, p99 — không quyết định bằng cảm tính.
6. **Điểm nghẽn dịch chuyển, không biến mất** — chọn mô hình = chọn nơi trả tiền, và đặt metric đúng chỗ đó.

### Checklist tự đánh giá

- [ ] Viết lại được RaceDemo mà kết quả AtomicInteger luôn đúng 200000 và giải thích được tại sao race < 200000.
- [ ] Sửa xong Lab 1: 200 order không mất, ≤ 50 thread, shutdown < 5s.
- [ ] Giải thích được bằng lời khác biệt Fixed vs Cached pool (core/max/queue, khi nào nổ).
- [ ] Phân tích được 1 thread dump: nhận ra BLOCKED vs WAITING, chỉ được nơi đang chờ.
- [ ] Thiết kế được pool cho service 1000 req/s kèm **lý do sizing** (Little's Law / CPU-IO ratio), không chỉ đưa con số.
- [ ] Trả lời được 10 flashcards mà không nhìn đáp án.
- [ ] Nói được rõ virtual threads giải quyết gì / không giải quyết gì, và trạng thái Java 17 vs 21.

---

## Tài liệu tham khảo

1. Brian Goetz, *Java Concurrency in Practice* (Addison-Wesley, 2006) — nguyên tắc thread-safety, executor lifecycle, lifecycle policies. [jcip.net](https://jcip.net/)
2. `java.util.concurrent` API docs — Oracle: [docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/package-summary.html](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/package-summary.html)
3. Java Language Specification, Chapter 17 — Java Memory Model; Goetz, *JSR-133 FAQ* — [cs.umd.edu/~pugh/java/memoryModel/jsr-133-faq.html](https://www.cs.umd.edu/~pugh/java/memoryModel/jsr-133-faq.html)
4. JEP 425 — *Virtual Threads (Preview)*, Java 17; JEP 444 — *Virtual Threads*, Java 21 (final): [openjdk.org/jeps/425](https://openjdk.org/jeps/425), [openjdk.org/jeps/444](https://openjdk.org/jeps/444)
5. W. Little, "A Proof for the Queuing Formula L = λW" (1961) — Little's Law.
6. Oracle, *Java Platform, Standard Edition Tools Reference* — `jstack` / ThreadMXBean cho chẩn đoán deadlock: [docs.oracle.com/en/java/javase/17/docs/specs/man/jstack.html](https://docs.oracle.com/en/java/javase/17/docs/specs/man/jstack.html)

---

**Bài trước:** [Lesson 06 — Java Collections Framework Deep Dive](./lesson_06.html) · **Bài sau:** [Lesson 08 — JVM Internals: Memory Model, Garbage Collection](./lesson_08.html)
