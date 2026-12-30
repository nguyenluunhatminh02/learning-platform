# Lesson 67 — InnoDB Concurrency: MVCC Implementation, Undo/Redo Log, Gap Lock, Intention Lock, Deadlock Detection

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_66 (InnoDB Storage Internals) | Bài sau: lesson_68 (InnoDB Crash Recovery & Replication)**

> *"Khi 50.000 người bấm cùng nút 'Mua', ai trả lời trước — và ai bị khoá?"*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Hiểu cơ chế **MVCC (Multi-Version Concurrency Control)** trong InnoDB: read view, undo log chain, hidden columns (`DB_TRX_ID`, `DB_ROLL_PTR`, `DB_ROW_ID`) — giải thích được tại sao read không block write.
2. Phân biệt chính xác **undo log** (rollback + MVCC) và **redo log** (crash recovery, WAL protocol) — purpose, location, lifecycle của từng loại.
3. Nắm vững lock hierarchy: **Record Lock, Gap Lock, Next-Key Lock, Intention Lock (IS, IX)** — biết lock nào InnoDB dùng ở isolation level nào.
4. Hiểu **deadlock detection algorithm** (wait-for graph + cycle detection) và cơ chế lock wait timeout; biết trade-off `innodb_deadlock_detect=ON/OFF`.
5. Áp dụng vào thiết kế **transaction isolation level** phù hợp cho từng use case (flash sale, social feed, financial ledger, inventory).
6. Code: MySQL 8.0 `SHOW ENGINE INNODB STATUS`, `performance_schema.data_locks`, Java JDBC isolation demo, Python concurrent stress test đo throughput/deadlock theo 4 isolation level.

**Completion criteria:** học viên giải thích được visibility algorithm của read view, chạy được 3 lab (MVCC visibility, deadlock detection, gap lock), chọn được isolation level cho banking system với justification bằng số liệu, và trả lời được assessment 5+3+2+1 không cần tài liệu.

**Prerequisites:** Bài 51–56 (Docker, K8s, CI/CD, Terraform, Secrets, Stream Processing); đã chạy MySQL ở mức `mysql -u root -p`; biết Python `threading` và Java JDBC cơ bản.

---

## PART 2 — Problem First

### Tình huống 1 — Flash sale oversell

Black Friday, e-commerce flash sale: **100 sản phẩm, 1.000 user bấm "Mua" trong 3 giây**. Mọi user đều đọc `stock = 100` trước khi update. Kết quả: 150 đơn được tạo, 100 sản phẩm thực tế — **oversell 50 đơn**, team ops phải gọi từng khách hàng để huỷ.

Đây là **lost update**: hai transaction đọc cùng giá trị, cả hai ghi lại, lần ghi cuối "nuốt" lần ghi trước.

### Tình huống 2 — Banking transfer không nhất quán

Transfer 1.000đ từ account A sang B. Transaction T1 đọc `A=5000, B=5000`, tính `A=4000`. Cùng lúc T2 transfer 2.000đ từ B sang C, đọc `B=5000`, tính `B=3000`. Cả hai ghi — tổng hệ thống sau hai ghi: `A=4000, B=3000, C=7000` = 14.000 thay vì 15.000. **1.000đ biến mất** — consistency bị phá dù từng query riêng đều "đúng".

### Tình huống 3 — Report query giết production

Report 5 phút chạy `SELECT ... JOIN ... GROUP BY` trên bảng 50 triệu dòng, giữ hàng loạt record lock. Mọi `UPDATE` đến các row đó bị block → connection pool cạn → API timeout → **toàn bộ hệ thống stall** dù CPU chỉ 30%.

### Ba câu hỏi mở bài

- Làm sao vừa đảm bảo **consistency** vừa giữ **throughput cao** khi có hàng nghìn concurrent transaction cùng sửa dữ liệu?
- Đọc (report) có nhất thiết phải chặn ghi (transfer) không? Nếu không, cái gì thay thế lock?
- Khi hai transaction khoá nhau (deadlock), ai chết — và hệ thống phát hiện nó bằng cách gì?

**Roadmap giải quyết:** MVCC + undo log (phần 5.1–5.2) → redo log/WAL (5.3) → lock hierarchy (5.4) → deadlock detection (5.5) → Hands-on Labs (phần 10).

**Demo vấn đề (2 session MySQL):** mở 2 terminal `mysql`, cùng thực hiện trên bảng `accounts`:

```sql
-- Cả 2 terminal chạy ĐAN XEN đúng theo thứ tự sau (app đọc balance,
-- tính trong code, rồi ghi GIÁ TRỊ TUYỆT ĐỐI — autocommit, không lock):
-- T1: SELECT balance FROM accounts WHERE id=1;        -- 5000
-- T2: SELECT balance FROM accounts WHERE id=1;        -- 5000 (T1 chưa ghi)
-- T1: UPDATE accounts SET balance = 4900 WHERE id=1;  -- ghi 5000-100
-- T2: UPDATE accounts SET balance = 4900 WHERE id=1;  -- cũng ghi 4900 từ giá trị ĐÃ ĐỌC CŨ
-- → balance = 4900 thay vì 4800: mất 100đ (lost update).
-- Lưu ý: UPDATE ... SET balance = balance - 100 sẽ KHÔNG mất — InnoDB luôn
-- tính trên giá trị MỚI NHẤT của row; lost update chỉ xảy ra khi app
-- đọc-trước rồi ghi-giá-trị-tuyệt-đối (như trên).
```

Chi tiết demo có code trong PART 3.

---

## PART 3 — Runnable Code First

### Code 1 — Setup + Lost update (không lock)

```sql
-- mysql_l67_setup.sql — chạy bằng: mysql -u root -p < mysql_l67_setup.sql
DROP DATABASE IF EXISTS l67_demo;
CREATE DATABASE l67_demo;
USE l67_demo;

CREATE TABLE accounts (
  id INT PRIMARY KEY,
  owner VARCHAR(50) NOT NULL,
  balance BIGINT NOT NULL
) ENGINE=InnoDB;

INSERT INTO accounts VALUES (1, 'Alice', 5000), (2, 'Bob', 5000), (3, 'Carol', 5000);

-- Mô phỏng lost update: 2 session đọc rồi GHI GIÁ TRỊ TUYỆT ĐỐI tính
-- từ giá trị đã đọc (đúng như app thật: đọc → trừ trong code → ghi lại).
-- Session A (terminal 1):
START TRANSACTION;
SELECT balance FROM accounts WHERE id = 1;                 -- thấy 5000
SET @new_balance = 5000 - 100;                            -- "app" đã đọc 5000, tính 4900 trong code
-- (chờ 2 giây — trong lúc đó Session B chạy)
UPDATE accounts SET balance = @new_balance WHERE id = 1;   -- ghi GIÁ TRỊ TUYỆT ĐỐI 4900, giữ X lock
-- Session B (terminal 2) — chạy trong lúc Session A CHƯA commit:
START TRANSACTION;
SELECT balance FROM accounts WHERE id = 1;                 -- vẫn thấy 5000 (consistent read, snapshot MVCC)
SET @new_balance = 5000 - 100;                            -- cũng tính 4900 từ giá trị CŨ đã đọc
UPDATE accounts SET balance = @new_balance WHERE id = 1;   -- chờ X của A; sau khi A COMMIT → ghi đè 4900
-- Session A: COMMIT;  Session B: COMMIT;
SELECT * FROM accounts WHERE id = 1;
-- KẾT QUẢ SAI: balance = 4900 — đáng ra 5000-100-100 = 4800. Mất 100đ (lost update).
-- (Lưu ý: UPDATE balance = balance - 100 sẽ KHÔNG mất — InnoDB trừ trên
-- giá trị mới nhất; lost update cần app đọc-trước-và-ghi-tuyệt-đối.)
```

