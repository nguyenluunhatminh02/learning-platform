# Answer Key — Lesson 40: Event Sourcing & Temporal Modeling

> Nguồn: `lessons/stage-06/lesson_40.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — State trong Event Sourcing được định nghĩa và tính lại như thế nào? Vì sao `apply` phải deterministic?**

State trong ES **không được lưu như sự thật**, mà được định nghĩa lại bằng hàm thu gọn: `state = fold(initialState, events)` — tức là `events.reduce(apply, initialState)`. State hiện tại chỉ là một **cache có thể rebuild bất kỳ lúc nào** từ event stream.

`apply` phải **deterministic** (cùng input → cùng output, không gọi clock/random/network) vì:
- Replay cùng stream 2 lần phải cho **cùng state** — nếu không, audit trail vô nghĩa ("sự thật" tự mâu thuẫn).
- Temporal query "state tại T" sẽ cho kết quả sai/khác nhau mỗi lần query.
- Reconciliation (so sánh read model vs fold) sẽ liên tục báo mismatch giả.

**Câu 2 — Optimistic concurrency trong event store hoạt động ra sao, exception nào được ném khi 2 writer xung đột?**

Mỗi command gửi kèm **`expectedVersion`** = version cuối cùng mà writer đã thấy (sau khi rehydrate). Khi append, event store kiểm tra: `currentVersion == expectedVersion` (thường thực hiện bằng constraint `UNIQUE(stream_id, version)` trong 1 transaction).

Nếu lệch (writer khác đã append trước) → ném **`ConcurrencyException`** (vd: "expected version 5 but stream is at 6").

Client **retry**: re-rehydrate từ stream mới nhất → quyết định lại (decide lại trên state mới) → append với version mới. Đây chính là cơ chế phát hiện **lost update** mà không cần pessimistic lock.

**Câu 3 — Snapshotting giải quyết vấn đề gì, bao nhiêu event nên snapshot và trade-off?**

- **Vấn đề:** rehydrate O(n) mỗi command → vô lý với stream dài (100k event).
- **Giải pháp:** lưu state mỗi **50–100 event**, chỉ replay events **sau snapshot** → rehydrate O(delta) (vd: stream 100k, snapshot mỗi 100 → chỉ ≤100 event/command).
- **Trade-off staleness vs speed:**
  - Snapshot quá thường → chi phí storage + I/O ghi tăng.
  - Snapshot quá thưa → rehydrate chậm, p99 tăng.
  - Snapshot có thể **stale/corrupt** (snapshot service chết, hash mismatch) → phải **validate bằng version/hash**; fallback = **replay toàn bộ** khi corrupt.
- Chọn N phải dựa trên **số liệu p99 rehydrate time**, không đoán.

**Câu 4 — Projection khác gì so với aggregate's write model? Vì sao projection phải idempotent?**

| | Aggregate (write model) | Projection (read model) |
|---|---|---|
| Vai trò | Quyết định business logic, validate invariant, emit events | Chỉ consume events để dựng view tối ưu cho query |
| State | Sự thật (đi kèm event log) | Cache, có thể rebuild từ zero |
| I/O | qua command handler, append atomic | async, batch/subscription, có checkpoint |

Projection phải **idempotent** vì delivery là **at-least-once**: message có thể bị gửi lại, crash recovery replay từ checkpoint → nếu không dedup bằng **`eventId`** làm idempotency key, projection sẽ **double-count** → read model sai.

**Câu 5 — Phân biệt `occurredAt` (event time) và `recordedAt` (record time) — temporal modeling dùng cái nào và tại sao cần cả hai?**

- **`occurredAt`** = khi sự kiện thực tế xảy ra (business time) — ghi lúc **emit** trong command handler.
- **`recordedAt`** = khi event store nhận và lưu (system time).
- **Temporal query dùng `occurredAt`**: "state tại 23:59 ngày 31/12" phải theo thời điểm business xảy ra, không theo lúc DB ghi (network lag, retry có thể khiến `recordedAt` lệch hàng phút/giờ).
- **Cần cả hai** vì: (1) lệch clock skew / retry / backfill → `occurredAt` ≠ `recordedAt`; (2) debug "sự kiện nào đến trước" cần so sánh cả hai trục (giống bitemporal).

### Phần B — 3 câu phân tích tình huống

**Câu 6 — Projection bị treo 10 phút, read model sai so với event store — chẩn đoán và phục hồi (checkpoint, replay, DLQ, reconciliation).**

*Chẩn đoán:*
1. Kiểm tra **projection checkpoint** — `last_position` có update không? (không update → consumer chết/treo).
2. Xem log projection consumer — exception, timeout, OOM, crash loop?
3. So sánh **event store count vs projection count** (hoặc `events_behind` / `lag_seconds` metric) — lệch bao nhiêu?
4. Xem `retry_count` có vượt ngưỡng không → nghi poison event.

*Phục hồi:*
1. Nếu crash thường → **restart từ checkpoint cuối** (at-least-once + idempotent dedup bằng `eventId` → không double count).
2. Nếu **poison event** → retry có giới hạn (3 lần) → **DLQ** + alert → skip, continue; sau khi fix code/schema → `replayDlq()`.
3. Nếu lag quá lớn / projection drift → **rebuild projection từ zero** (drop read model, replay toàn bộ event store, parallel theo partition).
4. Sau phục hồi → **chạy reconciliation job** so sánh read model vs `fold(event store)` để xác nhận đúng; alert nếu lệch > threshold.

**Câu 7 — Thêm field `currency` vào event đã lưu 50 triệu bản ghi — upcaster hay versioned event type? Hệ quả với projection và storage?**

**Upcaster** (nâng v1→v2 lúc đọc, thêm `currency: "VND"` default):
- Ưu: **không migrate log** (50M records giữ nguyên), code tập trung 1 chỗ.
- Nhược: mỗi read phải qua upcaster chain → chậm nếu chain dài.
- Storage: **không tăng size**.

**Versioned event type** (`MoneyPosted.v1` / `MoneyPosted.v2`):
- Ưu: schema rõ ràng, không runtime transform overhead.
- Nhược: projection phải handle **cả 2 version** → code phức tạp hơn; cần deploy/coordination nhiều consumer.
- Storage: tăng nhẹ (metadata version).

**Khuyến nghị:** upcaster cho thay đổi **nhỏ** (thêm optional field, default được); versioned type cho thay đổi **lớn** (semantic change, đổi ý nghĩa). Với 50M record, **upcaster thắng** vì không migrate. Quy trình an toàn: thêm field optional → migrate producer → migrate consumer → (lâu dài) có thể backfill.

**Câu 8 — GDPR yêu cầu xóa PII nhưng event log bất biến — thiết kế thế nào (tombstone, crypto-shred, pseudonymise) mà vẫn giữ audit integrity?**

- **Crypto-shred:** mã hóa field nhạy cảm bằng **key riêng theo userId**; khi GDPR delete → **xóa key** → payload thành rác không giải mã được. Audit trail giữ nguyên structure, chỉ mất nội dung. → **Compliance cao (banking)**.
- **Pseudonymise:** chỉ lưu `customerId` **hash**/alias trong event, PII thật ở store riêng (encrypted, access control); delete → xóa mapping. → Phù hợp **analytics**.
- **Tombstone event:** append `PersonalDataErased` → projection **redact**/filter events trước tombstone; không xóa event cũ, chỉ "ignore". → Simple case, nhưng PII vẫn nằm trong log → **không đủ** nếu luật yêu cầu xóa thực sự.
- **Khuyến nghị:** thiết kế **PII tách khỏi payload từ đầu**; banking → crypto-shred; kết hợp pseudonymise + tombstone cho projection.

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế event store + projection cho ví điện tử 10 triệu users (DB, partition, snapshot, SLO lag, rebuild, reconciliation).**

- **Event Store:** PostgreSQL, **partition theo hash `streamId`** (100 partitions). Schema: `events(stream_id, version, event_id, type, payload, occurred_at, recorded_at, previous_hash)`; **UNIQUE(stream_id, version)**; index `(stream_id, occurred_at)` cho temporal query. (Alternative: EventStoreDB khi cần throughput chuyên biệt.)
- **Snapshot:** mỗi **100 events**, lưu `snapshots(stream_id, version, state, taken_at, state_hash)`; validate bằng hash → corrupt thì fallback full replay.
- **Projection:** Kafka consumer group; mỗi projection (balance, statement, search) 1 consumer; checkpoint = Kafka offset + `projection_checkpoints` DB. **SLO lag: < 5s (p99) cho balance, < 30s cho analytics.**
- **Rebuild:** drop read model → replay song song theo partition. ước tính: 10M users × ~50 events = 500M events → ~2h với 10 consumer parallel.
- **Reconciliation:** cron mỗi 5 phút, so sánh `fold(events)` vs `read_model` trên **sample 1000 streams**; alert nếu lệch > 0.01%.
- **Concurrency:** optimistic `expectedVersion` per stream; mỗi user 1 stream → conflict rate thấp.
- Sơ đồ: write → event store → bus → {projection balance, statement, analytics} + snapshotter + backup (WAL/S3).

**Câu 10 — Booking vé máy bay: "chỗ ngồi còn lại tại T" + race 1000 user đặt cùng lúc.**

- **Aggregate:** `Flight` (streamId = flightId — ranh giới nhất quán theo chuyến bay). Events: `SeatReserved`, `SeatReleased`, `BookingConfirmed`, `BookingCancelled`.
- **Temporal query:** projection `SeatAvailability (flightId, seatId, status, changedAt)`; query tại T = filter `changedAt <= T`, group by status, count → "còn bao nhiêu chỗ lúc T".
- **Race 1000 user:** 1000 command cùng `expectedVersion` → event store **accept 1**, 999 ném `ConcurrencyException` → client retry: re-rehydrate (seat đã reserved) → check availability → còn thì emit event mới, hết thì trả "sold out".
- **Optimization:** pre-reserve (hold 5 phút) nếu không confirm → auto-release; projection update real-time qua WebSocket cho UI; aggregate nhỏ (1 flight) → conflict rate vẫn chấp nhận được, nếu quá nóng thì split theo hạng ghế/hang.

### Phần D — 1 bài tổng hợp

**Câu 11 — So sánh CRUD+audit / pure ES / CQRS+ES cho ngân hàng số; khuyến nghị theo từng bounded context + chi phí vận hành.**

| Kiến trúc | Ưu | Nhược | Khi nào dùng |
|---|---|---|---|
| **CRUD + audit table** | Đơn giản, chi phí thấp | Audit không replay được domain logic, time-travel phức tạp | Compliance thấp, data ít thay đổi |
| **Pure ES** | Audit bất biến, time-travel free, debug dễ | Read chậm (fold), phức tạp, schema evolution khó | Write-heavy, audit critical |
| **CQRS + ES** | Write bất biến + read linh hoạt (query mạnh) | Phức tạp nhất, eventual consistency, 2 model phải đồng bộ | Cần cả audit mạnh lẫn read performance |

**Khuyến nghị theo Bounded Context (liên hệ Lesson 41):**
- **Lịch sử giao dịch (Transaction History):** → **CQRS+ES**. Audit bất biến là yêu cầu pháp lý (NHNN/PCI-DSS), time-travel cho dispute resolution, read model cho dashboard/sao kê.
- **Hồ sơ khách hàng (Customer Profile):** → **CRUD + audit table**. Thay đổi ít, read-heavy, không cần replay logic; audit table đủ compliance.
- **Cấu hình sản phẩm (Product Config):** → **CRUD đơn giản** (version bằng Git/app config). Static data, lịch sử không có giá trị kinh doanh.

**Chi phí vận hành CQRS+ES (phải trình bày trong business case):**
- +~30% infra (event store, Kafka, projection DB, snapshot store)
- +~20% dev time (schema governance, upcaster, reconciliation)
- +ops burden: on-call cho projection lag, DLQ, rebuild, reconciliation SLO; ai sở hữu upcaster?
- **Chỉ justify khi audit/time-travel là core business value.**

---

## 2. Đáp án chi tiết PART 10 — Hands-on Labs

### Lab 1 — Event Store tối giản + Payment aggregate (Java 17, ~45')

**Mục tiêu:** Event store với optimistic concurrency, aggregate invariant, deterministic rehydrate. 3/3 test xanh.

**Đáp án các TODO:**

**TODO(1) — `InMemoryEventStore.append`:**
```java
@Override
public synchronized void append(String streamId, long expectedVersion, List<DomainEvent> events) {
    List<DomainEvent> stream = streams.computeIfAbsent(streamId, k -> new ArrayList<>());
    long currentVersion = stream.size(); // version = số event đã có trong stream
    if (currentVersion != expectedVersion) {
        throw new ConcurrencyException(
            "Optimistic lock failed: expected version " + expectedVersion
            + " but stream '" + streamId + "' is at " + currentVersion);
    }
    stream.addAll(events);
}
```
(Lưu ý: `synchronized` ở đây là per-store call nhưng thao tác atomic trên 1 stream — yêu cầu "không synchronized toàn cục" nghĩa là không lock cả read path; production dùng `UNIQUE(stream_id, version)` trong transaction.)

**TODO(2) — `PaymentAccount.apply` (pure function):**
```java
public void apply(DomainEvent e) {
    switch (e.type()) {
        case "MoneyDeposited" -> balanceVnd += extractAmount(e);
        case "MoneyWithdrawn" -> balanceVnd -= extractAmount(e);
        case "HoldPlaced"     -> holdVnd += extractAmount(e);
        case "HoldReleased"   -> holdVnd -= extractAmount(e);
        case "HoldLimitSet"   -> holdLimitVnd = extractAmount(e);
        default -> throw new IllegalArgumentException("Unknown event: " + e.type());
    }
    version = e.version();
}
// KHÔNG gọi Instant.now(), random, network trong đây
```

**TODO(3) — `rehydrate` (fold):**
```java
public static PaymentAccount rehydrate(String id, List<DomainEvent> events) {
    PaymentAccount acc = new PaymentAccount(id);
    for (DomainEvent e : events) acc.apply(e);
    return acc;
}
```

**TODO(4) — command handlers: validate rồi EMIT, KHÔNG mutate:**
```java
public List<DomainEvent> deposit(long amountVnd) {
    if (amountVnd <= 0) throw new IllegalArgumentException("amount must be > 0");
    return List.of(makeEvent("MoneyDeposited", amountVnd));
}

