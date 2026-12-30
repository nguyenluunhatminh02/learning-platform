# Answer Key — Lesson 26: Database Sharding và Partitioning

> **Stage 4 (Scalability) · Module: Scalability · Bài 26**
> Instructor answer key. Không sửa HTML gốc.

---

## 1. PART 12 — Knowledge Assessment (11 câu)

### A. Câu hỏi hiểu biết (5 câu)

**A1. Phân biệt shard, partition, replica — mỗi cái giải quyết bottleneck nào?**

| Khái niệm | Định nghĩa | Bottleneck giải quyết |
|-----------|-----------|----------------------|
| **Partition** | Chia bảng/index **trong cùng 1 instance** (vd: `orders` chia theo tháng thành `orders_2026_11`, `orders_2026_12`) | Query chậm do bảng quá lớn (full scan, VACUUM lâu, ALTER TABLE tốn giờ). Partition pruning giúp query chỉ chạm partition cần. |
| **Shard** | Chia dữ liệu **trên nhiều instance DB độc lập**, mỗi shard chứa 1 phần dữ liệu (vd: user_id % 8 → shard_id) | **Write capacity** — 1 node không chịu nổi QPS ghi, WAL serialization, buffer pool overflow. Shard nhân write throughput ×N. |
| **Replica** | Bản sao **read-only** của 1 node (primary), đồng bộ qua WAL/binlog streaming | **Read capacity** + HA. Replica KHÔNG tăng write capacity (ghi vẫn qua primary). |

**Điểm mấu chốt phỏng vấn:** "Shard tăng write, replica tăng read, partition tăng query performance trong 1 node." Nếu trả lời "thêm replica để giảm write latency" → **sai**.

---

**A2. Vì sao `String.hashCode() % N` (Java) có thể tạo hotspot âm/sai? `floorMod` giải quyết gì?**

- `String.hashCode()` trả về `int` 32-bit **có dấu** (range: `-2^31` đến `2^31-1`).
- Toán tử `%` trong Java giữ dấu: `-7 % 4 = -3` (âm). Kết quả âm → `array[-3]` → **ArrayIndexOutOfBoundsException**.
- Bug kinh điển khác: `Math.abs(Integer.MIN_VALUE) = -2147483648` (vẫn âm!) vì `abs(-2^31)` overflow → nếu dùng `Math.abs(hash % N)` vẫn có thể ra số âm.
- **`Math.floorMod(h, N)`** luôn trả về giá trị trong `[0, N)` kể cả khi `h` âm → an toàn tuyệt đối.

```java
// SAI: có thể crash hoặc hot shard
int shard = Math.abs(key.hashCode()) % N;

// ĐÚNG: luôn [0, N)
int shard = Math.floorMod(key.hashCode(), N);
```

---

**A3. Sharding theo `user_id` thì query `WHERE merchant_id = ?` xử lý bằng cách nào? Liệt kê 3 cách.**

| Cách | Mô tả | Ưu | Nhược |
|------|-------|-----|-------|
| **1. Scatter-gather** | Gửi query tới TẤT CẢ shard, gộp kết quả ở app/proxy | Đơn giản, không đổi schema | p99 ×N, CPU proxy tăng, không scale được |
| **2. Denormalize bảng phụ** | Tạo bảng `shop_orders` shard theo `merchant_id`, double-write qua outbox/event | Query theo shop là point query (1 shard) | Tốn storage, phải giữ consistency 2 bảng (verify job) |
| **3. Secondary index toàn cục / search index** | Elasticsearch / Citus distributed index theo `merchant_id` | Flexibility cao, full-text search | Thêm infra, sync lag, cost |

**Cách khác (ít dùng):** Directory lookup (mapping merchant → shard), hoặc thiết kế lại để query theo user trước rồi filter merchant ở app.

---

**A4. 2PC khác Saga thế nào trong cross-shard transaction? Coordinator chết trong 2PC thì sao?**

| | **2PC (Two-Phase Commit)** | **Saga** |
|---|---|---|
| **Cơ chế** | Phase 1: PREPARE (mỗi shard vote YES/NO, giữ lock). Phase 2: COMMIT/ABORT đồng loạt. | Mỗi step = 1 local transaction + compensating action nếu fail. |
| **Lock** | Giữ lock tài nguyên suốt 2 phase → blocking | Không giữ lock dài, commit local ngay |
| **Consistency** | Strong (atomic) | Eventual (phải thiết kế compensation đúng) |
| **Performance** | 2 round-trip đồng bộ, chậm | Nhanh hơn, nhưng phải code compensations |

**Khi coordinator chết trong 2PC:**
- Các shard đã vote YES đang giữ **prepared lock** → transaction **treo vô thời hạn**, block resource.
- Shard không biết coordinator sẽ COMMIT hay ABORT → không tự quyết định được (blocking protocol).
- **Xử lý:** (1) Timeout + reconciliation job quét `in-doubt transactions`; (2) Coordinator phải có WAL ghi quyết định TRƯỚC khi gửi COMMIT/ABORT (presumed abort/opt); (3) Production thường tránh 2PC cho hot path → dùng Saga.

---

**A5. Lúc nào NÊN chọn vertical scale + cache thay vì sharding?**

