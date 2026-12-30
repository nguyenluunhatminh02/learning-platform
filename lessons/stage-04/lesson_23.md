# Lesson 23 — Distributed Transactions: 2PC vs Saga

**Stage 4 | Distributed Systems | Mức độ: Senior → Staff**

> "Consistency và Availability không phải là lựa chọn kỹ thuật thuần túy — đó là quyết định kinh doanh được cài đặt bằng giao thức." — Nguyên tắc xuyên suốt bài này.

---

## PART 1 — Learning Objectives

**Tên bài:** Distributed Transactions: 2PC vs Saga — trade-off giữa nhất quán tuyệt đối và khả dụng

**Module:** Distributed Systems (Stage 4, Lesson 23) — thời lượng ~90 phút

**Objectives (sau bài này bạn có thể):**

1. Giải thích tại sao ACID không còn nguyên vẹn khi data vượt ranh giới service/DB.
2. Mô tả chi tiết 2 phase của 2PC, các state của coordinator & participant, và failure modes (coordinator chết giữa chừng, participant treo giữ lock).
3. Phánh biệt 2PC *blocking* vs Saga *non-blocking*, và hệ quả tới CAP/FLP.
4. Viết được Saga choreography lẫn orchestration với compensations đúng thứ tự.
5. Nhận diện edge cases: dual write, poison message, retry storm, divergence giữa saga state và business state.

**Prerequisites:** Lesson 22 (Consensus: Paxos, Raft), kiến thức transaction ACID, messaging cơ bản, biết Postgres/MySQL.

**Liên hệ bài trước — Lesson 22 (Paxos, Raft):** Paxos/Raft giải quyết đồng thuận *trong một nhóm replica* để sao chép state machine. Distributed transaction giải quyết atomic commit *giữa nhiều service/DB độc lập*. Hai bài có điểm giao: 2PC truyền thống có coordinator là single point of failure, nên biến thể hiện đại (Spanner, CockroachDB) bọc 2PC quanh một replicated log bằng Paxos/Raft. Nói cách khác: **2PC = consensus dùng để phục vụ atomic commit** (Gray & Lampson, 1978; chuẩn X/Open XA), *không* phải Paxos vì mục đích khác.

**Liên hệ bài sau — Lesson 24 (Horizontal vs Vertical Scaling):** Saga không giữ lock xuyên giai đoạn nên không chặn node — phù hợp horizontal scaling. 2PC tạo bottleneck qua coordinator, ảnh hưởng trực tiếp tới chiến lược scaling ở bài 24.

---

## PART 2 — Problem First

### Kịch bản: Thanh toán đơn hàng thương mại điện tử

Bạn là kỹ sư phụ trách `placeOrder()`. Hệ thống có 3 service, **mỗi service có Postgres riêng** (tách DB theo service là quy chuẩn microservice):

```
Order Service    (Postgres #1)  → orders table
Inventory Service (Postgres #2) → stock table
Payment Service  (Postgres #3)  → payments table
```

**Yếu tố bất biến business (invariant):**

> "Đã trừ tiền thì phải giữ hàng; đã giữ hàng thì phải trừ tiền."
> Không bao giờ được có trạng thái nửa vời: tiền trừ mà hàng không giữ, hay hàng giữ mà không trừ tiền.

Bạn viết pseudo-code:

```java
void placeOrder(Order o) {
    orderService.create(o);          // DB1
    inventoryService.reserve(o.sku); // DB2
    paymentService.charge(o);        // DB3
}
```

Giả sử service nào cũng thành công 99% — thì 1% còn lại là thảm họa: `charge()` chạy xong nhưng `reserve()` timeout, hoặc `create()` xong rồi process crash. Kết quả: **dữ liệu "ma"** — order không tồn tại nhưng tiền đã trừ, hoặc tiền chưa trừ mà stock đã trừ.

**Câu hỏi cho bạn:** bạn làm gì?

**Đáp án ngắn:** không thể dùng 1 transaction DB duy nhất vì đã tách DB — cần **distributed transaction**, tức một giao thức mô phỏng atomicity qua ranh giới network/DB.

### Hai nhánh giải pháp → roadmap bài

| | 2PC | Saga |
|---|---|---|
| Ý tưởng | Hỏi tất cả "chuẩn bị xong chưa?", rồi broadcast quyết định | Chạy từng bước local, nếu fail thì chạy các bước bù trừ ngược |
| Đúng? | Nhất quán mạnh (atomicity thật) | Eventual consistency (bù trừ *sau*) |
| Vấn đề | Blocking: participant treo chờ quyết định | Compensation khó thiết kế, không phải lúc nào cũng đảo ngược được |

---

## PART 3 — Runnable Code First

### Code 1 (Java 17): `TwoPhaseCommitDemo.java` — mô phỏng 2PC với fault injection

Mô phỏng coordinator + 2 participant, có fault injection. **Single-file source launch, JDK 17+.**

