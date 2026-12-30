# Answer Key — Lesson 15: SQL Query Optimization & Indexing

> Nguồn: `learning-platform/lessons/stage-03/lesson_15.html`
> Mọi số liệu trong đáp án lấy từ các EXPLAIN ANALYZE đo thật trong bài (seed Mini-Platform: 200k orders, 1M order_items, 200k payments).
> **Không hiện đáp án trong HTML** — file này dùng để tự chấm / chấm cặp sau khi tự làm.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

> **Cập nhật**: HTML PART 12 vừa thêm câu **Hiểu 5 (window functions)** và **Tình huống 1 (recursive CTE)**. Hai câu cũ bị thay thế (partial index, `GROUP BY status`) vẫn giữ đáp án ở cuối mỗi phần để tham khảo.

### A. 5 câu hiểu biết

**Hiểu 1 — Leftmost prefix rule và vì sao `(status, created_at)` không dùng cho `WHERE created_at = ?`**

- Composite index `INDEX (a, b, c)` chỉ seek được từ **trái sang phải**: `a`, `a AND b`, `a AND b AND c`, hoặc range trên cột **cuối cùng** (`a = ? AND b > ?`). Không nhảy cột: `WHERE b = ?`, `WHERE c = ?`, `WHERE a = ? AND c = ?` đều **không** dùng index được (cột giữa bị bỏ qua).
- Với `(status, created_at)`: key trong B-tree sắp xếp theo `status` trước, `created_at` chỉ có ý nghĩa **bên trong** mỗi nhóm `status`. `WHERE created_at = ?` không biết phải seek leaf nào vì `status` (key đầu) không bị ràng buộc → planner phải seq scan/bitmap trên toàn bảng.
- Mở rộng: đây là lý do equality phải đặt trước range — `WHERE status='paid' AND created_at >= X` seek đúng nhóm `paid` rồi range trên `created_at`; đảo `(created_at, status)` thì `status` thành Filter sau khi đọc range (đắt hơn).

**Hiểu 2 — Seq Scan vs Index Only Scan về I/O**

- **Seq Scan**: đọc tuần tự toàn bộ heap page — O(n) page, kể cả row không match (bị loại bởi Filter). Khi match phần lớn bảng thì plan này **hợp lý** (I/O tuần tự rẻ hơn random).
- **Index Only Scan**: mọi cột SELECT đều nằm trong index leaf → **không đụng heap** (yêu cầu visibility map sạch, nếu bẩn sẽ có `Heap Fetches` > 0). I/O chỉ bằng số page index cần seek + scan.
- Dòng EXPLAIN thể hiện: `Buffers: shared hit=3` + **`Heap Fetches: 0`** (so với Index Scan thường có heap lookup). Đo thực trong bài: Index Only Scan trên `idx_payments_cover` đọc **3 page RAM, 0.939ms** (merchant 2.000 row pending) — không đụng heap lần nào.

**Hiểu 3 — Vì sao `OFFSET 100000` chậm dù đã có index trên ORDER BY**

- Executor vẫn **phải đọc và bỏ** 100.000 row đầu để tới vị trí offset — O(n) với n = offset, bất kể có index. Index chỉ giúp đọc **đúng thứ tự**, không giúp **nhảy** tới vị trí.
- Đo thực: `OFFSET 100000` trên 184k row `settled` → **100.348 buffers, 105.351 ms** để trả 20 row. Keyset `(created_at, id) < (?, ?)` seek thẳng cursor → **0.209 ms, 31 buffers** (~500×). Chênh lệch tăng linear theo độ sâu trang.
- Fix: keyset/cursor pagination; `LIMIT` lớn không cứu được (vẫn phải scan OFFSET+LIMIT rows).

**Hiểu 4 — Estimated Rows: 1 vs Actual Rows: 500000**

- **Nghĩa**: planner ước lượng 1 row khớp nhưng thật sự có 500.000 → plan có thể sai (ví dụ Nested Loop trên outer "nhỏ" ước lượng 1 nhưng thật 500k lần → thảm họa).
- **Nguyên nhân thường gặp**: statistics stale (bulk load chưa `ANALYZE`, UPDATE hàng loạt khi autovacuum tắt/bị chặn); data skew (92% `settled` — estimate average ≠ giá trị thật); correlation giữa cột bị giả định sai; hàm `now()`/`random()` không immutable → planner không seek được.
- **Xử lý**: `ANALYZE <table>;` (hoặc chờ autovacuum); kiểm tra `pg_stat_user_tables.last_autoanalyze`; kiểm tra autovacuum không bị tắt/sleep quá lâu. Đo thực (stale_demo): estimate 9.500 vs actual 900.000 → `count(*)` recheck 90k row, **318.549 ms**, `read=12806 written=12214` (temp spill). Sau ANALYZE → vài ms.

