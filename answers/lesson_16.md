# Answer Key — Lesson 16: NoSQL Databases (MongoDB, Cassandra, Redis)

> **Stage 03 | Database Engineering | Bài 16**
> Nguồn: `lessons/stage-03/lesson_16.html`
> Mục đích: đáp án PART 12, gợi ý/rubric lab PART 10, thời gian làm lab, đáp án nhanh self-check (PART 13–14).
> **KHÔNG** sửa HTML — file này chỉ để đối chiếu sau khi tự làm.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### A. Câu hỏi hiểu biết (5)

**1. CAP theorem nói gì? Vì sao P luôn có mặt trong production distributed system, và PACELC bổ sung gì so với CAP?**

- **CAP** (Gilbert & Lynch 2002, ý tưởng Brewer 2000): khi **Partition** xảy ra (mạng đứt giữa node), hệ distributed chỉ giữ được 2 trong 3:
  - **C (Consistency)**: mọi node thấy cùng 1 dữ liệu tại cùng thời điểm (linearizable).
  - **A (Availability)**: mọi request đều nhận response, dù node chưa sync.
- **P luôn có mặt** vì partition là *mặc định* của distributed system — switch chết, GC pause, cable cắt… đều xảy ra được. Bạn không "bật/tắt" P; bạn chỉ chọn **khi partition xảy ra thì chọn C hay A**:
  - **CP**: MongoDB `writeConcern: majority` + `readConcern: majority` — mất majority → từ chối ghi (hy sinh A).
  - **AP**: Cassandra tunable (`W=ONE`), Dynamo-style — vẫn serve, dữ liệu 2 phía lệch (hy sinh C).
  - **CA**: gần như chỉ single-node (PostgreSQL 1 node) — trong distributed world "CA" là overclaim.
- **PACELC** (Abadi 2012) bổ sung nhánh **Else**: khi mạng *tốt* (không partition), bạn vẫn trade **Latency vs Consistency** — giải thích vì sao có `LOCAL_QUORUM` (nhất quán trong region, latency thấp), `w:1` (nhanh, dễ mất ghi) vs `w:majority` (chậm hơn, an toàn).

**2. LSM-tree ghi nhanh hơn B-tree ở đâu chính xác, và bạn đánh đổi bằng gì?**

- **Nhanh ở đâu**: ghi LSM = **append tuần tự** vào memtable (RAM) → flush thành SSTable immutable; ghi B-tree = **random I/O** read-modify-write tới leaf page. Sequential I/O nhanh hơn rõ rệt (đây là lý do Cassandra ghi throughput cao).
- **Đánh đổi bằng gì**:
  - **Read amplification**: đọc 1 key phải kiểm tra nhiều SSTable → cần **Bloom filter** loại file không liên quan (probabilistic: "chắc chắn không có" / "có thể có").
  - **Write amplification**: **compaction** gộp + sort + drop tombstone → ghi lại data đã ghi.
  - B-tree ngược lại: đọc 1 đường xuống tree (read amplification thấp) nhưng ghi chậm hơn + **WAL** cho durability.
  - Hệ quả ops: LSM cần manage compaction/tombstone; B-tree cần manage WAL/checkpoint.

**3. Trong Cassandra, partition key khác clustering key thế nào? Hệ quả chọn partition key sai (tất cả cùng 1 giá trị)?**

- **Partition key** (ngoặc kép trong `PRIMARY KEY ((pk), ck)`): hash → quyết định **node nào** chứa partition trên ring (consistent hashing + replica theo RF).
- **Clustering key** (ngoặc đơn): quyết định **thứ tự & vị trí** *bên trong* 1 partition (vd `event_time DESC`) — cho phép range query trong partition mà **không** `ALLOW FILTERING`.
- **Chọn sai (tất cả cùng 1 giá trị)**: mọi ghi hash về **cùng 1 partition** → **hotspot**: 1 node I/O 100%, node khác idle; partition phình vô hạn → repair/compaction chậm; đọc vẫn chỉ chạm 1 node nhưng node đó gánh hết. Ngược lại partition quá nhỏ/lẻ → overhead nhiều partition nhỏ. Fix: thêm time-bucket vào partition key (PART 3 Code C).

**4. Redis single-threaded — điều gì được loại bỏ, điều gì bị hy sinh?**

