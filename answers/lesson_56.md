# Answer Key – Lesson 56: Stream Processing – Kafka Streams KStream/KTable, Windowing & Flink

**Stage 05 | Infrastructure & DevOps | Lesson 56**  
**Ngày tạo:** 2026-12-22  
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment) + PART 10 (labs) + self-check trong bài

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu hỏi ngắn (5 câu)

#### Câu 1: Phân biệt KStream và KTable – mỗi loại trả lời câu hỏi gì? Cho ví dụ 1 use-case phù hợp cho từng loại.

**Đáp án:**

**KStream (append-only event log):**
- **Trả lời:** "Điều gì đã xảy ra?" — mỗi record là một sự kiện tại một thời điểm
- **Đặc điểm:** Không có khái niệm "giá trị hiện tại", mọi event đều được giữ lại
- **Use-case:** Audit log giao dịch — cần giữ toàn bộ lịch sử payment để compliance, không được xóa/sửa

**KTable (changelog/upsert):**
- **Trả lời:** "Giá trị hiện tại là gì?" — mỗi key giữ state mới nhất (upsert semantics)
- **Đặc điểm:** Tombstone (null value) = xóa key, chỉ quan tâm giá trị cuối cùng
- **Use-case:** Merchant balance — chỉ cần biết số dư hiện tại của merchant-1, không cần lịch sử từng giao dịch

**Bridge giữa 2 loại:**
- `KStream → KTable`: qua `aggregate()` — tổng hợp events thành state
- `KTable → KStream`: qua `toStream()` — emit mỗi lần state thay đổi (cho phép downstream window/join)

---

#### Câu 2: 4 loại window (tumbling, hopping, sliding, session) khác nhau thế nào? GMV theo phút nên dùng loại nào, tại sao?

**Đáp án:**

**4 loại window:**

| Loại | Đặc điểm | Use-case mẫu |
|------|----------|--------------|
| **Tumbling** | Cố định, không chồng lấp — [0-1m), [1-2m), [2-3m) | Tổng doanh thu theo phút/giờ |
| **Hopping** | Cố định, có chồng lấp — size 10m, advance 5m → trend smoothing | Trung bình trượt 5 phút, cập nhật mỗi 1 phút |
| **Sliding** | Trượt theo từng event — "trong 1 phút gần nhất" | Alert "3 giao dịch lớn trong 10s" |
| **Session** | Gap-based — gộp events cách nhau < gap | User session analysis (click-path) |

**GMV theo phút → Tumbling 1m:**
- **Lý do:** Không chồng lấp → tổng đúng theo kỳ báo cáo (phút, giờ, ngày)
- **Không dùng Hopping:** vì chồng lấp → cùng event được tính nhiều lần → sai tổng
- **Không dùng Sliding:** vì theo event, không theo kỳ cố định → khó aggregate theo phút
- **Không dùng Session:** vì theo hành vi user, không theo thời gian cố định

---

#### Câu 3: Event time và processing time chênh lệch 5 phút. Watermark là gì, nó quyết định gì về việc đóng window?

**Đáp án:**

**Event time vs Processing time:**
- **Event time:** thời điểm event xảy ra (trong payload) → đúng về nghiệp vụ
- **Processing time:** thời điểm processor xử lý → đơn giản nhưng clock skew + downtime = sai

**Watermark:**
- **Định nghĩa:** "Tôi tin rằng không còn event nào với event time < T nữa"
- **Cơ chế:** Cho phép close window — khi watermark vượt window end + grace → window đóng

**Ví dụ thực tế:**
- Event xảy ra lúc 10:00:05, nhưng đến processor lúc 10:05:05 (chênh 5 phút)
- Watermark = 10:00:00 (bounded out-of-orderness 5s) → "tin rằng không còn event nào trước 10:00:00"
- Window [10:00-10:01) đóng khi watermark > 10:01:00 + grace

**Quyết định của watermark:**
- **Đóng window:** khi watermark vượt window end + grace → emit aggregate
- **Late data:** event có event time < watermark hiện tại → xử lý bằng allow-lateness, side output, hoặc drop

---

#### Câu 4: "Exactly-once" trong Kafka Streams cần đồng thời 3 điều kiện nào? Thiếu từng cái sẽ ra sao?

**Đáp án:**

**3 điều kiện:**

1. **Idempotent write:**
   - Sink ghi cùng kết quả nhiều lần không đổi (UPSERT, dedup key)
   - **Thiếu:** replay → double-count (ví dụ: Spark batch không idempotent → doanh thu ảo)

2. **Transactional boundary:**
   - Producer commit transaction atomic với offset commit (Kafka EOS)
   - **Thiếu:** crash giữa chừng → offset đã commit nhưng output chưa → mất dữ liệu hoặc duplicate

3. **Deterministic processing:**
   - Cùng input → cùng output (không dùng Random, không dùng wall-clock trong logic)
   - **Thiếu:** replay → kết quả khác → inconsistent state

