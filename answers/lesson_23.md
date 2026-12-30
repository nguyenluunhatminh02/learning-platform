# Answer Key — Lesson 23: Distributed Transactions: 2PC vs Saga

> Nguồn: `lessons/stage-04/lesson_23.html` (Stage 4 · Module Distributed Systems · Lesson 23).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Trong 2PC, tại sao participant phải fsync undo-log trước khi trả VOTE_YES? Điều gì xảy ra nếu vote YES mà log chưa bền và participant crash?**

- **Write-ahead rule**: undo-log phải durable (fsync) TRƯỚC khi participant hứa "có thể commit". Đây là cam kết "tôi đã chuẩn bị xong và có thể thực thi quyết định sau này".
- **Nếu vote YES mà log chưa bền rồi crash**:
  - Khi restart, participant không còn biết mình đã hứa gì → không thể replay commit (không có undo-log để rollback nếu cần abort, không có prepare record để biết txn nào đang dang dở).
  - Hậu quả: **dữ liệu nửa vời** — participant có thể đã áp dụng một phần thay đổi vào buffer nhưng không thể hoàn tất cũng không thể undo. Atomicity bị phá vỡ ở tầng participant.
  - Coordinator không biết participant crash hay chỉ timeout → rơi vào trạng thái in-doubt, phải chờ recovery protocol.
- **Liên hệ lý thuyết**: đây chính là lý do WAL (write-ahead log) là nền tảng của mọi transaction system — "log before data". Trong 2PC, undo-log đóng vai trò tương tự WAL ở participant.

**Câu 2 — Mô tả 3 trạng thái của coordinator và hệ quả khi coordinator chết ở từng trạng thái (đặc biệt: chết sau WAITING khi đã có vote).**