- **Loại bỏ**: **lock/mutex race condition trong core** — mỗi command chạy 1 lần, không xen giữa → check-and-decree/transaction từng key không cần row lock (khác PostgreSQL Lesson 15). Dùng epoll/kqueue I/O multiplexing.
- **Hy sinh**: **1 CPU core** xử lý command (throughput bị giới hạn bởi 1 thread) — Redis 6+ có **I/O threads** nhưng chỉ cho network I/O, command vẫn tuần tự. Kèm rủi ro: **Lua script dài/slow block toàn bộ event loop** (mọi command delay — xem SLOWLOG).

**5. Embedded vs referenced document trong MongoDB: khi nào dùng mỗi loại? 16MB limit ảnh hưởng quyết định ra sao?**

- **Embedded** (items lồng trong order): dùng khi **1-1-N** và **luôn đọc cùng nhau** → pre-joined read, 1 document read, bỏ JOIN. Ghi phức tạp/duplicate hơn nhưng đọc nhanh.
- **Referenced** (items ở collection riêng + reference): dùng khi **N-N**, data share nhiều nơi, hoặc **size không biên**.
- **16MB limit**: giới hạn cứng mỗi document (không mặc định 1MB) — order 10.000 items (bulk B2B) có thể vượt → driver/server reject `BSONObjectTooLarge` (code 10334, bọc thành `MongoWriteException`/`MongoCommandException`) → phải chuyển sang referenced (hoặc GridFS cho file lớn). Quyết định embed phải tính **growth rate** của doc, không chỉ kích thước hiện tại.

### B. Phân tích tình huống (3)

**1. Hot key: 90% traffic chạm cùng 1 partition/key. Triệu chứng monitoring + 3 cách fix kèm trade-off.**

- **Triệu chứng cụ thể**:
  - **Cassandra**: 1 node I/O ~100% (`nodetool tablehistograms`, per-partition size), node khác idle; latency read/write đuôi tăng.
  - **Redis**: `redis-cli --hotkeys` chỉ ra key hot; 1 slot/node quá tải (Cluster); latency p99 tăng trên hot path.
  - **MongoDB**: 1 shard nhận ~90% traffic (`sh.status()`, per-shard metrics), shard khác rảnh.
- **3 cách fix + trade-off**:
  1. **Split key** (Redis: tách `stock:42` thành nhiều key con `stock:42:0..N` rồi sum; Cassandra: thêm bucket suffix; Mongo: pre-split/hashed key) — phân tán traffic; **đổi lấy**: logic gộp tổng phức tạp hơn, có thể không atomic xuyên key con.
  2. **Local cache / replica read** (đọc từ local cache hoặc secondary) — giảm tải hot node; **đổi lấy**: consistency yếu hơn (stale read), cache invalidation thêm việc.
  3. **Redesign data model** (Mongo: đổi shard key → hashed; Cassandra: thêm time-bucket vào partition key; đổi access pattern) — triệt để nhất; **đổi lấy**: migration/re-shard đau khi data lớn, có thể mất range-query capability.

**2. Cache stampede + Redis fail (Black Friday): thiết kế degradation từng lớp (a) ngăn stampede, (b) Redis down, (c) 2 tầng không disagree.**

- **(a) Ngăn stampede**: key hot hết hạn đúng lúc nhiều request cùng rebuild:
  - **Lock refresh**: chỉ 1 request rebuild (`SET refresh:{key} EX 10 NX`), request khác **serve stale** chờ.
  - **Soft-TTL**: key TTL 10 phút + field "stale until"; khi stale → serve stale + 1 request refresh; hard TTL 30 phút.
  - **Probabilistic early refresh** + **TTL jitter** (tránh avalanche nhiều key cùng hết hạn).
- **(b) Redis down**:
  - **Circuit breaker**: open sau N lỗi liên tiếp → fail-fast thay vì timeout chồng; half-open probe thử lại định kỳ.
  - **Local semaphore**: giới hạn concurrency theo process — request **chờ** (queue) thay vì lỗi 500.
  - **Fallback nguồn**: đọc từ DB nguồn (PostgreSQL/MongoDB) với rate-limit; degraded mode trả stale/default.
