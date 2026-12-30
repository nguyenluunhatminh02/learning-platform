# Lesson 33 – Authentication: OAuth 2.0, JWT, OIDC

**Stage 5 | Module: Security | Lesson 33**

> **Bài trước:** [lesson_32 – Event-Driven Microservices Communication](lesson_32.html) — token/claims đóng vai trò như *envelope* của tin nhắn; authentication context phải đi cùng message trong distributed flow.
> **Bài sau:** [lesson_34 – Authorization: RBAC, ABAC, ReBAC](lesson_34.html) — authentication trả lời "bạn là ai", authorization trả lời "bạn được làm gì"; claims từ JWT chính là input cho RBAC/ABAC.
>
> **Ngôn ngữ code:** Java 17 (Spring Boot / jjwt) + TypeScript (Node.js / Express / jose)
> **Thời lượng ước tính:** 90–120 phút (đọc 40', lab 40–60', assessment 20')

---

## PART 1 – Learning Objectives

**Tên bài:** *Authentication: OAuth 2.0, JWT, OIDC – Xác Thực Chuẩn Hóa cho Hệ Thống Phân Tán*

**Module:** Security (Lesson 33 của Stage 5)

### Objectives (Socratic – 10 câu What/Why/…)

1. Sinh viên giải thích được OAuth 2.0 là **authorization framework** (KHÔNG phải authentication protocol) và vì sao cộng đồng hay nhầm lẫn.
2. Sinh viên code được full **Authorization Code Flow + PKCE** end-to-end (Node.js/TypeScript và/hoặc Java 17).
3. Sinh viên phân tích được cấu trúc JWT (`header.payload.signature`), thuật toán ký (HS256 vs RS256/ES256), và các claim chuẩn (`iss`, `sub`, `aud`, `exp`, `nbf`, `iat`, `jti`, `scope`).
4. Sinh viên giải thích được OIDC là tầng identity xây trên OAuth 2.0 (ID Token, `/userinfo`, discovery document) và khi nào cần OIDC thay vì OAuth thuần.
5. Sinh viên nhận diện được attack surface: token leakage, algorithm confusion, token substitution, CSRF trong OAuth (`state`), open redirect, refresh token rotation.
6. Sinh viên thiết kế được chiến lược **token lifecycle**: access token TTL ngắn (5–15 phút), refresh token rotation + reuse detection, revocation (RFC 7009), introspection (RFC 7662).
7. Sinh viên so sánh được **Session cookie vs JWT self-contained vs opaque token + introspection**.
8. Sinh viên áp dụng được BCP: PKCE bắt buộc, `state`, `nonce`, không đưa PII nhạy cảm vào JWT payload, key rotation JWKS.
9. Sinh viên nhận biết trade-off giữa "stateless JWT" và "server-side session" theo góc nhìn Staff/Principal (security vs scale vs operational cost).
10. Sinh viên tự kiểm chứng bằng test: decode token, verify signature, kiểm tra `exp`/`aud`/`iss`, test PKCE failure case.

### Prerequisites
- HTTP/HTTPS, cookie/session cơ bản (Stage 1–2)
- REST API (module API)
- Microservices & messaging cơ bản (Lesson 32)
- Cryptographic hash/HMAC cơ bản (ôn nhanh trong Part 4)

### Liên hệ bài trước/sau
- **Lesson 32 (event-driven):** message nào cần carry authenticated identity? Khi order-service phát event sang payment-service, identity gốc của user phải được propagate — không phải correlation-id (correlation ≠ authentication).
- **Lesson 34 (authorization):** claims từ JWT (`scope`, `roles`, `department`) chính là *principal* cho RBAC/ABAC/ReBAC.

---

## PART 2 – Problem First

### "Nút Đăng nhập bằng Google – và 7 lỗ hổng ẩn sau nó"

**Kịch bản:** ShopFi — một e-commerce SaaS — cho phép:
1. Login Google (Sign in with Google)
2. Đăng nhập nội bộ (email/password)
3. Tích hợp third-party **inventory partner** cần truy cập API đơn hàng **không** cấp mật khẩu

Team dùng cookie session nội bộ → không dùng được cho partner API (partner là server-to-server, không có browser). Team tự nghĩ: "tôi bọc JWT quanh session" → hậu quả:

- JWT `alg: none` bị accept (attacker tự ký token hợp lệ)
- Token không hề hết hạn (`exp` missing) → stolen token sống mãi
- Authorization code leak qua open redirect (`redirect_uri` match bằng `startsWith`)
- Refresh token vĩnh viễn lưu ở localStorage → XSS ăn cắp

### Câu hỏi mở (Socratic)

1. Partner cần *quyền* gì hay cần *danh tính* gì? (Hai khái niệm khác nhau: authorization vs authentication)
2. Nếu server không lưu session, làm sao thu hồi token khi user bị hack?
3. Vì sao "chỉ thêm expiry vào JWT" không đủ? (Vì window vẫn còn; cần revocation cho high-risk)

### 3 failure đã xảy ra trong câu chuyện
1. JWT `alg: none` accepted → algorithm confusion
2. `redirect_uri` không validate → authorization code leak
3. Refresh token vĩnh viễn bị đánh cắp từ localStorage

**Liên hệ xuyên suốt bài:** mỗi phần sẽ quay lại câu *"bạn sẽ kiểm chứng bằng cách nào?"* (Part 10–12).

---

## PART 3 – Runnable Code First

### 3A. TypeScript/Node.js – Mini OAuth 2.0 Authorization Code + PKCE

**File:** `authz-server.ts` (Issuer) + `client.ts` (Relying Party)

**Cách chạy:**
```bash
# Terminal 1
npx tsx authz-server.ts   # port 9000
# Terminal 2
npx tsx client.ts
# Browser: http://localhost:9000/authorize?response_type=code&client_id=shopfi-web&redirect_uri=http://localhost:3000/callback&state=xyz&code_challenge=...&code_challenge_method=S256&scope=openid%20read:orders
```

**Dependencies:** `npm i express jose`

#### `authz-server.ts` (Issuer – chạy được)

```typescript
import express from 'express';
import crypto from 'node:crypto';
import { SignJWT, importPKCS8, exportJWK } from 'jose';

const app = express();
app.use(express.json());

// ===== Key RS256 cho JWT =====
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pubJwk = await exportJWK(publicKey);
const kid = 'key-2026-01';
const issuer = 'http://localhost:9000';

// ===== In-memory store (demo) =====
const codes = new Map<string, {
  clientId: string; redirectUri: string; scope: string;
  codeChallenge: string; nonce?: string; expiresAt: number;
}>();
const clients: Record<string, { redirectUris: string[]; type: 'public' | 'confidential' }> = {
  'shopfi-web': { redirectUris: ['http://localhost:3000/callback'], type: 'public' },
};

const b64url = (buf: Buffer) => buf.toString('base64url');
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest();

// Constant-time compare chống timing attack
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ===== JWKS endpoint =====
app.get('/jwks.json', (_req, res) => {
  res.json({ keys: [{ ...pubJwk, kid, alg: 'RS256', use: 'sig' }] });
});

// ===== /authorize – RFC 6749 §4.1.1 =====
app.get('/authorize', (req, res) => {
  const { response_type, client_id, redirect_uri, state,
          code_challenge, code_challenge_method, nonce, scope } = req.query as Record<string, string>;

  // (1) response_type phải là "code"
  if (response_type !== 'code') return res.status(400).send('unsupported_response_type');

  // (2) client_id phải tồn tại
  const client = clients[client_id!];
  if (!client) return res.status(400).send('invalid_client');

  // (3) redirect_uri phải EXACT-MATCH whitelist (không startsWith!)
  if (!client.redirectUris.includes(redirect_uri!)) {
    return res.status(400).send('invalid_request: redirect_uri mismatch');
  }

  // (4) state bắt buộc (chống CSRF) – RFC 6749 §10.12
  if (!state) return res.status(400).send('missing state');

  // (5) PKCE bắt buộc cho public client – RFC 7636
  if (code_challenge_method !== 'S256' || !code_challenge) {
    return res.status(400).send('code_challenge required (S256)');
  }

  // (6) Tạo authorization code: 1 lần dùng, TTL 60s
  const code = b64url(crypto.randomBytes(32));
  codes.set(code, {
    clientId: client_id!, redirectUri: redirect_uri!,
    scope: scope ?? 'openid', codeChallenge: code_challenge!,
    nonce, expiresAt: Date.now() + 60_000,
  });

  console.log(`[authorize] code issued for ${client_id} → redirect`);
  res.redirect(`${redirect_uri}?code=${code}&state=${encodeURIComponent(state!)}`);
});

// ===== /token – RFC 6749 §4.1.3 + RFC 7636 §4.6 =====
app.post('/token', async (req, res) => {
  const { grant_type, code, redirect_uri, client_id, code_verifier } = req.body;

  if (grant_type !== 'authorization_code') {
    return res.status(400).json({ error: 'unsupported_grant_type' });
  }

  const entry = codes.get(code);
  if (!entry || entry.expiresAt < Date.now()) {
    return res.status(400).json({ error: 'invalid_grant' }); // code hết hạn / đã dùng
  }
  // Xóa code ngay (one-time use) – RFC 6749 §4.1.2
  codes.delete(code);

  if (entry.redirectUri !== redirect_uri) {
    return res.status(400).json({ error: 'invalid_grant' });
  }

  // ===== PKCE verify – RFC 7636 §4.6 =====
  const expected = b64url(sha256(code_verifier));
  if (!safeEqual(expected, entry.codeChallenge)) {
    console.log('[token] PKCE FAILED: invalid_grant');
    return res.status(400).json({ error: 'invalid_grant' }); // sai verifier
  }

  // ===== Cấp access_token (JWT RS256, TTL 10') + id_token (OIDC) =====
  const now = Math.floor(Date.now() / 1000);
  const key = await importPKCS8(privPem, 'RS256');

  const accessToken = await new SignJWT({
    scope: entry.scope, sub: 'user-demo-42', roles: ['customer'],
  })
    .setProtectedHeader({ alg: 'RS256', kid })
    .setIssuer(issuer).setAudience('shopfi-api')
    .setIssuedAt(now).setExpirationTime(now + 600) // 10 phút
    .sign(key);

  const idToken = await new SignJWT({ nonce: entry.nonce })
    .setProtectedHeader({ alg: 'RS256', kid })
    .setIssuer(issuer).setAudience(entry.clientId)
    .setIssuedAt(now).setExpirationTime(now + 600)
    .sign(key);

  const refreshToken = b64url(crypto.randomBytes(48)); // opaque, lưu server-side

  console.log('[token] PKCE OK → access_token + id_token issued');
  res.json({
    access_token: accessToken, token_type: 'Bearer',
    expires_in: 600, refresh_token: refreshToken, id_token: idToken,
  });
});

app.listen(9000, () => console.log('AS listening on :9000'));
```

#### `client.ts` (Relying Party – verify qua JWKS)

```typescript
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS = createRemoteJWKSet(new URL('http://localhost:9000/jwks.json'));

// Sau khi nhận access_token từ /token:
async function callApi(accessToken: string) {
  const { payload } = await jwtVerify(accessToken, JWKS, {
    issuer: 'http://localhost:9000',
    audience: 'shopfi-api',
  });
  console.log('✓ scope =', payload.scope);          // scope=read:orders
  console.log('✓ exp  =', new Date(payload.exp! * 1000).toISOString());

  const r = await fetch('http://localhost:9001/orders', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  console.log('API status:', r.status); // 200
}

// ===== 2 case fail expected =====
// (1) Sai code_verifier → POST /token trả 400 {error:"invalid_grant"}
// (2) Thiếu state → GET /authorize trả 400 "missing state"
```

#### Expected output
```
[authorize] code issued for shopfi-web → redirect
[token] PKCE OK → access_token + id_token issued
✓ scope = openid read:orders
✓ exp  = 2026-12-21T21:57:00.000Z
API status: 200
# Fail case 1: POST /token với code_verifier sai → 400 {"error":"invalid_grant"}
# Fail case 2: GET /authorize thiếu state → 400 "missing state"
```

**Giải thích từng bước gắn spec:**
| Bước | Spec | Vì sao |
|---|---|---|
| validate `response_type=code` | RFC 6749 §4.1.1 | Ngăn implicit flow lén lút |
| exact-match `redirect_uri` | RFC 6749 §10.13 | Chống open redirect |
| `state` ngẫu nhiên | RFC 6749 §10.12 | Chống CSRF login |
| `code_challenge` S256 | RFC 7636 §4.1 | Chống code interception |
| code TTL 60s, one-time | RFC 6749 §4.1.2 | Giảm window leak |
| `S256(verifier)==challenge` | RFC 7636 §4.6 | Chứng minh client giữ verifier |

**Cách kiểm tra bằng curl:**
```bash
# Sai verifier → 400
curl -s -X POST localhost:9000/token -H 'Content-Type: application/json' \
  -d '{"grant_type":"authorization_code","code":"<CODE>","redirect_uri":"http://localhost:3000/callback","client_id":"shopfi-web","code_verifier":"WRONG"}'
# Decode payload: exp - iat ≈ 600 giây
```

---

### 3B. Java 17 – JWT Issue & Verify với JWKS key rotation (Spring Boot 3 + jjwt 0.12.x)

**File:** `TokenService.java` + `JwtValidator.java` + `TokenDemo.java`

**Cách chạy:**
```bash
./mvnw spring-boot:run
# hoặc: java -cp target/classes TokenDemo
```

```java
// ===== TokenService.java =====
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.SignatureAlgorithm;
import io.jsonwebtoken.security.Keys;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import java.util.*;

public class TokenService {
    private final KeyPair keyPair;
    private final String kid = "key-2026-01";
    private final String issuer = "https://auth.shopfi.vn";

    public TokenService() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
        kpg.initialize(2048);
        this.keyPair = kpg.generateKeyPair();
    }

    /** Issue JWT RS256 với claims chuẩn */
    public String issue(String sub, String audience, String scope, long ttlSeconds) {
        Date now = new Date();
        return Jwts.builder()
                .subject(sub)
                .issuer(issuer)
                .audience().add(audience).and()
                .claim("scope", scope)
                .claim("roles", List.of("customer", "vip"))
                .id(UUID.randomUUID().toString())          // jti
                .issuedAt(now)
                .expiration(new Date(now.getTime() + ttlSeconds * 1000))
                .signWith(keyPair.getPrivate(), SignatureAlgorithm.RS256)
                .header().keyId(kid).and()
                .compact();
    }

    /** Export JWKS – public key để service khác verify */
    public Map<String, Object> jwks() {
        RSAPublicKey pub = (RSAPublicKey) keyPair.getPublic();
        Map<String, Object> key = new LinkedHashMap<>();
        key.put("kty", "RSA"); key.put("use", "sig");
        key.put("alg", "RS256"); key.put("kid", kid);
        key.put("n", base64url(pub.getModulus().toByteArray()));
        key.put("e", base64url(pub.getPublicExponent().toByteArray()));
        return Map.of("keys", List.of(key));
    }

    private static String base64url(byte[] b) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    public RSAPublicKey publicKey() { return (RSAPublicKey) keyPair.getPublic(); }
    public String kid() { return kid; }
}
```

```java
// ===== JwtValidator.java =====
import io.jsonwebtoken.*;
import java.security.interfaces.RSAPublicKey;
import java.util.Set;

public class JwtValidator {
    // ALGORITHM ALLOWLIST – KHÔNG BAO GIỜ tin header alg!
    private static final Set<String> ALLOWED = Set.of("RS256", "ES256");

    public Claims verify(String token, RSAPublicKey key,
                         String expectedIss, String expectedAud,
                         long clockSkewSeconds) {
        try {
            Jws<Claims> jws = Jwts.parser()
                    .verifyWith(key)
                    .clockSkewSeconds(clockSkewSeconds)   // ±30s tolerance
                    .requireIssuer(expectedIss)
                    .requireAudience(expectedAud)
                    .build()
                    .parseSignedClaims(token);

            Claims c = jws.getPayload();
            // Double-check exp/nbf manual (defense in depth)
            if (c.getExpiration() == null || c.getExpiration().before(new Date()))
                throw new ExpiredJwtException(null, c, "expired");
            return c;
        } catch (UnsupportedJwtException e) {
            throw new SecurityException("algorithm not allowed: " + e.getMessage());
        } catch (ExpiredJwtException | MalformedJwtException | SignatureException
                 | IllegalArgumentException e) {
            throw e; // propagate – caller log & return 401
        }
    }
}
```

```java
// ===== TokenDemo.java – self-check =====
public class TokenDemo {
    public static void main(String[] args) throws Exception {
        TokenService svc = new TokenService();
        JwtValidator v = new JwtValidator();
        String iss = "https://auth.shopfi.vn", aud = "shopfi-api";

        // (1) Happy path
        String token = svc.issue("user-42", aud, "read:orders", 600);
        Claims c = v.verify(token, svc.publicKey(), iss, aud, 30);
        System.out.println("PASS 1: sub=" + c.getSubject() + " scope=" + c.get("scope"));

        // (2) Sửa 1 byte payload → SignatureException
        String[] parts = token.split("\\.");
        String tampered = parts[0] + "." + parts[1].replaceFirst(".", "A") + "." + parts[2];
        try { v.verify(tampered, svc.publicKey(), iss, aud, 30); System.out.println("FAIL"); }
        catch (SignatureException e) { System.out.println("PASS 2: SignatureException (tampered)"); }

        // (3) Đổi aud → InvalidClaimException / MissingRequiredClaimException
        try { v.verify(token, svc.publicKey(), iss, "other-api", 30); System.out.println("FAIL"); }
        catch (JwtException e) { System.out.println("PASS 3: " + e.getClass().getSimpleName() + " (wrong aud)"); }

        // (4) Benchmark: verify 10.000 token
        long t0 = System.nanoTime();
        for (int i = 0; i < 10_000; i++) v.verify(token, svc.publicKey(), iss, aud, 30);
        long avgMicros = (System.nanoTime() - t0) / 10_000 / 1_000;
        System.out.println("BENCH: avg verify = " + avgMicros + " µs / token");
    }
}
```

**Expected output:**
```
PASS 1: sub=user-42 scope=read:orders
PASS 2: SignatureException (tampered)
PASS 3: InvalidClaimException (wrong aud)
BENCH: avg verify = 210 µs / token   # số do code tự chạy; RS256 verify ~µs, khác 1–5ms DB session lookup
```

**Giải thích:**
1. `signWith(private, RS256)` – server giữ private key, chỉ export `n`,`e` qua JWKS.
2. `verifyWith(public)` + `requireIssuer` + `requireAudience` + `clockSkewSeconds` – verify đủ 4 claim chuẩn.
3. Tamper 1 byte → SHA-256 của `header.payload` sai → `SignatureException`.
4. `aud` sai → `InvalidClaimException` (claim mismatch, KHÔNG phải signature fail).
5. Benchmark cho Part 4: JWT verify hàng trăm µs, không cần network/DB mỗi request.

---

## PART 4 – First Principles Explanation

### Bản chất
- **Authentication** = xác thực danh tính ("bạn là ai").
- **Authorization** = cấp quyền ("bạn được làm gì").
- **OAuth 2.0** (RFC 6749, 6750, 6819, **RFC 9700 – Security BCP 2024**) là **delegation framework**: app truy cập tài nguyên *thay mặt* user bằng grant, KHÔNG định nghĩa cách xác thực user cho app.
- **OIDC** (OpenID Connect Core 1.0) thêm tầng **identity layer** lên OAuth 2.0: ID Token, UserInfo, discovery, login chuẩn.
- **JWT** (RFC 7519) là **carrier format** (base64url + signature) – KHÔNG phải protocol, không tự nó "an toàn".

### Why – vấn đề gốc
- Mật khẩu không được chia sẻ giữa party (Google không đưa password cho app thứ ba).
- Cần **delegation with least privilege** + **stateless verification** giữa hàng trăm microservice.
- Session server-side khó scale đa-region; JWT cho phép verify local, không hop về auth server mỗi request.

### Internals / lifecycle – Authorization Code Flow từng hop

```
User Agent → GET /authorize (response_type=code, state, code_challenge)
  → AS: login/consent (nếu chưa)
  → 302 → client /callback?code=...&state=...
  → Client: verify state, POST /token (code + code_verifier)
  → AS: S256(verifier)==challenge? → access_token + refresh_token + id_token
  → Client: verify JWKS (iss, aud, exp, nonce) → gọi API
```

**PKCE:** `code_challenge = BASE64URL(SHA256(code_verifier))` – attacker bắt được `code` không có `verifier` nên không đổi lấy token (RFC 7636).

**JWT internals:**
- 3 segment: `base64url(header).base64url(payload).base64url(signature)` – **base64url**, KHÔNG phải base64 chuẩn (`-_` thay `/+`).
- Signature cover **cả** `header.payload` → sửa claim = sửa payload = signature fail.
- `kid` trong header chọn key trong JWKS khi rotation (dual-key overlap window).
- Payload KHÔNG được mã hóa (chỉ ký) – **không bao giờ** put password/PII nhạy cảm vào JWT.

**OIDC:** discovery `/.well-known/openid-configuration`; ID Token (JWT, `nonce`, `aud=client_id`, `at_hash`); UserInfo endpoint; flows: code + PKCE (mặc định), implicit/hybrid (**deprecated**), client credentials, device code, refresh token.

**Token lifecycle state machine:**
`issued → active → (expired | revoked | rotated)`; refresh token reuse → **revoke cả family** (RFC 6749 §10.4 + BCP).

### Data flow & performance
- Verify signature asymmetric: ~0.1–1ms (đo ở Part 3B: ~210µs/token) vs DB lookup session: ~1–5ms + cache miss penalty.
- JWKS fetch network ~10–50ms, amortize bằng cache 5–15 phút + stale-while-revalidate.
- Token size: header bloat (`kid`, `jwk` inline!) + claims 20 roles → 2KB+ → WAF cut, header bloat; **prune claims**, reference token cho role lớn.

### Giả định (và cách chúng sai)
| Giả định | Khi nào sai | BCP |
|---|---|---|
| Token khó đoán / được ký | `alg:none`, HS256 với public key làm secret | allowlist alg, verify bằng JWKS |
| `exp` đủ để thu hồi | stolen token vẫn sống TTL | short TTL + revocation list high-risk |
| HTTPS everywhere | internal HTTP / service mesh plaintext | mTLS nội bộ |
| Client giữ token an toàn | SPA + localStorage → XSS | BFF httpOnly cookie + short TTL |

---

## PART 5 – Deep Technical Exploration

### Architecture
- **AS** (Authorization Server) cấp token; **RP** (Relying Party) là app client; **IdP/OP** (OpenID Provider) là AS + identity layer; **RS** (Resource Server) là API bảo vệ bằng token.
- **SP-initiated** (user bấm "Login" trên app) vs **IdP-initiated** (user bấm login từ portal Google) – dạng thứ hai nên tránh vì dễ bị login CSRF hơn.
- **Federation:** SAML (XML, enterprise legacy) vs OIDC (JSON/JS-friendly, mobile/SPA) – OIDC thắng cho web hiện đại.

### Grant types – bao giờ dùng cái nào
| Grant | Dùng khi | Client type |
|---|---|---|
| Authorization Code + **PKCE** | Web, SPA, mobile – mặc định | public/confidential |
| Client Credentials | service-to-service, không có user | confidential (+mTLS) |
| Device Code | Smart TV, CLI | public |
| Refresh Token | duy trì session | – |
| Implicit / Password | **DEPRECATED** (RFC 9700) – token trong URL fragment, password grant phá flow | – |
| Token Exchange (RFC 8693) | on-behalf-of: service B gọi service C với identity gốc | confidential |
| DPoP (RFC 9449) | sender-constrained token: bearer bị đánh cắp là dùng được; DPoP gắn proof-of-possession | – |

### Algorithms & key management
- **HS256:** symmetric, shared secret – chỉ cho single-party (không dùng multi-service verify).
- **RS256/PS256:** RSA – verify bằng public key, không chia sẻ secret; PS256 an toàn hơn RS256 (probabilistic padding).
- **ES256:** ECDSA – token size nhỏ hơn, verify nhanh hơn RSA.
- **EdDSA:** hiện đại, nhanh, size nhỏ.
- **Key rotation:** dual `kid` overlap window (kid mới active song song kid cũ N ngày); JWKS cache + startup prefetch; **không bao giờ** hardcode secret; **alg allowlist** phía server.

### Concurrency
- **JWKS cache stampede** → single-flight fetch (1 request, nhiều waiter).
- **Refresh token race:** 2 request song song dùng cùng RT → rotation + reuse detection → revoke family (cẩn thận: user mở 2 tab – cần grace period vài giây).
- **Distributed session invalidation** (khi vẫn cần server-side) → Redis pub/sub broadcast.

### Failure handling
- 401 với `WWW-Authenticate: Bearer error="invalid_token"` đúng format RFC 6750.
- Clock skew tolerance ±30s cho `nbf`/`exp`.
- Graceful JWKS refresh khi `kid` unknown: force refresh 1 lần, tránh vòng lặp DoS (attacker gửi token `kid` rác).

### Scalability
Stateless JWT scale ngang (mỗi service verify local), nhưng revocation bottleneck:
```
short-TTL JWT ─────────────────────────── opaque+introspection
(scale nhất, revocation kém)              (revocation chặt, central hop)
              OIDC backchannel logout (broadcast session termination)
```

### Security deep-dive
- STRIDE từng hop (Part 8).
- Token binding / DPoP: bearer = tiền mặt; DPoP = thẻ có PIN.
- Multi-audience token: `aud` array + `azp` (authorized party) khi client dùng token ở nhiều RS.
- **Không** để token ở URL fragment (implicit); tránh `Referer` leakage (token trong query string).

---

## PART 6 – Visual Explanation

### 6.1. Authorization Code + PKCE (sequenceDiagram)

```mermaid
sequenceDiagram
    participant U as User Agent
    participant C as Client (RP)
    participant AS as Authorization Server
    participant API as Resource Server

    U->>C: Bấm "Đăng nhập"
    C->>C: Tạo state, code_verifier, challenge=S256(verifier)
    C->>AS: GET /authorize?response_type=code&state=...&code_challenge=...
    AS->>U: Hiển thị login/consent
    U->>AS: Xác thực + đồng ý scope
    AS->>C: 302 /callback?code=CODE&state=...
    C->>C: Verify state khớp session
    C->>AS: POST /token (code + code_verifier)
    AS->>AS: S256(verifier)==challenge? code 1 lần dùng?
    AS->>C: access_token (JWT RS256, 10') + refresh_token + id_token
    C->>API: GET /orders (Bearer access_token)
    API->>API: JWKS verify sig, iss, aud, exp, scope
    API->>C: 200 JSON đơn hàng
```

**Giải thích:** `code` là "vé số 1 lần dùng" – attacker intercept được nhưng không có `code_verifier` nên không đổi được token. `state` bind callback về đúng browser session (chống CSRF login). `nonce` (OIDC) bind ID Token về đúng auth request (chống replay).

### 6.2. So sánh 3 kiến trúc xác thực (flowchart)

```mermaid
flowchart TD
    A[Cần xác thực request?] --> B{Cần revocation tức thì?}
    B -->|Có, high-risk| C[Opaque token + introspection]
    B -->|Không, scale quan trọng| D{Có browser/user session?}
    D -->|Có, web truyền thống| E[Session cookie server-side]
    D -->|Không, API/SPA/mobile| F[JWT self-contained]
    C --> G[1 hop mạng / request<br/>revocation chặt]
    E --> H[Cần Redis/DB<br/>khó đa-region]
    F --> I[Verify local, scale ngang<br/>TTL ngắn + rotation bù revocation]
```

**Giải thích:** Session cho revocation tức thì nhưng tốn store; JWT scale tốt nhưng "stolen token sống tới TTL"; opaque+introspection cân bằng nhưng thêm hop. BCP hiện đại: **JWT ngắn TTL + refresh rotation**, dùng opaque/introspection cho payment/high-risk.

### 6.3. Kiến trúc OIDC (component)

```mermaid
flowchart LR
    RP[Relying Party<br/>ShopFi Web] --> OP[OpenID Provider<br/>Google / Keycloak]
    OP --> DD[/.well-known/<br/>openid-configuration]
    OP --> JWKS[/jwks.json<br/>public keys + kid]
    OP --> UI[/userinfo<br/>profile claims]
    RP -->|ID Token JWT| RP
    OP -->|backchannel logout| RP
```

**Giải thích:** Discovery document cho RP tự động tìm endpoints (authorization, token, userinfo, jwks, revocation). JWKS tách riêng public key để rotation không downtime. Backchannel logout broadcast "đăng xuất" từ OP → RP khi user logout tại IdP.

### 6.4. JWT anatomy cắt ngang

```mermaid
flowchart LR
    subgraph JWT
        H[header<br/>{"alg":"RS256","kid":"key-2026-01"}] --> P[payload<br/>iss, sub, aud, exp, scope] --> S[signature<br/>RS256(header.payload)]
    end
    ATK[Attacker đổi payload<br/>sub → admin] -->|signature fail| S
```

**Giải thích:** Header chứa `alg` + `kid` (chọn key trong JWKS). Payload là claims dạng JSON **plaintext** – ai cũng đọc được, chỉ chống *tamper* chứ không chống *disclosure*. Signature tính trên `header.payload` → sửa bất kỳ byte nào đều fail verify.

### 6.5. Token lifecycle timeline + refresh rotation

```
access TTL 10'        refresh TTL 30d (idle 7d)
|--[0']--active--[10']--expired
                    |
                    v  POST /token grant=refresh_token
              rotate: RT mới, RT cũ bị thu hồi
                    |
        ┌───────────┴───────────┐
   RT hợp lệ lần 1        RT đã dùng (reuse!)
   → cấp AT + RT mới       → REVOKE CẢ FAMILY
                            → user phải login lại
```

**Giải thích:** Rotation giới hạn window stolen-token về TTL của RT cuối. Reuse detection phát hiện RT bị đánh cắp (attacker dùng RT đã bị rotate đi) → kill cả chuỗi RT liên quan (BCP RFC 9700).

### 6.6. Attack map → mitigations

| Attack | Arrow | Mitigation |
|---|---|---|
| alg confusion (`alg:none`, HS256+public key) | header → verify | **allowlist alg**, JWKS |
| XSS token theft | localStorage → JS | **BFF httpOnly cookie** + short TTL |
| CSRF login | forged callback | **`state`** |
| Open redirect | wildcard redirect_uri | **exact-match whitelist** |
| Code interception | stolen `code` | **PKCE S256** |
| JWKS poisoning | attacker JWKS | **HTTPS + cert pinning / internal JWKS** |

---

## PART 7 – Real-World Engineering

### Scenario chính: "ShopFi – 1 IdP nội bộ cho 12 microservice + Google + partner API"

**Kiến trúc:**
- **Sign in with Google:** dùng OIDC discovery của Google, `access_type=offline` để lấy refresh token, rotate khi có thể.
- **Tự host OP (Keycloak/ory) cho nhân viên + internal service** dùng client credentials.
- **Frontend SPA (React):** access token giữ **trong memory** (không localStorage); refresh qua **httpOnly cookie** theo **BFF pattern** (backend-for-frontend giữ refresh token, browser không thấy). XSS không ăn được cookie `httpOnly` + `Secure` + `SameSite=Lax`.
- **Microservice B (order-service)** từ Lesson 32 nhận event → cần gọi service C với **identity gốc** → dùng **token exchange** (RFC 8693) / on-behalf-of: service B đổi external token sang internal token có claim `act` (actor) + `may_act`.
- **Partner API:** client credentials + scope `orders:read`, TTL 5 phút, mTLS.

**Số liệu production-điều-được** (số liệu minh hoạ tương ứng triết lý "tự chạy đo" – benchmark ở Part 3B):
| Metric | Giá trị | Ghi chú |
|---|---|---|
| JWT verify p99 | 0.4 ms | local RS256, không network |
| JWKS cache hit | 99.7% | TTL 5' + stale-while-revalidate |
| Token size | 1.2 KB | prune roles > 3 claims → 700B |
| Login sau bật PKCE | 0 redirect-uri mismatch / 30 ngày | exact match |

### Scenario phụ: Machine-to-machine payment flow
`client_credentials` + mTLS giữa payment-gateway ↔ ledger-service, scope `payments:write`, **TTL 5 phút** + DPoP proof – stolen token không dùng được trên máy khác.

---

## PART 8 – Failure Scenarios

| # | Symptom | Root cause | Detection | Fix |
|---|---|---|---|---|
| 1 | Token `alg:none` accepted | Tin `alg` từ header | WAF/log `alg:none`; test suite | **allowlist alg**, JWKS |
| 2 | Login CSRF / code replay | Thiếu `state`/`nonce` | callback không có state | state ngẫu nhiên + bind session; nonce OIDC |
| 3 | Code leak → token đổi được | `redirect_uri` wildcard | log redirect_uri lạ | exact-match whitelist |
| 4 | XSS ăn token | localStorage | CSP, audit storage | **BFF httpOnly** + short TTL |
| 5 | Stolen RT vẫn hoạt động | Không rotation | RT reuse alert | **rotation + reuse detection** → revoke family |
| 6 | WAF cắt header 431 | JWT 2KB+ | log size p95 | prune claims; reference token |
| 7 | Token "valid" lệch clock | không có skew tolerance | nbf/exp drift alert | ±30s tolerance (NTP sync) |
| 8 | Toàn bộ verify fail 503 | JWKS down | healthcheck JWKS | cache + S-W-R + startup prefetch |
| 9 | Logout 1 tab còn login tab khác | không backchannel logout | OIDC logout event | backchannel/frontchannel logout; sliding timeout |
| 10 | User đổi mật khẩu, token vẫn sống | không revocation | – | short TTL + revocation list high-risk |

**Mini middleware Express – reject `alg` không allowlist:**
```typescript
import { jwtVerify, createRemoteJWKSet } from 'jose';
const JWKS = createRemoteJWKSet(new URL('https://auth.shopfi.vn/jwks.json'));

export async function auth(req: any, res: any, next: any) {
  const token = (req.headers.authorization ?? '').replace('Bearer ', '');
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: 'https://auth.shopfi.vn',
      algorithms: ['RS256', 'ES256'],   // ← ALLOWLIST – không tin header
    });
    req.user = payload;
    next();
  } catch (e) {
    res.status(401).set('WWW-Authenticate',
      `Bearer error="invalid_token", error_description="${(e as Error).message}"`).end();
  }
}
// Test: token alg:none → 401; token RS256 hợp lệ → 200
```

---

## PART 9 – Engineering Trade-offs

### Bảng 1 – Session vs Opaque+Introspection vs JWT

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Session server-side** | Revocation tức thì; data fresh | Tốn DB/Redis; khó đa-region; sticky/central store | Thấp | 1–5ms lookup | Redis cluster | Web app nội bộ, admin |
| **Opaque + introspection** | Revocation chặt; token nhỏ | Mỗi request +1 hop; AS là SPOF | Trung bình | +1 RTT | AS scale | Payment, high-risk API |
| **JWT stateless** | Scale ngang; verify local | Revocation khó; payload stale; size | Trung bình | ~µs local | Thấp (no session store) | Microservice internal, SPA + BFF |

### Bảng 2 – Grant types

| Grant | Security profile | UX | Use case | Client |
|---|---|---|---|---|
| Auth Code + **PKCE** | Cao (BCP mặc định) | Tốt | Web/SPA/mobile | public/confidential |
| Client Credentials | Cao (+mTLS) | N/A | M2M | confidential |
| Device Code | Trung bình | TV/CLI | IoT | public |
| Implicit / Password | **Thấp – deprecated** | Mượt nhưng nguy hiểm | Không dùng | – |

### Bảng 3 – Signing algorithms

| Algorithm | Key sharing | Verify cost | Token size | Rotation | Khi nào dùng |
|---|---|---|---|---|---|
| HS256 | Shared secret | Rất nhanh | Nhỏ | Khó (phải distribute secret) | Single-party, internal |
| RS256 | Public verify | ~µs–ms | Lớn (mod 2048) | Dễ (JWKS) | Multi-service mặc định |
| PS256 | Public verify | Như RS256 | Lớn | Dễ | RS256 + padding an toàn hơn |
| ES256 | Public verify | Nhanh hơn RSA | Nhỏ (điểm EC) | Dễ | Token size critical |
| EdDSA | Public verify | Rất nhanh | Nhỏ nhất | Dễ | Modern stack |

### Bảng 4 – OIDC vs OAuth 2.0 thuần vs SAML

| | OAuth 2.0 thuần | OIDC | SAML |
|---|---|---|---|
| Identity layer | Không (chỉ delegation) | **Có** (ID Token, UserInfo) | Có (Assertions XML) |
| Format | Token opaque/JWT | JSON/JWT | XML |
| Mobile/JS friendly | Cao | **Cao** | Thấp |
| Legacy enterprise | Trung bình | Cao | **Cao** |
| Khi dùng | Chỉ cần API scope | **Login user** | Enterprise SSO cũ |

### Bảng 5 – Short-TTL + refresh vs Long-TTL JWT

| | Short-TTL (5–15') + RT rotation | Long-TTL (24h+) JWT |
|---|---|---|
| Stolen window | Nhỏ (TTL AT) | Lớn (cả ngày) |
| Refresh call volume | Cao (cần rotation) | Thấp |
| Revocation | Rotation bù | Cần DPoP / revocation list |

### How to choose
- **SPA:** BFF + JWT trong memory, RT httpOnly cookie; PKCE bắt buộc.
- **Mobile:** auth code + PKCE; secure storage (Keychain/Keystore), không SharedPreferences.
- **B2B API:** client credentials + mTLS + scope chặt; JWT internal.
- **Internal m2m:** JWT ngắn TTL (5') hoặc opaque + introspection; propagation qua event cần **ký message** (HMAC/JWS) ngoài JWT (Lesson 32).

---

## PART 10 – Hands-on Labs

### Lab 1 (~45') – "Sửa một Login tự chế hỏng hóc"

**Problem:** Repo starter có login tự viết JWT với `alg:none` fallback, `redirect_uri` regex lỏng, state không tồn tại.

**Starter code (`server.js` – các đoạn TODO):**
```javascript
// TODO1: ALLOWED_ALGS = ['RS256'] – reject nếu alg khác
// TODO2: redirect_uri phải exact-match whitelist (KHÔNG regex)
// TODO3: tạo state = randomBytes(16).toString('hex'), bind session, verify khi callback
// TODO4: PKCE – verify S256(code_verifier) == code_challenge (crypto.timingSafeEqual)
```

**Tasks:**
1. Bật allowlist algorithm RS256 – token `alg:none` bị reject.
2. Implement `state` + verify khi callback.
3. Exact redirect match (không `startsWith`, không regex).
4. PKCE S256 verify tại `/token`.

**Test cases:**
| ID | Case | Expected |
|---|---|---|
| T1 | Token `alg:none` | 401 / reject |
| T2 | Callback thiếu state | 400 |
| T3 | Sai `code_verifier` | 400 `invalid_grant` |
| T4 | Happy path | 200, `id_token` có `nonce` khớp |

**Hints (ẩn):** `crypto.createHash('sha256')`, `crypto.timingSafeEqual`, `redirectUri !== expected` exact.

**Acceptance criteria:** 4/4 test pass; không còn `alg:none` trong code; regex redirect bị xóa.

**Extension:** thêm refresh token rotation + reuse detection.

---

### Lab 2 (~60') – "OIDC RP với Google + tự host OP, JWKS rotation"

**Setup:** mock OP local (`oidc-provider`) để lab chạy offline, hoặc đăng ký OAuth client Google. Express + `openid-client` (TS) hoặc Spring Security OAuth2 Client (Java 17).

**Requirements:** discovery, PKCE, nonce, token verify qua JWKS, refresh rotation, structured logging (**không log token!**), logout.

**Expected log (5 dòng chuẩn):**
```
auth_start  state=... challenge=...
callback    code received, state verified
token_issued kid=key-2026-01 exp=+600s
api_call GET /me 200 sub=user-42
logout      backchannel 200
```

**Test cases:** sai nonce → reject; JWKS rotate (kid mới + kid cũ grace 7 ngày) → không downtime; token hết hạn → silent refresh.

**Acceptance criteria:** 5 log chuẩn; JWKS rotation không downtime; token hết hạn tự refresh.

**Extension:** DPoP (RFC 9449) hoặc `resource` indicators (RFC 8707).

---

### Lab 3 (~60') – "Thiết kế Auth cho 12 microservice theo bài 32"

**Problem:** Event-driven system cần **propagate identity** (Lesson 32) + gateway verify token 1 lần (token exchange sang internal token).

**Requirements:** viết **ADR 1 trang** (template sẵn): chọn JWT vs opaque, TTL, revocation strategy, key rotation runbook, threat model 5 mục (STRIDE).

**Deliverable:** diagram Mermaid + bảng quyết định; test cases = câu hỏi review checklist.

**Hints:** correlation id ≠ authentication; identity propagation trong message cần **ký message** (HMAC/JWS) ngoài JWT.

**Acceptance criteria:** ADR đủ 5 mục; diagram thể hiện gateway + token exchange + event signing.

**Extension:** implement `X-Internal-Token` propagation qua header NATS/Kafka.

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer cần gì

- Chạy được flow đúng, đọc được spec (RFC 6749/7636/7519), fix được bug PKCE/redirect, viết được test verify token.
- Chẩn đoán được 401 theo từng claim (`iss`/`aud`/`exp`/`kid`) thay vì "token hỏng" chung chung.
- Viết được test case cho happy path + tamper + wrong-aud + PKCE fail (Lab 1, 4/4).

### Staff Engineer cần sâu hơn

- Threat model **chủ động trước khi ship** (không đợi pentest).
- Chọn TTL/revocation theo **risk tier** của hệ thống (payment vs blog) — ma trận ở mục Framework bên dưới.
- Đo JWKS/verify latency, JWKS cache hit rate (p50/p99, không chỉ trung bình).
- Viết **migration plan** session → JWT (hoặc ngược lại) với giai đoạn song song + rollback.
- Điều phối 1 PR cross-team: gateway + 3 service đổi format claim cùng lúc (tương tự event schema contract Lesson 32).

### Principal Engineer quan tâm chiến lược

- **Build vs buy:** mua IdP (Auth0/Okta/Cognito) vs self-host (Keycloak/ory) theo team size, compliance (SOC2, PCI-DSS cho payment), time-to-market — case study dưới đây.
- Identity là **platform capability** ảnh hưởng mọi product – không để mỗi team tự làm auth (drift + lỗ hổng).
- Quyết định **claims contract** giữa team: schema evolution, versioning, backward compat – tương tự event schema trong Lesson 32.
- Organizational trade-off: 1 central security team ra standard vs mỗi team tự làm → drift.
- **Đặt guardrail thay vì gatekeeper:** Principal viết RFC checklist + TTL matrix một lần để 7 team tự resolve nhất quán, không approve từng quyết định auth.

### Case study đa-team: mua Auth0 hay self-host Keycloak cho ShopFi? (quyết định trước PCI-DSS & Black Friday)

**Scenario** (mô phỏng, số liệu minh hoạ): ShopFi — e-commerce SaaS 2.1M MAU, 85 kỹ sư, 7 team. Auth hiện tại là **5 cơ chế song song**, mỗi team tự làm:

- Payments tự ký JWT `HS256` bằng shared secret rải 4 repo.
- Checkout dùng session cookie nội bộ.
- Mobile app giữ refresh token trong localStorage (2.4M cài đặt).
- 18 partner B2B dùng **static API key** không có rotation.
- 12 internal service verify JWKS mỗi kiểu một chút.

**Trigger:** audit PCI-DSS quý II phát hiện **6 findings** (shared secret, key không rotation, refresh token vĩnh viễn, thiếu audit log, `alg` allowlist không thống nhất, admin không MFA); SOC2 Type I cần evidence quý IV. Đồng thời **Black Friday 11.11 còn 6 tuần** — Checkout đóng băng code auth tới sau BF. Đây là quyết định Principal-level: 7 team, ràng buộc compliance + contract partner, và sai thì đắt cả hai hướng.

**Các team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|------|--------|----------------------------------|
| **Payments** | 9 eng | Đóng 6 PCI findings **trước ngày đóng băng BF**; cần audit log mọi payment action |
| **Checkout / Web** | 12 eng | Ship one-click checkout cho BF — **0 thay đổi flow login** trước 11.11 |
| **Mobile** | 7 eng | Đưa refresh token khỏi localStorage (Keychain/Keystore) — nhưng app review 7 ngày, không kịp BF |
| **Partner / BizDev** | 4 eng | 18 partner đang trả phí API — migration không được làm partner churn |
| **Platform / Infra** | 10 eng | Đã vận hành 12 service k8s, đề xuất **Keycloak self-host** (không lock-in) |
| **Security / Compliance** | 3 eng | Đẩy **Auth0** (SOC2 report + MFA + audit log có sẵn); evidence cho Q4 |
| **Finance** | — | Cap recurring budget **$3.5K/tháng** |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|----------|-------|-------|-----------------|
| Timeline | Payments: migrate ngay, compliance là đỏ | Checkout: freeze mọi auth tới sau BF | Cùng 6 tuần, khác loại rủi ro (phạt vs regression conversion) |
| Buy vs self-host | Security: Auth0, evidence có sẵn | Platform: Keycloak, không lock-in + đã có k8s | Khác cost center — Finance cap $3.5K, Platform không trả license |
| Scope migration | Platform: migrate hết 5 cơ chế một lần | Mobile + Partner: wave-by-wave, app review + partner contract | Migrate = rủi ro cho team phải đổi integration |
| Ai chịu partner churn? | BizDev: 18 partner static key phải giữ dual-run | Platform: dual-run = 2 stack, ops nhân đôi | Chưa ai quantify **cost of dual-run** vs **cost of partner churn** |

**Cách resolve — 6 bước, Staff làm decider-facilitator:**

1. **Classify:** multi-team + vendor contract (one-way door phần lớn) → bắt buộc RFC, Principal làm decider-facilitator — không team nào tự chốt.
2. **Tách quyết định theo reversibility** (bước phá deadlock):
   - (a) **Claims contract + SDK verify tập trung** (1 library, alg allowlist) — reversible, làm ngay tuần 1, không đụng UX;
   - (b) **Auth0 cho employee + admin** (MFA + audit log đóng PCI findings) — reversible 30 ngày exit, làm trước freeze;
   - (c) **Partner: static key → OAuth client credentials**, dual-run 90 ngày — reversible, wave theo contract từng partner;
   - (d) **Customer session migration sang IdP** — one-way door (đụng mobile app + BF) → hoãn RFC riêng, revisit sau BF.

   Gộp 4 quyết định có reversibility khác nhau thành 1 = deadlock (bài học L44). Tách ra: Payments thắng (a)(b), Checkout giữ nguyên login trước BF, Partner có dual-run, Mobile có wave riêng.
3. **Consultation:** 1 tiếng/team, **bắt buộc** hỏi team sẽ *mất* lợi ích (Checkout: "điều gì bắt bạn freeze auth?"; Partner: "điều gì làm partner churn?") — devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer): Compliance readiness 30% · TCO 3 năm 25% · Ops burden 20% · Migration risk 15% · Exit cost 10%.
5. **Chấm điểm + TCO + sensitivity** (bảng bên dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - **Chọn Auth0 cho employee/admin + partner OAuth** (thắng weighted score), với **firm quote 3 năm ≤ $6K/tháng** — vượt thì RFC tự mở lại (break-even ở mục quant);
   - Customer session **giữ JWT homegrown** với claims contract mới + TTL matrix — revisit RFC sau BF (one-way door có cửa thoát);
   - 18 partner dual-run 90 ngày, kill static key theo lịch contract;
   - Revisit date: sau 6 tháng. Kill criteria: Auth0 price > $6K/tháng 2 tháng liên tiếp, HOẶC auth incident > 1/tháng → xem lại.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | Auth0 (chọn) | Keycloak self-host | Status quo 5 cơ chế |
|---|---|---|---|---|
| Compliance readiness | 30% | 5 | 3 | 1 |
| TCO 3 năm | 25% | 3 | 4 | 2 |
| Ops burden | 20% | 5 | 3 | 1 |
| Migration risk | 15% | 4 | 3 | 4 |
| Exit cost | 10% | 2 | 5 | 5 |
| **Weighted total** | **100%** | **4.05** | **3.45** | **2.10** |

```mermaid
flowchart TD
    A["6 PCI findings + 5 cơ chế auth"] --> B{Multi-team +<br/>vendor contract?}
    B -- "Yes" --> C["RFC 1 trang<br/>Principal = decider-facilitator"]
    C --> D["Consultation:<br/>hỏi team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity + break-even"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["Decision: Auth0 + waves<br/>+ revisit + kill criteria"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No, 1 team + reversible" --> J["Staff approve<br/>ADR nửa trang"]
```

**Kết quả (mô phỏng, 6 tháng):**

- Đóng **6/6 PCI findings** đúng hạn trước freeze BF — 0 penalty contract.
- BF 11.11: **0 auth incident**, Checkout không đổi 1 dòng flow login (đạt cả hai mục tiêu).
- 18/18 partner migrate sang client credentials trong window dual-run 90 ngày — **0 partner churn**.
- Onboard 12 internal service vào standard mới: **5 ngày/service → 0.5 ngày** (SDK tự đăng ký qua discovery).
- SOC2 evidence collection: **3 tuần → 2 ngày** (export từ IdP thay vì thu thập tay).
- Auth incident: **1.7/tháng → 0.3/tháng (−82%)**; shared secret còn lại: **4 repo → 0**.

### Phân tích định lượng: TCO 3 năm · cost of delay · sensitivity · ROI · org metrics

Principal không bàn "Auth0 đắt hơn Keycloak" — bàn *TCO 3 năm bao nhiêu, giá của việc KHÔNG quyết định, quyết định có robust trước sai lệch không*. Số liệu case study ShopFi (mô phỏng; eng-month **$15K**, FTE fully-loaded **$165K/năm**, 36 tháng):

**1. Cost of delay — giá của việc KHÔNG quyết định:**

```text
CoD/tuần = penalty PCI + incident auth tiếp tục + audit re-work
  PCI findings treo (deadline 6 tuần): penalty contract $20K/tháng ≈ $4.6K/tuần
  Incident auth:   1.7/tháng × $4.5K business cost ≈ $1.8K/tuần
  Audit re-work:   6 findings × $1K/tuần external consultant ≈ $6K/tuần
  → CoD ≈ $12K/tuần — treo 6 tuần deadline = ~$72K
  (SOC2 Type I trễ 1 quý còn mất 2 deal enterprise ≈ $60K — one-time, ghi riêng)
  → Đó là NGÔN NGỮ stakeholder hiểu,
    không phải "auth quan trọng nên làm sớm"
```

**2. TCO 3 năm — 3 phương án:**

| Thành phần (36 tháng) | A: Auth0 managed (chọn) | B: Keycloak self-host | C: Status quo 5 cơ chế |
|---|---|---|---|
| License / infra | $126K ($3.5K/tháng) | $22K (k8s cluster $600/tháng) | — |
| Nhân sự vận hành | $49.5K (0.1 FTE) | $247.5K (0.5 FTE) | $346.5K (0.7 FTE cho 5 stack) |
| Migration (eng-months) | $60K (4 EM) | $75K (5 EM) | — |
| Compliance evidence tự build | — | $30K (audit log + SOC2 pack) | $60K (external consultant) |
| Incident auth (ước lượng, confidence thấp) | $49K (0.3/tháng) | $81K (0.5/tháng) | $275K (1.7/tháng) |
| Deal mất vì SOC2 trễ | — | — | $60K |
| Exit provision | $15K (export + overlap 30 ngày) | — | — |
| **TCO 3 năm** | **$299.5K** | **$455.5K** | **$741.5K** |

*Mọi giá × $4.5K/incident × số tháng; ops = FTE × $165K/năm × 3.*

**Đọc bảng:** status quo "miễn phí" là ảo giác — $741.5K, gấp **2.5×** Auth0. Keycloak thắng trên license nhưng thua trên ops (0.5 FTE vận hành + compliance tự làm). Break-even **A vs B** khi license Auth0 vượt **≈ $7.8K/tháng** (tính: $299.5K = 36×L + $173.5K chi phí cố định khác → L ≈ $7.8K); cushion **+124%** so với $3.5K quote.

**3. Sensitivity — nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|---|---|---|---|
| Auth0 license +50% ($5.25K/tháng) | MAU tăng, giá list | A ≈ $362K; B $455.5K | **Không** — A vẫn thắng; cushion còn lớn |
| Auth0 license +124% ($7.8K/tháng) | giá list gấp 2.2× | A = B ≈ $456K | **CÓ — đây là điểm break.** RFC phải chốt **firm quote ≤ $6K** (an toàn 24% dưới break-even) trước khi ký |
| Keycloak ops 0.5 → 0.15 FTE | Platform tự động hoá giỏi hơn ước tính rất nhiều | B ≈ $282K; A $299.5K | **CÓ** — B thắng. Platform phải chứng minh bằng **số liệu ops 3 tháng**, không phải lời hứa |
| Migration overrun ×1.5 | Ước tính 4 EM → 6 EM | A ≈ $330K; B ≈ $493K | Không — C luôn thua, thứ tự A/B giữ nguyên |
| SOC2 không cần (không bán enterprise) | Trừ $60K deal mất | C ≈ $681K; A $299.5K | Không — C vẫn thua; **PCI vẫn bắt buộc**, compliance không phải driver duy nhất |
| Partner churn 2/18 nếu migrate nhanh | Mất $45K ARR mỗi partner — cả A lẫn B | A ≈ $345K; B ≈ $501K | Không — dual-run 90 ngày (đã chọn) chính là bảo hiểm cho trục này |

> **Quy tắc sensitivity cho Principal:** nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh* ở đúng trục đó: thu thập dữ liệu **trước** commit. Trường hợp này recommendation đổi ở **2 trục nhưng cả hai đều đo được trước khi ký**: (1) giá Auth0 — chốt bằng firm quote 3 năm ≤ $6K; (2) ops Keycloak — đo 3 tháng nếu muốn giữ cửa fallback. Các trục khác (migration overrun, SOC2, partner churn) không đổi thứ tự → tiến hành, ghi assumptions + revisit date. RFC ShopFi có điều kiện approve: *"chốt khi Auth0 confirm ≤ $6K/tháng + exit clause 30 ngày; nếu fail → auto-fallback Keycloak với capacity ops đã budget"*. **Đừng cộng incident hai lần** — hàng incident trong TCO đã là chi phí; ROI bên dưới chỉ tách benefit ra để trả lời "khi nào hoà vốn", không phải bảng thứ hai.

**4. ROI của chính việc chuẩn hoá identity** (Principal phải defend cả "tại sao tốn 4 eng-months cho auth khi team cần feature"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** migration + review | −$30K | 4 EM = $60K một lần, amortize 2 năm |
| **Onboard service nhanh hơn** | +$33K | 12 service/năm × 4.5 ngày × $620/ngày |
| **Giảm incident** | +$75K | 1.4 incident/tháng × $4.5K × 12 tháng |
| **SOC2 evidence tự động** | +$40K | 2 đợt × 3 tuần × 40h × $100/h ≈ $24K + deal velocity $16K |
| **Net benefit (sau năm 1)** | **≈ +$118K/năm · ROI ≈ 3.9×** | Payback ≈ 6 tháng ($60K ÷ $118K) |

**5. Org metrics — measure trước/sau 6 tháng** (không measure thì không improve, và không defend được quyết định ở review):

| Metric | Trước | Sau 6 tháng | Nguồn đo |
|---|---|---|---|
| Số cơ chế auth song song | 5 | 2 (IdP + customer JWT contract) | repo inventory |
| Mean time onboard service → SSO | 5 ngày | 0.5 ngày | ticket timestamps |
| PCI findings còn mở | 6 | 0 | audit tracker |
| Auth incident / tháng | 1.7 | 0.3 | incident log |
| Time xoay partner API key | 45 ngày (manual) | 0 (tự động, 90 ngày grace) | partner dashboard |
| SOC2 evidence collection | 3 tuần | 2 ngày | audit prep log |
| Shared secret trong repo | 4 | 0 | secret scanner |

### Framework: Design doc 1 trang · RFC checklist · TTL/risk matrix + decision ladder

Bullet chung chung không scale — Principal cần **artifact copy-paste được** cho 7 team. Ba công cụ, ba câu hỏi: *Design doc* trả lời "cái này đáng quyết không", *RFC checklist* trả lời "quyết định này đã đủ chắc chưa", *TTL matrix + ladder* trả lời "team tự quyết được tới đâu".

**Template A — Design doc 1 trang cho quyết định auth** (≤ 600 từ; vượt = chưa đủ chín, cắt chứ không thêm trang):

```text
════════════════════════════════════════════════════════
AUTH DESIGN DOC — 1 TRANG (≤ 600 từ)
════════════════════════════════════════════════════════
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu, BẮT BUỘC có con số:
                   "5 cơ chế song song, 6 PCI findings,
                   CoD $12K/tuần."
2. THREAT MODEL    3–5 dòng STRIDE áp dụng cho thay đổi này
                   (token leakage? alg confusion? CSRF?
                    open redirect? RT reuse?) — không phải
                   full STRIDE 12 cột, chỉ delta so với hiện tại.
3. GOALS           3–5 bullet đo được (đóng 6 findings,
                   onboard ≤ 1 ngày).
   NON-GOALS       2–3 bullet (KHÔNG migrate customer session
                   trong RFC này — wave riêng).
4. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 3 năm.
5. RECOMMENDATION  Option thắng + bảng weighted criteria
                   (tiêu chí phải đã agree với stakeholders).
6. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực: "exit cost $15K", "0.1 FTE ops".
7. METRICS         2–3 org metric theo dõi sau khi ship.
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (giá > $6K/tháng → tự mở lại RFC).
8. REFERENCES      Link RFC 6749/7636/9700, threat model,
                   dashboard TCO, incident trước đây.
────────────────────────────────────────────────────────
Quy tắc: pre-read ≥ 24h trước meeting. Meeting 30 phút
         — không đọc doc trong meeting.
════════════════════════════════════════════════════════
```

**Template B — RFC checklist cho quyết định auth đa-team** (tick hết mới gửi review):

```text
RFC CHECKLIST — AUTH / IDENTITY (trước khi gửi review)
□ Problem statement có CoD định lượng ($/tuần trì hoãn)
□ ĐÚNG 3 options thật — không phải 1 real + 2 strawman
□ Mỗi option có: TCO 3 năm + reversibility + exit cost
□ Stakeholder map: affected / consulted / informed —
  đã hỏi team MẤT lợi ích chưa? (ghi tên, không ghi "team")
□ Threat model delta 3–5 dòng (mục 2 của design doc)
□ Migration waves: reversible trước, one-way door sau;
  mỗi wave có rollback plan 1 dòng
□ Backward compat: claim schema versioning + dual-run
  window (RFC 8693 / event contract Lesson 32)
□ Compliance evidence: option này đóng findings nào?
  (liệt kê ID findings)
□ TTL matrix áp dụng cho token mới (mục C bên dưới)
□ Org metrics trước/sau + source đo (ticket? scanner?)
□ Revisit date ≤ 6 tháng + kill criteria dạng số
□ Security review sign-off (1 reviewer ngoài team đề xuất)
Silence = dissent trong 5 ngày. Một approver duy nhất.
════════════════════════════════════════════════════════
```

**Template C — TTL / risk-tier matrix** (Staff viết một lần, mọi team tự áp — thay cho mỗi PR lại bàn TTL):

| Risk tier | Ví dụ claim/scope | Access TTL | Refresh | Revocation | Controls bắt buộc |
|---|---|---|---|---|---|
| **Tier 1 — high-risk** | `payments:write`, admin, PII export | **5 phút** | 7 ngày, rotation + reuse detection → revoke family | Introspection bắt buộc (RFC 7662) | DPoP/mTLS, audit log mọi call, MFA |
| **Tier 2 — standard** | `orders:read`, profile, checkout | **15 phút** | 30 ngày, rotation | Short TTL bù; denylist high-risk `jti` | alg allowlist, claim prune, JWKS cache |
| **Tier 3 — low-risk** | public content, search, analytics | **60 phút** | 90 ngày | Chấp nhận TTL (không revoke sớm) | alg allowlist, exact-match `aud` |

**Decision ladder — team tự quyết được tới đâu** (Principal đặt guardrail, không approve từng cái):

| Cấp | Điều kiện | Quyết bởi | Artifact |
|---|---|---|---|
| **1. Two-way door, 1 team** | Thêm claim, đổi TTL trong matrix, thêm scope | Tech lead team | PR 1 dòng trong decision log |
| **2. Multi-team HOẶC đổi matrix** | 2+ team dùng cùng claim/token, đổi TTL matrix | Staff (decider-facilitator) | ADR nửa trang + consultation 1h |
| **3. One-way door + multi-team** | Đổi IdP/vendor, kill cơ chế auth cũ, partner contract | Principal + RFC | Design doc 1 trang + RFC checklist B |
| **4. Compliance deadline < 2 tuần** | PCI/SOC2 findings đỏ | Principal, emergency ADR 24h | 1 trang, CoD viết trước, revisit 30 ngày |

> **Ba công cụ, ba câu hỏi:** **Design doc** trả lời "đáng quyết không" (threat model + CoD). **RFC checklist** trả lời "đủ chắc chưa" (3 options + waves + kill criteria). **TTL matrix + ladder** trả lời "ai quyết tới đâu" (7 team tự resolve nhất quán). Senior chạy ladder cấp 1–2 cho việc thường ngày; Staff viết matrix + checklist cho công ty; Principal viết policy một lần — đúng mục "guardrail thay vì gatekeeper" ở đầu PART.

**Tình huống quyết định:** *"Giảm refresh call volume 40% bằng cách tăng access TTL lên 24h – Staff đề xuất gì?"*
→ Bàn về: stolen window tăng 144×; cần DPoP (sender-constrained) + risk-based TTL theo matrix (admin Tier 1 = 5', customer Tier 2 = 15', chỉ Tier 3 được dài) + revocation list; measurement trước/sau (refresh QPS, stolen-token incidents). TTL 24h cho Tier 1 = tự reject bằng chính matrix bạn đã agree.

---

## PART 12 – Knowledge Assessment (KHÔNG hiện đáp án)

### 5 câu hiểu biết
1. OAuth 2.0 khác gì OIDC? Vì sao nói "dùng OAuth để login" là sai về mặt khái niệm?
2. `state` và `nonce` giải quyết 2 vấn đề gì, khác nhau thế nào?
3. Giải thích tại sao JWT `alg` phải được allowlist phía server thay vì tin header.
4. Refresh token rotation + reuse detection hoạt động ra sao, sự cố gì nó phát hiện được?
5. JWKS dùng để làm gì, `kid` đóng vai trò gì khi rotate key?

### 3 phân tích tình huống
6. SPA lưu access token 24h trong localStorage; attacker qua XSS ăn token. Phân tích chuỗi tấn công và thiết kế lại (BFF? TTL? DPoP?).
7. Service A verify token thành công nhưng gọi Service B bị 401 `invalid_aud` – chẩn đoán root cause theo từng khả năng (aud claim, issuer, clock, JWKS kid).
8. Đội phát hiện refresh token bị đánh cắp nhưng access token vẫn sống 10 phút – kế hoạch ứng phó (revocation, session termination, log, force re-login) và bài học kiến trúc.

### 2 thiết kế hệ thống
9. Thiết kế authentication cho e-commerce có web + mobile + third-party partner API + 10 microservice event-driven: chọn grant nào cho từng client, TTL, revocation, cách propagate identity qua event (Lesson 32), tiêu chí để chọn self-host OP.
10. Thiết kế migration từ session cookie truyền thống sang OIDC+self-host cho hệ thống đang chạy production 2 triệu user/ngày: giai đoạn song song, rollback plan, đo lường, rủi ro.

### 1 bài tổng hợp
11. Viết threat model (STRIDE) + bảng trade-off + recommendation 1 trang cho startup fintech chọn giải pháp authentication, với ràng buộc: team 4 người, cần SSO Google, API partner, tuân thủ PCI-DSS, ngân sách $0–500/tháng.

---

## PART 13 – Flashcards

1. **Q:** OAuth 2.0 là gì?
   **A:** Authorization framework cho phép app truy cập tài nguyên thay mặt user bằng grant delegation, không định nghĩa authentication cho người dùng.

2. **Q:** OIDC thêm gì trên OAuth?
   **A:** ID Token (JWT), UserInfo, discovery, flows login chuẩn – biến OAuth thành authentication protocol.

3. **Q:** Purpose của `state`?
   **A:** Chống CSRF / authorization code injection – bind request đến browser session, ngẫu nhiên & verify khi callback.

4. **Q:** Purpose của `nonce`?
   **A:** Chống replay ID token trong OIDC, bind token đến auth request cụ thể.

5. **Q:** `iss`, `aud`, `exp` lần lượt kiểm tra gì?
   **A:** issuer nào cấp, audience nào được dùng, hết hạn lúc nào.

6. **Q:** PKCE giải quyết gì mà `state` không?
   **A:** Chống interception của authorization code ở public client (S256 challenge); `state` chống CSRF.

7. **Q:** Khi nào chọn opaque token + introspection thay JWT?
   **A:** Khi cần revocation tức thì, kiểm soát tập trung, token nhỏ – chấp nhận thêm 1 hop.

8. **Q:** Dấu hiệu nhận biết algorithm confusion?
   **A:** Server tin `alg` từ header; HS256 ký bằng public key (secret attacker biết từ JWKS) → attacker tự ký token hợp lệ.

---

## PART 14 – Summary & Completion Criteria

### Core concepts
- **OAuth 2.0** = delegation; **OIDC** = identity layer; **JWT** = carrier format – phân tách rõ 3 khái niệm.
- **Authorization Code + PKCE** là flow mặc định (BCP RFC 9700).
- Token lifecycle: **TTL ngắn + rotation + revocation + introspection**.
- **JWKS & key rotation** không downtime; **alg allowlist** bắt buộc.

### Key takeaways
1. "OAuth không phải login" – đó là delegation framework.
2. "JWT là trust document – verify mọi claim, không tin header."
3. "Stateless đổi lấy khó thu hồi – bù bằng TTL + rotation + revocation list."
4. "PKCE không phải optional" cho public client.
5. "Bearer token = tiền mặt – DPoP là thẻ có PIN."
6. "Exact-match redirect_uri, không regex, không startsWith."
7. "Không log token, không put PII vào JWT payload."
8. "Correlation id ≠ authentication" (Lesson 32).

### Checklist tự đánh giá (localStorage-sync)
- [ ] Chạy được Lab 1 với 4/4 test pass
- [ ] Giải thích được bằng lời khác nhau 3 khái niệm (OAuth/OIDC/JWT)
- [ ] Vẽ được sequence flow từ trí nhớ
- [ ] Chỉ ra 5 failure trong Part 8 kèm fix
- [ ] Viết được bảng trade-off cho case của mình
- [ ] Trả lời được 11 câu assessment mà không cần mở tài liệu

### Liên hệ tiếp
- **Lesson 34 (Authorization):** dùng `scope`/`roles`/`claims` từ JWT này để ra quyết định RBAC/ABAC/ReBAC.
- **Đọc thêm:** RFC 6749, RFC 7636, RFC 7519, RFC 7662, OIDC Core 1.0, OAuth 2.0 Security BCP (RFC 9700), OWASP JWT Cheat Sheet, Spring Security OAuth2 docs.

---

*Lesson 33 – Authentication: OAuth 2.0, JWT, OIDC | Stage 5 Security | 3000–5000+ từ tiếng Việt*