**Hiểu 5 — ROW_NUMBER / RANK / DENSE_RANK khi tie, vì sao LAG row đầu partition trả NULL, và index nào bỏ qua Sort**

- **Phân biệt khi hai row có giá trị `ORDER BY` bằng nhau (tie)**:
  - `ROW_NUMBER()` — luôn **duy nhất** trong partition (1, 2, 3, …). Với tie, thứ tự giữa các row bằng nhau **không xác định** — muốn ổn định phải thêm tiebreaker vào ORDER BY (ví dụ `ORDER BY created_at DESC, id DESC`, đúng pattern "latest row per group" trong bài).
  - `RANK()` — tie được cùng hạng rồi **nhảy** bậc tiếp theo (1, 1, 3). Ví dụ hai order cùng `total_cents` lớn nhất → cả hai `rnk = 1`, hạng kế tiếp là 3.
  - `DENSE_RANK()` — tie cùng hạng, **không nhảy** (1, 1, 2). Dùng khi cần "top-N giá trị phân biệt".
- **Vì sao `LAG(total_cents) OVER (PARTITION BY user_id ORDER BY created_at)` row đầu mỗi partition luôn `NULL`**: `LAG` lấy row **trước** theo thứ tự window (mặc định offset = 1). `PARTITION BY` **chia lại cửa sổ ở mỗi `user_id`** — row đầu của partition không có row trước → `NULL`. Đây là hành vi chuẩn (không phải bug); code phải xử lý (`COALESCE(prev, 0)` hoặc skip row đầu).
- **Composite index giúp planner bỏ qua node `Sort`**: planner hiện window function bằng node `WindowAgg` đứng trên một `Sort`. Nếu index khớp đúng `PARTITION BY` + `ORDER BY` — ví dụ `(user_id, created_at DESC)` — input đã đúng thứ tự → planner **bỏ qua Sort**, đọc index thẳng vào WindowAgg. Đo thực trong bài: cùng query trên 200k rows, thêm đúng composite index giảm từ **~200ms xuống ~2ms**. Ngược lại planner phải sort toàn bộ result set trong RAM (hoặc spill disk — xem `Sort Method: external merge Disk` trong EXPLAIN). Lưu ý: index phải khớp **cả chiều** (`DESC`) và **thứ tự cột** (partition trước, order sau) — `(created_at, user_id)` không giúp gì cho `PARTITION BY user_id`.

**Hiểu 6 — Câu cũ (đã thay bằng Hiểu 5 trong HTML): Khi nào partial index thắng full index**

- Khi query **luôn** kèm điều kiện hẹp cố định (predicate khớp **chính xác** text). Index chỉ chứa slice đó → nhỏ hơn, seek nhanh hơn, **write amplification thấp hơn**, ít bloat hơn.
- Ví dụ Mini-Platform: query dashboard luôn `WHERE status='paid'`:
  ```sql
  CREATE INDEX ON orders(status, created_at DESC) WHERE status='paid';
  ```
  W1/W5 dùng partial index (index ~4% bảng thay vì 100%). Full index `(status, created_at)` vẫn cần nếu W2/W4 cần các status khác. Trade-off: partial **không** dùng được nếu predicate đổi (`status='pending'`) hoặc biến mất trong WHERE.

---

### B. 3 phân tích tình huống

**Tình huống 1 — Recursive CTE treo do cycle, và chi phí thiếu index `manager_id`** *(câu mới trong HTML)*

- **Chẩn đoán — vì sao recursive member không tự dừng**: cycle (A → B → A) làm `employees e JOIN org o ON e.manager_id = o.id` mãi tìm được "con mới" — working table không bao giờ rỗng → lặp vô hạn. `UNION ALL` **không** khử trùng (khác `UNION`); với cây có `path`/`lineage` tích lũy thì cũng không được đổi sang `UNION`.
- **Chọn chốt chặn**:
  - **`CYCLE` clause (PG14+)** — khai báo `CYCLE id SET is_cycle USING cycle_flag` trong CTE: tự đánh dấu và dừng khi gặp lại node. **Chọn cách này nếu PG ≥ 14** — đúng ngữ nghĩa nhất, ít code nhất; kèm `SEARCH` clause nếu cần thứ tự BFS/DFS.
  - **Kiểm tra `ARRAY[id]`** — tự theo dõi path: thêm `WHERE NOT e.id = ANY(o.path)` vào recursive member. Chạy được mọi phiên bản, nhưng mảng path dài theo độ sâu → chi phí O(depth) mỗi row; chỉ dùng khi chưa có CYCLE.
  - **`depth < MAX_DEPTH`** — chốt chặn cứng, **không** phát hiện cycle mà chỉ cắt cảnh; tree hợp lệ sâu hơn MAX_DEPTH sẽ bị mất nút. Luôn giữ làm **lưới an toàn cuối cùng** (vd `depth < 50`), không dùng làm biện pháp chính.
  - Kết luận: **CYCLE (PG14+) > ARRAY path (bản cũ hơn) > depth cap (chỉ là safety net, nên kết hợp)**.
