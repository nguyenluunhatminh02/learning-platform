# Lesson 63 — PostgreSQL Storage Internals: Heap Pages, TOAST, Visibility Map, Vacuum/Autovacuum
# Answer Key

Nguồn: `lessons/stage-05/lesson_63.html` · Stage 5 · Module Database Internals & Reliability · ~5–6 giờ

---

## PART 10 — Hands-on Labs: Gợi ý / Đáp án + Rubric

### Ước lượng thời gian lab

| Lab | Nội dung | Thời gian | Độ khó |
|-----|----------|-----------|--------|
| Lab 63.1 | Analyze and Fix Table Bloat | 60 phút | Medium |
| Lab 63.2 | TOAST Optimization Experiment | 60 phút | Hard |
| Lab 63.3 | Visibility Map và Index-Only Scan | 45 phút | Medium |
| **Tổng** | | **~2,9 giờ** | |

*(Toàn bộ bài: đọc lý thuyết + code ~2–2,5 giờ + 3 lab ~2,9 giờ ≈ 5–6 giờ.)*

---

### Lab 63.1: Analyze and Fix Table Bloat (60 phút)

**Mục tiêu:** Tạo table bloated, đo bloat ratio, chạy VACUUM và VACUUM FULL, so sánh kết quả.

**Gợi ý giải:**

1. **Tạo table 100K rows** với `notes TEXT` ~500 bytes — đủ để thấy rõ heap size thay đổi khi VACUUM FULL.

2. **Tạo dead tuple:** loop 5 lần UPDATE 80% rows (`id % 5 != 0`). Mỗi lần UPDATE tạo tuple mới (MVCC, không overwrite) → sau 5 vòng có ~400K dead tuple. Bật `autovacuum_enabled = false` cho table này (nếu autovacuum can thiệp giữa chừng thì số liệu không ổn định):

```sql
ALTER TABLE bloated_orders SET (autovacuum_enabled = false);
```

3. **Đo bloat trước VACUUM** — kỳ vọng `dead_pct > 30%` (thực tế có thể ~70–80% vì 5 vòng × 80% UPDATE):

```sql
SELECT relname, n_live_tup, n_dead_tup,
       round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 2) AS dead_pct,
       pg_size_pretty(pg_relation_size('bloated_orders')) AS heap_size
FROM pg_stat_user_tables WHERE relname = 'bloated_orders';
```

*Lưu ý:* nếu stats chưa được analyze, chạy `ANALYZE bloated_orders;` trước để `n_dead_tup` chính xác (hoặc đọc trực tiếp bằng `pgstattuple` nếu cài extension).

4. **VACUUM VERBOSE** — đọc output: `found N removable, M nonremovable row versions in K pages`. Đảm bảo mọi UPDATE transaction đã commit → 400K dead row versions là removable.

5. **Đo lại sau VACUUM:** `n_dead_tup → 0`, nhưng **`heap_size` giữ nguyên (~x MB)** — VACUUM chỉ mark line pointer dead + compact trong-place, không truncate file. Đây là insight cốt lõi của lab.

6. **VACUUM FULL** — rewrite table vào file mới → `heap_size` giảm mạnh (thường >50%, tùy bloat). Khóa `AccessExclusive` trong lúc chạy → downtime.

7. **Tạo monitoring view** `v_bloat_monitor` — cảnh báo CRITICAL/WARNING/OK theo `n_dead_tup`. Có thể test bằng `SELECT * FROM v_bloat_monitor WHERE status <> 'OK';`

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | `dead_pct > 30%` trước VACUUM; sau VACUUM: `n_dead_tup ≈ 0` nhưng `heap_size` KHÔNG giảm; sau VACUUM FULL: `heap_size` giảm >50%; view `v_bloat_monitor` query được, hiển thị đúng status CRITICAL/WARNING/OK |
| **Performance** | 30% | Hiểu và giải thích được vì sao VACUUM không shrink file (mark reusable ≠ reclaim disk); biết dùng `autovacuum_enabled = false` khi cần số liệu ổn định; biết chọn VACUUM FULL (offline) vs `pg_repack` (online) cho production |
| **Code Quality** | 30% | Monitoring view dùng `nullif` chống chia cho 0; giải thích được output `VACUUM VERBOSE` (removable vs nonremovable); tách bước đo–vacuum–đo lại có thứ tự rõ; script chạy lại được từ sạch (idempotent: `DROP TABLE IF EXISTS`) |

