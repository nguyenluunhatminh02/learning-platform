# Answer Key — Bài 38: Async Processing và Backpressure

> File đáp án cho giảng viên / self-review. KHÔNG sửa HTML.
> Tổng thời gian ước tính toàn bài: 90–120 phút (đọc + demo + Lab 1).

---

## 1. Đáp án PART 12 — Đánh giá kiến thức (11 câu)

### 1.1. Năm câu hiểu biết (1–5)

**Câu 1. Định nghĩa backpressure và khác biệt với rate limiting.**

- **Backpressure**: tín hiệu từ consumer → producer báo "tôi sắp quá tải, hãy điều tiết", phản ứng theo *trạng thái tiêu thụ thực tế* (queue đầy, consumer chậm).
- **Rate limiting**: chặn ở *cửa vào* theo cấu hình tĩnh (X req/s), không quan tâm backend có khỏe hay không.
- **Khác biệt cốt lõi**: rate limit là chính sách (policy), backpressure là tín hiệu phản hồi (feedback signal). Rate limit có thể bật/tắt độc lập với tải; backpressure chỉ xuất hiện khi hệ thống thực sự gần trần.
- **Ví dụ**: Gateway token-bucket 5000/s = rate limit. Service A trả 429 khi `queue_depth ≥ 8000` = backpressure.

**Câu 2. Vì sao `LinkedBlockingQueue()` không giới hạn là anti-pattern trong production?**

- Không có tín hiệu "đầy" → producer luôn nhận `true` → không ai biết hệ thống đang nghẽn.
- Queue = RAM. Khi λ > μ, depth tăng tuyến tính → OOM (demo `oom` trong bài: 1M msg ≈ 61MB heap → crash).
- Latency phình vô hạn: msg cũ nhất chờ `depth / throughput` giây (demo unbounded: 19944 depth / 16 msg/s ≈ 1247s).
- **Ngoại lệ duy nhất**: test/demo, hoặc khi producer tự điều tiết bằng cơ chế khác (credit, rate limit ngoài).

**Câu 3. Little's Law và áp dụng tính capacity queue (throughput 500 job/s, W = 2s).**

- Công thức: `L = λ × W`
  - `L` = số job trung bình trong hệ thống (queue + đang xử lý)
  - `λ` = throughput (job/s)
  - `W` = thời gian xử lý trung bình (s/job)
- Áp dụng: `L = 500 × 2 = 1000` → capacity queue ≈ **1000 slot**.
- **Lưu ý**: đây là *trung bình*. Production phải chừa biên độ cho biến động (thường ×1.2–1.5) và không chạy ở ρ = λ/μ > 0.8 (M/M/1: W nổ phi tuyến khi ρ → 1).

**Câu 4. Trong Reactive Streams, `request(n)` tín hiệu đi theo hướng nào và tại sao consumer khởi xướng?**

- Hướng: **consumer → producer** (ngược chiều dữ liệu).
- Consumer gọi `subscription.request(n)` → cấp cho producer *credit* = n → producer được phép push tối đa n `onNext`.
- **Tại sao consumer khởi xướng**:
  - Consumer biết rõ khả năng tiêu thụ của mình (tốc độ xử lý, bộ nhớ đệm).
  - Producer không thể đoán consumer nhanh/chậm → nếu producer tự quyết định push sẽ hoặc làm tràn consumer (không backpressure) hoặc under-utilize (quá thận trọng).
  - Mô hình *pull-based* (consumer kéo) đảm bảo producer không bao giờ vượt quá khả năng consumer.
- **Chuẩn**: reactive-streams.org, JDK 9+ `java.util.concurrent.Flow`.

**Câu 5. `highWaterMark` trong Node.js stream quyết định điều gì khi `write()` trả `false`?**

- `highWaterMark` = ngưỡng buffer nội bộ (tính bằng bytes hoặc objects nếu `objectMode`).
- Khi `writable.write(chunk)` trả `false` → buffer đã ≥ highWaterMark → nguồn **phải ngừng push** và chờ event `'drain'`.
- `pipeline()` tự động wire logic này → developer không cần viết `if (!ws.write(x)) ws.once('drain', ...)`.
- **Bằng chứng backpressure hoạt động**: `readableLength` luôn ≤ highWaterMark (demo Code B: luôn = 16), RSS ổn định (~55–65MB) dù file 120MB.

---

