# Lesson 13 — API Versioning Strategies and Migration: Thay Đổi API Không Làm Client Vỡ

> **Stage 03 | API Design | Bài 13**
> Bài trước: `stage-03/lesson_12.html` — GraphQL vs REST: Architecture Trade-offs
> Bài sau: `stage-03/lesson_14.html` — Relational Database Design and Normalization
> Ngôn ngữ code: **Java 17 (Spring Boot)** và **TypeScript (Node.js/Express)**

---

## PART 1 – Learning Objectives

**Tên bài:** "API Versioning Strategies & Migration: Thay Đổi API Không Làm Client Vỡ"

**Module:** API Design (Stage 3 – Backend Engineering Foundations → Intermediate)

**Objectives** — sau bài này bạn có thể:

1. Phân biệt chính xác **breaking vs non-breaking change** trên contract.
2. So sánh **5 chiến lược versioning** (URI path, query param, header `Accept`/`X-API-Version`, media type, date-based/epoch) kèm trade-off cụ thể.
3. Thiết kế quy trình **sunset/deprecation** có timeline, telemetry và client communication.
4. Implement **version router + adapter layer** trong Spring Boot và Express.
5. Thực hiện **expand-contract (parallel run)** migration cho breaking change.
6. Đánh giá versioning bằng **phân tích chi phí tổ chức** (N-version maintenance cost).

**Prerequisites:** Lesson 12 (GraphQL vs REST trade-offs), kiến thức REST basics, HTTP status/headers, OpenAPI, semantic versioning. Đọc thêm: Stripe API versioning docs, Microsoft Graph versioning guidance, RFC 8594 (Sunsetting with HTTP), RFC 7807/9457 (`application/problem+json`), Heroku/Shopify/Slack API deprecation policies, Google API design guide (AIP-181/182).

**Estimated time:** 120–150 phút.

**Liên hệ bài trước/sau:** Bài 12 giúp bạn chọn được REST hay GraphQL — giờ xử lý câu hỏi *"khi contract đổi thì làm sao không break client"*. Bài 14 chuyển sang data layer — migration API song song với database schema migration (expand-contract nối tiếp tự nhiên: API adapter expand trước, DB schema expand theo sau).

---

## PART 2 – Problem First

### Tình huống production

Payment Service (Java/Spring Boot) có endpoint:

```
POST /api/v1/payments
{ "amount": 150000 }        // long, VNĐ, đơn vị "đồng"
```

Đội thanh toán quốc tế cần hỗ trợ đa tiền tệ → contract phải đổi thành:

```json
{ "amount": { "value": "1500.00", "currency": "VND" } }
```

Nhưng **47 client** đang tích hợp: web frontend, mobile iOS/Android, **3 partner ngân hàng** (webhook + REST), internal admin tool. "Big bang" đổi field → trong tuần đầu tiên:

- 3 partnerBank webhook fail (signature hợp lệ nhưng deserialize lỗi).
- Mobile app 2.14 lỗi checkout (iOS gửi `amount` number, server trả object → crash parser).
- Chargeback tăng 18% so với baseline.

### Câu hỏi mở (Socratic)

- Breaking change được định nghĩa **chính xác** như thế nào?
- Nếu đổi field `amount` từ `int` sang object `{value, currency}` thì có breaking không? Với **additive field** (`currency` mới) thì sao?
- Ai quyết định "đủ an toàn" để không cần version mới?
- Làm sao biết client nào đang dùng contract cũ nếu **không có telemetry**?

**Kết quả học được:** bạn sẽ tự nêu ra được *"cần một chiến lược versioning + quy trình deprecation có đo lường"* — dẫn vào PART 3.

---

## PART 3 – Runnable Code First

### Code A — Version Router (TypeScript / Express)

Một file `src/index.ts`: middleware đọc header `X-API-Version`, mount router v1/v2 riêng, cả hai dùng **cùng một domain service**, chỉ khác presenter (serializer). Nhánh dự phòng: media-type negotiation qua `Accept: application/vnd.acme.payment.v2+json`.

```typescript
// src/index.ts
import express, { Request, Response, NextFunction } from "express";

type Version = "1" | "2";

// ---------- Domain service DUY NHẤT (business logic không copy) ----------
type Payment = { id: string; amountMinor: number; currency: string; createdAt: Date };

const payments = new Map<string, Payment>([
  ["p_1", { id: "p_1", amountMinor: 150000, currency: "VND", createdAt: new Date("2026-12-21T10:00:00.000Z") }],
]);

const paymentService = {
  getById(id: string): Payment | undefined {
    return payments.get(id);
  },
};

// ---------- Serializer per version ----------
function serializeV1(p: Payment) {
  // v1: amount là number (đơn vị đồng) — GIỮ NGUYÊN byte-for-byte
  return { id: p.id, amount: p.amountMinor, created_at: p.createdAt.toISOString() };
}

function serializeV2(p: Payment) {
  // v2: amount là object {value, currency}
  return {
    id: p.id,
    amount: { value: (p.amountMinor / 100).toFixed(2), currency: p.currency },
    created_at: p.createdAt.toISOString(),
  };
}

// ---------- Negotiation middleware ----------
function resolveVersion(req: Request, res: Response, next: NextFunction) {
  const header = req.header("X-API-Version");
  const accept = req.header("Accept") ?? "";

  let version: Version | null = null;
  if (header === "1" || header === "2") version = header;
  else if (accept.includes("vnd.acme.payment.v2")) version = "2";
  else if (accept.includes("vnd.acme.payment.v1")) version = "1";

  if (!version) {
    res.status(400).type("application/problem+json").json({
      type: "https://api.acme.dev/problems/missing-version",
      title: "API version required",
      status: 400,
      detail: "Send X-API-Version: 1|2 or Accept: application/vnd.acme.payment.vN+json",
    });
    return;
  }
  res.locals.version = version;
  next();
}

// ---------- Deprecation header cho v1 ----------
function deprecationForV1(req: Request, res: Response, next: NextFunction) {
  if (res.locals.version === "1") {
    res.setHeader("Deprecation", "true");
    res.setHeader("Sunset", "Sat, 01 Mar 2026 23:59:59 GMT");
    res.setHeader("Link", '</api/v2' + req.path + '>; rel="successor-version"');
  }
  next();
}

const app = express();
app.use(express.json());
app.use(resolveVersion);
app.use(deprecationForV1);

app.get("/payments/:id", (req, res) => {
  const payment = paymentService.getById(req.params.id);
  if (!payment) {
    res.status(404).json({ error: "payment_not_found", id: req.params.id });
    return;
  }
  const body = res.locals.version === "2" ? serializeV2(payment) : serializeV1(payment);
  res.json(body);
});

export { serializeV1, serializeV2 };

// Start server CHỈ khi chạy trực tiếp (`npx tsx src/index.ts`);
// contract test import module này mà không cần start server.
if (process.argv[1]?.endsWith("index.ts")) {
  app.listen(3000, () => console.log("payment-api listening on :3000"));
}
```

