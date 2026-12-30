# Answer Key — Lesson 28: Rate Limiting và Throttling

## PART 12 — Knowledge Assessment Answers

### A. Câu hỏi hiểu biết (5 câu)

**Câu 1: Fixed window burst 2× và sliding window counter khắc phục**

- **Cơ chế burst 2×**: Fixed window chia thời gian thành các cửa sổ cố định (vd: phút 0-59, phút 60-119). Client gửi 10 request ở giây 59 (cuối cửa sổ N) + 10 request ở giây 60 (đầu cửa sổ N+1) = 20 request trong 2 giây, gấp đôi limit 10/phút.
- **Timeline**: 
  - Cửa sổ N (0-59s): 10 req ở giây 59 → counter = 10 (đạt limit)
  - Cửa sổ N+1 (60-119s): 10 req ở giây 60 → counter = 10 (đạt limit)
  - Tổng: 20 req trong khoảng [59s, 60s] = 2 giây
- **Sliding window counter khắc phục**: Dùng công thức trọng số: `estimate = prevCount × (1 − elapsedRatio) + currCount`, với `elapsedRatio = elapsed / windowSize`. Ví dụ: ở giây 60 (elapsed = 0s vào cửa sổ mới), estimate = 10 × (1 − 0) + 10 = 20 → vượt limit → chặn. Khi elapsed = 30s (giữa cửa sổ), estimate = 10 × 0.5 + 10 = 15 → vẫn vượt nếu limit = 10.

**Câu 2: O(n) của sliding log vs O(1) của sliding counter**

- **Sliding log O(n)**: Mỗi request lưu 1 entry (timestamp) trong sorted set. 10.000 req/min × 1M client = 10 tỉ entries → tốn bộ nhớ. Mỗi request cần O(log n) để thêm/xóa (skiplist).
- **Sliding counter O(1)**: Chỉ giữ 2 counter (prev window, curr window) → O(1) memory. Tính estimate bằng trọng số → gần chính xác.
- **Vì sao counter chỉ "gần chính xác"**: Estimate giả định request phân bố đều trong cửa sổ trước. Nếu tất cả request của cửa sổ trước tập trung ở cuối (giây 59), estimate sẽ thấp hơn thực tế khi elapsed nhỏ. Sai số lớn nhất = số request của cửa sổ trước (nếu toàn bộ ở cuối cửa sổ).
- **Sai số lớn nhất**: ≤ prevCount (khi elapsedRatio ≈ 0). Ví dụ: prevCount = 10, currCount = 0, elapsed = 1s → estimate = 10 × 0.983 + 0 = 9.83 (thực tế = 10 req vẫn trong cửa sổ trượt). Sai số ≈ 0.17 req.

**Câu 3: Token bucket — capacity và refill rate**

- **Capacity**: Số token tối đa bucket có thể giữ = burst tối đa client có thể gửi ngay lập tức. Ví dụ: capacity = 20 → client có thể gửi 20 request ngay lập tức (nếu bucket đầy).
- **Refill rate**: Tốc độ bơm token vào bucket = tốc độ trung bình client được phép gửi. Ví dụ: rate = 10/s → mỗi giây thêm 10 token → trung bình 10 req/s.
- **Đổi capacity**: Tăng capacity → client được burst lớn hơn (tốt cho upload, flash-sale), nhưng vẫn giữ rate trung bình. Giảm capacity → burst nhỏ hơn, phù hợp API cần mịn.
- **Đổi refill rate**: Tăng rate → client gửi nhanh hơn trung bình. Giảm rate → client bị chặn nhiều hơn. Rate quyết định throughput dài hạn, capacity quyết định burst ngắn hạn.

**Câu 4: INCR + EXPIRE không đủ nguyên tử, Lua cần thiết**

- **Race condition INCR + EXPIRE**: 
  - Thread A: `INCR key` → count = 1
  - Thread A crash trước khi `EXPIRE key 60`
  - Key tồn tại vĩnh viễn → client mất quota vĩnh viễn (không bao giờ reset)