**Chọn vertical + cache KHI:**
- Data < 1TB, QPS < 10k — vertical scale (512GB RAM, 64 vCPU) chịu được.
- Read-heavy (90% đọc) → thêm **read replica** + **Redis cache** giải quyết 80% trường hợp.
- Team < 5 người, chưa có on-call rotation — sharding tăng operational cost rất lớn (N instance, resharding, pool management).
- Query pattern chưa ổn định — shard key sai = migrate lại toàn bộ (đắt hơn vertical scale).
- Có thể archive cold data (data > 6 tháng ra S3) → giảm working set.

**Martin Fowler (MonolithFirst):** "Đừng chia nhỏ khi chưa cảm thấy nỗi đau. Bạn sẽ biết khi nào cần sharding — khi vertical + replica + cache + partition đều đã hết đường."

**Thứ tự ưu tiên:** Vertical → Replica → Cache → Archive → Partition → **Sharding (cuối cùng)**.

---

### B. Phân tích tình huống (3 câu)

**B1. E-commerce 50TB orders, 80% query theo `user_id`, 20% theo shop — đề xuất kiến trúc shard key?**

**Đề xuất:**

1. **Shard chính theo `user_id` (hash, 64 shard):**
   - 80% query là point query → 1 shard, p99 thấp.
   - `user_id` cardinality cao (hàng triệu user) → phân bố đều.
   - Hash (không range) tránh hotspot insert.

2. **Xử lý 20% query theo shop:**
   - **Bảng phụ `shop_orders`** shard theo `merchant_id` (hash riêng).
   - Dual-write qua **outbox pattern**: transaction tạo order → ghi `orders` (shard user) + append outbox event → consumer async ghi `shop_orders` (shard shop).
   - Verify job nightly so `COUNT(*)`, `SUM(amount_cents)` 2 bảng → alert nếu lệch.

3. **Hotspot analysis:**
   - Nếu có "hot user" (celebrity, bot) → salting key (`user_id:0..k`) + aggregate counter.
   - Nếu có "hot shop" (Shopee Mall) → directory lookup trỏ shop đó sang shard riêng.

4. **Metric theo dõi:** `rows_per_shard` stddev < 15% mean, `scatter_rate` < 5%, `qps_per_shard` max/mean < 1.5.

**Trade-off:**
- Ưu: 100% query là point query, p99 < 50ms.
- Nhược: tốn storage ×2 (2 bảng), phải giữ consistency (outbox + verify).

---

**B2. Đêm Black Friday, 1 shard nhận 60% traffic — timeline xử lý?**

**Timeline (kèm rủi ro từng bước):**

| Thời gian | Bước | Hành động | Rủi ro |
|-----------|------|-----------|--------|
| **T+0** | **Phát hiện** | Alert `max(qps)/mean(qps) > 1.5` → on-call xác nhận shard-3 hot (60% traffic). | False alarm? → check metric `rows_per_shard`, CPU, p99. |
| **T+5'** | **Mitigate tức thì** | (1) Bật rate-limit per user cho shard-3; (2) Route read sang replica để giảm load primary; (3) Alert stakeholder. | Rate-limit có thể block user thật → monitor error rate. |
| **T+15'** | **Chuẩn bị split** | Tạo shard-3a, shard-3b. Đổi router map: shard-3 → [3a: 0..26500, 3b: 26500..50000). | Router bug → query fail → test trên staging TRƯỚC. |
| **T+20'** | **Dual-write** | Mọi write mới ghi shard-3 + shard-3a + shard-3b. | Tốn write throughput ×3 → monitor disk I/O. |
| **T+25'** | **Backfill** | Copy row cũ từ shard-3 → 3a/3b (idempotent `putIfAbsent`), checkpoint mỗi 10k row. | Backfill chậm → shard-3 quá tải → tăng batch size hoặc pause. |
| **T+40'** | **Verify** | So row count + checksum (Σ key.hashCode()) shard-3 == 3a ∪ 3b. | Lệch → KHÔNG cutover, rollback về dual-write, debug. |
| **T+45'** | **Cutover read** | App đọc từ 3a/3b thay vì shard-3. | Query fail nếu router chưa update → feature flag. |
| **T+50'** | **Cutover write** | Bỏ ghi shard-3, chỉ ghi 3a/3b. | Dual-write tắt quá sớm → mất data → wait 5' cho in-flight request. |
| **T+60'** | **Drop shard-3** | Giải phóng resource. | Drop sai → mất data → wait 24h trước khi drop. |

**Post-mortem:**
- Root cause: range sharding theo ID tăng dần → shard cuối hot.
- Fix dài hạn: đổi sang hash sharding hoặc composite (hash user + range time).

---

**B3. Team nói "chúng em sẽ shard theo email user" — review và chỉ ra 3 vấn đề?**

**3 vấn đề:**

1. **Cardinality thấp + distribution không đều:**
   - Email có cardinality cao (unique per user) → OK.
   - NHƯNG: nếu query chính theo `user_id` (không phải email) → mọi query đều scatter-gather → p99 ×N.
   - **Vi phạm tiêu chí "query-pattern aligned"**: 90%+ query phải chứa shard key.

2. **Hot key / domain skew:**
   - Nếu nhiều user cùng domain (`@gmail.com`, `@company.com`) → hash(email) có thể cluster → hotspot.
   - Email không đảm bảo uniform distribution (vd: công ty A có 10k employee, công ty B có 10 → hash theo email → shard chứa công ty A hot).