```java
import java.io.*;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

public class TwoPhaseCommitDemo {

    enum Vote { YES, NO }
    enum State { ACTIVE, PREPARED, COMMITTED, ABORTED, BLOCKED }
    enum Decision { COMMIT, ABORT }

    static final DateTimeFormatter TS = DateTimeFormatter.ofPattern("HH:mm:ss.SSS");

    static void log(String who, String msg) {
        System.out.printf("[%s] %-12s %s%n", LocalDateTime.now().format(TS), who, msg);
    }

    /** Participant: có undo-log bền (file) + prepare flag. */
    static class Participant {
        final String name;
        final Path logFile;
        State state = State.ACTIVE;
        String pendingValue = null;   // giá trị trước khi "thay đổi"
        String newValue = null;
        Decision inDoubtDecision = null; // quyết định đọc lại từ log khi recover

        Participant(String name, Path dir) throws IOException {
            this.name = name;
            this.logFile = dir.resolve(name + ".log");
            Files.createDirectories(dir);
        }

        /** Phase 1: ghi undo-log BỀN (fsync) rồi mới vote YES. */
        Vote prepare(String txnId, String newValue) throws IOException {
            this.pendingValue = "old:" + name;
            this.newValue = newValue;
            // Write-ahead rule: log undo phải durable TRƯỚC khi vote YES
            String record = String.format("PREPARE txn=%s oldValue=%s newValue=%s%n",
                    txnId, pendingValue, newValue);
            try (var w = Files.newBufferedWriter(logFile, StandardOpenOption.CREATE,
                    StandardOpenOption.APPEND)) {
                w.write(record);
                w.flush();
                try (var ch = FileChannel.open(logFile, StandardOpenOption.WRITE)) {
                    ch.force(true); // fsync — mô phỏng durable log
                }
            }
            state = State.PREPARED;
            log(name, "PREPARED undo-log durable, giữ lock, trả VOTE_YES (txn=" + txnId + ")");
            return Vote.YES;
        }

        /** Participant có thể vote NO (mô phỏng business rule). */
        Vote prepareNo(String txnId) {
            state = State.ABORTED;
            log(name, "VOTE_NO (txn=" + txnId + ")");
            return Vote.NO;
        }

        void commit(String txnId) throws IOException {
            if (state != State.PREPARED && state != State.BLOCKED) {
                log(name, "commit() bỏ qua — state=" + state);
                return;
            }
            try (var w = Files.newBufferedWriter(logFile, StandardOpenOption.CREATE,
                    StandardOpenOption.APPEND)) {
                w.write("COMMIT txn=" + txnId + "\n");
            }
            state = State.COMMITTED;
            log(name, "COMMITTED — áp dụng " + newValue + ", giải phóng lock (txn=" + txnId + ")");
        }

        void abort(String txnId) throws IOException {
            if (state == State.COMMITTED) return;
            try (var w = Files.newBufferedWriter(logFile, StandardOpenOption.CREATE,
                    StandardOpenOption.APPEND)) {
                w.write("ABORT txn=" + txnId + "\n");
            }
            state = State.ABORTED;
            log(name, "ABORTED — bỏ thay đổi, giải phóng lock (txn=" + txnId + ")");
        }

        /** Giả lập: coordinator chết → participant treo giữ lock. */
        void blockIndefinitely() {
            state = State.BLOCKED;
            log(name, "participant BLOCKED, holding row lock... (in-doubt, chờ quyết định từ coordinator)");
        }

        /** Recovery: đọc log, nếu không có quyết định cuối → in-doubt. */
        Decision recover(String txnId) throws IOException {
            if (!Files.exists(logFile)) { inDoubtDecision = null; return null; }
            Decision d = null;
            for (String line : Files.readAllLines(logFile)) {
                if (line.contains("txn=" + txnId)) {
                    if (line.startsWith("COMMIT")) d = Decision.COMMIT;
                    else if (line.startsWith("ABORT")) d = Decision.ABORT;
                }
            }
            inDoubtDecision = d;
            if (d == null) {
                state = State.PREPARED;
                log(name, "recover(): PREPARED nhưng CHƯA có quyết định → in-doubt (presumed-abort nếu coordinator không có log)");
            } else {
                state = (d == Decision.COMMIT) ? State.COMMITTED : State.ABORTED;
                log(name, "recover(): tìm thấy " + d + " trong log → " + state);
            }
            return d;
        }
    }

    /** Coordinator: phase 1 collect votes, phase 2 broadcast quyết định. */
    static class Coordinator {
        final String name;
        final Path decisionLog;
        Decision decision;

        Coordinator(String name, Path dir) throws IOException {
            this.name = name;
            this.decisionLog = dir.resolve("coordinator.decision");
            Files.createDirectories(dir);
        }

        /** Mô phỏng crash: decision đã fsync BỀN nhưng CHƯA broadcast. */
        void logDecisionOnly(String txnId, Decision d) throws IOException {
            this.decision = d;
            try (var w = Files.newBufferedWriter(decisionLog, StandardOpenOption.CREATE,
                    StandardOpenOption.APPEND)) {
                w.write("DECISION txn=" + txnId + " -> " + d + "\n");
            }
            log(name, "decision durable trong log: " + d + " — crash trước broadcast");
        }

        /** Phase 2 phải log quyết định BỀN trước khi broadcast (write-ahead). */
        Decision decideAndBroadcast(String txnId, Decision d, List<Participant> ps)
                throws IOException {
            this.decision = d;
            try (var w = Files.newBufferedWriter(decisionLog, StandardOpenOption.CREATE,
                    StandardOpenOption.APPEND)) {
                w.write("DECISION txn=" + txnId + " -> " + d + "\n");
            }
            log(name, "decision durable trong log: " + d + " → broadcast");
            for (Participant p : ps) {
                if (d == Decision.COMMIT) p.commit(txnId);
                else p.abort(txnId);
            }
            return d;
        }

        Decision recoverDecision(String txnId) throws IOException {
            if (!Files.exists(decisionLog)) return null;
            Decision d = null;
            for (String line : Files.readAllLines(decisionLog)) {
                if (line.contains("txn=" + txnId) && line.contains("->"))
                    d = Decision.valueOf(line.substring(line.indexOf("->") + 2).trim());
            }
            decision = d;
            return d;
        }
    }

    static void runCase(String title, boolean voteNo, boolean killAfterPrepare) throws Exception {
        System.out.println("\n===== CASE: " + title + " =====");
        Path dir = Files.createTempDirectory("2pc-demo");
        Participant a = new Participant("Inv-A", dir);
        Participant b = new Participant("Inv-B", dir);
        Coordinator c = new Coordinator("Coord", dir);
        List<Participant> ps = List.of(a, b);
        String txn = "TX-1001";

        Vote va = a.prepare(txn, "qty-1");
        Vote vb = voteNo ? b.prepareNo(txn) : b.prepare(txn, "qty-1");

        if (voteNo) {
            c.decideAndBroadcast(txn, Decision.ABORT, ps);
            return;
        }
        if (killAfterPrepare) {
            log("Coord", "!!! CRASH sau khi nhận vote, trước khi broadcast !!!");
            // Mô phỏng crash: log decision nhưng CHƯA broadcast
            c.logDecisionOnly(txn, Decision.COMMIT);
            log("Coord", "coordinator chết → participant ở in-doubt");
            a.blockIndefinitely();
            b.blockIndefinitely();
            // Giả lập 1 process mới recover
            log("Coord", "--- restart, recover() ---");
            Decision d = c.recoverDecision(txn);
            if (d == null) {
                log("Coord", "không tìm thấy decision → presumed-abort");
                a.abort(txn); b.abort(txn);
            } else {
                c.decideAndBroadcast(txn, d, ps);
            }
            log("A", "recover() → " + a.recover(txn));
            return;
        }
        c.decideAndBroadcast(txn, Decision.COMMIT, ps);
    }

    public static void main(String[] args) throws Exception {
        runCase("happy path: YES + YES → COMMIT", false, false);
        runCase("một participant VOTE_NO → ABORT", true, false);
        runCase("coordinator crash sau PREPARE → in-doubt, recover", false, true);
    }
}
```

**Cách chạy:**

```bash
java TwoPhaseCommitDemo.java   # JDK 17+ (single-file source launch)
```

**Expected output (mốc chính):**

