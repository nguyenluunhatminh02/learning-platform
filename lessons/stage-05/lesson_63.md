# Lesson 63 — PostgreSQL Storage Internals: Heap Pages, TOAST, Visibility Map, Vacuum/Autovacuum

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_62 (Data Engineering Fundamentals) | Bài sau: lesson_64 (PostgreSQL Concurrency: MVCC Deep Dive)**

> *"Một bảng 50GB sau 6 tháng không ai để ý — và autovacuum chạy 24/7 ở 80% CPU mà vẫn không đuổi kịp dead tuple."*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Giải thích được **cấu trúc heap page 8KB** của PostgreSQL: page header 24 byte, line pointers, free space, tuples, special space — và tại sao kích thước này lại là 8KB (liên quan đến OS page size và I/O pattern).
2. Truy vết **TOAST mechanism**: khi nào một attribute được TOAST (>2KB hoặc tuple >8KB), 4 chiến lược STORAGE (PLAIN/MAIN/EXTENDED/EXTERNAL), và cách TOAST table lưu chunk 2KB với (chunk_id, chunk_seq).
3. Đọc và diễn giải **visibility map**: 1 bit per page cho `all-visible` (bỏ qua heap fetch trong index-only scan) và `all-frozen` (chống wraparound), tại sao VACUUM là thứ duy nhất cập nhật nó.
4. Tháo lắp **VACUUM process**: scan page, remove dead tuple, compact, update FSM/VM, freeze old tuple (xmin → FrozenTransactionId = 2). Phân biệt VACUUM (online, mark reusable) và VACUUM FULL (offline, rewrite table, exclusive lock).
5. Tuning **autovacuum**: công thức trigger `n_dead_tup > threshold + scale_factor * n_live_tup` (mặc định 50 + 0.2*n_live_tup), per-table override qua `ALTER TABLE SET`, và tại sao default sai cho table 100M rows.
6. Đọc **pg_stat_user_tables**, **pg_class**, **pg_toast** để đo bloat ratio, TOAST overhead, wraparound risk (`age(datfrozenxid)`).
7. Thiết kế **fillfactor** cho UPDATE-heavy table (70-90%) để enable HOT update — liên hệ trực tiếp tới bài 64 (MVCC tuple chain).
8. Ở mức Staff: đánh giá trade-off giữa bloat, I/O, và CPU khi chọn autovacuum strategy cho multi-tenant SaaS có table churn cao.

**Completion criteria:** học viên dùng `pageinspect` chỉ ra được line pointer, tuple header, free space trên một heap page thật; tính được compression ratio của TOAST với 3 chiến lược STORAGE; vẽ được visibility map bit layout cho table 100 page; và đề xuất được autovacuum config cho table 50M rows với justification bằng số liệu (dead tuple %, I/O cost, wraparound distance).

**Prerequisites:** PostgreSQL fundamentals (CREATE TABLE, INDEX, VACUUM), MVCC basics (sẽ đào sâu ở bài 64), Linux filesystem concepts (page size, block device).

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: E-commerce platform — 50GB → 120GB trong 6 tháng

Một platform thương mại điện tử chạy **PostgreSQL 16** trên AWS RDS `r6g.2xlarge` (64GB RAM, 2TB EBS gp3). Bảng `orders` có 40M rows, trung bình 500KB/row (có cột `cart_snapshot JSONB` ~200KB). Đội dev report 4 triệu chứng:

**Symptom 1 — "Bảng phình ra":** `orders` table tăng từ 50GB lên 120GB trong 6 tháng dù chỉ INSERT thêm 5M rows. `pg_relation_size('orders')` = 120GB, nhưng `pg_total_relation_size` còn 40GB nữa cho TOAST. Không ai biết tại sao.

**Symptom 2 — "Query chậm 300%":** `SELECT * FROM orders WHERE created_at > ...` từng mất 200ms, giờ mất 800ms. EXPLAIN cho thấy `Heap Blocks: hit=450000` — đọc 450K page cho 50K row trả về. Sequential scan phải đọc qua hàng trăm ngàn dead tuple.

**Symptom 3 — "Autovacuum không đuổi kịp":** `pg_stat_user_tables` cho thấy `orders` có `n_dead_tup = 18M`, `n_live_tup = 40M` — **dead tuple chiếm 45%**. Autovacuum chạy liên tục, `autovacuum_count` tăng 10 lần/ngày, nhưng mỗi lần chỉ dọn được 200K dead tuple trước khi bị interrupt bởi write workload.

**Symptom 4 — "TOAST overhead":** Cột `cart_snapshot JSONB` trung bình 200KB, được TOAST với chiến lược EXTENDED (compress + external). Mỗi sequential scan phải đọc TOAST table + TOAST index, thêm 30% I/O. Có dev đề xuất chuyển sang EXTERNAL (không compress) để giảm CPU, nhưng không ai đo được trade-off.

**Symptom 5 — "Cảnh báo wraparound":** `age(datfrozenxid)` = 1.2 tỷ. Alert threshold là 1.5 tỷ. Nếu chạm 2 tỷ, database refuse mọi command.

### Năm câu hỏi mở bài

- **Q1:** Heap page structure liên quan thế nào đến bloat? Tại sao DELETE 90% rows không giảm kích thước table?
- **Q2:** Dead tuple tích lũy thế nào nếu không có VACUUM? Autovacuum mặc định (50 + 0.2*n_live_tup) có vấn đề gì với table 40M rows?
- **Q3:** TOAST ảnh hưởng thế nào đến sequential scan performance? Tại sao EXTENDED lại tốn I/O hơn PLAIN?
- **Q4:** Visibility map tối ưu index-only scan ra sao? Tại sao stale visibility map có thể cho kết quả sai sau crash?
- **Q5:** Autovacuum tuning sai gây ra những vấn đề gì? Per-table override cần thiết khi nào?

**Roadmap giải quyết:** Heap page layout (phần 4.1) → Tuple structure (4.2) → TOAST (4.3) → Visibility map (4.4) → Vacuum process (4.5) → Autovacuum (4.6) → Fillfactor & HOT (phần 5) → Labs (phần 10) → Case study Staff (phần 11).

**Nối bài trước (lesson 62 — Data Engineering Fundamentals):** bài trước nói về ETL, star schema, data lake — những khái niệm ở tầng *logical*. Bài này xuống tầng *physical*: cùng một bảng `orders` đó, khi nhìn vào disk, nó là tập hợp các heap page 8KB, mỗi page chứa tuple với header 23 byte, và những tuple >8KB bị xé ra thành chunk trong TOAST table. Data engineering cho biết *schema nên thiết kế thế nào*; storage internals cho biết *schema đó nằm trên disk ra sao*.

---

## PART 3 — Runnable Code First (Code chạy được trước lý thuyết)

Toàn bộ code chạy trên **PostgreSQL 16 (Docker) + Python 3.11 (psycopg2) + Java 17 (JDBC)**. Mỗi block đều self-contained.

### 3.1 Setup: Docker PostgreSQL 16 + bảng test_storage với 4 loại cột

```sql
-- docker run -d --name pg16-storage -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
-- docker exec -it pg16-storage psql -U postgres

-- Cài extension để inspect page
CREATE EXTENSION IF NOT EXISTS pageinspect;

-- Bảng với 4 loại cột: nhỏ inline, trung bình, lớn TOAST, JSONB
CREATE TABLE test_storage (
    id SERIAL PRIMARY KEY,
    small_text VARCHAR(100),           -- ~50 bytes, luôn inline
    medium_text TEXT,                   -- ~700 bytes, inline hoặc TOAST
    large_text TEXT,                    -- ~30KB, chắc chắn TOAST
    json_data JSONB                     -- ~5KB, TOAST với compression
);

-- Insert 1000 rows với kích thước khác nhau
INSERT INTO test_storage (small_text, medium_text, large_text, json_data)
SELECT
    'small_' || i,
    repeat('m', 700),                                              -- 700 bytes
    repeat('L', 30000),                                            -- 30KB → TOAST
    jsonb_build_object(
        'key', i,
        'payload', repeat('x', 5000),
        'nested', jsonb_build_object('a', i, 'b', repeat('y', 1000))
    )
FROM generate_series(1, 1000) AS i;

-- Kiểm tra kích thước
SELECT
    pg_size_pretty(pg_relation_size('test_storage')) AS heap_size,
    pg_size_pretty(pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'test_storage'))) AS toast_size,
    pg_size_pretty(pg_total_relation_size('test_storage')) AS total_size;
```

**Cách chạy:** paste vào psql. **Expected output:**

```
 heap_size | toast_size | total_size
-----------+------------+------------
 72 kB     | 33 MB      | 33 MB
```

**Giải thích:** Heap chỉ 72KB (1000 tuple ~70 bytes mỗi tuple vì chỉ chứa 18-byte TOAST pointer), nhưng TOAST table chiếm 33MB (1000 rows × 30KB = 30MB + overhead).

### 3.2 Experiment 1: Inspect heap page với pageinspect

```sql
-- Xem page header của page 0
SELECT
    lp,                          -- line pointer index
    lp_off,                      -- offset trong page
    lp_flags,                    -- flags (1=normal, 2=redirect, 3=dead, 4=unused)
    t_xmin,                      -- transaction ID tạo tuple
    t_xmax,                      -- transaction ID xóa tuple (0 = chưa xóa)
    t_ctid,                      -- ctid của tuple tiếp theo (nếu bị update)
    t_infomask,                  -- flags (hasnull, hasvarwidth, etc.)
    length(t_data) AS data_len   -- kích thước user data
FROM heap_page_items(get_raw_page('test_storage', 0))
LIMIT 5;
```

**Expected output (minh họa):**

```
 lp | lp_off | lp_flags | t_xmin | t_xmax | t_ctid | t_infomask | data_len
----+--------+----------+--------+--------+--------+------------+----------
  1 |   8152 |        1 |    750 |      0 | (0,1)  |      20002 |       68
  2 |   8080 |        1 |    750 |      0 | (0,2)  |      20002 |       68
  3 |   8008 |        1 |    750 |      0 | (0,3)  |      20002 |       68
  4 |   7936 |        1 |    750 |      0 | (0,4)  |      20002 |       68
  5 |   7864 |        1 |    750 |      0 | (0,5)  |      20002 |       68
```

**Giải thích:**
- `lp_off` giảm dần (8152, 8080, ...) vì tuple grow upward từ cuối page.
- `t_xmin = 750` là XID của INSERT transaction.
- `t_xmax = 0` nghĩa là tuple chưa bị xóa/update.
- `data_len = 68` byte — rất nhỏ vì `large_text` và `json_data` đã được TOAST, chỉ còn 18-byte pointer trong heap tuple.

### 3.3 Experiment 2: TOAST analysis — compression ratio và chunk layout

