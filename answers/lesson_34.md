# Answer Key — Lesson 34: Authorization — RBAC, ABAC, ReBAC

> Nguồn: `lessons/stage-05/lesson_34.html` (Stage 5 · Module Security · Lesson 34).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt PEP, PDP, PIP trong kiến trúc ABAC và chỉ ra mỗi component nằm ở đâu trong 1 request HTTP.**

- **PEP (Policy Enforcement Point)**: điểm chặn request — middleware / interceptor / `@PreAuthorize` annotation. Nằm ở **Controller layer** hoặc **HTTP middleware**, ngay sau khi extract principal. PEP không tự quyết — nó *hỏi* PDP rồi *áp* quyết định (trả 200/403/404). Ví dụ: `authenticateJWT` → `requirePermission("order:read")` là PEP.
- **PDP (Policy Decision Point)**: bộ não — nhận `(subject, action, resource, context)` và trả `{ALLOW | DENY, reason}`. Nằm ở **service riêng** (OpenFGA/OPA/SpiceDB) hoặc **in-process engine** (như `authz-demo.ts`). PDP không chạm business logic — nó chỉ tra policy.
- **PIP (Policy Information Point)**: cung cấp attributes mà policy cần (tenant, clearance, time, owner). Nằm ở **DB / cache / IdP** — PDP gọi PIP để lấy attributes trước khi evaluate. Ví dụ: fetch `order.tenantId` từ DB, `env.time` từ request.
- **Bonus — PAP (Policy Administration Point)**: nơi policy được quản trị/upload (GitOps, admin console). Không nằm trong request path.
- **Vị trí trong HTTP lifecycle**: `route match → extract principal (authn) → PEP intercept → PDP decide (PIP fetch attrs) → decision + audit log → response`. PEP là middleware, PDP là service, PIP là DB/cache.

**Câu 2 — Trong RBAC, role hierarchy mang lại gì và session role (đăng nhập chỉ active 1 role) khác static role như thế nào?**

- **Role hierarchy**: cho phép `admin` kế thừa permissions của `ops` mà không cần duplicate. Đây là transitive closure trên `RH` (role hierarchy relation). Ví dụ: `admin > ops > customer` — khi gán `admin`, user tự động có `txn:refund` (của ops). **Lợi ích**: (1) giảm role sprawl, (2) enforce nguyên tắc least-privilege cấp role, (3) update permission 1 lần áp dụng cho cả subtree.
- **Session role vs static role**:
  - **Static role**: user có toàn bộ role mọi lúc — gán `admin` là admin cả ngày, cả đêm, cả khi idle. Đơn giản nhưng rủi ro: bị hack = mất hết quyền.
  - **Session role**: user chỉ *activate* 1 subset role khi đăng nhập. Ví dụ: admin login sáng, chỉ active `customer`; muốn thao tác admin → re-authenticate với step-up (MFA) rồi mới activate `admin`. **Lợi ích**: reduce attack surface, enforce just-in-time privilege.
  - **Trade-off**: session role phức tạp hơn (phải track active set), nhưng security posture tốt hơn cho critical actions.

**Câu 3 — Zanzibar dùng tuple `subject#relation@object` — giải thích userset rewrite rule và cách nó biểu diễn `editor ⊂ viewer`.**

- **Tuple**: `subject#relation@object` — ví dụ `user:alice#viewer@document:readme`. Relation có thể là:
  - **Direct**: alice là viewer trực tiếp.
  - **Userset**: relation trỏ tới 1 group — `document:readme#viewer@group:eng` nghĩa là "ai là member của group:eng thì là viewer".
- **Userset rewrite rule**: khi check `(alice, viewer, document)`, thay vì chỉ tìm tuple trực tiếp, DFS mở rộng:
  1. Tìm tuple `document#viewer@X` — nếu X = `user:alice` → ALLOW.
  2. Nếu X = `group:eng` → check `alice ∈ group:eng#member` (tuple `group:eng#member@user:alice`) → ALLOW.
  3. Nếu document có `parent@folder` → check `(alice, viewer, folder)` đệ quy.
- **`editor ⊂ viewer`**: express bằng rewrite rule — mọi relation `editor` tự động imply `viewer`. Cụ thể:
  ```
  relation viewer {
    // direct viewer + anyone with editor
    union { direct viewer, direct editor }
  }
  ```
  Khi check `(alice, viewer, doc)`, nếu có tuple `doc#editor@alice` → editor implies viewer → ALLOW. Đây là cách OpenFGA/Zanzibar biểu diễn permission inheritance.

**Câu 4 — Tại sao deny-overrides là combiner phổ biến nhất cho ABAC? Cho 1 tình huống permit-override gây hậu quả.**

- **Deny-overrides**: nếu BẤT KỲ policy nào applicable trả DENY → kết quả DENY. PERMIT chỉ khi không có DENY nào. Nguyên tắc: **deny is the strongest signal**.
- **Lý do phổ biến**: (1) align với security principle "fail-safe", (2) dễ audit — 1 deny policy chặn mọi permit khác, (3) tránh conflict giữa nhiều policy — không cần resolve priority.
- **Hậu quả permit-override**:
  - **Tình huống**: có 2 policy: P1 = `permit read if amount ≤ 1000`, P2 = `deny read if role = auditor`. Với `amount = 100`, `role = auditor`:
    - **Deny-overrides**: P2 DENY → **DENY** (đúng — auditor không được refund dù amount nhỏ).
    - **Permit-override**: P1 PERMIT (amount 100 ≤ 1000) → **PERMIT** (sai — auditor vẫn refund được).
  - **Hậu quả thực tế**: auditor (role chỉ read-only) bypass được restriction do có permit policy match. Đây chính là failure mode "missing deny" trong PART 8 — permit-override amplify nó.

**Câu 5 — Tại sao trả 403 khác 404 về mặt security? Khi nào nên trả cái nào?**

