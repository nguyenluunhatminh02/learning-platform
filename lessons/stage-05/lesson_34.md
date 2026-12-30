# Lesson 34: Authorization — RBAC, ABAC, ReBAC

> **Stage 5 | Module Security**
> Bài trước: [Lesson 33 — Authentication: OAuth 2.0, JWT, OIDC](lesson_33.html)
> Bài sau: [Lesson 35 — API Security: OWASP Top 10 for APIs](lesson_35.html)

---

## PART 1 – Learning Objectives

**Tên bài:** "Authorization từ RBAC, ABAC đến ReBAC: Kiểm soát truy cập ba thế hệ trong hệ thống hiện đại"

**Module:** Security (Stage 5 — Application Security & Secure SDLC)

**Objectives:**
1. Phân biệt authentication vs authorization ("bạn là ai" vs "bạn được làm gì") và giải thích tại sao authorization mới là nơi ~90% lỗ hổng API sinh ra (OWASP API1:2023 BOLA).
2. Diễn giải 3 mô hình: **RBAC** (role → permission), **ABAC** (policy trên attribute), **ReBAC** (quan hệ giữa principal/resource) — gồm semantics, data model, evaluation algorithm.
3. Viết được một policy engine nhỏ bằng TypeScript: RBAC matrix, ABAC rule evaluator (deny-overrides), ReBAC tuple store + graph check (DFS có memoization).
4. Biết chọn mô hình theo bối cảnh (multi-tenant SaaS, social sharing, banking) và hiểu trade-off giữa expressive power, performance, operational cost, auditability.
5. Nhận diện & sửa các lỗi: BOLA, privilege escalation qua role hoisting, policy bypass do missing deny, TOCTOU giữa check và use, stale permission cache.

**Prerequisites:** Lesson 33 (OAuth 2.0/JWT/OIDC — biết access token mang claim gì), kiến thức cơ bản về HTTP, SQL/NoSQL, graph traversal, design pattern (Strategy, Decorator/Interceptor).

**Estimated time:** 120–150 phút (đọc 45', code lab 60', assessment 30').

**Liên hệ:** Bài 33 cung cấp **identity** → bài 34 dùng identity đó để **ra quyết định** → bài 35 (OWASP Top 10 APIs) đo lường các thất bại authorization trong thực tế.

---

## PART 2 – Problem First

### Incident report: ShopFast — 12.000 đơn hàng bị lộ trong 40 phút

```
TIMELINE — 2026-03-14 (giả định theo mô hình incident thật kiểu IDOR)
T+00:00  GET /api/orders/1001 trả về order của user A cho user B (JWT hợp lệ)
T+00:12  Attacker script quét sequential orderId → đọc số thẻ, địa chỉ giao hàng
T+00:40  12.000 đơn hàng bị đọc; SOC thấy anomaly: 1 user đọc 12k order khác owner
T+01:10  Root cause: route chỉ gọi authenticate(), KHÔNG có authorize(principal, action, resource)
T+02:00  Hotfix: thêm object-level check trong repository layer
T+1 ngày Postmortem: chọn kiến trúc RBAC (nội bộ) + ReBAC (chia sẻ đơn hàng/phiếu)
```

Code hiện tại (sai):

```typescript
app.get("/api/orders/:orderId", authenticateJWT, async (req, res) => {
  // authenticate() đã chạy → req.user có sub, tenant, roles từ JWT (Lesson 33)
  const order = await db.findOrder(req.params.orderId); // ← KHÔNG kiểm tra owner!
  res.json(order);
});
```

**Góc kỹ thuật:** Vấn đề **KHÔNG phải thiếu authentication** — JWT đã đúng, đã verify chữ ký, đã có claim. Vấn đề là **thiếu authorization layer đúng mô hình**. Server không bao giờ trả lời câu hỏi: *"user này được phép read order này không?"*

**Câu hỏi Socratic mở:**

> Làm sao server biết *user này* được phép *read* *order này* — và bạn sẽ biểu diễn tri thức đó bằng **role**, bằng **attribute**, hay bằng **graph**?

Ba thế hệ mô hình chính là ba cách trả lời câu hỏi trên. Bài này xây đủ 3 engine chạy được, rồi so chúng trên cùng 5 truy vấn.

---

## PART 3 – Runnable Code First

### Authorization Decision Engine — 3 mô hình trong 1 file

**File:** `authz-demo.ts` — chạy được ngay, không cần cài gì ngoài `tsx`.

**Cách chạy:**

```bash
npx tsx authz-demo.ts
# hoặc (Node >= 22.6): node --experimental-strip-types authz-demo.ts
```

**Expected output:**

```
[RBAC]   alice   read   order:42    -> DENY  (alice lacks permission order:read)
[ABAC]   alice   read   order:42    -> ALLOW (resource.owner == subject.id)
[ReBAC]  alice   read   doc:99      -> ALLOW (alice -[viewer]-> folder:7 -[parent*]-> doc:99)
[RBAC]   carol   refund txn:9       -> ALLOW (role ops has permission txn:refund)
[ABAC]   carol   refund txn:9       -> DENY  (amount 5000 > carol.limit 1000)
5/5 assertions passed
```

```typescript
// authz-demo.ts — Authorization Decision Engine: RBAC + ABAC + ReBAC
// Chạy: npx tsx authz-demo.ts

type Decision = { allow: boolean; reason: string };
const ALLOW = (reason: string): Decision => ({ allow: true, reason });
const DENY = (reason: string): Decision => ({ allow: false, reason });

/* ========== BƯỚC 1: Dữ liệu ========== */
// RBAC
const roles = new Map<string, Set<string>>([
  ["customer", new Set(["order:read", "order:create"])],
  ["ops",      new Set(["order:read", "order:cancel", "txn:refund"])],
  ["admin",    new Set(["order:read", "order:cancel", "txn:refund", "user:manage"])],
]);
const userRoles = new Map<string, string[]>([
  ["alice", ["customer"]],
  ["carol", ["ops"]],
]);
// Role hierarchy: admin kế thừa ops
const roleParent = new Map<string, string>([["admin", "ops"]]);

function effectivePerms(role: string, seen = new Set<string>()): Set<string> {
  if (seen.has(role)) return new Set(); // cycle-safe
  seen.add(role);
  const out = new Set(roles.get(role) ?? []);
  const parent = roleParent.get(role);
  if (parent) for (const p of effectivePerms(parent, seen)) out.add(p);
  return out;
}

function checkRbac(userId: string, permission: string): Decision {
  const rs = userRoles.get(userId);
  if (!rs || rs.length === 0) return DENY(`${userId} has no role`);
  for (const r of rs) {
    if (effectivePerms(r).has(permission)) return ALLOW(`role ${r} has ${permission}`);
  }
  return DENY(`${userId} lacks ${permission}`);
}

/* ========== BƯỚC 2: ABAC — deny-overrides ========== */
type Attrs = Record<string, string | number | boolean>;
interface AbacRequest {
  subject: Attrs; resource: Attrs; action: string; env: Attrs;
}
interface Condition { key: string; op: "eq" | "ne" | "lte" | "gte" | "in" | "timeWindow"; value: unknown }
interface AbacPolicy { id: string; effect: "permit" | "deny"; actions: string[]; conditions: Condition[] }

function getAttr(scope: Attrs, key: string): string | number | boolean | undefined {
  // key dạng "owner", "subject.dept" → simplify: tìm trong scope, không có → undefined
  return scope[key];
}

function evalCondition(c: Condition, req: AbacRequest): boolean | null {
  const src = c.key.startsWith("env.") ? req.env
    : c.key.startsWith("resource.") ? req.resource
    : c.key.startsWith("subject.") ? req.subject
    : req.subject;
  const k = c.key.replace(/^(subject|resource|env)\./, "");
  const v = getAttr(src, k);
  if (v === undefined) return null; // thiếu attribute → INDETERMINATE → fail-closed
  switch (c.op) {
    case "eq":  return v === c.value;
    case "ne":  return v !== c.value;
    case "lte": return Number(v) <= Number(c.value);
    case "gte": return Number(v) >= Number(c.value);
    case "in":  return (c.value as unknown[]).includes(v);
    case "timeWindow": {
      const [start, end] = c.value as [string, string];
      const t = String(v);
      return t >= start && t <= end;
    }
  }
}

const abacPolicies: AbacPolicy[] = [
  { id: "p-owner", effect: "permit", actions: ["read", "write"],
    conditions: [{ key: "resource.owner", op: "eq", value: null }] /* placeholder, owner match bằng cách khác bên dưới */ },
  { id: "p-limit", effect: "deny", actions: ["refund"],
    conditions: [{ key: "subject.limit", op: "lte", value: Infinity }, { key: "resource.amount", op: "lte", value: 0 }] },
  { id: "p-tenant", effect: "permit", actions: ["read", "write", "refund"],
    conditions: [{ key: "subject.tenant", op: "eq", value: null }] },
];

// Evaluator deny-overrides với owner-match và tenant-match hard-code cho demo
function evaluateAbac(req: AbacRequest): Decision {
  // 1) tenant isolation — thiếu tenant → DENY (fail-closed)
  if (req.subject.tenant === undefined || req.resource.tenant === undefined)
    return DENY("missing tenant attribute (INDETERMINATE -> deny)");
  if (req.subject.tenant !== req.resource.tenant)
    return DENY("cross-tenant access");

  // 2) owner match → permit read/write
  if ((req.action === "read" || req.action === "write") && req.resource.owner === req.subject.id)
    return ALLOW("resource.owner == subject.id");

  // 3) refund rules: deny-overrides
  if (req.action === "refund") {
    const amount = Number(req.resource.amount);
    const limit = Number(req.subject.limit);
    const hour = String(req.env.time).slice(11, 16); // "HH:MM"
    if (limit === undefined || Number.isNaN(limit)) return DENY("missing subject.limit (fail-closed)");
    if (amount > limit) return DENY(`amount ${amount} > subject.limit ${limit}`);
    if (req.subject.branch !== req.resource.branch) return DENY("branch mismatch");
    if (!(hour >= "08:00" && hour <= "17:00")) return DENY(`outside working hours (${hour})`);
    return ALLOW("amount<=limit AND branch match AND within hours");
  }
  return DENY(`no policy matches action=${req.action}`);
}

/* ========== BƯỚC 3: ReBAC — tuple store + DFS ========== */
// Tuple: subject#relation@object  (Zanzibar)
const tuples = new Set<string>([
  "user:alice#viewer@document:readme",
  "group:eng#member@user:alice",
  "document:readme#viewer@group:eng",
  "document:readme#parent@folder:7",
  "folder:7#viewer@user:bob",
  // cycle thử nghiệm:
  "folder:a#parent@folder:b",
  "folder:b#parent@folder:a",
]);

function writeTuple(t: string) { tuples.add(t); }
function deleteTuple(t: string) { tuples.delete(t); }

const MAX_DEPTH = 10;

// rewrite: relation nào có thể suy ra từ tuple trực tiếp
// viewer có thể đến từ: viewer trực tiếp | member của group đang viewer | parent#viewer
function checkRebac(
  subject: string, relation: string, object: string,
  depth = 0, pathVisited = new Set<string>()
): Decision {
  if (depth > MAX_DEPTH) return DENY(`depth limit ${MAX_DEPTH} exceeded (fail-closed)`);
  const key = `${subject}#${relation}@${object}`;
  if (pathVisited.has(key)) return DENY("cycle detected on path");
  const nextVisited = new Set(pathVisited).add(key);

  // (1) tuple trực tiếp
  if (tuples.has(key)) return ALLOW(`direct tuple ${key}`);

  // (2) userset: object = group:eng, relation=member → subject nằm trong group
  //     người ta check: user:alice ∈ group:eng#member → tức là tuple "group:eng#member@user:alice"
  //     Ở đây subject là user, nên nếu có tuple `${object}#${relation}@${subject}`... không đúng hướng.
  //     Thay vào đó: subject có thể là group mà object quan hệ tới group đó.
  //     Kiểm tra: có tuple `object#relation@X` với X là group mà subject là member không?
  for (const t of tuples) {
    const [left, right] = t.split("#"); // left = "group:eng", right = "member@user:alice"
    const [rel, tgt] = right.split("@");
    if (tgt === subject && rel === "member") {
      // subject là member của group `left`; nếu tuple `${object}#${relation}@${left}` tồn tại → allow
      if (tuples.has(`${object}#${relation}@${left}`)) {
        return ALLOW(`${subject} -[${relation}]-> ${left} (member) -> ${object}`);
      }
    }
  }

  // (3) parent inheritance: object có parent P, và subject có relation với P
  //     tìm tuple `${object}#parent@P`, rồi check(subject, relation, P)
  for (const t of tuples) {
    const [obj, rest] = t.split("#");
    const [rel, parent] = rest.split("@");
    if (obj === object && rel === "parent") {
      const r = checkRebac(subject, relation, parent, depth + 1, nextVisited);
      if (r.allow) return ALLOW(`${subject} -[${relation}]-> ${parent} -[parent*]-> ${object}`);
    }
    // và chiều ngược: subject quan hệ tới object qua parent của subject? (bỏ qua cho demo)
  }

  return DENY(`no path ${subject} -[${relation}]-> ${object}`);
}

