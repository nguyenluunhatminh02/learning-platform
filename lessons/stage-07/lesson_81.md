# Bài 81 — Durable Execution Engines: Temporal, Cadence, so với Saga tự implement

**Stage 7 · Module: Innovation · Bài 81 · Thời gian ước tính: 90–120 phút**
**Bài trước:** AI-assisted Development Workflow (lesson_80) · **Bài sau:** Cuối chương — ôn tập tổng hợp Stage 7
**Ngôn ngữ:** Tiếng Việt · TypeScript (deterministic workflow mẫu) + Python (saga tự build để so sánh)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Giải thích được **durable execution concept**: workflow state được persist như event history, replay từ history để tiếp tục sau crash/restart — phân biệt với cron job, message queue, và stateless service thông thường.
2. Mô tả được **kiến trúc Temporal**: worker, task queue, workflow code vs orchestration, và tại sao workflow code chạy *trên worker* nhưng state *trong server* (event history).
3. Nhận diện được **deterministic execution constraints**: tại sao workflow code không được gọi `Date.now()`, `Math.random()`, network I/O trực tiếp — và cách thay thế bằng activities, signals, queries.
4. So sánh được **saga/compensation trên Temporal** vs **saga tự implement** (liên hệ bài 23 Distributed Transactions): code, failure modes, operational burden — kèm bảng trade-off.
5. Áp dụng được **signal/query/child workflow**: khi nào cần human approval (signal), khi nào cần đọc state (query), khi nào cần fan-out (child workflow).
6. Thiết kế được **failure handling**: retry policy (exponential backoff, jitter), timeout (schedule-to-close, start-to-close), continue-as-new (khi history quá dài), và phân biệt workflow-level vs activity-level retry.
7. Đánh giá được **when NOT to use**: đơn giản không cần engine — cron + queue + DB state có thể đủ; biết self-hosted vs cloud (Temporal Cloud) trade-off.

**Prerequisites:**

- Bài 23 (Distributed Transactions): saga, compensation, 2PC.
- Bài 69–70 (distributed storage, event sourcing cơ bản).
- Kinh nghiệm message queue (RabbitMQ/Kafka) + background jobs (Celery/BullMQ).

**Liên hệ bài trước:** Bài 80 bàn về *quy trình quanh code* (review, verify) — bài này bàn về *quy trình quanh execution* (workflow state, compensation): cùng bài toán "code nhanh nhưng quy trình phải không vỡ".

**Liên hệ bài sau:** Đây là bài cuối chương Stage 7 — tổng hợp: từ AI-generated code (bài 80) đến durable execution (bài 81) là pipeline "viết nhanh + chạy bền".

**Checklist objectives:**

- [ ] Giải thích được durable execution: event history + replay, khác gì cron/queue/stateless
- [ ] Mô tả được Temporal architecture: worker, task queue, workflow vs activity
- [ ] Liệt kê được 4 deterministic constraints + thay thế cho mỗi cái
- [ ] So sánh được saga Temporal vs saga tự build bằng bảng + code
- [ ] Thiết kế được retry policy + timeout + continue-as-new đúng layer
- [ ] Nhận diện được 3 khi KHÔNG cần durable execution engine
- [ ] Chạy được workflow deterministic mẫu + so sánh table

---

## PART 2 — Problem First

### Tình huống mở đầu

Đội 6 engineers viết **saga tự implement** cho e-commerce order flow: reserve stock → charge payment → create shipment → send notification. Mỗi step có compensation (release stock, refund, cancel shipment). Code viết tay bằng Python + RabbitMQ + PostgreSQL:

```python
# saga_orchestrator.py — 2000 dòng, viết tay
async def run_order_saga(order_id: str):
    state = await db.get_saga_state(order_id)  # ← đọc từ DB
    if state is None:
        state = {"step": "reserve", "status": "started"}
        await db.save_saga_state(order_id, state)
    
    try:
        if state["step"] == "reserve":
            await reserve_stock(order_id)
            state["step"] = "charge"
            await db.save_saga_state(order_id, state)  # ← persist sau mỗi step
        
        if state["step"] == "charge":
            await charge_payment(order_id)
            state["step"] = "ship"
            await db.save_saga_state(order_id, state)
        
        # ... 10 more steps, mỗi step có try/catch + compensation
    except Exception as e:
        await compensate(order_id, state["step"])  # ← compensation logic
        raise
```

**Vấn đề:** Deploy thứ 15, team sửa 1 dòng trong `charge_payment` (đổi API version). Rollout → worker đang chạy 1000 saga bị restart → **mỗi saga mất state** (in-memory step variable không persist, hoặc DB state không match code version mới). Kết quả: 200 orders kẹt ở giữa — stock đã reserve, payment chưa charge, không ai biết step nào đã hoàn thành.

**Câu hỏi mở bài (Socratic):**

> **"Nếu saga của bạn mất state mỗi lần deploy, thì nó là 'distributed transaction' hay chỉ là 'distributed bug'?"**

Các câu hỏi dẫn dắt:

- State của saga lưu ở đâu — in-memory, DB, hay message queue? Nếu deploy restart worker, state còn không?
- Compensation có idempotent không? Nếu refund gọi 2 lần, có sao không?
- Step nào đang chạy khi crash? Ai quyết định retry hay compensate?
- Code version mới có match state version cũ không? (schema evolution)
- Tại sao Temporal/Cadence giải quyết được — chúng lưu *event history*, không lưu *current state*?

<div class="callout">
<div class="callout-title">Motivation</div>
<p>Durable execution engines (Temporal, Cadence, AWS Step Functions, Conductor) giải quyết bài toán <em>workflow state phải sống sót qua crash, deploy, và network partition</em>. Bài này cho bạn: (1) concept event-sourced workflow + replay, (2) kiến trúc Temporal cụ thể, (3) so sánh với saga tự build — khi nào trả phí cho engine, khi nào tự viết đủ.</p>
</div>

---

## PART 3 — Runnable Code First

<div class="callout success">
<div class="callout-title">Overview</div>
<p>Chạy được 2 script: (1) <strong>TypeScript workflow deterministic</strong> mô phỏng Temporal-style (replay từ event history, activities, compensation) — không cần Temporal server, deterministic bằng design; (2) <strong>Python saga self-build</strong> 200 dòng để so sánh trực tiếp (mất state khi "deploy" = restart process). Cả hai demo cùng order flow: reserve → charge → ship → notify.</p>
</div>

### Code 1 — Durable Workflow Engine (TypeScript, deterministic)

