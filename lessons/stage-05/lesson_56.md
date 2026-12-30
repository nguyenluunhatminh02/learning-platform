# Lesson 56 — Stream Processing: Kafka Streams KStream/KTable, Windowing & Flink

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_55 (Secrets Management) | Bài sau: lesson_57 (SRE and Incident Management)**

> *"Stream processing không phải 'batch chạy nhanh hơn' — nó là distributed system với dữ liệu đang chạy qua."*

---

## PART 1 — Learning Objectives

**Tên bài:** *Stream Processing: Kafka Streams KStream/KTable, Windowing & Flink*
**Module:** Data Streaming (Stage 5 — Infrastructure & DevOps)
**Tech stack:** Java 17 · Kafka 3.x · Kafka Streams 3.x · Apache Flink 1.18+ · Docker Compose · Avro/Schema Registry
**Estimated time:** 100–130 phút

Khi xong bài này, bạn sẽ:

1. **Phân biệt** batch vs stream processing; KStream (append-only event log) vs KTable (changelog/state) — khi nào dùng cái nào.
2. **Viết** một Kafka Streams topology hoàn chỉnh: source → filter/map → groupByKey → windowed aggregate → toStream/toTable, chạy được locally bằng `TopologyTestDriver` hoặc Docker Compose.
3. **Giải thích** 4 loại window (tumbling, hopping, sliding, session) bằng diagram và lựa chọn đúng window cho một use-case (DAU, fraud detection, click-path).
4. **Phân biệt** event time vs processing time, watermark, late data — và chính sách xử lý late event (drop / allow-lateness / side output).
5. **Hiểu** exactly-once trong Kafka Streams (`processing.guarantee=exactly_once_v2`) và Flink (checkpointing + two-phase commit) — tại sao idempotent sink vẫn cần.
6. **Đánh giá** trade-off Kafka Streams vs Flink vs ksqlDB vs Spark Structured Streaming (bảng bắt buộc ở PART 9).
7. **Triển khai** được Flink DataStream job cơ bản: source (Kafka) → transform → windowed agg → sink, với Exactly-once checkpoint lên filesystem/S3.
8. **Tiêu chí hoàn thành:** qua 3 lab + trả lời đúng ≥8/11 câu assessment + nhớ ≥8/10 flashcards.

**Prerequisites:** bài 52 (Kubernetes Core), bài 53 (CI/CD), kiến thức Kafka cơ bản (topic/partition/offset/consumer group — nếu chưa có xem phụ lục), Java 17 streams/lambdas.

**Liên hệ bài trước/sau:**
- **Bài 54 (Terraform)** cho infra — nhưng *dữ liệu* chạy trên infra đó vẫn đang được xử lý batch hàng giờ. Bài này trả lời: "Làm sao xử lý dữ liệu trong <1s thay vì hàng giờ?"
- **Bài 55 (Secrets Management)** — Kafka ACL/SASL credentials, Schema Registry auth — secrets đã có nơi để cất.
- **Bài 57 (SRE)** — stream pipeline cũng cần SLI: consumer lag, end-to-end latency, checkpoint failure rate.

**Checklist objectives:**
- [ ] Phân biệt được KStream vs KTable với ví dụ code
- [ ] Viết được topology có windowed aggregation
- [ ] Chọn đúng loại window cho 4 use-case
- [ ] Giải thích watermark + late data policy
- [ ] Cấu hình exactly-once được trong Kafka Streams
- [ ] Chọn được Kafka Streams vs Flink cho scenario cụ thể

---

## PART 2 — Problem First (mở đầu bằng vấn đề)

### Kịch bản: "Doanh thu ảo lúc 3 giờ sáng"

Fintech **PayFast** có dashboard "Doanh thu theo phút" cho merchant. Pipeline hiện tại:

```
Kafka → Spark batch mỗi 15 phút → PostgreSQL → Dashboard
```

Đêm qua:
- Dashboard hiện thị **doanh thu = 1.2 tỷ đồng** trong 1 phút — nhưng thực tế chỉ ~8 triệu.
- Root cause: Spark job bị restart giữa chừng, **replay 12 phút event đã xử lý** — không có idempotency, transaction commit từng batch → double-count.
- Sáng nay merchant hotline khiếu nại "sao tổng tiền trên dashboard lệch thật?"
- Trong khi đó, Fraud team cần phát hiện giao dịch bất thường trong **<500ms** — pipeline 15 phút không thể đáp ứng.

**Ba câu hỏi mở (Socratic):**

1. **Vì sao "xử lý nhanh hơn" không đơn giản là "chạy batch mỗi giây"?** — Vấn đề không phải tần suất, mà là: exactly-once, state management, late data, backpressure.
2. **Nếu mỗi event là một transaction DB, làm sao 100K events/giây không sập database?** — Cần state store cục bộ (RocksDB) + periodic commit, không phải query DB mỗi event.
3. **Sự kiện đến trễ 5 phút (clock skew) thì tính vào cửa sổ nào?** — Cần watermark + chính sách late data — nếu không, số liệu sai âm thầm.

**Roadmap giải quyết:** Batch vs Stream (P4) → KStream/KTable (P5) → Windowing (P5) → Exactly-once (P5) → Flink (P5) → Trade-offs (P9) → Labs (P10).

---

## PART 3 — Runnable Code First (Code chạy được trước lý thuyết)

### 3.1 Setup local nhanh — Kafka + Schema Registry bằng Docker Compose

```bash
mkdir stream-lab && cd stream-lab

cat > docker-compose.yml <<'EOF'
services:
  kafka:
    image: confluentinc/cp-kafka:7.5.0
    environment:
      KAFKA_NODE_ID: 1
      KAFKA_PROCESS_ROLES: broker,controller
      KAFKA_CONTROLLER_QUORUM_VOTERS: 1@kafka:9093
      KAFKA_LISTENERS: PLAINTEXT://kafka:9092,CONTROLLER://kafka:9093
      KAFKA_ADVERTISED_LISTENERS: PLAINTEXT://localhost:9092
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: 1
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: 1
    ports: ["9092:9092"]
  schema-registry:
    image: confluentinc/cp-schema-registry:7.5.0
    depends_on: [kafka]
    environment:
      SCHEMA_REGISTRY_HOST_NAME: schema-registry
      SCHEMA_REGISTRY_KAFKASTORE_BOOTSTRAP_SERVERS: kafka:9092
    ports: ["8081:8081"]
EOF

docker compose up -d
docker compose ps   # kafka + schema-registry Running
```

**Cách chạy:**
1. Docker Desktop đã chạy (`docker version`)
2. Chạy khối lệnh trên
3. `docker compose ps` thấy 2 service Running

**Expected output:**
```
NAME                          SERVICE           STATUS    PORTS
stream-lab-kafka-1            kafka             running   0.0.0.0:9092->9092/tcp
stream-lab-schema-registry-1  schema-registry   running   0.0.0.0:8081->8081/tcp
```

### 3.2 Ví dụ 1 — Kafka Streams: KStream vs KTable (Java 17)

`pom.xml` (dependency chính):
```xml
<dependency>
    <groupId>org.apache.kafka</groupId>
    <artifactId>kafka-streams</artifactId>
    <version>3.7.0</version>
</dependency>
<dependency>
    <groupId>org.apache.kafka</groupId>
    <artifactId>kafka-clients</artifactId>
    <version>3.7.0</version>
</dependency>
```

```java
// PaymentEvent.java — record đơn giản
public record PaymentEvent(String orderId, String merchantId,
                           long amountCents, long eventTimeMs) {}
```

```java
// StreamVsTableApp.java
import org.apache.kafka.common.serialization.Serdes;
import org.apache.kafka.streams.*;
import org.apache.kafka.streams.kstream.*;
import java.util.Properties;

public class StreamVsTableApp {
    public static void main(String[] args) {
        Properties props = new Properties();
        props.put(StreamsConfig.APPLICATION_ID_CONFIG, "stream-vs-table");
        props.put(StreamsConfig.BOOTSTRAP_SERVERS_CONFIG, "localhost:9092");
        props.put(StreamsConfig.DEFAULT_KEY_SERDE_CLASS_CONFIG, Serdes.String().getClass());
        props.put(StreamsConfig.DEFAULT_VALUE_SERDE_CLASS_CONFIG, Serdes.Long().getClass());

        StreamsBuilder builder = new StreamsBuilder();

        // KStream: append-only log — MỌI event là 1 message, không thay thế
        KStream<String, Long> payments = builder.stream("payments");
        // → payments có thể có N message cùng key "merchant-1"

        // KTable: changelog — key chỉ giữ giá trị MỚI NHẤT (upsert semantics)
        KTable<String, Long> merchantBalances = builder.table("merchant-balances");
        // → merchantBalances["merchant-1"] = giá trị cuối cùng, không phải list

        // Bridge: KStream → KTable bằng aggregate
        KTable<String, Long> totals = payments
            .groupByKey()
            .aggregate(
                () -> 0L,
                (k, v, agg) -> agg + v,
                Materialized.<String, Long, KeyValueStore<Bytes, byte[]>>
                    as("totals-store")
                    .withKeySerde(Serdes.String())
                    .withValueSerde(Serdes.Long())
            );
        // totals là KTable: mỗi merchant 1 giá trị tổng LUÔN CẬP NHẬT

        // Bridge: KTable → KStream bằng toStream (emit mỗi update)
        KStream<String, Long> totalsStream = totals.toStream();
        // → mỗi lần balance thay đổi, emit 1 record mới (chứa cả tombstone nếu null)

        totalsStream.to("merchant-totals");

        KafkaStreams streams = new KafkaStreams(builder.build(), props);
        streams.start();
        Runtime.getRuntime().addShutdownHook(new Thread(streams::close));
    }
}
```