**Cách chạy:**

```bash
mkdir payment-api && cd payment-api
npm init -y && npm i express && npm i -D typescript tsx @types/express
npx tsx src/index.ts
```

**Gọi thử (2 terminal hoặc `&`):**

```bash
curl -s -H 'X-API-Version: 1' localhost:3000/payments/p_1 | jq
curl -s -H 'X-API-Version: 2' localhost:3000/payments/p_1 | jq
curl -s -i -H 'X-API-Version: 1' localhost:3000/payments/p_1 | head -6
curl -s localhost:3000/payments/p_1 | jq   # không version → 400 problem+json
```

**Expected output:**

```json
// v1
{ "id": "p_1", "amount": 150000, "created_at": "2026-12-21T10:00:00.000Z" }

// v2
{ "id": "p_1", "amount": { "value": "1500.00", "currency": "VND" }, "created_at": "2026-12-21T10:00:00.000Z" }

// missing version → 400
{ "type": "https://api.acme.dev/problems/missing-version", "title": "API version required", "status": 400, "detail": "Send X-API-Version: 1|2 or Accept: application/vnd.acme.payment.vN+json" }
```

Header của v1 (dòng `Deprecation`/`Sunset`):

```
HTTP/1.1 200 OK
Deprecation: true
Sunset: Sat, 01 Mar 2026 23:59:59 GMT
Link: </api/v2/payments/p_1>; rel="successor-version"
```

**Giải thích từng bước:**

1. `resolveVersion` chạy trước route: đọc `X-API-Version`, fallback sang `Accept` media-type. Không có version → 400 theo RFC 9457 (`problem+json`), **reject an toàn hơn accept ngầm**.
2. Route dispatch theo `res.locals.version` — cùng 1 URL, 2 presenter.
3. `serializeV1`/`serializeV2` là 2 **presenter** — domain service `paymentService` chỉ có 1 bản (business logic không copy).
4. `deprecationForV1` gắn header RFC 8594 cho v1: cảnh báo sớm (`Deprecation`), mốc cắt (`Sunset`), bản thay thế (`Link rel="successor-version"`).

**Cách kiểm tra:** `curl -s -H 'X-API-Version: 2' localhost:3000/payments/p_1 | jq` khớp expected ở trên; chạy `contract.test.ts` (vitest/node:test) để assert snapshot v1 không đổi khi thêm v2:

```typescript
// contract.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeV1 } from "./src/index"; // import không start server (xem guard trong index.ts)

// Serializer export từ src/index.ts — test không cần start server
const V1_SNAPSHOT = { id: "p_1", amount: 150000, created_at: "2026-12-21T10:00:00.000Z" };

test("v1 contract không đổi sau khi thêm v2", () => {
  const p = { id: "p_1", amountMinor: 150000, currency: "VND", createdAt: new Date("2026-12-21T10:00:00.000Z") };
  assert.deepEqual(
    { ...serializeV1(p), created_at: "2026-12-21T10:00:00.000Z" },
    V1_SNAPSHOT
  );
});
```

### Code B — Adapter + Expand-Contract (Java 17 / Spring Boot)

```java
// PaymentRequestV1.java — contract cũ: amount long (đồng)
public record PaymentRequestV1(long amount) {}

// PaymentRequestV2.java — contract mới: amount object
public record PaymentRequestV2(AmountV2 amount) {
    public record AmountV2(String value, String currency) {}
}

// PaymentCommand.java — domain duy nhất
public record PaymentCommand(long amountMinor, String currency) {}

// PaymentMapper.java — adapter per version → cùng domain
public final class PaymentMapper {
    public static PaymentCommand toDomain(PaymentRequestV1 v1) {
        return new PaymentCommand(v1.amount(), "VND"); // default VND
    }
    public static PaymentCommand toDomain(PaymentRequestV2 v2) {
        long minor = Math.round(Double.parseDouble(v2.amount().value()) * 100);
        return new PaymentCommand(minor, v2.amount().currency());
    }
    private PaymentMapper() {}
}

// PaymentController.java
@RestController
@RequestMapping("/api/{version}")
public class PaymentController {

    private final PaymentService service;
    public PaymentController(PaymentService service) { this.service = service; }

    @PostMapping("/payments")
    public ResponseEntity<?> create(@PathVariable String version,
                                    @RequestBody String rawBody) {
        PaymentCommand cmd = switch (version) {
            case "v1" -> PaymentMapper.toDomain(
                    JsonUtil.parse(rawBody, PaymentRequestV1.class));
            case "v2" -> PaymentMapper.toDomain(
                    JsonUtil.parse(rawBody, PaymentRequestV2.class));
            default -> throw new UnknownVersionException(version);
        };
        var saved = service.charge(cmd);
        return ResponseEntity.status(201)
                .header("X-Echo-Version", version)
                .body(VersionedPresenter.present(saved, version));
    }
}
```

**DeprecationFilter** (Spring Boot, Jakarta Servlet):

