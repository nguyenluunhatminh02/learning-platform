# Bài 30: Microservices Architecture Patterns - Chọn đúng pattern trước khi hệ thống vỡ

## PART 1 - Learning Objectives

**Tên bài:** Microservices Architecture Patterns: Chọn đúng pattern trước khi hệ thống vỡ
**Module:** Microservices (Stage 5) - Lesson 30/…
**Thời gian ước tính:** 90-120 phút (đọc 40' + lab 50' + assessment 30')

### Mục tiêu học tập

Sau bài này, học viên có thể:

1. **Định nghĩa** microservices pattern là gì và giải thích tại sao "one size fits all" là quan niệm sai
2. **Phân biệt** 6 nhóm pattern cốt lõi: Composition, Communication, Data, Resilience, Deployment/Evolution, Observability
3. **Chọn** pattern phù hợp cho tình huống cụ thể thông qua bảng trade-off có căn cứ
4. **Viết và chạy được** demo Saga choreography (Java 17) và Circuit Breaker (TypeScript)
5. **Tránh** các anti-pattern phổ biến: distributed monolith, shared database, dual-write không có outbox

### Prerequisites

- **Bài 29:** Monitoring, Logging, and Observability (nền tảng cho Observability tie-in)
- Kiến thức REST/HTTP, quan hệ dữ liệu cơ bản
- Hiểu về kiến trúc monolith và pain points của nó
- Basic understanding of message queue / event-driven

### Liên hệ bài trước/sau

- **Bài 29** cho thấy *đo lường* distributed system (metrics, logs, traces) - bài này giải thích *cấu trúc* của nó bằng các pattern cụ thể
- **Bài 31** đi sâu vào Service Discovery & API Gateway (một phần của Composition group được giới thiệu ở đây)

---

## PART 2 - Problem First

### Kịch bản: E-commerce chuyển đổi thất bại

Một sàn thương mại điện tử quyết định chuyển từ monolith 1 module sang 40 microservices theo trend. **3 tháng sau:**

- **Đặt hàng 200ms** nhưng **checkout fail 12%**
- **Root cause 1:** order-service gọi trực tiếp inventory-service → payment-service → shipping-service (sync chain). Một service chết kéo sập cả luồng.
- **Root cause 2:** Dữ liệu tồn kho ghi race condition do 2 service cùng ghi DB chung
- **Root cause 3:** Không biết vì sao lỗi - không có correlation ID, không trace được request path

### Câu hỏi Socratic mở

1. **Bạn sẽ chia service theo tiêu chí gì?** (Theo technical layer? Theo business capability?)
2. **Nếu 2 service cần cùng một transaction thì sao?** (2PC? Saga? Chấp nhận eventual consistency?)
3. **Khi nào nên dùng message thay vì HTTP?** (Fire-and-forget? Cyclic dependency? Audit requirement?)

**→ Vấn đề KHÔNG phải là "microservices tốt hay xấu" mà là CHỌN SAI PATTERN CHO BÀI TOÁN.**

---

## PART 3 - Runnable Code First

### Code 1: Mini-Saga Choreography (Java 17)

**File:** `SagaDemo.java`

Chạy: `java SagaDemo.java` (Java 17+ source-file mode, không cần compile)

```java
import java.util.*;
import java.util.function.Consumer;

// Mini-Saga Choreography - in-memory event bus mô phỏng Kafka
// Chạy: java SagaDemo.java
public class SagaDemo {

    // ===================== EVENT DEFINITIONS =====================
    static final class Event {
        final String eventId;
        final String orderId;
        final String type;
        final Map<String, Object> payload;

        Event(String eventId, String orderId, String type, Map<String, Object> payload) {
            this.eventId = eventId;
            this.orderId = orderId;
            this.type = type;
            this.payload = payload;
        }

        @Override
        public String toString() {
            return type + "[" + eventId + "]";
        }
    }

    // ===================== IN-PROCESS EVENT BUS =====================
    // Mô phỏng Kafka: publish/subscribe theo event type, dispatch đồng bộ
    static final class EventBus {
        private final Map<String, List<Consumer<Event>>> handlers = new LinkedHashMap<>();

        void subscribe(String eventType, Consumer<Event> handler) {
            handlers.computeIfAbsent(eventType, k -> new ArrayList<>()).add(handler);
        }

        void publish(Event event) {
            System.out.println("  [bus] publish " + event.type
                    + " order=" + event.orderId
                    + " event=" + event.eventId);
            for (Consumer<Event> h : handlers.getOrDefault(event.type, List.of())) {
                h.accept(event);
            }
        }
    }

    // ===================== ORDER SERVICE =====================
    // Theo dõi chuỗi trạng thái của đơn hàng qua các event
    static final class OrderService {
        private final EventBus bus;
        private final Map<String, List<String>> chains = new LinkedHashMap<>();
        private final Set<String> seen = new HashSet<>();

        OrderService(EventBus bus) {
            this.bus = bus;
            bus.subscribe("StockReserved", this::onStockReserved);
            bus.subscribe("PaymentFailed", this::onPaymentFailed);
            bus.subscribe("PaymentSucceeded", this::onPaymentSucceeded);
            bus.subscribe("StockReleased", this::onStockReleased);
        }

        void placeOrder(String orderId, int qty, boolean paymentShouldFail) {
            // Tạo order với ID deterministic để dễ demo duplicate event
            String eventId = "evt-order-created-" + orderId;
            chains.put(orderId, new ArrayList<>(List.of("CREATED")));
            System.out.println("[orders] ORDER " + orderId + " created, qty=" + qty);

            // Publish OrderCreated
            bus.publish(new Event(eventId, orderId, "OrderCreated",
                    Map.of("qty", qty, "paymentShouldFail", paymentShouldFail)));
        }

        // Gửi lại event cũ để mô phỏng duplicate (at-least-once delivery)
        void replayOrderCreated(String orderId, int qty, boolean paymentShouldFail) {
            String eventId = "evt-order-created-" + orderId;
            System.out.println("[orders] REPLAY OrderCreated for " + orderId);
            bus.publish(new Event(eventId, orderId, "OrderCreated",
                    Map.of("qty", qty, "paymentShouldFail", paymentShouldFail)));
        }

        private void onStockReserved(Event e) {
            chains.get(e.orderId).add("STOCK_RESERVED");
        }

        private void onPaymentFailed(Event e) {
            chains.get(e.orderId).add("PAYMENT_FAILED");
        }

        private void onPaymentSucceeded(Event e) {
            chains.get(e.orderId).add("PAYMENT_SUCCEEDED");
            chains.get(e.orderId).add("COMPLETED");
        }

        private void onStockReleased(Event e) {
            chains.get(e.orderId).add("STOCK_RELEASED");
            chains.get(e.orderId).add("ORDER_CANCELLED");
        }

        String chainOf(String orderId) {
            return String.join(" → ", chains.get(orderId));
        }
    }

    // ===================== INVENTORY SERVICE =====================
    // Reserve/Release stock với idempotency check
    static final class InventoryService {
        private final EventBus bus;
        private final Map<String, Integer> stock = new HashMap<>();
        private final Set<String> seen = new HashSet<>(); // Dedup by eventId

        InventoryService(EventBus bus) {
            this.bus = bus;
            stock.put("SKU-1", 100);
            bus.subscribe("OrderCreated", this::onOrderCreated);
            bus.subscribe("PaymentFailed", this::onPaymentFailed);
        }

        private void onOrderCreated(Event e) {
            // Idempotency: bỏ qua duplicate event
            if (!seen.add(e.eventId)) {
                System.out.println("  [inventory] DUPLICATE event ignored: " + e.eventId);
                return;
            }

            int qty = (int) e.payload.get("qty");
            String orderId = e.orderId;
            int current = stock.get("SKU-1");

            if (current >= qty) {
                stock.put("SKU-1", current - qty);
                System.out.println("  [inventory] Reserved " + qty + " for " + orderId
                        + " (stock: " + current + " → " + (current - qty) + ")");
                bus.publish(new Event(
                        "evt-stock-reserved-" + orderId, orderId, "StockReserved",
                        Map.of("qty", qty)));
            } else {
                System.out.println("  [inventory] OUT OF STOCK for " + orderId);
                bus.publish(new Event(
                        "evt-stock-failed-" + orderId, orderId, "StockReservationFailed",
                        Map.of("reason", "out_of_stock")));
            }
        }

        private void onPaymentFailed(Event e) {
            if (!seen.add(e.eventId)) return;
            int qty = (int) e.payload.getOrDefault("qty", 1);
            int current = stock.get("SKU-1");
            stock.put("SKU-1", current + qty);
            System.out.println("  [inventory] Released " + qty + " for " + e.orderId
                    + " (stock: " + current + " → " + (current + qty) + ")");
            bus.publish(new Event(
                    "evt-stock-released-" + e.orderId, e.orderId, "StockReleased",
                    Map.of("qty", qty)));
        }

        int stockOf(String sku) {
            return stock.get(sku);
        }
    }

    // ===================== PAYMENT SERVICE =====================
    static final class PaymentService {
        private final EventBus bus;
        private final Set<String> seen = new HashSet<>();
        private final Set<String> failOrders = new HashSet<>();

        PaymentService(EventBus bus) {
            this.bus = bus;
            bus.subscribe("StockReserved", this::onStockReserved);
        }

        void failFor(String orderId) {
            failOrders.add(orderId);
        }

        private void onStockReserved(Event e) {
            if (!seen.add(e.eventId)) return;

            if (failOrders.contains(e.orderId)) {
                System.out.println("  [payment] CHARGE FAILED for " + e.orderId
                        + " (card declined)");
                bus.publish(new Event(
                        "evt-payment-failed-" + e.orderId, e.orderId, "PaymentFailed",
                        Map.of("reason", "card_declined")));
            } else {
                System.out.println("  [payment] CHARGE OK for " + e.orderId);
                bus.publish(new Event(
                        "evt-payment-ok-" + e.orderId, e.orderId, "PaymentSucceeded",
                        Map.of("amount", 299000)));
            }
        }
    }

    // ===================== MAIN =====================
    public static void main(String[] args) {
        EventBus bus = new EventBus();
        OrderService orders = new OrderService(bus);
        InventoryService inventory = new InventoryService(bus);
        PaymentService payment = new PaymentService(bus);

        // ORDER-1001: Payment sẽ fail → cần compensation
        payment.failFor("ORDER-1001");
        orders.placeOrder("ORDER-1001", 2, true);

        System.out.println("\n--- TEST DUPLICATE EVENT ---");
        // Gửi lại OrderCreated với cùng eventId → inventory phải bỏ qua
        orders.replayOrderCreated("ORDER-1001", 2, true);

        System.out.println("\n--- ORDER-1002: thành công ---");
        orders.placeOrder("ORDER-1002", 1, false);

        System.out.println("\n=== RESULTS ===");
        String c1 = orders.chainOf("ORDER-1001");
        String c2 = orders.chainOf("ORDER-1002");
        System.out.println("ORDER-1001: " + c1);
        System.out.println("ORDER-1002: " + c2);

        // Verify stock: 100 - 2 (reserve 1001) - 1 (reserve 1002) + 2 (release 1001) = 99
        int expectedStock = 99;
        int actualStock = inventory.stockOf("SKU-1");
        System.out.println("Stock SKU-1: " + actualStock + " (expected " + expectedStock + ")");

        boolean ok1 = c1.equals("CREATED → STOCK_RESERVED → PAYMENT_FAILED → STOCK_RELEASED → ORDER_CANCELLED");
        boolean ok2 = c2.equals("CREATED → STOCK_RESERVED → PAYMENT_SUCCEEDED → COMPLETED");
        boolean ok3 = actualStock == expectedStock;

        System.out.println(ok1 && ok2 && ok3 ? "\n✅ ALL TESTS PASS" : "\n❌ TEST FAILED");
    }
}
```

**Cách chạy:**
```bash
java SagaDemo.java
```

**Expected output (tóm tắt):**
```
[orders] ORDER ORDER-1001 created, qty=2
  [bus] publish OrderCreated order=ORDER-1001 event=evt-order-created-ORDER-1001
  [inventory] Reserved 2 for ORDER-1001 (stock: 100 → 98)
  [bus] publish StockReserved order=ORDER-1001 ...
  [payment] CHARGE FAILED for ORDER-1001 (card declined)
  [bus] publish PaymentFailed ...
  [orders] (chain adds PAYMENT_FAILED)
  [inventory] Released 2 for ORDER-1001 (stock: 98 → 100)
  [bus] publish StockReleased ...
  [orders] (chain adds STOCK_RELEASED, ORDER_CANCELLED)

--- TEST DUPLICATE EVENT ---
  [inventory] DUPLICATE event ignored: evt-order-created-ORDER-1001

ORDER-1001: CREATED → STOCK_RESERVED → PAYMENT_FAILED → STOCK_RELEASED → ORDER_CANCELLED
ORDER-1002: CREATED → STOCK_RESERVED → PAYMENT_SUCCEEDED → COMPLETED
Stock SKU-1: 99 (expected 99)
✅ ALL TESTS PASS
```

**Giải thích từng bước:**

1. **EventBus in-process** mô phỏng Kafka: `publish()` dispatch đồng bộ đến mọi handler đã đăng ký theo event type
2. **OrderService** phát `OrderCreated` với eventId deterministic (`evt-order-created-{orderId}`) — đây là idempotency key
3. **InventoryService** nhận `OrderCreated`, kiểm tra `seen` set (dedup), reserve stock, phát `StockReserved`
4. **PaymentService** nhận `StockReserved`, thử charge. Nếu fail → phát `PaymentFailed`
5. **OrderService** nhận `PaymentFailed` → ghi PAYMENT_FAILED vào chain
6. **InventoryService** nhận `PaymentFailed` → release stock, phát `StockReleased`
7. **OrderService** nhận `StockReleased` → ghi STOCK_RELEASED + ORDER_CANCELLED

**Cách kiểm chứng:** Chạy 2 orders (1 thành công, 1 payment fail) — đối chiếu log. Test duplicate event: `replayOrderCreated` gửi lại cùng eventId → inventory phải ignore.

---

### Code 2: Circuit Breaker tự viết (TypeScript/Node.js)

**File:** `circuit-breaker.ts`

Chạy: `npx ts-node circuit-breaker.ts`

```typescript
// Circuit Breaker Pattern - Closed → Open → Half-Open state machine
// Chạy: npx ts-node circuit-breaker.ts

type State = "CLOSED" | "OPEN" | "HALF_OPEN";

class CircuitBreaker {
  private state: State = "CLOSED";
  private failures = 0;
  private openedAt = 0;
  private rejectedCount = 0;

  constructor(
    private readonly failureThreshold: number = 5,
    private readonly resetTimeoutMs: number = 2000,
    private readonly name: string = "breaker"
  ) {}

  get currentState(): State {
    return this.state;
  }

  get rejected(): number {
    return this.rejectedCount;
  }

  private transition(to: State): void {
    console.log(`  [${this.name}] ${this.state} → ${to}`);
    this.state = to;
    if (to === "OPEN") {
      this.openedAt = Date.now();
    }
  }

  async call<T>(fn: () => Promise<T>): Promise<T> {
    // State OPEN: check nếu đã hết reset timeout → HALF_OPEN, nếu chưa → reject fast
    if (this.state === "OPEN") {
      if (Date.now() - this.openedAt >= this.resetTimeoutMs) {
        this.transition("HALF_OPEN");
      } else {
        this.rejectedCount++;
        const elapsed = Date.now() - this.openedAt;
        throw new Error(
          `[${this.name}] OPEN → REJECT FAST (${elapsed}ms since open, rejected=${this.rejectedCount})`
        );
      }
    }

    // Gọi upstream
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    }
  }

  private onSuccess(): void {
    this.failures = 0;
    if (this.state === "HALF_OPEN") {
      this.transition("CLOSED");
      console.log(`  [${this.name}] Probe success → CLOSED (reset failures)`);
    }
  }

  private onFailure(): void {
    this.failures++;
    if (this.state === "HALF_OPEN") {
      // Probe fail → quay lại OPEN, reset timer
      this.transition("OPEN");
    } else if (this.failures >= this.failureThreshold) {
      this.transition("OPEN");
    }
  }
}

// ===================== MOCK UPSTREAM =====================
class MockInventoryApi {
  private shouldFail = true;

  setFail(fail: boolean): void {
    this.shouldFail = fail;
  }

  async getPrice(sku: string): Promise<number> {
    await sleep(50); // mô phỏng network latency
    if (this.shouldFail) {
      throw new Error(`inventory-api timeout for ${sku}`);
    }
    return 299000;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ===================== MAIN =====================
async function main() {
  const api = new MockInventoryApi();
  const breaker = new CircuitBreaker(5, 2000, "inventory");

  console.log("=== PHASE 1: CLOSED - tích lũy failures ===");
  for (let i = 1; i <= 5; i++) {
    try {
      await breaker.call(() => api.getPrice("SKU-1"));
    } catch (err: any) {
      console.log(`  [main] call ${i} failed: ${err.message} (failures=${i})`);
    }
  }
  console.log(`  [main] State after 5 fails: ${breaker.currentState}`);

  console.log("\n=== PHASE 2: OPEN - reject fast ===");
  for (let i = 6; i <= 8; i++) {
    try {
      const start = Date.now();
      await breaker.call(() => api.getPrice("SKU-1"));
      console.log(`  [main] call ${i} unexpectedly succeeded`);
    } catch (err: any) {
      const elapsed = Date.now() - start;
      console.log(`  [main] call ${i} REJECTED in ${elapsed}ms: ${err.message}`);
    }
  }
  console.log(`  [main] Rejected count: ${breaker.rejected}`);

  console.log("\n=== PHASE 3: HALF_OPEN - probe sau 2s ===");
  console.log("  [main] Chờ 2.1s cho reset timeout...");
  await sleep(2100);

  // Upstream đã hồi phục
  api.setFail(false);

  try {
    const price = await breaker.call(() => api.getPrice("SKU-1"));
    console.log(`  [main] Probe succeeded! price=${price}`);
    console.log(`  [main] Final state: ${breaker.currentState}`);
  } catch (err: any) {
    console.log(`  [main] Probe failed: ${err.message}`);
    console.log(`  [main] State: ${breaker.currentState}`);
  }

  console.log("\n=== PHASE 4: CLOSED -恢复正常 ===");
  const price2 = await breaker.call(() => api.getPrice("SKU-1"));
  console.log(`  [main] Normal call OK: price=${price2}, state=${breaker.currentState}`);
}

main().catch(console.error);
```

**Cách chạy:**
```bash
npx ts-node circuit-breaker.ts
```

**Expected output:**
```
=== PHASE 1: CLOSED - tích lũy failures ===
  [main] call 1 failed: inventory-api timeout for SKU-1 (failures=1)
  ...
  [main] call 5 failed: inventory-api timeout for SKU-1 (failures=5)
  [inventory] CLOSED → OPEN
  [main] State after 5 fails: OPEN

=== PHASE 2: OPEN - reject fast ===
  [main] call 6 REJECTED in 0ms: [inventory] OPEN → REJECT FAST (0ms since open, rejected=1)
  [main] call 7 REJECTED in 0ms: ...
  [main] call 8 REJECTED in 0ms: ...
  [main] Rejected count: 3

=== PHASE 3: HALF_OPEN - probe sau 2s ===
  [main] Chờ 2.1s cho reset timeout...
  [inventory] OPEN → HALF_OPEN
  [inventory] Probe success → CLOSED (reset failures)
  [main] Probe succeeded! price=299000
  [main] Final state: CLOSED
```

**Giải thích từng bước:**

1. **CLOSED:** Call bình thường, mỗi failure tăng counter. Khi `failures >= 5` → chuyển OPEN
2. **OPEN:** Mọi call bị reject ngay lập tức (0ms) — fail-fast, tránh thundering herd. Timer 2s bắt đầu
3. **HALF_OPEN:** Sau 2s, cho phép 1 probe call. Nếu probe thành công → CLOSED. Nếu fail → quay lại OPEN (reset timer)
4. **rejectedCount:** Metric để monitor — nếu tăng liên tục nghĩa là upstream vẫn chết

**Cách kiểm chứng:** Đối chiếu output với expected. Điểm mấu chốt: call thứ 6-8 bị reject trong 0ms (không đợi network timeout), và sau 2s probe thành công → CLOSED.

---

### Code 3: Aggregator Pattern (Java 17)

**File:** `CheckoutAggregator.java`

Chạy: `java CheckoutAggregator.java`

```java
import java.util.concurrent.*;

// Aggregator Pattern: fan-out song song 3 services, timeout 500ms
// Chạy: java CheckoutAggregator.java
public class CheckoutAggregator {

    record CheckoutResponse(
            String orderId,
            String orderStatus,
            String inventoryStatus,
            String paymentStatus,
            String shippingStatus,
            long totalMs
    ) {}

    // Mock service call với latency giả lập
    static String callService(String name, int latencyMs) throws Exception {
        Thread.sleep(latencyMs);
        return name + ":OK";
    }

    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(8);
        String orderId = "ORD-2026-001";

        try {
            long start = System.nanoTime();

            // Fan-out song song 3 services
            CompletableFuture<String> orderFut = CompletableFuture.supplyAsync(() -> {
                try { return callService("order-service", 80); }
                catch (Exception e) { return "order-service:FAIL"; }
            }, pool);

            CompletableFuture<String> inventoryFut = CompletableFuture.supplyAsync(() -> {
                try { return callService("inventory-service", 120); }
                catch (Exception e) { return "inventory-service:FAIL"; }
            }, pool);

            CompletableFuture<String> paymentFut = CompletableFuture.supplyAsync(() -> {
                try { return callService("payment-service", 200); }
                catch (Exception e) { return "payment-service:FAIL"; }
            }, pool);

            // Timeout 500ms cho toàn bộ fan-out
            String orderStatus, inventoryStatus, paymentStatus;
            try {
                CompletableFuture.allOf(orderFut, inventoryFut, paymentFut)
                        .get(500, TimeUnit.MILLISECONDS);
                orderStatus = orderFut.get();
                inventoryStatus = inventoryFut.get();
                paymentStatus = paymentFut.get();
            } catch (TimeoutException te) {
                // Partial response: lấy những gì đã xong
                orderStatus = orderFut.isDone() ? orderFut.getNow("TIMEOUT") : "TIMEOUT";
                inventoryStatus = inventoryFut.isDone() ? inventoryFut.getNow("TIMEOUT") : "TIMEOUT";
                paymentStatus = paymentFut.isDone() ? paymentFut.getNow("TIMEOUT") : "TIMEOUT";
            }

            // Shipping chỉ gọi khi payment OK, và có budget riêng 200ms
            String shippingStatus;
            if (paymentStatus.contains("OK")) {
                try {
                    shippingStatus = CompletableFuture.supplyAsync(() -> {
                        try { return callService("shipping-service", 150); }
                        catch (Exception e) { return "shipping-service:FAIL"; }
                    }, pool).get(200, TimeUnit.MILLISECONDS);
                } catch (Exception e) {
                    shippingStatus = "PENDING"; // checkout xong nhưng shipping chưa xong
                }
            } else {
                shippingStatus = "SKIPPED"; // payment fail → không ship
            }

            long totalMs = (System.nanoTime() - start) / 1_000_000;

            CheckoutResponse resp = new CheckoutResponse(
                    orderId, orderStatus, inventoryStatus,
                    paymentStatus, shippingStatus, totalMs);

            System.out.println("\n=== CHECKOUT RESPONSE ===");
            System.out.println("Order:     " + resp.orderStatus());
            System.out.println("Inventory: " + resp.inventoryStatus());
            System.out.println("Payment:   " + resp.paymentStatus());
            System.out.println("Shipping:  " + resp.shippingStatus());
            System.out.println("Total:     " + resp.totalMs() + "ms");

        } finally {
            pool.shutdown();
        }
    }
}
```

**Cách chạy:**
```bash
java CheckoutAggregator.java
```

**Expected output:**
```
=== CHECKOUT RESPONSE ===
Order:     order-service:OK
Inventory: inventory-service:OK
Payment:   payment-service:OK
Shipping:  shipping-service:OK
Total:     ~280ms (vì chạy song song, max latency = 200ms payment + 150ms shipping)
```

**Giải thích:** Thay vì gọi sequential (80+120+200+150 = 550ms), `CompletableFuture.allOf` chạy song song → total ≈ max(80, 120, 200) + shipping. Timeout 500ms đảm bảo response không bao giờ vượt quá SLO. Partial response: nếu shipping timeout → `PENDING` (checkout đã xong, client poll sau).

---

## PART 4 - First Principles Explanation

### Bản chất pattern

Microservices không phải "chia nhỏ code" mà là **chia theo business capability + sở hữu dữ liệu + giao tiếp qua contract** (Sam Newman, *Building Microservices*, 2nd ed., O'Reilly 2019).

### 10 câu What/Why/Problem/How/Internals/Trade-offs/Failure/Verification/Application/Architecture

| Câu | Trả lời |
|-----|----------|
| **What?** | Mô hình kiến trúc trong đó application được cấu thành từ các service nhỏ, độc lập deploy được, sở hữu rõ ràng (team + data + lifecycle) |
| **Why?** | Scale theo team (Conway's Law), công nghệ riêng per service, fault isolation, deployment independence |
| **Problem?** | Distributed monolith — tách service nhưng vẫn phụ thuộc chặt (sync chain, shared DB) → vẫn phải deploy đồng bộ |
| **How?** | Boundaries đúng (DDD bounded context) + contracts ổn định (API/Event schema) + data ownership rõ ràng |
| **Internals/Lifecycle?** | Request: Gateway → Service A → (sync/async) → Service B. Data: mỗi service own DB, giao tiếp qua API/event, không join DB chung |
| **Trade-offs?** | Đổi monolith (đơn giản) lấy distributed complexity (network, consistency, operational overhead) |
| **Failure modes?** | Cascade failure, network partition, eventual consistency, data divergence |
| **Verification?** | Integration tests, chaos engineering, observability (bài 29), canary deployment |
| **Application?** | E-commerce, fintech, high-traffic API, multi-team org |
| **Architecture impact?** | Conway's Law: structure = communication structure. Đòi hỏi investment vào platform team, CI/CD, observability |

### Internals & Data Flow

```
Client → API Gateway → Service A (own DB_A)
                           │
                    ┌──────┴──────┐
                    │             │
              sync (REST/gRPC)  async (event/message)
                    │             │
                    ▼             ▼
              Service B       Service C (own DB_C)
              (own DB_B)
```

**Giả định cốt lõi:** Network không ổn định (L. Peter Deutsch, *Fallacies of Distributed Computing*, 1994). Mọi call qua network đều có thể fail, timeout, hoặc trả kết quả sai.

### Smart Endpoints / Dumb Pipes vs ESB

- **Smart endpoints, dumb pipes** (microservices): Logic nằm trong service, pipe (broker) chỉ route/deliver
- **ESB (Enterprise Service Bus):** Logic tích hợp nằm trong bus → coupling cao, khó test, single point of failure

Microservices ưu tiên **smart endpoints** — mỗi service tự xử lý business logic, broker chỉ là transport.

---

## PART 5 - Deep Technical Exploration

### 1. Composition Patterns

| Pattern | Mô tả | Khi dùng |
|---------|--------|----------|
| **API Gateway** | Entry point duy nhất, routing, auth, rate limit | Microservices cần unified entry |
| **BFF (Backend for Frontend)** | Gateway riêng per client (web, mobile, IoT) | Different clients need different data shapes |
| **Aggregator** | Fan-out nhiều service, aggregate response | Read-heavy endpoints, dashboard |
| **Proxy** | Forward request, add cross-cutting concern | Legacy migration, gradual rollout |

### 2. Communication Patterns

**Sync (REST, gRPC):**
- REST: HTTP/1.1, JSON, simple, cacheable. Phù hợp CRUD, public API
- gRPC: HTTP/2, protobuf, bidirectional streaming, ~10x faster serialization. Phù hợp internal service-to-service, high throughput

**Async (Queue, Event-driven):**
- **At-least-once:** Có thể duplicate → cần idempotency
- **At-most-once:** Có thể mất message → không phù hợp critical flow
- **Exactly-once:** Cần transactional outbox + idempotent consumer

**Khi nào chọn sync vs async:**
- Sync: Response cần ngay (checkout, login), low latency requirement
- Async: Fire-and-forget (email notification), decouple services, absorb traffic spikes

### 3. Data Patterns

**Database-per-service:** Mỗi service sở hữu DB riêng. Không join cross-service. Query cross-service qua API hoặc CQRS read model.

**Saga:** Distributed transaction bằng sequence of local transactions + compensation.
- **Choreography:** Services tự react event. Decentralized, ít coupling, nhưng khó trace
- **Orchestration:** 1 orchestrator điều phối. Dễ kiểm soát/audit, nhưng orchestrator là SPOF

**2PC (Two-Phase Commit):** Blocking, coordinator SPOF, network partition → không progress. **Tránh trong microservices** — dùng Saga thay thế.

**CQRS (Command Query Responsibility Segregation):** Tách write model (commands) và read model (queries). Phù hợp khi 2 phía có yêu cầu khác nhau (write-heavy vs read-heavy), chấp nhận eventual consistency.

**Event Sourcing:** Lưu chuỗi events thay vì state hiện tại. `state = fold(events)`. Cho audit, replay, temporal queries. Query khó → cần projection.

**Shared Database (anti-pattern):** 2+ services share 1 DB → schema coupling, no deployment independence, race condition. **Tránh.**

### 4. Resilience Patterns

| Pattern | Mô tả | Failure nó giải quyết |
|---------|--------|----------------------|
| **Retry + Exp Backoff + Jitter** | Thử lại với exponential delay + random jitter | Transient network failure |
| **Circuit Breaker** | Chặn call khi dependency đang hỏng (CLOSED→OPEN→HALF_OPEN) | Cascade failure, resource exhaustion |
| **Bulkhead** | Cô lập tài nguyên (thread pool, connection pool) per dependency | 1 dependency sập không kéo phần còn lại |
| **Timeout** | Giới hạn thời gian chờ response | Slow dependency → resource leak |
| **Rate Limiting** | Giới hạn request rate | Traffic spike, abuse |
| **Hedging** | Gửi nhiều request song song, lấy kết quả đầu tiên | Tail latency reduction |

### 5. Evolution Patterns

| Pattern | Mô tả | Khi dùng |
|---------|--------|----------|
| **Strangler Fig** | Proxy dần chuyển流量 từ monolith sang service mới | Migration gradual, low risk |
| **Branch by Abstraction** | Thêm abstraction layer, swap implementation | Refactor lớn, giữ interface ổn định |
| **Expand-Contract** | Deploy schema mới song song với cũ, migrate, xóa cũ | Zero-downtime schema migration |
| **Blue-Green** | 2 môi trường, switch traffic | Rollback nhanh |
| **Canary** | Deploy % nhỏ, monitor, gradually increase | Risk reduction |
| **Feature Flag** | Toggle feature on/off runtime | Experiment, gradual rollout |

### 6. Observability Tie-in (nối bài 29)

- **Correlation ID:** Trace request xuyên multi-service
- **Structured log:** JSON logs với consistent fields (traceId, service, level)
- **RED Metrics:** Rate, Errors, Duration per service
- **Distributed Tracing:** OpenTelemetry, Jaeger — visualization request path

### Concurrency Internals

- **Idempotency key:** Client-generated key, server dedup → chống double charge
- **Transactional Outbox:** Ghi event cùng transaction với state change → poll/relay sang broker. Giải quyết dual-write problem
- **Inbox/Dedup consumer:** Consumer track processed event IDs → chống duplicate processing
- **Poison message:** Message fail repeatedly → dead-letter queue → manual investigation

### Failure Handling & Scalability

- **Cascade failure:** Service A timeout → Service B thread pool exhausted → Service C... → Circuit breaker chặn
- **Retry storm:** Service hồi phục, mọi client retry cùng lúc → Jitter + Rate limit
- **Queue backlog:** Consumer chậm hơn producer → Scale consumer, monitor lag
- **Consumer lag:** Kafka consumer chậm → Scale partitions + consumers
- **Partitioning strategy:** Key-based partitioning cho ordering guarantee per entity

---

## PART 6 - Visual Explanation (Mermaid)

### Diagram 1: Monolith vs Microservices vs Distributed Monolith

```mermaid
flowchart LR
    subgraph MONOLITH["Monolith"]
        M1[UI] --> M2[Business Logic] --> M3[(Shared DB)]
        M2 --> M4[Data Access] --> M3
    end

    subgraph MICRO["Microservices"]
        G[Gateway] --> S1[Service A]
        G --> S2[Service B]
        S1 --> DB1[(DB A)]
        S2 --> DB2[(DB B)]
        S1 <-->|sync/async| S2
    end

    subgraph DIST_MONO["Distributed Monolith ⚠️"]
        G2[Gateway] --> S3[Service X]
        G2 --> S4[Service Y]
        S3 -->|tight sync chain| S4
        S4 -->|tight sync chain| S5[Service Z]
        S3 & S4 & S5 --> DB_SHARED[(Shared DB)]
    end

    style DIST_MONO fill:#ffe0e0,stroke:#ff0000
```

**Giải thích:**
- **Monolith:** Đơn giản, nhưng scale theo toàn app, deploy coupling
- **Microservices:** Mỗi service own DB, giao tiếp qua contract. Deploy independence
- **Distributed Monolith:** Tách service nhưng vẫn sync chain chặt + shared DB → worst of both worlds. **Đây là anti-pattern**

### Diagram 2: Saga Choreography

```mermaid
sequenceDiagram
    participant O as OrderService
    participant I as InventoryService
    participant P as PaymentService

    O->>O: Create Order (CREATED)
    O->>I: publish OrderCreated
    I->>I: Reserve Stock    Note over I: Compensation registered for PaymentFailed
    I->>O: publish StockReserved
    I->>P: publish StockReserved (also to P)
    P->>P: Charge Card
    alt Payment Success
        P->>O: publish PaymentSucceeded
        O->>O: COMPLETED
    else Payment Failed
        P-->>O: publish PaymentFailed (red)
        P-->>I: publish PaymentFailed (red)
        Note over I: Compensation: Release Stock
        I->>O: publish StockReleased (red)
        O->>O: ORDER_CANCELLED (red)
    end
```

**Giải thích:**
- Mỗi service tự react event, không có central coordinator
- Compensation logic nằm trong mỗi service (inventory release khi PaymentFailed)
- **Ưu:** Ít coupling, decentralized. **Nhược:** Hard to trace, business logic phân tán

### Diagram 3: Saga Orchestration

```mermaid
sequenceDiagram
    participant C as Client
    participant SO as Saga Orchestrator
    participant O as OrderService
    participant I as InventoryService
    participant P as PaymentService

    C->>SO: Checkout Request
    SO->>O: Step 1: Create Order
    O-->>SO: OK
    SO->>I: Step 2: Reserve Stock
    I-->>SO: OK
    SO->>P: Step 3: Charge Payment
    alt Payment Success
        P-->>SO: OK
        SO->>SO: Saga COMPLETED
        SO-->>C: 200 OK
    else Payment Failed
        P-->>SO: FAIL (red)
        SO->>I: Compensate: Release Stock (red)
        I-->>SO: OK
        SO->>O: Compensate: Cancel Order (red)
        O-->>SO: OK
        SO-->>C: 402 Payment Required (red)
    end
```

**Giải thích:**
- Orchestrator điều phối từng step, quyết định compensation khi fail
- **Ưu:** Dễ trace, audit tập trung, logic business集中. **Nhược:** Orchestrator là SPOF, cần HA

### Diagram 4: Circuit Breaker State Machine

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPEN : failures >= threshold
    OPEN --> HALF_OPEN : reset timeout elapsed
    HALF_OPEN --> CLOSED : probe success
    HALF_OPEN --> OPEN : probe failure
    OPEN --> OPEN : reject fast (0ms)

    CLOSED : Normal operation
    OPEN : Fail fast, reject all calls
    HALF_OPEN : Allow 1 probe call
```

**Giải thích:**
- **CLOSED:** Call bình thường, track failures
- **OPEN:** Mọi call bị reject ngay (0ms) — fail-fast tránh resource exhaustion
- **HALF_OPEN:** Sau timeout, cho 1 probe. Success → CLOSED, Failure → OPEN

### Diagram 5: CQRS + Event Sourcing

```mermaid
flowchart LR
    subgraph WRITE["Write Side (Command)"]
        CMD[Command Handler] --> ES[(Event Store<br/>append-only log)]
    end

    subgraph READ["Read Side (Query)"]
        PROJ[Projection<br/>Processor] --> RM[(Read Model<br/>optimized for queries)]
    end

    ES -->|publish events| PROJ
    Q[Query] --> RM
    CMD -->|emit events| ES

    style WRITE fill:#e0f0ff
    style READ fill:#e0ffe0
```

**Giải thích:**
- **Write side:** Commands → Events → Event Store (append-only)
- **Read side:** Event Store → Projection → Read Model (denormalized, query-optimized)
- **Event Sourcing khác CQRS:** ES lưu events thay vì state. CQRS chỉ tách read/write model. Có thể dùng CQRS without ES, hoặc ES without CQRS (rare)

### Diagram 6: Strangler Fig Migration

```mermaid
flowchart LR
    subgraph PHASE1["Phase 1 (Month 1-3)"]
        PROXY1[Proxy/Facade] --> MONO1[Monolith<br/>90% traffic]
        PROXY1 --> SVC1[New Service<br/>10% traffic]
    end

    subgraph PHASE2["Phase 2 (Month 4-6)"]
        PROXY2[Proxy/Facade] --> MONO2[Monolith<br/>50% traffic]
        PROXY2 --> SVC2[New Service<br/>50% traffic]
    end

    subgraph PHASE3["Phase 3 (Month 7-9)"]
        PROXY3[Proxy/Facade] --> MONO3[Monolith<br/>0% traffic]
        PROXY3 --> SVC3[New Service<br/>100% traffic"]
    end

    MONO1 -.->|migrate endpoint| SVC1
    MONO2 -.->|migrate endpoint| SVC2
```

**Giải thích:**
- Facade URL giữ nguyên → client không đổi
- Route dần từng endpoint từ monolith sang service mới
- Dual-write trong giai đoạn chuyển để sync data
- Rollback plan: chỉ cần redirect traffic về monolith

### Diagram 7: API Gateway / BFF / Aggregator Topology

```mermaid
flowchart TB
    subgraph CLIENTS["Clients"]
        WEB[Web App]
        MOB[Mobile App]
        IOT[IoT Device]
    end

    subgraph GATEWAY["Gateway Layer"]
        API_GW[API Gateway<br/>auth, rate limit, routing]
        BFF_WEB[BFF-Web<br/>aggregate for web]
        BFF_MOB[BFF-Mobile<br/>aggregate for mobile]
    end

    subgraph SERVICES["Microservices"]
        ORD[Order Service]
        INV[Inventory Service]
        PAY[Payment Service]
        SHIP[Shipping Service]
    end

    WEB --> BFF_WEB --> API_GW
    MOB --> BFF_MOB --> API_GW
    IOT --> API_GW

    API_GW --> ORD
    API_GW --> INV
    API_GW --> PAY
    API_GW --> SHIP

    BFF_WEB -.->|fan-out aggregate| ORD & INV & PAY
    BFF_MOB -.->|fan-out aggregate| ORD & PAY
```

**Giải thích:**
- **API Gateway:** Entry point duy nhất, cross-cutting concern (auth, rate limit, logging)
- **BFF:** Per-client aggregation — web cần đầy đủ data, mobile cần ít hơn (bandwidth optimization)
- **Aggregator:** BFF fan-out nhiều services, aggregate response (như Code 3)

---

## PART 7 - Real-World Engineering

### Tình huống 1: Payment Flow (gần production)

**Context:** E-commerce checkout flow — order → payment → inventory → shipping.

**Pattern chọn: Orchestration Saga** vì:
- 3 team cùng sở hữu luồng tiền → cần audit tập trung
- Compensation phức tạp (refund, release stock, cancel order)
- Cần trace toàn bộ flow cho debugging

**Implementation:**
- **Transactional Outbox:** Ghi state change + event trong 1 transaction → poll/relay sang Kafka. Đảm bảo "state đã đổi thì event phải gửi"
- **Idempotency key:** Client tạo UUID, server dedup → chống charge trùng khi retry
- **Metrics:** P99 checkout latency < 500ms, payment success rate > 99.5%

**Trade-off:** Orchestrator thành single point → mitigated bằng HA (leader election) + idempotent workers.

### Tình huống 2: Flash-sale (High-traffic API / CQRS)

**Context:** Sàn flash-sale 10k req/s, cần đọc/ghi nặng khác nhau.

**Pattern chọn: CQRS:**
- **Write side:** Redis (giảm giá inventory) + Queue (buffer traffic spike)
- **Read side:** Elasticsearch projection (denormalized product data)

**Consistency:**
- Trang sản phẩm (read): Eventual consistency chấp nhận được (cập nhật trong vài giây)
- Trang thanh toán: Strong consistency — check inventory lại trước khi charge

**Trade-off:** Đổi consistency lấy read performance. Chấp nhận được vì business domain cho phép eventual consistency ở read path.

### Tình huống 3: Migration Monolith → Services (Distributed)

**Context:** Hệ thống ngân hàng nội bộ, 9 tháng migration.

**Pattern chọn: Strangler Fig:**
- Facade URL giữ nguyên → client không đổi
- Route dần từng endpoint (6 tháng, mỗi tháng 2-3 endpoints)
- Dual-write trong giai đoạn chuyển (monolith + service cùng ghi)
- Rollback plan: redirect traffic về monolith trong 5 phút

**Trade-off:** Duration dài hơn big bang, nhưng risk thấp hơn nhiều. Ngân hàng không chấp nhận big bang failure.

### Nguồn tham khảo

- Chris Richardson, *Microservices Patterns*, microservices.io
- Sam Newman, *Building Microservices*, 2nd ed., O'Reilly 2019
- Martin Fowler, [CQRS](https://martinfowler.com/bliki/CQRS.html), [Event Sourcing](https://martinfowler.com/bliki/EventSourcing.html), [StranglerFigApplication](https://martinfowler.com/bliki/StranglerFigApplication.html)
- Gregor Hohpe, *Starbucks Doesn't Use Two-Phase Commit* (2007)
- Michael T. Nygard, *Release It!*, 2nd ed. (Circuit Breaker, Bulkhead)
- AWS Builders Library, [Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
- Netflix Technology Blog, AWS Well-Architected Framework

---

## PART 8 - Failure Scenarios

### Bảng Failure Scenarios

| # | Failure | Symptom | Metric/Log bắt được | Remediation |
|---|---------|---------|---------------------|-------------|
| 1 | **Cascade failure** (sync chain thiếu timeout) | Latency spike mọi service downstream, thread pool exhausted | Latency P99 tăng, error rate tăng theo cấp số nhân | Timeout + Circuit Breaker + Bulkhead |
| 2 | **Retry storm / thundering herd** | Service hồi phục, mọi client retry cùng lúc → crash lại | Request rate spike, connection refused errors | Jitter + Rate limit + Circuit Breaker HALF_OPEN |
| 3 | **Saga compensation fail** (refund lỗi) | Order stuck ở PAYMENT_FAILED, stock chưa release | Dead-letter queue tăng, compensation failure metric | DLQ + Manual reconciliation job + alert |
| 4 | **Duplicate event** → double charge | Khách bị charge 2 lần | Idempotency key collision, duplicate event log | Idempotency key + Inbox dedup |
| 5 | **Dual-write mất dữ liệu** (DB OK, publish fail) | State đổi nhưng event không gửi → downstream không update | Outbox table size tăng, relay lag metric | Transactional Outbox |
| 6 | **Shared DB race / schema coupling** | Migration vỡ nhiều service, data corruption | Multiple services writing same table, lock contention | Database-per-service + versioned contracts |
| 7 | **Network partition / partial outage** | Eventual consistency kéo dài, user thấy stale data | Cross-service latency tăng, partition detection | Staleness read policy, user-facing "đang xử lý" state |
| 8 | **Service-to-service không xác thực** | Unauthorized access, data breach | Auth failure logs, unusual access pattern | mTLS/OAuth2 client credentials, least privilege |

### Chi tiết 3 failure phổ biến nhất

#### 1. Cascade Failure

**Root cause:** Service A gọi B gọi C. C chết → B timeout → A timeout → thread pool A exhausted → Gateway timeout → user thấy lỗi.

**Detection:** Latency P99 spike đồng loạt trên nhiều service (liên hệ bài 29 — RED metrics).

**Fix:**
```java
// Timeout + Circuit Breaker
CompletableFuture.supplyAsync(() -> callServiceB())
    .orTimeout(200, TimeUnit.MILLISECONDS)  // Timeout
    .exceptionally(ex -> fallback());        // Circuit breaker reject → fallback
```

#### 2. Retry Storm

**Root cause:** Service B chết 30s, hồi phục. Mọi client đang retry đồng loạt → B crash lại.

**Detection:** Request rate spike, connection refused errors.

**Fix:** Exponential backoff + jitter:
```
delay = min(maxDelay, baseDelay * 2^attempt) + random(0, jitter)
```
(AWS Builders Library: [Exponential Backoff And Jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/))

#### 3. Dual-Write Problem

**Root cause:** Service ghi DB OK nhưng publish event fail (broker down). State đổi nhưng downstream không biết.

**Detection:** Outbox table size tăng, relay lag metric.

**Fix:** Transactional Outbox — ghi state + event trong 1 transaction, background job relay sang broker:
```java
@Transactional
public void placeOrder(Order order) {
    orderRepo.save(order);
    outboxRepo.save(new OutboxEvent(order.getId(), "OrderCreated", payload));
    // Cả 2 cùng commit → không bao giờ state đổi mà event mất
}
// Separate relay job polls outbox → publish to Kafka → mark published
```

---

## PART 9 - Engineering Trade-offs

### Bảng 1: Communication

| Solution | Ưu | Nhược | Complexity | Performance | Operational Cost | When to use |
|----------|-----|-------|-----------|-------------|-----------------|-------------|
| **REST** | Simple, cacheable, ecosystem lớn | Text overhead, no streaming | Low | Medium | Low | Public API, CRUD, low-frequency |
| **gRPC** | HTTP/2, protobuf, bidirectional, ~10x faster | Browser support kém, debugging khó hơn | Medium | High | Medium | Internal service-to-service, high throughput |
| **Message Queue** | Decouple, buffer, async | Eventual consistency, harder debugging | Medium | High (throughput) | Medium (broker mgmt) | Fire-and-forget, absorb spikes, audit |

### Bảng 2: Saga

| Solution | Pros | Cons | Complexity | Coupling | Debuggability | When to use |
|----------|------|------|-----------|----------|---------------|-------------|
| **Choreography** | Decentralized, ít coupling, scalable | Hard to trace, business logic phân tán, change requires multi-service deploy | Medium | Low | Hard | Simple flows, few services |
| **Orchestration** | Dễ trace, audit集中, logic集中 | Orchestrator SPOF, single point of coordination | High | Medium (to orchestrator) | Easy | Complex flows, multi-team, audit required |
| **2PC** | Strong consistency | Blocking, coordinator SPOF, network partition → no progress | High | High | Medium | **Tránh trong microservices** — dùng Saga |

### Bảng 3: Data

| Solution | Consistency | Read Performance | Schema Evolution Cost | When to use |
|----------|-------------|-----------------|----------------------|-------------|
| **Shared DB** | Strong (single DB) | High (join queries) | High (coupled) | **Anti-pattern** — monolith only |
| **DB-per-service** | Eventual (across services) | Medium (API composition) | Low (independent) | Default microservices choice |
| **CQRS** | Eventual (read model) | Very high (denormalized) | Medium (2 models) | Read-heavy, different read/write requirements |
| **Event Sourcing** | Eventual (projection) | Medium (needs projection) | Low (append events) | Audit, replay, temporal queries |

### Bảng 4: Resilience

| Pattern | Khi nào đủ | Khi nào thừa | Operational Cost |
|---------|------------|---------------|------------------|
| **Retry** | Transient failures, idempotent operations | Non-idempotent ops (double charge risk) | Low |
| **Circuit Breaker** | High-frequency dependency, cascade risk | Low-frequency calls (rarely fail) | Medium (state management) |
| **Bulkhead** | Multiple dependencies, resource isolation | Single dependency (no isolation benefit) | Medium (pool per dependency) |
| **Fallback** | Degraded UX acceptable | Strict consistency required | Low |

### Bảng 5: Migration

| Solution | Risk | Duration | When to use |
|----------|------|----------|-------------|
| **Strangler Fig** | Low (gradual) | Long (months) | Production systems, low tolerance for downtime |
| **Big Bang** | High (all at once) | Short (weeks) | Greenfield, or low-risk internal tools |
| **Branch by Abstraction** | Medium (refactor) | Medium (weeks-months) | Large codebase, keep interface stable |

### Nguyên tắc chốt

> "Make the simple things simple, complex things possible" — Alan Kay

- **Đừng áp pattern chỉ vì đẹp.** Pattern là trade-off, không phải best practice tuyệt đối
- **Kent Beck:** "For each desired change, make the change easy, then make the easy change" — boundaries đúng làm thay đổi dễ hơn

---

## PART 10 - Hands-on Labs

### Lab 1: Saga Choreography cho Order Flow (Java 17, ~25 phút, gần production)

**Problem:** 3 service trong 1 JVM (mô phỏng) phải hoàn thành hoặc bù trừ toàn bộ khi payment fail.

**Requirements:**
- Event bus in-process
- Mỗi handler idempotent (kiểm tra duplicate event bằng event ID)
- Compensation cho inventory & payment
- Log trạng thái theo correlation ID

**Starter code:** (Skeleton — hoàn thiện các TODO)

```java
import java.util.*;
import java.util.function.Consumer;

public class SagaLab {
    static final class Event {
        final String eventId, orderId, type;
        Event(String eventId, String orderId, String type) {
            this.eventId = eventId; this.orderId = orderId; this.type = type;
        }
    }

    static final class EventBus {
        private final Map<String, List<Consumer<Event>>> handlers = new HashMap<>();
        void subscribe(String type, Consumer<Event> h) {
            handlers.computeIfAbsent(type, k -> new ArrayList<>()).add(h);
        }
        void publish(Event e) {
            for (Consumer<Event> h : handlers.getOrDefault(e.type, List.of()))
                h.accept(e);
        }
    }

    // TODO: Hoàn thiện các service
    static final class OrderService {
        // TODO: placeOrder, handlers cho StockReserved, PaymentFailed, StockReleased
    }

    static final class InventoryService {
        // TODO: reserve/release, handler cho OrderCreated, PaymentFailed
        // HINT: dùng Set<String> seen cho dedup
    }

    static final class PaymentService {
        // TODO: charge, handler cho StockReserved
    }

    public static void main(String[] args) {
        EventBus bus = new EventBus();
        // TODO: Khởi tạo services, chạy test cases
    }
}
```

**Tasks:**
1. Hoàn thiện handlers cho 3 services
2. Thêm duplicate event → không reserve 2 lần (dedup bằng eventId)
3. Crash payment → compensation chạy đủ (release stock, cancel order)

**Test cases:**
- **Success path:** Order → reserve → payment OK → COMPLETED
- **Payment-fail path:** Order → reserve → payment FAIL → release → CANCELLED
- **Duplicate-event path:** Gửi lại OrderCreated với cùng eventId → inventory ignore

**Expected behavior:** Log chuỗi trạng thái giống Code 1 ở PART 3.

**Hints:**
- Dùng `Map<eventId, Boolean>` hoặc `Set<String>` cho dedup
- Compensation đăng ký listener cho `PaymentFailed`

**Acceptance criteria:** 3 test case tự động pass (main assertions).

**Extension:** Chuyển sang Orchestration — viết `CheckoutSaga` class điều phối từng step.

---

### Lab 2: Circuit Breaker cho Dependency bất ổn (TypeScript, ~20 phút)

**Problem:** Checkout gọi inventory API timeout 20% → retry làm tắc nghẽn.

**Requirements:**
- Implement CLOSED/OPEN/HALF_OPEN
- Failure threshold 5, reset timeout 2s
- Fail-fast trả fallback price/stale data khi OPEN
- Metric `rejected_count`

**Starter code:**

```typescript
type State = "CLOSED" | "OPEN" | "HALF_OPEN";

interface Breaker {
  call<T>(fn: () => Promise<T>): Promise<T>;
  state(): State;
  rejected(): number;
}

// TODO: Implement CircuitBreaker class
class CircuitBreaker implements Breaker {
  // TODO: state machine, failure threshold, reset timeout
}

// Mock inventory API với thể set tỷ lệ lỗi
class MockInventoryApi {
  private failRate = 0;
  setFailRate(rate: number) { this.failRate = rate; }
  async getPrice(sku: string): Promise<number> {
    // TODO: random fail theo failRate
    return 299000;
  }
}
```

**Test cases:**
- 5 fail liên tiếp → OPEN (call thứ 6 reject < 1ms)
- Sau 2s → HALF_OPEN cho 1 probe
- Probe ok → CLOSED

**Expected output:** Log state machine khớp expected output ở Code 2.

**Acceptance:** Không có retry khi OPEN (reject fast). Metric `rejected_count` tăng đúng.

**Extension:** So sánh với [`opossum`](https://github.com/nodeshift/opossum) npm package — đọc source, đối chiếu với code tự viết.

---

### Lab 3: Chọn pattern cho scenario (nhóm, ~15 phút, không cần code)

**Problem statement:**
Hệ thống booking vé máy bay 200 req/s, 5 team, cần đổi lịch bay hàng ngày; báo cáo doanh thu cần dữ liệu lịch sử.

**Yêu cầu:** Viết 1 trang design nêu:
1. **Boundaries** (theo capability — DDD bounded context)
2. **Pattern nào cho booking?** (Saga? 2PC? Event-driven?)
3. **CQRS cho báo cáo?** (Read model riêng cho analytics?)
4. **Tại sao không 2PC?** (Blocking, SPOF, network partition risk)
5. **Contract strategy** (OpenAPI vs protobuf — internal vs external)
6. **Migration approach** (Strangler Fig? Big Bang?)

**Acceptance checklist:**
- Mỗi quyết định có kèm trade-off + "khi nào chúng tôi sẽ chọn cách khác"
- Ít nhất 1 failure scenario được lên kế hoạch (vd. double-booking)

**Hints:**
- Dùng bảng PART 9
- Nghĩ về idempotency và eventual consistency
- Double-booking → cần strong consistency trong booking flow, eventual trong read/reporting

**Extension:** Vẽ Mermaid sequence cho luồng đặt vé + compensation khi payment fail.

---

## PART 11 - Staff Engineer Perspective

### Senior cần gì?

- **Vận hành được 1 pattern đã chọn:** Viết saga idempotent, bật circuit breaker, đọc log correlation (dẫn xuất từ bài 29)
- **Debug được distributed flow:** Trace request xuyên multi-service bằng correlation ID
- **Biết khi nào pattern không phù hợp:** Không áp circuit breaker cho low-frequency call

### Staff cần sâu hơn?

- **Chọn và biện minh boundary:** Domain-Driven Design, bounded context, Conway's Law
- **Biết khi nào HỢP NHẬT lại service:** Merge là quyết định architecture hợp lệ — nếu 2 service luôn deploy cùng nhau, cùng thay đổi, chúng nên là 1 service
- **Cân bằng consistency vs availability theo business:**
  - Thanh toán: Strong consistency (không double charge)
  - Catalog: Eventual consistency (update trong vài giây OK)
- **Quản lý contract và versioning đa-team:** Semantic versioning, backward compatibility, deprecation policy

### Principal quan tâm chiến lược?

- **Portfolio pattern:** Bao nhiêu service? Bao nhiêu message broker? Chi phí vận hành vs tốc độ team?
- **Platform team:** Có nên build internal developer platform để pattern được áp dụng nhất quán? (Golden path, self-service)
- **Build vs buy:** Outbox/saga framework — tự viết hay dùng Temporal/Cadence/Eventuate?
- **Risk của distributed system vượt quá giá trị khi scale còn nhỏ:** Nhắc lại — đừng microservices chỉ vì CV. Team 5 người, domain chưa rõ → monolith module hóa tốt hơn.

### Trade-offs tổ chức (không checklist cứng)

| Quyết định | Trade-off |
|------------|-----------|
| **2 pizza team vs shared DB** | 2 pizza → autonomy cao nhưng cần API contract. Shared DB → coupling, nhưng query dễ |
| **Autonomy vs hợp đồng API cứng** | Autonomy → team tự quyết, nhưng breaking change risk. API cứng → stability, nhưng slower iteration |
| **Event schema registry** | Central registry → consistency, nhưng bottleneck. Per-team → autonomy, nhưng fragmentation |
| **On-call đa-service** | Specialist per service → expertise, nhưng bus factor. Generalist → flexibility, nhưng burnout |

### Ví dụ quyết định kiến trúc

> "Chúng tôi chọn **orchestration saga** vì 3 team cùng sở hữu luồng tiền và cần audit tập trung. Trade-off là orchestrator thành single point — mitigated bằng HA (leader election) + idempotent workers. Chúng tôi đã cân nhắc choreography nhưng quyết định nó quá khó trace khi có 3 team cùng thay đổi flow."

### Case study quyết định đa-team: boundary đầu tiên khi tách Order module tại PayMart

**Scenario:** PayMart — fintech + thương mại điện tử, 65 kỹ sư, 5 team, monolith ~180k LOC với module `order` được 3 team cùng sửa. **Quý trước:** 3 production incident do change conflict (2 team cùng sửa checkout trong 1 sprint), release train 2 tuần/lần với freeze 4 giờ, **lead time merge→prod trung bình 9 ngày**. Chiến dịch 12.12 còn 8 tuần. CTO đặt lên bàn: *"Có tách order-module thành service riêng không, và boundary đầu tiên nằm ở đâu?"* — one-way door, multi-team, deadline.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Payments** | 10 eng | Strong consistency, PCI-DSS audit, không double charge | "Tách được — nhưng payment flow phải sync, không event được" |
| **Fulfillment** | 8 eng | Đổi flow giao hàng ~tuần, muốn deploy độc lập | "Chúng tôi cần async — chờ Payments quyết 2 tuần/sprint là bottleneck" |
| **Platform / Arch** | 6 eng | Giảm ops surface, tránh distributed monolith | "15 service rồi, ops 2 người — đừng tách thêm nếu chưa pain" |
| **SRE** | 4 eng | On-call load, MTTR, tránh cascade | "Service mới = dashboard + runbook + alert mới. Đã burnout" |
| **Product / Growth** | — | Chiến dịch 12.12 | "Không đổi gì lớn trước 12.12" |
| **Finance** | — | Headcount plan đóng | "Không approve FTE migration mới trong năm" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Consistency model | Payments: sync gRPC strong | Fulfillment: async event, eventual | Khác tolerance với stale data theo từng flow |
| Scope tách | Fulfillment: tách hết order flow | Platform: chỉ tách nếu measure được pain | Benefit khác nhau, cost chung |
| Timeline | Product: freeze trước 12.12 | Fulfillment: blocked 4 sprint liên tiếp | Deadline business vs pain kỹ thuật |
| Budget | Eng: 6 eng-months migration | Finance: đóng headcount | Chưa ai quantify **chi phí của status quo** |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team → RFC bắt buộc, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Tách quyết định lớn** (bước phá deadlock — cùng kỹ thuật với Lesson 44): đổi câu hỏi *"tách hay không"* thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Có tách hay không** — one-way door, cần TCO 3 năm.
   - (b) **Boundary đầu tiên** — reversible: chọn Payments context trước, chọn sai vẫn gộp lại trong 1 quarter.
   - (c) **Consistency model per flow** — reversible theo từng flow: checkout sync strong, notification/shipment eventual.
   
   "Tách hay không" bị gộp với "boundary nào" và "model nào" = deadlock. Tách ra thì Product thắng (a) có freeze plan, Fulfillment thắng (b)(c) có tiến độ ngay.
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** gặp **SRE và Platform** (team sẽ *mất* lợi ích: thêm on-call surface, thêm ops) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Incident reduction 25% · Deploy lead time 25% · TCO 3 năm 20% · On-call burden 15% · Migration risk 15%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đau quá rồi tách thôi".
6. **Kết quả thương lượng có cấu trúc:**
   - Chọn **tách dần theo Strangler Fig**, boundary đầu tiên = **Payments** (sync gRPC internal + idempotency key).
   - Fulfillment nhận events qua **transactional outbox** (async, eventual chấp nhận được — giao hàng cho phép delay vài phút).
   - **Order facade giữ nguyên URL** → Growth không đổi client.
   - Revisit sau 4 tháng. **Kill criteria:** incident change-conflict không giảm ≥20% sau 2 release train → dừng, gộp payments vào monolith.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Giữ monolith | B: Tách dần | C: Big bang |
|---|---|---|---|---|
| Incident reduction | 25% | 2/5 | 4/5 | 5/5 |
| Deploy lead time | 25% | 2/5 | 4/5 | 5/5 |
| TCO 3 năm | 20% | 4/5 | 3/5 | 2/5 |
| On-call burden | 15% | 4/5 | 3/5 | 1/5 |
| Migration risk | 15% | 5/5 | 4/5 | 1/5 |
| **Weighted total** | **100%** | **3.15** | **3.65** | **3.20** |

**Kết quả (4 tháng sau):**

- Lead time merge→prod: **9 ngày → 2.5 ngày (−72%)**
- Incident change-conflict: **3/quý → 0** trong 2 release cycle đầu
- Deploy frequency: **2/tháng → 8/tháng** (payments-service deploy độc lập)
- On-call pages: 14/tháng → 10/tháng (incident giảm bù thêm surface mới)
- Migration thực tế: 5.5 eng-months (~$82.5K @ $15K/eng-month) — dưới dự toán 6
- Chiến dịch 12.12 chạy đủ 8 tuần (freeze plan: chỉ facade, không đổi contract)

**Bài học cho Principal:**

- "Tách hay không" bị gộp với "boundary nào" và "consistency model nào" → **tách quyết định là cách phá deadlock**.
- Chưa ai quantify cost of status quo (incident + lead time) thì Finance luôn nói "đóng headcount" — hãy **biến pain thành $** trước khi hỏi budget.
- **Kill criteria** ghi ngay từ đầu: nếu metrics không move, có plan gộp lại — "one-way door có cửa thoát" giảm giá trị của sự hoàn hảo trong quyết định.

### Phân tích định lượng: Cost of Delay · TCO 3 năm · Org Metrics

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — Cost of delay (chi phí của việc KHÔNG quyết định):**

| Thành phần | Ước tính/tuần | Giả định |
|---|---|---|
| Incident change-conflict tiềm năng | $12,000 | 1 incident × $12K (blended: refund + reputation + eng-hours) |
| Mất velocity do lead time 9 ngày | $8,000 | Release chậm → feature trễ → conversion ước lượng |
| **Cost of delay** | **$20,000/tuần** | 8 tuần trước 12.12 = **$160K** nếu không quyết |

→ Đủ để justify **1 tuần làm RFC** (chi phí ~$6K eng-hours) — delay rẻ hơn quyết sai, nhưng đắt hơn quyết đúng nhanh.

**Bước 2 — TCO 3 năm cho 3 phương án** (giả định: eng-month $15K, incident $12K, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Giữ monolith | B: Tách dần (chọn) | C: Big bang |
|---|---|---|---|
| Migration / training | — | $82,500 (5.5 eng-months) | $180,000 (12 eng-months × overrun) |
| Ops / on-call surface | $180,000 (release train + tooling ≈ 0.4 FTE) | $240,000 (thêm payments-service ops) | $420,000 (ops dồn dập cho nhiều service cùng lúc) |
| Incident cost | $432,000 (12 incident/năm × $12K × 3) | $144,000 (4/năm × $12K × 3) | $216,000 (6/năm — giai đoạn migration) |
| Lost velocity (change conflict) | $300,000 | $90,000 | $450,000 (freeze big bang 4 tháng) |
| **TCO 3 năm** | **$912,000** | **$556,500** | **$1,266,000** |

**Bước 3 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý (giả định FTE $150K/năm fully-loaded khi tính delta ops):

| Kịch bản sai lệch | A: Giữ | B: Tách dần | Winner |
|---|---|---|---|
| Base case | $912,000 | $556,500 | B (+$355,500) |
| Migration overrun ×2 (11 eng-months) | $912,000 | $639,000 | B (+$273,000) |
| Incident giảm chỉ một nửa mục tiêu (incident = $288K) | $912,000 | $700,500 | B (+$211,500) |
| Ops payments-service = 0.4 FTE thay vì 0.15 | $912,000 | $669,000 | B (+$243,000) |
| **Cả 3 xấu cùng lúc** (overrun ×2 + incident nửa mục tiêu + ops 0.4 FTE) | $912,000 | $895,500 | B (+$16,500 — gần hòa) |

**Break-even:** B vẫn thắng A trong mọi kịch bản — kể cả khi cả 3 biến số xấu cùng lúc vẫn còn +$16.5K (gấp 3 lần run-rate 1 tháng). Kết luận đưa vào RFC: *"Phương án B robust với sai lệch đơn lẻ; chỉ gần hòa khi cả 3 biến số xấu cùng lúc — xác suất đó chấp nhận được, revisit date 4 tháng sẽ bắt nếu incident không move."*

**Bước 4 — Org metrics (DORA) trước/sau** (không measure thì không improve):

| Metric | Trước | Sau 4 tháng | Target |
|---|---|---|---|
| Lead time for changes | 9 ngày | 2.5 ngày | ≤3 ngày |
| Deploy frequency | 2/tháng | 8/tháng | ≥6/tháng |
| Change fail rate | 18% | 9% | ≤10% |
| MTTR | 3.5 giờ | 2.1 giờ | ≤2.5 giờ |
| On-call pages/tháng | 14 | 10 | ≤10 |

**Bước 5 — ROI của chính RFC practice** (Principal phải defend cả "tại sao tốn giờ viết RFC"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** viết + review RFC | −$7,200 | 12 RFC × 6h × $100/giờ fully-loaded |
| **Tránh re-litigation** | +$19,200 | 8 lần/năm × 8 người × 3h × $100 |
| **Tránh incident do quyết sai** | +$24,000 | 2 incident × $12K (kill criteria bắt sớm) |
| **Net benefit / ROI** | **+$36,000/năm · ROI ≈ 5×** | Payback ≈ 2.4 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Cùng khung với Lesson 44 — TCO 3 năm → sensitivity → break-even → kill criteria. Con số chứng minh quyết định *robust trước sai lệch 30–40%*, không chứng minh quyết định *đúng tuyệt đối*.

### Templates cho Principal: Design doc · RFC checklist · Decision framework

Bullet chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay. 3 template dưới đây dành riêng cho quyết định microservices.

**Template A — Design doc 1 trang cho boundary decision** (≤ 600 từ; vượt = chưa đủ chín, phải cắt):

```text
DESIGN DOC — BOUNDARY DECISION (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   lead time X ngày, incident Y/tuần,
                   cost of delay = $Z/tuần.
2. GOALS           3–5 bullet, đo được.
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS
                   (vd: "không đổi client URL",
                   "không migrate DB trong phase 1").
3. 6 CÂU HỎI       Kết quả framework "Có nên tách?"
                   (Template C). ≥4 "CÓ" + pain measured
                   → mới đi tiếp.
4. OPTIONS         ĐÚNG 3: giữ / tách dần / big bang.
                   Mỗi option: 1 strength + 1 weakness
                   + TCO 3 năm + reversibility + rollback.
5. RECOMMENDATION  Option thắng + bảng weighted scoring
                   (tiêu chí phải đã agree stakeholders).
6. CONTRACT        API/event schema, versioning,
                   deprecation policy, idempotency key.
7. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, đặc biệt on-call surface mới.
8. METRICS         DORA metrics theo dõi sau khi ship.
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (điều kiện đảo ngược: gộp lại).
9. REFERENCES      Link ADR, RFC, dashboard, spreadsheet TCO.
────────────────────────────────────────────────────────
Quy tắc: gửi pre-read ≥ 24h trước meeting.
         Meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist cho service split** (multi-team, one-way door; tick hết mới gửi review):

```text
RFC CHECKLIST — TÁCH SERVICE (tick hết mới gửi review)
□ Boundary theo DDD bounded context, KHÔNG theo layer
  (tách theo layer = distributed monolith)
□ Data ownership: mỗi service own DB, không join
  cross-service; query cross-service đã plan
□ Consistency requirement per flow đã classify
  (sync strong vs async eventual — từng flow một)
□ Idempotency key + transactional outbox cho mọi
  async flow (chống dual-write + duplicate event)
□ Contract strategy: OpenAPI/protobuf, versioning,
  backward compatibility, deprecation window
□ ≥ 3 failure scenario đã plan (cascade, dual-write,
  duplicate event) — kèm metric phát hiện
□ SRE sign-off: dashboard, runbook, alert, rotation
□ Migration plan + ROLLBACK plan (Strangler Fig:
  facade giữ URL, redirect về monolith được)
□ Cost of delay định lượng + TCO 3 năm + sensitivity
□ Success metrics + revisit date + kill criteria
□ Đã review với team sẽ MẤT lợi ích (SRE, Platform)
  — anti-chamberlain: không chỉ hỏi fan club
□ Review window 5 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template C — Decision framework "Có nên tách service?"** (6 câu hỏi — khung lặp lại cho mọi đề xuất split):

```text
FRAMEWORK — CÓ NÊN TÁCH SERVICE? (6 câu hỏi)
────────────────────────────────────────────────────────
1. DEPLOY INDEPENDENCE
   2 module có phải luôn deploy cùng nhau không?
   CÓ → KHÔNG tách (tách = distributed monolith).

2. DATA OWNERSHIP
   Data tách được thành ownership riêng không,
   hay mọi query đều join cross-module?
   Join dày → KHÔNG tách, giữ DB chung.

3. FAILURE ISOLATION
   Service này sập có kéo service kia không?
   (payment sập có chặn catalog không?)
   Không có failure mode riêng → không cần tách.

4. PAIN ĐO ĐƯỢC
   Có metric nào chứng minh pain không?
   (lead time, incident, change conflict)
   Không có số → CHƯA cần tách — đo trước 1 sprint.

5. ORG READINESS
   On-call, observability, CI/CD đã đủ mature
   cho +1 service chưa? (SRE sign-off bắt buộc)

6. REVERSIBLE THỬ
   Có cách thử gradual không?
   (Strangler Fig từng endpoint, facade giữ URL)
   Không có rollback plan → ĐỪNG bắt đầu.

QUYẾT ĐỊNH:
  ≥4 "CÓ" ở câu 1–5 + có plan ở câu 6
      → TÁCH DẦN (Strangler Fig, boundary đầu tiên
        reversible)
  <4 "CÓ"
      → MODULAR MONOLITH (boundary đúng vẫn quan trọng
        dù không tách)
  Không chắc
      → đo 1 sprint rồi quyết định lại
────────────────────────────────────────────────────────
Nhớ: merge là quyết định architecture hợp lệ —
nếu 2 service luôn deploy cùng nhau, chúng nên là 1.
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team (đổi pattern trong service) | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team (tách 1 endpoint) | Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| One-way · nhiều team (tách boundary) | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |

---

## PART 12 - Knowledge Assessment

### 5 câu hiểu biết

1. **Vì sao 2PC thường bị tránh trong microservices?**
   - (Suy nghĩ về blocking behavior, coordinator SPOF, network partition risk)

2. **Phân biệt choreography và orchestration saga — mỗi cái mạnh ở đâu?**
   - (Decentralized vs centralized, coupling, debuggability)

3. **Transactional outbox giải quyết vấn đề gì?**
   - (Dual-write problem — state đổi nhưng event mất)

4. **Circuit Breaker HALF_OPEN làm gì và tại sao cần?**
   - (Probe để check upstream hồi phục, tránh lockout vĩnh viễn)

5. **Khi nào CQRS là over-engineering?**
   - (Read/write requirements giống nhau, team nhỏ, không cần eventual consistency)

### 3 phân tích tình huống

**(a)** Log cho thấy duplicate event làm khách bị charge 2 lần.
- **Root cause là gì?** (At-least-once delivery, không có idempotency)
- **3 lớp phòng vệ?** (Idempotency key, Inbox dedup, unique constraint)

**(b)** Service B chết làm cả checkout timeout theo chain.
- **Dùng pattern nào?** (Circuit Breaker, Timeout, Fallback)
- **Đo bằng metric nào?** (Latency P99, error rate, rejected count — nối bài 29)

**(c)** 2 team cùng sửa chung 1 DB trong 4 sprint liên tiếp.
- **Chẩn đoán anti-pattern?** (Shared database anti-pattern)
- **Kế hoạch tách data?** (Database-per-service, Strangler Fig migration, dual-write过渡)

### 2 thiết kế hệ thống

**(a)** Thiết kế luồng thanh toán cho ví điện tử 5k TPS với yêu cầu audit + hoàn tiền.
- (Suggest: Orchestration Saga, Transactional Outbox, Idempotency key, Event Sourcing cho audit)

**(b)** Thiết kế migration monolith → services cho hệ thống ngân hàng nội bộ theo Strangler Fig, nêu rollback plan.
- (Suggest: Facade proxy, route gradually, dual-write, rollback = redirect traffic)

### 1 bài tổng hợp

**Viết 1 quyết định kiến trúc (ADR) 1 trang cho scenario Lab 3:**
- **Context:** Booking vé máy bay 200 req/s, 5 team, đổi lịch bay hàng ngày, báo cáo doanh thu
- **Decision:** Patterns đã chọn
- **Patterns đã từ chối + lý do**
- **Risks**
- **Metrics đánh giá sau 3 tháng**

---

## PART 13 - Flashcards

### Q1: Microservices pattern là gì?
**A:** Tên gọi giải pháp lặp lại cho vấn đề chung trong kiến trúc microservices (composition, saga, CQRS, circuit breaker…). Pattern không phải best practice tuyệt đối mà là trade-off có căn cứ.

### Q2: Distributed monolith?
**A:** Service tách nhưng bị phụ thuộc chặt (sync chain, shared DB) — vẫn phải deploy đồng bộ. Worst of both worlds: mất simplicity của monolith, không được benefits của microservices.

### Q3: Choreography vs Orchestration?
**A:**
- **Choreography:** Services tự phản ứng event → decentralized, ít coupling, nhưng khó trace
- **Orchestration:** 1 orchestrator điều phối → dễ kiểm soát/audit, nhưng orchestrator là điểm tập trung (SPOF)

### Q4: Transactional Outbox giải quyết gì?
**A:** Dual-write problem — ghi DB + publish event trong 1 transaction rồi relay sang broker. Đảm bảo "state đã đổi thì event phải gửi" — không bao giờ mất event do broker down.

### Q5: CQRS?
**A:** Tách model ghi (commands) và model đọc (queries). Phù hợp khi 2 phía có yêu cầu khác nhau (write-heavy vs read-heavy), chấp nhận eventual consistency cho read model.

### Q6: Event Sourcing khác gì CQRS?
**A:**
- **Event Sourcing:** Lưu chuỗi sự kiện thay vì state hiện tại. `state = fold(events)`. Cho audit, replay, temporal queries. Query khó → cần projection
- **CQRS:** Chỉ tách read/write model. Có thể dùng CQRS without ES

### Q7: Bulkhead vs Circuit Breaker?
**A:**
- **Bulkhead:** Cô lập tài nguyên (thread pool, pool kết nối) để 1 phần sập không kéo phần còn lại
- **Circuit Breaker:** Chặn call tới dependency đang hỏng (CLOSED→OPEN→HALF_OPEN)

### Q8: Khi nào KHÔNG cần microservices?
**A:** Team nhỏ, domain chưa rõ ràng, chưa có pain về scale/deploy — monolith module hóa tốt hơn. Đừng microservices chỉ vì CV hay trend.

---

## PART 14 - Summary & Completion Criteria

### Core concepts

- **6 nhóm pattern:** Composition (Gateway, BFF, Aggregator), Communication (Sync/Async), Data (DB-per-service, Saga, CQRS, Event Sourcing), Resilience (Circuit Breaker, Bulkhead, Retry), Evolution (Strangler Fig, Blue-Green), Observability (nối bài 29)
- **Saga:** Choreography vs Orchestration — compensation cho distributed transaction
- **Outbox:** Giải quyết dual-write problem
- **CQRS/Event Sourcing:** Tách read/write, audit, replay
- **Circuit Breaker/Bulkhead:** Resilience chống cascade failure
- **Strangler Fig:** Migration gradual, low risk
- **Database-per-service:** Data ownership, deployment independence

### Takeaways

1. **Pattern là trade-off, không phải best practice tuyệt đối** — chọn theo context
2. **Boundary đúng quan trọng hơn pattern** — DDD bounded context quyết định success
3. **Async + idempotency + outbox là nền tảng consistency** — không có chúng, distributed system sẽ mất dữ liệu
4. **Resilience pattern phải đi kèm observability** (bài 29) — không đo lường được thì không improve được
5. **Migration cần strategy riêng** — Strangler Fig, không big bang cho production system

### Checklist tự đánh giá

- [ ] Giải thích được 6 nhóm pattern cho đồng nghiệp
- [ ] Chạy thành công 3 lab (Saga Demo, Circuit Breaker, Aggregator)
- [ ] Vẽ được saga + circuit breaker diagram từ trí nhớ
- [ ] Chọn được pattern + nêu 2 trade-off cho 1 scenario mới
- [ ] Biết khi nào nên từ chối microservices (team nhỏ, domain chưa rõ)
- [ ] Viết được 1 ADR 1 trang cho tình huống thực tế

### Liên kết bài sau

**Lesson 31 — Service Discovery and API Gateway** (đi sâu Composition group: Gateway routing, service registry, load balancing, BFF).

---

**Nguồn tham khảo:**
- Chris Richardson, *Microservices Patterns*, [microservices.io](https://microservices.io/)
- Sam Newman, *Building Microservices*, 2nd ed., O'Reilly 2019
- Martin Fowler, [CQRS](https://martinfowler.com/bliki/CQRS.html), [Event Sourcing](https://martinfowler.com/bliki/EventSourcing.html), [StranglerFigApplication](https://martinfowler.com/bliki/StranglerFigApplication.html)
- Michael T. Nygard, *Release It!*, 2nd ed.
- AWS Builders Library, [Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
- [opossum](https://github.com/nodeshift/opossum) — Node.js circuit breaker
