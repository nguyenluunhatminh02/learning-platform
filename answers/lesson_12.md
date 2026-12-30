# Answer Key — Lesson 12: GraphQL vs REST: Cuộc Chiến Kiến Trúc API

> Stage 03 | API Design | Bài 12
> Nguồn: `lessons/stage-03/lesson_12.html`
> Dùng để tự chấm sau khi làm PART 12 và 3 lab ở PART 10.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**H1. "State transfer" trong REST nghĩa là gì, và tại sao `stateless` + `cacheable` là 2 constraint liên quan chặt?**

- *State transfer*: client gửi **toàn bộ state cần thiết** cho request đó (token, params, body) chứ server không giữ session giữa 2 request — mỗi request là một bức ảnh độc lập của trạng thái. (Fielding: stateless = server không lưu session state của client.)
- *Liên hệ với cacheable*: vì response **phụ thuộc hoàn toàn vào request** (URL + headers + body), nên cùng 1 request luôn cho cùng 1 response → server/client/CDN có thể **an toàn** trả lại response đã cache mà không lo server "nhớ" trạng thái khác. Ngược lại, nếu có server-side session, response của cùng 1 URL sẽ khác nhau tùy user/session → không cache được ở tầng shared cache. Nói cách khác: stateless là **điều kiện để** cacheable hoạt động đúng ở edge/CDN.
- *Điểm thêm*: đổi lại, mỗi request truyền lại auth/token → bandwidth/auth mỗi lần; cache hit cao nhưng auth cost lặp.

**H2. GraphQL execution engine làm gì với query tree trước khi gọi resolver đầu tiên? Tại sao validate phải trước?**

- Pipeline: **parse** (query string → AST) → **validate against schema** (known types, field existence, fragment rules, directive rules) → **plan execution** (xác định field nào chạy, thứ tự, parallelism theo depth) → mới **gọi resolver** từng field → merge thành `{ data, errors }`.
- Validate phải trước vì: (1) **chặn sớm** query không hợp lệ / vượt policy (depth, cost) trước khi tốn CPU/DB — đây cũng là tầng đặt `graphql-depth-limit`, cost analysis; (2) bảo đảm response **tuân theo schema** (server chỉ trả field đã khai báo) → contract tĩnh được enforce; (3) tránh "tiến một nửa" execution rồi mới fail giữa chừng làm tốn resource và gây partial data khó reason.

**H3. Vì sao GraphQL có thể luôn trả HTTP 200 dù có lỗi, và hệ quả cho monitoring/alerting?**

- *Lý do*: GraphQL spec cho phép response `{ data, errors[] }` — lỗi từng field được biểu diễn trong `errors[]` (kèm `path`, `extensions.code`); HTTP status thường là **200** vì *transport* OK, *application* lỗi nằm trong body. Partial success hợp lệ: `data` có thể null từng nhánh.
- *Hệ quả monitoring*: alert kiểu `5xx rate` **im lặng** dù error rate 3% (ví dụ trong bài). Dashboard sai lệch: luôn xanh.
- *Sửa*: đếm lỗi theo `errors[].extensions.code` → metric `graphql_error_ratio`; alert trên ratio đó; trace theo `path` lỗi; client bắt buộc có convention xử lý `errors[]` (Apollo error link, `errorPolicy: 'all'`).

**H4. DataLoader giải quyết vấn đề gì, và cơ chế micro-batching hoạt động ra sao?**

- Giải quyết **N+1 query**: 20 products × (reviews + stock) mà resolver chạy tuần tự → 41 query DB.
- Cơ chế: mỗi `load(key)` đặt key vào **queue** và trả về Promise (chưa query ngay); trong **cùng 1 tick** của event loop (microtask), DataLoader gộp mọi key đang chờ thành **1 batch call** (`WHERE id = ANY(...)`) → resolve toàn bộ Promise. Cấu trúc: `Map<key, Promise>` + hàng đợi batch.
- Sau batching: 1 query products + 1 batch reviews + 1 batch stock = **3 query** thay vì 41. Lưu ý: batch window có thể gây **stale read** nếu có write xen giữa → cần `loader.clear(id)` / invalidate khi đọc-after-write.

