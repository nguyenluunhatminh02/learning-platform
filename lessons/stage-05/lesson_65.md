# Lesson 65 — PostgreSQL WAL & Recovery: Write-Ahead Log, Checkpoint, Crash Recovery, Streaming Replication

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_64 (PostgreSQL Performance & Partitioning) | Bài sau: kết thúc Stage 05**

> *"Durability không phải là `COMMIT` trả về — nó là WAL record đã fsync xuống disk. Mọi RDBMS nghiêm túc đều sống chết với điều này."*

---

## PART 1 — Learning Objectives

**Tên bài:** *PostgreSQL WAL & Recovery: Write-Ahead Log, Checkpoint, Crash Recovery, Streaming Replication*
**Module:** Database Internals & Reliability (Stage 5 — Infrastructure & DevOps)
**Tech stack:** PostgreSQL 16 · Docker · psycopg2 (Python) · JDBC (Java 17) · pg_basebackup · pg_waldump
**Estimated time:** 120–150 phút

Khi xong bài này, bạn sẽ:

1. **Hiểu** nguyên lý Write-Ahead Logging (WAL) và lý do tại sao mọi RDBMS nghiêm túc đều dùng nó.
2. **Phân biệt** WAL record, WAL segment, checkpoint và recovery timeline — chỉ ra từng thành phần trên filesystem.
3. **Tự cấu hình** `wal_level`, `max_wal_size`, `checkpoint_timeout`, `synchronous_commit` và giải thích trade-off từng tham số.
4. **Dựng** streaming replication primary–standby từ zero, đo `replay_lag` và hiểu sync vs async.
5. **Chẩn đoán** crash recovery: đọc `pg_wal`, dùng `pg_waldump`, và hiểu khi nào `pg_resetwal` là last resort.
6. **Đánh giá** RPO/RPT trade-off giữa `synchronous_commit = on | remote_write | remote_apply | off`.
7. **Thiết kế** backup strategy kết hợp `pg_basebackup` + WAL archiving (PITR).
8. **Staff-level:** ra quyết định replication topology cho hệ thống multi-region (quorum sync, slot monitoring, pg_rewind).
9. **Tiêu chí hoàn thành:** qua 3 lab + trả lời đúng ≥8/11 câu assessment + nhớ ≥8/10 flashcards.

**Prerequisites:** bài 64 (PostgreSQL Performance & Partitioning), kiến thức transaction/ACID, basic SQL, Docker, Java 17 try-with-resources.

**Liên hệ bài trước/sau:**
- **Bài 64 (Partitioning & Performance)** — partitioning giảm hotspot I/O, nhưng WAL vẫn ghi cho mọi partition. Hiểu WAL để dự đoán WAL volume khi partition-heavy workload.
- **Bài 56 (Stream Processing)** — Kafka log cũng append-only như WAL; cùng nguyên lý "log là source of truth" nhưng Kafka không có ARIES recovery.
- **Bài 62 (Backup & DR strategies)** — PITR trong bài này là nền tảng cho toàn bộ backup strategy; bài 62 nói "lưu gì", bài này nói "WAL lưu gì và replay thế nào".
- **Bài sau:** kết thúc Stage 05 — tổng hợp Infrastructure & DevOps.

**Checklist objectives:**
- [ ] Giải thích được WAL write path bằng sơ đồ
- [ ] Đọc được LSN, phân biệt WAL segment với data file
- [ ] Cấu hình checkpoint không gây IO spike
- [ ] Dựng streaming replication và đo replay_lag
- [ ] Phân biệt 4 chế độ synchronous_commit
- [ ] Thiết kế PITR với archive_command + recovery_target_time

---

## PART 2 — Problem First (mở đầu bằng vấn đề)

### Kịch bản: "Mất điện giữa transaction, dữ liệu có mất không?"

E-commerce **ShopMax** đang cao điểm Flash Sale. Application server gửi transaction:

```sql
BEGIN;
UPDATE inventory SET stock = stock - 1 WHERE product_id = 42;  -- 500ms
UPDATE orders   SET status = 'paid'  WHERE id = 12345;        -- 800ms
COMMIT;  -- ← CHƯA KỊP, mất điện tại đây
```

SSD controller cache còn 32MB dữ liệu chưa flush. Mất điện. Sáng hôm sau, CEO hỏi: **"Khách đã trả tiền, hàng đã trừ kho — dữ liệu có mất không?"**

**Naive approach — ghi thẳng vào data file:**

```
UPDATE inventory  → ghi page 8KB vào data file (random write)
UPDATE orders     → ghi page 8KB vào data file (random write)
COMMIT           → fsync
```

Nếu crash giữa chừng:
- Page `inventory` đã ghi (stock = 49), page `orders` chưa ghi (status chưa đổi) → **inconsistent state**
- Hoặc page bị ghi dở (torn page) → **corrupted**
- Không có bản ghi nào để replay → **mất vĩnh viễn**

**Ba yêu cầu bắt buộc:**

1. **Thứ tự ghi determinist** — biết chính xác cái gì đã ghi, cái gì chưa.
2. **Atomicity cho multi-page changes** — hoặc cả transaction thành công, hoặc không.
3. **Khả năng replay sau crash** — reconstruct state từ log.

**WAL chính là câu trả lời:**

```
COMMIT  →  ghi XACT_COMMIT record vào WAL  →  fsync WAL  →  trả về OK
         (data page được ghi LAZY — sau checkpoint hoặc buffer pool đầy)
```

**Demo problem:** Python script tạo crash giả lập giữa INSERT, quan sát data file vs WAL — code đầy đủ ở PART 3.

**Roadmap giải quyết:** WAL write path (P3) → First Principles (P4) → WAL anatomy + checkpoint + recovery (P5) → Visual (P6) → Replication (P5/P7) → Trade-offs (P9) → Labs (P10) → Staff case (P11).

---

## PART 3 — Runnable Code First (Code chạy được trước lý thuyết)

### Lab 0: Khám phá WAL trong 5 phút

**Cách chạy:** dùng Docker PostgreSQL 16:

```bash
docker run -d --name pg-wal-lab -e POSTGRES_PASSWORD=pass -p 5432:5432 postgres:16
# chờ ~10s cho init
docker exec -it pg-wal-lab psql -U postgres
```

```sql
-- 1. Kiểm tra WAL position hiện tại
SELECT pg_current_wal_lsn(), pg_walfile_name(pg_current_wal_lsn());
-- ví dụ: 0/16F3A28  |  000000010000000000000016

-- 2. Tạo table và quan sát WAL generate
CREATE TABLE wal_demo(id serial PRIMARY KEY, data text);
SELECT pg_current_wal_lsn();  -- LSN trước insert
INSERT INTO wal_demo(data) VALUES ('hello wal');
SELECT pg_current_wal_lsn();  -- LSN sau insert → tăng (vd: 0/16F3B10)

-- 3. Force checkpoint và xem WAL segment
CHECKPOINT;
SELECT name, setting FROM pg_settings
 WHERE name IN ('wal_level','max_wal_size','checkpoint_timeout',
                'checkpoint_completion_target','synchronous_commit');
SELECT * FROM pg_ls_waldir() ORDER BY modification DESC LIMIT 5;

-- 4. Xem WAL content bằng pg_waldump (terminal, không phải psql)
-- docker exec pg-wal-lab pg_waldump -p /var/lib/postgresql/data/pg_wal \
--   -s 0/16F3A28 -e 0/16F3B10
```

