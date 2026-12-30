# Lesson 32: Event-Driven Microservices Communication — Giao tiếp Phi tuyến bằng Event, Message Broker và Saga

> **Stage 05 — Microservices | Lesson 32**
> Bài trước: [Lesson 31 — Service Discovery and API Gateway](stage-05/lesson_31.html)
> Bài sau: [Lesson 33 — Authentication: OAuth 2.0, JWT, OIDC](stage-05/lesson_33.html)

---

## PART 1 – Learning Objectives

**Tên bài:** Event-Driven Microservices Communication — Giao tiếp Phi tuyến bằng Event, Message Broker và Saga
**Module:** Microservices (Stage 05), Lesson 32
**Estimated time:** ~90–120 phút (đọc lý thuyết 40', chạy code 30', làm lab 50')

**Learning Objectives — sau bài này bạn có thể:**

1. Phân biệt giao tiếp sync (REST/gRPC) với async (event) và **chọn đúng** cho từng tình huống — không mặc định "event là tốt hơn".
2. Hiểu 2 mô hình messaging cốt lõi: **point-to-point (queue)** vs **pub/sub (topic)** — mỗi mô hình giải quyết bài toán nào.
3. Phân biệt 3 khái niệm hay bị trộn lẫn: **Event-Carried State Transfer**, **Event Sourcing**, **CQRS**.
4. Implement producer/consumer bằng **TypeScript** (EventEmitter-based broker mô phỏng) và **Java 17** (records + sealed interface cho event types).
5. Xử lý đúng các vấn đề delivery: **idempotency**, **ordering**, **poison pill**, **DLQ**, **retry backoff**.
6. Hiểu **eventual consistency** và 2 kiểu **Saga**: choreography vs orchestration.
7. Đánh giá **trade-off operational cost** của message broker — khi nào broker là overkill.

**Prerequisites:**
- Lesson 31 (Service Discovery & API Gateway) — hiểu edge routing cho sync traffic.
- REST API, queue/pub-sub cơ bản, OOP, async/await (TypeScript).

**Liên hệ bài trước:** Lesson 31 (`stage-05/lesson_31.html`) xử lý edge routing cho **sync traffic** — bài này xử lý communication **nội bộ giữa services** khi muốn giảm coupling. Gateway trả lời "request đi đâu", broker trả lời "event đến tay ai".

**Liên hệ bài sau:** Lesson 33 (`stage-05/lesson_33.html`, OAuth 2.0/JWT/OIDC) — bảo mật cho HTTP request và cả **signed events** (ai được phép publish/subscribe topic nào).

---

## PART 2 – Problem First

### Vấn đề mở đầu

Bạn đang maintain **Order Service** của một sàn e-commerce. Mỗi request đặt hàng, Order Service gọi **trực tiếp** 3 service:

```
POST /orders
  → InventoryService.reserve()     (sync REST, 120ms)
  → PaymentService.charge()        (sync REST, 250ms)
  → ShippingService.schedule()     (sync REST, 90ms)
  → trả kết quả cho client         (tổng ~460ms + network overhead)
```

Mọi thứ hoạt động tốt... cho đến **Black Friday**. Khi đó:

1. **Tight coupling theo endpoint:** Product team muốn thêm **Loyalty Service** (tích điểm) và **Analytics Service** (tracking). Bạn phải sửa code Order Service, redeploy, hy vọng không phá flow cũ. Mỗi service mới = 1 lần sửa Order Service.
2. **Cascading failure:** Payment Service chậm (gateway của ngân hàng lag). Payment treo 30s → thread pool của Order Service cạn kiệt → toàn bộ luồng đặt hàng sụp, kể cả đơn không cần thanh toán ngay.
3. **Dual-write problem:** Order đã commit vào DB, rồi call Payment **fail** (network timeout). Giờ DB nói "đơn tồn tại", Payment nói "chưa thu tiền" — ai reconcile? rollback DB? Payment có thể đã charge thành công mà response mất.
4. **Khó scale independently:** Payment cần 8 replicas giờ cao điểm, nhưng Notification chỉ cần 1. Với sync chain, bạn scale theo **nút chậm nhất**.
5. **Khó thêm consumer mới:** Muốn gửi email xác nhận, ghi analytics, push notification cho app — mỗi thứ là 1 HTTP call mới được nhét vào request path, làm request chậm thêm.

### Câu hỏi khơi gợi

> Vì sao gọi 4 service đồng bộ trong 1 request là **design sai** cho e-commerce vào Black Friday?

Gợi ý: vì request path giờ **phải biết và chờ đợi** tất cả 4 dependency. Availability của luồng đặt hàng = availability nhân của 4 service. Latency = tổng. Thêm consumer mới = sửa code gốc.

### Hai mô hình đối chiếu

```
SYNC (đang có)                          EVENT-DRIVEN (đề xuất)
─────────────────                       ─────────────────────
Order ──REST──► Inventory               Order ──publish──► [broker: order.created]
Order ──REST──► Payment                 │                    ├─► Inventory (subscribe)
Order ──REST──► Shipping                │                    ├─► Payment   (subscribe)
   │ 1 service down =                   │                    ├─► Shipping  (subscribe)
   │ CẢM LUỒNG SỤP                      │                    ├─► Notification
   │                                    │                    └─► Analytics
   ▼                                    ▼
 client chờ 460ms                      client nhận response sau ~50ms
                                       (các consumer xử lý nền)
```

Bài học cốt lõi: **event mua decoupling bằng cách trả bằng eventual consistency + operational complexity**. Không miễn phí.

---

## PART 3 – Runnable Code First

### Code 1 (TypeScript): In-memory Event Broker + Order Flow

Broker mô phỏng bằng `EventEmitter`, có retry và DLQ giả lập — đủ để thấy **Order không biết có bao nhiêu consumer**.

```typescript
// broker.ts — chạy: npx ts-node broker.ts
import { EventEmitter } from "events";

// ---------- Message envelope ----------
interface EventEnvelope<T = unknown> {
  id: string;              // unique event id (dùng cho idempotency)
  type: string;            // "order.created"
  source: string;          // "order-service"
  timestamp: string;       // ISO-8601
  correlationId: string;   // trace xuyên services
  payload: T;
}

type Handler = (e: EventEnvelope) => Promise<void> | void;

interface Subscription {
  topic: string;
  handler: Handler;
  group: string;           // consumer group
}

// ---------- Minimal broker (at-least-once, retry 3 lần, DLQ) ----------
class InMemoryBroker {
  private ee = new EventEmitter();
  private maxRetries = 3;
  private dlq: { envelope: EventEnvelope; error: string; attempts: number }[] = [];
  private handlerErrors = new Map<string, number>(); // topic+eventKey -> fail count

  publish(topic: string, envelope: EventEnvelope): void {
    // async dispatch — producer KHÔNG chờ consumer xử lý xong
    setImmediate(() => void this.dispatch(topic, envelope, 1));
  }

  subscribe(topic: string, group: string, handler: Handler): void {
    const sub: Subscription = { topic, handler, group };
    this.ee.on(topic, sub.handler as Handler);
    console.log(`  [broker] group "${group}" subscribed → ${topic}`);
  }

  private async dispatch(topic: string, e: EventEnvelope, attempt: number): Promise<void> {
    const listeners = this.ee.listeners(topic) as Handler[];
    for (const handler of listeners) {
      try {
        await handler(e);
        console.log(`  [broker] ✔ ${e.type} handled by ${handler.name || "anon"} (attempt ${attempt})`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const key = `${topic}:${e.id}`;
        const fails = (this.handlerErrors.get(key) ?? 0) + 1;
        this.handlerErrors.set(key, fails);

        if (fails >= this.maxRetries) {
          this.dlq.push({ envelope: e, error: msg, attempts: fails });
          console.log(`  [broker] ✖ DLQ after ${fails} attempts: ${e.type} (${msg})`);
        } else {
          const delay = 2 ** fails * 10; // exponential backoff: 20ms, 40ms...
          console.log(`  [broker] ↻ retry #${fails} in ${delay}ms: ${msg}`);
          setTimeout(() => void this.dispatch(topic, e, attempt + 1), delay);
        }
      }
    }
  }

  get deadLetterQueue() { return this.dlq; }
}

// ---------- Domain events (TypeScript) ----------
interface OrderCreated {
  orderId: string;
  customerId: string;
  amount: number;
  items: { sku: string; qty: number }[];
}

function makeEvent<T>(type: string, source: string, payload: T, correlationId: string): EventEnvelope<T> {
  return {
    id: `${type}-${correlationId}-${Math.random().toString(36).slice(2, 8)}`,
    type, source, timestamp: new Date().toISOString(), correlationId, payload,
  };
}

// ---------- Consumers (mỗi service subscribe độc lập) ----------
const broker = new InMemoryBroker();

function inventoryHandler(e: EventEnvelope<OrderCreated>) {
  console.log(`    [inventory] reserve stock for ${e.payload.orderId}`);
}
function paymentHandler(e: EventEnvelope<OrderCreated>) {
  console.log(`    [payment] charge ${e.payload.amount} VND for ${e.payload.orderId}`);
}
function notificationHandler(e: EventEnvelope<OrderCreated>) {
  console.log(`    [notification] email sent to ${e.payload.customerId}`);
}

broker.subscribe("order.created", "inventory-group", inventoryHandler);
broker.subscribe("order.created", "payment-group", paymentHandler);
broker.subscribe("order.created", "notification-group", notificationHandler);

// ---------- Producer: Order Service không biết consumer là ai ----------
const corrId = "corr-001";
const event = makeEvent<OrderCreated>("order.created", "order-service", {
  orderId: "ORD-1001",
  customerId: "CUST-42",
  amount: 1_250_000,
  items: [{ sku: "SKU-IPHONE", qty: 1 }],
}, corrId);

