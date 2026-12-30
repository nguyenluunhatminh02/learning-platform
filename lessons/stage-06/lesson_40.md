# Lesson 40: Event Sourcing & Temporal Modeling — Kiến trúc lưu trữ theo chuỗi sự kiện cho hệ thống tài chính và audit trail

> **Stage 6 | Module: Architecture | Thời lượng ước tính: 120–150 phút**
> **Bài trước:** stage-06/lesson_39.html — Event-Driven Architecture and CQRS
> **Bài sau:** stage-06/lesson_41.html — Domain-Driven Design: Bounded Contexts
> **Ngôn ngữ:** Java 17 + TypeScript/Node.js

---

## PART 1 – Learning Objectives

**Tên bài:** "Event Sourcing & Temporal Modeling: Kiến trúc lưu trữ theo chuỗi sự kiện cho hệ thống tài chính và audit trail"

**Module:** Architecture (Stage 6) — Lesson 40.

**Objectives — sau bài này bạn có thể:**

1. Phân biệt **snapshot** (lưu trạng thái) và **event store** (lưu chuỗi sự kiện); giải thích tại sao "state là hàm của lịch sử" — `state = fold(initial, events)`.
2. Thiết kế **event schema bất biến** (immutable, versioned, có chiến lược upcasting) và xác định **aggregate boundary** đúng.
3. Viết được **event store + rehydration (fold) + optimistic concurrency** bằng Java 17 — hiểu tại sao `apply` phải deterministic.
4. Xây **projection** (read model) đồng bộ/bất đồng bộ, **snapshotting** chiến lược, và **temporal query** (hỏi trạng thái tại quá khứ T).
5. Nhận diện failure modes đặc thù: event schema evolution, poison event, projection lag, stream explosion, GDPR/right-to-be-forgotten.
6. Đánh giá trade-off **ES vs CRUD vs CQRS+Event Sourcing** — và quan trọng hơn: biết khi nào **KHÔNG** dùng ES.

**Prerequisites:** Lesson 39 (EDA + CQRS — bus sự kiện, read/write split), DDD cơ bản (aggregate, repository), SQL/NoSQL, Java streams/records, messaging cơ bản.

