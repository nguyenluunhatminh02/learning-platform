# Lesson 67 — InnoDB Concurrency: MVCC, Undo/Redo Log, Gap Lock, Intention Lock, Deadlock Detection
# Answer Key

Nguồn: `lessons/stage-05/lesson_67.html` · Stage 5 · Infrastructure & DevOps · 5–6 giờ

---

## PART 10 — Hands-on Labs: Gợi ý / Đáp án + Rubric

### Ước lượng thời gian lab

| Lab | Nội dung | Thời gian | Độ khó |
|-----|----------|-----------|--------|
| Lab 67.1 | MVCC Visibility Experiment (RR vs RC) | 30–40 phút | Medium |
| Lab 67.2 | Deadlock Detection & Resolution (ERROR 1213) | 30–40 phút | Hard |
| Lab 67.3 | Gap Lock & Phantom Read Prevention | 30–40 phút | Medium |
| **Tổng** | | **~1,5–2 giờ** | |

---

### Lab 67.1: MVCC Visibility Experiment (30–40 phút)

**Mục tiêu:** chứng minh read view hoạt động khác nhau ở RR vs RC; consistent read vs locking read.

**Gợi ý giải (theo đúng acceptance criteria):**

1. Setup bảng `orders` (5 rows) trong DB `l67_demo` (chạy `mysql_l67_setup.sql` trước nếu chưa có).
2. **Session A (RR):**
```sql
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;
START TRANSACTION;
SELECT * FROM orders WHERE id=1;   -- thấy NEW
```
3. **Session B:**
```sql
UPDATE orders SET status='PAID', version=version+1 WHERE id=1;
COMMIT;
```
4. **Session A kiểm tra 3 kết quả:**
```sql
SELECT * FROM orders WHERE id=1;              -- vẫn NEW (read view cũ, snapshot)
SELECT * FROM orders WHERE id=1 FOR UPDATE;   -- thấy PAID (locking read bỏ qua read view)
COMMIT;
SELECT * FROM orders WHERE id=1;              -- thấy PAID (read view mới)
```
5. **Lặp lại với READ COMMITTED** ở Session A — sau khi B commit, SELECT thường đã thấy `PAID` ngay (non-repeatable read).

**Giải thích truy nguyên (bắt buộc viết trong notebook):**
- Ở RR: read view tạo 1 lần ở SELECT đầu → `m_trx_ids` chứa trx của B lúc B còn active → version `PAID` invisible → traverse `DB_ROLL_PTR` về version `NEW` (commit trước read view → visible). `FOR UPDATE` là locking read, đọc *version hiện tại* bất kể read view → thấy `PAID`.
- Ở RC: mỗi SELECT tạo read view mới → sau khi B commit, trx B không còn active → version `PAID` visible ngay.

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | RR: consistent read sau B commit vẫn `NEW`, sau COMMIT của A thấy `PAID`; RR: `FOR UPDATE` thấy `PAID` khi A chưa commit; RC: SELECT thường thấy `PAID` ngay sau B commit; có đoạn giải thích visibility algorithm cho từng kết quả |
| **Performance** | 30% | Session không bị treo (đúng thứ tự BEGIN/COMMIT); thao tác trên 2 terminal chạy đúng timing (B chạy giữa 2 SELECT của A) |
| **Code Quality** | 30% | Notebook ghi đủ timeline (ai thấy gì, khi nào, vì sao); câu lệnh SQL đúng chuẩn (`SET TRANSACTION` trước `START TRANSACTION`); phân biệt rõ consistent read vs locking read bằng thuật ngữ chính xác |

---

### Lab 67.2: Deadlock Detection & Resolution (30–40 phút)

**Mục tiêu:** tự tay gây deadlock 2 session, đọc bằng chứng từ InnoDB, viết retry bằng Java.

**Gợi ý giải:**

