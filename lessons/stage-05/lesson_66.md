# Lesson 66 — InnoDB Storage Internals: Tablespace, Page Structure, Buffer Pool, Adaptive Hash Index

**Stage 5 — Database Internals | Bài trước: lesson_65 (redo/undo log) | Bài sau: lesson_67 (InnoDB Concurrency: MVCC, Gap Lock)**

> *"Index B-tree đã optimize, EXPLAIN đúng, mà query vẫn 2.3 giây — bottleneck nằm ở tầng InnoDB chưa từng nhìn thấy."*

---

## PART 1 — Learning Objectives

**Tên bài:** *InnoDB Storage Internals — đọc hiểu cấu trúc vật lý: tablespace → page → buffer pool → adaptive hash index*

**Estimated time:** 90 phút (đọc 30' + labs 45' + assessment 15')

**Objectives (SMART):**

1. **Mô tả** được hierarchy InnoDB: tablespace → segment → extent → page (16KB) → row, và chỉ ra page là đơn vị I/O nhỏ nhất (mọi read/write 16KB, không phải 1 row).
2. **Đọc** được 38-byte FIL header của page bằng Java parser (checksum, page number, prev/next, LSN, page type) từ file `.ibd` thật hoặc file synthetic.
3. **Giải thích** Buffer Pool architecture: LRU list với midpoint insertion (37%), free list, flush list, và tính hit ratio từ `performance_schema.global_status`.
4. **Chạy** được simulator LRU midpoint insertion bằng Python, chứng minh hit ratio ~0% khi working set >> pool và ~49%+ khi hot set fit trong pool.
5. **Phân tích** Adaptive Hash Index: khi nào build, lookup flow O(1) vs B-tree O(log N), khi nào bật/tắt, trade-off write overhead.
6. **Tuning** được `innodb_buffer_pool_size` (70-80% RAM), `innodb_io_capacity` (match disk IOPS), `innodb_adaptive_hash_index` theo workload pattern đọc/ghi.
7. **Staff-level:** thiết kế tablespace layout cho hệ thống 10TB+ với hot/cold data separation (partition + read replica offload).

**Prerequisites:** Lesson 65 (redo/undo log), kiến thức B-tree index, MySQL 8.0 cài sẵn hoặc Docker.

**Liên hệ bài trước:** Bài 65 nói về *log* (redo để recover, undo để rollback). Bài 66 nói về *data pages* mà log bảo vệ: page 16KB chính là đơn vị mà redo log ghi khi dirty, và buffer pool là nơi page sống trong RAM trước khi flush.

**Liên hệ bài sau:** Bài 67 (MVCC, Gap Lock) hoạt động trên chính những page này — undo log được trỏ tới từ row trong leaf page, và lock được giữ ở page/record level.

---

## PART 2 — Problem First

### Tình huống mở đầu

> Hệ thống e-commerce 50GB data, 8GB RAM. Query `SELECT * FROM orders WHERE user_id = 12345` mất **2.3s** thay vì <10ms. EXPLAIN cho thấy index đúng (`idx_user`), nhưng InnoDB đọc **14,000 pages** từ disk cho mỗi query. Buffer Pool hit ratio chỉ **47%**. CTO hỏi: *"Tại sao index B-tree đã optimize mà vẫn chậm?"*

### Số liệu minh hoạ

| Metric | Giá trị | Nguồn |
|---|---|---|
| Data size | 50GB (~3.2M pages 16KB) | `INFORMATION_SCHEMA.TABLES` |
| Buffer pool (default) | 128MB = 8,192 pages | `innodb_buffer_pool_size` |
| Hit ratio | 47.23% | `performance_schema` |
| Pages read / query | ~14,000 | Phân tích I/O |
| Latency query point | 2.3s | Application metric |
| Target hit ratio | > 99% | Best practice |

### Câu hỏi Socratic dẫn dắt

1. **InnoDB lưu data và index trong cùng structure nào?** Page size ảnh hưởng thế nào đến I/O pattern?
2. **Buffer Pool 128MB (default) có đủ cache 50GB data không?** LRU eviction hoạt động ra sao khi working set > buffer pool?
3. **Tại sao B-tree lookup O(log N) nhưng thực tế chậm hơn hash lookup O(1)?** Adaptive Hash Index giải quyết thế nào?
4. **Tablespace fragmentation sau DELETE/UPDATE** gây ra bao nhiêu wasted space? Làm sao đo và fix?

**Định nghĩa vấn đề:** Index quyết định *đọc bao nhiêu page*, nhưng buffer pool quyết định *đọc từ memory hay disk*. Hit ratio 47% nghĩa là >50% truy vấn chạm disk — bottleneck không nằm ở index, mà ở tầng cache.

---

## PART 3 — Runnable Code First

### Code 1 — MySQL: Inspect InnoDB tablespace & page structure

```sql
-- 1. List all tablespaces with sizes
SELECT SPACE, NAME, FILE_SIZE, ALLOCATED_SIZE,
       ROUND(FILE_SIZE/1024/1024, 2) AS size_mb
FROM INFORMATION_SCHEMA.INNODB_TABLESPACES
WHERE NAME LIKE 'ecommerce/%'
ORDER BY FILE_SIZE DESC LIMIT 20;

-- 2. Page-level inspection for a specific table
SELECT TABLE_ID, PAGE_NUMBER, PAGE_TYPE,
       INDEX_ID, N_RECS, DATA_SIZE
FROM INFORMATION_SCHEMA.INNODB_BUFFER_PAGE
WHERE TABLE_NAME = '`ecommerce`.`orders`'
  AND PAGE_TYPE IN ('INDEX', 'FIL_PAGE_INDEX')
ORDER BY N_RECS DESC LIMIT 30;

-- 3. Buffer Pool hit ratio (should be >99%)
SELECT
  (1 - (variable_value_1 / variable_value_2)) * 100 AS buffer_hit_pct
FROM (
  SELECT
    MAX(CASE WHEN variable_name='Innodb_buffer_pool_reads' THEN variable_value END) AS variable_value_1,
    MAX(CASE WHEN variable_name='Innodb_buffer_pool_read_requests' THEN variable_value END) AS variable_value_2
  FROM performance_schema.global_status
  WHERE variable_name IN ('Innodb_buffer_pool_reads','Innodb_buffer_pool_read_requests')
) t;

-- 4. Dirty pages pending flush
SELECT variable_name, variable_value
FROM performance_schema.global_status
WHERE variable_name IN (
  'Innodb_buffer_pool_pages_dirty',
  'Innodb_buffer_pool_pages_flushed',
  'Innodb_buffer_pool_pages_total',
  'Innodb_buffer_pool_pages_free'
);
```

**Cách chạy:**

```bash
mysql -u root -p < inspect_innodb.sql
# Hoặc từng câu:
mysql -u root -p -e "SELECT SPACE, NAME, FILE_SIZE FROM INFORMATION_SCHEMA.INNODB_TABLESPACES LIMIT 5;"
```

**Expected output (môi trường 50GB, buffer pool 128MB chưa tune):**

```
buffer_hit_pct: 47.23          -- problematic, target >99%
Innodb_buffer_pool_pages_dirty: 847
Innodb_buffer_pool_pages_total: 8192    -- 128MB / 16KB = 8192
Innodb_buffer_pool_pages_free: 0        -- pool đầy, luôn evict
```

### Code 2 — Java: Parse InnoDB page header (16KB binary)

**File: `InnoDBPageParser.java`**

```java
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Parse InnoDB page header (first 38 bytes of 16KB page)
 * Reference: MySQL source code storage/innobase/include/fil0types.h
 */
public class InnoDBPageParser {
    // Page header offsets (from fil0types.h)
    static final int FIL_PAGE_SPACE_OR_CHKSUM = 0;   // 4 bytes
    static final int FIL_PAGE_OFFSET          = 4;   // 4 bytes (page number)
    static final int FIL_PAGE_PREV            = 8;   // 4 bytes
    static final int FIL_PAGE_NEXT            = 12;  // 4 bytes
    static final int FIL_PAGE_LSN             = 16;  // 8 bytes
    static final int FIL_PAGE_TYPE            = 24;  // 2 bytes
    static final int FIL_PAGE_DATA            = 38;  // start of actual data

    // Page types
    static final int FIL_PAGE_INDEX        = 0x45BF; // B-tree node
    static final int FIL_PAGE_IBUF_FREE_LIST = 0x0002;
    static final int FIL_PAGE_TYPE_ALLOCATED = 0x0000;
    static final int FIL_PAGE_IBUF_BITMAP  = 0x0003;
    static final int FIL_PAGE_TYPE_BLOB    = 0x0006;

    public static void parsePage(String ibdFile, int pageNumber) throws Exception {
        try (RandomAccessFile raf = new RandomAccessFile(ibdFile, "r")) {
            long offset = (long) pageNumber * 16384; // 16KB page
            raf.seek(offset);
            byte[] buf = new byte[16384];
            raf.readFully(buf);

            ByteBuffer bb = ByteBuffer.wrap(buf).order(ByteOrder.BIG_ENDIAN);

            int pageOffset  = bb.getInt(FIL_PAGE_OFFSET);
            int prevPage    = bb.getInt(FIL_PAGE_PREV);
            int nextPage    = bb.getInt(FIL_PAGE_NEXT);
            long lsn        = bb.getLong(FIL_PAGE_LSN);
            int pageType    = bb.getShort(FIL_PAGE_TYPE) & 0xFFFF;

            System.out.printf("Page #%d | Type: 0x%04X (%s)%n",
                pageOffset, pageType, pageTypeName(pageType));
            System.out.printf("  Prev: %s | Next: %s | LSN: %d%n",
                prevPage == 0xFFFFFFFF ? "NONE" : prevPage,
                nextPage == 0xFFFFFFFF ? "NONE" : nextPage,
                lsn);
            System.out.printf("  Data starts at offset: %d | Free space: %d bytes%n",
                FIL_PAGE_DATA, 16384 - FIL_PAGE_DATA - 8); // 8 = trailer
        }
    }

    static String pageTypeName(int type) {
        return switch (type) {
            case FIL_PAGE_INDEX -> "B-TREE NODE";
            case FIL_PAGE_TYPE_BLOB -> "BLOB/OVERFLOW";
            case FIL_PAGE_IBUF_BITMAP -> "IBUF BITMAP";
            default -> "OTHER(0x" + Integer.toHexString(type) + ")";
        };
    }

    public static void main(String[] args) throws Exception {
        String path = args.length > 0 ? args[0] : "synthetic.ibd";
        if (args.length == 0) {
            // Tạo file synthetic để demo offline (page #4 = B-tree root)
            try (RandomAccessFile raf = new RandomAccessFile(path, "rw")) {
                raf.setLength(16384L * 5);
                byte[] page = new byte[16384];
                ByteBuffer bb = ByteBuffer.wrap(page).order(ByteOrder.BIG_ENDIAN);
                bb.putInt(0, 0xDEADBEEF);
                bb.putInt(4, 4);
                bb.putInt(8, 0xFFFFFFFF);
                bb.putInt(12, 0xFFFFFFFF);
                bb.putLong(16, 12345678901L);
                bb.putShort(24, (short) 0x45BF);
                raf.seek(4L * 16384);
                raf.write(page);
                System.out.println("Synthetic page written: " + path);
            }
        }
        parsePage(path, 4);
    }
}
```

**Cách chạy & expected output (đã verify):**

```bash
javac InnoDBPageParser.java
java InnoDBPageParser
# Expected:
# Synthetic page written: synthetic.ibd
# Page #4 | Type: 0x45BF (B-TREE NODE)
#   Prev: NONE | Next: NONE | LSN: 12345678901
#   Data starts at offset: 38 | Free space: 16338 bytes

# Với .ibd thật (MySQL 8.0 file-per-table):
# java InnoDBPageParser /var/lib/mysql/ecommerce/orders.ibd
```

**Giải thích:** page number × 16384 = byte offset trong file. Header 38 bytes, trailer 8 bytes → free space = 16384 − 38 − 8 = 16338 bytes cho index records + page directory.

### Code 3 — Python: Simulate Buffer Pool LRU eviction (đã chạy verify)

**File: `bp_sim.py`**

```python
from collections import OrderedDict
import random
import time

class InnoDBBufferPoolSimulator:
    """
    Simulate InnoDB Buffer Pool with LRU + midpoint insertion.
    - New pages enter at midpoint (not head) to avoid one-shot reads
      evicting hot pages.
    - 'old' sublist: pages not accessed recently.
    - 'new' sublist: pages accessed at least once.
    """
    def __init__(self, pool_size_pages=8192, midpoint_pct=37):
        self.pool_size = pool_size_pages  # 128MB / 16KB = 8192 pages
        self.midpoint = int(pool_size_pages * midpoint_pct / 100)
        self.buffer = OrderedDict()
        self.free_list = list(range(pool_size_pages))
        self.stats = {'hits': 0, 'misses': 0, 'evictions': 0, 'disk_reads': 0}

    def read_page(self, page_id):
        if page_id in self.buffer:
            self.stats['hits'] += 1
            self.buffer.move_to_end(page_id)
            self.buffer[page_id]['accessed'] = time.time()
            return self.buffer[page_id]['data']
        else:
            self.stats['misses'] += 1
            self.stats['disk_reads'] += 1
            data = f'PAGE_{page_id}_DATA'.encode() * 100
            self._admit_page(page_id, data)
            return data

    def _admit_page(self, page_id, data):
        """Midpoint insertion: new pages enter at midpoint, not head."""
        if len(self.buffer) >= self.pool_size:
            evicted_id, _ = self.buffer.popitem(last=False)
            self.stats['evictions'] += 1
            self.free_list.append(evicted_id)

        slot = self.free_list.pop() if self.free_list else 0
        self.buffer[page_id] = {
            'slot': slot,
            'data': data,
            'dirty': False,
            'accessed': time.time()
        }
        # Insert at midpoint position (approximate)
        target_pos = len(self.buffer) - self.midpoint
        if target_pos > 0:
            for _ in range(target_pos):
                self.buffer.move_to_end(page_id, last=False)

    def write_page(self, page_id, data):
        if page_id in self.buffer:
            self.buffer[page_id]['dirty'] = True
            self.buffer[page_id]['data'] = data
        else:
            self._admit_page(page_id, data)
            self.buffer[page_id]['dirty'] = True

    def get_stats(self):
        total = self.stats['hits'] + self.stats['misses']
        hit_ratio = (self.stats['hits'] / total * 100) if total > 0 else 0
        dirty_count = sum(1 for p in self.buffer.values() if p['dirty'])
        return {
            'hit_ratio_pct': round(hit_ratio, 2),
            'pool_usage': f"{len(self.buffer)}/{self.pool_size} pages",
            'dirty_pages': dirty_count,
            'disk_reads': self.stats['disk_reads'],
            'evictions': self.stats['evictions']
        }

# === Scenario 1: 50GB dataset, 128MB buffer pool, random access ===
random.seed(42)
pool = InnoDBBufferPoolSimulator(pool_size_pages=8192)
total_pages_in_db = 50 * 1024 * 1024 * 1024 // 16384  # ~3.2M pages
for i in range(10000):
    page_id = random.randint(0, total_pages_in_db - 1)
    pool.read_page(page_id)

print("=== Buffer Pool Stats (128MB pool, 50GB data) ===")
for k, v in pool.get_stats().items():
    print(f"  {k}: {v}")
print("\nProblem: hit_ratio < 50% means most reads go to disk!")
print("Solution: Increase innodb_buffer_pool_size to 70% of RAM")

# === Scenario 2: hot working set fit trong pool ===
random.seed(7)
pool2 = InnoDBBufferPoolSimulator(pool_size_pages=8192)
hot_pages = list(range(0, 5000))  # hot set fits in pool
for i in range(10000):
    if random.random() < 0.9:
        page_id = random.choice(hot_pages)
    else:
        page_id = random.randint(0, total_pages_in_db - 1)
    pool2.read_page(page_id)
print("\n=== Hot working set (90% access to 5000 hot pages) ===")
for k, v in pool2.get_stats().items():
    print(f"  {k}: {v}")
```

**Cách chạy & expected output (đã verify bằng `python3 bp_sim.py`):**

```
=== Buffer Pool Stats (128MB pool, 50GB data) ===
  hit_ratio_pct: 0.1
  pool_usage: 8192/8192 pages
  dirty_pages: 0
  disk_reads: 9990
  evictions: 1798

Problem: hit_ratio < 50% means most reads go to disk!
Solution: Increase innodb_buffer_pool_size to 70% of RAM

=== Hot working set (90% access to 5000 hot pages) ===
  hit_ratio_pct: 48.71
  pool_usage: 5129/8192 pages
  dirty_pages: 0
  disk_reads: 5129
  evictions: 0
```

**Nhận xét:** Scenario 1 — truy vấn ngẫu nhiên trên 3.2M pages với pool 8K pages → hit ratio ~0.1%, gần như mọi read chạm disk. Scenario 2 — 90% access tập trung vào 5,000 hot pages (fit trong pool) → hit ratio 48.7% sau 10,000 lượt (vẫn còn cold misses, nhưng **0 evictions** — hot pages không bị đẩy ra). Đây chính là bài toán working set.

---

## PART 4 — First Principles

### 4.1 Tablespace = Logical container of pages

InnoDB tổ chức storage thành tablespaces. Mỗi table (file-per-table mode) có `.ibd` file riêng = 1 tablespace. System tablespace (`ibdata1`) chứa undo logs (pre-8.0), change buffer, doublewrite buffer. **Page là đơn vị I/O nhỏ nhất = 16KB** (mặc định). Mọi read/write đều ở page granularity, không phải row.

**First principle:** Disk I/O là expensive (~100µs cho SSD random read). Group data vào 16KB pages để amortize seek cost. Khi read 1 row, InnoDB đọc cả 16KB page vào buffer pool — đây là lý do "đọc 1 dòng nhưng tốn 16KB I/O".

### 4.2 Page = 16KB unit with 38-byte header + 8-byte trailer

Mỗi page có: FIL header (38 bytes: checksum, LSN, prev/next page pointers), page-specific data (index records, overflow pages), FIL trailer (8 bytes: checksum verification). Page types: INDEX (0x45BF, B-tree node), BLOB (overflow), IBUF_BITMAP (change buffer metadata).

**First principle:** Checksum ở header + trailer đảm bảo crash recovery: nếu page corrupt (partial write), InnoDB detect qua checksum mismatch và refuse to load — dữ liệu hỏng không bao giờ bị serving cho application.

### 4.3 Buffer Pool = In-memory cache of pages

Buffer Pool cache pages từ disk để tránh repeated I/O. Architecture: LRU list (ordered by access time), free list (unused slots), flush list (dirty pages ordered by oldest_modification LSN). Khi read page: check buffer pool → hit: return immediately; miss: read from disk, insert into buffer pool.

**First principle:** DRAM access = 100ns, SSD random read = 100µs (**1000x slower**). Buffer Pool bridge gap bằng cách keep hot pages in memory. Target: hit ratio > 99%. Một hit ratio 99% nghĩa là giảm 100x số lần chạm disk.

### 4.4 Adaptive Hash Index = B-tree → hash table shortcut

B-tree lookup: O(log N) = 3-4 page accesses cho 1M rows. AHI build hash table trên frequently-accessed B-tree pages: `hash(index_columns) → page_pointer`. Lookup: O(1) = 1 memory access. AHI tự động build khi detect "hot" index pattern (same index searched repeatedly).

**First principle:** Hash lookup O(1) vs B-tree O(log N). Trade-off: AHI tốn memory cho hash table + overhead maintain consistency khi B-tree update. Bật cho read-heavy workloads, tắt cho write-heavy. AHI là *adaptive* — InnoDB tự quyết định dựa trên observed access pattern, không cần config trước.

---

## PART 5 — Deep Technical Exploration

### 5.1 Tablespace Types & File Layout

InnoDB 8.0 có 4 loại tablespace:

1. **System tablespace** (`ibdata1`): chứa undo logs (pre-8.0), change buffer, doublewrite buffer, internal dictionary. Default 10MB, auto-extend.

2. **File-per-table tablespace** (`.ibd`): mỗi InnoDB table có 1 `.ibd` file riêng. Enable bởi `innodb_file_per_table=1` (default ON từ MySQL 5.6). Advantage: có thể `OPTIMIZE TABLE` để reclaim space, move table sang disk khác bằng transportable tablespace.

3. **General tablespace**: tạo bằng `CREATE TABLESPACE ts_name ADD DATAFILE 'ts.ibd'`. Multiple tables share 1 tablespace. Useful cho grouping related tables.

4. **Undo tablespace** (MySQL 8.0+): tách undo logs ra file riêng. `CREATE UNDO TABLESPACE undo_ts ADD DATAFILE 'undo_001.ibd'`. Advantage: manage undo space độc lập, không ảnh hưởng system tablespace.

**Page structure chi tiết** (16KB = 16,384 bytes):

```
Offset  Size  Field
0       4     FIL_PAGE_SPACE_OR_CHKSUM (checksum)
4       4     FIL_PAGE_OFFSET (page number)
8       4     FIL_PAGE_PREV (previous page in linked list)
12      4     FIL_PAGE_NEXT (next page in linked list)
16      8     FIL_PAGE_LSN (log sequence number)
24      2     FIL_PAGE_TYPE (page type: 0x45BF = INDEX)
26      4     FIL_PAGE_FILE_FLUSH_LSN (only page 0)
34      4     FIL_PAGE_ARCH_LOG_NO_OR_SPACE_ID
38      ...   Page-specific data (index records, etc.)
16376   8     FIL_PAGE trailer (checksum verification)
```

**Index page internal structure** (cho `FIL_PAGE_TYPE = INDEX`):
- Page header (56 bytes): n_recs, heap_top, garbage bytes, etc.
- Index records: compact row format (7 bytes overhead per row: null flags + variable-length offsets).
- Page directory: array of offsets to 'slot' records (mỗi 8th record), giúp binary search trong page O(log 8) = 3 comparisons thay vì linear scan.

### 5.2 Buffer Pool Architecture

Buffer Pool quản lý bởi `buf_pool_t` struct. Kích thước: `innodb_buffer_pool_size` (default 128MB, recommend 70-80% RAM cho dedicated DB server).

**Lists trong Buffer Pool:**

1. **Free list**: unused page frames. Khi cần load page từ disk mà buffer full → evict từ LRU tail.

2. **LRU list** (Least Recently Used): ordered doubly-linked list. Head = most recently used, tail = least recently used.
   - **Midpoint insertion strategy**: new pages insert at 37% position (`innodb_old_blocks_pct=37`), không phải head. Reason: tránh 'one-shot read' (full table scan) đẩy hot pages ra khỏi buffer.
   - **Old sublist**: pages chưa được re-access. Sau `innodb_old_blocks_time` (default 1000ms), nếu được access → promote to 'new' sublist.
   - **New sublist**: hot pages. Evict từ old sublist trước.

3. **Flush list**: dirty pages ordered by `oldest_modification` LSN. Background threads (`innodb_page_cleaners` = 4 default) flush dirty pages to disk. Checkpoint LSN = oldest LSN in flush list → crash recovery chỉ cần redo logs từ checkpoint.

4. **Partitioned buffer pool** (`innodb_buffer_pool_instances`): chia buffer pool thành N instances (default 8 nếu pool >= 1GB). Mỗi instance có riêng LRU list, free list, flush list. Reduce mutex contention cho concurrent access.

**Page access flow:**

```
SELECT query → parse → optimizer → execution plan
  → access index page:
    1. buf_page_get(page_id): check buffer pool hash table
    2. Hit: return page frame, update LRU position
    3. Miss: allocate page frame (from free list or LRU eviction)
       → read 16KB from disk (1 I/O operation)
       → insert into buffer pool at midpoint
       → return page frame
```

**Key metrics:**
- `Innodb_buffer_pool_read_requests`: logical reads (from memory)
- `Innodb_buffer_pool_reads`: physical reads (from disk)
- Hit ratio = (1 − physical/logical) × 100. Target: > 99%.
- `Innodb_buffer_pool_pages_dirty`: số dirty pages. Nếu > 75% total → tăng `innodb_io_capacity`.

### 5.3 Adaptive Hash Index (AHI)

AHI là in-memory hash table build trên B-tree index pages. Mục tiêu: convert frequent B-tree lookups (O(log N)) thành hash lookups (O(1)).

**Khi nào InnoDB build AHI:**
- Index page được access theo same pattern nhiều lần (same search columns, same values).
- InnoDB track 'hot' pages: nếu 1 index page được search 100+ lần với same pattern → build hash entry.
- Hash key = concatenation of index fields. Hash value = pointer to page + record offset.

**Lookup flow với AHI:**

```
SELECT * FROM orders WHERE user_id = 12345
  → AHI enabled? YES
  → hash(user_id=12345) → bucket #4521
  → bucket chain: found (user_id=12345, page_id=452, record_offset=128)
  → access buffer pool page #452 directly
  → return record at offset 128
  → Total: 1 hash lookup + 1 memory access (no B-tree traversal)
```

**Trade-offs:**
- **Pros**: Point queries (`WHERE col = value`) nhanh hơn 20-30%. Range queries (`WHERE col BETWEEN x AND y`) không dùng AHI.
- **Cons**: Write-heavy workloads (INSERT/UPDATE/DELETE) phải update AHI → overhead. AHI tốn memory (default 1/64 of buffer pool).
- **When to disable**: `SET GLOBAL innodb_adaptive_hash_index = 0` cho OLTP với nhiều writes, hoặc khi AHI contention cao (check `SHOW ENGINE INNODB STATUS` → 'Adaptive Hash Index' section).

**AHI partitioning** (MySQL 8.0): `innodb_adaptive_hash_index_parts = 8` (default). Chia AHI thành 8 partitions, mỗi partition có riêng latch. Reduce contention cho multi-core systems.

### 5.4 Row Formats & Storage

InnoDB lưu rows trong index pages (clustered index = PRIMARY KEY). Row format:

**COMPACT format:**
```
| var_len_offsets (2 bytes * N_var_cols) | null_flags (1 bit per nullable col) |
| hidden_cols (6 bytes trx_id + 7 bytes roll_ptr + 6 bytes row_id if no PK) |
| col1_data | col2_data | ... |
```
- Variable-length columns (VARCHAR, TEXT): offset array ở đầu row.
- NULL columns: 1 bit trong null_flags, không tốn space cho data.
- Trailing spaces trimmed cho CHAR columns.

**DYNAMIC format** (default từ MySQL 5.7):
- Same as COMPACT nhưng tối ưu storage cho VARCHAR/TEXT/BLOB.
- Nếu row < 40 bytes → store inline.
- Nếu row >= 40 bytes → store 20 bytes inline + rest trong overflow pages.
- Avoids fragmentation khi UPDATE tăng kích thước row.

**Overflow pages** (cho TEXT/BLOB > 40 bytes inline):
- BLOB pointer (20 bytes) trong row → trỏ đến overflow page chain.
- Overflow page: 16KB, chứa BLOB data + next_page pointer.
- Read BLOB: follow chain (linked list) → sequential I/O.

**Row size limit**: max 16KB (page size) − ~200 bytes (page header) ≈ 16KB per row. Nếu row > limit → overflow pages.

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — InnoDB Storage Hierarchy

```mermaid
graph TD
    A[Database] --> B[Tablespace<br/>ibdata1 / .ibd files]
    B --> C[Segment<br/>B-tree / rollback / overflow]
    C --> D[Extent<br/>64 contiguous pages = 1MB]
    D --> E[Page<br/>16KB unit of I/O]
    E --> F[Row<br/>compact/dynamic format]

    style A fill:#e1f5ff
    style E fill:#fff4e1,stroke:#f90,stroke-width:3px
    style F fill:#f0f0f0
```

### Diagram 2 — Buffer Pool LRU with Midpoint Insertion

```mermaid
graph LR
    subgraph BufferPool[Buffer Pool 128MB]
        direction LR
        A[Head<br/>MRU] --> B[New Sublist<br/>hot pages] --> C[Midpoint<br/>37%] --> D[Old Sublist<br/>cold pages] --> E[Tail<br/>LRU]
    end

    F[New Page Read] -->|insert at midpoint| C
    G[Page Accessed] -->|promote to head| A
    H[Buffer Full] -->|evict from tail| E
    I[Background Flush] -->|write dirty pages| J[Disk]

    style C fill:#ffeb3b,stroke:#f90,stroke-width:3px
    style E fill:#ffcdd2
```

### Diagram 3 — Adaptive Hash Index Lookup

```mermaid
sequenceDiagram
    participant Q as Query
    participant AHI as Adaptive Hash Index
    participant BP as Buffer Pool
    participant BT as B-tree Index
    participant D as Disk

    Q->>AHI: hash(user_id=12345)
    alt AHI Hit
        AHI-->>Q: page_id=452, offset=128
        Q->>BP: get page #452
        BP-->>Q: record at offset 128
        Note over Q,D: 1 hash + 1 memory access = O(1)
    else AHI Miss
        AHI-->>Q: not found
        Q->>BT: B-tree lookup
        BT->>BP: get root page
        BP-->>BT: page #4
        BT->>BP: get level-1 page
        BP-->>BT: page #45
        BT->>BP: get leaf page
        BP-->>BT: page #452
        BT-->>Q: record
        Note over Q,D: 3-4 page accesses = O(log N)
    end
```

---

## PART 7 — Real-World Engineering

### Scenario 1 — E-commerce 50GB, 8GB RAM, hit ratio 47%

**Problem:** Query chậm vì buffer pool quá nhỏ (128MB default) so với 50GB data. Working set > buffer pool → constant evictions.

**Solution:** Tăng `innodb_buffer_pool_size = 5G` (70% RAM). MySQL 8.0+ hỗ trợ online resize. Monitor hit ratio: target > 99%.

```sql
-- Check current buffer pool size
SELECT variable_name, variable_value/1024/1024 AS size_mb
FROM performance_schema.global_variables
WHERE variable_name = 'innodb_buffer_pool_size';

-- Resize online (MySQL 8.0+)
SET GLOBAL innodb_buffer_pool_size = 5368709120;  -- 5GB

-- Monitor resize progress
SELECT * FROM INFORMATION_SCHEMA.INNODB_BUFFER_POOL_STATS;
```

### Scenario 2 — High write workload: dirty pages backlog

**Problem:** Dirty pages accumulate faster than flush threads can write. Checkpoint age tăng → crash recovery time tăng. `Innodb_buffer_pool_pages_dirty` > 75% total.

**Solution:** Tăng `innodb_io_capacity` (default 200 IOPS) lên 2000-4000 cho SSD. Tăng `innodb_page_cleaners` (default 4) lên 8. Consider `innodb_flush_method = O_DIRECT` để avoid double buffering với OS cache.

```sql
-- Check I/O capacity
SELECT variable_name, variable_value
FROM performance_schema.global_variables
WHERE variable_name IN (
  'innodb_io_capacity',
  'innodb_io_capacity_max',
  'innodb_page_cleaners',
  'innodb_flush_method'
);

-- Optimize for SSD
SET GLOBAL innodb_io_capacity = 2000;
SET GLOBAL innodb_io_capacity_max = 4000;
SET GLOBAL innodb_page_cleaners = 8;
```

### Scenario 3 — Point query latency: 5ms thay vì <1ms

**Problem:** B-tree lookup cho PRIMARY KEY mất 3-4 page accesses. Với buffer pool miss → disk read 100µs × 3 + overhead = 5ms.

**Solution:** Enable AHI: `SET GLOBAL innodb_adaptive_hash_index = 1`. Monitor AHI effectiveness qua `SHOW ENGINE INNODB STATUS`. Nếu hash hit rate > 50% → AHI helping. Nếu < 10% → workload không suitable (range queries dominate).

```sql
-- Check AHI status
SHOW ENGINE INNODB STATUS\G
-- Look for:
-- Adaptive Hash Index
--   Hash table size: 2676479
--   Hash searches: 1234567 (fast) + 89012 (slow)
--   Hit rate: 1234567 / (1234567 + 89012) = 93%
```

---

## PART 8 — Failure Scenarios

### 1. Buffer pool too small → constant evictions

**Triệu chứng:** Hit ratio < 90%, `Innodb_buffer_pool_pages_free` = 0, query latency spike mỗi vài giây.

**Root cause:** Working set (hot data) > buffer pool size. LRU eviction không kịp → read từ disk liên tục.

**Fix:**

```sql
SET GLOBAL innodb_buffer_pool_size = 8589934592;  -- 8GB = 70% RAM 12GB
```

Nếu RAM không đủ → consider read replicas, partitioning, hoặc application-level caching (Redis).

**Prevention:** Monitor hit ratio với Prometheus + Grafana. Alert nếu hit ratio < 95% trong 5 phút.

### 2. Tablespace fragmentation sau DELETE/UPDATE

**Triệu chứng:** `.ibd` file size không giảm sau DELETE 1M rows. `DATA_FREE` trong `INFORMATION_SCHEMA.TABLES` cao.

**Root cause:** InnoDB không reclaim space tự động. Deleted rows để lại 'holes' trong pages. UPDATE tăng row size → row moved to new page, old space wasted.

**Fix:**

```sql
ALTER TABLE orders ENGINE=InnoDB;  -- online từ MySQL 8.0.12
-- Hoặc:
OPTIMIZE TABLE orders;
```

Rebuild table, reclaim space. Downtime: proportional to table size (10GB ~ 5-10 phút).

**Prevention:** Dùng `innodb_file_per_table=1` (default). Schedule OPTIMIZE TABLE hàng tháng cho tables có nhiều DELETE/UPDATE.

### 3. AHI contention trên multi-core system

**Triệu chứng:** CPU high nhưng throughput thấp. `SHOW ENGINE INNODB STATUS` → 'Adaptive Hash Index' section shows high 'mutex waits'.

**Root cause:** AHI dùng single mutex (pre-8.0) hoặc 8 partitions (8.0+). High concurrent point queries → lock contention.

**Fix:**

```sql
SET GLOBAL innodb_adaptive_hash_index_parts = 32;  -- max 64
-- Hoặc disable nếu workload không benefit:
SET GLOBAL innodb_adaptive_hash_index = 0;
```

**Prevention:** Benchmark với AHI on/off trước production. Monitor AHI hit rate: nếu < 20% → disable.

### 4. Dirty pages backlog → crash recovery time tăng

**Triệu chứng:** `Innodb_buffer_pool_pages_dirty` > 50% total. Checkpoint age > 1GB.

**Root cause:** Write rate > flush rate. `innodb_io_capacity` quá thấp cho disk speed. Background page cleaners không kịp flush.

**Fix:**

```sql
SET GLOBAL innodb_io_capacity = 20000;      -- NVMe
SET GLOBAL innodb_io_capacity_max = 40000;
SET GLOBAL innodb_page_cleaners = 16;
```

Check `innodb_flush_method = O_DIRECT` để avoid OS cache double buffering.

**Prevention:** Monitor checkpoint age. Alert nếu > 1GB. Tune `innodb_io_capacity` dựa trên disk benchmark (fio).

---

## PART 9 — Engineering Trade-offs (Bảng)

### Buffer Pool Size

| Tiêu chí | Small (128MB default) | Large (70-80% RAM) |
|---|---|---|
| Memory usage | Thấp, leave RAM for OS/app | Cao, chiếm phần lớn RAM |
| Hit ratio | < 50% cho large datasets | > 99% |
| Disk I/O | Constant, wear cao | Giảm mạnh |
| Risk | Constant evictions | OOM killer nếu misconfig |
| Dùng cho | Dev/local, tiny dataset | Dedicated DB server |

**Recommendation:** Dedicated DB server: 70-80% RAM. Shared server: 50% RAM + monitor.

### Adaptive Hash Index

| Tiêu chí | Enabled (default) | Disabled |
|---|---|---|
| Point queries | 20-30% nhanh hơn (O(1)) | Chậm hơn 20-30% |
| Write overhead | Có (maintain hash table) | Không |
| Memory | 1/64 buffer pool | Không tốn |
| Contention | Có thể cao trên multi-core | Không |
| Dùng cho | Read-heavy OLTP (80% SELECT) | Write-heavy (50%+ writes) |

**Recommendation:** Read-heavy OLTP: enable. Write-heavy: disable. Hybrid: benchmark A/B test.

### Tablespace Strategy

| Tiêu chí | File-per-table (default) | General tablespace |
|---|---|---|
| Management | Independent per table | Group related tables |
| OPTIMIZE TABLE | Có, reclaim space riêng | Không individual |
| Transportable | Dễ move table | Khó move từng table |
| Filesystem overhead | Nhiều .ibd (10k+ files OK) | Fewer files |
| Dùng cho | Default, < 10k tables | 10k+ tables, grouping |

### Flush Method

| Tiêu chí | O_DIRECT (Linux default) | fsync (macOS/Windows) |
|---|---|---|
| OS page cache | Bypass, avoid double buffering | Dùng, read có thể nhanh hơn |
| RAM usage | Không waste RAM cho cache | Double buffering waste RAM |
| I/O predictability | Cao | Thấp hơn |
| Alignment | Requires aligned I/O | Đơn giản hơn |
| Dùng cho | Linux production | Dev macOS/Windows |

---

## PART 10 — Hands-on Labs

### Lab 66.1 — Buffer Pool Tuning & Hit Ratio Optimization (45 phút)

**Mục tiêu:** Tối ưu buffer pool size để đạt hit ratio > 99% cho 50GB dataset.

**Setup:**

```bash
# MySQL 8.0 với 50GB data (sysbench oltp_large), 8GB RAM
mysql -u root -p -e "CREATE DATABASE ecommerce;"

# Check initial buffer pool size
mysql -u root -p -e "SHOW VARIABLES LIKE 'innodb_buffer_pool_size';"
# Output: 134217728 (128MB default)
```

**Steps:**

1. **Baseline measurement** — chạy benchmark với default buffer pool (128MB):

```sql
SELECT
  (1 - (
    (SELECT variable_value FROM performance_schema.global_status WHERE variable_name='Innodb_buffer_pool_reads')
    /
    (SELECT variable_value FROM performance_schema.global_status WHERE variable_name='Innodb_buffer_pool_read_requests')
  )) * 100 AS hit_ratio_pct;
-- Expected: ~45-55% (problematic)
```

2. **Increase buffer pool to 5GB** (70% RAM):

```sql
SET GLOBAL innodb_buffer_pool_size = 5368709120;
SELECT * FROM INFORMATION_SCHEMA.INNODB_BUFFER_POOL_STATS;
-- Wait until POOL_SIZE matches target
```

3. **Re-run benchmark** và verify hit ratio mới.

4. **Analyze buffer pool usage:**

```sql
SELECT PAGE_TYPE, COUNT(*) AS page_count
FROM INFORMATION_SCHEMA.INNODB_BUFFER_PAGE
GROUP BY PAGE_TYPE
ORDER BY page_count DESC;

SELECT TABLE_NAME, COUNT(*) AS pages,
  SUM(DATA_SIZE)/1024/1024 AS data_mb
FROM INFORMATION_SCHEMA.INNODB_BUFFER_PAGE
WHERE TABLE_NAME IS NOT NULL
GROUP BY TABLE_NAME
ORDER BY pages DESC LIMIT 10;
```

**Acceptance criteria:**

1. ✅ Hit ratio tăng từ < 60% lên > 99% sau khi tăng buffer pool.
2. ✅ Avg query latency giảm > 5x (từ 50ms xuống < 10ms).
3. ✅ TPS tăng > 3x (từ 500 lên > 1500).
4. ✅ Buffer pool usage shows hot tables cached (top 3 tables = 80% buffer pool).

### Lab 66.2 — Adaptive Hash Index Benchmark: On vs Off (40 phút)

**Mục tiêu:** Đo impact của AHI cho point queries vs range queries.

**Setup:**

```sql
CREATE TABLE orders (
  id BIGINT PRIMARY KEY,
  user_id INT NOT NULL,
  amount DECIMAL(10,2),
  created_at DATETIME,
  INDEX idx_user (user_id),
  INDEX idx_date (created_at)
) ENGINE=InnoDB;

-- Insert 10M rows (dùng sequence table hoặc stored procedure)
```

**Steps:**

1. **Benchmark point queries với AHI ON:**

```sql
SET GLOBAL innodb_adaptive_hash_index = 1;
```

```python
import mysql.connector, time, random

conn = mysql.connector.connect(host='localhost', user='root',
                               password='xxx', database='ecommerce')
cursor = conn.cursor()
start = time.time()
for i in range(100000):
    user_id = random.randint(1, 100000)
    cursor.execute("SELECT * FROM orders WHERE user_id = %s LIMIT 1", (user_id,))
    cursor.fetchall()
elapsed = time.time() - start
print(f"AHI ON: 100k queries in {elapsed:.2f}s = {100000/elapsed:.0f} QPS")
# Expected: ~8000-12000 QPS
```

2. **Disable AHI và re-run:**

```sql
SET GLOBAL innodb_adaptive_hash_index = 0;
-- Wait 10s for AHI to clear
```

Re-run Python benchmark. Expected: ~6000-9000 QPS (20-30% slower).

3. **Benchmark range queries** (AHI không help):

```python
start = time.time()
for i in range(10000):
    cursor.execute(
        "SELECT * FROM orders WHERE created_at BETWEEN %s AND %s",
        ('2025-01-01', '2025-01-31'))
    cursor.fetchall()
elapsed = time.time() - start
print(f"Range queries: 10k in {elapsed:.2f}s = {10000/elapsed:.0f} QPS")
# Expected: AHI ON vs OFF similar (no significant difference)
```

4. **Check AHI statistics:**

```sql
SHOW ENGINE INNODB STATUS\G
-- Look for:
-- Adaptive Hash Index
--   Hash table size: 2676479
--   Hash searches: 98765 (fast path)
--   Hash searches: 1234 (slow path - B-tree fallback)
--   Hit rate: 98765 / (98765 + 1234) = 98.8%
```

**Acceptance criteria:**

1. ✅ Point queries: AHI ON nhanh hơn 20-30% so với OFF.
2. ✅ Range queries: AHI ON vs OFF similar performance (no significant difference).
3. ✅ AHI hit rate > 90% cho workload với nhiều point queries.
4. ✅ Giải thích được khi nào enable/disable AHI dựa trên workload pattern.

### Lab 66.3 — Tablespace Fragmentation Analysis & Recovery (30 phút)

**Mục tiêu:** Đo fragmentation sau DELETE/UPDATE và reclaim space bằng OPTIMIZE TABLE.

**Setup:**

```sql
CREATE TABLE logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  message TEXT,
  created_at DATETIME DEFAULT NOW()
) ENGINE=InnoDB;

-- Insert 1M rows
INSERT INTO logs (message)
SELECT REPEAT('x', 500)
FROM seq_1_to_1000000;  -- seq_1_to_1000000: sequence engine hoặc loop

SELECT TABLE_NAME,
  ROUND(DATA_LENGTH/1024/1024, 2) AS data_mb,
  ROUND(INDEX_LENGTH/1024/1024, 2) AS index_mb,
  ROUND(DATA_FREE/1024/1024, 2) AS free_mb
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = 'ecommerce' AND TABLE_NAME = 'logs';
-- Expected: data_mb ~ 500, free_mb ~ 0
```

**Steps:**

1. **DELETE 50% rows:**

```sql
DELETE FROM logs WHERE id % 2 = 0;
-- Delete 500,000 rows

SELECT TABLE_NAME,
  ROUND(DATA_LENGTH/1024/1024, 2) AS data_mb,
  ROUND(DATA_FREE/1024/1024, 2) AS free_mb
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = 'ecommerce' AND TABLE_NAME = 'logs';
-- Expected: data_mb ~ 500 (unchanged!), free_mb ~ 250
```

Note: `.ibd` file size không giảm. `DATA_FREE` shows wasted space.

2. **Check physical file size:**

```bash
ls -lh /var/lib/mysql/ecommerce/logs.ibd
# Expected: ~500MB (same as before DELETE)
```

3. **OPTIMIZE TABLE để reclaim space:**

```sql
OPTIMIZE TABLE logs;
-- Hoặc: ALTER TABLE logs ENGINE=InnoDB;

SELECT TABLE_NAME,
  ROUND(DATA_LENGTH/1024/1024, 2) AS data_mb,
  ROUND(DATA_FREE/1024/1024, 2) AS free_mb
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = 'ecommerce' AND TABLE_NAME = 'logs';
-- Expected: data_mb ~ 250, free_mb ~ 0
```

```bash
ls -lh /var/lib/mysql/ecommerce/logs.ibd
# Expected: ~250MB (reduced by 50%)
```

4. **Estimate OPTIMIZE TABLE time:** 500MB table ~ 5-10s; 10GB table ~ 5-10 phút. Plan maintenance window accordingly.

**Acceptance criteria:**

1. ✅ Giải thích được tại sao DELETE không giảm `.ibd` file size.
2. ✅ `DATA_FREE` metric accurately reflect fragmentation.
3. ✅ OPTIMIZE TABLE reclaim space thành công (file size giảm).
4. ✅ Estimate được OPTIMIZE TABLE time dựa trên table size.

---

## PART 11 — Staff Engineer Perspective: Case Study

### Scaling InnoDB Storage cho Fintech Platform 10TB+

**Context:** Fintech company với 10TB transaction data, 500M transactions/day. MySQL cluster 3 nodes (1 primary + 2 replicas). Primary server: 64GB RAM, NVMe SSD 4TB. Problem: query latency P99 tăng từ 50ms lên 500ms sau 6 tháng. Buffer pool hit ratio drop từ 99% xuống 72%.

**Week 1 — Data collection:**

Monitor buffer pool stats cho thấy hit ratio 72%, dirty pages 80% of total, checkpoint age 5GB. Phân tích workload: 70% reads (point queries trên user_id), 30% writes (INSERT transactions). Table sizes: `transactions` = 8TB, `users` = 200GB, `accounts` = 50GB. Buffer pool: 45GB (70% RAM). Working set estimate: `users` + `accounts` + hot `transactions` (last 30 days) = 12TB.

Root cause identified:
1. Working set (12TB) >> buffer pool (45GB). Hot data không fit trong memory.
2. `transactions` table không partitioned → range query last 7 days phải touch nhiều partitions.
3. AHI disabled → point queries dùng B-tree (3-4 page accesses).
4. Dirty pages backlog: `innodb_io_capacity` = 200 (default) quá thấp cho NVMe (50,000 IOPS).

**Week 2 — Phase 1: Buffer pool & I/O tuning:**

```sql
SET GLOBAL innodb_io_capacity = 20000;
SET GLOBAL innodb_io_capacity_max = 40000;
SET GLOBAL innodb_page_cleaners = 16;
SET GLOBAL innodb_adaptive_hash_index = 1;
SET GLOBAL innodb_adaptive_hash_index_parts = 32;
```

Result: dirty pages giảm từ 80% xuống 15%, checkpoint age < 500MB. Hit ratio tăng lên 78% (still not enough).

**Week 3-4 — Phase 2: Tablespace partitioning:**

```sql
ALTER TABLE transactions PARTITION BY RANGE (TO_DAYS(created_at)) (
  PARTITION p202501 VALUES LESS THAN (TO_DAYS('2025-02-01')),
  PARTITION p202502 VALUES LESS THAN (TO_DAYS('2025-03-01')),
  PARTITION pmax VALUES LESS THAN MAXVALUE
);

-- Cold partitions (older than 1 year) → separate tablespace trên HDD
CREATE TABLESPACE cold_ts ADD DATAFILE '/mnt/hdd/cold_ts.ibd';
```

Result: hot data (last 30 days) = 1TB, fit trong buffer pool. Hit ratio tăng lên 95%.

**Week 5 — Phase 3: Read replica offload:**

Route 80% reads (reporting, analytics) đến 2 replicas. Primary chỉ handle 20% reads (point queries cho user dashboard) + 100% writes.

Result: primary buffer pool hit ratio 99.2%, P99 latency 45ms.

**Metrics after 3 months:**

| Metric | Trước | Sau |
|---|---|---|
| Buffer pool hit ratio | 72% | 99.2% |
| P99 query latency | 500ms | 45ms |
| TPS | 15,000 | 45,000 |
| Disk I/O | 30,000 IOPS | 8,000 IOPS |
| Crash recovery time | 15 phút | 30 giây |

**Key lessons:**

1. Buffer pool size phải match **working set**, không phải total data size. Partitioning giúp isolate hot data.
2. AHI effective cho point queries (70% workload), nhưng phải tune `innodb_adaptive_hash_index_parts` cho multi-core.
3. I/O capacity phải match disk capability. Default 200 IOPS OK cho HDD, nhưng wasteful cho NVMe (50,000 IOPS).
4. Read replicas không chỉ cho scalability mà còn cho buffer pool isolation: primary cache hot writes, replicas cache hot reads.

**Staff-level insight:** InnoDB storage internals không chỉ là 'set and forget' config. Phải continuous monitoring + tuning dựa trên workload evolution. Working set thay đổi theo thời gian (data growth, user behavior) → buffer pool strategy phải adapt. Partitioning + tablespace management là critical skills cho 10TB+ systems.

---

## PART 12 — Knowledge Assessment (5+3+2+1, KHÔNG đáp án)

### 5 câu trắc nghiệm

1. **InnoDB page size mặc định là bao nhiêu?**
   - A. 4KB
   - B. 8KB
   - C. 16KB
   - D. 32KB

2. **Buffer Pool LRU list dùng strategy nào để tránh one-shot reads evict hot pages?**
   - A. FIFO (First In First Out)
   - B. Midpoint insertion (new pages enter at 37% position)
   - C. Random eviction
   - D. MRU (Most Recently Used) eviction

3. **Adaptive Hash Index convert B-tree lookup từ O(log N) thành gì?**
   - A. O(1) hash lookup
   - B. O(N) linear scan
   - C. O(log log N) double logarithmic
   - D. O(sqrt(N)) square root

4. **File-per-table tablespace (.ibd) có advantage gì so với system tablespace (ibdata1)?**
   - A. Faster queries
   - B. Có thể OPTIMIZE TABLE để reclaim space
   - C. Smaller file size
   - D. Better compression

5. **Dirty pages trong buffer pool được flush bởi thành phần nào?**
   - A. User threads (mỗi query flush 1 page)
   - B. Background page cleaner threads
   - C. OS flush daemon
   - D. Redo log writer

### 3 câu ngắn

1. **DELETE rows trong InnoDB giảm `.ibd` file size ngay lập tức.** Đúng hay sai? Giải thích.

2. **Buffer pool hit ratio 99%** nghĩa là gì? Công thức tính?

3. **Adaptive Hash Index help cho range queries** (`WHERE col BETWEEN x AND y`)? Tại sao?

### 2 câu scenario

1. **E-commerce 10TB data, 8GB RAM, workload 70% point queries (user_id), 20% range queries (date), 10% writes.** Thiết kế tablespace strategy, partitioning, buffer pool tuning, AHI configuration để hit ratio > 99%.

2. **Server NVMe, dirty pages 80% total, checkpoint age 5GB, crash recovery 15 phút.** Chẩn đoán root cause và đề xuất fix cụ thể với tham số.

### 1 câu mở (Staff)

**Design tablespace strategy cho fintech 10TB+, 64GB RAM, 500M transactions/day:**

- Working set estimate thế nào?
- Partitioning strategy (hot/warm/cold)?
- Buffer pool sizing và instances?
- AHI on/off, partition count?
- I/O capacity, page cleaners, flush method?
- Read replica role?
- Monitoring metrics và alert thresholds?
- Nêu trade-off từng quyết định.

---

## PART 13 — Flashcards (≥5)

1. **Front:** InnoDB page size?
   **Back:** 16KB (mặc định). Đơn vị I/O nhỏ nhất. Mọi read/write ở page granularity.

2. **Front:** Buffer Pool hit ratio target?
   **Back:** > 99%. Nếu < 95% → tăng `innodb_buffer_pool_size` hoặc optimize queries.

3. **Front:** Midpoint insertion strategy?
   **Back:** New pages enter buffer pool at 37% position (not head). Prevents one-shot reads (full table scan) từ evicting hot pages.

4. **Front:** Adaptive Hash Index benefit?
   **Back:** Convert B-tree lookup O(log N) thành hash lookup O(1). 20-30% faster cho point queries. Không help cho range queries.

5. **Front:** File-per-table advantage?
   **Back:** Mỗi table có riêng `.ibd` file. Có thể OPTIMIZE TABLE để reclaim space, transportable tablespace.

6. **Front:** Dirty pages flush mechanism?
   **Back:** Background page cleaner threads (default 4). Flush dirty pages to disk, ordered by `oldest_modification` LSN.

7. **Front:** Checkpoint age impact?
   **Back:** Checkpoint age cao → crash recovery time lâu. Target: < 1GB. Tune `innodb_io_capacity` để minimize.

8. **Front:** When to disable AHI?
   **Back:** Write-heavy workload (50%+ writes), range queries dominate, AHI contention cao (mutex waits), hoặc AHI hit rate < 20%.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt luận điểm chính

1. **InnoDB storage hierarchy:** tablespace → segment → extent → page (16KB) → row. Page là đơn vị I/O nhỏ nhất — read 1 row vẫn tốn 16KB I/O.
2. **Buffer Pool cache pages trong memory.** Architecture: LRU list (midpoint insertion 37%), free list, flush list (dirty pages theo LSN). Target: hit ratio > 99%.
3. **Adaptive Hash Index** build hash table trên hot B-tree pages. Point queries O(1) thay vì O(log N). Enable cho read-heavy, disable cho write-heavy.
4. **Tablespace types:** system (ibdata1), file-per-table (.ibd), general, undo. File-per-table default, allow OPTIMIZE TABLE reclaim space.
5. **Tuning parameters:** `innodb_buffer_pool_size` (70-80% RAM), `innodb_io_capacity` (match disk IOPS), `innodb_adaptive_hash_index` (benchmark on/off), `innodb_adaptive_hash_index_parts` (8-32 cho multi-core).
6. **Failure scenarios:** buffer pool too small → constant evictions; tablespace fragmentation → OPTIMIZE TABLE; AHI contention → increase parts or disable; dirty pages backlog → increase io_capacity + page_cleaners.
7. **Staff-level:** design tablespace layout cho 10TB+ systems. Partition by time (hot/warm/cold), isolate hot data, read replicas cho workload separation.

### Completion Checklist

- [ ] Chạy được Lab 66.1–66.3 với mọi acceptance criterion.
- [ ] Parse được page header bằng Java parser (synthetic hoặc `.ibd` thật).
- [ ] Chạy được Python buffer pool simulator, giải thích được 2 scenario hit ratio.
- [ ] Tự giải thích được 8 flashcards cho người khác.
- [ ] Thiết kế được buffer pool + AHI + partitioning cho workload cụ thể.

### Đến Lesson 67

Storage internals (page, buffer pool, AHI) đã ổn → concurrency: MVCC, undo/redo interplay, gap lock. Bài 67 sẽ dùng chính những page đã cache trong buffer pool làm battleground cho transaction isolation.

---

**Metadata**

- Tags: innodb, buffer-pool, tablespace, page-structure, adaptive-hash-index, storage-internals, mysql-internals
- Prerequisites: lesson_65
- Estimated time: 90 phút
- Difficulty: Senior → Staff