```sql
-- Tìm TOAST table của test_storage
SELECT relname, reltoastrelid::regclass AS toast_table
FROM pg_class
WHERE relname = 'test_storage';

-- Xem kích thước TOAST table và index
SELECT
    pg_size_pretty(pg_relation_size('pg_toast.pg_toast_' || (SELECT oid FROM pg_class WHERE relname = 'test_storage'))) AS toast_heap,
    pg_size_pretty(pg_relation_size('pg_toast.pg_toast_' || (SELECT oid FROM pg_class WHERE relname = 'test_storage') || '_index')) AS toast_index;

-- Đếm số chunk trong TOAST table
SELECT count(*) AS total_chunks
FROM pg_toast.pg_toast_16384;  -- thay 16384 bằng OID thật

-- Compression ratio: kích thước gốc vs kích thước TOAST
SELECT
    id,
    length(large_text) AS original_size,
    pg_column_size(large_text) AS stored_size,
    round(100.0 * pg_column_size(large_text) / length(large_text), 2) AS compression_pct
FROM test_storage
WHERE id = 1;
```

**Expected output (minh họa):**

```
 id | original_size | stored_size | compression_pct
----+---------------+-------------+-----------------
  1 |         30000 |        18   |            0.06
```

**Giải thích:** `pg_column_size(large_text)` trả về 18 byte — đây là kích thước của TOAST pointer trong heap tuple, không phải kích thước thật trong TOAST table. TOAST table lưu ~30KB/row nhưng với compression (pglz mặc định), `repeat('L', 30000)` compress xuống còn ~300 bytes.

### 3.4 Experiment 3: Visibility map và index-only scan

```sql
-- Tạo index để test index-only scan
CREATE INDEX idx_test_id ON test_storage(id);

-- Kiểm tra visibility map
SELECT
    blkno,
    all_visible,        -- 1 nếu mọi tuple trong page đều visible
    all_frozen          -- 1 nếu mọi tuple đều frozen (chống wraparound)
FROM pg_visibility_map('test_storage')
LIMIT 10;

-- So sánh EXPLAIN: index-only scan (nếu VM all-visible) vs regular index scan
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM test_storage WHERE id BETWEEN 1 AND 100;

-- Invalidate visibility map bằng UPDATE
UPDATE test_storage SET small_text = 'updated' WHERE id = 1;

-- Kiểm tra lại VM — page 0 giờ không còn all-visible
SELECT blkno, all_visible FROM pg_visibility_map('test_storage') WHERE blkno = 0;

-- Chạy lại query — giờ phải fetch heap
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM test_storage WHERE id BETWEEN 1 AND 100;

-- VACUUM để restore VM
VACUUM test_storage;
SELECT blkno, all_visible FROM pg_visibility_map('test_storage') WHERE blkno = 0;
```

**Expected output (trước UPDATE):**

```
                                                      QUERY PLAN
-----------------------------------------------------------------------------------------------------------------------
 Index Only Scan using idx_test_id on test_storage  (cost=0.28..8.30 rows=100 width=4) (actual time=0.020..0.150 rows=100 loops=1)
   Index Cond: ((id >= 1) AND (id <= 100))
   Heap Fetches: 0                                    ← không cần đọc heap vì VM all-visible
   Buffers: shared hit=3
 Planning Time: 0.200 ms
 Execution Time: 0.200 ms
```

**Expected output (sau UPDATE, trước VACUUM):**

```
                                                      QUERY PLAN
-----------------------------------------------------------------------------------------------------------------------
 Index Only Scan using idx_test_id on test_storage  (cost=0.28..8.30 rows=100 width=4) (actual time=0.020..0.250 rows=100 loops=1)
   Index Cond: ((id >= 1) AND (id <= 100))
   Heap Fetches: 1                                    ← phải đọc heap để check visibility
   Buffers: shared hit=4
 Planning Time: 0.200 ms
 Execution Time: 0.300 ms
```

### 3.5 Experiment 4: Vacuum impact — n_dead_tup before/after

```sql
-- Tạo dead tuple bằng DELETE
DELETE FROM test_storage WHERE id % 2 = 0;  -- xóa 500 rows

-- Kiểm tra dead tuple
SELECT
    relname,
    n_live_tup,
    n_dead_tup,
    round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 2) AS dead_pct,
    pg_size_pretty(pg_relation_size('test_storage')) AS heap_size,
    last_autovacuum
FROM pg_stat_user_tables
WHERE relname = 'test_storage';

-- VACUUM VERBOSE để xem chi tiết
VACUUM VERBOSE test_storage;

-- Kiểm tra lại
SELECT
    relname,
    n_live_tup,
    n_dead_tup,
    pg_size_pretty(pg_relation_size('test_storage')) AS heap_size
FROM pg_stat_user_tables
WHERE relname = 'test_storage';
```

**Expected output (trước VACUUM):**

```
 relname      | n_live_tup | n_dead_tup | dead_pct | heap_size | last_autovacuum
--------------+------------+------------+----------+-----------+-----------------
 test_storage |       1000 |        500 |    33.33 | 72 kB     |
```

**Expected output (VACUUM VERBOSE):**

```
INFO:  vacuuming "public.test_storage"
INFO:  table "test_storage": found 500 removable, 1000 nonremovable row versions in 10 pages
DETAIL:  0 dead row versions cannot be removed yet, oldest xmin: 755
         There were 0 unused item pointers.
         Skipped 0 pages due to buffer pins, 0 frozen pages.
         0 pages are entirely empty.
         CPU: user: 0.00 s, system: 0.00 s.
```

**Expected output (sau VACUUM):**

```
 relname      | n_live_tup | n_dead_tup | heap_size
--------------+------------+------------+-----------
 test_storage |        500 |          0 | 72 kB
```

**Giải thích:** VACUUM dọn 500 dead tuple, nhưng `heap_size` vẫn 72KB — vì VACUUM chỉ mark space là reusable, không shrink table. Muốn shrink, cần VACUUM FULL (rewrite table, exclusive lock).

### 3.6 Python analysis: Bloat metrics và TOAST overhead

```python
# analyze_storage.py — pip install psycopg2-binary pandas
import psycopg2
import pandas as pd

conn = psycopg2.connect(
    host='localhost', port=5432,
    dbname='postgres', user='postgres', password='postgres'
)

# Query 1: Bloat metrics cho mọi user table
query_bloat = """
SELECT
    relname,
    n_live_tup,
    n_dead_tup,
    round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 2) AS dead_pct,
    pg_size_pretty(pg_relation_size(relid)) AS heap_size,
    pg_size_pretty(pg_total_relation_size(relid)) AS total_size,
    last_autovacuum,
    last_vacuum
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC;
"""

df_bloat = pd.read_sql(query_bloat, conn)
print("=== Bloat Metrics ===")
print(df_bloat.to_string(index=False))

# Query 2: TOAST overhead cho mọi table có TOAST
query_toast = """
SELECT
    c.relname AS table_name,
    pg_size_pretty(pg_relation_size(c.oid)) AS heap_size,
    pg_size_pretty(pg_relation_size(c.reltoastrelid)) AS toast_heap_size,
    pg_size_pretty(pg_relation_size(t.indexrelid)) AS toast_index_size,
    round(100.0 * pg_relation_size(c.reltoastrelid) /
          nullif(pg_relation_size(c.oid) + pg_relation_size(c.reltoastrelid), 0), 2) AS toast_pct
FROM pg_class c
LEFT JOIN pg_index t ON t.indrelid = c.reltoastrelid
WHERE c.relkind = 'r'
  AND c.reltoastrelid != 0
  AND pg_relation_size(c.reltoastrelid) > 0
ORDER BY pg_relation_size(c.reltoastrelid) DESC;
"""

df_toast = pd.read_sql(query_toast, conn)
print("\n=== TOAST Overhead ===")
print(df_toast.to_string(index=False))

# Query 3: Wraparound risk
query_wrap = """
SELECT
    datname,
    age(datfrozenxid) AS frozen_age,
    current_setting('autovacuum_freeze_max_age')::bigint AS freeze_max_age,
    round(100.0 * age(datfrozenxid) / current_setting('autovacuum_freeze_max_age')::bigint, 2) AS pct_to_wraparound,
    CASE
        WHEN age(datfrozenxid) > 1500000000 THEN 'EMERGENCY'
        WHEN age(datfrozenxid) > 1000000000 THEN 'WARNING'
        ELSE 'OK'
    END AS status
FROM pg_database;
"""

df_wrap = pd.read_sql(query_wrap, conn)
print("\n=== Wraparound Risk ===")
print(df_wrap.to_string(index=False))

conn.close()
```

**Cách chạy:** `python analyze_storage.py` (server đã chạy, `test_storage` đã tạo).

**Expected output (minh họa):**

```
=== Bloat Metrics ===
     relname  n_live_tup  n_dead_tup  dead_pct heap_size total_size last_autovacuum last_vacuum
test_storage       1000         500     33.33    72 kB     33 MB

=== TOAST Overhead ===
     table_name heap_size toast_heap_size toast_index_size  toast_pct
test_storage    72 kB     33 MB           1.2 MB               99.80

=== Wraparound Risk ===
  datname  frozen_age  freeze_max_age  pct_to_wraparound status
 postgres      750        200000000              0.00     OK
```

### 3.7 Java JDBC: Fillfactor experiment

```java
// FillfactorExperiment.java — Java 17+
// Compile: javac -cp postgresql-42.7.0.jar FillfactorExperiment.java
// Run: java -cp .:postgresql-42.7.0.jar FillfactorExperiment

import java.sql.*;

public class FillfactorExperiment {
    public static void main(String[] args) throws Exception {
        String url = "jdbc:postgresql://localhost:5432/postgres";
        try (Connection conn = DriverManager.getConnection(url, "postgres", "postgres")) {
            // Tạo 2 table giống hệt, chỉ khác fillfactor
            conn.createStatement().execute("DROP TABLE IF EXISTS ff_100, ff_70");
            conn.createStatement().execute(
                "CREATE TABLE ff_100 (id INT, val TEXT) WITH (fillfactor = 100)"
            );
            conn.createStatement().execute(
                "CREATE TABLE ff_70 (id INT, val TEXT) WITH (fillfactor = 70)"
            );

            // Insert 10000 rows
            String insert = "INSERT INTO %s SELECT i, repeat('x', 100) FROM generate_series(1, 10000) i";
            conn.createStatement().execute(String.format(insert, "ff_100"));
            conn.createStatement().execute(String.format(insert, "ff_70"));

            // UPDATE cùng pattern — ff_70 sẽ có HOT update nhiều hơn
            String update = "UPDATE %s SET val = repeat('y', 100) WHERE id <= 5000";
            long t1 = System.currentTimeMillis();
            conn.createStatement().executeUpdate(String.format(update, "ff_100"));
            long t2 = System.currentTimeMillis();
            conn.createStatement().executeUpdate(String.format(update, "ff_70"));
            long t3 = System.currentTimeMillis();

            System.out.println("ff_100 UPDATE time: " + (t2 - t1) + " ms");
            System.out.println("ff_70  UPDATE time: " + (t3 - t2) + " ms");

            // Kiểm tra HOT update ratio
            ResultSet rs = conn.createStatement().executeQuery("""
                SELECT relname, n_tup_upd, n_tup_hot_upd,
                       round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 2) AS hot_pct
                FROM pg_stat_user_tables
                WHERE relname IN ('ff_100', 'ff_70')
                """);
            while (rs.next()) {
                System.out.printf("%s: upd=%d, hot=%d, hot%%=%.2f%n",
                    rs.getString(1), rs.getLong(2), rs.getLong(3), rs.getDouble(4));
            }
        }
    }
}
```

