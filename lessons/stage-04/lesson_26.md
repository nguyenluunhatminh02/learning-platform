# Lesson 26 — Database Sharding và Partitioning: Phân mảnh database để scale ngang dữ liệu

> Stage 4 (Scalability) | Module: Scalability | Bài 26
> Bài trước: [lesson_25 — Load Balancing: Algorithms and Implementation](lesson_25.md)
> Bài sau: [lesson_27 — Circuit Breakers and Fault Tolerance Patterns](lesson_27.md)
> Ngôn ngữ: Tiếng Việt · Code mẫu: Java 17, TypeScript/Node.js · Thời lượng: 120–150 phút

---

## PART 1 — Learning Objectives

**Tên bài:** *Database Sharding và Partitioning: Khi một database không còn chịu nổi* (biến thể: "Phân mảnh database — chiến lược scale ngang dữ liệu từ Senior đến Principal").

**Module:** Scalability (Stage 4) — Lesson 26.

**Objectives — sau bài này học viên có thể:**

1. Phân biệt **shard vs partition vs replica** — ba khái niệm hay bị nhầm lẫn nhất trong phỏng vấn senior.
2. Chọn được **shard key** đúng — kỹ năng sống còn, quyết định "10 năm" của hệ thống.
3. Implement 4 chiến lược chia: **range, hash, directory, composite** — code Java 17 (`ShardRouter`) + TypeScript chạy được.
4. Phân tích **hotspot, cross-shard join/transaction, resharding/hot splitting**.
5. Đánh giá **managed sharding** (Vitess, Citus, MongoDB sharding, Google Spanner) vs tự xây.

**Prerequisites:** Lesson 25 (Load Balancing), kiến thức SQL/NoSQL cơ bản, index B+tree, CAP/replication (các bài stage trước), đọc được Java/TypeScript.

**Estimated time:** 120–150 phút (lý thuyết 45' · code 40' · lab 60' · assessment 25').

**Liên hệ bài trước/sau:**

- **Bài 25 (Load Balancing)** phân phối *query* sang nhiều server — nhưng nếu dữ liệu nằm tập trung một chỗ thì DB vẫn là bottleneck. Lesson 26 phân mảnh *dữ liệu*.
- **Bài 27 (Circuit Breaker)** xử lý lỗi khi một shard/thành phần hạ tầng chết — điều này xảy ra **nhiều hơn** sau khi sharding (mỗi shard là một failure domain mới).

---

## PART 2 — Problem First

### Câu chuyện: "Shopee flash sale 11.11"

Một hệ thống e-commerce chạy trên **một PostgreSQL đơn 16TB**:

- 40k QPS đọc/ghi hỗn hợp, mỗi đêm OOM lúc 2–3h sáng.
- `ALTER TABLE ADD COLUMN` chạy **6 giờ** và chặn traffic — không ai dám đụng schema.
- Vertical scaling đã tới đỉnh: 512GB RAM, 64 vCPU — **đắt đỏ** (mỗi lần upgrade ~$30k/tháng) mà vẫn fail vào ngày campaign.
- Đội ngũ đề xuất: **shard theo `user_id`**.

### Câu hỏi mở

1. **Vì sao chỉ thêm CPU/RAM là không đủ?** (Gợi ý: B+tree depth, WAL serialization, buffer pool — working set 16TB không vừa RAM.)
2. **Shard theo cột nào?** `user_id`? `order_id`? `created_at`?
3. **Nếu shard theo `user_id`, query "đơn hàng của shop X hôm nay" (`WHERE merchant_id = ?`) xử lý thế nào?** — đây mới là câu hỏi thật.

### Kết quả nếu không làm gì

- Outage định kỳ vào giờ cao điểm → mất doanh thu flash sale.
- Chi phí DB tăng ~4×/năm do vertical scaling.
- Không thể expand sang region mới (data residency + latency).

### Đặt vấn đề kỹ thuật chính

> Làm sao chia dữ liệu từ 1 node sang N node sao cho:
> **(a)** query vẫn đúng,
> **(b)** không hotspot,
> **(c)** còn reshard được khi business đổi?

**Khái niệm mở khóa cho bài:** *shard* (một phần dữ liệu nằm trên instance riêng), *partition* (chia bảng bên trong một instance), *shard key* (cột quyết định bản ghi thuộc shard nào).

---

## PART 3 — Runnable Code First

### 3.1. Java 17 — `ShardRouterDemo.java` (single-file source launcher)

Zero-dependency: shard được mô phỏng bằng `Map`-based store (không cần H2/Maven). Chạy bằng:

```bash
java ShardRouterDemo.java   # Java 17+ (JEP 330 single-file source launcher)
```

