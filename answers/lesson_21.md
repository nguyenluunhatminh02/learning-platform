# Answer Key — Lesson 21: Distributed Systems Fundamentals & CAP Theorem

> Nguồn: `lessons/stage-04/lesson_21.html` (Stage 4 · Module Distributed Systems · Lesson 21).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), gợi ý/đáp án chi tiết + rubric cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho câu tự kiểm (PART 13 Flashcards + Checklist PART 14 + câu hỏi mở PART 2).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Gilbert-Lynch định nghĩa "availability" khác gì "uptime 99.9%"?**

- **Định nghĩa Gilbert-Lynch (2002)**: Availability là tính chất **theo từng request** — mọi request gửi tới một node **không fail** phải nhận được response (trong thời gian hữu hạn), bất kể network đang partition hay không. Đây là property của *operation* (liveness), không phải của *thời gian*.
- **Uptime 99.9%**: metric **marketing/theo thời gian** — % thời gian service "lên" trong một khoảng calendar (99.9% ≈ 8.7 giờ downtime/năm). Có thể đạt bằng cách fail nhanh, chỉ phục vụ trong giờ vàng; không nói gì về việc từng request cụ thể có được trả lời trong lúc partition, và không gắn với node nào.
- **Khác biệt then chốt**: (a) G-L là per-request/node, uptime là aggregate theo thời gian; (b) G-L đòi hỏi response *luôn luôn* kể cả khi partition — chính điều này mâu thuẫn với Consistency và tạo ra CAP; (c) uptime không phân biệt "trả lời sai" hay "trả lời đúng", G-L availability cũng vậy (chỉ đòi có response) — nên mới phải ghép với C để thấy xung đột.

**Câu 2 — Vì sao CA không khả thi trong distributed system thật?**

- CA = Consistency + Availability *không* coi Partition là một lựa chọn. Trong distributed system thật, network **không thể đảm bảo** message luôn được giao (drop/trễ/partition là điều không tránh khỏi — giả định bất đối xứng của bài) → **P luôn hiện hữu như một rủi ro phải thiết kế để sống sót**.
- Khi partition xảy ra, chứng minh Gilbert-Lynch buộc phải chọn: giữ C (reject request một phía) hoặc giữ A (một phía trả giá trị stale) — không thể cả hai. Vậy "CA" chỉ có nghĩa khi **bỏ network đi**: single-node RDBMS, hoặc trusted LAN coi như không partition (mâu thuẫn với định nghĩa distributed).
- Nên CA "system" trong bảng PART 9 (single Postgres) thực chất là **hệ thống không distributed**. Trong hệ thống phân tán, lựa chọn thật luôn là **CP hoặc AP** — CA là trạng thái không partition (nhánh E của PACELC), không phải một vùng của CAP.

**Câu 3 — Vector clock giải quyết được gì mà timestamp/LWW không giải quyết được?**

- **Timestamp/LWW**: ép mọi write thành **tổng thứ tự** bằng clock vật lý. Với clock skew, write *xảy ra sau* nhưng có timestamp nhỏ hơn bị overwrite *im lặng* → mất data; và nó **không thể phân biệt** "hai write tuần tự" với "hai write đồng thời" — mọi thứ đều có vẻ có thứ tự.
- **Vector clock**: mỗi write gắn vector `(node_id, counter)`. So sánh: mọi thành phần ≤ và ít nhất 1 thành phần < → happens-before (tuần tự); **không so sánh được → concurrent**. Nhờ đó hệ thống **phát hiện conflict thật sự** (2 nhánh cùng ghi mà không nhìn thấy nhau) và đưa ra quyết định có ý thức (manual merge, CRDT) thay vì silent data loss.
- Tóm lại: LWW *chọn người thắng*, vector clock *biết được có conflict không* — đó là thứ timestamp vật lý không làm được vì nó không mã hóa happen-before.

