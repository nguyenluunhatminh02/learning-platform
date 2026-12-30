# Lesson 68 — Database Internals: InnoDB Crash Recovery & Replication — Redo Log, Binlog, Group Commit, Semi-Sync Replication

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_67 (InnoDB Concurrency) | Bài sau: không có (cuối chương)**

> *"Ghi 'thành công' ra client đã có nghĩa bytes nằm bền trên ổ đĩa — hay chỉ nằm trong RAM của OS/DB?"*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. **Mô tả chính xác vòng đời 1 transaction commit** qua Redo Log buffer → log file → fsync → checkpoint, và phân biệt vai trò **Redo Log (durability) / Undo Log (rollback + MVCC) / Binlog (replication + PITR)** — được gọi là "2 log problem".
2. **Giải thích 3 phase crash recovery**: scan redo từ checkpoint LSN → apply redo → undo rollback, và tính được ảnh hưởng của LSN / redo capacity đến recovery time.
3. **Phân tích Group Commit 3 stage** (FLUSH / SYNC / COMMIT, `LOCK_log`) và đọc được `Binlog_group_commit_stats`.
4. **Phân biệt semi-sync `after_commit` / `after_sync` / ACK flow**, timeout → async fallback, flow control `wait_for_slave_count`.
5. **Chọn được combo durability an toàn** (`innodb_flush_log_at_trx_commit=1` + `sync_binlog=1` + semisync `after_sync`) kèm số liệu latency thực tế.
6. **Thiết kế DR playbook**: GTID, PITR bằng `mysqlbinlog`, replica promotion.

**Completion criteria:** học viên giải thích được tại sao commit "thành công" vẫn có thể mất, tính được commit-latency matrix, và thiết kế được cluster semi-sync 3 node đúng.

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: Flash-sale 0h — 1,843 đơn ma

Đúng 00:00, flash-sale của một sàn TMĐT lớn bắt đầu. Primary MySQL gánh toàn bộ traffic ghi: **12,000 đơn thanh toán trong 5 phút**, mỗi đơn trả client `{"status":"success","order_id":...}`. Application vui vẻ, dashboard sáng xanh.

Đúng 00:03, primary chết — sự kiện power/VM panic (theo journal của hypervisor: `VM panicked at 00:03:14`). 8 phút sau (00:11), on-call promote replica lên primary. Customer support bắt đầu gọi: hàng nghìn khách nói "đã trừ tiền nhưng không thấy đơn".

Đội kỹ thuật đối chiếu: **1,843 đơn đã trả response OK cho client không tồn tại trên hệ thống mới.** Hoặc ngược lại — sau crash, có những row "đã commit" biến mất vì redo chưa kịp fsync xuống ổ đĩa.

### Ba câu hỏi Socratic mở bài

- **"Ghi 'thành công' ra client đã có nghĩa bytes nằm bền trên ổ đĩa — hay chỉ nằm trong RAM của OS/DB?"**
- Client nhận HTTP 200 nghĩa là gì về mặt durability — ai cam kết, cam kết bằng gì?
- Làm sao biết được config hiện tại đang mở "cửa sổ mất dữ liệu" lớn bao nhiêu giây / bao nhiêu giao dịch?

### Điểm mấu chốt

**Commit acknowledgement ≠ durability.** Durability được quyết định bởi **fsync order của redo + binlog**, và semi-sync chỉ an toàn bằng **round-trip ACK đầu tiên** (ACK phải về trước khi primary trả client). Nếu primary trả OK khi bytes mới nằm trong OS page cache, thì power cut = mất data dù client đã "thành công".

### Bảng ma trận "tín hiệu" mở bài

| `flush_log_at_trx_commit` | `sync_binlog` | Semi-sync | Cửa sổ mất dữ liệu |
|---|---|---|---|
| 0 | 0 | OFF | ~1s (OS crash: toàn bộ commit trong cửa sổ) |
| 1 | 0 | OFF | redo bền, binlog mất → PITR hụt |
| 1 | 1 | OFF | single-node strongest; replica vẫn có thể thiếu |
| 1 | 1 | after_sync | RPO≈0 (nếu replica sống và ACK về) |
| 1 | 1 | after_commit | có window mất ACK (legacy — tránh dùng) |

**Roadmap giải quyết:** vòng đời commit + 2 log problem (PART 4–5.1) → crash recovery 3 phase (5.2) → group commit (5.4) → semi-sync (5.5) → labs (PART 10) → case study "1,843 đơn ma" (PART 11).

**Nối bài trước (lesson 67 — InnoDB Concurrency):** lock, MVCC, deadlock đã được học — giờ ta bảo vệ lớp trên cùng: khi hệ thống "chết" (crash), concurrency config còn lại gì? Đó là durability: redo, fsync, ACK.

---

## PART 3 — Runnable Code First

### Code 1 — MySQL 8.0 thật: measure commit-latency matrix

```sql
-- setup.sql — MySQL 8.0/InnoDB
CREATE DATABASE lab68; USE lab68;
CREATE TABLE accounts(
  id INT PRIMARY KEY AUTO_INCREMENT,
  balance DECIMAL(15,2)
) ENGINE=InnoDB;
INSERT INTO accounts(balance) VALUES (1000000);

SET GLOBAL innodb_flush_log_at_trx_commit = 1;  -- sẽ đổi 0/1/2 giữa các lượt
SET GLOBAL sync_binlog = 1;                     -- sẽ đổi 0/1/N
SHOW GLOBAL STATUS LIKE 'Binlog_group_commit_stats';
```