- **Pipeline INCR + EXPIRE**: Vẫn không atomic tuyệt đối — nếu crash giữa 2 lệnh, vẫn mất quota.
- **Token bucket cần read-modify-write nhiều trường**: `tokens` và `lastRefillNanos` phải thay đổi cùng nhau. Nếu 2 thread đọc cùng `lastRefillNanos` cũ → cả hai cộng `elapsed` → token nhân đôi (bug "free tokens").
- **Lua script nguyên tử**: Redis thực thi Lua đơn luồng, không xen kẽ → read-modify-write xong trong 1 script, 1 RTT, không cần distributed lock, không cần client retry. Đảm bảo `tokens` và `ts` luôn nhất quán.

**Câu 5: Phân biệt rate limiting, throttling, backpressure, circuit breaker**

- **Rate limiting**: Kích hoạt ở cửa ngõ (gateway/filter). Từ chối (429) theo quota. Ví dụ: 100 req/phút per API key. Trả lời "bạn có quota không?"
- **Throttling**: Kích hoạt trong service/queue. Làm chậm (delay, giảm tốc) — request vẫn được xử lý. Ví dụ: Leaky bucket mịn hóa lưu lượng ra. Trả lời "bạn có quyền đi nhưng đi chậm lại"
- **Backpressure**: Kích hoạt từ downstream lên upstream. Kẹp tín hiệu "đừng gửi nữa". Ví dụ: DB chậm → app giảm batch size. Là cơ chế tự điều chỉnh, không phải chặn cứng.
- **Circuit breaker**: Kích hoạt trước dependency. Mở circuit khi lỗi tích lũy, fail nhanh. Ví dụ: Payment service lỗi 50% → mở, trả fallback. Trả lời "dependency đang đau, đừng gửi nữa"
- **Vị trí trong đường đi request**: Client → Rate Limit (chặn sớm nếu vượt quota) → Circuit Breaker (chặn nếu dependency đau) → Handler/DB → Backpressure (nếu DB chậm, báo app giảm tốc) → Throttling (làm mịn output nếu cần).

### B. Phân tích tình huống (3 câu)

**Câu 1: User dùng tối đa 400 req/min nhưng vẫn 429 ở giây 59 và 60**

- **Chẩn đoán**: Đang dùng **fixed window counter**. User gửi 400 req ở giây 59 (cuối cửa sổ N) + 400 req ở giây 60 (đầu cửa sổ N+1) = 800 req trong 2 giây. Limit = 1000 req/min, nhưng fixed window cho phép burst 2× ở boundary → 2000 req trong 2 giây quanh mép.
- **Cơ chế**: Cửa sổ N (0-59s): 400 req ở giây 59 → counter = 400 (< 1000, OK). Cửa sổ N+1 (60-119s): 400 req ở giây 60 → counter = 400 (< 1000, OK). Nhưng thực tế user gửi 800 req trong 2 giây.
- **Đề xuất sửa**: Chuyển sang **sliding window counter** (PART 4.2). Ở giây 60 (elapsed = 0s vào cửa sổ mới), estimate = 400 × (1 − 0) + 400 = 800 (< 1000, vẫn OK). Ở giây 61 (elapsed = 1s), estimate = 400 × 0.983 + 400 = 793.2. Nếu user tiếp tục gửi 400 req ở giây 61, currCount = 800 → estimate = 400 × 0.983 + 800 = 1193.2 (> 1000) → chặn. Sliding window counter phát hiện burst sớm hơn.

**Câu 2: 3 gateway, 429 ratio 0.1% nhưng payment success rate giảm 3%**

- **Nguyên nhân 1 — Keying sai**: Rate limit theo IP, nhưng nhiều user cùng NAT/CGNAT (văn phòng, mobile network) → chung quota. User thật bị 429 dù không spam. Đo: phân tích 429 theo IP, xem có IP nào bị 429 nhiều lần từ nhiều user khác nhau không.
- **Nguyên nhân 2 — Tier config sai**: Gateway config limit cho tier "Pro" nhưng user bị nhầm sang tier "Free" (bug lookup, cache stale) → limit thấp hơn mong đợi. Đo: so sánh tier trong DB vs tier trong rate limit key. Kiểm tra log 429 xem có user "Pro" bị chặn không.
- **Nguyên nhân 3 — Client retry không backoff**: Client nhận 429 nhưng retry ngay lập tức (không có jitter, không exponential backoff) → retry storm → backend quá tải → payment timeout. Đo: so sánh request rate ngay sau 429 vs trước 429. Nếu bằng nhau → client retry storm. Kiểm tra response header có `Retry-After` không.
- **Cách đo phân biệt**: 
  - Log 429 theo key (IP/user/API key) → nếu nhiều user cùng IP bị 429 → keying sai.
  - Log tier lookup → nếu user Pro bị 429 → tier config sai.
  - Timeline request theo giây → nếu spike ngay sau 429 → retry storm.