- **403 Forbidden**: nói "resource tồn tại nhưng bạn không có quyền". **Rủi ro**: attacker dùng 403/404 ratio để **dò id** — id nào trả 403 = tồn tại, id nào trả 404 = không tồn tại. Đây là **existence oracle** (PART 8 lỗi #1 — BOLA).
- **404 Not Found**: nói "resource không tồn tại" — gộp cả "không tồn tại" và "không được phép" vào cùng response. Attacker không phân biệt được → không dò được id.
- **Khi nào trả cái nào**:
  - **404**: khi user **không được phép đọc** resource (không phải owner, cross-tenant, thiếu permission). Đây là default cho most read/write endpoints.
  - **403**: khi resource **công khai** (public) nhưng user thiếu permission cho action cụ thể (ví dụ: public document nhưng user muốn edit → 403 vì tồn tại nhưng thiếu quyền edit). Hoặc khi authn OK nhưng authz fail trên **resource đã biết là tồn tại** (admin console, internal API).
  - **401**: khi chưa authenticate (thiếu/invalid token).
- **Rule of thumb**: nếu user **không biết** resource có tồn tại hay không → 404. Nếu user **đã biết** (public/shared) nhưng thiếu permission → 403.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Service mất kết nối tới policy store (PDP down) trong 2 phút — fail-open hay fail-closed? Lập luận cho read vs write path riêng.**

- **Fail-closed** (recommended cho most cases): PDP không trả lời được → DENY tất cả. **An toàn hơn** — không có decision = không có access. Trade-off: downtime (user bị chặn trong 2 phút).
- **Fail-open**: PDP down → cho qua tất cả. **Rủi ro**: attacker exploit đúng lúc PDP down → bypass authorization hoàn toàn. Đây là critical vulnerability.
- **Read vs write path riêng biệt**:
  - **Write path (create/update/delete)**: **BẮT BUỘC fail-closed**. Nếu PDP down, không cho ghi. Lý do: write có side effect không thể undo (charge, delete data). Fail-open cho write = data corruption, financial loss. Ví dụ: refund fail-open = attacker refund bất kỳ amount nào.
  - **Read path**: có thể **degraded** — dùng cached decision cũ (TTL ngắn, ví dụ 30s) thay vì deny. Lý do: read không phá vỡ integrity, chỉ leak data. Nếu cache cũ vẫn valid → user không bị chặn. Nếu cache expired → fail-closed.
  - **Chiến lược**: `write: fail-closed` + `read: fail-closed (hoặc cache TTL ≤ 30s)`. Nếu data cực nhạy cảm (medical, financial) → read cũng fail-closed.
- **Mitigation 2 phút downtime**: (1) cache decision cho hot user/resource trước, (2) multi-region PDP replication, (3) sidecar PDP (local cache fallback), (4) circuit breaker → degraded mode.

**Câu 7 — Log cho thấy 3.000 request DENY trong 1 giây với cùng policy version — chẩn đoán 3 nguyên nhân có thể và cách verify từng nguyên nhân.**

- **Nguyên nhân 1: Tenant mismatch (cross-tenant)**
  - **Cơ chế**: request từ tenant B nhưng resource thuộc tenant A → `subject.tenant !== resource.tenant` → DENY "cross-tenant access".
  - **Verify**: query log `WHERE reason LIKE '%cross-tenant%'` — nếu majority match → đây là root cause. Kiểm tra: có migration/bug nào đổi tenant_id không? Có CDN/gateway routing request sai không?
  - **Action**: kiểm tra tenant isolation test suite; audit `WHERE tenant_id` trong mọi query.

- **Nguyên nhân 2: Revocation propagation lag**
  - **Cơ chế**: user bị revoke role/permission (admin tắt) nhưng cache/session vẫn chưa update → check fail với reason "lacks permission" (hoặc stale cache trả DENY mới).
  - **Verify**: cross-reference với admin action log — có revocation trong 1 phút trước spike không? Kiểm tra cache TTL: `revocation propagation lag = time_of_last_action - time_of_first_deny`.
  - **Action**: giảm cache TTL cho permission; implement revocation push (WebSocket/Fanout) thay vì polling.

- **Nguyên nhân 3: Policy injection / encoding bypass attempt**
  - **Cơ chế**: attacker gửi payload `role=admin%00`, Unicode normalization, path traversal đổi id → policy validator reject → DENY.
  - **Verify**: search request log cho payload lạ (`%00`, `../`, unusual Unicode). Nếu match → đây là attack, không phải bug.
  - **Action**: canonicalize id & role trước khi check (PART 8 lỗi #5); WAF rule cho common payloads.

- **Verification matrix**:

  | Nguyên nhân | Signal | Verify method | Fix |
  |---|---|---|---|
  | Cross-tenant | Reason = "cross-tenant" | Check tenant_id consistency | Fix tenant filter |
  | Revocation lag | Reason = "lacks permission" | Correlate with admin log | Reduce TTL, push revocation |
  | Policy injection | Payload lạ in request | Search %00, ../, Unicode | Canonicalize + validate |

**Câu 8 — Đội product muốn "user tự chia sẻ file bằng link cho bất kỳ ai trong company" — mô hình nào phù hợp? Giải thích tuple/policy bạn sẽ viết.**

- **Mô hình phù hợp: ReBAC** (hoặc hybrid RBAC+ReBAC cho layer công ty).
  - **Lý do**: "share file với individual" không diễn đạt được bằng role (role sprawl — PART 7 Case 2). "Share link cho anyone trong company" cần relationship-based: `file → link → anyone@company`. ReBAC expressive nhất cho sharing semantics.
  - **RBAC không đủ**: role `link-shareable` = role sprawl, không audit được ai share link nào.
  - **ABAC không đủ**: attribute-based rule "if file.shared = true" không track được *ai* được share, *khi nào* revoke.
- **Tuple design (OpenFGA-style)**:
  ```
  // File được tạo bởi alice
  document:123#owner@user:alice
  
  // Alice share link: "viewer cho anyone trong company A"
  document:123#viewer@company:A  // company:A là userset chứa mọi user trong tenant A
  
  // Hoặc share individual:
  document:123#viewer@user:bob
  
  // Share với group:
  document:123#viewer@group:marketing
  ```
- **Rewrite rules**:
  ```
  relation viewer {
    // direct viewer, editor, owner
    union {
      direct viewer
      direct editor
      direct owner
      // anyone in company that has access to document's parent folder
      computed usersets from parent folder
    }
  }
  
  relation editor {
    union { direct editor, direct owner }
  }
  ```
- **"Anyone trong company"**: thay vì tạo tuple cho từng user, tạo tuple `document:123#viewer@company:A` — userset expansion sẽ resolve mọi member của company A. Khi user mới join → tự động được viewer.
- **Revoke**: delete tuple `document:123#viewer@company:A` → mọi access qua link bị thu hồi (trừ direct grants).
- **Security consideration**: link sharing phải có **expiry** (ABAC condition `env.time < link.expires_at`) và **audit log** ai revoke, ai share.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế authorization cho SaaS multi-tenant có 3 feature: (a) role nội bộ, (b) điều kiện theo số tiền/thời gian, (c) chia sẻ document theo nhóm — vẽ kiến trúc PEP/PDP, chọn mô hình cho từng phần, nêu consistency requirement cho revocation.**

**Kiến trúc PEP/PDP:**

```mermaid
flowchart LR
  Client --> GW[API Gateway]
  GW --> S[Service A / B / C]
  S --> PEP[PEP Middleware]
  PEP --> PDP{PDP - Authorization Service}
  
  subgraph "Model Selection"
    PDP --> RBAC[RBAC Engine<br/>Role + Hierarchy]
    PDP --> ABAC[ABAC Engine<br/>Policy Tree]
    PDP --> ReBAC[ReBAC Engine<br/>Tuple Store + DFS]
  end
  
  RBAC --> Store[(RBAC Store<br/>Roles, Permissions)]
  ABAC --> PIP[PIP<br/>DB / Cache / IdP]
  ReBAC --> Tuple[(Tuple Store<br/>OpenFGA / SpiceDB)]
  
  PDP --> Audit[Audit Log<br/>decision_id, subject, reason]
  PDP -->|ALLOW| S
  PDP -->|DENY| E404[404 / 403]
```

**Mô hình cho từng feature:**

| Feature | Mô hình | Lý do | Implementation |
|---|---|---|---|
| **(a) Role nội bộ** | **RBAC** | Roles ổn định (admin, ops, customer), audit đơn giản, O(roles) lookup | `Map<role, Set<permission>>` + hierarchy precompute |
| **(b) Số tiền / thời gian** | **ABAC** | Conditions context-dependent (amount ≤ limit, time ∈ working hours) | Policy tree với deny-overrides, operators (eq, lte, between, timeWindow) |
| **(c) Chia sẻ document theo nhóm** | **ReBAC** | Sharing per-object (file → group), không gom theo role | Tuple store: `doc#viewer@group:eng`, DFS với userset rewrite |

**Pipeline (any-DENY → deny):**

```
authorizeHybrid(req):
  1. RBAC: checkRbac(user, permission)    // role có permission không?
  2. ABAC: evaluateAbac(req)              // amount ≤ limit, time ∈ hours?
  3. ReBAC: checkRebac(user, "editor", contract)  // có relationship không?
  
  // Deny-overrides xuyên lớp: bất kỳ DENY nào → DENY
  if any step DENY → return DENY
  return ALLOW
```

**Consistency requirement cho revocation:**

| Yêu cầu | Mức | Lý do | Implementation |
|---|---|---|---|
| **Role revoke** | **Strong** (≤ 1s propagation) | Admin tắt quyền → user phải mất quyền ngay | Push notification qua Redis pub/sub; cache TTL ≤ 5s |
| **ABAC attribute change** | **Eventual** (≤ 30s) | Thay đổi limit cần confirm, không real-time critical | DB change → event → cache invalidation |
| **ReBAC tuple delete** | **Strong** (linearizable) | Share revoke phải effective ngay | Zanzibar-style revision check; read-your-own-write |
| **Session role deactivation** | **Strong** (≤ 1s) | Step-up auth → immediate | Session-bound token; short-lived JWT (5 min) |

**Audit requirement** (PCI-DSS/SOX/AI Act):
```
decision_id: uuid
subject: user_id
action: read|write|refund|...
resource: resource_type:resource_id
policy_version: v12
reason: "RBAC: role ops has txn:refund | ABAC: amount 500 ≤ limit 1000"
timestamp: ISO8601
result: ALLOW|DENY
```

**Câu 10 — Thiết kế hệ thống check 50.000 check/giây với p99 < 10ms cho graph 100M tuples — chọn storage, cache strategy, precompute gì, cách xử lý revoke.**

**Storage:**

| Component | Technology | Lý do |
|---|---|---|
| **Tuple store** | **CockroachDB / YugabyteDB** (distributed SQL) hoặc **FoundationDB** | 100M tuples cần sharding; strong consistency cho revocation |
| **Alternative** | **OpenFGA** (built on Postgres/CockroachDB) hoặc **SpiceDB** (built on CockroachDB) | Zanzibar-inspired, sẵn-sàng cho production |
| **Hot tuple cache** | **Redis Cluster** (10+ nodes) | p99 < 10ms yêu cầu cache hit cho hot path |
| **Audit log** | **ClickHouse / BigQuery** | Append-only, analytics, compliance |

**Cache strategy:**

```
L1: In-process LRU cache (per-service)
    - Size: 10k tuples per service
    - TTL: 30s (cho hot subject-relation-object)
    - Hit rate target: > 70%
    
L2: Redis Cluster (shared)
    - Size: 10M hot tuples
    - TTL: 60s
    - Hit rate target: > 90%
    - Pattern: `check:{subject}|{relation}|{object}` → boolean
    
L3: Tuple store (CockroachDB)
    - Full 100M tuples
    - Latency: 1-5ms per query
    - Fallback khi cache miss
```

**Precompute:**

1. **Materialized userset closure**: precompute `group:eng → set of user_ids` cho group membership. Invalidate khi group thay đổi.
2. **Computed usersets** (Zanzibar): thay vì resolve `folder → document` mỗi lần, materialize `folder:7 → set of documents` khi có write.
3. **Effective permission set**: precompute `user → set of (relation, object)` cho user active (session-bound). Invalidate khi revoke.
4. **Hot path cache**: top 10% tuples (theo access frequency) → Redis. Monitor access pattern để update.

**Revoke handling:**

```
Revoke flow:
1. User bị revoke (tuple delete / role change)
2. Transaction commit → tuple store ghi revision
3. Publish event: {action: "revoke", subject, relation, object, revision}
4. PDP instances subscribe → invalidate L1/L2 cache
5. Next check → cache miss → query tuple store → DENY

Consistency: Zanzibar-style
- Every tuple has global revision (Lamport timestamp)
- Check: if revision > cached_revision → re-query (no stale read)
- Shadow reads: background verification đọc từ primary, so sánh với cache
```

**Latency budget (p99 < 10ms):**

```
L1 cache hit:     < 1ms  (70% traffic)
L2 cache hit:     2-3ms  (20% traffic)
L3 store query:   5-8ms  (10% traffic)
------------------------------------
Weighted p99:     < 6ms  ✓
```

**Capacity planning:**
- 50k check/s × 10% cache miss = 5k store query/s
- CockroachDB: 1 node xử lý ~10k QPS (with indexing)
- → 2-3 nodes cho tuple store (ha, không bottleneck)
- Redis Cluster: 50k check/s × 70% hit = 35k hit/s → 6-8 nodes Redis (10k ops/s mỗi node)

**Cost estimate:**
- CockroachDB (3 nodes, 8 vCPU): ~$1,500/tháng
- Redis Cluster (8 nodes, 4 vCPU): ~$800/tháng
- OpenFGA/SpiceDB managed: ~$2,000/tháng
- **Total: ~$3,500-4,000/tháng** cho 100M tuples + 50k check/s

**Risk & mitigation:**
- **Cache stampede**: 10k requests cùng 1 tuple khi cache expire → dùng single-flight pattern (chỉ 1 request query store, còn lại chờ).
- **Graph traversal explosion**: depth limit 10 + cycle detection (path-local visited set).
- **Hot partition**: 1 group có 100k members → sharding theo relation type; dùng materialized closure thay vì live traversal.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Fix BOLA trong e-commerce API (TypeScript/Express)

**Problem statement:** `GET/DELETE /orders/:id` chỉ validate JWT; attacker sửa id → đọc/ghi resource của user khác (BOLA — OWASP API1:2023).

**Starter code đã cho:** `lab1-starter.ts` với fake auth middleware, orders array, audit log.

**Gợi ý đáp án:**

1. **Viết `requirePermission(permission)` middleware (PEP)**:
   ```typescript
   function requirePermission(permission: string) {
     return (req: any, res: any, next: any) => {
       // Sau authenticateJWT, req.principal đã có
       const principal = req.principal;
       if (!principal) return res.status(401).json({ error: "unauthorized" });
       
       // Resolve resource TRƯỚC check (PART 8 lỗi #1)
       const order = orders.find(o => o.id === req.params.id);
       if (!order) return res.status(404).json({ error: "not found" });
       
       // Tenant check (PART 8 lỗi #7)
       if (order.tenantId !== principal.tenant) {
         logAudit(principal, permission, order, "DENY", "cross-tenant");
         return res.status(404).json({ error: "not found" }); // 404, không 403
       }
       
       // Ownership/role check
       const isOwner = order.ownerId === principal.sub;
       const isAdmin = principal.roles.includes("admin");
       const hasPermission = isAdmin || (isOwner && permission === "order:read");
       
       if (!hasPermission) {
         logAudit(principal, permission, order, "DENY", "not authorized");
         return res.status(404).json({ error: "not found" }); // 404, không 403
       }
       
       logAudit(principal, permission, order, "ALLOW", "authorized");
       next(); // pass → route handler
     };
   }
   ```

2. **Sửa 2 route**:
   ```typescript
   app.get("/api/orders/:id", authenticateJWT, requirePermission("order:read"), (req, res) => {
     const order = orders.find(o => o.id === req.params.id);
     // Đã qua requirePermission → order tồn tại + authorized
     res.json(order);
   });
   
   app.delete("/api/orders/:id", authenticateJWT, requirePermission("order:cancel"), (req, res) => {
     const idx = orders.findIndex(o => o.id === req.params.id);
     // Đã qua requirePermission → order tồn tại + authorized
     orders.splice(idx, 1);
     res.status(204).end();
   });
   ```

3. **5 test cases phải pass**:
   ```typescript
   it("owner OK: alice đọc order 42", async () => {
     const r = await request(app).get("/api/orders/42")
       .set("Authorization", "Bearer tok-alice");
     expect(r.status).toBe(200);
   });
   
   it("cùng tenant non-owner → 404 (không 403)", async () => {
     const r = await request(app).get("/api/orders/43")
       .set("Authorization", "Bearer tok-alice");
     expect(r.status).toBe(404);
   });
   
   it("cross-tenant → 404", async () => {
     const r = await request(app).get("/api/orders/99")
       .set("Authorization", "Bearer tok-alice");
     expect(r.status).toBe(404);
   });
   
   it("admin role OK đọc order 43", async () => {
     const r = await request(app).get("/api/orders/43")
       .set("Authorization", "Bearer tok-admin");
     expect(r.status).toBe(200);
   });
   
   it("thiếu claim/token → 401", async () => {
     const r = await request(app).get("/api/orders/42");
     expect(r.status).toBe(401);
   });
   ```

**Expected output:** 5/5 test pass.

**Rubric chấm (3 tiêu chí):**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | 5/5 test pass; không route nào truy cập resource mà thiếu `authorize()`; trả 404 (không 403) cho unauthorized. | Thêm DELETE permission `order:cancel` + hierarchy (`admin > ops > customer`); test admin có thể delete, customer không. |
| **Performance** | Resolve resource 1 lần (không query DB nhiều lần); audit log ghi async (không block response). | Cache decision cho hot resource (TTL 30s); metrics: authorization latency p99 < 5ms. |
| **Code quality** | Tách `requirePermission` thành middleware tái sử dụng; audit log có `decision_id, subject, action, resource, reason`. | Abstract thành `authorize(subject, action, resource)` interface; unit test cho từng rule (tenant, ownership, role). |

**Extension:** Thêm `order:cancel` permission + role hierarchy `admin > ops > customer`. Viết test: ops có thể cancel, customer không, admin cả hai.

**Thời gian ước lượng:** 30–40 phút (đọc starter 5', viết middleware 15', sửa route 5', viết + chạy test 15').

---

### Lab 2 — ABAC Policy Engine cho giao dịch ngân hàng (TypeScript)

**Problem statement:** Nhân viên refund ≤ limit của mình, trong giờ làm việc, cùng chi nhánh — **trừ khi role `auditor`** (deny-overrides: auditor xem được nhưng không được refund).

**Starter code đã cho:** `lab2-starter.ts` với types `Condition`, `Policy`, `EvalResult`, TODO cho evaluator.

**Gợi ý đáp án:**

1. **Viết evaluator deny-overrides**:
   ```typescript
   export function evaluate(
     policies: Policy[],
     subject: Record<string, Attr>,
     resource: Record<string, Attr>,
     action: string,
     env: Record<string, Attr>,
   ): EvalResult {
     const matchingPolicies: string[] = [];
     let hasDeny = false;
     let hasPermit = false;
     let hasIndeterminate = false;
     const reasons: string[] = [];
     
     for (const policy of policies) {
       // Lọc theo action
       if (!policy.actions.includes(action)) continue;
       
       // Check từng condition
       let policyResult: "permit" | "deny" | "indeterminate" = "permit";
       let policyReason = `policy ${policy.id}: `;
       
       for (const cond of policy.conditions) {
         const value = resolveAttribute(cond.key, subject, resource, env);
         if (value === undefined) {
           policyResult = "indeterminate";
           policyReason += `missing attribute ${cond.key} (INDETERMINATE)`;
           break;
         }
         
         const match = evaluateCondition(value, cond.op, cond.value);
         if (!match) {
           policyResult = "deny"; // condition không match → deny policy này
           policyReason += `condition failed: ${cond.key} ${cond.op} ${cond.value}`;
           break;
         }
       }
       
       if (policyResult === "deny" && policy.effect === "deny") {
         hasDeny = true;
         reasons.push(policyReason);
       } else if (policyResult === "permit" && policy.effect === "permit") {
         hasPermit = true;
         matchingPolicies.push(policy.id);
         reasons.push(policyReason);
       } else if (policyResult === "indeterminate") {
         hasIndeterminate = true;
         reasons.push(policyReason);
       }
     }
     
     // Deny-overrides combiner
     if (hasDeny) return { decision: "DENY", matchingPolicies, reason: reasons.join("; ") };
     if (hasPermit) return { decision: "PERMIT", matchingPolicies, reason: reasons.join("; ") };
     if (hasIndeterminate) return { decision: "DENY", matchingPolicies, reason: "INDETERMINATE -> fail-closed DENY" };
     return { decision: "NOT_APPLICABLE", matchingPolicies, reason: "no policy matches action" };
   }
   
   function resolveAttribute(key: string, subject: any, resource: any, env: any): Attr {
     const [scope, field] = key.split(".");
     switch (scope) {
       case "subject": return subject[field];
       case "resource": return resource[field];
       case "env": return env[field];
       default: return undefined;
     }
   }
   
   function evaluateCondition(value: Attr, op: string, expected: any): boolean {
     switch (op) {
       case "eq": return value === expected;
       case "in": return Array.isArray(expected) && expected.includes(value);
       case "lte": return Number(value) <= Number(expected);
       case "gte": return Number(value) >= Number(expected);
       case "between": return Number(value) >= expected[0] && Number(value) <= expected[1];
       case "timeWindow": {
         const hour = String(value).slice(11, 16);
         return hour >= expected[0] && hour <= expected[1];
       }
       default: return false;
     }
   }
   ```

2. **Thêm policies**:
   ```typescript
   export const samplePolicies: Policy[] = [
     {
       id: "p-limit",
       effect: "permit",
       actions: ["refund"],
       conditions: [
         { key: "subject.limit", op: "lte", value: null }, // subject.limit >= resource.amount
         { key: "resource.amount", op: "lte", value: null },
       ],
     },
     {
       id: "p-branch",
       effect: "permit",
       actions: ["refund"],
       conditions: [
         { key: "subject.branch", op: "eq", value: null }, // sẽ compare với resource.branch
       ],
     },
     {
       id: "p-hours",
       effect: "permit",
       actions: ["refund"],
       conditions: [
         { key: "env.time", op: "timeWindow", value: ["08:00", "17:00"] },
       ],
     },
     {
       id: "p-auditor-deny",
       effect: "deny",
       actions: ["refund"],
       conditions: [
         { key: "subject.roles", op: "in", value: ["auditor"] },
       ],
     },
   ];
   ```

3. **8 test cases phải pass**:
   ```typescript
   it("deny luôn thắng permit: auditor amount=10 limit=99999 vẫn DENY", () => {
     const r = evaluate(samplePolicies,
       { id: "e1", roles: ["auditor"], limit: 99999, branch: "HN" },
       { amount: 10, branch: "HN" }, "refund",
       { time: "2026-03-14T10:00:00" });
     expect(r.decision).toBe("DENY");
   });
   
   it("thiếu attribute → INDETERMINATE → fail-closed DENY", () => {
     const r = evaluate(samplePolicies,
       { id: "e2", roles: ["ops"], branch: "HN" }, // thiếu limit
       { amount: 10, branch: "HN" }, "refund", { time: "10:00" });
     expect(r.decision).toBe("DENY");
   });
   
   it("amount > limit → DENY", () => {
     const r = evaluate(samplePolicies,
       { id: "e3", roles: ["ops"], limit: 100, branch: "HN" },
       { amount: 200, branch: "HN" }, "refund",
       { time: "2026-03-14T10:00:00" });
     expect(r.decision).toBe("DENY");
   });
   
   it("branch mismatch → DENY", () => {
     const r = evaluate(samplePolicies,
       { id: "e4", roles: ["ops"], limit: 1000, branch: "HN" },
       { amount: 100, branch: "HCM" }, "refund",
       { time: "2026-03-14T10:00:00" });
     expect(r.decision).toBe("DENY");
   });
   
   it("outside working hours → DENY", () => {
     const r = evaluate(samplePolicies,
       { id: "e5", roles: ["ops"], limit: 1000, branch: "HN" },
       { amount: 100, branch: "HN" }, "refund",
       { time: "2026-03-14T19:00:00" }); // 19:00 > 17:00
     expect(r.decision).toBe("DENY");
   });
   
   it("permit hợp lệ: amount ≤ limit, branch match, trong giờ → PERMIT", () => {
     const r = evaluate(samplePolicies,
       { id: "e6", roles: ["ops"], limit: 1000, branch: "HN" },
       { amount: 100, branch: "HN" }, "refund",
       { time: "2026-03-14T10:00:00" });
     expect(r.decision).toBe("PERMIT");
   });
   
   it("non-refund action → NOT_APPLICABLE", () => {
     const r = evaluate(samplePolicies,
       { id: "e7", roles: ["ops"], limit: 1000, branch: "HN" },
       { amount: 100, branch: "HN" }, "read", // không phải refund
       { time: "2026-03-14T10:00:00" });
     expect(r.decision).toBe("NOT_APPLICABLE");
   });
   
   it("deny + permit cùng action → DENY (deny-overrides)", () => {
     const r = evaluate(samplePolicies,
       { id: "e8", roles: ["auditor"], limit: 99999, branch: "HN" },
       { amount: 10, branch: "HN" }, "refund",
       { time: "2026-03-14T10:00:00" });
     expect(r.decision).toBe("DENY");
     expect(r.matchingPolicies).toContain("p-auditor-deny");
   });
   ```

**Expected output:** 8/8 test pass.

**Rubric chấm (3 tiêu chí):**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | 8/8 test pass; deny luôn thắng permit; thiếu attribute → INDETERMINATE → fail-closed DENY; evaluator không throw exception. | Thêm INDETERMINATE handling chi tiết (ghi reason đầy đủ); support condition tree (AND/OR) thay vì flat list. |
| **Performance** | Short-circuit khi gặp DENY (không evaluate policy sau); cache decision cho hot subject (nếu policy unchanged). | Benchmark: 10k evaluate calls < 100ms; precompile policy tree thành binary expression tree. |
| **Code quality** | Tách evaluator thành pure function; có type safety (không `any`); reason code rõ ràng cho mỗi failure mode. | Abstract combiner strategy (deny-overrides, permit-overrides, first-applicable) thành strategy pattern; unit test cho từng combiner. |

**Extension:** Port 1 policy sang Java `PermissionEvaluator` hoặc OPA Rego để đối chiếu syntax:
```rego
# OPA Rego (đối chiếu)
default allow = false
allow {
  input.action == "refund"
  input.resource.amount <= input.subject.limit
  not is_auditor
}
is_auditor { input.subject.roles[_] == "auditor" }
```

**Thời gian ước lượng:** 40–55 phút (đọc starter 5', viết evaluator 25', viết policies 10', viết + chạy test 15').

---

### Lab 3 — ReBAC check engine kiểu Zanzibar mini (TypeScript)

**Problem statement:** Google Drive-style: share file với individual, group, "anyone trong công ty"; relation kế thừa qua `parent`.

**Starter code đã cho:** `lab3-starter.ts` với tuple store, memo cache, `check` function skeleton.

**Gợi ý đáp án:**

1. **Implement `check` với 3 rewrite rules**:
   ```typescript
   export function check(subject: string, relation: string, object: string): boolean {
     const key = `${subject}|${relation}|${object}`;
     if (memo.has(key)) return memo.get(key)!;
     const r = dfs(subject, relation, object, 0, new Set());
     memo.set(key, r);
     return r;
   }
   
   function dfs(subject: string, relation: string, object: string,
                depth: number, path: Set<string>): boolean {
     if (depth > MAX_DEPTH) return false; // fail-closed
     const step = `${subject}#${relation}@${object}`;
     if (path.has(step)) return false; // cycle
     const next = new Set(path).add(step);
     
     // (1) Direct tuple
     if (tuples.has(step)) return true;
     
     // (2) Group membership: subject là member của group G, và G có relation với object
     for (const t of tuples) {
       const [left, right] = t.split("#");
       const [rel, tgt] = right.split("@");
       if (tgt === subject && rel === "member") {
         // subject là member của group `left`
         if (tuples.has(`${object}#${relation}@${left}`)) {
           return true;
         }
       }
     }
     
     // (3) Parent inheritance: object có parent P, và subject có relation với P
     for (const t of tuples) {
       const [obj, rest] = t.split("#");
       const [rel, parent] = rest.split("@");
       if (obj === object && rel === "parent") {
         const r = dfs(subject, relation, parent, depth + 1, next);
         if (r) return true;
       }
     }
     
     return false;
   }
   ```

2. **Tests phải pass**:
   ```typescript
   it("direct grant: alice viewer document:1", () => {
     writeTuple("user:alice#viewer@document:1");
     expect(check("user:alice", "viewer", "document:1")).toBe(true);
   });
   
   it("group membership: alice member of eng, eng viewer document:2", () => {
     writeTuple("group:eng#member@user:alice");
     writeTuple("document:2#viewer@group:eng");
     expect(check("user:alice", "viewer", "document:2")).toBe(true);
   });
   
   it("parent inheritance: alice viewer folder:7, doc:1 parent folder:7", () => {
     writeTuple("user:alice#viewer@folder:7");
     writeTuple("document:1#parent@folder:7");
     expect(check("user:alice", "viewer", "document:1")).toBe(true);
   });
   
   it("cycle A→B→A không treo", () => {
     writeTuple("folder:a#parent@folder:b");
     writeTuple("folder:b#parent@folder:a");
     writeTuple("user:bob#viewer@folder:a");
     // Sẽ traverse folder:a → folder:b → folder:a → cycle detected → false
     expect(check("user:bob", "viewer", "document:x")).toBe(false);
   });
   
   it("depth limit fail-closed", () => {
     // Tạo chain 15 folder
     for (let i = 0; i < 15; i++) {
       writeTuple(`folder:${i}#parent@folder:${i + 1}`);
     }
     writeTuple("user:carol#viewer@folder:0");
     // depth > MAX_DEPTH=10 → fail-closed false
     expect(check("user:carol", "viewer", "folder:15")).toBe(false);
   });
   
   it("deleteTuple revoke → check trả false sau khi xóa", () => {
     writeTuple("user:dave#viewer@document:99");
     expect(check("user:dave", "viewer", "document:99")).toBe(true);
     deleteTuple("user:dave#viewer@document:99");
     expect(check("user:dave", "viewer", "document:99")).toBe(false);
   });
   ```

3. **Demo trace**:
   ```
   Setup:
     writeTuple("user:alice#viewer@folder:7");
     writeTuple("document:99#parent@folder:7");
   
   Check:
     check("user:alice", "viewer", "document:99")
   
   Trace:
     1. Direct tuple "user:alice#viewer@document:99" → NOT FOUND
     2. Group membership: không có tuple "group:X#member@user:alice" match → skip
     3. Parent inheritance: tìm "document:99#parent@folder:7" → có
     4. Đệ quy: check("user:alice", "viewer", "folder:7")
        - Direct tuple "user:alice#viewer@folder:7" → FOUND → true
     5. Return true
   
   Output: ALLOW (user:alice -[viewer]-> folder:7 -[parent*]-> document:99)
   ```

**Expected output:** 6/6 test pass + demo trace.

**Rubric chấm (3 tiêu chí):**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | 6/6 test pass; đúng 3 rewrite rules; cycle detection hoạt động; depth limit fail-closed; deleteTuple revoke. | Thêm `expand` function (listing: "ai được quyền đọc doc này?"); support multiple relation types (viewer, editor, owner). |
| **Performance** | Memoization hoạt động (check cùng tuple 2 lần chỉ DFS 1 lần); depth limit 10 prevents infinite loop. | Đo p99 latency trên 100k tuples < 5ms; benchmark graph 10k nodes. |
| **Code quality** | Tuple format chuẩn (`subject#relation@object`); visited set path-local (không global); memo cache invalidation khi write/delete. | Abstract rewrite rules thành data-driven config; unit test cho từng rule independently. |

**Extension:**
- `deleteTuple` + cache invalidation theo version (increment version khi write/delete, cache key include version).
- Mô phỏng "shadow read" consistency check: background job đọc từ primary store, so sánh với cache, alert nếu mismatch.

**Thời gian ước lượng:** 45–60 phút (đọc starter 5', implement DFS 25', viết tests 15', benchmark 10').

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mô tả | Thời gian ước lượng | Kỹ năng chính |
|---|---|---|---|
| **Lab 1** | Fix BOLA trong e-commerce API (TypeScript/Express) | **30–40 phút** | PEP middleware, object-level authz, 404 vs 403, audit log |
| **Lab 2** | ABAC Policy Engine cho ngân hàng (TypeScript) | **40–55 phút** | Deny-overrides evaluator, condition operators, fail-closed |
| **Lab 3** | ReBAC check engine kiểu Zanzibar mini (TypeScript) | **45–60 phút** | Tuple store, DFS + userset rewrite, cycle detection, memoization |
| **Tổng** | | **115–155 phút** (1.9–2.6 giờ) | |

**Ghi chú:**
- Lab 1 là "gần production" — Express app với test suite (vitest + supertest).
- Lab 2 là "policy engine" — evaluator pattern giống XACML/OPA.
- Lab 3 là "graph traversal" — Zanzibar-inspired, cần understanding userset.
- Extension (optional): +15 phút cho Lab 1 (role hierarchy), +20 phút cho Lab 2 (Java/Rego port), +25 phút cho Lab 3 (expand function + benchmark).

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q9)

