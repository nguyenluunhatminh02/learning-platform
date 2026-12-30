# Lesson 31: Service Discovery & API Gateway — Điều phối giao thông Microservices như Netflix, Airbnb

> **Stage 05 | Microservices | Lesson 31**
> Ngôn ngữ: Tiếng Việt · Code: Java 17, TypeScript/Node.js
> Estimated time: 120–150 phút

---

## PART 1 – Learning Objectives

**Tên bài:** Service Discovery & API Gateway — Điều phối giao thông Microservices như Netflix, Airbnb
**Module:** Microservices (Stage 05), Lesson 31

**Objectives — sau bài này bạn có thể:**

1. Giải thích Service Discovery là gì, và tại sao hardcode IP/port là "tội lỗi" trong microservices.
2. Phân biệt **Client-side vs Server-side Discovery**, **Self-Registration vs Third-party Registration** (Eureka, Consul, Zookeeper, Kubernetes DNS).
3. Thiết kế API Gateway với các năng lực cốt lõi: routing, aggregation, auth, rate limiting, circuit breaker.
4. Chạy được demo: Spring Cloud Netflix Eureka + Spring Cloud Gateway (Java 17), hoặc registry tự viết kiểu Consul-lite + Express proxy (TypeScript/Node.js).
5. Nhận biết failure modes: stale registry, split-brain, gateway SPOF, thundering herd — và biết metric nào phát hiện từng loại.

**Prerequisites:** Lesson 30 (Microservices Architecture Patterns), networking cơ bản (HTTP, DNS, TCP), REST API, Docker basics.

**Liên hệ bài trước/sau:**
- **Trước — Lesson 30 (Architecture Patterns):** bạn đã biết *cấu trúc* của hệ thống (API-first, database-per-service, saga…). Bài đó vẫn giả định "service A gọi service B bằng cách nào" là câu hỏi chưa trả lời.
- **Bài này (31):** runtime wiring — làm sao A *tìm ra* B khi B thay đổi địa chỉ liên tục, và làm sao client bên ngoài đi vào hệ thống qua một cửa sổ ổn định duy nhất.
- **Sau — Lesson 32 (Event-Driven Communication):** khi request/response qua gateway không còn phù hợp (fan-out lớn, async), messaging thay thế. Bài 31 cung cấp "hình ảnh đồng bộ" để bài 32 so sánh.

---

## PART 2 – Problem First

### Tình huống mở bài

Team fintech có **40 microservice**. 2h sáng, dev deploy `payment-service` container mới. IP đổi từ `10.0.1.5` → `10.0.1.19`. Gateway (cấu hình tĩnh trỏ IP cũ) vẫn routing tới `10.0.1.5`:

- **5% giao dịch thanh toán fail liên tục trong 12 phút** (connection refused trên pod đã bị terminate).
- Ước tổn thất ~**$47k GMV** cộng dồn (chưa kể refund/support).
- Blame nhau giữa team SRE ("sao không health-check?") và team Payment ("sao gateway không tự cập nhật?").

### Câu hỏi Socratic mở bài

> **"Làm sao `order-service` biết `payment-service` đang sống ở đâu, khi container chết đi sống lại với IP khác mỗi lần deploy?"**

Hãy dừng 60 giây và tự trả lời trước khi đọc tiếp. Gợi ý ba hướng bạn có thể đã nghĩ tới:

1. *Cấu hình lại mỗi lần deploy* — 40 service × N instance, con người không scale được, và rollback config cũng mất thời gian.
2. *Dùng DNS* — "payment-service.internal" nghe ổn, nhưng DNS cache thì sao? Health check ai làm? Metadata (version, zone) ở đâu?
3. *Một danh bạ trung tâm mà ai cũng hỏi* — chính là **service registry**. Nhưng danh bạ đó chết thì sao? Ai đăng ký, ai xóa, ai kiểm tra "số này còn dùng được không"?

### Yêu cầu kỹ thuật ẩn (hidden requirements)

- **Service location phải dynamic** — tên service là contract, IP/port là chi tiết triển khai (implementation detail).
- **Health phải được verify** — có tên trong danh bạ ≠ còn sống.
- **Entry point duy nhất cho client (web/mobile) phải ổn định** — app không thể đổi base URL mỗi lần backend deploy → cần **API Gateway**.

### Kết quả học tập kỳ vọng

Sau khi tự "mô phỏng registry trong đầu" ở trên, bạn sẽ thấy tool (Eureka/Consul/K8s DNS) chỉ là **triển khai cụ thể** của một ý tưởng đã tồn tại từ DNS, Service Locator pattern, và cả… danh bạ điện thoại.

---

## PART 3 – Runnable Code First

### Code A (Java 17): Eureka Server + 2 service + routing

Cấu trúc module:

```
eureka-demo/
├── eureka-server/     (port 8761)
├── order-service/     (port 8081)
└── payment-service/   (port 8082)
```

**1. `eureka-server/src/main/java/com/demo/EurekaServerApplication.java`**

```java
package com.demo;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cloud.netflix.eureka.server.EnableEurekaServer;

@SpringBootApplication
@EnableEurekaServer
public class EurekaServerApplication {
    public static void main(String[] args) {
        SpringApplication.run(EurekaServerApplication.class, args);
    }
}
```

`eureka-server/src/main/resources/application.yml`:

```yaml
server:
  port: 8761
eureka:
  client:
    register-with-eureka: false   # server không tự đăng ký chính nó (đơn node)
    fetch-registry: false
  server:
    enable-self-preservation: false   # CHỈ cho môi trường dev; production giữ true
```

**2. `payment-service` (port 8082) — service được "tìm kiếm"**

```java
package com.demo.payment;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cloud.client.discovery.EnableDiscoveryClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import java.util.Map;

@SpringBootApplication
@EnableDiscoveryClient
public class PaymentServiceApplication {
    public static void main(String[] args) {
        SpringApplication.run(PaymentServiceApplication.class, args);
    }

    @RestController
    static class PaymentController {
        @GetMapping("/api/payments/{id}")
        public Map<String, Object> getPayment(@PathVariable String id) {
            return Map.of(
                "paymentId", id,
                "status", "CAPTURED",
                "amountCents", 129900,
                "instance", System.getProperty("server.port", "8082")
            );
        }
    }
}
```

**3. `order-service` (port 8081) — gọi theo TÊN, không theo IP**

```java
package com.demo.order;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cloud.client.discovery.EnableDiscoveryClient;
import org.springframework.cloud.client.loadbalancer.LoadBalanced;
import org.springframework.context.annotation.Bean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;

@SpringBootApplication
@EnableDiscoveryClient
public class OrderServiceApplication {
    public static void main(String[] args) {
        SpringApplication.run(OrderServiceApplication.class, args);
    }

    @Bean
    @LoadBalanced  // biến "payment-service" thành danh sách instance + LB
    RestClient.Builder restClientBuilder() {
        return RestClient.builder();
    }

    @RestController
    static class OrderController {
        private final RestClient rest;

        OrderController(RestClient.Builder builder) {
            // URL host là TÊN SERVICE — LoadBalancer interceptor resolve sau
            this.rest = builder.baseUrl("http://payment-service").build();
        }

        @GetMapping("/orders/{id}")
        public Map<String, Object> getOrder(@PathVariable String id) {
            @SuppressWarnings("unchecked")
            Map<String, Object> payment = rest.get()
                .uri("/api/payments/{id}", id)
                .retrieve()
                .body(Map.class);
            return Map.of("orderId", id, "payment", payment);
        }
    }
}
```

**Cách chạy** (3 terminal, hoặc docker-compose 3 container):

```bash
cd eureka-server   && ./mvnw spring-boot:run   # terminal 1
cd payment-service && ./mvnw spring-boot:run   # terminal 2
cd order-service   && ./mvnw spring-boot:run   # terminal 3

curl localhost:8081/orders/42
```

**Expected output:**

```
# Log Eureka (terminal 1):
Registered instance PAYMENT-SERVICE/10.0.x.x:8082
Registered instance ORDER-SERVICE/10.0.x.x:8081

# curl:
{"orderId":"42","payment":{"paymentId":"42","status":"CAPTURED","amountCents":129900,"instance":"8082"}}
```

**Giải thích từng bước (đúng pipeline):**

1. **Register:** mỗi service khởi động → POST instance info (tên, IP, port, metadata) vào Eureka server.
2. **Heartbeat:** mỗi **30s** (`leaseRenewalIntervalInSeconds`) client renew lease. Server set `lastRenewalTime`.
3. **Discovery client resolve:** `RestClient` gọi `payment-service` → interceptor hỏi local cache `List<InstanceInfo>` (cache refresh mỗi 30s, **không** hỏi server mỗi request).
4. **Load balancer chọn instance:** `SpringCloudLoadBalancer` áp dụng round-robin (default) → chọn 1 instance healthy → replace host:port → gửi HTTP.

**Cách kiểm tra (tự tay chứng minh internals):**

```bash
# Kiểm tra 1: kill payment-service → observe fail sau khi registry purge
kill %2                     # hoặc Ctrl+C terminal payment
curl localhost:8081/orders/42   # sau ~60-90s: lỗi (no instance) — trước đó có thể vẫn fail nhanh nhờ TCP error

# Kiểm tra 2: deploy instance thứ 2 của payment (port 8083) → traffic chia đều
# Terminal 4: PORT=8083 ./mvnw spring-boot:run
for i in $(seq 1 6); do curl -s localhost:8081/orders/42 | grep -o '"instance":"[0-9]*"'; done
# Expected: xen kẽ "8082" và "8083" (round-robin)
```