**Cách chạy:**

```bash
# Tải PostgreSQL JDBC driver
curl -LO https://jdbc.postgresql.org/download/postgresql-42.7.0.jar
javac -cp postgresql-42.7.0.jar FillfactorExperiment.java
java -cp .:postgresql-42.7.0.jar FillfactorExperiment
```

**Expected output (minh họa):**

```
ff_100 UPDATE time: 120 ms
ff_70  UPDATE time: 85 ms
ff_100: upd=5000, hot=0, hot%=0.00
ff_70:  upd=5000, hot=4200, hot%=84.00
```

**Giải thích:** `ff_70` với fillfactor 70% có 84% HOT update (tuple mới fit trong cùng page, không cần update index). `ff_100` không có HOT update vì page đầy, tuple mới phải sang page khác → index update tốn kém.

---

## PART 4 — First Principles (Nguyên lý gốc)

### 4.1 Heap Page Structure (8KB)

PostgreSQL lưu mọi table dưới dạng **heap** — tập hợp các page 8KB (8192 byte). Kích thước 8KB không phải ngẫu nhiên:

- **OS page size:** Linux mặc định 4KB, nhưng nhiều filesystem (ext4, xfs) dùng 4KB block. PG chọn 8KB để giảm số lần syscall khi đọc nhiều row cùng lúc.
- **I/O pattern:** Sequential scan đọc page liên tục. 8KB = 2 × OS page, đủ lớn để amortize I/O overhead, đủ nhỏ để không waste memory khi chỉ cần vài row.
- **Buffer pool:** Shared buffer pool (default 128MB) chứa các page 8KB. 8KB × 16384 page = 128MB — con số đẹp.

**Cấu trúc 1 heap page:**

```
+-------------------------------------------+
| Page Header (24 bytes)                    |
| - pd_lsn (8 bytes): LSN của WAL record    |
| - pd_checksum (2 bytes): page checksum    |
| - pd_flags (2 bytes): flags (has free space, all-visible, ...) |
| - pd_lower (2 bytes): offset đến cuối line pointer array |
| - pd_upper (2 bytes): offset đến đầu free space |
| - pd_special (2 bytes): offset đến special space |
| - pd_pagesize_version (2 bytes): 8192 + version |
| - pd_prune_xid (2 bytes): oldest unpruned XID |
+-------------------------------------------+
| Line Pointer Array (4 bytes each)         |
| - Growing downward from pd_lower          |
| - Each points to a tuple (ItemIdData)     |
+-------------------------------------------+
| Free Space                                |
| - Between pd_upper and pd_lower           |
+-------------------------------------------+
| Tuples (variable size)                    |
| - Growing upward from end of page         |
| - Each tuple: 23-byte header + null bitmap + data |
+-------------------------------------------+
| Special Space (index pages only)          |
| - For heap pages: 0 bytes (pd_special = 8192) |
+-------------------------------------------+
```

**Điểm chính:**
- **Line pointers** grow downward (từ offset 24 trở đi).
- **Tuples** grow upward (từ cuối page trở lên).
- **Free space** ở giữa — khi insert, PG tìm page có đủ free space (dùng Free Space Map).
- **UPDATE** không overwrite tuple cũ — tạo tuple mới, set `t_xmax` của tuple cũ = XID hiện tại (chi tiết ở bài 64).

### 4.2 Tuple Structure

Mỗi tuple trong heap page có cấu trúc:

```
+-------------------------------------------+
| HeapTupleHeaderData (23 bytes)            |
| - t_xmin (4 bytes): XID của INSERT        |
| - t_xmax (4 bytes): XID của DELETE/UPDATE (0 nếu chưa xóa) |
| - t_cid (4 bytes): command ID trong transaction |
| - t_ctid (6 bytes): ctid của tuple này (hoặc tuple mới nếu bị update) |
| - t_infomask (2 bytes): flags (HASNULL, HASVARWIDTH, XMAX_COMMITTED, ...) |
| - t_infomask2 (2 bytes): number of attributes + flags |
| - t_hoff (1 byte): offset đến user data (23 + null bitmap) |
+-------------------------------------------+
| Null Bitmap (variable)                    |
| - 1 bit per column (1 = not null)         |
| - Only present if HASNULL flag set        |
+-------------------------------------------+
| User Data                                 |
| - Fixed-length columns first              |
| - Variable-length columns (varlena) next  |
| - TOAST pointer (18 bytes) if TOASTed     |
+-------------------------------------------+
```

**Điểm chính:**
- **23-byte header** là overhead cố định cho mỗi tuple — với table có nhiều row nhỏ, overhead này đáng kể.
- **t_xmin, t_xmax** là foundation của MVCC (chi tiết ở bài 64).
- **TOAST pointer** 18 byte: nếu attribute >2KB hoặc tuple >8KB, PG thay attribute bằng pointer tới TOAST table.

### 4.3 TOAST (The Oversized Attribute Storage Technique)

**Khi nào TOAST trigger:**
- Attribute value > **2KB** (TOAST_TUPLE_THRESHOLD = 2040 bytes).
- Hoặc tuple > **8KB** (TOAST_TUPLE_TARGET = 8192 bytes, tức 1 page).

**4 chiến lược STORAGE:**

| Strategy | Compression | External | Khi nào dùng |
|---|---|---|---|
| **PLAIN** | Không | Không | Fixed-length, small (VARCHAR(100), INT). Luôn inline. |
| **MAIN** | Có | Nếu cần | Default cho compressible data. Cố gắng compress + inline; nếu vẫn >2KB thì external. |
| **EXTENDED** | Có | Luôn | Default cho TEXT, JSONB. Compress trước, nếu vẫn >2KB thì external. Tối ưu space. |
| **EXTERNAL** | Không | Luôn | Không compress, external ngay. Tối ưu speed (không tốn CPU compress/decompress). |

**TOAST table structure:**

```sql
-- TOAST table có cấu trúc:
-- chunk_id (4 bytes): OID của tuple gốc
-- chunk_seq (4 bytes): sequence number của chunk (0, 1, 2, ...)
-- chunk_data (2KB): data của chunk

-- TOAST index: (chunk_id, chunk_seq) → nhanh chóng tìm mọi chunk của 1 tuple
```

**TOAST pointer trong heap tuple:**

```
+-------------------------------------------+
| TOAST Pointer (18 bytes)                  |
| - va_rawsize (4 bytes): kích thước gốc    |
| - va_valueid (4 bytes): OID trong TOAST table |
| - va_toastrelid (4 bytes): OID của TOAST relation |
| - va_flags (4 bytes): flags (compressed, external) |
| - va_chunk_ids (2 bytes): ...             |
+-------------------------------------------+
```

**Đọc TOASTed value:**
1. Query đọc heap tuple, thấy TOAST pointer.
2. Dùng `va_valueid` tìm trong TOAST index → lấy mọi chunk theo `chunk_seq`.
3. Nếu `compressed` flag set, decompress từng chunk.
4. Concatenate chunks → trả về value gốc.

**Chi phí TOAST:**
- **Extra I/O:** đọc TOAST table + TOAST index (2-3 extra page read per TOASTed value).
- **CPU:** decompress pglz/lz4 (lz4 nhanh hơn pglz 3-5x, nhưng ratio kém hơn 10-20%).
- **Space:** TOAST table + TOAST index overhead (~10-20% của TOAST data).

### 4.4 Visibility Map

**Visibility map (VM)** là bitmap, **1 bit per page**, track 2 trạng thái:

- **all-visible bit:** mọi tuple trong page đều visible cho mọi transaction hiện tại (không có dead tuple, không có uncommitted tuple). Dùng để **skip heap fetch trong index-only scan**.
- **all-frozen bit:** mọi tuple trong page đều frozen (xmin = FrozenTransactionId = 2). Dùng để **skip anti-wraparound vacuum** cho page đó.

**VM layout:**

```
+-------------------------------------------+
| Visibility Map (1 file per table)         |
| - File: pg_visibility_map/<oid>_vm        |
| - Each bit represents 1 heap page         |
| - 2 bits per page: all-visible, all-frozen |
| - Size: ceil(n_pages / 4) bytes           |
+-------------------------------------------+
```

**Khi nào VM update:**
- **VACUUM** set `all-visible` khi scan page và thấy mọi tuple đều live (xmax = 0 hoặc xmax đã abort).
- **VACUUM** set `all-frozen` khi mọi tuple đều frozen (xmin = 2).
- **INSERT/UPDATE/DELETE** clear `all-visible` bit của page đó (vì giờ có tuple mới hoặc dead tuple).

**Index-only scan optimization:**

```
Query: SELECT id FROM test_storage WHERE id BETWEEN 1 AND 100

Without VM (or VM not all-visible):
1. Read index → find 100 index entries
2. For each entry, read heap page to check visibility (t_xmin, t_xmax)
3. Return visible tuples
→ 100 heap fetches

With VM (all-visible bit set):
1. Read index → find 100 index entries
2. Check VM bit for each page → all-visible = 1
3. Skip heap fetch, return tuples directly from index
→ 0 heap fetches

Speedup: 10-100x tùy workload
```

**Stale VM risk:**
- Nếu database crash sau khi UPDATE nhưng trước khi VM update, VM có thể nói "all-visible" nhưng thực tế có dead tuple.
- **Fix:** VACUUM rebuild VM từ đầu. PG 16 có `pg_visibility` extension để check consistency.

### 4.5 Vacuum Process

**VACUUM làm 5 việc:**

1. **Scan pages:** đọc mọi page trong heap, check từng tuple.
2. **Remove dead tuples:** tuple có `t_xmax` đã commit và không còn transaction nào cần thấy → mark line pointer as "dead".
3. **Compact pages:** dời tuple live lại gần nhau, tạo free space liên tục.
4. **Update FSM (Free Space Map):** binary tree track free space per page range. INSERT dùng FSM tìm page có đủ space.
5. **Update VM (Visibility Map):** set `all-visible` bit nếu page chỉ còn live tuple.
6. **Freeze old tuples:** thay `t_xmin` của tuple cũ bằng `FrozenTransactionId = 2` để chống wraparound (chi tiết ở bài 64).

**VACUUM vs VACUUM FULL:**

| | VACUUM | VACUUM FULL |
|---|---|---|
| Lock | ShareUpdateExclusive (không block read/write) | AccessExclusive (block mọi thứ) |
| Operation | Mark dead tuple as reusable, compact in-place | Rewrite toàn bộ table vào file mới |
| Space reclaim | Không shrink file (space reusable cho future INSERT) | Shrink file về kích thước thật |
| Speed | Nhanh (chỉ scan + mark) | Chậm (rewrite toàn bộ) |
| When to use | Regular maintenance | Sau bulk DELETE, khi cần reclaim disk space ngay |