```python
# bench_commit.py — chạy thật với mysql-connector-python
import time, statistics, mysql.connector

def bench(flush, sync, n=500):
    cn = mysql.connector.connect(host="127.0.0.1", user="root", database="lab68")
    cn.cursor().execute(f"SET GLOBAL innodb_flush_log_at_trx_commit={flush}")
    cn.cursor().execute(f"SET GLOBAL sync_binlog={sync}")
    lat = []
    for i in range(n):
        cur = cn.cursor(); cur.execute("START TRANSACTION")
        cur.execute("UPDATE accounts SET balance=balance-1 WHERE id=1")
        t0 = time.perf_counter_ns(); cn.commit(); lat.append((time.perf_counter_ns()-t0)/1e6)
    lat.sort()
    print(f"flush={flush} sync={sync} p50={lat[n//2]:.3f}ms p99={lat[int(n*0.99)]:.3f}ms")
    cn.close()

for f, s in [(0,0),(1,0),(1,1),(2,1)]:
    bench(f, s)
```

**Cách chạy:**

```bash
docker run -d --name mysql68 -e MYSQL_ROOT_PASSWORD=p -p 3306:3306 mysql:8.0
pip install mysql-connector-python
mysql -uroot -p < setup.sql
python bench_commit.py
```

**Expected output (máy dev 4 vCPU, InnoDB redo 512MB, disk NVMe):**

```
flush=0 sync=0 p50=0.031ms p99=0.120ms
flush=1 sync=0 p50=0.612ms p99=2.104ms
flush=1 sync=1 p50=1.842ms p99=6.017ms
flush=2 sync=1 p50=0.405ms p99=1.530ms
```

**Giải thích:**
- Mỗi `fsync` = 1 round-trip xuống disk (~0.5–2ms trên NVMe, ~5–10ms trên HDD/VM disk chậm).
- `flush=1,sync=1` = 2 fsync/commit (redo + binlog) → p50 ≈ 1.8ms — chậm hơn `flush=0,sync=0` **≥ 10×**.
- `flush=2` chỉ fsync khi process chết (OS còn sống → data vẫn flush sau ~1s) nên nhanh hơn nhưng mất durability khi OS crash.

### Code 2 — Java 17: Group Commit observer

```java
// GroupCommitProbe.java — đọc stats group commit trước/sau 2000 transaction song song
import java.sql.*; import java.util.concurrent.*;

public class GroupCommitProbe {
    static final String URL = "jdbc:mysql://127.0.0.1:3306/lab68?rewriteBatchedStatements=true";

    public static void main(String[] a) throws Exception {
        try (Connection c = DriverManager.getConnection(URL, "root", "p");
             Statement st = c.createStatement()) {
            long before = status(st, "Binlog_group_commit_stats");
            ExecutorService pool = Executors.newFixedThreadPool(8);
            for (int t = 0; t < 8; t++) pool.submit(() -> {
                try (Connection cc = DriverManager.getConnection(URL, "root", "p")) {
                    for (int i = 0; i < 250; i++) {
                        cc.setAutoCommit(false);
                        try (PreparedStatement ps = cc.prepareStatement(
                                "INSERT INTO accounts(balance) VALUES (?)")) {
                            ps.setDecimal(1, new java.math.BigDecimal("1"));
                            ps.addBatch();
                            ps.executeBatch();
                        }
                        cc.commit();   // 8 thread × 250 commit = 2000 commit
                    }
                } catch (SQLException e) { throw new RuntimeException(e); }
            });
            pool.shutdown(); pool.awaitTermination(2, TimeUnit.MINUTES);
            long after = status(st, "Binlog_group_commit_stats");
            System.out.printf("commits grouped: delta=%d (2000 commit gộp thành N group)%n",
                              after - before);
        }
    }

    static long status(Statement s, String k) throws SQLException {
        try (ResultSet r = s.executeQuery("SHOW GLOBAL STATUS LIKE '" + k + "'")) {
            r.next(); return r.getLong(2);
        }
    }
}
```

**Cách chạy:**

```bash
# mysql-connector-j-8.x.jar trong classpath
javac GroupCommitProbe.java
java -cp .:mysql-connector-j-8.3.0.jar GroupCommitProbe
```

**Expected output:**

```
commits grouped: delta=287 (2000 commit gộp thành 287 group)
```

**Giải thích:** 2000 commit gộp thành vài trăm group — mỗi group **1 fsync chung** cho binlog. Nếu không có group commit, 2000 commit = 2000 fsync → disk là bottleneck ngay. `Binlog_group_commit_stats` chính là proof đếm được.

### Code 3 — Python: MiniWAL crash-recovery simulator (không cần MySQL)

```python
# mini_wal.py — WAL + fsync + crash injection + recovery replay
import os, json, struct

LOG = "/tmp/lab68_wal.log"

class MiniWAL:
    def __init__(self, path=LOG):
        self.path = path
        self.lsn = os.path.getsize(path) if os.path.exists(path) else 0

    def append(self, txn_id, kv):
        # record = [len][txn_id][COMMIT?][payload]
        payload = json.dumps(kv).encode()
        rec = struct.pack(">IQ?", len(payload) + 13, txn_id, False) + payload
        with open(self.path, "ab") as f:
            f.write(rec); f.flush(); os.fsync(f.fileno())   # fsync = durability thật
        self.lsn += len(rec)

    def commit_marker(self, txn_id):
        rec = struct.pack(">IQ?", 13, txn_id, True)
        with open(self.path, "ab") as f:
            f.write(rec); f.flush(); os.fsync(f.fileno())

def recover(path=LOG):
    committed, table = set(), {}
    if not os.path.exists(path):
        return table
    with open(path, "rb") as f:
        while (hdr := f.read(13)):
            if len(hdr) < 13:
                break                       # record bị cắt = chưa commit
            size, txn, is_commit = struct.unpack(">IQ?", hdr)
            body = f.read(size - 13)
            if len(body) < size - 13:
                break                       # partial write -> bỏ
            if is_commit:
                committed.add(txn)
            else:
                table[txn] = json.loads(body)
    return {k: v for t, kv in table.items() if t in committed for k, v in kv.items()}

if __name__ == "__main__":
    if os.path.exists(LOG): os.remove(LOG)
    w = MiniWAL()
    w.append(1, {"acct": 1, "bal": 99}); w.commit_marker(1)
    w.append(2, {"acct": 2, "bal": 88}); w.commit_marker(2)
    w.append(3, {"acct": 3, "bal": 77})          # crash TRƯỚC commit marker
    # os.kill(os.getpid(), 9)  # dòng này mô phỏng crash — chạy thử thì uncomment
    print("after crash:", recover())
```

