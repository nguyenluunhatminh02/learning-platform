# Answer Key — Lesson 25: Load Balancing — Algorithms and Implementation

> Nguồn: `lessons/stage-04/lesson_25.html` (Stage 4 · Module Scalability · Lesson 25).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment — 11 câu), gợi ý/đáp án chi tiết + rubric cho 2 lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm trong bài (PART 13 Flashcards, câu hỏi mở, PART 14 Checklist).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt round-robin và least-connections ở mức mô hình; 2 tình huống mỗi thuật toán cho kết quả sai.**

- **Mô hình cân bằng:**
  - **Round-robin** cân bằng **số request** (mỗi backend nhận ~1/N request) — LB stateless, O(1), không đo gì về backend.
  - **Least-connections** cân bằng **số kết nối/in-flight requests đang mở** — LB stateful (phải đếm), backend đang giữ kết nối lâu sẽ tự động nhận ít request mới.
  - Tóm lại: RR đều về *lượng* (count), LC đều về *công việc đang làm* (work in progress).
- **2 tình huống RR cho kết quả sai:**
  1. **Workload skew**: một endpoint/backend chậm (vd backend 300ms vs 50ms) vẫn nhận ~25% request như các node nhanh → p95 kéo theo node chậm, node nhanh rảnh (bài nêu: 1 request nặng = 100 request nhẹ).
  2. **Capacity không đồng đều**: backend 4 vCPU và 2 vCPU nhận như nhau → node yếu quá tải, node mạnh dư thừa (đây là lý do có WRR).
- **2 tình huống LC cho kết quả sai:**
  1. **HTTP keep-alive**: mỗi client giữ 1 connection lâu dài → số connection ≈ số client, không phản ánh tải thật → LC gần như RR (xem Câu 4).
  2. **Kết nối ít nhưng request nặng**: backend nhận connection nhưng đang xử lý request 8s (chậm mà không timeout) — nếu chỉ đếm kết nối idle/keep-alive mà không đếm in-flight, LB vẫn chọn nhầm; hoặc hot-key trên consistent-hashing workload (LC phá affinity, phân phối lệch theo cache hit).

**Câu 2 — `fall=3, inter=10s, timeout=2s`: tính failover window worst case; vì sao passive đôi khi bắt nhanh hơn active.**

- **Tính:** Failover window = `fall × (inter + timeout)` = 3 × (10s + 2s) = **36 giây**. Worst case: node chết ngay sau một lần probe OK → LB phải chờ đủ 3 lần probe fail liên tiếp; mỗi lần probe mất tới `inter + timeout` = 12s → tổng tới 36s, traffic vẫn bị gửi vào node chết trong suốt khoảng này.
- **Passive nhanh hơn vì:** passive quan sát **traffic thật** — mỗi request là một mẫu tín hiệu; khi node chết/thuộc, request tiếp theo **ngay lập tức** trả error (connection refused, 5xx, timeout) → chỉ cần vài request (có thể trong <1s với traffic cao) là error-rate vượt ngưỡng và eject. Active phải chờ chu kỳ probe cố định (`inter`) và chuỗi fail đủ `fall` lần — không phụ thuộc vào tần suất traffic. Trade-off: passive chỉ "thấy" được khi có traffic (traffic thấp → phát hiện muộn) và chỉ bắt được lỗi có tín hiệu trong window error-rate.

**Câu 3 — Active vs passive health check: ưu/nhược; vì sao production dùng cả hai.**

| | **Active** | **Passive** |
|---|---|---|
| Cơ chế | LB chủ động probe định kỳ (`GET /healthz` mỗi 5–10s, timeout 1–2s; `fall 2` để out, `rise 3` để in) | Quan sát traffic thật (error rate, timeout, 5xx theo sliding window) |
| Ưu | Phát hiện sớm **chủ động**, hoạt động cả khi traffic = 0; xác nhận lại trước khi cho node back-in | Không thêm traffic probe; phản ánh **thực tế** request thật; bắt nhanh khi traffic cao |
| Yếu | Tạo thêm traffic; probe "quá dễ" — probe 200 nhưng request thật vẫn chậm (không thấy queue depth, GC pause); không thấy lỗi chỉ xảy ra với request thật | Phát hiện muộn khi traffic thấp; đã gây hại mới biết; phụ thuộc ngưỡng error-rate |

