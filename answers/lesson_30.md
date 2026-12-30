# Answer Key — Lesson 30: Microservices Architecture Patterns

> Nguồn: `learning-platform/lessons/stage-05/lesson_30.html`
> Mọi đáp án dựa trên nội dung bài giảng + các nguồn tham khảo được trích dẫn (Chris Richardson, Sam Newman, Martin Fowler, Michael Nygard, AWS Builders Library).
> **Không hiện đáp án trong HTML** — file này dùng để tự chấm / chấm cặp sau khi tự làm.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### A. 5 câu hiểu biết

**Hiểu 1 — Vì sao 2PC thường bị tránh trong microservices**

- **Blocking coordinator**: coordinator gửi `PREPARE` và chờ tất cả participants. Nếu 1 participant im lặng (crash, network partition), coordinator **không thể quyết định** commit hay abort — toàn bộ transaction bị treo, giữ lock tài nguyên.
- **Single point of failure**: coordinator chết → participants ở trạng thái "uncertain" phải block cho đến khi coordinator hồi phục (hoặc dùng consensus protocol phức tạp như 3PC).
- **Network partition**: trong distributed system, partition là chuyện bình thường (Fallacies of Distributed Computing). 2PC yêu cầu "tất cả hoặc không ai" reachable → không tiến triển được (violates availability).
- **Performance**: 2 round-trips tối thiểu (prepare + commit) + giữ lock xuyên suốt → latency cao, throughput thấp ở scale lớn.
- **Thay thế**: Saga (choreography hoặc orchestration) chấp nhận **eventual consistency** + compensation — tiến triển được ngay cả khi 1 service fail, chỉ cần compensation logic đúng.
- **Ngoại lệ hiếm**: 2PC chỉ hợp lý khi (a) số participants nhỏ, cố định; (b) yêu cầu strong consistency tuyệt đối (financial ledger nội bộ 1 DC); (c) dùng XA transaction trong 1 data center có reliable network.

**Hiểu 2 — Phân biệt choreography và orchestration saga**

| Khía cạnh | Choreography | Orchestration |
|---|---|---|
| **Cấu trúc** | Decentralized — mỗi service tự react event, tự phát event tiếp theo | Centralized — 1 orchestrator điều phối từng step |
| **Coupling** | Thấp — service không biết nhau, chỉ biết event schema | Trung bình — orchestrator biết tất cả participants |
| **Trace/debug** | Khó — business logic phân tán, phải correlate events từ nhiều service | Dễ — orchestrator là single source of truth cho flow state |
| **Thay đổi flow** | Deploy nhiều service cùng lúc (mỗi service sửa handler) | Sửa orchestrator, participants không đổi |
| **SPOF** | Không có | Orchestrator → cần HA (leader election, idempotent workers) |
| **Mạnh khi** | Flow đơn giản (≤3 service), ít team, ít thay đổi | Flow phức tạp (≥4 service), đa team, yêu cầu audit tập trung |

**Hiểu 3 — Transactional Outbox giải quyết vấn đề gì**

- **Dual-write problem**: service cần (a) ghi state vào DB và (b) publish event sang broker. 2 thao tác trên 2 hệ thống khác nhau → không có distributed transaction nào đảm bảo atomic. Nếu DB commit OK nhưng broker down → event mất, downstream không biết state đổi.
- **Giải pháp**: ghi **cả state lẫn event trong 1 local transaction** vào 2 bảng (orders + outbox_events). Background relay job poll outbox → publish sang broker → mark published. Đảm bảo "state đã đổi thì event phải gửi" (at-least-once delivery).
- **Đổi lại**: (a) cần relay job (thêm 1 component vận hành); (b) event đến broker có trễ (eventual consistency giữa DB và broker); (c) consumer phải idempotent vì at-least-once → có thể duplicate.
- **Biến thể**: CDC (Debezium) đọc WAL trực tiếp thay vì poll outbox table — không cần outbox table nhưng phụ thuộc vào DB-specific WAL format.

**Hiểu 4 — Circuit Breaker HALF_OPEN làm gì và tại sao cần**

- **Mục đích**: sau khi breaker mở (OPEN) một thời gian (reset timeout), ta **không thể** chuyển ngay sang CLOSED vì chưa biết upstream đã hồi phục chưa. HALF_OPEN là trạng thái "thăm dò" — cho phép đúng **1 probe request** đi qua.
- **Nếu probe thành công** → CLOSED (reset failure counter, phục vụ bình thường). **Nếu probe fail** → quay lại OPEN (reset timer, tiếp tục reject fast).
- **Tại sao cần**: tránh (a) "vỡ đê" khi upstream vừa hồi phục — mọi client đang retry ùa vào cùng lúc → crash lại (thundering herd); (b) chuyển CLOSED quá sớm khi upstream vẫn chập chờn → user tiếp tục thấy lỗi.
- **Liên hệ thực tế**: Code 2 trong bài — sau 2s, `Date.now() - openedAt >= resetTimeoutMs` → chuyển HALF_OPEN, probe call `api.getPrice` thành công → CLOSED.

**Hiểu 5 — Khi nào CQRS là over-engineering**

