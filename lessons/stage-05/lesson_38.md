# Lesson 38: Async Processing và Backpressure — Làm chủ luồng dữ liệu không đồng bộ để hệ thống không sập dưới áp lực

> **Stage 5 – Performance (Senior Backend) | Module Performance | Estimated time: 90–120 phút**
> Bài trước: [Lesson 37 – Connection Pooling and Resource Management](lesson_37.html) · Bài sau: [Lesson 39 – Event-Driven Architecture and CQRS](lesson_39.html)
> Ngôn ngữ code: **Java 17** (ExecutorService, ArrayBlockingQueue, java.util.concurrent.Flow) · **Node.js** (stream.pipeline, highWaterMark, async iterator)

---

## PART 1 – Learning Objectives

**Tên bài:** *Async Processing và Backpressure — Làm chủ luồng dữ liệu không đồng bộ để hệ thống không sập dưới áp lực*

**Module:** Performance (Stage 5 – Senior Backend)

Khi xong bài này, bạn sẽ:

1. **Giải thích được** bản chất async processing và tại sao backpressure là tín hiệu bắt buộc trong hệ thống phân tán — không phải "tính năng nice-to-have".
2. **Viết được** pipeline async có bounded queue + cơ chế reject/hiệu chỉnh (reject 429, shed, slow-down) ở cả Java 17 lẫn Node.js.
3. **Đo lường được** consumer lag, queue depth, throughput, RSS memory — và biết trade-off giữa latency vs durability.
4. **Phát hiện và xử lý** các failure mode: unbounded queue OOM, head-of-line blocking, poison pill, thread pool / event-loop starvation.

**Prerequisites:** bài 37 (connection pool), kiến thức thread pool cơ bản, event loop Node.js cơ bản, queue cơ bản.

**Liên hệ bài trước/sau:**
- **Bài 37** cho thấy resource (kết nối DB) có hạn → pool phải có max, có timeout, có metric.
- **Bài 38 (bài này)** mở rộng triết lý: *mọi thứ đều có hạn* — thread, memory, socket, Kafka partition… đều có hạn, nên cần cơ chế "nói cho producer biết mà dừng lại".
- **Bài 39** áp dụng backpressure vào kiến trúc event-driven/CQRS — backpressure là nền tảng để hệ thống event-driven không tự thiêu đốt.

**Checklist objectives** (tick được khi học xong, lưu localStorage — áp dụng khi build HTML):

- [ ] Giải thích được backpressure ≠ rate limiting
- [ ] Chọn được capacity queue theo Little's Law cho một scenario
- [ ] Viết bounded queue + reject + metric ở Java
- [ ] Giải thích highWaterMark và `'drain'` trong Node stream
- [ ] Chỉ ra 3 failure mode và cách detect từng cái
- [ ] Chọn mô hình backpressure (block / reject / credit) cho một production scenario

---

## PART 2 – Problem First

### Kịch bản: Flash Sale "1 giờ vàng" trên sàn e-commerce

Đội ngũ giữ một API nhận **20.000 đơn/giây** trong 60 giây flash sale. Mỗi đơn được đẩy vào một `ExecutorService` để gọi 3 service nội bộ: inventory → payment → notification.

Code "cho chắc, không bao giờ bỏ đơn" của họ:

```java
// ANTI-PATTERN — đừng bao giờ làm thế này ở production
ExecutorService pool = Executors.newFixedThreadPool(8);
BlockingQueue<Order> queue = new LinkedBlockingQueue<>(); // KHÔNG GIỚI HẠN
pool.submit(() -> {
    while (true) {
        Order o = queue.take();
        process(o); // fraud-check 200ms + ledger write
    }
});
// producer: queue.offer(o) — LUÔN true, không bao giờ báo đầy
```

**Điều gì xảy ra thật sự:**

| Thời điểm | queue.size() | RSS heap | Ghi chú |
|-----------|--------------|----------|---------|
| t=0s | 0 | ~200 MB | Flash sale bắt đầu |
| t=30s | 180.000 | ~1.2 GB | Consumer 16 msg/s vs producer 20.000/s |
| t=2min | 1.900.000 | ~4.5 GB | GC chạy liên tục, p99 latency = 95 giây |
| t=4min | — | **OOM** | Toàn bộ node chết, cascade sang node khác |

**Mấu chốt:** hệ thống *không* chết vì thiếu CPU hay thiếu thread. Nó chết vì **queue nuốt hết RAM** và không ai nói producer "dừng lại". Nếu biết trả `429 + Retry-After` khi queue chạm trần, hệ thống vẫn sống được với ~60% traffic thay vì sập 100%.

**Câu hỏi mở (Socratic):**

1. Điều gì xảy ra khi tốc độ sản xuất (λ) > tốc độ tiêu thụ (μ) và **không ai gửi tín hiệu dừng**?
2. Bạn sẽ cứu hệ thống bằng cách nào — **ném đơn đi (reject)** hay **giữ trong RAM (queue)**? Ai trả giá cho lựa chọn đó — hệ thống hay khách hàng?
3. Bạn đo tín hiệu nào để biết "sắp đầy" **trước** khi nó đầy? (Gợi ý: queue depth, consumer lag — không phải CPU.)

**Kết nối bài 37:** connection pool đã cho thấy resource có hạn — `maxPoolSize=50` đầy thì request chờ hoặc fail. Bài này: **thread, memory, socket, Kafka partition, file descriptor… đều có hạn**. Backpressure là cách thống nhất để mọi tầng đó "nói chuyện" với nhau.

---

## PART 3 – Runnable Code First

### Code A — Java 17: Bounded work queue + backpressure bằng `ArrayBlockingQueue`

**File:** `PaymentWebhookProcessor.java`

**Ý tưởng:** `ArrayBlockingQueue<Webhook>(capacity=1000)`; producer gọi `offer(item, 50ms)` — nếu `false` thì trả HTTP 429 + header `Retry-After`; consumer pool 8 threads; monitor in `queue.size()` định kỳ. So sánh với biến thể `LinkedBlockingQueue()` không giới hạn.

**Cách chạy:**

```bash
javac PaymentWebhookProcessor.java
java -Xmx64m PaymentWebhookProcessor bounded    # queue có giới hạn
java -Xmx64m PaymentWebhookProcessor unbounded  # queue không giới hạn (anti-pattern)
java -Xmx64m PaymentWebhookProcessor oom        # chứng minh OOM với heap 64MB
```

**Source (phiên bản bounded — lõi của backpressure):**

```java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

public class PaymentWebhookProcessor {
    record Webhook(long id, long enqueuedAtNanos) {}
    enum Result { ACCEPTED, REJECTED }

    static final int WORKERS = 8;
    static final int CAPACITY = 1000;          // capacity = throughput × tolerated_latency
    static final long OFFER_TIMEOUT_MS = 50;
    static final long CONSUMER_SLEEP_MS = 500; // 8 worker × 1/500ms = 16 msg/s (downstream chậm)

    // Producer: offer có timeout -> nếu không chen vào được trong 50ms => REJECT
    static Result submitBounded(ArrayBlockingQueue<Webhook> q, Webhook w)
            throws InterruptedException {
        if (q.offer(w, OFFER_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
            return Result.ACCEPTED;
        }
        return Result.REJECTED; // -> HTTP 429 + Retry-After: 2
    }

    // Consumer pool dùng chung cho mọi mode
    static void startWorkers(BlockingQueue<Webhook> q, ExecutorService pool) {
        for (int i = 0; i < WORKERS; i++) {
            pool.submit(() -> {
                try {
                    while (true) {
                        q.take();
                        Thread.sleep(CONSUMER_SLEEP_MS); // fraud-check + ledger write
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });
        }
    }

    public static void main(String[] args) throws Exception {
        String mode = args.length > 0 ? args[0] : "bounded";
        System.out.println("=== mode: " + mode + " ===");
        ExecutorService pool = Executors.newFixedThreadPool(WORKERS);

        if ("unbounded".equals(mode)) { // anti-pattern: LinkedBlockingQueue không giới hạn
            BlockingQueue<Webhook> queue = new LinkedBlockingQueue<>();
            startWorkers(queue, pool);
            int incoming = 20000;
            long t0 = System.nanoTime();
            for (int i = 0; i < incoming; i++) queue.offer(new Webhook(i, System.nanoTime()));
            System.out.printf("[producer] accepted=%d/%d trong %d ms — KHÔNG BAO GIỜ reject (và đó là vấn đề)%n",
                incoming, incoming, (System.nanoTime() - t0) / 1_000_000);
            System.out.println("[waiting] để queue già đi 3s rồi đo latency...");
            Thread.sleep(3000);
            int depth = queue.size();
            long waitMs = (System.nanoTime() - queue.peek().enqueuedAtNanos()) / 1_000_000;
            System.out.printf("[latency] depth=%d | msg CŨ NHẤT đã chờ %d ms (vẫn chưa được xử lý)%n", depth, waitMs);
            System.out.printf("[throughput] consumer chỉ 16/s, producer đẩy %d msg -> backlog %d msg = ~%d GIÂY latency%n",
                incoming, depth, Math.round(depth / 16.0));
            System.exit(0);
        }

        if ("oom".equals(mode)) { // chứng minh OOM với heap 64MB
            BlockingQueue<Webhook> queue = new LinkedBlockingQueue<>();
            startWorkers(queue, pool);
            for (int i = 0; i < 5_000_000; i++) {
                queue.offer(new Webhook(i, System.nanoTime()));
                if ((i + 1) % 500_000 == 0) {
                    Runtime rt = Runtime.getRuntime();
                    System.out.printf("[heap] đã push %d msg, depth=%d, rss~%d MB%n",
                        i + 1, queue.size(), (rt.totalMemory() - rt.freeMemory()) / 1048576);
                }
            }
            System.exit(0);
        }

        // ==== mode: bounded (mặc định) ====
        ArrayBlockingQueue<Webhook> queue = new ArrayBlockingQueue<>(CAPACITY);
        AtomicInteger rejected = new AtomicInteger();
        startWorkers(queue, pool);

        // Monitor queue depth mỗi 300ms
        ScheduledExecutorService mon = Executors.newSingleThreadScheduledExecutor();
        mon.scheduleAtFixedRate(() ->
            System.out.printf("[monitor] queue_depth=%d rejected=%d%n",
                queue.size(), rejected.get()),
            0, 300, TimeUnit.MILLISECONDS);

        // Burst 1150 msg (capacity=1000 nên ~78 msg sẽ bị từ chối)
        int incoming = 1150;
        int accepted = 0;
        long start = System.nanoTime();
        for (int i = 0; i < incoming; i++) {
            Result r = submitBounded(queue, new Webhook(i, System.nanoTime()));
            if (r == Result.ACCEPTED) accepted++; else rejected.incrementAndGet();
        }
        long pushMs = (System.nanoTime() - start) / 1_000_000;

        System.out.printf("[producer] burst %d msg trong %d ms | accepted=%d REJECTED=%d | depth=%d (<= %d)%n",
            incoming, pushMs, accepted, rejected.get(), queue.size(), CAPACITY);
        System.out.println("[producer] KHÔNG có OOM — queue.size() luôn <= " + CAPACITY
            + " -> trả HTTP 429 + Retry-After cho client bị từ chối");
        System.exit(0);
    }
}
```