1. Setup `inventory` 3 rows + `SET GLOBAL innodb_print_all_deadlocks = ON;`
2. **Session A:** `START TRANSACTION; UPDATE ... product_id=1; UPDATE ... product_id=2;`
3. **Session B (ngay sau):** `START TRANSACTION; UPDATE ... product_id=2; UPDATE ... product_id=1;` → **B blocked** (chờ lock row 1 mà A giữ).
4. **Session A:** `UPDATE ... product_id=1` lần nữa (hoặc `COMMIT`) → A cần lock row 1... actually A đã giữ row 1; cách gây cycle chuẩn: A cố update row 1 lần nữa không cần chờ — **đủ để InnoDB thêm edge**; hoặc để cả hai chờ nhau: B đang chờ row 1 (A giữ), A COMMIT → B tiến. Để gây ERROR 1213 chắc chắn: A sau khi khoá 1 và 2, chờ thêm thao tác bị B chặn (ví dụ B giữ gap/row A cần) — trong kịch bản bài: sau khi B blocked ở row 1, **A COMMIT** thì B chạy tiếp (không deadlock); deadlock xảy ra khi **A tiếp tục thao tác cần lock mà B đang giữ** (B giữ row 2, A đã có row 1+2...). Kịch bản đáng tin nhất theo đúng acceptance: chạy cặp thao tác đảo thứ tự (A: 1→2, B: 2→1) rồi A cố update row **3** không liên quan không đủ — thực tế InnoDB phát hiện cycle khi **B chờ A** và **A chờ B**: để tạo vòng, sau khi B chờ ở statement 2, **A thực hiện UPDATE row=2 lần nữa** — A đã giữ X row 2 nên không chờ. 

   → **Cách chắc chắn gây deadlock (dùng trong lab):** interleave từng statement của 2 session theo đúng task 1–3 của bài: **A khoá row 1**, **B khoá row 2**, sau đó **A cố khoá row 2** (blocked — B đang giữ) và **B cố khoá row 1** (blocked — A đang giữ) → wait-for graph có cycle T1→T2→T1 → InnoDB chạy DFS, một trong hai nhận `ERROR 1213`. (Nếu A chạy xong hết 2 lock rồi mới B bắt đầu thì chỉ là "B chờ A" — không deadlock; *phải* interleave để tạo vòng.)
5. Kiểm chứng:
```sql
SHOW ENGINE INNODB STATUS\G          -- mục LATEST DETECTED DEADLOCK
SELECT * FROM performance_schema.data_lock_waits;
```
6. **Java retry:** bắt `SQLTransactionRollbackException` / error code 1213, exponential backoff `100ms * 2^n` (max 3 retries, có jitter), chạy lại script transfer → thành công sau retry, in log rõ.

```java
int attempts = 0;
while (true) {
    try {
        doTransfer(conn, from, to, amount);
        break;
    } catch (SQLTransactionRollbackException e) {
        if (e.getErrorCode() != 1213 && ++attempts > 3) throw e;
        long backoff = 100L * (1L << attempts) + ThreadLocalRandom.current().nextLong(50);
        Thread.sleep(backoff);
        if (++attempts > 3) throw e;
    }
}
```

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | Ít nhất 1 session nhận `ERROR 1213 (40001) Deadlock found when trying to get lock`; `SHOW ENGINE INNODB STATUS` hiển thị `LATEST DETECTED DEADLOCK` nêu rõ 2 transaction; error log có bản ghi (với `innodb_print_all_deadlocks=ON`); Java retry chạy script deadlock thành công ≥1 lần sau retry, log in rõ số lần thử + backoff |
| **Performance** | 30% | Backoff thực sự exponential (100→200→400ms) kèm jitter; retry không spin ngay lập tức (tránh livelock spiral Scenario 3); max 3 retries, hết retry thì ném exception (fail fast) |
| **Code Quality** | 30% | Bắt đúng exception type (`SQLTransactionRollbackException` / MySQL error 1213) thay vì catch chung `Exception`; tách hàm `doTransfer`; log có timestamp; rollback connection sạch trước khi retry; script gây deadlock có thể chạy lại được (idempotent — reset stock trước mỗi lần) |

---

### Lab 67.3: Gap Lock & Phantom Read Prevention (30–40 phút)

**Mục tiêu:** chứng minh Next-Key Lock chặn INSERT vào gap ở RR, và RC thì không.

**Gợi ý giải:**