**Expected output (minh họa):**

```
 pg_current_wal_lsn |   pg_walfile_name
--------------------+---------------------
 0/16F3A28          | 000000010000000000000016
(1 row)

-- sau INSERT:
 0/16F3B10          | 000000010000000000000016   -- đã tăng 0xE8 bytes

-- pg_waldump:
rmgr: Xact        len (rec):     120  xid: 747  LSN: 0/16F3AE0  prev: 0/16F3A80  xact: 0/16F3A80  desc: COMMIT
rmgr: Heap        len (rec):      54  xid: 747  LSN: 0/16F3AB0  prev: 0/16F3A80  desc: INSERT off 1, blk 0
```

Giải thích: mỗi `INSERT` sinh Heap record + XACT record; LSN (byte offset) tăng monotonic.

### Python: đo WAL generation rate dưới workload

**Cách chạy:**

```bash
pip install psycopg2-binary
python wal_pressure.py
```

```python
# wal_pressure.py — đo WAL generation rate dưới workload
import psycopg2
import time

conn = psycopg2.connect("dbname=postgres user=postgres password=pass host=localhost")
cur = conn.cursor()
cur.execute("CREATE TABLE IF NOT EXISTS wal_pressure(id serial, payload bytea)")
conn.commit()

# Đo LSN trước
cur.execute("SELECT pg_current_wal_lsn()")
start_lsn = cur.fetchone()[0]
t0 = time.time()

# Insert 10k rows, payload ~200 bytes/row
for i in range(10000):
    cur.execute(
        "INSERT INTO wal_pressure(payload) VALUES (%s)",
        (f"row-{i}".encode() * 20,),  # ~100-200 bytes
    )
conn.commit()
elapsed = time.time() - t0

cur.execute("SELECT pg_current_wal_lsn()")
end_lsn = cur.fetchone()[0]
cur.execute("SELECT pg_size_pretty(pg_wal_lsn_diff(%s, %s))", (end_lsn, start_lsn))
wal_size = cur.fetchone()[0]

print(f"10k rows in {elapsed:.2f}s")
print(f"WAL generated: {wal_size}  ({start_lsn} -> {end_lsn})")
print(f"WAL rate: ~{float(wal_size.split()[0]) / elapsed:.2f} MB/s"
      if "MB" in wal_size else f"WAL bytes: {wal_size}, {elapsed:.2f}s")
conn.close()
```

**Expected output (tham khảo — phụ thuộc hardware):**

```
10k rows in 2.31s
WAL generated: 5216 kB  (0/16F3B10 -> 0/1741F3B10)
```

Nhận xét: 10k rows × ~100B payload → WAL ~5MB. WAL volume ≈ data volume + FPI overhead, không phải chỉ payload.

### Java: JDBC + synchronous_commit experiment

```java
// WalSyncExperiment.java — so sánh 4 chế độ synchronous_commit
import java.math.BigDecimal;
import java.sql.*;

public class WalSyncExperiment {
    static final String URL = "jdbc:postgresql://localhost:5432/postgres";
    static final String USER = "postgres";
    static final String PASS = "pass";

    public static void main(String[] args) throws Exception {
        String[] modes = {"on", "remote_write", "remote_apply", "off"};
        for (String mode : modes) {
            try (Connection c = DriverManager.getConnection(URL, USER, PASS)) {
                Statement st = c.createStatement();
                st.execute("CREATE TABLE IF NOT EXISTS orders(id int PRIMARY KEY, total numeric)");
                st.execute("TRUNCATE orders");

                // SET chỉ áp dụng cho session này — JDBC mỗi connection = 1 session
                st.execute("SET synchronous_commit = '" + mode + "'");

                long t0 = System.nanoTime();
                try (PreparedStatement ps = c.prepareStatement(
                        "INSERT INTO orders(id, total) VALUES (?, ?)")) {
                    for (int i = 0; i < 1000; i++) {
                        ps.setInt(1, i);
                        ps.setBigDecimal(2, new BigDecimal("99.99"));
                        ps.addBatch();
                        if (i % 100 == 99) ps.executeBatch();  // 10 commit/loop
                    }
                    ps.executeBatch();
                }
                // Mỗi commit block cho đến khi confirm theo mode
                // (sync: chờ standby; off: chỉ ghi WAL buffer, không fsync ngay)
                long ms = (System.nanoTime() - t0) / 1_000_000;
                System.out.printf("synchronous_commit=%-14s → 1000 rows in %d ms%n", mode, ms);
                st.close();
            }
        }
    }
}
```

**Cách chạy:**

```bash
# jar postgresql:42.7.x trong classpath
javac WalSyncExperiment.java && java -cp .:postgresql-42.7.3.jar WalSyncExperiment
```

**Expected output (1 node, không có standby — các mode gần bằng nhau vì không có remote để chờ; cần 2 node để thấy khác biệt, xem Lab 2):**

```
synchronous_commit=on             → 1000 rows in 84 ms
synchronous_commit=remote_write   → 1000 rows in 81 ms
synchronous_commit=remote_apply   → 1000 rows in 82 ms
synchronous_commit=off            → 1000 rows in 46 ms   ← nhanh nhất vì bỏ fsync
```

Nhận xét `off`: ~40-50% nhanh hơn — đổi lại, crash = mất transaction đã "commit". Các mode remote chỉ khác biệt thực sự khi có standby nối (Lab 2).

### Python: quan sát crash giữa transaction (mô phỏng)

```python
# crash_sim.py — kill process giữa BEGIN..INSERT..(chưa commit)
import psycopg2, subprocess, time

# Tạo table có data đã commit
conn = psycopg2.connect("dbname=postgres user=postgres password=pass host=localhost")
conn.autocommit = True
cur = conn.cursor()
cur.execute("CREATE TABLE IF NOT EXISTS crash_demo(id int PRIMARY KEY, v text)")
cur.execute("DELETE FROM crash_demo")
cur.execute("INSERT INTO crash_demo VALUES (1, 'committed-before-crash')")
conn.close()

# Mở session 2: BEGIN + INSERT nhưng CHƯA commit
conn2 = psycopg2.connect("dbname=postgres user=postgres password=pass host=localhost")
cur2 = conn2.cursor()
cur2.execute("BEGIN")
cur2.execute("INSERT INTO crash_demo VALUES (2, 'uncommitted-should-vanish')")
time.sleep(0.5)

# Giết postgres process (trong Docker)
subprocess.run(["docker", "kill", "-s", "KILL", "pg-wal-lab"])
time.sleep(2)
subprocess.run(["docker", "start", "pg-wal-lab"])
time.sleep(6)  # chờ crash recovery

# Verify
conn3 = psycopg2.connect("dbname=postgres user=postgres password=pass host=localhost")
cur3 = conn3.cursor()
cur3.execute("SELECT id, v FROM crash_demo ORDER BY id")
print("Rows sau crash recovery:", cur3.fetchall())
# Expected: [(1, 'committed-before-crash')]  — id=2 biến mất (undo)
# Log container: LOG:  database system was interrupted; last known up at ...
#                LOG:  redo starting from ...
#                LOG:  redo complete
```

