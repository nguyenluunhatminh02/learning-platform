# Answer Key — Lesson 20: Message Queues — RabbitMQ, Kafka, SQS

> Nguồn: `lessons/stage-03/lesson_20.html` (Stage 3 · Lesson 20).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment, 11 câu), gợi ý/đáp án chi tiết + rubric cho 3 lab PART 10, ước lượng thời gian làm từng lab, và đáp án nhanh cho các câu tự kiểm trong bài (PART 13 Flashcards, Checklist PART 14, câu hỏi Socratic PART 2, câu tự kiểm chứng PART 4/5).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt 3 mô hình: exchange/binding, partition/offset, visibility timeout — mỗi khái niệm thuộc hệ nào và tại sao?**

- **Exchange/binding → RabbitMQ (broker routing model)**. Producer publish vào exchange (không đưa thẳng vào queue); exchange routing message vào queue(s) theo binding + routing key (topic/direct/fanout/headers). *Tại sao*: RabbitMQ mô hình hóa "bưu cục" — routing linh hoạt, fan-out theo pattern, producer không biết consumer.
- **Partition/offset → Kafka (distributed log model)**. Log chia thành các partition; mỗi partition là thứ tự append-only, consumer đọc theo **offset** và commit offset. *Tại sao*: Kafka mô hình hóa "hồ sơ sự kiện vĩnh viễn" — partition = đơn vị song song hóa + ordering scope, offset = vị trí đọc, cho phép replay, retention, nhiều consumer group đọc lại cùng dữ liệu.
- **Visibility timeout → SQS (managed queue model)**. Khi consumer `ReceiveMessage`, message bị "ẩn" trong khoảng `VisibilityTimeout` (vd 30s); xử lý xong thì `DeleteMessage`, hết hạn mà không delete → message quay lại queue. *Tại sao*: SQS là queue stateless không giữ kết nối consumer — visibility timeout là cơ chế duy nhất để ngăn message bị consumer khác nhận trùng, và cũng là **nguồn duplicate** kinh điển nếu xử lý > timeout mà không delete (hoặc delete thất bại).

**Câu 2 — Vì sao Kafka không có native "delayed message" còn SQS có `DelaySeconds`, RabbitMQ cần TTL queue / plugin delayed-exchange?**

- **Kafka**: log append-only theo offset — message phải được **ghi ngay tại offset đúng** để giữ thứ tự và cho phép consumer đọc từ bất kỳ offset nào. Cho phép "message đến muộn" nghĩa là phải trộn thứ tự ghi (vi phạm log bất biến) hoặc giữ message ở nơi khác ngoài partition. Không có natural place để "park" message chờ thời gian → không có native delay; cách làm: retry topic (producer ghi lại sau), scheduled side-store, hoặc Kafka Streams + timer.
- **SQS**: AWS quản lý hoàn toàn việc ghi — message đến nhưng chưa "visible" (invisible) là trạng thái queue bình thường (chính visibility timeout đã dùng cơ chế invisible này). `DelaySeconds` ≤ 15 phút (set per-message) hay delay ở cấp queue (≤ 14 ngày retention) chỉ là "trì hoãn thời điểm visible" — không ảnh hưởng gì tới ordering guarantee đã mất từ đầu ở Standard queue.
- **RabbitMQ**: message routing qua exchange rồi nằm trong queue — có thể "giữ" message bằng **TTL queue** (`x-message-ttl` + `x-dead-letter-exchange` quay lại exchange chính) hay **plugin delayed-exchange** (giữ message trong exchange theo thời gian rồi release). RabbitMQ chọn cách này vì model queue của nó cho phép message tồn tại "chưa được consume" một cách tự nhiên.
- **Gốc rễ**: Kafka coi log là nguồn sự thật (delay = vi phạm trật tự append); SQS/RabbitMQ coi queue là bucket tạm — "chưa tới tay consumer" là trạng thái bình thường nên delay dễ implement.

**Câu 3 — Exactly-once *delivery* không khả thi nhưng exactly-once *processing* khả thi — cơ chế cụ thể từng hệ thống?**

- **Delivery = môi trường phân phối** (network + crash có thể xảy ra giữa lúc gửi và lúc xác nhận): nếu ack bị mất (producer/crash hoặc timeout) thì message có thể bị gửi lại → trùng; nếu không gửi lại thì có thể mất. Không có giao thức nào phân biệt "mất ack" với "chưa nhận" trong môi trường fault → **exactly-once delivery bất khả thi**, mọi hệ thống đều rơi vào at-most-once hoặc at-least-once.
- **Processing = side-effect nghiệp vụ** (ghi DB, gọi API) — đạt được bằng **at-least-once + idempotent consumer**:
  - **RabbitMQ**: confirm (publisher) + ack (consumer) → at-least-once; idempotency bằng Redis key `idem:{messageId}` / unique constraint / inbox pattern (xem Lab 1).
  - **Kafka**: acks=all → không mất log; EOS transaction (KIP-98) cho consumer **commit offset cùng transaction với side-effect** (vd write tới Kafka output topic hoặc JDBC via EOS) → exactly-once trên mặt phẳng log. Nhưng với side-effect ngoài Kafka (HTTP, DB không hỗ trợ transaction) vẫn cần idempotency — vì consumer có thể crash giữa "ghi side-effect" và "commit offset" (PART 5 tự kiểm chứng).
  - **SQS**: at-least-once (visibility timeout + delete); dedup window 5 phút (FIFO, `MessageDeduplicationId`) chỉ chặn trùng trong cửa sổ ngắn — không thay thế idempotency cho processing.