- **Thiếu index `manager_id` — chi phí nhân theo depth × nodes**: recursive member join theo `e.manager_id = o.id`. Không có index → mỗi vòng lặp phải **seq scan toàn bảng employees** (50.000 rows) để tìm con của working set hiện tại. Số vòng = độ sâu cây, mỗi vòng scan N row → tổng **O(depth × N)**. Đo thực trong bài với cây 50.000 nhân viên:
  - **Có** `idx_employees_manager ON (manager_id)`: planner dùng Index Scan mỗi vòng → **~209ms**, Buffers `shared hit=105288`.
  - **Không có**: planner chuyển sang Hash Join + Seq Scan mỗi vòng → chậm hơn theo hệ số **depth × N** trên cây lớn.
- Rule of thumb: **bất kỳ cột nào dùng làm join key trong recursive member đều cần index** (FK pattern quen thuộc Lesson 14) — nhưng với recursive CTE chi phí thiếu index nhân lên theo *độ sâu × số node*, không chỉ 1 lần.

**Tình huống 2 — INSERT chậm 3×, nghi over-index**

- **Câu query chứng minh**:
  ```sql
  SELECT indexrelid::regclass AS index,
         idx_scan,
         pg_size_pretty(pg_relation_size(indexrelid)) AS size,
         pg_get_indexdef(indexrelid) AS def
  FROM pg_stat_user_indexes
  WHERE idx_scan = 0          -- ứng viên drop
    AND indexrelid::regclass::text NOT LIKE '%_pkey'
  ORDER BY pg_relation_size(indexrelid) DESC;
  ```
  Index `idx_scan ≈ 0` dù tồn tại lâu = không query nào dùng → write amplification vô ích. So sánh `pg_relation_size(index)` / `pg_relation_size(table)`: đo thực — 5 index ≈ 66MB cho ~165MB data; `idx_order_items_order_cover` (30MB) to hơn cả `orders` (29MB).
- **Quy trình drop an toàn**:
  1. Verify `idx_scan=0` sau ≥1 tuần workload thật (không drop theo cảm tính).
  2. Xác nhận không có EXPLAIN nào chứa tên index (`EXPLAIN` các query chính).
  3. `DROP INDEX CONCURRENTLY idx_xxx;` — chạy **ngoài transaction** (psql `-c` bọc transaction → lỗi `cannot run inside a transaction block`); không chặn write như `DROP INDEX` thường.
  4. **Approve**: DBA/tech lead — cần đo impact trước/sau (INSERT throughput, dung lượng, p95).
  5. **Rollback plan**: `CREATE INDEX CONCURRENTLY` lại từ definition (`pg_get_indexdef`) + verify `indisvalid`; giữ definition trong migration repo.
  6. Monitor sau drop: INSERT time, `pg_stat_user_indexes` cho index còn lại.
- Ghi chú: không drop PK/UNIQUE constraint indexes; partial index `idx_scan=0` chỉ drop khi chắc không query nào match predicate.

**Tình huống 3 — Dashboard p95 = 4.8s — plan 5 bước (áp dụng cụ thể)**

| Bước | Hành động cụ thể | Số liệu cần thu |
|------|-------------------|-----------------|
| **1. Đo** | Bật `pg_stat_statements`; chạy `GET /api/orders?status=paid&page=50` 30× bằng `bench.sh` (EXPLAIN ANALYZE FORMAT JSON) | p50/p95/max của query chậm; `total_exec_time`, `calls`; xác nhận p95 ≈ 4.8s; CPU DB, `shared_buffers` hit ratio |
| **2. EXPLAIN** | `EXPLAIN (ANALYZE, BUFFERS)` trên query thật | Seq Scan? `Rows Removed by Filter`? `Buffers shared hit/read`? Estimate vs Actual? Sort method (quicksort vs external merge)? |
| **3. Sửa SQL** | Thử bỏ `OFFSET 100000` → keyset; `SELECT *` → chỉ cột cần; `DATE(col)` → range; N+1 → JOIN | p95 sau rewrite (đo thực: OFFSET 105ms → keyset 0.2ms; 81ms → 6.1ms với index đúng) |
| **4. Thêm index** | Chỉ sau bước 3: composite `(status, created_at DESC)` equality-trước-range; `CREATE INDEX CONCURRENTLY`; check `indisvalid` | Plan đổi Index Scan? p95 giảm? `idx_scan > 0` cho index mới? |
| **5. Đổi kiến trúc** | Chỉ nếu 1–4 không đủ: partition theo `created_at`, read model, replica cho analytics, NoSQL (Lesson 16) | Query pattern có còn fit relational? Replication lag? |