**Estimated time:** 120–150 phút (đọc 40' + code lab 60' + assessment 30').

**Liên hệ bài trước/sau:** Bài 39 đã dựng bus sự kiện & tách read/write — bài 40 đi sâu vào **write side bất biến** (nguồn sự kiện là sự thật duy nhất) và **temporal modeling**; bài 41 mở rộng sang ranh giới ngữ cảnh (mỗi Bounded Context có một mô hình sự kiện & aggregate riêng).

---

## PART 2 – Problem First

**Kịch bản production:** Một cổng thanh toán (payment gateway) bị đối tác khiếu nại: *"Giao dịch ngày 12/03 bị trừ tiền 2 lần, nhưng DB hiện tại chỉ ghi một bản ghi `balance = 500.000₫`."*

DB chỉ lưu **trạng thái hiện tại** (`UPDATE accounts SET balance = ...`), không lưu **ai đã thay đổi gì, khi nào, tại sao**. Team mở binary log Postgres — dữ liệu nhị phân, không map được theo business event. Điều tra 3 ngày, không chứng minh được, phải refund thủ công 15 triệu và mất hợp đồng.

**Câu hỏi mở (Socratic):**

1. Nếu database chỉ nhớ *hiện tại*, làm sao bạn chứng minh *quá khứ*?
2. Bạn có thể **replay** lại quyết định kinh doanh của 6 tháng trước để xem nó dẫn tới trạng thái nào không?
3. Nếu audit yêu cầu "cho tôi xem số dư tại 23:59 ngày 31/12 năm ngoái" — câu query SQL nào trả lời được?

**Điểm xoay:** Thay vì `UPDATE accounts SET balance = ...`, ta lưu **append-only log** các sự kiện: `MoneyDeposited`, `MoneyWithdrawn`, `HoldPlaced`, `HoldReleased`. Trạng thái hiện tại chỉ là một *hàm thu gọn* (fold) của log.

- Audit trail? Có sẵn — chính là log.
- Time-travel? Fold tới thời điểm T.
- Debug "tại sao số dư thế này"? Replay từ đầu.

Giới thiệu **Event Sourcing** — và đây cũng là cầu nối tự nhiên từ bài 39: bài 39 dùng event làm *tín hiệu* giữa các service; bài 40 nâng event lên làm *nguồn sự thật* (source of truth).

---

## PART 3 – Runnable Code First

### Code A — Java 17: Event store + rehydration + optimistic concurrency

Chạy được ngay bằng `java Lesson40Demo.java` (single-file source launch, Java 17+) hoặc qua JUnit.

**File `Lesson40Demo.java`:**

```java
// Lesson40Demo.java — Event Sourcing minimal (Java 17, single-file)
// Chạy: java Lesson40Demo.java

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

// ============ DEMO ============
public class Lesson40Demo {
    public static void main(String[] args) {
        EventStore store = new InMemoryEventStore();
        String streamId = "account-777";

        // --- 1. Load (empty) & deposit 5.000.000 ---
        PaymentAccount acc = PaymentAccount.rehydrate(streamId, store.readAll(streamId));
        List<DomainEvent> evts1 = acc.deposit(5_000_000);
        store.append(streamId, acc.version(), evts1);
        for (DomainEvent e : evts1) acc.apply(e);

        // --- 2. Withdraw 500.000 ---
        List<DomainEvent> evts2 = acc.withdraw(500_000);
        store.append(streamId, acc.version(), evts2);
        for (DomainEvent e : evts2) acc.apply(e);

        // --- 3. Place hold 1.000.000 ---
        List<DomainEvent> evts3 = acc.placeHold(1_000_000);
        store.append(streamId, acc.version(), evts3);
        for (DomainEvent e : evts3) acc.apply(e);

        // --- 4. Withdraw 2.000.000 (available = 4.5M - 1M hold = 3.5M) OK ---
        List<DomainEvent> evts4 = acc.withdraw(2_000_000);
        store.append(streamId, acc.version(), evts4);
        for (DomainEvent e : evts4) acc.apply(e);

        // --- 5. Release hold ---
        long nextV = acc.version() + 1;
        DomainEvent evts5 = new DomainEvent(
            UUID.randomUUID().toString(), streamId, nextV,
            Instant.now(), "HoldReleased", "{\"amount\":1000000}");
        store.append(streamId, acc.version(), List.of(evts5));
        acc.apply(evts5);

        System.out.println("=== Stream: " + streamId + " ===");
        for (DomainEvent e : store.readAll(streamId)) {
            System.out.printf("  v%d | %-15s | %s%n", e.version(), e.type(), e.payloadJson());
        }
        System.out.printf("  Final balance: %,d₫ | hold: %,d₫ | available: %,d₫%n",
            acc.balance(), acc.hold(), acc.available());

        // --- 6. Rehydrate từ đầu — phải ra CÙNG state (deterministic) ---
        PaymentAccount acc2 = PaymentAccount.rehydrate(streamId, store.readAll(streamId));
        System.out.println("\n=== Rehydrate từ đầu ===");
        System.out.println("  balance = " + acc2.balance() + " (match? " + (acc2.balance() == acc.balance()) + ")");

        // --- 7. Optimistic concurrency: 2 writer cùng version ---
        System.out.println("\n=== Optimistic concurrency test ===");
        PaymentAccount writer1 = PaymentAccount.rehydrate(streamId, store.readAll(streamId));
        PaymentAccount writer2 = PaymentAccount.rehydrate(streamId, store.readAll(streamId));
        List<DomainEvent> w1Events = writer1.deposit(100_000);
        store.append(streamId, writer1.version(), w1Events); // OK
        for (DomainEvent e : w1Events) writer1.apply(e);

        try {
            List<DomainEvent> w2Events = writer2.deposit(200_000);
            store.append(streamId, writer2.version(), w2Events); // FAIL — version cũ
            System.out.println("  LỖI: writer2 đáng lẽ phải throw!");
        } catch (ConcurrencyException ex) {
            System.out.println("  OK: " + ex.getMessage());
        }
    }
}
// ============ DOMAIN EVENT (immutable record) ============
record DomainEvent(
    String eventId,
    String streamId,
    long version,
    Instant occurredAt,
    String type,
    String payloadJson
) {}

// ============ EXCEPTIONS ============
class ConcurrencyException extends RuntimeException {
    ConcurrencyException(String msg) { super(msg); }
}

// ============ EVENT STORE INTERFACE ============
interface EventStore {
    void append(String streamId, long expectedVersion, List<DomainEvent> events);
    List<DomainEvent> read(String streamId, long fromVersion);
    List<DomainEvent> readAll(String streamId);
}

// ============ IN-MEMORY EVENT STORE (production: Postgres/EventStoreDB) ============
class InMemoryEventStore implements EventStore {
    // streamId -> list of events (append-only)
    private final Map<String, List<DomainEvent>> streams = new ConcurrentHashMap<>();

    @Override
    public synchronized void append(String streamId, long expectedVersion, List<DomainEvent> events) {
        List<DomainEvent> stream = streams.computeIfAbsent(streamId, k -> new ArrayList<>());
        long currentVersion = stream.size(); // version = số event đã có
        if (currentVersion != expectedVersion) {
            throw new ConcurrencyException(
                "Optimistic lock failed: expected version " + expectedVersion
                + " but stream '" + streamId + "' is at " + currentVersion);
        }
        stream.addAll(events);
    }

    @Override
    public List<DomainEvent> read(String streamId, long fromVersion) {
        List<DomainEvent> stream = streams.getOrDefault(streamId, List.of());
        return stream.stream()
            .filter(e -> e.version() > fromVersion)
            .toList();
    }

    @Override
    public List<DomainEvent> readAll(String streamId) {
        return List.copyOf(streams.getOrDefault(streamId, List.of()));
    }
}

// ============ AGGREGATE: PaymentAccount ============
// State chỉ thay đổi trong apply() — command handler KHÔNG mutate trực tiếp
class PaymentAccount {
    private String id;
    private long balanceCents;      // số dư (đơn vị: xu, tránh float)
    private long holdCents;         // tiền đang giữ (chưa giải phóng)
    private long holdLimitCents;
    private long version;

    public PaymentAccount(String id) {
        this.id = id;
        this.balanceCents = 0;
        this.holdCents = 0;
        this.holdLimitCents = 10_000_000; // 100k VND default
        this.version = 0;
    }

    // PURE function: áp dụng event vào state — KHÔNG gọi clock/network/random
    public void apply(DomainEvent e) {
        switch (e.type()) {
            case "MoneyDeposited"  -> balanceCents += extractAmount(e);
            case "MoneyWithdrawn"  -> balanceCents -= extractAmount(e);
            case "HoldPlaced"      -> { holdCents += extractAmount(e); }
            case "HoldReleased"    -> { holdCents -= extractAmount(e); }
            case "HoldLimitSet"    -> holdLimitCents = extractAmount(e);
            default -> throw new IllegalArgumentException("Unknown event: " + e.type());
        }
        version = e.version();
    }

    // Rehydrate: fold toàn bộ stream
    public static PaymentAccount rehydrate(String id, List<DomainEvent> events) {
        PaymentAccount acc = new PaymentAccount(id);
        for (DomainEvent e : events) acc.apply(e);
        return acc;
    }

    // ===== COMMAND HANDLERS — validate rồi EMIT event, KHÔNG mutate =====
    public List<DomainEvent> deposit(long amountCents) {
        if (amountCents <= 0) throw new IllegalArgumentException("amount must be > 0");
        return List.of(makeEvent("MoneyDeposited", amountCents));
    }

    public List<DomainEvent> withdraw(long amountCents) {
        if (amountCents <= 0) throw new IllegalArgumentException("amount must be > 0");
        long available = balanceCents - holdCents;
        if (amountCents > available) {
            throw new IllegalStateException(
                "Insufficient funds: available=" + available + ", requested=" + amountCents);
        }
        return List.of(makeEvent("MoneyWithdrawn", amountCents));
    }

    public List<DomainEvent> placeHold(long amountCents) {
        if (amountCents > holdLimitCents) {
            throw new IllegalStateException("Hold exceeds limit");
        }
        long available = balanceCents - holdCents;
        if (amountCents > available) {
            throw new IllegalStateException("Insufficient for hold");
        }
        return List.of(makeEvent("HoldPlaced", amountCents));
    }

    // ===== Getters =====
    public long balance() { return balanceCents; }
    public long hold() { return holdCents; }
    public long available() { return balanceCents - holdCents; }
    public long version() { return version; }

    // ===== helpers =====
    private DomainEvent makeEvent(String type, long amount) {
        long nextVersion = version + 1;
        return new DomainEvent(
            UUID.randomUUID().toString(),
            id,
            nextVersion,
            Instant.now(),
            type,
            "{\"amount\":" + amount + "}"
        );
    }

    private long extractAmount(DomainEvent e) {
        // parse đơn giản — production dùng Jackson/Gson
        String p = e.payloadJson();
        int i = p.indexOf(":");
        int j = p.indexOf("}");
        return Long.parseLong(p.substring(i + 1, j).trim());
    }
}


```

**Cách chạy:**

```bash
# Java 17+ (single-file source launch)
java Lesson40Demo.java
```

**Expected output:**

```
=== Stream: account-777 ===
  v1 | MoneyDeposited  | {"amount":5000000}
  v2 | MoneyWithdrawn  | {"amount":500000}
  v3 | HoldPlaced      | {"amount":1000000}
  v4 | MoneyWithdrawn  | {"amount":2000000}
  v5 | HoldReleased    | {"amount":1000000}
  Final balance: 2,500,000₫ | hold: 0₫ | available: 2,500,000₫

=== Rehydrate từ đầu ===
  balance = 2500000 (match? true)

=== Optimistic concurrency test ===
  OK: Optimistic lock failed: expected version 5 but stream 'account-777' is at 6
```

**Giải thích từng bước:**

1. **Command → validate → emit event**: `acc.deposit(5_000_000)` không đổi `balanceCents` trực tiếp; nó trả về một `DomainEvent`.
2. **Append atomic theo version**: `store.append(streamId, expectedVersion, events)` — nếu `expectedVersion` khác version hiện tại của stream → ném `ConcurrencyException`. Đây là **optimistic locking** — không cần lock row khi đọc.
3. **Rehydrate = fold**: `PaymentAccount.rehydrate(id, events)` chạy `acc.apply(e)` cho từng event. Pure function → cùng input, cùng output → deterministic.
4. **Optimistic concurrency phát hiện lost update**: writer1 và writer2 cùng rehydrate từ v5, cùng expectedVersion=5. Writer1 append thành công (stream lên v6). Writer2 append fail vì stream đã ở v6 — phải re-rehydrate rồi quyết định lại.

**Cách kiểm tra (unit test):**

```java
// JUnit 5 — chạy: mvn test -Dtest=EventStoreTest
@Test void rehydrate_isDeterministic() {
    var events = store.readAll("account-777");
    var a1 = PaymentAccount.rehydrate("account-777", events);
    var a2 = PaymentAccount.rehydrate("account-777", events);
    assertEquals(a1.balance(), a2.balance());
    assertEquals(a1.version(), a2.version());
}

@Test void append_conflictingVersion_throws() {
    // ... như demo mục 7
    assertThrows(ConcurrencyException.class, () ->
        store.append(streamId, staleVersion, List.of(evt)));
}
```

### Code B — TypeScript: Projection + temporal query

**File `projection.ts`:**

```typescript
// projection.ts — Projection + time-travel query (TypeScript, Node.js)
// Chạy: npx tsx projection.ts

interface DomainEvent {
  eventId: string;
  streamId: string;
  version: number;
  occurredAt: string; // ISO timestamp
  type: string;
  payload: { amount: number };
}

// --- Sample event log (giả lập từ event store) ---
const events: DomainEvent[] = [
  { eventId: "e1", streamId: "acc-777", version: 1, occurredAt: "2026-01-10T10:00:00Z", type: "MoneyDeposited",  payload: { amount: 5_000_000 } },
  { eventId: "e2", streamId: "acc-777", version: 2, occurredAt: "2026-01-15T14:30:00Z", type: "MoneyWithdrawn", payload: { amount: 500_000 } },
  { eventId: "e3", streamId: "acc-777", version: 3, occurredAt: "2026-02-01T09:00:00Z", type: "HoldPlaced",     payload: { amount: 1_000_000 } },
  { eventId: "e4", streamId: "acc-777", version: 4, occurredAt: "2026-02-20T16:00:00Z", type: "MoneyWithdrawn", payload: { amount: 2_000_000 } },
  { eventId: "e5", streamId: "acc-777", version: 5, occurredAt: "2026-03-01T08:00:00Z", type: "HoldReleased",   payload: { amount: 1_000_000 } },
];

// --- Read model: daily balance ---
interface BalanceSnapshot {
  streamId: string;
  date: string;         // YYYY-MM-DD
  balance: number;
  hold: number;
  available: number;
  asOf: string;         // ISO timestamp cuối cùng áp dụng
}

// --- Projection: fold events tới thời điểm T ---
function getStateAt(streamId: string, isoTimestamp: string): BalanceSnapshot {
  const T = new Date(isoTimestamp).getTime();
  const relevant = events
    .filter(e => e.streamId === streamId && new Date(e.occurredAt).getTime() <= T)
    .sort((a, b) => a.version - b.version);

  let balance = 0, hold = 0;
  let lastTs = isoTimestamp;
  for (const e of relevant) {
    switch (e.type) {
      case "MoneyDeposited":  balance += e.payload.amount; break;
      case "MoneyWithdrawn":  balance -= e.payload.amount; break;
      case "HoldPlaced":      hold += e.payload.amount; break;
      case "HoldReleased":    hold -= e.payload.amount; break;
    }
    lastTs = e.occurredAt;
  }
  const date = new Date(Math.min(T, new Date(lastTs).getTime())).toISOString().slice(0, 10);
  return { streamId, date, balance, hold, available: balance - hold, asOf: lastTs };
}

// --- Incremental projection với checkpoint (idempotent) ---
class BalanceProjector {
  private processed = new Set<string>(); // idempotency key
  private state = new Map<string, { balance: number; hold: number; lastTs: string }>();

  apply(e: DomainEvent): void {
    if (this.processed.has(e.eventId)) return; // idempotent
    const s = this.state.get(e.streamId) ?? { balance: 0, hold: 0, lastTs: "" };
    switch (e.type) {
      case "MoneyDeposited":  s.balance += e.payload.amount; break;
      case "MoneyWithdrawn":  s.balance -= e.payload.amount; break;
      case "HoldPlaced":      s.hold += e.payload.amount; break;
      case "HoldReleased":    s.hold -= e.payload.amount; break;
    }
    s.lastTs = e.occurredAt;
    this.state.set(e.streamId, s);
    this.processed.add(e.eventId);
  }

  currentBalance(streamId: string) {
    return this.state.get(streamId) ?? { balance: 0, hold: 0, lastTs: "" };
  }
}

// --- Main: minh họa time-travel ---
console.log("=== Temporal Query: balance tại các thời điểm ===");
const queries = [
  "2026-01-12T00:00:00Z",  // sau deposit đầu tiên
  "2026-02-10T00:00:00Z",  // sau khi hold
  "2026-03-15T00:00:00Z",  // hiện tại (sau release hold)
  "2025-12-01T00:00:00Z",  // trước bất kỳ event nào
];
for (const t of queries) {
  const s = getStateAt("acc-777", t);
  console.log(`  T=${t}  →  balance=${s.balance.toLocaleString("vi-VN")}₫  hold=${s.hold.toLocaleString("vi-VN")}₫  available=${s.available.toLocaleString("vi-VN")}₫`);
}

console.log("\n=== Incremental projection (idempotent) ===");
const proj = new BalanceProjector();
for (const e of events) proj.apply(e);
console.log("  Sau khi apply tất cả:", proj.currentBalance("acc-777"));
// Replay lại — phải không đổi (idempotent)
for (const e of events) proj.apply(e);
console.log("  Sau khi replay lại:", proj.currentBalance("acc-777"));
```

**Cách chạy:**

```bash
npx tsx projection.ts
```

**Expected output:**

```
=== Temporal Query: balance tại các thời điểm ===
  T=2026-01-12T00:00:00Z  →  balance=5.000.000₫  hold=0₫  available=5.000.000₫
  T=2026-02-10T00:00:00Z  →  balance=4.500.000₫  hold=1.000.000₫  available=3.500.000₫
  T=2026-03-15T00:00:00Z  →  balance=2.500.000₫  hold=0₫  available=2.500.000₫
  T=2025-12-01T00:00:00Z  →  balance=0₫  hold=0₫  available=0₫

=== Incremental projection (idempotent) ===
  Sau khi apply tất cả: { balance: 2500000, hold: 0, lastTs: '2026-03-01T08:00:00Z' }
  Sau khi replay lại: { balance: 2500000, hold: 0, lastTs: '2026-03-01T08:00:00Z' }
```

**Điểm mấu chốt:** `getStateAt(T)` chỉ fold các event có `occurredAt <= T` — đây chính là **temporal query**. Incremental projector dùng `eventId` làm idempotency key → replay không double-count.

---

## PART 4 – First Principles Explanation

### Bản chất

- **State hiện tại = `fold(initialState, events)`**. Event là *sự thật đã xảy ra*; state chỉ là *cache* có thể rebuild bất kỳ lúc nào.
- Ngược lại CRUD: state ghi đè (destructive update), mất quá khứ. Muốn biết "tại sao" phải dựng audit table riêng — và audit table vẫn không replay được business logic.

### Internals

- **Event log = append-only, bất biến, có thứ tự** (per-stream total order, global partial order).
- **Aggregate = ranh giới nhất quán** (transactional boundary). Mỗi stream = 1 aggregate instance (`payment-account-777`). Mọi mutation đi qua command handler của aggregate.

### Lifecycle của một command

1. Nhận command (ví dụ `Withdraw(accountId, amount)`).
2. Load stream (hoặc snapshot + events sau snapshot).
3. Rehydrate aggregate = `events.reduce(apply, initialState)`.
4. Validate invariant trên state đã rehydrate (số dư >= 0, hold <= limit...).
5. Sinh event mới với `expectedVersion = currentVersion + 1`.
6. Append atomic (check-and-append) vào event store.
7. (Tùy chọn) Publish ra bus → projection cập nhật read model async.

### Data flow

```
Write model (event store)
    │
    ├──► Event bus ──► Projection 1 (balance table)
    │                ├──► Projection 2 (search index)
    │                └──► Projection 3 (analytics)
    ├──► Snapshot store (state@v50, state@v100, ...)
    └──► Backup (WAL shipping, object storage)
```

### Memory / Performance

- Rehydrate O(n) mỗi command → vô lý với stream dài.
- **Snapshotting**: lưu state mỗi 50–100 event, chỉ replay events sau snapshot → rehydrate O(delta).
- Append là O(1) sequential I/O (log-structured, rất nhanh trên SSD).
- Projection đọc theo batch/subscription.

### Giả định (assumptions) — VI PHẠM = HỎNG

- Events **bất biến** và **đúng ngữ nghĩa business** (không sửa event đã lưu).
- Event handler `apply` là **deterministic**: cùng input → cùng output. **KHÔNG** gọi `Instant.now()`, random, network trong `apply`.
- Thứ tự per-stream được bảo toàn.
- Serialization ổn định (forward/backward compatible).

---

## PART 5 – Deep Technical Exploration

### Kiến trúc thành phần

- **Event Store**: Postgres với `UNIQUE(stream_id, version)` + `CHECK (version > 0)`, hoặc EventStoreDB, Axon Server, Kafka (as log).
- **Aggregate / Command handlers**: pure domain logic, không I/O.
- **Projection engine**: catch-up subscription, checkpoint per projection.
- **Snapshot store**: state + version, có hash để validate.
- **Upcaster**: pipeline nâng event cũ lên schema mới lúc đọc.

### Thuật toán / Cấu trúc dữ liệu

- **fold/reduce**: functional reduce trên list event — `events.reduce(apply, initialState)`.
- **Hash chain / tamper-evidence**: mỗi event chứa `previousHash = SHA256(prev_event)` → phát hiện sửa log (bổ sung cho audit).
- **Snapshotting strategy**:
  - *State-based*: lưu toàn bộ state aggregate tại version N.
  - *Event-based*: lưu "event của snapshot" — ít dùng.
- **Projection idempotency**: bắt buộc với at-least-once delivery. Dùng `eventId` làm idempotency key.

### Concurrency

- **Optimistic locking bằng version** — không lock row khi đọc.
- Quyết định giao dịch: append nguyên tử trong 1 transaction với constraint `version`.
- Xung đột → retry command (re-rehydrate rồi decide lại).
- So sánh pessimistic lock: pessimistic giữ connection, dễ deadlock; optimistic throughput cao hơn khi conflict rate thấp.
- **Aggregate nhỏ = conflict rate thấp** (ví dụ luồng tiền theo tài khoản — mỗi user 1 stream).

### Failure handling

- **Poison event** làm projection crash → dead-letter + checkpoint cách ly.
- **Projection lag monitoring**: metric `events_behind`, `lag_seconds`.
- **Event store down** → write unavailability (kiến trúc này dính 1 nguồn sự kiện — phải nói về replication/WAL shipping).
- **Partial publish** (append thành công nhưng publish fail) → recovery bằng outbox/catch-up polling.

### Scalability

- **Stream-per-aggregate** cho phép partition theo `streamId` (Kafka key = aggregateId).
- **Hot aggregate** (1 stream quá dài) → tách theo time window (ví dụ `account-777-2026-Q1`) hoặc split aggregate.
- **Global ordering vs per-stream ordering**: global order đắt (single writer, TrueTime, Kafka KRaft controller); per-stream order đủ cho đa số use-case.
- **Read model scale độc lập**: denormalization cho từng query pattern.

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Luồng write side (flowchart)

```mermaid
flowchart LR
    Client[Client] --> Cmd[Command Handler]
    Cmd --> Load[Load stream / snapshot]
    Load --> Agg[Aggregate: rehydrate + decide]
    Agg -->|emit events| Store[(Event Store<br/>append with expectedVersion)]
    Store -->|OK| Bus[Event Bus]
    Store -->|version conflict| Retry[Retry: re-rehydrate + decide lại]
    Retry --> Cmd
    Bus --> P1[Projection 1: balance]
    Bus --> P2[Projection 2: statement]
    Bus --> Snap[Snapshotter<br/>mỗi 100 event]
    P1 --> RM1[(Read Model 1)]
    P2 --> RM2[(Read Model 2)]
    Snap --> SnapStore[(Snapshot Store)]

    style Store fill:#1e5f3d,stroke:#4ad990,color:#fff
    style Agg fill:#5f1e3d,stroke:#d94a90,color:#fff
```

**Chú thích:** Command handler **không** mutate state trực tiếp. Aggregate rehydrate từ stream, quyết định, rồi emit event. Append vào Event Store là thao tác atomic có kiểm tra version — nếu version không khớp → `ConcurrencyException` → retry. Projection chạy async, không chặn write path.

### Sơ đồ 2 — Time-travel query (sequence)

```mermaid
sequenceDiagram
    participant A as Auditor
    participant Q as Temporal Query API
    participant ES as Event Store
    participant P as Projection

    A->>Q: getStateAt("acc-777", "2026-02-10T00:00:00Z")
    Q->>ES: read events WHERE streamId='acc-777' AND occurredAt <= T
    ES-->>Q: [e1, e2, e3] (3 events đầu)
    Q->>P: fold(initialState, events)
    P-->>Q: {balance: 4.500.000, hold: 1.000.000}
    Q-->>A: State tại 2026-02-10

    Note over A,Q: So sánh với "current state" hôm nay<br/>(fold toàn bộ stream) để truy vết thay đổi
```

**Chú thích:** Temporal query = fold có điều kiện `occurredAt <= T`. Không cần snapshot cho query quá khứ (snapshot chỉ tối ưu cho "current state"). Đây là sức mạnh đặc trưng của ES — CRUD truyền thống không làm được mà không có audit table phức tạp.

### Sơ đồ 3 — So sánh data flow: CRUD vs Event Sourcing

```mermaid
flowchart TB
    subgraph CRUD["CRUD truyền thống"]
        direction LR
        C1[Command] -->|UPDATE| DB1[(State DB<br/>balance = 500)]
        DB1 -->|SELECT| Read1[Read API]
        Note1["Mất quá khứ:<br/>không biết balance từng là bao nhiêu"]
    end

    subgraph ES["Event Sourcing"]
        direction LR
        C2[Command] -->|append| Log[(Event Log<br/>append-only)]
        Log -->|fold| State2[State hiện tại<br/>= cache]
        Log -->|fold tới T| Past2[State quá khứ]
        Log -->|subscribe| Proj2[Read models]
        Note2["Giữ sự thật:<br/>replay được mọi thời điểm"]
    end

    style CRUD fill:#5f1e1e,stroke:#d94a4a,color:#fff
    style ES fill:#1e3a5f,stroke:#4a90d9,color:#fff
```

**Chú thích:** CRUD ghi đè state — mỗi UPDATE là một lần **phá hủy** thông tin quá khứ. ES append sự thật — state chỉ là view có thể rebuild. Chi phí: ES phải duy trì projection + snapshot; CRUD phải duy trì audit table riêng nếu cần compliance.

### Sơ đồ 4 — Event stream + Snapshot (SVG/HTML-CSS concept)

```
Event stream:  v1 ─ v2 ─ v3 ─ v4 ─ v5 ─ v6 ─ v7 ─ v8 ─ v9 ─ v10
                                        ▲
                                        │
                                   Snapshot@v5
                                   (State@v5 lưu sẵn)

Rehydrate hiện tại:
   Snapshot@v5 ──► replay v6..v10  =  5 events  (O(5))

Không có snapshot:
   replay v1..v10  =  10 events  (O(10))

Khi stream dài 100.000 events, snapshot mỗi 100:
   rehydrate chỉ ≤ 100 events  (O(100) thay vì O(100.000))
```

**Chú thích:** Snapshot cắt bớt số event phải replay. Trade-off: snapshot có thể stale (nếu snapshot service chết) → phải validate bằng version/hash; fallback là replay toàn bộ khi snapshot corrupt.

### Sơ đồ 5 — Schema event store (erDiagram)

```mermaid
erDiagram
    EVENTS {
        string stream_id PK
        bigint version
        string event_id UK
        string type
        jsonb payload
        timestamp occurred_at
        timestamp recorded_at
        string previous_hash
    }
    SNAPSHOTS {
        string stream_id PK
        bigint version
        jsonb state
        timestamp taken_at
        string state_hash
    }
    PROJECTION_CHECKPOINTS {
        string projection_name PK
        bigint last_position
        timestamp updated_at
    }

    EVENTS ||--o{ SNAPSHOTS : "snapshot at version"
    EVENTS ||--|| PROJECTION_CHECKPOINTS : "consumed by"
```

**Chú thích:**
- `UNIQUE(stream_id, version)` đảm bảo thứ tự và chống duplicate.
- `previous_hash` tạo hash chain — phát hiện log bị sửa (tamper-evidence).
- `occurredAt` (event time) vs `recordedAt` (record time) — phân biệt "khi nào sự kiện xảy ra" và "khi nào được lưu" — quan trọng cho temporal query chính xác (xem Part 8).
- `PROJECTION_CHECKPOINTS` lưu vị trí cuối cùng mỗi projection đã xử lý → recovery sau crash.

---

## PART 7 – Real-World Engineering

### Tình huống chính — Ngân hàng / ví điện tử (fintech)

**Yêu cầu:**

- Audit trail bất biến theo luật thanh toán (PCI-DSS, NHNN).
- Đối chiếu sao kê: tổng giao dịch = thay đổi số dư.
- Truy vấn "số dư tại 23:59 ngày 31/12" cho báo cáo thuế.

**Thiết kế:**

- Aggregate `LedgerAccount`, stream per account (`ledger-<accountId>`).
- Events: `MoneyPosted`, `HoldPlaced`, `HoldReleased`, `FeeCharged`, `AdjustmentMade`.
- Projections:
  - `available_balance` (cho API `GET /balance`).
  - `statement_pdf` (render sao kê theo tháng).
  - `daily_aggregate` (analytics).
- Snapshot mỗi 100 event.
- **Nightly reconciliation job**: `SUM(events của ngày) == projection.balance cuối ngày` — nếu lệch → alert.

**Số liệu vận hành mẫu (workload minh họa):**

- Stream trung bình 5.000 event/năm (user active).
- Snapshot mỗi 50 event → rehydrate ≤ 50 event/command.
- Projection lag SLO < 500ms (p99).
- Reconciliation chạy 02:00 hàng đêm, phát hiện lệch < 0.01% trong 6 tháng vận hành.

**Bài học:**

- Reconciliation tự động là **bằng chứng sống** rằng read model đúng — không thể thiếu.
- Snapshot policy phải dựa trên số liệu thực (p99 rehydrate time), không đoán.
- Event schema phải có `currency` ngay từ đầu — thêm sau rất đau (xem Part 8).

### Tình huống phụ — E-commerce Order

Aggregate `Order` với events: `OrderPlaced → OrderConfirmed → Shipped → Delivered → Returned`.

- Cho phép trả lời "đơn hàng đang ở trạng thái nào lúc X".
- Chống double-ship: command `Ship` kiểm tra invariant `status != Shipped` trên state rehydrated.
- Projection `orders_by_status` cho dashboard vận hành.

### Tình huống phụ — Game leaderboard / IoT telemetry

- Leaderboard: events `ScoreSubmitted` → projection `top_100` (sorted set Redis).
- IoT: events `SensorReading` theo time window → projection `hourly_average`.

Cả hai đều hưởng lợi từ temporal query: "top 100 lúc 14:00 hôm qua".

---

## PART 8 – Failure Scenarios

Mỗi scenario: **symptoms → root cause → detection → mitigation**.

### 1. Event schema evolution

- **Symptoms:** projection cũ crash khi gặp field mới; hoặc đọc event v1 thiếu field bắt buộc.
- **Root cause:** thêm/bỏ field mà không có chiến lược migration.
- **Detection:** consumer crash rate tăng sau deploy; schema registry compatibility check trong CI.
- **Mitigation:**
  - **Upcaster**: component nâng event v1 → v2 lúc đọc (transform, thêm default).
  - **Versioned event type**: `MoneyPosted.v1`, `MoneyPosted.v2` — handler hỗ trợ cả 2.
  - **Forward-compatible schema**: ignore unknown fields (JSON, Protobuf).
  - Quy trình: thêm field optional trước → migrate producer → migrate consumer → xóa field cũ.

### 2. Handler không deterministic

- **Symptoms:** rehydrate 2 lần ra state khác nhau; test replay fail.
- **Root cause:** dùng `Instant.now()`, `Math.random()`, gọi API trong `apply()`.
- **Detection:** unit test `rehydrate_isDeterministic` fail; production reconciliation lệch.
- **Mitigation:**
  - **Nghiêm cấm** I/O/random/clock trong `apply`.
  - Tách "quyết định" (dùng clock, gọi API) khỏi "apply" (pure).
  - `occurredAt` ghi vào event **lúc emit** (trong command handler), không phải lúc apply.

### 3. Poison event / projection crash

- **Symptoms:** projection dừng giữa chừng, lag phình, 1 partition đứng yên.
- **Root cause:** event malformed (schema sai, null field bắt buộc) → handler throw mỗi lần retry.
- **Detection:** crash loop alert; `retry_count` vượt ngưỡng; lag spike đơn lẻ.
- **Mitigation:**
  - Retry có giới hạn (3 lần) → **DLQ** + alert.
  - Checkpoint `last_position` để resume.
  - Projection phải **idempotent** (dùng `eventId` làm key).
  - Sau khi fix code/schema → `replayDlq()`.

### 4. Lost update / concurrent command

- **Symptoms:** 2 giao dịch cùng version → một giao dịch mất.
- **Root cause:** không dùng optimistic concurrency.
- **Detection:** metric `concurrency_exception_rate`.
- **Mitigation:**
  - `expectedVersion` khi append → `ConcurrencyException` nếu lệch.
  - Retry command: re-rehydrate rồi decide lại (đảm bảo quyết định dựa trên state mới nhất).
  - Nếu retry mù quáng → circuit breaker + user feedback.

### 5. Stream dài / snapshot hỏng

- **Symptoms:** rehydrate chậm (p99 > 1s), command timeout.
- **Root cause:** stream quá dài, snapshot corrupt hoặc stale.
- **Detection:** metric `rehydration_time_p99`; snapshot hash mismatch.
- **Mitigation:**
  - Snapshot mỗi N event (50–100), validate bằng hash.
  - Fallback: replay toàn bộ nếu snapshot corrupt.
  - Hot aggregate → tách theo time window.

### 6. GDPR "right to be forgotten"

- **Symptoms:** yêu cầu xóa dữ liệu cá nhân nhưng event log bất biến.
- **Root cause:** PII trong payload event.
- **Detection:** scan payload schema cho PII field.
- **Mitigation:**
  - **Pseudonymization**: chỉ lưu `customerId` hash, PII thật ở store riêng (encrypted).
  - **Crypto-shredding**: mã hóa payload bằng key per-user; khi xóa → xóa key → payload thành rác không giải mã được.
  - **Tombstone event**: emit `PersonalDataErased` → projection redact.
  - Thiết kế từ đầu: tách PII ra khỏi event payload.

### 7. Event store là single point of failure

- **Symptoms:** event store down → toàn bộ write path chết.
- **Root cause:** kiến trúc phụ thuộc 1 nguồn sự kiện.
- **Detection:** health check, replication lag.
- **Mitigation:**
  - WAL replication (Postgres synchronous standby).
  - Backup log ra object storage (S3) hàng giờ.
  - Checksum hàng ngày phát hiện corruption.
  - Multi-region replication cho critical system.

### 8. Projection drift (read model sai so với replay)

- **Symptoms:** read model báo balance khác với replay từ event store.
- **Root cause:** projection bug, race condition, hoặc event mất.
- **Detection:** reconciliation job định kỳ.
- **Mitigation:**
  - Reconciliation tự động (Part 7).
  - Rebuild read model từ zero khi nghi ngờ.
  - Alert khi drift > threshold.

**Cách phát hiện tổng hợp:**

- Metrics: `projection_lag`, `concurrency_exception_rate`, `rehydration_time_p99`, `reconciliation_mismatch_count`.
- Alert: lag > SLO, mismatch > 0, rehydration p99 > 1s.

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh các kiến trúc

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|---|---|---|---|---|---|---|
| **CRUD truyền thống** | Đơn giản, quen thuộc; read-your-write ngay | Mất audit, không time-travel; sửa lịch sử khó truy vết | Thấp | Nhanh cho OLTP đơn giản | Thấp | Hệ thống CRUD thông thường, dữ liệu ít thay đổi/history không quan trọng |
| **Event Sourcing "pure"** | Audit hoàn chỉnh, time-travel, debug dễ | Phức tạp, schema evolution khó, team cần kỷ luật cao | Cao | Append nhanh (sequential I/O); read cần projection | Cao (nhiều thành phần: projection, snapshot, outbox) | Ledger, tuân thủ, domain có nhiều trạng thái theo thời gian |
| **CQRS + ES** (write ES, read DB) | Best of both: query mạnh + history đầy đủ | Eventual consistency, 2 model phải giữ đồng bộ | Cao | Tách biệt scale read/write | Cao | Hệ thống đọc nhiều, history quan trọng (kết hợp bài 39 + 40) |
| **ES + snapshot hybrid** | Giữ ES, sửa performance | Snapshot staleness, thêm store | Trung bình–cao | Rehydrate O(delta) | Trung bình | Stream dài (>10k event) |
| **CRUD + audit table** (DB trigger) | Ít thay đổi kiến trúc | Audit kém chính thức, không replay được domain logic | Thấp | Bằng CRUD | Thấp | Cần audit tối giản, không cần time-travel |
| **Temporal database** (bitemporal) | Query theo 2 trục thời gian (event time vs system time) trong SQL | Lock-in, vẫn không replay được decision | Trung bình | Query mạnh nhưng lưu 2 version | Trung bình | Cần bitemporal reporting mà không muốn toàn bộ ES |

### Ghi chú quyết định

> **"ES không phải silver bullet — chi phí thật nằm ở schema evolution và operational complexity."**
>
> Chỉ dùng ES khi:
> 1. **Audit trail bất biến** là yêu cầu pháp lý/nghiệp vụ (fintech, y tế, chính phủ).
> 2. **Temporal query** là use-case chính ("cho tôi xem trạng thái tại T").
> 3. **Domain có nhiều trạng thái theo thời gian** và cần replay để debug/analyze.
> 4. Team **sẵn sàng kỷ luật** về schema evolution, deterministic handler, reconciliation.
>
> Nếu không — CRUD + audit table (hoặc CQRS không ES) vẫn đúng.

---

## PART 10 – Hands-on Labs

### Lab 1 — Xây Event Store tối giản + Payment aggregate (Java 17, ~45')

**Problem:** Dựng lại ví dụ payment với optimistic concurrency, đảm bảo invariant và deterministic rehydrate.

**Requirements:**

- `EventStore` interface + `InMemoryEventStore` (dùng `ConcurrentHashMap`).
- `PaymentAccount` với invariant: số dư ≥ 0, hold ≤ limit.
- `ConcurrencyException` khi append version sai.
- Demo main: deposit, withdraw, hold, conflict.

**Starter code:**

```java
// lab1_starter.java — chạy: java lab1_starter.java
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

record DomainEvent(String eventId, String streamId, long version, Instant occurredAt, String type, String payloadJson) {}

class ConcurrencyException extends RuntimeException {
    ConcurrencyException(String msg) { super(msg); }
}

interface EventStore {
    void append(String streamId, long expectedVersion, List<DomainEvent> events);
    List<DomainEvent> readAll(String streamId);
}

class InMemoryEventStore implements EventStore {
    private final Map<String, List<DomainEvent>> streams = new ConcurrentHashMap<>();

    @Override
    public void append(String streamId, long expectedVersion, List<DomainEvent> events) {
        // TODO(1): check version, append atomically, throw ConcurrencyException nếu lệch
        throw new UnsupportedOperationException("TODO");
    }

    @Override
    public List<DomainEvent> readAll(String streamId) {
        return List.copyOf(streams.getOrDefault(streamId, List.of()));
    }
}

class PaymentAccount {
    private String id;
    private long balanceCents;
    private long holdCents;
    private long holdLimitCents = 10_000_000;
    private long version;

    public PaymentAccount(String id) { this.id = id; }

    // TODO(2): apply(event) — pure function, cập nhật state theo event type
    public void apply(DomainEvent e) {
        throw new UnsupportedOperationException("TODO");
    }

    // TODO(3): rehydrate(id, events) — fold toàn bộ stream
    public static PaymentAccount rehydrate(String id, List<DomainEvent> events) {
        throw new UnsupportedOperationException("TODO");
    }

    // TODO(4): deposit/withdraw/placeHold — validate rồi EMIT event, KHÔNG mutate
    public List<DomainEvent> deposit(long amountCents) {
        throw new UnsupportedOperationException("TODO");
    }

    public long balance() { return balanceCents; }
    public long version() { return version; }
}

public class lab1_starter {
    public static void main(String[] args) {
        var check = new Object() {
            int pass = 0, fail = 0;
            void run(String name, boolean cond) {
                System.out.println((cond ? "PASS" : "FAIL") + ": " + name);
                if (cond) pass++; else fail++;
            }
        };

        EventStore store = new InMemoryEventStore();
        String sid = "acc-1";

        // Test A: append_then_rehydrate_sameState
        PaymentAccount a1 = PaymentAccount.rehydrate(sid, store.readAll(sid));
        var evts = a1.deposit(1_000_000);
        store.append(sid, a1.version(), evts);
        for (var e : evts) a1.apply(e);
        PaymentAccount a2 = PaymentAccount.rehydrate(sid, store.readAll(sid));
        check.run("append_then_rehydrate_sameState", a1.balance() == a2.balance());

        // Test B: withdrawOverBalance_rejected
        try {
            a1.withdraw(2_000_000);
            check.run("withdrawOverBalance_rejected", false);
        } catch (IllegalStateException ex) {
            check.run("withdrawOverBalance_rejected", true);
        }

        // Test C: twoWritersSameVersion_oneWins
        PaymentAccount w1 = PaymentAccount.rehydrate(sid, store.readAll(sid));
        PaymentAccount w2 = PaymentAccount.rehydrate(sid, store.readAll(sid));
        store.append(sid, w1.version(), w1.deposit(100_000));
        boolean conflictCaught = false;
        try {
            store.append(sid, w2.version(), w2.deposit(200_000));
        } catch (ConcurrencyException ex) {
            conflictCaught = true;
        }
        check.run("twoWritersSameVersion_oneWins", conflictCaught);

        System.out.println("\n" + check.pass + "/3 assertions xanh");
        System.exit(check.fail == 0 ? 0 : 1);
    }
}
```

**Tasks:**

1. Implement `append` với check version (dùng `synchronized` per-stream hoặc `ConcurrentHashMap.compute`).
2. Implement `apply` — pure function, switch theo event type.
3. Implement `rehydrate` — fold bằng vòng lặp.
4. Implement `deposit`/`withdraw`/`placeHold` — validate rồi emit event.

**Test cases:**

| # | Case | Expected |
|---|---|---|
| A | Append rồi rehydrate | State bằng nhau |
| B | Withdraw quá số dư | Throw `IllegalStateException` |
| C | 2 writer cùng version | 1 thành công, 1 throw `ConcurrencyException` |

**Expected behavior:** Conflict append bị từ chối với version mong đợi.

**Hints:**

- State **chỉ** đổi trong `apply` — không mutate từ command handler.
- `synchronized` toàn cục không cần — chỉ lock per-stream khi append.
- Event `occurredAt` dùng `Instant.now()` trong command handler, không phải trong `apply`.

**Acceptance:** 3/3 test xanh; không dùng `synchronized` toàn cục.

**Extension:** Thêm `MoneyHoldPlaced`/`MoneyHoldReleased` và test hold limit.

### Lab 2 — Projection + Time-travel query (TypeScript/Node.js, ~40')

**Problem:** Dựng read model `daily_balance` và trả lời "số dư tại thời điểm T".

**Requirements:**

- Fold events theo `occurredAt <= T`.
- Idempotency: re-project không nhân đôi.
- Checkpoint position.

**Starter code:**

```typescript
// lab2_starter.ts — chạy: npx tsx lab2_starter.ts
interface DomainEvent {
  eventId: string;
  streamId: string;
  version: number;
  occurredAt: string;
  type: string;
  payload: { amount: number };
}

const events: DomainEvent[] = [
  // TODO: tạo 10-15 events với timestamps rải rác
];

// TODO(1): getStateAt(streamId, isoTimestamp) — fold events <= T
function getStateAt(streamId: string, isoTimestamp: string): { balance: number; hold: number } {
  throw new Error("TODO");
}

// TODO(2): Incremental projector với idempotency
class BalanceProjector {
  private processed = new Set<string>();
  private state = new Map<string, { balance: number; hold: number }>();

  apply(e: DomainEvent): void {
    throw new Error("TODO");
  }

  current(streamId: string) {
    return this.state.get(streamId) ?? { balance: 0, hold: 0 };
  }
}

// ===== Test harness =====
let pass = 0, fail = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}`);
  cond ? pass++ : fail++;
};

