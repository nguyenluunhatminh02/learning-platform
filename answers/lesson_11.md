# Answer Key — Lesson 11: RESTful API Design Principles and Best Practices

> **Bài học**: Stage 03 | API Design | Lesson 11
> **File gốc**: `lessons/stage-03/lesson_11.html`
> **Ngày tạo**: 2026-12-22

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### A. Hiểu biết (5 câu)

---

**Câu 1. Giải thích 6 constraints của REST và vai trò từng constraint đối với scalability/evolvability. Vì sao stateless giúp horizontal scale nhưng tăng bandwidth?**

**Đáp án:**

| # | Constraint | Vai trò |
|---|-----------|---------|
| 1 | **Client-Server** | Tách biệt UI và backend → evolve độc lập, deploy độc lập |
| 2 | **Stateless** | Mỗi request tự chứa đủ thông tin → server không giữ session → horizontal scale bất kỳ node nào. Trade-off: lặp lại token/context mỗi request → tăng bandwidth |
| 3 | **Cacheable** | Response tự khai báo cache/no-cache → giảm latency + load origin |
| 4 | **Uniform Interface** | Linh hồn REST: identification, representations, self-descriptive messages, HATEOAS |
| 5 | **Layered System** | Client không biết đang nói chuyện với origin/proxy/CDN → thêm tầng mà không sửa client |
| 6 | **Code on Demand** (optional) | Server gửi script cho client → flexibility nhưng rủi ro security |

**Stateless → horizontal scale**: Server không lưu session → request bất kỳ có thể xử lý trên bất kỳ node nào → auto-scale dễ. **Tăng bandwidth**: Mỗi request phải gửi lại auth token, context, headers → bytes thừa so với session-based.

**Điểm đạt**: Liệt kê đủ 6 constraints + giải thích được stateless trade-off.

---

**Câu 2. PUT khác PATCH thế nào? Với PATCH, tại sao response format (JSON Merge Patch vs JSON Patch RFC 6902) lại quan trọng?**

**Đáp án:**
- **PUT**: Full replace — client gửi toàn bộ resource, server ghi đè tất cả fields. Idempotent.
- **PATCH**: Partial update — client gửi chỉ những field cần thay đổi. Idempotent nếu patch operations idempotent.

**Response format quan trọng vì:**
- **JSON Merge Patch** (RFC 7396): Gửi object `{field: value}` — server merge. Dễ hiểu, idempotent với giá trị cuối.
- **JSON Patch** (RFC 6902): Gửi array ops `[{op: "replace", path: "/name", value: "X"}]` — server thực hiện từng operation. Mạnh hơn (add/remove/replace/copy), nhưng **không phải mọi operation đều idempotent** (op "add" lặp lại có thể tạo duplicate). Cần hiểu rõ semantics để tránh bug.

**Điểm đạt**: Phân biệt được full vs partial; giải thích được tại sao format ảnh hưởng idempotency.

---

**Câu 3. HATEOAS là gì — lợi ích, overhead, và scenario nào nên/không nên áp dụng?**

**Đáp án:**
- **Định nghĩa**: Hypermedia as the Engine of Application State — response chứa links (affordances) → client discover state machine, không hardcode URL.
- **Lợi ích**: Self-discoverable, evolvable server-side, client robust (không break khi server đổi routes), state machine rõ ràng.
- **Overhead**: Payload tăng ~30% (links cho mỗi item), client phức tạp hơn, learning curve cao.
- **Nên áp dụng**: Public API dài hạn, nhiều client không kiểm soát được, state machine phức tạp (order lifecycle).
- **Không nên**: Internal API với controlled clients, payload-sensitive (mobile low-bandwidth), team nhỏ không cần overhead.

**Điểm đạt**: Định nghĩa đúng + 2 scenario each side.

---

**Câu 4. Tại sao POST retry không an toàn còn PUT retry an toàn? Mô tả cách Idempotency-Key xử lý race condition giữa 2 request đồng thời.**

**Đáp án:**
- **POST retry → double-charge**: Mỗi POST tạo resource mới. Timeout → retry → 2 payments.
- **PUT retry → an toàn**: Mỗi PUT đưa resource về cùng state. Timeout → retry → state vẫn paid, 1 lần.