- **Không nhảy cóc**: thêm index trước khi sửa OFFSET là lãng phí (index vẫn phải đọc 100k row). Mỗi bước rẻ hơn bước sau.

**Tình huống 4 — Câu cũ (đã thay bằng Tình huống 1 trong HTML): `GROUP BY status` chậm dù có index trên status**

- **Chẩn đoán**: `EXPLAIN (ANALYZE)` — nếu plan là Seq Scan trên `orders` (200k rows), **hợp lý**: aggregate cần phần lớn bảng; index trên `status` một mình selectivity thấp (5 giá trị, nhưng 92% `settled` → 184k/200k rows). Planner ước lượng index scan + heap lookup đắt hơn seq scan tuần tự → từ chối index. `status` skew 92% làm estimate average lệch, nhưng ở đây seq scan vẫn đúng plan.
- **Xử lý**: (a) **Chấp nhận seq scan** nếu 200k rows chạy ~80–90ms và SLA cho phép; (b) index-only bằng covering `INCLUDE` chỉ khi query chỉ cần `status` (nếu SELECT chỉ `status, count(*)`, có thể index-only scan trên index `status` — nhưng planner thường vẫn chọn seq scan trên bảng nhỏ); (c) **không** index `status` một mình; (d) nếu OLAP heavy → materialized view / incremental count, hoặc aggregate trên read replica (Lesson 16 context).
- Điểm mấu chốt: "index status" nghe hợp lý nhưng planner từ chối vì **selectivity + query giữ chỗ phần lớn bảng** — đúng câu hỏi là "query nào dùng index nào, selectivity bao nhiêu".

---

### C. 2 thiết kế hệ thống

**Thiết kế 1 — Indexing strategy toàn bộ Mini-Platform (orders / order_items / payments)**

Workload mẫu W1–W10 (liệt kê theo yêu cầu):

| # | Query pattern | Index đề xuất | Bật/tắt + chi phí write |
|---|---------------|---------------|-------------------------|
| W1 | `orders WHERE status='paid'` | `idx_orders_status_created (status, created_at DESC)` — dùng chung | **Tạo** — serve W1, W2, W5; write +1 index to |
| W2 | `orders WHERE status='paid' AND created_at >= 7d` | cùng trên | dùng chung (leftmost + range cột cuối) |
| W3 | `orders WHERE user_id=? ORDER BY created_at DESC LIMIT 20` | `idx_orders_user (user_id, created_at DESC)` | **Tạo** — equality trước, sort sau; write +1 |
| W4 | `orders WHERE created_at >= 1d` (range thuần) | chấp nhận seq/bitmap scan, hoặc **BRIN** `created_at` (append-only, correlation cao, index rất nhỏ, write rất thấp) | BRIN **tạo được** (chi phí write thấp); full B-tree trên `created_at` **không** nên (to, W4 giữ chỗ phần lớn bảng) |
| W5 | `orders WHERE status='paid' ORDER BY created_at DESC LIMIT 20` | dùng `idx_orders_status_created` | dùng chung — không index riêng |
| W6 | `orders GROUP BY status` | **không index** — aggregate toàn bảng, seq scan OK (~90ms); hoặc materialized view nếu SLA chặt | **Drop/không tạo** — index `status` một mình selectivity thấp, planner từ chối |
| W7 | `order_items` join `orders` theo `order_id` | `idx_order_items_order (order_id)` | **Tạo** — FK join; đo thực join `orders user_id=42`: 1.459ms vs seq 2.024ms |
| W8 | `order_items` cover cho SELECT `order_id, product_id, qty` | `idx_order_items_order_cover` `(order_id) INCLUDE (product_id, qty)` — **hoặc bỏ** nếu chỉ dùng cho 1 query | **Cân nhắc drop** nếu `idx_scan` thấp — đo thực index này 30MB to hơn bảng `orders` 29MB |
| W9 | `payments WHERE merchant_id=? AND status='pending' AND created_at BETWEEN` | `idx_payments_merchant_status_created (merchant_id, status, created_at DESC)` | **Tạo** — equality trước range/sort; đo: 15.555ms → 0.084ms (~185×) |
| W10 | Dashboard chỉ cần 3–4 cột payments | `idx_payments_cover (merchant_id, status) INCLUDE (id, order_id, amount_cents, created_at)` | **Tạo nếu read-heavy** — Index Only Scan, Heap Fetches: 0, 0.939ms; write cost cao hơn (index to) |

**Index có thể bỏ / không tạo**: index trên `status` một mình (W6); full B-tree `created_at` nếu BRIN/seq đủ; `idx_order_items_order_cover` nếu không có query chỉ cần các cột cover (kiểm tra `idx_scan`).