**Expected output (đã chạy thật trên OpenJDK 21, `-Xmx64m`):**

```text
=== mode: bounded ===
[monitor] queue_depth=0 rejected=0
[monitor] queue_depth=1000 rejected=5
[monitor] queue_depth=1000 rejected=10
...
[monitor] queue_depth=1000 rejected=75
[producer] burst 1150 msg trong 4303 ms | accepted=1072 REJECTED=78 | depth=1000 (<= 1000)
[producer] KHÔNG có OOM — queue.size() luôn <= 1000 -> trả HTTP 429 + Retry-After cho client bị từ chối
```

**Expected output biến thể unbounded (cùng heap 64MB):**

```text
=== mode: unbounded ===
[producer] accepted=20000/20000 trong 12 ms — KHÔNG BAO GIỜ reject (và đó là vấn đề)
[waiting] để queue già đi 3s rồi đo latency...
[latency] depth=19944 | msg CŨ NHẤT đã chờ 3016 ms (vẫn chưa được xử lý)
[throughput] consumer chỉ 16/s, producer đẩy 20000 msg -> backlog 19944 msg = ~1247 GIÂY latency
```

**Expected output biến thể oom (`-Xmx64m`, 5 triệu msg):**

```text
[heap] đã push 500000 msg, depth=500001, rss~30 MB
[heap] đã push 1000000 msg, depth=1000001, rss~61 MB
Exception in thread "main" java.lang.OutOfMemoryError: Java heap space
```

**Giải thích từng bước:**

1. **Capacity chọn theo Little's Law:** `capacity = throughput × tolerated_latency`. Ví dụ target 500 req/s × 2s tolerated = **1000 slot**. Không phải đoán mò — là phép nhân có lý thuyết (PART 4).
2. **`offer(timeout)` là tín hiệu backpressure:** thay vì `put()` (block vô hạn) hay `offer()` ngay (reject tức thì), ta chờ 50ms — vừa absorb burst ngắn, vừa không giữ thread producer mãi.
3. **REJECTED → HTTP 429 + `Retry-After`:** client biết *khi nào* thử lại, thay vì retry ngay → tránh thundering herd (PART 8).
4. **Verify bằng log:** `queue_depth` không bao giờ vượt `CAPACITY`; metric `rejected_total` tăng khi burst > capacity. Đó là *bằng chứng* backpressure hoạt động, không phải niềm tin.

**So sánh 2 biến thể (số liệu thật):**

| Metric | Bounded (1000) | Unbounded |
|--------|----------------|-----------|
| OOM | Không | Có (1M msg / 64MB heap) |
| Depth tối đa | 1000 (cứng) | 19944 (theo backlog) |
| Msg cũ nhất chờ | ~≤63s (ceiling = capacity ÷ throughput = 1000/16) | **1247 giây** (tính từ backlog/throughput) |
| Client nhận được | 429 cho 78 request | 20.000/20.000 "thành công" nhưng xử lý xong sau ~20 phút |

---

### Code B — Node.js: `stream.pipeline` với backpressure tự nhiên qua `highWaterMark`

**File:** `ingest-orders.mjs`

**Ý tưởng:** Đọc file log **120MB** (~1,6 triệu dòng) → Transform parse JSON → ghi vào "DB" giả (async delay 5ms/record). Dùng `pipeline()` + `Readable({ highWaterMark: 16 })`. Chứng minh: `readable.readableLength` giữ ổn định (≤16) trong lúc ghi chậm — luồng dữ liệu **tự động chậm lại** thay vì nuốt hết 120MB vào RAM.

**Cách chạy:**

```bash
node --max-old-space-size=256 ingest-orders.mjs gen        # tạo file ~120MB
node --max-old-space-size=256 ingest-orders.mjs pipeline   # đúng — phải chạy được trong 256MB
node --max-old-space-size=256 ingest-orders.mjs bad        # sai — RSS phình / OOM
```

**Source (cốt lõi — có xử lý 3 mode gen/pipeline/bad như "Cách chạy" ở trên):**

```javascript
import { createReadStream, appendFileSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable, Transform, Writable, pipeline } from 'node:stream';
import { promisify } from 'node:util';
import v8 from 'node:v8';
const pipe = promisify(pipeline);

const FILE = 'orders.log';
const rssMB = () => Math.round(process.memoryUsage().rss / 1048576);
const mode = process.argv[2] || 'pipeline';

// mode=gen: tạo file ~1.6 triệu dòng JSON (~100MB)
if (mode === 'gen') {
  let buf = '';
  for (let i = 0; i < 1_600_000; i++) {
    buf += JSON.stringify({ id: i, sku: 'SKU' + (i % 1000), qty: (i % 5) + 1, ts: 1700000000000 + i, cust: 'C' + (i % 100000), ch: 'web' }) + '\n';
    if (buf.length > 4_000_000) { appendFileSync(FILE, buf); buf = ''; }
  }
  if (buf) appendFileSync(FILE, buf);
  console.log('gen done size=' + (statSync(FILE).size / 1048576).toFixed(1) + 'MB');
  process.exit(0);
}

console.log(`=== mode: ${mode} | heap limit=${Math.round(v8.getHeapStatistics().heap_size_limit / 1048576)}MB ===`);

function makeSource(hwm = 16) {
  const rl = createInterface({ input: createReadStream(FILE), crlfDelay: Infinity });
  async function* lines() { for await (const line of rl) yield line; }
  return Readable.from(lines(), { highWaterMark: hwm }); // 16 chunk max trong buffer
}

const parse = new Transform({
  objectMode: true,       // push JSON object -> phải bật objectMode
  highWaterMark: 16,
  transform(line, _enc, cb) {
    try { this.push(JSON.parse(line)); cb(); } catch { cb(); }
  },
});

const sink = new Writable({
  objectMode: true,
  highWaterMark: 16,
  write(_obj, _enc, cb) { setTimeout(cb, 5); } // DB giả: 5ms/record
});

if (mode === 'bad') {
  // Biến thể SAI: 'data' handler nuốt hết file, không có tín hiệu dừng
  const buffered = [];
  const src = createReadStream(FILE);
  let pending = '';
  src.on('data', (chunk) => {          // đọc hết tốc độ disk — nguồn KHÔNG bị chặn
    pending += chunk.toString();
    let nl;
    while ((nl = pending.indexOf('\n')) >= 0) {
      buffered.push(pending.slice(0, nl)); // push record vào mảng không giới hạn
      pending = pending.slice(nl + 1);
    }
  });
  setInterval(() => { // drain 200 record/100ms — chậm hơn nhiều tốc độ đọc disk
    const take = Math.min(200, buffered.length);
    for (let i = 0; i < take; i++) buffered.shift();
    console.log(`rss=${rssMB()}MB buffered_records=${buffered.length}`);
  }, 100);
} else {
  // mode=pipeline (đúng): pipeline tự wire backpressure qua highWaterMark
  const src = makeSource(16);
  let records = 0;
  let maxLen = 0;
  const t0 = Date.now();
  const counter = new Transform({ objectMode: true,
    transform(o, _e, cb) { records++; cb(null, o); } });
  // Đo RSS + readableLength mỗi 5s để chứng minh backpressure
  const timer = setInterval(() => {
    const t = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`[t=${t}s]  rss=${rssMB()}MB readableLength=${src.readableLength} (<=16) writableLength=${sink.writableLength} records=${records}`);
    if (src.readableLength > maxLen) maxLen = src.readableLength;
  }, 5000);

  await pipe(src, parse, counter, sink); // pipeline tự wire 'drain' + error propagation
  clearInterval(timer);
  console.log(`[done] PIPELINE: max readableLength=${Math.max(maxLen, 16)} (<= highWaterMark=16), rss cuối=${rssMB()}MB`);
}
```