**Expected output:**

```
after crash: {'acct': 1, 'bal': 99, 'acct': 2, 'bal': 88}
```

(khóa bị trùng nên thực tế dict ghi đè — dùng `{"txn1": {...}}` nếu muốn minh họa rõ 2 txn; điểm mấu chốt: **txn 3 vắng mặt**)

**Giải thích:** recovery chỉ replay transaction có commit marker. Đây là hình mô hình hóa chính xác redo-log recovery của InnoDB: record bị cắt (partial write) bị bỏ, txn thiếu commit marker bị loại — đúng ACID.

---

## PART 4 — First Principles

### WAL — Write-Ahead Logging

Thiết kế cốt lõi: **ghi tuần tự (append sequential) thay vì random page write**. Thay vì 100 page random write (100 seek), ta ghi 1 record sequential rồi fsync 1 lần, rồi flush page khi rảnh. Đây là lý do mọi DB (InnoDB, PostgreSQL, Oracle, LevelDB) đều có WAL.

### Ordering bất biến (invariants)

1. **Data page flush chỉ được phép khi LSN của page ≤ checkpoint LSN** — nếu flush page có LSN cũ hơn checkpoint thì recovery sẽ không còn redo để rebuild nó.
2. **Redo phải fsync trước khi commit ACK** — nếu trả client OK trước khi fsync, power cut = ACK nói dối.
3. **Commit marker (binlog/XID) phải là quyết định cuối** — không có marker = transaction không tồn tại, bất kể data đã ghi bao nhiêu.

### Nguyên lý "2 log problem"

InnoDB có **redo log** (theo LSN, physical, idempotent) và server có **binlog** (theo Xid/event, logical). Hai log phải thống nhất — nếu crash giữa lúc ghi 2 log, ta phải biết transaction "đã xảy ra" hay "chưa". Giải pháp của MySQL: **2PC nội bộ** —

1. InnoDB **prepare** transaction (ghi redo + đánh dấu prepared);
2. Server ghi **binlog**;
3. InnoDB **commit** (ghi commit record).

Crash giữa 2 phase → XA recovery: nếu thấy prepared + Xid trong binlog → commit; nếu chưa thấy binlog → rollback. Đây là "2 log problem" được giải bằng XA-like protocol.

### Câu hỏi nền cuối cùng

**Durability cuối cùng là `fsync(2)`** — mọi thứ bên trên (log buffer, group commit, write-back cache) là cách tối ưu để **fsync ít lần nhất có thể** mà vẫn giữ đúng invariant. Không có fsync thì không có durability — chỉ có ảo tưởng.

---

## PART 5 — Deep Technical Exploration

### 5.1 Redo Log cấu trúc

- **File:** trước 8.0.30 là `ib_logfile0/1`; từ 8.0.30+ chuyển vào `#innodb_redo/`, dung lượng điều khiển bởi `innodb_redo_log_capacity` (default online 100MB–100MB resize được).
- **Record types:** `mlog_1byte`, `mlog_2bytes`, `mlog_rec_insert`, `mlog_rec_update`, `mlog_page_create`… — mỗi record mang theo page id + LSN + payload minimal để replay.
- **LSN:** monotonic 8-byte (Log Sequence Number) — mọi tiến trình (checkpoint, recovery, dump) đều so sánh bằng LSN.
- **Log buffer:** `innodb_log_buffer_size` default 16MB — ghi vào RAM trước, flush ra file theo policy.
- **Flush policy:** thread flush khi **10% buffer đầy** hoặc **1 checkpoint yêu cầu** — nên commit nhỏ thường không tự fsync ngay, đó là chỗ group commit gộp.
- **Checkpoint:** adaptive checkpoint (checkpoint không nhảy 1 lần lớn mà tiến từng bước). **Recovery time ∝ số redo từ checkpoint gần nhất nhất** — không ∝ tổng DB size.

### 5.2 Crash recovery 3 phase chi tiết

- **Phase 1 — Redo scan:** quét redo từ checkpoint LSN gần nhất, dựng lại dirty page list, nhận diện XA prepare/commit (Xid trong binlog hay prepared flag).
- **Phase 2 — Apply redo:** apply physical redo vào page. **Redo là idempotent** — apply nhiều lần không sao vì mỗi record có page LSN, page cũ hơn record mới thì apply, page đã mới hơn thì bỏ qua.
- **Phase 3 — Undo rollback:** với txn thiếu commit marker (không có Xid tương ứng), rollback bằng **undo log** còn trên disk — undo cũng theo LSN, cũng được replay nếu cần.