### 1.2. Ba câu phân tích tình huống (6–8)

**Câu 6. p99 latency tăng 200ms → 8s, CPU chỉ 40% — chẩn đoán theo hướng queue/backpressure.**

**Metric kiểm tra theo thứ tự ưu tiên**:

1. **`queue_depth` / `queue_size`** — nếu tăng tuyến tính trong khi CPU thấp → consumer bị nghẽn ở I/O (DB, network), không phải CPU. Đây là tín hiệu backpressure rõ nhất.
2. **`consumer_lag_seconds`** (msg cũ nhất chờ bao lâu) — nếu > 5s → hệ thống đang "ngập".
3. **`db_pool_active / db_pool_max`** (liên hệ bài 37) — nếu = 1.0 → worker đang chờ kết nối, không phải xử lý. CPU thấp vì thread block ở I/O.
4. **`p50 vs p99`** — nếu p99 >> p50 → head-of-line blocking (một job chậm chặn FIFO).
5. **I/O wait (`iowait` trong `top`)** — xác nhận thread đang chờ disk/network.

**Kết luận mẫu**: CPU 40% + p99 8s + queue depth tăng = classic backpressure scenario. Hệ thống không thiếu CPU; nó thiếu *khả năng tiêu thụ* (DB pool, downstream service). Giải pháp: bounded queue + reject 429 + scale consumer theo depth (không theo CPU).

**Câu 7. Bounded queue capacity=100 cho API burst 500 req/s — reject cao, khách hàng khiếu nại.**

**Phân tích 3 lựa chọn**:

| Lựa chọn | Ưu | Nhược | Khi nào chọn |
|---|---|---|---|
| **Tăng capacity** (vd 100 → 1000) | Giảm reject tức thì | RAM tăng; latency trần tăng theo Little's Law (`W = L/λ`); chỉ là *trì hoãn* vấn đề | Nếu spike ngắn (< 5s) và RAM dư |
| **Scale out consumer** (thêm worker/pod) | Giải quyết gốc rễ | Cần thời gian scale (30s–2min); chi phí hạ tầng | Nếu spike kéo dài, có dự báo |
| **Giữ capacity + cải thiện retry** | Bảo vệ backend; SLA rõ ràng | Khách phải chịu retry | Nếu backend là bottleneck cứng (DB pool 50) |

**Khuyên dùng (theo thứ tự)**:

1. **Tính lại capacity bằng Little's Law**: target p99 < 2s, throughput 500/s → capacity = 1000 (không phải 100). Capacity=100 chỉ chịu được 0.2s latency → quá thấp cho burst.
2. **Thêm token bucket ở gateway** (5000/s) để absorb burst ngắn, kết hợp bounded queue 1000 ở service.
3. **Auto-scale consumer theo `queue_depth`**, không theo CPU. Alert ở depth ≥ 80%.
4. **SDK client phải có jittered retry + Retry-After** — nếu không, 500 req/s burst + retry = thundering herd.
5. **Nếu DB pool là bottleneck cứng** (bài 37): không scale vô hạn. Phải tăng pool size hoặc tối ưu query trước.

**Câu 8. Poison message lặp 1.000 lần làm chậm consumer pool — chuỗi failure và retry/DLQ.**

**Chuỗi failure**:

```
msg lỗi (malformed JSON / DB constraint) 
  → worker xử lý fail 
  → retry ngay (không backoff) 
  → worker bận, không lấy msg khác 
  → queue depth tăng 
  → p99 latency tăng 
  → client retry (không jitter) 
  → thundering herd 
  → throughput = 0, utilization = 100%
```

**Thiết kế retry/DLQ phù hợp**:

1. **Max retry = 5** (cứng, không thỏa hiệp).
2. **Exponential backoff + jitter**: `delay = min(base × 2^attempt + random(0, 1s), 60s)`.
3. **Dead-Letter Queue (DLQ)**: sau 5 lần fail → đẩy sang DLQ (queue riêng, retention 7 ngày) + alert.
4. **Idempotency key**: mỗi msg có `idempotency_key` → retry không tạo duplicate side-effect.
5. **Poison pill detection**: nếu cùng message_id xuất hiện > 3 lần trong 1 phút → auto-DLQ, không chờ max-retry.
6. **Monitor**: `dlq_depth`, `retry_count_per_msg`, `poison_msg_total`.

---

### 1.3. Hai câu thiết kế hệ thống (9–10)