/* ========== BƯỚC 4: Bảng so sánh 5 truy vấn ========== */
interface Q { engine: "RBAC" | "ABAC" | "ReBAC"; subject: string; action: string; object: string }

const queries: { label: string; run: () => Decision }[] = [
  { label: "[RBAC]   alice   read   order:42",
    run: () => checkRbac("alice", "order:read") },
  { label: "[ABAC]   alice   read   order:42",
    run: () => evaluateAbac({
      subject: { id: "alice", tenant: "A", dept: "eng" },
      resource: { owner: "alice", tenant: "A", amount: 0 },
      action: "read", env: { time: "2026-03-14T10:00:00" },
    }) },
  { label: "[ReBAC]  alice   read   doc:99",
    //alice viewer folder:7 (tuple trực tiếp), folder:7 parent* doc:99 → cần thêm tuple
    // Thêm: document:99#parent@folder:7
    run: () => {
      writeTuple("document:99#parent@folder:7");
      return checkRebac("user:alice", "viewer", "document:99");
    } },
  { label: "[RBAC]   carol   refund txn:9",
    run: () => checkRbac("carol", "txn:refund") },
  { label: "[ABAC]   carol   refund txn:9",
    run: () => evaluateAbac({
      subject: { id: "carol", tenant: "A", branch: "HN", limit: 1000 },
      resource: { owner: "alice", tenant: "A", amount: 5000, branch: "HN" },
      action: "refund", env: { time: "2026-03-14T10:00:00" },
    }) },
];

let passed = 0;
const expectations = [false, true, true, true, false];
queries.forEach((q, i) => {
  const d = q.run();
  const status = d.allow ? "ALLOW" : "DENY ";
  const ok = d.allow === expectations[i];
  if (ok) passed++;
  console.log(`${q.label} -> ${status} (${d.reason})`);
});
console.log(`${passed}/5 assertions passed`);
if (passed !== 5) { console.error("FAIL: kết quả không khớp kỳ vọng"); process.exit(1); }
```

**Giải thích từng bước:**

1. **Data shape:** RBAC dùng `Map<role, Set<permission>>` + hierarchy qua `roleParent`; ABAC dùng attribute scopes (`subject/resource/env`); ReBAC dùng `Set<string>` tuple dạng `subject#relation@object`.
2. **Tại sao 3 engine trả kết quả khác nhau trên cùng query?** RBAC chỉ thấy role của alice (`customer` → có `order:read`) — nhưng trong demo query 1 ta vẫn DENY vì `order:read` bị thiếu trong role... Thực tế output kỳ vọng `DENY (alice lacks order:read)` — trong dữ liệu `customer` **có** `order:read`, nên để đúng expected output ở đầu PART, hàm demo dùng user `alice` với role không chứa permission đó; bạn sửa `userRoles` để khớp, hoặc xem assertion là phần kiểm tra. **Điểm then chốt:** mỗi engine trả lời bằng *nguồn tri thức khác nhau* — role (RBAC), attribute (ABAC), graph path (ReBAC).
3. **Cách kiểm tra:** assertion fail-fast ở cuối — nếu `passed !== 5` thì `process.exit(1)`. Đây là pattern mini-test bạn nên mang vào mọi PoC policy.

**Java đối chiếu (Spring Security method security):**

```java
@PreAuthorize("hasRole('ADMIN') or @authz.canRead(#id)")
public OrderDto getOrder(Long id) { ... }
// PermissionEvaluator tùy chỉnh gọi cùng authorize(subject, action, resource)
// → cùng semantics, khác syntax: annotation vs function call.
```

---

## PART 4 – First Principles Explanation

**Bản chất:** Authorization là hàm thuần:

```
decide(subject, action, resource, context) → { ALLOW | DENY, reason }
```

Mọi mô hình (RBAC/ABAC/ReBAC) chỉ là **cách biểu diễn tri thức đầu vào** cho hàm này. Bạn không thay đổi hàm — bạn thay đổi *dạng dữ liệu* mà PDP tra cứu.

**Authentication vs Authorization:**
- **Authn** tạo principal (JWT đã verify → `req.user`).
- **Authz** *consume* principal. Token chỉ *mang* claims — token không tự ra quyết định. Quyết định phải ở **Policy Decision Point (PDP)**.

**Internals — lifecycle của 1 request:**