**Câu 3: Redis master failover 30s — so sánh 3 chiến lược fail**

- **Fail-open (cho qua tất cả)**:
  - Ưu: Không chặn khách hàng thật, payment vẫn nhận request.
  - Nhược: Backend có thể chết vì DDoS/overload trong 30s. Nếu traffic cao (flash-sale), backend sập → payment success rate = 0%.
  - Chọn khi: Resource dư, backend chịu được traffic cao trong 30s.
- **Fail-closed (từ chối tất cả)**:
  - Ưu: An toàn tối đa cho resource, backend không bị overload.
  - Nhược: Outage 100% trong 30s — tất cả payment request bị 429. Self-DoS.
  - Chọn khi: Resource cực kỳ nguy hiểm nếu tràn (admin API, withdrawal).
- **Degraded (fallback local limit giảm mạnh)**:
  - Ưu: Vẫn chặn phần lớn abuse, vẫn phục vụ khách hàng thật. Local limit = global limit × 0.3 (ví dụ: 1000 req/min → 300 req/min per instance). Nếu có 4 instance → tổng 1200 req/min (gần đúng global limit).
  - Nhược: Giới hạn sai (±) trong lúc degrade. Nếu instance không đều traffic, 1 instance có thể cho quá nhiều.
  - Chọn khi: **Payment system** — cân bằng giữa bảo vệ backend và phục vụ khách hàng. 30s degrade chấp nhận được, 30s outage 100% không chấp nhận được.
- **Đề xuất cho payment system**: **Degraded** với local limit = global limit × 0.3 + alert. Lý do: Payment cần availability cao, nhưng cũng cần bảo vệ backend (fraud service, payment gateway). Degraded cho phép tiếp tục phục vụ với limit thấp hơn, tránh cả 2 cực đoan (outage 100% hoặc backend sập). Kèm alert để on-call biết Redis fail và fix nhanh.

### C. Thiết kế hệ thống (2 câu)

**Câu 1: Rate limiting cho platform API công khai 100k developer**

- **Quota theo key, tier, burst**:
  - Free: 10 req/s, burst 20 (token bucket capacity = 20, rate = 10/s)
  - Pro: 100 req/s, burst 200
  - Enterprise: 1000 req/s, burst 2000
  - Key = API key (không phải IP, vì IP đổi liên tục với mobile NAT)
- **Phân tầng edge/app/downstream**:
  - Edge (CDN/WAF): IP limit 50 req/10s — chặn bot/scan sớm, rẻ
  - API Gateway (Kong/Envoy): API key + tier limit — chính sách kinh doanh
  - Application: Per-downstream budget (ví dụ: payment service 50 req/s per merchant) — isolation giữa tenant
