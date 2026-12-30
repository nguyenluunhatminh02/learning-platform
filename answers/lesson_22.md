# Answer Key — Lesson 22: Consensus Algorithms: Paxos & Raft

> Nguồn: `lessons/stage-04/lesson_22.html` (Stage 4 · Module Distributed Systems · Lesson 22/15).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Định nghĩa ba thuộc tính của consensus và giải thích tại sao majority intersection đảm bảo agreement.**

- **Ba thuộc tính của consensus**:
  - **Agreement**: mọi process quyết định cùng một giá trị (không 2 giá trị mâu thuẫn cho cùng 1 slot).
  - **Validity** (non-triviality): giá trị được quyết định phải là giá trị đã được propose bởi ít nhất 1 process (không "bịa" ra giá trị mới).
  - **Termination**: mọi process không-crash cuối cùng cũng quyết định (hữu hạn bước).
- **Majority intersection**:
  - Với N node, majority = ⌈(N+1)/2⌉ (3 node → 2, 5 node → 3).
  - Hai tập majority bất kỳ của cùng 1 tập N node **luôn giao nhau tại ≥1 node** (vì |A| + |B| > N → |A ∩ B| ≥ 1 theo nguyên lý Dirichlet).
  - **Tại sao đảm bảo agreement**: nếu 2 process đều claim "đã commit giá trị X" và "đã commit giá trị Y ≠ X" tại cùng index, thì mỗi claim cần majority ack. Hai majority này phải giao nhau tại ít nhất 1 node — node đó không thể ack cả X lẫn Y (vì 1 node chỉ append 1 giá trị tại 1 index) → mâu thuẫn → không thể xảy ra. Đây chính là lý do Raft/Paxos dùng majority, không phải "tất cả" hay "bất kỳ".

**Câu 2 — FLP impossibility nói gì, và hệ thống thật (Raft) "lách" bằng cách nào?**

- **FLP impossibility (Fischer-Lynch-Paterson, 1985)**: trong mô hình **bất đồng bộ hoàn toàn** (message delay không giới hạn, không có clock), chỉ cần **1 process crash** là không thuật toán deterministic nào có thể đảm bảo cả **agreement** lẫn **termination**. Nghĩa là: hoặc chấp nhận có thể không bao giờ quyết định (vi phạm termination), hoặc chấp nhận có thể quyết định sai (vi phạm agreement).
- **Hệ thống thật "lách"**:
  - **Partial synchrony**: giả định thực tế rằng message delay có giới hạn trên (timeout) — không đúng 100% nhưng đủ tốt trong điều kiện bình thường.
  - **Randomized election timeout** (150-300ms trong Raft): phá deadlock split vote, biến liveness thành **probabilistic** (xác suất tiến lên = 1 khi mạng ổn định).
  - **Safety-first**: Raft luôn đảm bảo safety (không bao giờ commit sai) ngay cả khi liveness tạm thời mất (mạng partition, leader churn). Khi mạng ổn định trở lại, hệ thống tiến lên.
  - **Practical workability**: FLP là kết quả lý thuyết cho model worst-case; production dùng timeout + retry + monitoring để đạt liveness "đủ tốt".

**Câu 3 — Giải thích election restriction: tại sao candidate có log "up-to-date" hơn mới được thắng bầu?**

- **Election restriction**: candidate chỉ thắng election nếu log của nó **ít nhất là up-to-date** so với majority voter. So sánh theo thứ tự: (1) `lastLogTerm` cao hơn → up-to-date hơn; (2) nếu cùng `lastLogTerm` thì `lastLogIndex` dài hơn → up-to-date hơn.
- **Tại sao quan trọng**:
  - **Leader Completeness Property**: mọi committed entry phải có mặt ở mọi leader tương lai. Nếu leader mới có log "cũ hơn" (thiếu committed entry), nó có thể overwrite entry đó → mất data.
  - **Ví dụ failure mode**: S1 commit entry idx=5 term=2. S1 chết. S5 (chỉ có log đến idx=3) thắng bầu → S5 không biết entry idx=5 tồn tại → khi client re-send command, S5 ghi entry mới tại idx=5 term=3 → entry cũ mất.
  - **Election restriction ngăn điều này**: voter (follower) chỉ grant vote nếu candidate log ≥ follower log. Majority voter đều có entry idx=5 term=2 → candidate phải có entry đó mới thắng bầu → leader mới luôn có committed entry.
- **Tóm lại**: election restriction là cơ chế đảm bảo leader mới "biết" mọi thứ leader cũ đã commit — không có nó, log matching property bị phá vỡ.

**Câu 4 — Quy tắc commit của Raft tại sao không cho phép commit một entry của term cũ chỉ bằng cách đếm số replica? Mô tả race trong Figure 8 để trả lời.**