---

### Lab 63.2: TOAST Optimization Experiment (60 phút)

**Mục tiêu:** So sánh chiến lược STORAGE (PLAIN/EXTENDED/EXTERNAL), đo heap+TOAST size, benchmark sequential scan.

**Gợi ý giải:**

1. **Tạo 3 table** cùng data 1000 × 30KB, khác `SET STORAGE`. Cột `TEXT` dài 30KB → chắc chắn TOAST ở mọi strategy (PLAIN vẫn externalize vì tuple >8KB, chỉ khác là không compress).

2. **Đo size** — kỳ vọng:
   - `toast_extended`: **nhỏ nhất** — `repeat('L', 30000)` compress cực mạnh (chuỗi lặp), ratio thường ≫ 1.5x (lesson dùng giá trị minh họa ~300 bytes/row).
   - `toast_external`: **lớn nhất** — ~30KB × 1000 ≈ 30MB, không compress.
   - `toast_plain`: ~30MB (không compress) — nhưng data vẫn nằm trong TOAST table vì không fit trong heap page.

3. **Benchmark sequential scan** bằng `\timing on`:
   - Chạy `SELECT count(*) ... WHERE data LIKE '%LLLL%'` mỗi table 3 lần, lấy lần cuối (warm cache) để so fair.
   - EXTENDED tốn CPU decompress; EXTERNAL đọc thẳng → thường nhanh hơn. Với data nén được tốt (repeat), EXTENDED có thể vẫn cạnh tranh vì đọc ít byte hơn — giải thích trade-off I/O vs CPU, đừng khẳng định máy nào cũng nhanh hơn 2x.

4. **Tính compression ratio:** `original_size / toast_size`. Với `repeat('L', 30000)` bằng pglz, ratio thực tế rất cao (hundreds x). Có thể thử thêm variant data random (không nén được) để thấy ratio ≈ 1x.

5. **Variant lz4 (nếu PG 14+):** `ALTER TABLE ... ALTER COLUMN data SET COMPRESSION lz4;` rồi so sánh — lz4 nhanh hơn 3–5x, ratio kém hơn 10–20%.

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | 3 table tạo đúng strategy; đo được heap + toast size cho từng table; EXTENDED cho toast_size nhỏ nhất với compression ratio > 1.5x; EXTERNAL cho toast_size lớn nhất; benchmark chạy được, có số liệu timing cho cả 3 |
| **Performance** | 30% | So sánh sequential scan có methodology (warm cache, chạy nhiều lần); giải thích được trade-off I/O vs CPU decompress; nêu được lựa chọn strategy theo workload (read-heavy → EXTERNAL, disk-tight → EXTENDED, CPU-bound high-throughput → lz4) |
| **Code Quality** | 30% | Query đo size dùng subquery `reltoastrelid` động (không hardcode OID); tính ratio bằng `nullif`/round; script setup `DROP TABLE IF EXISTS` để chạy lại được; ghi lại kết quả vào bảng/tài liệu để đối chiếu |

---

### Lab 63.3: Visibility Map và Index-Only Scan (45 phút)

**Mục tiêu:** Verify VM populated, chạy index-only scan, invalidate VM bằng UPDATE, đo degradation, VACUUM để restore.

**Gợi ý giải:**

1. **Tạo 500K rows + index** trên `vm_test(id)`.

2. **Verify VM:** `pg_visibility_map('vm_test')` — kỳ vọng `pct_visible` cao. *Lưu ý:* VM chỉ set bit sau khi page được vacuum hoặc page hoàn toàn all-visible từ trước; với data mới INSERT chưa VACUUM, `all_visible` có thể = 0. Chạy `VACUUM vm_test;` một lần đầu nếu cần để có baseline > 80%.