**Idempotency-Key xử lý race:**
1. Client gửi `Idempotency-Key: K1` (UUID).
2. Server dùng Redis `SET K1 IN_PROGRESS NX EX 86400` — atomic claim.
3. Request 1 claim được → chạy handler, lưu response 2xx.
4. Request 2 cùng key → `SET NX` fail → `GET K1`:
   - Nếu `IN_PROGRESS` → request 1 đang chạy → trả **409** (client retry sau).
   - Nếu đã có response → **replay** nguyên vẹn status + body, header `Idempotency-Replayed: true`.
5. Response lỗi (4xx/5xx) → **xóa key** → client được retry hợp lệ.
6. TTL 24h → memory bounded.

**Điểm đạt**: Giải thích được POST vs PUT + 3 states của key (claimed/IN_PROGRESS/expired).

---

**Câu 5. ETag hoạt động như thế nào trong conditional GET? Khi nào chọn strong vs weak ETag?**

**Đáp án:**
- Server sinh ETag (hash của body) → trả kèm response `200`.
- Client lưu ETag, gửi lại ở request sau qua header `If-None-Match`.
- Server so sánh: khớp → trả **304 Not Modified** (rỗng body) → tiết kiệm bandwidth. Không khớp → trả `200` + body mới.

**Strong vs Weak:**
- **Strong ETag** (`"abc123"`): Byte-identical — dùng khi response body cố định, không bị transform (gzip, encoding).
- **Weak ETag** (`W/"abc123"`): Semantic equivalent — dùng khi các node trả cùng nội dung nhưng bytes khác nhau (gzip/brotli khác nhau giữa CDN nodes).

**Điểm đạt**: Giải thích được flow conditional GET + phân biệt strong/weak.

---

### B. Phân tích tình huống (3 câu)

---

**Câu 6. Ride-sharing: driver location cập nhật mỗi 5 giây — thiết kế endpoint tối ưu latency/bandwidth. So sánh WebSocket/SSE vs REST polling, batch update, và `no-store` headers. Khi nào mỗi lựa chọn thắng?**

**Đáp án:**

| Approach |Ưu điểm | Nhược điểm | Khi nào thắng |
|----------|---------|------------|----------------|
| **REST polling** (`GET /drivers/:id/location`) | Đơn giản, dùng lại infrastructure | Latency cao (5s delay), wasted requests | Driver ít, infrastructure đơn giản |
| **WebSocket** | Real-time push, bidirectional, low latency | Connection management phức tạp, stateful server | Chat, collaborative editing, bidirectional |
| **SSE** (Server-Sent Events) | Server push, simpler than WS, auto-reconnect | One-direction (server→client), HTTP/1.1 connection limit | Live feeds, notifications, dashboard updates |
| **Batch update** (`PUT /drivers/locations` array) | Giảm round-trips, amortize overhead | Delay (batch window), partial failure handling | High-frequency updates, IoT, telemetry |
| **`no-store`** | Không cache stale data | Không benefit từ cache, tăng origin load | PII, payment, real-time data không cache được |

**Trade-off chính:**
- **Latency**: WS/SSE thắng (push) > batch (window delay) > polling (5s worst-case)
- **Bandwidth**: Batch thắng (amortized) > WS (persistent but low overhead) > polling (wasted requests)
- **Complexity**: Polling thắng (đơn giản) > SSE > WS > Batch

**Khuyến nghị**: Dùng **WebSocket** cho driver-app ↔ server (bidirectional: location update + ride request), **SSE** cho passenger dashboard (read-only stream), **`no-store`** cho mọi location data.

**Điểm đạt**: So sánh được ≥3 approaches + trade-off rõ ràng.

---

**Câu 7. Legacy migration: `GET /getUser?id=123` cần migrate sang RESTful (`GET /users/:id`) không break client — lập kế hoạch versioning + deprecation + monitoring cụ thể.**

**Đáp án:**

