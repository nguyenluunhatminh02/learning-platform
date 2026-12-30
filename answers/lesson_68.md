# Answer Key – Lesson 68: InnoDB Crash Recovery & Replication — Redo Log, Binlog, Group Commit, Semi-Sync

**Stage 05 | Module: Infrastructure & DevOps | Lesson 68 (cuối chương)**
**Nguồn:** `lessons/stage-05/lesson_68.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Log nào durability, log nào rollback+MVCC, log nào replication+PITR?

**Đáp án: A. Redo / Undo / Binlog**

**Giải thích:**
- **Redo Log** — physical, theo LSN, idempotent → phục hồi sau crash (durability). Ghi trước data page (WAL), fsync trước ACK (PART 4–5.1).
- **Undo Log** — giữ phiên bản cũ của row → rollback transaction + cung cấp snapshot cho MVCC (lesson 67 đã học concurrency; undo là mảnh còn lại).
- **Binlog** — logical, theo Xid/event, toàn server (không riêng InnoDB) → replication + PITR (`mysqlbinlog`) (PART 5.3).
- B sai: đảo vai trò redo/undo. C, D sai: binlog không phải durability gốc của InnoDB; undo không phục vụ replication.

---

#### Câu 2 (C2): `flush_log_at_trx_commit=0` + mất điện (OS chết) → mất gì?

**Đáp án: B. Các commit trong cửa sổ ~1s cuối chưa fsync**

**Giải thích:**
- `flush=0`: redo ghi vào **OS page cache**, fsync mỗi ~1s (F1).
- **OS còn sống** (process crash riêng): data vẫn được flush sau ~1s → mất tối đa commit trong ~1s cuối.
- **OS chết / power loss:** mất **toàn bộ commit nằm trong cửa sổ chưa fsync đó** — không phải "toàn bộ database" (C sai), redo đã fsync từ trước vẫn còn (A, D sai).
- Đây là lý do `flush=0` "nhanh hơn 60×" là đổi lấy RPO, không miễn phí.

---

#### Câu 3 (C3): Điểm khác `after_commit` vs `after_sync` nằm ở đâu trong timeline ACK?

**Đáp án: B. `after_commit` ACK sau khi InnoDB commit xong; `after_sync` ACK ngay sau khi fsync binlog (trước khi InnoDB commit)**

**Giải thích:**
- **`after_sync` (default, an toàn):** ACK sau stage SYNC (binlog đã fsync), **trước** InnoDB commit → crash sau ACK: binlog đã bền, replica có event → replay được (PART 5.5).
- **`after_commit` (legacy):** ACK sau InnoDB commit → window: InnoDB commit local xong, chưa nhận ACK, primary crash → client chưa OK nhưng data đã commit; replica chưa có event → promote replica = transaction biến mất. **Tránh dùng.**
- A sai: đảo ngược thứ tự. C sai: khác nhau về semantics durability, không chỉ tên biến. D sai: số replica chờ do `wait_for_slave_count`, không phải điểm phân biệt after_commit/after_sync.

---

#### Câu 4 (C4): Vì sao recovery time phụ thuộc checkpoint age chứ không tổng kích thước DB?

**Đáp án: B. Recovery chỉ quét redo từ checkpoint gần nhất đến cuối log — dữ liệu cũ hơn checkpoint đã nằm ổn định trên data file**

**Giải thích:**
- **Phase 1–2** chỉ scan/apply redo **từ checkpoint LSN gần nhất** → dữ liệu có LSN ≤ checkpoint đã được flush xuống data file, không cần replay (PART 5.2).
- `recovery_time ≈ redo_since_checkpoint / write_throughput` — **∝ checkpoint age, không ∝ DB size** (F5: checkpoint kẹt → recovery 20 phút dù DB có thể không quá lớn).
- A sai: recovery có thể đọc data file khi cần; C sai: checkpoint age ≠ DB size; D sai: undo log không bằng kích thước DB.

---

#### Câu 5 (C5): Group commit gộp được nhiều transaction thành 1 fsync nhờ cơ chế nào?

**Đáp án: B. `LOCK_log` — thread đến trong lúc lock đang giữ thì xếp vào group đang flush/sync**

**Giải thích:**
- 3 stage: **FLUSH** (ghi binlog ra OS cache, gộp write) → **SYNC** (1 fsync chung) → **COMMIT** (release lock, trả client) (PART 5.4).
- Điều kiện gộp: thread đến khi `LOCK_log` đang giữ → vào group hiện tại.
- Proof đếm được: `Binlog_group_commit_stats` — `delta_commits / delta_groups` = kích thước group TB (Lab 2).
- A sai: mutex trên bảng không liên quan; C sai: `log_buffer_size` chỉ tăng vùng đệm, không gộp fsync; D sai: `sync_binlog=0` tắt fsync binlog (mất durability), không tạo group commit.

---

### B. Câu ngắn (3 câu — trả lời 3–6 ý)

#### Câu 6 (C6): Giải thích 2PC giữa redo prepare và binlog commit; crash giữa 2 phase xử lý thế nào?

**Đáp án:**

1. **Vấn đề "2 log problem":** InnoDB redo (LSN, physical) và server binlog (Xid, logical) là hai log độc lập — nếu crash giữa lúc ghi cả hai, ta không biết transaction "đã xảy ra" hay "chưa" (PART 4).
2. **Thứ tự 2PC nội bộ:**
   - **Prepare:** InnoDB ghi redo + đánh dấu transaction *prepared*;
   - **Binlog:** server ghi events (và XID_EVENT) ra binlog;
   - **Commit:** InnoDB ghi commit record.
3. **Tại sao prepare trước:** đánh dấu trong redo rằng "txn này có thể đã/đang commit ở tầng trên" — để recovery phân biệt với txn chưa từng rời đi. Không prepare → crash sau khi ghi binlog nhưng InnoDB chưa commit sẽ không có căn cứ để commit lại.
4. **Crash giữa 2 phase → XA recovery:**
   - Thấy **prepared + Xid tương ứng đã có trong binlog** → **commit** (binlog đã ghi = quyết định xảy ra);
   - Thấy prepared nhưng **chưa có Xid trong binlog** → **rollback** bằng undo.
5. **Kết quả:** mọi txn được phân định đúng một phía — không có "nửa commit", giữ nguyên ACID.

---

#### Câu 7 (C7): Tín hiệu cluster semi-sync đã fallback async — vì sao dễ bị bỏ sót?

**Đáp án:**

**Tín hiệu (SHOW STATUS / counters):**
1. **`Rpl_semi_sync_master_status` = `OFF`** — cờ trạng thái cốt lõi (thay `..._source_status` trên 8.0.26+).
2. **`Rpl_semi_sync_master_no_wait` tăng đều** — số lần primary bỏ chờ ACK (fallback đã xảy ra nhiều lần).
3. **`Master_wait_sessions` ≈ 0** dù có traffic ghi liên tục — không còn session nào đang chờ replica.
4. Phụ trợ: `Master_no_wait` rate trên dashboard; replica lag có thể vẫn "nhỏ" hoặc bình thường.

**Vì sao dễ bị bỏ sót (F2 — nguy hiểm nhất):**
- Fallback **không phải ERROR** — chỉ là counter/cờ đổi trạng thái; log không có sự kiện P0/P1.
- Alert mặc định thường gắn với **replica lag** (`Seconds_Behind_Source`) — nhưng khi fallback, commit vẫn chạy mượt, lag có thể không vượt ngưỡng cho tới khi primary crash.
- Ticket "tối ưu performance" (`sync_binlog=0`, tắt semisync…) có thể đóng mà **không ai để error budget cho data loss** (PART 11 case study).
- **Bài học:** alert bắt buộc `Rpl_semi_sync_master_status != ON` thành **P1** + alert rate của `no_wait` — **không đợi replica lag**.

---

#### Câu 8 (C8): Vì sao fsync trên SSD write-back cache (không BBU/capacitor) không đảm bảo durability sau power cut?

**Đáp án:**

1. **Write-back cache của controller/RAID:** lệnh `fsync` có thể chỉ đẩy data vào **cache có điện của controller** và báo thành công — data chưa thực sự trên media (NAND/disk) (PART 5.6, F3).
2. **Power cut** → cache không có pin/capacitor bị mất điện → **toàn bộ data "đã fsync" biến mất**, dù app/MySQL tin rằng durable.
3. **`innodb_flush_method=O_DIRECT`** bypass page cache của OS (tránh double-buffer) nhưng **vẫn không sửa được** cache layer dưới controller.
4. **Cơ chế bắt cache ghi thật:** **FUA (Force Unit Access)** và **flush barrier** — RAID có **BBU/capacitor** thì fsync coi như an toàn khi mất điện; **không có BBU** thì fsync có thể là no-op giả.
5. **Kiểm chứng stack:** `hdparm -W /dev/sdX` (write-caching), SMART, firmware RAID vs HBA passthrough, power-cut drill trên staging.
6. **Kết luận:** durability là thuộc tính của **toàn bộ stack** (app → MySQL → OS → controller → media), không phải chỉ 2 dòng config MySQL — "mọi thứ là fsync" vẫn có thể bị bypass bởi layer dưới.

---

### C. Tính toán (2 câu)

#### Câu 9 (C9): TPS=2000, 1 fsync=0.5ms, `sync_binlog=1` (2 fsync/commit: redo+binlog)

**Đáp án:**

**(i) Thời gian fsync tối thiểu mỗi giây (không gộp):**
```
fsync/s cần   = 2000 commit/s × 2 fsync/commit = 4000 fsync/s
thời gian/s  = 4000 × 0.5ms = 2000ms = 2 giây fsync cho mỗi 1 giây wall-clock
```
→ **2000ms fsync/giây** (tức 2s việc disk trên 1s thời gian thực — không thể nếu không gộp).

**(ii) % thời gian disk-bound nếu mỗi commit tự fsync (không group commit):**
```
util = 2000ms / 1000ms = 200%
```
→ **200% disk-bound** — disk không bao giờ theo kịp 2000 TPS (nếu hiểu "1 fsync/commit" nghĩa là chỉ 1 fsync: `2000 × 0.5ms = 1000ms → 100%` — vẫn saturate 100%, bottleneck ngay).

**(iii) Group commit cần gộp tối thiểu bao nhiêu commit/fsync:**
```
capacity disk = 1000ms / 0.5ms = 2000 fsync/s
work cần      = 4000 fsync-worth/s
với group size N (N commit chung 1 fsync cho mỗi loại log):
  4000 / N ≤ 2000  →  N ≥ 2