console.log(`[order] publishing ${event.type} (correlationId=${corrId})`);
broker.publish("order.created", event);

setTimeout(() => {
  console.log(`\n[order] response to client: 201 Created (không chờ consumer)`);
  console.log(`[order] dead letters: ${broker.deadLetterQueue.length}`);
}, 300);
```

**Cách chạy:**

```bash
mkdir lab32 && cd lab32 && npm init -y
npm i -D typescript ts-node @types/node
npx tsc --init
npx ts-node broker.ts
```

**Expected output (dòng-by-dòng):**

```
  [broker] group "inventory-group" subscribed → order.created
  [broker] group "payment-group" subscribed → order.created
  [broker] group "notification-group" subscribed → order.created
[order] publishing order.created (correlationId=corr-001)
  [broker] ✔ order.created handled by inventoryHandler (attempt 1)
    [inventory] reserve stock for ORD-1001
  [broker] ✔ order.created handled by paymentHandler (attempt 1)
    [payment] charge 1250000 VND for ORD-1001
  [broker] ✔ order.created handled by notificationHandler (attempt 1)
    [notification] email sent to CUST-42

[order] response to client: 201 Created (không chờ consumer)
[order] dead letters: 0
```

**Giải thích từng bước:**
1. **Subscribe:** 3 consumer group đăng ký cùng topic `order.created` — mỗi group nhận **đủ mọi event** (fan-out).
2. **Publish:** Order Service tạo envelope (id, type, correlationId, payload) và đẩy vào broker — **không gọi trực tiếp** handler nào.
3. **Dispatch:** broker `setImmediate` → async, nên `publish()` return ngay. Producer không biết có 3 hay 10 consumer.
4. **Handler:** mỗi handler chạy độc lập; lỗi của Payment không chặn Inventory (sẽ thấy ở Lab 2).
5. **Response:** client nhận `201` ngay, các việc heavy (charge, email) chạy nền.

**Cách kiểm tra decoupling:** thêm consumer **Email** chỉ bằng `broker.subscribe("order.created", "email-group", emailHandler)` — **không sửa 1 dòng nào** trong Order Service.

---

### Code 2 (Java 17): Sealed Event Types + MessageBroker Interface

```java
// EventDrivenOrder.java — chạy: java EventDrivenOrder.java (JDK 17+ single-file)
import java.time.Instant;
import java.util.*;

public class EventDrivenOrder {

    // ---------- Sealed interface: exhaustive pattern matching ----------
    public sealed interface OrderEvent permits OrderCreated, OrderPaid, OrderShipped {
        String id();
        String correlationId();
        Instant occurredAt();
    }

    public record OrderCreated(String id, String correlationId, Instant occurredAt,
                               String orderId, String customerId, double amount)
            implements OrderEvent {}

    public record OrderPaid(String id, String correlationId, Instant occurredAt,
                            String orderId, String paymentRef) implements OrderEvent {}

    public record OrderShipped(String id, String correlationId, Instant occurredAt,
                               String orderId, String trackingNo) implements OrderEvent {}

    // ---------- Broker abstraction (để swap InMemory / Kafka / RabbitMQ) ----------
    interface MessageBroker {
        void publish(String topic, OrderEvent event);
        void subscribe(String topic, String group, java.util.function.Consumer<OrderEvent> handler);
    }

    // ---------- Minimal JSON-ish serializer (mẫu — production dùng Jackson/Gson) ----------
    static String serialize(OrderEvent e) {
        return switch (e) {
            case OrderCreated c -> "{\"type\":\"order.created\",\"id\":\"%s\",\"correlationId\":\"%s\",\"occurredAt\":\"%s\",\"orderId\":\"%s\",\"customerId\":\"%s\",\"amount\":%.2f}"
                    .formatted(c.id(), c.correlationId(), c.occurredAt(), c.orderId(), c.customerId(), c.amount());
            case OrderPaid p -> "{\"type\":\"order.paid\",\"id\":\"%s\",\"correlationId\":\"%s\",\"occurredAt\":\"%s\",\"orderId\":\"%s\",\"paymentRef\":\"%s\"}"
                    .formatted(p.id(), p.correlationId(), p.occurredAt(), p.orderId(), p.paymentRef());
            case OrderShipped s -> "{\"type\":\"order.shipped\",\"id\":\"%s\",\"correlationId\":\"%s\",\"occurredAt\":\"%s\",\"orderId\":\"%s\",\"trackingNo\":\"%s\"}"
                    .formatted(s.id(), s.correlationId(), s.occurredAt(), s.orderId(), s.trackingNo());
        };
    }

    // ---------- In-memory broker ----------
    static class InMemoryBroker implements MessageBroker {
        private final Map<String, List<java.util.function.Consumer<OrderEvent>>> subs = new HashMap<>();

        @Override
        public void publish(String topic, OrderEvent event) {
            System.out.printf("[broker] publish → %s%n  payload: %s%n", topic, serialize(event));
            // async fan-out
            new Thread(() -> {
                for (var h : subs.getOrDefault(topic, List.of())) h.accept(event);
            }).start();
        }

        @Override
        public void subscribe(String topic, String group, java.util.function.Consumer<OrderEvent> handler) {
            subs.computeIfAbsent(topic, k -> new ArrayList<>()).add(handler);
            System.out.printf("[broker] group \"%s\" subscribed → %s%n", group, topic);
        }
    }

    public static void main(String[] args) throws InterruptedException {
        MessageBroker broker = new InMemoryBroker();

        broker.subscribe("order.created", "inventory-group",
                e -> System.out.println("    [inventory] reserve for " + ((OrderCreated) e).orderId()));
        broker.subscribe("order.created", "payment-group",
                e -> System.out.println("    [payment] charge " + ((OrderCreated) e).amount()));
        broker.subscribe("order.created", "notification-group",
                e -> System.out.println("    [notification] email → " + ((OrderCreated) e).customerId()));

        String corr = "corr-java-001";
        OrderCreated event = new OrderCreated(
                UUID.randomUUID().toString(), corr, Instant.now(),
                "ORD-2001", "CUST-77", 990_000.0);

        System.out.println("[order] publishing order.created");
        broker.publish("order.created", event);

        // exhaustively handle ALL event types — compiler bắt lỗi nếu thiếu case
        String label = switch (event) {
            case OrderCreated c -> "new order " + c.orderId();
            case OrderPaid p -> "paid " + p.paymentRef();
            case OrderShipped s -> "shipped " + s.trackingNo();
        };
        System.out.println("[order] handled as: " + label);

        Thread.sleep(300);
        System.out.println("[order] response 201 Created (không chờ consumer)");
    }
}
```

**Cách chạy:**

```bash
java EventDrivenOrder.java
```

**Expected output:**

```
[order] publishing order.created
[broker] publish → order.created
  payload: {"type":"order.created","id":"...","correlationId":"corr-java-001",...}
[broker] group "inventory-group" subscribed → order.created
...
[order] handled as: new order ORD-2001
    [inventory] reserve for ORD-2001
    [payment] charge 990000.0
    [notification] email → CUST-77
[order] response 201 Created (không chờ consumer)
```

**Giải thích:**
- **`record`**: event bất biến (immutable), equals/hashCode theo giá trị — tự nhiên làm idempotency key.
- **`sealed interface`**: `switch` pattern matching **bắt buộc** cover hết 3 type; thêm `OrderCancelled` mà quên case → **compile error**, không phải runtime surprise.
- **`MessageBroker` interface**: production đổi implementation sang Kafka client mà **không đổi** domain code.

---

### Code 3 (TypeScript): Idempotent Consumer — duplicate bị nuốt

```typescript
// idempotent-consumer.ts — chạy: npx ts-node idempotent-consumer.ts
interface EventEnvelope<T = unknown> {
  id: string; type: string; correlationId: string; payload: T;
}

// Idempotency store: Set đơn giản — production dùng Redis SETNX / DB unique constraint
class ProcessedEventStore {
  private seen = new Set<string>();
  firstTime(eventId: string): boolean {
    if (this.seen.has(eventId)) return false;
    this.seen.add(eventId);
    return true;
  }
}

// Giả lập Payment DB
const charges: { orderId: string; amount: number; eventId: string }[] = [];
const store = new ProcessedEventStore();

function paymentHandler(e: EventEnvelope<{ orderId: string; amount: number }>): void {
  // 1) idempotency check TRƯỚC khi có side effect
  if (!store.firstTime(e.id)) {
    console.log(`  [payment] ⤫ duplicate ${e.id} ignored — KHÔNG charge lại`);
    return;
  }
  // 2) side effect
  charges.push({ orderId: e.payload.orderId, amount: e.payload.amount, eventId: e.id });
  console.log(`  [payment] ✔ charged ${e.payload.amount} VND (event ${e.id})`);
}

const ev: EventEnvelope<{ orderId: string; amount: number }> = {
  id: "evt-fixed-001",
  type: "order.created",
  correlationId: "corr-1",
  payload: { orderId: "ORD-1001", amount: 500_000 },
};

console.log("Publish lần 1 (broker gửi lần đầu):");
paymentHandler(ev);
console.log("Publish lần 2 (at-least-once redelivery):");
paymentHandler(ev);
console.log(`\nTổng số lần charge: ${charges.length} (mong đợi 1)`);
console.log(`Amount thực thu: ${charges.reduce((s, c) => s + c.amount, 0)} VND`);
```

**Cách chạy & expected output:**

```bash
npx ts-node idempotent-consumer.ts
```

```
Publish lần 1 (broker gửi lần đầu):
  [payment] ✔ charged 500000 VND (event evt-fixed-001)
Publish lần 2 (at-least-once redelivery):
  [payment] ⤫ duplicate evt-fixed-001 ignored — KHÔNG charge lại

