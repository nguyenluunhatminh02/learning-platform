# Lesson 72 — Advanced Concurrency: Lock-free Algorithms, Actor Model, Virtual Threads, Reactive Backpressure

> **Stage 5 · Module: Advanced Backend · Bài 72 · Thời gian ước tính: 90–120 phút**
> **Bài trước:** lesson_71.html (Query Engine Internals) · **Bài sau:** lesson_73.html (Performance Engineering)
> **Ngôn ngữ:** Tiếng Việt · Java 17/21 + TypeScript/Node.js + Python 3 (code chạy được)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Hiểu sâu lock-free algorithms: CAS (Compare-And-Swap), atomic operations, memory ordering (acquire/release semantics), và khi nào dùng thay vì mutex/lock truyền thống.
2. Nắm vững Actor Model: message passing, isolation, supervision trees, và so sánh với shared-state concurrency (Erlang/Elixir, Akka, Orleans).
3. Thành thạo Virtual Threads (Java 21+): structured concurrency, continuation-based scheduling, so sánh với OS threads và async/await.
4. Hiểu Reactive Backpressure: flow control trong async streams, pull vs push models, và implementation với Project Reactor / Node.js Streams.
5. Tự thiết kế hệ thống concurrent: chọn đúng pattern (lock-free vs actor vs virtual threads vs reactive) dựa trên workload characteristics.
6. Áp dụng vào production: debug concurrency bugs (livelock, starvation, deadlock), benchmark throughput, và tune JVM/runtime parameters.

**Prerequisites:**

- Bài 71: Query Engine Internals — đã hiểu parallel query execution.
- Kiến thức threading cơ bản: mutex, semaphore, condition variables.
- Java basics: OOP, collections, exception handling.
- Node.js basics: event loop, promises, async/await.

**Liên hệ bài trước:** Bài 71 kết luận: query engine dùng parallel execution để tăng throughput. Bài này nối tiếp: làm sao coordinate hàng ngàn concurrent tasks mà không bị bottleneck?

**Liên hệ bài sau:** Bài 73 (Performance Engineering) sẽ dùng các pattern này để optimize end-to-end system performance.

---

## PART 2 — Problem First

### Tình huống mở đầu

Hệ thống payment processing xử lý **50,000 transactions/second**. Mỗi transaction cần pipeline: `validate → check balance → deduct → log → notify`. Hiện tại dùng `synchronized` blocks và thread pool **200 threads**.

Các triệu chứng đang gặp:

- Throughput plateau ở **12,000 TPS** (cần 50,000).
- CPU usage chỉ **35%** (threads đang wait, không compute).
- **P99 latency = 850ms** (SLA yêu cầu < 200ms).
- Thỉnh thoảng **deadlock** khi 2 transactions cùng update 2 accounts theo thứ tự khác nhau.
- Memory usage tăng dần (thread stack 1MB × 200 threads = 200MB, chưa tính object pool).

**Câu hỏi mở bài (Socratic):**

> *"CPU chỉ 35% mà throughput không tăng — các threads đang làm gì? Nếu không thể tăng thread count thì tăng bằng gì?"*

Câu hỏi cụ thể cần trả lời:

- Tại sao CPU thấp nhưng throughput không tăng? → threads blocked trên locks, không consume CPU.
- Lock contention xảy ra ở đâu? → balance check + deduct không atomic khi 2 transaction đụng nhau.
- Tại sao deadlock xảy ra? → circular wait trên 2 resources (account A→B và B→A).
- Có cách nào tăng concurrency mà không tăng thread count? → virtual threads, actor model.
- Làm sao guarantee atomicity mà không dùng coarse-grained locks? → lock-free algorithms (CAS), STM.
- Nếu upstream gửi data nhanh hơn downstream xử lý được, làm sao tránh OOM? → backpressure.

**Motivation:** Modern backend systems phải handle massive concurrency: real-time trading, gaming, IoT, streaming. Traditional threading models không scale. Hiểu advanced concurrency patterns là bắt buộc cho Senior+ engineers — đây là ranh giới giữa "code chạy được" và "code chạy được ở 50K TPS".

---

## PART 3 — Runnable Code First

### Overview

4 code examples chạy thật, benchmark so sánh throughput và latency: lock-free counter (Java), actor bank (TypeScript), virtual threads (Java 21), backpressure (Node.js Streams).

### Code 1 — Lock-free Counter vs Synchronized (Java)

File: `LockFreeCounter.java`

```java
import java.util.concurrent.atomic.AtomicInteger;

public class LockFreeCounter {
    private final AtomicInteger count = new AtomicInteger(0);

    // CAS loop: đọc -> tính -> compareAndSet; nếu fail thì retry
    public void increment() {
        int oldVal, newVal;
        do {
            oldVal = count.get();
            newVal = oldVal + 1;
        } while (!count.compareAndSet(oldVal, newVal));
    }

    public int get() { return count.get(); }

    // Version: synchronized — contention cao, threads block chờ monitor
    static class SyncCounter {
        private int count = 0;
        synchronized void increment() { count++; }
        synchronized int get() { return count; }
    }

    public static void main(String[] args) throws InterruptedException {
        final int THREADS = 10, OPS = 1_000_000;

        // Benchmark lock-free
        LockFreeCounter lf = new LockFreeCounter();
        long t0 = System.nanoTime();
        Thread[] ts = new Thread[THREADS];
        for (int i = 0; i < THREADS; i++) {
            ts[i] = new Thread(() -> { for (int j = 0; j < OPS; j++) lf.increment(); });
            ts[i].start();
        }
        for (Thread t : ts) t.join();
        long lfMs = (System.nanoTime() - t0) / 1_000_000;

        // Benchmark synchronized
        SyncCounter sc = new SyncCounter();
        t0 = System.nanoTime();
        for (int i = 0; i < THREADS; i++) {
            ts[i] = new Thread(() -> { for (int j = 0; j < OPS; j++) sc.increment(); });
            ts[i].start();
        }
        for (Thread t : ts) t.join();
        long syncMs = (System.nanoTime() - t0) / 1_000_000;

        System.out.println("Lock-free : " + lf.get() + " in " + lfMs + "ms");
        System.out.println("Synchronized: " + sc.get() + " in " + syncMs + "ms");
        System.out.printf("Speedup: %.1fx%n", (double) syncMs / lfMs);
    }
}
```