**H5. Persisted query/APQ là gì, và vì sao vừa là optimization vừa là security control?**

- *APQ (Automatic Persisted Queries)*: client gửi **SHA-256 hash** của query trước (nếu cache miss mới gửi full text); server cache hash → query text. Có thể dùng `GET ?extensions.persistedQuery=...` thay vì POST body.
- *Optimization*: payload nhỏ hơn (hash ~100B vs query vài KB), query text không parse lại từ đầu, **GET được CDN cache** (lấy lại cache hit ratio bị mất vì POST).
- *Security*: chặn/giới hạn **query tùy ý** — với persisted operations **allowlist** (chỉ nhận query đã đăng ký), attacker không thể gửi deep/custom query → giảm query complexity attack. Lưu ý trong bài: APQ đơn thuần **không chặn** full-text query (chỉ cache), phải bật allowlist/GraphOS persisted operations để thực sự là control.

### Phần B — 3 phân tích tình huống

**S1. Payload 12KB chỉ dùng 4KB — thu thập bằng chứng gì? Điều gì chứng minh REST/GraphQL không phải nguyên nhân?**

- *Bằng chứng thu thập*:
  1. Đo `size_download`/`Content-Length` từng endpoint và từng GraphQL query profile (mobile, web, partner).
  2. Map field thực sự render trên UI mobile (network waterfall DevTools) → field nào không dùng.
  3. Breakdown bytes theo field (description 4KB, images, reviews…).
  4. Round-trips mỗi client (đếm request).
- *Chứng minh không phải do kiến trúc*: nếu **REST với DTO tối giản** (chỉ trả field mobile cần) cũng ~4KB → nguyên nhân là **DTO design / aggregation endpoint** (server trả full entity), không phải do REST. Tương tự, GraphQL cũng có thể over-fetch **ở resolver** (load entity đầy đủ dù query chỉ cần 2 field — "over-fetching trá hình"). Conclusion: over-fetching là vấn đề của **contract/DTO/resolver design**, không phải dấu hiệu tất yếu của REST; GraphQL chỉ *cho phép* client chọn field, không tự động chống resolver load thừa.

**S2. Alert im lặng 2 tuần dù error rate 3% — phát hiện & sửa monitoring?**

- *Phát hiện*: audit đối chiếu — đếm occurrences trong `errors[]` (log/metric) so với dashboard status code; nếu `errors[]` rate > 0 mà 5xx rate ≈ 0 → mismatch. Có thể replay 1 ngày log và grep `"errors"`.
- *Sửa*:
  1. Middleware/APOLLO plugin đếm `errors[].extensions.code` → metric `graphql_error_ratio`, per-code breakdown.
  2. Alert rule mới: `graphql_error_ratio > 1%` trong 5m → page.
  3. Trace `path` lỗi để biết field nào; log kèm `extensions.code`.
  4. Client-side: Apollo error link + `errorPolicy` để không bỏ qua `errors[]`; có thể set HTTP 400/500 cho lỗi validation/auth tùy convention team (không bắt buộc, nhưng alert phải đọc `errors[]` dù status 200).
  5. Bổ sung SLO dựa trên **business error rate**, không chỉ availability của HTTP layer.

**S3. Cache hit ratio 92% → 60% sau migrate GraphQL — nguyên nhân & phục hồi (có số mục tiêu)?**

- *Nguyên nhân có thể*:
  1. GraphQL mặc định **POST** → CDN không cache POST; mọi request unique-theo-body.
  2. Query text khác nhau mỗi client/ngày → cache key phân mảnh.
  3. Thiếu `Cache-Control`/`@cacheControl` → không có freshness policy.
  4. Cache stampede vào origin khi miss đồng loạt.
  5. Auth header trong key cache (private cache) nếu không tách.
- *Cách phục hồi*:
  1. Bật **APQ** + chuyển sang `GET ?extensions.persistedQuery=<hash>` → cache key ổn định.
  2. `@cacheControl(maxAge, scope)` theo field (public/private).
  3. Rate limit / request coalescing chống stampede.
  4. Persisted operations allowlist (query cố định).