**Mẹo dev:** thêm `eureka.server.enable-self-preservation=false` để registry purge nhanh khi kill instance (self-preservation sẽ *giữ* instance chết để tránh xóa hàng loạt do partition).

---

### Code B (TypeScript/Node.js): Consul-lite registry tự viết (~150 dòng) + Express gateway

Mục tiêu: **hiểu internals** bằng cách tự tay xây thứ mà Eureka/Consul giấu sau SDK.

**1. `registry.ts` — registry với TTL heartbeat**

```typescript
import express from "express";

export interface Instance {
  id: string;
  name: string;
  host: string;
  port: number;
  version: string;
  lastHeartbeat: number;   // Date.now()
  seq: number;             // optimistic lock
}

const TTL_MS = 30_000;
const SWEEP_MS = 5_000;

// name -> instances (dữ liệu chính)
const registry = new Map<string, Map<string, Instance>>();

const app = express();
app.use(express.json());

// POST /register  — self-registration (hoặc third-party gọi hộ)
app.post("/register", (req, res) => {
  const { id, name, host, port, version = "v1" } = req.body;
  if (!id || !name || !host || !port)
    return res.status(400).json({ error: "id, name, host, port required" });

  if (!registry.has(name)) registry.set(name, new Map());
  const instances = registry.get(name)!;
  const existing = instances.get(id);
  instances.set(id, {
    id, name, host, port, version,
    lastHeartbeat: Date.now(),
    seq: (existing?.seq ?? -1) + 1,
  });
  console.log(`REGISTERED ${name}/${id} -> ${host}:${port}`);
  res.status(201).json({ ok: true });
});

// PUT /heartbeat/:name/:id — renew lease
app.put("/heartbeat/:name/:id", (req, res) => {
  const inst = registry.get(req.params.name)?.get(req.params.id);
  if (!inst) return res.status(404).json({ error: "unknown instance" });
  inst.lastHeartbeat = Date.now();
  res.json({ ok: true, ttlMs: TTL_MS });
});

// DELETE /register/:name/:id — deregister (idempotent)
app.delete("/register/:name/:id", (req, res) => {
  registry.get(req.params.name)?.delete(req.params.id);
  console.log(`DEREGISTERED ${req.params.name}/${req.params.id}`);
  res.json({ ok: true }); // đã xóa hay chưa xóa đều 200
});

// GET /services/:name — discovery API (chỉ trả instance còn hạn)
app.get("/services/:name", (req, res) => {
  const now = Date.now();
  const instances = [...(registry.get(req.params.name)?.values() ?? [])]
    .filter((i) => now - i.lastHeartbeat < TTL_MS)
    .map(({ lastHeartbeat, seq, ...safe }) => safe); // không lộ internal
  res.json({ name: req.params.name, instances });
});

// TTL sweeper: xóa instance hết hạn
setInterval(() => {
  const now = Date.now();
  for (const [name, instances] of registry) {
    for (const [id, inst] of instances) {
      if (now - inst.lastHeartbeat >= TTL_MS) {
        instances.delete(id);
        console.log(`EXPIRED ${name}/${id}`);   // dòng log Lab 2 yêu cầu
      }
    }
  }
}, SWEEP_MS);

const PORT = Number(process.env.PORT ?? 8500);
app.listen(PORT, () => console.log(`registry on :${PORT}`));
```

**2. `gateway.ts` — proxy + round-robin + rate limit + circuit breaker mini**

```typescript
import express from "express";
import { createProxyMiddleware } from "http-proxy-middleware";

const REGISTRY = "http://localhost:8500";
const app = express();

// --- discovery cache (invalidate sau 5s) ---
let cache: { at: number; instances: { host: string; port: number }[] } | null = null;
async function resolve(name: string) {
  if (cache && Date.now() - cache.at < 5_000 && name === "payment-service") {
    // đơn giản hóa: cache theo tên cho demo
  }
  const r = await fetch(`${REGISTRY}/services/${name}`);
  const data = (await r.json()) as { instances: { host: string; port: number }[] };
  cache = { at: Date.now(), instances: data.instances };
  return data.instances;
}

let rr = 0;
async function pick(name: string): Promise<string | null> {
  const list = await resolve(name);
  if (list.length === 0) return null;               // 410 Gone ở handler
  const i = rr++ % list.length;
  const { host, port } = list[i];
  return `http://${host}:${port}`;
}

// --- token-bucket rate limit (100 rpm per API key) ---
const buckets = new Map<string, { tokens: number; last: number }>();
const RATE = 100 / 60_000; // token mỗi ms
function allow(key: string, capacity = 20): boolean {
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: capacity, last: now };
  b.tokens = Math.min(capacity, b.tokens + (now - b.last) * RATE);
  b.last = now;
  if (b.tokens < 1) { buckets.set(key, b); return false; }
  b.tokens -= 1;
  buckets.set(key, b);
  return true;
}

// --- circuit breaker mini: mở sau 5 lỗi / 30s ---
const cb = { failures: 0, windowStart: Date.now(), open: false, openedAt: 0 };
function recordFailure() {
  const now = Date.now();
  if (now - cb.windowStart > 30_000) { cb.failures = 0; cb.windowStart = now; }
  if (++cb.failures >= 5) { cb.open = true; cb.openedAt = now; }
}
function cbAllows(): boolean {
  if (!cb.open) return true;
  if (Date.now() - cb.openedAt > 10_000) { cb.open = false; cb.failures = 0; return true; } // half-open
  return false;
}

app.all("/api/payments/:id", async (req, res) => {
  const key = String(req.headers["x-api-key"] ?? "anonymous");
  if (!allow(key)) return res.status(429).json({ code: "RATE_LIMITED", message: "too many requests" });
  if (!cbAllows()) return res.status(503).json({ code: "CIRCUIT_OPEN", message: "payment unavailable" });

  const target = await pick("payment-service");
  if (!target) return res.status(410).json({ code: "NO_INSTANCE", message: "no healthy instance" });

  createProxyMiddleware({
    target,
    changeOrigin: true,
    on: { error: (err, _req, res: any) => {
      recordFailure();
      res.writeHead?.(502, { "Content-Type": "application/json" });
      res.end?.(JSON.stringify({ code: "UPSTREAM_ERROR", message: String(err) }));
    }},
  })(req, res);
});

app.listen(3000, () => console.log("gateway on :3000"));
```

**Cách chạy:**

```bash
npx ts-node registry.ts &      # :8500
npx ts-node gateway.ts &       # :3000

# Đăng ký 2 instance payment giả
curl -X POST localhost:8500/register -H 'content-type: application/json' \
  -d '{"id":"p1","name":"payment-service","host":"127.0.0.1","port":9001}'
curl -X POST localhost:8500/register -H 'content-type: application/json' \
  -d '{"id":"p2","name":"payment-service","host":"127.0.0.1","port":9002}'

# Gọi qua gateway — 2 backend giả cần chạy riêng (xem test)
curl -H 'x-api-key: demo' localhost:3000/api/payments/1
```

**Expected output:**

```
REGISTERED payment-service/p1 -> 127.0.0.1:9001
REGISTERED payment-service/p2 -> 127.0.0.1:9002
# 2 lần curl đầu: round-robin p1 → p2 (header/response khác nhau)
# kill p1, đợi >30s (TTL): log "EXPIRED payment-service/p1"
# curl tiếp: chỉ p2 trả lời; nếu hết instance → 410 NO_INSTANCE
```

**Cách kiểm tra (vitest):**

```typescript
it("heartbeat-expire → 410 Gone", async () => {
  await register({ id: "x1", name: "svc", host: "h", port: 1 });   // TTL 30s
  expect((await discover("svc")).instances).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(31_000);                         // sweeper chạy
  expect((await discover("svc")).instances).toHaveLength(0);
  expect((await gatewayGet("/api/payments/1")).status).toBe(410);
});

it("10k register < 500ms", async () => {
  const t0 = performance.now();
  await Promise.all(Array.from({ length: 10_000 }, (_, i) => register({ id: `i${i}`, name: "svc", host: "h", port: 1 })));
  expect(performance.now() - t0).toBeLessThan(500);
});
```

---

## PART 4 – First Principles Explanation

### Bản chất

**Service discovery = "DNS động có health-check + metadata"**, thay thế config tĩnh.

Registry là **danh bạ điện thoại distributed**: thay vì mỗi tờ giấy ghi số cố định (hardcode IP), ta gọi tổng đài hỏi "số của payment-service hiện tại là gì, số nào còn bắt máy?".

Tại sao không dùng DNS thuần? Vì DNS được thiết kế cho **địa chỉ ổn định** (website sống hàng năm), không cho **instance churn** (hàng trăm container đổi IP mỗi phút) — thiếu health-check real-time, TTL cache gây stale, và không mang metadata (version, zone, weight).

### Internals — 3 cơ chế lõi

| Cơ chế | Ai làm | Chi tiết |
|---|---|---|
| **Heartbeat / Lease** | service client → registry | Renew định kỳ (Eureka 30s, Consul TTL 10–60s). Mất N lần liên tiếp → expire. |
| **Watch / Poll** | registry → client | Consul: long-poll blocking query; Eureka: client poll + cache 30s; K8s: watch API server. |
| **TTL expiry + session lock** | registry | `now - lastHeartbeat > TTL` → xóa. Session (Consul) gắn với lock để leader detection. |

**Client-side cache + invalidate:** Eureka client giữ `ApplicationInfoManager` local, refresh mỗi 30s — đây là lý do **registry chết không chặn traffic đang warm** (control plane ≠ data plane).

### Lifecycle của một instance

```
startup → register → heartbeat → healthy → nhận traffic
       → shutdown (preStop hook) → deregister → drain (dừng nhận request mới,
         xử lý request cũ) → registry remove