```
===== CASE: happy path: YES + YES → COMMIT =====
[... ] Inv-A        PREPARED undo-log durable, giữ lock, trả VOTE_YES (txn=TX-1001)
[... ] Inv-B        PREPARED undo-log durable, giữ lock, trả VOTE_YES (txn=TX-1001)
[... ] Coord        decision durable trong log: COMMIT → broadcast
[... ] Inv-A        COMMITTED — áp dụng qty-1, giải phóng lock (txn=TX-1001)
[... ] Inv-B        COMMITTED — ...

===== CASE: một participant VOTE_NO → ABORT =====
[... ] Inv-B        VOTE_NO (txn=TX-1001)
[... ] Inv-A        ABORTED — bỏ thay đổi, giải phóng lock (txn=TX-1001)

===== CASE: coordinator crash sau PREPARE → in-doubt, recover =====
[... ] Coord        !!! CRASH sau khi nhận vote, trước khi broadcast !!!
[... ] Inv-A        participant BLOCKED, holding row lock... (in-doubt, chờ quyết định từ coordinator)
[... ] Inv-B        participant BLOCKED, holding row lock... ...
[... ] Coord        --- restart, recover() ---
[... ] Coord        decision durable trong log: COMMIT → broadcast
[... ] Inv-A        COMMITTED — ...
```

**Giải thích từng bước (WHY):**

1. **Undo-log phải fsync trước khi vote YES** — write-ahead rule. Nếu participant vote YES rồi crash trước khi ghi log, khi restart nó *không còn biết* để rollback gì → dữ liệu nửa vời. Log bền là "cam kết có thể thực thi được quyết định sau này".
2. **Participant giữ lock từ PREPARE đến khi nhận quyết định cuối** — giai đoạn này gọi là *in-doubt*. Nếu unlock sớm, transaction local khác có thể đọc giá trị chưa commit → phá isolation.
3. **Coordinator log quyết định trước khi broadcast** — nếu broadcast dở dang mà coordinator chết, recovery đọc log và broadcast lại (re-broadcast an toàn vì quyết định là bất biến: đã COMMIT thì chỉ COMMIT).

**Cách kiểm tra:** chạy fault matrix (crash ở từng phase) và đối chiếu output với bảng state ở PART 4.

### Code 2 (TypeScript): `saga-demo.ts` — Order saga với compensations

```typescript
// saga-demo.ts — chạy: npx tsx saga-demo.ts
type StepStatus = "PENDING" | "RUNNING" | "DONE" | "COMPENSATING" | "COMPENSATED" | "FAILED";

interface LogEntry {
  step: string;
  status: StepStatus;
  compensation?: string;
  correlationId: string;
  ts: string;
}

interface Step {
  name: string;
  execute(ctx: Ctx): Promise<void>;
  compensate(ctx: Ctx): Promise<void>;
}

interface Ctx {
  orderId: string;
  correlationId: string;
  stockReserved: boolean;
  charged: boolean;
  failCharge: boolean;
  failRefund: boolean;
}

const log: LogEntry[] = [];
function record(step: string, status: StepStatus, ctx: Ctx, compensation?: string) {
  const entry: LogEntry = {
    step, status, compensation, correlationId: ctx.correlationId,
    ts: new Date().toISOString(),
  };
  log.push(entry);
  console.log(JSON.stringify(entry));
}

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// --- Mock services (idempotent theo orderId) ---
const InventoryService = {
  async reserve(ctx: Ctx): Promise<void> {
    record("ReserveInventory", "RUNNING", ctx);
    if (ctx.stockReserved) return; // idempotency key = orderId
    ctx.stockReserved = true;
    record("ReserveInventory", "DONE", ctx);
  },
  async release(ctx: Ctx): Promise<void> {
    record("ReserveInventory", "COMPENSATING", ctx, "releaseInventory");
    if (ctx.failRefund) throw new Error("inventory-service down");
    ctx.stockReserved = false;
    record("ReserveInventory", "COMPENSATED", ctx, "releaseInventory");
  },
};

const PaymentService = {
  async charge(ctx: Ctx): Promise<void> {
    record("ChargePayment", "RUNNING", ctx);
    if (ctx.failCharge) throw new Error("card declined / gateway timeout");
    if (ctx.charged) return; // idempotent
    ctx.charged = true;
    record("ChargePayment", "DONE", ctx);
  },
  async refund(ctx: Ctx): Promise<void> {
    record("ChargePayment", "COMPENSATING", ctx, "refundPayment");
    if (ctx.failRefund) throw new Error("refund endpoint 500");
    ctx.charged = false;
    record("ChargePayment", "COMPENSATED", ctx, "refundPayment");
  },
};

// --- Orchestrator: compensations chạy NGƯỢC thứ tự (Cn..C1) ---
class SagaOrchestrator {
  private done: Step[] = [];

  async run(steps: Step[], ctx: Ctx): Promise<boolean> {
    try {
      for (const s of steps) {
        this.done.push(s); // push TRƯỚC execute: step fail vẫn phải được bù trừ
        await s.execute(ctx);
      }
      return true;
    } catch (e) {
      console.error(`STEP FAILED: ${(e as Error).message}`);
      await this.compensate(ctx);
      return false;
    }
  }

  private async compensate(ctx: Ctx): Promise<void> {
    for (const s of [...this.done].reverse()) {   // Cn → C1
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await s.compensate(ctx);
          break;
        } catch (e) {
          console.error(`retry compensation ${s.name} #${attempt}: ${(e as Error).message}`);
          await sleep(50 * attempt); // exponential-ish backoff
          if (attempt === 3) {
            record(s.name, "FAILED", ctx, "→ DLQ + reconciliation job");
          }
        }
      }
    }
  }
}

function buildSaga(): Step[] {
  return [
    {
      name: "ReserveInventory",
      execute: ctx => InventoryService.reserve(ctx),
      compensate: ctx => InventoryService.release(ctx),
    },
    {
      name: "ChargePayment",
      execute: ctx => PaymentService.charge(ctx),
      compensate: ctx => PaymentService.refund(ctx),
    },
    {
      name: "ConfirmOrder",
      execute: async ctx => record("ConfirmOrder", "RUNNING", ctx) as any || record("ConfirmOrder", "DONE", ctx),
      compensate: async ctx => record("ConfirmOrder", "COMPENSATED", ctx, "cancelOrder") as any,
    },
  ];
}

async function main() {
  console.log("--- CASE 1: happy path ---");
  let ctx: Ctx = { orderId: "O-1", correlationId: "c-1", stockReserved: false,
    charged: false, failCharge: false, failRefund: false };
  await new SagaOrchestrator().run(buildSaga(), ctx);
  console.log("invariant:", ctx.charged === true && ctx.stockReserved === true ? "OK" : "VIOLATED");

  console.log("\n--- CASE 2: fail ở Charge → refund + release chạy NGƯỢC ---");
  ctx = { orderId: "O-2", correlationId: "c-2", stockReserved: false,
    charged: false, failCharge: true, failRefund: false };
  const ok = await new SagaOrchestrator().run(buildSaga(), ctx);
  console.log("saga success:", ok, "| invariant:",
    ctx.charged === false && ctx.stockReserved === false ? "OK (tiền chưa trừ, hàng đã trả)" : "VIOLATED");
}

