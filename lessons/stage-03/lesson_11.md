# Lesson 11 — RESTful API Design Principles and Best Practices: Thiết kế API chuẩn Production

> **Stage 03 | API Design | Bài 11**
> Bài trước: `stage-02/lesson_10.html` — TypeScript Decorators and Metadata Reflection (dùng decorators để annotate routes/validation)
> Bài sau: `stage-03/lesson_12.html` — GraphQL vs REST: Architecture Trade-offs
> Ngôn ngữ code: **TypeScript (Node.js/Express)**, bản song song **Java 17 (Spring Boot)**

---

## PART 1 – Learning Objectives

**Tên bài:** "RESTful API Design Principles and Best Practices — Thiết kế API chuẩn production từ resource modeling đến caching, versioning, idempotency"

**Module:** API Design (Stage 3 – API Design)

**Objectives** — sau bài này bạn có thể:

1. Hiểu bản chất REST (Roy Fielding, 2000) là **architectural style với 6 constraints**, không phải "HTTP + JSON".
2. Model resource + URI naming convention chuẩn (collection/document/sub-resource, plural nouns, no verbs).
3. Sử dụng đúng HTTP semantics: method (GET/POST/PUT/PATCH/DELETE), safe/idempotent/cacheable, status codes theo category.
4. Áp dụng HATEOAS có cân nhắc (khi nào worth overhead).
5. Thiết kế versioning, pagination (offset vs cursor), filtering, sorting, field selection.
6. Chuẩn hóa error response (RFC 9457 Problem Details) và idempotency cho payment-like APIs.
7. Implement caching (ETag/If-None-Match, Cache-Control), rate limiting (headers + algorithms), security best practices.
8. Document API bằng OpenAPI 3.0 (spec, Swagger UI, contract testing, mock server).

**Prerequisites:**

- HTTP protocol fundamentals: methods, headers, status codes, caching headers.
- TypeScript/Node.js (Express) hoặc Java 17 (Spring Boot) cơ bản — **liên hệ bài 10**: decorators/metadata reflection để annotate route & validation.
- JSON, async/await, middleware concept.
- Hiểu basic web architecture: client-server, reverse proxy/CDN.

**Estimated time:** 90–120 phút (đọc + chạy lab).

**Liên hệ bài trước/sau:** Bài trước (stage-02/lesson_10) xây dựng decorators cho metadata → bài này áp dụng vào route registration & validation. Bài sau (stage-03/lesson_12) so sánh GraphQL vs REST → cần hiểu REST trước để đánh giá trade-offs một cách trung thực, không phải "GraphQL hiện đại hơn REST" một cách cảm tính.

---

## PART 2 – Problem First

### Tình huống production

Một fintech company có ~50 microservices. Mỗi team tự thiết kế API một kiểu:

- Team A: `POST /getUsers`
- Team B: `GET /fetch_all_users`
- Team C: `PUT /update-user/{id}`

Frontend phải maintain **3 format lỗi khác nhau**; developer mới mất 2 tuần chỉ để học conventions của từng team.

**Một incident thực tế (đáng giá tiền):** payment API không đảm bảo idempotency → network timeout xảy ra giữa chừng, client tự retry, server đã ghi transaction nhưng response mất trên đường về → **customer bị charge 2 lần**. Support refund thủ công, mất niềm tin, báo chí gọi là "double-charge bug".

### Câu hỏi mở (Socratic)

- Tại sao **"HTTP + JSON" không tự động là REST**?
- Tại sao **POST retry gây double-charge** còn **PUT retry thì không**?
- Làm sao để 50 team thiết kế API nhất quán mà không bottleneck bằng một central review board?
- Khi client hardcode URL thì **breaking change cost** là bao nhiêu?

**Kết quả học được:** bạn sẽ tự nêu ra được câu trả lời bằng cách học 6 REST constraints + resource model + HTTP semantics, rồi build một Order/Payment API hoàn chỉnh chạy được ở PART 3.

---

## PART 3 – Runnable Code First

### Demo: E-commerce Order & Payment API hoàn chỉnh (TypeScript + Express)

**Cách chạy:**

```bash
mkdir rest-demo && cd rest-demo
npm init -y
npm i express@4 ioredis zod
npm i -D typescript @types/express@4 @types/node
npx tsc --init --target ES2022 --module commonjs --strict --outDir dist
# viết các file bên dưới vào src/
npx tsc
node dist/server.js
```

#### File `src/errors.ts` — RFC 9457 Problem Details

```typescript
// src/errors.ts
import { Response } from "express";

export type ProblemDetail = {
  type: string;          // URI machine-readable, vd "https://api.shop/problems/validation-error"
  title: string;         // summary cố định, KHÔNG đổi theo instance
  status: number;
  detail?: string;       // explanation cụ thể cho request này
  instance?: string;     // request path
  request_id?: string;
  errors?: Array<{ field: string; message: string }>;  // validation details
};

export function sendProblem(
  res: Response,
  status: number,
  type: string,
  title: string,
  detail?: string,
  errors?: ProblemDetail["errors"],
  requestId?: string
): void {
  const body: ProblemDetail = {
    type: `https://api.shop/problems/${type}`,
    title,
    status,
    detail,
    instance: res.req.originalUrl,
    request_id: requestId,
    errors,
  };
  res.status(status).type("application/problem+json").json(body);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public type: string,
    public title: string,
    public detail?: string,
    public errors?: ProblemDetail["errors"]
  ) {
    super(title);
  }
}
```

**Giải thích từng bước:** `type` là URI để client map sang handling code (theo RFC 9457); `title` cố định để monitor đếm theo category; `detail` mô tả từng instance; `request_id` để correlate với log/distributed tracing (liên hệ W3C traceparent). Content-Type `application/problem+json` báo cho client biết format lỗi, tách biệt với body thành công.

#### File `src/middleware/idempotency.ts` — Idempotency-Key + Redis

```typescript
// src/middleware/idempotency.ts
import { Request, Response, NextFunction } from "express";
import Redis from "ioredis";

const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");

const KEY_TTL_SECONDS = 24 * 60 * 60; // 24h

export async function idempotency(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const key = req.header("Idempotency-Key");
  if (!key) {
    res.status(400).type("application/problem+json").json({
      type: "https://api.shop/problems/missing-idempotency-key",
      title: "Idempotency-Key header is required",
      status: 400,
      detail: "POST /payments requires an Idempotency-Key header.",
      instance: req.originalUrl,
    });
    return;
  }

  const scopedKey = `idem:${req.method}:${req.path}:${key}`;

  // SETNX atomic: chỉ 1 process được "claim" key này
  const claimed = await redis.set(scopedKey, "IN_PROGRESS", "EX", KEY_TTL_SECONDS, "NX");

  if (claimed === null) {
    // Key đã tồn tại → replay response đã lưu, KHÔNG chạy handler lần nữa
    const stored = await redis.get(scopedKey);
    if (stored === "IN_PROGRESS") {
      // request trước vẫn đang xử lý → client retry quá sớm
      res.status(409).type("application/problem+json").json({
        type: "https://api.shop/problems/idempotency-in-progress",
        title: "Request with this Idempotency-Key is still in progress",
        status: 409,
        instance: req.originalUrl,
      });
      return;
    }
    if (stored === null) {
      // key hết hạn giữa claim và GET → coi như chưa có, cho retry claim lại
      res.status(409).type("application/problem+json").json({
        type: "https://api.shop/problems/idempotency-key-expired",
        title: "Idempotency-Key expired, please retry",
        status: 409,
        instance: req.originalUrl,
      });
      return;
    }
    const parsed = JSON.parse(stored); // { status, body }
    res.status(parsed.status)
       .header("Idempotency-Replayed", "true")
       .json(parsed.body);
    return;
  }

  // Claim thành công → chạy handler, bắt response để lưu
  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      // fire-and-forget: lưu response để replay
      void redis.set(scopedKey, JSON.stringify({ status: res.statusCode, body }), "EX", KEY_TTL_SECONDS);
    } else {
      // lỗi → xóa key để client có thể retry với cùng key
      void redis.del(scopedKey);
    }
    return originalJson(body);
  };

  next();
}
```

**Giải thích từng bước:** `SET NX EX` là **atomic check-and-store** — hai request đồng thời cùng key thì đúng một cái claim được, cái kia đi nhánh replay. `IN_PROGRESS` marker phân biệt "đang xử lý" với "đã xóa key do lỗi". Response lỗi **không lưu** (xóa key) vì retry hợp lý; response 2xx lưu nguyên vẹn status + body để replay.

#### File `src/middleware/cache.ts` — ETag conditional GET

```typescript
// src/middleware/cache.ts
import { Request, Response, NextFunction } from "express";
import { createHash } from "crypto";

