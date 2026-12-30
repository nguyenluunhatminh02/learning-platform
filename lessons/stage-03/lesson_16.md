# Lesson 16 — NoSQL Databases: MongoDB, Cassandra, Redis
## Khi SQL Quá Chậm, Chọn Cơ Sở Dữ Liệu Theo Hình Dạng Dữ Liệu

> **Stage 3 — Database Engineering | Module: Database Engineering | Lesson 16**
> Bài trước: [Lesson 15 — SQL Query Optimization and Indexing](lesson_15.html)
> Bài sau: [Lesson 17 — Database Transactions and ACID Properties](lesson_17.html)
> Thời lượng ước tính: 90–120 phút · Ngôn ngữ: Tiếng Việt · Code: Java 17 + TypeScript/Node.js

---

## PART 1 – Learning Objectives

### Tên bài
**"NoSQL Databases: MongoDB, Cassandra, Redis — Khi SQL Quá Chậm, Chọn CSDL Theo Hình Dạng Dữ Liệu"**

### Mục tiêu học tập
Sau bài này, bạn sẽ:

1. **Giải thích CAP theorem và BASE** là gì, tại sao NoSQL tồn tại — không phải vì "SQL chậm" mà vì *một số access pattern bị dữ liệu kiểu row+join bóp nghẹt*.
2. **Phân biệt 4 family NoSQL** (document, column-family, key-value, graph) bằng hai thứ: *data model* và *query pattern* — chứ không bằng marketing.
3. **Viết CRUD thực tế**: MongoDB bằng Java 17 driver (`mongodb-driver-sync`), Redis bằng Node.js/TypeScript (kèm Lua script atomic), và đọc/hiểu CQL của Cassandra.
4. **Thiết kế partition key và replication strategy** — chọn sai partition key là chọn sai kiến trúc, không phải chọn sai "cấu hình".
5. **Nhận ra khi nào KHÔNG dùng NoSQL** — bao gồm cả khi nên quay lại PostgreSQL.

### Prerequisites
- **Lesson 15** (SQL Query Optimization and Indexing): indexing, query plan, EXPLAIN — bạn đã biết "tối ưu từ bên trong" đi tới đâu.
- SQL cơ bản: JOIN, WHERE, GROUP BY, transaction.
- Khái niệm replication, durability, WAL.

### Liên hệ bài trước / bài sau
- **Bài 15** tối ưu SQL từ bên trong (index, plan, stats). **Bài 16** đổi câu hỏi: *nếu truy vấn vượt qua mọi khả năng của index thì sao?* — câu trả lời thường nằm ở **data model**, không ở thêm index.
- **Bài 17** (ACID/Transactions) cho thấy **cái giá** của việc bỏ ACID: khi nào bạn cần multi-document transaction trong MongoDB, và tại sao nó đắt.

---

## PART 2 – Problem First

### Scenario production: Flash-sale e-commerce (Shopee-style) trong "Ngày Đôi"

Hãy tưởng tượng ngày 11/11 (hoặc "Ngày Đôi") của một sàn thương mại điện tử:

- **200.000 giao dịch/phút** ghi vào bảng `orders` trên **PostgreSQL**.
- Sản phẩm flash-sale: tồn kho 1.000 cái, **50.000 người bấm mua trong 3 giây**.

**Symptom thực tế (tuần tự xuất hiện):**

1. **Lock contention trên inventory row**: mọi giao dịch muốn `UPDATE inventory SET stock = stock - 1 WHERE product_id = 42` — cùng 1 row, mọi transaction phải xếp hàng chờ row lock. Tốc độ ghi bị *serialize* theo 1 row.
2. **WAL phình**: mỗi transaction ghi WAL; 200k txn/phút → WAL grow nhanh, checkpoint không kịp, replication lag.
3. **Replication lag 8 giây**: standby跟不上 primary; đọc từ replica trả về tồn kho *đã hết* → khách "mua được" nhưng không có hàng.
4. **Trang "Đơn hàng của tôi" timeout**: `SELECT * FROM orders o JOIN order_items i ON ... JOIN products p ...` — 3 JOIN trên bảng hàng triệu dòng, dù có index vẫn phải回表 (random I/O) quá nhiều.

**DBA đề xuất: thêm index.** Nhưng:
- Index trên `orders(customer_id, created_at)` giúp phần list, **không cứu được lock contention trên inventory row**.
- Index **không giảm WAL**, không giảm replication lag.
- Bài 15 đã hết "lượt tối ưu": query plan đã optimal, index đã đủ, stats đã update — **vấn đề nằm ở hình dạng dữ liệu, không ở truy vấn**.

### Câu hỏi mở

> *Chúng ta đang buộc dữ liệu vào một hình dạng (row + JOIN) không hợp với access pattern. Nếu thiết kế lại data model từ đầu bằng NoSQL — chọn engine nào cho từng phần?*

**3 ứng viên gợi mở:**

| Phần của hệ thống | Ứng viên | Vì sao |
|---|---|---|
| Đơn hàng (order + items) | **MongoDB** | Order là 1 document lồng items → đọc "đơn của tôi" = 1 document read, bỏ JOIN |
| Log events (append-only, theo thời gian) | **Cassandra** | Wide-row theo thời gian, write throughput cao, TTL tự purge |
| Session / flash-sale counter | **Redis** | Counter + TTL + atomic Lua, latency < 5ms (số minh họa) |

Bài này sẽ trả lời: **chọn bằng gì, tại sao, và cái giá của mỗi lựa chọn.**

---

## PART 3 – Runnable Code First

### Code A — TypeScript/Node.js + Redis: Flash-sale counter an toàn

**Vấn đề**: 50.000 request mua hàng đồng thời, chỉ bán đúng 1.000. Dùng `DECR` rời rạc → race condition bán vượt tồn kho.

**Giải pháp**: Lua script — Redis thực thi Lua **nguyên tử trên 1 key** (single-threaded event loop), nên check-and-decrement không bị xen giữa.

#### Chuẩn bị

```bash
docker run -d -p 6379:6379 --name redis7 redis:7
mkdir flashsale && cd flashsale
npm init -y
npm i ioredis
```

#### Source — `flashsale.ts`

```typescript
import Redis from "ioredis";

const redis = new Redis({ host: "127.0.0.1", port: 6379 });

const STOCK_KEY = "stock:product:42";
const INITIAL_STOCK = 1000;
const CONCURRENT_BUYERS = 1500; // nhiều hơn stock để chứng minh không oversell

// Lua: atomic check-and-decrement.
// KEYS[1] = stock key; ARGV[1] = quantity cần mua.
// Trả về: stock còn lại nếu OK, -1 nếu hết hàng.
const CHECK_AND_DECREMENT = `
local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
local qty = tonumber(ARGV[1])
if stock >= qty then
  redis.call('DECRBY', KEYS[1], qty)
  return stock - qty
else
  return -1
end
`;

async function buyOne(userId: number): Promise<"OK" | "SOLD_OUT"> {
  // EVALSHA/EVAL: chạy script trên server — không round-trip logic về client
  const remaining = (await redis.eval(
    CHECK_AND_DECREMENT, 1, STOCK_KEY, "1"
  )) as number;
  return remaining >= 0 ? "OK" : "SOLD_OUT";
}

async function main() {
  // 1. Khởi tạo tồn kho
  await redis.set(STOCK_KEY, INITIAL_STOCK);
  console.log(`stock initialized = ${INITIAL_STOCK}`);

  // 2. 1500 buyer đồng thời
  const results = await Promise.all(
    Array.from({ length: CONCURRENT_BUYERS }, (_, i) => buyOne(i))
  );

  const sold = results.filter((r) => r === "OK").length;
  const soldOut = results.filter((r) => r === "SOLD_OUT").length;
  const finalStock = await redis.get(STOCK_KEY);

  console.log(`sold = ${sold}, sold_out = ${soldOut}, final_stock = ${finalStock}`);
  // Expected:
  // sold = 1000, sold_out = 500, final_stock = 0
  // → KHÔNG BAO GIỜ oversell (sold không vượt 1000)

  // 3. TTL: flash-sale hết hạn sau 60 giây → key tự xóa, không rác
  await redis.expire(STOCK_KEY, 60);
  const ttl = await redis.ttl(STOCK_KEY);
  console.log(`ttl = ${ttl}s (expected <= 60)`);

  redis.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

#### Cách chạy

```bash
npx tsx flashsale.ts
# nếu chưa có tsx: npm i -D tsx
```

#### Expected output

```
stock initialized = 1000
sold = 1000, sold_out = 500, final_stock = 0
ttl = 60s (expected <= 60)
```

#### Giải thích từng bước

1. **Connection**: `new Redis(...)` mở 1 TCP connection tới Redis 7. ioredis tự reconnect, nhưng script này ngắn gọn nên disconnect ở cuối.
2. **Lua `EVAL`**: thay vì `GET` rồi `DECR` (2 command → 2 moment, client khác có thể chen giữa), ta gửi 1 script. Redis **single-threaded**: script chạy không xen với command khác → check và decrement là 1 atomic unit. Đây là bản chất "atomicity theo document/command" của Redis — khác hẳn row lock của PostgreSQL (Lesson 15).
3. **Pipeline không cần ở đây**: mỗi buyer chỉ 1 EVAL; nhưng nếu cần SET + EXPIRE khởi tạo, dùng `pipeline` để giảm RTT.
4. **TTL**: `EXPIRE` đặt thời gian sống — flash-sale key tự hủy, tránh key rác tích tụ.

#### Cách kiểm chứng

```bash
# terminal 2: xem mọi command server nhận (MONITOR)
redis-cli MONITOR

