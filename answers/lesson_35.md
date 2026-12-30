# Answer Key — Lesson 35: API Security — OWASP API Top 10

> Nguồn: `lessons/stage-05/lesson_35.html` (Stage 5 · Module Security · Lesson 35).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), gợi ý/đáp án chi tiết + rubric cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Vì sao OWASP 2023 tách BOLA (API1) thành mục riêng thay vì gộp vào Broken Access Control như Web Top 10 2021?**

- **BOLA (API1) = Broken Object Level Authorization**: attacker sửa ID trong request để truy cập object không thuộc về mình (IDOR). Đây là lỗ hổng **object-level** — check "có quyền với object này không".
- **Web Top 10 2021 gộp mọi thứ vào Broken Access Control (A01)** — quá rộng, không chỉ ra được lớp (function-level vs object-level) hay cách fix cụ thể.
- **Lý do tách riêng trong API Security Top 10**:
  1. **Prevalence**: BOLA là lỗ hổng #1 suốt 2 lần khảo sát OWASP API (2019, 2023) — phổ biến nhất trong incident thực tế.
  2. **Cơ chế tấn công đặc thù của API**: SPA/microservice tách auth khỏi data access layer → logic "có quyền với object này" thường bị bỏ sót. Attacker giao tiếp bằng request thuần (không cần UI) → mọi logic ẩn sau nút bấm đều lộ.
  3. **Khác biệt về fix**: BOLA fix bằng ownership check tại data/service layer; Broken Function Level (API5) fix bằng method-level/role check. Gộp chung → checklist chung chung, không actionable.
  4. **Programmatic interface**: API bị automate attack (brute-force, enumeration) — Web app có rate limit/WAF chặn sớm hơn, API cần checklist riêng cho automation abuse.
- **Tóm lại**: tách BOLA ra riêng vì nó là rủi ro phổ biến nhất, có cơ chế/exploit/fix đặc thù của API, và Web Top 10 gộp chung mất khả năng actionable.

**Câu 2 — Phân biệt excessive data exposure (API3) với mass assignment — mỗi loại leak/ghi gì?**

- Cả hai đều là **Broken Object Property Level Authorization (API3:2023)** — nhưng hai chiều đối lập:
  - **Mass assignment (chiều GHI — input)**: attacker **inject field** vào request body mà server không intended. Server bind `{...req.body}` vào entity/object → attacker set `role: "admin"`, `balance: 999999`, `isVerified: true`... Ví dụ: `{"amount": 10, "role": "admin"}` → object có role=admin.
  - **Excessive data exposure (chiều ĐỌC — output)**: server **return nhiều field hơn cần thiết** — leak sensitive data. `GET /api/users/123` trả `{id, name, email, password_hash, ssn, ...}` thay vì chỉ `{id, name, email}`.
- **Khác cốt lõi**: mass assignment = attacker **ghi** field không mong muốn vào hệ thống; excessive data exposure = hệ thống **đọc/leak** field nhạy cảm ra ngoài.
- **Fix**:
  - Mass assignment: whitelist/allowlist field (Zod `.strict()`, `@JsonIgnoreProperties(ignoreUnknown=false)`, bind DTO riêng).
  - Excessive data exposure: DTO/Response mapper tách biệt, không return entity trực tiếp, mask PII.
- **Liên hệ**: cùng một mục API3 nhưng hai variant — cần validate cả input lẫn output (deny-by-default field allowlist).

**Câu 3 — Token bucket khác gì fixed window rate limit về hành vi burst và tại sao quan trọng cho API thanh toán?**

- **Fixed window**:
  - Chia thời gian thành cửa sổ cố định (vd: mỗi phút). Counter đếm request trong cửa sổ, vượt limit → 429.
  - **Burst 2× ở boundary**: client gửi limit request ở giây 59 (cuối cửa sổ N) + limit request ở giây 60 (đầu cửa sổ N+1) = 2× limit trong 2 giây quanh mép cửa sổ.
- **Token bucket**:
  - Bucket giữ tối đa `capacity` token; refill `rate` token/giây. Mỗi request consume 1 token; hết token → 429.
  - **Burst = capacity**: client có thể gửi `capacity` request ngay lập tức (nếu bucket đầy), sau đó bị giới hạn theo `rate` trung bình. Không có burst 2× boundary — burst được kiểm soát bằng capacity cố định.
- **Vì sao quan trọng cho API thanh toán**:
  - Payment cần **đúng số lượng giao dịch trong cửa sổ** — fixed window cho phép attacker burst 2× tại boundary → 2× giao dịch song song vượt capacity hệ thống (risk: double-spend, overload fraud service).
  - Token bucket cho phép **burst có kiểm soát** (flash-sale: capacity cao, rate vừa phải) nhưng vẫn đảm bảo throughput dài hạn = rate — phù hợp payment cần burst có chủ đích nhưng không vượt budget.
  - Khác với sliding window (chính xác cao nhưng tốn bộ nhớ), token bucket rẻ (1 counter + timestamp) và cho phép định nghĩa "burst allowance" rõ ràng theo tier (free/pro/enterprise).

**Câu 4 — Tại sao trả 403 khi user không có quyền có thể tạo ra oracle phân biệt ID tồn tại, và nên trả gì thay thế?**

- **Oracle phân biệt ID**: attacker gửi request cho nhiều ID khác nhau và quan sát status code:
  - `GET /api/users/valid_id` → **403** (ID tồn tại, không có quyền)
  - `GET /api/users/invalid_id` → **404** (ID không tồn tại)
  - Attacker phân biệt được "ID nào tồn tại" trong hệ thống → **enrollment/ID enumeration** → bước đầu cho targeted attack (tìm ID của victim để exploit tiếp).