Tổng số lần charge: 1 (mong đợi 1)
Amount thực thu: 500000 VND
```

**Cách kiểm tra:** chạy lại file 2 lần liên tiếp — vì store reset mỗi process nên lần chạy mới vẫn charge 1 lần/bản; còn trong **cùng process**, publish cùng `eventId` bao nhiêu lần cũng chỉ charge 1. Đó chính là **exactly-once effect** = at-least-once (broker) + idempotent consumer (bạn).

---

## PART 4 – First Principles Explanation

### Bản chất: coupling là gì?

**Coupling = "khi X thay đổi thì cái gì phải thay đổi theo, và khi X chết thì cái gì chết theo".**

Sync call tạo **hai loại coupling**:

1. **Coupling theo thời gian (temporal):** caller *phải chờ* callee trả lời. Caller blocked = phụ thuộc availability và latency của callee.
2. **Coupling theo không gian (spatial):** caller *phải biết địa chỉ* của callee (URL, port, API contract). Thêm instance, đổi endpoint, tách service → caller đổi theo.

Event **giải quyết cả hai**:
- Không chờ → không temporal coupling (fire-and-forget).
- Chỉ biết **topic name** (`order.created`), không biết URL ai subscribe → spatial coupling giảm còn "contract của event", không phải "danh tính service".

Đổi gì thay đổi gì:
| Thay đổi | Sync REST | Event-driven |
|---|---|---|
| Thêm 1 consumer mới | sửa producer, redeploy | chỉ subscribe thêm |
| Consumer down | request fail/timeout | event giữ trong broker, xử lý khi lên lại |
| Đổi endpoint callee | sửa caller | giữ nguyên (chỉ đổi consumer) |
| Đổi schema event | — | cả producer + consumers cần coordinate (schema evolution) |

### Internals: Message Envelope

Mọi broker thực sự (Kafka, RabbitMQ, SNS) đều bọc payload trong **envelope**:

```
{
  "id": "evt-uuid",              // idempotency key
  "type": "order.created",       // routing + schema lookup
  "source": "order-service",     // ai phát (audit, ACL)
  "timestamp": "2026-12-21T...", // ordering tham khảo, TTL
  "correlationId": "corr-123",   // trace xuyên nhiều event
  "headers": { "schemaVersion": "2" },
  "payload": { ... }             // business data (hoặc reference tới nó)
}
```

**Serialization:** JSON (đọc được, to, schema-less), Avro/Protobuf (nhỏ, cần schema registry, hợp với Kafka). Quyết định này ảnh hưởng trực tiếp tới **schema evolution** (PART 5).

### Broker internals: partition, offset, consumer group

Kafka-style log:

```
topic: order.created
partition 0: [0:evtA] [1:evtB] [4:evtE]     ← append-only, offset tăng đơn điệu
partition 1: [2:evtC] [3:evtD] [5:evtF]
partition 2: [6:evtG]

consumer-group "payment":
  consumer-1 → p0, committed offset=4
  consumer-2 → p1, committed offset=5
  consumer-3 → p2, committed offset=6
consumer-group "analytics":
  có offset riêng — đọc lại từ đầu vẫn được (replay!)
```

- **Partition** = đơn vị song song + đơn vị **ordering guarantee** (order chỉ chắc chắn *trong* partition).
- **Offset** = cursor; broker không "xóa khi đọc" như queue — **retention theo time/size** nên replay được.
- **Consumer group** = mỗi nhóm độc lập, 1 topic phục vụ nhiều mục đích xử lý khác nhau.

### Lifecycle của 1 event

```
produce → serialize → persist (append-only log) → replicate (ISR/quorum)
       → dispatch (theo offset) → deserialize → handler → commit offset/ack
```

Failure ở **mỗi bước** sinh ra một bài toán riêng: persist fail → producer retry (duplicate!); handler chạy xong mà commit offset fail → redelivery (lại duplicate!) → **idempotency là bắt buộc**.

### Data flow & consistency: Dual-write problem

```
CÁI SAI (rất phổ biến):                  CÁI ĐÚNG (Transactional Outbox):
1. BEGIN; INSERT orders; COMMIT          1. BEGIN; INSERT orders;
2. broker.publish(order.created)  ←       INSERT INTO outbox(...); COMMIT  ← 1 transaction
   nếu 2 fail → DB có đơn, broker không  2. CDC/poller đọc outbox → publish
   nếu 2 succeed mà crash giữa →         3. DELETE outbox rows đã publish
   event mất/cũ                              (không bao giờ mất, không bao giờ 2 DB 1 transaction)
```

Không có distributed transaction tự động giữa DB và broker → **outbox pattern** (Chris Richardson, *Microservices Patterns*, ch. 5; Martin Fowler blog "Transaction Log Tapping / Outbox").

### Memory & performance

- **Batching:** producer gộp nhiều record 1 request (linger.ms) → tăng throughput, tăng latency mỗi message.
- **Compression:** gzip/lz4/zstd trên batch — CPU đổi lấy bandwidth.
- **Retention vs compaction:** retention theo thời gian/kích thước (replay lịch sử); **log compaction** giữ bản mới nhất theo key (state topic — "chỉ cần giá trị hiện tại").
- **Delivery semantics:**
  - *at-most-once:* commit trước khi xử lý → có thể **mất** message. Phí thấp nhất.
  - *at-least-once:* xử lý rồi mới commit → có thể **trùng**. **Mặc định của mọi hệ thống production.**
  - *exactly-once (broker):* transactional producer+consumer trong broker — **chỉ** bảo đảm trong broker. Business effect vẫn cần idempotent consumer (xem Code 3).

### Giả định phải thừa nhận

1. Event là **fact bất biến** — không "sửa event", chỉ phát event mới (`order.corrected`).
2. Schema evolution phải **backward/forward compatible** — nếu không, consumer cũ chết khi producer upgrade.
3. Consumer **tự chịu idempotency** — broker không cứu bạn khỏi duplicate.

---

## PART 5 – Deep Technical Exploration

### Architecture: broker vs brokerless

| | Broker-based (Kafka, RabbitMQ, SNS/SQS, EventBridge) | Brokerless (ZeroMQ, NATS aof) |
|---|---|---|
| Điểm mạnh | durable, replay, backpressure, observability | latency thấp, ít component |
| Điểm yếu | thêm 1 thành phần phải vận hành | tự lo durability, ordering, fan-out |
| Dùng khi | business events, data pipeline | service mesh internal, high-freq telemetry |

**Topology:**
- **Pub/sub fan-out:** 1 event → N group xử lý độc lập (analytics, search index, notification).
- **Competing consumers:** N consumer cùng group chia việc trên 1 queue/topic → **scale throughput**.
- **Fan-out + competing =** Kafka consumer group chính là sự kết hợp này.

### Algorithms & data structures

- **Append-only log + offset:** mảng chỉ tăng, O(1) append, seek bằng offset O(1) (index sparse). Cấu trúc dữ liệu nền của Kafka = **segment files** trên đĩa.
- **Ring buffer partition:** mỗi partition là dãy segment; xóa theo retention = truncate đầu file.
- **Partition key (hash key % n):** `hash(orderId) % partitionCount` → mọi event cùng order về cùng partition → **order theo aggregate được bảo đảm**. Consistent hashing chỉ dùng khi **change số partition** (mà Kafka không cho đổi trực tiếp — phải tạo topic mới → migration).

### Concurrency

- **1 partition = 1 consumer tại một thời điểm trong 1 group** (nguyên tắc của Kafka) → order trong partition được giữ, đổi lấy: số consumer ≤ số partition. **Đây là trade-off cơ bản: ordering vs throughput.**
- **max.in.flight.requests:** >1 có thể reorder khi retry → đặt =1 nếu cần order tuyệt đối với idempotent producer (Kafka có `enable.idempotence=true`).
- **Rebalance protocol:** consumer chết → group reassign partition. Trigger: session.timeout.ms. Rebalance gây **stop-the-world tạm** — cooperative sticky rebalance giảm ảnh hưởng.
- **Backpressure:** RabbitMQ `prefetch`/QoS, Kafka `max.poll.records` — consumer chậm làm **lag tăng** thay vì OOM (nếu cấu hình đúng).

### Failure handling

**Poison pill:** 1 message làm handler crash **mỗi lần** (JSON hỏng, payload thiếu field). Vì offset chỉ advance khi xử lý xong → **cùng message bị retry mãi, block cả partition**, các message sau không được xử lý.

```
Giải pháp: max delivery attempts (ví dụ 5) → nack → DLQ topic → alert.
Consumer code phải phân biệt "retryable error" (timeout) vs "permanent error" (malformed → DLQ ngay).
```

- **Exponential backoff + jitter:** 200ms, 400ms, 800ms... + random ±20% — tránh **thundering herd** khi broker hồi phục.
- **Broker failover:** Kafka leader per partition; follower (ISR) thay khi leader chết. **Unclean leader election** (cho phép follower không đồng bộ lên làm leader) = đổi availability lấy **mất data** — bật hay không tùy tolerance mất event.
- **Delivery count:** RabbitMQ có header `x-delivery-count`; Kafka không có sẵn → đếm trong app/DLQ policy.

### Scalability

- **Partition scaling:** tăng partition = tăng parallelism, nhưng **không thể** migrate data cũ sang cấu trúc mới một cách trong suốt. Chọn partition count từ đầu theo throughput mục tiêu: `partitions ≥ peak_msg_per_sec / (throughput_per_consumer)`.
- **Hot partition:** 1 key quá nóng (celebrity user, 1 SKU flash sale) → 1 partition đầy, phần còn rảnh. **Giải pháp:** thêm salt vào key (mất order per-aggregate) hoặc tách flow nóng ra topic riêng.
- **Geo-replication:** MirrorMaker 2 / Confluent Cluster Link — event đi xuyên region, chịu latency replication.

---

## PART 6 – Visual Explanation

### Mermaid 1 — Sync call chain vs Event-driven

```mermaid
flowchart TB
  subgraph SYNC["SYNC — Cascading failure"]
    C1[Client] --> O1[Order Service]
    O1 -->|REST 120ms| I1[Inventory]
    O1 -->|REST 250ms| P1[Payment]
    O1 -->|REST 90ms| S1[Shipping]
    P1 -.->|DOWN| O1
    O1 -.->|503 / timeout / pool exhausted| C1
  end
  subgraph ASYNC["EVENT-DRIVEN — Decoupled"]
    C2[Client] --> O2[Order Service]
    O2 -->|publish 5ms| B[(Message Broker)]
    B --> I2[Inventory]
    B --> P2[Payment]
    B --> S2[Shipping]
    B --> N2[Notification]
    B --> A2[Analytics]
    P2 -.->|DOWN — event chờ trong broker| B
  end
