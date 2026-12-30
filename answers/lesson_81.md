# Answer Key – Lesson 81: Durable Execution Engines — Temporal, Cadence, so với Saga tự implement

**Stage 07 | Module: Innovation | Lesson 81**
**Nguồn:** `lessons/stage-07/lesson_81.html`
**Ngày tạo:** 2026-12-30
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (2 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Durable execution khác gì với cron job + message queue thông thường?

**Đáp án: B) Workflow state được persist như event history, replay được sau crash/deploy — cron/queue không có replay model**

**Giải thích:**
- PART 4 nguyên tắc 1: "State ≠ Variables. In-memory variable mất khi process chết. Durable state = event history (append-only log), không phải current state snapshot. History persist → replay được → crash recovery tự động."
- PART 5.1: "Không lưu 'current step = charge' — lưu mọi event đã xảy ra. Current state = derive từ history (replay)."
- A sai: cron/queue *có* state (offset, message) nhưng không có *replay model* — không resume deterministic sau crash. C sai: durable execution không "nhanh hơn" — nó *bền* hơn. D sai: cron/queue không bắt buộc DB.

---

#### Câu 2 (C2): Tại sao workflow code trong Temporal KHÔNG được gọi `Date.now()` trực tiếp?

**Đáp án: B) Vì replay 2 lần → 2 thời điểm khác nhau → nondeterministic, workflow task fail**

**Giải thích:**
- PART 5.3 bảng: "Không Date.now() → Replay 2 lần → 2 thời điểm khác nhau → nondeterministic" → thay thế: Activity getCurrentTime() hoặc event timestamp từ history.
- PART 4 nguyên tắc 2: "Determinism là guarantee... đây là lý do cấm Date.now(), Math.random(), network trực tiếp."
- A sai: Date.now() không chậm. C sai: Temporal hỗ trợ nhiều ngôn ngữ. D sai: Date.now() không cần network (đó không phải lý do).

---

#### Câu 3 (C3): Compensation trên Temporal nên được implement như thế nào?

**Đáp án: B) Là activities riêng, gọi khi activity chính fail — replay được, audit được**

**Giải thích:**
- PART 5.4: "Saga trên Temporal: Compensation = activities riêng, gọi khi activity fail" — code `await executeActivity(releaseStock)` khi charge fail.
- PART 4 nguyên tắc 3: "Compensation cũng là activity — gọi khi activity fail, không nhúng vào workflow logic."
- So sánh bảng PART 5.4: "Compensation code: Nhúng try/catch (self-build) vs Activities riêng, gọi rõ ràng (Temporal)."
- A sai: nhúng try/catch = saga self-build (PART 8 failure 5: crash giữa compensation = dở dang). C sai: separate HTTP service = không replay được, không audit bằng history. D sai: Temporal *cần* compensation (saga pattern).

---

#### Câu 4 (C4): Khi nào nên dùng `continue-as-new`?

**Đáp án: B) Khi history quá dài (ví dụ > 10K events) → reset history, giữ state, chống replay chậm + memory lớn**

**Giải thích:**
- PART 5.6: "Continue-as-new: Khi history quá dài (ví dụ: 10K events) → workflow kết thúc phiên bản hiện tại với state, bắt đầu phiên bản mới với state đó."
- "Lý do: history persist → replay càng dài càng chậm, memory càng lớn. Continue-as-new = 'snapshot + reset history', giữ state."
- PART 8 failure 3: "History phình quá dài → replay chậm, memory lớn → Fix: continue-as-new định kỳ."
- A sai: workflow fail → WorkflowFailed event, không phải continue-as-new. C sai: human approval = signal. D sai: activity retry = RetryPolicy, không reset history.

---

#### Câu 5 (C5): Saga tự viết 2000 dòng, chỉ 1 step (upload→resize→save), state ít đổi, team 3 người — nên làm gì?

**Đáp án: B) Giữ cron + queue + DB snapshot — không cần durable execution engine cho job đơn giản**

