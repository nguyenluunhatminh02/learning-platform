# Answer Key — Lesson 39: Event-Driven Architecture & CQRS

## PART 12: Knowledge Assessment Answers

### 5 câu hiểu biết

**Câu 1: Command vs Event & naming convention**
- **Command** = intent (ý định), có thể bị từ chối (ví dụ: `PlaceOrder` → 409 nếu hết hàng)
- **Event** = fact (sự thật đã xảy ra), immutable, không thể reject
- **Tại sao quá khứ**: `OrderPlaced` (đã xảy ra) vs `PlaceOrder` (chưa xảy ra). Event là historical record, phải phản ánh sự thật đã commit. Nếu dùng hiện tại, consumer sẽ nhầm lẫn đây là command có thể reject.

**Câu 2: Dual-write problem & Outbox pattern**
- **Dual-write**: ghi DB thành công nhưng publish broker fail (hoặc ngược lại) → event mất vĩnh viễn, subscribers không bao giờ biết
- **Outbox pattern**: ghi event vào bảng `outbox` **cùng transaction** với state change. Relay (poller/CDC) đọc outbox rồi publish sang broker. Atomicity ở tầng DB: hoặc cả 2 thành công, hoặc cả 2 rollback.

**Câu 3: At-least-once & idempotency**
- **At-least-once** đòi hỏi handler **phải idempotent** (xử lý lại cùng event không thay đổi kết quả)
- `UPDATE stock = stock - qty` **không idempotent**: chạy 2 lần = trừ kho 2 lần. Phải dùng **inbox pattern**: check `processed_events` table trước khi xử lý, insert `eventId` với unique constraint.

**Câu 4: CQRS separation & when NOT to use**
- **Tách**: Write model (normalized, transactional, đúng business rules) khỏi Read model (denormalized, tối ưu cho từng view)
- **KHÔNG dùng CQRS khi**:
  1. Read/write workload cân bằng (không cần tối ưu riêng)
  2. Query patterns đơn giản (1 model đủ)
  3. Team không sẵn sàng trả chi phí: eventual consistency UX, 2 pipeline deploy, observability lag/DLQ

**Câu 5: CQRS thuần vs Event Sourcing**
- **CQRS thuần**: event chỉ là tín hiệu (signal) để update read model. Write model vẫn là source of truth (state-based)
- **Event Sourcing**: event là **nguồn sự thật duy nhất** (event store). State được build bằng replay events. Cho phép temporal query ("state tại thời điểm T"), audit trail đầy đủ, nhưng phức tạp hơn nhiều.

### 3 phân tích tình huống

**Câu 1: "Đơn hàng của tôi" hiển thị sai sau 30 giây**

**Chẩn đoán 4 bước:**
1. **Kiểm tra projection lag metric**: `event.occurredAt` vs `projector.appliedAt`. Nếu lag > 30s → projector chậm hoặc crash
2. **Kiểm tra consumer lag**: broker dashboard → lag depth có đang tăng không? Nếu tăng → throughput consumer < arrival rate
3. **Kiểm tra DLQ**: có message nào trong DLQ không? Xem `correlationId` và stack trace → schema bug? poison message?
4. **Kiểm tra read store**: query trực tiếp read DB → dữ liệu có đúng không? Nếu sai → projector logic bug

**Metrics cần xem**:
- Projection lag p99 (alert threshold: > 1s)
- Consumer lag depth (alert threshold: > 1000 messages)
- DLQ depth (alert threshold: > 0)
- Error rate của projector (crash loop detection)

**Câu 2: Consumer xử lý trùng 2 lần → trừ kho sai 100 đơn**

**Root-cause qua log**:
- Consumer crash sau khi ghi read model nhưng **trước khi commit offset**
- Broker redelivery → consumer xử lý lại → trừ kho 2 lần
- Log cho thấy: `eventId` xuất hiện 2 lần trong `processed_events` (hoặc không có inbox pattern)