```

**Đọc sơ đồ:** bên trái, 1 nút chết → sụp cả chain (availability nhân). Bên phải, Payment chết → event nằm chờ trong broker, Order vẫn trả 201, Payment xử lý khi hồi phục — **theo sau** (lag tăng, không mất).

### Mermaid 2 — Pub/Sub với consumer group trên Kafka-style topic

```mermaid
flowchart LR
  PR[Producer<br/>order-service] -->|key=orderId| T[Topic: order.created<br/>3 partitions]
  T --> P0[p0]
  T --> P1[p1]
  T --> P2[p2]
  subgraph GA["Consumer Group: fulfillment"]
    C1[c-1 ← p0 offset 4]
    C2[c-2 ← p1 offset 5]
    C3[c-3 ← p2 offset 6]
  end
  subgraph GB["Consumer Group: analytics"]
    A1[a-1 ← p0-2 offset 6<br/>offset RIÊNG — replay được]
  end
  P0 --> C1
  P1 --> C2
  P2 --> C3
  P0 --> A1
  P1 --> A1
  P2 --> A1
```

**Đọc sơ đồ:** cùng 1 topic, **2 consumer group độc lập** — group fulfillment scale ngang bằng số partition; group analytics (1 consumer) đọc chậm hơn vẫn không ảnh hưởng group kia. Mỗi group có offset riêng → analytics có thể **replay từ offset 0** để rebuild dashboard.

### Mermaid 3 — Transactional Outbox + CDC

```mermaid
sequenceDiagram
  participant App as Order Service
  participant DB as PostgreSQL
  participant CDC as Debezium / CDC Poller
  participant BK as Kafka
  participant CU as Consumers

  App->>DB: BEGIN
  App->>DB: INSERT orders (id=1001, status=NEW)
  App->>DB: INSERT outbox (aggregate_id=1001,<br/>event_type=order.created, payload=...)
  DB-->>App: COMMIT (1 transaction duy nhất)
  Note over App,DB: Không có distributed transaction —<br/>2 bản ghi atomic trong CÙNG DB
  CDC->>DB: đọc transaction log / poll outbox
  CDC->>BK: publish order.created
  CDC->>DB: DELETE / mark outbox row published
  BK-->>CU: fan-out tới inventory, payment, notification...
```

**Đọc sequence:** commit DB chứa **cả** business row lẫn event row → không có "khoảng trống" dual-write. CDC (change data capture) tách event ra broker **sau** commit — nếu process chết trước khi publish, CDC đọc lại rows chưa publish sau restart → **0 event mất**.

### Mermaid 4 — Saga Choreography vs Orchestration

```mermaid
flowchart LR
  subgraph CH["Choreography — ai liên quan tự lắng nghe"]
    O[Order] -->|order.created| INV[Inventory]
    INV -->|stock.reserved| PAY[Payment]
    INV -->|stock.reserve_failed| O
    PAY -->|payment.charged| SHIP[Shipping]
    PAY -->|payment.failed| INV
    SHIP -->|shipped| O
  end
```

```mermaid
flowchart TB
  subgraph ORC["Orchestration — 1 coordinator điều phối"]
    S[Order Saga Orchestrator] -->|1. reserve stock| INV2[Inventory]
    S -->|2. charge payment| PAY2[Payment]
    S -->|3. schedule ship| SHIP2[Shipping]
    PAY2 -.->|failed| S
    S -->|compensation: release stock| INV2
  end
```

**Đọc:** choreography — không ai "chủ trì", mỗi service phản ứng event tiếp theo → decouple cao nhưng **khó thấy luồng đang ở đâu**. Orchestration — 1 orchestrator biết toàn bộ state machine → dễ trace, dễ compensation, nhưng thành **điểm tập trung coupling logic**.

### Mermaid 5 — At-least-once + Idempotency + DLQ

```mermaid
sequenceDiagram
  participant B as Broker
  participant C as Payment Consumer
  participant S as Idempotency Store
  participant D as DLQ

  B->>C: evt-1 (attempt 1)
  C->>S: seen(evt-1)? → chưa
  C->>C: charge() → FAIL (timeout)
  C-->>B: NACK
  B->>C: evt-1 (attempt 2, backoff 400ms)
  C->>S: seen(evt-1)? → chưa
  C->>C: charge() → OK
  C->>S: mark evt-1 processed
  C-->>B: ACK
  Note over B,C: Broker redeliver evt-1 (crash trước ACK)
  B->>C: evt-1 (duplicate)
  C->>S: seen(evt-1)? → CÓ
  C-->>B: ACK (bỏ qua — không charge lần 2)

  B->>C: evt-P (payload hỏng — poison)
  C-->>B: NACK ×5
  B->>D: chuyển evt-P sang dead-letter topic
  Note over D: Alert → operator sửa data → reprocess
```

**Đọc:** at-least-once **chấp nhận** duplicate; idempotency filter nuốt duplicate → business effect = 1 lần; poison pill bị tách khỏi partition chính bằng DLQ.

### HTML/CSS — Timeline so sánh latency

```html
<div style="font-family: monospace; background:#0f172a; color:#e2e8f0; padding:16px; border-radius:8px">
  <div style="margin-bottom:12px"><b>SYNC (tổng 3×RTT + xử lý):</b></div>
  <div style="background:#7f1d1d; display:flex">
    <div style="padding:6px 10px">RTT Inventory 120ms</div>
    <div style="padding:6px 10px">RTT Payment 250ms</div>
    <div style="padding:6px 10px">RTT Shipping 90ms</div>
    <div style="padding:6px 10px; background:#166534">response 201</div>
  </div>
  <div style="margin-top:16px"><b>ASYNC (fire-and-forget 1 RTT):</b></div>
  <div style="background:#1e3a8a; display:flex">
    <div style="padding:6px 10px">publish → broker 5ms</div>
    <div style="padding:6px 10px; background:#166534">response 201 (~50ms)</div>
  </div>
  <div style="margin-top:8px; color:#94a3b8">
    nền: Inventory 120ms · Payment 250ms · Shipping 90ms — chạy song song, KHÔNG tính vào latency client
  </div>
</div>
```

---

## PART 7 – Real-World Engineering

### Tình huống 1 — Flash sale 10.000 đơn/phút (payment/e-commerce)

**Bối cảnh:** Flash sale, peak 10k orders/phút (~167 req/s, burst cao hơn). Với sync chain 460ms/request, Order Service cần ít nhất `167 × 0.46 ≓ 77` concurrent threads chỉ để phục vụ luồng đặt hàng — chưa kể thread pool của từng downstream.

**Thiết kế:**

```
Order Service:
  1. Validate + ghi DB (orders, status=PENDING) + outbox row  [1 transaction]
  2. Trả 201 {orderId, status: PENDING} cho client ngay (~30ms)
  3. CDC → topic "order.created" (key = orderId)

5 consumers, scale INDEPENDENT:
  - inventory-group: 6 instances  (reserve — nặng, CPU-bound)
  - payment-group:   8 instances  (gọi PSP — IO-bound, latency cao)
  - shipping-group:  3 instances
  - notification-group: 2 instances (email/SMS — rate-limit riêng)
  - analytics-group:  1 instance  (batch ghi warehouse, lagoler được)
```

**Vì sao sync làm Payment slow block cả luồng:** trong sync, latency request = `inventory + payment + shipping`. Payment gặp sự cố ngân hàng (+2s) → 100% request +2s → client timeout → user retry → **amplification**. Với event, Payment lag chỉ làm **payment-group lag tăng**; Notification và Analytics vẫn chạy; Order vẫn trả 201. SRE chỉ cần alert theo `consumer_lag` của payment-group.

**Scale từng consumer:** tăng replicas payment-group — broker tự rebalance partition. Không đụng Order Service, không đụng consumer khác.

### Tình huống 2 — Dual-write failure giữa PostgreSQL và Kafka

**Sự cố thực tế:** Order Service ghi DB OK rồi `kafkaProducer.send()` — Kafka cluster đang leader election, send fail/timeout. Kết quả: hàng nghìn đơn trong DB **không có event** → Payment không bao giờ charge, Inventory không reserve. Phát hiện khi khách khiếu nại "đã trừ tiền/đã đặt mà không thấy".

**Fix — Transactional Outbox (mô phỏng):**

```typescript
// outbox.ts — nguyên tắc: DB là nguồn sự thật duy nhất của "sự đã xảy ra"
async function placeOrder(db: Db, broker: Broker, order: OrderInput) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query(
      "INSERT INTO orders (id, customer_id, amount, status) VALUES ($1,$2,$3,'NEW') RETURNING id",
      [order.id, order.customerId, order.amount]
    );
    // CÙNG transaction — atomic với business row
    await tx.query(
      "INSERT INTO outbox (id, aggregate_type, aggregate_id, event_type, payload, published) VALUES ($1,'order',$2,'order.created',$3,false)",
      [crypto.randomUUID(), order.id, JSON.stringify({ orderId: order.id, amount: order.amount })]
    );
    return rows[0]; // commit = order + event tồn tại cùng nhau, hoặc cùng không tồn tại
  });
}

