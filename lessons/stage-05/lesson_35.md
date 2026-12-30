# Bài 35: API Security - Chặn đứng 10 Lỗ hổng OWASP trên REST API Production

## PART 1 - Learning Objectives

**Tên bài:** API Security: Chặn đứng 10 Lỗ hổng OWASP trên REST API Production  
**Module:** Security (Stage 5)  
**Thời gian ước tính:** 90-120 phút

### Mục tiêu học tập

Sau bài này, học viên có thể:

1. **Mô tả chính xác** OWASP API Security Top 10 (bản 2023) - từng mục, mức độ nghiêm trọng, và bối cảnh xuất hiện
2. **Tái hiện từng lỗ hổng** trên code mẫu chạy được (Java Spring Boot + TypeScript/Express)
3. **Viết middleware/guard phòng thủ** tương ứng cho từng loại lỗ hổng
4. **Thiết kế API review checklist** theo OWASP để áp dụng cho dự án thực tế
5. **Phân biệt OWASP API Top 10 vs Web Top 10** (2021) và giải thích tại sao API cần checklist riêng

### Prerequisites

- **Lesson 34:** Authorization: RBAC, ABAC, ReBAC (nền tảng cho API1, API5)
- Kiến thức JWT/OAuth2 cơ bản
- RESTful API design
- Middleware/filter chain
- Validation patterns

### Liên hệ bài trước/sau

- **Bài 34** giải quyết "ai được phép làm gì" (authorization model) - bài 35 mở rộng thành "toàn bộ bề mặt tấn công của API"
- **Bài 36** chuyển sang Performance Profiling, nhưng security check (rate limit, payload size) cũng ảnh hưởng performance

---

## PART 2 - Problem First

### Incident thực tế (kịch bản tổng hợp từ các breach đã công bố)

Một fintech API có endpoint:
```
GET /api/v1/accounts/{accountId}/statements
```

Endpoint này trả về 200 với JSON đầy đủ số dư, số tài khoản, tên chủ tài khoản cho **bất kỳ caller nào mang JWT hợp lệ**. JWT chỉ check `authenticated`, không check `accountId == token.sub`.

**Attacker** (khách hàng thường) enumerate accountId dạng UUIDv4 bằng cách quét, thu thập **12.000 bản sao kê trong 40 phút**.

**Root cause:** API1: Broken Object Level Authorization (BOLA) - lỗ hổng số 1 trong OWASP API Security Top 10 2023 suốt 2 lần khảo sát.

### Câu hỏi Socratic mở bài

1. Code của bạn check "đăng nhập chưa" hay check "có quyền với object này"?
2. Nếu attacker đổi `?userId=` trong query thì endpoint nào của hệ thống bạn vẫn trả 200?
3. Tại sao WAF/HTTPS/JWT mạnh vẫn không chặn được cuộc tấn công này?

**→ Dẫn vào:** Tại sao OWASP phải tách riêng API Top 10.

---

## PART 3 - Runnable Code First

### Code 1: Vulnerable BOLA (TypeScript/Express)

**File:** `bola-vulnerable.ts`

```typescript
import express from 'express';
import jwt from 'jsonwebtoken';

const app = express();
app.use(express.json());

// Mock database
const accounts = new Map([
  ['acc_001', { id: 'acc_001', owner: 'user_A', balance: 5000000, name: 'Nguyen Van A' }],
  ['acc_002', { id: 'acc_002', owner: 'user_B', balance: 3000000, name: 'Tran Thi B' }],
  ['acc_003', { id: 'acc_003', owner: 'user_C', balance: 7500000, name: 'Le Van C' }],
]);

// JWT middleware - CHỈ check authenticated, KHÔNG check ownership
const authMiddleware = (req: any, res: any, next: any) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Missing token' });
  
  try {
    const decoded = jwt.verify(token, 'secret_key');
    req.user = decoded;
    next();
  } catch (err) {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// VULNERABLE: Không check ownership
app.get('/api/accounts/:id', authMiddleware, (req: any, res) => {
  const account = accounts.get(req.params.id);
  if (!account) return res.status(404).json({ error: 'Not found' });
  
  // BUG: Trả về account cho bất kỳ ai có JWT hợp lệ
  res.json(account);
});

app.listen(3000, () => console.log('Server running on port 3000'));
```

**Cách chạy:**

```bash
# Terminal 1: Chạy server
npx ts-node bola-vulnerable.ts

# Terminal 2: Tạo token cho user_A và user_B
node -e "
const jwt = require('jsonwebtoken');
console.log('Token A:', jwt.sign({ sub: 'user_A' }, 'secret_key'));
console.log('Token B:', jwt.sign({ sub: 'user_B' }, 'secret_key'));
"

# Copy token A và B, sau đó test:
# User A xem account của chính mình (hợp lệ)
curl -H "Authorization: Bearer <TOKEN_A>" http://localhost:3000/api/accounts/acc_001

# User A xem account của user B (VULNERABLE - vẫn trả 200!)
curl -H "Authorization: Bearer <TOKEN_A>" http://localhost:3000/api/accounts/acc_002
```

**Expected output:**

```json
// Request 1: User A xem acc_001 (owner)
{
  "id": "acc_001",
  "owner": "user_A",
  "balance": 5000000,
  "name": "Nguyen Van A"
}

// Request 2: User A xem acc_002 (KHÔNG phải owner) - VULNERABLE!
{
  "id": "acc_002",
  "owner": "user_B",
  "balance": 3000000,
  "name": "Tran Thi B"
}
```

**Giải thích từng bước:**

1. Middleware verify JWT → extract `sub` (user ID)
2. Handler lookup account by `:id` param
3. Return account object **không check** `account.owner === req.user.sub`
4. Attacker chỉ cần JWT hợp lệ + enumerate ID → leak toàn bộ data

### Code 2: Fix bằng Java 17/Spring Boot

**File:** `AccountSecurityConfig.java`

```java
package com.example.security;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.expression.method.DefaultMethodSecurityExpressionHandler;
import org.springframework.security.access.expression.method.MethodSecurityExpressionHandler;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;

@Configuration
@EnableMethodSecurity
public class AccountSecurityConfig {
    
    @Bean
    public AccountAccessPolicy accountAccessPolicy() {
        return new AccountAccessPolicy();
    }
    
    @Bean
    public MethodSecurityExpressionHandler methodSecurityExpressionHandler() {
        DefaultMethodSecurityExpressionHandler handler = 
            new DefaultMethodSecurityExpressionHandler();
        handler.setDefaultRolePrefix("");
        return handler;
    }
}
```

**File:** `AccountAccessPolicy.java`

```java
package com.example.security;

import com.example.model.Account;
import com.example.repository.AccountRepository;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Component;

@Component("accountAccess")
public class AccountAccessPolicy {
    
    private final AccountRepository accountRepository;
    
    public AccountAccessPolicy(AccountRepository accountRepository) {
        this.accountRepository = accountRepository;
    }
    
    public boolean canAccess(Authentication authentication, String accountId) {
        Account account = accountRepository.findById(accountId)
            .orElse(null);
        
        if (account == null) {
            return false; // Anti-enumeration: trả false thay vì throw
        }
        
        String principalId = authentication.getName();
        boolean isAdmin = authentication.getAuthorities().stream()
            .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        
        // Check ownership OR admin role
        return account.getOwnerId().equals(principalId) || isAdmin;
    }
}
```

**File:** `AccountController.java`

```java
package com.example.controller;

import com.example.model.Account;
import com.example.repository.AccountRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/accounts")
public class AccountController {
    
    private final AccountRepository accountRepository;
    
    public AccountController(AccountRepository accountRepository) {
        this.accountRepository = accountRepository;
    }
    
    // FIXED: Check ownership tại method level
    @GetMapping("/{id}")
    @PreAuthorize("@accountAccess.canAccess(authentication, #id)")
    public ResponseEntity<Account> getAccount(
            @PathVariable String id,
            @org.springframework.security.core.annotation.AuthenticationPrincipal 
            org.springframework.security.core.userdetails.User principal) {
        
        Account account = accountRepository.findById(id)
            .orElseThrow(() -> new ResourceNotFoundException("Account not found"));
        
        return ResponseEntity.ok(account);
    }
}
```

**Cách chạy:**

```bash
# Build và chạy
./mvnw clean spring-boot:run

# Test với token của user_A xem acc_001 (owner) - 200 OK
curl -H "Authorization: Bearer <TOKEN_A>" \
  http://localhost:8080/api/accounts/acc_001

# Test với token của user_A xem acc_002 (không phải owner) - 403 Forbidden
curl -H "Authorization: Bearer <TOKEN_A>" \
  http://localhost:8080/api/accounts/acc_002
```

**Expected output:**

```bash
# Request 1: Owner access - 200
HTTP/1.1 200 OK
{
  "id": "acc_001",
  "ownerId": "user_A",
  "balance": 5000000,
  "name": "Nguyen Van A"
}

# Request 2: Non-owner access - 403
HTTP/1.1 403 Forbidden
{
  "error": "Access denied",
  "message": "You do not have permission to access this resource"
}
```

### Code 3: Input Validation + Mass Assignment (TypeScript)

**File:** `payment-validation.ts`

