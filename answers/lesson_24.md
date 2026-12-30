# Answer Key — Lesson 24: Horizontal vs Vertical Scaling

> Nguồn: `lessons/stage-04/lesson_24.html` (Stage 4 · Module Scalability · Lesson 24).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt scale up / scale out ở mức resource model và nêu 2 giả định làm việc của mỗi hướng.**

- **Resource model**:
  - **Scale up (vertical)**: tăng capacity của **1 unit** — CPU/RAM/disk to hơn. Cùng 1 failure domain, cùng 1 lock domain, cùng 1 GC heap. Giới hạn bởi hardware ceiling + Amdahl + license.
  - **Scale out (horizontal)**: tăng **số unit** — thêm instance sau LB. Capacity gần vô hạn nhưng thêm coordination (β trong USL), network hop, và bắt buộc externalize state.
- **2 giả định của vertical**:
  1. Workload có **serial fraction đủ nhỏ** (Amdahl chưa chặn) — nếu single-writer chiếm >30%, thêm core chỉ tăng contention.
  2. **License/kinh tế cho phép** — license tính theo core có thể khiến vertical đắt hơn N node nhỏ ở cùng capacity.
- **2 giả định của horizontal**:
  1. Service **stateless được** — session/cache/lock phải externalize; nếu không, scale out nhân bản bug "logout ngẫu nhiên" (Lab 2).
  2. Data **partition/replicate được** — nếu dữ liệu là 1 blob không chia theo partition key, horizontal app tier không cứu được DB tier (phải sharding — bài 26).

**Câu 2 — Amdahl's Law nói gì về giới hạn speedup? Cho `s = 15%`, tính speedup tối đa khi `N → ∞`.**

- **Công thức**: `Speedup(N) = 1 / (s + p/N)` với `s + p = 1`. Khi `N → ∞`, `p/N → 0`, nên `Speedup(∞) = 1/s`.
- **Với `s = 15% = 0.15`**: `Speedup(∞) = 1/0.15 ≈ 6.67×`.
- **Ý nghĩa**: dù có bao nhiêu core đi nữa, hệ thống chỉ nhanh hơn tối đa ~6.7 lần so với 1 core. Đây là **trần cứng** — không thể vượt bằng cách thêm core. Muốn vượt, phải **giảm serial fraction** (thiết kế lại: eventual write, idempotency, partition lock) hoặc chuyển sang horizontal (mỗi node có serial fraction riêng, tổng hợp lại song song được).
- **Liên hệ benchmark Java PART 3**: `SERIAL_FRACTION = 0.10` → trần lý thuyết 10×; thực tế 32 thread chỉ đạt ~1.4× so với 8 thread vì contention + context-switch.

**Câu 3 — Vì sao USL có thể cho throughput *giảm* khi thêm node? Nêu `α` và `β` tương ứng với hiện tượng gì.**

- **Công thức USL**: `C(N) = N / (1 + α(N−1) + βN(N−1))`.
- **Khi `βN(N−1) > N`** (tức `β(N−1) > 1`), mẫu số tăng nhanh hơn tử → `C(N)` **giảm** khi `N` tăng. Thêm node làm hệ thống chậm hơn.
- **α (contention/coherence)**: tài nguyên dùng chung bị tranh chấp — lock trong JVM, single-writer DB, cache coherence bus. Tương ứng Amdahl nhưng "mềm" hơn (có thể tuning). Làm đường throughput ban đầu dốc nhưng sớm bẹp.
- **β (crosstalk/coordination)**: chi phí giao tiếp giữa các node tăng **quadratic** — 2PC prepare/commit, distributed lock, membership gossip, synchronous replication ack. Mỗi pairwise interaction ~N². β quyết định **đỉnh curve** — quá nhiều node = "too many cooks", throughput giảm.
- **Liên hệ bài 23**: mỗi distributed transaction (2PC) thêm round-trip coordination; hệ thống 100 node mà mọi transaction cross-node sẽ trượt xuống C(N) rất thấp theo β.

**Câu 4 — Sau khi scale out stateless service, 3 thứ bắt buộc phải externalize là gì?**

1. **Session state**: user session không được nằm trong RAM của JVM (HttpSession in-memory). Chuyển sang Redis/Memcached/dynamoDB session store. Trade-off: 1 network hop cho mỗi read session, nhưng LB được tự do round-robin, node chết không mất session.
2. **Cache cục bộ**: local cache (Caffeine, Guava) trên mỗi node → cache hit rate giảm khi LB phân phối đều (cold cache trên node mới). Nếu cần cache chung → externalize sang Redis Cluster; nếu chấp nhận cold cache → giữ local + TTL ngắn + stale-while-revalidate.
3. **Distributed lock / idempotency store**: lock trong JVM (`synchronized`, `ReentrantLock`) chỉ bảo vệ 1 node — khi scale out, 2 node cùng xử lý 1 request → duplicate charge. Phải externalize sang Redis `SETNX` + TTL, hoặc DB unique constraint, hoặc idempotency key (bài 23).
- **Bonus (thứ 4 thường gặp)**: in-flight transaction state (job đang chạy khi node chết) → phải có job queue (Kafka/RabbitMQ) với ack sau khi hoàn tất, không phải in-memory queue.