- **Công thức**: exactly-once processing = at-least-once delivery + idempotent xử lý (dedup store / unique key / transactional outbox). Kafka EOS chỉ giúp phần log, không thay thế idempotency cho side-effect ngoài Kafka.

**Câu 4 — Publisher confirm (RabbitMQ) khác gì `acks=all` (Kafka) và ack của SQS?**

- **RabbitMQ publisher confirm**: cơ chế **producer ↔ broker** — broker xác nhận message đã được ghi an toàn (đã persist theo config) sau khi publish; producer chờ `waitForConfirms()` rồi mới coi là thành công. Xác nhận ở **cấp message/record**, per-channel. Không liên quan tới việc consumer xử lý xong.
- **Kafka `acks=all` (-1)**: producer chờ **tất cả replica trong ISR** (in-sync replicas) ghi message vào log trước khi coi là ack — kết hợp `min.insync.replicas` ở broker (vd =2) để chống mất khi failover. Xác nhận ở **cấp record**, phụ thuộc cấu hình replication. (acks=1: chỉ leader; acks=0: không chờ — at-most-once.)
- **SQS ack**: SQS không có "confirm" phía producer — message đã nhận là accepted ngay (đã ghi replicated, không per-message ack). "Ack" ở SQS là phía **consumer**: `DeleteMessage` sau khi xử lý xong; không delete sau `VisibilityTimeout` → message quay lại (at-least-once). FIFO dedup chặn trùng `MessageDeduplicationId` trong 5 phút.
- **Khác biệt then chốt**: RabbitMQ confirm & Kafka acks=all bảo vệ **trước khi message coi là "đã gửi"** (producer-side durability); SQS ack là **consumer-side deletion** định nghĩa processing completion. Cả 3 không có gì guarantee consumer xử lý đúng 1 lần.

**Câu 5 — Khi nào chọn FIFO SQS thay vì Kafka với key-based partitioning để giữ thứ tự?**

- **Chọn FIFO SQS khi**:
  - Đang ở AWS, team nhỏ, không muốn vận hành broker (zero-ops, pay-per-use).
  - Ordering chỉ cần theo **nhóm nhỏ** (per `MessageGroupId` — vd theo userId, orderId) — không cần thứ tự toàn cục.
  - Throughput vừa phải: FIFO 300 msg/s (single) / 3000 msg/s (batch) — high-throughput FIFO us-east-1 ~70k TPS nếu bật.
  - Không cần replay/retention dài (tối đa 14 ngày, không "reset offset"), không cần nhiều consumer group cùng đọc lại toàn bộ stream.
  - Tích hợp AWS-native (Lambda, SNS fan-out, EventBridge).
- **Chọn Kafka khi**: cần replay/retention dài (CDC, event sourcing, clickstream), nhiều consumer group cùng đọc, throughput hàng trăm nghìn msg/s, thứ tự theo partition qua key (`userId` → cùng partition), Kafka Streams/Connect/Schema Registry ecosystem.
- **Trade-off cốt lõi**: FIFO SQS = ordering scope hẹp (per group) + vận hành 0 + lock-in AWS; Kafka = ordering per-partition + replay + self-managed (hoặc MSK) nặng hơn. Đừng chọn Kafka chỉ vì cần order theo user — đó là over-engineering (PART 11: SQS cho startup, đừng tự dựng Kafka 6 node khi 100 msg/giây).

---

### Part B — 3 câu phân tích tình huống

**Câu 1 — Consumer xử lý 2s/message, queue nhận 100 msg/s → lag tích lũy. 4 nguyên nhân + cách chẩn đoán.**

Phân tích nền tảng: capacity consumer = 1/2s = 0.5 msg/s/consumer; cần ~200 consumers để cân bằng 100 msg/s. Lag xảy ra khi inflow > outflow hoặc consumer bị chặn. 4 nguyên nhân:

1. **Không đủ song song hóa (throughput thiếu)** — chỉ 1 consumer/partition hoặc 1 consumer đơn. Chẩn đoán: `kafka-consumer-groups.sh --describe` → `LAG` tăng đều theo thời gian, `CURRENT-OFFSET` tiến chậm; RabbitMQ: `rabbitmqctl list_queues messages_unacked`; SQS: CloudWatch `ApproximateNumberOfMessagesVisible` tăng đều. Fix: thêm consumer / partition (nếu hot-key cho phép) / scale payload xử lý.
2. **Consumer bị block bởi external dependency (poison slow / downstream chậm)** — payment gateway timeout 3s, DB lock, gọi API đồng bộ. Chẩn đoán: log duration xử lý mỗi message (p95 cao), thread pool hết (metrics pool active = max), distributed trace (OpenTelemetry correlationId) cho thấy span đang chờ ở dependency. RabbitMQ: `messages_unacked` cao trong khi throughput thấp = đang giữ message chờ. Fix: timeout + circuit breaker, tách side-effect sang bước async.
3. **Poison message / crash-retry loop** — 1 message lỗi làm consumer crash hoặc retry vô hạn, chiếm throughput. Chẩn đoán: log lỗi lặp lại cùng `messageId`, consumer restart liên tục (container restart count), cùng offset được đọc lại nhiều lần; DLQ không nhận (vì retry trong-process). Fix: giới hạn retry → DLQ (Lab 1), skip offset có kiểm soát (Lab 2 task 3).
4. **Rebalance / partition skew / hot key** — thêm consumer gây rebalance dừng xử lý vài giây–phút; hot key (một userId chiếm 50% traffic) làm 1 partition nóng trong khi partition khác rảnh. Chẩn đoán: log `Assigning partitions` định kỳ, `CONSUMER-IDLE` trong describe; lag chỉ tăng ở 1 partition (so sánh LAG giữa các partition); metric rebalance duration. Fix: tách hot key (salt + phụ thuộc business), tăng partition, giảm tần suất scale (sticky assignment), tăng `session.timeout`/`max.poll.interval` hợp lý.
- (Bonus 5: prefetch/`max.poll.records` sai — nhận quá nhiều message rồi xử lý chậm từng cái; chẩn đoán qua high unacked count.)

**Câu 2 — Thêm consumer thứ 2 → duplicate xử lý thanh toán. Root cause + thiết kế idempotency.**

**Root causes có thể:**
1. **At-least-once + mất offset/ack**: consumer 1 xử lý side-effect (charge) rồi crash trước khi commit offset → sau rebalance consumer 2 đọc lại → charge lần 2. Đây là failure mode kinh điển (crash giữa side-effect và commit).
2. **Rebalance trong lúc xử lý**: `max.poll.interval` hết hạn (xử lý 2s/message nhưng poll interval quá ngắn) → bị kicked khỏi group, message chưa commit bị phân phối lại cho consumer 2.
3. **Không có idempotency key** — mọi trùng lặp (retry, visibility timeout SQS, redelivery) đều thành duplicate thật.
4. **Dual-consumer không exclusive** (RabbitMQ: 2 consumer cùng queue không có ack đúng — nack requeue, hoặc ack sai channel) hoặc RabbitMQ prefetch + requeue sau lỗi.

**Thiết kế idempotency:**
- **Idempotency key** = `messageId` (UUID từ producer) mang theo mọi message; lưu ý `correlationId` cho tracing KHÔNG dùng làm dedup (1 correlation có nhiều message).
- **Store**: Redis `SET idem:{messageId} 1 EX 86400` — set **SAU khi xử lý thành công** (không set trước — nếu set trước, retry đúng sẽ bị coi là duplicate và ack bỏ qua, mất xử lý thật; xem comment trong Lab 1), hoặc DB **unique constraint** trên `payments(external_ref)` (nguồn sự thật mạnh hơn Redis), hoặc inbox pattern.
- **Đặt trước-processing check**: nếu key đã tồn tại → ack + bỏ qua (log "duplicate filtered").
- **Transaction boundary**: lý tưởng = charge + ghi idempotency record trong cùng transaction (DB), hoặc outbox. Với API bên thứ 3 (Stripe): dùng `idempotency-key` header của chính gateway.
- **Consumer side**: ack/commit offset **sau** side-effect thành công; retries có giới hạn → DLQ; test Jest chứng minh duplicate bị lọc (Lab 1 task 4).

**Câu 3 — Migration RabbitMQ → Kafka: 5 rủi ro + chiến lược giảm rủi ro.**

