# Lesson 29 — Monitoring, Logging, and Observability

> **Stage 4 · Reliability · Bài 29**
> Giám sát, Logging và Observability: Xây Dựng Hệ Thống Production-Grade Từ Zero đến Hero

---

## PART 1 – Learning Objectives

**Tên bài:** Monitoring, Logging, and Observability
**Module:** Reliability (Stage 4)
**Thời gian ước tính:** 4–5 giờ

**Objectives — sau bài này bạn có thể:**

1. Hiểu rõ 3 trụ cột của Observability: Logs, Metrics, Traces — và trade-off giữa chúng.
2. Thiết kế chiến lược **structured logging** có correlation cho distributed systems.
3. Triển khai **distributed tracing** với OpenTelemetry (context propagation, span, sampling).
4. Xây dựng monitoring dashboard và alerting strategy theo **SLO**, tránh alert fatigue.
5. Phân biệt **monitoring vs observability** và biết khi nào cần cái gì.
6. Implement production-grade observability stack (Prometheus, Grafana, ELK/Loki, Jaeger/Tempo).

**Prerequisites:**
- Bài 28 (Rate Limiting) — bạn đã biết bảo vệ hệ thống, giờ cần *nhìn thấy* hệ thống.
- Kiến thức distributed systems cơ bản (Bài 21–25): service boundary, network call, partial failure.
- Docker cơ bản: `docker compose up`.

**Liên hệ bài trước:** Rate Limiting giúp bảo vệ system trước traffic xấu — nhưng khi system *vẫn* gặp sự cố (bug, downstream timeout, database slow query), bạn cần observability để debug và recover trong vài phút thay vì vài giờ.

**Liên hệ bài sau:** Microservices Architecture Patterns (Bài 30) sẽ càng cần observability — khi 50 service gọi nhau, "service nào làm chậm request này?" là câu hỏi không trả lời được nếu không có trace.

---

## PART 2 – Problem First

### Tình huống mở đầu

Bạn là Staff Engineer của một e-commerce platform đang chạy **Black Friday sale**. Lúc 2AM, customer complaints tăng đột biến: checkout chậm, payment timeout, order bị duplicate.

Thực tế tồi tệ hơn bạn tưởng:
- Logs nằm rải rác trên **50 services**, mỗi service ghi theo format riêng, **không có correlation ID**.
- Không biết request đi qua những service nào — chỉ biết "checkout chậm".
- Metrics chỉ show CPU/memory — không có **business metrics** (order rate, payment success rate).
- Alert gửi 200 tin nhắn Slack trong 10 phút, 95% là false positive, team đã *mute* Slack channel.

Bạn có **30 phút** để tìm root cause trước khi revenue mất hàng triệu USD. Bạn sẽ làm gì?

### Vấn đề kỹ thuật cốt lõi

| Vấn đề | Biểu hiện | Hậu quả |
|---|---|---|
| Lack of visibility into distributed transactions | Request đi qua 8 service, không biết step nào chậm | Debug bằng đoán mò |
| Debugging production without observability | "Chạy lại trên staging thì không reproduce" | MTTR đo bằng giờ |
| Correlating logs across services | 50 file log, không join được | Không thấy bức tranh toàn cảnh |
| Understanding behavior under load | Biết CPU 90% nhưng không biết *tại sao* | Capacity planning mù |
| Detecting issues before customers report | Alert muộn hơn user complaint | Mất niềm tin + doanh thu |

### Câu hỏi dẫn dắt

> **Làm sao để "nhìn thấy" bên trong hệ thống distributed mà không cần deploy code mới?**

Đó chính là định nghĩa của observability: hiểu trạng thái **bên trong** hệ thống từ các **outputs** bên ngoài (logs, metrics, traces) — với câu hỏi mới, không phải với dashboard đã được viết sẵn.

---

## PART 3 – Runnable Code First

Ba ví dụ dưới đây chạy được thật sự. Cài đặt chung trước:

```bash
mkdir observability-lab && cd observability-lab
npm init -y
npm i express pino pino-pretty prom-client \
  @opentelemetry/api @opentelemetry/sdk-node \
  @opentelemetry/exporter-trace-otlp-http \
  @opentelemetry/auto-instrumentations-node \
  @opentelemetry/resources @opentelemetry/semantic-conventions
npm i -D typescript tsx @types/express @types/node
npx tsc --init
```

### Ví dụ 1 — Structured Logging với correlation (TypeScript / Pino)

**File `logging-example.ts`:**

```typescript
import pino from "pino";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import express from "express";

interface RequestContext {
  correlationId: string;
  userId?: string;
}

// Context store sống qua các boundary bất đồng bộ (async/await, EventEmitter)
const storage = new AsyncLocalStorage<RequestContext>();

const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: "checkout-api", env: process.env.NODE_ENV ?? "dev" },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) }, // level dạng string, dễ query
  redact: {
    paths: ["req.headers.authorization", "body.password", "body.cardNumber"],
    censor: "[REDACTED]",
  },
});

function ctxLog(): pino.Logger {
  const ctx = storage.getStore();
  return ctx
    ? logger.child({ correlationId: ctx.correlationId, userId: ctx.userId })
    : logger;
}

const app = express();
app.use(express.json());

// 1) Middleware: tạo correlation ID, chạy toàn bộ request handler trong context
app.use((req, res, next) => {
  const correlationId =
    (req.headers["x-correlation-id"] as string | undefined) ?? randomUUID();
  const userId = req.headers["x-user-id"] as string | undefined;
  const start = process.hrtime.bigint();

  storage.run({ correlationId, userId }, () => {
    ctxLog().info({ method: req.method, path: req.path }, "request started");
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      ctxLog().info(
        { status: res.statusCode, durationMs: Number(durationMs.toFixed(2)) },
        "request finished"
      );
    });
    next();
  });
});

// 2) Business handler: log có cấu trúc, KHÔNG nhúng context thủ công
app.post("/checkout", (req, res) => {
  const log = ctxLog();
  log.info({ orderId: req.body.orderId }, "processing checkout");

  if (!req.body.orderId) {
    log.error({ reason: "missing_order_id" }, "checkout failed");
    return res.status(400).json({ error: "orderId required" });
  }
  // Mô phỏng xử lý
  log.info({ amount: req.body.amount ?? 0 }, "payment authorized");
  res.status(201).json({ ok: true, orderId: req.body.orderId });
});

app.listen(3000, () => console.log("listening on :3000"));
```

**Cách chạy:**

```bash
npx tsx logging-example.ts
# terminal khác:
curl -s -X POST http://localhost:3000/checkout \
  -H 'content-type: application/json' \
  -H 'x-correlation-id: cf-001' \
  -H 'x-user-id: user-42' \
  -d '{"orderId":"ORD-9","amount":199000}'
```

**Expected output (stdout là JSON, mỗi dòng một object):**

```json
{"level":"info","time":"2026-12-21T10:00:00.123Z","service":"checkout-api","env":"dev","correlationId":"cf-001","userId":"user-42","method":"POST","path":"/checkout","msg":"request started"}
{"level":"info","time":"2026-12-21T10:00:00.130Z","service":"checkout-api","env":"dev","correlationId":"cf-001","userId":"user-42","orderId":"ORD-9","msg":"processing checkout"}
{"level":"info","time":"2026-12-21T10:00:00.145Z","service":"checkout-api","env":"dev","correlationId":"cf-001","userId":"user-42","amount":199000,"msg":"payment authorized"}
{"level":"info","time":"2026-12-21T10:00:00.147Z","service":"checkout-api","env":"dev","correlationId":"cf-001","userId":"user-42","status":201,"durationMs":24.1,"msg":"request finished"}
```

**Giải thích từng bước:**
1. `AsyncLocalStorage.run()` mở một scope context — mọi `await` bên trong đều giữ correlationId, kể cả khi nhảy qua callback.
2. `logger.child()` kế thừa context một lần, handler gọi `ctxLog()` là có đủ field — không truyền tay.
3. `redact` chặn secret ở tầng logger, an toàn hơn hy vọng mọi caller tự mask.
4. `res.on("finish")` log duration thật — không dùng `setTimeout` đoán.

**Cách kiểm tra:**

```bash
# Mọi log của một request phải cùng correlationId
npx tsx logging-example.ts 2>/dev/null | jq -r 'select(.correlationId=="cf-001") | .msg'
# Phải ra đúng 4 dòng: request started → processing checkout → payment authorized → request finished

# Mỗi dòng phải là JSON hợp lệ (parse không lỗi)
npx tsx logging-example.ts 2>/dev/null | jq -e . > /dev/null && echo "ALL VALID JSON"
```