3. **Index-only scan baseline:** `EXPLAIN (ANALYZE, BUFFERS)` → ghi lại `Heap Fetches: 0` và `Buffers: shared hit` thấp (chỉ index + VM pages).

4. **Invalidate:** `UPDATE vm_test SET val = 'updated' WHERE id = 1;` → page 0 chứa tuple cũ (xmax set) và tuple mới (chưa all-visible) → clear bit `all_visible` của blkno 0.

5. **Chạy lại EXPLAIN:** nếu planner vẫn chọn Index Only Scan, `Heap Fetches > 0` (phải fetch page 0 để check visibility) và `Buffers` tăng. *Nếu planner chuyển sang Index Scan thường* — vẫn chấp nhận được, giải thích lý do cost model; có thể ép bằng `SET enable_seqscan = off` hoặc so sánh bằng cách đọc `Heap Fetches` của plan.

6. **VACUUM restore:** `VACUUM vm_test;` → page 0 `all_visible = 1` trở lại → chạy EXPLAIN → `Heap Fetches = 0` lần nữa.

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | Baseline: > 80% pages all-visible (sau VACUUM nếu cần); index-only scan ban đầu `Heap Fetches = 0`; sau UPDATE: page 0 `all_visible = 0`; chạy lại → `Heap Fetches > 0` và `Buffers` tăng; sau VACUUM: `all_visible = 1`, `Heap Fetches = 0` trở lại |
| **Performance** | 30% | So sánh được Buffers/Heap Fetches trước–sau với con số cụ thể; giải thích được tại sao VM skip heap fetch (10–100x); nhận ra UPDATE là thứ clear bit, chỉ VACUUM mới set lại |
| **Code Quality** | 30% | Dùng `pg_visibility_map` đúng (không hardcode OID); ghi baseline trước khi thay đổi để đối chiếu; EXPLAIN dùng `ANALYZE, BUFFERS`; giải thích được mối liên hệ lab → Failure 4 (stale VM sau crash) |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

```
Functional   40%  — đúng acceptance criteria của từng lab, chứng minh bằng output/log thật
Performance  30%  — hiểu trade-off (I/O vs CPU, bloat vs vacuum cost, index-only vs correctness)
Code Quality 30%  — query động (không hardcode OID), nullif/round, idempotent, giải thích được output
```

---

## PART 12 — Đáp án Knowledge Assessment (11 câu + giải thích)

### Câu 1. Kích thước heap page và lý do chọn 8KB

**Đáp án:** Heap page = **8KB (8192 byte)**. Lý do:
- **OS page size:** Linux mặc định 4KB → PG dùng 8KB = 2 × OS page, giảm số syscall khi đọc nhiều row liền nhau.
- **I/O pattern:** sequential scan đọc page liên tục; 8KB đủ lớn để amortize I/O overhead, đủ nhỏ để không waste memory khi chỉ cần vài row.
- **Buffer pool:** shared buffer mặc định 128MB = 8KB × 16384 page — con số gọn, chia sẻ đơn giản.

**Giải thích:** Cấu trúc page: header 24 byte → line pointers grow downward → free space → tuples grow upward (header 23 byte) → special space (heap = 0 byte). Cấu trúc "giáp mặt" này cho phép insert mới ở cả hai đầu, free space luôn ở giữa (PART 4.1).

---

### Câu 2. TOAST trigger khi nào? 4 chiến lược STORAGE

**Đáp án:**
- **Trigger:** attribute > **2KB** (TOAST_TUPLE_THRESHOLD = 2040 byte) **hoặc** tuple > **8KB** (TOAST_TUPLE_TARGET = 8192 = 1 page).