**Điều gì xảy ra:**
- `payments` (KStream) → 1000 giao dịch cùng merchant → 1000 records
- `totals` (KTable) → 1000 giao dịch → ~N update records (nhiều hơn nếu merchant khác nhau), mỗi key giữ tổng mới nhất
- `toStream()` → cho phép downstream window/join trên "sự thay đổi"

### 3.3 Ví dụ 2 — Windowed aggregation: Doanh thu theo cửa sổ 1 phút

```java
// WindowedRevenueApp.java (tiếp topology)
import org.apache.kafka.streams.kstream.*;
import java.time.Duration;

KStream<String, Long> payments = builder.stream("payments");

KTable<Windowed<String>, Long> revenuePerMinute = payments
    .groupBy((k, v) -> k)  // group theo merchantId
    .windowedBy(TimeWindows.ofSizeWithNoGrace(Duration.ofMinutes(1)))
    .aggregate(
        () -> 0L,
        (k, v, agg) -> agg + v,
        Materialized.with(Serdes.String(), Serdes.Long())
    );

// Mỗi phút emit 1 record: key = (merchantId, windowStart..windowEnd), value = tổng
revenuePerMinute.toStream()
    .map((wk, v) -> new KeyValue<>(wk.key(), wk.window().start() + " -> " + v))
    .to("revenue-per-minute");
```

**Cách chạy:**
1. `docker compose up -d` (đã có ở 3.1)
2. Tạo topic: `kafka-topics --create --topic payments --partitions 3 --replication-factor 1 --bootstrap-server localhost:9092`
3. Chạy `StreamVsTableApp` và `WindowedRevenueApp`
4. Produce test events, observe output topic

**Expected output (minh họa):**
```
# produce 3 events cho merchant-1 trong cùng phút:
merchant-1  window[10:00:00.000 → 10:01:00.000) = 150000
merchant-1  window[10:00:00.000 → 10:01:00.000) = 420000   # update
merchant-1  window[10:00:00.000 → 10:01:00.000) = 500000   # update
# phút sau:
merchant-1  window[10:01:00.000 → 10:02:00.000) = 80000
```

**Giải thích:**
- Window "lấp đầy" theo event time (hoặc processing time tùy cấu hình)
- Mỗi update trong window emit record mới (KTable semantics bên trong window)
- Grace period = 0 ở ví dụ này → event trễ sẽ bị drop (xem P5 về watermark)

### 3.4 Ví dụ 3 — Flink DataStream: Kafka source → windowed count → exactly-once sink

```java
// FlinkRevenueJob.java
import org.apache.flink.api.common.eventtime.*;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;
import org.apache.flink.streaming.connectors.kafka.FlinkKafkaConsumer;
import org.apache.flink.streaming.api.windowing.assigners.*;
import org.apache.flink.streaming.api.windowing.time.Time;
import org.apache.flink.api.common.serialization.SimpleStringSchema;
import org.apache.flink.api.common.functions.*;
import org.apache.flink.streaming.api.datastream.*;
import org.apache.flink.streaming.api.windowing.windows.TimeWindow;
import org.apache.flink.util.Collector;
import java.util.Properties;

public class FlinkRevenueJob {
    public static void main(String[] args) throws Exception {
        StreamExecutionEnvironment env =
            StreamExecutionEnvironment.getExecutionEnvironment();

        // Exactly-once: checkpoint mỗi 10s, backend filesystem
        env.enableCheckpointing(10_000, CheckpointingMode.EXACTLY_ONCE);
        env.getCheckpointConfig().setCheckpointStorage("file:///tmp/flink-checkpoints");

        Properties kafkaProps = new Properties();
        kafkaProps.setProperty("bootstrap.servers", "localhost:9092");
        kafkaProps.setProperty("group.id", "flink-revenue");

        FlinkKafkaConsumer<String> consumer = new FlinkKafkaConsumer<>(
            "payments", new SimpleStringSchema(), kafkaProps);

        // Event time từ timestamp của record Kafka
        consumer.assignTimestampsAndWatermarks(
            WatermarkStrategy.<String>forBoundedOutOfOrderness(
                java.time.Duration.ofSeconds(5))
                .withTimestampAssigner((e, ts) -> parseEventTime(e)));

        DataStream<String> raw = env.addSource(consumer);

        DataStream<String> revenuePerWindow = raw
            .keyBy(e -> merchantId(e))          // parallelism theo merchant
            .window(TumblingEventTimeWindows.of(Time.minutes(1)))
            .allowedLateness(Time.minutes(2))   // late data: xử lý thêm 2 phút
            .sideOutputLateData(new OutputTag<String>("late-payments") {})
            .aggregate(new RevenueAggregator());

        // Sink: Kafka transaction → Flink commit transaction khi checkpoint OK
        revenuePerWindow.addSink(
            new FlinkKafkaProducer<>("revenue-per-minute",
                new SimpleStringSchema(),
                FlinkKafkaProducer.Semantic.EXACTLY_ONCE));

        // Xử lý late data riêng (log/alert, KHÔNG bị lặng lẽ)
        revenuePerWindow.getSideOutput(new OutputTag<String>("late-payments") {})
            .print("LATE");

        env.execute("flink-revenue-job");
    }
}
```

**Điều gì xảy ra:**
- Kafka source đọc stream, gán event time + watermark (bounded out-of-orderness 5s)
- Tumbling window 1 phút, allowed lateness 2 phút
- Late event → side output (không trôi mất, không double-count)
- Checkpoint 10s → exactly-once đến Kafka sink (transactional producer)

---

## PART 4 — First Principles (Nguyên lý gốc)

### 4.1 Batch vs Stream — không phải "nhanh vs chậm"

| | Batch | Stream |
|---|---|---|
| **Trigger** | Schedule (cron, theo giờ) | Event / continuous |
| **Latency** | phút → giờ | ms → giây |
| **State** | Toàn bộ dataset mỗi run | Incremental, theo key |
| **Backfill** | Chạy lại từ đầu | Replay offset từ đầu (nếu có log) |
| **Failure** | Retry cả job | Replay từ checkpoint/offset |

**Nguyên lý gốc:** Stream = batch chạy liên tục với state incremental. Mọi stream processor đều có thể mô phỏng bằng batch; vấn đề là **cost of waiting** (độ trễ) vs **cost of complexity** (state, exactly-once, late data).

### 4.2 KStream vs KTable — hai mô hình dữ liệu khác nhau

- **KStream:** append-only event log. "Điều gì đã xảy ra?" — mỗi record là một sự kiện tại một thời điểm. Không có khái niệm "giá trị hiện tại".
- **KTable:** changelog / materialized view. "Giá trị hiện tại là gì?" — mỗi key giữ state mới nhất (upsert). Tombstone (null value) = xóa key.

**Nguyên lý gốc:** Bạn không thể "hỏi giá trị hiện tại" từ một KStream mà không aggregate trước; bạn không thể "tính tổng lịch sử" từ một KTable mà không giữ lịch sử (cần toStream hoặc versioned state).

### 4.3 Windowing — chia time thành bucket có ý nghĩa

- **Tumbling:** cố định, không chồng lấp → [0-1m), [1-2m), [2-3m) → counting/summing theo kỳ.
- **Hopping:** cố định, có chồng lấp → start mỗi 30s, size 1m → trend smoothing.
- **Sliding:** trượt theo từng event → "trong 1 phút gần nhất" → sliding sum.
- **Session:** gap-based → gộp events cách nhau < gap → user session analysis.

**Nguyên lý gốc:** Window = hàm ánh xạ event time → tập hợp các "cửa sổ" mà event thuộc về. Chọn sai window = sai nghiệp vụ (ví dụ: session gap quá ngắn = tách session sai).

### 4.4 Event time vs Processing time — đồng hồ nào đúng?

- **Event time:** thời điểm event xảy ra (trong payload) → đúng về nghiệp vụ, nhưng cần watermark để biết "đã đủ trễ chưa".
- **Processing time:** thời điểm processor xử lý → đơn giản, nhưng clock skew + downtime = sai.
- **Watermark:** "tôi tin rằng không còn event nào với event time < T nữa" → cho phép close window.
- **Late data:** event có event time < watermark hiện tại → xử lý bằng allow-lateness, side output, hoặc drop.

**Nguyên lý gốc:** Stream processing là ước tính trên dữ liệu đến không đồng đều — watermark là cơ chế "tin tưởng" để đưa ra kết quả; mọi hệ thống đều phải chọn: **đúng (event time + watermark)** hay **nhanh (processing time)**.

### 4.5 Exactly-once — 3 lớp cần đồng thời

1. **Idempotent write:** sink ghi cùng kết quả nhiều lần không đổi (UPSERT, dedup key).
2. **Transactional boundary:** producer commit transaction atomic với offset commit (Kafka EOS).
3. **Deterministic processing:** cùng input → cùng output (không dùng Random, không dùng wall-clock trong logic).

**Nguyên lý gốc:** "Exactly-once" = "effectively once" — không phải exactly-once trong mạng (không thể), mà là **hiệu ứng quan sát được chỉ xảy ra một lần**. Kafka Streams `exactly_once_v2` = read_committed + transactional producer + offset trong transaction.