### Ví dụ 2 — Metrics collection với Prometheus client

**File `metrics-example.ts`:**

```typescript
import {
  Registry,
  Counter,
  Gauge,
  Histogram,
  collectDefaultMetrics,
} from "prom-client";
import express from "express";

const registry = new Registry();
collectDefaultMetrics({ register: registry }); // CPU, heap, event loop lag...

// COUNTER: tăng tích lũy, không bao giờ giảm — dùng cho "số sự kiện đã xảy ra"
const httpRequestsTotal = new Counter({
  name: "http_requests_total",
  help: "Total HTTP requests by method/route/status",
  labelNames: ["method", "route", "status"] as const,
  registers: [registry],
});

// HISTOGRAM: phân phối latency theo bucket — dùng cho percentiles (p50/p95/p99)
const httpDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});

// GAUGE: giá trị tăng/giảm tùy thời điểm — dùng cho "đang có bao nhiêu"
const activeConnections = new Gauge({
  name: "active_connections",
  help: "Currently open connections",
  registers: [registry],
});

// Business metric: đơn hàng theo trạng thái
const ordersTotal = new Counter({
  name: "orders_total",
  help: "Orders by status",
  labelNames: ["status"] as const,
  registers: [registry],
});

const app = express();

app.use((req, res, next) => {
  const end = httpDuration.startTimer({ method: req.method, route: req.path });
  activeConnections.inc();
  res.on("finish", () => {
    activeConnections.dec();
    const labels = {
      method: req.method,
      route: req.path,
      status: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    end(labels); // ghi duration vào histogram với đúng label
    if (req.path === "/api/orders" && res.statusCode === 201) {
      ordersTotal.inc({ status: "created" });
    }
  });
  next();
});

app.get("/api/orders", (_req, res) => {
  res.status(201).json({ ok: true });
});

// Endpoint scrape cho Prometheus
app.get("/metrics", async (_req, res) => {
  res.set("Content-Type", registry.contentType);
  res.end(await registry.metrics());
});

app.listen(3100, () => console.log("listening on :3100"));
```

**Cách chạy:**

```bash
npx tsx metrics-example.ts
# terminal khác — generate traffic:
for i in $(seq 1 20); do curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3100/api/orders; done
curl -s http://localhost:3100/metrics | grep -E 'http_requests_total|http_request_duration|orders_total|active_connections'
```

**Expected output (trích):**

```
# HELP http_requests_total Total HTTP requests by method/route/status
# TYPE http_requests_total counter
http_requests_total{method="GET",route="/api/orders",status="201"} 20
# HELP http_request_duration_seconds HTTP request duration in seconds
# TYPE http_request_duration_seconds histogram
http_request_duration_seconds_bucket{method="GET",route="/api/orders",status="201",le="0.01"} 14
http_request_duration_seconds_bucket{method="GET",route="/api/orders",status="201",le="+Inf"} 20
http_request_duration_seconds_sum{method="GET",route="/api/orders",status="201"} 0.0421
http_request_duration_seconds_count{method="GET",route="/api/orders",status="201"} 20
# HELP orders_total Orders by status
# TYPE orders_total counter
orders_total{status="created"} 20
```

**Giải thích từng bước:**
1. **Counter** chỉ tăng → tính rate bằng `rate(http_requests_total[5m])`.
2. **Histogram** cộng dồn theo bucket → tính p99 bằng `histogram_quantile(0.99, ...)`. Đó là lý do phải chọn bucket đúng ngay từ đầu (xem PART 5).
3. **Gauge** cho giá trị snapshot: connection đang mở, queue depth, RSS memory.
4. Label phải **low-cardinality** — không bao giờ dùng `user_id`, `request_id` làm label (xem PART 8, Lỗi 1).

**Cách kiểm tra:** `curl localhost:3100/metrics` phải trả về đúng 4 metric family; counter sau 20 request phải đúng `20`, không phải `20` × số endpoint.

### Ví dụ 3 — Distributed Tracing với OpenTelemetry

**File `tracing-setup.ts` (phải import TRƯỚC mọi module khác):**

```typescript
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import {
  Resource,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import {
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
} from "@opentelemetry/semantic-conventions";

const exporter = new OTLPTraceExporter({
  url: "http://localhost:4318/v1/traces", // OTLP/HTTP (Jaeger collector)
});

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    [SEMRESATTRS_SERVICE_NAME]: "order-service",
    [SEMRESATTRS_SERVICE_VERSION]: "1.4.0",
  }),
  traceExporter: exporter,
  instrumentations: [getNodeAutoInstrumentations()], // auto: http, express, pg...
});

sdk.start();
process.on("SIGTERM", () => sdk.shutdown().then(() => process.exit(0)));
```

**File `tracing-example.ts`:**

```typescript
import "./tracing-setup"; // luôn đứng đầu
import { trace, SpanKind, SpanStatusCode, context, propagation } from "@opentelemetry/api";
import express from "express";

const tracer = trace.getTracer("order-service", "1.4.0");
const app = express();
app.use(express.json());

// Manual span cho business logic mà auto-instrumentation không hiểu
async function reserveInventory(orderId: string): Promise<void> {
  return tracer.startActiveSpan(
    "inventory.reserve",
    { kind: SpanKind.INTERNAL, attributes: { "order.id": orderId } },
    async (span) => {
      try {
        await new Promise((r) => setTimeout(r, 40)); // mô phỏng call inventory service
        span.setAttribute("inventory.reserved", true);
      } catch (err) {
        span.recordException(err as Error);
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw err;
      } finally {
        span.end();
      }
    }
  );
}

app.post("/orders", async (req, res) => {
  // Trace context từ header W3C (traceparent) đã được SDK tự đọc khi có auto-instrumentation.
  // Ở đây demo manual: inject context ra header khi gọi service downstream.
  const headers: Record<string, string> = {};
  propagation.inject(context.active(), headers);

  const span = tracer.startSpan("create_order", {
    kind: SpanKind.SERVER,
    attributes: { "order.id": req.body.orderId },
  });

  try {
    await reserveInventory(req.body.orderId);
    // Giả lập gọi payment-service (headers chứa traceparent → nối trace liên service)
    console.log("[outgoing headers]", headers);
    span.setStatus({ code: SpanStatusCode.OK });
    res.status(201).json({ ok: true, orderId: req.body.orderId });
  } catch (err) {
    span.recordException(err as Error);
    span.setStatus({ code: SpanStatusCode.ERROR });
    res.status(500).json({ error: "internal" });
  } finally {
    span.end();
  }
});

app.listen(3200, () => console.log("order-service on :3200"));
```

**Cách chạy:**

```bash
# 1) Khởi động Jaeger (all-in-one, có OTLP receiver)
docker run -d --name jaeger -p 16686:16686 -p 4318:4318 jaegertracing/all-in-one:1.57

# 2) Chạy service
npx tsx tracing-example.ts

# 3) Gọi request
curl -s -X POST http://localhost:3200/orders \
  -H 'content-type: application/json' -d '{"orderId":"ORD-42"}'

# 4) Mở UI
open http://localhost:16686   # tìm service "order-service" → Find Traces
```

**Expected output:**
- Terminal: `[outgoing headers] { traceparent: '00-<32 hex traceId>-<16 hex spanId>-01' }`
- Jaeger UI: 1 trace gồm span root `create_order` (≈45ms) + child span `inventory.reserve` (≈40ms), waterfall đúng thứ tự.

**Cách kiểm tra:**
- TraceId trong `traceparent` header == TraceId hiển thị trong Jaeger.
- Span `inventory.reserve` là **child** của `create_order` (parent spanId khớp).
- Duration của parent ≥ duration của child.

---

## PART 4 – First Principles Explanation

### Bản chất của Observability

**Định nghĩa chính thức:** Observability là **property của hệ thống** — khả năng hiểu trạng thái bên trong từ bên ngoài thông qua outputs — không phải tên của một công cụ hay một dashboard.

Khái niệm này đến từ **control theory** (Kalman, 1960): một hệ thống được gọi là *observable* nếu trạng thái nội bộ có thể suy ra từ quan sát đầu ra trong thời gian hữu hạn. Trong software: nếu bạn có thể trả lời **câu hỏi mới mà không deploy code mới**, hệ thống của bạn observable. Nếu phải thêm log rồi deploy rồi chờ, bạn có *monitoring*, chưa đủ observability.

**Monitoring vs Observability:**

