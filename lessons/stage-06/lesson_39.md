# Lesson 39: Event-Driven Architecture & CQRS — Tách Write/Read Model cho hệ thống phân tán

> **Stage 6 | Module: Architecture | Thời lượng ước tính: 90–120 phút**
> **Bài trước:** stage-05/lesson_38.html — Async Processing and Backpressure
> **Bài sau:** stage-06/lesson_40.html — Event Sourcing and Temporal Modeling
> **Ngôn ngữ:** Java 17 + TypeScript/Node.js

---

## PART 1 – Learning Objectives

**Tên bài:** "Event-Driven Architecture & CQRS: Tách Write/Read Model cho hệ thống phân tán"

**Module:** Architecture (Stage 6) — Lesson 39.

**Objectives — sau bài này bạn có thể:**

1. Giải thích EDA bằng first principles — tại sao *temporal coupling* (coupling theo thời gian) là gốc rễ vấn đề của kiến trúc đồng bộ chặt.
2. Phân biệt **Command** vs **Event**, và vì sao Command không phải là Event (từ ngữ nghĩa, tính bất biến, khả năng bị từ chối).
3. Implement CQRS: tách **Write model** (normalized, transactional) khỏi **Read model** (denormalized, tối ưu cho view), với eventual consistency và projection.
4. Chọn đúng pattern: sync request/response vs pub/sub vs CQRS — và khi nào **không** cần CQRS.
5. Phát hiện & xử lý các lỗi đặc thù: dual-write problem, ordering violation, poison message, read-model drift.

**Prerequisites:** Lesson 38 (Async Processing & Backpressure — queue, consumer lag, ACK/NACK), kiến thức REST/DB cơ bản, module trước về messaging.

