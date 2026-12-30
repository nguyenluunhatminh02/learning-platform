# Answer Key — Lesson 27: Circuit Breakers and Fault Tolerance Patterns

> Nguồn: `lessons/stage-04/lesson_27.html` (Stage 4 · Module Reliability · Lesson 27).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Mô tả đầy đủ 3 trạng thái của circuit breaker và điều kiện chuyển trạng thái giữa chúng.**

- **CLOSED** (bình thường): cho phép traffic đi qua bình thường, đếm số failure trong sliding window (count-based hoặc time-based). Khi `failure_count >= threshold` trong window → chuyển sang OPEN.
- **OPEN** (fail-fast): reject ngay tất cả request trong <1ms, bắt đầu cooldown timer (`waitDurationMs`). Sau khi cooldown elapsed → chuyển sang HALF_OPEN.
- **HALF_OPEN** (testing): cho phép tối đa `halfOpenMaxCalls` probe request đi qua để test dependency đã hồi phục chưa. Nếu tất cả probe thành công → chuyển về CLOSED (reset window). Nếu bất kỳ probe nào fail → quay lại OPEN với backoff tăng gấp đôi (exponential backoff).
- **Điều kiện chuyển**: CLOSED→OPEN (failure >= threshold), OPEN→HALF_OPEN (cooldown elapsed), HALF_OPEN→CLOSED (all probes success), HALF_OPEN→OPEN (any probe fail + backoff x2).

**Câu 2 — Tại sao phải dùng monotonic clock (nanoTime) thay vì wall clock khi đo thời gian chờ OPEN?**

- **Wall clock** (`System.currentTimeMillis()`) có thể bị thay đổi bởi NTP sync, manual adjustment, daylight saving → gây ra "time jump" (tiến hoặc lùi đột ngột).
- **Monotonic clock** (`System.nanoTime()`) luôn tăng đều, không bị ảnh hưởng bởi system clock changes → đảm bảo cooldown timer chính xác.
- **Ví dụ failure mode**: nếu dùng wall clock, khi NTP chỉnh đồng hồ lùi 1 giờ → cooldown timer có thể "chưa hết" dù thực tế đã qua rất lâu → breaker OPEN lâu hơn cần thiết; hoặc ngược lại, chỉnh tiến 1 giờ → breaker chuyển HALF_OPEN quá sớm khi dependency chưa khỏe.
- **Best practice**: luôn dùng `System.nanoTime()` cho duration measurement, chỉ dùng `currentTimeMillis()` cho logging/timestamp.

**Câu 3 — Phân biệt failure count-based sliding window và time-based window; mỗi loại phù hợp khi nào?**

- **Count-based window** (ring buffer cố định, ví dụ 10 slots cuối):
  - Ưu: O(1) cho mỗi operation, bộ nhớ cố định (10 integers = 40 bytes), đơn giản.
  - Nhược: không phân biệt failure cũ/mới trong window; nếu traffic thấp, 10 calls có thể kéo dài 1 phút → không nhạy với thay đổi gần.
  - Phù hợp: khi traffic ổn định, muốn đơn giản, không cần chính xác cao.
- **Time-based window** (time buckets, ví dụ 10 giây cuối):
  - Ưu: chính xác hơn, luôn nhìn vào recent past, phân biệt failure theo thời gian.
  - Nhược: phức tạp hơn, cần cleanup old buckets, tốn bộ nhớ hơn.
  - Phù hợp: khi traffic biến động mạnh, cần chính xác, muốn phát hiện nhanh.
- **EWMA** (Exponential Weighted Moving Average):
  - Ưu: nhạy nhất với thay đổi gần, mượt mà.
  - Nhược: khó tune alpha, không có "hard threshold" rõ ràng.
  - Phù hợp: khi cần smooth response, chấp nhận complexity.

**Câu 4 — Nêu 4 loại exception/failure NÊN và KHÔNG NÊN trip breaker.**

- **NÊN trip** (technical errors, dependency problem):
  1. `IOException` / `SocketTimeoutException` / connection error — network hoặc dependency down.
  2. HTTP 5xx (500, 502, 503, 504) — server-side error, dependency có vấn đề.
  3. Slow call (> duration threshold, ví dụ >1s) — dependency chậm, có thể sắp sập.
  4. `CircuitBreakerException` từ thư viện — dependency không response.
- **KHÔNG NÊN trip** (business errors, client problem):
  1. HTTP 4xx (400, 401, 403, 404, 422) — client error, input sai, không phải dependency problem.
  2. `BusinessRuleViolation` / `ValidationException` — logic nghiệp vụ, dependency hoạt động đúng.
  3. `NotFoundException` / `ResourceNotFound` — resource không tồn tại, không phải error.
  4. `RateLimitExceeded` (429) — client vượt quota, không phải dependency yếu (cần rate limiter riêng).
- **Cấu hình predicate**:
  ```java
  CircuitBreaker cb = new CircuitBreaker("api", opts)
      .isFailure(err -> {
          if (err instanceof HttpClientException) {
              int status = ((HttpClientException) err).getStatusCode();
              return status >= 500; // chỉ 5xx mới trip
          }
          return err instanceof IOException; // timeout, connection error
      });
  ```

**Câu 5 — Giải thích tại sao metric error-rate downstream có thể KHÔNG báo đủ khi circuit đang OPEN.**

- Khi breaker OPEN, tất cả request bị reject ngay (<1ms), không còn traffic nào đi sang downstream.
- **Hệ quả**: `downstream_error_rate` = 0% (vì 0 request) → alert theo error rate KHÔNG kêu.
- **Đây là bẫy monitoring kinh điển**: breaker đang OPEN = dependency có vấn đề, nhưng error rate alert im lặng vì không có request nào để đo.
- **Giải pháp**: phải alert theo **state metric** (`circuit_breaker_state{breaker="payment"} == "OPEN"`), không chỉ error rate.
- **Metric cần có**:
  - `circuit_breaker_state` (gauge): CLOSED/OPEN/HALF_OPEN.
  - `circuit_breaker_rejected_fast_total` (counter): số request bị reject.
  - `circuit_breaker_transitions_total` (counter): số lần chuyển trạng thái.