**Expected output:**

```text
+----+-------+---------+
| id | owner | balance |
+----+-------+---------+
|  1 | Alice |    4900 |
+----+-------+---------+
```

### Code 2 — Serialize bằng `SELECT ... FOR UPDATE`

```sql
-- Session A:
START TRANSACTION;
SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;  -- khoá X trên row id=1
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
-- Session B (cùng lúc):
START TRANSACTION;
SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;
-- → Session B BLOCKED cho tới khi Session A COMMIT (xem: SHOW PROCESSLIST)
-- Session A: COMMIT;
-- Session B (bây giờ mới đọc được): thấy 4900, update → 4800, COMMIT;
SELECT * FROM accounts WHERE id = 1;
-- KẾT QUẢ ĐÚNG: balance = 4800
```

**Expected output (Session B đang chờ):**

```text
| Id | User | Host           | db     | Command | Time | State              | Info
| 12 | root | localhost:51234| l67_demo | Query |   3  | updating or deleting | UPDATE accounts ...
```

### Code 3 — Java JDBC: so sánh READ_COMMITTED vs REPEATABLE_READ

```java
// LostUpdateDemo.java — Java 17, mysql-connector-j 8.3.0
import java.sql.*;

public class LostUpdateDemo {
    static final String URL = "jdbc:mysql://localhost:3306/l67_demo?useSSL=false&allowPublicKeyRetrieval=true";
    static final String USER = "root", PASS = "";

    // 2 thread cùng read-modify-write row id=1, mỗi thread 1 connection riêng
    static long runRace(IsolationLevel level, int iterations) throws Exception {
        try (Connection setup = DriverManager.getConnection(URL, USER, PASS);
             Statement st = setup.createStatement()) {
            st.executeUpdate("UPDATE accounts SET balance = 5000 WHERE id = 1");
        }
        Thread t1 = new Thread(() -> worker(level, iterations));
        Thread t2 = new Thread(() -> worker(level, iterations));
        t1.start(); t2.start(); t1.join(); t2.join();
        try (Connection c = DriverManager.getConnection(URL, USER, PASS);
             Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("SELECT balance FROM accounts WHERE id = 1")) {
            rs.next();
            return rs.getLong(1);
        }
    }

    static void worker(IsolationLevel level, int iterations) {
        try (Connection c = DriverManager.getConnection(URL, USER, PASS)) {
            c.setAutoCommit(false);
            c.setTransactionIsolation(level.code);
            for (int i = 0; i < iterations; i++) {
                int bal;
                try (PreparedStatement ps = c.prepareStatement(
                        "SELECT balance FROM accounts WHERE id = 1 FOR UPDATE")) { // pessimistic lock
                    try (ResultSet rs = ps.executeQuery()) { rs.next(); bal = rs.getInt(1); }
                }
                try (PreparedStatement ps = c.prepareStatement(
                        "UPDATE accounts SET balance = ? WHERE id = 1")) {
                    ps.setInt(1, bal - 1); ps.executeUpdate();
                }
                c.commit();
            }
        } catch (SQLException e) { /* deadlock → bỏ qua vòng này */ }
    }

    public static void main(String[] args) throws Exception {
        for (IsolationLevel lv : IsolationLevel.values()) {
            long bal = runRace(lv, 200);
            System.out.printf("%-20s balance=%d (expected 4600)%s%n",
                lv, bal, bal == 4600 ? "  OK" : "  LOST UPDATE");
        }
    }

    enum IsolationLevel {
        READ_COMMITTED(Connection.TRANSACTION_READ_COMMITTED),
        REPEATABLE_READ(Connection.TRANSACTION_REPEATABLE_READ);
        final int code;
        IsolationLevel(int c) { code = c; }
    }
}
```

**Cách chạy:**

```bash
javac LostUpdateDemo.java
java -cp .:mysql-connector-j-8.3.0.jar LostUpdateDemo
```

**Expected output:**

```text
READ_COMMITTED      balance=4600  OK
REPEATABLE_READ     balance=4600  OK
```

**Giải thích:** cả 2 isolation level đều OK vì dùng `FOR UPDATE` (pessimistic) — điểm khác biệt giữa RC và RR thể hiện ở **gap lock / phantom** (PART 5.1, Lab 3), không phải ở lost update khi đã có row lock. Muốn so RC vs RR ở chế độ đọc thường (không lock), xem Lab 67.1 (PART 10).

### Code 4 — Python stress test: throughput + deadlock theo 4 isolation level

```python
# stress_isolation.py — Python 3.11, PyMySQL 1.1.x
# 20 thread × 50 transfer ngẫu nhiên giữa 3 accounts, đo throughput và deadlock theo isolation level.
import threading, time, random, statistics
import pymysql

ISOLATIONS = {
    "READ UNCOMMITTED": "READ UNCOMMITTED",
    "READ COMMITTED":   "READ COMMITTED",
    "REPEATABLE READ":  "REPEATABLE READ",
    "SERIALIZABLE":     "SERIALIZABLE",
}

def get_conn(iso):
    c = pymysql.connect(host="localhost", user="root", password="",
                        database="l67_demo", autocommit=False,
                        cursorclass=pymysql.cursors.DictCursor)
    with c.cursor() as cur:
        cur.execute(f"SET SESSION TRANSACTION ISOLATION LEVEL {iso}")
    return c

def worker(iso, n_ops, results):
    deadlocks = 0; ok = 0
    conn = get_conn(iso)
    try:
        for _ in range(n_ops):
            a, b = random.sample([1, 2, 3], 2)
            try:
                with conn.cursor() as cur:
                    # Đọc SUM: ở SERIALIZABLE InnoDB tự chuyển thành LOCK IN SHARE MODE
                    # → S lock giữ tới commit, conflict S/X với FOR UPDATE của tx khác
                    cur.execute("SELECT COALESCE(SUM(balance),0) FROM accounts")
                    cur.fetchone()
                with conn.cursor() as cur:
                    # Sắp xếp id tăng dần (best practice): point lock theo PK → không cycle
                    first, second = min(a, b), max(a, b)
                    cur.execute("SELECT balance FROM accounts WHERE id=%s FOR UPDATE", (first,))
                    cur.execute("SELECT balance FROM accounts WHERE id=%s FOR UPDATE", (second,))
                    cur.execute("UPDATE accounts SET balance=balance-100 WHERE id=%s", (first,))
                    cur.execute("UPDATE accounts SET balance=balance+100 WHERE id=%s", (second,))
                conn.commit(); ok += 1
            except pymysql.err.OperationalError as e:
                if e.args[0] == 1213:  # ER_LOCK_DEADLOCK
                    deadlocks += 1; conn.rollback()
                elif e.args[0] == 1205:  # lock wait timeout
                    conn.rollback()
                else:
                    raise
    finally:
        conn.close()
    results.append((ok, deadlocks))

def bench(iso, n_threads=20, ops_per=50):
    results = []
    threads = [threading.Thread(target=worker, args=(iso, ops_per, results))
               for _ in range(n_threads)]
    t0 = time.perf_counter()
    for t in threads: t.start()
    for t in threads: t.join()
    dt = time.perf_counter() - t0
    ok = sum(r[0] for r in results); dl = sum(r[1] for r in results)
    rps = ok / dt
    return {"iso": iso, "ok": ok, "deadlock": dl, "rps": round(rps, 1),
            "deadlock_rate": round(dl / max(ok + dl, 1) * 100, 2)}

if __name__ == "__main__":
    print(f"{'Isolation':<20} {'OK':>6} {'Deadlock':>9} {'RPS':>8} {'DL%':>6}")
    rows = []
    for name, iso in ISOLATIONS.items():
        row = bench(iso); rows.append(row)
        print(f"{row['iso']:<20} {row['ok']:>6} {row['deadlock']:>9} "
              f"{row['rps']:>8} {row['deadlock_rate']:>5}%")
```