**Chứng minh leftmost**: `EXPLAIN (ANALYZE)` `WHERE created_at = ?` trên index `(status, created_at)` → Seq Scan (không dùng index); `WHERE status='paid' AND created_at >= ?` → Index Scan. Ghi lại Node | Index | Actual rows | Buffers.

**Chi phí write tóm tắt**: mỗi index mới = INSERT/UPDATE/DELETE phải ghi thêm + bloat tích tụ (VACUUM không shrink index — cần REINDEX). Lý tưởng ≤ 4 index mới cho 6 workload (Lab 2); ở đây ~5–6 index cho toàn schema vẫn hợp lý nếu mỗi cái justify được ≥1 query.

**Thiết kế 2 — Payments 50M rows/ngày, p95 < 100ms, 3 access patterns**

1. **Dashboard merchant** (`merchant_id + status + created_at BETWEEN ORDER BY LIMIT`):
   - Composite `(merchant_id, status, created_at DESC)` — equality trước, sort/range sau (đo: 15.5ms → 0.084ms).
   - Partial index nếu luôn `status='pending'`: `... WHERE status='pending'` — index nhỏ, write rẻ.
   - Covering `INCLUDE` nếu SELECT chỉ 3–4 cột → Index Only Scan, Heap Fetches 0.

2. **Đối soát theo batch** (scan theo time range lớn, nhiều rows):
   - **Partition** `payments` theo `created_at` (range partition ngày/tháng) → partition pruning, drop partition cũ cheap, vacuum theo partition.
   - Batch job đọc partition hiện tại + index `(merchant_id, status)`; tránh `OFFSET` — dùng keyset theo `(created_at, id)`.

3. **Tra cứu theo `order_id`**:
   - Index `(order_id)` (FK) — equality, selectivity cao (1 order ≈ 1 payment).
   - Nếu tra cứu anti-fraud theo nhiều cột → composite `(order_id, created_at)` nếu cần sort.

4. **Khi nào chuyển service khác (Lesson 16 — NoSQL)**:
   - **Tín hiệu**: access pattern không còn fit relational (ví dụ: write append-only 50M/ngày vượt capacity index/write amplification; query graph đa chiều; TTL/geo; latency p95 không hạ được dù đã partition + index + rewrite).
   - **Ngưỡng**: p95 dashboard > 100ms **sau** khi đã làm hết bước 1–5 (rewrite → index → partition → replica); hoặc storage/write throughput chạm giới hạn instance; hoặc query pattern thiên về key-value/document (tra cứu theo `order_id` đơn giản có thể sang **DynamoDB/Cassandra** cho write scale; dashboard phân tích sang **columnar/OLAP** — Lesson 16).
   - **Trade-off**: mất JOIN mạnh/transactional consistency → cần eventual consistency, denormalize write path.

---

### D. 1 bài tổng hợp — Slow Query Runbook 1 trang

**Quy trình 6 bước:**

1. **Phát hiện** — `pg_stat_statements`: top query theo `total_exec_time`; alert p95 endpoint > budget (vd 100ms); log `slow_query` khi elapsed > threshold (code block 4: chỉ EXPLAIN khi >100ms).
2. **Đo** — `bench.sh` 30× lấy p50/p95/max; ghi baseline; đừng đoán bottleneck.
3. **Dự đoán plan** — viết prediction (node, index, ước lượng rows) **trước khi** chạy EXPLAIN; đối chiếu.
4. **Thử nghiệm** — theo thứ tự: (a) rewrite SQL (keyset, bỏ `SELECT *`, sargable range, gộp N+1); (b) `CREATE INDEX CONCURRENTLY` đúng leftmost/equality-trước-range; (c) ANALYZE nếu stats stale. Mỗi thay đổi một biến, đo lại.
5. **Verify** — p95/p50 trước/sau trong bảng; plan đổi đúng mong đợi; `idx_scan > 0` cho index mới; test JUnit assert plan dùng index (QueryPlanIT).
6. **Giám sát** — giữ `pg_stat_statements` + planHash group (hình dạng plan); alert khi plan hash đổi (Index Scan → Seq Scan); weekly: `idx_scan=0` candidates, index size, bloat; runbook "khi nào drop index".

**Anti-pattern list (tối thiểu 6):**
1. Deep `OFFSET` pagination (thay bằng keyset/cursor).
2. `SELECT *` + index không cover → random heap I/O.
3. Non-sargable: `DATE(col)`, `LOWER(col)`, `col+0` (thay bằng range sargable hoặc expression index).
4. Leading wildcard `LIKE '%x'` (cần `pg_trgm` GIN, không B-tree).
5. Over-index / index mọi cột WHERE (write amplification, idx_scan=0).
6. `CREATE INDEX` không CONCURRENTLY trên bảng hot (chặn write).
7. (Bonus) N+1 queries; ghép string SQL động (injection + plan cache miss); thêm index trước khi sửa OFFSET.