// Poller (giản lược Debezium): sau commit, đẩy ra broker rồi đánh dấu published
async function drainOutbox(db: Db, broker: Broker) {
  const { rows } = await db.query(
    "SELECT * FROM outbox WHERE published = false ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED"
  );
  for (const row of rows) {
    await broker.publish(row.event_type, { id: row.id, payload: row.payload });
    await db.query("UPDATE outbox SET published = true WHERE id = $1", [row.id]);
  }
}
```

**Điểm mấu chốt:** `FOR UPDATE SKIP LOCKED` cho phép nhiều poller chạy song song không đụng nhau. Crash giữa `publish` và `UPDATE published` → lần poll sau **publish lại** → duplicate → **idempotent consumer nuốt** (Code 3). Đây là at-least-once end-to-end.

### Tình huống 3 — Observability: correlationId & consumer lag

**CorrelationId propagation:** khi Order tạo event với `correlationId = corr-123`, mọi consumer **giữ nguyên** correlationId khi phát event con (`stock.reserved` → `payment.charged` cùng corr-123). Structured log:

```json
{"level":"info","service":"payment","correlationId":"corr-123","eventId":"evt-9","msg":"charged"}
```

Grep `corr-123` (hoặc query OpenTelemetry trace) = **toàn bộ hành trình** đặt hàng qua 5 services — bất kể bao nhiêu hops qua broker.

**Consumer lag làm early-warning:**

```
lag = (newest_offset_in_partition) - (committed_offset_of_consumer_group)
```

- Lag = 0: realtime.
- Lag tăng đều 10k/5 phút mà DLQ rỗng → **consumer chậm hoặc chết** (không phải poison — poison thì offset đứng yên cố định, không tăng đều).
- Lag spike rồi về 0 → burst traffic, capacity đủ.

**Alert rule mẫu:** `consumer_lag(payment-group) > 50_000 trong 5 phút` → page on-call. Đây là **cảnh báo trước** khi khách khiếu nại.

---

## PART 8 – Failure Scenarios

| # | Lỗi | Nguyên nhân | Phát hiện | Xử lý (runbook) |
|---|---|---|---|---|
| 1 | **Duplicate → double charge** | at-least-once + crash trước ACK; retry producer; rebalance redelivery | metric `duplicate_events_detected`; audit `charges` theo eventId | Idempotency key (eventId) + unique constraint DB `(event_id)`; producer dùng idempotent producer (Kafka `enable.idempotence=true`) |
| 2 | **Ordering violation** | retry đưa message sau lên trước; nhiều producer ghi cùng partition | audit sequence theo aggregate; test replay | Retry **cùng partition** (Kafka giữ), hoặc sequence number per-aggregate + buffer thứ tự; xử lý bất kỳ theo `occurredAt` với business rules idempotent |
| 3 | **Poison pill block partition** | payload hỏng, schema đổi sai, null required field | offset **không advance**; cùng stack trace lặp; retry count/message tăng | max attempts (3–5) → DLQ + alert; fix data → reprocess DLQ; consumer validate schema trước handler |
| 4 | **Dual-write inconsistency** | commit DB rồi publish fail (hoặc ngược lại) | đối chiếu DB count vs broker count; outbox `published=false` quá cũ | Transactional outbox + CDC/poller; monitor `outbox_oldest_unpublished_age` |
| 5 | **Schema change phá consumer cũ** | producer thêm/bỏ field bắt buộc; đổi kiểu field | consumer deserialize errors spike; DLQ đầy | Schema Registry + compatibility mode (BACKWARD); consumer tolerate unknown fields; deploy consumer trước producer khi backward-incompatible |
| 6 | **Consumer lag / broker OOM / disk full** | consumer chậm, retention quá lớn, partition lệch | `consumer_lag`, `disk_used`, broker GC pause | tăng consumers/partitions; giảm retention; tách hot key; alert ngưỡng |
| 7 | **Security: PII log full, thiếu authn** | log toàn payload; anonymous producer ghi topic | audit log; scan log cho PII | encrypt payload (field-level); ACL topic (principal → action); signed events (Lesson 33); mask PII khi log |

**Phân biệt nhanh 2 incident hay nhầm:**
- **Poison pill:** offset đứng yên, cùng 1 message, stack trace giống hệt → DLQ.
- **Slow consumer:** offset vẫn tăng nhưng lag tăng đều → scale/replay nhanh hơn, không cần DLQ.

---

## PART 9 – Engineering Trade-offs

### Bảng chính

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Sync REST/gRPC** | đơn giản, trả kết quả ngay, debug dễ (1 request-1 response) | tight coupling, cascading failure, latency cộng dồn, khó scale riêng | Thấp | Chậm với chain dài; blocking | Thấp (không cần broker) | Query cần dữ liệu tươi, client cần kết quả ngay (login, checkout response), CRUD đơn giản |
| **Async pub/sub (Kafka/RabbitMQ)** | decouple, fan-out, scale độc lập, replay, backpressure | eventual consistency, khó trace, cần monitor lag | Trung bình–cao | Throughput cao, latency nền | Trung bình–cao (cluster, monitoring, on-call) | Business events, nhiều consumer, peak burst lớn |
| **Event-driven + Transactional Outbox** | chống dual-write, 0 event mất, transaction với DB | thêm bảng outbox + poller/CDC, tăng latency publish | Cao | Publish = commit DB + CDC delay (ms–s) | Cao (Debezium/Kafka Connect) | Mọi luồng "DB phải nhất quán với event" — chuẩn production |
| **Saga Choreography** | không điểm tập trung, services decouple cao | khó trace luồng, "event spaghetti", compensation phân tán | Trung bình | — | Thấp hơn orchestration (không cần coordinator riêng) | Luồng ngắn (3–5 step), ít service, team tin cậy contract |
| **Saga Orchestration** | central visibility, state machine rõ, compensation tập trung | orchestrator = điểm coupling mới, bottleneck logic | Cao | — | Trung bình (deploy + maintain orchestrator) | Luồng dài, nhiều step, cần audit "đang ở bước nào", nhiều team |
| **Polling DB (DB-as-queue)** | không thêm infra, transaction sẵn với business data | latency theo poll interval, DB bị hammer, khó fan-out, khó backpressure | Thấp | Thấp (poll interval) | Rấp nhất (dùng DB có sẵn) | Internal jobs nhẹ, prototype; KHÔNG cho high-throughput |

### Bảng phụ 1 — Delivery semantics

| | At-most-once | At-least-once | Exactly-once (end-to-end) |
|---|---|---|---|
| **Cơ chế** | commit trước xử lý | xử lý rồi commit | at-least-once + idempotent effect (hoặc transaction consume-transform-produce) |
| **Rủi ro** | mất message | trùng message | không rủi ro (nếu consumer đúng) |
| **Chi phí** | thấp nhất | trung bình | cao nhất — idempotency store, transaction với offset |
| **Dùng khi** | telemetry có thể mất, metric | **mặc định production** | payment, trừ điểm, ghi ledger |

### Bảng phụ 2 — Kafka-style log vs Traditional queue

| Tiêu chí | Kafka-style log | RabbitMQ-style queue |
|---|---|---|
| **Khi đã đọc** | vẫn giữ (retention time/bytes) | xóa khi ack |
| **Replay** | offset → đọc lại từ bất kỳ đâu | khó (cần shovel/redelivery) |
| **Ordering** | per-partition, per-key | per-queue (mất khi retry tùy ack mode) |
| **Fan-out** | consumer group tự nhiên | cần exchange + bind queues |
| **Throughput** | rất cao (sequential I/O, batching) | trung bình, tốt cho message nhỏ |
| **Phù hợp** | event stream, CDC, rebuild search index | command/task queue, RPC async, job |

**Kết luận:** không có phương án "tốt nhất". Chọn theo: (1) bạn cần **strong consistency ngay hay eventual được**; (2) team có **ops maturity** vận hành cluster không; (3) **chi phí infra** (managed MSK/Confluent đắt hơn self-host Kafka về tiền nhưng rẻ hơn về on-call). Event-driven là **trade-off có chủ đích**, không phải mặc định tiến bộ.

---

## PART 10 – Hands-on Labs

### Lab 1 — Xây Event Broker tối giản + Order Flow (~45')

**Problem statement:** Xây in-memory broker với at-least-once + retry 3 lần + DLQ, chạy luồng Order → 3 handler độc lập.

**Requirements:**
- `InMemoryBroker` có `publish(topic, event)`, `subscribe(topic, group, handler)`
- Retry exponential backoff tối đa 3 lần, quá → DLQ
- 3 handlers: Inventory, Payment, Notification
- **0 sync call** từ Order xuống downstream

**Starter code:**

```typescript
// lab1.ts
import { EventEmitter } from "events";

interface EventEnvelope<T = unknown> {
  id: string; type: string; correlationId: string; payload: T;
}

class InMemoryBroker {
  private ee = new EventEmitter();
  private dlq: { event: EventEnvelope; error: string }[] = [];
  // TODO: publish với async dispatch + retry 3 lần + backoff
  // TODO: subscribe(topic, group, handler)
  get deadLetterQueue() { return this.dlq; }
}