**Thiết kế idempotency key & replay an toàn**:
```typescript
// Inbox pattern
async function handleEvent(event: DomainEvent) {
  // 1. Check inbox TRƯỚC khi xử lý
  const alreadyProcessed = await db.query(
    `SELECT 1 FROM processed_events WHERE event_id = $1`, 
    [event.id]
  );
  if (alreadyProcessed) {
    log.info(`Skip duplicate: ${event.id}`);
    return;
  }
  
  // 2. Xử lý business logic (idempotent operation)
  await db.query(
    `UPDATE inventory SET stock = stock - $1 WHERE product_id = $2`,
    [event.payload.qty, event.payload.productId]
  );
  
  // 3. Insert inbox (unique constraint)
  await db.query(
    `INSERT INTO processed_events (event_id, processed_at) VALUES ($1, NOW())`,
    [event.id]
  );
}
```

**Replay an toàn**: nhờ inbox pattern, replay cùng event sẽ skip (đã có trong `processed_events`). Không double-count.

**Câu 3: Đội A đổi payload event → team B crash lúc 2 giờ sáng**

**Phân tích governance**:
- **Vấn đề**: không có **schema contract** giữa producer (đội A) và consumer (đội B). Breaking change (thêm field bắt buộc, đổi kiểu) deploy mà không notify.
- **Root cause**: thiếu schema registry + compatibility policy.

**Đề xuất schema registry + compatibility policy**:

1. **Schema Registry** (Avro/Protobuf):
   - Mỗi event có schema versioned
   - Producer publish schema mới → registry check compatibility
   - Consumer đọc schema từ registry (không hardcode)

2. **Compatibility policy**:
   - **BACKWARD_COMPATIBLE**: consumer mới đọc được event cũ (thêm field optional, không xóa field)
   - **FORWARD_COMPATIBLE**: consumer cũ đọc được event mới (thêm field optional)
   - **FULL_COMPATIBLE**: cả 2 (khuyến nghị)

3. **Who approves**:
   - Breaking change → **RFC process** (document, review, migrate plan)
   - Non-breaking → auto-approve nếu pass compatibility check

4. **Migration plan**:
   - **Phase 1**: Producer thêm field optional (backward compatible)
   - **Phase 2**: Consumer deploy code đọc field mới (optional, default value)
   - **Phase 3**: Producer bắt đầu ghi field (consumer đã sẵn sàng)
   - **Phase 4**: (optional) Producer remove field cũ (sau khi confirm tất cả consumer đã migrate)

5. **Upcaster**: khi đọc event version cũ, transform sang version mới (add default values).

### 2 bài thiết kế hệ thống

**Câu 1: CQRS cho flash-sale 100k RPS read / 1k RPS write**

**Read store**: **Elasticsearch** (lý do: full-text search, faceted listing, aggregate queries, scale-out theo shard). Alternative: Redis cache cho hot keys (product detail).

**Partition key**: `productId` (không phải `orderId`) vì:
- Read queries thường theo product ("xem chi tiết sản phẩm X")
- Write queries (update stock, price) cũng theo product
- Giữ locality: cùng product → cùng partition → ordering guarantee

**Xử lý tồn kho (write model)**:
- Optimistic locking: `UPDATE inventory SET stock = stock - $1, version = version + 1 WHERE product_id = $2 AND version = $3 AND stock >= $1`
- Nếu fail → retry với backoff (optimistic concurrency control)
- Transactional outbox: ghi event `StockReserved` cùng transaction

**Chiến lược rebuild index**:
- **Blue/green deployment**: build index mới (green) → alias switch → delete index cũ (blue)
- **Replay từ event store**: nếu có Event Sourcing, replay toàn bộ events từ đầu
- **Snapshot + replay**: lưu snapshot mỗi 1h, replay events từ snapshot (giảm thời gian rebuild)

**SLO cho projection lag**:
- **Target**: p99 < 800ms (user không nhận ra delay)
- **Alert threshold**: p99 > 1s (warning), p99 > 3s (critical)
- **Monitor**: `event.occurredAt` vs `projector.appliedAt`, consumer lag depth

**Câu 2: Hệ thống đặt hàng đa-bước (inventory → payment → shipping)**

**Chọn orchestration (saga)**:
- **Lý do**: multi-step business process cần **compensation rõ ràng** (payment fail → cancel order, release inventory). Orchestration dễ trace, debug, retry.
- Alternative: choreography (decentralized) → khó trace causality, "event spaghetti"

**Compensation/rollback khi payment fail**:
```
Orchestrator:
1. CreateOrder → emit OrderCreated
2. ReserveInventory → emit InventoryReserved
3. ChargePayment → FAIL
4. Compensation: ReleaseInventory → emit InventoryReleased
5. Compensation: CancelOrder → emit OrderCancelled
6. Notify user: "Payment failed, order cancelled"
```