```java
@Component
public class DeprecationFilter extends OncePerRequestFilter {
    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res,
                                    FilterChain chain) throws IOException, ServletException {
        String path = req.getRequestURI();
        if (path.startsWith("/api/v1/")) {
            res.setHeader("Deprecation", "true");
            res.setHeader("Sunset", "Sat, 01 Mar 2026 23:59:59 GMT");
            res.setHeader("Link", "</api/v2" + path.substring(7) + ">; rel=\"successor-version\"");
        }
        chain.doFilter(req, res);
    }
}
```

**Cách chạy** (Spring Boot thật, có `pom.xml` với `spring-boot-starter-web`):

```bash
./mvnw spring-boot:run
# hoặc demo single-file, không cần Maven (JDK 17):
java PaymentDemo.java
```

**PaymentDemo.java** (single-file — tái hiện logic Code B, chỉ cần JDK):

```java
// PaymentDemo.java — JDK 17+: java PaymentDemo.java
public class PaymentDemo {
    record PaymentRequestV1(long amount) {}
    record PaymentRequestV2(AmountV2 amount) { record AmountV2(String value, String currency) {} }
    record PaymentCommand(long amountMinor, String currency) {}

    static final class PaymentMapper {
        static PaymentCommand toDomain(PaymentRequestV1 v1) {
            return new PaymentCommand(v1.amount(), "VND"); // default VND
        }
        static PaymentCommand toDomain(PaymentRequestV2 v2) {
            long minor = Math.round(Double.parseDouble(v2.amount().value()) * 100);
            return new PaymentCommand(minor, v2.amount().currency());
        }
    }

    static final class PaymentService {
        void charge(PaymentCommand cmd, String version) {
            System.out.println("[main] INFO  PaymentService  : charged minor=" + cmd.amountMinor()
                    + " currency=" + cmd.currency() + " version=" + version);
        }
    }

    public static void main(String[] args) {
        var service = new PaymentService();
        // request 1 (v1): {amount: 150000}
        service.charge(PaymentMapper.toDomain(new PaymentRequestV1(150000)), "v1");
        // request 2 (v2): {amount:{value:"1500.00",currency:"USD"}}
        service.charge(PaymentMapper.toDomain(
                new PaymentRequestV2(new PaymentRequestV2.AmountV2("1500.00", "USD"))), "v2");
        // request 3: logic DeprecationFilter (không cần Servlet API)
        String path = "/api/v1/payments";
        String sunset = "Sat, 01 Mar 2026 23:59:59 GMT";
        if (path.startsWith("/api/v1/")) {
            System.out.println("[main] INFO  DeprecationFilter: path=" + path
                    + " -> Deprecation: true, Sunset: " + sunset);
        }
    }
}
```

**Expected output** (log chạy 3 request: v1, v2, v1 deprecated):

```
[main] INFO  PaymentService  : charged minor=150000 currency=VND version=v1
[main] INFO  PaymentService  : charged minor=150000 currency=USD version=v2
[main] INFO  DeprecationFilter: path=/api/v1/payments -> Deprecation: true, Sunset: Sat, 01 Mar 2026 23:59:59 GMT
```

### Code C — "What breaks": silent breakage (10 dòng Node)

```javascript
// break-demo.js — client cũ parse JSON nhưng logic sai âm thầm
const oldResponse = { id: "p_1", amount: 150000 };        // contract v1
const newResponse = { id: "p_1", amount: { value: "1500.00", currency: "USD" } };

function feeMinor(res) { return res.amount * 100; }         // dòng client cũ tin tưởng

console.log("v1 fee:", feeMinor(oldResponse));              // 15000000 — đúng
console.log("v2 fee:", feeMinor(newResponse));              // NaN — KHÔNG throw!
console.log("typeof newResponse.amount:", typeof newResponse.amount); // "object" — JSON.parse vẫn OK
```

```bash
node break-demo.js
```

Expected:

```
v1 fee: 15000000
v2 fee: NaN
typeof newResponse.amount: object
```

**`JSON.parse` không fail khi field đổi kiểu** — lỗi chỉ nổ (hoặc worse: im lặng sai) ở business logic `amount * 100`. Đây là hook cho PART 8 (silent breakage).

---

## PART 4 – First Principles Explanation

### Bản chất

API versioning = quản lý **contract evolution** dưới ràng buộc cốt lõi của distributed systems: **không đồng bộ hóa được deploy**. Client và server là 2 tiến trình độc lập, nằm sau 2 nhịp release khác nhau; app store review mất 3–7 ngày, partner ngân hàng có chu kỳ release quý. Version là identifier của **contract**, không phải của codebase — cùng một repo có thể phục vụ 2 contract cùng lúc.

### Internals & lifecycle

```
change classification → version bump → dual-run → deprecation window → removal
```

**Phân loại thay đổi:**

| Loại | Ví dụ | Version bump? |
|---|---|---|
| Additive-safe | thêm optional field, thêm endpoint mới | Không |
| Questionable | đổi tên field, đổi semantics enum, đổi default | Có (cẩn thận) |
| Breaking | đổi kiểu, đổi required-ness, đổi status code, đổi meaning | Bắt buộc |

**Data flow của 1 request:** client → version negotiation (URL / header / media-type) → version-specific adapter → shared domain → response serializer theo version.

### Memory / Performance

- Mỗi version = 1 bộ DTO + 1 serializer; **N version → test matrix O(N × endpoint)**.
- Negotiation theo **header** cho phép cache per-resource chính xác hơn query string (CDN key thường bỏ query tùy biến, giữ header qua `Vary`).
- URL versioning: cache key tự nhiên chuẩn nhất — mỗi version 1 URL.

### Giả định (và tại sao chúng sai nếu bạn quên)

1. **"Clients là phần mềm, upgrade được"** — đúng, nhưng có **độ trễ phân bố**: app store, CI pin SDK, partner thứ ba không kiểm soát được.
2. **"Tất cả client upgrade cùng lúc"** — sai. Luôn có đuôi phân phối (long tail); telemetry là thứ biến giả định thành dữ liệu.
3. **"Version mới = code mới"** — sai: 1 codebase, N contract sống song song.

---

## PART 5 – Deep Technical Exploration

### Architecture

```
Router/Facade per version → Adapter (mỗi version 1 DTO set) → shared Domain Service → Repository
```