# terminal 3: bắn 100 request nữa, thấy EVAL liên tục
redis-cli EVAL "return redis.call('GET', KEYS[1])" 1 stock:product:42
```

**Bài học**: *atomicity ở đây đến từ single-thread + Lua, không từ transaction journal.* Redis không có WAL như PostgreSQL — đó là trade-off Part 9.

---

### Code B — Java 17 + MongoDB: Đơn hàng dạng embedded document

**Vấn đề**: `orders` + `order_items` JOIN mỗi khi đọc "đơn của tôi".

**Giải pháp**: document lồng items — **pre-joined read**. Claim đơn hàng bằng `findOneAndUpdate` với filter `status: "PENDING"` — atomicity **document-level**, không cần `SELECT FOR UPDATE`.

#### Chuẩn bị

```bash
docker run -d -p 27017:27017 --name mongo7 mongo:7
mkdir order-service && cd order-service
```

`pom.xml` (thành phần chính):

```xml
<dependency>
  <groupId>org.mongodb</groupId>
  <artifactId>mongodb-driver-sync</artifactId>
  <version>5.1.0</version>
</dependency>
```

#### Source — `OrderService.java` (Java 17)

```java
import com.mongodb.client.*;
import com.mongodb.client.model.*;
import org.bson.Document;
import org.bson.conversions.Bson;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

public class OrderService {

    static final String URI = "mongodb://localhost:27017";
    static final String DB = "ecommerce";
    static final String COLL = "orders";

    public static void main(String[] args) throws Exception {
        try (MongoClient client = MongoClients.create(URI)) {
            MongoDatabase db = client.getDatabase(DB);
            MongoCollection<Document> orders = db.getCollection(COLL);
            orders.drop();

            // 1. Seed 10 đơn PENDING — mỗi đơn lồng items (embedded)
            for (int i = 0; i < 10; i++) {
                Document order = new Document()
                        .append("_id", "order-" + i)
                        .append("customer_id", "cust-" + (i % 3))
                        .append("status", "PENDING")
                        .append("total", 100_000 + i)
                        .append("items", List.of(
                                new Document("sku", "SKU-A").append("qty", 2).append("price", 50_000),
                                new Document("sku", "SKU-B").append("qty", 1).append("price", 25_000)
                        ));
                orders.insertOne(order);
            }
            System.out.println("seeded 10 PENDING orders");

            // 2. Đọc "đơn của tôi" — KHÔNG có JOIN, 1 document read
            Bson byCustomer = Filters.eq("customer_id", "cust-1");
            Document one = orders.find(byCustomer).first();
            System.out.println("read without JOIN: " + one.toJson());

            // 3. 30 worker song song claim 10 đơn — mỗi đơn chỉ claim 1 lần
            AtomicInteger claimedTotal = new AtomicInteger();
            Map<String, String> winner = new ConcurrentHashMap<>();
            ExecutorService pool = Executors.newFixedThreadPool(30);
            CountDownLatch latch = new CountDownLatch(30);

            for (int w = 0; w < 30; w++) {
                final int workerId = w;
                pool.submit(() -> {
                    try {
                        String orderId = "order-" + (workerId % 10);
                        // Atomic: filter status=PENDING rồi update — ai update được trước thắng
                        Bson filter = Filters.and(
                                Filters.eq("_id", orderId),
                                Filters.eq("status", "PENDING")
                        );
                        Bson update = Updates.combine(
                                Updates.set("status", "CLAIMED"),
                                Updates.set("claimed_by", "worker-" + workerId)
                        );
                        Document after = orders.findOneAndUpdate(
                                filter, update,
                                new FindOneAndUpdateOptions().returnDocument(ReturnDocument.AFTER)
                        );
                        if (after != null && "CLAIMED".equals(after.getString("status"))) {
                            winner.putIfAbsent(orderId, "worker-" + workerId);
                            claimedTotal.incrementAndGet();
                        }
                    } catch (Exception e) {
                        e.printStackTrace();
                    } finally {
                        latch.countDown();
                    }
                });
            }
            latch.await(30, TimeUnit.SECONDS);
            pool.shutdown();

            // 4. Kiểm chứng
            long stillPending = orders.countDocuments(Filters.eq("status", "PENDING"));
            long claimed = orders.countDocuments(Filters.eq("status", "CLAIMED"));
            System.out.println("claimed=" + claimed + " (expected 10), stillPending="
                    + stillPending + " (expected 0)");
            System.out.println("total successful claims=" + claimedTotal.get()
                    + " (expected 10 — không có đơn nào bị claim 2 lần)");
            // Expected: claimed=10, total successful claims=10
            // → findOneAndUpdate trả null cho các worker đến sau: mỗi đơn đúng 1 winner

            // 5. Document quá 16MB bị MongoDB reject (xem PART 8)
            System.out.println("done");
        }
    }
}
```

#### Cách chạy

```bash
mvn -q compile exec:java -Dexec.mainClass=OrderService
# (kèm plugin exec-maven-plugin trong pom, hoặc biên dịch rồi chạy java -cp target/classes:... OrderService)
```

#### Expected output

```
seeded 10 PENDING orders
read without JOIN: { "_id": "order-1", "customer_id": "cust-1", "status": "PENDING", ... }
claimed=10 (expected 10), stillPending=0 (expected 0)
total successful claims=10 (expected 10 — không có đơn nào bị claim 2 lần)
done
```

#### Giải thích từng bước

1. **Embedded document**: `items` là mảng con trong `order` → đọc đơn hàng = **1 document read**, không JOIN. Đây là "pre-joined read": bạn *trả giá* bằng cách duplicate/thiết kế lại cấu trúc, để *đọc nhanh*.
2. **`findOneAndUpdate` với filter `status: "PENDING"`**: MongoDB thực thi filter + update **nguyên tử trên 1 document** (trên cùng 1 document, không cần transaction đa-document — đó là Lesson 17). Worker đến sau thấy `status != PENDING` → filter không khớp → trả `null`.
3. **So sánh với Lesson 15**: `SELECT ... FOR UPDATE` trong PostgreSQL cũng làm được, nhưng phải giữ row lock trong transaction; ở MongoDB ta dùng *conditional update* — pattern "claim" phổ biến cho job queue.

#### Cách kiểm chứng

```bash
mongosh ecommerce --eval 'db.orders.find({status:"CLAIMED"}, {_id:1, claimed_by:1}).toArray()'
# mỗi _id xuất hiện đúng 1 lần

mongosh ecommerce --eval 'db.orders.find({customer_id:"cust-1"}).explain("executionStats")'
# stage = IXSCAN hoặc COLLSCAN trên collection nhỏ — không có "JOIN" stage
```

---

### Code C — CQL snippet: partition clustering (Cassandra)

Không bắt buộc chạy (cần container Cassandra), nhưng **đọc để hiểu query model**:

```sql
-- keyspace: 1 keyspace = 1 "database" với replication strategy riêng
CREATE KEYSPACE IF NOT EXISTS iot
  WITH replication = {'class': 'NetworkTopologyStrategy', 'replication_factor': 3};

USE iot;

-- Query pattern TRƯỚC khi design schema:
--   "Lấy 7 ngày data của 1 device, mới nhất trước"
-- → partition key = device_id + time_bucket, clustering key = event_time DESC
CREATE TABLE events_by_device_by_date (
  device_id    uuid,
  bucket       date,          -- partition key (kèm device_id)
  event_time   timestamp,
  metric       text,
  value        double,
  PRIMARY KEY ((device_id, bucket), event_time)
) WITH CLUSTERING ORDER BY (event_time DESC)
  AND default_time_to_live = 7776000;  -- 90 ngày, TTL tự purge