// Test A: getStateAt_beforeFirstEvent_returnsInitial
const before = getStateAt("acc-1", "2020-01-01T00:00:00Z");
check("getStateAt_beforeFirstEvent_returnsInitial", before.balance === 0 && before.hold === 0);

// Test B: reproject_twice_sameResult
const proj = new BalanceProjector();
for (const e of events) proj.apply(e);
const s1 = proj.current("acc-1");
for (const e of events) proj.apply(e);
const s2 = proj.current("acc-1");
check("reproject_twice_sameResult", s1.balance === s2.balance && s1.hold === s2.hold);

// Test C: stateAt_equalsFoldOfPrefix
const T = "2026-02-10T00:00:00Z";
const atT = getStateAt("acc-1", T);
const prefix = events.filter(e => e.occurredAt <= T);
const proj2 = new BalanceProjector();
for (const e of prefix) proj2.apply(e);
const manual = proj2.current("acc-1");
check("stateAt_equalsFoldOfPrefix", atT.balance === manual.balance && atT.hold === manual.hold);

console.log(`\n${pass}/3 assertions xanh`);
process.exit(fail === 0 ? 0 : 1);
```

**Tasks:**

1. Tạo 10–15 events mẫu với timestamps rải rác trong 2026.
2. Implement `getStateAt` — fold events có `occurredAt <= T`.
3. Implement `BalanceProjector.apply` — idempotent dùng `eventId`.
4. In bảng so sánh balance tại 3 mốc thời gian.

**Test cases:**

| # | Case | Expected |
|---|---|---|
| A | `getStateAt` trước event đầu | Returns initial (0, 0) |
| B | Re-project 2 lần | Cùng kết quả (idempotent) |
| C | `getStateAt(T)` = fold prefix `<= T` | Bằng nhau |

**Acceptance:** Chạy `npx tsx lab2_starter.ts` in đúng 3 mốc; 3/3 test pass.

**Extension:** Projection thứ hai `transaction_count_by_day` trên cùng event log (minh họa multi-projection).

### Lab 3 (gần production) — Schema evolution + snapshot + reconciliation (Java 17, ~50')

**Problem:** Hệ thống ledger có 200k event/stream; projection cũ đang dùng `MoneyPosted.v1`; cần nâng schema sang `v2` (thêm `currency`) mà không downtime, và đối chiếu tự động.

**Requirements:**

- Upcaster v1 → v2 khi đọc.
- Snapshot mỗi 100 event, validate bằng version.
- Nightly reconciliation job: `SUM(events) == readModel.balance`, log mismatch.

**Tasks:**

1. Viết `Upcaster.upcast(raw)` — nếu event type là `MoneyPosted.v1`, thêm `currency: "VND"`.
2. Viết `SnapshotStore.loadOrFullReplay` — load snapshot nếu có và validate hash; fallback replay toàn bộ.
3. Viết `ReconciliationJob` chạy được với data mẫu; alert khi lệch.

**Starter code:**

```java
// lab3_starter.java — chạy: java lab3_starter.java
import java.util.*;