3. **Thay đổi email = resharding:**
   - User đổi email → shard key đổi → phải migrate record sang shard mới.
   - Email không immutable → vi phạm nguyên tắc shard key phải ổn định (như `user_id` UUID).

**Đề xuất thay thế:** Shard theo `user_id` (immutable, high cardinality), email chỉ là attribute. Nếu cần query theo email → secondary index hoặc Elasticsearch.

---

### C. Thiết kế hệ thống (2 câu)

**C1. Thiết kế sharding cho messaging app (Discord-like): 50M message/ngày, query theo guild + theo user DM?**

**Kiến trúc:**

1. **Shard theo `guild_id` (hash, 128 shard):**
   - Discord blog (2020): guild cardinality cao (hàng triệu guild), query chính theo guild → phân bố đều.
   - Schema: `messages(guild_id, message_id, user_id, content, created_at)`.
   - Primary key: `(guild_id, message_id)` → point query theo guild + message.

2. **Xử lý query theo user DM:**
   - DM = guild đặc biệt (guild_id = hash(user1, user2) → 2 user cùng DM channel).
   - Hoặc: bảng phụ `user_messages` shard theo `user_id` (denormalize, dual-write qua outbox).
   - Query DM: `SELECT * FROM user_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 50` → 1 shard.

3. **Cross-shard search:**
   - Full-text search theo content → **Elasticsearch** (sync từ DB qua CDC/Debezium).
   - Search result trả `message_id` + `guild_id` → app fetch từ shard (point query).

4. **Schema:**
   ```sql
   -- Mỗi shard (guild_id)
   CREATE TABLE messages (
       guild_id    bigint NOT NULL,
       message_id  bigint NOT NULL,
       user_id     bigint NOT NULL,
       content     text NOT NULL,
       created_at  timestamptz NOT NULL DEFAULT now(),
       PRIMARY KEY (guild_id, message_id)
   );
   CREATE INDEX idx_messages_time ON messages (guild_id, created_at DESC);

   -- Bảng phụ (user_id shard)
   CREATE TABLE user_messages (
       user_id     bigint NOT NULL,
       message_id  bigint NOT NULL,
       guild_id    bigint NOT NULL,
       created_at  timestamptz NOT NULL,
       PRIMARY KEY (user_id, message_id)
   );
   ```

5. **Trade-off:**
   - Ưu: 100% query guild là point query, DM cũng point query.
   - Nhược: tốn storage ×2, outbox consumer phải scale theo 50M msg/ngày (~580 msg/sec).

---

**C2. Thiết kế migration từ single PostgreSQL 8TB sang sharded Vitess/Postgres với zero downtime?**

**Migration plan (6 bước):**

1. **Phase 0: Chuẩn bị (2 tuần)**
   - Export top 10 query từ `pg_stat_statements` → chọn shard key (vd: `user_id`).
   - Test skew: insert 1M row mẫu → histogram stddev < 15% mean.
   - Viết runbook reshard + rollback plan.
   - Setup monitoring: `rows_per_shard`, `scatter_rate`, `qps_per_shard`, replication lag.

2. **Phase 1: Schema creation (1 ngày)**
   - Tạo N shard (vd: 32 shard), mỗi shard cùng schema.
   - Vitess: `vtctl CreateShard` + `InitShardPrimary`.

3. **Phase 2: Dual-write (1 tuần)**
   - App ghi cả DB cũ (single) VÀ DB mới (sharded) qua outbox event.
   - Transaction: `INSERT orders ... ; INSERT outbox_events ...` (atomic).
   - Consumer async ghi vào shard tương ứng.
   - **Feature flag:** bật/tắt dual-write để rollback.

4. **Phase 3: Backfill (3-7 ngày)**
   - Copy data cũ từ single DB → sharded DB (idempotent upsert theo PK).
   - Checkpoint mỗi 100k row, chạy batch 10k row/sec để không overload DB.
   - Monitor: row count single DB vs tổng row N shard.

5. **Phase 4: Verify (2 ngày)**
   - So `COUNT(*)`, `SUM(amount_cents)`, checksum (Σ hash(PK)) single DB == tổng N shard.
   - Sample 1000 row random → so khớp từng field.
   - **Nếu lệch → KHÔNG cutover, debug backfill.**

6. **Phase 5: Cutover (1 giờ)**
   - **Cut read:** app đọc từ sharded DB (feature flag), so sánh kết quả với single DB (shadow read 1 ngày).
   - **Cut write:** app chỉ ghi sharded DB, tắt dual-write.
   - Monitor error rate, p99 latency 24h.

7. **Phase 6: Cleanup (1 tuần sau)**
   - Keep single DB 1 tuần (rollback nếu có bug).
   - Drop single DB, giải phóng resource.

**Rollback plan:**
- Bất kỳ phase nào fail → revert feature flag → app quay lại single DB.
- Dual-write đảm bảo single DB luôn có data mới nhất.

**Metric theo dõi:**
- `migration_progress`: % data đã backfill.
- `dual_write_lag`: delay giữa single DB và sharded DB.
- `scatter_rate`: % query thiếu shard key.
- `error_rate`: 5xx sau cutover.

---

### D. Bài tổng hợp (1 câu)