-- Write: append-only, coordinator ghi tới RF node
INSERT INTO events_by_device_by_date
  (device_id, bucket, event_time, metric, value)
VALUES (uuid(), '2026-12-21', toTimestamp(now()), 'temp', 36.5);

-- Read: partition lookup — KHÔNG cần ALLOW FILTERING,
-- vì WHERE chỉ chạm partition key + clustering key
SELECT event_time, metric, value
FROM events_by_device_by_date
WHERE device_id = uuid() AND bucket = '2026-12-21'
ORDER BY event_time DESC LIMIT 100;
```

**Chú thích từng bước:**
- `PRIMARY KEY ((device_id, bucket), event_time)`: ngoặc kép = **partition key** (hash phân tán data ra ring), ngoặc đơn = **clustering key** (thứ tự trong 1 partition).
- `default_time_to_live`: dữ liệu tự hết hạn — không cần `DELETE` (tránh tombstone, xem PART 8).
- Query có `WHERE` trên đúng partition key → Cassandra chỉ đọc **1 node** (và replica), không quét cluster.

---

## PART 4 – First Principles Explanation

### CAP theorem — tại sao "P" luôn có mặt trong production

**CAP (Gilbert & Lynch 2002, từ ý tưởng Brewer 2000)**: trong một distributed system, khi **Partition** xảy ra (mạng đứt giữa các node), bạn chỉ còn 2 lựa chọn:

- **C (Consistency)**: mọi node thấy cùng 1 dữ liệu tại cùng thời điểm (linearizable).
- **A (Availability)****: mọi request nhận được response (không lỗi), dù node cũ chưa sync.

**P không phải lựa chọn** — partition là *mặc định* của distributed system (mạng luôn có thể đứt: switch chết, GC pause, cable cắt). Nên câu hỏi thực tế là: *khi partition xảy ra, bạn chọn C hay A?*

- **CP**: MongoDB với `writeConcern: majority` + `readConcern: majority` — ghi chỉ ack khi đa số replica nhận; khi partition, node không đủ majority → **từ chối ghi** (hy sinh availability).
- **AP**: Cassandra mặc định có thể ghi vào node sống dù thiếu replica (tunable — bạn hạ `QUORUM` xuống `ONE`); Dynamo-style (DynamoDB, Riak) ưu tiên availability.
- **CA**: chỉ có ý nghĩa khi **không distributed** (single-node PostgreSQL) — trong distributed world, "CA" gần như là overclaim.

**Oversimplification cần nói rõ**: CAP mô tả *khi có partition*, nhưng phần lớn thời gian mạng *hoạt động tốt*. **PACELC (Abadi 2012)** bổ sung: **Else** (khi không partition) bạn vẫn trade **Latency vs Consistency** — đó là lý do Cassandra có `LOCAL_QUORUM` (consistency cao trong region, latency thấp), và vì sao bạn chọn `w:1` (nhanh, dễ mất dữ liệu) hay `w:majority` (chậm hơn, an toàn hơn).

### BASE vs ACID

| | ACID (SQL) | BASE (NoSQL phân tán) |
|---|---|---|
| Ý nghĩa | Atomic, Consistent, Isolated, Durable | **B**asically **A**vailable, **S**oft state, **E**ventually consistent |
| "Mềm" ở đâu | Transaction commit là điểm không vênh | Replica có log/clock riêng → **replication lag** → đọc có thể thấy bản cũ |
| Khi nào cần | Ledger, payment, mọi thứ phải đúng | Cache, counter, log, catalog — chấp nhận "sớm muộn cũng đúng" |

**"Soft state"** = trạng thái có thể thay đổi mà không cần input mới (ví dụ: replica tựcatch-up). **"Eventually consistent"** = *nếu ngừng ghi*, mọi replica *cuối cùng* sẽ giống nhau — câu hỏi là "cuối cùng" là bao lâu (replication lag 8s trong scenario Part 2 chính là cửa sổ đó).

### Data model là query model

Đây là **first principles cốt lõi** của bài:

- **Document (MongoDB)**: query "đơn của tôi" = `find({customer_id})` — data đã được **pre-join**. Đọc nhanh = **ghi phức tạp hơn** (denormalize, cập nhật nhiều chỗ nếu data share).
- **Column-family (Cassandra)**: query pattern quyết định **partition key** — "wide row" theo thời gian. Ghi append cực nhanh; query *ngoài* partition key = full-cluster scan (cấm).
- **Key-value (Redis)**: lookup theo key O(1) — không query, chỉ *get/set*. Bạn phải tự tổ chức key space.
- **Graph (Neo4j/JanusGraph)**: quan hệ là first-class — traversal 3 độ sâu nhanh bất thường; quan hệ nhiều thì đừng dùng.

**Nguyên tắc**: *Đọc nhanh = ghi phức tạp hơn / duplicate dữ liệu hơn.* Denormalization không phải "sai" — nó là **trade-off có chủ đích**.

### Internals: LSM-tree vs B-tree (vì sao Cassandra ghi nhanh)

- **B-tree** (PostgreSQL, MongoDB WiredTiger cũng có B-tree option): ghi = random I/O tới leaf page (read-modify-write), nhưng **đọc 1 key = 1 đường xuống tree** → read amplification thấp.
- **LSM-tree** (Cassandra, RocksDB): ghi = **append** vào memtable (RAM) → flush thành **SSTable** (immutable) → **compaction** gộp các SSTable. Write sequential → ghi rất nhanh, nhưng **đọc phải kiểm tra nhiều SSTable** → dùng **Bloom filter** (probabilistic: "chắc chắn không có" / "có thể có") để bỏ qua file không liên quan.
- **Trade-off**: write amplification (compaction ghi lại data) vs read amplification (kiểm tra nhiều file). **WiredTiger (MongoDB)**: MVCC (multi-version concurrency control — đọc không chặn ghi), compression, cache ~50% RAM mặc định.
- **Redis**: không có storage engine kiểu này — data primarily **in-memory**; durability qua **RDB** (snapshot) và **AOF** (append-only file, `appendfsync always|everysec|never`).

### Giả định khi dùng NoSQL (bạn phải chấp nhận)

1. **Access pattern ổn định** — bạn biết query sẽ là gì *trước khi* design schema (Cassandra: query-first design).
2. **Append nhiều hơn update** (log, event, counter).
3. **Scale ngang** quan trọng hơn strong transaction xuyên nhiều document.
4. **Không cần JOIN phức tạp** — hoặc bạn duplicate dữ liệu để tránh nó.

Nếu 1 trong 4 giả định sai → quay lại SQL (Lesson 15/17) là quyết định đúng, không phải thất bại.

---

## PART 5 – Deep Technical Exploration

### MongoDB — sharding, aggregation, change streams

- **Sharding**: data chia theo **shard key**. 3 loại:
  - **Ranged**: `_id` theo thứ tự → ghi dồn vào 1 shard cuối (**hotspot** khi ObjectId tăng dần — thực tế ObjectId có timestamp phía trước nên vẫn hotspot ở "shard cuối").
  - **Hashed**: hash(shard_key) phân tán đều → **đọc theo range kém** (không còn thứ tự).
  - **Zones**: géo/tenant data vào shard cụ thể.
- **Architecture**: `mongos` (router) → **shards** (replica set) + **config servers** (metadata). Client hỏi mongos → mongos tra config → route tới shard chứa key.
- **Aggregation pipeline**: `$match → $group → $sort → $project` — như SQL GROUP BY nhưng theo stage; pipeline lớn có thể **OOM** (PART 8).
- **Change streams**: CDC (change data capture) — `watch()` trên collection phát ra change events → dùng làm outbox thay cho poll (xem PART 7).

### Cassandra — ring, vnodes, tunable consistency, compaction

- **Ring topology**: mọi node ngang hàng; client kết nối **coordinator** (node bất kỳ). Coordinator dùng **consistent hashing** để biết node nào chứa key.
- **vnodes**: mỗi node nhiều virtual nodes → phân tán đều hơn, thêm/bớt node dễ hơn (không cần di chuyển toàn bộ data theo range cố định).
- **Replication Factor (RF)** & strategy: `NetworkTopologyStrategy` đặt RF per datacenter. Ghi đi tới **replica set** theo hash.
- **Tunable consistency**: `ONE / QUORUM / ALL` (global) và `LOCAL_QUORUM / EACH_QUORUM` (theo DC). Công thức bất di bất dịch: **W + R > RF** ⇒ đảm bảo đọc gặp bản ghi mới nhất (quorum overlap). Ví dụ RF=3, W=QUORUM(2), R=QUORUM(2) → 2+2 > 3 ✓.
- **Compaction**: STCS (Size-Tiered — gộp file cùng kích thước, write-friendly) vs LCS (Leveled — read-friendly, ít read amplification) vs TWCS (Time-Window — cho time-series, gộp theo cửa sổ giờ).
- **Tombstone**: `DELETE` không xóa ngay mà ghi *marker* — đọc phải bỏ qua marker. Tombstone tích tụ → **đọc chậm** (đây là lý do TTL tốt hơn DELETE).
- **Secondary index (2i)**: index phân tán *qua mọi node* — query vẫn phải gom data từ toàn cluster rồi filter → gần như **full-scan**. **Materialized view** cũng có cạm bẫy (write path 2 bảng, lỗi tiềm ẩn khi node chết giữa chừng).

### Redis — event loop, persistence, cluster, streams

- **Single-threaded event loop** (core commands): mỗi command chạy 1 lần, không cần lock/mutex → **bỏ hoàn toàn race condition trong core**. Dùng `epoll`/`kqueue` I/O multiplexing. *Hy sinh*: 1 CPU core xử lý command → Redis 6+ có **I/O threads** (chỉ cho network I/O, command vẫn tuần tự).
- **RESP** (REdis Serialization Protocol): protocol text/binary đơn giản, parse nhanh.
- **Persistence**: **RDB** (snapshot nhị phân — mất dữ liệu từ lần snapshot cuối) vs **AOF** (ghi từng command; `always` an toàn nhất nhưng chậm nhất, `everysec` là cân bằng phổ biến — *cửa sổ mất dữ liệu ~1 giây*). Kết hợp cả hai được.
- **Redis Cluster**: **16384 hash slots**; `CRC16(key) mod 16384` → slot → node. Thêm node = **migrate slot**. Failover: replica promotion (Sentinel hoặc Cluster tự).
- **Pub/Sub vs Streams**: pub/sub = fire-and-forget (không lưu, subscriber offline là mất); **Streams** = log có lưu, **consumer group**, `XACK`, **PEL** (Pending Entries List) — cho exactly-once-ish processing, job queue.

### Concurrency & failure (cross-engine)

- **Fencing token** cho distributed lock: token tăng dần theo mỗi lần acquire — lock cũ khi "tái sinh" sẽ có token nhỏ hơn → bị từ chối. (Redis `SET NX PX` không tự có fencing — cần Lua + version/epoch.)
- **Retry with backoff**: exponential + jitter — tránh retry storm.
- **Poison-pill**: message làm worker crash lặp lại → cần DLQ (dead-letter queue).
- **Network partition** từng engine: MongoDB majority write bị chặn; Cassandra ghi vào node sống (bạn chọn consistency); Redis Cluster split-brain → cần quorum/votes.
- **Resource exhaustion**: Redis `maxmemory-policy` (đặc biệt `allkeys-lru` — lặng lẽ xóa key, xem PART 8), Lua script chặn event loop, MongoDB aggregation phình RAM.

### Scalability

- **MongoDB**: thêm shard (horizontal), read replica cho read-heavy.
- **Cassandra**: thêm node → vnodes tự phân tán lại data (no downtime, nhưng **repair** cần chạy).
- **Redis**: vertical trước (RAM), sau đó Cluster (horizontal theo slot).

---

## PART 6 – Visual Explanation

### 6.1 CAP triangle — 3 engine vào nhánh nào

```mermaid
graph TB
  subgraph CAP["CAP Theorem (Gilbert & Lynch 2002)"]
    C["C — Consistency<br/>mọi node thấy cùng 1 giá trị"]
    A["A — Availability<br/>mọi request nhận response"]
    P["P — Partition tolerance<br/>mạng có thể đứt (MẶC ĐỊNH)"]
    C --- A
    A --- P
    P --- C
    CP["CP (chọn consistency khi partition)<br/>MongoDB w:majority<br/>Zookeeper, etcd"]
    AP["AP (chọn availability khi partition)<br/>Cassandra tunable (W=ONE)<br/>Dynamo-style: DynamoDB, Riak"]
    CA["CA — gần như chỉ single-node<br/>PostgreSQL 1 node (không distributed)"]
    CP -.->|"khi partition: từ chối ghi"| P
    AP -.->|"khi partition: vẫn serve, data có thể lệch"| P
    CA -.->|"không distributed nên không có P"| C
  end