- **Production dùng cả hai:** passive bắt lỗi thật từ traffic (nhanh với traffic cao, thấy lỗi probe không thấy), active xác nhận lại trước khi cho back-in (an toàn, chủ động, hoạt động khi traffic thấp) — đúng state machine trong bài: `Healthy → Suspect (passive error tăng) → Unhealthy (2 lần active fail) → Healthy (3 lần probe OK, slow start)`.

**Câu 4 — LC "kẹt" với keep-alive; LB nên đếm gì thay thế?**

- **Vì sao kẹt:** với HTTP keep-alive, mỗi client giữ **một connection mở liên tục** — connection chỉ mở/đóng theo phiên client chứ không theo request. Số connection ≈ số client đang kết nối, không phản ánh request đang xử lý → LC mất ý nghĩa "cân bằng tải" (một backend đang xử lý 50 request song song trên 1 connection keep-alive vẫn đếm = 1).
- **Đếm thay thế:** **in-flight requests** (số request đang được xử lý nhưng chưa trả response) — đúng như LB mini trong PART 10 (`b.active++` khi nhận, `b.active--` khi response end). Tie-break bằng **EWMA RTT** khi in-flight bằng nhau. Đây là lý do Envoy dùng `least_request` (in-flight) chứ không đếm sockets.

**Câu 5 — L4 vs L7 ở observability; vì sao route `/api/*` bắt buộc L7.**

- **Observability:**
  - **L4**: chỉ thấy IP, port, payload bytes → thống kê connection/byte, TCP-level metrics; **không thấy** status code, URL, latency theo route, access log chi tiết.
  - **L7**: đọc header, path, host, cookie, method → log theo route, status code distribution, latency p50/p95/p99 theo endpoint, WAF, retry theo HTTP semantics.
- **Route `/api/*` bắt buộc L7:** routing theo URL path là đặc trưng của HTTP — L4 chỉ routing theo **IP:port** (4-tuple), không parse HTTP nên không phân biệt `/api/*` vs `/static/*`. Chỉ L7 parse được HTTP request line/header để route theo path/host, đồng thời cho health check theo HTTP status (`/healthz` expect 200) và TLS termination cho backend nói HTTP nội bộ.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Flash sale: 3 backend checkout chậm nhưng vẫn 200 sau 8s; passive chỉ đếm 5xx.**

- **Vì sao LB chọn sai:** (1) passive check chỉ đếm 5xx/timeout → node trả 200 sau 8s vẫn "khỏe" → bị giữ trong pool; (2) RR gửi đều → 1/3 traffic dồn vào 3 node chậm → client timeout + retry storm làm tình hình tệ hơn; (3) thiếu tín hiệu **latency** trong health check — "chết" bị định nghĩa sai là "không trả lời", trong khi "trả lời chậm" cũng là unhealthy với SLO của checkout.
- **2 thay đổi cho cơ chế health check:**
  1. **Thêm latency/timeout vào ngưỡng unhealthy** (passive): eject node có p95/timeout ratio vượt ngưỡng trong sliding window — vd error-rate bao gồm cả request > timeout (2s) dù trả 200 cuối cùng; hoặc outlier detection kiểu Envoy: error rate > 50% trong 10s → eject 30s. Có thể dùng **response-time threshold** làm tín hiệu passive.
  2. **Active probe theo readiness thật, khó hơn**: probe một endpoint phản ánh queue/GC (hoặc probe endpoint checkout nội bộ với expected time budget), không chỉ `/healthz` trivial trả 200 — kết hợp `fall`/`rise` chặt hơn. Bonus: outlier detection + slow-start khi back-in.

**Câu 7 — Backend vừa eject quay lại health → nhận 100% traffic → sập.**