- **(c) Không mất data khi 2 tầng disagree** (Redis confirm nhưng MongoDB chưa ghi — mất order nhưng stock đã trừ):
  - **Outbox pattern**: insert order + field `outbox: "PENDING"` trong **cùng 1 document** (atomic document-level); worker reconcile: order PENDING quá 5s mà không có Redis reservation → **hoàn stock**.
  - Hoặc **change stream MongoDB làm CDC** → fulfillment worker; **reconciliation job** định kỳ so sánh counter Redis vs số order MongoDB.
  - Ghi MongoDB *trước* rồi trừ Redis → oversell (chấp nhận không được); thứ tự đúng: Redis trừ atomic → insert order+outbox → reconcile.

**3. Cassandra secondary index: team tạo index rồi vẫn full-scan — sai ở đâu? Vì sao 2i Cassandra khác PostgreSQL?**

- **Sai ở đâu**: sai ở **cách phân tích access pattern** trước tiên — query `WHERE value > 40` là query **toàn cluster** (không theo partition key), index không cứu được. Index và query chỉ là triệu chứng.
- **Vì sao 2i Cassandra khác PostgreSQL**:
  - **PostgreSQL**: index là B-tree local theo table — planner dùng index để seek trực tiếp, không quét table (khi selectivity tốt).
  - **Cassandra**: secondary index **phân tán qua mọi node** — query vẫn phải **gom data từ toàn cluster** rồi filter trên coordinator → gần như **full-scan**; với data lớn = chậm.
  - **Fix đúng**: bỏ 2i → **denormalize**: tạo table riêng theo query (vd `high_value_by_device`) — Cassandra anti-pattern "query rồi mới design schema" bị trừng phạt; hoặc materialized view (có cạm bẫy write path 2 bảng khi node chết giữa chừng).

### C. Thiết kế hệ thống (2)

**1. Flash-sale + order history cho 5M user: chọn engine từng phần, data model, consistency, sơ đồ, failure mode + monitor.**

| Thành phần | Engine | Data model | Consistency |
|---|---|---|---|
| **Counter tồn kho** | **Redis** | `stock:{productId}` integer + TTL; atomic qua **Lua check-and-decrement** | Atomic theo key (single-thread + Lua); không cần quorum xuyên node |
| **Order (ghi)** | **MongoDB** | Document **embedded items**; `writeConcern: "majority"` | Document-level atomic (`findOneAndUpdate` claim `status:PENDING`); majority ack khi partition |
| **Order history (đọc)** | **MongoDB** (hoặc Redis cache-aside) | `find({customer_id}).sort({created_at:-1})` + index `(customer_id, created_at)` | `readConcern: majority` cho dữ liệu mới; cache-aside nếu chấp nhận stale |

- **Sơ đồ (text)**: `Client → API → Redis EVAL check-and-decrement (p99 <5ms) → còn hàng? insertOne(order + outbox PENDING, w:majority) → 201 → change stream/outbox → fulfillment worker`; hết hàng → `409 SOLD_OUT`. Ledger thanh toán (nếu có) → **PostgreSQL** (money phải đúng).
- **Failure mode + monitor**:
  - **Redis**: data loss (RDB-only) / `allkeys-lru` lặng lẽ xóa → monitor `evicted_keys`, `INFO keyspace`, bật AOF `everysec`; stampede → latency DB spike đúng TTL boundary.
  - **MongoDB**: replication lag → stale read → `db.printSecondaryReplicationInfo()`; shard hotspot → `sh.status()`; oversell/missed order → reconciliation job (outbox quá hạn).
  - **Cross**: Redis confirm nhưng Mongo crash → alert reconciliation `order PENDING > 5s`.

**2. Clickstream 10B events/tháng, retention 90 ngày, ngân sách 3 node/region: engine, partition key + bucket, RF & consistency đa-region, vì sao TTL, trade-off 3 node.**

- **Engine**: **Cassandra** — append-only, LSM write throughput cao, TTL tự purge, scale-out ngang.
- **Partition key + bucket**: `PRIMARY KEY ((device_id, bucket), event_time)` + `CLUSTERING ORDER BY (event_time DESC)`; **bucket = ngày** (hoặc tháng nếu partition quá nhỏ/lẻ — cân bằng: ngày → nhiều partition nhỏ, tháng → hotspot 1 device). Query "7 ngày của 1 device" = touch vài partition, không `ALLOW FILTERING`.
- **RF & consistency đa-region**: `NetworkTopologyStrategy`, **RF=2/region**; write `LOCAL_QUORUM` (2 node trong region ack), read `LOCAL_QUORUM` (nhất quán trong region, không chờ liên-region → latency thấp). Công thức `W + R > RF` (2+2 > 2 ✓ per region).
- **Vì sao TTL purge**: `default_time_to_live = 7776000` (90 ngày) — data tự hết hạn → **không cần DELETE job**, tránh **tombstone buildup** (tombstone tích tụ → đọc chậm dần; DELETE ghi marker phải bỏ qua khi đọc).
- **Trade-off 3 node/region**: RF=2 với 3 node → chỉ **1 spare** (hoặc RF=3 = mỗi node 1 replica, ít dư capacity); repair/compaction chạy cạnh data node (resource contention); **không dư node cho rolling upgrade an toàn** → chấp nhận risk cao hơn hoặc hạ RF/region; hotspot partition 1 node = **mất 1/3 dung lượng region**. Ưu tiên: bucket hợp lý + monitor per-partition size (`nodetool tablehistograms`).