```

Điểm hay bị bỏ sót: **drain**. Nếu kill -9, registry chưa kịp xóa → traffic vẫn routing vào trong ~TTL giây → đây chính là "zombie instance" ở Part 8.

### Data flow của 1 request (qua gateway)

```
Client → Gateway (auth → rate limit → route) → Service Discovery resolve
       → Load balancer chọn instance → Circuit breaker check → service instance
       → response (stream ngược lại; có thể transform/aggregate)
```

### Memory / Performance

- **Registry:** O(services × instances). 1000 service × 10 instance = 10k record — vài MB RAM, không phải vấn đề. Bottleneck là **write contention** (heartbeat rate = 10k/30s ≈ 333 writes/s) và gossip fan-out.
- **Gateway:** thêm **~1–5ms mỗi hop** (proxy qua userspace). P99 bị quyết định bởi **connection pooling** và keep-alive, không phải routing logic. Node event loop: 1 process ~50k RPS proxy nhẹ; Java Netty: cao hơn nhưng GC pause là rủi ro tail latency.

### Giả định (assumptions) — biết giả định mới biết lúc nào nó sai

1. **Network không hoàn hảo** — partial failure là bình thường (packet loss, partition).
2. **Instances ephemeral** — cái chết là bình thường, registry phải tự dọn.
3. **Service có health endpoint** `/health` hoặc TCP check — nếu không, registry chỉ biết "còn giữ lease" chứ không biết "còn xử lý request được".
4. **Clock大致 ổn định** — TTL dùng wall clock; NTP skew 5s với TTL 10s là thảm họa.

---

## PART 5 – Deep Technical Exploration

### Architecture: tách Control Plane vs Data Plane

```
Control plane:  registry (Eureka/Consul/etcd), config, certificate issuance
Data plane:     proxy path (gateway, Envoy sidecar) — chuyển bytes
```

**Quy tắc vàng:** registry down → traffic đang warm **vẫn chạy** (cache local). Nhưng *deploy instance mới* hay *instance chết* sẽ không được nhìn thấy → đây là lý do cần cả **active health check** phía data plane (gateway probe trực tiếp `/health`), không chỉ heartbeat phía control plane.

### Algorithms

- **Round-robin** — mặc định, đơn giản, công bằng theo số request.
- **Least-connections** — tốt khi request có thời gian xử lý lệch nhau lớn (upload vs GET metadata).
- **EWMA latency-aware (Finagle)** — chọn instance có `latency` trung bình có trọng số gần nhất: tránh instance đang lag do GC.
- **Consistent hashing** — sticky session theo key (giữ session trên cùng instance) mà không cần gossip toàn bộ: key hash → vòng tròn → node kế tiếp.
- **Retry với jitter + retry budget:** exponential backoff + jitter (tránh synchronized retry), và **budget** (≤10% requests là retry) để không nhân bản traffic lúc upstream yếu.

### Data structures

- Registry: `HashMap<serviceName, List<Instance>>`; đọc nhiều ghi ít → copy-on-write list để read path **lock-free**.
- **Rendezvous hashing** (highest random weight): khi 1 node chết, chỉ ~1/N key bị di chuyển (consistent hashing cũng vậy) — chọn instance theo hash → ít phải propagate membership hơn gossip toàn bộ.

### Concurrency

- **Write contention:** heartbeat tập trung vào 1 leader → Zookeeper/etcd dùng **Raab/ZAB leader election** để ghi tuần tự; Eureka PEER-TO-PEER replication (AP), Consul Raft (CP).
- **Read path:** client cache gần như không lock; registry server tách snapshot read.
- **Gateway worker model:** Node.js = single event loop + async I/O → dễ chặn nếu CPU-bound (JSON parse to); Java Netty = event-loop pool đa thread, không dùng thread-per-request.

### Failure handling (xem chi tiết Part 8)

- Stale cache → TTL ngắn + health check chủ động + circuit breaker.
- Thundering herd khi registry hồi sinh → **stagger heartbeat** (random jitter offset), cache warm dần.
- Cascading failure qua gateway → timeout propagation, bulkhead, circuit breaker, retry budget.

### Scalability: 3 trường phái

| Trường phái | Ví dụ | Ưu | Nhược |
|---|---|---|---|
| **Centralized (AP)** | Eureka | đơn giản, self-preservation | partition → stale data |
| **Gossip membership** | Serf/Consul gossip, SPIFFE | scale ngang, không leader hot | convergence có độ trễ |
| **Kubernetes DNS** | CoreDNS + kube-proxy | "built-in", zero SDK | TTL cache, LB iptables/IPVS thêm hop, ít health detail (cần readiness probe) |

K8s thực chất là **server-side discovery** chuẩn hóa: `Service` → `EndpointSlice` (API server cập nhật khi pod ready) → CoreDNS trả ClusterIP → kube-proxy redirect tới pod IP. "Service discovery" bạn đã dùng mỗi ngày trên K8s, chỉ là chưa gọi tên nó.

---

## PART 6 – Visual Explanation

### Mermaid 1 — Sequence: Registration & Heartbeat

```mermaid
sequenceDiagram
    participant S as payment-service
    participant R as Eureka Registry
    participant O as order-service (client cache)

    S->>R: POST /register (host, port, metadata)
    R-->>S: 201 OK
    loop mỗi 30s
        S->>R: PUT /heartbeat (renew lease)
        R-->>S: 200 OK
    end
    Note over O: cache refresh mỗi 30s<br/>GET /eureka/apps/PAYMENT-SERVICE
    O->>R: fetch registry (1 lần, không mỗi request)
    R-->>O: List<InstanceInfo>
    Note over S: crash / network partition
    R->>R: lastRenewal quá TTL → mark EVICTED
    Note over O: lần refresh kế tiếp<br/>không thấy instance → stop routing
```

**Giải thích:** TTL = thời gian "sống tối đa sau khi ngừng heartbeat". Với TTL=30s + renewal 30s, mất **1–2 chu kỳ** (30–60s) mới purge. Khoảng trống này là "zombie window" — lý do cần health check chủ động ở data plane.

### Mermaid 2 — Flowchart: Client-side vs Server-side Discovery

```mermaid
flowchart TB
    subgraph CS["Client-side Discovery"]
        C1[Client] -->|1. hỏi registry| R1[Registry]
        R1 -->|2. list instances| C1
        C1 -->|3. tự chọn instance + LB| S1[Service instances]
    end
    subgraph SS["Server-side Discovery"]
        C2[Client] -->|1. gọi tên service| LB[LB / K8s Service / ALB]
        LB -->|2. hỏi registry| R2[Registry]
        LB -->|3. LB chọn + forward| S2[Service instances]
    end
    CS -.->|Client biết nội bộ, SDK mỗi ngôn ngữ<br/>ít hop nhưng logic phân tán| NOTE1
    SS -.->|Client chỉ biết 1 endpoint<br/>+1 hop, LB là bottleneck tập trung| NOTE2
```

**Điểm bottleneck:**
- **Client-side:** bottleneck ở *mỗi client* (CPU/RAM cache, bug LB lặp lại ở mọi ngôn ngữ).
- **Server-side:** bottleneck ở *LB集中* (phải scale LB, thêm hop nhưng client cực kỳ đơn giản).

### Mermaid 3 — Architecture: API Gateway layer

```mermaid
flowchart LR
    Client[Web / Mobile / Partner] --> CDN[CDN / WAF]
    CDN --> GW
    subgraph GW["API Gateway (edge)"]
        AUTH[AuthN/AuthZ] --> RL[Rate limit] --> RT[Routing] --> AGG[Aggregation / Transform] --> CB[Circuit breaker]
    end
    GW --> MESH[Service mesh data plane / sidecars]
    subgraph SVC["Services"]
        A[order-service] --> B[payment-service] --> C[ledger-service]
    end
    MESH --> SVC
    REG[(Registry: Eureka/Consul)] -.control plane.-> GW
    REG -.-> MESH
    REG -.-> SVC
```

**Đọc sơ đồ:** mũi tên **đậm** = data plane (bytes), mũi nét đứt = control plane (metadata). CDN/WAF chặn ở ngoài cùng; gateway lo **north-south** (client → service); service mesh lo **east-west** (service → service).

### Mermaid 4 — State machine: Circuit Breaker

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPEN: lỗi vượt ngưỡng<br/>(vd 5 lỗi / 30s)
    OPEN --> HALF_OPEN: sau cool-down<br/>(vd 10s)
    HALF_OPEN--> CLOSED: probe thành công<br/>reset counter
    HALF_OPEN --> OPEN: probe thất bại<br/>reset cool-down
    CLOSED --> CLOSED: request thành công
```

**Vì sao cần HALF_OPEN?** Nếu chỉ CLOSED↔OPEN, hệ thống không bao giờ tự thử lại → outage vĩnh viễn dù upstream đã phục hồi. HALF_OPEN cho **1–N request thử nghiệm** để tự healing.

### HTML/CSS: Before vs After