- **Nguyên nhân gốc:** thiếu **slow-start / weight ramp-up**. Khi node unhealthy, LB gom toàn bộ traffic vào pool healthy còn lại; khi node back-in (đủ `rise`), LB coi nó healthy 100% ngay lập tức → nhận ~1/N (hoặc hơn với LC/EWMA chưa ấm) traffic burst trong khi cache lạnh, connection pool rỗng, JIT chưa warm → sập lại → flap.
- **Mitigation:** (1) **weight ramp-up**: weight 0 → target trong ~30s (vd chia 10 bước, mỗi 3s tăng 10%); (2) dùng **in-flight/EWMA làm gate** — node mới có EWMA cao (chưa ấm) nên LC/EWMA tự hạn chế chọn nó cho tới khi ấm; (3) kết hợp với outlier detection thời gian eject dài hơn và `rise` đòi hỏi nhiều lần probe OK hơn; (4) circuit breaker phía client giảm dồn traffic đột ngột.

**Câu 8 — 2 instance LB thấy health state khác nhau (split-brain health).**

- **Nguyên nhân gốc:** state health **không được chia sẻ** giữa 2 LB; mỗi instance probe độc lập → network partition một phía (probe tới node A bị drop/timeout phía LB1 trong khi LB2 thấy OK), clock skew, hoặc ngưỡng/error-rate window khác nhau. Giống failure mode #8 trong PART 8.
- **Hướng khắc phục:** (1) **shared health state / data store chung** (vd Redis/etcd với health record) hoặc gossip protocol giữa các LB; (2) **active-active với quorum** — quyết định eject cần N/M LB đồng ý; (3) đồng bộ cấu hình health check (inter/fall/rise/ngưỡng) qua config central để mọi instance dùng cùng policy; (4) probe qua nhiều path/network path để tránh false-negative do partition một phía; (5) monitor "divergence": alert khi 2 LB disagree quá lâu.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — LB cho service 3 region (us-east-1, eu-west-1, ap-southeast-1): latency <200ms cho 95% user, failover <60s, EU user chỉ serve từ EU.**

**Kiến trúc 3 tầng:**

```
User → Tầng 1: GeoDNS/GSLB (Route53/Cloudflare)  → chọn region hợp lệ
     → Tầng 2: Regional LB (ALB L7 / NLB L4)     → route tới backend pool healthy trong region
     → Tầng 3: Backend pool (ASG/EC2/K8s)         → health check từng node
```

| Tầng | Thành phần | TTL | Probe interval | Fail threshold | Ghi chú |
|---|---|---|---|---|---|
| **Tầng 1 — GSLB/GeoDNS** | Route53 weighted + health check | **30–60s** | 10s | 2–3 fail | EU constraint: health check + routing policy chỉ trả IP EU cho EU resolver; failover window = `probe×fail + TTL` — để <60s: TTL=30s, probe=10s, fail=2 → worst case ~50s |
| **Tầng 2 — Regional ALB/NLB** | ALB (L7, path routing, TLS) hoặc NLB | — (client không cache) | 5–10s (target group) | 2 fail | Health check HTTP `/healthz`; outlier detection per-node |
| **Tầng 3 — Backend pool** | ASG + app-level readiness | — | inter=2–5s, timeout=1s | fall=2, rise=3 + slow-start | Draining khi scale-in |

**Trade-off giải thích:**
- **TTL thấp → failover nhanh nhưng**: DNS query tăng (cost, latency resolve), resolver cache ít → propagation không đồng đều. TTL=60s an toàn cho cost nhưng failover worst case 60s+ probe — vi phạm <60s → phải hạ TTL xuống 30s hoặc chuyển sang anycast/BGP (hàng trăm ms–vài giây, không chờ DNS TTL).
- **Latency <200ms 95% global:** GeoDNS theo latency/geo trả region gần nhất — EU user luôn nhận IP EU (data residency); fail <60s đạt được ở tầng GSLB. Lưu ý GSLB = DR-level (phút), không phải request-level failover (ms) — request-level do regional ALB lo.
- **Anycast thay GeoDNS**: failover nhanh hơn (BFD vài trăm ms–vài giây), nhưng cần IP space + BGP, khó enforce "EU chỉ serve từ EU" chính xác bằng geo-routing — thường kết hợp: anycast cho edge + policy routing cho compliance.

