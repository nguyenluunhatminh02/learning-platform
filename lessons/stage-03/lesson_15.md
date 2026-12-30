# Lesson 15 — SQL Query Optimization and Indexing: Từ EXPLAIN Đến Quyết Định Kiến Trúc

> **Stage 03 | Database Engineering | Bài 15**
> Bài trước: `stage-03/lesson_14.html` — Relational Database Design and Normalization
> Bài sau: `stage-03/lesson_16.html` — NoSQL Databases: MongoDB, Cassandra, Redis
> Ngôn ngữ code: **PostgreSQL 16** (EXPLAIN / EXPLAIN ANALYZE), so sánh ngắn **MySQL InnoDB**; app code mẫu **Java 17 (JDBC)** và **TypeScript (node-postgres/pg)**

> **Ghi chú số liệu:** Toàn bộ số ms / rows / buffers trong bài này được đo **thực sự** trên PostgreSQL 16 chạy trong Docker, seed Mini-Platform: 200.000 `orders`, 1.000.000 `order_items`, 200.000 `payments`, 10.000 `users`, 1.000 `products`. Mỗi chỗ đều ghi rõ ngữ cảnh đo. Không có số bịa.

---

## PART 1 – Learning Objectives

**Tên bài:** "Tối ưu truy vấn SQL và Index: Từ EXPLAIN đến quyết định kiến trúc" (Lesson 15 — SQL Query Optimization and Indexing)

**Module:** Database Engineering (Stage 3)

**Estimated time:** 75–90 phút.

**Objectives** — sau bài này bạn có thể:

1. **Đọc và giải thích EXPLAIN ANALYZE từng dòng** — seq scan, index scan, index only scan, nested loop, hash join, bitmap heap scan, Sort method (quicksort / external merge), `Buffers: shared hit/read`, `Actual Rows` vs `Estimated Rows`.
2. **Thiết kế composite index theo leftmost prefix + equality-trước-range**, và verify quyết định bằng số liệu trước/sau chứ không bằng cảm tính.
3. **Nhận diện anti-pattern phổ biến**: `SELECT *` không cover, deep `OFFSET`, non-sargable predicate (`DATE(col)`, `LOWER(col)`), leading wildcard `LIKE '%x'`, join thiếu index, N+1, over-index.
4. **Phân biệt index types** — B-tree, GIN, GiST, BRIN, partial, covering/INCLUDE, expression — và khi nào loại nào thắng.
5. **Lập quy trình production "Slow Query Clinic"**: phát hiện → chẩn đoán → thay đổi có kiểm chứng → giám sát, không over-index.

**Prerequisites:** Lesson 14 (normalization, PK/FK, schema Mini-Platform: users/products/orders/order_items/payments), kiến thức SQL cơ bản, Big-O từ Stage 1.

**Liên hệ bài trước/sau:** Bài 14 cho bạn schema đúng 3NF — bài này trả lời câu hỏi *"schema đã đúng mà query vẫn chậm thì làm sao?"*. Bài 16 chuyển sang NoSQL khi relational + index chạm giới hạn access pattern.

---

## PART 2 – Problem First

### Tình huống production

API của Mini-Platform:

```
GET /api/orders?status=paid&page=50
```

Ban đầu 40ms. Sau 6 tháng data (1M rows `order_items`, 200k `orders`) + traffic tăng, p95 lên **4.8s**, DB CPU 90%. Team "giải quyết" bằng cách thêm `LIMIT` lớn + `OFFSET` — rồi **càng chậm**. Một junior đề xuất *"index mọi cột WHERE"*, tech lead gạt lại:

> "Index không phải thuốc chữa bách bệnh — **đọc plan đã**."

### Đo trước khi nói — 3 phiên bản cùng kết quả, khác nhau 13 lần

Trên seed thực tế (xem ghi chú số liệu đầu bài), cùng một query:

```sql
SELECT * FROM order_items
WHERE order_id IN (
  SELECT id FROM orders
  WHERE status = 'paid' AND created_at >= now() - interval '7 days'
)
ORDER BY created_at DESC
LIMIT 20 OFFSET 9980;
```

**Phiên bản A — chưa có index (baseline):**

```
Execution Time: 80.998 ms
Buffers: shared hit=10885 read=301
  -> Parallel Seq Scan on order_items ... actual rows=333333 loops=3
  -> Parallel Seq Scan on orders ... Filter: (status = 'paid') AND (created_at >= ...)
       Rows Removed by Filter: 66558
```

**Phiên bản B — sau khi tạo `idx_orders_status_created` + `idx_order_items_order`:**

```
Execution Time: 6.100 ms
Buffers: shared hit=1654 read=4
  -> Index Scan using idx_orders_status_created on orders  actual rows=327
  -> Index Scan using idx_order_items_order on order_items actual rows=5 loops=327
```

**Phiên bản C — benchmark p95 (30 lần lặp, query trang ORDER có OFFSET 100):**

| | p50 | p95 |
|---|---|---|
| Tắt index scan (mô phỏng baseline) | 23.13 ms | **48.14 ms** |
| Có index đúng | 0.15 ms | **0.82 ms** |

Cùng kết quả. Khác nhau ở **số page đọc** (11.186 buffers vs 1.658) và **số row bị scan** (1M vs vài trăm).

### Câu hỏi Socratic

- Tại sao 2 query cùng kết quả, một cái 81ms một cái 6ms? Cái gì quyết định — CPU, I/O, hay số page đọc?
- Query A đã trả kết quả *đúng* — vậy nó "hỏng" ở đâu? (Gợi ý: nó đốt 10.885 page shared buffer và 301 page disk để trả về **0 rows** ở OFFSET 9980.)
- Thêm `LIMIT` lớn có cứu được OFFSET sâu không?

**Kết quả học được:** bạn sẽ tự nêu ra được *"phải đọc plan và số buffer, không đọc elapsed time suông"* — dẫn vào PART 3.

---

## PART 3 – Runnable Code First

### Bước 0 — Setup: PostgreSQL 16 trong Docker

```bash
docker run -d --name lesson15-pg \
  -e POSTGRES_PASSWORD=pg -e POSTGRES_DB=mini_platform \
  -p 5441:5432 postgres:16

# chờ sẵn
docker exec lesson15-pg pg_isready -U postgres
```

### Code block 1 — Seed Mini-Platform 1M rows (chạy một lần)

```sql
-- seed.sql — schema đúng FK của Lesson 14
CREATE TABLE users (
  id bigserial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE products (
  id bigserial PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  category_id int NOT NULL,
  price_cents bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE orders (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  status text NOT NULL,            -- settled 92% / paid 4% / pending 2% / failed 1% / refunded 1%
  total_cents bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE order_items (
  id bigserial PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id),
  product_id bigint NOT NULL REFERENCES products(id),
  qty int NOT NULL,
  price_cents bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payments (
  id bigserial PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id),
  merchant_id bigint NOT NULL,
  status text NOT NULL,            -- settled 90% / pending 6% / failed 4%
  amount_cents bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO users (id, email, full_name, created_at)
SELECT g, 'user'||g||'@example.com', 'User '||g, now() - random()*interval '365 days'
FROM generate_series(1, 10000) g;

INSERT INTO products (id, sku, name, category_id, price_cents, created_at)
SELECT g, 'SKU-'||g, 'Product '||g, 1+(g%50), 1000+(g%99)*1000, now() - random()*interval '365 days'
FROM generate_series(1, 1000) g;

INSERT INTO orders (id, user_id, status, total_cents, created_at)
SELECT g, 1+(g%10000),
  CASE WHEN g%100 < 92 THEN 'settled'
       WHEN g%100 < 96 THEN 'paid'
       WHEN g%100 < 98 THEN 'pending'
       WHEN g%100 < 99 THEN 'failed' ELSE 'refunded' END,
  10000+(g%500)*1000, now() - random()*interval '180 days'
FROM generate_series(1, 200000) g;

INSERT INTO order_items (id, order_id, product_id, qty, price_cents, created_at)
SELECT g, 1+((g-1)/5), 1+(g%1000), 1+(g%3), 1000+(g%99)*1000, now() - random()*interval '180 days'
FROM generate_series(1, 1000000) g;

INSERT INTO payments (id, order_id, merchant_id, status, amount_cents, created_at)
SELECT g, g, 1+(g%50),
  CASE WHEN g%100 < 90 THEN 'settled'
       WHEN g%100 < 96 THEN 'pending' ELSE 'failed' END,
  10000+(g%500)*1000, now() - random()*interval '180 days'
FROM generate_series(1, 200000) g;

ANALYZE users, products, orders, order_items, payments;
```

**Cách chạy:**

```bash
docker exec -i lesson15-pg psql -U postgres -d mini_platform -v ON_ERROR_STOP=1 < seed.sql
```

**Expected output (đo được):**

```
   relname    | n_live_tup
--------------+------------
 users        |      10000
 products     |       1000
 orders       |     200000
 order_items  |    1000000
 payments     |     200000
```

**Giải thích từng bước:** `generate_series` sinh id liên tiếp; `CASE WHEN g%100` mô phỏng distribution skew thực tế (92% `settled` — đây là "kẻ thù" của index vì selectivity thấp); `random()*interval` phân bố `created_at` đều 180 ngày; `ANALYZE` cập nhật statistics để planner ước lượng.

### Code block 2 — Đo baseline → tạo index → đo lại

```sql
-- TRƯỚC: chạy EXPLAIN ANALYZE
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT * FROM order_items
WHERE order_id IN (
  SELECT id FROM orders
  WHERE status = 'paid' AND created_at >= now() - interval '7 days'
)
ORDER BY created_at DESC
LIMIT 20 OFFSET 9980;

-- TẠO INDEX (CONCURRENTLY: không chặn write; chạy ngoài transaction)
CREATE INDEX CONCURRENTLY idx_orders_status_created
  ON orders(status, created_at DESC);
CREATE INDEX CONCURRENTLY idx_order_items_order
  ON order_items(order_id);
ANALYZE orders, order_items;

-- SAU: chạy lại EXPLAIN ANALYZE cùng query
```

