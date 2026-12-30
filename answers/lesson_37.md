# Answer Key — Bài 37: Connection Pooling và Resource Management

> File đáp án cho giảng viên / self-review. KHÔNG sửa HTML.
> Tổng thời gian ước tính toàn bài: 90–120 phút (đọc 40' + lab 50' + assessment 30').

---

## 1. Đáp án PART 12 — Đánh giá kiến thức (11 câu)

### 1.1. Năm câu hiểu biết (1–5)

**Câu 1. Tại sao mở kết nối mới mỗi request làm chậm hệ thống? Tối ưu pool đạt được gì — nêu ít nhất 3 thành phần chi phí của một kết nối mới.**

Một kết nối DB mới = **TCP handshake + (TLS) + authentication + backend process/session state**, chi phí 10–50ms:

| Thành phần | Chi phí | Ghi chú |
|---|---|---|
| **1. TCP handshake** | ~1–10ms | SYN → SYN-ACK → ACK, qua mạng có RTT |
| **2. TLS handshake** | ~1–5ms+ | Khi dùng SSL (RDS bắt buộc), thêm 1–2 round-trip |
| **3. Authentication** | ~5–50ms | Password/SCRAM + session init (Postgres backend slot) |
| **4. Object/OS handle** | giới hạn | Socket buffer, file descriptor, memory backend process |

**Pool đạt được gì**:
- **Amortize chi phí setup**: tạo 1 lần 10–50ms → tái sử dụng ~0.1ms/lần (benchmark bài: 0.43 → 0.10 ms/query, nhanh 4.3×).
- **Giữ warm cache**: prepared statement, session GUC, connection state không phải dựng lại.
- **Single choke point**: một điểm duy nhất để monitor (active/idle/waiting), tune, và chặn leak.

---

**Câu 2. Little's Law: 200 TPS, thời gian giữ connection trung bình 25ms → cần tối thiểu bao nhiêu connection? Các thành phần W gồm những gì?**

- Công thức: `L = λ × W`
- `L = 200 × 0.025s = **5 connection**` (tối thiểu, không safety factor).
- Production nên nhân safety 1.5–2× → 8–10 connection.

**Thành phần W (thời gian GIỮ connection, không chỉ thời gian query)**:
1. **Query execution time** (SELECT/INSERT chạy bao lâu)
2. **Transaction time** (nếu giữ connection suốt BEGIN → COMMIT)
3. **Application processing time** — nếu giữ connection trong lúc app xử lý business logic (gọi API ngoài, tính toán) → W phình to, đây là lỗi kinh điển.

---

**Câu 3. Phân biệt `idleTimeout`, `maxLifetime`, `connectionTimeout` — mỗi tham số bảo vệ khỏi vấn đề gì?**

| Tham số | Ý nghĩa | Bảo vệ khỏi | Mặc định |
|---|---|---|---|
| **`connectionTimeout`** | Thời gian caller **chờ** khi pool cạn, hết hạn → ném `SQLTransientConnectionException` | Thread/async task **treo vô hạn** chờ connection → thread pool đầy, request pile-up | 30000ms |
| **`idleTimeout`** | Connection **đứng yên** quá X ms bị đóng | Lãng phí tài nguyên khi traffic giảm (giữ connection không dùng); chỉ áp dụng khi pool > `minimumIdle` | 600000ms (10 phút) |
| **`maxLifetime`** | Tuổi tối đa của connection **kể cả đang dùng** | **Stale connection**: LB idle timeout đóng ngầm, DNS đổi IP sau failover, DB kill session → query đầu fail. Quy tắc: `maxLifetime` ≤ 30 phút và < LB/DB idle timeout | 1800000ms (30 phút) |

**Câu 4. Vì sao `maximumPoolSize` càng to càng KHÔNG phải giải pháp khi pool exhausted? 3 nguyên nhân khác cần xử lý trước.**

Tăng pool chỉ là **triệu chứng-điều-trị**; nó có thể làm hỏng thêm (oversubscription). 3 nguyên nhân phải xử lý trước:

1. **Connection leak** — code không close/release (early return, exception path). Leak = lỗi code; pool to hơn chỉ *trì hoãn* lúc cạn (benchmark: leak 10% → cạn sau ~56 query dù pool = 10).
2. **W quá lớn** — query chậm / transaction dài giữ connection. `L = λ × W`: W giảm 2× = L giảm 2×, rẻ hơn nhiều việc tăng L.
3. **Tổng fleet vượt DB `max_connections`** — 50 pod × pool 50 = 2500 > DB 500. Tăng pool/pod khiến `too many clients` xảy ra sớm hơn → crash lan.

**Cách đúng**: đọc metrics (waitingCount, active/idle, wait time) → chẩn đoán leak vs undersize vs slow query → giảm W / sửa leak / fail-fast + shed load / PgBouncer — không tăng pool mù quáng.

---

**Câu 5. Mô tả vòng đời connection từ IDLE → BORROWED và trở lại; validation xảy ra lúc nào và tại sao?**

```
CREATING → IDLE → BORROWED → VALIDATING → IDLE (sống) / EVICTING → CLOSED (chết)
              ↓
         EVICTING (maxLifetime hết) → CLOSED
```

1. **IDLE**: connection sẵn sàng trong pool (tạo bởi HouseKeeper khi `idle < minimumIdle`, refill mỗi 30s).
2. **BORROWED**: caller lấy qua `getConnection()` → dùng.
3. **Trở lại**: `close()` bị `ProxyConnection` intercept → **trả về pool** chứ không đóng thật → VALIDATING → IDLE.

**Validation xảy ra**:
- **Test-on-borrow** (trước khi trả caller): `isValid()`/JDBC4 hoặc `connectionTestQuery` (SELECT 1) — **chắc chắn connection sống**, nhưng cộng latency mỗi borrow.
- **Test-on-idle** (khi connection đứng yên): rẻ hơn, nhưng *có thể* trả connection chết cho caller kế tiếp.
- **Khi trả về / theo định kỳ**: validate trước khi đưa lại vào IDLE.

**Tại sao cần**: connection có thể chết bất cứ lúc nào (maxLifetime hết, LB idle timeout, DB restart, network flap) — pool không được hand out connection chết.

---

### 1.2. Ba câu phân tích tình huống (6–8)

**Câu 6. p99 checkout tăng, log `Connection is not available`, CPU app 30%, DB CPU 25%. 4 nguyên nhân + metric kiểm chứng.**

| # | Nguyên nhân | Metric/log kiểm chứng |
|---|---|---|
| **1. Connection leak** (code không close) | `active` tăng **tuyến tính** tới max rồi đứng yên; `waitingCount > 0` kéo dài; `open_connections` không bao giờ giảm; log leak stacktrace (`leakDetectionThreshold`) trỏ đúng dòng return sớm |
| **2. Pool quá nhỏ so với peak TPS** (Little's Law sai / chưa tính burst) | `waitingCount > 0` **chỉ giờ cao điểm**; `active == max` nhưng không có leak stacktrace; wait time histogram phình; CPU app/DB thấp = không phải compute-bound |
| **3. Query chậm / transaction dài giữ connection** (W lớn) | `pg_stat_activity` thấy `state = 'idle in transaction'` hoặc query chạy lâu; p99 query duration tăng; pool `active` cao `idle` thấp; DB CPU thấp nhưng `idle_in_transaction` nhiều |
| **4. Retry storm / thundering herd** (client retry không backoff sau timeout) | Tốc độ request tăng vọt **không tương ứng** business traffic; spike `connection creation`; log `Connection is not available` đồng loạt nhiều instance; error rate tăng theo cấp số nhân |

**Chuẩn bị thêm**: CPU thấp + timeout = nghẽn ở **tài nguyên có hạn** (pool), không phải compute — đúng triết lý bài 36 (đo) → bài 37 (sửa).

---

**Câu 7. Tăng `maximumPoolSize` 10 → 100: throughput không đổi, DB latency gấp đôi. Giải thích cơ chế + phương án thay thế.**

**Cơ chế (oversubscription)**:
1. Demand thực tế không tăng → thêm connection **không tạo thêm throughput** (throughput bị bottleneck khác: CPU DB, lock, hoặc chính W).
2. 100 connection × cùng query = **context switch** nhiều hơn, **lock contention** (row/table lock) tăng.
3. **Buffer/cache hit ratio giảm** — working set chia nhỏ cho 100 session → IO tăng → mỗi query chậm hơn → **DB latency ×2**.
4. Little's Law nhìn nhận: nếu W tăng 2× mà λ giữ nguyên thì L lý tưởng cũng chỉ ~2× — L = 100 đã vượt quá nhu cầu → queue nội bộ DB dài → latency tăng mà throughput không đổi.

**Phương án thay thế (theo thứ tự)**:
1. **Đo lại** (bài 36): wait time, active/idle, query p99 — xác định bottleneck thật.
2. **Giảm W**: index, query optimization, tách transaction dài.
3. **Giảm λ không cần thiết**: cache (Redis) cho read, dedupe.
4. **Read replica + tách read/write pool** (90/10 read-heavy).
5. **PgBouncer/RDS Proxy** nếu vẫn cần nhiều client connection.
6. Chỉ tăng pool khi metrics chứng minh `waitingCount > 0` do demand thật, và tổng fleet vẫn ≤ DB `max_connections`.

---

**Câu 8. Node.js 10 req/giây nhưng `pool.waitingCount > 0` thường xuyên với `max=5`. Phân tích.**

Tính đơn giản: 10 req/s × W > 500ms → L > 5 → cạn. Với 10 req/s mà pool 5 vẫn chờ thì **W bị phình bất thường**:

1. **Giữ connection qua transaction dài**: mở `BEGIN` → gọi API thanh toán/HTTP bên ngoài (await hàng trăm ms–giây) → `COMMIT` → release. Connection bị giữ suốt await → 5 connection chiếm hết chỉ với ~5 request đồng thời, dù QPS thấp. Kiểm chứng: `pg_stat_activity` thấy `idle in transaction` với `state_change` cũ, query text còn treo ở giữa transaction.
2. **`await` đặt sai chỗ / release không chạy**:
   - `pool.connect()` rồi `return` sớm trước `release()` (leak tích lũy — sau vài giờ cả 5 bị leak → `waitingCount > 0` vĩnh viễn kể cả traffic thấp).
   - `finally { client.release() }` bọc nhầm scope (release chạy trước khi query xong, hoặc không bao giờ chạy do fire-and-forget promise).
   - `await` nằm ngoài phạm vi giữ client: acquire → làm việc khác chậm → nhiều handler cùng kẹt.
3. **Không có timeout/acquireTimeout** → request cũ kẹt giữ connection, request mới chờ vô hạn.

**Fix**: (a) `withClient` helper (try/finally luôn release), (b) chỉ giữ connection quanh DB call — chuyển external call ra ngoài transaction, (c) transaction timeout + `idle_in_transaction_session_timeout`, (d) alert `waitingCount > 0` trong 30s, (e) bật leak detection.

---

### 1.3. Hai câu thiết kế hệ thống (9–10)

**Câu 9. Capacity & pool config cho booking: 5 service, 40 pod/service, PG 500 connections, p99 query 40ms, peak 800 TPS.**

**Tính số (Little's Law, dùng p99 vì booking có SLA)**:

```
L = peak_TPS × p99_latency × safety_factor
  = 800 × 0.040s × 2.0 = 64 connection (tổng toàn fleet)

Tổng pod = 5 × 40 = 200 pod
Per pod  = ceil(64 / 200) = 1 connection/pod  → tổng 200 ≤ 500 ✓
(An toàn hơn cho burst: 2/pod → tổng 400 ≤ 500, chừa 100 cho admin/migration)

Giới hạn trên (công thức bài):
max_pool_size = min(DB_max/pods, OS_fd/pods, ...) = min(500/200, 65536/200, ...) = min(2, 327, 1000) = 2
→ 2 connection/pod là TRẦN cho fleet này.
```

**Sơ đồ**:

```
[Client] → [API Gateway (rate limit, circuit breaker)]
                ↓
   ┌────────────┼────────────┬────────────┬────────────┐
[svc-booking] [svc-payment] [svc-search] [svc-notify] [svc-user]   ← mỗi service:
   pool=1–2/pod Hikari, leakDetection=5000ms, connectionTimeout=5s        ×40 pod
   └────────────┴────────────┴────────────┴────────────┘
                ↓ (tổng ≤ 400 client conn)
        [PgBouncer HA pair — transaction pooling]  ← nhân 400 → ~100–200 DB conn
                ↓
   [PG Primary (write, max_connections=500)] ←→ [Read Replica (read pool riêng)]
                +
   [Redis (cache slot availability)] để giảm λ vào DB
```

**Chọn tầng proxy**: Dù 200–400 ≤ 500, **vẫn nên có PgBouncer** vì: pod churn (deploy/autoscale tạo burst connection), chừa quota an toàn, và cho phép service tăng pool tạm thời khi incident mà không đụng trần DB. Transaction pooling: mất prepared statement named/session state → OK nếu app không dùng temp table/named prepared statement.

**Điểm failure & mitigation**:

| Điểm failure | Dấu hiệu | Mitigation |
|---|---|---|
| Pool exhaustion giờ cao điểm | `waitingCount > 0`, `Connection is not available` | Đúng Little's Law + safety; alert sớm |
| Leak tích lũy | `active` tăng tuyến tính | leakDetection + try-with-resources + regression test |
| Long transaction giữ connection (booking giữ slot) | `idle in transaction` | Transaction timeout ngắn, `idle_in_transaction_session_timeout`, chia nhỏ |
| PgBouncer SPOF | Mọi query fail cùng lúc | Deploy HA pair + health-check |
| Thundering herd sau failover | Spike `too many clients` | Full-jitter backoff, connection rate limit, staggered warm-up |
| Tổng 5 service vượt quota | DB `too many clients` | CI check quota = DB_max/pod; shared quota registry |

---

**Câu 10. Chiến lược resource cho platform 50 microservice dùng chung 3 DB + Redis + ES.**

**1. Cơ chế chia sẻ quota**:
- **Golden config từ platform team**: template HikariCP/pg Pool với `maximumPoolSize` **tính tự động từ traffic profile** (Datadog metrics → Little's Law), không phải số đẹp.
- **Quota per DB**: tổng quota ≤ **80% `max_connections`** (chừa 20% cho admin, migration, incident). Ví dụ DB=500 → quota fleet = 400, chia theo TPS contribution của từng service.
- **CI guardrail**: PR fail nếu `maximumPoolSize` > quota/pod; fail nếu thiếu `leakDetectionThreshold`.
- **Phân bổ theo tier**: service critical (payment) được reserve; best-effort (notify) nhận quota còn lại.

**2. Phát hiện team nào "ngâm" connection**:
- Dashboard xếp hạng theo **connection-seconds** (active × thời gian) theo service/team.
- Alerts: `waitingCount > 0` trong 30s; `active == max` kéo dài 5 phút; `open_connections` không giảm 1 giờ (nghi leak).
- Bắt buộc bật `leakDetectionThreshold=5000ms` → stacktrace trỏ code team đó.
- Rà soát hàng quý: team có throughput thấp nhưng active cao = đang ngâm.
- Log acquire/release correlation ID để truy vết request giữ connection lâu.

**3. Plan khi cần scale** (theo thứ tự, giống bài 26):
1. **Tối ưu W** (index, query, cache Redis cho read hot).
2. **Read replica + tách read/write pool**.
3. **PgBouncer/RDS Proxy** multiplex (thêm tầng, không đụng app).
4. **Vertical scale DB** vs **proxy** — so cost ($50 PgBouncer vs $500 RDS).
5. **Partition/shard** khi vượt 1 node (liên hệ bài 26).
6. Tách service/DB ownership để quota rõ ràng hơn (gom service giảm tổng connection: 5 svc × 10 pods × 10 conn = 500 → 2 svc = 200).

**Quyết định tổ chức**: chuẩn hóa tập trung (golden config + CI) thay vì 50 team tự set — như ví dụ Principal trong PART 11: quota ≤ 20, leak detection bắt buộc, auto-calc từ traffic, review hàng quý.

---

### 1.4. Một câu tổng hợp (11)

**Câu 11. Postmortem: "Pool exhaustion làm sập thanh toán 45 phút" (tình huống mở đầu bài — Black Friday).**

**1. Timeline**

| Thời điểm | Sự kiện |
|---|---|
| 00:00 | Black Friday — traffic checkout spike bắt đầu (400 pod, mỗi pod config 50 kết nối idle) |
| 00:03 | p99 checkout 120ms → tăng nhanh; DB `max_connections=100` chạm trần |
| 00:05 | Log tràn: `FATAL: sorry, too many clients already`, `Connection is not available, request timed out after 30000ms`; service trả 503 hàng loạt |
| 00:08 | On-call paged; CPU app 30%, CPU DB 25% (nghẽn không phải compute) |
| 00:15 | Điều tra: DB connection đầy, chờ `pg_stat_activity` xác nhận idle connection không bao giờ trả về (leak + pool to) |
| 00:30 | Mitigation: scale down pod về 100 + restart với `maximumPoolSize=5` + bật leak detection; chặn retry client ở gateway |
| 00:45 | p99 về 120ms, 503 ngừng — **hết sự cố, tổng 45 phút** |
| +7 ngày | Postmortem, action items |

**2. Root cause**: `maximumPoolSize=50` × 400 pod = tối đa 20.000 kết nối nhắm vào DB `max_connections=100`, cộng thêm **connection leak** (handler early-return không close) khiến kết nối idle không bao giờ trả về → pool exhaustion + DB từ chối kết nối → 503 toàn hệ thống.

**3. Contributing factors**:
- Không tính pool size bằng Little's Law (50 là "số đẹp" mặc định, không chia quota theo số pod).
- Connection leak (không try-with-resources trên mọi path).
- Không có giới hạn concurrency/shed load ở gateway.
- Client retry không backoff → thundering herd khuếch đại.
- Load test không mô phỏng Black Friday (10× traffic); không alert `waitingCount`/total connections.
- Thiếu guardrail CI/quota chia sẻ giữa các pod.

**4. 5 Whys**:

1. **Vì sao thanh toán sập?** → Service trả 503, request timeout chờ connection 30s.
2. **Vì sao timeout/connection bị từ chối?** → Pool mỗi pod cạn + DB `max_connections=100` đầy.
3. **Vì sao DB đầy dù CPU chỉ 25%?** → 400 pod × 50 connection (idle không trả về do leak) ≫ 100; connection là tài nguyên **chia sẻ**, không phải nội bộ.
4. **Vì sao config sai mà không ai bắt?** → Không tính bằng Little's Law, không quota chung cho fleet, không alert trên `waitingCount`/`open_connections`, load test thiếu scenario burst.
5. **Vì sao không có guardrail?** → Mỗi team tự set pool; platform chưa ban hành golden config + CI check + leak detection bắt buộc → rủi ro nhỏ tích lũy thành sự cố lớn.

**5. Action items**:

| Loại | Hành động | Owner |
|---|---|---|
| **Detect** | Alert `waitingCount > 0` trong 30s; alert tổng DB connections > 80% max; dashboard pool metrics (active/idle/waiting/wait time) | Observability |
| **Detect** | Bắt buộc `leakDetectionThreshold=5000ms` + alert stacktrace leak | Platform |
| **Prevent** | Tính lại mọi `maximumPoolSize` bằng Little's Law + safety; quota ≤ `DB_max / num_pods` | Team + Platform |
| **Prevent** | Golden config + CI check `maximumPoolSize` ≤ quota; code review bắt try-with-resources/`withClient` | Platform |
| **Prevent** | Load test ở 10× traffic (Black Friday profile) trước ngày sale | QA |
| **Mitigate** | Circuit breaker + shed load (fail fast 503 thay vì chờ 30s); gateway rate limit | Team |
| **Mitigate** | PgBouncer cho fleet > 100 pod; runbook: scale down → giảm pool → bật leak detection | SRE |
| **Mitigate** | Retry phải có budget + exponential backoff + full jitter (AWS Builders' Library) | Team |

---

## 2. Đáp án chi tiết PART 10 — Labs + Rubric

### 2.1. Lab 1 — "Tính & chứng minh pool size bằng Little's Law" (Java 17, nhập môn)

**Thời gian ước tính**: 20–30 phút

**Đáp án mẫu**:

```java
public class PoolSizer {

    public static void main(String[] args) {
        // Bộ số 1: nhỏ/vừa (mặc định của bài)
        compute(300, 15, 60, 30, 200);
        System.out.println();
        // Bộ số 2: burst Black Friday
        compute(2000, 60, 150, 30, 200);
    }

    public static void compute(int tps, double avgMs, double p99Ms, int pods, int dbMax) {
        System.out.println("=== Pool Size Calculator ===");
        System.out.printf("  TPS: %d%n", tps);
        System.out.printf("  Avg latency: %.2f ms%n", avgMs);
        System.out.printf("  P99 latency: %.2f ms%n", p99Ms);
        System.out.printf("  Pods: %d%n", pods);
        System.out.printf("  DB max_connections: %d%n", dbMax);
        System.out.println();

        // Little's Law: L = λ × W
        double safetyAvg = 1.5, safetyP99 = 2.0;

        int totalAvg = (int) Math.ceil(tps * (avgMs / 1000.0) * safetyAvg);
        int perPodAvg = Math.max(1, (int) Math.ceil((double) totalAvg / pods));
        int fleetAvg = perPodAvg * pods;

        int totalP99 = (int) Math.ceil(tps * (p99Ms / 1000.0) * safetyP99);
        int perPodP99 = Math.max(1, (int) Math.ceil((double) totalP99 / pods));
        int fleetP99 = perPodP99 * pods;

        System.out.println("Recommendations:");
        System.out.println("  Based on avg latency (safety 1.5×):");
        System.out.printf("    Total connections needed: %d%n", totalAvg);
        System.out.printf("    Per pod: %d%n", perPodAvg);
        System.out.printf("    Total with %d pods: %d%n", pods, fleetAvg);
        System.out.printf("    Status: %s (%d ≤ %d)%n",
            fleetAvg <= dbMax ? "OK" : "EXCEEDS dbMax", fleetAvg, dbMax);
        System.out.println();
        System.out.println("  Based on p99 latency (safety 2.0×):");
        System.out.printf("    Total connections needed: %d%n", totalP99);
        System.out.printf("    Per pod: %d%n", perPodP99);
        System.out.printf("    Total with %d pods: %d%n", pods, fleetP99);
        System.out.printf("    Status: %s (%d ≤ %d)%n",
            fleetP99 <= dbMax ? "OK" : "EXCEEDS dbMax", fleetP99, dbMax);
        System.out.println();

        // Giữ cảnh p99 (SLA) + trần DB
        int finalPerPod = perPodP99;
        int ceilingPerPod = Math.max(1, dbMax / pods); // max_pool_size = DB_max/pods
        if (finalPerPod > ceilingPerPod) {
            System.out.printf("  WARNING: vượt trần DB quota (%d/pod). Cần PgBouncer hoặc shed load.%n",
                ceilingPerPod);
            System.out.printf("  Final recommendation: %d connection/pod (bounded) + proxy layer%n",
                ceilingPerPod);
        } else {
            System.out.printf("  Final recommendation: %d connections per pod%n", finalPerPod);
        }
    }
}
```

**Kết quả khớp expected output (bộ số mặc định)**:

```
Based on avg latency (safety 1.5×):   300 × 0.015 × 1.5 = 6.75 → ceil 7; per pod ceil(7/30)=1; fleet 30 ≤ 200 OK
Based on p99 latency (safety 2.0×):   300 × 0.060 × 2.0 = 36;    per pod ceil(36/30)=2; fleet 60 ≤ 200 OK
Final recommendation: 2 connections per pod
```

**Bộ số burst (test case 2)**: `2000 × 0.06 × 2 = 240 > 200` → Status EXCEEDS → phải dùng **PgBouncer (multiplex)** hoặc **shed load / giảm W** — không được tăng pool vượt quota.

**Trả lời câu hỏi "Nếu vượt dbMax thì giảm ở đâu?"** (theo thứ tự ưu tiên):
1. **Giảm W** — query optimization (bài 36): index, cắt transaction dài → L giảm tuyến tính.
2. **Giảm λ** — cache Redis cho read, rate limit ở gateway.
3. **PgBouncer/RDS Proxy** — multiplex nhiều client vào ít DB connection (mất prepared statement named, session state).
4. **Không bao giờ** vượt `DB_max / num_pods` cho fleet — vượt = `too many clients` crash lan.

**Rubric Lab 1**:

| Tiêu chí | Đạt (1 điểm) | Không đạt |
|---|---|---|
| **Functional** | Tính đúng Little's Law cho cả avg (7 → 1/pod → 30) và p99 (36 → 2/pod → 60); status `OK/EXCEEDS` đúng với dbMax=200; test case burst 240 > 200 được detect và đề xuất proxy/shed | Sai công thức (quên safety factor, không convert ms→s, sai ceil), không check vượt dbMax |
| **Performance** | Mã chạy với mọi bộ input (small/medium/black-friday) không hardcode; cùng input → cùng output; trần `DB_max/pods` được áp làm bound | Hardcode 7/36/60; crash với input lớn; không tính trần quota |
| **Code quality** | Tách `compute()` tính + in; tên biến theo thuật ngữ (λ, W, safety); safety factor (1.5×/2.0×) giải thích được; output dễ đọc | Code một cục, magic number không giải thích, không có safety factor |

**Pass ≥ 2/3 tiêu chí** (Functional là bắt buộc).

---

### 2.2. Lab 2 — "Chẩn đoán và sửa connection leak trong service thanh toán" (Java 17 + HikariCP, gần production)

**Thời gian ước tính**: 30–45 phút

**Đáp án mẫu**:

```java
public class PaymentService {
    private final HikariDataSource dataSource;
    private final double limit = 10000;

    public PaymentService() {
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl("jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1");
        config.setUsername("sa");
        config.setPassword("");
        config.setMaximumPoolSize(10);
        config.setMinimumIdle(2);
        config.setConnectionTimeout(5000);
        config.setLeakDetectionThreshold(5000); // task 1: bật leak detection
        dataSource = new HikariDataSource(config);
        // TODO task 1: tạo bảng payments nếu chưa có
    }

    // Task 3: FIX — try-with-resources bọc toàn bộ path
    public String processPayment(double amount) {
        try (Connection conn = dataSource.getConnection()) {
            if (amount > limit) {
                return "REJECTED"; // giờ KHÔNG leak: conn tự close → trả pool
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "INSERT INTO payments (amount, status) VALUES (?, ?)")) {
                ps.setDouble(1, amount);
                ps.setString(2, "SUCCESS");
                ps.executeUpdate();
            }
            return "SUCCESS";
        } catch (SQLException e) {
            return "ERROR: " + e.getMessage(); // exception path cũng trả pool
        }
    }

    public void printPoolStats() {
        System.out.printf("Pool - Total: %d, Active: %d, Idle: %d, Waiting: %d%n",
            dataSource.getHikariPoolMXBean().getTotalConnections(),
            dataSource.getHikariPoolMXBean().getActiveConnections(),
            dataSource.getHikariPoolMXBean().getIdleConnections(),
            dataSource.getHikariPoolMXBean().getThreadsAwaitingConnection());
    }

    public void close() { dataSource.close(); }
}
```

**Load test + regression test (task 4)**:

```java
public class PaymentServiceTest {
    @Test
    void noLeakUnder5000Requests() throws Exception {
        PaymentService svc = new PaymentService();
        int success = 0, rejected = 0, errors = 0;
        for (int i = 0; i < 5000; i++) {
            double amount = (i % 20 == 0) ? 20000 : 500; // 5% vượt limit
            switch (svc.processPayment(amount)) {
                case "SUCCESS" -> success++;
                case "REJECTED" -> rejected++;
                default -> errors++;
            }
            // Task 4: active KHÔNG tăng tuyến tính
            int active = svc.getPoolStats().active();
            assertTrue(active <= 10, "active vượt maximumPoolSize tại i=" + i);
        }
        assertEquals(4750, success);
        assertEquals(250, rejected);
        // Tổng kết nối luôn ≤ maximumPoolSize (không leak tích lũy)
        assertTrue(svc.getPoolStats().total() <= 10);
        svc.close();
    }

    @Test
    void recoversFromDbSlowness() throws Exception {
        // Task 4: simulated DB slowness (sleep 50ms) → pool vẫn recover
        // (inject via wrapper hoặc H2 trigger); sau 1000 request:
        // active trở về 0–2 sau khi xong, không timeout
    }
}
```

**Chẩn đoán (task 2)** — trước fix:
- Log HikariCP: `Connection leak detection triggered for conn...` + stacktrace trỏ đúng dòng `return "REJECTED"` / `catch` không close.
- Metrics mỗi giây: `Active` tăng dần 1→10, `Idle` về 0, `Waiting` > 0; bắt đầu timeout sau ~500 request (10% reject/exception leak → pool cạn).
- `pg_stat`/MXBean: `total=10, active=10, idle=0` kéo dài.

**Alert rule (task 5)** — mô tả:
```
IF threadsAwaitingConnection > 0 kéo dài 30s
  OR (activeConnections == maximumPoolSize kéo dài 60s AND throughput < expected)
THEN alert "pool-exhaustion-imminent" (severity: page)
SIGNALS: waiting_count, active_ratio = active/max, leak_detection_events_total
```

**Rubric Lab 2**:

| Tiêu chí | Đạt (1 điểm) | Không đạt |
|---|---|---|
| **Functional** | (a) Tái hiện được fail trước fix: timeout sau ~500 request với log leak stacktrace trỏ đúng early return; (b) sau try-with-resources: 5000 request pass cả 3 path (SUCCESS/REJECTED/ERROR), `total/active ≤ 10` ổn định; (c) regression test assert active không tăng tuyến tính; (d) có alert rule waitingCount > 0 trong 30s | Không tái hiện được leak; fix vẫn leak path REJECTED/ERROR; không có test; không có alert rule |
| **Performance** | p99 không xấu đi sau fix (so sánh trước/sau); pool recover sau simulated DB slowness 50ms; không có request nào timeout ở 5000 request sau fix | Có timeout sau fix; p99 tăng do validation thừa; pool không recover |
| **Code quality** | Try-with-resources cho cả success/reject/exception (mọi path close); không close thủ công dính bug; `leakDetectionThreshold=5000` bật; metrics logger tái sử dụng được; test CI-runnable, không sleep tùy tiện | Vẫn close thủ công ở một nhánh; fix bằng "thêm close vào từng return" (dễ quên nhánh sau); không log metrics |

**Pass**: Functional bắt buộc (cả 4 ý a–d) + 1 trong 2 tiêu chí còn lại.

---

### 2.3. Lab 3 — "Đối phó DB failover & thundering herd" (Java 17, gần production)

**Thời gian ước tính**: 40–60 phút

**Đáp án mẫu** (full jitter — AWS Builders' Library):

```java
public class ResilientPool {
    private final HikariDataSource dataSource;
    private final Random random = new Random();

    public ResilientPool() {
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl("jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1");
        config.setMaximumPoolSize(10);
        config.setMinimumIdle(2);
        config.setConnectionTimeout(5000);
        config.setMaxLifetime(1800000);              // 30' < simulated LB idle timeout
        config.setInitializationFailTimeout(10000);  // task: > 0
        config.setLeakDetectionThreshold(5000);
        dataSource = new HikariDataSource(config);
    }

    public Connection getConnectionWithRetry(int maxRetries) throws SQLException {
        int retryCount = 0;
        long sleepMs = 100;
        long cap = 10000;

        while (true) {
            try {
                return dataSource.getConnection();
            } catch (SQLException e) {
                retryCount++;
                if (retryCount >= maxRetries) {
                    throw e;
                }
                // FULL JITTER: sleep = random_between(0, min(cap, sleep * 2))
                long maxSleep = Math.min(cap, sleepMs * 2);
                long sleep = (long) (random.nextDouble() * maxSleep);
                System.out.printf("[retry %d/%d] backoff %dms (cap %dms)%n",
                    retryCount, maxRetries, sleep, maxSleep);
                try {
                    Thread.sleep(sleep);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new SQLException("Interrupted", ie);
                }
                sleepMs = maxSleep; // nhân đôi cho lần sau
            }
        }
    }
}
```

**Chaos script (task 1)** — mô phỏng DB reject 20% kết nối đầu trong 10s:
```java
// 20 instance cùng reconnect; mỗi lần kết nối mới trong 10s đầu
// có xác suất 20% bị ném SQLException("Sorry, too many clients already")
boolean shouldReject = System.currentTimeMillis() - startTime < 10_000
        && random.nextDouble() < 0.20;
if (shouldReject) throw new SQLException("FATAL: sorry, too many clients already");
```

**Warm-up stagger (task requirements)**: HouseKeeper tạo `minimumIdle` dần — mỗi lần thêm 1 connection, cách nhau `random(0, 3000ms)` thay vì tạo 2 cái cùng lúc.

**So sánh đo (task 2)**:

| Kịch bản | time_to_healthy | Ghi chú |
|---|---|---|
| Retry ngay lập tức (không jitter) | **~45s+** | 20 instance đồng bộ retry → bị reject liên tục (thundering herd) |
| Full jitter + exponential backoff | **~12s** (< 15s target) | Retry trải đều theo thời gian, không request fail vĩnh viễn |

**Health-check & circuit (task 3)**: probe `SELECT 1` mỗi 5s; nếu fail 3 lần liên tiếp → OPEN (fail fast, trả `CircuitOpenException` thay vì xếp hàng), half-open thử lại sau 10s.

**Runbook 5 dòng khi DB failover (task 4)**:
```
1. Dừng autoscale; xác nhận DB primary mới (endpoint/DNS đã đổi chưa).
2. Bật circuit breaker toàn service — fail fast thay vì dồn queue vào pool.
3. Restart pod với initializationFailTimeout > 0 + staggered warm-up (tránh herd).
4. Theo dõi pg_stat_activity + pool metrics: active/idle/waiting về ổn định.
5. Mở traffic dần (canary 10% → 100%); nếu waitingCount > 0 → xem lại quota pool.
```

**Rubric Lab 3**:

| Tiêu chí | Đạt (1 điểm) | Không đạt |
|---|---|---|
| **Functional** | (a) Full jitter đúng công thức `random(0, min(cap, sleep×2))` (KHÔNG phải ±10%); (b) `initializationFailTimeout > 0`; (c) warm-up `minimumIdle` có stagger; (d) `maxLifetime=1800000` < simulated LB timeout; (e) chaos script reject 20% kết nối đầu trong 10s chạy được | Jitter sai (fixed delay hoặc jitter hẹp); bỏ 1 trong b–e; script không mô phỏng được reject |
| **Performance** | `time_to_healthy < 15s` khi CÓ jitter (mục tiêu ~12s, đối lập ~45s không jitter); không crash instance nào; không có request fail vĩnh viễn; log retry rõ ràng | Phục hồi ≥ 15s; crash/restart lặp; request treo vô hạn |
| **Code quality** | Có `maxRetries` budget (không retry vô hạn); giữ `interrupt()` handling; log retry count/backoff; runbook 5 dòng; circuit breaker + health-check đi kèm | Retry không budget; nuốt InterruptedException; không log; thiếu runbook |

**Pass**: Performance + Functional là bắt buộc (đúng full jitter và đạt < 15s).

**Extension (PgBouncer)**: Sơ đồ thêm tầng PgBouncer HA trước PG → sau failover, app reconnect vào PgBouncer (endpoint cố định) thay vì DB trực tiếp → không đụng DNS/stale; trade-off: mất prepared statement named, session state → phải chắc app không dùng temp table/named prepared statement trong transaction dài.

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Thời gian ước tính | Độ khó | Ghi chú |
|---|---|---|---|
| **Lab 1** (Little's Law — `PoolSizer.java`) | **20–30 phút** | Thấp (nhập môn) | Có starter code + expected output; chủ yếu điền công thức |
| **Lab 2** (Leak — `PaymentService.java`) | **30–45 phút** | Trung bình–cao | Gần production: tái hiện fail → chẩn đoán → fix → regression test → alert |
| **Lab 3** (Failover — `ResilientPool.java`) | **40–60 phút** | Cao | Gần production: jitter, chaos script, circuit, runbook |
| **Tổng 3 labs** | **90–135 phút** | — | Khớp band 90–120' của bài nếu làm chọn lọc |

**Khuyến nghị**:
- Thời gian chuẩn (50' lab theo PART 1): **Lab 1 + Lab 2** (50–75 phút) — bắt buộc Senior phải qua.
- Lab 3 tùy chọn / bài tập về nhà (40–60 phút), hoặc làm nhóm 2 người 30 phút.
- Assessment PART 12: 30 phút (thảo luận nhóm câu 11 thêm 15 phút nếu có tiết).

---

## 4. Đáp án nhanh câu tự kiểm trong bài

### 4.1. Câu Socratic mở đầu — PART 2 (1 câu)

**"Vì sao 10 pod × 50 connection lại phá DB trong khi chỉ có 200 request/giây? Kết nối là tài nguyên nội bộ hay chia sẻ?"**

→ Kết nối là tài nguyên **chia sẻ** (DB `max_connections`, backend process, file descriptor đều có giới hạn chung). 10 × 50 = 500 kết nối *mặc định được mở sẵn* dù chỉ 200 req/s cần ~10 connection theo Little's Law (200 × 0.05s). Pool giữ kết nối **idle** suốt — mỗi pod "giữ chỗ" 50 kết nối không dùng. DB chết vì **số connection đồng thời mở ra**, không phải vì số request/giây. Bài học: quota phải tính từ DB (`DB_max / num_pods`), không phải chọn "số đẹp" mỗi pod.

### 4.2. Câu hỏi định hướng — PART 4 (3 câu)

**1. Pool bao nhiêu là đủ? Bao nhiêu là quá?**
→ Đủ = `peak_TPS × thời_giữ_connection × safety_factor`, đồng thời ≤ `DB_max / num_pods` (và ≤ `OS_fd / num_pods`). Quá = vượt trần DB quota (oversubscription: context switch, lock contention, cache hit ratio giảm) hoặc vượt nhu cầu thật (waitingCount = 0 mà vẫn to → lãng phí).

**2. Làm sao biết đang leak?**
→ `active` tăng tuyến tính tới max rồi đứng; `waitingCount > 0` kéo dài; `open_connections` không bao giờ giảm; leakDetection stacktrace (`leakDetectionThreshold`) trỏ đúng dòng code không close; so sánh throughput vs active (active cao mà throughput không tăng).

**3. Khi pool cạn, nên tăng pool hay giảm request?**
→ **Không tăng pool ngay** (bước đầu tiên sai — PART 8). Trước hết: chẩn đoán (leak? slow query? undersize?) → sửa leak / giảm W / fail-fast + shed load / queue có timeout. Chỉ tăng pool khi metrics chứng minh demand thật và tổng fleet vẫn ≤ DB quota; nếu vượt quota → PgBouncer hoặc giảm request (backpressure — bài 38).

### 4.3. Checklist tự đánh giá — PART 14 (7 mục)

| # | Checklist | Cách verify |
|---|---|---|
| 1 | Giải thích được Little's Law với ví dụ số | Trả lời câu 2 PART 12 (200 TPS × 25ms = 5) |
| 2 | Viết được code không leak (try-with-resources / withClient) | Lab 2 pass: 5000 request, active ≤ 10 |
| 3 | Đọc được HikariCP/generic-pool metrics | Chỉ ra active/idle/waiting/total trong benchmark kết quả |
| 4 | Biết 4 failure mode + cách phát hiện | Leak (active tăng tuyến tính), exhaustion (`Connection is not available`), thundering herd (spike `too many clients`), stale (`Connection reset by peer` sau failover) |
| 5 | Đề xuất được pool size cho service thật | Lab 1 pass: tính được per-pod + check ≤ dbMax |
| 6 | Biết khi nào cần PgBouncer/RDS Proxy | Khi `Σ pool×pods > DB_max` hoặc serverless scale ngang; đổi được prepared statement/session state |
| 7 | Liên hệ được với backpressure (bài 38) | Pool cạn → shed/queue bounded → backpressure lan lên gateway (bài 38) |

### 4.4. Thẻ ghi nhớ — PART 13 (8 flashcard, đáp án nhanh)

| Q | A (ngắn) |
|---|---|
| **Q1 Connection pool là gì?** | Cấu trúc quản lý tập kết nối đã thiết lập sẵn, cho mượn/trả thay vì đóng-mở lặp lại; amortize chi phí setup + kiểm soát tài nguyên tại một điểm. |
| **Q2 Little's Law và cách dùng cho pool?** | `L = λ × W`; `maxPool ≥ peak_TPS × thời_giữ_connection × safety_factor` (1.5–2.5×). |
| **Q3 `maxLifetime` khác `idleTimeout` thế nào?** | maxLifetime = tuổi tối đa **kể cả đang dùng** (chống stale LB/DNS, ≤ 30'); idleTimeout = tuổi khi **đứng yên** (dọn dẹp khi traffic giảm). |
| **Q4 Dấu hiệu connection leak?** | active tăng tuyến tính tới max, waitingCount > 0, leakDetection stacktrace, `open_connections` không bao giờ giảm. |
| **Q5 Vì sao không retry ngay trong pool?** | Che mất tín hiệu hạ tầng, gây retry storm; retry ở tầng cao hơn với budget + backoff + jitter. |
| **Q6 PgBouncer transaction pooling đổi được gì / mất gì?** | Được: multiplex hàng nghìn client vào ít DB connection; mất: prepared statement named, session state (SET, temp table), session-level advisory lock. |
| **Q7 Pool size > DB_max / số pod thì sao?** | Kết nối bị từ chối hàng loạt khi peak → thundering herd → crash lan; phải tính quota từ DB ra. |
| **Q8 `validationTimeout` vs test-on-borrow?** | validationTimeout = giới hạn thời gian validate; test-on-borrow chắc connection sống nhưng cộng latency, test-on-idle rẻ hơn nhưng có thể trả connection chết. |

---

## 5. Ghi chú cho giảng viên

- **Lab 1 là bắt buộc** (mọi Senior phải tính được pool size), Lab 2 **nên làm** (leak là lỗi production phổ biến nhất), Lab 3 tùy chọn (nhóm làm 30').
- **Câu 11 PART 12** (postmortem) nên thảo luận nhóm 15 phút — chấm theo cấu trúc (timeline/root cause/5 whys/action items), không chấm đúng/sai tuyệt đối.
- **Demo chạy live**: `PoolBenchmark` Scenario A vs B vs C (5 phút) — sinh viên thấy 4.3× nhanh hơn và pool cạn do leak ngay trên lớp; số liệu trong bài đã có sẵn nếu không chạy được.
- **Nhấn mạnh triết lý xuyên suốt**: "Leak là lỗi code, hết pool là lỗi hệ thống" (PART 7); "KHÔNG tăng pool ngay khi exhaustion" (PART 8 danger callout).
- **Liên hệ bài 36**: 36 đo bottleneck → 37 sửa bottleneck tài nguyên; **liên hệ bài 38**: pool vẫn thiếu → backpressure/shed load. Đường đi: Đo → Sửa → Kiểm soát.
- **Liên hệ bài 26**: vượt 1 DB node → partition/shard (quota connection cũng vậy — không thể vô hạn).

---

**Kết thúc Answer Key — Bài 37**
