# Answer Key — Lesson 36: Performance Profiling and Optimization — Đo trước, Tối ưu sau

> Nguồn: `lessons/stage-05/lesson_36.html` (Stage 5 · Module Performance · Lesson 36).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment, 11 câu), gợi ý/đáp án chi tiết + rubric cho lab PART 10, ước lượng thời gian từng lab, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Vì sao p99 quan trọng hơn average trong SLA API? Hãy lấy ví dụ một phân bố có cùng average nhưng trải nghiệm người dùng khác nhau.**

- **Average che mất tail**: trung bình là 1 con số duy nhất gộp cả 99% request nhanh và 1% request chậm. SLA theo average "đạt" trong khi 1% khách hàng (1000 người/giờ ở 100 RPS) chịu trải nghiệm rất tệ.
- **Ví dụ cùng average = 40ms**:
  - **Phân bố A**: 99 request × 10ms + 1 request × 3910ms → avg = (99×10 + 3910)/100 = **40ms**; nhưng p99 = **3910ms** — một user chờ gần 4 giây, vượt SLA p99 < 200ms.
  - **Phân bố B**: 100 request × 40ms → avg = **40ms**; p99 = 40ms — mọi user đều ổn.
- Cả hai pass SLA tính bằng average, nhưng trải nghiệm hoàn toàn khác. **p99 (và p95) đo đúng "1% khách hàng tồi tệ nhất"** — thứ khách hàng thật sự cảm nhận và khiến họ abandon/thất vọng.
- Ngoài ra percentile **không tuyến tính**: không thể lấy p99 của p99 hay trung bình p99 các node — phải dùng histogram (HdrHistogram) để merge phân bố (xem flashcard Q2).

**Câu 2 — Phân biệt sampling profiler và instrumentation tracing — mỗi loại trả lời câu hỏi gì, khi nào dùng cái nào?**

| | Sampling profiler | Instrumentation tracing |
|---|---|---|
| Cơ chế | Đọc stack định kỳ (1–100Hz) | Ghi điểm bắt/kết thúc mỗi thao tác (span) |
| Overhead | Thấp, độ chính xác ~ xác suất | Cao hơn, nhưng có span thời gian chính xác từng bước |
| Trả lời câu hỏi | **"Code nào tiêu tốn CPU?"** (frame nào nóng) | **"Request mất thời gian ở đâu trong chuỗi service?"** |

- **Dùng sampling** khi cần tìm CPU hotspot: flame graph, JFR continuous, `--cpu-prof`, async-profiler. Phù hợp bật liên tục (overhead thấp).
- **Dùng tracing** khi cần thời gian từng bước, cross-service, join với DB/pool (OpenTelemetry spans). Phù hợp điều tra "request đi qua đâu, chờ ở đâu" — đặc biệt I/O wait mà sampling CPU không thấy.
- **Kết hợp**: metrics cho biết *khi nào* (SLO breach), tracing cho biết *ở đâu trong chuỗi*, profiling cho biết *frame nào* — đúng thứ tự Measure → Profile.

**Câu 3 — Giải thích observer effect trong profiling và ít nhất 2 cách giảm ảnh hưởng của nó.**

- **Observer effect**: bản thân việc profile làm chậm code đang đo (đọc stack, ghi event, sampling) → số liệu có sai số; so sánh absolute giữa "có profile" và "không profile" là sai.
- **Cách giảm** (chọn ≥2):
  1. **Dùng sampling với overhead thấp** (JFR sampling event, async-profiler, sampling rate thấp như 1–100Hz) thay vì instrumentation chi tiết từng dòng.
  2. **Chạy profile trên môi trường gần production** (staging có load thật) và chấp nhận sai số — không so sánh absolute giữa 2 điều kiện profile khác nhau.
  3. **Giới hạn thời lượng/rate**: đặt time-box (vd. 60s), sampling rate, alert khi overhead vượt ngưỡng — không chạy profiler không giới hạn trên production.
  4. **Tránh allocation profiling quá sâu trên prod** (có thể overhead lớn, thậm chí OOM) — chỉ bật khi điều tra có chủ đích.

**Câu 4 — Amdahl's Law: nếu tối ưu 20% code đang chạy 80% thời gian với speedup = 10×, speedup tổng tối đa là bao nhiêu? Tính toán cụ thể.**

- Công thức: **S = 1 / (1 − p + p/s)** với p = 0.8 (phần bị tối ưu), s = 10.
- S = 1 / (1 − 0.8 + 0.8/10) = 1 / (0.2 + 0.08) = 1 / 0.28 ≈ **3.57×**.
- Nhận xét: dù code mục tiêu nhanh gấp 10 lần, hệ thống chỉ nhanh ~3.57 lần — 20% còn lại (không thể tối ưu) chặn ở 0.2. Nếu s → ∞ → max = 1/0.2 = **5×**.
- Đảo chiều ví dụ bài: tối ưu 5% code chạy 5% thời gian, s→∞ → max ≈ 1/0.95 ≈ 1.053× — gần như vô nghĩa → phải chọn hotspot (80/20) trước.