```

**Caption từng mũi tên:**
- `CP → P`: khi partition xảy ra, node mất majority **từ chối ghi** (hy sinh A để giữ C). MongoDB `w:majority` hoạt động theo cách này.
- `AP → P`: khi partition, node vẫn nhận ghi (hy sinh C — dữ liệu 2 phía lệch nhau, eventual reconcile).
- `CA → C`: không distributed thì không gặp partition — nhưng bạn cũng không scale ngang.

**PACELC bổ sung (không vẽ được trong tam giác)**: Else (mạng tốt) → **Latency vs Consistency**: `w:1` nhanh hơn nhưng dễ mất ghi; `LOCAL_QUORUM` chậm hơn 1 chút nhưng nhất quán trong region.

### 6.2 Architecture so sánh: 4 engine

```mermaid
graph TB
  subgraph PG["PostgreSQL — single primary"]
    APP1[App] --> P1[(Primary<br/>read-write)]
    P1 -->|WAL stream| R1[(Replica<br/>read-only / failover)]
  end

  subgraph MONGO["MongoDB — shard cluster"]
    APP2[App] --> M[Mongos router]
    M --> CFG[(Config servers<br/>metadata + shard key map)]
    M --> S1[Shard 1<br/>Replica Set]
    M --> S2[Shard 2<br/>Replica Set]
    S1 <-->|replSet| S1R[(secondaries)]
    S2 <-->|replSet| S2R[(secondaries)]
  end

  subgraph CASS["Cassandra — ring (gossip)"]
    APP3[App] --> CO[Coordinator node<br/>bất kỳ]
    CO --> N1((Node 1<br/>vnodes))
    CO --> N2((Node 2<br/>vnodes))
    CO --> N3((Node 3<br/>vnodes))
    N1 <-.->|gossip + repair| N2
    N2 <-.->|gossip + repair| N3
    N3 <-.->|gossip + repair| N1
  end

  subgraph REDIS["Redis Cluster — hash slots"]
    APP4[App] --> R1S[client → node bất kỳ<br/>MOVED redirect]
    R1S --> SL["slot 0-5460 → Node A"]
    R1S --> SM["slot 5461-10922 → Node B"]
    R1S --> SR["slot 10923-16383 → Node C"]
    SL --> RA[(Node A + replica)]
    SM --> RB[(Node B + replica)]
    SR --> RC[(Node C + replica)]
  end
```

**Caption:**
- **PostgreSQL**: 1 primary ghi, replica nhận WAL — failover cần election. Đơn giản, nhưng ghi bottleneck ở 1 node.
- **MongoDB**: mongos route theo shard key; config server giữ metadata. Scale ngang nhưng **shard key quyết định mọi thứ** (hotspot hay không).
- **Cassandra**: không có "node chủ" — coordinator bất kỳ, gossip lan truyền state. Thêm node = data tự phân tán (vnodes).
- **Redis Cluster**: `CRC16(key) mod 16384` → slot; sai node trả `MOVED` redirect client.

### 6.3 LSM-tree write path vs B-tree

```mermaid
graph LR
  subgraph LSM["LSM-tree — Cassandra / RocksDB"]
    W1[Write] --> M[Memtable RAM<br/>sorted]
    M -->|full / flush| S[SSTable 1 immutable]
    M -->|flush| S2[SSTable 2]
    S --> C{{Compaction<br/>gộp + sort + drop tombstone}}
    S2 --> C
    C --> S3[SSTable lớn hơn]
    R1[Read key K] --> BF{Bloom filter<br/>chắc chắn KHÔNG có?}
    BF -->|no| SK[skip SSTable — không đọc disk]
    BF -->|có thể có| SM[seek SSTable — check key]
  end

  subgraph BT["B-tree — PostgreSQL / InnoDB"]
    W2[Write] -->|random I/O update leaf| T[(B-tree pages<br/>read-modify-write)]
    T --> J[(WAL trước — durability)]
    R2[Read key K] -->|O height ~ 3-4| T
  end