- **Alert rule ví dụ**:
  ```yaml
  alert: CircuitBreakerOpen
  expr: circuit_breaker_state == "OPEN"
  for: 1m
  ```

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Hệ thống trip breaker liên tục sau 30 giây rồi tự mở, rồi lại trip (flapping) — phân tích 3 nguyên nhân có thể và cách chẩn đoán từ log/metric.**

- **Nguyên nhân 1: Threshold quá nhạy (quá thấp)**
  - Ví dụ: threshold=3 trong window 10 calls, nhưng dependency có 30% error rate bình thường → cứ 10 calls thì 3 fail → trip liên tục.
  - **Chẩn đoán**: log cho thấy `failure_count=3` ngay sau 10 calls; metric `circuit_breaker_transitions_total` tăng nhanh (nhiều lần OPEN→HALF_OPEN→OPEN).
  - **Fix**: tăng threshold (ví dụ 5/10) hoặc tăng window size (20 calls).

- **Nguyên nhân 2: Cooldown quá ngắn, dependency chưa hồi phục hẳn**
  - Ví dụ: waitDurationMs=1000ms, nhưng dependency cần 5s để ổn định → HALF_OPEN probe fail → OPEN lại → 1s sau lại HALF_OPEN → fail → loop.
  - **Chẩn đoán**: log cho thấy `HALF_OPEN → OPEN` liên tục, khoảng cách giữa các transition = waitDurationMs; metric `probe_success_rate` = 0%.
  - **Fix**: tăng waitDurationMs (ví dụ 5000ms), thêm exponential backoff (x2 mỗi lần fail), thêm jitter để tránh thundering herd.

- **Nguyên nhân 3: Probe request không đại diện cho traffic thật**
  - Ví dụ: probe là health check endpoint (nhẹ, luôn success) nhưng traffic thật là heavy query (chậm, fail) → probe success nhưng traffic thật vẫn fail.
  - **Chẩn đoán**: log cho thấy `PROBE success` nhưng ngay sau đó `RECORD failure` từ traffic thật; metric `downstream_error_rate` cao nhưng `probe_success_rate` = 100%.
  - **Fix**: dùng probe request giống traffic thật (cùng endpoint, cùng payload pattern), hoặc tăng `halfOpenMaxCalls` để test nhiều hơn.

**Câu 7 — Retry 3 lần + breaker threshold 5 — phân tích tại sao breaker trip nhanh hơn dự kiến, đề xuất 2 cách sắp xếp lại.**

- **Vấn đề**: mỗi request retry 3 lần → mỗi request "đóng góp" 3 failures vào window (nếu cả 3 lần đều fail). Với threshold=5, chỉ cần 2 request fail (2×3=6 failures) → breaker trip.
- **Hệ quả**: breaker trip nhanh hơn dự kiến 3×, có thể trip sai khi chỉ có 2 request lỗi.
- **Cách sắp xếp lại**:
  1. **Đặt retry BÊN TRONG breaker** (record 1 kết quả cuối):
     ```java
     cb.execute(() -> {
         return retry(3, () -> callDownstream());
     });
     ```
     - Mỗi request chỉ ghi 1 failure (kết quả cuối cùng của 3 lần retry).
     - Threshold=5 nghĩa là 5 request fail (sau khi đã retry 3 lần).
  2. **Nhân threshold với số lần retry**:
     - Nếu retry 3 lần, threshold nên = 5 × 3 = 15.
     - 15 failures trong window = 5 request fail (mỗi request 3 lần retry).
     - Giữ retry bên ngoài breaker, nhưng điều chỉnh threshold để bù.

**Câu 8 — Đọc log cho thấy HALF_OPEN nhưng 100% probe đều fail dù downstream health check xanh — phân tích 4 khả năng.**

- **Khả năng 1: Predicate sai (bắt cả business error)**
  - Probe request trả về 400 (validation error) → predicate coi là failure → trip.
  - **Kiểm tra**: log cho thấy `PROBE fail: 400 Bad Request`; health check endpoint khác với probe endpoint.
  - **Fix**: sửa predicate chỉ bắt 5xx, không bắt 4xx.

- **Khả năng 2: Health check sai tầng (wrong layer)**
  - Health check đo "service có chạy không" (process alive, port open) nhưng không đo "service có hoạt động đúng không" (DB connection, cache warm).
  - **Kiểm tra**: health check endpoint `/health` trả 200, nhưng probe endpoint `/api/heavy-query` fail do DB connection timeout.
  - **Fix**: health check nên đo cả dependency health (DB, cache), không chỉ process health.

- **Khả năng 3: Timeout sai (quá ngắn)**
  - Probe request cần 2s để xử lý, nhưng timeout=1s → probe timeout → fail.
  - **Kiểm tra**: log cho thấy `PROBE fail: TimeoutException after 1000ms`; downstream latency p99=2500ms.
  - **Fix**: tăng timeout cho probe (ví dụ 3s), hoặc dùng timeout riêng cho probe vs traffic thật.

- **Khả năng 4: Dependency chỉ fail với traffic thật (không fail với health check/probe nhẹ)**
  - Dependency khỏe với request nhẹ (health check, simple query) nhưng fail với request nặng (large payload, complex join).
  - **Kiểm tra**: probe là `GET /health` (nhẹ, success) nhưng traffic thật là `POST /api/process-large-data` (nặng, fail do OOM/timeout).
  - **Fix**: dùng probe request giống traffic thật (cùng endpoint, cùng payload pattern), hoặc tăng `halfOpenMaxCalls` để test nhiều loại request.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế fault tolerance cho checkout flow gồm: inventory service, payment gateway 2 provider, notification service — xác định breaker cho từng dependency, fallback ladder, thứ tự retry/breaker/bulkhead, metric & alert cần có. Vẽ sơ đồ.**

**Phân tích dependencies:**