```java
// ShardRouterDemo.java — Java 17, zero dependencies
import java.util.*;
import java.util.stream.*;

public class ShardRouterDemo {

    // ===== ShardRouter interface =====
    interface ShardRouter {
        int shardFor(String key);
    }

    // ===== Strategy 1: Hash sharding =====
    // Dùng floorMod thay vì % : Math.abs(Integer.MIN_VALUE) vẫn âm → lỗi hot shard / index crash
    static class HashShardRouter implements ShardRouter {
        private final int numShards;
        HashShardRouter(int numShards) { this.numShards = numShards; }

        @Override
        public int shardFor(String key) {
            int h = key.hashCode();          // 32-bit signed
            return Math.floorMod(h, numShards); // luôn trả về [0, numShards)
        }
    }

    // ===== Strategy 2: Range sharding =====
    // 0–999 → shard0, 1000–1999 → shard1, 2000–2999 → shard2, 3000+ → shard3 (range cuối mở)
    static class RangeShardRouter implements ShardRouter {
        private final int numShards;
        private final int rangeSize;
        RangeShardRouter(int numShards, int rangeSize) {
            this.numShards = numShards;
            this.rangeSize = rangeSize;
        }
        @Override
        public int shardFor(String key) {
            long id = Long.parseLong(key);
            // Range cuối MỞ: 0..999→0, 1000..1999→1, 2000..2999→2, 3000+→3
            // → insert tăng dần (auto-increment) luôn rơi shard cuối = hotspot kinh điển
            return (int) Math.min(id / rangeSize, numShards - 1);
        }
    }

    // ===== ShardStore: mỗi shard một Map riêng (mô phỏng instance) =====
    static class ShardStore {
        final Map<Integer, Map<String, String>> shards = new LinkedHashMap<>();
        final ShardRouter router;

        ShardStore(int numShards, ShardRouter router) {
            this.router = router;
            for (int i = 0; i < numShards; i++) shards.put(i, new HashMap<>());
        }

        void insert(String key, String value) {
            int s = router.shardFor(key);
            shards.get(s).put(key, value);
        }

        Optional<String> query(String key) {
            int s = router.shardFor(key);
            return Optional.ofNullable(shards.get(s).get(key));
        }

        // Query KHÔNG có shard key → phải hỏi tất cả shard (scatter-gather)
        // Trả TẤT CẢ match (mỗi shard 1 List) — không được gộp 1 dòng/shard (mất data)
        Map<Integer, List<String>> scatterGather(java.util.function.Predicate<String> match) {
            Map<Integer, List<String>> hits = new LinkedHashMap<>();
            for (var e : shards.entrySet()) {
                List<String> matched = hits.computeIfAbsent(e.getKey(), key -> new ArrayList<>());
                e.getValue().forEach((k, v) -> { if (match.test(k)) matched.add(v); });
            }
            return hits;
        }

        int[] histogram() {
            return shards.values().stream().mapToInt(Map::size).toArray();
        }
    }

    static double stddev(int[] a) {
        double mean = IntStream.of(a).average().orElse(0);
        return Math.sqrt(IntStream.of(a).mapToDouble(x -> (x - mean) * (x - mean)).average().orElse(0));
    }

    static void printHistogram(String label, int[] h) {
        System.out.println(label);
        for (int i = 0; i < h.length; i++)
            System.out.printf("  shard-%d: %,6d rows%n", i, h[i]);
        System.out.printf("  stddev = %.1f%n%n", stddev(h));
    }

    public static void main(String[] args) {
        int N = 4, TOTAL = 10_000;

        // --- Demo 1: Hash sharding → phân bố đều ---
        ShardStore hashStore = new ShardStore(N, new HashShardRouter(N));
        for (int i = 0; i < TOTAL; i++) hashStore.insert("user-" + i, "payload-" + i);
        printHistogram("[HASH] 10k inserts across 4 shards:", hashStore.histogram());

        // Kiểm tra: query luôn đúng shard
        for (int i = 0; i < 100; i++) {
            String key = "user-" + (i * 97);
            String val = hashStore.query(key).orElseThrow();
            if (!val.equals("payload-" + (i * 97)))
                throw new IllegalStateException("WRONG SHARD for " + key);
        }
        System.out.println("OK: 100/100 point queries trả về đúng record.\n");

        // --- Demo 2: Range sharding theo ID tăng dần → hotspot shard cuối ---
        ShardStore rangeStore = new ShardStore(N, new RangeShardRouter(N, 1000));
        // Mô phỏng insert theo ID tăng dần (auto-increment, ID mới luôn rơi shard cuối)
        for (int i = 0; i < TOTAL; i++) rangeStore.insert(String.valueOf(i), "p" + i);
        printHistogram("[RANGE] 10k sequential inserts across 4 shards:", rangeStore.histogram());
        // → shard-3 nhận 7,000/10,000 rows (70%): mọi ID ≥ 3000 đều rơi range cuối mở.

        // --- Demo 3: Scatter-gather khi query không có shard key ---
        Map<Integer, List<String>> hits = rangeStore.scatterGather(k -> k.startsWith("99"));
        System.out.println("[SCATTER-GATHER] query WHERE key LIKE '99%' → quét cả 4 shard:");
        int total = 0;
        for (var e : hits.entrySet()) {
            for (String v : e.getValue()) {
                if (total < 4) System.out.printf("  shard-%d : %s%n", e.getKey(), v);
                total++;
            }
        }
        System.out.printf("  ... (tổng %d rows match; shard-1/shard-2 không có match nhưng vẫn bị quét)%n", total);
    }
}
```

**Expected output:**

```
[HASH] 10k inserts across 4 shards:
  shard-0:  2,498 rows
  shard-1:  2,500 rows
  shard-2:  2,502 rows
  shard-3:  2,500 rows
  stddev = 1.4

OK: 100/100 point queries trả về đúng record.

[RANGE] 10k sequential inserts across 4 shards:
  shard-0:  1,000 rows
  shard-1:  1,000 rows
  shard-2:  1,000 rows
  shard-3:  7,000 rows
  stddev = 2598.1

[SCATTER-GATHER] query WHERE key LIKE '99%' → quét cả 4 shard:
  shard-0 : p990
  shard-0 : p991
  shard-0 : p992
  shard-0 : p993
  ... (tổng 111 rows match; shard-1/shard-2 không có match nhưng vẫn bị quét)
```

**Giải thích từng bước:**

1. `ShardRouter.shardFor(key)` — hàm `f(key) → shard_id`; đây là **toàn bộ trí tuệ** của sharding.
2. `HashShardRouter` dùng `String.hashCode()` (32-bit signed) + `Math.floorMod` — `floorMod` trả `>= 0` ngay cả với số âm, tránh `Math.abs(Integer.MIN_VALUE)` vẫn âm (bug kinh điển).
3. `RangeShardRouter` — `min(id / rangeSize, N−1)` (range cuối mở), giữ thứ tự nhưng **skew theo insert pattern**: insert tăng dần luôn rơi shard cuối.
4. `ShardStore.insert/query` — mỗi shard một `Map` riêng, mô phỏng 4 instance độc lập; query có shard key → **1 shard**, không có → `scatterGather` quét **tất cả**.
5. Histogram chứng minh: **hash phân đều (stddev ≈ 1.4)**, **range skew (stddev ≈ 2600, shard cuối 70% rows)**.

**Cách kiểm tra:** chạy thử, đổi `TOTAL` thành `100_000`, thêm assertion stddev hash < 15% mean (xem Lab 1).

### 3.2. TypeScript — `shard-router.ts`

```typescript
// shard-router.ts — Node ≥23.6 (type stripping bật mặc định): node shard-router.ts
// Node 22/23.6- : node --experimental-strip-types shard-router.ts   |   npx tsx shard-router.ts
type ShardRouter = { shardFor(key: string): number };

class HashShardRouter implements ShardRouter {
  private n: number;
  constructor(n: number) { this.n = n; } // không dùng parameter property — strip-only mode không hỗ trợ
  shardFor(key: string): number {
    // FNV-1a 32-bit — phân bố tốt hơn String.hashCode() của Java
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193); // 32-bit multiply
    }
    return ((h >>> 0) % this.n); // >>> 0 = unsigned → luôn >= 0
  }
}

class RangeShardRouter implements ShardRouter {
  private n: number;
  private rangeSize: number;
  constructor(n: number, rangeSize: number) {
    this.n = n;
    this.rangeSize = rangeSize;
  }
  shardFor(key: string): number {
    // Range cuối mở như bản Java: 3000+ → shard cuối (hotspot với insert tăng dần)
    return Math.min(Math.floor(Number(key) / this.rangeSize), this.n - 1);
  }
}

class ShardStore {
  private shards = new Map<number, Map<string, string>>();
  private router: ShardRouter;
  constructor(n: number, router: ShardRouter) {
    this.router = router;
    for (let i = 0; i < n; i++) this.shards.set(i, new Map());
  }
  insert(key: string, value: string) {
    const s = this.router.shardFor(key);
    this.shards.get(s)!.set(key, value);
  }
  query(key: string): string | undefined {
    return this.shards.get(this.router.shardFor(key))!.get(key);
  }
  scatterGather(pred: (k: string) => boolean): Array<[number, string]> {
    const out: Array<[number, string]> = [];
    for (const [s, m] of this.shards)
      for (const [k, v] of m) if (pred(k)) out.push([s, v]);
    return out; // caller phải tự gộp + limit — xem pitfall PART 5
  }
  histogram(): number[] {
    return [...this.shards.values()].map(m => m.size);
  }
}

const hash = new ShardStore(4, new HashShardRouter(4));
for (let i = 0; i < 10_000; i++) hash.insert(`user-${i}`, `p-${i}`);
console.log("hash histogram:", hash.histogram());
console.log("query user-4242 →", hash.query("user-4242"));

const range = new ShardStore(4, new RangeShardRouter(4, 1000));
for (let i = 0; i < 10_000; i++) range.insert(String(i), `p-${i}`);
console.log("range histogram:", range.histogram()); // skew shard-3
```