// TODO: đăng ký inventory/payment/notification handlers
// TODO: publish order.created với 1 order hợp lệ
// TODO: demo 1 handler cố tình throw 3 lần → rơi DLQ
```

**Tasks:**
1. Hoàn thiện `publish`/`subscribe` (dựa trên Code 1 PART 3).
2. Thêm retry: `2^attempt * 10ms`, tối đa 3 lần → DLQ.
3. Demo output: 3 handler chạy; 1 handler lỗi → retry → DLQ.

**Test cases:**

| # | Input | Expected |
|---|---|---|
| 1 | publish 1 event, 3 handler OK | cả 3 handler chạy đúng 1 lần |
| 2 | handler A luôn throw | A retry 3 lần rồi vào DLQ; B, C vẫn OK |
| 3 | thêm handler Email mới | chạy mà **không sửa** code producer |

**Acceptance criteria:**
- [ ] Order Service không import/ gọi trực tiếp handler nào.
- [ ] Publish 1 event → đúng 3 handler chạy.
- [ ] Handler lỗi → 3 attempt → DLQ, log rõ attempts.
- [ ] Thêm consumer Email không sửa code Order.

**Extension:** thêm group "email" gửi xác nhận; đo latency `publish()` < 1ms với 1000 events.

---

### Lab 2 — Idempotent Payment Consumer + DLQ (~60')

**Problem statement:** Payment consumer xử lý duplicate an toàn, tách poison pill sang DLQ, có metrics.

**Requirements:**
- `IdempotencyStore` interface: `firstTime(eventId): boolean` (impl bằng Set hoặc Redis)
- Consumer nuốt duplicate (không charge lần 2)
- Poison message (payload thiếu `amount`) → retry N lần → DLQ
- Counter: `processed`, `duplicatesIgnored`, `dlqCount`

**Starter code:**

```typescript
// lab2.ts
interface IdempotencyStore {
  firstTime(eventId: string): boolean;
}

class PaymentConsumer {
  constructor(
    private store: IdempotencyStore,
    private dlq: { event: unknown; reason: string }[],
    private metrics = { processed: 0, duplicatesIgnored: 0, dlqCount: 0 }
  ) {}
  // TODO: handle(event) — validate → idempotency check → charge → metrics
}