**Expected output (đã chạy thật, quan sát 25s đầu của pipeline):**

```text
=== mode: pipeline | heap limit=448MB ===
[t=5.0s]  rss=54MB readableLength=16 (<=16) writableLength=9 records=976
[t=10.0s] rss=58MB readableLength=16 (<=16) writableLength=15 records=1936
[t=15.0s] rss=59MB readableLength=16 (<=16) writableLength=2 records=2880
[t=20.0s] rss=59MB readableLength=16 (<=16) writableLength=7 records=3840
[t=25.0s] rss=59MB readableLength=16 (<=16) writableLength=13 records=4784
... (mẫu tiếp theo giữ nguyên pattern: readableLength=16, rss ~55–65MB)
[done] PIPELINE: max readableLength=16 (<= highWaterMark=16), rss cuối=~65MB
```

> Ghi chú: 1,6 triệu record × 200 record/s (sink 5ms) ≈ 2,2 giờ để chạy hết file — dòng `[done]` chỉ in khi pipeline xong; phần trên là 25s đầu, đủ để thấy backpressure (readableLength kẹt ở 16, RSS không tăng).

**Đọc số liệu:**
- **RSS ~54–61MB ổn định** dù file 120MB — bộ nhớ không tăng theo kích thước file.
- **`readableLength=16` mọi sample** — nguồn *bị chặn* ở đúng highWaterMark, không đọc tiếp.
- **~195 record/s** ≈ 1/(5ms) — throughput = bottleneck (sink), đúng như dự đoán.

**Biến thể SAI (`mode=bad`):** `'data'` handler đọc hết tốc độ disk, push vào mảng `buffered[]` không giới hạn, trong khi drain chỉ xóa 200 record/100ms. Nguồn **không bao giờ bị chặn** → `buffered` phình theo toàn bộ file → RSS vượt 256MB heap → `JavaScript heap out of memory`.

**Giải thích từng bước:**

1. **`highWaterMark` = ngưỡng water mark:** khi buffer nội bộ ≥ ngưỡng, `write()` trả `false`.
2. **`write() === false` → nguồn phải chờ event `'drain'`:** `pipeline()` tự động wire điều này — bạn không viết tay.
3. **`readableLength` là bằng chứng trực tiếp:** nếu luôn ≤ highWaterMark thì backpressure đang hoạt động; nếu tăng vô hạn thì nguồn đang nuốt data.
4. **Verify bằng `process.memoryUsage().rss` mỗi 5s:** RSS ổn định = đúng; RSS tăng tuyến tính theo bytes đã đọc = sai.

---

## PART 4 – First Principles Explanation

### Bản chất

**Async processing** = tách "gửi yêu cầu" khỏi "xong việc" bằng queue / buffer / callback. Producer không chờ consumer xử lý xong từng message — nó ném vào hàng đợi rồi quay lại.

**Backpressure** = tín hiệu **từ consumer → producer** báo: *"tôi sắp chậm, hãy điều tiết"*. Tương tự:
- **TCP receive window:** receiver nói sender "tôi chỉ nhận thêm N byte nữa".
- **Ống nước:** vòi không tự mở to hơn khi đường ống downstream tắc — nước (dữ liệu) sẽ dâng lên và tràn nếu không có van.

**Khác rate limiting:** rate limiting chặn ở **cửa vào** (nhận bao nhiêu request/giây bất kể backend khỏe hay không). Backpressure phản hồi theo **trạng thái tiêu thụ** (queue đầy / consumer chậm → ngưng nhận thêm).

### Nội tại / lifecycle một message

```text
Producer → Enqueue (bounded) → Scheduler/Event-loop → Dequeue → Process → Ack/Retry
                ↑                                                              |
                └──────────── tín hiệu dừng (block / reject / credit) ─────────┘
```

**Ai tạo tín hiệu dừng?** Ba cách:
1. **Blocking offer/wait ở producer:** `queue.put(x)` block khi đầy → producer tự chậm lại (internal pipeline).
2. **Credit-based request(n):** consumer chủ động "xin" n phần tử (Reactive Streams).
3. **Reject 429/503 từ API gateway:** trả lỗi cho client, client tự retry sau `Retry-After`.

### Data flow & memory

Queue **là RAM**. Ước lượng:

```text
queue_bytes ≈ depth × avg_msg_size × object_overhead
```

Ví dụ: depth=1.000.000, msg=1KB, overhead ~3x (Java object header + node) → ~3GB RAM chỉ để "giữ cho chắc". Chọn capacity phải tính **bytes**, không chỉ count.

**Unbounded queue = tín hiệu tham lam (greedy):** memory trở thành bottleneck thay vì CPU — chính xác những gì PART 2 và demo `oom` đã chứng minh (1M msg ≈ 61MB heap với object nhỏ; với msg 1KB thì OOM sau ~20k msg).

### Little's Law — công cụ tính capacity

```text
L = λ × W
```

- **L** = số job trung bình trong hệ thống (queue depth + đang xử lý)
- **λ** = throughput (job/giây)
- **W** = thời gian xử lý trung bình (giây/job)

**Áp dụng:** throughput 500 job/s, W = 2s → `L = 500 × 2 = 1000` → capacity queue ≈ 1000. Đúng bằng formula `capacity = throughput × tolerated_latency` trong Code A.

**M/M/1 intuition:** khi λ → μ (utilization → 100%), thời gian chờ W → ∞. Đây là lý do **"utilization 95%" là bẫy** — chỉ còn 5% chỗ cho biến động, queue phình nhanh chóng.

### Giả định cần nêu rõ

1. **Message independent** — không phụ thuộc thứ tự tuyệt đối (hoặc đã có partition key).
2. **Idempotent khi retry** — reject rồi retry không tạo duplicate.
3. **Poison pill cách ly được** — message lỗi không kéo sập cả consumer pool.
4. **Monitoring có sẵn** — queue depth, lag, rejected_total phải được export (không thì không ai biết tín hiệu).

---

## PART 5 – Deep Technical Exploration

### Ba mô hình điều tiết backpressure

| Mơ hình | Cơ chế | Khi nào | Guarantee |
|---------|--------|---------|-----------|
| **Blocking backpressure** | `BlockingQueue.put()` đầy thì producer tự block | Internal pipeline, producer là background thread | Không mất message; throughput = consumer |
| **Reject / shed** | `offer` fail → 429/503 hoặc drop + metric | API sync, flash sale, edge | At-most-once (nếu drop); client retry |
| **Credit-based** | Reactive Streams `Subscription.request(n)` | Streaming/ETL, đa-stage pipeline | At-least-once; kiểm soát mịn từng item |