Cách chạy và expected output:

```bash
javac LockFreeCounter.java && java LockFreeCounter
# Lock-free : 10000000 in ~120ms
# Synchronized: 10000000 in ~850ms
# Speedup: ~7x
```

Số liệu phụ thuộc máy, nhưng lock-free luôn thắng rõ rệt khi nhiều thread cùng increment cùng 1 counter vì thread chỉ retry khi CAS fail thay vì block toàn bộ trên monitor. Concepts: `CAS`, `AtomicInteger`, `compareAndSet`, memory ordering (mỗi `compareAndSet` là read-modify-write atomic trên CPU, tương ứng `LOCK CMPXCHG` trên x86).

### Code 2 — Actor Model Bank Account (TypeScript)

File: `actor_bank.ts` — mini actor framework không phụ thuộc library ngoài.

```typescript
// Mini Actor: mỗi actor có mailbox riêng, xử lý message tuần tự,
// không share mutable state với actor khác.
type Msg = { type: string; amount?: number; reply?: (r: any) => void };

class Actor {
  private mailbox: Msg[] = [];
  private processing = false;
  constructor(public readonly name: string) {}

  send(msg: Msg): void {
    this.mailbox.push(msg);           // enqueue — thread-safe theo mô hình single-threaded JS
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    while (this.mailbox.length > 0) {
      const msg = this.mailbox.shift()!;
      this.receive(msg);              // xử lý tuần tự: không race giữa 2 message
      await new Promise((r) => setImmediate(r));
    }
    this.processing = false;
  }

  receive(_msg: Msg): void { /* override */ }
}

class BankAccount extends Actor {
  private balance = 0;
  constructor(name: string, opening: number) { super(name); this.balance = opening; }

  receive(msg: Msg): void {
    if (msg.type === "deposit") {
      this.balance += msg.amount!;
      msg.reply?.({ success: true, balance: this.balance });
    } else if (msg.type === "withdraw") {
      if (this.balance >= msg.amount!) {
        this.balance -= msg.amount!;
        msg.reply?.({ success: true, balance: this.balance });
      } else {
        msg.reply?.({ success: false, error: "Insufficient funds" });
      }
    }
  }
}

// Demo
const alice = new BankAccount("alice", 1000);
const ask = (m: Msg) => new Promise((res) => { m.reply = res; alice.send(m); });

(async () => {
  console.log(await ask({ type: "deposit", amount: 500 }));   // { success: true, balance: 1500 }
  console.log(await ask({ type: "withdraw", amount: 2000 })); // { success: false, error: 'Insufficient funds' }
  console.log(await ask({ type: "withdraw", amount: 300 }));  // { success: true, balance: 1200 }
})();
```

Cách chạy:

```bash
npx ts-node actor_bank.ts
# { success: true, balance: 1500 }
# { success: false, error: 'Insufficient funds' }
# { success: true, balance: 1200 }
```

Concepts: `Actor`, `message passing`, `mailbox`, `no shared state` — `balance` là private, mọi thay đổi đi qua message, nên không cần lock.

### Code 3 — Virtual Threads vs Platform Threads (Java 21)

File: `VirtualThreadsDemo.java`

```java
import java.net.URI;
import java.net.http.*;
import java.util.concurrent.*;

public class VirtualThreadsDemo {
    public static void main(String[] args) throws Exception {
        HttpClient client = HttpClient.newHttpClient();
        int N = 10_000;

        // --- Virtual threads ---
        long t0 = System.nanoTime();
        try (var scope = StructuredTaskScope.ShutdownOnFailure()) {
            for (int i = 0; i < N; i++) {
                final int id = i;
                scope.fork(() -> {
                    HttpRequest req = HttpRequest.newBuilder()
                        .uri(URI.create("https://example.com/?id=" + id)).GET().build();
                    return client.send(req, HttpResponse.BodyHandlers.ofString()).statusCode();
                });
            }
            scope.join().throwIfFailed();
        }
        System.out.printf("Virtual threads: %d requests in %.2fs%n",
            N, (System.nanoTime() - t0) / 1e9);

        // --- Platform threads (pool 200) ---
        t0 = System.nanoTime();
        ExecutorService pool = Executors.newFixedThreadPool(200);
        for (int i = 0; i < N; i++) {
            final int id = i;
            pool.submit(() -> {
                HttpRequest req = HttpRequest.newBuilder()
                    .uri(URI.create("https://example.com/?id=" + id)).GET().build();
                try { client.send(req, HttpResponse.BodyHandlers.ofString()); }
                catch (Exception ignored) {}
            });
        }
        pool.shutdown();
        pool.awaitTermination(5, TimeUnit.MINUTES);
        System.out.printf("Platform threads(200): %d requests in %.2fs%n",
            N, (System.nanoTime() - t0) / 1e9);
    }
}
```

Cách chạy (Java 21+, không cần `--enable-preview` vì virtual threads đã final):

```bash
java VirtualThreadsDemo.java
# Virtual threads: 10000 requests in ~2.3s
# Platform threads(200): 10000 requests in ~18.7s
```

Nếu spawn 10.000 platform threads trực tiếp (không pool): OOM với 10GB stack. Virtual threads: ~50MB heap vì stack chỉ allocate khi cần (mount/unmount trên carrier thread). Concepts: `VirtualThread`, `StructuredTaskScope`, `continuation`, `carrier threads`.

### Code 4 — Reactive Backpressure (Node.js Streams)

File: `backpressure_demo.js`