---

## PART 4 — First Principles — Tại sao WAL hoạt động?

### Nguyên lý 1: Sequential I/O rẻ hơn Random I/O ~100–1000x

| Storage | Random 4KB I/O | Sequential 1MB/s stream | Gap |
|---|---|---|---|
| HDD | ~1 MB/s | ~100–150 MB/s | **~100x** |
| SATA SSD | ~50–100 MB/s (IOPS-bound) | ~500 MB/s | **~5-10x** |
| NVMe SSD | ~300–500 MB/s | ~2–3 GB/s | **~5-10x** |

WAL append = sequential write → đạt tối đa throughput disk. Data page update = random write theo vị trí page → IOPS-bound. Đây là lý do gốc rễ: **chuyển work từ random sang sequential**.

### Nguyên lý 2: Append-only log = đơn giản nhất để đạt durability

- Không cần read-modify-write trước khi log.
- Không cần lock page-level để ghi log.
- Idempotent replay: mỗi record mang LSN; page đã có LSN ≥ record LSN → skip (ARIES redo condition).
- Crash ở bất kỳ byte nào → WAL fsync guarantee: mọi byte trước điểm fsync là durable.

### Nguyên lý 3: ARIES recovery algorithm

**ARIES** = *Algorithms for Recovery and Isolation Exploiting Logs* (Mohan et al., IBM, 1992). Ba phase:

1. **Analysis** — quét WAL từ last checkpoint, xác định:
   - Transaction nào in-progress tại crash (đọc XACT_BEGIN chưa có XACT_COMMIT/ABORT)
   - Dirty page table (page nào có thể còn trong buffer pool)
   - REDO point = LSN bắt đầu replay
2. **Redo** — replay mọi WAL record từ REDO point forward, **không phân biệt** committed hay không:
   - Điều kiện idempotent: `page.LSN < record.LSN` → áp dụng; ngược lại đã áp rồi → skip
   - Replay cả thay đổi của transaction sẽ bị undo sau
3. **Undo** — với mỗi transaction chưa commit (từ Analysis): đọc BACKWARD link của log record, rollback từng thay đổi (ghi Compensation Log Record — CLR — để undo không lặp lại nếu crash giữa undo).

**Mermaid — ARIES 3-phase recovery:**

```mermaid
flowchart TD
    A[Crash / power loss] --> B[Postmaster khởi động<br/>đọc pg_control]
    B --> C[Phase 1: ANALYSIS<br/>scan WAL từ last checkpoint<br/>xác định tx in-progress + dirty pages]
    C --> D{REDO point LSN}
    D --> E[Phase 2: REDO<br/>replay mọi record từ redo LSN<br/>idempotent: page LSN < record LSN]
    E --> F[Phase 3: UNDO<br/>rollback tx chưa commit<br/>ghi CLR cho mỗi undo]
    F --> G[Open connections<br/>DB consistent]
```

### Nguyên lý 4: LSN là đồng hồ vật lý của DB

- **LSN (Log Sequence Number)** = byte offset trong WAL stream (vd `0/16F3A28`, dạng `X/Y` = segment X, offset Y).
- Mọi data page mang `pageLSN` = LSN của record cuối cùng sửa page đó.
- Mối quan hệ: `pageLSN ≥ record.LSN` → page đã chứa thay đổi của record.
- LSN dùng cho: replication lag (`replay_lag` = LSN difference), PITR target, pg_rewind divergence detection.

### Nguyên lý 5: Fuzzy checkpoint

Checkpoint **không freeze toàn bộ DB**. Nó chỉ:
1. Ghi một CHECKPOINT record chứa REDO pointer (redo recptr) vào WAL.
2. Đóng dirty buffer pages ra disk (theo `checkpoint_completion_target`).
3. Cập nhật `pg_control` trỏ đến checkpoint mới.

Trong lúc checkpoint chạy, transaction vẫn đọc/ghi bình thường (fuzzy = dữ liệu có thể "nửa vời" nhưng WAL đủ để replay). Kết quả: checkpoint không dừng production.

---

## PART 5 — Deep Technical Exploration

### 5.1 WAL Record Anatomy

Mỗi WAL record có header cố định:

```
Offset  Field          Ý nghĩa
------  -------------  ------------------------------------------
0       xl_tot_len     Tổng chiều dài record (bytes)
4       xl_xid         Transaction ID sở hữu record
8       xl_rmid        Resource Manager ID (Heap, Btree, Xact, ...)
10      xl_info        Loại thay đổi cụ thể trong RM đó
12      xl_prev        LSN của record trước (backward link — cho undo)
20      xl_crc         CRC32 của payload
24      payload        Dữ liệu thay đổi thực sự
```

**Resource Manager tiêu biểu:**

| rmgr | Ví dụ record |
|---|---|
| Heap | HEAP_INSERT, HEAP_UPDATE, HEAP_DELETE, HEAP_NEWPAGE |
| Btree | INSERT, SPLIT, DELETE, VACUUM |
| Xact | XACT_COMMIT, XACT_ABORT, XACT_PREPARE |
| Xlog | CHECKPOINT, CONTINUE_RECORD, SWITCH |
| Standby | STANDBY_SNAPSHOT, RUNNING_XACTS |

**Full-page image (FPI):**

- Khi page bị sửa **lần đầu sau checkpoint** (`pageLSN < lastCheckpointRedoLSN`), WAL ghi **nguyên cả 8KB page** thay vì chỉ delta.
- Lý do: storage hiện đại không guarantee atomic write 8KB. Crash có thể ghi page dở (torn page). FPI cho phép rebuild đúng page từ WAL.
- **Trade-off:** WAL volume tăng **2–5x** tùy workload (đặc biệt sau mỗi checkpoint, mọi hot page bị "re-imaged" 1 lần). `full_page_writes=off` chỉ an toàn khi storage guarantee atomic write (một số SAN/NVMe enterprise).

### 5.2 WAL Segment & Recycling

- **Segment = 16MB** file (mặc định từ `wal_segment_size`).
- Tên file: `timelineID (8 hex) + log (8 hex) + seg (8 hex)` → `000000010000000000000005` = timeline 1, log 0, segment 5.
- Lifecycle: **active** (đang ghi) → **filled** → **recycled** (rename thành segment tương lai, tránh tạo file mới) → **removed** (khi vượt retention).

**Tham số liên quan:**

| Tham số | Vai trò |
|---|---|
| `max_wal_size` (1GB mặc định) | WAL tối đa trước khi force checkpoint. Nhỏ → checkpoint dày → recovery nhanh, IO spike dày đặc |
| `min_wal_size` (80MB) | WAL giữ lại sau checkpoint, tránh shrink-grow liên tục |
| `wal_keep_size` (Postgres 13+) | Giữ thêm N MB WAL cho standby chậm (trước đây là `wal_keep_segments`) |
| `max_slot_wal_keep_size` | Giới hạn WAL mà replication slot giữ — vượt quá thì slot bị INVALIDATION |

### 5.3 Checkpoint Deep Dive