**Câu 4 — "P" trong CAP có phải lúc nào cũng xảy ra? Khi nào partition là hiếm?**

- **Phân biệt "luôn có thể xảy ra" vs "luôn xảy ra"**: P là *khả năng* mất message giữa 2 node — không bao giờ loại trừ được trên network thật; nhưng partition *thực sự* là sự kiện hiếm, ngắn (hệ thống well-provisioned có thể chỉ partition vài phút/năm).
- CAP không nói "partition xảy ra liên tục", mà nói: **trong lúc partition xảy ra** (khi đó), không thể giữ đồng thời C và A. Phần lớn thời gian hệ thống chạy ở nhánh "Else" của PACELC — đó là lý do PACELC ra đời.
- **Khi partition hiếm**: 1 datacenter, link nội bộ redundant tốt, không WAN — nhưng vẫn *không bao giờ bằng 0* (router fail, NIC lỗi, split-brain như PART 8). Vì xác suất ≠ 0 mà hậu quả lớn (double-spend) nên vẫn phải thiết kế theo P. Thực tế: P "hiện hữu" như một *giả định phải sống được*, không phải như *tần suất*.

**Câu 5 — Trong PACELC, "E" và "C" xảy ra khi nào?**

- **E (Else)** = nhánh xảy ra khi **không có partition** — tức thời gian bình thường, network khoẻ mạnh. Đây là ~99.9% thời gian hoạt động.
- **C trong nhánh ELC** = hệ thống **ưu tiên Consistency hơn Latency trong điều kiện bình thường**: mỗi read/write phải qua quorum/leader để guarantee linearizable → trả giá bằng latency cao hơn (vd: Spanner, etcd, MongoDB default strong).
- Ngược lại, chọn **L** (Latency) ở nhánh E = trả lời ngay từ node gần nhất, chấp nhận stale (Cassandra, DynamoDB default eventual).
- Bài học: "chọn CP hay AP" chỉ nói nửa câu — phải chọn cả *"khi không partition, đổi latency lấy consistency (hoặc ngược lại)"*.

---

### Part B — 3 câu phân tích tình huống

**Câu 1 — Hệ thống giao vận: 3 warehouse, tồn kho riêng, partition 30 phút giữa 2 region. Chọn CP hay AP cho API "đặt hàng"? Phân tích với số liệu oversell.**

- **Khuyến nghị: AP + reservation timeout + reconciliation (hoặc hybrid "cắt tồn kho theo region"), KHÔNG chọn CP thuần.** Lý do giống flash sale PART 7: đặt hàng là user-facing, 30 phút CP = mất toàn bộ đơn trong 30 phút.
- **Phân tích số cụ thể** (giả định hợp lý để chấm):
  - Tổng tồn kho 1.000 đơn vị, 3 kho; lưu lượng partition: 100 đơn/phút × 30 phút = **3.000 đơn**.
  - AP: mỗi region tiếp tục bán theo snapshot tồn kho cũ của region bên kia → oversell theo khoảng **2–5%** như benchmark bài = **60–150 đơn double-sold** → chi phí = refund + voucher + khiếu nại.
  - CP: 30 phút không nhận đơn nào → mất **3.000 đơn** doanh thu + conversion mất 20% (số liệu bài) — lớn hơn chi phí oversell.
  - Oversell bị chặn cứng bởi: (a) **pre-partition tồn kho** (mỗi region chỉ bán phần được cấp phát trước — oversell ≈ 0 vẫn giữ availability); (b) reservation 5 phút + timeout release; (c) idempotency key chống duplicate; (d) reconciliation khi heal partition.
- **Kết luận**: chọn AP (hoybrid với tồn kho theo region), oversell budget < 2–5% phải được business ký duyệt; ghi rõ metric đo (oversell rate, p99) và runbook khi partition > 30 phút.

**Câu 2 — "Node leader cũ vẫn accept writes sau khi leader mới được elect". Giải thích bằng failure model nào, cách fix.**