**Giải thích:**
- PART 5.7: "KHÔNG cần durable execution engine khi: (1) Job đơn giản 1 step: Upload file → resize → save. Cron + queue + retry đủ."
- Diagram 4 (PART 6): "1 step, ít state → Cron + Queue + DB snapshot → Đủ: upload-resize-save."
- PART 4 nguyên tắc 5: "Khi KHÔNG cần engine... Durable execution engine = trả phí cho: multi-step workflow, compensation phức tạp, cần audit/replay."
- A sai: migrate Temporal cho 1 step = over-engineering, team 3 người không có operational capacity (PART 5.7: self-hosted cần maintain server, DB, scaling). C sai: viết nhiều hơn không giải quyết problem. D sai: Step Functions cũng là engine, cùng overkill.

---

### B. Câu ngắn (3 câu, trả lời 3–5 câu)

#### Câu 6: Event sourcing workflow state — tại sao không lưu "current step"? 3 lợi ích history vs snapshot.

**Gợi ý đáp án:**

- **Không lưu snapshot vì:** Snapshot = state tại 1 thời điểm → lose audit trail ("tại sao step này fail?"), khó debug, khó migrate schema (state version ≠ code version), không replay được để verify behavior.
- **3 lợi ích history:** (1) **Full audit** — mọi event đã xảy ra, query được "order-101 đã refund chưa" bằng cách scan events. (2) **Replay/debug** — chạy lại workflow từ bất kỳ điểm nào, reproduce bug. (3) **Deploy safe** — events immutable, code version đổi không affect history; replay skip activities đã completed, chạy activities mới.
- **Snapshot có thể đủ khi:** state ít đổi, không cần audit, không cần replay (ví dụ: counter, cache invalidation).

#### Câu 7: Retry declarative (Temporal) vs viết tay (self-build) — tại sao declarative nhất quán hơn? Khi nào viết tay OK?

**Gợi ý đáp án:**

- **Declarative nhất quán hơn vì:** (1) *Một nơi* khai báo RetryPolicy cho activity type — mọi instance cùng policy, không lệch giữa 3 activities. (2) Engine quản lý backoff/jitter/timeout — không viết tay `sleep + counter` dễ lỗi. (3) nonRetryableErrorTypes tách lỗi permanent vs transient — không retry InvalidArgument. (4) Audit được: history ghi rõ attempt 1/2/3, timeout.
- **Viết tay dễ lỗi vì:** 3 activities có 3 style backoff khác nhau (PART 11: "3 activities có 3 style backoff khác nhau, 1 activity không có retry (bug)").
- **Viết tay OK khi:** 1-2 activities đơn giản, team nhỏ không muốn learn Temporal, hoặc job 1 step không cần durable execution (cron + queue + retry trong code là đủ).

#### Câu 8: Signal, query, child workflow — dùng khi nào? Ví dụ e-commerce order.

**Gợi ý đáp án:**

- **Signal:** Gửi event async vào workflow đang chạy → **human approval**. Ví dụ: order flow chờ `await signal("confirmRelease")` cho escrow release khi khối lượng lớn (PART 7.1: "Escrow: signal('confirmRelease') cho human approval"). Cũng dùng cho: external trigger (`signal("paymentReceived")`), cancel.
- **Query:** Đọc current state không mutate → **dashboard/debug**. Ví dụ: admin query `getStatus()` → "order-101: step=charge, reserved=true, charged=false". Dùng cho: monitoring "workflows stuck > 1 hour" (PART 11).
- **Child workflow:** Workflow gọi workflow khác → **fan-out/parallel**. Ví dụ: parent orchestrate 1000 subscriptions, mỗi subscription = child workflow `processRecurringPayment(id)` (PART 7.1: "Child workflow = parallel training per hyperparameter" — cùng pattern).

---

### C. Câu mở (2 câu phân tích)

#### Câu 9: Fintech 500K tx/ngày, saga 3000 dòng, 12 incidents/6 tháng — plan migration incremental + metrics 3 tháng.

**Gợi ý đáp án (framework):**

