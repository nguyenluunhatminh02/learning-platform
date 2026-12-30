# Lesson 64 — PostgreSQL Concurrency: MVCC Deep Dive, XID Wraparound, Snapshot Isolation, Lock Manager

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_63 (PostgreSQL Storage & Data Layout) | Bài sau: lesson_65 (PostgreSQL WAL & Recovery)**

> *"Reader không block writer, writer không block reader — và rồi một ngày database từ chối mọi lệnh vì XID đã chạm mốc 2 tỷ."*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Giải thích cơ chế **MVCC (Multi-Version Concurrency Control)** trong PostgreSQL: tại sao reader không block writer và writer không block reader.
2. Truy vết **lifecycle của một Transaction ID (XID)**: từ lúc `BEGIN`, qua snapshot, đến `COMMIT`/`ABORT`, và ý nghĩa của `xmin`/`xmax` trên mỗi tuple.
3. Phân tích **XID wraparound**: tại sao 2 tỷ transaction có thể "xóa sạch" dữ liệu, cơ chế `VACUUM FREEZE` ngăn chặn điều đó như thế nào.
4. So sánh **4 isolation level** (Read Uncommitted, Read Committed, Repeatable Read, Serializable) qua lens của snapshot: mỗi level lấy snapshot tại thời điểm nào, thấy gì, không thấy gì.
5. Tháo lắp **Lock Manager**: heavyweight lock (table/row), lightweight lock (lwlock), advisory lock; deadlock detection qua wait-for graph.
6. Đọc và diễn giải `pg_stat_activity`, `pg_locks`, `pg_stat_database` để chẩn đoán contention thực tế.
7. Thiết kế **application-level concurrency control**: optimistic (version column) vs pessimistic (`SELECT FOR UPDATE`) và khi nào dùng cái nào.
8. Ở mức Staff: đánh giá trade-off giữa throughput, latency tail, và correctness khi chọn isolation level cho hệ thống 10k+ QPS.

**Completion criteria:** học viên giải thích được snapshot visibility rule bằng chính pageinspect output của mình, tính được khoảng cách XID tới wraparound, tạo được một deadlock và đọc được wait-for graph từ `pg_locks`, và chọn được isolation level + concurrency strategy cho một bài toán banking với justification bằng số liệu.

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: Bank core 8.000 TPS ngày lương

Một hệ thống banking core chạy **PostgreSQL 16**, peak **8.000 TPS** vào ngày lương. Đội dev report 3 triệu chứng:

**Symptom 1 — "Ghost balance":** Hai transaction chuyển tiền cùng lúc từ account A. Transaction T1 đọc `balance = 1000`, T2 đọc `balance = 1000`. Cả hai trừ 600 và commit. Kết quả: `balance = -200`. Không có constraint nào catch được vì mỗi transaction thấy state hợp lệ tại thời điểm đọc. Đây là **lost update** — Read Committed (mặc định) không ngăn được nó.

**Symptom 2 — "Frozen database":** Sau 3 tháng vận hành, database bắt đầu throw:

```
ERROR: database is not accepting commands to avoid wraparound data loss in database "bank_core"
HINT: To avoid this error, increase the configuration parameter "max_wal_size".
```

Mọi query đều fail. Ops phải downtime 4 tiếng để `VACUUM FREEZE` thủ công. 2 tỷ XID — giới hạn cứng của XID 32-bit — đã bị tiêu thụ trong 3 tháng.

**Symptom 3 — "Mystery deadlock":** Mỗi ngày khoảng 15:00, log xuất hiện `ERROR: deadlock detected`. Process A giữ row lock trên `order_id=42`, chờ row lock trên `inventory_id=7`. Process B giữ `inventory_id=7`, chờ `order_id=42`. Application retry 3 lần rồi fail, user thấy "Order failed".

### Ba câu hỏi mở bài

- **Q1:** Tại sao isolation level mặc định (Read Committed) không ngăn được Symptom 1, và isolation level nào sẽ ngăn được — với giá bao nhiêu (throughput, retry rate)?
- **Q2:** XID trong PostgreSQL là 32-bit, giới hạn cứng là ~2 tỷ. Tại sao database 3 tháng đã chạm wraparound? Cấu hình autovacuum đang sai chỗ nào?
- **Q3:** Deadlock là hệ quả của việc acquire lock theo thứ tự không nhất quán. Làm sao phát hiện sớm từ `pg_locks` trước khi nó thành user-visible error?

**Roadmap giải quyết:** MVCC + tuple header (phần 4) → Snapshot visibility (4.3) → Isolation levels (4.4) → XID wraparound (4.5) → Lock Manager (4.6) → SSI, HOT, Multixact (phần 5) → Labs (phần 10) → Case study Staff (phần 11).

**Nối bài trước (lesson 63 — Storage & Data Layout):** bài trước giải thích data page, TOAST, index layout. Bài này nhìn **cùng những page đó** qua lăng kính concurrency: mỗi page chứa nhiều version của cùng một row, và visibility là phép toán trên tuple header. Storage cho biết dữ liệu *đứng ở đâu*; MVCC cho biết dữ liệu *ai được thấy*.

---

## PART 3 — Runnable Code First (Code chạy được trước lý thuyết)

Toàn bộ code chạy trên **PostgreSQL 16 (Docker) + Python 3.11 (psycopg3) + Java 17 (JDBC)**. Mỗi block đều self-contained.

### 3.1 Setup: Docker PostgreSQL 16 + bảng accounts cho banking scenario

```sql
-- docker run -d --name pg16-concurrency -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
-- docker exec -it pg16-concurrency psql -U postgres

CREATE TABLE accounts (
    id BIGINT PRIMARY KEY,
    owner TEXT NOT NULL,
    balance NUMERIC(15,2) NOT NULL CHECK (balance >= 0),
    version INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO accounts VALUES (1, 'Alice', 1000.00, 1, now()), (2, 'Bob', 1000.00, 1, now());

-- Bảng để quan sát tuple header (xmin, xmax)
CREATE TABLE observable (id INT PRIMARY KEY, val TEXT);
INSERT INTO observable VALUES (1, 'v1');
```

**Cách chạy:** paste vào psql. **Expected output:**

```
CREATE TABLE
INSERT 0 2
CREATE TABLE
INSERT 0 1
```

### 3.2 Demo 1: MVCC reader không block writer — psycopg3 với 2 connection song song

```python
# demo1_mvcc_reader.py  — pip install psycopg[binary]
import psycopg, threading, time

CSN = 'postgresql://postgres:postgres@localhost:5432/postgres'

def reader(conn_str, barrier, results):
    with psycopg.connect(conn_str) as conn:
        conn.execute('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        row = conn.execute('SELECT val, xmin, xmax FROM observable WHERE id = 1').fetchone()
        results['before'] = row
        barrier.wait()            # đợi writer update
        time.sleep(0.2)
        row2 = conn.execute('SELECT val, xmin, xmax FROM observable WHERE id = 1').fetchone()
        results['after'] = row2   # vẫn thấy v1 vì snapshot cố định
        conn.execute('COMMIT')

def writer(conn_str, barrier):
    barrier.wait()                # đợi reader bắt đầu
    with psycopg.connect(conn_str) as conn:
        conn.execute("UPDATE observable SET val = 'v2' WHERE id = 1")
        conn.execute('COMMIT')

barrier = threading.Barrier(2)
results = {}
t1 = threading.Thread(target=reader, args=(CSN, barrier, results))
t2 = threading.Thread(target=writer, args=(CSN, barrier))
t1.start(); t2.start(); t1.join(); t2.join()
print('before:', results['before'])
print('after :', results['after'])
```

**Cách chạy:** `python demo1_mvcc_reader.py` (server đã chạy, `observable` có `val='v1'`).

**Expected output (minh họa):**

```
before: (v1, 748, 0)
after : (v1, 748, 0)
```

**Giải thích:**
- Reader thấy `v1` cả 2 lần vì snapshot REPEATABLE READ cố định từ statement đầu.
- Writer commit thành công, không bị block — reader không giữ exclusive lock nào.
- `xmin = 748` (XID của INSERT ban đầu), `xmax = 0` trong mắt reader: tuple mới (v2, `xmin = 749`) không visible với snapshot 748.

### 3.3 Demo 2: Lost update — Read Committed vs Repeatable Read vs SELECT FOR UPDATE