- **Commit rule**: leader chỉ commit entry của **term hiện tại** bằng cách đếm majority ack. Entry term cũ commit **gián tiếp** khi entry term hiện tại commit (nhờ log matching property).
- **Figure 8 race (5 node S1-S5)**:
  1. **Term 2**: S1 (leader) replicate entry idx=2 (term=2) đến S2 → mới 2/5 node, **chưa commit** (cần 3/5).
  2. **S1 chết**. S5 thắng bầu term=3 (votes từ S3, S4, S5 — S5 có log ngắn nhưng lastLogTerm cao hơn S3/S4 nhờ entry mới ghi term=3). S5 ghi entry **khác** tại idx=2 term=3.
  3. **S5 chết**. S1 restart, thắng bầu lại term=4 (votes từ S2, S3, S4 — S1 có entry idx=2 term=2, S2 cũng có → lastLogTerm=2 cao hơn S3/S4 lastLogTerm=0). S1 replicate tiếp entry term=2 → giờ entry idx=2 term=2 có trên 3/5 node (S1, S2, S3).
  4. **Nếu commit rule sai** (commit bằng cách đếm majority replicate bất kể term): S1 commit entry idx=2 term=2 → OK, có vẻ đúng.
  5. **S1 chết lần nữa**. S5 restart, thắng bầu lại term=5 (votes từ S2, S3, S4 — S5 có lastLogTerm=3 cao hơn lastLogTerm=2 của S1/S2/S3). S5 ghi đè idx=2 = term=3 → **entry term=2 bị mất** dù từng được commit!
- **Tại sao rule đúng ngăn điều này**: chỉ commit entry term hiện tại. Entry idx=2 term=2 không commit trực tiếp. Khi S1 (term=4) replicate entry term=4 mới tại idx=3 đến majority → commit idx=3 term=4 → entry idx=2 term=2 commit gián tiếp (vì log matching: nếu idx=3 term=4 giống nhau thì idx≤3 cũng giống nhau). S5 (term=5) không thể overwrite idx=2 vì nó phải có log up-to-date → phải có idx=3 term=4 → không thể ghi đè idx=2.
- **Tóm lại**: commit rule ngăn "committed entry bị overwrite bởi leader term cao hơn có log ngắn hơn".

**Câu 5 — Phân biệt heartbeat với election timeout và vai trò của randomized timeout chống split vote.**

- **Heartbeat** (50ms trong Raft demo):
  - Leader gửi `AppendEntries` rỗng (không có entry mới) định kỳ để "khẳng định quyền lực".
  - Follower nhận heartbeat → reset election timer → không bầu cử.
  - Mục đích: maintain authority, ngăn follower timeout.
- **Election timeout** (150-300ms random):
  - Follower không nhận heartbeat trong khoảng này → nghi leader chết → become Candidate.
  - Candidate gửi `RequestVote` đến mọi node, chờ majority grant.
  - Mục đích: phát hiện leader failure, khởi động election.
- **Randomized timeout chống split vote**:
  - **Split vote**: 2+ candidate cùng term, chia votes (ví dụ 3 node: A tự vote A, B tự vote B, C tự vote C → 1-1-1, không ai đạt majority=2).
  - **Nếu timeout cố định** (ví dụ 200ms cho mọi node): khi leader chết, cả 3 follower cùng timeout sau 200ms → cả 3 become Candidate term=1 → split vote → không ai thắng → term++ → lại cùng timeout → split vote lặp → livelock.
  - **Randomized timeout** (150-300ms): xác suất 2 node cùng timeout trong cùng 1ms là rất thấp. Node nào timeout trước → become Candidate term=1 → gửi RequestVote → node khác chưa timeout → vẫn là Follower → grant vote → Candidate thắng.
  - **Nếu vẫn split vote** (xác suất thấp): term++ → retry với timeout random mới → xác suất thắng cao hơn (vì range timeout rộng hơn → ít collision hơn).
- **Tóm lại**: heartbeat = "tôi vẫn sống"; election timeout = "tôi không nghe thấy leader, tôi ứng cử"; randomization = "tránh ứng cử đồng loạt".

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Cluster 3 node, leader chết, còn 2 follower: node A có log dài hơn nhưng term nhỏ hơn, node B có term lớn hơn nhưng log ngắn hơn — node nào thắng bầu, vì sao?**

- **Giả sử**: node A có log đến idx=10 term=2; node B có log đến idx=5 term=3.
- **Election restriction**: so sánh `lastLogTerm` trước, `lastLogIndex` sau.
  - Node A: lastLogTerm=2, lastLogIndex=10.
  - Node B: lastLogTerm=3, lastLogIndex=5.
  - Node B có lastLogTerm cao hơn (3 > 2) → **B up-to-date hơn** → B thắng bầu.
- **Tại sao term quan trọng hơn index**:
  - Term là logical clock — term cao hơn nghĩa là "gần đây hơn" trong lịch sử cluster.
  - Entry term=3 (dù ngắn hơn) có thể là committed entry từ leader term=3 (đã commit trước khi leader term=3 chết).
  - Entry term=2 (dù dài hơn) có thể là uncommitted entry từ leader term=2 (leader term=2 chết trước khi commit).
  - Nếu A thắng bầu (lastLogTerm=2), A có thể overwrite entry term=3 → mất committed entry.
  - Nếu B thắng bầu (lastLogTerm=3), B có log up-to-date hơn → không overwrite entry term=2 (vì log matching: B sẽ replicate entry term=2 từ A nếu cần, nhưng không overwrite).
- **Tóm lại**: node B thắng bầu vì election restriction ưu tiên lastLogTerm cao hơn — đảm bảo leader mới có committed entry mới nhất.