**Phase 1 — Dual endpoint (0-3 tháng):**
- Giữ `GET /getUser?id=123` → forward internal sang `GET /users/123`
- Thêm headers cho legacy endpoint:
  ```
  Deprecation: true
  Sunset: Sat, 06 Mar 2027 00:00:00 GMT
  Link: <https://api.example.com/docs/migration>; rel="successor-version"
  ```

**Phase 2 — Monitoring (trong suốt):**
- Metric: `requests_total{endpoint="/getUser"}` vs `{endpoint="/users/:id"}`
- Alert khi legacy traffic > 10% tổng traffic (significance testing)
- Dashboard per-client-version: client nào vẫn dùng legacy

**Phase 3 — Communication (trước sunset 1 tháng):**
- Email notification cho affected clients
- Migration guide: `GET /getUser?id=123` → `GET /users/123`
- Changelog + SDK update

**Phase 4 — Sunset:**
- Legacy endpoint trả **410 Gone** (không phải 404 — biết chắc không quay lại)
- Monitor spike 410 → nếu > threshold, rollback 1 tuần grace period
- Xóa code sau 30 ngày stable

**Timeline mẫu:**
- Tháng 0: Launch dual endpoint + monitoring
- Tháng 3: Evaluate usage, notify laggards
- Tháng 6: Sunset legacy (410 Gone)
- Tháng 7: Cleanup

**Điểm đạt**: Có phases cụ thể + headers đúng + monitoring metrics.

---

**Câu 8. API bị DDoS, rate limit hiện tại không đủ — thiết kế defense-in-depth nhiều lớp.**

**Đáp án:**

| Lớp | Công cụ | Chặn cái gì |
|-----|---------|-------------|
| **L1: CDN/WAF** | Cloudflare, AWS WAF, Akamai | Layer 3-4 DDoS (SYN flood, UDP amplification), known bot patterns, geo-blocking |
| **L2: API Gateway** | Kong, AWS API Gateway, Tyk | Per-key rate limit, per-IP limit, authentication, request validation |
| **L3: App-level** | Express middleware, Spring filter | Per-user logic rate limit, expensive endpoint protection (search, report), circuit breaker |
| **L4: Circuit Breaker** | opossum, Resilience4j | Cascading failure prevention — service chậm → fail fast thay vì timeout tích lũy |
| **L5: Database** | Connection pooling, read replica | Query-level protection, separate read/write paths |

**Flow request:**
```
Client → CDN (L1: block known bad IPs, serve cached) 
       → Gateway (L2: auth + per-key rate limit)
       → Load Balancer
       → App (L3: per-user rate limit + validate)
       → Circuit Breaker (L4: if upstream slow, fail fast)
       → DB (L5: pooled connections)
```

**Headers quan trọng:**
- `429 Too Many Requests` + `Retry-After` (cho client biết khi nào retry)
- `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`

**Điểm đạt**: ≥3 layers + giải thích mỗi lớp chặn gì + flow rõ ràng.

---

### C. Thiết kế hệ thống (2 câu)

---

**Câu 9. Multi-tenant SaaS API: authentication, authorization, data isolation, rate limit, admin surface. Lỗi nếu tenant_id thiếu trong middleware?**

**Đáp án:**

**Authentication:**
- OAuth 2.1 + JWT (access token + refresh token)
- JWT claims: `sub` (user_id), `tenant_id`, `role`, `permissions`, `exp`

**Authorization:**
- **RBAC**: Roles per tenant (admin, member, viewer)
- **Tenant context**: Extract `tenant_id` from JWT → inject vào request context
- Middleware: Verify JWT → extract claims → set `req.tenantId`, `req.userId`, `req.role`

**Data isolation:**
- Every DB query MUST filter by `tenant_id`: `WHERE tenant_id = ? AND id = ?`
- ORM-level: `TenantScope` plugin (Sequelize), `@TenantFilter` (TypeORM)
- **Never trust client-provided tenant_id** — always derive from JWT

**Rate limit per tenant:**
- Key: `tenant_id` (not just IP/user)
- Different tiers: free (100/min), pro (1000/min), enterprise (custom)
- Headers: `X-RateLimit-Limit` based on tenant plan