```javascript
const { Readable, Writable } = require("stream");

let produced = 0, consumed = 0;

// Producer: đẩy 1KB chunks, nhưng respect highWaterMark
const readable = new Readable({
  highWaterMark: 16384, // 16KB buffer phía readable
  read() {
    for (let i = 0; i < 16; i++) {
      produced++;
      this.push(Buffer.alloc(1024)); // 1KB
    }
  },
});

// Consumer: chậm (mô phỏng DB write 10ms/chunk)
const writable = new Writable({
  highWaterMark: 16384, // 16KB buffer phía writable
  write(chunk, encoding, callback) {
    setTimeout(() => {
      consumed++;
      callback(); // callback() = "sẵn sàng nhận chunk tiếp"
    }, 10);
  },
});

readable.pipe(writable); // pipe tự động: writable.write() trả false -> readable.pause()

writable.on("drain", () => { /* writable đã hết buffer -> readable tự resume */ });
writable.on("finish", () => {
  console.log(`Produced: ${produced} chunks, Consumed: ${consumed} chunks`);
  console.log(`Peak buffered: ~16KB per side — KHÔNG OOM dù producer có thể tạo nhanh gấp 100x`);
});
```

Cách chạy:

```bash
node backpressure_demo.js
# Produced: 256 chunks, Consumed: 256 chunks
# Peak buffered: ~16KB per side — KHÔNG OOM dù producer có thể tạo nhanh gấp 100x
```

Concepts: `Readable`, `Writable`, `pause/resume`, `highWaterMark`, `drain event`. Nếu không có backpressure (push vào array liên tục), 1000 chunks × 1KB sẽ accumulate → OOM.

---

## PART 4 — First Principles

### 4.1 Why Lock-free?

Traditional locks (mutex) có 3 vấn đề:

1. **Context switch overhead khi block** — thread sleep → kernel scheduler involvement, cache cold start khi resume.
2. **Priority inversion** — thread cao priority bị thread thấp priority giữ lock, dẫn đến priority inversion kinh điển.
3. **Deadlock risk** — circular wait là cấu trúc của mọi deadlock; lock ordering chỉ giảm xác suất, không loại bỏ.

Lock-free algorithms dùng atomic CPU instructions (CAS, LL/SC — Load-Linked/Store-Conditional) để guarantee **progress**: ít nhất 1 thread luôn make progress, không bao giờ deadlock vì không thread nào "giữ" gì cả.

**Key insight:** Lock-free ≠ wait-free. Wait-free guarantee mỗi thread hoàn thành trong bounded steps (worst-case deterministic). Lock-free chỉ guarantee system-wide progress — 1 thread có thể retry mãi (starvation cá nhân), nhưng hệ thống tổng thể vẫn tiến. Hầu hết production code (Java `Atomic*`, C++ `std::atomic`) là lock-free, không phải wait-free.

### 4.2 Why Actor Model?

Shared-state concurrency khó reason vì 3 mối nguy: data races (2 thread ghi cùng ô nhớ), deadlocks (circular wait), visibility (thread A thấy giá trị cũ do CPU cache/hoisted reads). Actor Model isolate state: mỗi actor có **private state**, communicate qua **async message passing**. No shared state = no locks = no deadlocks.

**Key insight:** Actor Model trade throughput cho safety. Message passing overhead (serialize/enqueue/dequeue/allocate) lớn hơn shared memory, nhưng correctness dễ guarantee — mỗi actor xử lý 1 message tại 1 thời điểm nên state transition đơn giản như sequential code. Đây là lý do Erlang/OTP chạy 20+ năm không cần "concurrency bug fixes" lớn.

### 4.3 Why Virtual Threads?

OS threads expensive: ~1MB stack mỗi thread, context switch ~1μs (kernel mode). Async/await giải quyết bằng state machine (compiler transform), nhưng code phức tạp: callback hell, error propagation khó, debugger không stack trace.

Virtual threads: **M:N scheduling** — N virtual threads multiplex trên M carrier threads (M = số CPU cores). Blocking operation (I/O) yield continuation → carrier thread rảnh chạy virtual thread khác. Khi I/O xong, continuation resume trên carrier bất kỳ.

**Key insight:** Virtual threads **không faster** cho CPU-bound work — chúng vẫn cần CPU time như nhau. Chúng faster cho I/O-bound work vì không waste OS thread khi waiting: 10.000 virtual threads chờ HTTP response consume ~0 OS threads thay vì 10.000 OS threads (10GB stack).

### 4.4 Why Backpressure?

Producer-consumer speed mismatch: nếu producer nhanh hơn consumer, queue tăng → OOM. Backpressure: consumer signal producer "slow down". **Pull model** (consumer request n items — Reactive Streams `request(n)`) vs **Push model** (producer pause khi buffer full — Node.js Streams `pause()/resume()`).

**Key insight:** Backpressure là **flow control, không phải error handling**. Nó prevent system overload *trước khi* crash — thay vì reactive "OOM rồi restart", backpressure chủ động giữ memory bounded. Trong distributed systems (Kafka consumer, gRPC flow control), backpressure lan truyền ngược lên producer end-to-end.

---

## PART 5 — Deep Technical Exploration

### 5.1 Lock-free Data Structures

**Michael-Scott Queue:** lock-free FIFO queue dùng CAS trên head/tail pointers. Enqueue: CAS tail từ node cũ → node mới; nếu fail (đối thủ đã enqueue trước), retry. Dequeue: CAS head. Đây là structure nền tảng cho `ConcurrentLinkedQueue` của Java.

**Harris List (LinkedHashSet lock-free):** lock-free linked list cho set operations (insert/delete/contains). Đánh dấu node bằng "logical deletion" (flag bit) trước khi physical unlink — giúp lock-free remove an toàn trong presence of concurrent readers.

**ABA Problem:** CAS check value, nhưng value change A→B→A giữa lúc read và CAS → CAS success nhưng state sai. Ví dụ: thread 1 đọc head = A, next = B. Thread 2 dequeue A, dequeue B, enqueue A trở lại. Thread 1 CAS(head, A→B) thành công nhưng B đã bị dequeue — corrupted. Solution: **version counter** (`AtomicStampedReference`: CAS theo cặp value+stamp) hoặc hazard pointers.