**Câu 7 — Metric `etcd_server_leader_changes_seen_total` tăng 10 lần/phút trong production K8s — chẩn đoán nguyên nhân gốc có thể có và đề xuất plan xử lý.**

- **Nguyên nhân gốc có thể** (theo thứ tự xác suất):
  1. **Disk latency cao** (phổ biến nhất): fsync WAL chậm (p99 > 500ms) → leader không gửi heartbeat đúng hạn (default 100ms) → follower timeout → bầu leader mới. Check: `etcd_disk_wal_fsync_duration_seconds` p99.
  2. **Network partition/jitter**: RTT giữa nodes tăng đột biến (noisy neighbor, switch issue, cross-AZ latency) → heartbeat delay → timeout. Check: `etcd_network_peer_round_trip_time_seconds`.
  3. **Election timeout quá ngắn**: default 1000ms nhưng RTT + jitter > 1000ms → false timeout. Check: `--election-timeout` flag.
  4. **CPU saturation**: leader không xử lý kịp heartbeat (CPU > 90%) → delay. Check: `process_cpu_seconds_total`.
  5. **Clock skew**: NTP drift → election timeout không đồng bộ. Check: `node_timex_offset_seconds`.
- **Plan xử lý**:
  1. **Immediate (5 phút)**:
     - Check dashboard: `etcd_server_leader_changes_seen_total` rate, `etcd_disk_wal_fsync_duration_seconds` p99, `etcd_network_peer_round_trip_time_seconds` p99.
     - Nếu disk latency cao: check disk I/O (iostat, noisy neighbor), consider upgrade SSD → NVMe.
     - Nếu network jitter: check AZ placement, switch logs.
  2. **Short-term (30 phút)**:
     - Tune `--election-timeout` (default 1000ms) > RTT p99 + jitter (ví dụ: nếu RTT p99=200ms, set timeout=2000ms).
     - Tune `--heartbeat-interval` (default 100ms) < RTT p99 / 2 (ví dụ: nếu RTT p99=200ms, set heartbeat=50ms).
     - Restart etcd nodes rolling (không mất quorum).
  3. **Long-term (tuần)**:
     - Disk riêng cho etcd (không share với application).
     - Monitor + alert: leader change rate > 5/phút → PagerDuty.
     - Capacity planning: nếu write load cao, consider 5-node cluster (majority=3, chịu 2 failure) hoặc shard data.
     - Runbook: leader change → check disk → check network → check CPU → check clock.
- **Tóm lại**: 80% case là disk latency; đo trước, tune sau, monitor liên tục.

**Câu 8 — Team muốn "ghi 1 node rồi fire-and-forget replicate" cho config service — phân tích incident có thể xảy ra, đề xuất 2 hướng sửa khác nhau kèm trade-off của từng hướng.**

- **Incident có thể xảy ra**:
  - **Lost write**: client ghi node A, A ack "OK", nhưng chưa replicate sang B, C. A chết → client tin config đã bền, nhưng B, C không có → khi client đọc từ B (leader mới), giá trị cũ → rollback sai → outage.
  - **Split-brain**: network partition, A (minority) nhận write, B+C (majority) bầu leader mới, nhận write khác → 2 giá trị mâu thuẫn → inconsistent state.
  - **Ví dụ thực tế**: feature flag `flash_sale=ON` ghi A, A chết trước khi replicate, B leader mới đọc `flash_sale=OFF` → không bật flash sale → mất doanh thu.
- **Hướng sửa 1: Dùng consensus (Raft/etcd)**:
  - **Cách làm**: client ghi leader, leader replicate đến majority (2/3 node) → commit → ack "OK". Nếu không đạt majority → timeout → client retry.
  - **Trade-off**:
    - Ưu: strong consistency, không lost write, không split-brain.
    - Nhược: latency cao hơn (chờ majority RTT + fsync), throughput thấp hơn (bởi fsync), phức tạp hơn (cần chạy etcd cluster).
  - **Khi nào dùng**: config quan trọng (feature flag, distributed lock, transaction coordinator), mất data không chấp nhận được.
- **Hướng sửa 2: Dùng quorum ghi/đọc (Dynamo-style, eventual consistency)**:
  - **Cách làm**: client ghi W=1 node (bất kỳ), ack "OK" ngay. Read R=2 node (majority) → đọc giá trị mới nhất. Conflict resolution: last-writer-win (LWW) hoặc vector clock.
  - **Trade-off**:
    - Ưu: latency thấp (không chờ majority write), throughput cao, availability cao (ghi được khi 1 node sống).
    - Nhược: eventual consistency (read có thể stale), conflict resolution phức tạp (LWW mất intent, vector clock tốn memory), không strong consistency.
  - **Khi nào dùng**: config ít quan trọng (UI preference, cache), chấp nhận stale read tạm thời, cần availability cao.
- **Khuyến nghị**: config service thường cần strong consistency → dùng etcd (Hướng 1). Nếu team muốn trade-off availability cho latency, dùng Hướng 2 nhưng phải có conflict resolution strategy rõ ràng (ví dụ: version vector + manual merge UI).

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế distributed lock service (như Chubby/ZK) 5 node dùng Raft: API, lease/session expiry, fencing token, failure story khi holder chết, tại sao lock phải gắn epoch/term.**