**Câu 10 — Health check + draining cho rolling deploy 20 node không downtime.**

- **Cấu hình health check:**
  - Active: `inter=5s, timeout=1s, fall=2, rise=3` → failover window = 2×(5+1) = **12s** (hoặc `inter=2s` → 6s nếu muốn nhanh hơn; cân bằng flapping).
  - Passive: error-rate window 10s, ngưỡng 50% → eject nhanh hơn khi có traffic.
  - `drain timeout = 30s` (hợp peak traffic), slow-start weight ramp 30s khi node quay lại.
- **Thứ tự 4 bước draining (mỗi node, hoặc 2–4 node/lần, không làm 20 cùng lúc):**
  1. **Mark draining**: LB ngừng gửi request mới vào node (bỏ khỏi pool nhưng giữ state) — trigger: `SIGTERM` → app `/healthz` trả 503 → LB eject, hoặc admin endpoint `/drain/<port>`.
  2. **Finishing in-flight**: server trả lời nốt request đang xử lý (với deadline).
  3. **Close keep-alive**: server gửi `Connection: close` hoặc GOAWAY (HTTP/2) để client reconnect node khác.
  4. **Exit**: khi hết in-flight → process thoát; quá `drain timeout` (30s) → force kill (exception có kiểm soát).
- **Rolling deploy**: 20 node → batch 2–4 node/lần, mỗi batch chờ node mới healthy (`rise=3`) trước khi batch tiếp theo → luôn ≥ capacity cần thiết trong pool.
- **Chứng minh 0 reset:** chạy load (`ab -n 6000 -c 50` hoặc generator đồng thời) trong suốt deploy; đo `grep -c ECONNRESET` (hoặc client-side failed request) = **0**; đối chiếu failover window: số request lỗi ≤ `predicted × 1.2`. Kiểm tra log LB: mỗi node có state transition `Healthy → Draining → Out`, không có request mới vào node đang draining.

---

### Part D — 1 bài tổng hợp (memo)

**Câu 11 — Load-balancing decision memo (≤400 từ) cho CTO e-commerce.**

Gợi ý cấu trúc memo (số liệu, rủi ro, chi phí, khuyến nghị):

1. **Khuyến nghị (mở đầu):** Dùng **L7 (ALB/NGINX/Envoy)** cho web API + **L4 (NLB)** cho tầng DB/queue; thuật toán **least-connections (in-flight) + EWMA tie-break** cho backend không đồng đều, consistent hashing cho session/cache affinity; đặt **SLO failover window ≤ 6s** (`inter=2s, fall=2, timeout=1s`).
2. **Chọn L4 hay L7 — số liệu:** L7 cần path routing (`/api/*` vs `/static/*`), TLS termination, health check HTTP, observability theo route → web API bắt buộc L7. L4 rẻ hơn, ~µs overhead, dùng cho MySQL/Redis proxy và khi throughput nội bộ lớn. Layer cả hai: GSLB → L7 → (NLB → read replicas).
3. **Thuật toán — số liệu:** RR chỉ cân bằng *số request*; với skew (node chậm ×6 latency), RR cho p95 ≈ 300ms+ (dồn vào node chậm), LC/EWMA cắt p95 rõ rệt nhờ đếm in-flight (Lab 1). Chọn LC/EWMA, chứng minh bằng benchmark 2000 req/50 concurrent — không chọn theo quán tính.
4. **SLO failover:** `fall × (inter + timeout)` = 6s với cấu hình trên; alert khi số eject/request lỗi trong window vượt ngưỡng; GSLB region failover đo bằng **phút** (TTL 30–60s) — tách SLO backend-level (giây) với region-level (phút).
5. **Rủi ro:** sticky session biến LB stateful (node chết = mất session — externalize sang Redis/JWT); health check "quá dễ" (probe 200 nhưng request thật chậm — dùng outlier detection); rolling restart không draining → ECONNRESET (bắt buộc SIGTERM → healthz 503 → chờ in-flight); cascading failure khi thiếu retry budget.
6. **Chi phí:** managed ALB/NLB đắt hơn tự host HAProxy/Envoy nhưng bỏ gánh vận hành health check/quorum; L7 parsing tốn CPU hơn L4 — chuyển traffic service-to-service sang L4/mesh khi throughput lớn (mỗi quyết định layering là một dòng cloud bill).
7. **Khuyến nghị cuối:** áp LC+EWMA, dual health check (active+passive), draining bắt buộc trong CI/CD, SLO failover 6s có alert + postmortem; thuê managed LB nếu chưa có platform team.