**Estimated time:** 90–120 phút (đọc 40', lab 50', assessment 30').

**Liên hệ bài trước/sau:** Bài 38 đưa backpressure & async queue — bài này dùng đúng primitives đó để xây pattern kiến trúc lớn hơn. Bài 40 mở rộng bằng Event Sourcing (event là nguồn sự thật duy nhất, thay vì chỉ là tín hiệu).

---

## PART 2 – Problem First

**Kịch bản production:** Hệ thống e-commerce thương mại điện tử (flash-sale, Black Friday):

- API `GET /products/{id}` phục vụ **50k RPS** để xem chi tiết + tồn kho, nhưng chỉ ~**200 RPS** là ghi (đặt hàng, chỉnh giá, cập nhật tồn kho).
- Database quan hệ duy nhất: mỗi read-heavy query (`JOIN` 5 bảng, filter full-text, aggregate doanh thu theo giờ) phải chạy trên **cùng connection pool** với write transaction → lock contention, p99 read tăng từ 30ms lên **2.5s**.
- Đơn đặt hàng cần gọi đồng bộ **8 service** (inventory, payment, shipping, loyalty...) qua HTTP → một service down = toàn bộ checkout timeout. "Temporal coupling" buộc mọi thứ phải online cùng lúc.

**Câu hỏi mở:**

1. Làm sao tách "đọc" khỏi "ghi" mà không tạo dual-write inconsistency?
2. Làm sao service A thông báo "đã đặt hàng" cho 7 service khác mà **không cần biết chúng là ai**, và không chết theo nếu chúng chết?

Đó chính là hai câu hỏi mà Event-Driven Architecture (EDA) và CQRS trả lời.

---

## PART 3 – Runnable Code First

### Code A — TypeScript: minimal EDA pub/sub + CQRS read-model projection

Không cần broker (in-memory EventEmitter để demo; trong production đổi sang Kafka/RabbitMQ — chỉ cần thay lớp `EventBus`).

**File `cqrs_demo.ts`:**

```typescript
// cqrs_demo.ts — EDA + CQRS demo (TypeScript, Node.js)
// Chạy: npx tsx cqrs_demo.ts   hoặc   node --experimental-strip-types cqrs_demo.ts

// ---------- DomainEvent ----------
interface DomainEvent {
  id: string;            // unique — dùng làm idempotency key
  type: string;          // "OrderPlaced" (past tense!)
  aggregateId: string;   // partition key trong broker thật
  payload: Record<string, unknown>;
  occurredAt: number;
  version: number;       // sequence trong aggregate — detect gap/reorder
}

// ---------- EventBus (in-memory; swap sang Kafka/RabbitMQ ở đây) ----------
type Handler = (e: DomainEvent) => Promise<void> | void;

class EventBus {
  private handlers = new Map<string, Handler[]>();
  private processed = new Set<string>(); // idempotency: dedup theo event.id

  subscribe(type: string, h: Handler): void {
    const list = this.handlers.get(type) ?? [];
    list.push(h);
    this.handlers.set(type, list);
  }

  async publish(e: DomainEvent): Promise<void> {
    if (this.processed.has(e.id)) {
      console.log(`  [bus] duplicate ${e.id} — skip (at-least-once demo)`);
      return;
    }
    this.processed.add(e.id);
    for (const h of this.handlers.get(e.type) ?? []) {
      await h(e); // trong broker thật: publish xong là ACK, handler chạy ở consumer
    }
  }
}

// ---------- WRITE MODEL ----------
class Order {
  id: string;
  productId: string;
  qty: number;
  status: "pending" | "placed";
  version: number;

  constructor(
    id: string,
    productId: string,
    qty: number,
    status: "pending" | "placed" = "pending",
    version = 0,
  ) {
    this.id = id;
    this.productId = productId;
    this.qty = qty;
    this.status = status;
    this.version = version;
  }
}

const writeModel = new Map<string, Order>(); // write store (transactional)

class OrderService {
  private bus: EventBus;

  constructor(bus: EventBus) {
    this.bus = bus;
  }

  placeOrder(cmd: { orderId: string; productId: string; qty: number }): DomainEvent {
    // 1. validate command
    if (cmd.qty <= 0) throw new Error("INVALID_COMMAND: qty must be > 0");
    if (writeModel.has(cmd.orderId)) throw new Error("INVALID_COMMAND: order exists");

    // 2. mutate aggregate
    const order = new Order(cmd.orderId, cmd.productId, cmd.qty, "placed", 1);
    writeModel.set(order.id, order); // commit state (demo: synchronous)

    // 3. publish event SAU commit — production: ghi vào outbox cùng transaction
    const event: DomainEvent = {
      id: `evt_${cmd.orderId}_${order.version}`,
      type: "OrderPlaced",
      aggregateId: order.id,
      payload: { productId: order.productId, qty: order.qty, status: order.status },
      occurredAt: Date.now(),
      version: order.version,
    };
    return event;
  }
}

// ---------- READ MODEL (projection) ----------
interface OrderSummary {
  orderId: string;
  productId: string;
  qty: number;
  status: string;
  placedAt: number;
}

const readModel = new Map<string, OrderSummary>(); // denormalized read store

class OrderSummaryProjector {
  private lagMs: number;

  constructor(lagMs = 500) {
    this.lagMs = lagMs;
  }

  register(bus: EventBus): void {
    bus.subscribe("OrderPlaced", async (e) => {
      // giả lập projection chậm (I/O tới read store)
      await new Promise((r) => setTimeout(r, this.lagMs));
      const p = e.payload as { productId: string; qty: number; status: string };
      readModel.set(e.aggregateId, {
        orderId: e.aggregateId,
        productId: p.productId,
        qty: p.qty,
        status: p.status,
        placedAt: e.occurredAt,
      });
      console.log(`  [projector] projected ${e.aggregateId} (lag=${this.lagMs}ms)`);
    });
  }
}

// ---------- helpers ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function eventually(
  cond: () => boolean, tries = 20, intervalMs = 50,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (cond()) return true;
    await sleep(intervalMs);
  }
  return cond();
}

// ---------- main ----------
async function main() {
  const bus = new EventBus();
  const projector = new OrderSummaryProjector(500); // projection lag 500ms
  projector.register(bus);
  const orders = new OrderService(bus);

  console.log("== 1. Write path ==");
  const evt = orders.placeOrder({ orderId: "O-1001", productId: "P-42", qty: 2 });
  console.log(`  write OK: order O-1001 committed, event ${evt.type}/${evt.id}`);

  console.log("\n== 2. Read-your-write ngay sau write (chưa projection) ==");
  const immediate = readModel.get("O-1001");
  console.log(`  readModel.get(O-1001) = ${immediate ? JSON.stringify(immediate) : "undefined"} `);
  console.log(`  -> read-your-write: CHƯA sẵn sàng (eventual consistency window)`);

  console.log("\n== 3. Publish → projector chạy async (500ms lag) ==");
  await bus.publish(evt);
  // publish() await handler → thực tế broker tách consumer; đây là demo
  console.log(`  after publish await: readModel has O-1001 = ${readModel.has("O-1001")}`);

  console.log("\n== 4. Poll đến khi read-model khớp write-model ==");
  const synced = await eventually(
    () => readModel.get("O-1001")?.status === writeModel.get("O-1001")?.status,
    20, 50,
  );
  console.log(`  synced = ${synced}`);
  console.log(`  read  : ${JSON.stringify(readModel.get("O-1001"))}`);
  console.log(`  write : ${JSON.stringify({ id: "O-1001", status: writeModel.get("O-1001")?.status })}`);

  console.log("\n== 5. Idempotency: publish lại cùng event ==");
  await bus.publish(evt); // duplicate → handler không chạy lại
  console.log(`  readModel size = ${readModel.size} (không nhân đôi)`);

  // ASSERTION
  const ok = synced && readModel.size === 1
    && readModel.get("O-1001")?.qty === writeModel.get("O-1001")?.qty;
  console.log(`\nASSERT: ${ok ? "PASS" : "FAIL"} — readModel === writeModel sau eventual sync`);
  if (!ok) process.exit(1);
}

main();
```

**Cách chạy:**

```bash
# Node 22+ (strip types trực tiếp):
node --experimental-strip-types cqrs_demo.ts
# hoặc qua tsx (khuyên dùng):
npx tsx cqrs_demo.ts
```

**Expected output:**

```
== 1. Write path ==
  write OK: order O-1001 committed, event OrderPlaced/evt_O-1001_1

== 2. Read-your-write ngay sau write (chưa projection) ==
  readModel.get(O-1001) = undefined
  -> read-your-write: CHƯA sẵn sàng (eventual consistency window)

== 3. Publish → projector chạy async (500ms lag) ==
  [projector] projected O-1001 (lag=500ms)
  after publish await: readModel has O-1001 = true

== 4. Poll đến khi read-model khớp write-model ==
  synced = true
  read  : {"orderId":"O-1001","productId":"P-42","qty":2,"status":"placed","placedAt":...}
  write : {"id":"O-1001","status":"placed"}

== 5. Idempotency: publish lại cùng event ==
  [bus] duplicate evt_O-1001_1 — skip (at-least-once demo)
  readModel size = 1 (không nhân đôi)

ASSERT: PASS — readModel === writeModel sau eventual sync
```

**Giải thích từng bước:**

1. **Command validation** — `placeOrder` kiểm tra command trước, từ chối nếu sai (command có thể bị reject; event thì không).
2. **Aggregate state change** — mutate `Order` rồi ghi vào write store (transaction commit trong production).
3. **Event emit sau commit** — event là *fact* đã xảy ra, chỉ được phát khi state đã thay đổi. Production: ghi event vào **outbox table cùng transaction** rồi relay sang broker (xem Part 4).
4. **Projector** — subscriber duy nhất, ghi read-model denormalized. Lag 500ms mô phỏng eventual consistency.
5. **Query** — `GET /orders/:id/summary` đọc từ read model, không đụng write DB.
6. **Idempotency** — `processed` set (inbox pattern) chặn duplicate; production dùng table/Redis SETNX có TTL.

**Cách kiểm tra:** assertion ở cuối tự poll (`eventually`, 20 lần × 50ms) và exit code 1 nếu fail — dùng được trong CI.

### Code B — Java 17: cùng domain, 2 model, benchmark

**File `CqrsDemo.java`** (single-file source launch, Java 17+, dùng H2 in-memory):

```java
// CqrsDemo.java — Java 17 single-file source launch
// Chạy: java CqrsDemo.java
// Benchmark: write-model (JOIN 2 bảng) vs read-model (denormalized, chỉ-đọc)

import java.sql.*;
import java.util.*;

public class CqrsDemo {
  // ---------- Command (write) model: normalized ----------
  record ProductRow(long id, String name, long categoryId, long priceCents, int stock) {}

  // ---------- Query (read) model: denormalized — category name đã JOIN sẵn ----------
  record ProductView(long id, String name, String categoryName, long priceCents, int stock) {}

  static Connection open() throws Exception {
    return DriverManager.getConnection(
      "jdbc:h2:mem:cqrs;DB_CLOSE_DELAY=-1", "sa", "");
  }

  static void seed(Connection c) throws Exception {
    try (Statement s = c.createStatement()) {
      s.execute("DROP ALL OBJECTS");
      s.execute("CREATE TABLE category(id BIGINT PRIMARY KEY, name VARCHAR(100))");
      s.execute("CREATE TABLE product(id BIGINT PRIMARY KEY, name VARCHAR(100)," +
                " category_id BIGINT, price_cents BIGINT, stock INT)");
      // read model: category đã JOIN sẵn → không cần JOIN khi query
      s.execute("CREATE TABLE product_view(id BIGINT PRIMARY KEY, name VARCHAR(100)," +
                " category_name VARCHAR(100), price_cents BIGINT, stock INT)");
      s.execute("INSERT INTO category VALUES (1,'Electronics'),(2,'Books'),(3,'Home')");
      String[] catNames = {"Electronics", "Books", "Home"};
      for (int i = 1; i <= 1000; i++) {
        int cat = (i % 3) + 1;
        s.execute("INSERT INTO product VALUES (" + i + ",'Product " + i + "'," +
                  cat + "," + (1000 + i) + "," + (i % 50) + ")");
        s.execute("INSERT INTO product_view VALUES (" + i + ",'Product " + i +
                  "','" + catNames[cat - 1] + "'," + (1000 + i) + "," + (i % 50) + ")");
      }
    }
  }

  // Query 1 — write model: bắt buộc JOIN category
  static long queryWriteModel(Connection c) throws Exception {
    long sum = 0;
    try (PreparedStatement p = c.prepareStatement(
        "SELECT p.id, p.name, cat.name, p.price_cents FROM product p " +
        "JOIN category cat ON cat.id = p.category_id WHERE p.stock > 0 LIMIT 100");
         ResultSet rs = p.executeQuery()) {
      while (rs.next()) sum += rs.getLong(4);
    }
    return sum;
  }

  // Query 2 — read model: không JOIN, cột sẵn trong view
  static long queryReadModel(Connection c) throws Exception {
    long sum = 0;
    try (PreparedStatement p = c.prepareStatement(
        "SELECT id, name, category_name, price_cents FROM product_view WHERE stock > 0 LIMIT 100");
         ResultSet rs = p.executeQuery()) {
      while (rs.next()) sum += rs.getLong(4);
    }
    return sum;
  }

  static double bench(java.util.function.Supplier<Long> q, int rounds) {
    q.get(); // warmup JIT
    long t0 = System.nanoTime();
    long acc = 0;
    for (int i = 0; i < rounds; i++) acc += q.get();
    long t1 = System.nanoTime();
    if (acc == 0) throw new AssertionError("empty result");
    return (t1 - t0) / 1_000_000.0 / rounds; // ms/query trung bình
  }

  public static void main(String[] args) throws Exception {
    try (Connection c = open()) {
      seed(c);
      final Connection conn = c;
      int ROUNDS = 1000;

      double wMs = bench(() -> { try { return queryWriteModel(conn); } catch (Exception e) { throw new RuntimeException(e); } }, ROUNDS);
      double rMs = bench(() -> { try { return queryReadModel(conn); } catch (Exception e) { throw new RuntimeException(e); } }, ROUNDS);

      System.out.println("== CQRS demo: Write model vs Read model ==");
      System.out.printf("Write model (JOIN category)   : %.3f ms/query  (1000 vòng)%n", wMs);
      System.out.printf("Read  model (denormalized)    : %.3f ms/query  (1000 vòng)%n", rMs);
      System.out.printf("Speedup                       : %.1fx%n", wMs / rMs);
      System.out.println();
      System.out.println("NOTE: đây là demo H2 in-memory — benchmark thực tế phụ thuộc");
      System.out.println("workload, lock contention, cache, dữ liệu thật. Số liệu mang tính minh họa.");
      System.out.println();
      System.out.println("Trade-off: write model phải JOIN khi query (đúng dữ liệu nguồn),");
      System.out.println("read model nhanh hơn nhưng phải thực hiện projection từ event để giữ nhất quán.");
    }
  }
}
```

**Cách chạy:**

```bash
# Cần jar H2 (vd h2-2.2.224.jar — tải từ https://www.h2database.com/html/download.html)
java -cp h2.jar CqrsDemo.java   # Java 17+ (single-file source launch, không cần javac trước)
```

**Expected output (mang tính minh họa — số ms tùy máy):**

```
== CQRS demo: Write model vs Read model ==
Write model (JOIN category)   : 0.0xx ms/query  (1000 vòng)
Read  model (denormalized)    : 0.0xx ms/query  (1000 vòng)
Speedup                       : ~2–3x (tùy máy)

NOTE: đây là demo H2 in-memory — benchmark thực tế phụ thuộc
workload, lock contention, cache, dữ liệu thật. Số liệu mang tính minh họa.

Trade-off: write model phải JOIN khi query (đúng dữ liệu nguồn),
read model nhanh hơn nhưng phải thực hiện projection từ event để giữ nhất quán.
```

**Cách kiểm tra chung:** mỗi code block có comment `EXPECT`/expected output khớp output thật; nút copy; hướng dẫn chạy đã liệt kê cho từng OS (bash/zsh; Windows dùng `npx tsx` hoặc `java CqrsDemo.java` trong PowerShell).

---

## PART 4 – First Principles Explanation

### Bản chất: 2 trục coupling

- **Spatial coupling** — biết nhau (phải biết địa chỉ/endpoint của đối phương).
- **Temporal coupling** — *phải cùng thời gian* (đối phương phải online đúng lúc mình gọi).

RPC/HTTP đồng bộ bắt **cả hai trục**. Event chỉ giữ spatial (biết channel/topic) và **bỏ temporal**: người gửi không cần người nhận online. Đây là lợi ích gốc rễ, mọi thứ khác (retry, fan-out, resilience) đều suy ra từ đây.

### What / Why / How / Internals

- **Event** = "fact that happened" — bất biến, quá khứ: `OrderPlaced`, `StockReserved`. Không thể từ chối một sự thật đã xảy ra.
- **Command** = "intent to do" — có thể bị từ chối (`PlaceOrder` → 409 nếu hết hàng).
- **EDA** = hệ thống giao tiếp bằng việc phát/tiếp nhận sự kiện qua channel (broker): Kafka, RabbitMQ, SNS/SQS, EventBridge, NATS.
- **CQRS** = tách **command model** (write: normalized, transactional, đúng business rules) khỏi **query model** (read: denormalized, tối ưu cho từng view).

### Lifecycle / data flow

```
Command → validate/aggregate → transaction commit (kèm outbox)
  → outbox relay (poller/CDC) → broker
  → subscribers (projectors) → read store → Query API
```

- **At-least-once delivery** → handler **bắt buộc idempotent**.
- Broker **không** là source of truth (khác Event Sourcing — Bài 40).

### Đảm bảo atomicity: Dual-write problem

Ghi DB rồi publish broker là **2 thao tác không atomic**: commit OK nhưng publish fail → event mất vĩnh viễn (event đã "hứa" nhưng không tới). Giải pháp:

- **Transactional Outbox** — ghi event vào bảng `outbox` **cùng transaction** với state change; relay (poller hoặc CDC Debezium) đọc outbox rồi publish sang broker. Mọi thứ atomic ở tầng DB.
- **Inbox pattern** — consumer ghi `eventId` vào bảng `inbox` trước khi xử lý; duplicate delivery bị skip.

### Memory / performance

Read-model denormalization **đổi** write complexity + storage lấy read latency (không JOIN, cột sẵи). Projection lag = chi phí của eventual consistency — bạn luôn "trả" bằng một trong: latency, storage, hoặc độ phức tạp.

### Giả định (assumptions)

1. Events không thay đổi sau khi phát (append-only, immutable).
2. Mọi consumer tự xử lý được versioning của schema.
3. Broker không là nguồn sự thật duy nhất — nguồn sự thật là write model (hoặc event store nếu là Event Sourcing).

---

## PART 5 – Deep Technical Exploration

### Architecture patterns

- **Pub/sub broker:** Kafka (partition + consumer group), RabbitMQ (queue + exchange), SNS/SQS, EventBridge, NATS.
- **Topology:** competing consumers (1 queue, N consumer — scale throughput) vs fan-out subscription (1 message → N queue — scale consumers độc lập).
- **Choreography vs orchestration:** choreography = mỗi service tự react event (decoupled, khó trace); orchestration = saga orchestrator điều phối (dễ trace, thêm 1 component trung tâm).

### Ordering & partitioning

- Kafka **partition key = `aggregateId`** → giữ thứ tự event trong cùng 1 aggregate.
- Global order (toàn hệ thống) **hiếm khi cần và đắt** (single partition = bottleneck).
- Event mang `version`/sequence → projector detect **gap** và reorder khi retry.

### Delivery semantics

| Semantics | Mô tả | Chi phí |
|---|---|---|
| At-most-once | Fire & forget, có thể mất | Rẻ nhất, mất data |
| At-least-once | Redelivery tới khi ACK | **Phải idempotent** |
| Exactly-once | Idempotent producer + transactional consume (Kafka transactions) | Đắt nhất, chỉ trong phạm vi broker |

### CQRS read model options

- **Redis cache** — đọc siêu nhanh, TTL, không query phức tạp.
- **Elasticsearch** — full-text search, aggregate, nhưng rebuild index đắt.
- **Separate DB (Postgres read replica / document store)** — query flexibility cao.
- **Materialized view / denormalized table cùng DB** — ít ops nhất, ít gain nhất.

### Scalability

- Consumer group scale-out theo partition; số partition = giới hạn parallelism.
- **Projection rebuild:** replay toàn bộ event stream → warm read model; blue/green index swap cho Elasticsearch (build index mới → alias switch).

### Failure handling

- **Poison message** → retry giới hạn → **DLQ** (dead-letter queue) → alert → quarantine & replay sau fix.
- Consumer crash → offset chưa commit → redelivery → cần idempotency.
- **Schema evolution:** Avro/Protobuf + schema registry, backward/forward compatibility check trong CI, upcaster khi đọc event cũ.

### Concurrency

- **Optimistic concurrency** trên write aggregate (`version` check khi commit).
- Projector **single-threaded per partition** để tránh race giữa 2 event cùng aggregate.
- **Read-your-write session consistency:** client chờ ack, sticky routing, hoặc poll với UX "pending".

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Sync RPC vs Event-Driven (sequence)

```mermaid
sequenceDiagram
  participant C as Checkout Service
  participant B as Broker
  participant I as Inventory
  participant P as Payment
  participant N as Notification

  rect rgb(255, 230, 230)
  Note over C,I,P,N: (a) SYNC RPC — 8 hop đồng bộ — temporal coupling
  C->>I: POST /reserve (HTTP, timeout 2s)
  I-->>C: 200 OK
  C->>P: POST /charge
  P-->>C: 500 ERROR  → checkout TIMEOUT toàn bộ
  Note over C,P: Payment down = cascade failure, cả 8 service phải online cùng lúc
  end

  rect rgb(230, 255, 230)
  Note over C,B,I,P,N: (b) EDA PUB/SUB — publish rồi đi việc khác
  C->>B: publish OrderPlaced (kèm StockReserved, PaymentRequested)
  B-->>I: deliver event (retry nếu I offline)
  B-->>P: deliver event
  B-->>N: deliver event
  Note over B,N: Decoupling: C không biết I/P/N là ai; N chết không ảnh hưởng C
  end
```

**Chú thích:** (a) mỗi arrow là một điểm failure — một 5xx/timeout lan sang toàn chain. (b) sender chỉ cần broker online; receiver offline → broker giữ message, redelivery khi quay lại. Đây chính là "bỏ temporal coupling".

### Sơ đồ 2 — CQRS Architecture flowchart

```mermaid
flowchart LR
  Client[Client / Frontend]
  subgraph WRITE_SIDE["Write side (normalized, transactional)"]
    CmdAPI[Command API<br/>POST /orders]
    WDB[(Write DB<br/>orders, order_items)]
    Outbox[(Outbox table<br/>cùng transaction)]
  end
  Broker[(Message Broker<br/>Kafka / RabbitMQ)]
  subgraph READ_SIDE["Read side (denormalized, optimized per view)"]
    Proj[Projector]
    RDB[(Read store<br/>order_summaries)]
    ES[(Elasticsearch<br/>search)]
    Cache[(Redis cache)]
  end
  QueryAPI[Query API<br/>GET /orders/:id/summary]

  Client --> CmdAPI --> WDB
  WDB -.same tx.-> Outbox --> Broker --> Proj --> RDB
  Proj --> ES
  Proj --> Cache
  Client --> QueryAPI --> RDB
  QueryAPI -.-> ES
  QueryAPI -.-> Cache

  style WRITE_SIDE fill:#1e3a5f,stroke:#4a90d9,color:#fff
  style READ_SIDE fill:#3d1e5f,stroke:#9060d9,color:#fff
```

**Chú thích:** ranh giới write/read nằm giữa Outbox và Projector. **Eventual consistency window** = thời gian từ khi Outbox relay đến khi Projector ghi xong read store. Query API **không bao giờ** đọc write DB.

### Sơ đồ 3 — Transactional Outbox vs Dual-write sai

```mermaid
sequenceDiagram
  participant App as App Service
  participant DB as Database
  participant O as Outbox / CDC
  participant K as Broker

  rect rgb(255, 230, 230)
  Note over App,K: DUAL-WRITE SAI — 2 thao tác không atomic
  App->>DB: BEGIN; UPDATE order...; COMMIT
  App->>K: publish event  ← CRASH tại đây
  Note over App,DB: DB đã commit nhưng event MẤT vĩnh viễn<br/>subscribers không bao giờ biết
  end

  rect rgb(230, 255, 230)
  Note over App,K: TRANSACTIONAL OUTBOX — atomic ở tầng DB
  App->>DB: BEGIN; UPDATE order...; INSERT INTO outbox(event...); COMMIT
  Note over DB: 2 thao tác trong CÙNG transaction — hoặc cả 2 thành công, hoặc cả 2 rollback
  O->>DB: poll/CDC đọc outbox
  O->>K: publish event
  K-->>O: ACK
  O->>DB: đánh dấu đã relay (xóa/flag)
  end
```

**Chú thích:** điểm atomicity nằm ở DB transaction. Broker chỉ nhận event **sau khi** DB commit chắc chắn. Nếu relay chết giữa chừng → outbox row chưa flag → lần poll sau relay lại (at-least-once → consumer idempotent).

### Sơ đồ 4 — Eventual consistency timeline & UX strategy

```mermaid
gantt
  title Read-your-write: command OK → projection done
  dateFormat x
  axisFormat %S.%Ls
  section Timeline
  Command commit (write DB)          :done, t0, 0s, 0.1s
  Outbox relay → Broker              :active, a1, after t0, 0.3s
  Projector xử lý (lag Δ)            :crit, a2, after a1, 0.5s
  Read store cập nhật                :milestone, m1, after a2, 0s
```

**Scenario UX:** user bấm "Đặt hàng" → server trả `202 Accepted` + `orderId` + status `pending`. User refresh ngay → đọc từ read-model chưa cập nhật → **đừng** hiện "không có đơn". Chiến lược:

1. **Optimistic UI** — hiển thị đơn hàng pending từ response của command (không chờ read-model).
2. **Redirect đến trạng thái pending** — trang `GET /orders/:id` (có thể đọc từ write model cho "own order" hoặc trả từ cache đã set ngay lúc command).
3. **Client poll** — `GET /orders/:id/summary?wait=true` hoặc poll mỗi 500ms tới khi `ready`.
4. **Đo projection lag SLO** — p99 lag < 800ms (xem Part 7).

### Sơ đồ 5 (tùy chọn) — Consumer group + partition

```mermaid
flowchart LR
  T[Topic: orders] --> P0[Partition 0]
  T --> P1[Partition 1]
  T --> P2[Partition 2]
  P0 --> C1[Consumer 1]
  P1 --> C1
  P2 --> C2[Consumer 2]
  C1 --> H1[Handler idempotent]
  C2 --> H2[Handler idempotent]
  C1 -.crash→rebalance.-> C2
  C2 -.đ nhận thêm partition.-> P0
```

**Chú thích:** khi C1 chết, group protocol **rebalance** — C2 nhận cả partition 0. Số partition = giới hạn parallelism tối đa; thêm consumer vượt số partition thì không tăng throughput.

---

## PART 7 – Real-World Engineering

### Tình huống chính — Flash-sale order flow của sàn e-commerce

**Write path:**

1. Command `PlaceOrder` → Order aggregate validate tồn kho (optimistic lock trên `stock` version) → commit + ghi outbox 3 event: `OrderPlaced`, `StockReserved`, `PaymentRequested`.
2. Outbox relay → Kafka topic `orders.events` (partition key = `orderId`).

**Subscribers (choreography):**

| Subscriber | Hành động | Read store |
|---|---|---|
| Inventory service | Trừ kho (`stock = stock - qty`, idempotent theo `eventId`) | — |
| Payment service | Tạo invoice, gọi PSP | — |
| Notification service | Push Zalo/email | — |
| Analytics projector | Ghi `daily_sales` pre-aggregate theo giờ | Read DB |
| Search indexer | Cập nhật `product.stock` trong Elasticsearch | Elasticsearch |

**Read path:**

- Homepage/listing/detail → **Elasticsearch + Redis cache** (không đụng primary DB).
- Dashboard doanh thu → read-model đã pre-aggregate theo giờ (không query `SUM` trên transaction log).
- `GET /orders/:id/summary` → `order_summaries` table.

**Số liệu minh họa (workload minh họa, không phải benchmark thực):**

- 50k RPS read trên 3 node read-replica; 200 RPS write trên 1 primary.
- Projection lag p99 < 800ms trong normal operation.
- Outbox relay throughput: 5k events/s (poll interval 100ms, batch 500).

**Bài học rút ra:** checkout không còn phụ thuộc 8 service online cùng lúc (choreography + retry + DLQ). Đổi lại phải đầu tư **observability**: projection lag, outbox age, DLQ depth, correlationId trace xuyên event.

### Tình huống phụ — Bank ledger / fintech

Ngân hàng dùng **event** cho statement: mỗi giao dịch là một event (`Debited`, `Credited`) append-only — không thể sửa lịch sử (compliance/audit trail). Nhưng **balance check** vẫn cần **read-model riêng**: một projection `account_balance` được cập nhật từ events, cho phép `GET /balance` O(1) mà không scan toàn bộ lịch sử giao dịch. Đây là CQRS + (gợi ý) Event Sourcing — chính là cầu nối sang Bài 40.

---

## PART 8 – Failure Scenarios

Mỗi scenario: **symptoms → root cause → detection → mitigation**.

### 1. Dual-write inconsistency

- **Symptoms:** subscriber không bao giờ nhận event; "đơn hàng đã đặt nhưng kho không trừ".
- **Root cause:** commit DB thành công nhưng publish broker fail (hoặc ngược lại) — 2 thao tác không atomic.
- **Detection:** monitor **outbox table age** (`SELECT now() - created_at FROM outbox WHERE NOT published` > threshold → alert); metric "events published vs commands committed".
- **Mitigation:** **Transactional Outbox** / CDC (Debezium); không bao giờ publish trực tiếp sau commit mà không qua outbox.

### 2. Duplicate delivery (at-least-once)

- **Symptoms:** trừ kho 2 lần cho 1 đơn; số liệu analytics bị double-count.
- **Root cause:** consumer crash sau khi xử lý nhưng trước khi ACK → broker redelivery.
- **Detection:** log `eventId` trùng trong `processed_events`; đối chiếu "số event xử lý" vs "số thay đổi state".
- **Mitigation:** **idempotency key** = `eventId`: bảng `processed_events` (inbox) insert trước khi xử lý (unique constraint), hoặc Redis `SETNX eventId 1 EX 86400`. Lưu ý: `UPDATE stock = stock - qty` **không** idempotent (chạy 2 lần = trừ 2 lần) — phải check inbox trước.

### 3. Poison message

- **Symptoms:** consumer crash loop, lag phình nhanh, 1 partition đứng yên.
- **Root cause:** message malformed (schema sai, null field bắt buộc) → handler throw mỗi lần retry.
- **Detection:** crash loop alert; `retry_count` trên message vượt ngưỡng; lag spike đơn lẻ theo partition.
- **Mitigation:** retry giới hạn (ví dụ 3 lần) → **DLQ** + alert; quarantine, fix code/schema, `replayDlq()` sau khi fix.

### 4. Ordering violation

- **Symptoms:** projector crash khi thấy `OrderShipped` trước `OrderPlaced`; read-model dữ liệu sai (status nhảy loạn).
- **Root cause:** retry làm event đến sai thứ tự; 2 consumer xử lý cùng partition song song (vi phạm nếu không giữ thứ tự).
- **Detection:** version gap detector — `event.version > lastVersion + 1` → log gap; metrics "out-of-order events".
- **Mitigation:** per-aggregate version check (bỏ qua hoặc buffer nếu version ≤ đã xử lý); partition key = aggregateId; retry với backoff; projector single-threaded per partition.

### 5. Read-your-write violation

- **Symptoms:** user đặt hàng xong refresh thấy "chưa có" → support ticket.
- **Root cause:** projection lag — read-model chưa nhận event.
- **Detection:** đo **projection lag SLO** (event.occurredAt vs projector appliedAt); alert khi p99 > 1s.
- **Mitigation:** UX strategy (Part 6.4): optimistic UI, pending state, client poll; session stickiness nếu cần strong-ish consistency; giảm lag bằng cách scale projector.

### 6. Event schema breaking change

- **Symptoms:** team B crash lúc 2 giờ sáng sau khi team A thêm field bắt buộc / đổi kiểu.
- **Root cause:** không có compatibility contract giữa producer và consumer.
- **Detection:** schema registry compatibility check trong CI; consumer crash rate sau deploy.
- **Mitigation:** Avro/Protobuf + schema registry (BACKWARD/FORWARD compatibility); quy trình RFC cho breaking change; **upcaster** khi đọc event version cũ; thêm field optional trước, migrate dần.

### 7. Consumer lag / broker overload (kết nối Lesson 38)

- **Symptoms:** reads stale (dashboard doanh thu cũ 10 phút), lag dashboard đỏ.
- **Root cause:** traffic spike → throughput consumer < arrival rate (Lesson 38: backpressure).
- **Detection:** consumer lag depth metric; alert theo rate of change (lag đang tăng không giảm).
- **Mitigation:** autoscale consumer theo lag (scale-out tới số partition); backpressure upstream; DLQ policy để chặn poison giữ chân partition; alert trên lag depth — đây là **SLO sống còn** của EDA.

### 8. Security — PII trong event payload

- **Symptoms:** log toàn bộ broker chứa CMND/số thẻ; violation GDPR/PCI.
- **Root cause:** event payload copy nhạy cảm "cho tiện".
- **Detection:** scan payload schema cho PII field; audit log access topic.
- **Mitigation:** **redaction/pseudonymization** khi publish (chỉ giữ `customerId` hash); encrypted topics; IAM/RBAC cho từng topic; retention ngắn cho topic chứa PII.

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — Pattern lựa chọn

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| Sync REST/RPC | Đơn giản, dễ debug, read-your-write ngay | Temporal coupling, cascade failure, khó scale read/write riêng | Thấp | Tốt cho read nhẹ; tệ khi lock contention | Thấp | CRUD đơn giản, 1 service, workload cân bằng |
| Event-Driven pub/sub (choreography) | Decoupled, resilient, fan-out tự nhiên | Khó trace causality, "event spaghetti", eventual consistency | Trung bình | Throughput cao, retry free | Trung bình (broker + observability) | Side-effects đa subscriber, tách service |
| Orchestration (saga) | Dễ trace, có compensation rõ ràng, control flow tập trung | Bottleneck trung tâm, thêm 1 component phải vận hành | Trung bình–cao | Giảm một hop so với choreography? — phụ thuộc engine | Trung bình (workflow engine) | Multi-step business cần rollback rõ |
| CQRS (write + read model) | Read nhanh, scale read/write riêng, query patterns đa dạng | Eventual consistency, 2 model phải giữ đồng bộ, ops phức tạp | Cao | Read rất nhanh; write tăng chi phí projection | Cao (read store + projector + lag monitoring) | Read/write lệch mạnh (50k read vs 200 write) |
| CQRS + Event Sourcing | Audit trail đầy đủ, replay được, temporal query | Model phức tạp nhất, learning curve cao, event schema evolve khó | Rất cao | Replay/build lâu khi stream lớn | Rất cao | Fintech/audit cần lịch sử bất biến (Bài 40) |
| Hybrid (sync cho read-your-write, async cho side-effects) | Cân bằng UX và decoupling | Phức tạp hơn mỗi kiểu riêng | Trung bình | Tốt tổng thể | Trung bình | **Mặc định an toàn** cho đa số hệ thống |

### Bảng 2 — Read-model storage cho CQRS

| Read store | Consistency | Read latency | Query flexibility | Rebuild cost | Ops burden | When |
|---|---|---|---|---|---|---|
| Postgres read replica | Eventual (replication lag ms) | ~ms, JOIN được | Cao (SQL đầy đủ) | Thấp (copy) | Thấp | Query phức tạp, data strong consistency tương đối |
| Redis cache | Eventual (TTL + invalidation) | Sub-ms | Thấp (key-value, ít query) | Trung bình (warm cache) | Trung bình | Hot key, session, counters |
| Elasticsearch | Eventual (refresh interval ~1s) | Ms với full-text | Cao (search, aggregate) | **Cao** (rebuild index, blue/green) | Cao | Full-text search, faceted listing |
| Materialized view cùng DB | Xấp xỉ sync (trigger/CDC) | ~ms, bỏ JOIN được | Trung bình | Thấp | Thấp | Đơn giản hóa query, ít gain nhất |
| Denormalized table cùng DB | Xấp xỉ sync (cùng transaction) | Nhanh nhất (no JOIN) | Trung bình | Thấp | Thấp–trung bình | Read-heavy trong cùng DB, tránh lock |

### Ghi chú quyết định

> **"Không phải mọi API cần CQRS."** Chỉ tách khi:
> 1. Read/write workload **lệch mạnh** (ví dụ 250:1);
> 2. Query patterns **đa dạng** (list, search, aggregate — 1 model không tối ưu được);
> 3. Đội sẵn sàng trả chi phí: eventual consistency UX, 2 pipeline deploy, observability lag/DLQ.
>
> Nếu không — 1 model + index tốt + cache vẫn là lựa chọn đúng. CQRS là **tối ưu hóa truy vấn**, không phải default cho mọi service.

---

## PART 10 – Hands-on Labs

### Lab 1 — "Đơn hàng & eventual consistency" (TypeScript, gần production)

**Problem:** Xây mini checkout: command `PlaceOrder` publish `OrderPlaced`, projector ghi read-model, query endpoint trả summary.

**Requirements:**

- Outbox in-memory nhưng **transactional** (cùng "commit" với state change — mô phỏng DB transaction bằng hàm `withTx`).
- Idempotent projector: xử lý lại event 2 lần **không đổi kết quả**.
- Poll-based read-your-write.

**Starter code (skeleton — hoàn thiện phần `// TODO`):**

```typescript
// lab1_starter.ts — chạy: npx tsx lab1_starter.ts
interface DomainEvent {
  id: string; type: string; aggregateId: string;
  payload: Record<string, unknown>; occurredAt: number; version: number;
}

// Outbox: ghi event CÙNG lúc commit state — mô phỏng transaction
class Outbox {
  rows: DomainEvent[] = [];
  publishFail = false; // để mô phỏng broker down

  // TODO(1): withTx(fn) — chạy fn, nếu throw thì rollback cả state lẫn outbox;
  // nếu publishFail thì KHÔNG commit (ném lỗi) — chứng minh không dual-write
  async withTx(fn: () => void): Promise<void> {
    // YOUR CODE
    throw new Error("TODO");
  }

  relay(bus: { publish: (e: DomainEvent) => Promise<void> }): Promise<void> {
    // TODO(1): publish từng row rồi đánh dấu đã relay (xóa khỏi outbox)
    throw new Error("TODO");
  }
}

class OrderService {
  state = new Map<string, { id: string; status: string; version: number }>();
  constructor(private outbox: Outbox) {}

  placeOrder(orderId: string): void {
    // TODO(1): với outbox.withTx — mutate state + outbox.rows.push(event OrderPlaced)
    throw new Error("TODO");
  }
}

// TODO(2): inbox dedup — bảng processed_events
class IdempotentProjector {
  processed = new Set<string>();
  readModel = new Map<string, { status: string }>();

  handle(e: DomainEvent): void {
    // TODO(2): if (this.processed.has(e.id)) return; trước khi ghi readModel
    //           sau khi ghi → this.processed.add(e.id)
    throw new Error("TODO");
  }
}

// ===== Test harness — KHÔNG cần sửa =====
async function run() {
  let pass = 0, fail = 0;
  const check = (name: string, cond: boolean) => {
    console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
    cond ? pass++ : fail++;
  };

  // Test A: duplicate publish → read-model không đổi
  // Test B: publish fail (outbox.publishFail=true) → state rollback, outbox rỗng
  // Test C: projection lag 500ms → poll eventually đồng bộ

  console.log(`\n${pass}/5 assertions xanh`);
  process.exit(fail === 0 ? 0 : 1);
}
run();
```

**Tasks:**

1. Implement `withTx` commit-then-publish đúng thứ tự: state change + outbox rows trong 1 "transaction"; nếu publish fail → rollback.
2. Thêm `processed_events` inbox vào projector.
3. Chạy script mô phỏng consumer crash giữa chừng (throw sau khi ghi readModel nhưng chưa add inbox → chạy lại → dedup hoạt động) → chứng minh không mất/duplicate.

**Test cases:**

| # | Case | Expected |
|---|---|---|
| A | Publish cùng event 2 lần | read-model không đổi, `processed` size = 1 |
| B | `publishFail=true` khi placeOrder | exception ném, state KHÔNG có order, outbox rỗng |
| C | Projection lag 500ms | poll 20×50ms → eventually khớp |
| D | Crash giữa handle (trước inbox add) → retry | lần 2 skip do inbox, state không double-count |
| E | Outbox relay 2 lần (relay lặp) | consumer chỉ xử lý 1 lần (inbox) |

**Acceptance:** 5/5 assertion xanh; log chứng minh eventual consistency (dòng "CHƯA sẵn sàng" → "synced = true").

**Extension:** swap in-memory bus sang Redis Streams (`XADD`/`XREADGROUP`); thêm DLQ: handler throw 3 lần → ghi `dlq` array + alert log.

### Lab 2 — "Tách Read model cho catalog 50k RPS" (Java 17)

**Problem:** cùng 1 DB, read query chậm do write lock; tách thành write repo + denormalized read store.

**Requirements:** 2 repository interface (`ProductWriteRepository`, `ProductReadRepository`), projection từ `ProductUpdated` event, benchmark 1000 read trước/sau bằng `System.nanoTime()`.

**Tasks:**

1. Thiết kế schema read-model: denormalize `category_name` vào `product_view` row (bỏ JOIN).
2. Implement projector: `ProductUpdated` → `UPDATE product_view SET ...` (idempotent theo `eventId`).
3. Đo benchmark & giải thích: tại sao nhanh hơn (bỏ JOIN, bỏ lock read trên write table, query plan đơn giản hơn).

**Starter:**

```java
// TODO: 2 interface + projector + benchmark như Code B ở Part 3
interface ProductWriteRepository {
  void updatePrice(long id, long priceCents, long eventId) throws Exception;
}
interface ProductReadRepository {
  List<ProductView> listInStock(int limit) throws Exception;
}
// ProductUpdatedProjector.handle(Event e): update product_view idempotent
// Benchmark: System.nanoTime() 1000 vòng truy vấn read trước (JOIN) và sau (view)
```

**Acceptance:** in bảng benchmark (ms/query trước/sau) + viết 3 dòng giải thích trade-off: write phải cập nhật nhiều chỗ hơn → projector giữ nhất quán.

**Extension:** thêm full-text search bằng SQLite FTS5 (`CREATE VIRTUAL TABLE ... USING fts5`) và so sánh với `LIKE '%...%'`.

### Lab 3 — "Sự cố production: DLQ & schema evolution" (ops-focused, gần production)

**Problem:** mô phỏng consumer nhận event version 2 có field mới → crash; và 1 event malformed rơi vào vòng lặp retry.

**Requirements:** script Node mô phỏng broker với retry + DLQ; consumer fail → NACK → retry 3 lần → DLQ; alert log có `correlationId`.

**Tasks:**

1. Viết **schema validation** trước khi handle (zod/manual check; reject → throw `SchemaError`).
2. Implement **DLQ + `replayDlq()`**: retry 3 lần với backoff (100ms, 200ms, 400ms) → đẩy sang `dlq[]`; `replayDlq()` cho phép re-feed sau fix.
3. Viết **runbook 5 dòng cho on-call**:

```
Runbook: consumer crash / lag tăng
1. Kiểm tra DLQ depth và correlationId của message lỗi gần nhất.
2. Xác định: poison (schema) hay code bug — xem stack trace trong log.
3. Nếu poison: deploy fix/upcaster, KHÔNG restart mù quáng.
4. Gọi replayDlq() — quan sát lag giảm và không crash lại.
5. Nếu lặp lại lần 3: escalate, giữ partition, mở incident.
```

**Acceptance:** poison message **không chặn partition** (các message sau vẫn xử lý được); replay sau fix thành công; log có `correlationId` xuyên retry → DLQ → replay.

---

## PART 11 – Staff Engineer Perspective

> Thảo luận theo level — không phải checklist cứng.

**Senior cần gì:**

- Implement được 1 pipeline event end-to-end với **outbox + idempotency** — không phải chỉ "gửi message vào queue".
- Biết chọn sync vs async cho từng use-case: "trang này cần read-your-write không? Side-effect này cần biết kết quả ngay không?"
- Debug được **consumer lag**: đọc lag metric, xác định do throughput hay poison, biết khi nào scale-out không cứu được (partition đã max).

**Staff cần sâu hơn:**

- Design hệ thống multi-service: **choreography vs orchestration** cho dòng tiền/đơn hàng — khi nào cần áp dụng **saga** để giữ consistency xuyên service (compensation: `OrderCancelled` khi payment fail).
- **Capacity planning** cho broker: số partition = parallelism tối đa; retention policy (event lưu bao lâu?); throughput budget (producer rate vs consumer group capacity).
- **Migration strategy** kiểu strangler: thêm read-model song song → dual-read với **shadow traffic** (đọc 2 nơi, log diff, chỉ serve 1) → cutover → gỡ read cũ. Tránh big-bang đổi model giữa production.

**Principal quan tâm chiến lược:**

- Event-driven như **contract giữa các team**: ownership domain (ai sở hữu topic `orders.events`?), schema governance (ai được phép đổi event schema? quy trình RFC?), tránh **"event spaghetti"** — event không rõ nguồn, hard-to-trace causality → bắt buộc **correlationId + distributed tracing** xuyên các event chain.
- **Trade-off tổ chức:** decentralized autonomy (mỗi team tự topic, tự deploy) vs operational burden (mỗi team tự lo DLQ, monitoring → có team nào làm đúng không?). Có khi "2 topics dùng chung 1 consumer group" là vấn đề political, không phải technical.
- **Build-vs-manage:** self-host Kafka (kiểm soát, nhưng cần team SRE lo cluster, partition rebalance, upgrade) vs managed (Confluent/EventBridge — trả tiền, bớt on-call).
- **TCO:** read-model storage (3× data), rebuild infra (index blue/green), on-call cho lag/DLQ — tất cả phải nằm trong business case.

**Quyết định kiến trúc tiêu biểu:** *"Chúng ta có cần CQRS không, hay chỉ cần async side-effects?"* — CQRS chỉ win khi read model **khác hẳn** query pattern của write model. Phân tích **chi phí tổ chức và on-call**, không chỉ kỹ thuật: team có sẵn người hiểu projector replay không? SLO projection lag ai chịu trách nhiệm?

### Case study đa-team: tách read model cho "Đơn hàng của tôi" — NovaMart

**Scenario** (mô phỏng, số liệu minh hoạ): NovaMart — e-commerce Việt Nam, 45 kỹ sư, 6 team, monolith PostgreSQL duy nhất (write + read cùng connection pool — đúng vấn đề PART 2). Black Friday 11.11 **còn 6 tuần**. Trong flash sale quý trước, `GET /orders/:id/summary` ("Đơn hàng của tôi") p99 = **2.5 giây**; support nhận **340 ticket/tháng** về "trang đơn hàng chậm / hiển thị sai". Câu hỏi đặt lên bàn: *"CQRS cho order history, hay chỉ cache thêm?"* — thuộc về Principal vì nó ràng buộc 5 team với deadline, budget và risk tolerance khác nhau.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Checkout / Orders** | 9 eng | p99 2.5s → <300ms trước 11.11 | "Không tách thì 11.11 burn" |
| **Search & Catalog** | 7 eng | Elasticsearch + cache đang chạy tốt | "Đủ rồi, thêm CQRS làm gì" |
| **Platform / Infra** | 8 eng | Thêm read store = thêm on-call surface | "Mỗi component mới = 1 page lúc 3 giờ sáng" |
| **Data / Analytics** | 5 eng | Pre-aggregate doanh thu real-time | "SUM trên transaction log không scale" |
| **Mobile BFF** | 6 eng | Read-your-write cho app đặt hàng | "Đặt xong refresh chưa thấy đơn = refund ticket" |
| **Finance** | — | Storage 3× data, kiểm soát chi phí | "Ai trả tiền read store?" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Scope | Checkout: CQRS cho toàn read path | Search: chỉ cần cache thêm | Chưa ai measure query pattern nào *thật sự* đau — mỗi team nhìn metric của mình |
| Managed vs self-host | Data: cần control query | Platform: managed, ít việc | Khác cost center — Platform trả opex, Data không trả |
| Timeline | Checkout: phải xong trước 11.11 | Platform: freeze sau 11.11 mới rảnh | Deadline business vs bandwidth vận hành |
| Consistency UX | Mobile: read-your-write ngay | Checkout: eventual 800ms là đủ | Chưa ai định nghĩa **SLO projection lag** — ai chịu trách nhiệm? |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team → bắt buộc RFC, Principal làm decider-facilitator (không team nào tự chốt).
2. **Measure trước khi bàn (Phase 0, 1 tuần):** instrument p99 từng read endpoint, phân rã 340 ticket theo nguyên nhân, baseline lag nếu đã có — thay cảm nhận bằng **số chung**. Chi phí ~$2K; insurance cho $84K migration.
3. **Tách quyết định theo reversibility** — bước phá deadlock:
   - (a) **Read-model `order_summaries` cho "Đơn hàng của tôi"** — reversible (dual-read + shadow traffic), chốt trong 2 tuần;
   - (b) **Pre-aggregate doanh thu cho Data** — cần capacity riêng, lên Q1;
   - (c) **Managed vs self-host read store** — quyết định tài chính, cần TCO.

   Gộp 3 quyết định có reversibility khác nhau thành 1 = deadlock. Tách ra: Checkout thắng ở (a), Data có lịch rõ ở (b), Platform thắng ở (c).
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Read p99 30% · TCO 3 năm 25% · Ops burden 20% · UX consistency 15% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - CQRS **chỉ cho order history**: read store = Postgres read replica + Redis hot path — *không* CQRS toàn hệ thống (scorecard gray zone, xem framework bên dưới).
   - Data lấy analytics projector riêng, không đụng order read store.
   - Mobile nhận optimistic UI + poll với **SLO projection lag p99 < 800ms** (đúng budget PART 7) — read-your-write không phải bằng cách đọc write DB.
   - **Shadow traffic 14 ngày**, diff = 0 mới cutover. Revisit sau 6 tháng; **kill criteria**: TCO vượt $220K/3 năm HOẶC lag p99 > 1.2s trong 2 tuần liên tiếp → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Giữ 1 DB | B: CQRS managed (chọn) | C: CQRS self-host |
|---|---|---|---|---|
| Read p99 | 30% | 1/5 | 5/5 | 5/5 |
| TCO 3 năm | 25% | 4/5 | 4/5 | 3/5 |
| Ops burden | 20% | 5/5 | 4/5 | 2/5 |
| UX consistency (lag SLO) | 15% | 5/5 | 3/5 | 3/5 |
| Exit cost | 10% | 5/5 | 3/5 | 4/5 |
| **Weighted total** | **100%** | **3.55** | **4.05** | **3.50** |

```mermaid
flowchart TD
    A["340 ticket/tháng<br/>p99 2.5s"] --> B[Phase 0: measure<br/>1 tuần, ~$2K]
    B --> C{Scorecard<br/>tổng điểm?}
    C -- "≥18" --> D["RFC đa-team<br/>+ TCO 3 năm"]
    C -- "12–17" --> E["Read replica/cache<br/>trước — scope hẹp"]
    C -- "<12" --> F["KHÔNG CQRS<br/>ghi ADR nửa trang"]
    D --> G["Agree tiêu chí<br/>+ weighted scoring"]
    G --> H["Shadow traffic 14 ngày<br/>diff = 0"]
    H --> I["Cutover + SLO lag<br/>p99 < 800ms"]
    I --> J["Measure → Revisit<br/>hoặc Kill criteria"]
```

**Kết quả (mô phỏng, 90 ngày):**

- p99 "Đơn hàng của tôi": **2.5s → 280ms** (flash sale 11.11: 310ms — vẫn dưới SLO).
- Support ticket trang đơn hàng: **340 → 42/tháng (−88%)**.
- Projection lag p99: **640ms** (SLO < 800ms — đúng budget PART 7).
- Shadow traffic 14 ngày: **0 diff** → cutover **0 incident**.
- Chi phí thực tế **$600/tháng** (dự toán $750 — dưới budget).
- Tránh hiring 0.25 FTE DBA tune monolith: **≈ $45K/năm** fully-loaded.

**Bài học cho Principal:**

- CQRS không phải quyết định *có/không* mà là quyết định ***scope***: NovaMart thắng vì chỉ tách order history, không tách cả hệ thống. Scorecard 17/25 (gray zone) → **cắt scope thay vì từ chối hay làm trọn**.
- **Số chung thắng cảm nhận:** Phase 0 (1 tuần instrument, ~$2K) rẻ hơn nhiều so với 6 eng-months sai chỗ ($84K) — tham vấn 6 team × 1.5h × $100 = $900 chỉ bằng 5% CoD của 2 tuần trì hoãn.
- **Shadow traffic + kill criteria** biến one-way door thành "one-way door có cửa thoát có plan" — cutover không cần niềm tin, chỉ cần diff = 0.

### Phân tích định lượng: TCO · Cost of delay · Sensitivity · ROI

Quyết định đa-team không defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Số liệu NovaMart (mô phỏng; FTE fully-loaded $180K/năm, eng-month $14K, ticket xử lý $8, GMV flash $3.1M/sự kiện). Lưu ý phương pháp: mọi ước lượng ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**1. Cost of delay (CoD) — giá của mỗi tuần KHÔNG quyết định:**

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---|---|---|
| Burn từ support ticket | **$630** | 340 ticket/tháng × $8 ÷ 4.33 tuần |
| Mất doanh thu từ page chậm (trung bình năm) | **$1,900** | 4 sự kiện flash/năm × 0.35% drop × $3.1M = $43.4K/năm ÷ 52 |
| Incident do chưa ai sở hữu lag SLO | **$480** | 3 incident/tháng × 2h triage × $100 ÷ 4.33 |
| **Tổng CoD** | **≈ $3,000/tuần** | confidence: medium — cả 3 thành phần là ước lượng đã publicize |

- Còn **6 tuần** tới 11.11 → delay tối đa của việc *không quyết* ≈ **$18K**.
- Toàn bộ consultation (6 team × 1.5h × $100) chỉ tốn **$900** = 5% CoD của 2 tuần trì hoãn → *tham vấn là khoản đầu tư rẻ nhất trong quyết định này*.

**2. TCO 3 năm cho 3 phương án** (discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Giữ 1 DB (status quo) | B: CQRS managed (chọn) | C: CQRS self-host |
|---|---|---|---|
| Infra / license | $0 (đã có) | $21,600 ($600/tháng) | $10,800 ($300/tháng) |
| Nhân sự vận hành | $108,000 (0.2 FTE — DBA tuning + on-call read) | $54,000 (0.1 FTE) | $216,000 (0.4 FTE — lag/DLQ/replay on-call) |
| Migration / training | — | $84,000 (6 eng-months dual-read + shadow) | $105,000 (7.5 eng-months + Kafka ops training) |
| Chi phí ẩn *(confidence thấp)* | $228,000 (support $98K + flash loss $130K) | $12,000 (exit provision) | $40,000 (replay tooling) |
| **TCO 3 năm** | **$336,000** | **$171,600** | **$371,800** |

**3. Sensitivity — nếu giả định sai thì recommendation có đổi không?**

| Trục xoay | TCO A | TCO B | Recommendation đổi? |
|---|---|---|---|
| Base case | $336,000 | $171,600 | **B** thắng (+$164,400) |
| Flash loss = $0 (giả định lớn nhất sai) | $206,000 | $171,600 | **Không** — B vẫn thắng (+$34,400) |
| Flash loss = $0 **VA** support burn chỉ bằng ½ | $157,000 | $171,600 | **Có** — A thắng (+$14,600): đây là điểm break của quyết định |
| Migration overrun ×1.5 (9 eng-months) | $336,000 | $199,600 | Không — B thắng (+$136,400) |
| Read infra ×2 ($1,200/tháng) | $336,000 | $192,800 | Không — B thắng (+$143,200) |
| A labor +50% (0.3 FTE) | $390,000 | $171,600 | Không — B thắng (+$218,400) |

**Break-even:** B chỉ thua A khi **cả hai** chi phí ẩn của A bị overestimate ≥50% *cùng lúc*. Xác suất không phải 0 — đó là lý do **Phase 0 (instrument 1 tuần, ~$2K) bắt buộc** trước khi approve $84K migration. Kết luận đưa vào ADR: *"Phương án B robust với mọi sai lệch đơn lẻ; chỉ thua khi cả 2 biến số ẩn cùng sai — revisit date sẽ bắt."*

**4. ROI của chính observability investment** (Principal phải defend cả "tại sao phải đầu tư dashboard lag/DLQ + tracing"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** setup dashboard lag/DLQ + correlationId tracing | −$9,600 | 120h × $80/h |
| Incident RCA nhanh hơn (biết "vì sao lag") | +$6,000 | 30 incident × 1h × $200 |
| Support burn giảm (340 → 42 ticket) | +$7,560 | 298 ticket × $8 × 12 tháng |
| Tránh flash incident nhờ alert lag sớm | +$15,500 | 2 sự kiện × $7.75K mỗi sự kiện |
| **Net benefit / ROI** | **+$19,460/năm · ROI ≈ 2.0×** | Payback ≈ 6 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–40%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date — cùng khung TCO → sensitivity → break-even → kill criteria như Lesson 44 (ADR) và Lesson 49 (Tech Debt ROI).

### Org governance metrics — đo gì để defend quyết định sau khi ship

ADR / CQRS chỉ là paperwork nếu không measure. Baseline lấy từ trước khi standardized; "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả quyết định lẫn practice:

| Metric | Baseline (trước) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **Projection lag p99** (`order_summaries`) | không track (dùng ticket làm proxy) | < 800ms | **640ms** | `event.occurredAt` vs `projector.appliedAt` |
| **% event có correlationId** xuyên ≥2 hop | 12% | 100% | **96%** | Trace sampling 10% traffic |
| **DLQ depth** (p95, 7 ngày) | burst tới 4K, không alert | < 50 + có alert | **18** | Broker metric |
| **Dual-read diff rate** (trước cutover) | — | 0 trong 14 ngày | **0** | Shadow compare job chạy mỗi 5 phút |
| **Schema change đa-team có RFC** | 0% | 100% | **100%** | Audit RFC vs deploy log hàng quý |
| **On-call page/tuần** do event pipeline | 3.5 | < 1 | **0.8** | PagerDuty |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số lượng event* (khuyến khích event rác) — thưởng theo lag ↓ và page ↓. Chất lượng đo bằng *incident RCA không cần hỏi owner*, không bằng độ dài trace.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số để so sánh thì chỉ là lịch hẹn cảm tính.

### Framework: CQRS Readiness Scorecard (5 tiêu chí, thang 1–25)

Scorecard trả lời *"có nên CQRS không, ở scope nào"* — trước cả khi viết RFC. Điền được cho mọi service (dán vào issue/spreadsheet):

| Tiêu chí | Câu hỏi | 1 điểm | 5 điểm |
|---|---|---|---|
| **Workload lệch** | read:write ratio đo được? | < 10:1 | > 100:1 |
| **Query pattern đa dạng** | bao nhiêu view cần model riêng? | 1 view | > 5 views |
| **Consistency tolerance** | user chấp nhận lag bao nhiêu? | cần read-your-write ngay | eventual vài giây OK |
| **Ops readiness** | có người hiểu projector replay? | 0 người | ≥ 2 người |
| **Data volume** | read store lớn cỡ nào? | < 50GB | > 1TB (query 1 model không ổn) |

**Ngưỡng quyết định:**

- **Tổng ≥ 18** → CQRS justified — viết RFC đa-team + TCO/sensitivity (mục trên).
- **Tổng 12–17** → gray zone — thử **read replica / cache / materialized view trước** (một model + index); chỉ tách scope hẹp nếu pain vẫn còn.
- **Tổng < 12** → **KHÔNG CQRS** — ADR nửa trang ghi "đã cân nhắc, từ chối", để lần sau cùng câu hỏi xuất hiện, lịch sử trả lời thay.

**Áp dụng cho NovaMart (case study trên):** Workload 50k:200 = 250:1 → 5 · Query pattern (history, search, dashboard) → 3 · Consistency (Mobile muốn read-your-write) → 3 · Ops readiness (0 người biết replay) → 2 · Data (~200GB) → 4 = **17/25 → gray zone** — đúng kết quả: CQRS **chỉ cho order history**, không toàn hệ thống, kèm training replay cho 2 engineer.

> **Ba công cụ, ba câu hỏi:** **Scorecard** trả lời "CQRS ở scope nào?" (tổng điểm). **TCO + sensitivity + CoD** trả lời "trả bao nhiêu, khẩn cấp bao nhiêu, quyết định có vững không?" (mục phân tích định lượng). **RFC checklist + ADR** trả lời "ai approve, cam kết gì, đảo ngược thế nào?" (templates dưới). Senior chạy scorecard trên service của mình; Staff chuẩn hoá template cho công ty; Principal viết policy một lần để mọi team tự resolve nhất quán — đúng mục "Quyết định kiến trúc tiêu biểu" ở đầu PART.

### Templates: ADR 1 trang cho quyết định EDA/CQRS · RFC event contract checklist

Bullet chung chung không scale — Principal cần **artifact cụ thể** team copy-paste được ngay.

**Template A — ADR 1 trang cho quyết định EDA/CQRS** (≤ 600 từ; vượt = chưa đủ chín, cắt chứ không thêm trang):

```text
ADR — [CQRS / EDA decision]  · Status: Draft/Review/Accepted
Deciders: [...] · Date · Affected teams: [...]

1. PROBLEM      2–3 câu. BẮT BUỘC có số:
                p99 = __ms · CoD = $__/tuần
2. SCORECARD    CQRS Readiness 5 tiêu chí → tổng __/25
                (ngưỡng: ≥18 RFC · 12–17 scope hẹp · <12 từ chối)
3. OPTIONS      ĐÚNG 3. Mỗi option: 1 strength + 1 weakness
                + TCO 3 năm. (status quo / managed / self-host
                — hoặc sync side-effects / choreography / saga)
4. SENSITIVITY  2 biến số xấu nhất + điểm break của quyết định
5. SHADOW PLAN  dual-read N ngày → diff = 0 thì cutover
                (không cutover bằng niềm tin)
6. SLO          projection lag p99 < __ms · alert __
                owner: __ (tên team, không phải "cảm chung")
7. KILL         điều kiện đảo ngược + revisit date (≤ 6 tháng)
8. REFERENCES    link RFC, dashboard, spreadsheet TCO
────────────────────────────────────────────────────────
Pre-read ≥ 24h; meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist cho event contract / schema change** (mọi thay đổi schema topic đa-team; tick hết mới gửi review):

```text
RFC EVENT CONTRACT — đổi schema topic [tên]
□ Ownership: topic thuộc team nào? — ai APPROVE?
□ Compatibility: BACKWARD / FORWARD / FULL —
  schema registry check CHẠY TRONG CI (không bằng miệng)
□ Consumers liệt kê ĐỦ TÊN (ai đang subscribe?)
□ Migration: thêm field optional TRƯỚC → migrate consumers
  → remove field cũ (không big-bang — bài học PART 8.6)
□ Rollback: producer revert; consumers đã upgrade
  đọc được schema cũ không?
□ Replay: event trong retention window có cần upcaster?
□ Review window 5 ngày — silence = dissent, KHÔNG phải approve
□ ADR link + revisit date
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team (vd: thêm cache TTL) | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team (vd: đổi partition key) | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team (vd: thêm read replica) | ADR + scorecard | 1 tuần | Staff + affected lead |
| One-way · nhiều team (vd: CQRS toàn hệ thống) | Scorecard + RFC + TCO/sensitivity + shadow plan + ADR | 2–3 tuần (review 5 ngày) | Principal (facilitator) |

---

## PART 12 – Knowledge Assessment

> **KHÔNG hiện đáp án.** Trả lời trước khi đối chiếu.

### 5 câu hiểu biết

1. Phân biệt **Command** và **Event**; tại sao tên event phải ở quá khứ (`OrderPlaced` chứ không phải `PlaceOrder`)?
2. **Dual-write problem** là gì? **Outbox pattern** giải quyết vấn đề đó như thế nào?
3. Delivery semantics **at-least-once** đòi hỏi gì ở consumer handler? Vì sao `UPDATE stock = stock - qty` không đủ an toàn?
4. CQRS tách gì khỏi gì? Khi nào **KHÔNG** nên dùng CQRS?
5. Phân biệt **CQRS thuần** với **Event Sourcing** (câu hỏi cầu nối sang Bài 40).

### 3 phân tích tình huống

1. Trang "Đơn hàng của tôi" hiển thị sai sau khi khách đặt hàng **30 giây** — chẩn đoán từ projection lag → DLQ → schema bug. Đề xuất quy trình debug **4 bước** với **metric cần xem**.
2. Consumer xử lý trùng **2 lần** làm trừ kho sai **100 đơn** — root-cause qua log; thiết kế **idempotency key** & cơ chế **replay an toàn** (không double-count khi replay).
3. Đội A đổi payload event làm team B crash lúc **2 giờ sáng** — phân tích governance, propose **schema registry + compatibility policy** (ai approve, backward/forward compatible thế nào, migration plan).

### 2 bài thiết kế hệ thống

1. Thiết kế **CQRS cho flash-sale 100k RPS read / 1k RPS write**: chọn read store (lý do), partition key, cách xử lý tồn kho (write model) nhất quán, chiến lược rebuild index, **SLO cho projection lag** (số cụ thể + alert threshold).
2. Thiết kế hệ thống **đặt hàng đa-bước** (inventory → payment → shipping) bằng event-driven: chọn **choreography vs orchestration** (lý do), **compensation/rollback** khi payment fail, **idempotency** tại từng step, **observability** (tracing correlationId qua các event).

### 1 bài tổng hợp

Viết **ADR (Architecture Decision Record) 1 trang**: *"Áp dụng CQRS cho payment service"* — bối cảnh, quyết định, alternatives đã cân nhắc, trade-offs, hậu quả vận hành (on-call, SLO, chi phí).

---

## PART 13 – Flashcards

1. **Q:** Event vs Command khác gì về semantic & khả năng bị từ chối?
   **A:** Command = intent, có thể reject; Event = fact đã xảy ra, immutable.

2. **Q:** Temporal coupling là gì và event loại bỏ nó thế nào?
   **A:** RPC bắt 2 bên cùng online; event lưu channel, người gửi không chờ người nhận.

3. **Q:** Dual-write problem?
   **A:** Ghi DB + publish broker không atomic → event mất/sai; giải bằng transactional outbox/CDC.

4. **Q:** Inbox pattern dùng để làm gì?
   **A:** Dedup event đã xử lý (idempotency) khi delivery at-least-once.

5. **Q:** Tại sao partition key = aggregateId?
   **A:** Giữ thứ tự event trong cùng 1 aggregate; global order đắt và thường không cần.

6. **Q:** Poison message & DLQ?
   **A:** Message lỗi làm crash consumer lặp vô hạn → retry giới hạn rồi chuyển DLQ để alert/replay.

7. **Q:** Read-your-write consistency trong CQRS?
   **A:** Sau khi write, read có thể chưa thấy ngay → UX/poll/sticky session; đo projection lag.

8. **Q:** Khi nào chọn CQRS hơn REST 1 model?
   **A:** Khi read/write workload lệch mạnh hoặc query patterns đa dạng, chấp nhận eventual consistency & chi phí ops.

---

## PART 14 – Summary & Completion Criteria

### Core concepts recap

- **Temporal coupling** — gốc rễ vấn đề của RPC đồng bộ; event loại bỏ nó.
- **Pub/sub** — broadcast decoupled qua broker.
- **Command vs Event** — intent vs fact; reject vs immutable.
- **CQRS** — write model (normalized, transactional) + read model (denormalized, per-view).
- **Eventual consistency** — chi phí thực sự của decoupling.
- **Transactional outbox** — atomicity giữa DB và broker.
- **Idempotency / inbox** — bắt buộc với at-least-once.
- **DLQ** — isolation cho poison message.
- **Projection & rebuild** — lifecycle của read model.
- **Partition / ordering** — aggregateId làm key, version detect gap.
- **Choreography vs orchestration** — decentralized react vs central saga.

### Key takeaways

1. Event **mua decoupling bằng eventual consistency** — không miễn phí.
2. **Atomicity giữa DB và broker** là bài toán trung tâm → outbox.
3. Handler **phải idempotent** vì at-least-once.
4. CQRS là **tối ưu hóa truy vấn**, không phải mặc định cho mọi service.
5. **Observability** (lag, DLQ depth, correlationId) là điều kiện sống còn — không có nó thì EDA là black box.

### Checklist tự đánh giá

- [ ] Giải thích được **dual-write problem** cho người khác (kèm sơ đồ outbox).
- [ ] Chạy được **Lab 1** pass toàn bộ assertions.
- [ ] Thiết kế được 1 **read-model + projection pipeline** với idempotency.
- [ ] Nêu được **3 lý do KHÔNG nên dùng CQRS** trong 1 case cụ thể.
- [ ] Viết xong **ADR mẫu** (payment service + CQRS).
- [ ] Trả lời đúng **9/11 câu assessment** trước khi mở đáp án/đối chiếu.

### Chuyển tiếp

**Bài 40 — Event Sourcing & Temporal Modeling:** biến event thành **nguồn sự thật duy nhất** (thay vì chỉ là tín hiệu như bài này), replay để build lại state, và temporal query — "state tại thời điểm T".

---

*Bài viết thuộc chương trình ULTIMATE SOFTWARE ENGINEERING MASTERY — Senior to Staff to Principal Engineer. Stage 6 | Architecture | Lesson 39.*