**Công thức ước tính:** `recovery_time ≈ redo_since_checkpoint / fsync_or_write_throughput`. Giữ checkpoint age nhỏ (redo capacity đủ lớn + disk đủ nhanh) → recovery vài giây. Checkpoint không tiến được → recovery 20 phút (xem F5).

### 5.3 Binlog & 2PC

- **Event format:** `QUERY_EVENT`, `ROWS_EVENT` (row-based — default), `XID_EVENT` (commit), `GTID_EVENT`.
- **MTS parallel apply:** `binlog_transaction_dependency_tracking=LOGICAL_CLOCK` — replica áp dụng song song các txn không conflict theo logical clock.
- **GTID:** `mysqld.1:1–…` — mỗi txn 1 ID duy nhất toàn cluster → failover/promote không cần đoán binlog position, `CHANGE REPLICATION SOURCE TO ... AUTO_POSITION=1`.
- **`order_commits=1`:** commit theo đúng thứ tự (an toàn, chậm hơn); `=0` cho phép commit out-of-order (nhanh hơn, cần cẩn thận với phụ thuộc).

### 5.4 Group Commit 3 stage

1. **FLUSH stage:** ghi binlog ra OS cache — **gộp nhiều transaction thành 1 write**.
2. **SYNC stage:** **1 fsync chung** cho tất cả transaction đang chờ trong group.
3. **COMMIT stage:** InnoDB release lock, apply commit, trả client.

- **Điều kiện gộp:** thread đến trong lúc `LOCK_log` đang giữ → xếp hàng vào group hiện tại.
- **`Binlog_group_commit_stats`:** đếm số group đã commit → `delta_commits / delta_groups` = kích thước group trung bình.
- **`commit_order=1`:** replica apply đúng thứ tự commit — cần khi có phụ thuộc giữa các txn (FK, unique trong window).

**Bài toán capacity:** nếu group commit gộp 50 txn/fsync → TPS ceiling ≈ 50 × (fsync/s của disk). NVMe ~50k–100k fsync/s (với queue depth) → ceiling hàng triệu TPS về lý thuyết; HDD ~100–200 fsync/s → ceiling ~5k–10k TPS với group 50.

### 5.5 Semi-Sync Replication

- **Plugin:** `rpl_semi_sync_master/replica` (≤8.0.25), từ **8.0.26+: `rpl_semi_sync_source/replica`** (đổi tên cho đúng thuật ngữ source/replica).
- **Flow:** primary ghi binlog → replica nhận + apply + gửi **ACK** → primary **mới** trả client OK.
- **`after_sync` (default, an toàn):** ACK sau khi fsync binlog (stage SYNC), trước khi InnoDB commit → nếu crash sau ACK, binlog đã bền, replica có event → replay được.
- **`after_commit` (legacy, nguy hiểm):** ACK sau khi InnoDB đã commit → có window: InnoDB commit xong, chưa nhận ACK, primary crash → client chưa nhận OK nhưng data đã commit local; replica chưa có event → khi promote replica, transaction biến mất. **Tránh dùng.**
- **Timeout:** `rpl_semi_sync_master_timeout=10000` (ms) → primary **fallback async âm thầm** (`Rpl_semi_sync_master_status=OFF`), commit OK mà không chờ replica.
- **Flow control:** `rpl_semi_sync_master_wait_for_slave_count=1`, `wait_no_replica=ON` (chờ ít nhất 1 replica trả lời).
- **Monitor:** `SHOW STATUS LIKE 'Rpl_semi_sync%';` — chú ý `Master_status`, `Master_no_wait` (số lần phải bỏ chờ), `Master_wait_sessions`.

### 5.6 Disk nói dối (disk lies)

- **Write-back cache** của SSD/HDD: lệnh `fsync` có thể được controller "nuốt" vào cache có điện — power cut = mất. **FUA (Force Unit Access)** và **flush barrier** là cơ chế bắt cache thực sự ghi.
- `innodb_flush_method=O_DIRECT` bypass page cache của OS — tránh double-buffer, nhưng **vẫn cần fsync** trên cache của controller.
- **Capacitor-backed RAID (BBU):** cache có pin → fsync coi như xong khi data vào cache (an toàn khi mất điện). **RAID không BBU/capacitor:** fsync có thể là no-op giả — cấu hình "an toàn" vẫn mất data.
- Kiểm chứng: `hdparm -W /dev/sdX` (write-caching), SMART, hoặc test power-cut thực tế. Đây là lý do "mọi thứ là fsync" ở PART 4 vẫn có thể bị bypass bởi layer dưới — **phải biết stack của mình**.

---

## PART 6 — Visual Explanation (Mermaid)

### M1 — Commit + Group Commit + Semi-Sync (sequenceDiagram)

```mermaid
sequenceDiagram
    participant C as Client
    participant I as InnoDB (FLUSH/SYNC/COMMIT)
    participant R as Redo Log
    participant B as Binlog
    participant D as Disk (fsync)
    participant P as Replica
    C->>I: COMMIT
    I->>R: append record (LSN)
    Note over I,B: group commit window gộp N txn
    I->>D: fsync redo (1 lần chung)
    I->>B: write events
    I->>D: sync_binlog (1 fsync chung)
    P-->>I: ACK after_sync
    I-->>C: OK (đã durable)
```

### M2 — Crash Recovery 3 phase (flowchart)

```mermaid
flowchart LR
    A[Crash / kill -9] --> B[Phase 1: scan redo từ checkpoint LSN]
    B --> C{Có XA prepare?}
    C -->|commit đã ghi| D[Phase 2: apply redo idempotent]
    C -->|chưa commit| D
    D --> E[Phase 3: undo rollback txn thiếu commit marker]
    E --> F[InnoDB online]
```