1. Setup bảng `events` với 3 rows id = 1, 5, 10.
2. **Session A (RR):**
```sql
START TRANSACTION;
SELECT * FROM events WHERE id BETWEEN 3 AND 7 FOR UPDATE;
-- khoá Next-Key trên range (bao gồm gap (1,5), (5,10) quanh range)
```
3. **Session B:**
```sql
SET SESSION innodb_lock_wait_timeout = 5;   -- đo wait, tránh treo vô hạn
INSERT INTO events VALUES (6,'2026-01-06');  -- BLOCKED
```
   Đo thời gian chờ: `SELECT NOW(6)` trước/sau, hoặc quan sát B nhận timeout sau 5s.
4. **Session A: `COMMIT;`** → B insert thành công (insert intention lock được cấp).
5. Re-test phantom: trong transaction mới, `SELECT ... BETWEEN 3 AND 7` thấy id=6 (transaction mới → read view mới); trong transaction cũ chưa commit thì không thấy.

**Điểm chốt (acceptance 4):** lặp lại toàn bộ với Session A ở **READ COMMITTED** → B insert **không bị block** (RC chỉ record lock, gap không khoá) — ghi khác biệt vào notebook.

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | Ở RR: wait time của B > 0 (blocked thật, không chạy ngay); sau A COMMIT, B insert succeed; trong cùng transaction A chưa commit, re-read không có row id=6; lặp ở RC: B insert không bị block — có ghi khác biệt RR vs RC vào notebook |
| **Performance** | 30% | Đặt `innodb_lock_wait_timeout=5` khi test để không treo terminal; đo thời gian chờ có bằng chứng (NOW(6) hoặc timeout message); thao tác dọn dẹp (ROLLBACK/COMMIT) không để session treo |
| **Code Quality** | 30% | Notebook mô tả đúng loại lock (Next-Key Lock ở RR locking read; Record Lock-only ở RC); phân biệt consistent read (không gap lock, dựa read view) vs locking read (gap lock); câu lệnh đúng thứ tự SET isolation → START TRANSACTION |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

```
Functional   40%  — đúng acceptance criteria từng lab, chứng minh bằng output/log/SQL
Performance  30%  — session không treo, timeout/backoff đúng, đo đạc có bằng chứng
Code Quality 30%  — thuật ngữ chính xác (read view, Next-Key, ERROR 1213), notebook
                    có giải thích truy nguyên, script chạy lại được (idempotent)
```

---

## PART 12 — Đáp án Knowledge Assessment (11 câu + giải thích)

### Câu 1 (12.1 Q1) — MVCC visibility

**Đáp án: (a) Version hiện tại (DB_TRX_ID=150)**

**Giải thích — chạy đúng visibility algorithm (PART 5.1) với dữ liệu cho:**
```
row_trx_id = 150, creator = 100, up_limit_id = 120,
m_trx_ids = [200], low_limit_id = 300
```
1. `150 == creator_trx_id(100)`? Không.
2. `150 >= low_limit_id(300)`? Không → không phải "sinh sau read view".
3. `150 < up_limit_id(120)`? Không → không thuộc nhóm "commit trước read view" theo ngưỡng thấp.
4. `150 ∈ m_trx_ids=[200]`? Không → **không active** lúc snapshot.
5. `return TRUE` → **visible**.

Những transaction có trx_id ≥ 120 nhưng không nằm trong `m_trx_ids` và < 300 đã **commit trước** thời điểm tạo read view (chúng không active khi snapshot sinh ra) → version hiện tại visible.

- (b) sai — không cần traverse undo chain.
- (c) sai — có version visible.
- (d) sai — trx ≥ 300 mới là invisible (sinh sau read view).

---

### Câu 2 (12.1 Q2) — Lock không tồn tại

**Đáp án: (d) Page Lock**

**Giải thích:**
- Record Lock, Gap Lock, Next-Key Lock — có (PART 5.4).
- Table Lock — có (`LOCK TABLES t READ/WRITE`, cộng Intention Lock ở table level).
- **Page Lock — KHÔNG**: InnoDB lock ở cấp **record** (index record) + gap, không lock page 16KB. (Page-level locking là của engine khác, ví dụ Oracle/BerkeleyDB-style.) InnoDB dùng intention lock ở table để hoà giải multi-granularity, không cần page lock.