public List<DomainEvent> withdraw(long amountVnd) {
    if (amountVnd <= 0) throw new IllegalArgumentException("amount must be > 0");
    long available = balanceVnd - holdVnd;
    if (amountVnd > available)
        throw new IllegalStateException("Insufficient funds: available=" + available);
    return List.of(makeEvent("MoneyWithdrawn", amountVnd));
}

public List<DomainEvent> placeHold(long amountVnd) {
    if (amountVnd > holdLimitVnd) throw new IllegalStateException("Hold exceeds limit");
    long available = balanceVnd - holdVnd;
    if (amountVnd > available) throw new IllegalStateException("Insufficient for hold");
    return List.of(makeEvent("HoldPlaced", amountVnd));
}
// makeEvent: version = version + 1, occurredAt = Instant.now() (đặt ở đây, KHÔNG trong apply)
```

**Test cases & expected:**
- **A** `append_then_rehydrate_sameState`: append deposit 1.000.000 → rehydrate ra `balance == 1_000_000` → **PASS**
- **B** `withdrawOverBalance_rejected`: withdraw 2.000.000 khi balance 1.000.000 → **`IllegalStateException`** → PASS
- **C** `twoWritersSameVersion_oneWins`: w1 append OK (stream lên version mới), w2 append cùng version cũ → **`ConcurrencyException`** → PASS

Output kỳ vọng: `3/3 assertions xanh`, exit code 0.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 3/3 test PASS; invariant số dư ≥ 0, hold ≤ limit đúng | <3 test PASS |
| **Performance** | Rehydrate deterministic; append O(1) amortized; không lock toàn cục làm mất throughput read | Dùng `synchronized` toàn cục trên mọi read/write; rehydrate gọi I/O mỗi event |
| **Code quality** | State chỉ đổi trong `apply`; command handler chỉ validate + emit; `occurredAt` ghi lúc emit; có `ConcurrencyException` riêng | Command handler mutate trực tiếp; `Instant.now()` trong `apply`; không có optimistic check |

**Extension (bonus):** thêm `HoldLimitSet` event + test hold limit (`placeHold` vượt limit → throw).

---

### Lab 2 — Projection + Time-travel query (TypeScript/Node.js, ~40')

**Mục tiêu:** `getStateAt(T)` fold theo `occurredAt <= T`, projector idempotent, checkpoint. 3/3 test pass.

**Đáp án các TODO:**

**Data — 10–15 events mẫu (2026):**
```typescript
const events: DomainEvent[] = [
  { eventId: "e1", streamId: "acc-1", version: 1, occurredAt: "2026-01-10T10:00:00Z", type: "MoneyDeposited",  payload: { amount: 5_000_000 } },
  { eventId: "e2", streamId: "acc-1", version: 2, occurredAt: "2026-01-15T14:30:00Z", type: "MoneyWithdrawn", payload: { amount: 500_000 } },
  { eventId: "e3", streamId: "acc-1", version: 3, occurredAt: "2026-02-01T09:00:00Z", type: "HoldPlaced",     payload: { amount: 1_000_000 } },
  { eventId: "e4", streamId: "acc-1", version: 4, occurredAt: "2026-02-20T16:00:00Z", type: "MoneyWithdrawn", payload: { amount: 2_000_000 } },
  { eventId: "e5", streamId: "acc-1", version: 5, occurredAt: "2026-03-01T08:00:00Z", type: "HoldReleased",   payload: { amount: 1_000_000 } },
  // ... thêm 5–10 events nữa rải rác qua các tháng
];
```

**TODO(1) — `getStateAt`:**
```typescript
function getStateAt(streamId: string, isoTimestamp: string): { balance: number; hold: number } {
  const T = new Date(isoTimestamp).getTime();
  const relevant = events
    .filter(e => e.streamId === streamId && new Date(e.occurredAt).getTime() <= T)
    .sort((a, b) => a.version - b.version); // thứ tự per-stream

  let balance = 0, hold = 0;
  for (const e of relevant) {
    switch (e.type) {
      case "MoneyDeposited": balance += e.payload.amount; break;
      case "MoneyWithdrawn": balance -= e.payload.amount; break;
      case "HoldPlaced":     hold    += e.payload.amount; break;
      case "HoldReleased":   hold    -= e.payload.amount; break;
    }
  }
  return { balance, hold };
}
```

**TODO(2) — `BalanceProjector.apply` idempotent:**
```typescript
apply(e: DomainEvent): void {
  if (this.processed.has(e.eventId)) return; // idempotency key = eventId
  const s = this.state.get(e.streamId) ?? { balance: 0, hold: 0 };
  switch (e.type) {
    case "MoneyDeposited": s.balance += e.payload.amount; break;
    case "MoneyWithdrawn": s.balance -= e.payload.amount; break;
    case "HoldPlaced":     s.hold    += e.payload.amount; break;
    case "HoldReleased":   s.hold    -= e.payload.amount; break;
  }
  this.state.set(e.streamId, s);
  this.processed.add(e.eventId);
}
```

**Checkpoint position:** lưu `lastPosition` (version/offset cuối đã xử lý) — production persist ra DB, resume từ đó sau crash.

**Test cases & expected:**
- **A** `getStateAt_beforeFirstEvent_returnsInitial` → `{balance: 0, hold: 0}` ✓
- **B** `reproject_twice_sameResult` — apply 2 lần → cùng kết quả (idempotent) ✓
- **C** `stateAt_equalsFoldOfPrefix` — `getStateAt(T)` == fold(events với `occurredAt <= T`) ✓

Bảng 3 mốc (với data mẫu trên):
- `2026-01-12` → balance 5.000.000, hold 0, available 5.000.000
- `2026-02-10` → balance 4.500.000, hold 1.000.000, available 3.500.000
- `2026-03-15` → balance 2.500.000, hold 0, available 2.500.000

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 3/3 test PASS; in đúng 3 mốc thời gian | <3 test PASS |
| **Performance** | Fold chỉ trên prefix `<= T`; projector O(1)/event; checkpoint cho incremental | Mỗi query fold cả stream không filter; replay không dedup |
| **Code quality** | Idempotency bằng `eventId`; sort theo version; tách `getStateAt` (stateless) vs projector (stateful) | Dedup bằng index/length (sai khi stream ghép); không sort → kết quả sai thứ tự |

**Extension (bonus):** projection thứ hai `transaction_count_by_day` trên cùng event log (multi-projection, mỗi projection có checkpoint riêng).

---

### Lab 3 — Schema evolution + snapshot + reconciliation (Java 17, ~50')

**Mục tiêu:** Upcaster v1→v2, snapshot validate hash, reconciliation job cảnh báo lệch. 3/3 test pass + doc 5 dòng.

**Đáp án các TODO:**

**TODO(1) — `Upcaster.upcast`:**
```java
public RawEvent upcast(RawEvent e) {
    if (e.type().equals("MoneyPosted.v1")) {
        Map<String, Object> payload = new HashMap<>(e.payload());
        payload.put("currency", "VND"); // default khi nâng schema
        return new RawEvent("MoneyPosted.v2", payload);
    }
    return e; // các type khác giữ nguyên (forward-compatible: ignore unknown fields)
}
```

**TODO(2) — `SnapshotStore.load` với validate hash:**
```java
public Optional<Snapshot> load(String streamId) {
    Snapshot s = store.get(streamId);
    if (s == null) return Optional.empty();
    // Validate: hash lưu phải khớp hash tính lại từ version+state
    String expected = computeHash(s.version(), s.state());
    if (!expected.equals(s.hash())) {
        return Optional.empty(); // corrupt → caller fallback full replay
    }
    return Optional.of(s);
}
```
`loadOrFullReplay`: nếu `load` rỗng → replay toàn bộ stream từ event store; nếu present → replay **chỉ events sau `snapshot.version()`** (O(delta)).

**TODO(3) — `ReconciliationJob.reconcile`:**
```java
public List<Mismatch> reconcile(
    Map<String, List<RawEvent>> eventsByStream,
    Map<String, Long> readModelBalances
) {
    List<Mismatch> mismatches = new ArrayList<>();
    for (var entry : eventsByStream.entrySet()) {
        String streamId = entry.getKey();
        long expected = 0L;
        for (RawEvent e : entry.getValue()) {
            // fold:MoneyPosted → cộng amount (đã upcast trước khi reconcile)
            if (e.type().startsWith("MoneyPosted")) {
                expected += ((Number) e.payload().get("amount")).longValue();
            }
        }
        Long actual = readModelBalances.get(streamId);
        if (actual == null || actual != expected) {
            mismatches.add(new Mismatch(streamId, expected, actual == null ? -1 : actual));
        }
    }
    return mismatches;
}
```

**Test cases & expected:**
- **A** `upcast_v1_addsDefaultCurrency`: `MoneyPosted.v1 {amount:100000}` → type `MoneyPosted.v2`, payload có `currency: "VND"` ✓
- **B** `snapshot_replay_equivalent_to_fullReplay`: save v50 → load present, hash khớp ✓
- **C** `tamperedPayload_detectedByReconciliation`: fold = 1.000.000 vs readModel = 999.999 → **mismatch không rỗng** ✓

Expected behavior: replay 200k event dùng snapshot → chỉ <100 event rehydrate; upcast v1 không làm projection crash; tiêm event sửa → reconciliation báo.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 3/3 test PASS; reconciliation log mismatch khi lệch | <3 test PASS; không phát hiện read model sai |
| **Performance** | Snapshot mỗi 100 → rehydrate ≤100 event (O(delta)); upcast O(1)/event khi đọc | Replay full 200k mỗi command dù có snapshot; upcast scan toàn bộ log mỗi read |
| **Code quality** | Snapshot validate hash + fallback replay; upcast centralized; doc 5 dòng "upcaster vs versioning"; không mutate log cũ | Không validate hash (corrupt silently); upcast ghi đè log; không có fallback |

**Doc 5 dòng (khi nào upcaster vs event versioning):**
1. **Upcaster** = transform lúc đọc, không migrate log — hợp cho thay đổi nhỏ (thêm optional field với default).
2. **Versioned type** (`X.v1`/`X.v2`) = schema rõ ràng, không runtime overhead — hợp cho semantic change.
3. Upcaster: code tập trung, nhưng chain dài làm chậm read; versioned: mỗi consumer tự handle N version.
4. Với log đã lớn (50M+ record) → ưu tiên upcaster, tránh migrate.
5. Quy trình: optional field → migrate producer → migrate consumer → xóa field cũ (backfill nếu cần).

**Extension (bonus):** ý tưởng Avro/Protobuf + schema registry (compatibility check BACKWARD/FORWARD trong CI, evolution quản lý tập trung).

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Estimated time | Breakdown |
|---|---|---|
| **Lab 1** | 45 phút | Đọc starter (10') + Implement 4 TODO (25') + Chạy test A/B/C (10') |
| **Lab 2** | 40 phút | Tạo data 10–15 events (10') + Implement `getStateAt` + projector (20') + Test + bảng 3 mốc (10') |
| **Lab 3** | 50 phút | Đọc yêu cầu (10') + Implement 3 TODO (30') + Test + doc 5 dòng (10') |
| **Tổng** | 135 phút (~2.25 giờ) | Không tính extension |

**Note:** Thời gian ước tính cho học viên đã đọc kỹ lý thuyết (Part 1–9). Nếu chưa đọc, cộng thêm 30–40 phút đọc. Tổng bài (đọc 40' + lab 60' + assessment 30') ~120–150' như mục tiêu bài.

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### Part 2 — Socratic questions

**Q1 — Nếu DB chỉ nhớ "hiện tại", làm sao chứng minh "quá khứ"?**
- Với CRUD thuần: **không thể** — mỗi `UPDATE` phá hủy thông tin cũ. Chỉ còn binary log (nhị phân, không map business event) hoặc audit table (không replay được logic).
- Với ES: quá khứ **chính là event log** — append-only, ai-thay đổi-gì-khi-nào-nằm sẵn. `fold(initial, events[0..k])` = state tại mọi mốc.

**Q2 — Replay quyết định kinh doanh 6 tháng trước để xem dẫn tới trạng thái nào?**
- Được, nếu dùng ES: lấy stream, rehydrate tại T0, replay các command/event từ T0 → T1 → so state cuối. CRUD không làm được (đã overwrite) — phải dựng lại toàn bộ từ audit log thủ công và vẫn không có business logic.

**Q3 — "Số dư tại 23:59 ngày 31/12" — câu SQL nào trả lời được?**
- CRUD: **không có câu SQL nào** trả lời đúng (chỉ có số dư *hiện tại*; nếu có audit table thì phải tự aggregate và vẫn sai nếu logic phức tạp).
- ES/temporal DB: `getStateAt("2025-12-31T23:59:59")` = fold các event `occurredAt <= T` → câu trả lời trực tiếp.

### Part 3 — Expected output

**Code A (Java):**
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
- Balance 2.5M = 5.000.000 − 500.000 − 2.000.000 (hold ±1M hủy nhau).
- `match? true` → **deterministic rehydrate**.
- Writer2 fail → optimistic concurrency bắt **lost update**.

**Code B (TypeScript):**
```
T=2026-01-12 → balance=5.000.000₫  hold=0₫        available=5.000.000₫
T=2026-02-10 → balance=4.500.000₫  hold=1.000.000₫ available=3.500.000₫
T=2026-03-15 → balance=2.500.000₫  hold=0₫        available=2.500.000₫
T=2025-12-01 → balance=0₫          hold=0₫        available=0₫