**Kafka Streams EOS v2:**
- `processing.guarantee=exactly_once_v2`
- = read_committed + transactional producer + offset trong transaction
- **Giới hạn:** chỉ hoạt động khi sink là Kafka (hoặc idempotent bên ngoài)

**"Effectively once":**
- Không phải exactly-once trong mạng (không thể)
- Mà là **hiệu ứng quan sát được chỉ xảy ra một lần**

---

#### Câu 5: Late data đến sau khi window đã close. Liệt kê 3 cách xử lý và trade-off của từng cách.

**Đáp án:**

**3 cách xử lý late data:**

| Policy | Khi nào dùng | Trade-off |
|--------|--------------|-----------|
| **Drop (grace=0)** | Metrics/log không quan trọng trễ | Đơn giản, mất dữ liệu — "silent data loss" |
| **Allow-lateness (grace=N)** | Dashboard cần "gần đúng" | State giữ lâu hơn, emit update — tốn RAM/disk |
| **Side output + reprocess** | Nghiệp vụ yêu cầu đúng 100% | Đúng, nhưng cần pipeline riêng — phức tạp |

**Giải thích chi tiết:**

1. **Drop (grace=0):**
   - Event trễ → bị loại, không update window
   - **Ưu:** đơn giản, state nhỏ
   - **Nhược:** mất dữ liệu — nếu late data quan trọng (financial reporting) → sai số liệu
   - **Ví dụ:** clickstream analytics cho A/B test — trễ vài giây không ảnh hưởng

2. **Allow-lateness (grace=N):**
   - Window vẫn mở thêm N giây sau khi đóng → nhận late data, emit update
   - **Ưu:** "gần đúng" — dashboard hiển thị số liệu cập nhật
   - **Nhược:** state giữ lâu hơn (tốn RAM/disk), emit nhiều lần → downstream phải handle update
   - **Ví dụ:** GMV dashboard — chấp nhận sai lệch nhỏ trong 30s

3. **Side output + reprocess:**
   - Late data → side output (topic riêng) → pipeline riêng xử lý
   - **Ưu:** đúng 100% — không mất dữ liệu
   - **Nhược:** phức tạp — cần 2 pipeline, join kết quả
   - **Ví dụ:** financial reporting — mọi giao dịch phải được tính đúng

**Bonus: Corrected stream (KTable versioned):**
- Dùng cho financial reporting — giữ lịch sử version của state
- **Ưu:** đúng nhất
- **Nhược:** phức tạp nhất

---

### B. Câu hỏi tình huống (3 câu)

#### Câu 6: Pipeline của bạn đang emit sai (double-count) sau mỗi lần deploy. Bạn chẩn đoán từng bước: kiểm tra config nào, metric nào, và fix gì?

**Đáp án:**

**Bước 1: Kiểm tra config:**
```yaml
processing.guarantee=exactly_once_v2  # có bật không?
commit.interval.ms=300                 # quá cao? (mặc định 30s)
```
- **Nếu không có EOS:** → double-count khi replay
- **Fix:** bật `exactly_once_v2` (Kafka 2.5+)

**Bước 2: Kiểm tra sink:**
- Sink có idempotent không? (Elasticsearch UPSERT, PostgreSQL ON CONFLICT)
- **Nếu không:** EOS không cứu được — sink ghi nhiều lần → duplicate
- **Fix:** dùng UPSERT theo window key, hoặc dedup bằng unique constraint

**Bước 3: Kiểm tra metric:**
- **Consumer lag:** `kafka.consumer.group.lag` → nếu tăng → đang reprocess
- **Processing rate:** records/s per task → nếu drop → có bottleneck
- **Checkpoint failure rate** (Flink): nếu > 0 → sắp mất EOS

**Bước 4: Kiểm tra state restore:**
- App restart → restore từ changelog → nếu state corrupt → sai kết quả
- **Fix:** dùng standby replicas (`num.standby.replicas=2`) → replica restore trước

**Bước 5: Debug bằng TopologyTestDriver:**
- Test với same events 2 lần → verify output không đổi
- Nếu đổi → topology không idempotent → fix logic

**Root cause phổ biến:**
- Không bật EOS + sink không idempotent → replay = double-count
- State restore corrupt → sai aggregate → fix bằng restore từ backup

---

#### Câu 7: Consumer lag phình từ 0 lên 5M trong 5 phút sau khi thêm 1 partition vào topic nguồn. Phân tích root cause (gợi ý: stream task, state, parallelism) và cách khắc phục không downtime.

**Đáp án:**

**Root cause analysis:**

**1. Stream task không tự động rebalance:**
- Kafka Streams: mỗi partition = 1 stream task
- Thêm partition → cần restart app để tạo task mới
- **Nếu không restart:** task cũ vẫn chạy → partition mới không có consumer → lag phình