- **API**:
  ```
  POST /lock/acquire
  Body: {"lock_name": "job_scheduler", "client_id": "worker-1", "ttl_ms": 30000}
  Response: {"token": "fencing_token_123", "expires_at": 1700000000000}

  POST /lock/release
  Body: {"lock_name": "job_scheduler", "token": "fencing_token_123"}
  Response: {"success": true}

  POST /lock/heartbeat
  Body: {"lock_name": "job_scheduler", "token": "fencing_token_123", "extend_ms": 30000}
  Response: {"expires_at": 1700000030000}
  ```
- **Lease/session expiry**:
  - Lock gắn TTL (time-to-live). Holder phải gửi heartbeat định kỳ (ví dụ: mỗi 10s) để extend lease.
  - Nếu holder chết (crash, network partition), không gửi heartbeat → lease expire → lock tự động release.
  - **Fencing token**: mỗi lock acquire trả về token = Raft term + sequence number (ví dụ: `term=5, seq=42`). Token này dùng để "fence" (chặn) holder cũ khỏi ghi vào shared resource.
- **Failure story khi holder chết**:
  1. Worker-1 acquire lock `job_scheduler`, token=`term=5, seq=42`, TTL=30s.
  2. Worker-1 bắt đầu xử lý job (ví dụ: send email batch).
  3. Worker-1 crash (OOM) sau 5s, không gửi heartbeat.
  4. 30s sau, lease expire → lock release.
  5. Worker-2 acquire lock, token=`term=5, seq=43`.
  6. Worker-2 bắt đầu xử lý job (cùng job với Worker-1 → duplicate processing).
  7. **Vấn đề**: Worker-1 (nếu restart) có thể tiếp tục xử lý job → conflict với Worker-2.
  8. **Giải pháp**: shared resource (ví dụ: database) kiểm tra fencing token. Worker-1 gửi UPDATE với token=`term=5, seq=42` → DB reject vì token cũ (hiện tại là `term=5, seq=43`). Worker-1 biết mình đã mất lock → dừng.
- **Tại sao lock phải gắn epoch/term**:
  - **Epoch/term = logical clock** — tăng dần mỗi lần leader change.
  - Nếu lock chỉ gắn sequence number (không có term), khi leader change, sequence number reset → token cũ có thể trùng token mới → fencing fail.
  - Nếu lock gắn `term + seq`, token luôn unique (vì term tăng dần, seq tăng dần trong term) → fencing chính xác.
  - **Ví dụ**: token=`term=5, seq=42` vs token=`term=6, seq=1` → term=6 mới hơn → token cũ bị reject.
- **Tóm lại**: distributed lock = Raft-backed lease + fencing token (term+seq) + shared resource kiểm tra token.

**Câu 10 — Thiết kế config/feature-flag service multi-region: region-local read so với global consensus write — chọn kiến trúc phù hợp và phân tích hành vi khi partition theo CAP.**

- **Yêu cầu**:
  - Config/feature flag cần strong consistency cho write (không 2 region ghi mâu thuẫn).
  - Read cần low latency (region-local, không cross-region RTT).
  - Multi-region (ví dụ: us-east, eu-west, ap-south).
- **Kiến trúc**:
  - **Write**: global consensus (etcd cluster 5 node cross-region, hoặc etcd cluster per-region với leader election global). Client ghi vào leader global (có thể cross-region RTT ~ 200ms).
  - **Read**: region-local replica (etcd follower trong region). Client đọc từ follower (local RTT ~ 1ms). Dùng **follower read** (Raft extension: follower read được nếu leader confirm nó up-to-date).
  - **Sync**: etcd Raft replicate log cross-region (async, nhưng strong consistency vì commit cần majority).
- **Hành vi khi partition theo CAP**:
  - **Partition giữa 2 region** (ví dụ: us-east mất kết nối eu-west):
    - **Write**: nếu majority (3/5 node) vẫn ở us-east + ap-south → write OK. Nếu majority split (2 us-east, 2 eu-west, 1 ap-south) → không majority → write fail (cluster từ chối ghi, thà unavailable còn hơn inconsistent).
    - **Read**: region-local follower vẫn đọc được (nếu nó có committed data). Nếu follower chưa replicate entry mới nhất → read stale (nhưng không sai, vì entry chưa commit).
    - **CAP trade-off**: chọn CP (consistency + partition tolerance). Khi partition, cluster hy sinh availability (không ghi được) để đảm bảo consistency (không ghi mâu thuẫn).
  - **Partition trong region** (ví dụ: us-east nội bộ partition):
    - Nếu us-east có 2/5 node → minority → không ghi được (cần 3/5 majority).
    - Read từ follower us-east vẫn OK (nếu follower có committed data).
- **Alternative kiến trúc**:
  - **Region-local etcd + global sync**: mỗi region có etcd cluster riêng (3 node). Write ghi vào region-local etcd, async replicate sang region khác (CRDT hoặc last-writer-win). Trade-off: eventual consistency (read có thể stale cross-region), nhưng write latency thấp (local RTT).
  - **Khi nào dùng**: nếu business chấp nhận eventual consistency cross-region (ví dụ: feature flag không quan trọng, có thể delay 1 phút).