```python
# demo2_lost_update.py
import psycopg, threading, time

CSN = 'postgresql://postgres:postgres@localhost:5432/postgres'

def reset():
    with psycopg.connect(CSN, autocommit=True) as conn:
        # DEMO tạm bỏ CHECK để quan sát anomaly thuần (ghost balance).
        # Production BẮT BUỘC giữ CHECK (balance >= 0) như lớp phòng vệ cuối.
        conn.execute("ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_balance_check")
        conn.execute("UPDATE accounts SET balance = 1000.00, version = 1 WHERE id IN (1,2)")

def transfer_rc(conn_str, from_id, to_id, amount, results, label):
    '''Read Committed: mỗi statement thấy snapshot mới => lost update / double spend'''
    try:
        with psycopg.connect(conn_str) as conn:
            conn.autocommit = False
            bal = conn.execute('SELECT balance FROM accounts WHERE id = %s', (from_id,)).fetchone()[0]
            time.sleep(0.1)  # tạo window cho race
            conn.execute('UPDATE accounts SET balance = balance - %s WHERE id = %s', (amount, from_id))
            conn.execute('UPDATE accounts SET balance = balance + %s WHERE id = %s', (amount, to_id))
            conn.commit()
            results[label] = 'committed'
    except Exception as e:
        results[label] = f'failed: {type(e).__name__}'

def transfer_rr(conn_str, from_id, to_id, amount, results, label):
    '''Repeatable Read: snapshot cố định => serialization_failure.
    Lưu ý: PG ném SerializationFailure (40001) ngay tại UPDATE khi phát hiện
    concurrent update — KHÔNG đợi tới COMMIT (khác MySQL).'''
    try:
        with psycopg.connect(conn_str) as conn:
            conn.execute('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ')
            bal = conn.execute('SELECT balance FROM accounts WHERE id = %s', (from_id,)).fetchone()[0]
            time.sleep(0.1)
            try:
                conn.execute('UPDATE accounts SET balance = balance - %s WHERE id = %s', (amount, from_id))
                conn.execute('UPDATE accounts SET balance = balance + %s WHERE id = %s', (amount, to_id))
                conn.execute('COMMIT')
                results[label] = 'committed'
            except psycopg.errors.SerializationFailure:
                conn.execute('ROLLBACK')
                results[label] = 'serialization_failure'
    except Exception as e:
        results[label] = f'failed: {type(e).__name__}'

def transfer_for_update(conn_str, from_id, to_id, amount, results, label):
    '''SELECT FOR UPDATE: pessimistic lock => tuần tự hóa + re-check số dư sau khi giữ lock'''
    try:
        with psycopg.connect(conn_str) as conn:
            conn.autocommit = False
            bal = conn.execute('SELECT balance FROM accounts WHERE id = %s FOR UPDATE', (from_id,)).fetchone()[0]
            time.sleep(0.1)
            if bal < amount:
                conn.rollback()
                results[label] = 'insufficient_funds'
                return
            conn.execute('UPDATE accounts SET balance = balance - %s, version = version + 1 WHERE id = %s', (amount, from_id))
            conn.execute('UPDATE accounts SET balance = balance + %s WHERE id = %s', (amount, to_id))
            conn.commit()
            results[label] = 'committed'
    except Exception as e:
        results[label] = f'failed: {type(e).__name__}'

def run_pair(fn, label):
    reset()
    results = {}
    threads = [
        threading.Thread(target=fn, args=(CSN, 1, 2, 600, results, f'{label}_t1')),
        threading.Thread(target=fn, args=(CSN, 1, 2, 600, results, f'{label}_t2')),
    ]
    for t in threads: t.start()
    for t in threads: t.join()
    with psycopg.connect(CSN, autocommit=True) as conn:
        alice = conn.execute('SELECT balance FROM accounts WHERE id = 1').fetchone()[0]
        bob = conn.execute('SELECT balance FROM accounts WHERE id = 2').fetchone()[0]
    print(f'{label}: results={results} => Alice={alice}, Bob={bob}, total={alice + bob}')

run_pair(transfer_rc,        'RC')
run_pair(transfer_rr,        'RR')
run_pair(transfer_for_update,'FOR UPDATE')
```

**Cách chạy:** `python demo2_lost_update.py`.

**Expected output (minh họa):**

```
RC: results={'RC_t1': 'committed', 'RC_t2': 'committed'} => Alice=-200.00, Bob=2200.00, total=2000.00
RR: results={'RR_t1': 'committed', 'RR_t2': 'serialization_failure'} => Alice=400.00, Bob=1600.00, total=2000.00
FOR UPDATE: results={'FOR UPDATE_t1': 'committed', 'FOR UPDATE_t2': 'insufficient_funds'} => Alice=400.00, Bob=1600.00, total=2000.00
```

**Giải thích:**
- **RC:** cả 2 transaction trừ 600 từ cùng snapshot balance=1000 → Alice = 1000−600−600 = **−200** (double spend / ghost balance — đúng Symptom 1). Tổng hệ vẫn 2000, nhưng **business invariant `balance >= 0` bị vi phạm**. Nếu bật lại CHECK, UPDATE thứ hai fail `CHECK constraint violation` — lớp phòng vệ cuối bắt được.
- **RR:** transaction thứ hai cố UPDATE row đã bị modify sau snapshot của nó → `could not serialize access due to concurrent update` (`SerializationFailure`) → rollback. Alice = **400**, invariant giữ đúng — nhờ PG bắt write-write conflict.
- **FOR UPDATE:** hai transaction tuần tự; transaction đến sau **re-check số dư sau khi đã giữ lock** → thấy 400 < 600 → `insufficient_funds`. Đây là pattern banking chuẩn: lock ordering + re-check trong critical section. (Nếu không re-check, FOR UPDATE vẫn cho Alice = −200 — lock một mình không cứu business invariant, chỉ đảm bảo tuần tự hóa.)

> **Bài học:** correctness đến từ *nhiều lớp*: isolation level (bắt conflict), application logic (re-check sau lock), constraint (bắt invariant). Chọn isolation level = chọn lớp *nào* bắt anomaly, không phải chọn thay cho hai lớp kia.

### 3.4 Demo 3: Quan sát tuple header trực tiếp qua pageinspect

```sql
CREATE EXTENSION IF NOT EXISTS pageinspect;

-- Xem tuple header của observable (trước UPDATE)
SELECT lp, t_xmin, t_xmax, t_ctid,
       t_infomask & x'0080' AS xmax_is_commit,
       substr(t_data, 1, 20) AS data_prefix
FROM heap_page_items(get_raw_page('observable', 0));

UPDATE observable SET val = 'v2';   -- chạy trong session khác hoặc cùng session

-- Sau UPDATE, page sẽ có 2 tuple: v1 (xmax = XID update) và v2 (xmin = XID update)
SELECT lp, t_xmin, t_xmax, t_ctid,
       t_infomask & x'0002' AS t_xmin_committed,
       substr(t_data, 1, 20) AS data_prefix
FROM heap_page_items(get_raw_page('observable', 0));

-- Xem XID hiện tại và snapshot
SELECT txid_current(), txid_current_snapshot();
-- snapshot format: xmin:xmax:xip_list  (ví dụ 750:750:)
```

**Cách chạy:** psql, đã `CREATE EXTENSION pageinspect`.

**Expected output (minh họa):**

```
 lp | t_xmin | t_xmax | t_ctid | xmax_is_commit | data_prefix
----+--------+--------+--------+----------------+-------------
  1 |    748 |      0 | (0,1)  |              0 | \x01000000...

(UPDATE)

 lp | t_xmin | t_xmax | t_ctid | t_xmin_committed | data_prefix
----+--------+--------+--------+------------------+-------------
  1 |    748 |    752 | (0,2)  |                1 | \x01000000...
  2 |    752 |      0 | (0,1)  |                0 | \x02000000...

 txid_current |      txid_current_snapshot
--------------+--------------------------------
          752 | 750:752:750,751
```

**Giải thích:**
- Tuple 1 (v1): `t_xmax = 752` → đã bị UPDATE bởi XID 752; `t_ctid = (0,2)` trỏ tới phiên bản mới.
- Tuple 2 (v2): `t_xmin = 752` → do XID 752 tạo ra.
- Snapshot `750:752:750,751` nghĩa là: xmin=750 (XID < 750 đã commit), xmax=752 (XID ≥ 752 chưa commit), xip_list = [750, 751] đang active.

### 3.5 Demo 4: XID wraparound — đo khoảng cách tới wraparound và quan sát age()

```python
# demo4_wraparound.py
import psycopg

CSN = 'postgresql://postgres:postgres@localhost:5432/postgres'

with psycopg.connect(CSN) as conn:
    # age của database = số transaction trước khi wraparound
    age = conn.execute("SELECT datfrozenxid FROM pg_database WHERE datname = 'postgres'").fetchone()[0]
    current_xid = conn.execute('SELECT txid_current()').fetchone()[0]
    print(f'Current XID: {current_xid}, Frozen at: {age}, Distance: {current_xid - age}')

    # age() của một tuple = số transaction từ khi tuple được tạo/sửa lần cuối
    print(conn.execute('SELECT id, xmin, age(xmin) AS xmin_age FROM observable').fetchall())

    # Khi age() của bất kỳ tuple nào vượt autovacuum_freeze_max_age (mặc định 200M),
    # autovacuum sẽ chạy để FREEZE tuple đó (đổi xmin thành FrozenTransactionId = 2)
    # Khi age() của database vượt autovacuum_freeze_max_age, anti-wraparound vacuum chạy
    # Khi vượt vacuum_freeze_table_age (mặc định 150M), table được scan để freeze

    # WARNING threshold: khi còn ~1M XID trước wraparound, PG từ chối mọi command
    # ngoại trừ VACUUM. Đây chính là Symptom 2.
    remaining = conn.execute('''
        SELECT 2147483647 - (txid_current()::bigint - datfrozenxid::bigint)
        FROM pg_database WHERE datname = current_database()
    ''').fetchone()[0]
    print(f'XIDs remaining before wraparound: {remaining:,.0f}')
```