### M3 — Semi-Sync state machine

```mermaid
stateDiagram-v2
    [*] --> NORMAL
    NORMAL --> WAIT_ACK: commit, chờ ACK replica
    WAIT_ACK --> NORMAL: ACK về (trước timeout)
    WAIT_ACK --> ASYNC_FALLBACK: timeout 10s
    ASYNC_FALLBACK --> NORMAL: replica hồi, plugin re-enable
    note right of ASYNC_FALLBACK
      Master_status=OFF
      Master_no_wait tăng
      commit OK không chờ — RPO>0
    end note
```

---

## PART 7 — Real-World Engineering

### Recipe production MySQL 8.0 HA

```ini
# my.cnf — durability + HA
[mysqld]
# --- durability ---
innodb_flush_log_at_trx_commit = 1
sync_binlog = 1
innodb_redo_log_capacity = 2147483648   # 2GB — tính từ peak TPS × 1s redo/tick
innodb_flush_method = O_DIRECT

# --- replication ---
binlog_format = ROW
log_replica_updates = ON
gtid_mode = ON
enforce_gtid_consistency = ON
binlog_transaction_dependency_tracking = LOGICAL_CLOCK
slave_parallel_type = LOGICAL_CLOCK
slave_parallel_workers = 8
slave_preserve_commit_order = ON        # commit_order=1

# --- semi-sync (sau khi INSTALL PLUGIN) ---
# rpl_semi_sync_source_enabled = ON
# rpl_semi_sync_source_timeout = 10000
# rpl_semi_sync_source_wait_for_slave_count = 1
# rpl_semi_sync_source_wait_no_replica = ON
```

**Capacity planning redo:** peak TPS × redo ghi mỗi txn × safety factor ≥ 1s. Ví dụ 5k TPS × 1KB/txn × 1s ≈ 5MB/s → capacity 2GB cho phép checkpoint age hàng phút, recovery < 30s.

### PITR playbook

```bash
# tìm mốc thời gian cần restore
mysqlbinlog --base64-output=DECODE-ROWS -v binlog.000123 | grep -A5 "UPDATE orders"

# apply từ A đến B vào DB đích
mysqlbinlog --start-datetime="2026-12-23 00:00:00" \
            --stop-datetime="2026-12-23 00:03:14" \
            binlog.000123 | mysql -uroot -p target_db

# với GTID: đơn giản hơn
mysqlbinlog --include-gtids='mysqld:1-45213' binlog.000123 | mysql -uroot -p
```

### Monitoring checklist — 5 số liệu

| Số liệu | Ý nghĩa | Alert khi |
|---|---|---|
| `Binlog_group_commit_stats` | số group commit | group ≈ commits → group commit không gộp (disk chậm) |
| `Com_commit` / `Com_insert` ratio | commit pattern | ratio bất thường → app ghi nhiều txn nhỏ |
| `Rpl_semi_sync_master_status` | ON/OFF | **OFF là P1** — đang async âm thầm |
| `Rpl_semi_sync_master_no_wait` | số lần bỏ chờ | tăng đều = replica thường xuyên timeout |
| `Innodb_buffer_pool_pages_flushed` | page flush rate | spike = checkpoint đang đuổi, disk bottleneck |

### Replica lag monitor

```sql
SHOW REPLICA STATUS\G
-- Seconds_Behind_Source: lag theo thời gian
-- Replica_SQL_Running_State: 'Reading event from relay log' vs 'Waiting for ...' (idle)
SHOW STATUS LIKE 'Replica_lag_source';  -- 8.0.x
```

---

## PART 8 — Failure Scenarios (phần quan trọng — "khi nào thì đau")

### F1 — Power loss với `flush=0`

`innodb_flush_log_at_trx_commit=0`: redo ghi vào OS cache, fsync mỗi 1s.
- **OS còn sống** (process crash riêng): data vẫn flush sau ~1s → mất tối đa ~1s commit cuối.
- **OS chết / power loss:** mất **toàn bộ commit trong cửa sổ đó** — client đã nhận 200 OK → mất tiền.
- Đây là lý do "nhanh hơn 60×" của flush=0 là **đổi lấy RPO**, không miễn phí.

### F2 — Semi-sync timeout âm thầm (nguy hiểm nhất)

Replica network jitter 10s → sau `rpl_semi_sync_master_timeout`, primary tự fallback async (`Rpl_semi_sync_master_status=OFF`). Primary crash ngay sau đó → replica promote **thiếu 340 giao dịch**.
- **Alert không kêu** vì đây chỉ là counter tăng (`Master_no_wait`), không phải ERROR.
- **Bài học:** phải alert theo `Rpl_semi_sync_master_status != ON` và `no_wait` rate — không đợi replica lag mới biết.

### F3 — SSD write cache nói dối

fsync no-op trên RAID không có BBU/capacitor → cấu hình "an toàn" (`flush=1, sync=1`) vẫn mất data sau power cut.
- Kiểm chứng: `hdparm -W /dev/sdX` (write-caching ON), firmware RAID vs HBA passthrough.
- **Lesson:** durability là thuộc tính của **toàn bộ stack** (app → MySQL → OS → controller → media), không phải chỉ config MySQL.

### F4 — Disk full trên filesystem chứa binlog

Commit treo hoặc `ERROR 1005 (HY000): Can't write; check disk space`. InnoDB redo **wrap không được** (không ghi đè được logfile cũ vì checkpoint không tiến) → **cả cluster ngừng ghi** (read-only theo `innodb_read_only` fallback hoặc crash loop).
- **Prevention:** alert 80% dung lượng trên mount binlog + redo; `binlog_expire_logs_seconds` + `max_binlog_size` hợp lý.