- **Khuyến nghị**: config/feature flag thường cần strong consistency → dùng global etcd cluster (CP). Nếu latency write quá cao, consider region-local etcd + async sync (eventual) nhưng phải có conflict resolution strategy.

---

### Part D — 1 bài tổng hợp (incident postmortem)

**Câu 11 — Viết incident postmortem 1 trang cho sự cố "etcd leader churn caused K8s API outage": timeline, chuỗi root cause (truy ngược từ symptom về nguyên nhân gốc), 5 whys, các remediation cụ thể và biện pháp preventive để sự cố không tái diễn.**

**Incident Postmortem: etcd Leader Churn → K8s API Outage**

**Date**: 2026-12-15 14:00-14:45 UTC  
**Severity**: SEV-1 (K8s control plane unavailable, deployment rollout stalled)  
**Impact**: 45 phút, 120 deployments không thể rollout, 30 pod scheduling delays  

**Timeline**:
- **14:00**: Disk I/O spike trên etcd node-1 (noisy neighbor từ application pod cùng node).
- **14:02**: `etcd_disk_wal_fsync_duration_seconds` p99 tăng từ 20ms → 800ms.
- **14:03**: Leader node-1 không gửi heartbeat đúng hạn (default 100ms) → follower node-2, node-3 timeout.
- **14:04**: node-2 thắng bầu term=15 → leader mới.
- **14:05**: node-1 recover (fsync chậm nhưng không chết), thấy term cao hơn → step down.
- **14:06**: Client (K8s API server) retry write đến node-1 (leader cũ) → timeout → retry node-2.
- **14:07**: node-2 disk latency cũng cao (cùng noisy neighbor) → fsync chậm → follower timeout.
- **14:08**: node-3 thắng bầu term=16.
- **14:09-14:30**: Leader churn lặp lại 10 lần/phút (metric `etcd_server_leader_changes_seen_total` tăng đột biến).
- **14:30**: On-call phát hiện alert, check dashboard → thấy disk latency cao.
- **14:35**: Migrate etcd node sang disk riêng (NVMe) → fsync p99 giảm về 15ms.
- **14:40**: Leader churn dừng, cluster ổn định.
- **14:45**: K8s API server recover, deployment rollout tiếp tục.

**Root Cause Chain** (truy ngược từ symptom):
1. **Symptom**: K8s API outage (deployment rollout stall).
2. **Why**: K8s API server không ghi được vào etcd (timeout).
3. **Why**: etcd leader churn (change 10 lần/phút) → client không biết leader nào ổn định.
4. **Why**: Leader không gửi heartbeat đúng hạn → follower timeout → bầu leader mới.
5. **Why**: Leader fsync WAL chậm (p99 800ms > heartbeat interval 100ms).
6. **Why (root cause)**: Disk I/O spike do noisy neighbor (application pod cùng node ghi nhiều).

**5 Whys**:
1. **Why K8s API outage?** → etcd leader churn.
2. **Why leader churn?** → fsync chậm, heartbeat delay.
3. **Why fsync chậm?** → Disk I/O spike.
4. **Why disk I/O spike?** → Noisy neighbor (application pod cùng node).
5. **Why noisy neighbor?** → etcd không có disk riêng, share với application.

**Remediation**:
- **Immediate**: Migrate etcd sang disk riêng (NVMe), tune `--election-timeout=2000ms` > RTT p99 + jitter.
- **Short-term**: Add alert `etcd_disk_wal_fsync_duration_seconds` p99 > 100ms → PagerDuty. Add runbook "leader churn → check disk latency".
- **Long-term**: etcd node placement policy (dedicated node, không share với application). Capacity planning: nếu write load cao, consider 5-node cluster.

**Preventive Measures**:
- **Monitoring**: `etcd_server_leader_changes_seen_total` rate > 5/phút → alert. `etcd_disk_wal_fsync_duration_seconds` p99 > 100ms → alert.
- **Capacity planning**: etcd disk SLO (p99 < 100ms), election timeout > RTT p99 + jitter.
- **Runbook**: leader churn → check disk → check network → check CPU → check clock.
- **DR plan**: backup snapshot định kỳ, restore procedure khi quorum mất.
- **Organizational**: training on-call engineer về Raft/etcd ops, quarterly drill leader failure.

**Lessons Learned**:
- etcd disk latency là nguyên nhân phổ biến nhất của leader churn.
- Election timeout phải tune theo RTT thực tế, không dùng default.
- etcd cần disk riêng, không share với application.
- Monitoring + alert + runbook là bắt buộc cho production etcd.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — "Toy Raft in Java" (Lab Nền Tảng)

**Problem**: Implement `RaftNode` với RequestVote/AppendEntries in-memory, 3-5 node mô phỏng.

**Gợi ý chi tiết**:

1. **Persistent state (mô phỏng bằng file)**:
   - `currentTerm`, `votedFor`, `log[]` phải persist trước khi respond RPC.
   - Mô phỏng: ghi vào file `node-{id}.state` (JSON) sau mỗi thay đổi.
   - **Quan trọng**: persist BEFORE ack (không persist sau khi respond).