```
→ **Tối thiểu N = 2 commit/group** để disk không bottleneck (util = 100%). Thực tế nên nhắm **N ≥ 4–5** (util ≤ 50%) cho headroom latency spike; bài 5.4 ví dụ N=50 → ceiling ≈ hàng triệu TPS trên NVMe. Nếu chỉ group stage SYNC của binlog mà redo fsync tách riêng, N cần lớn hơn — số liệu Lab 2 (`delta_commits/delta_groups`) là bằng chứng đo được.

---

#### Câu 10 (C10): TPS=800, semisync timeout=10s, cửa sổ async trước khi phát hiện=4s

**Đáp án:**
```
loss window = timeout + cửa sổ async = 10s + 4s = 14s
số giao dịch có thể mất = TPS × window = 800 × 14 = 11,200 giao dịch
```

**Đáp số: ≈ 11,200 giao dịch** (cùng đơn giản với case study PART 11: `800 × 14 ≈ 11,200`; thực tế 1,843 đơn "thành công" biến mất vì đây là **upper bound**, không phải loss thực tế luôn chạm trần).

**Ý nghĩa:** đây là RPO tính được từ config — bằng chứng vì sao fallback âm thầm (F2) phải alert, và vì sao `after_sync` + timeout nhỏ + `wait_for_slave_count=1` là combo bắt buộc cho RPO≈0.

---

### D. Thiết kế (1 câu)

#### Câu 11 (C11): Cluster 3 node RPO=0 cho hệ thống thanh toán — cấu hình, runbook failover, cách đo RPO=0

**Không có đáp án mẫu duy nhất** — chấm theo rubric dưới đây (đúng tinh thần PART 12 + PART 14 completion criteria).

**Rubric C11 (10 điểm):**

| Tiêu chí | Điểm | Yêu cầu tối thiểu |
|---|---|---|
| **Durability config** | 2 | `innodb_flush_log_at_trx_commit=1` + `sync_binlog=1` + `innodb_flush_method=O_DIRECT` + `innodb_redo_log_capacity` đủ (peak TPS × 1s+) |
| **Semi-sync** | 2 | Plugin `rpl_semi_sync_source/replica` (≥8.0.26), **`after_sync`** (default), `wait_for_slave_count=1`, `wait_no_replica=ON`, timeout có chủ đích (vd 5–10s) |
| **GTID + replication** | 1 | `gtid_mode=ON` + `enforce_gtid_consistency=ON`, `binlog_format=ROW`, `AUTO_POSITION=1`, MTS `LOGICAL_CLOCK` + `slave_preserve_commit_order=ON` |
| **Alert (bắt buộc)** | 2 | Alert **P1** khi `Rpl_semi_sync_source_status != ON`; alert `no_wait` rate; alert replica lag; alert disk binlog/redo ≥80% — **không chỉ** alert lag |
| **Runbook failover** | 1 | ≥5 bước: xác nhận semi-sync ON trên source còn sống → chọn replica có GTID set lớn nhất/promote → `STOP/RESET REPLICA` + thay đổi role → verify data (GTID, row count sample) → app cutover + reconcile payment gateway |
| **Bằng chứng RPO=0** | 1 | Drill: `STOP REPLICA` → đo timeout/fallback (như Lab 3c) → crash primary giả → promote → đối chiếu `gtid_executed` / count row / `mysqlbinlog` không có txn thiếu; có log drill định kỳ (power-cut/chaos) + ký error budget |

**Trả lời "đủ điểm" cần nêu được ít nhất:** combo `flush=1 + sync=1 + after_sync + wait_for_slave_count=1 + GTID + alert status!=ON`; vì sao `after_commit` bị loại; loss window nếu bỏ alert (C10); bằng chứng đo được chứ không chỉ "tin tưởng config".

**Mức không đạt:** chỉ nêu `sync_binlog=1` mà thiếu semisync/GTID; có runbook nhưng không có bằng chứng đo (drill/GTID compare); alert chỉ theo replica lag.

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | MiniWAL crash-recovery (Python, không cần MySQL) | **40–50 phút** | Chỉ Python 3 |
| **Lab 2** | Commit-latency matrix + group commit (MySQL 8.0 thật) | **50–70 phút** | Docker MySQL 8.0, mysql-connector-python, JDK + connector-j |
| **Lab 3** | Semi-sync cluster 2 node (Docker network) | **60–90 phút** | Docker, GTID replication cấu hình tay |
| **Tổng 3 lab** | | **150–210 phút** | Khuyến nghị làm đủ 3 (completion criteria); nếu thiếu thời gian: bắt buộc Lab 1 + Lab 3, Lab 2 có thể rút gọn chỉ (a)+(b) |

---

### Lab 68.1 — Crash Recovery Simulation với MiniWAL (40–50 phút)

**Mục tiêu:** Chứng minh recovery chỉ replay txn có commit marker; partial record bị bỏ; replay idempotent — hình mô phỏng đúng redo recovery InnoDB (Code 3, PART 10 Lab 1).

**Gợi ý các bước:**
1. Copy `mini_wal.py` từ PART 3 Code 3 → chạy `python mini_wal.py` → kỳ vọng:
   ```
   after crash: {'txn1': {'acct': 1, 'bal': 99}, 'txn2': {'acct': 2, 'bal': 88}}
   ```
2. **AC (a) — crash trước commit marker:** thêm `os.kill(os.getpid(), 9)` (hoặc chỉ bỏ `commit_marker(3)` như script mẫu) → chạy `recover()` → **txn3 vắng mặt**, chỉ 2 txn committed.
3. **AC (b) — partial record:** `truncate -s 40 /tmp/lab68_wal.log` rồi `python -c "import mini_wal; print(mini_wal.recover())"` → **không crash**, record bị cắt bị bỏ (`len(hdr)<13` hoặc body ngắn → break).
4. **AC (c) — idempotent:** `a=recover(); b=recover(); print(a==b)` → `True`.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Cả (a)(b)(c) chạy đúng expected output, giải thích được vì sao txn3 bị loại (thiếu commit marker) và partial record bị bỏ (header/body không đủ) |
| 3/4 | Đúng (a)+(c), (b) làm được nhưng giải thích chưa tròn |
| 2/4 | Chạy được script nhưng không mô phỏng crash/truncate thật |
| ≤1/4 | Chỉ nộp code copy, không có output chứng minh |

---

### Lab 68.2 — Commit-Latency Matrix + Group Commit với MySQL 8.0 (50–70 phút)

**Mục tiêu:** Đo 4 tổ hợp flush×sync, chứng minh `flush=1,sync=1` ≥10× `flush=0,sync=0`, và group commit thực sự gộp (Code 1 + Code 2, PART 10 Lab 2).

**Gợi ý các bước:**
```bash
docker run -d --name mysql68 -e MYSQL_ROOT_PASSWORD=p -p 3306:3306 mysql:8.0
pip install mysql-connector-python
mysql -uroot -p < setup.sql
python bench_commit.py
```
1. **AC (a):** Bảng 4 combo `(0,0)/(1,0)/(1,1)/(2,1)` có p50/p99; kiểm tra `p50(1,1) ≥ 10 × p50(0,0)`. Tham chiếu máy dev trong bài:
   ```
   flush=0 sync=0 p50=0.031ms p99=0.120ms
   flush=1 sync=0 p50=0.612ms p99=2.104ms
   flush=1 sync=1 p50=1.842ms p99=6.017ms
   flush=2 sync=1 p50=0.405ms p99=1.530ms
   ```
2. **AC (b):** `SHOW GLOBAL STATUS LIKE 'Binlog_group_commit_stats'` trước/sau 2000 commit → **group delta < 2000** (vd bài: delta=287).
3. **AC (c):** Chạy `GroupCommitProbe` (8 thread × 250 commit) → ghi lại delta group.
4. **AC (d):** Viết 1 đoạn: từ p99 của `flush=1,sync=1` suy **1 fsync ≈ bao nhiêu ms trên máy mình** (thường ~1–3ms NVMe; nếu p99(1,1)≈6ms với 2 fsync → mỗi fsync ~3ms, giải thích round-trip disk).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC, số liệu chạy thật, giải thích ≥10× và group <2000 đúng |
| 3/4 | Thiếu 1 AC (thường (c) thiếu JDK) hoặc (d) mơ hồ |
| 2/4 | Chỉ có 1–2 combo, không đọc `Binlog_group_commit_stats` |
| ≤1/4 | Dùng số liệu copy từ bài không tự chạy |

---

### Lab 68.3 — Semi-Sync Cluster 2 node Docker (60–90 phút)

**Mục tiêu:** Cài semisync, chứng minh `status=ON` khi healthy, và **fallback âm thầm** khi `STOP REPLICA` — đúng bài học F2 (PART 10 Lab 3).

**Gợi ý các bước:**
```bash
docker network create net68
docker run -d --name mysql68-primary --network net68 -e MYSQL_ROOT_PASSWORD=p mysql:8.0
docker run -d --name mysql68-replica --network net68 -e MYSQL_ROOT_PASSWORD=p mysql:8.0
# GTID + CHANGE REPLICATION SOURCE TO ... AUTO_POSITION=1 giữa 2 node
```
1. **AC (a):**
   - Primary: `INSTALL PLUGIN rpl_semi_sync_master SONAME 'semisync_master.so';` + `SET GLOBAL rpl_semi_sync_master_enabled=1;` (8.0.26+ dùng tên `..._source...`)
   - Replica: `semisync_replica.so` + `rpl_semi_sync_replica_enabled=1`
2. **AC (b):** `SHOW STATUS LIKE 'Rpl_semi_sync_master_status'` → **ON**; insert 100 row → `Master_no_wait` **không tăng**.
3. **AC (c):** `STOP REPLICA` rồi insert → sau `rpl_semi_sync_master_timeout` ms (mặc định 10s — có thể hạ `SET GLOBAL rpl_semi_sync_master_timeout=3000` cho nhanh):
   - `Master_status` = **OFF**
   - `Master_no_wait` **tăng ≥ 1**
   - → minh chứng **fallback âm thầm** (không phải ERROR) — đúng F2.
4. **AC (d):** `START REPLICA` → chờ plugin re-enable → status về **ON** (hoặc cần `SET GLOBAL ..._enabled=1` lại tùy phiên bản — ghi rõ kết quả thực tế).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ (a)–(d), có log/`SHOW STATUS` chứng minh từng AC, giải thích được vì sao (c) là failure mode nguy hiểm nhất |
| 3/4 | Làm được (a)(b)(d), (c) chưa quan sát được timeout (timeout chưa chờ đủ / replica không STOP) |
| 2/4 | Cài plugin nhưng không dựng replication GTID |
| ≤1/4 | Không có output `SHOW STATUS` nào |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — MiniWAL AC (a)(b)(c) | 4 |
| Lab 2 — Latency matrix + group commit AC (a–d) | 4 |
| Lab 3 — Semi-sync AC (a–d) | 4 |
| Giải thích kỹ thuật (why, không chỉ what) | 4 |
| Vệ sinh lab (có output thật, ghi máy/phiên bản, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 3 (completion criteria yêu cầu đủ 3 lab; nếu chỉ làm 2 thì tối đa 15/20 và ghi rõ lý do).

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **150–210 phút** (chưa gồm lab) + lab **150–210 phút** → **~5–7 giờ** cho full lesson (bài cuối chương, nặng nhất nhì stage-05).

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First "1,843 đơn ma"):** 15 phút
- **PART 3 (Runnable Code ×3):** 30 phút
- **PART 4–5 (First Principles + Deep Technical 5.1–5.6):** 45 phút
- **PART 6–9 (Mermaid + Production + Failure F1–F6 + Trade-offs):** 35 phút
- **PART 10 (Labs):** 150–210 phút
- **PART 11–12 (Case study Staff + Assessment 11 câu):** 35 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 15 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2.5h):** PART 1–9 lý thuyết + đọc code → làm **Lab 1** (40–50 phút).
2. **Ngày 2 (~2.5h):** làm **Lab 2 + Lab 3** (110–160 phút) → PART 11 case study.
3. **Ngày 3 (~1h):** PART 12 assessment (tự chấm ≥8/11) + flashcards (≥6/8) → ôn 5 "luật bất biến" (PART 14).

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: Redo ghi sequential theo LSN (WAL)
- F2: Recovery 3 phase = scan redo → apply idempotent → undo rollback
- F3: `Binlog_group_commit_stats` = đếm group → kích thước group = commits/groups
- F4: `after_sync` ACK sau fsync binlog, trước InnoDB commit — an toàn hơn `after_commit`
- F5: Phát hiện fallback: `Master_status=OFF` + `no_wait` tăng + alert theo status
- F6: Checkpoint age quyết định recovery time, không quyết định DB size
- F7: `sync_binlog=1` thêm 1 fsync/commit (tổng 2 với flush=1) ≈ +1ms
- F8: "2 log problem" = prepare → binlog → commit, XA recovery phân định crash giữa phase

**Completion Criteria (PART 14) — checklist:**
- ✅ Chạy xong 3 lab (Lab 1 MiniWAL, Lab 2 latency+group commit, Lab 3 semi-sync cluster)
- ✅ Giải thích được loss window **1,843 giao dịch** (case study: flush/sync/semisync sai combo + `sync_binlog=0` + alert vắng)
- ✅ Chọn được config RPO=0: `flush=1` + `sync=1` + semisync `after_sync` + `wait_for_slave_count=1` + GTID + alert `Master_status != ON`
- ✅ Trả lời đúng ≥ 8/11 câu PART 12
- ✅ Nhớ ≥ 6/8 flashcards
- ✅ Nêu được 5 "luật bất biến": ACK≠durable nếu chưa fsync; mỗi fsync=1 round-trip; group commit gộp nhưng không xóa fsync; fallback âm thầm nguy hiểm nhất; recovery ∝ checkpoint age

---

**Kết thúc Answer Key – Lesson 68**