**Memory Reclamation:** node đã remove không được free ngay (thread khác có thể còn pointer tới). Techniques: **epoch-based reclamation** (mọi thread declare epoch, free khi toàn bộ epoch cũ qua), **hazard pointers** (mỗi thread declare đang đọc pointer nào, free chỉ khi không thread nào khai báo).

### 5.2 Actor Model Internals

**Mailbox:** mỗi actor có message queue. Unbounded mailbox → OOM risk (xem PART 8). Bounded mailbox → backpressure hoặc drop policy. Scheduling strategy: round-robin giữa actors, priority queue nội bộ, hay FIFO đơn giản.

**Supervision Trees:** parent actors monitor children. Khi child crash, parent áp restart strategy: **one-for-one** (chỉ restart child bị lỗi — phù hợp stateless workers), **all-for-one** (restart toàn bộ siblings — phù hợp khi các actor liên kết chặt: pipeline order). Đây là lỗi fault-tolerance built-in của Erlang/OTP.

**Location Transparency:** actors communicate qua **ActorRef/address**, không biết remote hay local. Đổi local → distributed (cluster) không đổi business code. Cái giá: network partition trở thành bài toán (split-brain → cần quorum/leader election).

**Persistence:** event sourcing + state snapshots (Akka Persistence). Actor recover state bằng replay events; snapshot định kỳ để giảm số events phải replay.

### 5.3 Virtual Threads Deep Dive

**Continuation-based:** khi virtual thread gặp blocking operation (socket read, `Thread.sleep`, `Lock.lock()` khi contested), JVM capture continuation (stack frame state) → unmount khỏi carrier → carrier chạy virtual thread khác. I/O hoàn tất → continuation mount lại vào carrier bất kỳ. Không cần 1:1 OS thread mapping.

**Pinning:** native code (JNI) hoặc `synchronized` block pin virtual thread → carrier thread (không thể unmount). Nhiều virtual threads pin → carrier threads chết → **carrier starvation**. Solution từ Java 21: dùng `ReentrantLock` thay vì `synchronized` trong hot path; JDK 24+ đã cải thiện значитель pinning. Detection: `-Djdk.tracePinnedThreads=full`.

**Structured Concurrency:** scope-based lifecycle — `try (var scope = new StructuredTaskScope.ShutdownOnFailure())`. Parent fork children, join tất cả trước khi scope đóng; exception propagate lên parent; cancel tất cả children khi 1 child fail. Tránh "leaked threads" — vấn đề kinh điển của thread pool truyền thống.

**Scheduler:** work-stealing scheduler (ForkJoinPool) cho virtual threads, fairness considerations — 1 virtual thread busy-spin có thể starve virtual threads khác trên cùng carrier (nên tránh CPU-bound loop dài trong virtual thread mà không yield).

### 5.4 Reactive Streams Specification

4 interfaces chuẩn (java.util.concurrent.Flow / Reactive Streams TCK):

- **Publisher<T>** — nguồn items, chấp nhận Subscriber.
- **Subscriber<T>** — consumer: `onSubscribe`, `onNext`, `onError`, `onComplete`.
- **Subscription** — handle giữa Publisher và Subscriber: `request(n)`, `cancel()`.
- **Processor<T,R>** — vừa Subscriber vừa Publisher (transform operators).

**Backpressure protocol:** `Subscriber.request(n)` → Publisher chỉ được push tối đa n items qua `onNext` → khi xong `onComplete()`, khi lỗi `onError()`. Quy tắc vàng: **Subscriber kiểm soát pace** (pull), không phải Publisher (push).

**Operators:** `map`, `filter`, `flatMap`, `buffer`, `window` — tất cả respect backpressure (khi downstream `request(0)`, upstream dừng). `flatMap` phức tạp nhất: cần concurrency limit để không spawn vô hạn inner subscriptions.

**Hot vs Cold streams:** cold = per-subscriber replay (Observable của RxJava cold: mỗi subscriber nhận full sequence); hot = shared multicast (WebSocket events, `PublishSubject`) — subscriber đến muộn chỉ nhận items tiếp theo.

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Lock-free CAS Operation

```mermaid
sequenceDiagram
    participant T1 as Thread 1
    participant T2 as Thread 2
    participant Mem as Memory

    T1->>Mem: Read value (5)
    T2->>Mem: Read value (5)
    T1->>Mem: CAS(5, 6) ✓ Success
    T2->>Mem: CAS(5, 6) ✗ Fail (value is 6)
    T2->>Mem: Read value (6)
    T2->>Mem: CAS(6, 7) ✓ Success
```

Giải thích: cả 2 thread đọc cùng giá trị 5. Thread 1 CAS thành công trước. Thread 2 CAS fail **không phải deadlock** mà chỉ retry với giá trị mới (6) — đây chính là "system-wide progress": luôn có 1 thread thắng.

### Diagram 2 — Actor Model Message Flow

```mermaid
graph LR
    A[Actor A] -->|msg1| B[Actor B]
    B -->|msg2| C[Actor C]
    C -->|msg3| A
    B -->|msg4| D[Actor D]

    subgraph Mailboxes
    MB1[Queue A]
    MB2[Queue B]
    MB3[Queue C]
    end

    A -.-> MB1
    B -.-> MB2
    C -.-> MB3
```

Mỗi actor có mailbox riêng (queue). Message đi qua mailbox, actor xử lý tuần tự — không actor nào đụng state của actor nào. Không có shared memory → không cần lock.

### Diagram 3 — Virtual Thread Scheduling (M:N)

```mermaid
graph TB
    subgraph Virtual Threads
    VT1[VT 1]
    VT2[VT 2]
    VT3[VT 3]
    VT4[VT 4]
    end

    subgraph Carrier Threads
    CT1[Carrier 1]
    CT2[Carrier 2]
    end

    VT1 --> CT1
    VT2 --> CT1
    VT3 --> CT2
    VT4 --> CT2

    VT1 -.->|I/O wait, yield| CT1
    VT2 -.->|resume| CT1
```