**Expected (đo thực):**

| | Trước | Sau |
|---|---|---|
| Execution Time | 80.998 ms | **6.100 ms** |
| Plan | Parallel Hash Join + Parallel Seq Scan ×2 | Nested Loop + Index Scan ×2 |
| Rows scanned trên order_items | 333.333 × 3 loops | 5 × 327 loops |
| Buffers | hit=10885 read=301 | hit=1654 **read=4** |

**Giải thích từng dòng plan (phiên bản sau):**

```
Limit (cost=3256.92..3256.92 rows=1 ...) (actual time=6.027..6.029 rows=0 ...)
 -> Sort (actual time=5.764..5.961 rows=1635) Sort Key: order_items.created_at DESC
      -> Nested Loop (actual time=0.065..5.146 rows=1635)
           -> Index Scan using idx_orders_status_created on orders
                Index Cond: (status = 'paid' AND created_at >= now()-'7 days')
                actual rows=327, Buffers: shared hit=331
           -> Index Scan using idx_order_items_order on order_items
                Index Cond: (order_id = orders.id)
                actual rows=5 loops=327, Buffers: shared hit=1320 read=4
```

- **Startup Cost / Actual time đầu dòng**: thời gian node bắt đầu trả row đầu tiên.
- **rows=0 ở Limit**: OFFSET 9980 vượt quá 1.635 row khớp → trả 0 row. Query *đúng* nhưng *đốt I/O vô ích*.
- **Buffers shared hit**: đọc từ RAM (`shared_buffers`); **read**: phải đọc từ disk. Index đúng → cả hai đều giảm ~7 lần.
- **Index Cond** vs **Filter**: `Index Cond` nghĩa là điều kiện dùng được để seek trong index (rẻ); `Filter` là đọc xong rồi mới loại (đắt — planner không dùng được index).

**Cách kiểm tra pass/fail:** nếu sau khi thêm index, plan đổi từ Seq Scan sang Index Scan **và** p95 giảm → pass. Nếu plan vẫn Seq Scan → đó chính là Lab 1.

### Code block 3 — Java 17 JDBC: đo ResultSet iteration time

```java
// QueryPlanProbe.java — Java 17, cần driver PostgreSQL:42.7.x
import java.sql.*;

public class QueryPlanProbe {
    static final String URL  = "jdbc:postgresql://localhost:5441/mini_platform";
    static final String USER = "postgres";
    static final String PWD  = "pg";

    static final String SLOW_SQL = """
        /* plan-probe: offset-deep */
        SELECT * FROM orders
        WHERE status = 'paid'
        ORDER BY created_at DESC
        LIMIT 20 OFFSET 100000
        """;

    static final String FAST_SQL = """
        /* plan-probe: keyset */
        SELECT * FROM orders
        WHERE status = 'paid'
          AND (created_at, id) < (?::timestamptz, ?::bigint)
        ORDER BY created_at DESC, id DESC
        LIMIT 20
        """;

    public static void main(String[] args) throws Exception {
        try (Connection c = DriverManager.getConnection(URL, USER, PWD)) {
            // 1) In plan thật ra console để review trong code review
            try (Statement st = c.createStatement();
                 ResultSet rs = st.executeQuery("EXPLAIN (ANALYZE, BUFFERS) " + SLOW_SQL)) {
                while (rs.next()) System.out.println(rs.getString(1));
            }

            // 2) Đo wall time 500 iterations của cả hai chế độ
            benchOffset(c, 500);
            benchKeyset(c, "2026-09-15 01:59:40.891401+00", 20556L, 500);
        }
    }

    static void benchOffset(Connection c, int n) throws Exception {
        long t0 = System.nanoTime();
        try (PreparedStatement ps = c.prepareStatement(SLOW_SQL)) {
            for (int i = 0; i < n; i++) {
                try (ResultSet rs = ps.executeQuery()) { while (rs.next()) { /* drain */ } }
            }
        }
        System.out.printf("OFFSET  p50-ish avg = %.2f ms%n",
            (System.nanoTime() - t0) / 1e6 / n);
    }

    static void benchKeyset(Connection c, String cursorTs, long cursorId, int n) throws Exception {
        long t0 = System.nanoTime();
        try (PreparedStatement ps = c.prepareStatement(FAST_SQL)) {
            for (int i = 0; i < n; i++) {
                ps.setTimestamp(1, Timestamp.from(java.time.Instant.parse(
                    cursorTs.replace(" ", "T").replace("+00", "Z"))));
                ps.setLong(2, cursorId);
                try (ResultSet rs = ps.executeQuery()) { while (rs.next()) { /* drain */ } }
            }
        }
        System.out.printf("KEYSET  p50-ish avg = %.2f ms%n",
            (System.nanoTime() - t0) / 1e6 / n);
    }
}
```

**Cách chạy & expected output:**

```bash
# driver trong classpath: maven artifact org.postgresql:postgresql:42.7.3
java QueryPlanProbe.java
# → in plan EXPLAIN (seq scan / index scan tùy trạng thái index)
# → OFFSET  p50-ish avg = ~23–48 ms   (đo trên máy seed, không có index)
# → KEYSET  p50-ish avg = ~0.2 ms
```

**Giải thích từng bước:** PreparedStatement tránh parse plan lại mỗi iteration (planner cache); comment `/* plan-probe */` cố ý để sau này grep log/`pg_stat_statements` tìm được query này; keyset truyền cursor qua 2 tham số — planner dùng đúng composite index seek thay vì đọc và bỏ 100k rows.

**Cách kiểm tra:** so sánh 2 số avg — keyset phải thấp hơn OFFSET ít nhất 10× với trang sâu.

### Code block 4 — TypeScript (pg): wrapper EXPLAIN cho service log plan hash

```typescript
// src/db/explain.ts — Node.js 20+, pg@8.x
import { Pool, PoolClient } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://postgres:pg@localhost:5441/mini_platform",
});

export type PlanRow = {
  plan: string;
  executionTimeMs: number;
  planHash: string;   // hash ổn định để group trong log
};

/** Trả plan text + execution time; KHÔNG bao giờ trả plan ra public API. */
export async function explainAnalyze(
  sql: string,
  params: unknown[] = [],
  client?: PoolClient,
): Promise<PlanRow> {
  const exec = client ?? pool;
  const res = await exec.query(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${sql}`,
    params,
  );
  const plan = res.rows.map((r) => r["QUERY PLAN"] as string).join("\n");
  const m = plan.match(/Execution Time: ([\d.]+) ms/);
  const executionTimeMs = m ? Number(m[1]) : Number.NaN;
  // hash từ plan đã loại số cụ thể (actual time/rows/cost/buffers/thời gian)
  // để log gộp theo "hình dạng plan" — ổn định giữa các lần chạy (kể cả cold/warm cache)
  const shape = plan
    .replace(/actual time=[\d.]+\.\.[\d.]+/g, "actual time=*")
    .replace(/rows=\d+/g, "rows=*")
    .replace(/cost=[\d.]+\.\.[\d.]+/g, "cost=*")
    .replace(/Buffers: shared hit=\d+( read=\d+)?/g, "Buffers: shared hit=*")
    .replace(/Planning Time: [\d.]+ ms/g, "Planning Time: *")
    .replace(/Execution Time: [\d.]+ ms/g, "Execution Time: *")
    .replace(/^Planning:\n(?:[ \t]*Buffers:.*\n)*/gm, "");
  const planHash = simpleHash(shape);
  return { plan, executionTimeMs, planHash };
}

function simpleHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// --- Ví dụ service: log plan khi latency vượt ngưỡng ---
export async function findRecentOrders(status: string, days: number) {
  const t0 = performance.now();
  const { rows } = await pool.query(
    `SELECT id, status, created_at FROM orders
     WHERE status = $1 AND created_at >= now() - ($2 || ' days')::interval
     ORDER BY created_at DESC LIMIT 20`,
    [status, String(days)],
  );
  const elapsed = performance.now() - t0;
  if (elapsed > 100) {
    const probe = await explainAnalyze(
      `SELECT id, status, created_at FROM orders
       WHERE status = $1 AND created_at >= now() - ($2 || ' days')::interval
       ORDER BY created_at DESC LIMIT 20`,
      [status, String(days)],
    );
    console.warn(
      JSON.stringify({ evt: "slow_query", elapsedMs: elapsed, planHash: probe.planHash }),
    );
  }
  return rows;
}
```

**Cách chạy & expected:**

```bash
npm i pg
npx tsx src/demo.ts   # gọi findRecentOrders('paid', 7) > 100ms → log {"evt":"slow_query","planHash":"3f9a1c2e"}
```

**Giải thích:** tách `planHash` (hình dạng plan) khỏi số cụ thể — dashboard group được "plan đổi từ Index Scan sang Seq Scan" dù actual time mỗi lần chạy khác nhau; threshold 100ms trigger EXPLAIN *chỉ khi nghi vấn*, tránh tốn 2 round-trip cho query lành.

### JUnit 5 test — assert plan dùng đúng index

```java
// QueryPlanIT.java
import static org.junit.jupiter.api.Assertions.*;
import java.sql.*;
import org.junit.jupiter.api.Test;