---

## PART 5 — Deep Technical Exploration

### 5.1 Kafka Streams Architecture

- **Topology:** source → processors → sink → DAG được build bằng StreamsBuilder.
- **Task:** mỗi partition của mỗi topic nguồn = 1 stream task (parallelism = số partition).
- **State store:** RocksDB (mặc định) hoặc in-memory → lưu aggregate/window state local trên mỗi instance.
- **Thread:** 1+ stream threads, mỗi thread chạy nhiều tasks.
- **Changelog:** state store được backup sang Kafka topic `applicationId-storeName-changelog` → crash → restore từ changelog.

```java
// Cấu hình state store RocksDB với caching
StreamsConfig config = new StreamsConfig();
config.put(StreamsConfig.STATE_DIR_CONFIG, "/tmp/kafka-streams");
config.put(StreamsConfig.CACHE_MAX_BYTES_BUFFERING_CONFIG, 10 * 1024 * 1024L);
config.put(StreamsConfig.PROCESSING_GUARANTEE_CONFIG,
    StreamsConfig.EXACTLY_ONCE_V2);  // Kafka 2.5+
```

### 5.2 Windowing chi tiết — grace, advance, retention

```java
// Tumbling 1 phút, grace 30s, retention 24h (state giữ window cũ 24h)
TimeWindows.ofSizeWithNoGrace(Duration.ofMinutes(1))
// Hoặc:
TimeWindows.of(Duration.ofMinutes(1))
    .grace(Duration.ofSeconds(30))       // cho phép late 30s
    .until(Duration.ofHours(24));        // state giữ 24h

// Hopping: size 10 phút, advance 5 phút (chồng 50%)
TimeWindows.ofSizeAndGrace(Duration.ofMinutes(10), Duration.ofSeconds(30))
    .advanceBy(Duration.ofMinutes(5));

// Session: gap 5 phút
SessionWindows.ofGap(Duration.ofMinutes(5));

// Sliding: size 10 phút, mỗi event nằm trong mọi window chứa nó
SlidingWindows.ofTimeDifferenceAndGrace(
    Duration.ofMinutes(10), Duration.ofSeconds(30));
```

**Tham số then chốt:**
- **Grace:** bao lâu sau window end vẫn nhận late data
- **Retention (until):** state store giữ window bao lâu (phải > grace + processing delay)
- **Advance (hopping):** cửa sổ mới bắt đầu mỗi bao lâu

### 5.3 Watermark strategies trong Flink

```java
// 1. Bounded out-of-orderness (phổ biến nhất)
WatermarkStrategy.<Event>forBoundedOutOfOrderness(Duration.ofSeconds(5))
    .withTimestampAssigner((e, ts) -> e.getEventTime());

// 2. Monotonic (event time luôn tăng — hiếm trong thực tế)
WatermarkStrategy.forMonotonicTimestamps();

// 3. With idleness — tránh watermark bị kẹt bởi source idle
WatermarkStrategy.<Event>forBoundedOutOfOrderness(Duration.ofSeconds(5))
    .withIdleness(Duration.ofMinutes(1));
```

**Idleness quan trọng:** nếu 1 partition không có data, watermark của nó không tiến → window không đóng → lag toàn pipeline. `withIdleness` đánh dấu source idle để watermark lấy từ partition khác.

### 5.4 Flink Runtime Architecture

- **JobManager:** orchestrator → scheduler, checkpoint coordinator, failover.
- **TaskManager:** worker → chạy operators, quản lý state, network shuffle.
- **Checkpoint (Chandy-Lamport distributed snapshot):** barrier được inject vào stream, state snapshot đồng bộ.
- **Savepoint:** checkpoint chủ động, dùng cho upgrade/migration.
- **RocksDB state backend:** state lớn hơn RAM → spill sang disk; incremental checkpoint chỉ upload diff.

```
Checkpoint flow:
Source → [barrier n] → map → [barrier n] → window → [barrier n] → sink
  ↓ snapshot              ↓ snapshot           ↓ snapshot
state-1               state-2              offset/txn
  └──────────────────────────────────────────────────────┘
                    JobManager ghi
```

### 5.5 Exactly-once: Kafka Streams vs Flink

| | Kafka Streams EOS | Flink Checkpoint + Kafka Sink |
|---|---|---|
| **Mechanism** | Transactional producer + read_committed | Distributed snapshot + 2PC sink |
| **State** | Changelog topic trong Kafka | State backend (RocksDB/S3) |
| **Sink** | Phải là Kafka (hoặc idempotent bên ngoài) | Bất kỳ sink nào implement 2PC |
| **Complexity** | Cấu hình đơn giản (`exactly_once_v2`) | Cần checkpoint config + state backend |
| **Restore time** | Replay changelog | Restore từ snapshot + replay |

### 5.6 Join trong Streams

```java
// KStream-KStream join (inner) — cả 2 phải đến trong window
KStream<String, String> enriched = payments.join(
    merchantProfiles,
    (payment, profile) -> payment.merchantId() + ":" + profile.tier(),
    JoinWindows.ofTimeDifferenceAndGrace(Duration.ofMinutes(5)));

// KStream-KTable join (foreign key / co-group) — KTable là lookup table
KTable<String, Merchant> merchants = builder.table("merchants");
KStream<String, PaymentEnriched> enriched2 = payments.join(
    merchants,
    (payment, merchant) -> new PaymentEnriched(payment, merchant));

// GlobalKTable — replicate toàn bộ table về mọi instance (phù hợp dimension nhỏ)
GlobalKTable<String, Merchant> globalMerchants =
    builder.globalTable("merchants");
```

**Trade-off:** KStream-KStream join cần cả 2 stream có mặt trong window (state phình to); KStream-KTable join chỉ cần KTable đã có (state nhỏ hơn, phổ biến hơn cho enrichment).

---

## PART 6 — Visual Explanation (Mermaid — 3 sơ đồ)

### Sơ đồ 1 — KStream vs KTable

```mermaid
flowchart LR
    subgraph KStream["KStream (append-only log)"]
        E1["merchant-1: +100k<br/>t=10:00:01"] --> E2["merchant-1: +50k<br/>t=10:00:03"]
        E2 --> E3["merchant-1: +200k<br/>t=10:00:07"]
        E3 --> E4["merchant-1: -30k<br/>t=10:00:09"]
    end
    subgraph KTable["KTable (changelog)"]
        T1["merchant-1: 100k<br/>t=10:00:01"]
        T2["merchant-1: 150k<br/>t=10:00:03"]
        T3["merchant-1: 350k<br/>t=10:00:07"]
        T4["merchant-1: 320k<br/>t=10:00:09"]
    end
    E1 --> T1
    E2 --> T2
    E3 --> T3
    E4 --> T4
    KStream -->|"aggregate / fold"| KTable
```

### Sơ đồ 2 — 4 loại Window

```mermaid
flowchart TB
    subgraph T["Tumbling (không chồng)"]
        direction LR
        T1["0-1m"] ~~~ T2["1-2m"] ~~~ T3["2-3m"]
    end
    subgraph H["Hopping (chồng lấp)"]
        direction LR
        H1["0-1m"] ~~~ H2["0.5-1.5m"] ~~~ H3["1-2m"]
    end
    subgraph S["Sliding (theo event)"]
        direction LR
        S1["event A: window chứa A"] ~~~ S2["event B: window chứa B"]
    end
    subgraph G["Session (gap-based)"]
        direction LR
        G1["session 1<br/>events cách nhau < 5m"] ~~~ G2["session 2<br/>sau gap > 5m"]
    end
```

### Sơ đồ 3 — Watermark + Late Data + Flink Checkpoint

```mermaid
sequenceDiagram
    participant S as Kafka Source
    participant W as Watermark Gen
    participant Win as Tumbling Window 1m
    participant Sink as Kafka Sink (txn)
    participant JM as JobManager

    S->>W: event t=10:00:05
    W->>Win: watermark = 10:00:00 (bounded 5s)
    S->>W: event t=10:00:03 (late, nhưng within grace)
    W->>Win: update window [10:00-10:01)
    S->>W: watermark = 10:01:00 → window close
    Win->>Sink: emit aggregate
    JM->>JM: checkpoint barrier n
    Sink->>JM: txn commit (offset + output atomically)

    Note over S,W: event t=09:59:50 đến SAU watermark 10:01:00<br/>→ side output "late-payments" (không double-count)
```

---

## PART 7 — Real-World Engineering

### 7.1 Case study: Realtime DAU/Revenue Dashboard (PayFast — mở rộng từ PART 2)

**Yêu cầu:** DAU, GMV theo phút, alert fraud trong <500ms.

**Architecture:**
```
Producers → Kafka (3 partitions, retention 7d)
  → Kafka Streams app (topology: filter fraud → windowed agg → enrich GlobalKTable)
  → state store: RocksDB (changelog backup sang Kafka)
  → output topic: dau-minute, gmv-minute, fraud-alerts
  → Flink job (fraud: sliding window 10s + CEP pattern)
  → side output: suspicious → Kafka → Security team
  → Consumer: Grafana (via kafka-exporter) + Alertmanager
```