**Admin surface:**
- Separate domain or path prefix: `/admin/*` or `admin.example.com`
- Require MFA + IP whitelist
- Audit log mọi admin action

**LỖI NẾU TENANT_ID THIẾU TRONG MIDDLEWARE:**
1. **Data leakage**: Query `WHERE id = ?` (không filter tenant) → user tenant A thấy data tenant B → **critical security breach**
2. **Cross-tenant writes**: User A update/delete record của tenant B
3. **Rate limit bypass**: Không track per-tenant → attacker dùng 1 tenant làm ảnh hưởng tenants khác
4. **Cascading**: Tenant A overload → tenant B bị ảnh hưởng (không isolation)

**Điểm đạt**: Có auth flow + data isolation mechanism + ≥2 lỗi cụ thể.

---

**Câu 10. Distributed e-commerce 10 microservices: external API qua gateway, sync vs async, error format, tracing, circuit breaker, eventual consistency. Vẽ sơ đồ.**

**Đáp án:**

**Sơ đồ giao tiếp:**
```
                    ┌─────────────────────────────────────────┐
                    │           External API Gateway          │
                    │  (auth, rate limit, routing, CORS)      │
                    └─────────────────┬───────────────────────┘
                                      │
          ┌───────────────────────────┼───────────────────────────┐
          │                           │                           │
    ┌─────▼─────┐             ┌──────▼──────┐            ┌───────▼──────┐
    │   User    │             │   Order     │            │   Product    │
    │ Service   │             │  Service    │            │   Service    │
    └─────┬─────┘             └──────┬──────┘            └───────┬──────┘
          │                          │                           │
          │    ┌─────────────────────┼─────────────────────┐     │
          │    │                     │                     │     │
    ┌─────▼────▼──┐          ┌───────▼──────┐      ┌───────▼─────▼──┐
    │  Payment    │          │  Inventory   │      │   Shipping     │
    │  Service    │          │  Service     │      │   Service      │
    └─────┬───────┘          └──────┬───────┘      └───────┬────────┘
          │                         │                      │
          └─────────────┬───────────┴──────────┬───────────┘
                        │                      │
                ┌───────▼──────┐        ┌──────▼──────┐
                │ Notification │        │  Analytics  │
                │   Service    │        │   Service   │
                └──────────────┘        └─────────────┘
                        │                      │
                ┌───────▼──────────────────────▼───────┐
                │           Search Service             │
                │     (Elasticsearch / Meilisearch)    │
                └─────────────────────────────────────┘
```

**Sync vs Async:**

| Edge | Communication | Lý do |
|------|---------------|-------|
| Gateway → User/Auth | **Sync** (HTTP) | Cần auth trước khi xử lý |
| Order → Payment | **Sync** (HTTP + timeout) | User cần confirm ngay |
| Order → Inventory | **Async** (event: `order.created`) | Reserve stock eventual consistency |
| Order → Notification | **Async** (event: `order.confirmed`) | Fire-and-forget, user không chờ |
| Payment → Notification | **Async** (event: `payment.succeeded`) | Email/SMS không blocking |
| Search → Product | **Sync** (query) + **Async** (index update) | Read sync, write async |
| Analytics → mọi service | **Async** (event stream) | Aggregation, không affect main flow |

**Error format chuẩn:**
```json
{
  "type": "https://api.example.com/problems/order-not-found",
  "title": "Order Not Found",
  "status": 404,
  "detail": "No order with id ord_123",
  "instance": "/api/orders/ord_123",
  "request_id": "req_abc-123",
  "errors": []
}
```
Content-Type: `application/problem+json` (RFC 9457) — standardized cross-service.

**Distributed tracing:**
- W3C `traceparent` header: `00-<trace-id>-<span-id>-01`
- Propagate qua mọi hop (HTTP header, message queue metadata)
- Tools: Jaeger, Zipkin, AWS X-Ray
- Mỗi request có `X-Request-Id` → correlate logs

**Circuit breaker:**
- Pattern: Closed → Open (failure threshold) → Half-Open (test) → Closed
- Ví dụ: Inventory service chậm → Payment service fail fast (thay vì timeout 30s × 10 requests)
- Libraries: opossum (Node), Resilience4j (Java)