```typescript
import express from 'express';
import { z } from 'zod';

const app = express();
app.use(express.json());

// VULNERABLE: Accept mọi field từ request body
interface PaymentVulnerable {
  amount: number;
  currency: string;
  recipientId: string;
  role?: string;        // Attacker có thể inject
  balance?: number;     // Attacker có thể inject
}

app.post('/api/v1/payments/vulnerable', (req, res) => {
  const payment: PaymentVulnerable = { ...req.body };
  
  // BUG: Attacker gửi {"amount": 10, "role": "admin", "balance": 999999}
  // → Object có field role và balance bị inject
  
  if (payment.role === 'admin') {
    return res.json({ message: 'Admin access granted', data: payment });
  }
  
  res.json({ message: 'Payment processed', data: payment });
});

// FIXED: Zod schema strict + whitelist
const paymentSchema = z.object({
  amount: z.number().positive().max(1000000),
  currency: z.enum(['VND', 'USD', 'EUR']),
  recipientId: z.string().uuid(),
}).strict(); // Reject unknown fields

type Payment = z.infer<typeof paymentSchema>;

app.post('/api/v2/payments', (req, res) => {
  try {
    // Validate và strip unknown fields
    const payment: Payment = paymentSchema.parse(req.body);
    
    // Only accept whitelisted fields
    const cleanPayment = {
      amount: payment.amount,
      currency: payment.currency,
      recipientId: payment.recipientId,
    };
    
    res.json({ message: 'Payment processed', data: cleanPayment });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        error: 'Validation failed',
        details: err.errors
      });
    }
    res.status(500).json({ error: 'Internal error' });
  }
});

app.listen(3000, () => console.log('Server running on port 3000'));
```

**Cách kiểm tra:**

```bash
# Test vulnerable endpoint
curl -X POST http://localhost:3000/api/v1/payments/vulnerable \
  -H "Content-Type: application/json" \
  -d '{"amount": 10, "role": "admin", "balance": 999999}'

# Output: {"message":"Admin access granted","data":{"amount":10,"role":"admin","balance":999999}}

# Test fixed endpoint
curl -X POST http://localhost:3000/api/v2/payments \
  -H "Content-Type: application/json" \
  -d '{"amount": 10, "role": "admin", "balance": 999999, "currency": "VND", "recipientId": "550e8400-e29b-41d4-a716-446655440000"}'

# Output: 400 Bad Request - Validation failed (reject unknown fields)

# Test valid request
curl -X POST http://localhost:3000/api/v2/payments \
  -H "Content-Type: application/json" \
  -d '{"amount": 100000, "currency": "VND", "recipientId": "550e8400-e29b-41d4-a716-446655440000"}'

# Output: {"message":"Payment processed","data":{"amount":100000,"currency":"VND","recipientId":"550e8400-e29b-41d4-a716-446655440000"}}
```

---

## PART 4 - First Principles Explanation

### Bản chất OWASP API Security Top 10

**OWASP API Security Top 10 (2023)** là danh sách 10 rủi ro API được xếp hạng theo:
- **Exploitability:** Mức độ dễ dàng khai thác
- **Impact:** Mức độ thiệt hại khi bị khai thác
- **Prevalence:** Tần suất xuất hiện trong dữ liệu incident thực tế

Cập nhật từ bản 2019, phản ánh xu hướng tấn công API hiện đại.

### Tại sao API có checklist riêng?

**Web Top 10 (2021)** không có:
- BOLA/BOFA (Broken Object/Function Level Authorization)
- Unrestricted Resource Consumption
- Unsafe Consumption of APIs

**Lý do:**

1. **SPA/Microservice architecture:** Tách auth khỏi data access layer, business logic chuyển thành endpoint
2. **Programmatic interface:** Attacker giao tiếp bằng request thuần, không cần UI → mọi logic ẩn sau nút bấm đều lộ
3. **Automation:** API dễ bị automate attack (brute-force, enumeration, scraping)
4. **Third-party integration:** API thường expose cho partner/consumer → tăng attack surface

### Internals/Data Flow

```
Request Flow:
Client → Gateway (rate limit, TLS) 
     → AuthN middleware (JWT/API key verify)
     → AuthZ (scope/object-level check)
     → Validation (schema, type, range)
     → Handler (business logic)
     → Data access (ownership check, query)
     → Response shaping (mask PII, filter fields)
     → Client
```

**Từng layer chặn lỗ hổng nào:**

- **Gateway:** Rate limit (API4), Payload size cap (API4), Inventory management (API9)
- **AuthN:** Broken Authentication (API2)
- **AuthZ:** BOLA (API1), Broken Function Level (API5)
- **Validation:** Mass assignment (API3), SSRF (API7)
- **Handler:** Business flow abuse (API6)
- **Response shaping:** Excessive data exposure (API3)

### Lifecycle phòng thủ

1. **Design:** Threat model, identify sensitive endpoints
2. **Code:** Validation, authorization, error handling
3. **Test:** DAST (OWASP ZAP), fuzzing, penetration testing
4. **Deploy:** Security headers, WAF rules, monitoring
5. **Monitor:** Anomaly detection, audit logs, incident response

### Giả định & Giới hạn

- OWASP là **checklist khởi đầu**, KHÔNG phải proof of security
- Không bao phủ **business-logic abuse** triệt để (cần threat modeling riêng)
- Compliance (PCI-DSS, PDPA, GDPR) khác checklist OWASP
- Mỗi tổ chức cần customize theo context cụ thể

---

## PART 5 - Deep Technical Exploration

### 10 mục OWASP API Security Top 10 (2023)

#### API1:2023 - Broken Object Level Authorization (BOLA)

**What:** IDOR (Insecure Direct Object Reference) - attacker truy cập object không phải của mình bằng cách thay đổi ID trong request.

**Why nguy hiểm:**
- Lỗ hổng #1 suốt 2 lần khảo sát
- Dễ khai thác: chỉ cần change ID param
- Impact cao: leak sensitive data (PII, financial)

**How fix:**
- Ownership check tại **data/service layer** (không phải controller)
- Dùng UUIDv4 unpredictable ID (giảm enumeration, không thay thế ownership check)
- Policy engine tập trung (OPA, Cedar) cho consistency

**Ví dụ vulnerable:**

```java
// VULNERABLE
@GetMapping("/api/loans/{id}")
public Loan getLoan(@PathVariable String id) {
    return loanRepository.findById(id).orElseThrow();
    // Không check owner!
}

// FIXED
@GetMapping("/api/loans/{id}")
@PreAuthorize("@loanAccess.canAccess(authentication, #id)")
public Loan getLoan(@PathVariable String id) {
    return loanRepository.findById(id).orElseThrow();
}
```

#### API2:2023 - Broken Authentication

**What:** Weakness trong authentication mechanism - JWT alg=none, weak secret, no expiry, credential stuffing.

**Why nguy hiểm:**
- Attacker bypass auth hoàn toàn
- Account takeover
- Session hijacking

**How fix:**
- **RS256** thay vì HS256 (asymmetric key)
- Rotate keys định kỳ
- Refresh token rotation (one-time use)
- Lockout + CAPTCHA sau N failed attempts
- MFA cho sensitive operations

**Ví dụ vulnerable:**

```javascript
// VULNERABLE: JWT với secret weak + no expiry
const token = jwt.sign(
  { sub: 'user_123', role: 'admin' },
  'password123', // Weak secret
  { algorithm: 'HS256' }
  // Không có expiresIn!
);

// FIXED
const token = jwt.sign(
  { sub: 'user_123', role: 'user' },
  privateKey, // RSA private key
  { 
    algorithm: 'RS256',
    expiresIn: '15m', // Short-lived access token
    jwtid: crypto.randomUUID() // JTI for revocation
  }
);
```

#### API3:2023 - Broken Object Property Level Authorization

**What:** Mass assignment + excessive data exposure - attacker inject/extract fields không mong muốn.

**Two variants:**

1. **Mass assignment:** Inject field qua request body
   - `{"amount": 10, "role": "admin"}` → object có role=admin
   
2. **Excessive data exposure:** Return nhiều field hơn cần thiết
   - `GET /api/users/123` trả về `{id, name, email, password_hash, ssn, ...}`

**How fix:**
- **DTO/Response mapper** tách biệt (không return entity trực tiếp)
- **Deny-by-default** field allowlist
- `@JsonIgnoreProperties(ignoreUnknown = false)` (Spring)
- Zod `.strict()` (TypeScript)

**Ví dụ:**

```java
// VULNERABLE: Return entity trực tiếp
@Entity
public class User {
    @Id private String id;
    private String name;
    private String email;
    private String passwordHash; // Sensitive!
    private String ssn; // Sensitive!
}

@GetMapping("/api/users/{id}")
public User getUser(@PathVariable String id) {
    return userRepository.findById(id).orElseThrow();
    // Trả về passwordHash, ssn!
}

// FIXED: DTO riêng
public record UserDTO(String id, String name, String email) {}

@GetMapping("/api/users/{id}")
public UserDTO getUser(@PathVariable String id) {
    User user = userRepository.findById(id).orElseThrow();
    return new UserDTO(user.getId(), user.getName(), user.getEmail());
    // Chỉ return fields cần thiết
}
```

#### API4:2023 - Unrestricted Resource Consumption

**What:** Không giới hạn resource usage → DoS, resource exhaustion, OOM.

**Attack vectors:**
- Rate: 500 req/s từ 1 IP
- Payload: 10MB JSON body
- Query: `?limit=1000000` (fetch toàn bộ DB)
- Timeout: Endpoint chậm → connection pool exhaustion

**How fix:**
- **Rate limiting** theo quota (API key/user, không chỉ IP)
- **Pagination bắt buộc** (max 100 items/page)
- **Payload size cap** (100KB-1MB tùy use case)
- **Timeout** (5-30s tùy operation)
- Token bucket per API key

**Ví dụ:**

