# Lesson 28 — Rate Limiting và Throttling: Bảo vệ hệ thống bằng thuật toán giới hạn lưu lượng phân tán

> Stage 4 (Reliability) | Module: Reliability | Bài 28
> Bài trước: [lesson_27 — Circuit Breakers and Fault Tolerance Patterns](lesson_27.md)
> Bài sau: [lesson_29 — Monitoring, Logging, and Observability](lesson_29.md)
> Ngôn ngữ: Tiếng Việt · Code mẫu: Java 17, TypeScript/Node.js · Thời lượng: 150–180 phút

---

## PART 1 — Learning Objectives

**Tên bài:** *Rate Limiting và Throttling: Bảo vệ hệ thống bằng thuật toán giới hạn lưu lượng phân tán* (biến thể: "Từ Token Bucket đến rate limiter phân tán an toàn với Redis Lua").

**Module:** Reliability (Stage 4 – Ổn định & Tính tin cậy) — Lesson 28.

**Objectives — sau bài này học viên có thể:**

1. Giải thích được **vì sao API cần rate limit** — không chỉ là anti-abuse mà là cơ chế bảo vệ capacity thật sự.
2. Phân biệt và cài được **5 thuật toán**: Fixed Window Counter, Sliding Window Log, Sliding Window Counter, Token Bucket, Leaky Bucket + GCRA.
3. Thiết kế rate limiter **hoạt động đúng trên nhiều instance (distributed)** bằng Redis + Lua script nguyên tử.
4. Đọc/ghi **chuẩn header rate limit** (`RateLimit*`, `Retry-After`, `429`) và chỉ ra các sai lầm phổ biến.
5. Phân biệt **rate limiting** (điều chỉnh theo quota) vs **throttling** (làm chậm chủ động) vs **retry storm**.
6. Đánh đổi được giữa **độ chính xác, độ trễ, chi phí bộ nhớ** — chọn đúng thuật toán cho đúng bài toán.

**Prerequisites:** Lesson 27 (Circuit Breakers), kiến thức HTTP/REST, Java 17 concurrency (AtomicLong, CAS, locks), Node.js async, Redis cơ bản (`INCR`, `EXPIRE`, `EVALSHA`).