**Eventual consistency qua events:**
- `order.created` → Inventory.reserve (async, ack với retry)
- `payment.succeeded` → Notification.send, Analytics.track
- Event bus: Kafka, RabbitMQ, SNS/SAGA pattern
- Idempotent consumers: Event ID dedupe

**Điểm đạt**: Có sơ đồ + phân loại sync/async + error format + tracing + circuit breaker.

---

### D. Tổng hợp (1 câu)

---

**Câu 11. Thiết kế complete API cho social media platform (1M users, read:write = 100:1, global).**

**Đáp án:**

**Resource modeling:**
```
/users/:id           — User profile
/users/:id/posts     — User's posts
/posts/:id           — Single post
/posts/:id/comments  — Comments on post
/posts/:id/likes     — Likes on post
/feed                — Personalized timeline (read-heavy)
/search              — Search users/posts
/notifications       — User notifications
/media               — Media upload (presigned URL)
```

**Pagination strategy per use case:**

| Use case | Strategy | Lý do |
|----------|----------|-------|
| Feed / Timeline | **Cursor** (`?cursor=opaque&limit=20`) | Consistent, O(1), real-time insert/delete không skip/duplicate |
| Search results | **Offset** (`?page=3&limit=20`) | Random access, dataset snapshot ổn định |
| User followers | **Cursor** | Large dataset, order theo followed_at |
| Admin lists | **Offset** | Small dataset, admin cần jump to page |

**Caching:**
- **CDN**: Public profile, trending posts → `Cache-Control: public, max-age=300`
- **ETag**: Conditional GET cho profile, post detail → `304 Not Modified`
- **`no-store`**: User feed (personalized), notifications, messages
- **Redis**: Hot data cache (trending, user session)

**Rate limiting:**
- Per-user: `X-RateLimit-Limit: 100/min` (read), `10/min` (write)
- Per-app (API key): For third-party integrations
- Algorithm: Token bucket (cho phép burst có kiểm soát)
- Headers: `429` + `Retry-After`

**Real-time:**
- **WebSocket**: Chat, live notifications, typing indicators
- **SSE**: Live feed updates (server→client push)
- Fallback: Long polling nếu WS không hỗ trợ

**Media upload:**
- Client → Request presigned URL from API → Upload directly to S3/Cloudinary → Callback API với file metadata
- Benefits: Giảm load server, parallel upload, CDN integration

**Search:**
- `GET /search?q=...&type=user|post&limit=20`
- Backend: Elasticsearch / Meilisearch
- Async index update (event: `post.created` → index)

**Versioning:**
- URI: `/api/v1/`, `/api/v2/`
- Breaking change → v2 + `Sunset` header
- Additive change → không cần version

**Error handling:**
- RFC 9457 Problem Details (`application/problem+json`)
- `type`: URI machine-readable
- `request_id`: Correlate với logs

**Security:**
- HTTPS everywhere
- OAuth 2.1 + JWT
- Input validation (zod / class-validator)
- CORS restrict origin
- PII không log
- Rate limit per user + per IP

**Monitoring:**
- Metrics: Request rate, latency (p50/p95/p99), error rate (4xx/5xx)
- Distributed tracing (W3C traceparent)
- Alert: Error rate > 5%, latency p95 > 500ms

**Trade-off consistency/availability:**
- **Feed**: Eventual consistency (CDC, async replication) → high availability
- **Payment**: Strong consistency (synchronous, transactional) → low availability acceptable
- **Search**: Eventual consistency (index lag 1-2s) → high availability
- **User profile**: Strong consistency for updates, eventual for reads (cache invalidation)

**Trade-off HATEOAS/performance:**
- **Public API**: HATEOAS đầy đủ (self-discoverable, evolvable) → payload tăng ~30% nhưng DX tốt
- **Internal API**: Không HATEOAS (controlled clients, lightweight) → performance tốt hơn
- **Mobile API**: Partial HATEOAS (chỉ top-level links) → balance DX vs bandwidth

**Điểm đạt**: Có resource model + pagination strategy + caching + real-time + trade-off analysis.