**Idempotency tại từng step**:
- **ReserveInventory**: inbox pattern (check `processed_events` trước khi trừ kho)
- **ChargePayment**: PSP (payment service provider) đã có idempotency key (dùng `orderId` làm key)
- **ReleaseInventory**: inbox pattern (check nếu đã release rồi → skip)

**Observability (tracing correlationId)**:
- Mỗi command có `correlationId` (generate ở orchestrator)
- Pass `correlationId` qua tất cả events (OrderCreated, InventoryReserved, PaymentCharged...)
- Distributed tracing (Jaeger/Zipkin): trace toàn bộ flow từ command → events → compensation
- Metrics: saga duration, compensation rate, step failure rate

### 1 bài tổng hợp

**ADR: "Áp dụng CQRS cho payment service"**

**Title**: ADR-0042: Apply CQRS to Payment Service

**Status**: Proposed

**Context**:
- Payment service xử lý 50k RPS read (check balance, transaction history) nhưng chỉ 500 RPS write (transfer, refund)
- Current: single PostgreSQL database, read queries chậm do lock contention với write transactions
- Business requirement: p99 read latency < 50ms, p99 write latency < 200ms
- Compliance: audit trail đầy đủ cho mọi transaction (regulatory requirement)

**Decision**: Apply CQRS with Event Sourcing

**Alternatives considered**:
1. **Read replica + cache**: đơn giản nhưng không giải quyết được audit trail requirement
2. **CQRS thuần (không Event Sourcing)**: không có temporal query ("balance tại thời điểm T")
3. **Optimize current DB (index, partition)**: không đủ cho 50k RPS read

**Trade-offs**:
- **Pros**:
  - Read latency giảm 10x (denormalized read model, no JOIN)
  - Audit trail đầy đủ (event store = source of truth)
  - Temporal query (replay events đến thời điểm T)
  - Scale read/write riêng (read replicas, write primary)
- **Cons**:
  - Eventual consistency (projection lag 500ms–1s)
  - Complexity cao (event store, projector, rebuild infra)
  - Operational burden (monitor lag, DLQ, schema evolution)
  - Learning curve (team phải hiểu Event Sourcing)

**Operational consequences**:
- **On-call**: monitor projection lag (alert p99 > 1s), DLQ depth (alert > 0), consumer lag
- **SLO**: projection lag p99 < 800ms, read latency p99 < 50ms, write latency p99 < 200ms
- **Cost**: 3x storage (event store + read model + write model), rebuild infra (blue/green index)
- **Team**: cần 1 engineer hiểu Event Sourcing để maintain projector, replay logic

**Migration plan**:
1. **Phase 1** (2 weeks): deploy read model song song (dual-read, log diff, serve từ write DB)
2. **Phase 2** (2 weeks): shadow traffic (read từ read model, compare với write DB, alert nếu diff)
3. **Phase 3** (1 week): cutover (serve từ read model, fallback sang write DB nếu error)
4. **Phase 4** (1 week): remove old read path

---

## PART 10: Hands-on Labs — Detailed Answers & Rubrics

### Lab 1: "Đơn hàng & eventual consistency" (TypeScript)

**Estimated time**: 45–60 phút

**Detailed answer**:

```typescript
// lab1_solution.ts
interface DomainEvent {
  id: string; type: string; aggregateId: string;
  payload: Record<string, unknown>; occurredAt: number; version: number;
}

class Outbox {
  rows: DomainEvent[] = [];
  publishFail = false;
  private snapshot: { state: Map<string, any>; rows: DomainEvent[] } | null = null;

  async withTx(fn: () => void): Promise<void> {
    // Snapshot current state for rollback
    this.snapshot = {
      state: new Map(orderService.state),
      rows: [...this.rows]
    };
    
    try {
      fn(); // Execute state change + outbox push
      
      if (this.publishFail) {
        throw new Error("Broker down — rollback");
      }
      
      // Commit successful
      this.snapshot = null;
    } catch (err) {
      // Rollback
      if (this.snapshot) {
        orderService.state = this.snapshot.state;
        this.rows = this.snapshot.rows;
      }
      throw err;
    }
  }

  async relay(bus: { publish: (e: DomainEvent) => Promise<void> }): Promise<void> {
    for (const event of this.rows) {
      await bus.publish(event);
    }
    this.rows = []; // Clear after relay
  }
}

class OrderService {
  state = new Map<string, { id: string; status: string; version: number }>();
  constructor(private outbox: Outbox) {}

  placeOrder(orderId: string): void {
    this.outbox.withTx(() => {
      // Mutate state
      this.state.set(orderId, { id: orderId, status: "placed", version: 1 });
      
      // Push event to outbox (same transaction)
      const event: DomainEvent = {
        id: `evt_${orderId}_1`,
        type: "OrderPlaced",
        aggregateId: orderId,
        payload: { status: "placed" },
        occurredAt: Date.now(),
        version: 1
      };
      this.outbox.rows.push(event);
    });
  }
}

class IdempotentProjector {
  processed = new Set<string>();
  readModel = new Map<string, { status: string }>();

  handle(e: DomainEvent): void {
    // Inbox pattern: check before processing
    if (this.processed.has(e.id)) {
      console.log(`  [projector] skip duplicate: ${e.id}`);
      return;
    }
    
    // Process event
    const payload = e.payload as { status: string };
    this.readModel.set(e.aggregateId, { status: payload.status });
    
    // Mark as processed
    this.processed.add(e.id);
    console.log(`  [projector] processed: ${e.id}`);
  }
}

// Test harness
async function run() {
  let pass = 0, fail = 0;
  const check = (name: string, cond: boolean) => {
    console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
    cond ? pass++ : fail++;
  };

  const outbox = new Outbox();
  const orders = new OrderService(outbox);
  const projector = new IdempotentProjector();

  // Test A: duplicate publish → read-model không đổi
  const event: DomainEvent = {
    id: "evt_test_1", type: "OrderPlaced", aggregateId: "O-1",
    payload: { status: "placed" }, occurredAt: Date.now(), version: 1
  };
  projector.handle(event);
  projector.handle(event); // duplicate
  check("A: duplicate publish → read-model size = 1", projector.readModel.size === 1);
  check("A: processed set size = 1", projector.processed.size === 1);

  // Test B: publish fail → state rollback
  outbox.publishFail = true;
  try {
    orders.placeOrder("O-2");
    check("B: should throw", false);
  } catch (err) {
    check("B: exception thrown", true);
    check("B: state rollback (no O-2)", !orders.state.has("O-2"));
    check("B: outbox empty", outbox.rows.length === 0);
  }

  // Test C: projection lag → poll eventually syncs
  outbox.publishFail = false;
  orders.placeOrder("O-3");
  await outbox.relay({ publish: async (e) => projector.handle(e) });
  
  const synced = await eventually(
    () => projector.readModel.get("O-3")?.status === orders.state.get("O-3")?.status,
    20, 50
  );
  check("C: eventually synced", synced);

  console.log(`\n${pass}/5 assertions xanh`);
  process.exit(fail === 0 ? 0 : 1);
}

async function eventually(cond: () => boolean, tries = 20, intervalMs = 50): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (cond()) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return cond();
}

run();
```

**Rubric**:

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|----------|------------|------------------|
| **Functional** | 5/5 assertions xanh; withTx rollback đúng khi publishFail; inbox dedup hoạt động | < 5 assertions; rollback không hoạt động; duplicate không skip |
| **Performance** | N/A (in-memory demo) | N/A |
| **Code quality** | Code rõ ràng, comment đầy đủ, error handling tốt; snapshot mechanism cho rollback | Code khó hiểu, không có error handling, rollback mechanism sai |

---

### Lab 2: "Tách Read model cho catalog 50k RPS" (Java 17)

**Estimated time**: 50–70 phút

**Detailed answer**:

```java
// Lab2Solution.java
import java.sql.*;
import java.util.*;

public class Lab2Solution {
  record ProductRow(long id, String name, long categoryId, long priceCents, int stock) {}
  record ProductView(long id, String name, String categoryName, long priceCents, int stock) {}
  record DomainEvent(String id, String type, long aggregateId, Map<String, Object> payload) {}

  interface ProductWriteRepository {
    void updatePrice(long id, long priceCents, String eventId) throws Exception;
  }

  interface ProductReadRepository {
    List<ProductView> listInStock(int limit) throws Exception;
  }

  static class ProductWriteRepoImpl implements ProductWriteRepository {
    private final Connection conn;
    private final Set<String> processedEvents = new HashSet<>(); // inbox

    ProductWriteRepoImpl(Connection conn) { this.conn = conn; }

    @Override
    public void updatePrice(long id, long priceCents, String eventId) throws Exception {
      // Idempotency check
      if (processedEvents.contains(eventId)) {
        System.out.println("  [write] skip duplicate event: " + eventId);
        return;
      }

      try (PreparedStatement p = conn.prepareStatement(
          "UPDATE product SET price_cents = ? WHERE id = ?")) {
        p.setLong(1, priceCents);
        p.setLong(2, id);
        p.executeUpdate();
      }

      processedEvents.add(eventId);
    }
  }

  static class ProductReadRepoImpl implements ProductReadRepository {
    private final Connection conn;

    ProductReadRepoImpl(Connection conn) { this.conn = conn; }

    @Override
    public List<ProductView> listInStock(int limit) throws Exception {
      List<ProductView> result = new ArrayList<>();
      try (PreparedStatement p = conn.prepareStatement(
          "SELECT id, name, category_name, price_cents, stock FROM product_view WHERE stock > 0 LIMIT ?")) {
        p.setInt(1, limit);
        try (ResultSet rs = p.executeQuery()) {
          while (rs.next()) {
            result.add(new ProductView(
              rs.getLong(1), rs.getString(2), rs.getString(3),
              rs.getLong(4), rs.getInt(5)
            ));
          }
        }
      }
      return result;
    }
  }

  static class ProductUpdatedProjector {
    private final Connection conn;
    private final Set<String> processedEvents = new HashSet<>();

    ProductUpdatedProjector(Connection conn) { this.conn = conn; }

    void handle(DomainEvent event) throws Exception {
      // Idempotency
      if (processedEvents.contains(event.id)) {
        System.out.println("  [projector] skip duplicate: " + event.id);
        return;
      }

      long productId = event.aggregateId;
      long priceCents = (Long) event.payload.get("priceCents");
      String categoryName = (String) event.payload.get("categoryName");

      try (PreparedStatement p = conn.prepareStatement(
          "UPDATE product_view SET price_cents = ?, category_name = ? WHERE id = ?")) {
        p.setLong(1, priceCents);
        p.setString(2, categoryName);
        p.setLong(3, productId);
        p.executeUpdate();
      }

      processedEvents.add(event.id);
    }
  }

  static Connection open() throws Exception {
    return DriverManager.getConnection("jdbc:h2:mem:lab2;DB_CLOSE_DELAY=-1", "sa", "");
  }

  static void seed(Connection c) throws Exception {
    try (Statement s = c.createStatement()) {
      s.execute("DROP ALL OBJECTS");
      s.execute("CREATE TABLE category(id BIGINT PRIMARY KEY, name VARCHAR(100))");
      s.execute("CREATE TABLE product(id BIGINT PRIMARY KEY, name VARCHAR(100)," +
                " category_id BIGINT, price_cents BIGINT, stock INT)");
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

  static long queryWithJoin(Connection c) throws Exception {
    long sum = 0;
    try (PreparedStatement p = c.prepareStatement(
        "SELECT p.id, p.name, cat.name, p.price_cents FROM product p " +
        "JOIN category cat ON cat.id = p.category_id WHERE p.stock > 0 LIMIT 100");
         ResultSet rs = p.executeQuery()) {
      while (rs.next()) sum += rs.getLong(4);
    }
    return sum;
  }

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
    q.get(); // warmup
    long t0 = System.nanoTime();
    long acc = 0;
    for (int i = 0; i < rounds; i++) acc += q.get();
    long t1 = System.nanoTime();
    if (acc == 0) throw new AssertionError("empty result");
    return (t1 - t0) / 1_000_000.0 / rounds;
  }

  public static void main(String[] args) throws Exception {
    try (Connection c = open()) {
      seed(c);
      final Connection conn = c;
      int ROUNDS = 1000;

      double beforeMs = bench(() -> { try { return queryWithJoin(conn); } catch (Exception e) { throw new RuntimeException(e); } }, ROUNDS);
      double afterMs = bench(() -> { try { return queryReadModel(conn); } catch (Exception e) { throw new RuntimeException(e); } }, ROUNDS);

      System.out.println("== Benchmark Results ==");
      System.out.printf("Before (JOIN)  : %.3f ms/query%n", beforeMs);
      System.out.printf("After  (view)  : %.3f ms/query%n", afterMs);
      System.out.printf("Speedup        : %.1fx%n", beforeMs / afterMs);
      System.out.println();
      System.out.println("Trade-off:");
      System.out.println("- Write model: phải JOIN category khi query (đúng dữ liệu nguồn)");
      System.out.println("- Read model: nhanh hơn (bỏ JOIN) nhưng phải maintain projector");
      System.out.println("- Projector giữ nhất quán giữa write và read model");
    }
  }
}
```