```html
<div class="before-after">
  <div class="ba-col bad">
    <h4>❌ Before: hardcode IPs</h4>
    <div class="svc" style="border-color:#e74c3c">order → 10.0.1.5:8082</div>
    <div class="svc" style="border-color:#e74c3c">order → 10.0.1.7:8082</div>
    <div class="svc" style="border-color:#e74c3c">billing → 10.0.1.5:8082</div>
    <p>20 server = 20×19 đường dây config. Deploy = sửa N file + restart.
    <span class="fail">1 sai IP → 502 âm thầm, blame nhau 12 phút.</span></p>
  </div>
  <div class="ba-col good">
    <h4>✅ After: Gateway + Registry</h4>
    <div class="svc" style="border-color:#2ecc71">Client → Gateway (1 entry point)</div>
    <div class="svc" style="border-color:#2ecc71">Gateway → payment-service (theo tên)</div>
    <div class="svc" style="border-color:#2ecc71">Registry: heartbeat + TTL + health</div>
    <p>Địa chỉ đổi → tự cập nhật trong ≤30s.
    <span class="ok">Failover tự động, drift = 0, entry point cố định cho app.</span></p>
  </div>
</div>
<style>
.ba-col{flex:1;padding:16px;border-radius:12px;border:2px solid #444}
.bad{background:#2a1512}.good{background:#122a1a}
.svc{padding:8px;margin:8px 0;border-left:4px solid;border-radius:6px;background:#111;color:#ddd;font-family:monospace}
.fail{color:#e74c3c}.ok{color:#2ecc71}
@media(max-width:700px){.before-after{flex-direction:column}}
</style>
```

**Giải thích từng arrow (Before):** mỗi mũi tên là một *config item* phải đồng bộ thủ công. Khi `payment-service` đổi IP, **tất cả** mũi tên trỏ tới nó trở thành sai — và không có thành phần nào biết điều đó cho tới khi request fail. **After:** mũi tên mang *tên service*, registry là thành phần duy nhất ánh xạ tên → địa chỉ sống; gateway là cửa ngõ duy nhất client cần biết. Điểm failure đánh đỏ trước đây (IP sai) giờ nằm dưới TTL + health check, phát hiện được bằng metric thay vì bằng mất tiền.

---

## PART 7 – Real-World Engineering

### Case 1 (payment/e-commerce): API Gateway aggregation — BFF pattern

**Zalando / Amazon-style:** mobile client cần hiển thị trang product detail. Trước gateway aggregation, app gọi **5 endpoint riêng**: user, cart, pricing, inventory, promo. Trên mạng 3G/4G yếu, mỗi round-trip ~300–400ms + TLS handshake → **1.8s** white screen.

Gateway (hoặc BFF layer) aggregate: nhận 1 request `/bff/product-detail?id=1` → gọi **5 upstream song song** (`Promise.allSettled` / `CompletableFuture.allOf`) → gộp JSON → 1 response. Round-trip client chỉ còn 1 → **~400ms**.

**Bài học engineering:** aggregation phải kèm **timeout budget** (vd 800ms chia 300/300/200) và **degradation policy** (reviews fail → trả `reviews: null` + header `X-Degraded: reviews`) — không được để 1 upstream chết kéo sập cả trang.

### Case 2 (distributed): Netflix Eureka + Edge at scale

Netflix chạy hàng nghìn instance. Điểm đặc thù:

- **Self-preservation mode:** khi tỷ lệ heartbeat mất quá ngưỡng (~15% trong 1 phút), Eureka **ngừng expire instance** — nghi ngờ network partition chứ không phải service chết. Trade-off chủ động: **giữ stale data thay vì xóa sạch registry** (outage toàn hệ thống). Đây là tư duy AP điển hình.
- **Zuul/Edge:** Netflix dùng edge proxy làm gateway (nay thay bằng Envoy-based gateway), tích hợp discovery client bên trong.

### Case 3 (high-traffic API): rate limit + degraded mode

- **Token bucket per API key** tại gateway: capacity 20, refill 100 rpm — chống abuse mà không block người dùng bình thường (burst vẫn qua).
- **Upstream down → degraded mode:** serve từ cache stale với `X-Cache: stale` + HTTP 200 (theo đúng hợp đồng API), thay vì 5xx. Đây là pattern "stale-while-error" — availability > freshness ở tầng read-only.

---

## PART 8 – Failure Scenarios

### 1. Stale registry / zombie instance
**Hiện tượng:** service chết nhưng chưa deregister (kill -9, network partition ngắn) → gateway route tới dead IP → 502/timeout.
**Phát hiện:** health check fail metric, `5xx rate` đột biến theo instance, log `connection refused`.
**Xử lý:** TTL ngắn (10–30s) + **active health check** từ data plane + circuit breaker (fail nhanh, không retry vô hạn).

### 2. Registry split-brain / quorum loss
**Hiện tượng:** cụm Eureka/Consul mất majority → 2 nửa mỗi bên thấy instance "khỏe" của mình, không thấy bên kaya → routing sai; trong payment → **double-charge risk** nếu cả hai nửa cùng xử lý.
**Phát hiện:** registry peer lag metric, `registry_size` lệch giữa node, alert `consul.raft.leader` null.
**Xử lý:** quorum 3–5 nodes, monotonic clock (logical clock/sequence), client-side fallback list, và ở mức critical cần **quorum write** (Consul Raft) thay vì AP merge.

### 3. Gateway SPOF / thundering herd
**Hiện tượng:** gateway restart → hàng triệu client reconnect đồng loạt → LB queue full → outage lan.
**Phát hiện:** connection count spike, `SYN queue` full, p99 latency trồi.
**Xử lý:** **connection draining** (dừng nhận conn mới, hoàn tất conn cũ), graceful shutdown (SIGTERM → stop accept → drain 30s), retry budget phía client, chạy **≥2 gateway behind LB**, stagger restart.

### 4. Resource exhaustion (fan-out aggregation)
**Hiện tượng:** `/bff` aggregate 50 service → connection pool cạn kiệt → 50 request giữ 50 connection, request thứ 51 queue vô hạn → timeout cascade.
**Phát hiện:** pool `active = max`, thread/queue depth, upstream timeout rate.
**Xử lý:** **bulkhead** (pool riêng theo service), **timeout budget chia theo cấp** (gateway 800ms → mỗi upstream 200–300ms), bounded queue với fail-fast.

### 5. Data consistency (gateway cache)
**Hiện tượng:** user update profile → profile-service đã ghi DB, nhưng gateway cache còn 60s → trả profile cũ → user "sửa không thấy lưu".
**Phát hiện:** cache hit rate quá cao + user report, version mismatch log.
**Xử lý:** versioning theo record, **invalidation qua event** (liên kết Lesson 32: publish `ProfileUpdated` → gateway invalidate), hoặc TTL ngắn hơn SLA chấp nhận.

### 6. Security: service impersonation
**Hiện tượng:** attacker trong network đăng ký **rogue instance** vào registry (API `/register` không auth) → gateway routing traffic (kèm credential) tới attacker.
**Phát hiện:** instance register từ IP lạ, certificate mismatch khi connect.
**Xử러:** mTLS giữa mọi hop, **signed registration token** (registry chỉ nhận instance có cert hợp lệ), registry ACL, và xác minh identity (SPIFFE/SPIRE) thay vì tin IP.

---

## PART 9 – Engineering Trade-offs

**Bảng chính:**

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Hardcode / static DNS** | Đơn giản, zero dependency | Không scale, deploy chậm, drift | Thấp | Nhanh nhất (0 hop) | Rất thấp | Monolith, ≤5 service cố định |
| **Client-side Discovery (Eureka/Consul client)** | Ít hop, LB thông minh theo instance | Mỗi ngôn ngữ 1 SDK, logic phân tán | Trung bình | Ít latency hơn server-side | Trung bình | Đa ngôn ngữ, muốn kiểm soát LB |
| **Server-side Discovery (K8s Service, AWS ALB)** | Client không biết gì, LB unified | Thêm 1 hop, LB bottleneck | Trung bình | +1–3ms | Trung bình–cao (managed) | K8s-native, cần abstraction |
| **API Gateway (Spring Cloud Gateway/Kong/Envoy)** | Centralized cross-cutting (auth, rate limit, observability) | SPOF tiềm tàng, config phức tạp | Cao | +2–10ms | Cao (ops) | Public API, mobile BFF, đa protocol |
| **Service Mesh (Istio/Linkerd)** | mTLS uniform, telemetry, east-west policy | Resource overhead, learning curve rất cao | Rất cao | +1–5ms/sidecar | Rất cao | Đa-team lớn, compliance mTLS bắt buộc |
| **DNS-based (Consul DNS)** | Zero SDK, chuẩn hóa | TTL cache stale, ít health detail | Thấp | Gần native DNS | Thấp | Mixed stack, legacy client |

**Đọc bảng như thế nào (Senior → Staff):**
- Cột *When to use* quyết định, không phải *Advantages*. "Mesh hay gateway?" — north-south thì gateway, east-west thì mesh; đủ team + compliance mới mesh.
- *Operational cost* ẩn chứa salary của on-call: Kong self-host ≈ 1 team nửa ngày/tuần; managed AWS API Gateway ≈ tiền bill nhưng ít pager.

---

## PART 10 – Hands-on Labs

### Lab 1: Eureka + Spring Cloud Gateway (Java 17) — gần production

**Problem:** Xây "mini-Netflix": Eureka server, 2 order instance, 1 payment instance, gateway route `/api/orders/**` với circuit breaker (Resilience4j), rate limit 10 req/s.

**Requirements:**
- Register tự động, health check hoạt động.
- Khi 1 order instance chết → gateway failover < 2s.
- Khi payment open circuit → trả **503 + JSON lỗi chuẩn** `{code, message, requestId}`.

**Starter code (`pom.xml` deps):**

