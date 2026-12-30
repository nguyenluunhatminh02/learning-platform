# Answer Key — Lesson 33: Authentication - OAuth 2.0, JWT, OIDC

> Nguồn: `lessons/stage-05/lesson_33.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — OAuth 2.0 khác gì OIDC? Vì sao nói "dùng OAuth để login" là sai về mặt khái niệm?**

OAuth 2.0 (RFC 6749) là **authorization/delegation framework** — cho phép app truy cập tài nguyên thay mặt user bằng grant, nhưng **không định nghĩa cách xác thực user cho app**. OAuth chỉ trả lời "app được quyền làm gì", không trả lời "user là ai".

OIDC (OpenID Connect Core 1.0) thêm **identity layer** lên OAuth 2.0: ID Token (JWT chứa thông tin user), UserInfo endpoint, discovery document (`/.well-known/openid-configuration`), flows login chuẩn. OIDC biến OAuth thành authentication protocol hoàn chỉnh.

Nói "dùng OAuth để login" sai vì OAuth thuần không có mechanism để xác thực danh tính user cho app — chỉ có access token cho API access. Muốn login, phải dùng OIDC (hoặc tự xây authentication layer trên OAuth, nhưng đó chính là reinventing OIDC).

**Câu 2 — `state` và `nonce` giải quyết 2 vấn đề gì, khác nhau thế nào?**

`state` (RFC 6749 §10.12): chống **CSRF / authorization code injection** — bind authorization request đến browser session cụ thể. Client tạo `state` ngẫu nhiên, lưu vào session, gửi lên AS; khi callback về, verify `state` khớp session → đảm bảo callback này là response cho request do chính browser này khởi tạo, không phải forged request từ attacker.

`nonce` (OIDC): chống **replay ID token** — bind ID token đến authentication request cụ thể. Client tạo `nonce` ngẫu nhiên, gửi trong authorization request; AS đưa `nonce` vào ID token payload; client verify ID token có `nonce` khớp → đảm bảo ID token này được issue cho request hiện tại, không phải token cũ bị reuse.

Khác nhau: `state` bảo vệ **authorization flow** (chống CSRF ở redirect), `nonce` bảo vệ **ID token** (chống replay ở token verification). `state` bắt buộc trong OAuth 2.0 BCP, `nonce` bắt buộc trong OIDC.

**Câu 3 — Giải thích tại sao JWT `alg` phải được allowlist phía server thay vì tin header.**

JWT header chứa `alg` claim chỉ định thuật toán ký (RS256, HS256, none, ...). Nếu server **tin header** và chọn algorithm theo `alg` claim → attacker tạo token với `alg: none` (không ký) hoặc `alg: HS256` với public key làm secret (public key ai cũng biết từ JWKS) → server accept token giả mạo.

**Allowlist phía server** (ví dụ `['RS256', 'ES256']`) nghĩa là server **chỉ accept** các algorithm trong danh sách, bất kể header nói gì. Token `alg: none` hoặc `alg: HS256` bị reject ngay. Đây là defense-in-depth: server kiểm soát security policy, không tin input từ client.

**Câu 4 — Refresh token rotation + reuse detection hoạt động ra sao, sự cố gì nó phát hiện được?**

**Rotation:** mỗi lần dùng refresh token (RT) để đổi access token mới, AS issue **RT mới** và **revoke RT cũ**. RT cũ chỉ dùng được 1 lần. Nếu attacker đánh cắp RT và dùng sau khi user đã dùng → AS phát hiện RT đã bị revoke → **revoke cả family** (toàn bộ RT chain liên quan) → user phải login lại.

**Reuse detection:** AS lưu RT đã dùng vào denylist (hoặc mark as "used"). Khi nhận request với RT đã dùng → biết RT bị steal → revoke family. Grace period vài giây cho trường hợp user mở 2 tab song song (race condition).

Sự cố phát hiện: **RT bị đánh cắp** (stolen token). Nếu không có rotation, stolen RT sống mãi đến khi hết TTL (có thể 30 ngày). Rotation giới hạn window về TTL của RT cuối + reuse detection phát hiện theft ngay khi attacker dùng.

**Câu 5 — JWKS dùng để làm gì, `kid` đóng vai trò gì khi rotate key?**

**JWKS** (JSON Web Key Set) là endpoint (`/jwks.json`) chứa **public keys** để verify JWT signature. Resource server fetch JWKS từ Authorization Server, cache local, dùng public key verify token mà không cần gọi AS mỗi request. JWKS cho phép **key rotation không downtime**: AS thêm key mới vào JWKS, resource server fetch về, verify token ký bằng key cũ hoặc mới đều được.

**`kid`** (Key ID) trong JWT header chỉ định **key nào trong JWKS** được dùng để ký token này. Khi rotate, AS issue token mới với `kid` mới, resource server dùng `kid` để chọn đúng public key trong JWKS. Grace window: AS giữ cả key cũ và mới trong JWKS vài ngày → token cũ (kid cũ) vẫn verify được, token mới (kid mới) cũng verify được → rotation seamless.

### Phần B — 3 câu phân tích tình huống

**Câu 6 — SPA lưu access token 24h trong localStorage; attacker qua XSS ăn token. Phân tích chuỗi tấn công và thiết kế lại.**

*Chuỗi tấn công:*
1. Attacker tìm XSS vulnerability (ví dụ: input không sanitize, inject `<script>`)
2. XSS payload chạy trong browser victim → đọc `localStorage.getItem('access_token')`
3. Attacker gửi token về server mình (exfiltration)
4. Attacker dùng token gọi API với quyền của victim trong 24h (TTL token)
5. Victim không biết, không logout được (token vẫn valid đến khi hết hạn)

*Thiết kế lại:*

**BFF pattern (Backend-For-Frontend):**
- SPA **không giữ token** trong memory/localStorage
- BFF (Node.js/Express) giữ **refresh token trong httpOnly cookie** (XSS không đọc được)
- Access token giữ **trong memory** của BFF (server-side), không expose ra browser
- Browser gọi BFF → BFF attach access token → gọi API
- XSS chỉ thấy BFF endpoint, không thấy token

**TTL ngắn + rotation:**
- Access token TTL **5–15 phút** (không 24h) → stolen window nhỏ
- Refresh token TTL dài (30 ngày) nhưng **rotation** + **reuse detection** → nếu bị steal, revoke family
- Refresh token lưu **httpOnly cookie** (không localStorage)

**DPoP (RFC 9449) — sender-constrained token:**
- Token gắn với **proof-of-possession** (private key của client)
- Stolen token không dùng được trên máy khác (không có private key)
- DPoP proof ký bằng private key, server verify bằng public key trong token

**Additional:**
- CSP (Content Security Policy) chống XSS
- SameSite=Lax + Secure cho cookie
- Audit log: detect unusual API calls (IP khác, user-agent lạ)

**Câu 7 — Service A verify token thành công nhưng gọi Service B bị 401 `invalid_aud` — chẩn đoán root cause.**

*Root cause theo từng khả năng:*

1. **`aud` claim sai:** token có `aud: service-a` nhưng Service B yêu cầu `aud: service-b`. Service A dùng token của mình (audience là A) để gọi B → B reject vì audience không khớp. Fix: Service A phải dùng **token exchange** (RFC 8693) để đổi token của A sang token có `aud: service-b`, hoặc AS issue token với `aud` array `['service-a', 'service-b']` (multi-audience).

2. **`iss` (issuer) sai:** token do AS khác issue (ví dụ: token từ Google OIDC, nhưng Service B chỉ accept token từ internal AS). Fix: Service B phải trust multiple issuers, hoặc Service A phải exchange sang internal token.

3. **Clock skew:** Service B có clock lệch > tolerance → token chưa valid (`nbf` chưa đến) hoặc đã expired (`exp` đã qua). Fix: NTP sync, clock skew tolerance ±30s.

4. **JWKS `kid` unknown:** Service B chưa fetch key mới nhất từ JWKS (key rotation, kid mới chưa cache). Fix: force refresh JWKS khi kid unknown (1 lần, tránh DoS loop), cache JWKS với TTL ngắn (5 phút) + stale-while-revalidate.

*Chẩn đoán nhanh:*
- Log token payload (không log signature): check `aud`, `iss`, `exp`, `nbf`, `kid`
- So sánh với expected values của Service B
- Check JWKS cache hit rate, last fetch time
- Check clock drift giữa services (NTP status)

**Câu 8 — Đội phát hiện refresh token bị đánh cắp nhưng access token vẫn sống 10 phút — kế hoạch ứng phó và bài học kiến trúc.**

*Kế hoạch ứng phó (incident response):*

**Immediate (phút đầu):**
1. **Revoke refresh token family:** mark RT bị steal + toàn bộ RT chain liên quan vào denylist → attacker không refresh được nữa
2. **Revoke access token:** thêm `jti` của AT vào denylist (short-term, TTL = TTL AT còn lại) → AT bị reject ngay
3. **Force re-login:** invalidate session của user → user phải login lại, issue token mới
4. **Audit log:** tìm tất cả API calls từ AT/RT bị steal (IP, timestamp, endpoint) → xác định scope damage

**Short-term (giờ đầu):**
5. **Notify user:** email/SMS "phát hiện unusual activity, đã revoke session"
6. **Rotate credentials:** nếu attacker có thể access sensitive data (payment, personal info) → yêu cầu user đổi mật khẩu, enable 2FA
7. **Post-mortem:** tìm root cause (XSS? token leak? phishing?) → fix vulnerability

**Long-term (tuần đầu):**
8. **Architecture review:** tại sao RT bị steal? (localStorage? log leak? phishing?)
9. **Implement DPoP:** sender-constrained token → stolen token không dùng được trên máy khác
10. **Reduce TTL:** AT TTL 5 phút thay vì 10 phút → stolen window nhỏ hơn
11. **RT rotation + reuse detection:** phát hiện theft sớm hơn
12. **Monitoring:** alert khi RT reuse detect, unusual API pattern

*Bài học kiến trúc:*
- **Bearer token = tiền mặt:** ai có token = có quyền. DPoP = thẻ có PIN (cần private key).
- **TTL ngắn + rotation:** giới hạn stolen window
- **Revocation mechanism:** phải có cách revoke token ngay lập tức (denylist, introspection)
- **Defense in depth:** không chỉ dựa vào TTL, cần multiple layers (rotation, reuse detection, DPoP, monitoring)

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế authentication cho e-commerce có web + mobile + third-party partner API + 10 microservice event-driven.**

*Chọn grant cho từng client:*

| Client | Grant | Lý do |
|---|---|---|
| Web SPA | Authorization Code + PKCE | BCP cho public client, browser-based |
| Mobile app | Authorization Code + PKCE | BCP cho mobile, secure storage (Keychain/Keystore) |
| Partner API | Client Credentials + mTLS | Service-to-service, không có user, high security |
| Internal microservices | Client Credentials + JWT ngắn TTL (5') | M2M, internal, fast verify |

*TTL và revocation strategy:*

| Token type | TTL | Revocation |
|---|---|---|
| Access token (web/mobile) | 10 phút | Denylist cho high-risk actions (payment, change password) |
| Refresh token (web/mobile) | 30 ngày (idle 7 ngày) | Rotation + reuse detection → revoke family |
| Access token (partner) | 5 phút | Opaque + introspection (partner không self-verify) |
| Access token (internal) | 5 phút | JWT self-contained, verify local |

*Identity propagation qua event (Lesson 32):*
- Event từ order-service sang payment-service cần carry **authenticated identity** (user gốc)
- **Không dùng correlation-id** (correlation ≠ authentication)
- **Ký message** bằng HMAC/JWS ngoài JWT: event payload chứa `user_id` + signature → receiver verify signature, trust `user_id`
- Hoặc dùng **token exchange** (RFC 8693): service A đổi external token sang internal token có claim `act` (actor) + `may_act` → service B biết service A acting on behalf of user

*Tiêu chí chọn self-host OP (Keycloak/ory) vs buy (Auth0/Okta):*

| Tiêu chí | Self-host | Buy |
|---|---|---|
| Team size | >5 người, có security expertise | <5 người, focus core business |
| Compliance | PCI-DSS, SOC2, data residency | Vendor đã có compliance |
| Customization | Cần custom flows, claims | Standard flows đủ |
| Cost | $0 license, nhưng $ ops (infra, maint) | $500–2000/tháng theo MAU |
| Time-to-market | 2–3 tháng setup | 1–2 tuần |
| Control | Full control, audit log | Vendor control, limited audit |

*Recommendation:* team 10 người, có security engineer → self-host Keycloak trên Kubernetes. Partner API dùng Auth0 (managed, SLA). Internal services dùng self-host.

**Câu 10 — Thiết kế migration từ session cookie truyền thống sang OIDC+self-host cho hệ thống đang chạy production 2 triệu user/ngày.**

*Giai đoạn song song (parallel run):*

**Phase 1: Setup (2 tuần)**
- Deploy self-host OP (Keycloak) trên Kubernetes, configure OIDC flows
- Implement **dual-auth middleware**: accept cả session cookie VÀ JWT
- Session cookie vẫn là primary, JWT là secondary (fallback)
- Test trên staging, load test 2 triệu user/ngày

**Phase 2: Gradual rollout (4 tuần)**
- **1% traffic** dùng JWT (random user ID hash)
- Monitor: latency, error rate, login success rate
- Tăng dần: 1% → 10% → 50% → 100%
- Mỗi giai đoạn 1 tuần, rollback nếu metric xấu

**Phase 3: Full migration (2 tuần)**
- 100% traffic dùng JWT
- Session cookie vẫn accept nhưng deprecated (warn log)
- Communicate với user: "new login system, no action required"

**Phase 4: Cleanup (1 tuần)**
- Remove session cookie code
- Migrate session data sang user profile (nếu cần)
- Decommission session store (Redis cluster)

*Rollback plan:*
- **Metric threshold:** error rate >1%, latency p99 >500ms, login success <95% → rollback
- **Rollback switch:** feature flag `use_jwt_auth` → flip về `false` → về session cookie
- **Data consistency:** JWT và session store dual-write trong Phase 2 → rollback không mất data
- **Communication:** internal alert, status page update, user notification nếu downtime >5 phút

*Đo lường:*
- **Latency:** login p99, API call p99 (JWT verify vs session lookup)
- **Error rate:** 401 rate, login failure rate
- **JWKS cache hit rate:** >99% (nếu thấp, tuning cache TTL)
- **Token size:** p95 <1.5KB (nếu lớn, prune claims)
- **User experience:** login success rate, time-to-login

*Rủi ro:*
1. **JWKS cache stampede:** nhiều service fetch JWKS cùng lúc → single-flight fetch, cache warm-up khi startup
2. **Token size quá lớn:** WAF cut, header bloat → prune claims, reference token cho role lớn
3. **Clock skew:** services không sync NTP → ±30s tolerance, NTP monitoring
4. **Key rotation downtime:** dual-kid overlap window 7 ngày, test rotation trên staging trước
5. **Session data loss:** dual-write Phase 2, backup session store trước migration
6. **User confusion:** communicate rõ ràng, FAQ, support team training

### Phần D — 1 bài tổng hợp

**Câu 11 — Threat model (STRIDE) + bảng trade-off + recommendation 1 trang cho startup fintech.**

*Context:*
- Startup fintech, team 4 người
- Cần SSO Google, API partner
- Tuân thủ PCI-DSS (payment card data)
- Ngân sách $0–500/tháng

*Threat model (STRIDE):*

| Threat | Attack | Mitigation |
|---|---|---|
| **Spoofing** | Attacker giả mạo user | OIDC Google SSO (Google xác thực user), MFA cho admin |
| **Tampering** | Sửa token payload | JWT signature (RS256), alg allowlist, JWKS verify |
| **Repudiation** | User chối transaction | Audit log (user_id, timestamp, action), JWT `jti` unique |
| **Information Disclosure** | Leak PII/payment data | JWT payload không chứa PII nhạy cảm, HTTPS everywhere, encrypt payment data at rest |
| **Denial of Service** | Flood login/API | Rate limit (per IP, per user), captcha sau 3 fail, JWKS cache (tránh fetch mỗi request) |
| **Elevation of Privilege** | User thường thành admin | RBAC/ABAC (Lesson 34), `scope` claim trong JWT, admin actions require re-auth |

*Bảng trade-off:*

| Solution | Pros | Cons | Cost | Khi nào dùng |
|---|---|---|---|---|
| **Auth0/Okta** | Managed, SLA, compliance sẵn, fast setup | $500+/tháng (2M MAU), vendor lock-in | $500–2000/tháng | Team nhỏ, focus core business, budget OK |
| **Self-host Keycloak** | $0 license, full control, customizable | Ops burden (infra, maint, security), 2–3 tháng setup | $100–200/tháng (infra) | Team có security expertise, compliance yêu cầu |
| **AWS Cognito** | Managed, integrate AWS, $0–500/tháng | AWS lock-in, limited customization | $0–500/tháng (theo MAU) | Already on AWS, standard flows đủ |

*Recommendation:*

**Dùng AWS Cognito** (giả sử đã trên AWS):
- **Cost:** $0–500/tháng theo MAU (free tier 50k MAU đầu)
- **Compliance:** PCI-DSS, SOC2, HIPAA sẵn
- **Integration:** AWS IAM, API Gateway, Lambda dễ
- **Setup:** 1–2 tuần (fast time-to-market cho startup)
- **SSO Google:** Cognito support Google OIDC federation
- **Partner API:** Cognito user pools + API Gateway custom authorizer

**Nếu không trên AWS:** self-host Keycloak trên DigitalOcean/Hetzner ($50–100/tháng), nhưng cần 1 người part-time ops. Budget $500/tháng đủ cho infra + 10 giờ/tháng maint.

**Architecture:**
```
User → Cognito/Keycloak (OIDC Google SSO)
  → JWT (RS256, 10' TTL)
  → API Gateway (verify JWT, rate limit)
  → Lambda/ECS (business logic)
  → DynamoDB/RDS (data)
Partner → Client Credentials + mTLS → API Gateway → internal services
```

**PCI-DSS compliance:**
- Không lưu card data (dùng Stripe/Braintree tokenization)
- JWT không chứa PII nhạy cảm (chỉ user_id, scope)
- Audit log mọi access (CloudWatch/Splunk)
- HTTPS everywhere, TLS 1.3
- Rotate keys mỗi 90 ngày (Cognito auto, Keycloak manual)

---

## 2. Đáp án chi tiết PART 10 — Hands-on Labs

### Lab 1 — "Sửa một Login tự chế hỏng hóc" (~45 phút)

**Mục tiêu:** Fix 4 lỗ hổng security trong login tự viết.

**Đáp án:**

**TODO 1 — Allowlist algorithm RS256:**
```javascript
const ALLOWED_ALGS = ['RS256']; // KHÔNG thêm 'none', 'HS256'

// Trong verify function:
const alg = jwt.header.alg;
if (!ALLOWED_ALGS.includes(alg)) {
  throw new SecurityException('algorithm not allowed: ' + alg);
}
```

**TODO 2 — Exact-match redirect_uri:**
```javascript
const ALLOWED_REDIRECT_URIS = ['http://localhost:3000/callback'];

// KHÔNG dùng regex, KHÔNG dùng startsWith
if (!ALLOWED_REDIRECT_URIS.includes(redirect_uri)) {
  return res.status(400).send('invalid_request: redirect_uri mismatch');
}
```

**TODO 3 — State CSRF protection:**
```javascript
// Generate state khi bắt đầu flow
const state = crypto.randomBytes(16).toString('hex');
req.session.oauth_state = state; // bind vào session

// Verify state khi callback
if (req.query.state !== req.session.oauth_state) {
  return res.status(400).send('invalid state');
}
delete req.session.oauth_state; // one-time use
```

**TODO 4 — PKCE S256 verify:**
```javascript
// code_challenge = BASE64URL(SHA256(code_verifier))
const expected = crypto
  .createHash('sha256')
  .update(code_verifier)
  .digest('base64url');

// Constant-time compare (chống timing attack)
if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code_challenge))) {
  return res.status(400).json({ error: 'invalid_grant' });
}
```

**Test cases:**
- T1: Token `alg:none` → 401 reject ✓
- T2: Callback thiếu state → 400 ✓
- T3: Sai `code_verifier` → 400 `invalid_grant` ✓
- T4: Happy path → 200, `id_token` có `nonce` khớp ✓

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 4/4 test pass | <4 test pass |
| **Performance** | Verify <1ms/token | Verify >10ms/token |
| **Code quality** | Dùng `crypto.timingSafeEqual`, không hardcode secret, comment rõ ràng | Dùng `===` compare (timing attack), hardcode secret, không comment |

**Extension (bonus 20%):** Refresh token rotation + reuse detection — implement RT denylist, revoke family khi reuse detect.

---

### Lab 2 — "OIDC RP với Google + tự host OP, JWKS rotation" (~60 phút)

**Mục tiêu:** Dựng flow OIDC hoàn chỉnh (discovery → code+PKCE → verify JWKS → refresh rotation → logout).

**Đáp án:**

**TODO 1 — Discovery:**
```typescript
import { Issuer } from 'openid-client';