- **Vì sao nguy hiểm**: leak existence của resource (PII, tài khoản, object nhạy cảm) dù không leak nội dung. Kết hợp với timing difference (403 xử lý nhanh hơn 404 do không query DB hoặc query khác) → oracle mạnh hơn.
- **Trả gì thay thế**: **404 cho cả hai case** ("not found" và "no permission") — anti-enumeration:
  ```
  if (!user) return 404;                    // không tồn tại
  if (!canAccess(user, req.user)) return 404;  // không có quyền → cũng 404!
  ```
- **Trade-off**: anti-enumeration làm debugging khó (không phân biệt "not found" vs "no permission"). **Khuyến nghị**: 404 cho public API (khách hàng ngoài), 403 cho internal API (đội ops/debug). Log server-side vẫn ghi chi tiết (authz.denied) để điều tra.

**Câu 5 — SSRF lên cloud metadata endpoint nguy hiểm ở điểm nào so với SSRF đọc file local?**

- **SSRF đọc file local** (`file:///etc/passwd`): leak file trên server — giới hạn trong filesystem của process. Nguy hiểm nhưng blast radius **local**.
- **SSRF lên cloud metadata** (ví dụ `http://169.254.169.254/latest/meta-data/` trên AWS, `fd00:ec2::254` trên IPv6):
  1. **Steal cloud credentials**: metadata endpoint trả về IAM role credentials (Access Key, Secret Key, Session Token) → attacker **escalate lên toàn cloud account** (S3, RDS, Lambda...). Đây là privilege escalation cấp cloud, không chỉ leak file.
  2. **Blast radius cực lớn**: từ 1 credentials có thể truy cập mọi resource cloud của tổ chức (data, compute, networking).
  3. **Harder to detect**: request đến metadata IP trông như traffic internal bình thường, không rõ malicious.
  4. **Không cần code exec**: chỉ cần server fetch URL do attacker chỉ định — exploit rất dễ.
- **SSRF local file**: leak cấu hình, password trong file — nhưng attacker vẫn bị giới hạn trong host đó.
- **Tóm lại**: SSRF metadata nguy hiểm hơn vì nó là **credential theft → cloud account takeover**, blast radius vượt ra ngoài server bị exploit.

---

### Part B — 3 câu phân tích tình huống

**Tình huống 1 — 500 Internal Server Error kèm stacktrace khi user gửi `id=-1`**

- **Mục OWASP**: **API8:2023 — Security Misconfiguration** (verbose error handling: stacktrace trả về client → information disclosure). Có thể liên quan API3 nếu error leak thêm field/entity, nhưng primary là API8.
- **Cơ chế**: `id=-1` không hợp lệ → exception (NumberFormatException, DataIntegrityViolation...) → global exception handler trả raw stacktrace → leak internal structure (package paths, framework version, SQL query, server paths) → attacker dùng info để craft attack tiếp (known CVE của version, SQL injection...).
- **2 cách khắc phục ở layer khác nhau**:
  1. **Layer validation (input)**: Validate `id` format trước khi query — reject early bằng 400 Bad Request với message generic (`"Invalid id format"`). Không cho exception xảy ra → không có stacktrace.
  2. **Layer error handling (output)**: Global exception handler trả generic message: `res.status(500).json({ error: "Internal server error" })` — log chi tiết server-side (`logger.error(err.stack)`), KHÔNG return stacktrace cho client. Dùng `helmet`, tắt debug mode production.
- **Trade-off chi tiết lỗi vs bảo mật**:
  - **Developer-friendly (dev/staging)**: trả stacktrace đầy đủ → debug nhanh, biết đúng dòng nào lỗi. Rủi ro: nếu môi trường này public → leak.
  - **Production**: generic message → attacker không biết gì về internal. Khó debug hơn → phải dựa vào structured logging (trace ID, log aggregation) để điều tra.
  - **Khuyến nghị**: env-based error handler — dev: verbose, production: generic + log detail server-side. Error response format thống nhất (`{error, requestId}`) để support trace.

**Tình huống 2 — "Chỉ 2% request bị 429" nhưng attacker dùng 5.000 IP proxy**

- **Đánh giá**: Rate limit theo IP **không thực sự bảo vệ** hệ thống trong kịch bản này.
  - 5.000 IP proxy → mỗi IP gửi rất ít request → mỗi IP đều dưới limit → **0% bị 429 từ attacker**, trong khi tổng traffic attacker = 5.000 × limit có thể vượt capacity hệ thống.
  - "2% 429" chỉ nói phần traffic bị chặn — **không nói gì về total load**. Attacker distribute traffic để luôn nằm dưới ngưỡng per-IP → rate limit per-IP vô hiệu.
  - Ngoài ra IP-based limit còn **false positive**: nhiều user thật dùng cùng NAT/CGNAT (văn phòng, mobile) → bị chặn oan.
- **Kiến trúc rate limit phù hợp hơn**:
  1. **Multi-layer keying**: Edge/WAF: IP limit (chặn bot/scan sớm, rẻ) + Gateway: **API key / user ID / token** limit (chính sách kinh doanh — attacker không thể distribute identity dễ như IP) + App: per-endpoint budget.
  2. **Identity-based quota**: key = API key hoặc `token.sub` (user ID) — attacker dùng 5.000 IP nhưng cùng 1 user/key → vẫn bị limit tổng.
  3. **Device fingerprint / anomaly detection** (API6): phát hiện nhiều IP → cùng session/user pattern → step-up auth, CAPTCHA.
  4. **Capacity-based admission**: total rate limit hệ thống (global) regardless of key — bảo vệ backend cuối cùng.
  5. **Observability**: monitor total req/s (không chỉ 429 ratio), alert khi saturation (usage/capacity) > 80%.