---

## 2. Đáp án & Rubric cho các lab PART 10

### Lab 1 — Library Management REST API

**Thời gian ước tính: 90-120 phút**

**Giải thích chi tiết từng task:**

**Task 1: URI map**
```
GET    /api/books              — List books (filter, sort, cursor)
POST   /api/books              — Create book
GET    /api/books/:id          — Get single book
PUT    /api/books/:id          — Update book (full replace)
DELETE /api/books/:id          — Delete book
GET    /api/members/:id/borrowings — Member's borrowings
POST   /api/borrowings         — Create borrowing
POST   /api/borrowings/:id/return — Return book
```

**Task 2: Status codes**
- Create book: `201` + `Location: /api/books/xxx`
- Validation fail: `422` + `application/problem+json`
- Book not found: `404`
- Book already borrowed out: `409` (state conflict)
- Delete book while borrowed: `409`

**Task 3: Cursor pagination**
```typescript
// Cursor = opaque token (id của item cuối)
const afterIdx = cursor ? list.findIndex(o => o.id === cursor) : -1;
const page = list.slice(afterIdx + 1, afterIdx + 1 + limit);
res.json({
  data: page,
  page: {
    next_cursor: page.length === limit ? page[page.length-1].id : null,
    has_more: page.length === limit
  }
});
```

**Task 4: HATEOAS links**
```typescript
function buildBorrowingLinks(b: Borrowing) {
  const base = `/api/borrowings/${b.id}`;
  const links = { self: { href: base, method: "GET" } };
  if (b.status === "active") {
    links.return = { href: `${base}/return`, method: "POST" };
    links.renew = { href: `${base}/renew`, method: "POST" };
  }
  // status=returned → chỉ self
  return links;
}
```

**Task 5: Error handler RFC 9457**
```typescript
app.use((err, req, res, next) => {
  res.status(500).type("application/problem+json").json({
    type: "https://api.library/problems/internal-error",
    title: "Internal Server Error",
    status: 500,
    detail: "An unexpected error occurred.",
    instance: req.originalUrl,
    request_id: res.getHeader("X-Request-Id")
  });
});
```

**Task 6: OpenAPI 3.0**
```yaml
openapi: 3.0.0
info:
  title: Library API
  version: 1.0.0
paths:
  /api/books:
    get:
      summary: List books
      parameters:
        - name: author
          in: query
          schema: { type: string }
        - name: cursor
          in: query
          schema: { type: string }
      responses:
        '200':
          description: List of books
    post:
      summary: Create book
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/CreateBookRequest'
      responses:
        '201':
          description: Created
          headers:
            Location:
              schema: { type: string }
```

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional (40đ)** | | |
| URI map đúng conventions | 10 | Plural nouns, no verbs, proper nesting |
| Status codes đúng semantics | 10 | 201+Location, 409 vs 422, 404 |
| Cursor pagination hoạt động | 10 | next_cursor, has_more, consistent |
| Filtering/sorting hoạt động | 10 | ?author=, ?available=, ?sort= |
| **Performance (20đ)** | | |
| Response time < 100ms | 10 | For typical query |
| Pagination O(1) với cursor | 10 | Không O(n) scan |
| **Code quality (40đ)** | | |
| Error format RFC 9457 | 10 | application/problem+json, type/title/status |
| HATEOAS links đúng state | 10 | active → return/renew, returned → self |
| OpenAPI spec validate pass | 10 | swagger-cli hoặc Redocly |
| Code clean, typed, no any | 10 | TypeScript strict, no console.log |

**Tổng: 100đ** — Đạt ≥ 70đ.

---

### Lab 2 — Idempotent Payment API

**Thời gian ước tính: 60-90 phút**

**Giải thích chi tiết:**

**Task 1: Validate Idempotency-Key**
```typescript
const key = req.header("Idempotency-Key");
if (!key) {
  return res.status(400).type("application/problem+json").json({
    type: "https://api.payments/problems/missing-idempotency-key",
    title: "Idempotency-Key header is required",
    status: 400,
    detail: "POST /payments requires an Idempotency-Key header.",
    instance: req.originalUrl
  });
}
```