**Tiêu chí code review cho query mới:**
- Kèm `EXPLAIN (ANALYZE, BUFFERS)` output **bắt buộc** khi: query mới chạm bảng > 100k rows, có `OFFSET` sâu, `GROUP BY`/`JOIN` mới, hoặc p95 > budget.
- Không `SELECT *` trừ khi schema API thực sự cần mọi cột.
- Pagination: cursor mode; `page` chỉ backward-compat (header `deprecated: true`).
- Predicate sargable; index mới phải justify: query nào dùng, selectivity bao nhiêu, chi phí write.
- Không trả EXPLAIN/plan text ra public API (lộ schema → reconnaissance); chỉ log nội bộ.
- Migration index: CONCURRENTLY + idempotent + check `indisvalid` + rollback plan.

---

## 2. Đáp án / gợi ý chi tiết các Lab PART 10 + Rubric

### Lab 1 — "Slow Query Clinic" (dự án chính)

**Thời gian ước tính:** **120–180 phút** (setup seed ~15 phút + 10 query × 8–15 phút prediction/fix/đo + extension 30 phút)

**Gợi ý từng query (10 lỗi khác nhau):**

| Query | Lỗi | Prediction plan | Đề xuất fix | Target p95 |
|-------|-----|-----------------|-------------|------------|
| 01 | Seq scan orders (thiếu index equality+range) | Parallel Seq Scan, Filter status+created_at, Rows Removed cao | `CREATE INDEX CONCURRENTLY idx_orders_status_created ON orders(status, created_at DESC)` → Index Scan | ≤10ms |
| 02 | Join thiếu index cột join | Nested Loop / Hash Join, seq scan order_items | `idx_order_items_order ON order_items(order_id)` | ≤10ms |
| 03 | Deep OFFSET (starter mẫu) | Index Scan đọc 100k+ rows, buffers ~100k, ~105ms | Keyset: `WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT 20` | ≤50ms |
| 04 | Non-sargable `DATE(created_at)=` | Seq Scan, Rows Removed by Filter cao, ~1.6ms+ | `created_at >= '2026-11-01' AND created_at < '2026-11-02'` → Index Scan 0.103ms (15×) | ≤10ms |
| 05 | `SELECT *` không cover | Index Scan + Heap Fetches lớn dù rows nhỏ | Chọn đúng cột hoặc `INCLUDE (...)` covering → Index Only Scan | ≤10ms |
| 06 | Stats stale | Estimate ≪ Actual (vd 9.5k vs 900k) | `ANALYZE <table>;` kiểm tra autovacuum | ≤20ms |
| 07 | Over-index đang có | Plan OK nhưng INSERT chậm; `idx_scan=0` index thừa | `DROP INDEX CONCURRENTLY` ứng viên idx_scan=0; verify EXPLAIN không dùng | INSERT time ↓ |
| 08 | Join order / estimate sai | Nested Loop outer "ước lượng 1 row" nhưng actual lớn | ANALYZE; ensure index cột join; cân nhắc hash join (planner tự chọn nếu stats đúng) | ≤15ms |
| 09 | GROUP BY không index | Seq Scan aggregate — có thể OK | Chấp nhận seq scan nếu SLA cho phép; hoặc covering index `status` / matview | ≤100ms |
| 10 | Leading wildcard `LIKE '%x%'` | Seq Scan toàn bảng | `pg_trgm` + GIN `gin_trgm_ops`, hoặc search service | ≤50ms |

**Bảng before/after (điền từ bench.sh):** mỗi query 1 dòng — p50/p95 trước, p95 sau, plan node trước/sau, buffers trước/sau.

**Rubric chấm Lab 1:**

| Tiêu chí | Điểm | Đạt khi… |
|----------|------|----------|
| **Functional** (40) | 10/10 query | (a) prediction đúng node chính (± seq/index) — 10; (b) EXPLAIN chạy, đối chiếu prediction — 10; (c) fix đúng root cause + lý do selectivity/leftmost/write — 10; (d) target p95 đạt (verify.sh exit 0) — 10 |
| **Performance** (30) | Đo trước/sau | Bảng before/after đầy đủ p50/p95 — 15; improvement đo được (vd 81ms→6ms, 105ms→0.2ms) — 15 |
| **Code quality** (30) | Quy trình | Mỗi index justify ≥1 query (EXPLAIN chứa tên index) — 10; **0 index thừa** (`idx_scan>0` sau workload) — 10; SQL fix sargable/keyset, migration CONCURRENTLY + check indisvalid — 10 |

**Pass:** ≥80% tổng; Functional = 40 bắt buộc (10/10 query).

---

### Lab 2 — Composite Index Design Workshop

**Thời gian ước tính:** **60–90 phút**