### F5 — Checkpoint không tiến

Disk chậm / checkpoint age quá lớn / redo capacity quá nhỏ so với traffic ghi → checkpoint bị kẹt, recovery time phình to. Crash lúc đó → **recovery 20 phút**, outage kéo dài thêm.
- Công tắc: `innodb_redo_log_capacity` đủ lớn (peak TPS × 1s+), disk có queue depth, monitor `Innodb_buffer_pool_pages_flushed` rate.

### F6 — Replica MTS out-of-order

`slave_parallel_workers > 1` + `slave_preserve_commit_order=OFF` + row-based replication trên bảng có phụ thuộc (FK, unique constraint trong window) → replica apply sai thứ tự → **replica corrupt** hoặc apply fail.
- **Fix:** `slave_preserve_commit_order=ON` (commit_order=1) khi có phụ thuộc; hoặc giảm workers.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

| Thiết lập | Durability | p50 commit | Khi nào dùng |
|---|---|---|---|
| flush=0, sync=0 | mất commit cuối ~1s hoặc toàn bộ khi OS crash | ~0.03ms | dev/test, cache, log ghi không quan trọng |
| flush=2, sync=1 | giữ nếu process crash, mất nếu OS crash | ~0.4ms | OLAP ghi nặng, chấp nhận 1% loss |
| flush=1, sync=0 | redo bền, binlog mất khi OS crash → PITR hụt | ~0.6ms | replica async, không cần PITR tuyệt đối |
| flush=1, sync=1 | strongest single-node | ~1.8ms | production default khuyến nghị |
| semisync OFF | commit OK nhưng replica có thể thiếu | — | khi RPO=0 không yêu cầu |
| semisync after_commit | ack sau InnoDB commit → window mất ACK | +0.2ms | legacy, tránh dùng |
| semisync after_sync | ack sau sync binlog → replica chắc chắn có event | +0.5–1ms | HA cluster RPO≈0 |
| binlog ROW | đúng từng dòng, an toàn với non-deterministic SQL | +bandwidth | default, replication |
| binlog STATEMENT | compact, nhưng replicate có thể sai | thấp | chỉ khi chắc chắn deterministic |

**Trade-off cốt lõi:** mỗi `fsync` = 1 round-trip disk; mỗi ACK semi-sync = 1 round-trip mạng. **Bạn luôn trả bằng LATENCY cho DURABILITY và FAILOVER-SAFETY.** Không có cấu hình "nhanh mà chắc" — chỉ có vị trí trên ma trận latency × RPO, và phải chọn có chủ đích theo business error budget (nối bài 57).

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 1 — Crash Recovery Simulation (Python, không cần MySQL)

**AC:**
- (a) Script MiniWAL append 3 txn, kill giữa txn thứ 3 (trước commit marker) → chạy `recover()` → kết quả **chỉ chứa 2 txn đã commit**, txn 3 vắng mặt.
- (b) Tạo partial record (cắt file giữa chừng bằng `truncate`) → `recover()` không crash, bỏ record hỏng.
- (c) Replay `recover()` 2 lần → kết quả idempotent (giống hệt nhau).

**Bước:**

```bash
python mini_wal.py          # in 2 txn committed
# mô phỏng crash giữa txn3: thêm dòng os.kill(os.getpid(), 9) trước khi commit_marker(3)
# mô phỏng partial write:
truncate -s 40 /tmp/lab68_wal.log
python -c "import mini_wal; print(mini_wal.recover())"   # không crash
python -c "import mini_wal; a=mini_wal.recover(); b=mini_wal.recover(); print(a==b)"
```

**Đối chiếu output:** txn 3 không có trong recover; partial record bị bỏ; `a==b` → `True`.

### Lab 2 — Commit-Latency Matrix với MySQL 8.0 thật

**AC:**
- (a) Bảng 4 tổ hợp flush×sync có p50/p99; `flush=1,sync=1` chậm hơn `flush=0,sync=0` **≥ 10×**.
- (b) Đọc `Binlog_group_commit_stats` trước/sau 2000 commit → **group count < 2000** (proof group commit gộp).
- (c) Chạy Java `GroupCommitProbe` với 8 thread, ghi lại delta group.
- (d) Viết 1 đoạn giải thích: **1 fsync = bao nhiêu ms trên máy mình** (từ p99 của `flush=1,sync=1`).

**Bước:**

```bash
docker run -d --name mysql68 -e MYSQL_ROOT_PASSWORD=p -p 3306:3306 mysql:8.0
python bench_commit.py
mysql -uroot -p -e "SHOW GLOBAL STATUS LIKE 'Binlog_group_commit_stats';"  # trước
java -cp .:mysql-connector-j-8.3.0.jar GroupCommitProbe
mysql -uroot -p -e "SHOW GLOBAL STATUS LIKE 'Binlog_group_commit_stats';"  # sau
```

**Kết quả kỳ vọng:** p50(1,1) ≥ 10 × p50(0,0); delta group vài trăm (< 2000).

### Lab 3 — Semi-Sync Cluster 2 node (Docker network)

**AC:**
- (a) `INSTALL PLUGIN rpl_semi_sync_master SONAME 'semisync_master.so';` + `SET GLOBAL rpl_semi_sync_master_enabled=1;` trên primary; replica cài `semisync_replica.so` + `rpl_semi_sync_replica_enabled=1`.
- (b) `SHOW STATUS LIKE 'Rpl_semi_sync_master_status'` = `ON`; `Master_no_wait` **không tăng** khi insert 100 row.
- (c) `STOP REPLICA` rồi insert → sau `rpl_semi_sync_master_timeout` ms, `Master_status` = `OFF` và `Master_no_wait` tăng ≥ 1 (minh chứng fallback âm thầm — đúng bài học F2).
- (d) `START REPLICA` → status về `ON`.