2. **Randomized election timeout**:
   - `electionTimeout = 150 + random.nextInt(150)` (150-300ms).
   - Reset timer khi nhận heartbeat từ leader hoặc grant vote.

3. **RequestVote handler**:
   ```java
   VoteResponse handleRequestVote(RequestVoteReq req) {
       if (req.term > currentTerm) {
           currentTerm = req.term;
           votedFor = null;
           role = Role.FOLLOWER;
       }
       boolean voteGranted = false;
       if (req.term == currentTerm && (votedFor == null || votedFor.equals(req.candidateId))) {
           // Election restriction: candidate log must be up-to-date
           LogEntry myLast = getLastLogEntry();
           boolean logOk = (req.lastLogTerm > myLast.term) ||
                          (req.lastLogTerm == myLast.term && req.lastLogIndex >= myLast.index);
           if (logOk) {
               votedFor = req.candidateId;
               voteGranted = true;
               resetElectionTimeout();
           }
       }
       return new VoteResponse(currentTerm, voteGranted);
   }
   ```

4. **AppendEntries handler**:
   ```java
   AppendEntriesResponse handleAppendEntries(AppendEntriesReq req) {
       if (req.term < currentTerm) {
           return new AppendEntriesResponse(currentTerm, false, 0);
       }
       if (req.term > currentTerm || role != Role.FOLLOWER) {
           currentTerm = req.term;
           role = Role.FOLLOWER;
           votedFor = null;
       }
       resetElectionTimeout();
       // Log consistency check
       if (req.prevLogIndex > 0) {
           if (log.size() < req.prevLogIndex || log.get(req.prevLogIndex - 1).term != req.prevLogTerm) {
               return new AppendEntriesResponse(currentTerm, false, log.size());
           }
       }
       // Append entries
       for (LogEntry entry : req.entries) {
           if (log.size() < entry.index) {
               log.add(entry);
           } else if (log.get(entry.index - 1).term != entry.term) {
               log.subList(entry.index - 1, log.size()).clear();
               log.add(entry);
           }
       }
       // Update commitIndex
       if (req.leaderCommit > commitIndex) {
           commitIndex = Math.min(req.leaderCommit, log.size());
           applyCommitted();
       }
       return new AppendEntriesResponse(currentTerm, true, log.size());
   }
   ```

5. **Commit rule (chỉ commit entry term hiện tại)**:
   ```java
   void maybeAdvanceCommitIndex() {
       // Leader only: find highest N such that majority of matchIndex[i] >= N and log[N].term == currentTerm
       for (int n = log.size(); n > commitIndex; n--) {
           if (log.get(n - 1).term != currentTerm) continue; // chỉ commit entry term hiện tại
           int acks = 1; // leader counts
           for (String followerId : matchIndex.keySet()) {
               if (matchIndex.get(followerId) >= n) acks++;
           }
           if (acks > clusterSize / 2) {
               commitIndex = n;
               applyCommitted();
               break;
           }
       }
   }
   ```

6. **Invariant checker**:
   - 0 dual-leader cùng term: `assert leadersPerTerm.get(term).size() <= 1`.
   - Log matching: nếu 2 node cùng idx và term → toàn bộ prefix giống nhau.

**Rubric chấm**:

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|---|---|---|
| **Functional** | 10/10 test case xanh (normal election, kill leader, partition minority, stale term, duplicate vote, log divergence, Figure-8 commit rule, restart re-sync, mất majority, snapshot) | < 8/10 test case xanh |
| **Performance** | 0 dual-leader trong 1000 lượt mô phỏng ngẫu nhiên | > 0 dual-leader |
| **Code quality** | Code dễ đọc, có comment giải thích invariant, persist BEFORE ack | Code khó hiểu, thiếu comment, persist sau ack |

**Acceptance criteria**:
- 10/10 test xanh.
- 0 dual-leader cùng term trong 1000 lượt mô phỏng ngẫu nhiên.
- Log matching invariant luôn true.

---

### Lab 2 — "Mini etcd: Raft-backed KV Store 3 Node" (Lab Gần Production)

**Problem**: KV store 3 node dùng thư viện Raft thật (jRaft/Atomix/hashicorp-raft) hoặc Lab 1 code + HTTP layer.

**Gợi ý chi tiết**:

1. **HTTP API**:
   ```java
   // PUT /kv/{key}
   server.createContext("/kv/", exchange -> {
       String key = exchange.getRequestURI().getPath().substring("/kv/".length());
       if (exchange.getRequestMethod().equals("PUT")) {
           String value = new String(exchange.getRequestBody().readAllBytes());
           // Append to Raft log, wait majority commit
           CompletableFuture<Boolean> future = raftNode.propose("SET " + key + "=" + value);
           boolean committed = future.get(5, TimeUnit.SECONDS); // timeout 5s
           if (committed) {
               exchange.sendResponseHeaders(200, 2);
               exchange.getResponseBody().write("OK".getBytes());
           } else {
               exchange.sendResponseHeaders(503, 11);
               exchange.getResponseBody().write("NOT LEADER".getBytes());
           }
       } else if (exchange.getRequestMethod().equals("GET")) {
           // Read from state machine (leader hoặc follower với ReadIndex)
           String value = stateMachine.get(key);
           exchange.sendResponseHeaders(200, value.length());
           exchange.getResponseBody().write(value.getBytes());
       }
   });
   ```