---

### Câu 3 (12.1 Q3) — Mục đích của WAL

**Đáp án: (c) Partial page write**

**Giải thích:** nếu ghi data page trước mà crash giữa chừng → page 16KB bị ghi dở dang (một nửa cũ, một nửa mới) → cấu trúc page hỏng, không tự phục hồi bằng undo/redo đơn thuần. WAL nói: ghi **redo log (record thay đổi nhỏ, sequential) trước**, data page flush sau; crash → replay redo từ checkpoint. (Doublewrite buffer bảo vệ thêm lớp partial write trên tablespace — PART 5.3.)

- (a) deadlock, (b) lost update, (d) phantom read — không phải vấn đề của WAL; đó là vấn đề của lock/isolation.

---

### Câu 4 (12.1 Q4) — Deadlock detect OFF

**Đáp án: (b) Một trong hai transaction chờ tới 50 giây rồi nhận lỗi lock wait timeout**

**Giải thích:** `innodb_deadlock_detect=OFF` → InnoDB không chạy wait-for graph, không rollback victim. Hai transaction giữ lock của nhau và chờ vô hạn — đến `innodb_lock_wait_timeout=50` (mặc định) thì một trong hai nhận **ERROR 1205 (Lock wait timeout)** (không phải ERROR 1213). Đây là lý do OFF chỉ phù hợp khi application tự có retry và chứng minh detection là bottleneck (PART 5.5).

- (a) sai — rollback ngay là việc của detection ON.
- (c) sai — không chết cùng lúc.
- (d) sai — deadlock không nằm ở undo log.

---

### Câu 5 (12.1 Q5) — Gap lock ở isolation level nào

**Đáp án: (c) REPEATABLE READ**

**Giải thích:** Gap Lock / Next-Key Lock là **đặc quyền của RR** (mặc định) khi locking read (`SELECT ... FOR UPDATE`) quét range — chặn INSERT vào gap → chống phantom (Diagram 6, PART 5.4). RC chỉ dùng **Record Lock** trên rows khớp → phantom có thể xảy ra. SERIALIZABLE cũng chặn phantom nhưng bằng cách biến mọi `SELECT` thành `LOCK IN SHARE MODE` (không phải "gap lock" trong định nghĩa câu hỏi — và câu hỏi hỏi "level nào sử dụng gap lock", đáp án đúng nhất là RR).

- (a) RU: không lock.
- (b) RC: record lock, không gap lock.
- (d) sai — RC không dùng gap lock.

---

### Câu 6 (12.2 Q6) — Long-running SELECT gây undo bloat

**Đáp án:**

**Nguyên nhân:** mỗi SELECT ở RR tạo (và giữ) một **read view** trong suốt transaction. Purge thread chỉ xoá undo record khi **không read view sống nào** còn trỏ tới nó (`low_limit_id` của mọi read view sống > trx_id của undo đó). SELECT chạy 30 phút–1 giờ → read view cũ sống 30 phút–1 giờ → mọi UPDATE/DELETE tạo undo sau đó **không purge được** → undo tablespace phình (undo bloat), purge lag, có thể disk full → DB dừng ghi (Scenario 4, PART 5.2).

**Fix:**
1. Kill transaction dài: `SELECT * FROM information_schema.innodb_trx ORDER BY trx_started;` rồi `KILL <trx_mysql_thread_id>`.
2. Giới hạn report: `LIMIT`, tách report sang **replica** (MVCC snapshot đọc không block ghi, PART 7 UC3), giới hạn thời gian query.
3. `SET GLOBAL innodb_undo_log_truncate=ON;` để auto xoá segment undo không dùng.
4. Monitor kích thước undo tablespace + cảnh báo transaction sống > N giây.
5. Ở RC: mỗi statement tạo read view mới → undo purge nhanh hơn (bảng so sánh PART 5.1).

---

### Câu 7 (12.2 Q7) — Next-Key Lock vs Gap Lock

**Đáp án:**