```

**Caption:**
- **LSM**: ghi = append (sequential I/O) → **nhanh**. Nhưng đọc phải check nhiều SSTable → **Bloom filter** loại file; **compaction** ghi lại data (write amplification).
- **B-tree**: ghi = random update (chậm hơn) nhưng đọc 1 đường xuống tree (read amplification thấp) + WAL cho durability.
- **Hệ quả**: Cassandra ghi 200k/s dễ (số minh họa), nhưng phải manage compaction/tombstone; PostgreSQL đọc point-query nhanh, nhưng write-heavy bị WAL + checkpoint bottleneck (scenario Part 2).

### 6.4 Cassandra partition key + clustering key (wide-row)

```mermaid
graph TB
  subgraph RING["Consistent hashing ring"]
    K["Key: device_id=U1, bucket=2026-12-21<br/>event_time=..."] --> H["hash(partition key)<br/>→ partition P"]
    H --> N1B[Node A — primary<br/>P]
    H --> N2B[Node B — replica 1<br/>P]
    H --> N3B[Node C — replica 2<br/>P]
  end
  subgraph ROW["Wide-row INSIDE partition P"]
    direction TB
    R0["partition key: U1+2026-12-21"]
    R1["clustering event_time DESC<br/>23:59:01 temp=36.5"]
    R2["23:58:59 temp=36.4"]
    R3["23:58:57 temp=36.4"]
    R4["... (append, TTL 90 ngày)"]
    R0 --> R1 --> R2 --> R3 --> R4
  end
  N1B --- ROW
```

**Caption:**
- **Partition key** (hash) quyết định *node nào* chứa data → chọn sai = **hotspot** (mọi ghi về 1 node) hoặc query phải quét nhiều partition.
- **Clustering key** quyết định *thứ tự & vị trí* trong partition → `WHERE event_time > X AND event_time < Y` chỉ đọc 1 partition, nhanh.
- Wide-row: 1 partition có thể chứa **hàng triệu cells** — nhưng 1 partition quá lớn → hotspot + repair chậm.

### 6.5 Redis key → slot → node, và failover

```mermaid
graph LR
  KEY["key: 'stock:product:42'"] --> CRC["CRC16(key) mod 16384"]
  CRC --> SLOT["slot = e.g. 12345"]
  SLOT --> MAP["cluster slots map<br/>(slot → node)"]
  MAP --> NODEA[Node A<br/>owns slot 12345]
  NODEA -->|crash| FAILOVER["failover:<br/>replica promotion<br/>(Sentinel vote / Cluster epoch)"]
  FAILOVER --> NODEB[Node B becomes primary<br/>for slot 12345]
  NODEA -.->|old client | CLIENT["client nhận MOVED/CLUSTERDOWN<br/>→ retry với node mới"]
```

**Caption:**
- `CRC16 mod 16384` cố định — key nào cũng map vào 1 trong 16384 slot; **migrate node = move slot**, không rehash toàn bộ.
- Failover: replica thăng primary; client cũ nhận redirect/ lỗi tạm → **retry với backoff**.

### 6.6 Flash-sale sequence (Redis Lua → MongoDB → outbox)

```mermaid
sequenceDiagram
  participant C as Client (50k trong 3s)
  participant API as API Node.js
  participant R as Redis (counter + Lua)
  participant M as MongoDB (orders)
  participant Q as Outbox / Change Stream
  participant F as Fulfillment worker

  C->>API: POST /buy (product 42)
  API->>R: EVAL check-and-decrement (atomic)
  alt stock > 0
    R-->>API: remaining = n (>= 0)
    API->>M: insertOne(order, status=PENDING, outbox=PENDING) // 1 doc
    M-->>API: ack (w:majority)
    API-->>C: 201 Order created
    M->>Q: change stream / outbox event
    Q->>F: fulfill(orderId)
    F->>R: (async) audit counters
  else stock == 0
    R-->>API: -1
    API-->>C: 409 SOLD_OUT
  end