*(Giữ ≤400 từ; chấm theo rubric: có số liệu + rủi ro + chi phí + khuyến nghị rõ ràng.)*

**Rubric tự chấm (từ bài):** câu hiểu biết đạt khi có ≥3 ý chính (khái niệm + cơ chế + ví dụ); tình huống có phân tích nguyên nhân + mitigation cụ thể; thiết kế có tầng/biểu thức cấu hình + trade-off; memo ≤400 từ có số liệu + rủi ro + khuyến nghị.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Mini Load Balancer: benchmark 3 thuật toán (Node/TypeScript)

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng task:**

1. **Chạy 4 backend với skew:** `node backend-sim.js 9001 50`, `9002 100`, `9003 300` (slow node), `9004 100`. Jitter ±20% đã có sẵn trong code (`base × (0.8 + rand×0.4)`).
2. **3 thuật toán trong `lb.ts`:**
   - **RR:** `pool[rrCursor % pool.length]` — cursor tăng mỗi request; O(1), stateless theo backend.
   - **LC:** sort theo `active` tăng dần, tie-break `ewma` tăng dần — đếm **in-flight** (`b.active++` khi nhận, `--` khi response end), không đếm socket.
   - **EWMA:** sort theo `ewma` — cập nhật `ewma = 0.2×dt + 0.8×ewma` (alpha=0.2) mỗi request hoàn thành.
3. **Đo distribution 1000 request:** `for i in $(seq 1 1000); do curl -s localhost:8080/; done | jq -r .port | sort | uniq -c`.
   - **Kỳ vọng RR:** ~250/250/250/250 (gần đều 25% mỗi node).
   - **Kỳ vọng LC/EWMA:** node 9003 (slow, giữ in-flight/EWMA cao) nhận **ít nhất** request; 9001 (nhanh) nhận nhiều nhất.
4. **So sánh p95:** chạy `ab -n 2000 -c 50 localhost:8080/` cho từng `ALGO=rr|lc|ewma`, lấy p50/p95/p99/stddev (từ output `ab` hoặc script tính percentiles).
   - **Kỳ vọng:** RR + skew → p95 ≈ **300ms+** (dồn vào node 300ms); LC/EWMA → p95 **thấp hơn rõ rệt** vì tự động tránh node đang giữ nhiều in-flight/RTT cao.
5. **Tiêm fault:**
   - `kill -9 $(lsof -ti:9003)` → đo failover window: với `inter=2s, fall=2, timeout=1s` → window lý thuyết = 2×(2+1) = **6s**; kill -9 thì passive (proxy error → `healthy=false`) bắt nhanh hơn nữa. Số request lỗi trong 30s đầu ≤ dự đoán × 1.2.
   - `kill -TERM $(lsof -ti:9001)` → backend `/healthz` trả 503 → LB eject; in-flight trả lời nốt; **0 ECONNRESET**.
6. **Giải thích bằng cơ chế:** LC thắng vì node chậm giữ `active` cao → bị sort xuống cuối; RR không nhìn `active` nên vẫn gửi đều — đây là "cơ chế", không chỉ "LC tốt hơn".