### 4.6 Autovacuum

**Autovacuum trigger formula:**

```
Trigger khi: n_dead_tup > threshold + scale_factor * n_live_tup

Default:
- threshold = 50 (autovacuum_vacuum_threshold)
- scale_factor = 0.2 (autovacuum_vacuum_scale_factor)

Ví dụ:
- Table 1000 rows: trigger khi n_dead_tup > 50 + 0.2*1000 = 250
- Table 100M rows: trigger khi n_dead_tup > 50 + 0.2*100M = 20M
```

**Vấn đề với default:**
- Table lớn (100M rows): autovacuum chỉ chạy khi 20M row dead — quá muộn, table bloat 20% trước khi vacuum chạy.
- Table nhỏ, churn cao (1000 rows, UPDATE 100 lần/giây): autovacuum chạy liên tục, tốn CPU.

**Per-table override:**

```sql
-- Table lớn, churn thấp
ALTER TABLE large_table SET (
    autovacuum_vacuum_scale_factor = 0.01,  -- vacuum khi 1% dead
    autovacuum_vacuum_threshold = 1000
);

-- Table nhỏ, churn cao
ALTER TABLE hot_table SET (
    autovacuum_vacuum_scale_factor = 0.05,
    autovacuum_vacuum_threshold = 100,
    autovacuum_vacuum_cost_delay = 0  -- không delay, vacuum nhanh hơn
);
```

**Autovacuum cost-based throttling:**

```
autovacuum_vacuum_cost_delay = 2ms  (default)
autovacuum_vacuum_cost_limit = 200  (default)

Meaning: vacuum làm 200 unit of work, rồi sleep 2ms → không chiếm hết I/O

Tăng limit hoặc giảm delay → vacuum nhanh hơn, nhưng cạnh tranh I/O với query
```

---

## PART 5 — Deep Technical Exploration

### 5.1 Page Layout Optimization: Fillfactor và HOT Update

**Fillfactor** = percentage of page filled khi INSERT. Default 100% (fill hết page).

**HOT (Heap-Only Tuple) update:**

```
Condition:
1. UPDATE không thay đổi indexed column
2. Tuple mới fit trong cùng page với tuple cũ (cần free space)

Result:
- Tuple mới chèn vào cùng page
- Index không cần update (vẫn trỏ tới ctid cũ)
- Tuple cũ set xmax = current XID, t_ctid trỏ tới tuple mới
- Chain: old_tuple (xmax=X, ctid→new) → new_tuple (xmin=X, xmax=0)

Monitor:
SELECT n_tup_upd, n_tup_hot_upd,
       round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 2) AS hot_pct
FROM pg_stat_user_tables
WHERE relname = 'your_table';

Target: hot_pct > 80% cho UPDATE-heavy workload
```

**Fillfactor recommendation:**

| Workload | Fillfactor | Lý do |
|---|---|---|
| Read-only (analytics) | 100% | Maximize density, không cần free space |
| Mixed read/write | 90% | Balance giữa density và HOT |
| UPDATE-heavy (OLTP) | 70-80% | Enable HOT update, giảm index maintenance |
| INSERT-only (log) | 100% | Không UPDATE, không cần free space |

### 5.2 TOAST Performance Deep Dive

**Compression algorithm:**

| Algorithm | Speed | Ratio | When to use |
|---|---|---|---|
| **pglz** (default) | Chậm | Tốt (2-3x) | Default, balance |
| **lz4** (PG 14+) | Nhanh (3-5x pglz) | Kém hơn 10-20% | High-throughput, CPU-bound |

**Switch to lz4:**

```sql
-- Server-level
ALTER SYSTEM SET default_toast_compression = 'lz4';
SELECT pg_reload_conf();

-- Per-column
ALTER TABLE test_storage ALTER COLUMN large_text SET COMPRESSION lz4;
```

**TOAST optimization strategies:**

1. **Avoid TOAST cho small data:** dùng VARCHAR(100) thay vì TEXT nếu biết chắc <100 bytes.
2. **Normalize large TEXT:** chuyển cột >1KB sang table riêng, chỉ giữ foreign key.
3. **EXTERNAL cho read-heavy:** nếu column lớn, đọc nhiều, ít UPDATE → dùng EXTERNAL để tránh decompress CPU.
4. **S3 cho archive:** nếu column lớn, đọc hiếm → chuyển sang S3, chỉ giữ metadata trong PG.

### 5.3 Transaction ID Wraparound Prevention

**XID (Transaction ID)** là 32-bit unsigned integer. Giới hạn: 2^32 = ~4.29 billion. Nhưng PG dùng **signed comparison** cho XID, nên giới hạn thực là 2^31 = ~2.14 billion.

**Wraparound problem:**

```
XID sequence: 0, 1, 2, ..., 2.1B, ..., 4.29B, 0, 1, 2, ...

Problem: nếu tuple có xmin = 4.2B (gần wrap), và current XID = 100 (sau wrap),
PG so sánh: 4.2B > 100 → tuple "chưa commit" → data corruption

Solution: VACUUM FREEZE thay xmin của tuple cũ bằng FrozenTransactionId = 2
→ tuple "luôn luôn đã commit" → không bị ảnh hưởng bởi wraparound
```

**Thresholds:**

```
autovacuum_freeze_max_age = 200M  (default)
→ Khi age(datfrozenxid) > 200M, autovacuum chạy anti-wraparound vacuum

vacuum_freeze_min_age = 50M  (default)
→ Tuple phải "già" 50M XID trước khi được freeze (tránh freeze tuple vẫn còn được đọc)

Emergency: age(datfrozenxid) > 2B
→ Database refuse mọi command để tránh corruption
→ Phải chạy VACUUM FREEZE thủ công (có thể mất hàng giờ)
```

**Monitoring:**

```sql
SELECT datname,
       age(datfrozenxid) AS frozen_age,
       current_setting('autovacuum_freeze_max_age')::bigint AS max_age,
       round(100.0 * age(datfrozenxid) / current_setting('autovacuum_freeze_max_age')::bigint, 2) AS pct
FROM pg_database;

-- Alert khi pct > 75%
```

### 5.4 Free Space Map (FSM)

**FSM** là binary tree track free space per page range.

```
Structure:
- Leaf node: free space của 1 page
- Internal node: max free space của children
- Root: max free space của toàn table

Size: ceil(n_pages / 2) bytes (nhỏ hơn VM nhiều)

Update: VACUUM rebuild FSM từ đầu
Use: INSERT dùng FSM tìm page có đủ free space (binary search từ root)
```

**FSM và fillfactor interaction:**

```
Fillfactor = 70% → mỗi page giữ 30% free space
FSM track free space này
INSERT tìm page có free space > tuple size
Nếu không tìm thấy → allocate new page

Monitor FSM:
SELECT pg_size_pretty(pg_relation_size((SELECT relfsmid FROM pg_class WHERE relname = 'your_table')))
```

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 Heap Page Structure

```mermaid
flowchart TB
    subgraph Page["Heap Page (8192 bytes)"]
        direction TB
        Header["Page Header (24 bytes)<br/>pd_lsn, pd_checksum, pd_lower, pd_upper"]
        LP["Line Pointer Array<br/>4 bytes each, growing ↓<br/>lp_off → tuple offset"]
        Free["Free Space<br/>pd_lower → pd_upper"]
        Tuples["Tuples<br/>growing ↑<br/>23-byte header + null bitmap + data"]
        Special["Special Space<br/>(heap: 0 bytes, index: page metadata)"]
    end

    Header --> LP
    LP --> Free
    Free --> Tuples
    Tuples --> Special

    style Header fill:#e1f5ff
    style LP fill:#fff4e1
    style Free fill:#f0f0f0
    style Tuples fill:#e1ffe1
    style Special fill:#ffe1e1
```

**Giải thích:** Line pointers và tuples grow về phía nhau. Free space ở giữa. Khi insert, PG thêm line pointer (tăng pd_lower) và thêm tuple (giảm pd_upper). Khi free space hết, page đầy.

### 6.2 TOAST Mechanism Flow

```mermaid
flowchart TD
    A[INSERT/UPDATE với attribute value] --> B{Value > 2KB<br/>hoặc tuple > 8KB?}
    B -->|No| C[INLINE: lưu trực tiếp trong heap tuple]
    B -->|Yes| D{Storage strategy?}
    D -->|PLAIN| C
    D -->|MAIN| E{Compress với pglz/lz4}
    D -->|EXTENDED| E
    D -->|EXTERNAL| F[Không compress]
    E --> G{Compressed size > 2KB?}
    F --> H[Chuyển ra TOAST table]
    G -->|No| C
    G -->|Yes| H
    H --> I[Chia thành chunk 2KB]
    I --> J[Insert vào TOAST table<br/>chunk_id, chunk_seq, chunk_data]
    J --> K[Thay attribute bằng TOAST pointer 18 byte<br/>trong heap tuple]

    style A fill:#e1f5ff
    style C fill:#e1ffe1
    style H fill:#ffe1e1
    style K fill:#fff4e1
```

**Giải thích:** TOAST trigger khi value >2KB. MAIN/EXTENDED compress trước; nếu vẫn >2KB thì external. EXTERNAL không compress, external ngay. TOAST table lưu chunk 2KB với (chunk_id, chunk_seq). Heap tuple chỉ giữ 18-byte pointer.

### 6.3 Vacuum Process Flow

```mermaid
flowchart LR
    subgraph Before["Before VACUUM"]
        P1["Page 0<br/>Live + Dead tuples"]
        P2["Page 1<br/>Live + Dead tuples"]
        P3["Page 2<br/>All live"]
    end

    VACUUM["VACUUM operations:<br/>1. Scan pages<br/>2. Remove dead tuples<br/>3. Compact pages<br/>4. Update FSM<br/>5. Update VM<br/>6. Freeze old tuples"]

    subgraph After["After VACUUM"]
        Q1["Page 0<br/>Live tuples + free space<br/>VM: all-visible=1"]
        Q2["Page 1<br/>Live tuples + free space<br/>VM: all-visible=1"]
        Q3["Page 2<br/>All live<br/>VM: all-visible=1, all-frozen=1"]
    end

    Before --> VACUUM --> After

    style Before fill:#ffe1e1
    style VACUUM fill:#fff4e1
    style After fill:#e1ffe1
```

**Giải thích:** VACUUM scan mọi page, remove dead tuple, compact live tuple lại gần nhau, update FSM (track free space), update VM (set all-visible), freeze tuple cũ (xmin → 2). Kết quả: page có free space reusable cho future INSERT, VM cho phép index-only scan.

### 6.4 Index-Only Scan với Visibility Map