Pattern **expand-contract** (Fowler, "Parallel Change") — 4 phase:

1. **Expand schema**: thêm column/field mới, chấp nhận cả 2 dạng input.
2. **Migrate data + dual-write**: ghi cả 2 format, có reconciliation job.
3. **Switch reads**: đọc từ format mới (đằng sau feature flag).
4. **Contract**: xóa code/field cũ sau khi traffic ≈ 0% trên bản cũ.

→ Nối tiếp database migration ở bài 14.

### Algorithms / Data Structures

- Version parsing = **routing table map** — O(1) dispatch (`{v1: routerV1, v2: routerV2}`).
- Media type parsing `application/vnd.{vendor}.{resource}.v{n}+json` theo **RFC 6838** (media type suffixes) / **RFC 2046**.
- Partial update versioning: **JSON Merge Patch (RFC 7396)** — merge object, `null` = xóa; vs **JSON Patch (RFC 6902)** — danh sách thao tác (add/remove/replace), mạnh hơn nhưng client phải tự build array ops. Versioning đổi từ Merge Patch sang JSON Patch = breaking (kiểu body đổi).

### Concurrency

- **Dual-write** khi migrate dữ liệu: 2 format phải đồng bộ → dùng **outbox pattern** (ghi event 1 lần, consumer ghi format 2) thay vì ghi thẳng 2 bảng trong cùng transaction phân tán.
- **Version mismatch giữa header và body** → cần policy rõ: *header thắng* (URL/header là intent routing) hay *reject 409* (an toàn nhất). Không policy = bug tiềm ẩn.
- Contract test chạy **song song 2 version trên cùng codebase** — mỗi PR phải chứng minh cả 2 contract còn xanh.

### Failure Handling

| Tình huống | Response |
|---|---|
| Version không tồn tại | `400` hoặc `404` + problem+json (RFC 9457) |
| Đã qua sunset | `410 Gone` + `Link: rel="successor-version"` |
| Unknown version (header lạ) | Reject — **an toàn hơn accept ngầm** |
| Header/body mismatch | 409 theo policy hoặc header thắng + log |

### Scalability — chi phí N version

Khi 5+ version sống song song: tổ hợp chi phí = test matrix + docs + SDK sinh tự động từ OpenAPI per version + cognitive load on-call. Quy tắc thực tế (Slack, Stripe style): **chỉ giữ N version gần nhất** (thường N=2), version cũ bị sunset theo lịch — không versioning vô hạn.

---

## PART 6 – Visual Explanation

### 6.1. Flowchart: Version negotiation

```mermaid
flowchart LR
    A[Client request] --> B{Negotiation Middleware}
    B -->|URL /api/v2/...| R[Router]
    B -->|Header X-API-Version| R
    B -->|Accept: vnd...v2+json| R
    R -->|v1| AD1[V1 Adapter<br/>DTO v1 + serializer]
    R -->|v2| AD2[V2 Adapter<br/>DTO v2 + serializer]
    AD1 --> DS[Shared Domain Service<br/>1 bản business logic]
    AD2 --> DS
    DS --> DB[(Database)]

    %% Ghi chú trade-off từng nhánh
    note1["URL versioning:<br/>visible & cache-friendly nhất<br/>nhưng URL chứa business version"]
    note2["Header:<br/>URL sạch, negotiation tập trung<br/>nhưng khó test bằng browser,<br/>dễ bị proxy strip"]
    note3["Media-type:<br/>RESTful đúng chuẩn RFC<br/>nhưng tooling kém, verbose"]
    B -.-> note1
    B -.-> note2
    B -.-> note3
```

**Giải thích:** mỗi request đi qua đúng **1** middleware negotiation → dispatch O(1) tới adapter của version đó. Điểm mấu chốt: **domain service là duy nhất** — nếu business logic bị copy theo version, bug sẽ xuất hiện ở v1 mà v2 không có (hoặc ngược lại) và chi phí fix nhân đôi.

### 6.2. Timeline sunset 90 ngày

```mermaid
timeline
    title Deprecation timeline 90 ngày (Payment API đa tiền tệ)
    M0 Ngày 0 : Phát hiện breaking change : Phân loại contract : Chọn chiến lược versioning
    M1 Ngày 1-7 : EXPAND — deploy code nhận cả 2 format input : Telemetry dashboard bật
    M2 Ngày 7-30 : DUAL-WRITE + reconciliation : Email partner lần 1 (90 ngày còn lại)
    M3 Ngày 30-60 : 70% traffic đã chuyển sang v2 : Email lần 2 (30 ngày) : Warning header bật
    M4 Ngày 60-85 : Cảnh báo Sunset header : Liên hệ trực tiếp 3 partnerBank : Dashboard còn <2% v1
    M5 Ngày 90 : Bật 410 Gone cho v1 : Link rel=successor-version
    M6 Ngày 90+ : CONTRACT — xóa code v1 : Đóng contract test v1
```

### 6.3. StateDiagram: Contract lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft: design review
    Draft --> Active: deploy, traffic ~100%
    Active --> Deprecated: quyết định sunset<br/>(telemetry: bản cũ <30% traffic<br/>hoặc business yêu cầu)
    Deprecated --> Active: rollback quyết định<br/>(chưa qua Sunset date)
    Deprecated --> Sunset: tới Sunset date<br/>bắt đầu trả 410
    Sunset --> Removed: xóa code + contract test<br/>sau 1-2 sprint ổn định
    Removed --> [*]
```

**Điều kiện chuyển trạng thái:** `Active → Deprecated` chỉ khi **có telemetry** chứng minh % traffic bản cũ đủ thấp hoặc có timeline business rõ; `Deprecated → Sunset` chỉ sau khi thông báo 90/30/7 ngày đã gửi.

### 6.4. Sequence: Expand-contract dual-write

```mermaid
sequenceDiagram
    participant C as Client cũ (amount: number)
    participant CN as Client mới (amount object)
    participant API as API (Phase 1: nhận cả 2)
    participant DB as Database
    participant REC as Reconciliation Job

    C->>API: POST {amount: 150000}
    API->>API: V1InputAdapter → PaymentCommand
    API->>DB: dual-write: cột amount=150000 + JSONB {value,currency}
    DB-->>API: ok
    API-->>C: 201 (format v1)

    CN->>API: POST {amount:{value:"1500.00",currency:"USD"}}
    API->>API: V2InputAdapter → PaymentCommand
    API->>DB: dual-write: cột amount=100000 + JSONB {value,currency}
    DB-->>API: ok
    API-->>CN: 201 (format v2)

    REC->>DB: so sánh 2 bản ghi 1000 rows
    REC-->>REC: "0 mismatches" → an toàn switch read