**Rubric**:

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|----------|------------|------------------|
| **Functional** | Benchmark chạy thành công; speedup > 1.5x; projector idempotent; 2 interface tách biệt | Benchmark fail; speedup < 1.5x; projector không idempotent |
| **Performance** | Speedup 2–3x (H2 in-memory); giải thích được tại sao nhanh hơn (bỏ JOIN, bỏ lock) | Speedup < 1.5x; không giải thích được trade-off |
| **Code quality** | Code rõ ràng, interface tách biệt, error handling tốt; comment đầy đủ | Code khó hiểu, không có interface separation, error handling kém |

---

### Lab 3: "Sự cố production: DLQ & schema evolution" (ops-focused)

**Estimated time**: 40–50 phút

**Detailed answer**:

```typescript
// lab3_solution.ts
interface DomainEvent {
  id: string; type: string; aggregateId: string;
  payload: Record<string, unknown>; correlationId: string;
}

class SchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaError";
  }
}

function validateEvent(e: DomainEvent): void {
  // Schema v2: qty bắt buộc là number > 0
  if (typeof e.payload.qty !== "number") {
    throw new SchemaError(`Invalid qty: expected number, got ${typeof e.payload.qty}`);
  }
  if (e.payload.qty <= 0) {
    throw new SchemaError(`Invalid qty: must be > 0, got ${e.payload.qty}`);
  }
}

class BrokerSim {
  queue: DomainEvent[] = [];
  dlq: { e: DomainEvent; attempts: number; reason: string }[] = [];
  logs: string[] = [];

  private log(msg: string): void {
    this.logs.push(msg);
    console.log(msg);
  }

  async consume(handle: (e: DomainEvent) => void): Promise<void> {
    while (this.queue.length) {
      const e = this.queue.shift()!;
      let attempts = 0;
      const maxRetries = 3;
      const backoffMs = [100, 200, 400];

      while (attempts < maxRetries) {
        try {
          this.log(`[consume] attempt ${attempts + 1}/${maxRetries} for ${e.id} (correlationId: ${e.correlationId})`);
          validateEvent(e);
          handle(e);
          this.log(`[consume] success: ${e.id}`);
          break; // Success, exit retry loop
        } catch (err) {
          attempts++;
          const reason = err instanceof Error ? err.message : String(err);
          this.log(`[consume] failed: ${e.id} — ${reason}`);

          if (attempts >= maxRetries) {
            this.log(`[consume] max retries reached → DLQ: ${e.id}`);
            this.dlq.push({ e, attempts, reason });
          } else {
            const delay = backoffMs[attempts - 1];
            this.log(`[consume] retry in ${delay}ms...`);
            await new Promise(r => setTimeout(r, delay));
          }
        }
      }
    }
  }

  replayDlq(): void {
    this.log(`[replayDlq] replaying ${this.dlq.length} messages from DLQ`);
    for (const item of this.dlq) {
      this.queue.push(item.e);
    }
    this.dlq = [];
  }
}

// Test harness
async function run() {
  const broker = new BrokerSim();

  // Case A: event schema sai → DLQ sau 3 retry
  const badEvent: DomainEvent = {
    id: "evt_bad_1",
    type: "OrderPlaced",
    aggregateId: "O-1",
    payload: { qty: "invalid" }, // schema violation
    correlationId: "corr-001"
  };
  broker.queue.push(badEvent);

  // Case B: 2 event lành phía sau vẫn được xử lý
  const goodEvent1: DomainEvent = {
    id: "evt_good_1",
    type: "OrderPlaced",
    aggregateId: "O-2",
    payload: { qty: 5 },
    correlationId: "corr-002"
  };
  const goodEvent2: DomainEvent = {
    id: "evt_good_2",
    type: "OrderPlaced",
    aggregateId: "O-3",
    payload: { qty: 10 },
    correlationId: "corr-003"
  };
  broker.queue.push(goodEvent1, goodEvent2);

  console.log("== Case A & B: consume with poison message ==");
  await broker.consume((e) => {
    console.log(`  [handler] processed: ${e.id}`);
  });

  console.log(`\nDLQ depth: ${broker.dlq.length}`);
  console.log(`Expected: 1 (bad event)`);

  // Case C: sau fix schema + replayDlq() → event xử lý lại thành công
  console.log("\n== Case C: fix schema + replay ==");
  // Simulate fix: update payload
  if (broker.dlq.length > 0) {
    broker.dlq[0].e.payload.qty = 3; // Fix schema
  }
  broker.replayDlq();
  await broker.consume((e) => {
    console.log(`  [handler] replayed: ${e.id}`);
  });

  console.log(`\nDLQ depth after replay: ${broker.dlq.length}`);
  console.log(`Expected: 0`);
}

run();
```