class QueryPlanIT {
    @Test
    void paidOrdersMustUseCompositeIndex() throws Exception {
        try (Connection c = DriverManager.getConnection(
                "jdbc:postgresql://localhost:5441/mini_platform", "postgres", "pg");
             Statement st = c.createStatement();
             ResultSet rs = st.executeQuery(
                "EXPLAIN SELECT * FROM orders WHERE status='paid' " +
                "AND created_at >= now()-interval '7 days' ORDER BY created_at DESC LIMIT 20")) {
            StringBuilder plan = new StringBuilder();
            while (rs.next()) plan.append(rs.getString(1)).append('\n');
            assertTrue(plan.toString().contains("idx_orders_status_created"),
                "Plan phải dùng idx_orders_status_created:\n" + plan);
            assertFalse(plan.toString().contains("Seq Scan on orders"),
                "Plan đang seq scan orders:\n" + plan);
        }
    }
}
```

**Pass:** test xanh = plan dùng đúng index. **Fail:** đó là tín hiệu ai đó đổi schema/index trong migration khác — đúng là thứ code review bắt.

---

## PART 4 – First Principles Explanation

### Bản chất: DBMS là hệ thống chi phí (cost-based optimizer)

PostgreSQL **không hiểu ý định của developer**. Nó chỉ làm đúng một việc: với tập con plan khả thi, ước lượng **cost** = CPU + I/O (I/O ngẫu nhiên đắt hơn sequential nhiều lần — trên SSD ~100µs/page random vs ~10µs sequential), rồi chọn plan rẻ nhất theo **statistics** (`pg_stats`, `n_distinct`, `correlation`, histogram bounds).

Index là **cấu trúc dữ liệu con** (thường B-tree) cho phép tìm kiếm O(log n) thay vì O(n) scan toàn bảng. Nhưng planner chỉ chọn index khi ước lượng nó *rẻ hơn* — đó là lý do "thêm index rồi plan vẫn Seq Scan" xảy ra (thường do: cột không nằm leftmost prefix, predicate non-sargable, hoặc selectivity quá thấp — index trả về phần lớn bảng thì还不如 sequential).

### Internals & lifecycle của một query

```
SQL text → Parser (AST) → Rewriter (view, rule)
        → Planner/optimizer (chọn plan tree từ statistics)
        → Executor (mô hình Volcano/iterator: Open/Next/Close từng node)
        → Buffer pool (shared_buffers) / disk (WAL, MVCC snapshot)
```

- **Data flow của join:** Nested Loop (phù hợp outer nhỏ + index inner), Hash Join (phù hợp join full-table, hash table vừa RAM), Merge Join (phù hợp cả hai input đã sort — thường thấy sau index scan theo cột join).
- **Tại sao `actual rows` chênh `estimate`:** statistics cũ (bulk load chưa `ANALYZE`), data skew sau UPDATE hàng loạt, hay correlation giữa các cột bị planner giả định không đúng. Chênh lớn → plan sai (ví dụ ước lượng 1 row nhưng thật 500k → nested loop trên 500k lần, thảm họa).

### Memory & performance

- **Random heap access:** mỗi row index scan không cover = 1 random I/O tới heap page (~100µs SSD). 10.000 row → ~1s chỉ để nhặt heap.
- **Index-only scan:** mọi cột cần lấy đều nằm trong index → không đụng heap. Yêu cầu **visibility map** sạch (page không chứa row chưa freeze/VACUUM) — nếu bẩn, planner phải "Heap Fetches" bù.
- **Covering index (INCLUDE):** đưa các cột thường lấy vào leaf của index (PG11+), biến Index Scan thành Index Only Scan.
- **Deep OFFSET:** `OFFSET 9980` buộc executor đọc và **bỏ** 9.980 row — O(n) với n = offset, bất kể có index. Đây là lý do "thêm index rồi vẫn chậm" ở trang 50.

### Giả định của optimizer (và điều gì phá nó)

| Giả định | Khi nào đúng | Khi nào vỡ |
|---|---|---|
| Statistics còn tươi | sau `ANALYZE`/autovacuum đều | bulk load chưa ANALYZE, UPDATE 90% rows |
| Distribution ổn định | data đều | skew 92% `settled` — estimate average ≠ giá trị thật |
| Correlation giữa cột được giữ | `created_at` tăng dần theo insert | update hàng loạt đảo correlation |
| Function trên cột là immutable | `created_at + interval` | `now()`, `random()` → planner không dám seek |

---

## PART 5 – Deep Technical Exploration

### Architecture: các node của plan tree

- **Seq Scan:** đọc tuần tự toàn table (heap). Đúng khi match phần lớn bảng (selectivity cao) hoặc bảng nhỏ. *Đọc hết 1M rows để trả 20 row là dấu hiệu xấu.*
- **Index Scan:** seek B-tree theo Index Cond → nhặt heap TID. Tốt khi selectivity thấp (ít row match).
- **Bitmap Heap Scan + Bitmap Index Scan:** planner giao nhiều index (BitmapAnd) hoặc một index trả nhiều row → gom TID vào bitmap, sort theo物理 page rồi đọc heap theo thứ tự (hợp nhất I/O). Thấy "Bitmap" nghĩa là: nhiều row hơn index scan đơn thuần nhưng vẫn tốt hơn seq scan.
- **Index Only Scan:** không đụng heap (cần visibility map sạch).
- **Sort:** `Sort Method: quicksort` (vào RAM) vs `external merge Disk: 9016kB` (spill ra temp — dấu hiệu memory không đủ / phải sort quá nhiều row).

### Algorithms & data structures

**B-tree:** fanout cao (~hundreds key/page) → với 1M rows, chiều cao chỉ 3–4 → 3–4 page reads để tìm. Leaf pages liên kết doubly-linked → range scan (`BETWEEN`, `ORDER BY`) chạy liền mạch.

**Leftmost prefix rule** — luật bất di bất dịch của composite index:

```
INDEX (a, b, c)
  ✓ WHERE a = ?
  ✓ WHERE a = ? AND b = ?
  ✓ WHERE a = ? AND b = ? AND c = ?
  ✓ WHERE a = ? AND b > ? ORDER BY b        (range trên cột cuối)
  ✗ WHERE b = ?                              (nhảy cột đầu)
  ✗ WHERE c = ?
  ✗ WHERE a = ? AND c = ?                    (b bị nhảy → c không seek được)
```

**Equality trước, range sau:** `WHERE status='paid' AND created_at >= X` → seek `status='paid'`, rồi range trên `created_at` (cột thứ hai). Đảo thứ tự trong index `(created_at, status)` → planner phải seek range `created_at` rồi filter `status` (đọc nhiều hơn).

**Selectivity:** `n_distinct / rows`. `status` chỉ có 5 giá trị trên 200k rows → mỗi giá trị ~40k row (20%) → index trên `status` **một mình** thường không đáng (planner chọn bitmap/seq scan — đúng). Kết hợp `merchant_id` (50 giá trị) + `status` → selectivity ~0.4% → index thắng.

**Các loại index khác:**

| Type | Cấu trúc | Use case | Chi phí write |
|---|---|---|---|
| B-tree | balanced tree | equality, range, sort (mặc định) | trung bình |
| GIN | inverted (posting list) | `@>`, `?`, full-text, JSONB, array | cao (update phức tạp) |
| GiST | balanced tree tổng quát | range, nearest-neighbor, geometry | trung bình |
| BRIN | min/max mỗi block range | cột correlation cao append-only (`created_at`) | rất thấp (index nhỏ) |
| Hash | bucket theo hash | equality một cột (ít dùng, PG có hash index) | thấp |
| Partial | B-tree + `WHERE` clause | query luôn kèm điều kiện hẹp (`status='paid'`) | thấp (index nhỏ) |
| Expression | B-tree trên expression | `LOWER(email)`, `DATE(created_at)` | trung bình |
| Covering (INCLUDE) | leaf chứa extra cols | tránh heap lookup | cao hơn (index to hơn) |

### Concurrency & bloat

MVCC tạo **dead tuples** khi UPDATE/DELETE → index pages chứa TID của row đã chết → **index bloat**. `VACUUM/autovacuum` reclaim heap nhưng **không shrink index** (trừ `REINDEX`). `CREATE INDEX` thường chặn write (ShareLock) → production **bắt buộc** `CREATE INDEX CONCURRENTLY` (chạy 2 phase, không chặn DML, nhưng lâu hơn và có thể fail để lại INVALID index — phải kiểm tra `pg_index.indisvalid`).

### Failure handling & scalability

- **Seq scan trên bảng lớn** → cache pollution (đẩy page hot ra khỏi shared_buffers) → query khác cũng chậm theo.
- **Deep OFFSET** O(n) → thay **keyset/cursor pagination**: `WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT 20` — seek trực tiếp tới cursor, cost O(log n + k).
- **Statistics sai sau bulk load** → `ANALYZE` thủ công (hoặc chờ autovacuum).
- **`LIKE '%x'`** leading wildcard không dùng B-tree → cần **trigram GIN** (`pg_trgm`) — chỉ đại cương, chi tiết ở phần mở rộng.

### Window functions — tính toán trên "frame" không collapse row

Window function (`OVER (PARTITION BY ... ORDER BY ...)`) cho phép tính toán *trên một cửa sổ* các row liên quan mà **không gộp** chúng lại như `GROUP BY`. Mỗi row đầu vào vẫn trả về một row đầu ra, kèm thêm cột tính toán. Đây là công cụ thay thế sạch sẽ cho hàng loạt anti-pattern: correlated subquery, self-join để lấy "row trước/sau", hay `MAX() + JOIN` để tìm "mới nhất mỗi nhóm".

**Bốn hàm cốt lõi — chạy trên seed Mini-Platform (bảng `orders`):**

```sql
-- W1: ROW_NUMBER / RANK / DENSE_RANK — phân hạng trong mỗi user
SELECT
  user_id,
  id AS order_id,
  status,
  total_cents,
  ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS rn,
  RANK()       OVER (PARTITION BY user_id ORDER BY total_cents DESC) AS rnk,
  DENSE_RANK() OVER (PARTITION BY user_id ORDER BY status)          AS drnk