```mermaid
flowchart TD
    Q["Query: SELECT id FROM t WHERE id BETWEEN 1 AND 100"] --> IDX["Read index<br/>Find 100 index entries"]
    IDX --> VM{Check VM bit<br/>for each page}
    VM -->|all-visible=1| SKIP["Skip heap fetch<br/>Return tuple from index"]
    VM -->|all-visible=0| FETCH["Fetch heap page<br/>Check t_xmin, t_xmax<br/>Return if visible"]

    SKIP --> RESULT["Result: 100 rows<br/>Heap Fetches: 0<br/>Buffers: 3"]
    FETCH --> RESULT2["Result: 100 rows<br/>Heap Fetches: 100<br/>Buffers: 103"]

    style Q fill:#e1f5ff
    style SKIP fill:#e1ffe1
    style FETCH fill:#ffe1e1
    style RESULT fill:#e1ffe1
    style RESULT2 fill:#ffe1e1
```

**Giải thích:** Nếu VM bit = 1 (all-visible), index-only scan không cần đọc heap → 10-100x nhanh hơn. Nếu VM bit = 0, phải fetch heap để check visibility → chậm hơn. VACUUM set VM bit khi mọi tuple trong page đều live.

### 6.5 HOT Update Chain

```mermaid
sequenceDiagram
    participant T0 as Tuple v0 (ctid 0,1)
    participant T1 as Tuple v1 (ctid 0,2)
    participant T2 as Tuple v2 (ctid 0,3)
    participant IDX as Index
    participant VAC as VACUUM

    Note over T0: INSERT (xmin=100, xmax=0)
    IDX->>T0: Index points to ctid (0,1)

    Note over T0: UPDATE v1 (xmin=105, xmax=0)
    T0->>T0: xmax=105, ctid→(0,2)
    Note over T1: v1 created (xmin=105, xmax=0)
    Note over IDX: Index still points to (0,1) — HOT update

    Note over T1: UPDATE v2 (xmin=110, xmax=0)
    T1->>T1: xmax=110, ctid→(0,3)
    Note over T2: v2 created (xmin=110, xmax=0)
    Note over IDX: Index still points to (0,1) — HOT update

    VAC->>T0: Remove (xmax=105 committed, no one needs it)
    VAC->>T1: Remove (xmax=110 committed, no one needs it)
    Note over T2: Only v2 remains
    Note over IDX: Index updated to point to (0,3)
```

**Giải thích:** HOT update xảy ra khi UPDATE không đổi indexed column và tuple mới fit trong cùng page. Index không cần update — vẫn trỏ tới tuple gốc. Tuple cũ tạo chain qua t_ctid. VACUUM dọn tuple cũ khi không còn ai cần, và update index trỏ tới tuple mới nhất.

---

## PART 7 — Real-World Engineering

### 7.1 GitHub: Fillfactor 70% cho high-UPDATE table

**Scenario:** Bảng `issues` có 50M rows, trung bình 10 UPDATE/row/ngày (status change, assignee change, comment count update).

**Problem:** Fillfactor 100% → mỗi UPDATE tạo tuple mới trong page khác → index update tốn kém → table bloat 60% sau 3 tháng.

**Solution:**

```sql
ALTER TABLE issues SET (fillfactor = 70);
-- Phải REINDEX để apply cho existing data
REINDEX TABLE issues;
```

**Result:**
- HOT update ratio: 0% → 85%
- Index maintenance I/O: giảm 70%
- Table bloat: 60% → 15%
- UPDATE latency P99: 12ms → 7ms (40% faster)

**Lesson:** Fillfactor < 100% là bắt buộc cho UPDATE-heavy table. 70% là sweet spot cho most OLTP workload.

### 7.2 Instagram: TOAST optimization cho large JSONB

**Scenario:** Bảng `posts` có cột `metadata JSONB` trung bình 50KB, đọc nhiều trong sequential scan (analytics query).

**Problem:** TOAST EXTENDED (compress + external) → mỗi sequential scan phải đọc TOAST table + decompress → 3x chậm hơn mong đợi.

**Solution:**

```sql
-- Chuyển metadata sang table riêng
CREATE TABLE post_metadata (
    post_id BIGINT PRIMARY KEY REFERENCES posts(id),
    metadata JSONB
);

-- Insert data
INSERT INTO post_metadata SELECT id, metadata FROM posts;
ALTER TABLE posts DROP COLUMN metadata;

-- Set EXTERNAL storage cho post_metadata (không compress, faster read)
ALTER TABLE post_metadata ALTER COLUMN metadata SET STORAGE EXTERNAL;
```

**Result:**
- Sequential scan trên `posts`: 3x faster (không còn TOAST overhead)
- I/O cho analytics query: giảm 50%
- Trade-off: mất 50KB/row disk space (không compress) — chấp nhận được vì disk rẻ hơn CPU

**Lesson:** TOAST không phải lúc nào cũng tốt. Với large column đọc nhiều, chuyển sang table riêng với EXTERNAL storage có thể nhanh hơn.

### 7.3 GitLab: Aggressive freeze management

**Scenario:** GitLab.com chạy PostgreSQL cluster 500TB, 100M transaction/ngày. XID age tăng nhanh, cảnh báo wraparound xuất hiện hàng tháng.

**Problem:** Default `autovacuum_freeze_max_age = 200M` → vacuum chạy quá muộn, mỗi lần freeze tốn 6 giờ, cạnh tranh I/O với production workload.

**Solution:**

```ini
# postgresql.conf
autovacuum_freeze_max_age = 50M  # aggressive: freeze sớm hơn
vacuum_freeze_min_age = 10M      # tuple già 10M XID là freeze được

# Per-table cho high-churn table
ALTER TABLE events SET (
    autovacuum_freeze_max_age = 20M,
    autovacuum_freeze_min_age = 5M
);
```

**Result:**
- Freeze chạy thường xuyên hơn, mỗi lần chỉ 30 phút (thay vì 6 giờ)
- Zero wraparound incident trong 5 năm
- I/O overhead tăng 5% — chấp nhận được so với risk

**Lesson:** Wraparound prevention cần proactive tuning, không phải đợi emergency. Aggressive freeze tốt hơn emergency VACUUM FREEZE.

### 7.4 Production monitoring queries

**Detect bloat:**

```sql
SELECT relname,
       n_live_tup,
       n_dead_tup,
       round(100.0 * n_dead_tup / nullif(n_live_tup, 0), 2) AS dead_pct,
       pg_size_pretty(pg_relation_size(relid)) AS heap_size,
       last_autovacuum
FROM pg_stat_user_tables
WHERE n_dead_tup > 10000
ORDER BY n_dead_tup DESC;
```

**Find TOAST-heavy tables:**

```sql
SELECT c.relname,
       pg_size_pretty(pg_relation_size(c.oid)) AS heap_size,
       pg_size_pretty(pg_relation_size(c.reltoastrelid)) AS toast_size,
       round(100.0 * pg_relation_size(c.reltoastrelid) /
             nullif(pg_relation_size(c.oid), 0), 2) AS toast_pct
FROM pg_class c
WHERE c.relkind = 'r'
  AND c.reltoastrelid != 0
ORDER BY pg_relation_size(c.reltoastrelid) DESC
LIMIT 20;
```

**Check wraparound risk:**

```sql
SELECT datname,
       age(datfrozenxid) AS frozen_age,
       current_setting('autovacuum_freeze_max_age')::bigint AS max_age,
       round(100.0 * age(datfrozenxid) / current_setting('autovacuum_freeze_max_age')::bigint, 2) AS pct,
       CASE
           WHEN age(datfrozenxid) > 1500000000 THEN 'EMERGENCY'
           WHEN age(datfrozenxid) > 1000000000 THEN 'WARNING'
           ELSE 'OK'
       END AS status
FROM pg_database;
```

**Monitor HOT efficiency:**

```sql
SELECT relname,
       n_tup_upd,
       n_tup_hot_upd,
       round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 2) AS hot_pct
FROM pg_stat_user_tables
WHERE n_tup_upd > 1000
ORDER BY hot_pct ASC;  -- low hot_pct = problem
```

---

## PART 8 — Failure Scenarios (phần quan trọng — "khi nào thì đau")

### Failure 1: Vacuum Storm — autovacuum chạy 24/7 ở 80% CPU

**Symptom:** `pg_stat_activity` cho thấy autovacuum worker chạy liên tục. CPU 80%. Query latency tăng 5x.

**Root cause:** `autovacuum_vacuum_scale_factor = 0.01` (quá aggressive) cho table 100M rows → vacuum trigger khi 1M row dead → vacuum chạy liên tục.

**Fix:**

```sql
-- Tạm thời disable autovacuum cho table đó
ALTER TABLE large_table SET (autovacuum_enabled = false);

-- Chạy manual VACUUM với higher cost_delay (chậm hơn, ít I/O hơn)
SET vacuum_cost_delay = 50;  -- 50ms thay vì 2ms
VACUUM large_table;

-- Điều chỉnh per-table setting
ALTER TABLE large_table SET (
    autovacuum_enabled = true,
    autovacuum_vacuum_scale_factor = 0.05,  -- 5% thay vì 1%
    autovacuum_vacuum_cost_delay = 10
);
```

**Detection:**

```sql
SELECT relname,
       n_dead_tup,
       n_live_tup,
       autovacuum_count,
       last_autovacuum
FROM pg_stat_user_tables
WHERE autovacuum_count > 100;  -- quá nhiều lần vacuum
```

### Failure 2: Transaction ID Wraparound Emergency

**Symptom:**

```
ERROR: database is not accepting commands to avoid wraparound data loss in database "production"
HINT: Stop the postmaster and run VACUUM FREEZE.
```

Database refuse mọi command. Application down.

**Root cause:** `age(datfrozenxid) > 2B`. Autovacuum không đuổi kịp vì long-running transaction giữ snapshot cũ, ngăn vacuum freeze tuple.

**Fix:**

```bash
# 1. Stop application connections
pg_ctl stop -m fast

# 2. Start in single-user mode
postgres --single -D /var/lib/postgresql/data production

# 3. Run VACUUM FREEZE (có thể mất hàng giờ)
VACUUM FREEZE;

# 4. Restart normally
pg_ctl start
```

**Prevention:**

```sql
-- Alert khi age > 1B
SELECT datname, age(datfrozenxid)
FROM pg_database
WHERE age(datfrozenxid) > 1000000000;

-- Kill long-running transaction giữ snapshot cũ
SELECT pid, now() - xact_start AS age, state, query
FROM pg_stat_activity
WHERE state = 'idle in transaction'
  AND now() - xact_start > interval '1 hour';

-- Set idle_in_transaction_session_timeout
ALTER SYSTEM SET idle_in_transaction_session_timeout = '30min';
SELECT pg_reload_conf();
```

### Failure 3: TOAST Corruption — missing chunks

**Symptom:**

```
ERROR: missing chunk number 5 for toast value 12345 in pg_toast.pg_toast_16384
```

Query fail khi đọc row có TOASTed column.

**Root cause:** Disk corruption, bug, hoặc manual deletion trong TOAST table.

**Fix:**

```sql
-- 1. Tìm affected rows
SELECT id FROM test_storage
WHERE pg_column_size(large_text) > 0
  AND NOT EXISTS (
      SELECT 1 FROM pg_toast.pg_toast_16384
      WHERE chunk_id = (test_storage.large_text::text::json->>'valueid')::int
  );

-- 2. Delete corrupted rows (hoặc restore từ backup)
DELETE FROM test_storage WHERE id IN (...);

-- 3. REINDEX TOAST table
REINDEX TABLE pg_toast.pg_toast_16384;
```