**Câu 5 — Vì sao "thêm read replica" là horizontal scaling cho DB nhưng "resize `db.r6g.4xlarge → 8xlarge`" là vertical? Mỗi cái giải quyết bottleneck nào?**

- **Read replica = horizontal**: thêm instance mới (node vật lý mới), data được replicate từ primary qua binlog/WAL. Scale **read throughput** tuyến tính (mỗi replica phục vụ read độc lập). Không scale write (write vẫn qua primary). Bottleneck giải quyết: **read-heavy workload** (search, feed, dashboard, báo cáo) khi primary CPU cao do SELECT.
- **Resize instance = vertical**: cùng 1 instance, chỉ thay đổi size (CPU/RAM). Giải quyết bottleneck: **working set vượt RAM** (cache hit giảm, disk I/O tăng), hoặc **CPU đơn lõi chậm** (query phức tạp không parallelize được). Không giải quyết được write throughput khi đã chạm single-writer ceiling.
- **Thứ tự đúng** (PART 7 Case 3): vertical trước (dễ, không đổi code) → read replica (scale reads) → sharding (scale writes, bài 26). Đảo ngược = tốn gấp nhiều lần.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Hệ thống p99 = 3s trong giờ cao điểm, CPU app 35%, CPU DB 90%, replica lag 5s — phân tích bottleneck và đề xuất thứ tự scale từng tier.**

- **Phân tích bottleneck**:
  - App CPU 35% < 70% → **app KHÔNG phải bottleneck** (thậm chí còn dư capacity).
  - DB CPU 90% > 70% → **DB là bottleneck chính**.
  - Replica lag 5s > SLA 1s → replica đang quá tải hoặc primary quá nóng khiến WAL backlog.
  - p99 = 3s > SLA 300ms → hệ thống đang vi phạm SLA, nguyên nhân gốc ở DB.
- **Thứ tự scale (đúng tier, đúng thứ tự)**:
  1. **Đo chi tiết DB**: `pg_stat_statements` — query nào tốn CPU nhất? Có full table scan không? Missing index? (Rẻ nhất, thường giải quyết 50% case.)
  2. **Tối ưu query + index** trước khi scale: thêm composite index, rewrite query N+1, materialized view cho query lặp lại.
  3. **Vertical DB** (nếu working set > RAM): `db.r6g.4xlarge → 8xlarge` — tăng RAM cho buffer pool, giảm disk I/O.
  4. **Thêm read replica** + route read-only endpoints (dashboard, search) sang replica → giảm primary load ~30–50%.
  5. **Cache layer** (Redis) cho hot key (idempotency, session, config) → giảm DB read.
  6. **Sharding** (bài 26) chỉ khi write throughput vẫn vượt primary sau các bước trên — đây là bước đắt nhất, làm cuối cùng.
- **Xử lý replica lag 5s**: (a) kiểm tra replica CPU/IOPS — có thể replica quá nhỏ; (b) giảm write burst trên primary (batch insert); (c) dùng **session affinity to primary** cho read-your-own-write (PART 8 lỗi 5); (d) causal consistency token cho user vừa ghi.
- **KHÔNG làm**: thêm app node — app CPU 35%, thêm node chỉ tăng connection pool → DB càng nóng.

**Câu 7 — Service scale từ 4 lên 32 node nhưng throughput chỉ tăng 40% và cost tăng 8× — giải thích bằng USL và đề xuất 3 hành động.**

- **Giải thích USL**: throughput tăng 40% trong khi N tăng 8× → `C(32)/C(4) = 1.4`. Theo USL, điều này xảy ra khi **β rất lớn** — coordination overhead quadratic (βN(N−1)) nuốt hết lợi ích của thêm node. Có 3 nguyên nhân thường gặp:
  1. **Distributed lock toàn cục**: mọi request qua 1 Redis lock (hot key) → α cao, tất cả node chờ cùng 1 tài nguyên.
  2. **2PC/Saga cho mọi transaction** (bài 23): mỗi write cross-node = 2 round-trip; 32 node × pairwise coordination = β cực lớn.
  3. **Shared DB single-writer**: 32 app node nhưng tất cả ghi vào 1 DB primary → DB là bottleneck, app scale vô ích (đúng tình huống câu 6).
