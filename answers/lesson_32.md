# Answer Key — Lesson 32: Event-Driven Microservices Communication

> Nguồn: `lessons/stage-05/lesson_32.html` (Stage 5 · Module Microservices · Lesson 32).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), gợi ý + rubric cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho câu tự kiểm (PART 13 Flashcards + Checklist PART 14 + câu hỏi mở PART 2).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt point-to-point (queue) và pub/sub (topic); nếu 1 message phải đến đúng 1 consumer trong nhóm nhưng 3 nhóm cùng nhận, bố trí thế nào?**

- **Point-to-point (queue)**: nhiều consumer **cùng group** chia việc trên 1 queue — mỗi message chỉ được 1 consumer xử lý (competing consumers). Phù hợp: command/task queue, job background (gửi email 1 lần, charge 1 lần), RPC async — bài toán "ai đó làm giúp, làm đúng 1 lần".
- **Pub/sub (topic)**: 1 message được **mọi subscriber** nhận (fan-out). Phù hợp: business events (order.created), analytics, search index rebuild, notification — bài toán "ai quan tâm thì tự theo dõi".
- **Bố trí kết hợp (fan-out + competing)**: chính là **consumer group của Kafka** — 1 topic (pub/sub) + mỗi nhóm là 1 group riêng (point-to-point bên trong nhóm). Ví dụ: topic `order.created` có group `inventory`, `payment`, `notification` — mỗi group nhận **đủ** mọi event (fan-out giữa các group), nhưng bên trong mỗi group, N consumer chia việc (mỗi message chỉ xử lý 1 lần/group).

**Câu 2 — Dual-write problem vì sao không giải bằng try-catch "publish fail thì rollback DB"? Khoảng trống chính xác ở đâu?**

- **Không có distributed transaction tự động giữa DB và broker** — 2 resource (Postgres, Kafka) thuộc 2 hệ thống khác nhau, không chia chung 1 commit protocol. Try-catch chỉ bao phủ trường hợp **publish ném exception ngay** — không bao phủ:
  1. **Crash giữa COMMIT và publish** (process chết ngay sau khi DB commit) → DB có đơn, broker không có event; try-catch không chạy vì không có code nào chạy.
  2. **Publish "thành công" giả** — producer gửi request nhưng response mất / broker đã nhận mà producer timeout rồi rollback DB → broker có event cho đơn không tồn tại.
  3. **Rollback DB sau khi publish thành công** (nếu làm được) → broker có event, DB không có data → consumer xử lý dữ liệu không tồn tại.
- **Khoảng trống (window)**: giữa `COMMIT` (bước 1) và `publish()` (bước 2) — hoặc giữa `publish()` và `COMMIT` nếu đảo thứ tự. Bất kỳ failure nào (crash, timeout, network partition) trong window này tạo ra trạng thái nửa vời. **Transactional Outbox** đóng window này: ghi order + outbox row trong **cùng 1 transaction** (nguyên tử trong DB), rồi CDC/poller publish **sau** commit — không còn 2 resource phải đồng bộ trong 1 transaction.

**Câu 3 — At-least-once yêu cầu gì ở consumer? Idempotency key lấy từ đâu, vì sao không dùng timestamp?**

- **Yêu cầu**: consumer phải **idempotent** — side effect (charge, trừ điểm) chỉ xảy ra 1 lần dù message bị redeliver N lần. Cơ chế: check idempotency store (`eventId` đã thấy chưa) **trước** side effect, rồi mark processed. Công thức: **at-least-once (broker) + idempotent consumer = exactly-once effect**.
- **Idempotency key nên lấy từ**: business identity (`orderId + eventType`) hoặc `eventId` do producer sinh (UUID) — gắn với fact nghiệp vụ, unique toàn cục, ổn định qua redelivery.
- **Không dùng timestamp vì**: (1) timestamp **dễ trùng** — 2 producer cùng ms, clock skew giữa máy; (2) không gắn với business fact — cùng 1 sự kiện redeliver có thể mang timestamp khác nếu sinh lại event; (3) không phân biệt được "2 event khác nhau cùng lúc" vs "1 event gửi 2 lần".

**Câu 4 — Poison pill là gì? Vì sao block cả partition? DLQ giải quyết thế nào?**