**Cách chạy:**

```bash
pip install pymysql
python stress_isolation.py
```

**Expected output (máy 8 core, minh họa — số cụ thể phụ thuộc máy):**

```text
Isolation              OK  Deadlock      RPS    DL%
READ UNCOMMITTED    1000          0    401.7   0.0%
READ COMMITTED      1000          0    393.2   0.0%
REPEATABLE READ     1000          0    387.5   0.0%
SERIALIZABLE        994           6    158.3   0.6%
```

**Bảng so sánh tổng hợp (số minh họa — hãy chạy lại trên máy bạn để có số thực):**

| Isolation Level | lost_update_count | deadlock_count | throughput_rps |
|---|---|---|---|
| READ UNCOMMITTED | 0* | 0 | ~400 |
| READ COMMITTED | 0 | 0 | ~390 |
| REPEATABLE READ | 0 | 0 | ~385 |
| SERIALIZABLE | 0 | cao (~6) | ~160 |

\* `lost_update = 0` vì mọi transaction đều dùng `FOR UPDATE` (đã serialize write); isolation level ảnh hưởng đến **đọc** và **gap lock**, không phải đến write đã được row lock bảo vệ. Muốn thấy lost update, bỏ `FOR UPDATE` (Code 1). Trong workload này RU/RC/RR cho deadlock ≈ 0 vì code **sắp xếp thứ tự lock tăng dần** và chỉ lock theo PK (record lock, không gap) — đó là best practice; khác biệt RC vs RR về gap lock chỉ lộ ra ở range/insert (Lab 67.3). SERIALIZABLE deadlock > 0 và RPS thấp hơn rõ rệt: InnoDB biến `SUM` thành `LOCK IN SHARE MODE` — S lock giữ tới commit, gây conflict S/X (upgrade) với `FOR UPDATE` của transaction khác.

---

## PART 4 — First Principles

### ACID và concurrency: isolation đổi lấy performance

ACID yêu cầu **Isolation** — mỗi transaction như thể chạy độc lập. Nhưng "như thể độc lập" có nhiều mức độ (4 isolation level SQL-92). Mức càng chặt, dữ liệu càng nhất quán, nhưng transaction càng phải **chờ lock** lâu hơn → throughput giảm. Đây là trade-off cốt lõi: **không có isolation level nào miễn phí**.

### Locking vs MVCC — hai trường phái

- **Pessimistic (2PL — Two-Phase Locking):** "sợ conflict ngay từ đầu" — đọc thì khoá S, ghi thì khoá X, giữ lock tới commit. An toàn tuyệt đối nhưng blocked chờ nhau (như Code 2).
- **Optimistic (version-based — MVCC):** "không lock khi đọc, ghi version mới, kiểm tra conflict lúc commit/đọc". Đọc không bao giờ chờ ghi → nhưng phải giữ **nhiều version** (undo log) và có thể phải retry khi conflict.

InnoDB dùng **cả hai**: MVCC cho plain `SELECT` (non-locking read), pessimistic lock cho `SELECT ... FOR UPDATE` / `LOCK IN SHARE MODE`.

### InnoDB architecture — bộ nhớ liên quan concurrency

- **Buffer pool:** cache data page + index page; mọi đọc/ghi qua đây trước khi flush xuống disk.
- **Redo log buffer → redo log file:** ghi trước data page (WAL).
- **Undo tablespace:** lưu version cũ của row → phục vụ rollback + MVCC.
- **Change buffer:** hoãn merge secondary index page khi buffer pool bận.

### Transaction lifecycle

```text
BEGIN → ACTIVE (đọc/ghi, tạo undo/redo) → PREPARED (nếu XA) →
COMMITTED (redo log ghi commit record) → PURGE (undo cũ được dọn)
     ↘ ABORTED (rollback: undo log ghi ngược thay đổi)
```

### Write-Ahead Logging (WAL) — tại sao ghi redo trước data page

Nếu ghi data page trước mà crash giữa chừng, page trên disk bị **partial write** (một nửa cũ, một nửa mới) — hỏng không thể tự phục hồi. WAL nói: **ghi redo log (record thay đổi, nhỏ, sequential) trước**, rồi data page flush sau; khi crash, replay redo log từ checkpoint → khôi phục. Redo log là "bộ nhớ ngoài của buffer pool".

### MVCC core idea

Mỗi row mang **trx_id của transaction cuối cùng sửa nó** và **roll_ptr trỏ về undo log chứa version trước**. Khi transaction đọc, InnoDB tạo **read view** (snapshot: list transaction đang sống + ngưỡng visibility) và **traverse undo chain** tìm version đầu tiên mà read view coi là visible. Kết quả: reader thấy snapshot, không thấy thay đổi của transaction chưa commit, và **không cần lock**.

---

## PART 5 — Deep Technical Exploration

### 5.1 — MVCC Implementation

**Hidden columns** — mọi InnoDB table (kể cả khi bạn không định nghĩa) có thêm:

| Column | Size | Vai trò |
|---|---|---|
| `DB_TRX_ID` | 6 bytes | Transaction ID cuối cùng INSERT/UPDATE row này |
| `DB_ROLL_PTR` | 7 bytes | Pointer tới undo log record chứa version trước (rollback pointer) |
| `DB_ROW_ID` | 6 bytes | Row ID nội bộ — dùng làm PK khi bạn không có primary key (lý do nên luôn có PK!) |

**Undo log structure:** undo log segment → nhiều undo log record → mỗi record = 1 phiên bản cũ của row. `DB_ROLL_PTR` của version hiện tại trỏ tới undo record của version trước; version đó lại trỏ tiếp tới version trước nữa → **version chain** (xem Mermaid Diagram 2, PART 6).

**Read View** — object snapshot gồm 4 thành phần chính:

- `creator_trx_id`: trx_id của transaction đang tạo read view (tự đọc luôn thấy thay đổi của chính mình).
- `m_trx_ids`: danh sách các trx_id **đang active** (chưa commit) tại thời điểm tạo read view.
- `low_limit_id` (= `m_low_limit_id` — "high water mark" trong source MySQL): trx_id lớn nhất + 1 — mọi trx_id ≥ đây **chưa tồn tại** khi read view sinh ra → invisible.
- `up_limit_id` (= `m_up_limit_id` — "low water mark"): trx_id nhỏ nhất trong `m_trx_ids` — mọi trx_id < đây đã **commit trước** read view → visible.

**Visibility algorithm (pseudo-code):**

```text
function is_visible(row_trx_id, read_view):
    if row_trx_id == read_view.creator_trx_id:      return TRUE   # thấy thay đổi của mình
    if row_trx_id >= read_view.low_limit_id:        return FALSE  # sinh sau read view
    if row_trx_id <  read_view.up_limit_id:         return TRUE   # commit trước read view
    if row_trx_id in read_view.m_trx_ids:           return FALSE  # đang active lúc snapshot
    return TRUE                                      # không active → đã commit trước snapshot
```

**Walkthrough với timeline:**