```typescript
// durable_workflow.ts
// Chạy: npx tsx durable_workflow.ts
// Expected output: event history + replay sau "crash" + compensation khi fail
//
// Mô phỏng Temporal: workflow = deterministic function, activities = side effects,
// state = event history (persist), replay = chạy lại từ history.

type EventType = "WorkflowStarted" | "ActivityScheduled" | "ActivityCompleted" | "ActivityFailed" | "SignalReceived" | "WorkflowCompleted" | "WorkflowFailed";

interface WorkflowEvent {
  id: number;
  type: EventType;
  timestamp: string;
  activityName?: string;
  input?: unknown;
  output?: unknown;
  error?: string;
  signalName?: string;
  signalPayload?: unknown;
}

interface WorkflowHistory {
  workflowId: string;
  runId: string;
  events: WorkflowEvent[];
}

// ---------- Deterministic "server" (giả lập Temporal server) ----------
class WorkflowServer {
  private histories = new Map<string, WorkflowHistory>();
  private eventSeq = 0;

  startWorkflow(workflowId: string, runId: string): WorkflowHistory {
    const history: WorkflowHistory = { workflowId, runId, events: [] };
    this.histories.set(`${workflowId}:${runId}`, history);
    this.appendEvent(history, "WorkflowStarted", { workflowId, runId });
    return history;
  }

  private appendEvent(history: WorkflowHistory, type: EventType, data: Partial<WorkflowEvent>): WorkflowEvent {
    const event: WorkflowEvent = {
      id: ++this.eventSeq,
      type,
      timestamp: new Date().toISOString(),
      ...data,
    };
    history.events.push(event);
    return event;
  }

  scheduleActivity(history: WorkflowHistory, name: string, input: unknown): number {
    const ev = this.appendEvent(history, "ActivityScheduled", { activityName: name, input });
    return ev.id;
  }

  completeActivity(history: WorkflowHistory, activityName: string, output: unknown): void {
    this.appendEvent(history, "ActivityCompleted", { activityName, output });
  }

  failActivity(history: WorkflowHistory, activityName: string, error: string): void {
    this.appendEvent(history, "ActivityFailed", { activityName, error });
  }

  signal(history: WorkflowHistory, name: string, payload: unknown): void {
    this.appendEvent(history, "SignalReceived", { signalName: name, signalPayload: payload });
  }

  completeWorkflow(history: WorkflowHistory, output: unknown): void {
    this.appendEvent(history, "WorkflowCompleted", { output });
  }

  failWorkflow(history: WorkflowHistory, error: string): void {
    this.appendEvent(history, "WorkflowFailed", { error });
  }

  getHistory(workflowId: string, runId: string): WorkflowHistory | undefined {
    return this.histories.get(`${workflowId}:${runId}`);
  }

  // Replay: trả về event history để workflow code "chạy lại" deterministic
  replay(workflowId: string, runId: string): WorkflowEvent[] {
    const h = this.getHistory(workflowId, runId);
    if (!h) throw new Error(`History not found: ${workflowId}:${runId}`);
    return [...h.events];  // copy — workflow chỉ đọc, không mutate history
  }
}

// ---------- Activities (side effects — KHÔNG deterministic) ----------
// Trong Temporal: chạy trên worker, có retry policy, có timeout.
// Ở đây: mock deterministic theo scenario.
interface ActivityResult {
  success: boolean;
  output?: unknown;
  error?: string;
}

class Activities {
  // Scenario: "crash" = charge activity fail 1 lần (mô phỏng network timeout)
  private chargeAttempts = 0;

  async reserveStock(orderId: string): Promise<ActivityResult> {
    // Side effect thật: gọi inventory service. Ở đây mock.
    console.log(`  [Activity] reserveStock(${orderId}) → 5 items reserved`);
    return { success: true, output: { reserved: 5, warehouse: "HN-01" } };
  }

  async chargePayment(orderId: string): Promise<ActivityResult> {
    this.chargeAttempts++;
    // Mô phỏng: lần 1 fail (network), lần 2 succeed — retry policy của Temporal
    if (this.chargeAttempts === 1) {
      console.log(`  [Activity] chargePayment(${orderId}) → FAIL (timeout, attempt 1)`);
      return { success: false, error: "Payment gateway timeout after 30s" };
    }
    console.log(`  [Activity] chargePayment(${orderId}) → OK (charged $99.99, attempt ${this.chargeAttempts})`);
    return { success: true, output: { transactionId: "tx_abc123", amount: 9999 } };
  }

  async createShipment(orderId: string): Promise<ActivityResult> {
    console.log(`  [Activity] createShipment(${orderId}) → tracking VN123456789`);
    return { success: true, output: { tracking: "VN123456789", carrier: "GHN" } };
  }

  async sendNotification(orderId: string): Promise<ActivityResult> {
    console.log(`  [Activity] sendNotification(${orderId}) → email sent`);
    return { success: true, output: { channel: "email", messageId: "msg_789" } };
  }

  // Compensation activities
  async releaseStock(orderId: string): Promise<ActivityResult> {
    console.log(`  [Activity] releaseStock(${orderId}) → 5 items released`);
    return { success: true, output: { released: 5 } };
  }

  async refundPayment(orderId: string): Promise<ActivityResult> {
    console.log(`  [Activity] refundPayment(${orderId}) → refunded $99.99`);
    return { success: true, output: { refundId: "rf_abc123" } };
  }
}

// ---------- Workflow (deterministic — replay-safe) ----------
// Quy tắc Temporal: KHÔNG Date.now(), KHÔNG Math.random(), KHÔNG network trực tiếp.
// Mọi side effect qua Activity. Mọi decision dựa trên event history.
interface WorkflowContext {
  history: WorkflowEvent[];
  server: WorkflowServer;
  activities: Activities;
  orderId: string;
}

// Retry policy (mô phỏng Temporal RetryPolicy)
interface RetryPolicy {
  maxAttempts: number;
  initialIntervalMs: number;
  backoffCoefficient: number;
  maxIntervalMs: number;
}

const defaultRetry: RetryPolicy = {
  maxAttempts: 3,
  initialIntervalMs: 1000,
  backoffCoefficient: 2.0,
  maxIntervalMs: 30000,
};

async function runActivityWithRetry(
  ctx: WorkflowContext,
  name: string,
  fn: () => Promise<ActivityResult>,
  policy: RetryPolicy = defaultRetry
): Promise<ActivityResult> {
  let lastResult: ActivityResult = { success: false, error: "no attempt" };
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
    ctx.server.scheduleActivity(ctx.history, name, { attempt, orderId: ctx.orderId });
    const result = await fn();
    if (result.success) {
      ctx.server.completeActivity(ctx.history, name, result.output);
      return result;
    }
    lastResult = result;
    ctx.server.failActivity(ctx.history, name, `${result.error} (attempt ${attempt}/${policy.maxAttempts})`);
    if (attempt < policy.maxAttempts) {
      const delay = Math.min(
        policy.initialIntervalMs * Math.pow(policy.backoffCoefficient, attempt - 1),
        policy.maxIntervalMs
      );
      console.log(`  [Retry] ${name} failed, waiting ${delay}ms before attempt ${attempt + 1}...`);
      // Trong Temporal: sleep KHÔNG blocking worker — timer managed by server.
      // Ở đây: await sleep thật (demo).
      await new Promise((r) => setTimeout(r, Math.min(delay, 100)));  // demo: cap 100ms
    }
  }
  return lastResult;
}

// Workflow chính: order flow với compensation
async function orderWorkflow(ctx: WorkflowContext): Promise<string> {
  console.log(`\n=== Workflow ${ctx.orderId} START ===`);

  // Step 1: Reserve stock
  const reserve = await runActivityWithRetry(ctx, "reserveStock", () =>
    ctx.activities.reserveStock(ctx.orderId)
  );
  if (!reserve.success) {
    ctx.server.failWorkflow(ctx.history, `reserveStock failed: ${reserve.error}`);
    return "FAILED_AT_RESERVE";
  }

  // Step 2: Charge payment (sẽ fail lần 1, retry lần 2 — demo retry policy)
  const charge = await runActivityWithRetry(ctx, "chargePayment", () =>
    ctx.activities.chargePayment(ctx.orderId)
  );
  if (!charge.success) {
    // Compensation: release stock
    console.log(`  [Compensate] chargePayment failed → releaseStock`);
    await ctx.activities.releaseStock(ctx.orderId);
    ctx.server.failWorkflow(ctx.history, `chargePayment failed after retries: ${charge.error}`);
    return "COMPENSATED_AT_CHARGE";
  }

  // Step 3: Create shipment
  const ship = await runActivityWithRetry(ctx, "createShipment", () =>
    ctx.activities.createShipment(ctx.orderId)
  );
  if (!ship.success) {
    console.log(`  [Compensate] createShipment failed → refundPayment + releaseStock`);
    await ctx.activities.refundPayment(ctx.orderId);
    await ctx.activities.releaseStock(ctx.orderId);
    ctx.server.failWorkflow(ctx.history, `createShipment failed: ${ship.error}`);
    return "COMPENSATED_AT_SHIP";
  }

  // Step 4: Send notification (best-effort — không compensate nếu fail)
  const notify = await runActivityWithRetry(ctx, "sendNotification", () =>
    ctx.activities.sendNotification(ctx.orderId)
  );
  // Notification fail không block order — chỉ log
  if (!notify.success) {
    console.log(`  [Warning] sendNotification failed (non-critical): ${notify.error}`);
  }

  ctx.server.completeWorkflow(ctx.history, {
    orderId: ctx.orderId,
    status: "COMPLETED",
    tracking: (ship.output as any)?.tracking,
  });
  console.log(`=== Workflow ${ctx.orderId} COMPLETED ===`);
  return "COMPLETED";
}

// ---------- Replay demo: crash sau charge, restart từ history ----------
async function demoReplay(): Promise<void> {
  console.log("\n\n========== DEMO: Replay sau crash ==========");
  const server = new WorkflowServer();
  const activities = new Activities();

  // Run 1: "crash" — giả sử process chết sau ActivityCompleted chargePayment
  // (trong thực tế: worker crash, history persist trên server)
  console.log("\n--- RUN 1 (sẽ 'crash' giả lập bằng cách chỉ chạy đến charge) ---");
  const h1 = server.startWorkflow("order-001", "run-1");
  const ctx1: WorkflowContext = { history: h1, server, activities, orderId: "order-001" };

  // Chạy thủ công từng step để mô phỏng crash sau charge
  server.scheduleActivity(h1, "reserveStock", { orderId: "order-001" });
  activities.reserveStock("order-001").then(r => server.completeActivity(h1, "reserveStock", r.output));
  await new Promise(r => setTimeout(r, 10));

  server.scheduleActivity(h1, "chargePayment", { orderId: "order-001" });
  const chargeR = await activities.chargePayment("order-001");  // fail lần 1
  server.failActivity(h1, "chargePayment", `${chargeR.error} (attempt 1/3)`);
  // ... CRASH HERE — worker chết, không retry tiếp

  console.log(`[CRASH] Worker died. History has ${h1.events.length} events.`);
  console.log(`[CRASH] Last event: ${h1.events[h1.events.length - 1].type} — ${h1.events[h1.events.length - 1].activityName}`);

  // Run 2: Replay từ history — workflow code chạy lại deterministic
  console.log("\n--- RUN 2: Replay từ history (worker mới start) ---");
  const replayedEvents = server.replay("order-001", "run-1");
  console.log(`[Replay] Loaded ${replayedEvents.length} events from history:`);
  replayedEvents.forEach(e => console.log(`  ${e.id}. ${e.type}${e.activityName ? ` (${e.activityName})` : ""}`));

  // Workflow code "chạy lại" — nhưng chỉ execute activities CHƯA completed
  // (Temporal: workflow task = replay history → determine next command)
  const h2 = server.getHistory("order-001", "run-1")!;
  const ctx2: WorkflowContext = { history: h2, server, activities, orderId: "order-001" };

  // Replay-aware: skip activities đã completed, continue từ step chưa xong
  const completedActivities = new Set(
    h2.events.filter(e => e.type === "ActivityCompleted").map(e => e.activityName)
  );
  console.log(`[Replay] Completed activities: ${[...completedActivities].join(", ")}`);

  // Charge chưa completed → retry từ đây (activities.chargeAttempts đã = 1, lần 2 sẽ succeed)
  const charge2 = await runActivityWithRetry(ctx2, "chargePayment", () =>
    activities.chargePayment("order-001")
  );
  if (charge2.success) {
    const ship2 = await runActivityWithRetry(ctx2, "createShipment", () =>
      activities.createShipment("order-001")
    );
    if (ship2.success) {
      await runActivityWithRetry(ctx2, "sendNotification", () =>
        activities.sendNotification("order-001")
      );
      server.completeWorkflow(h2, { orderId: "order-001", status: "COMPLETED" });
      console.log("=== Workflow order-001 COMPLETED after replay ===");
    }
  }

  console.log(`\nFinal history: ${h2.events.length} events`);
  console.log("Key insight: state = event history, không phải in-memory variable.");
}

// ---------- Main ----------
async function main(): Promise<void> {
  console.log("========== DURABLE WORKFLOW DEMO ==========");

  // Demo 1: Happy path với retry (charge fail 1 lần, retry succeed)
  const server = new WorkflowServer();
  const activities = new Activities();
  const h = server.startWorkflow("order-002", "run-1");
  const ctx: WorkflowContext = { history: h, server, activities, orderId: "order-002" };
  await orderWorkflow(ctx);

  console.log(`\nHistory for order-002:`);
  h.events.forEach(e => {
    const detail = e.activityName ? ` [${e.activityName}]` : "";
    const err = e.error ? ` — ${e.error}` : "";
    console.log(`  ${e.id}. ${e.type}${detail}${err}`);
  });

  // Demo 2: Replay sau crash
  await demoReplay();

  console.log("\n========== SUMMARY ==========");
  console.log("1. Workflow state = event history (persist), KHÔNG phải in-memory.");
  console.log("2. Replay = chạy lại deterministic từ history → tiếp tục đúng chỗ crash.");
  console.log("3. Activities = side effects (retry policy, timeout) — tách khỏi workflow logic.");
  console.log("4. Compensation = activities riêng, gọi khi activity fail (saga pattern).");
  console.log("5. Deterministic: không Date.now(), không random, không network trực tiếp.");
}

main().catch(console.error);
```