- **3 hành động**:
  1. **Đo β trực tiếp**: distributed tracing (Jaeger/Tempo) — tìm span nào có coordination time chiếm >50% latency. Nếu là distributed lock → chuyển sang **optimistic concurrency** (version column + retry) hoặc **partition lock theo tenant/user** (giảm hot key).
  2. **Giảm synchronous coordination**: chuyển 2PC → **Saga + idempotency** (bài 23), hoặc eventual consistency cho non-critical path (webhook, notification). β giảm từ quadratic xuống gần 0.
  3. **Scale DB tier theo bottleneck thật**: nếu DB là gốc, thêm read replica + cache trước khi thêm app node. Rollback: giảm app node về 8–12 (điểm tối ưu theo USL), tiết kiệm cost 60% mà throughput không giảm (vì β đã làm 32 node chậm hơn 12 node).
- **Principal perspective**: đây là case "scale nhầm tier" — team scale app trong khi bottleneck ở DB + coordination. Cost/TPS tăng 8×/1.4 = 5.7× — unit economics xấu. Phải đo trước khi scale ("Never scale without a graph" — PART 5.6).

**Câu 8 — Đội muốn scale out service lưu đơn hàng nhưng còn dùng `synchronized` trong JVM để chống duplicate — điều gì sẽ xảy ra và sửa thế nào?**

- **Điều gì xảy ra**:
  - `synchronized` chỉ bảo vệ **1 JVM** — khi có 2+ instance sau LB, 2 request cùng order_id rơi vào 2 node khác nhau → cả 2 vào `synchronized` block **đồng thời trên 2 JVM** → **duplicate charge** (trùng giao dịch).
  - Đây chính là failure mode Lab 2 + bài 23: in-memory lock không phải distributed lock.
  - Worse: nếu 1 node chết giữa transaction, order "nửa ghi nửa không" → inconsistent state, không có cách recover.
- **Sửa (3 lớp)**:
  1. **Idempotency key** (bài 23): client gửi `Idempotency-Key` header; server check Redis `SETNX idem:{key} 24h` trước khi xử lý. Nếu key đã tồn tại → trả về kết quả cũ (không xử lý lại). Đây là lớp chống duplicate **trước khi** vào business logic.
  2. **DB unique constraint**: `orders` bảng có `UNIQUE(idempotency_key)` — nếu 2 node cùng INSERT, 1 sẽ fail `UNIQUE violation` → rollback, trả về conflict. Đây là lớp **cuối cùng** (safety net), không phụ thuộc app logic.
  3. **Bỏ `synchronized` trong JVM**: thay bằng **optimistic locking** (`SELECT ... FOR UPDATE` trên DB, hoặc version column + retry) — lock chuyển xuống DB (single-writer tự nhiên), không cần in-memory lock. Nếu cần distributed lock thật (ví dụ leader election) → Redis Redlock / etcd lease, nhưng **không dùng cho business transaction** (quá chậm, β cao).
- **Liên hệ bài 23**: đây chính là case "Saga thay thế 2PC" — idempotency + eventual consistency rẻ hơn distributed transaction toàn cục. `synchronized` là anti-pattern khi scale out; phải externalize coordination.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế chiến lược scaling cho payment API 10k TPS giờ thường, 60k TPS ngày lễ.**

**Chiến lược từng tier:**

| Tier | Giờ thường (10k) | Ngày lễ (60k) | Hướng |
|---|---|---|---|
| **App** | 4 node × 4 vCPU | 24 node × 4 vCPU (autoscale) | Horizontal stateless |
| **Cache** | Redis cluster 3 node (idempotency + session) | 6 node (thêm shard) | Horizontal Redis Cluster |
| **DB primary** | db.r6g.4xlarge (128GB) | db.r6g.8xlarge (vertical trước lễ) | Vertical tạm thời |
| **DB read** | 2 replica | 4 replica (pre-scale 1 ngày trước) | Horizontal replica |
| **Queue (webhook)** | Kafka 12 partition | 60 partition + consumer group scale | Horizontal partition |
| **LB** | ALB + target group | Same (ALB auto-scale) | Managed |

**Autoscaling policy:**
```
policy payment_api:
  metric: p99_latency > 200ms AND queue_depth > 5000
  scale_out: +4 instances, cooldown 180s, max 30
  scale_in:  p99 < 120ms for 10min, min 4
  pre_warm:  new instance joins pool only after /health=warm (JVM warmup + DB pool ready)
  predictive: schedule scale-out 2h before lễ (theo lịch campaign)
```

**Idempotency:**
- Client gửi `Idempotency-Key` (UUID) cho mọi POST /payments.
- Server: `SETNX idem:{key} {response} EX 86400` trong Redis cluster. Nếu tồn tại → trả về cached response.
- DB: `payments` có `UNIQUE(idempotency_key)` — safety net nếu Redis fail.
- Liên hệ bài 23: không dùng 2PC toàn cục; dùng idempotency + outbox pattern cho webhook (exactly-once effect, không phải exactly-once delivery).