- **3 trạng thái chính**: `INIT` → `WAITING` (đã gửi PREPARE, đang thu thập vote) → `COMMITTING` / `ABORTING` (đã quyết định, đang broadcast).
- **Hệ quả crash theo state**:
  - **INIT / trước khi nhận đủ vote**: coordinator chưa quyết định → recovery đơn giản là abort (presumed-abort). Participant chưa vote hoặc đã vote NO → không có gì phải rollback.
  - **WAITING (đã nhận một số YES, chưa đủ để quyết định)**: đây là trường hợp nguy hiểm nhất. Coordinator chết giữa chừng → participant đã vote YES đang ở trạng thái PREPARED, giữ lock, chờ quyết định. **Blocking 2PC**: participant không tự quyết được (Gray's argument — không phân biệt được coordinator chết hay chỉ mất gói tin).
  - **COMMITTING / ABORTING (đã fsync decision log, đang broadcast)**: nếu chết sau khi ghi log nhưng trước khi broadcast xong → recovery đọc decision log và re-broadcast. Quyết định là bất biến (irrevocable) nên re-broadcast an toàn, idempotent.
- **Điểm then chốt**: chỉ có state WAITING (sau khi có ít nhất 1 YES) là gây blocking thực sự. Các state khác đều recover được bằng presumed-abort hoặc re-broadcast.

**Câu 3 — Khác biệt cốt lõi giữa choreography và orchestration trong Saga? Mỗi kiểu mạnh/yếu ở đâu?**

- **Choreography (event-driven, decentralized)**:
  - Mỗi service tự lắng nghe event từ service trước và phát ra event tiếp theo. Không có "ông nhạc trưởng".
  - **Mạnh**: loose coupling, mỗi team độc lập deploy, scale ngang tự nhiên, không có SPOF logic.
  - **Yếu**: logic rải rác (khó biết flow tổng thể), debugging phức tạp (phải trace xuyên nhiều service), khó đảm bảo thứ tự bù trừ khi flow có nhánh rẽ.
  - **Phù hợp**: flow đơn giản, ít step (2–4), team độc lập cao.
- **Orchestration (central state machine)**:
  - Một orchestrator điều phối tuần tự/t song song các step, biết state hiện tại của saga.
  - **Mạnh**: 1 chỗ thấy toàn bộ flow, dễ debug/test, compensation thứ tự rõ ràng (Cn → C1), dễ thêm step mới.
  - **Yếu**: orchestrator thành SPOF logic (cần HA), coupling cao (orchestrator biết về mọi service), bottleneck throughput.
  - **Phù hợp**: flow phức tạp (5+ step), có nhánh rẽ/parallel, cần observability tập trung.
- **Điểm chung**: cả hai đều cần idempotency key, durable log, và compensation design.

**Câu 4 — Tại sao compensation trong Saga không phải lúc nào cũng "hoàn tác" được đúng 1-1? Cho ví dụ.**

- **Compensation ≠ inverse function**: compensation là hành động **bù trừ về mặt business**, không phải undo kỹ thuật. Nhiều hành động không thể "gửi ngược".
- **Ví dụ kinh điển**:
  - **Gửi email thông báo xác nhận đơn hàng**: không thể "gửi ngược" email đã gửi. Compensation chỉ có thể là gửi email đính chính "đơn hàng đã hủy" — nhưng người nhận đã đọc email gốc thì không thu hồi được.
  - **Gọi external API (SMS, push notification, webhook)**: tương tự, đã gửi thì không rút lại được.
  - **Thay đổi trạng thái bên ngoài (ví dụ: đánh dấu "đã xử lý" ở hệ thống đối tác)**: nếu đối tác đã act on (ship hàng, generate invoice) thì compensation phải thương lượng, không tự động rollback được.
- **Hệ quả thiết kế**:
  - Saga chỉ áp dụng được khi business cho phép bù trừ "thấp hơn" mức atomic — tức là chấp nhận có khoảng thời gian dữ liệu lệch, và có cơ chế reconcile.
  - Với hành động không bù trừ được → dùng **TCC (Try-Confirm/Cancel)** để giữ resource trước, hoặc **2PC** nếu cần atomicity tuyệt đối.
  - Design pattern: tách "hành động không thể undo" ra khỏi saga, xử lý bằng reconciliation job + manual intervention.

**Câu 5 — Outbox pattern giải quyết dual-write như thế nào, và vì sao nó liên quan trực tiếp đến distributed transaction?**

- **Dual-write problem**: khi một business operation cần (1) ghi DB và (2) gửi message/event, nếu crash giữa 2 việc → dữ liệu lệch (DB ghi rồi nhưng message chưa gửi, hoặc ngược lại). Đây chính là bài toán distributed transaction ở dạng đơn giản nhất.
- **Outbox pattern**:
  - Ghi cả business data VÀ event vào **cùng một transaction local** trong một bảng `outbox` (cùng DB).
  - Sau đó, một process riêng (CDC/Debezium hoặc poller) đọc outbox và publish event ra message broker.
  - Vì 2 việc ghi cùng DB transaction → atomicity được đảm bảo bởi ACID của DB local. Không cần 2PC.
- **Liên hệ distributed transaction**:
  - Outbox là cách "hạ cấp" distributed transaction xuống local transaction + eventual consistency. Thay vì ép 2 resource (DB + broker) vào 1 distributed txn, ta chấp nhận eventual: DB ghi trước, event publish sau (có delay nhỏ).
  - Đây là nền tảng của **Saga choreography**: mỗi step ghi business data + outbox event cùng transaction, event trigger step tiếp theo.
  - **Trade-off**: eventual consistency (event có thể delay, duplicate) → cần idempotency ở consumer, và reconciliation job để phát hiện outbox stuck.

---

### Part B — 3 câu phân tích tình huống

**Câu 1 — Hệ thống có 2 service A, B; A trừ tiền rồi gọi B ghi sổ, B timeout nhưng thực ra đã ghi. Re-run bị double-entry. Phân tích lỗi thuộc loại gì (at-least-once + không idempotent) và thiết kế lại bằng saga + idempotency key — vẽ flow.**

- **Phân tích lỗi**:
  - **At-least-once delivery**: A gọi B, B đã xử lý thành công nhưng response bị timeout/mất → A nghĩ là fail, retry → B nhận request lần 2.
  - **Không idempotent**: B không có cơ chế nhận diện "đây là request trùng" → xử lý như request mới → double-entry (ghi sổ 2 lần).
  - **Root cause**: thiếu idempotency key + thiếu cơ chế dedup ở B.
- **Thiết kế lại bằng Saga + idempotency key**:
  - **Idempotency key**: mỗi request từ A sang B mang theo `correlation_id` (hoặc `request_id`). B lưu `request_id` vào bảng `processed_requests` (UNIQUE constraint) trước khi xử lý. Nếu request_id đã tồn tại → trả về kết quả cũ (không xử lý lại).
  - **Saga flow**:
    1. A bắt đầu saga, sinh `saga_id`.
    2. Step 1: A trừ tiền (ghi DB + outbox event với `saga_id`).
    3. Step 2: A gửi event sang B (kèm `saga_id` + `amount`).
    4. B nhận event, check `saga_id` trong `processed_requests`:
       - Chưa có → INSERT `saga_id`, ghi sổ, trả về OK.
       - Đã có → trả về kết quả cũ (idempotent response).
    5. Nếu B fail → A chạy compensation: hoàn tiền (step 1 compensate).
  - **Vẽ flow** (Mermaid sequence):
    ```
    A -> B: charge(saga_id, amount)
    B -> B: check saga_id in processed_requests
    alt saga_id mới
      B -> B: INSERT saga_id, ghi sổ
      B --> A: OK
    else saga_id đã tồn tại
      B --> A: OK (cached result)
    end
    ```
- **Điểm then chốt**: idempotency key phải là **business key** (saga_id, order_id), không phải random UUID mỗi lần retry. Idempotency phải enforce ở tầng DB (UNIQUE constraint), không chỉ in-memory.

**Câu 2 — Một coordinator của 2PC treo 30 phút, 500 transaction in-doubt giữ row locks, API bắt đầu timeout hàng loạt. Bạn xử lý tức thời và dài hạn thế nào?**

- **Xử lý tức thời (incident response)**:
  1. **Xác nhận coordinator chết hay chỉ lag**: check health endpoint, log, network. Nếu chết → restart coordinator ngay.
  2. **Nếu coordinator không thể restart nhanh**: can thiệp thủ tục — dùng tool resolution để force abort/commit các txn in-doubt dựa trên business priority (txn nào quan trọng → commit, txn nào không → abort). Đây là lý do cần **manual resolution tool**.
  3. **Giảm tải lock contention**: nếu có thể, kill các session đang giữ lock quá lâu (pg_terminate_backend) — nhưng cẩn thận vì có thể gây data inconsistency nếu participant đã vote YES.
  4. **Communicate**: thông báo cho stakeholder về SLA impact, estimated recovery time.
- **Xử lý dài hạn (prevent recurrence)**:
  1. **Coordinator HA**: replicate coordinator bằng consensus (2PC + Raft/Paxos — liên hệ Lesson 22). Nếu coordinator primary chết, backup lên thay, decision log đã replicated → re-broadcast an toàn.
  2. **Monitoring + alerting**: metric `in_doubt_transactions`, `lock_age`, alert khi > threshold (vd 10 txn in-doubt > 1 phút).
  3. **Timeout policy rõ ràng**: cấu hình timeout cho participant chờ quyết định (vd 30s). Nếu timeout → presumed-abort (an toàn nếu coordinator không có decision log).
  4. **Capacity planning**: đo p99 của 2 RTT + lock hold time, đảm bảo SLO. Nếu p99 > acceptable → xem xét chuyển sang Saga cho flow đó.
  5. **Giảm scope 2PC**: tách service để giảm số participant trong 1 txn (locality principle — nếu 2 data luôn đi cùng nhau, có thể chúng nên ở cùng DB).
  6. **Reconciliation job**: định kỳ quét txn in-doubt > N phút, tự động resolve hoặc alert operator.

**Câu 3 — Team đổi từ 2PC sang Saga để tăng availability; sau 1 tháng có 12 trường hợp charge thành công nhưng inventory không giữ vì compensation lỗi. Phân tích root cause thuộc lớp nào (design/ops/observability) và đề xuất remedy.**

- **Phân tích root cause**:
  - **Design layer** (có thể):
    - Compensation của `ReserveInventory` step không được thiết kế đúng: ví dụ, compensation gọi `releaseInventory(orderId)` nhưng inventory service đã bị overbooked (step sau đã ghi đè) → release sai.
    - Thiếu idempotency trong compensation: retry compensation → double-release (inventory tăng ảo).
    - Compensation thứ tự sai: không chạy ngược Cn → C1 mà chạy song song khi các step có dependency.
  - **Ops layer** (có thể):
    - Compensation fail nhưng không có retry + DLQ → mất bù trừ.
    - Không có reconciliation job phát hiện divergence (charged=true nhưng stockReserved=false).
    - Deployment mới của inventory service breaking change API compensation.
  - **Observability layer** (chắc chắn có vấn đề):
    - Không có distributed tracing với `correlationId` xuyên suốt saga → không debug được compensation fail ở đâu.
    - Không có metric `saga_compensation_failures`, `divergence_count`.
    - Không có alert khi compensation retry > threshold.
- **Remedy đề xuất**:
  1. **Audit 12 case**: trace từng saga, xác định compensation fail ở step nào, lỗi gì (timeout, 500, logic sai). Phân loại design/ops/observability.
  2. **Fix compensation design**:
     - Mỗi compensation phải **idempotent** (dùng idempotency key, check state trước khi act).
     - Compensation phải **semantic inverse** (không chỉ technical inverse): ví dụ, `releaseInventory` phải check "inventory có đang reserved cho order này không" trước khi release.
     - Version check / optimistic concurrency: compensation đọc version, nếu version đổi → log warning + manual review.
  3. **Thêm reconciliation job**:
     - Định kỳ (mỗi 5 phút) quét `payments` JOIN `inventory_reservations` WHERE `charged=true AND stockReserved=false` → alert + auto-retry hoặc manual queue.
     - Dashboard hiển thị divergence count, trend.
  4. **Cải thiện observability**:
     - Distributed tracing (OpenTelemetry) với `sagaId` + `correlationId` xuyên mọi step/compensation.
     - Metric: `saga_duration_seconds`, `compensation_attempts`, `compensation_failures_total`, `divergence_detected`.
     - Alert: compensation fail > 3 lần → PagerDuty.
  5. **Process improvement**:
     - Code review checklist cho compensation: idempotent? semantic inverse? retry-safe?
     - Chaos engineering: inject compensation fail định kỳ để test resilience.
     - Post-mortem cho 12 case, chia sẻ learnings toàn team.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 1 — Thiết kế distributed transaction cho chuyển tiền nội bộ + thanh toán qua external gateway (kiểu VNPay/Stripe) — chọn pattern, vẽ architecture, nêu failure modes & reconciliation, giải thích tại sao chọn.**

- **Chọn pattern**: **Saga (orchestration) + Outbox + 2PC bên trong mỗi service**.
  - **Lý do**:
    - Chuyển tiền nội bộ (ledger → ledger) cần consistency cao → dùng 2PC bên trong ledger service (hoặc single DB với transaction local).
    - Thanh toán qua external gateway (VNPay/Stripe) không thể ép 2PC (external API không hỗ trợ prepare) → dùng Saga với compensation (refund).
    - Orchestrator điều phối flow, dễ quan sát, dễ retry.
- **Architecture**:
  ```
  [Orchestrator]
      |
      +--> Step 1: InternalTransfer (2PC bên trong ledger DB)
      |        - Ghi debit/credit vào ledger_accounts (cùng DB)
      |        - Outbox: emit "transfer_initiated" event
      |
      +--> Step 2: ExternalPayment (Saga step)
      |        - Gọi VNPay/Stripe API
      |        - Ghi payment record + outbox event
      |        - Nếu fail → compensation: refund (nếu đã charge)
      |
      +--> Step 3: ConfirmOrder
               - Cập nhật order status
               - Emit "order_confirmed" event
  ```
- **Failure modes & handling**:
  - **Step 1 fail (internal transfer)**: abort saga, không gọi external gateway. Không có gì phải compensate.
  - **Step 2 fail (external gateway timeout)**:
    - Nếu gateway trả "declined" → compensate step 1: reverse internal transfer (ghi ngược lại ledger).
    - Nếu gateway timeout (không biết kết quả) → **reconciliation job** query gateway status API sau 5 phút. Nếu thành công → tiếp tục step 3. Nếu fail → compensate step 1.
    - Nếu gateway trả "success" nhưng response mất → idempotency key (orderId) để gateway không double-charge khi retry.
  - **Step 3 fail**: compensate step 2 (refund) + step 1 (reverse transfer).
  - **Orchestrator crash**: durable saga log (DB) → restart, resume từ step cuối cùng đã ghi.
- **Reconciliation**:
  - Job chạy mỗi 5 phút: quét `payments` WHERE `status='PENDING' AND created_at < now() - 10 minutes` → query gateway status → update.
  - Job quét divergence: `ledger_debits` JOIN `payments` WHERE `debit.success=true AND payment.success=false` → alert.
- **Tại sao chọn Saga thay vì 2PC toàn bộ**:
  - External gateway không hỗ trợ XA/prepare → không thể 2PC.
  - Saga cho phép availability cao: nếu gateway down, ta vẫn có thể retry sau, không block toàn hệ thống.
  - Compensation (refund) là nghiệp vụ chuẩn của payment → design được.

**Câu 2 — Thiết kế saga cho flight booking (chọn ghế + thanh toán + issue ticket) với yêu cầu: ghế không được bán trùng dưới mọi fault, compensation seat-release phải an toàn, hỗ trợ multi-passenger chain song song — vẽ state machine và bảng trade-off với phương án 2PC.**

- **Saga design**:
  - **Steps**:
    1. **ReserveSeats** (cho N passenger): gọi InventoryService.reserve(flightId, seatIds[], bookingId).
       - Idempotency key: `bookingId`.
       - InventoryService giữ ghế ở trạng thái "RESERVED" (không bán cho ai khác) với TTL (vd 15 phút).
    2. **ChargePayment**: gọi PaymentService.charge(bookingId, amount).
       - Idempotency key: `bookingId`.
    3. **IssueTicket**: gọi TicketService.issue(bookingId, passengerIds[]).
       - Idempotency key: `bookingId`.
  - **Compensations** (chạy ngược C3 → C2 → C1):
    - C3: `cancelTicket(bookingId)` — nếu ticket đã issue.
    - C2: `refundPayment(bookingId)` — nếu đã charge.
    - C1: `releaseSeats(bookingId)` — giải phóng ghế RESERVED.
  - **Multi-passenger parallel**:
    - Step 1 (ReserveSeats) có thể gọi song song cho từng passenger (mỗi passenger 1 seatId) → dùng DAG parallel.
    - Nhưng compensation phải **tuần tự ngược** (Cn → C1) để tránh race condition: nếu releaseSeats chạy song song với refundPayment, có thể ghế đã release nhưng tiền chưa refund → customer mất cả ghế lẫn tiền.
    - **Optimization**: nếu các branch độc lập (không write cùng record) → có thể compensate song song. Nhưng với flight booking, seat release và refund đều ghi vào `bookings` table → nên tuần tự để an toàn.
- **State machine** (Mermaid):
  ```
  [*] --> PENDING
  PENDING --> RESERVING_SEATS: start step 1
  RESERVING_SEATS --> SEATS_RESERVED: all passengers reserved
  RESERVING_SEATS --> FAILED: reserve timeout/error
  SEATS_RESERVED --> CHARGING: start step 2
  CHARGING --> CHARGED: payment success
  CHARGING --> COMPENSATING_SEATS: payment fail
  CHARGED --> ISSUING_TICKET: start step 3
  ISSUING_TICKET --> TICKET_ISSUED: issue success
  ISSUING_TICKET --> COMPENSATING_PAYMENT: issue fail
  COMPENSATING_SEATS --> COMPENSATED
  COMPENSATING_PAYMENT --> REFUNDING --> COMPENSATING_SEATS --> COMPENSATED
  TICKET_ISSUED --> [*]
  COMPENSATED --> [*]
  FAILED --> [*]
  ```
- **Seat-release an toàn**:
  - `releaseSeats(bookingId)` phải check: ghế có đang ở trạng thái "RESERVED" cho bookingId này không? Nếu đã chuyển sang "ISSUED" (ticket issued) → không release (log warning, manual review).
  - Dùng optimistic concurrency: `UPDATE seats SET status='AVAILABLE' WHERE seat_id=? AND booking_id=? AND status='RESERVED' AND version=?`. Nếu version đổi → conflict, log + alert.
  - TTL: nếu saga không hoàn tất trong 15 phút, auto-release ghế (background job). Đây là safety net, không thay thế compensation.
- **Trade-off 2PC vs Saga**:

| Tiêu chí | 2PC | Saga |
|---|---|---|
| **Consistency** | Strong (ghế không bán trùng tuyệt đối) | Eventual (có khoảng thời gian ghế RESERVED nhưng chưa confirm) |
| **Availability** | Thấp: nếu coordinator/1 participant chết → blocking | Cao: từng step local, fail thì compensate, không block |
| **Performance** | Chậm: 2 RTT + lock giữ xuyên phase | Nhanh: từng step local, không giữ lock xuyên giai đoạn |
| **Complexity** | Medium: cần XA support, coordinator HA | High: compensation design, idempotency, reconciliation |
| **External gateway** | Không khả thi (airline GDS không hỗ trợ XA) | Khả thi: gọi API, compensate bằng refund/cancel |
| **Khi nào chọn** | Nếu chỉ internal system, cần atomicity tuyệt đối | Khi có external service, cần availability cao, compensation design được |

- **Khuyến nghị**: dùng **Saga orchestration** cho flight booking vì (1) có external service (payment gateway, GDS), (2) compensation design được (refund, cancel ticket, release seat), (3) availability quan trọng hơn strong consistency (customer có thể chờ 1–2 giây để reconcile).

---

### Part D — 1 bài tổng hợp

**Câu 1 — Viết 1 trang "decision memo" cho CTO: khi nào nền tảng của công ty nên chuẩn hóa 2PC, khi nào nên chuẩn hóa Saga, và tiêu chí nào để một service mới được phép dùng cái nào.**

**Decision Memo (template)**:

---

**To**: CTO
**From**: [Engineering Lead]
**Date**: 2026-12-22
**Subject**: Standardization Policy: 2PC vs Saga for Distributed Transactions

**Executive Summary**:
Đề xuất chuẩn hóa nền tảng theo hướng: **Saga là default cho business flow xuyên service**, **2PC chỉ dùng bên trong mỗi service/DB** (hoặc cho use case money-critical có compliance yêu cầu). Tiêu chí chọn dựa trên 4 yếu tố: (1) business invariant, (2) external dependency, (3) compensation feasibility, (4) team topology.

**Background**:
Hiện tại mỗi team tự chọn pattern, dẫn đến: (a) inconsistency (team dùng 2PC cho flow có external gateway → blocking, team dùng Saga cho ledger → divergence), (b) duplicate effort (mỗi team tự viết orchestrator/outbox), (c) operational burden (không có centralized monitoring cho in-doubt txn hoặc saga divergence).

**Proposal**:

1. **Default: Saga (orchestration)** cho mọi business flow xuyên 2+ service.
   - **Lý do**: availability cao, phù hợp microservice, compensation design được cho hầu hết business operation.
   - **Platform cung cấp**: centralized orchestrator framework (Temporal/Seata/self-built), outbox pattern library, reconciliation job template.

2. **Exception: 2PC** chỉ khi thỏa mãn TẤT CẢ:
   - (a) Business invariant yêu cầu strong consistency (vd: ledger, money transfer nội bộ).
   - (b) Tất cả participant hỗ trợ XA/prepare (Postgres/MySQL XA-capable).
   - (c) Không có external service (third-party API không hỗ trợ 2PC).
   - (d) Team chấp nhận trade-off availability (blocking khi coordinator chết).
   - (e) Compliance/audit yêu cầu (vd: PCI-DSS, banking regulation).

3. **Tiêu chí cho service mới**:
   - **Câu hỏi 1**: Flow có external service không? → Có: Saga. Không: xem câu 2.
   - **Câu hỏi 2**: Business invariant có yêu cầu atomicity tuyệt đối không? (vd: tiền không được lệch dù 1 đồng) → Có: 2PC (nếu participant XA-capable). Không: Saga.
   - **Câu hỏi 3**: Compensation có design được không? (vd: gửi email không bù trừ được) → Không: TCC hoặc redesign flow. Có: Saga.
   - **Câu hỏi 4**: SLA availability yêu cầu cao khi partition? → Có: Saga. Không: 2PC khả thi.

4. **Governance**:
   - Mọi service mới phải trình bày "distributed transaction strategy" trong design doc, được platform team review.
   - Centralized dashboard: in-doubt transactions (2PC), saga divergence, compensation failures.
   - Quarterly review: nếu Saga gây quá nhiều divergence → xem xét redesign flow hoặc chuyển 1 phần sang 2PC.

**Recommendation**:
Chốt Saga là default, 2PC là exception. Platform team cung cấp standardized framework để giảm duplicate effort. Training cho toàn engineering về compensation design, idempotency, reconciliation.

**Risks**:
- Saga divergence nếu compensation design sai → mitigation: code review checklist, chaos engineering.
- 2PC blocking nếu coordinator chết → mitigation: coordinator HA (2PC + Raft), monitoring + alerting.

---

**Điểm đánh giá memo tốt**:
- Rõ ràng, có tiêu chí cụ thể (không nói chung chung "tùy case").
- Có trade-off table, có ví dụ cụ thể.
- Có governance process (không chỉ technical decision).
- Có risk mitigation.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Viết 2PC mini từ đầu bằng Java 17 (nền tảng)

**Ước lượng thời gian: 60–90 phút.**

**Gợi ý lời giải từng task:**

1. **Implement vote protocol (undo-log fsync trước VOTE_YES)**:
   - Participant có file log riêng (vd `participant-a.log`).
   - Khi nhận `PREPARE(txnId)`:
     - Ghi undo-log: `PREPARE txn=<txnId> oldValue=<old> newValue=<new>>` → fsync (FileChannel.force(true)).
     - Chuyển state sang `PREPARED`.
     - Trả `VOTE_YES`.
   - Nếu business rule không thỏa → trả `VOTE_NO`, state `ABORTED`.
   - **Key point**: fsync PHẢI xảy ra trước khi trả VOTE_YES. Nếu crash sau fsync nhưng trước khi gửi vote → recovery đọc log, biết mình đã PREPARED, chờ quyết định.

2. **Implement crash recovery của coordinator**:
   - Coordinator có file `coordinator.decision`.
   - Khi restart, gọi `recoverDecision(txnId)`:
     - Đọc decision log, tìm dòng `DECISION txn=<txnId> -> <COMMIT|ABORT>`.
     - Nếu tìm thấy → re-broadcast quyết định (gọi `commit()` hoặc `abort()` trên mọi participant).
     - Nếu không tìm thấy → presumed-abort (gọi `abort()` trên mọi participant).
   - **Key point**: re-broadcast an toàn vì quyết định là bất biến. Participant nhận COMMIT 2 lần → lần 2 bỏ qua (idempotent).

3. **Test matrix 5 case**:
   - `all-yes`: 2 participant YES → coordinator broadcast COMMIT → cả 2 COMMITTED.
   - `one-no`: 1 participant NO → coordinator broadcast ABORT → cả 2 ABORTED.
   - `coordinator-crash-before-decision`: coordinator crash sau khi nhận vote nhưng trước khi ghi decision log → restart, recover() không tìm thấy decision → presumed-abort.
   - `participant-crash-after-prepare`: participant crash sau khi fsync undo-log nhưng trước khi gửi vote → restart, recover() đọc log, state PREPARED, chờ coordinator → coordinator broadcast COMMIT → participant COMMITTED.
   - `network-delay-message-lost`: mô phỏng message mất (không gửi được) → coordinator timeout → abort. Participant không nhận được COMMIT → vẫn PREPARED, chờ → coordinator re-broadcast ABORT → participant ABORTED.

**Expected behavior**: sau mọi crash + restart, hệ thống converge về trạng thái hợp lệ (COMMITTED hoặc ABORTED), không có participant nào treo vô hạn.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Vote protocol đúng (fsync trước VOTE_YES) (15) · Coordinator recovery đúng (đọc log, re-broadcast/presumed-abort) (15) · 5 test case pass (15) · State machine đúng (ACTIVE/PREPARED/COMMITTED/ABORTED/BLOCKED) (5) |
| **Performance** | 15 | Log ghi đúng format (PREPARE/COMMIT/ABORT + txnId) (5) · Recovery chạy nhanh (đọc log tuyến tính) (5) · Không deadlock trong test (5) |
| **Code quality** | 35 | Code sạch, có comment giải thích WHY (10) · Idempotent (re-broadcast an toàn) (10) · Test có assertion rõ ràng (state cuối, log content) (10) · Extension (majority vote) nếu làm (5) |

**Extension (đáp án)**: thêm participant thứ 3 + majority vote → mô phỏng 2PC + Raft. Coordinator chỉ quyết định COMMIT nếu majority YES. Nếu coordinator crash, participant majority có thể bầu coordinator mới (liên hệ Lesson 22).

---

### Lab 2 — Saga Orchestration cho Payment Flow (TypeScript/Node.js, gần production)

**Ước lượng thời gian: 90–120 phút.**

**Gợi ý lời giải từng task:**

1. **Implement orchestrator với durable saga log**:
   - `DurableLog` interface: `append(sagaId, step, status)`, `getLatest(sagaId)`.
   - Implement bằng SQLite (hoặc JSON file cho đơn giản).
   - Orchestrator `run(steps)`:
     - Loop qua từng step, ghi log `RUNNING` trước khi execute.
     - Nếu execute OK → ghi log `DONE`.
     - Nếu execute fail → gọi `compensate(ctx)`.
   - **Key point**: ghi log TRƯỚC khi execute (write-ahead) → nếu crash giữa chừng, restart đọc log, biết step nào đang RUNNING → retry hoặc compensate.

2. **Viết compensations đúng thứ tự (Cn → C1)**:
   - `compensate(ctx)`: loop qua `doneSteps.reverse()`, gọi `step.compensate(ctx)`.
   - Mỗi compensation có retry (3 lần, exponential backoff).
   - Nếu compensation fail cả 3 lần → ghi log `FAILED`, push vào DLQ (dead-letter queue).
   - **Key point**: thứ tự ngược rất quan trọng. Ví dụ: nếu ChargePayment compensate (refund) trước, rồi ReserveInventory compensate (release) → an toàn. Nếu ngược lại → customer mất tiền nhưng không có hàng.

3. **Inject 6 lỗi và quan sát**:
   - **Step fail**: `paymentService.failNextCharge()` → ChargePayment throw → compensate chạy (refund + release).
   - **Compensation fail**: `paymentService.failNextRefund()` → refund throw → retry 3 lần → DLQ.
   - **Crash giữa step**: kill process sau khi ghi log `RUNNING` cho ChargePayment → restart, đọc log, thấy ChargePayment đang RUNNING → retry execute (idempotent) hoặc compensate.
   - **Duplicate message**: gửi 2 request cùng `orderId` → idempotency key (`orderId`) → lần 2 bỏ qua (không double-charge).
   - **Timeout**: mock service delay 10s → orchestrator timeout → compensate.
   - **Poison message**: message format sai → orchestrator catch error, log, push DLQ.

4. **Thêm reconciliation job quét saga stuck > N phút**:
   - Job chạy mỗi 5 phút: query `saga_log` WHERE `status='RUNNING' AND updated_at < now() - 10 minutes`.
   - Với mỗi saga stuck: check step cuối cùng, retry execute hoặc force compensate.
   - Alert nếu > 5 saga stuck cùng lúc.

**Expected behavior**: sau mọi fault, hệ thống về trạng thái business hợp lệ:
- `totalCharge == totalRefund + activeOrders`
- `stockReserved == confirmedOrders`

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Orchestrator chạy đúng (ghi durable log, compensate Cn→C1) (20) · 6 fault case đều converge về invariant (15) · Idempotency key hoạt động (không double-charge) (10) · Reconciliation job phát hiện saga stuck (5) |
| **Performance** | 20 | Saga hoàn tất < 1s (happy path) (5) · Retry backoff hợp lý (50ms, 100ms, 200ms) (5) · Reconciliation job chạy nhanh (query index trên updated_at) (5) · Không memory leak khi chạy 1000 saga (5) |
| **Code quality** | 30 | Durable log có schema rõ ràng (sagaId, step, status, timestamp) (10) · Compensation có retry + DLQ (10) · Test có assertion invariant (10) |

**Extension (đáp án)**: chuyển choreography → orchestration (hoặc ngược lại). Choreography: mỗi service tự nghe event, phát event tiếp theo. Orchestration: orchestrator điều phối. So sánh: choreography loose coupling nhưng khó debug; orchestration dễ quan sát nhưng coupling cao.

---

### Lab 3 — So sánh đo lường 2PC vs Saga (nâng cao, optional)

**Ước lượng thời gian: 60–90 phút.**

**Gợi ý lời giải:**

1. **Benchmark setup**:
   - 1000 giao dịch, 2 participant (in-memory mock).
   - Đo: throughput (txn/s), p99 latency (ms), lock hold time (ms).
   - Chạy với fault rate 0%, 1%, 5% (inject random fail ở participant/coordinator).

2. **Implement**:
   - 2PC mock: coordinator + 2 participant, có sleep mô phỏng network delay (10ms RTT).
   - Saga mock: orchestrator + 2 step, mỗi step local (không có prepare phase).
   - Timer: `performance.now()` quanh toàn bộ txn, push vào array, tính p99.
   - Lock hold time (2PC): từ lúc participant PREPARED đến khi nhận COMMIT/ABORT.

3. **Expected results** (tham khảo):

| Mechanism | Fault rate | Throughput (txn/s) | p99 latency (ms) | Lock hold (ms) |
|---|---|---|---|---|
| 2PC | 0% | ~50 | ~80 | ~40 |
| 2PC | 1% | ~45 | ~150 | ~100 (có retry) |
| 2PC | 5% | ~30 | ~500 | ~300 (nhiều in-doubt) |
| Saga | 0% | ~200 | ~30 | N/A (không giữ lock) |
| Saga | 1% | ~180 | ~60 | N/A |
| Saga | 5% | ~150 | ~120 | N/A |

- **Nhận xét**:
  - Saga nhanh hơn 2PC ~4x throughput, p99 thấp hơn ~2–3x (không có prepare phase, không giữ lock).
  - 2PC bị ảnh hưởng nặng khi fault rate tăng (nhiều in-doubt, lock giữ lâu).
  - Saga ổn định hơn khi có fault (chỉ compensate, không block).

4. **Recommendation memo (200 từ)**:
   - **Workload throughput-critical, availability cao** (e-commerce, booking): chọn Saga. Throughput cao hơn, p99 thấp hơn, không blocking khi có fault.
   - **Workload consistency-critical, fault rate thấp** (ledger, money transfer): chọn 2PC. Strong consistency, đơn giản hơn, nhưng cần coordinator HA.
   - **Workload fault rate cao (>5%)**: Saga rõ ràng thắng. 2PC sẽ tạo nhiều in-doubt txn, lock contention, throughput giảm mạnh.
   - **Hybrid approach**: dùng 2PC bên trong mỗi service (local consistency), Saga xuyên service (eventual consistency). Đây là pattern phổ biến trong production.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 40 | Benchmark chạy được, đủ 6 dòng (2 mechanisms × 3 fault rates) (20) · Số liệu reproducible (chạy lại ra kết quả tương tự) (10) · Recommendation memo trích dẫn đúng số từ bảng (10) |
| **Performance** | 30 | Đo đúng (dùng performance.now(), không dùng Date.now()) (10) · Tính p99 đúng (sort array, lấy index 99%) (10) · Lock hold time đo chính xác (từ PREPARED đến COMMIT/ABORT) (10) |
| **Code quality** | 30 | Code sạch, có comment (10) · CSV output có header, dễ đọc (10) · Memo viết rõ ràng, có cấu trúc (10) |

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — 2PC mini (Java 17) | Nền tảng, single-file | **60–90 phút** | 20' đọc code demo, 30' implement vote protocol + recovery, 20' test matrix 5 case, 10' extension (optional) |
| **Lab 2** — Saga orchestration (TypeScript) | Gần production, có durable log | **90–120 phút** | 30' orchestrator + durable log, 30' compensation + retry + DLQ, 30' inject 6 fault + verify invariant, 20' reconciliation job |
| **Lab 3** — Benchmark 2PC vs Saga | Nâng cao, optional | **60–90 phút** | 20' setup benchmark, 20' chạy 6 case, 20' phân tích số liệu, 10' viết memo |
| **Tổng 3 lab** | — | **3.5–5 giờ** | khớp với "code lab 90'" mở rộng của Part 1 (làm tuần tự 2–3 buổi) |

Ước lượng cho Part 12 (assessment): **40–50 phút** cho 11 câu (đọc câu 5' + viết câu hiểu biết 15' + tình huống 15' + thiết kế/tổng hợp 10–15').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q10)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | 2PC là gì? | Giao thức atomic commit 2 giai đoạn prepare/commit qua coordinator; chuẩn X/Open XA (Gray 1981). |
| **Q2** | "In-doubt transaction" là gì? | Participant đã PREPARE nhưng chưa nhận quyết định cuối → giữ lock, chờ. |
| **Q3** | Tại sao 2PC blocking? | Participant không tự quyết định được khi mất liên lạc với coordinator (FLP/CAP; Gray's argument về timeout đơn phương). |
| **Q4** | Saga (1987) là gì? | Chuỗi transaction local `T1..Tn` kèm compensating `Cn..C1`, không giữ lock xuyên phase (Garcia-Molina & Salem). |
| **Q5** | Choreography vs Orchestration? | Event-driven decentralized (mỗi service tự nghe event) vs central state machine (1 orchestrator điều phối). |
| **Q6** | Compensation = rollback? | Không; compensation là hành động bù trừ *business*, không undo kỹ thuật; cần idempotent; không phải inverse function. |
| **Q7** | Outbox pattern giải quyết gì? | Dual-write (DB + message) atomic: ghi cùng transaction rồi CDC/poll publish. |
| **Q8** | Presumed abort là gì? | Optimization: không log quyết định abort; recovery không tìm thấy decision log → abort. |
| **Q9** | TCC khác Saga? | Try giữ resource trước (reserve), Confirm/Cancel; không cần undo mạnh nhưng tốn 3 RTT. |
| **Q10** | Bao giờ dùng 2PC thay vì Saga? | Khi consistency là bắt buộc (ledger) và participant hỗ trợ prepare; availability hy sinh được. |

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Giải thích được failure matrix của 2PC** (coordinator chết ở từng state, participant treo, partition):
  - Coordinator chết ở INIT → presumed-abort.
  - Coordinator chết ở WAITING (sau khi có YES) → blocking, participant in-doubt.
  - Coordinator chết ở COMMITTING → recovery đọc log, re-broadcast.
  - Participant chết sau PREPARE → recovery từ undo-log.
  - Partition → participant không nhận COMMIT, timeout → presumed-abort (nếu policy cho phép).

- ☑ **Chạy được 2 demo code và dự đoán output trước khi chạy**:
  - 2PC demo: happy path (YES+YES → COMMIT), one-no (→ ABORT), coordinator crash (→ in-doubt → recover → COMMIT/ABORT).
  - Saga demo: happy path (3 step DONE), fail ở Charge (→ compensate C2→C1, invariant OK).

- ☑ **Viết được compensation đúng thứ tự (Cn → C1) cho 3-step saga**:
  - Step: ReserveInventory → ChargePayment → ConfirmOrder.
  - Compensation: cancelOrder → refundPayment → releaseInventory.

- ☑ **Trả lời được 10 assessment questions (tự chấm, không xem đáp án)**:
  - 5 câu hiểu biết: write-ahead rule, coordinator state, choreography vs orchestration, compensation ≠ rollback, outbox pattern.
  - 3 câu tình huống: double-entry (idempotency key), coordinator treo (HA + monitoring), compensation fail (reconciliation).
  - 2 câu thiết kế: chuyển tiền + external gateway (Saga + 2PC inside), flight booking (Saga orchestration + parallel).

- ☑ **Chọn được pattern + biện minh cho tình huống thanh toán của riêng mình**:
  - Ví dụ: ví điện tử → Saga cho flow nạp/rút tiền (có external bank API), 2PC bên trong ledger service (money-critical).
  - Biện minh: external API không hỗ trợ XA → Saga; ledger cần strong consistency → 2PC nội bộ.

### Câu hỏi mở Part 11 (Staff/Principal perspective, đối chiếu nhanh)

- **Bạn sẽ dùng 2PC hay Saga cho ledger của ngân hàng số? Vì sao?**
  - 2PC cho ledger nội bộ (strong consistency, compliance). Saga cho flow có external (bank transfer, payment gateway).
  - Lý do: ledger là money-critical, cần audit trail sạch, transaction immutable. External API không hỗ trợ XA → Saga với reconciliation.

- **Bao giờ thì tách service là sai (tạo ra distributed transaction không cần thiết)?**
  - Khi 2 data luôn đi cùng nhau (high locality), thường xuyên JOIN → nên ở cùng DB.
  - Ví dụ: `orders` và `order_items` tách ra 2 service → mỗi placeOrder cần distributed transaction → anti-pattern. Nên gộp lại 1 service.

- **Nếu compensation của một step không thể thiết kế được, bạn làm gì — TCC, 2PC, hay thiết kế lại flow?**
  - TCC nếu có thể "giữ resource trước" (reserve seat, hold inventory).
  - 2PC nếu participant hỗ trợ XA và cần atomicity tuyệt đối.
  - Thiết kế lại flow nếu cả 2 không khả thi: tách "hành động không thể undo" ra khỏi saga, xử lý bằng manual reconciliation + customer support.

---

*Answer key tạo cho Lesson 23 — không sửa file HTML gốc.*
