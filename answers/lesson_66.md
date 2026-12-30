# Answer Key – Lesson 66: InnoDB Storage Internals — Tablespace, Page Structure, Buffer Pool, Adaptive Hash Index

**Stage 05 | Module: Database Internals | Lesson 66**
**Nguồn:** `lessons/stage-05/lesson_66.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + PART 10 (labs) + câu tự kiểm
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu trắc nghiệm (5 câu, chọn 1)

#### Câu 1: InnoDB page size mặc định là bao nhiêu?

**Đáp án: C. 16KB**

**Giải thích:**
- PART 4.1 / PART 5.1: Page là đơn vị I/O nhỏ nhất, mặc định **16KB = 16,384 bytes**.
- Mọi read/write đều ở page granularity — đọc 1 row vẫn tốn 16KB I/O (PART 4.1 first principle).
- A (4KB), B (8KB), D (32KB) là page size khác MySQL hỗ trợ qua `innodb_page_size` nhưng KHÔNG phải mặc định.
- Liên hệ thực tế: 50GB data ≈ 3.2M pages (50×1024³ / 16384); buffer pool 128MB = 8,192 pages (PART 2 số liệu).

---

#### Câu 2: Buffer Pool LRU list dùng strategy nào để tránh one-shot reads evict hot pages?

**Đáp án: B. Midpoint insertion (new pages enter at 37% position)**

**Giải thích:**
- PART 5.2: New pages insert tại vị trí **37%** (`innodb_old_blocks_pct=37`), không phải head.
- Lý do: full table scan (one-shot read) sẽ đọc hàng nghìn page một lần; nếu insert ở head, các page này đẩy hot pages ra ngay → hit ratio sụp.
- Với midpoint: page mới vào "old sublist"; nếu chỉ đọc 1 lần rồi bỏ → bị evict trước; nếu re-access sau `innodb_old_blocks_time` (1000ms) → promote lên "new sublist" (hot).
- A sai: FIFO không phân biệt tần suất truy cập.
- C sai: Random eviction không bảo vệ hot set.
- D sai: MRU evict head (page vừa dùng) — ngược logic cache.

---

#### Câu 3: Adaptive Hash Index convert B-tree lookup từ O(log N) thành gì?

**Đáp án: A. O(1) hash lookup**

**Giải thích:**
- PART 4.4 / PART 5.3: AHI build hash table trên hot B-tree pages: `hash(index_columns) → page_pointer`.
- Lookup flow: `hash(user_id)` → bucket → page_id + record_offset → 1 memory access = **O(1)**.
- B-tree truyền thống: 3–4 page accesses (root → internal → leaf) = O(log N) cho 1M rows.
- B, C, D không phải complexity của hash lookup hay B-tree trong InnoDB.

---

#### Câu 4: File-per-table tablespace (.ibd) có advantage gì so với system tablespace (ibdata1)?

**Đáp án: B. Có thể OPTIMIZE TABLE để reclaim space**

**Giải thích:**
- PART 5.1 / PART 8 #2: File-per-table → mỗi table 1 file `.ibd` riêng → `OPTIMIZE TABLE` / `ALTER TABLE ... ENGINE=InnoDB` rebuild đúng file đó, reclaim space sau DELETE/UPDATE.
- System tablespace (`ibdata1`) share chung → không thể OPTIMIZE từng table để thu nhỏ file system tablespace.
- A sai: query speed phụ thuộc index + buffer pool, không phải tablespace type.
- C sai: file size không tự nhỏ hơn — thậm chí sau DELETE, `.ibd` không giảm cho tới khi OPTIMIZE.
- D sai: compression là feature row/page (ROW_FORMAT, `innodb_compression_level`), không phải advantage riêng của file-per-table.

---

#### Câu 5: Dirty pages trong buffer pool được flush bởi thành phần nào?

**Đáp án: B. Background page cleaner threads**

**Giải thích:**
- PART 5.2: Flush list chứa dirty pages theo `oldest_modification` LSN; **background threads** (`innodb_page_cleaners`, default 4) flush ra disk.
- Checkpoint LSN = oldest LSN trong flush list → crash recovery chỉ cần redo từ checkpoint (liên hệ lesson 65).
- A sai: user threads không flush page từng query — chúng chỉ mark dirty / ghi redo log.
- C sai: OS không biết dirty pages của InnoDB (đặc biệt với `O_DIRECT` bypass OS cache).
- D sai: redo log writer ghi log trước, flush page là việc của page cleaner (write-ahead logging: log trước, page sau).

---

### B. Câu ngắn (3 câu — trả lời ngắn, có giải thích)

#### Câu 6: DELETE rows trong InnoDB giảm `.ibd` file size ngay lập tức. Đúng hay sai? Giải thích.

**Đáp án: SAI.**

**Giải thích:**
1. **InnoDB không reclaim space tự động** khi DELETE (PART 8 #2): deleted rows để lại "holes" trong pages; page vẫn được cấp trong tablespace.
2. **`.ibd` file size không đổi** sau DELETE — chứng minh trong Lab 66.3: DELETE 50% rows → `DATA_LENGTH` ~500MB giữ nguyên, `DATA_FREE` ~250MB (wasted space), `ls -lh logs.ibd` vẫn ~500MB.
3. **UPDATE tăng row size** cũng gây fragment: row chuyển sang page mới, space cũ thành garbage.
4. **Cách fix:** `OPTIMIZE TABLE logs;` hoặc `ALTER TABLE logs ENGINE=InnoDB;` (online từ MySQL 8.0.12) → rebuild table, file giảm (~500MB → ~250MB trong lab).
5. **Prevention:** `innodb_file_per_table=1` (default); schedule OPTIMIZE hàng tháng cho table có nhiều DELETE/UPDATE.
6. **Đo:** `INFORMATION_SCHEMA.TABLES.DATA_FREE` phản ánh fragmentation.

---

#### Câu 7: Buffer pool hit ratio 99% nghĩa là gì? Công thức tính?

**Đáp án:**

1. **Nghĩa:** 99% số lần đọc page được served từ **memory (buffer pool)**, chỉ 1% phải **đọc từ disk**. Giảm ~100x số lần chạm disk so với hit ratio thấp (PART 4.3).
2. **Công thức** (PART 5.2, Code 1 query 3):
   ```
   hit_ratio = (1 − Innodb_buffer_pool_reads / Innodb_buffer_pool_read_requests) × 100
   ```
   - `Innodb_buffer_pool_read_requests` = logical reads (tổng số yêu cầu đọc page).
   - `Innodb_buffer_pool_reads` = physical reads (đọc từ disk — cache miss).
3. **Ví dụ:** 1,000,000 read requests, 10,000 reads từ disk → hit ratio = (1 − 10000/1000000)×100 = **99%**.
4. **Target:** > 99% (best practice PART 2). < 95% → tăng `innodb_buffer_pool_size` hoặc optimize queries.
5. **Liên hệ lesson:** hit ratio 47.23% (PART 2) = >50% truy vấn chạm disk → bottleneck ở cache, không phải index.

---

#### Câu 8: Adaptive Hash Index help cho range queries (`WHERE col BETWEEN x AND y`)? Tại sao?

**Đáp án: KHÔNG help.**

**Giải thích:**
1. **AHI chỉ cho point lookup:** `hash(col = value)` → 1 page. Hash table không giữ thứ tự theo giá trị key → không scan được dải `BETWEEN` (PART 5.3 trade-offs).
2. **Range query vẫn đi B-tree:** B-tree leaf pages linked list (prev/next trong FIL header) → scan tuần tự O(log N + K) — AHI bỏ qua hoàn toàn.
3. **Lab 66.2 chứng minh:** benchmark range queries `created_at BETWEEN ...` → AHI ON vs OFF **không khác biệt đáng kể** (acceptance criterion #2).
4. **Khi nào disable AHI:** range queries dominate, write-heavy (50%+ writes), AHI hit rate < 20%, hoặc contention cao (PART 5.3).
5. **Point queries:** AHI ON nhanh hơn 20–30% (O(1) vs O(log N)).

---

### C. Câu scenario (2 câu — phân tích)

#### Câu 9: E-commerce 10TB data, 8GB RAM, workload 70% point queries (user_id), 20% range (date), 10% writes. Thiết kế để hit ratio > 99%.

**Đáp án mẫu (theo mẫu Staff Engineer Perspective PART 11):**

**1. Working set estimate:**
- Total 10TB nhưng working set = hot data thực sự được query thường xuyên.
- Phân tích: 70% point queries trên `user_id` → hot = user profiles + recent orders per user; 20% range theo date → hot = partition gần nhất (30 ngày gần).
- **Ước tính working set ≈ 200–500GB** (cần đo bằng `INNODB_BUFFER_PAGE` sau khi cache ổn định) — CHẮC CHẮN >> 8GB RAM.
- **Kết luận: KHÔNG THỂ fit working set vào 8GB** → phải partition + offload, không chỉ tăng buffer pool.

**2. Partitioning strategy (hot/warm/cold):**
```sql
ALTER TABLE orders PARTITION BY RANGE (TO_DAYS(created_at)) (
  PARTITION p_hot  VALUES LESS THAN (TO_DAYS('2026-12-24')),  -- 30 ngày gần
  PARTITION p_warm VALUES LESS THAN (TO_DAYS('2026-10-01')),  -- 90 ngày
  PARTITION p_cold VALUES LESS THAN MAXVALUE                   -- > 90 ngày
);
```
- Hot partition (~50GB) fit buffer pool; warm/cold → read replica hoặc tablespace HDD riêng (PART 11 Phase 2).
- Range query theo date chỉ touch partition hot/warm → giảm I/O.

**3. Buffer pool sizing:**
- `innodb_buffer_pool_size = 5368709120` (5GB = ~62% RAM 8GB — chừa cho OS/app; shared server nên 50–60%, PART 9).
- `innodb_buffer_pool_instances = 8` (pool ≥ 1GB, reduce mutex contention).
- **Reality check:** 5GB << working set → target hit ratio > 99% CHỈ đạt được khi kết hợp partitioning + replica offload, KHÔNG chỉ bằng tăng pool.

**4. AHI configuration:**
- Workload 70% point queries → **enable AHI** (`innodb_adaptive_hash_index = 1`).
- Multi-core → `innodb_adaptive_hash_index_parts = 16` hoặc 32 (giảm contention, PART 5.3).
- Benchmark A/B: nếu AHI hit rate > 50% → giữ; < 20% → disable (PART 7 Scenario 3).
- 10% writes → overhead maintain AHI chấp nhận được.

**5. I/O & flush:**
- SSD: `innodb_io_capacity = 2000`, `innodb_io_capacity_max = 4000`, `innodb_page_cleaners = 8`.
- `innodb_flush_method = O_DIRECT` (Linux production, tránh double buffering — PART 9).

**6. Read replica offload:**
- Route 80% reads (reporting, analytics, range queries) → replicas.
- Primary chỉ: 20% point queries (dashboard) + 100% writes.
- **Buffer pool isolation:** primary cache hot writes + point reads; replicas cache hot read workload (PART 11 Phase 3).

**7. Monitoring & thresholds:**
| Metric | Alert threshold |
|--------|----------------|
| Hit ratio | < 95% trong 5 phút |
| Dirty pages | > 75% total |
| Checkpoint age | > 1GB |
| AHI hit rate | < 20% → review disable |
| P99 latency | > 100ms |

**Trade-off từng quyết định:**
- **Partition theo time:** hot/cold isolation tốt, nhưng partition maintenance (DROP old partition) + partition pruning phải được optimizer dùng.
- **5GB pool trên 8GB RAM:** tránh OOM killer, nhưng hit ratio chỉ > 99% nếu working set hot thực sự < 5GB sau partitioning.
- **AHI on:** +20–30% point query, nhưng write overhead + contention — benchmark trước production.
- **Replica offload:** tăng read throughput, nhưng replication lag → stale reads cho dashboard (chấp nhận được).

**Kết quả kỳ vọng:** hit ratio > 99% trên primary (hot set fit), P99 < 50ms, TPS tăng 3–5x (giống case study PART 11: 72% → 99.2%).

---

#### Câu 10: Server NVMe, dirty pages 80% total, checkpoint age 5GB, crash recovery 15 phút. Chẩn đoán root cause và fix.

**Đáp án mẫu:**

**Chẩn đoán root cause (theo PART 8 #4):**
1. **Symptom chain:** dirty pages 80% → checkpoint age 5GB → crash recovery phải replay 5GB redo logs → 15 phút.
2. **Root cause chính:** **write rate > flush rate**. Background page cleaners không catch up với tốc độ ghi.
3. **Root cause cụ thể:**
   - `innodb_io_capacity` đang ở **default 200 IOPS** — quá thấp cho NVMe (50,000+ IOPS). Page cleaner tự throttle theo io_capacity → không dám flush nhanh dù disk thừa sức (PART 7 Scenario 2, PART 11 Week 1).
   - `innodb_page_cleaners` = 4 (default) có thể insufficient cho write-heavy trên multi-core NVMe.
   - Có thể `innodb_flush_method` chưa set `O_DIRECT` → double buffering waste RAM + I/O không predictable.
4. **Không phải:** buffer pool too small (đó là hit ratio thấp, không phải dirty backlog); không phải AHI (AHI không flush).

**Fix cụ thể với tham số:**
```sql
-- 1. Match I/O capacity với NVMe capability (PART 8 #4 fix)
SET GLOBAL innodb_io_capacity = 20000;       -- NVMe ~50k IOPS → 20k conservative
SET GLOBAL innodb_io_capacity_max = 40000;   -- burst cho checkpoint

-- 2. Tăng page cleaners (flush parallelism)
SET GLOBAL innodb_page_cleaners = 16;        -- default 4 → 16 cho multi-core NVMe

-- 3. Avoid double buffering
SET GLOBAL innodb_flush_method = O_DIRECT;   -- Linux production (PART 9)

-- 4. Persist vào my.cnf (SET GLOBAL chỉ tới restart)
[mysqld]
innodb_io_capacity = 20000
innodb_io_capacity_max = 40000
innodb_page_cleaners = 16
innodb_flush_method = O_DIRECT
```

**Kết quả kỳ vọng (theo PART 11 Phase 1):**
- Dirty pages: 80% → **< 20%** total.
- Checkpoint age: 5GB → **< 500MB** (target < 1GB).
- Crash recovery time: 15 phút → **< 1 phút** (replay ít redo hơn).
- Hit ratio tăng nhẹ (flush kịp → ít hơn disk stalls).

**Verification:**
```sql
-- Sau khi tune, monitor:
SELECT variable_name, variable_value
FROM performance_schema.global_status
WHERE variable_name IN (
  'Innodb_buffer_pool_pages_dirty',
  'Innodb_buffer_pool_pages_total'
);
-- dirty/total < 0.2

SHOW ENGINE INNODB STATUS\G
-- Xem checkpoint age trong "LOG" section
```

**Prevention:**
- Benchmark disk bằng `fio` trước khi set `innodb_io_capacity` (PART 8 #4).
- Alert checkpoint age > 1GB (Prometheus + Grafana).
- Monitor dirty ratio > 75% trong 5 phút → page.

**Trade-off:** io_capacity cao → dùng nhiều I/O bandwidth hơn (có thể ảnh hưởng foreground queries nếu disk saturated) — nhưng trên NVMe thừa sức, flush nhanh hơn luôn tốt cho recovery time.

---

### D. Câu mở Staff (1 câu)

#### Câu 11: Design tablespace strategy cho fintech 10TB+, 64GB RAM, 500M transactions/day

**Đáp án mẫu (Staff Engineer level, theo PART 11 case study):**

**1. Working set estimate:**
- Total: 10TB+ (transactions 8TB + users 200GB + accounts 50GB + index...).
- Phân tích workload: 70% point queries (user_id) + 20% range (date) + 10% writes.
- **Working set = hot data 30 ngày gần + users + accounts** ≈ 1TB (PART 11: transactions hot 30d = 1TB).
- Buffer pool 45GB (70% RAM 64GB) → working set 1TB >> 45GB → **bắt buộc partition + replica**, không chỉ config.

**2. Partitioning strategy (hot/warm/cold):**
```sql
-- Hot: 30 ngày gần (fit buffer pool)
-- Warm: 30 ngày – 1 năm
-- Cold: > 1 năm → tablespace riêng trên HDD/archive
ALTER TABLE transactions PARTITION BY RANGE (TO_DAYS(created_at)) (
  PARTITION p_hot  VALUES LESS THAN (TO_DAYS('2026-12-24')),
  PARTITION p_warm VALUES LESS THAN (TO_DAYS('2026-01-01')),
  PARTITION p_cold VALUES LESS THAN MAXVALUE
);
-- Cold partitions → separate tablespace
CREATE TABLESPACE cold_ts ADD DATAFILE '/mnt/hdd/cold_ts.ibd';
```
- Drop/archive partition cold hàng tháng → reclaim space, giảm backup size.
- Range query last 7 days chỉ touch p_hot → pruning.

**3. Buffer pool sizing & instances:**
- `innodb_buffer_pool_size = 48318382080` (45GB = 70% RAM 64GB — dedicated DB server, PART 9 recommendation).
- `innodb_buffer_pool_instances = 8` (default khi pool ≥ 1GB) hoặc 16 nếu NUMA multi-socket → reduce LRU mutex contention.
- Online resize (MySQL 8.0+): `SET GLOBAL innodb_buffer_pool_size = ...` — không downtime.

**4. AHI on/off & partition count:**
- 70% point queries → **AHI enable** (`innodb_adaptive_hash_index = 1`).
- Multi-core (32+ cores typical cho fintech) → `innodb_adaptive_hash_index_parts = 32` (max 64).
- Benchmark: nếu AHI hit rate > 50% → giữ; nếu contention cao (mutex waits trong `SHOW ENGINE INNODB STATUS`) → tăng parts hoặc disable.
- 10% writes → overhead maintain hash table chấp nhận được so với +20–30% point query speed.

**5. I/O capacity, page cleaners, flush method:**
```sql
innodb_io_capacity = 20000;        -- NVMe ~50k IOPS, match capability
innodb_io_capacity_max = 40000;    -- burst cho checkpoint
innodb_page_cleaners = 16;         -- parallel flush multi-core
innodb_flush_method = O_DIRECT;    -- Linux production, avoid double buffering
```
- Tune bằng `fio` benchmark trên NVMe thật (PART 8 #4 prevention).

**6. Read replica role:**
- **Primary:** 100% writes + 20% point queries (user dashboard real-time).
- **2 Replicas:** 80% reads (reporting, analytics, range queries theo date).
- **Buffer pool isolation:** primary cache hot writes + point reads; replicas cache hot read working set (PART 11 Phase 3).
- Semi-sync replication cho fintech (đảm bảo durability trước khi ack).

**7. Monitoring metrics & alert thresholds:**
| Metric | Target | Alert |
|--------|--------|-------|
| Buffer pool hit ratio (primary) | > 99% | < 95% trong 5 phút |
| P99 query latency | < 50ms | > 100ms |
| Dirty pages ratio | < 25% | > 75% total |
| Checkpoint age | < 1GB | > 1GB |
| AHI hit rate | > 50% | < 20% → review |
| Replication lag | < 1s | > 5s |
| Disk IOPS | ~8k (sau tune) | > 40k (saturated) |
| TPS | baseline | drop > 20% |

**8. Trade-off từng quyết định:**

| Quyết định | Benefit | Trade-off |
|------------|---------|-----------|
| Buffer pool 45GB (70%) | Hit ratio cao cho hot set | Chiếm phần lớn RAM, OOM risk nếu misconfig |
| Partition by time | Hot/cold isolation, pruning | Partition maintenance, DROP partition = destructive |
| AHI enable + 32 parts | +20–30% point query, reduce contention | Write overhead, memory 1/64 pool, cần benchmark |
| io_capacity 20k (NVMe) | Flush kịp, checkpoint age thấp | Dùng nhiều I/O bandwidth (OK trên NVMe thừa) |
| Read replica offload 80% | Primary cache isolated, read scale | Replication lag → stale reads (chấp nhận cho analytics) |
| O_DIRECT | No double buffering, predictable I/O | Requires aligned I/O, dev macOS/Windows dùng fsync |

**Staff-level insight (PART 11):** InnoDB internals không phải "set and forget" — phải continuous monitoring + tuning theo workload evolution. Working set thay đổi theo thời gian → buffer pool strategy phải adapt. Partitioning + tablespace management là critical skills cho 10TB+ systems.

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 66.1 — Buffer Pool Tuning & Hit Ratio Optimization (45 phút)

**Mục tiêu:** Tối ưu buffer pool size để đạt hit ratio > 99% cho 50GB dataset.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:**
```bash
mysql -u root -p -e "CREATE DATABASE ecommerce;"
mysql -u root -p -e "SHOW VARIABLES LIKE 'innodb_buffer_pool_size';"
# Output: 134217728 (128MB default)
```
- Load data 50GB (sysbench oltp_large hoặc dataset thật).

**Bước 2 — Baseline measurement (acceptance #1):**
```sql
SELECT
  (1 - (
    (SELECT variable_value FROM performance_schema.global_status WHERE variable_name='Innodb_buffer_pool_reads')
    /
    (SELECT variable_value FROM performance_schema.global_status WHERE variable_name='Innodb_buffer_pool_read_requests')
  )) * 100 AS hit_ratio_pct;
-- Expected: ~45–55% (problematic, khớp Problem First 47.23%)
```

**Bước 3 — Increase buffer pool to 5GB (70% RAM 8GB):**
```sql
SET GLOBAL innodb_buffer_pool_size = 5368709120;  -- 5GB
SELECT * FROM INFORMATION_SCHEMA.INNODB_BUFFER_POOL_STATS;
-- Wait until POOL_SIZE matches target (online resize MySQL 8.0+)
```

**Bước 4 — Re-run benchmark và verify hit ratio mới:**
- Expected: hit ratio > 99% (acceptance #1: từ < 60% lên > 99%).

**Bước 5 — Analyze buffer pool usage (acceptance #4):**
```sql
SELECT PAGE_TYPE, COUNT(*) AS page_count
FROM INFORMATION_SCHEMA.INNODB_BUFFER_PAGE
GROUP BY PAGE_TYPE ORDER BY page_count DESC;

SELECT TABLE_NAME, COUNT(*) AS pages,
  SUM(DATA_SIZE)/1024/1024 AS data_mb
FROM INFORMATION_SCHEMA.INNODB_BUFFER_PAGE
WHERE TABLE_NAME IS NOT NULL
GROUP BY TABLE_NAME ORDER BY pages DESC LIMIT 10;
-- Expected: top 3 tables = 80% buffer pool (hot tables cached)
```

**Acceptance criteria:**
- [x] Hit ratio tăng từ < 60% lên > 99% sau khi tăng buffer pool
- [x] Avg query latency giảm > 5x (từ 50ms xuống < 10ms)
- [x] TPS tăng > 3x (từ 500 lên > 1500)
- [x] Buffer pool usage: top 3 tables = 80% buffer pool

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Baseline hit ratio đo được ~45–55% (15%), resize thành công POOL_SIZE = 5GB (15%), hit ratio sau > 99% (20%) |
| **Performance** | 25% | Latency giảm > 5x (12%), TPS tăng > 3x (13%) |
| **Code quality** | 25% | Query hit ratio đúng công thức (10%), phân tích PAGE_TYPE/TABLE_NAME đúng (15%) |

---

### Lab 66.2 — Adaptive Hash Index Benchmark: On vs Off (40 phút)

**Mục tiêu:** Đo impact của AHI cho point queries vs range queries.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:**
```sql
CREATE TABLE orders (
  id BIGINT PRIMARY KEY,
  user_id INT NOT NULL,
  amount DECIMAL(10,2),
  created_at DATETIME,
  INDEX idx_user (user_id),
  INDEX idx_date (created_at)
) ENGINE=InnoDB;
-- Insert 10M rows
```

**Bước 2 — Benchmark point queries với AHI ON:**
```sql
SET GLOBAL innodb_adaptive_hash_index = 1;
```
```python
#100k point queries WHERE user_id = %s LIMIT 1
# Expected: ~8000–12000 QPS
```

**Bước 3 — Disable AHI và re-run:**
```sql
SET GLOBAL innodb_adaptive_hash_index = 0;
-- Wait 10s for AHI to clear
```
- Re-run Python benchmark. Expected: ~6000–9000 QPS (20–30% slower) — acceptance #1.

**Bước 4 — Benchmark range queries (AHI không help):**
```python
# 10k range queries WHERE created_at BETWEEN ...
# Expected: AHI ON vs OFF similar (no significant difference) — acceptance #2
```

**Bước 5 — Check AHI statistics:**
```sql
SHOW ENGINE INNODB STATUS\G
-- Adaptive Hash Index
--   Hash table size: 2676479
--   Hash searches: 98765 (fast) + 1234 (slow)
--   Hit rate: 98765 / (98765 + 1234) = 98.8%  -- acceptance #3: > 90%
```

**Acceptance criteria:**
- [x] Point queries: AHI ON nhanh hơn 20–30% so với OFF
- [x] Range queries: AHI ON vs OFF similar (no significant difference)
- [x] AHI hit rate > 90% cho workload point queries
- [x] Giải thích được khi nào enable/disable AHI (read-heavy → on; write-heavy/range dominate → off)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Đo được QPS AHI ON/OFF cho point (20%), range ON/OFF similar (15%), hit rate > 90% từ SHOW ENGINE (15%) |
| **Performance** | 20% | Benchmark chạy được, số QPS nhất quán qua 2 lần run (20%) |
| **Code quality** | 30% | Giải thích enable/disable đúng workload pattern (15%), dùng đúng `SET GLOBAL innodb_adaptive_hash_index` (15%) |

---

### Lab 66.3 — Tablespace Fragmentation Analysis & Recovery (30 phút)

**Mục tiêu:** Đo fragmentation sau DELETE/UPDATE và reclaim space bằng OPTIMIZE TABLE.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:**
```sql
CREATE TABLE logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  message TEXT,
  created_at DATETIME DEFAULT NOW()
) ENGINE=InnoDB;
-- Insert 1M rows (REPEAT('x', 500))