```xml
<dependency><groupId>org.springframework.cloud</groupId>
  <artifactId>spring-cloud-starter-netflix-eureka-server</artifactId></dependency>
<dependency><groupId>org.springframework.cloud</groupId>
  <artifactId>spring-cloud-starter-netflix-eureka-client</artifactId></dependency>
<dependency><groupId>org.springframework.cloud</groupId>
  <artifactId>spring-cloud-starter-gateway</artifactId></dependency>
<dependency><groupId>org.springframework.cloud</groupId>
  <artifactId>spring-cloud-starter-loadbalancer</artifactId></dependency>
<dependency><groupId>io.github.resilience4j</groupId>
  <artifactId>resilience4j-spring-boot3</artifactId></dependency>
```

`application.yml` mẫu (gateway):

```yaml
server:
  port: 8080
spring:
  cloud:
    gateway:
      routes:
        - id: orders
          uri: lb://order-service
          predicates: [ Path=/api/orders/** ]
      loadbalancer:
        eager-load:
          enabled: true   # warm cache ngay khi startup
resilience4j:
  circuitbreaker:
    instances:
      paymentCB:
        sliding-window-size: 10
        failure-rate-threshold: 50
        wait-duration-in-open-state: 10s
        permitted-number-of-calls-in-half-open-state: 3
  timelimiter:
    instances:
      paymentCB: { timeout-duration: 2s }
eureka:
  client:
    service-url: { defaultZone: http://localhost:8761/eureka/ }
  instance:
    prefer-ip-address: true
```

**Tasks:**
1. Cấu hình load-balanced URI `lb://order-service` và xác minh 2 instance nhận traffic đều (log hoặc counter).
2. Viết `CircuitBreakerConfig` + fallback trả 503 JSON chuẩn.
3. Viết test: `@SpringBootTest` + **WireMock** giả payment-service; kill WireMock → assert fallback; bật lại → assert self-heal sau half-open probe.

**Expected behavior:** kill payment → order/gateway trả fallback message; restart payment → circuit CLOSED trở lại sau probe.

**Test cases:** unit: rate limiter trả **429** khi vượt 10 req/s; integration: Eureka client cache refresh thấy instance mới (mock instance mới đăng ký → within 30s discovery thấy).

**Hints:** `spring.cloud.loadbalancer.eager-load.enabled=true`; `eureka.server.enable-self-preservation=false` cho dev.

**Acceptance criteria:** `docker-compose up` chạy 4 service, curl script pass **8/8 assertions**.

**Extension:** propagate header `X-Correlation-Id` qua gateway → mọi service log cùng correlation ID.

---

### Lab 2: Self-built Service Registry (TypeScript) — hiểu internals

**Problem:** Viết registry ~150 dòng bằng Node 18+ (chỉ Express): register/deregister, TTL heartbeat, discovery API, health proxy.

**Requirements:**
- Sau **30s** không heartbeat → instance bị xóa, `GET /services/:name` không trả về.
- Concurrent register không race (test 100 promise song song).

**Starter code `types.ts`:**

```typescript
export interface Instance {
  id: string; name: string; host: string; port: number;
  lastHeartbeat: number; version: number;   // version = optimistic lock
}
// registry.test.ts skeleton:
// describe("registry", () => {
//   it("heartbeat đúng hạn sống", ...)
//   it("heartbeat trễ 1 tick chết", ...)
//   it("deregister idempotent", ...)
// })
```

**Tasks:**
1. Implement TTL sweeper (`setInterval` + `Date.now()`).
2. Optimistic locking bằng field `version` (write bị reject nếu version không khớp).
3. Integration test: spawn **2 registry node** + gossip sync đơn giản (node A push delta sang node B mỗi 5s).

**Expected behavior:** vitest **12/12 pass**; log dòng `EXPIRED payment-service/abc`.

**Test cases:**
- heartbeat đúng hạn → sống;
- heartbeat trễ 1 tick (31s) → chết;
- deregister idempotent (gọi 2 lần vẫn 200);
- 100 concurrent register cùng id → version tăng đúng 100, không lost update.

**Hints:** `Map<string, Instance>` + `structuredClone` khi trả về để tránh mutation race (caller sửa object trả về làm hỏng state bên trong).

**Acceptance criteria:** 100% coverage hàm registry; benchmark **10k register < 500ms**.

**Extension:** thêm gossip protocol (anti-entropy) replicate sang node thứ 2.

---

### Lab 3: API Gateway aggregation + failure injection (gần production)

**Problem:** Gateway Node.js aggregate `/bff/product-detail?id=1` gọi 3 upstream (product, reviews, inventory) **parallel**, timeout budget **800ms**; degradation: reviews fail → trả product + `reviews: null` + header `X-Degraded: reviews`.

**Requirements:**
- Token bucket rate limit **100 rpm per API key**.
- Structured error `{code, message, requestId}`.
- OpenTelemetry span cho mỗi upstream.

**Tasks:**
1. Implement `Promise.allSettled` + deadline chia **300/300/200ms**.
2. Fault-injection middleware (env `FAULT_RATE=0.3` — ngẫu nhiên fail 30% request).
3. Load test với `autocannon` 500 connections.

**Expected behavior:** p99 < 800ms dưới 500 rps; khi fault 30% → error rate vẫn **< 5%** nhờ degradation (chỉ failed component bị null, response vẫn 200).

**Test cases:**
- Tổng thời gian không vượt budget kể cả 1 upstream treo (dùng `setTimeout` giả 10s) → request trả về trong ≤800ms;
- Rate limit trả **429** đúng ở request thứ 101 (cùng cửa sổ).

**Hints:** dùng `AbortController` propagate cancel khi hết budget; tránh double-resolve bằng wrapper `Promise.race`.

**Acceptance criteria:** dashboard (hoặc log JSON) thể hiện RED metrics (Rate/Errors/Duration); acceptance script pass.

**Extension:** JWT verify tại gateway trước khi proxy.

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì:**
Vận hành được Eureka/Consul/Kong ở staging, debug được "tại sao 502" (phân biệt upstream refused vs gateway timeout vs LB queue), viết health check **đúng** (deep check ≠ shallow: `/health` phải trả 500 khi DB mất), hiểu TTL và thuật toán load-balancing đang dùng.

**Staff cần sâu hơn:**
- **Chọn registry theo constraint:** K8s-native hay VM? Latency budget? Đa ngôn ngữ? (K8s → CoreDNS/EndpointSlice; VM + đa ngôn ngữ → Consul; Java-only → Eureka.)
- **Capacity plan cho gateway:** connection count (RPS × avg latency = concurrent conn qua Little's law), memory per connection, p99 budget cắt ra cho mỗi hop.
- **Migration zero-downtime:** hardcode → discovery cần song song 2 đường (config flag), canary theo service, rollback plan.
- **Biết khi nào mesh là overkill:** nếu chỉ cần north-south policy → gateway; east-west mới mesh.

**Principal quan tâm chiến lược:**
- **Build vs buy** dựa trên TCO 3 năm: self-host Kong (ops cost + hiring) vs managed AWS API Gateway (bill + vendor lock-in).
- **Platform team sở hữu gateway policy** (authn, schema validation, rate limit tier) thay vì mỗi team tự làm → tránh drift bảo mật.
- **Rủi ro tổ chức:** gateway thành "thánh địa" của 1 team → bottleneck duyệt change; giải pháp: SRE guild review process, policy-as-code.
- **Multi-region:** locality-aware routing (chọn instance cùng AZ/region trước) để giảm cross-AZ cost — quyết định kinh tế, không chỉ kỹ thuật.

**Trade-off tổ chức:** chuẩn hóa gateway plugin (ít training, dễ audit) **vs** cho team tự chọn (linh hoạt, đổi lại là chi phí training + drift). Nguyên tắc: chuẩn hóa *policy*, tự do *implementation*.

### Case study Principal: chuẩn hóa ingress & discovery đa-team tại LendCore

**Scenario** (mô phỏng, số liệu minh hoạ): LendCore — fintech cho vay tiêu dùng, 120 kỹ sư, 8 team, ~180 microservices, lớn lên qua 3 lần M&A. Mỗi đội tự dựng ingress riêng: **Payments** self-host Kong 2 node (chưa cấu hình HA), **Lending** AWS ALB + DNS hardcode, **KYC/Compliance** Nginx quản lý bằng tay, **Mobile** bake URL service thẳng vào app. Đo được trong 2 quý:

- **Gateway P2: 9/quý** — misroute sau deploy, stale DNS, rate limit lệch nhau giữa 4 ingress.
- **Platform toil: 40% capacity** đội Platform cho "điều chỉnh ingress rải rác" — chưa ai gọi tên đó là chi phí.
- **PCI-DSS finding**: authn + rate-limit policy khác nhau ở 4 ingress — finding thứ 2 liên tiếp, auditor đe dọa escalation sang on-site.
- **Mobile release lead time: 14 ngày** — đổi 1 endpoint cũng phải chờ review App Store vì URL hardcode trong app.

**Các team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định | Vị trí ban đầu |
|------|--------|----------------------------------|----------------|
| **Payments** | 14 eng | Giữ Kong — plugin custom authz cho payment path | "Kong của tôi chạy tốt, đụng là rủi ro P0" |
| **Lending** | 16 eng | AWS-native (ALB + CoreDNS), ít việc nhất | "Consul là thêm một thứ phải vận hành" |
| **KYC / Compliance** | 8 eng | Mọi traffic qua 1 gateway có audit log bất biến | "Finding PCI đóng trước Q2 — tool nào cũng được" |
| **Mobile BFF** | 9 eng | Endpoint server-side — đổi không cần release app | "Đừng bắt client hardcode URL nữa" |
| **Platform / Infra** | 11 eng | Gộp 4 ingress về 1 nền tảng, giảm toil | "Đừng self-host thêm gì nữa" |
| **Finance** | — | Opex dự đoán được; ingress trước đây = $0 lặp lại | "Không approve chi phí lặp lại nếu chưa quantify status quo" |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|----------|-------|-------|-----------------|
| Tool ingress | Payments: giữ Kong self-host | Platform: chuyển managed gateway | Khác cost center — Platform trả FTE, Payments không trả |
| Discovery model | Lending: CoreDNS + hardcode (AWS-native) | KYC: cần metadata + audit (Consul/SDK) | Đa ngôn ngữ Go/Java/Python — chưa ai quantify chi phí hardcode |
| Mobile surface | Mobile: server-side config qua BFF | Compliance: Mọi request phải đi qua gateway log | Client hardcode = traffic lọt khỏi audit |
| Budget | Engineering: managed $13K/tháng | Finance: trước đây ingress = $0 | Chưa ai quantify **chi phí status quo** (40% toil + 9 P2/quý) |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door (PCI policy) + multi-team → bắt buộc RFC, Principal làm decider-facilitator — không phải team nào tự chốt.
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn ingress nào"* thành 3 quyết định có reversibility khác nhau:
   - (a) **Standard cho service MỚI** — reversible, chốt trong 1 tuần;
   - (b) **Migration path cho service CŨ** — theo quarter, Payments di chuyển sau cùng;
   - (c) **Managed vs self-host** — quyết định tài chính, cần TCO.

   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.
3. **Consultation:** 1 tiếng/team, **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Payments mất quyền tự chủ Kong) — devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Compliance 30% · Ops burden 25% · TCO 3 năm 20% · Migration risk 15% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng weighted scoring và TCO ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Chốt có cửa thoát:** standard = **managed control plane (Kong Konnect)** — Payments giữ plugin, port sang managed; Lending + KYC migrate trong Q1; Mobile chuyển endpoint server-side. Revisit 6 tháng; **kill criteria: cost > $15K/tháng HOẶC SLO gateway < 99.95%** → tự động xem lại RFC.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Self-host Kong mở rộng | B: Managed gateway (chọn) | C: Status quo 4 ingress |
|----------|---------|--------------------------|---------------------------|--------------------------|
| Compliance (PCI policy 1 nơi) | 30% | 3/5 | 5/5 | 1/5 |
| Ops burden | 25% | 2/5 | 5/5 | 2/5 |
| TCO 3 năm | 20% | 4/5 | 4/5 | 2/5 |
| Migration risk | 15% | 3/5 | 3/5 | 5/5 (không migrate) |
| Exit cost | 10% | 5/5 | 3/5 | 5/5 |
| **Weighted total** | **100%** | **3.15** | **4.30** | **2.45** |