- **Headers**: `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (chuẩn IETF draft-ietf-httpapi-ratelimit-headers). `Retry-After` (giây) khi 429. Client tự monitor quota, giảm support ticket.
- **Observability**: Metrics `rate_limited_total`, `429_ratio`, `saturation` (usage/limit). Alert khi `429_ratio > 5%` kéo dài > 5 phút → limit đang chặn khách hàng thật, cần tune. Dashboard theo tier, theo endpoint.
- **Migration limit không downtime**:
  - Bước 1: Deploy code mới hỗ trợ 2 version limit (old + new) trong Redis key khác nhau (ví dụ: `rl:{key}:v1` và `rl:{key}:v2`)
  - Bước 2: Config switch từ v1 → v2 (feature flag, không restart)
  - Bước 3: Monitor 429 ratio, nếu ổn → remove v1 code
  - Bước 4: Nếu 429 ratio tăng vọt → rollback switch về v1
  - Tránh: Đổi limit trực tiếp trên cùng key → client đang dùng quota cũ bị reset đột ngột.

**Câu 2: Admission control cho flash-sale 50k concurrent mua 1.000 suất**

- **Kết hợp rate limit + queue + idempotency**:
  - Rate limit: Token bucket capacity = 20, rate = 5/s per user — làm mịn, vẫn cho burst nhỏ khi sale vừa mở
  - Queue: 50k user vào queue, mỗi user nhận idempotency key (UUID). Queue xử lý theo FIFO, 1.000 suất đầu tiên được mua.
  - Idempotency: User retry với cùng idempotency key → không mua trùng (nếu user bị timeout, retry không mất suất).
- **Vì sao rate limit không đủ**:
  - Rate limit chỉ chặn quá tải (quota), không giải quyết cung-cầu (capacity planning). 50k user hợp lệ, mỗi user gửi 5 req/s = 250k req/s → rate limit cho qua 5 req/s per user, nhưng vẫn có 50k user × 5 req/s = 250k req/s → backend không chịu nổi.
  - Flash-sale 50k concurrent mua 1.000 suất = bài toán admission control (chọn 1.000 người từ 50k), không phải rate limit (chặn spam). Rate limit chỉ giảm traffic xuống mức backend chịu được, nhưng không chọn ai được mua.
  - Cần queue để xử lý cung vượt cầu có kiểm soát: 50k user vào queue, hệ thống xử lý 1.000 suất đầu tiên, trả kết quả cho user (thành công hoặc hết hàng).

### D. Bài tổng hợp (1 câu)

**Design doc 1 trang: Limit policy cho 3 endpoint**

- **Capacity thật**: Backend chịu 2.000 req/s (đo bằng load test).
- **Endpoint 1: GET /products (read-heavy)**:
  - Limit: 1.400 req/s toàn hệ thống (2.000 × 0.7 safety factor)
  - Thuật toán: Sliding window counter (O(1), gần chính xác, xử lý boundary)
  - Vị trí: API Gateway (theo API key + tier)
  - Failure mode: Fail-open (cho qua nếu Redis lỗi) — read-heavy, backend chịu được traffic cao trong 30s
  - Keying: API key > user ID > IP (lớp cuối)
- **Endpoint 2: POST /cart (write)**:
  - Limit: 700 req/s (write nặng hơn read, safety factor 0.35)
  - Thuật toán: Token bucket (burst có kiểm soát, capacity = 20, rate = 10/s per user)
  - Vị trí: Application middleware (per-user quota)
  - Failure mode: Degraded (fallback local limit × 0.3 + alert) — write cần bảo vệ DB
  - Keying: User ID (không phải IP, vì user có thể đổi IP)
- **Endpoint 3: POST /checkout (heavy + payment)**:
  - Limit: 200 req/s (heavy + gọi fraud service, payment gateway)
  - Thuật toán: Sliding window counter (per-merchant quota) + per-downstream budget (fraud service 50 req/s per merchant)
  - Vị trí: Application middleware (trước khi gọi fraud service)
  - Failure mode: Degraded (fallback local limit × 0.3 + alert) — payment cần availability cao, nhưng cũng cần bảo vệ fraud service
  - Keying: Merchant API key (không phải IP, vì merchant có nhiều IP)
- **5 metric phải theo dõi**:
  1. `rate_limited_total` — số request bị 429 theo endpoint, theo tier
  2. `429_ratio` — tỷ lệ 429 / tổng request. Alert nếu > 5% kéo dài > 5 phút
  3. `saturation` — usage/limit theo endpoint, theo tier. Nếu saturation > 80% → cần raise limit hoặc upgrade tier
  4. `downstream_latency` — latency của fraud service, payment gateway. Nếu tăng → giảm per-downstream budget
  5. `redis_errors` — số lỗi Redis (timeout, connection refused). Alert nếu > 1% kéo dài > 1 phút → check Redis cluster health

---

## PART 10 — Hands-on Labs

### Lab 1 — Token Bucket concurrency-safe (Java 17)

**Thời lượng ước lượng**: 45-60 phút

**Đáp án chi tiết**:

```java
public class SearchRateLimiter {
    private final long capacity;          // = 20 (burst)
    private final double refillPerNano;   // = 10 / 1e9
    private final AtomicReference<State> state;

    private record State(double tokens, long lastRefillNanos) {}

    public SearchRateLimiter(long capacity, double refillPerSecond) {
        if (capacity <= 0 || refillPerSecond <= 0) {
            throw new IllegalArgumentException("capacity và refill rate phải > 0");
        }
        this.capacity = capacity;
        this.refillPerNano = refillPerSecond / 1_000_000_000.0;
        this.state = new AtomicReference<>(new State(capacity, System.nanoTime()));
    }

    public record Result(boolean allowed, long retryAfterMs) {}