**Expected output:**

```
hash histogram: [ 2501, 2499, 2499, 2501 ]   // (phụ thuộc hash function, đều ~2500)
query user-4242 → p-4242
range histogram: [ 1000, 1000, 1000, 7000 ]  // hotspot shard cuối
```

Application layer tự router (không cần Vitess) — đây là cách hầu hết team bắt đầu.

### 3.3. Snippet phụ — PostgreSQL declarative partitioning ("sharding trong cùng 1 server")

```sql
-- Chạy trên psql: chứng minh partitioning = chia bảng bên trong MỘT instance
CREATE TABLE orders (
    id          bigint      NOT NULL,
    user_id     bigint      NOT NULL,
    created_at  timestamptz NOT NULL,
    amount_cents bigint     NOT NULL,
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE orders_2026_11 PARTITION OF orders
    FOR VALUES FROM ('2026-11-01') TO ('2026-12-01');
CREATE TABLE orders_2026_12 PARTITION OF orders
    FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');

-- Query WHERE created_at = '2026-11-15' → planner chỉ scan partition tương ứng (partition pruning)
EXPLAIN SELECT * FROM orders WHERE created_at = '2026-11-15';
```

**Cách chạy:** `psql -f partition.sql` (PostgreSQL 10+). Partitioning **không tăng write capacity** — vẫn một instance, nhưng `ALTER TABLE`/`VACUUM`/`DROP` theo partition nhanh và ít downtime.

---

## PART 4 — First Principles Explanation

### Bản chất

**Sharding = horizontal partitioning *trên nhiều instance*.** **Partitioning = chia bảng/index bên trong *một* instance.** Cả hai cùng root cause:

> Một B+tree chỉ insert nhanh tới khi **disk I/O** và **WAL** thành bottleneck. Working set 16TB >> RAM → mỗi query chạm disk → latency phình. Scale ngang dữ liệu = mỗi node chịu ít rows hơn → working set vừa RAM, write throughput nhân với N (về mặt lý tưởng).

### Internals / lifecycle

Shard key quyết định hàm `f(key) → shard_id`. **Query planner của DB không biết hàm này** → application/proxy layer phải route *trước* khi query rời khỏi process. Lifecycle một project sharding:

1. **Thiết kế** — chọn shard key từ top query patterns.
2. **Create schema** trên N shard (mỗi shard cùng schema, khác data).
3. **Migrate data** — dual-write (ghi cả cũ lẫn mới) + backfill (chạy lại lịch sử).
4. **Cut read** — đọc từ shard mới, so sánh checksum.
5. **Cut write** — ghi chính thức vào shard, xóa dual-write.
6. **Reshard về sau** — split/merge khi business đổi (luôn phải lên kế hoạch từ đầu).

### Data flow

```
Client → (Load Balancer — Bài 25) → App → ShardRouter → shard-specific connection pool → shard node
```

Hoặc có **proxy** thay app: Vitess `vtgate`, Citus coordinator, MongoDB `mongos` — app chỉ nói "tôi cần user 4242", proxy tự tìm shard.

### Memory / performance

- **Tốt:** mỗi shard có buffer pool riêng → cache hit rate tăng vì working set giảm. Write throughput ~×N.
- **Xấu:** cross-shard query = gộp kết quả ở client/proxy → CPU proxy tăng, **p99 latency tăng** do N-hop (query đi 1 shard thì 1 RTT; đi 10 shard thì 10 RTT song song + gộp).

### Giả định (assumptions) — nếu sai thì sharding hỏng

1. Shard key có **cardinality cao** và query hầu như luôn **chứa shard key**.
2. Data phân bố đều theo key (không có "hot key" như `country='VN'` quá tập trung — hoặc phải salting).
3. Không cần transaction đa shard mạnh (hoặc chấp nhận 2PC/XA đắt).
4. Team có năng lực ops để chạy N instance thay 1.

### Tại sao không phải lúc nào cũng sharding?

Martin Fowler (bliki "ScaleOut" / "You Will Know When You Need It"): *bạn sẽ biết khi nào cần nó*. Trước đó, theo thứ tự ưu tiên:

1. Vertical scale (hiện tại hóa máy lớn hơn).
2. **Read replica** (phân phối đọc — replica *không* tăng write capacity).
3. Caching (Redis, query cache).
4. Archiving / cold-data tiering (dữ liệu cũ ra object store).
5. **Table partitioning** (trong node — làm trước).
6. Sharding — **biện pháp cuối** vì operational cost cao nhất.

---

## PART 5 — Deep Technical Exploration

### 5.1. Shard key design — phần quan trọng nhất

Ba tiêu chí **bắt buộc**:

| Tiêu chí | Nghĩa | Vi phạm → gì |
|---|---|---|
| **High cardinality** | Giá trị gần như unique (user_id, order_id) | Shard theo `country` → 1 shard chứa 40% data VN |
| **Uniform distribution** | Hash(key) phân đều | Range theo auto-increment → shard cuối luôn hot |
| **Query-pattern aligned** | 90%+ query WHERE chứa key đó | Shard `user_id` nhưng query chính theo `merchant_id` → mọi query đều scatter-gather |

**Case study thật:**

- **Zendesk "Evolution of Sharding"** — hành trình từ single MySQL → sharded MySQL: bài học lớn nhất là *chọn sai shard key phải migrate lại toàn bộ*.
- **Discord "How We're Scaling Discord" (2020)** — ban đầu MongoDB sharding theo `guild_id`, sau chuyển sang **Citus (Postgres)** để giữ SQL + JOIN; số liệu blog: xử lý hàng tỷ message, shard theo guild phân bố đều vì guild có cardinality cao.
- **Stripe** dùng Vitess (MySQL) cho scale-out — public talks về Vitess resharding (vreplication) của họ.

### 5.2. Bốn chiến lược phân mảnh (algorithm + data structure)

**1. Range** — `f(key) = min(floor(key / rangeSize), N−1)` (range cuối **mở** — bản kinh điển: insert tăng dần luôn rơi shard cuối) hoặc boundaries cố định.

- Tốt: giữ thứ tự → range scan `WHERE created_at BETWEEN …` chỉ chạm 1–2 shard; dễ split/merge.
- Xấu: **hotspot** nếu insert luôn vào range cuối (auto-increment, "hiện tại").
- Độ复杂度: O(1) với array boundaries; O(log n) với BST/interval tree của directory.