const issuer = await Issuer.discover('https://op.example/.well-known/openid-configuration');
// issuer.metadata chứa: authorization_endpoint, token_endpoint, jwks_uri, ...
```

**TODO 2 — Authorization URL với PKCE + state + nonce:**
```typescript
const client = new issuer.Client({
  client_id: 'shopfi-web',
  redirect_uris: ['http://localhost:3000/callback'],
  response_types: ['code'],
});

const state = crypto.randomBytes(16).toString('hex');
const nonce = crypto.randomBytes(16).toString('hex');
const code_verifier = crypto.randomBytes(32).toString('base64url');

req.session.oauth_state = state;
req.session.oauth_nonce = nonce;
req.session.oauth_code_verifier = code_verifier;

const authUrl = client.authorizationUrl({
  scope: 'openid profile email',
  state,
  nonce,
  code_challenge: crypto.createHash('sha256').update(code_verifier).digest('base64url'),
  code_challenge_method: 'S256',
});

res.redirect(authUrl);
```

**TODO 3 — Callback verify:**
```typescript
// Verify state
if (req.query.state !== req.session.oauth_state) {
  return res.status(400).send('invalid state');
}

// Exchange code
const params = client.callbackParams(req);
const tokenSet = await client.callback(
  'http://localhost:3000/callback',
  params,
  { state: req.session.oauth_state, nonce: req.session.oauth_nonce, code_verifier: req.session.oauth_code_verifier }
);