**Số liệu minh họa (mô hình vận hành phổ biến, không trích dẫn báo cáo):**
- Trước (batch 15'): alert fraud trễ 15' → attacker test 200 thẻ trong 10 phút trước khi bị chặn
- Sau (stream <500ms): alert 400ms → chặn ở giao dịch thứ 3
- Kafka Streams app: 150K events/s trên 3 instance (mỗi instance 4 core, 8GB heap + RocksDB)
- State size: 2.1GB RocksDB sau 30 ngày retention → incremental checkpoint 12MB/10s

### 7.2 Production checklist cho Kafka Streams app

```properties
# application.properties production baseline
application.id=payfast-revenue-v3        # đổi = reset state (cẩn thận!)
bootstrap.servers=kafka-1:9092,kafka-2:9092,kafka-3:9092
processing.guarantee=exactly_once_v2
num.stream.threads=4                      # = số core trừ 1
commit.interval.ms=300                    # nhanh hơn mặc định 30s
cache.max.bytes.buffering=33554432        # 32MB cache per thread
state.dir=/var/lib/kafka-streams
rocksdb.config.setter=CustomRocksDBConfig  # increase write_buffer_size
```

### 7.3 Monitoring: 5 metrics bắt buộc

1. **Consumer lag** (`kafka.consumer.group.lag`) → > 10K = đang mất realtime
2. **Processing rate** (records/s per task) → drop = có bottleneck
3. **State store size** → phình = retention/grace sai, hoặc leak
4. **Checkpoint duration / failure rate** (Flink) → failure > 0 = sắp mất EOS
5. **End-to-end latency** (event time → sink visible) → SLO < 5s

---

## PART 8 — Failure Scenarios (kịch bản thất bại)

### 8.1 Double-count khi replay (đã gặp ở PART 2)

**Triệu chứng:** dashboard doanh thu phình to sau khi restart app.
**Root cause:** không có exactly-once; consumer reprocess + sink không idempotent.
**Fix:** `processing.guarantee=exactly_once_v2` + sink UPSERT theo window key.
**Lesson:** "at-least-once + idempotent sink" = "effectively once" — nếu sink không idempotent, EOS không cứu được.

### 8.2 Watermark kẹt — window không bao giờ đóng

**Triệu chứng:** aggregation không emit; consumer lag tăng; Flink web UI showing "window pending".
**Root cause:** 1 partition idle không generate watermark; `withIdleness` không bật; hoặc source có event time nhảy backward (clock skew).
**Fix:** bật `withIdleness(Duration.ofMinutes(1))`; enforce NTP trên producer; monitor `currentWatermark` per subtask.
**Lesson:** Watermark = min watermark across ALL partitions — 1 partition chết = cả pipeline kẹt.

### 8.3 State restore quá lâu sau crash

**Triệu chứng:** app restart mất 30 phút; consumer lag phình 10M records.
**Root cause:** state store 50GB, restore từ changelog từ đầu; `num.stream.threads` quá cao → nhiều tasks restore song song → IO storm.
**Fix:** dùng **standby replicas** (`num.standby.replicas=2`) → replica restore trước; tăng RocksDB block cache; giảm state retention (`window.until`).
**Lesson:** State size là SLO của recovery time. Measure `restore-rate` trong runbook.

### 8.4 Tombstone bị filter — KTable delete không hoạt động

**Triệu chứng:** KTable vẫn giữ key đã "xóa".
**Root cause:** topology dùng `filter((k,v) -> v != null)` quá sớm → mất tombstone; hoặc `suppress()` config sai.
**Fix:** giữ tombstone xuyên suốt đến store; dùng `KTable.filter` với `Materialized` thay vì filter stream.
**Lesson:** Trong KStream-KTable world, **null là dữ liệu** (tombstone = delete), không phải "không có dữ liệu".

### 8.5 Late data policy sai — silent data loss

**Triệu chứng:** số liệu cuối tháng lệch 0.3%; không ai biết event nào bị drop.
**Root cause:** grace = 0, allow-lateness = 0, không có metric cho dropped events.
**Fix:** side output late data + metric `late_events_total` + alert khi > 1%; log sample để debug clock skew.
**Lesson:** Mọi drop phải được **đo được** — "silent drop" là technical debt lớn nhất của stream processing.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — Kafka Streams vs Flink vs ksqlDB vs Spark Structured Streaming

| Tiêu chí | Kafka Streams | Flink | ksqlDB | Spark Structured Streaming |
|---|---|---|---|---|
| **Model** | Embedded library (Java) | Cluster (Job/TaskManager) | SQL layer trên Kafka | Cluster (micro-batch + continuous) |
| **Latency** | ms | ms | giây | giây (default trigger) |
| **State** | RocksDB local + changelog Kafka | RocksDB/Heap + checkpoint | Internal | RocksDB/HDFS |
| **Exactly-once** | EOS v2 (Kafka only) | Checkpoint + 2PC (broad) | Limited | EOS với Kafka sink |
| **Complexity** | Thấp (add dependency) | Cao (cluster ops) | Thấp (SQL) | Trung bình |
| **Ops cost** | 0 (embed trong app) | Cao (Flink cluster) | Trung bình | Cao (Spark cluster) |
| **Khi nào chọn** | Microservice đã dùng Kafka, team Java | Flink-scale state, complex event processing, many sinks | Team thích SQL, use-case đơn giản | Đã có Spark stack, batch+stream unified |

**Quy tắc ngón tay Staff:**
- Service đã là Kafka consumer → Kafka Streams (không thêm cluster mới)
- State > 10GB, nhiều sink, cần CEP → Flink
- Team không viết Java, use-case SQL-able → ksqlDB
- Đã có Spark infra + không cần sub-second → Spark

### Bảng 2 — Window types cho use-case

| Use-case | Window | Lý do |
|---|---|---|
| GMV/Doanh thu theo phút | Tumbling 1m | Không chồng lấp, tổng đúng theo kỳ |
| Alert "3 giao dịch lớn trong 10s" | Sliding 10s | Liên tục, mọi thời điểm đều cần check |
| Trend smoothed "doanh thu 5m trung bình mỗi 1m" | Hopping size=5m advance=1m | Chồng lấp = smoothing |
| User session (click-path) | Session gap=5m | Gộp theo hành vi, không theo đồng hồ |
| Fraud pattern "A rồi B trong 60s" | CEP / sliding + pattern | Thứ tự + time constraint |

### Bảng 3 — Late data policies

| Policy | Khi nào dùng | Trade-off |
|---|---|---|
| **Drop (grace=0)** | Metrics/log không quan trọng trễ | Đơn giản, mất dữ liệu |
| **Allow-lateness (grace=N)** | Dashboard cần "gần đúng" | State giữ lâu hơn, emit update |
| **Side output + reprocess** | Nghiệp vụ yêu cầu đúng 100% | Đúng, nhưng cần pipeline riêng |
| **Corrected stream (KTable versioned)** | Financial reporting | Đúng nhất, phức tạp nhất |

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 56.1 — "Realtime Revenue Dashboard với Kafka Streams" (45–60 phút)

**Mục tiêu:** xây topology KStream → windowed aggregate → KTable output, chứng minh đúng trên cả event trùng lặp và event trễ.

**Bước chuẩn bị:**
```bash
cd stream-lab
docker compose up -d
# Tạo topics
docker exec stream-lab-kafka-1 kafka-topics --create \
  --topic payments --partitions 3 --replication-factor 1 \
  --bootstrap-server localhost:9092
docker exec stream-lab-kafka-1 kafka-topics --create \
  --topic revenue-per-minute --partitions 3 --replication-factor 1 \
  --bootstrap-server localhost:9092
```

**Bước 1:** Implement `WindowedRevenueApp` (PART 3.3), chạy với `TopologyTestDriver` trước (không cần Kafka):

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
    // ... assertions
}
```

**Bước 2:** Chạy end-to-end với Docker Compose, produce events bằng `kafka-console-producer`, observe output.

**Bước 3:** Viết script test replay (gửi cùng events 2 lần) — verify không double-count.

**Acceptance criteria:**
- [ ] `TopologyTestDriver` test pass: window [10:00-10:01) = 380_000 (100k+50k+200k+30k), event quá trễ bị drop/side-output
- [ ] Replay cùng 3 events → output cuối cùng KHÔNG đổi (idempotent qua EOS hoặc UPSERT)
- [ ] Restart app giữa chừng → consumer lag < 1000 trong 60s (state restore OK)
- [ ] Ghi rõ trong README: late event policy là gì, grace = bao nhiêu

### Lab 56.2 — "Flink Job với Exactly-once + Late Data Handling" (45–60 phút)

**Mục tiêu:** deploy Flink DataStream job, bật checkpointing, chứng minh crash recovery không double-count.

**Bước 1:** Chạy Flink local (Docker):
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

**Bước 2:** Build & submit `FlinkRevenueJob` (PART 3.4):
```bash
mvn clean package -DskipTests
docker cp target/flink-revenue-job-1.0.jar flink-jobmanager:/opt/flink/usrlib/
docker exec flink-jobmanager flink run -c FlinkRevenueJob \
  /opt/flink/usrlib/flink-revenue-job-1.0.jar