| | Monitoring | Observability |
|---|---|---|
| Câu hỏi | "Có gì đó sai?" | "Tại sao nó sai?" |
| Bản chất | Biết **khi nào** có vấn đề | Hiểu **tại sao** có vấn đề |
| Kiểu câu hỏi | Đã biết trước (threshold) | Chưa biết trước (exploratory) |
| Output | Alert, dashboard cố định | Query tùy ý trên logs/metrics/traces |
| Phụ thuộc | Bạn phải đoán scenario | Hệ thống tự phơi bày state |

Monitoring là tập con của observability. Bạn không thể observability mà không có monitoring, nhưng monitoring không đảm bảo observability.

### Three Pillars — bản chất từng trụ cột

**1. Logs — discrete events**
- Bản chất: chuỗi sự kiện rời rạc, ghi *what happened*, thường kèm ngữ cảnh đầy đủ.
- Ưu: cao nhất về **chi tiết** (cardinality cao — mỗi request một dòng riêng), dễ grep.
- Nhược: đắt ở scale — 1000 services × 1GB/ngày = 1PB/tháng; không aggregate được; query full-text tốn kém.
- Structured vs unstructured: JSON/key-value → machine-parseable; plain text → dễ đọc người nhưng khó query. Production bắt buộc structured.
- Log levels: `error` (cần hành động), `warn` (sắp xảy ra vấn đề), `info` (business milestone), `debug` (chi tiết kỹ, tắt khi production), `trace` (mỗi dòng code).

**2. Metrics — aggregated time-series**
- Bản chất: số liệu aggregate theo thời gian, *how much / how often*, cardinality thấp.
- Ưu: rất rẻ — 1 label set = 1 series; giữ được 1–2 năm; cho phép alert bằng toán (`rate()`, `histogram_quantile()`).
- Nhược: mất ngữ cảnh chi tiết — biết p99 cao nhưng không biết request nào chậm.
- 4 loại: **Counter** (tích lũy), **Gauge** (snapshot tăng/giảm), **Histogram** (phân phối theo bucket), **Summary** (phân phối tính phía client, không aggregate được giữa instances).
- Push vs Pull: Prometheus *pull* (scrape `/metrics`), StatsD/OTLP *push*. Chi tiết ở PART 5.

**3. Traces — request lifecycle**
- Bản chất: theo dõi 1 request xuyên qua nhiều service, cho thấy **causality** (tại sao cái này chạy sau cái kia).
- Cấu trúc: Trace = tập hợp Spans; Span = 1 operation có start/end, spanId, parentSpanId, attributes, events, status.
- Context propagation: traceId + spanId được mang theo HTTP header (`traceparent` theo W3C Trace Context) qua service boundaries.
- Sampling: 100% trace rất đắt; thường 1–10% + 100% cho lỗi.

**Ba trụ cột bổ sung cho nhau:** Metrics phát hiện *rằng* có sự cố (nhanh, rẻ) → Traces chỉ ra *chỗ nào* trong call chain (causality) → Logs cho *chi tiết* tại thời điểm đó (correlationId join với traceId). Không trụ nào thay thế được trụ khác.

### Internals

**Metrics collection:** Prometheus scrape mỗi `scrape_interval` (mặc định 15s) → dữ liệu ghi vào TSDB local (WAL trước, sau đó compact thành blocks 2h) → retention (mặc định 15 ngày) → **downsampling** (aggregate 5m, 1h) để query nhanh trên range dài.

**Log aggregation:** App ghi file/stdout → **shipper** (Filebeat/Fluent Bit) đọc, thêm metadata (pod, node) → **ingest** (Logstash/Vector) parse, filter, enrich → **index/store** (Elasticsearch/Loki/ClickHouse) → query (KQL/LogQL/SQL) → visualization.

**Distributed tracing:** SDK tạo span → context (traceId, spanId) được **inject** vào outgoing headers → service下游 **extract** → tạo child span → spans được batch export qua OTLP → collector xử lý, sampling, routing → backend assemble trace theo traceId → UI vẽ waterfall.

### Data flow (chuẩn)

```
Application (SDK/agent)
  → in-memory buffering + batching (không ghi đồng bộ từng event)
  → compression (gzip/zstd)
  → Collector (OpenTelemetry Collector / Prometheus / Filebeat)
  → Backend (Jaeger, Prometheus, Elasticsearch)
  → Storage (block storage, object storage)
  → Query engine
  → Visualization (Grafana, Kibana, Jaeger UI)
```

**Backpressure:** khi backend chậm, buffer đầy → hệ thống phải chọn: *drop telemetry* (giữ app sống) hay *block app* (giữ telemetry, kill performance). Production chọn drop có kiểm soát + alert "đang drop".

### Memory / Performance

| Signal | Overhead CPU (định tính) | Memory | Network | Storage |
|---|---|---|---|---|
| Metrics | Thấp (counter++ / histogram observe) | ~vài KB/metric family | Rất thấp (scrape định kỳ) | Rất thấp (MB–GB/tháng) |
| Structured logs | Trung bình (serialize JSON) | Buffer theo batch | Cao nhất | Cao nhất (GB–TB/ngày) |
| Traces | Trung bình (tạo span, context) | Theo số span đang mở | Trung bình (batch export) | Trung bình–cao |

Instrumentation overhead thực tế: auto-instrumentation HTTP + DB thường < 2–5% CPU. Nhưng **cardinality explosion** có thể biến mọi thứ thành thảm họa (PART 8).

### Giả định (assumptions — chỗ hay vỡ nhất)

1. **Clock synchronization (NTP):** span start/end dựa vào wall clock. Nếu 2 server lệch 200ms → span "âm", latency sai. Cần chrony + monitoring clock skew.
2. **Network reliability cho telemetry export:** giả định export thành công; thực tế hay partition. Phải có retry + buffer.
3. **Storage capacity cho retention:** 7 ngày log khác 7 năm log — retention policy phải là quyết định có chủ đích.
4. **Query performance:** cardinality cao → query timeout. Phải budget được.
5. **Context propagation hoàn chỉnh:** nếu 1 service không truyền header → trace đứt gãy, mọi giả định còn lại vô nghĩa.

---

## PART 5 – Deep Technical Exploration

### Architecture patterns

**Agent-based vs Agentless:**
- *Agent-based* (sidecar/daemonset: Filebeat, OTel Collector): control cao, enrich metadata (pod, node), tốn resource per-node. Chuẩn cho Kubernetes.
- *Agentless* (app push thẳng lên SaaS): đơn giản, ít thành phần, phụ thuộc network path từ app → vendor.

**Centralized vs Decentralized aggregation:**
- Centralized: 1 pipeline cho tất cả — dễ quản trị nhưng thành điểm lỗi chung (single point of failure).
- Decentralized (per-team pipeline): resilient hơn, nhưng mỗi team tự vận hành → drift về mặt chuẩn.

**Push vs Pull cho metrics:**
- *Pull* (Prometheus): target discovery qua service discovery (K8s, Consul), health check miễn phí (down = target down), khó qua firewall NAT.
- *Push* (StatsD, Pushgateway, OTLP): đi xuyên NAT/firewall, tốt cho batch jobs ngắn ngủi, nhưng collector phải sống và discovery khó hơn.

**Sync vs Async log shipping:**
- Sync (write trực tiếp lên network): an toàn dữ liệu, nhưng network chậm → block event loop → *observability làm sập chính service được observability*.
- Async (buffer local → ship): app không block, rủi ro mất log khi crash trước khi flush.

### Algorithms

**Sampling strategies:**
- **Head-based:** quyết định *ngay khi trace bắt đầu* (probabilistic 1%). Đơn giản, overhead thấp, nhưng trace hiếm/đau lòng (lỗi, slow request) có thể bị bỏ.
- **Tail-based:** chờ trace hoàn thành rồi mới quyết định dựa trên tổng duration/status/error. Giữ đúng "interesting traces", nhưng cần collector buffer đủ trace (memory cao, latency cao hơn).
- **Adaptive:** đổi rate theo load — cao khi traffic thấp, giảm khi peak. Tối ưu cost/visibility, tuning phức tạp.

**Rate limiting telemetry:** token bucket phía SDK — khi vượt quota, drop log/trace nhưng **vẫn giữ metric counter** `telemetry_dropped_total` để biết mình đang mù.

**Compression:** gzip (phổ biến, CPU trung bình), zstd (ratio tốt hơn, nhanh hơn), snappy (rất nhanh, ratio kém hơn) — dùng cho OTLP/HTTP và log batch.