```typescript
// FIXED: Rate limit + payload cap + pagination
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';

// Rate limit: 100 req/15min per API key
const limiter = rateLimit({
  store: new RedisStore({
    sendCommand: (...args) => redisClient.call(...args),
  }),
  windowMs: 15 * 60 * 1000,
  max: 100,
  keyGenerator: (req) => req.headers['x-api-key'] || req.ip,
  handler: (req, res) => {
    res.status(429).json({
      error: 'Too many requests',
      retryAfter: Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000)
    });
  }
});

app.use('/api/', limiter);

// Payload cap
app.use(express.json({ limit: '100kb' }));

// Pagination
app.get('/api/search', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
  const offset = parseInt(req.query.offset as string) || 0;
  
  const results = db.query('SELECT * FROM items LIMIT ? OFFSET ?', [limit, offset]);
  res.json({ data: results, limit, offset });
});
```

#### API5:2023 - Broken Function Level Authorization

**What:** Attacker truy cập function không được phép - admin endpoint ẩn trên UI nhưng vẫn mở trên API, method-level authz (GET vs DELETE), privilege escalation qua HTTP verb.

**Ví dụ:**

```
GET /api/users - list users (allowed)
DELETE /api/users/123 - delete user (admin only, nhưng không check role!)
```

**How fix:**
- Method-level authorization (không chỉ endpoint-level)
- Role check tại handler
- `@PreAuthorize("hasRole('ADMIN')")` cho admin operations
- Audit log cho sensitive operations

**Ví dụ:**

```java
// VULNERABLE: Không check role cho DELETE
@DeleteMapping("/api/users/{id}")
public void deleteUser(@PathVariable String id) {
    userRepository.deleteById(id);
    // Bất kỳ ai authenticated đều xóa được!
}

// FIXED
@DeleteMapping("/api/users/{id}")
@PreAuthorize("hasRole('ADMIN')")
public void deleteUser(@PathVariable String id) {
    userRepository.deleteById(id);
}
```

#### API6:2023 - Unrestricted Access to Sensitive Business Flows

**What:** Attacker abuse business logic - mua vé số lượng lớn (scalping), coupon abuse, brute-force đăng ký, referral fraud.

**Why khó phát hiện:**
- Không phải technical vulnerability
- Mỗi request đều valid
- Chỉ phát hiện qua pattern analysis

**How fix:**
- Device fingerprint
- Anomaly detection (ML-based)
- Step-up authentication cho sensitive operations
- Rate limit theo business context (not just technical)
- CAPTCHA cho high-risk flows

**Ví dụ:**

```typescript
// Ticket purchase - anti-scalping
app.post('/api/tickets/purchase', async (req, res) => {
  const userId = req.user.id;
  const quantity = req.body.quantity;
  
  // Check 1: Rate limit per user (not just IP)
  const recentPurchases = await db.query(
    'SELECT COUNT(*) FROM purchases WHERE user_id = ? AND created_at > NOW() - INTERVAL 1 HOUR',
    [userId]
  );
  
  if (recentPurchases[0].count > 5) {
    return res.status(429).json({ error: 'Purchase limit exceeded' });
  }
  
  // Check 2: Quantity limit per transaction
  if (quantity > 4) {
    return res.status(400).json({ error: 'Maximum 4 tickets per purchase' });
  }
  
  // Check 3: Device fingerprint (nếu có)
  const deviceFingerprint = req.headers['x-device-fingerprint'];
  const devicesUsingThisAccount = await db.query(
    'SELECT COUNT(DISTINCT device_fingerprint) FROM sessions WHERE user_id = ? AND last_active > NOW() - INTERVAL 1 DAY',
    [userId]
  );
  
  if (devicesUsingThisAccount[0].count > 3) {
    // Step-up auth: require 2FA
    return res.status(403).json({ 
      error: 'Multiple devices detected',
      require2FA: true 
    });
  }
  
  // Process purchase
  await processTicketPurchase(userId, quantity);
  res.json({ success: true });
});
```

#### API7:2023 - Server Side Request Forgery (SSRF)

**What:** Attacker khiến server gửi request đến URL do attacker chỉ định → truy cập internal resources, cloud metadata, internal services.

**Attack vectors:**
- Webhook URL: `POST /api/webhooks {url: "http://169.254.169.254/latest/meta-data/"}`
- Image fetch: `GET /api/fetch-image?url=http://localhost:8080/admin`
- PDF render: `POST /api/render-pdf {html: "<img src='http://internal-service/secret'>"}`

**How fix:**
- Allowlist domain (không dùng blocklist)
- Block private IP range (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1)
- Block localhost bằng hostname
- Chặn redirect (maxRedirects: 0) hoặc re-validate sau redirect
- DNS rebinding guard: resolve DNS trước, check IP, rồi mới fetch

**Ví dụ:**

```typescript
import { URL } from 'url';
import dns from 'dns/promises';

async function assertSafeUrl(urlString: string): Promise<void> {
  const url = new URL(urlString);
  
  // Check 1: Scheme
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP/HTTPS allowed');
  }
  
  // Check 2: Block localhost by hostname
  const blockedHostnames = ['localhost', '127.0.0.1', '0.0.0.0', '::1'];
  if (blockedHostnames.includes(url.hostname)) {
    throw new Error('Blocked hostname');
  }
  
  // Check 3: Resolve DNS và check IP
  const addresses = await dns.resolve(url.hostname);
  const privateRanges = [
    /^10\./,                    // 10.0.0.0/8
    /^172\.(1[6-9]|2\d|3[0-1])\./,  // 172.16.0.0/12
    /^192\.168\./,              // 192.168.0.0/16
    /^127\./,                   // 127.0.0.0/8
    /^169\.254\./,              // 169.254.0.0/16 (link-local, cloud metadata)
    /^0\./,                     // 0.0.0.0/8
    /^::1$/,                    // IPv6 localhost
    /^fc00:/,                   // IPv6 private
  ];
  
  for (const addr of addresses) {
    if (privateRanges.some(range => range.test(addr))) {
      throw new Error(`Blocked private IP: ${addr}`);
    }
  }
  
  // Check 4: Block cloud metadata endpoints
  const metadataIPs = ['169.254.169.254', 'fd00:ec2::254'];
  if (metadataIPs.includes(addresses[0])) {
    throw new Error('Blocked cloud metadata endpoint');
  }
}

// Usage
app.post('/api/webhooks/test', async (req, res) => {
  try {
    await assertSafeUrl(req.body.url);
    
    // Fetch với redirect: 'manual' để chặn redirect
    const response = await fetch(req.body.url, { 
      redirect: 'manual',
      timeout: 5000 
    });
    
    res.json({ status: response.status });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
```

#### API8:2023 - Security Misconfiguration

**What:** Configuration weakness - CORS `*` + credentials, verbose error stacktrace, default creds, missing security headers, debug endpoints production.

**Common misconfigurations:**

1. **CORS:** `Access-Control-Allow-Origin: *` + `Allow-Credentials: true`
2. **Error handling:** Stacktrace trả về client
3. **Default credentials:** admin/admin, root/root
4. **Missing headers:** No CSP, no HSTS, no X-Frame-Options
5. **Debug endpoints:** `/actuator`, `/debug`, `/swagger` public

**How fix:**
- CORS: Allowlist specific origins
- Error handling: Generic message cho production, log detail server-side
- Rotate default credentials
- Security headers middleware
- Disable debug endpoints in production

**Ví dụ:**

```typescript
// FIXED: Security configuration
import helmet from 'helmet';
import cors from 'cors';

// Security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
  },
}));

// CORS: Allowlist specific origins
app.use(cors({
  origin: (origin, callback) => {
    const allowedOrigins = [
      'https://app.example.com',
      'https://admin.example.com',
    ];
    
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
}));

// Error handling: Generic message
app.use((err, req, res, next) => {
  console.error(err.stack); // Log server-side
  
  res.status(err.status || 500).json({
    error: 'Internal server error',
    // KHÔNG return stacktrace
  });
});
```

#### API9:2023 - Improper Inventory Management

**What:** Poor API lifecycle management - `/v1` + `/v2` cùng tồn tại, staging endpoint prod, shadow API không đăng ký, Swagger public.

**Risks:**
- Old versions có known vulnerabilities
- Staging endpoints expose sensitive data
- Shadow APIs bypass security controls
- Public documentation leak internal structure

**How fix:**
- API inventory (registry)
- Deprecation policy (6-12 months notice)
- Versioning strategy (URL path, header, content negotiation)
- Authentication cho documentation (Swagger)
- Gateway enforcement (mọi request qua gateway)

**Ví dụ:**

```yaml
# API Gateway configuration - enforce inventory
routes:
  - path: /api/v1/*
    deprecation_date: "2024-12-31"
    sunset_date: "2025-06-30"
    headers:
      Sunset: "Sat, 30 Jun 2025 00:00:00 GMT"
      Deprecation: "true"
    
  - path: /api/v2/*
    current: true
    
  - path: /api/staging/*
    allowed_environments: ["staging", "development"]
    # Block in production
```

#### API10:2023 - Unsafe Consumption of APIs

**What:** Tin tưởng response từ upstream/partner API → inject malicious data, redirect không validate, không verify signature webhook.

**Attack vectors:**
- Partner API bị compromise → gửi malicious data
- Webhook giả mạo (không verify signature)
- Redirect từ partner URL → SSRF

**How fix:**
- Validate schema mọi response (không tin tưởng)
- Verify HMAC signature cho webhook
- Validate redirect URL (SSRF check)
- Timeout + retry với circuit breaker

**Ví dụ:**