- **Tóm lại**: IP limit = lớp đầu tiên (rẻ, chặn amateur), nhưng phải có identity-based limit + global capacity limit mới chặn được distributed attack.

**Tình huống 3 — Partner webhook có HMAC nhưng code chỉ check `x-forwarded-for`; partner bị compromise gửi `order.refund` giả**

- **Phân tích**: Hệ thống **tin tưởng giả mạo** — check `x-forwarded-for` (IP header, attacker spoof được) thay vì verify cryptographic signature. Partner compromised → gửi event giả (`order.refund` với amount lớn) → system xử lý như thật → financial loss.
- **Các lớp bảo vệ cần có**:
  1. **Cryptographic signature (bắt buộc)**: Verify HMAC-SHA256 của payload với secret chung (`x-signature: sha256=...`). Dùng `crypto.timingSafeEqual` (so sánh an toàn timing), tính HMAC trên **raw body** (không JSON.stringify lại — có thể không khớp byte). Đây là lớp chống giả mạo chính.
  2. **Timestamp + replay window**: Check `timestamp` trong payload ±5 phút → chống replay attack (attacker capture hợp lệ rồi gửi lại).
  3. **Idempotency**: Check `webhook_id` (orderId + event) đã xử lý chưa → chống double-process nếu attacker resend.
  4. **Schema validation**: Zod/Joi validate mọi field (`event` enum, `amount` positive, `orderId` UUID) → reject dữ liệu malformed.
  5. **Allowlist event + state machine**: Chỉ accept event hợp lệ với state hiện tại (vd: `order.refund` chỉ khi order.status = PAID) — business flow check (API6).
  6. **Source validation (tùy chọn, không thay signature)**: IP allowlist của partner (nếu partner có IP cố định) — lớp phụ, KHÔNG thay HMAC vì IP spoofable.
  7. **Audit log + alert**: Log mọi webhook processing, alert khi refund rate bất thường.
- **Tóm lại**: `x-forwarded-for` = không phải authentication. Cần HMAC signature + timestamp + idempotency + schema + business state check — defense in depth cho webhook inbound (API10).

---

### Part C — 2 câu thiết kế hệ thống

**Thiết kế 1 — Layer authz cho hệ thống ngân hàng nhiều service (account, transfer, card)**

- **Yêu cầu**: object-level (API1) + function-level (API5) + audit; chọn centralized policy engine; mô tả request flow.
- **Kiến trúc đề xuất**:
  1. **API Gateway (edge)**: AuthN (JWT/OAuth2 verify), rate limit, TLS — check coarse-grained (authenticated + scope).
  2. **Centralized policy engine — chọn OPA (Open Policy Agent)**:
     - **Vì sao OPA**: policy-as-code (Rego), audit log tập trung, decouple policy từ code (update policy không deploy service), ecosystem mature (Kubernetes, Envoy ext_authz), team50+ người multi-service cần consistency.
     - **So với Cedar/Casbin**: Cedar (AWS) mạnh nhưng ecosystem nhỏ hơn; Casbin (Go) flexible nhưng policy model phức tạp. OPA = balance giữa expressiveness và adoption.
     - Dùng **OPA sidecar / Envoy ext_authz** cho service-to-service, **OPA REST** cho in-app fallback.
  3. **Object-level check (API1)**: Trong data/service layer — `canAccess(principal, resource)`:
     ```
     # Rego policy (OPA)
     allow if {
       input.resource.owner == input.principal.id
     }
     allow if {
       input.principal.role == "ADMIN"
     }
     ```
     Ownership check tại service layer (không phải controller) để mọi entry point (REST, gRPC, message consumer) đều check.
  4. **Function-level check (API5)**: `@PreAuthorize("hasRole('ADMIN')")` / method-level — check role cho sensitive ops (transfer lớn, card freeze). Kết hợp với object-level (vd: transfer cần cả role + account ownership).
  5. **Audit log**: Mọi authorize decision (allow/deny) log structured: `{principal, action, resource, decision, timestamp}` → SIEM. Sensitive ops (transfer, card block) log bất kể allow/deny.
- **Request flow**:
  ```
  Client → Gateway (AuthN: verify JWT, extract sub/role/scopes)
       → Rate limit (per user/API key)
       → Service handler
       → Object-level authz (OPA: owner check / role check)
       → Function-level authz (method role check)
       → Data access (query với ownership filter)
       → Response shaping (mask PII, account number)
       → Audit log (decision + payload metadata)
  ```
- **Fail strategy**: Write ops (transfer) → **fail-closed** (policy service down → deny + alert). Read ops non-sensitive → fail-open. Mọi failure → alert on-call.
- **Trade-off**: +3-10ms latency cho policy call → chấp nhận cho write ops (money), optimize/cache cho read. Compliance (PCI-DSS) yêu cầu audit log tập trung → centralized policy bắt buộc.

**Thiết kế 2 — API gateway + inventory cho 200 endpoint (internal/public/legacy)**

- **Yêu cầu**: chống shadow API, versioning, deprecation policy, rate limit tiering.
- **API Inventory system**:
  1. **API Registry (source of truth)**: Mỗi endpoint đăng ký: path, method, owner team, classification (public/internal/legacy), auth requirement, rate limit tier, data classification (PII/financial). Dùng OpenAPI spec + custom metadata.
  2. **Enforce tại Gateway**: Mọi request phải qua gateway — network policy (service mesh / firewall) **block direct access** vào service pods (chống shadow API như Scenario C `/api/legacy/users`).
  3. **Discovery**: Gateway tự scan/logs để phát hiện endpoint không đăng ký → alert "shadow API detected". Định kỳ audit (quarterly) 200 endpoint vs registry.