- **Failure model**: đây **không phải Byzantine** — node cũ vẫn chạy đúng code của nó, chỉ có **view lỗi thời**: do network partition (node cũ bị cô lập nhưng process vẫn sống) kết hợp với **failure detector không hoàn hảo** (Chandra-Toueg 1996: không thể phân biệt "chết" và "chậm/partition" một cách chắc chắn) → election tạo leader mới trong khi leader cũ chưa biết mình đã bị thay. Đây chính là **split-brain** (PART 8 lỗi #1).
- **Hậu quả**: hai leader cùng ghi → write conflict, log divergence, dual-write corruption.
- **Fix (theo thứ tự ưu tiên)**:
  1. **Consensus algorithm (Raft/Paxos — lesson 22)**: mỗi term chỉ có 1 leader; follower **reject write có epoch/term cũ hơn** (fencing theo logical epoch).
  2. **Fencing token / lease**: client mang theo token monotonically tăng; storage từ chối token cũ (giải quyết cả khi clock/GC pause — điểm Kleppmann chỉ trích Redlock).
  3. **STONITH** (shoot the other node) cho HA pair legacy.
  4. **Quorum write**: leader cũ mất majority không thể ghi được nữa → giới hạn blast radius.
- **Phát hiện**: monitor leader epoch logs, distributed tracing, alert "2 node nhận role leader cùng term".

**Câu 3 — Team A dùng eventual cho session store, team B dùng strong cho cùng data path. Hậu quả cho client thấy "đã đăng xuất nhưng vẫn thấy dữ liệu"?**

- **Cơ chế lỗi (read-your-writes violation)**:
  1. Client bấm Logout → write "hủy session" đi qua path **strong** của team B → server đã invalidate.
  2. Ngay sau đó, các request đọc dữ liệu người dùng đi qua path **eventual** của team A (replica/cache chưa sync) → vẫn trả về dữ liệu gắn với session cũ → client thấy "đăng xuất rồi mà vẫn thấy dữ liệu".
  3. Tệ hơn: có thể đảo chiều (login mạnh nhưng đọc eventual chưa thấy → "đăng nhập xong vẫn ra trang đăng nhập").
- **Hậu quả**: UI mâu thuẫn, nghi ngờ bảo mật (session "bất tử"), mỗi team đổ lỗi cho nhau vì **không có consistency contract chung** cho cùng data path. Nguyên tắc bài: consistency chọn **per-operation**, nhưng một *data path* phải có model thống nhất — session invalidation chính là op bắt buộc strong (ít nhất read-your-writes).
- **Fix**: (a) session store chuyển sang **strong/CP** (ít nhất cho login/logout — mỗi op vài ms là chấp nhận được); (b) cache invalidated đồng bộ (write-through) hoặc TTL ngắn + invalidation event; (c) sticky session: sau write, route read về cùng node; (d) viết ADR "consistency playbook" chung (PART 11) để 2 team không chọn model trái nhau cho cùng dữ liệu.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 1 — Thiết kế distributed ID generator kiểu Snowflake toàn cầu: xử lý clock skew, partition, uniqueness guarantee.**

- **Cấu trúc ID** (64-bit): `41-bit timestamp (ms) | 10-bit node/datacenter id | 12-bit sequence` → ~4.194.304 ID/giây/node, unique tới năm 2039.
- **Uniqueness guarantee** — ID уникаль khi đồng thời thỏa 3 điều kiện:
  1. timestamp không đi ngược trên từng node;
  2. node-id được cấp **duy nhất** (không trùng giữa node);
  3. sequence trong cùng 1 ms không tràn (12 bit = 4096/ms/node).
- **Xử lý clock skew**:
  - Từ chối phát ID khi clock lùi: chờ clock bắt kịp (như Snowflake của Twitter), hoặc chuyển sang **Hybrid Logical Clock (HLC)** — logical counter bù cho skew, vẫn giữ thứ tự thực tế;
  - Dùng monotonic clock cho elapsed time; NTP step phải monitor (alert khi offset > 5ms);
  - Persist `last_timestamp + sequence` xuống disk trước khi cấp block mới → chống reboot clock về quá khứ.
- **Xử lý partition**:
  - Nếu generator tập trung (CP qua ZooKeeper/etcd) → partition = không cấp ID. Giải pháp: **pre-allocate block** — mỗi node lease sẵn 1M ID (vd: block [5_000_000, 6_000_000)); trong partition node vẫn phát ID offline; chỉ cần coordination ở **ranh giới block**;
  - Đặt datacenter/region bits vào trường node-id để gỡ rối khi merge.
- **Thay thế**: UUIDv7 (timestamp + random) — không cần coordination, xác suất trùng về mặt thực tế = 0 nhưng **không guarantee chặt**; ID block-based giữ guarantee chặt mà vẫn sống được khi partition. Ghi rõ assumptions: max clock drift, max sequence/ms, cơ chế cấp node-id (đây là lesson: không ghi = bug production).

**Câu 2 — Chat 1-1 cross-region: consistency cho message order, read receipt, offline queue; kiến trúc + CP/AP từng component.**

- **Kiến trúc đề xuất**: edge gateway per region → **conversation router** (consistent hashing theo `conversation_id` → "home region" của cặp chat) → per-conversation message log (append-only, sequence số do home region cấp) → replication sang region phụ + push notification service; presence qua gossip (AP).
- **Chọn consistency per component**:

| Component | Model | CP/AP | Vì sao |
|---|---|---|---|
| **Message order** (phân bổ seq per conversation) | Strong/Causal per-conversation | **CP** cho service cấp seq | Thứ tự tin nhắn trong 1-1 phải ổn định; giao seq qua leader home region (hoặc consensus — lesson 22); mất leader = tạm dừng ghi vài giây chứ không nhầm thứ tự |
| **Delivery tin nhắn** | At-least-once + dedup theo `message_id` | **AP** | Tin nhắn phải *đến được* kể cả khi partition; trùng lặp xử lý bằng idempotency key |
| **Read receipt** | CRDT kiểu max-seq ("đã đọc tới N") | **AP** (eventual) | Receipt lag vài giây chấp nhận được; `max()` là join-semilattice → merge không conflict, tự hội tụ |
| **Offline queue** | Durable inbox + TTL | **AP** | Client offline thì server giữ queue; khi online sync eventual; mỗi message idempotent khi replay |
| **Auth/session** | Strong | **CP** | Đăng nhập/sai token không được stale (liên hệ câu B.3) |
| **Presence** (online/offline) | Gossip/SWIM eventual | **AP** | Sẽ có lúc sai vài giây, không ai mất tiền vì nó |

- **Trade-off table cần có trong design**: order CP (downtime ghi ~RTO) vs message delivery AP (có thể duplicate → dedup); đọc history = eventual (mới gửi có thể chưa thấy ở vùng khác ≤ replication lag).
- **Vẽ architecture**: 2 region, gateway → router (consistent hashing) → log per conversation → async replication; annotate CP/AP từng mũi tên.

---

### Part D — 1 bài tổng hợp (ADR 1 trang: thanh toán CP vs AP)

**ADR — Chọn CP cho Payment Ledger**

- **Context**: Payment ledger 3 AZ, business yêu cầu **RPO = 0** (không được mất/ sai tiền), **RTO ≤ 15 phút** (downtime tối đa 15 phút); volume 500 TPS; quy mô team 6 người, 2 người rành distributed. Rủi ro nghiệp vụ: double-spend → mất niềm tin + reconciliation tiền thật.
- **Decision**: Chọn **CP** — synchronous replication 2 AZ, **quorum write 2/3**, reject write khi mất quorum (như CapSimulator Scenario 1); per-operation: `POST /payment` = strong, `GET /profile` = eventual.
- **Consequences**:
  - *Tích*: data không bao giờ sai sau heal (divergence = 0); không cần reconciliation tiền; audit sạch.
  - *Tiêu*: partition 15 phút = từ chối toàn bộ ghi (availability hit); p99 latency ~50–100ms cross-AZ; cần người hiểu consensus (chi phí team).
- **Reversal plan** (nếu sai): (1) *Chưa vượt ngân sách downtime* → giữ CP, xem lại RTO; (2) *Partition > 15 phút lặp lại* → feature-flag switch sang **AP + idempotency key + daily reconciliation** cho các endpoint low-risk (giữ CP cho transfer lớn — per-endpoint, không phải cả hệ thống); (3) dual-write window + reconciliation job phải được test trước khi bật; (4) trigger review ADR khi: 2 sự kiện partition/năm, hoặc oversell/missed-payment > 0.1%.
- **Ghi chú test**: CapSimulator CP → `writesRejected > 0`, `divergence = 0`; assertion này là acceptance criteria sống còn.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Mô phỏng CAP bằng CapSimulator (nhập môn, Java 17)

**Ước lượng thời gian: 45–60 phút.** (Skeleton trong PART 10; đáp án đầy đủ = code `CapSimulatorDemo.java` ở PART 3 của bài.)

**Gợi ý lời giải từng task:**

1. **Quorum check trong `write()`**: đếm số node trong nhóm peer của coordinator nhận được `put` → `acks >= quorum` thì `writesAccepted++`; ngược lại: mode **CP** → rollback (xóa key vừa ghi trên các node đã ghi) + ném `UnavailableException`, `writesRejected++`; mode **AP** → chấp nhận local (`writesAccepted++`) dù acks < quorum.
2. **Partition flag**: `Map<String, Set<String>>` 2 nhóm {A, B}; `peersOf(caller)` trả về tập node cùng nhóm (chưa partition → toàn bộ node). Node cô lập chỉ thấy chính mình → acks = 1 < quorum 2.
3. **Đo divergence sau heal**: `heal()` xóa partition → gom toàn bộ keys trên mọi node, với mỗi key thu thập `Set< giá trị >`; `distinctValues.size() > 1` → key xung đột; trả về map `key → [các giá trị]`.
4. **Assertion test** (plain, không cần JUnit):
   ```java
   assert cp.writesRejected > 0 : "CP rejected ≥1 write during partition";
   assert cpDiv.isEmpty()       : "CP zero divergence after heal";
   assert !apDiv.isEmpty()      : "AP created divergence after heal";
   ```

**Expected behavior / test cases:**

| Case | CP | AP |
|---|---|---|
| Partition 1–2 (N0 cô lập), write từ N0 | reject (1/2 ack), rollback | accept local, divergence = 1 khi heal |
| Partition 2–1, write khi 2 node cùng nhóm | **accept** (2 ≥ quorum 2) | accept |
| 1 node down hoàn toàn, write bình thường | accept (2 ack) | accept |
| Heal rồi đo | `divergence = 0` | `divergence > 0`, key `alice:balance` có `[$0, $100]` |

- Dùng `System.nanoTime()` cho version (không dùng `currentTimeMillis` — lesson hint); `Math.floorMod` nếu làm consistent hashing extension.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Quorum check đúng cả 2 mode, rollback khi CP reject (15) · Partition/shear peer-group đúng (15) · Đo divergence sau heal đúng (10) · 5 assertion test pass (10) |
| **Performance** | 10 | Chạy 1000 writes trong partition không crash/leak; output metrics nhất quán giữa 2 scenario |
| **Code quality** | 40 | Tách `Node`/`Cluster` rõ ràng, mode là tham số (15) · Version dùng logical/monotonic, không wall-clock (10) · Log output giải thích được từng bước (CP reject vs AP accept) (10) · Test cases liệt kê + chạy được (5) |

**Extension (đáp án)**: vector clock thay LWW — mỗi write gắn vector; khi heal, 2 version không comparable → conflict được *đánh dấu* thay vì âm thầm chọn; Merkle tree anti-entropy — so sánh hash subtree để tìm key lệch thay vì quét toàn bộ.

---

### Lab 2 — Distributed rate limiter 3 strategies (gần production, TypeScript)

**Ước lượng thời gian: 60–90 phút.**

**Gợi ý lời giải từng task:**

1. **Local counter (sliding window)**: per `userId` per node lưu timestamp các request trong cửa sổ 1s (hoặc 2-bucket xấp xỉ: bucket hiện tại + bucket trước, tỉ lệ). Limit toàn cục 100 req/s / 3 node ≈ **33 req/s/node**. Đếm > 33 → reject. *Không dùng fixed window* (boundary spike: 2× limit trong 1 giây chuyển bucket).
2. **Gossip sync mỗi 1s**: mỗi node gửi counter hiện tại của các user cho peer; merge bằng `max()` (grow-only counter — idempotent, chống duplicate message). Sau partition heal, counter hội tụ → chặn bớt oversell tích lũy.
3. **Đo oversell rate**: trong 30s partition, tổng `accepted_total` across 3 nodes / (limit × 30) − 1 = oversell. AP local kỳ vọng **2–5%**; hybrid **1–2%**; CP Redis **0%**.
4. **Benchmark p99 3 strategy**: cùng 1000 request/user, đo `hrtime()` → bảng so sánh.

**Expected behavior:**

| Strategy | p99 latency | Oversell khi partition | Ghi chú |
|---|---|---|---|
| AP local | **< 5ms** | **2–5%** | không cần network |
| CP centralized (Redis INCR+EXPIRE) | **~10–50ms** (cross-AZ RTT) | **0%** | bottleneck/điểm lỗi |
| Hybrid (local + gossip 1s) | **< 5ms** | **1–2%** | best of both, cần merge idempotent |

- Redis CP: `INCR key` → nếu result > limit → `DECR` + reject; `EXPIRE key 1` cho cửa sổ.
- Test cases: (a) partition 30s → số oversell trong ngưỡng; (b) clock skew 500ms → sliding window vẫn đúng vì đếm theo local monotonic time, không so timestamp wall-clock giữa node (tránh lỗi LWW như PART 8).

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 45 | Sliding window local đúng (15) · Gossip sync mỗi 1s với merge idempotent (10) · Đo được oversell rate 3 strategy (10) · Benchmark p99 đầy đủ (10) |
| **Performance** | 25 | AP/hybrid p99 < 5ms, CP ~10–50ms (15) · Oversell AP < 5%, hybrid < 2% (10) |
| **Code quality** | 30 | Không dùng fixed window, giải thích boundary spike (10) · Strategy interface clean, dễ swap (10) · Gossip không shared mutable state, chống duplicate (5) · Có test clock-skew 500ms (5) |

**Extension (đáp án)**: token bucket refill per node (burst + steady-state 33/s); consistent hashing `userId → node` để user stick 1 node → oversell ≈ 0 kể cả AP (mỗi user chỉ bị limit ở 1 node — trade-off: node down = user đó không rate-limit được → fallback về node khác).

---

### Lab 3 (optional, staff-level) — Chaos experiment partition testing

**Ước lượng thời gian: 60–90 phút.**

**Gợi ý lời giải từng task:**

1. **Setup Toxiproxy**: proxy giữa service A ↔ B; `toxiproxy-cli create -l :8080 upstream:8080`; route mọi RPC qua proxy (không đổi code service).
2. **Inject 500ms latency**: toxic `latency 500ms` → đo p99 trước/sau; kỳ vọng **p99 tăng ~500ms** (đúng bằng RTT thêm vào mỗi call — nếu tăng hơn nhiều nghĩa là có retry amplification, đó là finding).
3. **Inject partition 30s**: toxic `timeout` / cut connection → đo error rate; kỳ vọng error rate tăng, **circuit breaker mở** (nếu có) → fail-fast thay vì pile-up thread; CP service phải reject write (Unavailable), AP service trả stale/accept local.
4. **Runbook 1 trang** (phát hiện → xử lý → verify):
   - *Phát hiện*: alert `error_rate > 5%` trong 1 phút, hoặc `p99 > baseline × 2`, hoặc partition-detection metric (quorum rejection rate) > 0.
   - *Xử lý*: (1) xác định 2 phía partition qua network diagnostics; (2) CP → giữ reject, thông báo degraded (client nhận 503 có retry-after); AP → bật cảnh báo reconciliation; (3) circuit breaker chặn cascade; (4) nếu partition > 1 phút → escalate on-call, xem failover region theo ADR.
   - *Verify*: partition heal → divergence count = 0 (CP) hoặc reconciliation job xong (AP); metrics về baseline; log không còn epoch mismatch.

**Expected behavior**: latency injection ≈ +500ms p99; partition → error rate spike + breaker open + (CP) write rejected; sau heal → divergence 0 hoặc đã reconcile.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 40 | Toxiproxy setup chạy, inject được cả latency lẫn partition (15) · Đo đủ 3 metric: p99, error rate, divergence count (15) · Runbook có đủ 3 phase phát hiện → xử lý → verify (10) |
| **Performance** | 25 | Số liệu khớp kỳ vọng (p99 +≈500ms, error rate tăng, breaker trigger) (15) · Dashboard Prometheus/Grafana render được 3 panel (10) |
| **Code quality** | 35 | Runbook 1 trang, step actionable, có threshold cụ thể (15) · Script inject/revert idempotent (chạy lại được) (10) · Trace Jaeger liên hệ được từ alert tới hop lỗi (10) |

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — CAP simulator | Nhập môn, Java 17 zero-dep | **45–60 phút** | 10' đọc skeleton, 20' quorum + partition, 15' divergence + assertion, 10' chạy 2 scenario |
| **Lab 2** — Distributed rate limiter | Gần production, TypeScript | **60–90 phút** | 20' sliding window, 20' gossip sync, 15' đo oversell, 15–35' benchmark p99 + clock-skew test |
| **Lab 3** — Chaos partition testing (optional) | Staff-level | **60–90 phút** | 15' Toxiproxy, 20' inject + đo, 25–55' dashboard + runbook 1 trang |
| **Tổng 3 lab** | — | **2,5–4 giờ** | khớp với "lab 60'" mở rộng của PART 1 (làm tuần tự 2 buổi; Lab 3 có thể bỏ qua) |

Ước lượng cho PART 12 (assessment): **30–40 phút** cho 11 câu (hiểu biết 10' + tình huống 10' + thiết kế/tổng hợp 10–20').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q10)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | CAP theorem phát biểu gì? | Trong distributed system không thể đồng thời có C, A, P; khi partition xảy phải chọn C hoặc A (Brewer 2000, Gilbert-Lynch 2002). |
| **Q2** | "CA system" vs "system chạy tốt khi không partition"? | CA = không distributed (single node / trusted LAN); distributed thật thì P luôn hiện hữu → CA không khả thi; "chạy tốt khi không partition" chỉ là nhánh E của PACELC. |
| **Q3** | Vector clock làm gì? | Gắn vector `(node_id, counter)` mỗi write để detect concurrent updates → phát hiện conflict thay vì LWW. |
| **Q4** | Vì sao LWW nguy hiểm? | Writer "sau" theo clock vật lý có thể là writer "trước" theo logic → mất data im lặng, tệ hơn khi clock skew. |
| **Q5** | Sync vs async replication? | Sync: chờ majority → RPO=0 nhưng latency cao, availability thấp; async: trả lời ngay → RPO > 0 (mất data khi crash) nhưng availability cao. |
| **Q6** | PACELC bổ sung gì cho CAP? | Ngoài P→C/A, thêm Else (không partition) → chọn Latency hay Consistency; hầu hết hệ thống trade-off cả 2 nhánh. |
| **Q7** | 7 fallacies — 3 cái quan trọng nhất? | (1) Network is reliable, (2) Latency is zero, (4) The network is secure. |
| **Q8** | "Read-your-writes" là gì? | Sau khi client ghi X, mọi read tiếp theo của cùng client phải thấy X (hoặc mới hơn) — vd sửa profile rồi reload. |
| **Q9** | Khi nào chọn CP cho payment? | Khi money không tolerable double-spend/mất → sync replication 2AZ, quorum write 2/3, chấp nhận availability hit giờ partition. |
| **Q10** | Gossip protocol dùng để làm gì? | Anti-entropy (so sánh state qua Merkle tree) + failure detection (SWIM) — lan truyền O(log n) rounds, không cần leader. |

### Part 14 — Checklist tự đánh giá (gợi ý đối chiếu)

- ☑ **Giải thích CAP bằng 1 payment + 1 social feed**: payment = CP (tiền sai không được); feed = AP (stale 1s OK) — nêu được "khi partition chọn gì".
- ☑ **Chạy CapSimulator và giải thích output**: CP → `writesRejected > 0`, `divergence = 0`; AP → `divergence = 1` với `[$0, $100]`.
- ☑ **Per-operation consistency**: `GET /profile` = eventual (stale 1s OK), `POST /payment` = strong — consistency chọn theo operation, không theo hệ thống.
- ☑ **7 fallacies + 1 production example mỗi cái gần nhất**: network reliable → partition thật 14:32 (câu chuyện PART 2); latency zero → cross-region 50–150ms, luôn đo p99; network secure → attacker cắt link ép fail-open.
- ☑ **ADR 1 trang CP vs AP**: có Context (RPO/RTO) + Decision + Consequences + Reversal plan (xem Part D).
- ☑ **Vector clock vs LWW**: LWW chọn winner, vector clock *phát hiện* concurrent → biết có conflict để resolve có ý thức.
- ☑ **Chọn replication mode theo RPO/RTO**: RPO=0 → sync/quorum W > N/2; RPO > 0 OK → async; latency-sensitive → async hoặc N nhỏ.
- ☑ **Retry không idempotent = bug nghiêm trọng**: duplicate payment/order → fix bằng idempotency key + outbox/CDC.
- ☑ **Hoàn thành Lab 1 + Lab 2**: xem rubric mục 2.
- ☑ **Tự chấm PART 12 theo rubric**: mỗi câu hiểu biết ≥ 3 ý (khái niệm + nguyên nhân + ví dụ); tình huống có metric + rủi ro + runbook; thiết kế có model justification + diagram + trade-off; ADR đủ 4 khối.

### Câu hỏi mở PART 2 (đối chiếu nhanh)

- **"2 node cùng nhận write, ai đúng?"** → Không có câu trả lời đơn giản; đó chính là CAP: hoặc ngăn bằng quorum (CP, từ chối một phía), hoặc chấp nhận conflict + resolve bằng vector clock/LWW/CRDT (AP).
- **Vì sao không thể đồng thời C + A + P?** → Gilbert-Lynch: partition giữa 2 phía; write phía 1 phải thành công (A), read phía 2 phải trả giá trị mới (C) — nhưng phía 2 không nhận được message nào → mâu thuẫn.
- **Payment CP vs Dynamo AP vs Spanner CP?** → Tùy tolerance: tiền không được tồn tại 2 nơi → CP; social feed chấp nhận stale → AP; Dynamo chọn AP (reconciliation), Spanner chọn CP (TrueTime + reject write khi partition). Chọn theo business cost, không theo fashion kỹ thuật.

---

*Answer key tạo cho Lesson 21 — không sửa file HTML gốc.*