// tokenSet.id_token đã được verify (iss, aud, nonce, exp) qua JWKS tự động bởi openid-client
const claims = tokenSet.claims();
console.log('sub =', claims.sub);
```

**TODO 4 — Refresh rotation:**
```typescript
const refreshToken = tokenSet.refresh_token;

// Refresh khi access token hết hạn
const newTokenSet = await client.refresh(refreshToken);
// openid-client tự động rotate RT (RT cũ bị revoke, RT mới trong newTokenSet)

// Structured logging (KHÔNG log token!)
console.log('token_refreshed sub=%s exp=+%ds', claims.sub, newTokenSet.expires_in);
```

**TODO 5 — Logout:**
```typescript
// Backchannel logout endpoint (OP gọi khi user logout từ IdP)
app.post('/backchannel-logout', async (req, res) => {
  const logoutToken = req.body.logout_token;
  // Verify logout token (JWT, iss, aud, events claim)
  const claims = await client.verifyLogoutToken(logoutToken);
  
  // Invalidate session của user
  const sub = claims.sub;
  await invalidateUserSessions(sub);
  
  res.status(200).end();
});
```

**Expected log (5 dòng chuẩn):**
```bash
auth_start  state=abc123 challenge=xyz789
callback    code received, state verified
token_issued kid=key-2026-01 exp=+600s
api_call GET /me 200 sub=user-42
logout      backchannel 200
```

**Test cases:**
- Sai nonce → reject ✓
- JWKS rotate (kid mới + kid cũ grace 7 ngày) → không downtime ✓
- Token hết hạn → silent refresh ✓

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | Discovery, PKCE, nonce, verify, refresh, logout hoạt động | Thiếu 1 trong 6 chức năng |
| **Performance** | JWKS cache hit >99%, refresh <500ms | JWKS fetch mỗi request, refresh >2s |
| **Code quality** | Structured logging (không log token), error handling rõ ràng | Log token, swallow error, không retry |

**Extension (bonus 20%):** DPoP (RFC 9449) hoặc `resource` indicators (RFC 8707).

---

### Lab 3 — "Thiết kế Auth cho 12 microservice theo bài 32" (~60 phút)

**Mục tiêu:** Viết ADR 1 trang cho authentication trong event-driven system.

**Đáp án (ADR template):**

```markdown
# ADR: Authentication cho 12 microservice (ShopFi)

