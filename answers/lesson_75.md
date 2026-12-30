# Answer Key – Lesson 75: Multi-tenancy & SaaS Architecture — Isolation Models, Noisy Neighbor, Tenant Data Partition

**Stage 05 | Module: Distributed Systems & SaaS | Lesson 75**
**Nguồn:** `lessons/stage-05/lesson_75.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Mô hình isolation nào phù hợp nhất cho SaaS early-stage (<1000 tenant, cost-sensitive)?

**Đáp án: C) Shared DB (row-level isolation)**

**Giải thích:**
- PART 4.1 (Principle 1): "Early-stage SaaS (<1000 tenants, cost-sensitive) → Shared DB. Chi phí thấp nhất, operational complexity thấp nhất."
- C cũng khớp Decision Framework câu 1 (PART 9): "<1000 → Shared DB".
- A sai: DB-per-tenant đắt nhất (10–100x infra cost) — Worst khi "Cost-sensitive, <1000 tenants" (Bảng 1).
- B sai: Schema-per-tenant cho growth-stage 1000–10,000 tenants.
- D sai: Hybrid (shared + dedicated) là chiến lược khi đã có segment enterprise — không phải lựa chọn mặc định của early-stage.

---

#### Câu 2 (C2): Nguyên nhân chính của Noisy Neighbor trong multi-tenant system là gì?

**Đáp án: B) Shared resource không có per-tenant quota**

**Giải thích:**
- PART 4.3: "Khi resource (CPU, DB connection, network bandwidth) được chia sẻ, 1 tenant consume quá mức → tenant khác bị starve."
- Giải pháp bắt đầu bằng "Per-tenant quota: max connections, max requests/sec, max storage" — thiếu quota chính là root cause.
- Failure 2 (PART 8): "Root cause: Không có per-tenant resource quota. Shared connection pool."
- A sai: encryption liên quan bảo mật, không liên quan performance isolation. C sai: DB cũ không phải nguyên nhân. D sai: network latency là symptom, không phải root cause.

---

#### Câu 3 (C3): Row-Level Security (RLS) trong PostgreSQL hoạt động ở layer nào?

**Đáp án: C) Database engine layer**

**Giải thích:**
- PART 5.4: "Mỗi query tự động thêm: `WHERE tenant_id = current_setting('app.current_tenant')::uuid`" — PostgreSQL engine tự enforce trước khi trả rows.
- PART 4.2: "DB/OS level (RLS, separate DB) > App level (WHERE clause)" — RLS nằm ở DB layer, dưới app layer.
- A sai: WHERE clause trong app mới là application layer (đúng là điều RLS thay thế/backup). B sai: RLS không filter ở network. D sai: RLS là PostgreSQL feature, không phải OS-level (separate DB/process isolation mới gần OS level).

---

#### Câu 4 (C4): Khi migrate từ Shared DB sang DB-per-tenant, chiến lược nào giảm risk nhất?

**Đáp án: B) Dual-write period (write cả 2 DB, read từ new DB)**

**Giải thích:**
- PART 11 (Phase 3): "Dual-write period 1 tuần (write cả 2 DB, read từ dedicated DB)" — pattern chuẩn giảm risk migration.
- Flashcard Q8: các bước gồm dual-write period trước khi cutover, kèm rollback plan.
- A sai: Big Bang = risk cao nhất (không có phase rollback an toàn). C sai: "không migrate" không phải chiến lược migration (và case study cho thấy enterprise churn vì không có dedicated DB). D sai: migrate data mà không migrate schema → dedicated DB không hoạt động được.

---

#### Câu 5 (C5): Cache key nào ĐÚNG cho multi-tenant system?

**Đáp án: B) `{tenant_id}:user:{user_id}`**

**Giải thích:**
- PART 5.3 (Cache Isolation): "`user:{tenant_id}:{user_id}` ← CORRECT" — tenant_id phải xuất hiện trong cache key (cùng dạng với đáp án B).
- PART 4.4 (Tenant as First-class Citizen): "Missing ở cache key → cache poisoning (tenant A đọc cache tenant B)."
- A sai: `user:{user_id}` chính là ví dụ WRONG trong bài. C sai: timestamp không cô lập tenant. D sai: session_id không đảm bảo cách ly cross-tenant (session có thể không map1-1 tenant, và không đủ ngữ cảnh).

---

### B. Câu ngắn (3 câu — trả lời 3–5 ý mỗi câu)

#### Câu 6 (C6): So sánh 3 mô hình isolation (Shared DB, Schema-per-tenant, DB-per-tenant) theo cost, isolation level, operational complexity. Ví dụ use-case mỗi mô hình.

**Đáp án (bảng theo PART 5.1 + Bảng 1 PART 9):**

| Model | Cost | Isolation level | Operational complexity | Use-case phù hợp |
|---|---|---|---|---|
| **Shared DB, Shared Schema (row-level)** | $ (rẻ nhất — 1 DB, 1 pool, 1 backup job) | Thấp — app-level (`WHERE tenant_id`), risk data leak cao nhất nếu dev quên filter; bù bằng RLS (defense-in-depth) | Đơn giản nhất (1 DB); nhưng query luôn phải WHERE tenant_id; backup toàn DB (không restore riêng 1 tenant) | Early-stage SaaS, SMB, <1000 tenants, cost-sensitive |
| **Shared DB, Schema-per-tenant** | $$ (trung bình) | Trung bình — schema-level (`search_path` / schema riêng); backup per-tenant dễ (pg_dump schema); dễ custom schema | Trung bình — migrate N schemas (Flyway multi-schema), connection pool/management phức tạp theo số schema | Growth-stage 1000–10,000 tenants, cần per-tenant backup, moderate customization |
| **DB-per-tenant** | $$$ (đắt nhất, 10–100x infra: pool per DB, backup per DB) | Cao nhất — physical separation; compliance GDPR/HIPAA; backup/restore độc lập | Phức tạp nhất — migrate N DBs, monitoring N DBs (Prometheus per DB); cross-tenant analytics khó (query nhiều DB) | Enterprise SaaS, regulated industry, >$10k/month customers |

**3 ý thêm (nếu cần mở rộng):**
1. Spectrum: isolation tăng dần ↔ cost tăng dần — "không có mô hình tốt nhất, chỉ có mô hình phù hợp nhất cho stage và risk profile" (PART 4.1).
2. Hybrid: enterprise → dedicated DB, SMB → shared DB (Salesforce/Atlassian pattern, PART 7).
3. Strategy: "Start shared, migrate up" (PART 4.5) — migrate từ đơn giản → phức tạp dễ hơn ngược lại.

---

#### Câu 7 (C7): Tại sao `ThreadLocal<TenantContext>` không tự động propagate sang @Async worker thread? Đề xuất 2 cách fix.

**Đáp án:**

**Tại sao không propagate:**
1. `ThreadLocal` **bind theo thread**: giá trị lưu trong ThreadLocalMap của **caller thread** (thread xử lý HTTP request).
2. `@Async` chạy method trên **worker thread khác** (thread pool của `ThreadPoolTaskExecutor`) — thread mới có ThreadLocalMap riêng, **không inherit** giá trị từ caller.
3. Hệ quả: `TenantContext.requireCurrentTenant()` ném `IllegalStateException("TenantContext not set — data leak risk!")` — hoặc tệ hơn, nếu code fallback im lặng thì query chạy **không filter tenant** → data leak / wrong data (PART 5.5, Failure 3 PART 8).
4. Ghi chú: `InheritableThreadLocal` chỉ propagate sang thread **con được tạo bởi** caller — **không** hoạt động với thread pool (thread pool tái sử dụng thread đã tạo từ trước).

**2 cách fix (có thể nêu thêm cách thứ 3):**
1. **`TaskDecorator` (Spring):** capture `TenantContext.current()` tại thời điểm **submit task**, wrap Runnable để `TenantContext.create(...)` trên worker thread và `close()` trong `finally` (PART 3 Code 1 — `AsyncTaskDecorator`). Đăng ký qua `executor.setTaskDecorator(...)` trong `AsyncConfig`.
2. **`TransmittableThreadLocal` (Alibaba TTL):** thay ThreadLocal bằng TTL → tự propagate qua thread pool, executor, `CompletableFuture` — không cần wrap từng task.
3. *(tùy chọn)* **Java 21 `ScopedValue` + structured concurrency:** scope-based, propagate qua structured scope; hoặc **Reactor Context** cho reactive stack (WebFlux) — `Mono.deferContextual(ctx -> ctx.get("tenantId"))`.

---

#### Câu 8 (C8): Tenant đang consume 80% DB connection pool — 3 giải pháp ngắn hạn + 3 giải pháp dài hạn.

**Đáp án:**

**Ngắn hạn (ngay lập tức — dập sự cố):**
1. **Kill / throttle query đang chạy của tenant gây hại:** terminate long-running query (`pg_terminate_backend(pid)` trên query của tenant đó), yêu cầu họ chạy lại batch nhỏ hơn; kèm alert ngay khi 1 tenant > 50% pool (Failure 2 PART 8).
2. **Tăng temporary capacity:** scale connection pool tạm thời (tăng `maximumPoolSize`, thêm read replica, vertical scale DB) để khôi phục SLA cho 9,999 tenant còn lại; refund SLA credit nếu đã violation.
3. **Rate-limit / queue ngay bulk operation của tenant:** bật (hoặc siết) per-tenant rate limit cho endpoint import/export — trả HTTP 429 với `Retry-After`, chuyển bulk job sang hàng đợi nền có priority thấp để pool không bị nuốt.

**Dài hạn (kiến trúc — chống tái diễn):**
1. **Per-tenant connection pool + quota:** HikariCP pool riêng theo tenant/tier (PART 3 Code 2: enterprise 100, pro 20, free 5 connections) — noisy tenant hết quota của riêng mình, không đụng pool chung; kết hợp token bucket per tenant (Lab 2).
2. **Fair-share scheduling + priority queue theo tier:** enterprise → high priority, free → low priority; bulk operations bắt buộc qua job queue với concurrency limit per tenant (PART 4.3, Diagram 3).
3. **Dedicated resource cho tier enterprise + circuit breaker per tenant:** chuyển tenant lớn sang dedicated DB (DB-per-tenant/hybrid), dùng Resilience4j CircuitBreaker per tenant để cô lập tenant gây lỗi; kèm **per-tenant monitoring** (CPU time, connection count, API rate — alert khi 1 tenant > 20% shared resource, PART 5.2).

---

### C. Câu mở (2 câu — phân tích)

#### Câu 9 (C9): Thiết kế multi-tenant cho 50,000 customer (45k SMB free / 4.5k pro / 500 enterprise). Enterprise → dedicated DB, Pro → schema riêng, SMB → shared DB. Vẽ diagram, mô tả TenantRouter, migration strategy.

**Đáp án:**

**1) Architecture (hybrid 3-tier — khớp yêu cầu 3 tầng):**

```
Client (header X-Tenant-ID / subdomain)
        │
   API Gateway (extract tenant_id, auth, rate limit per tier)
        │
   TenantRouter  ◄── Redis cache (tenant:route:{tenant_id}, TTL 5 phút)
        │             ◄── CircuitBreaker (fallback → shared DB)
        ├──────────────────────────────┬─────────────────────────┐
        ▼                              ▼                         ▼
  SMB (45,000)                   Pro (4,500)              Enterprise (500)
  Shared DB + RLS                Shared DB,              Dedicated DB per tenant
  (row-level,                   Schema-per-tenant       (DB-per-tenant,
   tenant_id column,            (search_path             HikariCP pool riêng,
   WHERE + defense-in-depth)    per request)             backup riêng)
        │                              │                         │
        └──────────── TenantContext (ThreadLocal + TaskDecorator) ────────────┘
                                 │
                     PostgreSQL + per-tenant metrics (Prometheus)