**2. State restore quá lâu:**
- Task mới cần restore state từ changelog → nếu state 50GB → mất 30 phút
- Trong khi đó, partition mới vẫn produce → lag tăng nhanh

**3. Parallelism không đủ:**
- `num.stream.threads=4` → mỗi thread chạy nhiều tasks
- Nếu thêm partition nhưng không tăng threads → thread quá tải → lag

**Cách khắc phục không downtime:**

**Option 1: Rolling restart (preferred):**
```bash
# Restart từng instance một, không downtime
kubectl rollout restart deployment/kafka-streams-app
```
- Instance 1 restart → tạo task mới cho partition mới → lag giảm
- Instance 2 restart → tương tự
- **Ưu:** không downtime, state restore từ changelog (nhanh nếu có standby)

**Option 2: Dùng standby replicas:**
```yaml
num.standby.replicas=2  # giữ 2 replica của state store
```
- Khi task mới cần restore → lấy từ standby (đã có state) → nhanh hơn
- **Ưu:** reduce restore time từ 30 phút → 2 phút

**Option 3: Tăng threads tạm thời:**
```yaml
num.stream.threads=8  # tăng từ 4 → 8
```
- Restart app → nhiều threads hơn → xử lý nhanh hơn
- **Nhược:** tốn CPU tạm thời

**Monitor:**
- `kafka.consumer.group.lag` → phải giảm trong 60s sau restart
- `restore-rate` → measure trong runbook

---

#### Câu 8: Team bạn cần alert fraud "3 giao dịch bất thường trong 30 giây". Bạn chọn window type nào, cấu hình grace/lateness ra sao, và xử lý thế nào khi attacker cố tình gửi event với timestamp giả?

**Đáp án:**

**Chọn window type:**

**Sliding window 30s:**
- **Lý do:** "3 giao dịch trong 30 giây" → cần check tại mọi thời điểm, không theo kỳ cố định
- **Không dùng Tumbling:** vì 30s cố định → nếu 2 giao dịch ở cuối window 1, 1 giao dịch ở đầu window 2 → không detect
- **Không dùng Session:** vì theo gap hành vi, không theo thời gian cố định

**Cấu hình grace/lateness:**

```java
// Kafka Streams
SlidingWindows.ofTimeDifferenceAndGrace(
    Duration.ofSeconds(30),    // window size
    Duration.ofSeconds(5)      // grace = 5s
)

// Flink
.allowedLateness(Time.seconds(5))
.sideOutputLateData(new OutputTag<String>("late-fraud") {})
```

- **Grace = 5s:** cho phép event trễ 5s vẫn được tính (clock skew nhỏ)
- **Late data policy:** side output → log + alert (không drop silently)

**Xử lý timestamp giả:**

**Vấn đề:**
- Attacker gửi event với `eventTime = now + 1h` → window không đóng → alert không emit
- Hoặc `eventTime = now - 1h` → event quá trễ → bị drop

**Giải pháp:**

1. **Enforce NTP trên producer:**
   - Producer phải sync clock với NTP server
   - Reject event có timestamp quá xa hiện tại (> 1h)

2. **Watermark bounded out-of-orderness:**
   ```java
   WatermarkStrategy.<Event>forBoundedOutOfOrderness(Duration.ofSeconds(5))
   ```
   - Watermark = max(eventTime) - 5s → không tin timestamp quá xa

3. **Validate timestamp ở source:**
   ```java
   if (Math.abs(event.getEventTime() - System.currentTimeMillis()) > 3600_000) {
       throw new InvalidEventException("Timestamp quá xa hiện tại");
   }
   ```

4. **Monitor clock skew:**
   - Metric: `event_time_vs_processing_time_diff`
   - Alert nếu diff > 10s → có vấn đề clock

**Kết luận:**
- Sliding window 30s + grace 5s + side output late data
- Validate timestamp ở source + enforce NTP + monitor clock skew

---

### C. Câu hỏi phân tích (2 câu)

#### Câu 9: Phân tích: tại sao "Kafka Streams exactly_once_v2" vẫn có thể double-count nếu sink là Elasticsearch (không support transaction)? Đề xuất 2 giải pháp và giải thích tại sao mỗi cái hoạt động.

**Đáp án:**

**Tại sao double-count:**

**Kafka Streams EOS v2:**
- = read_committed + transactional producer + offset trong transaction
- **Giới hạn:** chỉ hoạt động khi sink là Kafka (hoặc idempotent bên ngoài)

**Elasticsearch không support transaction:**
- ES ghi dữ liệu theo document → không có atomic commit
- Nếu crash sau khi ES ghi nhưng trước khi Kafka commit offset → replay → ES ghi lại → double

**Ví dụ:**
```
1. Kafka Streams đọc event A
2. Ghi vào ES (document A)
3. Crash trước khi commit offset
4. Restart → đọc lại event A → ghi lại vào ES
5. ES có 2 document A → double-count
```