**Rollback plan:**
- **Canary**: 5% traffic → node mới, đo p99 + error rate 10 phút.
- **Metric gate**: p99 < 300ms, error rate < 0.1%, replica lag < 1s → mở rộng 25% → 50% → 100%.
- **Fail-back**: nếu p99 > 500ms trong 5 phút → tự động giảm desired capacity về mức trước; nếu DB CPU > 90% → giảm app node (vì app không phải bottleneck, thêm node chỉ làm DB nóng hơn).
- **Post-event**: vertical DB resize về size thường (tiết kiệm cost), replica giảm về 2.

**Câu 10 — Thiết kế scaling cho service legacy stateful (session trong RAM, license tính theo core) — lộ trình 6 tháng từ vertical sang horizontal không downtime.**

**Hiện trạng (tháng 0):**
- 1 instance lớn (32 vCPU, 256GB RAM), license Oracle tính theo core = $800/core/tháng.
- Session trong `HttpSession` (in-memory), local cache Caffeine, lock `synchronized`.
- Single-writer DB, 5k TPS, p99 120ms.

**Lộ trình 6 tháng:**

| Tháng | Mục tiêu | Hành động | Risk |
|---|---|---|---|
| **1** | Audit + externalize session | (a) Thêm Redis cluster (3 node); (b) Viết `SessionStore` interface, implement `RedisSessionStore`; (c) Dual-write: ghi cả RAM + Redis, đọc ưu tiên RAM; (d) Metric: session hit rate, Redis latency. | Redis down → fallback về RAM (sticky session tạm). |
| **2** | Cut-over session sang Redis | (a) Sticky session (LB cookie) trong giai đoạn chuyển; (b) Drain session cũ: TTL 24h, sau 24h mọi session cũ expire → đọc từ Redis; (c) Bỏ đọc RAM, chỉ đọc Redis. | 24h đầu có thể miss session cũ → chấp nhận user re-login. |
| **3** | Externalize cache + lock | (a) Chuyển Caffeine → Redis (hot key); (b) Chuyển `synchronized` → Redis `SETNX` hoặc DB `SELECT FOR UPDATE`; (c) Thêm idempotency key cho write endpoints. | Distributed lock chậm hơn in-memory → đo p99, tuning timeout. |
| **4** | Horizontal app tier (2 node) | (a) Deploy 2 instance nhỏ (8 vCPU) sau LB; (b) LB round-robin (bỏ sticky); (c) Canary 10% traffic, đo 1 tuần. | License Oracle vẫn tính theo core tổng (16 core = 2×8) — chưa tiết kiệm. |
| **5** | Scale ra 4 node + DB replica | (a) 4 node × 8 vCPU; (b) Thêm 2 read replica, route dashboard sang replica; (c) Measure cost/TPS. | Replica lag → session affinity to primary cho read-your-own-write. |
| **6** | Migration DB sang PostgreSQL (bỏ Oracle license) | (a) Dùng pglogical/Debezium dual-write Oracle → Postgres; (b) Verify row-count + checksum 2 chiều 1 tuần; (c) Cutover read → write → drop Oracle. | Downtime cutover write: 5 phút (planned, off-peak). |

**Kết quả tháng 6:**
- 4 node × 8 vCPU = 32 core tổng, nhưng license Postgres = $0 (open source).
- Cost giảm: Oracle $25,600/tháng → Postgres $0 + Redis $600/tháng + EC2 $2,400/tháng = tiết kiệm ~$22,000/tháng.
- Capacity: 4 node × 5k TPS = 20k TPS (horizontal), có thể autoscale lên 8 node = 40k TPS.
- **Principal decision**: trade-off 6 tháng engineering effort để tiết kiệm $264,000/năm — ROI rõ ràng.

**Data migration strategy (tháng 6 chi tiết):**
- **Dual-write**: application ghi cả Oracle + Postgres (qua outbox pattern, không 2PC). Oracle vẫn là source of truth.
- **Backfill**: chunked `INSERT ... SELECT` 1000 rows/batch, 100ms sleep, chạy 2 tuần.
- **Verify**: `EXCEPT` 2 chiều trên sample 1% mỗi ngày; full checksum trên primary key + updated_at cuối tuần.
- **Cutover**: (1) freeze write 5 phút; (2) drain Oracle backlog; (3) verify row-count =; (4) switch app config sang Postgres; (5) resume write; (6) monitor 1 giờ; (7) rollback plan: switch config về Oracle (5 phút).

---

### Part D — 1 bài tổng hợp

**Câu 11 — Scaling decision memo (≤400 từ) cho CTO: so sánh 1 instance lớn vs fleet nhỏ.**

**MEMO**

**To:** CTO
**From:** Platform Team
**Date:** 2026-12-22
**Subject:** Scaling decision: 1 big instance vs fleet small instances for payment API

**Context:** Payment API hiện tại 8k TPS, dự báo 48k TPS Black Friday (×6). Cần quyết định hướng scale.