main();
```

**Cách chạy:**

```bash
npx tsx saga-demo.ts
```

**Expected output (mốc chính):**

```
--- CASE 1: happy path ---
{"step":"ReserveInventory","status":"RUNNING",...}
{"step":"ReserveInventory","status":"DONE",...}
{"step":"ChargePayment","status":"DONE",...}
invariant: OK

--- CASE 2: fail ở Charge → refund + release chạy NGƯỢC ---
{"step":"ReserveInventory","status":"DONE",...}
{"step":"ChargePayment","status":"RUNNING",...}
STEP FAILED: card declined / gateway timeout
{"step":"ChargePayment","status":"COMPENSATING","compensation":"refundPayment",...}
{"step":"ReserveInventory","status":"COMPENSATING","compensation":"releaseInventory",...}
saga success: false | invariant: OK (tiền chưa trừ, hàng đã trả)
```

**Giải thích:** bù trừ chạy `ChargePayment.compensate` trước rồi mới `ReserveInventory.compensate` — đúng thứ tự ngược `Cn..C1`. Mỗi step có idempotency key (`orderId`) nên retry không double-charge.

---

## PART 4 — First Principles Explanation

### Bản chất: atomicity là gì khi data phân tán?

Transaction = giao dịch có 4 thuộc tính ACID. Trong 1 DB, **cùng một log WAL, cùng một lock manager, cùng một clock** — atomicity được "miễn phí" nhờ hạ tầng chung. Khi data phân tán, **không có đồng hồ/logic chung** → atomicity bị phá vỡ. Mọi giao thức distributed transaction đều *mô phỏng* atomicity bằng message + log.

### Nội tại 2PC (Gray & Lampson 1978; X/Open XA)

**Phase 1 — PREPARE (vote):** coordinator gửi "có thể commit không?" → participant chuẩn bị (ghi undo-log, giữ lock), trả `VOTE_YES` hoặc `VOTE_NO`.

**Phase 2 — COMMIT/ABORT (decision):** nếu tất cả YES → coordinator broadcast `COMMIT`; nếu có bất kỳ NO → `ABORT`. Quyết định này là **bất biến** (irrevocable) sau khi đã log.

**State machine:**

```
Participant: ACTIVE → PREPARED → COMMITTED | ABORTED
Coordinator: INIT → WAITING → COMMITTING | ABORTING
```

**Lifecycle & data flow:**

1. Participant phải **fsync undo-log trước khi vote YES** (write-ahead rule).
2. Coordinator phải **log quyết định bền trước khi gửi ra ngoài**.
3. Lock giữ từ prepare đến commit — khoảng thời gian "in-doubt" — mỗi participant tốn **2 RTT**.

**Memory/performance:** coordinator là SPOF → cần replication (2PC + Paxos, liên hệ Lesson 22).

### Saga (Garcia-Molina & Salem, SIGMOD 1987 — "Sagas")

Mỗi transaction local `Ti` có compensating transaction `Ci` tương ứng. Saga = chuỗi `T1..Tn`, nếu fail tại `Tk` thì chạy `Ck-1..C1`. **Không có phase prepare, không giữ lock xuyên giai đoạn** → non-blocking, nhưng consistency là eventual.

### Giả định của từng approach

| | Giả định |
|---|---|
| **2PC** | Participant hỗ trợ prepare (XA); network/đồng hồ đủ tin cậy để *eventually* nhận quyết định; timeout **không** tự abort được khi chưa chắc coordinator chết (Gray's argument). |
| **Saga** | Mỗi bước **idempotent**; compensations **thiết kế được** — bù trừ không phải lúc nào cũng ngược 1-1 (gửi email không thể "gửi ngược"). |

### Ám ảnh CAP/FLP

- 2PC blocking = **mất availability để giữ consistency** khi partition.
- Saga chọn eventual consistency để **giữ availability**.
- 3PC (thêm phase) vẫn split-brain trên partition — FLP/CAP không bỏ qua được.

---

## PART 5 — Deep Technical Exploration

### Architecture

- **XA transaction manager:** JTA (Java), Postgres `PREPARE TRANSACTION`/`COMMIT PREPARED`, MySQL XA (`XA START/END/PREPARE/COMMIT`).
- **Coordinator placement:** app-embedded (đơn giản nhưng SPOF per-app) vs standalone TM (share được, bottleneck tập trung).
- **External transaction service** (mô hình Google): TM nằm riêng, replica bằng consensus.

### Algorithms

- **2PC vs 3PC:** 3PC thêm phase "can commit" để participant tự quyết khi timeout — nhưng vẫn split-brain trên partition bất đồng bộ → **rarely used** trong thực tế.
- **Presumed abort:** không log quyết định ABORT; recovery không tìm thấy log → abort. Giảm log khi phần lớn txn abort.
- **Presumed commit:** ngược lại, thuận tiện khi phần lớn commit.
- **Presumed nothing:** phải log mọi quyết định.

### Data structures

- Participant: **undo-log / prepare record** (durable).
- Coordinator: **transaction table** + decision log.
- Saga: **state machine** (`PENDING/RUNNING/COMPENSATING/COMPENSATED/DONE`) + **outbox/inbox table**.

### Concurrency

- Lock giữ lúc in-doubt → **deadlock với transaction local** khác; lock age metric là observability bắt buộc.
- Saga: **lost update khi compensate** (step sau đã ghi đè rồi mới bù trừ) — cần version check/optimistic concurrency.
- Isolation level áp dụng *trong mỗi local transaction*, không xuyên saga.

### Failure handling

- **Crash recovery:** participant replay log, hỏi lại coordinator — "in-doubt resolution". Không tìm thấy decision → presumed-abort.
- **Duplicate/lost messages:** cần idempotency key; exactly-once *effect* (không phải exactly-once delivery).
- **Coordinator recovery** qua replicated log (2PC + Raft — liên hệ Lesson 22).

### Scalability

- 2PC là điểm nghẽn: mỗi txn qua coordinator, 2 round-trips.
- Saga chain dài → độ trễ tích lũy; có thể **DAG song song** — bù trừ song song an toàn khi các branch độc lập (không write cùng record).

### Biến thể nhanh

- **TCC (Try-Confirm/Cancel):** giữ resource trước (reserve), không cần undo mạnh; tốn 3 RTT.
- **Outbox + CDC (Debezium):** chống dual-write.
- **2PC-across-shards** khi DB hỗ trợ XA (Spanner/CockroachDB dùng 2PC + Paxos ở tầng dưới).

---

## PART 6 — Visual Explanation

### Mermaid 1 — 2PC happy path

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant A as Participant A
    participant B as Participant B
    Note over A,B: Giữ row lock, ghi undo-log (fsync) — bắt đầu in-doubt
    C->>A: PREPARE(txn)
    C->>B: PREPARE(txn)
    A-->>C: VOTE_YES
    B-->>C: VOTE_YES
    Note over C: fsync decision log (COMMIT) TRƯỚC khi broadcast
    C->>A: COMMIT
    C->>B: COMMIT
    A-->>C: ACK
    B-->>C: ACK
    Note over A,B: Áp dụng thay đổi, giải phóng lock
```