**Time-series compression:** Prometheus dùng Gorilla-style XOR delta encoding cho giá trị float; **delta-of-delta** cho timestamp — kết quả ~1–2 byte/point. Đây là lý do metrics rẻ hơn logs nhiều bậc.

### Data structures

- **Ring buffer** cho in-memory metric aggregation: O(1) update, cố định memory, không GC pressure.
- **Bloom filter** cho log deduplication (phát hiện log lặp do retry) — false positive chấp nhận được.
- **Skip list / LSM-tree** (LevelDB, RocksDB) cho time-series index: append nhanh, range query tốt.
- **Columnar storage** (ClickHouse, Parquet): query `avg(latency)` trên 1TB chỉ đọc cột cần — nhanh hơn row-based 10–100×.

### Concurrency considerations

- **Thread-safe metric updates:** Node.js single-threaded nên counter++ an toàn về race, nhưng Prometheus client vẫn cần atomic khi có worker threads. Java dùng `LongAdder` thay vì `AtomicLong` khi contention cao.
- **Async log writing + backpressure:** logger phải có bounded queue; đầy thì drop-and-count, không được grow vô hạn (memory leak).
- **Context propagation trong async/await:** Node `AsyncLocalStorage` giữ context qua `await`; mất ALS → log mất correlationId. Đây là lỗi phổ biến nhất khi refactor sang worker threads hoặc callback style cũ.
- **Race conditions trong trace context:** `context.active()` phải được đọc *trong* span scope; extract/inject sai thứ tự → trace đứt.

### Failure handling

| Scenario | Hệ quả | Xử lý |
|---|---|---|
| Collector down | Telemetry tích tụ | Local buffer + retry có giới hạn, alert pipeline health |
| Buffer overflow | Mất dữ liệu | Drop policy: drop debug trước, giữ error; ghi counter mất mát |
| Network partition | Partial blind spot | Multi-region collector, graceful degradation |
| Storage full | Query fails, ingest fails | Retention policy tự động, volume alert trước 70% |
| Clock skew | Trace sai thứ tự | NTP monitoring + logical clock cho ordering |

**Data loss vs data delay:** một số hệ thống chấp nhận delay (buffer 30s) để batch cho rẻ; hệ thống compliance (payment audit) không chấp nhận mất — phải sync-write cho log audit riêng, tách khỏi log debug.

### Scalability

- **Horizontal scaling collectors:** stateless → thêm replica; OTel Collector supports load balancing exporter (theo traceId hash) để trace của cùng request về cùng backend.
- **Sharding TSDB:** Prometheus vertical có giới hạn → Thanos/Cortex/Mimir sharding theo tenant/series hash.
- **Log indexing at petabyte:** Elasticsearch sharding theo index; hoặc bỏ index (Loki) — "index chỉ metadata, query bằng grep" — chi phí giảm 10× nhưng query chậm.
- **Trace storage:** Giữ span hot1–3 ngày, sau đó aggregate thành service-dependency graph (không cần span chi tiết để vẽ service map).

### Advanced topics

- **OpenTelemetry + OTLP:** protocol thống nhất cho logs/metrics/traces, protobuf hoặc JSON over HTTP/gRPC. Collector có receiver → processor (batch, filter, memory limiter) → exporter.
- **Metric cardinality management:** pre-aggregation tại app, recording rules tại Prometheus, metric relabeling để drop label nguy hiểm.
- **W3C Trace Context:** header chuẩn `traceparent: 00-{traceId}-{spanId}-{flags}` — interop giữa mọi vendor.
- **Continuous profiling:** eBPF (Parca, Pyroscope) và async-profiler — tìm hot code path mà metrics không chỉ ra được. Đây là "pillars thứ 4".
- **RUM (Real User Monitoring):** đo latency từ trình duyệt user thật — khác với synthetic monitoring (probe chủ động từ ngoài vào).
- **Synthetic monitoring:** kiểm tra availability định kỳ từ nhiều region — phát hiện sự cố *trước khi* user phàn nàn, ngay cả khi traffic bằng 0.

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Three Pillars of Observability

```mermaid
flowchart TB
    subgraph Q["Câu hỏi cần trả lời"]
        Q1["CÓ sự cố không? (nhanh, rẻ)"]
        Q2["Ở ĐÂU / tại sao? (causality)"]
        Q3["CHI TIẾT lúc đó? (context)"]
    end

    subgraph P["Ba trụ cột"]
        M["METRICS<br/>aggregated time-series<br/>counter/gauge/histogram<br/>cardinality THẤP"]
        T["TRACES<br/>request lifecycle<br/>span + traceId + parent<br/>cho thấy causality"]
        L["LOGS<br/>discrete events<br/>structured JSON<br/>cardinality CAO"]
    end

    Q1 --> M
    Q2 --> T
    Q3 --> L

    M -->|"p99 tăng, alert fire"| T
    T -->|"trace tìm ra service chậm"| L
    L -->|"correlationId/traceId join"| T
    L -->|"error rate tăng -> metric"| M

    style M fill:#1f6feb,color:#fff
    style T fill:#d29922,color:#000
    style L fill:#3fb950,color:#000
```

**Giải thích:** Metrics là *đèn báo* — nhanh nhất, rẻ nhất, nhưng chỉ nói "đèn đỏ". Traces là *bản đồ đường đi* — chỉ ra service nào làm chậm. Logs là *hồ sơ chi tiết* — cho biết biến gì xảy ra trong span đó. Chúng *nối với nhau* qua ID chung (traceId nằm trong log, metric label có thể mang route).

### Sơ đồ 2 — Observability Data Flow

```mermaid
flowchart LR
    A["Application<br/>SDK / Agent"] -->|"batch + compress"| B["Local Buffer<br/>bounded queue"]
    B -->|"retry khi lỗi"| C["Collector<br/>OTel / Prometheus / Filebeat"]
    C -->|"processing:<br/>batch · filter · memory-limiter"| D["Backend"]
    D --> E["Storage<br/>TSDB / ES / S3"]
    E --> F["Query Engine<br/>PromQL / LogQL / SQL"]
    F --> G["Dashboard & Alert<br/>Grafana / Kibana"]

    B -.->|"buffer FULL"| H["Drop policy<br/>+ telemetry_dropped_total"]
    C -.->|"collector DOWN"| B
    H -.-> G
```

**Giải thích điểm failure:** (1) buffer đầy → drop nhưng phải *đếm* được drop; (2) collector chết → buffer giữ tạm, hết hạn thì mất; (3) mọi arrow đều là network — mỗi nơi là một nơi có thể partition. Design phải có retry + alert cho chính pipeline observability ("đang mù thì phải biết mình đang mù").

### Sơ đồ 3 — Distributed Trace Example

```mermaid
sequenceDiagram
    participant U as User
    participant G as API Gateway
    participant A as Order Service
    participant B as Payment Service
    participant D as Database

    U->>G: POST /checkout (traceparent: T1)
    activate G
    G->>A: POST /orders (trace T1, span S1→S2)
    activate A
    A->>D: SELECT inventory
    activate D
    D-->>A: 12ms
    deactivate D
    A->>B: authorize payment (span S2→S3)
    activate B
    B-->>A: OK (85ms)
    deactivate B
    A-->>G: 201 (total 130ms)
    deactivate A
    G-->>U: 201
    deactivate G

    Note over A,B: traceId T1 xuyên suốt;<br/>mỗi arrow là 1 span có parent-child
```

**Cách đọc waterfall trong Jaeger:** width của mỗi span = duration; span cha ≥ span con; khoảng trống giữa 2 span con = time "nghỉ" của cha (queue, serialization, retry). Latency 130ms = 12 (DB) + 85 (payment) + ~33 (còn lại) — *đó* là root cause visibility.

### Sơ đồ 4 — Monitoring Architecture (Prometheus + Alertmanager + Grafana)

```mermaid
flowchart TB
    subgraph Targets["Scrape Targets"]
        S1["Service A :3000/metrics"]
        S2["Service B :3000/metrics"]
        S3["Node Exporter"]
        S4["Kubernetes pods"]
    end

    Targets -->|"scrape every 15s (pull)"| P["Prometheus TSDB<br/>WAL → blocks 2h<br/>retention 15d"]

    P --> RR["Recording rules<br/>pre-aggregate: avg_over_time"]
    P --> AR["Alerting rules<br/>expr: rate(errors[5m]) > 0.05"]

    RR --> G["Grafana<br/>dashboards · SLO · burn-rate"]
    AR --> AM["Alertmanager<br/>grouping · dedup · silencing<br/>routing: Slack / PagerDuty"]
    AM --> On["On-call Engineer"]

    subgraph DR["Multi-region / HA"]
        P2["Prometheus replica"]
        T["Thanos / Mimir<br/>object storage + query fan-out"]
    end
    P --> T
    P2 --> T
    T --> G
```