**Bước:**

```bash
docker network create net68
docker run -d --name mysql68-primary --network net68 -e MYSQL_ROOT_PASSWORD=p mysql:8.0
docker run -d --name mysql68-replica --network net68 -e MYSQL_ROOT_PASSWORD=p mysql:8.0
# configure GTID + replication giữa 2 node (CHANGE REPLICATION SOURCE TO ... AUTO_POSITION=1)
# rồi chạy các AC (a)–(d) bằng mysql client
```

---

## PART 11 — Staff Engineer Perspective (case study — narrative)

**Case study "1,843 đơn ma" — tường thuật từ logbook của một Staff Engineer.**

Lúc 00:03, power event đánh sập cụm primary; 00:11 on-call promote replica, hệ thống ghi chạy lại, business tạm thở. 00:47 tôi mở laptop, bắt đầu bằng ba truy vấn không lời nào hỏi: LSN cuối cùng trên redo của primary (qua dump file còn sót trong `/var/lib/mysql`), `SHOW MASTER STATUS` (binlog position) trên replica vừa promote, và `SHOW STATUS LIKE 'Rpl_semi_sync%'` trên bản copy cấu hình tôi còn giữ từ lần audit 6 tháng trước. Câu trả lời đến trong 4 phút: `Rpl_semi_sync_master_no_wait = 412`, `Rpl_semi_sync_master_status` lần cuối ghi nhận là OFF, và `sync_binlog = 0` — một lần "tối ưu performance" 6 tháng trước, ticket đóng trong 20 phút, không ai để lại error budget cho data loss. Loss window tính được ngay: mất = TPS × (timeout semisync 10s + cửa sổ async 4s) ≈ 800 × 14 ≈ 11,200 giao dịch có thể — thực tế 1,843 đơn đã "thành công" với client nhưng không có binlog/redo tương ứng trên replica. Phục hồi là hai nhánh song song: PITR từ binlog của primary (`mysqlbinlog --start-datetime/--stop-datetime` quét cửa sổ 00:00–00:03) đổ vào replica promote, cộng một application-level reconcile job đối chiếu payment gateway — vì tiền đã trừ ở bên thứ ba thì không "undo" được bằng SQL, chỉ đối chiếu và bù. Thay đổi cấu hình là sau đó 2 ngày, có số liệu đo trước/sau: `after_sync` + `wait_for_slave_count=1` + `sync_binlog=1` đổi p50 commit từ 0.6ms lên 1.9ms — con số tôi mang đi thuyết phục management rằng "chúng ta trả 1.3ms để không phải trả 1,843 đơn". Runbook 7 bước ra đời: (1) đo p99 trước, (2) đổi config trong giờ thấp điểm, (3) verify `Master_status=ON`, (4) drill `STOP REPLICA` đo fallback, (5) alert `status != ON` thành P1, (6) đo p99 sau, (7) ký error budget với product. Postmortem blameless đóng với 4 hành động SMART: alert semi-sync status (owner: SRE, 7 ngày), audit `sync_binlog` toàn fleet (DBA, 14 ngày), error-budget review cho durability config như review SLO (Staff, mỗi quý), power-cut drill trên staging (SRE, 30 ngày). Câu chuyện này, ở tầng sâu nhất, là câu chuyện của bài 57: **durability config bị "tối ưu" đi mà không ai có error budget cho data-loss** — metric latency xanh, data đỏ, và chỉ một power event mới bắt được sự thật đó.

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Trắc nghiệm (5 câu)

**C1.** Trong ba loại log của InnoDB/MySQL, log nào có vai trò chính là durability (phục hồi sau crash), log nào phục vụ rollback + MVCC, và log nào phục vụ replication + PITR?
A. Redo / Undo / Binlog
B. Undo / Redo / Binlog
C. Binlog / Redo / Undo
D. Redo / Binlog / Undo

**C2.** Với `innodb_flush_log_at_trx_commit=0`, khi **máy chủ mất điện** (OS chết), dữ liệu bị mất là gì?
A. Không mất gì — redo đã ghi ra file
B. Các commit trong cửa sổ ~1s cuối chưa fsync
C. Toàn bộ database
D. Chỉ binlog, redo vẫn còn

**C3.** Điểm khác nhau giữa semi-sync `after_commit` và `after_sync` nằm ở đâu trong timeline ACK?
A. `after_sync` ACK trước khi fsync binlog, `after_commit` ACK sau
B. `after_commit` ACK sau khi InnoDB commit xong, `after_sync` ACK ngay sau khi fsync binlog (trước khi InnoDB commit)
C. Không khác — chỉ khác tên biến hệ thống
D. `after_commit` chờ 2 replica, `after_sync` chờ 1 replica

**C4.** Tại sao thời gian crash recovery phụ thuộc vào checkpoint age chứ không phải tổng kích thước database?
A. Vì InnoDB không đọc database file khi recovery
B. Vì recovery chỉ quét redo từ checkpoint gần nhất đến cuối log — dữ liệu cũ hơn checkpoint đã nằm ổn định trên data file
C. Vì checkpoint age = kích thước database
D. Vì undo log luôn bằng kích thước database

**C5.** Group commit gộp được nhiều transaction thành 1 fsync nhờ cơ chế nào?
A. Mutex trên bảng
B. `LOCK_log` — thread đến trong lúc lock đang giữ thì xếp vào group đang flush/sync
C. Tăng `innodb_log_buffer_size`
D. Bật `sync_binlog=0`

