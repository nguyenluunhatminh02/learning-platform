# Bài 36: Performance Profiling and Optimization — Đo trước, Tối ưu sau

## PART 1 - Learning Objectives

**Tên bài:** Performance Profiling and Optimization — từ bottleneck ẩn trong production đến quy trình đo lường, tối ưu và chứng minh bằng số liệu
**Module:** Performance (Stage 5) — Lesson 36
**Thời gian ước tính:** 120–150 phút (đọc 40p, chạy lab 60–80p, assessment 30p)

### Mục tiêu học tập

Sau bài này, học viên có thể:

1. **Phân biệt** latency, throughput, percentiles (p50/p95/p99) và giải thích tại sao *average* phản ánh sai trải nghiệm người dùng thật.
2. **Áp dụng** quy trình 5 bước: **Baseline → Measure → Profile → Optimize → Verify**, biết exit-criteria cho từng bước.
3. **Dùng đúng công cụ:** JFR (Java Flight Recorder), async-profiler, VisualVM, JMH (Java); clinic.js / 0x / `node --cpu-prof` / Node.js Performance API + `perf_hooks` (TypeScript/Node.js).
4. **Nhận diện 4 nhóm bottleneck kinh điển:** CPU-bound, memory/GC-bound, I/O-bound (DB/network), lock/concurrency contention.
5. **Chọn tối ưu theo hotspot (80/20)**, giải thích trade-off *complexity vs performance* thay vì tối ưu mù quáng.
6. **Viết benchmark đúng** và tránh 7 bẫy microbenchmark (dead code elimination, warmup, JIT, DCE, blackhole, đo sai đơn vị, không representative workload).

### Prerequisites

- **Lesson 35 — API Security: OWASP Top 10 for APIs** (đã xong bảo mật; giờ đảm bảo API an toàn *vẫn* nhanh)
- Java 17 cơ bản: thread, ExecutorService, Stream, generics
- TypeScript/Node.js: async/await, event loop, module
- Kiến thức HTTP/API, database & cache cơ bản từ các stage trước
- Bài 37 sẽ đi sâu: **Connection Pooling and Resource Management** — pooling là một trong các optimization cụ thể được nhắc trước ở bài này

### Liên hệ bài trước/sau