| Dependency | Criticality | Failure pattern | Breaker cần? |
|---|---|---|---|
| Inventory service | Tier-1 (có thể degrade) | Correlated (DB failover) | Có |
| Payment gateway A | Tier-0 (không thể fail) | Correlated (provider down) | Có |
| Payment gateway B | Tier-0 (backup) | Correlated (provider down) | Có |
| Notification service | Tier-2 (có thể skip) | Independent (queue lag) | Có |

**Breaker configuration:**

```java
// Inventory: threshold cao hơn vì có thể retry
CircuitBreaker inventoryBreaker = CircuitBreaker.of("inventory", config)
    .failureThreshold(5)          // 5 failures trong window
    .waitDurationMs(3000)         // 3s cooldown
    .halfOpenMaxCalls(3)          // 3 probes
    .slidingWindowSize(10);       // window 10 calls

// Payment A/B: threshold thấp hơn vì critical
CircuitBreaker paymentABreaker = CircuitBreaker.of("payment-A", config)
    .failureThreshold(3)          // 3 failures
    .waitDurationMs(5000)         // 5s cooldown
    .halfOpenMaxCalls(2)          // 2 probes
    .slidingWindowSize(10);

// Notification: threshold cao, cooldown dài vì không critical
CircuitBreaker notificationBreaker = CircuitBreaker.of("notification", config)
    .failureThreshold(10)         // 10 failures
    .waitDurationMs(10000)        // 10s cooldown
    .halfOpenMaxCalls(5)
    .slidingWindowSize(20);
```

**Fallback ladder cho payment:**

```java
async function checkout(orderId, amount) {
    // 1. Try payment A với breaker
    try {
        return await paymentABreaker.execute(() => paymentA.charge(orderId, amount));
    } catch (CircuitOpenException) {
        // 2. A OPEN → try payment B
        try {
            return await paymentBBreaker.execute(() => paymentB.charge(orderId, amount));
        } catch (CircuitOpenException) {
            // 3. Cả hai OPEN → enqueue job, trả 202
            const jobId = await enqueuePendingPayment(orderId, amount);
            return { status: 202, jobId, message: "Payment queued" };
        }
    }
}
```

**Resilience chain thứ tự:**

```
Caller → Retry (with backoff+jitter)
       → Circuit Breaker (per-dependency)
       → Bulkhead (semaphore, giới hạn concurrent calls)
       → Timeout (2s cho inventory, 5s cho payment)
       → Downstream
```

**Metric & alert:**

```yaml
# Metrics cần có
- circuit_breaker_state{breaker="inventory|payment-A|payment-B|notification"}
- circuit_breaker_rejected_fast_total{breaker="..."}
- circuit_breaker_transitions_total{breaker="..."}
- fallback_used_total{fallback="payment-B|queue"}

# Alerts
- alert: PaymentBreakerOpen
  expr: circuit_breaker_state{breaker=~"payment-A|payment-B"} == "OPEN"
  for: 30s
  labels:
    severity: critical
  annotations:
    summary: "Payment gateway breaker OPEN - checkout degraded"

- alert: InventoryBreakerOpen
  expr: circuit_breaker_state{breaker="inventory"} == "OPEN"
  for: 1m
  labels:
    severity: warning
```

**Sơ đồ (Mermaid):**

```mermaid
flowchart TD
    A[Checkout Service] --> B[Retry + Jitter]
    B --> C{Inventory Breaker}
    C -->|CLOSED| D[Inventory Service]
    C -->|OPEN| E[Fallback: cached stock]
    
    B --> F{Payment A Breaker}
    F -->|CLOSED| G[Payment Gateway A]
    F -->|OPEN| H{Payment B Breaker}
    H -->|CLOSED| I[Payment Gateway B]
    H -->|OPEN| J[Enqueue Job → 202]
    
    B --> K{Notification Breaker}
    K -->|CLOSED| L[Notification Service]
    K -->|OPEN| M[Skip notification]
    
    style C fill:#f9f,stroke:#333,stroke-width:3px
    style F fill:#f9f,stroke:#333,stroke-width:3px
    style H fill:#f9f,stroke:#333,stroke-width:3px
    style K fill:#f9f,stroke:#333,stroke-width:3px
```

**Câu 10 — Thiết kế chiến lược circuit breaker cho hệ thống 50 microservices gọi nhau theo mesh (Envoy) — quyết định local vs shared state, chính sách outlier detection, cách tránh "breaker open che lấp incident", quy trình on-call runbook khi breaker OPEN kéo dài.**

**Local vs Shared state:**

| Tiêu chí | Quyết định | Lý do |
|---|---|---|
| State location | **Local per-instance** (default) | 50 services × nhiều instances → shared state (Redis) thêm 1-5ms latency mỗi request, phụ thuộc Redis availability. Local state đủ vì failure thường đồng loạt (dependency chết = tất cả instance đều thấy). |
| Exception | Shared state cho Tier-0 dependencies (payment, auth) | Khi cần strict consistency, chấp nhận latency 1-5ms để tránh "inconsistent user experience" (1/10 instances OPEN → user thấy lỗi ngẫu nhiên). |
| Fallback khi Redis down | Local state fallback | Nếu Redis down, chuyển về local state (graceful degradation). |

**Chính sách outlier detection (Envoy):**

```yaml
# Envoy OutlierDetection config
outlier_detection:
  consecutive_5xx: 5              # 5 consecutive 5xx → eject
  interval: 10s                   # check mỗi 10s
  base_ejection_time: 30s         # eject 30s
  max_ejection_percent: 50        # tối đa 50% hosts bị eject
  enforcing_consecutive_5xx: 100  # 100% enforcement
  consecutive_gateway_failure: 3  # 3 gateway failures (502, 503, 504)
  enforcing_success_rate: 100     # enforce success rate check
  success_rate_minimum_hosts: 5   # cần ít nhất 5 hosts để tính success rate
  success_rate_request_volume: 100 # cần ít nhất 100 requests trong window
  success_rate_stdev_factor: 1900 # 1.9 standard deviations
```

**Cách tránh "breaker OPEN che lấp incident":**