**Cách chạy:** `python demo4_wraparound.py`.

**Expected output (minh họa):**

```
Current XID: 761, Frozen at: 1, Distance: 760
[(1, 748, 13)]
XIDs remaining before wraparound: 2,147,482,913
```

**Giải thích:**
- `datfrozenxid` = XID mà tại đó database đã freeze tới; `age(datfrozenxid)` = số XID còn lại trước khi wraparound.
- Khi `age(datfrozenxid)` vượt `autovacuum_freeze_max_age` (200M), autovacuum anti-wraparound chạy.
- Khi còn ~1M XID, PG chuyển sang emergency mode: từ chối mọi lệnh trừ `VACUUM` — chính là Symptom 2.

### 3.6 Demo 5: Deadlock detection — Java JDBC tạo deadlock tường minh

```java
// DeadlockDemo.java — Java 17 + postgresql JDBC 42.7.x
// javac -cp postgresql-42.7.3.jar DeadlockDemo.java && java -cp .:postgresql-42.7.3.jar DeadlockDemo
// Setup: CREATE TABLE lock_a(id int); CREATE TABLE lock_b(id int);
//        INSERT INTO lock_a VALUES (1); INSERT INTO lock_b VALUES (1);
import java.sql.*;
import java.util.concurrent.*;

public class DeadlockDemo {
    static final String URL = "jdbc:postgresql://localhost:5432/postgres?user=postgres&password=postgres";

    static void lockInOrder(String t1, String t2, CyclicBarrier barrier) throws Exception {
        try (Connection c = DriverManager.getConnection(URL)) {
            c.setAutoCommit(false);
            c.createStatement().executeUpdate("LOCK TABLE " + t1);
            barrier.await();
            Thread.sleep(50);
            c.createStatement().executeUpdate("LOCK TABLE " + t2);  // deadlock here
            c.commit();
        } catch (SQLTransientException e) {
            System.out.println("Caught: " + e.getMessage());  // deadlock detected
        }
    }

    public static void main(String[] args) throws Exception {
        var barrier = new CyclicBarrier(2);
        var exec = Executors.newFixedThreadPool(2);
        exec.submit(() -> { try { lockInOrder("lock_a", "lock_b", barrier); } catch (Exception e) {} });
        exec.submit(() -> { try { lockInOrder("lock_b", "lock_a", barrier); } catch (Exception e) {} });
        exec.shutdown();
        exec.awaitTermination(10, TimeUnit.SECONDS);
        // PG deadlock_timeout (mặc định 1s) sẽ detect và kill 1 backend
    }
}
```

**Cách chạy:** compile + run như comment; xem log PG.

**Expected output (minh họa):**

```
Caught: ERROR: deadlock detected
DETAIL:  Process 1001 waits for AccessExclusiveLock on relation lock_b; blocked by process 1002.
         Process 1002 waits for AccessExclusiveLock on relation lock_a; blocked by process 1001.
         See server log for query details.
```

**Giải thích:** cả 2 thread cùng hold một table lock và chờ lock còn lại → wait-for graph có cycle → sau `deadlock_timeout` (1s), PG abort 1 backend (victim được chọn theo số work đã làm).

### 3.7 Demo 6: Đọc pg_locks + pg_stat_activity để chẩn đoán contention

```sql
-- Query kinh điển: ai đang chờ ai
SELECT
    blocked.pid AS blocked_pid,
    blocked.query AS blocked_query,
    blocked.wait_event_type,
    blocked.wait_event,
    blocking.pid AS blocking_pid,
    blocking.query AS blocking_query,
    blocked.state,
    now() - blocked.query_start AS duration
FROM pg_stat_activity blocked
JOIN pg_locks bl ON bl.pid = blocked.pid AND NOT bl.granted
JOIN pg_locks gl ON gl.locktype = bl.locktype
    AND gl.database IS NOT DISTINCT FROM bl.database
    AND gl.relation IS NOT DISTINCT FROM bl.relation
    AND gl.page IS NOT DISTINCT FROM bl.page
    AND gl.tuple IS NOT DISTINCT FROM bl.tuple
    AND gl.virtualxid IS NOT DISTINCT FROM bl.virtualxid
    AND gl.transactionid IS NOT DISTINCT FROM bl.transactionid
    AND gl.classid IS NOT DISTINCT FROM bl.classid
    AND gl.objid IS NOT DISTINCT FROM bl.objid
    AND gl.objsubid IS NOT DISTINCT FROM bl.objsubid
    AND gl.pid != bl.pid
    AND gl.granted
JOIN pg_stat_activity blocking ON blocking.pid = gl.pid
ORDER BY duration DESC;

-- Phân bố lock theo loại
SELECT locktype, mode, count(*)
FROM pg_locks
GROUP BY locktype, mode
ORDER BY count DESC;

-- Long-running transaction giữ snapshot => ngăn VACUUM cleanup
SELECT pid, now() - xact_start AS xact_age, state, query
FROM pg_stat_activity
WHERE state != 'idle'
ORDER BY xact_start ASC
LIMIT 10;
```

**Cách chạy:** mở 2 psql, tạo deadlock như Lab 3, chạy query này ở session thứ 3.

**Expected output (minh họa):**

```
 blocked_pid |      blocked_query       | wait_event_type | wait_event | blocking_pid |      blocking_query       | state  | duration
-------------+--------------------------+-----------------+------------+--------------+--------------------------+--------+----------
        1002 | LOCK TABLE lock_a        | Lock            | relation   |         1001 | LOCK TABLE lock_b        | active | 00:00:01.203
```

**Giải thích:** `wait_event_type='Lock'` + `NOT granted` trong `pg_locks` = đang chờ lock; join 2 phía cho graph "ai chặn ai". Duration > `deadlock_timeout` nghĩa là sắp bị detect.

---

## PART 4 — First Principles (Nguyên lý gốc)

### 4.1 Tại sao cần MVCC? — Vấn đề cơ bản của concurrency

Trong bất kỳ hệ thống nào có nhiều reader và writer đồng thời, ta có 3 lựa chọn cơ bản:

1. **Lock toàn bộ** — đơn giản nhưng throughput = 0 khi có contention.
2. **Lock chỉ writer, reader vẫn đọc được** — nhưng reader có thể thấy state "nửa vời" (dirty read).
3. **Copy-on-write** — mỗi reader thấy một snapshot riêng, writer tạo version mới.

PostgreSQL chọn (3): **MVCC**. Nguyên tắc: **không bao giờ overwrite tuple cũ**, chỉ mark nó "dead" và chèn tuple mới. Reader đọc từ snapshot của mình, không cần lock, không bao giờ thấy state nửa vời. Đây là lý do `SELECT` không bao giờ block `UPDATE` và ngược lại — mỗi bên làm việc trên version khác nhau của cùng dữ liệu.

### 4.2 Tuple structure — xmin, xmax, ctid

Mỗi row trong PostgreSQL thực chất là một "tuple" với header chứa:

- **`t_xmin`**: XID của transaction tạo ra tuple này.
- **`t_xmax`**: XID của transaction xóa/cập nhật tuple này (0 nếu chưa bị xóa).
- **`t_ctid`**: con trỏ tới phiên bản mới nhất nếu tuple này đã bị update — tạo thành "chain".
- **`t_infomask`**: bitmask: tuple đã commit? đã abort? đã freeze?

Khi `UPDATE`, PG chèn tuple mới (`xmin` = XID hiện tại) và set `xmax` của tuple cũ = XID hiện tại. `DELETE` chỉ set `xmax`. Đây là lý do table "phình ra" sau nhiều UPDATE — dead tuple cần `VACUUM` dọn.

### 4.3 Snapshot — trái tim của MVCC

Snapshot = `(xmin, xmax, xip_list)`:

- **xmin**: XID nhỏ nhất đang active khi snapshot được lấy — mọi XID < xmin đã commit.
- **xmax**: XID đầu tiên chưa được assign khi snapshot lấy — mọi XID >= xmax chưa commit (hoặc chưa bắt đầu).
- **xip_list**: danh sách XID đang active trong khoảng `[xmin, xmax)`.

**Rule để quyết định tuple có 'visible' với snapshot S hay không:**

- Nếu `t_xmin < S.xmin` và `t_xmin` không trong `S.xip_list` → đã commit trước snapshot → **visible** (về phần tạo).
- Nếu `t_xmin >= S.xmax` → chưa commit → **invisible**.
- Nếu `t_xmin` trong `S.xip_list` → đang active → **invisible**.
- Nếu `t_xmax > 0` và `t_xmax < S.xmin` và `t_xmax` không trong `S.xip_list` → tuple đã bị xóa trước snapshot → **invisible**.
- Nếu `t_xmax >= S.xmax` hoặc `t_xmax` trong `S.xip_list` → việc xóa chưa commit (hoặc đang active) → tuple vẫn **visible**.

### 4.4 Isolation level qua lens snapshot

