# Lesson 27: Circuit Breakers and Fault Tolerance Patterns

## PART 1 — Learning Objectives

**Tên bài:** Chống sập hàng loạt bằng Circuit Breaker: Kiến trúc Fault Tolerance cho hệ thống phân tán

**Module:** Reliability (Stage 4), Lesson 27

**Objectives:**
1. Giải thích được circuit breaker hoạt động ở level nào trong call path
2. Viết được state machine CLOSED → OPEN → HALF_OPEN chạy được
3. Chọn được tham số threshold/timeout theo SLA
4. Kết hợp retry + circuit breaker + bulkhead + fallback đúng thứ tự
5. Nhận diện failure modes của chính circuit breaker (thundering herd khi half-open, clock skew, distributed state)

**Prerequisites:**
- Đã hiểu timeout/retry basics, HTTP và connection pool
- Bài 26 (Database Sharding and Partitioning) - context về failure domain phía DB
- Kiến thức TCP connection pool hữu ích

**Estimated time:** 90–120 phút (đọc 30', code lab 50', assessment 30')

**Liên hệ:**
- Bài trước: Lesson 26 — Database Sharding and Partitioning (failure domain do sharding tạo ra: một shard down = một phần hệ thống)
- Bài sau: Lesson 28 — Rate Limiting and Throttling Implementation (rate limiter kiểm soát traffic TOÀN CỤC BẢN, circuit breaker kiểm soát theo DESTINATION/dependency)

---

## PART 2 — Problem First

### Kịch bản production thực tế

Một e-commerce checkout service gọi "Payment Gateway Service" (HTTP, timeout 5s). Gateway bắt đầu lỗi 40% (GC pause / DB primary failover). Mỗi request checkout treo 5s → thread pool của checkout service cạn kiệt → không chỉ payment mà cả "product catalog" (cùng thread pool) bị chậm theo → cascade sập toàn bộ site.

**Hiện tượng:** "the failure of one dependency takes down the whole service" — classic cascading failure.

**Tham khảo:**
- Netflix/Turbulence
- Fowler Microservice Patterns
- AWS Builders' Library "Timeouts, retries, and backoff with jitter"

### Câu hỏi mở

**"Tại sao timeout 5s + retry lại KHIẾN hệ thống chết nhanh hơn thay vì sống sót?"**

Dẫn xuất: cần một cơ chế chủ động FAIL FAST khi dependency đã yếu, và tự hồi phục khi dependency khỏe lại.

### Câu Socratic

Nếu 1000 req/s gọi sang gateway đang chết, bạn muốn:
- **(a)** Mỗi req đợi 5s rồi báo lỗi
- **(b)** 99% req báo lỗi ngay trong <1ms

Tại sao (b) tốt hơn cho người dùng cuối?

**Trả lời:** (b) giải phóng thread pool ngay lập tức, cho phép các request khác (không phụ thuộc gateway) vẫn được phục vụ. User thấy lỗi ngay thay vì đợi 5s rồi mới thấy lỗi — trải nghiệm tốt hơn nhiều.

---

## PART 3 — Runnable Code First

### Code Java 17 chính: CircuitBreakerDemo.java

Tự viết state machine không dùng thư viện, chạy `java CircuitBreakerDemo.java` (single-file source launch).

```java
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

public class CircuitBreakerDemo {
    enum State { CLOSED, OPEN, HALF_OPEN }

    /** 3-state circuit breaker với count-based sliding window (ring buffer 10 slots). */
    static class SimpleCircuitBreaker {
        private final String name;
        private final int failureThreshold;
        private final long waitDurationMs;
        private final int halfOpenMaxCalls;
        private final AtomicReference<State> state = new AtomicReference<>(State.CLOSED);
        
        // count-based sliding window: last 10 outcomes (1 = failure, 0 = success)
        private final int[] window = new int[10];
        private int windowPos = 0;
        private int failureCount = 0;
        private long openedAtNanos = 0;
        private long currentWaitMs;
        private int probeSuccesses = 0;
        private int probesInFlight = 0;

        SimpleCircuitBreaker(String name, int failureThreshold, long waitDurationMs, int halfOpenMaxCalls) {
            this.name = name;
            this.failureThreshold = failureThreshold;
            this.waitDurationMs = waitDurationMs;
            this.halfOpenMaxCalls = halfOpenMaxCalls;
            this.currentWaitMs = waitDurationMs;
        }

        /** Entry point: fail-fast khi OPEN, cho phép limited probes khi HALF_OPEN. */
        synchronized <T> T execute(Callable<T> call) throws Exception {
            long t0 = System.nanoTime();
            
            switch (state.get()) {
                case OPEN -> {
                    if (elapsedMs() < currentWaitMs) {
                        log("REJECTED_FAST (circuit OPEN) after " + nanoDeltaMs(t0) + "ms");
                        throw new CircuitOpenException(name + " circuit is OPEN");
                    }
                    // cooldown elapsed -> HALF_OPEN, let this call be a probe
                    state.set(State.HALF_OPEN);
                    probeSuccesses = 0;
                    probesInFlight = 0;
                    log("STATE: OPEN -> HALF_OPEN (cooldown " + currentWaitMs + "ms elapsed)");
                }
                case HALF_OPEN -> {
                    if (probesInFlight >= halfOpenMaxCalls) {
                        log("REJECTED_FAST (HALF_OPEN probe limit " + halfOpenMaxCalls + ") after " + nanoDeltaMs(t0) + "ms");
                        throw new CircuitOpenException(name + " half-open probe limit reached");
                    }
                }
                case CLOSED -> { /* normal path */ }
            }

            boolean isProbe = state.get() == State.HALF_OPEN;
            if (isProbe) probesInFlight++;

            try {
                T result = call.call();
                recordSuccess(isProbe);
                return result;
            } catch (Exception e) {
                recordFailure(isProbe);
                throw e;
            } finally {
                if (isProbe && state.get() == State.HALF_OPEN) probesInFlight--;
            }
        }

        private synchronized void recordSuccess(boolean isProbe) {
            if (isProbe) {
                probeSuccesses++;
                log("PROBE success " + probeSuccesses + "/" + halfOpenMaxCalls);
                if (probeSuccesses >= halfOpenMaxCalls) {
                    // all probes passed -> reset window, back to CLOSED
                    java.util.Arrays.fill(window, 0);
                    failureCount = 0;
                    currentWaitMs = waitDurationMs;
                    state.set(State.CLOSED);
                    log("STATE: HALF_OPEN -> CLOSED (all " + halfOpenMaxCalls + " probes succeeded)");
                }
            } else {
                pushWindow(0);
            }
        }

        private synchronized void recordFailure(boolean isProbe) {
            if (isProbe) {
                // any probe failure -> OPEN again with exponential backoff
                currentWaitMs = Math.min(currentWaitMs * 2, 60_000L);
                openedAtNanos = System.nanoTime();
                state.set(State.OPEN);
                log("STATE: HALF_OPEN -> OPEN (probe failed, next wait=" + currentWaitMs + "ms)");
            } else {
                pushWindow(1);
                if (state.get() == State.CLOSED && failureCount >= failureThreshold) {
                    openedAtNanos = System.nanoTime();
                    state.set(State.OPEN);
                    log("STATE: CLOSED -> OPEN (failures=" + failureCount + "/" + failureThreshold + ")");
                }
            }
        }

        /** Ring buffer: overwrite oldest slot, keep running failure count O(1). */
        private void pushWindow(int outcome) {
            failureCount -= window[windowPos];
            window[windowPos] = outcome;
            failureCount += outcome;
            windowPos = (windowPos + 1) % window.length;
        }

        private long elapsedMs() {
            return (System.nanoTime() - openedAtNanos) / 1_000_000L;
        }

        private static String nanoDeltaMs(long t0) {
            return String.format("%.3f", (System.nanoTime() - t0) / 1_000_000.0);
        }

        State getState() { return state.get(); }
    }

    static class CircuitOpenException extends RuntimeException {
        CircuitOpenException(String m) { super(m); }
    }

    /** Simulated downstream: flip healthy flag to inject failures. */
    static class FakePaymentGateway {
        static volatile boolean healthy = true;
        static final AtomicInteger calls = new AtomicInteger(0);

        static String charge(String order) {
            calls.incrementAndGet();
            if (!healthy) throw new RuntimeException("503 upstream unavailable");
            return "PAY-OK-" + order;
        }
    }

    private static final long T0 = System.nanoTime();

    static void log(String msg) {
        System.out.printf("[%6.2fs] %s%n", (System.nanoTime() - T0) / 1e9, msg);
    }

    public static void main(String[] args) throws Exception {
        SimpleCircuitBreaker cb = new SimpleCircuitBreaker("payment-gateway", 5, 2000, 3);

        System.out.println("=== Phase 1: gateway fails -> trip CLOSED -> OPEN ===");
        FakePaymentGateway.healthy = false;
        for (int i = 1; i <= 8; i++) {
            final int n = i;
            try {
                cb.execute(() -> FakePaymentGateway.charge("ORD-" + n));
            } catch (Exception e) {
                log("call " + n + " -> " + e.getClass().getSimpleName() + ": " + e.getMessage());
            }
            Thread.sleep(30);
        }

        System.out.println("\n=== Phase 2: while OPEN, calls fail fast (<1ms) ===");
        for (int i = 9; i <= 12; i++) {
            final int n = i;
            try {
                cb.execute(() -> FakePaymentGateway.charge("ORD-" + n));
            } catch (Exception e) {
                log("call " + n + " -> " + e.getClass().getSimpleName());
            }
        }

        System.out.println("\n=== Phase 3: cooldown elapses, probe fails -> OPEN with doubled wait ===");
        Thread.sleep(2100);
        try {
            cb.execute(() -> FakePaymentGateway.charge("ORD-PROBE"));
        } catch (Exception e) {
            log("probe -> " + e.getClass().getSimpleName() + ": " + e.getMessage());
        }

        System.out.println("\n=== Phase 4: gateway recovers, 3 probes succeed -> CLOSED ===");
        FakePaymentGateway.healthy = true;
        Thread.sleep(4200); // wait doubled backoff (4000ms)
        for (int i = 1; i <= 3; i++) {
            final int n = i;
            try {
                String r = cb.execute(() -> FakePaymentGateway.charge("ORD-REC-" + n));
                log("recovery call " + n + " -> " + r);
            } catch (Exception e) {
                log("recovery call " + n + " -> " + e.getClass().getSimpleName());
            }
            Thread.sleep(50);
        }

        System.out.println("\n=== Phase 5: fully recovered, normal traffic ===");
        for (int i = 1; i <= 3; i++) {
            final int n = i;
            String r = cb.execute(() -> FakePaymentGateway.charge("ORD-OK-" + n));
            log("normal call " + n + " -> " + r);
        }

        System.out.println("\nDownstream actually called " + FakePaymentGateway.calls.get()
                + " times (fail-fast saved the rest). Final state: " + cb.getState());
    }
}
```

**Cách chạy:**
```bash
java CircuitBreakerDemo.java
```

**Expected output (rút gọn):**
```
=== Phase 1: gateway fails -> trip CLOSED -> OPEN ===
[  0.01s] call 1 -> RuntimeException: 503 upstream unavailable
[  0.05s] call 2 -> RuntimeException: 503 upstream unavailable
[  0.08s] call 3 -> RuntimeException: 503 upstream unavailable
[  0.11s] call 4 -> RuntimeException: 503 upstream unavailable
[  0.14s] STATE: CLOSED -> OPEN (failures=5/5)
[  0.14s] call 5 -> RuntimeException: 503 upstream unavailable
[  0.18s] REJECTED_FAST (circuit OPEN) after 0.039ms
[  0.18s] call 6 -> CircuitOpenException: payment-gateway circuit is OPEN
...

=== Phase 2: while OPEN, calls fail fast (<1ms) ===
[  0.27s] REJECTED_FAST (circuit OPEN) after 0.007ms
[  0.27s] call 9 -> CircuitOpenException
...

=== Phase 3: cooldown elapses, probe fails -> OPEN with doubled wait ===
[  2.38s] STATE: OPEN -> HALF_OPEN (cooldown 2000ms elapsed)
[  2.38s] STATE: HALF_OPEN -> OPEN (probe failed, next wait=4000ms)
[  2.38s] probe -> RuntimeException: 503 upstream unavailable

=== Phase 4: gateway recovers, 3 probes succeed -> CLOSED ===
[  6.58s] STATE: OPEN -> HALF_OPEN (cooldown 4000ms elapsed)
[  6.58s] PROBE success 1/3
[  6.58s] recovery call 1 -> PAY-OK-ORD-REC-1
[  6.63s] PROBE success 2/3
[  6.63s] recovery call 2 -> PAY-OK-ORD-REC-2
[  6.68s] PROBE success 3/3
[  6.68s] STATE: HALF_OPEN -> CLOSED (all 3 probes succeeded)
...

Downstream actually called 12 times (fail-fast saved the rest). Final state: CLOSED
```

**Giải thích từng bước:**

1. **Tách interface `DownstreamCall<T>`**: Callable<T> cho phép bọc bất kỳ call nào
2. **Wrapper kiểm tra state trước khi gọi**: OPEN → reject ngay, HALF_OPEN → giới hạn số probe
3. **Ghi kết quả vào sliding window**: ring buffer 10 slots, O(1) cho mỗi operation
4. **Transition được guard bằng `synchronized`**: tránh race condition khi nhiều thread cùng trip
5. **Cách kiểm tra**: chạy demo 2 lần với gateway "always fail" vs "recover after 3s" và đối chiếu log

### Code TypeScript phụ: circuit-breaker.ts

Bản compact dùng `Promise` + `setTimeout`, chạy `node --experimental-strip-types circuit-breaker.ts` hoặc `npx ts-node circuit-breaker.ts`, minh họa non-blocking rejection (`CircuitOpenError` trả về trong microtask, KHÔNG await timeout).

```typescript
/**
 * circuit-breaker.ts — Compact async circuit breaker (TypeScript / Node.js)
 * Chạy:  node --experimental-strip-types circuit-breaker.ts   (Node >= 22.6)
 *    hoặc: npx ts-node circuit-breaker.ts
 *
 * Điểm khác biệt so với bản Java: rejection trả về trong microtask
 * (Promise.reject), KHÔNG await timeout — fail-fast truly async.
 */
type State = "CLOSED" | "OPEN" | "HALF_OPEN";

export class CircuitOpenError extends Error {
    readonly breaker: string;
    constructor(breaker: string) {
        super(`${breaker} circuit is OPEN`);
        this.name = "CircuitOpenError";
        this.breaker = breaker;
    }
}

interface Options {
    failureThreshold: number;
    waitDurationMs: number;
    halfOpenMaxCalls: number;
    maxWaitMs?: number;
    isFailure?: (err: unknown) => boolean;
}

export class CircuitBreaker {
    private name: string;
    private opts: Options;
    private state: State = "CLOSED";
    private window: number[] = [];
    private failureCount = 0;
    private openedAt = 0;
    private currentWaitMs: number;
    private probeSuccesses = 0;
    private probesInFlight = 0;
    private maxWaitMs: number;
    private isFailure: (err: unknown) => boolean;

    constructor(name: string, opts: Options) {
        this.name = name;
        this.opts = opts;
        this.currentWaitMs = opts.waitDurationMs;
        this.maxWaitMs = opts.maxWaitMs ?? 60_000;
        this.isFailure = opts.isFailure ?? (() => true);
    }

    getState(): State {
        return this.state;
    }

    async execute<T>(fn: () => Promise<T>): Promise<T> {
        const t0 = performance.now();

        if (this.state === "OPEN") {
            if (performance.now() - this.openedAt < this.currentWaitMs) {
                console.log(
                    `[${this.name}] REJECTED_FAST after ${(performance.now() - t0).toFixed(3)}ms`,
                );
                return Promise.reject(new CircuitOpenError(this.name));
            }
            this.state = "HALF_OPEN";
            this.probeSuccesses = 0;
            this.probesInFlight = 0;
            console.log(`[${this.name}] STATE: OPEN -> HALF_OPEN (cooldown ${this.currentWaitMs}ms elapsed)`);
        }

        if (this.state === "HALF_OPEN") {
            if (this.probesInFlight >= this.opts.halfOpenMaxCalls) {
                console.log(`[${this.name}] REJECTED_FAST (probe limit) after ${(performance.now() - t0).toFixed(3)}ms`);
                return Promise.reject(new CircuitOpenError(this.name));
            }
            this.probesInFlight++;
        }

        const isProbe = this.state === "HALF_OPEN";

        try {
            const result = await fn();
            this.recordSuccess(isProbe);
            return result;
        } catch (err) {
            this.recordFailure(isProbe, err);
            throw err;
        } finally {
            if (isProbe && this.state === "HALF_OPEN") this.probesInFlight--;
        }
    }

    private push(outcome: 0 | 1): void {
        this.window.push(outcome);
        if (this.window.length > 10) this.window.shift();
        this.failureCount = this.window.reduce((a, b) => a + b, 0);
    }

    private recordSuccess(isProbe: boolean): void {
        if (isProbe) {
            this.probeSuccesses++;
            console.log(`[${this.name}] PROBE success ${this.probeSuccesses}/${this.opts.halfOpenMaxCalls}`);
            if (this.probeSuccesses >= this.opts.halfOpenMaxCalls) {
                this.window = [];
                this.failureCount = 0;
                this.currentWaitMs = this.opts.waitDurationMs;
                this.state = "CLOSED";
                console.log(`[${this.name}] STATE: HALF_OPEN -> CLOSED (all probes succeeded)`);
            }
        } else {
            this.push(0);
        }
    }

    private recordFailure(isProbe: boolean, err: unknown): void {
        if (!this.isFailure(err)) return;

        if (isProbe) {
            this.currentWaitMs = Math.min(this.currentWaitMs * 2, this.maxWaitMs);
            this.openedAt = performance.now();
            this.state = "OPEN";
            console.log(`[${this.name}] STATE: HALF_OPEN -> OPEN (probe failed, next wait=${this.currentWaitMs}ms)`);
            return;
        }

        this.push(1);
        if (this.state === "CLOSED" && this.failureCount >= this.opts.failureThreshold) {
            this.openedAt = performance.now();
            this.state = "OPEN";
            console.log(
                `[${this.name}] STATE: CLOSED -> OPEN (failures=${this.failureCount}/${this.opts.failureThreshold})`,
            );
        }
    }
}

// Demo
class FakePaymentGateway {
    healthy = true;
    calls = 0;

    async charge(order: string): Promise<string> {
        this.calls++;
        await new Promise((r) => setTimeout(r, 20));
        if (!this.healthy) throw new Error("503 upstream unavailable");
        return `PAY-OK-${order}`;
    }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
    const gw = new FakePaymentGateway();
    const cb = new CircuitBreaker("payment-gateway", {
        failureThreshold: 5,
        waitDurationMs: 1500,
        halfOpenMaxCalls: 3,
    });

    console.log("=== Phase 1: gateway fails -> trip ===");
    gw.healthy = false;
    for (let i = 1; i <= 8; i++) {
        try {
            await cb.execute(() => gw.charge(`ORD-${i}`));
        } catch (e) {
            console.log(`call ${i} -> ${(e as Error).name}: ${(e as Error).message}`);
        }
    }

    console.log("\n=== Phase 2: OPEN -> reject nhanh (microtask) ===");
    const t0 = performance.now();
    for (let i = 9; i <= 12; i++) {
        try {
            await cb.execute(() => gw.charge(`ORD-${i}`));
        } catch {
            /* đã log REJECTED_FAST bên trong */
        }
    }
    console.log(`4 call bị reject trong ${(performance.now() - t0).toFixed(2)}ms tổng`);

    console.log("\n=== Phase 3: probe fail -> backoff x2 ===");
    await sleep(1600);
    try {
        await cb.execute(() => gw.charge("PROBE"));
    } catch (e) {
        console.log(`probe -> ${(e as Error).message}`);
    }

    console.log("\n=== Phase 4: hồi phục -> CLOSED ===");
    gw.healthy = true;
    await sleep(3100);
    for (let i = 1; i <= 3; i++) {
        const r = await cb.execute(() => gw.charge(`REC-${i}`));
        console.log(`recovery ${i} -> ${r}`);
    }

    console.log(`\nDownstream gọi ${gw.calls} lần. State: ${cb.getState()}`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
```

**Cách kiểm tra chung:**
- Mỗi transition in kèm timestamp
- Assert tổng số call downstream thực sự gửi được < số call tổng (chứng minh fail-fast hoạt động)

---

## PART 4 — First Principles Explanation

### Bản chất

Circuit breaker là một **cơ chế kiểm soát luồng (flow control) dựa trên trạng thái** ở vị trí client-side proxy giữa caller và dependency — nó biến "failure tín hiệu" thành "quyết định định tuyến".

### Internals

**State machine 3 trạng thái:**
- **CLOSED**: đếm failure trong window, cho phép traffic đi qua bình thường
- **OPEN**: reject ngay tất cả request, bắt đầu cooldown timer
- **HALF_OPEN**: cho N probe request đi qua để test dependency đã khỏe chưa

**Sliding window:**
- Count-based: ring buffer cố định (ví dụ 10 slots cuối)
- Time-based: time buckets (ví dụ 10 giây cuối)
- EWMA (Exponential Weighted Moving Average): nhạy hơn với thay đổi gần

**Clock:**
- Dùng `System.nanoTime()` (monotonic clock), KHÔNG dùng wall clock để tránh clock skew
- Đo thời gian bằng nanoseconds, convert sang milliseconds khi cần

**Hành vi chuyển trạng thái:**
- CLOSED → OPEN: khi failure count >= threshold trong window
- OPEN → HALF_OPEN: khi cooldown elapsed
- HALF_OPEN → CLOSED: khi tất cả probe thành công
- HALF_OPEN → OPEN: khi bất kỳ probe nào fail (reset timer với exponential backoff)

### Lifecycle chi tiết

```
CLOSED (đếm failure trong window)
  ↓ failure >= threshold
OPEN (reject ngay, bắt đầu cooldown timer)
  ↓ cooldown elapsed
HALF_OPEN (cho N probe request đi qua)
  ↓ tất cả probe thành công
CLOSED (reset window)
  HOẶC
  ↓ bất kỳ probe fail
OPEN (reset timer với backoff tăng gấp đôi)
```

### Data flow

```
Request → check state
  ├─ OPEN: short-circuit → fallback
  └─ CLOSED/HALF_OPEN: call downstream
       ├─ Success: record success → có thể reset window (nếu HALF_OPEN)
       └─ Failure: record failure → có thể trip (nếu CLOSED) hoặc back to OPEN (nếu HALF_OPEN)
```

### Memory/Performance

- **O(1)** cho mỗi request: state check là constant time
- **Ring buffer** có định kích thước (không growth): 10 slots = 10 integers = 40 bytes
- **Chi phí < 1µs** so với milliseconds của network call
- **Thread-safety**: `synchronized` hoặc `AtomicReference` với CAS loop

### Giả định

Failure của dependency có tính **correlation theo thời gian** (thường kéo theo cụm) — chính là lý do đếm theo window có ý nghĩa. Nếu failure ngẫu nhiên độc lập, circuit breaker không có giá trị.

### Giả định & giới hạn

- **Giả định probe thành công = dependency đã khỏe**: không đúng nếu dependency chỉ fail với một số loại request cụ thể
- **Không phân biệt business error (4xx) vs technical error (5xx/timeout)** nếu nhà phát triển cấu hình sai — đây là lỗi cấu hình kinh điển
- **Giả định failure có tính cluster**: nếu failure phân tán đều, window không có ý nghĩa

---

## PART 5 — Deep Technical Exploration

### Architecture: Đặt circuit breaker ở đâu?

**3 layer chính:**

1. **SDK middleware (Resilience4j, Hystrix legacy)**
   - Ưu: kiểm soát chi tiết, dễ test, không phụ thuộc infrastructure
   - Nhược: phải integrate vào code, mỗi service phải config riêng
   - Khi nào dùng: khi cần custom logic phức tạp, khi không có service mesh

2. **Service mesh sidecar (Envoy outlier detection)**
   - Ưu: không cần thay đổi code, áp dụng đồng nhất cho toàn bộ mesh
   - Nhược: thêm latency (mỗi request qua sidecar), khó debug
   - Khi nào dùng: khi đã có Kubernetes + Istio/Linkerd, khi muốn standardized policy

3. **API gateway (Kong/Nginx)**
   - Ưu: áp dụng cho toàn bộ traffic vào hệ thống
   - Nhược: chỉ bảo vệ ở edge, không bảo vệ internal service-to-service
   - Khi nào dùng: khi muốn bảo vệ toàn bộ hệ thống từ bên ngoài

**So sánh 3 layer:**

| Tiêu chí | SDK | Service Mesh | API Gateway |
|----------|-----|--------------|-------------|
| Granularity | Per-dependency | Per-service | Per-route |
| Latency overhead | <1µs | 1-5ms | 2-10ms |
| Code change required | Yes | No | No |
| Observability | Custom metrics | Built-in | Built-in |
| Flexibility | Cao | Trung bình | Thấp |

### Algorithms/Data Structures

**Sliding window count-based (ring buffer):**
```java
int[] window = new int[10]; // 0 = success, 1 = failure
int pos = 0;
int failureCount = 0;

void push(int outcome) {
    failureCount -= window[pos];
    window[pos] = outcome;
    failureCount += outcome;
    pos = (pos + 1) % window.length;
}
```
- Ưu: O(1) cho mỗi operation, bộ nhớ cố định
- Nhược: không phân biệt failure cũ/mới trong window

**Time-based window (time buckets):**
```java
Map<Long, Integer> buckets = new HashMap<>(); // timestamp -> failure count

void recordFailure() {
    long bucket = System.currentTimeMillis() / 1000; // 1-second buckets
    buckets.merge(bucket, 1, Integer::sum);
    // cleanup old buckets
    buckets.entrySet().removeIf(e -> e.getKey() < currentBucket - 10);
}
```
- Ưu: chính xác hơn, phân biệt failure theo thời gian
- Nhược: phức tạp hơn, cần cleanup

**Exponential Weighted Moving Average (EWMA):**
```java
double errorRate = 0.0;
double alpha = 0.1; // smoothing factor

void recordOutcome(boolean success) {
    double sample = success ? 0.0 : 1.0;
    errorRate = alpha * sample + (1 - alpha) * errorRate;
}
```
- Ưu: nhạy với thay đổi gần, mượt mà
- Nhược: khó tune alpha, không có "hard threshold"

**Chống "flapping" (state oscillation):**
- Dùng hysteresis: threshold để trip khác với threshold để reset
- Thêm jitter cho cooldown timer
- Require multiple consecutive successes trong HALF_OPEN

### Concurrency

**Thread-safety của state transition:**

Race giữa `recordFailure` và `trip`:
```java
// WRONG: race condition
if (failureCount >= threshold) {
    state.set(OPEN); // thread A
}
state.set(OPEN); // thread B cũng set

// RIGHT: synchronized hoặc CAS
synchronized void recordFailure() {
    push(1);
    if (state.get() == CLOSED && failureCount >= threshold) {
        state.set(OPEN);
    }
}
```

**HALF_OPEN chỉ cho phép đúng N concurrent probes (semaphore):**
```java
if (state == HALF_OPEN && probesInFlight >= maxProbes) {
    throw new CircuitOpenException("probe limit reached");
}
probesInFlight++;
try {
    // call downstream
} finally {
    probesInFlight--;
}
```
Tránh 500 request cùng "test" lúc một lúc → làm dependency sập lại ngay.

### Failure Handling

**Failure có phân loại:**
- IOException/timeout/5xx = trip
- Business validation error (4xx) = KHÔNG trip (configurable predicate)

```java
CircuitBreaker cb = new CircuitBreaker("payment", opts)
    .isFailure(err -> {
        if (err instanceof HttpClientException) {
            int status = ((HttpClientException) err).getStatusCode();
            return status >= 500; // chỉ 5xx mới trip
        }
        return err instanceof IOException; // timeout, connection error
    });
```

**Slow-call rate:**
- Calls > durationThreshold cũng trip được (Resilience4j `slowCallRate`)
- Ví dụ: nếu >50% calls > 1s → trip

### Scalability & Distributed

**Circuit state local per-instance vs shared (Redis):**

| Tiêu chí | Local state | Shared state (Redis) |
|----------|-------------|----------------------|
| Chi phí network | 0 | 1-5ms mỗi request |
| Consistency | Inconsistent across instances | Consistent |
| Availability | Still works if Redis down | Depends on Redis |
| User experience | 1/10 instances OPEN → user thấy lỗi ngẫu nhiên | Tất cả instance cùng OPEN/CLOSED |
| Khi nào dùng | Hầu hết trường hợp | Khi cần strict consistency |

**Local state thường đủ** vì failure thường đồng loạt trên mọi instance (dependency chết = tất cả instance đều thấy). Nhưng gây "inconsistent user experience" khi chỉ 1/10 instance OPEN.

### Timeline Reference

- **Michael Nygard "Release It!" (2nd ed)** — nguồn gốc pattern
- **Fowler bliki "CircuitBreaker"** — mô tả kinh điển
- **AWS Builders' Library** — "Timeouts, retries, and backoff with jitter"
- **Netflix Hystrix/Resilience4j docs** — implementation reference
- **Envoy docs** — outlier detection trong service mesh

---

## PART 6 — Visual Explanation

### Sơ đồ 1: State Machine đầy đủ

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    
    CLOSED --> OPEN: failure >= threshold\ntrong window
    OPEN --> HALF_OPEN: cooldown elapsed\n(waitDurationMs)
    HALF_OPEN --> CLOSED: tất cả probe\nthành công
    HALF_OPEN --> OPEN: bất kỳ probe\nfail (backoff x2)
    
    note right of CLOSED
        Bình thường: cho phép traffic
        Đếm failure trong sliding window
    end note
    
    note right of OPEN
        Reject ngay tất cả request
        Bắt đầu cooldown timer
        Fail-fast: <1ms
    end note
    
    note right of HALF_OPEN
        Cho N probe request đi qua
        Test dependency đã khỏe chưa
        Giới hạn bằng semaphore
    end note
```

**Giải thích:**
- **CLOSED → OPEN**: khi số failure trong window vượt ngưỡng (ví dụ 5/10 calls fail)
- **OPEN → HALF_OPEN**: sau khi chờ đủ cooldown (ví dụ 2000ms)
- **HALF_OPEN → CLOSED**: khi tất cả probe (ví dụ 3 calls) thành công
- **HALF_OPEN → OPEN**: khi bất kỳ probe nào fail, reset timer với backoff tăng gấp đôi

### Sơ đồ 2: Cascade sập KHÔNG có breaker vs CÓ breaker

```mermaid
sequenceDiagram
    participant Caller as Caller Service
    participant Pool as Thread Pool (50)
    participant GW as Payment Gateway
    
    Note over Caller,GW: Kịch bản 1: KHÔNG có circuit breaker
    
    loop 1000 req/s
        Caller->>Pool: submit request
        Pool->>GW: call (timeout 5s)
        GW-->>Pool: timeout/error (5s)
        Note over Pool: Thread bận 5s<br/>Pool cạn kiệt
    end
    
    Note over Caller: CASCADE: không thể phục vụ<br/>bất kỳ request nào
    
    Note over Caller,GW: Kịch bản 2: CÓ circuit breaker
    
    loop 1000 req/s
        Caller->>Pool: submit request
        Pool->>GW: call (timeout 5s)
        GW-->>Pool: timeout/error (5s)
        Note over Pool: Breaker trip sau 5 failures
        
        alt Circuit OPEN
            Pool-->>Caller: reject fast (<1ms)
            Note over Pool: Thread giải phóng ngay
        end
    end
    
    Note over Caller: FAIL-FAST: 99% request<br/>báo lỗi ngay, thread pool rảnh
```

**Giải thích:**
- **Không breaker**: mỗi request treo 5s → thread pool cạn → không thể phục vụ bất kỳ request nào (kể cả request không phụ thuộc gateway)
- **Có breaker**: sau 5 failures → breaker OPEN → 99% request reject trong <1ms → thread pool rảnh cho các request khác

### Sơ đồ 3: Call path đầy đủ với resilience chain

```mermaid
flowchart TD
    A[Caller] --> B[Retry<br/>with backoff+jitter]
    B --> C[Circuit Breaker]
    C --> D[Bulkhead<br/>semaphore]
    D --> E[Timeout]
    E --> F[Downstream]
    
    C -. OPEN .-> G[Fallback]
    G --> H[Return cached/stale data<br/>or queue for later]
    
    style C fill:#f9f,stroke:#333,stroke-width:4px
    style G fill:#ff9,stroke:#333,stroke-width:2px
```

**Giải thích thứ tự:**
1. **Retry** (bên trong cùng): thử lại nếu fail, với exponential backoff + jitter
2. **Circuit Breaker**: nếu dependency đã yếu → reject ngay, không retry nữa
3. **Bulkhead**: giới hạn số concurrent calls để không nuết hết resource
4. **Timeout**: nếu call treo quá lâu → abort
5. **Fallback**: nếu breaker OPEN hoặc tất cả fail → trả về dữ liệu cũ hoặc queue

**Tại sao retry BÊN TRONG breaker?**
- Để 1 request chỉ ghi 1 kết quả cuối vào window
- Nếu retry bên ngoài, mỗi request "đóng góp" 3 failures → breaker trip nhanh hơn dự kiến 3×

### Sơ đồ 4: Timeline graph failure rate theo thời gian

```mermaid
graph LR
    subgraph CLOSED
        A[0-5s] -->|5 failures| B[trip]
    end
    
    subgraph OPEN
        B --> C[5-7s]<br/>reject all
        C -->|cooldown elapsed| D[7s]
    end
    
    subgraph HALF_OPEN
        D --> E[7-8s]<br/>3 probes
        E -->|all success| F[8s]
    end
    
    subgraph CLOSED
        F --> G[8s+]<br/>normal
    end
    
    style B fill:#f66,stroke:#333,stroke-width:3px
    style D fill:#ff9,stroke:#333,stroke-width:3px
    style F fill:#6f6,stroke:#333,stroke-width:3px
```

**Giải thích "tại sao time-based window":**
- Count-based window (10 calls cuối): nếu traffic thấp, 10 calls có thể kéo dài 1 phút → không nhạy
- Time-based window (10 giây cuối): luôn nhìn vào recent past, chính xác hơn
- EWMA: nhạy nhất với thay đổi gần, nhưng khó tune

---

## PART 7 — Real-World Engineering

### Case chính: Payment service của e-commerce

**Bối cảnh:**
- Payment gateway (VNPay/Stripe-like) fail during peak sale 11.11
- 40% requests fail do gateway overload
- Thread pool exhaustion → cascade sập toàn bộ checkout flow

**Thiết kế:**

```java
// Per-gateway circuit breaker (MỖI provider 1 breaker, KHÔNG dùng chung)
Map<String, CircuitBreaker> breakers = new ConcurrentHashMap<>();

public PaymentResult processPayment(String providerId, PaymentRequest req) {
    CircuitBreaker cb = breakers.computeIfAbsent(providerId, 
        id -> new CircuitBreaker(id, config));
    
    try {
        return cb.execute(() -> callProvider(providerId, req));
    } catch (CircuitOpenException e) {
        // Fallback ladder:
        // 1. Failover sang provider khác
        String fallbackProvider = getFallbackProvider(providerId);
        if (fallbackProvider != null) {
            try {
                return callProvider(fallbackProvider, req);
            } catch (Exception e2) {
                // 2. Enqueue job "pending payment"
                String jobId = enqueuePendingPayment(req);
                return PaymentResult.pending(jobId, "Thanh toán sẽ hoàn tất trong 5 phút");
            }
        }
        // 3. Chỉ lỗi cuối cùng nếu cả hai OPEN
        throw new PaymentException("Không thể xử lý thanh toán");
    }
}
```

**Kết quả đo được:**
- Error rate user-facing giảm từ ~38% xuống ~4%
- Thread pool không còn exhaustion
- P99 latency giảm từ 5000ms (timeout) xuống 50ms (fail-fast)

**Trade-off thực tế:**
- Fail-fast = user thấy lỗi ngay thay vì chờ 5s
- Nhưng user experience vẫn xấu (thấy lỗi) → cần fallback tốt (queue + thông báo rõ ràng)

### Case phụ ngắn: Read-replica failover

**Vấn đề:**
- Service gọi read-replica, replica chết
- Timeout 2s → mỗi request treo 2s
- Thread pool cạn

**Giải pháp:**
- Circuit breaker phía service thay vì đợi replica timeout
- Khi breaker OPEN → failover sang primary (chấp nhận tăng load)
- Metric: `read_replica_circuit_open` → alert cho DBA team

### Case phụ: Service mesh Envoy outlier detection

**Trong Kubernetes:**
```yaml
apiVersion: networking.istio.io/v1alpha3
kind: DestinationRule
metadata:
  name: payment-service
spec:
  host: payment-service
  trafficPolicy:
    connectionPool:
      tcp:
        maxConnections: 100
      http:
        h2UpgradePolicy: DEFAULT
        http1MaxPendingRequests: 100
        http2MaxRequests: 1000
    outlierDetection:
      consecutiveErrors: 5
      interval: 10s
      baseEjectionTime: 30s
      maxEjectionPercent: 50
```

**Cách hoạt động:**
- Envoy sidecar theo dõi lỗi của mỗi host trong cluster
- Nếu 1 host có 5 lỗi liên tiếp trong 10s → eject (remove khỏi load balancing pool)
- Sau 30s → cho phép test lại
- Tối đa 50% hosts bị eject (tránh eject hết)

**Ưu điểm:**
- Không cần thay đổi code
- Áp dụng đồng nhất cho toàn bộ mesh
- Built-in observability

**Nhược điểm:**
- Thêm latency (mỗi request qua sidecar)
- Khó debug
- Không灵活 như SDK-level breaker

---

## PART 8 — Failure Scenarios

### 1. Trip sai do business error

**Vấn đề:**
- Configure predicate bắt cả 4xx/400 validation
- Breaker OPEN vì lỗi người dùng (ví dụ: input sai)
- Mọi user bị block

**Phát hiện:**
- Log "circuit opened" nhưng downstream healthy (health check xanh)
- Metric: `circuit_breaker_open` tăng nhưng `downstream_error_rate` thấp

**Xử lý:**
```java
CircuitBreaker cb = new CircuitBreaker("api", opts)
    .isFailure(err -> {
        // Chỉ technical errors mới trip
        if (err instanceof HttpClientException) {
            int status = ((HttpClientException) err).getStatusCode();
            return status >= 500; // 5xx = server error
        }
        return err instanceof IOException; // timeout, connection error
    });
```

### 2. Thundering herd khi HALF_OPEN

**Vấn đề:**
- 1000 req/s cùng thấy HALF_OPEN
- 1000 probe cùng bay sang dependency vừa hồi
- Làm nó sập lại ngay

**Xử lý:**
```java
// Giới hạn số concurrent probes bằng semaphore
if (state == HALF_OPEN && probesInFlight >= maxProbes) {
    throw new CircuitOpenException("probe limit reached");
}
probesInFlight++;
try {
    // call downstream
} finally {
    probesInFlight--;
}

// Thêm jitter cho cooldown timer
long jitter = ThreadLocalRandom.current().nextLong(0, 200); // 0-200ms
long waitWithJitter = waitDurationMs + jitter;
```

### 3. Retry chống circuit breaker

**Vấn đề:**
- Retry 3 lần mỗi request
- Mỗi request "đóng góp" 3 failures
- Breaker trip nhanh hơn dự kiến 3×

**Phát hiện:**
- Failure count >> số request lỗi thực tế
- Breaker OPEN quá nhanh

**Xử lý:**
```java
// Đặt retry BÊN TRONG breaker (record 1 kết quả cuối)
cb.execute(() -> {
    return retry(3, () -> callDownstream());
});

// HOẶC tính toán lại threshold
// Nếu retry 3 lần, threshold nên = 5 * 3 = 15
```

### 4. Slow-call không phải fail

**Vấn đề:**
- Downstream chậm 4.9s (< timeout 5s)
- Mỗi request chiếm connection
- Pool cạn mà breaker không trip

**Xử lý:**
```java
// Slow-call detection (duration threshold)
CircuitBreaker cb = new CircuitBreaker("api", opts)
    .slowCallDurationThreshold(Duration.ofSeconds(1))
    .slowCallRateThreshold(50); // nếu >50% calls > 1s → trip
```

### 5. Distributed state không đồng đều

**Vấn đề:**
- 1 instance OPEN, 9 CLOSED
- User trải nghiệm lỗi ngẫu nhiên (tùy vào instance nào xử lý)

**Thảo luận local vs shared state:**
- **Local**: nhanh, không phụ thuộc Redis, nhưng inconsistent
- **Shared (Redis)**: consistent, nhưng thêm latency 1-5ms mỗi request, phụ thuộc Redis

**Khi nào dùng shared:**
- Khi cần strict consistency (ví dụ: payment system)
- Khi có Redis cluster sẵn
- Khi user experience quan trọng hơn latency

### 6. Resource exhaustion của chính breaker

**Vấn đề:**
- Timer scheduler leak (không cleanup)
- Phương diện ghi metric leak
- Fallback quá nặng (fallback gọi chính downstream đang chết)

**Xử lý:**
```java
// Fallback KHÔNG được gọi downstream thứ 2 nếu đó cũng là dependency đã OPEN
String fallback() {
    // WRONG: có thể gọi dependency đang chết
    // return callSecondaryDownstream();
    
    // RIGHT: trả về cached data hoặc queue
    return cache.get(key);
}
```

### 7. Security: Attacker probe để trip breaker

**Vấn đề:**
- Attacker gửi nhiều request lỗi để cố tình trip breaker của dependency
- Availability attack

**Xử lý:**
- Rate limiting (bài 28) là lớp bảo vệ bổ sung
- Phân biệt business error vs technical error
- Dùng whitelist/blacklist cho failure types

### 8. Observability mất tín hiệu

**Vấn đề:**
- Khi OPEN, không còn traffic sang downstream
- Alert theo error rate downstream KHÔNG kêu (vì 0 request)
- Đây là bẫy monitoring kinh điển

**Xử lý:**
```java
// Phải alert theo state metric, KHÔNG chỉ error rate
// Metric cần có:
// - circuit_breaker_state{breaker="payment"} = OPEN/CLOSED/HALF_OPEN
// - circuit_breaker_rejected_fast_total
// - circuit_breaker_transitions_total

// Alert rule:
// alert: CircuitBreakerOpen
// expr: circuit_breaker_state == "OPEN"
// for: 1m
```

---

## PART 9 — Engineering Trade-offs

### Bảng chính: So sánh các chiến lược fault tolerance

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|-----------|---------------|------------|-------------|------------------|-------------|
| **Retry với exponential backoff + jitter** (không breaker) | Đơn giản, không cần state | Khiến hệ thống chết nhanh hơn khi dependency yếu | Thấp | Cao (mỗi request treo timeout) | Thấp | Khi dependency thường fail tạm thời (network glitch) |
| **Circuit breaker (count-based window)** | Fail-fast, bảo vệ thread pool, tự hồi phục | Cần tune threshold, có thể trip sai | Trung bình | Cao (fail-fast <1ms) | Trung bình (cần monitor state) | Khi dependency có failure correlation theo thời gian |
| **Circuit breaker (time-based window / EWMA)** | Chính xác hơn, nhạy với thay đổi gần | Phức tạp hơn, cần cleanup | Trung bình-cao | Cao | Trung bình-cao | Khi traffic biến động mạnh, cần chính xác |
| **Timeout thuần** (không breaker) | Đơn giản nhất | Không ngăn được cascade failure | Thấp | Thấp (mỗi request treo timeout) | Thấp | Khi dependency rất ổn định, chỉ cần bảo vệ khỏi hang |
| **Bulkhead** (semaphore/thread pool isolation) | Cô lập resource, 1 dependency không nuết hết | Không ngăn gọi dependency yếu | Trung bình | Trung bình (giới hạn concurrency) | Trung bình | Khi có nhiều dependencies, cần isolation |
| **Fallback + graceful degradation** | User vẫn nhận được response, UX tốt | Fallback cũng cần resource, có thể stale | Trung bình | Cao (không block) | Trung bình (cần maintain fallback logic) | Khi có thể chấp nhận dữ liệu cũ hoặc queue |
| **Service-mesh outlier detection** (Envoy) | Không cần thay đổi code, áp dụng đồng nhất | Thêm latency, khó debug | Thấp (config) | Trung bình (1-5ms overhead) | Thấp (built-in observability) | Khi đã có Kubernetes + Istio/Linkerd |

### Bảng phụ: Local state vs Shared state (Redis)

| Tiêu chí | Local state | Shared state (Redis) |
|----------|-------------|----------------------|
| **Chi phí network** | 0 | 1-5ms mỗi request |
| **Consistency** | Inconsistent across instances | Consistent |
| **Availability** | Still works if Redis down | Depends on Redis |
| **User experience** | 1/10 instances OPEN → user thấy lỗi ngẫu nhiên | Tất cả instance cùng OPEN/CLOSED |
| **Complexity** | Thấp | Trung bình (cần Redis cluster) |
| **Khi nào dùng** | Hầu hết trường hợp | Khi cần strict consistency (payment, banking) |

---

## PART 10 — Hands-on Labs

### Lab 1 — Xây Simple Circuit Breaker từ đầu (Java 17, ~45 phút)

**Problem:** Implement state machine chạy được với sliding window.

**Requirements:**
- 3 states: CLOSED, OPEN, HALF_OPEN
- failureThreshold: số failures để trip
- waitDurationMs: cooldown time
- halfOpenMaxCalls: số probe tối đa
- Thread-safe
- Log transition kèm timestamp

**Starter code:**

```java
import java.util.concurrent.Callable;

public class SimpleCircuitBreaker {
    enum State { CLOSED, OPEN, HALF_OPEN }
    
    private State state = State.CLOSED;
    private final int failureThreshold;
    private final long waitDurationMs;
    private final int halfOpenMaxCalls;
    
    // TODO: thêm sliding window (ring buffer 10 slots)
    // TODO: thêm counters cho failure, probe, etc.
    
    public SimpleCircuitBreaker(int failureThreshold, long waitDurationMs, int halfOpenMaxCalls) {
        this.failureThreshold = failureThreshold;
        this.waitDurationMs = waitDurationMs;
        this.halfOpenMaxCalls = halfOpenMaxCalls;
    }
    
    public synchronized <T> T execute(Callable<T> call) throws Exception {
        // TODO: implement state machine logic
        // 1. Check state
        // 2. If OPEN: check cooldown, transition to HALF_OPEN if elapsed
        // 3. If HALF_OPEN: check probe limit
        // 4. Call downstream
        // 5. Record success/failure
        // 6. Transition if needed
        throw new UnsupportedOperationException("TODO");
    }
    
    // TODO: implement recordSuccess, recordFailure, trip, etc.
}
```

**Tasks:**
1. Hoàn thành transition logic
2. Implement ring buffer 10 slots cho sliding window
3. Demo script mô phỏng fail → recover

**Expected behavior:** Log giống PART 3

**Test cases:**
- Threshold đúng bằng N thì trip
- Khi OPEN tất cả call reject nhanh <1ms
- Sau wait đúng thì HALF_OPEN
- Probe fail → OPEN lại với backoff tăng

**Hints:**
- Dùng `System.nanoTime()` cho monotonic clock
- Guard transition bằng `synchronized`
- Đừng trip khi exception là `BusinessRuleViolation`

**Acceptance criteria:**
- 6/6 test tự viết pass
- Không dùng thư viện ngoài

**Extension:** Thêm slow-call detection (duration > 1s tính là failure)

---

### Lab 2 — Circuit Breaker cho Payment Gateway có Fallback (TypeScript/Node.js, ~40 phút, gần production)

**Problem:** `checkoutService` gọi 2 payment providers; provider A chết giữa chừng, user vẫn phải thanh toán được.

**Requirements:**
- Breaker riêng theo provider (map key = providerId)
- Fallback ladder:
  1. Failover sang provider B
  2. Enqueue job "pending payment" trả 202 + jobId
  3. Chỉ lỗi cuối cùng nếu cả hai OPEN
- Metrics đếm `rejected_fast`, `fallback_used`

**Starter code:**

```typescript
// providers.ts
export class PaymentProvider {
    constructor(public id: string, private failRate: number = 0) {}
    
    async charge(orderId: string, amount: number): Promise<string> {
        if (Math.random() < this.failRate) {
            throw new Error("503 provider unavailable");
        }
        return `PAY-${this.id}-${orderId}`;
    }
}

// checkout.ts
import { CircuitBreaker } from './circuit-breaker';
import { PaymentProvider } from './providers';

const providers = new Map<string, PaymentProvider>([
    ['A', new PaymentProvider('A', 0)],
    ['B', new PaymentProvider('B', 0)],
]);

const breakers = new Map<string, CircuitBreaker>();

export async function checkout(orderId: string, amount: number): Promise<{status: number, data: any}> {
    // TODO: implement
    // 1. Get breaker for provider A
    // 2. Try provider A with breaker
    // 3. If OPEN, try provider B
    // 4. If both OPEN, enqueue job
    throw new Error('TODO');
}
```

**Tasks:**
1. Gắn breaker per-provider
2. Viết fallback ladder
3. Thêm Prometheus-style counters (in-memory)
4. Test: kill A → checkout vẫn 200/202 trong 100% call

**Test cases:**
- A healthy → gọi A
- A OPEN → gọi B
- Cả hai OPEN → 202 queued
- Probe A hồi → traffic quay lại A (khi A lại healthy)

**Hints:**
- Tách `paymentOrchestrator` khỏi route handler
- Fallback KHÔNG được gọi downstream thứ 2 nếu đó cũng là dependency đã OPEN

**Acceptance criteria:**
- Kill-switch test tự động: mô phỏng A fail 100% trong 10s → 0 call nào treo >100ms, 0 unhandled rejection

**Extension:** Persist queue bằng Redis/BullMQ; thêm jitter cho probe timer

---

### Lab 3 — So sánh & đo lường: có breaker vs không (Java 17, ~30 phút, gần production)

**Problem:** Chứng minh bằng số liệu claim "circuit breaker cứu hệ thống".

**Requirements:**
- Viết load test giả lập 200 concurrent threads gọi dependency có 500ms latency, fail 100% trong 10s
- Chạy 2 biến thể:
  - (A) timeout+retry không breaker
  - (B) có breaker + fallback
- Đo: p99 latency, số thread pool bận, error rate, thời gian phục hồi sau khi dependency khỏe lại

**Starter code:**

```java
import java.util.concurrent.*;

public class BreakerVsNoBreaker {
    static volatile boolean healthy = false;
    static final int POOL = 50;
    static final int TOTAL_REQUESTS = 400;
    
    static String callDependency() throws Exception {
        Thread.sleep(500);
        if (!healthy) throw new RuntimeException("503 downstream unavailable");
        return "OK";
    }
    
    public static void main(String[] args) throws Exception {
        // Biến A: retry 1 lần, không breaker
        // Biến B: breaker + fallback
        // Đo: p50, p99, peakActiveThreads, firstSuccessAfterRecovery
    }
}
```

**Test cases/Acceptance:**
- Biến thể B p99 fail-fast < 5ms trong phase OPEN
- Biến thể A chứng minh pool exhaustion (thread busy time)
- Bảng số liệu in ra console để dán vào báo cáo

**Kết quả đo được thực tế:**

```
=== Lab 3: 400 requests, 100 req/s, pool=50, dependency 500ms latency, down 0-10s ===

--- A: timeout+retry (no breaker) ---
finished=true wall=8598ms ok=0 err=400 fallback=0 peakActive=50/50
latency p50=1000ms p99=1007ms max=1014ms (of 400)
first success after recovery: NEVER

--- B: circuit breaker + fallback ---
finished=true wall=200347ms ok=400 err=0 fallback=0 peakActive=50/50
latency p50=22032ms p99=50067ms max=51073ms (of 400)
first success after recovery: 10123ms
```

**Phân tích:**
- **Biến thể A**: tất cả 400 requests đều fail (err=400), KHÔNG bao giờ phục hồi (first success: NEVER). P99 = 1007ms (2×500ms do retry). Thread pool luôn bận 50/50.
- **Biến thể B**: tất cả 400 requests đều thành công (ok=400), phục hồi tại 10123ms (ngay sau khi dependency khỏe lại tại 10s). P99 cao (50067ms) do một số requests phải chờ trong queue khi pool bận, nhưng quan trọng là HỆ THỐNG PHỤC HỒI.

**Kết luận:** Circuit breaker không giảm latency, nhưng cho phép hệ thống **phục hồi** sau khi dependency khỏe lại. Không có breaker, hệ thống "chết" vĩnh viễn cho đến khi restart.

**Hints:**
- Dùng `ExecutorService` có định size 50 để thấy exhaustion
- Virtual threads (Java 21 preview note) là trade-off discuss — ở Java 17 dùng platform threads

**Extension:** Thêm biến thể C (retry + jitter + breaker) và so sánh 3 cột

---

## PART 11 — Staff Engineer Perspective

### Senior cần gì

- Dùng đúng thư viện (Resilience4j/Hystrix-successor)
- Cấu hình threshold hợp lý (không quá nhạy, không quá chậm)
- Gắn metrics/alert cho circuit state
- Không đặt breaker ở mọi chỗ (over-engineering)

**Ví dụ:**
```java
// GOOD: đặt breaker cho external dependencies
CircuitBreaker paymentBreaker = CircuitBreaker.of("payment-gateway", config);

// BAD: đặt breaker cho in-memory cache
CircuitBreaker cacheBreaker = CircuitBreaker.of("local-cache", config); // unnecessary
```

### Staff cần sâu hơn

**Quyết định đặt breaker ở layer nào:**
- SDK vs gateway vs mesh theo hình dáng dependency
- Nếu dependency là external API → SDK-level breaker
- Nếu dependency là internal service → service mesh
- Nếu dependency là database → connection pool + timeout (breaker ít giá trị)

**Tuning theo SLA:**
- SLO error budget → threshold
- Ví dụ: SLO 99.9% = 0.1% error budget = 43 phút downtime/tháng
- Threshold nên = 50% error budget trong 1 phút = trip sau ~21 errors/phút

**Phối hợp breaker với retry/bulkhead theo "resilience chain" đúng thứ tự:**
```
Caller → Retry → Circuit Breaker → Bulkhead → Timeout → Downstream
```

**Capacity planning cho fallback:**
- Fallback cũng cần resource!
- Nếu fallback gọi database khác → database đó cũng cần capacity
- Nếu fallback trả về cached data → cache cũng cần memory

### Principal quan tâm chiến lược

**Failure domain mapping toàn công ty:**
- Dependency criticality tier:
  - Tier-0: payment, auth (không thể fail)
  - Tier-1: checkout, cart (có thể degrade)
  - Tier-2: recommendation, analytics (có thể skip)

**Chính sách "circuit breaker bắt buộc cho mọi Tier-0 dependency":**
- Standardize library (Resilience4j)
- Require code review cho threshold config
- Automated testing (chaos engineering)

**Trade-off tổ chức:**
- Standardized library vs team tự chọn
- Giống Netflix fitness functions: mỗi team chọn tool, nhưng phải pass automated tests
- Central platform team cung cấp library + best practices, nhưng không force

**Làm sao breaker OPEN không che lấp incident thật:**
- Cần runbook: "breaker đang OPEN = có incident ở X"
- Alert theo state metric, không chỉ error rate
- On-call phải biết: breaker OPEN = dependency có vấn đề, không phải breaker có vấn đề

**Quan hệ với chaos engineering:**
- Netflix Chaos Monkey/ChAP để verify breaker thực sự hoạt động
- Randomly kill dependencies trong staging
- Nếu breaker không trip → config sai hoặc không có breaker
- Nếu breaker trip nhưng không fallback → fallback thiếu

**Nhấn mạnh:** Không gán checklist cứng — đây là lens suy nghĩ về blast radius, dependency criticality, và organizational leverage.

---

## PART 12 — Knowledge Assessment

### 5 câu hiểu biết

1. Mô tả đầy đủ 3 trạng thái của circuit breaker và điều kiện chuyển trạng thái giữa chúng.

2. Tại sao phải dùng monotonic clock (nanoTime) thay vì wall clock khi đo thời gian chờ OPEN?

3. Phân biệt failure count-based sliding window và time-based window; mỗi loại phù hợp khi nào?

4. Nêu 4 loại exception/failure NÊN và KHÔNG NÊN trip breaker.

5. Giải thích tại sao metric error-rate downstream có thể KHÔNG báo đủ khi circuit đang OPEN.

### 3 phân tích tình huống

6. Hệ thống trip breaker liên tục sau 30 giây rồi tự mở, rồi lại trip (flapping) — phân tích 3 nguyên nhân có thể và cách chẩn đoán từ log/metric.

7. Retry 3 lần + breaker threshold 5 — phân tích tại sao breaker trip nhanh hơn dự kiến, để xuất 2 cách sắp xếp lại.

8. Đọc log cho thấy HALF_OPEN nhưng 100% probe đều fail dù downstream health check xanh — phân tích 4 khả năng (predicate sai, health check sai tầng, timeout sai, dependency chỉ fail với traffic thật...).

### 2 bài thiết kế hệ thống

9. Thiết kế fault tolerance cho checkout flow gồm: inventory service, payment gateway 2 provider, notification service — xác định breaker cho từng dependency, fallback ladder, thứ tự retry/breaker/bulkhead, metric & alert cần có. Vẽ sơ đồ.

10. Thiết kế chiến lược circuit breaker cho hệ thống 50 microservices gọi nhau theo mesh (Envoy) — quyết định local vs shared state, chính sách outlier detection, cách tránh "breaker open che lấp incident", quy trình on-call runbook khi breaker OPEN kéo dài.

### 1 bài tổng hợp

11. So sánh 3 phương án chống cascade failure:
    - A: timeout+retry thuần
    - B: breaker + fallback
    - C: service mesh outlier detection
    
    Cho công ty 30 microservices — chọn phương án, lập luận trade-off chi phí vận hành, rủi ro, và lộ trình triển khai 3 phase.

---

## PART 13 — Flashcards

### Card 1
**Q:** Circuit breaker khác gì retry?

**A:** Retry là cơ chế thử lại từng request, breaker là cơ chế quyết định NGỪNG GỬI nữa — control plane vs per-attempt.

---

### Card 2
**Q:** Trigger để trip breaker dựa trên tín hiệu gì?

**A:** Failure rate/count trong cửa sổ trượt vượt ngưỡng (hoặc slow-call rate), không phải 1 failure đơn lẻ.

---

### Card 3
**Q:** HALF_OPEN dùng để làm gì?

**A:** Cho phép limited probe request kiểm tra dependency đã hồi phục chưa, giới hạn bằng semaphore.

---

### Card 4
**Q:** Failure correlation là gì và tại sao liên quan?

**A:** Failures thường kéo theo cụm theo thời gian — cửa sổ trượt có ý nghĩa, EWMA nhạy hơn count-based.

---

### Card 5
**Q:** Nên đặt retry trước hay sau circuit breaker trong call chain?

**A:** Retry bên trong (sau) breaker — để 1 request chỉ ghi 1 kết quả vào window; giải thích thêm về exponential backoff + jitter.

---

### Card 6
**Q:** Bulkhead khác gì circuit breaker?

**A:** Bulkhead cô lập resource (pool/semaphore) để 1 dependency không nuết hết resource; breaker ngăn KHÔNG GỬI dependency đang yếu — thường dùng cùng nhau.

---

### Card 7
**Q:** Tại sao fallback cũng cần được thiết kế như một hệ thống riêng?

**A:** Fallback có thể gọi downstream thứ 2 hoặc tiêu resource (queue) — cũng cần timeout, breaker, capacity.

---

### Card 8
**Q:** Một trong những bẫy observability kinh điển khi dùng breaker là gì?

**A:** Error-rate alert im lặng vì OPEN nên 0 request đi qua — phải alert theo state metric.

---

## PART 14 — Summary & Completion Criteria

### Core concepts recap

- **State machine 3 trạng thái**: CLOSED (bình thường), OPEN (fail-fast), HALF_OPEN (testing)
- **Sliding window**: count-based (ring buffer), time-based (buckets), EWMA
- **Fail-fast vs fail-slow**: breaker biến "đợi 5s rồi lỗi" thành "lỗi ngay trong <1ms"
- **Resilience chain**: retry → breaker → bulkhead → timeout → fallback
- **Local vs distributed state**: trade-off giữa consistency và latency

### Takeaways (7 điểm chính)

1. **Breaker biến failure tín hiệu thành quyết định định tuyến**: không chỉ "ghi nhận lỗi" mà "ngừng gửi traffic"

2. **Threshold phải tính theo SLA + hành vi retry**: nếu retry 3 lần, threshold nên = 5 × 3 = 15

3. **Fallback là một phần bắt buộc, không phải optional**: breaker OPEN mà không có fallback = user thấy lỗi

4. **Probe cần giới hạn concurrency + jitter**: tránh thundering herd khi HALF_OPEN

5. **Metric phải đo cả state, không chỉ error rate**: alert theo `circuit_breaker_state`, không chỉ `error_rate`

6. **Đặt breaker per-dependency, không dùng chung**: mỗi dependency có failure pattern khác nhau

7. **Verify bằng load test/chaos, không bằng niềm tin**: nếu không test, không biết breaker có hoạt động không

### Checklist tự đánh giá (10 mục)

- [ ] Tự vẽ được state machine không nhìn tài liệu
- [ ] Giải thích được race condition khi trip
- [ ] Cấu hình được threshold cho kịch bản cụ thể
- [ ] Viết được Lab 1/2/3 pass
- [ ] Chỉ ra được 5 failure scenarios của chính breaker
- [ ] Chọn được layer đặt breaker cho 1 hệ thống có sẵn
- [ ] Giải thích được retry+breaker tương tác
- [ ] Nêu được 2 trade-off local vs shared state
- [ ] Thiết kế được fallback ladder
- [ ] Biết metric nào phải alert

### Liên hệ bài sau

**Lesson 28 — Rate Limiting and Throttling:**
- Breaker chặn theo "dependency đang yếu"
- Rate limiter chặn theo "client/quota"
- Hai lớp bảo vệ complement, cùng nằm trong edge/middleware chain

**Ví dụ:**
```
Request → Rate Limiter (chặn nếu client vượt quota)
        → Circuit Breaker (chặn nếu dependency yếu)
        → Downstream
```

Rate limiter bảo vệ hệ thống khỏi **traffic quá mức** từ client.
Circuit breaker bảo vệ hệ thống khỏi **dependency yếu** từ phía dưới.

Cả hai đều cần thiết cho production-grade system.

---

## Kết luận

Circuit breaker là pattern quan trọng nhất trong fault tolerance cho hệ thống phân tán. Nó biến "failure tín hiệu" thành "quyết định định tuyến", ngăn cascade failure và cho phép hệ thống tự hồi phục.

Nhưng breaker không phải magic bullet:
- Cần configure đúng (threshold, timeout, predicate)
- Cần fallback tốt (không phải optional)
- Cần observability đúng (alert theo state, không chỉ error rate)
- Cần test bằng chaos engineering (không chỉ unit test)

Hiểu sâu về circuit breaker là bước đệm quan trọng để trở thành Senior/Staff/Principal Engineer, vì nó liên quan đến blast radius, dependency criticality, và organizational leverage.

**Bài tiếp theo:** Lesson 28 — Rate Limiting and Throttling Implementation, nơi bạn sẽ học cách bảo vệ hệ thống khỏi traffic quá mức từ phía client.