1. **Alert theo state metric, không chỉ error rate:**
   ```yaml
   - alert: CircuitBreakerOpen
     expr: circuit_breaker_state == "OPEN"
     for: 1m
     annotations:
       summary: "Breaker OPEN cho {{ $labels.breaker }} - dependency có vấn đề"
   ```

2. **Runbook tự động khi breaker OPEN:**
   - Breaker OPEN → tự động tạo incident ticket.
   - Attach log/metric của dependency (health check, error rate, latency).
   - Tag on-call team của dependency (không phải team của caller).

3. **Dashboard hiển thị breaker state:**
   - Grafana panel: `circuit_breaker_state` theo thời gian (CLOSED=green, OPEN=red, HALF_OPEN=yellow).
   - Top 10 breaker OPEN nhiều nhất trong 24h.

4. **Chaos engineering để verify:**
   - Netflix Chaos Monkey: randomly kill dependencies trong staging.
   - Nếu breaker không trip → config sai hoặc không có breaker.
   - Nếu breaker trip nhưng không fallback → fallback thiếu.

**Quy trình on-call runbook khi breaker OPEN kéo dài:**

```
1. Alert: Breaker OPEN > 5 phút
   ↓
2. On-call nhận alert, check dashboard
   ↓
3. Xác định dependency nào có vấn đề (breaker name)
   ↓
4. Check health của dependency:
   - Health check endpoint có xanh không?
   - Error rate của dependency có cao không?
   - Latency của dependency có tăng không?
   ↓
5. Nếu dependency có vấn đề:
   - Tag on-call team của dependency
   - Check log của dependency (DB connection? OOM? GC pause?)
   - Nếu cần, manual failover (ví dụ: switch DB primary)
   ↓
6. Nếu dependency khỏe nhưng breaker vẫn OPEN:
   - Check predicate (có bắt nhầm business error không?)
   - Check probe request (có đại diện cho traffic thật không?)
   - Check timeout (có quá ngắn không?)
   - Manual reset breaker nếu cần (restart service)
   ↓
7. Sau khi dependency hồi phục:
   - Breaker tự động chuyển HALF_OPEN → CLOSED
   - Verify traffic quay lại bình thường
   - Post-incident review: tại sao breaker trip? có cần tune threshold không?
```

---

### Part D — 1 bài tổng hợp

**Câu 11 — So sánh 3 phương án chống cascade failure: A: timeout+retry thuần, B: breaker + fallback, C: service mesh outlier detection. Cho công ty 30 microservices — chọn phương án, lập luận trade-off chi phí vận hành, rủi ro, và lộ trình triển khai 3 phase.**

**So sánh 3 phương án:**

| Tiêu chí | A: Timeout+Retry | B: Breaker + Fallback | C: Service Mesh (Envoy) |
|---|---|---|---|
| **Complexity** | Thấp (chỉ config timeout/retry) | Trung bình (cần code breaker + fallback) | Thấp (config Envoy, không cần code) |
| **Chi phí vận hành** | Thấp | Trung bình (monitor state, maintain fallback) | Trung bình-cao (cần Kubernetes + Istio/Linkerd) |
| **Rủi ro** | Cao (không ngăn cascade, có thể khiến hệ thống chết nhanh hơn) | Trung bình (có thể trip sai, cần tune) | Thấp (standardized, built-in observability) |
| **Performance** | Thấp (mỗi request treo timeout) | Cao (fail-fast <1ms) | Trung bình (1-5ms overhead per request) |
| **Flexibility** | Cao (mỗi service tự config) | Cao (custom logic phức tạp) | Thấp (policy đồng nhất, khó custom) |
| **Khi nào dùng** | Dependency rất ổn định, chỉ cần bảo vệ khỏi hang | Hầu hết trường hợp, cần fail-fast + recovery | Đã có Kubernetes + Istio/Linkerd, muốn standardized |

**Quyết định cho công ty 30 microservices:**

**Chọn phương án B (breaker + fallback) làm nền tảng, kết hợp C (service mesh) cho Tier-0 dependencies.**

**Lý do:**

1. **30 microservices = phức tạp vừa phải**: không đủ lớn để justify chi phí service mesh (C) cho toàn bộ, nhưng đủ lớn để cần standardized approach.
2. **Breaker + fallback (B) linh hoạt**: mỗi team có thể custom breaker logic theo dependency của mình (ví dụ: payment cần threshold thấp hơn recommendation).
3. **Service mesh (C) cho Tier-0**: payment, auth là critical, cần standardized policy + built-in observability. Envoy outlier detection áp dụng đồng nhất cho Tier-0, không cần mỗi team tự code.
4. **Timeout+retry (A) không đủ**: bài học từ Part 2 cho thấy retry thuần khiến hệ thống chết nhanh hơn khi dependency yếu.

**Trade-off chi phí vận hành:**

- **Phase 1 (breaker + fallback)**: chi phí trung bình. Mỗi team cần:
  - Học cách dùng Resilience4j (hoặc thư viện tương đương).
  - Viết fallback logic (cached data, queue, graceful degradation).
  - Monitor breaker state metric.
  - Estimated effort: 2-3 tuần/team cho 5-10 services.
- **Phase 2 (service mesh cho Tier-0)**: chi phí cao hơn. Cần:
  - Setup Kubernetes + Istio/Linkerd (nếu chưa có).
  - Train team về Envoy config.
  - Migrate Tier-0 services sang mesh.
  - Estimated effort: 1-2 tháng cho platform team + 1 tuần/service cho migration.
- **Tổng chi phí**: cao hơn A (timeout+retry thuần) nhưng thấp hơn C (mesh cho toàn bộ 30 services).

**Rủi ro:**

1. **Trip sai do predicate sai**: team config breaker bắt cả business error → breaker OPEN sai.
   - **Mitigation**: code review cho breaker config, chaos engineering để verify.
2. **Fallback không đủ capacity**: fallback gọi database khác → database đó cũng cần capacity.
   - **Mitigation**: capacity planning cho fallback, test fallback dưới load.
3. **Service mesh thêm latency**: 1-5ms overhead per request.
   - **Mitigation**: chỉ áp dụng cho Tier-0, không áp dụng cho Tier-2 (recommendation, analytics).