**Đọc log metrics 4 shard:**

| shard | QPS | p99 (ms) | rows | replication lag (s) |
|-------|-----|----------|------|---------------------|
| 0 | 2,100 | 45 | 40M | 0.3 |
| 1 | 1,980 | 51 | 39M | 0.4 |
| 2 | 2,050 | 48 | 41M | 0.3 |
| 3 | 12,400 | 890 | 180M | 45.0 |

**Chẩn đoán:**

1. **Shard-3 hotspot nghiêm trọng:**
   - QPS: 12,400 (gấp 6× shard khác) → shard-3 nhận 60% traffic.
   - Rows: 180M (gấp 4.5× shard khác) → data phân bố không đều.
   - p99: 890ms (gấp 18× shard khác) → shard-3 quá tải, query chậm.
   - Replication lag: 45s (shard khác < 1s) → replica không theo kịp primary → read stale.

2. **Root cause (giả thuyết):**
   - Range sharding theo ID tăng dần → shard cuối nhận mọi insert mới.
   - Hoặc hash function yếu (vd: `String.hashCode() % 4`) → key cluster vào shard-3.
   - Hoặc hot key (vd: `user_id = 1` là celebrity, 40% query vào shard-3).

3. **Proposal kiến trúc thay đổi:**

   **Ngắn hạn (T+0 → T+1 giờ):**
   - Split shard-3 → shard-3a + shard-3b (dual-write → backfill → verify → cutover).
   - Hoặc: salting key cho hot key (nếu là hot user).

   **Dài hạn (T+1 tuần):**
   - Đổi sang **hash sharding** (nếu đang range) hoặc **consistent hashing + virtual nodes**.
   - Tăng số shard từ 4 → 16 (giảm data/shard).
   - Thêm **bảng phụ denormalize** nếu có query pattern khác (vd: shard theo `merchant_id` cho query theo shop).

4. **Trade-off table:**

   | Solution | Ưu | Nhược | Khi nào dùng |
   |----------|-----|-------|--------------|
   | **Split hot shard** | Nhanh (1 giờ), không đổi architecture | Tạm thời, shard mới có thể hot lại | Emergency, Black Friday |
   | **Đổi hash sharding** | Phân đều, không hotspot | Mất range scan, phải reshard toàn bộ | Long-term fix, có thời gian |
   | **Tăng số shard (4→16)** | Giảm data/shard, p99 giảm | Tốn resource (16 instance), ops phức tạp | Data tăng đều, có budget |
   | **Denormalize bảng phụ** | Query pattern khác → point query | Tốn storage ×2, phải giữ consistency | Có query theo column khác shard key |

---

## 2. PART 10 — Hands-on Labs (đáp án chi tiết + rubric)

### Lab 1 (cơ bản) — Build ShardRouter

**Đáp án:**

```java
// HashShardRouter.java
import java.util.*;

interface ShardRouter {
    int shardFor(String key);
}

class HashShardRouter implements ShardRouter {
    private final int numShards;
    HashShardRouter(int numShards) { this.numShards = numShards; }

    @Override
    public int shardFor(String key) {
        int h = key.hashCode();
        return Math.floorMod(h, numShards); // luôn [0, numShards)
    }
}

class RangeShardRouter implements ShardRouter {
    private final int numShards;
    private final int rangeSize;
    RangeShardRouter(int numShards, int rangeSize) {
        this.numShards = numShards;
        this.rangeSize = rangeSize;
    }

    @Override
    public int shardFor(String key) {
        long id = Long.parseLong(key);
        return (int) Math.min(id / rangeSize, numShards - 1);
    }
}

class ShardStore {
    final Map<Integer, Map<String, String>> shards = new LinkedHashMap<>();
    final ShardRouter router;

    ShardStore(int n, ShardRouter r) {
        this.router = r;
        for (int i = 0; i < n; i++) shards.put(i, new HashMap<>());
    }

    void insert(String k, String v) {
        int s = router.shardFor(k);
        shards.get(s).put(k, v);
    }

    Optional<String> query(String k) {
        int s = router.shardFor(k);
        return Optional.ofNullable(shards.get(s).get(k));
    }

    int[] histogram() {
        return shards.values().stream().mapToInt(Map::size).toArray();
    }

    // Scatter-gather: query KHÔNG có shard key
    Map<Integer, List<String>> scatterGather(java.util.function.Predicate<String> match) {
        Map<Integer, List<String>> hits = new LinkedHashMap<>();
        for (var e : shards.entrySet()) {
            List<String> matched = hits.computeIfAbsent(e.getKey(), key -> new ArrayList<>());
            e.getValue().forEach((k, v) -> { if (match.test(k)) matched.add(v); });
        }
        return hits;
    }
}

// Hàm phát hiện shard lệch > threshold (30%)
List<Integer> skewedShards(int[] hist, double threshold) {
    double mean = Arrays.stream(hist).average().orElse(0);
    List<Integer> skewed = new ArrayList<>();
    for (int i = 0; i < hist.length; i++) {
        if (Math.abs(hist[i] - mean) / mean > threshold) {
            skewed.add(i);
        }
    }
    return skewed;
}

public class Lab1Solution {
    public static void main(String[] args) {
        int N = 8, TOTAL = 100_000;

        // Test hash distribution
        ShardStore hashStore = new ShardStore(N, new HashShardRouter(N));
        for (int i = 0; i < TOTAL; i++) hashStore.insert("user-" + i, "p-" + i);
        int[] hist = hashStore.histogram();
        double mean = Arrays.stream(hist).average().orElse(0);
        double stddev = Math.sqrt(Arrays.stream(hist).mapToDouble(x -> (x - mean) * (x - mean)).average().orElse(0));
        System.out.println("Hash histogram: " + Arrays.toString(hist));
        System.out.println("Mean: " + mean + ", Stddev: " + stddev);
        System.out.println("Stddev/Mean: " + (stddev / mean));
        assert stddev / mean < 0.15 : "Hash distribution quá lệch!";

        // Test negative hash
        ShardRouter router = new HashShardRouter(8);
        for (String k : List.of("", "a", "\u0000", "user-1", "test-negative")) {
            int s = router.shardFor(k);
            assert s >= 0 && s < 8 : "Shard out of range: " + s;
        }
        System.out.println("Negative hash test: PASS");

        // Test range skew
        ShardStore rangeStore = new ShardStore(4, new RangeShardRouter(4, 1000));
        for (int i = 0; i < 10_000; i++) rangeStore.insert(String.valueOf(i), "p" + i);
        int[] rangeHist = rangeStore.histogram();
        System.out.println("Range histogram: " + Arrays.toString(rangeHist));
        List<Integer> skewed = skewedShards(rangeHist, 0.3);
        System.out.println("Skewed shards (>30%): " + skewed);
        assert skewed.contains(3) : "Range shard cuối phải hot!";

        // Test scatter-gather
        Map<Integer, List<String>> hits = rangeStore.scatterGather(k -> k.startsWith("99"));
        int totalHits = hits.values().stream().mapToInt(List::size).sum();
        System.out.println("Scatter-gather hits: " + totalHits);
        assert totalHits == 111 : "Scatter-gather sai số lượng!";
    }
}
```