**Runbook 5 dòng cho on-call**:

```
Runbook: consumer crash / lag tăng
1. Kiểm tra DLQ depth và correlationId của message lỗi gần nhất.
2. Xác định: poison (schema) hay code bug — xem stack trace trong log.
3. Nếu poison: deploy fix/upcaster, KHÔNG restart mù quáng.
4. Gọi replayDlq() — quan sát lag giảm và không crash lại.
5. Nếu lặp lại lần 3: escalate, giữ partition, mở incident.
```

**Rubric**:

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|----------|------------|------------------|
| **Functional** | Poison message không chặn partition (good events vẫn xử lý); DLQ hoạt động; replay thành công sau fix | Poison message chặn partition; DLQ không hoạt động; replay fail |
| **Performance** | Backoff 100/200/400ms hoạt động đúng; retry giới hạn 3 lần | Backoff không hoạt động; retry vô hạn |
| **Code quality** | Log có correlationId xuyên retry → DLQ → replay; error handling tốt; code rõ ràng | Log không có correlationId; error handling kém; code khó hiểu |

---

## Thời gian ước tính cho từng lab

| Lab | Thời gian | Ghi chú |
|-----|-----------|---------|
| Lab 1: Đơn hàng & eventual consistency | 45–60 phút | Outbox + inbox pattern, phức tạp nhất |
| Lab 2: Tách Read model cho catalog | 50–70 phút | Benchmark + projector, cần hiểu SQL |
| Lab 3: Sự cố production: DLQ & schema | 40–50 phút | Ops-focused, đơn giản nhất |
| **Tổng** | **135–180 phút** | ~2.5–3 giờ |

---

## Self-check questions trong bài (quick answers)

**Part 3, Code A, line 668**: "read-your-write: CHƯA sẵn sàng (eventual consistency window)"
- **Answer**: Đúng. Sau khi write commit, read-model chưa nhận event → read-your-write violation. Đây là chi phí của eventual consistency.

**Part 4, "Broker không là source of truth"**:
- **Answer**: Đúng. Broker chỉ là transport layer. Source of truth là write model (hoặc event store nếu Event Sourcing).

**Part 8, scenario 2: "UPDATE stock = stock - qty không idempotent"**:
- **Answer**: Đúng. Chạy 2 lần = trừ kho 2 lần. Phải dùng inbox pattern (check `processed_events` trước khi xử lý).

**Part 9, "Không phải mọi API cần CQRS"**:
- **Answer**: Đúng. CQRS chỉ win khi read/write workload lệch mạnh hoặc query patterns đa dạng. Nếu không, 1 model + index tốt + cache vẫn đủ.

**Part 11, "Staff cần capacity planning cho broker"**:
- **Answer**: Đúng. Số partition = parallelism tối đa. Thêm consumer vượt số partition không tăng throughput. Phải plan trước.

**Part 14, "Event mua decoupling bằng eventual consistency"**:
- **Answer**: Đúng. Không miễn phí. Phải trả bằng: latency (projection lag), storage (2 model), complexity (projector, DLQ, observability).