    public Result tryAcquire(int permits) {
        if (permits <= 0) throw new IllegalArgumentException("permits phải > 0");
        if (permits > capacity) {
            return new Result(false, Long.MAX_VALUE);
        }

        final long now = System.nanoTime();
        for (;;) {
            State s = state.get();

            // Refill theo thời gian đã trôi
            long elapsed = now - s.lastRefillNanos();
            double tokens = s.tokens();
            long last = s.lastRefillNanos();
            if (elapsed > 0) {
                tokens = Math.min(capacity, tokens + elapsed * refillPerNano);
                last = now;
            }

            // Nếu đủ token → trừ và báo ALLOW
            if (tokens >= permits) {
                State next = new State(tokens - permits, last);
                if (state.compareAndSet(s, next)) {
                    return new Result(true, 0);
                }
                // CAS fail → retry
            } else {
                // Không đủ → tính thời điểm đủ token
                double missing = permits - tokens;
                long retryAfterNanos = (long) Math.ceil(missing / refillPerNano);
                long retryAfterMs = Math.max(1, retryAfterNanos / 1_000_000);
                state.compareAndSet(s, new State(tokens, last));
                return new Result(false, retryAfterMs);
            }
        }
    }
}
```

**Test cases**:

```java
@Test void burstNeverExceedsCapacity() {
    SearchRateLimiter limiter = new SearchRateLimiter(20, 10.0);
    int allowed = 0;
    for (int i = 0; i < 100; i++) {
        if (limiter.tryAcquire(1).allowed()) allowed++;
    }
    assertEquals(20, allowed); // burst = capacity = 20
}

@Test void concurrentTotalAllowed() throws Exception {
    SearchRateLimiter limiter = new SearchRateLimiter(20, 10.0);
    int threads = 8, perThread = 1000;
    AtomicInteger allowed = new AtomicInteger();
    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(threads);
    
    for (int t = 0; t < threads; t++) {
        pool.submit(() -> {
            try { start.await(); } catch (InterruptedException ignored) {}
            for (int i = 0; i < perThread; i++) {
                if (limiter.tryAcquire(1).allowed()) allowed.incrementAndGet();
            }
        });
    }
    
    long t0 = System.nanoTime();
    start.countDown();
    pool.shutdown();
    pool.awaitTermination(30, TimeUnit.SECONDS);
    double elapsedSec = (System.nanoTime() - t0) / 1e9;
    long expected = (long) (20 + 10 * elapsedSec);
    
    assertTrue(Math.abs(allowed.get() - expected) <= Math.max(5, expected * 0.02),
        "allowed=" + allowed.get() + " expected≈" + expected);
}

@Test void retryAfterMonotonicWhenDenied() throws Exception {
    SearchRateLimiter limiter = new SearchRateLimiter(1, 1.0); // capacity=1, rate=1/s
    limiter.tryAcquire(1); // consume 1 token
    
    Result r1 = limiter.tryAcquire(1);
    assertFalse(r1.allowed());
    long retry1 = r1.retryAfterMs();
    
    Thread.sleep(100); // wait 100ms
    
    Result r2 = limiter.tryAcquire(1);
    assertFalse(r2.allowed());
    long retry2 = r2.retryAfterMs();
    
    assertTrue(retry2 < retry1, "retryAfter should decrease as bucket refills");
}
```

**Rubric chấm**:

- **Functional (40%)**:
  - Thread-safe qua CAS (không dùng `synchronized`) — 15 điểm
  - Refill math đúng: `min(capacity, tokens + elapsed * rate)` — 10 điểm
  - Trả `retryAfterMs` đúng khi deny — 10 điểm
  - Dùng `System.nanoTime()` (monotonic) — 5 điểm
- **Performance (30%)**:
  - CAS loop không livelock (8 threads × 1000 lần hoàn thành < 5s) — 15 điểm
  - Throughput cao hơn `synchronized` version (đo bằng JMH hoặc đơn giản `System.nanoTime()`) — 15 điểm
- **Code quality (30%)**:
  - State immutable (record) — 10 điểm
  - Validate input (capacity > 0, permits > 0) — 5 điểm
  - Không có race condition (test concurrency xanh) — 10 điểm
  - Extension: hỗ trợ `permits > 1` — 5 điểm (bonus)

**Acceptance criteria**:
- Test concurrency xanh (total allowed ≈ capacity + rate × duration, tolerance ±2%)
- Burst ≤ capacity trong mọi test
- `retryAfterMs` đúng ±50ms

---

### Lab 2 — Rate limiter phân tán Redis + Express (TypeScript)

**Thời lượng ước lượng**: 60-75 phút

**Đáp án chi tiết**:

```typescript
// rateLimiterRedis.ts
import { createClient } from 'redis';