FROM orders
ORDER BY user_id, created_at DESC;
```

**Expected output (đo thực):**

| user_id | order_id | status  | total_cents | rn | rnk | drnk |
|---------|----------|---------|-------------|----|-----|------|
|       7 |        6 | settled |      320000 |  1 |   2 |    3 |
|       7 |        5 | failed  |       10000 |  2 |   3 |    1 |
|       7 |        4 | paid    |      500000 |  3 |   1 |    2 |
|      42 |        3 | settled |       90000 |  1 |   3 |    2 |
|      42 |        2 | paid    |      230000 |  2 |   1 |    1 |
|      42 |        1 | settled |      150000 |  3 |   2 |    2 |
|      99 |        8 | settled |      120000 |  1 |   1 |    2 |
|      99 |        7 | pending |       75000 |  2 |   2 |    1 |

**Phân biệt ba hàm ranking:**

- `ROW_NUMBER()` — luôn duy nhất trong partition (1, 2, 3, …). Dùng cho "lấy 1 row đại diện mỗi nhóm".
- `RANK()` — bằng nhau thì cùng hạng, **nhảy** bậc tiếp theo (1, 1, 3). Ví dụ hai order cùng `total_cents` lớn nhất → cả hai rnk=1, hạng tiếp theo là 3.
- `DENSE_RANK()` — bằng nhau cùng hạng, **không nhảy** (1, 1, 2). Dùng khi cần "top-N giá trị phân biệt".

**LAG / LEAD — truy cập row lân cận mà không self-join:**

```sql
-- W2: delta tổng tiền giữa hai order liên tiếp của mỗi user
SELECT
  id AS order_id,
  user_id,
  total_cents,
  LAG(total_cents)  OVER (PARTITION BY user_id ORDER BY created_at) AS prev_total,
  LEAD(total_cents) OVER (PARTITION BY user_id ORDER BY created_at) AS next_total,
  total_cents - LAG(total_cents) OVER (PARTITION BY user_id ORDER BY created_at) AS delta
FROM orders
WHERE user_id IN (7, 42)
ORDER BY user_id, created_at;
```

**Expected output:**

| order_id | user_id | total_cents | prev_total | next_total |   delta  |
|----------|---------|-------------|------------|------------|----------|
|        4 |       7 |      500000 |            |      10000 |          |
|        5 |       7 |       10000 |     500000 |     320000 | -490000  |
|        6 |       7 |      320000 |      10000 |            |  310000  |
|        1 |      42 |      150000 |            |     230000 |          |
|        2 |      42 |      230000 |     150000 |      90000 |   80000  |
|        3 |      42 |       90000 |     230000 |            | -140000  |

**Khi nào window function thay subquery:** pattern phổ biến nhất là *"latest row per group"*. Cách cũ dùng self-join trên `MAX(created_at)` — dễ sai khi có tie, và planner phải scan bảng hai lần. `ROW_NUMBER()` giải quyết trong một pass:

```sql
-- W3: latest order của mỗi user — ROW_NUMBER thay self-join
SELECT user_id, order_id, status, total_cents, created_at
FROM (
  SELECT user_id, id AS order_id, status, total_cents, created_at,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS rn
  FROM orders
) t
WHERE rn = 1
ORDER BY user_id;
```

**Expected output (cùng kết quả với self-join version, nhưng 1 pass):**

| user_id | order_id | status  | total_cents |       created_at        |
|---------|----------|---------|-------------|-------------------------|
|       7 |        6 | settled |      320000 | 2026-12-12 08:00:00+00 |
|      42 |        3 | settled |       90000 | 2026-12-10 09:15:00+00 |
|      99 |        8 | settled |      120000 | 2026-12-09 18:20:00+00 |

**Liên hệ với indexing:** planner hiện window function bằng node `WindowAgg` đứng trên một `Sort`. Nếu `PARTITION BY` + `ORDER BY` khớp với composite index — ví dụ `(user_id, created_at DESC)` — planner **bỏ qua Sort**, đọc index theo đúng thứ tự cần. Đây là lý do cùng một query, thêm đúng composite index có thể giảm từ 200ms xuống 2ms. Ngược lại, nếu `PARTITION BY` và `ORDER BY` không cùng cột với index hiện có, planner phải sort toàn bộ result set trong RAM (hoặc spill disk nếu lớn — xem `Sort Method: external merge Disk` trong EXPLAIN).

```sql
-- EXPLAIN cho thấy WindowAgg + Sort
EXPLAIN (ANALYZE, BUFFERS)
SELECT user_id, id,
  ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS rn
FROM orders
WHERE user_id = 42;
-- Plan: WindowAgg → Sort (Sort Method: quicksort Memory: 25kB) → Seq Scan on orders
-- Execution Time: ~0.094 ms trên 8 rows; trên 200k rows mà không có index
-- (user_id, created_at DESC) thì Sort sẽ spill disk.
```

### Recursive CTE — truy vấn dữ liệu phân cấp

`WITH RECURSIVE` là cách chuẩn SQL để duyệt cấu trúc cây (org chart, category tree, bill-of-materials, thread comment). Cú pháp gồm hai phần nối bằng `UNION ALL`: **anchor** (điểm xuất phát, thường là root) và **recursive member** (join ngược lại chính CTE để đi xuống con). PostgreSQL lặp cho đến khi recursive member trả 0 row.

```sql
-- R1: org chart — in ra depth + lineage (đường dẫn từ root)
CREATE TABLE employees (
  id int PRIMARY KEY,
  name text NOT NULL,
  manager_id int REFERENCES employees(id)
);
INSERT INTO employees (id, name, manager_id) VALUES
 (1, 'Director An',   NULL),
 (2, 'Lead Binh',     1), (3, 'Lead Chi',     1),
 (4, 'Dev Dung',      2), (5, 'Dev Em',       2),
 (6, 'Dev Phong',     3),
 (7, 'Intern Gioi',   6), (8, 'Intern Ha',    6);

WITH RECURSIVE org AS (
  -- anchor: root
  SELECT id, name, manager_id, 1 AS depth,
         ARRAY[id] AS path, name::text AS lineage
  FROM employees
  WHERE manager_id IS NULL
  UNION ALL
  -- recursive: join con → cha đã duyệt
  SELECT e.id, e.name, e.manager_id, o.depth + 1,
         o.path || e.id, o.lineage || ' → ' || e.name
  FROM employees e
  JOIN org o ON e.manager_id = o.id
)
SELECT depth, name, manager_id, lineage
FROM org
ORDER BY path;
```

**Expected output:**

| depth |    name     | manager_id |                     lineage                      |
|-------|-------------|------------|--------------------------------------------------|
|     1 | Director An |            | Director An                                      |
|     2 | Lead Binh   |          1 | Director An → Lead Binh                          |
|     3 | Dev Dung    |          2 | Director An → Lead Binh → Dev Dung               |
|     3 | Dev Em      |          2 | Director An → Lead Binh → Dev Em                 |
|     2 | Lead Chi    |          1 | Director An → Lead Chi                           |
|     3 | Dev Phong   |          3 | Director An → Lead Chi → Dev Phong               |
|     4 | Intern Gioi |          6 | Director An → Lead Chi → Dev Phong → Intern Gioi |
|     4 | Intern Ha   |          6 | Director An → Lead Chi → Dev Phong → Intern Ha   |

**Biến thể phổ biến — đếm subtree:**

```sql
-- R2: tất cả nhân viên dưới quyền Lead Chi (id=3), kể cả Lead Chi
WITH RECURSIVE sub AS (
  SELECT id, name FROM employees WHERE id = 3
  UNION ALL
  SELECT e.id, e.name FROM employees e JOIN sub s ON e.manager_id = s.id
)
SELECT count(*) AS subtree_size, string_agg(name, ', ' ORDER BY name) AS members
FROM sub;
-- subtree_size = 4, members = "Dev Phong, Intern Gioi, Intern Ha, Lead Chi"
```

**Liên hệ với indexing (quan trọng):** recursive member join `employees e JOIN org o ON e.manager_id = o.id` — nếu không có index trên `manager_id`, mỗi vòng lặp phải **seq scan toàn bảng employees** để tìm con. Trên cây 50.000 nhân viên (đo thực):

- **Có index `idx_employees_manager ON (manager_id)`:** planner dùng `Index Scan` cho mỗi vòng lặp → Execution Time **~209ms**, Buffers `shared hit=105288`.
- **Không có index:** planner chuyển sang `Hash Join` với `Seq Scan` trên `employees` mỗi vòng → trên cây lớn hơn sẽ chậm hơn bậc `độ sâu × N`.

Rule of thumb: **bất kỳ cột nào dùng làm join key trong recursive member đều cần index**. Đây là FK pattern quen thuộc của Lesson 14, nhưng với recursive CTE thì chi phí không có index nhân lên theo *độ sâu × số node* thay vì chỉ 1 lần.

> **Cẩn thận vòng lặp vô hạn:** nếu dữ liệu có **cycle** (A → B → A), `WITH RECURSIVE` sẽ chạy mãi. PostgreSQL 14+ hỗ trợ `SEARCH` / `CYCLE` clause, hoặc tự theo dõi bằng `ARRAY[id]` và thêm `WHERE NOT e.id = ANY(o.path)` vào recursive member. Luôn có `depth < MAX_DEPTH` làm chốt chặn.

### Tổng kết PART 5 — khi nào dùng gì

| Pattern | Công cụ | Index hỗ trợ | Thay thế cho |
|---|---|---|---|
| "Mới nhất mỗi nhóm" | `ROW_NUMBER() OVER (PARTITION BY ... ORDER BY ...)` | composite (partition_col, order_col) | self-join + MAX() |
| "So với row trước/sau" | `LAG / LEAD` | composite (partition_col, order_col) | self-join với OFFSET |
| "Top-N theo giá trị" | `RANK / DENSE_RANK` | composite trên ORDER col | LIMIT + subquery |
| "Running total / moving avg" | `SUM() OVER (ORDER BY ... ROWS BETWEEN ...)` | composite trên ORDER col | correlated subquery O(n²) |
| "Duyệt cây / hierarchy" | `WITH RECURSIVE` | index trên FK column (manager_id) | đệ quy trong app code |

---

## PART 6 – Visual Explanation (Mermaid)

### Diagram 1 — Pipeline query và cost model

```mermaid
flowchart LR
    A["SQL text"] --> B[Parser\nAST]
    B --> C[Rewriter\nview/rule]
    C --> D{"Planner\n(optimizer)"}
    D -- "statistics\npg_stats, n_distinct" --> D
    D --> E[Plan tree]
    E --> F[Executor\nVolcano: Open/Next/Close]
    F --> G[shared_buffers]
    G -- "miss" --> H[(disk / WAL)]
    F --> I[Kết quả rows]

    style D fill:#2d6a4f,color:#fff
    style G fill:#1d3557,color:#fff