**Option A — 1 instance lớn (c6g.12xlarge, 48 vCPU):**
- Cost: $1,300/tháng + $800 license = **$2,100/tháng**.
- Throughput: ~12k TPS (Amdahl chặn ở serial fraction 10%, trần 10× nhưng thực tế 5–7× do contention).
- Risk: **SPOF** — mất 1 node = mất 100% capacity. GC pause trên heap 128GB = 200–500ms (ZGC giảm nhưng không triệt tiêu). Resize cần planned downtime 30 phút.
- Time-to-scale: giờ (resize online) hoặc downtime (máy cũ).

**Option B — Fleet nhỏ (6 × c6g.2xlarge, 8 vCPU mỗi node):**
- Cost: $1,150/tháng + $600 license = **$1,750/tháng** + ops toil (~10 giờ/tháng on-call, $1,500).
- Throughput: ~48k TPS (horizontal stateless, tuyến tính với β nhỏ).
- Risk: phân tán — partial failure khó debug, cần distributed tracing. Cold start 30s khi autoscale.
- Time-to-scale: phút (autoscaling), pre-warm pool giảm cold start.

**Recommendation: Option B (fleet nhỏ).**

**Lý do:**
1. **Throughput**: Option A không đạt 48k TPS (Amdahl chặn ở ~12k). Option B đạt với headroom 30%.
2. **Unit economics**: cost/1k TPS = Option A $0.175, Option B $0.045 — **Option B rẻ hơn 4×** ở steady state.
3. **Resilience**: Option B mất 1 node = mất 16% capacity (graceful degradation); Option A mất 1 node = mất 100%.
4. **Future-proof**: Option B autoscale theo traffic; Option A chạm ceiling cứng, phải redesign sau 6 tháng.

**Rủi ro Option B và mitigation:**
- Ops complexity: đầu tư platform team (1 FTE) — ROI sau 3 tháng.
- Cold start: pre-warm pool + predictive scaling (scale 2h trước lễ).
- State externalization: 2 tháng đầu externalize session/cache (Lab 2 pattern).

**Decision:** Approve Option B với 6 tháng runway. Review lại sau Black Friday.

*(398 từ)*

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Benchmark & chứng minh giới hạn scale up (Java 17)

**Problem statement:** Hệ thống order-processing 1 node, traffic ×4 dự báo. Chứng minh bằng số liệu nên chọn up hay out.

**Starter code đã cho:** `OrderProcessingBenchmark.java` với `synchronized (LOCK)` — mô phỏng single-writer DB.

**Gợi ý đáp án:**

1. **Hoàn thiện worker**: code đã hoàn chỉnh trong starter. Worker có (a) serial section trong `synchronized` (50,000 vòng lặp CPU), (b) parallel section ngoài lock (200 `Thread.onSpinWait()`). Đây chính là mô hình Amdahl `s + p/N`.
2. **Metric collection**: `System.nanoTime()` đo per-request, sort array lấy p50/p99, throughput = orders / wall-time.
3. **Chạy 4/8/16/32 thread**: in bảng 3 cột (threads, throughput/s, p99 µs).
4. **Phân tích plateau**: tìm điểm throughput không tăng tuyến tính nữa.

**Expected output (máy 16 vCPU):**
```
threads  throughput/s    p99 (µs)
4        12500           450.0
8        18200           680.0
16       20100           1250.0
32       19800           2800.0
Amdahl: 4→32 thread chỉ tăng 1.6× (không phải 8×) — serial lock chặn speedup
```

**Rubric chấm (3 tiêu chí):**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | Code chạy được, in bảng 4 mức thread, có dòng Amdahl summary. | Thêm p50, so sánh với `useLock=false` (extension). |
| **Performance** | Throughput plateau thấy rõ ở 16 thread (không tăng gấp đôi từ 8→16). | Giải thích được vì sao p99 tăng trong khi throughput plateau (context-switch + lock queue). |
| **Code quality** | Dùng `ExecutorService.newFixedThreadPool`, `Arrays.sort` cho percentile, `System.nanoTime` (không phải `currentTimeMillis`). | Tách `OrderProcessor` thành interface, thêm `Result` record, có unit test `throughputPlateau()`. |

**Test cases phải pass:**
```java
@Test void throughputPlateau() {
    Result r8 = runBenchmark(8, 100_000);
    Result r16 = runBenchmark(16, 100_000);
    assertTrue(r16.throughput < r8.throughput * 2);   // 2× thread KHÔNG cho 2× throughput
}
@Test void p99WorsensWithThreads() {
    Result r8 = runBenchmark(8, 100_000);
    Result r32 = runBenchmark(32, 100_000);
    assertTrue(r32.p99Us > r8.p99Us * 2);   // 4× thread → p99 tăng ít nhất 2×
}
```