- **Poison pill**: 1 message làm handler crash **mỗi lần** xử lý (JSON hỏng, thiếu field bắt buộc, schema đổi sai) — retry bao nhiêu lần cũng fail cùng stack trace.
- **Block cả partition**: consumer chỉ **commit/advance offset khi xử lý xong** → message lỗi giữ offset đứng yên → broker redelivery cùng message đó → vòng lặp vô hạn → **mọi message sau nó trong cùng partition không được xử lý** (hàng nghìn đơn đứng sau 1 message hỏng).
- **DLQ giải pháp**: đặt **max delivery attempts** (3–5) → sau ngưỡng, **nack + move message sang dead-letter topic/queue** → offset advance → partition chạy tiếp → alert operator sửa data rồi reprocess từ DLQ. Phân biệt: consumer code phải tách **retryable error** (timeout — retry với backoff) vs **permanent error** (malformed — DLQ ngay attempt 1, không retry).

**Câu 5 — Event-driven vs request-response về consistency model? "Đơn đã tạo nhưng inventory chưa reserve" hợp lệ trong mô hình nào?**

- **Request-response (sync)**: thường **strong consistency trong phạm vi request** — caller chờ kết quả, nếu trả 201 thì các bước sync đã xong (hoặc fail whole request). Availability = nhân của các dependency; latency = tổng.
- **Event-driven**: **eventual consistency** — producer chỉ đảm bảo "event đã phát", các consumer xử lý **lúc nào tùy broker/consumer**. Có độ trễ (lag) giữa "order tồn tại" và "inventory reserved".
- **"Đơn đã tạo nhưng inventory chưa reserve"**: **hợp lệ (không phải bug)** trong event-driven — đó là trạng thái bình thường giữa 2 event (order.created → stock.reserved), được theo dõi bằng consumer lag. **Là bug** trong mô hình sync nếu API cam kết "đặt hàng thành công = đã reserve" mà trả về trước khi reserve xong. Đây chính là cái giá phải trả cho decoupling — eventual consistency là trade-off có chủ đích.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Double charge sau rebalance: lỗ hổng ở layer nào? Fix từng lớp? Lớp defense-in-depth cuối cùng?**

- **Lỗ hổng nằm ở consumer layer** (chính xác hơn: là hệ quả của at-least-once + consumer **không idempotent**). Rebalance gây redelivery (partition bị reassign, message chưa ACK bị gửi lại) — broker làm đúng chức năng của nó; producer cũng không sai. Consumer xử lý trùng = thiếu idempotency check.
- **Fix từng lớp**:
  1. **Producer**: dùng idempotent producer (Kafka `enable.idempotence=true`) + key hợp lý (orderId) — giảm duplicate sinh ra từ producer retry, nhưng **không cứu** duplicate từ rebalance/redelivery.
  2. **Broker**: dedup theo messageId (RabbitMQ có plugin; Kafka không dedup mặc định) — hạn chế, vì broker không biết business semantics, và dedup window có giới hạn.
  3. **Consumer**: **idempotency key (`eventId`) + unique constraint DB `(event_id)`** — check trước side effect, nuốt duplicate. Đây là **defense-in-depth cuối cùng** — vì duplicate luôn có thể đến (crash trước ACK, rebalance, outbox re-publish), và chỉ consumer biết "charge đã xảy ra chưa".

**Câu 7 — payment-group lag +10k/5 phút, DLQ rỗng: 3 nguyên nhân + bước kiểm chứng?**

| Nguyên nhân | Bước kiểm chứng (metrics/log có sẵn) |
|---|---|
| **1. Consumer chậm (under-provisioned / handler chậm)** — processing rate < arrival rate | **Offset rate** (committed offsets/phút) < **ingress rate** (newest offset tăng) → consumer không theo kịp. **CPU consumer cao** (>70%) hoặc DB/PSP downstream chậm → handler mỗi message lâu. Lag tăng **đều**, không nhảy đột ngột. |
| **2. Consumer chết / treo (crash, deadlock, OOM)** — không commit offset nào | **CPU = 0%** hoặc process không gửi metrics; **offset rate ≈ 0** (offset đứng yên) trong khi newest offset tăng. Kiểm tra exception log / restart count / health check fail. Phân biệt với poison pill: **không có cùng stack trace lặp** (nếu có thì là poison — nhưng DLQ rỗng nghĩa là chưa chạm ngưỡng attempts hoặc chưa có poison). |
| **3. Burst traffic (flash sale / retry storm)** — arrival rate spike tạm thời | Lag **tăng đột ngột** (spike) rồi **tự giảm về 0** khi burst qua (lag curve hình dốc đứng rồi về 0). **Ingress rate** trong 5 phút cao bất thường so với baseline; CPU có thể bình thường (capacity đủ nhưng bị trôi). DLQ rỗng vì không có message nào lỗi. |

- **Lưu ý phân biệt nhanh** (PART 8): **poison** = offset đứng yên cố định + cùng stack trace lặp (nhưng DLQ rỗng → chưa đạt max attempts); **slow** = offset vẫn tăng nhưng lag tăng đều; **burst** = lag tăng rồi tự về 0.