**2 giải pháp:**

**Giải pháp 1: Idempotent sink (UPSERT)**
- ES hỗ trợ UPSERT theo document ID
- **Cách hoạt động:**
  ```java
  // Dùng window key làm document ID
  String docId = windowKey;  // ví dụ: "merchant-1-2026-01-01T10:00"
  esClient.index(docId, aggregateResult);  // UPSERT
  ```
- **Tại sao hoạt động:** cùng document ID → ES overwrite → không duplicate
- **Ưu:** đơn giản, không cần thay đổi architecture
- **Nhược:** cần đảm bảo document ID unique + deterministic

**Giải pháp 2: Two-phase commit (2PC) với custom sink**
- Implement 2PC cho ES sink
- **Cách hoạt động:**
  ```
  Phase 1: Prepare → ES ghi vào "staging" index
  Phase 2: Commit → ES move từ "staging" → "live" index
  Rollback: Xóa "staging" index
  ```
- **Tại sao hoạt động:** atomic commit — hoặc cả 2 phase thành công, hoặc rollback
- **Ưu:** đúng exactly-once semantics
- **Nhược:** phức tạp, cần custom sink implementation

**Giải pháp 3 (bonus): Write-ahead log (WAL) + dedup**
- Ghi WAL trước khi ghi ES
- **Cách hoạt động:**
  ```
  1. Ghi event ID vào WAL (Kafka topic riêng)
  2. Ghi vào ES
  3. Xóa event ID khỏi WAL
  ```
- **Khi restart:** check WAL → nếu event ID còn → chưa ghi xong → ghi lại
- **Tại sao hoạt động:** WAL = transaction log → biết được event nào đã ghi xong
- **Ưu:** không cần ES support transaction
- **Nhược:** tốn thêm 1 Kafka topic, phức tạp

**Kết luận:**
- EOS v2 chỉ guarantee Kafka-to-Kafka
- Sink không idempotent → cần UPSERT hoặc 2PC
- "Effectively once" = idempotent sink + deterministic processing

---

#### Câu 10: So sánh dài: công ty 200 microservices, mỗi service cần "doanh thu theo phút của riêng mình". Option A: mỗi service tự embed Kafka Streams; Option B: 1 Flink cluster centralized nhận toàn bộ topic. Phân tích trade-off (ops, failure domain, coupling, cost) và đề xuất kiến trúc.

**Đáp án:**

**Option A: Mỗi service embed Kafka Streams**

**Ưu:**
- **Ops cost = 0:** không thêm cluster mới, chỉ tăng JVM heap app đã có
- **Failure domain nhỏ:** 1 service crash → chỉ ảnh hưởng service đó
- **Decoupling:** mỗi service tự quản lý topology, state, deployment
- **Cost thấp:** ~$0 infra mới, chỉ tốn RAM/CPU của app

**Nhược:**
- **State duplication:** 200 service → 200 state store → tốn disk/RAM tổng cộng
- **Khó upgrade:** 200 topology khác nhau → khó enforce best practice
- **Monitor phức tạp:** 200 app → 200 sets of metrics → khó aggregate
- **Team skill:** mỗi team cần biết Kafka Streams → training cost

**Option B: 1 Flink cluster centralized**

**Ưu:**
- **Centralized ops:** 1 cluster → 1 team vận hành → dễ enforce best practice
- **State sharing:** Flink state backend (RocksDB/S3) → chia sẻ giữa jobs
- **Monitor đơn giản:** 1 Flink UI → thấy toàn bộ jobs
- **Scale tốt:** Flink designed cho large-scale stateful processing

**Nhược:**
- **Ops cost cao:** Flink cluster = 3 TaskManager × (4 core, 8GB) = 12 core, 24GB RAM ~ $800-1200/tháng
- **Failure domain lớn:** Flink cluster crash → toàn bộ 200 services ảnh hưởng
- **Coupling cao:** 200 services phụ thuộc 1 cluster → bottleneck, single point of failure
- **Deployment phức tạp:** cần Flink expertise → team platform phải mạnh

**Phân tích trade-off:**

| Tiêu chí | Option A (KS embedded) | Option B (Flink centralized) |
|----------|------------------------|------------------------------|
| **Ops cost** | $0 (embed) | $800-1200/tháng (cluster) |
| **Failure domain** | Nhỏ (1 service) | Lớn (toàn bộ) |
| **Coupling** | Thấp (decoupled) | Cao (centralized) |
| **Cost** | Thấp (chỉ RAM/CPU app) | Cao (cluster + team) |
| **Scale** | Tốt cho < 10 services | Tốt cho > 50 services |
| **Team skill** | Mỗi team cần KS | Team platform cần Flink |
| **State size** | < 5GB/service OK | > 10GB OK |