export function etag(req: Request, res: Response, next: NextFunction): void {
  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (req.method === "GET" && res.statusCode === 200) {
      const hash = createHash("sha1").update(JSON.stringify(body)).digest("hex");
      const etag = `"${hash}"`;
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, max-age=60, stale-while-revalidate=300");

      if (req.header("If-None-Match") === etag) {
        res.status(304).end();  // không đổi → 304, không body
        return res;
      }
    }
    return originalJson(body);
  };
  next();
}
```

**Giải thích:** ETag sinh từ nội dung body → client gửi lại `If-None-Match` ở request sau; nếu hash khớp, server trả **304 Not Modified** (rỗng) → tiết kiệm bandwidth. `stale-while-revalidate` cho phép client dùng bản cũ trong lúc revalidate — chống cache stampede một phần.

#### File `src/hateoas.ts` — links theo state machine

```typescript
// src/hateoas.ts
export type OrderLinks = Record<string, { href: string; method: string }>;

export function buildOrderLinks(order: { id: string; status: string }): OrderLinks {
  const base = `/api/orders/${order.id}`;
  const links: OrderLinks = {
    self: { href: base, method: "GET" },
    items: { href: `${base}/items`, method: "GET" },
  };
  switch (order.status) {
    case "created":
      links.pay = { href: `${base}/pay`, method: "POST" };
      links.cancel = { href: `${base}/cancel`, method: "POST" };
      break;
    case "paid":
      links.ship = { href: `${base}/ship`, method: "POST" };
      links.refund = { href: `${base}/refund`, method: "POST" };
      links.cancel = { href: `${base}/cancel`, method: "POST" };
      break;
    case "shipped":
      links.deliver = { href: `${base}/deliver`, method: "POST" };
      links.track = { href: `${base}/tracking`, method: "GET" };
      break;
    case "delivered":
      links.review = { href: `${base}/reviews`, method: "POST" };
      break;
    case "cancelled":
      break; // terminal — không affordance nào
  }
  return links;
}
```

**Giải thích:** response chứa **affordances** (hành động hợp lệ tại state hiện tại) → client không hardcode "POST /pay cho mọi order". Order `cancelled` không có link nào → client tự biết không thể pay/cancel lại.

#### File `src/routes/orders.ts` — resource routes đầy đủ

```typescript
// src/routes/orders.ts
import { Router, Request, Response } from "express";
import { z } from "zod";
import { ApiError, sendProblem } from "../errors";
import { idempotency } from "../middleware/idempotency";
import { buildOrderLinks } from "../hateoas";

export const ordersRouter = Router();

type Order = {
  id: string;
  status: "created" | "paid" | "shipped" | "delivered" | "cancelled";
  total: number;
  customer_id: string;
  created_at: string;
};

const orders = new Map<string, Order>();
let seq = 0;

const CreateOrderSchema = z.object({
  customer_id: z.string().min(1),
  total: z.number().positive().max(1_000_000_000),
});

// GET /api/orders — list + filter + cursor pagination
ordersRouter.get("/", (req: Request, res: Response) => {
  const { status, sort = "-created_at", cursor, limit = "20" } = req.query as Record<string, string>;
  let list = [...orders.values()];
  if (status) list = list.filter(o => o.status === status);

  // sort: prefix "-" = desc
  const desc = sort.startsWith("-");
  const field = desc ? sort.slice(1) : sort;
  list.sort((a, b) => {
    const av = (a as never)[field as never], bv = (b as never)[field as never];
    return (av < bv ? -1 : av > bv ? 1 : 0) * (desc ? -1 : 1);
  });

  // cursor pagination: token opaque = id của item cuối
  const afterIdx = cursor ? list.findIndex(o => o.id === cursor) : -1;
  const page = list.slice(afterIdx + 1, afterIdx + 1 + Number(limit));

  res.json({
    data: page.map(o => ({ ...o, links: buildOrderLinks(o) })),
    page: {
      next_cursor: page.length === Number(limit) ? page[page.length - 1].id : null,
      has_more: page.length === Number(limit),
    },
  });
});

// GET /api/orders/:id
ordersRouter.get("/:id", (req: Request, res: Response) => {
  const order = orders.get(req.params.id);
  if (!order) {
    sendProblem(res, 404, "order-not-found", "Order Not Found",
      `No order with id ${req.params.id}`, undefined, req.header("X-Request-Id"));
    return;
  }
  res.json({ ...order, links: buildOrderLinks(order) });
});

// POST /api/orders — tạo resource → 201 + Location
ordersRouter.post("/", idempotency, (req: Request, res: Response) => {
  const parsed = CreateOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    sendProblem(res, 422, "validation-error", "Validation Failed",
      "Request body failed validation.",
      parsed.error.issues.map(i => ({ field: i.path.join("."), message: i.message })),
      req.header("X-Request-Id"));
    return;
  }
  const id = `ord_${++seq}`;
  const order: Order = {
    id,
    status: "created",
    total: parsed.data.total,
    customer_id: parsed.data.customer_id,
    created_at: new Date().toISOString(),
  };
  orders.set(id, order);
  res.location(`/api/orders/${id}`)
     .status(201)
     .json({ ...order, links: buildOrderLinks(order) });
});

// PUT /api/orders/:id — full replace, idempotent
ordersRouter.put("/:id", (req: Request, res: Response) => {
  const order = orders.get(req.params.id);
  if (!order) return sendProblem(res, 404, "order-not-found", "Order Not Found",
    `No order with id ${req.params.id}`);
  const parsed = CreateOrderSchema.safeParse(req.body);
  if (!parsed.success) return sendProblem(res, 422, "validation-error", "Validation Failed",
    "Request body failed validation.",
    parsed.error.issues.map(i => ({ field: i.path.join("."), message: i.message })));
  // full replace: mọi field mutable được ghi đè
  order.customer_id = parsed.data.customer_id;
  order.total = parsed.data.total;
  res.json({ ...order, links: buildOrderLinks(order) });
});

// PATCH /api/orders/:id — partial update
ordersRouter.patch("/:id", (req: Request, res: Response) => {
  const order = orders.get(req.params.id);
  if (!order) return sendProblem(res, 404, "order-not-found", "Order Not Found",
    `No order with id ${req.params.id}`);
  const PatchSchema = z.object({
    customer_id: z.string().min(1).optional(),
    total: z.number().positive().optional(),
  }).strict();  // reject field lạ → chống mass assignment
  const parsed = PatchSchema.safeParse(req.body);
  if (!parsed.success) return sendProblem(res, 422, "validation-error", "Validation Failed",
    "Request body failed validation.",
    parsed.error.issues.map(i => ({ field: i.path.join("."), message: i.message })));
  Object.assign(order, parsed.data);
  res.json({ ...order, links: buildOrderLinks(order) });
});

// DELETE /api/orders/:id — 204 No Content
ordersRouter.delete("/:id", (req: Request, res: Response) => {
  const order = orders.get(req.params.id);
  if (!order) return sendProblem(res, 404, "order-not-found", "Order Not Found",
    `No order with id ${req.params.id}`);
  if (order.status === "shipped" || order.status === "delivered") {
    return sendProblem(res, 409, "order-not-cancellable",
      "Order Cannot Be Deleted",
      `Order in status '${order.status}' cannot be deleted.`);
  }
  orders.delete(req.params.id);
  res.status(204).end();
});

// POST /api/orders/:id/cancel — state transition → 409 nếu sai state
ordersRouter.post("/:id/cancel", (req: Request, res: Response) => {
  const order = orders.get(req.params.id);
  if (!order) return sendProblem(res, 404, "order-not-found", "Order Not Found",
    `No order with id ${req.params.id}`);
  if (order.status !== "created" && order.status !== "paid") {
    return sendProblem(res, 409, "invalid-state-transition", "Conflict",
      `Cannot cancel order in status '${order.status}'.`);
  }
  order.status = "cancelled";
  res.json({ ...order, links: buildOrderLinks(order) });
});