```

**2) Mô tả TenantRouter (PART 5.3 + PART 11):**
- **Input:** `tenant_id` (từ filter/middleware). **Output:** `DataSource` / endpoint / schema đích.
- **Lookup:** Redis cache `tenant:route:{tenant_id}` (TTL 5 phút) → cache miss thì query bảng `tenant_routes` (`SELECT db_endpoint, schema_name ...`) rồi set cache.
- **Routing logic theo tier:** free → shared DataSource + RLS; pro → shared DB nhưng `SET search_path TO tenant_{id}`; enterprise → `registry.getDataSource(tenantId)` (lazy-init HikariCP pool riêng, max pool theo tier).
- **Resilience:** bọc trong **CircuitBreaker** — Redis down / circuit open → **fallback shared DB** (không được để router failure kéo sập toàn system; lesson learned #3 PART 11: "Router failure → toàn bộ system down").
- **Registry:** `TenantDataSourceRegistry` — `ConcurrentHashMap` lazy-init pool, `evict()` khi tenant bị xóa/chuyển tier.
- **Context propagation:** `TenantFilter` set `TenantContext` (try-with-resources auto-clear), `AsyncTaskDecorator` bridge sang `@Async`.

**3) Migration strategy (4 phases — PART 11, áp dụng theo scale 50k):**
- **Phase 1 — Identify & segment:** chọn 500 enterprise (>$10k/month hoặc regulated) → target chuyển sang dedicated DB; giữ 45k SMB trên shared + RLS, 4.5k pro chờ schema split.
- **Phase 2 — TenantRouter trước khi migrate:** deploy router + Redis mapping với chế độ "all shared" trước (shadow), verify routing không sai trước khi tách DB.
- **Phase 3 — Data migration per tenant:** `pg_dump` với `WHERE tenant_id = ?` → import dedicated DB → **dual-write period ~1 tuần** (write cả 2, read từ dedicated) → cutover read+write → monitor 1 tuần → rollback plan (quay về shared nếu lỗi).
- **Phase 4 — Monitoring & scale:** per-customer metrics (latency, error rate, DB size), alert CPU > 80%, vertical scale dedicated DB; cho pro tier tách schema bằng tool multi-schema (Flyway) — làm sau vì số lượng 4.5k schema vẫn manageable.

**Kết quả kỳ vọng (case study pattern):** enterprise churn giảm, noisy neighbor biến mất cho enterprise, backup/restore per-tenant, GDPR export nhanh hơn (không filter 45k tenant trong 1 DB); infra cost tăng nhưng revenue tăng bù (PART 11 Outcome).

---

#### Câu 10 (C10): Thiết kế tenant-aware rate limiting cho API gateway. Quota free 100 / pro 1000 / enterprise 10.000 req/min, distributed multi-node, graceful degradation khi Redis down. Data structure, algorithm, failure handling.

**Đáp án:**

**1) Data structure:**
- **Quota config (tier → capacity):** `Map<String, Quota>` — `{free: 100, pro: 1000, enterprise: 10000}` req/min; cache vào local (TTL 5 phút) để không tra DB mỗi request.
- **Distributed token bucket trong Redis** (key `rate_limit:{tenant_id}`):
  ```
  HMSET rate_limit:{tenant_id} tokens <double> last_refill <epoch_ms> tier <tier>
  ```
  Hoặc dùng **sorted set / sliding window log** (`ZREMRANGEBYSCORE` + `ZCARD`) nếu cần window chính xác hơn.
- **Local fallback bucket:** `ConcurrentHashMap<UUID, TokenBucket>` in-memory trên mỗi gateway node (capacity = quota/num_nodes hoặc full quota tùy policy).

**2) Algorithm (token bucket per tenant — PART 5.2 + Lab 2):**
1. Extract `tenant_id` + tier từ header/subdomain (đã có từ tenant middleware).
2. **Refill:** `tokens = min(capacity, tokens + elapsed_sec × refill_rate)` — refill_rate = capacity/60 (tokens per second).
3. **Consume 1 token** nếu `tokens >= 1` → cho qua; nếu hết → **HTTP 429** + header `Retry-After` (PART 8 Failure 2: response 429).
4. **Distributed atomics:** dùng Lua script trong Redis (đọc-refill-trừ atomic trên multi-node) hoặc `INCR` + `EXPIRE` sliding window — tránh race giữa các gateway node.
5. **Tier-based capacity** (Lab 2 starter): `enterprise → 10_000, pro → 1_000, free → 100` (theo phút ở đây, quy về per-second khi refill).
6. **Monitoring:** log throttled request per tenant; **alert khi 1 tenant > 80% quota** (Lab 2 requirement).

**3) Failure handling / graceful degradation:**
- **Redis down / timeout / circuit open:** fallback sang **local rate limit** in-memory trên từng node (strict hơn một chút: capacity chia số node — `quota/num_nodes` — để tổng không vượt quota; hoặc chấp nhận over-admission tạm thời trong vài giây, đổi lấy availability).
- **Order ưu tiên:** availability > precision — hệ thống vẫn chặn được tenant gây ồn ở mức rough, không chặn cả gateway vì Redis chết.
- **Khi Redis hồi:** resync local counters (reset bucket hoặc seed lại từ Redis), tránh burst do token "bốc hơi".
- **Tenant tier lookup fail:** dùng tier mặc định (free — restrictive hơn, an toàn hơn).
- **Bulk operation riêng:** tách endpoint import/export ra queue có concurrency limit per tenant — rate limit API không nuốt hết quota cho việc khác.

**4) So sánh strategy (Bảng 2 PART 9):** rate limit = cost thấp, effectiveness trung bình (chỉ limit request rate) → cần kết hợp **per-tenant connection pool** (DB-heavy workload) và **dedicated resource cho enterprise** để đầy đủ bức tranh noisy-neighbor.

---

### D. Câu essay (1 câu — phân tích sâu)

#### Câu 11 (C11): 'Start simple (Shared DB) + migrate later' vs 'Start complex (DB-per-tenant) from day 1'. Với startup 10 người, khuyên chọn gì? 3 lý do + ví dụ Slack, Salesforce, Atlassian.

**Đáp án: KHUYẾN NGHỊ — "Start simple (Shared DB), migrate up" (hybrid khi có khách enterprise).**

**Lý do 1 — Team 10 người: operational complexity của DB-per-tenant từ day 1 giết tốc độ sản phẩm.**
- DB-per-tenant = migrate N DBs, monitoring N DBs, backup N jobs, connection pool per DB (PART 5.1 nhược điểm) — đội 10 người sẽ tiêu tốn hàng tháng vào tooling nội bộ thay vì làm sản phẩm.
- Chi phí 10–100x infra trong khi revenue chưa có — startup chết vì burn rate, không chết vì thiếu isolation (PART 4.1: early-stage → Shared DB).
- Data gravity (PART 4.5): migrate đơn giản → phức tạp **dễ hơn** ngược lại; start shared thì migration tooling đầu tư sớm vẫn reuse được khi cần.

**Lý do 2 — Risk thực tế của early-stage là product-market fit, không phải GDPR enterprise.**
- Shared DB + **RLS** (defense-in-depth, PART 4.2) đã đủ mức isolation cho SMB/free tier — app bug không gây data leak nếu enforce ở DB layer.
- Chỉ khi có khách enterprise >$10k/month hoặc regulated industry mới cần dedicated DB — và **khách đó trả đủ tiền để justify migration cost** (PART 4.5).
- Decision Framework (PART 9): <1000 tenants → Shared DB; compliance → dedicated cho regulated tenant **riêng**, không phải toàn bộ.

**Lý do 3 — Proof từ thực tế 3 công ty (PART 7):**
- **Slack:** start shared MySQL shard by team_id, migrate khi team grow — "Migration tooling quan trọng hơn kiến trúc ban đầu."
- **Salesforce:** hybrid — shared Oracle row-level cho SMB, pod/dedicated cho enterprise — chứng minh không cần all-or-nothing.
- **Atlassian (Jira Cloud):** DB-per-tenant **nhưng migration từ shared mất 2 năm** — bài học: nếu bắt đầu bằng DB-per-tenant từ đầu thì ok với họ (enterprise-first), nhưng startup 10 người chưa có enterprise-ready product thì 2 năm migration là luxury không có; ngược lại start shared rồi migrate up khi có tiền là đường ngắn hơn.

**Kết luận Staff Engineer:** Chọn **start shared (PostgreSQL + RLS + tenant_id everywhere) → xây migration tooling ngay từ đầu (export WHERE tenant_id, dual-write) → migrate up từng enterprise customer khi họ xuất hiện**. Đúng tinh thần PART 11 lessons: hybrid approach phù hợp cho most SaaS; TenantRouter + monitoring per-tenant là must-have trước khi migrate bất kỳ ai.

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Cài đặt Row-Level Security (RLS) trong PostgreSQL | **30–45 phút** | PostgreSQL (psql) |
| **Lab 2** | Tenant-aware Rate Limiting với Token Bucket | **45–60 phút** | Java 17 + Spring Boot **hoặc** Node/Express; Redis (tùy chọn cho bản distributed) |
| **Lab 3** | AbstractRoutingDataSource — Dynamic DB Routing | **45–60 phút** | Java 17 + Spring Boot 3 + 2 PostgreSQL DB |
| **Tổng 3 lab** | | **120–165 phút** | Khuyến nghị làm đủ 3; nếu thiếu thời gian: bắt buộc **Lab 1 + Lab 2**, Lab 3 có thể rút gọn chỉ verify 2 tenant routing |

---

### Lab 75.1 — Cài đặt Row-Level Security (RLS) trong PostgreSQL (30–45 phút)

**Mục tiêu:** Triển khai RLS để ngăn cross-tenant data access — verify tenant A không đọc được data tenant B (PART 10 Lab 1).

**Gợi ý các bước:**
1. Tạo DB test + 2 table `tenants (id, name)`, `orders (id, tenant_id, amount)`; insert 2 tenant (UUID hợp lệ) và 10 orders mỗi tenant — dùng đúng starter SQL trong PART 10 (`generate_series(1,10)`).
2. Enable + force RLS:
   ```sql
   ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
   ALTER TABLE orders FORCE ROW LEVEL SECURITY;
   CREATE POLICY tenant_isolation ON orders
     USING (tenant_id = current_setting('app.current_tenant')::uuid);
   ```
   - Lưu ý: `FORCE ROW LEVEL SECURITY` để cả **table owner** cũng bị filter (trừ superuser).
3. **AC1:** `BEGIN; SET LOCAL app.current_tenant = '<uuid A>'; SELECT COUNT(*) FROM orders;` → phải = **10**.
4. **AC2:** cùng session, `SELECT COUNT(*) FROM orders WHERE tenant_id = '<uuid B>';` → phải = **0** (RLS block — WHERE explicit cũng vô ích vì policy AND thêm).
5. **AC3:** thử `INSERT INTO orders (tenant_id, amount) VALUES ('<uuid B>', 999);` với session tenant A → phải **error** (cần policy `WITH CHECK` cho INSERT như `rls-setup.sql` PART 3 Code 3) hoặc row không visible tùy policy.
6. **Bonus:** benchmark `SELECT` vòng với RLS enabled vs `DROP POLICY` — report overhead % (bài dự kiến ~5–10%, PART 5.4).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC3 chạy thật trên psql, có policy WITH CHECK cho INSERT, có benchmark overhead % |
| 3/4 | Đúng AC1+AC2, AC3 chỉ test SELECT thiếu INSERT check |
| 2/4 | RLS enable được nhưng test cross-tenant sai session (SET thay SET LOCAL / quên BEGIN) |
| ≤1/4 | Chỉ copy SQL, không chạy verify |

---

### Lab 75.2 — Tenant-aware Rate Limiting với Token Bucket (45–60 phút)

**Mục tiêu:** Cài đặt per-tenant rate limit ngăn noisy neighbor — tenant vượt quota bị 429, tenant khác không bị ảnh hưởng (PART 10 Lab 2).

**Gợi ý các bước:**
1. Implement `TokenBucket` từ starter code PART 10: `capacity`, `refillRate`, `tryConsume(1)` với `refill()` tính elapsed theo `System.nanoTime()`.
2. **Filter:** `TenantRateLimitFilter` (Spring) hoặc middleware (Express) — lấy `tenantId` + `tier`, `computeIfAbsent` bucket per tenant, fail → `sendError(429, "Rate limit exceeded")` (kèm header `Retry-After`).
3. **Quota theo tier** (bonus): free 100 / pro 1.000 / enterprise 10.000 req/min → chuyển sang per-second khi set `refillRate`.
4. **AC1:** Gửi 100 req/s vào tenant A (quota 50 req/s) → khoảng **50 success, 50 × HTTP 429**; response có `Retry-After`.
5. **AC2:** cùng lúc, tenant B (quota 100 req/s) vẫn pass gần như toàn bộ — chứng minh **bucket độc lập** (`ConcurrentHashMap` key = tenant_id).
6. **AC3:** test refill — consume hết bucket, chờ ~2 giây, gửi lại → số token đã nạp lại đúng `elapsed × refillRate` (time-based test).
7. **Redis-backed (distributed):** key `rate_limit:{tenant_id}`, dùng Lua script atomic refill+consume; fallback local khi Redis down (optional nhưng nên làm nếu làm distributed).
8. **Monitor:** log số throttled request per tenant; alert giả lập khi tenant > 80% quota.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC3 với số liệu đo thật (log 429 count), tier quota hoạt động, có monitor/alert |
| 3/4 | Đúng 429 + isolation giữa 2 tenant, chưa test refill time-based |
| 2/4 | Bucket hoạt động nhưng dùng chung 1 bucket global (thiếu key theo tenant) |
| ≤1/4 | Chỉ copy code, không gửi request test |

---

### Lab 75.3 — AbstractRoutingDataSource — Dynamic DB Routing (45–60 phút)

**Mục tiêu:** Route request tới đúng DB per tenant — tenant_a → `tenant_a_db`, tenant_b → `tenant_b_db`, pool isolation (PART 10 Lab 3).

**Gợi ý các bước:**
1. Tạo 2 PostgreSQL DB `tenant_a_db`, `tenant_b_db`; mỗi DB có `users (id, name, tenant_id)` + insert data khác nhau (PART 3 Code 2 expected output: 150 rows vs 80 rows — số cụ thể tùy bạn insert).
2. Cài `TenantContext` (ThreadLocal + try-with-resources) + `TenantFilter` (header `X-Tenant-ID`) — copy từ PART 3 Code 1.
3. `TenantRoutingDataSource extends AbstractRoutingDataSource` — override `determineCurrentLookupKey()` trả `tenant_id` hoặc `"default"`.
4. `TenantDataSourceRegistry` — lazy-init HikariCP pool per tenant, `maxPoolForTier` (enterprise 100 / pro 20 / free 5).
5. **AC1:** `GET /api/users` + `X-Tenant-ID: tenant_a` → log Hikari pool `hikari-tenant_a` + jdbc URL `...tenant_a_db` → chỉ data của tenant_a.
6. **AC2:** tương tự tenant_b → `tenant_b_db`, data khác (không được lẫn).
7. **AC3:** kiểm tra connection pool isolation qua HikariCP metrics (JMX hoặc `hikari.getPooledConnections()`) — pool tenant_a không có connection nào trỏ sang tenant_b; concurrency test: 2 request song song vẫn route đúng (ThreadLocal không leak — log "TenantContext cleared").
8. **Bonus:** lazy DataSource — chỉ create pool khi tenant first access (verify qua log `computeIfAbsent`); fallback `setLenientFallback(true)` khi tenant chưa có dedicated DB.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC3, có log pool name + jdbc URL chứng minh route, verify concurrent không leak context |
| 3/4 | Route đúng 2 tenant nhưng chưa verify pool isolation / concurrency |
| 2/4 | Routing hoạt động nhưng dùng 1 DB chung, chỉ phân biệt bằng WHERE (không phải AbstractRoutingDataSource thật) |
| ≤1/4 | Chỉ copy config, không chạy 2 DB thật |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — RLS 3 AC (+bonus overhead) | 4 |
| Lab 2 — Rate limit 3 AC (+tier) | 4 |
| Lab 3 — Routing 3 AC (+lazy init) | 4 |
| Giải thích kỹ thuật (why: defense-in-depth, isolation tầng nào) | 4 |
| Vệ sinh lab (output thật, ghi phiên bản PostgreSQL/Spring, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 1 + Lab 2 (completion criteria: RLS cross-tenant = 0 rows + throttling hoạt động); nếu chỉ làm 2 lab thì tối đa 15/20 và ghi rõ lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **90–120 phút** lý thuyết (theo ước tính trên HTML) + lab **120–165 phút** → **~3,5–5 giờ** cho full lesson.

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First CloudCRM 10k tenant):** 10 phút
- **PART 3 (Runnable Code ×3: TenantContext, RoutingDataSource, Express+RLS):** 20 phút — chạy được snippet/log expected
- **PART 4–5 (First Principles 5 nguyên tắc + Deep 5.1–5.5: isolation models, noisy neighbor, partition/router, RLS, context propagation):** 35 phút
- **PART 6–9 (Mermaid ×3 + Slack/Salesforce/Atlassian + Failures 1–4 + 3 bảng trade-off + decision framework):** 25 phút
- **PART 10 (Labs):** 120–165 phút
- **PART 11–12 (Case study migration 4 phases + Assessment 11 câu):** 30 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2h):** PART 1–9 lý thuyết + chạy Code 1/2/3 (đặc biệt rls-setup.sql) → bắt đầu **Lab 1 RLS** (30–45 phút).
2. **Ngày 2 (~2h):** **Lab 2 rate limit + Lab 3 routing** (90–120 phút) → đọc PART 11 case study (4 phases, 5 lessons).
3. **Ngày 3 (~1h):** PART 12 assessment 11 câu (tự chấm ≥ 8/11) + 8 flashcards + ôn decision framework 4 câu hỏi (PART 9).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: 3 mô hình isolation: Shared DB (row-level, rẻ nhất) → Schema-per-tenant (balanced) → DB-per-tenant (đắt nhất, strongest)
- F2: Noisy Neighbor = 1 tenant nuốt shared resource → giải pháp: per-tenant quota, rate limit, priority queue, dedicated resource
- F3: RLS filter ở DB engine theo `current_setting('app.current_tenant')` — defense-in-depth, app bug không leak
- F4: TenantRouter = tenant_id → DataSource; cache Redis TTL 5 phút; critical path — bắt buộc circuit breaker + fallback
- F5: ThreadLocal không sang @Async thread — fix: TaskDecorator / TransmittableThreadLocal / Java 21 ScopedValue
- F6: Cache key PHẢI có tenant_id: `{tenant_id}:{entity}:{id}` — thiếu → cache poisoning
- F7: DB-per-tenant khi: enterprise >$10k/month, regulated (HIPAA/GDPR), cần dedicated backup — trade-off 10–100x cost
- F8: Migration shared → dedicated: export WHERE tenant_id → dual-write 1 tuần → cutover → monitor → rollback plan

**Completion Criteria (PART 14) — checklist:**
- ✅ Phân biệt 3 mô hình isolation và khi nào dùng mô hình nào (không nhìn tài liệu)
- ✅ Cài đặt TenantContext propagation qua ThreadLocal + TaskDecorator (PART 3 Code 1)
- ✅ Triển khai được RLS, verify cross-tenant query return 0 rows (Lab 1)
- ✅ Cài đặt tenant-aware rate limiting với token bucket, verify throttling (Lab 2)
- ✅ Thiết kế TenantRouter với cache, circuit breaker, fallback (PART 5.3)
- ✅ Implement AbstractRoutingDataSource cho DB-per-tenant (Lab 3)
- ✅ Trả lời được 5+3+2+1 = 11 câu assessment (tự chấm ≥ 8/11)
- ✅ Kể lại case study migration Shared DB → DB-per-tenant kèm 4 phases và outcome:
  - Phase 1: identify 500/5000 enterprise → dedicated
  - Phase 2: TenantRouter + Redis cache
  - Phase 3: pg_dump WHERE tenant_id → dual-write 1 tuần → cutover
  - Phase 4: per-customer monitoring, alert CPU > 80%
  - Outcome: churn −50%, backup 6h → 15 phút, GDPR export 10x, cost 3x nhưng revenue +20%

**5 "luật bất biến" cần nhớ (tóm tắt PART 14):**
1. **Không có mô hình tốt nhất, chỉ có mô hình phù hợp nhất** cho stage + risk profile — start shared, migrate up.
2. **Isolation nên enforce ở layer thấp nhất có thể:** DB (RLS/separate DB) > app (WHERE) > không có — defense-in-depth.
3. **Noisy Neighbor là hệ quả tất yếu của shared resource** — per-tenant quota + rate limit + dedicated cho enterprise.
4. **tenant_id phải xuất hiện ở mọi layer:** gateway → service → DB → cache key → queue → log — thiếu ở đâu, bug/data leak ở đó.
5. **Migration tooling quan trọng hơn kiến trúc ban đầu; monitoring per-tenant là must-have** (không đo được thì không tối ưu được).

---

**Kết thúc Answer Key – Lesson 75**
