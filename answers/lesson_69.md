# Answer Key – Lesson 69: LSM-Tree & Log-Structured Storage — SSTable, Compaction, Bloom Filter, Write Amplification

**Stage 05 | Module: Infrastructure & DevOps | Lesson 69**
**Nguồn:** `lessons/stage-05/lesson_69.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Tại sao L0 overlap còn L1+ disjoint trong LSM-Tree?

**Đáp án: A. L0 được tạo bởi flush từ memtable (bất đồng bộ, nhiều memtable cùng lúc), L1+ được tạo bởi compaction (merge có kiểm soát)**

**Giải thích:**
- **L0:** mỗi SSTable là ảnh chụp một memtable tại một thời điểm — flush chạy **bất đồng bộ**, nhiều memtable có thể flush song song, key range mỗi file tùy ý → các file L0 **overlap** (PART 5.1, Flashcard 2).
- **L1..LN:** chỉ hình thành qua **compaction** — merge có kiểm soát, output được sort rồi cắt thành các file với key range **disjoint** (PART 5.3 Leveled).
- B sai: kích thước không quyết định disjoint. C sai: bloom filter không thay thế được bất biến disjoint (bloom chỉ chặn false positive, không chặn L0 overlap). D sai: disjoint ở L1+ phục vụ **read amplification** (mỗi level check đúng 1 file), không phải để giảm WA.

---

#### Câu 2 (C2): FPR của bloom filter với 10 bits/key, 1000 keys gần nhất với giá trị nào?

**Đáp án: B. 0.8%**

**Giải thích:**
- m = 10 × 1000 = 10,000 bits; k_opt = (m/n)·ln2 = 10 × 0.693 ≈ **7**.
- FPR = (1 − e^(−7×1000/10000))^7 = (1 − e^(−0.7))^7 ≈ (0.5034)^7 ≈ 0.00819 = **0.819%** (PART 5.4).
- A (0.1%) quá thấp (≈20 bits/key); C (3.6%) là FPR ở 5 bits/key; D (29%) là FPR ở 2 bits/key (bảng PART 5.4/9C).

---

#### Câu 3 (C3): Chiến lược compaction nào có write amplification thấp nhất?

**Đáp án: C. FIFO**

**Giải thích:**
- **FIFO:** WA = **1x** — không merge, không sort, chỉ xóa file cũ nhất khi vượt limit (PART 5.3 FIFO; bảng 9B).
- STCS: WA 2–5x (merge T file → ghi lại T lần/key); Leveled: WA 10–50x (O(T×L)).
- B đúng là WA *thấp hơn Leveled* nhưng không phải thấp nhất; D sai vì 3 chiến lược có WA khác nhau rõ rệt.
- Đổi lại: FIFO **chỉ dùng được cho TTL data không update** — không phải đáp án chung chung cho mọi workload.

---

#### Câu 4 (C4): Vai trò của tombstone trong LSM-Tree là gì?

**Đáp án: A. Đánh dấu key đã delete, chỉ drop thật sự khi compaction chạm bottom level**

**Giải thích:**
- Delete = ghi record `(key, seq, NULL)` gọi là **tombstone** — vì LSM ghi append, không thể "xóa ngay" khỏi các SSTable cũ (PART 5.3 Tombstone semantics).
- Tombstone phải **sống sót qua các level** để che đè version cũ ở level sâu hơn; chỉ drop khi compaction chạm **LN** (Flashcard 5).
- B sai: key chỉ bị "ẩn" trong memtable (trả None khi get), không biến mất khỏi WAL/SSTable cũ. C sai: tombstone **tốn** space chứ không nén. D sai: tombstone làm scan chậm hơn (phải skip).

---

#### Câu 5 (C5): Tín hiệu nào cho thấy compaction stall?

**Đáp án: C. L0 > 64 files, write latency spike**

**Giải thích:**
- RocksDB: L0 > 20 files → `level0_slowdown_writes_trigger` (throttle); L0 > 36 → `level0_stop_writes_trigger` (dừng ghi); thực tế khi L0 vượt ngưỡng lớn (bài nêu >64) write bị stall → p99 write spike (PART 5.1 callout, PART 8.1).
- A sai: L0 < 4 là trạng thái *chưa* cần compaction (`level0_file_num_compaction_trigger = 4`). B sai: compaction bytes/sec > flush bytes/sec là trạng thái **ổn định** (compaction bắt kịp) — stall là khi **flush > compaction**. D sai: FPR < 1% là bloom **tốt**, không phải stall.

---

### B. Câu ngắn (3 câu — trả lời 3–6 ý)

#### Câu 6 (C6): Giải thích sequential vs random I/O cho người không biết về đĩa.

**Đáp án (mô hình trả lời ~4–6 ý):**

1. **Mô hình CD/đĩa vật lý:** đọc/ghi dữ liệu ở chỗ đang nằm = trượt đầu đọc đến đúng vị trí (seek, ~10ms HDD) rồi đọc tuần tự; sequential = đọc liên tiếp các vùng sát nhau không phải nhảy.
2. **Số liệu:** HDD random write ~100 IOPS vs sequential ~150 MB/s; SSD cũng phân biệt nhờ FTL (4KB page ghi vs 256KB block erase) — random 4KB ~50k IOPS vs sequential ~500 MB/s (PART 4.1).
3. **Chi phí thật:** 1 random write = 1 seek (+ overwrite block trên SSD) trong khi 1 sequential append = ghi tiếp ngay byte kế tiếp, không nhảy.
4. **Liên hệ LSM:** B-Tree ghi in-place = random (seek mỗi lần update trang); LSM ghi WAL + memtable rồi flush thành file mới = **append-only sequential** → ghi nhanh hơn.
5. **Cái giá:** đọc LSM phải kiểm tra nhiều file (đọc trả giá cho ghi) — bloom filter + compaction là cách giảm giá đó.

---

#### Câu 7 (C7): WAL cần fsync ở đâu trong write path và tại sao?

**Đáp án:**

1. **Vị trí:** ngay sau khi **append record vào WAL**, **trước khi** insert memtable/ACK client — thứ tự: `PUT → ghi WAL + fsync → insert memtable → ack client` (PART 5.1 bước 2–4; Flashcard 8).
2. **Tại sao:** client nhận "OK" ⇒ dữ liệu phải **durable trên đĩa** rồi. Nếu fsync *sau* memtable hoặc *sau* ACK, crash trong khoảng giữa sẽ làm client tin data đã an toàn nhưng WAL chưa kịp ghi → **mất data đã ack**.
3. **Invariant (PART 4.2):** mọi ack "OK" cho client phải có WAL durable trước; không bao giờ ghi data không có bản sao durable.
4. **Nếu crash:** WAL đã fsync → replay được; memtable/SSTable mất không sao vì WAL còn (WAL là nguồn truth khi recovery).
5. **Chi phí:** fsync = round-trip disk (ms) — đây là lý do cần group commit (bài 68) và vì sao WAL fsync là bottleneck latency của write path.

---

#### Câu 8 (C8): Khi nào chọn STCS thay vì leveled compaction?

**Đáp án:**

1. **STCS chọn khi workload write-heavy:** WA thấp — O(T) thay vì O(T×L); mỗi key bị ghi lại ít lần → ít mòn SSD (PART 5.3, bảng 9B).
2. **Phù hợp cụ thể:** time-series, ingest 200k events/s, data append + TTL, read chủ yếu là scan/lookup lẻ không point-lookup nặng (Cassandra mặc định STCS/TWCS).
3. **Leveled chọn khi read-heavy / point lookup / OLTP:** disjoint files → mỗi level check 1 file (RA 1–2), space amp thấp 1.05x (RocksDB mặc định).
4. **Đổi lấy của STCS:** read amp cao (5–20 file/get), space amp ~1.25x (nhiều version overlap) — nếu p99 read là SLA chính thì STCS sai.
5. **Trường hợp đặc biệt:** TTL không update → FIFO/TWCS còn rẻ hơn STCS; mixed 95/5 như PART 11 → cân nhắc LSM + STCS/TWCS + projection đọc sang B-Tree.

---

### C. Tính toán (2 câu)

#### Câu 9 (C9): Tính FPR cho bloom filter với m=8 bits/key, n=500k keys, k=6. Sau đó tính FPR nếu giảm còn 4 bits/key (giữ nguyên k=6).

**Đáp án:**

**(i) 8 bits/key (m = 8 × 500k = 4,000,000 bits), k = 6:**
```
kn/m = 6 × 500,000 / 4,000,000 = 0.75
FPR  = (1 − e^(−0.75))^6
     = (1 − 0.4724)^6
     = 0.5276^6
     ≈ 0.0216 ≈ 2.16%