```

**Bước 3:** Thí nghiệm crash recovery:
1. Produce 1000 events
2. Giết taskmanager giữa chừng: `docker kill flink-taskmanager`
3. Observe: Flink tự restart, restore từ checkpoint, sink KHÔNG nhận lại events đã commit
4. Verify: output count == unique events (không double)

**Bước 4:** Thí nghiệm late data:
1. Configure allow-lateness = 2 phút, grace = 0
2. Gửi event với event time trễ 1 phút → side output LATE
3. Gửi event trễ 5 phút → drop (ngoài allow-lateness), có metric/log

**Acceptance criteria:**
- [ ] Checkpoint visible trong Flink UI (http://localhost:8081) với mode Exactly Once
- [ ] Sau kill taskmanager: output count đúng (không double-count), job tự recover < 2 phút
- [ ] Late event trong allow-lateness → side output; ngoài → drop CÓ LOG/METRIC (không silent)
- [ ] Viết runbook 1 trang: cách restore từ savepoint, cách upgrade job không mất state

### Lab 56.3 (tùy chọn, bonus) — "KStream-KTable Join cho Enrichment" (30–45 phút)

**Mục tiêu:** join payment stream với merchant dimension table.

**Acceptance criteria:**
- [ ] KStream-KTable join enrich đúng (payment thiếu merchant → null/enrich fail policy rõ ràng)
- [ ] GlobalKTable replicate dimension < 100MB dùng đúng, không dùng KStream-KStream join (lý do state size)
- [ ] Benchmark: 100K events enrich throughput > 10K/s trên laptop

---

## PART 11 — Staff Engineer Perspective

### 11.1 Stream processing là "distributed system với dữ liệu chạy" — không phải "SQL trên Kafka"

**Câu hỏi interview:** "Bạn thiết kế pipeline fraud detection realtime — cần xử lý gì trước, data model hay deployment?"

**Staff thinking:**
- Data model trước: event schema (Avro + Schema Registry), partition key (chọn key quyết định parallelism + join capability)
- Deployment sau: topology quyết định số instance, state size quyết định SLO recovery
- **Không nhảy vào code Flink trước khi chốt:** event time field, partition key, retention, late data policy

### 11.2 Chọn công cụ theo constraint, không theo hype

**Decision matrix Staff:**

| Constraint | Chọn |
|---|---|
| Team 2 người, đã dùng Kafka, state < 5GB | Kafka Streams |
| State 50GB+, 10 sinks, CEP cần thiết | Flink |
| Team SQL-only, latency 5s OK | ksqlDB |
| Đã có Spark, batch+stream unified | Spark Structured Streaming |
| "Muốn realtime" nhưng SLA 1 giờ | Batch + incremental (không cần stream) |

**"Muốn stream" ≠ "cần stream."** Nếu nghiệp vụ chấp nhận 15 phút trễ, batch đơn giản hơn 10x và rẻ hơn 10x.

### 11.3 State là tài sản — và là nợ

Mỗi state store =:
- **Storage cost** (RocksDB trên disk)
- **Recovery time** (restore từ changelog/checkpoint)
- **Upgrade complexity** (schema evolution trên state)
- **Ownership** (ai giữ, ai debug khi corrupt)

**Rule of thumb:** State retention = nghiệp vụ yêu cầu + 2x buffer. Nếu business cần "số liệu 90 ngày", KHÔNG giữ state 90 ngày — ghi ra data warehouse, chỉ giữ state 7 ngày cho aggregation window.

### 11.4 Schema evolution là bắt buộc, không phải optional

```json
// Schema Registry: backward compatible (thêm field optional)
{
  "type": "record",
  "name": "PaymentEvent",
  "fields": [
    {"name": "orderId", "type": "string"},
    {"name": "merchantId", "type": "string"},
    {"name": "amountCents", "type": "long"},
    {"name": "eventTimeMs", "type": "long"},
    {"name": "currency", "type": "string", "default": "VND"}
  ]
}
```

**Policy:**
- Producer: backward compatible (đọc được schema cũ)
- Consumer: forward compatible (không break khi thêm field)
- Breaking change → topic mới + dual-write + migration, KHÔNG phải sửa schema cũ

### 11.5 Cost of "just add another Flink cluster"

Staff cân TCO:
- Flink cluster: 3 TaskManager × (4 core, 8GB) = 12 core, 24GB RAM ~ $800-1200/tháng cloud
- Kafka Streams embedded: 0 infra mới, chỉ tăng JVM heap app đã có
- ksqlDB: trung bình

**Nếu 1 service cần stream processing → Kafka Streams (không thêm cluster).**
**Nếu 5+ services cần, state lớn, team platform sẵn sàng vận hành → Flink platform (đúng lúc đó).**

### 11.6 Case study Principal: Quyết định đa-team "Unified Streaming Platform"

Principal không quyết định từng topology — Principal quyết định *bài toán nào được giải chung, bài toán nào để từng team tự giải*. Case dưới đây minh họa cách một quyết định như vậy được đưa ra trong thực tế, với các team thật, xung đột thật, và con số thật.

#### Bối cảnh

Một công ty fintech 320 kỹ sư, 8 team sản phẩm. Sau 2 năm tăng trưởng, stream processing bị phân mảnh: **Payments** (Kafka Streams), **Fraud** (Flink), **Risk** (Spark Structured Streaming), **Merchant Analytics** (ksqlDB), **Logistics** (Kafka Streams), **Marketing** (Flink), **Customer Support** (custom Python consumer), và **Compliance** (batch Spark mỗi 15 phút). Hệ quả đo được trong 2 quý:

- **Infra cost** cho stream processing: $48K/tháng (8 cluster riêng lẻ, không có reuse) — gấp 3.2× trung bình ngành cho cùng throughput.
- **Incident rate** liên quan đến stream pipeline: 6 P2/quý — mỗi P2 tốn trung bình 22 engineer-hours điều tra vì mỗi team có stack khác nhau, không ai debug được pipeline của team khác.
- **Time-to-insight** cho metric mới: trung bình 3.5 tuần (team phải build pipeline từ đầu) — trong khi benchmark với platform chung là 3–5 ngày.
- **Schema drift** khi một team thay đổi event schema mà team khác chưa kịp adapt: 2.1 lần/quý, mỗi lần gây 4–8 giờ downtime cho downstream consumer.

#### Xung đột ưu tiên giữa 8 team

| Team | Ưu tiên top-1 | Metric họ đo | Điều họ cần từ team khác |
|---|---|---|---|
| Payments | Giảm p95 latency từ 1.2s → 200ms | p95 latency | Fraud trả về score trong <50ms |
| Fraud | Real-time feature từ clickstream | fraud catch-rate | Payments + Logistics push event |
| Risk | Batch aggregation cho regulatory report | report accuracy | Compliance expose raw event |
| Merchant Analytics | GMV theo phút per merchant | merchant GMV take-rate | Payments hỗ trợ multi-currency |
| Logistics | Delivery estimate chính xác theo zip | delivery promise accuracy | Payments gọi API sớm hơn |
| Marketing | Customer journey real-time | conversion rate | Fraud + Payments push event |
| Customer Support | Ticket enrichment từ event history | ticket resolution time | Tất cả team push event |
| Compliance | Audit trail đầy đủ | audit completeness | Tất cả team push event |

Tám team đều có lý do chính đáng. Nếu để mỗi team tự chạy, infra cost tiếp tục tăng vì không có reuse. Nếu ép một team "làm chủ" streaming, team đó thành bottleneck và bị nghẽn bởi 7 team còn lại. Đây chính là bài toán mà Staff có thể điều phối, nhưng *chỉ Principal mới có thẩm quyền quyết định non-goal*: điều gì **không** nên nằm trong platform chung.

#### Cách Principal resolve — 4 bước có artifact

1. **Yêu cầu mỗi team viết 1 trang RFC** theo template (mục 11.8) — không phải slide, không phải memo. RFC buộc người viết định lượng cost of delay và blast radius, thay vì kể chuyện.
2. **Chạy decision framework** (mục 11.9) trên 6 proposal (8 team gộp thành 6 initiative sau khi 2 cặp team trùng phạm vi merge). Kết quả: 2 initiative tổng >14 → candidate cho platform; 3 initiative gray zone (10–14) → chạy TCO (1 xác nhận platform, 2 để team tự làm); 1 initiative <10 → team tự làm.
3. **TCO 3 năm cho 3 phương án** (mục 11.7): (A) giữ nguyên 8 pipeline riêng, (B) Unified Flink cluster cho tất cả, (C) Hybrid (Kafka Streams cho microservice, Flink cho complex CEP). Phương án C thắng với TCO 3 năm thấp hơn 65% — nhưng chỉ khi cam kết 2 quý đầu không ship feature mới. Đây là trade-off phải được VP Engineering ký.
4. **Ghi decision log công khai** với lý do, giả thuyết, và *điều kiện đảo ngược* (pre-mortem: nếu sau 2 quý infra cost không giảm 30%, hủy platform, quay về mô hình cũ). Decision log được đặt cạnh architecture diagram — bất kỳ ai đọc design đều thấy quyết định nào đang đứng sau mỗi initiative.

#### Kết quả đo được sau 2 quý

- **Infra cost**: $48K/tháng → $28K/tháng (−42%, vượt pre-mortem threshold 30%).
- **Incident P2** liên quan stream: 6/quý → 2/quý (−67%).
- **Time-to-insight** cho metric mới: 3.5 tuần → 8 ngày (−67%).
- **Schema drift** do schema change: 2.1 lần/quý → 0 lần trong 2 quý liên tiếp (schema governance bắt buộc backward compatible).
- **Chi phí**: $960K upfront cho phương án C ($680K build — 12 eng-weeks × $15K/tuần + setup infra — và $280K migration), so với ước tính 28 eng-weeks/quý cho integration work nếu giữ phương án A — hòa vốn sau 3 quý (risk-adjusted 70%, xem mục 11.7).
- **Điều không mong đợi**: Risk team phải refactor batch aggregation vì không thể bolt-on lên Flink streaming. Đây là chi phí ẩn TCO đã dự báo (mục "integration" trong bảng TCO), nhưng team Risk không tin cho đến khi gặp. Bài học: *TCO chỉ có giá trị khi team bị ảnh hưởng tự chạy số*, không phải khi Principal trình bày số.

> **Bài học Principal từ case:** Principal không thắng bằng quyền lực ("tôi quyết") mà bằng *artifact*: RFC 1 trang buộc 6 proposal định lượng, decision framework buộc ưu tiên minh bạch, TCO buộc trade-off thành số, pre-mortem buộc cam kết có điều kiện rút. Khi 8 team cãi nhau về "ai cần realtime hơn", câu "hãy nhìn RFC và TCO" chấm dứt tranh luận nhanh hơn mọi cuộc họp alignment. Artifact thay thế authority — đây chính là "roadmap là artifact của ảnh hưởng" trong lesson_46, vận hành trên dữ liệu đang chạy.

### 11.7 Phân tích tài chính cho quyết định streaming platform

Mọi streaming platform decision đều là quyết định tài chính — nhưng ít engineer được dạy cách định lượng. Ba công cụ Principal cần: **TCO** (tổng chi phí sở hữu), **ROI** (lợi tức trên đầu tư), và **sensitivity analysis** (độ nhạy với giả thuyết sai).

#### TCO 3 năm — ví dụ Unified Streaming Platform

Áp dụng cho case trên. Ba phương án, cùng scope chức năng sau 3 năm:

| Hạng mục | Phương án A: 8 pipeline riêng | Phương án B: Unified Flink | Phương án C: Hybrid (KS + Flink) |
|---|---|---|---|
| **Năm 1 — Xây dựng** | $0 (đã có) | $920K (18 eng-weeks × $15K/tuần + setup infra) | $680K (12 eng-weeks × $15K/tuần + setup infra) |
| **Năm 1 — Integration work** | $1.68M (tổng 8 team: 28 eng-weeks/quý × 4 quý × $15K/tuần) | $380K (migration + dual-run) | $280K (migration + dual-run) |
| **Năm 1 — Incident cost** | $792K (24 P2/năm × 22h × $1500/h) | $264K (8 P2/năm × cùng đơn giá) | $264K (8 P2/năm × cùng đơn giá) |
| **Năm 1 — Schema drift** | $378K (2.1 lần/quý × 4 quý × 6h × $1500/h × 5 team affected) | $0 | $0 |
| **Năm 1 — Infra runtime** | $576K ($48K/tháng × 12) | $408K ($34K/tháng × 12) | $336K ($28K/tháng × 12) |
| **Tổng năm 1** | **$3.43M** | **$1.97M** | **$1.56M** |
| **Năm 2 — Vận hành** | $3.43M (integration + incident + schema + infra lặp lại) | $1.42M (platform team 5 × $150K + incident + infra) | $1.05M (platform team 3 × $150K + incident + infra) |
| **Năm 3 — Vận hành** | $3.67M (tăng trưởng 7% theo throughput) | $1.46M (platform team + incident + infra +10%) | $1.08M (platform team + incident + infra +10%) |
| **TCO 3 năm** | **$10.52M** | **$4.86M** | **$3.69M** |
| **Tiết kiệm vs A** | — | $5.66M (−54%) | **$6.83M (−65%)** |

Con số trên là *minh họa có cấu trúc* — mọi hạng mục đều lấy từ metric thật của case (infra cost $48K/tháng, 6 P2/quý, schema drift 2.1 lần/quý). Đơn giá: eng-week $15K, P2 = 22h × $1500/h, platform engineer $150K/năm fully-loaded. Trong thực tế, Principal không tự điền số: mỗi team owner điền số của team mình, Principal tổng hợp. Đây là điểm khác biệt giữa "Principal trình bày slide" và "Principal buộc tổ chức định lượng".

#### ROI và thời gian hòa vốn

Công thức áp dụng cho mọi streaming platform initiative:

```typescript
// roi-formula.ts — dùng cho mọi initiative có upfront cost + recurring saving
interface InvestmentCase {
  upfrontCostUSD: number;       // chi phí xây dựng / mua / migrate
  recurringSavingPerQuarterUSD: number;  // tiết kiệm mỗi quý sau khi ship
  recurringCostPerQuarterUSD: number;    // chi phí vận hành thêm mỗi quý
  riskAdjustment: number;       // 0.0–1.0: xác suất ship thành công (pre-mortem)
}