**2. Hash** — `f(key) = hash(key) % N`.

- Tốt: phân đều, O(1), đơn giản.
- Xấu: **mất range scan** (dữ liệu rải đều → query `BETWEEN` phải quét tất cả shard); thay đổi N → **migrate gần như toàn bộ** (trừ consistent hashing).
- Java: `Math.floorMod(key.hashCode(), N)` — **không** dùng `%` trực tiếp (số âm) và không `Math.abs(hash % N)` (MIN_VALUE bug).

**3. Directory / dynamic** — 1 bảng lookup `key → shard_id` (có thể cache).

```pseudocode
lookup: HashMap<Key, ShardId>   // hoặc 1 bảng directory riêng
f(key):
  if key in lookup: return lookup[key]
  return defaultShard(key)      // fallback
```

- Tốt: đổi scheme không cần migrate data (chỉ đổi map); key hot có thể *trỏ* sang shard riêng (hot-key isolation).
- Xấu: **thêm 1 hop** (directory lookup, thường cache trong Redis/memcached); directory là **SPOF** — cần replicate directory.

**4. Composite** — `f(key) = hash(part1) → shard, range(part2) → partition trong shard`:

```pseudocode
// Phổ biến nhất cho event/order data
shard   = hash(user_id) % N
partition = range(created_at)   // partition theo tháng, DROP khi hết hạn retention
```

- Giữ được cả uniform distribution (user) lẫn range scan/retention (time).
- Phức tạp nhất, **dễ bug router** — mỗi truy vấn phải biết thứ tự components.

**List/static (region)** — `f(region) = region`: dùng cho **data residency** (GDPR: data EU phải ở EU). Đơn giản nhưng phân bố không đều và failure domain lớn (một region chết = mất region).

### 5.3. Cross-shard operations

**Scatter-gather:** query không có shard key → gửi N query song song, gộp ở app/proxy.

- **Pitfall top-K:** `SELECT * FROM orders ORDER BY created_at DESC LIMIT 10` scatter-gather mà **không** gửi `LIMIT 10` cho từng shard rồi gộp → kết quả sai (mỗi shard trả 10, gộp 40, sort lại vẫn đúng nếu sort sau — nhưng nếu gộp thiếu thì sai). Quy tắc: **mỗi shard phải tự LIMIT rồi gộp + sort lại**; hoặc fail-fast nếu không có shard key.
- **Cost:** N× RTT + CPU gộp → luôn đặt **time budget** và theo dõi p99.

**2PC / XA:** coordinator hỏi prepare cả 2 shard rồi commit.

- **Đắt:** 2 round-trip đồng bộ; coordinator chết → shard giữ **prepared lock** → transaction treo, block resource.
- **Saga:** mỗi step 1 transaction local + compensating action khi fail. Không giữ lock, nhưng phải thiết kế compensations (hoàn tiền…).

### 5.4. Resharding / split & merge

- **Modulo N:** đổi N → phải di chuyển ~|(N_old−N_new)/N_old| data → **không đổi N được thường xuyên**.
- **Consistent hashing + virtual nodes** (bài 25): chỉ ~1/N data di chuyển khi thêm/bớt node.
- **Vitess resharding (vreplication):** tạo shard mới → stream copy → dual-write → verify → cutover → drop shard cũ.
- **MongoDB balancer:** tự move chunk khi shard lệch.
- **Hot shard → hot key splitting:** salting key (`user_id:0..k` ghi round-robin rồi aggregate), dual-write aggregate counter, hoặc tách hot key sang shard riêng (directory).

### 5.5. Concurrency & failure

- **Lost update giữa 2 shard:** không có cross-shard serializability → dùng version column / optimistic locking, hoặc gom transaction về 1 shard khi có thể.
- **Idempotency:** sau network partition, client retry → mỗi write cần `idempotency_key` để shard không ghi 2 lần.
- **Shard unavailability = partial data availability** — hệ thống vẫn serve được N−1 shard → link sang **Lesson 27 (Circuit Breaker)**: mỗi shard sau breaker riêng.

### 5.6. Scalability math (Amdahl-like)

```
Hiệu quả sharding ≈ 1 / ( (1−p) + p/N + overhead_crossshard )
p = % query ĐÚNG có shard key (point query)
```

Nếu 40% query không có shard key → scatter-gather ăn hết lợi ích. **Đo `p` bằng metric trước khi sharding** — đây là con số quyết định.

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1. Từ single DB bottleneck sang 3 shard

```mermaid
graph LR
    A[App Server] --> LB[Load Balancer - B25]
    LB --> APP[App + ShardRouter]
    APP -->|"f(user_id) % 3 = 0"| S0[(Shard 0<br/>user_id % 3 == 0)]
    APP -->|"f(user_id) % 3 = 1"| S1[(Shard 1<br/>user_id % 3 == 1)]
    APP -->|"f(user_id) % 3 = 2"| S2[(Shard 2<br/>user_id % 3 == 2)]
    S0 -.-> R0[Replica 0<br/>chỉ đọc]
    S1 -.-> R1[Replica 1<br/>chỉ đọc]
    S2 -.-> R2[Replica 2<br/>chỉ đọc]

    style APP fill:#2d6a4f,color:#fff
    style S0 fill:#1d3557,color:#fff
    style S1 fill:#1d3557,color:#fff
    style S2 fill:#1d3557,color:#fff
```

**Giải thích:** ShardRouter (trong app hoặc proxy) biến `user_id` thành shard id. Mỗi shard là một instance độc lập có replica riêng — **shard tăng write capacity, replica tăng read capacity** (hai bottleneck khác nhau).

### 6.2. Quyết định routing query

```mermaid
flowchart TD
    Q[Query arrives] --> K{Có shard key<br/>trong WHERE?}
    K -->|Có| H[Hash/Range → shard_id]
    H --> Q1[1 query → 1 shard<br/>O 1 RTT]
    K -->|Không| D{Query là gì?}
    D -->|Point/aggregate có thể gộp| SG[Scatter-gather N shard<br/>+ time budget]
    D -->|JOIN phức tạp / LIMIT top-K| F[Reject hoặc<br/>đổi design: denormalize]
    Q1 --> OK[Trả kết quả]
    SG --> OK
    F --> ERR[400/500: thiếu shard key<br/>+ log metric scatter_rate]
```

**Giải thích:** nhánh "không có shard key" là nơi mọi câu chuyện đau bắt đầu — tốt nhất là **đo và alert** `scatter_rate`, xấu nhất là JOIN ngang 10 shard lúc 3h sáng.

### 6.3. So sánh trực quan 4 chiến lược partition (phân bố dữ liệu 4 shard)