**Kết quả đo được sau 6 tháng:**

- **Gateway P2: 9/quý → 2/quý (−78%)** — misroute hết, stale DNS còn 1 (legacy chưa migrate).
- **Platform ingress toil: 40% → 10% capacity** — ingress mới do pipeline tự đăng ký, không cần ticket.
- **Mobile release lead time: 14 → 5 ngày** — endpoint đổi server-side, không chờ App Store.
- **PCI finding: đóng trong 1 quý** (2 finding liên tiếp trước đó) — audit quý sau 0 finding ingress.
- **Chi phí: $13.2K/tháng** — trong dự toán $13K; **tránh hiring 1 SRE = tiết kiệm $165K/năm** fully-loaded.
- **Payments 0 incident** trong 6 tháng di chuyển — plugin được port sang managed, không đụng payment path.

> **Bài học Principal từ case:** Principal không thắng bằng quyền lực ("tôi quyết") mà bằng *artifact*: RFC 1 trang buộc mọi team định lượng, tiêu chí agree *trước* khi chấm chống reverse-engineer, TCO + sensitivity buộc trade-off thành số, kill criteria buộc quyết định có cửa thoát. Khi 6 team cãi nhau về ingress, câu "hãy nhìn RFC và bảng điểm" chấm dứt tranh luận nhanh hơn mọi cuộc họp alignment. Deadlock thường không do team cứng đầu mà do *một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau* — hãy tách nó ra.

### Phân tích định lượng: TCO · ROI · Sensitivity

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case LendCore. Giả định: ops/SRE fully-loaded **$165K/năm**, eng-month **$15K**, incident giờ **$150/h**, discount rate bỏ qua vì < 3 năm. Lưu ý phương pháp: mọi ước lượng ghi **giả định** và **mức tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 3 phương án** (phương án B đã chọn ở case trên):

| Hạng mục (3 năm) | A: Self-host Kong mở rộng | B: Managed gateway (chọn) | C: Status quo 4 ingress |
|------------------|---------------------------|---------------------------|--------------------------|
| Infra / license | $151K ($4.2K/tháng) | $468K ($13K/tháng) | $198K ($5.5K/tháng ingress trùng lặp) |
| Nhân sự vận hành | $495K (1.0 FTE) | $124K (0.25 FTE) | $198K (0.4 FTE toil ingress) |
| Migration / training | $75K (5 eng-months) | $135K (9 eng-months consolidate 4 ingress) | $0 |
| Chi phí ẩn *(ước lượng, confidence thấp)* | $120K (incident ingress còn lại) | $45K (exit provision) | $529K (incident $389K + PCI remediation $140K) |
| **TCO 3 năm** | **$841K** | **$772K** ✓ | **$925K** |
| **So với B** | **+$69K (+9%)** | — | **+$153K (+20%)** |

**Đọc bảng:** B thắng A chỉ 9% — *gần hòa*. Đây là case mà TCO một mình **không** quyết định: compliance weight 30% (A chỉ 3/5, B 5/5) và ops burden mới chốt kèo. Nếu ai chỉ mang bảng TCO vào phòng họp, kèo có thể lật — đó là lý do tiêu chí được agree *trước* khi chấm. Còn C là worst cả hai chiều: vừa đắt nhất, vừa là nguồn gốc PCI finding.

**Bước 2 — ROI và thời gian hòa vốn** (so với status quo C, công thức như mọi initiative platform-type):

```typescript
// gateway-investment-case.ts — dùng cho mọi initiative có upfront cost + recurring saving
interface InvestmentCase {
  upfrontCostUSD: number;                  // chi phí migrate / mua / build
  recurringSavingPerQuarterUSD: number;    // tiết kiệm mỗi quý sau khi ship
  recurringCostPerQuarterUSD: number;      // chi phí vận hành thêm mỗi quý
  riskAdjustment: number;                  // 0.0–1.0: xác suất ship đúng hạn (pre-mortem)
}

function paybackQuarters(c: InvestmentCase): number | "never" {
  const netSavingPerQ = c.recurringSavingPerQuarterUSD - c.recurringCostPerQuarterUSD;
  if (netSavingPerQ <= 0) return "never";
  const adjustedUpfront = c.upfrontCostUSD / Math.max(c.riskAdjustment, 0.05);
  return Math.ceil(adjustedUpfront / netSavingPerQ);
}

function roi36Months(c: InvestmentCase): number {
  const payback = paybackQuarters(c);
  if (payback === "never") return -1;
  const quarters = 12; // 3 năm = 12 quý
  const net = (c.recurringSavingPerQuarterUSD - c.recurringCostPerQuarterUSD)
            * (quarters - payback);
  return net / c.upfrontCostUSD; // ROI = lợi nhuận ròng / vốn đầu tư
}

// Áp dụng case LendCore — so với status quo (phương án C):
//   C recurring = $925K/12 ≈ $77K/quý; B recurring = ($468K+$124K)/12 ≈ $49K/quý
//   → saving $28K/quý; upfront = migration $135K
const gatewayCase: InvestmentCase = {
  upfrontCostUSD: 135_000,
  recurringSavingPerQuarterUSD: 28_000,
  recurringCostPerQuarterUSD: 0,   // đã nằm trong saving trên
  riskAdjustment: 0.8              // pre-mortem: 20% rủi ro migration trễ
};
console.log("Payback:", paybackQuarters(gatewayCase), "quarters"); // 7 quarters (~1.8 năm)
console.log("ROI 36 tháng:", (roi36Months(gatewayCase) * 100).toFixed(0) + "%"); // ~104%
```

**Đọc kết quả:** ROI ~104% với payback 7 quý — khiêm tốn hơn con số "500%+" hay thấy trên slide, vì ở đây có risk adjustment 0.8 và migration $135K thật. Payback ~1.8 năm nghĩa là stakeholder phải đợi gần 2 năm mới thấy lợi tức — đây là lý do **kill criteria được gắn ở tháng thứ 6** (cost > $15K/tháng): nếu vượt sớm, ROI không còn đủ bù rủi ro, và quyết định nên đảo trước khi mất thêm tiền.

**Bước 3 — Sensitivity: nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|-----------|----------|------------------|---------------------------|
| Managed license +30% | B: $468K → $608K | B ≈ $912K (vượt A $841K) | **Không** — nếu chấm TCO thuần thì ĐỔI sang A, nhưng compliance (30%) A=3 vs B=5 → weighted B 4.30 → 3.90, vẫn > A 3.15. Bài học: chấm điểm trước TCO chặn single-metric flip. |
| P2 giảm 50% không cần consolidate (team tự fix) | C incident: $389K → $195K | C ≈ $731K (thấp hơn B) | **Không** — weighted C chỉ lên 3.05 (compliance vẫn 1/5, ops vẫn 2/5). Nhưng đây là claim cần *evidence 2 quý*, không phải hy vọng — ghi vào pre-mortem của case. |
| Migration trễ 1 quý (dual-run thêm) | B + $45K dual-run | B ≈ $817K | **Không** — vẫn < A và < C. Trễ lịch làm TCO xấu đi nhưng không lật kèo. |
| Ops thực tế 0.5 FTE (không phải 0.25) | B + $41K (0.25 FTE × $165K) | B ≈ $813K — gần A ($841K) | **Không, nhưng mỏng** — gray zone. Đây chính là lý do kill criteria theo dõi hàng tháng: 2 tháng liên tiếp cost > $15K → xem lại RFC ngay. |