1. **Mất semantics routing (exchange/binding → topic trực tiếp)** — RabbitMQ có topic pattern, headers routing, fan-out per-queue; Kafka chỉ có key → partition + consumer group. *Giảm rủi ro*: mô phỏng lại routing bằng topic naming convention + header enrichment; nếu routing thực sự phức tạp (pattern matching nhiều chiều) → cân nhắc giữ RabbitMQ cho use-case đó, không migrate mù quáng.
2. **Thay đổi model tiêu thụ: queue-delete sau ack → log-retention/replay** — người tiêu dùng quen "message biến mất khi xử lý" sẽ shock với offset/retention; lag, replay, commit offset là khái niệm mới. *Giảm rủi ro*: training thật (PART 11: Kafka cần training partition/rebalance/EOS), chạy song song dual-consume giai đoạn đầu, tài liệu runbook lag/replay.
3. **Ordering scope đổi khác nhau** — RabbitMQ per-queue; Kafka per-partition (key mới quyết định). Nếu không set key đúng → thứ tự per-user sai. *Giảm rủi ro*: audit toàn bộ message → chọn key partition (userId/orderId), test thứ tự per-key (Lab 2), validate với dữ liệu lịch sử.
4. **Dual-write inconsistency / mất message trong chuyển tiếp** — ghi cả RabbitMQ + Kafka song song dễ lệch (1 bên fail), hay outbox không đúng. *Giảm rủi ro*: **transactional outbox** (ghi event cùng transaction với business row, CDC poller publish — PART 11), không dual-write trực tiếp; backfill từ CDC/log; dual-read để verify trước cutover.
5. **Schema/contract change khi nhiều team cùng tiêu thụ** — payload RabbitMQ thường JSON tự do; Kafka nhiều team dùng chung topic → breaking change làm sập consumer khác. *Giảm rủi ro*: **Schema Registry** với compatibility BACKWARD/FORWARD (PART 11), versioned payload, contract test; cutover theo từng consumer group (không big-bang), rollback plan bằng cách giữ RabbitMQ chạy song song 1 release cycle.
- (Bonus rủi ro: operational — Kafka cluster nặng hơn RabbitMQ cho team nhỏ; chi phí training/on-call. Giảm: dùng MSK/Confluent trong giai đoạn đầu thay vì self-managed.)

---

### Part C — 2 câu thiết kế hệ thống

**Câu 1 — Notification pipeline (email/SMS/push) 5M user/ngày trên AWS.**

**Sơ đồ đề xuất:**
```
Producer (app) → SNS (fan-out topic) → SQS queue riêng cho channel (email/sms/push)
                                        + SQS FIFO theo userId khi cần order per-user
SNS → Lambda/SQS consumers → provider APIs (SES/SES/SNS push/3rd party)
Mọi queue → DLQ (RedrivePolicy, maxReceiveCount=5) → alert + replier
```

- **Chọn SQS/SNS**: SNS làm fan-out 1 event → nhiều channel queue (PART 9: fan-out qua SNS → nhiều SQS). Mỗi channel 1 SQS Standard queue (throughput cao, không cần global order); nếu yêu cầu "không trùng thông báo và order per-user" → **SQS FIFO với `MessageGroupId=userId`, `MessageDeduplicationId=messageId`** (như Lab 3). Đơn giản hơn: Standard + idempotency ở worker.
- **Ordering theo user**: `MessageGroupId = userId` trên FIFO → per-user order; đa số notification không cần global order — chỉ cần per-user (đừng dùng Kafka cho việc này nếu đã AWS-native).
- **Idempotency**: `messageId`/dedup id + unique constraint trên bảng notifications đã gửi (hoặc Redis); SES/SMS provider idempotency key.
- **Rate limit**: SQS → Lambda với **reserved concurrency** + token bucket per provider (SES send rate, SMS provider TPS); dùng Lambda batch + partial batch failure; cho phép retry với backoff. Tránh hot user spam: per-user quota.
- **DLQ + monitoring**: `RedrivePolicy maxReceiveCount=5` → `notifications_dlq`; CloudWatch `ApproximateNumberOfMessagesVisible`, `ApproximateAgeOfOldestMessage`, DLQ depth > 0 → SNS alert/CloudWatch alarm; correlationId (userId + messageId) truyền qua message body cho tracing.
- **Estimated cost** (5M msg/ngày ≈ 150M msg/tháng):
  - SQS: ~$0.40/million (tier đầu, us-east-1) → 150M × $0.40/M ≈ **$60/tháng** (chỉ request; FIFO slightly higher).
  - SNS: ~$0.50/million → ~$75/tháng.
  - Lambda: 150M invokes (nếu 1 msg = 1 invoke) ≈ $300/tháng at 200ms — có thể batch để giảm; nếu batch 10 → ~$30–60.
  - SES email ~$0.10/1000 → tùy volume; SMS tùy provider (~$0.005–0.01/SMS).
  - **Tổng ước lượng control plane (SNS+SQS+Lambda)**: ~$150–450/tháng tùy batching — far cheaper so với self-host. So sánh PART 12 Lab 3: 10M msg/ngày ≈ $120/tháng SQS.

**Câu 2 — Event sourcing cho payment ledger với Kafka.**