```

**Caption từng mũi tên:**
1. Client bắn mua hàng → API.
2. API **chỉ** hỏi Redis Lua (không đụng DB) → latency check thấp (số minh họa p99 < 5ms).
3. Nếu còn hàng → ghi order MongoDB (atomic document insert, `w:majority`).
4. **Outbox/change stream** chống mất data: Redis confirm nhưng MongoDB chưa ghi (crash giữa chừng) thì có thể "ăn" stock mà không có order → bù bằng reconciliation job (PART 7).
5. Fulfillment worker xử lý async.

---

## PART 7 – Real-World Engineering

### Scenario 1 — Payment / flash-sale (chi tiết nhất)

**Context**: Ngày Đôi, 1.000 suất flash-sale, 50k client.

**Data model**:
- **Redis**: `stock:{productId}` (integer + TTL) — counter duy nhất, atomic qua Lua.
- **MongoDB**: order = document embedded items (`PART 3 Code B`), `writeConcern: "majority"`.

**Truy vấn cụ thể**:
- Check: `EVAL lua_check_and_decrement` — 1 round-trip.
- Ghi: `insertOne(order)` với embedded items.
- Đọc lịch sử: `find({customer_id}).sort({created_at:-1})` — index `(customer_id, created_at)`.

**Kết quả đo được (số minh họa)**:
- Check tồn kho: **p99 < 5ms** (in-memory, single-thread).
- Ghi order: p99 ~ 15–30ms với `w:majority` 3-node replica set (network + fsync).
- Lock contention trên inventory row: **biến mất** — không còn row lock, chỉ còn counter in-memory.

**Bài học & rủi ro**: Redis confirm nhưng app crash trước khi ghi MongoDB → **mất order nhưng stock đã trừ**. Giải pháp:
- Ghi MongoDB *trước* rồi trừ Redis? → oversell (Redis chưa trừ, nhiều request pass).
- **Outbox pattern**: insert order + outbox trong 1 document (atomic); worker reconcile: order PENDING quá 5s mà không có Redis reservation → hoàn stock. Hoặc dùng change stream MongoDB làm CDC.

### Scenario 2 — IoT / clickstream (Cassandra)

**Context**: 1 tỷ events/ngày (số minh họa), query "7 ngày gần nhất của 1 device".

**Data model** (query-first — PART 3 Code C):
```
PRIMARY KEY ((device_id, bucket), event_time DESC)
default_time_to_live = 7776000  -- 90 ngày
```
- `bucket` = ngày (hoặc tháng nếu partition quá nhỏ) — **time bucket** tránh partition vô hạn.
- TTL tự purge → không cần job DELETE (tránh tombstone buildup).

**Truy vấn**: đúng partition key → đọc từ node chứa partition, không `ALLOW FILTERING`.

**Consistency**: write `QUORUM` (RF=3 → 2 node ack), read đa region `LOCAL_QUORUM` (2 node trong region, không chờ region khác → latency thấp, vẫn nhất quán trong region).

**Kết quả đo được (minh họa)**: write throughput hàng trăm nghìn msg/s/node (append sequential LSM); read 7 ngày của 1 device = vài ms (1 partition hot).

**Bài học**: nếu query đổi thành "tất cả device có temp > 40" → secondary index hoặc ALLOW FILTERING → **full-scan cluster**. Khi access pattern đổi, phải **tạo table mới** (denormalize thêm) — Cassandra anti-pattern "query rồi mới design schema" bị trừng phạt.

### Scenario 3 — Session store & leader election (Redis)

**Context**: 5M user, session 30 phút, rate limit, job queue.

**Data model & truy vấn**:
- **Session**: `SET session:{sid} {json} EX 1800` — TTL tự hết, không cleanup job. Đọc session mỗi request = GET O(1).
- **Rate limiter sliding window**: Lua đếm request trong cửa sổ (hoặc sorted set `ZREMRANGEBYSCORE` + `ZADD`).
- **Cache-aside + stampede prevention**:
  - Soft-TTL: key TTL 10 phút + "stale until" field; khi stale → serve stale + **1 request** refresh (setnx lock `refresh:{key} EX 10`).
  - Hard TTL 30 phút.
- **Job queue**: **Redis Streams** — `XADD order:jobs`, consumer group `XREADGROUP`, `XACK` sau khi xử lý; PEL giữ message chưa ack → crash-safe (không mất job).

**Kết quả**: GET session p99 < 1ms (memory); rate limit atomic qua Lua.

**Bài học**: Redis là **DB, không chỉ cache** — nhưng mất data (RDB-only, crash) là thật. Session mất → user logout (chấp nhận); **ledger mất → không chấp nhận** → ledger phải ở SQL/MongoDB với durability (PART 9).

---

## PART 8 – Failure Scenarios

| Engine | Lỗi | Triệu chứng | Phát hiện | Xử lý |
|---|---|---|---|---|
| **MongoDB** | Unbounded document (>16MB) | Write fail `BSONObjectTooLarge`; doc phình → slow query | Alert size; `bsonSize()`; monitoring | Tách sang GridFS hoặc referenced doc; enforce schema validation |
| **MongoDB** | Shard key sai → hotspot | 1 shard 90% traffic, shard khác idle | `sh.status()`, per-shard metrics | Re-shard (dữ liệu lớn = migrate đau); chọn hashed key |
| **MongoDB** | Replication lag → stale read | Đọc replica thấy đơn chưa có / tồn kho cũ | `db.printSecondaryReplicationInfo()` | Đọc primary cho dữ liệu mới (`readConcern: majority`); monitor lag |
| **MongoDB** | Index explosion / OOM aggregation | RAM phình, cache tràn | Profiler, `currentOp` | Index theo truy vấn thật; `$limit` sớm trong pipeline |
| **Cassandra** | Tombstone buildup | Đọc chậm dần, timeout | `nodetool tablestats`, tombstone ratio | TTL thay cho DELETE; `gc_grace_seconds` hợp lý; repair định kỳ |
| **Cassandra** | Hotspot partition | 1 node I/O 100%, node khác idle | `nodetool tablehistograms`, per-partition size | Thêm bucket vào partition key; tránh key kiểu "tất cả cùng 1 giá trị" |
| **Cassandra** | Repair không chạy → inconsistency | Đọc thấy dữ liệu lệch giữa replica | `nodetool repair` schedule; nodetool status | Repair định周年 (antientropy); `read_repair` cho critical data |
| **Cassandra** | Secondary index → full-scan | Query chậm bất thường dù có index | EXPLAIN (tracing) | Bỏ index → materialized view / table riêng theo query |
| **Redis** | Cache stampede | Key hết hạn đúng lúc traffic cao → mọi request cùng gọi DB | Latency DB spike đúng TTL boundary | Lock/soft-TTL (PART 7), probabilistic early refresh |
| **Redis** | Cache penetration | Request key không tồn tại liên tục → luôn miss DB | Hit-rate drop, DB QPS tăng | Cache negative (short TTL), bloom filter |
| **Redis** | Hot key | 1 key 90% traffic → 1 node quá tải | `redis-cli --hotkeys`, latency | Split key (shard key thành nhiều key con), local cache |
| **Redis** | MULTI chỉ atomic trong 1 node | Multi-node Cluster: MULTI không cross-slot | `CROSSSLOT` error | Dùng hash tag `{user}:a, {user}:b` để cùng slot, hoặc redesign |
| **Redis** | Data loss RDB-only | Crash → mất dữ liệu từ snapshot cuối | Crash test, `rdb_changes_since_last_save` | Bật AOF `everysec` hoặc `always` cho dữ liệu quan trọng |
| **Redis** | Lua block event loop | Script chậm → mọi command delay | `SLOWLOG`, latency doctor | Script ngắn; tránh O(N) lớn; `redis-cli --latency` |
| **Redis** | `allkeys-lru` lặng lẽ xóa | Session/DB-as-cache biến mất | `INFO keyspace`, hit-rate, `evicted_keys` | Phân biệt cache vs DB: dùng `volatile-lru` (chỉ xóa key có TTL) hoặc tách instance |
| **Cross-cutting** | Network partition / split-brain | 2 primary, ghi 2 phía | Quorum/epoch logs, fencing | Fencing token; quorum vote; reconcile |
| **Cross-cutting** | Security: Redis không auth | Bị quét internet, ransomware (CVE-2022-0543 — Lua sandbox escape) | Port scan, `INFO` từ ngoài | Bind 127.0.0.1/internal net, requirepass + TLS, patch, không expose public |

**Pattern chung**: **observability trước** (metrics, slowlog, explain, replication lag) → **rồi mitigation**. Không monitor thì không biết đang fail.

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh bắt buộc

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|---|---|---|---|---|---|---|
| **PostgreSQL** (baseline — Lesson 15) | ACID, JOIN mạnh, SQL chuẩn, ecosystem trưởng thành | Scale ngang khó (cần Citus/etc), write bottleneck single-primary, WAL + lock contention dưới flash-sale | Thấp (team đã rành) | Read tốt khi index đúng; write-heavy bị bottleneck | Trung bình | Ledger, payment, mọi thứ cần strong transaction, query ad-hoc |
| **MongoDB** | Document model bỏ JOIN, schema linh hoạt, scale ngang qua sharding, change streams | Transaction đa-document đắt (Lesson 17), document 16MB, shard key quyết định tất cả | Trung bình | Document read rất nhanh; write phụ thuộc writeConcern | Trung bình (managed Atlas cao hơn) | Catalog, order, content — access pattern "read theo id/nhóm" |
| **Cassandra** | Write throughput cực cao (LSM append), linear scale-out, tunable consistency, TTL | Query bị khóa bởi schema (query-first), repair/compaction ops phức tạp, khó JOIN/filter linh hoạt | Cao (ops khó) | Write đồng đều nhanh; read theo partition nhanh, ngoài partition thì chậm | Cao (skill ops chuyên biệt) | Log, time-series, IoT, event — append nhiều, query theo key + thời gian |
| **Redis (as cache)** | Sub-ms latency, atomic Lua, TTL built-in | Data loss khi crash (mặc định), single-node bottleneck, memory cost đắt | Thấp–Trung bình | Cao nhất cho hot path | Trung bình (RAM đắt) | Cache-aside, session, rate-limit, flash-sale counter |
| **Redis (as DB)** | Đa cấu trúc (hash, stream, sorted set), pub/sub | Durability yếu hơn SQL (AOF everysec ≈ 1s window), dataset phải vừa RAM | Trung bình | Rất nhanh nhưng giới hạn RAM | Cao (RAM) | Session store, job queue (Streams), real-time leaderboard — dữ liệu *chấp nhận được* nếu mất 1 giây |
| **Session store: Redis vs MongoDB vs PostgreSQL** | Redis: TTL + speed; Mongo: doc + scale; PG: transaction + team rành | Redis: data loss window; Mongo: trễ hơn Redis; PG: connection pool pressure | Redis thấp nhất | Redis > Mongo > PG (cho session GET) | RAM/instance | Redis nếu chấp nhận re-login khi fail; Mongo/PG nếu session = business data |

### Bảng quyết định theo access pattern

| Câu hỏi | CÓ → | KHÔNG → |
|---|---|---|
| Cần JOIN phức tạp / query ad-hoc linh hoạt? | **PostgreSQL** | Cân nhắc document/KV |
| Cần strong consistency xuyên nhiều record (ledger, payment)? | **PostgreSQL** hoặc MongoDB (multi-doc txn — Lesson 17) | NoSQL AP phù hợp |
| Write nhiều, đọc theo key + thời gian (log/event)? | **Cassandra** | — |
| Đọc "theo id + nhóm" kiểu nested, bỏ JOIN? | **MongoDB** | — |
| Latency budget < 5ms cho hot path (counter/session/cache)? | **Redis** | — |
| Scale ngang quan trọng hơn transaction? | NoSQL | Vertical SQL còn đủ |
| Dataset > RAM và phải bền vững 100%? | SQL (hoặc MongoDB `w:majority`) | Redis-as-DB |

### Polyglot persistence — nguyên tắc then chốt

> **Không có "NoSQL" duy nhất.** Mỗi engine có failure mode riêng phải monitor. Đúng kiến trúc là **polyglot persistence**: **SQL cho ledger** (money phải đúng), **Redis cho cache/session/counter** (nhanh, chấp nhận TTL), **MongoDB cho catalog/order** (document), **Cassandra cho logs** (append + time). Chọn **theo access pattern, không theo hype**.

---

## PART 10 – Hands-on Labs

### Lab 1 — Flash-sale engine (gần production)

**Problem statement**: Tồn kho 1.000, 5.000 client đồng thời, không oversell, không block DB, Redis fail thì không sập toàn hệ thống.

**Starter** (`starter.js` — Node.js + ioredis, Lua **dở dang**):

```javascript
import Redis from "ioredis";
const redis = new Redis();

// TODO Task 1: hoàn thiện Lua — hiện tại DECR không check → OVERSELL
const BUGGY = `
local stock = tonumber(redis.call('GET', KEYS[1]) or '0')
redis.call('DECRBY', KEYS[1], 1)
return stock - 1
`;