### D. Bài tổng hợp (1)

**So sánh 3 engine cho session, ledger, log — polyglot persistence map; vì sao ledger không nên Redis, session không nên PostgreSQL (trừ khi...)?**

| Use case | Engine | Lý do | Failure mode phải monitor |
|---|---|---|---|
| **Session** | **Redis** | Sub-ms GET, TTL tự hết (`SET session:{sid} ... EX 1800`), không cleanup job; 5M user vừa RAM | Data loss window (RDB-only → crash mất session → user re-login, **chấp nhận được**); `allkeys-lru` xóa session → dùng `volatile-lru` hoặc tách instance |
| **Ledger** | **PostgreSQL** (hoặc MongoDB multi-doc txn Lesson 17) | Money phải đúng — **ACID**, strong consistency xuyên record, audit, ad-hoc query | WAL growth, lock contention dưới flash-sale (Lesson 15); nếu Mongo: transaction đa-document đắt |
| **Log / clickstream** | **Cassandra** | Append sequential (LSM) throughput cực cao, wide-row theo thời gian, TTL 90 ngày tự purge | Tombstone buildup, hotspot partition, repair không chạy → replica lệch, 2i full-scan |

- **Polyglot map**: SQL cho ledger, Redis cho session/cache/counter, Cassandra cho log — **chọn theo access pattern, không theo hype**; mỗi engine có failure mode riêng phải monitor.
- **Ledger KHÔNG nên Redis**: durability yếu (AOF `everysec` ≈ cửa sổ mất 1 giây, RDB mất từ snapshot cuối) — mất ghi tiền = incident không chấp nhận; dataset phải vừa RAM; không có transaction/audit strong như SQL. Session mất → re-login; **ledger mất → không bao giờ được**.
- **Session KHÔNG nên PostgreSQL (trừ khi...)**: connection pool pressure dưới 5M user × request rate, GET chậm hơn Redis (p99 ms vs <1ms), cần TTL cleanup job thủ công. **Trừ khi**: session = business data (phải bền vững 100%, cần transaction/audit, hoặc team 100% rành PG và chưa đủ scale) → PG/MongoDB hợp lý; hoặc Redis data loss window không chấp nhận được với use case đó.

---

## 2. Lab PART 10 — Gợi ý / Đáp án chi tiết + Rubric

### Lab 1 — Flash-sale engine (gần production)

**Ước lượng thời gian: 60–90 phút** (nếu đã chạy Code A trước: 45–60 phút)

**Mục tiêu**: tồn kho 1.000, 5.000 client đồng thời, **0 oversell**, Redis fail không sập service, order MongoDB khớp số sold.

**Gợi ý từng task:**

1. **Hoàn thiện Lua** (sửa BUGGY — hiện tại DECRBY không guard → stock xuống âm vô hạn):
   ```lua
   local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
   local qty = tonumber(ARGV[1])
   if stock >= qty then
     redis.call('DECRBY', KEYS[1], qty)
     return stock - qty
   else
     return -1
   end
   ```
   - Trả `-1` nếu hết hàng; **không** DECRBY khi `stock < qty`. Giữ atomic: GET + check + DECRBY trong **1 EVAL** (single-thread → không xen giữa).
   - Xử lý key biến mất do TTL: `GET or '0'` → nếu key hết hạn giữa chừng, script báo SOLD_OUT (hoặc set default an toàn) — **không** DECRBY âm vô hạn.

2. **Test race**: bắn 1.000 EVAL đồng thời trên stock=500 → assert `sold == 500`, `final_stock == 0`, không bao giờ `sold > 500`. Chạy lặp 10 lần → **0 oversell**.