```text
Time──►
T1(trx=100): UPDATE row X  → DB_TRX_ID=100, undo chứa version cũ (trx=90)
T2(trx=110): SELECT       → tạo read view: m_trx_ids=[100], up=100, low=120
             row hiện tại DB_TRX_ID=100 ∈ m_trx_ids → invisible
             traverse roll_ptr → undo version cũ (trx=90)
             90 < up_limit_id(100) → VISIBLE → T2 thấy giá trị trước T1
T1: COMMIT
T3(trx=120): SELECT       → read view mới: m_trx_ids=[], up=120, low=121
             row DB_TRX_ID=100 < 121, không active → VISIBLE → T3 thấy giá trị mới
```

**READ COMMITTED vs REPEATABLE_READ — khác biệt duy nhất nằm ở thời điểm tạo read view:**

| | READ COMMITTED (RC) | REPEATABLE READ (RR) |
|---|---|---|
| Read view tạo khi nào | **Mỗi statement** SELECT | **Statement SELECT đầu tiên** trong transaction |
| Non-repeatable read | Có (đọc 2 lần thấy khác nhau) | Không |
| Phantom (cùng statement range) | Có | Không (gap lock + consistent read) |
| Undo log đọc | Ít hơn, mau dọn | Giữ lâu hơn trong transaction dài |

### 5.2 — Undo Log Deep Dive

- **INSERT undo log:** chỉ cần khi rollback INSERT — khi commit, undo record này **có thể xoá ngay** (không ai cần đọc version "không tồn tại"). Ít tốn kém.
- **UPDATE/DELETE undo log:** cần cho cả rollback lẫn MVCC — phải giữ tới khi **không transaction nào còn read view cũ** trỏ tới nó.
- **Undo tablespace sizing:** `innodb_undo_tablespaces` (mặc định 2 trong MySQL 8), `innodb_undo_log_truncate=ON` để auto xoá segment không dùng → tránh undo tablespace phình vô hạn.
- **Undo purge thread:** InnoDB purge bỏ undo record khi **không còn read view nào** (low_limit_id của mọi read view sống > trx_id của undo). Purge chạy nền theo batch.
- **Long-running transaction problem:** một `SELECT` chạy 1 giờ giữ read view cũ → mọi undo version sau đó **không purge được** → undo tablespace phình (undo bloat), purge lag, disk full. Đây là failure scenario 8.4.

### 5.3 — Redo Log & WAL

```text
UPDATE → buffer pool (data page dirty) + redo log buffer
       → [flush redo log buffer → file redo (ib_logfile0/1 đến 8.0.29;
         từ 8.0.30: thư mục #innodb_redo) khi: commit / redo buffer đầy / mỗi 1s]
       → COMMIT thành công (fsync redo log)   ← điểm durability
       → [checkpoint: data page dirty được flush → disk; đánh dấu LSN đã bền]
       → buffer pool trống page cho request mới
```

- **LSN (Log Sequence Number):** số thứ tự đơn điệu tăng dần — mọi component (redo, dirty page, checkpoint) dùng LSN để biết "cái nào cũ hơn". Recovery = replay mọi redo có LSN > checkpoint.
- **Group commit:** nhiều transaction commit cùng lúc → một lần `fsync` chung cho cả nhóm → tăng throughput ghi. `innodb_flush_log_at_trx_commit=1` (mặc định, an toàn nhất), `=2` (buffer OS, nhanh hơn nhưng mất data khi crash OS), `=0` (mỗi giây, mất tối đa 1s).
- **Doublewrite buffer:** InnoDB ghi data page vào doublewrite buffer (trước khi về tablespace) rồi mới ghi chỗ thật — bảo vệ **partial page write** (crash giữa khi ghi page 16KB dở dang). Redo log không cứu được page đã hỏng cấu trúc; doublewrite thì có.

### 5.4 — Lock Types & Hierarchy

| Lock | Phạm vi | Chức năng |
|---|---|---|
| **Record Lock (S/X)** | 1 index record chính xác | Lock row theo PK/index |
| **Gap Lock (S/X)** | Khoảng *mở* giữa 2 records (vd: (5,10)) | Chặn INSERT vào gap → chống phantom |
| **Next-Key Lock** | Record + Gap trước nó (default RR) | Lock row + chống phantom cùng lúc |
| **Intention Shared (IS)** | Table level | "Có transaction đang lock record ở cấp dưới với S" |
| **Intention Exclusive (IX)** | Table level | "Có transaction đang lock record ở cấp dưới với X" |
| **Auto-Increment Lock** | Cột AI | Cấp phát giá trị unique cho INSERT |

**Multi-granularity (Intention Lock):** để `LOCK TABLES t READ` (table-S) không phải quét mọi record, InnoDB kiểm tra IS/IX ở table level trước. Table lock chỉ compatible với các transaction không giữ record lock tương ứng.

**Lock compatibility matrix:**

| | S | X | IS | IX |
|---|---|---|---|---|
| **S** | ✅ | ❌ | ✅ | ❌ |
| **X** | ❌ | ❌ | ❌ | ❌ |
| **IS** | ✅ | ❌ | ✅ | ✅ |
| **IX** | ❌ | ❌ | ✅ | ✅ |

**Auto-Increment Lock modes (`innodb_autoinc_lock_mode`):**

- `0` traditional: khoá bảng toàn bộ cho mọi INSERT có AI — an toàn nhưng chậm.
- `1` consecutive: khoá chỉ trong lúc *tính* giá trị batch; INSERT có `INSERT ... SELECT` vẫn giữ khoá dài — an toàn với statement-based replication (mặc định **trước** MySQL 8.0).
- `2` interleaved (**mặc định trong MySQL 8.0**): hoàn toàn không khoá bảng, ghi tăng nguyên tử — nhanh nhất, nhưng giá trị AI có thể không theo thứ tự (lệch giữa master/replica với statement-based replication → cần row-based replication — replication type mặc định từ 5.7).

**Khi nào dùng loại lock nào:** plain `SELECT` (RR) → Next-Key; range `SELECT ... FOR UPDATE` → Next-Key + Gap; `INSERT` → insert intention lock (kiểm tra gap có bị khoá không); `SELECT ... FOR UPDATE` trên PK → chỉ Record Lock.

### 5.5 — Deadlock Detection

**Wait-for graph:** nodes = transaction đang chờ; edge `T1 → T2` khi T1 chờ lock mà T2 đang giữ. **Cycle** = deadlock (T1→T2→T3→T1).

**Cycle detection:** InnoDB maintain đồ thị chờ lock; khi thêm edge mới, chạy **DFS tìm back-edge** (đường dẫn quay lại node đang thăm). O(V+E) với V = số transaction chờ lock — thường vài chục nên chi phí thấp; nhưng với 1.000+ transaction chờ, detection CPU tăng (đó là lý do có trade-off bật/tắt).

**Victor selection:** InnoDB chọn transaction **undo nhỏ nhất** (đã làm ít việc nhất, ít nhất khi rollback) làm nạn nhân; victim nhận lỗi:

```text
ERROR 1213 (40001): Deadlock found when trying to get lock; try restarting transaction
```

**`innodb_deadlock_detect = ON` vs `OFF`:**

| | ON (mặc định) | OFF |
|---|---|---|
| Phát hiện deadlock | Ngay khi có cycle | Không — chờ `innodb_lock_wait_timeout` (mặc định 50s) |
| CPU overhead | Tăng theo số transaction chờ | Thấp |
| Phù hợp | Hầu hết workload | Çok transaction chờ lock (vd >500) + application tự retry |

**Lock monitoring:**

```sql
-- Xem mọi lock đang giữ/chờ:
SELECT * FROM performance_schema.data_locks;
SELECT * FROM performance_schema.data_lock_waits;
-- Hoặc tổng quan:
SHOW ENGINE INNODB STATUS\G   -- phần TRANSACTIONS + LATEST DETECTED DEADLOCK
SET GLOBAL innodb_print_all_deadlocks = ON;  -- ghi mọi deadlock vào error log
```

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — MVCC visibility flowchart