// GET /api/orders/:id/items — sub-resource
ordersRouter.get("/:id/items", (req: Request, res: Response) => {
  const order = orders.get(req.params.id);
  if (!order) return sendProblem(res, 404, "order-not-found", "Order Not Found",
    `No order with id ${req.params.id}`);
  res.json({
    data: [
      { order_id: order.id, sku: "SKU-001", qty: 2, price: 199000 },
    ],
  });
});
```

#### File `src/server.ts` — middleware chain

```typescript
// src/server.ts
import express, { NextFunction, Request, Response } from "express";
import { randomUUID } from "crypto";
import { ordersRouter } from "./routes/orders";
import { etag } from "./middleware/cache";

const app = express();
app.use(express.json());

// 1) requestId → correlation
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Request-Id", req.header("X-Request-Id") ?? randomUUID());
  next();
});

// 2) rate limit (demo: fixed window in-memory)
const windowStart = new Map<string, { count: number; start: number }>();
const LIMIT = 100, WINDOW_MS = 60_000;
app.use((req: Request, res: Response, next: NextFunction) => {
  const bucketKey = req.ip ?? "unknown";
  const now = Date.now();
  const rec = windowStart.get(bucketKey);
  const resetSec = Math.ceil((rec ? rec.start + WINDOW_MS : now + WINDOW_MS) / 1000);
  if (!rec || now - rec.start > WINDOW_MS) {
    windowStart.set(bucketKey, { count: 1, start: now });
    res.setHeader("X-RateLimit-Limit", String(LIMIT));
    res.setHeader("X-RateLimit-Remaining", String(LIMIT - 1));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil((now + WINDOW_MS) / 1000)));
    return next();
  }
  rec.count++;
  res.setHeader("X-RateLimit-Limit", String(LIMIT));
  res.setHeader("X-RateLimit-Remaining", String(Math.max(0, LIMIT - rec.count)));
  res.setHeader("X-RateLimit-Reset", String(resetSec));
  if (rec.count > LIMIT) {
    const retryAfter = Math.ceil((rec.start + WINDOW_MS - now) / 1000);
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).type("application/problem+json").json({
      type: "https://api.shop/problems/rate-limit-exceeded",
      title: "Too Many Requests",
      status: 429,
      detail: `Rate limit ${LIMIT}/min exceeded. Retry after ${retryAfter}s.`,
      instance: req.originalUrl,
    });
  }
  next();
});

// 3) etag cache
app.use(etag);

// 4) routes
app.use("/api/orders", ordersRouter);

// 5) error handler tập trung — không leak stack trace
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error(`[${res.getHeader("X-Request-Id")}]`, err);  // log server-side
  res.status(500).type("application/problem+json").json({
    type: "https://api.shop/problems/internal-error",
    title: "Internal Server Error",
    status: 500,
    detail: "An unexpected error occurred.",   // KHÔNG chứa err.message/stack
    instance: req.originalUrl,
    request_id: res.getHeader("X-Request-Id"),
  });
});

app.listen(3000, () => console.log("API on http://localhost:3000"));
```

**Middleware chain giải thích:** `requestId → rate-limit → etag → routes → error handler`. Thứ tự quan trọng: requestId trước tiên (mọi log sau có correlation); rate-limit trước routes (chặn sớm); error handler cuối cùng (catch mọi lỗi throw).

### Cách chạy & kiểm tra (curl)

```bash
# 1) Tạo order → 201 + Location
curl -i -X POST http://localhost:3000/api/orders \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: key-abc-123" \
  -d '{"customer_id":"cus_1","total":398000}'
# Expected: HTTP/1.1 201 Created, header: Location: /api/orders/ord_1

# 2) Retry CÙNG key → replay, KHÔNG tạo order mới
curl -i -X POST http://localhost:3000/api/orders \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: key-abc-123" \
  -d '{"customer_id":"cus_1","total":398000}'
# Expected: 201 (hoặc 200 replay), header: Idempotency-Replayed: true, id vẫn ord_1