```mermaid
graph TB
    subgraph RANGE["Range theo ID tăng dần — SHARD CUỐI HOT"]
        R0["shard0 ████ 1k"]
        R1["shard1 ████ 1k"]
        R2["shard2 ████ 1k"]
        R3["shard3 ████████████████ 7k 🔥"]
    end
    subgraph HASH["Hash user_id — PHÂN BỀU"]
        H0["shard0 ████████ 2.5k"]
        H1["shard1 ████████ 2.5k"]
        H2["shard2 ████████ 2.5k"]
        H3["shard3 ████████ 2.5k"]
    end
    subgraph DIR["Directory — key hot trỏ shard riêng"]
        D0["shard0 ████████ 2.4k"]
        D1["shard1 ████████ 2.4k"]
        D2["shard2 ████████ 2.4k"]
        D3["shard3 ██ hot-key only"]
        DKEY["🔥 key = 'celebrity' → shard_special"]
        DKEY -.-> D3
    end
    subgraph COMP["Composite hash+range"]
        C0["user-hash×tháng — mỗi ô 1 partition"]
        C1["Có thể DROP partition cũ (retention)"]
    end
```

### 6.4. Cross-shard transaction: 2PC vs Saga

```mermaid
sequenceDiagram
    participant C as Client
    participant CO as Coordinator (2PC)
    participant A as Shard A
    participant B as Shard B

    rect rgb(40,60,90)
    Note over C,B: 2PC — 2 phase prepare/commit
    C->>CO: transfer(A→B, 100)
    CO->>A: PREPARE debit 100
    A-->>CO: vote YES (lock giữ)
    CO->>B: PREPARE credit 100
    B-->>CO: vote YES
    CO->>A: COMMIT
    CO->>B: COMMIT
    end

    rect rgb(90,50,40)
    Note over C,A,B: Saga — từng step local + compensating
    C->>A: step1: debit 100 (commit local)
    A-->>C: OK
    C->>B: step2: credit 100
    B-->>C: FAIL
    C->>A: compensate: credit 100 ngược lại
    end
```

**Giải thích:** 2PC **blocking** khi coordinator chết (prepared lock giữ transaction mở — cần timeout + reconciliation job). Saga không giữ lock nhưng phải thiết kế kỹ compensation (idempotent, không được để money "bay" giữa chừng).

### 6.5. Resharding lifecycle (split shard nóng)

```mermaid
graph TD
    HOT[Shard nóng: 60% traffic<br/>phát hiện qua qps_per_shard] --> SPLIT[Tạo 2 shard mới S3a, S3b<br/>đổi map: S3 → range nửa]
    SPLIT --> DW[DUAL-WRITE: ghi cả shard cũ<br/>và 2 shard mới]
    DW --> BF[BACKFILL: copy data cũ<br/>idempotent, checkpoint]
    BF --> V[VERIFY: checksum + row count<br/>cũ == mới]
    V -->|lệch| BF
    V -->|khớp| CO[Cut read: app đọc shard mới]
    CO --> CW[Cut write: bỏ ghi shard cũ]
    CW --> DROP[Drop shard cũ<br/>giải phóng resource]
```

**Giải thích:** không có bước nào được skip — **dual-write** đảm bảo không mất data mới, **backfill** migrate data cũ, **verify** bắt lỗi trước khi cutover. Cutover mà thiếu verify = mất data lúc 3h sáng.

---

## PART 7 — Real-World Engineering

### Case 1 (chính): E-commerce flash-sale — 120M orders

**Trước:** single Postgres, shard *chưa* có. Top query:

```sql
-- Q1: 70% traffic — point query, có shard key tự nhiên
SELECT * FROM orders WHERE user_id = 4242 ORDER BY created_at DESC LIMIT 20;

-- Q2: 20% traffic — "đơn của shop hôm nay" — KHÔNG có user_id!
SELECT * FROM orders WHERE merchant_id = 991 AND created_at >= now() - interval '1 day';
```

**Kiến trúc sau:** shard theo `user_id` (hash, 32 shard) + **bảng phụ denormalized** `shop_orders` shard theo `shop_id` (double-write qua outbox).

```sql
-- Schema DDL trên MỖI shard (orders) và shard theo shop_id (shop_orders)
CREATE TABLE orders (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      bigint NOT NULL,
    merchant_id  bigint NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    amount_cents bigint NOT NULL
);
CREATE INDEX idx_orders_user_time ON orders (user_id, created_at DESC);

-- shop_orders: copy row, shard theo merchant_id — query Q2 giờ là point query
CREATE TABLE shop_orders (
    merchant_id bigint NOT NULL,
    user_id     bigint NOT NULL,
    order_id    bigint NOT NULL,
    created_at  timestamptz NOT NULL,
    PRIMARY KEY (merchant_id, order_id)
);
```

**Query trước/sau:**

```sql
-- TRƯỚC: full scan / index merchant trên 120M rows đơn
-- p99 ≈ 850ms
SELECT * FROM orders WHERE merchant_id = 991 AND created_at >= ... ;

-- SAU: Q2 → shard chứa shop 991, chỉ scan partition shop_orders
-- p99 ≈ 40ms  (số liệu đo trước/sau khi migrate — mục tiêu phải đặt từ đầu)
SELECT * FROM shop_orders WHERE merchant_id = 991 AND created_at >= ... ;
```

**Double-write:** tạo order → ghi `orders` (shard user) qua outbox event → consumer ghi `shop_orders` (shard shop). Script verify checksum 2 bảng chạy nightly (xem Lab 2).

### Case 2: Fintech payments — ledger không được sharding tùy tiện

Transaction **chuyển tiền giữa 2 tài khoản** nằm ở 2 shard nếu 2 account_id khác nhau. Giải pháp:

- Shard theo `account_id`; transfer **nội shard** → 2PC local hoặc gộp thành 1 transaction.
- Transfer **cross-shard/cross-region** → **outbox + Saga**: debit A (commit local) → event → credit B; nếu fail → compensating credit A. Đã học outbox pattern ở các bài messaging trước.
- Quy tắc: **đặt tiền vào 1 shard theo region/account group** để 95% transfer nội shard.

### Case 3: Discord — MongoDB sharding → Citus Postgres

Discord blog *"How We're Scaling Discord"* (2020): ban đầu **MongoDB sharding theo `guild_id`** — cardinality cao (hàng triệu guild), query chính đều theo guild → phân bố đều. Sau đó chuyển sang **Citus (Postgres extension)** để giữ **SQL + JOIN** (query user DM, moderation, analytics) mà MongoDB không đáp ứng được. Bài học: shard key chọn đúng từ day-one query pattern; đổi engine sharding = project quý — chọn đúng nền tảng sớm hơn rẻ hơn.

### Checklist chọn shard key khi vào production

1. Xuất **top 10 query** (theo QPS) từ APM/`pg_stat_statements`.
2. Shard key phải thỏa **9/10 query** chỉ chạm 1 shard.
3. Query còn lại → **index phụ / denormalize bảng thứ hai / search index (Elasticsearch)**.
4. Test skew: chèn data mẫu 1 triệu row → histogram stddev < 15% mean.
5. Viết **runbook reshard** TRƯỚC khi production (nếu không lên kế hoạch = không làm).

---

## PART 8 — Failure Scenarios