- **Read/write đơn giản, cùng model**: CRUD app với query không phức tạp hơn `SELECT * WHERE id = ?` → thêm read model chỉ tăng chi phí đồng bộ mà không có lợi.
- **Team nhỏ (<5 người), domain chưa rõ**: CQRS đòi hỏi 2 codebase (write + projection), eventual consistency phải giải thích cho business, debugging projection lag. Chi phí vượt giá trị khi chưa có pain thật sự về read/write.
- **Traffic thấp**: nếu read/write cùng scale được trên 1 model (ví dụ <1000 QPS), thêm CQRS chỉ tăng operational overhead (projection job, monitoring 2 pipeline).
- **Dấu hiệu nên dùng CQRS**: (a) read/write requirement khác hẳn (write 100 QPS, read 10.000 QPS); (b) read query cần denormalized view (dashboard, search); (c) team đã có kinh nghiệm event-driven; (d) business chấp nhận eventual consistency cho read.
- **Nguyên tắc**: "Start with simple CRUD, evolve to CQRS when pain appears" — đừng áp pattern vì nghe hay.

---

### B. 3 phân tích tình huống

**Tình huống (a) — Duplicate event làm khách bị charge 2 lần**

- **Root cause**: broker (Kafka, RabbitMQ) đảm bảo **at-least-once** delivery khi có network partition, consumer rebalance, hoặc producer retry. Consumer không dedup → xử lý event 2 lần → charge 2 lần.
- **3 lớp phòng vệ** (defense in depth):
  1. **Client-side idempotency key**: client gửi `Idempotency-Key: <UUID>` trong header. Server check key đã xử lý chưa (trong cache/DB) → nếu rồi, trả về kết quả cũ, không charge lại.
  2. **Consumer-side dedup (Inbox pattern)**: consumer maintain `processed_event_ids` table/cache. Mỗi event đến, check `eventId` đã xử lý chưa → nếu rồi, ack ngay không xử lý. (Code 1 trong bài: `Set<String> seen` trong `InventoryService`.)
  3. **Database-side constraint**: dùng `UNIQUE (idempotency_key)` trên bảng charges/payments. Nếu duplicate insert → DB reject, transaction rollback. Đây là lớp cuối cùng, đảm bảo không gì lọt qua.
- **Bonus lớp**: monitoring `duplicate_event_count` metric. Nếu tăng đột biến → broker đang có vấn đề (rebalance, partition), cần điều tra.

**Tình huống (b) — Service B chết làm cả checkout timeout theo chain**

- **Pattern áp dụng**:
  1. **Timeout**: mỗi service call phải có timeout rõ ràng (ví dụ 200ms). Không timeout → thread bị block vô hạn, thread pool cạn kiệt.
  2. **Circuit Breaker**: sau N fail liên tiếp (ví dụ 5), breaker mở → reject fast mọi call tiếp theo trong reset timeout (ví dụ 2s). Tránh gọi service đang chết, giảm tải cho nó, trả lỗi nhanh cho user.
  3. **Bulkhead**: cô lập thread pool/connection pool per dependency. Service B chết chỉ làm cạn pool dành riêng cho B, không ảnh hưởng pool cho C, D.
  4. **Fallback**: khi breaker mở hoặc timeout, trả về giá trị dự phòng (stale data, cached response, default value) — chấp nhận UX suy giảm thay vì fail hoàn toàn.
- **Metric đo** (liên hệ bài 29 — RED metrics):
  - **Rate**: request rate per service (req/s)
  - **Errors**: error rate (%), đặc biệt là timeout rate, circuit breaker rejection rate
  - **Duration**: latency P50/P95/P99 per service. Khi cascade xảy ra, P99 spike đồng loạt trên nhiều service downstream.
  - **Cụ thể cho tình huống này**: `breaker.rejected_count` tăng nhanh, `timeout_rate` spike, `thread_pool_active` đạt max → dấu hiệu cascade.

**Tình huống (c) — 2 team cùng sửa chung 1 DB trong 4 sprint liên tiếp**

- **Chẩn đoán anti-pattern**: **Shared Database** — 2+ service dùng chung 1 DB, vi phạm nguyên tắc "database-per-service". Hậu quả:
  - **Schema coupling**: team A đổi column type → team B vỡ query. 4 sprint liên tiếp conflict = dấu hiệu rõ ràng.
  - **Mất độc lập deploy**: không thể deploy service A mà không lo ảnh hưởng service B (vì cùng DB schema).
  - **Race condition**: 2 service cùng ghi 1 bảng → lock contention, data corruption (như tình huống e-commerce trong PART 2).
  - **Conway's Law violation**: 2 team buộc phải giao tiếp liên tục vì shared DB, không thể autonomous.
- **Kế hoạch tách data** (dùng **Strangler Fig + Branch by Abstraction**):
  1. **Xác định ownership**: team nào sở hữu business capability nào → team đó sở hữu data liên quan. Ví dụ: Order team sở hữu `orders`, `order_items`; Inventory team sở hữu `inventory`, `stock_movements`.
  2. **Phân loại bảng**: shared table nào thuộc về team nào? Bảng nào thực sự shared (ví dụ `users` cho cả 2 team) → cần quyết định: team nào sở hữu, team kia query qua API.
  3. **Tách dần qua Strangler Fig**:
     - Sprint 1-2: tạo service mới cho team A, copy schema liên quan sang DB riêng của A. Proxy route write mới sang service A, read vẫn từ DB cũ (dual-read).
     - Sprint 3-4: data migration (ETL từ DB cũ sang DB A), verify consistency. Route cả read sang service A.
     - Sprint 5: drop bảng cũ khỏi DB shared, team B cũng làm tương tự.
  4. **API contract**: team B muốn đọc data của team A → gọi API (REST/gRPC), không query trực tiếp DB A. Contract versioned (OpenAPI/protobuf), backward compatible.
  5. **Rollback plan**: mỗi sprint, giữ DB cũ + proxy rule → nếu service mới lỗi, redirect về DB cũ trong 5 phút.