**Câu 8 — Sync REST inventory check ở 10k rpm: hệ quả? Thiết kế lại không phá API hiện hữu? Vì sao không chuyển 100% async?**

- **Hệ quả cụ thể**:
  - **Latency**: mỗi check ~50–200ms → request path bị blocking; p99 phình to khi load.
  - **Error rate**: 10k rpm ≈ 167 rps — inventory service hoặc DB nóng → timeout/5xx tăng; cascading failure lan sang Order Service (thread pool cạn, PART 2).
  - **Scaling cost**: phải scale inventory tier ( replicas + DB + cache) để phục vụ **đúng peak** — chi phí linear theo peak, không theo average; sync buộc capacity tính theo worst case.
- **Thiết kế lại, không phá API**:
  1. Giữ endpoint `GET /inventory/:sku` như hiện hữu (contract không đổi).
  2. **Sync check nhanh từ cache local** (Redis/stale cache, TTL 1–5s) trả về gần-realtime cho client — 99% request được cache trả lời, không chạm DB.
  3. **Async reconcile qua event**: `inventory.changed` event cập nhật cache local/CDN của các reader; nếu cache miss → fallback sync DB như cũ (đảo bảo correctness).
  4. Đặt hàng thật (checkout) vẫn dùng **reserve qua event + outbox** (Lab 3) — read path (check) khác với write path (reserve).
- **Không chuyển 100% async được vì**:
  - **Client cần kết quả đồng bộ ngay** — UI hiển thị "còn hàng / hết hàng" phải trả lời ngay; eventual (trả "đã nhận request check") không thỏa mãn UX.
  - **Strong consistency ngay ở write path**: reserve kho là hành vi cần biết kết quả (đặt được hay không) trước khi confirm order — eventual ở đây = oversell.
  - Đúng câu trong PART 11: query cần dữ liệu tươi, checkout response cần biết thành công hay không → sync vẫn đúng cho các luồng này; event-driven dùng cho fan-out nền (notification, analytics, reconcile).

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Luồng đặt hàng e-commerce: event-driven + outbox + saga; events, partition key, guarantee, compensation khi Payment fail sau khi Inventory reserve.**

**Events (taxonomy `entity.past-tense`):**
- `order.created` (key = `orderId`) — từ Order Service qua outbox.
- `stock.reserved` / `stock.reserve_failed` (key = `orderId`) — Inventory.
- `payment.charged` / `payment.failed` (key = `orderId`) — Payment.
- `order.shipped` / `order.confirmed` — Shipping.
- `order.cancelled` — compensation/compensating event.
- (Event con giữ nguyên `correlationId` của event gốc — PART 7 Scenario 3.)

**Partition key:** mọi event theo aggregate **orderId** → `hash(orderId) % partitionCount` → mọi event cùng đơn về cùng partition → **order theo đơn được bảo đảm** (PART 5 Algorithms). Đổi key = đổi guarantee — random key chỉ dùng cho flow không cần order (telemetry).

**Guarantee:** **at-least-once + idempotent consumer** (mặc định production) — mỗi consumer có idempotency store theo `eventId`; payment dùng unique constraint DB. Exactly-once effect = at-least-once + idempotency. Producer qua **transactional outbox** (0 event mất). Không dùng 2PC xuyên services.

**Saga: choreography hay orchestration?** Với luồng 3–4 step (reserve → charge → ship) có compensation rõ → **choreography** hợp lý (PART 9: 3–5 step, ít service); nếu cần audit "đang ở bước nào" + nhiều team → orchestration. **Kịch bản "đặt kho rồi không trả được tiền" — compensation cụ thể:**
1. Payment fail (`payment.failed` sau max retry / timeout).
2. **Compensation step 1**: Payment phát `payment.failed` (hoặc orchestrator nhận) → **Inventory hủy reservation**: `stock.release(reservationId)` → phát `stock.released`.
3. **Compensation step 2**: Order Service nhận `payment.failed` → update order status `CANCELLED` + phát `order.cancelled` → Notification gửi khách "thanh toán thất bại, đơn đã hủy".
4. Mọi compensation **idempotent** (release đã release thì no-op) và **theo correlationId** của luồng gốc. Timeout cho từng step (reservation TTL — giữ kho tối đa X phút rồi tự release) để tránh "kho treo vĩnh viễn".

**Câu 10 — Ingest 100k events/giây từ 20 service vào analytics: topology, schema registry, monitoring, chi phí vận hành.**