**Q1 — RBAC là gì?**
- Mô hình gán permission cho role, user nhận permission qua role. Quan hệ: `UA ⊆ U×R` (user-role), `PA ⊆ P×R` (permission-role), `RH ⊆ R×R` (role hierarchy). Chuẩn ANSI/INCITS 359-2004.

**Q2 — Khác biệt cốt lõi RBAC vs ABAC?**
- **RBAC**: quyết định theo *vai trò tĩnh* — tra Map<role, Set<permission>>. Nhanh, audit đơn giản, kém linh hoạt.
- **ABAC**: quyết định theo *predicate trên attributes* (subject/resource/environment) — duyệt policy tree. Linh hoạt (số tiền, thời gian), policy phức tạp hơn, phụ thuộc attribute quality.

**Q3 — ReBAC giải quyết vấn đề gì mà RBAC không?**
- Quan hệ trực tiếp giữa principal và resource instance (owner, parent, follower) — **chia sẻ từng đối tượng** (file → individual/group), không gom theo role. Ví dụ: "share file với bob" không diễn đạt được bằng role (role sprawl).

**Q4 — Zanzibar tuple format?**
- `subject#relation@object` — ví dụ `user:alice#viewer@document:readme`. Relation có thể là userset (`group:eng#member` — "mọi member của group:eng"). DFS check với userset rewrite + parent inheritance.