2. **Leadership-aware routing**:
   - Follower trả về redirect hint: `302 Location: http://leader:port/kv/{key}`.
   - Client retry với leader hint.

3. **Persistent log (WAL file)**:
   - Dùng thư viện Raft (jRaft/Atomix) có sẵn WAL.
   - Nếu tự viết: ghi log vào file `node-{id}.wal` trước khi ack.

4. **Test cases**:
   - **Crash 1/3**: kill leader, đo failover time (kill → PUT thành công lại). Expect: < 2s.
   - **Crash 2/3**: kill 2 node, cluster từ chối ghi (không split-brain).
   - **Heal partition**: kill 1 node, PUT success, heal node, GET từ node khác → value intact.

**Rubric chấm**:

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|---|---|---|
| **Functional** | 5 experiment có số đo (ms), PUT/GET đúng, leadership routing đúng | < 3 experiment, PUT/GET sai |
| **Performance** | Failover < 2s đo được | Failover > 5s |
| **Code quality** | 0 dual-leader trong log, code dễ đọc, có error handling | > 0 dual-leader, code khó hiểu |

**Acceptance criteria**:
- 5 experiment có số đo (ms).
- 0 dual-leader trong log.
- Failover < 2s.

---

### Lab 3 — "Consensus Hay Không?" (Phân Tích, Liên Lesson 21 & 23)

**Problem**: 3 tình huống — (a) config/feature flag service, (b) shopping cart eventual, (c) distributed lock cho job scheduler — chọn Raft/etcd vs quorum Dynamo-style vs 2PC/Saga, viết memo 1 trang.

**Gợi ý chi tiết**:

**Tình huống (a): Config/feature flag service**

- **Yêu cầu consistency**: strong consistency (không 2 region ghi mâu thuẫn, không stale read quá lâu).
- **Chịu được bao lâu không khả dụng?**: vài giây OK, vài phút không OK (deployment stall).
- **Mất bao nhiêu dữ liệu không chấp nhận?**: mất config = outage → không chấp nhận.
- **Lựa chọn**: **Raft/etcd** (strong consistency, ordered log).
- **Điều kiện đảo ngược**: nếu business chấp nhận eventual consistency (feature flag không quan trọng, delay 1 phút OK) → quorum Dynamo-style.
- **Failure story nếu chọn sai**: chọn Dynamo-style → 2 region ghi mâu thuẫn → feature flag `flash_sale=ON` ở us-east, `flash_sale=OFF` ở eu-west → inconsistent user experience.

**Tình huống (b): Shopping cart**

- **Yêu cầu consistency**: eventual consistency OK (conflict resolution: last-writer-win).
- **Chịu được bao lâu không khả dụng?**: không chịu được (shopping cart phải available 24/7).
- **Mất bao nhiêu dữ liệu không chấp nhận?**: mất cart = mất doanh thu → không chấp nhận, nhưng stale read tạm thời OK.
- **Lựa chọn**: **Quorum Dynamo-style** (high availability, low latency, eventual consistency).
- **Điều kiện đảo ngược**: nếu cart gắn với payment (checkout) → cần strong consistency → Raft/etcd.
- **Failure story nếu chọn sai**: chọn Raft/etcd → network partition → cart unavailable → mất doanh thu.

**Tình huống (c): Distributed lock cho job scheduler**

- **Yêu cầu consistency**: strong consistency (không 2 worker cùng giữ lock).
- **Chịu được bao lâu không khả dụng?**: vài giây OK (job delay), vài phút không OK (SLA breach).
- **Mất bao nhiêu dữ liệu không chấp nhận?**: 2 holder = duplicate processing → không chấp nhận.
- **Lựa chọn**: **Raft/etcd** (strong consistency, fencing token).
- **Điều kiện đảo ngược**: nếu job idempotent (duplicate OK) → không cần lock, dùng quorum Dynamo-style.
- **Failure story nếu chọn sai**: chọn Dynamo-style → 2 worker cùng giữ lock → duplicate job processing → send email 2 lần.

**Rubric chấm**:

| Tiêu chí | Đạt (Pass) | Không đạt (Fail) |
|---|---|---|
| **Functional** | Mỗi tình huống có quyết định + lý do + "điều kiện đảo ngược" + failure story | Thiếu 1 trong 4 yếu tố |
| **Performance** | N/A (phân tích, không đo) | N/A |
| **Code quality** | Memo rõ ràng, có sơ đồ dữ liệu, bảng so sánh | Memo khó hiểu, thiếu sơ đồ |