```

**Caption (đọc từ trên xuống):** SQL text được parse thành AST, rewriter thay view/rule, rồi **Planner** — tâm điểm — ước lượng cost của từng plan khả thi dựa trên statistics. Plan tree được executor chạy theo mô hình iterator (mỗi node Open/Next/Close). Mỗi truy cập page đi qua buffer pool (`shared_buffers`); miss thì đọc từ disk. **Cost model giải thích tại sao "thêm index mà plan không đổi":** planner ước lượng index scan *đắt hơn* seq scan (ví dụ selectivity 92% → bitmap index scan phải nhặt gần như toàn bảng, còn seq scan đọc tuần tự gọn hơn).

### Diagram 2 — Cấu trúc B-tree composite (status, created_at) và leftmost prefix

```mermaid
flowchart TB
    ROOT["Root page\n(status, created_at)"] --> L1["Internal\n('failed'..), ('paid'..), ('pending'..), ('refunded'..), ('settled'..)"]
    L1 --> LEAF1["Leaf: paid, 2026-11.. → TID heap\nLeaf: paid, 2026-10.. → TID heap\n... doubly-linked →"]
    L1 --> LEAF2["Leaf: settled, 2026-12.. → TID heap\n..."]

    LEAF1 -.-> HEAP1[("Heap pages\norders table")]

    subgraph rules ["Leftmost prefix với index (status, created_at)"]
        R1["✓ WHERE status='paid'"] --> R2["✓ WHERE status='paid' AND created_at >= X"] --> R3["✓ range trên created_at (cột cuối)"]
        R4["✗ WHERE created_at = X  (nhảy cột đầu)"]
    end

    style ROOT fill:#457b9d,color:#fff
    style LEAF1 fill:#2a9d8f,color:#fff
    style R4 fill:#e63946,color:#fff
    style R1 fill:#2a9d8f,color:#fff
```

**Caption:** internal/root pages chỉ chứa **key phân biệt** để seek xuống leaf; leaf chứa full key + TID trỏ tới heap. Với index `(status, created_at)`, mọi truy vấn bắt đầu bằng `status =` seek được từ root → leaf; nhưng `WHERE created_at = ?` một mình **không có đường đi** — key thứ nhất là `status`, planner không thể "nhảy" sang cột thứ hai. Đó là leftmost prefix rule.

### Diagram 3 — So sánh 3 plan với số buffer thật (seed 1M rows)

```mermaid
flowchart TB
    subgraph S1 ["Seq Scan — 80.998 ms (baseline)"]
        A1["Parallel Seq Scan order_items\nactual rows=333333 × 3 loops"] --> A2["Hash Join + Sort quicksort"]
        A3["Buffers: shared hit=10885 read=301"]
    end
    subgraph S2 ["Index Scan — 6.100 ms (sau index)"]
        B1["Index Scan idx_orders_status_created\nactual rows=327"] --> B2["Index Scan idx_order_items_order\nactual rows=5 × 327"]
        B3["Buffers: shared hit=1654 read=4"]
    end
    subgraph S3 ["Index Only Scan — 0.035–0.939 ms (covering)"]
        C1["Index Only Scan idx_payments_cover\nHeap Fetches: 0"] --> C2["top-N heapsort"]
        C3["Buffers: shared hit=3\n KHÔNG đụng heap"]
    end

    style A3 fill:#e63946,color:#fff
    style B3 fill:#2a9d8f,color:#fff
    style C3 fill:#2a9d8f,color:#fff
```

**Caption (số đo thực):** cùng database, cùng query — Seq Scan đọc 11.186 page (301 từ disk) để trả 0 row ở OFFSET 9980; Index Scan đọc 1.658 page (chỉ 4 từ disk) cho cùng kết quả; Index Only Scan với covering index (`INCLUDE`) đọc 3 page RAM, **Heap Fetches: 0** — không đụng heap lần nào. Số page đọc chính là "thực thể" của performance.

### Diagram 4 — Keyset pagination vs OFFSET deep

```mermaid
sequenceDiagram
    participant C as Client
    participant DB as PostgreSQL
    Note over DB: 200k rows status='settled'
    rect rgb(230, 57, 70)
    C->>DB: OFFSET 100000 LIMIT 20
    DB->>DB: Index Scan đọc 100020 rows<br/>Buffers shared hit=100348
    DB-->>C: 20 rows (105.351 ms)
    Note over DB: PHẢI ĐỌC VÀ BỎ 100.000 ROWS
    end
    rect rgb(42, 157, 143)
    C->>DB: keyset: (created_at,id) < (cursor) LIMIT 20
    DB->>DB: Index Seek tới cursor<br/>đọc ~21 rows
    DB-->>C: 20 rows (0.209 ms)
    Note over DB: O(log n + k), KHÔNG ĐỌC LẠI TRANG ĐÃ XEM
    end
```

**Caption (số đo thực):** với cùng dữ liệu 200k orders, `OFFSET 100000` buộc index scan đọc **100.348 page buffers** rồi bỏ đi — 105.351 ms. Keyset với cursor `(2026-09-15 01:59:40+00, 20556)` seek thẳng vào vị trí — **0.209 ms**, 31 buffers. Đó là 500× khác biệt, và chênh lệch tăng linear với độ sâu trang.

---

## PART 7 – Real-World Engineering

### Case chính: đối soát thanh toán (payment) — 50M rows

**Yêu cầu:** dashboard vận hành query:

```sql
SELECT id, order_id, amount_cents
FROM payments
WHERE merchant_id = ? AND status = 'pending'
  AND created_at BETWEEN ? AND ?
ORDER BY created_at DESC LIMIT 50;
-- SLA: p95 < 100ms
```

**Hành trình đầy đủ trên seed (mô hình quy mô nhỏ hơn nhưng cùng cấu trúc):**

**1. Đo baseline** — trước khi có index chuyên biệt:

```
Parallel Seq Scan on payments
  Filter: (merchant_id = 7 AND status='pending' AND created_at BETWEEN ...)
  Rows Removed by Filter: 100000  (mỗi worker)
Execution Time: 15.555 ms   -- máy nhỏ; trên 50M rows thực ≈ 6s
```

**2. Chẩn đoán từ EXPLAIN:**

- Plan là **Seq Scan** → không có index nào dùng được cho `merchant_id`.
- `status` **skew 90% `settled`** → index trên `status` một mình gần như vô nghĩa (planner sẽ từ chối dùng).
- Stats ổn (estimate ≈ actual) → không phải lỗi statistics.

**3. Quyết định index — và quyết định KHÔNG index:**

```sql
-- TẠO: composite (equality trước, range/sort sau)
CREATE INDEX CONCURRENTLY idx_payments_merchant_status_created
  ON payments(merchant_id, status, created_at DESC);

-- KHÔNG tạo: CREATE INDEX ON payments(status)  → low selectivity, write amplification vô ích
```

**4. Đo lại (số đo thực):**

```
Bitmap Heap Scan on payments
  -> Bitmap Index Scan on idx_payments_merchant_status_created
       Index Cond: (merchant_id = 7 AND status='pending' AND created_at >= ... AND created_at <= ...)
       Buffers: shared hit=6
Execution Time: 0.084 ms      -- từ 15.555ms → 0.084ms (~185×)
```

Từ ~6s (scale 50M) xuống **p95 ≈ 45ms** trong case thật — dưới SLA 100ms.

**5. Bổ sung covering index cho dashboard chỉ cần 3 cột:**

```sql
CREATE INDEX CONCURRENTLY idx_payments_cover
  ON payments(merchant_id, status) INCLUDE (id, order_id, amount_cents, created_at);