| Strategy | Compression | External | Dùng khi |
|----------|-------------|----------|----------|
| **PLAIN** | Không | Không | Fixed-length, nhỏ (INT, VARCHAR(100)) — luôn inline |
| **MAIN** | Có | Nếu cần | Data nén được, ưu tiên giữ inline; >2KB mới external |
| **EXTENDED** | Có | Luôn | **Default cho TEXT, JSONB** — nén trước, >2KB thì external (tối ưu space) |
| **EXTERNAL** | Không | Luôn | Read-heavy, disk rẻ — không tốn CPU nén/giải nén |

**Giải thích:** TOAST table lưu chunk 2KB với `(chunk_id, chunk_seq)`; heap tuple chỉ giữ **TOAST pointer 18 byte** (`va_rawsize`, `va_valueid`, `va_toastrelid`, flags...). Đọc value: heap → pointer → TOAST index → fetch chunks theo `chunk_seq` → decompress nếu cần → concatenate.

---

### Câu 3. Visibility map: all-visible vs all-frozen; tại sao chỉ VACUUM set bit?

**Đáp án:**
- **all-visible:** mọi tuple trong page đều visible cho mọi transaction hiện tại (không dead tuple, không uncommitted) → cho phép **index-only scan skip heap fetch** (0 heap fetches, 10–100x nhanh).
- **all-frozen:** mọi tuple đều frozen (`xmin = FrozenTransactionId = 2`) → cho phép **skip anti-wraparound vacuum** cho page đó.
- **Chỉ VACUUM set bit:** vì chỉ VACUUM mới scan đủ mọi tuple trong page và xác nhận chắc chắn không còn tuple nào cần kiểm tra visibility/freeze. INSERT/UPDATE/DELETE ngược lại **clear** bit (chúng tạo tuple mới hoặc dead tuple → page mất trạng thái all-visible). Duy nhất VACUUM có cái nhìn toàn page + toàn transaction snapshot để đưa ra kết luận an toàn.

---

### Câu 4. Dead tuple? DELETE 90% không giảm size? VACUUM vs VACUUM FULL?

**Đáp án:**
- **Dead tuple:** tuple cũ đã bị DELETE/UPDATE (t_xmax committed) nhưng chưa bị dọn — không còn transaction nào thấy nó, nhưng vẫn chiếm space trong page.
- **DELETE không giảm size:** PG không overwrite/xóa vật lý — DELETE chỉ set `t_xmax` của tuple. Page vẫn y nguyên, file không shrink. Space chỉ "reusable cho INSERT mới", không tự reclaim.
- **VACUUM:** lock `ShareUpdateExclusive` (không block read/write), remove dead tuple + compact in-place + update FSM/VM + freeze — nhưng **không shrink file**. Cho regular maintenance.
- **VACUUM FULL:** lock `AccessExclusive` (block mọi thứ), **rewrite toàn bộ table vào file mới** → shrink về kích thước thật, nhưng chậm + downtime. Dùng sau bulk DELETE khi cần reclaim disk ngay. (Alternative online: `pg_repack`.)

---

### Câu 5. XID 32-bit — giới hạn, wraparound, VACUUM FREEZE

**Đáp án:**
- **Giới hạn:** XID là 32-bit unsigned → 2^32 ≈ 4.29 tỷ; nhưng PG dùng **signed comparison** → giới hạn thực **2^31 ≈ 2.14 tỷ**.
- **Wraparound nguy hiểm:** sau ~2 tỷ transaction XID quay về 0. Tuple có `xmin = 4.2B` so với current XID = 100 (sau wrap): signed comparison cho 4.2B "nhỏ hơn" 100 → tuple bị coi là **chưa commit** (hoặc ngược) → **data corruption / wrong visibility**.
- **VACUUM FREEZE:** thay `t_xmin` của tuple cũ bằng **FrozenTransactionId = 2** → tuple "luôn luôn đã commit", không phụ thuộc XID hiện tại → thoát khỏi phép so sánh wrap. Tuple chỉ freeze khi đã "già" ≥ `vacuum_freeze_min_age` (default 50M) để không freeze tuple còn đang được đọc.
- **Threshold:** `autovacuum_freeze_max_age = 200M` → autovacuum chạy anti-wraparound vacuum; emergency >2B → database từ chối mọi command, phải `VACUUM FREEZE` thủ công (single-user mode nếu cần).