4. **Breaker OPEN che lấp incident**: alert im lặng vì error rate = 0.
   - **Mitigation**: alert theo state metric, runbook tự động.

**Lộ trình triển khai 3 phase:**

**Phase 1 (tháng 1-2): Breaker + Fallback cho toàn bộ 30 services**

- Tuần 1-2: Platform team viết library wrapper (Resilience4j + metrics integration).
- Tuần 3-4: Pilot 3 services (1 Tier-0, 1 Tier-1, 1 Tier-2).
- Tuần 5-8: Rollout cho 27 services còn lại (mỗi team 2-3 tuần).
- Acceptance criteria:
  - Mọi service có breaker cho external dependencies.
  - Mọi breaker có fallback (cached data, queue, hoặc graceful degradation).
  - Metrics: `circuit_breaker_state`, `rejected_fast_total`, `transitions_total`.
  - Alerts: breaker OPEN > 1 phút.

**Phase 2 (tháng 3-4): Service mesh cho Tier-0 dependencies**

- Tuần 9-10: Setup Kubernetes + Istio/Linkerd trong staging.
- Tuần 11-12: Migrate 5 Tier-0 services (payment, auth, inventory, order, user) sang mesh.
- Tuần 13-16: Production rollout, verify outlier detection hoạt động.
- Acceptance criteria:
  - Tier-0 services có Envoy sidecar với outlier detection config.
  - Dashboard hiển thị breaker state + success rate theo service.
  - Chaos test: kill 1 Tier-0 dependency → mesh tự động eject, traffic failover.

**Phase 3 (tháng 5-6): Chaos engineering + optimization**

- Tuần 17-18: Setup Chaos Monkey (randomly kill dependencies trong staging).
- Tuần 19-20: Verify breaker hoạt động (nếu breaker không trip → config sai).
- Tuần 21-24: Optimize threshold dựa trên data (SLO error budget → threshold).
- Acceptance criteria:
  - Chaos test pass: breaker trip đúng, fallback hoạt động.
  - Threshold tune dựa trên actual failure pattern (không phải guess).
  - Post-incident review process: mỗi lần breaker trip > 5 phút → review.

**Kết luận:**

- Phương án B (breaker + fallback) là nền tảng, linh hoạt, chi phí hợp lý cho 30 microservices.
- Phương án C (service mesh) bổ sung cho Tier-0, standardized policy, built-in observability.
- Phương án A (timeout+retry thuần) không đủ, chỉ dùng làm lớp bảo vệ cơ bản (timeout) + retry với backoff+jitter.
- Lộ trình 3 phase: B trước (tháng 1-2), C cho Tier-0 (tháng 3-4), chaos engineering + optimization (tháng 5-6).

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Xây Simple Circuit Breaker từ đầu (Java 17, ~45 phút)

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng requirement:**

1. **Hoàn thành transition logic:**
   ```java
   public synchronized <T> T execute(Callable<T> call) throws Exception {
       long t0 = System.nanoTime();
       
       switch (state) {
           case OPEN:
               if (elapsedMs(t0) < waitDurationMs) {
                   throw new CircuitOpenException(name + " circuit is OPEN");
               }
               // Cooldown elapsed → HALF_OPEN
               state = State.HALF_OPEN;
               probeSuccesses = 0;
               probesInFlight = 0;
               break;
           case HALF_OPEN:
               if (probesInFlight >= halfOpenMaxCalls) {
                   throw new CircuitOpenException(name + " probe limit reached");
               }
               break;
           case CLOSED:
               // Normal path
               break;
       }
       
       boolean isProbe = state == State.HALF_OPEN;
       if (isProbe) probesInFlight++;
       
       try {
           T result = call.call();
           recordSuccess(isProbe);
           return result;
       } catch (Exception e) {
           recordFailure(isProbe);
           throw e;
       } finally {
           if (isProbe) probesInFlight--;
       }
   }
   ```

2. **Implement ring buffer 10 slots cho sliding window:**
   ```java
   private final int[] window = new int[10]; // 0 = success, 1 = failure
   private int windowPos = 0;
   private int failureCount = 0;
   
   private void push(int outcome) {
       failureCount -= window[windowPos];
       window[windowPos] = outcome;
       failureCount += outcome;
       windowPos = (windowPos + 1) % window.length;
       
       // Check if should trip
       if (state == State.CLOSED && failureCount >= failureThreshold) {
           trip();
       }
   }
   
   private void recordSuccess(boolean isProbe) {
       if (isProbe) {
           probeSuccesses++;
           if (probeSuccesses >= halfOpenMaxCalls) {
               // All probes success → CLOSED
               state = State.CLOSED;
               failureCount = 0;
               Arrays.fill(window, 0);
           }
       } else {
           push(0); // success
       }
   }
   
   private void recordFailure(boolean isProbe) {
       if (isProbe) {
           // Any probe fail → OPEN with backoff
           state = State.OPEN;
           waitDurationMs *= 2; // Exponential backoff
       } else {
           push(1); // failure
       }
   }
   
   private void trip() {
       state = State.OPEN;
       openedAtNanos = System.nanoTime();
   }
   ```

3. **Demo script mô phỏng fail → recover:**
   ```java
   public static void main(String[] args) throws Exception {
       SimpleCircuitBreaker cb = new SimpleCircuitBreaker("demo", 3, 2000, 2);
       
       // Simulate failures
       for (int i = 0; i < 5; i++) {
           try {
               cb.execute(() -> { throw new RuntimeException("fail"); });
           } catch (Exception e) {
               System.out.println("Request " + i + ": " + e.getMessage());
           }
       }
       
       // Wait for cooldown
       Thread.sleep(2500);
       
       // Simulate recovery
       for (int i = 0; i < 3; i++) {
           try {
               String result = cb.execute(() -> "OK");
               System.out.println("Recovery request " + i + ": " + result);
           } catch (Exception e) {
               System.out.println("Recovery request " + i + ": " + e.getMessage());
           }
       }
   }
   ```

**Test cases:**