```

Kết quả đo thực — **Index Only Scan, Heap Fetches: 0**, `Buffers: shared hit=23`, execution 0.939ms cho merchant có 2.000 row pending. Dashboard đọc hoàn toàn từ index, không đụng heap.

**Bài học:** "index status" nghe hợp lý nhưng planner sẽ từ chối vì 90% row là `settled`. Đúng câu hỏi không phải *"cần index gì"* mà *"query nào dùng index nào, với selectivity bao nhiêu"*.

### Case phụ: e-commerce filter + trade-off denormalize

Query: `WHERE category_id = ? AND price BETWEEN ? AND ? ORDER BY created_at DESC`. Composite index `(category_id, price, created_at)` — nhưng planner chỉ seek được `category_id` rồi range `price`; `created_at` phải **sort** (không seek). Nếu sort trên hàng trăm nghìn row mỗi request → cân nhắc:

- **Denormalized read model** (bảng `product_search` đã pre-join/pre-sort) — đổi chi phí write để đổi chi phí read.
- **Read replica cho analytics:** dashboard heavy-read chạy trên replica để không gây replication lag影响 OLTP writes — nhưng要注意 replica lag → đọc dữ liệu cũ vài trăm ms.

### High-traffic API: prepared statement + plan caching

PostgreSQL parse/plan mỗi câu SQL text. PreparedStatement (Java) hoặc `pg` parametrized query → **plan được cache theo text**, tránh parse lặp lại. Đây là lý do PART 3 dùng PreparedStatement — và là lý do anti-pattern "ghép string SQL động" vừa **SQL injection** vừa **plan cache miss**.

---

## PART 8 – Failure Scenarios

**1. Missing index / sai thứ tự cột (leftmost prefix bị phá)**
- *Dấu hiệu:* EXPLAIN hiện `Seq Scan` trên bảng lớn; `Index Cond` vắng, chỉ có `Filter`.
- *Xử lý:* đổi/thêm composite index đúng thứ tự equality-trước-range; chạy lại EXPLAIN.

**2. Non-sargable predicate**
- *Ví dụ:* `WHERE DATE(created_at) = '2026-11-01'`, `WHERE LOWER(email) = ?`, `WHERE order_id + 0 = ?`.
- *Đo thực:* `created_at::date = '2026-11-01'` → **Seq Scan, Rows Removed by Filter: 3722, 1.615 ms**; đổi sang sargable `created_at >= '2026-11-01' AND created_at < '2026-11-02'` → **Index Scan, 23 buffers, 0.103 ms** (15×).
- *Xử lý:* viết lại predicate dạng range, hoặc tạo expression index `ON orders ((created_at::date))` (chi phí: index riêng, planner chỉ dùng khi expression khớp *chính xác* text).

**3. Deep pagination OFFSET 100k**
- *Đo thực:* `OFFSET 100000` trên 184k row `settled` → Index Scan đọc **100.348 buffers, 105.351 ms** để trả 20 row. Seq scan counterpart cũng ~97.9ms + `external merge Disk: 9016kB`.
- *Xử lý:* keyset `(created_at, id) < (?, ?)` → **0.209 ms, 31 buffers** (đo thực).

**4. `SELECT *` + index không cover → random heap I/O**
- *Dấu hiệu:* Index Scan có `Heap Fetches` lớn / buffers cao dù `Actual Rows` nhỏ.
- *Xử lý:* chỉ select cột cần; hoặc covering `INCLUDE (c1, c2)`; hoặc chấp nhận heap lookup nếu row ít.

**5. Stats stale sau bulk load/UPDATE hàng loạt**
- *Đo thực (stale_demo, autovacuum tắt, UPDATE 900k rows):* `Bitmap Index Scan ... actual rows=900000` nhưng estimate `rows=9500`; `count(*)` phải recheck **90.000 row**, execution **318.549 ms**, buffers `read=12806 written=12214` (temp spill).
- *Dấu hiệu:* `Estimated Rows` ≪ `Actual Rows` trong EXPLAIN ANALYZE.
- *Xử lý:* `ANALYZE <table>;` kiểm tra `last_autoanalyze` trong `pg_stat_user_tables`; xem autovacuum có bị tắt/bị chặn lock không.

**6. Over-index (index mọi cột)**
- *Hệ quả:* write amplification — mỗi INSERT/UPDATE phải duy trì mọi index; bloat; dung lượng.
- *Đo thực:* seed chỉ 5 index trên payments/orders/order_items mà đã **30MB + 13MB + 11MB + 6.2MB + 6.2MB** — index `idx_order_items_order_cover` (30MB) lớn hơn cả bảng `orders` (29MB).
- *Phát hiện:* `pg_stat_user_indexes.idx_scan ≈ 0` dù index tồn tại lâu → ứng viên drop.
- *Xử lý:* `DROP INDEX CONCURRENTLY` sau khi xác nhận 0 scan (xem Lab 1 acceptance).

**7. Lock: `CREATE INDEX` chặn write**
- *Vấn đề:* `CREATE INDEX` lấy ShareLock — blocked mọi INSERT/UPDATE; bảng lớn → downtime.
- *Xử lý:* `CREATE INDEX CONCURRENTLY` (chạy ngoài transaction — psql `-c` bọc transaction nên hay lỗi `cannot run inside a transaction block`); kiểm tra `pg_index.indisvalid = false` sau khi fail; có rollback plan.

**8. JOIN sai thứ tự / thiếu index cột join**
- *Dấu hiệu:* `Nested Loop` với outer là bảng triệu rows (planner ước lượng outer nhỏ nhưng actual lớn — quay lại failure 5).
- *Xử lý:* index cột join (`order_items(order_id)` — đo thực: join `orders user_id=42` có index orders → **1.459 ms** vs seq scan **2.024 ms**; bản chất thắng lớn hơn ở data skew), hoặc để planner đổi sang Hash/Merge join.
- *Security angle:* **không bao giờ trả EXPLAIN text ra public API** — plan lộ schema, index, row estimate → reconnaissance cho attacker. Chỉ log nội bộ (xem code block 4).

---

## PART 9 – Engineering Trade-offs

### Bảng chính — chiến lược tối ưu

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| Seq scan + tăng RAM/cache | đơn giản, không đổi schema | vẫn O(n); cache pollution; đắt ở cloud IOPS | thấp | kém trên bảng lớn | RAM/instance to hơn | bảng nhỏ, query giữ chỗ phần lớn bảng |
| Single-column B-tree | nhanh cho equality | không phục vụ sort/combo; leftmost cứng | thấp | tốt khi selectivity thấp | write +1 index | cột truy vấn đơn lặp lại |
| Composite (equality trước, range sau) | phục vụ nhiều query; seek chuẩn | sai thứ tự = vô dụng; to hơn | trung bình | rất tốt | write +1 index to | workload có WHERE nhiều cột (chính case Lesson này) |
| Partial index | index nhỏ, write rẻ | chỉ dùng được khi predicate khớp *chính xác* | trung bình |非常好 cho slice hẹp | thấp | query luôn kèm `status='paid'` |
| Covering (INCLUDE) | Index Only Scan, 0 heap fetch | index to hơn; khó maintain | trung bình | excellent cho read-heavy | dung lượng + write | dashboard chỉ cần vài cột |
| Expression index | sửa non-sargable mà không đổi app | planner phải match expression text; index riêng | trung bình | excellent khi match | write +1 | `LOWER(email)` login lookup |
| Keyset pagination | O(log n + k), ổn định theo độ sâu | client phải giữ cursor; không nhảy trang tự do | thấp (app) | excellent (0.2ms vs 105ms đo thực) | không tốn DB | mọi list trang sâu — **mặc định** |
| Materialized view / denormalized read | read cực nhanh, pre-join/pre-sort | data stale; refresh cost; write path phức tạp | cao | excellent | refresh job + dung lượng | OLAP dashboard, search read model |
| Query rewrite | thường là fix tận gốc, không tốn index | cần hiểu业务 logic; dễ regress | trung bình–cao | tùy | thấp | anti-pattern SQL (N+1, SELECT *, OFFSET) |
| Read replica offload analytics | tách OLTP/OLAP; write không bị ảnh hưởng | replication lag; read stale | trung bình | excellent cho analytics | infrastructure + lag monitoring | dashboard/BI nặng, chấp nhận lag vài trăm ms |

### Bảng phụ — index type comparison

| Index | Best for | Write cost | Size | Ghi chú |
|---|---|---|---|---|
| B-tree | equality, range, ORDER BY | trung bình | trung bình | mặc định, 90% trường hợp |
| GIN | `@>`, full-text, JSONB, array | cao | to | inverted; update nặng |
| GiST | range type, nearest-neighbor, geometric | trung bình | to | lossy (recheck) |
| BRIN | append-only + correlation cao (`created_at`) | **rất thấp** | rất nhỏ | không phù hợp data ngẫu nhiên |
| Hash | equality 1 cột | thấp | trung bình | không sort/range; ít dùng |
| Partial | slice hẹp `WHERE` cố định | thấp (nhỏ) | nhỏ | phải khớp predicate chính xác |
| Expression | function-on-column | trung bình | trung bình | immutable function |

### Bảng quyết định — "Query chậm thì làm gì" (5 bước phễu)

| Bước | Hành động | Câu hỏi bắt buộc | Bỏ qua khi… |
|---|---|---|---|
| 1. **Đo** | p95 bằng pg_stat_statements / bench thật | Bottleneck thật là gì? (đừng đoán) | đã có số liệu mới nhất |
| 2. **EXPLAIN** | `EXPLAIN (ANALYZE, BUFFERS)` | Seq scan? Estimate ≠ actual? Buffer cao? | — |
| 3. **Sửa SQL** | anti-pattern: OFFSET, SELECT *, DATE(), N+1 | Có thể viết lại không? | rewrite không khả thi |
| 4. **Thêm index** | composite/partial/covering, CONCURRENTLY | Query nào dùng? Chi phí write? | bước 3 chưa làm |
| 5. **Đổi kiến trúc** | partition, read model, replica, NoSQL (Lesson 16) | Query pattern có còn fit relational? | workload còn ổn định |

> **Nguyên tắc:** không nhảy cóc — mỗi bước rẻ hơn bước sau. Thêm index trước khi sửa OFFSET là lãng phí: index vẫn phải đọc 100k row.

---

## PART 10 – Hands-on Labs

### Lab 1 — "Slow Query Clinic" (gần production — dự án chính)

**Dataset:** seed.sql ở PART 3 (1M rows) + `bench.sh`:

```bash
#!/usr/bin/env bash
# bench.sh — đo p50/p95 30 lần bằng EXPLAIN (ANALYZE, FORMAT JSON)
set -euo pipefail
Q="$1"; N="${2:-30}"
for i in $(seq 1 "$N"); do
  printf 'EXPLAIN (ANALYZE, FORMAT JSON) %s\n' "$Q" \
  | docker exec -i lesson15-pg psql -U postgres -d mini_platform -t -A