**Test cases:** (a) distribution RR gần đều, LC lệch có chủ đích (9003 thấp nhất); (b) sau `kill -9`, request lỗi tập trung trong cửa sổ ≤6s (+sai số) và sau đó 0 lỗi mới vào node chết; (c) rolling restart SIGTERM 4 node = 0 ECONNRESET; (d) hết backend healthy → LB trả 503 `no healthy backend`.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | 3 thuật toán RR/LC/EWMA chạy đúng, distribution + p95 đo được cho cả 3 (20) · Failover window tính đúng `fall×(inter+timeout)` và số lỗi thực tế ≤ dự đoán×1.2 (15) · SIGTERM draining: 0 ECONNRESET, giải thích 4 bước (15) |
| **Performance** | 20 | Bảng so sánh 3×4 (RR/LC/EWMA × p50/p95/p99/stddev) với cùng workload 2000 req/50 concurrent (10) · Chỉ ra LC/EWMA cho p95 thấp nhất với skew 9003=300ms (10) |
| **Code quality** | 30 | In-flight count đúng (`active++/--` cả lỗi proxy) (10) · Health check fall=2/rise=3 + passive (10) · Code có comment cơ chế, tách biệt pick/proxy/health (10) |

**Extension (đáp án):** thêm WRR smooth (code `smoothWRR` trong PART 3 — sequence `A A B A C A A` với weight 5/1/1); thêm admin endpoint `/drain/<port>`; thêm histogram latency per backend.

---

### Lab 2 — Mini LB Java & chứng minh failover window (Java 17)

**Ước lượng thời gian: 50–70 phút.**

**Gợi ý lời giải từng task:**

1. **Biên dịch & chạy:** `javac LoadBalancer.java && java LoadBalancer rr` (hoặc `lc` / `ewma`) → LB listen `:8080`, proxy tới 4 backend `127.0.0.1:9001..9004`. Kiểm tra: `curl localhost:8080/` trả JSON `{port, latencyMs}`.
2. **3 thuật toán trong `pick()`:**
   - `RR`: `healthy.get(floorMod(rr.getAndIncrement(), healthy.size()))` — atomic counter.
   - `LC`: `min` theo `active.get()` tăng dần, tie-break `ewmaMs`.
   - `EWMA`: `min` theo `ewmaMs`; cập nhật `ewmaMs = 0.2×dt + 0.8×ewmaMs` sau mỗi response (dt tính từ `System.nanoTime()`).
3. **Health check active:** `scheduleAtFixedRate` mỗi **2s**, `probe(timeout=1000ms)` — ghi `GET /healthz`, check response chứa `200`; `fall=2` (`s[0]>=2 → healthy=false`), `rise=3` (`s[1]>=3 → healthy=true`). Failover window = 2×(2+1) = **6s** (cùng cấu hình Lab 1).
4. **Chứng minh failover window:**
   - Tính lý thuyết trước: `fall × (inter + timeout)` = 2 × (2s + 1s) = **6s**.
   - Chạy load (`ab -n 600 -c 20 localhost:8080/` hoặc loop curl) rồi `kill -9` một backend; đếm request lỗi trong 30s đầu → phải **≤ 6s-worth × 1.2** (sai số timing).
   - Với `kill -9`, passive (`IOException` trong `handle` → `healthy=false`) bắt nhanh hơn active probe.
5. **Draining:** gọi `drain(b)` (admin endpoint `/drain/<port>` — mở rộng starter) hoặc `kill -TERM` backend → `/healthz` 503 → LB eject; `drain()` đặt `draining=true` (LB ngừng chọn), chờ `active==0`, force log sau 30s. **0 connection reset** — kiểm chứng bằng client đếm `ECONNRESET`.
6. **So sánh Java vs Node:** cùng workload 2000 req/50 concurrent, so distribution + p95. Khác biệt: bản Java là **raw TCP proxy** (`pipe` 2 chiều, thread pool 32), bản Node là **HTTP proxy** (`http.request`, parse HTTP) → Node tiện hơn cho metric HTTP nhưng thêm overhead parse; Java kiểm soát connection chặt hơn nhưng code dài hơn. Phân phối/EWMA về cơ chế giống nhau.