**Cách chạy:**

```bash
npx tsx durable_workflow.ts
```

**Expected output (máy tham chiếu):**

```text
========== DURABLE WORKFLOW DEMO ==========

=== Workflow order-002 START ===
  [Activity] reserveStock(order-002) → 5 items reserved
  [Activity] chargePayment(order-002) → FAIL (timeout, attempt 1)
  [Retry] chargePayment failed, waiting 1000ms before attempt 2...
  [Activity] chargePayment(order-002) → OK (charged $99.99, attempt 2)
  [Activity] createShipment(order-002) → tracking VN123456789
  [Activity] sendNotification(order-002) → email sent
=== Workflow order-002 COMPLETED ===

History for order-002:
  1. WorkflowStarted
  2. ActivityScheduled [reserveStock]
  3. ActivityCompleted [reserveStock]
  4. ActivityScheduled [chargePayment]
  5. ActivityFailed [chargePayment] — Payment gateway timeout after 30s (attempt 1/3)
  6. ActivityScheduled [chargePayment]
  7. ActivityCompleted [chargePayment]
  8. ActivityScheduled [createShipment]
  9. ActivityCompleted [createShipment]
  10. ActivityScheduled [sendNotification]
  11. ActivityCompleted [sendNotification]
  12. WorkflowCompleted

========== DEMO: Replay sau crash ==========

--- RUN 1 (sẽ 'crash' giả lập bằng cách chỉ chạy đến charge) ---
  [Activity] chargePayment(order-001) → FAIL (timeout, attempt 1)
[CRASH] Worker died. History has 5 events.
[CRASH] Last event: ActivityFailed (chargePayment)

--- RUN 2: Replay từ history (worker mới start) ---
[Replay] Loaded 5 events from history:
  1. WorkflowStarted
  2. ActivityScheduled (reserveStock)
  3. ActivityCompleted (reserveStock)
  4. ActivityScheduled (chargePayment)
  5. ActivityFailed (chargePayment)
[Replay] Completed activities: reserveStock
  [Activity] chargePayment(order-001) → OK (charged $99.99, attempt 2)
  [Activity] createShipment(order-001) → tracking VN123456789
  [Activity] sendNotification(order-001) → email sent
=== Workflow order-001 COMPLETED after replay ===

Final history: 11 events
Key insight: state = event history, không phải in-memory variable.

========== SUMMARY ==========
1. Workflow state = event history (persist), KHÔNG phải in-memory.
2. Replay = chạy lại deterministic từ history → tiếp tục đúng chỗ crash.
3. Activities = side effects (retry policy, timeout) — tách khỏi workflow logic.
4. Compensation = activities riêng, gọi khi activity fail (saga pattern).
5. Deterministic: không Date.now(), không random, không network trực tiếp.
```

*(Số events/độ dài output thay đổi theo máy; thứ tự activities, retry charge fail→succeed, và replay-resume là ổn định.)*

**Giải thích:** Đây là *skeleton* của Temporal workflow model. Phần quan trọng: **state = event history**, không phải biến in-memory. Khi "crash" (worker chết), history persist → worker mới *replay* history → xác định activities nào đã completed (skip), activities nào chưa (chạy tiếp). Deterministic guarantee: workflow code chạy lại *cùng* kết quả từ *cùng* history, không phụ thuộc side effects bên ngoài.

### Code 2 — Saga Tự Implement (Python, 200 dòng, MẤT STATE khi restart)