- **Topic design**:
  - `payments.events` (append-only event stream), **key = accountId** (hoặc paymentId nếu order per-payment; account để order theo account) → partition theo account.
  - Retention: **vô hạn / rất dài** (`retention.ms = -1` hoặc tối đa theo compliance) — ledger là nguồn sự thật (PART 11: retention = legal requirement).
  - Partitions: theo throughput + parallelism (PART 11: sizing = f(throughput, consumer parallelism, hot-key)) — đừng 100 partitions cho 1 service nhỏ.
- **Schema registry**: Avro/Protobuf trên Schema Registry, compatibility **BACKWARD** (hoặc FULL) — mọi breaking change phải qua registry; contract test trong CI.
- **Snapshotting**: state projection (số dư account) tính bằng fold toàn bộ event → đắt khi lịch sử dài. Snapshot định kỳ (vd mỗi 10k events / mỗi ngày) lưu state + offset snapshot → replay chỉ từ snapshot gần nhất (Kafka Streams: `suppress`/store changelog; hoặc snapshot table ngoài Kafka). Giảm thời gian rebuild.
- **Exactly-once với transactional outbox**: ghi business transaction + event vào bảng `outbox` cùng transaction DB → CDC (Debezium) publish vào Kafka → không bao giờ có DB ghi mà MQ miss (hoặc ngược lại — PART 11). Consumer dùng **Kafka EOS transaction** khi side-effect là ghi Kafka (projected state topic), hoặc idempotent consumer + unique event_id khi ghi DB riêng.
- **Replay strategy**: consumer group mới / `reset-offsets --to-earliest` để rebuild projection; versioned consumers (event schema v1/v2 tolerant reader); snapshot + replay checkpoint để replay nhanh; replay được giám sát bằng lag metric.
- **PII masking**: không để PII thô trong event log (log bất biến, retention dài = rủi ro vĩnh viễn). Mask/tokenize ở producer (email → hash/token, card → PAN tokenization dạng `tok_xxx`); tách PII sang store riêng truy cập qua token; field-level encryption cho dữ liệu bắt buộc; truy cập log theo policy + audit. Comply với GDPR (quên được = xóa ở store phụ, log giữ hash).

---

### Part D — 1 bài tổng hợp (bảng chọn 3 use case)

**Use case 1 — Task queue cho image processing** → **RabbitMQ**.
- *Trade-off*: cần routing (upload → queue thumbnail/webp/ocr tùy loại file), latency thấp cho task, team nhỏ; task ngắn, không cần replay lịch sử. RabbitMQ routing + prefetch + retry-to-DLQ phù hợp. SQS cũng được nếu AWS-only và không cần routing phức tạp; Kafka overkill (không cần retention/replay cho task).
- *Anti-pattern RabbitMQ*: (1) retry vô hạn không DLQ → poison crash loop; (2) ack trước khi xử lý (hoặc không prefetch limit) → mất message / overload consumer. *(Chống*: ack sau xử lý, prefetch có giới hạn, DLQ + alert.)*
- *Anti-pattern Kafka nếu dùng*: giữ task trong log retention rồi coi như queue "xóa sau ack" — không commit offset đúng gây lặp; partition/task không theo key → 2 worker xử lý cùng task.
- *Anti-pattern SQS nếu dùng*: không set visibility timeout đúng → xử lý dài hơn timeout → duplicate xử lý; không DLQ → message quay vòng vô hạn.

**Use case 2 — Event stream cho clickstream** → **Kafka**.
- *Trade-off*: volume lớn, cần replay (rebuild sessionization, backfill analytics), nhiều consumer group (real-time dashboard + warehouse + ML), retention theo ngày/tuần. RabbitMQ purge sau ack = không replay; SQS 14 ngày nhưng không có nhiều consumer group đọc lại linh hoạt + không có Streams ecosystem.
- *Anti-pattern Kafka*: (1) key không hợp lý (random key) → hot partition / không thể sessionize per-user; (2) auto-commit offset (không commit sau xử lý) → mất event khi crash hoặc trùng khi rebalance — mất data cho analytics mà không hay.
- *Anti-pattern RabbitMQ nếu dùng*: fan-out thủ công mỗi consumer type bằng exchange → khó replay sau khi có consumer mới (dữ liệu cũ đã purge).
- *Anti-pattern SQS nếu dùng*: Standard queue cho analytics cần order → dữ liệu lệch; không có log để backfill khi có requirement mới.

**Use case 3 — Work queue cho email serverless (AWS, Lambda)** → **SQS**.
- *Trade-off*: team nhỏ, AWS-native, Lambda event source mapping tích hợp sẵn, pay-per-use, không vận hành broker. Email không cần order toàn cục (per-user order vừa bằng FIFO group nếu cần); DLQ native; scale Lambda theo queue depth.
- *Anti-pattern SQS*: (1) chạy Lambda với concurrency không giới hạn khi spam burst → crash SES rate limit, cần reserved concurrency + DLQ; (2) không bật `maxReceiveCount` → message lỗi quay vòng tốn tiền vô hạn (poison message).
- *Anti-pattern RabbitMQ nếu dùng*: self-managed cluster 3 node + SRE cho use-case 100 msg/giây — over-engineering (PART 11: đừng tự dựng Kafka/RabbitMQ khi SQS đủ).
- *Anti-pattern Kafka nếu dùng*: dựng cluster để làm job queue — mất đi model "queue xóa sau xử lý", phải tự quản retention/offset cho việc đơn giản; chi phí vận hành vô lý.