**Estimated time:** 150–180 phút (đọc 40' · code labs 90' · assessment 30').

**Liên hệ bài trước/sau:**

- **Bài 27 (Circuit Breaker)** bảo vệ *dịch vụ bên trong* khi lỗi tích lũy — breaker mở khi downstream hỏng. **Bài 28** bảo vệ *capacity và quota* ngay từ cửa ngõ, **trước khi** request chạm vào phần bất kỳ của hệ thống. Hai cơ chế cùng nằm trong "immune system" của service nhưng kích hoạt ở vị trí khác nhau: limit chặn *ngay từ đầu*, breaker chặn *khi đã đau*.
- **Bài 29 (Observability)**: rate limit không có metrics = mù. Bài sau sẽ đo `rate_limited_total`, `429 ratio`, saturation để **tune limit** — số limit không phải thần thánh, nó phải được điều chỉnh bằng data.

---

## PART 2 — Problem First

### Câu chuyện: "Black Friday flash-sale vỡ trận"

Một e-commerce chạy flash-sale. Ba public API:

- `GET /api/products` — xem danh sách (nặng, query join nhiều bảng)
- `POST /api/cart` — thêm vào giỏ (ghi DB)
- `POST /api/checkout` — thanh toán (fraud-check + payment service + inventory)

Trong 5 phút đầu của flash-sale:

- **50.000 req/s** ập vào, phần lớn từ **5.000 bot** mua hàng tự động (script bấm chuột ảo, không phải người).
- Backend chỉ xử lý được **2.000 req/s** (capacity thật đã đo bằng load test).
- Hệ quả cascade:
  1. Thread pool (200 threads) cạn kiệt → p99 latency từ 80ms lên 30s.
  2. DB connection pool (50 connections) hết → mọi query xếp hàng.
  3. **Cascade sang tenant khác**: cùng DB pool dùng chung → API của *hàng xóm* (shop bình thường) cũng chết.
  4. `POST /api/checkout` cho **khách hàng trả tiền thật** không qua nổi → mất doanh thu, mất niềm tin.

### Câu hỏi mở

> **"Bạn có 2 giờ để viết lớp bảo vệ trước DB — bạn chặn ở đâu, chặn thế nào, và chặn bao nhiêu là đủ?"**

### 3 câu hỏi kích hoạt tư duy

1. **Block toàn bộ hay chỉ chậm lại?** Chặn hết → khách hàng thật cũng không mua được. Chậm lại (throttle) → bot vẫn tiêu tốn resource nhưng backend không chết. Đâu là lựa chọn đúng cho từng endpoint?
2. **"Đúng 10 req/s" nghĩa là gì trong cửa sổ 1 giây?** 10 request đến trong 10ms đầu rồi im lặng 990ms — có phải "đúng 10 req/s" không? Và nếu 10 request ở giây cuối + 10 request ở giây đầu cửa sổ kế tiếp thì sao?
3. **10 instance × limit 10 req/s = hệ thống cho 10 hay 100 req/s?** Nếu mỗi instance tự đếm trong RAM riêng, tổng thống cho **100** — limit của bạn sai gấp 10 lần mà không ai báo lỗi.

### Kết quả nếu không làm gì

- Outage định kỳ vào giờ cao điểm → mất doanh thu flash sale + bị truyền thông "website sập".
- Chi phí tăng vọt vì phải scale ngầm để chịu traffic bot (trả tiền cho attacker).
- Không có quota theo tenant → một merchant bot làm sập nền tảng cho mọi merchant khác.

### Đặt vấn đề kỹ thuật chính

> Làm sao cho **mỗi client** chỉ được phép dùng đúng lượng resource đã cấp, **trên toàn bộ N instance**, với **độ trễ tối thiểu**, và khi bị từ chối thì **client biết cách retry đúng**?

**Khái niệm mở khóa cho bài:** *rate limiting* (quota accounting trên trục thời gian), *throttling* (làm mịn/làm chậm lưu lượng), *admission control* (quyết định có cho request vào hệ thống hay không).

---

## PART 3 — Runnable Code First

### 3.1. Java 17 — `TokenBucketDemo.java` (single-file source launcher, zero dependency)

Token Bucket thread-safe bằng **CAS (Compare-And-Set)**, không dùng `synchronized` thô. Chạy bằng:

```bash
java TokenBucketDemo.java   # Java 17+ (JEP 330 single-file source launcher)
```

```java
// TokenBucketDemo.java — Java 17, zero dependencies
// Token Bucket rate limiter thread-safe bằng CAS trên immutable State.
import java.util.concurrent.atomic.AtomicReference;

public class TokenBucketDemo {

    /** Kết quả 1 lần thử lấy permit. */
    public record AcquireResult(boolean allowed, long retryAfterMs) {
        static AcquireResult allow() { return new AcquireResult(true, 0); }
        static AcquireResult deny(long ms) { return new AcquireResult(false, ms); }
    }

    /**
     * Trạng thái bucket là IMMUtable: cả (tokens, lastRefillNanos) luôn thay đổi
     * cùng nhau trong 1 CAS — tránh bug "refill tính 2 lần" khi tách 2 AtomicLong.
     */
    private record State(long tokens, long lastRefillNanos) {}

    private final long capacity;
    private final double refillPerNano;              // token mỗi nanosecond
    private final AtomicReference<State> state;

    public TokenBucketRateLimiter(long capacity, double refillPerSecond) {
        if (capacity <= 0 || refillPerSecond <= 0) {
            throw new IllegalArgumentException("capacity và refill rate phải > 0");
        }
        this.capacity = capacity;
        this.refillPerNano = refillPerSecond / 1_000_000_000.0;
        this.state = new AtomicReference<>(new State(capacity, System.nanoTime()));
    }

    public AcquireResult tryAcquire(int permits) {
        if (permits <= 0) throw new IllegalArgumentException("permits phải > 0");
        if (permits > capacity) {
            // Yêu cầu nhiều hơn toàn bộ bucket → không bao giờ được phép
            return AcquireResult.deny(Long.MAX_VALUE);
        }

        final long now = System.nanoTime();   // MONOTONIC: không nhảy khi đổi clock hệ thống
        for (;;) {                            // CAS retry loop
            State s = state.get();

            // Bước 1: refill theo thời gian đã trôi — clamp về capacity
            long elapsed = now - s.lastRefillNanos();
            long tokens = s.tokens();
            long last = s.lastRefillNanos();
            if (elapsed > 0) {
                tokens = Math.min(capacity, tokens + (long) (elapsed * refillPerNano));
                last = now;
            }

            // Bước 2: nếu đủ token → trừ và báo ALLOW (CAS; fail thì đọc lại)
            if (tokens >= permits) {
                State next = new State(tokens - permits, last);
                if (state.compareAndSet(s, next)) {
                    return AcquireResult.allow();
                }
                // CAS fail → có thread khác vừa thay state → vòng loop đọc lại
            } else {
                // Bước 3: không đủ → tính thời điểm đủ token trả về client
                long missing = permits - tokens;
                long retryAfterNanos = (long) Math.ceil(missing / refillPerNano);
                long retryAfterMs = Math.max(1, retryAfterNanos / 1_000_000);
                // Best-effort ghi lại phần refill (không bắt buộc phải thành công)
                state.compareAndSet(s, new State(tokens, last));
                return AcquireResult.deny(retryAfterMs);
            }
        }
    }

    // ===== Demo =====
    public static void main(String[] args) throws InterruptedException {
        TokenBucketRateLimiter limiter = new TokenBucketRateLimiter(10, 5.0); // burst 10, 5 req/s

        System.out.println("=== Batch 1: burst 30 request NGAY LẬP TỨC ===");
        printBatch(limiter, 30);

        System.out.println("\nSleep 2s — bucket refill 5 token/s x 2s = 10 token...");
        Thread.sleep(2000);

        System.out.println("\n=== Batch 2: 30 request SAU khi refill ===");
        printBatch(limiter, 30);
    }

    static void printBatch(TokenBucketRateLimiter limiter, int n) {
        int allowed = 0, denied = 0;
        for (int i = 1; i <= n; i++) {
            AcquireResult r = limiter.tryAcquire(1);
            if (r.allowed()) {
                allowed++;
                System.out.printf("#%02d ALLOWED%n", i);
            } else {
                denied++;
                System.out.printf("#%02d DENIED  retryAfterMs=%d%n", i, r.retryAfterMs());
            }
        }
        System.out.printf("==> %d ALLOWED, %d DENIED%n", allowed, denied);
    }
}
```

**Expected output (mô tả cụ thể):**

```
=== Batch 1: burst 30 request NGAY LẬP TỨC ===
#01 ALLOWED
...
#10 ALLOWED
#11 DENIED  retryAfterMs=200
#12 DENIED  retryAfterMs=400
...
#30 DENIED  retryAfterMs=3800
==> 10 ALLOWED, 20 DENIED

Sleep 2s — bucket refill 5 token/s x 2s = 10 token...

=== Batch 2: 30 request SAU khi refill ===
#01 ALLOWED
...
#10 ALLOWED
#11 DENIED  retryAfterMs=...
==> 10 ALLOWED, 20 DENIED
```

- **Batch 1:** 10 request đầu ALLOWED (burst = capacity), 20 DENIED — `retryAfterMs` tăng dần (~200, 400, 600... ms vì refill 5 token/s → 1 token cần 200ms).
- **Batch 2:** sau sleep 2s → **khoảng 10 request ALLOWED** tiếp (10 token đã refill), phần còn lại DENIED.

**Giải thích từng bước:**

1. **Refill tính `elapsed × rate`:** mỗi nanosecond trôi qua thêm `rate/1e9` token; dùng `System.nanoTime()` (monotonic) — không dùng `currentTimeMillis` vì clock hệ thống có thể nhảy (NTP adjust) → token "tự nhiên" hoặc "bị chặn vĩnh viễn".
2. **Clamp `tokens ≤ capacity`:** nếu không clamp, bucket tích lũy vô hạn sau khi idle → client idle 1 ngày được burst 86400 request — capacity chính là **burst tối đa**.
3. **CAS tránh race khi 8 thread gọi đồng thời:** state là record bất biến `(tokens, lastRefillNanos)`; 2 trường **phải đổi atomically cùng nhau**. Nếu tách 2 `AtomicLong` riêng, 2 thread cùng đọc `last` cũ → cả hai cùng cộng `elapsed` → **token nhân đôi (free tokens)** — đây là bug kinh điển.
4. **Key = API key hoặc IP:** demo này 1 bucket cho 1 key; production cần `Map<key, bucket>` hoặc Redis theo key.
5. **Trả `retryAfterMs` để client retry đúng:** client không cần đoán — ngủ đúng thời gian rồi thử lại (kèm jitter, xem PART 8).

**Cách kiểm tra (verification):**

- **Kiểm tra thủ công:** đếm số ALLOWED trong cửa sổ 10 giây phải ≤ `capacity + rate × 10` = 10 + 50 = **60**.
- **JUnit test bắn 100 thread × 100 lần** (xem Lab 1): tổng acquire thành công phải = `capacity + rate × duration` (±1–2 cho sai số đo thời gian).

```java
// TokenBucketConcurrencyTest.java — JUnit 5
@Test
void totalAllowedMatchesCapacityPlusRate() throws Exception {
    double rate = 50.0; long capacity = 100;
    TokenBucketRateLimiter limiter = new TokenBucketRateLimiter(capacity, rate);
    int threads = 100, perThread = 100;
    AtomicInteger allowed = new AtomicInteger();
    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(threads);
    for (int t = 0; t < threads; t++) {
        pool.submit(() -> {
            try { start.await(); } catch (InterruptedException ignored) {}
            for (int i = 0; i < perThread; i++)
                if (limiter.tryAcquire(1).allowed()) allowed.incrementAndGet();
        });
    }
    long t0 = System.nanoTime();
    start.countDown();
    pool.shutdown(); pool.awaitTermination(30, TimeUnit.SECONDS);
    double elapsedSec = (System.nanoTime() - t0) / 1e9;
    long expected = (long) (capacity + rate * elapsedSec);
    // tolerance ±2% hoặc ±5 request tùy môi trường
    assertTrue(Math.abs(allowed.get() - expected) <= Math.max(5, expected * 0.02),
        "allowed=" + allowed.get() + " expected≈" + expected);
}
```

### 3.2. TypeScript/Node.js — Express middleware `rateLimit` (~40 dòng)

```ts
// limiter.ts — Node.js 18+ / Express, fixed-window limiter tự viết
// Cài: npm i express && npm i -D ts-node @types/express @types/node
// Chạy: npx ts-node limiter.ts
// Test: for i in $(seq 1 15); do curl -si localhost:3000/api/search | head -1; sleep 0.1; done
import express, { Request, Response, NextFunction } from 'express';

interface RateLimitOptions {
  windowMs: number;   // cửa sổ, vd 60_000 = 1 phút
  max: number;        // số request tối đa / cửa sổ / key
  keyGenerator?: (req: Request) => string;
}

interface WindowEntry { count: number; resetAt: number; }

function rateLimit(opts: RateLimitOptions) {
  const buckets = new Map<string, WindowEntry>();
  const keyGen = opts.keyGenerator ?? ((req: Request) => req.ip ?? 'unknown');

  // Dọn entry hết hạn định kỳ — nếu không Map phình vô hạn (memory leak)
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }, opts.windowMs);
  sweeper.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyGen(req);
    const now = Date.now();

    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {          // cửa sổ mới
      entry = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, opts.max - entry.count);
    const resetSec = Math.ceil((entry.resetAt - now) / 1000);

    // Chuẩn header (kiểu X-RateLimit-*; bản chuẩn IETF xem PART 4)
    res.setHeader('X-RateLimit-Limit', String(opts.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > opts.max) {
      res.setHeader('Retry-After', String(resetSec));   // GIÂY, theo RFC 7231
      res.status(429).json({ error: 'rate_limited', retryAfterSeconds: resetSec });
      return;                                            // KHÔNG next() — chặn tại đây
    }
    next();
  };
}

const app = express();
// Quan trọng: tin X-Forwarded-For chỉ khi đứng sau proxy đáng tin
app.set('trust proxy', 1);
app.use('/api/search', rateLimit({ windowMs: 60_000, max: 10 }));
app.get('/api/search', (_req, res) => res.json({ hits: [1, 2, 3] }));

app.listen(3000, () => console.log('listening on :3000'));
```

**Cách chạy & kiểm tra:**

```bash
npx ts-node limiter.ts &
# Gửi 15 lần trong cùng cửa sổ 60s:
for i in $(seq 1 15); do curl -si localhost:3000/api/search | head -n1; done
# Kỳ vọng: 10 dòng "HTTP/1.1 200 OK", 5 dòng "HTTP/1.1 429 Too Many Requests"
# curl -si lần 11 để thấy header: Retry-After, X-RateLimit-Remaining: 0, X-RateLimit-Reset
```

**Giải thích từng bước:** (1) key theo IP (production ưu tiên API key); (2) mỗi cửa sổ mới tạo `entry` với `resetAt = now + windowMs`; (3) `count++` rồi so với `max`; (4) trả `X-RateLimit-*` **cho cả request thành công** để client tự theo dõi quota; (5) vượt `max` → `429` + `Retry-After` (số giây) và **không gọi handler** — request bị chặn **trước khi chạm DB**.

---

## PART 4 — First Principles Explanation

### Bản chất

Rate limiting là bài toán **quota accounting phân tán trên trục thời gian** — biến "lượng work được phép" thành **tài nguyên hữu hạn** và kiểm soát việc rút tài nguyên đó. Mọi thuật toán, dù đơn giản hay phức tạp, đều trả lời đúng **3 câu**:

1. **Đếm cái gì?** (requests / tokens / bytes / concurrency slots)
2. **Trong cửa sổ nào?** (fixed window, trượt, theo thời gian tích lũy)
3. **Làm gì khi vượt?** (429 / delay / queue / degrade)

### Internals từng thuật toán

**1. Fixed Window Counter**
- Key = `rl:{id}:{epochWindow}` (epoch = `now / windowMs`), dùng `INCR` + `EXPIRE`.
- **O(1) memory**, 1 lệnh Redis — nhưng có **boundary burst**: client gửi 10 request ở giây 59.999 (cửa sổ cũ) + 10 request ở giây 60.001 (cửa sổ mới) = **2× limit trong 2 giây** quanh mép cửa sổ.

**2. Sliding Window Log**
- Mỗi request một phần tử: `ZADD key now score` → `ZREMRANGEBYSCORE key -inf (now-window)` bỏ bản cũ → `ZCARD` đếm.
- **Chính xác tuyệt đối 100%**, nhưng **O(n) memory**: 10.000 req/min × 1M client = 10 tỉ phần tử → **độc memory**. Chi phí O(log n)/request (skiplist).

**3. Sliding Window Counter (ước lượng có trọng số)**
- Giữ 2 counter: cửa sổ trước (`prev`) và cửa sổ hiện tại (`curr`):
  `estimate = prev × (1 − elapsedRatio) + curr`, với `elapsedRatio = elapsed / window`.
- **O(1) memory**, gần chính xác (sai số ≤ số request của cửa sổ trước bị pha trộn sai) — **lựa chọn mặc định thực tế** (Cloudflare khuyên dùng cho hầu hết production).

**4. Token Bucket**
- Bucket bơm đều theo thời gian (`tokens = min(capacity, tokens + elapsed×rate)`), mỗi request rút 1 token; hết token → từ chối. **Burst = capacity** — cho phép bùng nổ có kiểm soát, vẫn giữ đúng *rate* trung bình. Kiểm soát *rate* nhưng **vẫn cho burst** — đây là lý nó phổ biến cho API.

**5. Leaky Bucket & GCRA**
- *Leaky Bucket:* bucket rỗng đều theo tốc độ cố định — **output luôn mịn**, không cho burst. Dùng cho **throttling** (làm mịn lưu lượng ra), không dùng cho quota.
- *GCRA (Generic Cell Rate Algorithm)* — chuẩn telecom (ATM): thay "số token" bằng **"thời điểm ảo tiếp theo được phép" (`tat` — theoretical arrival time)**, chỉ cần **1 biến**. `tat = max(tat, now) + interval; allowed = (tat - now ≤ tolerance)`. Chính xác như token bucket nhưng **O(1) memory tối giản** — redis-cell (module Redis) cài đặt chính xác GCRA.

### Lifecycle & data flow của 1 request

```
Client → extract key (API key > user ID > IP)
       → lookup bucket theo key
       → refill / tính ước lượng theo thời gian
       → ALLOW  → gắn header RateLimit-* → vào handler → (DB, downstream...)
       → DENY   → 429 + Retry-After NGAY, không đụng handler, không đụng DB
```

Điểm mấu chốt: **deny xảy ra sớm nhất có thể** — chi phí của 1 request bị từ chối phải gần bằng 0 (1 lookup O(1) + 1 RTT Redis), nếu không limiter chính nó thành bottleneck.

### Memory & Performance

- 1 lookup **O(1)/request** (hash map) hoặc O(log n) (sorted set).
- Chi phí thật trong distributed = **1 RTT Redis/request** — limiter QPS ≈ 2× traffic app (mỗi request 1-2 lệnh Redis).
- **Giả định (assumptions):**
  - Clock **monotonic** (`System.nanoTime`) local; khi phân tán dùng **Redis server time** làm nguồn thời gian duy nhất.
  - Client **tôn trọng** `Retry-After` + backoff (nếu không → retry storm, xem PART 8).
  - Limit là **ước lượng chấp nhận được**, không phải accounting tài chính. Cần tuyệt đối chính xác → Sliding Window Log hoặc ghi log bất đồng bộ để đối chiếu.

### Phân biệt 5 khái niệm dễ nhập nhầm

| Khái niệm | Kích hoạt ở đâu | Làm gì khi vượt | Ví dụ |
|---|---|---|---|
| **Rate limiting** | Cửa ngõ (gateway/filter) | **Từ chối** (429) theo quota | 100 req/phút per API key |
| **Throttling** | Trong service / queue | **Làm chậm** (delay, giảm tốc) — request vẫn được xử lý | Leaky bucket mịn hóa lưu lượng ra |
| **Backpressure** | Từ downstream **lên** upstream | Kẹp tín hiệu "đừng gửi nữa" | DB chậm → app giảm batch size |
| **Circuit Breaker** (Bài 27) | Trước dependency | **Mở circuit** khi lỗi tích lũy, fail nhanh | Payment service lỗi 50% → mở, trả fallback |
| **DDoS protection** | Layer network (CDN/WAF) | Chặn theo IP/pattern ở edge | Cloudflare chặn SYN flood |

Rate limit trả lời *"bạn có **quota** không?"*; throttle trả lời *"bạn có quyền đi nhưng **đi chậm lại**"*; breaker trả lời *"dependency **đang đau**, đừng gửi nữa"*.

---

## PART 5 — Deep Technical Exploration

### 5.1. Architecture — 3 tầng limiter

```
Edge (CDN/WAF: Cloudflare, Kong edge)
  └─ chặn sớm, rẻ, theo IP — chặn bot/scan trước khi trả tiền RTT nội bộ
API Gateway (Kong/Envoy/AWS API GW)
  └─ limit theo API key + tier (free/pro/enterprise) + endpoint
Application (filter/middleware)
  └─ limit theo nghiệp vụ: user quota, merchant quota, per-downstream budget
```

**Quy tắc vàng:** *limit tính ở tầng gần resource nhất mà nó bảo vệ.* Limit cho DB connection → đặt trước pool; limit cho downstream payment → đặt ở service gọi payment (per-downstream bucket), không đặt ở edge.

**Dependency-aware limiting:** mỗi downstream có **bucket riêng** (`rl:{caller}:payment`, `rl:{caller}:search`) — tránh 1 tenant "nuốt" hết quota gọi payment service trong khi search vẫn rảnh.

### 5.2. Distributed correctness — phần cốt lõi của bài

10 instance × limiter in-memory = giới hạn **sai ×10** (mỗi instance cho 10 → tổng 100). Đây là bug âm thầm nhất: **không crash, không log lỗi, chỉ sai số**.

**Cách 1 — `INCR` + `EXPIRE NX`:** đơn giản cho fixed window, nhưng race nhẹ: `INCR` xong mới `EXPIRE` → nếu process chết giữa 2 lệnh, key sống vĩnh viễn (mất quota vĩnh viễn cho client đó). Fix: pipeline `INCR`+`PEXPIRE` (vẫn không atomic tuyệt đối) hoặc `SET key 1 NX EX` trước.

**Cách 2 (chuẩn) — Lua script nguyên tử:** đọc state → refill → quyết định → ghi, **trong 1 script**. Redis thực thi Lua **đơn luồng, không xen kẽ** → không cần distributed lock, chỉ **1 RTT**. Token bucket bằng Lua:

```lua
-- token_bucket.lua
-- KEYS[1] = "rl:" .. clientId
-- ARGV[1]=capacity, ARGV[2]=rate_per_sec, ARGV[3]=now_ms, ARGV[4]=permits
local capacity = tonumber(ARGV[1])
local rate     = tonumber(ARGV[2])
local now      = tonumber(ARGV[3])
local permits  = tonumber(ARGV[4])

local b = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(b[1])
local ts     = tonumber(b[2])
if tokens == nil then tokens = capacity; ts = now end

local elapsed = math.max(0, now - ts) / 1000.0          -- giây
tokens = math.min(capacity, tokens + elapsed * rate)
ts = now

local allowed, retry_ms = 0, 0
if tokens >= permits then
  tokens = tokens - permits
  allowed = 1
else
  retry_ms = math.ceil((permits - tokens) / rate * 1000)
end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', ts)
-- TTL = 2× thời gian refill đầy bucket + đệm, tránh key tồn đọng
redis.call('PEXPIRE', KEYS[1], math.ceil((capacity / rate) * 2000) + 60000)
return {allowed, retry_ms, math.floor(tokens + 0.5)}
```

Gọi từ app (dùng `EVALSHA` sau khi `SCRIPT LOAD` — tiết kiệm băng thông so với gửi script mỗi lần):

```java
Long result = redis.evalsha(sha, List.of("rl:" + apiKey),
        List.of("100", "10", String.valueOf(System.currentTimeMillis()), "1"));
// result = {allowed, retry_after_ms, remaining}
```

Sliding window counter bằng Lua (2 key prev/curr, có trọng số):

```lua
-- sliding_counter.lua
-- KEYS[1]=prev window key, KEYS[2]=curr window key
-- ARGV[1]=window_ms, ARGV[2]=now_ms, ARGV[3]=max
local window = tonumber(ARGV[1])
local now    = tonumber(ARGV[2])
local max    = tonumber(ARGV[3])

local prev = tonumber(redis.call('GET', KEYS[1]) or '0')  -- key hết hạn → 0
local curr = tonumber(redis.call('GET', KEYS[2]) or '0')

local windowStart = now - (now % window)
local elapsedRatio = math.min(1, math.max(0, (now - windowStart) / window))
local estimate = prev * (1 - elapsedRatio) + curr

local allowed = 0
if estimate < max then
  curr = curr + 1
  redis.call('INCR', KEYS[2])
  redis.call('PEXPIRE', KEYS[2], window * 2)
  allowed = 1
  estimate = estimate + 1
end
local reset_ms = windowStart + window
return {allowed, math.floor(max - estimate + 0.5), reset_ms}
```

**Cách 3 — Redis Cell module (`CL.THROTTLE`):** module redis-cell cài GCRA, **1 lệnh** là xong (`CL.THROTTLE key capacity burst ops_per_period`), trả `retry_after_ms`. Bất lợi: phải cài module trên mọi node Redis (managed Redis nhiều khi không cho cài).

**Cách 4 — limiter local + đồng bộ async:** mỗi instance tự limit ở mức *giảm* (vd limit/nodes × 0.8) rồi đồng bộ counter định kỳ. **Chỉ dùng khi** limit đủ lớn để sai số dung sai được — không dùng cho quota kiểm toán (payment).

### 5.3. Concurrency

- **CAS loop vs `synchronized` trong Java:** `synchronized` serialize mọi thread trên 1 bucket → throughput giảm khi 8+ thread hot (Lab 1 đo thực tế). CAS retry chỉ tốn vài lần spin khi xung đột thấp. Nhược: livelock theoretical (giảm bằng backoff nhẹ), starvation hiếm với JMM.
- **Thundering herd tại reset window:** 10.000 client cùng retry đúng giây reset → spike tự gây ra. **Jitter Retry-After:** `retryAfter + random(0, 200ms)`; client dùng exponential backoff + jitter (liên kết bài 27).
- **Atomicity: Lua vs MULTI/EXEC:** `MULTI/EXEC` chỉ atomic *trong* transaction, nhưng cần `WATCH` để xử lý read-modify-write → client phải retry vòng lặp; Lua chạy **server-side, không xen kẽ** → read-modify-write xong trong 1 nhịp, không cần WATCH. Lua gọn và nhanh hơn (1 RTT, không vòng retry phía client).

### 5.4. Scalability & failure

| Vấn đề | Nguyên lý | Xử lý |
|---|---|---|
| **Redis SPOF** | Limiter phụ thuộc 1 Redis | Redis Sentinel/Cluster; fail strategy PART 8 |
| **Hot key** (celebrity user, sale item) | 1 key nhận hàng nghìn QPS → 1 shard Redis nóng | Local cache limit + eventual consistency (cho phép sai số ±few%); hoặc sharding key `rl:{user}:shard{n}` |
| **Memory exhaustion** | Sliding log: 1M client × 10k entries | TTL ngắn, chuyển counter-based, LRU |
| **Clock skew** | Instance A nhanh 2s → refill sai lệch | Dùng `TIME` của Redis trong Lua làm nguồn thời gian duy nhất; local dùng `nanoTime` monotonic |
| **Key collision / hashtag** | Redis Cluster hash key theo toàn bộ string → cùng user có thể khác slot | Dùng hashtag `rl:{user123}:window` để mọi key của user cùng 1 slot |

### 5.5. Algorithms & data structures — so sánh phức tạp

| Thuật toán | Cấu trúc dữ liệu | Thời gian /request | Memory /client |
|---|---|---|---|
| Fixed Window | String counter (INCR) | O(1) | O(1) |
| Sliding Window Log | Sorted set (skiplist) | O(log n) | **O(n)** |
| Sliding Window Counter | 2 string counter | O(1) | O(1) |
| Token Bucket | Hash {tokens, ts} | O(1) | O(1) |
| Leaky Bucket / GCRA | 1 scalar (tat) | O(1) | **O(1) — nhỏ nhất** |

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1. Cuộc đời một request bị rate limit (sequence)

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway / Filter
    participant R as RateLimiter (Redis Lua)
    participant B as Backend
    participant D as DB / Downstream

    C->>G: GET /api/products (API key: sk_live_42)
    G->>G: extract key: API key > user ID > IP
    G->>R: EVALSHA token_bucket(rl:sk_live_42, permits=1)
    alt tokens >= 1 (ALLOW)
        R-->>G: {allowed=1, remaining=7}
        G->>B: forward request + header RateLimit-Remaining
        B->>D: SELECT ...
        D-->>B: rows
        B-->>C: 200 OK
    else tokens < 1 (DENY)
        R-->>G: {allowed=0, retry_after_ms=400}
        G-->>C: 429 Too Many Requests + Retry-After: 1
        Note over C,D: Request KHÔNG BAO GIỜ chạm Backend và DB
        C->>C: sleep(Retry-After + jitter 0-200ms)
        C->>G: retry request
    end
```

**Giải thích:** nhánh DENY kết thúc **ngay tại Gateway** — đó là toàn bộ ý nghĩa của "bảo vệ capacity": chi phí 1 request bị chặn ≈ 1 RTT Redis, không CPU app, không connection DB.

### 6.2. State diagram — Token Bucket

```mermaid
stateDiagram-v2
    [*] --> Full : khởi tạo capacity=10
    Full --> HasTokens : tryAcquire(1) ALLOW, tokens - 1
    HasTokens --> HasTokens : refill đồng thời: min(capacity, tokens + elapsed x rate)
    HasTokens --> Empty : tokens về 0
    Empty --> HasTokens : elapsed x rate >= 1, refill thêm token
    Empty --> Denied : tryAcquire DENY + retryAfterMs
    Denied --> Empty : client chờ retryAfter rồi thử lại
    HasTokens --> Full : tokens chạm capacity (clamp)
```

**Giải thích:** 2 tiến trình **song song**: (a) refill chạy theo đồng hồ, (b) spend chạy theo request. Hai tiến trình ghi cùng 1 state → phải nguyên tử (CAS ở Java, Lua ở Redis). `clamp capacity` chặn tích lũy vô hạn sau idle.

### 6.3. So sánh visual: Fixed Window vs Sliding Window (boundary burst)

```html
<div style="font-family: monospace; line-height: 1.6">
  <b>Fixed Window (limit=10/s) — BURST 2× TẠI MÉP CỬA SỔ:</b><br>
  window N:        [........10 req đỏ........] window N+1:
                   ↑ giây 59: 10 req  ↑ giây 60: 10 req ngay
  <span style="color:#c0392b">██████████ ███████████</span>  ← 20 request trong ~0.2 giây quanh mép!
<br><br>
  <b>Sliding Window Log — mỗi request 1 điểm, cửa sổ trượt:</b><br>
  t=0s         t=60s (cửa sổ trượt [t-60s, t])
  • • •  • •    |←———————————→|
  mọi lúc nào cũng đếm đúng 60s gần nhất → KHÔNG burst kép
<br><br>
  <b>Sliding Window Counter — trọng số overlap:</b><br>
  prev window: ██████████ (10)   curr: ████ (4)
  estimate = 10 × (1 − 0.7) + 4 = 7  ← ước lượng trung thực, O(1)
</div>
```

**Điều quan sát được:** Fixed window "nhảm" nhất ở **đúng 2 giây quanh boundary** — và đó chính là lúc client (đặc biệt bot) *biết trước* window để maximize throughput. Sliding log chính xác tuyệt đối nhưng phải nhớ từng request. Counter là điểm cân bằng thực tế.

### 6.4. Multi-tier rate limiting (architecture)

```mermaid
graph TD
    C[Client / Bot] --> CDN[CDN / Edge limit<br/>key: IP — 50 req/10s<br/>chặn bot sớm]
    CDN --> GW[API Gateway limit<br/>key: API key + tier<br/>Free 10/s · Pro 100/s · Ent 1000/s]
    GW --> APP[App middleware limit<br/>key: user quota / merchant quota<br/>sliding window counter]
    APP --> DL1[Per-downstream: payment<br/>bucket riêng — budget N req/s]
    APP --> DL2[Per-downstream: search<br/>bucket riêng]
    DL1 --> DB[(DB / Payment Svc)]
    DL2 --> DB2[(Search Svc)]

    style CDN fill:#1d3557,color:#fff
    style GW fill:#1d3557,color:#fff
    style APP fill:#2d6a4f,color:#fff
    style DL1 fill:#6b4226,color:#fff
    style DL2 fill:#6b4226,color:#fff
```

**Giải thích:** mỗi tầng 1 bucket riêng, key khác nhau (IP → API key → user → downstream). Bot bị chặn ở edge (rẻ nhất); quota nghiệp vụ giữ ở app; **per-downstream budget** đảm bảo 1 tenant không nuốt sạch quota gọi payment.

### 6.5. Quan hệ bài 27 / 28 / 29

```mermaid
graph LR
    RL[Rate Limit<br/>Bài 28] -->|request qua được limit| CB[Circuit Breaker<br/>Bài 27]
    CB -->|dùng được dependency| H[Handler / DB]
    H -->|lỗi, cần thử lại| R[Retry + Backoff + Jitter<br/>client]
    RL -->|429 ratio, rate_limited_total| OB[Observability<br/>Bài 29]
    OB -->|tune limit theo data| RL

    style RL fill:#1d3557,color:#fff
    style CB fill:#6b4226,color:#fff
    style OB fill:#2d6a4f,color:#fff
```

**Giải thích:** limit chặn *trước*, breaker chặn *khi dependency đau*, observability **đo cả hai** để điều chỉnh — 429 ratio quá cao nghĩa là limit đặt sai hoặc keying sai; 429 ratio = 0 trong lúc saturation = limit chưa hoạt động.

---

## PART 7 — Real-World Engineering

### Case 1 (chính): Payment API fintech — quota kiểm toán được

- `POST /v1/charges`: quota **100 req/phút per merchant** + **daily cap 10.000**; vượt → `429` + **audit log** (`merchant_id`, `limit`, `retry_after`, `request_id`).
- Keying theo **merchant API key**, không phải IP — IP đổi liên tục (mobile NAT), key không đổi. Đối chiếu thiết kế kiểu Stripe: quota theo từng API key, tách biệt live/test mode.
- Limit đặt **ở tầng app, trước khi gọi fraud-check downstream**, kèm **per-downstream budget** riêng cho fraud service — 1 merchant spam không làm hết quota fraud (isolation giữa tenant).
- Daily cap cần **đối chiếu với ledger** (không chỉ đếm request) → sliding window log hoặc counter kết hợp với ghi log bất đồng bộ để kiểm toán.

### Case 2: Flash-sale e-commerce — 2 tầng + admission control

- **Edge:** IP 50 req/10s (chặn bot sơ bộ, rẻ).
- **Inventory endpoint:** token bucket `capacity=20, rate=5/s` — làm mịn, vẫn cho burst nhỏ khi sale vừa mở.
- **Admission control ở cart:** số slot mua thực tế = 1.000 suất → **queue** với idempotency key, không phải rate limit thuần.
- **Bài học:** rate limit ≠ capacity planning — limit chặn *quá tải*, queue xử lý *cung vượt cầu có kiểm soát*. Flash-sale 50k concurrent mua 1.000 suất cần **cả hai**.

### Case 3: Public API tiering — kinh doanh hóa quota

| Tier | Rate | Burst (capacity) | Hỗ trợ |
|---|---|---|---|
| Free | 10 req/s | 20 | Community |
| Pro | 100 req/s | 200 | Email |
| Enterprise | 1.000 req/s | 2.000 | Dedicated |

- Header chuẩn `RateLimit-Limit / RateLimit-Remaining / RateLimit-Reset` để customer **tự monitor** quota (giảm support ticket "bị 429 sao?").
- Burst capacity khác nhau theo tier = token bucket capacity khác nhau, cùng refill rate.

### Config thật: limit lấy từ đâu?

1. Bắt đầu từ `downstream_capacity × safety_factor (0.7)` — vd DB chịu 2.000 req/s → limit hệ thống ≈ 1.400 req/s.
2. Đo bằng load test (mô phỏng bot), không đoán.
3. Alert khi `429_ratio > 5%` kéo dài > 5 phút → limit đang chặn khách hàng thật, cần tune hoặc raise tier.
4. Thay đổi limit = **thay đổi chính sách** → có quy trình review, không commit tùy tiện.

---

## PART 8 — Failure Scenarios

| # | Failure | Symptom / metric | Phát hiện | Xử lý |
|---|---|---|---|---|
| 1 | **Boundary burst (fixed window)** — 2× limit quanh mép cửa sổ | Log timestamp tập trung ở giây 0/60; p99 spike định kỳ mỗi window | Phân bố timestamp request theo giây | Chuyển **sliding window counter** (PART 4.3) |
| 2 | **Race condition phân tán** — 2 instance cùng đọc count=99/100 rồi cả hai cho qua → 102 request | Tổng allow > limit trong integration test đa-instance | Test 4+ instance bắn đồng thời, đếm 429 | **Lua nguyên tử** (PART 5.2); test tự động trong CI |
| 3 | **Redis down / timeout** — fail-open (cho qua → backend chết DDoS) vs fail-closed (từ chối tất cả → outage 100%) | `redis_errors` tăng; hoặc traffic app spike bất thường | Circuit breaker quanh Redis client (bài 27); alert `limiter_failures` | **Fallback in-memory với limit giảm mạnh** (vd ×0.3) + alert — degrade nhưng vẫn chặn; chọn fail-open/closed theo PART 9 Bảng 3 |
| 4 | **Thundering herd tại reset** — 10.000 client cùng retry đúng giây reset | Spike request mỗi window boundary, 429 burst | Timeline request theo giây | **Jitter** vào Retry-After: `retryAfter + random(0,200ms)`; exponential backoff + jitter phía client |
| 5 | **Memory exhaustion** — sliding log 1M client × 10k entries → Redis OOM | `used_memory` > 80%, `evicted_keys` tăng | Redis `INFO memory`, key count theo pattern | TTL ngắn, chuyển counter-based, LRU cho key limiter |
| 6 | **Clock skew** — refill sai → "infinite token" hoặc "chặn vĩnh viễn" | Limit lệch giữa các instance; token đột ngột đầy/rỗng | So sánh `nanoTime`/server time giữa instances | Monotonic `nanoTime` local; **Redis `TIME` tập trung** khi phân tán (trong Lua) |
| 7 | **Keying sai** — limit theo IP → NAT/CGNAT cả văn phòng bị chung 1 quota; proxy không đọc `X-Forwarded-For` → attacker giả IP | Nhóm user "vô tội" bị 429 hàng loạt; hoặc attacker đổi IP trốn limit | Phân tích 429 theo key; log key + IP thật từ proxy | Ưu tiên **API key > user ID > IP** (lớp cuối); tin `X-Forwarded-For` chỉ từ proxy tin cậy (`trust proxy`) |
| 8 | **429 không kèm Retry-After / client retry không backoff** → retry storm | Traffic ngay sau 429 = traffic trước 429 (client retry ngay); cascade outage | Đo request rate post-429; audit response headers | Trả `Retry-After` **bắt buộc**; dùng chuẩn header IETF; client: exponential backoff + jitter; educate partner qua docs |

**Mỗi failure kèm symptom metric + alert + mitigation** — format incident review chuẩn Staff level.

---

## PART 9 — Engineering Trade-offs

### Bảng 1 — Thuật toán

| Solution | Advantages | Disadvantages | Complexity | Độ chính xác | Memory | Khi nào dùng |
|---|---|---|---|---|---|---|
| **Fixed Window Counter** | O(1), 1 Redis call, đơn giản nhất | Burst 2× ở boundary | Thấp | Thấp (boundary) | O(1) | Logging/analytics không strict, limit lớn |
| **Sliding Window Log** | Chính xác 100% | O(n) memory, đắt | Trung bình | **Cao nhất** | O(n)/client | Quota kiểm toán, limit nhỏ |
| **Sliding Window Counter** | O(1), gần chính xác, xử lý được boundary | Ước lượng (sai số ≤ prev window) | Thấp | Trung bình-cao | O(1) | **Mặc định cho hầu hết production** |
| **Token Bucket** | Burst có kiểm soát, O(1) | Phức tạp refill, burst khó giải thích với client | Trung bình | Cao | O(1) | API cần burst (upload, search, flash-sale) |
| **Leaky Bucket / GCRA** | Output đều; GCRA 1 biến siêu rẻ | Không cho burst (leaky) / khó hình dung (GCRA) | Thấp | Cao (GCRA) | O(1) | Throttling mịn flow, telecom scheduling |

### Bảng 2 — Vị trí triển khai

| Solution | Ưu điểm | Nhược điểm | Độ chính xác | Độ trễ (RTT) | Operational cost | Failure mode |
|---|---|---|---|---|---|---|
| **In-memory per-instance** | Nhanh nhất, không dependency | **Sai ×N instance** — chỉ đúng khi 1 node | Thấp (phân mảnh) | ~0 | Thấp nhất | Giới hạn sai lặng lẽ |
| **Redis centralized** | Đúng toàn cục, 1 RTT | Redis là SPOF/latency thêm | Cao (nếu Lua) | +1–5ms | Trung bình (Redis cluster) | Redis chết → fail open/closed |
| **Gateway-managed (Kong/Envoy)** | Tập trung chính sách, filter có sẵn, nhiều route | Học curve, custom logic khó hơn | Cao | +proxy hop | Trung bình | Gateway restart → policy reload |
| **Cloud-managed (AWS API GW, Cloudflare)** | Không ops, scale sẵn | Ít control, lock-in, chi phí theo request | Cao (theo vendor) | +edge hop | Thấp ops / cao theo usage | Thay đổi limit phụ thuộc vendor |

### Bảng 3 — Fail-open vs Fail-closed vs Degraded (fallback local)

| Strategy | Khi limiter lỗi | Ưu điểm | Nhược điểm | Chọn khi nào |
|---|---|---|---|---|
| **Fail-open** | Cho qua tất cả | Không bao giờ chặn khách hàng thật | Backend có thể chết vì DDoS/overload | Content feed, blog, read-mostly không quan trọng |
| **Fail-closed** | Từ chối tất cả | An toàn tối đa cho resource | Outage 100% khi Redis lỗi — self-DoS | Đặt cọc/withdrawal, admin API nguy hiểm |
| **Degraded (fallback local)** | Chạy local limit **giảm mạnh** (×0.3) + alert | Vẫn chặn phần lớn, vẫn phục vụ | Giới hạn sai (±) trong lúc degrade | **Payment, e-commerce checkout — lựa chọn mặc định** |

**Quyết định này là quyết định rủi ro kinh doanh, không thuần kỹ thuật** (Staff level): "30 giây Redis fail mà payment vẫn nhận 100% traffic bot" ai chịu? "30 giây Redis fail mà toàn bộ checkout bị 429" ai chịu? Cần chủ đích, có runbook.

---

## PART 10 — Hands-on Labs

### Lab 1 — Token Bucket concurrency-safe (Java 17)

**Problem statement:** API search cho phép **10 req/s, burst 20**, nhiều thread đồng thời gọi `tryAcquire`. Viết limiter thread-safe **không dùng `synchronized` thô**.

**Requirements:** thread-safe qua AtomicLong/CAS; trả `retryAfterMs`; dùng monotonic time.

**Starter code:**

```java
public class SearchRateLimiter {
    private final long capacity;          // = 20 (burst)
    private final double refillPerNano;   // = 10 / 1e9
    // TODO: AtomicReference<State> — State(tokens, lastRefillNanos)

    public SearchRateLimiter(long capacity, double refillPerSecond) {
        // TODO: validate + khởi tạo state đầy capacity
        throw new UnsupportedOperationException("TODO");
    }

    public record Result(boolean allowed, long retryAfterMs) {}

    public Result tryAcquire(int permits) {
        // TODO: (1) refill math: min(capacity, tokens + elapsed*rate)
        //       (2) CAS loop: đủ → trừ & allow; thiếu → deny + retryAfterMs
        throw new UnsupportedOperationException("TODO");
    }
}
```

**Tasks:**

1. Viết refill math (clamp capacity, `nanoTime`).
2. Viết CAS loop `tryAcquire` (state bất biến, 2 trường đổi cùng nhau).
3. Test: **8 threads × 1000 lần** → tổng allow phải ≈ `capacity + rate × duration` (tolerance ±2%).
4. Experiment: đổi sang `synchronized` method, đo throughput 2 phiên bản — giải thích vì sao CAS nhanh hơn (ÍT thread contention, không context-switch kernel).

**Test cases:**

```java
@Test void burstNeverExceedsCapacity() {
    // 1 thread, 100 call ngay lập tức → ALLOWED đúng capacity (20)
}
@Test void concurrentTotalAllowed() {
    // 8 threads × 1000: |allowed - (20 + 10*elapsedSec)| <= 2%
}
@Test void retryAfterMonotonicWhenDenied() {
    // các lần DENY liên tiếp: retryAfterMs tăng dần (ít nhất không giảm)
}
```

**Acceptance:** test concurrency xanh; burst ≤ 20 trong mọi test; `retryAfterMs` đúng ±50ms.

**Extension:** hỗ trợ `permits > 1` (1 request cần nhiều token — vd upload 5MB = 5 permits), retryAfter tính theo số token thiếu.

---

### Lab 2 — Rate limiter phân tán Redis + Express (TypeScript)

**Problem statement:** 4 instance Node.js, mỗi instance limit 100 req/phút, nhưng **tổng thống phải = 100** (không phải 400).

**Requirements:** Lua script nguyên tử (`EVALSHA`); header `X-RateLimit-*` + `Retry-After`; key = API key; fallback **fail-open có log** khi Redis mất.

**Starter code:**

```ts
// rateLimiterRedis.ts
import { createClient } from 'redis';

export interface LimitResult { allowed: boolean; remaining: number; retryAfterMs: number; }

const TOKEN_BUCKET_LUA = `...`; // PART 5.2 — dán script vào đây

export class RateLimiterRedis {
  private sha?: string;
  constructor(private client: ReturnType<typeof createClient>,
              private capacity: number, private ratePerSec: number) {}

  async init() { /* TODO: SCRIPT LOAD → lưu sha */ }

  async tryAcquire(apiKey: string, permits = 1): Promise<LimitResult> {
    // TODO: EVALSHA(sha, key=rl:{apiKey}, argv=[capacity, rate, nowMs, permits])
    // TODO: Redis lỗi → fail-open: {allowed:true, remaining:-1} + console.warn
    throw new UnsupportedOperationException('TODO');
  }
}

// middleware.ts
export function rateLimit(limiter: RateLimiterRedis) {
  return async (req: any, res: any, next: () => void) => {
    const key = req.header('x-api-key') ?? req.ip;
    const r = await limiter.tryAcquire(key, 1);
    res.setHeader('X-RateLimit-Remaining', String(r.remaining));
    if (!r.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(r.retryAfterMs / 1000)));
      return res.status(429).json({ error: 'rate_limited' });
    }
    next();
  };
}
```

**Tasks:**

1. Viết Lua token bucket (hoặc sliding counter) — dán từ PART 5.2, chỉnh TTL.
2. Wrapper `RateLimiterRedis` (init SCRIPT LOAD, fail-open).
3. Middleware Express gắn `/api/*`.
4. Test: 4 worker (cluster/pm2) + autocannon `npx autocannon -c 50 -d 10 http://localhost:3000/api` → đếm **429 tổng ≤ tolerance** của 100 req/phút.
5. Kill Redis (`docker stop redis`) → quan sát: log fail-open, traffic vẫn chạy.

**Test cases:**

- 150 request đồng thời qua 4 instance → request qua được ≈ 100 (±2%).
- Header có mặt ở cả 200 và 429.
- Redis down → 100% request vẫn 200 + log warning (fail-open).

**Acceptance:** tổng request qua 4 instance đúng quota ±2%; script Lua chạy qua `EVALSHA` (không gửi lại script mỗi request); fail-open có log.

**Extension:** per-tier limits (free/pro) — 2 bucket khác nhau theo tier của API key.

---

### Lab 3 (gần production) — Multi-tier rate limiting cho Payment API

**Problem statement:** Giới hạn cho `POST /charges`:

1. Tier theo merchant: **100 req/phút** (sliding window counter).
2. Per-IP anti-abuse: **30 req/10s** (token bucket — chống 1 IP bắn nhiều key).
3. Daily cap: **10.000 req/ngày** per merchant.
4. **Budget riêng cho downstream fraud-service** (vd 50 req/s) — merchant này không nuốt hết quota fraud.

**Requirements:** 2 tầng limiter **composition** (middleware chain); sliding window counter cho tier; token bucket cho burst/IP; **structured log khi deny** (`merchant_id`, `limit`, `retry_after`, `request_id`) để audit; metrics counter in-memory; quyết định fail-open/closed **có lý do viết trong runbook**.

**Tasks:**

1. Viết `RateLimitChain` — chạy lần lượt các limiter, limiter nào deny thì dừng (fail-fast, không chạy limiter sau).
2. Sliding window counter Redis (2 key prev/curr, weighted — PART 5.2).
3. Per-downstream budget limiter (bucket `rl:{merchant}:fraud`).
4. Unit test với **fake clock** (inject `now`) + integration test đa-instance.
5. Viết runbook: **"Redis chết thì sao?"** — chọn degraded (fallback local ×0.3) cho payment, kèm alert.

**Test cases:**

```java
@Test void merchantSpamIsolated() {
    // merchant A spam 500 req/phút → đúng ~100 qua, 400 bị 429
    // merchant B gửi 50 req trong cùng lúc → 100% qua (isolation)
}
@Test void dailyCapEnforced() {
    // fake clock nhảy sang ngày mới → counter daily reset
}
@Test void auditLogOnDeny() {
    // mỗi 429 có log JSON đủ field: merchant_id, limit, retry_after, request_id
}
```

**Acceptance:** 1 merchant spam 500 req/phút → đúng 100 qua; merchant khác không ảnh hưởng (isolation); log audit đủ field; chain deny nhanh (không gọi limiter sau khi limiter trước deny).

**Extension:** thay `X-RateLimit-*` bằng header chuẩn IETF `RateLimit-Limit / RateLimit-Remaining / RateLimit-Reset` (draft-ietf-httpapi-ratelimit-headers) — dễ tích hợp SDK của partner hơn.

---

## PART 11 — Staff Engineer Perspective

**Senior cần gì:**

- Cài được limiter đúng thuật toán (token bucket, sliding counter), viết được test concurrency, đọc/ghi được header chuẩn, **biết đặt limit từ capacity thật**. Câu hỏi hay mà Senior tự hỏi: *"Limit này lấy từ số nào? Ai cho số đó?"* — nếu trả lời "sếp nói 100" thì chưa đủ.

**Staff cần sâu hơn gì:**

- **Limit là chính sách kinh doanh** — đàm phán với product (tier free/pro, quota enterprise), không phải hằng số kỹ thuật. Chọn sai **keying** = incident tổn thất khách hàng hàng loạt (NAT bị chặn chung).
- **Failure mode (fail-open/closed) là quyết định rủi ro kinh doanh** — cần chủ đích, có runbook, có người chịu trách nhiệm ký.
- **Tuning limit cần data từ bài 29** (429 ratio, saturation, downstream latency) — limit static sẽ sai khi business đổi.
- **Phân tích chi phí Redis:** 1M key limiter, QPS limiter ≈ 2× traffic app → cân nhắc local+async khi nào (chỉ khi limit đủ lớn, sai số dung sai được).

**Principal quan tâm chiến lược:**

- Rate limiting như **admission control toàn platform** — hợp nhất chính sách edge/app/downstream. Mỗi team tự viết 1 kiểu = không ai tune được, không ai trace được incident.
- **Standardize headers + client SDK** để partner không retry bừa — hợp đồng kỹ thuật với hệ sinh thái developer.
- Quyết định **"mua managed gateway vs tự build"** theo total cost (license + team + on-call) và năng lực đội ngũ.
- **Ảnh hưởng đa-team:** limit sai = support ticket hàng loạt → cần escalation path rõ (ticket → on-call → raise limit có review).
- Quan hệ **capacity planning và FinOps**: quota = đơn giá; limit policy quyết định unit economics của API.

Không gán checklist cứng — **Senior tối ưu code, Staff tối ưu chính sách + vận hành, Principal tối ưu chiến lược và alignment tổ chức.**

Câu hỏi quyết định Principal hay đặt:

> **"Nếu 3 team cùng muốn đổi limit cho cùng 1 endpoint, ai có quyền quyết, và trong bao lâu thì thay đổi có hiệu lực toàn platform?"**

Nếu câu trả lời là "mỗi team tự deploy rồi tính" → chưa đủ maturity để gọi là platform admission control.

---

## PART 12 — Knowledge Assessment

> **Lưu ý: KHÔNG có đáp án ở đây.** Tự chấm theo rubric cuối phần, hoặc đối chiếu với instructor.

### A. Câu hỏi hiểu biết (5)

1. Fixed window cho **burst 2×** — giải thích cơ chế bằng timeline; sliding window counter khắc phục bằng cách nào (công thức trọng số)?
2. So sánh **O(n)** của sliding log vs **O(1)** của sliding counter — vì sao counter chỉ "gần chính xác"? Sai số lớn nhất có thể là bao nhiêu?
3. Token bucket: **capacity** và **refill rate** biểu thị điều gì **khác nhau** với client? Đổi từng cái thì hành vi client thay đổi ra sao?
4. Vì sao `INCR` + `EXPIRE` **không đủ nguyên tử** cho token bucket, mà Lua script lại cần thiết? (Gợi ý: read-modify-write nhiều trường.)
5. Phân biệt **rate limiting, throttling, backpressure, circuit breaker** — mỗi cơ chế **kích hoạt ở đâu** trong đường đi của 1 request?

### B. Phân tích tình huống (3)

1. Limit 1000 req/min/user nhưng log thấy user dùng **tối đa 400** yet vẫn **429 ở giây 59 và giây 60** — chẩn đoán (thuật toán nào? cơ chế gì?) và đề xuất sửa.
2. Bật rate limit ở **3 gateway**, 429 ratio chỉ **0.1%** nhưng **payment success rate giảm 3%** — phân tích 3 nguyên nhân có thể (keying, tier config, client retry) và cách đo phân biệt chúng.
3. **Redis master failover 30s** khi limiter đang chạy — so sánh 3 chiến lược fail (open/closed/degraded), đề xuất cho **payment system** kèm lý do.

### C. Thiết kế hệ thống (2)

1. Rate limiting cho **platform API công khai 100k developer**: quota theo key, tier, burst; phân tầng edge/app/downstream; headers; observability; và **migration limit không downtime** (đổi limit cũ → mới khi đang chạy).
2. **Admission control cho flash-sale 50k concurrent mua 1.000 suất** — kết hợp rate limit + queue + idempotency; giải thích vì sao **rate limit không đủ** (hint: capacity planning vs quota).

### D. Bài tổng hợp (1)

Viết **design doc 1 trang**: từ capacity thật (backend 2.000 req/s) → limit policy cho **3 endpoint khác nhau** (`/products` read-heavy, `/cart` write, `/checkout` heavy + payment), chọn thuật toán + vị trí + failure mode cho từng cái, kèm **5 metric phải theo dõi**.

**Rubric tự chấm:** mỗi câu hiểu biết ≥ 3 ý chính (khái niệm + cơ chế + ví dụ) = pass; tình huống có metric + nguyên nhân + đề xuất đo lường; thiết kế có keying justification + tier + headers + failure strategy; bài tổng hợp có limit number xuất phát từ capacity + trade-off + 5 metric.

---

## PART 13 — Flashcards

| # | Q | A |
|---|---|---|
| 1 | **Token bucket khác gì fixed window ở khả năng burst?** | Fixed window burst tối đa 2× limit quanh mép cửa sổ (vô ý, không kiểm soát); token bucket burst = capacity, **có kiểm soát**, và burst xảy ra bất kỳ lúc nào client muốn — vẫn giữ đúng rate trung bình. |
| 2 | **Sliding window counter tính weighted overlap thế nào?** | `estimate = prevCount × (1 − elapsedRatio) + currCount`, với `elapsedRatio = elapsed / windowSize`. Trộn cửa sổ trước theo phần thời gian đã trôi qua cửa sổ hiện tại → ước lượng gần đúng, O(1). |
| 3 | **GCRA lưu những gì và vì sao O(1)?** | Chỉ lưu **1 biến**: `tat` (thoretical arrival time — thời điểm ảo tiếp theo được phép). Mỗi request: `tat = max(tat, now) + interval`, cho phép nếu `tat − now ≤ tolerance`. Không lưu danh sách request → O(1) memory, chính xác như token bucket. |
| 4 | **Vì sao Lua trong Redis giải quyết race mà MULTI/EXEC không gọn?** | Lua chạy server-side **không xen kẽ** → read-modify-write nguyên tử trong 1 script, 1 RTT, không cần client retry. MULTI/EXEC cần `WATCH` + retry vòng lặp phía client khi value đổi giữa WATCH và EXEC — code phức tạp, nhiều RTT. |
| 5 | **Fail-open vs fail-closed — khi nào chọn cách nào?** | Fail-open khi resource dư, chặn nhầm khách hàng tệ hơn backend chết (content feed). Fail-closed khi resource cực kỳ nguy hiểm nếu tràn (đặt cọc, admin). Payment → **degraded** (fallback local limit giảm mạnh + alert). |
| 6 | **`Retry-After` và `X-RateLimit-Reset` khác nhau thế nào?** | `Retry-After` = **số giây** (đôi khi HTTP-date) client nên chờ trước khi retry — RFC 7231. `X-RateLimit-Reset` (và `RateLimit-Reset` của IETF) = **thời điểm epoch / giây còn lại** đến khi cửa sổ reset — client tự tính thời gian chờ. |
| 7 | **Vì sao phải jitter hóa thời điểm retry sau 429?** | Nếu mọi client retry cùng 1 giây reset → **thundering herd**, 10k request cùng lúc làm backend/Redis spike. Jitter (`retryAfter + random(0,200ms)` + exponential backoff) trải request ra theo thời gian. |
| 8 | **Hot key trong Redis limiter là gì và 3 cách xử lý?** | 1 key (user/tenant hot) nhận QPS cao → 1 Redis shard nóng. 3 cách: (1) local cache limit + eventual consistency (cho sai số), (2) sharding key `rl:{user}:shard{n}` chia tải, (3) giảm precision (counter theo giây thay vì per-request) để giảm QPS limiter. |

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- **Rate limit = quota accounting trên trục thời gian** — mọi thuật toán trả lời 3 câu: đếm gì, cửa sổ nào, vượt thì làm gì.
- **5 thuật toán** và điểm mạnh/yếu: Fixed Window (đơn giản, burst 2×), Sliding Log (chính xác, tốn memory), Sliding Counter (mặc định production), Token Bucket (burst có kiểm soát), Leaky Bucket/GCRA (mịn flow, 1 biến).
- **Phân tán cần nguyên tử** — in-memory multi-instance sai ×N âm thầm; **Lua script** là cách chuẩn (1 RTT, không lock).
- **3 tầng triển khai** — edge (IP, rẻ) → gateway (API key, tier) → app (quota nghiệp vụ + per-downstream budget).
- **429 + Retry-After + jitter là hợp đồng với client** — không có nó = tự gây retry storm.
- **Failure mode phải là quyết định có chủ đích** — fail-open/closed/degraded theo loại resource, có runbook.

### Takeaways (4 câu mang đi phỏng vấn)

1. **Sliding Window Counter làm mặc định, Token Bucket khi cần burst, Sliding Log khi cần tuyệt đối chính xác** — đừng chọn thuật toán theo "nghe hay", chọn theo yêu cầu chính xác + memory budget.
2. **Đừng bao giờ tin in-memory limiter trên multi-instance** — limit sai ×N mà không crash, không log lỗi.
3. **Limit xuất phát từ capacity thật × safety factor (0.7), không phải số đẹp** — "100 req/s" phải giải thích được nó bảo vệ resource nào.
4. **429 không kèm Retry-After / client không backoff = tự gây outage** — rate limit thiếu hợp đồng client sẽ biến thành retry storm.

### Checklist tự đánh giá

- [ ] Giải thích được **burst 2× của fixed window** cho đồng nghiệp bằng timeline + cách sliding counter khắc phục.
- [ ] Viết được **token bucket thread-safe từ đầu** (CAS hoặc Lua) — không copy-paste.
- [ ] Viết được **Lua script limiter nguyên tử** (token bucket hoặc sliding counter) và gọi qua `EVALSHA`.
- [ ] Chỉ ra **3 vị trí đặt limiter** (edge/gateway/app) và trade-off từng vị trí (độ chính xác, RTT, cost).
- [ ] Đề xuất được **fail strategy** cho payment (degraded) vs content API (open) kèm lý do kinh doanh.
- [ ] Hoàn thành **3 lab**: Lab 1 test concurrency xanh, Lab 2 tổng quota 4 instance ±2%, Lab 3 isolation merchant + audit log.
- [ ] Tự chấm **≥80% PART 12** mà không mở bài.

---

### Nguồn tham khảo

- Cloudflare Blog — *What is Rate Limiting?* và *How we built rate limiting capable of scaling to millions of domains* (sliding window counter).
- Stripe API Docs — *Rate limits* (quota per API key, tiered limits).
- IETF Draft — *draft-ietf-httpapi-ratelimit-headers* (RateLimit-Limit / RateLimit-Remaining / RateLimit-Reset).
- RFC 6585 §4 — *429 Too Many Requests*; RFC 7231 — *Retry-After*.
- Redis Docs — *INCR*, *Lua scripting* (atomicity, EVALSHA), *redis-cell* module (GCRA, `CL.THROTTLE`).
- Bucket4j & Resilience4j — *RateLimiter* documentation (reference implementations).
- Amazon Builders' Library — *Workload isolation using shuffle-shard*.
- Google SRE Book — *Handling Overload* (cho phép từ chối có kiểm soát thay vì cố xử lý tất cả).
- AWS API Gateway / Kong / Envoy — official throttling & rate limit documentation.