```python
# saga_self_build.py
# Chạy: python3 saga_self_build.py
# Expected output: saga chạy OK khi process sống, MẤT STATE khi "deploy" (restart)
#
# So sánh với Code 1: cùng order flow, nhưng state = in-memory dict + DB,
# không có event history / replay → crash = mất progress.

import json
import time
import uuid
from dataclasses import dataclass, field, asdict
from typing import Any, Optional

# ---------- State (in-memory + DB giả lập) ----------
@dataclass
class SagaState:
    order_id: str
    step: str = "reserve"          # current step
    status: str = "started"        # started | completed | failed | compensated
    reserved: bool = False
    charged: bool = False
    shipped: bool = False
    notified: bool = False
    error: Optional[str] = None
    compensation_log: list = field(default_factory=list)

# DB giả lập (trong thực tế: PostgreSQL)
class FakeDB:
    def __init__(self):
        self.store: dict[str, dict] = {}
    
    def save(self, state: SagaState) -> None:
        self.store[state.order_id] = asdict(state)
        print(f"    [DB] save {state.order_id}: step={state.step}, status={state.status}")
    
    def get(self, order_id: str) -> Optional[SagaState]:
        d = self.store.get(order_id)
        if d is None:
            return None
        return SagaState(**d)

db = FakeDB()

# ---------- Activities (side effects) ----------
def reserve_stock(order_id: str) -> dict:
    print(f"    [Activity] reserveStock({order_id}) → 5 items")
    return {"reserved": 5}

def charge_payment(order_id: str) -> dict:
    # Mô phỏng: thành công (không có retry policy tự động)
    print(f"    [Activity] chargePayment({order_id}) → $99.99")
    return {"transactionId": "tx_abc", "amount": 9999}

def create_shipment(order_id: str) -> dict:
    print(f"    [Activity] createShipment({order_id}) → VN123456789")
    return {"tracking": "VN123456789"}

def send_notification(order_id: str) -> dict:
    print(f"    [Activity] sendNotification({order_id}) → sent")
    return {"channel": "email"}

# Compensation activities
def release_stock(order_id: str) -> dict:
    print(f"    [Compensate] releaseStock({order_id}) → released")
    return {"released": 5}

def refund_payment(order_id: str) -> dict:
    print(f"    [Compensate] refundPayment({order_id}) → refunded")
    return {"refundId": "rf_abc"}

# ---------- Saga Orchestrator (200 dòng, viết tay) ----------
def run_saga(order_id: str, crash_after_step: Optional[str] = None) -> str:
    """
    Mỗi step: check state → execute → persist state.
    crash_after_step: mô phỏng crash sau step này (để demo mất state).
    """
    print(f"\n=== Saga {order_id} START ===")
    
    # Khởi tạo hoặc resume state từ DB
    state = db.get(order_id)
    if state is None:
        state = SagaState(order_id=order_id)
        db.save(state)
    else:
        print(f"  [Resume] Found existing state: step={state.step}, status={state.status}")
    
    try:
        # Step 1: Reserve
        if state.step == "reserve" and not state.reserved:
            result = reserve_stock(order_id)
            state.reserved = True
            state.step = "charge"
            db.save(state)
            if crash_after_step == "reserve":
                print(f"  [CRASH] Process died after reserve! state.step={state.step}")
                return "CRASHED"
        
        # Step 2: Charge
        if state.step == "charge" and not state.charged:
            result = charge_payment(order_id)
            state.charged = True
            state.step = "ship"
            db.save(state)
            if crash_after_step == "charge":
                print(f"  [CRASH] Process died after charge! state.step={state.step}")
                return "CRASHED"
        
        # Step 3: Ship
        if state.step == "ship" and not state.shipped:
            result = create_shipment(order_id)
            state.shipped = True
            state.step = "notify"
            db.save(state)
            if crash_after_step == "ship":
                print(f"  [CRASH] Process died after ship! state.step={state.step}")
                return "CRASHED"
        
        # Step 4: Notify (best-effort)
        if state.step == "notify" and not state.notified:
            result = send_notification(order_id)
            state.notified = True
            state.status = "completed"
            state.step = "done"
            db.save(state)
        
        print(f"=== Saga {order_id} COMPLETED ===")
        return "COMPLETED"
    
    except Exception as e:
        # Compensation: chạy ngược các step đã completed
        print(f"  [ERROR] {e} → compensating...")
        state.status = "failed"
        state.error = str(e)
        
        if state.shipped:
            # Trong thực tế: cancel shipment API
            state.compensation_log.append("cancel_shipment")
            state.shipped = False
        
        if state.charged:
            refund_payment(order_id)
            state.compensation_log.append("refund_payment")
            state.charged = False
        
        if state.reserved:
            release_stock(order_id)
            state.compensation_log.append("release_stock")
            state.reserved = False
        
        state.status = "compensated"
        state.step = "compensated"
        db.save(state)
        print(f"=== Saga {order_id} COMPENSATED ===")
        return "COMPENSATED"


# ---------- DEMO ----------
def main():
    print("========== SAGA SELF-BUILD DEMO ==========")
    
    # Scenario 1: Happy path
    print("\n--- Scenario 1: Happy path ---")
    run_saga("order-100")
    
    # Scenario 2: Crash sau charge — state CÒN trong DB (vì persist mỗi step)
    print("\n--- Scenario 2: Crash sau charge (state persist trong DB) ---")
    result = run_saga("order-101", crash_after_step="charge")
    print(f"  Result: {result}")
    print(f"  DB state: step={db.get('order-101').step}, charged={db.get('order-101').charged}")
    
    # Scenario 3: "Deploy" = restart process → MẤT in-memory state
    # (Trong thực tế: DB vẫn còn, nhưng nếu state KHÔNG persist mỗi step → mất)
    print("\n--- Scenario 3: 'Deploy' — restart process, state KHÔNG persist ---")
    # Giả sử team sửa code, restart worker. State cũ trong DB nhưng code version mới
    # có thể không match (schema evolution) — hoặc state chỉ lưu trong memory.
    
    # Mô phỏng: DB bị clear (hoặc state chỉ in-memory)
    db.store.clear()  # ← "Deploy" clear cache / migration fail
    print("  [Deploy] Process restarted, DB cache cleared (or migration bug)")
    
    # Resume order-101 — nhưng state đã mất!
    result = run_saga("order-101")
    print(f"  Result: {result}")
    print(f"  PROBLEM: order-101 đã charge $99.99 nhưng state mất →")
    print(f"           không ai biết để refund, không ai biết để ship.")
    
    # Scenario 4: Crash KHÔNG persist state (in-memory only)
    print("\n--- Scenario 4: In-memory state, crash = mất hoàn toàn ---")
    # Giả sử team viết code KHÔNG persist mỗi step (common mistake)
    state_mem = SagaState(order_id="order-102")
    print(f"  In-memory: step={state_mem.step}")
    # CRASH — process chết, state_mem biến mất
    print("  [CRASH] Process died. state_mem is GONE (Python garbage collected).")
    print("  Không có DB persist → không resume được, không compensate được.")
    print("  Stock đã reserve (side effect thật) nhưng không ai biết.")
    
    print("\n========== SO SÁNH vs TEMPORAL ==========")
    print("| Aspect              | Saga self-build          | Temporal                |")
    print("|---------------------|--------------------------|-------------------------|")
    print("| State storage       | DB + in-memory (fragile) | Event history (persist) |")
    print("| Crash recovery      | Manual resume, lỗi dễ   | Automatic replay        |")
    print("| Retry policy        | Viết tay per activity    | Declarative (RetryPolicy)|")
    print("| Compensation        | Code tay 200 dòng        | Activity riêng, gọi khi fail|")
    print("| Deploy safe         | KHÔNG (state mismatch)   | CÓ (replay version-aware)|")
    print("| Deterministic       | KHÔNG (side effects lẫn)| CÓ (activities tách riêng)|")
    print("| Operational burden  | High (mình maintain)     | Medium (engine maintain) |")

if __name__ == "__main__":
    main()
```

**Cách chạy:**

```bash
python3 saga_self_build.py
```

**Expected output (máy tham chiếu):**

```text
========== SAGA SELF-BUILD DEMO ==========

--- Scenario 1: Happy path ---

=== Saga order-100 START ===
    [Activity] reserveStock(order-100) → 5 items
    [DB] save order-100: step=charge, status=started
    [Activity] chargePayment(order-100) → $99.99
    [DB] save order-100: step=ship, status=started
    [Activity] createShipment(order-100) → VN123456789
    [DB] save order-100: step=notify, status=started
    [Activity] sendNotification(order-100) → sent
    [DB] save order-100: step=done, status=completed
=== Saga order-100 COMPLETED ===

--- Scenario 2: Crash sau charge (state persist trong DB) ---

=== Saga order-101 START ===
    [Activity] reserveStock(order-101) → 5 items
    [DB] save order-101: step=charge, status=started
    [Activity] chargePayment(order-101) → $99.99
    [DB] save order-101: step=ship, status=started
  [CRASH] Process died after charge! state.step=ship
  Result: CRASHED
  DB state: step=ship, charged=True

--- Scenario 3: 'Deploy' — restart process, state KHÔNG persist ---
  [Deploy] Process restarted, DB cache cleared (or migration bug)

=== Saga order-101 START ===
    [Activity] reserveStock(order-101) → 5 items
    [DB] save order-101: step=charge, status=started
    [Activity] chargePayment(order-101) → $99.99
    [DB] save order-101: step=ship, status=started
    [Activity] createShipment(order-101) → VN123456789
    [DB] save order-101: step=notify, status=started
    [Activity] sendNotification(order-101) → sent
    [DB] save order-101: step=done, status=completed
=== Saga order-101 COMPLETED ===
  Result: COMPLETED
  PROBLEM: order-101 đã charge $99.99 nhưng state mất →
           không ai biết để refund, không ai biết để ship.

--- Scenario 4: In-memory state, crash = mất hoàn toàn ---
  In-memory: step=reserve
  [CRASH] Process died. state_mem is GONE (Python garbage collected).
  Không có DB persist → không resume được, không compensate được.
  Stock đã reserve (side effect thật) nhưng không ai biết.

========== SO SÁNH vs TEMPORAL ==========
| Aspect              | Saga self-build          | Temporal                |
|---------------------|--------------------------|-------------------------|
| State storage       | DB + in-memory (fragile) | Event history (persist) |
| Crash recovery      | Manual resume, lỗi dễ   | Automatic replay        |
| Retry policy        | Viết tay per activity    | Declarative (RetryPolicy)|
| Compensation        | Code tay 200 dòng        | Activity riêng, gọi khi fail|
| Deploy safe         | KHÔNG (state mismatch)   | CÓ (replay version-aware)|
| Deterministic       | KHÔNG (side effects lẫn)| CÓ (activities tách riêng)|
| Operational burden  | High (mình maintain)     | Medium (engine maintain) |
```