- *Số mục tiêu (theo case study trong bài)*: hit ratio phục hồi **~89%** sau ~2 tuần (baseline 92%, sau migrate 60%). Mục tiêu vận hành: về lại ≥ 85–90% trong 2–4 tuần.

### Phần C — 2 bài thiết kế hệ thống

**D1. API layer e-commerce đa client (mobile, web, partner, admin): hybrid/BFF/federation nào? Kiến trúc + caching + error strategy.**

Khuyến nghị mẫu (đo bằng số từ Lab 1, pattern ShopFast):

- *Chọn*: **Hybrid** — REST + OpenAPI cho **partner/admin/public** (caching CDN, compliance, contract ổn định); **GraphQL** cho **mobile + web** (nhiều shape, nested, 1 round-trip); nếu web/ mobile tách team rõ → **BFF per client** thay GraphQL monolith.
- *Kiến trúc (mermaid sketch)*:
  - CDN → API Gateway (auth, rate limit) → { REST `/api/v1/*` (partner, admin), GraphQL `/graphql` (mobile, web) } → Product/Order services → DB.
  - Contract artifacts: OpenAPI (REST) + SDL schema registry (GraphQL).
- *Caching strategy*:
  - REST: `Cache-Control` + `ETag`/`If-None-Match`, CDN GET static product.
  - GraphQL: APQ + GET persisted query, `@cacheControl(maxAge)` per field, invalidation theo mutation (evict product key).
- *Error strategy*:
  - REST: status code chuẩn + `application/problem+json` (RFC 9457); 409 Conflict cho idempotency.
  - GraphQL: `{ data, errors[] }` + `extensions.code`; **alert trên `graphql_error_ratio`** (không chỉ 5xx); nullability đúng (`Stock!`); client `errorPolicy: 'all'` + error link.
  - Chốt: cả 2 phía đều có dashboard riêng; GraphQL không được để "tất cả xanh".

**D2. GraphQL gateway cho công ty có 15 microservices REST sẵn (không schema): federation, aggregator BFF, hay giữ REST + BFF? So sánh + lộ trình 6 tháng.**

- *Phân tích*:
  - **Federation**: cần schema cho từng subgraph — 15 service REST **chưa có** → phải viết/schema-first từng service hoặc wrap. Phù hợp nếu org đã có nhiều team ownership và budget cho Router + registry + CI.
  - **Aggregator BFF/GraphQL gateway (façade)**: viết **1 schema duy nhất** ở gateway, resolver gọi REST backend; nhanh ra giá trị, kiểm soát được cost; rủi ro: gateway thành **God-tier** khi 15 service đổi.
  - **Giữ REST + BFF**: an toàn nhất nếu frontend đã quen; mất lợi thế query đúng shape cho mobile.
- *Khuyến nghị mẫu*: giai đoạn đầu **Aggregator GraphQL BFF** (hoặc REST BFF nếu team nhỏ), **không** vội federation; song song viết OpenAPI cho 15 service (làm "contract source").
- *Lộ trình 6 tháng*:
  1. **T1**: inventory 15 service + OpenAPI; chọn 2–3 service read-heavy cho GraphQL façade; depth limit + APQ + cost từ ngày 1.
  2. **T2**: mobile chuyển sang façade; đo bytes/round-trips/DB queries; alert `errors[]`.
  3. **T3–T4**: tách subgraph theo bounded context khi team ownership rõ; introduce schema registry + CI compatibility check.
  4. **T5–T6**: quyết định federation thật (nếu ≥ 3 team cùng commit) hoặc giữ monolith gateway; migration expand-contract cho các contract cũ (nối lesson_13).
- *Trade-off*: aggregator = nhanh nhưng coupling vào gateway; federation = scale org nhưng operational cost cao (router, registry, debugging phân tán).

### Phần D — 1 bài tổng hợp

**T. ADR 1 trang cho startup fintech (mobile app + partner API) — dùng bảng PART 9, nêu reversal criteria.**

Khung đáp án mẫu:

```
# ADR-001: API architecture cho fintech
## Status: Proposed | Date: ... | Authors: ...
## Context
- Clients: mobile app (nested, payload-sensitive) + partner API (contract-stable, compliance).
- Đo được từ Lab 1: round-trips list+stock = 2 (REST), payload mobile 12KB→2KB (GQL), cache hit REST 92%.
- Fintech: idempotency-key, webhook signature, audit — PART 7 case 3.
## Options
| Option | Pros | Cons | Reversal criteria |
|--------|------|------|-------------------|
| REST all | caching free, tooling, compliance | mobile over/under-fetch | mobile payload > agreed budget 2 sprints liền |
| GraphQL all | 1 RTT, đúng shape | cache POST, governance, compliance friction | error_ratio/ p95 vượt SLO; partner yêu cầu OpenAPI |
| Hybrid (REST public + GraphQL internal) | 2 thế mạnh, migration dần | 2 contract đồng bộ | cost governance > 20% velocity; 2 contract drift > 1 sprint |
## Decision
Chọn **Hybrid**: REST cho partner (idempotency, OpenAPI, CDN), GraphQL cho mobile (DataLoader, depth/cost/APQ).
Evidence: payload partner 12KB→0.2KB nếu dùng GQL nhưng partner cần contract REST ổn định (case fintech).
## Consequences
- Positive: mobile payload nhỏ, partner compliance, migration được từng phần.
- Negative: phải đầu tư governance + alert trên errors[] + 2 contract (≈1 sprint đầu).
## Migration plan (3 phase)
1. Phase 1 (sprint 1–2): REST partner freeze + GraphQL internal cho mobile, depth limit + APQ.
2. Phase 2 (sprint 3–4): web lên GraphQL; dashboard graphql_error_ratio; cache GET/APQ.
3. Phase 3 (sprint 5–6): hợp nhất BFF/gateway; versioning nối lesson_13.
## When to reverse
- Nếu p95 GraphQL > p95 REST baseline 20% liên tục 2 tuần → ưu tiên REST cho endpoint đó.
- Nếu partner compliance đòi 100% OpenAPI + không nhận GraphQL → tách hoàn toàn public REST.
- Nếu error_ratio sau alerting > 1% không giảm sau 1 sprint → rollback phần chưa cần thiết về REST.
```

**Rubric chấm PART 12 (áp dụng cho cả 11 câu):**

| Điểm | Tiêu chí |
|------|----------|
| 2 (Đạt) | Đúng mechanism (không slogan), có ví dụ/điều kiện cụ thể, liên hệ được cache/error/versioning |
| 1 (Yếu) | Đúng hướng nhưng chung chung, thiếu bằng chứng hoặc nhầm mechanism |
| 0 (Sai) | Sai bản chất (vd: "GraphQL luôn nhanh hơn", "REST không cache được invalidation là miễn phí") |

- Câu hiểu biết: đạt khi trả lời đủ cả 2 vế (định nghĩa + hệ quả/liên hệ).
- Câu tình huống: đạt khi có **bằng chứng đo được** và cách sửa cụ thể (không chỉ "cần monitor tốt").
- Câu thiết kế: đạt khi có kiến trúc vẽ được, caching + error strategy riêng cho từng phía, trade-off trung thực.
- Tổng hợp ADR: **bắt buộc** có reversal criteria đo được.

---

## 2. Gợi ý / đáp án chi tiết các lab PART 10 + rubric

### Lab 1 — "Đo và chứng minh" (payload & round-trips)