**Trigger:**
1. `checkpoint_timeout` (mặc định **5 phút**) — định kỳ.
2. WAL tích lũy vượt `max_wal_size` (1GB) — ép checkpoint sớm.
3. Manual `CHECKPOINT` hoặc shutdown sạch.

**Quá trình:**
1. Ghi CHECKPOINT record với REDO pointer vào WAL.
2. Flush mọi dirty buffer shared → disk (theo `checkpoint_completion_target = 0.9` → spread I/O over 90% interval, tránh spike).
3. Cập nhật file `pg_control` (một trong 2 copies) trỏ đến checkpoint mới.

**Mermaid — Checkpoint timeline:**

```mermaid
timeline
    title Checkpoint & dirty buffer flush
    section t=0 (checkpoint bắt đầu)
      Ghi CHECKPOINT record + REDO pointer vào WAL
      Bắt đầu flush dirty buffers
    section t=0 → 4.5min (completion_target=0.9)
      Flush đều I/O qua 90% interval : tránh IO spike
      Transaction vẫn đọc/ghi bình thường
    section t=4.5min
      Xong flush : pg_control cập nhật
    section t=5min (checkpoint_timeout)
      Checkpoint kế tiếp bắt đầu
```

**Tuning:**
- `checkpoint_completion_target = 0.9` (mặc định) — giữ.
- `checkpoint_timeout`: tăng lên 10–15 phút nếu recovery time chấp nhận được → ít checkpoint hơn, ít FPI hơn.
- `checkpoint_warning`: log nếu checkpoint xảy ra thường hơn `checkpoint_timeout` → tín hiệu `max_wal_size` quá nhỏ.
- **Checkpoint quá dày** = nhiều FPI + IO spike lặp. **Checkpoint quá thưa** = recovery replay lâu sau crash.

### 5.4 Crash Recovery Walkthrough

Khi postmaster khởi động sau crash:

```
1. Đọc pg_control (2 bản copy, checksum) → lấy:
   - REDO pointer (recptr của last checkpoint)
   - state = in crash recovery
2. Quét WAL từ REDO pointer forward:
   - Phase Analysis: thu thập tx in-progress, dirty pages
   - Phase Redo: replay mọi record (idempotent theo pageLSN)
   - Phase Undo: rollback tx chưa commit (ghi CLR)
3. Ghi log: "redo complete"
4. Mở connections cho client
```

**Log thật cần đọc (Lab 1):**

```
LOG:  database system was interrupted; last known up at 2026-06-01 10:23:45 UTC
LOG:  starting crash recovery
LOG:  database system was not shut down cleanly
LOG:  redo starting from interruption point
LOG:  redo done at 0/16F3B10
LOG:  database system is ready to accept connections
```

- `redo starting from` ← REDO point từ pg_control.
- `redo done at` ← LSN cuối replay. Hai LSN này = phạm vi WAL đã replay.

**Mermaid — Boot sequence:**

```mermaid
flowchart LR
    A[Postmaster start] --> B[Đọc pg_control]
    B --> C{Clean shutdown?}
    C -- no --> D[Crash recovery<br/>Analysis → Redo → Undo]
    C -- yes --> E[Normal startup]
    D --> F[redo done<br/>WAL replay complete]
    F --> E
    E --> G[Accept connections]
```

### 5.5 Streaming Replication

**Data flow:**

```
Primary                          Standby
┌─────────────┐   TCP    ┌──────────────────┐
│ wal_sender  │ ───────→ │ wal_receiver     │
│ (1/process) │  WAL     │ → ghi pg_wal     │
│             │  stream  │ → startup replay  │
│ WAL file    │          │   vào data pages  │
└─────────────┘          └──────────────────┘
```

**Cấu hình bắt buộc:**

```ini
# postgresql.conf (primary)
wal_level = replica              # minimal | replica | logical
max_wal_senders = 10             # số wal_sender process tối đa
max_replication_slots = 10       # số replication slot tối đa
wal_keep_size = 1GB              # giữ WAL cho standby chậm
hot_standby = on                 # standby cho phép read (cho standby)
```

```bash
# pg_hba.conf (primary) — cho phép standby kết nối
host  replication  replicator  10.0.0.0/24  scram-sha-256
```

**Sync modes — `synchronous_commit`:**

| Mode | Standby confirm gì | RPO | Latency penalty |
|---|---|---|---|
| `off` | Không chờ gì (không fsync cả primary) | ~mất data chưa fsync (thường <200ms, có thể mất cả transaction) | 0 (nhanh nhất) |
| `on` (default) | Primary fsync local WAL | 0 (trên primary) | ~1-5ms (fsync) |
| `remote_write` | Standby ghi WAL ra disk | **0** (WAL đã persist ở cả 2 nơi) | +RTT (VD: +2-5ms cross-region) |
| `remote_apply` | Standby apply WAL vào data page | 0 (có thể đọc ngay trên standby) | +RTT + apply time |

**Replication slot:**
- `SELECT pg_create_physical_replication_slot('standby1');` — giữ WAL cho đến khi standby confirm.
- Chống: WAL bị recycle trước khi standby đọc → standby phải re-basebackup.
- Rủi ro: slot giữ WAL vô hạn → **disk full primary** nếu standby chết. Cần `max_slot_wal_keep_size` + monitor.

**Mermaid — Streaming replication topology:**

```mermaid
flowchart TB
    subgraph Primary[Primary - us-east-1]
        P[(Data pages)] --> W1[wal_sender sync]
        P --> W2[wal_sender async]
        P --> AR[WAL archive → S3]
    end
    subgraph SyncSB[Sync Standby - us-west-2]
        W1 -->|TCP| R1[wal_receiver] --> S1[(standby pages<br/>replay_lag ~0)]
    end
    subgraph AsyncSB[Async Standby - eu-west-1]
        W2 -->|TCP| R2[wal_receiver] --> S2[(standby pages<br/>replay_lag > 0)]
    end
    AR --> S3[(S3 archive<br/>PITR)]
    S1 -.->|pg_rewind khi rejoin| P
```

### 5.6 Logical Replication (preview)

- `wal_level = logical` → WAL chứa đủ info để **reconstruct row-level change** (BEGIN/COMMIT + INSERT/UPDATE/DELETE tuples), không chỉ page bytes.
- Model: **Publication** (primary) → **Subscription** (subscriber).
- So sánh:

| | Physical (streaming) | Logical |
|---|---|---|
| Nội dung | byte-level page changes | row-level changes |
| Standby | bit-exact, read-only | có thể chọn table, cross-version, có thể ghi |
| Performance | nhanh hơn | decode CPU cost |
| Dùng khi | HA, read scaling | CDC, partial replication, upgrade |

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1: WAL write path

```mermaid
flowchart LR
    TX[Transaction<br/>INSERT/UPDATE] --> WB[WAL Buffer<br/>shared_buffers ring]
    WB -->|COMMIT: XACT_COMMIT record| WF[WAL Segment file<br/>16MB append-only]
    WF -->|fsync| DISK[(Disk<br/>pg_wal/)]
    DISK -.->|checkpoint sau 5 phút| DP[Data page<br/>random write]
    DP --> DDISK[(Disk<br/>base/)]
    style WF fill:#2d6a4f,color:#fff
    style DISK fill:#2d6a4f,color:#fff
```