# 3) GET với ETag → 304
ETAG=$(curl -sD - -o /dev/null http://localhost:3000/api/orders/ord_1 | grep -i etag | cut -d' ' -f2 | tr -d '\r')
curl -i http://localhost:3000/api/orders/ord_1 -H "If-None-Match: $ETAG"
# Expected: HTTP/1.1 304 Not Modified (rỗng body)

# 4) Cancel sai state → 409
curl -i -X POST http://localhost:3000/api/orders/ord_1/cancel   # created → cancelled OK
curl -i -X POST http://localhost:3000/api/orders/ord_1/cancel   # cancelled → 409 Conflict

# 5) Validation fail → 422 + problem+json
curl -i -X POST http://localhost:3000/api/orders \
  -H "Content-Type: application/json" -H "Idempotency-Key: k2" \
  -d '{"customer_id":"","total":-5}'
# Expected: 422, Content-Type: application/problem+json, errors[] 2 phần tử

# 6) Thiếu Idempotency-Key → 400
curl -i -X POST http://localhost:3000/api/orders \
  -H "Content-Type: application/json" -d '{"customer_id":"c","total":1000}'
# Expected: 400 missing-idempotency-key

# 7) Rate limit: chạy 101 lần → lần 101: 429 + Retry-After
for i in $(seq 1 101); do curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/orders; done | tail -1
# Expected: 429
```

### Bản song song Java 17 / Spring annotations (kết nối bài 10 — decorators)

```java
// OrderController.java — annotation chính là decorator + metadata reflection (bài 10)
@RestController
@RequestMapping("/api/orders")
@Validated
public class OrderController {

    @GetMapping                       // GET safe + idempotent + cacheable
    public ResponseEntity<Page<Order>> list(
            @RequestParam(required = false) String status,
            @RequestParam(defaultValue = "20") int limit,
            @RequestParam(required = false) String cursor) {
        return ResponseEntity.ok(orderService.list(status, limit, cursor));
    }

    @GetMapping("/{id}")
    public ResponseEntity<OrderDto> get(@PathVariable String id) {
        return ResponseEntity.ok(orderService.getWithLinks(id));  // ETag filter tự sinh
    }

    @PostMapping                      // POST: cần Idempotency-Key
    @ResponseStatus(HttpStatus.CREATED)   // 201 + Location (header tự set)
    public ResponseEntity<OrderDto> create(
            @Valid @RequestBody CreateOrderRequest req,
            @RequestHeader("Idempotency-Key") String idemKey) {
        OrderDto dto = orderService.create(req, idemKey);
        return ResponseEntity.created(URI.create("/api/orders/" + dto.id())).body(dto);
    }

    @PutMapping("/{id}")              // full replace, idempotent
    public OrderDto replace(@PathVariable String id,
                            @Valid @RequestBody CreateOrderRequest req) {
        return orderService.replace(id, req);
    }

    @PatchMapping("/{id}")            // partial update
    public OrderDto patch(@PathVariable String id,
                          @RequestBody Map<String, Object> patch) {  // allowlist bên trong
        return orderService.patch(id, patch);
    }

    @DeleteMapping("/{id}")           // 204, idempotent
    public ResponseEntity<Void> delete(@PathVariable String id) {
        orderService.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/cancel")      // state transition → 409 nếu sai state
    public OrderDto cancel(@PathVariable String id) {
        return orderService.cancel(id);  // ném InvalidStateTransitionException → 409
    }
}
```

**Giải thích:** `@RestController`, `@GetMapping` chính là **decorator + reflect metadata** như bạn đã làm ở bài 10 — framework đọc annotation khi startup, đăng ký route. Spring Boot mặc định trả `400` cho `@Valid` fail, nhưng theo RFC 9457 nên custom `ProblemDetail` handler trả `422` (validation semantic) với body `application/problem+json`.

---

## PART 4 – First Principles Explanation

### Bản chất: REST là gì?

**REST (REpresentational State Transfer)** do Roy Fielding định nghĩa trong PhD dissertation năm 2000 (*"Architectural Styles and the Design of Network-based Software Architectures"*). REST là **architectural style** — một tập hợp constraints mô tả cách các thành phần giao tiếp qua mạng. **RESTful** = system nào tuân thủ các constraints đó.

Quan trọng: **REST không phải protocol, không phải JSON, không phải "HTTP với CRUD"**. HTTP chỉ là *one* mapping phổ biến của REST. Một hệ thống dùng HTTP + JSON nhưng vi phạm stateless/caching/uniform interface thì chỉ là "HTTP API", không phải RESTful.

### 6 constraints và vai trò

| # | Constraint | Vai trò với scalability/evolvability |
|---|------------|----------------------------------------|
| 1 | **Client-Server** | Tách biệt quan tâm: UI và BE evolve độc lập, deploy độc lập, replace được client mà không đụng server |
| 2 | **Stateless** | Mỗi request tự chứa đủ thông tin (auth token, context) → server không giữ session → **horizontal scale** bất kỳ node nào; trade-off: lặp lại dữ liệu (token) mỗi request, tăng bandwidth |
| 3 | **Cacheable** | Response tự khai báo cache/no-cache → giảm latency + load origin; trade-off: risk stale data nếu sai header |
| 4 | **Uniform Interface** (4 sub-constraints) | Xem dưới — đây là "linh hồn" của REST |
| 5 | **Layered system** | Client không biết đang nói chuyện với origin, proxy hay CDN → thêm tầng proxy/CDN/gateway mà không sửa client; tăng scalability + security (TLS termination ở edge) |
| 6 | **Code on Demand** (optional) | Server gửi script cho client → flexibility; **rủi ro security** nên hầu như ít dùng |

**Uniform Interface gồm 4 sub-constraints:**

1. **Identification of resources** — mọi resource có URI duy nhất.
2. **Manipulation through representations** — client thao tác resource thông qua representation (JSON, XML…) của nó tại thời điểm đó.
3. **Self-descriptive messages** — mỗi message mang đủ metadata (method, headers, media type) để server hiểu; không cần session server-side.
4. **HATEOAS** — response chứa affordances (links) để client discover state machine.

### Resource modeling

- **Resource** = thứ có **URI** (logical identity). `/orders/ord_1` là resource; "đơn hàng trong DB" là entity — hai khái niệm liên quan nhưng không trùng.
- **Representation** = JSON/XML của resource **tại 1 thời điểm** (snapshot). Cùng URI, representation đổi theo thời gian.
- **State transfer** = client gửi representation (hoặc tham chiếu) để server cập nhật state — **không** phải server giữ session cho client.

### HTTP semantics (bảng method × thuộc tính)

| Method | Safe | Idempotent | Cacheable | Vai trò | Status thường dùng |
|--------|------|------------|-----------|---------|---------------------|
| GET | ✅ | ✅ | ✅ | Đọc representation | 200, 204, 304, 404 |
| POST | ❌ | ❌ | ❌ (trừ explicit) | Tạo sub-resource, trigger action | 201 + Location, 202, 400, 422 |
| PUT | ❌ | ✅ | ✅ | Full replace | 200, 201, 204, 404, 422 |
| PATCH | ❌ | ✅* | ❌ | Partial update | 200, 204, 422, 409 |
| DELETE | ❌ | ✅ | ❌ | Xóa | 204, 404, 409 |

*PATCH idempotent nếu patch operations của bạn idempotent (JSON Merge Patch với giá trị cuối thường là idempotent; JSON Patch RFC 6902 tùy operation).

**Ví dụ double-charge — tại sao POST retry không an toàn, PUT retry an toàn:**

- `POST /payments {amount: 100000}` — mỗi lần gọi **tạo resource mới**. Timeout → retry → **2 payments**.
- `PUT /orders/ord_1 {status: "paid"}` — mỗi lần gọi **đưa resource về cùng state**. Timeout → retry → state vẫn `paid`, **1 lần**.

Đây là lý do payment endpoint (POST) **bắt buộc** Idempotency-Key, còn PUT/DELETE đã idempotent sẵn.

### Status code categories & nguyên tắc

- **2xx**: `200` OK (đọc/ghi thành công), `201` Created (tạo xong → kèm `Location`), `202` Accepted (đã nhận, xử lý async), `204` No Content (ghi thành công, không body — DELETE).
- **3xx**: `301` Moved (resource đổi vĩnh viễn), `304` Not Modified (conditional GET).
- **4xx** (client lỗi):
  - `400` Bad Request — syntax hỏng, không parse được.
  - `401` Unauthorized — **chưa xác thực** (thiếu/hết token) → gửi lại credential.
  - `403` Forbidden — **đã xác thực nhưng không có quyền** → không gửi lại credential vô ích.
  - `404` Not Found — resource không tồn tại (hoặc không muốn tiết lộ tồn tại).
  - `405` Method Not Allowed — resource tồn tại nhưng method không hỗ trợ (kèm `Allow` header).
  - `409` Conflict — **xung đột với state hiện tại của resource** (cancel order đã shipped).
  - `410` Gone — resource đã bị xóa vĩnh viễn (khác 404: biết chắc không quay lại).
  - `422` Unprocessable Entity — body parse được nhưng **validation/semantic fail** (field sai type, business rule).
  - `429` Too Many Requests — rate limit (kèm `Retry-After`).
- **5xx**: `500` Internal Server Error, `502` Bad Gateway (upstream hỏng), `503` Service Unavailable (overload/maintenance, kèm `Retry-After`), `504` Gateway Timeout.

**409 vs 422:** 409 = dữ liệu hợp lệ nhưng **state của resource** không cho phép thao tác; 422 = **dữ liệu gửi lên** không hợp lệ về semantic.

### HATEOAS

**Hypermedia as the Engine of Application State**: response không chỉ trả data mà trả cả **links** — "bạn có thể làm gì tiếp theo từ đây". Client không hardcode state machine; server điều khiển affordances.

Ví dụ order:
- `status=paid` → links: `ship`, `refund`
- `status=shipped` → links: `deliver`, `track`
- `status=cancelled` → chỉ `self` (terminal)

**Giả định của REST** (nếu không thỏa thì model bị phá): Internet-scale; cache proxies tồn tại; client tôn trọng media types (`application/json`, `application/problem+json`); HTTP semantics được dùng đúng (không `GET` để xóa).

---

## PART 5 – Deep Technical Exploration

### URI design

**Patterns:**

- Collection: `/orders` — danh sách resource cùng loại.
- Document: `/orders/:id` — một resource.
- Sub-collection: `/orders/:id/items` — items thuộc order đó.
- Action/controller: `POST /orders/:id/cancel` — **chỉ dùng khi không model được state transition như một sub-resource**; cảnh báo anti-pattern nếu lạm dụng (`POST /orders/:id/change-status-to-shipped`).

**Conventions:** plural nouns (`/users` không `/user`); lowercase, kebab-case (`/order-items`); tối đa **2 levels** nesting (`/users/:id/orders` OK, `/users/:id/orders/:oid/items/:iid` quá sâu → query param); version segment `/api/v1/`; **query cho filtering, không cho verb** (`/orders?status=pending` chứ không `/getOrders`).

### Versioning strategies

| Chiến lược | Ví dụ | Trade-off |
|------------|-------|-----------|
| URI path | `/v1/users` | Rõ ràng, debug được, cache được; URI đổi → tăng surface area |
| Media type header | `Accept: application/vnd.api.v1+json` | URI sạch, flexible; khó debug (phải inspect header), cache phức tạp (cần `Vary: Accept`) |
| Query param | `/users?version=1` | Dễ thêm; dễ quên, cache key nhân rộng |
| Custom header | `X-API-Version: 1` | Giống media type; không chuẩn hóa bằng Accept |

**Policy:** additive changes (thêm field optional) **không cần version**; breaking change → version mới + `Sunset`/`Deprecation` headers + migration guide (RFC 8594). Stripe dùng **date-based version** pin theo account.

### Pagination, filtering, sorting, field selection

- **Offset**: `?offset=20&limit=10` — dễ hiểu, cho random access; **O(n)** với offset lớn (database phải scan bỏ qua), và **skip/duplicate** khi data insert/delete giữa chừng (row đổi vị trí tương đối).
- **Cursor**: `?cursor=opaque_token&limit=10` — token trỏ đến vị trí ổn định (thường encode `created_at,id` hoặc id); **consistent snapshot-ish, O(1)** với index; **không random access** (không nhảy về trang 7 tùy ý). Cursor phải **opaque** — client không parse, server đổi format tự do.
- **Filtering**: `?status=pending&total_min=100`, operator syntax `?price[gte]=1000`.
- **Sorting**: `?sort=-created_at,name` (prefix `-` = desc).
- **Field selection**: `?fields=id,name,total` — giảm payload (tối ưu mobile/bandwidth); cần allowlist tránh leak field nhạy cảm.

### Error handling (RFC 9457)

Format Problem Details:

```json
{
  "type": "https://api.shop/problems/validation-error",
  "title": "Validation Failed",
  "status": 422,
  "detail": "Request body failed validation.",
  "instance": "/api/orders",
  "request_id": "req_9f3a...",
  "errors": [
    { "field": "customer_id", "message": "String too short" },
    { "field": "total", "message": "Number must be positive" }
  ]
}
```

Content-Type: `application/problem+json`. `type` là URI machine-readable (client switch được); `title` cố định cho monitoring; **không leak stack trace / SQL / internal message** vào `detail`. `request_id` correlate với log và W3C traceparent khi gọi cross-service.

### Idempotency

- Client gửi `Idempotency-Key` (UUID) trên POST quan trọng (payment, order).
- Server: `SET key NX EX 86400` — atomic claim. Request thứ 2 cùng key → **replay response đã lưu** (status + body nguyên vẹn).
- Race condition: 2 request đồng thời → Redis保证 chỉ 1 claim được; request kia thấy `IN_PROGRESS` → trả 409 (retry sau) hoặc chờ.
- Response lỗi (4xx/5xx validation) → **xóa key** để client được retry hợp lệ.
- TTL 24h → memory bounded. Replay phải **nguyên vẹn** — client không phân biệt được "response cũ" với "response mới" (ngoại trừ header `Idempotency-Replayed` cho debug).

### Caching

- **Strong ETag** — byte-identical; **weak ETag** (`W/"..."`) — semantic equivalent (dùng khi gzip/brotli làm byte khác nhau giữa các node). Conditional GET: `If-None-Match` khớp → `304`.
- **Cache-Control**: `private` (browser only), `public` (CDN được), `no-store` (không cache — PII/payment), `max-age`, `s-maxage` (CDN khác browser), `stale-while-revalidate=N` (dùng stale ngay, revalidate nền → chống stampede).
- **Vary** header: `Vary: Accept-Encoding, Accept` — cache key phân biệt theo header.
- **Cache invalidation** — khó; strategy: TTL ngắn + ETag revalidate; versioned asset URLs (`/orders/ord_1?v=3`) cho immutable content; invalidate chủ động khi write (CDN purge).

### Rate limiting

- **Fixed window**: đếm theo cửa sổ cố định; đơn giản, nhưng burst 2x ở ranh giới window.
- **Sliding window log**: chính xác, memory O(requests trong window).
- **Token bucket**: refill đều, cho phép burst lên `capacity`; phổ biến nhất (AWS API Gateway).
- **Leaky bucket**: output đều đặn, smoothing traffic.
- Headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, và `429` + `Retry-After`.
- **Multi-layer**: edge (CDN/WAF chặn DDoS) → gateway (per-key) → app (per-user logic).

### Security

- HTTPS everywhere (TLS); OAuth 2.1 + Bearer JWT; RBAC/ABAC theo resource.
- Input validation mọi nơi (zod / class-validator / `@Valid` Spring) — **allowlist**, không blacklist.
- **Mass assignment**: `PATCH` body phải strict allowlist — client không thể set `role: "admin"` hay `balance: 999999` nếu field không nằm trong DTO.
- OWASP: injection (parameterized query), CORS restrict origin, PII không log, API key rotation, least privilege.

### Documentation

- **OpenAPI 3.0** = contract machine-readable: sinh Swagger UI/Redoc, codegen SDK, mock server, **contract testing** (Pact) — consumer-driven contract để service evolve không break consumer.
- Spec sống trong repo, CI validate spec + so sánh diff (breaking change detect).

---

## PART 6 – Visual Explanation

### 6.1 REST Request-Response Lifecycle

```mermaid
flowchart LR
    C[Client<br/>Web/Mobile] --> CDN[CDN / WAF<br/>cache static + chặn DDoS]
    CDN --> GW[API Gateway<br/>auth · rate limit · routing]
    GW --> LB[Load Balancer]
    LB --> S[Service]
    subgraph S [Express/Spring middleware chain]
        M1[requestId] --> M2[auth] --> M3[rate-limit] --> M4[validate zod] --> H[Handler]
    end
    H --> DB[(Database)]
    H --> R[(Redis<br/>idempotency + cache)]
    H --> ERR[Error Handler<br/>Problem Details]
    ERR --> C
    H --> C
    CDN -.->|304 Not Modified| C
```

**Giải thích:** request đi từ edge vào trong — mỗi tầng chặn lỗi sớm nhất có thể (WAF chặn bot, gateway chặn vượt rate limit, middleware validate trước khi chạm DB). Error handler tập trung ở cuối middleware chain bắt mọi lỗi → format Problem Details nhất quán, không leak stack trace. Caching tầng CDN trả `304` mà không chạm service.

### 6.2 HATEOAS Order State Machine

```mermaid
stateDiagram-v2
    [*] --> created: POST /orders
    created --> paid: POST /orders/:id/pay<br/>links: pay, cancel
    created --> cancelled: POST /orders/:id/cancel
    paid --> shipped: POST /orders/:id/ship<br/>links: ship, refund
    paid --> cancelled: cancel + refund
    shipped --> delivered: POST /orders/:id/deliver<br/>links: deliver, track
    delivered --> [*]
    cancelled --> [*]
```

**Giải thích:** mỗi state expose đúng affordances hợp lệ. Client nhận response `status=paid` kèm links `ship`/`refund` → biết chính xác được phép làm gì, không hardcode endpoint. State terminal (`cancelled`, `delivered`) không có link hành động → client tự ngưng.

### 6.3 Resource relationships & URI mapping

```mermaid
erDiagram
    User ||--o{ Order : places
    Order ||--|{ OrderItem : contains
    Product ||--o{ OrderItem : referenced
```

Mapping sang URI:

- `User 1--N Order` → `GET /users/:id/orders` (sub-resource) hoặc `GET /orders?user_id=...` (denormalized query)
- `Order N--N Product` (qua OrderItem) → `GET /orders/:id/items`, `GET /products/:id`
- Tránh `/users/:id/orders/:oid/items/:iid` quá sâu → dùng `GET /items/:iid` với filter `order_id`

### 6.4 HTTP Methods × Safe/Idempotent/Cacheable matrix

| Method | Safe | Idempotent | Cacheable | Status codes thường dùng |
|--------|:----:|:----------:|:---------:|---------------------------|
| **GET** | ✅ | ✅ | ✅ | 200, 304, 404 |
| **POST** | ❌ | ❌ | ❌ | 201+Location, 202, 400, 422 |
| **PUT** | ❌ | ✅ | ✅ | 200, 201, 204, 422 |
| **PATCH** | ❌ | ✅* | ❌ | 200, 204, 422 |
| **DELETE** | ❌ | ✅ | ❌ | 204, 404, 409 |

### 6.5 Idempotent payment flow với network timeout

```mermaid
sequenceDiagram
    participant C as Client
    participant P as Payment API
    participant R as Redis
    participant DB as DB

    C->>P: POST /payments<br/>Idempotency-Key: K1
    P->>R: SET idem:K1 IN_PROGRESS NX
    R-->>P: OK (claim)
    P->>DB: create payment
    Note over P: timeout xảy ra trước khi response về Client
    C->>P: retry POST /payments<br/>Idempotency-Key: K1
    P->>R: GET idem:K1
    R-->>P: {status:201, body:{...}}
    P-->>C: replay response + Idempotency-Replayed: true
    Note over C,P: KHÔNG charge lần 2 — đúng 1 payment
```

**Giải thích:** client không biết payment đã ghi hay chưa → retry với **cùng key**. Server phát hiện key đã claim + đã lưu response → replay nguyên vẹn. Nếu request đầu vẫn `IN_PROGRESS` (chưa xong) → 409 để client thử lại sau. Kết quả: **exactly-once effect** trên nền HTTP at-least-once delivery.

---

## PART 7 – Real-World Engineering

### Scenario 1 — Payment API (Stripe-like)

- `POST /v1/charges` (hoặc `/v1/payment_intents`) **bắt buộc** `Idempotency-Key` — Stripe document rõ: retry với cùng key trả cùng kết quả trong 24h.
- **Webhook**: `POST` từ Stripe → server verify **signature** (`Stripe-Signature` header, HMAC) trước khi xử lý; nếu fail → 400. Retry schedule phía sender + idempotency phía receiver (event id dedupe).
- **Expand parameter**: `?expand[]=customer` — client chọn nested resource, tránh N+1 round-trip.
- **Versioning pin theo ngày**: `Stripe-Version: 2024-06-01` — mỗi account pin 1 version, breaking change xảy ra nhưng account chủ động upgrade.
- Lỗi decline: mapping thành `402 Payment Required` hoặc `422` với Problem Details chứa `decline_code` machine-readable.

### Scenario 2 — High-traffic social feed (Twitter-like)

- **Cursor pagination** cho timeline: tweet IDs giảm dần → cursor = last tweet id (hoặc encoded `created_at|id`). Offset sẽ skip/duplicate khi có tweet mới giữa 2 trang.
- **Field filtering** `?fields=id,text,created_at,author` — mobile chỉ cần vài field → giảm payload 60–80%.
- **Batch endpoints**: `GET /users?ids=1,2,3` — tránh 3 round-trips (N+1 network).
- **Rate limit 2 chiều**: per-app (API key) + per-user (token) — bot spam bị chặn ở tầng app.
- **CDN caching** cho public profile: `Cache-Control: public, max-age=300` + purge khi user sửa profile. Timeline cá nhân `private, no-store`.
- **304 Not Modified**: client poll profile 5s/lần → hash không đổi → 304 rỗng → tiết kiệm 95%+ bandwidth.

### Scenario 3 — Internal microservices (payment → order → inventory)

- **Standardized Problem Details cross-service**: service A trả 409 → service B forward đúng format, không translate sang string khác → frontend xử lý nhất quán.
- **Request-id distributed tracing**: W3C `traceparent` header propagate qua mọi hop → trace một giao dịch qua 10 service.
- **API Gateway** tập trung auth + rate limit + routing; individual service tin tưởng identity từ gateway (hoặc verify JWT locally).
- **Circuit breaker** khi inventory service chậm → payment fail nhanh thay vì timeout tích lũy làm sập thread pool.
- **Async events** cho eventual consistency: `order.created` → inventory.reserve (event bus) — thay vì synchronous gọi 3 service trong 1 request (tight coupling, cascading failure).
- **Conway's Law**: API contract phản ánh team shape — 10 team → 10 service → contract là ranh giới; contract xấu → "distributed monolith" (phải deploy cùng nhau vì dependency chặt).

---

## PART 8 – Failure Scenarios

| # | Failure | Nguyên nhân | Phát hiện | Xử lý |
|---|---------|-------------|-----------|-------|
| 1 | **Double-charge** | timeout + retry POST không idempotency key | monitoring anomaly: số transaction trùng amount/customer trong phút; alert duplicate | `Idempotency-Key` + Redis `SET NX` atomic + replay; audit log |
| 2 | **Pagination inconsistency** | offset pagination khi data insert/delete giữa chừng | user báo thiếu/trùng item giữa trang | chuyển sang **cursor-based** pagination |
| 3 | **Breaking change crash mobile app** | đổi field name trong v1 đang dùng | spike 4xx từ app cũ; app store reviews phàn nàn | không break v1; ra v2 + `Sunset` header + migration guide; monitor usage per version trước khi sunset |
| 4 | **Cache stampede** | nhiều request cùng miss cache sau expiry | DB CPU spike định kỳ theo TTL | `stale-while-revalidate`, request coalescing (1 request đi load, các request khác chờ), cache warming, **TTL jitter** (±10% tránh đồng loạt expire) |
| 5 | **Rate limit bypass / DDoS** | nhiều API key, distributed IPs vượt per-IP limit | traffic anomaly, latency degradation | defense-in-depth: WAF/CDN (L3-4) + per-IP + per-key token bucket ở gateway + circuit breaker trong app; `429` + `Retry-After` |
| 6 | **HATEOAS overhead** | mỗi response kèm links đầy đủ | payload tăng ~30%; mobile team complain bandwidth | links tối thiểu (chỉ actions khả dụng), opt-in `?embed=links`, cache được (ETag cover) |
| 7 | **Mass assignment / injection** | trust body JSON, không validate; string concat query | audit log: user tự set `role=admin`; anomaly permission | allowlist DTO/`zod.strict()`, parameterized queries, class-validator/`@Valid` |
| 8 | **Error format hỗn loạn** | mỗi service tự format lỗi | frontend phải viết 3 parser | Problem Details RFC 9457 standardize; shared error library cross-service |
| 9 | **N+1 queries khi embed** | GET /orders trả nested items, mỗi order 1 query items | DB query count spike theo page size | DataLoader/batch query; tách sub-resource endpoint; `?expand=` opt-in |

**Phát hiện chung:** structured logging với `request_id`, metrics theo status code class (4xx/5xx rate), distributed tracing, synthetic canary checks.

---

## PART 9 – Engineering Trade-offs

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|------------|---------------|:----------:|:-----------:|:----------------:|-------------|
| **URI versioning** (`/v1/users`) | Rõ ràng, debug dễ, route dễ | URI đổi, tăng surface area | Low | Neutral | Low | Public API, mobile clients |
| **Header/media-type versioning** | URI sạch, flexible | Khó debug, khó cache (cần `Vary`) | Medium | Slightly worse | Medium | Internal API, client tinh vi |
| **Offset pagination** | Đơn giản, random access | Inconsistent khi data đổi, O(n) offset lớn | Low | Degrades lớn | Low | Data tĩnh, dataset nhỏ |
| **Cursor pagination** | Consistent, O(1) với index | Phức tạp, không nhảy trang tùy ý | High | Tốt | Medium | Feed, dataset lớn, real-time |
| **HATEOAS đầy đủ** | Self-discover, evolvable, client robust | Payload lớn, client phức tạp, curve học | High | Worse | High | Public API dài hạn, HATEOAS-native clients |
| **Không HATEOAS** | Nhẹ, đơn giản | Client hardcode URL, coupling | Low | Better | Low | Internal API, controlled clients |
| **Idempotency store (Redis)** | Chống duplicate writes (payment) | Thêm dependency, TTL management | Medium | +1–5ms | Redis cost | Payment, order, mọi POST quan trọng |
| **Fixed-window rate limit** | Đơn giản, memory nhỏ | Burst 2x ở ranh giới window | Low | Neutral | Low | Nội bộ, tolerance cao |
| **Token bucket** | Cho phép burst có kiểm soát, phổ biến | Phức tạp hơn, cần tuning capacity/refill | Medium | Neutral | Low | Public API gateway |
| **ETag conditional GET** | Tiết kiệm bandwidth, giảm origin load | Hash cost mỗi response; cần logic invalidation | Low | Giảm payload | Low | GET nhiều, dữ liệu ít đổi |
| **`no-store` toàn bộ** | An toàn tuyệt đối về stale | Không cache được, load origin tối đa | Low | Worst | High | Payment response, PII nhạy cảm |

**Nguyên tắc chọn:** không có "best" — chỉ có **phù hợp constraint**. Internal API controlled client → offset + không HATEOAS. Public API millions client → cursor + versioning policy + rate limit nhiều lớp. Payment → idempotency là bắt buộc, không phải optional.

---

## PART 10 – Hands-on Labs

### Lab 1 — Library Management REST API (gần production)

**Problem statement:** Xây API thư viện quản lý `books`, `members`, `borrowings` — CRUD + mượn/trả sách.

**Requirements:**

- Naming conventions chuẩn (plural, no verbs).
- Status codes đúng semantics.
- Cursor pagination cho danh sách.
- Filtering: `?author=...&available=true`.
- HATEOAS links theo state (borrow / return / renew).
- Error format Problem Details nhất quán.
- OpenAPI 3.0 spec cho toàn bộ API.

**Starter code:**

```typescript
// src/library.ts
import express from "express";
import { z } from "zod";

const app = express();
app.use(express.json());

type Book = { id: string; title: string; author: string; available: boolean; copies: number };
type Borrowing = { id: string; book_id: string; member_id: string; due_at: string; status: "active" | "returned" | "overdue" };

const books = new Map<string, Book>();
const borrowings = new Map<string, Borrowing>();
let seq = 0;

// TODO Task 1: hoàn thiện URI map
// TODO Task 2: implement endpoints với status codes đúng
// TODO Task 3: filter/sort/cursor pagination
// TODO Task 4: HATEOAS links theo borrowing state
// TODO Task 5: error handler RFC 9457
// TODO Task 6: openapi.yaml

app.get("/api/books", (req, res) => {
  // TODO: ?author=&available=&sort=&cursor=&limit=
  res.json({ data: [...books.values()] });
});

app.post("/api/books", (req, res) => {
  // TODO: zod validate → 201 + Location; fail → 422 problem+json
  res.status(501).end();
});

app.post("/api/borrowings", (req, res) => {
  // TODO: book.available=false → 409 nếu đã mượn hết; tạo borrowing → 201
  res.status(501).end();
});

app.listen(3001);
```

**Tasks:**

1. Thiết kế URI map đầy đủ (`/books`, `/books/:id`, `/members/:id/borrowings`, `/borrowings/:id/return`).
2. Implement endpoints: `GET/POST /books`, `GET/PUT/DELETE /books/:id`, `POST /borrowings`, `POST /borrowings/:id/return`.
3. Filter/sort/pagination cursor.
4. HATEOAS: borrowing `active` → links `return`, `renew`; `returned` → chỉ `self`.
5. Error handler Problem Details (404, 409, 422).
6. OpenAPI 3.0 `openapi.yaml` cho mọi endpoint.

**Test cases:**

- `GET /api/books?author=Tolkien&available=true` → chỉ sách của Tolkien còn hạn.
- `POST /api/borrowings` với `book_id` đã hết lượt mượn → `409 Conflict` (state của book không cho phép).
- `PUT /api/books/:id` thiếu field bắt buộc → `400/422` + `errors[]`.
- `DELETE /api/books/:id` khi sách đang được mượn → `409 Conflict`.
- `GET /api/borrowings/b1` khi `status=active` → body.links chứa `return`; sau khi trả → không còn `return`.

**Acceptance criteria:**

- Mọi response đúng method semantics (201+Location cho create, 204 cho delete).
- Status code đúng category (409 vs 422 phân biệt).
- Format lỗi consistent `application/problem+json`.
- OpenAPI spec validate pass (swagger-cli hoặc Redocly).

**Extension:** thêm ETag caching cho `GET /books/:id`; rate limit per member (`X-RateLimit` based on member_id).

---

### Lab 2 — Idempotent Payment API (gần production)

**Problem statement:** `POST /payments` không bao giờ charge 2 lần dù timeout, retry hay concurrent request.

**Requirements:**

- Header `Idempotency-Key` bắt buộc (thiếu → `400`).
- Redis `SET NX` + TTL 24h.
- Replay response nguyên vẹn (status + body).
- Xử lý race condition atomic cho concurrent same-key.
- Overhead < 10ms; memory bounded nhờ TTL.

**Starter code:**

```typescript
// src/payments.ts
import express from "express";
import Redis from "ioredis";
import { z } from "zod";

const app = express();
app.use(express.json());
const redis = new Redis();

const PaymentSchema = z.object({
  amount: z.number().positive(),
  currency: z.string().length(3),
  order_id: z.string().min(1),
});

app.post("/payments", async (req, res) => {
  // TODO Task 1: validate Idempotency-Key header → 400 nếu thiếu
  // TODO Task 2: SET key NX EX 86400 — atomic claim
  // TODO Task 3: nếu key đã tồn tại → GET + replay {status, body}
  // TODO Task 4: nếu IN_PROGRESS → 409
  // TODO Task 5: chạy handler, intercept res.json để lưu 2xx / xóa key khi lỗi
  res.status(501).end();
});

app.listen(3002);
```

**Tasks:**

1. Idempotency middleware (giống PART 3, áp cho `/payments`).
2. Atomic check-and-store bằng `SET ... NX EX`.
3. Xử lý concurrent cùng key (claim vs replay vs `IN_PROGRESS`).
4. Test retry + concurrency bằng `Promise.all`.

**Test cases:**

- `POST key=A` → `201`; retry `key=A` → body giống hệt, header `Idempotency-Replayed: true`.
- `key=B` → payment mới (id khác).
- `Promise.all` 10 requests cùng `key=C` → **đúng 1 payment** (9 cái replay/409).
- Validation fail → key bị xóa → retry cùng key với body hợp lệ được xử lý (không kẹt `IN_PROGRESS`).
- Thiếu header → `400` Problem Details.

**Acceptance criteria:**

- Không duplicate payment trong mọi test.
- Overhead mỗi request idempotent < 10ms (Redis RTT local).
- Memory bounded: key hết hạn sau 24h (kiểm tra `TTL key`).

**Extension:** distributed lock cho multi-instance; outbox pattern để webhook `payment.succeeded`Exactly-once.

---

### Lab 3 — API Versioning & Deprecation Migration

**Problem statement:** Breaking change `user.name` → `user.first_name` + `user.last_name`, không break client v1.

**Requirements:**

- Routing `/v1` + `/v2`.
- Transformation layer (domain model → presenter 2 version).
- Header `Deprecation` + `Sunset` cho v1 (RFC 8594).
- Migration guide.
- Monitor usage per version.

**Starter code:**

```typescript
// src/versioning.ts
import express from "express";

const app = express();
app.use(express.json());

// Domain model — KHÔNG đổi (business logic duy nhất)
type User = { id: string; first_name: string; last_name: string; email: string };
const users = new Map<string, User>([
  ["u1", { id: "u1", first_name: "An", last_name: "Nguyen", email: "an@example.com" }],
]);

// Presenter v1: gộp name (format cũ)
function toV1(u: User) {
  return { id: u.id, name: `${u.first_name} ${u.last_name}`, email: u.email };
}
// Presenter v2: field mới
function toV2(u: User) {
  return { id: u.id, first_name: u.first_name, last_name: u.last_name, email: u.email };
}

// TODO Task 1: mount router /v1 và /v2
// TODO Task 2: middleware Deprecation + Sunset headers cho v1
// TODO Task 3: compare response 2 versions
// TODO Task 4: viết MIGRATION.md

app.get("/v1/users", (_req, res) => {
  // TODO: map toV1 + Sunset: Sat, 06 Mar 2027 00:00:00 GMT + Deprecation: true
  res.json({ data: [...users.values()].map(toV1) });
});

app.get("/v2/users", (_req, res) => {
  res.json({ data: [...users.values()].map(toV2) });
});

app.listen(3003);
```

**Tasks:**

1. Dual routes + data transform (1 domain, 2 presenter).
2. Deprecation middleware: `Deprecation: true`, `Sunset: <date>`, `Link: <migration-guide>; rel="successor-version"` cho mọi response `/v1`.
3. So sánh response 2 versions.
4. Viết migration doc (`name` → `first_name + last_name`, timeline, khi nào v1 chết).

**Test cases:**

- `GET /v1/users` → format cũ `{name: "An Nguyen"}` + headers `Deprecation`, `Sunset`.
- `GET /v2/users` → format mới `{first_name, last_name}`.
- `GET /v1/users/:id` cũng có headers deprecation.

**Acceptance criteria:**

- v1 intact (không break client cũ), v2 đúng format mới.
- Headers đúng RFC 8594.
- Doc đầy đủ cho client migrate.

**Extension:** usage dashboard (đếm request per version) để quyết định sunset date dựa trên data, không phải cảm tính.

---

## PART 11 – Staff Engineer Perspective

Không checklist cứng — nhìn bằng tình huống và quyết định.

### Senior: làm đúng

Senior trong một team thiết kế endpoint đúng conventions, review API của team mình, biết PUT khác PATCH, biết 409/422. **Cần sâu hơn:** trade-off thực sự giữa các pattern — offset có chấp nhận được với dataset của mình không, ETag hash cost có đáng ở throughput cao không, idempotency có cần cho endpoint này không. Senior giỏi hỏi "tại sao" thay vì copy guideline.

### Staff: định nghĩa giữa các team

Staff面对 50 team như PART 2. Quyết định mang tính tổ chức:

- **Định nghĩa API design guideline cấp org** — không phải viết 200 trang, mà chọn ~20 rules bắt buộc (naming, status code, Problem Details, idempotency cho money) + phần khuyến nghị.
- **Review cross-team cho nhất quán** — không review từng endpoint, mà review *patterns*: team A có đang tự发明 pagination không?
- **Versioning + deprecation policy** — ai được break, quy trình nào, sunset sau bao lâu, ai monitor usage.
- **Câu hỏi lớn:** có cần central API review board không? Gateway tập trung hay decentralized? Guideline cứng (an toàn nhưng chậm đổi) vs mềm (nhanh nhưng fragmentation)? Câu trả lời phụ thuộc tổ chức: 5 team → guideline mềm; 50 team + public API → cần cả gateway lẫn review light-weight.

### Principal: API như product

Principal nhìn API xa hơn kỹ thuật:

- **Developer experience** là sản phẩm — adoption, time-to-first-call, error messages dễ hiểu, docs, SDK. Public API sinh doanh thu hay control?
- **REST vs GraphQL vs gRPC strategy** — mỗi protocol phù hợp 1 bài toán (đây là nội dung bài 12); Principal quyết định portfolio, không chọn 1 cái cho mọi thứ.
- **Conway's Law** — API contract phản ánh team shape. Muốn service boundary sạch → phải reshape team trước, không chỉ viết lại contract.
- **Cost lâu dài của contract** — mỗi field public là nghĩa vụ maintenance nhiều năm; "just add a field" không bao giờ miễn phí (backward compat forever cho mobile cũ).
- **Build vs buy API management** — Kong/Tyk/managed gateway vs tự viết; trade-off control vs operational burden.
- **Architectural impact:** contract tốt → loose coupling → deploy độc lập; contract xấu → distributed monolith (mỗi thay đổi phải coordinate 10 team, mất hết lợi thế microservices).

**Trade-off tổ chức:** Central team (consistency, nhưng bottleneck, xa code) vs distributed (speed, nhưng drift). Khung vận hành tốt nhất thường là: **central guidelines + tooling (linter, SDK codegen) + light review cho breaking changes**, thay vì approve mọi PR.

---

## PART 12 – Knowledge Assessment

> **Không hiện đáp án** — tự trả lời rồi đối chiếu với PART 4–5.

### A. Hiểu biết (5 câu)

1. Giải thích 6 constraints của REST và vai trò của từng constraint đối với scalability/evolvability. Vì sao stateless giúp horizontal scale nhưng tăng bandwidth?
2. PUT khác PATCH thế nào? Với PATCH, tại sao response format (JSON Merge Patch vs JSON Patch RFC 6902) lại quan trọng?
3. HATEOAS là gì — lợi ích, overhead, và scenario nào nên / không nên áp dụng?
4. Tại sao POST retry không an toàn còn PUT retry an toàn? Mô tả cách Idempotency-Key xử lý race condition giữa 2 request đồng thời.
5. ETag hoạt động như thế nào trong conditional GET? Khi nào chọn strong vs weak ETag?

### B. Phân tích tình huống (3 câu)

6. **Ride-sharing:** driver location cập nhật mỗi 5 giây — thiết kế endpoint tối ưu latency/bandwidth. So sánh WebSocket/SSE vs REST polling, batch update, và `no-store` headers. Khi nào mỗi lựa chọn thắng?
7. **Legacy migration:** `GET /getUser?id=123` cần migrate sang RESTful (`GET /users/:id`) không break client — lập kế hoạch versioning + deprecation + monitoring cụ thể (headers, timeline, metric).
8. **API bị DDoS**, rate limit hiện tại không đủ — thiết kế defense-in-depth nhiều lớp (CDN/WAF, gateway, app, circuit breaker). Mỗi lớp chặn cái gì?

### C. Thiết kế hệ thống (2 câu)

9. **Multi-tenant SaaS API:** thiết kế authentication (OAuth/JWT), authorization (RBAC + tenant context), data isolation (tenant_id middleware), rate limit per tenant, admin surface. Lỗi nào xảy ra nếu tenant_id bị thiếu trong middleware?

10. **Distributed e-commerce 10 microservices** (user/product/order/payment/inventory/shipping/notification/analytics/search/recommendation): external API qua gateway; sync vs async communication từng edge; error format chuẩn; distributed tracing; circuit breaker; eventual consistency qua events. Vẽ sơ đồ giao tiếp chính.

### D. Tổng hợp (1 câu)

11. **Thiết kế complete API cho social media platform** (1M users, read:write = 100:1, global): resource modeling, pagination strategy per use case, caching (CDN + ETag), rate limiting, real-time (WS notifications/chat), media upload (presigned URL), search endpoint, versioning, error handling, security, monitoring. Giải thích trade-off consistency/availability và HATEOAS/performance trong lựa chọn của bạn.

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | REST là gì? | Architectural style (Fielding 2000) với 6 constraints — không phải protocol, không phải "HTTP + JSON". |
| 2 | HTTP method nào safe, idempotent và cacheable? | GET (duy nhất). |
| 3 | HATEOAS viết tắt của gì? | Hypermedia as the Engine of Application State — response chứa links (affordances) để client discover state machine. |
| 4 | 409 vs 422 dùng khi nào? | 409 = xung đột với **state hiện tại** của resource; 422 = body không hợp lệ về semantic/validation. |
| 5 | Idempotency-Key giải quyết vấn đề gì? | Đảm bảo retry POST không tạo duplicate — chống double-charge; server `SET NX` + replay response đã lưu. |
| 6 | Cursor khác offset pagination thế nào? | Cursor = pointer ổn định, O(1), consistent, không random access; offset = skip, O(n) offset lớn, dễ miss/duplicate khi data đổi. |
| 7 | ETag + If-None-Match dùng để làm gì? | Conditional GET — server trả 304 Not Modified nếu resource không đổi, tiết kiệm bandwidth. |
| 8 | Rate limit response nên kèm header gì? | `429 Too Many Requests` + `Retry-After` + `X-RateLimit-Limit/Remaining/Reset`. |

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **REST = 6 constraints**; Uniform Interface gồm identification, representations, self-descriptive messages, HATEOAS.
- **Resource → URI plural; method semantics (safe/idempotent/cacheable); status code theo category** (401 vs 403, 409 vs 422, 201 + Location).
- **Versioning / pagination / filtering** là design decisions có trade-off — không có "best", chỉ có phù hợp constraint.
- **Idempotency + Problem Details (RFC 9457) + ETag** là nền tảng production-grade API.
- **OpenAPI spec = contract** cho docs, mock server, contract testing, codegen SDK.

### Takeaways

- **Consistency quan trọng hơn "sáng tạo" cá nhân** trong API design — 50 team 50 kiểu là tổn thất thật (2 tuần onboarding, 3 parser lỗi).
- REST principles là **guidelines, không phải dogma** — pragmatic khi trade-off rõ ràng (ví dụ HATEOAS overhead với internal API).
- **API contract = product interface** — ảnh hưởng DX và đội ngũ (Conway's Law).
- **Breaking change luôn đi kèm migration + deprecation timeline** — không bao giờ "big bang" đổi field.
- **Security, caching, rate limiting phải designed-in**, không patch thêm sau.

### Checklist tự đánh giá

- [ ] Giải thích được 6 REST constraints và lý do từng cái (stateless → scale, cacheable → latency, layered → evolve).
- [ ] Model URI + chọn method + status code đúng cho một domain mới (plural, no verbs, 201+Location, 409/422).
- [ ] Phân biệt offset/cursor, khi nào cần idempotency, khi nào cần version.
- [ ] Viết được Problem Details error format nhất quán (`application/problem+json` + `request_id`).
- [ ] Implement được ETag caching (304) và rate limit headers (429 + Retry-After).
- [ ] Tạo được OpenAPI spec cho API mình thiết kế.
- [ ] Kể được ≥3 failure scenario (double-charge, cache stampede, breaking change) và cách phát hiện/xử lý.

---

**Liên hệ bài trước:** Lesson 10 (TypeScript Decorators & Metadata Reflection) — `@Get`/`@Post` trong PART 3 chính là decorator đọc metadata lúc startup để đăng kế route; `@Valid` + zod/class-validator là reflection-based validation. Bạn đã tự làm metadata pipeline, giờ xem framework dùng nó thế nào.

**Liên hệ bài sau:** Lesson 12 (GraphQL vs REST) — bạn đã nắm REST đầy đủ (resources, HATEOAS, caching theo HTTP) → giờ so sánh GraphQL (single endpoint, client-defined query, N+1 problem) với REST trade-off một cách có căn cứ, thay vì lựa chọn theo hype.