- **Topology broker & partition sizing**:
  - Chọn **Kafka-style log** (PART 9: event stream, CDC, replay) — 100k ev/s cần throughput cao + replay được cho rebuild analytics.
  - `partitions ≥ peak_throughput / per_consumer_throughput` — giả sử 1 consumer xử lý ~20k ev/s (IO-bound ghi warehouse) → **≥ 5–6 partition**, lấy margin ×2–3 → **16–32 partitions** (đủ song song cho 20 producer, tránh rebalance lâu vì quá nhiều partition).
  - Cluster sizing: 3 broker (replication factor 3, ISR ≥ 2), retention theo time (7–30 ngày) + compaction nếu có state topic. Producer dùng batching (linger.ms) + compression (lz4/zstd) cho 100k ev/s.
  - **Hot key tránh**: nếu 1 service generate 50k ev/s cùng key → salt key hoặc tách topic riêng (PART 5 Scalability).
- **Schema registry + compatibility**: Avro/Protobuf + Schema Registry, chế độ **BACKWARD** (schema mới đọc được data schema cũ) → deploy **consumer trước**, rồi producer thêm field; breaking change = major version mới. Event schema = public API liên-team → contract review ở CI (PART 11 Staff).
- **Monitoring**: `consumer_lag` (theo group — alert ngưỡng), throughput ingress/egress, **DLQ depth** (alert > 0), `outbox_oldest_unpublished_age` (nếu có outbox), disk usage/retention, GC pause broker. Alert rule mẫu: `consumer_lag > 50k trong 5 phút` → page on-call (PART 7).
- **Chi phí vận hành — managed vs self-host, yếu tố quyết định**:
  - **Managed (MSK/Confluent)**: tiền/tháng cao hơn nhưng **ít on-call**, không cần team SRE Kafka giỏi, upgrade/patch do vendor.
  - **Self-host**: rẻ tiền license nhưng **đắt ops** — on-call cho broker, disk full, leader election, upgrade; cần team đã mature.
  - **Yếu tố quyết định**: (1) **ops maturity** — team có on-call cho broker chưa? (2) **cost of toil vs chi phí tiền** — so sánh tổng: managed $ X/tháng vs self-host (infra rẻ + N giờ SRE/tháng × lương); (3) **lock-in tolerance**; (4) scale — ở 100k ev/s, managed thường vẫn kinh tế hơn về cơ hội (team tập trung vào product). Đúng kết luận PART 9: chọn theo consistency cần, ops maturity, chi phí infra — không có "tốt nhất".

---

### Part D — 1 bài tổng hợp

**Câu 11 — ADR 1 trang: chuyển notification (gọi thẳng từ Order Service) sang event-driven?**

Gợi ý cấu trúc ADR:

**Context:**
- Hiện trạng: sau khi Order commit, Order Service gọi **sync** `NotificationService.sendEmail()` — thêm SMS/push = sửa Order Service, redeploy. Notification spike (flash sale) làm Order request chậm thêm; Notification down → lỗi/logs ồn trong luồng đặt hàng, có thể cascade nếu gọi đồng bộ.
- Pain points: tight coupling (mỗi kênh mới = sửa producer), latency cộng dồn, không scale riêng được notification (rate-limit email riêng), khó fan-out.

**Decision:**
- **Nên chuyển** notification sang event-driven: Order Service phát `order.created` (qua **outbox**, chống dual-write) → group `notification-group` subscribe, xử lý nền. Order Service **không chờ** notification.
- **Phương án thay thế đã cân nhắc**: (a) giữ sync nhưng tách async qua thread pool — vẫn coupling, vẫn sửa producer khi thêm kênh, không replay được; (b) **modular monolith** in-process event — nếu hệ thống còn nhỏ (2 service, <10 req/s) thì đủ và rẻ hơn; (c) hybrid: sync cho email transactional cần biết kết quả (thanh toán thành công), async cho marketing/push.

**Consequences:**
- *Tích cực*: decouple (thêm kênh = subscribe thêm), Order trả response nhanh hơn, scale notification-group riêng, fan-out tự nhiên, replay được.
- *Tiêu cực*: eventual (email gửi sau vài trăm ms — chấp nhận được cho notification), thêm ops broker (nếu chưa có), cần idempotency (email gửi 2 lần = spam), cần monitor lag/DLQ.
- *Rủi ro*: dual-write nếu không dùng outbox; poison pill block notification-group; event schema đổi phá consumer.