**Task 2: Atomic claim**
```typescript
const scopedKey = `idem:${req.method}:${req.path}:${key}`;
const claimed = await redis.set(scopedKey, "IN_PROGRESS", "EX", 86400, "NX");
// NX = only set if not exists (atomic)
```

**Task 3: Replay response**
```typescript
if (claimed === null) {
  const stored = await redis.get(scopedKey);
  if (stored === "IN_PROGRESS") {
    return res.status(409).json({ /* in progress */ });
  }
  const parsed = JSON.parse(stored);
  return res.status(parsed.status)
    .header("Idempotency-Replayed", "true")
    .json(parsed.body);
}
```

**Task 4: Intercept response**
```typescript
const originalJson = res.json.bind(res);
res.json = (body) => {
  if (res.statusCode >= 200 && res.statusCode < 300) {
    void redis.set(scopedKey, JSON.stringify({ status: res.statusCode, body }), "EX", 86400);
  } else {
    void redis.del(scopedKey); // lỗi → xóa key cho retry
  }
  return originalJson(body);
};
```

**Task 5: Test với Promise.all**
```typescript
const results = await Promise.all(
  Array.from({ length: 10 }, () =>
    fetch("http://localhost:3002/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "test-key-123"
      },
      body: JSON.stringify({ amount: 100000, currency: "VND", order_id: "ord_1" })
    })
  )
);
// Expected: Đúng 1 payment created, 9 cái replay/409
```

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional (50đ)** | | |
| Missing key → 400 | 10 | Problem Details format |
| Atomic SET NX hoạt động | 15 | Concurrent test pass |
| Replay nguyên vẹn status + body | 15 | Header Idempotency-Replayed: true |
| Error → xóa key, cho retry | 10 | Validation fail → retry được |
| **Performance (20đ)** | | |
| Overhead < 10ms | 10 | Redis RTT local |
| Memory bounded (TTL 24h) | 10 | Key hết hạn sau 24h |
| **Code quality (30đ)** | | |
| Race condition handling đúng | 10 | IN_PROGRESS → 409 |
| Code clean, async/await đúng | 10 | No callback hell |
| Test cases đầy đủ | 10 | ≥5 test cases |

**Tổng: 100đ** — Đạt ≥ 70đ.

---

### Lab 3 — API Versioning & Deprecation

**Thời gian ước tính: 45-60 phút**

**Giải thích chi tiết:**

**Task 1: Dual routes + presenter**
```typescript
// Domain model — KHÔNG đổi
type User = { id: string; first_name: string; last_name: string; email: string };

// Presenter v1: format cũ (gộp name)
function toV1(u: User) {
  return { id: u.id, name: `${u.first_name} ${u.last_name}`, email: u.email };
}

// Presenter v2: format mới
function toV2(u: User) {
  return { id: u.id, first_name: u.first_name, last_name: u.last_name, email: u.email };
}
```

**Task 2: Deprecation middleware**
```typescript
app.use("/v1", (req, res, next) => {
  res.setHeader("Deprecation", "true");
  res.setHeader("Sunset", "Sat, 06 Mar 2027 00:00:00 GMT");
  res.setHeader("Link", '<https://api.example.com/docs/migration>; rel="successor-version"');
  next();
});
```

**Task 3: Compare responses**
```bash
# v1: format cũ
curl http://localhost:3003/v1/users
# Response: { "data": [{ "id": "u1", "name": "An Nguyen", "email": "an@example.com" }] }
# Headers: Deprecation: true, Sunset: ...

# v2: format mới
curl http://localhost:3003/v2/users
# Response: { "data": [{ "id": "u1", "first_name": "An", "last_name": "Nguyen", "email": "an@example.com" }] }
```