export interface LimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

const TOKEN_BUCKET_LUA = `
local capacity = tonumber(ARGV[1])
local rate     = tonumber(ARGV[2])
local now      = tonumber(ARGV[3])
local permits  = tonumber(ARGV[4])

local b = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(b[1])
local ts     = tonumber(b[2])
if tokens == nil then tokens = capacity; ts = now end

local elapsed = math.max(0, now - ts) / 1000.0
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
redis.call('PEXPIRE', KEYS[1], math.ceil((capacity / rate) * 2000) + 60000)
return {allowed, retry_ms, math.floor(tokens + 0.5)}
`;

export class RateLimiterRedis {
  private sha?: string;

  constructor(
    private client: ReturnType<typeof createClient>,
    private capacity: number,
    private ratePerSec: number
  ) {}

  async init() {
    this.sha = await this.client.sendCommand(['SCRIPT', 'LOAD', TOKEN_BUCKET_LUA]) as string;
  }

  async tryAcquire(apiKey: string, permits = 1): Promise<LimitResult> {
    try {
      const nowMs = Date.now();
      const result = await this.client.sendCommand([
        'EVALSHA', this.sha!, '1', `rl:${apiKey}`,
        String(this.capacity), String(this.ratePerSec),
        String(nowMs), String(permits)
      ]) as [number, number, number];

      const [allowed, retryAfterMs, remaining] = result;
      return {
        allowed: allowed === 1,
        remaining,
        retryAfterMs
      };
    } catch (err) {
      console.warn('Redis error, fail-open:', err);
      return { allowed: true, remaining: -1, retryAfterMs: 0 };
    }
  }
}

// middleware.ts
import { RateLimiterRedis } from './rateLimiterRedis';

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

**Test cases**:

```typescript
// Test 1: 150 request đồng thời qua 4 instance
import autocannon from 'autocannon';

const instance = autocannon({
  url: 'http://localhost:3000/api',
  connections: 50,
  duration: 10,
  requests: [{
    method: 'GET',
    path: '/api',
    headers: { 'x-api-key': 'test-key' }
  }]
});

// Kết quả: tổng 200 OK ≈ 100 (±2%), 429 ≈ 50

// Test 2: Header có mặt ở cả 200 và 429
const res200 = await fetch('http://localhost:3000/api', {
  headers: { 'x-api-key': 'test-key' }
});
console.log(res200.headers.get('X-RateLimit-Remaining')); // có giá trị

const res429 = await fetch('http://localhost:3000/api', {
  headers: { 'x-api-key': 'test-key' }
});
console.log(res429.headers.get('Retry-After')); // có giá trị

// Test 3: Redis down → 100% request vẫn 200
// Kill Redis: docker stop redis
// Gửi 10 request → tất cả 200 OK, log có warning "Redis error, fail-open"
```

**Rubric chấm**:

- **Functional (40%)**:
  - Lua script nguyên tử (token bucket hoặc sliding counter) — 15 điểm
  - Wrapper `RateLimiterRedis` dùng `EVALSHA` (không gửi lại script mỗi request) — 10 điểm
  - Fail-open khi Redis lỗi (có log warning) — 10 điểm
  - Middleware Express gắn `/api/*` — 5 điểm
- **Performance (30%)**:
  - Tổng request qua 4 instance đúng quota ±2% — 20 điểm
  - Throughput cao (autocannon 50 connections × 10s hoàn thành < 15s) — 10 điểm
- **Code quality (30%)**:
  - Header `X-RateLimit-Remaining` có mặt ở cả 200 và 429 — 10 điểm
  - `Retry-After` tính đúng (giây, không phải ms) — 10 điểm
  - Extension: per-tier limits (free/pro) — 10 điểm (bonus)

**Acceptance criteria**:
- 150 request đồng thời qua 4 instance → request qua được ≈ 100 (±2%)
- Header có mặt ở cả 200 và 429
- Redis down → 100% request vẫn 200 + log warning (fail-open)

---

