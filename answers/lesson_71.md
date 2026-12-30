# Answer Key – Lesson 71: Query Engine Internals — Query Planning, Execution, Join Algorithms, Vectorized Execution, Parallel Query

**Stage 05 | Module: Database Internals | Lesson 71 (bài cuối chương)**
**Nguồn:** `lessons/stage-05/lesson_71.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.
**Note:** Task ghi "11 câu" nhưng PART 12 trong HTML thực tế có **10 câu** (5 trắc nghiệm + 3 ngắn + 2 mở; tựa "trả lời 3–5 câu" nghĩa là chọn trả lời, không phải 5 câu). Answer key phủ đủ 10 câu.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (10 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Khi nào Hash Join nhanh hơn Sort-Merge Join?

**Đáp án: B. Khi memory đủ chứa toàn bộ smaller table và join là equi-join**

**Giải thích:**
- **Hash Join** build hash table O(R+S) trên bảng nhỏ, probe bảng còn lại — nhanh nhất khi (1) memory đủ chứa hash table của build side, (2) predicate là **equi-join** (`=`) để hash(key) xác định đúng bucket (PART 5.2, Bảng 1).
- A sai: inputs đã sorted → **Sort-Merge thắng** (bỏ qua bước sort, 2-pointer merge trực tiếp).
- C sai: range condition (BETWEEN, <, >) → hash không match được (xem C8) → Sort-Merge hoặc Nested Loop.
- D sai: cần output sorted → Sort-Merge trả về theo thứ tự đã sort; Hash Join phải sort thêm (pipeline breaker).
- Số liệu PART 3: n=100K equi-join — Hash 0.177s vs Sort-Merge 0.287s (Hash nhanh hơn ~1.6x khi cả hai cùng xuất phát unsorted).

---

#### Câu 2 (C2): Grace Hash Join khác Hash Join thông thường ở điểm nào?

**Đáp án: B. Grace Hash Join handle trường hợp memory không đủ chứa hash table bằng cách partition cả 2 tables**

**Giải thích:**
- **Grace Hash Join (2-pass):** Pass 1 — partition cả 2 bảng bằng `hash(key) mod M`; Pass 2 — join từng partition (mỗi partition vừa memory) (PART 5.2b, code Go).
- IO cost 3×(R+S) pages (partition write + read + output) đổi lấy memory O(min(R,S)/P) — **đánh đổi IO lấy RAM**.
- A sai: không liên quan SIMD (đó là vectorized execution). C sai: Grace Hash Join **không** cần inputs sorted (cần hash function). D sai: vẫn dùng hash function để partition.

---

#### Câu 3 (C3): Vectorized execution nhanh hơn Volcano iterator chủ yếu vì lý do gì?

**Đáp án: B. Vectorized giảm function call overhead và tận dụng SIMD, CPU cache locality**

**Giải thích:**
- Volcano: `next()` trả 1 row → **1 function call chain mỗi row** (vtable lookup ~5–20ns/call), branch prediction kém, cache scatter → 1–5M rows/sec.
- Vectorized: `next_batch(4096)` trả columnar batch → **1 call cho 4096 rows**, data liên tục trong cache line (columnar), branch predictor thấy cùng 1 nhánh lặp, compiler auto-vectorize SIMD (AVX-512 = 16 float/cycle) → 100M–1B rows/sec (10–100x) (PART 5.3).
- A sai: vectorized dùng **nhiều** memory hơn (batch buffers), không phải ít. C sai: vẫn cần hash table cho Hash Join (chỉ đổi sang batch probe). D sai: vectorized có thể hoạt động trên row data đã chuyển đổi; columnar storage *tận dụng tối đa* nhưng không phải điều kiện bắt buộc (nhưng best với columnar — vẫn không phải lý do "chỉ work với").

---

#### Câu 4 (C4): Data skew trong parallel join gây ra vấn đề gì?

**Đáp án: B. Một worker chạy lâu hơn các workers khác, total time = max(worker times)**

**Giải thích:**
- Partition theo `hash(key) % N` → hot key (vd `dept_id = 1` chiếm 50% rows) dồn hết vào 1 partition → 1 worker xử lý ~10 phút, các worker khác 10 giây → **total time = max(worker times) = 10 phút** (PART 5.4, Failure 2).
- A sai: skew không tăng memory trên *tất cả* workers — chỉ worker hot partition nặng. C sai: không fail/retry — silent killer, query vẫn chạy. D sai: shuffle không mất data — mất *thời gian* vì imbalance.
- Metric đo: **imbalance = max_time / min_time** (Lab 3: >5x → <1.5x sau salting).

---

#### Câu 5 (C5): Khi nào nên dùng Broadcast Join thay vì Shuffle Hash Join trong Spark?

**Đáp án: B. Khi một table nhỏ (< 100MB) và cần join với table lớn trên nhiều nodes**

**Giải thích:**
- Broadcast Join: broadcast bảng nhỏ sang mọi node → **không shuffle bảng lớn**; network cost = size(small) × N_nodes (PART 5.2d, Flashcard Q4).
- Spark: `spark.sql.autoBroadcastJoinThreshold` default **10MB** → nên tăng 50–100MB cho dimension tables (PART 7.2).
- A sai: cả 2 tables > 10GB → không thể broadcast (network bottleneck) → Shuffle Hash/Sort-Merge. C sai: non-equi join thường rơi về BroadcastNestedLoopJoin nhưng đó không phải *lý do chính* để chọn broadcast — lý do là kích thước table nhỏ. D sai: broadcast/shuffle không giữ ordering output (muốn sorted → Sort-Merge).

---

### B. Câu ngắn (3 câu — trả lời 3–5 ý mỗi câu)

#### Câu 6 (C6): "Nested Loop Join luôn chậm hơn Hash Join" — đúng hay sai? Kịch bản cụ thể kèm số liệu.

**Đáp án: PHÁT BIỂU SAI** (từ "luôn" — NLJ *thường* chậm hơn nhưng có kịch bản thắng).

**Kịch bản NLJ (thực ra Index Nested Loop) thắng:**
- Outer nhỏ + inner có B-tree index (Decision Tree PART 6: "Small inner + indexed → Index Nested Loop").
- Số liệu: outer = 100 rows, inner = 10^7 rows có index trên join key.
  - **INLJ:** 100 index lookups × height B-tree ~3 → ~300 page reads ≈ vài ms.
  - **Hash Join:** build hash table 10^7 rows → O(10^7) CPU + memory hàng GB → hàng giây, có thể spill.
  → INLJ thắng dễ dàng.
- Thêm: nếu cả 2 bảng không index và đều lớn thì NLJ **rất** chậm — benchmark PART 3: n=100K, NLJ = **79.045s** vs Hash = **0.177s** (~**450x**) → đây là lý do optimizer không chọn NLJ trừ khi có index/outer rất nhỏ.
- Block Nested Loop: memory hạn chế không có index → O(R×S/B), vẫn tệ hơn Hash khi memory đủ nhưng tốt hơn NLJ trơn.
- Kết luận: "luôn" sai; nên nói "**thường** chậm hơn Hash Join cho equi-join 2 bảng lớn không index — nhưng NLJ có index (INLJ) thắng khi outer nhỏ".

---

#### Câu 7 (C7): So sánh 3 execution models (Volcano, Vectorized, Codegen) theo throughput, overhead, workload; tại sao vectorized là sweet spot?

**Đáp án:**

| Model | Throughput | Overhead | Workload phù hợp |
|---|---|---|---|
| **Volcano (row-at-a-time)** | 1–5M rows/sec | Function call/vtable **mỗi row** (~5–20ns), branch mispredict, cache scatter; nhưng **latency thấp** (streaming, không buffer) | OLTP, point lookup, simple queries, cần first-row-nhanh |
| **Vectorized (batch 4096)** | 100M–1B rows/sec | 1 call / 4096 rows; buffer memory trung bình (batch); amortize call overhead | **OLAP analytical** — phần lớn analytic queries |
| **Codegen (LLVM JIT)** | 1–10B rows/sec | **Compile time** lúc runtime (chỉ rẻ khi query chạy lại nhiều / data lớn); fused loops, SIMD unrolling | CPU-bound, expressions phức tạp, workload lặp (HyPer, Umbra) |

**Tại sao vectorized là sweet spot:**
1. **Đủ nhanh** cho analytical queries: 100M–1B rows/sec — gấp 10–100x Volcano nhờ giảm call + SIMD + cache locality + branch prediction (PART 5.3).
2. **Không tốn compile time** như codegen — ad-hoc dashboard queries (như case study 47 phút → 3 giây) không có thời gian JIT mỗi lần; codegen chỉ có ý nghĩa khi query plan chạy lại nhiều lần hoặc data khổng lồ.
3. **Độ phức tạp vừa phải** — không cần LLVM toolchain, dễ implement (numpy mask, PART 3 Code 1 đã là vectorized-style `next_batch`).
4. Trade-off latency: batch có độ trễ chờ đủ 4096 rows — chấp nhận được với analytical; OLTP cần Volcano streaming.

---

#### Câu 8 (C8): Tại sao Sort-Merge Join tốt cho range join (A.value BETWEEN B.min AND B.max) nhưng Hash Join không work?

**Đáp án:**

1. **Hash Join chỉ làm được equi-join:** hash function ánh xạ key → bucket; probe tìm đúng bucket có `key == key`. Với range predicate `A.value BETWEEN B.min AND B.max`, **không tồn tại single hash key để probe** — mỗi A row có thể match nhiều B row với giá trị khác nhau (B.min=10, B.max=20 match A.value=15; A.value=30 match B khác…). Không có cách xác định bucket nào cần lookup.
2. **Cố ép hash → degenerate:** phải probe **mọi bucket** (= quét toàn bộ bảng) hoặc cartesian trước filter → mất hết lợi thế O(R+S), về thực chất là Nested Loop + filter.
3. **Sort-Merge xử lý được:** sort cả 2 phía theo value → 2-pointer / window merge: với mỗi A.value, di chuyển con trỏ trên B đến vùng `[min, max]` thỏa mãn — thứ tự sort biến range check thành **advance con trỏ có điều hướng** thay vì scan mù. Đây là lý do Decision Tree (PART 6): inputs sorted / **range join → Sort-Merge**.
4. **Số liệu tham chiếu:** benchmark PART 3 chỉ test equi-join (Hash thắng); range join Hash Join *không tham gia được cuộc đua đó* — Hash Join không phải "chậm" mà là **sai dụng cụ cho job** (không work, không phải slower).
5. Ghi chú: trong thực tế, range join còn có alternatives — index NLJ với range index, hoặc self-join qua interval — nhưng giữa 3 algorithm đã học, Sort-Merge là lựa chọn đúng.

---

### C. Tính toán — KHÔNG có trong lesson 71

PART 12 của lesson 71 không có câu tính toán (khác lesson 68). Chuyển sang 2 câu mở phân tích:

---

#### Câu 9 (C9): Query 2s → 5 phút, EXPLAIN cho Nested Loop Join thay vì Hash Join — điều tra và xử lý theo thứ tự nào?

**Đáp án (thứ tự điều tra — Failure 3 PART 8 + production tips PART 7.1):**

1. **Đọc plan thật, không đoán:** chạy `EXPLAIN (ANALYZE, BUFFERS)` — so sánh **estimated vs actual rows** ở từng node. Dấu hiệu kinh điển: estimated 100 rows nhưng actual 10M rows ở input của NLJ → estimate sai → plan sai. Ghi lại: actual time, loops, shared hit/read.
2. **Kiểm tra statistics freshness:** `pg_stat_user_tables.last_autoalyze/last_analyze`, tuổi stats (`pg_stats`), xem table có tăng đột biến row count (bulk insert) từ lần ANALYZE cuối không. **Root cause #1: stale statistics.**
3. **Fix nhanh nhất:** `ANALYZE <table>;` (hoặc `DBMS_STATS.GATHER_TABLE_STATS` trên Oracle) → re-run EXPLAIN → xem plan có tự quay về Hash Join không.
4. **Nếu stats đã mới mà vẫn ước sai:** kiểm tra **correlated columns** (`age > 30 AND income > 100K` — selectivity KHÔNG phải tích của individual selectivities, assume independence → lệch hàng chục lần) và **skewed distribution** → cần histograms / extended stats (`CREATE STATISTICS`).
5. **Kiểm tra nhân tố ngoại vi:** index bị drop/rebuild (Seq Scan thay Index Scan), `enable_*` config đổi, search_path, upgrade version, data volume đổi — plan đổi mà code không đổi = plan instability.
6. **Ép plan (khi cần, có chủ đích):** `pg_hint_plan` (PostgreSQL) hoặc SQL Plan Management (Oracle) force Hash Join — nhưng chỉ sau khi đã fix stats; hint là biện pháp cuối.
7. **Verify + monitor:** chạy lại so actual time; alert khi plan của cùng query đổi giữa 2 lần chạy (`pg_stat_statements` + plan-hash monitoring); set auto-analyze threshold theo table size.

**Công cụ hỗ trợ:** `EXPLAIN (ANALYZE, BUFFERS)`, `pg_stat_statements`, `pg_stats`/`pg_stat_user_tables`, autovacuum/auto-analyze logs, Grafana alert plan-change.
**Bài học:** "EXPLAIN plan là map không phải territory" (PART 11) — statistics có thể stale, luôn verify với actual execution time.

---

#### Câu 10 (C10): Parallel hash join có hot key 50% data — chọn salting, broadcast, hay adaptive? Trade-off từng lựa chọn + metric chứng minh skew đã xử lý.

**Đáp án (chọn theo ngữ cảnh — KHÔNG có 1 câu đúng cho mọi case):**

**Lựa chọn 1 — Broadcast Join (nếu bảng còn lại nhỏ):**
- Nếu dimension table < threshold (100MB / Spark `autoBroadcastJoinThreshold`) → broadcast nó, **không partition theo hot key** → skew biến mất hoàn toàn (PART 5.2d, Failure 2).
- **Trade-off:** network cost = size(small) × N_nodes; **không work khi cả 2 bảng đều lớn** (50% hot key nằm trong bảng lớn thì vẫn phải xử lý).
- Chọn khi: bảng kia nhỏ → đây là lựa chọn **tốt nhất** (case study PART 11 Fix 1: departments 10KB → BroadcastHashJoin, tiết kiệm 40GB shuffle).

**Lựa chọn 2 — Salting:**
- Hot key K → K_0…K_9 (10 sub-keys), **apply cùng logic cho cả 2 phía** → hash partition distribute đều; mỗi sub-key chỉ match corresponding sub-key → không cần merge (PART 8 Failure 2, Lab 3).
- **Trade-off:** +randomization overhead khi salt; data/key length tăng nhẹ; **phải salt cả 2 phía** nếu không sẽ match sai (thiếu row = bug); không giải quyết được nếu skew do *khác* hot key (vd partition imbalance do hash function).
- Chọn khi: cả 2 bảng đều lớn, không broadcast được → **mặc định cho single-node/cluster join cổ điển**.

**Lựa chọn 3 — Adaptive execution (Spark AQE skew join):**
- `spark.sql.adaptive.skewJoin.enabled = true` — tự detect partition skewed lúc runtime và split nó (PART 5.5, 7.2).
- **Trade-off:** cần Spark 3.0+ (default 3.2); overhead split nhỏ; chỉ xử lý skew **sau khi đã shuffle** (vẫn tốn shuffle write của partition hot); không thay thế được broadcast khi bảng nhỏ.
- Chọn khi: đã dùng Spark, muốn solution declarative không tự viết salting.

**Chiến lược khuyến nghị kết hợp (như case study PART 11):**
1. Bảng còn lại nhỏ → **broadcast** (fix sớm, loại bỏ shuffle).
2. Cả 2 lớn → **salting** (hoặc bật AQE để tự split).
3. Nếu hot key là business-known (dept_id=1) → partition theo `(key, random(N))` custom partitioner.

**Metric chứng minh skew đã xử lý (bắt buộc đo trước/sau):**
| Metric | Trước | Target |
|---|---|---|
| Worker imbalance `max_time / min_time` | > 5x (case study: ~20x) | **< 1.5x** |
| Total time | = max(worker) | giảm theo speedup mong đợi |
| Overhead của fix | — | salting không làm total time tăng > **10%** |
| Correctness | — | kết quả join có/không salting **giống nhau** (assert equality) |
| Partition size max | 2GB (case study) | ≈ các partition khác (~100MB) |

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Build Mini Query Optimizer (DP join ordering) | **45–60 phút** | Python 3, `mini_query_engine.py` |
| **Lab 2** | Vectorized Execution Engine (numpy) | **45–60 phút** | Python 3 + numpy |
| **Lab 3** | Parallel Query với Skew Handling (salting) | **45–60 phút** | Python 3, multiprocessing (thoát GIL) |
| **Tổng 3 lab** | | **135–180 phút** | Khuyến nghị làm đủ 3 (completion criteria); nếu thiếu thời gian: bắt buộc Lab 2 + Lab 3, Lab 1 có thể rút gọn chỉ benchmark 6 permutation |

---

### Lab 71.1 — Mini Query Optimizer: DP Join Ordering (45–60 phút)

**Mục tiêu:** Xây cost-based optimizer chọn join order cho `customers ⋈ orders ⋈ order_items` bằng dynamic programming System R style — chứng minh optimal plan nhanh ≥ 2x naive (PART 10 Lab 1).

**Gợi ý các bước:**
1. Copy mẫu `optimal_join_order_full` + `reconstruct` từ **PART 5.1** (file `dp_join_order.py`) → chạy `python3 dp_join_order.py` làm smoke test:
   ```
   Min estimated cost = 50000100001000
   Join order (left-deep): ['customers', 'orders', 'items']
   ```
2. Hoàn thành `QueryOptimizer.find_optimal_join_order()` — `dp[S] = (min_cost, (prev, added))` cho mọi subset S; iterate size 1..N, với mỗi subset thử từng `i ∈ S` làm bảng join cuối.
3. Cost model: `card_sub = ∏ cardinality` (independence assumption) × `card(new) × selectivity` — tùy chỉnh selectivity cho `customers ⋈ orders` vs `orders ⋈ order_items` (không được hardcode 0.1 cho mọi cặp nếu muốn estimate sát).
4. **AC (a):** In join order optimal — với stats `customers=10K, orders=100K, order_items=500K` → phải là **customers → orders → order_items** (join bảng nhỏ trước, card tích lũy tăng chậm nhất).
5. **AC (b):** Chạy **tất cả 6 permutation** thật trên `mini_query_engine` (hash_join) với data 100K rows → bảng `[join order | estimated cost | actual time]`.
6. **AC (c):** So rank: optimal plan phải nhanh hơn naive (thứ tự khai báo) **≥ 2x**.
7. **AC (d):** Sai số estimate vs actual < 20% — nếu sai nhiều hơn, giải thích tại sao (independence assumption fail với correlated columns).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 acceptance criteria, có bảng 6 permutation chạy thật, giải thích được vì sao order nhỏ→lớn optimal (card tích lũy) |
| 3/4 | Đúng (a)(c), estimate sai số > 20% hoặc chưa benchmark đủ 6 permutation |
| 2/4 | DP trả đúng thứ tự nhưng không có benchmark thật (copy số liệu bài) |
| ≤1/4 | Chỉ copy code PART 5.1, không customize cost model cho 3 bảng lab |

---

### Lab 71.2 — Vectorized Execution Engine (45–60 phút)

**Mục tiêu:** Convert row-at-a-time executor thành vectorized (columnar batch numpy), đo speedup ≥ 10x, kết quả identical (PART 10 Lab 2).

**Gợi ý các bước:**
1. Implement `ColumnarBatch.filter(mask)`:
   ```python
   def filter(self, mask):
       return ColumnarBatch({k: v[mask] for k, v in self.columns.items()})
   ```
   và `project(column_names)` — chọn subset columns (PART 5.3 snippet VectorizedFilter đã cho 80%).
2. Generate 1M rows: `{'id': np.arange(1_000_000), 'dept_id': np.random.randint(0, 1000, 1_000_000), ...}` — cùng seed với bản row-at-a-time để so sánh.
3. Implement `VectorizedFilter`, `VectorizedProject`, `VectorizedHashJoin` (batch probe: build np dict hoặc np.unique + searchsorted).
4. **AC (a):** Đo throughput trước/sau — vectorized xử lý 1M rows **< 0.5 giây** (row-at-a-time thường > 5 giây — đo thật cả 2 trên máy mình).
5. **AC (b):** Speedup ≥ **10x** (`t_row / t_vec ≥ 10`).
6. **AC (c):** Assert equality: kết quả 2 executor giống hệt trên 1M rows (sort theo id rồi `np.array_equal`).
7. **AC (d):** Memory không tăng quá 2x (đo bằng `tracemalloc` hoặc `resource.getrusage`).
8. Optional bonus: so sánh `arr[mask]` (numpy boolean indexing) vs Python list comprehension — chính là SIMD + cache locality PART 5.3.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC với số liệu đo thật, assert equality qua1M rows, giải thích được tại sao nhanh (call 1 vs 1M call, SIMD, cache) |
| 3/4 | Đúng (a)(b)(c), (d) chưa đo memory hoặc speedup 5–10x |
| 2/4 | Có vectorized filter nhưng chưa convert Hash Join / không assert equality |
| ≤1/4 | Chỉ dùng số liệu expected output của bài, không tự benchmark |

---

### Lab 71.3 — Parallel Query với Skew Handling (45–60 phút)

**Mục tiêu:** Parallel hash join với hot key 50%, đo imbalance, salting giảm imbalance từ > 5x xuống < 1.5x (PART 10 Lab 3).

**Gợi ý các bước:**
1. `generate_skewed_data(n=1_000_000, hot_key_pct=0.5)` — key=1 chiếm 50% (starter code PART 10).
2. **AC (a):** Parallel hash join hash-partition `hash(key) % num_workers` — dùng **multiprocessing** (không ThreadPool) để thoát GIL; đo **time per worker**. Parallel nhanh hơn sequential ≥ 4x trên 8 cores (data đủ lớn).
3. **AC (b):** Đọc imbalance **trước salting** — phải chứng minh được **> 5x** (với hot key 50% thường ~8–20x).
4. Implement `salt_hot_keys`: `key=1 → key_1_0 … key_1_9`, **apply CẢ HAI phía** left + right bằng cùng logic.
5. **AC (c):** Imbalance **sau salting < 1.5x**.
6. **AC (d):** Salting overhead: total time sau salting không tăng quá **10%** so với parallel không salting.
7. **AC (e):** `assert result_no_salt == result_salt` (kết quả join giống nhau — sort trước khi so nếu thứ tự khác nhau).
8. Hint: mỗi sub-key chỉ match corresponding sub-key → không cần merge kết quả (PART 10 Hint).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đ đủ 5 AC (a–e), có số liệu imbalance trước/sau đo thật, giải thích được cơ chế spread của salting |
| 3/4 | Đúng salting + imbalance, nhưng parallel speedup < 4x (máy yếu/GIL) hoặc thiếu overhead check |
| 2/4 | Salting chạy được nhưng chỉ salt 1 phía (kết quả join sai — fail equality) |
| ≤1/4 | Không đo per-worker time, chỉ nêu lý thuyết |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — DP optimizer 4 AC | 4 |
| Lab 2 — Vectorized 4 AC | 4 |
| Lab 3 — Skew/salting 5 AC | 4 |
| Giải thích kỹ thuật (why, không chỉ what) | 4 |
| Vệ sinh lab (có output thật, ghi máy/phiên bản, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 2 + Lab 3 (completion criteria: vectorized ≥10x + salting imbalance <1.5x); nếu chỉ làm 2 lab thì tối đa 15/20 và ghi rõ lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **90–120 phút** lý thuyết (theo ước tính trên HTML) + lab **135–180 phút** → **~4–5 giờ** cho full lesson (bài cuối chương stage-05).

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First query 47 phút):** 10 phút
- **PART 3 (Runnable Code ×2: mini engine + benchmark):** 20 phút — chạy thật `mini_query_engine.py` + `benchmark_joins.py`
- **PART 4–5 (First Principles + Deep 5.1–5.5: DP join, join algorithms, execution models, parallel, AQE):** 35 phút
- **PART 6–9 (Mermaid ×4 + Production PG/Spark/ClickHouse + Failures 1–4 + Trade-offs):** 30 phút
- **PART 10 (Labs):** 135–180 phút
- **PART 11–12 (Case study 47 phút → 3 giây + Assessment 10 câu):** 30 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2h):** PART 1–9 lý thuyết + chạy Code 1/2 + `dp_join_order.py` → bắt đầu **Lab 1** (45–60 phút).
2. **Ngày 2 (~2h):** làm **Lab 2 + Lab 3** (90–120 phút) → đọc PART 11 case study (4 fixes, mỗi fix 1 metric).
3. **Ngày 3 (~1h):** PART 12 assessment (tự chấm ≥8/10) + 8 flashcards + ôn decision tree join (PART 6 Diagram 2).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Không có câu tự kiểm riêng** — PART 12 (10 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: Query Engine 2 pha = Planning + Execution; **statistics chỉ nuôi Optimizer**, không đụng Executor
- F2: Volcano 1–5M rows/sec (call mỗi row) vs Vectorized 100M–1B rows/sec (batch 4096)
- F3: Grace Hash Join = 2-pass khi memory thiếu; IO 3×(R+S) pages; điểm yếu = skew hot partition
- F4: Broadcast Join: table < 100MB → network cost = size(small) × N_nodes; best cho dimension tables
- F5: Data skew → total time = max(worker); xử lý: salting / broadcast / Spark AQE
- F6: Pipeline breaker (Sort, HashAgg) buffer toàn bộ input → external sort, partial agg, streaming agg, Top-K heap
- F7: Predicate pushdown cần columnar (Parquet/ORC) có min/max stats để skip file
- F8: Stale stats → estimate sai → plan sai (NLJ thay Hash); fix: ANALYZE, histograms, AQE, pg_hint_plan

**Completion Criteria (PART 14) — checklist:**
- ✅ Phân biệt Planning vs Execution, logical vs physical plan (không nhìn tài liệu)
- ✅ Chọn đúng join algorithm cho 5 kịch bản (index / memory / sorted / distributed / skewed)
- ✅ Chạy được `mini_query_engine.py` + `benchmark_joins.py`, giải thích HashJoin thắng (~450x với n=100K)
- ✅ Implement DP join ordering (Lab 1) + optimal ≥ 2x naive
- ✅ Convert executor sang vectorized, speedup ≥ 10x (Lab 2)
- ✅ Xử lý skew bằng salting: imbalance > 5x → < 1.5x (Lab 3)
- ✅ Trả lời được 5+3+2 = 10 câu assessment (tự chấm ≥ 8/10)
- ✅ Kể lại case study 47 phút → 3 giây (940x) kèm 4 fixes và metric từng fix:
  - Fix 1: broadcast threshold 100MB → eliminate 40GB shuffle (~2 phút)
  - Fix 2: re-partition theo hire_date → skip 35GB (~30 phút)
  - Fix 3: AQE → imbalance 20x → 1.5x (~10 phút)
  - Fix 4: materialized view → scan 100 rows thay vì 10^9 (~5 phút)

**5 "luật bất biến" cần nhớ (tóm tắt PART 14):**
1. **80% performance issues = bad plan, không phải bad code** — luôn đọc EXPLAIN ANALYZE trước.
2. Chọn join: index+outer nhỏ → INLJ; memory đủ+equi → Hash; sorted/range → Sort-Merge; distributed+nhỏ → Broadcast; memory thiếu → Grace.
3. Vectorized nhanh 10–100x vì giảm call + SIMD + cache — sweet spot cho OLAP.
4. **Data skew là silent killer** — monitor partition *max*, không chỉ average; salting/broadcast/AQE.
5. Tối ưu query là **tối ưu theo số liệu** — mỗi fix kèm metric trước/sau, fix nào không giảm metric thì bỏ.

---

**Kết thúc Answer Key – Lesson 71**
