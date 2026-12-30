# Answer Key – Lesson 64: PostgreSQL Concurrency — MVCC Deep Dive, XID Wraparound, Snapshot Isolation, Lock Manager

**Stage 05 | Module: Database Internals & Reliability | Lesson 64**
**Nguồn:** `lessons/stage-05/lesson_64.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + PART 10 (labs) + câu tự kiểm
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu hỏi ngắn (5 câu)

#### Câu 1: Tuple visibility với xmin=750, xmax=751, snapshot (749, 749, [])

**Đáp án: INVISIBLE (tuple đã bị xóa trước snapshot).**

**Giải thích theo snapshot visibility rule (PART 4.3):**

Snapshot S = (xmin=749, xmax=749, xip_list=[]).

**Bước 1 — Kiểm tra phần tạo (xmin=750):**
- `t_xmin = 750 >= S.xmax (749)` → theo rule, xmin >= snapshot.xmax nghĩa là tuple được tạo bởi transaction chưa commit tại thời điểm snapshot → **phần tạo invisible**.
- Cách hiểu khác: XID 750 > 749 (xmax của snapshot), nghĩa là tại thời điểm snapshot được lấy, transaction 750 chưa bắt đầu (hoặc chưa commit). Do đó tuple này "chưa tồn tại" trong mắt snapshot.

**Bước 2 — Kiểm tra phần xóa (xmax=751):**
- `t_xmax = 751 >= S.xmax (749)` → việc xóa cũng chưa commit tại thời điểm snapshot.

**Bước 3 — Kết luận:**
- Vì phần tạo (xmin=750) đã invisible → tuple hoàn toàn **INVISIBLE** với snapshot này.
- Reader với snapshot này sẽ KHÔNG thấy tuple, bất kể xmax.

**Liên hệ Demo 3.4:** snapshot `750:752:750,751` cho thấy XID 750 đang active (trong xip_list) → tuple có xmin=750 invisible với snapshot đó. Câu 1 là trường hợp tương tự nhưng xmin=750 > xmax=749 (còn rõ ràng hơn — chưa bắt đầu).

**Điểm cần nhớ:** Visibility rule kiểm tra xmin TRƯỚC, xmax SAU. Nếu xmin invisible → tuple invisible, không cần xét xmax.

---

#### Câu 2: Tại sao PostgreSQL cần VACUUM FREEZE? Mô tả những gì xảy ra với t_xmin và tại sao điều đó ngăn XID wraparound.

**Đáp án:**

**1. Vấn đề XID wraparound (PART 4.5):**
- XID là 32-bit, giới hạn ~2 tỷ (2^31 - 1 = 2,147,483,647).
- PostgreSQL dùng **signed comparison** để xử lý wraparound: XID 3 tỷ "nhỏ hơn" XID 1 tỷ vì nó coi vòng XID như vòng tròn.
- Nếu không freeze tuple cũ, sau ~2 tỷ transaction, XID mới wrap về đầu và tuple có xmin = 3 tỷ (từng được coi là "rất mới") bỗng trở thành "rất cũ" theo signed comparison → **tuple cũ có thể bị coi là chưa commit → data corruption**.

**2. Cơ chế VACUUM FREEZE:**
- Khi VACUUM FREEZE một tuple, nó đổi `t_xmin` từ XID thật (ví dụ 748) thành **`FrozenTransactionId = 2`**.
- FrozenTransactionId (2) là XID đặc biệt: luôn được coi là "đã commit" với mọi snapshot, bất kể snapshot đang ở XID nào.
- Ý nghĩa: "tuple này đã tồn tại từ trước mọi transaction có thể thấy" → PG có thể discard thông tin về XID cũ 748, giải phóng không gian trong clog (commit log).

**3. Tại sao điều này ngăn wraparound:**
- Sau freeze, tuple không còn phụ thuộc vào XID gốc → không cần so sánh signed với XID mới.
- `datfrozenxid` trong `pg_database` tiến lên → khoảng cách tới wraparound (`2^31 - age(datfrozenxid)`) được reset.
- Autovacuum tự động chạy anti-wraparound vacuum khi `age(datfrozenxid) > autovacuum_freeze_max_age` (mặc định 200M).
- Khi còn ~1M XID trước wraparound, PG chuyển sang emergency mode: từ chối mọi lệnh trừ VACUUM (Symptom 2 trong PART 2).

**4. Liên hệ Lab 64.2:** Sau VACUUM FREEZE, `SELECT xmin FROM test_freeze` cho thấy `xmin = 2` (FrozenTransactionId) cho tuple cũ — đây là bằng chứng trực tiếp.

---

#### Câu 3: Isolation level nào trong PostgreSQL có thể ngăn được "write skew" anomaly? Giải thích bằng cách nó xử lý read-write conflict.

**Đáp án: SERIALIZABLE (thông qua SSI — Serializable Snapshot Isolation).**

**Giải thích (PART 4.4, 5.1):**

**1. Write skew là gì:**
- T1 đọc A và B tại time T0 (A=10, B=10).
- T2 thay đổi A tại T1 (A=20), commit.
- T1 ghi B dựa trên giá trị cũ của A (B = f(A_old)) → kết quả sai vì T1 không thấy A mới.
- Ví dụ kinh điển: 2 bác sĩ trực, cả hai đọc "có 2 bác sĩ đang trực", cả hai xin nghỉ → còn 0 bác sĩ.

**2. Tại sao các level khác không ngăn được:**
- **Read Committed:** mỗi statement thấy snapshot mới → T1 thấy A mới ở statement thứ 2, nhưng không guarantee consistency giữa 2 read.
- **Repeatable Read:** snapshot cố định → T1 thấy A cũ suốt transaction. PG bắt write-write conflict (cùng ghi 1 row) nhưng KHÔNG bắt read-write skew (T1 đọc A, T2 ghi A; T1 đọc B, T1 ghi B — không cùng row).

**3. SERIALIZABLE (SSI) ngăn write skew:**
- SSI track **read-write dependency** giữa các transaction (PART 5.1).
- Khi T1 đọc row R mà T2 sau đó ghi (T2 commit sau T1's snapshot), PG record edge T1 → T2.
- Nếu tạo thành cycle (T1 → T2 → ... → T1), PG abort transaction có "out-degree" nhỏ nhất với error `could not serialize access due to read/write dependencies among transactions` (SQLSTATE 40001).
- Write skew tạo cycle: T1 đọc A → T2 ghi A; T1 ghi B → T2 đọc B (hoặc tương tự) → cycle → abort.

**4. Chi phí:**
- Throughput giảm 3-10%, retry rate 1-15% dưới contention cao (PART 9 Bảng 1).
- Mỗi read-write conflict tốn ~40 bytes trong shared memory.
- Predicate lock (trang-level) cho range query: `SELECT WHERE id BETWEEN 1 AND 10` đặt predicate lock trên các page chứa range đó, ngăn phantom read.

**5. Liên hệ Case Study PART 11:** Fintech X migrate Read Committed → Serializable để ngăn "phantom money" (50,000 USD xuất hiện từ hư không) — đây chính là write skew / read-write anomaly ở mức nghiêm trọng.

---

#### Câu 4: HOT (Heap-Only Tuple) update xảy ra khi nào? Liệt kê điều kiện và lợi ích.

**Đáp án:**

**1. HOT update là gì (PART 5.2):**
- Khi UPDATE một row mà các column được index KHÔNG thay đổi, PG dùng HOT optimization: tuple mới được chèn vào **CÙNG page** với tuple cũ, và `t_ctid` trỏ tới nó.
- Index không cần update vì index entry vẫn trỏ tới "line pointer" gốc, line pointer này redirect tới tuple mới.

**2. Điều kiện (2 điều kiện bắt buộc):**
- **(a) UPDATE không thay đổi bất kỳ column nào được index:** nếu column có index thay đổi, index entry phải update → không thể HOT.
- **(b) Tuple mới phải fit trong cùng page:** nếu page đầy, PG fall back về regular update (tuple mới chèn page khác, index update).

**3. Lợi ích:**
- **Giảm WAL:** không ghi index change → WAL volume giảm đáng kể (liên hệ lesson 65: WAL là durability bottleneck).
- **Giảm I/O:** không cần read/write index pages.
- **Giữ page locality:** tuple cũ và mới cùng page → cache-friendly, giảm buffer pool miss.
- **Tăng throughput:** đặc biệt cho workload UPDATE nhiều trên column không index (ví dụ: update `last_login`, `status`, `counter`).

**4. HOT chain và VACUUM:**
- HOT chain có thể dài (nhiều UPDATE liên tiếp) → VACUUM "prune" chain bằng cách cập nhật line pointer trỏ thẳng tới tuple cuối cùng còn live.
- Nếu chain quá dài, read latency tăng (phải follow chain) → VACUUM thường xuyên giúp prune.

**5. Liên hệ PART 9 Bảng 6:** HOT update vs regular update — điều kiện, WAL, index maintenance.

---

#### Câu 5: pg_prepared_xacts hiển thị 1 row tồn tại 3 ngày. Vấn đề gì có thể xảy ra? Đề xuất fix.

**Đáp án:**

**1. Vấn đề (PART 5.5, 8 #3):**
- `PREPARE TRANSACTION 'foo'` prepare một transaction để commit sau, thậm chí từ session khác.
- Transaction này **giữ lock, giữ snapshot, và giữ XID** cho đến khi `COMMIT PREPARED` hoặc `ROLLBACK PREPARED`.
- Nếu application crash sau PREPARE mà không COMMIT/ROLLBACK, XID bị "leak" — không tiến tới, không lùi.

**2. Hậu quả (triple whammy):**
- **Giữ XID:** XID không tiến → `age(datfrozenxid)` tăng nhanh → đẩy nhanh tới wraparound (Symptom 2).
- **Giữ snapshot:** VACUUM không thể free tuple có xmin > snapshot đó → table bloat (Failure 2).
- **Giữ lock:** các transaction khác chờ lock → contention, deadlock potential.
- **Database bloat** dù autovacuum chạy bình thường.

**3. Fix:**
- **Ngắn hạn:**
  ```sql
  SELECT * FROM pg_prepared_xacts;  -- xem prepared transaction nào
  ROLLBACK PREPARED 'foo';          -- rollback nếu không cần
  -- hoặc
  COMMIT PREPARED 'foo';            -- commit nếu cần
  ```
- **Dài hạn:**
  - Set `max_prepared_transactions = 0` nếu không dùng 2PC (mặc định = 0 trong PG 16, nhưng nhiều legacy system bật).
  - Nếu có dùng 2PC, viết recovery script chạy lúc startup: `ROLLBACK PREPARED` mọi transaction older than 1 hour.
  - Alert khi `count(pg_prepared_xacts) > 0` (Prometheus + Grafana).

**4. Detection query (PART 8 #3):**
```sql
SELECT * FROM pg_prepared_xacts;
SELECT database, count(*) FROM pg_prepared_xacts GROUP BY database;
```

**5. Prevention:**
- Monitor `pg_prepared_xacts` định kỳ.
- Application dùng 2PC phải có recovery process: sau crash, scan `pg_prepared_xacts` và COMMIT/ROLLBACK dựa trên business logic.
- Best practice: tránh 2PC trừ khi thực sự cần (distributed transaction across heterogeneous systems).

---

### B. Câu hỏi tình huống (3 câu)

#### Câu 6: Giải thích tại sao MVCC cho phép "reader không block writer" và "writer không block reader". So sánh với 2PL truyền thống.

**Đáp án:**

**1. MVCC trong PostgreSQL (PART 4.1, 4.2):**
- **Nguyên tắc:** không bao giờ overwrite tuple cũ, chỉ mark nó "dead" (set xmax) và chèn tuple mới (xmin = XID hiện tại).
- **Reader:** đọc từ snapshot của mình (xmin, xmax, xip_list), không cần acquire lock trên tuple. Reader thấy version của tuple tại thời điểm snapshot được lấy.
- **Writer:** khi UPDATE/DELETE, tạo version mới (tuple mới với xmin = XID hiện tại) và mark tuple cũ với xmax = XID hiện tại. Writer không cần chờ reader.

**2. Tại sao reader không block writer:**
- Reader không giữ lock nào trên tuple (chỉ đọc từ snapshot).
- Writer tạo version mới, không cần exclusive lock trên version cũ.
- Ví dụ: T1 (snapshot 749) đọc tuple A (xmin=700, xmax=0). T2 UPDATE A (XID=750) → tạo tuple B (xmin=750, xmax=0), set xmax của A = 750. T1 vẫn thấy A (vì snapshot 749 < 750) → reader T1 không bị block.

**3. Tại sao writer không block reader:**
- Reader đọc từ snapshot cố định, không quan tâm writer đang làm gì.
- Writer tạo version mới, reader với snapshot cũ vẫn thấy version cũ.
- Ví dụ: T2 UPDATE A (XID=750). T1 (snapshot 749) SELECT A → thấy version cũ (xmin=700) vì snapshot 749 < 750.

**4. So sánh với 2PL (Two-Phase Locking) truyền thống:**

| Aspect | MVCC (PostgreSQL) | 2PL thuần (ví dụ: SQL Server hint) |
|--------|-------------------|-------------------------------------|
| Reader block writer? | Không | Có (khi reader giữ shared lock, writer chờ exclusive lock) |
| Writer block reader? | Không | Có (khi writer giữ exclusive lock, reader chờ shared lock) |
| Space overhead | Cao (nhiều version tuple, cần VACUUM) | Thấp (chỉ 1 version) |
| Cleanup cost | Định kỳ (VACUUM) | Không |
| Read latency | Có thể cao (follow version chain) | Thấp (đọc trực tiếp) |
| Throughput (read-heavy) | Cao | Thấp (nhiều contention) |
| Throughput (write-heavy) | Trung bình (VACUUM cost) | Cao (ít overhead) |

**5. Liên hệ PART 9 Bảng 2:** MVCC vs 2PL vs Hybrid (InnoDB dùng MVCC cho read, 2PL cho write).

**6. Trade-off:**
- MVCC phù hợp read-heavy OLTP (web app, reporting).
- 2PL phù hợp write-heavy (batch processing, ETL).
- PostgreSQL chọn MVCC vì workload thực tế thường read-heavy (80/20 rule).

---

#### Câu 7: Một table có 100M rows, autovacuum_vacuum_scale_factor = 0.2 (mặc định). Tại sao setting này có vấn đề? Đề xuất configuration cho large table.

**Đáp án:**

**1. Vấn đề (PART 8 #1):**
- `autovacuum_vacuum_scale_factor = 0.2` nghĩa là autovacuum chỉ chạy khi **20% số row dead**.
- Với table 100M rows: 20% = **20M dead rows** → autovacuum chỉ chạy khi có 20M dead tuple.
- **Hậu quả:**
  - Table bloat nghiêm trọng: 20M dead tuple chiếm space, tăng sequential scan time.
  - Query chậm dần đều: phải scan qua dead tuple.
  - Wraparound risk: dead tuple không được freeze → `age(datfrozenxid)` tăng nhanh.

**2. Tại sao setting mặc định sai cho large table:**
- Scale factor 0.2 OK cho table nhỏ (1M rows → 200K dead = chấp nhận được).
- Nhưng 100M rows → 20M dead = quá lớn, bloat 20% trước khi vacuum chạy.
- Threshold quá cao → vacuum chạy quá muộn, không kịp cleanup.

**3. Đề xuất configuration:**
```sql
-- Per-table setting (khuyến nghị cho large table)
ALTER TABLE large_table SET (
  autovacuum_vacuum_scale_factor = 0.01,    -- vacuum khi 1% dead (1M rows)
  autovacuum_vacuum_threshold = 10000,      -- threshold nhỏ
  autovacuum_analyze_scale_factor = 0.005,  -- analyze khi 0.5% thay đổi
  autovacuum_vacuum_cost_delay = 2ms,       -- chạy nhanh hơn (mặc định 20ms)
  autovacuum_vacuum_cost_limit = 1000       -- tăng cost limit (mặc định 200)
);
```

**4. Giải thích tham số:**
- `autovacuum_vacuum_scale_factor = 0.01`: vacuum khi 1% dead → 1M dead rows (thay vì 20M).
- `autovacuum_vacuum_threshold = 10000`: threshold tuyệt đối nhỏ.
- `autovacuum_vacuum_cost_delay = 2ms`: giảm delay → vacuum chạy nhanh hơn, ít ảnh hưởng query.
- `autovacuum_vacuum_cost_limit = 1000`: tăng cost limit → vacuum làm nhiều work hơn trước khi pause.

**5. Monitoring (PART 8 #1 detection query):**
```sql
SELECT relname, n_live_tup, n_dead_tup,
       round(100.0 * n_dead_tup / nullif(n_live_tup, 0), 2) AS dead_pct,
       last_autovacuum
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC LIMIT 20;
```
- Alert khi `dead_pct > 10%` (thay vì 20%).

**6. Liên hệ PART 9 Bảng 4:** VACUUM frequency vs I/O cost — aggressive vacuum (scale_factor=0.01) giữ table ổn định, phân tán I/O cost.

**7. Trade-off:**
- Vacuum thường xuyên hơn → I/O cost cao hơn nhưng phân tán (không dồn).
- Query latency ổn định (không chậm dần).
- Wraparound risk thấp.

---

#### Câu 8: Application của bạn có retry rate 15% khi dùng Serializable. Phân tích nguyên nhân và đề xuất 3 giải pháp.

**Đáp án:**

**1. Phân tích nguyên nhân (PART 5.1, 8 #5):**
- Serializable dùng SSI (Serializable Snapshot Isolation) → track read-write dependency.
- Retry rate 15% nghĩa là 15% transaction bị abort với error `could not serialize access due to read/write dependencies among transactions`.
- **Root cause:** quá nhiều read-write conflict → SSI detect cycle trong dependency graph → abort transaction.

**2. Nguyên nhân cụ thể:**
- **Transaction dài:** đọc nhiều row, xử lý 30s-5 phút, rồi ghi → window cho conflict lớn.
- **Read pattern overlap cao:** nhiều transaction đọc cùng set row (hot rows).
- **Write pattern conflict:** T1 đọc A, T2 ghi A; T1 ghi B, T2 đọc B → write skew → cycle.
- **High contention:** 10k+ TPS, nhiều transaction cùng access hot table.

**3. Ba giải pháp:**

**Giải pháp 1: Giữ transaction ngắn nhất có thể**
- Chia transaction dài thành nhiều transaction nhỏ.
- Ví dụ: thay vì 1 transaction đọc 100 row, xử lý, ghi 100 row → chia thành 10 transaction, mỗi transaction 10 row.
- **Lợi ích:** giảm window cho conflict, retry rate giảm.
- **Trade-off:** nhiều round-trip hơn, nhưng mỗi round-trip nhanh hơn.

**Giải pháp 2: Đọc và ghi cùng set row trong cùng transaction**
- Nếu T1 đọc A và B, T1 nên ghi A và B trong cùng transaction (không để T2 ghi A giữa chừng).
- **Lợi ích:** giảm read-write conflict.
- **Trade-off:** tăng lock duration, nhưng giảm retry.

**Giải pháp 3: Partition data để giảm overlap**
- Partition table theo region, user_id, hoặc time → mỗi transaction chỉ access 1 partition.
- Ví dụ: `orders` partition by `user_id % 10` → transaction của user 1 chỉ access partition 1.
- **Lợi ích:** giảm conflict rate vì transaction không overlap.
- **Trade-off:** partition maintenance, query phải include partition key.

**4. Giải pháp thay thế (nếu retry rate vẫn cao):**
- **Downgrade sang Repeatable Read + application-level conflict detection:**
  - Repeatable Read không bắt write skew, nhưng application có thể check (ví dụ: read A và B, check invariant, nếu fail → retry).
  - Retry rate thấp hơn (chỉ write-write conflict).
- **Dùng SELECT FOR UPDATE cho hot rows:**
  - Pessimistic lock → tuần tự hóa, không retry.
  - Trade-off: throughput giảm dưới high contention.

**5. Liên hệ Case Study PART 11:** Fintech X có retry rate 0.04% sau khi optimize (partition data, Redis pre-check). Target: < 0.1%.

**6. Monitoring:**
- Application log: count `SerializationFailure` (SQLSTATE 40001).
- `pg_stat_database.conflicts` (nếu có replication).
- Alert khi retry rate > 5%.

---

### C. Câu hỏi phân tích (2 câu)

#### Câu 9 (Tracing): Cho 3 transaction T1 (XID=100), T2 (XID=101), T3 (XID=102). T1 BEGIN at snapshot (100, 100, []). T2 UPDATE row A (xmin=101, xmax=0). T3 DELETE row A (xmin=101, xmax=103). T2 COMMIT. T3 đang active. T1 SELECT row A. Kết quả? Explain step by step.

**Đáp án:**

**Step-by-step trace:**

**1. Initial state:**
- Row A: xmin=101, xmax=0 (do T2 tạo ra, chưa bị xóa).
- T1 snapshot: (xmin=100, xmax=100, xip_list=[]).
  - Nghĩa là: mọi XID < 100 đã commit, mọi XID >= 100 chưa commit (hoặc chưa bắt đầu).

**2. T2 UPDATE row A (XID=101):**
- T2 tạo version mới: row A' (xmin=101, xmax=0).
- Row A cũ (nếu có) được mark với xmax=101.
- T2 COMMIT → row A' (xmin=101) committed.

**3. T3 DELETE row A (XID=102):**
- T3 mark row A' với xmax=103 (giả sử XID của T3 là 103, không phải 102 — đề bài nói xmax=103).
- T3 đang active (chưa commit).

**4. T1 SELECT row A với snapshot (100, 100, []):**

**Kiểm tra visibility của row A' (xmin=101, xmax=103):**

**Bước 1 — Kiểm tra phần tạo (xmin=101):**
- `t_xmin = 101 >= S.xmax (100)` → xmin >= snapshot.xmax → tuple được tạo bởi transaction chưa commit tại thời điểm snapshot → **phần tạo INVISIBLE**.
- Cách hiểu: XID 101 > 100 (xmax của snapshot), nghĩa là tại thời điểm snapshot được lấy, transaction 101 chưa bắt đầu (hoặc chưa commit). Do đó tuple này "chưa tồn tại" trong mắt T1.

**Bước 2 — Kết luận:**
- Vì phần tạo (xmin=101) đã invisible → tuple hoàn toàn **INVISIBLE** với T1.
- T1 sẽ KHÔNG thấy row A (version A').

**5. Kiểm tra version cũ (nếu có):**
- Giả sử trước khi T2 UPDATE, có row A_old (xmin=99, xmax=101).
- Kiểm tra visibility của A_old với snapshot (100, 100, []):
  - Phần tạo: `t_xmin = 99 < S.xmin (100)` và `99` không trong xip_list (empty) → đã commit trước snapshot → **VISIBLE** (về phần tạo).
  - Phần xóa: `t_xmax = 101 >= S.xmax (100)` → việc xóa chưa commit tại thời điểm snapshot → tuple vẫn **VISIBLE**.
- Kết luận: T1 thấy row A_old (version trước khi T2 UPDATE).

**6. Kết quả cuối cùng:**
- **T1 SELECT row A → thấy version A_old (xmin=99, xmax=101)** — state tại thời điểm snapshot (trước khi T2 UPDATE).
- T1 không thấy A' (xmin=101) vì snapshot cố định tại XID 100.

**7. Liên hệ Demo 3.2:** Reader với REPEATABLE READ thấy version cũ cả 2 lần SELECT, bất kể writer commit.

---

#### Câu 10 (Tracing): Trace lifecycle của một tuple từ INSERT → UPDATE → DELETE → VACUUM. Với mỗi step, chỉ ra xmin, xmax, t_ctid, và tuple có visible cho snapshot hiện tại hay không.

**Đáp án:**

**Giả sử:**
- Transaction T1 (XID=100) INSERT row.
- Transaction T2 (XID=101) UPDATE row.
- Transaction T3 (XID=102) DELETE row.
- VACUUM chạy sau khi T3 COMMIT.
- Snapshot hiện tại: (xmin=103, xmax=103, []) — sau khi T3 COMMIT.

**Step 1: INSERT (T1, XID=100)**
- **Action:** T1 INSERT row A.
- **Tuple state:**
  - `xmin = 100` (T1 tạo ra tuple).
  - `xmax = 0` (chưa bị xóa/update).
  - `t_ctid = (0, 1)` (page 0, line pointer 1).
- **Visibility với snapshot (103, 103, []):**
  - Phần tạo: `xmin = 100 < S.xmin (103)` và `100` không trong xip_list → đã commit → **VISIBLE**.
  - Phần xóa: `xmax = 0` → chưa bị xóa → **VISIBLE**.
  - **Kết quả: VISIBLE.**

**Step 2: UPDATE (T2, XID=101)**
- **Action:** T2 UPDATE row A → tạo version mới A'.
- **Tuple state (version cũ A):**
  - `xmin = 100` (không đổi).
  - `xmax = 101` (T2 mark tuple cũ là deleted).
  - `t_ctid = (0, 2)` (trỏ tới version mới A').
- **Tuple state (version mới A'):**
  - `xmin = 101` (T2 tạo ra).
  - `xmax = 0` (chưa bị xóa).
  - `t_ctid = (0, 2)` (page 0, line pointer 2).
- **Visibility với snapshot (103, 103, []):**
  - **Version cũ A:**
    - Phần tạo: `xmin = 100 < 103` → đã commit → VISIBLE.
    - Phần xóa: `xmax = 101 < 103` và `101` không trong xip_list → đã xóa trước snapshot → **INVISIBLE**.
    - **Kết quả: INVISIBLE.**
  - **Version mới A':**
    - Phần tạo: `xmin = 101 < 103` → đã commit → VISIBLE.
    - Phần xóa: `xmax = 0` → chưa bị xóa → VISIBLE.
    - **Kết quả: VISIBLE.**
  - **Snapshot thấy A' (version mới).**

**Step 3: DELETE (T3, XID=102)**
- **Action:** T3 DELETE row A' → mark xmax.
- **Tuple state (version cũ A):**
  - `xmin = 100, xmax = 101, t_ctid = (0, 2)` (không đổi).
- **Tuple state (version mới A'):**
  - `xmin = 101` (không đổi).
  - `xmax = 102` (T3 mark deleted).
  - `t_ctid = (0, 2)` (không đổi).
- **Visibility với snapshot (103, 103, []):**
  - **Version cũ A:** INVISIBLE (xmax=101 < 103, đã xóa).
  - **Version mới A':**
    - Phần tạo: `xmin = 101 < 103` → đã commit → VISIBLE.
    - Phần xóa: `xmax = 102 < 103` và `102` không trong xip_list → đã xóa trước snapshot → **INVISIBLE**.
    - **Kết quả: INVISIBLE.**
  - **Snapshot không thấy tuple nào (đã bị DELETE).**

**Step 4: VACUUM**
- **Action:** VACUUM dọn dead tuple.
- **Tuple state sau VACUUM:**
  - **Version cũ A:** removed (xmax=101 đã commit, không còn transaction nào cần thấy).
  - **Version mới A':** removed (xmax=102 đã commit, không còn transaction nào cần thấy).
- **Page state:** chỉ còn line pointer, không còn tuple.
- **Visibility với snapshot (103, 103, []):**
  - Không còn tuple → **không thấy gì.**

**Summary table:**

| Step | Tuple | xmin | xmax | t_ctid | Visible (snapshot 103)? |
|------|-------|------|------|--------|--------------------------|
| INSERT | A | 100 | 0 | (0,1) | VISIBLE |
| UPDATE | A (old) | 100 | 101 | (0,2) | INVISIBLE |
| UPDATE | A' (new) | 101 | 0 | (0,2) | VISIBLE |
| DELETE | A' | 101 | 102 | (0,2) | INVISIBLE |
| VACUUM | A, A' | — | — | — | removed |

**Liên hệ Lab 64.1:** quan sát tuple chain qua pageinspect, thấy xmin/xmax thay đổi qua từng step.

---

### D. Câu hỏi Staff (1 câu)

#### Câu 11 (System design): Thiết kế hệ thống payment ledger chịu tải 50.000 TPS với correctness guarantee (không phantom money). Chọn isolation level, partition strategy, conflict resolution mechanism. Trade-off giữa throughput, latency, và correctness — đưa ra con số ước tính cho mỗi phương án.

**Đáp án mẫu (Staff Engineer level, theo PART 11 case study):**

**1. Yêu cầu:**
- 50,000 TPS peak.
- Correctness: không phantom money (tổng debit = tổng credit tại mọi thời điểm).
- P99 latency < 100ms.
- Zero data inconsistency.

**2. Isolation level: SERIALIZABLE (SSI)**
- **Lý do:** chỉ có Serializable ngăn được write skew và read-write anomaly (PART 5.1, Câu 3).
- **Chi phí:** throughput giảm 3-10%, retry rate 1-15% (PART 9 Bảng 1).
- **Target:** retry rate < 0.1% (theo case study PART 11).

**3. Partition strategy:**
```sql
-- Partition ledger_balance theo region (data residency compliance)
ALTER TABLE ledger_balance PARTITION BY LIST (region) (
  PARTITION p_asia VALUES IN ('VN', 'SG', 'JP'),
  PARTITION p_eu VALUES IN ('DE', 'FR', 'UK'),
  PARTITION p_us VALUES IN ('US', 'CA'),
  PARTITION p_other VALUES IN (DEFAULT)
);