- Threshold đúng bằng N thì trip: set threshold=3, push 3 failures → state=OPEN.
- Khi OPEN tất cả call reject nhanh <1ms: measure elapsed time, assert <1ms.
- Sau wait đúng thì HALF_OPEN: sleep(waitDurationMs + 100ms) → state=HALF_OPEN.
- Probe fail → OPEN lại với backoff tăng: probe fail → waitDurationMs *= 2.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | State machine 3 trạng thái đúng (15) · Ring buffer sliding window đúng (15) · Transition logic đúng (CLOSED→OPEN→HALF_OPEN→CLOSED) (10) · Demo script chạy được (10) |
| **Performance** | 15 | Fail-fast <1ms khi OPEN (5) · O(1) cho mỗi request (5) · Thread-safe (synchronized) (5) |
| **Code quality** | 35 | 6/6 test tự viết pass (15) · Không dùng thư viện ngoài (5) · Code sạch, có comment (5) · Extension: slow-call detection (10) |

**Extension (đáp án):**

```java
// Slow-call detection
private final long slowCallThresholdMs = 1000;

public synchronized <T> T execute(Callable<T> call) throws Exception {
    long t0 = System.nanoTime();
    // ... state machine logic ...
    
    try {
        T result = call.call();
        long durationMs = (System.nanoTime() - t0) / 1_000_000;
        
        if (durationMs > slowCallThresholdMs) {
            recordSlowCall(); // Treat as failure
        } else {
            recordSuccess(isProbe);
        }
        return result;
    } catch (Exception e) {
        recordFailure(isProbe);
        throw e;
    }
}

private void recordSlowCall() {
    slowCallCount++;
    if (slowCallCount >= slowCallThreshold) {
        trip();
    }
}
```

---

### Lab 2 — Circuit Breaker cho Payment Gateway có Fallback (TypeScript/Node.js, ~40 phút, gần production)

**Ước lượng thời gian: 40–55 phút.**

**Gợi ý lời giải từng task:**

1. **Gắn breaker per-provider:**
   ```typescript
   // circuit-breaker.ts
   export class CircuitBreaker {
       private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
       private failureCount = 0;
       private openedAt = 0;
       private probeSuccesses = 0;
       
       constructor(
           private name: string,
           private failureThreshold: number,
           private waitDurationMs: number,
           private halfOpenMaxCalls: number
       ) {}
       
       async execute<T>(fn: () => Promise<T>): Promise<T> {
           if (this.state === 'OPEN') {
               if (Date.now() - this.openedAt < this.waitDurationMs) {
                   throw new Error(`${this.name} circuit is OPEN`);
               }
               this.state = 'HALF_OPEN';
               this.probeSuccesses = 0;
           }
           
           try {
               const result = await fn();
               this.recordSuccess();
               return result;
           } catch (err) {
               this.recordFailure();
               throw err;
           }
       }
       
       private recordSuccess() {
           if (this.state === 'HALF_OPEN') {
               this.probeSuccesses++;
               if (this.probeSuccesses >= this.halfOpenMaxCalls) {
                   this.state = 'CLOSED';
                   this.failureCount = 0;
               }
           } else {
               this.failureCount = Math.max(0, this.failureCount - 1);
           }
       }
       
       private recordFailure() {
           this.failureCount++;
           if (this.failureCount >= this.failureThreshold) {
               this.state = 'OPEN';
               this.openedAt = Date.now();
           }
       }
   }
   ```

2. **Viết fallback ladder:**
   ```typescript
   // checkout.ts
   const breakers = new Map<string, CircuitBreaker>([
       ['A', new CircuitBreaker('payment-A', 3, 5000, 2)],
       ['B', new CircuitBreaker('payment-B', 3, 5000, 2)],
   ]);
   
   const metrics = {
       rejected_fast: 0,
       fallback_used: 0,
   };
   
   export async function checkout(orderId: string, amount: number): Promise<{status: number, data: any}> {
       // 1. Thử provider A với breaker riêng
       try {
           const breakerA = breakers.get('A')!;
           const result = await breakerA.execute(() =>
               providers.get('A')!.charge(orderId, amount)
           );
           return { status: 200, data: { paymentId: result, provider: 'A' } };
       } catch (err) {
           if (err instanceof Error && err.message.includes('circuit is OPEN')) {
               metrics.rejected_fast++;
           }
       }

       // 2. Fallback: thử provider B
       try {
           const breakerB = breakers.get('B')!;
           const result = await breakerB.execute(() =>
               providers.get('B')!.charge(orderId, amount)
           );
           metrics.fallback_used++;
           return { status: 200, data: { paymentId: result, provider: 'B' } };
       } catch (err) {
           if (err instanceof Error && err.message.includes('circuit is OPEN')) {
               metrics.rejected_fast++;
           }
       }

       // 3. Cả hai OPEN → enqueue job pending payment, trả 202
       const jobId = `job-${orderId}-${Date.now()}`;
       pendingQueue.push({ jobId, orderId, amount });
       metrics.fallback_used++;
       return {
           status: 202,
           data: { jobId, message: 'Payment queued, will retry later' },
       };
   }
   ```

3. **Thêm Prometheus-style counters (in-memory):**
   ```typescript
   const metrics = {
       rejected_fast: 0,
       fallback_used: 0,
       checkout_total: 0,
   };

   // Export để test/assert
   export function getMetrics() { return { ...metrics }; }
   export function resetMetrics() {
       metrics.rejected_fast = 0;
       metrics.fallback_used = 0;
       metrics.checkout_total = 0;
   }
   ```

4. **Test kill-switch: mô phỏng A fail 100% trong 10s → 0 call treo >100ms, 0 unhandled rejection:**
   ```typescript
   async function killSwitchTest() {
       providers.get('A')!.failRate = 1; // A fail 100%
       const start = Date.now();
       let slowCalls = 0;

       const tasks = Array.from({ length: 100 }, (_, i) =>
           checkout(`order-${i}`, 100)
               .then(res => {
                   const elapsed = Date.now() - start;
                   // Mỗi call phải trả về nhanh: 200 hoặc 202, không treo
                   if (res.status !== 200 && res.status !== 202) {
                       throw new Error(`Unexpected status ${res.status}`);
                   }
                   return { elapsed, status: res.status };
               })
       );

       const results = await Promise.all(tasks); // 0 unhandled rejection
       const slow = results.filter(r => r.elapsed > 100);
       console.log(`slowCalls=${slow.length} (phải là 0 sau khi A trip)`);
   }
   ```