**Đề xuất kiến trúc:**

**Hybrid approach (recommended):**

**Tier 1: Kafka Streams cho simple use-cases (150 services)**
- Service đã là Kafka consumer → embed KS
- State < 5GB, topology đơn giản (filter → windowed agg → sink)
- **Ví dụ:** merchant dashboard, order tracking

**Tier 2: Flink cho complex use-cases (50 services)**
- State > 10GB, cần CEP (Complex Event Processing)
- Nhiều sinks (Kafka + ES + PostgreSQL)
- **Ví dụ:** fraud detection, real-time analytics platform

**Tier 3: Batch cho non-realtime (nếu SLA cho phép)**
- SLA > 15 phút → dùng batch (Spark/Hive)
- **Ví dụ:** daily report, monthly reconciliation

**Kiến trúc cụ thể:**

```
200 microservices
  ├─ 150 services: Kafka Streams embedded (simple topology)
  │   └─ state < 5GB, topology: filter → windowed agg → Kafka
  │
  ├─ 50 services: Flink centralized (complex topology)
  │   └─ state > 10GB, CEP, nhiều sinks
  │   └─ Flink cluster: 3 TaskManager × (8 core, 16GB)
  │
  └─ Monitor: Prometheus + Grafana
      └─ kafka.consumer.group.lag, end-to-end latency, checkpoint failure rate
```

**Kết luận:**
- **Không có "one-size-fits-all"** — chọn theo constraint (state size, team, latency SLA)
- **Rule of thumb:** service đã là Kafka consumer → KS; state lớn + CEP → Flink; SLA > 15' → batch

---

### D. Câu hỏi mở Staff (1 câu)

#### Câu 11: Bạn là Staff engineer. Product yêu cầu "realtime dashboard cập nhật <1s", nhưng data source là batch database export mỗi 15 phút. Thiết kế pipeline xử lý gap này — giải thích vì sao "stream processing" không phải câu trả lời đầu tiên, và kiến trúc bạn đề xuất gồm những gì (change data capture? incremental view maintenance? something else?).

**Đáp án:**

**Vì sao "stream processing" không phải câu trả lời đầu tiên:**

**Vấn đề cốt lõi:**
- Data source = batch export mỗi 15 phút → không có stream
- "Stream processing" giả định data đã là stream → nhưng ở đây data là batch
- **Nếu chỉ thêm Flink/Kafka Streams:** vẫn phải chờ 15 phút → không giải quyết được gap

**Câu hỏi đúng:**
- "Làm sao biến batch thành stream?" → Change Data Capture (CDC)
- "Làm sao cập nhật incremental thay vì full refresh?" → Incremental View Maintenance

**Kiến trúc đề xuất:**

**Option 1: Change Data Capture (CDC) — preferred**

**Cách hoạt động:**
```
Database (PostgreSQL/MySQL)
  ↓ CDC (Debezium)
Kafka topic (change stream)
  ↓ Kafka Streams / Flink
Realtime dashboard
```

**Chi tiết:**
- **Debezium:** đọc database WAL (Write-Ahead Log) → emit change events (INSERT/UPDATE/DELETE)
- **Kafka topic:** mỗi row = 1 message (key = primary key, value = row data)
- **Kafka Streams:** aggregate change events → update dashboard state
- **Dashboard:** query Kafka Streams state store → realtime

**Ưu:**
- **Realtime:** < 1s latency (WAL → Kafka → dashboard)
- **Incremental:** chỉ xử lý thay đổi, không full refresh
- **Không ảnh hưởng DB:** CDC đọc WAL, không query DB

**Nhược:**
- **Complexity:** cần setup Debezium + Kafka Connect
- **Schema evolution:** cần handle schema change (Avro + Schema Registry)
- **Ordering:** WAL không guarantee ordering → cần handle out-of-order

**Option 2: Incremental View Maintenance**

**Cách hoạt động:**
```
Database
  ↓ Incremental query (materialized view)
Cache (Redis)
  ↓
Dashboard
```

**Chi tiết:**
- **Materialized view:** DB giữ view đã tính toán sẵn
- **Incremental update:** khi data thay đổi → chỉ update phần ảnh hưởng
- **Cache:** Redis giữ kết quả → dashboard query cache

**Ưu:**
- **Đơn giản:** không cần Kafka/Stream processing
- **Fast:** cache hit → < 10ms

**Nhược:**
- **DB load:** incremental query vẫn tốn DB resource
- **Không realtime:** vẫn phải poll DB (mỗi 1s) → không < 1s
- **Complexity:** DB phải support materialized view (PostgreSQL OK, MySQL không)

**Option 3: Hybrid CDC + Batch backfill**

**Cách hoạt động:**
```
Database
  ├─ CDC (Debezium) → Kafka → Stream processing → Realtime dashboard
  └─ Batch export (mỗi 15') → Data warehouse → Reconciliation
```