```mermaid
flowchart TD
    S[SELECT đọc row X] --> RV{Tạo/Reuse read view?}
    RV -->|RC: mỗi statement| N[New read view]
    RV -->|RR: statement đầu| U[Reuse read view cũ]
    N --> C[Đọc row hiện tại: DB_TRX_ID]
    U --> C
    C --> V{is_visible trx_id?}
    V -->|VISIBLE| R[Trả giá trị hiện tại]
    V -->|INVISIBLE| T[Traverse DB_ROLL_PTR<br/>undo chain]
    T --> O[Version cũ: DB_TRX_ID']
    O --> V
    V -->|chain hết| NULL[Ra NULL / row không tồn tại]
```

**Giải thích:** reader không chờ writer — nó đi ngược undo chain cho tới khi tìm version compatible với read view. Writer có thể commit bất cứ lúc nào, reader vẫn thấy snapshot.

### Diagram 2 — Undo log chain (version chain)

```mermaid
flowchart LR
    subgraph Current [Buffer pool — version hiện tại]
      C["Row id=1, balance=5000<br/>DB_TRX_ID=105<br/>DB_ROLL_PTR →"]
    end
    subgraph Undo [Undo tablespace]
      U1["undo: balance=5100<br/>DB_TRX_ID=103<br/>DB_ROLL_PTR →"]
      U2["undo: balance=5200<br/>DB_TRX_ID=101<br/>DB_ROLL_PTR → NULL"]
    end
    C --> U1
    U1 --> U2
```

**Giải thích:** mỗi lần UPDATE, InnoDB ghi version *trước* vào undo và sửa row hiện tại (trx_id mới, roll_ptr trỏ về undo). Purge xoá U2, U1 khi không read view nào còn cần.

### Diagram 3 — Redo log WAL sequence

```mermaid
sequenceDiagram
    participant App as Application
    participant BP as Buffer Pool
    participant RB as Redo Log Buffer
    participant RF as Redo Log File (ib_logfile0/1 hoặc innodb_redo)
    participant CP as Checkpoint
    participant DK as Data Disk
    App->>BP: UPDATE page (dirty)
    BP->>RB: tạo redo record (LSN++)
    App->>RF: COMMIT → fsync redo log
    RF-->>App: commit OK (durable)
    Note over CP: định kỳ / redo đầy
    CP->>DK: flush dirty page (LSN page ≤ checkpoint)
    DK-->>CP: page bền trên disk
```

**Giải thích:** durability đến ở **bước fsync redo**, không phải lúc data page rời buffer pool. Crash sau commit → replay redo từ checkpoint; crash trước commit → transaction chưa có commit record trong redo → rollback bằng undo.

### Diagram 4 — Lock hierarchy tree

```mermaid
flowchart TB
    T[Table<br/>IS / IX / S / X] --> P[Page 16KB]
    P --> R1[Record: PK=100<br/>S / X]
    P --> R2[Record: PK=101<br/>S / X]
    P --> G["Gap: (100, 101)<br/>Gap S / Gap X"]
    R1 --> NK[Next-Key = Record 101 + Gap trước nó]
    G --> NK
    T -.kiểm tra trước.-> R1
```

**Giải thích:** intention lock ở table cho phép table-S/table-X hoà giải với record lock bên dưới mà không cần quét toàn bảng; Next-Key = Record + Gap trước, là unit mặc định của InnoDB ở RR.

### Diagram 5 — Deadlock wait-for graph

```mermaid
flowchart LR
    T1[T1] -->|chờ lock row 2| T2[T2]
    T2 -->|chờ lock row 3| T3[T3]
    T3 -->|chờ lock row 1| T1
    C{DFS phát hiện cycle?} -->|yes| V[Chọn victim:<br/>undo nhỏ nhất → rollback<br/>ERROR 1213]
    V --> R[Application retry]
```

**Giải thích:** cycle = deadlock. InnoDB rollback victim (ít work nhất), victim retry — đó là lý do application **phải** có retry logic (Lab 2).

### Diagram 6 — Isolation level vs locks acquired (phantom prevention)

```mermaid
flowchart TD
    Q[SELECT * FROM t WHERE id BETWEEN 3 AND 7] --> L{Isolation?}
    L -->|READ COMMITTED| RC[Record lock trên rows khớp<br/>Gap KHÔNG khoá → phantom possible]
    L -->|REPEATABLE READ| RR[Next-Key Lock:<br/>rows + mọi gap trong range<br/>INSERT vào range bị block]
    L -->|SERIALIZABLE| SV[Next-Key + mọi SELECT<br/>thành LOCK IN SHARE MODE<br/>+ insert intention check]
    RC --> P1[Phantom: T2 INSERT id=6 thành công]
    RR --> P2[Phantom bị chặn:<br/>T2 chờ tới khi T1 commit]
    SV --> P2
```

**Giải thích:** gap lock là thứ biến RR thành "repeatable" với cả phantom read (với locking read); plain consistent read ở RR dựa vào read view chứ không gap lock.

---

## PART 7 — Real-World Engineering

### Use case 1 — Flash sale: RR + FOR UPDATE vs optimistic version column

**Pessimistic:** `SELECT ... FOR UPDATE` theo PK sản phẩm → serialize mọi buyer trên cùng row. Đơn giản, đúng, nhưng 1.000 buyer → 999 chờ → throughput thấp.

**Optimistic:** thêm cột `version`; `UPDATE products SET stock=stock-1, version=version+1 WHERE id=? AND version=?` → affected rows = 0 nghĩa là conflict → retry. Phù hợp conflict thấp; flash sale conflict **rất cao** → retry storm. **Kết luận Staff:** flash sale nên dùng pessimistic + queue/raffle ở tầng application (giảm số transaction chạm DB), không nên optimistic pure.

### Use case 2 — Social feed read-heavy: READ COMMITTED

Feed 95% đọc, 5% ghi. RR giữ gap lock lâu hơn + undo sống lâu hơn → RC giảm lock overhead đáng kể. Phantom read ở đây vô hại (feed là eventual anyway). **RC + MVCC** = đọc gần như không khoá → p99 đọc thấp.

### Use case 3 — Financial ledger: SERIALIZABLE cho audit, MVCC cho reporting

Ledger ghi (transfer) cần **zero lost update** → `SERIALIZABLE` hoặc RR + `FOR UPDATE` + retry. Reporting đọc 10 phút trên ledger → dùng **MVCC snapshot** (consistent read, không lock) trên replica — đọc snapshot không bao giờ block ghi. Tách read workload sang replica = bài toán kinh điển: **write primary, read replica với MVCC**.

### Use case 4 — Inventory: gap lock range check chống oversell

`SELECT stock FROM inventory WHERE product_id=? FOR UPDATE` trên PK → record lock. Nếu check "stock > số lượng giỏ" bằng range query không có index → scan + gap lock khắp nơi → deadlock dễ. **Fix:** index trên `product_id`, giữ lock phạm vi nhỏ nhất, sắp xếp thứ tự lock giữa các transaction (như Code 4).

### Production monitoring

```sql
-- Lock hiện tại theo loại:
SELECT object_schema, object_name, lock_type, lock_mode, lock_status, owner_thread_id
FROM performance_schema.data_locks;
-- Ai chờ ai:
SELECT * FROM performance_schema.data_lock_waits;
```

**Config tuning:**