**Q5 — Deny-overrides nghĩa là gì?**
- Nếu **bất kỳ policy nào DENY** → kết quả DENY. PERMIT chỉ khi **không có DENY**. Thiếu applicable policy → NOT_APPLICABLE (fail-closed → DENY). Align với security principle "deny is the strongest signal".

**Q6 — BOLA là gì?**
- **Broken Object Level Authorization** (OWASP API1:2023) — attacker truy cập resource bằng cách đổi id (`/orders/1001` → `/orders/1002`), vì server không kiểm tra quyền trên *object* cụ thể. Fix: `authorize(principal, action, resource)` bắt buộc trong repository layer.

**Q7 — Fail-closed vs fail-open khi PDP lỗi?**
- **Fail-closed**: lỗi → DENY (an toàn, có downtime). **Fail-open**: lỗi → cho qua (availability, rủi ro leak). **Write path bắt buộc fail-closed** (side effect không undo được). Read path có thể degraded (cache TTL ≤ 30s) tùy rủi ro dữ liệu.

**Q8 — Khi nào chọn hybrid RBAC+ABAC+ReBAC?**
- Khi hệ thống có: (1) role nội bộ (RBAC), (2) điều kiện nghiệp vụ — số tiền/thời gian (ABAC), (3) chia sẻ đối tượng (ReBAC). Mỗi lớp check 1 phần, **any-DENY → deny** (deny-overrides xuyên lớp). Ví dụ: payment system.