**Chi tiết:**
- **CDC:** xử lý thay đổi realtime → dashboard
- **Batch:** export mỗi 15' → data warehouse → reconciliation (đảm bảo CDC không miss)
- **Dashboard:** query CDC state (realtime) + batch state (historical)

**Ưu:**
- **Realtime + Accurate:** CDC cho realtime, batch cho accuracy
- **Reconciliation:** batch verify CDC không miss event

**Nhược:**
- **Complexity cao:** 2 pipeline, cần join kết quả
- **Cost:** tốn cả CDC + batch infra

**Đề xuất cuối cùng:**

**Option 1 (CDC) — nếu team có Kafka expertise:**
- Debezium + Kafka + Kafka Streams
- Latency < 1s, incremental, không ảnh hưởng DB

**Option 3 (Hybrid) — nếu cần accuracy cao (financial reporting):**
- CDC cho realtime + batch cho reconciliation
- Phức tạp hơn nhưng đúng 100%

**Kết luận:**
- **"Stream processing" không phải câu trả lời đầu tiên** — vì data source là batch
- **Câu hỏi đúng:** "Làm sao biến batch thành stream?" → CDC
- **Kiến trúc:** Debezium + Kafka + Kafka Streams (hoặc Flink nếu state lớn)
- **Bonus:** batch backfill cho reconciliation nếu cần accuracy cao

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 56.1 — "Realtime Revenue Dashboard với Kafka Streams" (45–60 phút)

**Mục tiêu:** Xây topology KStream → windowed aggregate → KTable output, chứng minh đúng trên cả event trùng lặp và event trễ.

**Gợi ý đáp án:**

**Bước 1: Implement WindowedRevenueApp**

```java
public Topology buildTopology() {
    StreamsBuilder builder = new StreamsBuilder();
    
    KStream<String, Long> payments = builder.stream("payments");
    
    KTable<Windowed<String>, Long> revenuePerMinute = payments
        .groupBy((k, v) -> k)
        .windowedBy(TimeWindows.ofSizeWithNoGrace(Duration.ofMinutes(1)))
        .aggregate(
            () -> 0L,
            (k, v, agg) -> agg + v,
            Materialized.with(Serdes.String(), Serdes.Long())
        );
    
    revenuePerMinute.toStream()
        .map((wk, v) -> new KeyValue<>(wk.key(), v))
        .to("revenue-per-minute");
    
    return builder.build();
}
```

**Bước 2: Test với TopologyTestDriver**

```java
@Test
void shouldAggregatePerWindow() {
    Properties props = new Properties();
    props.put(StreamsConfig.APPLICATION_ID_CONFIG, "test");
    props.put(StreamsConfig.BOOTSTRAP_SERVERS_CONFIG, "dummy");
    
    TopologyTestDriver driver = new TopologyTestDriver(buildTopology(), props);
    
    TestInputTopic<String, Long> input = driver.createInputTopic(
        "payments", new StringSerializer(), new LongSerializer());
    TestOutputTopic<String, Long> output = driver.createOutputTopic(
        "revenue-per-minute", new StringDeserializer(), new LongDeserializer());
    
    // 3 events cùng merchant, cùng phút
    input.pipeInput("m1", 100_000L, Instant.parse("2026-01-01T10:00:01Z"));
    input.pipeInput("m1", 50_000L,  Instant.parse("2026-01-01T10:00:03Z"));
    input.pipeInput("m1", 200_000L, Instant.parse("2026-01-01T10:00:07Z"));
    
    // Event TRỄ 40s (trong grace) — vẫn phải update window
    input.pipeInput("m1", 30_000L,  Instant.parse("2026-01-01T10:00:09Z"));
    
    // Event QUÁ trễ (ngoài grace) — không được update window
    input.pipeInput("m1", 999_999L, Instant.parse("2026-01-01T09:59:00Z"));
    
    // Kiểm tra output
    // Window [10:00-10:01) = 100k + 50k + 200k + 30k = 380k
    // Event quá trễ bị drop (grace = 0)
    
    List<KeyValue<String, Long>> results = output.readKeyValuesToList();
    assertThat(results).hasSize(4);  // 4 updates cho window [10:00-10:01)
    assertThat(results.get(3).value).isEqualTo(380_000L);
}
```

**Bước 3: Test replay (không double-count)**

```java
@Test
void shouldNotDoubleCountOnReplay() {
    // Gửi cùng events 2 lần
    input.pipeInput("m1", 100_000L, Instant.parse("2026-01-01T10:00:01Z"));
    input.pipeInput("m1", 50_000L,  Instant.parse("2026-01-01T10:00:03Z"));
    
    // Replay
    input.pipeInput("m1", 100_000L, Instant.parse("2026-01-01T10:00:01Z"));
    input.pipeInput("m1", 50_000L,  Instant.parse("2026-01-01T10:00:03Z"));
    
    // Output cuối cùng vẫn = 150k (không double)
    // Vì EOS v2 + idempotent sink
}
```