**Câu 5 — Vì sao benchmark không warmup / không JIT-aware có thể cho kết quả sai trên JVM? Kể ít nhất 3 bẫy.**

1. **Đo cả thời gian JIT compile**: code chạy bằng interpreter (C0/C1) trước khi C2 biên dịch xong → request đầu đo thời gian *biên dịch*, không phải *chạy* steady-state → sai lệch lớn; fix: warmup + bỏ mẫu đầu (`@Warmup`, `WARMUP=2000` trong PerfBench).
2. **Dead code elimination (DCE)**: result không được dùng → JIT chứng minh bài toán không có side effect → xóa cả vòng lặp → benchmark "nhanh vô lý"; fix: **blackhole** (`volatile` write như `BLACKHOLE = json`, hoặc JMH `Blackhole.consume`).
3. **Escape analysis / scalar replacement**: object không "thoát" khỏi method bị JIT thay bằng biến thuần → allocation/GC trong benchmark biến mất hoàn toàn → đo sai allocation churn; fix: JMH, ensure object escape (blackhole), đại diện workload thật.
4. **Bẫy khác (nêu thêm được)**: sai đơn vị (µs ghi nhầm ms); không representative workload (hit/miss cache, payload khác production); so sánh different JVM flags/machine; thiếu nhiều fork (`@Fork`) nên kết quả lệch giữa các lần chạy.
- **Cách tránh tổng quát**: dùng **JMH** (`@Benchmark`, `@Warmup`, `@Fork`, `Blackhole`), ít nhất 3 fork × nhiều iteration, so sánh xen kẽ A/B/A/B.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Service có p50 ổn định 40ms nhưng p99 = 4s, CPU chỉ 30%. Nghi ngờ gì (ít nhất 3 giả thuyết)? Đo trước bằng gì, bằng chứng nào bác bỏ giả thuyết nào?**

Triệu chứng: tail vọt, CPU thấp → nghi vấn rơi vào nhóm **chờ** (GC / lock / queue), không phải CPU-bound.

- **Giả thuyết 1: GC pause (memory/GC-bound)**
  - **Đo trước**: bật GC log (`-Xlog:gc*:file=gc.log`) hoặc `jstat -gc <pid> 1s`; JFR event `jdk.GCPhasePause`.
  - **Bác bỏ nếu**: pause ngắn/r hiếm, không khớp thời điểm p99 spike (correlate timestamp); heap không tăng đều.
- **Giả thuyết 2: Lock contention / convoy**
  - **Đo trước**: JFR `jdk.JavaMonitorEnter` sort theo total blocked time; `jstack <pid>` / `jcmd <pid> Thread.print` tìm thread `BLOCKED`.
  - **Bác bỏ nếu**: không có monitor enter event đáng kể, không có thread BLOCKED dài.
- **Giả thuyết 3: Chờ pool / queue (connection pool exhaustion, thread pool saturation)**
  - **Đo trước**: metrics active/idle của pool; phân rã span — thời gian chờ nằm ở `getConnection` hay ở DB; Little's Law ước lượng (200 RPS × 250ms → ~50 request trong hệ thống).
  - **Bác bỏ nếu**: pool luôn có connection idle, queue rỗng.
- **Giả thuyết 4 (bonus): Tail amplification / retry storm từ downstream chậm**
  - **Đo trước**: distributed tracing — độ lệch giữa spans; downstream p99; đếm retry metric.
  - **Bác bỏ nếu**: mọi downstream span đều nhanh, không có retry spike.
- **Thứ tự đo**: (1) histogram percentile + triệu chứng bảng PART 2 (CPU thấp + latency cao → I/O/lock/GC); (2) GC log (rẻ, 1 lệnh); (3) thread dump; (4) JFR 60s nếu chưa rõ. Không nhảy thẳng tới "tối ưu code".