### Lab 3 — Multi-tier rate limiting cho Payment API

**Thời lượng ước lượng**: 75-90 phút

**Đáp án chi tiết**:

```typescript
// rateLimitChain.ts
export interface LimiterResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
  name: string;
}

export interface Limiter {
  name: string;
  tryAcquire(key: string, permits?: number): Promise<LimiterResult>;
}

export class RateLimitChain {
  constructor(private limiters: Limiter[]) {}

  async check(key: string, meta: Record<string, string> = {}): Promise<LimiterResult> {
    for (const limiter of this.limiters) {
      const result = await limiter.tryAcquire(key, 1);
      if (!result.allowed) {
        // Structured log JSON
        console.log(JSON.stringify({
          event: 'rate_limited',
          merchant_id: meta.merchant_id ?? key,
          limit: limiter.name,
          retry_after: result.retryAfterMs,
          request_id: meta.request_id,
          timestamp: new Date().toISOString()
        }));
        return result;
      }
    }
    return { allowed: true, remaining: -1, retryAfterMs: 0, name: 'all_passed' };
  }
}

// slidingWindowCounter.ts
import { createClient } from 'redis';

const SLIDING_COUNTER_LUA = `
local window = tonumber(ARGV[1])
local now    = tonumber(ARGV[2])
local max    = tonumber(ARGV[3])

local prev = tonumber(redis.call('GET', KEYS[1]) or '0')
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
`;

export class SlidingWindowCounterLimiter implements Limiter {
  name = 'sliding_window';
  private sha?: string;

  constructor(
    private client: ReturnType<typeof createClient>,
    private windowMs: number,
    private max: number
  ) {}

  async init() {
    this.sha = await this.client.sendCommand(['SCRIPT', 'LOAD', SLIDING_COUNTER_LUA]) as string;
  }

  async tryAcquire(merchantId: string): Promise<LimiterResult> {
    const now = Date.now();
    const windowStart = now - (now % this.windowMs);
    const prevKey = `rl:${merchantId}:prev:${windowStart - this.windowMs}`;
    const currKey = `rl:${merchantId}:curr:${windowStart}`;

    const result = await this.client.sendCommand([
      'EVALSHA', this.sha!, '2', prevKey, currKey,
      String(this.windowMs), String(now), String(this.max)
    ]) as [number, number, number];

    const [allowed, remaining, resetMs] = result;
    return {
      allowed: allowed === 1,
      remaining,
      retryAfterMs: resetMs - now,
      name: this.name
    };
  }
}

// dailyCap.ts
export class DailyCapLimiter implements Limiter {
  name = 'daily_cap';

  constructor(
    private client: ReturnType<typeof createClient>,
    private maxPerDay: number
  ) {}

  async tryAcquire(merchantId: string): Promise<LimiterResult> {
    const today = new Date().toISOString().split('T')[0]; // yyyy-mm-dd
    const key = `rl:${merchantId}:daily:${today}`;

    const count = await this.client.incr(key);
    if (count === 1) {
      await this.client.expire(key, 48 * 3600); // 48h TTL
    }

    const allowed = count <= this.maxPerDay;
    return {
      allowed,
      remaining: Math.max(0, this.maxPerDay - count),
      retryAfterMs: allowed ? 0 : 24 * 3600 * 1000, // retry tomorrow
      name: this.name
    };
  }
}

// perDownstreamBudget.ts
export class PerDownstreamBudgetLimiter implements Limiter {
  name = 'per_downstream';

  constructor(
    private client: ReturnType<typeof createClient>,
    private downstream: string, // 'fraud' or 'payment'
    private maxPerSec: number
  ) {}

  async tryAcquire(merchantId: string): Promise<LimiterResult> {
    const key = `rl:${merchantId}:${this.downstream}`;
    const now = Date.now();
    const windowStart = now - (now % 1000); // 1s window
    const windowKey = `${key}:${windowStart}`;

    const count = await this.client.incr(windowKey);
    if (count === 1) {
      await this.client.pexpire(windowKey, 2000); // 2s TTL
    }

    const allowed = count <= this.maxPerSec;
    return {
      allowed,
      remaining: Math.max(0, this.maxPerSec - count),
      retryAfterMs: allowed ? 0 : 1000,
      name: this.name
    };
  }
}
```

**Test cases**:

```typescript
@Test void merchantSpamIsolated() {
    // merchant A spam 500 req/phút
    const limiterA = new SlidingWindowCounterLimiter(redis, 60000, 100);
    let allowedA = 0;
    for (let i = 0; i < 500; i++) {
        const r = await limiterA.tryAcquire('merchantA');
        if (r.allowed) allowedA++;
    }
    assert(allowedA >= 98 && allowedA <= 102); // ≈100 qua

    // merchant B gửi 50 req trong cùng lúc
    const limiterB = new SlidingWindowCounterLimiter(redis, 60000, 100);
    let allowedB = 0;
    for (let i = 0; i < 50; i++) {
        const r = await limiterB.tryAcquire('merchantB');
        if (r.allowed) allowedB++;
    }
    assert(allowedB === 50); // 100% qua (isolation)
}

@Test void dailyCapEnforced() {
    const limiter = new DailyCapLimiter(redis, 100);
    
    // Fake clock: ngày hôm nay
    let allowed = 0;
    for (let i = 0; i < 150; i++) {
        const r = await limiter.tryAcquire('merchant1');
        if (r.allowed) allowed++;
    }
    assert(allowed === 100); // daily cap = 100

    // Fake clock nhảy sang ngày mới
    // (inject mock Date.now() hoặc dùng fake timer)
    // Reset counter → 100 req tiếp theo vẫn qua
}

@Test void auditLogOnDeny() {
    const chain = new RateLimitChain([limiter1, limiter2]);
    const meta = { merchant_id: 'merchant1', request_id: 'req-123' };
    
    // Giả sử limiter1 deny
    const result = await chain.check('merchant1', meta);
    assertFalse(result.allowed);
    
    // Kiểm tra log có đủ field
    // (mock console.log, check JSON output)
    // event: 'rate_limited'
    // merchant_id: 'merchant1'
    // limit: 'sliding_window'
    // retry_after: <value>
    // request_id: 'req-123'
    // timestamp: <ISO string>
}
```

**Rubric chấm**:

- **Functional (40%)**:
  - `RateLimitChain` chạy lần lượt, deny fail-fast (không gọi limiter sau) — 15 điểm
  - Sliding window counter Redis (2 key prev/curr, weighted) — 10 điểm
  - Per-downstream budget limiter (bucket riêng cho fraud service) — 10 điểm
  - Structured log JSON khi deny (đủ field: merchant_id, limit, retry_after, request_id) — 5 điểm
- **Performance (30%)**:
  - 1 merchant spam 500 req/phút → đúng 100 qua (±2%) — 15 điểm
  - Merchant khác không ảnh hưởng (isolation) — 15 điểm
- **Code quality (30%)**:
  - Unit test với fake clock (inject `now`) — 10 điểm
  - Integration test đa-instance — 10 điểm
  - Runbook: "Redis chết thì sao?" — chọn degraded (fallback local ×0.3) cho payment — 10 điểm

**Acceptance criteria**:
- 1 merchant spam 500 req/phút → đúng 100 qua
- Merchant khác không ảnh hưởng (isolation)
- Log audit đủ field
- Chain deny nhanh (không gọi limiter sau khi limiter trước deny)

---

## Thời lượng tổng cộng

- **Lab 1**: 45-60 phút
- **Lab 2**: 60-75 phút
- **Lab 3**: 75-90 phút
- **Tổng**: 180-225 phút (3-3.75 giờ)

---

## Self-check questions (nếu có)

Bài không có câu tự kiểm tra riêng biệt ngoài PART 12 và checklist PART 14.3. Checklist PART 14.3 là self-assessment, không có đáp án cụ thể (học viên tự đánh giá "có thể làm được" hay không).

---

## Ghi chú thêm

- **PART 12 D (bài tổng hợp)**: Không có đáp án mẫu cố định. Rubric chấm: limit number xuất phát từ capacity (2.000 req/s × safety factor), có trade-off (thuật toán, vị trí, failure mode), có 5 metric cụ thể.
- **Lab extension**: Các lab có phần extension (bonus) cho học viên muốn thử sức thêm. Extension không bắt buộc để pass lab.
- **Fail strategy**: Lab 2 và Lab 3 yêu cầu quyết định fail-open/closed/degraded. Đây là quyết định kinh doanh, không có "đúng/sai" tuyệt đối. Rubric chấm dựa trên lý do viết trong runbook (có chủ đích, có alert, có người chịu trách nhiệm).
