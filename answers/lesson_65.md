# Answer Key – Lesson 65: PostgreSQL WAL & Recovery — Write-Ahead Log, Checkpoint, Crash Recovery, Streaming Replication

**Stage 05 | Module: Database Internals & Reliability | Lesson 65**
**Nguồn:** `lessons/stage-05/lesson_65.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + PART 10 (labs) + câu tự kiểm
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu trắc nghiệm (5 câu, chọn 1)

#### Câu 1: WAL record nào được ghi ĐẦU TIÊN trong một checkpoint?

**Đáp án: B. CHECKPOINT_REDO**

**Giải thích:**
- PART 5.3 / PART 6 Diagram 3: Checkpoint bắt đầu bằng việc ghi **CHECKPOINT record chứa REDO pointer** vào WAL, SAU ĐÓ mới flush dirty buffers.
- Thứ tự: (1) ghi CHECKPOINT record với REDO pointer → (2) flush dirty buffers theo `checkpoint_completion_target=0.9` → (3) cập nhật `pg_control`.
- A (XACT_COMMIT) sai: đây là record của transaction commit, không liên quan checkpoint.
- C (HEAP_INSERT) sai: record của INSERT, không phải checkpoint.
- D (STANDBY_SNAPSHOT) sai: record cho standby snapshot, không phải checkpoint start.
- Liên hệ Lab 10.1: khi đọc log `redo starting from ...` chính là REDO pointer từ CHECKPOINT record này.

---

#### Câu 2: Khi `full_page_writes=on`, điều gì xảy ra khi page được sửa lần đầu sau checkpoint?

**Đáp án: B. Ghi nguyên 8KB page image vào WAL**

**Giải thích:**
- PART 5.1: Khi `pageLSN < lastCheckpointRedoLSN` (page bị sửa lần đầu sau checkpoint), WAL ghi **Full Page Image (FPI)** = nguyên 8KB page thay vì chỉ delta.
- Lý do: storage hiện đại KHÔNG guarantee atomic 8KB write → crash giữa chừng có thể gây **torn page** (page dở). FPI cho phép rebuild đúng page từ WAL.
- A sai: chỉ ghi delta → không chống được torn page.
- C sai: skip WAL → vi phạm nguyên lý WAL (log trước, data sau).
- D sai: force checkpoint là việc khác (khi `max_wal_size` vượt).
- Trade-off (PART 9): FPI tăng WAL volume 2–5x sau mỗi checkpoint; `full_page_writes=off` chỉ an toàn khi storage guarantee atomic write (enterprise SAN/NVMe).

---

#### Câu 3: `synchronous_commit=remote_apply` khác `remote_write` ở điểm nào?

**Đáp án: A. remote_apply chờ standby apply vào data page, remote_write chỉ chờ standby ghi WAL ra disk**

**Giải thích:**
- PART 5.5 / PART 9 table:
  - `remote_write`: COMMIT block cho đến khi standby **ghi WAL ra disk** (fsync WAL ở standby). RPO = 0 (WAL persist ở cả 2 nơi).
  - `remote_apply`: COMMIT block cho đến khi standby **apply WAL vào data page** (replay xong). RPO = 0 + có thể đọc ngay trên standby (read-your-commit strict).
- B sai: `remote_apply` CHẬM hơn `remote_write` (phải thêm apply time).
- C sai: `remote_write` đã đủ RPO=0 cho durability; `remote_apply` chỉ cần khi yêu cầu read-your-commit.
- D sai: khác nhau rõ ràng về latency và read consistency.
- Case study PART 11: PayFlow chuyển từ `remote_apply` → `remote_write` giảm latency 40% mà vẫn RPO=0 (vì traffic đọc không cần read-your-commit strict).

---

#### Câu 4: Replication slot có tác dụng gì?

**Đáp án: B. Giữ WAL cho đến khi standby confirm nhận**

**Giải thích:**
- PART 5.5: Replication slot **giữ WAL segment** cho đến khi standby confirm đã nhận → tránh WAL bị recycle quá sớm (khi standby chậm hoặc tạm offline).
- Không có slot: WAL recycle theo `max_wal_size` → standby lag quá xa → phải `pg_basebackup` lại từ đầu.
- A sai: slot không tăng tốc replication (chỉ giữ WAL).
- C sai: encryption là việc của `ssl=on` trong `primary_conninfo`, không phải slot.
- D sai: compression là `wal_compression`, không phải slot.
- Rủi ro (PART 8 #2, PART 11): slot giữ WAL vô hạn → disk full primary nếu standby chết. Fix: `max_slot_wal_keep_size` + alert ở 70%.

---

#### Câu 5: Phase nào trong ARIES replay WAL từ redo pointer forward?

**Đáp án: B. Redo**

**Giải thích:**
- PART 4.3 / PART 6 Diagram 2: ARIES 3 phase:
  1. **Analysis**: scan WAL từ last checkpoint → xác định tx in-progress, dirty pages, REDO point.
  2. **Redo**: replay MỌI WAL record từ REDO point forward (idempotent theo `pageLSN < record.LSN`), KHÔNG phân biệt committed hay chưa.
  3. **Undo**: rollback tx chưa commit (ghi CLR - Compensation Log Record).
- A sai: Analysis chỉ scan để xác định scope, không replay.
- C sai: Undo rollback tx chưa commit, không replay forward.
- D sai: Checkpoint là cơ chế riêng, không phải phase của ARIES recovery.
- Liên hệ Lab 10.1: log `redo starting from ...` → `redo done at ...` chính là phase Redo đang chạy.

---

### B. Câu ngắn (3 câu — trả lời ngắn, có giải thích)

#### Câu 6: Giải thích tại sao sequential append của WAL nhanh hơn random write của data page, cả trên HDD lẫn SSD. Kèm con số cụ thể cho từng loại storage.

**Đáp án mẫu:**

1. **Nguyên lý vật lý** (PART 4.1):
   - **Sequential append** (WAL): ghi liên tục theo 1 chiều, head disk không phải seek (HDD) hoặc page/blk không phải map lại (SSD).
   - **Random write** (data page): mỗi page update ở vị trí bất kỳ → HDD phải seek + rotate (5–10ms/access); SSD phải erase-program block (write amplification).

2. **Con số cụ thể** (bảng PART 4.1):

   | Storage | Random 4KB I/O | Sequential 1MB/s stream | Gap |
   |---------|----------------|-------------------------|-----|
   | HDD | ~1 MB/s | ~100–150 MB/s | **~100x** |
   | SATA SSD | ~50–100 MB/s (IOPS-bound) | ~500 MB/s | **~5-10x** |
   | NVMe SSD | ~300–500 MB/s | ~2–3 GB/s | **~5-10x** |

3. **Tại sao HDD gap lớn hơn SSD**: HDD có cơ học (seek time ~5ms, rotation ~4ms @ 15K RPM) → random I/O bị giới hạn bởi cơ học, không bởi bandwidth. SSD không có cơ học nhưng vẫn có write amplification + garbage collection → sequential vẫn nhanh hơn.

4. **Implication cho WAL design**: PostgreSQL ghi WAL append-only → tận dụng sequential throughput tối đa; data page update random → phải dùng buffer pool + lazy write (checkpoint) để batch lại.

5. **Liên hệ Lab 10.1**: `wal_pressure.py` cho thấy 10k rows × 100B payload → WAL ~5MB trong 2.3s = ~2.2 MB/s (sequential append throughput trên container disk).

---

#### Câu 7: Một standby có `replay_lag = 5s` dưới workload 5000 TPS. Giả sử mỗi transaction sinh trung bình 500 bytes WAL, tính WAL backlog và đề xuất 3 cách giảm lag.

**Đáp án mẫu:**

1. **Tính WAL backlog**:
   - WAL generation rate = 5000 TPS × 500 bytes = **2,500,000 bytes/s = 2.5 MB/s**.
   - replay_lag = 5s → WAL backlog = 2.5 MB/s × 5s = **12.5 MB** (đang pending apply ở standby).
   - Số transaction backlog = 5000 × 5 = **25,000 transactions** chưa apply.

2. **3 cách giảm lag** (theo thứ tự ưu tiên):

   | Cách | Cơ chế | Trade-off | Khi nào dùng |
   |------|--------|-----------|--------------|
   | **1. Tăng resource standby** | Tăng CPU standby (replay là single-threaded CPU-bound cho most workloads); tăng `max_worker_processes` cho parallel apply (PG 16+) | Tốn tiền hardware | Lag do CPU standby bottleneck (kiểm tra `pg_stat_activity` xem startup process CPU %) |
   | **2. Giảm WAL volume ở primary** | `wal_compression = lz4` (giảm 40% WAL → giảm network + decode); `full_page_writes = off` nếu storage atomic; bỏ index không cần thiết (mỗi index = thêm WAL) | CPU tăng (compression); safety giảm (FPW off) | Network bandwidth hoặc decode CPU là bottleneck |
   | **3. Tách read traffic khi lag cao** | Alert `replay_lag > 500ms` → shift read queries về primary tạm thời (PART 7 Case 4); dùng `pg_stat_replication` monitor | Primary chịu thêm read load | Read-your-commit strict, không chấp nhận stale data |

3. **Cách KHÔNG nên dùng**:
   - `synchronous_commit = off`: giảm lag nhưng mất durability (RPO > 0).
   - Tăng `wal_sender_timeout`: chỉ tránh disconnect, không giảm lag thực sự.

4. **Monitor metric**:
   ```sql
   SELECT application_name, state, replay_lag,
          pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS wal_backlog_bytes
   FROM pg_stat_replication;
   ```

---

#### Câu 8: So sánh `pg_rewind` và `pg_basebackup` khi re-sync old primary sau failover. Khi nào dùng cái nào?

**Đáp án mẫu:**

| Tiêu chí | `pg_rewind` | `pg_basebackup` |
|----------|-------------|------------------|
| **Cơ chế** | So sánh divergence giữa old primary và new primary, chỉ copy page bị lệch + replay WAL divergence | Copy TOÀN BỘ data directory từ new primary về |
| **Thời gian** | Nhanh (phút) nếu divergence nhỏ (vài MB WAL) | Chậm (giờ) cho DB lớn (1TB = vài giờ qua network) |
| **Network** | Chỉ transfer delta | Transfer toàn bộ data |
| **Downtime old node** | Ngắn | Dài |
| **Yêu cầu** | Old primary phải có `wal_log_hints = on` (hoặc `data_checksums = on`) từ trước; timeline phải chung gốc | Không yêu cầu đặc biệt |
| **Rủi ro** | Nếu divergence quá lớn → có thể chậm hơn basebackup; timeline conflict phải xử lý thủ công | An toàn, chắc chắn đúng |

**Khi nào dùng `pg_rewind`**:
- Failover tạm thời (old primary sẽ quay lại làm standby).
- Divergence nhỏ (< vài GB WAL).
- `wal_log_hints = on` đã bật từ trước (PART 8 #4).
- Time-to-recovery quan trọng (RPT < 10s yêu cầu).
- Case study PART 11: PayFlow dùng `pg_rewind` automation trong runbook, test quarterly bằng chaos engineering.

**Khi nào dùng `pg_basebackup`**:
- Old primary corruption nặng, không thể rewind.
- Divergence quá lớn (ví dụ: old primary chạy độc lập vài ngày trước khi phát hiện).
- `wal_log_hints` chưa bật từ đầu (không thể rewind an toàn).
- Xây standby mới từ đầu (không phải re-sync).

**Liên hệ Lab 10.2**: sau `docker stop pg-primary` + `pg_promote()` trên standby, old primary muốn rejoin phải dùng `pg_rewind` (vì timeline đã diverge).

---

### C. Câu scenario (2 câu — phân tích)

#### Câu 9: Thiết kế disaster recovery cho payment system yêu cầu RPO=0, RPT < 10s, hoạt động được khi 1 region mất hoàn toàn. Ngân sách 3 region. Vẽ topology, chọn sync/async cho mỗi standby, giải thích quyết định.

**Đáp án mẫu (theo Staff Engineer Perspective PART 11):**

**1. Topology (Mermaid):**

```
flowchart TB
    subgraph Primary[Primary - us-east-1]
        P[(Data pages)] --> W1[wal_sender sync]
        P --> W2[wal_sender sync]
        P --> AR[WAL archive → S3 us-east-1]
    end
    subgraph SyncSB1[Sync Standby - us-west-2]
        W1 -->|TCP RTT ~60ms| R1[wal_receiver] --> S1[(standby pages)]
    end
    subgraph SyncSB2[Sync Standby - eu-west-1]
        W2 -->|TCP RTT ~85ms| R2[wal_receiver] --> S2[(standby pages)]
    end
    subgraph AsyncSB[Async Standby - ap-south-1]
        P -->|async| R3[wal_receiver] --> S3[(standby pages)]
    end
    AR --> S3[(S3 archive us-east-1)]
    AR -.->|cross-region replication| S3b[(S3 archive eu-west-1)]
    S1 -.->|pg_rewind khi rejoin| P
