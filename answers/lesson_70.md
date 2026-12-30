# Answer Key – Lesson 70: Distributed Storage Internals — Consistent Hashing, Replication, Quorum, Conflict Resolution

**Stage 05 | Module: Database Internals | Lesson 70**
**Nguồn:** `lessons/stage-05/lesson_70.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm / ngắn (5 câu)

#### Câu 1 (C1): Cluster 100 node `key % 100` → thêm node 101. Tỷ lệ key di chuyển xấp xỉ bao nhiêu?

**Đáp án: (C) 99%**

**Giải thích:**
- Với `hash % N`, đổi sang `hash % (N+1)` thì gần như **mọi key đổi residue** — chỉ ~1/N key giữ nguyên owner (các key có hash chia hết cho cả 100 và 101, tức chia hết cho 10100, chiếm ~1/10000 — xấp xỉ 0).
- Đo thật trong bài (Code A, 1000 key MD5): **Modulo 100→101: 99.0% keys moved** (PART 3).
- (A) 1% là số key **giữ nguyên**, không phải số key di chuyển. (B) 50% đúng với case 3→6 (residue {0,3},{1,4},{2,5} map cùng `% 3`), không đúng cho 100→101. (D) sai hoàn toàn.
- Đây chính là incident mở đầu PART 2: scale 100→101 node bằng modulo → cache miss toàn tập → 47 phút downtime.

---

#### Câu 2 (C2): N=5, W=3, R=3 — (a) quorum có thỏa? (b) chứng minh phản chứng ngắn.

**Đáp án:**

**(a) Có.** `W + R = 3 + 3 = 6 > 5 = N` → thỏa điều kiện quorum `W + R > N` → không stale read.

**(b) Chứng minh phản chứng (ngắn):**
- Giả sử `W + R ≤ N` → tồn tại replica `y ∈ R` nhưng `y ∉ W` (read chạm y nhưng y không nhận write mới nhất), và write cuối chỉ ghi vào tập `W` (không chứa y) → `y` giữ version cũ.
- Read chọn đúng tập `R` (chứa y, không chứa replica nào trong W đã ghi — chọn `R \ W` nếu `|R \ W|` đủ) → trả về version cũ → **stale read**.
- Ngược lại, `W + R > N` ⇒ `|W ∩ R| ≥ W + R − N ≥ 1` ⇒ **mọi tập read đều giao tập write** ⇒ read luôn chạm ≥1 replica đã ghi mới nhất → không stale (PART 4.3).

*Điểm tối đa: (a) 0.5đ + (b) có giả thiết phản chứng, dẫn đến replica chưa nhận write, kết luận stale 1đ.*

---

#### Câu 3 (C3): Virtual nodes giải quyết vấn đề gì? 1 physical node = 256 vnodes, node chết → bao nhiêu điểm remap?

**Đáp án:**

1. **Vấn đề giải quyết:** **Load skew** khi số physical node ít — với chỉ 1 điểm hash/node, phân phối key theo hash (dù uniform) vẫn lệch lớn giữa các node. Số vnode tăng → **stddev của load ∝ 1/√vnodes** (PART 5.1). Cassandra mặc định **256 vnodes/node** (tăng từ 1 trong phiên bản cũ vì load skew là vấn đề production thật).
2. **Khi node chết:** mỗi physical node "sở hữu" **256 điểm** trên vòng tròn → xóa node = **remap đúng 256 điểm** (và các key nằm trong các arc đó) về predecessor. **Điểm remap = 256** (không phải toàn bộ ring, cũng không phải 1).
3. **Chi phí (nếu hỏi thêm):** ring lớn hơn, nhiều hash hơn, logic remap phức tạp hơn (flashcard Q3).

*Điểm: "load skew / stddev ∝ 1/√vnodes" 0.5đ + "256 điểm remap" 0.5đ.*

---

#### Câu 4 (C4): Sloppy vs strict quorum — sloppy trade gì để lấy availability? Cơ chế nào đưa key về owner sau khi node hồi phục?

**Đáp án:**

1. **Sloppy quorum trade:** ghi/đọc vào **N node "tốt nhất có thể"** kể cả node **không responsible** cho key → đổi lấy availability cao khi node chết, nhưng **chấp nhận key tạm thời lệch owner** (dữ liệu nằm sai chỗ) → phải trả giá bằng **cơ chế repair phức tạp hơn** (hinted handoff + read repair / anti-entropy) (PART 5.2, PART 9 hàng "Scope quorum").
2. **Strict quorum:** chỉ đụng replica chính thức của key → đúng owner nhưng availability thấp hơn khi node chết (không đủ node sống → fail).
3. **Cơ chế "trả key về owner":**
   - **Hinted handoff:** coordinator giữ **hint** "(key belongs to node-3)" và ghi key vào node tạm (node-4); khi **node-3 hồi phục**, node-4 **replay hint** → key về owner (M3, PART 5.2).
   - Kèm theo: **read repair** (phát hiện version lệch khi read → đẩy update async) và **anti-entropy Merkle tree** (background sync) để cover phần hint bị mất/quá `max_hint_window` (3h).

*Điểm: "trade = key lệch owner tạm + complexity repair" 0.5đ + "hinted handoff (+read repair/anti-entropy)" 0.5đ.*

---

#### Câu 5 (C5): C1 = {A:2, B:1}, C2 = {A:2, B:1, C:1}. (a) happensBefore(C1, C2)? (b) concurrent hay causally ordered? Vì sao điều đó quyết định có cần conflict resolution?

**Đáp án:**

**(a) True.** happensBefore(C1, C2): với mọi component, `C1[k] ≤ C2[k]` (A: 2≤2, B: 1≤1, C: 0≤1) và **có ít nhất 1 component nhỏ hơn nghiêm ngặt** (C: 0 < 1) → C1 happens-before C2.

**(b) Causally ordered (không concurrent).** C2 đã "nhìn thấy" mọi gì C1 có và tiến thêm 1 bước (increment C) → C2 là bản **mới hơn về mặt nhân quả**. Kiểm tra `areConcurrent(C1, C2) = false`.

**(c) Vì sao quyết định cần conflict resolution:**
- **Concurrent** (không happens-before cả 2 chiều) = 2 write **đúng song song** → thật sự conflict → cần resolution (LWW / merge / app resolve).
- **Causally ordered** = một version **thừa kế** version kia → **không có conflict** — chỉ cần chọn version "sau" (C2) là đủ, không cần business logic phân xử.
- Đây là điểm khác biệt cốt lõi PART 4.4: timestamp total order luôn có "người thắng" mà không biết có conflict không; vector clock **phân biệt được** happens-before vs concurrent → chỉ concurrent mới cần resolution.

*Điểm: (a) true 0.4đ + (b) causally ordered 0.4đ + (c) giải thích liên hệ conflict 0.7đ.*

---

### B. Câu vận dụng (3 câu)

#### Câu 6 (C6): Cart e-commerce RF=3, W=2, R=2; 2 DC partition 2 giây; user A Hà Nội add X, user B TP.HCM add Y cùng cart trong 50ms.

**Đáp án:**

**(a) Mỗi client thấy gì ngay lập tức:**
- Mỗi client ghi qua **quorum W=2 trong DC của mình** (RF=3, mỗi DC 1 replica → sloppy quorum có thể ghi vào node tạm nếu DC kia bị partition, M3).
- **Client A:** `add X` thành công → read-your-write thấy **cart chứa X** (hoặc X + Y nếu 2 DC chưa partition lúc đó — timing 50ms < 2s partition nên có thể cả 2 ghi xảy ra trước partition, hoặc ngay trong partition tùy thời điểm).
- **Client B:** `add Y` thành công → thấy **cart chứa Y**.
- **Ngay lập tức mỗi client chỉ thấy giá trị của nhánh mình** (DC partition → không sync giữa 2 nhánh). Nếu 2 ghi xảy ra **trước** partition trong 50ms đầu, cả 2 có thể đã replicate W=2 trong DC mình rồi mới partition — mỗi client vẫn chỉ chắc chắn thấy phần DC mình.

**(b) Sau partition heal, cơ chế nào phát hiện conflict:**
- **Vector clock / versioning:** mỗi write tạo version; khi 2 nhánh merge, phát hiện 2 version **concurrent** (không happens-before lẫn nhau) → conflict được detect (Code C, M4).
- Nếu dùng **LWW**: so sánh timestamp → 1 version "thắng" — **không báo conflict**, âm thầm đè.
- Nếu dùng **CRDT (OR-Set)**: **không cần detect conflict** — merge là phép toán chuẩn hóa, tự hội tụ.

**(c) Nếu dùng OR-Set → kết quả merge:**
- OR-Set (observed-remove): `add X` (nhánh A) và `add Y` (nhánh B) là 2 add **không xóa nhau** → merge = **cart chứa cả X và Y** (union của 2 add, không có remove nào observed lẫn nhau). Không mất item, không cần app resolve.

**(d) Nếu dùng LWW → cái gì bị mất và vì sao:**
- Timestamp của 1 trong 2 add bị coi là **cũ hơn** → **toàn bộ item của client đó bị ghi đè mất** (ví dụ Y mất vì timestamp B < timestamp A, hoặc ngược lại) → **mất update âm thầm**, không log lỗi.
- **Vì sao:** LWW coi 2 giá trị là 2 register **cạnh tranh** (set cart = value), nhưng thực chất 2 add là **2 thao tác độc lập** (nên là set/CRDT semantics).Thêm vào đó **clock skew** (NTP drift, case study PART 11: skew 800ms → 47 đơn mất) làm "mới hơn" theo wall-clock có thể thực ra là "cũ hơn" theo logic → mất update không thể audit.

*Điểm: (a) 1đ (b) 1đ (c) 1đ (d) 1đ — tổng 4đ.*

---

#### Câu 7 (C7): N=3, 1 node chết + 1 node lag 500ms. Tìm (W,R) trong {(1,1),(2,1),(1,2),(2,2),(3,1),(1,3),(3,3)} thỏa (i) read không stale, (ii) write thành công khi còn 2 node sống. Giải thích trade-off latency.

**Đáp án:**

**Giả định thiết lập:** N=3, 1 node chết → **còn 2 node sống**; 1 trong 2 node sống bị **lag 500ms** (chưa nhận write mới). Node chết không đếm vào W/R thành công.

**(i) Read không stale** → cần `W + R > N` (định lý giao tập, PART 4.3) — với N=3: `W + R ≥ 4`.

**(ii) Write thành công khi còn 2 node sống** → `W ≤ 2` (chỉ có 2 node nhận được write; W=3 sẽ fail khi 1 node chết).

**Lọc từng cấu hình:**

| (W,R) | W+R>3? (no stale) | W≤2? (write sống được) | Đạt cả 2? |
|---|---|---|---|
| (1,1) | 2>3? **No** | 1≤2 Yes | **Không** (stale) |
| (2,1) | 3>3? **No** | Yes | **Không** (stale) |
| (1,2) | 3>3? **No** | Yes | **Không** (stale) |
| **(2,2)** | **4>3 Yes** | **2≤2 Yes** | **ĐẠT** |
| (3,1) | 4>3 Yes | 3≤2 **No** | **Không** (write fail khi 1 node chết) |
| (1,3) | 4>3 Yes | 1≤2 Yes | **ĐẠT*** |
| (3,3) | 6>3 Yes | 3≤2 **No** | **Không** (write fail) |

**Cấu hình đạt: `(2,2)` và `(1,3)`.**

- **(2,2):** W=2 ghi vào 2 node sống (bỏ qua node chết), R=2 đọc 2 node → giao ≥1 node đã ghi → không stale. Đây là **majority quorum** cân bằng.
- **(1,3):** W=1 ghi nhanh vào 1 node, R=3 — nhưng R=3 **không thể đọc đủ 3 node** khi 1 node chết (R chạm node chết → đọc fail hoặc phải retry). Thực tế **(1,3) chỉ đạt (i)+(ii) trên giấy nếu coi read fail-fast ≠ stale**; trong mô hình "read phải trả lời được với 2 node sống" thì **(2,2) là đáp án duy nhất thực dụng**. *Ghi chú: nếu bài yêu cầu cả read thành công với 2 node sống → chỉ (2,2).*

**Trade-off latency:**
- **(2,2):** write chờ 2 round-trip (2 replica), read chờ 2 replica → **p99 cao hơn (1,*)** nhưng vẫn chấp nhận 1 node chết. Đây là lý do Raft/majority dùng ⌈(N+1)/2⌉.
- **(3,*) / (*,3):** chạm cả 3 replica → **node chết = fail**, không available; latency cao nhất.
- **(1,*) / (*,1):** nhanh nhất nhưng `W+R ≤ N` → **stale read** (mô phỏng: 66.5% stale với W=1,R=1, 1000 trial seed 0).
- **PACELC:** (2,2) = ưu tiên **C trong normal case** (E→C); nếu chấp nhận stale thì chọn (1,1) = E→L (như Cassandra `CL.ONE`).

*Điểm: lọc đúng (2,2) [và (1,3) với lưu ý] 2đ + giải thích W+R>N và W≤2 1.5đ + trade-off latency/PACELC 1đ — tổng 4.5đ.*

---

#### Câu 8 (C8): Read repair làm p99 read tăng 5ms → 45ms. 3 nguyên nhân + 3 mitigation cụ thể (kèm tham số/setting thật).

**Đáp án:**

**3 nguyên nhân có thể:**

1. **Repair blocking/synchronous trên đường read** — read repair được bật **blocking mode** (hoặc coordinator chờ replica trả version lệch rồi push update trước khi trả client) → mỗi read có thể trigger **write repair đồng bộ** → p99 phình to (đặc biệt với R lớn, RF=3).
2. **Nhiều divergence tích tụ → mỗi read repair nặng** — anti-entropy/row-level repair chưa chạy định kỳ (hoặc `repair_max_in_progress` quá thấp, repair bị skip) → divergence tích tụ nhiều version/key → read repair mỗi lần xử lý **nhiều row lệch**, thậm chí full partition scan thay vì 1 row.
3. **Repair storm / hotspot read gây contention** — nhiều client cùng đọc key hot bị lệch → **cùng repair 1 key** (lock/replication traffic chồng nhau); hoặc node đang repair (`nodetool tpstats` — Repair pending / anti-entropy) chiếm CPU/IO → read queue chậm. **F7 repair storm** cũng có thể đồng thời xảyau (restart hàng loạt → anti-entropy saturate network).

**3 mitigation cụ thể (kèm tham số):**

1. **Tắt/chuyển read repair sang asynchronous:** `read_repair = NONE` hoặc `reconcile` (Cassandra 4+: `read_repair = 'NONE'` cho write-heavy, hoặc `blocking`→`reconcile`/none tùy bảng) — để repair chạy nền thay vì mỗi read; hoặc set `read_repair_chance`/`dclocal_read_repair_chance` về 0 cho table không cần.
2. **Chuyển sang anti-entropy định kỳ + row-level repair:** bật `nodetool repair -local -par` (row-level, Cassandra 3+), schedule **staggered** mỗi ~3 giờ (như PART 11: row-level repair 3h thay full repair hàng tuần 90 phút); throttle `repair_max_in_progress` (vd = 1–2), `repair_pending_compaction_throughput_mb_per_sec` để không đè IO; tránh restart đồng loạt (F7).
3. **Giảm divergence đầu vào + cache read-heavy hot key:** tune `hinted_handoff_throttle_kb_per_sec` (default 1024) + `max_hint_window` (default 3h) để node hồi phục replay hint nhanh, giảm window lệch; cache tầng application cho hot key read-heavy; monitor bằng `nodetool tpstats` (HintedHandoff, Repair) + Grafana/Prometheus alert khi p99 repair time tăng.

*Điểm: 3 nguyên nhân specific (không chung chung) 1.5đ + 3 mitigation có tên setting/tham số thật 1.5đ + có liên hệ F7/PART 11 0.5đ — tổng 3.5đ.*

---

### C. Câu phân tích (2 câu)

#### Câu 9 (C9): Đánh giá "Dùng CRDT cho mọi conflict vì không cần coordination" — đồng ý không? ≥2 loại dữ liệu CRDT không phù hợp + decision framework CRDT vs LWW vs Vector Clock.

**Đáp án:**

**Không đồng ý hoàn toàn.** CRDT giải quyết conflict **tự động không coordination** nhưng phải **đổi lấy giới hạn tập thao tác và kiểu dữ liệu** (PART 4.5: "đổi CPU/kiểu dữ liệu để mua lại tính nhất quán"). Phù hợp với thao tác **commutative/associative/idempotent**, không phải "mọi conflict".

**≥2 loại dữ liệu / thao tác CRDT không phù hợp:**

1. **Thao tác non-commutative (thứ tự quan trọng):** ví dụ **transfer/assignment có điều kiện** — "trừ đúng 10 từ tài khoản chỉ khi còn ≥10" (invariant-checked debit), "set stock = observed value", **compare-and-swap / conditional update** — CRDT merge (max/sum) **không bảo toàn invariant**; PN-Counter cho phép balance xuống dưới 0 nếu merge mất context. **Non-commutative operations** bị loại (PART 5.4).
2. **Size growth / metadata phình:** **OR-Set, 2P-Set, add-wins** phải giữ **tombstone / observed-remove set** mãi mãi (hoặc growth không bị prune an toàn) → metadata lớn dần vô hạn; version vector/phần tử per-replica phình theo số node (vector clock dài theo N). Không phù hợp data lớn / high-churn key.
3. **Privacy / quyền xóa (bonus):** **tombstone & grow-only state** xung đột với **"quên"/xóa dữ liệu hợp lệ** (GDPR right-to-erase) — CRDT không "un-add" được an toàn; và **register cần đọc-ghi tùy ý + audit** thì LWW-Register vẫn mất update khi skew, còn CRDT register cũng không fix được business sai.

**Decision framework (CRDT vs LWW vs Vector Clock + app resolve):**

```
1. Thao tác có commutative/idempotent không? (counter, set add, flag OR/AND)
   ├─ Có → CRDT (G-Counter/PN-Counter, OR-Set, G-Set, LWW-Register nếu set-register)
   │        (chọn type theo semantics: increment/decrement → PN-Counter)
   └─ Không → sang 2