---

### Câu 6. Fillfactor = 100% + UPDATE-heavy → vấn đề & solution

**Đáp án:**
- **Vấn đề:** page đầy 100% → UPDATE tạo tuple mới **không fit cùng page** → tuple mới sang page khác → **không phải HOT update** → phải **insert index entry mới** cho mọi UPDATE → index phình to, I/O/WAL tăng, table bloat nhanh, UPDATE latency cao.
- **Solution:** `ALTER TABLE t SET (fillfactor = 70);` rồi `REINDEX` cho data hiện có → mỗi page giữ ~30% free space → tuple mới fit cùng page.
- **Tại sao HOT quan trọng:** HOT (Heap-Only Tuple) update = tuple mới cùng page, **index không update** (vẫn trỏ ctid cũ) → giảm I/O index maintenance ~70%, giảm WAL, giữ page locality. Điều kiện: (1) UPDATE không đổi indexed column; (2) tuple mới fit cùng page. Target `hot_pct > 80%` cho OLTP (lesson 7.1: GitHub 0% → 85%, bloat 60% → 15%).

---

### Câu 7. Quan hệ TOAST table/index với heap; seq scan chậm; 2 optimization

**Đáp án:**
- **Quan hệ:** mỗi heap table có 1 TOAST table (OID qua `reltoastrelid`) + 1 TOAST index trên `(chunk_id, chunk_seq)`. Heap tuple chỉ chứa pointer 18 byte trỏ sang TOAST table — dữ liệu thật nằm tách riêng.
- **Seq scan chậm vì:** phải đọc heap page, gặp pointer → **đọc thêm TOAST table + TOAST index** (2–3 extra page read mỗi giá trị TOASTed) + **CPU decompress** (pglz/lz4) → lesson đo thêm ~30% I/O; với JSONB 50KB đọc hàng loạt thì gấp nhiều lần.
- **2 optimization:**
  1. **Tách column lớn sang table riêng** (hoặc S3 với URL trong DB) → seq scan trên bảng chính không còn touch TOAST (case Instagram: 3x faster).
  2. **Đổi strategy/compression:** `SET STORAGE EXTERNAL` cho read-heavy (bỏ decompress CPU) hoặc `SET COMPRESSION lz4` (nhanh hơn pglz 3–5x, ratio kém 10–20%) — benchmark chọn theo workload.

---

### Câu 8. `age(datfrozenxid) = 1.8B` — vấn đề & 3 action

**Đáp án:**
- **Vấn đề:** XID age đã gần ngưỡng emergency 2B (signed limit ~2.14B). Alert 1B đã vượt. Sắp tới database **từ chối mọi command** để tránh wraparound corruption. Nguyên nhân thường: autovacuum không kịp (default freeze_max_age=200M chạy quá muộn) + **long-running transaction giữ snapshot cũ** ngăn freeze.
- **3 action:**
  1. **Kill transaction giữ snapshot cũ:** tìm `idle in transaction` / query >1 giờ qua `pg_stat_activity` → `pg_terminate_backend`; set `idle_in_transaction_session_timeout = '30min'`.
  2. **Chạy `VACUUM FREEZE` thủ công** (cho table/database bị ảnh hưởng) để hạ age ngay — có thể mất giờ, thực hiện trong maintenance window.
  3. **Tuning chủ động:** hạ `autovacuum_freeze_max_age` (vd 50M) + `vacuum_freeze_min_age` (vd 10M), per-table override cho table churn cao; alert khi age > 30M–1B tùy mức. *(GitLab case: freeze mỗi 6 giờ × 10 phút thay vì emergency 6 giờ.)*

---

### Câu 9 (Tracing). VACUUM trên 3 page

**Đáp án:**