```

**(ii) 4 bits/key (m = 4 × 500k = 2,000,000 bits), k = 6:**
```
kn/m = 6 × 500,000 / 2,000,000 = 1.5
FPR  = (1 − e^(−1.5))^6
     = (1 − 0.2231)^6
     = 0.7769^6
     ≈ 0.2198 ≈ 22.0%
```

**Đáp số: FPR ≈ 2.16% (8 bits/key) → ≈ 22.0% (4 bits/key).**

**Ý nghĩa:** giảm một nửa bits/key (−50% RAM) làm FPR tăng ~10× (2.16% → 22%) — gần 1/4 số key không tồn tại sẽ bị báo "có thể có" → random read tránh được giảm từ ~97.8% xuống ~78%. Đây chính là trade-off RAM-vs-read amp PART 5.4/9C. (Lưu ý: với 8 bits/key, k_opt ≈ 5.55 ≈ 6 — cấu hình given đã gần optimal; ở 4 bits/key k_opt ≈ 2.77 ≈ 3, giữ k=6 là **sai optimal** làm FPR còn tệ hơn mức cần — nếu được, giảm k theo.)

---

#### Câu 10 (C10): Tính write amplification cho leveled compaction với T=10, L=5, value 1KB. Mỗi level có target size 10GB. Mô tả tổng bytes ghi đĩa khi user ghi 1GB data.

**Đáp án:**

**Mô hình (PART 5.3 Leveled + PART 3.3 expected output):**
- Mỗi level i+1 có target size = T × size(level i) → data khi rơi từ level này xuống level kia bị **ghi lại ~T lần** (merge với toàn bộ overlap lớn gấp T).
- Data đi qua **L = 5 levels** → WA ≈ **T × L = 10 × 5 = 50x** (Go code `lvWA := T * L`; expected output `Leveled (T=10, L=5): Write amplification : 50.00x`; bảng 5.5/9B: 10–50x).

**Tổng bytes ghi đĩa cho 1GB user:**
```
WA      = T × L = 10 × 5 = 50
disk    = WA × user = 50 × 1GB = 50GB
keys    = 1GB / 1KB ≈ 1,000,000 keys (mỗi key bị ghi lại ~50 lần → ~50M key-writes)
```

**Mô tả cascade chi tiết (cách PART 5.5):**
- User ghi 1GB → L0.
- **L0→L1:** ghi lại 1GB (L0) + ~10GB overlap L1 = ~11GB.
- **L1→L2:** data (~11GB) tiếp tục bị rewrite khi merge vào level lớn gấp 10× …
- Mỗi bậc, số byte ghi ≈ T × byte đi qua → cộng dồn qua 5 levels ≈ **~50GB** cho 1GB user.

**Lưu ý cho người chấm:** PART 5.5 có đoạn "Tổng: ~10GB → WA = 10x" — đó là **mức O(T) cho một level** (lower bound, bảng nêu 10–50x); đáp án đầy đủ cho T=10 **L=5** theo mô hình O(T×L) và expected output PART 3.3 là **WA ≈ 50x, ~50GB**. Chấp nhận cả hai nếu học viên tự giải thích được: 10x = một vòng level, 50x = full cascade L levels (không giải thích = trừ điểm).

---

### D. Thiết kế / mở (1 câu)

#### Câu 11 (C11): Công ty ghi 95% / đọc 5%, SSD budget hạn chế — chọn LSM hay B-Tree, compaction nào, bằng chứng gì?

**Không có đáp án mẫu duy nhất** — chấm theo rubric dưới đây (tinh thần PART 11 case study + PART 9 trade-off).

**Rubric C11 (10 điểm):**

| Tiêu chí | Điểm | Yêu cầu tối thiểu |
|---|---|---|
| **Nhận diện cost model đúng** | 2 | Nêu được "write-heavy ≠ free": WA trực tiếp ăn SSD TBW (PART 7/11: 24x WA → SSD chết 42 ngày); 95% write nhưng budget SSD hạn → **WA là biến số quyết định**, không chỉ throughput |
| **Lựa chọn có lập luận** | 3 | Một phương án hợp lý + vì sao loại phương án kia. Gợi ý: **LSM + STCS/TWCS** (WA 2–5x, write throughput cao) nếu bottleneck là ingest/latency write; hoặc **B-Tree in-place (WA 1–3x)** nếu SSD TBW là ràng buộc cứng và IOPS SSD đủ (50k random IOPS). Không chấp nhận "LSM luôn nhanh hơn" hay "B-Tree luôn ổn định" — phải gắn với số liệu |
| **Bằng chứng đo được** | 3 | ≥2 bằng chứng: monitor `bytes_written / logical_bytes` (=WA) làm alert; tính DWPD/TBW từ workload (giá trị/partition 1KB vs 100KB); benchmark p99 write cả 2 phương án trên dataset 95/5; so sánh random IOPS đã dùng vs ceiling |
| **Nêu được trade-off còn lại** | 1 | Read amp/space amp nếu chọn LSM; p99 write/IOPS nếu chọn B-Tree; hoặc phương án hybrid (LSM ghi + projection B-Tree đọc qua CDC như PART 11) |
| **Kết luận hành động** | 1 | Nêu được bước tiếp theo đo đạc trước khi chốt (vd: 1 tuần pilot + alert WA threshold) thay vì chọn theo cảm tính |

**Trả lời "đủ điểm" cần nêu được:** WA × traffic = TBW burn rate; STCS/TWCS nếu ở phía LSM; bằng chứng đo (WA ratio, DWPD, p99 benchmark); lý do loại phương án còn lại.

**Mức không đạt:** chỉ nói "write-heavy → chọn LSM" không có số; không đề cập SSD budget/WA; không có bằng chứng đo được.

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Mini-LSM hoàn chỉnh (Python, WAL + memtable + flush + bloom) | **45 phút** | Chỉ Python 3 |
| **Lab 2** | Compaction arena — STCS vs Leveled (Go) | **45 phút** | Go toolchain |
| **Lab 3** | Bloom filter tuning worksheet (TypeScript/Java) | **30 phút** | Node ≥22.6 hoặc JDK 17 |
| **Tổng 3 lab** | | **120 phút** | Khuyến nghị làm đủ 3 (completion criteria); nếu thiếu thời gian: bắt buộc **Lab 1 + Lab 3** (FPR + crash safety là completion criteria), Lab 2 có thể rút gọn chỉ AC (a)+(b) |

---

### Lab 69.1 — Mini-LSM hoàn chỉnh (Python, 45 phút)

**Mục tiêu:** Xây mini-LSM với WAL + memtable + flush + bloom + get/put/delete — chứng minh crash safety, FPR đúng band, và bloom giảm random read (PART 10 Lab 1).

**Gợi ý các bước:**
1. Copy code PART 3.1 (`minilsm.py`) → `cd /tmp/lsm69 && python3 minilsm.py` → kỳ vọng:
   ```
   SSTable số lượng        : 6
   Write amplification     : 4.96x
   FPR đo thực nghiệm      : 1.209%  (mục tiêu 0.5-1.5%)
   Files read/get CÓ bloom : 1.01
   Files read/get KHÔNG    : 6.0
   ```
2. **AC (a) — kill -9 replay:** ghi 500 keys (mỗi lần `put` có fsync WAL), `kill -9` process ở flush thứ 3 (đặt `os.kill(os.getpid(), 9)` giả lập hoặc kill thật), restart → `MiniLSM(...)` tự replay WAL → **500 keys còn nguyên**, key đã ack không mất.
3. **AC (b) — FPR ∈ [0.5%, 1.5%]:** thêm 10,000 key không tồn tại (kiểu `key0001x` nằm trong [min,max] của file để đo bloom chứ không phải range filter — làm đúng như code PART 3.1), đếm % bloom báo "có" → rơi vào band. Thí nghiệm với bits/key = 5 và 20 để thấy FPR lệch band (5 bits → ~3.6%, 20 bits → ~0.02%).
4. **AC (c) — bảng so sánh:** in số file đọc/get **có bloom** vs **không bloom** (expected: ~1.0 vs 6 — hoặc scaling lên 1000 files: ~1.0 vs 1000) → kết luận giảm random I/O (PART 3.1 in "Giảm random I/O : 6x").

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Cả (a)(b)(c) chạy đúng expected output; giải thích được thứ tự `WAL fsync → memtable → ack` và vì sao kill -9 không mất key (PART 4.2) |
| 3/4 | Đúng (b)(c), (a) làm được nhưng chưa mô phỏng crash thật (chỉ restart sạch) |
| 2/4 | Chạy được script copy nhưng không đo FPR/bảng file đọc |
| ≤1/4 | Chỉ nộp code, không có output chứng minh |

---

### Lab 69.2 — Compaction Arena: STCS vs Leveled (Go, 45 phút)

**Mục tiêu:** Implement 2 merger trên cùng dataset 100k keys (5% delete, 20% update), chứng minh WA_STCS < WA_leveled theo O(T) vs O(T×L) (PART 10 Lab 2).

**Gợi ý các bước:**
1. Copy code PART 3.3 (`compaction.go`) → `cd /tmp/lsm69 && go run compaction.go` → kỳ vọng:
   ```
   Size-Tiered (T=4):  WA 2.00x   RA 4.0   Space 1.00x
   Leveled (T=10, L=5): WA 50.00x  RA 5.0   Space 1.05x
   Conclusion: STCS có WA thấp hơn (O(T) vs O(T*L))
   ```
2. **AC (a):** dataset 100k keys, 5% delete random, 20% update random; measure total bytes read + written qua compaction → **WA_STCS < WA_leveled** (2x < 50x).
3. **AC (b):** sau mỗi vòng compaction, `get(key)` trả về **latest value** (update ghi đè, delete trả tombstone/None) — verify bằng cách query 100 key đã update/delete.
4. **AC (c):** in bảng WA/RA/Space cho cả hai, khớp lý thuyết trong **±1 order of magnitude** (STCS WA 2–5x, Leveled 10–50x; RA STCS 5–20, Leveled 1–2).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ (a)(b)(c), số đo tự chạy, giải thích được vì sao STCS WA thấp hơn (merge T file cùng size vs cascade qua L levels) |
| 3/4 | Đúng (a)(c) nhưng (b) chưa verify latest value sau merge |
| 2/4 | Chỉ in số lý thuyết copy từ bài, không measure bytes đọc/ghi thật |
| ≤1/4 | Không chạy được Go, không có output |

---

### Lab 69.3 — Bloom Filter Tuning Worksheet (TypeScript/Java, 30 phút)

**Mục tiêu:** Cho workload 1 tỷ key, ngân sách RAM 1GB → tính m bits/key, k_opt, FPR; benchmark FNV-1a double-hash vs Java Murmur3 (PART 10 Lab 3).

**Gợi ý các bước:**
1. **Tính (AC a):**
   ```
   1 tỷ keys, 1GB = 8 tỷ bits → m = 8 bits/key
   k_opt = 8 × ln(2) ≈ 5.54 ≈ 6
   FPR = (1 − e^(−6×1/8))^6 ≈ 1.6%
   ```
2. **Benchmark (AC b):** chạy code PART 3.2 (`bloom.ts`) + variant Murmur3 (Java) → thêm 1 triệu key không tồn tại, đo % false positive → **khớp lý thuyết 1.6% ±20%** (tức 1.3–1.9%). Expected output tham chiếu bài: `FPR lý thuyết : 0.819% / FPR thực nghiệm : 0.710%` (10 bits/key — chạy thêm case 8 bits/key cho đúng worksheet).
3. **Recommendation (AC c):** 3 dòng cho stakeholder, ví dụ:
   - "1GB bloom = 8 bits/key → FPR ~1.6%, chặn ~98.4% random read thừa."
   - "Tăng lên 10 bits/key (1.25GB) → FPR 0.82%, đổi lấy +25% RAM cho −0.8% false positive."
   - "Nếu ngân sách RAM cố định, ưu tiên bloom trước khi tăng compaction threads — mỗi 1% FPR giảm ≈ hàng nghìn random IOPS/giây."

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Tính đúng 8 bits/k=6/FPR≈1.6%, thực nghiệm ±20%, recommendation 3 dòng nêu được RAM-vs-read trade-off |
| 3/4 | Tính đúng nhưng thực nghiệm lệch >20% (thiếu optimal k / hash không uniform) |
| 2/4 | Chỉ có FPR công thức, không benchmark |
| ≤1/4 | Số liệu copy, không chạy |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — Mini-LSM AC (a)(b)(c) | 4 |
| Lab 2 — Compaction arena AC (a)(b)(c) | 4 |
| Lab 3 — Bloom tuning AC (a)(b)(c) | 4 |
| Giải thích kỹ thuật (why, không chỉ what — cost model WA/RA/SA) | 4 |
| Vệ sinh lab (có output thật, ghi máy/phiên bản, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 1 (completion criteria yêu cầu "chạy được 3 lab và verify acceptance criteria"; nếu chỉ làm 2 thì tối đa 15/20 và ghi rõ lý do).

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Estimated time (PART 1 ghi trong bài):** **110–140 phút** cho nội dung chính.
**Thực tế làm đủ 3 lab:** + **120 phút** → **~4.5–6 giờ** cho full lesson.

**Phân bổ lý thuyết (theo PART):**
- **PART 1–2 (Objectives + Problem First "p99 write 850ms → WA 24x"):** 15 phút
- **PART 3 (Runnable Code ×4: MiniLSM, bloom.ts, compaction.go, SSTableBenchmark):** 35 phút
- **PART 4–5 (First Principles + Deep Technical 5.1–5.5):** 45 phút
- **PART 6–9 (Mermaid ×5 + Production + Failure 8.1–8.5 + Trade-offs A–D):** 30 phút
- **PART 10 (3 labs):** 120 phút
- **PART 11 (Case study "24x WA giết SSD"):** 20 phút
- **PART 12 (Assessment 11 câu):** 30 phút
- **PART 13–14 (Flashcards 8 + Summary):** 15 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2.5h):** PART 1–9 lý thuyết + đọc 4 code block → làm **Lab 1** (45 phút).
2. **Ngày 2 (~2h):** làm **Lab 2 + Lab 3** (75 phút) → đọc PART 11 case study.
3. **Ngày 3 (~1.5h):** PART 12 assessment (tự chấm ≥8/11) + flashcards (≥6/8) → ôn 3 amplifier + bảng chọn compaction (PART 14).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / CHECKLIST

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: Memtable = sorted structure in RAM (skiplist/dict), chứa data mới trước khi flush
- F2: L0 overlap vì flush bất đồng bộ; L1+ disjoint vì compaction merge có kiểm soát
- F3: 10 bits/key → FPR ≈ 0.82% (k_opt=7)
- F4: STCS WA thấp hơn (O(T)), Leveled RA thấp hơn (disjoint)
- F5: Tombstone drop ở bottom level (LN) — trước đó vẫn tồn tại
- F6: WA = bytes ghi đĩa / bytes user ghi (đơn vị: lần, "x")
- F7: Compaction stall fix: tăng `max_background_compactions`, giảm `write_buffer_size`, chuyển STCS, throttle ingest
- F8: WAL fsync **trước** memtable/ACK — nếu không, ack có thể mất data khi crash

**Completion Criteria (PART 14) — checklist:**
- ✅ Chạy xong 3 lab (MiniLSM, compaction arena, bloom tuning)
- ✅ Tính đúng 2 bài toán PART 12: FPR (2.16% / 22.0%) và WA leveled (≈50x, ~50GB)
- ✅ Vẽ lại write path không nhìn tài liệu: `Client → WAL fsync → MemTable → flush → L0 → compaction → L1..LN`
- ✅ Giải thích case study "24x WA giết SSD" cho đồng nghiệp 5 phút
- ✅ Trả lời đúng ≥ 8/11 câu PART 12
- ✅ Nhớ ≥ 6/8 flashcards
- ✅ Nêu được 3 amplifier (write/read/space) + bảng chọn compaction: write-heavy → STCS/FIFO, read-heavy → Leveled + 10 bits bloom, mixed → Leveled T=10 buffer 64MB

---

**Kết thúc Answer Key – Lesson 69**