**Lưu ý code (starter đã có comment):** hai chiều pipe phải chạy **song song** (`Thread toUp` cho chiều up-stream, main thread cho response) — pipe tuần tự sẽ block mãi chờ client đóng (keep-alive) và response không bao giờ về.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 45 | `javac` + `java LoadBalancer rr` chạy, proxy tới 4 backend qua curl (10) · Failover window lý thuyết tính đúng và khớp số đo khi `kill -9` (≤ dự đoán×1.2) (20) · Drain: in-flight xong, 0 reset, giải thích 4 bước (15) |
| **Performance** | 20 | So sánh distribution/p95 Java vs Node trên cùng workload, chỉ ra khác biệt raw TCP vs HTTP proxy (15) · Thread pool/timeout cấu hình hợp lý, không block pipe (5) |
| **Code quality** | 35 | Health check fall/rise + probe timeout đúng (10) · EWMA/in-flight update đúng điểm (end/finally) (10) · Pipe 2 chiều song song, có comment (10) · Admin drain endpoint + mã lỗi 503/502 tường minh (5) |

**Extension (đáp án):** thêm WRR; thêm metric in-flight expose qua endpoint `/stats`; thêm outlier detection (error rate >50% trong 10s → eject 30s); ghi log mỗi lần `Healthy⇄Unhealthy` để alert theo số lần chuyển đổi.

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — Mini LB Node/TypeScript, benchmark 3 thuật toán | Trung cấp, có đo số liệu + fault injection | **45–60 phút** | 10' chạy 4 backend + LB, 15' đo distribution/p95 3 thuật toán, 10' tính failover window + kill -9, 10' SIGTERM draining, 5–15' viết giải thích |
| **Lab 2** — Mini LB Java 17, chứng minh failover window | Trung cấp–cao, zero-dependency, so sánh với Node | **50–70 phút** | 15' build + chạy, 15' 3 thuật toán + health check, 15' đo failover window, 10' drain admin endpoint, 5–15' so sánh Java vs Node |
| **Tổng 2 lab** | — | **1,5–2 giờ** | khớp với "code 40' + lab 45'" mở rộng của Part 1 (làm tuần tự 1–2 buổi) |