- `innodb_lock_wait_timeout` (mặc định 50s): giảm xuống 5–10s cho OLTP web → fail nhanh + retry thay vì treo connection.
- `innodb_deadlock_detect=ON` (mặc định): giữ cho tới khi chứng minh detection là bottleneck.
- `innodb_print_all_deadlocks=ON`: ghi deadlock vào error log cho postmortem.
- `innodb_undo_log_truncate=ON` + monitor undo tablespace size.

---

## PART 8 — Failure Scenarios

### Scenario 1 — Lost update

2 transaction đọc cùng row, cả 2 ghi, last write wins (PART 2 tình huống 1). **Fix:** `SELECT ... FOR UPDATE` (pessimistic) hoặc version column (optimistic); đúng thứ tự lock; retry.

### Scenario 2 — Phantom read

T1 `SELECT WHERE id BETWEEN 3 AND 7` thấy 2 rows; T2 `INSERT id=6` (nếu không có gap lock); T1 SELECT lại → thấy row mới, tổng tiền report thay đổi giữa chừng. **Fix:** RR (gap lock qua locking read) hoặc SERIALIZABLE; hoặc application tính theo snapshot transaction.

### Scenario 3 — Deadlock spiral

3 transaction chờ nhau vòng tròn; mỗi vòng detection + rollback + retry; nếu retry ngay lập tức và cùng pattern → **livelock-ish spiral**, throughput rớt 80%. **Fix:** retry với **exponential backoff + jitter**, sắp xếp thứ tự lock nhất quán (luôn khoá id tăng dần), giữ transaction ngắn.

### Scenario 4 — Undo bloat

`SELECT` dài 30 phút (report quên `LIMIT`, connection leak) giữ read view cũ → mọi UPDATE/DELETE sau đó không purge được → undo tablespace 100GB → disk full → DB dừng ghi. **Fix:** kill transaction dài (`SELECT * FROM information_schema.innodb_trx ORDER BY trx_started`), `innodb_undo_log_truncate=ON`, monitor undo size, giới hạn thời gian report.

### Scenario 5 — Lock escalation kiểu full scan

`SELECT ... FOR UPDATE WHERE email='x@y.z'` trên cột **không index** → InnoDB scan toàn bảng + khoá mọi record/gap → effectively table lock → mọi write khác block → hệ thống stall. **Fix:** index cho mọi cột khoá; `EXPLAIN` trước khi chạy locking read; chỉ lock đúng rows cần.

### Scenario 6 — Gap lock deadlock

T1 `SELECT ... WHERE id=5 FOR UPDATE` (gap (4,6) bị khoá X), T2 `INSERT id=5` (cần insert intention lock vào gap) — và scenario đảo chiều: cả hai transaction cùng `INSERT` vào cùng gap trống với cùng điều kiện unique check → cả hai giữ gap lock, đều chờ nhau → deadlock. **Fix:** thứ tự lock nhất quán, tránh range check trùng nhau, retry.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — Isolation level toàn diện

| Isolation Level | Lock Type | Throughput | Phantom Read | Deadlock Risk | Use Case |
|---|---|---|---|---|---|
| READ UNCOMMITTED | None | Highest | Có | None* | Analytics thô, staging |
| READ COMMITTED | Record only | High | Có | Thấp | Web apps, social feeds |
| REPEATABLE READ | Next-Key (default) | Medium | Không** | Trung bình | Default MySQL, hầu hết apps |
| SERIALIZABLE | Next-Key + insert intention + SELECT→S | Low | Không | Cao | Financial, audit, ledger |

\* Không lock → không deadlock, nhưng đọc được dirty data (kém nhất về consistency).
\*\* Consistent read dựa read view; locking read cần gap lock để chặn phantom.

### Bảng 2 — MVCC vs pessimistic locking

| Tiêu chí | MVCC (non-locking read) | Pessimistic (FOR UPDATE / 2PL) |
|---|---|---|
| Đọc có chờ ghi? | Không | Có |
| Ghi có chờ đọc? | Không (đọc snapshot) | Đọc thường không chờ (MVCC) nhưng write-write chờ nhau |
| Conflict xử lý | Retry / version check | Chờ lock |
| Chi phí ẩn | Undo log + purge (bộ nhớ, IO) | Waiting time, deadlock risk |
| Phantom (RC) | Có | Chặn được bằng range lock |
| Phù hợp | Read-heavy, conflict thấp | Write-heavy, conflict cao, cần đúng tuyệt đối |

### Bảng 3 — Ba trade-off cốt lõi

1. **MVCC read performance vs write amplification:** đọc không lock rất nhanh, nhưng mỗi UPDATE tạo undo record + purge phải dọn → write tốn hơn; transaction dài làm undo phình (Scenario 4).
2. **Gap lock safety vs deadlock frequency:** gap lock chặn phantom nhưng khoá phạm vi lớn hơn → hai transaction cùng range dễ deadlock nhau (Scenario 6). RC giảm gap lock → ít deadlock hơn, chấp nhận phantom.
3. **Deadlock detection CPU vs lock wait timeout latency:** detection ON phát hiện ngay, retry nhanh nhưng tốn CPU khi nhiều transaction chờ; OFF không tốn CPU nhưng deadlock treo tới 50s (mặc định) → p99 latency spike.

### Decision tree — optimistic hay pessimistic?

```text
Conflict rate thấp (<10% retry OK) và transaction ngắn?
  ├─ Có → Optimistic (version column) — không lock overhead
  └─ Không → Pessimistic (SELECT FOR UPDATE)
       └─ Luôn kèm: retry + backoff, thứ tự lock nhất quán, transaction ngắn
Range check / chống phantom là bắt buộc?
  ├─ Có → RR hoặc SERIALIZABLE (gap lock)
  └─ Không (eventual OK) → RC
```

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 67.1 — MVCC Visibility Experiment (30–40 phút)

**Setup:**

```sql
USE l67_demo;
CREATE TABLE orders (id INT PRIMARY KEY, status VARCHAR(20), version INT DEFAULT 0);
INSERT INTO orders VALUES (1,'NEW',0),(2,'PAID',0),(3,'SHIPPED',0),(4,'NEW',0),(5,'NEW',0);
```

**Task (2 terminal MySQL):**

1. Session A: `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ; START TRANSACTION; SELECT * FROM orders WHERE id=1;`
2. Session B: `UPDATE orders SET status='PAID', version=version+1 WHERE id=1; COMMIT;`
3. Session A: `SELECT * FROM orders WHERE id=1;` — vẫn thấy `NEW` (snapshot); `SELECT * FROM orders WHERE id=1 FOR UPDATE;` — thấy `PAID` (locking read bỏ qua read view); `COMMIT;` rồi SELECT lại → `PAID`.
4. Lặp lại toàn bộ với `SET TRANSACTION ISOLATION LEVEL READ COMMITTED;` ở Session A — sau khi B commit, SELECT thường đã thấy `PAID`.

**Acceptance criteria:**

1. Ở RR: SELECT thường (consistent read) sau khi B commit vẫn trả `NEW`; sau `COMMIT` của A thì thấy `PAID`.
2. Ở RR: `SELECT ... FOR UPDATE` (locking read) thấy `PAID` ngay cả khi A chưa commit.
3. Ở RC: SELECT thường thấy `PAID` ngay sau khi B commit (non-repeatable read xảy ra đúng như dự đoán).
4. Học viên viết được 1 đoạn giải thích truy nguyên visibility algorithm (PART 5.1) cho từng kết quả trên.

### Lab 67.2 — Deadlock Detection & Resolution (30–40 phút)

**Setup:**

```sql
CREATE TABLE inventory (product_id INT PRIMARY KEY, stock INT NOT NULL);
INSERT INTO inventory VALUES (1, 100), (2, 100), (3, 100);
SET GLOBAL innodb_print_all_deadlocks = ON;
```