| # | Failure | Symptom / metric | Phát hiện | Xử lý |
|---|---|---|---|---|
| 1 | **Hotspot / shard skew** — `String.hashCode()` yếu, range theo ID tăng dần, key theo country (VN nhiều data) | `rows_per_shard`, `qps_per_shard` stddev tăng; 1 shard CPU 90% | Alert khi `max(qps)/mean(qps) > 1.5` | Salting key, split hot shard (PART 6.5), đổi hash function (FNV/xxhash) |
| 2 | **Cross-shard query không có shard key** | `scatter_rate` > 20%, p99 ×N, timeout cascade | Đếm query thiếu shard key ở router | Time budget + circuit breaker per shard (Lesson 27); từ chối query xấu, ép design lại |
| 3 | **Resharding lỗi — mất data khi cutover** | Row count / checksum lệch giữa shard cũ và mới | Verify job so sánh checksum trước cutover | Backfill idempotent (upsert theo PK), rollback về dual-write, KHÔNG drop shard cũ khi còn lệch |
| 4 | **Connection pool explosion** | App giữ pool/shard → `N_shard × pool × app_node` fds vượt `ulimit` | `active_connections` tới max, `too many connections` | Dùng proxy (Vitess vtgate) share pool, hoặc pool nhỏ hơn + proxy |
| 5 | **Distributed transaction stuck (2PC)** | Shard giữ prepared lock hàng giờ; `in-doubt transactions` tăng | Alert số transaction > N phút ở prepared state | Timeout + reconciliation job; chuyển sang Saga cho hot path |
| 6 | **Security/compliance — data residency** | Shard "sai" → data EU nằm ở shard US | Audit trail shard→region mapping | Shard theo region (list partition); mọi migration qua data-residency review |
| 7 | **Nhầm shard với replica** | Thêm replica nhưng write latency không giảm | Phỏng vấn/kiến trúc review | **Replica = read capacity; shard = write capacity.** Đây là câu hỏi phỏng vấn phổ biến nhất |
| 8 | **Idempotency khi retry sau partition** | Double charge / duplicate order | Idempotency key conflict metric | Bắt buộc `idempotency_key` unique constraint trên shard |

**Mỗi failure kèm (symptom metric + alert + mitigation)** — đây là format của incident review chuẩn Staff level.

---

## PART 9 — Engineering Trade-offs

### Bảng 1 — Chiến lược partition

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Range** | Range scan tốt, dễ split/merge, thứ tự giữ nguyên | Hotspot dễ, skew theo insert pattern | Thấp | Cao nếu query range | Thấp | Time-series, data theo ngày/giờ/tháng |
| **Hash** | Phân đều, đơn giản, O(1) | Mất range scan, đổi N → migrate toàn bộ | Thấp | Cao cho point query | Thấp | Point lookup (user, session, order) |
| **Directory** | Đổi scheme không migrate data; hot-key isolation | Thêm 1 hop, directory SPOF | Trung bình | Trung bình | Trung bình | Schema hay đổi, cần key-level routing |
| **Composite** | Linh hoạt theo query (user × time) | Phức tạp nhất, dễ bug router | Cao | Cao | Trung bình | Event/order data, retention theo thời gian |
| **List/static (region)** | Data residency (GDPR), đơn giản | Không cân bằng, failure domain lớn | Thấp | Trung bình | Thấp | Multi-region, compliance bắt buộc |

### Bảng 2 — Sharding vs các thay thế

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Sharding** | Scale write + read, working set vừa RAM | Shard key sai = migrate lại; cross-shard tax | Cao | Rất cao (write ×N) | Rất cao (N instance, on-call) | Đã hết vertical + replica + cache |
| **Read replica** | Đơn giản, tăng read capacity | **Không tăng write**; replication lag | Thấp | Đọc tăng, ghi giữ nguyên | Trung bình | Đọc nhiều hơn ghi, chịu được lag |
| **Caching (Redis)** | Giảm load DB tức thì, p99 giảm | Cache invalidation, stampede | Trung bình | Đọc cực nhanh khi hit | Trung bình | Hot read, dữ liệu tương đối tĩnh |
| **Vertical scale** | Không đổi code, ops đơn giản | Tốn tiền, giới hạn cứng, downtime khi upgrade | Thấp | Tốt tới 1 máy chịu nổi | $$/tháng cao nhưng ops thấp | Scale từ 0 → 1, team nhỏ |
| **Table partitioning** | `ALTER`/`DROP` nhanh, partition pruning | Vẫn 1 node — không tăng write capacity | Thấp–TB | Cao (pruning) | Thấp (vẫn 1 server) | **Làm TRƯỚC sharding**, retention theo thời gian |

**Kết luận:** partitioning (trong node) làm trước, sharding là biện pháp cuối.

### Bảng 3 — Tự xây router vs Managed vs NewSQL

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Tự xây router (app)** | Kiểm soát tuyệt đối, không dependency | Tự gánh mọi bug router, reshard, pool | Cao (code) / Ops cao | Cao (1 hop) | Team tự on-call | Team senior mạnh, cần custom logic |
| **Vitess / Citus / MongoDB sharding** | Router mature, resharding có sẵn (vreplication/balancer) | Học curve, proxy là hop thêm | Trung bình | Cao (proxy) | Trung bình–cao (ops tooling) | MySQL/Postgres/Mongo đã quen, cần production sharding |
| **NewSQL (Spanner, CockroachDB)** | Shard ẩn dưới API SQL chuẩn, global transaction | Chi phí, ít control, learning curve | Thấp (app) | Tốt (xấp xỉ) | Đắt (license/cloud) | Cần distributed SQL + compliance, không muốn gánh sharding |

---

## PART 10 — Hands-on Labs

### Lab 1 (cơ bản) — Build ShardRouter

**Problem statement:** Viết `HashShardRouter` + `RangeShardRouter` Java 17, insert 100k key, in histogram, trả về các shard có skew > 30%.

**Starter code:**

```java
interface ShardRouter { int shardFor(String key); }
// TODO: HashShardRouter (Math.floorMod), RangeShardRouter
class ShardStore {
    ShardStore(int n, ShardRouter r) { /* ... */ }
    void insert(String k, String v) { /* ... */ }
    Optional<String> query(String k) { /* ... */ }
    int[] histogram() { /* ... */ }
}
```

**Tasks:**

1. Implement 2 router theo PART 3.
2. Insert 100k key `user-0…user-99999`, in histogram.
3. Viết hàm `List<Integer> skewedShards(int[] hist, double threshold)` trả shard lệch > 30% so với mean.
4. Test: negative hash (`floorMod` với key hash âm), scatter-gather đúng.

**Test cases:**

```java
@Test void hashDistribution() {
    // 100k insert, 8 shard
    assert stddev(hist) / mean(hist) < 0.15;   // stddev < 15% mean
}
@Test void negativeHash() {
    // key có hashCode âm vẫn → shard in [0, N)
    for (String k : List.of("", "a", "\u0000", "user-1"))
        assertTrue(router.shardFor(k) >= 0 && router.shardFor(k) < 8);
}
@Test void scatterGatherCorrectness() {
    // mọi record match predicate đều được tìm thấy, đúng shard id
}
```