- **Versioning strategy**:
  - `/v1`, `/v2` — **URI versioning** (rõ ràng, dễ cache, dễ deprecate).
  - Chỉ duy trì **2 version active** (current + previous) — 200 endpoint legacy → migrate dần.
  - Breaking change → version mới; non-breaking (add field) → không đổi version.
- **Deprecation policy**:
  - **6-12 tháng notice** trước sunset: header `Deprecation: true`, `Sunset: <date>`.
  - Gateway trả warning header cho version sắp retire.
  - Sau sunset date: gateway trả **410 Gone** → migration complete.
  - Legacy endpoints: bắt buộc có migration plan, owner, deadline.
- **Rate limit tiering** (theo classification + billing):
  ```
  public:      100 req/min per API key (token bucket, burst 20)
  internal:    1000 req/min per service identity (mTLS)
  legacy:      10 req/min (chặn abuse, ép migrate)
  admin:       50 req/min + step-up auth (MFA)
  ```
  Key = API key (public), service identity (internal), không chỉ IP.
- **Anti-shadow-API controls**:
  1. Network policy: block direct service access.
  2. mTLS service-to-service — unidentified client bị reject.
  3. Gateway access log vs registry diff → alert.
  4. CI gate: PR thêm endpoint phải đăng ký vào registry (checklist).
- **Observability**: Dashboard inventory (200 endpoint: version, tier, traffic, owner), alert khi traffic trên endpoint không đăng registry, alert khi sunset date approaching.

---

### Part D — 1 bài tổng hợp

**Security review report cho REST API (10 endpoint, JWT, SSRF-risk webhook, admin endpoint)**