Ước lượng cho Part 12 (assessment): **35–45 phút** cho 11 câu (đọc 5' + hiểu biết 10' + tình huống 10' + thiết kế 10' + memo 5–10').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q5)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | Failover window = ? Làm sao rút ngắn? | `fall × (inter + timeout)`. Rút ngắn: giảm inter/fall, tăng tần suất passive detection (error-rate window), hoặc health check chủ động hơn. Quá ngắn → **flapping** (healthy/unhealthy liên tục). |
| **Q2** | Vì sao least-connections kẹt với HTTP keep-alive? | Mỗi client giữ 1 connection mở lâu → số connection ≈ số client, không phản ánh tải. Thay bằng đếm **in-flight requests** (như LB mini PART 10). |
| **Q3** | Khi nào dùng consistent hashing thay vì least-connections? | Khi cần **affinity**: cùng key → cùng backend (session, local cache). LC tối ưu *fairness*; consistent hashing tối ưu *stability of placement* — 2 mục tiêu khác nhau. |
| **Q4** | L4 hay L7 cho web API cần routing theo path? | **L7** — chỉ L7 đọc được HTTP path/host để route `/api/*` vs `/static/*`, và cho health check theo HTTP status. |
| **Q5** | Vì sao GSLB không dùng cho request-level failover? | Failover window GSLB = `probe interval × fail threshold + DNS TTL`. TTL=60s → worst case ~90s trước khi traffic chuyển region — quá chậm cho request-level. GSLB = DR (region down); reverse proxy LB = backend-level failover (ms–giây). |

### Câu hỏi mở Part 2 (đối chiếu nhanh)

- **"Phân phối đều" ≠ "phân phối tốt"?** → RR đều về *số request*, không đều về *work*: 1 request ağır = 100 request nhẹ → node chậm nhận cùng lượng request như node nhanh → p95 bị kéo, node nhanh rảnh.
- **Thế nào là "backend đã chết"?** → Không trả lời / trả lời sai / trả lời *chậm* đều là "chết" theo định nghĩa khác nhau → mỗi định nghĩa cho một health check khác nhau (probe connect-only chỉ bắt "không trả lời"; error-rate bắt "trả lời sai"; latency threshold/outlier bắt "trả lời chậm").
- **Khi backend muốn tắt, ai báo cho LB?** → Backend báo qua `SIGTERM` → `/healthz` trả 503 (hoặc admin API `/drain/<port>`) → LB mark draining. Nếu không ai báo → phải có active health check bắt trong `fall×(inter+timeout)` window, nhưng vẫn có reset/timeout trong window đó → lý do bắt buộc draining 4 bước.

### Câu hỏi mở Part 3 (tự kiểm chứng trước khi chạy lab)

- **Vì sao LC cân bằng hơn RR với 4 backend + slow endpoint ×20?** → **Dự đoán trước lab:** RR gửi ~25% mỗi node → slow endpoint nhận 25% request dù chậm ×20 → p95 ≈ 300ms+. LC: node chậm giữ in-flight cao (request 300ms giữ kết nối lâu) → bị sort xuống cuối → nhận ít nhất request; node nhanh nhận nhiều hơn. **Số liệu kỳ vọng:** distribution LC lệch (9003 thấp nhất, 9001 cao nhất), p95 LC/EWMA < p95 RR.

### Câu hỏi mở Part 11 (đối chiếu nhanh)

- **"LB chọn sai thuật toán — ai phát hiện trước: monitoring, khách hàng, hay postmortem?"** → Câu trả lời mong muốn: **monitoring** — nếu có per-backend error rate, p95 theo route, số health transition, số eject trong failover window (như Staff bullet). Trong thực tế thiếu metric → **khách hàng** (timeout, complaint) phát hiện trước, rồi mới **postmortem**. Mục tiêu: đưa tín hiệu sai-thuật-tương (p95 lệch lớn giữa backend, distribution lệch bất thường) vào alert *trước* khi khách hàng thấy.

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Giải thích RR / least-connections / consistent hashing và chọn đúng cho scenario:** RR = cân bằng số request (backend đồng đều, request nhẹ đều); LC = cân bằng in-flight (thời gian xử lý lệch); consistent hashing = affinity theo key (session/cache — không phải fairness). Scenario: web API request nặng khác nhau → LC; CDN cache hit → consistent hashing; batch job đều nhau → RR.
- ☑ **Tính failover window và chứng minh bằng số đo:** `fall × (inter + timeout)` (vd fall=2, inter=2s, timeout=1s → 6s); sau window đó 0 request gửi tới backend đã chết — đo bằng `ab`/curl đếm lỗi, lỗi tập trung ≤ window × 1.2.
- ☑ **LC cân bằng hơn RR với skew (Lab 1):** distribution + p95 từ lab — LC/EWMA cho p95 thấp nhất với backend 9003=300ms, giải thích bằng in-flight count vs round-robin.
- ☑ **Rolling restart 0 reset + 4 bước draining:** mark draining → finish in-flight → close keep-alive (`Connection: close`/GOAWAY) → exit (force sau drain timeout); đo `ECONNRESET = 0` khi `kill -TERM`.
- ☑ **L4 vs L7 cho 2 tình huống:** web API (path routing, TLS termination, health HTTP) → **L7**; proxy MySQL/Redis, throughput tối đa → **L4**.
- ☑ **≥4 failure mode PART 8 kèm mitigation:** (1) single LB bottleneck → multi-AZ, offload TLS, L4 khi cần; (2) traffic dồn 1 node → bỏ sticky, dùng in-flight count; (3) cascading failure → retry budget, outlier detection, bulkhead; (4) health check quá dễ → probe endpoint thật (readiness); (5) thundering herd khi node back → weight ramp-up; (6) draining không đủ → SIGTERM → healthz 503 → chờ in-flight; (7) sai client IP → proxy protocol/X-Forwarded-For; (8) split-brain health → active-active + quorum + shared state.

---

*Answer key tạo cho Lesson 25 — không sửa file HTML gốc.*