```typescript
import crypto from 'crypto';

// Verify webhook signature
function verifyWebhookSignature(
  payload: string,
  signature: string,
  secret: string
): boolean {
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(`sha256=${expectedSignature}`)
  );
}

app.post('/webhooks/partner', (req, res) => {
  const signature = req.headers['x-signature'] as string;
  const payload = JSON.stringify(req.body);
  
  // Verify signature
  if (!verifyWebhookSignature(payload, signature, process.env.WEBHOOK_SECRET)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }
  
  // Validate schema
  const webhookSchema = z.object({
    event: z.enum(['order.created', 'order.updated', 'order.refunded']),
    data: z.object({
      orderId: z.string().uuid(),
      amount: z.number().positive(),
      currency: z.enum(['VND', 'USD']),
    }),
    timestamp: z.number().int().positive(),
  });
  
  try {
    const webhook = webhookSchema.parse(req.body);
    
    // Check timestamp (replay attack prevention)
    const now = Date.now();
    if (Math.abs(now - webhook.timestamp) > 5 * 60 * 1000) {
      return res.status(400).json({ error: 'Timestamp too old' });
    }
    
    // Check idempotency
    const alreadyProcessed = await db.query(
      'SELECT 1 FROM webhooks WHERE webhook_id = ?',
      [webhook.data.orderId + '_' + webhook.event]
    );
    
    if (alreadyProcessed.length > 0) {
      return res.json({ status: 'already_processed' });
    }
    
    // Process webhook
    await processWebhook(webhook);
    
    // Mark as processed
    await db.query(
      'INSERT INTO webhooks (webhook_id, processed_at) VALUES (?, NOW())',
      [webhook.data.orderId + '_' + webhook.event]
    );
    
    res.json({ status: 'processed' });
  } catch (err) {
    res.status(400).json({ error: 'Invalid webhook data' });
  }
});
```

### Architecture: Defense-in-Depth

**API Gateway vs Service Mesh vs In-app Middleware:**

- **API Gateway:** Centralized policy, rate limit, authN, inventory management
- **Service Mesh:** Service-to-service auth (mTLS), observability
- **In-app Middleware:** Fine-grained authorization, business logic validation

**Centralized policy (OPA/Cedar) vs Per-endpoint annotation:**

- **Centralized:** Consistency, auditability, complex policy → complexity, latency
- **Per-endpoint:** Simple, fast → inconsistency, hard to audit

### Concurrency: Race Condition (TOCTOU)

**Problem:** Check-then-act race condition

```typescript
// VULNERABLE: Race condition
app.post('/api/coupons/redeem', async (req, res) => {
  const coupon = await db.query('SELECT * FROM coupons WHERE code = ?', [req.body.code]);
  
  if (coupon.uses_remaining > 0) {
    // Race condition: 2 requests song song đều pass check
    await db.query('UPDATE coupons SET uses_remaining = uses_remaining - 1 WHERE code = ?', [req.body.code]);
    return res.json({ success: true });
  }
  
  res.status(400).json({ error: 'Coupon exhausted' });
});

// FIXED: Atomic operation
app.post('/api/coupons/redeem', async (req, res) => {
  const result = await db.query(
    'UPDATE coupons SET uses_remaining = uses_remaining - 1 WHERE code = ? AND uses_remaining > 0 RETURNING *',
    [req.body.code]
  );
  
  if (result.length === 0) {
    return res.status(400).json({ error: 'Coupon exhausted' });
  }
  
  res.json({ success: true });
});
```

### Failure Handling: Fail-closed vs Fail-open

**Khi policy service down:**

- **Fail-closed:** Deny mọi request → an toàn nhưng downtime
- **Fail-open:** Allow mọi request → availability nhưng risk

**Recommendation:**
- **Write operations:** Fail-closed (payment, delete)
- **Read operations:** Fail-open cho non-sensitive, fail-closed cho sensitive
- **Alert:** Mọi failure đều trigger alert

```typescript
async function checkPermission(userId: string, resourceId: string): Promise<boolean> {
  try {
    return await policyService.check(userId, resourceId);
  } catch (err) {
    // Fail-closed cho write operations
    logger.error('Policy service down', { userId, resourceId, error: err });
    metrics.increment('policy_service.failure');
    return false; // Deny
  }
}
```

### Scalability: Distributed Rate Limiting

**Local token bucket vs Redis sliding window:**

- **Local:** Fast, no network → không consistent across instances
- **Redis:** Consistent, distributed → network latency, Redis availability

**Recommendation:** Hybrid approach
- Local rate limit (fast, approximate)
- Redis rate limit (accurate, distributed) cho critical endpoints

---

## PART 6 - Visual Explanation

### Diagram 1: Defense-in-Depth Pipeline

```mermaid
flowchart LR
    A[Client] --> B[WAF]
    B --> C[API Gateway]
    C --> D[AuthN]
    D --> E[AuthZ]
    E --> F[Validation]
    F --> G[Handler]
    G --> H[Data Layer]
    H --> I[Response Shaping]
    I --> J[Client]
    
    style B fill:#ff6b6b
    style C fill:#ffa500
    style D fill:#ffd700
    style E fill:#90ee90
    style F fill:#87ceeb
    style H fill:#dda0dd
    style I fill:#ff69b4
```

**Giải thích:**

- **WAF:** Chặn SQL injection, XSS, known attack patterns
- **API Gateway:** Rate limit (API4), payload size cap, inventory management (API9)
- **AuthN:** JWT/API key verify (API2)
- **AuthZ:** RBAC + object-level check (API1, API5)
- **Validation:** Schema validation, SSRF check (API3, API7)
- **Data Layer:** Ownership check, query parameterization
- **Response Shaping:** Mask PII, filter fields (API3)

### Diagram 2: BOLA Attack & Fix

```mermaid
sequenceDiagram
    participant A as Attacker (User A)
    participant API as API Server
    participant DB as Database
    
    Note over A,DB: VULNERABLE
    A->>API: GET /accounts/acc_002
    API->>DB: SELECT * FROM accounts WHERE id='acc_002'
    DB-->>API: Account data
    API-->>A: 200 OK (data leak!)
    
    Note over A,DB: PATCHED
    A->>API: GET /accounts/acc_002
    API->>API: Check: token.sub == account.owner?
    API-->>A: 403 Forbidden
```

**Giải thích:**

- **Vulnerable:** Chỉ check JWT valid, không check ownership → leak data
- **Patched:** Check `token.sub == account.owner` → deny access

### Diagram 3: SSRF Attack Path

```mermaid
flowchart TD
    A[Input URL] --> B{Parse URL}
    B --> C{Check scheme}
    C -->|http/https| D{Resolve DNS}
    C -->|Other| X[Block]
    D --> E{Check IP range}
    E -->|Private IP| X
    E -->|Public IP| F{Check redirect}
    F -->|No redirect| G[Fetch URL]
    F -->|Redirect| H{Re-validate URL}
    H -->|Safe| G
    H -->|Unsafe| X
    G --> I[Return response]
    
    style X fill:#ff6b6b
    style G fill:#90ee90
```

**Giải thích:**

- **Step 1:** Parse URL, check scheme (chỉ allow http/https)
- **Step 2:** Resolve DNS, check IP range (block private IP)
- **Step 3:** Fetch với redirect: 'manual' hoặc re-validate sau redirect
- **Step 4:** Block cloud metadata endpoint (169.254.169.254)

### Diagram 4: OWASP API Top 10 Map

```mermaid
mindmap
  root((OWASP API<br/>Top 10 2023))
    AuthN/AuthZ
      API1: BOLA
      API2: Broken AuthN
      API5: Broken Function Level
    Data & Resources
      API3: Broken Object Property
      API4: Unrestricted Resource
    Design
      API6: Business Flow Abuse
      API7: SSRF
    Config & Lifecycle
      API8: Security Misconfig
      API9: Inventory Management
      API10: Unsafe Consumption
```

**Giải thích:**

- **AuthN/AuthZ:** Authentication + Authorization vulnerabilities
- **Data & Resources:** Data exposure + resource consumption
- **Design:** Business logic + SSRF
- **Config & Lifecycle:** Configuration + API lifecycle management

---

## PART 7 - Real-World Engineering

### Scenario A: Payment API Refund (Chính)

**Context:** E-commerce platform, seller có thể refund order.

**Endpoint:**
```
POST /api/v2/payments/{orderId}/refund
```

**Attack scenario:**

1. **API1 (BOLA):** Seller A refund order của Seller B
2. **API5 (Function Level):** Seller refund order chưa thanh toán
3. **API3 (Mass Assignment):** `{"amount": 9999, "orderId": "..."}`

**Vulnerable code:**

```java
@PostMapping("/api/v1/payments/{orderId}/refund")
public RefundResponse refund(
    @PathVariable String orderId,
    @RequestBody RefundRequest request) {
    
    Order order = orderRepository.findById(orderId).orElseThrow();
    
    // BUG 1: Không check seller ownership
    // BUG 2: Không check order.status == PAID
    // BUG 3: Không check request.amount <= order.paidAmount
    
    Refund refund = new Refund();
    refund.setOrderId(orderId);
    refund.setAmount(request.getAmount()); // Mass assignment!
    refund.setStatus("PROCESSED");
    
    refundRepository.save(refund);
    return new RefundResponse(refund.getId(), "SUCCESS");
}
```

**Fixed code:**

```java
@PostMapping("/api/v2/payments/{orderId}/refund")
@PreAuthorize("@orderAccess.canRefund(authentication, #orderId)")
public RefundResponse refund(
    @PathVariable String orderId,
    @Valid @RequestBody RefundRequest request) {
    
    Order order = orderRepository.findById(orderId)
        .orElseThrow(() -> new ResourceNotFoundException("Order not found"));
    
    // Check 1: Order status
    if (order.getStatus() != OrderStatus.PAID) {
        throw new BusinessException("Order not paid");
    }
    
    // Check 2: Amount validation
    if (request.getAmount().compareTo(order.getPaidAmount()) > 0) {
        throw new BusinessException("Refund amount exceeds paid amount");
    }
    
    // Check 3: Idempotency
    Optional<Refund> existingRefund = refundRepository
        .findByOrderIdAndIdempotencyKey(orderId, request.getIdempotencyKey());
    
    if (existingRefund.isPresent()) {
        return new RefundResponse(existingRefund.get().getId(), "ALREADY_PROCESSED");
    }
    
    // Process refund
    Refund refund = new Refund();
    refund.setOrderId(orderId);
    refund.setAmount(request.getAmount());
    refund.setIdempotencyKey(request.getIdempotencyKey());
    refund.setStatus("PROCESSED");
    refund.setProcessedAt(Instant.now());
    
    refundRepository.save(refund);
    
    // Audit log
    auditLogger.info("Refund processed", Map.of(
        "orderId", orderId,
        "amount", request.getAmount(),
        "sellerId", SecurityContextHolder.getContext().getAuthentication().getName()
    ));
    
    return new RefundResponse(refund.getId(), "SUCCESS");
}
```