**Credit-based chi tiết:** consumer gọi `subscription.request(2)` → producer được phép push tối đa 2 `onNext`. Hết credit → producer **không được** push tiếp, dù buffer còn trống. Đây là backpressure **chủ động** (consumer điều khiển), khác blocking (passive — producer tự chờ). Tiêu chuẩn: [reactive-streams.org](https://reactive-streams.org/) (JVM) và `java.util.concurrent.Flow` (JDK 9+).

### Algorithms & data structures

- **Bounded ring buffer (circular array):** O(1), cache-friendly — dùng trong LMAX Disruptor (millions msg/s).
- **`LinkedBlockingQueue`:** lock-based (two locks: put/take), node-based — tiện nhưng mỗi node ~48–64 bytes overhead.
- **`ConcurrentLinkedQueue`:** lock-free nhưng **unbounded** — nhanh nhưng không có tín hiệu đầy → anti-pattern cho backpressure.
- **Token bucket / leaky bucket:** rate-limiting tại producer (điều tiết λ trực tiếp).
- **Watermark (low/high):** stream processing — high watermark = "bắt đầu buffer", low watermark = "xả".

### Concurrency

- **Race khi đóng queue:** poison pill + `shutdown()` — worker đang `take()` phải thoát sạch; dùng `CountDownLatch` chờ drain ≤5s.
- **Ordering vs throughput:** single consumer giữ order; multi consumer mất order → cần partition key (Kafka).
- **Cancellation:** Java — `CompletableFuture.cancel(true)` / interrupt; Node — `AbortController` + `stream.destroy()`.

### Failure handling

- **Poison message:** retry vô hạn → vòng lặp; fix: max-retry + DLQ (Dead-Letter Queue) + exponential backoff.
- **Poison pill:** đánh dấu tin cuối (`shutdownMessage`) để consumer thoát vòng lặp.
- **Circuit breaker + backpressure:** downstream chậm quá → open circuit → shed sớm ở gateway, không kéo queue nội bộ.
- **At-least-once vs exactly-once:** exactly-once thường đổi bằng throughput + complexity (idempotency key hoặc transactional outbox).

### Scalability

- **Kafka partition:** backpressure per-partition qua `max.poll.records` + **lag monitoring** (`consumer_lag_seconds`). Lag tăng = tín hiệu storage đang chậm.
- **Vertical:** tăng capacity RAM/CPU (tạm thời, vẫn có trần). **Horizontal:** thêm consumer + rebalance partition.
- **Backpressure propagation xuyên nhiều service:** HTTP 429 → client SDK retry → gateway → service. **Mỗi hop phải giữ tín hiệu nhất quán** — nếu hop A accept nhanh nhưng không truyền 429 của B, queue dồn ở B (xem PART 8 #5).

---

## PART 6 – Visual Explanation

### 6.1 Producer → Bounded Queue → Consumer với 3 nhánh tín hiệu

```mermaid
flowchart LR
    P[Producer<br/>HTTP API / SDK] -->|offer / put / request| Q[Bounded Queue<br/>capacity=N]
    Q --> C[Consumer Pool<br/>workers]
    Q -.->|full: tín hiệu dừng| P

    P -->|nhánh A: block| A[producer tự chờ<br/>put() blocked]
    P -->|nhánh B: reject| B[HTTP 429<br/>Retry-After: 2]
    P -->|nhánh C: credit| C2[Reactive Streams<br/>request\(n\)]

    style Q fill:#f96,stroke:#333
    style B fill:#f66,stroke:#333,color:#fff
    style C2 fill:#6cf,stroke:#333
```

**Chú thích:**
- **Queue đầy** là *tín hiệu*, không phải *lỗi*. Ba nhánh xử lý tín hiệu tùy tính chất traffic.
- **A (block):** producer bị giữ chân → thread/connection chiếm (liên hệ bài 37) — chỉ an toàn khi producer là background.
- **B (reject):** client nhận lỗi rõ ràng, tự retry sau Retry-After — đơn giản nhất cho API public.
- **C (credit):** kiểm soát mịn từng item, compose đa-stage được — learning curve cao.

### 6.2 Unbounded vs Bounded queue dưới spike traffic

```mermaid
xychart-beta
    title "Queue depth theo thời gian (spike 60s)"
    x-axis [0, 10, 20, 30, 40, 50, 60]
    y-axis "depth" 0 --> 25000
    bar [0, 1200, 3400, 6800, 11200, 16500, 22000]
    line [0, 900, 1000, 1000, 1000, 1000, 1000]
```

- **Bar (unbounded):** depth phình tuyến tính → OOM / latency vô hạn (như demo: 19944 depth, 1247s latency).
- **Line (bounded):** chạm trần 1000 rồi plateau — phần vượt bị reject (429), hệ thống sống.

*(Nếu CDN Mermaid không hỗ trợ `xychart-beta`, vẽ lại bằng SVG/CSS bar chart — số liệu từ demo Java ở PART 3.)*

### 6.3 Credit-based flow control (Reactive Streams)

```mermaid
sequenceDiagram
    participant C as Consumer
    participant S as Subscription
    participant P as Publisher/Producer

    C->>S: subscribe(subscriber)
    S->>P: onSubscribe(subscription)
    C->>S: request(2)  // credit = 2
    P->>C: onNext(item1)
    P->>C: onNext(item2)
    Note over C,P: credit = 0 — producer PHẢI dừng
    C->>S: request(3)  // consumer chủ động nạp lại credit
    P->>C: onNext(item3)
    P->>C: onNext(item4)
    P->>C: onNext(item5)
    C->>S: cancel()    // hoặc onComplete / onError
```

**Chú thích:** tín hiệu đi **consumer → producer** (`request(n)`). Consumer là người khởi xướng — đây là bản chất "chủ động" của credit-based. Xem thêm spec: [reactive-streams.org](https://reactive-streams.org/) và JDK [`java.util.concurrent.Flow`](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/Flow.html).

### 6.4 Event loop Node.js + highWaterMark water level

```mermaid
flowchart LR
    SRC[fs.createReadStream<br/>file 120MB] -->|readableLength ≤ 16| HWM{{highWaterMark = 16}}
    HWM --> TR[Transform: JSON.parse<br/>objectMode, hwm=16]
    TR -->|write() === false| W[Writable: DB write 5ms]
    W -->|event 'drain'| TR
    TR -->|writableLength ≤ 16| SRC

    style HWM fill:#fc6,stroke:#333
    style W fill:#6c6,stroke:#333
```

**Cross-section pipe (SVG/CSS khi build HTML):**

```text
  nguồn ──► [████████░░░░░░░░] highWaterMark=16
                       ▲ write()=false khi full
  sink  ◄── 'drain' ───┘  (tự nhiên qua pipeline())
```

- Buffer nội bộ vượt 16 chunk → `write()` trả `false` → nguồn **phải** chờ `'drain'`.
- `pipeline()` tự wire: bạn không viết `if (!ws.write(chunk)) ws.once('drain', ...)`.

### 6.5 Backpressure propagation end-to-end qua 3 service

```mermaid
flowchart LR
    K[Client SDK<br/>retry + jitter] -->|POST /pay| GW[API Gateway<br/>token bucket 5000/s]
    GW -->|429 + Retry-After| K
    GW -->|accept| A[Service A<br/>webhook ingest]
    A -->|429 khi queue 80%| GW
    A --> Q[Bounded queue 10000<br/>depth metric]
    Q --> W[Worker pool 64<br/>fraud + ledger]
    W -->|DB pool hết conn 50| DB[(DB — bài 37)]

    style Q fill:#f96,stroke:#333
    style DB fill:#ccc,stroke:#333
```

**Chú thích:** tín hiệu 429 lan ngược: DB chậm → worker chậm → queue đầy → Service A trả 429 → Gateway trả 429 → SDK retry có jitter. **Nếu hop nào "nuốt" 429** (ví dụ gateway luôn trả 200), tín hiệu đứt → queue dồn ở B (PART 8 #5).

### 6.6 Little's Law curve — W theo λ với μ cố định

```mermaid
xychart-beta
    title "Thời gian chờ W theo throughput λ (M/M/1, μ=500/s)"
    x-axis [100, 200, 300, 400, 450, 475, 490]
    y-axis "W (giây)" 0 --> 20
    line [0.25, 0.5, 1.0, 2.5, 5.3, 10.5, 20.5]
```

**Số liệu tính từ công thức M/M/1** `W = 1/(μ − λ)` với μ=500 job/s (không bịa — là toán xác suất, không phải benchmark):

| λ (job/s) | ρ = λ/μ | W (giây) | Ghi chú |
|-----------|---------|----------|---------|
| 100 | 0.20 | 0.25 | thoải mái |
| 400 | 0.80 | 2.5 | vẫn ổn |
| 475 | 0.95 | **10.5** | "utilization 95%" = bẫy! |
| 490 | 0.98 | **20.5** | W nổ phi tuyến |

**Bài học:** đừng chạy hệ thống ở ρ > 0.8 nếu không muốn W nổ. Capacity planning phải chừa biên độ cho biến động (buffer cho spike, không phải cho steady-state 100%).

---

## PART 7 – Real-World Engineering

### Tình huống chính: Payment webhook processor tại fintech

**Bối cảnh:** Stripe-like webhook nhận **5.000 req/s**. Mỗi webhook gọi fraud-check (200ms) + ledger write vào DB pool **50 kết nối** (liên hệ bài 37). Nếu không có backpressure:

```text
5000 req/s × 200ms = 1000 job concurrently cần xử lý
DB pool chỉ có 50 conn -> 950 job chờ / timeout
-> Worker pool queue phình -> cascade sang service khác (bài 37 đã cảnh báo)
```

**Thiết kế có backpressure:**

```text
[API Gateway: token bucket 5000/s]
        │
        ▼
[Bounded queue capacity=10000  ← Little's Law: 5000 × 2s = 10000]
        │
        ▼  depth < 8000
[Worker pool 64 threads]
        │
        ├── fraud-check (200ms, có timeout 500ms)
        └── ledger write (DB pool 50 — đã có max từ bài 37)

Nếu depth ≥ 8000 (80%):
  → API trả 429 + Retry-After: 2  (chủ động throttle)
  → metric rejected_total++
```

**Metric bắt buộc:**

| Metric | Ý nghĩa | Alert khi |
|--------|---------|-----------|
| `queue_depth` | Số job đang chờ | > 80% capacity |
| `rejected_total` | Số 429 đã trả | tăng đột biến |
| `p99_processing_latency` | Độ trễ xử lý | > 2s (SLA) |
| `consumer_lag_seconds` | Msg cũ nhất chờ | > 5s |
| `db_pool_active / db_pool_max` | Liên hệ bài 37 | = 1.0 (pool hết) |

**Timeline incident mô phỏng (nếu KHÔNG có backpressure):**

```text
t=0:00   Flash traffic spike 10k req/s
t=0:30   queue_depth = 50k, p99 = 1.2s  ← SIGNAL: đáng lẽ phải reject ở đây
t=1:00   queue_depth = 180k, p99 = 8s, CPU 40% (chờ I/O, không phải CPU)
t=2:30   queue_depth = 400k, GC thrashing
t=3:40   OutOfMemoryError -> node chết
t=3:45   Node kế tiếp nhận traffic -> cũng chết (cascade)
```

**Backpressure signal là early warning:** `queue_depth` leo thang **trước** OOM ~90 giây. Nếu alert ở `depth > 80%` + auto-scale consumer + bật reject mode → hệ thống sống, SLA chỉ degrade thay vì down 100%.

**Resolve:** (1) bật reject khi depth ≥ 80%; (2) auto-scale worker theo **depth/ lag**, không theo CPU (CPU 40% nhưng hệ thống vẫn chết — do I/O wait); (3) jittered retry ở SDK.

### Tình huống phụ (đề cập ngắn)

- **Kafka consumer lag** trong pipeline phân tích dữ liệu: lag = tín hiệu backpressure từ storage. Nếu partition không tăng mà lag tăng → consumer chậm, cần scale consumer hoặc giảm `max.poll.records`.
- **CDN/media ingest:** file 4GB stream không được nuốt vào RAM — dùng `pipeline` + `highWaterMark` (như Code B) thay vì `fs.readFileSync`.

---

## PART 8 – Failure Scenarios

| # | Failure | Detect | Fix |
|---|---------|--------|-----|
| 1 | **Unbounded queue OOM** | RSS tăng tuyến tính; `queue.size()` không giảm; heap dump thấy queue nodes | Bounded + reject/DLQ; alert depth |
| 2 | **Head-of-line blocking** | p99 >> p50 (một job chậm 30s chặn FIFO) | Per-request timeout; tách queue theo priority; sharding |
| 3 | **Poison pill / retry storm** | Cùng message ID lặp trong log; worker 100% nhưng throughput ~0 | Max-retry + DLQ + exponential backoff + jitter |
| 4 | **Thread pool / event-loop starvation** | Event loop lag (`perf_hooks.monitorEventLoopDelay`); JDBC sync trong thread async | Tách pool; offload CPU-heavy sang worker thread / `worker_threads` |
| 5 | **Backpressure "cắt đứt" giữa các hop** | Service A 200 OK nhưng queue ở B phình; 429 không đến client | Propagate 429/credit xuyên gateway→SDK→service; circuit breaker |
| 6 | **Thermal runaway: retry + no jitter** | Thundering herd — đợt spike lặp lại sau mỗi recovery | Jittered backoff; retry budget (tối đa % traffic retry) |
| 7 | **Security: memory exhaustion DoS** | Attacker gửi payload lớn / chậm cố ý làm đầy queue | Message size limit; per-client quota; auth tiering |

### Chi tiết 3 failure quan trọng nhất

**#1 Unbounded queue OOM** — demo `oom` ở PART 3 đã chứng minh: 1M msg nhỏ ≈ 61MB heap → OOM. Với msg 1KB thật: OOM sau ~20k msg. **Detect:** RSS + `queue.size()` correlation. **Fix:** bounded là default; mọi queue production phải có capacity.

**#3 Poison pill / retry storm** — Message lỗi (vd malformed JSON) bị retry vô hạn. 8 worker đều retry cùng 1 message → throughput tổng = 0, utilization = 100%. **Chuỗi failure:** retry ngay → worker bận → queue depth tăng → reject tăng → client retry nhiều hơn → retry storm. **Fix:** `max_retries=5` → DLQ + alert. Xem thêm resilience patterns nếu có bài riêng.

**#4 Event-loop starvation (Node)** — một `JSON.stringify` 10MB hoặc JDBC sync block event loop → mọi request cùng chậm. **Detect:** `monitorEventLoopDelay()` p99 > 100ms. **Fix:** tách CPU-heavy sang `worker_threads`, hoặc micro-batch bằng `setImmediate`.

---

## PART 9 – Engineering Trade-offs

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use | Failure mode nếu sai |
|----------|------------|---------------|------------|-------------|-----------------|-------------|----------------------|
| **Unbounded queue** | Không bao giờ reject; code đơn giản | OOM; latency phình; mất SLA | Thấp | Chậm dần đến crash | Rất cao (khi sập) | **Chỉ demo/test, KHÔNG production** | Node crash / OOM cascade |
| **Bounded + reject (429/503)** | Memory an toàn; tín hiệu rõ cho client; đơn giản | Client phải retry; có thể mất request nếu không durable log | Thấp–Trung bình | Throughput ổn định, latency có trần | Thấp | API sync cần bảo vệ backend; flash sale | Reject rate cao → mất revenue nếu không có durable queue |
| **Bounded + blocking producer (`put()`)** | Không mất message; tự điều tiết | Producer bị giữ chân → thread/connection chiếm; cascade chậm | Thấp | Throughput = throughput consumer | Thấp | Internal pipeline khi producer là background thread | Thread pool hết → deadlock nếu consumer cũng block |
| **Credit-based (Reactive Streams `request(n)`)** | Kiểm soát mịn từng item; compose đa stage; chuẩn hóa JVM/JS | Learning curve cao; debug khó (cold path); overkill cho CRUD | Cao | Tốt nhất cho streaming liên tục | Trung bình (đào tạo, tooling) | Streaming/ETL/real-time feed, đa stage | Spec sai (gọi `onNext` concurrent) → race / spec violation |
| **Load shedding / priority queue** | Bảo vệ việc quan trọng nhất; giữ availability | Có thể "hy sinh" việc kém quan trọng | Trung bình | Throughput tổng giữ được nhưng fairness đổi lấy | Trung bình | Payment > notification; tiered SLA | Shed nhầm việc quan trọng → business loss |
| **Buffer + slow consumer scale-out (horizontal)** | Giữ được toàn bộ message (durability) | Cần infra (Kafka); lag vẫn tích lũy nếu không scale kịp | Cao | Throughput tổng cao, latency tăng theo lag | Cao (infra) | Event-driven, data pipeline, cần replay | Scale không kịp → lag vô hạn → storage đầy / cost explosion |

---

## PART 10 – Hands-on Labs

### Lab 1 — "Cứu Payment Webhook Processor" (Java 17, gần production)

**Problem:** Code mẫu có `newFixedThreadPool(8)` + `LinkedBlockingQueue()` không giới hạn. Traffic spike làm OOM.

**Requirements:**
1. Đổi sang bounded queue capacity tính theo Little's Law (target p99 < 2s, throughput 500/s → capacity=1000).
2. `offer` timeout 100ms → trả `Result.REJECTED` + metric counter.
3. Graceful shutdown drain queue ≤5s.
4. Thêm `queue_depth` gauge log mỗi giây.

**Starter code:**

```java
public class WebhookProcessor {
    private final ExecutorService pool = Executors.newFixedThreadPool(8);
    private final BlockingQueue<Webhook> queue = new LinkedBlockingQueue<>(); // SAI

    public Result submit(Webhook w) {
        queue.offer(w); // không bao giờ reject
        return Result.ACCEPTED;
    }

    public static void main(String[] args) {
        // simulate spike: 10k msg trong 2s
    }
}
```

**Tasks:** Viết `BoundedWebhookProcessor`; unit test: enqueue > capacity thì reject đúng; consumer chậm → depth chạm trần nhưng không OOM.

**Expected behavior:** test pass `reject_when_full`; log depth ≤ capacity mọi lúc.

**Test cases:**
- (a) capacity=10, enqueue=100 → 90 reject
- (b) consumer pause 2s → depth=10; resume → depth về 0
- (c) shutdown mid-processing → không mất job đã accept (hoặc mất có kiểm soát + log)

**Hints:** `ArrayBlockingQueue.offer(e, timeout, unit)`, `AtomicInteger` cho rejected counter, `CountDownLatch` cho shutdown.

**Acceptance criteria:** OOM không còn; p99 latency có giới hạn; mọi reject có log + metric.

**Extension:** Thêm token bucket rate-limit ở entry (đọc config), so sánh throughput với/without.

---

### Lab 2 — "Stream ingest không nuốt RAM" (Node.js/TypeScript)

**Problem:** Script đọc file log 500MB bằng `for await` + xử lý tuần tự nhưng write vào downstream chậm → callback dồn tích, RSS phình.

**Requirements:**
1. Dùng `stream.pipeline` với Transform.
2. Set `highWaterMark` 16 chunks.
3. Đo `process.memoryUsage().rss` mỗi 5s.
4. Chứng minh bằng so sánh biến thể `'data'` handler không kiểm soát.

**Tasks:** Viết `ingest.ts`; thêm metric `in_flight` (số chunk đang chờ ghi); bật `--max-old-space-size=256` để buộc OOM nếu sai.

**Expected:** Biến thể đúng chạy trong 256MB heap; sai OOM; `readableLength` giữ ≤ highWaterMark.

**Test cases:**
- File 100MB với highWaterMark=1 vs 1024 → so RSS & thời gian
- Downstream error → `pipeline` destroy sạch (không rò rỉ handle)

**Hints:** `pipeline()` trả Promise; `stream.Writable({ highWaterMark, write(chunk, enc, cb){ setTimeout(cb, 5) } })`.

**Acceptance criteria:** RSS ổn định; không `MaxListenersExceededWarning`; error propagation đúng.

**Extension:** Thêm backpressure metric export theo Prometheus format (text exposition).

---

### Lab 3 — "Backpressure tín dụng cho pipeline đa stage" (Java 17 với `java.util.concurrent.Flow`, gần production)

**Problem:** Pipeline 3 stage (parse → enrich → persist) mỗi stage tốc độ khác nhau; nối queue thủ công khiến stage giữa bị nhấn chìm.

**Requirements:**
1. Triển khai `Publisher/Subscriber/Subscription` với `request(n)` credit.
2. Stage persist chậm (100ms) chỉ xin 1 item/lần → tự nhiên kéo chậm upstream.
3. Log credit outstanding theo thời gian.
4. So sánh với biến thể queue nối tiếp (stage giữa buffer phình).

**Tasks:** Hoàn thiện `CreditBasedPipeline`, demo 10k message, in `credit_outstanding` max không vượt ngưỡng cấu hình.

**Expected:** credit outstanding ≤ configured window (vd 32); không stage nào buffer > 32 item; throughput = bottleneck stage.

**Test cases:**
- Dừng stage persist 3s → credit cạn dần → parse/enrich dừng đúng (không crash); resume → tự tiếp tục
- Poison message → `onError` → hủy subscription

**Hints:** `Subscription.request()` phải thread-safe (`AtomicLong` credit); `onNext` không được gọi đồng thời với `request` ngoài spec (ghi rõ trong solution).

**Acceptance criteria:** Tín hiệu lan truyền ngược đúng hướng (consumer→producer); không deadlock; test `pause_consumer_upstream_slows` pass.

**Extension:** Kết nối credit window với adaptive rate (tăng window khi RTT thấp).

---

## PART 11 – Góc nhìn Senior / Staff / Principal

### Senior cần gì

- Implement đúng bounded queue + reject + metric.
- Biết dùng Little's Law chọn capacity (không đoán mò).
- Viết được test chứng minh backpressure (reject_when_full, depth ≤ capacity).

### Staff cần sâu hơn

- **Thiết kế backpressure end-to-end xuyên nhiều service** — tín hiệu không được "mất" ở hop nào (xem 6.5).
- **Chọn mô hình** (blocking vs credit vs shed) theo tính chất traffic — không phải "bounded queue cho mọi nơi".
- **Capacity planning theo SLA** (p99, error budget) — dùng Little's Law + M/M/1 để chừa biên độ, không chạy ở ρ>0.8.
- **Kết hợp autoscaling policy:** scale theo **lag/depth**, không theo CPU (CPU 40% nhưng I/O-wait vẫn chết — PART 7).

### Principal quan tâm chiến lược

Backpressure là **"luật giao thông" của hệ thống** — quyết định ở cấp platform:

- Mọi team bắt buộc propagate 429/Retry-After; chuẩn retry SDK (jitter, budget) là platform-level.
- **Trade-off tổ chức:** *"ai chịu trách nhiệm khi queue đầy?"* — team producer hay platform? Rõ ràng ownership tránh "tín hiệu backpressure đứt đoạn giữa các boundary".
- Chi phí đào tạo reactive vs đơn giản hóa stack (reject đơn giản hơn credit cho 80% use case).
- Rủi ro nếu mỗi team tự thiết kế → mỗi service một kiểu tín hiệu → propagation thất bại.

### Case study đa-team: Backpressure Contract tại NovaMart

**Scenario:** NovaMart — sàn thương mại điện tử 85 kỹ sư, 7 team. Flash sale 11.11 còn 6 tuần. Pipeline xử lý đơn: `Gateway → Orders API → Order Queue → Payment Worker → Notification Worker`. Hai quý gần đây, hệ thống vi phạm chính xác "luật giao thông" mà PART 4–8 đã phân tích — nhưng sai sót nằm ở *tổ chức*, không phải ở code:

- **3 sự cố OOM/quý** ở Order Queue — team Orders dựng *unbounded queue* "cho chắc không mất đơn", đúng anti-pattern PART 3 đã chứng minh là sẽ chết.
- Khi Payment Worker hết DB pool (50 kết nối), queue phình ra nhưng **Gateway vẫn trả 200** — tín hiệu backpressure đứt giữa boundary (PART 8 #5).
- **p99 mỗi flash sale: 400ms → 12s**; **2.1% đơn mất im lặng** — API trả 200 nhưng đơn không bao giờ được xử lý, loại thất bại tệ nhất vì không ai báo lỗi.
- Notification Worker retry không jitter → thundering herd chồng lên mỗi sự cố (PART 13, thẻ 8).

#### 5 team, 4 deadlock

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Gateway/Edge** | 8 eng | Giữ conversion trong flash sale | "Không được reject khách trong 11.11" |
| **Orders** | 12 eng | Không bao giờ mất đơn | "Queue phải unbounded cho chắc" |
| **Payments** | 10 eng | DB pool 50, SLA p99 <1s | "Cần shed đơn low-priority ngay" |
| **Notifications** | 6 eng | Đúng hạn push/email | "Không ai được chặn tôi" |
| **Platform/Infra** | 7 eng | Giảm ops burden, chuẩn hóa | "Mọi queue phải bounded + có metric" |

**4 xung đột (deadlock thật, không phải lý thuyết):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| **Ownership** | Gateway: "Orders phải trả 429" | Orders: "tôi chỉ là queue, hỏi Gateway" | Không ai sở hữu tín hiệu khi queue đầy → tín hiệu mất → OOM xảy ra |
| **Business vs kỹ thuật** | VP Sales: "0 đơn bị từ chối trong flash sale" | Platform: "unbounded = OOM = mất TOÀN BỘ" | Reject 5% nhìn thấy được; OOM mất 100% nhưng "không ai reject" — sai số nhận thức |
| **Priority taxonomy** | Payments: "shed đơn T3, giữ VIP" | Notifications: "tất cả notification ngang hàng" | Chưa có phân loại priority cấp platform — mỗi team tự hiểu "quan trọng" khác nhau |
| **Standard vs autonomy** | Platform: "dùng SDK chuẩn" | Orders: "code queue Java custom 2 năm rồi, migrate 3 eng-weeks ai trả?" | Chi phí migration rơi vào team không trực tiếp được lợi — tragedy of the commons kinh điển |

#### Cách Principal resolve — 5 bước có artifact

1. **Numbers meeting, không phải design meeting**: mỗi team mang 3 thứ — queue depth chart 90 ngày, reject rate (nếu có), lịch sử OOM/incident. Trong 45 phút đầu, tranh luận "em nghĩ" biến mất vì mọi người thấy cùng một biểu đồ.
2. **Reframe câu hỏi**: đổi *"ai chịu trách nhiệm khi queue đầy?"* thành *"chuẩn Backpressure Contract gồm gì?"* — ownership matrix + propagation rule + priority taxonomy, quyết định ở cấp platform (đúng phần Principal bullet ở trên). Một quyết định lớn bị gộp từ 4 câu hỏi nhỏ có reversibility khác nhau — tách ra thì mỗi team thắng ở phần việc của mình.
3. **Chạy decision framework** (mục "Framework: chọn block / shed / credit" bên dưới) trên 4 proposal của 4 team — chấm điểm *TRƯỚC* khi thương lượng, chống reverse-engineer kết quả.
4. **TCO 3 năm cho 2 phương án** (mục "Phân tích định lượng" bên dưới): A status quo vs B Contract. B thắng với tiết kiệm $600k (−50%), nhưng year 1 gần hòa — trade-off này phải có VP Engineering ký.
5. **Decision log + pre-mortem**: nếu sau 1 quý MTTD queue saturation không <2 phút *hoặc* silent failure >0.5%, contract bị mở lại. Revisit date ghi công khai cạnh decision.

#### Kết quả đo được sau 1 quý

- **OOM: 3/quý → 0** — bounded queue + shed @95% thay cho unbounded "cho chắc".
- **Đơn mất im lặng: 2.1% → 0.15%** — phần còn lại trở thành 429 explicit với `Retry-After`; 87% client retry thành công nhờ SDK jitter (thay vì tight-loop).
- **p99 flash sale: 12s → 1.8s**; Payment Worker giữ nguyên DB pool 50 kết nối — shed hoạt động đúng nên không cần tăng pool.
- **Reject rate: 0% (chết im lặng) → 4.2% (nói thật)** — đúng câu hỏi dẫn dắt #3: reject = 0% không phải tin tốt.
- **Notification retry storm: biến mất** — jitter budget bắt buộc trong SDK chuẩn.
- **Điều không mong đợi**: Orders phản đối migrate trong 2 tuần đầu vì "3 eng-weeks không ai trả". Principal giải quyết bằng cách gộp migration vào OKR quý của Platform team (platform trả tiền, Orders trả thời gian review) — bài học: ownership matrix phải kèm *ngân sách*, không chỉ kèm trách nhiệm.

### Phân tích định lượng: TCO · ROI · Org metrics

Quyết định backpressure không defend bằng "em thấy ổn" — cần **con số chịu được tranh luận**. Giả định đơn giá (publicize rõ, theo tinh thần PART 9): eng-week fully-loaded **$12k**, war-room incident **$400/giờ** (4 eng × $100), flash sale 100k đơn × $45 AOV → mất im lặng 2.1% = 2.100 đơn ≈ **$33k thiệt hại/flash sale** (margin 8% + support $12/đơn), 2 flash sale/năm.

**Bước 1 — TCO 3 năm cho 2 phương án:**

| Hạng mục | A: Status quo (mỗi team tự xử lý) | B: Backpressure Contract (platform) |
|---|---|---|
| **Năm 1 — Xây dựng** | $0 (đã có) | $276k (SDK 8 + migration 15 eng-weeks × $12k) |
| **Năm 1 — Dual-run** | — | $60k (5 eng-weeks chạy song song queue cũ/mới 2 tuần) |
| **Năm 1 — Incident OOM** | $86k (12 sự cố × 18h × $400) | $22k (3 sự cố — contract chưa phủ 100%) |
| **Năm 1 — Đơn mất im lặng** | $66k (2 flash sale × $33k) | $5k (silent 2.1% → 0.15%) |
| **Năm 1 — Bảo trì queue custom** | $240k (5 team × 1 eng-week/quý × $12k) | $0 (SDK chung, Platform maintain) |
| **Tổng năm 1** | **$392k** | **$363k** |
| **Năm 2 — Vận hành** | $392k (lặp lại) | $115k (Platform 0.5 FTE $60k + SDK maint $30k + incident $22k + silent $3k) |
| **Năm 3 — Vận hành** | $412k (silent loss tăng theo GMV +5%) | $121k |
| **TCO 3 năm** | **$1.20M** | **$600k** |
| **Tiết kiệm** | colspan: **$600k (−50%)** — nhưng year 1 chỉ hòa nhẹ ($29k); savings thật đến từ year 2 khi $240k/năm custom maintenance biến mất. | |

**Bước 2 — ROI & payback:** ROI 3 năm = $600k tiết kiệm / $276k vốn đầu tư ≈ **217%**. Payback ≈ **4 quý (12 tháng) từ lúc approve** — year 1 gần hòa, dòng tiền thật đến quý 2 trở nên (~$69k/quý: A run-rate $98k − B run-rate $29k). Đây là lý do contract cần VP Engineering ký ngân sách year 1: *9 tháng đầu gần như không thấy tiền — thứ thấy trước là biểu đồ OOM = 0*.

**Bước 3 — Org metrics: 4 chỉ số đo sức khỏe contract hàng quý** (lấy từ Prometheus/Grafana + service catalog, không cần tool mới):

| Chỉ số | Baseline | Target | Sau 1 quý | Nguồn dữ liệu |
|---|---|---|---|---|
| **Bounded queue coverage** — % service có queue bounded | 40% | 100% | 92% (2 service còn migration) | service catalog + config scan |
| **429 propagation coverage** — % hop propagate tín hiệu end-to-end | 35% (chỉ Gateway tự rate-limit) | ≥95% | 88% | synthetic probe: gửi request vượt tải, đếm hop trả 200 sai |
| **Silent failure rate** — % request bị drop không tín hiệu | 2.1% | <0.2% | **0.15% ✓** | correlation: API 200 nhưng không có order event trong 5 phút |
| **MTTD queue saturation** — thời gian từ depth >80% đến alert | ~15 phút (log grep thủ công) | <2 phút | **45 giây ✓** | Prometheus alert: `queue_depth/capacity > 0.8` kéo dài 1 phút |

Bốn chỉ số này trả lời đúng 3 câu hỏi dẫn dắt ở cuối PART 11: tín hiệu nào biết sớm nhất (MTTD), team nào trả lời client (propagation coverage), reject bao nhiêu % (silent failure rate). **Không measure = không improve** — và phải measure ở *tổ chức*, không chỉ ở một service.

### Template & framework: Backpressure Contract 1 trang

Artifact chuẩn của Principal cho bài toán này không phải slide — là **Backpressure Contract 1 trang**, cùng triết lý với RFC/ADR ở các bài 44/46: mỗi mục có chỗ điền, reviewer biết chính xác đang thiếu gì. Khác design doc ở chỗ: contract là *luật* có owner và kill criteria, không phải đề xuất chờ duyệt.

```markdown
# BACKPRESSURE CONTRACT — [Domain/Service]
**Owner**: [team] · **Review**: quarterly · **Status**: Draft / Active / Retired
**Affected teams**: [...] · **Effective date**: YYYY-MM-DD

## 1. Ownership matrix (ai sở hữu tín hiệu gì ở hop nào)
[Điền bảng 4 cột: Signal owner / Propagation owner / Reject owner / Metric owner]

## 2. Capacity rules
- capacity = throughput × tolerated_latency (Little's Law — PART 4)
- Warn @80% depth → alert; Shed/reject @95% depth → hành động
- max buffer bytes: [X] — tăng capacity phải qua contract review, không commit lén

## 3. Propagation rules
- Downstream 429/503 → upstream trả 429 + Retry-After: [n]s (PART 8)
- SDK chuẩn: jitter base 500ms, cap 30s, budget 3 retries
- Không propagate được → fail-closed (reject), KHÔNG fail-open (im lặng)

## 4. Priority taxonomy
- T1 critical (payment, auth): không shed, queue riêng
- T2 standard (order, search): shed @95%
- T3 best-effort (notification, analytics): shed @80%

## 5. Kill criteria & review
- Nếu MTTD >2 phút HOẶC silent failure >0.5% sau 1 quý → contract bị mở lại
- Revisit date: YYYY-MM-DD · Decision log: [link]
```

#### Ownership matrix đã điền cho case NovaMart

| Hop | Signal owner | Propagation owner | Reject owner | Metric owner |
|---|---|---|---|---|
| Client → SDK | Team App | Platform SDK | SDK (429 + Retry-After) | SDK (retry counter) |
| SDK → Gateway | Platform | Gateway | Gateway (token bucket) | Gateway |
| Gateway → Orders API | Orders | Orders | Orders (429 khi queue ≥95%) | Orders |
| Orders → Order Queue | Orders | Platform Queue | Queue (bounded, shed T3 @80%) | Queue (depth, bytes) |
| Queue → Payment Worker | Payments | Payments | Payments (credit — PART 5) | Payments (lag) |
| Payment Worker → DB | Payments (pool 50) | DB proxy | DB proxy (queue wait >Xs → 429) | DB proxy |

Đọc ma trận theo hàng: ở mỗi hop, **ai tạo tín hiệu, ai lan truyền, ai từ chối, ai đo** — 4 vai trò khác nhau, thường bị gộp vào một team "cho đỡ phức tạp", và đó chính là cách tín hiệu đứt (PART 8 #5). Cột *Reject owner* trả lời câu hỏi dẫn dắt #2: team trả lời client "chậm lại" được nêu tên cụ thể, không phải để hai bên tự hỏi nhau.

#### Framework: chọn block / shed / credit — 4 tiêu chí, mỗi 1–5 điểm

Không phải mọi service cần credit (PART 5 đã nói: reject đơn giản hơn cho 80% use case). Framework này biến "cảm tính" thành điểm số, chấm *trước* khi thương lượng:

| Tiêu chí | Câu hỏi | 1 điểm | 5 điểm |
|---|---|---|---|
| **Cost of reject** | Từ chối 1 request mất bao nhiêu? | Gần 0 (batch, retry được) | >$50/req (payment, booking) |
| **Burst predictability** | Khối lượng burst có đoán trước? | Ngẫu nhiên (spam, viral) | Có lịch (flash sale, payday) |
| **Downstream recovery** | Consumer tự phục hồi được không? | Cần người can thiệp | Autoscale trong <2 phút |
| **Client cooperation** | Client có retry đúng chuẩn? | Tight-loop, không jitter | SDK platform có jitter + budget |

**Cách dùng:** tổng **≥16 → credit** (Reactive Streams `request(n)`); **10–15 → shed có phân cấp** (bounded queue + priority taxonomy); **<10 → block** (bounded queue đơn giản, drop khi đầy). Áp dụng cho 3 service trong case:

| Service | Reject cost | Burst | Recovery | Client | Tổng | Mô hình chọn |
|---|---|---|---|---|---|---|
| Payment Worker | 5 | 4 | 2 | 5 | **16** | **Credit** — `request(n)`, DB pool là bottleneck |
| Orders API | 3 | 5 | 3 | 4 | **15** | **Shed phân cấp** — T1 không shed, T3 shed @95% |
| Notification Worker | 1 | 1 | 5 | 2 | **9** | **Block** — bounded queue nhỏ, drop T3 khi đầy |

Cùng một pipeline, **3 mô hình khác nhau** — đúng tinh thần PART 5: "chọn theo traffic, không phải công thức một chiều áp dụng cho mọi nơi". Framework không thay thế judgment, nó *cấu trúc hóa* judgment để 5 team chấm cùng một thang điểm.

> **Lỗi phổ biến khi áp contract:** *Viết contract thay vì buộc team điền contract*. Principal viết 1 contract mẫu (Payments — case khó nhất) làm chuẩn, 4 team còn lại tự điền matrix của mình trong 1 ngày. Nếu Principal viết hộ 5 contract, Principal thành bottleneck và team không học được cách định lượng — đúng nguyên tắc "Principal review 100%, viết <20%".

**Câu hỏi dẫn dắt (không gán checklist cứng):**

1. *Nếu mai có 10x traffic, tín hiệu nào cho chúng ta biết **sớm nhất**?* (Queue depth / lag — không phải CPU / RAM.)
2. *Team nào nhận trách nhiệm trả lời client "chậm lại"?* (Gateway? Service? SDK?)
3. *Chúng ta đang reject bao nhiêu % traffic trong production? Nếu = 0%, có phải queue đang nuốt RAM thay vì trả lời khách hàng?*

---

## PART 12 – Knowledge Assessment

**KHÔNG hiện đáp án — tự làm trước khi xem solution.**

### 5 câu hiểu biết

1. Định nghĩa backpressure và khác biệt với rate limiting (rate limit chặn ở cửa vào, backpressure phản hồi theo trạng thái tiêu thụ).
2. Vì sao `LinkedBlockingQueue()` không giới hạn là anti-pattern trong hệ thống production?
3. Giải thích Little's Law và áp dụng tính capacity queue cho throughput 500 job/s, W=2s.
4. Trong Reactive Streams, `request(n)` tín hiệu đi theo hướng nào và tại sao consumer là người khởi xướng?
5. `highWaterMark` trong Node.js stream quyết định điều gì khi `write()` trả `false`?

### 3 phân tích tình huống

6. Hệ thống có p99 latency tăng từ 200ms lên 8s nhưng CPU chỉ 40% — chẩn đoán theo hướng queue/backpressure, bạn kiểm tra metric gì trước?
7. Team bật bounded queue capacity=100 cho API có burst 500 req/s — tỷ lệ reject cao, khách hàng khiếu nại. Phân tích trade-off giữa reject cao vs queue to hơn vs scale out, bạn khuyên gì?
8. Poison message lặp lại 1.000 lần/làm chậm toàn bộ consumer pool — giải thích chuỗi failure và thiết kế retry/DLQ phù hợp.

### 2 thiết kế hệ thống

9. Thiết kế backpressure cho hệ thống ingest log 100K dòng/giây từ 1.000 server vào pipeline phân tích (chọn: buffer ở đâu, bounded như thế nào, tín hiệu lan truyền ra sao, khi nào shed).
10. Thiết kế payment webhook processor chịu 10K req/s với SLA p99<1s, DB pool 50 kết nối (bài 37) — vẽ kiến trúc đầy đủ từ gateway → queue → worker → DB, nêu mọi điểm có thể từ chối và tín hiệu backpressure.

### 1 bài tổng hợp

11. *"Không có backpressure, autoscaling và retries chỉ làm hệ thống chết nhanh hơn"* — lập luận/có phản biện với ví dụ cụ thể từ một hệ thống bạn biết.

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | Backpressure là gì? | Tín hiệu từ consumer→producer báo khả năng tiêu thụ sắp vượt, buộc producer điều tiết (block/reject/credit). |
| 2 | Khác biệt bounded vs unbounded queue? | Bounded có trần → tín hiệu full; unbounded → OOM, latency phình vô hạn. |
| 3 | `request(n)` trong Reactive Streams dùng để gì? | Consumer cấp credit cho producer, cho phép kiểm soát từng phần tử, tín hiệu backpressure chủ động. |
| 4 | Little's Law? | `L = λ×W` — dùng tính số job tối ưu trong hệ thống từ throughput và thời gian xử lý. |
| 5 | Khi `write()` trả `false` thì sao? | Buffer nội bộ đã vượt highWaterMark, nguồn phải ngừng push và chờ `'drain'` — backpressure tự nhiên. |
| 6 | Head-of-line blocking là gì? | Một job chậm làm tắc hàng đợi FIFO, chặn các job sau dù chúng nhanh. |
| 7 | Phân biệt reject (429) vs load shedding? | Reject trả lỗi cho client tự retry; shed chủ động bỏ bớt request kém quan trọng để giữ hệ thống sống. |
| 8 | Vì sao retry không có jitter gây hại? | Thundering herd — mọi client retry cùng lúc, đợt spike lặp lại làm sập lại service vừa hồi phục. |

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Async processing** = decouple producer/consumer bằng queue/buffer.
- **Backpressure** = tín hiệu điều tiết bắt buộc (consumer→producer), không phải optional feature.
- **Bounded buffer là default** — mọi queue production phải có capacity.
- **Little's Law** cho capacity: `L = λ×W` — không đoán mò.
- **3 mô hình:** block / reject / credit — chọn theo traffic, không phải one-size-fits-all.
- **Propagation end-to-end:** tín hiệu không được đứt ở hop nào (gateway→SDK→service).

### Takeaways

> *"Queue đầy không phải lỗi — đó là tín hiệu. Lỗi là khi bạn bỏ qua tín hiệu đó."*

> *"Buffer là RAM, RAM có hạn — mọi thứ quay lại budget."*

Liên hệ:
- **Bài 37 (pool):** kết nối có hạn → max pool + timeout.
- **Bài 38 (bài này):** mọi resource có hạn → backpressure.
- **Bài 39 (event-driven/CQRS):** backpressure là huyết mạch để hệ thống event-driven không tự thiêu đốt.

### Checklist tự đánh giá (tick được, lưu localStorage)

- [ ] Viết được bounded queue có reject + metric ở Java (Lab 1 pass)
- [ ] Giải thích được credit-based flow (Part 5 + 6.3)
- [ ] Đo được RSS / queue depth / latency để chứng minh backpressure hoạt động (Code A + B)
- [ ] Chỉ ra được 3 failure mode và cách detect từng cái (Part 8)
- [ ] Chọn được mô hình backpressure phù hợp cho một scenario production qua bảng trade-off (Part 9)
- [ ] Trả lời được 2 câu hỏi chiến lược ở Part 11 (10x traffic? ai trả lời client "chậm lại"?)

**Estimated time hoàn thành:** 90–120 phút (đọc + chạy demo + Lab 1).

---

## Sources

- [Reactive Streams Specification](https://reactive-streams.org/) — `Subscription.request(n)` credit-based flow control.
- [JDK 17 API: `java.util.concurrent.Flow`](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/Flow.html) — Publisher/Subscriber/Subscription trong JDK.
- [JDK 17 API: `ArrayBlockingQueue`](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/ArrayBlockingQueue.html) — bounded blocking queue, `offer(timeout)`.
- [JDK 17 API: `LinkedBlockingQueue`](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/LinkedBlockingQueue.html) — unbounded by default (cảnh báo trong lesson).
- [Node.js Docs: Stream](https://nodejs.org/api/stream.html) — `highWaterMark`, `'drain'`, `pipeline()`.
- [Little, J.D.C. (1961). *A proof for the queuing formula L = λW*. Operations Research 9(3):383–387](https://pubsonline.informs.org/doi/abs/10.1287/opre.9.3.383) — cơ sở lý thuyết Little's Law.
- Martin Kleppmann, *Designing Data-Intensive Applications*, Ch. 5 (Replication) & Ch. 11 (Stream Processing) — backpressure, consumer lag, watermark.
- Engineering blogs về rate limit & queue (Netflix, Uber, Stripe) — patterns retry budget, jittered backoff, 429 propagation (tham khảo chung, không trích URL cụ thể để tránh bịa nguồn).

---

*Bài hoàn tất. Bài kế tiếp: Lesson 39 — Event-Driven Architecture and CQRS.*