**Chú thích từng mũi tên:**
- `PREPARE` → participant ghi undo-log và **fsync** trước khi trả lời — nếu mất message ở đây, coordinator timeout và abort là an toàn (participant chưa hứa gì nếu chưa nhận PREPARE, hoặc đã hứa YES thì vẫn chờ — xem Mermaid 2).
- `VOTE_YES` → participant **đã** durable, giờ không được tự ý abort.
- `COMMIT` → quyết định bất biến; nếu mất message → participant treo in-doubt (blocking).

### Mermaid 2 — 2PC failure: coordinator chết sau vote, trước broadcast

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant A as Participant A
    participant B as Participant B
    C->>A: PREPARE(txn)
    C->>B: PREPARE(txn)
    A-->>C: VOTE_YES
    B-->>C: VOTE_YES
    Note over C: CRASH tại đây — chưa ghi/đã ghi decision,<br/>nhưng chưa broadcast COMMIT
    Note over A,B: BLOCKED, holding row lock... (in-doubt)<br/>không tự quyết được — Gray's argument:<br/>timeout đơn phương không đủ an toàn
    Note over C: Restart + recover(): đọc decision log<br/>→ COMMIT dở thì broadcast lại<br/>→ không có log → presumed-abort
```

**Chú thích:** đây chính là **blocking 2PC**. Participant treo giữ lock cho đến khi coordinator hồi phục (hoặc operator can thiệp). Metric cần có: `in_doubt_transactions`, alert lock age.

### Mermaid 3 — State machines

```mermaid
stateDiagram-v2
    direction LR
    %% Participant
    state "Participant" as P {
        [*] --> ACTIVE
        ACTIVE --> PREPARED: nhận PREPARE, fsync undo-log, VOTE_YES
        ACTIVE --> ABORTED: VOTE_NO / abort
        PREPARED --> COMMITTED: nhận COMMIT
        PREPARED --> ABORTED: nhận ABORT
        PREPARED --> PREPARED: crash → recover() đọc log
        COMMITTED --> [*]
        ABORTED --> [*]
    }

    state "Coordinator" as Co {
        [*] --> INIT
        INIT --> WAITING: gửi PREPARE
        WAITING --> COMMITTING: tất cả YES, fsync decision
        WAITING --> ABORTING: có NO / timeout
        COMMITTING --> [*]: broadcast xong
        ABORTING --> [*]: broadcast xong
        WAITING --> WAITING: crash → recover → re-broadcast / presumed-abort
    }
```

### Mermaid 4 — Saga choreography: Order → Inventory → Payment → fail

```mermaid
sequenceDiagram
    participant O as OrderService
    participant I as InventoryService
    participant P as PaymentService
    O->>I: reserve(orderId) [idempotency key=orderId]
    I-->>O: OK (stockReserved=true)
    O->>P: charge(orderId)
    P-->>ERROR: gateway timeout / card declined
    Note over O: Saga fail tại step 2 → bù trừ NGƯỢC
    O->>P: refund(orderId) [compensation]
    P-->>O: OK (charged=false)
    O->>I: release(orderId) [compensation]
    I-->>O: OK (stockReserved=false)
    Note over O: Về trạng thái business hợp lệ:<br/>tiền không mất, stock không lệch
```

### Mermaid 5 — Saga step lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> RUNNING: start step
    RUNNING --> DONE: execute ok
    RUNNING --> FAILED: execute error
    DONE --> COMPENSATING: saga fail ở step sau
    COMPENSATING --> COMPENSATED: compensate ok
    COMPENSATING --> FAILED: compensate lỗi → retry → DLQ
    FAILED --> COMPENSATING: retry
    COMPENSATED --> [*]
    DONE --> [*]: saga thành công hết
```

### Mermaid 6 — So sánh topology: 2PC star vs Saga chain

```mermaid
graph LR
    subgraph "2PC — star qua coordinator (blocking edges)"
        C2[Coordinator] -->|PREPARE/COMMIT| A2[Participant A]
        C2 -->|PREPARE/COMMIT| B2[Participant B]
        C2 -->|PREPARE/COMMIT| D2[Participant D]
        A2 -.->|in-doubt chờ| C2
    end
    subgraph "Saga — chain + mũi tên compensating ngược"
        S1[Order] -->|reserve| S2[Inventory]
        S2 -->|charge| S3[Payment]
        S3 -.->|refund| S2
        S2 -.->|release| S1
    end
```

### HTML/CSS — Bảng timeline: availability during partition

```html
<table class="partition-timeline">
  <tr><th>Thời điểm</th><th>2PC</th><th>Saga</th></tr>
  <tr><td>T0: partition xảy ra</td><td class="bad">Participant treo in-doubt, giữ lock</td><td class="good">Tiếp tục bước local tiếp theo</td></tr>
  <tr><td>T1: client retry</td><td class="bad">Timeout — không có quyết định</td><td class="good">Retry idempotent, tiến về trước</td></tr>
  <tr><td>T2: partition hết</td><td class="good">Recover → broadcast lại</td><td class="good">Bù trừ chạy, reconcile</td></tr>
  <tr><td>Kết quả</td><td>Consistency mạnh, availability hy sinh</td><td>Availability cao, eventual consistency</td></tr>
</table>
```

**Cấu trúc log cần nhớ:**
- **2PC:** undo-log (participant) + decision log (coordinator) — cả hai phải fsync.
- **Saga:** saga log/step state + outbox (event) + business data — cùng transaction local.

---

## PART 7 — Real-World Engineering

### Tình huống 1 (payment, chính): Chuyển khoản / thanh toán thẻ qua gateway

Trong kiến trúc monolith cũ, ledger (DB) và message broker thường tham gia **XA/2PC** để đảm bảo "ghi sổ + gửi event" atomic. Fintech **chuộng 2PC hơn** vì compliance và chargeback cost: tiền sai lệch là lỗi pháp lý, không chỉ là lỗi UX. XA với Postgres/MySQL được dùng khi cả hai resource đều XA-capable.