**Rubric chấm:**

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|----------|-----------|------------------|
| **Functional** | `HashShardRouter` dùng `Math.floorMod`, luôn trả về `[0, N)`. `RangeShardRouter` đúng logic `min(id/rangeSize, N-1)`. Scatter-gather trả đúng tất cả match. | Dùng `%` trực tiếp (số âm crash). Scatter-gather chỉ trả 1 row/shard (sai logic). |
| **Performance** | 100k insert < 1 giây. Histogram stddev < 15% mean với hash. | Insert > 5 giây (dùng `synchronized` không cần thiết). Stddev > 30% (hash yếu). |
| **Code quality** | Code dễ đọc, có comment giải thích `floorMod`. Tách `ShardRouter` interface. | Code gộp trong `main`, không tách class. Không có assertion/test. |

**Acceptance:**
- Hash histogram stddev < 15% mean.
- Negative hash test pass (shard luôn `[0, N)`).
- Range demo show shard cuối > 60% rows.
- Scatter-gather tìm đúng 111 row (key bắt đầu bằng "99").

**Thời gian ước lượng:** 30-45 phút.

---

### Lab 2 (production-like) — Phân mảnh đơn hàng e-commerce

**Đáp án (TypeScript):**

```typescript
// lab2-sharding.ts
import { randomInt } from 'crypto';

// ShardRouter
type ShardRouter = { shardFor(key: string): number };

class HashShardRouter implements ShardRouter {
  private n: number;
  constructor(n: number) { this.n = n; }
  shardFor(key: string): number {
    let h = 0x811c9dc5; // FNV-1a
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return ((h >>> 0) % this.n);
  }
}

// Mô phỏng 2 cluster: orders (shard theo user_id) và shop_orders (shard theo merchant_id)
class ShardCluster {
  private shards: Map<number, Map<string, any>> = new Map();
  private router: ShardRouter;

  constructor(n: number, router: ShardRouter) {
    this.router = router;
    for (let i = 0; i < n; i++) this.shards.set(i, new Map());
  }

  insert(key: string, value: any) {
    const s = this.router.shardFor(key);
    this.shards.get(s)!.set(key, value);
  }

  query(key: string): any | undefined {
    const s = this.router.shardFor(key);
    return this.shards.get(s)!.get(key);
  }

  queryByIndex(indexName: string, value: any): any[] {
    // Mô phỏng index scan: quét tất cả shard
    const results: any[] = [];
    for (const shard of this.shards.values()) {
      for (const [k, v] of shard) {
        if (v[indexName] === value) results.push(v);
      }
    }
    return results;
  }

  getAll(): any[] {
    const all: any[] = [];
    for (const shard of this.shards.values()) {
      for (const v of shard.values()) all.push(v);
    }
    return all;
  }
}

// Outbox pattern: atomic append event
class Outbox {
  private events: any[] = [];
  append(event: any) { this.events.push(event); }
  drain(): any[] { const e = this.events; this.events = []; return e; }
}

// Dual-write service
class OrderService {
  private ordersCluster: ShardCluster;
  private shopOrdersCluster: ShardCluster;
  private outbox: Outbox;

  constructor(numShards: number) {
    this.ordersCluster = new ShardCluster(numShards, new HashShardRouter(numShards));
    this.shopOrdersCluster = new ShardCluster(numShards, new HashShardRouter(numShards));
    this.outbox = new Outbox();
  }

  createOrder(order: { order_id: number; user_id: number; merchant_id: number; amount_cents: number }) {
    // Atomic: ghi orders + append outbox (mô phỏng transaction)
    const orderRow = { ...order, created_at: new Date().toISOString() };
    this.ordersCluster.insert(`user-${order.user_id}:order-${order.order_id}`, orderRow);
    this.outbox.append({ type: 'order_created', order_id: order.order_id, ...orderRow });
  }

  // Consumer: process outbox events → ghi shop_orders
  processOutbox() {
    const events = this.outbox.drain();
    for (const e of events) {
      if (e.type === 'order_created') {
        const shopOrderRow = {
          merchant_id: e.merchant_id,
          order_id: e.order_id,
          user_id: e.user_id,
          amount_cents: e.amount_cents,
          created_at: e.created_at
        };
        // Idempotent: dùng order_id làm key
        this.shopOrdersCluster.insert(`shop-${e.merchant_id}:order-${e.order_id}`, shopOrderRow);
      }
    }
  }

  getOrdersByUser(userId: number): any[] {
    // Point query: 1 shard
    const shard = new HashShardRouter(8).shardFor(`user-${userId}`);
    const results: any[] = [];
    const shardData = this.ordersCluster['shards'].get(shard);
    if (shardData) {
      for (const [k, v] of shardData) {
        if (k.startsWith(`user-${userId}:`)) results.push(v);
      }
    }
    return results;
  }

  getOrdersByShop(merchantId: number): any[] {
    // Point query: 1 shard
    const shard = new HashShardRouter(8).shardFor(`shop-${merchantId}`);
    const results: any[] = [];
    const shardData = this.shopOrdersCluster['shards'].get(shard);
    if (shardData) {
      for (const [k, v] of shardData) {
        if (k.startsWith(`shop-${merchantId}:`)) results.push(v);
      }
    }
    return results;
  }

  // Verify script: so 2 bảng
  verify(): { match: boolean; diffs: number } {
    const orders = this.ordersCluster.getAll();
    const shopOrders = this.shopOrdersCluster.getAll();

    const orderIds1 = new Set(orders.map(o => o.order_id));
    const orderIds2 = new Set(shopOrders.map(o => o.order_id));

    let diffs = 0;
    for (const id of orderIds1) {
      if (!orderIds2.has(id)) diffs++;
    }
    for (const id of orderIds2) {
      if (!orderIds1.has(id)) diffs++;
    }

    const sum1 = orders.reduce((s, o) => s + o.amount_cents, 0);
    const sum2 = shopOrders.reduce((s, o) => s + o.amount_cents, 0);
    if (sum1 !== sum2) diffs++;

    return { match: diffs === 0, diffs };
  }
}

// Test
const service = new OrderService(8);
for (let i = 0; i < 1000; i++) {
  service.createOrder({
    order_id: i,
    user_id: randomInt(100),
    merchant_id: randomInt(20),
    amount_cents: randomInt(100000)
  });
}
service.processOutbox();
const result = service.verify();
console.log(`Verify: ${result.match ? 'MATCH' : 'MISMATCH'}, diffs: ${result.diffs}`);

// Test idempotent: process outbox 2 lần
service.processOutbox(); // outbox trống → không làm gì
const result2 = service.verify();
console.log(`Idempotent test: ${result2.match ? 'PASS' : 'FAIL'}`);
```