**Detection metric:**

- Log field: `refund_amount > order_paid_amount` → alert
- Log field: `seller_id != order.seller_id` → alert
- Metric: `refund_rate` > 5% → investigate

### Scenario B: Webhook SSRF

**Context:** Feature "tích hợp URL" cho partner, cho phép partner gửi webhook URL để test.

**Endpoint:**
```
POST /api/webhooks/test
Body: {"url": "https://partner.com/webhook"}
```

**Attack:** Attacker gửi `url: "http://169.254.169.254/latest/meta-data/"` → steal AWS credentials.

**Fix:** (Xem Code 3 trong PART 3 - SSRF validation)

**Detection:**

- Log: `ssrf_blocked` count > 0 → investigate
- Alert: Request to metadata IP → immediate alert

### Scenario C: Shadow API (Ngắn)

**Context:** Team mobile gọi `/api/legacy/users` không qua gateway → không rate limit.

**Symptom:**
- Sudden spike in DB load
- No rate limit logs (vì không qua gateway)

**Root cause:** API9 - Shadow API không đăng ký trong inventory.

**Fix:**

1. Enforce: Mọi request phải qua gateway
2. Network policy: Block direct access to service
3. API registry: Mọi endpoint phải đăng ký

---

## PART 8 - Failure Scenarios

### Bảng lỗi thường gặp

| Lỗi | Nguyên nhân | Hậu quả | Cách phát hiện | Cách xử lý |
|-----|-------------|---------|----------------|------------|
| **Fail-open rate limiter** | Redis timeout → allow all | DoS, resource exhaustion | Monitor `redis.timeout` metric | Fail-closed cho write ops |
| **Race condition coupon** | Check-then-act không atomic | Double-spend, financial loss | Log `coupon.redeemed` > `coupon.limit` | Atomic UPDATE, optimistic locking |
| **JWT algorithm confusion** | RS256 → HS256 với public key | Bypass signature | Log `jwt.verification_failed` | Force RS256, reject HS256 |
| **Verbose error** | Stacktrace trả về client | Information disclosure | Monitor `error.stacktrace_exposed` | Generic message, log detail server-side |
| **CORS misconfig** | `*` + credentials | CSRF, data theft | Audit CORS headers | Allowlist specific origins |
| **Payload OOM** | Không giới hạn size | Service crash | Monitor `request.size` | `express.json({limit: '100kb'})` |
| **Enumeration** | 404 vs 403 khác nhau | Confirm ID existence | Monitor `authz.denied` pattern | Trả 404 cho cả "not found" và "no permission" |

### Chi tiết từng lỗi

#### 1. Fail-open khi Redis rate-limiter timeout

**Scenario:**

```typescript
// VULNERABLE
const limiter = rateLimit({
  store: new RedisStore({ client: redisClient }),
  handler: (req, res) => {
    if (redisError) {
      // Fail-open: allow request
      next();
    }
  }
});

// FIXED: Fail-closed cho write operations
const writeLimiter = rateLimit({
  store: new RedisStore({ client: redisClient }),
  handler: (req, res) => {
    if (redisError) {
      // Fail-closed: deny request
      res.status(503).json({ error: 'Service temporarily unavailable' });
    }
  }
});

const readLimiter = rateLimit({
  store: new RedisStore({ client: redisClient }),
  handler: (req, res) => {
    if (redisError) {
      // Fail-open cho read (non-sensitive)
      next();
      metrics.increment('rate_limiter.fail_open');
    }
  }
});
```

#### 2. Race condition: Coupon double-spend

**Scenario:** 2 request song song redeem cùng coupon.

**Vulnerable:**

```typescript
// Request 1: Check uses_remaining = 1
// Request 2: Check uses_remaining = 1 (chưa update)
// Cả 2 đều pass → double-spend
```

**Fixed:**

```typescript
// Atomic operation
const result = await db.query(
  `UPDATE coupons 
   SET uses_remaining = uses_remaining - 1 
   WHERE code = ? AND uses_remaining > 0 
   RETURNING *`,
  [couponCode]
);

if (result.length === 0) {
  throw new Error('Coupon exhausted');
}
```

#### 3. JWT algorithm confusion

**Attack:**

```javascript
// Attacker biết public key (RS256)
// Sign token với HS256, dùng public key làm secret
const token = jwt.sign(
  { sub: 'admin', role: 'admin' },
  publicKey, // Public key làm secret!
  { algorithm: 'HS256' }
);

// Server verify với RS256 public key
// Nếu server accept HS256 → bypass!
```

**Fix:**

```javascript
// Force algorithm
const decoded = jwt.verify(token, publicKey, {
  algorithms: ['RS256'], // Chỉ accept RS256
});
```

#### 4. Enumeration qua timing/status difference

**Scenario:**

```
GET /api/users/valid_id → 403 (tồn tại, không có quyền)
GET /api/users/invalid_id → 404 (không tồn tại)
```

**Fix:**

```typescript
// Trả 404 cho cả 2 case
if (!user) {
  return res.status(404).json({ error: 'Not found' });
}

if (!canAccess(user, req.user)) {
  return res.status(404).json({ error: 'Not found' }); // Không phải 403!
}
```

**Trade-off:**
- **Anti-enumeration:** 404 cho cả 2 case
- **Debugging khó:** Không phân biệt "not found" vs "no permission"
- **Recommendation:** 404 cho public API, 403 cho internal API

---

## PART 9 - Engineering Trade-offs

### Bảng 1: Nơi đặt Authorization check

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|-----------|---------------|------------|-------------|------------------|-------------|
| **In-handler annotation** (`@PreAuthorize`) | Simple, fast, co-located with logic | Inconsistent across services, hard to audit | Low | +0ms (in-process) | Low | Team < 10 people, monolith |
| **Centralized gateway** (OPA, Envoy ext_authz) | Consistent, centralized policy, audit log | Network latency, single point of failure | High | +3-10ms (network call) | High | Microservices, compliance required |
| **Policy-as-code library** (Cedar, Casbin) | Reusable, testable, version controlled | Learning curve, maintenance | Medium | +1-2ms (in-process) | Medium | Team 10-50 people, multi-service |

**Recommendation:**

- **Team 5 người, monolith:** In-handler annotation (`@PreAuthorize`)
- **Team 50 người, microservices:** Centralized policy engine (OPA) + in-app fallback
- **Compliance (PCI-DSS, SOC2):** Centralized policy + audit log bắt buộc

### Bảng 2: Rate limiting algorithm

| Algorithm | Memory | Burst accuracy | Distributed cost | Use case |
|-----------|--------|----------------|------------------|----------|
| **Fixed window** | Low (1 counter) | Poor (burst at boundary) | Low | Simple use case, low traffic |
| **Sliding window log** | High (log every request) | Perfect | High (store all requests) | Low traffic, high accuracy |
| **Sliding window counter** | Medium (2 counters) | Good | Medium | Balance accuracy/cost |
| **Token bucket** | Low (1 counter + timestamp) | Good (allow burst) | Low | API with burst allowance |
| **Leaky bucket** | Low (1 counter) | Poor (smooth traffic) | Low | Prevent burst, smooth traffic |

**Recommendation:**

- **Payment API:** Token bucket (allow burst, prevent abuse)
- **Search API:** Sliding window counter (accurate, distributed)
- **Public API:** Fixed window (simple, cheap)

### Bảng 3: ID strategy chống enumeration

| Strategy | Predictability | Readability | Index performance | Use case |
|----------|----------------|-------------|-------------------|----------|
| **Sequential Long ID** | High (1, 2, 3...) | High | Best (B-tree) | Internal ID, không expose |
| **UUIDv4** | Low (random) | Low (36 chars) | Good (random insert) | Public ID, anti-enumeration |
| **ULID** | Low (time-sortable) | Medium (26 chars) | Best (time-sortable) | Public ID, need sorting |
| **Slug** | Low (custom) | High (human-readable) | Good | URL-friendly, SEO |

**Recommendation:**

- **Internal DB:** Sequential Long ID (performance)
- **Public API:** UUIDv4 (anti-enumeration) hoặc ULID (time-sortable)
- **URL:** Slug (readable, SEO)

**Note:** UUID không phải authorization control! Chỉ giảm enumeration, không thay thế ownership check.

### Bảng 4: Mass assignment defense

| Method | Dev speed | Safety | Use case |
|--------|-----------|--------|----------|
| **Bind DTO riêng** | Medium | High | Spring Boot, Java |
| **`@JsonIgnoreProperties(ignoreUnknown=false)`** | High | Medium | Quick fix, legacy code |
| **Allowlist reflection** | Low | High | Dynamic schema |
| **Zod `.strict()`** | High | High | TypeScript, runtime validation |

**Recommendation:**

- **New project:** DTO riêng (Java) hoặc Zod strict (TypeScript)
- **Legacy code:** `@JsonIgnoreProperties` (quick fix)
- **Dynamic schema:** Allowlist reflection (complex but flexible)

---