**Giải thích:** *Pull* nghĩa là Prometheus chủ động gọi — target chết = scrape fail = alert. *Recording rules* chuyển query phức tạp thành series đã tính sẵn (dashboard load nhanh). *Alertmanager* xử lý grouped/dedup/silence — đây là vũ khí chống alert fatigue (PART 8).

### Sơ đồ 5 — Log Aggregation Pipeline

```mermaid
flowchart LR
    A["App<br/>ghi stdout JSON"] --> B["Filebeat / Fluent Bit<br/>tail file · add pod/node metadata"]
    B --> C["Logstash / Vector<br/>parse JSON · filter · enrich · drop debug"]
    C -->|"batch + gzip"| D{"Chọn storage"}

    D --> E["Elasticsearch<br/>full-text index<br/>rich query · đắt"]
    D --> F["Loki<br/>index metadata only<br/>LogQL · rẻ"]
    D --> G["S3 / Cold storage<br/>Parquet · 7 năm · audit"]

    E --> H["Kibana / Grafana<br/>query + dashboard"]
    F --> H
    G -->|"query hiếm"| I["Athena / ClickHouse"]

    C -.->|"rate limit"| J["Log volume metric<br/>alert khi spike"]
```

**Giải thích:** *parse* biến string thành field query được; *filter* loại noise (health-check 200) trước khi tốn tiền index; *enrich* thêm k8s metadata. Quyết định storage là quyết định **chi phí vs query power** — xem bảng trade-off PART 9.

---

## PART 7 – Real-World Engineering

### Tình huống 1 — Payment Processing System

**Yêu cầu:** PCI-DSS compliance, audit trail 7 năm, transaction tracing end-to-end.

**Giải pháp:**
- **Logs:** structured JSON, field `card_last4` thay vì PAN đầy đủ; redact ở tầng logger (như ví dụ PART 3). Audit log ghi **append-only, đồng bộ** (không buffer) — PCI yêu cầu không được mất.
- **Metrics:** `payment_success_rate`, `payment_latency_seconds` (histogram), `payment_amount_total` (counter theo currency).
- **Traces:** span cho từng bước: `checkout.create` → `payment.authorize` → `bank.callback` → `ledger.write`.

**Production setup:**
- Elasticsearch cluster riêng cho audit logs (hot 30 ngày, warm 1 năm, frozen/S3 7 năm) — *tách* khỏi log debug thường để tuân thủ không đụng chi phí vận hành chung.
- Prometheus cho real-time metrics (retention 15 ngày + Thanos để query lịch sử).
- Jaeger/Tempo cho transaction tracing, sampling: **100% cho failed transactions**, 5% cho thành công.

**Alerting:**
| Điều kiện | Mức | Hành động |
|---|---|---|
| Payment failure rate > 1% (5m) | P1 | PagerDuty + runbook link |
| Latency p99 > 2s (10m) | P2 | Slack #payments-oncall |
| Trace sampling rate drop < planned | P3 | Ticket cho platform team |

### Tình huống 2 — High-Traffic E-commerce API (100K RPS, multi-region)

**Yêu cầu:** 100K RPS, global distribution, chi phí observability phải kiểm soát được.

**Giải pháp:**
- **Metrics:** request rate, error rate, latency percentiles — theo `region`, `route`, `status`. Cardinality kiểm soát: không thêm `user_id`.
- **Logs:** structured JSON, sampling 10% cho `info`, 100% cho `error`; ship cold log sang S3 (Parquet) sau 7 ngày.
- **Traces:** 1% head-based sampling + **100% cho lỗi** (dùng parent-based: nếu span lỗi thì force keep), 100% cho giao dịch > 10M VND.

**Production setup:**
- Prometheus **federation** mỗi region → global view qua Thanos.
- **Loki** cho log (chi phí ~10× rẻ hơn Elasticsearch vì không full-text index).
- **Tempo** cho trace (object storage, giá theo GB thay vì theo index).

**Alerting:** error rate spike → auto-scale; latency degradation theo region → shift traffic; regional outage → failover sang region dự phòng (alert từ synthetic probes, không chờ user report).

### Tình huống 3 — Microservices Migration (50+ services)

**Yêu cầu:** debug issue xuyên 50 services, correlation across boundaries.

**Giải pháp:**
- **OpenTelemetry SDK** trong *tất cả* services (cùng resource attributes: `service.name`, `team`, `tier`).
- **Correlation ID** trong HTTP headers + message headers (Kafka header cũng phải mang `traceparent` — đó là lỗi kinh điển: trace đứt ở message queue).
- **Service map** tự động từ span dependency (Jaeger/Tempo vẽ: service nào gọi service nào, error rate theo cạnh).

**Production setup:**
- OTel Collector DaemonSet (per-node) → central collector (per-region) → backend. Hai tầng để giảm chi phí egress.
- Grafana unified: một dashboard có tab Metrics / Traces / Logs, nhấp từ metric异常 → jump sang trace mẫu (correlated view).

**Alerting:** service dependency failure (cạnh trong service map error rate cao), cascading failure detection (nhiều service cùng error cùng lúc — dấu hiệu upstream), SLA breach prediction (error budget burn-rate 2-window: 1h và 6h như Google SRE Workbook).

---

## PART 8 – Failure Scenarios

### Lỗi 1 — Metric Cardinality Explosion

- **Nguyên nhân:** Developer thêm `user_id`, `session_id`, `request_id` làm label cho counter. 1M user → 1M series × mỗi metric.
- **Hậu quả:** Prometheus OOM, query timeout, storage cost tăng 100×, scrape vượt timeout → series bị drop (mù thêm).
- **Phát hiện:** `prometheus_tsdb_head_series` tăng đột biến; memory Prometheus tăng; query `count({__name__=~".+"})` báo hàng triệu.
- **Xử lý:** (1) drop label qua `metric_relabel_configs`; (2) thay per-user metric bằng histogram với label coarse; (3) dùng exemplar/traces để tra chi tiết user thay vì metric.
- **Prevention:** cardinality budget per metric; review label trong code review; cảnh báo khi series > ngưỡng.

### Lỗi 2 — Log Storm

- **Nguyên nhân:** Bug gây error log trong loop (ví dụ retry mỗi 10ms); hoặc dependency down → mỗi request log 50 dòng lỗi.
- **Hậu quả:** Disk full (container crash loop), pipeline overload, chi phí Elasticsearch phình, log của service *khác* bị nuốt.
- **Phát hiện:** Log volume spike alert; disk usage > 70%; ingest rate cao bất thường.
- **Xử lý:** (1) rate limit log production tại app (token bucket per logger); (2) log sampling (log 1/100 lỗi giống nhau + counter); (3) tắt debug trong production qua config.
- **Prevention:** Log level governance (mỗi service một config chuẩn); monitor `log_volume_bytes` per service.

### Lỗi 3 — Trace Context Loss

- **Nguyên nhân:** Service B quên `extract` context từ header; code dùng raw `fetch` thay vì instrumented client; async context mất khi chuyển sang `worker_threads` hoặc EventEmitter cũ; Kafka message không mang header.
- **Hậu quả:** Trace đứt thành mảnh — không thấy được end-to-end, đúng cái pain của PART 2.
- **Phát hiện:** Tỷ lệ traces có >1 span thấp; "root span mồ côi" nhiều; service map có cạnh đứt.
- **Xử lý:** (1) bật auto-instrumentation; (2) thêm manual span linking khi không propagation được; (3) CI test: assert header `traceparent` tồn tại khi gọi giữa 2 service.
- **Prevention:** OpenTelemetry auto-instrumentation mặc định; integration test kiểm tra propagation; quy tắc "mọi network client phải qua wrapper instrumented".

### Lỗi 4 — Clock Skew

- **Nguyên nhân:** VM suspend/resume, NTP bị chặn trong container, leap second, máy chưa sync sau khi restore snapshot.
- **Hậu quả:** Span duration âm; span cha ngắn hơn con; timeline sai; latency percentile sai; "trace về tương lai".
- **Phát hiện:** Query span với `duration < 0`; log timestamp lệch giữa services; alert `node_timex_offset_seconds`.
- **Xử lý:** (1) bật chrony/ntpdate trên mọi node + monitor offset; (2) dùng logical clock (span event sequence) cho ordering khi wall clock không tin được; (3) backend tự clamp timestamp sai.
- **Prevention:** NTP monitoring là metric bắt buộc; test đồng bộ sau khi provision.