3. **Fallback khi Redis down**:
   - **Local semaphore**: `p-limit`/counter in-process giới hạn N request xử lý đồng thời → request **chờ** (Promise queue) thay vì throw 500.
   - **Circuit breaker**: đếm lỗi nối tiếp; sau N lỗi → **open** (fail-fast trả degraded/queue), sau T giây → **half-open** cho 1 probe; thành công → **close**.
   - Bắt lỗi `redis.eval` → thay vì `throw e` nuốt request: chuyển sang semaphore + chờ Redis hồi (retry với backoff), hoặc trả `{ok:false, reason:"DEGRADED"}` tùy design — **không crash process**.

4. **Ghi MongoDB + outbox**: sau Redis trừ thành công:
   ```java
   // cùng 1 document — atomic document-level
   insertOne({ orderId, productId, qty, status: "PENDING", outbox: "PENDING", ... })
   ```
   - Worker reconcile: order `PENDING` quá 5s mà không có Redis reservation → hoàn stock; hoặc change stream MongoDB → fulfill.

**Test cases (bắt buộc pass):**

| Case | Setup | Expected |
|---|---|---|
| Race | 1.000 concurrent EVAL, stock=500 | `sold == 500`, `sold_out == 500`, `final_stock == 0` |
| TTL hết hạn giữa chừng | set TTL 2s, sleep, bắn buy | key mất → SOLD_OUT an toàn, **không** DECRBY âm |
| Redis restart/stop | `docker stop redis` giữa chừng | fallback kick in, service vẫn trả lời, **không crash** |
| Outbox khớp | sau 1000 buy thành công | số order MongoDB == sold |

**Acceptance**: **0 oversell trong 10 lần chạy**; Redis stop → service vẫn trả lời; order MongoDB khớp số sold.

**Extension**: fulfill async bằng **Redis Streams** — `XADD order:jobs`, consumer group `XREADGROUP`, `XACK` sau xử lý; PEL giữ message chưa ack → crash-safe.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | Lua guard `stock >= qty` (không DECRBY âm); race test `sold == 500` × 10 lần = 0 oversell; TTL-expired → SOLD_OUT an toàn; Redis down → fallback trả lời, không crash; order MongoDB khớp sold; outbox `PENDING` trong cùng document |
| **Performance** | 2/6 | Check tồn kho = **1 EVAL/round-trip** (không GET rồi DECR tách); 5.000 concurrent không timeout; semaphore giới hạn concurrency hợp lý (không queuing không giới hạn → OOM); circuit breaker không flap (cooldown half-open) |
| **Code quality** | 2/6 | Lua có comment KEYS/ARGV; error path phân biệt SOLD_OUT vs DEGRADED; không `throw e` nuốt request; outbox atomic (cùng document, không 2 write); config (N lỗi, TTL, semaphore limit) ở 1 chỗ |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc** — 1 oversell = fail lab (đúng acceptance "0 oversell trong 10 lần chạy").

---

### Lab 2 — Cassandra schema cho IoT

**Ước lượng thời gian: 45–70 phút** (cần container Cassandra; nếu chỉ đọc CQL + viết script: 30–45 phút)

**Mục tiêu**: 500M events/ngày, query theo device + 7 ngày **không** `ALLOW FILTERING`; RF/consistency 3 region; demo anti-pattern 2i.

**Gợi ý từng task:**

1. **Thiết kế lại schema** (thay schema sai `id uuid PRIMARY KEY`):
   ```sql
   CREATE TABLE events_by_device_by_date (
     device_id    uuid,
     bucket       date,
     event_time   timestamp,
     metric       text,
     value        double,
     PRIMARY KEY ((device_id, bucket), event_time)
   ) WITH CLUSTERING ORDER BY (event_time DESC)
     AND default_time_to_live = 7776000;  -- 90 ngày
   ```
   - Query `WHERE device_id=? AND bucket=? AND event_time > ?` → chỉ chạm partition key + clustering → **không** `ALLOW FILTERING`.

2. **Chọn bucket**:
   - **Ngày**: partition nhỏ, nhiều partition (1M device → hàng triệu partition nhỏ lẻ) — overhead metadata, nhưng ít hotspot.
   - **Tháng**: ít partition hơn, nhưng 1 device 1 tháng = partition lớn → hotspot + repair chậm.
   - **Cân bằng**: **ngày** là mặc định cho query 7 ngày (touch ≤ 7 partition); nếu partition quá nhỏ/lẻ → **tuần** hoặc tháng. Lý do: query 7 ngày → bucket ngày = 7 partition lookup, hợp lý.