SELECT TABLE_NAME,
  ROUND(DATA_LENGTH/1024/1024, 2) AS data_mb,
  ROUND(DATA_FREE/1024/1024, 2) AS free_mb
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = 'ecommerce' AND TABLE_NAME = 'logs';
-- Expected: data_mb ~ 500, free_mb ~ 0
```

**Bước 2 — DELETE 50% rows (acceptance #1, #2):**
```sql
DELETE FROM logs WHERE id % 2 = 0;  -- 500,000 rows

SELECT ... DATA_LENGTH, DATA_FREE ...
-- Expected: data_mb ~ 500 (UNCHANGED!), free_mb ~ 250
```
- **Nhận xét:** `.ibd` file size không giảm; `DATA_FREE` phản ánh fragmentation.

**Bước 3 — Check physical file size:**
```bash
ls -lh /var/lib/mysql/ecommerce/logs.ibd
# Expected: ~500MB (same as before DELETE)
```

**Bước 4 — OPTIMIZE TABLE để reclaim (acceptance #3):**
```sql
OPTIMIZE TABLE logs;
-- Hoặc: ALTER TABLE logs ENGINE=InnoDB;

SELECT ... DATA_LENGTH, DATA_FREE ...
-- Expected: data_mb ~ 250, free_mb ~ 0