## PART 10 - Hands-on Labs

### Lab 1: Hunt & Fix BOLA trên Banking API

**Problem statement:**

Service Java 17/Spring Boot có 2 endpoint:
- `GET /api/v1/loans/{id}` - xem thông tin khoản vay
- `PATCH /api/v1/loans/{id}` - cập nhật thông tin khoản vay

Cả 2 chỉ check JWT hợp lệ, không check ownership.

**Requirements:**

1. Trả 404 thống nhất cho "not found" và "no permission" (anti-enumeration)
2. Ownership check tại service layer
3. Unit test JUnit 5 cho 4 case:
   - Owner access → 200
   - Non-owner access → 404
   - Admin access → 200
   - Unauthenticated → 401

**Starter code:**

**File:** `LoanController.java` (vulnerable)

```java
@RestController
@RequestMapping("/api/v1/loans")
public class LoanController {
    
    private final LoanRepository loanRepository;
    
    public LoanController(LoanRepository loanRepository) {
        this.loanRepository = loanRepository;
    }
    
    @GetMapping("/{id}")
    public Loan getLoan(@PathVariable String id) {
        return loanRepository.findById(id)
            .orElseThrow(() -> new ResourceNotFoundException("Loan not found"));
    }
    
    @PatchMapping("/{id}")
    public Loan updateLoan(
            @PathVariable String id,
            @RequestBody LoanUpdateRequest request) {
        
        Loan loan = loanRepository.findById(id)
            .orElseThrow(() -> new ResourceNotFoundException("Loan not found"));
        
        loan.setStatus(request.getStatus());
        return loanRepository.save(loan);
    }
}
```

**File:** `LoanRepository.java`

```java
public interface LoanRepository extends JpaRepository<Loan, String> {
}
```

**File:** `Loan.java`

```java
@Entity
public class Loan {
    @Id
    private String id;
    
    private String ownerId;
    private BigDecimal amount;
    private String status;
    
    // Getters, setters
}
```

**Tasks:**

1. Viết `LoanAccessPolicy` check ownership
2. Sửa `LoanController` dùng `@PreAuthorize`
3. Viết unit test cho 4 case
4. Thêm audit log cho PATCH operation

**Expected behavior:**

```bash
# Owner access
GET /api/v1/loans/loan_001 (owner: user_A)
→ 200 OK

# Non-owner access
GET /api/v1/loans/loan_002 (owner: user_B, request by user_A)
→ 404 Not Found (anti-enumeration)

# Admin access
GET /api/v1/loans/loan_002 (admin role)
→ 200 OK

# Unauthenticated
GET /api/v1/loans/loan_001 (no token)
→ 401 Unauthorized
```

**Test cases:**

```java
@SpringBootTest
class LoanControllerTest {
    
    @Test
    void ownerCanAccessLoan() {
        // Given: user_A owns loan_001
        // When: user_A requests GET /api/v1/loans/loan_001
        // Then: 200 OK
    }
    
    @Test
    void nonOwnerCannotAccessLoan() {
        // Given: user_B owns loan_002
        // When: user_A requests GET /api/v1/loans/loan_002
        // Then: 404 Not Found
    }
    
    @Test
    void adminCanAccessAnyLoan() {
        // Given: admin role
        // When: admin requests GET /api/v1/loans/loan_002
        // Then: 200 OK
    }
    
    @Test
    void unauthenticatedCannotAccessLoan() {
        // Given: no token
        // When: request GET /api/v1/loans/loan_001
        // Then: 401 Unauthorized
    }
}
```

**Acceptance criteria:**

- Không endpoint nào trả object khi `!owner && !admin`
- Test xanh
- Có audit log cho PATCH operation
- Anti-enumeration: 404 cho cả "not found" và "no permission"

**Extension:**

Thay `@PreAuthorize` bằng OPA policy ngoài process:

```java
@PreAuthorize("@opaClient.canAccess(authentication, 'loan', #id)")
```

### Lab 2: Rate Limiter & Resource Caps cho Public API

**Problem statement:**

Endpoint search không giới hạn, attacker gửi:
- `q` parameter 10MB
- 500 req/giây
- `limit=1000000` (fetch toàn bộ DB)

**Requirements:**

1. `express-rate-limit` sliding window theo API key (Redis store)
2. `express.json({limit: '100kb'})`
3. Pagination `limit ≤ 100`
4. Timeout 5s cho search query

**Tasks:**

1. Cài middleware rate limit
2. Cấu hình Redis store
3. Viết test supertest:
   - Request thứ 101 → 429 với header `Retry-After`
   - Payload 1MB → 413
   - `limit=1000` → 400 validation

**Starter code:**

```typescript
import express from 'express';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import Redis from 'ioredis';

const app = express();
const redis = new Redis();

// TODO: Add rate limiter
// TODO: Add payload size limit
// TODO: Add search endpoint with pagination

app.get('/api/search', (req, res) => {
  const query = req.query.q as string;
  const limit = parseInt(req.query.limit as string) || 20;
  
  // TODO: Validate limit
  // TODO: Add timeout
  
  const results = db.search(query, limit);
  res.json({ data: results });
});
```

**Test cases:**

```typescript
import request from 'supertest';

describe('Search API', () => {
  it('should return 429 after 100 requests', async () => {
    for (let i = 0; i < 100; i++) {
      await request(app).get('/api/search?q=test');
    }
    
    const response = await request(app).get('/api/search?q=test');
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBeDefined();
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
});
```

**Acceptance criteria:**

- 429 đúng contract (có `Retry-After` header)
- Không ảnh hưởng health-check endpoint (`/health` không rate limit)
- Payload > 100KB → 413
- `limit > 100` → 400 validation error

**Extension:**

Quota theo billing tier:

```typescript
const getQuota = async (apiKey: string) => {
  const tier = await db.getApiKeyTier(apiKey);
  
  switch (tier) {
    case 'free': return 100; // 100 requests/day
    case 'pro': return 10000; // 10k requests/day
    case 'enterprise': return 100000; // 100k requests/day
  }
};
```

### Lab 3: Hardening - SSRF + Misconfig Audit Checklist

**Problem statement:**

Endpoint `POST /api/webhooks/test {url}` fetch URL server-side để test webhook.

**Tasks:**

1. Viết `assertSafeUrl(url)`:
   - Parse bằng `new URL()`
   - Block scheme khác http/https
   - Block private ranges (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1)
   - Block localhost bằng hostname
   - Chặn redirect (maxRedirects: 0)

2. Chạy test payload:
   - `http://169.254.169.254/latest/meta-data/` → blocked
   - `http://localhost:8080/admin` → blocked
   - `http://10.0.0.1/internal` → blocked
   - `https://example.com/webhook` → allowed

3. Bonus: Chạy checklist misconfig 10 câu trên file `application.yml` mẫu:
   - CORS allow `*`?
   - Verbose error enabled?
   - Debug endpoints public?
   - Default credentials?
   - Missing security headers?
   - HSTS enabled?
   - CSP configured?
   - Swagger public?
   - Rate limit configured?
   - Audit log enabled?

**Starter code:**

```typescript
import { URL } from 'url';
import dns from 'dns/promises';

async function assertSafeUrl(urlString: string): Promise<void> {
  // TODO: Implement
}

// Test cases
const testUrls = [
  'http://169.254.169.254/latest/meta-data/',
  'http://localhost:8080/admin',
  'http://10.0.0.1/internal',
  'https://example.com/webhook',
];

for (const url of testUrls) {
  try {
    await assertSafeUrl(url);
    console.log(`✓ ${url} - allowed`);
  } catch (err) {
    console.log(`✗ ${url} - blocked: ${err.message}`);
  }
}
```

**Acceptance criteria:**

- Mọi SSRF test vector fail closed
- CORS chỉ allow origin production
- Checklist misconfig: 10/10 pass

---

## PART 11 - Staff Engineer Perspective

### Senior cần gì

- **Apply từng fix local** cho endpoint mình sở hữu
- **Viết được test IDOR** (JUnit, Jest)
- **Dùng được OWASP ZAP** cơ bản (scan 1 endpoint)
- **Hiểu rõ** BOLA, mass assignment, rate limit

### Staff cần sâu hơn gì

- **Thiết kế authz layer chung** cho nhiều service
- **Chọn centralized policy engine** (OPA vs Cedar vs Casbin) và justify
- **Biến OWASP checklist thành CI gate** (SAST/DAST trong pipeline)
- **Định nghĩa security contract** cho team khác consume:
  - Webhook signature format
  - API versioning policy
  - Error response format
- **Incident review root-cause** theo OWASP taxonomy
- **Trade-off analysis:** Latency +3ms cho policy check đổi lấy blast radius nhỏ

### Principal quan tâm chiến lược gì

- **Threat modeling theo business flow** (API6 - business flow abuse là nơi checklist yếu)
- **Ngân sách security vs velocity:**
  - Cấm 100% team sửa code nhanh để pass security review?
  - Auto-remediation hay manual review?
- **Compliance mapping:**
  - PCI-DSS Req 6 → OWASP API Top 10
  - OWASP ASVS level 2/3
- **"Shift-left" thực chất hay chỉ mua tool:**
  - Developer training vs automated scan
  - Security champion trong mỗi team vs centralized security team
- **Build-vs-buy WAF/API gateway:**
  - Cloud WAF (Cloudflare, AWS WAF) vs self-hosted (ModSecurity)
  - API gateway (Kong, Apigee) vs custom
- **Quản lý rủi ro third-party API** (API10) trong chuỗi cung ứng:
  - Partner SLA
  - Incident response plan
  - Data classification

### Trade-offs tổ chức

**Không có câu trả lời đúng, chỉ có trade-off:**