**Acceptance:** histogram stddev < 15% mean với hash; unit tests pass; range demo show skew shard cuối > 60%.

**Extension:** thêm `DirectoryShardRouter` với `Map<String,Integer>` + fallback hash.

---

### Lab 2 (production-like) — Phân mảnh đơn hàng e-commerce

**Problem statement:** 2 bảng `orders` (shard theo `user_id`) + `shop_orders` (shard theo `shop_id`, denormalized). Dual-write tạo order, query theo user VÀ theo shop đều trả đúng.

**Schema (mỗi shard):**

```sql
-- shard theo user_id
CREATE TABLE orders (
    id bigint PRIMARY KEY, user_id bigint NOT NULL,
    merchant_id bigint NOT NULL, amount_cents bigint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
-- shard theo shop_id (bản sao)
CREATE TABLE shop_orders (
    merchant_id bigint NOT NULL, order_id bigint NOT NULL,
    user_id bigint NOT NULL, amount_cents bigint NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (merchant_id, order_id)
);
```

**Tasks (TypeScript/Java):**

1. `ShardRouter` theo `user_id` (hash) và theo `shop_id` (hash riêng).
2. **Dual-write service:** `createOrder(order)` → ghi `orders` (shard user) + append event outbox → consumer ghi `shop_orders` (shard shop). Atomic qua outbox (transaction local với event row).
3. Query: `getOrdersByUser(uid)` → 1 shard; `getOrdersByShop(sid, day)` → shard shop, 1 query.
4. **Verify script:** so `SUM(amount_cents)`, `COUNT(*)` theo order_id set của 2 bảng — phải khớp.

**Test cases:**

- Tạo 1000 order random (user/shop random) → verify script trả `MATCH: 0 diffs`.
- Kill consumer giữa chừng → restart → outbox replay (idempotent theo `order_id`) → vẫn MATCH.
- Query mỗi order bằng đúng shard (assert shard id).

**Acceptance:** mọi query trả đúng; dual-write atomic qua outbox; verify script `diff = 0` sau 1000 order; chạy lại test 2 lần không lỗi (idempotent).

**Hints:** dùng composite key `(merchant_id, order_id)`; idempotency key = `order_id`; outbox row在同一 transaction với `orders` insert.

---

### Lab 3 (nâng cao) — Hotspot & resharding

**Problem statement:** Mô phỏng shard skew (range theo ID tăng dần), implement split hot shard: dual-write → backfill → cutover → verify. Không query nào fail trong lúc reshard.

**Tasks:**

1. Bắt đầu với 4 shard range, insert 50k sequential → shard cuối hot (>60% rows).
2. Split shard-3 → shard-3a `[3000, 26500)` + shard-3b `[26500, 50000)` (hoặc theo hash nửa).
3. **Dual-write:** mọi write mới ghi shard cũ + 2 shard mới.
4. **Backfill:** copy row shard-3 → 3a/3b, idempotent (`putIfAbsent`), checkpoint.
5. **Verify:** row count + checksum (e.g., `Σ key.hashCode()`) shard cũ == 3a ∪ 3b.
6. **Cutover:** đổi router map → đọc/ghi chỉ vào 3a/3b → drop shard-3.
7. **Measure:** trong toàn bộ quá trình, `query成功率 = 100%` (mọi get đều trả data).

**Expected behavior:** 0 failed query; sau cutover histogram cân bằng hơn; dual-write tắt được clean.

**Acceptance:** sau backfill row count khớp (old = a + b); checksum 2 bên giống nhau; toàn bộ 1000 concurrent insert không mất record; 100% query thành công trong mọi giai đoạn reshard; sau cutover không còn row nào route về shard-3.

**Test cases:**

- `assertEquals(oldCount, newCountA + newCountB)` sau backfill.
- Giả lập 1000 concurrent insert trong khi backfill → không mất record (dual-write).
- Query cũ (route qua shard-3) vẫn trả data ở giai đoạn dual-write.

**Extension:** consistent hashing với 64 virtual nodes — đo **số record phải di chuyển** khi thêm node: modulo vs consistent hashing (kỳ vọng ~1/N vs ~1/N×vnodes nhưng phân bố đều hơn).

---

## PART 11 — Staff Engineer Perspective

**Senior cần gì:**

- Implement được router, biết chọn shard key từ query pattern, đọc được metric skew (`rows_per_shard`, `qps_per_shard`), hiểu trade-off cross-shard query.

**Staff cần sâu hơn gì:**

- Thiết kế **migration zero-downtime**: dual-write → backfill → verify → cutover → rollback plan.
- **Capacity plan** N shard cho 3 năm tới (dự đoán QPS/rows → số shard + growth buffer).
- Quyết định **"chừng nào cần reshard"** — đặt ngưỡng trigger (qps/shard > X, rows/shard > Y) chứ không đợi sự cố.
- Đánh giá **Vitess vs Citus vs tự xây** cho stack hiện tại — **gồm cả chi phí ops**: team on-call cần bao nhiêu người, tooling nào phải mua/học.

**Principal quan tâm chiến lược gì:**

- Sharding quyết định **cost structure** (N node × giá — unit economics của data tier).
- **Org boundary**: team nào sở hữu shard topology? Thay đổi shard key = breaking change cho mọi service đọc DB → cần **RFC, versioned API, strangler migration**.
- **Data residency/compliance** — shard mapping = legal boundary.
- Có nên **mua NewSQL** thay vì gánh operational complexity? (Đổi opex linh hoạt vs vendor lock-in.)
- **Trade-off tổ chức:** tự sharding tạo "platform team" dependency; managed (Aurora, PlanetScale) đổi opex nhưng lock-in vendor.

Không gán checklist cứng — mà đặt câu hỏi quyết định:

> **"Ai chịu trách nhiệm khi shard 3 chết lúc 3h sáng, và shard đó chứa 60% user Việt Nam?"**

Nếu câu trả lời là "không ai chắc" → chưa đủ maturity để sharding.

---

## PART 12 — Knowledge Assessment

> **Lưu ý: không có đáp án ở đây.** Tự chấm theo rubric cuối phần, hoặc đối chiếu với instructor.

### A. Câu hỏi hiểu biết (5)

1. Phân biệt **shard, partition, replica** — mỗi cái giải quyết bottleneck nào?
2. Vì sao `String.hashCode() % N` (Java) có thể tạo hotspot âm/sai với số shard không phải lũy thừa 2? (`floorMod` giải quyết gì?)
3. Sharding theo `user_id` thì query `WHERE merchant_id = ?` xử lý bằng cách nào? Liệt kê **3 cách**.
4. 2PC khác Saga thế nào trong cross-shard transaction? Điều gì xảy ra khi **coordinator chết** trong 2PC?
5. Lúc nào **NÊN** chọn vertical scale + cache thay vì sharding?

### B. Phân tích tình huống (3)