**Tiêu chí đo để rút lại quyết định (revocation criteria):**
- Trong 3 tháng: nếu **notification-group lag p95 > 2s** kéo dài nhiều lần (khách phàn "không nhận được email") mà không scale được → xem lại.
- Nếu **chi phí broker/ops > Y/tháng** (ví dụ vượt 20% giá trị mang lại / vượt budget team) và không có fan-out khác dùng → cân nhắc revert về sync đơn giản.
- Nếu lỗi **duplicate email rate > 0.5%** (thiếu idempotency) → phải fix hoặc revert.
- Đo: lag p95, DLQ depth, duplicate rate, chi phí infra, thời gian Order response trước/sau (p95).

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Event Broker tối giản + Order Flow (~45')

**Problem statement:** Xây in-memory broker với at-least-once + retry (tối đa 3 attempt) + DLQ, chạy luồng Order → 3 handler độc lập.

**Starter code đã cho:** `lab1.ts` với `InMemoryBroker` (TODO publish/subscribe/retry) — tham chiếu Code 1 PART 3.

**Gợi ý đáp án:**

1. **`subscribe(topic, group, handler)`**: đăng ký handler vào `EventEmitter` theo topic (mỗi group 1 handler — fan-out). Log `group "x" subscribed → topic`.
2. **`publish(topic, event)`**: **không gọi handler đồng bộ** — dùng `setImmediate(() => dispatch(...))` để producer trả về ngay (async dispatch = không temporal coupling).
3. **`dispatch`**: lấy `listeners(topic)`, gọi từng handler qua `attemptHandler`.
4. **`attemptHandler(topic, e, attempt, handler)`**: gọi `await handler(e)`; nếu throw → đếm fail theo key `topic:eventId:handlerName`; nếu `fails >= 3` → đẩy `{envelope, error, attempts}` vào `dlq`; nếu chưa → `setTimeout(retry, 2 ** fails * 10)` (backoff 20ms, 40ms...). **Retry riêng từng handler** — handler thành công không bị chạy lại.
5. **Demo**: 3 handler OK → cả 3 chạy đúng 1 lần; thêm 1 handler `badHandler` luôn throw → fail 3 lần → DLQ, log rõ attempts. Thêm `emailHandler` chỉ bằng `subscribe` — **không sửa** code producer.

**Expected output:**
```
[broker] group "inventory-group" subscribed → order.created
[broker] group "payment-group" subscribed → order.created
[broker] group "notification-group" subscribed → order.created
[order] publishing order.created (correlationId=corr-001)
    [inventory] reserve stock for ORD-1001
  [broker] ✔ order.created handled by inventoryHandler (attempt 1)
    [payment] charge 1250000 VND for ORD-1001
  [broker] ✔ order.created handled by paymentHandler (attempt 1)
    [notification] email sent to CUST-42
  [broker] ✔ order.created handled by notificationHandler (attempt 1)
  [broker] ↻ retry #1 in 20ms: always fails
  [broker] ↻ retry #2 in 40ms: always fails
  [broker] ✖ DLQ after 3 attempts: order.created (always fails)
[order] response to client: 201 Created (không chờ consumer)
[order] dead letters: 1
```

**Rubric chấm:**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | Publish 1 event → 3 handler chạy đúng 1 lần; handler lỗi → 3 attempt → DLQ; thêm Email không sửa producer. | Đạt cả 3 test case + extension: đo latency `publish()` < 1ms với 1000 events. |
| **Performance** | Publish async (không chờ consumer) — dùng `setImmediate`. | Đo được throughput 1000 events dispatch, giải thích vì sao retry per-handler không chặn handler khác. |
| **Code quality** | Tách `attemptHandler` với exponential backoff `2^attempt * 10ms`; DLQ có `error` + `attempts`. | Key đếm lỗi theo `topic:eventId:handler` (không đếm chung toàn cục); có test case table chạy được. |

**Test cases phải pass:**
```typescript
// Test 1: publish 1 event, 3 handler OK → cả 3 chạy đúng 1 lần
// Test 2: handler A luôn throw → A fail 3 attempt → DLQ; B, C vẫn OK
// Test 3: thêm handler Email mới → chạy, không sửa code producer
```

**Thời gian ước lượng:** 45 phút (đọc starter + Code 1 10', hoàn thiện publish/subscribe/retry 20', demo DLQ + test 10', viết nhận xét 5').

---

### Lab 2 — Idempotent Payment Consumer + DLQ (~60')

**Problem statement:** Payment consumer xử lý duplicate an toàn, tách poison pill sang DLQ, có metrics.

**Starter code đã cho:** `lab2.ts` với `IdempotencyStore` interface, `PaymentConsumer` (TODO handle), metrics counter.

**Gợi ý đáp án:**

1. **`IdempotencyStore`**: implement bằng `Set<string>` — `firstTime(eventId)` return false nếu đã thấy, else add + return true. Production: Redis `SETNX` với TTL, hoặc DB unique constraint `(event_id)`.
2. **`handle(event)`** — thứ tự **bắt buộc**:
   - **Validate trước** (`amount` là số > 0): lỗi validate = **permanent error** → DLQ **ngay attempt 1**, KHÔNG retry.
   - **Idempotency check** `store.firstTime(e.id)` trước **bất kỳ side effect nào** — nếu duplicate → `duplicatesIgnored++`, return (không charge).
   - **Charge** (side effect) → `processed++`.
   - Transient error (timeout giả lập) → retry với backoff (giữ consistent với Lab 1).
3. **Metrics**: `processed`, `duplicatesIgnored`, `dlqCount` — tăng đúng sau mỗi test.
4. **Tests**: (a) cùng `eventId` 2 lần → `charges.length === 1`, `duplicatesIgnored === 1`; (b) `{amount: "abc"}` → DLQ ngay, `dlqCount === 1`, **không** retry 3 lần; (c) crash giả lập sau charge trước ack → redelivery → bị idempotency nuốt.

**Expected output:**
```
Publish lần 1 (broker gửi lần đầu):
  [payment] ✔ charged 500000 VND (event evt-fixed-001)
Publish lần 2 (at-least-once redelivery):
  [payment] ⤫ duplicate evt-fixed-001 ignored — KHÔNG charge lại

Tổng số lần charge: 1 (mong đợi 1)
Amount thực thu: 500000 VND
```

**Rubric chấm:**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | Duplicate charge đúng 1 lần (assertion trong test); permanent error vào DLQ ngay attempt 1; transient error retry + backoff; metrics đúng. | Extension: `POST /dlq/:eventId/reprocess` đọc từ DLQ, validate lại, publish lại main topic. |
| **Performance** | Idempotency check O(1) với Set (không scan list). | Giải thích được Set in-memory vs Redis SETNX vs DB unique constraint — trade-off (mất khi restart vs persist). |
| **Code quality** | Thứ tự validate → idempotency → side effect đúng; tách được permanent vs transient error. | Tách `ValidationError` (permanent) vs `TransientError` (retryable) bằng error class/interface; có test suite vitest chạy được cả 3 test case. |

**Test cases phải pass:**
```typescript
// Test 1: cùng eventId 2 lần → charges.length === 1, duplicatesIgnored === 1
// Test 2: payload {amount: "abc"} → DLQ ngay, dlqCount === 1, KHÔNG retry 3 lần
// Test 3: payload hợp lệ + crash giả lập sau charge trước ack → redelivery bị nuốt
```

**Thời gian ước lượng:** 60 phút (đọc starter 5', implement validate + idempotency + metrics 25', viết/chạy test suite 20', phân tích permanent vs transient + extension 10').

---

### Lab 3 — Transactional Outbox chống dual-write (~60')

**Problem statement:** `placeOrder` phải atomic — order và event cùng tồn tại hoặc cùng không; crash giữa chừng không mất event.

**Starter code đã cho:** `lab3.ts` với TODO `placeOrder`, `drainOutbox`, crash test.

**Gợi ý đáp án:**

1. **`placeOrder(db, order)`** — **1 transaction duy nhất** (không 2 lệnh riêng lẻ):
   ```sql
   BEGIN;
   INSERT INTO orders (id, customer_id, amount, status) VALUES (...,'NEW') RETURNING id;
   INSERT INTO outbox (id, aggregate_type, aggregate_id, event_type, payload, published)
     VALUES (..., 'order', <id>, 'order.created', ..., false);
   COMMIT;  -- order + outbox nguyên tử: cùng tồn tại hoặc cùng không
   ```
2. **`drainOutbox(db, broker)`** — poller:
   - `SELECT * FROM outbox WHERE published = false ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED` (nhiều poller song song không đụng nhau — hoặc cờ `published` đơn giản cho SQLite).
   - Với mỗi row: `await broker.publish(...)` **rồi mới** `UPDATE outbox SET published = true`.
   - **Đánh dấu published SAU khi publish thành công** — nếu crash giữa 2 bước → lần poll sau publish lại → duplicate → idempotent consumer (Lab 2) nuốt. Đây là **at-least-once end-to-end**.
3. **Crash test**: `placeOrder` xong → **KHÔNG drain** ("crash" = mất bộ nhớ poller) → restart → `drainOutbox` → broker nhận đúng 1 event (hoặc 2 lần → filter idempotent còn 1).
4. **Monitor**: query được `outbox_oldest_unpublished` (row `published=false` cũ nhất) — cảnh báo nếu quá tuổi (PART 8 lỗi 4).

**Expected output:**
```
placeOrder OK: order id=1001, outbox row published=false (1 transaction)
[mô phỏng crash — poller chết trước khi drain]
restart → drainOutbox:
  published: order.created (corr 1001)  [đúng 1 event, không mất]
drain lần 2: 0 rows unpublished — không publish gì
2 poller song song: mỗi row chỉ publish 1 lần (SKIP LOCKED)
```

**Rubric chấm:**

| Tiêu chí | Đạt (pass) | Xuất sắc |
|---|---|---|
| **Functional** | placeOrder atomic (1 transaction); crash test: restart → event vẫn gửi; drain 2 lần → lần 2 không publish gì; 0 event lost. | Đạt cả test 2 poller song song (SKIP LOCKED); có exactly-once effect nhờ idempotent consumer. |
| **Performance** | Poller batch 100, đánh dấu published sau publish. | So sánh được poller (delay ms–s) vs Debezium CDC (real-time, đọc WAL, thêm ops dependency) — ADR ngắn. |
| **Code quality** | Transaction thật (không 2 lệnh riêng); thứ tự publish → mark published đúng. | `FOR UPDATE SKIP LOCKED` đúng; có query monitor `outbox_oldest_unpublished`; tách `placeOrder` / `drainOutbox` thành module riêng. |

**Test cases phải pass:**
```
Test 1: placeOrder thành công → đúng 1 row orders + 1 row outbox
Test 2: crash sau commit, trước publish, restart + drain → broker nhận đúng 1 event
         (hoặc 2 lần → idempotent consumer filter còn 1)
Test 3: 2 poller chạy song song (SKIP LOCKED) → mỗi row chỉ publish 1 lần
Test 4: drain 2 lần liên tiếp → lần 2 không publish gì (published=false count = 0)
```

**Thời gian ước lượng:** 60 phút (viết transaction placeOrder 15', implement drainOutbox + SKIP LOCKED 15', crash test + test suite 20', viết ADR poller vs CDC 10').

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mô tả | Thời gian ước lượng | Kỹ năng chính |
|---|---|---|---|
| **Lab 1** | In-memory broker + Order flow + DLQ (TypeScript) | **45 phút** | EventEmitter, async dispatch, retry backoff, fan-out |
| **Lab 2** | Idempotent payment consumer + DLQ + metrics | **60 phút** | Idempotency, permanent vs transient error, metrics |
| **Lab 3** | Transactional outbox chống dual-write | **60 phút** | SQL transaction, poller, SKIP LOCKED, crash test |
| **Tổng** | | **165 phút** (2.75 giờ) | |

**Ghi chú:**
- Lesson ước tính tổng **90–120 phút** (đọc lý thuyết 40' + chạy code 30' + lab 50') — nếu làm cả 3 lab đầy đủ sẽ vượt, nên chọn lab phù hợp mục tiêu hoặc làm dần.
- Lab 1 + Lab 2 có starter code → làm được ngay sau PART 3. Lab 3 cần SQLite/Postgres thật.
- Extension (optional): Lab 1 +15' (đo latency 1000 events), Lab 2 +20' (endpoint reprocess DLQ), Lab 3 +15' (ADR poller vs Debezium).

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Card 1–9)

**Card 1 — Event vs Message?**
- **Message** = đơn vị truyền tải, có thể nhắm đích cụ thể (queue). **Event** = sự kiện **đã xảy ra**, facts bất biến, thường nhiều subscriber qua topic.

**Card 2 — Vì sao dual-write không giải bằng try-catch rollback?**
- Không có distributed transaction tự động giữa DB và broker — khoảng trống failure (crash, timeout, network partition) giữa 2 bước ghi vẫn tồn tại; rollback chỉ bắt được exception ngay, không bắt được crash giữa commit và publish.

**Card 3 — Idempotency key lấy từ đâu?**
- Business identity: `orderId + eventType`, hoặc `eventId` do producer sinh (UUID). **Không dùng timestamp** — timestamp dễ trùng trên nhiều producer và không gắn với business fact.

**Card 4 — Kafka giữ message theo gì?**
- Cả **time-based retention** (`retention.ms`) và **size** (`retention.bytes`). **Log compaction** giữ bản mới nhất theo key — retention để replay lịch sử, compaction để làm state store.

**Card 5 — Vì sao exactly-once ở broker không đủ cho exactly-once business effect?**
- Consumer side (ghi DB, gọi PSP) phải idempotent, hoặc transaction consume-transform-produce. Broker chỉ thấy "đã đọc", không thấy "đã charge".

**Card 6 — Choreography vs Orchestration — khi nào chọn?**
- **Choreography**: luồng đơn giản ít service, decouple cao, chấp nhận khó trace. **Orchestration**: cần central visibility, compensation phức tạp, luồng nhiều step dài, nhiều team.

**Card 7 — Consumer group để làm gì?**
- Nhiều nhóm consumer **độc lập** cùng đọc 1 topic — mỗi nhóm có offset riêng. 1 topic phục vụ nhiều view (fulfillment, analytics, search-index) mà không can thiệp nhau.

**Card 8 — Dấu hiệu poison pill?**
- Cùng message retry tăng đều, **offset không advance**, DLQ depth tăng, exception lặp cùng stack trace. Khác slow consumer (offset vẫn advance, lag tăng đều).

**Card 9 — Khi nào KHÔNG dùng event-driven?**
- Client cần kết quả đồng bộ ngay (checkout response), cần strong consistency ngay, hệ thống quá nhỏ (ops cost broker không xứng), hoặc không có fan-out — modular monolith / sync đơn giản vẫn đúng.

---

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

1. **Trả lời được 10 câu What / Why / Problem / How / Internals / Trade-offs / Failure / Verification / Application / Architecture**: What = event = fact đã xảy ra qua topic; Why = decouple temporal + spatial coupling; Problem = Black Friday sync chain (cascading failure, dual-write); How = producer publish → broker fan-out → consumer subscribe; Internals = envelope, partition, offset, consumer group; Trade-offs = eventual consistency + ops cost (PART 9); Failure = duplicate, poison, dual-write, schema break, lag (PART 8); Verification = metrics lag/DLQ/outbox age + idempotency test; Application = flash sale, dual-write fix, correlationId (PART 7); Architecture = outbox, saga, broker vs brokerless (PART 5).
2. **Chạy được 3 lab**: Lab 1 (broker + DLQ), Lab 2 (idempotent consumer), Lab 3 (outbox) — mỗi lab pass acceptance criteria.
3. **Vẽ được 5 Mermaid**: (1) sync vs event-driven, (2) pub/sub consumer group, (3) outbox + CDC sequence, (4) saga choreography vs orchestration, (5) at-least-once + idempotency + DLQ sequence.
4. **Giải thích dual-write với code trước/sau**: trước = `INSERT orders; COMMIT` rồi `broker.publish()` (try-catch vẫn mất event khi crash); sau = `INSERT orders + INSERT outbox` trong 1 transaction → CDC/poller publish sau commit.
5. **3 lỗi production + phát hiện + xử lý**: duplicate → metric `duplicate_events_detected` / unique `(event_id)` → idempotency; poison pill → offset đứng yên + stack trace lặp → max attempts + DLQ; lag → `consumer_lag` → phân biệt poison/slow/burst rồi scale/replay.
6. **Viết được ADR** khi nào nên/không nên chuyển event-driven + tiêu chí revoke (xem Part D câu 11).

---

### Câu hỏi mở Part 2 (đối chiếu nhanh)

**Q — Vì sao gọi 3 service đồng bộ trong 1 request là design sai cho e-commerce vào Black Friday?**
- Request path **phải biết và chờ đợi** tất cả 3 dependency → availability luồng đặt hàng = availability **nhân** của 3 service; latency = tổng (~460ms). Payment lag → cascading failure (thread pool Order cạn); thêm consumer mới = sửa code gốc; scale theo nút chậm nhất; dual-write khi call fail sau khi commit DB. Event-driven thay bằng publish ~5ms + response ~50ms, các consumer xử lý nền, lag chỉ dồn vào group chậm nhất — nhưng trả bằng eventual consistency + ops complexity.

---

## 5. Kết luận

Lesson 32 trả lời câu hỏi cốt lõi: **khi nào giao tiếp giữa services nên chuyển từ sync REST sang event-driven**. Câu trả lời không phải "event luôn tốt hơn" mà là **"event mua decoupling bằng eventual consistency + operational complexity — là trade-off có chủ đích"**. Ba trụ cột của bài: (1) **decoupling** temporal + spatial qua topic; (2) **delivery semantics** — at-least-once + idempotent consumer = exactly-once effect, DLQ cho poison pill; (3) **consistency** — transactional outbox chống dual-write, saga cho eventual consistency xuyên services.

Liên hệ bài trước/sau:
- **Bài 31 (Service Discovery & API Gateway)**: gateway trả lời "request đi đâu" (sync edge), broker trả lời "event đến tay ai" (async nội bộ).
- **Bài 33 (Authentication OAuth 2.0/JWT/OIDC)**: bảo mật cho cả HTTP request lẫn **signed events** — ai được phép publish/subscribe topic nào (ACL).