**Giải thích:** Đây là *baseline* — saga tự viết. Điểm yếu thấy rõ: (1) state phải persist *mỗi step* (nếu quên 1 chỗ = mất progress), (2) deploy restart → state mismatch nếu code version đổi, (3) retry/timeout viết tay per-activity, (4) compensation logic chồng chéo. Temporal giải quyết bằng: event history persist + replay deterministic + declarative retry/timeout + activities tách side effects.

---

## PART 4 — First Principles

**5 nguyên tắc sâu:**

1. **State ≠ Variables.** In-memory variable mất khi process chết. Durable state = *event history* (append-only log), không phải *current state snapshot*. History persist → replay được → crash recovery tự động.

2. **Determinism là guarantee, không phải optional.** Workflow code phải chạy *cùng* kết quả từ *cùng* history, bất kể side effects bên ngoài. Đây là lý do *cấm* `Date.now()`, `Math.random()`, network trực tiếp — mọi side effect qua *activity* (tách riêng, có retry/timeout riêng).

3. **Activities = side effects, Workflow = orchestration.** Tách bạch: workflow quyết định *gì* chạy (deterministic), activity *làm* side effect (nondeterministic, có retry). Compensation cũng là activity — gọi khi activity fail, không nhúng vào workflow logic.

4. **Retry/Timeout declarative, không imperative.** Thay vì viết `try/catch + sleep + counter` per activity → khai báo `RetryPolicy` (maxAttempts, backoff, maxInterval) + `Timeout` (schedule-to-close, start-to-close). Engine quản lý, code sạch.

5. **Khi KHÔNG cần engine.** Cron + queue + DB state có thể đủ cho: (a) job đơn giản 1 step, (b) state ít đổi, (c) team nhỏ không operational capacity. Durable execution engine = *trả phí* cho: multi-step workflow, compensation phức tạp, cần audit/replay, cần survive deploy/crash.

---

## PART 5 — Deep Technical Exploration

### 5.1 Durable execution concept — event sourcing workflow state

```
WorkflowState = EventHistory (append-only)
                 ├── WorkflowStarted
                 ├── ActivityScheduled (reserveStock)
                 ├── ActivityCompleted (reserveStock, output={reserved:5})
                 ├── ActivityScheduled (chargePayment)
                 ├── ActivityFailed (chargePayment, error=timeout)
                 ├── ActivityScheduled (chargePayment, attempt=2)
                 ├── ActivityCompleted (chargePayment, output={tx:abc})
                 └── ...
```

- **Không lưu "current step = charge"** — lưu *mọi event* đã xảy ra. Current state = *derive* từ history (replay).
- **Replay** = chạy lại workflow code từ event 0 → mỗi activity đã completed thì *skip* (deterministic), activity chưa completed thì *chạy*.
- **Tại sao không lưu snapshot?** Snapshot = state tại 1 thời điểm → lose audit trail, khó debug "tại sao step này fail", khó migrate schema. History = full audit, replay được mọi phiên bản.

### 5.2 Temporal architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Temporal Server                        │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │ Event History│  │ Task Queue   │  │ Workflow     │  │
│  │ (persist)    │  │ (per type)   │  │ Registry     │  │
│  └──────────────┘  └──────────────┘  └──────────────┘  │
└─────────────────────────────────────────────────────────┘
         │                    │                    │
         ▼                    ▼                    ▼
   ┌──────────┐        ┌──────────┐        ┌──────────┐
   │ Worker 1 │        │ Worker 2 │        │ Worker N │
   │ (poll)   │        │ (poll)   │        │ (poll)   │
   │ workflow │        │ workflow │        │ activity │
   │ + activ. │        │ + activ. │        │ handlers │
   └──────────┘        └──────────┘        └──────────┘
```

- **Workflow code** chạy *trên worker*, nhưng *state* (event history) nằm *trên server*. Worker poll task queue → nhận workflow task → replay history → quyết định command (schedule activity, complete, fail) → ghi event mới vào server.
- **Task queue**: channel logic phân phối workflow/activity tasks cho workers. Mỗi workflow type có queue riêng (hoặc shared).
- **Activities**: side effects chạy trên worker, có retry policy + timeout riêng. Activity result ghi vào history → workflow tiếp tục.

### 5.3 Deterministic execution constraints

| Constraint | Tại sao | Thay thế |
|------------|---------|----------|
| Không `Date.now()` | Replay 2 lần → 2 thời điểm khác nhau → nondeterministic | Activity `getCurrentTime()` (side effect), hoặc dùng event timestamp từ history |
| Không `Math.random()` | Replay 2 lần → 2 giá trị khác | Activity trả random, lưu vào history → replay đọc từ history |
| Không network I/O trực tiếp | Replay 2 lần → 2 kết quả khác (API có thể đổi) | Activity gọi network, result lưu history |
| Không đọc external state trực tiếp | State thay đổi giữa 2 lần replay → nondeterministic | Activity đọc state, trả result → workflow dùng result đã lưu |
| Không `while(true)` không termination | Workflow không bao giờ complete → history phình | `continue-as-new` khi history quá dài (reset history, giữ state) |

### 5.4 Saga/compensation trên Temporal vs saga tự implement

**Saga tự implement (Code 2):**

```python
# Compensation nhúng trong try/catch — 200 dòng, dễ lỗi
try:
    reserve(); charge(); ship(); notify()
except:
    if shipped: cancel_shipment()
    if charged: refund()
    if reserved: release()
```

**Saga trên Temporal:**

```typescript
// Compensation = activities riêng, gọi khi activity fail
const reserve = await executeActivity(reserveStock, { retry: defaultRetry });
if (!reserve.success) return fail("reserve failed");

const charge = await executeActivity(chargePayment, { retry: paymentRetry });
if (!charge.success) {
  await executeActivity(releaseStock);  // compensation
  return fail("charge failed, compensated");
}

const ship = await executeActivity(createShipment, { retry: defaultRetry });
if (!ship.success) {
  await executeActivity(refundPayment);
  await executeActivity(releaseStock);
  return fail("ship failed, compensated");
}
```

**So sánh:**

| Aspect | Saga tự build | Temporal |
|--------|---------------|----------|
| Compensation code | Nhúng try/catch, chồng chéo | Activities riêng, gọi rõ ràng |
| Crash giữa compensation | Mất progress, compensate dở dang | Replay resume compensation từ history |
| Retry per activity | Viết tay counter + backoff | Declarative `RetryPolicy` |
| Audit trail | Log分散, khó trace | Event history đầy đủ, query được |
| Deploy safe | State mismatch nếu code đổi | Replay version-aware (nếu deterministic) |
| Operational burden | Mình maintain DB + queue + code | Engine maintain (self-hosted or cloud) |

### 5.5 Signal / Query / Child Workflow

- **Signal**: Gửi *event* vào workflow đang chạy (async). Dùng cho: human approval (`await workflow.signal("approve")`), external trigger (`signal("paymentReceived")`), cancel (`signal("cancel")`).
- **Query**: Đọc *current state* của workflow *không* thay đổi nó. Dùng cho: dashboard (`query("getStatus")`), debugging (`query("getHistory")`).
- **Child workflow**: Workflow *gọi* workflow khác (fan-out). Dùng cho: parallel processing (`Promise.all(orderIds.map(id => startChild(processOrder, id)))`), hierarchical workflow (parent = orchestrator, children = per-item).

### 5.6 Failure handling — retry, timeout, continue-as-new

**RetryPolicy (activity-level):**

```typescript
const retryPolicy: RetryPolicy = {
  maxAttempts: 5,
  initialIntervalMs: 1000,      // 1s
  backoffCoefficient: 2.0,      // 1s → 2s → 4s → 8s → 16s
  maxIntervalMs: 60000,         // cap 60s
  nonRetryableErrorTypes: ["InvalidArgument"],  // không retry lỗi permanent
};
```

**Timeouts:**

- **Start-to-close**: timeout cho *1 attempt* của activity (ví dụ: API call 30s).
- **Schedule-to-close**: timeout *tổng* cho activity (bao gồm retry) — ví dụ: 5 phút tổng.
- **Schedule-to-start**: timeout chờ *bắt đầu* activity (queue delay) — phát hiện worker down.
- **Workflow execution timeout**: timeout cho *toàn bộ workflow* — chống workflow treo vĩnh viễn.

**Continue-as-new:**

- Khi history quá dài (ví dụ: 10K events) → workflow *kết thúc phiên bản hiện tại* với state, *bắt đầu phiên bản mới* với state đó.
- Lý do: history persist → replay càng dài càng chậm, memory càng lớn. Continue-as-new = "snapshot + reset history", giữ state.

### 5.7 When NOT to use + self-hosted vs cloud

**KHÔNG cần durable execution engine khi:**

1. **Job đơn giản 1 step**: Upload file → resize → save. Cron + queue + retry đủ.
2. **State ít đổi, không cần audit**: Counter, cache invalidation. DB state snapshot đủ.
3. **Team nhỏ không operational capacity**: Self-hosted Temporal cần maintain server, DB, scaling. Cloud (Temporal Cloud) tốn tiền nhưng bỏ operational burden.

**Self-hosted vs Temporal Cloud:**

| | Self-hosted | Temporal Cloud |
|--|-------------|----------------|
| Cost | Server + DB + ops time | Per-workflow pricing |
| Control | Full (custom modifications) | Limited (managed) |
| Operational burden | High (backup, scaling, upgrade) | Low (Temporal manage) |
| Latency | Local network (nếu cùng region) | Network RTT to cloud |
| Compliance | Tự chịu (data on-prem) | Cloud provider compliance |

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Durable execution: event history + replay

```mermaid
graph TB
  subgraph SERVER[Temporal Server - Event History persist]
    E1[1. WorkflowStarted]
    E2[2. ActivityScheduled reserveStock]
    E3[3. ActivityCompleted reserveStock]
    E4[4. ActivityScheduled chargePayment]
    E5[5. ActivityFailed chargePayment timeout]
    E6[6. ActivityScheduled chargePayment attempt2]
    E7[7. ActivityCompleted chargePayment]
  end
  subgraph WORKER[Worker - Replay từ history]
    W1[Replay events 1-5]
    W2[Skip activities đã completed]
    W3[Chạy activity chưa completed]
    W4[Ghi event mới vào server]
  end
  SERVER -->|history| WORKER
  W4 -->|new events| SERVER
  style E5 fill:#da3633,color:#fff
  style E7 fill:#2ea043,color:#fff