function paybackQuarters(c: InvestmentCase): number | "never" {
  const netSavingPerQ = c.recurringSavingPerQuarterUSD - c.recurringCostPerQuarterUSD;
  if (netSavingPerQ <= 0) return "never";
  const adjustedUpfront = c.upfrontCostUSD / Math.max(c.riskAdjustment, 0.05);
  return Math.ceil(adjustedUpfront / netSavingPerQ);
}

function roi36Months(c: InvestmentCase): number {
  const payback = paybackQuarters(c);
  if (payback === "never") return -1;
  const quarters = 12; // 3 năm = 12 quý
  const net = (c.recurringSavingPerQuarterUSD - c.recurringCostPerQuarterUSD)
            * (quarters - payback);
  return net / c.upfrontCostUSD; // ROI = lợi nhuận ròng / vốn đầu tư
}

// Áp dụng case Hybrid Streaming Platform (phương án C):
const hybrid: InvestmentCase = {
  upfrontCostUSD: 960_000,               // build $680K + migration $280K
  recurringSavingPerQuarterUSD: 857_500, // A run-rate $3.43M/năm ÷ 4
  recurringCostPerQuarterUSD: 262_500,   // C run-rate $1.05M/năm ÷ 4
  riskAdjustment: 0.70                   // pre-mortem: 70% ship đúng 2 quý
};
// net = 595_000/quý · adjustedUpfront = 960_000 / 0.70 = 1_371_429
console.log("Payback:", paybackQuarters(hybrid), "quarters"); // 3 quarters (~9 tháng)
console.log("ROI 36 tháng:", (roi36Months(hybrid) * 100).toFixed(0) + "%"); // ~558%
```

Bài học: **ROI 558% nghe hấp dẫn, nhưng con số đó đứng trên 2 giả thuyết mong manh: ship đúng 2 quý, và risk-adjustment 70%**. Nếu risk còn 50%, payback nhảy lên 4 quý; nếu trễ 1 quý (CoD ~$867K, xem mục 11.11), effective upfront lên ~$1.83M, payback lên 5 quý và ROI rơi còn ~228%. Đây là lý do nhiều platform initiative chết giữa đường — không phải vì sai kỹ thuật, mà vì không ai tính payback theo scenario và prepare stakeholder cho "mỗi quý trì hoãn tốn thêm ~90% giá trị upfront".

#### Sensitivity analysis — khi giả thuyết sai

Mọi con số trên đều là ước lượng. Principal phải trả lời: *"Nếu ước lượng sai 30%, quyết định có đổi không?"*. Ba biến nhạy cảm nhất trong case:

| Biến | Giả thuyết gốc | Nếu sai −30% | Nếu sai +30% | Quyết định đổi? |
|---|---|---|---|---|
| Incident rate giảm | 6 P2/q → 2 P2/q | 6 → 4 P2/q: payback 3, ROI ~496% | 6 → 1 P2/q: ROI ~589% | Không — vẫn lời ở cả hai phía |
| Thời gian ship platform | 2 quý | 1.5 quý: payback 3, ROI ~558% | 3 quý: payback 5, ROI ~228% (CoD thêm $867K) | **CÓ** — 3 quý vượt pre-mortem 2 quý, dù ROI vẫn dương |
| Schema drift value | $378K/năm | $265K/năm: ROI ~531% | $491K/năm: ROI ~584% | Không — nhạy thấp |

Kết luận sensitivity: **biến quyết định là thời gian ship**. Đây là lý do pre-mortem gắn điều kiện đảo ngược: nếu sau quý 2 platform chưa ship, hủy và quay về phương án A — vì khi đó CoD tích lũy đã vượt saving. Decision framework không chỉ giúp chọn phương án, mà còn chỉ ra *biến nào cần được theo dõi* sau khi quyết định.

### 11.8 Template RFC 1 trang cho streaming initiative đa-team

RFC (Request for Comments) là artifact chuẩn của Principal — trong nhiều tổ chức nó chính là *design doc 1 trang*: cùng một artifact, hai tên gọi. RFC tốt không dài — RFC tốt buộc người viết *định lượng* thay vì mô tả. Template dưới đây là 1 trang A4, dùng cho mọi streaming initiative có blast radius >1 team. Đây là template cụ thể thay vì "viết design doc đi" chung chung: mỗi mục có sẵn chỗ điền, reviewer biết chính xác đang thiếu gì.

```markdown
# RFC: [Tên streaming initiative]
**Author**: [Tên] · **Status**: Draft / In-review / Approved / Superseded-by-[X]
**Date**: YYYY-MM-DD · **Review deadline**: YYYY-MM-DD (7 ngày kể từ gửi)
**Affected teams**: [Team A, Team B, ...] · **Blast radius**: [1–8]

## 1. Problem (3–4 dòng)
[Hiện trạng đo được bằng số. Không kể chuyện.]
Ví dụ: "Infra cost stream processing $48K/tháng, gấp 3.2× trung bình ngành.
Incident P2 liên quan stream: 6/quý, mỗi P2 tốn 22 engineer-hours."