### Lỗi 5 — Alert Fatigue

- **Nguyên nhân:** Threshold đặt theo cảm tính ("CPU > 80%!"), alert cho mọi warning, không có grouping, không có runbook, alert trên symptom thay vì cause.
- **Hậu quả:** Team mute channel; incident nghiêm trọng bị miss (đã xảy ra trong PART 2); on-call burnout.
- **Phát hiện:** >50% alert không cần hành động; alert-to-action ratio < 20%; time-to-acknowledge dài.
- **Xử lý:** (1) tune threshold theo historical data (không phải guess); (2) grouping + dedup trong Alertmanager; (3) mỗi alert phải có **runbook link** — nếu không viết được runbook thì không phải alert; (4) chuyển sang **SLO-based alerting** (burn rate) thay vì threshold.
- **Prevention:** Alert review định kỳ (xóa alert không ai từng hành động trong 30 ngày); đo *action rate* như một metric của chính hệ thống alerting.

### Lỗi 6 — Observability Pipeline Failure

- **Nguyên nhân:** Collector crash, network partition, storage full, config deploy sai (ví dụ đổi endpoint nhưng quên secret).
- **Hậu quả:** Data loss, blind spots đúng lúc cần nhất (incident xảy ra → không có data để debug).
- **Phát hiện:** **Đây là lỗi khó nhất vì chính công cụ quan sát bị mù.** Tín hiệu gián tiếp: metric `up{job="collector"}` = 0; gap trong timeline; `telemetry_dropped_total` tăng.
- **Xử lý:** (1) bounded buffer + backpressure policy; (2) collector multi-replica, multi-region; (3) graceful degradation: khi telemetry backend down, app vẫn chạy, buffer local rồi flush lại.
- **Prevention:** Monitor *chính* pipeline observability (meta-monitoring); chaos test: kill collector giữa incident drill; luôn có "cách debug khi observability chết" (ssh + journalctl + local log).

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — Logging Strategies

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|---|---|---|---|---|---|---|
| Structured JSON | Machine-parseable, queryable, join được với trace | Size lớn hơn text, khó đọc mắt thường | Medium | Medium | Medium | Production systems cần analytics |
| Plain text | Human-readable, nhỏ, nhanh | Khó parse, query hạn chế, hay vỡ format | Low | High | Low | Development, script đơn giản |
| Binary (protobuf) | Rất nhỏ, serialize nhanh | Không đọc được, cần tool riêng | High | Very High | Low | High-throughput, telemetry internal |

### Bảng 2 — Metrics Collection

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|---|---|---|---|---|---|---|
| Pull (Prometheus) | Đơn giản, service discovery, health check miễn phí | Network overhead, khó qua firewall NAT | Low | Medium | Low | Kubernetes, cloud-native |
| Push (StatsD) | Đi xuyên NAT/firewall | Cần collector sống, discovery khó | Medium | High | Medium | Legacy systems, batch jobs, multi-region |
| OTLP (OpenTelemetry) | Unified protocol cho 3 signals, efficient batch | Mới hơn, cần collector | Medium | Very High | Low | Modern multi-signal, avoid vendor lock-in |

### Bảng 3 — Distributed Tracing Sampling

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|---|---|---|---|---|---|---|
| 100% sampling | Visibility đầy đủ | Đắt, overhead cao, storage phình | Low | Low | Very High | Low-traffic, critical path, giai đoạn đầu |
| Fixed rate (1%) | Rẻ, dự đoán được | Bỏ sót lỗi hiếm/đau | Low | High | Low | High-traffic systems đã ổn định |
| Tail-based | Giữ đúng trace "interesting" (slow, error) | Collector buffer lớn, latency cao | High | Medium | Medium | Debugging, SLA monitoring |
| Adaptive | Tối ưu cost/visibility theo load | Rất khó tuning | Very High | Medium | Medium | Mature systems, platform team riêng |

### Bảng 4 — Storage Backends

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|---|---|---|---|---|---|---|
| Elasticsearch | Query giàu, full-text search mạnh | Rắt, tốn CPU/RAM, cluster phức tạp | Medium | Medium | Very High | Log analytics, compliance audit, query tùy ý |
| Loki | Rẻ (index metadata), model giống Prometheus | Không full-text, query chậm hơn | Low | High | Low | Log aggregation theo label, chi phí ưu tiên |
| ClickHouse | Columnar, analytics cực nhanh | Setup phức tạp, cần biết SQL sâu | High | Very High | Medium | High-volume analytics, tỷ lệ sự cố lớn |
| Tempo | Trace object-storage, giá theo GB | Không query full-text theo attribute | Medium | Medium | Low | Trace storage quy mô lớn, dùng chung Grafana |

**Nguyên tắc chọn:** bắt đầu từ *câu hỏi bạn cần trả lời* và *ngân sách*, không bắt đầu từ tool. Stack phổ biến cho team 20–50 services: **Prometheus + Grafana + Loki + Tempo + OTel Collector** (một vendor = Grafana stack, chi phí kiểm soát, open source) — hoặc **OpenTelemetry + bất kỳ backend nào** nếu muốn avoid lock-in.

---

## PART 10 – Hands-on Labs

### Lab 1 — Build Structured Logging System (Intermediate · 1 giờ)

**Problem:** Xây dựng logging system cho Node.js API với correlation tracking.

**Requirements:**
- JSON structured logs
- Auto-generate correlation ID cho mỗi request
- Context enrichment (user ID, request path, duration)
- Log level filtering qua env
- Sensitive data masking (credit card, password)

**Starter code (`lab1/index.ts`):**

```typescript
import express from "express";
import pino from "pino";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
const storage = new AsyncLocalStorage<{ correlationId: string }>();

const app = express();
app.use(express.json());

// TODO 2: correlation middleware — tạo correlationId, storage.run(...)

app.post("/login", (req, res) => {
  // TODO 3: log "login attempt" với email (mask), KHÔNG log password
  res.json({ ok: true });
});

app.get("/orders/:id", (req, res) => {
  // TODO 3: log request start/finish + duration
  res.json({ id: req.params.id });
});

// TODO 1: logger JSON + redact paths
// TODO 4: level filtering đã có sẵn qua LOG_LEVEL — verify nó hoạt động

app.listen(4000);
```

**Tasks:**
1. Setup Pino JSON logger + `redact` cho `body.password`, `body.cardNumber`.
2. Implement correlation ID middleware với `AsyncLocalStorage`.
3. Thêm request/response logging (path, method, status, durationMs).
4. Verify log level filtering (`LOG_LEVEL=warn` chỉ hiện warn/error).
5. Mask email (`a***@domain.com`) và card (`****1234`).

**Test cases:**
```bash
LOG_LEVEL=info npx tsx lab1/index.ts &
curl -s -X POST localhost:4000/login -H 'content-type: application/json' \
  -d '{"email":"minh@example.com","password":"secret","cardNumber":"4111111111111234"}'
# 1. Mỗi dòng stdout parse được bằng jq
# 2. Mọi dòng có correlationId
# 3. Không dòng nào chứa "secret" hay "4111111111111234"
# 4. LOG_LEVEL=warn: không thấy "login attempt" (info) nhưng thấy error
```

**Acceptance criteria:**
- [ ] Tất cả log là JSON hợp lệ (`jq -e .`)
- [ ] Correlation ID xuất hiện trong mọi log của cùng request
- [ ] Không có sensitive data trong output (grep không thấy password/PAN)
- [ ] Log level filtering hoạt động đúng

**Extension:** ghi ra file với rotation (`pino.destination` + `pino-roll`), thêm shipping sang Loki qua `pino-loki`.

**Hints:** Dùng `AsyncLocalStorage` thay vì truyền logger qua từng tham số — đó là pattern production.

---

### Lab 2 — Implement Metrics và Alerting (Advanced · 1.5 giờ)

**Problem:** Thêm comprehensive metrics cho e-commerce API và setup alerting.

**Requirements:** business metrics (orders/min, revenue, cart abandonment), technical metrics (request rate, error rate, latency percentiles), resource metrics, alerting rules.

**Starter code (`lab2/metrics.ts`):**