ls -lh /var/lib/mysql/ecommerce/logs.ibd
# Expected: ~250MB (reduced by 50%)
```

**Bước 5 — Estimate OPTIMIZE TABLE time (acceptance #4):**
- 500MB table ~ 5–10s; 10GB table ~ 5–10 phút → plan maintenance window.

**Acceptance criteria:**
- [x] Giải thích được tại sao DELETE không giảm `.ibd` file size (holes, InnoDB không reclaim tự động)
- [x] `DATA_FREE` metric accurately reflect fragmentation (250MB sau DELETE 50%)
- [x] OPTIMIZE TABLE reclaim space thành công (file 500MB → 250MB)
- [x] Estimate được OPTIMIZE TABLE time dựa trên table size

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Đo DATA_FREE trước/sau DELETE đúng (20%), file size không đổi sau DELETE (15%), OPTIMIZE reclaim 50% thành công (15%) |
| **Performance** | 15% | Đo được thời gian OPTIMIZE, estimate scale với table size (15%) |
| **Code quality** | 35% | Giải thích root cause fragmentation đúng (15%), dùng đúng INFORMATION_SCHEMA queries (10%), đề xuất prevention (file_per_table + schedule OPTIMIZE) (10%) |

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian (toàn bài):** 90 phút (theo PART 1)

**Phân bổ gợi ý:**
- **PART 1–2 (Learning Objectives + Problem First):** 10 phút
- **PART 3 (Runnable Code First — SQL + Java parser + Python sim):** 20 phút
- **PART 4–5 (First Principles + Deep Technical):** 20 phút
- **PART 6–9 (Visual + Real-World + Failure + Trade-offs):** 15 phút
- **PART 10 (Labs):** 45 phút *(theo PART 1: labs 45')*
- **PART 11–12 (Staff + Assessment):** 15 phút
- **PART 13–14 (Flashcards + Summary):** 5 phút

**Chi tiết Labs (tổng 115 phút nếu làm đủ — vượt 90' nên ưu tiên):**
- **Lab 66.1 (Buffer Pool Tuning):** 45 phút *(cần MySQL 8.0 + 50GB data; không có data lớn thì dùng sysbench nhỏ + giải thích scaling, −15 phút)*
- **Lab 66.2 (AHI Benchmark):** 40 phút *(cần MySQL 8.0; point + range query benchmark)*
- **Lab 66.3 (Fragmentation):** 30 phút *(nhẹ nhất, chạy được trên MySQL local với 1M rows)*

**Recommendation:** Trong 90 phút chuẩn: ưu tiên **Lab 66.3 (30') + Lab 66.2 (40')** = 70 phút labs + đọc code PART 3. Lab 66.1 cần data 50GB — nếu chưa có thì chạy baseline query trên dataset nhỏ + giải thích lý thuyết (hit ratio 47% case study PART 2).

**Code verification (PART 3):**
- **Java parser:** `javac InnoDBPageParser.java && java InnoDBPageParser` → synthetic page output (đã verify trong bài).
- **Python simulator:** `python3 bp_sim.py` → Scenario 1 hit_ratio 0.1%, Scenario 2 hit_ratio 48.71% (đã verify trong bài).

---

## PHẦN 4: CÂU TỰ KIỂM TRA

**Bài không có section "câu tự kiểm" riêng** — PART 12 (11 câu) + PART 13 flashcards + PART 14 completion checklist cover vai trò này.

**Flashcards (PART 13) — 8 cards, đáp án để tự chấm:**

| # | Câu | Đáp án |
|---|-----|--------|
| 1 | InnoDB page size? | 16KB (mặc định). Đơn vị I/O nhỏ nhất. Mọi read/write ở page granularity |
| 2 | Buffer Pool hit ratio target? | > 99%. Nếu < 95% → tăng `innodb_buffer_pool_size` hoặc optimize queries |
| 3 | Midpoint insertion strategy? | New pages enter buffer pool at 37% position (not head). Prevents one-shot reads (full table scan) từ evicting hot pages |
| 4 | Adaptive Hash Index benefit? | Convert B-tree lookup O(log N) thành hash lookup O(1). 20-30% faster cho point queries. Không help cho range queries |
| 5 | File-per-table advantage? | Mỗi table có riêng `.ibd` file. Có thể OPTIMIZE TABLE để reclaim space, transportable tablespace |
| 6 | Dirty pages flush mechanism? | Background page cleaner threads (default 4). Flush dirty pages to disk, ordered by `oldest_modification` LSN |
| 7 | Checkpoint age impact? | Checkpoint age cao → crash recovery time lâu. Target: < 1GB. Tune `innodb_io_capacity` để minimize |
| 8 | When to disable AHI? | Write-heavy workload (50%+ writes), range queries dominate, AHI contention cao (mutex waits), hoặc AHI hit rate < 20% |

**Completion Criteria (PART 14) — self-check:**
- [ ] Chạy được Lab 66.1–66.3 với mọi acceptance criterion
- [ ] Parse được page header bằng Java parser (synthetic hoặc `.ibd` thật)
- [ ] Chạy được Python buffer pool simulator, giải thích được 2 scenario hit ratio (0.1% vs 48.71%)
- [ ] Tự giải thích được 8 flashcards cho người khác
- [ ] Thiết kế được buffer pool + AHI + partitioning cho workload cụ thể (trả lời Câu scenario 9–11)
- [ ] Trả lời được 5+3+2+1 câu assessment (tự chấm, target ≥ 9/11)
- [ ] Giải thích được tại sao hit ratio 47% + EXPLAIN đúng vẫn query 2.3s (Problem First)

**Benchmark tự chấm:** ≥9/11 câu PART 12 + ≥7/8 flashcard + Lab 66.3 (acceptance 1–4) & Lab 66.2 (point vs range comparison) pass = hoàn thành bài.

---

**Metadata:**
- Tags: innodb, buffer-pool, tablespace, page-structure, adaptive-hash-index, storage-internals, mysql-internals
- Prerequisites: lesson_65 (PostgreSQL WAL & Recovery / redo-undo)
- Estimated time: 90 phút
- Difficulty: Senior → Staff
- Bài sau: lesson_67 (InnoDB Concurrency: MVCC, Undo/Redo, Gap Lock)