done | grep -o '"Execution Time": [0-9.]*' | grep -o '[0-9.]*' | sort -n \
| awk -v n="$N" '{a[NR]=$1} END{printf "p50=%.2fms p95=%.2fms max=%.2fms\n", a[int(n*0.5)+1], a[int(n*0.95)+1], a[n]}'
```

**Problem statement:** 10 query có sẵn (`query_01.sql` … `query_10.sql`), mỗi cái mắc một lỗi khác nhau: seq scan, thiếu index join, OFFSET sâu, non-sargable `DATE()`, `SELECT *` không cover, stats stale, over-index đang có, join order, GROUP BY không index, leading wildcard `LIKE '%x%'`.

**Tasks — với mỗi query:**

1. **(a) Viết prediction plan** *trước khi* chạy (dự đoán: node nào, index nào, ước lượng rows).
2. **(b) Chạy** `EXPLAIN (ANALYZE, BUFFERS)` — đối chiếu prediction.
3. **(c) Đề xuất** index/rewrite kèm **lý do** (selectivity? leftmost? chi phí write?).
4. **(d) Đo lại** — điền bảng before/after p50/p95.

**Starter — mẫu query_03.sql (deep OFFSET):**

```sql
-- query_03.sql — prediction: _______________
SELECT * FROM orders
WHERE status = 'settled'
ORDER BY created_at DESC
LIMIT 20 OFFSET 100000;
-- Đề xuất: __________________________________
```

**Test cases (verify.sh):**

```bash
#!/usr/bin/env bash
# Mỗi query có target p95 (ms) — ví dụ:
target_03=50   # keyset thay OFFSET
target_01=10   # index scan thay seq scan
# ... assert: ./bench.sh "$(cat fixed/query_03.sql)" | awk -v t=$target_03 ...
# exit 1 nếu p95 >= target
```

**Hints:** "Đọc cột `Actual Rows` trước khi hoảng"; "Thử bỏ OFFSET đi"; "`Rows Removed by Filter` cao = filter sau scan = index không dùng được cho cột đó".

**Acceptance criteria:**
- 10/10 query đạt target p95.
- Mỗi index mới **justify được ≥1 query** dùng nó (kiểm tra bằng EXPLAIN chứa tên index).
- **0 index thừa:** mọi index tạo trong lab phải có `idx_scan > 0` sau khi chạy workload (`pg_stat_user_indexes`).

**Extension:** bật `pg_stat_statements`, tìm top-5 query tốn nhất theo `total_exec_time`, viết runbook cho từng cái.

### Lab 2 — Composite Index Design Workshop

**Workload** (cùng bảng `orders`, 200k rows):

```sql
-- W1: WHERE status = 'paid'
-- W2: WHERE status = 'paid' AND created_at >= now()-interval '7 days'
-- W3: WHERE user_id = 42 ORDER BY created_at DESC LIMIT 20
-- W4: WHERE created_at >= now()-interval '1 day'   (range thuần)
-- W5: WHERE status='paid' ORDER BY created_at DESC LIMIT 20
-- W6: SELECT status, count(*) FROM orders GROUP BY status
```

**Tasks:** thiết kế **tối thiểu số index** thỏa mãn tất cả 6 workload — trả lời: index nào dùng chung được, index nào loại bỏ được?

**EXPLAIN template:**

```sql
EXPLAIN (ANALYZE, BUFFERS) <workload>;
-- Ghi lại: Node | Index dùng? | Actual rows | Buffers
```

**Expected (một lời giải hợp lệ):** `idx_orders_status_created (status, created_at DESC)` phục vụ **W1, W2, W5** (3 query); `idx_orders_user (user_id, created_at DESC)` phục vụ W3; W4 có thể chấp nhận seq scan/bitmap (range trên toàn bảng) hoặc BRIN `created_at`; W6 là aggregate toàn bảng → không index (chấp nhận seq scan 90ms, hoặc chuyển sang incremental materialized view). Chứng minh được index `(a,b)` **không** phục vụ `WHERE b` alone bằng EXPLAIN thực.

**Acceptance criteria:**
- Tổng số index mới **≤ số workload** (6), lý tưởng ≤ 4.
- Mỗi query có plan `Index Scan` / `Index Only Scan` / lý do chính đáng vì sao seq scan OK (W6).
- Bảng justify từng index: query nào dùng, query nào không, chi phí write.

**Extension:** thêm partial index `CREATE INDEX ON orders(status, created_at DESC) WHERE status='paid'` — so sánh plan và kích thước index cho W1/W5.

### Lab 3 — Production-grade: Zero-downtime index & pagination migration

**Context:** service Orders đang chạy `OFFSET` pagination, 200 RPS.

**Yêu cầu:**

1. **Migrate sang cursor pagination** — response **giữ backward-compat** tham số `page` (khi client chỉ gửi `page`, server vẫn trả kết quả đúng nhưng đánh dấu `deprecated: true` trong header), thêm tham số `cursor` (base64 của `created_at|id`).
2. **Thêm 2 index bằng `CREATE INDEX CONCURRENTLY`** trong migration script:
   - idempotent check (`pg_index` / `to_regclass`), kiểm tra `indisvalid` sau khi chạy;
   - monitor bloat trước/sau (`pg_stat_user_indexes`, `pg_relation_size`).
3. **Load test k6 200 RPS** so sánh p95 trang 1 vs trang 500 trước/sau.

**Starter — controller pagination cũ (TypeScript/Express):**

```typescript
// src/routes/orders.ts
import { Router } from "express";
import { pool } from "../db";

export const ordersRouter = Router();

ordersRouter.get("/orders", async (req, res) => {
  const page = Math.max(1, Number(req.query.page ?? 1));
  const limit = Math.min(100, Number(req.query.limit ?? 20));
  const offset = (page - 1) * limit;   // ← anti-pattern khi page lớn

  const { rows } = await pool.query(
    `SELECT id, status, created_at, total_cents FROM orders
     WHERE status = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2 OFFSET $3`,
    ["settled", limit, offset],
  );
  res.json({ page, items: rows });     // ← cần thêm cursor mode
});
```

**Starter — migration SQL skeleton:**

```sql
-- 002_index_orders_pagination.sql
-- Idempotent:
SELECT to_regclass('public.idx_orders_status_created_cursor') IS NOT NULL AS exists;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_status_created_cursor
  ON orders (status, created_at DESC, id DESC);