```

### 6.5. Heatmap HTML-CSS: chi phí = version × endpoint × client

| | 1 endpoint | 10 endpoints | 50 endpoints |
|---|---|---|---|
| **1 version** | 1×10×1 = **10** | 10×10×1 = **100** | 50×10×1 = **500** |
| **3 versions** | 1×10×3 = **30** | 10×10×3 = **300** | 50×10×3 = **1.500** |
| **6 versions** | 1×10×6 = **60** | 10×10×6 = **600** | 50×10×6 = **3.000** |

*Cell đậm = chi phí test/contract matrix tương ứng (số version × số endpoint × số client representative).* 6 version × 50 endpoint = 3.000 tổ hợp phải xanh trên CI — đó là lý do **không versioning vô hạn**.

---

## PART 7 – Real-World Engineering

### Tình huống chính — "Đa tiền tệ cho Payment API" (47 client)

Triển khai đúng problem mở đầu:

- **Phase 1 (Tuần 1, non-breaking):** thêm field optional `currency` (default `VND`) bên cạnh `amount` long. Client cũ không gửi → server mặc định VND. Telemetry bắt đầu đếm: `requests_by_version`, `clients_by_last_seen`.
- **Phase 2 (Tuần 2–4):** deploy v2 với `amount` object. Dual-run: v1 vẫn nhận format cũ (map sang domain `amountMinor + currency`). Dashboard traffic split:

| Ngày | v1 traffic | v2 traffic | Client đã migrate |
|---|---|---|---|
| D0 | 100% | 0% | 0/47 |
| D14 | 62% | 38% | 19/47 |
| D30 | 21% | 79% | 35/47 |
| D60 | 4% | 96% | 45/47 (2 partnerBank cần 60 ngày) |
| D90 | 0% | 100% | 47/47 → 410 |

- **Phase 3:** deprecation headers + email 90/30/7 ngày → bật 410 → contract remove.

**Webhook consideration:** webhook payload **cũng là contract** — partnerBank nhận push, họ không kiểm soát timing nhận. Kèm header `X-Webhook-Version: 2` và cho phép merchant cấu hình version nhận (Stripe style). Sunset webhook cũ chậm hơn REST 1 chu kỳ vì partner cần đổi cả consumer nội bộ.

### Tình huồng 2 — Date-based pinned version (Stripe/Shopify, high-traffic SaaS)

Stripe pin version theo **tài khoản merchant**: mỗi account có version `Acme-2024-11-01` cố định, gửi qua header `Stripe-Version`. Mọi thay đổi API **không surprise** merchant nào — merchant tự nâng version qua dashboard khi sẵn sàng.

**Tại sao date-version phù hợp:** marketplace có hàng nghìn merchant với chu kỳ release khác nhau; không thể nào gửi "breaking change" chung cho tất cả. Server phải giữ **N snapshot theo date** — chi phí storage + code path cao nhất, nhưng đổi lấy quan hệ partner (không merchant nào vỡ vì update server).

### Tình huồng 3 — GraphQL side (liên hệ Bài 12)

GraphQL **không cần URL versioning** — schema evolution là đủ, nhưng cần discipline:

- **Add field** → an toàn (client chỉ đọc field mình biết).
- **Remove field / đổi kiểu** → breaking → dùng directive `@deprecated(reason: "use X, sunset 2026-03-01")` thay vì `Deprecation` header.
- GraphQL endpoint vẫn có thể cần version **toàn cục** khi đổi semantics sâu (ví dụ đổi cách tính pagination) → `/graphql` vs `/graphql/v2`.

→ So sánh nhanh: REST versioning negotiate qua **transport** (URL/header), GraphQL versioning nằm trong **schema**. Đây chính là trade-off bạn đã chọn ở Bài 12.

---

## PART 8 – Failure Scenarios

### F1. Silent breakage (phổ biến nhất)

Đổi kiểu field **không đổi tên** → client `JSON.parse` OK, logic sai ở dòng `amount * 100` (Code C). **Phát hiện:** contract testing (Pact / Schemathesis), consumer-driven contracts — assert response shape trước khi deploy.

### F2. Version explosion

6 version sống 3 năm → CI chạy 6 bộ integration test, docs sai lệch, onboarding chậm. **Phát hiện:** metric `requests_by_version`; **alert** khi version cũ còn >2% traffic **sau sunset date**.

### F3. Negotiation mismatch

Client gửi header v2 nhưng body schema v1. Policy: **reject 409** (an toàn) hoặc header thắng + log. Bài học lớn: **proxy/CDN strip header tùy biến** (`X-API-Version` không phải standard) → version trong URL sống sót qua hạ tầng network tốt hơn header tùy biến.

### F4. Cache poisoning

CDN cache response v1 cho URL không version → request v2 nhận JSON cũ. **Fix:** đặt version trong URL, hoặc `Vary: X-API-Version` / `Vary: Accept` bắt buộc trên mọi response.

### F5. Resource exhaustion — dual code path vĩnh viễn

Giữ v1 + v2 "tạm thời" 2 năm → codebase phân mảnh, team A sửa v1 quên v2 → bug production. **Fix:** sunset là **nghĩa vụ bảo trì có owner**, không phải "khi nào rảnh".

### F6. Security — endpoint deprecated chứa lỗ hổng cũ

Endpoint v1 deprecated nhưng vẫn vá lỗi bảo trì — không ai vá → lỗ hổng tồn tại vĩnh viễn. **Sunset phải là nghĩa vụ security**, không chỉ UX.

### F7. Data consistency khi dual-write

2 format lệch nhau (ghi 1 thành công, ghi 2 fail). **Fix:** outbox pattern + reconciliation job (Lab 2) — đếm mismatch, alert > 0.

### F8. Môi trường — partner pin SDK cũ

Partner dùng SDK version cố định, không đọc changelog. **Fix:** sunset communication email 90/30/7 ngày + `Warning` header (`Warning: 299 - "This API version is deprecated"`) + liên hệ trực tiếp (partnerBank = account manager gọi).

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — 6 chiến lược versioning

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **1. URI path** (`/v2/...`) | Dễ thấy, cache tốt nhất (URL = cache key), docs/SDK tự nhiên, sống sót qua proxy | URL phình; code duplicate cao nếu không tách adapter | Medium | Cache tốt nhất | Cao khi N lớn (mỗi version 1 route tree) | Public API, partner ngoài |
| **2. Query param** (`?version=2`) | Dễ thấy, toggle nhanh | Cache khó (query bị CDN bỏ/normalize), proxy có thể strip, mixed với pagination params | Low | Cache kém | Thấp | Internal API nhanh, prototype |
| **3. Custom header** (`X-API-Version`) | URL sạch, negotiation tập trung 1 middleware | Khó test bằng trình duyệt (phải curl), dễ bị infra strip, client quên header | Medium | Trung bình (cần `Vary`) | Thấp | Service-to-service, mesh内部 |
| **4. Media type** (`Accept: vnd.x.v2+json`) | RESTful đúng chuẩn RFC 6838/2046, negotiation theo resource | Tooling kém (mọi tool, docs, curl phải nhớ vendor type), browser address bar không test được, verbose | Medium-High | Trung bình | Trung bình | Hypermedia/REST mature team |
| **5. Date-based pinned** (Stripe `Acme-2024-11-01`) | Không surprise cho từng client; merchant tự nâng cấp khi sẵn sàng | Server giữ N date snapshot — chi phí code path + test matrix **cao nhất** | High | Phải giữ N logic path | **Cao nhất** | SaaS nhiều merchant, marketplace |
| **6. Không versioning + additive-only** (Google AIP-181) | Chi phí thấp nhất, contract luôn 1 | Chỉ sống được khi thay đổi được **kiểm duyệt chặt**; một lần breaking = incident | Low | Tốt nhất | Thấp nhất | Team kiểm soát 100% clients, internal |

### Bảng 2 — Big-bang migration vs Expand-Contract parallel run

| Tiêu chí | Big-bang | Expand-Contract (parallel run) |
|---|---|---|
| **Risk** | Cao — 1 deploy đổi contract cho 47 client cùng lúc | Thấp — từng phase rollback được |
| **Downtime** | Có thể 0 downtime nhưng **client-side downtime** (app crash) | 0 downtime cả 2 phía |
| **Data dual-write cost** | Không có (chỉ đổi 1 lần) | Có — lưu 2 format + reconciliation job |
| **Rollback** | Phản xạ: revert deploy → nhưng data đã ghi format mới thì hỏng | Tắt flag `amountV2Enabled` → <1 phút |
| **Thời gian** | 1 tuần (deploy + fix cháy) | 60–90 ngày nhưng **không incident** |
| **Khi dùng** | Client duy nhất, internal, bạn kiểm soát 100% | 47 client, partner, public API |

### Bảng 3 — Breaking vs Non-breaking checklist (tự test thay đổi của mình)

| Thay đổi bạn định làm | Breaking? |
|---|---|
| Thêm field **optional** vào response | No |
| Thêm field **required** vào request (client cũ không gửi) | **Yes** |
| Đổi kiểu field (`int` → `object`) | **Yes** |
| Đổi tên field | **Yes** |
| Thêm value mới vào enum (client switch exhaustive) | **Yes*** (questionable) |
| Xóa field / endpoint | **Yes** |
| Đổi status code của success (200 → 201) | **Yes** |
| Đổi semantics field cùng tên (`amount` đồng →USD) | **Yes** |
| Thêm endpoint mới | No |
| Thêm optional query param filter | No |
| Đổi default value của param | **Yes*** (questionable) |
| Nới lỏng validation (nhận thêm input) | No |

---

## PART 10 – Hands-on Labs

### Lab 1 (nền, TypeScript) — "Multi-version Payment Router"

**Problem:** Dựng `/api/v1` + `/api/v2` cho payments như Code A, thêm rate-limit per version và `Deprecation` header cho v1.

**Requirements:**

- 1 domain service duy nhất — **cấm copy business logic**.
- v1 response phải giữ nguyên byte-for-byte (contract snapshot test).
- v2 thêm field `currency`.

**Starter code** (3 test đang fail):

```typescript
// starter: express skeleton + PaymentService + 3 failing tests
import { test } from "node:test";
import assert from "node:assert/strict";