- **Audit 2 tuần:** (1) Line count: 3000 dòng, 40% boilerplate retry/timeout/compensation. (2) Root cause incidents: 60% state mismatch khi deploy, 25% compensation dở dang, 15% retry sai. (3) Team survey: 80% sợ deploy, 50% không hiểu compensation flow.
- **Plan incremental (không big bang):**
  - *Tuần 1–2 Pilot (transfer saga — đơn giản nhất):* Activities idempotent (debit/credit/notification) + workflow deterministic + retry policy per activity (debit: 5, credit: 3, notification: 1 best-effort) + compensation `reverseDebit` activity + test replay (kill worker giữa debit, verify resume) + **parallel run 1% traffic** qua Temporal, 99% old saga.
  - *Tuần 3–4 Mở rộng escrow + recurring:* Escrow thêm `signal("confirmRelease")` human approval. Recurring = child workflow per subscription. Continue-as-new mỗi 100 events (history phình). Dashboard Temporal UI cho audit.
  - *Tuần 5–8 Cut over:* 100% traffic Temporal, delete 3000 dòng old saga.
- **Metrics 3 tháng sau:** Deploy incidents 12 → 0 (−100%). Double charge 2 ($50K) → 0. Audit query 30 phút → 30 giây (−99.8%). Compensation complete rate ~70% → ~100% (replay resume). Orchestration code 3000 → 1200 dòng (−60%). Engineer confidence deploy 20% → 95%.

#### Câu 10: 2 workflow (onboarding 5 bước + human approval, file processing 1 bước) — nào cần durable execution?

**Gợi ý đáp án:**

| Tiêu chí | (a) Onboarding 5 bước + approval | (b) File processing 1 bước |
|----------|----------------------------------|----------------------------|
| **State** | Multi-step, state đổi qua 5 bước, cần survive crash giữa chừng | 1 step, state ít (file path, status) |
| **Compensation** | Cần: cancel account, revoke resources nếu step 4 fail | Không cần (retry hoặc fail = upload lại) |
| **Audit** | Cần: "user X đã verify email chưa? KYC approved chưa?" → history query | Không cần audit chi tiết |
| **Crash recovery** | Cần: crash sau step 3 → resume từ step 4, không làm lại 1-2 | Không cần: crash → retry từ đầu (idempotent) |
| **Human approval** | Cần: signal chờ KYC approval | Không cần |
| **Kết luận** | **CẦN** durable execution (Temporal) | **KHÔNG cần** — cron + queue + DB status đủ |

*Kết luận:* (a) multi-step + compensation + audit + signal = durable execution. (b) 1 step + ít state = simple queue. 1 engine cho cả 2 = overkill cho (b).

---

### D. Câu tình huống (1 câu — tính điểm tổng hợp)

#### Câu 11: Temporal order flow — charge fail 3 lần, compensation releaseStock ok, crash TRƯỚC khi ghi WorkflowFailed. Worker mới replay.

**Gợi ý đáp án (phân tích):**

1. **Workflow sẽ tiếp tục thế nào?** Replay history từ event 0: reserveStock completed → skip. chargePayment failed 3 lần (ActivityFailed events) → retry policy exhausted → workflow code *quyết định* compensation (không phải engine tự). Code thấy charge fail → gọi `executeActivity(releaseStock)` → nếu activity này *đã có* ActivityCompleted event trong history → skip (đã complete). Nếu *chưa* có event (crash trước khi ghi) → chạy lại activity.
2. **Compensation complete hay chưa?** Xét 2 case:
   - *Case A:* releaseStock ActivityCompleted event *đã* ghi trước crash → replay skip, compensation complete. Workflow tiếp tục → ghi WorkflowFailed (hoặc compensate thành công).
   - *Case B:* releaseStock *đang chạy* khi crash (ActivityScheduled nhưng chưa Completed) → replay thấy Scheduled chưa Completed → chạy lại activity. Nếu activity idempotent (release stock 2 lần = OK) → complete. Nếu không idempotent → bug (double release).
3. **History có cần continue-as-new?** Không — history chỉ ~10 events (reserve, charge×3 fail, releaseStock), far below 10K threshold. Continue-as-new chỉ cần khi history phình (PART 5.6).
4. **Viết lại flow đúng với idempotent activities:**
   ```
   reserveStock (idempotent: check reservation trước khi reserve)
   chargePayment (idempotent: idempotency key per order, retry 3 lần)
   → fail → compensation:
     releaseStock (idempotent: check reserved flag trước khi release)
   → WorkflowFailed event
   ```
   *Điểm mấu chốt:* activities PHẢI idempotent vì replay có thể chạy lại activity đã "thử" nhưng chưa ghi Completed. Idempotency key + check-before-side-effect = an toàn.