```

**2. Quyết định sync/async:**

| Node | Mode | Lý do |
|------|------|-------|
| **Primary us-east-1** | Write endpoint | Region chính, gần đa số user |
| **Sync standby us-west-2** | `synchronous_commit = remote_write` | RPO=0 (WAL persist), latency +60ms RTT chấp nhận được cho payment |
| **Sync standby eu-west-1** | `synchronous_commit = remote_write` | RPO=0, redundancy cross-continental |
| **Async standby ap-south-1** | Async | RTT quá cao (~200ms) cho sync; dùng cho read scaling + DR backup |

**3. Quorum config:**
```bash
synchronous_standby_names = 'ANY 2 (us_west, eu_west, ap_south)'
```
- Cần 2/3 confirm → 1 region mất → primary vẫn chạy (PART 11 quyết định #2).
- Nếu dùng `FIRST 1` → 1 standby lag = block toàn bộ commit (incident PayFlow).

**4. RPT < 10s đảm bảo bằng:**
- **Automated failover** (không chờ approval): dùng `pg_promote()` trigger bởi Patroni/ClusterControl khi primary unreachable > 5s.
- **pg_rewind automation**: old primary rejoin tự động bằng script, test quarterly (PART 11 bài học #4).
- **Slot monitoring**: `max_slot_wal_keep_size = 10GB`, alert 70% → tránh disk full khi standby lag.
- **S3 WAL archive cross-region**: PITR backup độc lập với replication → recovery ngay cả khi cả 3 region sync đều mất.

**5. Trade-off:**
- `remote_write` thay vì `remote_apply`: latency giảm 40%, vẫn RPO=0 (PART 11 bài học #1). Chấp nhận standby có thể lag apply vài ms → read-your-commit không strict ngay lập tức (payment reads không cần).
- 3 region sync sẽ quá tốn (RTT cao, commit latency lớn) → chỉ 2 sync + 1 async.
- Quorum `ANY 2` thay vì `FIRST 1`: availability cao hơn, nhưng cần 2 standby confirm → nếu cả 2 sync standby cùng mất → primary block (chấp nhận vì đây là disaster scenario, thà block còn hơn mất data).

**6. Compliance audit trail:**
- Structured log mọi failover: ai approve (automation), LSN trước/sau, thời gian, region mất (PART 11 Case 4).
- RPO=0 chứng minh được bằng so sánh `pg_current_wal_lsn()` trước/sau failover.

---

#### Câu 10: "WAL là single point of truth cho durability, nhưng cũng là single point of failure cho replication." Phân tích statement này. Đề xuất kiến trúc giảm risk mà không hy sinh RPO.

**Đáp án mẫu:**

**1. Phân tích "single point of truth":**
- **Durability**: COMMIT trả về OK chỉ khi WAL record đã fsync (PART 2 quote). Data page ghi lazy sau checkpoint. Nếu WAL mất → committed data mất.
- **Recovery**: ARIES replay từ WAL (PART 4.3). Không có WAL → không thể crash recovery.
- **Replication**: Streaming replication = WAL stream từ primary → standby (PART 5.5). Standby không có WAL = không có gì để apply.

**2. Phân tích "single point of failure":**
- **WAL corruption**: `pg_wal` directory corrupt → DB không boot (PART 8 #5). `pg_resetwal` = last resort, mất committed data.
- **WAL disk full**: `pg_wal` đầy → mọi write block (PART 8 #1). Nguyên nhân: replication slot giữ WAL, archive chậm.
- **WAL generation quá nhanh**: standby không catch up → lag → slot giữ WAL → disk full primary (PART 8 #2, PART 11 incident).
- **Timeline divergence**: failover → old primary không rejoin được vì timeline khác (PART 8 #4).

**3. Kiến trúc giảm risk mà vẫn RPO=0:**

```
flowchart TB
    P[Primary] -->|sync remote_write| SB1[Sync Standby 1]
    P -->|sync remote_write| SB2[Sync Standby 2]
    P -->|async| SB3[Async Standby]
    P -->|archive_command| S3P[S3 Primary Region]
    S3P -.->|cross-region replication| S3O[S3 Other Region]
    SB1 -->|slot + monitor| P
    SB2 -->|slot + monitor| P