**Đáp án một lời giải hợp lệ (từ lesson):**
- `idx_orders_status_created (status, created_at DESC)` phục vụ **W1, W2, W5** (3 query).
- `idx_orders_user (user_id, created_at DESC)` phục vụ **W3**.
- **W4** range thuần: chấp nhận seq scan/bitmap, hoặc BRIN `created_at` (không B-tree full).
- **W6** aggregate toàn bảng: **không index** (chấp nhận seq scan ~90ms, hoặc incremental matview).
- Chứng minh `INDEX (a,b)` không phục vụ `WHERE b` alone bằng EXPLAIN thực (Seq Scan).

**Tổng index mới lý tưởng: 2–4** (≤ 6 = số workload).

**Rubric chấm Lab 2:**

| Tiêu chí | Điểm | Đạt khi… |
|----------|------|----------|
| **Functional** (40) | Đủ 6 workload | Mỗi W1–W6 có plan: Index Scan/Index Only Scan **hoặc** lý do chính đáng (W4 seq/BRIN, W6 seq) — 25; chứng minh leftmost bằng EXPLAIN (WHERE created_at alone → không dùng (status,created_at)) — 15 |
| **Performance** (30) | Số index + plan | Tổng index mới ≤6, lý tưởng ≤4 — 15; W1/W2/W5/W3 dùng đúng index đã design — 15 |
| **Code quality** (30) | Justify | Bảng justify từng index: query nào dùng, query nào không, chi phí write — 15; ghi rõ index nào **loại/bỏ được** và vì sao — 15 |

---

### Lab 3 — Production-grade: Zero-downtime index & pagination migration

**Thời gian ước tính:** **150–210 phút** (controller cursor 45' + migration SQL 30' + load test k6 45' + evidence/rollback doc 30')

**Gợi ý chi tiết:**

1. **Cursor pagination (TypeScript):**
   - Encode cursor = `base64(created_at|id)`; decode an toàn (validate timestamp + bigint).
   - Query: `WHERE status=$1 AND (created_at, id) < ($2, $3) ORDER BY created_at DESC, id DESC LIMIT $2`.
   - Backward-compat: nếu client gửi `page` mà không có `cursor` → vẫn chạy OFFSET nhưng set header `Deprecation: true` (hoặc body `deprecated: true`); log warning để track migration.
   - Response: `{ items, next_cursor, prev_cursor?, deprecated? }`.

2. **Migration SQL:**
   ```sql
   -- idempotent
   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_status_created_cursor
     ON orders (status, created_at DESC, id DESC);
   -- sau khi chạy:
   SELECT indexrelid::regclass, indisvalid FROM pg_index WHERE NOT indisvalid;
   ```
   - Chạy ngoài transaction (không `BEGIN` bọc CONCURRENTLY).
   - Monitor bloat: `pg_relation_size(index)` trước/sau; `pg_stat_user_indexes`.

3. **k6 load test:** `vus=50, duration=2m`; 2 scenario: `/api/orders?page=1` vs `page=500` (hoặc cursor sâu); ghi p95 summary trước/sau migration.

4. **Test identical result set:** fetch trang 1–5 bằng cả `page` và `cursor` → so sánh mảng `id` bằng nhau.

5. **Không lỗi 5xx khi index building:** session A `CREATE INDEX CONCURRENTLY`, session B bash loop INSERT → assert 0 error/lock timeout.

**Rubric chấm Lab 3:**

| Tiêu chí | Điểm | Đạt khi… |
|----------|------|----------|
| **Functional** (40) | Migration đúng | Cursor mode trả kết quả đúng; backward-compat `page` + header deprecated — 15; identical result set test 1–5 pass — 10; 0 lỗi 5xx khi hammer INSERT song song với CONCURRENTLY — 15 |
| **Performance** (30) | p95 | p95 trang 500 giảm **≥10×** (target; đo thực seed: 105ms → 0.2ms ≈ 500×) — 20; ghi được số before/after từ k6 — 10 |
| **Code quality** (30) | An toàn vận hành | Migration idempotent + check `indisvalid` — 10; bloat monitor trước/sau — 5; **rollback plan** rõ: `DROP INDEX CONCURRENTLY` + revert controller, giữ 2 mode ≥1 release trước khi bỏ `page` — 15 |

---

### Tổng hợp ước lượng thời gian

| Lab | Ước tính | Ghi chú |
|-----|----------|---------|
| Lab 1 — Slow Query Clinic | **120–180 phút** | Dự án chính, 10 query |
| Lab 2 — Composite Index Workshop | **60–90 phút** | Design + EXPLAIN chứng minh |
| Lab 3 — Zero-downtime Migration | **150–210 phút** | Production-grade, có load test |
| **Tổng PART 10** | **~5,5–8 giờ** | Tương ứng estimated 75–90' cho phần lý thuyết + lab kéo dài (làm dần) |
| PART 12 self-check (11 câu) | **45–60 phút** | Tự trả lời rồi đối chiếu |