3. **RF & consistency 3 region**:
   ```sql
   CREATE KEYSPACE iot WITH replication =
     {'class': 'NetworkTopologyStrategy', 'region1': 2, 'region2': 2, 'region3': 2};
   ```
   - Write `LOCAL_QUORUM` (2 node trong region ack — RF=2 → QUORUM=1? **RF=2 → QUORUM = ⌈2/2⌉ = 1… lưu ý**: với RF=2, QUORUM=1; nếu muốn 2 node ack dùng `ALL` hoặc RF=3 → QUORUM=2. Bài gợi ý RF=2/region + LOCAL_QUORUM — giải thích: LOCAL_QUORUM với RF=2 = 1 node ack per region (nhanh, nhất quán trong region); nếu cần an toàn hơn → RF=3 + LOCAL_QUORUM=2).
   - Read đa-region: `LOCAL_QUORUM` — đọc 2 node trong region hiện tại, **không chờ** region khác → latency thấp, nhất quán trong region. `W + R > RF` kiểm tra: RF=2, W=QUORUM(1), R=QUORUM(1) → 1+1 > 2? **không** → với RF=2 cần W=2 (ALL) hoặc R=ALL để overlap — giải thích trade-off này trong bài nộp.

4. **Demo anti-pattern**: tạo index trên `value` rồi `SELECT ... WHERE value > 40` → tracing (`TRACING ON`) thấy **full-scan cluster** → thay bằng table riêng:
   ```sql
   CREATE TABLE high_value_by_device (
     device_id uuid, bucket date, event_time timestamp, value double,
     PRIMARY KEY ((device_id, bucket), event_time)
   ) WITH default_time_to_live = 7776000;
   -- ghi song song khi value > 40 (denormalize)
   ```

**Test cases:**

- `nodetool status`: distribution đều, node lệch **< 15%** (số minh họa).
- Query chính: **không** `ALLOW FILTERING`.
- So sánh latency: query chuẩn (ms) vs `ALLOW FILTERING` (giây, cluster-dependent).
- `nodetool tablestats`: partition size hợp lý, thấy expiry (TTL purge hoạt động).

**Acceptance**: không `ALLOW FILTERING` trong query chính; partition size hợp lý; TTL purge hoạt động; giải thích được chọn bucket + RF.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | Schema đúng `((device_id, bucket), event_time)` + CLUSTERING DESC; query 7 ngày không ALLOW FILTERING; TTL 90 ngày set; demo 2i cho thấy full-scan qua tracing; table `high_value_by_device` thay thế hoạt động |
| **Performance** | 2/6 | Query chuẩn trả trong **ms** (1 vài partition); distribution đều < 15% lệch; bucket được chọn có lý do (7 partition cho 7 ngày, không partition vô hạn); LOCAL_QUORUM không chờ liên-region |
| **Code quality** | 2/6 | CQL có comment giải thích partition vs clustering; giải thích được vì sao 2i Cassandra ≠ PostgreSQL; ghi chú W+R>RF; naming table theo query pattern (`events_by_device_by_date`); không để `ALLOW FILTERING` trong production query |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc**: query chính **không** `ALLOW FILTERING`.

---

### Lab 3 — MongoDB order service (Java 17)

**Ước lượng thời gian: 60–90 phút** (đã có Code B làm mẫu: 45–60 phút)

**Mục tiêu**: embedded vs referenced, claim atomic, aggregation top-seller, chọn shard key.

**Gợi ý từng task:**

1. **Embedded vs referenced**:
   - Order 1–100 items → **embedded** (luôn đọc cùng nhau, 1 document read).
   - Order 10.000 items (bulk B2B) → có thể **> 16MB** → server reject `BSONObjectTooLarge` (code 10334, driver bọc `MongoWriteException`) → chuyển **items sang collection riêng** (referenced: `order_id` ref).
   - **Quy tắc**: embedded khi 1-1-N + luôn đọc cùng nhau + size có biên; referenced khi N-N hoặc size không biên.