// TODO Task 3: fallback khi Redis fail
async function buy(productId) {
  try {
    const r = await redis.eval(BUGGY, 1, `stock:${productId}`, "1");
    return r >= 0 ? { ok: true } : { ok: false, reason: "SOLD_OUT" };
  } catch (e) {
    // TODO: local semaphore + circuit breaker — hiện tại throw nuốt mất request
    throw e;
  }
}
```

**Tasks**:
1. **Hoàn thiện Lua** check-and-decrement (guard `stock >= qty` trước khi DECRBY).
2. **Test race**: bắn 1.000 `INCR`/EVAL đồng thời trên stock=500 → không bao giờ sold > 500.
3. **Fallback**: Redis down → local semaphore (giới hạn concurrency theo process) + circuit breaker (open sau N lỗi, half-open probe) → request chờ thay vì lỗi 500.
4. **Ghi MongoDB + outbox**: sau khi Redis trừ thành công, `insertOne` order kèm `outbox: "PENDING"` trong **cùng 1 document** (atomic).

**Test cases**:
- Race 1.000 concurrent trên stock=500 → `sold == 500`.
- TTL hết hạn giữa chừng (set TTL 2s, sleep) → key biến mất → Lua phải set lại default hoặc báo SOLD_OUT an toàn, không `DECRBY` âm vô hạn.
- Redis restart giữa chừng → fallback kick in, không crash process.

**Acceptance criteria**: **0 oversell trong 10 lần chạy**; khi Redis stop, service vẫn trả lời (fallback); order MongoDB khớp số sold.

**Extension**: fulfill async bằng **Redis Streams** (`XADD` + consumer group + `XACK`).

---

### Lab 2 — Cassandra schema cho IoT

**Problem statement**: 500M events/ngày, query theo device + 7 ngày. Schema **sai** (query trước → design) đã cho sẵn:

```sql
-- SCHEMA SAI (query-first bị đảo ngược)
CREATE TABLE events (
  id uuid PRIMARY KEY,
  device_id uuid,
  event_time timestamp,
  value double
);
-- Query cần: WHERE device_id = ? AND event_time > ? → sẽ cần ALLOW FILTERING
```

**Tasks**:
1. Thiết kế lại `PRIMARY KEY ((device_id, bucket), event_time)` + `CLUSTERING ORDER BY (event_time DESC)` (gợi ý PART 3 Code C).
2. Chọn `bucket` = ngày hay tháng? Cân bằng: partition quá nhỏ (ngày, 1M device → quá nhiều partition nhỏ lẻ) vs partition quá lớn (tháng → hotspot 1 device).
3. RF & consistency cho **3 region**: `NetworkTopologyStrategy`, RF=2/region; write `LOCAL_QUORUM`, read `LOCAL_QUORUM` (multi-region latency thấp, nhất quán trong region).
4. **Demo anti-pattern**: tạo secondary index trên `value` rồi query `WHERE value > 40` → xem tracing (full-scan) → thay bằng table `high_value_by_device` (denormalize).

**Test cases**:
- `nodetool status`: data distribution đều giữa nodes (không node nào lệch > 15% — số minh họa).
- Query `WHERE device_id=? AND bucket=? AND event_time > ?` → **không** `ALLOW FILTERING`.
- So sánh latency: query chuẩn (ms) vs `ALLOW FILTERING` (giây, cluster-dependent).

**Acceptance criteria**: không `ALLOW FILTERING` trong query chính; `nodetool tablestats` cho thấy partition size hợp lý; TTL purge hoạt động (`nodetool tablestats` thấy expiry).

---

### Lab 3 — MongoDB order service (Java 17)

**Problem statement**: service đơn hàng — embedded vs referenced, claim atomic, aggregation top-seller, chọn shard key.

**Tasks**:
1. **Embedded vs referenced**: order 1–100 items → embedded OK; order có thể có **10.000 items** (bulk B2B) → document > 16MB bị reject → chuyển items sang collection riêng (referenced) cho case này. *Quy tắc*: embedded khi 1-1-N và luôn đọc cùng nhau; referenced khi N-N hoặc size không biên.
2. **Claim**: dùng `findOneAndUpdate` filter `status: "PENDING"` (PART 3 Code B) — test 50 thread claim 10 đơn → đúng 10 winner.
3. **Aggregation top-seller**:
```java
Document pipeline = Aggregation.builder()
    .unwind("$items")
    .group("$items.sku", Accumulators.sum("sold", "$items.qty"))
    .sort(Sorts.descending("sold"))
    .limit(5)
    .build();