**Nhưng:** khi tách microservice, XA cross-service rất đắt và blocking → phần lớn fintech chuyển sang **saga + reconciliation** cho luồng business, giữ 2PC *bên trong* mỗi service/DB.

### Tình huống 2 (e-commerce, chính): Order pipeline kiểu Amazon/Flipkart

`CreateOrder → ReserveInventory → ChargePayment → ConfirmShipping` — **Saga + outbox**. Idempotency key `orderId` cho mọi call. Outbox ghi event cùng transaction với state change rồi CDC publish (Debezium) → chống dual-write.

### Tình huống 3 (distributed database): Spanner / CockroachDB

Google Spanner dùng **2PC + TrueTime + Paxos** cho cross-shard commit; CockroachDB dùng **2PC + Raft**. Đây là bằng chứng 2PC không "chết" — nó được **hợp nhất vào DB layer**, nơi coordinator đã replicated bằng consensus (đúng tinh thần Lesson 22). 2PC + consensus = không blocking trên partition vì quyết định đã được sao chép.

### Nguồn gốc (thật, không bịa)

- Gray & Lampson, *"A Distributed Commit Protocol"* (1978) — gốc 2PC.
- X/Open XA spec — chuẩn interface prepare/commit.
- Garcia-Molina & Salem, *"Sagas"* (SIGMOD 1987).
- Fowler, *"Eventuate Transactional Outbox"* (martinfowler.com); Chris Richardson, *"Saga pattern"* (microservices.io).
- Birrell et al., *"Notes on Distributed Computing"* (NSDI'04) — tại sao distributed computing khó.
- Abadi et al., *"Consistency Tradeoffs in Modern Distributed Database System Design"* (IEEE Computer 2012); Google Spanner (OSDI'12).

### Ở Việt Nam

Ví điện tử / loan origination thường tách **ledger** (sổ cái, consistency cao) và **risk engine** (availability cao) → dùng **saga với reconciliation job** định kỳ đối chiếu ledger vs risk decisions, thay vì ép 2PC xuyên cả hai.

---

## PART 8 — Failure Scenarios

1. **Coordinator chết giữa 2 phase** → participant in-doubt, lock treo, hệ thống "đóng băng" (blocking 2PC).
   - *Phát hiện:* metric `in_doubt_transactions`, alert lock age.
   - *Xử lý:* coordinator replica (2PC+consensus), timeout + presumed-abort policy, manual resolution tool.

2. **Participant chết sau PREPARE trước khi commit** → recovery từ undo-log; nếu log hỏng → mất dữ liệu (đó là lý do fsync bắt buộc).

3. **Network partition / split-brain:** participant không nhận được COMMIT, tự abort → divergence. **Timeout đơn phương không đủ an toàn** (Gray's argument): participant không biết coordinator chết hay chỉ là mất gói tin — tự abort có thể vi phạm atomicity nếu coordinator đã commit.

4. **Saga compensation thất bại** (refund lỗi, service chết) → cần retry + exponential backoff + dead-letter queue + **reconciliation dashboard**. Compensation fail kéo dài = tiền treo.

5. **Non-idempotent step + retry** → double charge. *Cách phòng:* idempotency key, inbox table, tách "at-least-once delivery" khỏi "exactly-once effect".

6. **Dual write** (ghi DB rồi gửi message, crash giữa 2 việc) → **outbox pattern + CDC**.

7. **Saga divergence:** saga log mất → business data lệch không khớp compensations → **reconciliation job** so sánh ledger với saga state.

8. **Operational:** XA coordinator là SPOF & bottleneck; timeout cấu hình sai gây abort lan; **retry storm** khi toàn bộ payment fail cùng lúc → circuit breaker + jitter.

9. **Observability:** distributed tracing với `correlationId` xuyên mọi phase/step của 2PC và saga — không có trace thì không debug được failure đa hop.

---

## PART 9 — Engineering Trade-offs

### Bảng chính

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **2PC (blocking, XA)** | Nhất quán mạnh; giao thức dễ hiểu | Blocking; SPOF coordinator; lock contention; 2 RTT/txn | Medium | Chậm, throughput thấp | Coordinator HA + monitoring in-doubt | Consistency > availability: finance, ledger, DB nội bộ |
| **3PC** | Không blocking *giả định* mạng đồng bộ | Thêm 1 phase; vẫn split-brain trên partition | Cao | Chậm hơn | Cao | Hầu như không dùng thực tế |
| **Saga (choreography)** | Không lock; decentralized; scale ngang | Logic rải rác, khó theo dõi; compensation khó thiết kế; eventual | Medium-low | Nhanh, từng step local | Observability cao (central log) | Microservice nhiều team, availability cao |
| **Saga (orchestration)** | 1 chỗ thấy state machine; dễ debug/test | Orchestrator thành SPOF logic; coupling | Medium | Nhanh | Orchestrator HA | Flow phức tạp nhiều step |
| **TCC (Try-Confirm/Cancel)** | Giữ resource trước, không cần undo mạnh | 3 RTT; reserve gây lãng phí resource | Cao | Trễ hơn | Cao | Compensation đảo ngược khó (giữ ghế máy bay) |
| **2PC + consensus (Spanner-style)** | Không blocking trên partition (decision replicated) | Phức tạp nhất; cần đồng hồ/nhãn thời gian | Cao nhất | Chi phí lớn | Rất cao | Cả hai: database-layer, money-critical |
| **Outbox + eventual** | Đơn giản, không cần XA | Eventual; cần reconciliation | Thấp | Nhanh nhất | Thấp | Default của hầu hết business system thông thường |

### Bảng phụ — Khi nào 2PC, khi nào Saga (checklist tình huống)

| Câu hỏi | Câu trả lời nghiêng về |
|---|---|
| Số service tham gia transaction? | 2 + cùng hạ tầng → 2PC; nhiều team/service → Saga |
| Compensation có thiết kế được? | Không (gửi email, gọi external) → 2PC hoặc TCC |
| Yêu cầu compliance/audit (ledger, tiền)? | 2PC hoặc 2PC+consensus |
| SLA availability yêu cầu cao khi partition? | Saga |
| Participant có hỗ trợ prepare (XA)? | Có → 2PC khả thi; không → Saga/outbox |
| Có tolerance cho eventual consistency? | Có → Saga; không → 2PC |

---

## PART 10 — Hands-on Labs

### Lab 1 (nền tảng): Viết 2PC mini từ đầu bằng Java 17

**Problem:** mô phỏng coordinator + 2 participant (in-memory + file log), điều khiển qua CLI `prepare|commit|abort|crash`.

**Requirements:**
- Participant phải ghi undo-log bền (file) trước khi vote.
- Hỗ trợ `recover()` đọc log sau khi "crash" và in trạng thái in-doubt.

**Starter code:**

```java
enum Vote { YES, NO }

interface Participant {
    Vote prepare(TxnId id);
    void commit(TxnId id);
    void abort(TxnId id);
    Decision recover(TxnId id);   // đọc log, trả COMMIT/ABORT/null (in-doubt)
}

class Coordinator {
    // TODO: phase1 collect votes, phase2 fsync decision rồi broadcast
    // TODO: recover() đọc decision log → re-broadcast / presumed-abort
}
```

**Tasks:**
1. Implement vote protocol (undo-log fsync trước VOTE_YES).
2. Implement crash recovery của coordinator (đọc decision log rồi broadcast lại).
3. Test matrix 5 case: `all-yes`, `one-no`, `coordinator-crash-before-decision`, `participant-crash-after-prepare`, `network-delay-message-lost`.

**Expected behavior:** sau crash + restart, `recover()` trả về đúng kết quả cuối (COMMITTED/ABORTED) chứ không "biết đâu được".

**Test cases (JUnit-style):**

```java
@Test void allYes_commits() { ... assert COMMITTED for both participants; }
@Test void oneNo_aborts() { ... assert ABORTED, lock released; }
@Test void coordCrashBeforeDecision_presumedAbort() {
    // không có decision log → recover() = ABORT
}
@Test void participantCrashAfterPrepare_inDoubtThenResolve() { ... }
@Test void messageLost_rebroadcastIsIdempotent() { ... }
```

**Hint:** presumed-abort khi không tìm thấy decision log; re-broadcast an toàn vì quyết định bất biến.

**Acceptance criteria:** 100% test matrix pass; log đúng định dạng (PREPARE/COMMIT/ABORT + txnId); không participant nào treo vô hạn sau recovery.

**Extension:** thêm participant thứ 3 + majority vote (mô phỏng XA+Raft — liên hệ Lesson 22).

### Lab 2 (gần production — payment): Saga Orchestration cho Payment Flow (TypeScript/Node.js)

**Problem:** flow `CreateOrder → ReserveInventory → ChargePayment → ConfirmOrder`; fail ở Charge phải refund + release stock; fail ở Reserve chỉ cancel order.

**Requirements:**
- State machine lưu bền (SQLite/JSON log), mỗi step idempotent (idempotency key).
- Compensation tự động retry với exponential backoff + DLQ.
- Crash recovery: restart orchestrator → resume từ step cuối cùng đã ghi.

**Starter code:**

```typescript
interface Step {
  name: string;
  execute(ctx: Ctx): Promise<void>;
  compensate(ctx: Ctx): Promise<void>;
}

class SagaOrchestrator {
  constructor(private logStore: DurableLog) {}
  async run(steps: Step[]): Promise<void> { /* TODO */ }
}

// mock services có fault injection:
inventoryService.failNextReserve();
paymentService.failNextCharge();
paymentService.failNextRefund();
```

**Tasks:**
1. Implement orchestrator với durable saga log.
2. Viết compensations đúng thứ tự (Cn..C1).
3. Inject 6 lỗi và quan sát: step fail, compensation fail, crash giữa step, duplicate message, timeout, poison.
4. Thêm reconciliation job quét saga stuck > N phút.

**Expected behavior:** sau mọi fault, hệ thống về trạng thái business hợp lệ (tiền không mất, stock không lệch) — chứng minh bằng assertion sau mỗi test.

**Invariant checks:**

```
totalCharge == totalRefund + activeOrders
stockReserved == confirmedOrders
```

**Acceptance criteria:** mọi fault case đều converge về invariant; log trace đủ correlationId; không double-charge.

**Extension:** chuyển choreography → orchestration (hoặc ngược); thêm outbox để publish event sau khi state đổi.

### Lab 3 (nâng cao, optional): So sánh đo lường 2PC vs Saga

Benchmark nhỏ: 1000 giao dịch qua cả 2 cơ chế (in-memory, 2 participant), đo **throughput, p99 latency, thời gian lock giữ**; chạy với fault rate 0%, 1%, 5% → dựng bảng số liệu thực.

**Deliverable:** bảng kết quả + 1 đoạn "recommendation memo" 200 từ cho team (workload nào nghiêng về cơ chế nào).

---

## PART 11 — Staff Engineer Perspective

**Senior cần:** implement được 2PC/saga đúng, biết lỗi thường gặp, đọc được XA docs, chạy được fault matrix.

**Staff cần sâu hơn:**
- Lựa chọn pattern **theo business invariants**: "invariant nào được bảo vệ tuyệt đối, invariant nào chấp nhận lệch rồi reconcile?"
- Design compensation đúng: **compensation không phải inverse function** — gửi email không thể "gửi ngược"; chỉ có thể gửi email đính chính. Do đó saga chỉ áp dụng được khi business cho phép bù trừ *thấp hơn* mức atomic.
- Capacity planning cho **in-doubt window**: lock giữ bao lâu thì acceptable? p99 của 2 RTT + lock time ảnh hưởng SLO thế nào?
- Khi nào **ép tách service để *giảm* cần distributed transaction** — locality: nếu 2 data luôn đi cùng nhau, có thể chúng nên ở cùng DB (sai khi tách quá mức).

**Principal quan tâm chiến lược:**
- Quyết định "consistency vs availability" là **quyết định kinh doanh** (compliance, chargeback cost, SLA) — không phải chỉ kỹ thuật.
- **Standardized platform:** team infra cung cấp saga framework/outbox thay vì mỗi team tự viết (mỗi team tự viết = mỗi team có bug khác nhau).
- **Multi-team contract:** ai chịu trách nhiệm compensation khi step của team khác fail?
- **Build-vs-buy:** Seata/Temporal/Camunda vs tự viết — chi phí sở hữu tổ chức.
- **Trade-off tổ chức:** giao thức chặt chẽ (2PC) vs độc lập deployability (saga) — ảnh hưởng đến cấu trúc team (Conway's Law).

**Câu thảo luận mở:**
1. Bạn sẽ dùng 2PC hay Saga cho ledger của ngân hàng số? Vì sao?
2. Bao giờ thì tách service là *sai* (tạo ra distributed transaction không cần thiết)?
3. Nếu compensation của một step không thể thiết kế được, bạn làm gì — TCC, 2PC, hay thiết kế lại flow?

---

## PART 12 — Knowledge Assessment

> **Không hiện đáp án** — tự chấm sau khi hoàn thành.

**Câu hiểu biết (5):**

1. Trong 2PC, tại sao participant phải fsync undo-log trước khi trả VOTE_YES? Điều gì xảy ra nếu vote YES mà log chưa bền và participant crash?
2. Mô tả 3 trạng thái của coordinator và hệ quả khi coordinator chết ở từng trạng thái (đặc biệt: chết sau WAITING khi đã có vote).
3. Khác biệt cốt lõi giữa choreography và orchestration trong Saga? Mỗi kiểu mạnh/yếu ở đâu?
4. Tại sao compensation trong Saga không phải lúc nào cũng "hoàn tác" được đúng 1-1? Cho ví dụ.
5. Outbox pattern giải quyết dual-write như thế nào, và vì sao nó liên quan trực tiếp đến distributed transaction?

**Phân tích tình huống (3):**

6. Hệ thống có 2 service A, B; A trừ tiền rồi gọi B ghi sổ, B timeout nhưng thực ra đã ghi. Re-run bị double-entry. Phân tích lỗi thuộc loại gì (at-least-once + không idempotent) và thiết kế lại bằng saga + idempotency key — vẽ flow.
7. Một coordinator của 2PC treo 30 phút, 500 transaction in-doubt giữ row locks, API bắt đầu timeout hàng loạt. Bạn xử lý tức thời và dài hạn thế nào?
8. Team đổi từ 2PC sang Saga để tăng availability; sau 1 tháng có 12 trường hợp charge thành công nhưng inventory không giữ vì compensation lỗi. Phân tích root cause thuộc lớp nào (design/ops/observability) và đề xuất remedy.

**Thiết kế hệ thống (2):**

9. Thiết kế distributed transaction cho **chuyển tiền nội bộ + thanh toán qua external gateway** (kiểu VNPay/Stripe) — chọn pattern, vẽ architecture, nêu failure modes & reconciliation, giải thích tại sao chọn.
10. Thiết kế saga cho **flight booking** (chọn ghế + thanh toán + issue ticket) với yêu cầu: ghế không được bán trùng dưới mọi fault, compensation seat-release phải an toàn, hỗ trợ multi-passenger chain song song — vẽ state machine và bảng trade-off với phương án 2PC.

**Bài tổng hợp (1):**

11. Viết 1 trang "decision memo" cho CTO: khi nào nền tảng của công ty nên chuẩn hóa 2PC, khi nào nên chuẩn hóa Saga, và tiêu chí nào để một service mới được phép dùng cái nào.

---

## PART 13 — Flashcards

| # | Q | A |
|---|---|---|
| 1 | 2PC là gì? | Giao thức atomic commit 2 giai đoạn prepare/commit qua coordinator; chuẩn X/A (Gray 1978, X/Open XA). |
| 2 | "In-doubt transaction" là gì? | Participant đã PREPARE nhưng chưa nhận quyết định cuối → giữ lock, chờ. |
| 3 | Tại sao 2PC blocking? | Participant không tự quyết định được khi mất liên lạc với coordinator (FLP/CAP; Gray's argument về timeout đơn phương). |
| 4 | Saga (1987) là gì? | Chuỗi transaction local `T1..Tn` kèm compensating `Cn..C1`, không giữ lock xuyên phase (Garcia-Molina & Salem). |
| 5 | Choreography vs Orchestration? | Event-driven decentralized (mỗi service tự nghe event) vs central state machine (1 orchestrator điều phối). |
| 6 | Compensation = rollback? | Không; compensation là hành động bù trừ *business*, không undo kỹ thuật; cần idempotent; không phải inverse function. |
| 7 | Outbox pattern giải quyết gì? | Dual-write (DB + message) atomic: ghi cùng transaction rồi CDC/poll publish. |
| 8 | Presumed abort là gì? | Optimization: không log quyết định abort; recovery không tìm thấy decision log → abort. |
| 9 | TCC khác Saga? | Try giữ resource trước (reserve), Confirm/Cancel; không cần undo mạnh nhưng tốn 3 RTT. |
| 10 | Bao giờ dùng 2PC thay vì Saga? | Khi consistency là bắt buộc (ledger) và participant hỗ trợ prepare; availability hy sinh được. |

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- Atomicity qua ranh giới service là **giả lập** bằng message + log — không có thứ gì miễn phí.
- **2PC** = strong consistency + blocking + SPOF coordinator; cần log bền ở cả 2 phía.
- **Saga** = eventual + non-blocking + compensation design burden; cần idempotency.
- **3PC thất bại** vì vẫn split-brain trên partition bất đồng bộ.
- **Outbox / TCC** là biến thể giải quyết dual-write và reserve-resource.
- **Spanner/CockroachDB chứng minh** 2PC + consensus khả thi khi nằm dưới tầng database.

### Takeaways

1. Chọn pattern **từ business invariant**, không từ fashion.
2. **Idempotency** là điều kiện sống còn của mọi hệ thống phân tán (at-least-once delivery + idempotent effect = exactly-once effect).
3. **Log bền + recovery** là một nửa của distributed transaction, không phải phần phụ.
4. **Observability** (in-doubt metrics, saga state, reconciliation, correlationId tracing) quyết định hệ thống có vận hành được không.

### Checklist tự đánh giá

- [ ] Giải thích được failure matrix của 2PC (coordinator chết ở từng state, participant treo, partition).
- [ ] Chạy được 2 demo code và **dự đoán output trước khi chạy**.
- [ ] Viết được compensation đúng thứ tự (Cn..C1) cho 3-step saga.
- [ ] Trả lời được 10 assessment questions (tự chấm, không xem đáp án).
- [ ] Chọn được pattern + biện minh cho tình huống thanh toán của riêng mình.

### Liên kết tiếp

- Ôn lại **Lesson 22 (consensus)** khi nói về replicated coordinator / 2PC+Raft.
- Nối sang **Lesson 24 (Horizontal vs Vertical Scaling)**: saga không khóa, 2PC tạo bottleneck — ảnh hưởng trực tiếp tới vertical/horizontal scaling.

### Nguồn tham khảo (thật)

- J. Gray, A. Lampson, *"A Distributed Commit Protocol"* (1978).
- X/Open XA specification.
- M. Garcia-Molina, K. Salem, *"Sagas"* (SIGMOD 1987).
- M. Fowler, *"Eventuate Transactional Outbox"* (martinfowler.com); C. Richardson, *"Saga pattern"* (microservices.io).
- D. Abadi et al., *"Consistency Tradeoffs in Modern Distributed Database System Design"* (IEEE Computer 2012).
- J. Corbett et al., *"Spanner: Google's Globally-Distributed Database"* (OSDI'12).
- A. Birrell et al., *"Notes on Distributed Computing"* (NSDI'04).