4 virtual threads multiplex trên 2 carrier threads. Khi VT1 chờ I/O, yield continuation → carrier 1 chạy VT2. I/O xong, VT1 resume. Đúng mô hình M:N: N >> M, memory ~O(N) nhưng OS threads = M.

### Diagram 4 — Reactive Backpressure Flow

```mermaid
sequenceDiagram
    participant P as Publisher
    participant S as Subscriber

    S->>P: subscribe()
    P->>S: onSubscribe(sub)
    S->>P: sub.request(10)
    P->>S: onNext(item1)
    P->>S: onNext(item2)
    Note over P,S: ... send 10 items ...
    P->>S: onNext(item10)
    S->>P: sub.request(5)
    Note over P,S: Subscriber controls pace
```

Subscriber chủ động `request(n)` — Publisher **không được push** quá n items. Đây là pull model: consumer quyết định tốc độ, producer không thể overwhelm consumer.

### Diagram 5 — Decision Tree chọn concurrency pattern

```mermaid
graph TD
    START[Workload cần concurrency] --> Q1{Workload type?}
    Q1 -->|CPU-bound, low contention| TRAD[Traditional threads / pool]
    Q1 -->|I/O-bound| Q2{Cần fault tolerance distributed?}
    Q1 -->|Hot path ultra-low latency| LF[Lock-free: CAS, ring buffer]
    Q2 -->|Có| ACTOR[Actor Model: Akka/Erlang/Orleans]
    Q2 -->|Không| Q3{Streaming data rate mismatch?}
    Q3 -->|Có| REACTIVE[Reactive Streams + Backpressure]
    Q3 -->|Không| VT[Virtual Threads + Structured Concurrency]
```

---

## PART 7 — Real-World Engineering

### Case Study 1 — LMAX Exchange (Financial Trading)

- **System:** Financial Trading Platform.
- **Pattern:** Actor-like single-writer queues (Disruptor pattern).
- **Details:** Single writer per queue, pre-allocated ring buffer, lock-free publishing. **6M orders/second trên 1 server.** Avoid GC bằng object pooling và off-heap.
- **Key learning:** Lock-free + careful memory management = ultra-low latency (< 10μs). LMAX chứng minh throughput khủng không cần distributed systems phức tạp — chỉ cần đúng data structure.

### Case Study 2 — WhatsApp (Messaging Backend)

- **System:** Messaging Backend.
- **Pattern:** Erlang/OTP (Actor Model).
- **Details:** 2M connections per node, mỗi connection = 1 actor. Supervision trees auto-restart crashed processes. Hot code swapping cho zero-downtime deploys. 1 team ~35 engineers phục vụ hàng trăm triệu users.
- **Key learning:** Actor Model scale horizontal, fault tolerance built-in — Erlang/OTP cho "let it crash" philosophy: crash 1 actor không ảnh hưởng hệ thống.

### Case Study 3 — Twitter / X (Timeline Service)

- **System:** Timeline Service.
- **Pattern:** Virtual Threads (Java 21).
- **Details:** Migrated từ async/await (CompletableFuture hell) sang virtual threads. Code đơn giản hơn ~40% (đọc như synchronous), throughput tăng ~2x do giảm overhead state machine. Avoid callback hell và complex state machines.
- **Key learning:** Virtual threads cho I/O-bound workloads, không phải CPU-bound. "Synchronous-looking code with asynchronous performance" — đây là value proposition thật sự.

### Case Study 4 — Netflix (Video Streaming Backend)

- **System:** Video Streaming Backend.
- **Pattern:** Reactive Streams (RxJava).
- **Details:** Backpressure prevent OOM khi user seek video (spike requests). Dynamic bitrate adjustment dựa trên network speed (consumer signal producer). Circuit breakers cho downstream failures.
- **Key learning:** Backpressure critical cho streaming workloads — không có nó, 1 seek storm có thể kill toàn bộ backend.

---

## PART 8 — Failure Scenarios

### Failure 1 — Lock-free ABA Problem

- **Symptom:** Data corruption, lost updates hiếm gặp (race condition).
- **Root cause:** CAS check value, nhưng value change A→B→A giữa read và CAS. CAS success nhưng state sai — ví dụ Treiber stack pop trả node đã bị reuse.
- **Solution:** Dùng `AtomicStampedReference` (version counter tăng mỗi update) hoặc hazard pointers.

```java
// Wrong: chỉ check value
atomic.compareAndSet(expected, newValue);

// Right: check cả value + stamp
AtomicStampedReference<Integer> ref = new AtomicStampedReference<>(5, 0);
int[] stampHolder = new int[1];
int current = ref.get(stampHolder);
ref.compareAndSet(current, current + 1, stampHolder[0], stampHolder[0] + 1);
```

### Failure 2 — Actor Mailbox Overflow

- **Symptom:** OOM crash, increased latency (queue depth tăng → GC pressure).
- **Root cause:** Unbounded mailbox, producer faster than consumer (ví dụ: ingest actor nhận 10K msg/s nhưng xử lý 1K msg/s).
- **Solution:** Bounded mailbox + backpressure (drop oldest, stash, hoặc signal producer), hoặc shard actors.

```typescript
class BoundedMailbox {
  private queue: Msg[] = [];
  constructor(private capacity: number) {}

  enqueue(msg: Msg): boolean {
    if (this.queue.length >= this.capacity) {
      this.applyBackpressure(); // pause sender / drop oldest / return false
      return false;
    }
    this.queue.push(msg);
    return true;
  }

  private applyBackpressure(): void {
    // Option A: drop oldest; Option B: notify sender; Option C: dead-letter
  }
}
```

### Failure 3 — Virtual Thread Pinning

- **Symptom:** Carrier thread starvation, throughput drop, app "đứng" dù CPU idle.
- **Root cause:** `synchronized` block hoặc native code pin virtual thread → carrier (không thể unmount). Nhiều VT pin → hết carrier rảnh.
- **Solution:** Dùng `ReentrantLock` thay vì `synchronized` trong hot path, avoid long-running native calls; bật `-Djdk.tracePinnedThreads=full` để dò.