> **Quy tắc sensitivity cho Principal:** nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh*: thu thập thêm dữ liệu rồi chốt, đừng tin điểm số. Nếu **không đổi** trên mọi trục → tiến hành ngay, ghi assumptions + revisit date vào decision log. Case LendCore thắng trên mọi trục hợp lý; biến cần theo dõi sau quyết định = *license cost hàng tháng + FTE ops thực tế* — đó là nội dung kill criteria, không phải footnote.

### Template RFC 1 trang cho quyết định ingress/discovery đa-team

RFC (Request for Comments) là artifact chuẩn của Principal — trong nhiều tổ chức nó chính là *design doc 1 trang*: cùng một artifact, hai tên gọi. Khi quyết định ingress/discovery đụng >1 team (như LendCore đụng 6 team), không quyết trong standup. RFC tốt không dài — RFC tốt buộc người viết *định lượng* thay vì mô tả. Template dưới đây là 1 trang A4, mỗi mục có sẵn chỗ điền, reviewer biết chính xác đang thiếu gì:

```markdown
# RFC: [Tên initiative — ví dụ: Consolidate ingress về managed gateway]
**Author**: [Tên] · **Status**: Draft / In-review / Approved / Superseded-by-[X]
**Date**: YYYY-MM-DD · **Review deadline**: YYYY-MM-DD (7 ngày kể từ gửi)
**Affected teams**: [Team A, Team B, ...] · **Blast radius**: [1–5]
**Decision class**: [one-way door / two-way door] · **Compliance**: [PCI-DSS / SOC2 / không]

## 1. Problem (3–4 dòng)
[Hiện trạng đo được bằng số. Không kể chuyện.]
Ví dụ: "4 ingress khác chuẩn; gateway P2 9/quý; Platform 40% capacity
cho ingress toil; PCI finding thứ 2 về authn lệch nhau."

## 2. Proposed change (5–7 dòng)
[Làm gì, ở đâu, scope rõ ràng. Kèm diagram nếu >2 component.]
Ví dụ: "Standard mới: managed control plane (Kong Konnect). Service mới
đăng ký qua pipeline; service cũ migrate theo quarter."

## 3. Alternatives considered (mỗi alternative 2–3 dòng)
| Alternative | Pros | Cons | Lý do loại |
|---|---|---|---|
| A: self-host mở rộng | giữ plugin, exit easy | 1.0 FTE ops, PCI policy vẫn 2 nơi | ops + compliance weight cao |
| B: [alternative khác] | ... | ... | ... |

## 4. Cost & timeline
- Upfront: [X eng-months × $15K] + [license $Y/tháng]
- Recurring: [Z FTE × $165K/năm + license]
- Ship date dự kiến: [YYYY-MM-DD] · Payback ước tính: [N quý]

## 5. Risks & pre-mortem
Giả sử sau 6 tháng initiative FAIL. Nguyên nhân có thể là gì?
1. [R1 — ví dụ: managed control plane outage ảnh hưởng mọi team]
2. [R2 — ví dụ: plugin Payments không port được sang managed]
3. [R3 — ví dụ: migration window trùng freeze business]

## 6. Rollback conditions (điều kiện đảo ngược)
Initiative bị HỦY nếu sau [N tháng]:
- Cost > [$15K/tháng] trong [2 tháng] liên tiếp
- [SLO gateway] < [99.95%]
Rollback plan: [giữ ingress cũ song song N tuần, revert config, ghi ADR]

## 7. Decision requested
[ ] Approve  [ ] Approve with changes  [ ] Reject  [ ] Defer to Q[N]
Approvers: [@Principal, @Head-of-Platform, @Compliance, @affected-team-leads]

## 8. Decision log (điền SAU khi review)
- Quyết định: [approve/reject/defer]
- Lý do: [1–2 dòng]
- Ngày: YYYY-MM-DD · Revisit date: [tối đa 6 tháng]
- Link đến RFC update (nếu có):
```

> **Tại sao 1 trang, không phải 10:** RFC dài = người viết chưa nghĩ đủ. Nếu không nén được vào 1 trang, nghĩa là problem chưa được hiểu rõ hoặc scope chưa được cắt đúng. 1 trang A4 với 8 mục trên đủ cho 90% quyết định ingress/discovery đa-team; 10% còn lại (chính sách compliance toàn công ty, multi-region active-active) có thể cần 3–5 trang, nhưng vẫn phải có đủ 8 mục này.

### Decision framework — initiative nào làm platform chung?

Khi có N RFC từ N team, Principal cần cách chọn initiative nào nên làm chung (platform), initiative nào để team tự làm. Framework 4 tiêu chí, mỗi tiêu chí 1–5 điểm — **agree tiêu chí trước khi chấm** (chống reverse-engineer):

| Tiêu chí | Câu hỏi | 1 điểm | 5 điểm |
|----------|---------|--------|--------|
| **Blast radius** | Initiative ảnh hưởng bao nhiêu team? | 1 team | >4 team |
| **Reversibility** | Quyết định có đảo ngược được không? | One-way door (không quay lại được) | Two-way door (thử rồi hủy dễ) |
| **Policy surface** | Đụng policy bảo mật/compliance không? | Không — chỉ kỹ thuật nội bộ | PCI/authn/rate-limit — audit nhìn thấy |
| **Reuse potential** | Component xây 1 lần, dùng lại bao nhiêu lần? | Dùng 1 lần | Dùng >5 service / >3 team |

Cách dùng:

- **Tổng >14**: candidate mạnh cho platform — Principal đầu tư RFC + TCO và điều phối.
- **Tổng 10–14**: gray zone — chạy TCO (mục trên) để quyết định; nếu TCO 3 năm thắng status quo >15% thì làm platform, ngược lại để team tự làm.
- **Tổng <10**: để team tự làm — Principal không micromanage. Ghi decision log: "không phải bài toán platform" để lần sau cùng câu hỏi xuất hiện, lịch sử trả lời thay.

Áp dụng cho case LendCore (4 initiative tách ra từ RFC):

| Initiative | Blast | Reversibility | Policy | Reuse | Tổng | Quyết định |
|------------|-------|---------------|--------|-------|------|------------|
| Consolidate ingress về managed gateway | 5 | 2 (one-way door sau migration) | 5 | 5 | **17** | Platform — RFC Principal (case trên) |
| Standard discovery cho service mới (metadata + audit) | 4 | 4 (reversible, bật/tắt theo namespace) | 3 | 5 | **16** | Platform — chốt trong 1 tuần |
| Server-side endpoint config cho Mobile BFF | 3 | 4 | 2 | 3 | **12** | Gray zone — TCO < $20K → team Mobile tự làm với template |
| Payments port plugin sang managed riêng lẻ | 2 | 3 | 4 | 2 | **11** | Gray zone — gộp vào migration $135K của initiative 1, không tách RFC |

Khung này không thay thế judgment — nó *cấu trúc hóa* judgment. Khi 6 team lead ngồi cùng phòng, framework biến cuộc tranh luận từ "team tôi cần ingress riêng" thành "blast 5, policy 5, tổng 17 — đây là platform, chúng ta thống nhất chưa?". Sự minh bạch đó chính là ảnh hưởng của Principal — và nó thay thế được quyền lực vì *mọi người cùng thấy điểm*.

### RFC checklist — trước khi gửi review

Principal (hoặc bất kỳ ai viết RFC ingress/discovery) chạy checklist này trước khi gửi. Mỗi mục không đạt = RFC bị trả về, không cần đọc tiếp:

- [ ] **Problem có số**: ít nhất 2 metric đo được hiện trạng (P2/quý, toil %, lead time) — có baseline, có nguồn (dashboard + ticket, không phải cảm nhận).
- [ ] **Scope cắt rõ**: có mục "Out of scope" — ví dụ: "Out of scope: service mesh east-west (xem PART 11: mesh overkill khi chỉ cần north-south)".
- [ ] **Alternatives có lý do loại**: không chỉ liệt kê, mà giải thích *tại sao* mỗi alternative bị loại — bằng số (TCO) hoặc bằng ràng buộc kỹ thuật (plugin không port được).
- [ ] **Cost có đơn giá**: eng-months × $15K, license giá vendor thật $/tháng, FTE × $165K/năm. Không dùng "khoảng", "chừng", "tầm".
- [ ] **Pre-mortem có ít nhất 3 nguyên nhân**: managed outage ảnh hưởng mọi team, plugin Payments không port được, migration window trùng freeze.
- [ ] **Rollback conditions định lượng**: "cost > $15K/tháng trong 2 tháng liên tiếp HOẶC SLO < 99.95%" — không phải "nếu mọi thứ không ổn".
- [ ] **Affected teams được liệt kê tên**: mỗi team 1 reviewer cụ thể trong RFC — không ghi "các team liên quan" chung chung.
- [ ] **Review deadline có ngày**: 7 ngày làm việc là chuẩn; silence = consent phải được ghi rõ ở đầu RFC.
- [ ] **Decision log trống**: mục 8 để trống, điền SAU khi review — không điền trước.
- [ ] **Độ dài ≤1 trang A4** (hoặc ≤3 trang nếu đụng compliance toàn công ty, kèm lý do ở đầu RFC).