- **Read Committed:** mỗi statement lấy snapshot mới. SELECT đầu thấy state T0, SELECT sau (sau khi statement khác commit) thấy state T1. → dirty read bị chặn (không thấy uncommitted), nhưng non-repeatable read + write skew vẫn có.
- **Repeatable Read:** snapshot lấy ở statement đầu tiên của transaction, giữ nguyên đến COMMIT. → chặn non-repeatable read, phantom read; vẫn có write skew (PG bắt được write-write conflict → `serialization_failure`).
- **Serializable:** giống Repeatable Read nhưng thêm "dangerous structure" detection (**SSI** — Serializable Snapshot Isolation). Nếu T1 đọc data mà T2 sau đó ghi, và T2 đọc data mà T1 sau đó ghi (read-write conflict), PG abort 1 transaction với `serialization_failure`.
- **Read Uncommitted:** PG **không support** — treat như Read Committed.

### 4.5 XID lifecycle và wraparound

XID là 32-bit unsigned, nhưng PG dùng **signed comparison** để xử lý wraparound: XID 3 tỷ "nhỏ hơn" XID 1 tỷ vì nó coi wraparound như vòng tròn. **`FrozenTransactionId = 2`** là XID đặc biệt, luôn "đã commit" với mọi snapshot. Khi `VACUUM FREEZE` một tuple, nó đổi `t_xmin` từ XID thật thành 2, nghĩa là "tuple này đã tồn tại từ trước mọi transaction có thể thấy". Điều này cho phép PG discard thông tin về XID cũ, giải phóng không gian và ngăn wraparound.

Lifecycle: `BEGIN` → XID được assign khi có write (hoặc `txid_current()`) → snapshot chứa XID này ở xip_list → `COMMIT` ghi commit record vào clog → `VACUUM` eventually freeze XID cũ → khi `age(datfrozenxid)` vượt `autovacuum_freeze_max_age` (200M mặc định) → anti-wraparound vacuum; vượt ~1M còn lại → emergency mode.

### 4.6 Lock Manager — 3 tầng

- **Heavyweight lock:** lock trên object cụ thể (table, row, page), lưu trong shared memory lock hash table, có thể gây contention và deadlock. Các mode: AccessShare (SELECT), RowShare (SELECT FOR UPDATE), RowExclusive (UPDATE/DELETE/INSERT), ShareUpdateExclusive (VACUUM), Share (CREATE INDEX), ShareRowExclusive, Exclusive, AccessExclusive (DDL). Ma trận tương thích quyết định lệnh nào block lệnh nào.
- **Lightweight lock (lwlock):** bảo vệ cấu trúc nội bộ PG (buffer pool, WAL insert), chỉ giữ rất ngắn, **không bao giờ deadlock** (PG luôn acquire theo thứ tự cố định).
- **Advisory lock:** lock do application tự quản lý (`pg_advisory_lock`), lưu trong session, PG không enforce — dùng cho coordination ngoài DB (ví dụ distributed job queue).

**Deadlock detection:** PG build wait-for graph; sau `deadlock_timeout` (mặc định 1s) quét graph, nếu có cycle → abort 1 transaction (victim được chọn để minimize wasted work).

---

## PART 5 — Deep Technical Exploration

### 5.1 SSI (Serializable Snapshot Isolation) — thuật toán đằng sau SERIALIZABLE