**Task:**

1. Session A: `START TRANSACTION; UPDATE inventory SET stock=stock-1 WHERE product_id=1;` — giữ X trên product_id=1.
2. Session B (ngay sau): `START TRANSACTION; UPDATE inventory SET stock=stock-1 WHERE product_id=2;` — giữ X trên product_id=2 (thành công vì A chưa khoá 2).
3. Session A: `UPDATE inventory SET stock=stock-1 WHERE product_id=2;` — **block** (chờ X của B).
4. Session B: `UPDATE inventory SET stock=stock-1 WHERE product_id=1;` — tạo vòng chờ A→B→A; InnoDB phát hiện deadlock, rollback 1 session với `ERROR 1213: Deadlock found when trying to get lock`.
5. Kiểm tra: `SHOW ENGINE INNODB STATUS\G` → mục `LATEST DETECTED DEADLOCK`; `SELECT * FROM performance_schema.data_lock_waits;`
6. Viết retry trong Java (bài 12.3.1) chạy lại script transfer đảo thứ tự → chứng minh retry thành công.

**Acceptance criteria:**

1. Ít nhất 1 session nhận `ERROR 1213` (Deadlock found when trying to get lock).
2. `SHOW ENGINE INNODB STATUS` hiển thị deadlock, nêu rõ 2 transaction và victim được chọn.
3. Error log (với `innodb_print_all_deadlocks=ON`) chứa bản ghi deadlock.
4. Java retry logic (exponential backoff 100ms, max 3 retries) chạy script gây deadlock thành công ≥ 1 lần sau khi retry — in ra log retry rõ ràng.

### Lab 67.3 — Gap Lock & Phantom Read Prevention (30–40 phút)

**Setup:**

```sql
CREATE TABLE events (id INT PRIMARY KEY, event_date DATE);
INSERT INTO events VALUES (1,'2026-01-01'),(5,'2026-01-05'),(10,'2026-01-10');
```

**Task:**

1. Session A: `START TRANSACTION; SELECT * FROM events WHERE id BETWEEN 3 AND 7;` — consistent read: thấy 1, 5, 10; **read view được tạo tại đây**.
2. Session A: `SELECT * FROM events WHERE id BETWEEN 3 AND 7 FOR UPDATE;` (RR) — khoá Next-Key trên range 3–7.
3. Session B: `INSERT INTO events VALUES (6,'2026-01-06');` — **bị block** (cần insert intention lock vào gap đang bị khoá).
4. Đo thời gian chờ B (vd `SELECT NOW(6)` trước/sau, hoặc để B timeout với `innodb_lock_wait_timeout=5`).
5. Session A re-read consistent `SELECT * FROM events WHERE id BETWEEN 3 AND 7;` — vẫn thấy 1, 5, 10 (B chưa commit vì đang chờ lock).
6. Session A: `COMMIT;` → B insert thành công; Session A (transaction mới) SELECT lại → thấy 1, 5, 6, 10.

**Acceptance criteria:**

1. T2 wait time > 0 (bị block thực sự, không phải chạy ngay).
2. Sau T1 COMMIT, T2 insert succeed; transaction mới của T1 thấy id=6.
3. Trong transaction T1 (chưa commit), mọi consistent read chỉ thấy 3 rows cũ (1, 5, 10) — không có id=6; giải thích được vì sao (read view của T1 + B chưa commit do đang bị gap lock chặn).
4. Lặp lại ở READ COMMITTED: T2 insert **không** bị block, và T1 re-read **thấy** id=6 (RC tạo read view mỗi statement) — đối chiếu với RR: RR có cả gap lock (chặn ghi) lẫn read view (chặn đọc); RC không có gap lock. Ghi khác biệt này vào notebook.

---

## PART 11 — Staff & Principal Engineer Perspective

### Case study: "Flash Sale Disaster at E-Commerce Platform"

**Context.** Đêm flash sale 10.000 units, 50.000 user online. Platform chạy MySQL 8.0 mặc định REPEATABLE READ; mỗi lần mua là 1 transaction: `SELECT stock ... FOR UPDATE` → kiểm tra → `UPDATE stock` → `INSERT orders`. Trong 30 giây đầu của sale, monitoring báo **200 deadlock/giây**, p99 latency checkout nhảy từ 180ms lên **15 giây**, và connection pool (500 connections) cạn kiệt — toàn bộ site, không chỉ flash sale, bắt đầu timeout.

**Investigation.** Team mở `SHOW ENGINE INNODB STATUS`, thấy `LATEST DETECTED DEADLOCK` lặp liên tục: các transaction khoá range theo `WHERE product_id BETWEEN ... FOR UPDATE` (có batch check tồn kho) và giữ gap lock trên cùng một dải PK. Wait-for graph cho thấy vòng: T1 giữ gap (1000,1050) chờ insert intention của T2, T2 giữ gap (1050,1100) chờ T1. Lock contention heatmap từ `performance_schema.data_locks` xác nhận: 80% lock là **gap lock** trên 3 range PK hot, không phải record lock trên row thật — nhiều transaction khoá nhau trên *khoảng trống* chưa có row nào.

Điểm then chốt của điều tra: nguyên nhân không phải "row bị hot" mà là **range query + gap lock tạo ra lock conflict trên những gì chưa tồn tại**. Mười nghìn units, nhưng khoá lại quanh các range chưa có đơn nào ghi vào.

**Solution.** Đội quyết định thay đổi ba thứ cùng lúc, theo thứ tự có kiểm chứng từng bước:

1. **Đổi sang READ COMMITTED** cho service checkout — gap lock biến mất khỏi locking read trên range; phantom read được chấp nhận vì business chỉ cần "đừng oversell", không cần snapshot report trong cùng transaction.
2. **Thay pessimistic range-check bằng optimistic version column** trên row thật: `UPDATE inventory SET stock = stock - ?, version = version + 1 WHERE product_id = ? AND version = ? AND stock >= ?` — affected rows = 0 → client retry. Không còn range lock, lock chỉ nằm trên đúng 1 row đang bán.
3. **Batch UPDATE với LIMIT + sắp xếp khoá nhất quán** cho các job đồng bộ tồn kho, cộng **retry exponential backoff** ở tầng application (mỗi client mua retry tối đa 3 lần, backoff 100ms × 2^n + jitter).

**Result.** Sau 2 tuần canary và 1 đêm sale thử (1.000 units): deadlock giảm **99%** (200/giây → dưới 2/giây), throughput checkout tăng **8×** (đo bằng completed orders/giây), p99 latency từ 15s về 340ms, và — con số quan trọng nhất với business — **oversell = 0** qua 3 đêm sale liên tiếp.

**Lesson.** Isolation level choice là **business decision**, không phải technical default. "REPEATABLE READ là mặc định của MySQL" không có nghĩa nó đúng cho flash sale — đúng là nó chống phantom, nhưng cái giá là gap lock deadlock dưới concurrency cực cao. Khi trade-off giữa "snapshot nhất quán của report" và "50.000 người không được chờ 15 giây", Staff engineer phải đưa ra lựa chọn rõ ràng với product: accepts phantom trong transaction mua (vì oversell được chặn bằng version check ở row level) để đổi lấy throughput. Nguyên tắc chung rút ra: **chọn isolation level theo business invariant cần bảo vệ, không theo mặc định của engine** — và mọi thay đổi isolation phải đi kèm metric (deadlock rate, p99, oversell count) chứng minh nó hoạt động trước khi sale thật.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 12.1 — Multiple Choice (5 câu)