| | Gap Lock | Next-Key Lock |
|--|----------|---------------|
| **Phạm vi** | Chỉ khoảng *mở* giữa 2 records — vd (5,10) — không gồm record nào | **Record + Gap trước nó** (unit mặc định của InnoDB ở RR) |
| **Chặn gì** | Chặn INSERT vào gap (chống phantom trên khoảng trống) | Chặn ghi row + chặn INSERT vào gap trước row → lock row và chống phantom cùng lúc |

**Khi nào InnoDB dùng cái nào:**
- **RR (mặc định):** locking read range (`SELECT ... FOR UPDATE` / plain SELECT quét range ở locking context) dùng **Next-Key Lock** — đó là unit mặc định.
- **RC:** chỉ **Record Lock** trên rows khớp — gap không bị khoá (trừ kiểm tra unique khi INSERT, có thể khoá gap ngắn).
- **Pure Gap Lock** xuất hiện như thành phần của Next-Key (hoặc khi lock riêng phần gap, vd sau record cuối của range) — nhưng đơn vị đầy đủ InnoDB dùng ở RR là Next-Key.
- `SELECT ... FOR UPDATE` đúng **PK** → chỉ Record Lock (không cần gap vì PK là unique point).

---

### Câu 8 (12.2 Q8) — FOR UPDATE trên cột không index

**Đáp án:**

`SELECT ... FOR UPDATE WHERE email='x@y.z'` với `email` **không có index** → optimizer phải **full table scan** để tìm row khớp. Locking read khoá **mọi record nó quét qua** + mọi **gap** giữa các record (ở RR là next-key trên toàn bộ bảng) → về mặt thực tế là **table lock** → mọi INSERT/UPDATE/DELETE khác bị block → connection pool cạn → hệ thống stall (Scenario 5, PART 8).

**Fix:** index cho mọi cột dùng trong locking read; chạy `EXPLAIN` trước `FOR UPDATE` để chắc chắn dùng index; chỉ lock đúng rows cần (PK hoặc unique index).

---

### Câu 9 (12.3 Bài 9) — Java retry deadlock

**Đáp án:** bắt `SQLTransactionRollbackException` (SQLState 40001) hoặc MySQL error **1213**, exponential backoff `100ms × 2^n`, max 3 retries.

```java
import java.sql.*;
import java.util.concurrent.ThreadLocalRandom;

public class DeadlockRetry {
    static final int MAX_RETRIES = 3;
    static final long BASE_BACKOFF_MS = 100;

    static <T> T withDeadlockRetry(SqlCallable<T> action) throws Exception {
        int attempt = 0;
        while (true) {
            try {
                return action.call();
            } catch (SQLTransactionRollbackException e) {
                boolean isDeadlock = e.getErrorCode() == 1213
                        || "40001".equals(e.getSQLState());
                if (!isDeadlock || attempt >= MAX_RETRIES) throw e;
                attempt++;
                long backoff = BASE_BACKOFF_MS * (1L << (attempt - 1))
                        + ThreadLocalRandom.current().nextLong(50); // jitter
                System.out.printf("Deadlock (attempt %d/%d), retry in %dms%n",
                        attempt, MAX_RETRIES, backoff);
                Thread.sleep(backoff);
            }
        }
    }

    interface SqlCallable<T> { T call() throws Exception; }

    // Gọi: withDeadlockRetry(() -> doTransfer(conn, from, to, amount));
    // Lưu ý: trước mỗi retry phải ROLLBACK connection (deadlock đã tự rollback
    // bên server, nhưng reset trạng thái connection cho chắc).
}
```

**Điểm chốt:** backoff exponential (100→200→400ms) + jitter để tránh livelock spiral (Scenario 3); luôn rollback trước khi retry; sau max 3 lần → ném exception lên trên để fail fast.

---

### Câu 10 (12.3 Bài 10) — Python stress 50 threads RC vs RR

**Đáp án:** sửa Code 4 (PART 3) — `n_threads=50`, chỉ chạy 2 isolation level, in bảng so sánh:

```python
# Chỉnh sửa từ Code 4: đổi bench(iso, n_threads=50, ops_per=40)
if __name__ == "__main__":
    targets = ["READ COMMITTED", "REPEATABLE READ"]
    print(f"{'Isolation':<20} {'OK':>6} {'Deadlock':>9} {'RPS':>8} {'DL%':>6}")
    for name in targets:
        row = bench(name, n_threads=50, ops_per=40)
        print(f"{row['iso']:<20} {row['ok']:>6} {row['deadlock']:>9} "
              f"{row['rps']:>8} {row['deadlock_rate']:>5}%")
```

**Kết quả mong đợi (máy tham chiếu — số cụ thể phụ thuộc máy):**

```
Isolation              OK  Deadlock      RPS    DL%
READ COMMITTED        2000          thấp   cao     thấp
REPEATABLE READ       2000          cao hơn thấp hơn  cao hơn
```

**Giải thích:** RR giữ next-key/gap lock lâu hơn + undo sống lâu hơn → nhiều transaction khoá nhau trên cùng range → deadlock rate cao hơn và RPS thấp hơn RC. Cả hai `lost_update=0` vì mọi transaction đều `FOR UPDATE` (đã serialize write) — isolation level ảnh hưởng *đọc* và *gap lock*, không phải write đã có row lock bảo vệ (ghi chú PART 3 Code 4). Chạy ≥3 lần, lấy trung bình.

---

### Câu 11 (12.4) — Thiết kế concurrency cho banking system

**Đáp án — Banking: 1M accounts, 10K TPS transfers, zero lost update, p99 < 50ms**

**1. Isolation level:** **REPEATABLE READ + `SELECT ... FOR UPDATE` theo PK** cho transfer (hoặc SERIALIZABLE nếu cần audit tuyệt đối — nhưng RR + FOR UPDATE đủ zero lost update với chi phí thấp hơn). Lý do:
- RC có thể chấp nhận phantom nhưng transfer là *point update theo PK* → gap lock không cần; tuy nhiên RR mặc định + locking read theo PK = record lock duy nhất, đơn giản, đúng tuyệt đối.
- SERIALIZABLE biến mọi SELECT thành lock → 10K TPS không đủ p99 (Code 4: SERIALIZABLE RPS ~96 vs RC ~355).

**2. Locking strategy:**
- Transfer: `SELECT balance FROM accounts WHERE id=? FOR UPDATE` — **luôn lock 2 account theo id tăng dần** (min→max) để loại trừ deadlock vòng (PART 7 UC4, Code 4).
- Tránh range query trên ledger trong transaction ghi (dùng insert vào ledger table, không UPDATE range).
- Optimistic version column ở tầng application cho case conflict thấp (nếu có): `UPDATE ... SET balance=?, version=version+1 WHERE id=? AND version=?` → affected=0 → retry.
- Retry: exponential backoff 100ms × 2^n + jitter, max 3 (Câu 9), bắt error 1213.
- Transaction ngắn: đọc số dư + ghi 2 dòng + commit, không report/dashboards trong cùng transaction (report → replica MVCC).

**3. Monitoring metrics (đạt ràng buộc "đo được"):**
- `performance_schema.data_locks` / `data_lock_waits` — lock hiện tại, ai chờ ai.
- Deadlock rate: `innodb_print_all_deadlocks=ON` + đếm ERROR 1213 trong error log / application log (target < 0.1% giao dịch).
- p99 latency checkout/transfer (application metrics) — target < 50ms.
- `innodb_lock_wait_timeout=5–10s` (OLTP) — fail nhanh + retry thay vì treo pool.
- Connection pool utilization; `innodb_trx` kill transaction dài; undo tablespace size.
- Business invariant: **sum(balance) + sum(ledger) = hằng số** — reconcile đối soát định kỳ → bằng chứng zero lost update.