2. **Claim atomic** (giữ nguyên Code B): `findOneAndUpdate` filter `Filters.and(eq("_id", orderId), eq("status","PENDING"))` + `Updates.set("status","CLAIMED")` + `returnDocument(AFTER)`. 50 thread claim 10 đơn → đúng **10 winner**; worker đến sau thấy status ≠ PENDING → filter không khớp → `null`.

3. **Aggregation top-seller** (đã có snippet): `unwind("$items")` → `group("$items.sku", sum("sold","$items.qty"))` → `sort(desc("sold"))` → `limit(5)`.

4. **Shard key cho `orders`** — giải thích trade-off:
   - **Hashed `customer_id`**: phân tán đều (hết hotspot), đọc theo customer OK; **mất** range query theo customer_id theo thứ tự (không còn sort tự nhiên).
   - **Ranged `created_at`**: query range thời gian OK ("đơn tuần này"); nhưng ghi dồn vào **shard cuối** (hotspot — ObjectId tăng dần cũng hotspot).
   - **Khuyến nghị**: hashed `customer_id` cho read-heavy theo customer; composite nếu cần cả 2 (vd hashed customer + zone). Viết đoạn giải thích cho team.

**Test cases (bắt buộc):**

| Case | Expected |
|---|---|
| Concurrent claim 50 thread / 10 đơn | `claimed == 10`, `stillPending == 0`, **không** đơn nào 2 `claimed_by` |
| Insert doc > 16MB | lỗi `BSONObjectTooLarge` (10334) / `MongoWriteException` |
| Aggregation top-seller | top 5 SKU đúng với dataset seed |

**Acceptance**: 3/3 test pass; viết được 1 đoạn giải thích chọn shard key cho team.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | Claim: 10/10 winner, không trùng `claimed_by`; 16MB → reject đúng lỗi; aggregation top-5 đúng; embedded doc đọc 1 lần không JOIN; giải thích embedded vs referenced có case 10k items |
| **Performance** | 2/6 | Đọc "đơn của tôi" = **1 document read** (không COLLSCAN nặng, có index `customer_id`); claim dùng conditional update (không SELECT FOR UPDATE giữ lock lâu); aggregation có `$limit` sớm, không phình RAM; 50 thread không timeout (latch 30s) |
| **Code quality** | 2/6 | `findOneAndUpdate` + filter PENDING (pattern claim đúng); tách embedded/referenced có lý do size; shard key trade-off viết được cho team; naming rõ (`OrderService`, filter `status`); expected output khớp comment |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc**: 3/3 test pass — đặc biệt claim không trùng.

---

## 3. Bảng tổng hợp thời gian lab

| Lab | Stack | Ước lượng | Phụ thuộc |
|---|---|---|---|
| Lab 1 — Flash-sale engine | Node.js + ioredis + MongoDB | **60–90 phút** | Đã chạy Code A → 45–60 phút; cần Redis + Mongo containers |
| Lab 2 — Cassandra schema IoT | CQL + cqlsh/nodetool | **45–70 phút** (chỉ đọc+script: 30–45) | Cần container Cassandra; demo tracing cần cluster |
| Lab 3 — MongoDB order service | Java 17 + mongodb-driver-sync | **60–90 phút** | Đã có Code B → 45–60 phút; Maven + Mongo |
| **Tổng 3 lab** | | **~3–5 giờ** | Lesson ước tính 90–120 phút **chưa gồm full lab** — làm Lab 1 (nền, 1–1.5h) + đọc rubric 2 lab còn lại nếu short on time |

**Khuyến nghị thứ tự**: Lab 1 (Lua atomic + fallback, cốt lõi bài) → Lab 3 (Code B đã có mẫu, nhanh) → Lab 2 (Cassandra, cần container, làm sau nếu có thời gian).

---

## 4. Đáp án nhanh — Self-check (PART 13–14)

### PART 13 — Flashcards (8 câu)