2. Lost update có quan trọng business? (log/metrics vs inventory/cart/ledger)
   ├─ Không (append-only log, metrics, view-count) → LWW (cần clock đồng bộ: HLC/NTP)
   └─ Có → sang 3
3. Client/application có hiểu semantics và tự resolve được không?
   ├─ Có (app là source of truth, ví dụ merge cart = union) → Vector Clock / version list
   │    ("conflict là API, không phải bug" — Riak)
   └─ Không / cần invariant (ledger, reserved stock) → tránh conflict:
        + Quorum strong (W+R>N) / leader-based (Raft) / compare-and-swap
        + Hoặc tách: CRDT cho data commutative + quorum cho invariant-critical
```

**Kết luận:** CRDT là lựa chọn **khi thao tác commutative và metadata chấp nhận được**; LWW cho data rẻ khi clock ổn; Vector Clock khi cần **phát hiện** conflict để app resolve; và với invariant/transaction → **tránh conflict** (leader/quorum/CAS) thay vì resolve. Đúng triết lý PART 11: **consistency là per-workload, chọn model dữ liệu để tránh conflict trước khi nghĩ thuật toán reconcile.**

*Điểm: phản biện ≥1đ + ≥2 giới hạn cụ thể 1.5đ + framework 3 nhánh 1.5đ — tổng 4đ.*

---

#### Câu 10 (C10): Dynamo-style (multi-leader, sloppy quorum) vs Raft-based (CockroachDB, etcd): (a) conflict xử lý thế nào, (b) vì sao Raft avoid còn Dynamo accept, (c) workload ledger tài chính chọn mô hình nào — dùng PACELC.

**Đáp án:**

**(a) Xử lý conflict:**
- **Dynamo-style:** **resolve** — chấp nhận write song song (availability khi partition), khi reconcile dùng **vector clock / LWW / CRDT** (hoặc app resolve như Riak; cart = union). Conflict là **đầu ra bình thường** của hệ thống.
- **Raft-based:** **avoid** — mọi write đi qua **single leader** → log được **serialize** (term + log index total order), replication bằng log matching; conflict (split vote/term conflict) được leader election giải ở tầng **log**, không bao giờ 2 value cùng version "cạnh tranh" ở application. CockroachDB/Spanner: **tránh** thay vì resolve (PART 7).

**(b) Vì sao:**
- **Dynamo** đặt **A lên trước khi P xảy ra** (PACELC: partition → Choose **A**): không có leader toàn cục (nhiều leader, sloppy quorum) → **không thể serialize** khi partition, nên **chấp nhận conflict** và reconcile sau — đổi availability lấy complexity của conflict resolution.
- **Raft** đặt **C lên trước**: **leader duy nhất** (quorum lease/term) serialize mọi write → **mua consistency bằng coordination** (leader round-trip, quorum commit) → conflict bị **loại khỏi model** (tránh), nhưng partition side không có quorum thì **từ chối write** (C trong P).
- Gốc rễ: **có leader = có thứ tự tổng (total order)**; **không leader = chỉ có partial order** → cần phân xử khi hội tụ.

**(c) Ledger tài chính: chọn Raft-based (CockroachDB/Spanner/etcd) — dùng PACELC:**
- Ledger cần **không bao giờ mất update / double-spend / số dư sai** — invariant phải bảo toàn, không thể "merge sau".
- **PACELC:** Normal case (**E**lse) chọn **C** — latency cao hơn (leader commit quorum) nhưng nhất quán tuyệt đối. Khi **P**artition → cũng chọn **C** (chỉ partition có quorum mới nhận write; side còn lại từ chối — không ghi mù).
- Dynamo-style (A trong P, L trong E) sẽ **oversell/lost update** như case study PART 11 (47 đơn mất vì LWW + skew) — không chấp nhận được cho tiền.
- (Lưu ý nuance: có thể dùng quorum W=N/R quorum cho register giá trị + CAS cho số dư — nhưng "mô hình replication" tổng thể vẫn là leader-based/Raft.)

*Điểm: (a) 1đ + (b) 1.5đ + (c) PACELC + lý do ledger 1.5đ — tổng 4đ.*

---

### D. Câu tổng hợp (1 câu)

#### Câu 11 (C11): Thiết kế KV store cho (i) session store (stale 5s OK), (ii) inventory reserved (strong, không oversell), (iii) metrics counter (append-only, nhiều writer). Chọn replication strategy (4 mô hình), quorum (W,R,N), conflict policy, giải thích CAP/PACELC; 1 failure scenario + mitigation mỗi workload.

**Không có đáp án mẫu duy nhất** — chấm theo rubric dưới đây.

**Đáp án mẫu (tham chiếu PART 5.2 + PART 11):**

| Workload | Replication (4 mô hình) | Quorum (N,W,R) | Conflict policy | PACELC / CAP |
|---|---|---|---|---|
| **(i) Session store** | **Dynamo-style** (sloppy quorum, RF=3) hoặc Primary-Backup async | **N=3, W=1, R=1** (hoặc R=2 nếu cần đọc chắc hơn) | **LWW** (session value là register, stale 5s OK, mất update = hết session cũ — chấp nhận được) | P→**A** (partition vẫn ghi session); E→**L** (latency thấp nhất cho read/write hot path) |
| **(ii) Inventory reserved** | **Primary-Backup (sync)** hoặc **leader-based Raft** (tránh conflict) — RF=3 quorum | **N=3, W=2, R=2** (`W+R=4>3`) — reserved-stock dùng QUORUM | **Không resolve — avoid:** compare-and-swap / version check / PN-Counter cho stock + CAS cho reservation | P→**C** (partition → từ chối write thiếu quorum); E→**C** (bất chấp latency — oversell = mất tiền) |
| **(iii) Metrics counter** | **Multi-Leader** (nhiều writer, region-local) hoặc Dynamo-style | **N=3, W=1, R=1** (counter append không stale-loose) | **CRDT: G-Counter / PN-Counter** (merge = max/sum per-node — commutative, không mất increment, không coordination) | P→**A** (vẫn đếm được khi partition); E→**L** (merge ở read/background, không chặn write) |

**Giải thích (why, 1 đoạn mỗi workload):**
- **Session:** stale vài giây = UX vẫn OK, ưu tiên latency & availability khi user chuyển region → PACELC E→L, LWW đủ vì session key ghi ít (login/logout), conflict hiếm.
- **Inventory reserved:** mọi invariant "available ≥ reserved" phải đúng tuyệt đối → **strong quorum** `W+R>N` + leader/CAS **tránh** conflict thay vì resolve (PART 10: oversell = mất tiền thật; PART 11 chuyển từ LWW-Register sang model đúng + quorum cho reserved).
- **Metrics counter:** nhiều writer ghi đồng thời, **increment là commutative** → CRDT G-Counter/PN-Counter = conflict tự giải (Code D: 15=15, commutative idempotent), không cần coordination, availability cao — đúng chỗ CRDT sinh ra để dùng.

**Failure scenario + mitigation mỗi workload:**

| Workload | Failure | Mitigation (cụ thể) |
|---|---|---|
| Session | **F2 replica lag:** read từ replica chưa sync → user bị logout oan / session cũ | **Read-your-write session guarantee** (sticky session tới replica đã ghi, hoặc client mang version token); hoặc `W=1,R=2` để chắc hơn; TTL session ngắn giảm blast radius |
| Inventory | **F1 split-brain + F5 clock skew:** partition 2 phía cùng trừ stock, LWW đè → oversell (PART 11: 23 đơn oversell) | **W=QUORUM, R=QUORUM** cho reserved; **fencing token/leader epoch** chỉ 1 partition có quorum nhận write; **HLC** thay NTP timestamp; **PN-Counter** cho available stock; **CAS** cho reservation |
| Metrics | **F4/F7:** node chết mất metric + repair storm khi replay; hoặc hot partition `trending:*` | **Hinted handoff** replicate hint ≥2 node + `max_hint_window`; **staggered row-level repair** (`repair_max_in_progress`, mỗi 3h); **hotspot salting** (append random suffix) cho key hot; merge CRDT idempotent → replay an toàn |

**Rubric C11 (10 điểm):**

| Tiêu chí | Điểm | Yêu cầu tối thiểu |
|---|---|---|
| Chọn đúng strategy per-workload | 2 | Session: Dynamo/async; Inventory: Primary-Backup-sync/Raft; Metrics: Multi-Leader hoặc Dynamo |
| Quorum (W,R,N) đúng | 2 | Session (1,1,3); Inventory (2,2,3) với W+R>N giải thích; Metrics (1,1,3) |
| Conflict policy đúng | 2 | LWW / avoid(CAS-quorum) / CRDT(G/PN-Counter) — có lý do theo semantics |
| PACELC/CAP giải thích | 1.5 | Session A+L; Inventory C+C; Metrics A+L — nói được "vì sao" |
| Failure + mitigation cụ thể | 2.5 | 3 cặp failure–mitigation, mitigation có tham số/cơ chế thật (HLC, fencing, sticky, salting, repair…) |

**Trả lời "đủ điểm" cần nêu được:** tách 3 workload ra 3 config khác nhau (**per-workload consistency**, không bật/tắt toàn hệ thống); inventory dùng quorum strong + avoid conflict; metrics dùng CRDT; mỗi workload có failure mode từ F1–F7 + mitigation cụ thể.

**Mức không đạt:** dùng cùng 1 quorum/1 conflict policy cho cả 3; inventory dùng LWW (lặp lại lỗi case study); không nêu được PACELC cho workload nào; failure/mitigation chung chung ("tăng replica").

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Consistent Hash Ring + migration ratio & load balance (Python) | **40–50 phút** | Chỉ Python 3 (thư viện chuẩn) |
| **Lab 2** | QuorumStore mô phỏng stale read + kiểm chứng W+R>N (Java hoặc Python) | **40–55 phút** | JDK 17+ **hoặc** chỉ Python (WeakQuorumStore mẫu) |
| **Lab 3** | Conflict Resolution: Vector Clock (TypeScript) + CRDT G-Counter (Go) | **45–60 phút** | Node ≥22.6 (type stripping) + Go 1.22; hoặc port 2 phần sang Python |
| **Tổng 3 lab** | | **125–165 phút** | Khuyến nghị làm đủ 3; nếu thiếu thời gian: bắt buộc Lab 1 + Lab 2, Lab 3 có thể làm phần G-Counter trước (Python port nhanh) |

---

### Lab 70.1 — Consistent Hash Ring + Migration Ratio & Load Balance (40–50 phút)

**Mục tiêu:** Chứng minh consistent hashing remap ~1/N key khi scale (so với modulo) và load balance tốt với vnodes — bằng chứng đo được cho Objective 1 (PART 10 Lab 1).

**Gợi ý các bước:**
1. Copy `ConsistentHashRing` từ Code A (PART 3) → `python3 code_a.py` → kỳ vọng output:
   ```
   Modulo 3->6:        50.2% keys moved
   Consistent 3->6:    51.1% keys moved
   Keys per node (6 nodes): [153, 159, 177, 165, 171, 175]
   stddev/mean = 0.052
   Modulo 100->101: 99.0% keys moved
   ```
2. **AC 1 — vnodes ≥150:** kiểm tra constructor `replicas=150`; viết unit test: `add_node("n99")` rồi `remove_node("n99")` → mapping các key **ngoài arc của n99** giữ nguyên (so sánh dict trước/sau).
3. **AC 2 — migration ratio:** chạy 3→6 với seed=42, in modulo baseline + consistent. **Lưu ý quan trọng trong bài:** mục tiêu `< 40%` với scenario 3→6 **không đạt** (đo được **51.1%** ≈ lý thuyết 50% — 3 node mới lấy nửa ring). **Đạt AC bằng cách verify scenario 4→5** (1 node mới ≈ 1/5 = **20%** key move < 40%) — thêm `r_5 = ConsistentHashRing([f"n{i}" for i in range(5)])` và `migration_ratio(keys, r_4, r_5)`.
4. **AC 3 — load balance:** đếm keys/node với 6 nodes → `stddev/mean ≤ 0.15` (đo được **0.052**).
5. **AC 4 — get_node ổn định:** như AC 1 — thêm node khác không đổi mapping trừ khi key nằm trong arc node mới (kiểm chứng bằng cách chỉ bật lại key thuộc arc mới).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC, chạy thật với seed=42, **giải thích được vì sao 3→6 = 51.1% (lý thuyết 50%)** và dùng 4→5 để chứng minh <40%, có số liệu stddev/mean |
| 3/4 | Đủ 4 AC nhưng AC2 chỉ in 3→6 mà không verify 4→5 / chưa giải thích 50% |
| 2/4 | Code chạy được nhưng thiếu unit test stability (AC1/AC4) |
| ≤1/4 | Copy code, không tự chạy, không có output |

---

### Lab 70.2 — QuorumStore: Stale Read + Kiểm chứng W+R>N (40–55 phút)

**Mục tiêu:** Chứng minh `W+R≤N` gây stale read (66.5% với W=1,R=1) và `W=2,R=2` không stale (0/1000), kèm failover availability — bằng chứng cho Objective 3 (PART 10 Lab 2).

**Gợi ý các bước (Java — Code B, hoặc Python — WeakQuorumStore mẫu):**

1. **AC 1 — QuorumStore có check:**
   ```bash
   javac QuorumStore.java && java QuorumStore
   ```
   Kỳ vọng:
   ```
   itemA=1
   Constructor blocked W+R<=N: W+R must exceed N for strong consistency
   ```
   `new QuorumStore(3,1,1)` phải **throw IllegalArgumentException**.
2. **AC 2 — WeakQuorumStore demo stale:** dùng class Python mẫu trong PART 10 (bỏ check W+R>N): ghi v=1 vào replica-0, `read_from(key, 1)` → **None/stale**. Mô phỏng 1000 trial (seed 0): **66.5% reads stale/miss**.
3. **AC 3 — N=3, W=2, R=2 không stale:** 1000 write/read ngẫu nhiên (kèm replica lag mô phỏng thread sleep) → **0 stale** (Python seed 0 / Java seed 42: 0/1000).
4. **AC 4 — Failover:** mark 1 replica down → với W=2,R=2 còn 2 replica sống:
   ```
   alive=2 => write_ok=true read_ok=true
   ```
   (Viết lại vòng lặp chọn replica **còn sống** thay vì hardcode index 0..W-1.)

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC, có output chứng minh 66.5% và 0/1000, failover in đúng `alive=2 => write_ok=true read_ok=true`, giải thích được W+R>N |
| 3/4 | Làm được 1–3, AC4 failover chưa có (vẫn đọc replica chết) |
| 2/4 | Demo được stale một lần nhưng không chạy 1000 trial |
| ≤1/4 | Chỉ copy constructor check, không mô phỏng stale |

---

### Lab 70.3 — Vector Clock (TypeScript) + CRDT G-Counter (Go) (45–60 phút)

**Mục tiêu:** Implement conflict detection bằng vector clock và chứng minh tính chất CRDT (commutative, idempotent, không mất increment) — Objective 4 (PART 10 Lab 3).

**Gợi ý các bước:**

1. **AC 1 — Vector clock (TypeScript):**
   ```bash
   node --experimental-strip-types vector_clock.ts   # Node ≥22.6, verify Node 24
   ```
   Kỳ vọng output (Code C):
   ```
   concurrent? true
   { value: '100+100', clock: { A: 1, B: 1 }, nodeId: 'merged' }
   v1 happensBefore v3? true
   v2 happensBefore v3? true
   ```
   Test thêm: `areConcurrent({A:1},{B:1}) = true`, `happensBefore({A:1},{A:1,B:1}) = true`.
2. **AC 2 — 2 client ghi cùng key (partition):** mô phỏng v1 `{A:1}` và v2 `{B:1}` (concurrent) →
   - (a) **LWW theo timestamp:** chọn 1 (ví dụ v2 "mới hơn") → in kết quả **mất value của client kia**;
   - (b) **Merge value:** `'100+100'` (đúng output `resolveVector`) → in cả 2, **giải thích khác biệt:** LWW mất update âm thầm + phụ thuộc clock; merge/CRDT giữ đủ nhưng có thể trả giá trị không hợp lệ business (vd "100+100" — app phải decide).
3. **AC 3 — Go G-Counter:**
   ```bash
   go run gcounter.go
   ```
   Kỳ vọng:
   ```
   15 15
   Commutative: true
   Idempotent: true (a=8, merge(a,a)=8)
   ```
   Verify: `Merge(a,b)==Merge(b,a)` → Commutative true; `Merge(a,a)==a` → Idempotent true; value không giảm sau merge.
4. **AC 4 — Tổng bằng increments:** 2 replica ghi độc lập rồi merge → **15 = 5+3+2+7** (increments của cả 2 replica: a={n1:5,n2:3}, b={n1:2,n3:7}, merge={n1:5,n2:3,n3:7}). **Lưu ý outline ghi nhầm 17 — tổng đúng là 15** (callout PART 3 Code D: không mất, không nhân đôi).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC, output đúng Code C/D, **nhận ra/ghi chú tổng 15 không phải 17**, giải thích được khác biệt LWW vs merge ở AC2 |
| 3/4 | Đủ AC1+AC3+AC4, AC2 mới in kết quả chưa giải thích khác biệt |
| 2/4 | Chạy được 1 trong 2 ngôn ngữ, thiếu property test commutative/idempotent |
| ≤1/4 | Copy output, không chạy |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — Consistent ring AC (1–4, incl. verify 4→5) | 4 |
| Lab 2 — Quorum stale + failover AC (1–4) | 4 |
| Lab 3 — Vector + CRDT AC (1–4) | 4 |
| Giải thích kỹ thuật (why: 50% lý thuyết, W+R>N, commutative) | 4 |
| Vệ sinh lab (output thật, seed/phiên bản ghi rõ, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** thiếu Lab 2 (completion criteria: chứng minh quorum là lõi bài); nếu chỉ làm 2 lab thì tối đa 15/20 + ghi rõ lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Đề xuất theo bài (PART 1):** 100 phút (đọc 35' + labs 45' + assessment 20') — đây là mục tiêu "nhịp nhanh". Thực tế với full 3 lab nên dự trù:

**Lý thuyết (đọc + hiểu):** ~60–75 phút
- **PART 1–2 (Objectives + Problem First incident):** 10 phút
- **PART 3 (Runnable Code ×4: A/B/C/D):** 25 phút
- **PART 4–5 (First Principles + Deep Technical 5.1–5.4):** 25 phút
- **PART 6–9 (Mermaid + Real-world + Failure F1–F7 + Trade-offs):** 20 phút
- **PART 11 (Staff case inventory 3-DC):** 10 phút

**Labs:** 125–165 phút (xem bảng Part 2)
**Assessment PART 12 (11 câu) + Flashcards PART 13:** 30–40 phút
**Summary PART 14:** 10 phút

**Tổng full lesson:** **~4–5.5 giờ**

**Khuyến nghị lịch (3 buổi):**
1. **Buổi 1 (~1.5h):** PART 1–9 lý thuyết + đọc Code A–D → chạy thử `python3 code_a.py` làm quen.
2. **Buổi 2 (~2h):** **Lab 1 + Lab 2** (80–105 phút) — quorum là lõi, ưu tiên Lab 2.
3. **Buổi 3 (~1.5–2h):** **Lab 3** (45–60 phút) → PART 11 case study → PART 12 assessment (tự chấm ≥8/11) + flashcards (≥7/10).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS + COMPLETION

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 10 flashcards (PART 13) đã cover.

**Flashcards (PART 13) — đối chiếu nhanh:**
- Q1: `W + R > N` — chứng minh phản chứng (replica đọc nhưng không ghi → version cũ)
- Q2: Consistent hashing bất biến với node set; 100→101 modulo = **99.0%** move, consistent = ~1%
- Q3: Vnodes sửa **load skew** (stddev ∝ 1/√vnodes); chi phí ring lớn hơn; Cassandra 256/node
- Q4: **Stale read** = thiếu quorum/lag → fix `W+R>N`; **conflict** = 2 write concurrent đều đúng → LWW/Vector/CRDT
- Q5: LWW cần clock đồng bộ; yếu khi skew → mất update âm thầm (case study: skew 800ms → 47 đơn)
- Q6: Vector clock phân biệt **happens-before vs concurrent** (partial order) — timestamp thì không
- Q7: G-Counter merge = max per-key → **commutative, associative, idempotent**; chỉ tăng (PN-Counter nếu cần decrement)
- Q8: Sloppy quorum = ghi node tạm → availability cao, cần **hinted handoff + repair** đưa key về owner
- Q9: PACELC normal case = **E→L hoặc E→C** (Cassandra CL.ONE vs Spanner TrueTime)
- Q10: Anti-entropy (Merkle) cần khi **cold data** / guarantee nền; bandwidth O(log n) thay O(size)

**Completion Criteria — checklist:**
- ✅ Chạy xong 3 lab (ring + quorum stale + vector/CRDT)
- ✅ Giải thích được incident **99.0% key move** (modulo 100→101) và vì sao consistent hashing chỉ remap ~1/N
- ✅ Chứng minh/quoting được `W+R>N` + số liệu **66.5% stale (W=1,R=1) vs 0.0% (W=2,R=2)**
- ✅ Phân biệt được 4 replication strategy theo matrix write/read/failure/example
- ✅ Chọn được conflict policy **per-workload** (LWW vs Vector vs CRDT) — nhớ case PN-Counter inventory → oversell=0
- ✅ Trả lời đúng ≥ 8/11 câu PART 12
- ✅ Nhớ ≥ 7/10 flashcards
- ✅ Nêu được 3 nguyên nhân + 3 mitigation cụ thể cho repair storm / read repair p99 (C8)

---

**Kết thúc Answer Key – Lesson 70**