**Time estimate:** 120–180 phút (xây 2 side ~60–90', benchmark ~30', phân tích ~30').

**Gợi ý / đáp án:**

1. **Endpoint & query tương đương** (cùng domain Product/Review/Stock, seed 100 products):
   - REST mobile detail: `GET /api/v1/products/{id}` (full DTO — baseline over-fetch).
   - REST web list: `GET /api/v1/products?category=audio` **+** `GET /api/v1/products/{id}/stock` → 2 RTT.
   - REST partner: dùng cùng detail endpoint (nhận thừa ~10KB) — hoặc endpoint summary nếu đã tối giản.
   - GraphQL mobile: `{ product(id:"123"){ name price reviews(first:5){rating author{name}} related(first:3){id name price} stock{available} } }`
   - GraphQL partner: `{ product(id:"123"){ price stock{available} } }` (~200 bytes).
   - GraphQL web list: `products(category:"first"){ edges{ node{ id name price } } }` — **không cần stock** nếu UI list không hiện; nếu cần thì 1 query có sẵn `stock`.

2. **Bảng số liệu kỳ vọng (baseline, không DataLoader — từ PART 7):**

   | Chỉ số | REST | GraphQL (DataLoader) |
   |--------|------|----------------------|
   | RTT detail | 1 | 1 |
   | RTT list + stock | 2 | 1 |
   | Payload mobile | ~12KB (dùng 4KB) | ~2KB |
   | Payload partner | ~12KB | ~0.2KB |
   | DB queries/detail | 2 | 4 (batched, ổn định) |
   | CDN cache hit | ~92% | ~60% → ~89% (sau APQ+GET) |

3. **Bật N+1 cố ý rồi sửa:**
   - *Cố ý*: resolver `reviews`/`stock` gọi `db.query` trực tiếp trong vòng lặp products → đếm = 1 + 20 + 20 = **41 query**.
   - *Sửa*: `DataLoader` per-request + `WHERE id = ANY($1)` → **3 query**.

4. **3 chỉ số bắt buộc ghi lại:** round-trips, bytes response (`size_download` / `Content-Length`), số query DB (`spring.jpa.show-sql=true` hoặc counter repository / `pg_stat_statements`).

5. **Test case (jest):** `loader.load` × 3 key trong 1 tick → `db.query` called **1** lần.

6. **Acceptance criteria:** bảng số liệu **chạy thật**, phân tích *tại sao* từng con số (không dán nhãn), giải thích được over/under-fetch bằng số đo.

7. **Extension:** bật APQ + GET persisted query → so cache hit ratio trước/sau (mục tiêu ≈ 89%).

**Rubric Lab 1:**

| Tiêu chí | Đạt | Không đạt |
|----------|-----|-----------|
| **Functional** | Cả 2 side chạy; 3 client profile có query/endpoint tương đương; benchmark chạy được; N+1 demo được rồi fix bằng DataLoader (test 1 call batch pass) | Thiếu 1 side; không có query tương đương; test batch fail |
| **Performance (đo lường)** | Bảng đủ 3 chỉ số × 3 profile; số liệu từ run thật (có log/trace); phát hiện waterfall 2 RTT & payload thừa bằng số | Đánh giá bằng cảm nhận; thiếu 1 trong 3 chỉ số |
| **Code quality** | Seed 100 products; resolver không query trong loop; script benchmark tái sử dụng được; ghi chú cách đo (curl -w, show-sql) | Code copy cứng, không có DataLoader, không giải thích kết quả |

---

### Lab 2 — "Harden GraphQL trước production" (query governance)

**Time estimate:** 90–150 phút (config ~45', attack test ~30', viết test ~30').

**Gợi ý / đáp án:**

1. **Lớp phòng thủ (theo starter code):**
   - ① `depthLimit(10)` → query lồng 15 cấp bị reject.
   - ② `createCostAnalysisRule({ maximumComplexity: 1000, defaultCost: 1, listFactor: (args) => args.first ?? 10 })` → `first: 100000` vượt budget.
   - ③ `introspection: process.env.NODE_ENV !== 'production'`.
   - ④ `persistedQueries: { ttl: 300 }` (APQ) + allowlist/persisted operations nếu muốn chặn query tùy ý.
   - ⑤ Rate limit theo cost: middleware — cost × token bucket (không limit theo request count).

2. **Mapping lỗi để test pass:** trong `formatError`, map depth/cost violation sang `extensions.code = 'QUERY_TOO_DEEP'` (hoặc `COST_EXCEEDED`).

3. **Kỳ vọng:**
   - Query depth 15 → 400/200 với `errors[0].extensions.code === 'QUERY_TOO_DEEP'`.
   - Query depth 5 legit → 200, không `errors`.
   - Introspection ở production → `errors` / disabled.

4. **Test cases (jest/supertest):** 2 test trong bài (reject depth 15, allow depth 5) + bổ sung: `first: 100000` → cost exceeded; introspection query ở NODE_ENV=production → bị chặn.

5. **Acceptance criteria:** 4 lớp hoạt động (depth, cost, introspection off, APQ) + có metric ghi nhận query cost.

6. **Extension:** Prometheus histogram `graphql_query_complexity`.

**Rubric Lab 2:**

| Tiêu chí | Đạt | Không đạt |
|----------|-----|-----------|
| **Functional** | Depth limit, cost analysis, introspection off, APQ bật; query tấn công bị reject với code rõ; legit query 200 | Thiếu ≥1 lớp; attack vẫn qua; legit query bị chặn nhầm |
| **Performance** | Không làm sập khi gửi deep query (timeout/reject nhanh); có metric cost/complexity | Không có bằng chứng reject nhanh; không có metric |
| **Code quality** | `validationRules` đúng thứ tự validate-before-resolve; error mapped sang `extensions.code`; test tự động hóa được 2+ case | Config dán vào nhưng không test; lỗi không có extensions.code |

---

### Lab 3 — "Chọn kiến trúc & migration path" (Staff-level ADR)

**Time estimate:** 60–120 phút (viết ADR ~60', sơ đồ + peer review ~30–60').

**Gợi ý / đáp án:**

1. **Điền ADR khung** (không đổi cấu trúc):
   - *Context*: chèn số từ Lab 1 (round-trips = 2 REST vs 1 GQL; payload mobile 12KB vs 2KB; cache hit 92% vs 60→89%).
   - *Options table*: REST / GraphQL / Hybrid (+ BFF nếu cần) — mỗi option có **Reversal criteria** đo được (vd: "p95 vượt 20% baseline 2 tuần", "error_ratio > 1% sau alerting").
   - *Decision*: khuyến nghị mẫu cho ShopFast = **Hybrid** (REST partner + GraphQL mobile/web), evidence trỏ về bảng Lab 1.
   - *Consequences*: positive (payload, RTT) / negative (governance ~1 sprint, 2 contract, monitoring `errors[]`).
   - *Migration 3 phase*: (1) REST partner giữ nguyên + GraphQL nội bộ mobile + depth/APQ; (2) web lên GraphQL + alert `graphql_error_ratio` + APQ/GET; (3) hợp nhất gateway/BFF, chuẩn bị versioning sang lesson_13.
   - *When to reverse*: điều kiện số cụ thể.

2. **Tasks khác:** sơ đồ Mermaid kiến trúc target; rủi ro + mitigation (cache miss, monitoring sai, team skill); contract artifacts (OpenAPI + SDL); nối versioning → lesson_13 (URI/header vs `@deprecated` additive).

3. **Peer review checklist:** coherence (mọi claim có số Lab 1), trade-off trung thực (có phần xấu), có reversal criteria.

**Rubric Lab 3:**

| Tiêu chí | Đạt | Không đạt |
|----------|-----|-----------|
| **Functional** | ADR đủ 6 phần (context/options/decision/consequences/migration/reversal); 3 phase rõ sprint; có sơ đồ | Thiếu phần; migration không phase; không có quyết định |
| **Performance (bằng chứng)** | Mọi claim chính kèm số đo từ Lab 1; reversal criteria đo được | Claim chung chung không số; reversal criteria mơ hồ ("nếu xấu thì đổi") |
| **Code quality (chất lượng viết)** | Bảng PART 9 làm khung; trade-off 2 chiều; artifacts contract rõ (OpenAPI/SDL); peer review pass checklist | Một chiều (chỉ pros); không nêu cost/operational |

---

## 3. Bảng ước lượng thời gian tổng hợp

| Hạng mục | Thời gian |
|----------|-----------|
| Đọc bài (PART 1–9, 11) | 40–60 phút |
| Lab 1 — đo & benchmark | 120–180 phút |
| Lab 2 — harden GraphQL | 90–150 phút |
| Lab 3 — ADR | 60–120 phút |
| PART 12 — 11 câu tự làm | 45–75 phút |
| Flashcards (PART 13) + checklist (PART 14) | 15–20 phút |
| **Tổng** | **~6–9 giờ** (bài ước tính 90–120' chỉ cho đọc + chạy code cơ bản, không gồm full 3 lab + assessment) |

---

## 4. Đáp án nhanh — Tự kiểm trong bài

### Checklist tự đánh giá (PART 14) — tiêu chí "đạt" mỗi mục

1. **Data flow cả 2 sơ đồ:** REST = route → middleware → controller → service → DTO → status; GraphQL = parse → AST → validate → plan → resolvers (DataLoader) → `{data, errors}`. → Vẽ được 2 sơ đồ là đạt.
2. **Lab 1 đọc hiểu 3 chỉ số:** round-trips (số request), bytes (`size_download`), DB queries (log). → Trả lời được "REST detail 1 RTT nhưng 12KB; GQL 1 RTT ~2KB; list REST 2 RTT vs GQL 1; DB 41→3 khi bật DataLoader" là đạt.
3. **≥5 failure modes mỗi bên kèm phát hiện + xử lý:**
   - *GraphQL (PART 8):* N+1; over-fetch trá hình trong resolver; CDN miss/POST cache; alert im lặng (`errors[]`); query depth/cost attack; partial failure bị bỏ qua; (+ concurrency stale batch, resource exhaustion fanout, batching attack).
   - *REST:* version sprawl; aggregation thành N+1 service; DTO không paginate → payload phình; (ôn lại lesson 11: mass assignment, verbose error, idempotency).
4. **ADR có số + reversal criteria:** như mẫu Phần D — đạt nếu mọi claim chính có số và "When to reverse" đo được.
5. **"Điều kiện nào đảo chiều REST↔GraphQL?":** — đáp án mẫu: (a) caching CDN là yêu cầu cứng & hit ratio không về được ≥ target → nghiêng REST; (b) nhiều client shape + mobile payload vượt budget → nghiêng GraphQL; (c) team không đầu tư được query governance/observability → BFF/REST thay GraphQL; (d) compliance/partner contract (OpenAPI, idempotency HTTP) → REST; (e) error_ratio/p95 không đạt SLO sau tối ưu → rollback endpoint đó về REST.

### Flashcards (PART 13) — đáp án nhanh (từ HTML)

| # | Q | A nhanh |
|---|---|---------|
| 1 | REST uniform interface mua được gì? | URI + HTTP verbs + self-descriptive messages → cacheability + evolvability (follow links) |
| 2 | Schema-first vs code-first? | SDL là contract trung tâm (codegen/đối chiếu từ schema); code-first sinh schema từ model code |
| 3 | Over/under-fetch? | Over: trả full entity (reviews/images) khi UI chỉ cần name/price; Under: list thiếu stock → gọi thêm endpoint (waterfall) |
| 4 | Tại sao GQL khó cache CDN như REST GET? | Mặc định POST body tùy ý → APQ + GET persisted query + `@cacheControl` field |
| 5 | Query depth attack + 2 biện pháp? | Lồng sâu làm CPU/DB exhaustion; `graphql-depth-limit` + cost analysis/budget theo fanout |
| 6 | Partial success client xử lý? | `errorPolicy: 'all'` + error link; không bỏ `errors[]`; nullability quyết định UI degrade |
| 7 | Federation vs monolith schema? | Nhiều team sở hữu subgraph; monolith bottleneck review/SPOF khi org lớn |
| 8 | Khi nào BFF tốt hơn cả 2? | Client cần data/latency rất khác; frontend muốn sở hữu contract; cô lập thay đổi |
| 9 | Idempotency key với GQL mutation? | Non-idempotent write qua network như REST POST; retry cần key (không charge/đặt 2 lần) |
| 10 | ETag/If-Match vs GraphQL? | Optimistic concurrency ở REST; GQL không có HTTP equivalent → version field / refetch-invalidate |

### Quick-check PART 2 (câu hỏi mở bài học)

- *Chọn gì cho 3 client + 2 kỹ sư?* — **Khuyến nghị mặc định theo bài:** đo trước (Lab 1); nếu partner cần caching/compliance → **hybrid** (REST public + GraphQL/BFF cho app). *Điều kiện đảo chiều:* yêu cầu cache CDN cứng, team không có bandwidth quản trị GraphQL, hay compliance → REST/BFF; nhiều shape nested + payload mobile là ưu tiên số 1 → GraphQL.