```typescript
import { Registry, Counter, Gauge, Histogram, collectDefaultMetrics } from "prom-client";
import express from "express";

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

// TODO 1: http_requests_total (counter, labels: method/route/status)
// TODO 2: http_request_duration_seconds (histogram, buckets hợp lý cho API)
// TODO 3: orders_total (counter, labels: status) + revenue_vnd_total (counter, labels: currency)
// TODO 4: cart_abandoned_total + active_sessions (gauge)

export const app = express();
// TODO 5: middleware đo latency + count
// TODO 6: route POST /checkout tạo order → inc orders_total{status="created"}, add revenue
// TODO 7: GET /metrics trả registry.metrics()
```

**Tasks:**
1. Thêm HTTP metrics (counter + histogram với bucket: 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5).
2. Business metrics: `orders_total{status}`, `revenue_vnd_total`.
3. Custom gauge: `active_sessions`, `cart_abandoned_total`.
4. Prometheus config scrape mỗi 10s.
5. Alertmanager rule (file `alerts.yml`):

```yaml
groups:
  - name: checkout
    rules:
      - alert: HighErrorRate
        expr: sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m])) > 0.05
        for: 2m
        labels: { severity: p1 }
        annotations:
          summary: "Error rate > 5% trong 2 phút"
          runbook_url: "https://wiki/runbook/high-error-rate"
      - alert: HighLatencyP99
        expr: histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket[5m]))) > 1
        for: 5m
        labels: { severity: p2 }
```

**Test cases:**
```bash
# Metric types đúng
curl -s localhost:3100/metrics | grep '^# TYPE'
# → counter cho requests/orders, histogram cho duration, gauge cho sessions
# Generate error rate > 5% trong 2 phút → alert phải fire
# Kiểm tra: curl -s localhost:9090/api/v1/rules | jq '.data.groups[].rules[].state' → "firing"
```

**Acceptance criteria:**
- [ ] Mọi metric có đúng labels, không có label cardinality cao (kiểm tra `count({__name__=~"http.*"})`)
- [ ] Alert fire trong < 3 phút khi vượt ngưỡng
- [ ] Grafana dashboard hiển thị: QPS, error rate, p99, orders/min
- [ ] Alert notification đến Slack/PagerDuty

**Extension:** SLO-based alerting (burn rate 1h/6h window như Google SRE Workbook), thêm alert runbook link cho từng alert.

**Hints:** `rate()` cho counter → tính per-second; `histogram_quantile(0.99, sum by (le) (rate(..._bucket[5m])))` cho p99.

---

### Lab 3 — Distributed Tracing với OpenTelemetry (Advanced · 2 giờ)

**Problem:** Implement end-to-end tracing cho microservices 3 tầng.

**Requirements:** API Gateway → Order Service → Payment Service; trace propagation qua HTTP; DB span; visualize trong Jaeger.

**Starter: 3 services** (`lab3/gateway.ts`, `lab3/order.ts`, `lab3/payment.ts`) — mỗi service có file `tracing.ts` như ví dụ PART 3 (đổi `service.name` tương ứng).

**Tasks:**
1. Setup OTel SDK trong mỗi service (3 file `tracing.ts`).
2. HTTP auto-instrumentation (`getNodeAutoInstrumentations()`).
3. Manual span cho business logic: `order.validate`, `payment.authorize`.
4. Context propagation: gateway gọi order, order gọi payment — dùng instrumented `http` module (auto inject `traceparent`).
5. `docker run jaeger` + cấu hình OTLP exporter.
6. Visualize: gọi `POST /checkout` trên gateway → tìm trace trong Jaeger.

**Starter code cho manual span (order service):**

```typescript
import { trace, SpanKind, SpanStatusCode } from "@opentelemetry/api";
const tracer = trace.getTracer("order-service");

export async function validateOrder(order: { id: string; items: number }) {
  return tracer.startActiveSpan("order.validate", { kind: SpanKind.INTERNAL }, async (span) => {
    try {
      if (order.items <= 0) throw new Error("empty order");
      span.setAttribute("order.id", order.id);
      span.setAttribute("order.items", order.items);
      return true;
    } catch (e) {
      span.recordException(e as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw e;
    } finally {
      span.end();
    }
  });
}
```

**Test cases:**
```bash
# 1. Trace completeness: 1 traceId có span của CẢ 3 services
#    Jaeger UI: service filter = "All services" → trace phải list gateway, order, payment
# 2. Span hierarchy: payment span là child của order span
# 3. Context propagation: header traceparent giữa các service giống nhau (xem log outgoing headers)
# 4. Error: gọi với items=0 → trace đỏ, span order.validate có ERROR status
# 5. DB span: nếu instrument pg/mysql, thấy span "pg.query"
```

**Acceptance criteria:**
- [ ] Trace visible trong Jaeger, đủ 3 services
- [ ] Waterfall đúng: gateway > order > payment, duration cha ≥ con
- [ ] Database call xuất hiện trong trace
- [ ] Error hiển thị trong trace (tag đỏ)
- [ ] TraceId duy nhất cho mỗi request (gọi 5 lần → 5 trace khác nhau)

**Extension:** tail-based sampling qua OTel Collector (`tail_sampling` processor: giữ 100% error + trace > 500ms); trace-based alerting (alert khi `payments` span error rate cao).

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer cần làm được
- Implement logging, metrics, tracing trong service mình sở hữu (như 3 ví dụ PART 3).
- Debug issue using observability tools: từ alert → dashboard → trace → log.
- Viết query (PromQL/LogQL) để analyze; tạo dashboard cho team.
- Biết các lỗi thường gặp (PART 8) và cách tránh khi viết code.

### Staff Engineer cần sâu hơn
- **Design observability strategy cho cả hệ thống** — không phải mỗi team tự chọn tool.
- Chọn architecture pattern: centralized vs federated, pull vs push, self-hosted vs SaaS.
- **Optimize cost:** storage tier, sampling rate, cardinality budget — observability bill tăng theo O(service × traffic), phải quản trị như database bill.
- Define **SLIs/SLOs và error budgets** — đây là ngôn ngữ chung giữa engineering và business.
- Mentor team: review label cardinality, review alert quality, review log level.
- Balance visibility vs cost: đủ để debug, không đủ để phá ngân sách.

### Principal Engineer quan tâm chiến lược
- **Observability platform strategy:** build vs buy; multi-vendor để avoid lock-in (OpenTelemetry là mỏ neo standards).
- **Compliance:** audit trails, retention policy (7 năm cho payment), data residency.
- **Organizational impact:** on-call burden (mỗi alert quality kém = burnout), incident response time, postmortem culture.
- **Standards contribution:** đóng góp OpenTelemetry community, internal RFC cho observability standards.
- **Cross-team standards:** 1 convention cho service.name, 1 convention cho labels, 1 convention cho alert severity.

### Quyết định kiến trúc (Principal-level)
| Quyết định | Cân nhắc |
|---|---|
| Centralized vs federated monitoring | Control vs resilience; team nào vận hành |
| OSS vs Commercial | Cost vs operational burden vs support |
| Sampling strategy | Cost vs visibility — quyết định phải có chủ đích, có đo lường |
| Data retention | Compliance yêu cầu vs chi phí — tiered retention |
| Self-hosted vs SaaS | Team SRE có đủ bandwidth không |

### Ảnh hưởng đa-team
- Standardize observability practices: cùng logging schema, cùng label convention, cùng alert severity.
- Shared tooling và infrastructure (platform team) — tránh 50 team tự build 50 pipeline.
- On-call rotation design: alert phải actionable thì on-call mới sustainable.
- Incident management + **blameless post-mortem** culture — observability phục vụ learning, không phục vụ đổ lỗi.

### Trade-offs tổ chức
| Lựa chọn | Ánh sáng | Bóng tối |
|---|---|---|
| Invest observability vs feature | MTTR giảm, engineer tự tin release | Feature chậm short-term — phải giải thích ROI |
| Central platform team vs embedded | Consistency, chuyên môn sâu | Team xa user, có thể xây thứ nobody dùng |
| Standardization vs autonomy | Giảm cognitive load | Team bị ràng buộc, chậm thử nghiệm |
| Short-term cost vs long-term maintainability | Tiết kiệm ngay | Technical debt observability — mù khi scale |

---

## PART 12 – Knowledge Assessment

> **Không có đáp án ở đây.** Viết câu trả lời của bạn, đối chiếu với PART 4–9 và lab đã làm.

### A. 5 câu hiểu biết

1. Phân biệt **monitoring** và **observability**. Cho ví dụ cụ thể khi nào cần cái nào.

2. So sánh 3 trụ cột của observability (logs, metrics, traces). Khi nào dùng cái nào? Trade-offs của từng cái?