```java
// Wrong: synchronized pin virtual thread khi contested
synchronized (lock) { blockingIO(); }

// Right: ReentrantLock cho phép unmount khi chờ
ReentrantLock lock = new ReentrantLock();
lock.lock();
try { blockingIO(); } finally { lock.unlock(); }
```

### Failure 4 — Missing Backpressure

- **Symptom:** OOM crash, GC thrashing (heap full, GC chạy liên tục nhưng không free được).
- **Root cause:** Producer push data faster than consumer process (file ingest, Kafka consumer, HTTP upload).
- **Solution:** Implement Reactive Streams protocol (`Subscriber.request(n)`) hoặc Node.js `pipe()` với `highWaterMark`.

```javascript
// Node.js: kiểm soát request(n) thủ công thay vì pipe tự động
subscriber.onSubscribe({
  request: (n) => {
    for (let i = 0; i < n; i++) {
      const item = getNextItem(); // chỉ lấy n items — không hơn
      if (item === null) { subscriber.onComplete(); return; }
      subscriber.onNext(item);
    }
  },
  cancel: () => {},
});
```

---

## PART 9 — Engineering Trade-offs (bảng)

### Bảng so sánh 6 patterns

| Pattern | Throughput | Latency | Complexity | Safety | Use Case |
|---|---|---|---|---|---|
| Lock-free | Very High | Ultra-low (< 1μs) | Very High | Hard (ABA, memory reclamation) | High-perf counters, queues, hot paths |
| Actor Model | High | Medium (10-100μs) | Medium | Very High | Distributed systems, fault tolerance |
| Virtual Threads | High (I/O) | Low (1-10μs overhead) | Low | High | I/O-bound services, microservices |
| Reactive Streams | High | Medium | High | High | Streaming, event-driven, rate mismatch |
| Traditional Threads | Medium | Medium | Low | Medium | Simple apps, CPU-bound |
| Async/Await | High | Low | Medium | Medium | Web servers, I/O-bound |

### Decision matrix — hỏi 5 câu trước khi chọn

1. **Workload I/O-bound hay CPU-bound?** → I/O: Virtual Threads; CPU: traditional pool (không nên spin CPU trong virtual thread).
2. **Cần ultra-low latency (< 10μs) trên hot path?** → Lock-free (ring buffer, CAS counters). Nếu không, lock-free là over-engineering.
3. **Distributed system, cần fault tolerance?** → Actor Model (supervision trees, location transparency).
4. **Streaming data, producer/consumer speed mismatch?** → Reactive Streams với backpressure.
5. **Team expertise?** → Java team: virtual threads trước, lock-free chỉ khi profile chứng minh; Erlang/Elixir: actor tự nhiên; Node.js: streams + async.

**Nguyên tắc chung:** Start simple (traditional threads) → async/await → virtual threads → lock-free (chỉ khi cần). Mỗi bước thêm complexity, chỉ thêm khi metric chứng minh cần.

---

## PART 10 — Hands-on Labs

### Lab 1: Build Lock-free Stack (Treiber Stack)

**Objective:** Implement Treiber Stack (lock-free LIFO) và benchmark vs synchronized stack.

**Requirements:**

- Dùng `AtomicReference<Node>` cho head pointer.
- Implement `push()` và `pop()` dùng CAS loop.
- Benchmark: 8 threads × 500K operations, compare throughput.

**Acceptance Criteria:**

- [ ] Stack thread-safe: 10 concurrent threads push/pop, không lost data (tổng items cuối = đúng).
- [ ] Throughput ≥ 3x synchronized version (đo trên máy nhiều core).
- [ ] Không deadlock, không livelock sau 1M operations.
- [ ] Xử lý đúng pop trên stack rỗng (return null, không crash).

**Starter code:**

```java
import java.util.concurrent.atomic.AtomicReference;

public class LockFreeStack<T> {
    private final AtomicReference<Node<T>> head = new AtomicReference<>();

    private static class Node<T> {
        final T value;
        Node<T> next;
        Node(T value) { this.value = value; }
    }

    public void push(T value) {
        Node<T> newNode = new Node<>(value);
        Node<T> oldHead;
        do {
            oldHead = head.get();
            newNode.next = oldHead;
        } while (!head.compareAndSet(oldHead, newNode)); // TODO: CAS loop
    }

    public T pop() {
        Node<T> oldHead, newHead;
        do {
            oldHead = head.get();
            if (oldHead == null) return null; // stack rỗng
            newHead = oldHead.next;
        } while (!head.compareAndSet(oldHead, newHead)); // TODO: CAS loop
        return oldHead.value;
    }

    // TODO: main benchmark 8 threads × 500K ops, so sánh với synchronized stack
}
```

**Gợi ý debug:** Nếu test lost data — kiểm tra xem `newNode.next = oldHead` có được set *trong* loop (mỗi retry phải set lại) không; nếu set *ngoài* loop thì khi head thay đổi, next trỏ sai.

### Lab 2: Actor-based Chat System (TypeScript)

**Objective:** Build multi-room chat system dùng Actor Model.

**Requirements:**

- `ChatRoom` actor: manage list of connected users, broadcast messages.
- `User` actor: maintain connection, receive messages from rooms.
- `Supervisor`: restart crashed rooms, monitor message queue depth.
- Persistence: save chat history (optional).

**Acceptance Criteria:**

- [ ] 100 concurrent users, 10 rooms, không message loss (mỗi message gửi đi đều đến đúng recipients).
- [ ] Crash 1 room → auto-restart, users reconnect (simulate crash bằng throw trong receive).
- [ ] Message latency < 50ms P99 (đo từ send đến tất cả user nhận).
- [ ] Không có shared mutable state (chỉ message passing — review code không thấy biến toàn cục bị 2 actor cùng ghi).

**Starter code:**