```
4. **Shard key cho `orders`**: hashed `customer_id` (phân tán đều, đọc theo customer OK) vs ranged `created_at` (range query thời gian OK nhưng hotspot) — giải thích trade-off.

**Test cases**:
- Concurrent claim: `claimed == 10`, không đơn có 2 `claimed_by`.
- Insert doc > 16MB → expect `MongoWriteException: BSONObjectTooLarge`.
- Aggregation trả top 5 SKU đúng với dataset seed.

**Acceptance criteria**: 3/3 test pass; viết được 1 đoạn giải thích chọn shard key cho team.

---

## PART 11 – Staff Engineer Perspective

*Không checklist cứng — đây là câu chuyện và câu hỏi.*

### Senior cần gì?
Chạy được engine, viết đúng query, tune index/config. Ở Lesson 15, Senior biết `EXPLAIN` và tạo index. Ở Lesson 16, Senior biết viết Lua không oversell, biết `findOneAndUpdate` claim, biết Cassandra không được `ALLOW FILTERING`.

### Staff cần sâu hơn gì?
- **Chọn data model từ access pattern** — *chưa code đã biết model sai*. Khi ai đó nói "tôi sẽ thêm index", Staff hỏi ngược: *"query pattern là gì, và table hiện tại có match không?"* — nếu access pattern là "read nested theo id", thêm index vào relational join là chữa triệu chứng.
- **Capacity planning thật**: WAL growth (Lesson 15) vs LSM compaction CPU vs Redis RAM budget vs replication lag SLO. Staff dự đoán *nơi nào sẽ vỡ trước* khi load tăng 10x.
- **Failure modes thật (on-call)**: bạn chưa từng on-call Cassandra thì chưa hiểu repair. Staff đã见过 partition, tombstone, stampede trong 3h sáng.
- **Migration plan NoSQL↔SQL**: dual-write + backfill + cutover + rollback — không phải "đổi driver".

### Principal quan tâm chiến lược gì?
- **Polyglot persistence policy**: 4 engine = 4 skill set. *"Có nên build internal platform team quản lý tất cả, hay để mỗi team tự chọn?"*
- **Vendor lock-in**: MongoDB **SSPL** license (đổi cách dùng cloud), managed services (Atlas, DynamoDB) đổi tính toán giá. Buy vs build ảnh hưởng roadmap 2 năm.
- **Cost/ops skill set**: một Cassandra sai tay = 3h30 tối; một PostgreSQL sai tay = fix được trong ngày. Đào tạo và on-call rotation là chi phí thật.
- **"Có nên chuẩn hóa?"**: khi nào standardized (security, compliance, cost), khi nào để tự chọn (team payments cần ledger ACID, team growth cần cache tốc độ).

### Tình huống: 2 team muốn 2 engine khác nhau
Payments team muốn PostgreSQL (ledger), Growth team muốn Redis + Mongo (flash-sale, catalog). **Chuẩn hóa cái gì?** — Chuẩn hóa *platform*: observability, backup, security baseline, migration tooling. **Để tự chọn** *engine per use case* khi access pattern khác thật. Trade-off tổ chức: **một engine nhiều team rành** (ops đơn giản, nhưng team bị kẹt bởi use case không hợp) vs **nhiều engine mỗi team một mảnh** (tối ưu mỗi use case, nhưng on-call phức tạp, bus factor). Câu trả lời Principal: *chuẩn hóa ở tầng platform, phân quyền ở tầng data model* — và có committee/ADR để quyết định engine mới.

---

## PART 12 – Knowledge Assessment

**KHÔNG hiển thị đáp án ở đây — tự trả lời trước khi xem rubric.**

### Câu hỏi hiểu biết (5)

1. CAP theorem nói gì? Vì sao **P luôn có mặt** trong production distributed system, và PACELC bổ sung gì so với CAP?
2. LSM-tree ghi nhanh hơn B-tree ở **đâu chính xác**, và bạn đánh đổi bằng **gì** (đọc thế nào, cost nào)?
3. Trong Cassandra, **partition key** khác **clustering key** thế nào? Hệ quả của việc chọn partition key sai (ví dụ: tất cả cùng 1 giá trị)?
4. Redis single-threaded — điều gì được **loại bỏ** (không cần gì?), điều gì bị **hy sinh** (bị giới hạn bởi gì)?
5. **Embedded vs referenced document** trong MongoDB: khi nào dùng mỗi loại? 16MB limit ảnh hưởng quyết định ra sao?

### Phân tích tình huống (3)

1. **Hot key**: 90% traffic chạm cùng 1 partition/key. Bạn thấy gì trong monitoring? Liệt kê triệu chứng cụ thể và 3 cách fix, kèm trade-off mỗi cách.
2. **Cache stampede + Redis fail**: Black Friday, key hot hết hạn đúng lúc; Redis crash giữa chừng. Thiết kế **degradation** từng lớp: (a) ngăn stampede, (b) khi Redis down thì sao, (c) làm sao không mất data khi 2 tầng disagree?
3. **Cassandra secondary index**: team tạo index rồi query vẫn full-scan chậm. Sai ở đâu — ở index, ở query, hay ở cách phân tích access pattern? Giải thích vì sao secondary index trong Cassandra khác PostgreSQL.

### Thiết kế hệ thống (2)

1. **Flash-sale + order history cho 5M user**: chọn engine cho từng thành phần (counter, order, history), data model từng phần, consistency level (nếu Cassandra/Redis), vẽ sơ đồ (text/mermaid). Nêu failure mode từng thành phần và cách monitor.
2. **Clickstream 10B events/tháng, retention 90 ngày, ngân sách 3 node/region**: chọn engine, thiết kế partition key + bucket, RF & consistency cho đa-region, giải thích vì sao TTL là giải pháp purge. Ngân sách 3 node → bạn trade cái gì?

### Bài tổng hợp (1)

So sánh **3 engine (MongoDB, Cassandra, Redis)** cho 3 use case: **session, ledger, log**. Lập **polyglot persistence map** (use case → engine → lý do → failure mode phải monitor). Vì sao ledger KHÔNG nên dùng Redis, và session KHÔNG nên dùng PostgreSQL (trừ khi...)?

---

## PART 13 – Flashcards

| # | Q | A (tự lật sau khi tự trả lời) |
|---|---|---|
| 1 | CAP theorem là gì? PACELC bổ sung gì? | CAP: khi Partition xảy ra, chọn Consistency hay Availability (P là mặc định). PACELC: cả khi *không* partition, vẫn trade Latency vs Consistency (Else) — giải thích `w:1` vs `w:majority` khi mạng tốt. |
| 2 | BASE khác ACID ở đâu? | ACID: atomic/consistent/isolated/durable — commit là điểm chắc chắn. BASE: basically available, soft state, *eventually* consistent — replica có lag, dữ liệu "sớm muộn cũng đúng", không có điểm commit xuyên node (trừ khi mua transaction đắt). |
| 3 | LSM-tree write path? | Write → memtable (RAM, sorted) → flush → SSTable (immutable) → compaction gộp/drop tombstone. Đọc phải check nhiều SSTable → Bloom filter bỏ qua file không chứa key. Trade: ghi nhanh (sequential) vs read amplification + write amplification (compaction). |
| 4 | Cassandra RF=3, QUORUM ack mấy node? LOCAL_QUORUM dùng khi nào? | RF=3 → QUORUM = ⌈3/2⌉ = **2 node** ack. W+R>RF (2+2>3) đảm bảo đọc thấy ghi mới nhất. LOCAL_QUORUM = 2 node **trong region hiện tại** → dùng đa-region: nhất quán trong region, không chờ network liên-region (giảm latency). |
| 5 | Redis RDB vs AOF — data loss window? | RDB: snapshot định kỳ → mất dữ liệu từ snapshot cuối (có thể nhiều phút). AOF `always`: mất ~0 (mỗi command fsync, chậm). AOF `everysec`: mất ≤ ~1 giây. Cả hai bật cùng lúc = an toàn nhất. |
| 6 | Shard key hashed vs ranged: hotspot vs range query? | **Ranged**: giữ thứ tự → query range theo shard key tốt, nhưng ghi dồn vào shard cuối (hotspot — đặc biệt ObjectId tăng dần). **Hashed**: phân tán đều, hết hotspot, nhưng *không* query range được (mất thứ tự) — phải query qua index phụ hoặc đổi pattern. |
| 7 | Cache penetration vs stampede vs avalanche khác nhau? | **Penetration**: request key *không tồn tại* → luôn miss → tấn công DB (fix: cache negative/bloom). **Stampede**: key *hết hạn đúng lúc* nhiều request cùng rebuild → dồn DB (fix: lock/soft-TTL). **Avalanche**: *nhiều key cùng hết hạn một lúc* (set cùng TTL) → cả cache trống (fix: TTL jitter). |
| 8 | Document 16MB limit → hệ quả design? | MongoDB giới hạn 1MB (mặc định) / 16MB (max) mỗi document. Hệ quả: không thể embed vô hạn (order 10k items) → tách referenced collection; array lớn = nguy cơ vượt; nghĩ về *growth rate* của doc trước khi embed. |

---

## PART 14 – Summary & Completion Criteria

### Core concepts (nhớ mặt, nhớ lý do)

- **CAP/BASE**: P là mặc định trong distributed; chọn CP/AP là chọn *khi partition*; PACELC giải thích trade latency-consistency cả khi mạng tốt.
- **Data model là query model**: document = pre-joined read; column-family = wide-row theo time; KV = O(1) theo key. Đọc nhanh = ghi phức tạp/duplicate hơn.
- **LSM vs B-tree**: append vs random update; Bloom filter; compaction vs WAL.
- **Partition / replication / consistency knobs**: shard key (Mongo), partition key (Cassandra), RF + QUORUM (Cassandra), hash slot (Redis), writeConcern (Mongo).
- **Cache invalidation patterns**: stampede (lock/soft-TTL), penetration (negative cache), avalanche (TTL jitter).
- **Polyglot persistence**: một hệ thống *nhiều* engine, mỗi engine cho phần data hợp hình dạng của nó.

### Takeaways

1. **Chọn DB theo access pattern, không theo hype** — index không cứu được data model sai (Lesson 15 → 16).
2. **"NoSQL" không phải một thứ** — document ≠ column ≠ key-value; mỗi thứ có query model và failure mode riêng.
3. **Mỗi engine có failure mode riêng phải monitor**: Mongo = shard hotspot + replication lag; Cassandra = tombstone + repair + hotspot partition; Redis = data loss window + evictions + event loop blocking.
4. **Cái giá của bỏ ACID** → xem Lesson 17: khi nào phải trả tiền cho multi-document transaction.

### Checklist tự đánh giá (tick được)

- [ ] Giải thích CAP với ví dụ cụ thể cho 3 engine (MongoDB/Cassandra/Redis) — không chỉ thuộc lòng định nghĩa.
- [ ] Viết được Redis Lua flash-sale không oversell, giải thích được vì sao single-thread + Lua là atomic (và vì sao MULTI không cross-node).
- [ ] Thiết kế được Cassandra schema **không cần ALLOW FILTERING** cho query "device + 7 ngày" (biết partition/clustering key).
- [ ] Lập được bảng trade-off 4 engine từ memory (Performance / Ops cost / Khi nào dùng).
- [ ] Chỉ ra **3 failure mode** cho từng engine kèm cách phát hiện (metrics/log cụ thể).
- [ ] Hoàn thành **Lab 1** pass test cases: 0 oversell trong 10 lần chạy, fallback khi Redis down.
- [ ] Trả lời được **11 câu assessment** (PART 12) mà không cần đáp án — tự chấm bằng cách giải thích được *tại sao*.
- [ ] Giải thích được polyglot persistence map cho session/ledger/log và *vì sao* ledger không nằm trên Redis.

---

**Bài tiếp theo:** [Lesson 17 — Database Transactions and ACID Properties](lesson_17.html) — khi NoSQL không đủ, cái giá của transaction xuyên document và cách MongoDB trả lại ACID (và tốn bao nhiêu).

**Nguồn gốc đã trích (không bịa benchmark):**
- Gilbert & Lynch, *Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services*, SIGACT News 2002.
- Brewer, *Towards Robust Distributed Systems*, PODC 2000 (ý tưởng CAP).
- Abadi, *Consistency Tradeoffs in Modern Distributed Database System Design*, IEEE Computer 2012 (PACELC).
- DeCandia et al., *Dynamo: Amazon's Highly Available Key-value Store*, SOSP 2007.
- MongoDB Manual (document model, WiredTiger, sharding, writeConcern/readConcern).
- Cassandra Documentation (partitioning, consistency levels, compaction, secondary indexes).
- Redis Documentation (Lua scripting, persistence RDB/AOF, Cluster spec, Streams).
- *Số liệu trong bài (latency, throughput) là số minh họa để hiểu order-of-magnitude, không phải benchmark công bố.*