**Bảng chọn nhanh:**

| Use case | Chọn | Lý do trade-off chính | Anti-pattern hàng đầu |
|---|---|---|---|
| Task queue image processing | **RabbitMQ** | Routing + latency thấp + retry/DLQ tự nhiên | Retry vô hạn không DLQ; ack trước xử lý |
| Event stream clickstream | **Kafka** | Replay + retention + nhiều consumer group | Random key (hot partition); auto-commit |
| Work queue email serverless | **SQS** | Zero-ops, Lambda native, pay-per-use | Không DLQ/maxReceiveCount; concurrency không giới hạn |

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Order pipeline với RabbitMQ + DLQ (gần production)

**Ước lượng thời gian: 60–90 phút.**

**Gợi ý lời giải từng task:**

1. **Cấu hình exchange/queue/binding bằng code**: đúng như starter — `assertExchange("orders.topic", "topic")`, `assertExchange("orders.dlx", "direct")`, `assertQueue("orders.dlq")` + bind routing key `poison`, `assertQueue("orders.payment")` với `x-dead-letter-exchange: orders.dlx`, `x-dead-letter-routing-key: poison`, bind `orders.payment` ← `orders.topic` key `order.created`, `prefetch(10)`. Không click UI.
2. **Retry-to-DLQ 3 lần**: đếm bằng header **`x-attempts`** (không đếm trong memory — consumer có thể chết, mất counter). Flow: fail → nếu `x-attempts >= 3` → `nack(requeue=false)` → rơi DLX → `orders.dlq`; nếu chưa → `sendToQueue("orders.retry", ...)` với `x-attempts + 1`, retry queue TTL 2s quay về exchange `orders.topic` key `order.created` (exponential backoff extension: TTL tăng theo attempts qua nhiều retry queue).
3. **Idempotency Redis**: check `redis.get("idem:" + messageId)` → nếu có thì ack + log "duplicate filtered"; xử lý thành công **rồi mới** `redis.set("idem:" + messageId, "1", "EX", 86400)` (set trước sẽ nuốt retry đúng — comment trong starter giải thích điểm này).
4. **Jest test duplicate**: publish cùng `messageId` 2 lần → assert log "duplicate filtered" / chỉ 1 lần "paid", queue depth = 0.

**Expected behavior**: poison message sau 3 attempts nằm trong `orders.dlq`, log có `correlationId`; consumer không crash; happy path queue rỗng.

**Test cases**: happy path → paid; transient fail 1 lần → retry → lần 2 OK; thiếu `amount` → 3 attempts → DLQ; broker restart → message durable vẫn consume; duplicate messageId → xử lý 1 lần.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Topology code đúng (exchange/queue/DLX/bind/prefetch) (10) · Retry 3 lần bằng `x-attempts` → DLQ đúng (15) · Idempotency Redis filter duplicate đúng (set sau success) (15) · Jest xanh với 5 test cases (10) |
| **Performance** | 15 | `prefetch=10` + publisher confirms hoạt động; consumer không crash khi poison; DLQ depth = 0 ở happy path; extension: alert `rabbitmq_queue_messages` khi DLQ > 0 |
| **Code quality** | 35 | Attempts đếm bằng header không memory (10) · ack đúng chỗ (duplicate → ack, success → ack, poison → nack requeue=false, retry → ack sau re-publish) (15) · JSON schema có messageId + correlationId, durable queues, code có comment (10) |

**Extension (đáp án)**: quorum queue (`x-queue-type: quorum`); delayed retry 5s (TTL tăng dần); Prometheus alert DLQ depth > 0.

---

### Lab 2 — Kafka consumer group & ordering

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng task:**

1. **Durability config**: broker `server.properties` → `min.insync.replicas=2`, `default.replication.factor=3`; producer → `acks=-1` (đã có) + `enable.idempotence=true` (chống duplicate khi retry). **Cảnh báo**: thiếu 1 trong 2 (broker hay producer) không có tác dụng (hint của bài).
2. **Consumer thứ 2**: cùng `groupId: "lab2-group"` → log `Assigning partitions` (rebalance), partitions được chia đều; tổng vẫn 1000 message xử lý, không mất.
3. **Poison message**: trong `eachMessage`, bọc `JSON.parse` trong try/catch → log lỗi + **commit tiếp offset** (skip) thay vì throw → consumer không crash.
4. **Đo lag**: `kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group lab2-group` → cột `LAG` = 0 sau khi xử lý xong.
5. **Replay**: `kafka-consumer-groups.sh ... --reset-offsets --to-earliest --execute` → chạy lại consumer → đọc lại từ đầu, thứ tự per-user vẫn đúng.