---

## 3. Đáp án nhanh — Tự kiểm trong bài

### PART 14 — Checklist tự đánh giá (tick = chứng minh được)

| # | Tiêu chí | Cách chứng minh nhanh |
|---|----------|----------------------|
| 1 | Đọc EXPLAIN ANALYZE từng dòng | Chỉ đúng: startup/actual time, Est vs Actual rows, Buffers hit/read, Sort Method, Heap Fetches |
| 2 | Dự đoán plan trước khi chạy | Prediction vs reality — Lab 1(a)(b) |
| 3 | Composite index equality-trước-range + leftmost | Thiết kế Lab 2 + giải thích `(status, created_at)` vs `WHERE created_at=?` |
| 4 | ≥5 anti-pattern | OFFSET, SELECT *, DATE(col), stale stats, over-index (+ LIKE '%x', N+1) |
| 5 | 10/10 Lab 1 | verify.sh exit 0, mỗi query có lý do + số trước/sau |
| 6 | CREATE INDEX CONCURRENTLY an toàn | idempotent + indisvalid + không lock write (test hammer INSERT) |
| 7 | Slow Query Runbook 1 trang | PART 12 tổng hợp |
| 8 | Khi nào sang NoSQL | Tín hiệu + ngưỡng (PART 12 thiết kế 2) |

### PART 13 — Flashcards (10 câu) — đáp án ngắn

1. **Index-only scan?** Đọc từ index, không đụng heap; `Heap Fetches: 0`; cần visibility map sạch.
2. **Leftmost prefix?** `(a,b,c)` dùng cho `a` / `a AND b` / `a AND b AND c`; không cho `b`, `c`, `a AND c`.
3. **Seq Scan khi nào OK?** Match phần lớn bảng (selectivity cao) hoặc bảng nhỏ. Lỗi khi trả ít row mà scan triệu rows (`Rows Removed by Filter` cao).
4. **OFFSET lớn chậm?** Phải đọc + bỏ N rows đầu (100k → 100.348 buffers, 105ms); thay keyset 0.209ms.
5. **Non-sargable?** Cột bọc function (`DATE(col)`, `LOWER(col)`, `col+0`) → không seek được; sửa range hoặc expression index.
6. **Partial index khi nào?** Query luôn kèm predicate hẹp cố định — index nhỏ, write rẻ; planner chỉ dùng khi khớp chính xác.
7. **Stats stale dấu hiệu?** Actual ≫ Estimated (9.5k vs 900k → 318ms); `ANALYZE` / autovacuum.
8. **Trade-off thêm index?** Đọc nhanh (81→6.1ms) nhưng INSERT/UPDATE chậm hơn + dung lượng + bloat (5 index ≈ 66MB).
9. **Bitmap vs Index Scan?** Index trả nhiều row (selectivity trung bình) → gom TID, sort physical page, đọc heap hợp nhất I/O.
10. **Vì sao CONCURRENTLY?** `CREATE INDEX` lấy ShareLock chặn write → downtime; CIC 2 phase không chặn DML nhưng lâu hơn, có thể `indisvalid=false` — kiểm tra sau.

### PART 2 — Câu hỏi Socratic (đối chiếu nhanh)

- **Tại sao 2 query cùng kết quả, 81ms vs 6ms?** Quyết định bởi **số page đọc (buffers)** và **số row scan** — không phải kết quả. 11.186 buffers (301 disk) vs 1.658 (4 disk); 1M rows vs vài trăm.
- **Query A "hỏng" ở đâu?** Trả đúng 0 rows ở OFFSET 9980 nhưng đốt 10.885 shared + 301 disk page vô ích — I/O lãng phí, không phải lỗi logic.
- **LIMIT lớn có cứu OFFSET sâu?** Không — vẫn phải scan OFFSET+LIMIT rows; O(n) với n = offset. Chỉ keyset/cursor sửa được gốc.

### Số liệu nhanh tra cứu (đo thực trong bài)

| Đo | Trước | Sau |
|----|-------|-----|
| Query order_items + orders | 80.998ms, hit=10885 read=301 | 6.100ms, hit=1654 read=4 |
| p95 ORDER trang OFFSET 100 (30×) | 48.14ms | 0.82ms |
| OFFSET 100000 vs keyset | 105.351ms, 100.348 buffers | 0.209ms, 31 buffers |
| payments merchant+pending | 15.555ms seq | 0.084ms bitmap index (~185×) |
| covering index payments | — | 0.939ms, Heap Fetches: 0, hit=23 |
| DATE() non-sargable vs range | 1.615ms seq, Rows Removed 3722 | 0.103ms index, 23 buffers (15×) |
| stats stale count(*) | 318.549ms, read=12806 | sau ANALYZE: vài ms |