Sau khi apply tất cả:  { balance: 2500000, hold: 0, ... }
Sau khi replay lại:    { balance: 2500000, hold: 0, ... }  // idempotent
```
- `2025-12-01` trước mọi event → state initial (0,0).
- Replay lần 2 **không đổi** → dedup bằng `eventId` hoạt động.

### Part 4 — Assumptions (vi phạm = hỏng)

| Giả định | Khi vi phạm | Hệ quả |
|---|---|---|
| Events bất biến, đúng ngữ nghĩa | Sửa event đã lưu | Audit mất tính tin cậy, replay sai |
| `apply` deterministic | Gọi `Instant.now()`, random, network trong `apply` | Rehydrate 2 lần ra state khác → test/reconciliation fail |
| Thứ tự per-stream bảo toàn | Append không theo version | Fold ra state sai |
| Serialization ổn định (fwd/bwd compatible) | Thay format không có upcaster | Consumer cũ crash (poison event) |

### Part 8 — Failure modes (tóm tắt)

| # | Failure | Detection | Mitigation chính |
|---|---|---|---|
| 1 | Schema evolution | Consumer crash sau deploy | Upcaster / versioned type / ignore unknown fields |
| 2 | Handler không deterministic | `rehydrate_isDeterministic` fail | Cấm I/O/random/clock trong `apply`; `occurredAt` ghi lúc emit |
| 3 | Poison event | Crash loop, lag spike | Retry 3 lần → DLQ; idempotent; replay sau fix |
| 4 | Lost update | `concurrency_exception_rate` | `expectedVersion` + retry re-decide |
| 5 | Stream dài / snapshot hỏng | `rehydration_time_p99` > 1s, hash mismatch | Snapshot mỗi 50–100, validate hash, fallback replay |
| 6 | GDPR right-to-be-forgotten | Scan PII trong payload | Pseudonymise / crypto-shredding / tombstone |
| 7 | Event store SPOF | Health check, replication lag | WAL replication, backup S3, checksum |
| 8 | Projection drift | Reconciliation mismatch | Auto-reconcile, rebuild from zero, alert |

### Part 9 — Khi nào dùng / KHÔNG dùng ES

**Dùng ES khi (đủ điều kiện):**
1. Audit trail bất biến là yêu cầu **pháp lý/nghiệp vụ** (fintech, y tế, chính phủ).
2. **Temporal query** là use-case chính.
3. Domain có **nhiều trạng thái theo thời gian**, cần replay để debug.
4. Team **sẵn sàng kỷ luật** (deterministic handler, schema governance, reconciliation).

**KHÔNG dùng ES khi:**
- Lịch sử không có giá trị, CRUD + audit table (hoặc CQRS thuần) đủ.
- Team nhỏ / turnover cao, chưa sẵn sàng chi phí learning curve và on-call.
- Domain CRUD thông thường (content, config tĩnh).

---

## 5. Liên hệ bài trước/sau

- **Lesson 39 (EDA + CQRS):** bài 39 dùng event làm *tín hiệu* giữa services (bus, read/write split); bài 40 nâng event lên làm *nguồn sự thật* — write side bất biến. Projection lag/outbox/catch-up nối tiếp delivery guarantee đã học ở 39.
- **Lesson 41 (Bounded Contexts):** mỗi Bounded Context có mô hình sự kiện & aggregate riêng; 41 hỏi "khi nào tách aggregate thành context riêng, khi nào dùng chung event store?" — trade-off organizational tiếp nối Part 11.

---

**End of Answer Key — Lesson 40**