**4. Vì sao đạt cả 3 ràng buộc:**
- **Đúng tuyệt đối:** FOR UPDATE theo PK + thứ tự lock nhất quán + retry → zero lost update (mọi read-modify-write được serialize trên row lock; ledger double-entry đối soát = 0 lệch).
- **Đủ nhanh:** lock chỉ 2 row PK (không range/gap lock) → throughput cao; RC/RR+PK locking read trong benchmark giữ RPS cao (so với SERIALIZABLE); 10K TPS đạt được nếu mỗi transaction chỉ lock 2 record ngắn + group commit (WAL, PART 5.3) + connection pool khỏe.
- **Đo được:** deadlock rate, p99, lock waits, reconcile sum — dashboard hóa; mọi thay đổi isolation/lock đi kèm metric chứng minh trước khi deploy (case study PART 11: đo deadlock −99%, p99 15s → 340ms, oversell = 0).

**Từ chối tối ưu sai:** không dùng optimistic pure cho flash-sale-like conflict (PART 7 UC1); không để report 10 phút chạy trên primary (giữ read view → undo bloat, Scenario 4); không `FOR UPDATE` trên cột không index (Scenario 5).

---

## Đáp án Tự kiểm (5 câu nhanh — tương ứng Flashcards)

### Tự kiểm 1. Read view — 4 fields và visibility rule?

**Đáp án:** `creator_trx_id` (thấy thay đổi của chính mình → visible), `m_trx_ids` (active set lúc snapshot → invisible), `low_limit_id` (trx_id ≥ đây sinh sau read view → invisible), `up_limit_id` (trx_id < đây commit trước → visible); nếu không match 4 nhánh trên → không active → đã commit → visible; nếu vẫn chưa thấy → traverse `DB_ROLL_PTR` qua undo chain.

### Tự kiểm 2. Undo log vs Redo log?

**Đáp án:**
- **Undo:** purpose = rollback + MVCC version chain; location = undo tablespace; lifecycle = sống tới khi purge (không read view sống nào cần).
- **Redo:** purpose = crash recovery / WAL; location = `ib_logfile*`; lifecycle = ghi trước khi data page flush, `fsync` lúc commit (điểm durability), replay từ checkpoint sau crash.

### Tự kiểm 3. Gap Lock vs Next-Key Lock?

**Đáp án:** Gap Lock = khoá khoảng *mở* giữa 2 records → chặn INSERT (chống phantom trên gap). Next-Key = Record + Gap trước nó — **unit mặc định ở RR** cho locking read; RC chỉ dùng Record Lock.

### Tự kiểm 4. Deadlock detection — graph, cycle, victim?

**Đáp án:** Wait-for graph: node = transaction đang chờ lock, edge `T1→T2` = T1 chờ lock T2 giữ. Cycle = deadlock. InnoDB chạy **DFS tìm back-edge** O(V+E) khi thêm edge mới. Victim = transaction **undo nhỏ nhất** (ít work nhất) → rollback → `ERROR 1213` → application **phải có retry**.

### Tự kiểm 5. Isolation level → lock type mapping?

**Đáp án:**
- **RU:** none (đọc dirty).
- **RC:** Record Lock only.
- **RR (mặc định):** Next-Key Lock (Record + Gap) cho locking read; consistent read dựa read view.
- **SERIALIZABLE:** Next-Key + insert intention check + mọi `SELECT` thành `LOCK IN SHARE MODE`.

---

## Key Takeaways

1. **MVCC:** read view 4 fields + visibility algorithm 4 nhánh → đọc không lock, đi undo chain; RC tạo read view mỗi statement, RR tạo 1 lần ở SELECT đầu.
2. **Undo vs Redo:** undo = rollback + MVCC (sống tới purge); redo = WAL crash recovery (fsync trước commit); doublewrite bảo vệ partial page write.
3. **Lock hierarchy:** Intention (IS/IX) → Table → Record → Gap → Next-Key; RR dùng Next-Key, RC chỉ Record; cột khóa phải có index (không thì full scan → "table lock" giả).
4. **Deadlock:** wait-for graph + DFS cycle, victim = undo nhỏ nhất → ERROR 1213; detect ON/OFF trade-off CPU vs 50s timeout; retry = exponential backoff + jitter + lock order.
5. **Isolation level = business decision:** đo bằng deadlock rate, p99, business invariant — không theo mặc định engine (case flash sale: RC + version check → deadlock −99%, p99 15s → 340ms).
6. **Long-running SELECT = undo bloat:** kill theo lịch, report sang replica, `innodb_undo_log_truncate=ON`.