record RawEvent(String type, Map<String, Object> payload) {}

// TODO(1): Upcaster — nâng v1 → v2
class Upcaster {
    public RawEvent upcast(RawEvent e) {
        if (e.type().equals("MoneyPosted.v1")) {
            // TODO: thêm currency: "VND" vào payload, đổi type thành "MoneyPosted.v2"
            throw new UnsupportedOperationException("TODO");
        }
        return e;
    }
}

// TODO(2): SnapshotStore với validate hash
class SnapshotStore {
    record Snapshot(long version, Map<String, Object> state, String hash) {}
    private final Map<String, Snapshot> store = new HashMap<>();

    public void save(String streamId, long version, Map<String, Object> state) {
        String hash = computeHash(version, state);
        store.put(streamId, new Snapshot(version, state, hash));
    }

    public Optional<Snapshot> load(String streamId) {
        // TODO: load và validate hash — nếu sai, trả về empty
        throw new UnsupportedOperationException("TODO");
    }

    private String computeHash(long version, Map<String, Object> state) {
        return Integer.toHexString((version + "" + state.toString()).hashCode());
    }
}

// TODO(3): ReconciliationJob
class ReconciliationJob {
    public record Mismatch(String streamId, long expected, long actual) {}

    public List<Mismatch> reconcile(
        Map<String, List<RawEvent>> eventsByStream,
        Map<String, Long> readModelBalances
    ) {
        // TODO: fold events → so sánh với readModelBalances → trả về mismatches
        throw new UnsupportedOperationException("TODO");
    }
}