-- Partition payment_order theo time (hot/warm/cold)
ALTER TABLE payment_order PARTITION BY RANGE (created_at) (
  PARTITION p_hot  VALUES LESS THAN ('2026-12-24'),  -- 7 ngày gần
  PARTITION p_warm VALUES LESS THAN ('2026-10-01'),  -- 90 ngày
  PARTITION p_cold VALUES LESS THAN MAXVALUE
);
```
- **Lợi ích:** giảm conflict rate vì transaction chỉ access 1 partition.
- **Trade-off:** partition maintenance, query phải include partition key.

**4. Conflict resolution mechanism:**
- **Idempotency key:** dùng Redis atomic `SETNX` trước, sync DB sau → giảm 95% conflict (PART 11 Phase 2).
- **Optimistic locking cho non-critical:** version column cho metadata update (retry khi version mismatch).
- **Pessimistic locking cho hot rows:** `SELECT FOR UPDATE` cho ledger_balance row (tránh write skew).

**5. Architecture:**
```
Application Layer
  ↓
Redis (idempotency key, fast path)
  ↓
PostgreSQL Primary (Serializable, 50k TPS)
  ↓ (logical replication)
PostgreSQL Replica 1 (read-only, reporting)
PostgreSQL Replica 2 (read-only, analytics)
```

**6. Trade-off table:**

| Phương án | Throughput | Latency P99 | Retry Rate | Correctness | Recommendation |
|-----------|------------|-------------|------------|-------------|----------------|
| Read Committed | 50k TPS | 30ms | 0% | KHÔNG (phantom money) | KHÔNG dùng |
| Repeatable Read | 48k TPS | 35ms | <1% | Partial (write skew) | KHÔNG dùng |
| Serializable (no partition) | 45k TPS | 50ms | 10-15% | YES | KHÔNG (retry cao) |
| Serializable + partition | 49k TPS | 45ms | 0.04% | YES | **DÙNG** |
| Serializable + partition + Redis | 50k TPS | 42ms | 0.03% | YES | **TỐT NHẤT** |

**7. Con số ước tính:**
- **Baseline (Serializable, no optimization):** 45k TPS, P99 50ms, retry 15%.
- **Sau partition:** 49k TPS, P99 45ms, retry 0.5%.
- **Sau Redis pre-check:** 50k TPS, P99 42ms, retry 0.03%.
- **Chi phí:** 3 tuần optimize (theo case study PART 11), 8 engineer.

**8. Monitoring & alert:**
| Metric | Target | Alert |
|--------|--------|-------|
| TPS | 50k | drop > 20% |
| P99 latency | < 50ms | > 100ms |
| Retry rate | < 0.1% | > 1% |
| Replication lag | < 1s | > 5s |
| Data inconsistency | 0 | > 0 (critical) |

**9. Staff-level insight:**
- **Isolation level là architectural decision, không phải configuration** (PART 11 takeaway).
- **Partition data là vũ khí mạnh nhất chống contention** — giảm conflict rate trước khi đổi isolation level.
- **Gradual rollout với metric rõ ràng** (retry rate, latency) quan trọng hơn "big bang" migration.
- **Document decision và rationale** — 2 năm sau, người khác sẽ hỏi "tại sao dùng Serializable?" và cần câu trả lời.

**10. Liên hệ case study PART 11:** Fintech X 12k TPS → 50k TPS, retry rate 0.04%, zero inconsistency sau 6 tuần migrate.

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 64.1 — Quan sát MVCC tuple chain và visibility (45–60 phút)

**Mục tiêu:** Trực tiếp thấy tuple version chain, hiểu xmin/xmax, và tại sao reader thấy state cũ.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:**
```sql
CREATE TABLE observable (id INT, val TEXT);
INSERT INTO observable VALUES (1, 'v1');
SELECT ctid, xmin, xmax FROM observable;
-- Expected: ctid=(0,1), xmin=<current_xid>, xmax=0
```

**Bước 2 — Session A: BEGIN REPEATABLE READ**
```sql
-- Session A
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT val, xmin, xmax FROM observable WHERE id = 1;
-- Ghi lại: val='v1', xmin=748, xmax=0
```

**Bước 3 — Session B: UPDATE**
```sql
-- Session B
UPDATE observable SET val = 'v2' WHERE id = 1;
SELECT txid_current();
-- Ghi lại: XID=752
```

**Bước 4 — Session A: SELECT lại (trước khi B COMMIT)**
```sql
-- Session A
SELECT val, xmin, xmax FROM observable WHERE id = 1;
-- Expected: vẫn thấy 'v1', xmin=748, xmax=0 (snapshot cố định)
```

**Bước 5 — Session B: COMMIT**
```sql
-- Session B
COMMIT;
```

**Bước 6 — Session A: SELECT lại (sau khi B COMMIT)**
```sql
-- Session A
SELECT val, xmin, xmax FROM observable WHERE id = 1;
-- Expected: VẪN thấy 'v1', xmin=748, xmax=0 (snapshot cố định đến COMMIT)
```

**Bước 7 — Session A: COMMIT và SELECT lại**
```sql
-- Session A
COMMIT;
SELECT val, xmin, xmax FROM observable WHERE id = 1;
-- Expected: bây giờ thấy 'v2', xmin=752, xmax=0
```

**Bước 8 — pageinspect: quan sát tuple chain**
```sql
CREATE EXTENSION IF NOT EXISTS pageinspect;
SELECT lp, t_xmin, t_xmax, t_ctid
FROM heap_page_items(get_raw_page('observable', 0));
-- Expected: 2 tuples
-- lp=1: t_xmin=748, t_xmax=752, t_ctid=(0,2)  -- version cũ
-- lp=2: t_xmin=752, t_xmax=0, t_ctid=(0,2)     -- version mới
```

**Bước 9 — VACUUM và quan sát**
```sql
VACUUM observable;
SELECT lp, t_xmin, t_xmax, t_ctid
FROM heap_page_items(get_raw_page('observable', 0));
-- Expected: chỉ còn 1 tuple (version cũ đã bị remove)
-- lp=1: t_xmin=752, t_xmax=0, t_ctid=(0,1)  -- version mới
```

**Acceptance criteria:**
- [x] Giải thích được tại sao Session A thấy 'v1' sau khi B commit (snapshot isolation)
- [x] Chỉ ra được t_xmin, t_xmax của mỗi tuple trong pageinspect output
- [x] Giải thích được tại sao VACUUM remove tuple v1 (xmax đã commit, không còn transaction nào cần thấy nó)
- [x] Vẽ được tuple chain: v1 (ctid 0,1) → v2 (ctid 0,2) qua t_ctid

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Setup đúng (10%), Session A thấy 'v1' cả 2 lần (15%), pageinspect thấy 2 tuples (15%), VACUUM remove tuple cũ (10%) |
| **Code quality** | 30% | Dùng đúng pageinspect query (10%), giải thích xmin/xmax đúng (10%), vẽ tuple chain đúng (10%) |
| **Understanding** | 20% | Giải thích snapshot isolation đúng (10%), giải thích VACUUM cleanup đúng (10%) |

---

### Lab 64.2 — Simulate XID wraparound và quan sát anti-wraparound mechanism (60–90 phút)

**Mục tiêu:** Hiểu XID wraparound, tại sao nó nguy hiểm, và VACUUM FREEZE ngăn chặn nó như thế nào.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup custom config:**
```bash
# postgresql.conf
autovacuum_freeze_max_age = 100000
vacuum_freeze_min_age = 50000
```
```sql
-- Restart PostgreSQL
SHOW autovacuum_freeze_max_age;
-- Expected: 100000
```

**Bước 2 — Tạo table và INSERT:**
```sql
CREATE TABLE test_freeze (id SERIAL, val TEXT);
INSERT INTO test_freeze (val) SELECT 'initial' FROM generate_series(1, 1000);
```

**Bước 3 — Tiêu thụ XID:**
```sql
DO $$ BEGIN
  FOR i IN 1..50000 LOOP
    PERFORM txid_current();
  END LOOP;