test("GET /payments/p_1 v1 trả đúng snapshot", async () => {
  const r = await fetch("http://localhost:3000/payments/p_1", {
    headers: { "X-API-Version": "1" },
  });
  const body = await r.json();
  assert.deepEqual(body, { id: "p_1", amount: 150000, created_at: expect.any(String) });
});

test("GET không version → 400 problem+json (RFC 9457)", async () => {
  const r = await fetch("http://localhost:3000/payments/p_1");
  assert.equal(r.status, 400);
  assert.match(r.headers.get("content-type") ?? "", /problem\+json/);
});

test("v1 có header Deprecation", async () => {
  const r = await fetch("http://localhost:3000/payments/p_1", {
    headers: { "X-API-Version": "1" },
  });
  assert.equal(r.headers.get("deprecation"), "true");
});
```

**Tasks:** (1) hoàn thiện negotiation middleware; (2) viết serializer v1/v2; (3) snapshot test.

**Test cases:** v1 → 200 snapshot; v2 → 200 có `currency`; missing version → 400 problem+json; invalid version (`X-API-Version: 9`) → 404.

**Hints:** dùng `Object.freeze` trên response template để bắt regression; rate-limit map `{v1: 100/min, v2: 300/min}`.

**Acceptance criteria:** 100% test pass, business logic chỉ có 1 bản, curl 2 version đúng output.

**Extension:** thêm media-type negotiation (`Accept: application/vnd.acme.payment.v2+json`) như nhánh fallback.

---

### Lab 2 (gần production, Java 17) — "Expand-Contract Migration cho đổi kiểu amount"

**Problem:** Migrate `amount: long` → `amount: {value, currency}` với dual-read/dual-write, không downtime, rollback được.

**Requirements:**

- **Phase 1:** API accept cả 2 format (input adapter); dual-write DB (cột cũ `amount_minor` + JSONB `{value, currency}`); reconciliation job đếm lệch.
- **Phase 2:** flag `amountV2Enabled` per tenant.
- **Phase 3:** sunset v1 (`Deprecation`/`Sunset` headers + 410 sau date).

**Starter:** Spring Boot với `PaymentCommand`, `PaymentRepository` (JDBC), `MigrationFlag` feature flag, `ReconciliationJob` skeleton.

**Tasks:** viết `V1InputAdapter`, `V2InputAdapter`, dual-write trong service, script so sánh 2 bản ghi, contract test 2 version.

**Expected behavior:** log dual-write; reconciliation in ra `"0 mismatches"` sau 1000 request test.

**Test cases:**

| Case | Input | Expected |
|---|---|---|
| input v1 | `{amount: 150000}` | 201, ghi cả 2 format |
| input v2 | `{amount:{value:"1500.00",currency:"USD"}}` | 201, ghi cả 2 format |
| mixed | client gửi cả 2 field | **409 conflict** |
| rollback | flag tắt | chỉ ghi v1 format |

**Acceptance criteria:** không request nào fail trong suốt migration; rollback < 1 phút (tắt flag).

**Extension:** thêm metrics `payment_dualwrite_lag` (offset giữa 2 bản ghi).

---

### Lab 3 (deprecation tooling, TypeScript) — "Sunset Dashboard & Enforcement"

**Problem:** Biến telemetry version thành quyết định deprecation.

**Requirements:**

- Middleware log `requests_by_version` vào in-memory store.
- Endpoint `GET /admin/version-stats`.
- Enforcement middleware trả `Sunset` header và bật **410** theo config date.
- Script "deprecation notice" in ra danh sách client IP/user-agent cần liên hệ.

**Test cases:** trước sunset → 200 + `Deprecation` header; sau sunset → 410 + `Link: rel="successor-version"`.

**Acceptance criteria:** có thể mô phỏng **full timeline 90 ngày bằng override clock** (inject `now()` function thay vì `Date.now()`).

**Extension:** xuất CSV client list (`client_id, last_seen, request_count`).

---

## PART 11 – Staff Engineer Perspective

**Senior tập trung:** *đúng contract cho thay đổi hiện tại* — phân loại breaking/non-breaking chính xác, viết contract test, thêm field an toàn. Đây là kỹ năng lập trình viên vững.

**Staff đi sâu hơn — hệ thống version qua thời gian:**

- Chi phí **N-version**: test matrix, docs, SDK, cognitive load on-call — mỗi version là nợ phải trả lãi.
- Chọn chiến lược **theo hình dạng clients**: bên trong kiểm soát được → header/additive-only; partner bên ngoài → URL versioning.
- Thiết kế telemetry để **biết** khi nào cắt version — không telemetry = quyết định bằng cảm tính.
- Điều phối **cross-team**: 3 team share 1 API → migration plan phải có owner, milestone, rollback. Đây là work kỹ thuật nhưngdeliverable là sự đồng thuận.
- Cân nhắc bán **sunset như một product feature**: dashboard version-usage cho merchant thấy "bạn còn 30 ngày".

**Principal quan tâm chiến lược:**

- API versioning là **chính sách tổ chức**, không chỉ kỹ thuật: khi nào đầu tư date-based versioning kiểu Stripe (cost cao nhưng giữ quan hệ partner), khi nào ép additive-only để không cần versioning.
- **Standardization:** 1 RFC nội bộ về versioning cho toàn công ty, thay vì mỗi team tự chọn (5 strategies × 20 team = hỗn loạn).
- **Ảnh hưởng đa-team:** quyết định "chỉ 2 version sống" gây áp lực lên team có client chậm upgrade → cần escalation path rõ (ai quyết định exception?).
- **Trade-off tổ chức:** gánh nặng sunset chuyển sang đội support/partnership chứ không chỉ engineering — email 90/30/7 ngày là công việc thật, cần người thật.
- **Long-term:** tránh "versioning như nợ kỹ thuật" — mỗi version là nợ phải trả lãi (maintenance hàng tuần). Additive-first (AIP-181) là cách giảm nợ gốc.

---

## PART 12 – Knowledge Assessment

> **Không hiện đáp án** — tự trả lời rồi mới đối chiếu với PART 4–9.

### A. Câu hiểu biết (5)

1. Phân biệt breaking vs non-breaking; cho ví dụ: enum thêm value mới — breaking với client nào, không breaking với client nào?
2. Vì sao versioning trong URL sống sót qua CDN/proxy tốt hơn header tùy biến như `X-API-Version`?
3. Mô tả 4 phase của expand-contract và vai trò của từng phase.
4. Header `Deprecation`, `Sunset`, `Link rel="successor-version"` dùng để làm gì, khác nhau thế nào?
5. Tại sao "1 domain service nhiều serializer" là bắt buộc thay vì copy code theo version?

### B. Phân tích tình huống (3)

1. Client gửi `X-API-Version: 2` nhưng body theo schema v1. Bạn chọn policy nào (reject 409 / header thắng / silent fix)? Vì sao?
2. Sau sunset date, 2% traffic vẫn gọi v1 từ IP của partner ngân hàng. Hành động tiếp theo của bạn (kỹ thuật + giao tiếp)?
3. CDN trả JSON v1 cached cho request v2. Root cause là gì? Đưa ra 2 cách fix.

### C. Thiết kế hệ thống (2)

1. Thiết kế versioning + deprecation cho **Payment API đa tiền tệ phục vụ 47 client** — kèm timeline, telemetry cần thu thập, rollback plan, webhook consideration.
2. Thiết kế scheme **date-based pinned version** cho marketplace nhiều merchant; giải quyết bài toán lưu N snapshot (storage, code path, test strategy).

### D. Bài tổng hợp (1)

So sánh chọn chiến lược versioning cho 3 API cùng công ty: **internal admin API**, **mobile B2C API**, **public partner API**. Lập quyết định kiến trúc kèm lý do + tiêu chí đo (metric nào chứng minh quyết định đúng?).

---

## PART 13 – Flashcards

**Q1. Breaking change là gì?**
A: Thay đổi khiến client hiện tại không đọc/ghi/gọi đúng nữa. 3 ví dụ: (a) đổi kiểu field `int`→`object`; (b) đổi required-ness (optional→required); (c) đổi semantics enum (thêm value mà client switch exhaustive sẽ throw).

**Q2. Sơ đồ 4 phase expand-contract?**
A: **Expand** (schema/code nhận cả 2 format) → **Dual-write/migrate** (ghi 2 format + reconciliation) → **Switch read** (đọc format mới sau flag) → **Contract** (xóa code/format cũ khi traffic ≈ 0%).

**Q3. Header `Sunset` khác `Deprecation` thế nào?**
A: `Deprecation: true` = **cảnh báo sớm** (version sẽ bị gỡ, còn đang chạy 200); `Sunset: <HTTP-date>` = **thời điểm chính xác** bắt đầu trả 410 Gone. RFC 8594.

**Q4. Tại sao media-type versioning tooling kém?**
A: Mọi tool, docs, curl đều phải nhớ vendor type `application/vnd.x.v2+json`; browser address bar không test được (chỉ GET mặc định `Accept: text/html`); một số proxy/CDN normalize `Accept`.

**Q5. Khi nào additive field vẫn breaking?**
A: (1) Field trùng tên khác semantics; (2) client strict-validate schema → reject field lạ (additionalProperties: false); (3) enum exhaustive switch của client throw giá trị mới; (4) client cache schema cũ và reject unknown.

**Q6. Vai trò của contract/consumer-driven testing trong versioning?**
A: Pact/Schemathess bắt **silent breakage** (field đổi kiểu, logic sai) **trước khi vào production** — thay vì chờ chargeback tăng.

**Q7. Date-based pinned version (Stripe) trade-off chính?**
A: Không surprise cho client (mỗi merchant pin version riêng, tự nâng khi sẵn sàng) **đổi lấy** chi phí giữ N snapshot server-side — code path, test matrix, docs theo ngày.

**Q8. Làm sao đo "đến lúc cắt version"?**
A: Metric **traffic % theo version** + **% client đã migrate** (từ telemetry header/URL); ngưỡng nguy hiểm kiểu "<0.1% traffic còn 7 ngày liên tục" → escalate liên hệ trực tiếp thay vì tự nhiên cắt.

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Contract evolution**: version là identifier của contract, không phải codebase; distributed systems không đồng bộ deploy được.
- **Breaking/non-breaking taxonomy**: additive-safe / questionable / breaking.
- **5 negotiation mechanisms**: URI path, query param, custom header, media type, date-based pinned (+ lựa chọn "không versioning" với additive-only discipline).
- **Adapter-per-version + shared domain**: N presenter, 1 business logic.
- **Expand-contract parallel run**: 4 phase, dual-write + reconciliation.
- **Deprecation lifecycle**: Active → Deprecated → Sunset → Removed, điều khiển bằng telemetry.
- **N-version cost**: test matrix O(version × endpoint), chi phí tổ chức.

### Takeaways

1. Versioning là **biện pháp cuối cùng** cho breaking change — hãy tối đa hóa **additive-first** (Google AIP-181).
2. **Version sống = nợ phải đo lường và trả** — mỗi version là lãi phải trả hàng tuần (test, docs, support).
3. URL/header/media-type chỉ là **công cụ**; còn **chính sách sunset** (timeline, telemetry, giao tiếp partner) mới là điều khiến migration thành công. Chiến lược sai có thể vá; chính sách deprecation thiếu là incident.

### Checklist tự đánh giá

- [ ] Phân loại được **10/10** thay đổi trong Bảng 3 là breaking hay không (kể cả 2 case questionable).
- [ ] Chạy được **Lab 1 & 2** end-to-end: curl 2 version đúng output, reconciliation `0 mismatches`.
- [ ] Vẽ được **timeline sunset 90 ngày** cho tình huống payment (M0→M6) mà không nhìn bài.
- [ ] Trả lời được **11 câu assessment** không cần tra cứu.
- [ ] Nêu được **2 lý do chọn/không chọn date-based versioning** cho hệ thống của mình.

### Liên hệ bài trước / bài sau

- **Bài 12 (GraphQL vs REST):** bạn đã chọn kiến trúc giao tiếp — bài này giải quyết bài toán tiếp theo mà cả hai hướng đều gặp: *contract thay đổi giữa 2 nhịp deploy*. REST negotiate version qua transport, GraphQL qua schema (`@deprecated`) — hiểu cả hai để chọn đúng khi gặp lại trade-off.
- **Bài 14 (Relational Database Design and Normalization):** expand-contract ở API chỉ thành công khi **DB schema cũng expand cùng lúc** (cột mới, dual-write) — bài 14 đi sâu vào migration data layer: ALTER TABLE an toàn, backfill, contract schema. Hai bài tạo thành 1 quy trình migration end-to-end.

### Nguồn tham khảo (official)

- RFC 8594 — *Sunsetting with HTTP*
- RFC 9457 / 7807 — *Problem Details for HTTP APIs* (`application/problem+json`)
- RFC 6838 / 2046 — *Media type suffixes & identification*
- RFC 7396 (JSON Merge Patch) / 6902 (JSON Patch)
- Google API design guide — **AIP-181** (versioning), **AIP-182** (deprecation)
- Stripe API versioning docs & changelog; Shopify / Slack / Heroku API deprecation policies; Microsoft Graph versioning guidance
- Martin Fowler — *Parallel Change* (expand-contract)