// TODO: test 1: cùng eventId 2 lần → charge 1 lần
// TODO: test 2: payload thiếu amount → sau 3 attempt → DLQ, metrics.dlqCount = 1
```

**Tasks:**
1. Implement validate (`amount` phải là số > 0) — lỗi validate = **permanent error** → DLQ ngay attempt 1 (không retry).
2. Idempotency check trước side effect.
3. Chạy test suite.

**Test cases:**

| # | Scenarios | Expected |
|---|---|---|
| 1 | publish cùng `eventId` 2 lần | `charges.length === 1`, `duplicatesIgnored === 1` |
| 2 | payload `{amount: "abc"}` | vào DLQ ngay, `dlqCount === 1`, **không** retry 3 lần |
| 3 | payload hợp lệ + crash mô phỏng sau charge trước khi ack | redelivery → bị idempotency nuốt |

**Acceptance criteria:**
- [ ] Duplicate chỉ charge đúng 1 lần (kiểm tra bằng assertion trong test).
- [ ] Permanent error vào DLQ ngay; transient error retry với backoff.
- [ ] Metrics đúng sau mỗi test.

**Extension:** endpoint `POST /dlq/:eventId/reprocess` — đọc từ DLQ, validate lại, publish lại vào main topic.

---

### Lab 3 — Transactional Outbox chống dual-write (~60')

**Problem statement:** `placeOrder` phải atomic — order và event **cùng tồn tại hoặc cùng không**; crash giữa chừng không được mất event.

**Requirements:**
- SQLite/Postgres: bảng `orders` + `outbox` cùng transaction
- `placeOrder()` atomic
- `drainOutbox()` poller với cursor + `FOR UPDATE SKIP LOCKED` (hoặc `published` flag)
- Crash simulation: kill sau commit trước publish → restart → event vẫn gửi

**Starter code:**

```typescript
// lab3.ts
// TODO: placeOrder(db, order) — transaction: INSERT orders + INSERT outbox (published=false)
// TODO: drainOutbox(db, broker) — đọc unpublished, publish, đánh dấu published
// TODO: crash test: placeOrder xong, KHÔNG drain, "crash" (mất bộ nhớ poller),
//       restart → drain → broker nhận đúng 1 event
```

**Tasks:**
1. Viết `placeOrder` với transaction thật (không 2 lệnh riêng lẻ).
2. Poller với batch 100, đánh dấu `published` **sau khi** publish thành công.
3. Crash test: mô phỏng mất tiến trình giữa commit và publish.

**Test cases:**

| # | Scenario | Expected |
|---|---|---|
| 1 | placeOrder thành công | đúng 1 row orders + 1 row outbox |
| 2 | crash sau commit, trước publish, restart + drain | broker nhận **đúng 1** event (hoặc 2 lần → idempotent consumer filter còn 1) |
| 3 | 2 poller chạy song song (SKIP LOCKED) | mỗi row chỉ publish 1 lần |
| 4 | drain 2 lần liên tiếp | lần 2 không publish gì (`published=false` count = 0) |

**Acceptance criteria:**
- [ ] 0 event lost qua mọi test.
- [ ] Exactly-once **effect** nhờ idempotent consumer (Lab 2) dù broker at-least-once.
- [ ] `outbox_oldest_unpublished` có thể query để monitor.

**Extension:** viết đoạn so sánh poller (đơn giản, delay ms–s) vs Debezium CDC (đọc WAL, real-time, thêm operational dependency) — 1 đoạn ADR ngắn.

---

## PART 11 – Staff Engineer Perspective

### Senior cần gì?

Senior phải **implement đúng**: producer/consumer chạy được, idempotency có mặt ở mọi handler có side effect, DLQ đặt cho mọi topic nghiệp vụ, correlationId truyền xuyên event. Quan trọng không kém: biết **khi nào KHÔNG dùng event** — client cần kết quả ngay (checkout response phải biết thanh toán thành công hay không), query cần dữ liệu tươi (kiểm tồn kho real-time trước khi hiển thị), hoặc hệ thống quá nhỏ (2 service, 10 req/s — ops cost của broker không xứng; modular monolith vẫn khỏe).

### Staff cần sâu hơn gì?

- **Partition key & ordering guarantee:** quyết định key = quyết định guarantee. `orderId` → order per-order được giữ; random key → throughput cao nhưng không order; hot key → cần tách flow.
- **Schema evolution là bài toán tổ chức, không chỉ kỹ thuật:** Avro + Schema Registry, compatibility modes (BACKWARD cho phép consumer cũ đọc schema mới). Deploy **consumer trước** khi producer gửi field mới. Event schema là **public API liên-team** — breaking change trong event cũng nghiêm trọng như breaking REST API.
- **Sizing:** `partitions ≥ peak_throughput / per_consumer_throughput`, thêm margin. Quá nhiều partition = rebalance lâu; quá ít = không scale được.
- **Outbox là quyết định kiến trúc lan tỏa:** một khi áp dụng, mọi luồng ghi DB kèm event đều phải qua outbox — cần team standard, không phải "mỗi service tự nghĩ".
- **Runbook cho consumer lag incident:** phân biệt poison (offset đứng) vs slow (lag tăng đều) vs burst (lag tăng rồi tự về 0) — Senior xử lý theo runbook, Staff viết runbook.
- **Contract review như API review:** event schema change cần review giữa producer team và consumer teams.

### Principal quan tâm chiến lược gì?

- **Standardized event taxonomy:** `entity.past-tense.vN` — `order.created`, `payment.charged.v2`. Chuẩn naming tập trung giúp tooling, catalog, ACL, và onboarding service mới.
- **Centralized schema registry governance:** ai được phép tạo major version? compatibility check chạy ở CI ở đâu? Registry là **public utility** của tổ chức.
- **Build-vs-manage broker:** self-host Kafka (kiểm soát, rẻ tiền, cần team SRE mạnh) vs Confluent/MSK/EventBridge (managed, đắt hơn, ít on-call). Đây là quyết định **ops cost vs lock-in** — Principal cân bằng cả hai với chi phí cơ hội của team.
- **Compliance:** retention policy (event giữ bao lâu — GDPR yêu cầu xóa?), PII trong payload (encrypt hoặc reference thay vì embed), audit trail (event log chính là audit log — lợi thế lớn nếu quản trị đúng).
- **Trade-off tổ chức:** event-driven không có "caller", dễ thành **event chaos** — không ai biết ai subscribe gì. Cần: event catalog, ownership rõ (mỗi topic 1 team owner), contract review.
- **Migration path sync→event:** strangler pattern — chuyển từng luồng (notification trước, payment sau), giữ song song 2 đường trong thời gian observe, không big-bang.
- **Khi nào event-driven overkill:** luồng nội bộ 2-3 service, không fan-out, team < 5 người, chưa có on-call cho broker — **modular monolith** với domain events in-process là lựa chọn chính đáng, và microservices-evolvable sau.

### Case study đa-team: Chuẩn hóa event infrastructure tại LogiTrack

**Scenario:** LogiTrack — logistics SaaS Series C, 120 kỹ sư, 5 team. Sau 4 năm phát triển, mỗi team tự xây event flow riêng: Tracking dùng Kafka self-host, Warehouse dùng RabbitMQ, Last-mile dùng SNS/SQS (AWS), Analytics dùng self-host Kafka (cluster riêng), Finance dùng Redis Streams cho audit. Incident quý vừa rồi: **4 lần mất tracking event** khi Warehouse publish nhưng Tracking không nhận (schema mismatch), **2 lần settlement tính sai** do event ordering bị đảo trên Kafka vì partition key sai. VP Engineering đặt câu hỏi cho Principal: *"Chuẩn hóa event platform hay để mỗi team tự chạy?"* — câu hỏi thuộc về Principal vì ràng buộc ít nhất 4 team với deadline, budget và risk tolerance khác nhau.

**Các team liên quan:**

| Team | Quy mô | Broker hiện tại | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|---|
| **Tracking** | 14 eng | Kafka self-host | Ordering guarantee, throughput 50k evt/s | "Kafka là đủ, đừng đụng" |
| **Warehouse** | 9 eng | RabbitMQ | Simple queue, low latency | "RabbitMQ ổn, không biết Kafka" |
| **Last-mile** | 11 eng | SNS/SQS (AWS) | Push notification, at-least-once | "AWS managed, đừng bắt self-host" |
| **Analytics** | 7 eng | Kafka self-host (cluster riêng) | Replay 90 ngày, retention dài | "Cần control retention, cloud không đủ" |
| **Finance** | — | — | Chi phí, audit trail | "Không approve chi phí mới nếu không chứng minh ROI" |

**4 deadlock cụ thể:**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Broker nào? | Tracking: Kafka everywhere | Last-mile: AWS managed | Khác cost center: Tracking trả opex self-host, Last-mile charge về AWS bill |
| Schema ownership | Tracking: "schema của tôi, tôi quyết" | Analytics: "tôi là consumer, tôi cần vote" | Chưa có contract review process |
| Retention | Analytics: 90 ngày | Platform: 7 ngày (tiết kiệm disk) | Analytics dùng cluster riêng nên không thấy cost |
| Timeline | Tracking: migrate Warehouse ngay (incident quá nhiều) | Warehouse: "cho tôi 2 quý học Kafka" | Urgency khác nhau: Tracking chịu pain, Warehouse chưa |

**6 bước Principal resolve:**

1. **Classify:** one-way door + multi-team + có incident đang xảy ra → RFC bắt buộc, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn broker nào"* thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Event taxonomy + schema governance** — reversible, chốt 2 tuần.
   - (b) **Migration path** — one-way door, plan theo quarter, team nào chịu pain trước đi trước.
   - (c) **Managed vs self-host** — quyết định tài chính, cần TCO 3 năm.
   
   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Warehouse phải học Kafka, Analytics mất cluster riêng) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Ops burden 25% · TCO 3 năm 25% · Reliability/ordering 25% · Team velocity 15% · Exit cost 10%.
5. **Chấm điểm + TCO** (bảng dưới) — thay thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Standard mới: **Kafka protocol trên Confluent Cloud** (managed) — Tracking giữ ordering, Platform giảm ops.
   - Migration: Warehouse migrate Q1 (có 2 tuần training); Analytics giữ cluster riêng nhưng expose qua Kafka Connect; Last-mile giữ SQS có ADR ghi rõ "không migrate, đây là quyết định".
   - Revisit date: 6 tháng. Kill criteria: chi phí > $14K/tháng HOẶC incident ordering > 1/quý → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | Kafka self-host unified | Confluent Cloud (chọn) | Status quo 4 stack |
|---|---|---|---|---|
| Ops burden | 25% | 2/5 | 5/5 | 1/5 |
| TCO 3 năm | 25% | 3/5 | 4/5 | 1/5 |
| Reliability / ordering | 25% | 4/5 | 5/5 | 2/5 |
| Team velocity | 15% | 3/5 | 4/5 | 2/5 |
| Exit cost | 10% | 4/5 | 3/5 | 5/5 |
| **Weighted total** | **100%** | **3.05** | **4.45** | **1.80** |

```mermaid
flowchart TD
    A["Phát hiện: 4 team cần<br/>event infrastructure"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>RFC 1 trang"]
    C --> D["Consultation:<br/>affected teams +<br/>team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR-027 Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure 4 metrics<br/>→ Revisit hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau):**

- 4 messaging stack → **2** (Confluent Cloud + SQS — giữ có chủ đích, có ADR ghi lý do).
- Platform team chi cho messaging ops: **0.6 FTE → 0.15 FTE (−75%)**.
- Incident schema mismatch: **4/quý → 0/quý**.
- Chi phí thực tế $9.2K/tháng — trong dự toán; **tránh hiring 1 SRE = tiết kiệm $165K/năm** fully-loaded.
- Schema change lead time: **14 ngày → 3 ngày** (nhờ contract review process).

### Phân tích tài chính: TCO 3 năm + Sensitivity

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**TCO 3 năm** (giả định: SRE fully-loaded $165K/năm, eng-month $15K, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Kafka self-host unified | B: Confluent Cloud (chọn) | C: Status quo 4 stack |
|---|---|---|---|
| Infra / license | $115,200 ($3.2K/tháng) | $324,000 ($9K/tháng) | $180,000 ($5K/tháng trung bình) |
| Nhân sự vận hành | $495,000 (1.0 FTE SRE) | $99,000 (0.2 FTE) | $330,000 (0.5 FTE × 2 cluster + RabbitMQ admin) |
| Migration / training | $30,000 | $120,000 (8 eng-months) | — |
| Incident cost (mất event, ordering) | $45,000 (ước giảm 70%) | $15,000 | $270,000 (6 incident/quý × 4 năm) |
| Chi phí ẩn *(ước lượng, confidence thấp)* | — | $40,000 (exit provision) | $480,000 (tooling trùng + mất velocity) |
| **TCO 3 năm** | **$685,200** | **$598,000** | **$1,260,000** |

**Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Self-host | B: Confluent | Winner đổi? |
|---|---|---|---|
| Base case | $685K | $598K | B (+$87K) |
| License +40% ($12.6K/tháng) | $685K | $734K | **A thắng** — break-even ~$10.8K/tháng |
| SRE cần 1.5 FTE thay vì 1.0 | $932K | $598K | B (+$334K) |
| Migration overrun ×2 (16 eng-months) | $685K | $718K | A (gần hòa) |
| License +40% **VÀ** migration ×2 | $685K | $854K | **A thắng rõ** — điểm break của quyết định |

**Break-even point:** B chỉ thắng khi license < **$10.8K/tháng** — cushion **+20%** so với $9K dự kiến. Kết luận đưa vào ADR: *"Phương án B robust với sai lệch đơn lẻ; chỉ thua khi CẢ hai biến số xấu cùng lúc — xác suất đó chấp nhận được, revisit date 6 tháng sẽ bắt."*

### Org governance metrics: đo gì để biết quyết định đang hoạt động

Sau khi chọn broker, Principal cần **metrics đo sức khỏe event platform** — không phải chỉ "broker chạy không", mà "tổ chức dùng event có hiệu quả không". 4 chỉ số đề xuất cho LogiTrack (và mọi org chạy event-driven):

| Metric | Cách đo | Ngưỡng khỏe | Ngưỡng báo động |
|---|---|---|---|
| **Schema change lead time** | Thời gian từ "producer propose field mới" đến "field có trong production schema registry" | < 3 ngày | > 10 ngày (consumer teams không review) |
| **Cross-team event incident rate** | Số incident/quý do schema mismatch, ordering, hoặc lost event giữa 2 team | < 1/quý | > 3/quý → cần xem lại governance |
| **Consumer lag p95** | 95th percentile consumer lag trên mọi consumer group | < 1000 messages | > 10,000 messages trong > 5 phút |
| **Event catalog coverage** | % topic có owner rõ ràng + schema documented trong catalog | > 95% | < 80% → "event chaos" đang hình thành |

4 chỉ số này **không cần tool mới** — lấy từ schema registry API, broker metrics, và catalog repo. Principal review chúng mỗi quý cùng với RFC status; bất kỳ chỉ số nào đỏ → nhảy thẳng vào mục "revisit ADR".

### Template: RFC 1 trang cho event schema change đa-team

Mọi schema change có blast radius >1 team phải đi qua RFC này. Template cụ thể — mỗi mục có chỗ điền, reviewer biết chính xác đang thiếu gì:

```markdown
# RFC: [Event schema change] — [Topic name]
**Author**: [Tên] · **Status**: Draft / In-review / Approved
**Date**: YYYY-MM-DD · **Review deadline**: YYYY-MM-DD (5 ngày)
**Affected teams**: [Producer team, Consumer team A, Consumer team B]
**Blast radius**: [1–5]

## 1. Change description (3 dòng)
Field nào thêm/bớt/đổi? Schema version cũ → mới?
Ví dụ: "Thêm field `warehouseId: string` vào `order.created.v3` (hiện tại v2)."

## 2. Compatibility mode
[ ] BACKWARD (consumer cũ đọc được schema mới — deploy consumer TRƯỚC)
[ ] FORWARD (producer cũ vẫn chạy với schema mới — deploy producer TRƯỚC)
[ ] FULL (cả hai)
[ ] BREAKING (major version, cần coordination)

## 3. Affected consumers (liệt kê TÊN)
| Consumer team | Current schema version | Cần thay đổi gì? | Deadline |
|---|---|---|---|
| Analytics | v2 | Ignore field mới, OK | — |
| Settlement | v2 | Phải đọc warehouseId | 2 tuần sau deploy |

## 4. Rollout plan
- Tuần 1: deploy consumer update (đọc field mới nhưng không dùng)
- Tuần 2: deploy producer gửi field mới
- Tuần 3: consumer bắt đầu dùng field mới
- Tuần 4: remove old schema version (nếu BREAKING)

## 5. Rollback
Nếu producer mới gây lỗi consumer cũ: revert producer về v2 trong < 15 phút.
Consumer mới vẫn chạy được với v2 (BACKWARD guarantee).

## 6. Decision log (điền SAU khi approve)
- Quyết định: [approve/reject]
- Lý do: [1 dòng]
- Ngày: YYYY-MM-DD
```

> **Bài học Principal từ case LogiTrack:** Principal không thắng bằng quyền lực ("tôi quyết broker nào") mà bằng **artifact**: RFC 1 trang buộc mọi team định lượng, TCO buộc trade-off thành số, 4 metrics buộc org phải đo thay vì "cảm giác broker ổn". Khi 4 team cãi nhau, câu "hãy nhìn TCO và 4 metrics" chấm dứt tranh luận nhanh hơn mọi cuộc họp alignment. Artifact thay thế authority — đây là cách Principal scale ảnh hưởng mà không thành bottleneck.

---

## PART 12 – Knowledge Assessment

> **Lưu ý: phần này KHÔNG có đáp án.** Tự trả lời rồi mới đối chiếu với PART 4–9.

### A. Câu hỏi hiểu biết (5)

1. Phân biệt **point-to-point (queue)** và **pub/sub (topic)** — mỗi mô hình phù hợp với ví dụ nghiệp vụ nào? Nếu muốn 1 message đến tay đúng 1 consumer trong nhóm nhưng 3 nhóm khác nhau cùng nhận, bố trí thế nào?
2. **Dual-write problem** vì sao không giải quyết được bằng try-catch "publish fail thì rollback DB"? Mô tả chính xác khoảng trống (window) giữa 2 bước ghi.
3. At-least-once yêu cầu gì ở consumer để tránh xử lý trùng? Idempotency key nên lấy từ đâu, vì sao **không nên** lấy timestamp?
4. **Poison pill** là gì? Vì sao 1 message lỗi có thể block cả partition hàng nghìn message sau nó, và DLQ giải quyết điều đó như thế nào?
5. Event-driven và request-response khác nhau thế nào về **consistency model**? "Đơn hàng đã tạo nhưng inventory chưa reserve" — hiện tượng này hợp lệ trong mô hình nào, là bug trong mô hình nào?

### B. Phân tích tình huống (3)

1. **Double charge:** `OrderCreated` bị Payment xử lý 2 lần sau một đợt rebalance → khách bị charge 2 lần. Lỗ hổng nằm ở layer nào (producer / broker / consumer)? Đề xuất fix **từng lớp** (producer key, broker dedup, consumer idempotency) và lớp nào là defense-in-depth cuối cùng?
2. **Consumer lag:** `payment-group` lag +10.000 messages trong 5 phút, DLQ **rỗng**. Liệt kê 3 nguyên nhân có thể nhất và **bước kiểm chứng** để phân biệt từng nguyên nhân (chỉ dùng metrics/log có sẵn: lag, offset rate, CPU, exception log).
3. **Sync REST cho inventory check ở 10k rpm:** hệ quả cụ thể (latency, error rate, scaling cost)? Thiết kế lại bằng event **không phá API hiện hữu** — đề xuất cơ chế (ví dụ: sync check nhanh từ cache local + async reconcile qua event) và giải thích tại sao không chuyển 100% sang async được.

### C. Thiết kế hệ thống (2)

1. **Thiết kế luồng đặt hàng e-commerce** dùng event-driven + outbox + saga cho thanh toán/đặt kho. Trả lời: những event nào cần thiết (đặt tên theo taxonomy), partition key cho từng topic, guarantee nào được chọn (at-least-once + idempotency?), và **compensation cụ thể** khi Payment fail sau khi Inventory đã reserve thành công thành công (kịch bản "đặt kho rồi không trả được tiền").
2. **Hệ thống ingest 100k events/giây** từ 20 service vào analytics pipeline. Thiết kế: topology broker (cluster sizing, partition strategy), schema registry với compatibility policy, monitoring (lag, throughput, DLQ), và **ước tính chi phí vận hành** (managed vs self-host — yếu tố nào quyết định).

### D. Bài tổng hợp (1)

4. **Viết ADR 1 trang:** "Có nên chuyển notification hiện tại (gọi thẳng từ Order Service) sang event-driven không?" — gồm **Context** (hiện trạng, pain points), **Decision** (nên/không nên, phương án thay thế đã cân nhắc), **Consequences** (tích cực, tiêu cực, rủi ro), và **tiêu chí đo để revoke quyết định** (nếu 3 tháng nữa lag notification p95 > X hay chi phí broker > Y thì xem lại).

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | **Event vs Message?** | Message là đơn vị truyền tải (có thể nhắm đích cụ thể — queue). Event là sự kiện **đã xảy ra** (facts, immutable, thường nhiều subscriber qua topic). |
| 2 | **Vì sao dual-write không giải bằng try-catch rollback?** | Không có distributed transaction tự động giữa DB và broker — khoảng trống failure giữa 2 bước ghi vẫn tồn tại (crash, timeout, network partition giữa commit và publish). |
| 3 | **Idempotency key lấy từ đâu?** | Business identity: `orderId + eventType`, hoặc `eventId` do producer sinh (UUID). **Không dùng timestamp** — timestamp dễ trùng trên nhiều producer và không gắn với business fact. |
| 4 | **Kafka giữ message theo gì?** | Cả **time-based retention** (`retention.ms`) và **size** (`retention.bytes`). **Log compaction** giữ bản mới nhất theo key — chọn retention để replay lịch sử, compaction để làm state store. |
| 5 | **Vì sao exactly-once ở broker không đủ cho exactly-once business effect?** | Consumer side (ghi DB, gọi PSP) phải idempotent, hoặc transaction consume-transform-produce (offset commit chung với business write). Broker chỉ thấy "đã đọc", không thấy "đã charge". |
| 6 | **Choreography vs Orchestration — khi nào chọn?** | Choreography: luồng đơn giản ít service, decouple cao, chấp nhận khó trace. Orchestration: cần central visibility, compensation phức tạp, luồng nhiều step dài, nhiều team cùng tham gia. |
| 7 | **Consumer group để làm gì?** | Nhiều nhóm consumer **độc lập** cùng đọc 1 topic — mỗi nhóm có offset riêng. 1 topic phục vụ nhiều view xử lý khác nhau (fulfillment, analytics, search-index) mà không can thiệp nhau. |
| 8 | **Dấu hiệu poison pill?** | Cùng message retry tăng đều, **offset không advance**, DLQ depth tăng, exception lặp cùng stack trace. Khác slow consumer (offset vẫn advance, lag tăng đều). |
| 9 | **Khi nào KHÔNG dùng event-driven?** | Client cần kết quả đồng bộ ngay (checkout response), cần strong consistency ngay, hệ thống quá nhỏ (ops cost broker không xứng), hoặc luồng không có fan-out — modular monolith / sync đơn giản vẫn đúng. |

---

## PART 14 – Summary & Completion Criteria

### Core concepts đã đi qua

- **Decoupling theo thời gian** (không chờ) và **không gian** (chỉ biết topic, không biết địa chỉ service).
- **Pub/sub vs queue** — fan-out vs competing consumers; consumer group cho nhiều view độc lập.
- **Message envelope** — id, type, source, correlationId, payload; serialization và schema evolution.
- **Idempotency** — defense-in-depth cuối cùng của consumer.
- **At-least-once + idempotent consumer = exactly-once effect** (công thức cốt lõi của bài).
- **Transactional Outbox** — chống dual-write bằng cách ghi event cùng transaction với business data.
- **DLQ + retry backoff** — tách poison pill khỏi luồng chính.
- **Saga** — choreography vs orchestration cho eventual consistency xuyên services.
- **Eventual consistency** là cái giá phải trả cho decoupling — không phải bug.

### Takeaways

1. **Event mua decouple nhưng trả bằng eventual consistency + ops complexity** — là trade-off có chủ đích, không mặc định "hiện đại hơn".
2. **Consumer tự chịu idempotency** — broker không cứu bạn khỏi duplicate; crash trước ACK luôn có thể xảy ra.
3. **Schema của event là API liên-team** — cần versioning, compatibility mode, contract review như REST API.
4. **Outbox chống dual-write** — không bao giờ commit DB rồi "hy vọng" publish thành công.
5. **Chọn event-driven sau khi đặt câu hỏi:** consistency cần mức nào? Ai vận hành broker? Chi phí bao nhiêu? Nếu câu trả lời là "strong consistency ngay" hoặc "chưa có on-call" → đừng vội.

### Checklist tự đánh giá

- [ ] Trả lời được 10 câu **What / Why / Problem / How / Internals / Trade-offs / Failure / Verification / Application / Architecture** về event-driven communication.
- [ ] Chạy được **3 lab** (broker + idempotent consumer + outbox), mỗi lab pass acceptance criteria.
- [ ] Vẽ được **4 Mermaid** (sync vs async, consumer group, outbox+CDC, saga) từ trí nhớ.
- [ ] Giải thích **dual-write problem** với ví dụ code trước/sau (try-catch vs outbox).
- [ ] Chỉ ra **3 lỗi production** (duplicate, poison pill, lag) + cách phát hiện bằng metric + cách xử lý.
- [ ] Viết được **ADR** khi nào nên / không nên chuyển sang event-driven, kèm tiêu chí revoke.

### Navigation

- **Bài trước:** [Lesson 31 — Service Discovery and API Gateway](stage-05/lesson_31.html) — edge routing cho sync traffic.
- **Bài sau:** [Lesson 33 — Authentication: OAuth 2.0, JWT, OIDC](stage-05/lesson_33.html) — bảo mật HTTP request và signed events.

---

### References (nguồn chính thức)

- Chris Richardson, *Microservices Patterns* — Transactional Outbox (ch. 5), Saga (ch. 6), Event-driven microservices.
- Martin Fowler — [Event-driven architectures](https://martinfowler.com/articles/201701-event-driven.html), [Transaction Log Tapping / Outbox](https://martinfowler.com/bliki/TransactionalOutbox.html), [What do you mean by "Event-Driven"?](https://martinfowler.com/articles/201701-event-driven.html).
- Apache Kafka Documentation — [Consumer Groups and Topics](https://kafka.apache.org/documentation/#consumerconfigs), [idempotent producer](https://kafka.apache.org/documentation/#producerconfigs_enable.idempotence), retention & log compaction configs.
- RabbitMQ Docs — [Dead Letter Exchanges](https://www.rabbitmq.com/dlx.html), [consumer prefetch/QoS](https://www.rabbitmq.com/consumer-prefetch.html).
- Google SRE Book — [Chapter 6: Handling Overload / backpressure](https://sre.google/sre-book/handling-overload/).
- Debezium Documentation — [Transactional Outbox pattern](https://debezium.io/documentation/recipes/postgresql/transactional-outbox.html).

---

*Bài viết là nội dung giáo dục; các con số latency/throughput trong ví dụ là minh họa, không phải benchmark.*