**Acceptance criteria:**
- ✅ TopologyTestDriver test pass: window [10:00-10:01) = 380_000
- ✅ Replay cùng events → output không đổi
- ✅ Restart app → consumer lag < 1000 trong 60s
- ✅ README ghi rõ late event policy + grace

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 40% | Topology chạy đúng, windowed aggregate chính xác, late data xử lý đúng |
| **Performance** | 30% | Throughput > 10K events/s, consumer lag < 1000 sau restart |
| **Code quality** | 30% | Code sạch, có test, README rõ ràng, config production-ready |

**Điểm chi tiết:**
- **Functional (40%):**
  - 10%: Topology build đúng (KStream → groupBy → windowBy → aggregate)
  - 10%: TopologyTestDriver test pass
  - 10%: Late data xử lý đúng (grace = 0 → drop, grace > 0 → update)
  - 10%: Replay không double-count

- **Performance (30%):**
  - 10%: Throughput > 10K events/s
  - 10%: Consumer lag < 1000 sau restart
  - 10%: State restore < 2 phút

- **Code quality (30%):**
  - 10%: Code sạch, có comment, không hardcode
  - 10%: Có test (TopologyTestDriver)
  - 10%: README rõ ràng (late event policy, grace, cách chạy)

---

### Lab 56.2 — "Flink Job với Exactly-once + Late Data Handling" (45–60 phút)

**Mục tiêu:** Deploy Flink DataStream job, bật checkpointing, chứng minh crash recovery không double-count.

**Gợi ý đáp án:**

**Bước 1: Chạy Flink local**

```bash
docker run -d --name flink-jobmanager \
  -p 8081:8081 \
  -e JOB_MANAGER_RPC_ADDRESS=flink-jobmanager \
  flink:1.18.0 jobmanager

docker run -d --name flink-taskmanager \
  -e JOB_MANAGER_RPC_ADDRESS=flink-jobmanager \
  -e TASK_MANAGER_TOTAL_PROCESS_MEMORY=2g \
  flink:1.18.0 taskmanager
```

**Bước 2: Build & submit FlinkRevenueJob**

```java
public class FlinkRevenueJob {
    public static void main(String[] args) throws Exception {
        StreamExecutionEnvironment env =
            StreamExecutionEnvironment.getExecutionEnvironment();
        
        // Exactly-once: checkpoint mỗi 10s
        env.enableCheckpointing(10_000, CheckpointingMode.EXACTLY_ONCE);
        env.getCheckpointConfig().setCheckpointStorage("file:///tmp/flink-checkpoints");
        
        // Kafka source
        Properties kafkaProps = new Properties();
        kafkaProps.setProperty("bootstrap.servers", "localhost:9092");
        
        FlinkKafkaConsumer<String> consumer = new FlinkKafkaConsumer<>(
            "payments", new SimpleStringSchema(), kafkaProps);
        
        // Event time + watermark
        consumer.assignTimestampsAndWatermarks(
            WatermarkStrategy.<String>forBoundedOutOfOrderness(
                java.time.Duration.ofSeconds(5))
                .withTimestampAssigner((e, ts) -> parseEventTime(e)));
        
        DataStream<String> raw = env.addSource(consumer);
        
        // Windowed aggregation
        DataStream<String> revenuePerWindow = raw
            .keyBy(e -> merchantId(e))
            .window(TumblingEventTimeWindows.of(Time.minutes(1)))
            .allowedLateness(Time.minutes(2))
            .sideOutputLateData(new OutputTag<String>("late-payments") {})
            .aggregate(new RevenueAggregator());
        
        // Sink: Kafka transaction
        revenuePerWindow.addSink(
            new FlinkKafkaProducer<>("revenue-per-minute",
                new SimpleStringSchema(),
                FlinkKafkaProducer.Semantic.EXACTLY_ONCE));
        
        // Late data side output
        revenuePerWindow.getSideOutput(new OutputTag<String>("late-payments") {})
            .print("LATE");
        
        env.execute("flink-revenue-job");
    }
}
```

**Bước 3: Thí nghiệm crash recovery**

```bash
# 1. Produce 1000 events
for i in {1..1000}; do
  echo "merchant-1,$i,$(date +%s)000" | \
  kafka-console-producer --broker-list localhost:9092 --topic payments
done

# 2. Kill taskmanager
docker kill flink-taskmanager

# 3. Observe: Flink tự restart, restore từ checkpoint
# 4. Verify: output count == 1000 (không double)
```

**Bước 4: Thí nghiệm late data**