- **Format báo cáo**: Executive summary → Chấm điểm OWASP API Top 10 từng mục → Prioritized remediation (effort/impact) → KPI đo lường sau fix.
- **Chấm điểm theo từng mục OWASP API Top 10 2023** (thang 0-3: 0=pass, 1=minor, 2=medium, 3=critical/vulnerable):
  - **API1 BOLA**: 2 — JWT check authenticated nhưng các endpoint object-level (vd: `GET /orders/{id}`) chưa check ownership → IDOR risk.
  - **API2 Broken AuthN**: 1 — JWT HS256 secret OK nhưng chưa có refresh rotation, lockout sau N failed.
  - **API3 Broken Object Property**: 2 — có endpoint return entity trực tiếp (excessive data exposure); mass assignment risk ở POST body bind.
  - **API4 Unrestricted Resource**: 2 — rate limit theo IP chưa theo API key; pagination chưa bắt buộc (limit=1000000).
  - **API5 Broken Function Level**: 3 — admin endpoint ẩn trên UI nhưng DELETE /admin/* không check role → critical.
  - **API6 Business Flow**: 2 — webhook refund không check state machine; coupon không atomic.
  - **API7 SSRF**: 3 — webhook test endpoint fetch URL attacker-controlled, không block metadata IP → critical.
  - **API8 Security Misconfig**: 1 — verbose error stacktrace còn ở staging; CORS allowlist OK.
  - **API9 Inventory**: 1 — /v1 và /v2 cùng tồn tại, swagger public.
  - **API10 Unsafe Consumption**: 2 — partner webhook không verify HMAC (chỉ check x-forwarded-for).
- **Prioritized remediation (effort/impact)**:
  | # | Fix | OWASP | Effort | Impact | Priority |
  |---|-----|-------|--------|--------|----------|
  | 1 | SSRF: assertSafeUrl + block metadata IP | API7 | Low (1 ngày) | Critical (cloud takeover) | P0 |
  | 2 | Admin endpoint: @PreAuthorize hasRole ADMIN | API5 | Low (0.5 ngày) | Critical (privilege escalation) | P0 |
  | 3 | Webhook: HMAC signature + timestamp + idempotency | API10/API6 | Medium (2 ngày) | High (financial fraud) | P0 |
  | 4 | Object-level: ownership check service layer + test IDOR | API1 | Medium (3 ngày) | High (data leak) | P1 |
  | 5 | Mass assignment: DTO + Zod strict / allowlist | API3 | Low (1 ngày) | High | P1 |
  | 6 | Rate limit: theo API key + pagination max 100 | API4 | Medium (2 ngày) | Medium (DoS) | P1 |
  | 7 | Error handling: generic message prod, log server-side | API8 | Low (0.5 ngày) | Medium | P2 |
  | 8 | Inventory: registry + deprecation v1 | API9 | High (1 tuần) | Medium | P2 |
  | 9 | AuthN: RS256 + refresh rotation + lockout | API2 | Medium (3 ngày) | Medium | P2 |
  | 10 | Response shaping: mask PII DTO | API3 | Low (1 ngày) | Medium | P2 |
- **KPI đo lường sau fix**:
  1. **IDOR test pass rate**: 100% test IDOR xanh (owner access, non-owner denied) — measure bằng automated test suite trong CI.
  2. **429 ratio theo API key**: monitor — không còn "2% tổng nhưng attacker distribute" (identity-based limit).
  3. **SSRF blocked count**: metric `ssrf_blocked` > 0 với alert → biết exploit attempt bị chặn.
  4. **Admin endpoint unauthorized attempts**: metric `authz.denied` cho admin ops → alert khi spike.
  5. **Webhook invalid signature count**: metric `webhook.signature_invalid` → partner compromise detected.
  6. **Stacktrace exposure**: 0% error response chứa stacktrace (automated check trong CI/CD).
  7. **Inventory coverage**: % endpoint đăng registry = 100%; shadow API count = 0.
  8. **Mean time to remediate** security findings: track từ detection → fix deployed.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Hunt & Fix BOLA trên Banking API (Java 17/Spring Boot, ~45-60 phút)

**Problem**: 2 endpoint `GET/PATCH /api/v1/loans/{id}` chỉ check JWT, không check ownership.

**Gợi ý/đáp án chi tiết**:

**Task 1 — `LoanAccessPolicy` (check ownership tại service layer)**:
```java
@Component("loanAccess")
public class LoanAccessPolicy {
    private final LoanRepository loanRepository;

    public LoanAccessPolicy(LoanRepository loanRepository) {
        this.loanRepository = loanRepository;
    }

    public boolean canAccess(Authentication authentication, String loanId) {
        Loan loan = loanRepository.findById(loanId).orElse(null);
        if (loan == null) {
            return false; // Anti-enumeration: false thay vì throw → 404 cho cả "not found" và "no permission"
        }
        String principalId = authentication.getName();
        boolean isAdmin = authentication.getAuthorities().stream()
            .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        // Ownership OR admin
        return loan.getOwnerId().equals(principalId) || isAdmin;
    }

    public boolean canUpdate(Authentication authentication, String loanId) {
        // Giống canAccess, nhưng có thể thêm logic riêng (vd: chỉ owner update được, admin read-only)
        return canAccess(authentication, loanId);
    }
}
```

**Task 2 — `LoanController` dùng `@PreAuthorize`**:
```java
@RestController
@RequestMapping("/api/v1/loans")
public class LoanController {
    private final LoanRepository loanRepository;
    private final AuditLogger auditLogger;

    // GET: anti-enumeration → cả "not found" và "no permission" đều 404
    // @PreAuthorize deny → Spring Security exception handler phải map thành 404 (không phải 403)
    @GetMapping("/{id}")
    @PreAuthorize("@loanAccess.canAccess(authentication, #id)")
    public Loan getLoan(@PathVariable String id) {
        return loanRepository.findById(id)
            .orElseThrow(() -> new ResourceNotFoundException("Loan not found"));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("@loanAccess.canUpdate(authentication, #id)")
    public Loan updateLoan(
            @PathVariable String id,
            @Valid @RequestBody LoanUpdateRequest request) {
        Loan loan = loanRepository.findById(id)
            .orElseThrow(() -> new ResourceNotFoundException("Loan not found"));
        loan.setStatus(request.getStatus());
        Loan saved = loanRepository.save(loan);

        // Audit log cho PATCH
        auditLogger.info("Loan updated", Map.of(
            "loanId", id,
            "newStatus", request.getStatus(),
            "principal", SecurityContextHolder.getContext().getAuthentication().getName()
        ));
        return saved;
    }
}
```

**Lưu ý anti-enumeration**: Cần cấu hình `AccessDeniedHandler` trả **404** (không phải 403) cho cả deny case — hoặc đơn giản: policy trả `false` khi không owner → nhưng `@PreAuthorize` false → 403. Để đạt "404 thống nhất", cách dễ nhất: trong controller check ownership thủ công và throw `ResourceNotFoundException` thay vì để `@PreAuthorize` throw 403. Hoặc custom handler map `AccessDeniedException` → 404. Kỳ vọng behavior trong bài:
- Owner → 200
- Non-owner → **404** (không phải 403)
- Admin → 200
- Unauthenticated → 401

**Task 3 — Unit test JUnit 5 (4 case)**:
```java
@SpringBootTest
@AutoConfigureMockMvc
class LoanControllerTest {
    @Autowired MockMvc mockMvc;
    @MockBean LoanRepository loanRepository;
    // ... seed data: loan_001 owner=user_A, loan_002 owner=user_B

    @Test
    void ownerCanAccessLoan() throws Exception {
        // Given: user_A owns loan_001
        when(loanRepository.findById("loan_001")).thenReturn(Optional.of(loan_001));
        // When: user_A requests GET /api/v1/loans/loan_001 (with JWT sub=user_A)
        mockMvc.perform(get("/api/v1/loans/loan_001")
                .with(user("user_A").roles("USER")))
            // Then: 200 OK
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.id").value("loan_001"));
    }

    @Test
    void nonOwnerCannotAccessLoan() throws Exception {
        // Given: user_B owns loan_002
        when(loanRepository.findById("loan_002")).thenReturn(Optional.of(loan_002));
        // When: user_A requests GET /api/v1/loans/loan_002
        mockMvc.perform(get("/api/v1/loans/loan_002")
                .with(user("user_A").roles("USER")))
            // Then: 404 Not Found (anti-enumeration — không 403)
            .andExpect(status().isNotFound());
    }

    @Test
    void adminCanAccessAnyLoan() throws Exception {
        when(loanRepository.findById("loan_002")).thenReturn(Optional.of(loan_002));
        mockMvc.perform(get("/api/v1/loans/loan_002")
                .with(user("admin").roles("ADMIN")))
            .andExpect(status().isOk());
    }

    @Test
    void unauthenticatedCannotAccessLoan() throws Exception {
        mockMvc.perform(get("/api/v1/loans/loan_001")) // no auth
            .andExpect(status().isUnauthorized()); // 401
    }
}
```

**Task 4 — Audit log**: Như code PATCH ở trên — log loanId, newStatus, principal. Có thể dùng SLF4J/Logback JSON layout.

**Rubric chấm**:
- **Functional (45%)**:
  - `LoanAccessPolicy` check ownership OR admin, trả false khi loan không tồn tại (anti-enumeration) — 15 điểm
  - `@PreAuthorize` áp dụng cho GET và PATCH — 10 điểm
  - Response đúng contract: Owner→200, Non-owner→404, Admin→200, Unauth→401 — 15 điểm
  - Audit log ghi khi PATCH (đủ field loanId, status, principal) — 5 điểm
- **Performance (20%)**:
  - Ownership check tại service layer (không query DB 2 lần thừa) — 10 điểm
  - Không N+1 khi list endpoint (nếu có extension) — 10 điểm
- **Code quality (35%)**:
  - 4 unit test xanh (JUnit 5, given/when/then) — 15 điểm
  - Anti-enumeration 404 thống nhất (không leak 403 vs 404) — 10 điểm
  - Clean separation policy/controller/repository — 10 điểm

**Acceptance criteria**:
- Không endpoint nào trả object khi `!owner && !admin`
- Test xanh (4 case)
- Có audit log cho PATCH
- Anti-enumeration 404

**Extension (bonus)**: Thay `@PreAuthorize` bằng OPA policy ngoài process: `@PreAuthorize("@opaClient.canAccess(authentication, 'loan', #id)")`.

---

### Lab 2 — Rate Limiter & Resource Caps cho Public API (TypeScript/Express, ~60-75 phút)

**Problem**: Endpoint search không giới hạn — attacker gửi `q` 10MB, 500 req/giây, `limit=1000000`.

**Gợi ý/đáp án chi tiết**:

```typescript
import express from 'express';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import Redis from 'ioredis';

const app = express();
const redis = new Redis();

// 1. Rate limit: sliding window theo API key (100 req/15min)
// standardHeaders: true → trả RateLimit-* headers chuẩn IETF
// legacyHeaders: false
const limiter = rateLimit({
  store: new RedisStore({
    sendCommand: (...args) => redis.call(...args),
  }),
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.headers['x-api-key'] as string || req.ip,
  handler: (req, res) => {
    res.status(429).json({
      error: 'Too many requests',
      retryAfter: Math.ceil(((req as any).rateLimit.resetTime - Date.now()) / 1000),
    });
  },
});

// Áp dụng cho /api/ — KHÔNG áp cho health-check
app.use('/api/', limiter);

// 2. Payload size cap: 100KB
app.use(express.json({ limit: '100kb' }));

// 3. Search endpoint với pagination + timeout
app.get('/api/search', async (req, res) => {
  const query = req.query.q as string;
  const rawLimit = parseInt(req.query.limit as string) || 20;

  // Validate limit: max 100
  if (rawLimit > 100 || rawLimit < 1) {
    return res.status(400).json({ error: 'limit must be between 1 and 100' });
  }
  const limit = rawLimit;
  const offset = parseInt(req.query.offset as string) || 0;

  // Timeout 5s cho search query (AbortSignal cho DB driver hỗ trợ)
  try {
    const results = await withTimeout(db.search(query, limit, offset), 5000);
    res.json({ data: results, limit, offset });
  } catch (err) {
    if (err instanceof TimeoutError) {
      return res.status(504).json({ error: 'Search timeout' });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Health-check KHÔNG qua rate limiter
app.get('/health', (req, res) => res.json({ status: 'ok' }));
```

**Test cases (supertest)**:
```typescript
import request from 'supertest';

describe('Search API', () => {
  beforeEach(async () => {
    await redis.flushall(); // Reset rate limit giữa test
  });

  it('should return 429 after 100 requests', async () => {
    for (let i = 0; i < 100; i++) {
      await request(app).get('/api/search?q=test');
    }
    const response = await request(app).get('/api/search?q=test');
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBeDefined();
    // Hoặc headers['ratelimit-remaining'] với standardHeaders
  });

  it('should return 413 for large payload', async () => {
    const largePayload = 'x'.repeat(1024 * 1024); // 1MB
    const response = await request(app)
      .post('/api/search')
      .send({ q: largePayload });
    expect(response.status).toBe(413);
  });

  it('should return 400 for limit > 100', async () => {
    const response = await request(app)
      .get('/api/search?q=test&limit=1000');
    expect(response.status).toBe(400);
  });

  it('should not rate limit health check', async () => {
    for (let i = 0; i < 150; i++) {
      await request(app).get('/health');
    }
    const response = await request(app).get('/health');
    expect(response.status).toBe(200); // Không bị 429
  });
});
```

**Rubric chấm**:
- **Functional (40%)**:
  - Rate limit sliding window theo API key (Redis store) — 15 điểm
  - Payload cap 100KB → 413 — 10 điểm
  - Pagination `limit ≤ 100` → 400 nếu vượt — 10 điểm
  - Timeout 5s cho search → 504 — 5 điểm
- **Performance (30%)**:
  - 101 request → đúng 429 ở request 101 (±2%), có `Retry-After` header — 15 điểm
  - Health-check không bị ảnh hưởng rate limit — 10 điểm
  - Rate limit key = API key (không phải IP) — 5 điểm
- **Code quality (30%)**:
  - Unit test với `beforeEach` flush Redis (test độc lập) — 10 điểm
  - Không apply rate limit cho health-check (mount đúng scope) — 10 điểm
  - Error handling đầy đủ (400 validation, 413 payload, 429 rate, 504 timeout) — 10 điểm

**Acceptance criteria**:
- 429 đúng contract (có `Retry-After` header)
- Không ảnh hưởng health-check
- Payload > 100KB → 413
- `limit > 100` → 400

**Extension (bonus) — Quota theo billing tier**:
```typescript
const getQuota = async (apiKey: string): Promise<number> => {
  const tier = await db.getApiKeyTier(apiKey);
  switch (tier) {
    case 'free': return 100;        // 100 req/day
    case 'pro': return 10000;       // 10k req/day
    case 'enterprise': return 100000; // 100k req/day
  }
};
// keyGenerator vẫn theo API key, nhưng max = await getQuota(apiKey)
```

---

### Lab 3 — Hardening: SSRF + Misconfig Audit Checklist (TypeScript, ~40-50 phút)

**Problem**: `POST /api/webhooks/test {url}` fetch URL server-side → SSRF risk.

**Gợi ý/đáp án chi tiết**:

**Task 1 — `assertSafeUrl(url)`**:
```typescript
import { URL } from 'url';
import dns from 'dns/promises';

async function assertSafeUrl(urlString: string): Promise<void> {
  // Parse URL
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new Error('Invalid URL');
  }

  // Check 1: Scheme — chỉ http/https
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP/HTTPS allowed');
  }

  // Check 2: Block localhost/0.0.0.0 theo hostname
  const blockedHostnames = ['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]'];
  if (blockedHostnames.includes(url.hostname)) {
    throw new Error('Blocked hostname');
  }

  // Check 3: Resolve DNS và check IP range
  let addresses: string[];
  try {
    addresses = await dns.resolve(url.hostname);
  } catch {
    throw new Error('DNS resolution failed');
  }

  const privateRanges = [
    /^10\./,                           // 10.0.0.0/8
    /^172\.(1[6-9]|2\d|3[0-1])\./,    // 172.16.0.0/12
    /^192\.168\./,                     // 192.168.0.0/16
    /^127\./,                          // 127.0.0.0/8
    /^169\.254\./,                     // 169.254.0.0/16 (link-local, cloud metadata)
    /^0\./,                            // 0.0.0.0/8
    /^::1$/,                           // IPv6 localhost
    /^f[cd][0-9a-f]*:/i,              // IPv6 ULA fc00::/7
  ];

  for (const addr of addresses) {
    if (privateRanges.some(range => range.test(addr))) {
      throw new Error(`Blocked private IP: ${addr}`);
    }
  }

  // Check 4: Block cloud metadata endpoints
  const metadataIPs = ['169.254.169.254', 'fd00:ec2::254'];
  if (addresses.some(addr => metadataIPs.includes(addr))) {
    throw new Error('Blocked cloud metadata endpoint');
  }
}

// Usage — fetch với redirect: 'manual' để chặn redirect
app.post('/api/webhooks/test', async (req, res) => {
  try {
    await assertSafeUrl(req.body.url);
    const response = await fetch(req.body.url, {
      redirect: 'manual',              // Chặn redirect → attacker không lách qua redirect
      signal: AbortSignal.timeout(5000),
    });
    res.json({ status: response.status });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid URL',
    });
  }
});
```

**Task 2 — Test payload**:
```typescript
const testUrls = [
  'http://169.254.169.254/latest/meta-data/',  // → blocked (metadata IP)
  'http://localhost:8080/admin',                // → blocked (localhost hostname)
  'http://10.0.0.1/internal',                   // → blocked (10.0.0.0/8)
  'https://example.com/webhook',                // → allowed (public IP)
];

for (const url of testUrls) {
  try {
    await assertSafeUrl(url);
    console.log(`✓ ${url} - allowed`);
  } catch (err: any) {
    console.log(`✗ ${url} - blocked: ${err.message}`);
  }
}
// Expected:
// ✗ http://169.254.169.254/latest/meta-data/ - blocked: Blocked cloud metadata endpoint
// ✗ http://localhost:8080/admin - blocked: Blocked hostname
// ✗ http://10.0.0.1/internal - blocked: Blocked private IP: 10.0.0.1
// ✓ https://example.com/webhook - allowed
```

**Task 3 — Checklist misconfig 10 câu (application.yml)**:
| # | Câu hỏi | Cần làm |
|---|---------|---------|
| 1 | CORS allow `*`? | → Allowlist specific origins (`https://app.example.com`), KHÔNG `*` + credentials |
| 2 | Verbose error (stacktrace trả client)? | → Generic message `{error: "Internal server error"}`, log server-side |
| 3 | Debug endpoints public (`/actuator`, `/debug`, `/swagger`)? | → Disable trong production, hoặc auth required |
| 4 | Default credentials (admin/admin)? | → Rotate, bắt buộc đổi khi deploy |
| 5 | Missing security headers (CSP, HSTS, X-Frame-Options)? | → `helmet()` middleware |
| 6 | HSTS enabled? | → `Strict-Transport-Security: max-age=31536000; includeSubDomains` |
| 7 | CSP configured? | → `default-src 'self'`, restrict script/style |
| 8 | Swagger public? | → Auth cho docs, hoặc disable production |
| 9 | Rate limit enabled? | → Gateway + app level rate limit |
| 10 | Audit log enabled? | → Log sensitive ops (auth, payment, admin) |

**Rubric chấm**:
- **Functional (40%)**:
  - `assertSafeUrl` block 3/3 SSRF test vector (metadata, localhost, private IP) — 20 điểm
  - `https://example.com/webhook` allowed — 5 điểm
  - Fetch với `redirect: 'manual'` — 10 điểm
  - Scheme check (chỉ http/https) — 5 điểm
- **Performance (20%)**:
  - DNS resolve + check IP (không bypass qua DNS rebinding cơ bản) — 10 điểm
  - Timeout 5s cho fetch — 10 điểm
- **Code quality (40%)**:
  - Checklist misconfig 10/10 pass (mỗi mục có action cụ thể) — 20 điểm
  - Error message rõ ràng (blocked reason) — 5 điểm
  - Test vectors chạy được, output đúng expected — 15 điểm

**Acceptance criteria**:
- Mọi SSRF test vector fail closed (blocked)
- CORS chỉ allow origin production
- Checklist misconfig 10/10 pass

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Nội dung | Ước lượng |
|-----|----------|-----------|
| **Lab 1** | Hunt & Fix BOLA (LoanAccessPolicy + @PreAuthorize + 4 test + audit log) | **45-60 phút** |
| **Lab 2** | Rate Limiter & Resource Caps (express-rate-limit Redis + payload cap + pagination + timeout) | **60-75 phút** |
| **Lab 3** | Hardening SSRF + Misconfig Checklist (assertSafeUrl + test vectors + 10 câu checklist) | **40-50 phút** |
| **Tổng** | | **145-185 phút (2.4-3.1 giờ)** |

**Ghi chú**:
- Lab 1 nhanh hơn nếu đã quen Spring Security `@PreAuthorize` (từ Lesson 34); chậm hơn nếu phải cấu hình custom `AccessDeniedHandler` cho anti-enumeration 404.
- Lab 2 cần setup Redis local — nếu chưa có, thêm ~10-15 phút.
- Lab 3 checklist misconfig là lý thuyết, có thể làm song song trong khi chờ test SSRF.

---

## 4. Đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + PART 14 Checklist)

**PART 13 — Flashcards (8 câu)**:

- **Card 1 — BOLA là gì và fix cốt lõi ở layer nào?** → Broken Object Level Authorization (IDOR) — attacker đổi ID để truy cập object không của mình. **Fix cốt lõi: ownership check tại data/service layer** (không phải controller).
- **Card 2 — Phân biệt Broken Authentication (API2) và Broken Authorization (API5)?** → **API2**: "Bạn là ai?" — weakness verify identity (JWT weak, no expiry). **API5**: "Bạn được làm gì?" — weakness check permission (admin endpoint không check role).
- **Card 3 — Mass assignment xảy ra ở đâu trong pipeline?** → **Object binding** từ raw request body vào entity. Anti-pattern `{...req.body}` → attacker inject field không mong muốn.
- **Card 4 — Token bucket 10 req/s burst 20 hoạt động thế nào?** → Bucket tối đa 20 token · refill 10 token/giây · mỗi request consume 1 token · hết token → 429. Allow burst 20 ngay lập tức, sau đó limit 10 req/s.
- **Card 5 — Tại sao UUID không phải authorization control?** → UUIDv4 **unpredictable** (giảm enumeration) nhưng **không thay thế ownership check**. Attacker vẫn leak UUID qua log/error/brute-force (dù khó).
- **Card 6 — SSRF block theo IP đã resolve hay trước DNS?** → **Cần cả hai**: (1) Resolve DNS → check IP range, (2) Chặn/validate lại sau redirect. Chống DNS rebinding: **pin IP đã check** vào kết nối (không resolve lại) — nếu chỉ resolve+check rồi connect sau, attacker đổi DNS giữa hai thời điểm (TOCTOU).
- **Card 7 — Fail-open vs fail-closed với policy service?** → **Fail-closed**: deny mọi request khi policy down → an toàn nhưng downtime. **Fail-open**: allow mọi → availability nhưng risk. Khuyến nghị: write ops fail-closed; read ops fail-open cho non-sensitive, fail-closed cho sensitive.
- **Card 8 — Unsafe consumption (API10) khác gì các mục còn lại?** → Điểm yếu nằm ở **response từ hệ thống ngoài** (không phải request vào). Attacker chiếm quyền partner API → gửi dữ liệu độc hại → hệ thống xử lý → thiệt hại.

**PART 14 — Checklist tự đánh giá (8 mục)**:
Đây là self-assessment, không có đáp án cố định — học viên tự đánh giá "có thể làm được" hay không:

1. ✅ Chỉ ra BOLA risk trong code mình đang viết — check: endpoint nào return object không check `owner == principal`?
2. ✅ Viết test IDOR xanh (owner access, non-owner denied) — Lab 1.
3. ✅ Cấu hình rate limit + payload cap cho API — Lab 2.
4. ✅ Scan 1 endpoint bằng OWASP ZAP — cài ZAP, passive scan 1 URL.
5. ✅ Mô tả 30s từng mục Top 10 cho đồng nghiệp — flashcards PART 13 + PART 5.
6. ✅ Xác định 1 endpoint SSRF-risk trong hệ thống thật — endpoint nào fetch URL user-controlled?
7. ✅ Giải thích tại sao UUID không phải authorization control — Card 5.
8. ✅ Thiết kế fail-closed vs fail-open strategy cho policy service — Card 7 + PART 5.

---

## Ghi chú thêm

- **PART 12 D (bài tổng hợp)**: Không có đáp án mẫu cố định. Rubric chấm: chấm điểm theo từng mục OWASP (0-3), ưu tiên remediation có effort/impact (P0/P1/P2), KPI đo lường cụ thể (IDOR test pass rate, 429 ratio theo key, ssrf_blocked count...).
- **Lab extensions**: Lab 1 (OPA), Lab 2 (billing tier quota) là bonus, không bắt buộc để pass lab.
- **Anti-enumeration trade-off**: 404 cho cả "not found" và "no permission" = an toàn hơn nhưng debug khó hơn. Khuyến nghị trong bài: 404 cho public API, 403 cho internal API.
- **Fail strategy**: Quyết định fail-open/closed là business decision — rubric chấm dựa trên lý do có chủ đích, có alert, có người chịu trách nhiệm (không có "đúng/sau" tuyệt đối).