**Acceptance criteria**:
- Mỗi tình huống có quyết định + lý do + "điều kiện đảo ngược".
- Failure story cụ thể, có symptom và cách phát hiện.

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Thời gian ước tính | Ghi chú |
|---|---|---|---|
| **Lab 1 — Toy Raft in Java** | Cơ bản | 60-90 phút | Implement RaftNode từ đầu, chạy 10 test case. Nếu dùng code demo trong bài làm starter, giảm còn 40-60 phút. |
| **Lab 2 — Mini etcd KV Store** | Trung cấp | 90-120 phút | Dùng thư viện Raft (jRaft/Atomix) + HTTP layer. Nếu tự viết Raft + HTTP, tăng lên 120-150 phút. |
| **Lab 3 — Consensus Hay Không?** | Phân tích | 30-45 phút | Viết memo 1 trang cho 3 tình huống. Không cần code, chỉ phân tích. |
| **Tổng** | | 180-255 phút | 3-4 giờ. Nếu làm tuần tự (Lab 1 → 2 → 3), tổng thời gian có thể giảm 10-20% do reuse code. |

**Khuyến nghị**:
- **Nếu mới học Raft**: làm Lab 1 trước (60-90 phút), nghỉ 15 phút, làm Lab 2 (90-120 phút), nghỉ 15 phút, làm Lab 3 (30-45 phút).
- **Nếu đã hiểu Raft**: skip Lab 1, làm Lab 2 (90-120 phút) + Lab 3 (30-45 phút).
- **Nếu chỉ muốn phân tích**: chỉ làm Lab 3 (30-45 phút).

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q10)

**Q1: Consensus gồm 3 thuộc tính gì?**
- Agreement (không 2 giá trị mâu thuẫn), Validity (giá trị được propose mới được decide), Termination (quyết định đến hữu hạn khi majority sống).

**Q2: FLP impossibility?**
- Model bất đồng bộ, 1 crash đủ để không thuật toán nào vừa safety vừa liveness — dùng timeout/randomization.

**Q3: Số node tối thiểu sống để ghi được?**
- ⌈(N+1)/2⌉ — 3 node cần 2, 5 node cần 3.

**Q4: Term trong Raft dùng để làm gì?**
- Logical clock tăng dần, phát hiện stale leader/message; 1 vote per term (votedFor).

**Q5: Tại sao election timeout phải random?**
- Tránh split vote đồng loạt và tránh bầu leader partitioned minority quá nhanh.

**Q6: Log Matching Property?**
- Hai log giống nhau tại index i (cùng term) → mọi index ≤ i cũng giống; commit apply cùng thứ tự.

**Q7: Tại sao không commit entry term cũ bằng majority replicate?**
- Figure 8 — leader term cao có thể overwrite trước khi commit — chỉ commit gián tiếp qua entry term hiện tại.

**Q8: Raft khác Paxos ở đâu (chính)?**
- Leader explicit + term + log số liên tục + rules cụ thể — dễ implement/verify; Paxos thiếu cấu trúc này.

**Q9: Quorum ghi/đọc (Dynamo) khác Raft?**
- Không có thứ tự/leader, chấp nhận conflict (LWW); Raft có log thứ tự tuyệt đối, strong consistency.

**Q10: Khi nào KHÔNG cần consensus?**
- Khi eventual/commutative chấp nhận được (giỏ hàng, cache) — consensus tốn latency + operational cost.

---

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- **Giải thích được Figure 8 (tại sao không commit entry term cũ)**: xem Câu 4 Part A.
- **Chạy được Lab 2 với failover <2s đo được**: xem Lab 2 rubric.
- **Trả lời được "tại sao không vote lại ngay khi miss heartbeat"**: cần randomized timeout để tránh split vote (xem Câu 5 Part A).
- **Chọn được Raft vs quorum vs 2PC cho 3 tình huống Lab 3**: xem Lab 3 gợi ý.
- **Đọc được leader change metrics (`etcd_server_leader_changes_seen_total`, `etcd_disk_wal_fsync_duration_seconds`)**: xem Câu 7 Part B.
- **Hiểu được majority intersection (tại sao 2 majority luôn giao ≥1)**: xem Câu 1 Part A.
- **Phân biệt được Raft vs Paxos (ưu/nhược)**: xem Q8 Flashcards + Part 9 bảng so sánh.
- **Biết khi nào KHÔNG cần consensus (eventual OK)**: xem Q10 Flashcards + Part 11 Staff Perspective.

---

### Câu hỏi mở Part 2 (đối chiếu nhanh)

**"Nếu mỗi node 'ghi rồi báo OK' mà không cần majority, điều gì xảy ra khi network partition?"**
- Split-brain: 2 node đều nhận write khác nhau → inconsistent state. Xem Câu 8 Part B.

**"Tại sao 'bầu leader bằng cách vote ngay khi heartbeat miss 1 lần' lại tạo ra 2 leader?"**
- Không có randomized timeout → nhiều node cùng timeout → split vote → không ai thắng → term++ → lặp. Nếu timeout cố định và network jitter → 2 node cùng timeout trong cùng term → 2 leader. Xem Câu 5 Part A.

**"Cần bao nhiêu node sống để hệ thống vẫn ghi được? ⌈(N+1)/2⌉ lấy từ đâu?"**
- Majority = ⌈(N+1)/2⌉ để đảm bảo 2 majority bất kỳ giao ≥1 node (nguyên lý Dirichlet). Xem Câu 1 Part A.

---

**Hoàn thành**: Answer Key — Lesson 22: Consensus Algorithms: Paxos & Raft  
**Ngày tạo**: 2026-12-22  
**Người tạo**: Claude Code (automated answer key generation)