- **Điểm mấu chốt**: tách data không phải "1 lần là xong" mà là quá trình nhiều sprint, mỗi bước rollback được. 4 sprint conflict = pain đủ lớn để đầu tư, nhưng không thể big bang.

---

### C. 2 thiết kế hệ thống

**Thiết kế (a) — Luồng thanh toán ví điện tử 5k TPS, yêu cầu audit + hoàn tiền**

- **Kiến trúc tổng thể**:
  - **API Gateway**: entry point, auth (OAuth2/JWT), rate limit (5k TPS chia theo user/merchant), routing.
  - **Wallet Service**: sở hữu `wallets` table (user_id, balance, version). Xử lý credit/debit với optimistic locking (`version` column) hoặc `SELECT ... FOR UPDATE`.
  - **Transaction Service**: sở hữu `transactions` table (transaction_id, wallet_id, amount, type, status, idempotency_key). Ghi lại mọi giao dịch (audit log).
  - **Payment Gateway Integration**: gọi external payment provider (Stripe, VNPay) qua adapter pattern — dễ swap provider.
  - **Event Bus (Kafka)**: publish `TransactionCreated`, `TransactionCompleted`, `TransactionFailed` events.
  - **Notification Service**: consume events, gửi email/push cho user.

- **Luồng thanh toán (Orchestration Saga)**:
  1. Client gửi `POST /payments` với `Idempotency-Key: <UUID>`.
  2. API Gateway → Payment Orchestrator. Orchestrator check idempotency key → nếu đã xử lý, trả về kết quả cũ.
  3. Orchestrator gọi Wallet Service: `debit(wallet_id, amount)` → Wallet Service ghi `transactions` (status=PENDING) + reserve balance (balance -= amount, nhưng chưa commit).
  4. Orchestrator gọi Payment Gateway: charge external payment. Nếu fail → compensation: Wallet Service cancel transaction (balance += amount).
  5. Nếu success → Wallet Service commit transaction (status=COMPLETED), publish `TransactionCompleted` event.
  6. Notification Service consume event, gửi push "Thanh toán thành công".

- **Hoàn tiền (refund)**:
  - Client gửi `POST /refunds` với `transaction_id` + `Idempotency-Key`.
  - Orchestrator gọi Payment Gateway: refund external payment.
  - Nếu success → Wallet Service: credit(wallet_id, amount), ghi `transactions` (type=REFUND, status=COMPLETED).
  - Publish `RefundCompleted` event.

- **Audit**:
  - Mọi transaction ghi vào `transactions` table với đầy đủ metadata (who, when, how much, idempotency_key).
  - Event Bus lưu mọi event trong Kafka (retention 7 ngày) → có thể replay để audit.
  - Dashboard cho admin: query `transactions` theo user_id, time range, status.

- **Consistency**:
  - **Strong consistency** trong Wallet Service: dùng optimistic locking hoặc `SELECT FOR UPDATE` để tránh race condition (2 transaction cùng debit 1 wallet).
  - **Eventual consistency** giữa Wallet Service và Notification Service: chấp nhận push notification trễ vài giây.

- **Scale 5k TPS**:
  - Wallet Service: partition theo `wallet_id` (mỗi wallet chỉ xử lý trên 1 shard) → tránh distributed transaction.
  - Kafka: 50 partitions cho `transactions` topic, 10 consumer instances.
  - DB: PostgreSQL với read replica cho audit queries, write master cho transaction.

- **Failure scenarios đã lên kế hoạch**:
  - **Payment Gateway timeout**: Circuit Breaker (5 fail → OPEN 2s), fallback: mark transaction PENDING, background job retry sau 30s.
  - **Wallet Service crash**: Orchestrator detect timeout → compensation: cancel transaction, trả lỗi cho user "thử lại sau".
  - **Duplicate payment**: idempotency key + UNIQUE constraint trên `transactions.idempotency_key` → DB reject duplicate.

**Thiết kế (b) — Migration monolith → services cho ngân hàng nội bộ theo Strangler Fig**

- **Bối cảnh**: hệ thống ngân hàng nội bộ (core banking, 15 năm tuổi), 500k dòng code, 50 bảng trong 1 DB Oracle, 200 developer, yêu cầu zero-downtime.