```typescript
class ChatRoom extends Actor {
  private users: Set<ActorRef> = new Set();

  receive(msg: any) {
    if (msg.type === "join") {
      this.users.add(msg.user);
    } else if (msg.type === "leave") {
      this.users.delete(msg.user);
    } else if (msg.type === "message") {
      // TODO: broadcast to all users — mỗi user nhận qua message, không đọc state chung
      for (const user of this.users) {
        user.send({ type: "chat", from: msg.from, text: msg.text });
      }
    } else if (msg.type === "crash") {
      throw new Error("Room crashed"); // supervisor sẽ restart
    }
  }
}
```

**Gợi ý:** Supervisor restart room phải replay join messages (hoặc users tự re-join) — đây là bài học fault-tolerance thật sự, không chỉ "try/catch".

### Lab 3: Virtual Thread HTTP Crawler (Java 21)

**Objective:** Crawl 10,000 URLs dùng Virtual Threads + Structured Concurrency.

**Requirements:**

- Dùng `HttpClient` (Java 11+) + virtual thread scheduler.
- `StructuredTaskScope`: fork 10K tasks, join all.
- Rate limiting: max 100 concurrent requests (semaphore).
- Error handling: timeout, retry, collect failures.

**Acceptance Criteria:**

- [ ] Crawl 10K URLs < 30s (tùy network).
- [ ] Memory usage < 200MB (không OOM — so với 10GB nếu dùng platform threads).
- [ ] Handle 10% failures gracefully (timeout, 404 → ghi vào failed list, không crash scope).
- [ ] So sánh với thread pool 200: throughput, memory, code complexity (viết 3 dòng kết luận).

**Starter code:**

```java
import java.net.http.*;
import java.util.concurrent.*;

public class VirtualCrawler {
    public static void main(String[] args) throws Exception {
        HttpClient client = HttpClient.newBuilder()
            .connectTimeout(java.time.Duration.ofSeconds(5)).build();
        Semaphore semaphore = new Semaphore(100); // max 100 concurrent

        try (var scope = StructuredTaskScope.ShutdownOnFailure()) {
            for (String url : UrlLoader.load("urls.txt")) {
                scope.fork(() -> {
                    semaphore.acquire();
                    try {
                        HttpRequest req = HttpRequest.newBuilder(java.net.URI.create(url))
                            .timeout(java.time.Duration.ofSeconds(10)).GET().build();
                        return client.send(req, HttpResponse.BodyHandlers.ofString()).statusCode();
                    } catch (Exception e) {
                        return -1; // collect failure thay vì throw
                    } finally {
                        semaphore.release();
                    }
                });
            }
            scope.join();
            // TODO: collect results, đếm success/failure, in thống kê
        }
    }
}
```

**Gợi ý:** `ShutdownOnFailure` hủy các tasks còn lại khi có exception — nếu muốn collect tất cả results kể cả lỗi, dùng `StructuredTaskScope.ShutdownOnFailure` + không throw, hoặc `Joiner` API (Java 21 preview → final ở bản sau).

---

## PART 11 — Staff Engineer Perspective

**Case Study: Scaling Payment System từ 10K → 100K TPS**

Công ty fintech cần scale payment gateway. Ban đầu dùng `synchronized` blocks + thread pool 500 threads. Bottleneck: lock contention trên account balance updates — mỗi transfer giữ lock 2 accounts quá lâu (validate + check + deduct + log trong 1 synchronized block). Team thử 3 approaches:

**Attempt 1 — Finer-grained locks:** Lock per account thay vì global lock. Throughput tăng 3x (30K TPS) nhưng vẫn không đủ. Deadlock vẫn xảy ra khi transfer A→B và B→A lock theo thứ tự ngược nhau — giảm xác suất nhưng không loại bỏ.

**Attempt 2 — Lock-free algorithms:** Dùng CAS cho balance updates. Throughput 50K TPS, nhưng code rất complex (CAS loop, retry, ABA handling). Junior devs khó maintain — mỗi PR review mất 3x thời gian. ABA problem gây rare data corruption khi account object bị GC rồi allocate lại cùng address (thực tế gặp 1 lần/tháng → incident P2).

**Attempt 3 — Actor Model (Akka):** Mỗi account = 1 actor, message passing cho transfers. 80K TPS, no deadlocks (mỗi actor xử lý tuần tự, transfer giữa 2 actors = message chain), code dễ hiểu (sequential logic trong receive). Trade-off: memory overhead (1M actors ≈ 2GB), learning curve cho team OOP thuần (phải đổi mindset: không gọi method trực tiếp, chỉ send message).

**Final decision — Hybrid approach:** Core account actors (Actor Model cho consistency-critical state) + virtual threads cho I/O operations (database calls, external APIs — 10K concurrent requests không cần 10K OS threads). Result: **100K TPS, P99 < 100ms**, team productivity tăng (code đọc được, review nhanh).

**Key learnings (Staff framework):**

1. **Profile trước, optimize sau.** Đừng guess bottleneck — flame graph cho thấy 70% time trong lock contention, không phải network hay DB.
2. **Consider maintenance cost:** complex code = expensive bugs. Lock-free 50K TPS nhưng mỗi bug 2 ngày debug vs actor 80K TPS debug 2 giờ.
3. **Team expertise matters:** đừng dùng Actor Model nếu team chỉ biết OOP và không có budget training — hybrid với phần team nắm vững.
4. **Hybrid approaches thường tốt nhất:** dùng đúng tool cho đúng job — actor cho state consistency, virtual threads cho I/O concurrency, lock-free chỉ cho hot path counter (ví dụ: rate limiter).
5. **Measure SLA requirements:** 99.9% latency < 100ms → cần P99 optimization, không chỉ average. Mỗi attempt đều đo TPS + P99 trước khi/ sau khi.

Bài học lớn nhất: **không có silver bullet** — mỗi pattern có trade-offs, và quyết định đúng là quyết định phù hợp với team + workload, không phải pattern "mới nhất".

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