**Thời gian ước lượng:** 45–60 phút (đọc starter 10', chạy benchmark 10', phân tích + viết report 25').

---

### Lab 2 — Scale-out simulator với externalized state (TypeScript)

**Problem statement:** API lưu session trong `Map` local; deploy 2 instance sau LB → user bị logout ngẫu nhiên. Chứng minh bug và sửa.

**Starter code đã cho:** `lab2-session.ts` với `LocalSessionStore` (bug) và `RedisSessionStore` (fix).

**Gợi ý đáp án:**

1. **Tái hiện bug**: `LocalSessionStore` — mỗi instance có `Map` riêng. Request 0–9 login dồn về instance 0 (tạo session). Request 10–99 xoay vòng `r % 2` → 50% rơi vào instance 1 → `store.get(sid)` trả về `undefined` → `AUTH_FAIL` (logout).
2. **Sửa**: `RedisSessionStore` dùng `shared` Map chung (mô phỏng Redis) → mọi instance đọc cùng 1 store → 0 miss.
3. **Metric**: đếm `misses` trong 90 request sau login. Local: ~45 miss (50%). Redis: 0 miss.

**Expected output:**
```
LocalSessionStore (bug): session miss = 45/90
RedisSessionStore (fix): session miss = 0/90
```

**Rubric chấm:**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | Chạy ra 2 dòng, Local miss ≥ 40%, Redis miss = 0. | Thêm extension: mô phỏng "Redis down" → fallback sticky session + log warning. |
| **Performance** | Giải thích được vì sao miss ~50% (round-robin + session nằm 1 node). | Đo latency: Redis thêm 1 network hop (~1ms) nhưng chấp nhận được so với logout. |
| **Code quality** | Dùng interface `SessionStore`, dependency injection (factory function). | Thêm unit test: `expect(misses).toBeGreaterThanOrEqual(40)` cho Local, `toBe(0)` cho Redis. |

**Test cases:**
```typescript
import { describe, it, expect } from 'vitest';

describe('Session store', () => {
  it('LocalSessionStore có ≥40% miss khi round-robin', () => {
    // chạy simulate, đếm miss, expect >= 36/90
  });
  it('RedisSessionStore có 0 miss', () => {
    // chạy simulate, expect misses === 0
  });
});
```

**Thời gian ước lượng:** 30–45 phút (đọc starter 5', chạy + quan sát 10', viết explanation sticky vs externalized 20').

---

### Lab 3 — Scaling decision framework cho payment system

**Problem statement:** Payment gateway 5k TPS, dự báo ×3 trong 3 tháng. Số liệu cho sẵn:
- DB CPU 95% (SLA < 70%)
- App CPU 40% (SLA < 70%)
- Replica lag 5s (SLA < 1s)
- p99 latency 380ms (SLA < 300ms)
- Queue depth 12k, tăng (SLA < 5k)

**Yêu cầu:** Viết quyết định scaling theo template 5 mục.

**Gợi ý đáp án:**

**1. Bottleneck analysis:**
- **DB là bottleneck chính**: CPU 95% > 70% SLA. App CPU 40% → app KHÔNG phải bottleneck (scale app = tiền bỏ đi).
- **Replica lag 5s**: replica đang quá tải hoặc primary quá nóng (WAL backlog). Có thể replica undersized, hoặc write burst quá lớn.
- **Queue depth 12k**: consumer chậm (có thể do consumer chờ DB, hoặc consumer undersized).
- **p99 380ms**: hệ quả của DB bottleneck — query chậm kéo latency lên.

**2. Chiến lược từng tier (thứ tự):**
1. **DB tier** (bottleneck chính):
   - Tối ưu query + index (rẻ nhất, làm đầu tiên).
   - Vertical DB: `db.r6g.4xlarge → 8xlarge` (tăng RAM cho buffer pool).
   - Thêm read replica (route read-only endpoints sang replica).
   - Sharding theo `merchant_id` (giai đoạn 2, sau khi ×3 traffic).
2. **App tier**:
   - Hiện tại 40% CPU → chưa cần scale. Nhưng sau khi DB fix, p99 giảm → app có thể xử lý nhanh hơn → CPU có thể tăng → theo dõi.
   - Nếu CPU > 70% sau DB fix → horizontal stateless (externalize session sang Redis).
3. **Cache tier**:
   - Redis cluster cho idempotency key (TTL 24h) → giảm duplicate check trên DB.
   - Cache hot merchant config → giảm DB read.
4. **Queue tier**:
   - Thêm consumer (scale consumer group theo partition).
   - Nếu queue vẫn tích tụ → tăng Kafka partition (đơn vị scale của queue).

**3. Cost-per-TPS 2 phương án:**

| Phương án | Instance cost/tháng | License | Ops cost | Tổng | Cost/1k TPS |
|---|---|---|---|---|---|
| **A: Vertical DB + 6 app node** | $3,200 (DB 8xlarge) + $1,800 (6 app) | +$1,200 (Oracle core) | $500 (thấp, 1 DB node) | **$6,700** | $0.45/1k TPS (15k TPS) |
| **B: Replica + 12 app node + Redis** | $2,400 (DB 4xlarge + 2 replica) + $3,600 (12 app) + $600 (Redis) | +$600 (core thấp hơn) | $1,500 (cao, nhiều node) | **$8,700** | $0.19/1k TPS (45k TPS) |

→ **Option B thắng về unit economics** (rẻ hơn 2.4× per TPS) dù tổng cost cao hơn. Option A chạm ceiling cứng (vertical DB giới hạn), Option B scale được ×3.

**4. Rollout + rollback plan:**
- **Canary**: 5% traffic → node mới, đo p99 + error rate 30 phút.
- **Metric gate**: p99 < 300ms, error rate < 0.1%, replica lag < 1s → mở rộng 25% → 50% → 100%.
- **Fail-back điều kiện**:
  - p99 không cải thiện sau 10 phút → rollback (giảm app node).
  - Replica lag tăng > 3s → giảm write burst, hoặc thêm replica.
  - Error rate > 1% → rollback ngay, investigate.
- **Post-rollout**: monitor 1 tuần, đo cost/TPS thực tế so với dự báo.

**5. Rủi ro (liên hệ bài 23):**
- **Idempotency**: sau scale out, mọi write (payment, refund) phải có idempotency key. Write nào chấp nhận eventual? Webhook notification (eventual OK). Write nào cần strong consistency? Ledger balance (idempotency + DB unique constraint).
- **Distributed transaction**: không dùng 2PC toàn cục (β cao). Dùng Saga + outbox pattern cho cross-service transaction.
- **Read-your-own-write**: sau khi ghi primary, đọc replica có thể lag → session affinity to primary cho user vừa ghi, hoặc causal consistency token.

**Rubric chấm:**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | Có đủ 5 mục, phân biệt app vs DB bottleneck, có thứ tự tier. | Có số liệu cost/TPS cụ thể, có điều kiện fail-back rõ ràng. |
| **Performance** | Framework áp dụng lại được cho hệ thống khác (template tổng quát). | Có autoscaling policy pseudo-code (extension). |
| **Code quality** | Document 1 trang + sơ đồ Mermaid kiến trúc đích. | Có risk matrix (likelihood × impact), có rollback runbook step-by-step. |

**Thời gian ước lượng:** 60–90 phút (phân tích bottleneck 15', viết chiến lược tier 20', tính cost 15', viết rollout + risk 20', vẽ Mermaid 10').

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mô tả | Thời gian ước lượng | Kỹ năng chính |
|---|---|---|---|
| **Lab 1** | Benchmark Java — chứng minh giới hạn scale up | **45–60 phút** | Java concurrency, Amdahl's Law, metric collection |
| **Lab 2** | Session simulator TypeScript — bug + fix | **30–45 phút** | TypeScript, state externalization, sticky session trade-off |
| **Lab 3** | Scaling decision framework — case study payment | **60–90 phút** | System design, cost analysis, rollout plan, risk assessment |
| **Tổng** | | **135–195 phút** (2.25–3.25 giờ) | |

**Ghi chú:**
- Lab 1 + Lab 2 là "gần production" — code chạy được, có số liệu thật.
- Lab 3 là "case study" — không có code, chỉ có document + Mermaid diagram.
- Extension (optional): +30 phút cho Lab 1 (so sánh `useLock=false`), +20 phút cho Lab 2 (Redis down fallback), +30 phút cho Lab 3 (autoscaling pseudo-code).

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q8)

**Q1 — Scale up khác scale out ở mặt resource model thế nào?**
- Scale up: tăng capacity của **1 unit** (CPU/RAM to hơn) — giới hạn cứng của 1 máy. Scale out: tăng **số unit** — capacity gần vô hạn nhưng thêm coordination + state.

**Q2 — Amdahl's Law và thứ tự serial component quyết định giới hạn ở đâu?**
- `Speedup = 1/(s + p/N)` → giới hạn `1/s`. Serial **nhiều nhất / không phân rã được** (single-writer, lock) quyết định trần — không phải phần song song.

**Q3 — α và β trong USL đại diện cho gì?**
- α = **contention/coherence** (tài nguyên dùng chung bị tranh chấp — lock, single-writer); β = **crosstalk/coordination** (giao tiếp giữa node, 2PC, gossip) — β làm throughput có thể **giảm** khi thêm node.

**Q4 — 3 điều kiện tiên quyết của stateless horizontal scaling?**
- (1) **Statelessness** — externalize session/cache/lock khỏi JVM; (2) **session management** — sticky affinity hoặc external store, kèm LB health check + graceful drain; (3) **data partitioning** — dữ liệu partition/replicate được theo partition key, write phải idempotent.

**Q5 — Vì sao vertical scaling có "ceiling cứng"?**
- (1) Hardware limits (RAM bandwidth, NUMA), (2) serial fraction theo Amdahl, (3) GC pause trên heap lớn, (4) license tính theo core khiến marginal cost tăng.

**Q6 — Khi nào KHÔNG nên scale out DB ngay?**
- Khi bottleneck là **query/index sai**, working set **còn vừa RAM** (vertical giải quyết được), hoặc **chưa có partition key** — sharding khi chưa sẵn sàng = migrating pain gấp 10.

**Q7 — Cold start là gì và 3 cách giảm?**
- Delay khi instance mới sẵn sàng (image pull, JVM warmup, load index/model). Giảm: **pre-warm pool**, **min capacity > 0**, **predictive scaling** (scale trước giờ burst).

**Q8 — Failure domain: 1 node lớn vs 10 node nhỏ — blast radius nào lớn hơn?**
- **Node lớn** (mất 100% capacity) — nhưng debug ít hop hơn. **10 node nhỏ** mất 10% mỗi node, graceful degradation tốt hơn — nhưng **partial failure** (nửa sống nửa chết) khó debug hơn.

---

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

1. **Phân biệt được 2 hướng scale ở mức resource model**: vertical = 1 unit to hơn, horizontal = nhiều unit nhỏ hơn. Vertical trả bằng tiền + SPOF, horizontal trả bằng complexity + coordination.
2. **Vẽ được scaling decision tree**: bottleneck → tier → hướng → rollout. Mermaid 4 PART 6 là reference.
3. **Chỉ ra bottleneck từ 4 metric**: CPU (app/DB), GC/lock wait, queue depth, replica lag. Metric nào vượt SLA → tier đó là bottleneck.
4. **Tính được break-even cost**: cost_per_1k_TPS = (instance_cost × N) / (throughput × N × 3600 / 1000) + ops_toil + license. So sánh 1 big vs N small.
5. **Mô tả được 3 cách externalize state**: session (Redis), cache (Redis Cluster), lock (Redis SETNX hoặc DB unique). Sticky session là workaround có trade-off (hotspot + no failover).
6. **Giải thích được tại sao throughput có thể giảm khi thêm node**: USL, β coordination quadratic. Khi βN(N−1) > N → C(N) giảm.
7. **Viết được autoscaling policy**: metric + threshold + cooldown + min/max. Ví dụ: `p99 > 200ms AND queue > 1000 → +2 instances, cooldown 180s, max 20`.
8. **Liên hệ được với distributed transaction/idempotency (bài 23) và load balancing (bài 25)**: distributed transaction là cái giá của scale out; idempotency hạ giá đó; LB là hạ tầng bắt buộc của scale out.
9. **Hoàn thành 3 lab**: Lab 1 (plateau benchmark), Lab 2 (session miss fix), Lab 3 (decision framework).
10. **Tự chấm PART 12 theo rubric**: không nhìn đáp án, tự viết trước, rồi đối chiếu.

---

### Câu hỏi mở Part 2 (đối chiếu nhanh)

**Q1 — Vì sao phương án A (scale up) chỉ mua được ~3× capacity chứ không phải 6×?**
- Amdahl's Law: serial fraction (single-writer ledger, idempotency lock) ~10–30%. Trần lý thuyết 1/s = 3–10×. Thực tế contention + context-switch giảm thêm → 3× là realistic. Thêm core = thêm thread chờ lock, không thêm capacity tuyến tính.

**Q2 — Nếu chọn B (scale out), state xử lý thế nào?**
- Externalize state: session → Redis, idempotency key → Redis + DB unique, in-flight transaction → job queue (Kafka) với ack sau khi hoàn tất. Mỗi request có thể rơi vào instance khác → phải có idempotency để không duplicate charge.

**Q3 — Chi phí thật sự sau 12 tháng?**
- A: license/instance to hơn + downtime resize + SPOF risk. B: 12 instance + LB + ops complexity + cost/TPS có thể rẻ hơn nhưng cần platform team. Break-even thường 6–9 tháng (B đắt hơn ban đầu do ops investment, rẻ hơn sau đó do elastic theo traffic).

---

## 5. Kết luận

Lesson 24 trả lời câu hỏi cốt lõi: **khi nào tăng cường máy (vertical), khi nào nhân bản máy (horizontal)**. Câu trả lời không phải "horizontal luôn tốt hơn" mà là **"measure first, scale the tier that's hot, not everything"**. Vertical là đòn bẩy ngắn hạn, horizontal là chiến lược dài hạn. USL cảnh báo quá nhiều node có thể làm chậm hệ thống. Cost per TPS là ngôn ngữ chung với finance — mọi proposal scale phải có unit economics.

Liên hệ bài trước/sau:
- **Bài 23 (Distributed Transactions)**: distributed transaction là cái giá của scale out — idempotency + eventual consistency hạ giá đó.
- **Bài 25 (Load Balancing)**: sau khi có N node, load balancer là hạ tầng bắt buộc — round-robin, least-connections, consistent hashing cho session affinity.