## 2. Stream contract (bắt buộc — không điền = RFC bị trả về)
- Event schema: [Avro/JSON] + [link Schema Registry subject]
- Partition key: [field] — giải thích tại sao key này (parallelism + join)
- Event time field: [field] + đơn vị — nguồn timestamp từ đâu
- Retention: [N ngày] cho topic nguồn; [M ngày] cho state (window.until)
- Late data policy: [drop / allow-lateness N / side output / corrected stream]
- Exactly-once: [cần / không cần] — sink có transaction không? nếu không: [idempotent strategy]

## 3. Processing requirements (định lượng)
- Throughput: [N events/s] peak · [M events/s] sustained
- Latency SLA: p99 [< X ms] từ event time đến sink visible
- State size ước tính: [N GB] sau [M ngày] retention
- Window: [tumbling/hopping/sliding/session] size [X], grace [Y]

## 4. Alternatives considered (mỗi alternative 2–3 dòng)
| Alternative | Pros | Cons | Lý do loại |
|---|---|---|---|
| A: giữ nguyên | 0 chi phí | infra cost + incident tiếp tục tăng | không giải quyết gốc |
| B: [alternative khác] | ... | ... | ... |

## 5. Cost & timeline
- Upfront: [X engineer-weeks] + [$Y infra/vendor]
- Recurring: [Z engineer-weeks/quarter]
- Ship date dự kiến: [YYYY-MM-DD]
- Payback ước tính: [N quý]

## 6. Risks & pre-mortem (≥3 nguyên nhân)
Giả sử initiative FAIL sau 2 quý:
1. [R1 — ví dụ: state restore > 30 phút sau crash → lag phình]
2. [R2 — ví dụ: watermark kẹt do partition idle → window không đóng]
3. [R3 — ví dụ: schema breaking change kill consumer cũ]

## 7. Rollback conditions (điều kiện đảo ngược, định lượng)
Initiative bị HỦY nếu sau [N quý]:
- [Metric A] không đạt [ngưỡng] — ví dụ: infra cost không giảm 30%
- [Metric B] vượt [ngưỡng] — ví dụ: incident P2 không giảm 50%
Rollback plan: [giữ artifact nào, revert gì, topic nào còn dùng]