- **Bài 35 → 36:** sau khi API "an toàn", câu hỏi tiếp theo là API đó có *chịu được load* không. Lưu ý giao thoa: bật verbose profiling/logging quá mức có thể rò rỉ dữ liệu nhạy cảm (xem lại failure #9) — cân bằng sampling log với security.
- **36 → 37:** khi profile chỉ ra bottleneck nằm ở chờ kết nối DB, "tối ưu code" không giúp — việc cần làm là sizing pool đúng (Lesson 37). Bài này cung cấp *cách phát hiện* bottleneck đó.

---

## PART 2 - Problem First

### Kịch bản mở bài

Một e-commerce API:

```
GET /api/v1/products/{id}/recommendations
SLA cam kết: p99 < 200ms
```

Sau Black Friday, p99 nhảy lên **3.5s**, timeout rate **12%**. DevOps tăng gấp đôi CPU instance — thậm chí **tệ hơn** do GC pressure tăng theo số thread. Product manager muốn tắt tính năng; CTO muốn "tối ưu code ngay tuần này".

### Câu hỏi Socratic

> "Các bạn đã đo cái gì, trước khi quyết định thêm CPU?"

Phần lớn đội chưa có baseline, chưa biết bottleneck nằm ở đâu:

- N+1 query?
- Allocation lớn trong loop → GC pause?
- Lock trong in-memory cache (convoy effect)?
- JSON serialize payload to?
- Hay chỉ là GC log im lặng, không ai bật?

### Số liệu minh họa (tái lập được bằng code demo PART 3)

Phân rã 250ms của một request "điều bình thường":

| Thành phần | Thời gian | Ghi chú |
|---|---|---|
| Application code (tính toán, log) | 15 ms (6%) | Có thể optimize nhưng lợi ích nhỏ |
| Database — 3 query kiểu N+1 | 180 ms (72%) | **Hotspot thực sự** |
| JSON serialize + overhead | 40 ms (16%) | Thứ yếu |
| Network/framework | ~15 ms | Thường không optimize được |

Dưới load 200 RPS, lock contention đẩy p99 lên 3.5s. **Tối ưu 50% application code chỉ giảm ~3% tổng latency** — đây là bài học nền của toàn bộ bài học.

### Bảng triệu chứng → nghi vấn (khóa để chẩn đoán nhanh)

| Triệu chứng quan sát được | Nghi vấn chính | Công cụ kiểm chứng |
|---|---|---|
| CPU 100% nhưng RPS thấp | CPU-bound hoặc spin-wait/lock busy | CPU profile (flame graph), `top -H` |
| CPU thấp nhưng latency cao | I/O wait / lock block / GC pause | JFR events, thread dump, GC log |
| Heap tăng đều theo thời gian | Memory leak | `jstat`, heap dump, JFR allocation |
| p50 bình thường, p99 vọt | Tail latency: GC, queue, contention | Histogram percentile, JFR GC/lock events |
| Thread count tăng, throughput không đổi | Thread pool oversubscription → context switch | `jcmd Thread.print`, metrics pool |
| RPS tốt khi test đơn, tệ khi có load | Contention/convoy (Amdahl) | Load test + profile đồng thời |

### Câu hỏi mở

**Vì sao tăng 2× CPU lại làm chậm hơn?**

Gợi ý (chi tiết ở PART 4/8): thêm instance = thêm thread = nhiều thread tranh cùng một lock (mỗi thread trả phí context switch + cache invalidation), allocation rate tăng → GC nhiều hơn; root cause (N+1, lock scope) không được giải quyết nên mỗi request vẫn mất 250ms, chỉ có thêm "đám đông" chờ nhau.

---

## PART 3 - Runnable Code First

### Code A — Java 17: tái lập bottleneck + đo percentile

**File:** `PerfBench.java` (một file, không cần build tool)

```java
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.LongAdder;

/**
 * Mô phỏng recommendations endpoint với 3 bottleneck kinh điển:
 *  1) synchronized TOÀN BỘ cache -> lock contention
 *  2) "DB" N+1 mô phỏng bằng sleep 5ms/query (3 query/lần miss)
 *  3) Allocation churn: StringBuilder + chuỗi to trong mỗi request
 * Đo p50/p95/p99 bằng mảng sort (đủ cho demo; production dùng histogram).
 */
public class PerfBench {

    // "Database" 1000 sản phẩm
    static final Map<Integer, String> DB = new HashMap<>();
    static { for (int i = 0; i < 1000; i++) DB.put(i, "product-" + i); }

    // BUG 1: HashMap + synchronized toàn bộ -> mọi request phải xếp hàng
    static final Map<Integer, String> CACHE = new HashMap<>();

    static String getCached(int id) throws InterruptedException {
        synchronized (CACHE) {                 // <- hotspot contention
            String v = CACHE.get(id);
            if (v == null) {
                Thread.sleep(5);               // query 1: product
                v = DB.get(id);
                Thread.sleep(5);               // query 2: category (N+1)
                Thread.sleep(5);               // query 3: price     (N+1)
                CACHE.put(id, v);
            }
            return v;
        }
    }

    static long handle(int id) throws Exception {
        long t0 = System.nanoTime();
        String p = getCached(id);
        // BUG 3: allocation mỗi request (mô phỏng build payload to)
        StringBuilder sb = new StringBuilder(8192);
        for (int i = 0; i < 500; i++) {
            sb.append(p).append(':').append(i).append(',');
        }
        String json = "{\"product\":\"" + p + "\",\"recs\":[" + sb + "]}";
        if (json.length() < 0) throw new IllegalStateException(); // tránh DCE
        long t1 = System.nanoTime();
        return (t1 - t0) / 1_000_000; // ms
    }

    public static void main(String[] args) throws Exception {
        final int REQUESTS = 10_000, THREADS = 8, WARMUP = 2_000;

        // ---- Warmup: JIT compile + nạp cache (bỏ kết quả) ----
        ExecutorService warm = Executors.newFixedThreadPool(4);
        for (int i = 0; i < WARMUP; i++) { final int id = i % 1000; warm.submit(() -> handle(id)); }
        warm.shutdown(); warm.awaitTermination(30, TimeUnit.SECONDS);

        // ---- Đo chính ----
        ExecutorService pool = Executors.newFixedThreadPool(THREADS);
        long[] lat = new long[REQUESTS];
        CountDownLatch latch = new CountDownLatch(REQUESTS);
        long tStart = System.nanoTime();
        for (int i = 0; i < REQUESTS; i++) {
            final int id = i % 1000, idx = i;
            pool.submit(() -> {
                try { lat[idx] = handle(id); }
                catch (Exception e) { lat[idx] = -1; }
                finally { latch.countDown(); }
            });
        }
        latch.await();
        long elapsedMs = (System.nanoTime() - tStart) / 1_000_000;
        pool.shutdown();

        long[] sorted = lat.clone();
        Arrays.sort(sorted);
        double rps = REQUESTS * 1000.0 / elapsedMs;
        System.out.println("=== BASELINE (máy của bạn — số cụ thể phụ thuộc hardware) ===");
        System.out.printf("requests=%d threads=%d elapsed=%dms RPS=%.0f%n",
                REQUESTS, THREADS, elapsedMs, rps);
        System.out.printf("p50 = %d ms | p95 = %d ms | p99 = %d ms%n",
                sorted[(int) (REQUESTS * 0.50)],
                sorted[(int) (REQUESTS * 0.95)],
                sorted[(int) (REQUESTS * 0.99)]);
    }
}
```

**Cách chạy (3 dòng lệnh):**

```bash
javac PerfBench.java
java PerfBench
# chạy lại 2–3 lần, lấy trung vị của các lần chạy làm baseline của BẠN
```

**Expected output mẫu** (máy 8 vCPU — *số cụ thể phụ thuộc máy, chạy lại để lấy baseline của bạn*):

```
=== BASELINE (máy của bạn — số cụ thể phụ thuộc hardware) ===
requests=10000 threads=8 elapsed=3120ms RPS=3206
p50 = 40 ms | p95 = 420 ms | p99 = 812 ms
```

**Giải thích từng bước:**

1. **Warmup** — JIT (C1/C2) chưa biên dịch xong thì số đo đầu tiên sai lệch lớn; bỏ 2000 request đầu.
2. **Các thread cùng tranh `synchronized (CACHE)`** — sau khi cache ấm, hit chỉ mất vài µs *nhưng vẫn phải xếp hàng sau nhau*; request miss giữ lock 15ms (3×sleep) làm các thread khác đứng chờ → đuôi phân bố (p99) phình to.
3. **Mảng sort để lấy percentile** — p99 = giá trị tại vị trí 99% của mẫu đã sắp xếp; đây là cách đơn giản, chính xác với mẫu nhỏ (production dùng HdrHistogram để không sort toàn bộ).
4. **`json.length() < 0`** — "blackhole" chống compiler loại bỏ dead code (mô phỏng kỹ thuật JMH Blackhole).

**Cách kiểm tra:** chạy `jstack <pid>` trong lúc benchmark — bạn sẽ thấy nhiều thread `BLOCKED` tại `PerfBench.getCached` (bằng chứng lock contention). Đây là baseline để so với PART 10 (sửa xong p99 phải giảm ≥ 50%).

---

### Code B — TypeScript/Node.js: event loop + profiler

**File:** `app.ts` (chạy bằng `tsx` hoặc `node --experimental-strip-types`)

```typescript
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

// ===== 1) Đo event-loop delay (histogram) =====
const elDelay = monitorEventLoopDelay({ resolution: 10 }); // ms
elDelay.enable();

// ===== 2) "DB" mô phỏng =====
const fakeDb = (ms: number) =>
  new Promise<number>((r) => setTimeout(() => r(ms), ms));

// ===== 3) BUG: CPU-bound chạy sync trong handler =====
function heavySync(iterations: number): number {
  let sum = 0;
  for (let i = 0; i < iterations; i++) {
    // JSON.parse lặp — mô phỏng "xử lý payload to" sai cách
    const o = JSON.parse('{"a":1,"b":"x","c":[1,2,3,4,5]}');
    sum += o.a + o.c.length;
  }
  return sum;
}

// ===== 4) BUG: await tuần tự thay vì song song =====
async function sequentialIo(): Promise<number> {
  const a = await fakeDb(20); // chờ 20ms
  const b = await fakeDb(20); // rồi mới chờ 20ms nữa = 40ms
  return a + b;
}

async function handle(id: number): Promise<number> {
  const t0 = performance.now();
  heavySync(150_000);            // <- block event loop ~50-150ms
  await sequentialIo();          // <- 40ms thay vì 20ms
  return performance.now() - t0;
}

// ===== 5) Driver: 200 request "đồng thời" =====
async function main() {
  const N = 200;
  const lat: number[] = [];
  const t0 = performance.now();
  // Promise.all không giúp gì khi handler sync-block event loop:
  // các handler chạy lần lượt trên 1 thread
  await Promise.all(
    Array.from({ length: N }, (_, i) =>
      handle(i).then((ms) => lat.push(ms))
    )
  );
  const wall = performance.now() - t0;

  lat.sort((a, b) => a - b);
  const p = (q: number) => lat[Math.min(N - 1, Math.floor(N * q))];

  console.log(`=== BASELINE (số phụ thuộc máy) ===`);
  console.log(`wall=${wall.toFixed(0)}ms  effective RPS=${((N / wall) * 1000).toFixed(1)}`);
  console.log(`handler p50=${p(0.5).toFixed(1)}ms p95=${p(0.95).toFixed(1)}ms p99=${p(0.99).toFixed(1)}ms`);
  console.log(`event-loop delay p99=${(elDelay.percentile(99) / 1e6).toFixed(1)}ms  max=${(elDelay.max / 1e6).toFixed(1)}ms`);
  elDelay.disable();
}

main();
```

**Cách chạy + profiler:**

```bash
# Cách 1: đo trước
npx tsx app.ts

# Cách 2: CPU profile -> flame graph
node --cpu-prof --cpu-prof-dir=./profiles app.ts
# mở https://www.speedscope.app/ -> Import profile .cpuprofile

# Cách 3 (tương đương async-profiler bên Java): clinic.js / 0x
npx 0x -- node app.ts
```

**Expected output mẫu** (trên máy 8 vCPU — *chạy lại để lấy số của bạn*):

```
=== BASELINE (số phụ thuộc máy) ===
wall=11840ms  effective RPS=16.9
handler p50=58.2ms p95=95.4ms p99=98.7ms
event-loop delay p99=86.0ms max=97.0ms
```

**Đọc flame graph:** trục hoa = % time, trục dọc = depth stack, **width của frame ∝ % time CPU tiêu thụ ở frame đó (cả frames con)**. "Ngọn lửa nóng" (rộng nhất, thường ở đáy) = hotspot. Màu ngẫu nhiên theo palette, *không* nghĩa là nóng/lạnh — đừng hiểu sai.

**Cách kiểm tra trước/sau:** đổi `sequentialIo()` → `Promise.all([fakeDb(20), fakeDb(20)])`, giảm `heavySync` hoặc chuyển sang `worker_threads`, chạy lại 2 lần:

- trước: `handler p50≈58ms`, event-loop delay p99 ≈ 86ms
- sau: `handler p50≈20–30ms`, event-loop delay p99 giảm mạnh (từ chục ms xuống vài ms)

Số cụ thể phụ thuộc máy — điều quan trọng là **cùng load, cùng máy, before/after**.

---

## PART 4 - First Principles Explanation

### Bản chất

```
Performance = f(thuật toán, I/O, contention, hardware, runtime/JIT)
Profiling   = quan sát HÀNH VI THẬT thay vì đoán
```

Câu châm ngôn nền: **"You can't optimize what you don measure."** (Knuth: *"Premature optimization is the root of all evil"* — tối ưu trước khi biết bottleneck là tối ưu *vô nghĩa*, thậm chí hại do tăng complexity mà không tăng tốc).

### Internals — JVM

- **JIT compilation:** bytecode → máy code. C1 (client compiler, biên dịch nhanh, opti nhẹ) → C2 (server compiler, opti mạnh trên code "nóng"). **OSR (On-Stack Replacement)** cho phép thay code đang chạy giữa chừng. **Deopt** khi giả định sai (ví dụ: inline cache bể do class loading).
- **Warmup:** code chạy bằng interpreter trước khi JIT đủ mượt → benchmark không warmup đo phần lớn thời gian *biên dịch*, không phải *chạy*. Escape analysis: object không "thoát" khỏi method có thể bị scalar replacement → code benchmark giả có thể bị JIT *biến mất hoàn toàn* (dead code elimination).
- **JFR (Java Flight Recorder):** built-in, bật bằng `-XX:StartFlightRecording`, dùng **sampling event** (CPU, lock, allocation, GC) với overhead thấp — mô tả của Oracle JFR docs nêu đây là cơ chế continuous profiling chi phí thấp, phù hợp production (đọc `jdk.JavaMonitorEnter`, `jdk.ObjectAllocationSample`, `jdk.GCPhasePause`). *Số liệu overhead cụ thể nên kiểm chứng trên workload của bạn; mục đích là "thấp enough để bật thường xuyên", không phải 0.*
- **async-profiler:** dùng `perf_events` (Linux) / `AsyncGetCallTrace` để lấy stack → flame graph; hỗ trợ lock & allocation profiling chi tiết hơn JFR cho điều tra sâu trên staging.

### Internals — Node.js

- **Event loop 1 thread** với các phase: `timers → pending callbacks → idle/prepare → poll → check (setImmediate) → close callbacks`. Bất kỳ code **sync CPU** nào chạy trong handler đều **khóa toàn bộ I/O** của process — đó là vì sao `fs.readFileSync` trong request handler là anti-pattern.
- **libuv threadpool** (mặc định **4 thread**) cho `fs`, `dns`, crypto — dùng hết thì các thao tác đó queue (biểu hiện: RPS thấp dù CPU idle).
- **V8:** inline caches, hidden classes; đổi shape object liên tục → deopt. GC generational: **Scavenger** (young gen, ngắn, thường) + **Mark-Compact/Mark-Sweep** (old gen). `--max-old-space-size` đổi giới hạn heap — *symptom fix*, không thay cho giảm allocation.
- Node cũng có JIT (TurboFan) — cùng bài toán warmup với JVM.

### Data flow & lifecycle một request

```
network → LB → framework/middleware → handler → [DB driver / pool] →
→ serialize JSON → network
```

Mỗi khâu đều có thể là hotspot. **Amdahl's Law:** speedup tối đa = 1 / (1 − p + p/s) với p = phần thời gian code target, s = speedup. Tối ưu 20% code chạy 80% thời gian, s→∞ → max speedup = **5×**. Tối ưu 5% code chạy 5% thời gian → max ≈ 1.026× — gần như vô nghĩa.

**Little's Law:** L = λ × W (độ sâu queue = throughput × latency). 200 RPS × 250ms → **~50 request đang "nằm" trong hệ thống cùng lúc**; dưới load nếu mỗi request giữ resource 15ms×8 thread, queue phình → latency bao gồm *thời gian chờ*, không chỉ thời gian xử lý. Đây là lý do p99 vọt khi vượt capacity.

### Giả định (phải giữ khi đo)

1. Đo trên **cùng hardware, cùng load profile** trước/sau.
2. Benchmark phải **representative** workload thật (tỷ lệ hit/miss cache, kích thước payload) — benchmark khác production = kết luận vô giá trị.
3. Môi trường đo phải yên tĩnh (không vừa chạy CI vừa benchmark); ghi rõ số lần chạy, độ lệch chuẩn.

---

## PART 5 - Deep Technical Exploration

### Architecture của profiling pipeline

```
Production   → JFR continuous (overhead thấp, luôn bật) + metrics (Micrometer/Prometheus)
Staging      → async-profiler flame graph, load test có chủ đích (khi nghi vấn sâu)
Local        → JMH microbenchmark cho micro-optimization cô lập
Verify       → A/B, canary %, trước/sau cùng điều kiện + regression test
```

Nguyên tắc phân tầng: **điều tra sâu trên production = rủi ro; đo liên tục = bắt xu hướng**. Không nhảy thẳng tới "mở profiler mạnh nhất trên prod".

### Sampling vs instrumentation

| | Sampling (CPU profiler) | Instrumentation (tracing/span) |
|---|---|---|
| Cơ chế | Đọc stack định kỳ (vd. 1–100Hz) | Ghi điểm bắt/kết thúc mỗi thao tác |
| Overhead | Thấp, độ chính xác ~ xác suất | Cao hơn, nhưng có span thời gian chính xác từng bước |
| Dùng khi nào | "Code nào tiêu tốn CPU?" | "Request mất thời gian ở đâu trong chuỗi service?" |

**Histogram/sketch cho percentile:** p99 **không** tính được bằng cách lấy p99 của từng bucket rồi trung bình — percentile không tuyến tính. HdrHistogram lưu count theo bucket độ phân giải log, cho phép merge nhiều instance (đa node) và truy vấn chính xác. Đó là lý do dashboard production dùng histogram thay vì `avg()`.

**Flame graph:** stack trace được gộp (merge các đường trùng), width ∝ tổng thời gian; đọc từ đáy (entry) lên, tìm frame *rộng nhất* ở mỗi nhánh.

### Concurrency

- **Lock contention:** đo bằng JFR `jdk.JavaMonitorEnter` (thời gian blocked). Triệu chứng convoy: nhiều thread xếp hàng cho 1 lock → throughput bị giới hạn bởi *thời gian giữ lock*, không bởi CPU.
- **Deadlock/livelock:** `jcmd <pid> Thread.print` / `jstack` — tìm vòng chờ (thread A lock X chờ Y, B lock Y chờ X).
- **Thread pool saturation:** pool đầy → queue tăng → latency = wait + service time (Little's Law). Giới hạn queue là backpressure — chủ đích, chi tiết bài 37.

### Failure handling khi profiling (observer effect)

- Profiler làm chậm code đang đo — số liệu có sai số; luôn chạy profile trên môi trường gần production và chấp nhận sai số, không so sánh absolute giữa "có profile" và "không profile".
- Bật allocation profiling quá sâu trên prod → overhead lớn, thậm chí OOM.
- **Không chạy profiler không giới hạn trên production** — đặt thời lượng (vd. 60s), sampling rate, alert khi overhead vượt ngưỡng.

### Scalability

- **Vertical (scale up) vs horizontal (scale out):** code không song song được → Amdahl chặn; nhưng code có contention thì thêm node *cũng* không cứu nếu bottleneck là DB chung.
- Lever tối ưu đúng thứ tự: **giảm work (bỏ N+1, bỏ compute thừa) → cache → async/queue offload → scale**.
- **Tail latency amplification:** service tổng gọi 10 downstream, mỗi downstream p99 = 1% chậm → xác suất ít nhất 1 trong 10 chậm ≈ 1 − 0.99¹⁰ ≈ **9.6%** — p99 của service cha bị chi bởi service chậm nhất. Đây là lý do "mỗi service đạt SLA riêng" vẫn khiến hệ thống tổng trễ.

---

## PART 6 - Visual Explanation

### Sơ đồ 1 — Quy trình 5 bước (flowchart)

```mermaid
flowchart LR
    A[Baseline<br/>chạy benchmark<br/>trước khi đổi gì] --> B[Measure<br/>percentile + metrics<br/>tìm triệu chứng]
    B --> C[Profile<br/>flame graph / JFR<br/>xác định hotspot]
    C --> D[Optimize<br/>SỬA ĐÚNG HOTSPOT<br/>80/20]
    D --> E[Verify<br/>before/after cùng điều kiện<br/>+ regression test]
    E -->{Đạt mục tiêu SLO?}
    E -->|Chưa| B
    E -->|Có| F[Merge + canary<br/>giữ benchmark làm regression gate]
```

**Giải thích:** Đây là vòng lặp, không phải đường thẳng — sau mỗi thay đổi phải quay lại *Measure* vì bottleneck có thể đã *di chuyển* (ví dụ: hết lock contention → giờ DB là hotspot). **Exit criteria từng bước:** Baseline exit khi có số p50/p95/p99 ổn định qua ≥3 lần chạy; Measure exit khi có giả thuyết có kiểm chứng (không phải "cảm thấy"); Profile exit khi chỉ ra được frame/endpoint chịu ≥20% thời gian; Optimize exit khi có diff code + benchmark plan; Verify exit khi before/after chênh lệch vượt noise (so chạy xen kẽ A/B/A/B). **Không nhảy cóc:** sửa code không có flame graph = tối ưu theo cảm tính (PART 8, failure #1).

### Sơ đồ 2 — Request đi qua các lớp (sequenceDiagram)

```mermaid
sequenceDiagram
    participant C as Client
    participant L as Load Balancer
    participant A as App Server (Java/Node)
    participant P as Connection Pool
    participant D as Database

    C->>L: GET /recommendations (t0)
    L->>A: forward (t0+2ms)
    Note over A: middleware/validate: 5ms
    A->>P: getConnection (t0+7ms)
    Note over P: WAIT pool nếu hết connection<br/>ĐÂY hay là hotspot (bài 37)
    P->>A: conn (t0+7ms nếu còn idle)
    A->>D: query 1 (t0+8ms)
    D-->>A: 60ms
    A->>D: query 2 N+1 (t0+68ms)
    D-->>A: 60ms
    A->>D: query 3 N+1 (t0+128ms)
    D-->>A: 60ms
    Note over A: serialize JSON: 20ms (t0+188ms)
    A-->>L: 200 (t0+208ms)
    L-->>C: 200 (t0+210ms)
```

**Giải thích:** Vạch thời gian cho thấy **3 lần round-trip DB chiếm ~180/210ms (~86%)** — đây là N+1, sửa bằng gộp query hoặc join sẽ cắt gần như toàn bộ độ trễ mà không đụng tới dòng code "tính toán". Chú ý ô "WAIT pool": nếu pool hết connection, thời gian chờ *không nằm ở DB* mà nằm ở hàng đợi pool — dễ chẩn đoán nhầm thành "DB chậm". Đây chính là cầu nối sang Lesson 37. Mỗi vạch thời gian tương ứng một span trong distributed tracing; gộp các span lại ta được pie chart ở sơ đồ 3.

### Sơ đồ 3 — Breakdown thời gian request (pie)

```mermaid
pie title Breakdown 250ms request (ví dụ minh họa)
    "DB (N+1, 3 query)" : 180
    "JSON serialize" : 40
    "Network + framework" : 15
    "App code" : 15
```

**Giải thích:** DB chiếm 72% — **tối ưu 50% app code chỉ cắt ~7.5ms/250ms ≈ 3%**. Đây là trực giác 80/20 bằng hình ảnh: chọn sai mục tiêu thì mọi nỗ lực đều vô ích. Pie chart lấy từ *cùng* dữ liệu measurement (phân rã span), không phải ước lượng cảm tính — nếu chưa có span, hãy đo bằng cách băm stopwatch quanh từng phase (code PART 3). Số trong sơ đồ là **ví dụ minh họa**, tương ứng kịch bản PART 2, không phải trích từ nguồn bên ngoài.

### Sơ đồ 4 — Node.js event loop + libuv threadpool

```mermaid
stateDiagram-v2
    [*] --> Timers: setTimeout/setInterval
    Timers --> Pending: timers đã hết hạn
    Pending --> Poll: pending callback done
    Poll --> Check: poll timeout / IO ready
    Check --> Timers: setImmediate callback xong
    Poll --> Close: close handlers
    Close --> [*]

    state "libuv threadpool (4 thread)\nfs / dns / crypto" as TP
    Poll --> TP: fs.readFile
    TP --> Poll: callback
```

**Giải thích:** Timers → Pending → Poll → Check là các phase event loop; code JavaScript *luôn* chạy tuần tự giữa các phase trên **một** thread. Việc `heavySync()` chạy trong phase nào đó sẽ **hoãn toàn bộ phase sau** — đó là lý do event-loop delay nhảy spike (số đo bằng `monitorEventLoopDelay`). Khối màu "libuv threadpool" tách biệt: I/O nặng chạy ở đó, nhưng callback của nó *vẫn* quay lại event loop chính. Khi threadpool hết slot (4/4), `fs` queue lại → RPS thấp dù event loop "idle 70%" (đúng câu ở Assessment). Hiểu sơ đồ này giải thích tại sao `worker_threads` là lever đúng cho CPU-heavy: nó đưa code sang thread khác, trả lại event loop cho I/O.

### HTML-CSS — Heatmap triệu chứng & flame graph minh họa

```html
<div class="heatmap">
  <table>
    <tr><th></th><th>CPU thấp</th><th>CPU cao</th></tr>
    <tr><td>Latency cao</td>
        <td class="cell warn">I/O / lock / GC pause</td>
        <td class="cell bad">CPU-bound / spin / allocation storm</td></tr>
    <tr><td>Latency ổn</td>
        <td class="cell ok">Hệ thống khỏe — xem tail p99</td>
        <td class="cell warn">Đang dư sức, nhưng coi chừng throttle</td></tr>
  </table>
</div>

<div class="flame">
  <div class="frame" style="width:100%">handler() 100%</div>
  <div class="row">
    <div class="frame" style="width:72%">queryN+1 72%</div>
    <div class="frame" style="width:16%">serialize 16%</div>
    <div class="frame" style="width:12%">logic 12%</div>
  </div>
</div>
```

```css
.heatmap td.cell { padding: 10px; text-align: center; font-weight: 600; }
.cell.ok { background: #d1fae5; color: #065f46; }
.cell.warn { background: #fef3c7; color: #92400e; }
.cell.bad { background: #fee2e2; color: #991b1b; }
.flame .frame { display: inline-block; padding: 6px; margin: 2px;
  background: linear-gradient(90deg, #f97316, #ef4444); color: #fff;
  border-radius: 3px; font-size: 13px; }
.flame .row { display: flex; }
.flame .row .frame { border-radius: 0 0 4px 4px; }
```

**Cách đọc flame graph minh họa:** *width* = % time (frame 72% rộng nhất → hotspot); *depth* = chiều sâu stack (cùng hàng = anh em gọi nhau); *màu* = palette ngẫu nhiên, **không** biểu thị hot/cold; hover (khi dùng công cụ thật) sẽ hiện stack đầy đủ. Heatmap bên trên là bảng tra nhanh 2×2 cho buổi triage đầu tiên: đối chiếu *hai* tín hiệu (CPU, latency) để thu hẹp từ 4 nhóm bottleneck xuống 1–2 nghi vấn cần đo tiếp.

---

## PART 7 - Real-World Engineering

### Tình huống chính — Payment gateway (production scenario)

**Bối cảnh:** gateway xử lý `capture` ~120ms ở điều kiện bình thường. Dưới load **500 TPS**, p99 vượt **2s** → timeout bank webhook bị phát lại trùng lặp (idempotency stress — liên kết bài 35: mọi webhook phải idempotent; ở đây timing làm bài toán worse).

**Quy trình điều tra (đúng 5 bước):**

1. **Baseline:** dashboard p50/p95/p99 trước sự cố — p50 140ms ổn định, p99 2.1s. (Chỉ tối ưu khi metric vượt SLO — đây là trigger hợp lệ.)
2. **Measure:** phân rã span cho thấy: 40% thời gian CPU ở `ObjectMapper.serialize` payload lớn; 35% thời gian *chờ* connection (pool cạn — Lesson 37); GC log cho pause ~200ms do allocation rate cao từ việc **log object đầy đủ mỗi request**.
3. **Profile:** JFR continuous 60s trên staging với load 500 TPS → event `jdk.ObjectAllocationSample` trỏ vào logging framework; flame graph async-profiler xác nhận hot frame ở serializer (payload ~200KB).
4. **Optimize (theo thứ tự benefit/cost):**
   - Giảm allocation: log primitive/field chọn lọc thay object full, reuse buffer;
   - Sửa serialization: exclude field không cần (metadata nội bộ) → payload nhỏ lại;
   - (Pool sizing xử lý ở lesson 37 — ở đây chỉ *đo* được bottleneck chờ pool.)
5. **Verify:** A/B 5% traffic 24h, so sánh p99 + timeout rate; có rollback plan (feature flag tắt thay đổi mới).

**Kết quả minh họa** (ví dụ minh họa, số liệu mô phỏng để tái lập bằng benchmark trong bài, không trích từ nguồn bên ngoài): p99 từ **2.1s → 280ms**, timeout rate 12% → dưới 1%.

### Tình huống phụ — E-commerce search

Endpoint search chậm: flame graph chỉ ra hotspot ở **ORM hydrate** (tạo object từ rows), JFR SQL event cho thấy 1 query chính + 7 query con (N+1) và missing index ở bảng `category`. Fix: `JOIN` + fetch plan, thêm index → query 180ms → 25ms. Bài học: *một* flame graph + *một* list SQL event thường đủ để đóng incident; không cần "tối ưu algorithm" gì cả.

### Bài học production

- **SLO-driven optimization:** không có SLO vượt ngưỡng = không có lý do optimize (trừ khi có bằng chứng chi phí instance tăng).
- **Canary 5% + rollback plan** cho mọi thay đổi performance.
- Gắn optimization với **business metric** (conversion, timeout rate, abandonment) — không chỉ "số đẹp trong dashboard kỹ thuật".
- Ghi lại bài toán vào RFC/post-mortem: baseline, bằng chứng, thay đổi, dự kiến impact, rủi ro, kế hoạch verify (xem Assessment phần tổng hợp).

---

## PART 8 - Failure Scenarios

### 1) Tối ưu theo cảm tính thay vì đo (premature optimization)

- **Triệu chứng:** PR "tối ưu" không kèm số before/after; không ai giải thích bottleneck ở đâu; sau đó p99 không đổi hoặc worse.
- **Cách phát hiện:** thiếu baseline + thiếu flame graph trong PR description.
- **Xử lý:** bắt buộc quy trình 5 bước; ghi nhận Knuth: *premature optimization is the root of all evil* — không phải vì tối ưu sai, mà vì **tốn cơ hội** làm việc đúng.

### 2) Microbenchmark sai (7 bẫy)

- **Triệu chứng:** "tối ưu nhanh hơn 10×" nhưng production không đổi; benchmark đảo chiều sau vài lần chạy.
- **Nguyên nhân:** dead code bị DCE (result không dùng → JIT xóa cả vòng lặp); thiếu warmup (đo cả JIT); đo cả allocation/GC bên cạnh code target; sai đơn vị (µs ghi nhầm ms); không representative workload; so sánh different JVM flags/machine; không dùng blackhole.
- **Cách phát hiện:** chạy benchmark 2 lần cho kết quả lệch lớn; code benchmark không có warmup/iteration.
- **Xử lý:** **JMH** (`@Benchmark`, `@Warmup`, `@Fork`, `Blackhole`); ít nhất 3 fork × nhiều iteration; so sánh xen kẽ A/B/A/B.

### 3) GC-bound / memory leak

- **Triệu chứng:** heap tăng đều; p99 có "spikes" đều đặn (GC pause); throughput giảm dần theo uptime.
- **Nguyên nhân:** allocation rate cao (object churn mỗi request); leak qua ThreadLocal, ClassLoader, cache không expire, listener không remove.
- **Cách phát hiện:** `jstat -gc <pid> 1s`; GC log (`-Xlog:gc*:file=gc.log`); JFR `jdk.GCPhasePause` / allocation sample; heap dump + Eclipse MAT.
- **Xử lý:** giảm allocation trước (reuse, primitive, object pooling khi đã chứng minh bằng đo); **rồi mới** tuning GC (G1 → ZGC khi latency requirement khắt khe). Đảo ngược thứ tự = che symptom.

### 4) Lock contention / deadlock

- **Triệu chứng:** CPU cao nhưng RPS thấp; nhiều thread BLOCKED (chính là Code A).
- **Cách phát hiện:** JFR `jdk.JavaMonitorEnter` (sort theo blocked time); `jstack` / `jcmd <pid> Thread.print` tìm vòng chờ.
- **Xử lý:** thu hẹp scope lock; `ConcurrentHashMap` + `computeIfAbsent`; ReadWriteLock cho đọc nhiều/ghi ít; **không bao giờ** giữ lock qua network/DB call.

### 5) Event-loop block (Node.js)

- **Triệu chứng:** RPS thấp, timeout dồn dập, healthcheck chậm trong khi CPU process thấp (1 thread đang bận).
- **Cách phát hiện:** `monitorEventLoopDelay` p99 spike; `node --cpu-prof` / `0x` flame graph; `fs.readFileSync` lặp trong handler.
- **Xử lý:** async I/O; CPU-heavy → `worker_threads` hoặc tách sang queue/service riêng; chunked processing cho payload lớn.

### 6) Resource exhaustion

- **Triệu chứng:** lỗi "too many connections", "pool exhausted", `EMFILE`; latency phình đều (queue).
- **Cách phát hiện:** metrics active/idle của pool; `ss -s`, `lsof -p <pid> | wc -l`; số thread `jcmd <pid> Thread.print | grep -c "nid"`.
- **Xử lý:** sizing đúng (Little's Law: workers ≈ λ × W), **backpressure** (queue có giới hạn + reject lịch sự) thay vì queue vô hạn (memory leak mới). Chi tiết: Lesson 37.

### 7) Network/timeout & retry storm

- **Triệu chứng:** 1 upstream chậm → hàng loạt client retry → tải ×N (retry amplification) → sập cả upstream đang khỏe.
- **Cách phát hiện:** distributed tracing (độ lệch giữa spans), đếm retry metric; timeout sai kiểu (connect timeout = read timeout).
- **Xử lý:** retry budget, exponential backoff + **jitter**, circuit breaker, tách timeout theo từng giai đoạn. (Dẫn sang lesson observability nếu chương trình có.)

### 8) Data consistency side-effect của optimization

- **Triệu chứng:** sau khi tăng cache size / bật cache mới, p99 đẹp hơn nhưng thỉnh thoảng trả dữ liệu sai (stale 5 phút).
- **Cách phát hiện:** kiểm thử A/B dữ liệu, soi log invalidation; thiếu test regression cho tính đúng đắn.
- **Xử lý:** TTL + invalidation strategy rõ ràng; **verify phải gồm cả correctness, không chỉ latency** (đây là câu Situation #2 ở Assessment).

### 9) Security × performance giao thoa

- **Triệu chứng:** log full object mỗi request (để "tối ưu debug") → log flooding làm chậm I/O + rò rỉ dữ liệu nhạy cảm (quan ngại bài 35 — OWASP: sensitive data in logs).
- **Cách phát hiện:** log volume metric, audit log nội dung.
- **Xử lý:** sampling log (vd. 1% + 100% khi error), log field allowlist, không log secret/token/payload đầy đủ; cân bằng giữa khả năng điều tra và rủi ro bảo mật.

---

## PART 9 - Engineering Trade-offs

### Bảng chính

| # | Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|---|
| 1a | Log/stopwatch thủ công | Đơn giản, không dependency | Sai số, không liên tục, khó so sánh, dễ quên gỡ code | Thấp | Không cải thiện | Rất thấp | Khảo sát nhanh 1 endpoint khi chưa có gì |
| 1b | APM metrics (Micrometer/Prometheus) | Time-series, alert theo SLO, dashboard chung | Chỉ cho "bao lâu", không cho "ở đâu" (không có stack) | Trung bình | Neutral | Medium (lưu trữ series) | Luôn phải có — nền tảng quyết định KHI NÀO optimize |
| 1c | Continuous profiling (JFR/Pyroscope) | Cho biết *frame nào* nóng, lưu lịch sử, so sánh theo release | Cần lưu trữ profile, đọc flame graph đòi hỏi kỹ năng | Trung bìnhcao | Neutral (JFR overhead thấp, đo trên máy) | Medium | Luôn bật JFR; thêm Pyroscope khi nhiều service cần so sánh chéo |
| 2a | Sampling profiler (async-profiler, `--cpu-prof`) | Overhead thấp, hotspot CPU rõ ràng | Không cho span thời gian I/O chính xác; observer effect | Trung bình | Neutral | Thấp | Trả lời "CPU mất ở đâu" |
| 2b | Instrumentation tracing (OpenTelemetry spans) | Thời gian từng bước, cross-service, join với DB/pool | Overhead mỗi span, sampling cần khôn (tail-based), data volume | Cao | Có thể giảm nhẹ nếu sampling sai | Cao hơn (span storage) | Trả lời "request mất thời gian ở đâu trong chuỗi" |
| 3a | Tăng CPU (scale up) | Nhanh, ít code change | Không sửa contention/bug; chi phí tăng tuyến tính; GC worse | Thấp | Chỉ hữu ích khi CPU-bound thật | Cao theo thời gian | Đã chứng minh CPU-bound bằng profile, và còn dư lever khác |
| 3b | Tối ưu hotspot (code/N+1) | Root cause fix, tiết kiệm lâu dài, giảm cả resource | Tốn engineering time; rủi ro regression nếu không verify | Trung bìnhcao | Lớn nếu đúng hotspot | Thấp (một lần) | Đã có flame graph chỉ rõ ≥20% thời gian ở 1 chỗ |
| 3c | Cache (Redis/local) | Giảm work cho backend, giảm latency | Stale, invalidation phức tạp, thêm thành phần | Trung bình | Rất lớn cho data read-heavy | Medium (RAM, ops) | Data read-heavy, dữ liệu cho phép staleness theo TTL |
| 3d | Async/queue offload | Tách peaks, bảo vệ DB, retry được | Độ phức tạp tăng, eventual consistency, cần idempotency | Cao | Tốt cho tail latency của client-facing API | Medium (queue infra) | Workload chấp nhận được xử lý nền (email, notification, report) |
| 4a | JMH microbenchmark | Cô lập chính xác 1 hotpath, tái lập được | Không phản ánh contention/I/O/load thật; dễ overfit | Trung bình | Neutral | Thấp | So sánh 2 implementation thuần (algorithm, serialize) |
| 4b | A/B benchmark trên staging với traffic thật | Gần production nhất, bắt contention + pool + GC thật | Phức tạp dựng môi trường, noise do infra | Cao | Neutral | Medium | **Verify cuối cùng trước khi merge** |
| 5a | Optimize sớm (premature) | Cảm giác "đang làm gì đó" | Tốn thời gian, tăng complexity, có thể worse | — | Thường 0 hoặc âm | Engineering cost cao | Không bao giờ, trừ khi có bằng chứng đo |
| 5b | Optimize theo SLO/bottleneck | Mọi effort gắn với giá trị thật, dễ biện minh cho stakeholder | Cần kỷ luật chờ đúng lúc, cần SLO định nghĩa sẵn | Thấp (quy trình) | Đúng chỗ nhất | Rất thấp | **Mặc định — đây là nguyên tắc của bài** |
| 6a | GC tuning (G1→ZGC) | Giảm pause, ít code change | Phức tạp tuning, có thể tăng throughput cost, che symptom leak | Trung bìnhcao | Tốt cho latency-sensitive | Medium | Allocation rate đã giảm mà pause vẫn vượt SLO |
| 6b | Giảm allocation rate | Xóa *nguyên nhân* pause + giảm network memory + giảm heap size | Cần sửa code (log, serializer, object churn) | Trung bình | Toàn diện | Thấp | **Chọn trước khi tuning GC** — đo bằng JFR allocation sample |

### Nguyên tắc chốt

> **Đo → chứng minh → mới merge.** Mọi thay đổi performance phải kèm: (1) số before/after cùng điều kiện, (2) benchmark tái lập được, (3) test không regression correctness, (4) rollback plan.

---

## PART 10 - Hands-on Labs

### Lab 1 (Beginner) — Tìm bottleneck bằng percentile + flame graph (Java)

**Problem:** endpoint mô phỏng `RecommendationService` chạy 300ms+, không biết hotspot.

**Starter code** (`RecommendationService.java` — có sẵn bug performance):

```java
import java.util.*;
import java.util.concurrent.*;

public class RecommendationService {
    static final Map<Integer, String> DB = new HashMap<>();
    static { for (int i = 0; i < 500; i++) DB.put(i, "p" + i); }
    static final Map<Integer, String> CACHE = new HashMap<>();

    public String recommend(int userId) throws Exception {
        synchronized (CACHE) {                 // BUG: lock quá rộng
            String base;
            if (CACHE.containsKey(userId)) base = CACHE.get(userId);
            else {
                Thread.sleep(5); base = DB.get(userId % 500);   // N+1 mô phỏng
                Thread.sleep(5); DB.get((userId + 1) % 500);   // query 2
                Thread.sleep(5); DB.get((userId + 2) % 500);   // query 3
                CACHE.put(userId, base);
            }
            StringBuilder sb = new StringBuilder();             // allocation mỗi request
            for (int i = 0; i < 300; i++) sb.append(base).append(i);
            return "{\"rec\":\"" + base + "\",\"n\":\"" + sb.length() + "\"}";
        }
    }

    public static void main(String[] args) throws Exception { /* driver như PerfBench */ }
}
```

**Tasks:**
1. Viết hàm `percentile(long[] sorted, double q)` — **test với dataset cố định** (vd. 1..1000: p50=500, p95=950, p99=990).
2. Đo baseline: chạy 10k requests, 8 threads → in p50/p95/p99 + RPS.
3. Capture profile: `java -XX:StartFlightRecording=duration=60s,filename=rec.jfr PerfBench` rồi `jfr print --events jdk.JavaMonitorEnter rec.jfr` **hoặc** async-profiler: `asprof -d 30 -f flame.html <pid>`; mở flame graph, liệt kê **top 3 hot frames**.
4. Viết bảng: `frame | % time | nghi vấn | thay đổi đề xuất`.

**Expected behavior sau khi sửa** (gộp "3 query" thành 1 lần sleep, thu hẹp lock bằng `computeIfAbsent` trên `ConcurrentHashMap`, bỏ allocation thừa): **p99 giảm ≥ 50%** với cùng load.

**Test cases:**
```java
// PercentileTest: dataset cố định 1..1000
assertEquals(500, percentile(sorted, 0.50));
assertEquals(950, percentile(sorted, 0.95));
assertEquals(990, percentile(sorted, 0.99));
// ThroughputTest: sau fix, RPS không được < 90% baseline (không regression)
```

**Hints:** đừng tối ưu trước khi có flame graph; nếu flame graph không trỏ vào `recommend`, bạn đang sai môi trường đo.

**Acceptance criteria:**
- Có flame graph (ảnh hoặc mô tả top frames đọc được) + bảng before/after p50/p95/p99/RPS;
- Giải thích được vì sao lock scope rộng gây p99 cao (không chỉ "nhanh hơn");

**Extension:** bật JFR continuous 60s, đọc event `jdk.JavaMonitorEnter`, sort theo total blocked time — so sánh với suy đoán của bạn.

---

### Lab 2 (Production-like) — Tối ưu API có N+1 + lock (Java, load test)

**Problem:** `GET /orders/summary` dưới **100 RPS** đã **1.2s** (mô phỏng DB sleep 8ms × 5 query + `synchronized` cache hot).

**Requirements:**
1. Đo theo load: mở rộng driver PART 3 lên 100 RPS cố định (scheduled executor) → ghi p99.
2. Xác định **đúng 2 bottleneck**: (a) lock contention (jstack/`jdk.JavaMonitorEnter`), (b) N+1 (phân rã 5 × 8ms).
3. Sửa:
   - `synchronized` toàn bộ → `ConcurrentHashMap.computeIfAbsent` **hoặc** striped lock (nhiều lock theo bucket) — giải thích trade-off của cách chọn;
   - 5 query mô phỏng → **1 query batch** (1 × 8ms + deserialize).
4. Verify: cùng load 100 RPS → **p99 < 300ms**.

**Starter code:** dùng lại `RecommendationService` (Lab 1) đổi thành `OrdersSummaryService` với 5 sleep/query.

**Test cases:**
- **Concurrency correctness:** 8 thread cùng gọi `summary()` cho 100 order → kết quả bằng nhau và đúng mô hình (so với single-thread reference).
- **Không deadlock:** test có timeout (`assertTimeoutPreemptively(Duration.ofSeconds(10), ...)`) — fail nếu treo.
- **Không regression throughput:** RPS sau fix ≥ RPS trước fix.

**Acceptance criteria:**
- Script benchmark tái lập được (1 lệnh chạy, in bảng before/after);
- Bảng p50/p95/p99/RPS + `%` cải thiện;
- Đoạn giải thích trade-off: striped lock vs `computeIfAbsent` (mất gì? — ví dụ: mất khả năng lock nhiều key cùng lúc khi cần invariant liên key).

**Extension:** thêm cache TTL 5s + đo hit ratio trước/sau; giải thích invalidation (mở bài caching nếu có trong chương trình).

---

### Lab 3 (Advanced) — Node.js event loop + allocation (TypeScript)

**Problem:** payment webhook handler block event loop → các request khác (health, read API) bị starve.

**Requirements:**
1. Đo event-loop delay: `monitorEventLoopDelay` → ghi p99 trước khi sửa.
2. Profile: `node --cpu-prof` → import speedscope → xác định frame CPU-heavy (`heavySync`, `JSON.parse`).
3. Sửa (chọn ít nhất 2):
   - chuyển CPU-heavy sang `worker_threads` (hoặc chunked processing với `setImmediate` giữa các chunk);
   - thay `JSON.parse` chuỗi to bằng stream parse (`stream-json`) hoặc parse một lần & cache;
   - `await sequential` → `Promise.all`.
4. Đo lại: event-loop delay p99 trước/sau, ghi **cụ thể số đo được**.

**Test cases:**
- **Idempotency:** gọi webhook cùng `eventId` 2 lần (song song) → chỉ tạo 1 payment record (webhook vẫn đúng sau khi refactor — correctness không được đổi vì tối ưu).
- **Delay p99:** assert delay p99 sau < delay p99 trước (trên cùng máy, cùng số request).

**Acceptance criteria:**
- Bảng before/after: handler p50/p99 + event-loop delay p99 + RPS;
- Giải thích *vì sao* (`Promise.all` bỏ 20ms chờ tuần tự; worker thread trả event loop cho I/O → healthcheck không còn bị starve);
- Flame graph trước/sau mô tả được frame nào biến mất/nhỏ lại.

**Extension:** thêm 1 OpenTelemetry span quanh handler → so sánh *tracing* (thời gian từng bước) với *profiling* (CPU theo frame): mỗi cái trả lời câu hỏi nào? Đây chính là bảng #2 ở PART 9.

---

## PART 11 - Staff Engineer Perspective

### Senior Engineer cần gì

- Thành thạo công cụ profiling: JFR/async-profiler/JMH (Java), `--cpu-prof`/`perf_hooks` (Node.js), Pyroscope/Parca (multi-language).
- **Đo được** số (p50/p95/p99, flame graph), **sửa được** hotpath, biết viết benchmark đúng (warmup, JIT-aware, statistical significance).
- Tôn trọng baseline: không tối ưu khi chưa có flame graph, không claim improvement khi chưa verify before/after.
- Ở mức này, giá trị chủ yếu là *kỹ năng cá nhân* — giải quyết incident nhanh, tối ưu endpoint mình own.

### Staff Engineer cần sâu hơn

- Không chỉ "sửa endpoint này" mà **mô hình hóa capacity** (Little's Law để ước lượng worker/pool, queueing theory để dự báo khi nào cần scale).
- Chọn **lever đúng thứ tự**: giảm work → cache → async → scale (thay vì nhảy ngay tới "thêm máy").
- **Tích hợp continuous profiling vào CI/CD và production**: mỗi release so sánh flame graph với release trước — bắt regression âm thầm (performance regression test như một gate).
- Thiết kế **SLO + error budget** để quyết định *KHI NÀO* tối ưu: không có budget = không ai được optimize theo cảm tính.
- Phối hợp đa-service vì **tail latency amplification** khiến "mỗi service đạt SLA" chưa đủ — phải đo end-to-end.
- Staff cũng là người **dịch bằng chứng kỹ thuật sang ngôn ngữ rủi ro** cho PM/CTO: "p99 tăng 200ms = 2% conversion drop = $50K/tháng".

### Principal Engineer quan tâm chiến lược

- **Performance budget như non-functional requirement** trong architecture review (giống security ở bài 35 — không phải "sau này rồi tính").
- **Trade-off tổ chức**: đội nào sở hữu latency? Platform team có cung cấp profiler + dashboard *self-service* cho mọi đội không? Hay mỗi team tự dựng → 5 stack khác nhau?
- Tránh văn hóa "tối ưu mù" — mọi quyết định dựa trên **dữ liệu và business impact**, không phải "em cảm thấy chậm".
- Cân nhắc **chi phí**: instance cost (tăng 2× CPU = tiền thật mỗi tháng) vs engineering time (một tuần sửa N+1 = tiết kiệm dài hạn hơn). Đôi khi "mua CPU rẻ hơn sửa code".
- **Chuẩn hóa observability stack** xuyên service: 1 cách đọc flame graph chung, 1 SLO template, 1 error budget policy — để mọi team nói cùng ngôn ngữ.
- Đôi khi **chủ động chấp nhận chậm hơn** để đổi lấy đơn giản/maintainability — performance không phải goal tuyệt đối, *value/cost* mới là.

### Quyết định kiến trúc

- **Staff/Principal quyết định "performance policy"** chứ không quyết định từng optimization cụ thể.
- **Thiết lập guardrails**: "mọi PR phải có benchmark nếu đụng hotpath", "mọi service phải có SLO trước khi production", "mọi optimization phải có flame graph + before/after".
- **Xây dựng khung quyết định** để các team tự prioritize optimization, không cần micromanage: error budget hết → freeze feature, chỉ được optimize.

### Ảnh hưởng đa-team

- **Performance investment ảnh hưởng nhiều team**: frontend (latency perception), backend (throughput), DevOps (infra cost), Product (conversion rate).
- **Staff/Principal phải điều phối sự nhất quán**: đảm bảo mọi team đồng nhất về SLO definition, measurement method, error budget policy.
- **Giải quyết xung đột**: team A muốn optimize payment flow, team B muốn đầu tư profiling platform, team C muốn ship feature mới → điều phối quyết định dựa trên business impact, không phải "ai nói to hơn".

### Trade-offs tổ chức

- **Đầu tư profiling platform vs optimize từng endpoint**: quá tập trung vào platform → delay optimization cụ thể; quá tập trung vào endpoint → không có visibility dài hạn. Cân bằng: platform là nền, optimization là ứng dụng.
- **Trung tâm hóa vs tự chủ**: profiling platform tập trung (Platform team vận hành) vs quyền tự quyết của team (mỗi team tự chọn tool). Cân bằng: platform tập trung, team tự quyết optimization.
- **Ngắn hạn vs dài hạn**: quick win (tối ưu 1 endpoint) vs strategic bet (đầu tư continuous profiling). Cân bằng: quick win trước để chứng minh value, strategic bet sau khi có buy-in.

### Case study đa-team: đầu tư continuous profiling platform hay optimize từng endpoint? (NovaPay)

**Scenario** (mô phỏng, số liệu minh họa): NovaPay — fintech payment platform 1.2M MAU, 85 kỹ sư, 40 microservice (Java 17 + Node.js). Vấn đề: **timeout rate payment flow = 3.2%** (SLO target < 1%), mỗi timeout = $45 lost transaction + $120 support cost. Q3 vừa rồi có 4 incident performance, tổng thiệt hại ước tính $380K. Câu hỏi đặt lên bàn: *"Đầu tư continuous profiling platform cho toàn công ty, hay để mỗi team tự optimize endpoint của mình?"* — thuộc về Principal Engineer vì nó ràng buộc 4 team với budget, timeline và risk tolerance khác nhau.

**4 team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|------|--------|----------------------------------|
| **Checkout** | 11 eng | Reduce timeout rate từ 3.2% xuống < 1% trong **8 tuần** — Product đã cam kết với board |
| **Platform** | 9 eng | Đầu tư continuous profiling platform (Pyroscope + Grafana) cho toàn công ty — hiện mỗi team tự dùng tool khác nhau, không so sánh được |
| **Product** | — | Ship 3 feature mới trong Q4 (BNPL, recurring payment, international transfer) — không muốn engineering delay vì "performance investigation" |
| **Finance** | — | Không approve chi phí $15K/tháng cho profiling platform — "tại sao không dùng free tool?" |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|----------|-------|-------|-----------------|
| Timeline | Checkout: phải xong trong 8 tuần | Platform: cần 12 tuần để setup platform + onboard 40 service | Deadline business vs bandwidth infrastructure |
| Scope | Platform: onboard hết 40 service | Checkout: chỉ cần optimize payment flow (3 service) | Platform nghĩ dài hạn, Checkout nghĩ ngắn hạn |
| Budget | Engineering: $15K/tháng managed (Datadog) | Finance: $0 — dùng open-source tự host | Chưa ai quantify **chi phí của status quo** (4 incident Q3 = $380K) |
| Ownership | Platform: Platform team vận hành | Checkout: mỗi team tự optimize, Platform chỉ cung cấp dashboard | Khác cost center — Platform trả opex, Checkout không trả |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team → bắt buộc RFC, Principal làm decider-facilitator (không phải team nào tự chốt).

2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn platform nào"* thành *"xây dựng performance culture"*, rồi tách thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Immediate optimization cho payment flow** — reversible, chốt trong 2 tuần, làm ngay.
   - (b) **Continuous profiling platform** — one-way door, plan theo quarter, onboard 10 service trước.
   - (c) **SLO + error budget policy** — quyết định process, cần buy-in từ Product.

   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.

3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Product bị delay feature, Finance phải approve chi phí) — đó là devil's advocate rẻ nhất.

4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Business impact 30% · Time to value 25% · TCO 2 năm 20% · Scalability 15% · Team autonomy 10%.

5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".

6. **Kết quả thương lượng có cấu trúc:**
   - **Immediate:** Checkout optimize payment flow (3 service) trong 2 tuần — target timeout rate < 1.5% (không phải < 1% vì < 1% cần platform).
   - **Platform:** onboard 10 service priority (payment, checkout, auth) trong Q4, dùng **Datadog managed** (không tự host vì Platform team không có bandwidth).
   - **Policy:** SLO + error budget áp dụng cho 10 service priority trước, expand ra toàn công ty trong Q1 năm sau. **Product agree**: nếu error budget hết → freeze feature, chỉ được optimize.
   - **Revisit date:** sau 6 tháng. **Kill criteria:** timeout rate > 2% HOẶC chi phí > $20K/tháng → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | Self-host Pyroscope | Datadog managed (chọn) | Status quo (mỗi team tự) |
|----------|----------|---------------------|------------------------|---------------------------|
| Business impact | 30% | 4/5 | 5/5 | 2/5 |
| Time to value | 25% | 2/5 | 5/5 | 3/5 |
| TCO 2 năm | 20% | 5/5 | 3/5 | 1/5 |
| Scalability | 15% | 3/5 | 5/5 | 2/5 |
| Team autonomy | 10% | 4/5 | 3/5 | 5/5 |
| **Weighted total** | **100%** | **3.55** | **4.30** | **2.35** |

```mermaid
flowchart TD
    A["Phát hiện: timeout rate 3.2%<br/>4 incident Q3 = $380K"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>Design doc 1 trang"]
    C --> D["Consultation:<br/>4 team + team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 2 năm<br/>+ sensitivity"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR-023 Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau):**

- Timeout rate payment flow: **3.2% → 0.8%** (đạt SLO < 1%).
- Platform team chi cho profiling ops: **0 FTE → 0.1 FTE** (chỉ monitor dashboard, không vận hành infra).
- Chi phí thực tế $14.2K/tháng — trong dự toán; **tránh 4 incident/năm = tiết kiệm $380K**.
- 10 service priority có continuous profiling → phát hiện 2 performance regression trước khi production (estimated avoid $60K).
- Error budget policy: 3 lần trigger freeze feature → team tự optimize thay vì chờ Platform.
- **Bài học**: "mua CPU rẻ hơn sửa code" đôi khi đúng — nhưng chỉ khi đã đo và chứng minh được root cause.

### Phân tích định lượng: TCO, ROI, Sensitivity

Principal không bàn "platform nào tốt hơn" — bàn *TCO bao nhiêu, ROI có robust trước sai lệch không, break-even point ở đâu*. Số liệu case study NovaPay (mô phỏng; loaded cost **$100/h**):

**Bước 1 — TCO 2 năm cho 3 phương án** (giả định: 40 service, Platform team 9 eng, SRE fully-loaded $165K/năm):

| Hạng mục (2 năm) | A: Self-host Pyroscope | B: Datadog managed (chọn) | C: Status quo (mỗi team tự) |
|------------------|------------------------|---------------------------|------------------------------|
| License / infra | $0 (open-source) | $360,000 ($15K/tháng × 24) | $0 |
| Nhân sự vận hành | $330,000 (2.0 FTE SRE) | $24,000 (0.1 FTE monitor) | $0 (nhưng mỗi team tự debug) |
| Setup / training | $40,000 (4 eng-months) | $20,000 (2 eng-months) | $0 |
| Chi phí ẩn *ước lượng, confidence thấp* | — | $30,000 (vendor lock-in risk) | $760,000 (4 incident/năm × $190K + mất velocity $100K) |
| **TCO 2 năm** | **$370,000** | **$434,000** | **$760,000** |

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Self-host | B: Datadog | Winner |
|-------------------|--------------|------------|--------|
| Base case | $370,000 | $434,000 | A (+$64,000) |
| License +30% ($19.5K/tháng) | $370,000 | $542,000 | A (+$172,000) |
| Self-host cần 3.0 FTE thay vì 2.0 | $535,000 | $434,000 | **B** (+$106,000) — điểm break |
| Incident frequency giảm 50% (chỉ 2/năm) | $370,000 | $434,000 | A (+$64,000) |
| Incident frequency tăng 50% (6/năm) | $370,000 | $434,000 | A (+$64,000) |
| License +30% **VA** FTE +50% | $540,000 | $542,000 | **Hòa** — cờ vàng |

**Break-even point:** B thắng A khi self-host cần **> 2.5 FTE** — tức cushion **+25%** so với 2.0 FTE dự kiến. Kết luận đưa vào ADR: *"Phương án A rẻ hơn về TCO, nhưng phương án B robust trước sai lệch FTE và time-to-value nhanh hơn 3 tháng. Với deadline 8 tuần của Checkout, chọn B."*

**Bước 3 — ROI của chính performance investment** (Principal phải defend cả "tại sao lại tốn tiền cho profiling"):

| Thành phần | Ước tính/năm | Giả định |
|------------|--------------|----------|
| **Chi phí:** profiling platform (Datadog) | −$180,000 | $15K/tháng × 12 |
| **Tránh incident:** giảm 4 incident/năm → 1 incident/năm | +$380,000 | 3 incident × $190K (lost transaction + support) |
| **Tăng conversion:** timeout rate giảm 3.2% → 0.8% = +2.4% conversion | +$240,000 | 1.2M MAU × $50 avg order × 2.4% × 10% attribution |
| **Engineering velocity:** continuous profiling giảm debug time 40% | +$60,000 | 40 eng × 2h/tuần × $100 × 50 tuần × 40% |
| **Net benefit / ROI** | **+$500,000/năm · ROI ≈ 2.8×** | Payback ≈ 4 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 25–30%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là bộ công cụ dùng cho **Lesson 44 (ADR)** và **Lesson 49 (Tech Debt ROI)** — cùng một khung: TCO 2 năm → sensitivity → break-even → kill criteria.

### Cost of delay · Org governance metrics: đo gì để defend quyết định

TCO trả lời *"chọn cái nào"* — còn **cost of delay (CoD)** trả lời *"quyết định này khẩn cấp bao nhiêu"*. Đây là con số khiến một RFC không rơi vào "để tuần sau cũng được".

**Bước 4 — Cost of delay của NovaPay (mỗi tuần KHÔNG quyết định):**

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---------------------|---------|------------------------------|
| Incident còn đang xảy ra | **$7,300** | $380K/4 incident × (1/52 tuần) × 4 incident/năm |
| Timeout rate = lost conversion | **$4,600** | 1.2M MAU × $50 × 3.2% × 10% attribution ÷ 52 tuần |
| Engineering debug time (không có profiling) | **$2,400** | 40 eng × 3h/tuần × $100 × (1 − 40% savings) ÷ 52 |
| **Tổng CoD** | **≈ $14,300/tuần** | Cộng lại; confidence: medium — ba thành phần đều là ước lượng đã publicize giả định |

**Điều CoD giải thích:**

- Còn **8 tuần** đến deadline Checkout → delay tối đa của việc *không quyết* ≈ **$114K**, cộng thêm rủi ro timeout rate không giảm (Product cam kết với board).
- **Quyết định chốt sớm 2 tuần = tiết kiệm ~$28.6K** — trong khi toàn bộ consultation (4 team × 1h × $100) chỉ tốn **$400**. Tức là chi phí tham vấn = 1.4% CoD của 2 tuần trì hoãn: *tham vấn là khoản đầu tư rẻ nhất trong cả quyết định này*.
- Ngược lại: nếu RFC trôi 4 tuần không chốt vì thiếu decider → mất **$57.2K** = *lỗi process, không phải lỗi kỹ thuật*. Đó là lý do Template C có timebox ở bước DECIDE.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

Performance investment chỉ là chi phí nếu không measure. Baseline lấy từ Q3 (trước khi đầu tư); "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả investment lẫn decision:

| Metric | Baseline (Q3) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|--------|---------------|----------------|-----------------|---------|
| **Timeout rate** (payment flow) | 3.2% | < 1% | **0.8%** | APM metrics (Datadog) |
| **% service có SLO** | 15% | 100% (10 priority) | **100%** | Service catalog + SLO definition |
| **Performance regression caught trước production** | 0 | ≥ 2/quý | **2** | CI/CD benchmark gate |
| **Time to diagnose performance issue** | 4 giờ | < 30 phút | **22 phút** | Incident post-mortem |
| **Error budget trigger rate** | N/A | 1–2 lần/quý | **3 lần** | Error budget dashboard |
| **Chi phí profiling/năm** | không track | ≤ $180K (bảng ROI) | **$170K** | Finance report |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số lượng* optimization (khuyến khích optimization rác) — thưởng theo timeout rate ↓ và incident ↓. Chất lượng đo bằng *optimization có before/after data*, không bằng số PR.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

### Templates cho Principal: Design doc 1 trang · RFC checklist · Decision ladder

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay.

**Template A — Design doc 1 trang** (≤ 600 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```text
DESIGN DOC — 1 TRANG (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   cost of delay = $X/tuần hoặc Y% conversion.
2. GOALS           3–5 bullet, đo được.
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS,
                   ngăn scope creep.
3. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 2 năm.
4. RECOMMENDATION  Option thắng + bảng tiêu chí weighted
                   (tiêu chí phải đã agree với stakeholders).
5. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, không PR hóa quyết định.
6. METRICS         2–3 số theo dõi sau khi ship.
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (điều kiện đảo ngược quyết định).
7. REFERENCES      Link ADR, RFC, dashboard, spreadsheet TCO.
────────────────────────────────────────────────────────
Quy tắc: gửi pre-read ≥ 24h trước meeting.
         Meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist** (multi-team, one-way door; tick hết mới gửi review):

```text
RFC CHECKLIST — trước khi gửi review
□ Problem statement có cost of delay định lượng
  (mỗi tuần trì hoãn = mất bao nhiêu)
□ ≥ 3 options THẬT sự khác nhau — không phải
  1 real option + 2 strawman
□ Mỗi option có: TCO 2 năm + reversibility + exit cost
□ Stakeholder map: affected / consulted / informed —
  đã identify đủ chưa?
□ Đã review với ít nhất 1 team sẽ MẤT lợi ích
  (anti-chamberlain: không chỉ hỏi fan club)
□ Compliance/security review nếu có PII / PCI / PHI
□ Migration plan + ROLLBACK plan (one-way door bắt buộc)
□ Success metrics + revisit date + kill criteria
□ Review window: 5 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template C — Decision ladder 6 bước** (khung lặp lại cho mọi quyết định đa-team):

```text
DECISION LADDER — 6 bước cho quyết định đa-team
────────────────────────────────────────────────────────
1. CLASSIFY   One-way hay two-way? Phạm vi: 1 team /
              nhiều team / công ty? → xác định process.
2. FRAME      Problem + cost of delay + constraint
              (budget / deadline / compliance).
              Không có deadline = chưa cần quyết ngay.
3. GATHER     Consultation matrix: ai phải AGREE,
              ai phải CONSULT, ai chỉ cần INFORM.
              Bắt buộc gặp team sẽ MẤT lợi ích.
4. EVALUATE   Agree tiêu chí + trọng số TRƯỚC,
              rồi mới chấm điểm → TCO → sensitivity.
5. DECIDE     Decider theo escalation path chốt
              trong timebox; ADR trong 48 giờ.
6. REVISIT    Metrics + revisit date + kill criteria.
              Không revisit = quyết định tự thành nợ kỹ thuật.
────────────────────────────────────────────────────────
Áp dụng: two-way + 1 team → nhảy từ bước 1 sang 5
         (ADR nửa trang, Tech Lead approve).
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|----------------------|----------|-----------|------------|
| Two-way · 1 team | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team | Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| One-way · nhiều team | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |

### Câu hỏi mở

Một Principal **từ chối** optimize feature X vì engineering cost lớn hơn lợi ích SLO — họ lập luận thế nào bằng số liệu? Gợi ý hướng: (1) đo delta SLO nếu optimize thành công 100% (giả sử best case) → quy đổi ra business metric (conversion, timeout rate); (2) nhân với xác suất thành công và chi phí engineer-week + rủi ro regression; (3) so sánh với lever rẻ hơn (scale 1 instance, cache) và cơ hội cost: "chúng ta có thể mua 3 tháng CPU với 2 ngày engineering" — nếu đúng, từ chối là quyết định đúng. Bài học: **Principal optimize portfolio engineering effort, không optimize code.**

---

## PART 12 - Knowledge Assessment

*(Không hiện đáp án — tự làm trước khi mở flashcards PART 13)*

### A. Câu hỏi hiểu biết (5)

1. Vì sao p99 quan trọng hơn average trong SLA API? Hãy lấy ví dụ một phân bố có cùng average nhưng trải nghiệm người dùng khác nhau.
2. Phân biệt **sampling profiler** và **instrumentation tracing** — mỗi loại trả lời câu hỏi gì, khi nào dùng cái nào?
3. Giải thích **observer effect** trong profiling và ít nhất 2 cách giảm ảnh hưởng của nó.
4. **Amdahl's Law:** nếu tối ưu 20% code đang chạy 80% thời gian với speedup = 10×, speedup tổng tối đa là bao nhiêu? Tính toán cụ thể.
5. Vì sao benchmark không warmup / không JIT-aware có thể cho kết quả **sai** trên JVM? Kể ít nhất 3 bẫy.

### B. Phân tích tình huống (3)

1. Service có **p50 ổn định 40ms nhưng p99 = 4s, CPU chỉ 30%**. Bạn nghi ngờ gì (ít nhất 3 giả thuyết)? Đo trước bằng gì, bằng chứng nào bác bỏ giả thuyết nào?
2. Sau khi "tối ưu" bằng cách **tăng cache size**, p99 đẹp hơn nhưng thỉnh thoảng trả **dữ liệu sai trong 5 phút**. Điều gì đã xảy ra? Quy trình verify của team đã **thiếu gì** (liên kết PART 8 #8)?
3. Node.js service có **RPS thấp dù event loop idle 70%**. Hãy lập kế hoạch chẩn đoán từng bước (công cụ + kỳ vọng kết quả mỗi bước).

### C. Thiết kế hệ thống (2)

1. Thiết kế **pipeline continuous profiling cho 50 microservice** (Java + Node): ngân sách overhead cho phép bao nhiêu %, flame graph lưu ở đâu/bao lâu, cách điều tra incident với profiling data, cách integrate vào CI để bắt regression.
2. Thiết kế **performance test strategy cho payment API**: môi trường test, mô hình tải, SLO dùng làm gate, gate CI (chạy khi nào, ngưỡng nào để fail), cách tránh flaky benchmark (noise, warmup, statistical significance).

### D. Bài tổng hợp (1)

Viết **post-mortem / RFC tối ưu một endpoint ảo** của bạn (mô tả endpoint theo PART 2): gồm baseline đã đo, bằng chứng từ profile (flame graph/event), thay đổi đề xuất, dự kiến impact bằng số, rủi ro, kế hoạch verify (A/B, canary) và rollback. Yêu cầu: mọi con số có nguồn (từ đo hoặc giả định rõ ràng), không có claim không bằng chứng.

---

## PART 13 - Flashcards

*(Phần này CÓ đáp án — dùng cho active recall; làm Assessment trước khi xem)*

**Q1. Profiling là gì, khác gì với monitoring?**
**A:** Profiling = quan sát *chi tiết* hành vi thực thi (stack, frame, allocation, lock) trong một khoảng thời gian để tìm *nguyên nhân* (ở đâu, frame nào). Monitoring = theo dõi *liên tục* các số liệu tổng hợp (latency, RPS, error rate) để biết *khi nào* có vấn đề. Monitoring báo động; profiling chẩn đoán. "Measure → Profile" theo đúng thứ tự đó.

**Q2. p95/p99 là gì, vì sao phải tính bằng histogram?**
**A:** p99 = giá trị mà 99% mẫu ≤ nó (1% request chậm hơn). Histogram (HdrHistogram) lưu phân bố theo bucket, cho phép truy vấn percentile chính xác và **merge** giữa nhiều instance/node. Không thể lấy p99 của p99 hay trung bình percentile — percentile không tuyến tính; `avg()` hoàn toàn che mất tail.

**Q3. Đọc flame graph thế nào?**
**A:** Trục hoa = % time (width ∝ thời gian, kể cả frames con), trục dọc = depth stack, hàng = quan hệ anh em (gọi nhau). Màu = palette ngẫu nhiên, không nghĩa hot/cold. Đọc: tìm frame **rộng nhất** ở mỗi nhánh từ dưới lên; frame rộng nhưng nông thường là boundary tốt để tối ưu.

**Q4. JFR là gì, dùng khi nào so với async-profiler?**
**A:** Java Flight Recorder — cơ chế built-in của JVM, sampling event (CPU, lock, allocation, GC) với overhead thấp, **phù hợp bật continuous trên production**, xuất file `.jfr` phân tích bằng `jfr print`. async-profiler: dùng perf_events/AsyncGetCallTrace, cho flame graph chi tiết hơn, thường chạy có chủ đích trên staging/local khi cần điều tra sâu (lock/allocation flame graph). Nguyên tắc: JFR luôn bật, async-profiler cho dịp điều tra.

**Q5. CPU-bound vs I/O-bound — triệu chứng?**
**A:** CPU-bound: CPU cao, RPS tỉ lệ với CPU, tăng thread không giúp (thậm chí worse), flame graph có frame rộng ở code tính toán. I/O-bound: CPU thấp, latency cao, tăng throughput bằng cách tăng concurrency tới điểm bão hòa (pool/DB), flame graph shows nhiều frame chờ/`park`/`poll`.

**Q6. Vì sao tăng thread có thể làm latency xấu đi?**
**A:** (1) **Contention/convoy**: nhiều thread xếp hàng cho cùng lock → mỗi thread chờ lock (Amdahl); (2) context switch + cache invalidation tốn CPU; (3) quá tải → queue dài → latency = chờ + xử lý (Little's Law); (4) thêm thread = thêm allocation → GC nhiều hơn. Đúng như ví dụ PART 2: 2× CPU worse.

**Q7. Event-loop delay trong Node.js đo bằng gì?**
**A:** `perf_hooks.monitorEventLoopDelay()` (histogram, có `percentile(99)`) hoặc `perf_hooks.eventLoopUtilization()` (ELU); kết hợp `node --cpu-prof`/`0x` để tìm *frame* gây block. Delay p99 cao + CPU process thấp = có code sync block loop.

**Q8. Bẫy microbenchmark phổ biến nhất và cách tránh?**
**A:** **Dead code elimination** (result không dùng → JIT xóa cả bài toán) và **thiếu warmup** (đo cả thời gian JIT compile). Tránh: dùng **JMH** với `@Warmup`, `@Fork`, `Blackhole` để nuốt result; representative workload; chạy nhiều fork, so sánh xen kẽ A/B.

**Q9. Little's Law và ứng dụng ước tính worker?**
**A:** L = λ × W (số job trong hệ thống = throughput × thời gian xử lý). Ước tính: worker cần ≈ λ × W (với W = thời gian một job giữ worker, đơn vị thống nhất). Ví dụ: 100 RPS, mỗi job giữ DB connection 50ms → cần ~5 connection đang bận (chưa tính safety margin & variance).

**Q10. Quy tắc verify sau optimization?**
**A:** So sánh **before/after cùng điều kiện** (cùng máy, cùng load, xen kẽ A/B/A/B để khử drift), dùng **percentile** (p99) không dùng average, kèm: benchmark tái lập được, test correctness không regression, ngưỡng improvement vượt noise, rollback plan, và giữ benchmark làm regression gate trong CI.

---

## PART 14 - Summary & Completion Criteria

### Core concepts

1. **Đo lường:** latency vs throughput, percentile (p50/p95/p99), tại sao average phản ánh sai, SLO là trigger cho optimization.
2. **Quy trình 5 bước:** Baseline → Measure → Profile → Optimize → Verify (vòng lặp, có exit criteria).
3. **Công cụ:** Java — JFR (continuous), async-profiler (flame graph), VisualVM, JMH; Node — `monitorEventLoopDelay`, `node --cpu-prof`, 0x/clinic.js, `perf_hooks`.
4. **4 nhóm bottleneck:** CPU-bound, memory/GC-bound, I/O-bound, lock/concurrency contention — với bảng triệu chứng → nghi vấn ở PART 2.
5. **Thuyết:** Amdahl's Law (giới hạn speedup), Little's Law (queue/capacity), observer effect, tail latency amplification.
6. **Trade-off:** scale up vs optimize vs cache vs async; sampling vs tracing; GC tuning vs giảm allocation.

### Takeaways (5)

1. **Không đo = không tối ưu.** Tối ưu không có baseline là đánh cược.
2. **Optimize theo flame graph (hotspot), không theo cảm tính** — 80/20.
3. **Mọi thay đổi performance cần benchmark tái lập + regression test + rollback.**
4. **Tail latency là thứ khách hàng cảm nhận** — p99, không phải average.
5. **Đôi khi đúng nhất là scale out hoặc queue** — không phải viết code nhanh hơn; và đôi khi đúng nhất là *không* optimize gì cả (khi chưa vượt SLO).

### Checklist tự đánh giá

- [ ] Chạy được profiler (JFR hoặc async-profiler / `--cpu-prof`) và **giải thích được flame graph** (width, hot frame).
- [ ] Viết được benchmark đo **p50/p95/p99** (Java histogram hoặc Node `perf_hooks`) kèm warmup.
- [ ] Chẩn đoán được **4 nhóm bottleneck** từ bảng triệu chứng, với công cụ cụ thể cho từng nhóm.
- [ ] Hoàn thành **Lab 1–3** (kèm bảng before/after).
- [ ] Trả lời được **Assessment phần A và B** (kiểm tra bằng PART 13 sau khi tự làm).
- [ ] Liên hệ được tới **Lesson 37**: khi profile chỉ ra `WAIT pool` / connection exhausted → sang sizing pool (một optimization cụ thể, không phải "viết code nhanh hơn").
- [ ] Nhớ giao thoa **Lesson 35**: bật verbose profiling/logging không được rò dữ liệu nhạy cảm — sampling log, field allowlist.

### Liên kết trước/sau

- **← Bài 35 (API Security):** API đã được che lỗ hổng OWASP; giờ phải *chịu được load*. Cẩn thận giao thoa: log/debug verbose để "tối ưu điều tra" có thể vi phạm bài học security (log flooding + sensitive data in logs).
- **→ Bài 37 (Connection Pooling and Resource Management):** khi bước Measure/Profile của bạn chỉ ra thời gian chờ ở `getConnection` — không có code nào "nhanh hơn" giúp; lever đúng là sizing pool, timeout, backpressure. Bài 36 cho bạn *cách phát hiện*, bài 37 cho bạn *cách xử lý*.