**Q9 — Tại sao authorization nên trả 404 thay vì 403 cho resource không được phép?**
- Tránh **resource-existence oracle** — attacker dùng 403/404 ratio để dò id: id nào trả 403 = tồn tại, id nào trả 404 = không tồn tại. 404 gộp cả "không tồn tại" và "không được phép" → không dò được.

---

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

1. **Giải thích được 3 mô hình cho người không phải kỹ thuật (1 câu/mô hình)**:
   - **RBAC**: "Bạn có vai trò gì → được làm gì" — như thẻ nhân viên (admin, ops, customer).
   - **ABAC**: "Nếu thỏa điều kiện (số tiền ≤ limit, giờ hành chính) thì cho phép" — như luật lệ chi tiết.
   - **ReBAC**: "Bạn có quan hệ gì với tài nguyên này (owner, viewer, editor)" — như Google Drive sharing.

2. **Chạy được `authz-demo.ts` và dự đoán kết quả trước khi chạy**:
   - Q1: alice read order:42 → RBAC DENY (alice là guest, không permission).
   - Q2: alice read order:42 → ABAC ALLOW (resource.owner == subject.id).
   - Q3: alice read doc:99 → ReBAC ALLOW (alice -[viewer]-> folder:7 -[parent*]-> doc:99).
   - Q4: carol refund txn:9 → RBAC ALLOW (role ops có txn:refund).
   - Q5: carol refund txn:9 → ABAC DENY (amount 5000 > limit 1000).