**Task 4: MIGRATION.md**
```markdown
# API Migration Guide: v1 → v2

## Breaking Changes
- `user.name` → `user.first_name` + `user.last_name`

## Timeline
- 2026-12-22: v2 launched, v1 deprecated
- 2027-03-06: v1 sunset (410 Gone)

## Migration Steps
1. Update GET /v1/users → GET /v2/users
2. Replace `user.name` with `user.first_name + " " + user.last_name`
3. Update client code, test
4. Deploy to production

## Headers
v1 responses include:
- Deprecation: true
- Sunset: Sat, 06 Mar 2027 00:00:00 GMT
- Link: <migration-guide>; rel="successor-version"
```

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional (40đ)** | | |
| v1 intact (không break) | 15 | Format cũ vẫn hoạt động |
| v2 đúng format mới | 15 | first_name, last_name |
| Deprecation headers đúng | 10 | RFC 8594 compliant |
| **Performance (20đ)** | | |
| Response time < 50ms | 10 | Both versions |
| No extra overhead | 10 | Presenter chỉ transform khi cần |
| **Code quality (40đ)** | | |
| Presenter pattern clean | 10 | 1 domain, 2 presenters |
| Migration doc đầy đủ | 10 | Timeline, steps, headers |
| Middleware đúng | 10 | Headers cho mọi /v1 response |
| Code typed, no duplication | 10 | DRY |

**Tổng: 100đ** — Đạt ≥ 70đ.

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Thời gian | Độ khó | Ghi chú |
|-----|-----------|--------|---------|
| **Lab 1 — Library API** | **90-120 phút** | Trung bình-Cao | Nhiều endpoints, cần OpenAPI spec |
| **Lab 2 — Idempotent Payment** | **60-90 phút** | Trung bình | Focus vào race condition + Redis |
| **Lab 3 — Versioning** | **45-60 phút** | Dễ-Trung bình | Presenter pattern đơn giản |
| **Tổng PART 10** | **3.5-4.5 giờ** | — | Làm tuần tự, mỗi lab có test cases |

**Khuyến nghị:** Làm Lab 2 trước (idempotency là core concept), rồi Lab 1 (multi-resource), cuối cùng Lab 3 (versioning).

---

## 4. Đáp án nhanh cho các câu tự kiểm (PART 13 — Flashcards)

| # | Câu hỏi | Đáp án nhanh |
|---|---------|-------------|
| 1 | REST là gì? | Architectural style (Fielding 2000) với 6 constraints — không phải protocol, không phải "HTTP + JSON" |
| 2 | HTTP method nào safe, idempotent và cacheable? | GET (và HEAD) |
| 3 | HATEOAS viết tắt của gì? | Hypermedia as the Engine of Application State — response chứa links (affordances) |
| 4 | 409 vs 422 dùng khi nào? | 409 = xung đột với state hiện tại; 422 = body không hợp lệ semantic/validation |
| 5 | Idempotency-Key giải quyết vấn đề gì? | Chống duplicate POST (double-charge); server SET NX + replay response đã lưu |
| 6 | Cursor khác offset pagination thế nào? | Cursor = pointer ổn định, O(1), consistent, không random access; offset = skip, O(n), dễ miss/duplicate |
| 7 | ETag + If-None-Match dùng để làm gì? | Conditional GET — server trả 304 Not Modified nếu resource không đổi |
| 8 | Rate limit response nên kèm header gì? | 429 + Retry-After + X-RateLimit-Limit/Remaining/Reset |

---

## Checklist tự đánh giá (PART 14)

- [ ] Giải thích được 6 REST constraints và lý do từng cái
- [ ] Model URI + chọn method + status code đúng cho domain mới (plural, no verbs, 201+Location, 409/422)
- [ ] Phân biệt offset/cursor, khi nào cần idempotency, khi nào cần version
- [ ] Viết được Problem Details error format nhất quán
- [ ] Implement được ETag caching (304) và rate limit headers (429 + Retry-After)
- [ ] Tạo được OpenAPI spec cho API mình thiết kế
- [ ] Kể được ≥3 failure scenario và cách phát hiện/xử lý

---

**Điểm tổng kết:**
- PART 12 (11 câu): Tự chấm theo rubric mỗi câu → tổng /100
- PART 10 (3 labs): Làm xong tự chấm theo rubric → tổng /300
- **Đạt ≥ 70% tổng** = Hoàn thành bài học

---

*Answer key tạo bởi Claude Code — Lesson 11, Stage 03 API Design.*