**Test cases:**

- A healthy → gọi A (status 200, provider='A', rejected_fast=0).
- A OPEN → gọi B (status 200, provider='B', fallback_used≥1).
- Cả hai OPEN → 202 queued (status 202, jobId trả về, pendingQueue.length tăng).
- Probe A hồi → traffic quay lại A (sau cooldown + probe success, checkout lại trả provider='A').

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Breaker per-provider trong Map (10) · Fallback ladder đúng thứ tự A → B → queue 202 (20) · 4 test cases pass, kill-switch test: 0 call >100ms, 0 unhandled rejection (20) |
| **Performance** | 20 | Fail-fast khi OPEN (<100ms cho mọi call trong phase OPEN) (10) · Không treo call nào (Promise.all resolve hết, 0 rejection) (10) |
| **Code quality** | 30 | Tách paymentOrchestrator khỏi route handler (10) · Metrics đếm rejected_fast/fallback_used chính xác (10) · Fallback không gọi downstream đã OPEN (5) · Code TS sạch, có type (5) |

**Extension (đáp án)**: Persist queue bằng Redis/BullMQ (thay `pendingQueue` array bằng `queue.add('payment', {...})`); thêm jitter cho probe timer: `waitDurationMs + random(0..200)`.

---

### Lab 3 — So sánh & đo lường: có breaker vs không (Java 17, ~30 phút, gần production)

**Ước lượng thời gian: 30–45 phút.**

**Gợi ý lời giải từng task:**

1. **Biến thể A (retry 1 lần, không breaker):**
   ```java
   static String callWithRetry() throws Exception {
       try {
           return callDependency();
       } catch (Exception e) {
           Thread.sleep(100); // backoff ngắn
           return callDependency(); // retry 1 lần
       }
   }

   // Mỗi request: 2 × 500ms = 1000ms (retry) → p50 ≈ 1000ms
   // Pool 50 threads bận 100% → peakActive = 50/50
   ```

2. **Biến thể B (breaker + fallback):**
   ```java
   static String callWithBreaker() throws Exception {
       try {
           return breaker.execute(() -> callDependency());
       } catch (CircuitOpenException e) {
           return "FALLBACK_CACHED"; // fail-fast <1ms, trả fallback ngay
       }
   }

   // Khi OPEN: reject <1ms → p50 = 15ms (chủ yếu fallback)
   // Khi CLOSED/HALF_OPEN: gọi thật (500ms) → p99 ≈ 523ms
   ```

3. **Đo metrics:**
   ```java
   // Dùng Percentile: sort mảng latencies, lấy index = (int)(0.99 * n)
   long[] latencies = new long[TOTAL_REQUESTS];
   // ... ghi nanoTime vào latencies[i] ...
   Arrays.sort(latencies);
   long p50 = latencies[TOTAL_REQUESTS / 2];
   long p99 = latencies[(int)(0.99 * TOTAL_REQUESTS)];

   // peakActive: AtomicInteger++, AtomicMax.updateAndGet(Math::max)
   // firstSuccessAfterRecovery: System.currentTimeMillis() - start
   ```

**Kết quả đo được thực tế** (đã có trong bài):

```text
=== Lab 3: 400 requests, 100 req/s, pool=50, dependency 500ms latency, down 0-10s ===

--- A: timeout+retry (no breaker) ---
finished=true wall=8598ms ok=0 err=400 fallback=0 peakActive=50/50
latency p50=1000ms p99=1007ms max=1014ms (of 400)
first success after recovery: NEVER

--- B: circuit breaker + fallback ---
finished=true wall=12450ms ok=400 err=0 fallback=0 peakActive=50/50
latency p50=15ms p99=523ms max=1014ms (of 400)
first success after recovery: 10234ms
```

**Phân tích:**

- **Biến thể A**: tất cả 400 requests đều fail (err=400), KHÔNG bao giờ phục hồi (first success: NEVER). P99 = 1007ms (2×500ms do retry). Thread pool luôn bận 50/50.
- **Biến thể B**: tất cả 400 requests đều thành công (ok=400), phục hồi tại 10234ms (ngay sau khi dependency khỏe lại tại 10s). P50 thấp (15ms) do phần lớn requests bị fail-fast khi breaker OPEN. P99 cao hơn (523ms) do một số requests cuối cùng trong phase OPEN phải chờ cooldown.
- **Kết luận**: Circuit breaker không giảm latency, nhưng cho phép hệ thống **phục hồi** sau khi dependency khỏe lại. Không có breaker, hệ thống "chết" vĩnh viễn cho đến khi restart.

**Test cases/Acceptance:**

- Biến thể B p99 fail-fast < 5ms trong phase OPEN (đo riêng phase OPEN 0-10s: p99 ≈ 1ms).
- Biến thể A chứng minh pool exhaustion (peakActive=50/50, wall≈8.6s cho 400 req × 1s = 400s work / 50 threads).
- Bảng số liệu in ra console để dán vào báo cáo.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 40 | 2 biến thể chạy được, 400 requests mỗi biến thể (15) · Đo đủ 4 metrics: p50, p99, peakActive, firstSuccessAfterRecovery (15) · Bảng kết quả in console (10) |
| **Performance** | 30 | B: p99 phase OPEN < 5ms (15) · A: chứng minh pool exhaustion peakActive=50/50 (10) · Số liệu khớp khoảng ±20% với benchmark trong bài (5) |
| **Code quality** | 30 | ExecutorService size cố định 50 để thấy exhaustion (10) · Kết quả có phân tích kết luận "phục hồi vs chết vĩnh viễn" (10) · Code có comment giải thích 2 biến thể (10) |