3. **Viết được deny-case test cho mọi endpoint mình sở hữu**:
   ```typescript
   it("deny: user khác không đọc được resource", async () => {
     const r = await request(app).get("/api/resource/1")
       .set("Authorization", "Bearer tok-other-user");
     expect(r.status).toBe(404); // 404, không 403
   });
   ```

4. **Chỉ ra được PEP/PDP trong codebase hiện tại (hoặc đề xuất nơi đặt nó)**:
   - **PEP**: middleware (`authenticateJWT` + `requirePermission`), interceptor, `@PreAuthorize` annotation.
   - **PDP**: service riêng (OpenFGA/OPA) hoặc in-process engine (như `authz-demo.ts`).

5. **Chọn được mô hình cho 1 yêu cầu mới chỉ qua 3 câu: role? attribute? quan hệ?**
   - **Role?** → vai trò ổn định (admin, ops) → RBAC.
   - **Attribute?** → điều kiện số tiền/thời gian/tenant → ABAC.
   - **Quan hệ?** → sharing per-object (file → group) → ReBAC.
   - **Nhiều hơn 1** → hybrid (any-DENY pipeline).

6. **Phân biệt được quyết định cache được (RBAC) vs context-dependent (ABAC/ReBAC) và rủi ro stale**:
   - **RBAC**: cache được vĩnh viễn theo session (permission ít thay đổi) → rủi ro thấp.
   - **ABAC**: context-dependent (time, amount) → cache TTL ngắn; rủi ro: stale time-based decision.
   - **ReBAC**: graph-dependent (tuple thay đổi) → cache invalidation khi revoke; rủi ro: user revoke nhưng vẫn access qua stale cache (TOCTOU — PART 8 lỗi #4).

---

### Câu hỏi mở Part 2 (đối chiếu nhanh)

**Q1 — Vì sao vấn đề KHÔNG phải thiếu authentication?**
- JWT đã đúng, đã verify chữ ký, đã có claim (`sub`, `tenant`, `roles`). Vấn đề là **thiếu authorization layer** — server không bao giờ trả lời: "user này được phép read order này không?". Authentication tạo principal; authorization *consume* principal. Thêm authn không tự nhiên tạo authz.

**Q2 — Ba thế hệ mô hình chính là ba cách trả lời câu hỏi gì?**
- "Làm sao server biết user này được phép read order này — và biểu diễn tri thức đó bằng **role**, bằng **attribute**, hay bằng **graph**?"
  - **RBAC**: tri thức nằm ở role (bảng tra tĩnh).
  - **ABAC**: tri thức nằm ở attribute (predicate).
  - **ReBAC**: tri thức nằm ở graph path (tuple).

**Q3 — Tại sao 3 engine trả kết quả khác nhau trên cùng query?**
- Mỗi engine trả lời bằng **nguồn tri thức khác nhau** — role (RBAC), attribute (ABAC), graph path (ReBAC). Query "alice read order:42": RBAC DENY (alice là guest), ABAC ALLOW (alice là owner). Cùng input, khác data model → khác kết quả. Đó là lý do phải chọn mô hình theo bối cảnh.

---

## 5. Kết luận

Lesson 34 trả lời câu hỏi cốt lõi: **authorization quyết định bằng cách nào, và chọn mô hình nào cho bối cảnh nào**. Câu trả lời không phải "RBAC tốt nhất" hay "ReBAC hiện đại nhất" mà là **"mỗi mô hình biểu diễn tri thức đầu vào khác nhau cho cùng hàm `decide(subject, action, resource, context)` — chọn theo data shape của policy, không theo trend"**.

Ba điểm then chốt:
1. **Authentication ≠ Authorization** — thêm authn không tự nhiên tạo authz (incident ShopFast).
2. **Default-deny + deny-overrides** — không có policy match = DENY; deny thắng permit.
3. **404 không 403** — tránh existence oracle; BOLA là lỗi #1 API (OWASP API1:2023).

Liên hệ bài trước/sau:
- **Bài 33 (Authentication)**: cung cấp identity (JWT, OAuth) → bài 34 dùng identity đó để ra quyết định.
- **Bài 35 (API Security)**: OWASP Top 10 for APIs đo lường các thất bại authorization trong thực tế (BOLA, BFLA, authz bypass).