---

## PHẦN 2: RUBRIC LABS

### Lab 1 — Durable Workflow + Replay (45–60 phút)

**Rubric (100 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| 3 scenarios chạy đúng | 20 | Happy path (retry), crash+replay, compensation — output khớp |
| Signal demo | 20 | Workflow chờ approval, signal gửi → ship chạy, event SignalReceived trong history |
| Query demo | 15 | Query trả về state đúng (step, flags) tại thời điểm query |
| Continue-as-new demo | 20 | History > 20 events → reset, state giữ nguyên, version mới bắt đầu |
| Bảng replay time 10 vs 100 | 15 | Số đo thật, giải thích tại sao 100 events chậm hơn |
| Code quality | 10 | TypeScript types, deterministic (không Date.now/random/network trực tiếp) |

**Acceptance criteria (từ HTML):**
- [ ] 3 scenarios (happy path, crash+replay, compensation) chạy đúng, output khớp expected.
- [ ] Signal demo: workflow chờ approval, signal gửi → ship step chạy.
- [ ] Query demo: trả về state đúng tại thời điểm query.
- [ ] Continue-as-new demo: history reset sau ngưỡng, state giữ nguyên.
- [ ] Bảng thời gian replay 10 vs 100 events (số đo thật).

**Thời gian:** 45–60 phút.

---

### Lab 2 — So sánh Saga Self-build vs Temporal (45–60 phút)

**Rubric (100 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| Cả 2 script chạy, output paste | 20 | saga_self_build.py + durable_workflow.ts, output đầy đủ |
| Experiment A (crash mid-workflow) | 25 | So sánh resume: self-build manual vs Temporal replay, đếm dòng code |
| Experiment B (deploy code change) | 25 | Self-build state mismatch vs Temporal history immutable — giải thích |
| Experiment C (compensation audit) | 15 | Đếm dòng compensation, so sánh audit trail (query được "refund chưa?") |
| Recommendation 3 tiêu chí | 10 | Khi nào self-build, khi nào Temporal — 3 tiêu chí quyết định |
| Insight cụ thể | 5 | "Điều mình tưởng Temporal phức tạp hóa nhưng thực ra..." |

**Acceptance criteria (từ HTML):**
- [ ] Cả 2 script chạy, output paste đầy đủ.
- [ ] Bảng so sánh 3 experiments (A/B/C) với evidence cụ thể (số dòng code, output).
- [ ] Recommendation: khi nào chọn self-build, khi nào chọn Temporal — kèm 3 tiêu chí quyết định.
- [ ] 1 insight: "Điều mình tưởng Temporal phức tạp hóa nhưng thực ra nó *đơn giản hóa* là..."

**Thời gian:** 45–60 phút.

---

## PHẦN 3: TỔNG THỜI GIAN

| Phần | Thời gian |
|------|-----------|
| Đọc bài + PART 1–9 | 40–50 phút |
| Chạy Code 1 + Code 2 (PART 3) | 15–20 phút |
| Lab 1 | 45–60 phút |
| Lab 2 | 45–60 phút |
| Assessment PART 12 (tự chấm) | 30–40 phút |
| **Tổng** | **~3–4 giờ** |

---

## PHẦN 4: LƯU Ý CHO NGƯỜI CHẤM

1. **Assessment không có đáp án trong HTML** — đáp án ở đây chỉ cho người chấm/self-check.
2. **Câu ngắn/mở (6–11)** chấp nhận nhiều cách diễn đạt, chấm theo *đúng nguyên tắc* (event history + replay, deterministic, idempotent activities, incremental migration) không theo từ khóa.
3. **Labs chấm theo acceptance criteria** trong HTML — số cụ thể (events, timing, dòng code) thay đổi theo máy, chấm theo *đạt/không đạt* criteria không theo giá trị tuyệt đối.
4. **Không sửa file HTML** — answer key chỉ để chấm.
5. **Điểm mấu chốt Câu 11:** activities phải idempotent vì replay có thể chạy lại activity đã "thử" nhưng chưa ghi Completed — đây là insight then chốt của durable execution.