**Câu 9. Thiết kế backpressure cho hệ thống ingest log 100K dòng/giây từ 1.000 server.**

**Kiến trúc đề xuất**:

```
[1000 server] → [Filebeat/Fluentd với buffer disk] 
       ↓
[Kafka cluster: topic=logs, partition=32, retention=7d]
       ↓
[Consumer group: 16 pod, mỗi pod 4 thread]
       ↓
[Transform stage: parse + enrich] → bounded queue 10000
       ↓
[Persist stage: Elasticsearch / S3]
```

**Buffer ở đâu**:
- **Edge (server)**: Filebeat buffer disk (không RAM) — chịu được downtime Kafka vài giờ.
- **Kafka**: buffer chính, partition 32 → 32 consumer đồng thời. Lag = tín hiệu backpressure.
- **Nội bộ consumer**: bounded queue 10000 giữa transform → persist (Little's Law: 100K/s × 0.1s = 10000).

**Bounded như thế nào**:
- Kafka: `max.poll.records=500`, `fetch.max.bytes=10MB` — kiểm soát từng poll.
- Nội bộ: `ArrayBlockingQueue(10000)` + `offer(100ms)` → reject → metric.

**Tín hiệu lan truyền**:
- Kafka lag tăng → alert → auto-scale consumer group (thêm pod).
- Persist chậm (ES bulk reject) → consumer giảm `max.poll.records` → lag tăng → Kafka giữ msg (không mất).
- Nếu lag > 1h → shed low-priority log (debug/info), chỉ giữ warn/error.

**Khi nào shed**:
- Lag > 30 phút + storage gần đầy → drop `level=debug`.
- Pod OOM → Kubernetes restart, nhưng Kafka giữ msg → không mất.

**Câu 10. Payment webhook processor 10K req/s, SLA p99 < 1s, DB pool 50.**

**Kiến trúc đầy đủ**:

```
[Client/Stripe] 
       ↓ POST /webhook
[API Gateway: token bucket 10000/s, per-client quota]
       ↓ 429 + Retry-After: 2 (nếu vượt)
[Service A: webhook ingest]
       ↓
[Bounded queue: capacity=10000 (Little's Law: 10K × 1s)]
       ↓ depth < 8000: accept
       ↓ depth ≥ 8000: 429 + Retry-After: 2
[Worker pool: 64 threads]
       ├── fraud-check (200ms, timeout 500ms)
       └── ledger write → [DB pool 50 conn (bài 37)]
              ↓ nếu pool hết: chờ 100ms → fail → retry với backoff
```

**Mọi điểm có thể từ chối**:

1. **Gateway**: token bucket vượt → 429.
2. **Service A**: queue depth ≥ 80% → 429.
3. **Worker**: fraud-check timeout 500ms → fail → DLQ.
4. **DB pool**: hết conn → chờ 100ms → fail → retry.
5. **Client SDK**: nhận 429 → retry với jitter (1s + random(0, 1s)).

**Tín hiệu backpressure**:

- `queue_depth` gauge → alert ≥ 8000.
- `rejected_total` counter → dashboard.
- `db_pool_active / db_pool_max` → alert = 1.0.
- `p99_processing_latency` → alert > 1s.
- `consumer_lag_seconds` → alert > 2s.

**SLA p99 < 1s đảm bảo bằng**:
- Capacity 10000 = 10K × 1s (Little's Law).
- Worker 64 thread × (1/0.2s fraud + 1/0.1s DB) ≈ 64 × 5 = 320 job/s → **thiếu!**
- → Cần scale worker: 10K/s × 0.3s = 3000 thread (không thực tế) → **phải giảm thời gian xử lý** (cache fraud-check, batch DB write) hoặc horizontal scale (10 pod × 300 thread).

---

### 1.4. Một câu tổng hợp (11)

**Câu 11. "Không có backpressure, autoscaling và retries chỉ làm hệ thống chết nhanh hơn" — lập luận/phản biện.**

**Lập luận đồng ý** (ví dụ: hệ thống payment thực tế):

- **Autoscaling không có backpressure**: khi queue phình, autoscaler thêm pod → mỗi pod cũng có queue không giới hạn → RAM tổng tăng theo số pod → cluster OOM trước khi scale kịp. Ví dụ: 10 pod × queue 1M msg × 1KB = 10GB RAM chỉ cho buffer.
- **Retries không có backpressure**: client nhận 500 → retry ngay → 1000 client × 3 retry = 3000 req/s → hệ thống vừa hồi phục lại sập (thermal runaway). Ví dụ thực tế: GitHub outage 2018 do retry storm.
- **Kết hợp cả hai**: autoscale + retry = cascade failure. Scale thêm pod → pod mới nhận retry storm → chết → scale tiếp → vòng lặp.

**Phản biện** (tình huống backpressure không đủ):

- Nếu bottleneck là *external service* (vd Stripe API rate limit 100/s), backpressure nội bộ không giải quyết được → phải có *circuit breaker* + fallback (queue sang side-job, xử lý sau).
- Backpressure chỉ *trì hoãn* sự sụp đổ nếu không kèm *capacity planning*. Nếu λ > μ vĩnh viễn (vd business growth), backpressure chỉ giữ hệ thống sống ở 60% traffic → mất revenue → cần scale ngang.
- **Kết luận**: backpressure là *điều kiện cần*, không phải *đủ*. Nó mua thời gian để team phản ứng (alert, scale, shed), nhưng không thay thế kiến trúc đúng (bounded resource, idempotency, horizontal scale).

---

## 2. Đáp án chi tiết PART 10 — Labs + Rubric

### 2.1. Lab 1 — "Cứu Payment Webhook Processor" (Java 17)

**Thời gian ước tính**: 30–45 phút

**Đáp án mẫu**:

```java
public class BoundedWebhookProcessor {
    private final ExecutorService pool;
    private final ArrayBlockingQueue<Webhook> queue;
    private final AtomicInteger rejected = new AtomicInteger();
    private final AtomicInteger accepted = new AtomicInteger();
    private final CountDownLatch shutdownLatch = new CountDownLatch(1);
    private volatile boolean shuttingDown = false;

    public BoundedWebhookProcessor(int workers, int capacity) {
        this.pool = Executors.newFixedThreadPool(workers);
        this.queue = new ArrayBlockingQueue<>(capacity);
        startWorkers(workers);
        startMonitor();
    }

    private void startWorkers(int workers) {
        for (int i = 0; i < workers; i++) {
            pool.submit(() -> {
                try {
                    while (!shuttingDown || !queue.isEmpty()) {
                        Webhook w = queue.poll(100, TimeUnit.MILLISECONDS);
                        if (w != null) process(w);
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    shutdownLatch.countDown();
                }
            });
        }
    }

    public Result submit(Webhook w) {
        try {
            if (queue.offer(w, 100, TimeUnit.MILLISECONDS)) {
                accepted.incrementAndGet();
                return Result.ACCEPTED;
            }
            rejected.incrementAndGet();
            return Result.REJECTED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Result.REJECTED;
        }
    }

    private void process(Webhook w) {
        // fraud-check + ledger write (demo: sleep 50ms)
        try { Thread.sleep(50); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    private void startMonitor() {
        ScheduledExecutorService mon = Executors.newSingleThreadScheduledExecutor();
        mon.scheduleAtFixedRate(() -> {
            System.out.printf("[monitor] depth=%d accepted=%d rejected=%d%n",
                queue.size(), accepted.get(), rejected.get());
        }, 0, 1, TimeUnit.SECONDS);
    }

    public void shutdown() throws InterruptedException {
        shuttingDown = true;
        pool.shutdown();
        if (!pool.awaitTermination(5, TimeUnit.SECONDS)) {
            pool.shutdownNow();
        }
    }

    public int getDepth() { return queue.size(); }
    public int getRejected() { return rejected.get(); }
}
```

**Test mẫu**:

```java
@Test void reject_when_full() {
    BoundedWebhookProcessor proc = new BoundedWebhookProcessor(1, 10);
    int accepted = 0, rejected = 0;
    for (int i = 0; i < 100; i++) {
        if (proc.submit(new Webhook(i)) == Result.ACCEPTED) accepted++;
        else rejected++;
    }
    assertTrue(accepted <= 10);
    assertTrue(rejected >= 90);
    assertEquals(10, proc.getDepth());
}

@Test void depth_never_exceeds_capacity() throws Exception {
    BoundedWebhookProcessor proc = new BoundedWebhookProcessor(1, 10);
    // pause consumer
    Thread.sleep(2000);
    assertTrue(proc.getDepth() <= 10);
}
```

**Rubric chấm**:

| Tiêu chí | Đạt (1 điểm) | Không đạt (0 điểm) |
|---|---|---|
| **Functional** | Queue bounded, reject đúng khi đầy, graceful shutdown drain ≤ 5s | Queue vẫn unbounded hoặc không reject |
| **Performance** | p99 latency có trần (≤ capacity/throughput), không OOM dưới spike 10K msg | OOM hoặc latency vô hạn |
| **Code quality** | Dùng `AtomicInteger` cho counter, `CountDownLatch` cho shutdown, log depth định kỳ | Race condition (counter không atomic), shutdown không chờ worker |
| **Metric** | Log `depth`, `accepted`, `rejected` mỗi giây | Không có metric |

**Tổng**: 4 tiêu chí × 1 điểm = 4 điểm tối đa. Pass ≥ 3 điểm.

---

### 2.2. Lab 2 — "Stream ingest không nuốt RAM" (Node.js/TypeScript)

**Thời gian ước tính**: 25–35 phút

**Đáp án mẫu**:

```typescript
// ingest.ts
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable, Transform, Writable, pipeline } from 'node:stream';
import { promisify } from 'node:util';

const pipe = promisify(pipeline);
const FILE = process.argv[2] || 'large.log';
const HWM = parseInt(process.argv[3] || '16');

const rssMB = () => Math.round(process.memoryUsage().rss / 1048576);

async function main() {
  const rl = createInterface({ input: createReadStream(FILE), crlfDelay: Infinity });
  async function* lines() { for await (const line of rl) yield line; }
  
  const src = Readable.from(lines(), { highWaterMark: HWM });
  
  const parse = new Transform({
    objectMode: true,
    highWaterMark: HWM,
    transform(line, _enc, cb) {
      try { this.push(JSON.parse(line)); cb(); }
      catch { cb(); }
    }
  });

  let inFlight = 0;
  const sink = new Writable({
    objectMode: true,
    highWaterMark: HWM,
    write(obj, _enc, cb) {
      inFlight++;
      setTimeout(() => { inFlight--; cb(); }, 5); // DB giả
    }
  });

  let records = 0;
  const counter = new Transform({
    objectMode: true,
    transform(o, _e, cb) { records++; cb(null, o); }
  });

  const timer = setInterval(() => {
    console.log(`rss=${rssMB()}MB readableLength=${src.readableLength} inFlight=${inFlight} records=${records}`);
  }, 5000);

  await pipe(src, parse, counter, sink);
  clearInterval(timer);
  console.log(`done: records=${records} final_rss=${rssMB()}MB`);
}

main().catch(err => { console.error(err); process.exit(1); });
```

**Chạy**:

```bash
node --max-old-space-size=256 ingest.ts large.log 16   # đúng: RSS ổn định
node --max-old-space-size=256 ingest.ts large.log 1024 # sai: RSS phình
```

**Rubric chấm**:

| Tiêu chí | Đạt (1 điểm) | Không đạt (0 điểm) |
|---|---|---|
| **Functional** | `pipeline()` wire backpressure, `readableLength` ≤ HWM, error propagation đúng (downstream fail → pipeline destroy) | Dùng `'data'` handler hoặc không dùng `pipeline()` |
| **Performance** | RSS ổn định (≤ 256MB) với file 500MB, `readableLength` không vượt HWM | RSS tăng tuyến tính theo kích thước file |
| **Code quality** | `objectMode: true` cho JSON, metric `in_flight`, `--max-old-space-size=256` buộc OOM nếu sai | Không bật `objectMode`, con số `in_flight` không update |
| **Error handling** | `pipeline()` reject → catch + exit 1, không rò rỉ handle | Không catch error, process treo |

**Tổng**: 4 tiêu chí × 1 điểm = 4 điểm tối đa. Pass ≥ 3 điểm.

---

### 2.3. Lab 3 — "Backpressure tín dụng cho pipeline đa stage" (Java 17 Flow)

**Thời gian ước tính**: 45–60 phút (khó nhất)

**Đáp án mẫu (lõi)**:

```java
public class CreditBasedPipeline {
    static class CreditSubscription implements Flow.Subscription {
        private final AtomicLong credit = new AtomicLong(0);
        private final Flow.Subscriber<?> subscriber;
        private volatile boolean cancelled = false;

        CreditSubscription(Flow.Subscriber<?> subscriber) {
            this.subscriber = subscriber;
        }

        @Override
        public void request(long n) {
            if (n <= 0) {
                subscriber.onError(new IllegalArgumentException("request(n <= 0)"));
                return;
            }
            credit.addAndGet(n);
            // trigger producer to push
        }

        @Override
        public void cancel() {
            cancelled = true;
        }

        boolean tryConsumeCredit() {
            while (true) {
                long c = credit.get();
                if (c <= 0 || cancelled) return false;
                if (credit.compareAndSet(c, c - 1)) return true;
            }
        }
    }

    static class SlowPersistSubscriber implements Flow.Subscriber<Item> {
        private Flow.Subscription subscription;
        
        @Override
        public void onSubscribe(Flow.Subscription s) {
            this.subscription = s;
            s.request(1); // chỉ xin 1 item/lần
        }

        @Override
        public void onNext(Item item) {
            try { Thread.sleep(100); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            // persist
            subscription.request(1); // xin tiếp 1
        }

        @Override
        public void onError(Throwable t) { /* log + cancel */ }

        @Override
        public void onComplete() { /* cleanup */ }
    }
}
```

**Test mẫu**:

```java
@Test void pause_consumer_upstream_slows() throws Exception {
    CreditBasedPipeline pipeline = new CreditBasedPipeline(32); // window=32
    pipeline.start();
    
    // pause persist stage
    pipeline.pausePersist();
    Thread.sleep(3000);
    
    // credit cạn → parse/enrich dừng
    assertTrue(pipeline.getCreditOutstanding() <= 32);
    assertTrue(pipeline.getParseRate() < 10); // gần 0
    
    // resume
    pipeline.resumePersist();
    Thread.sleep(2000);
    assertTrue(pipeline.getParseRate() > 50); // chạy lại
}
```

**Rubric chấm**:

| Tiêu chí | Đạt (1 điểm) | Không đạt (0 điểm) |
|---|---|---|
| **Functional** | `request(n)` thread-safe (`AtomicLong`), credit không vượt window, tín hiệu lan ngược đúng (persist chậm → parse chậm) | Credit không atomic, race condition, hoặc tín hiệu không lan ngược |
| **Performance** | Throughput = bottleneck stage (persist), không stage nào buffer > window | Stage giữa buffer phình (không có backpressure) |
| **Code quality** | Tuân thủ Reactive Streams spec (không gọi `onNext` đồng thời với `request`), log `credit_outstanding` | Vi phạm spec, không log |
| **Error handling** | Poison message → `onError` → cancel subscription, không crash pipeline | Poison message kéo sập cả pipeline |

**Tổng**: 4 tiêu chí × 1 điểm = 4 điểm tối đa. Pass ≥ 3 điểm.

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Thời gian ước tính | Độ khó | Ghi chú |
|---|---|---|---|
| **Lab 1** (Java bounded queue) | 30–45 phút | Trung bình | Gần production, có code mẫu trong bài |
| **Lab 2** (Node.js stream) | 25–35 phút | Trung bình | `pipeline()` tự wire backpressure, chỉ cần cấu hình đúng |
| **Lab 3** (Java Flow credit) | 45–60 phút | Khó | Phải hiểu Reactive Streams spec, thread-safe credit |
| **Tổng 3 labs** | 100–140 phút | — | Nếu làm tuần tự, nên nghỉ giữa Lab 2 và 3 |

**Khuyến nghị**:
- Sinh viên mới học: chỉ làm Lab 1 + 2 (55–80 phút), bỏ Lab 3.
- Sinh viên nâng cao: làm cả 3 (100–140 phút).
- Lab 3 có thể bỏ qua nếu chưa học Reactive Streams.

---

## 4. Đáp án nhanh câu tự kiểm trong bài

### 4.1. Câu hỏi Socratic PART 2 (3 câu)

**Câu 1. Điều gì xảy ra khi λ > μ và không ai gửi tín hiệu dừng?**

→ Queue phình tuyến tính → RAM cạn → OOM → node chết → cascade sang node khác (nếu load balancer vẫn route). Latency tăng vô hạn (msg chờ `depth/μ` giây). Hệ thống chết không phải vì thiếu CPU, mà vì thiếu *tín hiệu điều tiết*.

**Câu 2. Ném đơn đi (reject) hay giữ trong RAM (queue)? Ai trả giá?**

→ **Reject (429)**: client chịu retry, nhưng hệ thống sống. **Giữ trong RAM**: hệ thống chịu OOM, client chịu latency vô hạn (đơn xử lý sau 20 phút = mất đơn). Trade-off: reject = mất revenue ngắn hạn, giữ RAM = mất availability dài hạn. Production chọn reject + durable log (Kafka) để không mất đơn.

**Câu 3. Đo tín hiệu nào để biết "sắp đầy" trước khi đầy?**

→ **`queue_depth`** (số msg đang chờ) và **`consumer_lag_seconds`** (msg cũ nhất chờ bao lâu). KHÔNG phải CPU/RAM — CPU có thể thấp (I/O wait), RAM có thể chưa chạm trần nhưng queue đã đầy 80%. Alert ở `depth ≥ 80% capacity` cho 90s cảnh báo sớm trước OOM (demo PART 7).

---

### 4.2. Câu hỏi dẫn dắt PART 11 (3 câu)

**Câu 1. Nếu mai có 10x traffic, tín hiệu nào cho biết sớm nhất?**

→ **`queue_depth`** và **`consumer_lag_seconds`** — tăng trước khi CPU/RAM chạm trần. CPU 40% nhưng queue phình = hệ thống đang nghẽn ở I/O (bài 37: DB pool hết connection). Alert ở `depth ≥ 80%` cho 90s cảnh báo sớm.

**Câu 2. Team nào nhận trách nhiệm trả lời client "chậm lại"?**

→ **Gateway** (trả 429 + Retry-After) + **SDK client** (retry với jitter). Service không nên trả 429 trực tiếp cho client — gateway tập trung logic rate limit + backpressure propagation. Nếu service trả 429, gateway phải propagate lên client (không "nuốt" thành 200 OK).

**Câu 3. Chúng ta đang reject bao nhiêu % traffic trong production? Nếu = 0%, có phải queue đang nuốt RAM?**

→ Nếu reject rate = 0% liên tục trong 1 tuần → có thể queue không giới hạn (anti-pattern) hoặc capacity quá lớn (lãng phí RAM). Production healthy: reject rate 0.1–2% trong giờ cao điểm (báo hiệu backpressure hoạt động). Nếu = 0% nhưng latency p99 tăng → queue đang nuốt RAM thay vì trả lời khách.

---

### 4.3. Checklist tự đánh giá PART 14

| # | Checklist item | Cách verify |
|---|---|---|
| 1 | Viết được bounded queue có reject + metric ở Java (Lab 1 pass) | Chạy test `reject_when_full`, log `depth ≤ capacity` |
| 2 | Giải thích được credit-based flow (Part 5 + 6.3) | Trả lời câu 4 PART 12 |
| 3 | Đo được RSS / queue depth / latency để chứng minh backpressure hoạt động (Code A + B) | Chạy demo `bounded` vs `unbounded`, so sánh RSS + depth |
| 4 | Chỉ ra được 3 failure mode và cách detect từng cái (Part 8) | Trả lời: OOM (RSS + depth), HOL blocking (p99 >> p50), poison pill (retry count) |
| 5 | Chọn được mô hình backpressure phù hợp cho scenario production (Part 9) | Trả lời câu 7 PART 12 (bounded queue capacity=100) |
| 6 | Trả lời được 2 câu hỏi chiến lược ở Part 11 | Trả lời câu 1 + 2 phần 4.2 |

---

## 5. Ghi chú cho giảng viên

- **Lab 1** là bắt buộc (Senior backend phải biết). Lab 2 khuyến khích (Node.js phổ biến). Lab 3 tùy chọn (chỉ cho ai học Reactive Streams).
- **Câu 11 PART 12** (tổng hợp) nên thảo luận nhóm 15 phút, không chấm đúng/sai — đánh giá khả năng lập luận + ví dụ thực tế.
- **Demo Code A + B** nên chạy live trong lớp (5 phút mỗi demo) để sinh viên thấy RSS + depth thay đổi thực tế.
- **Liên hệ bài 37**: nhấn mạnh "pool có hạn → max pool + timeout" (bài 37) và "mọi resource có hạn → backpressure" (bài 38) là cùng triết lý.
- **Liên hệ bài 39**: backpressure là nền tảng để event-driven/CQRS không tự thiêu đốt — bài 39 sẽ áp dụng.

---

**Kết thúc Answer Key — Bài 38**