- **Chiến lược Strangler Fig**:
  1. **Phase 0 (tháng 1): Setup hạ tầng**
     - Deploy API Gateway (Kong/Envoy) trước monolith. Mọi request đi qua gateway → monolith.
     - Setup CI/CD pipeline cho service mới (Kubernetes, ArgoCD).
     - Setup observability (Prometheus, Grafana, Jaeger) cho cả monolith và service mới.
     - **Rollback plan**: gateway rule → 100% traffic về monolith.

  2. **Phase 1 (tháng 2-4): Tách "Customer Service"**
     - Chọn domain ít dependency nhất: Customer (quản lý thông tin khách hàng, KYC).
     - Tạo `customer-service` (Spring Boot), DB riêng (PostgreSQL).
     - Gateway rule: route `/api/customers/**` sang `customer-service`, còn lại về monolith.
     - Data migration: ETL `customers` table từ Oracle sang PostgreSQL. Dual-write: monolith ghi Oracle + publish event → customer-service consume, ghi PostgreSQL. Verify consistency daily.
     - **Rollback plan**: gateway rule → route `/api/customers/**` về monolith (monolith vẫn đọc Oracle).

  3. **Phase 2 (tháng 5-7): Tách "Account Service"**
     - Domain: Account (mở tài khoản, khóa tài khoản, cập nhật trạng thái).
     - Dependency: cần gọi Customer Service để verify customer exists → API contract (gRPC).
     - Gateway rule: route `/api/accounts/**` sang `account-service`.
     - Data migration: ETL `accounts` table. Dual-write: monolith ghi Oracle + event → account-service consume.
     - **Rollback plan**: gateway rule → route về monolith.

  4. **Phase 3 (tháng 8-10): Tách "Transaction Service"**
     - Domain: Transaction (ghi nhận giao dịch, truy vấn lịch sử).
     - Dependency: gọi Account Service để verify account exists.
     - Gateway rule: route `/api/transactions/**` sang `transaction-service`.
     - Data migration: ETL `transactions` table (lớn nhất — 100M rows). Chunk migration (10k rows/batch), verify checksum.
     - **Rollback plan**: gateway rule → route về monolith.

  5. **Phase 4 (tháng 11-12): Decommission monolith**
     - Verify mọi domain đã migrate, không còn request nào về monolith (monitor gateway logs).
     - Drop dual-write jobs.
     - Archive Oracle DB (keep 1 năm cho compliance).
     - Decommission monolith codebase.

- **Rollback plan chi tiết**:
  - **Mỗi phase**: gateway rule có thể revert trong 5 phút (Kong/Envoy hot-reload config).
  - **Data consistency**: dual-write đảm bảo DB mới luôn sync với DB cũ. Nếu service mới lỗi, revert gateway → monolith đọc DB cũ (vẫn đúng).
  - **Communication plan**: thông báo cho 200 developer trước mỗi phase, training session về service mới, channel Slack riêng cho incident.

- **Rủi ro đã lên kế hoạch**:
  - **Data divergence**: dual-write có thể fail (event lost) → background reconciliation job chạy hàng giờ, so sánh DB cũ và mới, alert nếu khác biệt.
  - **Performance regression**: service mới chậm hơn monolith (network overhead) → monitor P99 latency, nếu > 20% → rollback, optimize.
  - **Developer resistance**: training session, pair programming, "champion" per team.

- **Chỉ số đo lường sau mỗi phase**:
  - **P99 latency**: không tăng quá 20% so với monolith.
  - **Error rate**: < 0.1% (same as monolith).
  - **Deploy frequency**: tăng từ 1 lần/tháng (monolith) → 10 lần/ngày (service mới).
  - **Developer satisfaction**: survey sau mỗi phase.

---

### D. 1 bài tổng hợp — ADR (Architecture Decision Record)

**ADR-030: Kiến trúc Booking vé máy bay (200 req/s, 5 team)**

**Ngày**: 2026-12-22
**Trạng thái**: Accepted
**Người quyết định**: Architecture Team + 5 Team Leads

---

**Bối cảnh**:

Hệ thống booking vé máy bay hiện tại là monolith 800k dòng code, 1 DB Oracle 200 bảng. 5 team (Booking, Payment, Inventory, Reporting, Customer) cùng sửa → conflict liên miên, deploy 1 lần/tháng. Yêu cầu business:
- 200 req/s peak (holiday season)
- Đổi lịch bay hàng ngày (flexible rebooking)
- Báo cáo doanh thu real-time cho CFO
- Compliance: audit mọi transaction 7 năm

---

**Quyết định**:

1. **Boundaries (theo DDD bounded context)**:
   - **Booking Context**: đặt vé, đổi lịch, hủy vé. Sở hữu `bookings`, `flights`, `seats`.
   - **Payment Context**: thu tiền, hoàn tiền. Sở hữu `payments`, `refunds`.
   - **Inventory Context**: quản lý ghế, giá, availability. Sở hữu `inventory`, `pricing_rules`.
   - **Reporting Context**: báo cáo doanh thu, analytics. Sở hữu read model (denormalized).
   - **Customer Context**: thông tin khách hàng, loyalty. Sở hữu `customers`, `loyalty_points`.

2. **Pattern cho booking flow: Orchestration Saga**
   - **Chọn**: Orchestration Saga với `BookingOrchestrator` điều phối Booking → Inventory → Payment.
   - **Lý do**: 3 team cùng sở hữu luồng tiền → cần audit tập trung. Compensation phức tạp (release seat, refund). Cần trace toàn bộ flow cho debugging.
   - **Triển khai**: Temporal.io làm orchestrator (HA, durable execution). Transactional Outbox cho mỗi service đảm bảo event không mất.

3. **CQRS cho báo cáo**:
   - **Write model**: Booking/Inventory service ghi vào DB riêng (PostgreSQL).
   - **Read model**: Reporting service consume events từ Kafka, build denormalized view trong Elasticsearch (booking_summary, revenue_daily).
   - **Consistency**: eventual consistency chấp nhận được (reporting trễ 5-10 giây OK cho CFO dashboard). Booking flow cần strong consistency (không double-booking).