## Context
- Clients: web SPA, mobile, partner API, 12 service event-driven
- Event-driven architecture (Lesson 32): services communicate qua NATS/Kafka
- Cần propagate authenticated identity qua event (correlation_id ≠ authentication)

## Decision

### 1. JWT vs Opaque + Introspection
**Chọn: JWT cho internal services, Opaque cho partner API**

Lý do:
- Internal services: 10 microservice, high traffic (50k req/s) → JWT verify local (0.4ms) thay vì introspection hop (+1 RTT)
- Partner API: low traffic (100 req/s), high security → Opaque + introspection (revocation chặt)

Trade-off:
- JWT: scale tốt, revocation khó → bù bằng TTL ngắn (5') + denylist cho high-risk actions
- Opaque: revocation chặt, nhưng +1 hop → chấp nhận được cho partner (low traffic)

### 2. TTL cụ thể cho từng tier

| Token type | TTL | Revocation strategy |
|---|---|---|
| Access token (web/mobile) | 10 phút | Denylist cho payment, change password |
| Refresh token (web/mobile) | 30 ngày (idle 7 ngày) | Rotation + reuse detection → revoke family |
| Access token (partner) | 5 phút | Opaque, introspection mỗi request |
| Access token (internal) | 5 phút | JWT, verify local, denylist cho admin actions |
| Admin token | 5 phút | Short TTL, re-auth mỗi 30 phút |

### 3. Key rotation runbook

**JWKS dual-kid overlap window:**
- Ngày 0: Generate key mới (kid=key-2026-02), add vào JWKS
- Ngày 0–7: AS ký token bằng key mới (kid mới), nhưng JWKS vẫn chứa key cũ (kid=key-2026-01)
- Ngày 7: Remove key cũ khỏi JWKS
- Resource server cache JWKS 5 phút + stale-while-revalidate → tự động fetch key mới

**Rollback:**
- Nếu key mới có vấn đề (bug, leak): remove key mới khỏi JWKS, AS quay lại ký bằng key cũ
- Resource server fetch JWKS mới → về lại key cũ

**Grace period:**
- 7 ngày overlap → token cũ (kid cũ) vẫn verify được trong 7 ngày
- Sau 7 ngày, token cũ bị reject → user phải login lại (refresh token vẫn valid)

### 4. Threat model (STRIDE)

| Threat | Attack | Mitigation |
|---|---|---|
| **Spoofing** | Attacker giả mạo service | mTLS nội bộ, JWT signature verify |
| **Tampering** | Sửa event payload | Ký message bằng HMAC/JWS ngoài JWT |
| **Repudiation** | Service chối đã nhận event | Audit log (service_id, event_id, timestamp) |
| **Information Disclosure** | Leak token trong log | Structured logging, không log token, mask PII |
| **Denial of Service** | Flood auth endpoint | Rate limit per IP/user, JWKS cache (tránh fetch mỗi request) |
| **Elevation of Privilege** | Service A gọi API của service B với quyền admin | `scope` claim trong JWT, service B verify scope |

### 5. Identity propagation qua event

**Problem:** Event từ order-service sang payment-service cần carry authenticated identity (user gốc).

**Solution:**
- **Không dùng correlation-id** (correlation ≠ authentication)
- **Ký message bằng HMAC/JWS:** event payload chứa `{user_id, action, timestamp}` + signature
- Receiver verify signature → trust `user_id`
- Hoặc dùng **token exchange** (RFC 8693): service A đổi external token sang internal token có claim `act` (actor) + `may_act`

**Example:**
```json
{
  "event_type": "order.created",
  "user_id": "user-42",
  "timestamp": "2026-12-22T10:00:00Z",
  "signature": "HMAC-SHA256(payload, shared_secret)"
}
```

## Diagram

```mermaid
flowchart TD
    User[User] -->|OIDC login| Gateway[API Gateway]
    Gateway -->|Verify JWT| Gateway
    Gateway -->|Token exchange| ServiceA[Service A]
    ServiceA -->|Event + signature| NATS[NATS/Kafka]
    NATS -->|Verify signature| ServiceB[Service B]
    ServiceB -->|Token exchange| ServiceC[Service C]
    Partner[Partner API] -->|Client credentials + mTLS| Gateway
```

## Consequences

**Positive:**
- JWT verify local → scale ngang, không bottleneck
- Key rotation không downtime (dual-kid overlap)
- Identity propagation qua event an toàn (signed message)

**Negative:**
- JWT revocation khó → phải dùng denylist + TTL ngắn
- Key rotation phức tạp → cần runbook rõ ràng
- Signed message thêm overhead (HMAC ~0.1ms/message)

**Risks:**
- JWKS cache stampede → single-flight fetch
- Token size quá lớn → prune claims, reference token
- Clock skew → ±30s tolerance, NTP sync
```

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | ADR đủ 5 mục (JWT vs opaque, TTL, rotation, threat model, identity propagation) | Thiếu 1 trong 5 mục |
| **Performance** | JWT verify <1ms, event signing <0.5ms | JWT verify >5ms, event signing >2ms |
| **Code quality** | Diagram Mermaid rõ ràng, bảng quyết định có lý do, threat model cụ thể | Diagram thiếu, bảng không có lý do, threat model chung chung |

**Extension (bonus 20%):** Implement `X-Internal-Token` propagation qua header NATS/Kafka.

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Estimated time | Breakdown |
|---|---|---|
| **Lab 1** | 45 phút | Đọc code (10') + Implement 4 TODO (25') + Test (10') |
| **Lab 2** | 60 phút | Setup OP (15') + Implement 5 TODO (35') + Test rotation (10') |
| **Lab 3** | 60 phút | Đọc yêu cầu (10') + Viết ADR (40') + Vẽ diagram (10') |
| **Tổng** | 165 phút (~2.75 giờ) | Không tính extension |

**Note:** Thời gian ước tính cho học viên đã đọc kỹ lý thuyết (Part 1–9). Nếu chưa đọc, cộng thêm 30–60 phút đọc.

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### Part 2 — Socratic questions

**Q1 — Partner cần quyền gì hay cần danh tính gì?**
- **Quyền (authorization):** partner cần `orders:read` scope để đọc đơn hàng → OAuth client credentials grant
- **Danh tính (authentication):** partner cần biết "đây là đơn hàng của user nào" → cần identity propagation qua event (Lesson 32)
- Hai khái niệm khác nhau: authorization = "được làm gì", authentication = "là ai"

**Q2 — Nếu server không lưu session, làm sao thu hồi token khi user bị hack?**
- **Short TTL:** access token 5–15 phút → stolen window nhỏ
- **Refresh token rotation:** revoke family khi detect theft
- **Denylist:** thêm `jti` của token vào denylist (short-term, TTL = TTL token còn lại)
- **Opaque + introspection:** mỗi request gọi AS check token còn valid không (revocation tức thì)

**Q3 — Vì sao "chỉ thêm expiry vào JWT" không đủ?**
- Expiry chỉ giới hạn **stolen window** (token sống đến khi hết hạn), nhưng không revoke token ngay lập tức
- Nếu user bị hack, attacker vẫn dùng token trong 10 phút (TTL) → đủ để thực hiện nhiều action nguy hiểm
- Cần **revocation mechanism** (denylist, introspection) cho high-risk actions (payment, change password)

### Part 3A — Expected output

```bash
[authorize] code issued for shopfi-web → redirect
[token] PKCE OK → access_token + id_token issued
✓ scope = openid read:orders
✓ exp  = 2026-12-21T21:57:00.000Z
API status: 200
# Fail case 1: POST /token với code_verifier sai → 400 {"error":"invalid_grant"}
# Fail case 2: GET /authorize thiếu state → 400 "missing state"
```

### Part 3B — Expected output

```bash
PASS 1: sub=user-42 scope=read:orders
PASS 2: SignatureException (tampered)
PASS 3: IncorrectClaimException (wrong aud)
BENCH: avg verify = 210 µs / token
```

**Giải thích:**
- PASS 1: Happy path, verify thành công
- PASS 2: Sửa 1 byte payload → signature fail (SHA-256 của `header.payload` sai)
- PASS 3: `aud` sai → `IncorrectClaimException` (claim mismatch, KHÔNG phải signature fail)
- BENCH: RS256 verify ~210µs/token, nhanh hơn DB session lookup (1–5ms)

### Part 4 — Assumptions table

| Giả định | Khi nào sai | BCP |
|---|---|---|
| Token khó đoán / được ký | `alg:none`, HS256 với public key làm secret | Allowlist alg, verify bằng JWKS |
| `exp` đủ để thu hồi | Stolen token vẫn sống TTL | Short TTL + revocation list high-risk |
| HTTPS everywhere | Internal HTTP / service mesh plaintext | mTLS nội bộ |
| Client giữ token an toàn | SPA + localStorage → XSS | BFF httpOnly cookie + short TTL |

### Part 9 — How to choose

| Client | Recommendation | Lý do |
|---|---|---|
| **SPA** | BFF + JWT trong memory, RT httpOnly cookie; PKCE bắt buộc | XSS không ăn được httpOnly cookie |
| **Mobile** | Auth code + PKCE; secure storage (Keychain/Keystore) | Không SharedPreferences (root access) |
| **B2B API** | Client credentials + mTLS + scope chặt; JWT internal | Service-to-service, high security |
| **Internal m2m** | JWT ngắn TTL (5') hoặc opaque + introspection; propagation qua event cần ký message (HMAC/JWS) | Fast verify, identity propagation an toàn |

---

## 5. Liên hệ bài trước/sau

- **Lesson 32 (Event-Driven):** Token/claims đóng vai trò như envelope của tin nhắn; authentication context phải đi cùng message trong distributed flow. Correlation-id ≠ authentication.
- **Lesson 34 (Authorization):** Claims từ JWT (`scope`, `roles`, `department`) chính là principal cho RBAC/ABAC/ReBAC. Authentication trả lời "bạn là ai", authorization trả lời "bạn được làm gì".

---

**End of Answer Key — Lesson 33**