| Page | Trước | Hành động VACUUM | Sau |
|------|-------|------------------|-----|
| **Page 0** | 10 tuple: 5 live, 5 dead | Remove 5 dead (line pointer → dead), compact 5 tuple live lại gần nhau → free space tăng (liên tục ở giữa) | 5 live + free space; **VM `all-visible = 1`** (chỉ còn live) — nhưng `all-frozen = 0` nếu xmin chưa freeze |
| **Page 1** | 10 tuple: 10 live | Không remove gì; vẫn có thể set bit; freeze nếu tuple đã già | 10 tuple; **VM `all-visible = 1`**; `all-frozen = 1` nếu mọi tuple frozen (xmin = 2), ngược lại chỉ all-visible |
| **Page 2** | 10 tuple: 0 live, 10 dead | Remove cả 10 dead → page trọn vẹn empty | **0 tuple, free space = toàn page**; line pointers unused; **VM `all-visible = 1`** (không còn tuple nào không visible); FSM update → page này trở thành ứng viên hàng đầu cho INSERT tiếp theo |

**Điểm chốt:** VACUUM luôn (1) remove dead, (2) compact → free space liên tục, (3) update FSM (INSERT tìm page qua FSM), (4) set `all-visible` khi page chỉ còn live, (5) freeze tuple già → có thể set `all-frozen`. Page trống vẫn giữ trong relation (không truncate) — truncate chỉ xảy ra ở VACUUM FULL / cuối relation khi trả trang về OS (trailing empty pages).

---

### Câu 10 (Analysis). Table 100M rows, scale_factor 0.2, UPDATE 1M/giờ

**Đáp án:**

**(a) Bao lâu trigger?**
```
threshold = 50 + 0.2 × 100M = 20.000.000 dead tuple cần
Tốc độ dead tạo ra ≈ 1M/giờ (mỗi UPDATE 1 row → 1 dead tuple)
→ trigger sau ≈ 20 giờ
```

**(b) Khi vacuum chạy, bao nhiêu dead tuple?**
≈ **20M dead tuple** (45% scenario trong bài là ví dụ khác; ở đây 20M/120M ≈ 16.7% total). Vacuum mỗi lần phải scan toàn bộ 100M rows — mỗi lần tốn I/O lớn, lại bị interrupt bởi write workload → "không đuổi kịp" (symptom 3).

**(c) Config mới:**
```sql
ALTER TABLE big_table SET (
    autovacuum_vacuum_scale_factor = 0.01,  -- trigger ở 1M dead thay vì 20M
    autovacuum_vacuum_threshold = 10000,     -- floor cho table nhỏ/churn cao
    autovacuum_vacuum_cost_delay = 2        -- hoặc 0 nếu vacuum cần chạy kịp
);
```
- Với 0.01: trigger khi 1M dead ≈ **1 giờ** → bloat tối đa ~1% thay vì ~16%.
- Cân nhắc I/O: nếu vacuum storm, tăng `cost_delay` thay vì tăng scale_factor; nếu wraparound risk, hạ thêm `autovacuum_freeze_max_age`.
- Công thức chung: chọn scale_factor để `threshold + scale_factor × n_live_tup` ≈ số dead bạn chấp nhận được trong 1 chu kỳ (vd dead budget 1–5% row count → scale_factor 0.01–0.05).

---

### Câu 11 (Staff / System design). Multi-tenant SaaS 1000 tenant × 1M rows

**Đáp án (chiến lược + số ước tính):**

**Bối cảnh:** 1000 tenant × 1M rows = **1B rows** `events`; workload 80% read / 20% write / 10% UPDATE (trong 20% write); disk budget **10TB**.