**Kết quả mong đợi**: 10 users × 100 msg in `0..99` đúng thứ tự, không `ORDER VIOLATION`; rebalance không mất message; lag = 0.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Config acks=all + min.insync.replicas + idempotence đúng 2 phía (15) · Không ORDER VIOLATION, 10 user × 100 đúng 0..99 (15) · Rebalance với consumer thứ 2, tổng 1000 (10) · Poison skip + lag = 0 + replay chạy được (10) |
| **Performance** | 15 | Lag về 0 sau scale; rebalance duration hợp lý (không loop vô hạn); commit offset đúng (autoCommit=false, commit sau xử lý) |
| **Code quality** | 25 | Idempotent producer config (10) · try/catch poison, commit offset có chủ đích, không crash (10) · Script/README có thứ tự chạy, có log quan sát được (5) |

**Extension (đáp án)**: KRaft mode (bỏ ZooKeeper); log compaction cho `lab2-state` (giữ state mới nhất theo key — khác retention theo size/time).

---

### Lab 3 — SQS FIFO với LocalStack

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng task:**

1. **Tạo queue bằng AWS SDK / Terraform** (starter `queue.tf` có sẵn): `fifo_queue=true`, `content_based_deduplication=false` (dedup bằng `MessageDeduplicationId` tường minh), `redrive_policy` → `notif_dlq.fifo` với `maxReceiveCount=5`, visibility 30s, retention 4 ngày.
2. **Dedup**: publish 2 lần cùng `MessageDeduplicationId: "msg-001"` → `ReceiveMessage` chỉ trả **1 message** trong cửa sổ 5 phút.
3. **Visibility timeout**: nhận message → sleep 35s (> 30s) → **không Delete** → nhận lại → cùng `MessageId` quay lại (bằng chứng at-least-once + nguồn duplicate).
4. **Chi phí**: SQS ~$0.40/million request → 10M msg/ngày ≈ **$4/ngày ≈ $120/tháng**; so với self-host RabbitMQ 3 node ~3 × t3.medium ≈ $100/tháng **+ thời gian SRE** → SQS thắng với team nhỏ (chưa kể chi phí on-call ẩn).

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Queue tạo đúng attribute (FIFO, dedup off, redrive → DLQ 5) (15) · Dedup: 2 send cùng ID → 1 xử lý (15) · Visibility: không Delete → message tái xuất hiện cùng MessageId (10) · DLQ nhận sau đúng 5 lần fail (10) |
| **Performance** | 10 | Đọc/ghi LocalStack ổn định; tính toán chi phí đúng bậc $0.40/M → 10M/ngày ≈ $4/ngày |
| **Code quality** | 40 | Document 3 khác biệt Standard vs FIFO: **ordering** (Standard best-effort / FIFO per MessageGroupId), **dedup** (Standard không có / FIFO 5-min window), **throughput** (Standard hàng triệu / FIFO 300–3000 TPS, high-throughput 70k) (20) · Code dùng SDK đúng endpoint LocalStack + credentials test (10) · Ghi chú giới hạn: dedup window 5 phút ≠ idempotency processing (10) |

**Extension (đáp án)**: SQS + SNS fan-out; S3 event notification → SQS.

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — RabbitMQ + DLQ order pipeline | Gần production, TypeScript + Redis | **60–90 phút** | 15' docker compose + topology, 20' retry/DLQ bằng x-attempts, 15' idempotency Redis, 10–40' Jest 5 test cases + debug |
| **Lab 2** — Kafka consumer group & ordering | Trung cấp, cần broker config | **45–60 phút** | 15' acks/min.insync/idempotence 2 phía, 10' consumer thứ 2 + quan sát rebalance, 10' poison skip, 10' đo lag + replay |
| **Lab 3** — SQS FIFO LocalStack | Cơ bản–trung cấp, Terraform/SDK | **45–60 phút** | 15' tạo queue + redrive, 15' dedup + visibility test (sleep 35s), 10' DLQ 5 lần, 5–15' document Standard vs FIFO + chi phí |
| **Tổng 3 lab** | — | **2,5–3,5 giờ** | Làm tuần tự 2 buổi; Lab 1 nặng nhất (test Jest + debug topology) |