**Prevention:**
- Regular backup với pg_dump (bao gồm TOAST data).
- Monitor disk health (SMART, RAID).
- Enable data checksums: `initdb --data-checksums`.

### Failure 4: Stale Visibility Map — index-only scan trả về kết quả sai

**Symptom:** Index-only scan trả về row đã bị DELETE. Chỉ xảy ra sau crash.

**Root cause:** VM nói "all-visible" nhưng thực tế có dead tuple. Crash xảy ra sau UPDATE nhưng trước khi VM update.

**Fix:**

```sql
-- Rebuild VM
VACUUM test_storage;

-- Check VM consistency
SELECT blkno, all_visible, all_frozen
FROM pg_visibility_map('test_storage')
WHERE all_visible = 1;
```

**Prevention:**
- Enable data checksums.
- Regular VACUUM (autovacuum mặc định).
- Monitor VM consistency với pg_visibility extension.

### Failure 5: Table Bloat sau Bulk DELETE

**Symptom:** DELETE 90% rows nhưng `pg_relation_size` không giảm. Query vẫn chậm.

**Root cause:** VACUUM chỉ mark dead tuple as reusable, không shrink file. Space reusable cho future INSERT, nhưng nếu không INSERT nữa, space waste.

**Fix:**

```sql
-- Option 1: VACUUM FULL (exclusive lock, downtime)
VACUUM FULL test_storage;

-- Option 2: pg_repack (online, không block read/write)
-- Cài pg_repack extension
CREATE EXTENSION pg_repack;
-- Chạy pg_repack
-- pg_repack -t test_storage -d postgres

-- Option 3: CREATE new table, swap
CREATE TABLE test_storage_new AS SELECT * FROM test_storage WHERE ...;
DROP TABLE test_storage;
ALTER TABLE test_storage_new RENAME TO test_storage;
CREATE INDEX ...;
```

**Trade-off:**
- VACUUM FULL: nhanh, nhưng exclusive lock → downtime.
- pg_repack: online, nhưng cần extension, chậm hơn.
- CREATE new table: manual, nhưng control được.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — Fillfactor: Density vs HOT Update

| Fillfactor | Space Efficiency | HOT Update Ratio | UPDATE Latency | When to use |
|---|---|---|---|---|
| 100% | Max (100%) | 0% | Cao (index update) | Read-only, INSERT-only |
| 90% | Good (90%) | 50-70% | Trung bình | Mixed read/write |
| 70-80% | Medium (70-80%) | 80-95% | Thấp (HOT) | UPDATE-heavy OLTP |
| 50% | Poor (50%) | ~100% | Thấp nhất | Extreme UPDATE, nhưng waste space |

### Bảng 2 — TOAST Compression: lz4 vs pglz

| Algorithm | Compression Speed | Decompression Speed | Compression Ratio | CPU Usage | When to use |
|---|---|---|---|---|---|
| pglz (default) | 1x | 1x | 2-3x | Medium | Default, balance |
| lz4 (PG 14+) | 3-5x | 3-5x | 1.8-2.5x | Low | High-throughput, CPU-bound |
| None (EXTERNAL) | N/A | N/A | 1x | None | Read-heavy, disk cheap |

### Bảng 3 — Autovacuum: Conservative vs Aggressive

| Strategy | scale_factor | Bloat | I/O Overhead | Wraparound Risk | When to use |
|---|---|---|---|---|---|
| Conservative | 0.2 (default) | Cao (20%+) | Thấp | Cao (nếu churn cao) | Small table, low churn |
| Moderate | 0.05 | Medium (5-10%) | Medium | Medium | Most production table |
| Aggressive | 0.01 | Low (<5%) | Cao | Thấp | Large table, high churn |
| Per-table | Varies | Optimal | Optimal | Thấp | Multi-tenant SaaS |

### Bảng 4 — VACUUM vs VACUUM FULL

| | VACUUM | VACUUM FULL |
|---|---|---|
| Lock | ShareUpdateExclusive (không block read/write) | AccessExclusive (block mọi thứ) |
| Downtime | Không | Có (có thể hàng giờ) |
| Space reclaim | Không shrink file | Shrink file về kích thước thật |
| Speed | Nhanh (chỉ scan + mark) | Chậm (rewrite toàn bộ) |
| When to use | Regular maintenance | Sau bulk DELETE, khi cần reclaim disk space ngay |

### Bảng 5 — Visibility Map: Enable vs Disable Index-Only Scan

| | Enable (default) | Disable |
|---|---|---|
| Index-only scan speed | 10-100x faster | Slow (must fetch heap) |
| Risk | Stale VM sau crash → wrong result | Không có risk |
| I/O | Thấp (skip heap) | Cao (fetch heap) |
| When to use | Most workload | Khi cần absolute correctness, không chấp nhận risk |

### Bảng 6 — TOAST Storage Strategy

| Strategy | Compression | External | Read Speed | Write Speed | Space | When to use |
|---|---|---|---|---|---|---|
| PLAIN | Không | Không | Nhanh nhất | Nhanh nhất | Lớn nhất | Small, fixed-length |
| MAIN | Có | Nếu cần | Medium | Medium | Medium | Default cho compressible |
| EXTENDED | Có | Luôn | Medium (decompress) | Medium (compress) | Nhỏ | Default cho TEXT, JSONB |
| EXTERNAL | Không | Luôn | Nhanh (không decompress) | Nhanh (không compress) | Lớn nhất | Read-heavy, disk cheap |

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 63.1 — Analyze and Fix Table Bloat (60 phút)

**Objective:** Tạo table bloated, đo bloat ratio, chạy VACUUM và VACUUM FULL, so sánh kết quả.

**Setup:** Docker PostgreSQL 16.

**Steps:**

1. Tạo table `bloated_orders` với 100K rows:

```sql
CREATE TABLE bloated_orders (
    id SERIAL PRIMARY KEY,
    customer_id INT,
    total NUMERIC(10,2),
    status VARCHAR(20),
    notes TEXT
);

INSERT INTO bloated_orders (customer_id, total, status, notes)
SELECT i, random() * 1000, 'pending', repeat('x', 500)
FROM generate_series(1, 100000) AS i;
```

2. Simulate heavy UPDATE tạo dead tuple:

```sql
-- UPDATE 80% rows nhiều lần
DO $$
BEGIN
    FOR i IN 1..5 LOOP
        UPDATE bloated_orders SET status = 'processing', notes = repeat('y', 500)
        WHERE id % 5 != 0;
    END LOOP;
END $$;
```

3. Đo bloat:

```sql
SELECT
    relname,
    n_live_tup,
    n_dead_tup,
    round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 2) AS dead_pct,
    pg_size_pretty(pg_relation_size('bloated_orders')) AS heap_size
FROM pg_stat_user_tables
WHERE relname = 'bloated_orders';
```

4. Chạy VACUUM VERBOSE:

```sql
VACUUM VERBOSE bloated_orders;
```

5. Đo lại — heap_size có giảm không?

6. Chạy VACUUM FULL:

```sql
VACUUM FULL bloated_orders;
```

7. Đo lại — heap_size giảm bao nhiêu?

8. Tạo monitoring view:

```sql
CREATE VIEW v_bloat_monitor AS
SELECT
    relname,
    n_live_tup,
    n_dead_tup,
    round(100.0 * n_dead_tup / nullif(n_live_tup, 0), 2) AS dead_pct,
    pg_size_pretty(pg_relation_size(relid)) AS heap_size,
    CASE
        WHEN n_dead_tup > 100000 THEN 'CRITICAL'
        WHEN n_dead_tup > 10000 THEN 'WARNING'
        ELSE 'OK'
    END AS status
FROM pg_stat_user_tables;
```

**Acceptance criteria:**

- [ ] Bloat ratio > 30% trước khi VACUUM (dead_pct > 30%).
- [ ] VACUUM không giảm heap_size (chỉ mark reusable).
- [ ] VACUUM FULL giảm heap_size > 50%.
- [ ] Monitoring view hoạt động, hiển thị status CRITICAL/WARNING/OK.

### Lab 63.2 — TOAST Optimization Experiment (60 phút)

**Objective:** So sánh 3 chiến lược STORAGE (PLAIN/EXTENDED/lz4/EXTERNAL), đo heap+TOAST size, benchmark sequential scan.

**Setup:** Docker PostgreSQL 16.

**Steps:**

1. Tạo 3 table với cùng data, khác storage strategy:

```sql
CREATE TABLE toast_plain (
    id SERIAL PRIMARY KEY,
    data TEXT
);
ALTER TABLE toast_plain ALTER COLUMN data SET STORAGE PLAIN;

CREATE TABLE toast_extended (
    id SERIAL PRIMARY KEY,
    data TEXT
);
ALTER TABLE toast_extended ALTER COLUMN data SET STORAGE EXTENDED;

CREATE TABLE toast_external (
    id SERIAL PRIMARY KEY,
    data TEXT
);
ALTER TABLE toast_external ALTER COLUMN data SET STORAGE EXTERNAL;
```

2. Insert 1000 rows với 30KB data:

```sql
INSERT INTO toast_plain (data) SELECT repeat('L', 30000) FROM generate_series(1, 1000);
INSERT INTO toast_extended (data) SELECT repeat('L', 30000) FROM generate_series(1, 1000);
INSERT INTO toast_external (data) SELECT repeat('L', 30000) FROM generate_series(1, 1000);
```

3. Đo heap + TOAST size:

```sql
SELECT
    'toast_plain' AS table_name,
    pg_size_pretty(pg_relation_size('toast_plain')) AS heap_size,
    pg_size_pretty(pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'toast_plain'))) AS toast_size
UNION ALL
SELECT
    'toast_extended',
    pg_size_pretty(pg_relation_size('toast_extended')),
    pg_size_pretty(pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'toast_extended')))
UNION ALL
SELECT
    'toast_external',
    pg_size_pretty(pg_relation_size('toast_external')),
    pg_size_pretty(pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'toast_external')));
```

4. Benchmark sequential scan:

```sql
\timing on
SELECT count(*) FROM toast_plain WHERE data LIKE '%LLLL%';
SELECT count(*) FROM toast_extended WHERE data LIKE '%LLLL%';
SELECT count(*) FROM toast_external WHERE data LIKE '%LLLL%';
```

5. Tính compression ratio:

```sql
SELECT
    'toast_extended' AS table_name,
    pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'toast_extended')) AS toast_size,
    30000 * 1000 AS original_size,
    round(1.0 * 30000 * 1000 / pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE relname = 'toast_extended')), 2) AS compression_ratio;
```

**Acceptance criteria:**