PostgreSQL implement SERIALIZABLE bằng **SSI (Cahill et al., 2008)**, không phải 2PL truyền thống. SSI chạy trên MVCC, track **read-write dependency** giữa các transaction. Mỗi transaction có `rw-conflict in` và `rw-conflict out` set. Khi T1 đọc row R mà T2 sau đó ghi (T2 commit sau T1's snapshot), PG record edge T1 → T2. Nếu tạo thành cycle (T1 → T2 → ... → T1), PG abort transaction có "out-degree" nhỏ nhất (thường transaction làm ít work hơn). Chi phí: mỗi read-write conflict tốn ~40 bytes trong shared memory. **Predicate lock** (trang-level) cho range query: `SELECT WHERE id BETWEEN 1 AND 10` đặt predicate lock trên các page chứa range đó, ngăn phantom read.

### 5.2 HOT (Heap-Only Tuples) — optimization cho UPDATE không đổi index

Khi UPDATE một row mà các column được index KHÔNG thay đổi, PG dùng HOT: tuple mới được chèn vào **CÙNG page** với tuple cũ, và `t_ctid` trỏ tới nó. Index không cần update vì index entry vẫn trỏ tới "line pointer" gốc, line pointer này redirect tới tuple mới. Lợi ích: giảm WAL (không ghi index change), giảm I/O, giữ page locality. Điều kiện: tuple mới phải fit trong cùng page. Nếu không, PG fall back về regular update. HOT chain có thể dài — VACUUM "prune" chain bằng cách cập nhật line pointer trỏ thẳng tới tuple cuối cùng còn live.

### 5.3 Multixact — SHARE lock và FOR KEY SHARE

Khi nhiều transaction cùng `SELECT FOR SHARE` hoặc `FOR KEY SHARE` trên cùng row, PG không tạo nhiều tuple copy. Thay vào đó, nó dùng **Multixact**: một structure trỏ tới danh sách XID đang giữ lock trên tuple đó. Multixact ID lưu trong `t_xmax` (với bit đặc biệt trong `t_infomask` để phân biệt với "real xmax"). Khi một transaction trong multixact abort, nó được remove khỏi danh sách. Khi tất cả abort, tuple trở về "live". Multixact cũng cần được "freeze" bởi VACUUM, nếu không sẽ gây **multixact wraparound** (wraparound riêng, dùng `mxid_age`).

### 5.4 Subtransaction và subtrans — tại sao nhiều SAVEPOINT làm chậm database

Mỗi `SAVEPOINT` tạo một subtransaction với XID con. PG lưu parent-child relation trong `pg_subtrans` (2^32 entries, mỗi entry 4 bytes). Khi transaction commit, tất cả subtransaction được coi là committed. Vấn đề: subtrans cũ phải lookup trên disk nếu vượt cache → chậm. Ngoài ra, mỗi subtransaction tiêu tốn một XID, **đẩy nhanh đến wraparound**. Best practice: tránh nested SAVEPOINT trong loop; dùng application-level retry thay vì deep savepoint nesting. (Xem thêm: PL/pgSQL `EXCEPTION` blocks tạo implicit savepoint — exception trong loop = nhanh chết XID.)

### 5.5 Prepared transaction và 2PC — PREPARE TRANSACTION, COMMIT PREPARED

`PREPARE TRANSACTION 'foo'` prepare một transaction để commit sau, thậm chí từ session khác. Transaction này **giữ lock, giữ snapshot, và giữ XID** cho đến khi `COMMIT PREPARED` hoặc `ROLLBACK PREPARED`. Nếu application crash sau PREPARE mà không COMMIT/ROLLBACK, XID bị "leak" — không tiến tới, không lùi, ngăn VACUUM cleanup. Đây là nguyên nhân phổ biến của "bloating" và "wraparound scare". `pg_prepared_xacts` view cho thấy các prepared transaction đang pending. Best practice: tránh 2PC trừ khi thực sự cần (distributed transaction across heterogeneous systems); nếu dùng, phải có recovery process COMMIT/ROLLBACK mọi prepared xact sau crash; `max_prepared_transactions = 0` nếu không dùng.

### 5.6 Lock timeout vs statement_timeout vs idle_in_transaction_session_timeout

Ba timeout khác nhau, bổ sung nhau:

- **`lock_timeout`** (mặc định 0 = vô hạn): thời gian tối đa chờ acquire lock.
- **`statement_timeout`**: thời gian tối đa một statement chạy (bao gồm cả thời gian chờ lock).
- **`idle_in_transaction_session_timeout`**: thời gian tối đa một session có thể "idle in transaction" (đã BEGIN nhưng chưa COMMIT/ROLLBACK).

Timeout cuối đặc biệt quan trọng: session idle trong transaction **GIỮ snapshot**, ngăn VACUUM cleanup dead tuple, dẫn đến bloat. Production setting khuyến nghị: `idle_in_transaction_session_timeout = '30min'`, `lock_timeout = '10s'`, `statement_timeout = '60s'` (tùy query pattern).

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 MVCC tuple lifecycle — UPDATE tạo version chain

```mermaid
sequenceDiagram
    participant T1 as Transaction 750
    participant T2 as Transaction 751
    participant Heap as Heap Page
    participant Snap as Snapshot 749

    Note over Heap: Tuple A (xmin=700, xmax=0)
    Note over Snap: Snapshot (xmin=749, xmax=749)

    T1->>Heap: UPDATE SET val='v2' (XID=750)
    Note over Heap: Tuple A (xmin=700, xmax=750) [DEAD to 750+]
    Note over Heap: Tuple B (xmin=750, xmax=0) [LIVE]

    T2->>Heap: SELECT (snapshot=749)
    Heap-->>T2: Tuple A visible (xmin=700 < 749, xmax=750 >= 749)
    Note over T2: Thấy 'v1' — state tại thời điểm snapshot

    T1->>T1: COMMIT (XID 750 committed)

    Note over Heap: Sau VACUUM: Tuple A removed, chỉ còn Tuple B
```

**Giải thích:** UPDATE không overwrite — tạo version mới; reader với snapshot cũ vẫn thấy version cũ; VACUUM dọn version dead khi không còn ai cần.

### 6.2 Snapshot visibility decision tree

```mermaid
flowchart TD
    A[Tuple có xmin, xmax] --> B{xmin đã commit?}
    B -->|xmin < snapshot.xmin<br/>và xmin không trong xip_list| C[Đã commit trước snapshot]
    B -->|xmin >= snapshot.xmax| D[Chưa commit<br/>invisible]
    B -->|xmin trong xip_list| E[Đang active<br/>invisible]
    C --> F{xmax > 0?}
    F -->|xmax = 0| G[VISIBLE — tuple đang live]
    F -->|xmax < snapshot.xmin<br/>và xmax không trong xip_list| H[Đã xóa trước snapshot<br/>INVISIBLE]
    F -->|xmax >= snapshot.xmax| I[Xóa chưa commit<br/>VISIBLE]
    F -->|xmax trong xip_list| J[Xóa đang active<br/>VISIBLE]
```

### 6.3 XID wraparound timeline và VACUUM FREEZE

```mermaid
flowchart LR
    A[XID = 0] --> B[FrozenTransactionId = 2]
    B --> C[First normal XID = 3]
    C --> D[... 2 tỷ XID ...]
    D --> E[autovacuum_freeze_max_age<br/>200M — autovacuum chạy]
    E --> F[Tuple cũ được FREEZE<br/>xmin → 2]
    F --> G[... tiếp 2 tỷ XID ...]
    G --> H[vacuum_freeze_min_age<br/>50M — tuple đủ già để freeze]
    H --> I[Anti-wraparound vacuum<br/>khi datfrozenxid quá cũ]
    I --> J[WARN: 1M XID còn lại]
    J --> K[EMERGENCY: database refuse commands]
```

### 6.4 Lock mode compatibility matrix

```mermaid
flowchart TD
    subgraph LockModes[Heavyweight Lock Modes]
        AS[AccessShare<br/>SELECT]
        RS[RowShare<br/>SELECT FOR UPDATE]
        RE[RowExclusive<br/>INSERT/UPDATE/DELETE]
        SUE[ShareUpdateExclusive<br/>VACUUM]
        S[Share<br/>CREATE INDEX]
        SRE[ShareRowExclusive]
        EX[Exclusive]
        AX[AccessExclusive<br/>ALTER TABLE, DROP]
    end

    AS -.compatible.-> RS
    AS -.compatible.-> RE
    AS -.compatible.-> SUE
    RS -.compatible.-> RE
    RE -.NOT.-> S
    S -.NOT.-> RE
    AX -.NOT compatible with any.-> AS
```

**Điểm chính:** `SELECT` (AccessShare) hầu như không block gì — đây là gốc rễ "reader không block writer". `AccessExclusive` (DDL) block mọi thứ — lý do migration phải thận trọng.

### 6.5 Deadlock detection — wait-for graph

```mermaid
flowchart LR
    T1[Transaction A<br/>pid=1001] -->|holds row 42<br/>waits row 7| T2[Transaction B<br/>pid=1002]
    T2 -->|holds row 7<br/>waits row 42| T1

    Note1[Deadlock detector chạy<br/>mỗi deadlock_timeout = 1s]
    Note1 --> Detect{Cycle detected?}
    Detect -->|Yes| Kill[Abort transaction<br/>có 'cheapest' rollback]
    Detect -->|No| Wait[Continue waiting]
```

### 6.6 Isolation level comparison — snapshot timing

```mermaid
sequenceDiagram
    participant App
    participant RC as Read Committed
    participant RR as Repeatable Read
    participant SS as Serializable

    App->>RC: BEGIN
    App->>RC: SELECT (snap 1)
    App->>RC: ... other tx commits ...
    App->>RC: SELECT (snap 2 — mới)
    App->>RC: COMMIT

    App->>RR: BEGIN
    App->>RR: SELECT (snap 1 — giữ đến COMMIT)
    App->>RR: ... other tx commits ...
    App->>RR: SELECT (vẫn snap 1)
    App->>RR: COMMIT

    App->>SS: BEGIN
    App->>SS: SELECT (snap 1 + predicate locks)
    App->>SS: ... rw-conflict detected ...
    SS-->>App: ERROR: serialization_failure
```

---

## PART 7 — Real-World Engineering

### 7.1 E-commerce order placement — chọn isolation level

**Scenario:** User đặt hàng, cần trừ inventory và tạo order atomically.

- **Option 1:** Read Committed + `SELECT FOR UPDATE` trên inventory row — throughput cao, nhưng nếu 2 user cùng mua sản phẩm cuối, 1 sẽ chờ.
- **Option 2:** Serializable — PG tự detect conflict, nhưng retry rate có thể 5-10% dưới contention cao.
- **Option 3:** Optimistic locking với version column — application retry khi version mismatch.

**Recommendation:** Option 1 cho most cases; Option 3 cho high-contention flash sale (dùng Redis atomic decrement trước, sync DB sau).

### 7.2 Financial ledger — tại sao Serializable đáng giá

Ledger yêu cầu: tổng debit = tổng credit tại mọi thời điểm. Read Committed không guarantee điều này vì 2 transaction có thể đọc cùng balance, cùng ghi, tạo "phantom" money. Repeatable Read catch được write-write conflict nhưng **không catch read-write skew** (T1 đọc A và B tại time T0, T2 thay đổi A tại T1, T1 ghi B — kết quả sai). Serializable (SSI) catch tất cả. Chi phí: ~5% throughput giảm, nhưng correctness guarantee. Ngân hàng, fintech luôn dùng Serializable cho ledger.

### 7.3 Background job system — tránh giữ snapshot quá lâu

Worker process mở transaction, fetch job, process (có thể 30s-5 phút), commit. Vấn đề: transaction này giữ snapshot từ lúc BEGIN, **ngăn VACUUM** dọn dead tuple tạo ra bởi các transaction khác. Sau vài giờ, table bloat 10x, query chậm.

**Fix:**
1. Dùng `SKIP LOCKED` thay vì `SELECT FOR UPDATE` để tránh queue contention.
2. Commit thường xuyên, mỗi job một transaction ngắn.
3. Nếu cần long-running work, chia thành nhiều transaction nhỏ.
4. Set `idle_in_transaction_session_timeout = '5min'` để kill session quên COMMIT.

### 7.4 Migration zero-downtime — lock và REINDEX

`ALTER TABLE ... ADD COLUMN` với default value và NOT NULL trong PG 11+ không cần rewrite table, chỉ cần AccessExclusive lock rất ngắn (metadata change). Nhưng `ALTER TABLE ... ALTER COLUMN ... TYPE` thì cần rewrite, giữ AccessExclusive lock đến khi xong — có thể hàng giờ với table lớn. `CREATE INDEX` mặc định giữ Share lock, block mọi write. **Solution:** `CREATE INDEX CONCURRENTLY` giữ ShareUpdateExclusive, không block write, nhưng chạy lâu hơn và có thể fail giữa chừng (để index "invalid" — phải drop và tạo lại). Best practice: chạy migration trong transaction ngắn, dùng pt-online-schema-change pattern hoặc pg_repack cho rewrite. Chi tiết kỹ thuật index/rewrite: bài 63.

### 7.5 Multi-region replication — concurrency và conflict resolution

Logical replication (PG 10+) replay WAL trên subscriber. Nếu subscriber có write conflict (cùng row được update ở cả primary và subscriber), replication stop với error. Solution: (1) Subscriber là read-only (most common); (2) Multi-primary với conflict resolution (application-level, ví dụ last-write-wins với timestamp column); (3) Partition by region — mỗi region owns disjoint set of rows, không conflict. MVCC không giúp gì ở đây vì conflict resolution là application logic, không phải database isolation. (WAL/replication mechanics: bài 65.)

---

## PART 8 — Failure Scenarios (phần quan trọng — "khi nào thì đau")

### Failure 1: Autovacuum bị disable hoặc quá conservative

- **Symptom:** Table bloat 50x kích thước thật. Query chậm dần đều. `pg_stat_user_tables` cho thấy `n_dead_tup >> n_live_tup`.
- **Root cause:** Autovacuum bị disable ở table level (`autovacuum_enabled = false`), hoặc `autovacuum_vacuum_scale_factor = 0.2` (mặc định) quá lớn cho table 100M rows — vacuum chỉ chạy khi 20M row dead, quá muộn.
- **Fix:** Set `autovacuum_vacuum_scale_factor = 0.01` cho large table (vacuum khi 1% dead). Monitor `pg_stat_user_tables.n_dead_tup` regularly. Alert khi `n_dead_tup / n_live_tup > 0.1`.
- **Detection query:**

```sql
SELECT relname, n_live_tup, n_dead_tup,
       round(100.0 * n_dead_tup / nullif(n_live_tup, 0), 2) AS dead_pct,
       last_autovacuum
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC LIMIT 20;
```

### Failure 2: Long-running transaction ngăn VACUUM

- **Symptom:** XID age của database tăng nhanh, cảnh báo wraparound xuất hiện. VACUUM chạy nhưng không reclaim được space.
- **Root cause:** Một session mở transaction (psql quên COMMIT, hoặc connection pool giữ connection với transaction open), giữ snapshot từ XID cũ. VACUUM không thể free tuple có xmin > snapshot đó vì transaction đó có thể vẫn cần thấy chúng.
- **Fix:** Query `pg_stat_activity` để tìm transaction có `xact_start` cũ nhất. Kill nếu cần (`pg_terminate_backend`). Set `idle_in_transaction_session_timeout = '30min'`. Monitor:

```sql
SELECT pid, now() - xact_start AS age, state, query
FROM pg_stat_activity
WHERE state = 'idle in transaction'
ORDER BY xact_start;
```

- **Detection query:**

```sql
SELECT datname, age(datfrozenxid) AS frozen_age,
       CASE WHEN age(datfrozenxid) > 200000000 THEN 'DANGER' ELSE 'OK' END
FROM pg_database;
```

### Failure 3: Prepared transaction leak

- **Symptom:** `pg_prepared_xacts` có rows tồn tại hàng ngày. XID không tiến. Database bloat dù autovacuum chạy bình thường.
- **Root cause:** Application dùng 2PC, crash sau `PREPARE TRANSACTION` mà không COMMIT/ROLLBACK. Prepared transaction giữ XID, giữ lock, giữ snapshot — triple whammy.
- **Fix:** Set `max_prepared_transactions = 0` nếu không dùng 2PC. Nếu có dùng, viết recovery script chạy lúc startup: `ROLLBACK PREPARED` mọi transaction older than 1 hour. Alert khi `count(pg_prepared_xacts) > 0`.
- **Detection query:**

```sql
SELECT * FROM pg_prepared_xacts;
SELECT database, count(*) FROM pg_prepared_xacts GROUP BY database;
```

### Failure 4: Lock contention dưới high concurrency

- **Symptom:** `pg_stat_activity` cho thấy nhiều session ở state `active` với `wait_event_type = 'Lock'`. Throughput giảm, latency P99 tăng 10x.
- **Root cause:** Nhiều transaction cùng UPDATE cùng hot row (counter column, queue table). RowExclusive lock trên cùng tuple tạo serialization. Hoặc DDL chạy trong peak hour giữ AccessExclusive lock, block mọi query.
- **Fix:** Hot row: dùng atomic operation (`UPDATE counter = counter + 1` thay vì read-then-write), hoặc partition counter thành N row và UPDATE random row (scatter-gather pattern). DDL: chạy off-peak, dùng CONCURRENTLY variant. Monitor:

```sql
SELECT pid, wait_event_type, wait_event, query, now() - state_change AS wait_duration
FROM pg_stat_activity
WHERE wait_event_type = 'Lock'
ORDER BY wait_duration DESC;
```

### Failure 5: Serializable failure rate quá cao

- **Symptom:** Application log đầy `ERROR: could not serialize access due to read/write dependencies among transactions`. Retry rate 30%, user thấy error.
- **Root cause:** Quá nhiều transaction đọc-write conflict. SSI detect cycle trong dependency graph, abort transaction. Thường do transaction dài, đọc nhiều row rồi ghi, hoặc read pattern overlap cao.
- **Fix:** Giữ transaction ngắn nhất có thể. Đọc và ghi cùng set row trong cùng transaction (giảm window cho conflict). Nếu retry rate > 5%, xem xét downgrade sang Repeatable Read + application-level conflict detection. Hoặc partition data để giảm overlap.
- **Detection:** monitor qua application log retry rate + `pg_stat_database.conflicts` khi có replication; alert theo % `SerializationFailure` trong app metrics.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — Isolation Level vs Concurrency Characteristics

| Isolation Level | Snapshot Timing | Phantom Read | Write Skew | Throughput Impact | Retry Rate | Use Case |
|---|---|---|---|---|---|---|
| Read Committed | Mỗi statement | Có | Có | 0% (baseline) | 0% | Most OLTP, web app |
| Repeatable Read | Đầu transaction | Không | Có | <1% | <1% (write-write) | Consistent report, batch read |
| Serializable | Đầu transaction + predicate lock | Không | Không | 3-10% | 1-15% (contention) | Ledger, financial system |
| Read Uncommitted | N/A (PG không support) | — | — | — | — | PG treats as Read Committed |

### Bảng 2 — MVCC vs Lock-based (2PL)

| | MVCC (PostgreSQL) | 2PL thuần | Hybrid (InnoDB) |
|---|---|---|---|
| Reader block writer? | Không | Có (khi cần lock) | Phần nào |
| Space overhead | Cao (nhiều version) | Thấp | Trung bình |
| VACUUM/cleanup | Cần (cost định kỳ) | Không | Có (purge) |
| Read latency | Có thể cao (follow chain) | Thấp | Trung bình |
| Phù hợp | Read-heavy OLTP | Write-heavy | Mixed |

### Bảng 3 — SELECT FOR UPDATE vs Serializable vs Optimistic

| | SELECT FOR UPDATE | Serializable (SSI) | Optimistic (version column) |
|---|---|---|---|
| Kiểu | Pessimistic | Optimistic-abort | Optimistic-retry |
| Application complexity | Biết lock gì + thứ tự | Đơn giản nhất | Retry logic |
| Deadlock risk | Có (nếu thứ tự sai) | Không (abort) | Không |
| Retry rate | 0% (chờ lock) | 1-15% | Tùy conflict |
| Throughput cao khi | Low contention | Low-medium | Read-heavy, conflict thấp |
| Rule of thumb | conflict > 10% | conflict < 1% | conflict < 5%, read nhiều |

### Bảng 4 — VACUUM frequency vs I/O cost

| | VACUUM ít | VACUUM thường (scale_factor=0.01) | Aggressive (cost delay thấp) |
|---|---|---|---|
| Table size | Bloat lớn | Ổn định | Ổn định |
| Query latency | Chậm dần | Nhanh | Nhanh |
| I/O cost | Thấp nhưng dồn | Phân tán | Cao, cạnh tranh query |
| Wraparound risk | Cao | Thấp | Thấp nhất |
| Khuyến nghị | chỉ debug | default cho large table | khi age tăng nhanh |

### Bảng 5 — max_connections vs connection pooling

| | max_connections=1000 | PgBouncer pool 100 |
|---|---|---|
| RAM | 5-10GB (1 process/connection) | ~1GB |
| Snapshot potential | 1000 snapshot → VACUUM chậm | 100 snapshot |
| Setup | Mặc định | Cần config |
| Khuyến nghị | Không | **Luôn dùng cho >100 client** |

### Bảng 6 — HOT update vs index maintenance

| | HOT update | Regular update |
|---|---|---|
| Điều kiện | Không đổi index column + fit page | Đổi index column hoặc tràn page |
| WAL | Thấp (không ghi index) | Cao |
| Index maintenance | Không | Có |
| Khuyến nghị | Giữ index column ổn định | Tránh update index column thường xuyên |

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 64.1 — Quan sát MVCC tuple chain và visibility (45–60 phút)

**Objective:** Trực tiếp thấy tuple version chain, hiểu xmin/xmax, và tại sao reader thấy state cũ.

**Setup:** Docker PostgreSQL 16, extension pageinspect installed.

**Steps:**

1. Tạo table `observable (id INT, val TEXT)`, INSERT 1 row. Ghi lại `ctid` (ví dụ `0,1`).
2. Mở 2 psql session. Session A: `BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT * FROM observable;` (ghi lại xmin, xmax).
3. Session B: `UPDATE observable SET val = 'v2'; SELECT txid_current();` (ghi lại XID).
4. Session A: `SELECT * FROM observable;` — vẫn thấy `'v1'`. Giải thích tại sao.
5. Session B: `COMMIT`.
6. Session A: `SELECT * FROM observable;` — vẫn thấy `'v1'` vì snapshot cố định.
7. Session A: `COMMIT; SELECT * FROM observable;` — bây giờ thấy `'v2'`.
8. Dùng pageinspect: `SELECT lp, t_xmin, t_xmax, t_ctid FROM heap_page_items(get_raw_page('observable', 0));` — thấy 2 tuple: v1 (xmax = XID của B) và v2 (xmin = XID của B).
9. Chạy `VACUUM observable;` SELECT lại pageinspect — chỉ còn 1 tuple (v1 đã bị remove).

**Acceptance criteria:**

- [ ] Giải thích được tại sao Session A thấy 'v1' sau khi B commit (snapshot isolation).
- [ ] Chỉ ra được t_xmin, t_xmax của mỗi tuple trong pageinspect output.
- [ ] Giải thích được tại sao VACUUM remove tuple v1 (xmax đã commit, không còn transaction nào cần thấy nó).
- [ ] Vẽ được tuple chain: v1 (ctid 0,1) → v2 (ctid 0,2) qua t_ctid.

### Lab 64.2 — Simulate XID wraparound và quan sát anti-wraparound mechanism (60–90 phút)

**Objective:** Hiểu XID wraparound, tại sao nó nguy hiểm, và VACUUM FREEZE ngăn chặn nó như thế nào.

**Setup:** Docker PostgreSQL 16 với custom config: `autovacuum_freeze_max_age = 100000` (thấp để test nhanh), `vacuum_freeze_min_age = 50000`.

```ini
# postgresql.conf (custom image hoặc ALTER SYSTEM + restart)
autovacuum_freeze_max_age = 100000
vacuum_freeze_min_age = 50000
```

**Steps:**

1. `SHOW autovacuum_freeze_max_age;` — verify = 100000.
2. Tạo table `test_freeze (id SERIAL, val TEXT)`, INSERT 1000 rows.
3. Chạy loop: `DO $$ BEGIN FOR i IN 1..50000 LOOP PERFORM txid_current(); END LOOP; END $$;` — tiêu thụ 50000 XID.
4. `SELECT age(datfrozenxid) FROM pg_database WHERE datname = current_database();` — ghi lại age.
5. `UPDATE test_freeze SET val = 'updated';` — tạo dead tuple với XID mới.
6. Lặp lại step 3-5 cho đến khi age > `autovacuum_freeze_max_age`.
7. Quan sát log: autovacuum chạy, freeze tuple cũ. `SELECT xmin, age(xmin), * FROM test_freeze LIMIT 5;` — thấy `xmin = 2` (FrozenTransactionId) cho tuple cũ.
8. Thảo luận: tại sao xmin = 2 nghĩa là "tuple này đã tồn tại từ trước mọi transaction có thể thấy"?

**Acceptance criteria:**

- [ ] Giải thích được tại sao `age(datfrozenxid)` tăng và ý nghĩa của nó.
- [ ] Chỉ ra được tuple có xmin = 2 sau VACUUM FREEZE.
- [ ] Tính được: với `autovacuum_freeze_max_age = 200M` (mặc định), bao lâu thì wraparound nếu database có 1000 TPS liên tục? (Gợi ý: 200M / 1000 / 3600 / 24.)
- [ ] Giải thích được tại sao wraparound nguy hiểm: tuple cũ có thể "biến mất" vì XID comparison wrap around → data corruption.

### Lab 64.3 — Deadlock detection và resolution (45 phút)

**Objective:** Tạo deadlock tường minh, quan sát detection mechanism, và hiểu deadlock_timeout.

**Setup:** Docker PostgreSQL 16, 2 table `lock_a`, `lock_b`.

**Steps:**

1. `CREATE TABLE lock_a (id INT); CREATE TABLE lock_b (id INT); INSERT INTO lock_a VALUES (1); INSERT INTO lock_b VALUES (1);`
2. Mở 2 psql session. Session A: `BEGIN; LOCK TABLE lock_a;`
3. Session B: `BEGIN; LOCK TABLE lock_b;`
4. Session A: `LOCK TABLE lock_b;` — session A block (chờ session B release lock_b).
5. Session B: `LOCK TABLE lock_a;` — **DEADLOCK**. Session B nhận error `ERROR: deadlock detected`.
6. Session B rollback, session A thành công.
7. `SHOW deadlock_timeout;` — mặc định 1s. Giải thích tại sao PG đợi 1s trước khi check deadlock.
8. Xem log: `DETAIL: Process 1001 waits for AccessExclusiveLock on relation lock_b; blocked by process 1002. Process 1002 waits for AccessExclusiveLock on relation lock_a; blocked by process 1001.`
9. Chạy query "ai đang chờ ai" (PART 3.7) trong session thứ 3 để thấy wait-for graph từ pg_locks.
10. Thảo luận: tại sao PG abort session B mà không phải session A? (Gợi ý: transaction đã làm nhiều work hơn sẽ được giữ lại — deadlock victim selection.)

**Acceptance criteria:**

- [ ] Tạo được deadlock và quan sát error message.
- [ ] Giải thích được wait-for graph: A → B → A (cycle).
- [ ] Giải thích được tại sao deadlock_timeout tồn tại (performance: check deadlock graph tốn CPU, chỉ check khi có vẻ như wait lâu).
- [ ] Đề xuất được 2 cách prevent deadlock trong application: (1) lock ordering nhất quán; (2) lock timeout + retry.

---

## PART 11 — Staff Engineer Perspective — Case Study

### Payment Gateway Migration: Read Committed → Serializable dưới 12.000 TPS

**Company:** Fintech X, xử lý 12.000 payment/second peak, 500M USD GMV/tháng.

**Team:** 3 team: Payment Core (8 engineer), Platform Infra (5 engineer), Risk & Compliance (3 engineer).

**Context:** Hệ thống legacy dùng Read Committed. Incident ngày Black Friday: 2 transaction cùng đọc ledger balance, cùng ghi, tạo "phantom money" — **50.000 USD xuất hiện từ hư không**. Audit fail, phải reconcile thủ công 3 ngày. CTO yêu cầu migrate lên Serializable trong 6 tuần.

**Challenge:**

- 12.000 TPS, P99 latency < 50ms. Serializable thêm 5-10% latency overhead.
- 200+ microservice, 40 service ghi vào payment DB. Không thể rewrite tất cả cùng lúc.
- Retry rate phải < 0.1% để không ảnh hưởng user experience.
- Zero downtime migration — không thể lock table để ALTER.

**Approach — 4 phase:**

- **Phase 1 (Week 1-2) — Instrumentation:** Thêm middleware log mọi transaction: isolation level, duration, retry count. Build dashboard hiển thị conflict hotspot (table + query pattern). Phát hiện **80% conflict đến từ 3 table**: `ledger_balance`, `payment_order`, `idempotency_key`.
- **Phase 2 (Week 3-4) — Hotspot mitigation:** `ledger_balance`: partition by region (4 partition, mỗi region owns disjoint set of account). `payment_order`: append-only, không UPDATE (chỉ INSERT + status transition qua INSERT new row). `idempotency_key`: dùng Redis atomic `SETNX` trước, sync DB sau — giảm 95% conflict.
- **Phase 3 (Week 5) — Gradual rollout:** Canary 1% traffic lên Serializable. Monitor retry rate (0.03% — OK). Increase 5% → 20% → 50% → 100% over 3 ngày. Mỗi step, verify: P99 latency < 60ms, retry rate < 0.1%, no data inconsistency.
- **Phase 4 (Week 6) — Cleanup:** Remove Read Committed fallback code path. Write post-mortem. Update engineering guideline: *"Default isolation level = Serializable. Dùng Read Committed chỉ khi có benchmark chứng minh Serializable quá tốn kém cho use case cụ thể."*

**Outcome (12 tháng sau):**

- Zero data inconsistency incident.
- P99 latency tăng 8ms (42ms → 50ms) — chấp nhận được so với SLA 100ms.
- Retry rate trung bình **0.04%**, peak 0.08% — dưới threshold 0.1%.
- Audit pass, reconcile time giảm từ 3 ngày → 0.
- Lesson learned: *"Isolation level là architectural decision, không phải configuration. Chọn sai tốn chi phí gấp 10x để fix sau."*

**Xung đột đa-team cụ thể (3 deadlock giữa các đội):**

| Xung đột | Đội A | Đội B | Cách resolve |
|---|---|---|---|
| Retry rate tolerance | Payment Core: < 0.1% (UX) | Risk: muốn Serializable cho mọi query | Phase 2 giảm conflict hotspot trước → retry tự nhiên xuống 0.03%, cả hai đạt mục tiêu |
| Partition strategy | Platform Infra: partition theo region | Payment Core: partition theo account hash (balance query phân bố đều hơn) | Benchmark: region partition đúng compliance data-residency; hash partition chỉ tăng latency. Chọn region + secondary index theo hash |
| Redis pre-check | Payment Core: Redis SETNX trước DB | Platform Infra: Redis là SPOF,增加 failure mode | Agree: Redis fail → fallback thẳng vào Serializable DB path (không fail-open mất idempotency); Redis chỉ là fast path |

**Staff takeaway:**

1. **Đo trước, optimize sau.** Không thể migrate lên Serializable mà không biết conflict hotspot ở đâu.
2. **Partition data là vũ khí mạnh nhất chống contention** — giảm conflict rate trước khi đổi isolation level.
3. **Gradual rollout với metric rõ ràng** (retry rate, latency) quan trọng hơn "big bang" migration.
4. **Document decision và rationale** — 2 năm sau, người khác sẽ hỏi "tại sao dùng Serializable?" và cần câu trả lời.

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** Trong PostgreSQL, khi một tuple có `t_xmin = 750`, `t_xmax = 751`, và snapshot hiện tại là `(xmin=749, xmax=749, xip_list=[])`, tuple này có visible không? Giải thích bằng snapshot visibility rule.

**Câu 2:** Tại sao PostgreSQL cần VACUUM FREEZE? Mô tả những gì xảy ra với `t_xmin` và tại sao điều đó ngăn XID wraparound.

**Câu 3:** Isolation level nào trong PostgreSQL có thể ngăn được "write skew" anomaly? Giải thích bằng cách nó xử lý read-write conflict.

**Câu 4:** HOT (Heap-Only Tuple) update xảy ra khi nào? Liệt kê điều kiện và lợi ích.

**Câu 5:** `pg_prepared_xacts` hiển thị 1 row tồn tại 3 ngày. Vấn đề gì có thể xảy ra? Đề xuất fix.

### Câu hỏi tình huống (3 câu)

**Câu 6:** Giải thích tại sao MVCC cho phép "reader không block writer" và "writer không block reader". So sánh với 2PL truyền thống.

**Câu 7:** Một table có 100M rows, `autovacuum_vacuum_scale_factor = 0.2` (mặc định). Tại sao setting này có vấn đề? Đề xuất configuration cho large table.

**Câu 8:** Application của bạn có retry rate 15% khi dùng Serializable. Phân tích nguyên nhân và đề xuất 3 giải pháp.

### Câu hỏi phân tích (2 câu)

**Câu 9 (Tracing):** Cho 3 transaction T1 (XID=100), T2 (XID=101), T3 (XID=102). T1 BEGIN at snapshot (100, 100, []). T2 UPDATE row A (xmin=101, xmax=0). T3 DELETE row A (xmin=101, xmax=103). T2 COMMIT. T3 đang active. T1 SELECT row A. Kết quả? Explain step by step.

**Câu 10 (Tracing):** Trace lifecycle của một tuple từ INSERT → UPDATE → DELETE → VACUUM. Với mỗi step, chỉ ra xmin, xmax, t_ctid, và tuple có visible cho snapshot hiện tại hay không.

### Câu hỏi Staff (1 câu)

**Câu 11 (System design):** Thiết kế hệ thống payment ledger chịu tải 50.000 TPS với correctness guarantee (không phantom money). Chọn isolation level, partition strategy, conflict resolution mechanism. Trade-off giữa throughput, latency, và correctness — đưa ra con số ước tính cho mỗi phương án.

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** MVCC là gì? Tại sao PostgreSQL dùng MVCC?
- **A:** Multi-Version Concurrency Control. Cho phép reader không block writer và ngược lại bằng cách giữ nhiều version của mỗi tuple. Reader đọc từ snapshot, writer tạo version mới. PostgreSQL chọn MVCC vì workload đọc nhiều hơn ghi, và MVCC cho throughput cao hơn lock-based approach dưới read-heavy workload.

**Flashcard 2:**
- **Q:** xmin và xmax trong tuple header nghĩa là gì?
- **A:** xmin = XID của transaction tạo ra tuple này. xmax = XID của transaction xóa hoặc cập nhật tuple này (0 nếu chưa bị xóa/cập nhật). Khi UPDATE, PG chèn tuple mới (xmin = XID hiện tại) và set xmax của tuple cũ = XID hiện tại.

**Flashcard 3:**
- **Q:** Snapshot (xmin, xmax, xip_list) dùng để làm gì?
- **A:** Snapshot quyết định tuple nào "visible" cho transaction. xmin: mọi XID < xmin đã commit. xmax: mọi XID >= xmax chưa commit. xip_list: XID đang active trong [xmin, xmax). Tuple visible nếu xmin đã commit (không trong xip_list) và xmax = 0 hoặc xmax chưa commit.

**Flashcard 4:**
- **Q:** XID wraparound là gì? Tại sao nó nguy hiểm?
- **A:** XID là 32-bit, sau ~2 tỷ transaction sẽ wrap around về 0. PG dùng signed comparison, nên XID 3 tỷ "nhỏ hơn" XID 1 tỷ. Nếu không freeze tuple cũ, tuple có xmin = 3 tỷ có thể bị coi là "chưa commit" (vì 3 tỷ > 1 tỷ trong signed comparison) → data corruption. VACUUM FREEZE đổi xmin thành FrozenTransactionId (2) để ngăn điều này.

**Flashcard 5:**
- **Q:** HOT (Heap-Only Tuple) update là gì? Điều kiện?
- **A:** HOT update: khi UPDATE không thay đổi column được index, tuple mới chèn vào cùng page với tuple cũ, index không cần update. Điều kiện: (1) UPDATE không đổi index column; (2) tuple mới fit trong cùng page. Lợi ích: giảm WAL, giảm I/O, giữ page locality.

**Flashcard 6:**
- **Q:** Serializable Snapshot Isolation (SSI) khác Repeatable Read chỗ nào?
- **A:** Repeatable Read: snapshot cố định, ngăn dirty read và non-repeatable read, nhưng không ngăn write skew. SSI (Serializable): thêm predicate lock và read-write dependency tracking, detect và abort transaction tạo write skew. Chi phí: 3-10% throughput giảm, retry rate 1-15%.

**Flashcard 7:**
- **Q:** Tại sao long-running transaction nguy hiểm cho VACUUM?
- **A:** Transaction giữ snapshot từ lúc BEGIN. VACUUM không thể free tuple có xmin > snapshot.xmin vì transaction đó có thể vẫn cần thấy chúng. Nếu transaction giữ snapshot 1 giờ, VACUUM không cleanup dead tuple tạo ra trong 1 giờ đó → table bloat. Fix: giữ transaction ngắn, set idle_in_transaction_session_timeout.

**Flashcard 8:**
- **Q:** SELECT FOR UPDATE vs Serializable — khi nào dùng cái nào?
- **A:** FOR UPDATE: pessimistic lock, application phải biết mình cần lock gì. Throughput cao dưới low contention, nhưng có thể deadlock. Serializable: optimistic, PG tự detect conflict, application đơn giản hơn, nhưng retry rate cao dưới high contention. Rule: conflict rate < 1% → Serializable; > 10% → FOR UPDATE với lock ordering nhất quán.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 7 ý chính

1. **MVCC là foundation của PostgreSQL concurrency:** reader không block writer, writer không block reader. Mỗi tuple có xmin (creator XID) và xmax (deleter XID), tạo version chain khi UPDATE.

2. **Snapshot (xmin, xmax, xip_list) quyết định tuple visibility.** Isolation level khác nhau chỉ khác ở thời điểm lấy snapshot: Read Committed lấy mỗi statement, Repeatable Read và Serializable lấy đầu transaction.

3. **XID wraparound là existential threat:** 32-bit XID wrap sau ~2 tỷ transaction, gây data corruption. VACUUM FREEZE ngăn chặn bằng cách đổi xmin tuple cũ thành FrozenTransactionId (2). Monitor `age(datfrozenxid)`, cảnh báo sớm ở 1.5 tỷ.

4. **SSI (Serializable Snapshot Isolation) ngăn tất cả anomaly** (dirty read, non-repeatable read, phantom read, write skew) bằng cách track read-write dependency và abort transaction tạo cycle. Chi phí: 3-10% throughput, 1-15% retry rate.

5. **Lock Manager có 3 tầng:** heavyweight lock (table/row, có thể deadlock), lightweight lock (internal structure, không deadlock), advisory lock (application-managed). Lock mode compatibility matrix quyết định lệnh nào block lệnh nào.

6. **Failure mode phổ biến:** autovacuum quá conservative (table bloat), long-running transaction (ngăn VACUUM), prepared transaction leak (giữ XID), lock contention (hot row), Serializable retry rate cao (read-write conflict).

7. **Staff-level insight:** isolation level là architectural decision, không phải configuration. Đo conflict hotspot trước, partition data để giảm contention, gradual rollout với metric rõ ràng. Default = Serializable cho financial system; Read Committed + SELECT FOR UPDATE cho most OLTP.

### Completion criteria (đạt bài)

- [ ] Giải thích được MVCC và snapshot visibility rule bằng chính pageinspect output của mình (Lab 64.1).
- [ ] Truy vết được lifecycle XID từ BEGIN đến FREEZE; tính được khoảng cách XID tới wraparound.
- [ ] Giải thích được tại sao Read Committed không chặn lost update, và cái giá của Serializable (retry rate, throughput).
- [ ] Tạo được deadlock, đọc được wait-for graph từ `pg_locks`/`pg_stat_activity` (Lab 64.3).
- [ ] Đề xuất được autovacuum config cho table 100M rows và giải thích tại sao scale_factor mặc định sai.
- [ ] Thiết kế được concurrency strategy (isolation level + lock/optimistic + partition) cho bài toán banking có justification bằng số liệu (Câu 11).

### Liên hệ bài trước/sau

- **Bài trước — lesson_63 (PostgreSQL Storage & Data Layout):** data page, TOAST, index layout — bài này thêm chiều *time* (nhiều version) và *concurrency* (visibility) lên cùng cấu trúc đó. HOT update (5.2) phụ thuộc trực tiếp vào page layout đã học ở 63.
- **Bài sau — lesson_65 (PostgreSQL WAL & Recovery):** mọi thay đổi tuple (INSERT/UPDATE/DELETE) đều được ghi vào WAL trước khi commit — đó là durability. MVCC trả lời "ai thấy gì"; WAL trả lời "điều gì đã persist sau crash". Crash recovery cũng phải tôn trọng snapshot: transaction abort sau crash sẽ bị rollback trong WAL replay, và tuple của nó sẽ bị mark abort trong clog — visibility rule ở bài 64 vẫn đúng sau khi database hồi sinh.