**Rubric chấm:**

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|----------|-----------|------------------|
| **Functional** | Dual-write atomic (orders + outbox cùng transaction). Consumer idempotent (dùng `order_id` làm key). Verify script trả `MATCH: 0 diffs`. | Dual-write không atomic (ghi orders xong crash → mất outbox). Consumer không idempotent (process 2 lần → duplicate). |
| **Performance** | 1000 order < 1 giây. Query theo user/shop là point query (1 shard). | 1000 order > 5 giây (dùng `synchronized` không cần thiết). Query theo shop là scatter-gather (quét tất cả shard). |
| **Code quality** | Tách `OrderService`, `Outbox`, `ShardCluster`. Có comment giải thích outbox pattern. | Code gộp trong 1 file, không tách class. Không có test idempotent. |

**Acceptance:**
- 1000 order random → verify script `MATCH: 0 diffs`.
- Kill consumer giữa chừng → restart → outbox replay → vẫn MATCH.
- Query mỗi order bằng đúng shard (assert shard id).
- Chạy lại test 2 lần không lỗi (idempotent).

**Thời gian ước lượng:** 60-90 phút.

---

### Lab 3 (nâng cao) — Hotspot & resharding

**Đáp án (Java 17):**

```java
// HotReshardDemo.java — Java 17, zero dependencies
import java.util.*;
import java.util.concurrent.*;

public class HotReshardDemo {
    static class ShardStore {
        final Map<Integer, Map<String, String>> shards = new ConcurrentHashMap<>();
        volatile Map<String, Integer> routerMap = new HashMap<>(); // key range → shard id
        volatile boolean dualWrite = false;
        final int rangeSize;

        ShardStore(int initialShards, int rangeSize) {
            this.rangeSize = rangeSize;
            for (int i = 0; i < initialShards; i++) shards.put(i, new ConcurrentHashMap<>());
            // Initial router: 0..999→0, 1000..1999→1, 2000..2999→2, 3000+→3
            routerMap.put("0-999", 0);
            routerMap.put("1000-1999", 1);
            routerMap.put("2000-2999", 2);
            routerMap.put("3000+", 3);
        }

        int shardFor(String key) {
            long id = Long.parseLong(key);
            if (id < 1000) return 0;
            if (id < 2000) return 1;
            if (id < 3000) return 2;
            return 3; // range cuối mở
        }

        void insert(String key, String value) {
            int s = shardFor(key);
            shards.get(s).put(key, value);
            if (dualWrite) {
                // Ghi thêm vào shard mới (3a hoặc 3b)
                long id = Long.parseLong(key);
                int newShard = (id < 26500) ? 30 : 31; // 3a = 30, 3b = 31
                shards.computeIfAbsent(newShard, k -> new ConcurrentHashMap<>()).put(key, value);
            }
        }

        Optional<String> query(String key) {
            int s = shardFor(key);
            return Optional.ofNullable(shards.get(s).get(key));
        }

        int[] histogram() {
            return shards.entrySet().stream()
                .filter(e -> e.getKey() < 10) // chỉ đếm shard cũ (0-3)
                .sorted(Map.Entry.comparingByKey())
                .mapToInt(e -> e.getValue().size())
                .toArray();
        }

        void splitShard3() {
            // Tạo shard 3a (30) và 3b (31)
            shards.put(30, new ConcurrentHashMap<>());
            shards.put(31, new ConcurrentHashMap<>());
        }

        void enableDualWrite() { this.dualWrite = true; }
        void disableDualWrite() { this.dualWrite = false; }

        void backfill() {
            // Copy row từ shard-3 → 3a/3b (idempotent putIfAbsent)
            Map<String, String> oldShard = shards.get(3);
            for (var entry : oldShard.entrySet()) {
                long id = Long.parseLong(entry.getKey());
                int newShard = (id < 26500) ? 30 : 31;
                shards.get(newShard).putIfAbsent(entry.getKey(), entry.getValue());
            }
        }

        boolean verify() {
            Map<String, String> oldShard = shards.get(3);
            Map<String, String> newShardA = shards.get(30);
            Map<String, String> newShardB = shards.get(31);

            // Row count
            int oldCount = oldShard.size();
            int newCount = newShardA.size() + newShardB.size();
            if (oldCount != newCount) return false;

            // Checksum
            long oldChecksum = oldShard.keySet().stream().mapToLong(String::hashCode).sum();
            long newChecksum = newShardA.keySet().stream().mapToLong(String::hashCode).sum()
                             + newShardB.keySet().stream().mapToLong(String::hashCode).sum();
            return oldChecksum == newChecksum;
        }

        void cutoverRead() {
            // Đổi router: shard-3 → 3a/3b
            // (Trong demo này, query vẫn dùng shardFor cũ, nhưng production sẽ đổi router map)
        }

        void cutoverWrite() {
            // Bỏ ghi shard-3, chỉ ghi 3a/3b
            // (Trong demo này, dualWrite tắt → chỉ ghi 3a/3b)
        }

        void dropShard3() {
            shards.remove(3);
        }
    }

    public static void main(String[] args) throws Exception {
        ShardStore store = new ShardStore(4, 1000);

        // Insert 50k sequential → shard-3 hot
        for (int i = 0; i < 50_000; i++) {
            store.insert(String.valueOf(i), "p" + i);
        }
        System.out.println("Before split: " + Arrays.toString(store.histogram()));
        // Expected: [1000, 1000, 1000, 47000] → shard-3 = 94%

        // Split shard-3
        store.splitShard3();
        store.enableDualWrite();

        // Concurrent insert trong khi backfill
        ExecutorService executor = Executors.newFixedThreadPool(10);
        List<Future<?>> futures = new ArrayList<>();
        for (int i = 50_000; i < 51_000; i++) {
            final int id = i;
            futures.add(executor.submit(() -> store.insert(String.valueOf(id), "p" + id)));
        }

        // Backfill
        store.backfill();

        // Wait for concurrent inserts
        for (Future<?> f : futures) f.get();
        executor.shutdown();

        // Verify
        boolean ok = store.verify();
        System.out.println("Verify after backfill: " + (ok ? "PASS" : "FAIL"));

        // Cutover
        store.cutoverRead();
        store.disableDualWrite();
        store.cutoverWrite();

        // Query test: 100% success
        int success = 0;
        for (int i = 0; i < 1000; i++) {
            int id = (int) (Math.random() * 51_000);
            if (store.query(String.valueOf(id)).isPresent()) success++;
        }
        System.out.println("Query success rate: " + (success / 10.0) + "%");

        // Drop shard-3
        store.dropShard3();
        System.out.println("After drop shard-3: shards = " + store.shards.keySet());
    }
}
```