**1. Partition strategy:**
- **Partition theo time-range (month)** — query read chủ yếu là time-window ("7 ngày gần nhất"), pruning mạnh, partition count kiểm soát được (~vài trăm/tháng thay vì 1000 partition/tenant).
- Optional **sub-partition theo tenant hash** nếu có tenant "noisy" (hot tenant chiếm >20% traffic) → `PARTITION BY RANGE (created_at)` + list/hash tenant cho tiering.
- **Ước tính:** 1B rows × ~1KB/row (đã TOAST tách) ≈ 1TB heap + index ~0.3–0.5TB → fits nếu tách payload.
- **Trade-off:** monthly partition → maintenance (detach/drop partition rẻ hơn DELETE 100M rows); nhưng quá nhiều partition → planner chậm → gom theo quarter cho tenant lạnh.

**2. Fillfactor:**
- Workload chỉ 10% UPDATE (trong tổng 100% op) → **fillfactor = 90** (mixed) thay vì 70 (UPDATE-heavy) — giữ density cho read-heavy scan, vẫn cho HOT ở partition hot.
- Tenant có UPDATE rate >20% → per-table/partition override `fillfactor = 70` + REINDEX.
- **Ước tính:** 90% → hot_pct ~50–70%; 70% → hot_pct ~85% nhưng tốn thêm ~15% disk.

**3. TOAST strategy:**
- `payload JSONB` lớn → **tách bảng `event_payloads`** hoặc **S3 + URL** trong DB (case Instagram/users avatar).
- Nếu giữ trong PG: `SET COMPRESSION lz4` (read nhiều, CPU rẻ hơn disk) + `STORAGE EXTENDED`; archive partition cũ → EXTERNAL hoặc detach.
- **Ước tính:** payload 5KB–50KB × 1B rows = 5–50TB → **vượt budget 10TB nếu không tách**. Bắt buộc: heap hẹp (chỉ metadata ~200B/row ≈ 200GB) + payload ở S3 (giá ~$0.023/GB-tháng ≈ vài trăm $/tháng) hoặc compressed column (~1–2TB).

**4. Autovacuum tuning:**
- Global: `autovacuum_vacuum_scale_factor = 0.02`, `autovacuum_vacuum_threshold = 5000`; `autovacuum_freeze_max_age = 100M` (chủ động).
- Per-partition hot (write-heavy): `scale_factor = 0.01`, `cost_delay = 0` cho partition mới; partition read-only cũ: tắt autovacuum (`autovacuum_enabled = false`) nếu đã frozen + detached.
- **Ước tính:** vacuum budget ~2–5% I/O baseline; avoid default 0.2 (trigger200M dead → vacuum không kịp với 1B rows).

**5. Monitoring metrics (alert):**
- `dead_pct > 10%` (CRITICAL), `age(datfrozenxid) > 100M` (WARNING) / `> 500M` (CRITICAL)
- `hot_pct < 60%` cho partition UPDATE-heavy; `pg_relation_size` partition tăng >20% tháng so với growth thực
- Vacuum: `autovacuum_count`/giờ, `last_autovacuum` quá cũ >24h
- TOAST: `toast_size > 50%` total_relation_size → review strategy

**Trade-off cost / performance / maintainability:**

| Phương án | Cost (disk $) | Performance | Maintainability | Khuyến nghị |
|-----------|---------------|-------------|-----------------|-------------|
| A. everything inline, default autovacuum | Thấp ban đầu (~10TB+ → vượt budget, disk overage) | Seq scan chậm (TOAST + bloat) | Đơn giản | ✗ |
| B. tách payload S3 + fillfactor 90 + vacuum 0.02 | S3 ~$200–400/th + PG ~1–2TB | Read nhanh, hot_pct ổn | Partition drop + S3 lifecycle | ✓ **Default** |
| C. aggressive vacuum 0.01 + fillfactor 70 everywhere | PG ~3–4TB (free space 30%) | Update nhanh nhất | Vacuum I/O cao, cần tuning per-tenant | Cho tenant hot riêng |

**Staff takeaway:** với budget 10TB cho 1B rows, **không thể để payload inline** — TOAST/S3 strategy quyết định budget; fillfactor/autovacuum theo per-partition thay vì global default; alert trước crisis (age, dead_pct) — đúng 5 takeaway của PART 11.

---

## Đáp án Tự kiểm (5 câu nhanh)