**Câu 7 — Sau khi "tối ưu" bằng cách tăng cache size, p99 đẹp hơn nhưng thỉnh thoảng trả dữ liệu sai trong 5 phút. Điều gì đã xảy ra? Quy trình verify của team đã thiếu gì? (liên kết PART 8 #8)**

- **Điều gì đã xảy ra (data consistency side-effect của optimization)**:
  - Tăng cache size → hit ratio tăng → latency giảm (p99 đẹp) — đó là side effect "tốt" có chủ đích.
  - Nhưng dữ liệu sai 5 phút cho thấy: **stale data được phục vụ lâu hơn** — nhiều khả năng cache mới giữ entry quá TTL, hoặc thiếu invalidation khi nguồn thay đổi, hoặc cache size lớn khiến entry cũ không bị evict/refresh đúng hạn. "Tối ưu performance" đã đánh đổi **correctness** mà không ai kiểm tra.
- **Quy trình verify đã thiếu gì**:
  1. **Thiếu correctness trong verify** — chỉ đo latency (p99), không có test A/B dữ liệu, không soi log invalidation, không test regression tính đúng đắn (PART 8 #8: *verify phải gồm cả correctness, không chỉ latency*).
  2. **Thiếu TTL + invalidation strategy rõ ràng** trước khi đổi cache size.
  3. **Thiếu rollback plan / feature flag** — thay đổi cache không có cơ chế tắt nhanh khi dữ liệu sai.
- **Fix quy trình**: mọi thay đổi performance phải kèm (1) số before/after, (2) benchmark tái lập, (3) **test không regression correctness**, (4) rollback plan (PART 9 nguyên tắc chốt). Kiểm thử A/B dữ liệu song song với benchmark latency.

**Câu 8 — Node.js service có RPS thấp dù event loop idle 70%. Lập kế hoạch chẩn đoán từng bước (công cụ + kỳ vọng kết quả mỗi bước).**

- **Bước 1 — Đo event-loop delay + ELU**: `monitorEventLoopDelay({resolution:10})` + `perf_hooks.eventLoopUtilization()`.
  - *Kỳ vọng*: nếu delay p99 thấp và ELU thấp → event loop không phải thủ phạm → chuyển bước 4 (bottleneck ngoài loop).
- **Bước 2 — Kiểm tra libuv threadpool (4 thread) có hết slot không**: `fs`/`dns`/crypto queue khi 4/4 bận → RPS thấp dù loop "idle".
  - *Cách*: tăng tạm `UV_THREADPOOL_SIZE=8` rồi chạy lại; hoặc instrument số active fs ops. Nếu RPS tăng → bottleneck là threadpool → tách I/O nặng, tăng pool, hoặc chuyển sang async API không blocking threadpool.
- **Bước 3 — CPU profile tìm frame**: `node --cpu-prof --cpu-prof-dir=./profiles app.ts` → speedscope; hoặc `npx 0x -- node app.ts`.
  - *Kỳ vọng*: nếu thấy `heavySync`/`JSON.parse` rộng → có code sync block loop (kết hợp bước 1: delay spike); nếu CPU chiếm bởi `poll`/`epoll_wait` → I/O wait.
- **Bước 4 — Tracing/span đo bottleneck ngoài process**: thêm span quanh handler; kiểm tra DB pool (active/idle), upstream latency, DNS. Đây là kiểu "CPU thấp nhưng latency cao" của bảng triệu chứng PART 2.
- **Bước 5 — Load test tăng dần RPS** để tìm điểm bão hòa; đối chiếu với Little's Law ước lượng capacity.
- **Xử lý theo kết quả**: CPU-bound → `worker_threads` / tách queue; threadpool hết slot → tăng `UV_THREADPOOL_SIZE` hoặc giảm fs sync; pool DB cạn → Lesson 37 (sizing pool, backpressure).

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế pipeline continuous profiling cho 50 microservice (Java + Node): ngân sách overhead, flame graph lưu ở đâu/bao lâu, điều tra incident, integrate CI bắt regression.**

1. **Ngân sách overhead**:
   - Target **≤ 1–2% CPU** cho continuous profiling (JFR sampling event trên Java; `--cpu-prof` sampling rate thấp / Pyroscope eBPF agent trên Node).
   - Hard limit: alert nếu overhead > 5% (so sánh A/B có/không profile trên staging trước khi rollout).
   - Production: **JFR always-on** (Oracle docs: sampling event overhead thấp, designed for continuous); **không** bật deep allocation profiling trên prod — chỉ có chủ đích, time-box 60s.
   - Node: agent nhẹ (continuous profiling agent) hoặc định kỳ `--cpu-prof` trên 1 instance canary.
2. **Lưu trữ flame graph**:
   - Backend continuous profiling: **Pyroscope / Parca / Grafana Phlare** — lưu theo label (service, version, region, host), cho phép diff theo release.
   - Raw profile (`.jfr`, `.cpuprofile`): object storage (S3/GCS).
   - **Retention**: profile thô nóng 1–7 ngày (incident investigation); dữ liệu tổng hợp/diff theo release giữ 30–90 ngày; metrics (Micrometer/Prometheus) giữ dài hơn làm nền correlate.
3. **Điều tra incident bằng profiling data**:
   - Lấy cửa sổ thời gian incident trên dashboard (metrics báo p99 breach) → đối chiếu flame graph cùng window vs baseline (trước incident / release trước).
   - Đọc frame rộng nhất, correlate với JFR events (`jdk.JavaMonitorEnter`, `jdk.GCPhasePause`, `jdk.ObjectAllocationSample`) hoặc tracing spans.
   - Nguyên tắc phân tầng (PART 5): điều tra sâu trên production = rủi ro; **đo liên tục = bắt xu hướng**, điều tra sâu trên staging.
4. **Integrate CI bắt regression**:
   - Job benchmark nightly + pre-release trên staging representative (không mọi PR — tránh flaky).
   - So sánh flame graph / CPU profile của PR vs main branch (Pyroscope diff view); fail nếu: p99 regression vượt noise band (vd. > 10% so baseline) **hoặc** frame hot tăng > ngưỡng.
   - Giữ benchmark làm **regression gate** (PART 6: sau khi merge, benchmark chạy liên tục để bắt regression âm thầm giữa các release).
   - Kết hợp SLO + error budget: chỉ cho optimize khi vượt budget (PART 11).

**Câu 10 — Thiết kế performance test strategy cho payment API: môi trường, mô hình tải, SLO gate, gate CI, tránh flaky benchmark.**

1. **Môi trường test**:
   - Staging **gần production** (cùng cấu hình instance, cùng version DB, data volume tương đương), **dành riêng, yên tĩnh** (không vừa chạy CI khác) — giả định PART 4.3.
   - Tách biệt network/DB để tránh noisy neighbor; cố định JVM flags / Node version giữa các lần đo.
2. **Mô hình tải**:
   - Ramp-up → steady state (vd. 500 TPS như payment gateway PART 7) → hold đủ dài để GC JIT ổn định → soak/peak.
   - Payload mix representative (kích thước request thật, tỷ lệ endpoint thật) — benchmark khác production = kết luận vô giá trị.
3. **SLO dùng làm gate**:
   - Ví dụ: **p99 < 200ms** tại 500 TPS, error rate < 0.1%, throughput ≥ target TPS (theo SLA cam kết của service).
   - Đo bằng percentile (histogram), không dùng average.
4. **Gate CI (khi nào, ngưỡng fail)**:
   - Chạy: **nightly + pre-release/merge queue**, không mỗi PR (flaky, tốn).
   - Fail nếu: p99 sau > p99 baseline + ngưỡng vượt noise (vd. > 10–15% với confidence), **hoặc** vượt SLO tuyệt đối, **hoặc** RPS regression.
   - Baseline được cập nhật có chủ đích khi có thay đổi performance đã verify.
5. **Tránh flaky benchmark**:
   - **Warmup** đủ (JIT / event loop) rồi mới đo; bỏ mẫu đầu.
   - **Nhiều lần chạy / fork** (≥3), lấy median; ghi độ lệch chuẩn.
   - **So sánh xen kẽ A/B/A/B** trên cùng máy để khử drift (thermal, background load).
   - Ngưỡng fail phải **lớn hơn noise** (measure noise band trước bằng cách chạy baseline 10 lần).
   - So sánh percentile qua histogram, không so absolute single-shot.
   - Có **rollback plan** (feature flag) cho mọi thay đổi performance trước khi promote.

---

### Part D — 1 bài tổng hợp

**Câu 11 — Viết post-mortem / RFC tối ưu endpoint (mô tả theo PART 2): baseline, bằng chứng profile, thay đổi, impact bằng số, rủi ro, verify (A/B, canary), rollback. Mọi con số có nguồn.**

*Mô hình đáp án* (endpoint: `GET /api/v1/products/{id}/recommendations`, SLA p99 < 200ms):

```
RFC: Tối ưu /recommendations — p99 3.5s → mục tiêu < 200ms

1. BASELINE (nguồn: dashboard APM, 7 ngày trước Black Friday)
   - p50 = 40ms, p99 = 200ms (đạt SLA); sau BF: p99 = 3.5s, timeout 12%.
   - Đo lại trên staging cùng load 200 RPS: p99 = 250ms (điều bình thường).
   [Nguồn: đo. Giả định: môi trường staging gần production]

2. BẰNG CHỨC PROFILE (nguồn: JFR 60s + async-profiler flame graph trên staging @200 RPS)
   - Phân rã span 250ms: DB 3 query N+1 = 180ms (72%); JSON serialize = 40ms (16%);
     app code = 15ms (6%); network/framework = 15ms.
   - JFR jdk.JavaMonitorEnter: thread BLOCKED tổng 1.2s/60s tại getCached (lock toàn bộ cache).
   - GC log: pause ~200ms do allocation mỗi request (StringBuilder 8KB).
   [Nguồn: đo. Nếu chưa có — đây là giả định cần đo trước khi merge]

3. THAY ĐỀ XUẤT (theo thứ tự benefit/cost)
   a) Gộp 3 query N+1 → 1 query batch (cắt ~150ms).
   b) synchronized toàn bộ cache → ConcurrentHashMap.computeIfAbsent (cắt lock convoy dưới load).
   c) Giảm allocation: reuse buffer / bỏ log full object mỗi request.
   [Không đổi: scaling CPU — root cause không phải CPU]

4. DỰ KIẾN IMPACT BẰNG SỐ
   - p99 ước tính: 250ms → ~80–100ms tại 200 RPS (Amdahl: cắt 72%+16% bottleneck).
   - Cắt 50% app code (15ms) chỉ cắt ~3% tổng → không làm (nguồn: Amdahl PART 4).

5. RỦI RO
   - Regress correctness do đổi query/cache (test A/B dữ liệu).
   - Batch query đổi plan → DB regression; invalidate cache sai → stale.
   - Overhead đo (observer effect) — so sánh cùng điều kiện.

6. KẾ HOẠCH VERIFY
   - Benchmark tái lập: before/after cùng máy, xen kẽ A/B/A/B, p99 phải giảm ≥50% vượt noise.
   - Correctness: test concurrency 8 thread == single-thread reference; test stale.
   - Canary 5% traffic 24h: so p99 + timeout rate + business metric (conversion).

7. ROLLBACK
   - Feature flag tắt thay đổi; giữ benchmark làm regression gate CI.
   - Ghi vào post-mortem: baseline, bằng chứng, thay đổi, impact, rủi ro, verify.
```

*Yêu cầu chấm*: mọi con số ghi rõ nguồn (đo / giả định); không claim không bằng chứng; có A/B + canary + rollback; đúng quy trình 5 bước Baseline → Measure → Profile → Optimize → Verify.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 (Beginner) — Tìm bottleneck bằng percentile + flame graph (Java) — ~40 phút

**Task 1 — Hàm percentile (nearest-rank)**

```java
/** nearest-rank: vị trí 1-based = ceil(q × n) → 0-based index = ceil(q × n) - 1 */
static long percentile(long[] sorted, double q) {
    int n = sorted.length;
    int rank = (int) Math.ceil(q * n);   // 1-based
    return sorted[rank - 1];             // 0-based
}
// Test dataset cố định 1..1000 (đã sort):
// percentile(0.50) = sorted[499] = 500
// percentile(0.95) = sorted[949] = 950
// percentile(0.99) = sorted[989] = 990
```

- **Lưu ý quy ước**: pattern `sorted[(int)(n*q)]` trong PerfBench (0-based, không ceil) cho dataset 1..1000 là 501/951/991 — **khác** nearest-rank; phải ghi rõ quy ước đang dùng trong code/test (task yêu cầu điều này).
- **Test**: `assertEquals(500, percentile(sorted, 0.50)); assertEquals(950, ...0.95); assertEquals(990, ...0.99);`

**Task 2 — Baseline**: chạy 10k requests, 8 threads → in p50/p95/p99 + RPS (dùng lại driver PerfBench). **Chạy lại 2–3 lần, lấy trung vị** làm baseline.

**Task 3 — Profile**:
```bash
javac PerfBench.java
java -XX:StartFlightRecording=duration=60s,filename=rec.jfr PerfBench
jfr print --events jdk.JavaMonitorEnter rec.jfr
# hoặc async-profiler:
asprof -d 30 -f flame.html <pid>
```

**Top 3 hot frames kỳ vọng** (với cache miss trong lúc đo hoặc contention thật):

| frame | % time (ước lượng) | nghi vấn | thay đổi đề xuất |
|---|---|---|---|
| `PerfBench.getCached` (synchronized) | cao nhất | lock contention — mọi request xếp hàng 1 lock | `ConcurrentHashMap.computeIfAbsent` |
| `Thread.sleep` ×3 trong getCached | ~60–72% | N+1: 3 query mô phỏng 15ms giữ lock | gộp thành 1 lần sleep/query batch |
| `StringBuilder.append` loop (handle) | ~10–16% | allocation mỗi request → GC churn | reuse buffer, bỏ log payload to |

**Task 4 — Fix & expected behavior**: gộp "3 query" thành 1 lần sleep; thu hẹp lock bằng `computeIfAbsent` trên `ConcurrentHashMap`; bỏ allocation thừa → **p99 giảm ≥ 50% với cùng load** (trên phép đo có contention thật — xem lưu ý: warmup nạp đầy cache sẽ che contention, phải đo cache miss).

**Rubric Lab 1:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional** | Percentile nearest-rank pass test 500/950/990; ghi rõ quy ước; benchmark chạy được, in đủ p50/p95/p99/RPS | Test fail hoặc quy ước không được ghi; benchmark lỗi |
| **Performance** | Có bảng before/after; p99 giảm ≥50% trên phép đo có contention thật; RPS sau fix ≥ 90% baseline (không regression) | Chỉ có "cảm thấy nhanh hơn"; không có số; p99 không giảm đủ |
| **Code quality** | Có flame graph + bảng `frame \| % time \| nghi vấn \| thay đổi`; giải thích được vì sao lock scope rộng gây p99 cao; tối ưu **sau** khi có flame graph (không optimize trước) | Thiếu flame graph; giải thích được mỗi "nhanh hơn" mà không hiểu cơ chế; optimize trước khi đo |

**Extension**: bật JFR continuous 60s, sort `jdk.JavaMonitorEnter` theo total blocked time — so sánh với suy đoán từ flame graph.

**Ước lượng: ~40 phút** (đọc starter 10p, viết percentile + test 5p, chạy baseline + profile 15p, viết bảng + giải thích 10p).

---

### Lab 2 (Production-like) — Tối ưu API có N+1 + lock (Java, load test) — ~50 phút

**Problem**: `GET /orders/summary` @ **100 RPS** đã **1.2s** (5 query × 8ms + synchronized cache hot).

**Bước 1 — Đo theo load**: mở rộng driver PART 3 dùng scheduled executor bắn **100 RPS cố định** (không burst), ghi p50/p95/p99 + RPS.

**Bước 2 — Xác định đúng 2 bottleneck**:
- (a) **Lock contention**: `jstack` / JFR `jdk.JavaMonitorEnter` → thread BLOCKED tại `synchronized` trong `summary()`.
- (b) **N+1**: phân rã 5 × 8ms = 40ms mỗi miss — log/stopwatch quanh từng query mô phỏng.

**Bước 3 — Sửa**:
```java
// Trước: synchronized toàn bộ cache
// Sau (cách 1): ConcurrentHashMap + computeIfAbsent — lock per-key
static final ConcurrentHashMap<Integer, String> CACHE = new ConcurrentHashMap<>();
CACHE.computeIfAbsent(id, k -> loadBatch(k)); // loadBatch = 1 query 8ms

// Sau (cách 2): striped lock — nhiều lock theo bucket hash(id) % N
```
- 5 query mô phỏng → **1 query batch** (1 × 8ms + deserialize).

**Giải thích trade-off (bắt buộc)**:
- **`computeIfAbsent`**: lock theo từng key → 8 thread xử lý 8 key khác nhau song song; đơn giản, chuẩn. *Mất gì*: không lock được nhiều key cùng lúc — cần invariant liên-key (vd. chuyển tiền A→B phải lock cả 2 key) thì phải dùng lock riêng bên ngoài.
- **Striped lock**: lock theo bucket → vẫn cho phép 1 số thao tác đa-key cùng bucket; *mất gì*: cùng bucket vẫn contention (false sharing), số stripes phải tune, code phức tạp hơn.

**Bước 4 — Verify**: cùng load 100 RPS → **p99 < 300ms**.

**Test cases**:
- **Concurrency correctness**: 8 thread cùng `summary()` cho 100 order → kết quả bằng nhau, đúng mô hình (so single-thread reference).
- **Không deadlock**: `assertTimeoutPreemptively(Duration.ofSeconds(10), ...)` — fail nếu treo.
- **Không regression throughput**: RPS sau fix ≥ trước fix.

**Rubric Lab 2:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional** | 3 test pass (concurrency == reference, không deadlock timeout, throughput không regression); script benchmark 1 lệnh chạy được, in bảng before/after | Test fail/treo; script không tái lập được |
| **Performance** | Cùng load 100 RPS: p99 < 300ms; bảng p50/p95/p99/RPS kèm **% cải thiện** | p99 vẫn ≥ 300ms; thiếu % cải thiện; đo sai load (không cố định 100 RPS) |
| **Code quality** | Bảng before/after đầy đủ; đoạn giải thích trade-off striped lock vs `computeIfAbsent` (mất gì — ví dụ mất lock đa-key cho invariant liên key); đã chứng minh 2 bottleneck bằng bằng chứng (jstack/JFR + phân rã 5×8ms) trước khi sửa | Sửa không có bằng chứng; không giải thích trade-off; sửa kiểu "tôi đoán" |

**Extension**: thêm cache TTL 5s + đo hit ratio trước/sau; giải thích invalidation.

**Ước lượng: ~50 phút** (driver load test 15p, chẩn đoán 2 bottleneck 10p, sửa + giải thích trade-off 15p, verify + test 10p).

---

### Lab 3 (Advanced) — Node.js event loop + allocation (TypeScript) — ~50 phút

**Problem**: payment webhook handler block event loop → health/read API bị starve.

**Bước 1 — Đo trước**:
```typescript
const elDelay = monitorEventLoopDelay({ resolution: 10 });
elDelay.enable();
// ... chạy workload ...
console.log(elDelay.percentile(99) / 1e6); // ms
```
Ghi event-loop delay p99 trước khi sửa.

**Bước 2 — Profile**:
```bash
node --cpu-prof --cpu-prof-dir=./profiles app.ts
# import .cpuprofile vào https://www.speedscope.app/
# hoặc: npx 0x -- node app.ts
```
Xác định frame CPU-heavy: `heavySync`, `JSON.parse` lặp.

**Bước 3 — Sửa (chọn ít nhất 2)**:
1. **CPU-heavy → `worker_threads`** (hoặc chunked processing với `setImmediate()` giữa các chunk) — trả event loop cho I/O → healthcheck hết starve.
2. **`JSON.parse` chuỗi to → stream parse (`stream-json`) hoặc parse một lần & cache** — giảm allocation + CPU mỗi request.
3. **`await sequential` → `Promise.all([fakeDb(20), fakeDb(20)])`** — 40ms → 20ms (bỏ chờ tuần tự).

**Bước 4 — Đo lại**: ghi cụ thể số đo được — event-loop delay p99 trước/sau, handler p50/p99, RPS.

**Kỳ vọng** (theo Code B PART 3, số cụ thể phụ thuộc máy):
- Trước: handler p50 ≈ 7000ms, wall ≈ 14s, RPS ≈ 14 (200 request sync-block tuần tự).
- Sau: handler p50 ≈ 20–40ms (IO song song 20ms + reduced sync), wall giảm mạnh, RPS tăng hàng chục lần.

**Test cases**:
- **Idempotency**: gọi webhook cùng `eventId` 2 lần song song → chỉ tạo 1 payment record (correctness không đổi vì tối ưu).
- **Delay p99**: assert delay p99 sau < trước (cùng máy, cùng số request).

**Rubric Lab 3:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional** | Idempotency test pass (2 parallel call cùng eventId → 1 record); webhook refactor xong vẫn đúng | Idempotency vỡ do refactor; handler lỗi |
| **Performance** | Bảng before/after: handler p50/p99 + event-loop delay p99 + RPS; delay p99 sau < trước trên cùng điều kiện | Không có số trước/sau; delay không cải thiện; so sánh sai điều kiện (máy/load khác) |
| **Code quality** | Giải thích **vì sao** (`Promise.all` bỏ 20ms chờ tuần tự; worker thread trả event loop cho I/O → healthcheck không starve); flame graph trước/sau mô tả được frame nào biến mất/nhỏ lại; đã dùng đúng công cụ (`monitorEventLoopDelay`, `--cpu-prof`) | Chỉ nói "nhanh hơn"; không giải thích cơ chế; không có flame graph/trước sau |

**Extension**: thêm 1 OpenTelemetry span quanh handler → so sánh *tracing* (thời gian từng bước) với *profiling* (CPU theo frame) — mỗi cái trả lời câu hỏi nào (bảng #2 PART 9: sampling "CPU mất ở đâu" vs tracing "request mất thời gian ở đâu trong chuỗi").

**Ước lượng: ~50 phút** (đo delay trước 10p, profile 10p, sửa ≥2 lever 20p, đo lại + giải thích + test 10p).

---

## 3. Ước lượng thời gian tổng hợp

| Lab | Độ khó | Thời gian |
|---|---|---|
| Lab 1 — Percentile + flame graph (Java) | Beginner | **~40 phút** |
| Lab 2 — N+1 + lock, load test 100 RPS (Java) | Production-like | **~50 phút** |
| Lab 3 — Event loop + allocation (TypeScript/Node) | Advanced | **~50 phút** |
| **Tổng 3 lab** | | **~140 phút** (khớp budget PART 1: chạy lab 60–80p nếu làm rút gọn 1–2 lab; làm đủ 3 lab ~2,5 giờ) |

Thời gian cả bài (PART 1): **120–150 phút** (đọc 40p, lab 60–80p, assessment 30p) — nếu chọn lab theo level thay vì làm cả 3.

---

## 4. Đáp án nhanh cho câu tự kiểm (PART 13 Flashcards)

- **Q1 — Profiling khác monitoring?** Profiling = quan sát chi tiết hành vi (stack, frame, allocation, lock) để tìm *nguyên nhân* (ở đâu). Monitoring = số liệu tổng hợp liên tục (latency, RPS, error) để biết *khi nào*. Monitoring báo động; profiling chẩn đoán.
- **Q2 — p95/p99, vì sao histogram?** p99 = 99% mẫu ≤ nó. Histogram (HdrHistogram) lưu theo bucket → truy vấn percentile chính xác và **merge** đa node. Percentile không tuyến tính (không lấy p99 của p99); `avg()` che mất tail.
- **Q3 — Đọc flame graph?** Trục hoa = % time (width ∝ thời gian cả frames con), trục dọc = depth stack, hàng = anh em. Màu = palette ngẫu nhiên, **không** hot/cold. Đọc từ đáy lên, tìm frame **rộng nhất** mỗi nhánh.
- **Q4 — JFR vs async-profiler?** JFR: built-in, sampling event (CPU/lock/allocation/GC), overhead thấp → **bật continuous trên production**. async-profiler: perf_events/AsyncGetCallTrace, flame graph chi tiết hơn → điều tra sâu có chủ đích trên staging/local. Nguyên tắc: JFR luôn bật, async-profiler cho dịp điều tra.
- **Q5 — CPU-bound vs I/O-bound?** CPU-bound: CPU cao, RPS tỉ lệ CPU, tăng thread không help (worse), frame rộng ở code tính toán. I/O-bound: CPU thấp, latency cao, tăng concurrency tới bão hòa pool/DB, flame graph nhiều frame chờ/park/poll.
- **Q6 — Vì sao tăng thread làm latency xấu?** (1) contention/convoy — nhiều thread xếp hàng 1 lock (Amdahl); (2) context switch + cache invalidation tốn CPU; (3) queue dài → latency = chờ + xử lý (Little's Law); (4) thêm thread = thêm allocation → GC nhiều hơn (ví dụ PART 2: 2× CPU worse).
- **Q7 — Đo event-loop delay bằng gì?** `perf_hooks.monitorEventLoopDelay()` (histogram, `percentile(99)`) hoặc `eventLoopUtilization()`; kết hợp `node --cpu-prof`/`0x` tìm *frame*. Delay p99 cao + CPU thấp = code sync block loop.
- **Q8 — Bẫy microbenchmark phổ biến nhất?** **Dead code elimination** (result không dùng → JIT xóa cả bài toán) và **thiếu warmup** (đo cả JIT). Tránh: JMH với `@Warmup`, `@Fork`, `Blackhole`; workload representative; nhiều fork, so sánh xen kẽ A/B.
- **Q9 — Little's Law ước tính worker?** **L = λ × W**. Worker ≈ λ × W (W = thời gian job giữ resource). Ví dụ: 100 RPS, job giữ DB connection 50ms → ~5 connection bận (chưa tính margin & variance).
- **Q10 — Quy tắc verify sau optimization?** Before/after **cùng điều kiện** (cùng máy, cùng load, xen kẽ A/B/A/B), dùng **percentile (p99)** không average, kèm: benchmark tái lập, test correctness không regression, improvement vượt noise, rollback plan, benchmark làm regression gate CI.

**Checklist PART 14 — đáp án nhanh các mục tự kiểm:**
- Chạy được JFR/async-profiler/`--cpu-prof` + giải thích flame graph (width, hot frame, màu ngẫu nhiên).
- Viết được benchmark p50/p95/p99 kèm warmup (Java sort/HdrHistogram hoặc Node `perf_hooks`).
- Chẩn đoán được 4 nhóm bottleneck (CPU, memory/GC, I/O, lock) từ bảng triệu chứng PART 2 với công cụ cụ thể (flame graph / jstat+GC log / JFR+thread dump / `jdk.JavaMonitorEnter`).
- Hoàn thành Lab 1–3 kèm bảng before/after.
- Trả lời được Assessment A và B (kiểm tra PART 13 sau khi tự làm).
- Liên hệ Lesson 37: profile chỉ ra `WAIT pool` / connection exhausted → sizing pool (không phải "viết code nhanh hơn").
- Giao thoa Lesson 35: verbose profiling/logging không rò dữ liệu nhạy cảm — sampling log, field allowlist.

---

## Ghi chú thêm

- Số liệu cụ thể trong benchmark (RPS, ms) **phụ thuộc hardware** — học viên phải chạy lại để lấy baseline của mình; điều quan trọng là before/after cùng điều kiện.
- Bài học lõi xuyên suốt: **"You can't optimize what you don't measure"** — không có flame graph = tối ưu theo cảm tính (failure #1); tối ưu đúng hotspot 80/20 (Amdahl); verify gồm cả **correctness**, không chỉ latency (failure #8).
- Liên kết: **Lesson 35** (security × perf: log sampling, không log secret) → **Lesson 37** (pool sizing khi bottleneck là `getConnection`).