public class lab3_starter {
    public static void main(String[] args) {
        var check = new Object() {
            int pass = 0, fail = 0;
            void run(String name, boolean cond) {
                System.out.println((cond ? "PASS" : "FAIL") + ": " + name);
                if (cond) pass++; else fail++;
            }
        };

        // Test A: upcast_v1_addsDefaultCurrency
        Upcaster up = new Upcaster();
        RawEvent v1 = new RawEvent("MoneyPosted.v1", Map.of("amount", 100_000));
        RawEvent v2 = up.upcast(v1);
        check.run("upcast_v1_addsDefaultCurrency",
            v2.type().equals("MoneyPosted.v2") && v2.payload().get("currency").equals("VND"));

        // Test B: snapshot_replay_equivalent_to_fullReplay
        SnapshotStore ss = new SnapshotStore();
        ss.save("acc-1", 50, Map.of("balance", 5_000_000L));
        var snap = ss.load("acc-1");
        check.run("snapshot_replay_equivalent_to_fullReplay", snap.isPresent());

        // Test C: tamperedPayload_detectedByReconciliation
        ReconciliationJob job = new ReconciliationJob();
        Map<String, List<RawEvent>> events = Map.of(
            "acc-1", List.of(new RawEvent("MoneyPosted.v2", Map.of("amount", 1_000_000, "currency", "VND")))
        );
        Map<String, Long> readModel = Map.of("acc-1", 999_999L); // sai!
        var mismatches = job.reconcile(events, readModel);
        check.run("tamperedPayload_detectedByReconciliation", !mismatches.isEmpty());

        System.out.println("\n" + check.pass + "/3 assertions xanh");
        System.exit(check.fail == 0 ? 0 : 1);
    }
}
```

**Expected behavior:**

- Replay 200k event (giả lập) dùng snapshot → chỉ < 100 event rehydrate.
- Upcast v1 làm projection không crash.
- Khi tiêm 1 event bị sửa (dùng test fixture), reconciliation báo mismatch.

**Test cases:**

| # | Case | Expected |
|---|---|---|
| A | `upcast` v1 | Thêm `currency: "VND"`, đổi type thành v2 |
| B | Snapshot load | Present và hash đúng |
| C | Reconciliation với readModel sai | Mismatch detected |

**Acceptance:** 3/3 test pass; viết doc ngắn (5 dòng) ghi "khi nào cần upcaster vs event versioning".

**Extension:** Thay payload JSON bằng Avro/Protobuf với schema registry (nêu ý tưởng, không code).

---

## PART 11 – Staff Engineer Perspective

> Thảo luận theo level — không phải checklist cứng.

**Senior cần gì:**

- Chạy được ES đúng: invariant trong aggregate, optimistic concurrency, projection idempotent, hiểu eventual consistency.
- Biết viết test replay determinism (`rehydrate_isDeterministic`).
- Debug được projection lag: đọc metric, xác định do throughput hay poison, biết khi nào rebuild từ zero.

**Staff cần sâu hơn:**

- **Chiến lược schema evolution**: upcaster vs versioned event types vs event-upcasting pipeline — chọn dựa trên tần suất thay đổi và số lượng consumer.
- **Snapshot policy bằng số liệu**: đo p99 rehydrate time, chọn N (50, 100, 500) dựa trên SLO, không đoán.
- **Chọn event store**: Postgres append-only (đơn giản, quen) vs EventStoreDB (tối ưu, nhưng cần học) vs Kafka (throughput cao, nhưng không phải event store chuyên biệt) — chi phí vận hành, backup, retention.
- **Operational runbook**: rebuild projection, DLQ, reconciliation; tích hợp với bài 39 (outbox pattern, delivery guarantee).
- **Migration strategy**: thêm ES song song với CRUD cũ → dual-write → shadow read (đọc 2 nơi, log diff) → cutover.

**Principal quan tâm chiến lược:**

- **ES có phải capability cốt lõi của tổ chức không?** Audit/tính toán tiền = yes; CRUD content = no. Không phải mọi domain cần ES.
- **Chi phí team learning curve**: ES đòi hỏi kỷ luật cao (deterministic handler, schema governance, reconciliation). Team nhỏ, turnover cao → cân nhắc kỹ.
- **Quyết định "mỗi Bounded Context có nên ES riêng hay dùng chung event store"** (liên hệ bài 41): chung thì dễ integrate, riêng thì decouple tốt hơn — trade-off organizational.
- **Data governance**: retention (lưu event bao lâu?), GDPR (crypto-shredding?), immutable log compliance (luật pháp yêu cầu gì?).
- **Buy vs build**: EventStoreDB/Axon Framework/Spring Modulith vs tự viết — chi phí vendor lock-in vs chi phí vận hành.
- **TCO**: read-model storage (3× data), rebuild infra, on-call cho lag/DLQ — tất cả phải nằm trong business case.

**Quyết định kiến trúc tiêu biểu:**

*"Chúng ta có cần Event Sourcing không, hay chỉ cần audit table?"*

- ES win khi: audit bất biến là yêu cầu pháp lý, temporal query là use-case chính, team sẵn sàng kỷ luật.
- Audit table win khi: cần compliance tối giản, không cần replay, team chưa sẵn sàng.
- Cân nhắc **chi phí tổ chức và on-call**, không chỉ kỹ thuật: ai sở hữu upcaster? ai chịu trách nhiệm reconciliation SLO?

### Case study đa-team: NovaPay — chuyển ledger sang Event Sourcing hay chỉ cần audit table?

**Scenario** (mô phỏng, số liệu minh hoạ): NovaPay — ví điện tử Series B, 75 kỹ sư, 5 team. Core ledger đang là Postgres CRUD + audit table (append-only trigger). Quý trước: **2 incident reconciliation lệch** (sai số 47 triệu đồng, phát hiện sau 2 ngày), dispute resolution trung bình **3 ngày** (tra log rải rác 4 service), regulator yêu cầu audit trail 24 tháng và **quarterly audit**. Tết Nguyên đán còn 10 tuần, freeze deploy 2 tuần trước Tết. Câu hỏi đặt lên bàn: *"Chuyển ledger sang Event Sourcing, hay chỉ cần audit table?"* — thuộc về Principal vì nó ràng buộc ít nhất 4 team với deadline, budget và risk tolerance khác nhau.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Ledger / Core** | 11 eng | Dispute query nhanh, reconciliation tự động | "ES đi anh — mỗi dispute mất 3 ngày tra log" |
| **Risk & Fraud** | 7 eng | Replay toàn lịch sử train model | "Cần log bất biến, nhưng CDC từ Postgres là đủ" |
| **Platform / Infra** | 9 eng | On-call 24/7, đã 3 stack | "Đừng thêm event store mới trước Tết" |
| **Compliance / Legal** | 2 eng + legal | Audit trail 24 tháng, regulator quarterly | "Bất biến là bắt buộc — cái gì cũng được miễn là giữ được" |
| **Mobile / Checkout** | 8 eng | Latency p99 < 200ms, freeze sau Tết | "Ledger chậm = app chậm, đừng đụng" |
| **Finance** | — | Chi phí storage (ES ~3× data) | "Chưa approve opex mới" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| ES hay audit table | Ledger: ES để temporal query cho dispute | Platform: audit table đủ, không thêm stack | Chưa ai quantify giá trị dispute + chi phí status quo |
| Timeline | Ledger: xong trước Tết để dispute nhanh | Platform: freeze 2 tuần trước Tết, migrate Q1 | Deadline business vs bandwidth vận hành |
| Scope migrate | Risk: replay mọi stream cho ML | Mobile: chỉ ledger, đừng đụng read path | Migrate = rủi ro cho team không được lợi gì |
| Budget / storage | Ledger: ES = ~3× storage | Finance: opex storage mới chưa approve | Chưa tính TCO 3 năm, chỉ nhìn chi phí tháng |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team → bắt buộc RFC, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn ES hay audit table"* thành *"đáp ứng compliance + temporal query như thế nào"*, rồi tách thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Compliance baseline**: audit trail bất biến 24 tháng — bắt buộc, reversible (đổi implementation), chốt trong 1 tuần → audit table partitioned append.
   - (b) **Temporal query capability** cho dispute — reversible với feature flag, chốt trong Q1.
   - (c) **Migration path ledger sang ES đầy đủ** — one-way door, plan theo quarter, sau Tết.

   Gộp 3 quyết định có reversibility khác nhau thành 1 = deadlock. Tách ra: Compliance thắng ở (a), Ledger có đường đi ở (b), Platform giữ freeze ở (c).
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Mobile bị đụng read path, Platform bị đụng on-call) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Compliance 30% · TCO 3 năm 25% · Dispute latency 20% · Ops burden 15% · Team velocity 10%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Chọn **ES trên Postgres append-only** (không mua EventStoreDB) — Ledger đạt temporal query, Platform không thêm stack mới, Finance TCO thấp nhất.
   - Compliance: audit table giữ nguyên làm read model cho regulator export — có ADR ghi rõ.
   - Migration: dual-write từ tuần 3 sau Tết → shadow read 4 tuần → cutover (chiến lược ở mục Staff phía trên).
   - Revisit sau 6 tháng. **Kill criteria**: p99 ledger write > 250ms HOẶC storage > $3K/tháng → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Audit table status quo | B: ES Postgres append-only | C: EventStoreDB |
|---|---|---|---|---|
| Compliance 24 tháng | 30% | 3/5 | 5/5 | 5/5 |
| TCO 3 năm | 25% | 3/5 | 5/5 | 2/5 |
| Dispute latency | 20% | 1/5 | 4/5 | 4/5 |
| Ops burden | 15% | 4/5 | 3/5 | 3/5 |
| Team velocity (không freeze lâu) | 10% | 5/5 | 3/5 | 2/5 |
| **Weighted total** | **100%** | **2.95** | **4.30** | **3.45** |

```mermaid
flowchart TD
    A["Phát hiện: dispute 3 ngày<br/>+ 2 incident reconciliation/quý"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>Design doc 1 trang"]
    C --> D["Tách quyết định theo<br/>reversibility (a/b/c)"]
    D --> E["Consultation:<br/>affected teams +<br/>team sẽ MẤT lợi ích"]
    E --> F["Agree tiêu chí<br/>+ weighted scoring"]
    F --> G["TCO 3 năm<br/>+ sensitivity"]
    G --> H["RFC review 5 ngày<br/>silence = dissent"]
    H --> I["ADR Accepted<br/>+ revisit + kill criteria"]
    I --> J["Measure 6 tháng<br/>→ Revisit hoặc Supersede"]
    B -- "No" --> K["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau):**

- Dispute resolution: **3 ngày → 3.5 giờ** (median, time-travel query thay vì tra log 4 service).
- Reconciliation incident: **2/quý → 0** (6 tháng không incident lệch).
- Trả lời regulator audit: **4 ngày → 6 giờ** (export read model có sẵn).
- Storage: **+1.8 TB = $1.8K/tháng** — trong kill criteria ($3K).
- p99 ledger write: **45ms → 62ms** — trong SLO 250ms; on-call Ledger: **2 → 0.5 lần/tuần**.
- Migration thực tế **3.2 eng-months** (dự toán 4) — under budget; 0 incident trong giai đoạn dual-write.

**Bài học cho Principal:**

- Câu hỏi *"ES hay audit table"* là một quyết định lớn bị gộp từ 3 quyết định có reversibility khác nhau — tách nó ra thì mỗi team thắng ở phần việc của mình.
- Chọn **implementation rẻ nhất đạt compliance** (Postgres append-only) thay vì mua platform tối ưu nhất — technology choice follow constraint, không follow hype.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan".

### Phân tích định lượng: TCO 3 năm · Cost of delay · ROI · Org metrics

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case study NovaPay làm ví dụ. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 3 phương án** (giả định: eng-month $15K, SRE/eng fully-loaded $165K/năm, loaded $85/giờ, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Audit table status quo | B: ES Postgres (chọn) | C: EventStoreDB |
|---|---|---|---|
| Infra / license | $43,200 ($1.2K/tháng) | $64,800 ($1.8K/tháng, +1.8TB) | $172,800 ($4.8K/tháng license) |
| Nhân sự vận hành | $297,000 (0.6 FTE: dispute tra tay + reconciliation manual) | $123,750 (0.25 FTE) | $198,000 (0.4 FTE — học stack mới) |
| Migration / training | $15,000 (audit partition) | $60,000 (4 eng-months) | $120,000 (8 eng-months + training) |
| Chi phí ẩn *(ước lượng, confidence thấp–trung bình)* | $234,000 (incident business $48K/năm + dispute penalty $30K/năm) | $40,000 (rebuild infra + overprovision) | $60,000 (exit provision) |
| **TCO 3 năm** | **$589,200** | **$288,550** | **$550,800** |

*Cách ước lượng ops 0.6 FTE của A (không phải đoán):* dispute tra log 60/năm × 1.5 ngày = 90 eng-days + reconciliation 8/năm × 5 ngày = 40 eng-days → 130 ngày ≈ 0.6 FTE/năm. Đây là lý do "audit table miễn phí" là ảo tưởng — nó rẻ về license nhưng đắt về lao động.

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Audit table | B: ES Postgres | Winner |
|---|---|---|---|
| Base case | $589,200 | $288,550 | B (+$300,650) |
| Chi phí ẩn A chỉ 50% | $472,200 | $288,550 | B (+$183,650) |
| Storage B ×1.5 (+$32.4K) | $589,200 | $320,950 | B (+$268,250) |
| Migration B overrun ×2 (8 eng-months) | $589,200 | $348,550 | B (+$240,650) |
| Ẩn A = 25% **VA** B cần 0.5 FTE (đội chưa đủ kỹ năng) | $413,700 | $412,300 | B (gần hòa — cờ vàng) |
| Ẩn A = 25% **VA** 0.5 FTE **VA** migration ×2 | $413,700 | $472,300 | **A** — điểm break của quyết định |

**Break-even point:** B chỉ thua A khi **CẢ ba sai lệch xấu cùng lúc** (chi phí ẩn A rơi 75%, team cần 0.5 FTE thay vì 0.25, migration overrun ×2). Với base case, B thắng kể cả khi chi phí ẩn A = $0 ($288,550 < $297,000 + $15,000 + $43,200 = $355,200). Kết luận đưa vào ADR: *"Phương án B robust với mọi sai lệch đơn lẻ; chỉ thua khi 3 biến số xấu cùng lúc — xác suất đó chấp nhận được, mitigate bằng spike 1 tuần verify FTE estimate, revisit date sẽ bắt."*

**Bước 3 — Cost of delay (CoD): giá của việc KHÔNG quyết định:**

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---|---|---|
| Dispute vẫn tra log 3 ngày | **$1,200** | 60 dispute/năm ÷ 52 × 1.5 ngày × 8h × $85 |
| Incident reconciliation vẫn xảy ra | **$1,400** | 8 incident/năm × $9,000 business cost ÷ 52 |
| Regulator audit prep vẫn thủ công | **$200** | 4 lần/năm × 3 ngày × 8h × $85 ÷ 52 |
| **Tổng CoD** | **≈ $2,800/tuần** | Cộng lại; confidence: medium — mọi thành phần là ước lượng đã publicize giả định |

**Điều CoD giải thích:**

- Còn **10 tuần** tới Tết → delay tối đa của việc *không quyết* ≈ **$28K**, cộng rủi ro freeze: migration lọt vào window freeze = trôi sang Q+1.
- **Chốt sớm 2 tuần = tiết kiệm ~$5.6K** — trong khi toàn bộ consultation (6 team × 1.5h × $85) chỉ tốn **$765**. Tức chi phí tham vấn = 14% CoD của 2 tuần trì hoãn: *tham vấn là khoản đầu tư rẻ nhất trong cả quyết định này*.
- Ngược lại: nếu RFC trôi 4 tuần không chốt vì thiếu decider → mất **$11.2K** = *lỗi process, không phải lỗi kỹ thuật*.

**Bước 4 — ROI của chính việc đầu tư ES** (Principal phải defend cả "tại sao phải chi $60K migration"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** migration amortized + training | −$25,000 | ($60K + $15K) ÷ 3 năm |
| **Ops labor:** 0.6 → 0.25 FTE | +$57,750 | 0.35 FTE × $165K (bảng TCO) |
| **Dispute penalty/compensation giảm** | +$30,000 | 60 dispute × $500/trận |
| **Incident business cost −75%** | +$36,000 | $48K/năm × 75% tránh được |
| **Audit prep + onboarding nhanh hơn** | +$19,000 | $8K (4 audit × 3 ngày) + $11K (8 hire × 2 ngày) |
| **Net benefit / ROI** | **+$117,750/năm · ROI ≈ 4.7×** | Payback ≈ 6 tháng ($75K ÷ $142.75K gross) |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–50%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là khung dùng ở Lesson 44 (standardize infrastructure) và Lesson 49 (tech debt ROI) — cùng một chuỗi: TCO → sensitivity → break-even → kill criteria.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

ES practice chỉ là "đồ chơi kỹ sư" nếu không measure. Baseline lấy từ 3 tháng trước khi migrate; "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả practice lẫn quyết định:

| Metric | Baseline (trước) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **Dispute resolution time** (median, phần tra log) | 3 ngày | ≤ 4 giờ | **3.5 giờ** | Ticket timestamp |
| **Reconciliation incident** / quý | 2 | 0 | **0** | Incident tracker |
| **Thời gian trả lời regulator audit** | 4 ngày | ≤ 1 ngày | **6 giờ** | Compliance log |
| **Incident do schema change break consumer** | 2/quý | 0 | **0** | CI contract test + incident tag |
| **Projection lag p99** (statement) | không track | ≤ 30s | **8s** | Metrics dashboard |
| **Chi phí vận hành ledger** | 0.6 FTE (status quo) | ≤ 0.3 FTE | **0.25 FTE** | Time tracking hàng quý |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Ledger duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số lượng event* (khuyến khích event rác) — thưởng theo dispute time ↓ và incident ↓. Chất lượng đo bằng *số dispute trả lời trong 1 giờ*, không bằng độ dài event log.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

### Template/framework: ES Readiness Scorecard + Migration Gates

Bullet "team cần kỷ luật" không chấm điểm được — Principal cần **artifact cụ thể** team copy-paste được ngay, chấm điểm được trước khi cam kết migration.

**Template A — ES Readiness Scorecard** (điền cho mỗi Bounded Context; 0 = không, 1 = một phần, 2 = rõ ràng):

```text
════════════════════════════════════════════════════════
EVENT SOURCING READINESS SCORECARD — điền cho mỗi domain
════════════════════════════════════════════════════════
Domain / Bounded Context: ____________________
Date: __/__   Owner: ________   Decider: ________

A. YÊU CẦU KINH DOANH (0–2 mỗi mục)
 1. Audit bất biến là yêu cầu pháp lý/compliance
 2. Temporal query ("state tại thời điểm T") là
    use-case thật, không phải "nice to have"
 3. Cần replay/debug bằng cách replay event
    (không chỉ log text)

B. KỶ LUẬT KỸ THUẬT (0–2 mỗi mục)
 4. Aggregate boundary đã rõ (invariant xác định được)
 5. Handler deterministic CÓ test replay
    (rehydrate_isDeterministic)
 6. Schema evolution có chủ (ai viết upcaster?)

C. VẬN HÀNH & TỔ CHỨC (0–2 mỗi mục)
 7. Projection lag có SLO + alert
 8. Reconciliation job có owner + runbook
 9. Team đã train / có ít nhất 1 người đã
    trải qua migration ES một lần
10. Storage + retention budget đã approve
    (kể cả GDPR/crypto-shred plan)

SCORE = tổng 0–20
 ≥ 16   → ES hợp lệ — mở RFC đa-team
          (decision ladder 6 bước)
 10–15  → hybrid: audit table + outbox/CDC,
          revisit sau 1 quý (bài 39)
 < 10   → ở lại CRUD; audit table partitioned
          là đủ — ghi ACCEPTED_RISK, revisit 6 tháng

KILL CRITERIA (bắt buộc khi score ≥ 16):
 p99 write > ____ms · storage > $__/tháng · lag p99 > ____s
Revisit date: __/__  (tối đa 6 tháng)
════════════════════════════════════════════════════════
```

*Scorecard NovaPay (minh hoạ):* Ledger/Core = **17/20** (thiếu mục 9 — chưa ai từng migrate ES) → đủ điều kiện RFC, kèm điều kiện training 1 người trước gate 2. Mobile app = **6/20** → ở lại CRUD, không cần bàn thêm.

**Template B — ES Migration Gates** (mở gate tiếp theo chỉ khi tick hết; dán vào PR description):

```text
ES MIGRATION GATES — mỗi gate có ROLLBACK Plan
────────────────────────────────────────────────────────
GATE 1 — DUAL-WRITE (CRUD vẫn là source of truth)
□ ES write p99 ≤ 2× CRUD p99
□ 0 divergence trong 7 ngày (reconciliation job)
□ Rollback = tắt flag dual-write (reversible)
□ Event schema đã qua registry + contract test

GATE 2 — SHADOW READ (đọc 2 nơi, log diff)
□ Diff rate < 0.01% trong 14 ngày
□ Runbook rebuild projection ĐÃ TEST một lần
□ DLQ + alert lag p99 đã cấu hình
□ Rollback = quay read path về CRUD

GATE 3 — CUTOVER (ES là source of truth)
□ Backup/restore đã test (point-in-time)
□ Compliance sign-off (audit export = 1 ngày)
□ ADR có: success metrics + revisit date
  + kill criteria (p99 / storage / lag)
□ On-call runbook: rebuild, DLQ, reconciliation
────────────────────────────────────────────────────────
Quy tắc: 1 gate = 1 PR review; skip gate = không
bao giờ — gate là "one-way door có cửa thoát".
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Score < 10 · 1 team | ADR nửa trang: "ở lại CRUD, vì sao" | 1 ngày | Tech Lead |
| Score 10–15 · 1 team | ADR + kế hoạch audit table/CDC | 3–5 ngày | Staff Engineer |
| Score ≥ 16 · 1 team | Scorecard + Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| Score ≥ 16 · nhiều team | Scorecard + RFC + TCO/sensitivity + Migration Gates | 2–3 tuần (review 5 ngày) | Principal (facilitator) |

**Tránh checklist cứng — dẫn dắt dạng câu hỏi:**

- "Nếu replay toàn bộ event stream ra state khác nhau, bạn có tin vào hệ thống không?"
- "Khi schema event thay đổi, bao nhiêu consumer cần deploy? bao lâu?"
- "Nếu event store mất 1 giờ dữ liệu, business chịu được không?"
- "Scorecard domain này bao nhiêu điểm — và ai chịu trách nhiệm reconciliation SLO?"

---

## PART 12 – Knowledge Assessment

> **KHÔNG hiện đáp án.** Trả lời trước khi đối chiếu.

### 5 câu hiểu biết

1. State trong Event Sourcing được định nghĩa và tính lại như thế nào? Vì sao `apply` phải deterministic?
2. Optimistic concurrency trong event store hoạt động ra sao, exception nào được ném khi 2 writer xung đột?
3. Snapshotting giải quyết vấn đề gì, bao nhiêu event nên snapshot và trade-off (staleness vs speed)?
4. Projection khác gì so với aggregate's write model? Vì sao projection phải idempotent?
5. Phân biệt "event time" (`occurredAt`) và "record time" (`recordedAt`) — temporal modeling dùng cái nào và tại sao cần cả hai?

### 3 phân tích tình huống

1. Projection bị treo 10 phút, read model sai so với event store — bạn chẩn đoán và phục hồi theo quy trình nào (checkpoint, replay, DLQ, reconciliation)?
2. Thêm field `currency` vào event đã lưu 50 triệu bản ghi — bạn chọn upcaster hay versioned event type? Hệ quả gì đến projection và storage?
3. Luật GDPR yêu cầu xóa dữ liệu cá nhân nhưng event log bất biến — bạn thiết kế thế nào (tombstone, crypto-shred, pseudonymise) mà vẫn giữ được tính toàn vẹn audit?

### 2 bài thiết kế hệ thống

1. Thiết kế event store + projection cho ví điện tử 10 triệu users (chọn DB, partition theo streamId, snapshot policy, SLO lag, chiến lược rebuild, reconciliation) — vẽ sơ đồ và nêu được tính.
2. Hệ thống booking vé máy bay cần trả lời "chỗ ngồi còn lại tại thời điểm T" (temporal query) — thiết kế aggregate, events, projection và xử lý race khi 1000 user đặt cùng lúc.

### 1 bài tổng hợp

So sánh 3 kiến trúc (CRUD+audit table / pure ES / CQRS+ES) cho một hệ thống ngân hàng số, khuyến nghị kiến trúc theo từng bounded context (lịch sử giao dịch vs hồ sơ khách hàng vs cấu hình sản phẩm) và giải trình chi phí vận hành.

---

## PART 13 – Flashcards

1. **Q:** Event Sourcing là gì?
   **A:** Lưu trạng thái bằng cách append các sự kiện bất biến; state hiện tại = fold của toàn bộ stream.

2. **Q:** Aggregate trong ES?
   **A:** Ranh giới nhất quán = một event stream; mỗi mutation đi qua command handler của aggregate.

3. **Q:** Optimistic concurrency bằng gì?
   **A:** `expectedVersion` khi append; lệch → `ConcurrencyException` → retry.

4. **Q:** Snapshot dùng để làm gì?
   **A:** Cắt bớt số event phải replay (O(n) → O(n−s)), trade-off staleness/invalidation.

5. **Q:** Projection là gì?
   **A:** Read model dựng từ event log, phải idempotent, có checkpoint, có thể rebuild từ zero.

6. **Q:** Upcaster?
   **A:** Component nâng event cũ sang schema mới lúc đọc, để schema evolve mà không migrate log.

7. **Q:** ES vs CRUD về audit?
   **A:** ES cho audit trail bất biến + time-travel free; CRUD phải dựng changelog riêng và vẫn không replay được logic.

8. **Q:** Failure kinh điển nhất của ES?
   **A:** Handler không deterministic → rebuild ra state khác; hoặc projection không idempotent → dữ liệu read sai khi replay.

9. **Q:** Khi nào KHÔNG dùng ES?
   **A:** Khi lịch sử không có giá trị, CRUD đơn giản đủ, team chưa sẵn sàng kỷ luật schema/ops.

10. **Q:** Temporal query?
    **A:** Truy vấn state tại thời điểm quá khứ T bằng cách fold các event có `occurredAt <= T`.

---

## PART 14 – Summary & Completion Criteria

### Core concepts recap

- **Append-only event log** — sự thật bất biến, không sửa.
- **State = fold(events)** — trạng thái hiện tại chỉ là cache có thể rebuild.
- **Aggregate / stream** — ranh giới nhất quán, mỗi aggregate = 1 stream.
- **Optimistic concurrency** — `expectedVersion` khi append, phát hiện lost update.
- **Snapshotting** — cắt bớt replay, trade-off staleness.
- **Projection + checkpoint + idempotency** — read model async, dedup bằng `eventId`.
- **Upcasting / schema evolution** — nâng event cũ khi đọc, không migrate log.
- **Temporal query** — `occurredAt <= T` fold, truy vấn quá khứ.
- **Reconciliation** — bằng chứng tự động rằng read model đúng.

### Key takeaways

1. **"Lưu sự thật, không lưu trạng thái"** — event là fact, state chỉ là view.
2. **Audit/time-travel/debug là hệ quả tự nhiên** nhưng chi phí là schema evolution + operational complexity.
3. **ES kết hợp với CQRS** (bài 39) tạo write-bất biến + read-linh hoạt.
4. **Luôn có reconciliation tự động** làm bằng chứng read model đúng — không thể thiếu.
5. **ES không phải silver bullet** — chỉ dùng khi audit bất biến là yêu cầu pháp lý/nghiệp vụ, team sẵn sàng kỷ luật.

### Checklist tự đánh giá

- [ ] Mô tả được lifecycle command → event → projection.
- [ ] Code được event store với optimistic lock (Lab 1 pass).
- [ ] Giải thích được 3 failure modes + cách phát hiện (Part 8).
- [ ] Vẽ được sơ đồ snapshot + replay (Part 6.4).
- [ ] Nêu được ít nhất 2 lý do KHÔNG nên dùng ES.
- [ ] Trả lời được assessment Part 12 mà không nhìn đáp án.
- [ ] Viết được temporal query `getStateAt(T)` (Lab 2).
- [ ] Thiết kế được chiến lược schema evolution (upcaster vs versioned) (Lab 3).

### Chuyển tiếp

**Bài 41 — Domain-Driven Design: Bounded Contexts** — mỗi Bounded Context có một mô hình sự kiện & aggregate riêng; event contract giữa các context hướng tới eventual consistency liên-context. Đây là mở rộng tự nhiên: bài 40 đã dựng ES cho 1 aggregate; bài 41 hỏi "khi nào tách aggregate thành context riêng, khi nào dùng chung event store?".

---

*Bài viết thuộc chương trình ULTIMATE SOFTWARE ENGINEERING MASTERY — Senior to Staff to Principal Engineer. Stage 6 | Architecture | Lesson 40.*