4. **Vì sao không 2PC**:
   - 2PC blocking → network partition (chuyện bình thường ở scale 200 req/s) làm hệ thống treo.
   - Coordinator là SPOF → không acceptable cho hệ thống ngân hàng/booking.
   - 5 team, 5 service → 2PC quá phức tạp, latency cao (2 round-trips tối thiểu).

5. **Contract strategy**:
   - **Internal (service-to-service)**: gRPC + protobuf (nhanh, type-safe, bidirectional streaming cho real-time updates).
   - **External (mobile app, partner API)**: REST + OpenAPI (dễ tích hợp, cacheable, hệ sinh thái lớn).
   - **Event schema**: Avro schema registry (Confluent) cho Kafka events → backward compatible, versioned.

6. **Migration approach: Strangler Fig** (9 tháng)
   - **Giai đoạn 1 (tháng 1-3)**: tách Customer Service (ít dependency nhất). Gateway route `/api/customers/**` sang service mới.
   - **Giai đoạn 2 (tháng 4-6)**: tách Inventory Service. Gateway route `/api/inventory/**` sang service mới.
   - **Giai đoạn 3 (tháng 7-9)**: tách Booking + Payment Service. Gateway route `/api/bookings/**`, `/api/payments/**` sang service mới.
   - **Rollback plan**: mỗi giai đoạn, gateway rule revert trong 5 phút. Dual-write đảm bảo data sync.

---

**Patterns đã từ chối**:

- **Choreography Saga**: quá khó trace khi 3 team cùng thay đổi flow. Orchestration dễ audit hơn.
- **Shared Database**: 5 team cùng sửa 1 DB = conflict liên mien. Database-per-service bắt buộc.
- **Big Bang migration**: ngân hàng không chấp nhận downtime. Strangler Fig an toàn hơn.
- **Event Sourcing cho mọi service**: chỉ dùng cho Booking Service (cần audit trail chi tiết). Các service khác dùng CRUD đơn giản hơn.

---

**Rủi ro**:

1. **Orchestrator SPOF**: Temporal.io cluster phải HA (3 node, cross-AZ). Test chaos engineering hàng tháng.
2. **Eventual consistency trong reporting**: CFO có thể thấy số liệu trễ 10 giây → communication plan: giải thích rõ "real-time" nghĩa là gì.
3. **Data migration**: 100M bookings table → chunk migration, verify checksum. Nếu fail → rollback, retry.
4. **Developer learning curve**: 200 developer phải học gRPC, Kafka, Temporal → training session 2 tuần, pair programming.

---

**Chỉ số đo lường sau 3 tháng**:

- **P99 latency**: < 500ms cho booking flow (hiện tại monolith: 800ms).
- **Error rate**: < 0.1% (hiện tại: 0.5%).
- **Deploy frequency**: 10 lần/ngày per service (hiện tại: 1 lần/tháng).
- **Reporting lag**: < 10 giây (hiện tại: batch job hàng giờ).
- **Developer satisfaction**: survey > 4/5 (hiện tại: 2.5/5 vì conflict).

---

## 2. Đáp án chi tiết PART 10 — Hands-on Labs

### Lab 1: Saga Choreography cho Order Flow (Java 17, ~25 phút)

**Đáp án tham khảo** (dựa trên Code 1 trong PART 3):