END $$;
```

**Bước 4 — Kiểm tra age:**
```sql
SELECT age(datfrozenxid) FROM pg_database WHERE datname = current_database();
-- Ghi lại age (ví dụ: 50000)
```

**Bước 5 — UPDATE để tạo dead tuple:**
```sql
UPDATE test_freeze SET val = 'updated';
```

**Bước 6 — Lặp lại step 3-5 cho đến khi age > 100000:**
```sql
-- Lặp lại 2-3 lần
DO $$ BEGIN
  FOR i IN 1..50000 LOOP
    PERFORM txid_current();
  END LOOP;
END $$;
UPDATE test_freeze SET val = 'updated_again';
```

**Bước 7 — Quan sát autovacuum freeze:**
```sql
-- Chờ autovacuum chạy (hoặc VACUUM thủ công)
VACUUM FREEZE test_freeze;

SELECT xmin, age(xmin), val FROM test_freeze LIMIT 5;
-- Expected: xmin = 2 (FrozenTransactionId), age(xmin) = age của database
```

**Bước 8 — Thảo luận:**
- **Tại sao xmin = 2 nghĩa là "tuple này đã tồn tại từ trước mọi transaction có thể thấy"?**
  - FrozenTransactionId (2) là XID đặc biệt, luôn được coi là "đã commit" với mọi snapshot.
  - Khi tuple có xmin = 2, nó không phụ thuộc vào XID gốc → PG có thể discard thông tin về XID cũ → ngăn wraparound.

**Acceptance criteria:**
- [x] Giải thích được tại sao age(datfrozenxid) tăng và ý nghĩa của nó
- [x] Chỉ ra được tuple có xmin = 2 sau VACUUM FREEZE
- [x] Tính được: với autovacuum_freeze_max_age = 200M (mặc định), bao lâu thì wraparound nếu database có 1000 TPS liên tục?
  - **Đáp án:** 200,000,000 / 1000 / 3600 / 24 = **2.3 ngày**
- [x] Giải thích được tại sao wraparound nguy hiểm: tuple cũ có thể "biến mất" vì XID comparison wrap around → data corruption

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Setup đúng config (10%), tiêu thụ XID thành công (10%), thấy xmin=2 sau freeze (20%), tính được thời gian wraparound (10%) |
| **Code quality** | 30% | Dùng đúng pg_database query (10%), giải thích FrozenTransactionId đúng (10%), giải thích wraparound danger đúng (10%) |
| **Understanding** | 20% | Giải thích tại sao VACUUM FREEZE ngăn wraparound (10%), đề xuất monitoring (10%) |

---

### Lab 64.3 — Deadlock detection và resolution (45 phút)

**Mục tiêu:** Tạo deadlock tường minh, quan sát detection mechanism, và hiểu deadlock_timeout.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:**
```sql
CREATE TABLE lock_a (id INT);
CREATE TABLE lock_b (id INT);
INSERT INTO lock_a VALUES (1);
INSERT INTO lock_b VALUES (1);
```

**Bước 2 — Session A: LOCK TABLE lock_a**
```sql
-- Session A
BEGIN;
LOCK TABLE lock_a;
```

**Bước 3 — Session B: LOCK TABLE lock_b**
```sql
-- Session B
BEGIN;
LOCK TABLE lock_b;
```

**Bước 4 — Session A: LOCK TABLE lock_b (block)**
```sql
-- Session A
LOCK TABLE lock_b;
-- Session A block (chờ session B release lock_b)
```

**Bước 5 — Session B: LOCK TABLE lock_a (DEADLOCK)**
```sql
-- Session B
LOCK TABLE lock_a;
-- Expected: ERROR: deadlock detected
-- DETAIL: Process 1001 waits for AccessExclusiveLock on relation lock_b; blocked by process 1002.
--         Process 1002 waits for AccessExclusiveLock on relation lock_a; blocked by process 1001.
```

**Bước 6 — Session B rollback, session A thành công**
```sql
-- Session B (sau khi bị abort)
ROLLBACK;