3. Giải thích **context propagation** trong distributed tracing. Tại sao nó quan trọng? Điều gì xảy ra khi một service trong chuỗi 8 service không propagate?

4. **Metric cardinality** là gì? Tại sao nó nguy hiểm? Làm sao để quản lý? Cho ví dụ label gây nổ cardinality.

5. So sánh **pull model (Prometheus)** và **push model (StatsD)**. Khi nào dùng cái nào? Ví dụ hệ thống phải dùng push?

### B. 3 câu phân tích tình huống

1. Hệ thống 100 services, mỗi service generate 1GB logs/ngày → storage cost quá cao. Bạn làm gì để giảm cost mà **vẫn giữ khả năng debug**? Liệt kê thứ tự các biện pháp và trade-off của từng biện pháp.

2. Alert fatigue: team ignore 80% alerts, một incident nghiêm trọng bị miss. Bạn **redesign** alerting strategy như thế nào? (Gợi ý: nghĩ về symptom vs cause, SLO burn rate, alert review process, metric cho chính hệ thống alerting.)

3. Distributed trace cho thấy latency cao nhưng không rõ service nào bottleneck; sampling 1% quá thấp để debug. Bạn làm gì? So sánh tail-based sampling vs tăng head-based rate vs dùng exemplars/metrics để khoanh vùng trước.

### C. 2 câu thiết kế hệ thống

1. **Thiết kế observability stack** cho e-commerce platform: 50 microservices, 1M RPS, global distribution. Bao gồm logging, metrics, tracing, alerting, dashboards. Xem xét: cost, scalability, compliance (payment audit 7 năm). Trình bày: kiến trúc, công cụ, sampling/retention policy, cách estimate chi phí.

2. **Thiết kế SLO-based alerting** cho payment processing service. Define SLIs, SLOs, error budgets, alerting rules. Làm sao balance giữa sensitivity và false positives? Kể cả cách dùng error budget để ra quyết định release.

### D. 1 bài tổng hợp (Principal-level)

Bạn được hire làm Principal Engineer cho startup đang scale nhanh. Họ có 20 microservices, dùng CloudWatch cho *mọi thứ*. Cost tăng nhanh, visibility kém, incident response chậm. Sếp muốn bạn build observability strategy mới trong 6 tháng. Trình bày kế hoạch:

1. **Assess current state** — bạn đo lường gì, phỏng vấn ai, mất bao lâu?
2. **Define goals & success metrics** — MTTR? coverage? cost/service? alert quality?
3. **Choose tools & architecture** — và giải thích vì sao chọn, trade-off là gì.
4. **Migration từ CloudWatch không downtime** — strangler pattern cho observability? dual-write? theo dõi nào trước?
5. **Train team & establish practices** — conventions, review process, on-call.
6. **Measure ROI của observability investment** — làm sao chứng minh với CFO?

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| Q1 | Observability là gì? | Khả năng hiểu trạng thái **bên trong** hệ thống từ **bên ngoài** thông qua outputs (logs, metrics, traces). Là property của hệ thống, không phải tool. Khác monitoring: monitoring biết *khi nào* có vấn đề, observability hiểu *tại sao*. |
| Q2 | Three Pillars of Observability? | **Logs** (discrete events, chi tiết, đắt), **Metrics** (aggregated time-series, trend, rẻ), **Traces** (request lifecycle, causality). Logs cho chi tiết, metrics cho trends, traces cho nguyên nhân. |
| Q3 | Structured logging là gì? | Log có cấu trúc (JSON/key-value) thay vì plain text → machine-parseable, queryable. Ví dụ: `{"level":"error","msg":"DB timeout","correlation_id":"abc123"}`. |
| Q4 | Metric cardinality là gì? | Số tổ hợp unique của metric labels. High cardinality (label `user_id`) gây nổ memory, query timeout, storage phình. Solution: drop label cao, dùng histogram, exemplar thay vì per-entity metric. |
| Q5 | Distributed tracing là gì? | Theo dõi request lifecycle qua nhiều services. Trace = tập spans; mỗi span = 1 operation (spanId, parentSpanId, start/end). Giúp debug latency và hiểu dependencies. |
| Q6 | Context propagation là gì? | Cơ chế truyền trace context (traceId, spanId) qua service boundaries, thường qua HTTP header `traceparent` (W3C Trace Context). Quan trọng để nối các span thành trace hoàn chỉnh. |
| Q7 | Sampling strategies? | **Head-based** (quyết định lúc trace bắt đầu, rẻ, dễ bỏ sót), **Tail-based** (quyết định khi trace xong, giữ trace interesting, đắt buffer), **Adaptive** (đổi theo load). Trade-off: cost vs visibility. |
| Q8 | SLI, SLO, SLA là gì? | **SLI** = Service Level Indicator (metric đo health, vd success rate). **SLO** = target cho SLI (vd 99.9%). **SLA** = contract với customer, có penalty nếu miss SLO. Error budget = 1 − SLO. |
| Q9 | Alert fatigue là gì? | Team ignore alerts vì quá nhiều false positive → incident thật bị miss. Solution: tune threshold, grouping, runbook bắt buộc, SLO burn-rate alerting, đo alert action rate. |
| Q10 | OpenTelemetry là gì? | Framework observability neutral về vendor (CNCF), cung cấp SDK, APIs và protocol **OTLP** cho logs/metrics/traces. Industry standard → tránh vendor lock-in. |

---

## PART 14 – Summary & Completion Criteria

### Core concepts
- **Observability = logs + metrics + traces** — property của hệ thống, không phải mua tool là xong.
- **Structured logging** với context enrichment (correlationId qua AsyncLocalStorage).
- **Metric types:** counter (tích lũy), gauge (snapshot), histogram (phân phối → percentile), summary (client-side, khó aggregate).
- **Distributed tracing** với context propagation (W3C `traceparent`) và span hierarchy.
- **Sampling strategies** để balance cost/visibility (head/tail/adaptive).
- **SLI/SLO/SLA + error budget** là ngôn ngữ chung giữa kỹ thuật và kinh doanh.
- **Alerting best practices:** symptom-based, SLO burn rate, grouping, runbook — tránh alert fatigue.

### Key takeaways
1. Observability là property của hệ thống — **design for debuggability từ đầu**, không phải afterthought.
2. Ba trụ cột **bổ sung cho nhau**, không thay thế nhau; nối với nhau bằng ID chung (traceId/correlationId).
3. Balance **visibility vs cost**: sampling, retention, cardinality — ba đòn bẩy chi phí lớn nhất.
4. **Standardize across teams** để giảm cognitive load — 50 team tự chọn 50 tool = 50 kiểu mù.
5. Invest vào **observability platform**, không phải point solutions rời rạc.
6. **Culture matters:** blameless post-mortems, on-call sustainable, meta-monitoring cho chính pipeline quan sát.
7. Quan sát cả **chính hệ thống quan sát** — collector chết thì phải biết mình đang mù.

### Checklist tự đánh giá

- [ ] Giải thích được 3 pillars của observability và trade-off từng cái
- [ ] Implement structured logging với correlation ID (Lab 1)
- [ ] Setup Prometheus metrics — counter, gauge, histogram — và đọc được PromQL (Lab 2)
- [ ] Implement distributed tracing với OpenTelemetry, xem trace trong Jaeger (Lab 3)
- [ ] Thiết kế sampling strategy cho hệ thống high-traffic (chọn head/tail/adaptive và giải thích vì sao)
- [ ] Define SLIs/SLOs + error budget cho một service
- [ ] Viết alerting rules theo SLO burn rate, tránh alert fatigue
- [ ] Tạo Grafana dashboard cho service health (QPS, error rate, p99)
- [ ] Debug được 1 production issue bằng cách kết nối metrics → traces → logs
- [ ] Thiết kế observability architecture cho microservices system (PART 12C)
- [ ] Ước lượng và optimize observability cost (storage, compute, network)
- [ ] Mentor team về observability best practices (label convention, alert review, log level governance)

---

**Bài trước:** [Lesson 28 — Rate Limiting and Throttling](./lesson_28.md) — bảo vệ hệ thống trước traffic xấu.
**Bài sau:** [Lesson 30 — Microservices Architecture Patterns](./lesson_30.md) — khi service nhân lên, observability là điều kiện sống còn để quản lý complexity.

*References: OpenTelemetry Documentation (opentelemetry.io), Prometheus Documentation (prometheus.io/docs), Google SRE Workbook (sre.google/sre-book/table-of-contents), Distributed Tracing paper (Sigelman et al., Dapper, Google 2010), Grafana Loki/Tempo documentation.*