Ước lượng cho Part 12 (assessment): **35–45 phút** cho 11 câu (câu hiểu biết 10' + tình huống 12' + thiết kế 10–13' + tổng hợp 5–10').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q8)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | AMQP model gồm thành phần gì? | Producer → Exchange → Binding → Queue → Consumer (+ ack, prefetch, DLX). |
| **Q2** | Kafka partition dùng để làm gì? | Đơn vị song song hóa & ordering; nhiều partition = nhiều consumer song song, nhưng chỉ 1 consumer per partition trong group. |
| **Q3** | Visibility timeout trong SQS? | Khoảng thời gian message bị "ẩn" sau khi receive để xử lý; hết hạn mà không delete → message quay lại (nguồn duplicate). |
| **Q4** | DLQ là gì và khi nào dùng? | Dead Letter Queue chứa message không xử lý được sau N lần; dùng với poison message; alert ngay khi depth > 0. |
| **Q5** | Consumer rebalance là gì? | Kafka redistribute partitions khi thêm/rút consumer; có thể gây pause xử lý & duplicate nếu commit không đúng. |
| **Q6** | Quorum queue trong RabbitMQ? | Queue replicas bằng Raft (thay mirrored queue), chịu lỗi node, cần majority quorum sống; throughput thấp hơn classic. |
| **Q7** | Log compaction trong Kafka? | Giữ bản ghi mới nhất cho mỗi key (state topic), không xóa theo time — dùng cho CDC/snapshot; khác retention theo size/time. |
| **Q8** | 3 failure mode kinh điển của MQ? | Message loss (không durable/acks thấp), duplicate (at-least-once/rebalance), poison message (crash loop → DLQ). |

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **3 khác biệt cốt lõi routing / log / managed queue**: RabbitMQ = exchange→binding→queue (routing mạnh, purge sau ack, không replay); Kafka = append-only log (partition/offset, replay/retention, nhiều consumer group); SQS = managed queue (visibility timeout, pay-per-use, 14 ngày, zero-ops).
- ☑ **Chạy được 3 variant code (rabbit | kafka | sqs)**: đọc được expected output — paid/DLQ log (rabbit), `✓ user_x hoàn tất 0..99` không ORDER VIOLATION (kafka), dedup 1 message + visibility redelivery (sqs).
- ☑ **Thiết kế retry + DLQ + idempotency**: retry có giới hạn (x-attempts / maxReceiveCount) + phân loại lỗi → DLQ khi vĩnh viễn; idempotency key = messageId, set SAU khi xử lý thành công (Redis EX 86400 / unique constraint); ack/commit sau side-effect.
- ☑ **Chọn broker cho scenario với lập luận trade-off**: không "quen dùng cái nào" — nêu guarantee cần (ordering scope, replay, routing, ops skill, cost) rồi chọn theo bảng PART 9.
- ☑ **5 failure modes + metric phát hiện**: message loss (không thấy message mong đợi, publisher confirm fail), duplicate (duplicate rate, log idempotency hit), poison (DLQ depth, restart count), head-of-line/lag (consumer lag, queue depth, unacked), resource exhaustion (memory, connections, unacked cao) — metrics: lag, depth, unacked, duplicate rate, DLQ count.

### Câu hỏi Socratic mở bài (PART 2 — đối chiếu nhanh)

- **Tách `POST /orders` → 202 + xử lý hậu kỳ cần gì để không mất đơn?** → Message queue / event log làm kênh truyền (buffer + durability): ghi đơn + publish event, downstream consume. Redis LPUSH/BRPOP được nhưng thiếu ack/retry/DLQ/fan-out/backpressure; DB polling (`FOR UPDATE SKIP LOCKED`) được nhưng tốn polling, locking contention, không fan-out.
- **Vì sao industry vẫn 3 công nghệ queue không hợp nhất?** → Mỗi bài toán đòi hỏi guarantee khác nhau: routing phức tạp (RabbitMQ), replay/retention (Kafka), "không muốn quản broker" (SQS) — không có "tốt nhất", chỉ phù hợp.
- **Vì sao API đồng bộ 5 downstream sập hệ thống?** → 5000 rps × 5 × 300ms ≈ 7500 concurrent calls, traffic Black Friday ×20, thread pool cạn → cascade failure lan sang cả endpoint không liên quan. MQ giải quyết bằng buffering/absorb burst + decoupling.

### Câu tự kiểm chứng PART 4 / PART 5

- **Vì sao không dùng DB table làm queue?** → Được (đặc biệt **Transactional Outbox** — ghi event cùng transaction với business row rồi CDC publish), nhưng polling cost, locking contention, không fan-out tự nhiên, schema queue trộn vào domain DB. Dùng DB-as-queue khi volume thấp + đã có transactionality; không thay thế được MQ cho fan-out/backpressure cao.
- **"Exactly-once" marketing của Kafka nghĩa là gì?** → Exactly-once trên **mặt phẳng log** (record ghi 1 lần, offset commit 1 lần). Nếu consumer có side-effect (HTTP, ghi DB) thì **vẫn cần idempotency** — consumer có thể crash giữa "ghi side-effect" và "commit offset" → redelivery xử lý lại.

---

*Answer key tạo cho Lesson 20 — không sửa file HTML gốc.*