1. E-commerce 50TB orders, 80% query theo `user_id`, 20% theo shop — bạn đề xuất kiến trúc shard key gì? Phân tích hotspot và xử lý 20% query còn lại.
2. Đêm Black Friday, 1 shard nhận 60% traffic — viết **timeline xử lý** (phát hiện → split → verify → cutover) với **rủi ro từng bước**.
3. Team nói "chúng em sẽ shard theo **email user**" — review và chỉ ra **3 vấn đề**.

### C. Thiết kế hệ thống (2)

1. Thiết kế sharding cho **messaging app (Discord-like)**: 50M message/ngày, query theo guild + theo user DM — chọn shard key, schema, cách xử lý cross-shard **search**.
2. Thiết kế **migration từ single PostgreSQL 8TB sang sharded Vitess/Postgres với zero downtime**: các bước, dual-write, rollback plan, metric nào theo dõi.

### D. Bài tổng hợp (1)

Đọc log metrics 4 shard sau:

| shard | QPS | p99 (ms) | rows | replication lag (s) |
|---|---|---|---|---|
| 0 | 2,100 | 45 | 40M | 0.3 |
| 1 | 1,980 | 51 | 39M | 0.4 |
| 2 | 2,050 | 48 | 41M | 0.3 |
| 3 | 12,400 | 890 | 180M | 45.0 |

**Chẩn đoán vấn đề và viết proposal kiến trúc thay đổi**, kèm trade-off table.

**Rubric tự chấm:** mỗi câu hiểu biết ≥ 3 ý chính (khái niệm + nguyên nhân + ví dụ) = pass; tình huống có metric + rủi ro + runbook; thiết kế có shard key justification + migration steps + rollback; bài tổng hợp chẩn đoán đúng vấn đề chính + đề xuất có trade-off.

---

## PART 13 — Flashcards

| # | Q | A |
|---|---|---|
| 1 | **Shard vs partition — 1 khác biệt cốt lõi?** | Partition chia bảng **trong cùng 1 instance** (không tăng write capacity); shard chia dữ liệu **trên nhiều instance** (tăng write capacity). |
| 2 | **Shard key là gì, 3 tiêu chí chọn?** | Cột quyết định `f(key)→shard`. Tiêu chí: high cardinality, uniform distribution, query-pattern aligned (90%+ query chứa key). |
| 3 | **Hash sharding: ưu/nhược?** | Ưu: phân đều, O(1). Nhược: mất range scan; đổi N → migrate dữ liệu. |
| 4 | **Range sharding: hotspot khi nào?** | Insert luôn vào range cuối (auto-increment ID, timestamp "hiện tại") → shard cuối nhận ~100% write mới. |
| 5 | **Scatter-gather là gì, cost lớn nhất?** | Query không có shard key → gửi N shard song song, gộp ở app/proxy. Cost lớn nhất: N× RTT + p99 latency + CPU gộp (và sai top-K nếu không LIMIT từng shard). |
| 6 | **Tại sao 2PC chậm/blocked?** | 2 round-trip đồng bộ; coordinator SPOF — coordinator chết thì prepared lock giữ transaction treo (cần timeout + reconciliation). |
| 7 | **Hot shard mitigation — 3 kỹ thuật?** | (1) Salting key, (2) split hot shard (dual-write→backfill→cutover), (3) denormalize bảng phụ theo access pattern khác. |
| 8 | **Resharding: dual-write để làm gì?** | Ghi cả vị trí cũ lẫn mới trong lúc migrate → zero downtime, không mất data mới, cho phép verify trước khi cut read/write. |
| 9 | **"Sharding không tăng read capacity — replica làm việc đó" — đúng/sai?** | **Đúng.** Sharding tăng write capacity (mỗi node ghi ít hơn); replica phân phối read. Shard có thể tăng read gián tiếp (working set nhỏ → cache hit cao) nhưng read scaling chủ yếu nhờ replica. |
| 10 | **Vitess/Citus giúp gì mà không cần viết router tay?** | Proxy/coordinator tự route theo shard key, connection pool quản lý tập trung, resharding (vreplication/balancer) + monitoring có sẵn — app chỉ nói "cần user X". |

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- **Horizontal vs vertical scaling** — vertical tới đỉnh 1 máy; horizontal chia dữ liệu.
- **Shard key** — hàm `f(key)→shard`, quyết định 10 năm hệ thống.
- **4 chiến lược partition** — range / hash / directory / composite (+ list region).
- **Cross-shard query & transaction** — scatter-gather, 2PC, Saga.
- **Resharding** — dual-write → backfill → verify → cutover.
- **Hotspot** — skew do hash yếu / range insert pattern / key cardinality thấp.

### Takeaways (4 câu mang đi phỏng vấn)

1. **Shard key = quyết định 10 năm, design từ query pattern** — không từ schema.
2. **Partition trước, sharding sau** — vertical → replica → cache → archive → partition → sharding.
3. **Luôn có kế hoạch reshard** vì business đổi — dual-write + verify là bắt buộc, không phải optional.
4. **Cross-shard tax phải đo bằng metric** (`scatter_rate`, p99 per shard) — không đo = không biết sharding có đang giúp.

### Checklist tự đánh giá

- [ ] Mô tả được **10 câu What/Why/Problem/How/Internals/Trade-off/Failure/Verification/Application/Architecture** cho sharding (tự nói 5 phút không ngập).
- [ ] Viết được **ShardRouter** (Java hoặc TS) chạy đúng: histogram hash stddev < 15%, range show skew.
- [ ] Chỉ ra được **3 failure scenario + metric + mitigation** (vd: hotspot, pool explosion, 2PC stuck).
- [ ] Giải thích được **Bảng 2 (sharding vs thay thế)** cho sếp trong 2 phút.
- [ ] Hoàn thành **3 lab** (Lab 1 distribution test pass, Lab 2 verify diff=0, Lab 3 reshard 0 failed query).
- [ ] Tự chấm **PART 12** theo rubric (không nhìn đáp án — vì file này không có đáp án).

---

### Nguồn tham khảo (real sources)

- Vitess documentation — vitess.io (vtgate routing, vreplication resharding)
- Citus docs — citusdata.com (distributed tables, shard keys)
- MongoDB Sharding docs — docs.mongodb.com (chunks, balancer, shard keys)
- Discord Engineering Blog — "How We're Scaling Discord" (2020) — MongoDB → Citus
- Zendesk Engineering — "Evolution of Sharding"
- Martin Fowler bliki — "ScaleOut" / "You Will Know When You Need It"
- Google Spanner — OSDI 2012 paper "Spanner: Google's Globally-Distributed Database"
- PostgreSQL docs — Declarative Table Partitioning
- Amazon Aurora / sharding best practices — AWS re:Post & re:Invent talks

---

**Bài trước:** Lesson 25 — Load Balancing: Algorithms and Implementation · **Bài sau:** Lesson 27 — Circuit Breakers and Fault Tolerance Patterns (mỗi shard là một failure domain mới → breaker per shard)