Trọng tâm: **COMMIT chỉ fsync WAL**, không đụng data page. Data page ghi lazy.

### Diagram 2: ARIES 3-phase recovery với LSN pointers

```mermaid
flowchart TB
    subgraph WAL[WAL stream]
        R1[REDO point<br/>last checkpoint] --> R2[record ...] --> R3[record ...] --> R4[record cuối<br/>trước crash]
    end
    R1 --> A[Analysis: scan từ REDO point<br/>tx 747 in-progress, tx 748 committed]
    A --> B[Redo: replay R1→R4<br/>idempotent theo pageLSN]
    B --> C[Undo: rollback tx 747<br/>ghi CLR]
    C --> D[Consistent state]
```

### Diagram 3: Checkpoint timeline

```mermaid
gantt
    title Checkpoint với checkpoint_completion_target=0.9
    dateFormat mm:ss
    section WAL
    WAL tích lũy (max_wal_size=1GB)   :a1, 00:00, 05:00
    section Checkpoint
    Ghi CHECKPOINT record              :milestone, 05:00, 0s
    Flush dirty buffers (spread 90%)   :a2, 05:00, 04:30
    Cập nhật pg_control                :milestone, 09:30, 0s
    section WAL mới
    WAL mới tích lũy                   :a3, 10:00, 05:00
```

### Diagram 4: Streaming replication topology (sync + async + slot)

```mermaid
flowchart TB
    APP[Application] --> P[Primary]
    P -->|synchronous_standby_names='ANY 1 (us_west)'| SW[Sync Standby us-west]
    P -->|async| EU[Async Standby eu-west]
    P -->|async| AP[Async Standby ap-south]
    P -->|pg_waldump / pg_stat_replication| MON[Monitoring]
    SW -->|slot: keeps WAL| P
    EU -->|slot| P
```

### Diagram 5: PITR timeline

```mermaid
flowchart LR
    T0[Base backup T0<br/>pg_basebackup] -->|restore| R[Restore cluster]
    W1[WAL archive<br/>T0→T1] --> R
    W2[WAL archive<br/>T1→T2] --> R
    W3[WAL archive<br/>T2→T3] --> R
    R -->|recovery_target_time=T2<br/>restore_command=cp %p /archive/%f| END[DB consistent tại T2<br/>data sau T2 bị cắt bỏ]
```

---

## PART 7 — Real-World Engineering

### Case 1: Fintech payment system — RPO=0 cross-region

- Primary `us-east-1`, sync standby `us-west-2` với `synchronous_commit = remote_apply`.
- Latency penalty: RTT cross-region ~2-5ms/commit — chấp nhận được cho payment (thường đã có queue).
- RPO = 0: mọi commit đã được standby apply, region mất hoàn toàn → không mất transaction nào.
- **Lesson:** remote_apply đảm bảo đọc được ngay trên standby, nhưng remote_write cũng RPO=0 nếu chỉ cần durability (xem PART 11).

### Case 2: Analytics warehouse — WAL volume control

- Batch load 10GB/hour data → WAL cũng ~10GB+ (FPI + undo).
- Tune: `wal_compression = on` (LZ4 default) tiết kiệm **~40% disk** WAL, đổi lại CPU ~2-5%.
- `checkpoint_timeout = 30min`, `max_wal_size = 4GB` — ít checkpoint hơn vì analytical workload không cần recovery time ngắn.
- `synchronous_commit = off` cho load session — data loss ~1 giây cuối chấp nhận được (có thể reload).

### Case 3: SaaS multi-tenant — logical replication

- Mỗi tenant lớn có read replica riêng → logical replication selective theo table.
- Connection pooling (PgBouncer) ở standby, `hot_standby = on`.
- `max_standby_streaming_delay = 30s` — kill query dài trên standby để không bị replay conflict.

### Case 4: Gaming backend — read scaling với hot standby

- 1 write primary + 3 async standbys, `hot_standby=on`.
- Matchmaking query (read) distribute sang standbys.
- Alert: `replay_lag > 500ms` → shift read traffic về primary tạm thời.

### Production tuning checklist

```ini
# WAL & checkpoint
wal_buffers = 64MB              # lớn hơn default 64MB nếu write-heavy
wal_writer_delay = 200ms        # wal_writer flush định kỳ (ms)
checkpoint_timeout = 5min       # 10-15min nếu recovery time OK
max_wal_size = 1GB              # tăng nếu checkpoint dày đặc
checkpoint_completion_target = 0.9  # giữ mặc định
full_page_writes = on           # TẮT CHỈ KHI storage atomic-write
wal_compression = lz4           # nếu CPU nhàn, disk đắt
synchronous_commit = on         # remote_write cho payment HA

# Replication
wal_level = replica             # logical nếu cần CDC
max_wal_senders = 10
max_replication_slots = 10
max_slot_wal_keep_size = 10GB   # tránh slot giữ WAL vô hạn
hot_standby = on
synchronous_standby_names = 'ANY 1 (us_west, eu_west)'
```

---

## PART 8 — Failure Scenarios

### Scenario 1: pg_wal directory đầy

**Triệu chứng:** mọi write bị block, DB chỉ còn read. Log: `could not write to file "%s": No space left on device`.
**Nguyên nhân:** `max_wal_size` quá lớn + replication slot giữ WAL + archive command chậm.
**Fix:**
1. Tăng dung lượng disk (ngay).
2. Kiểm tra `pg_stat_replication_slots` — slot nào `active = f` → drop slot (nếu standby đã chết vĩnh viễn).
3. Tăng `max_wal_size` để checkpoint recycle WAL nhanh hơn (cần đủ disk).
4. Sửa `archive_command` chậm (network share down, S3 credential hết hạn).

### Scenario 2: Standby lag quá xa, replication slot giữ WAL → disk full primary

**Triệu chứng:** `pg_replication_slots` shows slot `restart_lag` lớn, WAL không bị recycle, disk primary lên 100%.
**Fix:**
- `max_slot_wal_keep_size = 10GB` (PostgreSQL 13+) — vượt quá thì slot bị invalid, standby phải re-basebackup.
- Alert ở 70% dung lượng slot đang giữ.
- Monitor: `SELECT slot_name, active, wal_status, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) FROM pg_replication_slots;`

### Scenario 3: Partial page write (torn page)

**Triệu chứng:** corruption checksum sau crash, `found corrupt page` trong log.
**Nguyên nhân:** `full_page_writes = off` trên storage không guarantee atomic write, hoặc storage cache không flush đúng.
**Fix:**
- Giữ `full_page_writes = on` (mặc định).
- Chỉ tắt khi storage enterprise guarantee atomic sector write (hiếm, cần verify vendor doc).
- Checksum bật (`data_checksums = on` — mặc định từ PG 12 cho initdb mới) để phát hiện sớm.

### Scenario 4: Timeline divergence sau failover

**Triệu chứng:** old primary quay lại, không nhận được từ new primary vì timeline 1 ≠ timeline 2.
**Fix:**
- `pg_rewind`: sync old primary thành standby bằng cách quét WAL divergence, chỉ copy page bị lệch — **nhanh** nếu divergence nhỏ.
- `pg_basebackup` lại từ đầu: chắc chắn nhưng **chậm** (copy toàn bộ data).
- `recovery_target_timeline = 'current'` khi restore từ archive.