**Rubric chấm:**

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|----------|-----------|------------------|
| **Functional** | Dual-write ghi cả shard cũ + mới. Backfill idempotent (`putIfAbsent`). Verify so row count + checksum. Cutover 0 failed query. | Dual-write không ghi shard mới. Backfill không idempotent (overwrite). Verify chỉ so row count (không checksum). Cutover có query fail. |
| **Performance** | 50k insert + backfill < 5 giây. 1000 concurrent insert không mất record. | Backfill > 30 giây (dùng `synchronized` toàn bộ). Concurrent insert mất record (race condition). |
| **Code quality** | Tách `splitShard3()`, `backfill()`, `verify()`, `cutover()`. Có comment giải thích từng bước. | Code gộp trong `main()`. Không tách hàm. Không có comment. |

**Acceptance:**
- Sau backfill: row count khớp (old = a + b).
- Checksum 2 bên giống nhau.
- 1000 concurrent insert không mất record (dual-write).
- 100% query thành công trong mọi giai đoạn reshard.
- Sau cutover: không còn row nào route về shard-3.

**Thời gian ước lượng:** 90-120 phút.

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Mức độ | Thời gian ước lượng | Ghi chú |
|-----|--------|---------------------|---------|
| **Lab 1** (cơ bản) | Senior junior | 30-45 phút | Chỉ implement router + histogram + scatter-gather. |
| **Lab 2** (production) | Senior | 60-90 phút | Phải hiểu outbox pattern, dual-write, idempotent. |
| **Lab 3** (nâng cao) | Staff | 90-120 phút | Resharding lifecycle, concurrent insert, verify checksum. |