-- Session A (tiếp tục)
COMMIT;
```

**Bước 7 — Kiểm tra deadlock_timeout**
```sql
SHOW deadlock_timeout;
-- Expected: 1s (mặc định)
```
- **Giải thích:** PG đợi 1s trước khi check deadlock vì check deadlock graph tốn CPU. Nếu wait ngắn hơn 1s, có thể chỉ là temporary contention → không cần check.

**Bước 8 — Xem log**
```bash
# PostgreSQL log
grep "deadlock detected" /var/log/postgresql/postgresql-*.log
```

**Bước 9 — Query "ai đang chờ ai" (từ PART 3.7)**
```sql
-- Session 3 (trong khi deadlock đang xảy ra)
SELECT
    blocked.pid AS blocked_pid,
    blocked.query AS blocked_query,
    blocking.pid AS blocking_pid,
    blocking.query AS blocking_query,
    now() - blocked.query_start AS duration
FROM pg_stat_activity blocked
JOIN pg_locks bl ON bl.pid = blocked.pid AND NOT bl.granted
JOIN pg_locks gl ON gl.locktype = bl.locktype
    AND gl.relation IS NOT DISTINCT FROM bl.relation
    AND gl.pid != bl.pid
    AND gl.granted
JOIN pg_stat_activity blocking ON blocking.pid = gl.pid
ORDER BY duration DESC;
```

**Bước 10 — Thảo luận:**
- **Tại sao PG abort session B mà không phải session A?**
  - Deadlock victim selection: PG chọn transaction đã làm ít work hơn (để minimize wasted work).
  - Trong lab này, cả 2 transaction đều mới BEGIN → PG chọn random (hoặc dựa trên priority).

**Acceptance criteria:**
- [x] Tạo được deadlock và quan sát error message
- [x] Giải thích được wait-for graph: A → B → A (cycle)
- [x] Giải thích được tại sao deadlock_timeout tồn tại (performance: check deadlock graph tốn CPU, chỉ check khi có vẻ như wait lâu)
- [x] Đề xuất được 2 cách prevent deadlock trong application: (1) lock ordering nhất quán; (2) lock timeout + retry

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Tạo deadlock thành công (20%), quan sát error message đúng (15%), dùng pg_locks query đúng (15%) |
| **Code quality** | 30% | Giải thích wait-for graph đúng (10%), giải thích deadlock_timeout đúng (10%), đề xuất prevention đúng (10%) |
| **Understanding** | 20% | Giải thích victim selection đúng (10%), đề xuất lock ordering strategy (10%) |

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian (toàn bài):** ~180 phút (3 giờ)

**Phân bổ gợi ý:**
- **PART 1–2 (Learning Objectives + Problem First):** 15 phút
- **PART 3 (Runnable Code First — Python demo + Java deadlock + SQL):** 30 phút
- **PART 4–5 (First Principles + Deep Technical):** 30 phút
- **PART 6–9 (Visual + Real-World + Failure + Trade-offs):** 25 phút
- **PART 10 (Labs):** 150 phút (45' + 60-90' + 45')
- **PART 11–12 (Staff + Assessment):** 20 phút
- **PART 13–14 (Flashcards + Summary):** 10 phút

**Chi tiết Labs (tổng 150-195 phút):**
- **Lab 64.1 (MVCC tuple chain):** 45-60 phút *(cần Docker PostgreSQL 16 + pageinspect)*
- **Lab 64.2 (XID wraparound):** 60-90 phút *(cần custom config, tiêu thụ XID — có thể chạy background)*
- **Lab 64.3 (Deadlock):** 45 phút *(nhẹ nhất, chạy được trên Docker local)*

**Recommendation:** Trong 180 phút chuẩn: ưu tiên **Lab 64.3 (45') + Lab 64.1 (60')** = 105 phút labs + đọc code PART 3. Lab 64.2 cần tiêu thụ XID — nếu không có thời gian, chạy Demo 3.5 (Python script đo khoảng cách XID) + giải thích lý thuyết.

**Code verification (PART 3):**
- **Python demo1_mvcc_reader.py:** `python demo1_mvcc_reader.py` → reader thấy 'v1' cả 2 lần (snapshot isolation).
- **Python demo2_lost_update.py:** `python demo2_lost_update.py` → RC: Alice=-200 (lost update), RR: serialization_failure, FOR UPDATE: insufficient_funds.
- **Java DeadlockDemo.java:** `javac DeadlockDemo.java && java DeadlockDemo` → deadlock detected error.

---

## PHẦN 4: CÂU TỰ KIỂM TRA

**Bài không có section "câu tự kiểm" riêng** — PART 12 (11 câu) + PART 13 flashcards + PART 14 completion checklist cover vai trò này.

**Flashcards (PART 13) — 8 cards, đáp án để tự chấm:**

| # | Câu | Đáp án |
|---|-----|--------|
| 1 | MVCC là gì? Tại sao PostgreSQL dùng MVCC? | Multi-Version Concurrency Control. Cho phép reader không block writer và ngược lại bằng cách giữ nhiều version của mỗi tuple. PostgreSQL chọn MVCC vì workload đọc nhiều hơn ghi, và MVCC cho throughput cao hơn lock-based approach dưới read-heavy workload |
| 2 | xmin và xmax trong tuple header nghĩa là gì? | xmin = XID của transaction tạo ra tuple này. xmax = XID của transaction xóa hoặc cập nhật tuple này (0 nếu chưa bị xóa/cập nhật). Khi UPDATE, PG chèn tuple mới (xmin = XID hiện tại) và set xmax của tuple cũ = XID hiện tại |
| 3 | Snapshot (xmin, xmax, xip_list) dùng để làm gì? | Snapshot quyết định tuple nào "visible" cho transaction. xmin: mọi XID < xmin đã commit. xmax: mọi XID >= xmax chưa commit. xip_list: XID đang active trong [xmin, xmax). Tuple visible nếu xmin đã commit (không trong xip_list) và xmax = 0 hoặc xmax chưa commit |
| 4 | XID wraparound là gì? Tại sao nó nguy hiểm? | XID là 32-bit, sau ~2 tỷ transaction sẽ wrap around về 0. PG dùng signed comparison, nên XID 3 tỷ "nhỏ hơn" XID 1 tỷ. Nếu không freeze tuple cũ, tuple có xmin = 3 tỷ có thể bị coi là "chưa commit" (vì 3 tỷ > 1 tỷ trong signed comparison) → data corruption. VACUUM FREEZE đổi xmin thành FrozenTransactionId (2) để ngăn điều này |
| 5 | HOT (Heap-Only Tuple) update là gì? Điều kiện? | HOT update: khi UPDATE không thay đổi column được index, tuple mới chèn vào cùng page với tuple cũ, index không cần update. Điều kiện: (1) UPDATE không đổi index column; (2) tuple mới fit trong cùng page. Lợi ích: giảm WAL, giảm I/O, giữ page locality |
| 6 | Serializable Snapshot Isolation (SSI) khác Repeatable Read chỗ nào? | Repeatable Read: snapshot cố định, ngăn dirty read và non-repeatable read, nhưng không ngăn write skew. SSI (Serializable): thêm predicate lock và read-write dependency tracking, detect và abort transaction tạo write skew. Chi phí: 3-10% throughput giảm, retry rate 1-15% |
| 7 | Tại sao long-running transaction nguy hiểm cho VACUUM? | Transaction giữ snapshot từ lúc BEGIN. VACUUM không thể free tuple có xmin > snapshot.xmin vì transaction đó có thể vẫn cần thấy chúng. Nếu transaction giữ snapshot 1 giờ, VACUUM không cleanup dead tuple tạo ra trong 1 giờ đó → table bloat. Fix: giữ transaction ngắn, set idle_in_transaction_session_timeout |
| 8 | SELECT FOR UPDATE vs Serializable — khi nào dùng cái nào? | FOR UPDATE: pessimistic lock, application phải biết mình cần lock gì. Throughput cao dưới low contention, nhưng có thể deadlock. Serializable: optimistic, PG tự detect conflict, application đơn giản hơn, nhưng retry rate cao dưới high contention. Rule: conflict rate < 1% → Serializable; > 10% → FOR UPDATE với lock ordering nhất quán |

**Completion Criteria (PART 14) — self-check:**
- [ ] Chạy được Lab 64.1–64.3 với mọi acceptance criterion
- [ ] Giải thích được MVCC và snapshot visibility rule bằng chính pageinspect output của mình
- [ ] Truy vết được lifecycle XID từ BEGIN đến FREEZE; tính được khoảng cách XID tới wraparound
- [ ] Giải thích được tại sao Read Committed không chặn lost update, và cái giá của Serializable (retry rate, throughput)
- [ ] Tạo được deadlock, đọc được wait-for graph từ pg_locks/pg_stat_activity
- [ ] Đề xuất được autovacuum config cho table 100M rows và giải thích tại sao scale_factor mặc định sai
- [ ] Thiết kế được concurrency strategy (isolation level + lock/optimistic + partition) cho bài toán banking có justification bằng số liệu (Câu 11)
- [ ] Tự giải thích được 8 flashcards cho người khác
- [ ] Trả lời được 5+3+2+1 câu assessment (tự chấm, target ≥ 9/11)

**Benchmark tự chấm:** ≥9/11 câu PART 12 + ≥7/8 flashcard + Lab 64.3 (acceptance 1–4) & Lab 64.1 (tuple chain visibility) pass = hoàn thành bài.

---

**Metadata:**
- Tags: postgresql, mvcc, concurrency, xid-wraparound, snapshot-isolation, lock-manager, vacuum-freeze, ssi, hot-update
- Prerequisites: lesson_63 (PostgreSQL Storage Internals)
- Estimated time: 180 phút
- Difficulty: Senior → Staff
- Bài sau: lesson_65 (PostgreSQL WAL & Crash Recovery)