### Scenario 5: Corrupted pg_control

**Triệu chứng:** `could not locate valid checkpoint record`, DB không boot được.
**Fix (LAST RESORT):**
```bash
# CHỈ khi không còn WAL/basebackup nào khác
pg_resetwal -D /var/lib/postgresql/data
# Mất guarantee về committed data — mọi tx sau checkpoint cuối có thể mất
# pg_resetwal cũng reset xid, có thể gây conflict với data còn lại
```
**Quy tắc Staff:** `pg_resetwal` = mất data. Thử trước: restore từ basebackup + PITR (Lab 3). `pg_resetwal` chỉ khi cả hai đều không có.

---

## PART 9 — Engineering Trade-offs

| Quyết định | Option A | Option B | Trade-off |
|---|---|---|---|
| `synchronous_commit` | `on` / `remote_apply` (RPO=0, latency cao hơn) | `off` (RPO≈200ms+, latency thấp 40-50%) | Durability vs throughput |
| `full_page_writes` | `on` (safe mọi storage) | `off` (cần atomic-write storage, giảm WAL 30-50%) | Safety vs WAL volume |
| `wal_compression` | `on` (giảm IO/disk ~40%, tăng CPU 2-5%) | `off` (raw WAL, ít CPU) | CPU vs IO/disk bound |
| Checkpoint frequency | Aggressive: `max_wal_size` nhỏ, `checkpoint_timeout` ngắn | Lazy: `max_wal_size` lớn, timeout 15-30min | Recovery time vs IO spike/FPI volume |
| Replication mode | Sync `remote_apply` (RPO=0, throughput giảm 30-50%) | Async (throughput cao, RPO>0) | Consistency vs performance |
| Sync scope | `remote_apply` (đọc được ngay) | `remote_write` (chỉ cần WAL persist, latency thấp hơn ~40%) | Read-your-commit vs latency |
| Replication slot | Có (không mất WAL, standby an toàn) | Không (WAL recycle sớm → standby re-basebackup) | Disk usage vs safety |
| Topology quorum | `ANY 2 (a,b,c)` — 1 standby down không block | `FIRST 1` — nhanh hơn nhưng 1 standby = block | Availability vs commit latency |

---

## PART 10 — Hands-on Labs

### Lab 1: Crash Recovery Simulation (30 phút)

**Setup:**

```bash
docker run -d --name pg-crash -e POSTGRES_PASSWORD=pass -p 5433:5432 postgres:16
sleep 10
docker exec -it pg-crash psql -U postgres
```

```sql
CREATE TABLE t(id serial PRIMARY KEY, v text);
INSERT INTO t(v) SELECT 'init-' || g FROM generate_series(1,1000) g;
SELECT pg_current_wal_lsn();
```

**Step 1:** Ghi lại LSN trước batch.

**Step 2:** Mở psql session 2 — BEGIN + INSERT nhưng chưa commit, đồng thời kill:

```sql
-- session 2
BEGIN;
INSERT INTO t(v) VALUES ('uncommitted-should-vanish');
-- giữ transaction mở
```

```bash
# terminal khác — kill -9 postgres process bên trong container
docker exec pg-crash bash -c "kill -9 \$(head -1 /var/lib/postgresql/data/postmaster.pid)"
```

**Step 3:** Khởi động lại, verify:

```bash
docker start pg-crash
sleep 8
docker logs pg-crash 2>&1 | grep -E "interrupted|redo|ready"
docker exec -it pg-crash psql -U postgres -c "SELECT count(*), max(v) FROM t WHERE v LIKE 'uncommitted%';"
docker exec -it pg-crash psql -U postgres -c "SELECT count(*) FROM t;"
```

**Expected:**

```
LOG:  database system was interrupted; last known up at ...
LOG:  redo starting from ...
LOG:  redo done at 0/XXXXXXX
LOG:  database system is ready to accept connections
-- uncommitted count: 0
-- total count: 1000 (init rows còn, row uncommitted biến mất)
```

**Acceptance criteria:**
1. Giải thích được mỗi dòng log (`interrupted`, `redo starting`, `redo done`, `ready`) tương ứng phase nào của ARIES (Analysis/Redo/Undo — `redo done` = xong redo+undo trước khi accept).
2. Chỉ ra được REDO point: `SELECT pg_control_checkpoint()` (cần superuser) hoặc suy ra từ log `redo starting from`.
3. Chứng minh được: committed data còn, uncommitted data mất.

### Lab 2: Streaming Replication Setup (45 phút)

**Setup 2 Docker containers:**

```bash
# Primary
docker network create pgnet
docker run -d --name pg-primary --network pgnet \
  -e POSTGRES_PASSWORD=pass postgres:16
sleep 10

# Cấu hình primary
docker exec pg-primary bash -c "
sed -i 's/#wal_level/wal_level = replica/' /var/lib/postgresql/data/postgresql.conf && \
sed -i 's/#max_wal_senders/max_wal_senders = 10/' /var/lib/postgresql/data/postgresql.conf && \
sed -i 's/#max_replication_slots/max_replication_slots = 10/' /var/lib/postgresql/data/postgresql.conf && \
echo 'host replication replicator 10.0.0.0/8 scram-sha-256' >> /var/lib/postgresql/data/pg_hba.conf"
docker restart pg-primary
sleep 8

# Tạo user replication
docker exec pg-primary psql -U postgres -c \
  "CREATE ROLE replicator LOGIN REPLICATION PASSWORD 'pass';"
```

**Step 1:** Base backup sang standby:

```bash
docker run -d --name pg-standby --network pgnet postgres:16 sleep infinity
docker exec pg-standby pg_basebackup -h pg-primary -U replicator \
  -D /var/lib/postgresql/data -R -X stream
# -R tự tạo standby.signal + primary_conninfo
docker start pg-standby  # nếu stop
```

**Step 2:** Tạo replication slot (trên primary):

```sql
SELECT pg_create_physical_replication_slot('standby1');
```

**Step 3:** Verify:

```sql
-- trên primary
SELECT application_name, state, sync_state, replay_lag
FROM pg_stat_replication;
-- application_name=pg-standby? state=streaming  sync_state=async  replay_lag=00:00:00

-- trên standby
SELECT pg_is_in_recovery();  -- t
SELECT now() - pg_last_xact_replay_timestamp() AS replay_lag;
```

**Step 4:** Load 1000 INSERT/s, đo lag (Python script PART 3 chạy trên primary, query `pg_last_xact_replay_timestamp()` trên standby song song).

**Step 5:** Failover giả lập:

```bash
docker stop pg-primary
docker exec pg-standby psql -U postgres -c "SELECT pg_promote();"
sleep 5
docker exec pg-standby psql -U postgres -c "SELECT pg_is_in_recovery();"  # f
# Verify data mới nhất đã có trên standby
```

**Acceptance criteria:**
1. `pg_stat_replication` trên primary: `state=streaming`, `sync_state=async`.
2. `replay_lag < 100ms` dưới workload 1000 INSERT/s (đo bằng `now() - pg_last_xact_replay_timestamp()`).
3. Sau failover: standby promote thành công, `pg_is_in_recovery() = f`, đọc được data mới nhất (row commit cuối cùng trước khi stop primary).