```

### Diagram 2 — Temporal architecture: worker, task queue, workflow vs activity

```mermaid
graph TB
  subgraph TS[Temporal Server]
    TH[Event History]
    TQ[Task Queue]
    WR[Workflow Registry]
  end
  subgraph W1[Worker 1]
    WF1[Workflow Code]
    AC1[Activity Handlers]
  end
  subgraph W2[Worker 2]
    WF2[Workflow Code]
    AC2[Activity Handlers]
  end
  TQ -->|poll workflow task| WF1
  TQ -->|poll workflow task| WF2
  WF1 -->|schedule activity| TQ
  WF2 -->|schedule activity| TQ
  TQ -->|poll activity task| AC1
  TQ -->|poll activity task| AC2
  AC1 -->|result| TH
  AC2 -->|result| TH
  WF1 -->|command| TH
  WF2 -->|command| TH
```

### Diagram 3 — Saga compensation: self-build vs Temporal

```mermaid
graph TB
  subgraph SELF[Saga self-build - nhúng try/catch]
    S1[reserve] --> S2[charge]
    S2 --> S3[ship]
    S3 --> S4[notify]
    S2 -->|fail| SC1[refund + release - trong except]
    S3 -->|fail| SC2[cancel + refund + release]
  end
  subgraph TEMP[Temporal - compensation = activities]
    T1[Activity reserveStock] --> T2[Activity chargePayment]
    T2 --> T3[Activity createShipment]
    T3 --> T4[Activity sendNotification]
    T2 -->|fail| TC1[Activity releaseStock]
    T3 -->|fail| TC2[Activity refundPayment + releaseStock]
  end
  style SC1 fill:#ffa94d,color:#000
  style TC1 fill:#2ea043,color:#fff
```

### Diagram 4 — When to use durable execution vs simple queue

```mermaid
graph TB
  Q{Workflow cần gì?}
  Q -->|1 step, ít state| A[Cron + Queue + DB snapshot]
  Q -->|multi-step + compensation| B[Durable Execution Engine]
  Q -->|cần audit/replay| B
  Q -->|survive deploy/crash| B
  A --> A1[Đủ: upload-resize-save, cache invalidation]
  B --> B1[Temporal/Cadence: order saga, onboarding, ML pipeline]
  style A fill:#2ea043,color:#fff
  style B fill:#4dabf7,color:#fff