```

**4. Các lớp bảo vệ:**

| Lớp | Cơ chế | Risk giảm |
|-----|--------|-----------|
| **Layer 1: Redundancy WAL** | 2 sync standby (remote_write) → WAL persist ở 3 nơi (primary + 2 standby) | Mất primary → standby có WAL đầy đủ, RPO=0 |
| **Layer 2: Archive độc lập** | `archive_mode = on` + `archive_command` đẩy WAL lên S3 (pgBackRest) | Mất cả primary + standby → PITR từ S3 vẫn được |
| **Layer 3: Slot monitoring** | `max_slot_wal_keep_size = 10GB`, alert 70% | Tránh disk full primary do slot giữ WAL |
| **Layer 4: Quorum sync** | `synchronous_standby_names = 'ANY 2 (sb1, sb2, sb3)'` | 1 standby mất → primary vẫn chạy |
| **Layer 5: pg_rewind automation** | Script rejoin old primary tự động, test quarterly | Timeline divergence xử lý nhanh, không phải pg_basebackup |
| **Layer 6: WAL compression** | `wal_compression = lz4` | Giảm WAL volume 40% → giảm risk disk full + network bottleneck |

**5. Trade-off không hy sinh RPO:**
- `remote_write` thay vì `remote_apply`: vẫn RPO=0 (WAL persist), latency thấp hơn 40% (PART 11 bài học #1).
- `wal_compression = lz4`: CPU tăng 2-5% nhưng giảm IO/disk 40% (PART 9 trade-off).
- `max_slot_wal_keep_size`: slot có thể bị invalid → standby phải re-basebackup (hiếm) → đổi lại tránh disk full primary (risk lớn hơn).

**6. Kết luận:**
- WAL là SPOF thật, nhưng có thể giảm risk bằng **redundancy (multi-standby + archive) + monitoring (slot, lag) + automation (pg_rewind, failover)**.
- RPO=0 không cần `remote_apply` (chặt quá) → `remote_write` + archive đủ.
- Compliance audit trail cho mọi failover (PART 11 Case 4) → chứng minh RPO=0 cho auditor.

---

### D. Câu design (1 câu)

#### Câu 11: Thiết kế hệ thống PostgreSQL cho e-commerce Black Friday: 100k TPS peak, yêu cầu read scaling 10x, zero data loss cho payment, acceptable 5s data loss cho catalog. Vẽ architecture, chỉ rõ WAL config, replication topology, checkpoint tuning, monitoring metrics cần alert.

**Đáp án mẫu:**

**1. Architecture tổng thể:**

```
flowchart TB
    APP[Application] --> LB[Load Balancer]
    LB -->|write: payment| P[Primary PG 16<br/>us-east-1]
    LB -->|write: catalog| P
    LB -->|read: payment| PS1[Payment Sync Standby<br/>us-west-2]
    LB -->|read: catalog| CA1[Catalog Async Standby 1<br/>eu-west-1]
    LB -->|read: catalog| CA2[Catalog Async Standby 2<br/>ap-south-1]
    LB -->|read: catalog| CA3[Catalog Async Standby 3<br/>us-west-2]
    P -->|sync remote_write| PS1
    P -->|async| CA1
    P -->|async| CA2
    P -->|async| CA3
    P -->|archive| S3[S3 WAL Archive]