### Lab 3: PITR — Point-in-Time Recovery (40 phút)

**Setup:**

```bash
mkdir -p /tmp/archive
docker run -d --name pg-pitr -e POSTGRES_PASSWORD=pass \
  -v /tmp/archive:/archive -p 5434:5432 postgres:16
sleep 10
docker exec pg-pitr bash -c "
sed -i 's/#archive_mode = off/archive_mode = on/' /var/lib/postgresql/data/postgresql.conf && \
echo \"archive_command = 'cp %p /archive/%f'\" >> /var/lib/postgresql/data/postgresql.conf"
docker restart pg-pitr
sleep 8
```

**Step 1:** Base backup lúc T0:

```bash
docker exec pg-pitr pg_basebackup -U postgres -D /tmp/backup0 -Ft -z
# ghi lại timestamp
date -u +%Y-%m-%dT%H:%M:%SZ   # T0
```

**Step 2:** Insert data 3 thời điểm:

```sql
-- T1
CREATE TABLE pitr(v text, ts timestamptz DEFAULT now());
INSERT INTO pitr VALUES ('data-T1', now());
SELECT pg_sleep(5);
-- T2
INSERT INTO pitr VALUES ('data-T2', now());
SELECT pg_sleep(5);
-- T3
INSERT INTO pitr VALUES ('data-T3', now());
-- Ghi lại T2 chính xác
SELECT max(ts) FROM pitr WHERE v = 'data-T2';  -- copy kết quả
```

**Step 3:** Restore đến T2:

```bash
docker stop pg-pitr
# Mới cluster từ backup
docker rm pg-pitr
docker run -d --name pg-pitr2 -e POSTGRES_PASSWORD=pass \
  -v /tmp/archive:/archive -v /tmp/backup0:/backup:ro \
  -p 5434:5432 postgres:16
sleep 10
docker stop pg-pitr2
# Copy data từ backup
docker exec pg-pitr2 bash -c "rm -rf /var/lib/postgresql/data/* && tar -xzf /backup/base.tar.gz -C /var/lib/postgresql/data && \
  echo 'restore_command = \"cp /archive/%f %p\"' >> /var/lib/postgresql/data/postgresql.conf && \
  echo \"recovery_target_time = '<T2>'\" >> /var/lib/postgresql/data/postgresql.conf && \
  echo 'recovery_target_action = \"promote\"' >> /var/lib/postgresql/data/postgresql.conf"
docker start pg-pitr2
sleep 15
docker exec pg-pitr2 psql -U postgres -c "SELECT v FROM pitr ORDER BY ts;"
```

**Expected:**

```
   v
--------
 data-T1
 data-T2
-- data-T3 KHÔNG có (đã bị cắt tại T2)
```

**Acceptance criteria:**
1. Recovery thành công đến đúng timestamp T2: `data-T1`, `data-T2` có, `data-T3` không.
2. Giải thích được vai trò của file `.backup` (trong archive: `...backup` file đánh dấu backup start/end LSN — `RECORD START/END LSN`) và `restore_command` (cách fetch WAL từ archive).
3. Giải thích `recovery_target_action = promote` (mở DB cho ghi tiếp sau khi đến target).

---

## PART 11 — Staff Engineer Perspective — Case Study: "Payment Platform Failover Disaster"

### Bối cảnh

Công ty fintech **PayFlow**, GMV 50M USD/tháng. Architecture:

- Primary PostgreSQL 16 ở `us-east-1`.
- 2 sync standby: `us-west-2`, `eu-west-1`.
- `synchronous_commit = remote_apply`, `synchronous_standby_names = 'FIRST 1 (us_west, eu_west)'`.
- Teams: Architecture (4), Platform (8), SRE (5), Compliance (2).

### Sự cố (tháng 11/2024)

`us-east-1` mất network 45 giây (provider incident). Sequence:

1. Sync standbys không nhận WAL → primary **block mọi commit** (`remote_apply` chờ confirm).
2. Queue transaction tích tụ **12,000** (payment API bắt đầu timeout 30s).
3. Network hồi, primary bình thường — nhưng replication slot của `us-west-2` đã bị **INVALIDATION** do `max_slot_wal_keep_size = 1GB` exceeded (WAL generation peak = 800MB/phút → 1GB chỉ chứa ~75 giây).
4. `us-west-2` mất 3.2 giây WAL → **không thể rejoin bằng streaming**, phải `pg_rewind` (hỗn loạn: ai đúng, timeline nào).
5. Trong lúc đó, `eu-west-1` vẫn sống → failover sang `eu-west-1` bằng `pg_promote()` (automation có sẵn) — mất 45s (trong đó 30s chờ user approval runbook).

**Sau sự cố:**
- 0 giao dịch mất (nhờ failover kịp) nhưng 12,000 tx timeout → SLA violation, bồi thường merchant.
- Rà soát: 3 slot stale trong 3 tháng gần đây, không ai alert.
- Compliance: audit failover không có structured log — không chứng minh được RPO=0 cho auditor.

### Điều tra đa-team

- **Architecture:** giữ sync replication cho RPO=0 (compliance yêu cầu "zero data loss cho payment").
- **Platform:** `max_slot_wal_keep_size = 1GB` quá nhỏ cho peak (800MB/phút). Đã thấy warning nhưng không alert.
- **SRE:** không có alert cho `pg_replication_slots.conflict` hay `pg_stat_replication` state ≠ streaming. Grafana dashboard chỉ có CPU/disk.
- **Compliance:** yêu cầu audit trail mọi failover: ai approve, LSN trước/sau, thời gian.

### Quyết định Staff-level

1. **Chuyển `synchronous_commit` từ `remote_apply` → `remote_write`:**
   - Chỉ cần standby **ghi WAL ra disk** (không cần apply vào data page).
   - **RPO vẫn = 0** vì WAL đã persist ở cả 2 nơi — nếu cả primary + standby mất, WAL archive còn.
   - Latency commit giảm **~40%** (bỏ apply time, giữ RTT).
   - Trade-off: standby có thể lag apply vài ms → read-your-commit trên standby không guarantee ngay lập tức. Chấp nhận được vì traffic đọc không cần read-your-commit strict.

2. **Quorum-based sync:**
   ```ini
   synchronous_standby_names = 'ANY 2 (us_west, eu_west, ap_south)'
   ```
   - Thêm standby thứ 3 ở `ap-south` (đã có plan).
   - 1 standby down → primary **vẫn chạy** (cần 2/3 confirm).
   - Khắc phục: 45s network blip → primary không block (vẫn có standby khác confirm).

3. **Tăng `max_slot_wal_keep_size = 10GB` + alert ở 70%** (Prometheus query trên `pg_replication_slots`).

4. **pg_rewind automation** trong runbook, test quarterly bằng chaos engineering (chaos-mesh: network partition 5 phút, verify runbook tự chạy < 8 phút).

5. **WAL shipping to S3** (archive_mode + pgBackRest) cho PITR cross-region — backup tier độc lập với replication.

### Kết quả sau 6 tháng