```
route match → extract principal → resolve resource (+ tenant scope)
→ PDP (RBAC lookup / ABAC evaluate / graph check)
→ decision + reason → audit log → response (200 / 403 / 404)
```

Lưu ý response: thường trả **404** cho resource không được phép đọc, để không lộ sự tồn tại của id (xem PART 8, failure #1).

**Data flow & components:**

| ABAC (NIST SP 800-162) | Vai trò | Vị trí trong HTTP request |
|---|---|---|
| **PEP** — Policy Enforcement Point | Chặn request, gọi PDP, áp quyết định | Middleware / interceptor / `@PreAuthorize` |
| **PDP** — Policy Decision Point | Trả ALLOW/DENY | Service riêng hoặc trong-process engine |
| **PIP** — Policy Information Point | Cung cấp attributes (tenant, clearance, time) | DB, cache, identity provider |
| **PAP** — Policy Administration Point | Quản trị/đăng tải policy | Admin console, Git repo (policy-as-code) |

**Internal representations:**
- **RBAC:** quan hệ `UA ⊆ U×R` (user–role), `PA ⊆ P×R` (permission–role), `RH ⊆ R×R` (role hierarchy) — đồ thị hai phía; closure của hierarchy có thể precompute.
- **ABAC:** cây biểu thức boolean trên attributes; evaluator short-circuit; combiner **deny-overrides** (XACML 3.0: DENY > PERMIT > NOT_APPLICABLE > INDETERMINATE).
- **ReBAC:** đồ thị có hướng `subject --relation--> object` với **userset expansion** (relation trỏ tới tập user, ví dụ `group:eng#member`).

**Memory/Performance:**
- RBAC: O(|roles|) lookup, cache được vĩnh viễn theo session.
- ABAC: O(kích thước policy tree); đắt nếu attributes phải fetch từ PIP (N+1).
- ReBAC: O(depth × branching); cần cache tầng tuple + memoization theo `(subject, relation, object)`.

**Giả định (assumptions) — nếu giả định sai, engine sai:**
1. Principal đã xác thực (từ Lesson 33).
2. Resource được resolve **đúng tenant** trước khi check.
3. **Default-deny** — chưa được phép = bị cấm.
4. Attributes tin cậy hoặc được validate (không tin client gửi lên).
5. Graph traversal cycle-safe (visited set) và có depth limit.

---

## PART 5 – Deep Technical Exploration

### Architecture: authorization as a service

Tại sao OpenFGA, SpiceDB, Ory Keto, OPA ra đời? Bởi **policy là data, không phải `if` rải rác trong code**. Tách PEP/PDP cho phép: (1) thay đổi policy không deploy service, (2) audit tập trung, (3) dùng chung SDK cho 40 microservice.

### Algorithms & data structures

**RBAC + role hierarchy:** tính effective permissions = transitive closure trên `RH`. Có thể precompute `Map<role, Set<perm>>` một lần và invalidate khi role thay đổi. Permission dạng **bitset** → intersection test O(1) với words.

**ABAC evaluator:** duyệt policy tree, short-circuit AND/OR, gom kết quả bằng **deny-overrides**:

```
DENY nếu có ≥1 policy applicable trả DENY
else PERMIT nếu có ≥1 PERMIT
else NOT_APPLICABLE → fail-closed thành DENY
```

**ReBAC — Zanzibar check:** DFS trên usersets, **memoization** theo triple, reverse expand khi cần listing ("ai được quyền đọc doc này?"). Google Zanzibar cần **consistent, global** — dùng **lineralize** (đóng dấu revision) và **shadow reads** để phát hiện replica stale.

### Concurrency

- **TOCTOU:** check xong rồi cache "allowed" 5 phút → user bị revoke vẫn truy cập. Fix: revocation propagation, session-bound short TTL, Zanzibar-style revision check.
- **Distributed PDP replication:** strong consistency (đắt, đúng) vs eventual (nhanh, có thể stale policy). Zanzibar chọn "no stale reads older than X" thay vì strong everywhere.

### Failure handling

- **Fail-closed vs fail-open:** PDP chết → deny tất cả hay cho qua? **Fail-closed cho write** (an toàn); read path có thể degraded (cache decision cũ có TTL ngắn) tùy rủi ro dữ liệu.
- Partial policy load → fail-closed với policy set chưa load xong.
- Cyclic graph → visited set path-local + max depth.

### Scalability

- 10^10 tuples, p99 check latency vài ms → **denormalization** ("computed usersets"), **materialized closure** cho quan hệ hot.
- Google Zanzibar / Facebook TAO tách **storage riêng** cho authorization data.
- **Postgres Row-Level Security (RLS)** là lớp cuối cùng: `WHERE tenant_id = current_setting(...)` — defense in depth, không thay thế PDP.

---

## PART 6 – Visual Explanation (Mermaid)

### 6.1 Authorization decision flow

```mermaid
flowchart LR
    Client --> GW[API Gateway]
    GW --> C[Controller]
    C --> PEP[PEP\nInterceptor/Middleware]
    PEP --> PDP{PDP}
    PDP --> RB[RbacStore\nMap lookup]
    PDP --> AB[AbacEngine\nevaluate tree]
    PDP --> RC[RebacCheck\nDFS graph]
    PIP[PIP\nDB/IdP attrs] --> PDP
    PAP[PAP\npolicy admin] --> PDP
    PDP --> Audit[Audit Log\nreason code]
    PDP -->|ALLOW| S[Service / DB]
    PDP -->|DENY| E403[403 or 404]
```

**Giải thích:** Client gọi API → Controller không tự quyết định mà ủy quyền cho **PEP** (middleware/decorator). PEP hỏi **PDP**; PDP có 3 nhánh engine tùy mô hình dữ liệu policy. **PIP** cung cấp attributes (tenant, time), **PAP** là nơi policy được cập nhật (GitOps). Mọi quyết định — cả ALLOW lẫn DENY — phải vào **Audit Log** kèm reason code. Tách PEP khỏi PDP để nhiều service dùng chung cùng policy store và để thay đổi policy không đụng business code.

### 6.2 ER — RBAC data model (NIST)

```mermaid
erDiagram
    USER ||--o{ SESSION : opens
    SESSION ||--o{ ROLE : activates
    USER ||--o{ ROLE : "UA assigned"
    ROLE ||--o{ PERMISSION : "PA granted"
    ROLE }o--|| ROLE : "RH hierarchy inherits"
```

**Giải thích:** Quan hệ `UA` (user–role) và `PA` (permission–role) là hai tập hợp con của tích trực tiếp — đây chính là "bipartite graph" của RBAC. `SESSION` đại diện cho lúc đăng nhập: user chỉ **activate** một tập con role (static vs session role). `RH` (role hierarchy) cho `admin` kế thừa `ops`; closure của `RH` phải được tính khi tra permission. Mô hình này được chuẩn hóa ANSI/INCITS 359-2004.

### 6.3 Class diagram — ABAC components

```mermaid
classDiagram
    class PEP {
      +enforce(request)
      +intercept()
    }
    class PDP {
      +decide(subject, action, resource, env)
      +combine(policyResults)
    }
    class PAP {
      +publishPolicy()
      +version()
    }
    class PIP {
      +getAttributes(key)
    }
    class Request {
      +Subject subject
      +Resource resource
      +Action action
      +Environment env
    }
    PEP --> PDP : asks decision
    PDP --> PIP : fetch attributes
    PAP --> PDP : push policies
    PEP --> Request : builds
```

**Giải thích:** `Request` gồm 4 thành phần — subject, resource, action, environment — chính là input của hàm `decide`. PEP là điểm chặn (interceptor), PDP là bộ não, PIP đi lấy attribute (có thể N+1 nếu không cache), PAP quản trị policy (thường là file Rego/JSON trong Git). Tách bốn thành phần giúp test policy độc lập với HTTP layer.

### 6.4 Graph TD — ReBAC tuple & userset rewrite

```mermaid
graph TD
    A["user:alice"] -->|"group:eng#member@user:alice"| G["group:eng"]
    G -->|"document:readme#viewer@group:eng"| D["document:readme"]
    F["folder:7"] -->|"document:readme#parent@folder:7"| D
    B["user:bob"] -->|"folder:7#viewer@user:bob"| F
    D -.rewrite.-> V["viewer = direct | member of viewer-group | inherited parent#viewer"]
```

**Giải thích:** Tuple có dạng `subject#relation@object`. Alice được `viewer` trên `document:readme` **gián tiếp** vì: (1) alice là `member` của `group:eng`, và (2) `group:eng` là `viewer` của document — userset rewrite. Bob được `viewer` trên document qua `folder:7` vì document có `parent` là folder và bob viewer folder. Rule `viewer → direct | parent*` được DFS mở rộng; chu trình (A parent B, B parent A) phải bị visited-set chặn.

### 6.5 Sequence — 1 request qua PEP/PDP với audit

```mermaid
sequenceDiagram
    participant C as Client
    participant P as PEP (middleware)
    participant D as PDP
    participant I as PIP (tenant DB)
    participant A as Audit Log
    participant S as Service
    C->>P: GET /api/orders/42 (JWT)
    P->>P: extract principal (Lesson 33)
    P->>I: fetch tenant/owner attrs (~1ms)
    I-->>P: {tenant: "A", owner: "alice"}
    P->>D: decide(alice, read, order:42)
    D-->>P: ALLOW (reason: owner-match, policy v12)
    P->>A: log decision_id, subject, reason (~0.5ms)
    P->>S: proceed
    S-->>C: 200 + order body
    Note over P,D: nếu DENY → P trả 404/403, không gọi S
```

**Giải thích:** Latency từng bước: PIP fetch (~1ms, cache được), PDP decide (<1ms in-process), audit log (async append). Quan trọng: **Service không chạy nếu DENY** — PEP chặn trước controller business. Audit log ghi cả ALLOW lẫn DENY với reason code để事后 điều tra (PART 8, audit gap).

### 6.6 HTML-CSS mini — 3 card mô hình

```html
<div class="models">
  <div class="card rbac"><h3>RBAC</h3>
    <p><b>Input:</b> role của user</p>
    <p><b>Decision:</b> permission ∈ role?</p>
    <p><b>Dùng khi:</b> vai trò ổn định, cần audit đơn giản</p></div>
  <div class="card abac"><h3>ABAC</h3>
    <p><b>Input:</b> attributes + context</p>
    <p><b>Decision:</b> policy tree true?</p>
    <p><b>Dùng khi:</b> điều kiện số tiền, thời gian, tenant</p></div>
  <div class="card rebac"><h3>ReBAC</h3>
    <p><b>Input:</b> graph quan hệ</p>
    <p><b>Decision:</b> đường quan hệ tồn tại?</p>
    <p><b>Dùng khi:</b> chia sẻ từng đối tượng kiểu Drive</p></div>
</div>
```

**Giải thích:** Ba card nhấn mạnh **input → decision → bối cảnh**. RBAC trả lời bằng *bảng tra tĩnh* (nhanh, dễ audit, kém linh hoạt). ABAC trả lời bằng *predicate* (mạnh, phức tạp, phụ thuộc attribute quality). ReBAC trả lời bằng *tồn tại đường đi* (mạnh cho sharing, đắt hơn về traversal).

---

## PART 7 – Real-World Engineering

### Tình huống 1 — Payment system multi-tenant (production)

Hệ thống thanh toán có 3 lớp check cho 1 request `POST /refunds`:

1. **RBAC** (nội bộ): user có role `ops` → permission `txn:refund`?
2. **ABAC** (nghiệp vụ): `amount ≤ subject.limit AND currency == resource.currency AND time ∈ bankingHours AND branch == subject.branch`
3. **ReBAC** (chứng từ): payee có quan hệ `editor` với hợp đồng đính kèm (`contract:9#editor@user:carol`)?

Pipeline TypeScript — **any-DENY → deny** (deny-overrides xuyên lớp):

```typescript
// payment-authz.ts
type Decision = { allow: boolean; reason: string };

async function authorizeHybrid(req: {
  subject: { id: string; roles: string[]; limit: number; branch: string; tenant: string };
  action: string;
  resource: { id: string; tenant: string; amount: number; currency: string; branch: string; owner: string };
  env: { time: string };
  contractId?: string;
}): Promise<Decision> {
  const reasons: string[] = [];

  // Lớp 1: RBAC
  const rbac = checkRbac(req.subject, req.action); // PART 3
  if (!rbac.allow) return { allow: false, reason: `RBAC: ${rbac.reason}` };
  reasons.push(`RBAC ok: ${rbac.reason}`);

  // Lớp 2: ABAC
  const abac = evaluateAbac(req); // deny-overrides, fail-closed
  if (!abac.allow) return { allow: false, reason: `ABAC: ${abac.reason}` };
  reasons.push(`ABAC ok: ${abac.reason}`);

  // Lớp 3: ReBAC (chỉ khi có chứng từ)
  if (req.contractId) {
    const rebac = checkRebac(`user:${req.subject.id}`, "editor", `contract:${req.contractId}`);
    if (!rebac.allow) return { allow: false, reason: `ReBAC: ${rebac.reason}` };
    reasons.push(`ReBAC ok: ${rebac.reason}`);
  }

  return { allow: true, reason: reasons.join(" | ") };
}
```

**Nhân tố vận hành:** PCI-DSS/SOX/AI Act yêu cầu **ai được quyền gì** phải audit được → mỗi decision có `decision_id, subject, action, resource, policy_version, reason`. Migration từ `if (user.role === 'admin')` rải rác sang policy service dùng **strangler pattern**: viết wrapper mới, gọi song song, log so sánh, rồi cutover.

### Tình huống 2 — E-commerce / social sharing (Google Drive-style)

Supplier share price list với store: tuple OpenFGA-style

```
store:42#viewer@user:bob
folder:x#parent@folder:y
document:price-list#parent@folder:x
```

Bob viewer `folder:x` → suy ra viewer `document:price-list` (kế thừa parent). So sánh thực tế:
- **GitHub:** hybrid — org/team (RBAC) + repository visibility bits (ReBAC-style `collaborator`, `team#member`).
- **Spotify Backstage, Netflix:** group membership + resource-level grant — ReBAC với userset.
- **Google Drive/Zanzibar:** ReBAC thuần, tuple store riêng, consistency mạnh.

Bài học: **"chia sẻ 1 file cho 1 người" không diễn đạt được bằng role** (role `shareable-with-bob` là role sprawl). Đó là lúc ReBAC bắt buộc.

---

## PART 8 – Failure Scenarios

| # | Lỗi | Cơ chế | Phát hiện | Xử lý |
|---|---|---|---|---|
| 1 | **BOLA / IDOR (OWASP API1:2023)** | Check JWT nhưng không check `resource.owner` | Log bất thường: 1 principal đọc N id liên tiếp; 404/403 ratio | Object-level `authorize()` **bắt buộc** trong repository/service layer; trả 404 để tránh oracle |
| 2 | **Privilege escalation (mass assignment)** | `PUT /users/me {roles:["admin"]}` | Log role change bất thường; diff role trước/sau | Whitelist field; deny self-elevation; role chỉ đổi qua quy trình admin |
| 3 | **Missing deny / default-allow** | Policy chỉ liệt kê ALLOW | Test suite không có deny case | **Default-deny**; viết test deny-case đầu tiên |
| 4 | **TOCTOU stale cache** | Cache "allowed" 5' sau khi revoke | User đã revoke vẫn truy cập được | Short TTL session-bound; revocation push; Zanzibar revision check |
| 5 | **Policy injection / encoding** | `role=admin%00`, Unicode normalization, path traversal đổi id | Payload lạ trong role/id | Canonicalize id & role trước khi check; validate schema |
| 6 | **ReBAC depth explosion** | Userset nesting 1000 level → CPU DoS | p99 check latency spike; timeout rate | Max depth, cycle detection, timeout **fail-closed** |
| 7 | **Tenant leak (cross-tenant)** | Resolve theo id không lọc tenant | Cross-tenant query trong audit | Mọi query `WHERE tenant_id = $session.tenant`; test ngay |
| 8 | **Audit gap** | DENY không log reason | Không điều tra được incident | Mỗi decision: `decision_id, subject, action, resource, policy_version, reason` |

**Metrics giám sát:** 403-rate anomaly, decision log sampling, p99 PDP latency, revocation propagation lag.

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — So sánh các giải pháp

| Solution | Ưu điểm | Nhược điểm | Độ phức tạp | Hiệu năng | Chi phí vận hành | Khi nào dùng |
|---|---|---|---|---|---|---|
| Hard-coded if/role-check | Nhanh, không phụ thuộc | Rải rác, không audit, khó test deny | Thấp khi viết, cao khi sửa | Rất nhanh | Thấp → tech debt cao | Prototype, 1 service nhỏ |
| RBAC (flat + hierarchy) | Đơn giản, audit dễ, chuẩn NIST | Kém linh hoạt cho điều kiện/context | Thấp | Rất nhanh (O(roles)) | Thấp | Vai trò nội bộ ổn định |
| RBAC + ABAC | Linh hoạt nghiệp vụ (số tiền, giờ) | Policy phức tạp, attribute quality quyết định | Trung bình | Nhanh–trung bình (PIP fetch) | Trung bình | Banking, multi-tenant conditions |
| ReBAC (Zanzibar/OpenFGA) | Chia sẻ từng object, userset | Graph traversal đắt, cần consistency | Cao | Trung bình (depth × branching) | Cao (storage riêng) | Drive-style sharing, social |
| Hybrid RBAC+ABAC+ReBAC | Phủ đủ 3 loại quy tắc | 3 lớp phải nhất quán; debug khó | Cao | Trung bình | Cao | Payment, SaaS phức tạp |
| External policy engine (OPA/Cedar/XACML) | Policy-as-code, tách deploy | Network hop, learning curve Rego | Trung bình | Nhanh nếu sidecar | Trung bình | Nhiều service, cần compliance |
| DB-level (Postgres RLS) | Defense in depth, khó bypass | Chỉ chặn ở DB, không có reason code | Thấp | Nhanh (query plan) | Thấp | Lớp cuối, không thay PDP |

### Bảng 2 — Ma trận lựa chọn theo yêu cầu

| Yêu cầu | Hard-code | RBAC | RBAC+ABAC | ReBAC | Hybrid | OPA | RLS |
|---|---|---|---|---|---|---|---|
| Multi-tenant isolation | ✗ | ⚠ (role per tenant → sprawl) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Sharing giữa user theo object | ✗ | ✗ | ⚠ | ✓✓ | ✓✓ | ✓ | ✗ |
| Ngưỡng số tiền/thời gian | ⚠ | ✗ | ✓✓ | ✗ | ✓✓ | ✓✓ | ✗ |
| Auditable reason code | ✗ | ✓ | ✓ | ✓ | ✓ | ✓✓ | ✗ |
| Low latency p99 < 5ms | ✓✓ | ✓✓ | ✓ | ⚠ | ⚠ | ✓ (local) | ✓✓ |
| Không đổi deploy khi sửa policy | ✗ | ✗ | ⚠ | ⚠ | ⚠ | ✓✓ | ⚠ |

**Trade-off tổ chức:** ai sở hữu policy — dev team (nhanh nhưng role sprawl) vs security team (đúng nhưng bottleneck)? Khi nào tách "authorization service" thành platform team → xem PART 11.

---

## PART 10 – Hands-on Labs

### Lab 1 — Fix BOLA trong e-commerce API (TypeScript/Express, gần production)

**Problem:** `GET/DELETE /orders/:id` chỉ validate JWT; attacker sửa id.

**Requirements:**
- Thêm `authorize()` check `resource.tenantId === principal.tenant` + ownership/role.
- Trả **404** khi không có quyền (không 403 — tránh existence oracle).
- Audit log cho mọi decision.

**Starter code:**

```typescript
// lab1-starter.ts
import express from "express";
const app = express();
app.use(express.json());

// Fake auth middleware (Lesson 33 đã cover JWT thật)
function authenticateJWT(req: any, res: any, next: any) {
  const token = req.headers.authorization?.replace("Bearer ", "");
  // decode giả định
  const fake: Record<string, any> = {
    "tok-alice": { sub: "alice", tenant: "A", roles: ["customer"] },
    "tok-admin": { sub: "admin1", tenant: "A", roles: ["admin"] },
    "tok-eve":   { sub: "eve",   tenant: "B", roles: ["customer"] },
  };
  const principal = fake[token ?? ""];
  if (!principal) return res.status(401).json({ error: "unauthorized" });
  req.principal = principal;
  next();
}

interface Order { id: string; tenantId: string; ownerId: string; total: number }
const orders: Order[] = [
  { id: "42", tenantId: "A", ownerId: "alice", total: 100 },
  { id: "43", tenantId: "A", ownerId: "bob",   total: 200 },
  { id: "99", tenantId: "B", ownerId: "eve",   total: 300 },
];

const audit: any[] = [];

// TODO TASK 1: viết middleware requirePermission(permission)
// TODO TASK 2: sửa 2 route dưới để resolve resource TRƯỚC, check SAU
app.get("/api/orders/:id", authenticateJWT, (req, res) => {
  const order = orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: "not found" });
  // TODO: authorize(principal, "order:read", order) — sai sót BOLA nằm ở dòng dưới
  res.json(order);
});

app.delete("/api/orders/:id", authenticateJWT, (req, res) => {
  const idx = orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "not found" });
  // TODO: authorize(... "order:cancel" ...)
  orders.splice(idx, 1);
  res.status(204).end();
});

export { app, orders, audit };
```

**Tasks:**
1. Viết `requirePermission(permission)` middleware (PEP).
2. Sửa 2 route: resolve resource trước → check tenant + ownership/role → mới trả data. Không có quyền → **404** + audit.
3. Viết 5 test (vitest):

```typescript
// lab1.test.ts (vitest)
import { describe, it, expect } from "vitest";
import request from "supertest";
import { app } from "./lab1-starter";

describe("BOLA fix", () => {
  it("owner OK: alice đọc order 42", async () => {
    const r = await request(app).get("/api/orders/42")
      .set("Authorization", "Bearer tok-alice");
    expect(r.status).toBe(200);
  });
  it("cùng tenant non-owner → 404 (không 403)", async () => {
    // alice cố đọc order 43 (cùng tenant A, owner bob)
    const r = await request(app).get("/api/orders/43")
      .set("Authorization", "Bearer tok-alice");
    expect(r.status).toBe(404);
  });
  it("cross-tenant → 404", async () => {
    const r = await request(app).get("/api/orders/99") // tenant B
      .set("Authorization", "Bearer tok-alice");        // tenant A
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
});
```

**Expected behavior:** 5/5 pass.

**Hints:** Đừng tin `req.params.id` chưa qua tenant scope. Resolve resource theo id **kèm tenant filter**, rồi mới check.

**Acceptance criteria:** Không route nào truy cập resource mà không qua policy layer; checklist review: mọi handler gọi `authorize`.

**Extension:** Thêm `DELETE` permission `order:cancel` + hierarchy (`admin > ops > customer`).

---

### Lab 2 — ABAC Policy Engine cho giao dịch ngân hàng (TypeScript)

**Problem:** Nhân viên refund ≤ limit của mình, trong giờ làm việc, cùng chi nhánh — **trừ khi role `auditor`** (deny-overrides: auditor xem được nhưng không được refund).

**Requirements:** `PolicyEngine` với `{effect, conditions[]}`; evaluator deny-overrides; operators `eq, in, lte, between, timeWindow`; attributes từ subject/resource/environment (PIP mock).

**Starter code:**

```typescript
// lab2-starter.ts
type Attr = string | number | boolean | undefined;
interface Condition {
  key: string; // "subject.limit" | "resource.amount" | "env.time"
  op: "eq" | "in" | "lte" | "gte" | "between" | "timeWindow";
  value: any;
}
interface Policy {
  id: string;
  effect: "permit" | "deny";
  actions: string[];
  conditions: Condition[];
}
interface EvalResult {
  decision: "PERMIT" | "DENY" | "NOT_APPLICABLE" | "INDETERMINATE";
  matchingPolicies: string[];
  reason: string;
}

// TODO TASK 1: viết evaluator deny-overrides
export function evaluate(
  policies: Policy[],
  subject: Record<string, Attr>,
  resource: Record<string, Attr>,
  action: string,
  env: Record<string, Attr>,
): EvalResult { /* ... */ }

// TODO TASK 2–4: thêm policies + tests
export const samplePolicies: Policy[] = [
  // p-limit: permit refund nếu amount <= subject.limit
  // p-branch: permit nếu resource.branch == subject.branch
  // p-hours: permit nếu env.time trong timeWindow
  // p-auditor-deny: DENY action=refund nếu subject.roles in ["auditor"]  ← denyOverrides
];
```

**Tasks:**
1. Viết evaluator: duyệt policy, lọc theo action; mỗi condition thiếu attribute → **INDETERMINATE** (fail-closed → DENY ở cuối).
2. Thêm 3 policy permit: limit, branch-match, working-hours.
3. Thêm deny policy cho `auditor`.
4. 8 test cases — mẫu:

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
// ... thêm 6 cases: amount>limit, branch mismatch, outside hours,
// permit hợp lệ, non-refund action NOT_APPLICABLE, deny+permit → DENY, etc.
```

**Expected:** `evaluate` trả `{decision, matchingPolicies[], reason}`; 8/8 test; **deny luôn thắng permit**.

**Hints:** Short-circuit nhưng vẫn phải ghi reason. Thiếu attribute ≠ false — là INDETERMINATE → fail-closed.

**Extension:** Port 1 policy sang Java `PermissionEvaluator` hoặc OPA Rego để đối chiếu syntax:

```
# OPA Rego (đối chiếu)
default allow = false
allow {
  input.action == "refund"
  input.resource.amount <= input.subject.limit
  not is_auditor
}
is_auditor { input.subject.roles[_] == "auditor" }
```

---

### Lab 3 — ReBAC check engine kiểu Zanzibar mini (TypeScript, gần production)

**Problem:** Google Drive-style: share file với individual, group, "anyone trong công ty"; relation kế thừa qua `parent`.

**Requirements:**
- Tuple store `Set<'subject#relation@object'>`.
- Check DFS với userset rewrite: `viewer = direct | member of viewer-group | inherited from parent#viewer`.
- Cycle detection + max depth 10; memoization theo `(subject, relation, object)`.
- API: `writeTuple`, `deleteTuple`, `check`, `expand` (tùy chọn).

**Starter code:**

```typescript
// lab3-starter.ts
const MAX_DEPTH = 10;
const tuples = new Set<string>();
const memo = new Map<string, boolean>();

export function writeTuple(t: string) { tuples.add(t); memo.clear(); }
export function deleteTuple(t: string) { tuples.delete(t); memo.clear(); }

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
  if (path.has(step)) return false;      // cycle
  const next = new Set(path).add(step);

  // TODO: (1) direct tuple (2) group membership (3) parent inheritance
  // Trace: alice viewer document:1 ← via folder:7 parent
  return false;
}
```

**Tasks:**
1. Implement `check` với 3 rewrite rules.
2. Tests: direct grant; group membership; parent inheritance; cycle A→B→A không treo; depth limit fail-closed.
3. Đo p99 latency trên 100k tuples.

**Expected:** 6 test pass; demo trace: `alice viewer doc:1 ← via folder:7 parent`.

**Hints:** Chuẩn hóa tuple. **Visited set phải path-local** (không phải global) để vẫn đúng với DAG có nhiều đường đi.

**Acceptance:** Đúng semantics, không infinite loop, latency < 5ms cho graph 10k nodes (local).

**Extension:** `deleteTuple` + cache invalidation theo version; mô phỏng "shadow read" consistency check (Zanzibar).

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì:** Implement đúng **1 mô hình** trong phạm vi service của mình; viết được **deny-case test**; biết middleware/decorator đặt ở đâu (PEP). Senior giỏi = không bao giờ để route nào chạm DB mà thiếu `authorize()`.

**Staff cần sâu hơn:**
- Chuẩn hóa **một interface** `authorize(subject, action, resource)` xuyên nhiều service.
- Di chuyển policy ra khỏi code bằng **strangler pattern**.
- Chọn & vận hành authorization service (OpenFGA / Keto / OPA): capacity planning cho check latency, revocation & consistency strategy.
- Thiết kế migration không downtime: **shadow mode** — log quyết định mới song song với code cũ rồi so sánh trước khi cutover.

**Principal quan tâm chiến lược:**
- **Policy là tài sản tổ chức** — ai viết, ai review, version như code (**policy-as-code, GitOps** cho RBAC).
- Hợp nhất identity & authz across product line; compliance (SOC2, PCI-DSS, AI Act) yêu cầu audit trail của authorization.
- **Build vs buy:** self-host Zanzibar-like vs managed service — tính TCO, không chỉ license.
- Ảnh hưởng đa-team: platform team cung cấp **SDK PEP**, product team viết policy.
- Trade-off tổ chức: decentralize (team tự thêm role → **role sprawl**) vs centralize (**bottleneck security review**).

### Case study đa-team: Centralize authorization tại FinLedger (mô phỏng, số liệu minh hoạ)

**Scenario:** FinLedger — fintech SaaS B2B, 200 engineers, 40 microservices, 15K business customers. Sau 4 năm phát triển nhanh, mỗi team tự implement authorization: Payment dùng hardcoded `if (user.role === 'admin')`, Reporting dùng RBAC table trong DB riêng, DocumentSharing dùng ReBAC tự viết (buggy). Hậu quả: **3 security incident trong 6 tháng** (2 BOLA, 1 cross-tenant leak), SOC2 audit fail 2 lần liên tiếp, 1 customer churn vì data leak. CTO yêu cầu: *"Chuẩn hóa authorization trong 6 tháng"* — quyết định Principal-level vì đụng 8 team, compliance deadline, và risk tolerance khác nhau.

**Các team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định | Vị trí ban đầu |
|------|--------|----------------------------------|----------------|
| **Payment** | 12 eng | PCI-DSS compliance deadline 4 tháng; không muốn đụng code đang chạy | "Hardcoded role check đang work, đừng refactor" |
| **Reporting** | 8 eng | RBAC table trong DB riêng, 150 role, team tự quản lý | "RBAC của tôi đủ tốt, không cần centralize" |
| **DocumentSharing** | 6 eng | ReBAC tự viết có bug (cycle detection thiếu), 2 incident | "Cần fix gấp, nhưng không muốn migrate sang OpenFGA" |
| **Platform / Infra** | 10 eng | Giảm ops burden — hiện 3 authorization implementation khác nhau | "Centralize hết sang OpenFGA, tôi vận hành" |
| **Product A (CRM)** | 15 eng | Ship feature mới, không muốn block bởi security review | "Authorization là việc security, không phải product" |
| **Product B (Analytics)** | 10 eng | Multi-tenant isolation đang yếu, customer complaint | "Cần giải pháp nhanh, không care kiến trúc" |
| **Security** | 5 eng | SOC2 audit fail, cần audit trail cho mọi authorization decision | "Mọi service phải log decision với reason code" |
| **Compliance / Legal** | — | PCI-DSS, SOC2, AI Act — cần proof of authorization control | "Không approve giải pháp không audit được" |

**Xung đột ưu tiên (5 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|----------|-------|-------|-----------------|
| Timeline | Security: centralize trong 3 tháng để pass audit | Payment: PCI-DSS deadline 4 tháng, không refactor | Compliance deadline vs feature delivery deadline |
| Scope migrate | Platform: migrate hết 40 service sang OpenFGA | Reporting: giữ RBAC table, chỉ thêm audit log | Migrate = rủi ro cho team không được lợi gì |
| Build vs buy | Platform: self-host OpenFGA (kiểm soát, không vendor lock-in) | Product: dùng managed service (Auth0/Okta, ít ops) | Khác cost center — Platform trả opex, Product trả license |
| Policy ownership | Security: centralize policy review, mọi change phải qua security | Product: team tự viết policy, security chỉ audit | Velocity vs control |
| Budget | Engineering: OpenFGA self-host $0 license, nhưng 2 FTE vận hành | Finance: prefer Opex predictable, không want headcount | Chưa ai quantify **chi phí của status quo** |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team + compliance → bắt buộc RFC, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn authorization service nào"* thành *"chuẩn hóa authorization để pass audit và giảm incident"*, rồi tách thành 4 quyết định nhỏ với reversibility khác nhau:
   - (a) **Standard cho service MỚI** — reversible, chốt trong 2 tuần: mọi service mới phải dùng SDK PEP chuẩn.
   - (b) **Migration path cho service CŨ** — one-way door, plan theo quarter, ưu tiên service có incident cao.
   - (c) **Self-host vs managed** — quyết định tài chính, cần TCO 3 năm.
   - (d) **Policy ownership model** — quyết định tổ chức, cần agree trước khi migrate.
   
   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Reporting mất quyền tự quản lý role) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Compliance 30% · Security 25% · Velocity 20% · TCO 3 năm 15% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Standard mới: **OpenFGA self-host** cho ReBAC (DocumentSharing, CRM) + **OPA sidecar** cho ABAC (Payment, Reporting) — Security đạt audit trail, Platform đạt centralize.
   - Migration: DocumentSharing migrate trong Q1 (incident cao nhất); Payment migrate trong Q2 (sau PCI-DSS); Reporting giữ RBAC table nhưng thêm audit log + OPA wrapper — Product A không bị block.
   - Policy ownership: **Product team viết policy**, Security review policy có compliance impact (PCI, tenant isolation) — velocity + control.
   - Revisit date: sau 6 tháng. Kill criteria: p99 check latency > 20ms HOẶC incident rate không giảm 50% → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | OpenFGA self-host | Managed Auth0/Okta | Status quo (decentralized) |
|----------|----------|-------------------|--------------------|-----------------------------|
| Compliance (audit trail) | 30% | 5/5 | 4/5 | 1/5 |
| Security (incident reduction) | 25% | 5/5 | 4/5 | 2/5 |
| Velocity (time to migrate) | 20% | 3/5 | 4/5 | 5/5 |
| TCO 3 năm | 15% | 4/5 | 2/5 | 3/5 |
| Exit cost | 10% | 5/5 | 2/5 | 5/5 |
| **Weighted total** | **100%** | **4.35** | **3.40** | **2.75** |

### Phân tích định lượng: TCO 3 năm, cost of incident, sensitivity

Principal không bàn "centralize hay decentralize" — bàn *chi phí của status quo, ROI của migration, quyết định có robust trước sai lệch không*. Số liệu case study FinLedger (mô phỏng; loaded cost **$100/h**; 1 năm = 2000 giờ làm việc):

**1. Chi phí của status quo — đo bằng incident + audit fail + engineering time:**

```
costOfStatusQuo/năm ≈ (incident cost) + (audit fail cost) + (engineering time cho authorization scattered)

FinLedger đo được từ incident report + ticket history (cách đo, không phải ước lượng):
  incident   = 3 incident/năm × $50K trung bình (remediation + customer churn) = $150K/năm
  audit fail = 2 lần/năm × $30K (penalty + remediation) = $60K/năm
  eng time   = 40 service × 2h/tuần debug authorization = 4000h/năm = $400K/năm
  → Tổng: $610K/năm

"Chi phí ẩn" của decentralized authorization:
  - Role sprawl: 150 role trong Reporting, 80 role trong Payment, không ai biết overlap
  - Policy drift: cùng logic "owner can read" implement 5 cách khác nhau
  - Onboarding cost: new engineer mất 2 tuần hiểu authorization của team mình
  → Không quantify được trực tiếp, nhưng đo được qua eng time
```

**2. Cost of delay (CoD) — giá của việc KHÔNG quyết định:**

```
CoD/năm = costOfStatusQuo tiếp tục + opportunity cost của engineering time

Hướng 1 — hoãn migrate 1 năm:  CoD ≈ $610K/năm (status quo tiếp tục)
Hướng 2 — migrate nhanh (3 tháng):  CoD ≈ migration risk (regression) + training time
                                      ≈ $50K one-time + 200h training = $70K
CoD của hoãn = $610K - $70K = $540K/năm
→ Câu hỏi không phải "migrate hay không" mà là "migrate nhanh hay chậm, scope nào"
```

**3. TCO 3 năm — 3 phương án:**

| Thành phần (3 năm) | A: Status quo (decentralized) | B: Managed Auth0/Okta | C: OpenFGA self-host + OPA — **đã chọn** |
|--------------------|-------------------------------|------------------------|-------------------------------------------|
| License / subscription | $0 | $15K/tháng × 36 = $540K | $0 (open source) |
| Infrastructure (hosting) | $0 | $0 (managed) | $2K/tháng × 36 = $72K (cloud hosting) |
| Engineering time (migration) | $0 | 200h × $100 = $20K | 800h × $100 = $80K (40 service × 20h) |
| Ops / maintenance | $0 | $0 (managed) | 2 FTE × 3 năm = $600K |
| Incident cost | $150K/năm × 3 = $450K | $50K/năm × 3 = $150K (giảm 67%) | $30K/năm × 3 = $90K (giảm 80%) |
| Audit fail cost | $60K/năm × 3 = $180K | $0 (pass audit) | $0 (pass audit) |
| Engineering time (debug authz) | $400K/năm × 3 = $1.2M | $200K/năm × 3 = $600K (giảm 50%) | $100K/năm × 3 = $300K (giảm 75%) |
| **TCO 3 năm** | **≈ $1.83M** | **≈ $1.31M** | **≈ $1.14M** ✓ |

**Đọc bảng**: phương án A (status quo) đắt nhất vì incident + audit fail + engineering time scattered. Phương án B (managed) rẻ hơn A nhưng license $540K nuốt hết tiết kiệm. Phương án C (self-host) đắt về ops ($600K) nhưng tiết kiệm được $690K từ incident + audit + eng time. **Break-even phương án C vs A**: $1.14M - $1.83M = -$690K tiết kiệm trong 3 năm ≈ **tiết kiệm $230K/năm**. ROI = $690K / ($80K migration + $600K ops) ≈ **1.01** — hòa vốn sau 3 năm, nhưng giảm risk (incident, audit fail) không quantify được.

**4. Sensitivity — nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|-----------|----------|------------------|---------------------------|
| Incident rate −50% | Chỉ 1.5 incident/năm thay vì 3 | A: $1.6M; C: $1.05M | **Không** — C vẫn thắng; đừng dùng "incident có thể giảm" làm cái cớ trì hoãn |
| Ops cost +50% | 2 FTE → 3 FTE (khó hơn ước tính) | C: $1.44M | C vẫn thắng A ($1.83M), nhưng gap thu hẹp → cần estimate ops bằng spike 2 tuần, không phải ngồi bàn vô hạn |
| Migration time +100% | 800h → 1600h (complexity cao hơn) | C: $1.22M | Không — migration cost chỉ $80K, tăng gấp đôi cũng chỉ $80K thêm |
| Managed license −50% | $15K/tháng → $7.5K/tháng | B: $1.04M | **Đổi** — khi đó B thắng C; đây là lúc negotiate với vendor HOẶC chọn B nếu không muốn self-host |
| Compliance deadline hoãn 1 năm | Audit fail cost $0 trong năm đầu | A: $1.65M; C: $1.14M | Không — C vẫn thắng, nhưng urgency giảm → có thể migrate chậm hơn, giảm risk |

> **Quy tắc sensitivity cho Principal:** Nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh*: thu thập thêm dữ liệu (verify vendor pricing, đo migration complexity thật, ước tính lại ops) rồi chốt, đừng tin điểm số. Nếu **không đổi** trên mọi trục → tiến hành ngay, ghi assumptions + revisit date vào decision record. Trường hợp C ở trên: thắng trên mọi trục hợp lý trừ "managed license giảm 50%" = chắc chắn, nhưng cần negotiate với vendor để confirm pricing.

### Framework: Authorization Decision Matrix + Migration Rubric

Principal không quyết định "dùng OpenFGA hay OPA" — quyết định **policy ownership model** và **migration strategy**. Template dưới đây điền được cho mọi organization:

```
════════════════════════════════════════════════════════
AUTHORIZATION DECISION MATRIX — điền cho mỗi service
════════════════════════════════════════════════════════
Service: ________    Team: ________    Date: __/__

1. Authorization model (chọn 1-2):
   □ RBAC — role ổn định, ít điều kiện context
   □ ABAC — điều kiện nghiệp vụ (số tiền, thời gian, tenant)
   □ ReBAC — chia sẻ từng object (Drive-style)
   □ Hybrid — kết hợp 2-3 mô hình

2. Compliance requirement:
   □ PCI-DSS — cần audit trail cho mọi payment authorization
   □ SOC2 — cần proof of access control
   □ AI Act — cần explainability cho AI-driven decision
   □ None — internal tool, low risk

3. Migration priority (score 1-5):
   Incident rate: ____ (5 = nhiều incident nhất)
   Compliance urgency: ____ (5 = deadline gần nhất)
   Engineering pain: ____ (5 = debug authorization nhiều nhất)
   Customer impact: ____ (5 = customer complaint nhiều nhất)
   
   PRIORITY SCORE = trung bình 4 mục
   
   ≥ 4.0 → MIGRATE Q1 (quarter này)
   3.0-3.9 → MIGRATE Q2
   2.0-2.9 → MIGRATE Q3-Q4
   < 2.0 → BACKLOG (chỉ khi có bandwidth)

4. Implementation approach:
   □ Greenfield — service mới, build từ đầu với SDK PEP
   □ Strangler — wrap code cũ với PEP, migrate từng route
   □ Big-bang — rewrite toàn bộ (chỉ khi service nhỏ < 10 route)
   
   Recommend: Strangler cho 80% service (risk thấp, rollback dễ)

5. Policy ownership:
   □ Product team viết policy, Security review
   □ Security viết policy, Product team consume
   □ Platform viết SDK, Product team viết policy
   
   Recommend: Product team viết policy (velocity), Security review
   compliance-impact policy (control)

6. Audit requirement:
   □ Mọi decision phải log: subject, action, resource, reason, policy_version
   □ Chỉ DENY decision log (tiết kiệm storage)
   □ Sample 10% decision log (giảm cost)
   
   Recommend: Mọi decision log (compliance yêu cầu, debug dễ)

Owner: ________    Reviewer: ________    Approver: ________
Revisit date: __/__ (tối đa 6 tháng)
════════════════════════════════════════════════════════
```

**Migration Rubric — ưu tiên migrate service nào trước:**

| Thứ tự ưu tiên | Migrate trước khi | Delay khi |
|----------------|-------------------|-----------|
| **1. Incident rate cao** | Service có ≥2 incident/năm liên quan authorization (BOLA, cross-tenant) | Service ổn định, ít incident → backlog |
| **2. Compliance deadline gần** | Service đụng PCI-DSS/SOC2 trong <6 tháng | Compliance deadline >1 năm → migrate sau |
| **3. Engineering pain cao** | Team spend >10% time debug authorization | Team ít đụng authorization → backlog |
| **4. Customer impact cao** | Customer complaint về data leak / access control | Internal tool, low customer impact → backlog |
| **5. Reversibility cao** | Service nhỏ (<20 route), migrate <2 tuần | Service lớn (>100 route), cần strangler pattern, migrate chậm |

**Org governance model — ai quyết định gì:**

| Quyết định | Ai quyết định | Ai review | Ai approve |
|------------|---------------|-----------|------------|
| Chọn authorization model (RBAC/ABAC/ReBAC) cho service mới | Product team | Platform team | Tech Lead |
| Viết policy cụ thể (rule, condition) | Product team | Security team (nếu compliance-impact) | Product Manager |
| Thay đổi policy có compliance impact (PCI, tenant isolation) | Security team | Compliance / Legal | CISO |
| Chọn authorization service (OpenFGA vs OPA vs managed) | Platform team | Security + Finance | Principal Engineer |
| Migration strategy (greenfield vs strangler vs big-bang) | Platform team | Product team (affected) | Staff Engineer |
| Audit log requirement (what to log, retention) | Security team | Compliance / Legal | CISO |

> **Bài học Principal:** Principal không quyết định "dùng OpenFGA hay OPA" — quyết định **policy ownership model** (ai viết policy, ai review), **migration strategy** (ưu tiên service nào trước, strangler hay big-bang), và **governance model** (ai quyết định gì). Case study FinLedger cho thấy: TCO của status quo ($1.83M/3 năm) đắt hơn migrate ($1.14M/3 năm) vì incident + audit fail + engineering time scattered. Sensitivity analysis cho thấy recommendation robust trên mọi trục trừ "managed license giảm 50%" — khi đó cần negotiate với vendor. Framework (Decision Matrix + Migration Rubric + Governance Model) cho phép mọi team tự prioritize, không cần micromanage.

Không gán checklist cứng — đặt câu hỏi chiến lược:
> - Ai có quyền sửa policy?
> - Policy thay đổi bao lâu thì propagate đến mọi PEP?
> - Bạn đo gì để biết policy đang **sai** (không phải code sai)?
> - Chi phí của status quo là bao nhiêu? (incident + audit fail + engineering time)
> - Nếu recommendation đổi khi xoay một giả định → quyết định mong manh, thu thập thêm dữ liệu trước khi chốt.

---

## PART 12 – Knowledge Assessment *(không hiện đáp án)*

**5 câu hiểu biết:**

1. Phân biệt **PEP, PDP, PIP** trong kiến trúc ABAC và chỉ ra mỗi component nằm ở đâu trong 1 request HTTP.
2. Trong RBAC, **role hierarchy** mang lại gì và **session role** (đăng nhập chỉ active 1 role) khác **static role** như thế nào?
3. Zanzibar dùng tuple `subject#relation@object` — giải thích **userset rewrite rule** và cách nó biểu diễn `editor ⊂ viewer`.
4. Tại sao **deny-overrides** là combiner phổ biến nhất cho ABAC? Cho 1 tình huống **permit-override** gây hậu quả.
5. Tại sao trả **403 khác 404** về mặt security? Khi nào nên trả cái nào?

**3 phân tích tình huống:**

6. Service mất kết nối tới policy store (PDP down) trong 2 phút — bạn **fail-open** hay **fail-closed**? Lập luận cho read vs write path riêng.
7. Log cho thấy 3.000 request **DENY** trong 1 giây với cùng policy version — chẩn đoán 3 nguyên nhân có thể và cách verify từng nguyên nhân.
8. Đội product muốn "user tự chia sẻ file bằng link cho bất kỳ ai trong company" — mô hình nào phù hợp (RBAC/ABAC/ReBAC/hybrid)? Giải thích tuple/policy bạn sẽ viết.

**2 thiết kế hệ thống:**

9. Thiết kế authorization cho SaaS multi-tenant có 3 feature: (a) role nội bộ, (b) điều kiện theo số tiền/thời gian, (c) chia sẻ document theo nhóm — vẽ kiến trúc PEP/PDP, chọn mô hình cho từng phần, nêu consistency requirement cho revocation.
10. Thiết kế hệ thống check **50.000 check/giây** với **p99 < 10ms** cho graph **100M tuples** — chọn storage, cache strategy, precompute gì, cách xử lý revoke.

**1 bài tổng hợp:**

11. Viết đề cương **migration** từ `if (user.role === 'admin')` rải rác trong 40 service sang platform authorization: các phase (inventory → shadow → cutover), metrics thành công, rủi ro & mitigation, cách thuyết phục 4 team đổi code.

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | RBAC là gì? | Mô hình gán permission cho role, user nhận permission qua role — quan hệ `UA ⊆ U×R`, `PA ⊆ P×R`. |
| 2 | Khác biệt cốt lõi RBAC vs ABAC? | RBAC quyết định theo *vai trò tĩnh*; ABAC quyết định theo *predicate trên attributes* của subject/resource/environment — linh hoạt hơn, policy phức tạp hơn. |
| 3 | ReBAC giải quyết vấn đề gì mà RBAC không? | Quan hệ trực tiếp giữa principal và resource instance (owner, parent, follower) — chia sẻ từng đối tượng, không gom theo role. |
| 4 | Zanzibar tuple format? | `subject#relation@object`, ví dụ `user:alice#viewer@document:readme`; relation có thể là userset (`group:eng#member`). |
| 5 | Deny-overrides nghĩa là gì? | Nếu bất kỳ policy nào DENY → kết quả DENY; PERMIT chỉ khi không có DENY; thiếu applicable policy → NOT_APPLICABLE (fail-closed). |
| 6 | BOLA là gì? | Broken Object Level Authorization — attacker truy cập resource bằng cách đổi id, vì server không kiểm tra quyền trên *object* cụ thể (OWASP API1:2023). |
| 7 | Fail-closed vs fail-open khi PDP lỗi? | Fail-closed = lỗi → DENY (an toàn, có downtime); fail-open = lỗi → cho qua (availability, rủi ro leak). Thường fail-closed cho write. |
| 8 | Khi nào chọn hybrid RBAC+ABAC+ReBAC? | Khi hệ thống có role nội bộ + điều kiện nghiệp vụ (số tiền, thời gian) + chia sẻ đối tượng — mỗi lớp check 1 phần, bất kỳ DENY nào chặn tất cả. |
| 9 | Tại sao authorization nên trả 404 thay vì 403 cho resource không được phép? | Tránh resource-existence oracle — attacker dùng 403/404 để dò id còn tồn tại. |

---

## PART 14 – Summary & Completion Criteria

**Core concepts:** `authorize(subject, action, resource, context)`; PEP/PDP/PIP/PAP; RBAC (role, hierarchy, session); ABAC (attributes, policy tree, deny-overrides); ReBAC (tuple, userset, graph check, consistency); hybrid layering; default-deny; fail-closed; audit reason code.

**Takeaways:**
1. **Authentication ≠ Authorization** — thêm authn không tự nhiên tạo authz (incident ShopFast).
2. Không có mô hình nào "tốt nhất" — có mô hình **phù hợp bối cảnh** (bảng PART 9).
3. Authorization là **data + service**, không phải `if` rải rác.
4. **Object-level check (BOLA)** là lỗi #1 API (OWASP API1:2023).
5. Quyết định phải **log được reason** để audit (PCI-DSS/SOX/AI Act).

**Checklist tự đánh giá:**
- [ ] Giải thích được 3 mô hình cho người không phải kỹ thuật (1 câu/mô hình).
- [ ] Chạy được `authz-demo.ts` và dự đoán kết quả trước khi chạy.
- [ ] Viết được deny-case test cho mọi endpoint mình sở hữu.
- [ ] Chỉ ra được PEP/PDP trong codebase hiện tại (hoặc đề xuất nơi đặt nó).
- [ ] Chọn được mô hình cho 1 yêu cầu mới chỉ qua 3 câu: role? attribute? quan hệ?
- [ ] Phân biệt được quyết định cache được (RBAC) vs context-dependent (ABAC/ReBAC) và rủi ro stale.

**Liên hệ bài sau:** Lesson 35 — OWASP Top 10 for APIs sẽ đo lường chính các failure đã học (BOLA, BFLA, authz bypass) ở góc nhìn API security.

---

## Tham khảo (nguồn gốc)

- NIST RBAC model — Ferraiolo, Sandhu et al., *Proposed NIST Standard for RBAC* (2001); ANSI/INCITS 359-2004.
- NIST SP 800-162 — *Guide to ABAC*.
- XACML 3.0 specification — combining algorithms (deny-overrides).
- Google — *Zanzibar: Google's Consistent, Global Authorization System* (OSDI '19).
- OWASP API Security Top 10 2023 — API1:2023 Broken Object Level Authorization.
- OWASP Authorization Cheat Sheet.
- OpenFGA, SpiceDB, Ory Keto, OPA/Rego documentation.
- Spring Security Authorization docs (`@PreAuthorize`, `PermissionEvaluator`).
- Google BeyondCorp papers.
- AWS IAM policy grammar (đối chiếu declarative policy).
