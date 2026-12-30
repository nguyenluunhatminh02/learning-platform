# Answer Key – Lesson 73: Performance Engineering — Profilers, Flamegraphs, eBPF, APM, Sampling Methodology

**Stage 05 | Module: Performance & Observability | Lesson 73**
**Nguồn:** `lessons/stage-05/lesson_73.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Sampling profiler 10ms interval, function chạy 3ms. Điều gì xảy ra?

**Đáp án: B) Function có thể bị miss hoàn toàn**

**Giải thích:**
- Sampling là **thống kê**, không phải đo chính xác: mỗi 10ms sampler mới capture stack 1 lần. Function chỉ sống 3ms → có 3/10 = 30% xác suất đang chạy tại mỗi tick, và nếu các lần chạy ngắn rơi hoàn toàn **giữa 2 lần sampling** thì không bao giờ nằm trên stack khi sampler bắt được → miss hoàn toàn (PART 2 câu hỏi mở bài: "Sampling profiler 10ms interval có bỏ sót function chạy 5ms không? → Có thể bỏ hoàn toàn", PART 4.2: "Bỏ sót function sống < sampling interval").
- A sai: "30% sample" là xác suất *per tick* trung bình idealized — thực tế với function3ms ngắn hơn interval, bias còn cao hơn và có thể = 0; bài học cốt lõi là **không guarantee capture**.
- C sai: exact duration là đặc quyền của **instrumentation profiler** (chèn code đo entry/exit — PART 4.2), không phải sampling.
- D sai: profiler không tự động giảm interval — interval là cấu hình cố định (async-profiler `-i 10`...); giảm interval tăng overhead.

---

#### Câu 2 (C2): Flamegraph width = 40% cho `GC.YoungGC`. Kết luận nào ĐÚNG?

**Đáp án: B) GC chiếm 40% CPU sample**

**Giải thích:**
- Width rectangle = **sample count / total samples** — tỷ lệ với *CPU time đã sample*, **không phải** wall-clock time (PART 4.3: "Width của rectangle = sample count / total samples — tỷ lệ với CPU time đã sample, không phải wall-clock time"; flashcard F2).
- A sai: đây chính là misinterpretation kinh điển — **Failure 2 PART 8**: junior thấy plateau `GC.GenGCScavenge` 40% width → conclude GC là bottleneck → team spend 2 tuần optimize GC, latency không giảm, vì GC CPU time ≠ application latency impact.
- C sai: GC pause % của total request phải đọc từ **GC log** (`-Xlog:gc*`, xem duration 'Pause Young'), không phải từ CPU flamegraph (Failure 2 solution).
- D sai: % object allocate trong Young GC là output của **allocation profiler** (`async-profiler -e alloc`), một metric hoàn toàn khác (PART 4.2).

---

#### Câu 3 (C3): Khi nào nên dùng eBPF thay vì APM agent?

**Đáp án: B) Cần debug kernel syscall, không thể recompile application**

**Giải thích:**
- eBPF chạy sandboxed VM trong kernel → trace syscall/network packet **không recompile, không load kernel module**, overhead gần zero (PART 4.4, PART 2: "Khi nào nên dùng eBPF thay vì APM agent? → Khi cần trace kernel syscall / network packet mà không thể recompile/instrument application code").
- A sai: trace distributed request qua microservices là use case của **APM** (OpenTelemetry, Jaeger — decision framework câu 2 PART 9).
- C sai: monitor CPU liên tục = **continuous profiling** (async-profiler/perf, Google GWP — PART 7.1) hoặc APM metric, không cần eBPF.
- D sai: alert khi latency > SLO = **APM alerting theo SLO burn rate** (PART 5.4).
- Bảng PART 9.3: eBPF = kernel-level, dynamic tracing, Linux only, learning curve cao (SRE team); APM = app-level, cross-platform, continuous (developer).

---

#### Câu 4 (C4): Tail sampling policy: keep trace if duration > 1s OR error = true. Error rate 0.01%. Vấn đề gì?

**Đáp án: B) Miss rare error, không có trace để debug**

**Giải thích:**
- **Failure 4 PART 8**: với sample rate 1% cho nhánh latency và error rate 0.01% (1/10000), chỉ ~1 trong 1M trace lỗi được store → error xảy ra production nhưng **không có trace để debug**.
- Root cause: tail sampling bias toward common pattern, miss rare but critical error; solution = **luôn giữ 100% error trace** (policy `status_code: ERROR`) hoặc dùng error tracking riêng (Sentry) — config OTel Collector trong PART 8.
- A sai: vấn đề chính không phải storage cost — tail sampling vốn để *giảm* storage (Meta: giảm 90% storage — PART 7.4); với error rate thấp thì storage vẫn thấp.
- C sai: latency measurement unaffected — sampling ảnh hưởng *trace được giữ lại*, không ảnh hưởng giá trị đo.
- D sai: sampling overhead là vấn đề của ingestion pipeline, không liên quan policy keep/bỏ.

---

#### Câu 5 (C5): Mann-Whitney U test p-value = 0.03, regression = 3%. Decision?

**Đáp án: B) Accept PR (regression < 5%)**

**Giải thích:**
- Gate rule (PART 5.5, Lab 3): **Reject PR nếu p < 0.01 AND regression > 5%** — cả hai điều kiện phải cùng đúng. Ở đây: p = 0.03 ≥ 0.01 (fail condition 1) **và** regression = 3% ≤ 5% (fail condition 2) → **ACCEPT**.
- A sai: p < 0.05 không phải ngưỡng — ngưỡng confidence của gate là **0.01** (99%), và dù p có < 0.05 thì regression 3% < 5% vẫn accept.
- C sai: mô tả đúng *rule* nhưng đây là case không trigger (p không < 0.01, regression không > 5%) → không reject.
- D sai: Accept đúng nhưng lý do "p > 0.01 OR regression < 5%" — thực tế accept khi **NOT (p < 0.01 AND regression > 5%)**, tức là chỉ cần MỘT điều kiện fail; ở đây cả hai đều fail nên vẫn accept — đáp án B nêu đúng lý do chủ đạo (regression < 5%).
- Gate code thật (Lab 3): `reject = p < 0.01 and regression > 0.05` → `reject = False`.

---

### B. Câu ngắn (3 câu — trả lời 3–5 ý mỗi câu)

#### Câu 6 (C6): Phân biệt sampling profiler vs instrumentation profiler. Khi nào dùng mỗi loại?

**Đáp án (3–5 ý):**

1. **Sampling:** mỗi N ms (1–10ms) interrupt thread, capture stack, gom ring buffer. Overhead **<5%**, production-safe, không đổi code. **Instrumentation:** chèn code đo entry/exit mỗi hàm, duration chính xác tuyệt đối. Overhead **10–100x**, không production-safe, observer effect (đo làm thay đổi thứ đo) (PART 4.2, Bảng PART 9.1).
2. **Sampling pros/cons:** thống kê — bỏ sót function sống < sampling interval, bias về method chạy lâu. **Instrumentation pros/cons:** exact timing, không bỏ sót event, nhưng quá chậm cho production (Failure: profile production bằng instrumentation → 10–100x overhead làm sập service — anti-pattern 4 PART 4.6).
3. **Dùng sampling khi:** identify hot path trên production/continuous profiling (async-profiler `-e cpu`, `perf`, V8 `--cpu-prof`) — đây là mặc định cho mọi tình huống đo CPU/latency bất thường (PART 4.6: CPU cao, latency spike → profiling).
4. **Dùng instrumentation khi:** micro-benchmark cần exact timing, test environment ngắn hạn, hoặc khi cần trace *mọi* event (Valgrind, hprof, DTrace) — chỉ trong môi trường test riêng, không phải production.
5. **Quy tắc ghi nhớ (PART 9.1):** production-safe profiler (<5%) cho mọi lúc; exact profiler (10–100x) chỉ cho môi trường test ngắn hạn — đây là trade-off measurement overhead vs data quality (PART 11 key insights).

---

#### Câu 7 (C7): Giải thích tại sao flamegraph X-axis sorted alphabetically, NOT by time. Điều gì xảy ra nếu sort by time?

**Đáp án (3–5 ý):**

1. **X-axis = stack population, không phải thời gian:** flamegraph Brendan Gregg (2011) sắp xếp các frame theo alphabet (hoặc insertion) để **width chỉ phản ánh sample count** — trục X không có nghĩa thời gian, chỉ có ý nghĩa khi đọc *so sánh width* các rectangle (PART 4.3: "X-axis = stack population (sắp xếp theo alphabet/không theo thời gian)").
2. **Tại sao không sort by time:** flamegraph là aggregated view của **hàng nghìn samples** — nếu sort theo thời gian, thứ tự frame sẽ đổi giữa các lần render → không ổn định khi so sánh 2 flamegraph (differential), và width của frame phụ thuộc vào frame đứng trước → width mất ý nghĩa như tỷ lệ sample độc lập.
3. **Nếu sort by time:** layout sẽ bị "smear" — các frame cùng depth nằm rải rác theo thứ tự occurrence, plateau rộng (hot path) không còn nằm cạnh nhau → **mất pattern recognition**: đọc flamegraph là đọc plateau rộng = hot path, spike hẹp = call hiếm (PART 4.3 reading pattern). Sort theo width/alphabet giữ hot path liền mạch.
4. **Đọc đúng:** đọc từ đáy (root) lên lá (leaf); mỗi rectangle width = samples/total của nó. **Icicle** (root trên) tiện so sánh side-by-side, **flame** (root dưới) là truyền thống — orientation không đổi semantics (PART 4.3).
5. **Liên hệ Code 2:** flamegraph renderer sort children theo samples giảm dần (`sort((a, b) => b.samples - a.samples)`) — tức là sort theo **width/sample count** để layout ổn định và hot path nổi bật, KHÔNG sort theo timestamp của sample; nếu sort by time thì `compute` (450 samples) có thể bị đẩy ra giữa/lẻ loi, mất khả năng đọc "plateau = hot path" (PART 3 Code 2, AC2 Lab 1).

---

#### Câu 8 (C8): Thiết kế APM sampling strategy cho system có 1M request/second, error rate 0.1%, P99 latency 500ms.

**Đáp án (3–5 ý):**

1. **Quy mô tính trước:** 1M req/s → nếu giữ 100% trace, storage "Very High" (Bảng PART 9.2) — không khả thi. Head-based 1% = 10K traces/s vẫn nhiều nhưng manageable; tail-based chọn *interesting* trace (PART 4.5).
2. **Strategy đề xuất — Tail-based với multi-policy (như Failure 4 / PART 8 config):**
   - **Policy 1 — Giữ 100% error trace** (`status_code: ERROR`): error rate 0.1% = 1,000 lỗi/giây — vẫn giữ được toàn bộ, không bao giờ miss rare error (bài học Failure 4).
   - **Policy 2 — Giữ trace chậm:** `latency threshold = P99 (500ms)` với sampling_percentage ~1–5% cho nhánh latency → giữ trace vượt SLO để debug, bỏ trace bình thường.
   - **Policy 3 (tùy chọn):** probabilistic 0.1–1% cho trace sạch để giữ baseline distribution.
3. **Ingestion/processing:** OTLP over gRPC → OTel Collector **tail sampling processor** (quyết định sau khi thấy full trace — cho phép policy "giữ mọi trace lỗi + 1% trace chậm" PART 4.5); derive metric từ span (`http_request_duration` từ span `http.request`).
4. **Storage:** trace bình thường TTL 7 ngày, error 30 ngày (PART 5.4); downsample metric cũ; lỗi0.1% × 1000/s × 30 ngày vẫn là volume lớn → cần columnar store (ClickHouse/Jaeger) + compression span attributes.
5. **Alerting:** không alert trên raw latency — **SLO-based burn rate**: error budget burn > 14.4x (cửa sổ 1h) hoặc > 6x (cửa sổ 6h) theo Google SRE standard (PART 5.4). Kết luận: **tail-based + keep-100%-errors + latency-threshold** là đáp án — cân bằng storage (chỉ store interesting) với debuggability (không bao giờ mất error trace).

---

### C. Câu mở (2 câu — phân tích, 10–15 ý/câu)

#### Câu 9 (C9): Phân tích trade-off continuous profiling vs periodic profiling. Khi nào dùng mỗi? Design hybrid system.

**Đáp án (10–15 ý):**

1. **Continuous profiling:** sampling profiler chạy vĩnh viễn trên production, data upload central, flamegraph tự động (Google GWP — PART 7.1). Overhead **<5%** (sampling), production-safe, luôn có data khi incident xảy ra.
2. **Periodic (exact) profiling:** instrumentation/allocation profiler 10–100x overhead, chạy 1 giờ/tuần trên môi trường riêng hoặc maintenance window. Đưa ra **exact timing** không có bias của sampling.
3. **Trade-off — Data quality:** continuous = statistical, bias (cooperative scheduling, miss function < interval — PART 5.1); periodic = exact, không miss event, nhưng **snapshot 1 giờ/tuần** có thể miss incident xảy ra giữa 2 lần chạy.
4. **Trade-off — Overhead/risk:** continuous <5% mọi lúc (tích lũy overhead cố định nhỏ); periodic 10–100x nhưng **không bao giờ** chạy trên production traffic thật (anti-pattern 4 PART 4.6: profile production bằng instrumentation → sập service).
5. **Trade-off — Coverage:** continuous thấy **real traffic pattern và data distribution** — phát hiện regression mà benchmark miss (PART 7.1 GWP insight); periodic controlled nhưng synthetic/limited window.
6. **Trade-off — Cost:** continuous = petabyte-scale storage, millions CPU-hours profiled (PART 7.1) → infrastructure cost thật; periodic = cheap storage, nhưng cần manpower schedule + môi trường staging giống production.
7. **Khi nào dùng continuous:** regression detection/prevention (Prevent trong core loop PART 4.1), capacity planning, "tại sao P99 tăng tuần này" — mọi lúc, mọi service. Đây là hình mẫu staff engineer "phát hiện trước khi user complaint" (PART 2 Motivation).
8. **Khi nào dùng periodic exact:** debug sâu cần exact duration (micro-benchmark, allocation leak hunting với jemalloc/async-profiler `-e alloc`), validate kết quả sampling, sau khi continuous *đã chỉ ra vùng nghi vấn* (drill-down).
9. **Hybrid design — Layer 1 (always-on):** continuous sampling profiler (<5%) trên toàn fleet → daily/weekly differential flamegraph (PART 5.2) → tự động alert khi regression tích lũy (CUSUM > 3σ — PART 5.5).
10. **Hybrid — Layer 2 (triggered):** khi Layer 1 phát hiện hotspot/region bất thường → **tự động spin up** exact profiler (instrumentation/allocation) trên staging replica với traffic replay trong cửa sổ ngắn (15–60 phút) — chỉ tốn 10–100x overhead ở nơi an toàn.
11. **Hybrid — Layer 3 (CI gate):** benchmark suite + Mann-Whitney U + CUSUM mỗi PR (Lab 3) — chặn regression *trước khi* deploy, complement cho production profiling (continuous phát hiện *sau* khi code đã chạy thật, CI gate chặn *trước*).
12. **Hybrid — Feedback loop:** continuous profile data → seed benchmark suite (lấy hot path thật làm benchmark case) → CI gate bảo vệ đúng đoạn code hay regression. Đây chính là 6 bước core loop: Observe → Hypothesize → Measure → Fix → Verify → Prevent (PART 4.1, Diagram 1).
13. **Risk cần manage:** continuous cần privacy/data retention policy (stack trace có thể chứa PII), sampling bias phải compensate bằng wall-clock mode cho async code (Failure 1); periodic cần environment parity với production nếu không số liệu sai lệch (anti-pattern 2: benchmark trong IDE).
14. **Kết luận:** không thay thế nhau — continuous cho **phát hiện sớm + broad coverage**, periodic cho **độ chính xác cao khi đã nghi ngờ**; hybrid = always-on broad net + triggered deep drill-down + CI prevention, đúng triết lý PART 11: "Prevention > detection > fix".

---

#### Câu 10 (C10): Case study E-commerce P99 +300ms sau Black Friday. APM: DB query duration2x, query plan không đổi, CPU 40%, GC normal. Design investigation plan.

**Đáp án (10–15 ý):**

1. **Bước 0 — Đọc signals, loại trừ nhanh (5 phút đầu):** CPU 40% → **không CPU-bound**; GC pause normal → **không GC-bound**; query plan không đổi → **không phải query plan regression** (giống fintech case PART 11: plan optimal rồi nên không tối ưu query). Dùng đúng bộ công cụ PART 2: `top` (CPU), `-Xlog:gc*` (GC), `pidstat -d`/`iostat` (I/O).
2. **Bước 1 — APM cross-pillar correlation (như Code 3):** correlate span `db.query` duration với các metric — `db.pool_wait_ms`, connection pool active, network RTT, disk latency, thread pool queue depth. Code 3 chứng minh cách này: r=0.996 với pool wait → likely root cause, loại CPU/heap (PART 3 Code 3).
3. **Bước 2 — Hypothesis generation theo evidence:** (H1) connection pool exhaustion (Black Friday spike → pool cạn, thread chờ); (H2) N+1 query / thêm query per request sau deploy; (H3) network jitter/thundering herd lên DB (fintech case — PART 11); (H4) lock contention trong app hoặc DB row lock; (H5) cache hit-rate collapse sau spike (cache bị evict).
4. **Bước 3 — Profiling (hypothesize):** chạy **async-profiler CPU** trên app server → tìm hot frame (PART 3 Code 1 mô phỏng: `HashMap.computeIfAbsent` 60% CPU); nếu flamegraph show lock/wait → chuyển **wall-clock profiling** (`-e wall`) cho async/lock contention (Failure 1); nếu nghi GC object churn → allocation profiler.
5. **Bước 4 — Off-CPU flamegraph:** tìm thread đang *chờ* gì — pool wait, lock, I/O (PART 5.2: on-CPU nói "đang chạy gì", off-CPU nói "đang chờ gì"; Netflix Vector phát hiện thread pool saturation bằng off-CPU — PART 7.2). Black Friday spike → nhiều khả năng off-CPU sẽ show pool/lock wait.
6. **Bước 5 — eBPF trace network (khi nghi network):** trace TCP giữa app ↔ DB (kprobe `tcp_v4_connect` latency histogram — Lab 2 starter) — fintech case: eBPF phát hiện network jitter 50ms/1000 packet dù query plan không đổi (PART 11). So sánh DB round-trip time before/after spike.
7. **Bước 6 — DBA-side check:** connection pool leak (PART 2: pool cạn dần sau mỗi request), active sessions, row lock wait, buffer pool hit rate, slow query log (kể cả plan giống nhưng *data distribution* đổi sau Black Friday → cardinality estimate sai là lỗi plan vẫn "đổi" về mặt runtime).
8. **Bước 7 — Correlate timeline:** align span duration, metric, deploy marker, traffic volume — câu hỏi "P99 tăng *sau* spike, giữ nguyên sau spike?" → nếu giữ → **stateful resource leak** (revert không fix — PART 2: pool/heap/fd đã ở trạng thái xấu); nếu tự phục hồi → transient saturation.
9. **Bước 8 — Tracing distributed:** trace mẫu qua 10 services → tìm service nào delay (decision framework câu 2 PART 9); tail sampling giữ 100% trace > P99 để debug.
10. **Bước 9 — Experiment/fix theo evidence:** nếu pool leak → fix leak + recycle pool (không phải revert code); nếu network → TCP pacing/batch query (PART 11 solution); nếu lock → reduce contention. Luôn **verify bằng benchmark + regression test** sau fix (core loop).
11. **Bước 10 — Prevent:** thêm CI benchmark gate (Lab 3), SLO burn-rate alert, continuous profiling flamegraph diff sau mỗi deploy (Netflix Spinnaker integration — PART 7.2), performance budget cho pool/latency.
12. **Anti-patterns đã tránh:** không optimize theo intuition (anti-pattern 1); không spend2 tuần optimize GC khi CPU flamegraph width ≠ latency (Failure 2); không chỉ nhìn pillar của mình — fintech case fail 1 tuần vì mỗi team chỉ nhìn pillar của mình (PART 11: performance engineering là team sport).
13. **Công cụ tóm tắt theo thứ tự:** `top`/`gc log`/`iostat` (5 phút phân loại) → APM dashboard + correlation (Code 3 style) → sampling/wall-clock flamegraph → off-CPU → eBPF network trace → DBA checks → trace distributed.
14. **Deliverable:** timeline incident + root cause evidence (số liệu r, histogram, flamegraph) + fix đã verify + prevention (CI gate, alert) — đây chính là core loop 6 bước áp dụng trọn vẹn (PART 4.1).

---

### D. Câu thực hành (1 câu)

#### Câu 11 (C11): Build flamegraph từ collapsed-stack.txt (1000 dòng) với zoom/search/tooltip. Validate width proportional + search highlight. Submit source + SVG + screenshot.

**Đáp án (hướng dẫn chấm + reference solution):**

**Reference approach (dựa trên Code 2 PART 3 — `FlamegraphBuilder`):**
1. **Parse:** regex `/^(.+)\s+(\d+)$/` → split stack bằng `;` → insert vào cây parent-child, cộng dồn samples, `totalSamples += count`.
2. **Build rects:** `frameWidth = (samples / totalSamples) * availableWidth`, `y = depth * frameHeight` — root ở dưới (flame orientation), children sort theo samples giảm dần, skip frame `width < 1px`.
3. **Interactive:**
   - **Zoom:** click rectangle → set `viewBox` = bounding box của subtree đó (+ nút reset); đệ quy gather descendant rects để tính bounds.
   - **Search:** input → find all rects whose `name` contains query → thêm class `highlight` (stroke đỏ/vòng) — phải highlight **tất cả** occurrence, không chỉ occurrence đầu (AC3).
   - **Tooltip:** `mouseenter` trên `<g class="frame">` → hiện div absolute với `data-name`, `data-samples`, percent = `samples/total * 100`.
4. **Validate width (AC2):** `width_rect / width_total == samples_rect / total_samples ±1%` — đếm thủ công trên SVG: với `compute 450/950` → width ≈ 47.4% của 1200px ≈ 568px (PART 3 Code 2 đọc kết quả).
5. **Validate search (AC3):** search "compute" → highlight rectangle `compute` (450) và mọi frame chứa chuỗi; search tên có nhiều occurrence (vd `main` xuất hiện mọi nơi) → tất cả đều highlight.

**Rubric bài thực hành:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | SVG render đúng từ 1000 dòng; width proportional ±1% (có phép validate ghi rõ); zoom + search highlight **tất cả** occurrence + tooltip; submit đủ source + SVG + screenshot |
| 3/4 | Render đúng + width đúng, nhưng thiếu 1 interactive feature (zoom hoặc search-all) hoặc thiếu screenshot |
| 2/4 | SVG render được nhưng width không proportional (ví dụ width = count thay vì count/total) hoặc search chỉ highlight 1 occurrence |
| ≤1/4 | Chỉ copy Code 2 PART 3 không đổi, không chạy trên collapsed-stack.txt 1000 dòng thật, hoặc submit thiếu output |

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Build Sampling Profiler + Flamegraph | **60 phút** | Python 3, SVG/JS cơ bản |
| **Lab 2** | eBPF Network Latency Tracker | **45 phút** | Linux, root/CAP_BPF, `bpftrace`, HTTP server localhost |
| **Lab 3** | Performance Regression Detection Pipeline | **60 phút** | Python + scipy, benchmark suite, GitHub Actions (tùy chọn) |
| **Tổng 3 lab** | | **165 phút** | Khuyến nghị làm đủ 3 (completion criteria); nếu thiếu thời gian: bắt buộc Lab 1 + Lab 3, Lab 2 có thể rút gọn còn script PART 5.3 chạy được + 1 lần curl |

---

### Lab 73.1 — Build Sampling Profiler + Flamegraph (60 phút)

**Mục tiêu:** Implement CPU sampling profiler (Python, `sys._current_frames()`) + render flamegraph SVG interactive — tái tạo Code 1 + Code 2 với dữ liệu của riêng mình (PART 10 Lab 1).

**Gợi ý các bước:**
1. **Target app có hotspot cố ý:** nested loop + `dict`/`HashMap` lookup chạy ~90% thời gian, xen kẽ function cold ~10% (giống `Hotspot.handleRequest`/`auditLog` Code 1).
2. **Sampler** dùng starter PART 10: `sys._current_frames()` mỗi interval → walk `f_back` tối đa depth 12 → `out[";".join(reversed(stack))] += 1`. Chạy trong thread daemon, stop bằng `threading.Event`.
3. **Output collapsed stack:** `main;foo;bar 150` — đúng format input cho `flamegraph.pl` (PART 5.2).
4. **Parse → cây parent-child:** reutilize `FlamegraphBuilder` từ Code 2 (`parseCollapsedStack` + `insertStack` cộng dồn samples).
5. **Render SVG:** `frameWidth = samples/total * availableWidth`, y = depth, color theo category (GC=đỏ, I/O=teal, lock=vàng, compute=xanh lá — `getColorForFrame` Code 2).
6. **Interactive:** zoom (click → viewBox thu nhỏ subtree + reset), search (highlight **tất cả** occurrence), tooltip (hover hiện method + %).

**Cách đo các AC:**
- **AC1 (≥95% sample cho function > 100ms):** thêm function cố ý chạy 500ms giữa các function khác; đếm sample chứa frame đó / total ≥ 0.95 (function 500ms >> interval 5–10ms nên hầu như mọi tick đều bắt được).
- **AC2 (width proportional ±1%):** `width_rect / 1200 == samples_rect / total_samples` — đọc `x`/`width` attribute trong SVG, phép tính ghi vào report.
- **AC3 (search highlight tất cả):** search tên xuất hiện nhiều lần (vd `main` hoặc frame cha) → assert số element highlight == số occurrence trong SVG.
- **AC4 (overhead < 5%):** `time` chạy baseline (không profiler) vs profiler_on → `(t_prof - t_base) / t_base < 0.05`; interval 10ms + walk depth 12 thường đạt được.

**Bug hay gặp:** stack order (top-of-stack trước → phải `reversed()` khi join); thread chính sampling chính nó → skip `threading.current_thread()` (Code 1 skip sampler thread); tính percent nhầm `/ sampleCount` thay vì `/ totalSamples` khi per-frame sum.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC: ≥95% capture function 500ms, width ±1%, search highlight tất cả occurrence, overhead <5% — có số đo thật trong report |
| 3/4 | Đúng AC1–AC3, AC4 chỉ ước lượng hoặc chưa measure bằng `time` |
| 2/4 | Profiler + SVG hoạt động nhưng width sai (tính nhầm total) hoặc search highlight không đủ occurrence |
| ≤1/4 | Chỉ copy Code 1/2 PART 3, không có interactive, không validate AC nào |

---

### Lab 73.2 — eBPF Network Latency Tracker (45 phút)

**Mục tiêu:** Viết bpftrace script trace TCP connect latency, so sánh với APM/curl measurement (PART 10 Lab 2).

**Gợi ý các bước:**
1. Cài bpftrace: `apt install bpftrace` (cần kernel hỗ trợ eBPF — 4.15+; chạy với root hoặc `CAP_BPF` + `CAP_PERFMON` — PART 5.3).
2. **Starter script** đã có ở PART 5.3 / Lab 2: `kprobe:tcp_v4_connect` ghi `@start[tid] = nsecs`, `kretprobe` tính `$lat = nsecs - @start[tid]` → `@latency_us = hist($lat / 1000)` → `delete(@start[tid])`.
3. **Thêm uprobe** (tuỳ môi trường có libcurl): `uprobe:/usr/lib/libcurl.so:curl_easy_perform { ... }` — bắt entry/exit user-space function.
4. **Tạo traffic:** chạy HTTP server localhost (vd `python3 -m http.server 8080` hoặc app có sẵn), `for i in $(seq 100); do curl -s localhost:8080 > /dev/null; done`.
5. **Phân tích histogram:** đọc `@latency_us` — lấy P50/P99/max từ output hist (bpftrace in range buckets).
6. **So sánh với `curl -w '%{time_total}'`:** tính P50/P99 từ 100 lần curl → chênh lệch với eBPF < 5%.

**Cách đo các AC:**
- **AC1:** script chạy không bị verifier reject — không có `failed to load program`; in ra histogram (PART 5.3 Limitations: nếu bị reject → simplify logic, đẩy parse về user-space — Failure 3).
- **AC2:** P50/P99/max từ hist vs `curl -w` — chênh < 5%; lưu ý `time_total` gồm cả DNS/connection — nên dùng `time_connect` để so apples-to-apples với `tcp_v4_connect`.
- **AC3:** `top` khi script idle giữa các request → CPU bpftrace < 1% (overhead gần zero khi idle — PART 4.4).
- **AC4:** correlate 1 request → cùng duration ±5% (eBPF connect latency ⊂ tổng request duration; ghi rõ đây là subset, không equal tuyệt đối nếu có thêm write/read).

**Bug hay gặp:** quên `delete(@start[tid])` → map leak + latency sai; kprobe trên symbol không tồn tại (tên sai/`tcp_v4_connect` bị inline) → dùng `kprobe:tcp_v4_connect` kiểm tra bằng `bpftrace -l 'kprobe:tcp*'`; thiếu quyền → `Permission denied`.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC: no verifier reject + histogram, P50/P99 khớp curl ±5%, idle overhead <1%, có correlation 1 request ±5% — kèm output thật |
| 3/4 | Đúng AC1+AC2, AC3/AC4 chỉ ước lượng hoặc thiếu uprobe |
| 2/4 | Script chạy nhưng histogram sai (thiếu delete/@start) hoặc so sánh với `time_total` không giải thích được chênh |
| ≤1/4 | Script bị verifier reject không fix được, hoặc không có traffic test thật |

---

### Lab 73.3 — Performance Regression Detection Pipeline (60 phút)

**Mục tiêu:** Build CI pipeline: benchmark suite → Mann-Whitney U test → regression alert + CUSUM (PART 10 Lab 3).

**Gợi ý các bước:**
1. **Benchmark critical function:** JMH (Java), `benchmark.js` (Node), hoặc hàm Python thuần; chạy **30 iterations**, output JSON `{mean, stddev, p99, throughput}`.
2. **Baseline:** median của **10 lần chạy gần nhất trên `main`** (PART 5.5) — lưu file/DB.
3. **Gate code** (đã xác minh thật trong bài):
   ```python
   def gate(baseline, current, alpha=0.01, min_regression=0.05):
       b_mean, c_mean = statistics.fmean(baseline), statistics.fmean(current)
       regression = (c_mean - b_mean) / b_mean
       stat, p = stats.mannwhitneyu(current, baseline, alternative="greater")
       reject = p < alpha and regression > min_regression
       return p, regression, reject
   ```
   Expected output thật: `no-change p=0.0979 regression=+0.9% → ACCEPT`; `+10% regression p=0.0000 regression=+11.1% → REJECT`.
4. **Rule:** reject nếu **p < 0.01 AND regression > 5%** (cả hai điều kiện).
5. **CUSUM chart:** plot cumulative deviation theo thời gian, alert khi > 3σ — detect gradual drift tích lũy (PART 5.5: 20 lần chậm 1% = 20% drift).
6. **GitHub Actions:** run benchmark mỗi PR, comment result (reject → fail check).

**Cách đo các AC:**
- **AC1:** benchmark < 5 phút; `stddev / mean < 0.05` — cần pin CPU frequency, warmup JVM, `taskset`, 30 iterations lấy median (PART 5.5 noise reduction).
- **AC2:** synthetic data +10% → `reject=True` (p≈0, regression≈11% > 5%) với 95% confidence; no-change → ACCEPT.
- **AC3:** chạy 100 lần cùng code → alert < 1 lần (false positive rate < 1%) — với alpha=0.01, Mong đợi ~1% false positive từ p-value, kết hợp ngưỡng regression 5% → thực tế gần 0.
- **AC4:** 20 runs, mỗi run +0.1% (tổng 2% gradual) → CUSUM tích lũy vượt 3σ → alert; single-shot Mann-Whitney có thể *không* bắt được (đây chính là lý do cần CUSUM bên cạnh — PART 5.5).

**Bug hay gặp:** dùng `alternative="two-sided"` thay vì `"greater"` (gate cần test *chậm hơn*); tính regression sai dấu (`(b-c)/b` thay vì `(c-b)/b`); baseline lấy mean thay vì median của 10 lần gần nhất; benchmark chạy trong IDE/JIT chưa warmup → stddev > 5% (anti-pattern 2 PART 4.6).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC: <5 phút + stddev <5%, detect 10% regression REJECT / no-change ACCEPT, FP <1% qua 100 runs, CUSUM bắt gradual 2%/20 runs — có output gate thật |
| 3/4 | Đúng AC1+AC2, AC3/AC4 thiếu (chưa chạy 100 lần hoặc chưa có CUSUM) |
| 2/4 | Gate code chạy được nhưng sai rule (p < 0.05 thay vì 0.01, hoặc OR thay vì AND) |
| ≤1/4 | Không có benchmark thật, chỉ copy snippet PART 5.5 không chạy, hoặc không phân biệt được ACCEPT/REJECT case |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — Sampling profiler + flamegraph 4 AC | 4 |
| Lab 2 — eBPF latency tracker 4 AC | 4 |
| Lab 3 — Regression pipeline 4 AC | 4 |
| Giải thích kỹ thuật (why — tại sao sampling bias/width≠time/verifier reject, không chỉ what) | 4 |
| Vệ sinh lab (có output thật, ghi máy/phiên bản kernel+JDK, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 1 + Lab 3 (completion criteria: profiler qua 4 AC + regression gate qua 4 AC); Lab 2 cần môi trường Linux/root — nếu làm 2 lab thì tối đa 15/20 và ghi rõ lý do (không có quyền eBPF).

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **90–120 phút** lý thuyết (theo ước tính trên HTML) + lab **165 phút** → **~4–6 giờ** cho full lesson.

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First — P99 120ms→850ms, revert không fix):** 10 phút
- **PART 3 (Runnable Code ×3 — chạy thật cả 3):** 20 phút — `SamplingProfilerDemo.java` (JDK 17+), `flamegraph_renderer.ts` (tsx), `apm_correlator.py` (seed=42, output cố định r=0.996)
- **PART 4–5 (First Principles 4.1–4.6 + Deep 5.1–5.5: profiling methods, flamegraph, eBPF, APM pipeline, regression detection):** 35 phút
- **PART 6–9 (Mermaid ×4 + 4 case studies + 4 failures + Bảng 3 + decision framework):** 30 phút
- **PART 10 (Labs):** 165 phút
- **PART 11–12 (Case study fintech network jitter + Assessment 11 câu):** 30 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2h):** PART 1–9 lý thuyết + chạy cả 3 code examples PART 3 → bắt đầu **Lab 1** sampling profiler + flamegraph (60 phút).
2. **Ngày 2 (~2h):** làm **Lab 2** eBPF tracker (45 phút, cần Linux root) + đọc PART 11 case study (fintech: network jitter, eBPF + flamegraph + APM dùng cùng nhau).
3. **Ngày 3 (~1.5h):** làm **Lab 3** regression pipeline (60 phút) → PART 12 assessment 11 câu (tự chấm ≥9/11) + 8 flashcards + ôn decision framework 4 câu hỏi (PART 9).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: **Sampling profiler overhead** = <5% CPU, production-safe (instrumentation = 10–100x, không production-safe).
- F2: **Flamegraph width** = sample count / total samples (proportional to CPU time đã sample) — **KHÔNG phải wall-clock time**.
- F3: **eBPF verifier check** = bounded loop, no out-of-bounds access, finite execution, max 1M instructions; no floating point, stack 512 bytes.
- F4: **Off-CPU flamegraph** = tìm I/O bottleneck, lock contention, GC pause (thời gian *chờ*, không phải *chạy*).
- F5: **Tail vs head sampling:** tail = sample interesting trace (error, slow) sau khi thấy full trace; head = sample X% random ngay từ đầu request.
- F6: **Mann-Whitney U test** = so sánh 2 benchmark distribution (non-parametric, không cần phân phối chuẩn), detect regression với confidence; gate: p < 0.01 AND regression > 5%.
- F7: **APM three pillars** = Metrics (time series), Traces (distributed flow), Logs (discrete events) — correlate bằng `trace_id`.
- F8: **CUSUM chart** = gradual regression tích lũy (cumulative deviation > 3σ) — alert khi trend thay đổi, không chỉ single spike.

**Completion Criteria (PART 14) — checklist:**
- ✅ Hiểu khi nào dùng sampling vs instrumentation (và wall-clock vs allocation)
- ✅ Đọc và phân tích flamegraph (on-CPU, off-CPU, differential) — nhớ width = sample ≠ wall-clock
- ✅ Viết được bpftrace script trace kernel syscall/network (Lab 2, qua 4 AC)
- ✅ Thiết kế APM pipeline: ingestion (OTLP) → processing (tail sampling) → storage → query (PromQL/TraceQL/LogQL) → alerting (SLO burn rate 14.4x/6x)
- ✅ Build regression detection: benchmark + Mann-Whitney U + CUSUM (Lab 3, qua 4 AC)
- ✅ Chạy được 3 code examples PART 3 và giải thích output (Java profiler simulator, TS flamegraph SVG 2351 bytes/9 frames/depth 4, Python correlator r=0.996)
- ✅ Lab 1 qua cả 4 AC (≥95% capture, width ±1%, search highlight, overhead <5%)
- ✅ Lab 2 qua cả 4 AC (no reject, histogram ±5%, overhead <1%, correlate ±5%)
- ✅ Lab 3 qua cả 4 AC (<5 phút, detect 10%, FP <1%, CUSUM 2%/20 runs)
- ✅ Pass assessment: 5 trắc nghiệm + 3 ngắn + 2 mở + 1 thực hành (tự chấm ≥ 9/11)

**Core loop cần nhớ (PART 14 / Diagram 1):**
`Observe (APM) → Hypothesize (profiling/flamegraph) → Measure (benchmark) → Fix → Verify (regression test) → Prevent (CI gate, SLO alert) → loop`

**5 "luật bất biến" cần nhớ (tóm tắt PART 14):**
1. **Performance engineering là discipline** (6 bước lặp), không phải ad-hoc optimization — kết thúc khi regression bị chặn trước khi deploy.
2. **Sampling (<5%) cho production, instrumentation (10–100x) cho test** — không bao giờ profile production bằng instrumentation.
3. **Flamegraph width = sample, không phải wall-clock** — đọc GC từ GC log, không từ CPU flamegraph (Failure 2: 2 tuần optimize sai chỗ).
4. **eBPF trace kernel/network không recompile** qua verifier; APM trace distributed qua trace_id — dùng **cùng nhau**, không thay thế nhau (PART 11: flamegraph + eBPF + APM).
5. **Prevention > detection > fix:** CI benchmark gate (Mann-Whitney + CUSUM) + SLO burn-rate alerting; fix mà không prevent = incident lặp lại (bài 74 Progressive Delivery dùng chính gate này làm canary promote condition).

---

**Kết thúc Answer Key – Lesson 73**