```java
import java.util.*;
import java.util.function.Consumer;

public class SagaLab {
    static final class Event {
        final String eventId, orderId, type;
        final Map<String, Object> payload;
        Event(String eventId, String orderId, String type, Map<String, Object> payload) {
            this.eventId = eventId;
            this.orderId = orderId;
            this.type = type;
            this.payload = payload;
        }
    }

    static final class EventBus {
        private final Map<String, List<Consumer<Event>>> handlers = new HashMap<>();
        void subscribe(String type, Consumer<Event> h) {
            handlers.computeIfAbsent(type, k -> new ArrayList<>()).add(h);
        }
        void publish(Event e) {
            System.out.println("  [bus] publish " + e.type + " order=" + e.orderId);
            for (Consumer<Event> h : handlers.getOrDefault(e.type, List.of()))
                h.accept(e);
        }
    }

    static final class OrderService {
        private final EventBus bus;
        private final Map<String, List<String>> chains = new LinkedHashMap<>();

        OrderService(EventBus bus) {
            this.bus = bus;
            bus.subscribe("StockReserved", e -> chains.get(e.orderId).add("STOCK_RESERVED"));
            bus.subscribe("PaymentFailed", e -> chains.get(e.orderId).add("PAYMENT_FAILED"));
            bus.subscribe("PaymentSucceeded", e -> {
                chains.get(e.orderId).add("PAYMENT_SUCCEEDED");
                chains.get(e.orderId).add("COMPLETED");
            });
            bus.subscribe("StockReleased", e -> {
                chains.get(e.orderId).add("STOCK_RELEASED");
                chains.get(e.orderId).add("ORDER_CANCELLED");
            });
        }

        void placeOrder(String orderId, int qty, boolean paymentShouldFail) {
            String eventId = "evt-order-created-" + orderId;
            chains.put(orderId, new ArrayList<>(List.of("CREATED")));
            System.out.println("[orders] ORDER " + orderId + " created, qty=" + qty);
            bus.publish(new Event(eventId, orderId, "OrderCreated",
                    Map.of("qty", qty, "paymentShouldFail", paymentShouldFail)));
        }

        String chainOf(String orderId) {
            return String.join(" → ", chains.get(orderId));
        }
    }

    static final class InventoryService {
        private final EventBus bus;
        private final Map<String, Integer> stock = new HashMap<>();
        private final Set<String> seen = new HashSet<>();

        InventoryService(EventBus bus) {
            this.bus = bus;
            stock.put("SKU-1", 100);
            bus.subscribe("OrderCreated", this::onOrderCreated);
            bus.subscribe("PaymentFailed", this::onPaymentFailed);
        }

        private void onOrderCreated(Event e) {
            if (!seen.add(e.eventId)) {
                System.out.println("  [inventory] DUPLICATE event ignored: " + e.eventId);
                return;
            }
            int qty = (int) e.payload.get("qty");
            int current = stock.get("SKU-1");
            if (current >= qty) {
                stock.put("SKU-1", current - qty);
                System.out.println("  [inventory] Reserved " + qty + " for " + e.orderId);
                bus.publish(new Event("evt-stock-reserved-" + e.orderId, e.orderId, "StockReserved",
                        Map.of("qty", qty)));
            } else {
                bus.publish(new Event("evt-stock-failed-" + e.orderId, e.orderId, "StockReservationFailed",
                        Map.of("reason", "out_of_stock")));
            }
        }

        private void onPaymentFailed(Event e) {
            if (!seen.add(e.eventId)) return;
            int qty = (int) e.payload.getOrDefault("qty", 1);
            int current = stock.get("SKU-1");
            stock.put("SKU-1", current + qty);
            System.out.println("  [inventory] Released " + qty + " for " + e.orderId);
            bus.publish(new Event("evt-stock-released-" + e.orderId, e.orderId, "StockReleased",
                    Map.of("qty", qty)));
        }

        int stockOf(String sku) {
            return stock.get(sku);
        }
    }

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
                System.out.println("  [payment] CHARGE FAILED for " + e.orderId);
                int qty = (int) e.payload.getOrDefault("qty", 1);
                bus.publish(new Event("evt-payment-failed-" + e.orderId, e.orderId, "PaymentFailed",
                        Map.of("reason", "card_declined", "qty", qty)));
            } else {
                System.out.println("  [payment] CHARGE OK for " + e.orderId);
                bus.publish(new Event("evt-payment-ok-" + e.orderId, e.orderId, "PaymentSucceeded",
                        Map.of("amount", 299000)));
            }
        }
    }

    public static void main(String[] args) {
        EventBus bus = new EventBus();
        OrderService orders = new OrderService(bus);
        InventoryService inventory = new InventoryService(bus);
        PaymentService payment = new PaymentService(bus);

        // Test 1: Payment fail → compensation
        payment.failFor("ORDER-1001");
        orders.placeOrder("ORDER-1001", 2, true);

        // Test 2: Duplicate event → inventory ignore
        System.out.println("\n--- TEST DUPLICATE EVENT ---");
        orders.placeOrder("ORDER-1001", 2, true); // replay

        // Test 3: Success path
        System.out.println("\n--- ORDER-1002: thành công ---");
        orders.placeOrder("ORDER-1002", 1, false);

        // Verify
        System.out.println("\n=== RESULTS ===");
        String c1 = orders.chainOf("ORDER-1001");
        String c2 = orders.chainOf("ORDER-1002");
        System.out.println("ORDER-1001: " + c1);
        System.out.println("ORDER-1002: " + c2);
        System.out.println("Stock SKU-1: " + inventory.stockOf("SKU-1") + " (expected 99)");

        boolean ok1 = c1.equals("CREATED → STOCK_RESERVED → PAYMENT_FAILED → STOCK_RELEASED → ORDER_CANCELLED");
        boolean ok2 = c2.equals("CREATED → STOCK_RESERVED → PAYMENT_SUCCEEDED → COMPLETED");
        boolean ok3 = inventory.stockOf("SKU-1") == 99;

        System.out.println(ok1 && ok2 && ok3 ? "\n✅ ALL TESTS PASS" : "\n❌ TEST FAILED");
    }
}
```

**Rubric chấm (10 điểm)**:

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| **Functional** | 4đ | 3 test case pass (success path, payment-fail path, duplicate-event path) |
| **Idempotency** | 2đ | Dedup bằng `Set<String> seen` hoặc `Map<eventId, Boolean>`, duplicate event không reserve 2 lần |
| **Compensation** | 2đ | Payment fail → inventory release stock, order cancel. Chain trạng thái đúng |
| **Code quality** | 2đ | Code dễ đọc, tách trách nhiệm rõ ràng (mỗi service 1 class), log dễ trace |