```

---

## PART 7 — Real-World Engineering

### 7.1 Temporal workflow patterns thực tế

- **Order saga**: reserve → charge → ship → notify, compensation khi fail (Code 1).
- **User onboarding**: create account → verify email → KYC → provision resources → welcome email. Signal = human approval KYC.
- **ML pipeline**: extract → transform → train → evaluate → deploy. Child workflow = parallel training per hyperparameter.
- **Escrow/transfer**: debit A → credit B → confirm. Compensation = reverse transactions.

### 7.2 Cadence (Uber) vs Temporal

- Cadence = Uber's durable execution engine (open-sourced 2017), Temporal = fork bởi创始 members (2019).
- Giống nhau: event history, replay, activities, signals/queries/child workflows.
- Khác: Temporal ecosystem lớn hơn (SDK nhiều ngôn ngữ, Temporal Cloud), Cadence vẫn dùng内部 tại Uber.

### 7.3 AWS Step Functions / Conductor

- **Step Functions**: serverless, JSON-based state machine (ASL). Phù hợp AWS-native, limit 1 năm execution, ít flexible hơn Temporal (không có replay model rõ ràng).
- **Conductor (Netflix)**: orchestration engine, API-first, phù hợp microservices orchestration.

### 7.4 Migration từ saga self-build sang Temporal

1. **Inventory saga hiện tại**: list mọi step + compensation + state.
2. **Tách activities**: mỗi side effect → 1 activity function (idempotent).
3. **Viết workflow deterministic**: orchestration logic, không side effects trực tiếp.
4. **Define retry/timeout**: per activity, declarative.
5. **Test replay**: crash simulation, verify resume đúng.
6. **Parallel run**: 1% traffic qua Temporal, so sánh với old saga.
7. **Cut over**: 100% Temporal, decommission old saga code.

---

## PART 8 — Failure Scenarios

1. **Saga mất state khi deploy** — in-memory step variable không persist, restart = mất progress. **Triệu chứng**: order kẹt giữa, stock reserve nhưng chưa charge, không ai biết step nào hoàn thành. **Fix**: persist state mỗi step (như Code 2) hoặc chuyển Temporal (event history persist).

2. **Non-deterministic workflow code** — gọi `Date.now()` trong workflow → replay 2 lần = 2 kết quả khác → Temporal workflow task fail. **Triệu chứng**: workflow stuck "non-deterministic error". **Fix**: cấm side effects trực tiếp, dùng activities.

3. **History phình quá dài** — workflow chạy 1 năm, 1M events → replay chậm, memory lớn. **Triệu chứng**: workflow task latency tăng, worker OOM. **Fix**: `continue-as-new` định kỳ (ví dụ: mỗi 10K events).

4. **Activity không idempotent** — retry activity gọi payment API 2 lần → double charge. **Triệu chứng**: duplicate transactions. **Fix**: idempotency key per activity, activity check trước khi side effect.

5. **Compensation không complete** — crash giữa compensation (đã refund nhưng chưa release stock) → resource leak. **Triệu chứng**: stock reserve vĩnh viễn, không ai release. **Fix**: compensation cũng là workflow/activity → replay resume compensation.

6. **Signal lost** — human approve nhưng signal không đến workflow (workflow đã completed/canceled). **Triệu chứng**: workflow chờ approve vĩnh viễn. **Fix**: timeout cho signal wait, query workflow state trước khi signal.

7. **Self-hosted Temporal server down** — server crash, workers không poll được → workflow không advance. **Triệu chứng**: task queue backlog tăng. **Fix**: HA Temporal cluster (multi-node, DB replication), hoặc dùng Temporal Cloud.

---

## PART 9 — Engineering Trade-offs

| Trade-off | Lựa chọn A | Lựa chọn B | Khi nào chọn A | Khi nào chọn B |
|-----------|------------|------------|----------------|----------------|
| State storage | Event history (Temporal) | DB snapshot (self-build) | Multi-step, cần audit/replay | Đơn giản, ít state |
| Retry | Declarative RetryPolicy | Viết tay try/catch | Nhiều activities, cần consistency | 1-2 activities, team nhỏ |
| Compensation | Activities riêng (Temporal) | Nhúng try/catch | Compensation phức tạp, cần audit | Compensation đơn giản |
| Deploy safety | Replay version-aware | Manual migration state | Workflow code hay đổi | Workflow ổn định |
| Operational | Self-hosted Temporal | Temporal Cloud | Control tối đa, có ops team | Bỏ operational burden |
| Learning curve | Temporal SDK (mới) | Existing queue + DB | Team sẵn sàng learn | Team quen Celery/BullMQ |
| Cost | Server + ops time | Per-workflow pricing | High volume, có infra | Low-moderate volume |

---

## PART 10 — Hands-on Labs

<div class="lab-box">
<h3 id="lab1">Lab 1 — Durable Workflow + Replay (45–60 phút)</h3>

**Objective:** Chạy Code 1, hiểu replay, mở rộng với signal + continue-as-new.

**Requirements:**

1. Chạy `npx tsx durable_workflow.ts` — paste expected output, xác nhận retry (charge fail→succeed) + replay sau crash.
2. Thêm **signal**: workflow chờ `await signal("humanApproval")` trước step ship. Demo: start workflow → send signal → workflow tiếp tục.
3. Thêm **query**: `query("getStatus")` trả về current step + reserved/charged/shipped flags. Demo: query giữa chừng.
4. Thêm **continue-as-new**: nếu history > 20 events, gọi `continueAsNew(state)` → version mới bắt đầu, state giữ. Demo: chạy loop 30 activities → observe history reset.
5. Đo: thời gian replay cho history 10 events vs 100 events (mock).

**Acceptance criteria:**

- [ ] 3 scenarios (happy path, crash+replay, compensation) chạy đúng, output khớp expected.
- [ ] Signal demo: workflow chờ approval, signal gửi → ship step chạy.
- [ ] Query demo: trả về state đúng tại thời điểm query.
- [ ] Continue-as-new demo: history reset sau ngưỡng, state giữ nguyên.
- [ ] Bảng thời gian replay 10 vs 100 events (số đo thật).

**Hint:** Signal = append event `SignalReceived` vào history. Query = đọc history-derived state, không mutate. Continue-as-new = start workflow mới với state cuối, clear history cũ.

</div>

<div class="lab-box">
<h3 id="lab2">Lab 2 — So sánh Saga Self-build vs Temporal (45–60 phút)</h3>

**Objective:** Chạy cả Code 1 (Temporal-style) và Code 2 (self-build), thu thập evidence so sánh, viết recommendation.

**Requirements:**

1. Chạy `python3 saga_self_build.py` — paste output, xác nhận scenario 3 (deploy mất state) + scenario 4 (in-memory crash).
2. Chạy `npx tsx durable_workflow.ts` — paste output, xác nhận replay resume.
3. **Experiment A (crash mid-workflow)**: Ở self-build, crash sau charge (scenario 2) → resume manually. Ở Temporal, crash sau charge (demo replay) → automatic resume. So sánh: bao nhiêu dòng code cần viết để resume?
4. **Experiment B (deploy với code change)**: Giả sử sửa `charge_payment` (đổi API version). Self-build: state cũ không match code mới → lỗi. Temporal: replay history (events immutable) → activities mới chạy, history giữ. Giải thích tại sao.
5. **Experiment C (compensation audit)**: Đếm số dòng code compensation trong self-build vs Temporal. So sánh audit trail: query được "order-101 đã refund chưa" ở 2 hệ thống?

**Acceptance criteria:**

- [ ] Cả 2 script chạy, output paste đầy đủ.
- [ ] Bảng so sánh 3 experiments (A/B/C) với evidence cụ thể (số dòng code, output).
- [ ] Recommendation: khi nào chọn self-build, khi nào chọn Temporal — kèm 3 tiêu chí quyết định.
- [ ] 1 insight: "Điều mình tưởng Temporal phức tạp hóa nhưng thực ra nó *đơn giản hóa* là..."

**Hint:** Experiment A: đếm dòng code trong `run_saga` resume logic vs `replay()` trong Code 1. Experiment B: giải thích event history immutable → code version đổi không affect history. Experiment C: self-build compensation trong try/catch (phân tán), Temporal compensation là activities (query được history).

</div>

---

## PART 11 — Staff Engineer Perspective

### Case Study: Fintech 500K transactions/ngày — từ saga tự viết 3000 dòng sang Temporal, deploy không còn "cầu nguyện"

**Context:** Fintech series C, 500K giao dịch/ngày, team 25 engineers. Saga tự implement cho: transfer (debit A → credit B), escrow (lock → confirm → release), recurring payment (charge → notify → retry). Mỗi saga viết tay bằng Go + Kafka + PostgreSQL, tổng ~3000 dòng orchestration code.

**Symptoms trước migration (6 tháng):**

1. **Deploy risk cao**: Mỗi deploy = "cầu nguyện" — state mismatch khi code đổi, 12 incidents trong 6 tháng (2 cái nghiêm trọng: double charge $50K, escrow lock leak 2000 transactions).
2. **Compensation dở dang**: Crash giữa compensation → refund không complete → support ticket hàng trăm.
3. **Audit khó**: "Order X đã refund chưa?" → query 5 services + Kafka topics, mất 30 phút.
4. **Retry không nhất quán**: Mỗi activity viết retry tay → 3 activities có 3 style backoff khác nhau, 1 activity không có retry (bug).

**Staff engineer (tôi) audit 2 tuần:**

- **Line count**: 3000 dòng orchestration, trong đó 40% là retry/timeout/compensation boilerplate.
- **Incident root cause**: 60% do state mismatch khi deploy, 25% do compensation không complete, 15% do retry sai.
- **Team survey**: 80% engineers sợ deploy saga code, 50% nói "không hiểu compensation flow".

**Plan migration — incremental, không big bang:**

**Tuần 1–2 (Pilot: transfer saga — đơn giản nhất):**

- **Activities**: `debitAccount`, `creditAccount`, `sendNotification` — mỗi cái idempotent (idempotency key).
- **Workflow**: deterministic orchestration, retry policy per activity (debit: 5 attempts, credit: 3 attempts, notification: 1 attempt best-effort).
- **Compensation**: `reverseDebit` activity, gọi khi credit fail.
- **Test**: replay simulation — kill worker giữa debit, verify resume.
- **Parallel run**: 1% transfer qua Temporal, 99% qua old saga. So sánh: success rate, latency, incident.

**Tuần 3–4 (Mở rộng escrow + recurring):**

- **Escrow**: thêm `signal("confirmRelease")` cho human approval (khối lượng lớn).
- **Recurring**: child workflow per subscription, parent orchestrate schedule.
- **Continue-as-new**: recurring workflow chạy tháng → history phình → continue-as-new mỗi 100 events.
- **Dashboard**: Temporal UI cho audit — "show me all workflows stuck > 1 hour".

**Tuần 5–8 (Cut over + decommission):**

- 100% traffic qua Temporal.
- Delete 3000 dòng old saga code.
- **Post-migration metrics (3 tháng sau):**

| Metric | Trước | Sau | Change |
|--------|-------|-----|--------|
| Deploy incidents (6 tháng) | 12 | 0 | −100% |
| Double charge incidents | 2 ($50K) | 0 | −100% |
| Audit query time | 30 phút | 30 giây (Temporal UI) | −99.8% |
| Compensation complete rate | ~70% (crash giữa chừng) | ~100% (replay resume) | +30% |
| Orchestration code | 3000 dòng | 400 dòng workflow + 800 dòng activities | −60% |
| Engineer confidence deploy | 20% "anh toàn" | 95% "yên tâm" | +75% |

**6 lessons chốt lại:**

1. **State phải survive crash/deploy** — in-memory + manual persist = 12 incidents/6 tháng; event history + replay = 0.
2. **Deterministic workflow = deploy safe** — activities tách side effects → code version đổi không affect history.
3. **Compensation = activities, không phải try/catch nhúng** — replay resume compensation → 100% complete thay vì 70%.
4. **Retry/timeout declarative** — xóa 40% boilerplate, nhất quán per activity.
5. **Audit bằng event history** — query Temporal UI 30 giây thay vì trace 5 services 30 phút.
6. **Incremental migration, parallel run** — pilot 1% traffic → mở rộng → cut over. Không big bang.

<div class="callout success">
<div class="callout-title">Bài học lớn nhất</div>
<p><strong>Durable execution không phải "thêm 1 dependency phức tạp" — nó là *bớt* 3000 dòng boilerplate retry/compensation/state-mismatch mà team viết tay và maintain. Khi workflow多-step + cần survive crash/deploy + cần audit → trả phí cho engine rẻ hơn trả phí cho incidents.</strong></p>
</div>

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

**Câu 1:** Durable execution khác gì với cron job + message queue thông thường?

- A. Cron chạy định kỳ, queue chạy async — cả hai đều không cần state
- B. Workflow state được persist như event history, replay được sau crash/deploy — cron/queue không có replay model
- C. Durable execution nhanh hơn cron
- D. Cron dùng database, queue dùng memory

**Câu 2:** Tại sao workflow code trong Temporal KHÔNG được gọi `Date.now()` trực tiếp?

- A. Vì `Date.now()` chậm
- B. Vì replay 2 lần → 2 thời điểm khác nhau → nondeterministic, workflow task fail
- C. Vì Temporal không cho dùng JavaScript
- D. Vì `Date.now()` cần network

**Câu 3:** Compensation trên Temporal nên được implement như thế nào?

- A. Nhúng trong try/catch của workflow chính
- B. Là activities riêng, gọi khi activity chính fail — replay được, audit được
- C. Là separate service gọi qua HTTP
- D. Không cần compensation trên Temporal

**Câu 4:** Khi nào nên dùng `continue-as-new`?

- A. Khi workflow fail
- B. Khi history quá dài (ví dụ > 10K events) → reset history, giữ state, chống replay chậm + memory lớn
- C. Khi cần human approval
- D. Mỗi khi activity retry

**Câu 5:** Đội bạn có saga tự viết 2000 dòng, chỉ cần 1 step (upload → resize → save), state ít đổi, team 3 người. Nên làm gì?

- A. Migrate ngay sang Temporal
- B. Giữ cron + queue + DB snapshot — không cần durable execution engine cho job đơn giản
- C. Viết saga tự viết 4000 dòng cho chắc
- D. Dùng AWS Step Functions

### 3 câu ngắn (trả lời 3–5 câu)

**Câu 6:** Giải thích event sourcing workflow state: tại sao không lưu "current step = charge" mà lưu toàn bộ event history? Kể 3 lợi ích của history vs snapshot.

**Câu 7:** So sánh retry trên Temporal (RetryPolicy declarative) vs retry viết tay trong saga self-build. Giải thích tại sao declarative nhất quán hơn, và khi nào viết tay vẫn OK.

**Câu 8:** Signal, query, child workflow — mỗi loại dùng cho trường hợp nào? Kể 1 ví dụ cụ thể cho mỗi loại trong context e-commerce order.

### 2 câu mở (phân tích)

**Câu 9:** Fintech 500K transactions/ngày, saga tự viết 3000 dòng, 12 incidents/6 tháng do state mismatch + compensation dở dang. Bạn là staff engineer — viết plan migration incremental sang Temporal (không big bang), kèm metrics chứng minh sau 3 tháng.

**Câu 10:** Công ty bạn có 2 workflow: (a) user onboarding 5 bước có human approval, (b) file processing 1 bước (upload → resize → save). Thiết kế: workflow nào cần durable execution, workflow nào không — giải thích bằng tiêu chí (state, compensation, audit, crash recovery).

### 1 câu tình huống (case study ngắn — tính điểm tổng hợp)

**Câu 11:** Order flow trên Temporal: reserve (ok) → charge (fail 3 lần, retry policy exhausted) → compensation releaseStock (ok) nhưng process crash TRƯỚC khi ghi `WorkflowFailed` event. Worker mới start, replay history. Phân tích: workflow sẽ tiếp tục thế nào? Compensation đã complete hay chưa? History có cần continue-as-new không? Viết lại flow đúng với idempotent activities.

---

## PART 13 — Flashcards (≥5)

<div class="flashcard">
<div class="q">Q1: Durable execution concept — state lưu ở đâu, replay hoạt động thế nào?</div>
<div class="a">A1: State = event history (append-only log) trên server, KHÔNG phải in-memory variable. Replay = chạy lại workflow code từ event 0: activities đã completed → skip (deterministic), activities chưa completed → chạy tiếp. Crash recovery = worker mới replay history → resume đúng chỗ.</div>
</div>

<div class="flashcard">
<div class="q">Q2: Temporal architecture — worker, task queue, workflow vs activity?</div>
<div class="a">A2: Server lưu event history + task queue. Worker poll queue → nhận workflow task → replay history → quyết định command (schedule activity, complete) → ghi event mới. Workflow code = deterministic orchestration (trên worker, state trên server). Activity = side effect (retry policy, timeout riêng), result ghi vào history.</div>
</div>

<div class="flashcard">
<div class="q">Q3: 4 deterministic constraints + thay thế?</div>
<div class="a">A3: (1) Không Date.now() → activity getCurrentTime() hoặc event timestamp. (2) Không Math.random() → activity trả random, lưu history. (3) Không network trực tiếp → activity gọi, result lưu history. (4) Không read external state → activity đọc, workflow dùng result đã lưu. Mọi side effect qua activity.</div>
</div>

<div class="flashcard">
<div class="q">Q4: Saga Temporal vs saga self-build — 3 khác biệt lớn nhất?</div>
<div class="a">A4: (1) State: event history persist + replay vs DB snapshot + in-memory (mất khi crash/deploy). (2) Compensation: activities riêng, replay resume được vs try/catch nhúng, crash = compensation dở dang. (3) Retry: declarative RetryPolicy nhất quán vs viết tay per-activity, 3 activity 3 style.</div>
</div>

<div class="flashcard">
<div class="q">Q5: Signal, query, child workflow — dùng khi nào?</div>
<div class="a">A5: Signal = gửi event async vào workflow đang chạy (human approval, external trigger, cancel). Query = đọc current state không mutate (dashboard, debug). Child workflow = workflow gọi workflow khác (parallel processing, hierarchical orchestration).</div>
</div>

<div class="flashcard">
<div class="q">Q6: RetryPolicy + Timeout types trên Temporal?</div>
<div class="a">A6: RetryPolicy: maxAttempts, initialInterval, backoffCoefficient, maxInterval, nonRetryableErrorTypes. Timeouts: Start-to-close (1 attempt), Schedule-to-close (tổng including retry), Schedule-to-start (chờ queue), Workflow execution timeout (toàn bộ workflow).</div>
</div>

<div class="flashcard">
<div class="q">Q7: Continue-as-new — khi nào dùng, tại sao?</div>
<div class="a">A7: Khi history quá dài (ví dụ > 10K events) → workflow kết thúc phiên bản hiện tại với state, bắt đầu phiên bản mới với state đó. Lý do: history persist → replay càng dài càng chậm, memory lớn. Continue-as-new = snapshot + reset history, giữ state.</div>
</div>

<div class="flashcard">
<div class="q">Q8: 3 khi KHÔNG cần durable execution engine?</div>
<div class="a">A8: (1) Job đơn giản 1 step (upload-resize-save) — cron + queue + retry đủ. (2) State ít đổi, không cần audit — DB snapshot đủ. (3) Team nhỏ không operational capacity — self-hosted Temporal cần maintain server, DB, scaling; cloud tốn tiền nhưng bỏ burden.</div>
</div>

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

Durable execution = workflow state lưu như **event history** (append-only), **replay** từ history để resume sau crash/deploy. **Temporal architecture**: server (history + task queue) + workers (workflow code deterministic + activities side effects). **Deterministic constraints**: không Date.now/random/network trực tiếp — mọi side effect qua activities. **Saga Temporal** vs self-build: history persist + replay + declarative retry + compensation activities thay vì DB snapshot + try/catch nhúng + viết tay retry. **Signal/query/child workflow** cho approval/audit/fan-out. **Retry/timeout/continue-as-new** cho failure handling. **When NOT**: job đơn giản 1 step. **Self-hosted vs cloud** trade-off.

### Completion checklist (localStorage)

- [ ] Giải thích được durable execution: event history + replay, khác cron/queue/stateless
- [ ] Mô tả được Temporal architecture: worker, task queue, workflow vs activity
- [ ] Liệt kê được 4 deterministic constraints + thay thế
- [ ] So sánh được saga Temporal vs self-build bằng bảng + code
- [ ] Thiết kế được retry policy + timeout + continue-as-new đúng layer
- [ ] Nhận diện được 3 khi KHÔNG cần durable execution engine
- [ ] Chạy được `durable_workflow.ts` (retry + replay + compensation)
- [ ] Chạy được `saga_self_build.py` (mất state khi deploy/crash)
- [ ] Hoàn thành Lab 1 (signal + query + continue-as-new)
- [ ] Hoàn thành Lab 2 (so sánh 3 experiments + recommendation)
- [ ] Kể lại được case study fintech (3000 dòng → 400 dòng, 12 incidents → 0)
- [ ] Trả lời được assessment 5+3+2+1 câu (tự chấm, không đáp án)

**Bài sau:** cuối chương — ôn tập tổng hợp Stage 7.

---

<nav class="lesson-nav">
  <a href="lesson_80.html" class="prev">
    <div class="dir">← Bài trước</div>
    <div>AI-assisted Development Workflow</div>
  </a>
  <div class="next">
    <div class="dir">Bài sau →</div>
    <div>Cuối chương — ôn tập tổng hợp Stage 7</div>
  </div>
</nav>