> **Lỗi phổ biến của Principal mới:** *Viết RFC thay vì buộc team viết*. Principal không viết RFC cho mọi initiative — Principal viết RFC cho 1–2 initiative đầu làm mẫu, rồi buộc team owner viết. Nếu Principal viết hộ, team không học được cách định lượng, và Principal thành bottleneck. Quy tắc: Principal review 100% RFC đa-team, nhưng viết <20%.

### Org governance metrics — đo sức khỏe gateway platform toàn tổ chức

Case LendCore là *một* quyết định; Principal thật sự dành phần lớn thời gian ở tầng cao hơn: **đo sức khỏe bộ máy quyết định và nền tảng sau khi quyết định chạy**. 4 chỉ số dưới lấy từ decision log + dashboard sẵn có (không cần tool mới), trả lời câu hỏi Principal hỏi mỗi quý: *"tổ chức tôi quyết định có nhanh, có đúng, và gateway platform có đang thực sự giảm toil không?"*:

| Chỉ số | Công thức | Ngưỡng lành | Dấu hiệu bệnh → hành động |
|--------|-----------|--------------|---------------------------|
| **Decision latency** | trung vị (ngày RFC status=In-review → ngày chốt) trên mọi RFC trong quý | ≤7 ngày (đúng bằng review deadline) | >14 ngày: RFC chết trong inbox — sửa ritual (agenda, reminder), không sửa template. |
| **Policy drift** | số ingress khác chuẩn / tổng ingress (audited mỗi tháng) | 0 sau migration; ingress mới 100% đi qua pipeline | ≥2 ingress khác chuẩn: freeze ingress mới, gom về chuẩn trước khi nhận RFC khác. |
| **Gateway toil ratio** | % capacity Platform cho ingress/discovery rải rác (từ ticket tags) | <10% (case: 40% → 10%) | >25%: platform đang quay lại status quo — gom ingress tiếp, không nhận ingress tự dựng mới. |
| **Reversal rate** | % quyết định quý trước bị đảo trong quý này (approve → rollback, defer → khẩn cấp approve) | 10–25% | =0%: không ai dám đảo — kill criteria đang chết, bắt buộc devil's advocate. >40%: điểm số RFC sai cơ bản — sửa checklist. |

Đo governance bằng số tạo vòng lặp tự sửa: decision latency xấu → sửa ritual; drift xuất hiện → sửa pipeline đăng ký; toil quay lại → xem lại guardrail; reversal rate = 0 → sửa văn hóa (bắt buộc devil's advocate). **Đo được thì sửa được — đây là định nghĩa Principal của mọi thứ trong PART 11**: artifact thay thế quyền lực, và metric thay thế cảm tính về artifact. Liên kết với mục "Rủi ro tổ chức" ở đầu PART (gateway thành thánh địa): nếu toil ratio và decision latency của *chỉ một team* sở hữu gateway xấu đi trong 2 quý liên tiếp, đó là tín hiệu sacred ground đang hình thành — chuyển sang policy-as-code + SRE guild review, không chờ incident.

---

## PART 12 – Knowledge Assessment

> **KHÔNG hiện đáp án.** Tự chấm rồi mới đối chiếu.

### 5 câu hiểu biết

1. Phân biệt client-side discovery và server-side discovery: mỗi bên chịu trách nhiệm gì, điểm bottleneck ở đâu?
2. Giải thích cơ chế heartbeat và TTL trong Eureka/Consul; điều gì xảy ra khi một instance mất mạng 45s với TTL=30s?
3. Tại sao API Gateway thường là single point of failure tiềm tàng, và kỹ thuật nào để giảm rủi ro này?
4. Self-registration so với third-party registration: scenario nào dùng loại nào?
5. Kubernetes Service (ClusterIP + DNS) hoạt động như một hình thức service discovery nào trong bảng Part 9?

### 3 phân tích tình huống

6. Sau khi deploy, gateway bắt đầu trả **30% lỗi 502 trong 5 phút** rồi tự hết. Phân tích 3 nguyên nhân có thể theo thứ tự ưu tiên, và bằng chứng (log/metric) nào để xác nhận từng nguyên nhân.
7. Hệ thống có 200 service nhưng team chỉ dùng DNS-based discovery với TTL=60s; đợt traffic flash sale gây stale cache routing tới instance vừa scale-down. Thiết kế lại pipeline discovery và giải thích trade-off chi phí.
8. Một fintech bắt buộc mTLS giữa mọi service nhưng chưa muốn Istio; so sánh 2 phương án: **service mesh sidecar** vs **gateway termination + SPIFFE/SPIRE identity**, theo góc nhìn bảo trì và chi phí.

### 2 thiết kế hệ thống

9. Thiết kế API Gateway cho hệ thống thương mại điện tử **50M DAU**: yêu cầu rate limit theo tier, request aggregation cho mobile BFF, canary routing 5% sang version mới, và graceful degradation. Vẽ architecture, nêu capacity estimate (RPS, connection) và failure modes.
10. Thiết kế **multi-region service discovery** cho hệ thống thanh toán active-active (2 region, RPO=0): traffic routing locality-aware, registry replication, failover khi 1 region mất toàn bộ. Nêu consistency model và RTO.

### 1 bài tổng hợp

11. Viết technical proposal 1 trang (kiểu RFC) chọn giữa **"Consul + Envoy sidecar"** và **"K8s-native DNS + AWS ALB"** cho startup giai đoạn 100→1000 service, gồm: context, options, recommendation, migration plan, risks.

---

## PART 13 – Flashcards

1. **Q:** Service discovery giải quyết vấn đề gì mà DNS tĩnh không giải quyết được?
   **A:** DNS tĩnh không có health-check real-time, TTL cache stale, và không mang metadata (version, zone, weight) để load-balance thông minh khi instance churn liên tục.

2. **Q:** Self-preservation mode của Eureka làm gì?
   **A:** Khi tỷ lệ heartbeat mất quá ngưỡng (mặc định ~15% trong 1 phút), Eureka ngừng expire instance để tránh partition network xóa sạch registry — chấp nhận stale data thay vì outage.

3. **Q:** Client-side discovery trade-off cốt lõi?
   **A:** Ít hop hơn nhưng mỗi team/ngôn ngữ phải maintain discovery client + LB logic; server-side giao hết cho infrastructure nhưng thêm 1 hop và bottleneck tập trung.

4. **Q:** Phân biệt API Gateway và Reverse Proxy?
   **A:** Reverse proxy chỉ forward; gateway thêm cross-cutting policy: routing theo path/host, auth, rate limit, transformation, aggregation, observability.

5. **Q:** TTL heartbeat quá dài vs quá ngắn?
   **A:** Quá dài → failover chậm (zombie nhận traffic); quá ngắn → heartbeat storm, registry CPU cao, false-positive expire khi GC pause/network jitter.

6. **Q:** Vì sao cần retry budget thay vì retry vô hạn ở gateway?
   **A:** Retry vô hạn nhân bản traffic khi upstream đang yếu (thundering herd), làm sập service; retry budget (ví dụ ≤10% requests) giữ error rate ổn định.

7. **Q:** Split-brain trong registry nguy hiểm thế nào?
   **A:** 2 half-registry mỗi bên thấy instance "khỏe" của mình nhưng không thấy bên kia → routing sai, double-charge risk trong payment, cần quorum/raft để chống.

8. **Q:** Khi nào chuyển từ API Gateway sang Service Mesh?
   **A:** Khi cần mTLS uniform, observability layer-7 giữa service-to-service, và traffic policy (mirroring, fault injection) mà gateway (north-south) không cover east-west traffic.

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Service Discovery:** registry, heartbeat/TTL, client-side vs server-side, self vs third-party registration.
- **API Gateway:** routing, aggregation, auth, rate limit, circuit breaker — cross-cutting policy tại edge.
- **K8s DNS** là server-side discovery native (EndpointSlice + CoreDNS + kube-proxy).
- **Service mesh** là evolution cho east-west traffic, không thay gateway north-south.

### Takeaways (WHY cốt lõi)

1. **IP là chi tiết triển khai, tên service là contract.** Hardcode IP là chuyển đổi nhầm abstraction layer.
2. **Registry là control plane — được phép stale briefy; data plane phải có health gate.** Không trao quyền life-or-death hoàn toàn cho một danh bạ.
3. **Gateway tập trung policy nhưng phải thiết kế như system không thể fail:** multi-instance, draining, degradation, retry budget.
4. **Chọn discovery theo constraint hạ tầng, không theo trend.**

### Checklist tự đánh giá

- [ ] Chạy được Lab 1 (Eureka + Gateway + circuit breaker) với **8/8 assertion**.
- [ ] Giải thích được bằng lời 90s: *"Điều gì xảy ra khi payment-service chết giữa chừng request?"*
- [ ] Viết được bảng trade-off **6 phương án** từ memory (Part 9).
- [ ] Thiết kế được health check endpoint + TTL hợp lý cho 1 service cụ thể.
- [ ] Nhận diện được **3 failure scenario** trong Part 8 và chỉ ra metric phát hiện.
- [ ] Hoàn thành **11 câu assessment** tự chấm (đối chiếu đáp án sau khi nộp).

---

**Bài tiếp theo — Lesson 32: Event-Driven Microservices Communication.** Khi fan-out lớn và async trở thành chuẩn, messaging (Kafka/RabbitMQ) thay request/response qua gateway. Bài 31 cho bạn "đường đồng bộ"; bài 32 cho bạn "đường bất đồng bộ" — và khi nào dùng cái nào.