- [ ] PLAIN: heap_size lớn (tuple không fit, TOAST vẫn xảy ra nhưng không compress).
- [ ] EXTENDED: toast_size nhỏ nhất (compress tốt), compression ratio > 1.5x.
- [ ] EXTERNAL: toast_size lớn nhất (không compress), nhưng sequential scan nhanh nhất (không tốn CPU decompress).
- [ ] Performance difference > 2x giữa EXTERNAL và EXTENDED cho sequential scan.

### Lab 63.3 — Visibility Map và Index-Only Scan (45 phút)

**Objective:** Verify VM populated, chạy index-only scan, invalidate VM bằng UPDATE, đo performance degradation, VACUUM để restore.

**Setup:** Docker PostgreSQL 16.

**Steps:**

1. Tạo table 500K rows:

```sql
CREATE TABLE vm_test (
    id INT PRIMARY KEY,
    val TEXT
);

INSERT INTO vm_test SELECT i, 'value_' || i FROM generate_series(1, 500000) AS i;
```

2. Tạo index:

```sql
CREATE INDEX idx_vm_test_id ON vm_test(id);
```

3. Verify VM populated:

```sql
SELECT count(*) AS total_pages,
       sum(all_visible::int) AS all_visible_pages,
       round(100.0 * sum(all_visible::int) / count(*), 2) AS pct_visible
FROM pg_visibility_map('vm_test');
```

4. Chạy index-only scan:

```sql
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM vm_test WHERE id BETWEEN 1 AND 10000;
```

Ghi lại `Heap Fetches` và `Buffers: shared hit`.

5. Invalidate VM bằng UPDATE:

```sql
UPDATE vm_test SET val = 'updated' WHERE id = 1;
```

6. Kiểm tra VM:

```sql
SELECT blkno, all_visible FROM pg_visibility_map('vm_test') WHERE blkno = 0;
```

7. Chạy lại index-only scan:

```sql
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM vm_test WHERE id BETWEEN 1 AND 10000;
```

So sánh `Heap Fetches` và `Buffers` với lần trước.

8. VACUUM để restore VM:

```sql
VACUUM vm_test;
```

9. Kiểm tra VM:

```sql
SELECT blkno, all_visible FROM pg_visibility_map('vm_test') WHERE blkno = 0;
```

10. Chạy lại index-only scan — verify `Heap Fetches = 0`.

**Acceptance criteria:**

- [ ] > 80% pages all-visible ban đầu.
- [ ] Index-only scan ban đầu: `Heap Fetches = 0`, `Buffers: shared hit` thấp.
- [ ] Sau UPDATE: page 0 `all_visible = 0`.
- [ ] Index-only scan sau UPDATE: `Heap Fetches > 0`, `Buffers: shared hit` tăng > 50%.
- [ ] Sau VACUUM: page 0 `all_visible = 1`, `Heap Fetches = 0` trở lại.

---

## PART 11 — Staff Engineer Perspective — Case Study

### Multi-team Database Scaling Crisis tại Fintech Startup

**Company:** Fintech Y, 200 people, PostgreSQL 16 trên AWS RDS `r6g.4xlarge` (128GB RAM, 4TB EBS gp3).

**Team:** 3 team sharing cluster:
- **Payments team:** 50K tx/day, heavy UPDATE trên `transactions` table (status transition: pending → processing → completed → settled).
- **Analytics team:** daily batch jobs scan 100M rows trong `events` table với large JSONB column `payload` (trung bình 50KB).
- **User Management team:** CRUD trên `users` table với base64-encoded profile images trong `avatar` column (trung bình 200KB).

**Crisis (Week 0):**

- Disk: 200GB → 800GB trong 3 tuần. Alert threshold 500GB đã bị vượt.
- Autovacuum: chạy 24/7 ở 60% CPU. `pg_stat_activity` cho thấy 4 autovacuum worker luôn active.
- Query latency: P99 từ 200ms → 5s. Sequential scan trên `transactions` phải đọc 2M page cho 100K row.
- Wraparound risk: `age(datfrozenxid) = 1.5B`. Alert threshold 1B đã bị vượt. 500M XID còn lại trước emergency.

**Root cause analysis (Week 1):**

1. **Transactions table bloat:**
   - 50M rows, 80% UPDATE rate (status transition).
   - Default `autovacuum_vacuum_scale_factor = 0.2` → vacuum trigger khi 10M row dead → quá muộn.
   - Fillfactor 100% → không có HOT update → mỗi UPDATE tạo tuple mới trong page khác → index maintenance tốn kém.
   - Dead tuple ratio: 80%.

2. **Events table TOAST overhead:**
   - `payload JSONB` 50KB, TOAST EXTENDED (compress + external).
   - Analytics query scan 100M rows → phải đọc TOAST table + decompress 100M lần.
   - TOAST size: 400GB (50% của total disk).

3. **Users table TOAST overhead:**
   - `avatar` column 200KB base64, TOAST EXTENDED.
   - Không ai đọc avatar trong query, nhưng vẫn phải TOAST.
   - TOAST size: 100GB.

4. **Wraparound risk:**
   - Long-running analytics query (3 giờ) giữ snapshot cũ → ngăn VACUUM freeze tuple.
   - `autovacuum_freeze_max_age = 200M` (default) → vacuum chạy quá muộn.

**Week 1 — Stabilization:**

```sql
-- Transactions table: aggressive autovacuum + fillfactor 70%
ALTER TABLE transactions SET (
    autovacuum_vacuum_scale_factor = 0.05,  -- vacuum khi 5% dead
    autovacuum_vacuum_threshold = 10000,
    fillfactor = 70
);
REINDEX TABLE transactions;

-- Kill long-running analytics query
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE state = 'active'
  AND now() - query_start > interval '1 hour';

-- Manual VACUUM FREEZE để giảm wraparound risk
VACUUM FREEZE transactions;
```

**Result:**
- Dead tuple ratio: 80% → 5% trong 2 ngày.
- Query latency P99: 5s → 800ms.
- Wraparound risk: 1.5B → 500M (sau FREEZE).

**Week 2 — TOAST optimization:**

```sql
-- Events table: chuyển payload sang table riêng với lz4 compression
CREATE TABLE event_payloads (
    event_id BIGINT PRIMARY KEY REFERENCES events(id),
    payload JSONB
);
ALTER TABLE event_payloads ALTER COLUMN payload SET COMPRESSION lz4;
ALTER TABLE event_payloads ALTER COLUMN payload SET STORAGE EXTENDED;

-- Migrate data
INSERT INTO event_payloads SELECT id, payload FROM events;
ALTER TABLE events DROP COLUMN payload;

-- Users table: chuyển avatar sang S3
-- (Application code change: upload to S3, store S3 URL in DB)
UPDATE users SET avatar = 'https://s3.amazonaws.com/...';
ALTER TABLE users ALTER COLUMN avatar TYPE VARCHAR(500);
```

**Result:**
- TOAST size: 400GB → 50GB (events) + 100GB → 0GB (users) = 400GB reclaimed.
- Analytics query: 3x faster (không còn TOAST overhead).
- Total disk: 800GB → 350GB.

**Week 3 — Wraparound prevention:**

```ini
# postgresql.conf
autovacuum_freeze_max_age = 50M  # aggressive: freeze sớm hơn
vacuum_freeze_min_age = 10M

# Per-table cho transactions
ALTER TABLE transactions SET (
    autovacuum_freeze_max_age = 20M,
    autovacuum_freeze_min_age = 5M
);
```

**Monitoring:**

```sql
-- Alert khi age > 30M
SELECT datname, age(datfrozenxid)
FROM pg_database
WHERE age(datfrozenxid) > 30000000;
```

**Result:**
- Freeze chạy mỗi 6 giờ, mỗi lần 10 phút (thay vì emergency VACUUM FREEZE 6 giờ).
- Zero wraparound incident trong 12 tháng.

**Week 4 — Architecture:**

1. **Partitioning:**

```sql
-- Partition transactions by month
CREATE TABLE transactions (
    id BIGINT,
    created_at TIMESTAMPTZ,
    ...
) PARTITION BY RANGE (created_at);

CREATE TABLE transactions_2026_01 PARTITION OF transactions
    FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');
```

2. **Retention policy:**

```sql
-- Delete transactions older than 2 years
DELETE FROM transactions WHERE created_at < now() - interval '2 years';
```

3. **Connection pooling:**

```ini
# PgBouncer config
[max_connections]
pool_size = 100  # thay vì 1000 connections trực tiếp
```

**Final outcome (sau 4 tuần):**

- Disk: 800GB → 150GB (81% reduction).
- Query latency P99: 5s → 150ms (97% reduction).
- CPU: 60% → 15% (autovacuum không còn chạy 24/7).
- Zero downtime trong quá trình optimization.
- Zero wraparound incident trong 12 tháng.

**Xung đột đa-team cụ thể (3 deadlock giữa các đội):**

| Xung đột | Đội A | Đội B | Cách resolve |
|---|---|---|---|
| Fillfactor strategy | Payments: 70% (HOT update) | Analytics: 100% (density cho scan) | Partition table: partition cũ 100% (read-only), partition hiện tại 70% (UPDATE-heavy) |
| TOAST compression | Analytics: lz4 (fast decompress) | DBA: pglz (better ratio, save disk) | Benchmark: lz4 chỉ kém pglz 15% ratio nhưng nhanh hơn 4x → chọn lz4, disk rẻ hơn CPU |
| Autovacuum tuning | Payments: aggressive (scale_factor=0.01) | DBA: conservative (scale_factor=0.1, sợ I/O) | Per-table override: transactions 0.05, events 0.1 → balance giữa bloat và I/O |

**Staff takeaway:**

1. **Default autovacuum không đủ cho high-churn workload.** Per-table tuning là bắt buộc cho table > 10M rows với UPDATE rate > 10%.
2. **TOAST là silent killer.** Large column đọc nhiều → TOAST overhead có thể chiếm 50% I/O. Chuyển sang table riêng hoặc S3.
3. **Fillfactor matters cho UPDATE-heavy table.** 70% là sweet spot cho most OLTP workload.
4. **Cross-team governance cần thiết.** 3 team sharing cluster → cần agreement về fillfactor, TOAST strategy, autovacuum tuning. Staff engineer phải mediate.
5. **Proactive monitoring prevents emergency.** Alert khi `age(datfrozenxid) > 30M`, `dead_pct > 10%`, `toast_size > 100GB`. Fix trước khi thành crisis.

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** PostgreSQL heap page có kích thước bao nhiêu byte? Tại sao lại chọn kích thước này (liên hệ với OS page size và I/O pattern)?

**Câu 2:** TOAST trigger khi nào? Liệt kê 4 chiến lược STORAGE và giải thích khi nào dùng mỗi loại.

**Câu 3:** Visibility map track 2 bit per page. Giải thích ý nghĩa của `all-visible` và `all-frozen`. Tại sao chỉ có VACUUM mới có thể set bit?

**Câu 4:** Dead tuple là gì? Tại sao DELETE 90% rows không giảm kích thước table? VACUUM và VACUUM FULL khác nhau thế nào?

**Câu 5:** Transaction ID (XID) trong PostgreSQL là 32-bit. Giới hạn cứng là bao nhiêu? Tại sao wraparound nguy hiểm? VACUUM FREEZE ngăn chặn điều đó thế nào?