| # | Câu hỏi | Đáp án nhanh |
|---|---|---|
| Q1 | CAP theorem + PACELC? | CAP: khi Partition → chọn C hay A (P là mặc định). PACELC: cả khi mạng tốt vẫn trade **Latency vs Consistency** (Else) — giải thích `w:1` vs `w:majority`, `LOCAL_QUORUM`. |
| Q2 | BASE khác ACID? | ACID: commit = điểm chắc chắn (atomic/consistent/isolated/durable). BASE: basically available + **soft state** + **eventually** consistent — replica lag, "sớm muộn cũng đúng", không commit xuyên node (trừ khi mua transaction đắt — Lesson 17). |
| Q3 | LSM-tree write path? | Write → **memtable** (RAM sorted) → flush → **SSTable** (immutable) → **compaction** gộp/drop tombstone. Đọc check nhiều SSTable → **Bloom filter** skip. Trade: ghi sequential nhanh vs read/write amplification. |
| Q4 | RF=3, QUORUM ack mấy node? LOCAL_QUORUM khi nào? | QUORUM = ⌈3/2⌉ = **2 node**. `W+R>RF` (2+2>3) → đọc thấy ghi mới nhất. LOCAL_QUORUM = 2 node **trong region hiện tại** → đa-region: nhất quán trong region, không chờ liên-region. |
| Q5 | Redis RDB vs AOF — data loss window? | RDB: mất từ snapshot cuối (có thể nhiều phút). AOF `always`: ~0 (mỗi command fsync, chậm). AOF `everysec`: **≤ ~1 giây**. Bật cả 2 = an toàn nhất. |
| Q6 | Shard key hashed vs ranged? | **Ranged**: range query tốt nhưng ghi dồn shard cuối (hotspot — ObjectId tăng dần). **Hashed**: phân tán đều, hết hotspot nhưng **không** query range (mất thứ tự). |
| Q7 | Penetration vs stampede vs avalanche? | **Penetration**: key *không tồn tại* → luôn miss → fix: negative cache/bloom. **Stampede**: key *hết hạn* nhiều request cùng rebuild → fix: lock/soft-TTL. **Avalanche**: *nhiều key cùng hết hạn một lúc* → fix: TTL jitter. |
| Q8 | Document 16MB → hệ quả design? | Giới hạn cứng **16MB/document** (không mặc định 1MB) → không embed vô hạn (order 10k items) → tách referenced; tính **growth rate** trước khi embed; array lớn = nguy cơ vượt. |

### PART 14 — Checklist tự đánh giá (8 mục)

| # | Checklist | Cách tự kiểm nhanh |
|---|---|---|
| 1 | Giải thích CAP với ví dụ 3 engine | MongoDB CP (`w:majority` từ chối ghi khi mất majority); Cassandra AP (tunable, `W=ONE` vẫn ghi); Redis atomic theo key (single-thread) — không phải CP/AP distributed truyền thống. |
| 2 | Viết Lua flash-sale không oversell + vì sao single-thread atomic | Lua `if stock >= qty then DECRBY` trong 1 EVAL; atomic = single-thread event loop không xen; MULTI chỉ atomic trong 1 node, **không cross-slot** (CROSSSLOT — dùng hash tag `{user}`). |
| 3 | Cassandra schema không ALLOW FILTERING cho "device + 7 ngày" | `PRIMARY KEY ((device_id, bucket), event_time)` + `CLUSTERING ORDER BY (event_time DESC)` — WHERE chạm đúng partition + clustering key. |
| 4 | Bảng trade-off 4 engine từ memory | PG: ACID/JOIN, write bottleneck; Mongo: doc bỏ JOIN, 16MB + shard key; Cassandra: write LSM cao, query-first + ops repair; Redis: sub-ms, data loss window + RAM. |
| 5 | 3 failure mode/engine + phát hiện | Mongo: hotspot (`sh.status`), replication lag (`printSecondaryReplicationInfo`), OOM aggregation (`currentOp`); Cassandra: tombstone (`tablestats`), hotspot partition (`tablehistograms`), repair (`nodetool repair`); Redis: stampede (latency spike), allkeys-lru (`evicted_keys`), Lua block (`SLOWLOG`). |
| 6 | Lab 1 pass: 0 oversell × 10 + fallback | Race test `sold == 500` không vượt; Redis stop → semaphore + circuit breaker trả lời, không crash; order MongoDB khớp sold. |
| 7 | 11 câu PART 12 không cần đáp án | 5 hiểu biết + 3 tình huống + 2 thiết kế + 1 tổng hợp — xem §1 trên; tự chấm bằng cách giải thích được *tại sao*. |
| 8 | Polyglot map session/ledger/log + vì sao ledger không Redis | Session→Redis (TTL, sub-ms, mất re-login OK); ledger→PG (ACID, audit, mất tiền không OK — AOF everysec ≈ 1s window); log→Cassandra (append LSM + TTL). |

---

*File answer key này chỉ phục vụ đối chiếu sau khi tự làm — KHÔNG dán đáp án vào bài trước khi thử.*