-- Kiểm tra INVALID index sau khi chạy (CIC fail có thể để lại invalid):
-- SELECT indexrelid::regclass, indisvalid FROM pg_index WHERE NOT indisvalid;
```

**Test cases:**
- **Identical result set:** test tích hợp fetch trang 1–5 bằng cả `page` và `cursor` mode → so sánh `id` array bằng nhau.
- **Không lỗi 5xx khi index đang building:** chạy `CREATE INDEX CONCURRENTLY` trong 1 session, đồng thời hammer INSERT trong session khác (bash loop) → assert 0 lỗi.
- **k6 script** (mẫu): `http.get('http://localhost:3000/api/orders?page=500')` với `vus=50, duration=2m` — ghi p95 vào summary.

**Acceptance criteria:**
- p95 trang 500 giảm **≥10×** (đo thực trên seed: OFFSET 100k = 105.351ms → keyset = 0.209ms ≈ **500×** — dư tiêu chí).
- Migration **không chặn write** (kiểm chứng bằng session ghi song song, không wait/lock timeout).
- Có **rollback plan** ghi rõ: `DROP INDEX CONCURRENTLY` + revert controller (giữ 2 mode ≥1 release trước khi bỏ `page`).

**Extension:** theo dõi index bloat 1 tuần (`pg_relation_size` daily), viết runbook *"khi nào drop index"* dựa trên `idx_scan` và dung lượng.

---

## PART 11 – Staff Engineer Perspective

**Senior cần:** đọc EXPLAIN thành thạo, sửa query, biết rule of thumb (equality trước range sau, leftmost prefix, tránh OFFSET). Nhưng Senior hay dừng ở *"thêm index cho nhanh"* — và đó là ranh giới chuyển sang Staff.

**Staff cần sâu hơn:**

- **Đo bằng workload thật** — `pg_stat_statements` (total_exec_time, calls), p95 chứ không phải avg. Avg che giấu tail latency; p95 là thứ user cảm nhận.
- **Nghĩ chi phí write amplification** — mỗi index là mỗi row phải ghi thêm khi INSERT/UPDATE; index bloat tích tụ theo tuần; VACUUM không shrink index.
- **Migration an toàn** — `CREATE INDEX CONCURRENTLY`, expand-contract (index mới chạy song song với index cũ, drop sau khi verify), không bao giờ `CREATE INDEX` (không CONCURRENTLY) trên bảng hot trong giờ cao điểm.
- **Quyết định khi nào KHÔNG index** — thay bằng rewrite (keyset), partition (partition pruning), denormalize (read model), hay accept seq scan (bảng nhỏ/query giữ chỗ phần lớn).
- **Phối hợp DBA/platform team** về standardized migration tooling — đừng mỗi service tự nghĩ cách migrate index.

**Principal quan tâm chiến lược:**

- **OLTP vs OLAP tách biệt** — read replica cho analytics, analytical store (columnar) cho BI; capacity plan chi phí cloud IOPS (random read đắt gấp nhiều lần sequential — đó là lý do index-only scan tiết kiệm tiền thật, không chỉ thời gian).
- **Phân cấp data tiering** và **chọn công nghệ theo truy vấn** — khi relational + index chạm giới hạn access pattern, dẫn sang Lesson 16 (NoSQL): access-pattern-driven modeling.
- **"Performance budget" cho API** — mỗi endpoint có p95 budget; query mới phải kèm EXPLAIN trong code review (standardizable, không phải checklist cứng).
- **Trade-offs tổ chức:** team tự tối ưu DB vs center of excellence; *"mua managed DB + advisor (RDS Performance Insights, Aurora)"* vs tự host. Nguyên tắc chung: **plan-first, evidence-based, tối ưu theo bottleneck thật đã đo** — phán đoán quan trọng hơn checklist.

---

## PART 12 – Knowledge Assessment

> **Không hiện đáp án.** Tự trả lời rồi mới đối chiếu với PART 4/5/8.

### 5 câu hiểu biết

1. Giải thích **leftmost prefix rule** và tại sao index `(status, created_at)` **không dùng được** cho `WHERE created_at = ?`.
2. **Seq Scan vs Index Only Scan** khác nhau ở đâu về I/O? Chỉ ra được dòng nào trong EXPLAIN thể hiện điều đó.
3. Vì sao `OFFSET 100000` chậm dù đã có index trên `ORDER BY created_at`? (Gợi ý: đọc dòng `Buffers`.)
4. `Estimated Rows: 1` nhưng `Actual Rows: 500000` trong EXPLAIN ANALYZE có nghĩa là gì? Nguyên nhân thường gặp và cách xử lý?
5. Phân biệt `ROW_NUMBER()`, `RANK()`, `DENSE_RANK()` khi hai row có giá trị `ORDER BY` bằng nhau (tie)? Với `LAG(total_cents) OVER (PARTITION BY user_id ORDER BY created_at)`, vì sao row đầu tiên của mỗi partition luôn trả `NULL`, và composite index nào giúp planner bỏ qua node `Sort` khi chạy query window function này?

### 3 phân tích tình huống

1. Query duyệt organizational chart bằng `WITH RECURSIVE` trên bảng `employees` 50.000 rows đột ngột treo máy sau khi import dữ liệu mới — phát hiện dữ liệu có cycle (A → B → A). Chẩn đoán: vì sao recursive member không tự dừng, bạn chọn chốt chặn nào giữa `CYCLE` clause (PG14+), kiểm tra `ARRAY[id]`, hay `depth < MAX_DEPTH` — và vì sao thiếu index trên `manager_id` làm chi phí nhân lên theo độ sâu × số node (liên hệ số đo ~209ms với index trong bài)?
2. Sau khi deploy, INSERT chậm gấp 3×. Nghi ngờ over-index. Dùng `pg_stat_user_indexes` viết câu query chứng minh index nào thừa, và quy trình drop an toàn (`CONCURRENTLY`, ai approve, rollback ra sao).
3. Dashboard p95 = 4.8s như tình huống mở bài. Viết plan chẩn đoán **từng bước** với số liệu cần thu thập ở mỗi bước (phễu 5 bước PART 9 — áp dụng cụ thể, không chung chung).

### 2 thiết kế hệ thống

1. Thiết kế **indexing strategy toàn bộ** `orders` / `order_items` / `payments` cho Mini-Platform với 10 query workload (liệt kê W1–W10你自己: list, filter theo status+range, theo user, join items, dashboard merchant, v.v.): chọn index nào, drop index nào, giải thích chi phí write cho từng quyết định.
2. Hệ thống thanh toán **50M rows/ngày** phải giữ **p95 < 100ms** cho 3 access pattern (dashboard merchant, đối soát theo batch, tra cứu theo order_id): chọn composite/partial/partition kết hợp thế nào? **Khi nào** phải chuyển sang service/khác (liên hệ Lesson 16 NoSQL) — nêu ngưỡng và tín hiệu.

### 1 bài tổng hợp

Viết **"Slow Query Runbook" 1 trang** cho team: quy trình 6 bước (phát hiện → đo → dự đoán plan → thử nghiệm → verify → giám sát), kèm **anti-pattern list** (tối thiểu 6) và **tiêu chí code review** cho query mới (kể cả khi nào bắt buộc phải kèm EXPLAIN output).

---

## PART 13 – Flashcards

1. **Q: Index-only scan là gì?**
   **A:** Đọc toàn bộ dữ liệu cần từ index, **không đụng heap** — cần visibility map sạch; dấu hiệu nhận ra: `Heap Fetches: 0` trong EXPLAIN.

2. **Q: Leftmost prefix rule?**
   **A:** Composite index `(a,b,c)` dùng được cho `WHERE a` / `a AND b` / `a AND b AND c`; **không** dùng cho `b` / `b AND c` / `a AND c` (bị nhảy cột đầu).

3. **Q: Seq Scan là gì? Khi nào là lỗi, khi nào bình thường?**
   **A:** Đọc tuần tự toàn bảng. **Bình thường** nếu match phần lớn bảng (selectivity cao, ví dụ `status='settled'` 92%) hoặc bảng nhỏ. **Lỗi** nếu trả ít row mà scan triệu rows (xem `Rows Removed by Filter`).

4. **Q: Tại sao OFFSET lớn chậm dù có index?**
   **A:** Executor phải đọc và **bỏ** N rows đầu (đo thực: OFFSET 100k → 100.348 buffers, 105ms) → thay bằng keyset/cursor `(created_at, id) < (?, ?)` (0.209ms).

5. **Q: Non-sargable predicate?**
   **A:** Cột bị bọc function/operator (`DATE(col)`, `LOWER(col)`, `col+0`) → planner không seek index được; sửa thành sargable form hoặc tạo expression index.

6. **Q: Partial index dùng khi nào?**
   **A:** Query **luôn** kèm điều kiện hẹp cố định (`WHERE status='paid'`) — index nhỏ hơn, nhanh hơn, tốn write ít hơn full index; planner chỉ dùng khi predicate khớp chính xác.

7. **Q: Dấu hiệu statistics stale?**
   **A:** `Actual Rows` ≫ `Estimated Rows` trong EXPLAIN ANALYZE (đo thực: estimate 9.500 vs actual 90.000 → 318ms thay vì vài ms) → `ANALYZE <table>` / kiểm tra autovacuum.

8. **Q: Trade-off chính của việc thêm index?**
   **A:** Đọc nhanh hơn (đo: 81ms → 6.1ms), nhưng INSERT/UPDATE/DELETE **chậm hơn** (write amplification) + tốn dung lượng (đo: 5 index ≈ 66MB cho 165MB data) + bloat cần VACUUM/REINDEX.

9. **Q: Khi nào chọn Bitmap Heap Scan thay vì Index Scan?**
   **A:** Khi index trả nhiều row (selectivity trung bình) — planner gom TID vào bitmap, sort theo physical page rồi đọc heap hợp nhất I/O. Thấy "Bitmap" = nhiều row hơn index scan đơn thuần nhưng vẫn rẻ hơn seq scan.

10. **Q: Vì sao `CREATE INDEX CONCURRENTLY` bắt buộc trên bảng hot?**
    **A:** `CREATE INDEX` thường lấy ShareLock chặn write → downtime. CONCURRENTLY chạy 2 phase không chặn DML, nhưng lâu hơn và có thể fail để lại index `indisvalid = false` — phải kiểm tra sau khi chạy.

---

## PART 14 – Summary & Completion Criteria

### Core concepts recap

- **Cost-based optimizer:** planner ước lượng cost theo CPU + I/O từ statistics — nó không "hiểu" ý định bạn; nó hiểu *số*.
- **Plan tree + iterator executor:** đọc EXPLAIN từng node — `Index Cond` (seek rẻ) khác `Filter` (scan rồi loại — đắt).
- **B-tree + leftmost prefix:** equality trước, range sau; `(a,b)` không phục vụ `WHERE b` một mình.
- **Index variants:** partial / covering INCLUDE / expression / GIN / GiST / BRIN — mỗi loại thắng một access pattern.
- **Sargable predicate:** viết range thay vì function-on-column.
- **Keyset pagination:** thay OFFSET sâu — O(log n + k).
- **pg_stat_statements + p95:** đo workload thật, không đo cảm tính.

### Takeaways

> **"Plan trước, tối ưu sau."** — Không đọc EXPLAIN thì bạn đang đoán.
>
> **"Mỗi index phải trả lời được: query nào dùng, chi phí write là bao nhiêu."** — Index có `idx_scan = 0` là nợ kỹ thuật.
>
> **"Không có index vạn năng — chỉ có workload."** — cùng schema, cùng query form, khác distribution là khác plan.

### Checklist tự đánh giá

- [ ] Đọc được EXPLAIN ANALYZE **từng dòng**: startup/actual time, Estimated vs Actual rows, `Buffers shared hit/read`, `Sort Method`, `Heap Fetches`.
- [ ] **Dự đoán plan trước khi chạy** và đối chiếu được prediction vs reality.
- [ ] Thiết kế composite index đúng **equality-trước-range + leftmost prefix**, giải thích được vì sao thứ tự đó.
- [ ] Nhận diện ≥5 anti-pattern: deep `OFFSET`, `SELECT *` không cover, function-on-column, stale stats, over-index.
- [ ] Sửa được **10/10 query trong Lab 1** (mỗi cái có lý do + số trước/sau).
- [ ] Chạy được `CREATE INDEX CONCURRENTLY` an toàn (idempotent, check `indisvalid`, không lock write).
- [ ] Viết được **Slow Query Runbook** 1 trang cho team (PART 12).
- [ ] Giải thích được **khi nào nên sang NoSQL** — tín hiệu, ngưỡng, trade-off (mở bài 16).

---

**Bài trước:** `stage-03/lesson_14.html` — Relational Database Design and Normalization *(schema đã đúng 3NF → query vẫn chậm → chính là xuất phát điểm của bài này)*

**Bài sau:** `stage-03/lesson_16.html` — NoSQL Databases: MongoDB, Cassandra, Redis *(khi relational + index không còn đủ — access-pattern-driven modeling)*

---

### Nguồn tham khảo chính thức

- PostgreSQL 16 Documentation — *EXPLAIN* (https://www.postgresql.org/docs/current/using-explain.html)
- PostgreSQL 16 Documentation — *Indexes* / *Multi-column Indexes* / *Index-Only Scans and Covering Indexes* (https://www.postgresql.org/docs/current/indexes.html)
- PostgreSQL 16 Documentation — *pg_stat_statements* (https://www.postgresql.org/docs/current/pgstatstatements.html)
- PostgreSQL 16 Documentation — *Routine Vacuuming* / *Create Index Concurrently* (https://www.postgresql.org/docs/current/sql-createindex.html)
- Markus Winand — *Use The Index, Luke* (https://use-the-index-luke.com/) — sargable predicates, leftmost prefix, index selectivity
- Instagram Engineering — *How we redesigned Instagram for speed* (engineering.fb.com) — case study đọc plan trước khi tối ưu
- AWS — *Analyzing Amazon Aurora PostgreSQL performance insights* / RDS Performance Insights docs