### Câu ngắn (3 câu)

**C6.** Giải thích 2PC giữa redo prepare và binlog commit: tại sao InnoDB phải prepare trước khi ghi binlog, và crash giữa 2 phase được xử lý thế nào?

**C7.** Mô tả các tín hiệu (status/counter) cho thấy cluster semi-sync đã fallback sang async — vì sao tín hiệu đó dễ bị bỏ sót?

**C8.** Vì sao `fsync` trên hệ thống có SSD write-back cache (không BBU/capacitor) không đảm bảo durability sau power cut?

### Tính toán (2 câu)

**C9.** TPS = 2000, mỗi fsync = 0.5ms, `sync_binlog=1` (mỗi commit 2 fsync: redo + binlog). Tính: (i) thời gian fsync tối thiểu mỗi giây, (ii) % thời gian disk-bound nếu 1 fsync/commit không gộp, (iii) từ đó suy ra group commit cần gộp ít nhất bao nhiêu commit/fsync để disk không phải bottleneck?

**C10.** Tính loss window tối đa (số giao dịch) với: TPS = 800, semisync timeout = 10s, cửa sổ async sau timeout trước khi phát hiện = 4s.

### Thiết kế (1 câu)

**C11.** Thiết kế cluster 3 node RPO=0 cho hệ thống thanh toán: cấu hình MySQL đầy đủ (flush/sync/semisync/GTID…), runbook failover, và cách đo/bằng chứng rằng RPO=0 thực sự đạt được. (Rubric: đủ flush/sync/semisync/GTID/alert; không có đáp án mẫu.)

---

## PART 13 — Flashcards (≥5)

**F1 — Redo Log ghi theo thứ tự gì và vì sao?**
Ghi tuần tự (append sequential) theo LSN tăng dần — thay vì random page write, 1 fsync phục vụ được nhiều page, biến chi phí I/O từ O(page) thành O(record).

**F2 — 3 phase crash recovery gồm gì?**
Phase 1: scan redo từ checkpoint LSN (nhận diện prepare/commit); Phase 2: apply redo idempotent; Phase 3: undo rollback các txn thiếu commit marker.

**F3 — `binlog_group_commit_stats` tăng nghĩa là gì?**
Đếm số group commit đã hoàn tất — delta so với số commit thực tế cho biết group commit gộp được bao nhiêu transaction/fsync.

**F4 — `after_sync` an toàn hơn `after_commit` ở điểm nào?**
`after_sync` trả ACK (và client) sau khi binlog đã fsync, trước khi InnoDB commit → nếu crash sau ACK, binlog đã bền, replica có event để replay. `after_commit` ACK sau commit InnoDB → có window mất ACK với replica chưa có event.

**F5 — Làm sao phát hiện semi-sync đang fallback async?**
`SHOW STATUS LIKE 'Rpl_semi_sync_master_status'` = OFF; `Rpl_semi_sync_master_no_wait` tăng; `Master_wait_sessions` = 0 dù có traffic ghi. Phải alert theo status, không đợi replica lag.

**F6 — Checkpoint age quyết định cái gì?**
Quyết định số redo phải replay khi crash → quyết định recovery time. Checkpoint age lớn (redo từ checkpoint cuối lớn) → recovery lâu; không phụ thuộc tổng DB size.

**F7 — `sync_binlog=1` thêm bao nhiêu fsync mỗi commit?**
Thêm 1 fsync cho binlog (tổng 2 fsync/commit khi `flush_log_at_trx_commit=1`) — đây là cái giá ~+1ms cho durability của replication/PITR.

**F8 (bonus) — "2 log problem" là gì?**
Redo (InnoDB, theo LSN) và binlog (server, theo Xid) phải thống nhất — giải quyết bằng prepare → ghi binlog → commit, crash giữa 2 phase do XA recovery quyết định.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt

- **Durability = fsync order:** redo fsync trước ACK; binlog fsync trước ACK nếu cần replication/PITR. Mọi thứ khác là tối ưu để fsync ít lần nhất.
- **Group commit** gộp N commit thành 1 fsync (FLUSH/SYNC/COMMIT, `LOCK_log`) — tăng TPS ceiling nhưng không xóa được fsync.
- **Semi-sync** đổi latency lấy RPO: `after_sync` an toàn, timeout → fallback **âm thầm** là failure mode nguy hiểm nhất.
- **Recovery = 3 phase từ checkpoint:** recovery time ∝ checkpoint age, không ∝ DB size.

### 5 câu "luật bất biến" cần nhớ

1. **ACK ≠ durable nếu chưa fsync.**
2. **Mỗi fsync là 1 round-trip disk.**
3. **Group commit gộp nhưng không xóa được fsync.**
4. **Semi-sync fallback âm thầm là failure mode nguy hiểm nhất.**
5. **Recovery time ∝ checkpoint age.**

### Completion criteria

- Chạy xong **3 lab** (Lab 1 MiniWAL, Lab 2 latency matrix + group commit, Lab 3 semi-sync cluster).
- Giải thích được loss window **1,843 giao dịch** trong case study (flush/sync/semisync sai combination + alert vắng).
- Chọn được config HA đúng cho scenario **RPO=0**: `flush=1` + `sync=1` + semisync `after_sync` + `wait_for_slave_count=1` + GTID + alert `Master_status != ON`.

**Prev:** lesson_67.html (InnoDB Concurrency) — concurrency (lock, MVCC, deadlock) giờ được bảo vệ bằng durability (redo, fsync, ACK).
**Next:** end (cuối chương stage-05).