**Q1:** Trong MVCC, transaction A (trx_id=100) đọc row có `DB_TRX_ID=200`; read view của A có `up_limit_id=200`, `m_trx_ids=[200]`, `low_limit_id=300`. Row version nào visible với A?
- (a) Version hiện tại (DB_TRX_ID=200)
- (b) Version trước đó trong undo chain
- (c) Không version nào
- (d) Chỉ version có DB_TRX_ID > 300

**Q2:** Lock nào KHÔNG tồn tại trong InnoDB?
- (a) Record Lock
- (b) Gap Lock
- (c) Table Lock
- (d) Page Lock
- (e) Next-Key Lock

**Q3:** Redo log ghi trước data page (WAL) để giải quyết vấn đề gì?
- (a) Deadlock
- (b) Lost update
- (c) Partial page write
- (d) Phantom read

**Q4:** Với `innodb_deadlock_detect=OFF` và `innodb_lock_wait_timeout=50`, khi có deadlock xảy ra thì điều gì xảy ra?
- (a) InnoDB tự động rollback victim ngay lập tức
- (b) Một trong hai transaction chờ tới 50 giây rồi nhận lỗi lock wait timeout
- (c) Cả hai transaction chết cùng lúc
- (d) Deadlock được ghi vào undo log và replay sau

**Q5:** Isolation level nào sử dụng gap lock để prevent phantom read (trong locking read)?
- (a) READ UNCOMMITTED
- (b) READ COMMITTED
- (c) REPEATABLE READ
- (d) Cả (b) và (c)

### 12.2 — Short Answer (3 câu)

**Q6:** Giải thích tại sao long-running SELECT gây undo bloat. Làm sao fix?

**Q7:** So sánh Next-Key Lock và Gap Lock. Khi nào InnoDB dùng cái nào?

**Q8:** Tại sao `SELECT ... FOR UPDATE` trên cột không có index có thể gây "table lock" và block mọi write?

### 12.3 — Coding (2 bài)

**Bài 9:** Viết Java code retry logic cho deadlock: bắt `SQLTransactionRollbackException` / error 1213, exponential backoff 100ms, max 3 retries.

**Bài 10:** Viết Python script simulate 50 concurrent transfer, đo deadlock rate ở READ COMMITTED vs REPEATABLE READ (dựa trên Code 4 PART 3, sửa số thread = 50, in bảng so sánh).

### 12.4 — Design (1 bài)

**Bài 11:** Thiết kế concurrency control cho banking system: 1M accounts, 10K TPS transfers, zero lost update, p99 < 50ms. Chọn isolation level, locking strategy, monitoring metrics — và giải thích vì sao lựa chọn đó đạt được cả 3 ràng buộc (đúng tuyệt đối, đủ nhanh, đo được).

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** MVCC read view — 4 fields chính và visibility rule?
- **A:** `creator_trx_id` (thấy thay đổi của mình), `m_trx_ids` (active set — không thấy), `low_limit_id` (≥ đây là sinh sau → invisible), `up_limit_id` (< đây là commit trước → visible); không match → traverse undo chain.

**Flashcard 2:**
- **Q:** Undo log vs Redo log — purpose, location, lifecycle?
- **A:** Undo: rollback + MVCC version chain, nằm undo tablespace, sống tới khi purge (không read view nào cần); Redo: crash recovery/WAL, nằm ib_logfile*, ghi trước khi data page flush, replay từ checkpoint.

**Flashcard 3:**
- **Q:** Gap Lock vs Next-Key Lock — definition, khi nào dùng?
- **A:** Gap Lock = khoá khoảng mở giữa 2 records (chặn INSERT); Next-Key = Record + Gap trước nó — default locking read ở RR; RC chỉ dùng Record Lock.

**Flashcard 4:**
- **Q:** Deadlock detection algorithm — wait-for graph, victim selection?
- **A:** Graph nodes = transaction chờ lock, edge = waits-for; DFS tìm cycle (back-edge); victim = transaction undo nhỏ nhất (ít work nhất) → ERROR 1213, application retry.

**Flashcard 5:**
- **Q:** Isolation level → lock type mapping?
- **A:** RU: none; RC: Record only; RR: Next-Key (+ gap); SERIALIZABLE: Next-Key + insert intention + mọi SELECT thành LOCK IN SHARE MODE.

**Flashcard 6:**
- **Q:** Hidden columns — DB_TRX_ID, DB_ROLL_PTR, DB_ROW_ID?
- **A:** 6 bytes trx_id cuối sửa row; 7 bytes trỏ undo version trước; 6 bytes row id nội bộ (dùng làm PK nếu bạn không có PK).

**Flashcard 7:**
- **Q:** WAL protocol — redo log buffer → file → checkpoint?
- **A:** UPDATE → dirty page + redo buffer; COMMIT → fsync redo file (điểm durable); checkpoint định kỳ flush dirty page về disk; crash → replay redo từ checkpoint.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 ý chính

1. **MVCC cho phép read không block write, write không block read (trừ conflict)** — đọc đi undo chain theo read view; RC tạo read view mỗi statement, RR tạo một lần ở SELECT đầu.

2. **Undo log phục vụ rollback và MVCC; redo log phục vụ crash recovery (WAL)** — undo sống tới khi purge, redo phải fsync trước commit; hai log khác nhau hoàn toàn về purpose lẫn lifecycle.

3. **Lock hierarchy: Intention → Table → Page → Record → Gap → Next-Key** — intention lock hoà giải multi-granularity; Next-Key = Record + Gap, mặc định ở RR; RC chỉ Record Lock.

4. **Isolation level choice = business decision (consistency vs throughput)** — không theo mặc định; RC cho read-heavy/social, RR cho hầu hết apps, SERIALIZABLE cho ledger/audit, và luôn đo bằng metric.

5. **Deadlock là inevitable ở high concurrency — cần retry logic + monitoring** — wait-for graph + victim selection (undo nhỏ nhất); bật `innodb_print_all_deadlocks`, monitor `data_locks`/`data_lock_waits`, backoff+jitter khi retry.

### Production checklist

- [ ] Monitor `performance_schema.data_locks` và `data_lock_waits` (query mẫu PART 7)
- [ ] Tune `innodb_lock_wait_timeout` cho OLTP (5–10s thay vì 50s)
- [ ] `innodb_deadlock_detect=ON` (hoặc OFF + app retry khi chứng minh bottleneck)
- [ ] `innodb_print_all_deadlocks=ON`, `innodb_undo_log_truncate=ON`
- [ ] Mọi locking read đều có index; `EXPLAIN` trước khi `FOR UPDATE`
- [ ] Retry logic exponential backoff + jitter ở mọi transaction write
- [ ] Giữ transaction ngắn; kill transaction dài theo lịch (`innodb_trx`)
- [ ] Isolation level per service được quyết định có metric chứng minh (deadlock rate, p99, business invariant)

### Completion criteria (đạt bài)

- [ ] Giải thích được visibility algorithm với timeline cụ thể, không cần tài liệu.
- [ ] Phân biệt được undo vs redo bằng purpose/location/lifecycle (Flashcard 2).
- [ ] Chạy được 3 lab: MVCC visibility (RR vs RC), deadlock (ERROR 1213 + SHOW ENGINE), gap lock (T2 bị block >0s).
- [ ] Chạy được Python stress test, đọc được bảng throughput/deadlock theo 4 isolation level.
- [ ] Viết được Java retry deadlock (exponential backoff 100ms, max 3).
- [ ] Thiết kế được banking concurrency (10K TPS, zero lost update, p99 < 50ms) với isolation + locking + monitoring metrics.
- [ ] Trả lời được assessment 5+3+2+1 (tự chấm, không đáp án).

---

**Hết Lesson 67 — InnoDB Concurrency.**