```bash
# 1. Configure allow-lateness = 2 phút, grace = 0
# 2. Gửi event với event time trễ 1 phút → side output LATE
echo "merchant-1,100,$(date -d '1 minute ago' +%s)000" | \
kafka-console-producer --broker-list localhost:9092 --topic payments

# 3. Gửi event trễ 5 phút → drop (ngoài allow-lateness)
echo "merchant-1,200,$(date -d '5 minutes ago' +%s)000" | \
kafka-console-producer --broker-list localhost:9092 --topic payments

# 4. Check log: side output có log, drop có metric
```

**Acceptance criteria:**
- ✅ Checkpoint visible trong Flink UI (http://localhost:8081) với mode Exactly Once
- ✅ Sau kill taskmanager: output count đúng (không double-count), job tự recover < 2 phút
- ✅ Late event trong allow-lateness → side output; ngoài → drop CÓ LOG/METRIC
- ✅ Runbook 1 trang: cách restore từ savepoint, cách upgrade job không mất state

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 40% | Flink job chạy đúng, checkpoint hoạt động, late data xử lý đúng |
| **Performance** | 30% | Crash recovery < 2 phút, checkpoint duration < 10s |
| **Code quality** | 30% | Code sạch, có runbook, config production-ready |

**Điểm chi tiết:**
- **Functional (40%):**
  - 10%: Flink job build đúng (source → keyBy → window → aggregate → sink)
  - 10%: Checkpoint hoạt động (visible trong Flink UI)
  - 10%: Crash recovery không double-count
  - 10%: Late data xử lý đúng (side output + drop có log)

- **Performance (30%):**
  - 10%: Crash recovery < 2 phút
  - 10%: Checkpoint duration < 10s
  - 10%: Throughput > 10K events/s

- **Code quality (30%):**
  - 10%: Code sạch, có comment
  - 10%: Có runbook (restore từ savepoint, upgrade job)
  - 10%: Config production-ready (checkpoint storage, state backend)

---

### Lab 56.3 (tùy chọn, bonus) — "KStream-KTable Join cho Enrichment" (30–45 phút)

**Mục tiêu:** Join payment stream với merchant dimension table.

**Gợi ý đáp án:**

```java
// KStream-KTable join
KTable<String, Merchant> merchants = builder.table("merchants");
KStream<String, PaymentEnriched> enriched = payments.join(
    merchants,
    (payment, merchant) -> new PaymentEnriched(payment, merchant));

// GlobalKTable cho dimension nhỏ
GlobalKTable<String, Merchant> globalMerchants =
    builder.globalTable("merchants");

KStream<String, PaymentEnriched> enriched2 = payments.join(
    globalMerchants,
    (payment, merchant) -> new PaymentEnriched(payment, merchant));
```

**Acceptance criteria:**
- ✅ KStream-KTable join enrich đúng (payment thiếu merchant → null/enrich fail policy rõ ràng)
- ✅ GlobalKTable replicate dimension < 100MB dùng đúng
- ✅ Benchmark: 100K events enrich throughput > 10K/s trên laptop

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Join đúng, handle null merchant, GlobalKTable dùng đúng |
| **Performance** | 30% | Throughput > 10K/s |
| **Code quality** | 20% | Code sạch, có benchmark |

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian:** 100–130 phút

**Phân bổ:**
- **PART 1-2 (Learning Objectives + Problem First):** 10 phút
- **PART 3 (Runnable Code First):** 20 phút
- **PART 4-5 (First Principles + Deep Technical):** 25 phút
- **PART 6-9 (Visual + Real-World + Failure + Trade-offs):** 20 phút
- **PART 10 (Labs):** 45–60 phút (chọn 2/3 labs)
- **PART 11-12 (Staff + Assessment):** 15 phút
- **PART 13-14 (Flashcards + Summary):** 10 phút

** Labs:**
- Lab 56.1: 45–60 phút
- Lab 56.2: 45–60 phút
- Lab 56.3 (bonus): 30–45 phút

**Recommendation:** Làm Lab 56.1 + 56.2 (90-120 phút), bỏ Lab 56.3 nếu không có thời gian.

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Không có câu tự kiểm tra riêng** — PART 12 (11 câu assessment) đã cover toàn bộ kiến thức cần thiết.

**Flashcards (PART 13):** 10 flashcards — dùng để ôn tập nhanh sau khi học xong.

**Completion Criteria (PART 14):**
- ✅ Chạy được Docker Compose Kafka + tạo topics
- ✅ Viết và test được topology Kafka Streams với TopologyTestDriver
- ✅ Phân biệt 4 loại window và chọn đúng cho 4 use-case
- ✅ Giải thích watermark + 3 chính sách late data
- ✅ Deploy được Flink job local với exactly-once checkpoint
- ✅ Trả lời đúng ≥8/11 câu assessment
- ✅ Nhớ ≥8/10 flashcards
- ✅ Chọn đúng công cụ (Kafka Streams vs Flink vs ksqlDB vs Spark) cho 1 scenario

---

**Kết thúc Answer Key – Lesson 56**