- 0 data loss events.
- P99 commit latency: **18ms → 11ms** (remote_write + quorum ANY 2 với 3 standby gần).
- Failover time: **45s → 8s** (automated, không chờ approval — pre-approved runbook).
- Compliance audit pass (structured failover log với LSN trước/sau).

### Bài học Staff

1. **RPO=0 không đồng nghĩa `remote_apply`.** `remote_write` cũng RPO=0 nếu WAL persist. Chọn mức confirm phù hợp với yêu cầu đọc, không phải "càng chặt càng tốt".
2. **Quorum sync (`ANY n`) cho phép 1 standby down mà không block primary** — availability và consistency không phải trade-off binary.
3. **Replication slot là safety net nhưng cũng là bomb** nếu không monitor `restart_lag` / `wal_status`. Alert >70% dung lượng.
4. **Runbook phải test bằng chaos engineering**, không phải lý thuyết. Failover 45s → 8s đến từ việc rehearse.
5. **Cross-team incident cần compliance-grade audit trail** từ đầu — không phải事后补.

---

## PART 12 — Assessment (KHÔNG đáp án)

### 12.1 Multiple Choice (5 câu)

1. WAL record nào được ghi ĐẦU TIÊN trong một checkpoint?
   - a) XACT_COMMIT
   - b) CHECKPOINT_REDO
   - c) HEAP_INSERT
   - d) STANDBY_SNAPSHOT

2. Khi `full_page_writes=on`, điều gì xảy ra khi page được sửa lần đầu sau checkpoint?
   - a) Chỉ ghi WAL record bình thường
   - b) Ghi nguyên 8KB page image vào WAL
   - c) Skip WAL cho page đó
   - d) Force checkpoint ngay

3. `synchronous_commit=remote_apply` khác `remote_write` ở điểm nào?
   - a) remote_apply chờ standby apply vào data page, remote_write chỉ chờ standby ghi WAL ra disk
   - b) remote_apply nhanh hơn
   - c) remote_write an toàn hơn cho durability
   - d) Không khác nhau

4. Replication slot có tác dụng gì?
   - a) Tăng tốc replication
   - b) Giữ WAL cho đến khi standby confirm nhận
   - c) Encrypt WAL stream
   - d) Compress WAL

5. Phase nào trong ARIES replay WAL từ redo pointer forward?
   - a) Analysis
   - b) Redo
   - c) Undo
   - d) Checkpoint

### 12.2 Short Answer (3 câu)

1. Giải thích tại sao sequential append của WAL nhanh hơn random write của data page, cả trên HDD lẫn SSD. Kèm con số cụ thể cho từng loại storage.

2. Một standby có `replay_lag = 5s` dưới workload 5000 TPS. Giả sử mỗi transaction sinh trung bình 500 bytes WAL, tính WAL backlog và đề xuất 3 cách giảm lag.

3. So sánh `pg_rewind` và `pg_basebackup` khi re-sync old primary sau failover. Khi nào dùng cái nào?

### 12.3 Essay (2 câu)

1. Thiết kế disaster recovery cho payment system yêu cầu RPO=0, RPT < 10s, hoạt động được khi 1 region mất hoàn toàn. Ngân sách 3 region. Vẽ topology, chọn sync/async cho mỗi standby, giải thích quyết định.

2. "WAL là single point of truth cho durability, nhưng cũng là single point of failure cho replication." Phân tích statement này. Đề xuất kiến trúc giảm risk mà không hy sinh RPO.

### 12.4 Design (1 câu)

Thiết kế hệ thống PostgreSQL cho e-commerce Black Friday: 100k TPS peak, yêu cầu read scaling 10x, zero data loss cho payment, acceptable 5s data loss cho catalog. Vẽ architecture, chỉ rõ WAL config, replication topology, checkpoint tuning, monitoring metrics cần alert.

---

## PART 13 — Flashcards (≥5)

1. **WAL** → Write-Ahead Log: ghi log thay đổi TRƯỚC khi ghi data page, đảm bảo durability và crash recovery.
2. **LSN** → Log Sequence Number: byte offset trong WAL stream, dùng làm "đồng hồ" cho mọi page và record.
3. **Checkpoint** → quá trình flush dirty buffers và ghi REDO pointer, giảm thời gian recovery bằng cách giới hạn WAL cần replay.
4. **FPI (Full Page Image)** → bản sao 8KB page ghi vào WAL khi page bị sửa lần đầu sau checkpoint, chống torn page.
5. **Replication Slot** → cơ chế giữ WAL cho đến khi standby confirm nhận, tránh WAL bị recycle quá sớm.
6. **synchronous_commit** → tham số quyết định mức độ confirm trước khi báo commit OK: `on` | `remote_write` | `remote_apply` | `off`.
7. **ARIES** → thuật toán recovery 3 phase: Analysis (xác định tx in-progress), Redo (replay WAL forward), Undo (rollback tx chưa commit).
8. **pg_rewind** → tool sync old primary sau failover bằng cách replay divergence WAL, thay vì re-basebackup toàn bộ tốn kém.
9. **PITR** → Point-in-Time Recovery: restore base backup + replay WAL đến timestamp cụ thể, phục hồi đến bất kỳ thời điểm nào trong retention.
10. **wal_level** → `minimal` | `replica` | `logical`: quyết định lượng thông tin ghi vào WAL; `logical > replica > minimal` về volume và capability.

---

## PART 14 — Summary

- **WAL là nền tảng durability của PostgreSQL:** sequential append (nhanh hơn random 100-1000x trên HDD), ARIES recovery 3 phase, LSN-based ordering. COMMIT = fsync WAL, không phải fsync data page.
- **Checkpoint giới hạn recovery time nhưng gây IO spike/FPI** — tune `checkpoint_completion_target = 0.9`, `max_wal_size`, `checkpoint_timeout` theo recovery-time requirement.
- **Streaming replication** dùng WAL stream cho HA và read scaling; sync mode (`on`/`remote_write`/`remote_apply`/`off`) quyết định RPO vs latency. `remote_write` = RPO 0 với latency thấp hơn `remote_apply`.
- **Replication slot là safety net nhưng cần monitor** (`max_slot_wal_keep_size`, alert `pg_replication_slots`) để tránh disk full primary.
- **PITR = pg_basebackup + WAL archive + recovery_target_time** — khôi phục đến bất kỳ điểm nào trong retention.
- **Staff-level decisions:** quorum sync (`ANY n`), remote_write vs remote_apply, multi-region topology, pg_rewind automation, chaos-tested runbook, compliance audit trail.
- **Last resort `pg_resetwal` = mất guarantee committed data** — chỉ khi cả basebackup lẫn PITR đều không có.

**Liên hệ tiếp:**
- Bài 62 (Backup & DR) — PITR trong bài này là building block trực tiếp cho backup strategy ở đó.
- Bài 63 (Monitoring) — metrics cần alert từ bài này: `replay_lag`, `pg_stat_replication`, slot `restart_lag`, WAL disk usage.
- **Hết Stage 05** — tổng hợp Infrastructure & DevOps: từ Kubernetes, CI/CD, Terraform, Secrets, Stream Processing, đến PostgreSQL reliability.

---

**Bài tiếp theo:** kết thúc Stage 05 — chuyển sang Stage tiếp theo của chương trình Ultimate Software Engineering Mastery.