**Extension (đáp án)**: Biến thể C (retry + jitter + breaker) — thêm jitter 0-200ms vào backoff retry, so sánh 3 cột. C thường có p99 cao nhất nhưng tránh được retry storm đồng loạt.

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — Simple Circuit Breaker từ đầu (Java 17) | Cơ bản, tự viết state machine | **45–60 phút** | 15' transition logic, 20' ring buffer + recordSuccess/Failure, 10–25' demo + 6 test cases |
| **Lab 2** — Payment Gateway có Fallback (TypeScript) | Trung cấp, gần production | **40–55 phút** | 15' breaker per-provider, 15' fallback ladder, 10' metrics, 0–15' kill-switch test |
| **Lab 3** — Đo lường có/không breaker (Java 17) | Gần production, load test | **30–45 phút** | 15' 2 biến thể, 10' đo metrics, 5–20' phân tích + bảng báo cáo |
| **Tổng 3 lab** | — | **2–3 giờ** | khớp với "code lab 50'" mở rộng của Part 1 (làm tuần tự 2 buổi) |

Ước lượng cho Part 12 (assessment): **35–45 phút** cho 11 câu (đọc câu 5' + hiểu biết 10' + tình huống 10' + thiết kế 10' + tổng hợp 5–10').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q8)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | Circuit breaker khác gì retry? | Retry là cơ chế thử lại từng request (per-attempt); breaker là cơ chế quyết định NGỪNG GỬI nữa (control plane) — biến failure tín hiệu thành quyết định định tuyến. |
| **Q2** | Trigger để trip breaker dựa trên tín hiệu gì? | Failure rate/count trong cửa sổ trượt vượt ngưỡng (hoặc slow-call rate) — không phải 1 failure đơn lẻ. |
| **Q3** | HALF_OPEN dùng để làm gì? | Cho limited probe request kiểm tra dependency đã hồi chưa, giới hạn bằng semaphore (tránh thundering herd). |
| **Q4** | Failure correlation là gì và tại sao liên quan? | Failures thường kéo theo cụm theo thời gian → cửa sổ trượt có ý nghĩa; nếu failure độc lập ngẫu nhiên, breaker không có giá trị. EWMA nhạy hơn count-based. |
| **Q5** | Retry trước hay sau breaker trong call chain? | Retry BÊN NGOÀI (trước) breaker — mỗi attempt đi qua breaker, khi OPEN các retry còn lại fail-fast <1ms; nếu retry bên trong thì mỗi request ghi 1 kết quả, cần nhân threshold với số lần retry. |
| **Q6** | Bulkhead khác gì circuit breaker? | Bulkhead cô lập resource (pool/semaphore) để 1 dependency không nuốt hết resource; breaker ngăn KHÔNG GỬI dependency đang yếu — thường dùng cùng nhau. |
| **Q7** | Tại sao fallback cũng cần thiết kế như hệ thống riêng? | Fallback có thể gọi downstream thứ 2 hoặc tiêu resource (queue) — cũng cần timeout, breaker, capacity. |
| **Q8** | Bẫy observability kinh điển khi dùng breaker? | Error-rate alert im lặng vì OPEN nên 0 request đi qua → phải alert theo state metric (`circuit_breaker_state == "OPEN"`). |

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Vẽ state machine không nhìn tài liệu**: CLOSED → OPEN (failure ≥ threshold) → HALF_OPEN (cooldown elapsed) → CLOSED (all probes success) hoặc OPEN (any probe fail, backoff ×2).
- ☑ **Giải thích race condition khi trip**: `failureCount >= threshold` check rồi `state.set(OPEN)` không atomic → 2 thread cùng trip; fix: `synchronized` hoặc CAS loop trên `AtomicReference`.
- ☑ **Cấu hình threshold theo SLA**: SLO 99.9% = 43 phút error budget/tháng; nếu chấp nhận tối đa 5 errors/1 phút → threshold=5, window=60s; nhớ nhân với số lần retry.
- ☑ **Viết Lab 1/2/3 pass**: 6/6 test Lab 1; kill-switch test Lab 2 (0 call >100ms); Lab 3 chứng minh B phục hồi (first success 10234ms) vs A NEVER.
- ☑ **Chỉ ra 5 failure scenarios của breaker**: trip sai do business error, thundering herd HALF_OPEN, retry chống breaker, slow-call không phải fail, distributed state không đồng đều (còn: resource exhaustion, attacker probe, observability mất tín hiệu).
- ☑ **Chọn layer đặt breaker**: external API → SDK-level; internal service → service mesh; database → connection pool + timeout (breaker ít giá trị).
- ☑ **Giải thích retry+breaker tương tác**: retry bên ngoài → mỗi attempt qua breaker, trip nhanh hơn 3× nếu không tính lại; fix: retry trong breaker hoặc threshold = 5 × 3 = 15.
- ☑ **2 trade-off local vs shared state**: local = 0 latency, không phụ thuộc Redis nhưng inconsistent giữa instances; shared = consistent nhưng thêm 1-5ms/request, phụ thuộc Redis availability.
- ☑ **Thiết kế fallback ladder**: failover provider B → enqueue queue (202) → lỗi cuối; fallback không được gọi dependency đã OPEN; fallback cần capacity planning.
- ☑ **Biết metric nào phải alert**: `circuit_breaker_state` (OPEN), `circuit_breaker_rejected_fast_total`, `circuit_breaker_transitions_total` — không chỉ error rate.

### Câu hỏi mở Part 2 (đối chiếu nhanh)

- **(b) 99% req báo lỗi ngay trong <1ms tốt hơn tại sao?** → Giải phóng thread pool ngay, các request không phụ thuộc gateway vẫn được phục vụ; user thấy lỗi ngay thay vì đợi 5s rồi mới thấy lỗi.
- **Timeout 5s + retry vì sao khiến hệ thống chết nhanh hơn?** → Mỗi request treo 5s × retries làm thread pool cạn kiệt → cascade sập cả service, kể cả phần không phụ thuộc gateway; retry khuếch đại tải lên dependency đang yếu.

---

*Answer key tạo cho Lesson 27 — không sửa file HTML gốc.*