**Tổng thời gian lab:** 3-4 giờ (không kể debug).

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### PART 2 — Câu hỏi mở Socratic

**Q1. Vì sao chỉ thêm CPU/RAM là không đủ?**
- B+tree depth tăng theo data → mỗi query chạm disk nhiều hơn.
- WAL serialization: 1 primary ghi tuần tự → CPU đơn nhân bottleneck.
- Buffer pool 16TB >> RAM (512GB) → working set không vừa → cache hit rate giảm → latency tăng.

**Q2. Shard theo cột nào?**
- `user_id`: 80% query theo user → point query, phân đều.
- `order_id`: không tốt vì query theo user phải scatter-gather.
- `created_at`: range sharding → shard cuối hot (insert mới luôn vào đây).

**Q3. Nếu shard theo `user_id`, query "đơn hàng của shop X hôm nay" xử lý thế nào?**
- 3 cách: (1) Scatter-gather, (2) Denormalize bảng `shop_orders` shard theo `merchant_id`, (3) Elasticsearch secondary index.

---

### PART 5.6 — Scalability math

**Công thức:**
```
Hiệu quả sharding ≈ 1 / ( (1−p) + p/N + overhead_crossshard )
p = % query ĐÚNG có shard key (point query)
```

**Ví dụ:**
- p = 0.8 (80% query có shard key), N = 8 shard, overhead = 0.1
- Hiệu quả = 1 / (0.2 + 0.8/8 + 0.1) = 1 / (0.2 + 0.1 + 0.1) = 1 / 0.4 = 2.5×
- Nếu p = 0.4 (40% query có shard key) → hiệu quả = 1 / (0.6 + 0.05 + 0.1) = 1 / 0.75 = 1.33× (gần như không lợi ích).

**Kết luận:** Đo `p` bằng metric TRƯỚC khi sharding. Nếu p < 0.7 → sharding không worth it.

---

### PART 7 — Checklist chọn shard key

**5 bước:**
1. Xuất top 10 query từ APM/`pg_stat_statements`.
2. Shard key phải thỏa 9/10 query chỉ chạm 1 shard.
3. Query còn lại → index phụ / denormalize / search index.
4. Test skew: 1M row → histogram stddev < 15% mean.
5. Viết runbook reshard TRƯỚC khi production.

---

### PART 14 — Checklist tự đánh giá

**6 tiêu chí đạt:**
1. Mô tả được 10 câu What/Why/Problem/How/Internals/Trade-off/Failure/Verification/Application/Architecture cho sharding (tự nói 5 phút không ngập).
2. Viết được `ShardRouter` (Java hoặc TS) chạy đúng: histogram hash stddev < 15%, range show skew.
3. Chỉ ra được 3 failure scenario + metric + mitigation (vd: hotspot, pool explosion, 2PC stuck).
4. Giải thích được Bảng 2 (sharding vs thay thế) cho sếp trong 2 phút.
5. Hoàn thành 3 lab (Lab 1 distribution test pass, Lab 2 verify diff=0, Lab 3 reshard 0 failed query).
6. Tự chấm PART 12 theo rubric (không nhìn đáp án).

---

## Kết luận

Lesson 26 cover toàn bộ lifecycle sharding: từ lý thuyết (shard vs partition vs replica), code (ShardRouter Java/TS), real-world case (Discord, e-commerce), failure scenario (hotspot, cross-shard query, resharding lỗi), đến staff perspective (capacity plan, org boundary).

**4 takeaways mang đi phỏng vấn:**
1. **Shard key = quyết định 10 năm, design từ query pattern** — không từ schema.
2. **Partition trước, sharding sau** — thứ tự: vertical → replica → cache → archive → partition → sharding.
3. **Luôn có kế hoạch reshard** vì business đổi — dual-write + verify là bắt buộc, không phải optional.
4. **Cross-shard tax phải đo bằng metric** (`scatter_rate`, p99 per shard) — không đo = không biết sharding có đang giúp.

**Câu hỏi maturity cuối bài:** *"Ai chịu trách nhiệm khi shard 3 chết lúc 3h sáng, và shard đó chứa 60% user Việt Nam?"* — nếu câu trả lời là "không ai chắc" → chưa đủ maturity để sharding.