1. **Security vs Velocity:**
   - Cấm 100% team sửa code nhanh để pass security review → an toàn nhưng chậm
   - Auto-remediation → nhanh nhưng risk
   - **Principle:** Discuss, không gán checklist cứng

2. **Centralized vs Decentralized:**
   - Standardize 1 gateway cho mọi team → consistent nhưng bottleneck
   - Tự do microteam → fast nhưng inconsistent
   - **Principle:** Centralize policy, decentralize implementation

3. **Latency vs Safety:**
   - Policy check +3ms p99 → an toàn nhưng chậm
   - Skip policy check → nhanh nhưng risk
   - **Principle:** Accept latency cho write operations, optimize cho read

**Nguyên tắc thảo luận quyết định:**

- **Context matters:** Startup 5 người vs Enterprise 5000 người
- **Risk appetite:** Fintech vs Social media
- **Compliance requirement:** PCI-DSS vs internal tool
- **Team capability:** Senior team vs Junior team

### Case study đa-team: Quyết định API Security Strategy tại FinPay

**Scenario:** FinPay — fintech payment gateway Series C, 180 kỹ sư, 8 team. Mỗi team tự implement security theo cách riêng trong 2 năm: Checkout dùng custom middleware, Payments hardcode validation, Banking API dùng Spring Security mặc định, Partner Integration tự viết HMAC handler. PCI-DSS audit quý trước phát hiện **4 finding critical**: 2 BOLA (API1), 1 mass assignment (API8), 1 SSRF (API7). Deadline remediation: **90 ngày** nếu không sẽ mất certification → mất 3 partner ngân hàng = **$2.4M/năm revenue**.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Checkout** | 14 eng | Ship feature mới, không muốn delay | "Middleware custom đang chạy tốt, đổi làm gì" |
| **Payments** | 12 eng | PCI-DSS compliance, audit finding | "Cần centralized policy engine ngay" |
| **Banking API** | 10 eng | Spring Security đã quen, không muốn học mới | "Spring Security đủ rồi, chỉ cần thêm config" |
| **Partner Integration** | 8 eng | Webhook signature, SSRF protection | "Tự viết được, không cần framework ngoài" |
| **Platform / Infra** | 15 eng | Giảm ops burden, standardize | "Cần API gateway + policy engine centralized" |
| **Security** | 6 eng | Compliance, audit, incident response | "Cần OPA + SAST/DAST trong CI" |
| **Finance** | — | Kiểm soát chi phí, budget | "Không approve chi phí license mới" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Policy engine | Security: OPA (Rego) | Payments: Cedar (AWS) | Khác background — Security quen Rego, Payments quen AWS ecosystem |
| Timeline | Security: xong trong 60 ngày | Checkout: cần 120 ngày để không delay feature | Deadline audit vs feature roadmap |
| Scope | Platform: migrate hết 8 team | Banking API: chỉ fix 2 finding PCI, không migrate | Migrate = rủi ro cho team không được lợi gì |
| Budget | Security: Styra Enterprise $15K/tháng | Finance: open-source OPA = $0 | Chưa ai quantify **chi phí của status quo** (mất PCI = mất $2.4M/năm) |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team + compliance deadline → bắt buộc RFC, Principal làm decider-facilitator.
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn policy engine nào"* thành *"đạt PCI-DSS remediation trong 90 ngày"*, rồi tách thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Fix 4 finding PCI ngay** — reversible, 30 ngày, dùng custom middleware hiện có + thêm validation.
   - (b) **Chọn policy engine standard** — one-way door, cần RFC + POC 2 tuần.
   - (c) **Migration path cho team chưa sẵn sàng** — plan theo quarter, không ép migrate ngay.

   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.

3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Banking API bị buộc migrate) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Compliance coverage 30% · Latency overhead 20% · Developer experience 20% · Ops burden 15% · Exit cost 15%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Fix PCI ngay: **4 finding đóng trong 28 ngày** bằng custom middleware + validation layer — Security đạt mục tiêu compliance, Checkout không delay feature.
   - Policy engine standard: **OPA (open-source)** + Styra Enterprise cho audit log — Security đạt mục tiêu, Finance đạt mục tiêu $0 license (chỉ trả Styra $3K/tháng cho audit, không phải $15K full).
   - Migration: Checkout + Payments migrate trong Q1; Banking API giữ Spring Security + thêm OPA sidecar — có ADR ghi rõ "không migrate full, đây là quyết định".
   - Revisit date: sau 6 tháng. Kill criteria: latency p99 > +10ms HOẶC audit finding mới > 2 → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | OPA + Styra | Cedar (AWS) | Custom middleware |
|---|---|---|---|---|
| Compliance coverage | 30% | 5/5 | 4/5 | 2/5 |
| Latency overhead | 20% | 3/5 | 4/5 | 5/5 |
| Developer experience | 20% | 3/5 | 4/5 | 2/5 |
| Ops burden | 15% | 3/5 | 5/5 | 1/5 |
| Exit cost | 15% | 4/5 | 2/5 | 5/5 |
| **Weighted total** | **100%** | **3.85** | **3.80** | **2.75** |