## 8. Decision requested + Decision log
[ ] Approve  [ ] Approve with changes  [ ] Reject  [ ] Defer to Q[N]
Approvers: [@Principal, @VP-Eng, @affected-team-leads]
- Quyết định: [điền SAU review] · Lý do: [1–2 dòng] · Ngày: YYYY-MM-DD
```

> **Tại sao 1 trang, và tại sao có mục "Stream contract":** RFC dài = người viết chưa nghĩ đủ — không nén được 1 trang nghĩa là problem chưa rõ hoặc scope chưa cắt. Mục "Stream contract" là bắt buộc riêng cho stream initiative: event time field, partition key, late data policy là 3 quyết định mà *sai ở đây thì mọi code sau đều sai* (PART 4/5). Không có chúng, RFC chỉ là ý tưởng đẹp. Đây là điểm khác biệt giữa RFC chung chung và RFC cho stream processing.

### 11.9 Decision framework — chọn initiative cho streaming platform chung

Khi có N RFC từ N team, Principal cần cách chọn initiative nào nên làm chung (platform), initiative nào nên để team tự làm. Framework 4 tiêu chí, mỗi tiêu chí 1–5 điểm:

| Tiêu chí | Câu hỏi | 1 điểm | 5 điểm |
|---|---|---|---|
| **Blast radius** | Initiative ảnh hưởng bao nhiêu team? | 1 team | >4 team |
| **Reversibility** | Quyết định có đảo ngược được không? | One-way door (không quay lại được) | Two-way door (thử rồi hủy dễ) |
| **Reuse potential** | Component xây 1 lần, dùng lại bao nhiêu lần? | Dùng 1 lần | Dùng >5 lần / >3 team |
| **Strategic alignment** | Khớp với strategy themes đã chốt (PART 5)? | Không khớp | Khớp trực tiếp 1 theme |

Cách dùng:
- **Tổng >14**: candidate mạnh cho platform — Principal nên đầu tư artifact và điều phối.
- **Tổng 10–14**: gray zone — chạy TCO (mục 11.7) để quyết định; nếu ROI >200% trong 3 năm, làm platform; ngược lại, để team tự làm.
- **Tổng <10**: để team tự làm — Principal không nên micromanage. Ghi decision log: "không phải bài toán platform" để lần sau cùng câu hỏi xuất hiện, lịch sử trả lời thay.

Áp dụng cho case Unified Streaming Platform (6 proposal từ 8 team):

| Initiative | Blast | Rev | Reuse | Align | Tổng | Quyết định |
|---|---|---|---|---|---|---|
| Unified schema + event bus | 8 | 3 (khó revert sau 6 tháng) | 5 | 5 | **21** | Platform |
| Kafka Streams embedded cho microservice | 6 | 4 | 5 | 4 | **19** | Platform |
| Flink cluster cho CEP | 4 | 2 | 4 | 4 | **14** | Platform (gray, TCO xác nhận) |
| Real-time fraud features | 3 | 5 | 2 | 3 | **13** | Team Fraud tự làm, expose event qua platform bus |
| Merchant GMV dashboard | 2 | 4 | 2 | 3 | **11** | Team Merchant tự làm |
| Logistics delivery estimate | 1 | 5 | 1 | 2 | **9** | Team Logistics tự làm |

Khung này không thay thế judgment — nó *cấu trúc hóa* judgment. Khi 8 team lead ngồi cùng phòng, framework biến cuộc tranh luận từ "tôi nghĩ cái này quan trọng" thành "blast radius 8, reversibility 3, tổng 21 — đây là platform, chúng ta thống nhất chưa?". Sự minh bạch đó chính là ảnh hưởng của Principal.

### 11.10 RFC checklist — trước khi gửi review

Principal (hoặc bất kỳ ai viết RFC) chạy checklist này trước khi gửi. Mỗi mục không đạt = RFC bị trả về, không cần đọc tiếp.

- [ ] **Problem có số**: ít nhất 2 metric đo được hiện trạng, có baseline, có nguồn dữ liệu.
- [ ] **Stream contract đầy đủ**: Avro schema link, partition key + lý do, event time field + nguồn timestamp, late data policy, exactly-once requirement.
- [ ] **Scope cắt rõ**: có mục "Out of scope" — nếu không có, scope đang phình.
- [ ] **Alternatives có lý do loại**: không chỉ liệt kê, mà giải thích *tại sao* mỗi alternative bị loại — bằng số hoặc bằng ràng buộc kỹ thuật.
- [ ] **Cost có đơn giá**: engineer-weeks × đơn giá nội bộ, infra × giá cloud thực, vendor × hợp đồng. Không dùng "khoảng", "chừng", "tầm".
- [ ] **Pre-mortem có ít nhất 3 nguyên nhân**: nếu chỉ có 1, người viết chưa nghĩ đủ. Với stream: watermark kẹt, state restore lâu, schema drift.
- [ ] **Rollback conditions định lượng**: "nếu metric X không đạt Y sau N quý" — không phải "nếu mọi thứ không ổn".
- [ ] **Affected teams được liệt kê tên**: mỗi team có 1 người được chỉ định review, tên cụ thể trong RFC.
- [ ] **Ownership + runbook**: team nào on-call, link runbook — không có = RFC bị trả về (ownership mơ hồ = incident 10h).
- [ ] **Review deadline có ngày**: 7 ngày làm việc là chuẩn; dài hơn = RFC chết trong inbox.
- [ ] **Decision log trống**: mục 8 để trống, điền SAU khi review — không điền trước.
- [ ] **Độ dài ≤1 trang A4** (hoặc ≤3 trang với initiative kiến trúc cốt lõi, kèm lý do ở đầu RFC).

> **Lỗi phổ biến của Principal mới:** *Viết RFC thay vì buộc team viết*. Principal không viết RFC cho mọi initiative — Principal viết RFC cho 1–2 initiative đầu làm mẫu, rồi buộc team owner viết. Nếu Principal viết hộ, team không học được cách định lượng, và Principal thành bottleneck. Quy tắc: Principal review 100% RFC đa-team, nhưng viết <20%. Tương tự với TCO: team tự điền số của mình — Principal tổng hợp, không điền hộ.

### 11.11 Cost of delay + Org governance metrics

#### Cost of delay — mỗi tuần KHÔNG quyết định = mất bao nhiêu

TCO trả lời *"chọn cái nào"* — còn **cost of delay (CoD)** trả lời *"quyết định này khẩn cấp bao nhiêu"*. Đây là con số khiến một RFC không rơi vào "để tuần sau cũng được".

**Cost of delay của Unified Streaming Platform (mỗi tuần KHÔNG quyết định):**

| Hạng mục | Công thức | $/tuần |
|---|---|---|
| Infra cost tiếp tục tăng | $48K/tháng × 1.07 (growth) ÷ 4.33 tuần | $11,900 |
| Incident P2 tiếp tục xảy ra | 6 P2/quý × 22h × $1500/h ÷ 13 tuần | $15,200 |
| Schema drift tiếp tục xảy ra | 2.1 lần/quý × 6h × $1500/h × 5 team ÷ 13 tuần | $7,300 |
| Time-to-insight chậm | 8 team × 3.5 tuần × $15K/tuần ÷ 13 tuần | $32,300 |
| **Tổng cost of delay** | | **$66,700/tuần** |

Nếu RFC trôi 4 tuần không chốt vì thiếu decider → mất **$266,800** = *lỗi process, không phải lỗi kỹ thuật*. Đó là lý do Template RFC có timebox ở bước DECIDE.

> **Vì sao CoD biện minh cho upfront $960K:** CoD $66.7K/tuần → mỗi quý chậm platform = **$867K tổn thất** — bằng ~90% toàn bộ upfront $960K chỉ sau 1 quý. Đây là lý do pre-mortem gắn deadline 2 quý: vượt deadline, CoD tích lũy $1.73M vượt cả saving năm đầu — quyết định đảo ngược. Cost of delay biến "để sau cũng được" thành một con số phải defend.

#### Org governance metrics — đo gì để defend quyết định

| Metric | Target | Cách đo | Ngưỡng escalate |
|---|---|---|---|
| **RFC review turnaround** | ≤7 ngày | Ngày gửi → ngày có decision log | >14 ngày = escalate lên Principal |
| **Decision log compliance** | 100% initiative đa-team có decision log | Audit hàng quý | <80% = mở RFC cải thiện process |
| **Platform adoption rate** | >80% team dùng platform chung | % team có pipeline trên platform | <60% = xem lại value proposition |
| **Cost of delay thực tế** | ≤ $8K/tuần (sau khi platform ship) | Đo CoD thực tế mỗi quý (bảng trên) | >2× target = mở RFC cải thiện process |

**Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR). Đây là feedback loop của decision framework: sau mỗi quyết định, đo xem quyết định đó có đúng không, và nếu sai thì process nào đã cho phép sai.

> **Governance ≠ bureaucracy:** Mục tiêu của RFC checklist + SLI + error budget không phải làm chậm team — mà là *chuyển tranh luận cảm tính thành tranh luận trên số*. Khi 6 team cùng nhìn 1 bảng SLI và 1 TCO, quyết định "platform hay pipeline riêng" không cần meeting 2 giờ; cần 1 RFC 1 trang và 1 con số. Đó là governance ở đúng chiều sâu: đủ để prevent, đủ nhẹ để không chặn ship.
### 11.12 Nối lesson 55/57

**Lesson 55 (Secrets):** Kafka SASL/SSL credentials, Schema Registry API key — đã có Vault/Secret Manager. Secrets KHÔNG nằm trong application.properties.
**Lesson 57 (SRE):** Stream pipeline SLI — consumer lag p99, end-to-end latency, checkpoint failure rate, late data % — tất cả là một phần của error budget.

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** Phân biệt KStream và KTable — mỗi loại trả lời câu hỏi gì? Cho ví dụ 1 use-case phù hợp cho từng loại.

**Câu 2:** 4 loại window (tumbling, hopping, sliding, session) khác nhau thế nào? GMV theo phút nên dùng loại nào, tại sao?

**Câu 3:** Event time và processing time chênh lệch 5 phút. Watermark là gì, nó quyết định gì về việc đóng window?

**Câu 4:** "Exactly-once" trong Kafka Streams cần đồng thời 3 điều kiện nào? Thiếu từng cái sẽ ra sao?

**Câu 5:** Late data đến sau khi window đã close. Liệt kê 3 cách xử lý và trade-off của từng cách.

### Câu hỏi tình huống (3 câu)

**Câu 6:** Pipeline của bạn đang emit sai (double-count) sau mỗi lần deploy. Bạn chẩn đoán từng bước: kiểm tra config nào, metric nào, và fix gì?

**Câu 7:** Consumer lag phình từ 0 lên 5M trong 5 phút sau khi thêm 1 partition vào topic nguồn. Phân tích root cause (gợi ý: stream task, state, parallelism) và cách khắc phục không downtime.

**Câu 8:** Team bạn cần alert fraud "3 giao dịch bất thường trong 30 giây". Bạn chọn window type nào, cấu hình grace/lateness ra sao, và xử lý thế nào khi attacker cố tình gửi event với timestamp giả?

### Câu hỏi phân tích (2 câu)

**Câu 9:** Phân tích: tại sao "Kafka Streams exactly_once_v2" vẫn có thể double-count nếu sink là Elasticsearch (không support transaction)? Đề xuất 2 giải pháp và giải thích tại sao mỗi cái hoạt động.

**Câu 10:** So sánh dài: công ty 200 microservices, mỗi service cần "doanh thu theo phút của riêng mình". Option A: mỗi service tự embed Kafka Streams; Option B: 1 Flink cluster centralized nhận toàn bộ topic. Phân tích trade-off (ops, failure domain, coupling, cost) và đề xuất kiến trúc.

### Câu hỏi mở Staff (1 câu)

**Câu 11:** Bạn là Staff engineer. Product yêu cầu "realtime dashboard cập nhật <1s", nhưng data source là batch database export mỗi 15 phút. Thiết kế pipeline xử lý gap này — giải thích vì sao "stream processing" không phải câu trả lời đầu tiên, và kiến trúc bạn đề xuất gồm những gì (change data capture? incremental view maintenance? something else?).

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** KStream khác KTable như thế nào trong 1 câu?
- **A:** KStream = append-only log of events ("điều gì xảy ra"), KTable = changelog/upsert ("giá trị hiện tại là gì").

**Flashcard 2:**
- **Q:** Watermark dùng để làm gì, khi nào window đóng?
- **A:** Watermark = "tin rằng không còn event nào với event time < T"; window đóng khi watermark vượt window end + grace.

**Flashcard 3:**
- **Q:** 3 loại window phổ biến và use-case mẫu?
- **A:** Tumbling (tổng theo kỳ, không chồng), Hopping (trend smoothing, chồng lấp), Session (gộp theo gap hành vi).

**Flashcard 4:**
- **Q:** Exactly-once trong Kafka Streams = cấu hình gì?
- **A:** `processing.guarantee=exactly_once_v2` — transactional producer + read_committed + offset commit trong transaction.

**Flashcard 5:**
- **Q:** State store trong Kafka Streams được backup ở đâu?
- **A:** Kafka changelog topic `applicationId-storeName-changelog` — crash → restore từ changelog.

**Flashcard 6:**
- **Q:** Khi nào dùng GlobalKTable thay vì KTable thường?
- **A:** Dimension nhỏ (<100MB), cần lookup trên mọi instance, join với KStream không cần partition theo key join.

**Flashcard 7:**
- **Q:** Idleness trong Flink watermark giải quyết vấn đề gì?
- **A:** 1 partition idle kẹt watermark cả pipeline — withIdleness đánh dấu idle để lấy watermark từ partition khác.

**Flashcard 8:**
- **Q:** "Effectively once" nghĩa là gì?
- **A:** Hiệu ứng quan sát được chỉ xảy ra 1 lần — idempotent sink + deterministic processing + transactional boundary, không phải exactly-once trên network.

**Flashcard 9:**
- **Q:** Grace vs allowed lateness (Flink) khác nhau thế nào?
- **A:** Grace (Kafka Streams) = thời gian sau window end còn nhận late; Allowed lateness (Flink) = thời gian window vẫn có thể re-emit sau khi đã emit lần đầu.

**Flashcard 10:**
- **Q:** Khi nào KHÔNG cần stream processing?
- **A:** SLA cho phép batch (15' trở lên), data đã có trong data warehouse, không có use-case fraud/alert/realtime — dùng batch đơn giản hơn và rẻ hơn.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 ý chính

1. **Stream = batch chạy liên tục với state incremental** — không phải "batch nhanh hơn". Vấn đề cốt lõi là state, exactly-once, late data.

2. **KStream vs KTable là hai mô hình dữ liệu khác nhau** — append-only events vs changelog/upsert. Chọn sai = sai nghiệp vụ.

3. **Window + watermark = cơ chế đưa ra kết quả trên dữ liệu đến không đồng đều** — chọn window theo nghiệp vụ, grace/lateness theo tolerance, mọi drop phải đo được.

4. **Exactly-once = idempotent + transactional + deterministic** — không phải magic config. Kafka Streams EOS v2 cho Kafka-only; Flink checkpoint + 2PC cho broad sinks.

5. **Chọn công cụ theo constraint (state size, team, latency SLA), không theo hype** — Kafka Streams embedded cho microservice; Flink cho scale/CEP; batch nếu SLA cho phép.

### Completion Criteria (tick được khi học xong)

- [ ] Chạy được Docker Compose Kafka + tạo topics
- [ ] Viết và test được topology Kafka Streams với TopologyTestDriver (windowed aggregate + late data)
- [ ] Phân biệt 4 loại window và chọn đúng cho 4 use-case
- [ ] Giải thích watermark + 3 chính sách late data + trade-off từng cái
- [ ] Deploy được Flink job local với exactly-once checkpoint, chứng minh crash recovery
- [ ] Trả lời đúng ≥8/11 câu assessment
- [ ] Nhớ ≥8/10 flashcards
- [ ] Chọn đúng công cụ (Kafka Streams vs Flink vs ksqlDB vs Spark) cho 1 scenario mô tả

### Bài tiếp theo

**Lesson 57 — SRE and Incident Management:** stream pipeline cũng có SLI/SLO — consumer lag, end-to-end latency, checkpoint failure rate. Khi stream processing đã chạy production, câu hỏi tiếp theo là: "Làm sao biết nó đang healthy?" và "Khi cháy thì xử lý thế nào?"