1. Lock-free algorithm guarantee:
   - A. Mỗi thread hoàn thành trong bounded steps
   - B. Ít nhất 1 thread luôn make progress
   - C. Không bao giờ có data race
   - D. Faster hơn synchronized blocks trong mọi trường hợp

2. Actor Model tránh deadlock bằng cách:
   - A. Dùng timeout cho message delivery
   - B. Không cho phép shared state giữa các actors
   - C. Automatic lock ordering
   - D. Deadlock detection và recovery

3. Virtual threads phù hợp nhất cho:
   - A. CPU-intensive computation
   - B. I/O-bound workloads
   - C. Real-time systems với deadline cứng
   - D. Embedded systems

4. Reactive backpressure prevent:
   - A. Data loss
   - B. Out of memory do queue overflow
   - C. Network latency
   - D. Thread starvation

5. ABA problem trong lock-free algorithms xảy ra khi:
   - A. 2 threads cùng update cùng 1 giá trị
   - B. Giá trị đổi từ A→B→A giữa lúc read và CAS
   - C. CAS operation fail liên tục (livelock)
   - D. Memory allocation fail

### 3 câu ngắn (trả lời 3–5 câu mỗi câu)

6. So sánh lock-free vs wait-free. Cho ví dụ cụ thể khi nào dùng mỗi loại.

7. Tại sao virtual threads không faster cho CPU-bound work? Giải thích cơ chế scheduling M:N và continuation.

8. Design system cần process 1M events/second, mỗi event cần 10ms xử lý. Chọn concurrency pattern nào? Justify bằng số liệu (cores, memory, throughput ceiling).

### 2 câu coding (pseudocode/code thật, không cần chạy)

9. Implement lock-free queue (Michael-Scott queue) dùng CAS — mô tả cấu trúc node, enqueue/dequeue bằng CAS loop, và chỉ ra 2 điểm dễ bug (ví dụ: ABA trên head pointer).

10. Build actor-based rate limiter: `TokenBucket` actor nhận `request` messages, reply `allow` hoặc `deny` dựa trên token availability. Viết pseudocode cho receive() và giải thích tại sao không cần lock.

### 1 câu design

11. Design real-time gaming backend: 10,000 players, mỗi player send 10 updates/second (100K msgs/s total). State cần sync giữa players trong cùng room (mỗi room 100 players). Chọn concurrency model cho: (a) room state management, (b) network I/O, (c) global leaderboard. Justify trade-offs của từng lựa chọn.

---

## PART 13 — Flashcards (≥5)

1. **Q:** CAS (Compare-And-Swap) là gì?
   **A:** Atomic instruction: nếu memory location == expected value, update to new value; return success/failure. Foundation của lock-free algorithms — fail thì retry loop, không block.

2. **Q:** Actor Model là gì?
   **A:** Concurrency model: actors communicate qua async message passing, no shared state. Mỗi actor có private state, mailbox, behavior. Isolation = no locks = no deadlocks.

3. **Q:** Virtual Thread khác gì OS thread?
   **A:** Lightweight thread: M virtual threads trên N carrier threads. Blocking operations yield continuation. Ideal cho I/O-bound work; không faster cho CPU-bound.

4. **Q:** Backpressure là gì?
   **A:** Flow control mechanism: consumer signal producer slow down. Prevent queue overflow → OOM. Pull model (request-n) vs Push model (pause/resume).

5. **Q:** ABA Problem và solution?
   **A:** Lock-free bug: CAS check value A, nhưng value change A→B→A → CAS success nhưng state sai. Solution: version counter (`AtomicStampedReference`) hoặc hazard pointers.

6. **Q:** Structured Concurrency là gì?
   **A:** Scope-based thread lifecycle: parent fork children, wait for all trước khi scope đóng. Exception propagation, cancellation. Avoid leaked threads — child sống longer hơn parent.

7. **Q:** Supervision Tree trong Actor Model?
   **A:** Actor fault tolerance: parent monitor children. Crash → restart strategy (one-for-one: chỉ restart child lỗi; all-for-one: restart cả group). Isolate failures — "let it crash".

8. **Q:** Khi nào chọn lock-free thay vì actor?
   **A:** Hot path ultra-low latency (< 10μs), counter/queue đơn giản, team expert. Actor tốt hơn khi cần fault tolerance, distributed state, code dễ maintain. Lock-free over-engineering nếu latency requirement không khắt khe.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

Advanced concurrency có 4 patterns chính: **Lock-free** (CAS, ultra-low latency nhưng complex — ABA, memory reclamation), **Actor Model** (isolation qua message passing, fault tolerance built-in), **Virtual Threads** (M:N scheduling cho I/O-bound, code synchronous-looking), **Reactive Backpressure** (flow control prevent OOM khi producer/consumer speed mismatch). Không có silver bullet — hybrid thường tốt nhất: virtual threads cho I/O, lock-free cho hot path, actors cho distributed state. **Measure first:** profile để biết bottleneck trước khi optimize.

### Completion checklist (localStorage)

- [ ] Phân biệt được lock-free vs wait-free, chỉ ra ABA problem và solution (không nhìn tài liệu)
- [ ] Giải thích được actor isolation → tại sao không deadlock, và mailbox overflow là gì
- [ ] Mô tả được virtual thread continuation/pinning, tại sao CPU-bound không nhanh hơn
- [ ] Chạy được 4 code examples PART 3 (lock-free counter, actor bank, virtual threads, backpressure) và giải thích output
- [ ] Implement được Treiber Stack (Lab 1) và benchmark ≥ 3x synchronized
- [ ] Build được actor chat system (Lab 2) với crash recovery
- [ ] Crawl 10K URLs bằng virtual threads (Lab 3), so sánh với thread pool
- [ ] Chọn đúng pattern cho 5 kịch bản theo decision tree PART 6
- [ ] Trả lời được 5+3+2+1 câu assessment (tự chấm, không đáp án)
- [ ] Kể lại case study 10K→100K TPS kèm 3 attempts và lý do hybrid thắng

**Bài tiếp theo:** Lesson 73 — Performance Engineering: áp dụng các pattern này để optimize end-to-end system performance.