### Câu hỏi tình huống (3 câu)

**Câu 6:** Table có fillfactor = 100% và UPDATE-heavy workload. Vấn đề gì có thể xảy ra? Đề xuất solution và giải thích tại sao HOT update quan trọng.

**Câu 7:** TOAST table và index có quan hệ thế nào với heap table? Tại sao sequential scan trên heap table có TOASTed column lại chậm hơn? Đề xuất 2 optimization.

**Câu 8:** `age(datfrozenxid) = 1.8B`. Vấn đề gì đang xảy ra? Đề xuất 3 action để prevent emergency.

### Câu hỏi phân tích (2 câu)

**Câu 9 (Tracing):** Cho table `t` với 3 page. Page 0 có 10 tuple (5 live, 5 dead). Page 1 có 10 tuple (10 live). Page 2 có 10 tuple (0 live, 10 dead). VACUUM chạy. Mô tả những gì xảy ra với mỗi page: tuple nào bị remove, free space thay đổi thế nào, VM bit set hay clear.

**Câu 10 (Analysis):** Table 100M rows, `autovacuum_vacuum_scale_factor = 0.2` (default). UPDATE 1M rows/giờ. Tính: (a) bao lâu thì autovacuum trigger? (b) bao nhiêu dead tuple khi vacuum chạy? (c) đề xuất configuration mới.

### Câu hỏi Staff (1 câu)

**Câu 11 (System design):** Thiết kế storage optimization strategy cho multi-tenant SaaS với 1000 tenant, mỗi tenant có 1M rows trong `events` table. Workload: 80% read, 20% write, 10% UPDATE. Disk budget: 10TB. Đề xuất: partition strategy, fillfactor, TOAST strategy, autovacuum tuning, monitoring metrics. Trade-off giữa cost, performance, và maintainability — đưa ra con số ước tính cho mỗi phương án.

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** Heap page là gì? Kích thước bao nhiêu?
- **A:** Heap page là đơn vị lưu trữ cơ bản trong PostgreSQL, kích thước 8KB (8192 byte). Chọn 8KB vì: (1) gấp đôi OS page size (4KB) để amortize I/O overhead; (2) đủ lớn để chứa nhiều row, đủ nhỏ để không waste memory; (3) shared buffer pool (default 128MB) chứa 16384 page — con số đẹp.

**Flashcard 2:**
- **Q:** TOAST trigger khi nào? 4 chiến lược STORAGE?
- **A:** TOAST trigger khi attribute > 2KB hoặc tuple > 8KB. 4 chiến lược: (1) PLAIN: không compress, không external — cho small, fixed-length; (2) MAIN: compress, external nếu cần — default cho compressible data; (3) EXTENDED: compress + external — default cho TEXT, JSONB; (4) EXTERNAL: không compress, external ngay — cho read-heavy, disk cheap.

**Flashcard 3:**
- **Q:** Visibility map dùng để làm gì?
- **A:** Visibility map là bitmap, 1 bit per page, track 2 trạng thái: (1) all-visible: mọi tuple trong page đều visible → skip heap fetch trong index-only scan (10-100x faster); (2) all-frozen: mọi tuple đều frozen → skip anti-wraparound vacuum. Chỉ VACUUM mới set bit vì chỉ VACUUM mới biết chắc mọi tuple đều visible/frozen.

**Flashcard 4:**
- **Q:** VACUUM làm những gì?
- **A:** VACUUM làm 6 việc: (1) scan pages; (2) remove dead tuple (xmax đã commit, không còn ai cần); (3) compact page (dời live tuple lại gần nhau); (4) update FSM (Free Space Map — track free space per page); (5) update VM (Visibility Map — set all-visible bit); (6) freeze old tuple (thay xmin bằng FrozenTransactionId = 2 để chống wraparound).

**Flashcard 5:**
- **Q:** HOT update là gì? Điều kiện?
- **A:** HOT (Heap-Only Tuple) update: khi UPDATE không thay đổi indexed column và tuple mới fit trong cùng page, tuple mới chèn vào cùng page, index không cần update. Điều kiện: (1) UPDATE không đổi indexed column; (2) tuple mới fit trong cùng page (cần free space → fillfactor < 100%). Lợi ích: giảm WAL, giảm I/O, giữ page locality.

**Flashcard 6:**
- **Q:** Transaction ID wraparound là gì? Tại sao nguy hiểm?
- **A:** XID là 32-bit, sau ~2 tỷ transaction sẽ wrap around về 0. PostgreSQL dùng signed comparison, nên XID 3 tỷ "nhỏ hơn" XID 1 tỷ. Nếu không freeze tuple cũ, tuple có xmin = 3 tỷ có thể bị coi là "chưa commit" (vì 3 tỷ > 1 tỷ trong signed comparison) → data corruption. VACUUM FREEZE đổi xmin thành FrozenTransactionId (2) để ngăn điều này.

**Flashcard 7:**
- **Q:** Fillfactor dùng để làm gì? Khuyến nghị cho UPDATE-heavy table?
- **A:** Fillfactor = percentage of page filled khi INSERT. Default 100% (fill hết page). Cho UPDATE-heavy table, khuyến nghị 70-80% để giữ free space cho HOT update. HOT update xảy ra khi tuple mới fit trong cùng page → index không cần update → giảm I/O 70%. Sweet spot: 70% cho most OLTP workload.

**Flashcard 8:**
- **Q:** Autovacuum trigger formula?
- **A:** Trigger khi `n_dead_tup > threshold + scale_factor * n_live_tup`. Default: threshold = 50, scale_factor = 0.2. Ví dụ: table 1000 rows → trigger khi 250 dead; table 100M rows → trigger khi 20M dead. Vấn đề: default sai cho table lớn (vacuum quá muộn) và table nhỏ churn cao (vacuum liên tục). Fix: per-table override với scale_factor = 0.01-0.05 cho large table.

**Flashcard 9:**
- **Q:** VACUUM và VACUUM FULL khác nhau thế nào?
- **A:** VACUUM: ShareUpdateExclusive lock (không block read/write), mark dead tuple as reusable, không shrink file, nhanh. VACUUM FULL: AccessExclusive lock (block mọi thứ), rewrite toàn bộ table vào file mới, shrink file về kích thước thật, chậm. Dùng VACUUM cho regular maintenance; VACUUM FULL sau bulk DELETE khi cần reclaim disk space ngay.

**Flashcard 10:**
- **Q:** TOAST pointer trong heap tuple có kích thước bao nhiêu?
- **A:** 18 byte. Cấu trúc: va_rawsize (4 bytes, kích thước gốc), va_valueid (4 bytes, OID trong TOAST table), va_toastrelid (4 bytes, OID của TOAST relation), va_flags (4 bytes, flags compressed/external), va_chunk_ids (2 bytes). Khi đọc TOASTed value, PG dùng va_valueid tìm trong TOAST index, fetch mọi chunk, decompress nếu cần, concatenate → trả về value gốc.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 7 ý chính

1. **Heap page 8KB là foundation của PostgreSQL storage.** Cấu trúc: page header 24 byte, line pointers grow downward, tuples grow upward, free space ở giữa. UPDATE không overwrite — tạo tuple mới, tuple cũ thành dead tuple.

2. **TOAST xử lý attribute >2KB hoặc tuple >8KB.** 4 chiến lược STORAGE: PLAIN (inline), MAIN (compress, external nếu cần), EXTENDED (compress + external, default cho TEXT/JSONB), EXTERNAL (không compress, external ngay). TOAST table lưu chunk 2KB với (chunk_id, chunk_seq). Heap tuple giữ 18-byte pointer.

3. **Visibility map track all-visible và all-frozen per page.** All-visible cho phép index-only scan skip heap fetch (10-100x faster). All-frozen cho phép skip anti-wraparound vacuum. Chỉ VACUUM mới set bit vì chỉ VACUUM mới biết chắc mọi tuple đều visible/frozen.

4. **VACUUM dọn dead tuple, compact page, update FSM/VM, freeze old tuple.** VACUUM online (không block read/write, không shrink file). VACUUM FULL offline (block mọi thứ, shrink file). Dùng VACUUM cho regular maintenance; VACUUM FULL sau bulk DELETE.

5. **Autovacuum trigger khi `n_dead_tup > threshold + scale_factor * n_live_tup`.** Default (50 + 0.2*n_live_tup) sai cho table lớn (vacuum quá muộn) và table nhỏ churn cao (vacuum liên tục). Per-table override với scale_factor = 0.01-0.05 cho large table.

6. **Fillfactor < 100% enable HOT update cho UPDATE-heavy table.** HOT update: tuple mới fit trong cùng page → index không cần update → giảm I/O 70%. Sweet spot: 70% cho most OLTP workload.

7. **Transaction ID wraparound là existential threat.** XID 32-bit wrap sau ~2 tỷ transaction. VACUUM FREEZE thay xmin tuple cũ bằng FrozenTransactionId (2) để ngăn corruption. Monitor `age(datfrozenxid)`, alert ở 1B, emergency ở 2B.

### Completion criteria (đạt bài)

- [ ] Giải thích được heap page structure bằng chính pageinspect output của mình (Lab 63.1).
- [ ] Tính được compression ratio của TOAST với 3 chiến lược STORAGE (Lab 63.2).
- [ ] Vẽ được visibility map bit layout cho table 100 page, giải thích tại sao VACUUM set bit.
- [ ] Chạy được VACUUM VERBOSE, đọc được output, giải thích được removable vs nonremovable row versions.
- [ ] Đề xuất được autovacuum config cho table 50M rows với justification bằng số liệu (dead tuple %, I/O cost, wraparound distance).
- [ ] Thiết kế được storage optimization strategy cho multi-tenant SaaS (Câu 11) với trade-off giữa cost, performance, maintainability.

### Liên hệ bài trước/sau

- **Bài trước — lesson_62 (Data Engineering Fundamentals):** bài trước nói về ETL, star schema, data lake — những khái niệm ở tầng logical. Bài này xuống tầng physical: cùng một bảng `orders` đó, khi nhìn vào disk, nó là tập hợp các heap page 8KB, mỗi page chứa tuple với header 23 byte, và những tuple >8KB bị xé ra thành chunk trong TOAST table. Data engineering cho biết *schema nên thiết kế thế nào*; storage internals cho biết *schema đó nằm trên disk ra sao*.

- **Bài sau — lesson_64 (PostgreSQL Concurrency: MVCC Deep Dive):** bài sau sẽ nhìn **cùng những page đó** qua lăng kính concurrency: mỗi page chứa nhiều version của cùng một row (tuple chain qua t_ctid), và visibility là phép toán trên tuple header (t_xmin, t_xmax). Storage cho biết dữ liệu *đứng ở đâu*; MVCC cho biết dữ liệu *ai được thấy*. HOT update (5.1) phụ thuộc trực tiếp vào page layout đã học ở bài này — nếu không có free space (fillfactor 100%), tuple mới phải sang page khác → index update → không còn HOT.