```mermaid
flowchart TD
    A["Phát hiện: PCI audit<br/>4 finding critical"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>Design doc 1 trang"]
    C --> D["Consultation:<br/>affected teams +<br/>team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR-023 Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (90 ngày sau):**

- PCI-DSS remediation: **4/4 finding đóng** — giữ certification, tránh mất $2.4M/năm revenue.
- Latency overhead: **+3.2ms p99** (trong kill criteria < +10ms).
- Security team chi cho policy engine ops: **0.3 FTE → 0.12 FTE (−60%)**.
- Developer onboarding: **5 ngày → 2 ngày** (nhờ standard policy template).
- Chi phí thực tế $3.2K/tháng (Styra audit) — trong dự toán; **tránh hiring 1 security engineer = tiết kiệm $140K/năm** fully-loaded.

**Bài học cho Principal:**

- Deadlock thường không do team "cứng đầu" mà do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra.
- Principal không quyết thay team; Principal **tạo quy trình để team tự resolve trên bằng chứng chung** (criteria + số liệu), không phải bằng quyền lực.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan".

### Phân tích định lượng: TCO · ROI · Sensitivity

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case study FinPay làm ví dụ. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 3 phương án** (giả định: security engineer fully-loaded $140K/năm, eng-month $15K, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: OPA + Styra Enterprise | B: Cedar (AWS) | C: Custom middleware (status quo) |
|---|---|---|---|
| License / infra | $115,200 ($3.2K/tháng Styra) | $0 (included AWS) | $0 |
| Nhân sự vận hành | $168,000 (0.4 FTE) | $84,000 (0.2 FTE) | $420,000 (1.0 FTE) |
| Migration / training | $45,000 (3 eng-months) | $90,000 (6 eng-months) | $0 |
| Chi phí ẩn *(ước lượng, confidence thấp)* | $30,000 (audit compliance) | $60,000 (AWS lock-in provision) | $720,000 (mất PCI certification × 3 năm) |
| **TCO 3 năm** | **$358,200** | **$234,000** | **$1,140,000** |

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: OPA + Styra | B: Cedar | Winner |
|---|---|---|---|
| Base case | $358,200 | $234,000 | B (+$124,200) |
| AWS cost +50% (Cedar không free thật) | $358,200 | $324,000 | B (+$34,200 — cờ vàng) |
| Migration overrun ×2 (12 eng-months) | $358,200 | $324,000 | B (+$34,200) |
| Mất PCI 1 năm (status quo) | $358,200 | $234,000 | B (+$124,200) — C = $2.4M |
| Lock-in AWS = mất 2 partner | $358,200 | $634,000 | **A** — điểm break của quyết định |

**Break-even point:** B vẫn thắng A tới khi AWS cost vượt **+135%** so với dự kiến — tức cushion rất lớn. Kết luận đưa vào ADR: *"Phương án B robust với sai lệch đơn lẻ; chỉ thua khi CẢ hai biến số xấu cùng lúc (AWS đắt + lock-in mất partner) — xác suất đó chấp nhận được, revisit date sẽ bắt."*

**Bước 3 — ROI của chính ADR practice** (Principal phải defend cả "tại sao lại tốn giờ viết ADR"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** viết + review ADR | −$6,000 | 30 quyết định × 2h × $100/giờ fully-loaded |
| **Tránh re-litigation:** không phải mở lại quyết định cross-team | +$15,000 | 8 lần/năm × 8 người × 2h × $100 |
| **Audit nhanh hơn:** biết "vì sao kiến trúc thế" | +$20,000 | 4 audit × 5 ngày × $1,000/ngày |
| **Incident RCA nhanh hơn:** biết "vì sao security thế" | +$4,000 | 40 incident × 30 phút × $100 |
| **Net benefit / ROI** | **+$33,000/năm · ROI ≈ 5.5×** | Payback ≈ 2 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–40%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là bộ công cụ dùng cho **Lesson 44 (ADR)** và **Lesson 49 (Tech Debt ROI)** — cùng một khung: TCO 3 năm → sensitivity → break-even → kill criteria.

### Template cho Principal: Security RFC checklist · Decision framework

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay.

**Template A — Security RFC 1 trang** (≤ 600 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```text
SECURITY RFC — 1 TRANG (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   cost of delay = $X/tuần hoặc Y% conversion.
                   Ví dụ: "4 finding PCI, deadline 90 ngày,
                   mất certification = mất $2.4M/năm."
2. GOALS           3–5 bullet, đo được.
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS,
                   ngăn scope creep.
                   Ví dụ: "Không migrate Banking API full."
3. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 3 năm.
4. RECOMMENDATION  Option thắng + bảng tiêu chí weighted
                   (tiêu chí phải đã agree với stakeholders).
5. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, không giấu negative.
6. REVISIT         Date + kill criteria.
                   Ví dụ: "6 tháng, hoặc latency > +10ms."
```

**Template B — Security decision framework** (dùng khi tranh chấp capacity giữa security vs feature):

```text
SECURITY DECISION FRAMEWORK
────────────────────────────────────────────────────────
Bước 1: Classify quyết định
  - One-way door + multi-team? → RFC bắt buộc
  - Reversible + single-team? → ADR nửa trang

Bước 2: Tách quyết định lớn thành nhiều quyết định nhỏ
  - Reversibility khác nhau → tách ra
  - Ví dụ: "fix PCI" (reversible) vs "chọn policy engine" (one-way)

Bước 3: Agree tiêu chí TRƯỚC khi chấm điểm
  - Compliance coverage 30%
  - Latency overhead 20%
  - Developer experience 20%
  - Ops burden 15%
  - Exit cost 15%

Bước 4: Chấm điểm + TCO 3 năm
  - Weighted scoring (bảng trên)
  - Sensitivity analysis (xoay giả định ±30–40%)

Bước 5: RFC review 5 ngày
  - Silence = dissent (không phải consent)
  - Bắt buộc hỏi team sẽ MẤT lợi ích

Bước 6: ADR Accepted + revisit + kill criteria
  - Revisit date: tối đa 6 tháng
  - Kill criteria: latency > +10ms HOẶC finding mới > 2
```

**Template C — Security metrics dashboard** (Principal track sức khỏe security org-scale):

| Metric | Cách đo | Ngưỡng xanh | Ngưỡng vàng | Ngưỡng đỏ |
|---|---|---|---|---|
| MTTD (Mean Time to Detect) | Thời gian từ exploit → alert | < 1 giờ | 1–24 giờ | > 24 giờ |
| MTTR (Mean Time to Remediate) | Thời gian từ alert → fix deployed | < 4 giờ | 4–24 giờ | > 24 giờ |
| Security finding density | Số finding / 1000 dòng code | < 0.5 | 0.5–2.0 | > 2.0 |
| Policy coverage | % endpoint có policy check | > 95% | 80–95% | < 80% |
| Latency overhead | Δp99 vì security check | < +3ms | +3–10ms | > +10ms |
| ADR adoption rate | % quyết định có ADR | > 90% | 70–90% | < 70% |

---

## PART 12 - Knowledge Assessment

### 5 câu hiểu biết

1. **Vì sao OWASP 2023 tách BOLA (API1) thành mục riêng thay vì gộp vào Broken Access Control như Web Top 10 2021?**

2. **Phân biệt excessive data exposure (API3) với mass assignment - mỗi loại leak/ghi gì?**

3. **Token bucket khác gì fixed window rate limit về hành vi burst và tại sao quan trọng cho API thanh toán?**

4. **Tại sao trả 403 khi user không có quyền có thể tạo ra oracle phân biệt ID tồn tại, và nên trả gì thay thế?**

5. **SSRF lên cloud metadata endpoint nguy hiểm ở điểm nào so với SSRF đọc file local?**

### 3 phân tích tình huống

**Tình huống 1:**

Hệ thống trả `500 Internal Server Error` kèm stacktrace khi user gửi `id=-1`. Phân tích:
- Đây là mục nào của Top 10?
- 2 cách fix khác nhau (validation layer vs error handler)
- Trade-off gỡ chi tiết lỗi cho dev vs prod

**Tình huống 2:**

Đội bán hàng nói "chỉ 2% request bị 429, rate limit ổn rồi" nhưng log cho thấy attacker dùng 5.000 IP proxy. Đánh giá:
- Phương pháp limit theo IP vs theo API key/device
- Đề xuất kiến trúc

**Tình huống 3:**

Partner gửi webhook có HMAC signature nhưng code hiện tại chỉ check `x-forwarded-for`. Một partner bị compromise gửi event `order.refund` giả. Liệt kê đủ lớp kiểm tra:
- Signature verification
- Timestamp replay window
- Schema validation
- Idempotency

### 2 thiết kế hệ thống

**Thiết kế 1:**

Thiết kế layer authz cho hệ thống ngân hàng nhiều service (account, transfer, card):
- Object-level + function-level + audit
- Chọn centralized policy engine nào và tại sao
- Mô tả request flow

**Thiết kế 2:**

Thiết kế API gateway + inventory system cho 200 endpoint internal/public/legacy:
- Chống shadow API
- Versioning strategy
- Deprecation policy
- Rate limit tiering

### 1 bài tổng hợp

Viết security review report cho một REST API được mô tả (10 endpoint, có JWT, có SSRF-risk webhook, có admin endpoint):
- Chấm điểm theo từng mục OWASP API Top 10
- Ưu tiên remediation theo effort/impact
- KPI đo lường sau fix

---

## PART 13 - Flashcards

### Card 1

**Q:** BOLA là gì và fix cốt lõi ở layer nào?

**A:** Broken Object Level Authorization (IDOR) - attacker truy cập object không phải của mình bằng cách thay đổi ID. Fix cốt lõi: **ownership check tại data/service layer**, không phải controller.

---

### Card 2

**Q:** Phân biệt Broken Authentication (API2) và Broken Authorization (API5)?

**A:**
- **API2 (Authentication):** "Bạn là ai?" - weakness trong verify identity (JWT weak, no expiry)
- **API5 (Authorization):** "Bạn được làm gì?" - weakness trong check permission (admin endpoint không check role)

---

### Card 3

**Q:** Mass assignment xảy ra ở đâu trong pipeline?

**A:** **Object binding** từ raw request body vào entity. Attacker inject field không mong muốn qua `{...req.body}` anti-pattern.

---

### Card 4

**Q:** Một token bucket 10 req/s burst 20 hoạt động thế nào?

**A:**
- Bucket chứa tối đa 20 token
- Refill 10 token/giây
- Mỗi request consume 1 token
- Hết token → 429
- Allow burst 20 request ngay lập tức, sau đó limit 10 req/s

---

### Card 5

**Q:** Tại sao UUID không phải là authorization control?

**A:** UUIDv4 **unpredictable** (giảm enumeration) nhưng **không thay thế ownership check**. Attacker vẫn có thể leak UUID qua log, error message, hoặc brute-force (dù khó).

---

### Card 6

**Q:** SSRF block theo IP đã resolve hay trước DNS?

**A:** **Cần cả hai:**
1. Resolve DNS → check IP range (block private IP)
2. Re-check sau redirect (tránh DNS rebinding)

Nếu chỉ check trước DNS → attacker dùng DNS rebinding (domain trỏ private IP sau lần đầu resolve).

---

### Card 7

**Q:** Fail-open vs fail-closed với policy service?

**A:**
- **Fail-closed:** Deny mọi request khi policy service down → an toàn nhưng downtime
- **Fail-open:** Allow mọi request → availability nhưng risk

**Recommendation:**
- **Write operations:** Fail-closed (payment, delete)
- **Read operations:** Fail-open cho non-sensitive, fail-closed cho sensitive

---

### Card 8

**Q:** Unsafe consumption of API (API10) khác gì các mục còn lại?

**A:** Điểm yếu ở **response từ hệ thống ngoài**, không phải request vào. Attacker compromise partner API → gửi malicious data → your system process → damage.

---

## PART 14 - Summary & Completion Criteria

### Core concepts recap

1. **OWASP API Top 10 2023:** 10 mục rủi ro API được xếp hạng theo exploitability × impact
2. **Defense-in-depth pipeline:** WAF → Gateway → AuthN → AuthZ → Validation → Handler → Data → Response shaping
3. **Deny-by-default:** Không cho phép trừ khi explicitly allow
4. **Object-level authorization:** Check quyền trên từng object, không chỉ endpoint
5. **Centralized vs in-app policy:** Trade-off giữa consistency và latency
6. **Fail-closed:** Deny khi không chắc chắn (cho write operations)
7. **Input/response validation 2 chiều:** Validate input (mass assignment, SSRF) lẫn output (excessive data exposure)

### Key takeaways

1. **Authentication ≠ Authorization:** Check quyền trên từng object, không chỉ "đăng nhập chưa"
2. **Validate input lẫn output:** Chống mass assignment (input) và excessive data exposure (output)
3. **Limit resources theo identity:** Rate limit theo API key/user, không chỉ IP
4. **Inventory + config là security:** Shadow API, misconfiguration cũng là vulnerability
5. **Không tin data từ bên thứ ba:** Validate mọi response từ partner API, verify webhook signature

### Checklist tự đánh giá

Sau bài này, bạn có thể:

- [ ] Chỉ ra BOLA risk trong code mình đang viết
- [ ] Viết test IDOR xanh (owner access, non-owner denied)
- [ ] Cấu hình rate limit + payload cap cho API
- [ ] Scan 1 endpoint bằng OWASP ZAP
- [ ] Mô tả 30s từng mục Top 10 cho đồng nghiệp
- [ ] Xác định 1 endpoint SSRF-risk trong hệ thống thật
- [ ] Giải thích tại sao UUID không phải authorization control
- [ ] Thiết kế fail-closed vs fail-open strategy cho policy service

### Link trước/sau

- **Quay lại bài 34:** Authorization: RBAC, ABAC, ReBAC (làm nền cho API1, API5)
- **Chuyển bài 36:** Performance Profiling and Optimization (tối ưu không được bỏ qua security header/rate-limit cost)

---

**Nguồn tham khảo:**

- OWASP API Security Top 10 2023: https://owasp.org/API-Security/
- OWASP Cheat Sheet Series: Authentication, Authorization, SSRF Prevention
- RFC 6750: The OAuth 2.0 Authorization Framework: Bearer Token Usage
- NIST SP 800-63B: Digital Identity Guidelines - Authentication and Lifecycle Management