### Tự kiểm 1. Line pointer grow hướng nào?

**Đáp án: Line pointers grow downward** (tăng pd_lower từ offset 24); **tuples grow upward** (giảm pd_upper từ cuối page); free space nằm giữa. Insert mới = thêm line pointer đầu + tuple cuối, hai đầu gặp nhau → page đầy.

### Tự kiểm 2. Tại sao `pg_column_size(large_text)` = 18?

**Đáp án:** Giá trị đã TOAST → trong heap tuple chỉ còn **TOAST pointer 18 byte**, `pg_column_size` đo kích thước *trong heap*. Kích thước thật (sau nén, trong TOAST table) phải đo qua `pg_relation_size` của TOAST table hoặc `length()` giá trị đọc ra (đã detoast).

### Tự kiểm 3. UPDATE có set all-visible = 0 không?

**Đáp án: Có.** UPDATE/INSERT/DELETE clear bit `all-visible` của page chứa thay đổi (page giờ có dead tuple và/hoặc tuple mới chưa visible với mọi txn). Chỉ **VACUUM** set lại khi xác nhận page chỉ còn live tuple. Đây là lý do index-only scan sau UPDATE phải heap fetch (lab 63.3).

### Tự kiểm 4. Khác nhau FSM và VM?

**Đáp án:** **FSM** (Free Space Map) = binary tree theo byte, track free space per page → INSERT tìm page trống (search từ root). **VM** (Visibility Map) = 2 bit/page (all-visible, all-frozen) → index-only scan skip heap + skip anti-wraparound vacuum. Cả hai đều **VACUUM rebuild/update**. FSM ~`ceil(n_pages/2)` bytes; VM ~`ceil(n_pages/4)` bytes.

### Tự kiểm 5. Khi nào chọn VACUUM FULL vs pg_repack?

**Đáp án:**
- **VACUUM FULL:** cần reclaim disk ngay, chấp nhận downtime, table không quá lớn (rewrite nhanh), lock `AccessExclusive`.
- **pg_repack:** production online, không block read/write (swap table qua trigger/trigger-like), cần extension, chậm hơn, có thêm overhead WAL/temp.
- Lựa chọn thứ ba: `CREATE TABLE new AS SELECT ...` + swap — control hoàn toàn, phù hợp bulk delete lớn (nhưng phải tự recreate index/constraint).

---

## Key Takeaways

1. **Heap page 8KB** = foundation: header 24B, line pointers ↓, tuples ↑ (header 23B), free space giữa; UPDATE luôn tạo tuple mới → dead tuple.
2. **TOAST** cho attribute >2KB hoặc tuple >8KB; 4 strategy (PLAIN/MAIN/EXTENDED/EXTERNAL); pointer 18B trong heap, chunk 2KB + index `(chunk_id, chunk_seq)` trong TOAST table.
3. **Visibility map:** all-visible → index-only scan 0 heap fetch; all-frozen → chống wraparound; **chỉ VACUUM set**, INSERT/UPDATE/DELETE clear.
4. **VACUUM** (online, mark reusable, không shrink) vs **VACUUM FULL** (offline, rewrite, shrink) — DELETE 90% không giảm size vì MVCC không overwrite.
5. **Autovacuum:** `n_dead_tup > 50 + 0.2 × n_live_tup` — default sai cho table lớn (trigger quá muộn, vd 20 giờ / 20M dead ở 100M rows) → per-table override `scale_factor 0.01–0.05`.
6. **Fillfactor 70–90%** cho UPDATE-heavy → HOT update (không update index) → giảm I/O ~70%; target `hot_pct > 80%`.
7. **Wraparound là mối đe dọa tồn vong:** XID 32-bit signed ~2.14B; freeze xmin → 2; monitor `age(datfrozenxid)`, alert sớm, kill long transaction.
8. **Staff lens:** TOAST + bloat là silent killer (case Fintech: 800GB → 150GB, P99 5s → 150ms); per-table/per-partition tuning + monitoring chủ động thắng emergency.