```

**2. Tách workload theo RPO requirement:**

| Workload | RPO | Routing |
|----------|-----|---------|
| Payment (orders, inventory) | 0 (zero data loss) | Primary write → Sync standby read |
| Catalog (products, reviews) | 5s acceptable | Primary write → Async standbys read (10x scaling) |

**3. WAL config:**

```bash
# WAL generation ước tính: 100k TPS × 500 bytes avg = 50 MB/s peak
wal_level = replica
wal_buffers = 128MB                    # lớn cho write-heavy peak
wal_writer_delay = 200ms
wal_compression = lz4                  # giảm 40% WAL volume → 30 MB/s effective
full_page_writes = on                  # an toàn, không tắt
max_wal_size = 4GB                     # tránh checkpoint quá dày dưới peak
min_wal_size = 1GB
synchronous_commit = remote_write      # cho payment connections
```

**4. Replication topology:**

```bash
# Primary
max_wal_senders = 15
max_replication_slots = 10
synchronous_standby_names = 'FIRST 1 (payment_sync)'
wal_keep_size = 2GB
max_slot_wal_keep_size = 20GB          # tránh disk full khi async lag

# Payment sync standby
hot_standby = on
synchronous_commit = remote_write      # session-level override cho payment

# Catalog async standbys (4 instances)
hot_standby = on
max_standby_streaming_delay = 30s      # kill query dài tránh replay conflict
```

**5. Connection routing (application layer):**
- Payment connections: `SET synchronous_commit = remote_write;` → RPO=0.
- Catalog connections: `SET synchronous_commit = on;` (default) → nhanh, chấp nhận 5s lag.
- Read scaling: PgBouncer ở mỗi standby, LB route theo tag `X-Workload-Type: payment|catalog`.

**6. Checkpoint tuning (cho peak):**

```bash
checkpoint_timeout = 15min             # ít checkpoint dưới peak → ít FPI spike
checkpoint_completion_target = 0.9     # spread I/O
checkpoint_warning = 10min             # alert nếu checkpoint dày hơn expected
```
- Lý do: Black Friday peak → checkpoint dày = FPI spike = IO spike = latency spike. Tăng timeout giảm số checkpoint.
- Trade-off: crash recovery lâu hơn (replay 15 phút WAL thay vì 5 phút) → chấp nhận được vì RPO=0 nhờ sync standby.

**7. Monitoring metrics cần alert:**

| Metric | Alert threshold | Action |
|--------|----------------|--------|
| `replay_lag` payment standby | > 500ms | Shift read về primary tạm |
| `replay_lag` catalog standbys | > 5s | Expected, nhưng alert nếu > 30s |
| `pg_replication_slots.wal_status` | != 'reserved' | Slot bị invalidation → standby re-basebackup |
| `pg_wal` disk usage | > 70% | Tăng `max_wal_size` hoặc check slot |
| P99 commit latency payment | > 100ms | Check RTT to sync standby, network |
| P99 commit latency catalog | > 50ms | Check primary load |
| Checkpoint frequency | > 1/10min | `max_wal_size` quá nhỏ |
| `Innodb_buffer_pool_hit_ratio` (nếu dùng MySQL) | < 95% | Tăng buffer pool |
| TPS drop > 30% | - | Check lock, connection saturation |

**8. Failover plan:**
- Payment primary mất → `pg_promote()` payment sync standby → RPO=0, RPT < 10s (automation).
- Catalog standbys mất 1 node → LB remove, 3 node còn lại chịu read.
- S3 WAL archive → PITR nếu cần recovery về thời điểm cụ thể (ví dụ: operator error xóa nhầm data).

**9. Trade-off decisions:**

| Quyết định | Option A | Option B | Chọn | Lý do |
|------------|----------|----------|------|-------|
| Payment sync mode | `remote_apply` | `remote_write` | **remote_write** | Latency thấp hơn 40%, vẫn RPO=0, payment read không cần read-your-commit strict |
| Catalog sync mode | Sync | Async | **Async** | 5s data loss acceptable, read scaling 10x cần nhiều standby rẻ |
| Checkpoint timeout | 5min | 15min | **15min** | Tránh IO spike dưới peak, recovery time trade-off chấp nhận được |
| `full_page_writes` | on | off | **on** | Không chắc storage atomic write, risk quá cao |
| `synchronous_standby_names` | `FIRST 1` | `ANY 2` | **FIRST 1** (chỉ 1 sync standby) | Chỉ cần 1 sync cho payment RPO=0; thêm sync standby = latency cao cho payment |

**10. Cost estimate:**
- Primary: 1× r6i.8xlarge (32 vCPU, 256GB RAM, NVMe) ~$4/giờ.
- Payment sync standby: 1× r6i.4xlarge ~$2/giờ.
- Catalog async standbys: 4× r6i.2xlarge ~$4/giờ.
- S3 archive: ~$0.023/GB/tháng × 5TB = ~$115/tháng.
- **Tổng**: ~$10/giờ + archive = ~$7,300/tháng cho Black Friday month.

---

## PHẦN 2: PART 10 — HANDS-ON LABS: GỢI Ý / ĐÁP ÁN + RUBRIC

### Ước lượng thời gian lab

| Lab | Nội dung | Thời gian | Độ khó |
|-----|----------|-----------|--------|
| Lab 1 | Crash Recovery Simulation | 30 phút | Medium |
| Lab 2 | Streaming Replication Setup | 45 phút | Hard |
| Lab 3 | PITR — Point-in-Time Recovery | 40 phút | Hard |
| **Tổng** | | **~1.75–2.5 giờ** | |

---

### Lab 1: Crash Recovery Simulation (30 phút)

**Mục tiêu:** Quan sát ARIES 3-phase recovery khi kill postgres process giữa transaction chưa commit.

**Gợi ý giải:**

1. **Setup** (theo PART 10 Lab 1):
   ```bash
   docker run -d --name pg-crash -e POSTGRES_PASSWORD=pass -p 5433:5432 postgres:16
   sleep 10
   docker exec -it pg-crash psql -U postgres
   ```

2. **Tạo data committed**:
   ```sql
   CREATE TABLE t(id serial PRIMARY KEY, v text);
   INSERT INTO t(v) SELECT 'init-' || g FROM generate_series(1,1000) g;
   SELECT pg_current_wal_lsn();  -- ghi lại LSN_1
   ```

3. **Mở transaction chưa commit** (session 2):
   ```sql
   BEGIN;
   INSERT INTO t(v) VALUES ('uncommitted-should-vanish');
   -- giữ transaction mở, KHÔNG commit
   ```

4. **Kill process** (terminal khác):
   ```bash
   docker exec pg-crash bash -c "kill -9 \$(head -1 /var/lib/postgresql/data/postmaster.pid)"
   ```

5. **Restart và verify**:
   ```bash
   docker start pg-crash
   sleep 8
   docker logs pg-crash 2>&1 | grep -E "interrupted|redo|ready"
   docker exec -it pg-crash psql -U postgres -c "SELECT count(*) FROM t WHERE v LIKE 'uncommitted%';"
   -- Expected: 0
   docker exec -it pg-crash psql -U postgres -c "SELECT count(*) FROM t;"
   -- Expected: 1000
   ```

6. **Giải thích log** (acceptance criterion #1):
   - `database system was interrupted; last known up at ...` → postmaster phát hiện crash.
   - `redo starting from ...` → Phase Analysis xác định REDO point từ `pg_control`.
   - `redo done at ...` → Phase Redo + Undo hoàn tất.
   - `database system is ready to accept connections` → DB consistent, mở connections.

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | Committed data (1000 rows) còn nguyên; uncommitted data biến mất; log hiển thị đủ 4 dòng (interrupted, redo starting, redo done, ready) |
| **Performance** | 30% | Giải thích được REDO point từ `pg_control_checkpoint()` hoặc từ log; chỉ ra được LSN range đã replay |
| **Code Quality** | 30% | Script kill đúng postmaster.pid (không kill random); verify query đúng (count WHERE v LIKE); giải thích được phase nào của ARIES tương ứng mỗi dòng log |

---

### Lab 2: Streaming Replication Setup (45 phút)

**Mục tiêu:** Dựng primary–standby streaming replication, đo `replay_lag`, failover giả lập.

**Gợi ý giải:**

1. **Setup 2 containers** (theo PART 10 Lab 2):
   ```bash
   docker network create pgnet
   docker run -d --name pg-primary --network pgnet -e POSTGRES_PASSWORD=pass postgres:16
   sleep 10
   ```

2. **Cấu hình primary**:
   ```bash
   docker exec pg-primary bash -c "
   sed -i 's/#wal_level/wal_level = replica/' /var/lib/postgresql/data/postgresql.conf && \
   sed -i 's/#max_wal_senders/max_wal_senders = 10/' /var/lib/postgresql/data/postgresql.conf && \
   sed -i 's/#max_replication_slots/max_replication_slots = 10/' /var/lib/postgresql/data/postgresql.conf && \
   echo 'host replication replicator 10.0.0.0/8 scram-sha-256' >> /var/lib/postgresql/data/pg_hba.conf"
   docker restart pg-primary
   sleep 8
   docker exec pg-primary psql -U postgres -c "CREATE ROLE replicator LOGIN REPLICATION PASSWORD 'pass';"
   ```

3. **Base backup sang standby**:
   ```bash
   docker run -d --name pg-standby --network pgnet postgres:16 sleep infinity
   docker exec pg-standby pg_basebackup -h pg-primary -U replicator -D /var/lib/postgresql/data -R -X stream
   # -R tạo standby.signal + primary_conninfo tự động
   docker start pg-standby
   ```

4. **Tạo replication slot** (trên primary):
   ```sql
   SELECT pg_create_physical_replication_slot('standby1');
   ```

5. **Verify replication**:
   ```sql
   -- trên primary
   SELECT application_name, state, sync_state, replay_lag
   FROM pg_stat_replication;
   -- Expected: state=streaming, sync_state=async, replay_lag=00:00:00

   -- trên standby
   SELECT pg_is_in_recovery();  -- t
   SELECT now() - pg_last_xact_replay_timestamp() AS replay_lag;
   ```

6. **Load test và đo lag**:
   - Chạy `wal_pressure.py` (PART 3) trên primary.
   - Song song query `pg_last_xact_replay_timestamp()` trên standby mỗi giây.
   - Expected: replay_lag < 100ms dưới 1000 INSERT/s.

7. **Failover giả lập**:
   ```bash
   docker stop pg-primary
   docker exec pg-standby psql -U postgres -c "SELECT pg_promote();"
   sleep 5
   docker exec pg-standby psql -U postgres -c "SELECT pg_is_in_recovery();"  -- f
   # Verify data mới nhất đã có trên standby
   ```

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | `pg_stat_replication` cho thấy `state=streaming`; `pg_is_in_recovery()` trên standby = `t`; sau failover standby promote thành công (`pg_is_in_recovery() = f`); data mới nhất có trên standby sau failover |
| **Performance** | 30% | `replay_lag < 100ms` dưới workload 1000 INSERT/s; replication slot hoạt động (WAL không bị recycle quá sớm) |
| **Code Quality** | 30% | `pg_hba.conf` đúng format (host replication ...); `pg_basebackup` dùng `-R -X stream`; verify query đúng (`pg_stat_replication`, `pg_last_xact_replay_timestamp`); giải thích được tại sao cần replication slot |

---

### Lab 3: PITR — Point-in-Time Recovery (40 phút)

**Mục tiêu:** Restore base backup + replay WAL đến timestamp cụ thể (T2), data sau T2 bị cắt bỏ.

**Gợi ý giải:**

1. **Setup archive** (theo PART 10 Lab 3):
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

2. **Base backup T0**:
   ```bash
   docker exec pg-pitr pg_basebackup -U postgres -D /tmp/backup0 -Ft -z
   date -u +%Y-%m-%dT%H:%M:%SZ   # T0
   ```

3. **Insert data 3 thời điểm**:
   ```sql
   CREATE TABLE pitr(v text, ts timestamptz DEFAULT now());
   INSERT INTO pitr VALUES ('data-T1', now());
   SELECT pg_sleep(5);
   INSERT INTO pitr VALUES ('data-T2', now());
   SELECT pg_sleep(5);
   INSERT INTO pitr VALUES ('data-T3', now());
   SELECT max(ts) FROM pitr WHERE v = 'data-T2';  -- copy timestamp T2
   ```

4. **Restore đến T2**:
   ```bash
   docker stop pg-pitr
   docker rm pg-pitr
   docker run -d --name pg-pitr2 -e POSTGRES_PASSWORD=pass \
     -v /tmp/archive:/archive -v /tmp/backup0:/backup:ro -p 5434:5432 postgres:16
   sleep 10
   docker stop pg-pitr2
   docker exec pg-pitr2 bash -c "rm -rf /var/lib/postgresql/data/* && \
     tar -xzf /backup/base.tar.gz -C /var/lib/postgresql/data && \
     echo 'restore_command = \"cp /archive/%f %p\"' >> /var/lib/postgresql/data/postgresql.conf && \
     echo \"recovery_target_time = '<T2>'\" >> /var/lib/postgresql/data/postgresql.conf && \
     echo 'recovery_target_action = \"promote\"' >> /var/lib/postgresql/data/postgresql.conf"
   docker start pg-pitr2
   sleep 15
   docker exec pg-pitr2 psql -U postgres -c "SELECT v FROM pitr ORDER BY ts;"
   ```

5. **Expected output**:
   ```
      v
   --------
    data-T1
    data-T2
   -- data-T3 KHÔNG có (đã bị cắt tại T2)
   ```

6. **Giải thích** (acceptance criterion #2, #3):
   - File `.backup` trong archive đánh dấu backup start/end LSN → recovery biết bắt đầu replay từ đâu.
   - `restore_command = 'cp /archive/%f %p'` → PostgreSQL fetch WAL từ archive khi cần replay.
   - `recovery_target_time = '<T2>'` → dừng replay khi đạt timestamp T2.
   - `recovery_target_action = 'promote'` → sau khi đến target, promote thành primary mới (mở cho ghi tiếp).

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | Recovery thành công đến đúng T2: `data-T1`, `data-T2` có; `data-T3` KHÔNG có; DB mở cho ghi tiếp sau promote |
| **Performance** | 30% | `restore_command` đúng format; `recovery_target_time` dùng timestamp chính xác (copy từ query); `recovery_target_action = promote` hiểu đúng |
| **Code Quality** | 30% | Archive mode bật trước khi basebackup; basebackup dùng `-Ft -z` (tar + gzip); giải thích được vai trò file `.backup`; giải thích được tại sao cần `restore_command` |

---

## PHẦN 3: CÂU TỰ KIỂM TRONG BÀI

### Part 2 — Kịch bản "Mất điện giữa transaction"

**Q: Naive approach (ghi thẳng data file) thất bại thế nào?**
- Random write → inconsistent state (page `inventory` ghi, page `orders` chưa ghi).
- Torn page → corruption (crash giữa 8KB write).
- Không có log để replay → mất vĩnh viễn.

**Q: WAL giải quyết thế nào?**
- COMMIT chỉ fsync WAL (sequential, nhanh) → data page ghi lazy sau.
- WAL record mang LSN → ARIES replay idempotent (`pageLSN < record.LSN` → áp dụng).
- Crash ở bất kỳ byte nào → WAL fsync guarantee: mọi byte trước fsync là durable.

---

### Part 4 — First Principles

**Q1: Sequential I/O rẻ hơn random I/O bao nhiêu lần?**
- HDD: ~100x (1 MB/s vs 100-150 MB/s).
- SSD: ~5-10x (50-500 MB/s vs 500 MB/s - 3 GB/s).

**Q2: ARIES 3 phase làm gì?**
- Analysis: scan WAL từ checkpoint, xác định tx in-progress + dirty pages.
- Redo: replay MỌI record forward (idempotent), không phân biệt committed.
- Undo: rollback tx chưa commit, ghi CLR.

**Q3: Fuzzy checkpoint nghĩa là gì?**
- Checkpoint KHÔNG freeze DB → transaction vẫn đọc/ghi bình thường.
- Chỉ: (1) ghi CHECKPOINT record, (2) flush dirty buffers theo `completion_target`, (3) cập nhật `pg_control`.

---

### Part 5 — Deep Technical

**Q: WAL segment naming convention?**
- 16MB file (mặc định).
- Tên: `timelineID (8 hex) + log (8 hex) + seg (8 hex)` → `000000010000000000000005` = timeline 1, log 0, segment 5.

**Q: FPI ghi khi nào?**
- Khi page bị sửa lần đầu sau checkpoint (`pageLSN < lastCheckpointRedoLSN`).
- Ghi nguyên 8KB page vào WAL → chống torn page.
- Trade-off: WAL volume tăng 2–5x sau mỗi checkpoint.

---

### Part 9 — Trade-offs

**Q: Khi nào dùng `synchronous_commit = off`?**
- Analytics load (data loss ~1 giây chấp nhận được, có thể reload).
- Bulk import (speed quan trọng hơn durability).
- KHÔNG dùng cho payment, order, bất kỳ data không thể mất.

**Q: Khi nào tắt `full_page_writes`?**
- CHỈ khi storage enterprise guarantee atomic 8KB write (hiếm).
- Risk: torn page → corruption sau crash.
- Default = on, không tắt nếu không chắc chắn.

---

## PHẦN 4: LIÊN HỆ BÀI TRƯỚC/SAU

- **Lesson 64 (PostgreSQL Concurrency):** MVCC + WAL → WAL ghi thay đổi, MVCC dùng LSN để xác định visibility. Hiểu WAL để dự đoán WAL volume dưới concurrent workload.
- **Lesson 62 (Backup & DR strategies):** PITR trong bài này là nền tảng cho backup strategy ở bài 62. Bài 62 nói "lưu gì", bài 65 nói "WAL lưu gì và replay thế nào".
- **Lesson 66 (InnoDB Storage Internals):** So sánh PostgreSQL WAL vs MySQL redo log — cùng nguyên lý write-ahead logging, khác implementation (PostgreSQL WAL ghi page-level changes, MySQL redo log ghi row-level changes).
- **Stage 05 kết thúc:** Bài 65 là bài cuối cùng của Stage 05 (Infrastructure & DevOps), tổng hợp từ Kubernetes, CI/CD, Terraform, Secrets, Stream Processing, đến PostgreSQL reliability.

---

**End of Answer Key — Lesson 65**