**Thời gian ước tính**: 25 phút (đọc yêu cầu 5', code 15', test 5')

---

### Lab 2: Circuit Breaker cho Dependency bất ổn (TypeScript, ~20 phút)

**Đáp án tham khảo** (dựa trên Code 2 trong PART 3):

```typescript
type State = "CLOSED" | "OPEN" | "HALF_OPEN";

interface Breaker {
  call<T>(fn: () => Promise<T>): Promise<T>;
  state(): State;
  rejected(): number;
}

class CircuitBreaker implements Breaker {
  private state: State = "CLOSED";
  private failures = 0;
  private openedAt = 0;
  private rejectedCount = 0;

  constructor(
    private readonly failureThreshold: number = 5,
    private readonly resetTimeoutMs: number = 2000,
    private readonly name: string = "breaker"
  ) {}

  state(): State {
    return this.state;
  }

  rejected(): number {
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
    if (this.state === "OPEN") {
      if (Date.now() - this.openedAt >= this.resetTimeoutMs) {
        this.transition("HALF_OPEN");
      } else {
        this.rejectedCount++;
        throw new Error(`[${this.name}] OPEN → REJECT FAST`);
      }
    }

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
    }
  }

  private onFailure(): void {
    this.failures++;
    if (this.state === "HALF_OPEN") {
      this.transition("OPEN");
    } else if (this.failures >= this.failureThreshold) {
      this.transition("OPEN");
    }
  }
}

class MockInventoryApi {
  private failRate = 0;
  setFailRate(rate: number) { this.failRate = rate; }
  async getPrice(sku: string): Promise<number> {
    await new Promise(r => setTimeout(r, 50));
    if (Math.random() < this.failRate) {
      throw new Error(`inventory-api timeout for ${sku}`);
    }
    return 299000;
  }
}

async function main() {
  const api = new MockInventoryApi();
  const breaker = new CircuitBreaker(5, 2000, "inventory");

  console.log("=== PHASE 1: CLOSED - tích lũy failures ===");
  for (let i = 1; i <= 5; i++) {
    try {
      await breaker.call(() => api.getPrice("SKU-1"));
    } catch (err: any) {
      console.log(`  [main] call ${i} failed: ${err.message}`);
    }
  }
  console.log(`  [main] State after 5 fails: ${breaker.state()}`);

  console.log("\n=== PHASE 2: OPEN - reject fast ===");
  for (let i = 6; i <= 8; i++) {
    try {
      await breaker.call(() => api.getPrice("SKU-1"));
    } catch (err: any) {
      console.log(`  [main] call ${i} REJECTED: ${err.message}`);
    }
  }
  console.log(`  [main] Rejected count: ${breaker.rejected()}`);

  console.log("\n=== PHASE 3: HALF_OPEN - probe sau 2s ===");
  await new Promise(r => setTimeout(r, 2100));
  api.setFailRate(0);

  try {
    const price = await breaker.call(() => api.getPrice("SKU-1"));
    console.log(`  [main] Probe succeeded! price=${price}`);
    console.log(`  [main] Final state: ${breaker.state()}`);
  } catch (err: any) {
    console.log(`  [main] Probe failed: ${err.message}`);
  }
}

main().catch(console.error);
```

**Rubric chấm (10 điểm)**:

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| **Functional** | 4đ | State machine đúng (CLOSED → OPEN → HALF_OPEN → CLOSED), 5 fail → OPEN, reject fast khi OPEN |
| **Performance** | 2đ | Reject fast < 1ms (không đợi network timeout), metric `rejected_count` tăng đúng |
| **Code quality** | 2đ | Tách state machine logic rõ ràng, dễ test, dễ đọc |
| **Extension** | 2đ | So sánh với `opossum` npm package, nêu được điểm giống/khác |

**Thời gian ước tính**: 20 phút (đọc yêu cầu 3', code 12', test 5')

---

### Lab 3: Chọn pattern cho scenario (nhóm, ~15 phút, không cần code)

**Đáp án tham khảo** (design doc):

```markdown
# Design: Booking vé máy bay (200 req/s, 5 team)

## 1. Boundaries
- **Booking context**: đặt vé, đổi lịch, hủy vé. Sở hữu `bookings`, `flights`, `seats`.
- **Payment context**: thu tiền, hoàn tiền. Sở hữu `payments`, `refunds`.
- **Inventory context**: quản lý ghế, giá, availability. Sở hữu `inventory`, `pricing_rules`.
- **Reporting context**: báo cáo doanh thu, analytics. Sở hữu read model (denormalized).
- **Customer context**: thông tin khách hàng, loyalty. Sở hữu `customers`, `loyalty_points`.

## 2. Pattern cho booking flow
- **Chọn**: Orchestration Saga với `BookingOrchestrator` điều phối Booking → Inventory → Payment.
- **Từ chối**: Choreography vì 3 team cùng sở hữu luồng tiền → cần audit tập trung. 2PC vì blocking, SPOF.
- **Trade-off**: Orchestrator là SPOF → giảm thiểu bằng HA (Temporal.io cluster 3 node, cross-AZ).

## 3. CQRS cho báo cáo
- **Write model**: Booking/Inventory service ghi vào PostgreSQL.
- **Read model**: Reporting service consume Kafka events, build denormalized view trong Elasticsearch.
- **Consistency chấp nhận được**: eventual consistency (trễ 5-10 giây OK cho CFO dashboard).

## 4. Vì sao không 2PC
- Blocking: network partition làm hệ thống treo.
- Coordinator là SPOF → không acceptable cho hệ thống booking.
- 5 service → 2PC quá phức tạp, latency cao.

## 5. Contract strategy
- **Internal**: gRPC + protobuf (nhanh, type-safe).
- **External**: REST + OpenAPI (dễ tích hợp, cacheable).
- **Event schema**: Avro schema registry (Confluent) cho Kafka events.

## 6. Migration approach
- **Giai đoạn 1 (tháng 1-3)**: tách Customer Service. Gateway route `/api/customers/**` sang service mới.
- **Giai đoạn 2 (tháng 4-6)**: tách Inventory Service.
- **Giai đoạn 3 (tháng 7-9)**: tách Booking + Payment Service.
- **Rollback plan**: gateway rule revert trong 5 phút. Dual-write đảm bảo data sync.

## 7. Failure scenario đã lên kế hoạch
- **Double-booking**: optimistic locking (`version` column) trên `seats` table. 2 request cùng book 1 ghế → 1 request fail, retry.
- **Payment timeout**: Circuit Breaker (5 fail → OPEN 2s), fallback: mark booking PENDING, background job retry.
- **Data divergence**: dual-write fail → background reconciliation job chạy hàng giờ, so sánh DB cũ và mới.
```

**Rubric chấm (10 điểm)**:

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| **Boundaries đúng** | 2đ | Tách theo business capability (DDD bounded context), không theo technical layer |
| **Pattern chọn có căn cứ** | 3đ | Nêu được lý do chọn Orchestration Saga, từ chối 2PC/Choreography, kèm trade-off |
| **CQRS hợp lý** | 2đ | Giải thích được khi nào dùng CQRS (read/write khác nhau), consistency chấp nhận được |
| **Migration plan** | 2đ | Strangler Fig, rollback plan rõ ràng, dual-write |
| **Failure scenario** | 1đ | Ít nhất 1 failure scenario được lên kế hoạch (double-booking, payment timeout) |

**Thời gian ước tính**: 15 phút (đọc scenario 3', viết design doc 12')

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Thời gian | Ghi chú |
|---|---|---|
| **Lab 1: Saga Choreography (Java)** | 25 phút | Đọc yêu cầu 5', code 15', test 5' |
| **Lab 2: Circuit Breaker (TypeScript)** | 20 phút | Đọc yêu cầu 3', code 12', test 5' |
| **Lab 3: Design doc (nhóm)** | 15 phút | Đọc scenario 3', viết design doc 12' |
| **Tổng cộng** | 60 phút | Chưa kể discussion nhóm cho Lab 3 |

**Phân bổ thời gian cho toàn bài**:
- Đọc bài (PART 1-9): 40 phút
- Lab (PART 10): 60 phút
- Assessment (PART 12): 30 phút
- **Tổng**: 130 phút (2 giờ 10 phút)

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### PART 2 — Câu hỏi Socratic mở

**Câu 1: Bạn sẽ chia service theo tiêu chí gì?**
- **Theo business capability** (DDD bounded context), không theo technical layer (UI, business logic, data access).
- Lý do: technical layer → distributed monolith (sync chain, shared DB). Business capability → độc lập deploy, autonomy cao.

**Câu 2: Nếu 2 service cần cùng một transaction thì sao?**
- **Saga** (choreography hoặc orchestration) — chấp nhận eventual consistency + compensation.
- **2PC** chỉ khi strong consistency tuyệt đối required, số participants nhỏ, reliable network (hiếm gặp trong microservices).

**Câu 3: Khi nào nên dùng message thay vì HTTP?**
- **Fire-and-forget**: gửi email notification, log audit → không cần response ngay.
- **Cyclic dependency**: A cần B, B cần A → message queue decouple.
- **Audit requirement**: mọi event phải ghi lại → message broker lưu trữ.
- **Absorb traffic spike**: queue buffer request, consumer xử lý theo capacity.

### PART 8 — Failure Scenarios (tóm tắt)

| # | Sự cố | Pattern giải quyết |
|---|---|---|
| 1 | Cascade failure | Timeout + Circuit Breaker + Bulkhead |
| 2 | Retry storm | Jitter + Rate limit + Circuit Breaker HALF_OPEN |
| 3 | Saga compensation fail | DLQ + Manual reconciliation job |
| 4 | Duplicate event → double charge | Idempotency key + Inbox dedup |
| 5 | Dual-write mất dữ liệu | Transactional Outbox |
| 6 | Shared DB race | Database-per-service + versioned contracts |
| 7 | Network partition | Staleness read policy, user-facing "đang xử lý" state |
| 8 | Service-to-service không xác thực | mTLS/OAuth2 client credentials |

---

## 5. Liên kết nhanh đến các phần trong bài

- **Code 1 (Saga Demo)**: PART 3, dòng 294-527
- **Code 2 (Circuit Breaker)**: PART 3, dòng 567-718
- **Code 3 (Aggregator)**: PART 3, dòng 760-855
- **Bảng trade-off**: PART 9, dòng 1341-1401
- **Failure scenarios**: PART 8, dòng 1290-1305
- **Lab 1**: PART 10, dòng 1414-1486
- **Lab 2**: PART 10, dòng 1490-1532
- **Lab 3**: PART 10, dòng 1536-1591

---

**Nguồn tham khảo chính**:
- Chris Richardson, *Microservices Patterns*, microservices.io
- Sam Newman, *Building Microservices*, 2nd ed., O'Reilly 2019
- Martin Fowler, [CQRS](https://martinfowler.com/bliki/CQRS.html), [Event Sourcing](https://martinfowler.com/bliki/EventSourcing.html), [StranglerFigApplication](https://martinfowler.com/bliki/StranglerFigApplication.html)
- Michael T. Nygard, *Release It!*, 2nd ed.
- AWS Builders Library, [Timeouts, retries and backoff with jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
