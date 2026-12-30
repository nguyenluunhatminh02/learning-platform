# Answer Key — Lesson 31: Service Discovery & API Gateway

> Nguồn: `lessons/stage-05/lesson_31.html` (Stage 5 · Module Microservices · Lesson 31).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt client-side discovery và server-side discovery: mỗi bên chịu trách nhiệm gì, điểm bottleneck ở đâu?**

- **Client-side Discovery** (Eureka/Consul client):
  - **Trách nhiệm**: client tự hỏi registry danh sách instance, tự chọn instance và tự load-balance (round-robin, least-connections…).
  - **Bottleneck**: nằm ở **mỗi client** — cache/LB logic tiêu CPU/RAM trên mọi instance, và bug LB phải fix lặp lại ở mọi ngôn ngữ/SDK.
  - **Ưu**: ít hop hơn (ít latency), client kiểm soát được thuật toán LB theo instance.
- **Server-side Discovery** (K8s Service/EndpointSlice, AWS ALB):
  - **Trách nhiệm**: client chỉ gọi "1 endpoint ổn định" (tên service); một **LB tập trung** mới hỏi registry và chọn instance để forward.
  - **Bottleneck**: nằm ở **LB tập trung** — phải scale LB, thêm ~1 hop (+1–3ms), nhưng client cực kỳ đơn giản (zero SDK).
- **Nhớ**: "client-side biết nội bộ, server-side giao hết cho infrastructure" — chọn theo constraint đa ngôn ngữ vs K8s-native (xem bảng Part 9).

**Câu 2 — Cơ chế heartbeat và TTL trong Eureka/Consul; điều gì xảy ra khi instance mất mạng 45s với TTL=30s?**

- **Cơ chế**:
  - Service client **renew lease** định kỳ (Eureka: mỗi **30s** `leaseRenewalIntervalInSeconds`; Consul TTL 10–60s) → registry cập nhật `lastHeartbeat`.
  - Registry chạy sweeper/eviction: nếu `now - lastHeartbeat >= TTL` (Eureka: lease 90s + eviction timer 60s) → mark **EVICTED**, không trả instance đó trong discovery.
- **Mất mạng 45s với TTL=30s** (mảng thời gian):
  - **Tại 30s**: instance chưa renew → lease hết hạn → registry xóa/expire instance khỏi danh sách healthy (Consul TTL 30s: ngay sau sweeper tick).
  - **Client khác**: cache refresh kế tiếp (≤30s với Eureka) không thấy instance → ngừng route tới nó.
  - **Nhưng trong TTL-window**: request cũ trong cache local vẫn có thể route vào instance chết → lỗi `connection refused` (zombie window).
  - **Tại 45s**: nếu network hồi phục và process còn sống, instance renew lại → có thể sống lại (Consul); còn nếu process đã chết thì đã bị dọn. Lưu ý Eureka (mặc định lease 90s) thì 45s chưa đủ để expire — TTL 30s ở đây là kiểu Consul-style.
- **Điểm mấu chốt**: TTL ngắn → failover nhanh nhưng dễ false-positive expire (GC pause, network jitter); TTL dài → zombie nhận traffic lâu.

**Câu 3 — Tại sao API Gateway thường là SPOF tiềm tàng, và kỹ thuật nào để giảm rủi ro?**

- **Vì sao SPOF**:
  - Mọi request client đi qua **một entry point duy nhất** → gateway chết = toàn hệ thống "mất cửa".
  - Gateway còn là **bottleneck tập trung** (connection, CPU cho auth/rate-limit/proxy) và **bottleneck thay đổi** (config phức tạp, 1 team giữ "thánh địa").
  - Restart đột ngột → **thundering herd**: triệu client reconnect đồng loạt, SYN queue full, outage lan.
- **Kỹ thuật giảm rủi ro**:
  1. **≥2 gateway instance behind LB** (multi-AZ), stagger restart.
  2. **Graceful shutdown / connection draining**: SIGTERM → stop accept → drain request cũ 30s → thoát.
  3. **Circuit breaker + timeout propagation + bulkhead** bên trong gateway (không để 1 upstream kéo sập).
  4. **Retry budget** phía client (≤10% requests là retry) — không retry vô hạn khi gateway yếu.
  5. **Rate limit + degraded mode** (serve stale cache với 200 + `X-Cache: stale`) để giữ availability.
  6. Quan sát: connection count, SYN queue, p99 latency alert.

**Câu 4 — Self-registration so với third-party registration: scenario nào dùng loại nào?**

- **Self-registration**: service **tự đăng ký** mình khi startup (`@EnableDiscoveryClient`/Eureka client, Consul agent chạy cùng host).
  - **Dùng khi**: service có SDK/agent trong process hoặc sidecar trên cùng node; service "biết" host:port của mình; phổ biến với Eureka client, Kubernetes (kubelet tự đăng ký Pod).
  - **Ưu**: đơn giản, ít thành phần phụ; service tự control metadata.
- **Third-party registration**: một **external component** (sidecar/registar, health-check proxy, platform) đăng ký **thay** service.
  - **Dùng khi**: service legacy không sửa được (không nhét SDK vào), ngôn ngữ không có client, hoặc health check do infra bên ngoài thực hiện (AWS ELB register instance, Consul external health checks, CloudFoundry route registrar).
  - **Ưu**: tách discovery ra khỏi service; health check "chủ động" từ bên ngoài (TCP/HTTP probe).
- **Ghi nhớ**: K8s thiên về third-party-ish (kubelet đăng ký Pod, API server cập nhật EndpointSlice) — client chỉ dùng DNS/ClusterIP.

**Câu 5 — Kubernetes Service (ClusterIP + DNS) hoạt động như hình thức discovery nào trong bảng Part 9?**

- Thuộc dòng **Server-side Discovery (K8s Service)** — đồng thời là biến thể **DNS-based**:
  - Client gọi tên `payment-service.namespace.svc.cluster.local` → **CoreDNS** trả **ClusterIP** → **kube-proxy** (iptables/IPVS) redirect tới **Pod IP**.
  - **EndpointSlice** do API server cập nhật khi Pod ready (readiness probe) = registry phía control plane.
  - **Ưu**: built-in, zero SDK, client cực đơn giản.
  - **Nhược**: TTL cache DNS (stale), LB thêm 1 hop (+1–3ms), health detail hạn chế (phải dùng readiness/liveness probe).
- **Nhận xét Staff**: K8s là "server-side discovery chuẩn hóa" — bạn đã dùng mỗi ngày chỉ là chưa gọi tên nó. Chọn dòng này khi K8s-native; nếu cần metadata phức tạp/health chi tiết → xem thêm Consul, nhưng đừng để 2 registry cùng sống 1 nguồn truth.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Sau deploy, gateway trả 30% lỗi 502 trong 5 phút rồi tự hết. Phân tích 3 nguyên nhân theo thứ tự ưu tiên + bằng chứng (log/metric) xác nhận.**

1. **Stale registry / zombie instance (ưu tiên cao nhất)**:
   - **Cơ chế**: deploy đổi IP; gateway/cache còn instance cũ → `connection refused` → 502. Registry purge (Eureka ~90–150s, hoặc TTL) + cache refresh ≤30s → tự hết đúng ~vài phút — khớp timeline "5 phút rồi tự hết".
   - **Bằng chứng**: log `Connection refused` theo IP cũ; metric `5xx rate` tăng theo instance cụ thể; registry còn IP đã terminate; sau ~30–150s tự hồi.
2. **Thiếu retry khi LB vẫn chọn instance chết trong cửa sổ stale**:
   - **Cơ chế**: round-robin trộn instance sống + instance vừa chết → khoảng ~30% request fail cho tới khi cache refresh (tỉ lệ ~30% gợi ý chỉ 1 phần pool bị ảnh hưởng).
   - **Bằng chứng**: phân bố lỗi theo instance (một instance lỗi 100%, instance khác OK); log `no instance`/`rejected` xen kẽ; thiếu `RetryGatewayFilter`/spring-retry → mỗi lần chọn trúng là 502 ngay.
3. **Gateway restart / connection drain kém (thundering herd ngắn)**:
   - **Cơ chế**: deploy kéo restart gateway → client reconnect đồng loạt, LB queue đầy, một phần request 502/timeout; kết nối cũ chưa drain bị RST.
   - **Bằng chứng**: spike `active_connections`, SYN queue drop, p99 trồi cùng thời điểm restart; log `Connection reset`; hết hạn mức (pool tái tạo xong) → tự hết.
   - *(Loại trừ phụ: instance mới chưa ready → `/health` fail, gateway vẫn route → evidence `readiness probe failed`, instance register nhưng health check fail.)*

**Câu 7 — 200 service chỉ dùng DNS TTL=60s; flash sale → stale cache routing tới instance vừa scale-down. Thiết kế lại pipeline discovery + trade-off chi phí.**

- **Chẩn đoán**: DNS TTL 60s + client cache → tối đa ~60s traffic vẫn trỏ instance đã terminate → 502/timeout đúng lúc scale-down nhanh (flash sale).
- **Thiết kế lại pipeline**:
  1. **Registry có health-check chủ động**: Consul/etcd với TTL heartbeat 10s + sweeper 5s (hoặc K8s readiness probe + EndpointSlice update <5s).
  2. **Gateway resolve qua registry** (không DNS thuần): cache ngắn 5s như Code B, invalidate ngay khi 5xx.
  3. **Active health check phía data plane**: gateway probe `/health` mỗi vài giây, đá instance fail khỏi pool **trước** TTL hết hạn (dual gate: lease + health).
  4. **Graceful scale-down**: preStop drain — ngừng nhận request mới 10–30s trước terminate; deregister ngay khi SIGTERM (không chờ TTL).
  5. **Rate limit + circuit breaker + stale-while-error**: pool rỗng → 410/503 có cấu trúc, không 502 âm thầm.
  6. **Metric & alert**: `instance_count`, `5xx by instance`, `discovery_lag` (pod terminate → biến mất khỏi pool), `upstream_refused`.
- **Trade-off chi phí**:
  - **Nhận**: failover từ 60s → **<5s**, giảm 502 flash sale, có metadata (version, zone) cho canary/locality routing.
  - **Trả**: chi phí vận hành registry (HA 3–5 nodes, monitoring), SDK/sidecar cho 200 service, learning curve, thêm hop hoặc cache-invalidation code; heartbeat load (200 service × instance / 10s).
  - **Phân bổ giá**: registry ≈ **0.5–1 người/½ ngày tuần** ops; latency +0–5ms; nhưng tránh incident cost (mỗi lần stale-routing 502 = mất GMV + on-call).
  - **Nếu vẫn giữ DNS**: hạ TTL 5–10s + CoreDNS + readiness probe + connection-level health check — vẫn thua registry ở metadata & health chi tiết.

**Câu 8 — Fintech bắt buộc mTLS giữa mọi service nhưng chưa muốn Istio: so sánh service mesh sidecar vs gateway termination + SPIFFE/SPIRE, góc bảo trì và chi phí.**

- **Phương án A — Service mesh sidecar (Istio/Linkerd)**:
  - **Bảo trì**: sidecar per Pod (tài nguyên CPU/RAM, upgrade đồng bộ control + data plane), learning curve rất cao, debug (cert rotation, Envoy config), cần platform team mạnh.
  - **Chi phí**: +1–5ms/sidecar, resource overhead mỗi Pod, TCO người vận hành cao (rõ nhất multi-team lớn).
  - **Ưu**: mTLS **uniform mọi hop** (east-west + north-south), telemetry L7, traffic policy (mirror, fault injection), không sửa code service.
- **Phương án B — Gateway termination + SPIFFE/SPIRE identity**:
  - **Bảo trì**: cert issuance tập trung (SPIRE server + workload identity), gateway terminate TLS north-south; east-west tự đặt mTLS (Envoy library, app-level TLS) — vẫn phải ops nhưng scope nhỏ hơn mesh.
  - **Chi phí**: thấp hơn mesh rõ rệt giai đoạn sớm: SPIRE cluster nhỏ, 2+ gateway, không per-Pod sidecar tax.
  - **Nhược**: mTLS **không tự động uniform** — mỗi team tự áp dụng → drift bảo mật; SPIFFE/SPIRE là project riêng phải học.
- **So sánh góc nhìn Staff**:
  - **Chọn B khi**: chủ yếu north-south, service vừa phải, platform team nhỏ, chưa cần east-west policy phức tạp → ít pager hơn, bảo trì gọn.
  - **Chọn A khi**: compliance bắt buộc mTLS **mọi hop** kể cả service-to-service, đa-team cần policy thống nhất, đã có bandwidth ops → trả phí để mua uniformity.
  - **Con đường di chuyển**: B là bước đệm — dùng SPIFFE làm identity nền, sau sidecar chỉ phần east-west còn thiếu; tránh lock-in 2 lần.
  - **Điểm then chốt**: mesh mua được "mTLS mặc định đúng"; B mua được "ít pager hơn nhưng phải enforce bằng review/policy-as-code".

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế API Gateway cho e-commerce 50M DAU: rate limit theo tier, aggregation mobile BFF, canary 5%, graceful degradation. Architecture + capacity estimate + failure modes.**

- **Architecture**:
  ```
  Client (Web/Mobile) → CDN/WAF → Global LB (Anycast/ALB)
        → Gateway tier (≥2 AZ, stateless, auto-scale)
             [AuthN/Z: JWT verify] → [Rate limit: token bucket per API key per tier]
             → [Route: /bff/** → aggregation, /api/** → direct proxy]
             → [Canary: hash userId → 5% → v2 upstream (weighted 95/5)]
             → [Circuit breaker + timeout budget + bulkhead]
        → Service Discovery (Consul/K8s EndpointSlice) → order/payment/product/… instances
        → Redis (rate-limit counter, BFF cache)
  ```
  - **BFF aggregation**: `/bff/home` gọi user+feed+promo parallel qua `Promise.allSettled`, deadline chia 300/300/200ms; reviews fail → `reviews: null` + `X-Degraded`.
  - **Canary routing**: consistent hash `userId % 100 < 5` → v2; metrics tách version; auto-rollback nếu error rate v2 > baseline.
  - **Graceful degradation**: tier-dependent — cache stale (200 + `X-Cache: stale`), cắt non-critical endpoint, rate limit lower tier trước khi 5xx.
- **Capacity estimate** (giả định):
  - 50M DAU → peak ~10–15% online đồng thời ≈ 5–7.5M concurrent; 1–3 req/giây burst → **peak ~200–500k RPS** toàn cầu (~100–250k/region).
  - Concurrent in-flight (Little's law): RPS × latency (p50 ~50ms) → 500k × 0.05 ≈ **25k in-flight**; keep-alive idle pool ×3 → ~75k conn cho cluster gateway.
  - Gateway: ~50k RPS/node (Node/Netty proxy nhẹ) → **~10–15 node/region** + headroom 50%; memory/conn ~10–50KB → vài GB.
  - BFF tăng fan-out ×3 upstream nhưng giảm client RTT; budget 800ms giữ p99 < 1s.
- **Failure modes**:
  1. Gateway node chết → LB failover; draining khi restart (không thundering herd).
  2. 1 upstream chết → circuit open → degraded response (không 502 cả trang).
  3. Registry stale → active health check + retry sang instance khác.
  4. Rate-limit store (Redis) down → fail-open theo tier policy (burst nhỏ) thay vì block toàn bộ.
  5. Canary v2 lỗi → auto-rollback theo error-rate threshold.
  6. Hot key/partition → burst capacity 20 token, alert key lạ tăng đột biến.

**Câu 10 — Thiết kế multi-region service discovery cho thanh toán active-active (2 region, RPO=0): locality-aware routing, registry replication, failover khi mất 1 region. Consistency model + RTO.**

- **Kiến trúc**:
  - **Mỗi region**: registry cluster riêng (Consul 3–5 nodes / Eureka peer / K8s per-cluster) + gateway/envoy theo region.
  - **Locality-aware routing**: instance mang metadata `region`, `zone`; LB ưu tiên cùng region/AZ trước (weighted locality: 90% local, 10% cross-region); zone-aware round-robin.
  - **Registry replication**: control plane **async replication** (Consul WAN join / multi-cluster service export); data plane resolve local trước, không bắt qua region khác trừ failover.
  - **Failover mất toàn bộ region**:
    1. Global DNS/anycast health check fail region A → chuyển traffic sang region B (TTL DNS 5–30s + health-based routing).
    2. Region B autoscale pool; registry B có service instances (đã replicate) nếu A còn partial; A chết hoàn toàn → B serve với capacity dự phòng.
    3. Payment-specific: RPO=0 thực sự yêu cầu **synchronous replication của money path** (quorum write 2 region / consensus cross-region, latency ~50–100ms) — không thể chỉ async.
- **Consistency model**:
  - **Discovery metadata**: eventual (async replication, dung sai vài giây) — chấp nhận được vì data plane có health gate.
  - **Payment ledger**: RPO=0 → **strong consistency**: sync commit hoặc consensus 2 region; read local với fencing token/session stickiness.
  - CAP: partition giữa 2 region → **AP cho discovery**, **CP cho ledger** (tách lớp).
- **RTO/RPO**:
  - **RPO = 0**: giao dịch tiền sync-replicated trước khi ACK; mất region không mất giao dịch đã confirm.
  - **RTO ~30s–2 phút**: failover DNS/anycast + health check (15–30s) + autoscale + warm cache; target routing failover <60s, write resume sau khi ledger quorum ổn định.
- **Extra**: stagger heartbeat tránh thundering herd khi region hồi sinh; circuit breaker cross-region; chaos test region kill định kỳ.

---

### Part D — 1 bài tổng hợp

**Câu 11 — Technical proposal 1 trang (RFC): chọn "Consul + Envoy sidecar" vs "K8s-native DNS + AWS ALB" cho startup 100→1000 service.**

---

**RFC: Service Discovery & Traffic Entry cho scale 100 → 1000 services**

**To**: CTO / Architecture Review
**From**: Platform Team
**Status**: Proposed
**Date**: 2026-12-22

**Context**:
Startup đang ở ~100 service, chủ yếu Kubernetes + một số VM/legacy; north-south qua ALB, east-west bắt đầu tăng. Mục tiêu 1000 service trong 18 tháng. Yêu cầu: mTLS bắt buộc (compliance tuần tới), đa ngôn ngữ (Go/Java/TS/Python), giảm pager do stale routing.

**Option A — Consul + Envoy sidecar**:
- Registry Consul (Raft CP, health check phong phú, DNS + API + SDK), data plane Envoy sidecar cho mTLS/telemetry/traffic policy.
- **Ưu**: health check chi tiết, metadata (version/zone/canary), multi-runtime thống nhất, mTLS uniform east-west, policy (retry, circuit breaker) ở sidecar.
- **Nhược**: ops Consul cluster + Envoy per workload (resource, upgrade), learning curve, chi phí người vận hành cao.

**Option B — K8s-native DNS + AWS ALB**:
- EndpointSlice + CoreDNS + kube-proxy; north-south bằng ALB/Gateway API; mTLS bằng SPIFFE/SPIRE.
- **Ưu**: zero SDK, gần như zero control-plane mới, chi phí ops thấp nhất giai đoạn đầu, K8s-native (team đã biết).
- **Nhược**: TTL cache/stale, health detail nghèo (chỉ readiness), metadata hạn chế → canary/locality khó, east-west mTLS phải tự dựng (drift risk), ALB bottleneck north-south.

**Recommendation**:
**Chọn B làm nền (K8s DNS + ALB) đến ~300–500 service, đồng thời đầu tư SPIFFE/SPIRE cho identity ngay từ đầu**; thêm **Consul chỉ cho thành phần cần metadata phức tạp** (canary theo version, locality, non-K8s VM) nếu B hết chỗ. Lý do: TCO 3 năm — B thắng rõ giai đoạn <500 service khi platform team 3–5 người; mua compliance bằng SPIFFE thay vì mua cả mesh. Revisit khi: (1) east-west policy phức tạp >50 service-to-service rules, (2) multi-cluster/multi-region cần unified discovery, (3) stale do readiness-probe gây incident >2 lần/quý.

**Migration plan** (zero-downtime):
1. **Tuần 1–4**: bật readiness+liveness probe mọi service; hạ CoreDNS TTL; bật ALB target-group health check active; baseline metric `discovery_lag`, `5xx`.
2. **Tuần 5–8**: SPIFFE pilot cho 10 service critical (mTLS east-west thử nghiệm); so sánh drift với ALB path.
3. **Tuần 9–16**: canary "Consul optional" cho 5 service cần metadata; cờ `DISCOVERY_MODE=dns|consul` để rollback.
4. **Tuần 17+**: quyết định scale-up Consul (pilot thắng) hoặc mở rộng DNS-based + Gateway API.

**Risks**:
- DNS stale khi scale-down → TTL 5–10s + active health + drain trước terminate.
- SPIFFE ops burden nếu team nhỏ → managed SPIRE hoặc cloud workload identity (IAM Roles for Service Accounts / OIDC).
- Lock-in ALB → Gateway API abstraction, portable route config.
- Consul half-adoption (2 registry) → single source of truth per environment, RFC trước mọi service mới.

---

**Điểm đánh giá RFC tốt**: có trigger "khi nào revisit", TCO theo phase, migration có cờ rollback, risk có mitigation — không phải "tùy team".

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Eureka + Spring Cloud Gateway (Java 17) — gần production

**Ước lượng thời gian: 90–120 phút.**

**Gợi ý lời giải từng task:**

1. **Cấu hình load-balanced URI `lb://order-service` + verify 2 instance nhận traffic đều**:
   - Gateway `application.yml`: route `uri: lb://order-service`, predicate `Path=/api/orders/**`.
   - `spring.cloud.loadbalancer.eager-load.enabled=true` để warm cache ngay startup (tránh cold-start "no instance").
   - Chạy 2 order instance (port 8081, 8083); `for i in $(seq 1 6); do curl -s localhost:8080/api/orders/42; done` → log/counter xen kẽ 2 instance (round-robin).
   - **Key point**: gateway resolve theo **tên**, không IP — instance mới đăng ký nhận traffic trong ≤30s (Eureka cache refresh).

2. **`CircuitBreakerConfig` + fallback trả 503 JSON chuẩn**:
   - Resilience4j: `paymentCB` — `sliding-window-size: 10`, `failure-rate-threshold: 50`, `wait-duration-in-open-state: 10s`, `permitted-number-of-calls-in-half-open-state: 3`, `timeout-duration: 2s`.
   - Fallback (`fallbackMethod` hoặc Gateway `fallback:`) trả:
     ```json
     { "code": "PAYMENT_UNAVAILABLE", "message": "payment service degraded", "requestId": "<uuid>" }
     ```
     status **503**; requestId lấy từ header `X-Correlation-Id` nếu client truyền.
   - **Key point**: lỗi ≥50% trong window 10 calls → OPEN → mọi request trả fallback **ngay** (fail fast), không chờ timeout từng request.

3. **Test `@SpringBootTest` + WireMock giả payment-service**:
   - WireMock start port random; register instance vào Eureka (hoặc mock `DiscoveryClient` trả instance WireMock).
   - **Kill WireMock** → gọi gateway → assert fallback 503 + JSON đúng schema.
   - **Bật lại** → chờ half-open (10s) + probe thành công → assert circuit CLOSED, traffic về upstream thật.
   - Integration: mock instance mới đăng ký → within **30s** discovery list chứa instance mới.
   - Unit rate limiter: burst vượt 10 rps → request thừa trả **429**.

**Hành vi mong đợi**: kill payment → order/gateway trả fallback; restart payment → circuit CLOSED sau probe; 8/8 curl assertions pass.

**Ca kiểm thử**:
- Unit: rate limiter 429 khi vượt 10 req/s.
- Integration: Eureka cache refresh thấy instance mới ≤30s; circuit OPEN→HALF_OPEN→CLOSED đúng state machine.
- **Failover <2s bắt buộc có retry**: Eureka mất 90–150s mới purge instance chết — thêm `RetryGatewayFilter` (hoặc spring-retry) để retry sang instance sống khác ngay.

**Gợi ý kỹ thuật**:
- `spring.cloud.loadbalancer.eager-load.enabled=true`; `eureka.server.enable-self-preservation=false` cho dev.
- `X-Correlation-Id` propagate qua gateway → mọi service log cùng correlation ID (mở rộng).
- `docker-compose up` 4 service (eureka, gateway, 2 order, payment) cho nghiệm thu.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | 4 service register + route `lb://` hoạt động (15) · Failover khi kill 1 order instance, circuit mở/fallback 503 JSON `{code,message,requestId}` đúng (15) · Test WireMock kill/restart pass: fallback + self-heal qua half-open (10) · Rate limit 429 đúng ngưỡng (10) |
| **Performance** | 20 | Failover <2s với retry enabled (10) · Discovery thấy instance mới ≤30s (eager-load warm) (5) · Gateway thêm latency ~1–5ms/hop, p99 ổn định khi 100 rps (5) |
| **Code quality** | 30 | Config yml đủ resilience4j + eureka, có comment WHY (10) · Fallback handler có requestId, idempotent (10) · Docker-compose/curl script 8 assertion rõ ràng, reproduce được (10) |

**Mở rộng**: propagate `X-Correlation-Id`; bulkhead pool riêng cho payment upstream.

---

### Lab 2 — Self-built Service Registry (TypeScript) — hiểu internals

**Ước lượng thời gian: 90–120 phút.**

**Gợi ý lời giải từng task:**

1. **Implement TTL sweeper (`setInterval` + `Date.now()`)**:
   - `TTL_MS = 30_000`, `SWEEP_MS = 5_000`; mỗi tick quét mọi instance, `now - lastHeartbeat >= TTL_MS` → `instances.delete(id)` + log `EXPIRED name/id`.
   - `GET /services/:name` **filter** theo hạn (không chờ sweeper) — đọc không bao giờ trả zombie.
   - **Key point**: 2 lớp (filter khi đọc + sweeper dọn) — an toàn đọc, memory không rò rỉ.

2. **Optimistic locking bằng field `version`**:
   - `POST /register`: instance đã tồn tại → `version = existing + 1`; client gửi kèm `version` mong đợi → không khớp → **409 Conflict**.
   - Test: 100 `Promise.all` register cùng id → version tăng đúng **100**, không lost update (mỗi request đọc-ghi có version check ở tầng apply).
   - **Key point**: Node single-thread nhưng `await` giữa read/write vẫn tạo race — version check mới an toàn.

3. **Integration test 2 registry node + gossip đơn giản**:
   - Spawn node A (8500) và B (8501); mỗi 5s A push delta (instances mới/heartbeat) sang B (anti-entropy).
   - Test: register vào A → within 5–6s B trả cùng instance; hết heartbeat → cả 2 expire.

4. **Test cases (12/12 vitest)**:
   - heartbeat đúng hạn → sống; heartbeat trễ 31s → chết;
   - deregister idempotent (2 lần vẫn 200);
   - 100 concurrent register cùng id → version = 100;
   - discovery strip `lastHeartbeat/seq` (không lộ internal);
   - 10k register < 500ms (benchmark).

**Hành vi mong đợi**: vitest **12/12 pass**; log `EXPIRED payment-service/abc`; 10k register < 500ms.

**Ca kiểm thử**:
- `heartbeat đúng hạn sống` / `heartbeat trễ 1 tick (31s) chết` / `deregister idempotent` / `100 concurrent không lost update`.
- 400 khi thiếu field; 404 heartbeat unknown; response strip internal fields.
- Gateway integration: hết instance → **410 NO_INSTANCE**.

**Gợi ý**: `Map<string, Instance>` + `structuredClone` khi trả về; `vi.useFakeTimers()` + `advanceTimersByTimeAsync(31_000)` cho sweeper.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Register/deregister/heartbeat/discovery đúng spec, 400/404/idempotent (15) · TTL 30s + sweeper 5s expire đúng, log `EXPIRED` (15) · 12/12 vitest pass gồm 100 concurrent version-safe (15) · Gossip sync 2 node trong 5s (5) |
| **Performance** | 20 | 10k register < 500ms (10) · Sweep không block event loop quá 10ms (5) · Discovery p99 < 5ms với 10k instance (5) |
| **Code quality** | 30 | Interface Instance tách bạch, strip internal khi trả (10) · structuredClone/immutable read (10) · ~150 dòng, có comment WHY (TTL, version) (5) · Benchmark script tái sử dụng (5) |

**Mở rộng**: gossip anti-entropy (vector clock nhẹ); health proxy (probe fail → auto-deregister).

---

### Lab 3 — API Gateway aggregation + failure injection (gần production)

**Ước lượng thời gian: 90–120 phút.**

**Gợi ý lời giải từng task:**

1. **`Promise.allSettled` + deadline chia 300/300/200ms**:
   - 3 upstream: product 300ms, reviews 300ms, inventory 200ms budget (tổng 800ms gateway).
   - Mỗi call bọc `AbortController` + `setTimeout(budget)` → abort khi hết hạn; `allSettled` chờ cả 3 (hoặc race với global deadline 800ms).
   - Upstream treo (10s) → abort khi hết budget → response ≤800ms với field null/`degraded`.
   - **Key point**: tránh double-resolve bằng wrapper `Promise.race` + once; `settled.reason` phân loại timeout vs 5xx.

2. **Fault-injection middleware**:
   - Env `FAULT_RATE=0.3`: xác suất 30% throw `Error("injected")` **ở tầng upstream client** (không fail cả gateway).
   - Mục tiêu: chỉ component fail bị null, response vẫn **200** → error rate (HTTP ≥500) < 5%.

3. **Load test `autocannon` 500 connections**:
   - `autocannon -c 500 -d 30 http://localhost:3000/bff/product-detail?id=1`
   - Đo p99 (autocannon built-in), tách RED metrics (Rate, Errors, Duration) ra log JSON/dashboard.

4. **Rate limit token bucket 100 rpm / key**:
   - Capacity 20, refill `100/60_000` token/ms; burst 20 back-to-back → request thứ **21 trả 429** `{code:"RATE_LIMITED"}`; sustained ~1.67 rps.

5. **Structured error + OTel span**:
   - Mọi lỗi: `{code, message, requestId}`; mỗi upstream 1 span (`product`, `reviews`, `inventory`) với attribute `upstream.status`, `degraded=true`.

**Hành vi mong đợi**: p99 < 800ms dưới 500 rps; fault 30% → **error rate < 5%** (degradation: `reviews: null` + header `X-Degraded: reviews`, vẫn 200); 429 đúng ở request 21 khi burst.

**Ca kiểm thử**:
- 1 upstream treo 10s → request trả ≤800ms, không treo cả request.
- Burst 21 request cùng `x-api-key` → #21 = 429; sustained 100 rpm 1 phút → không 429 (đúng bucket).
- `FAULT_RATE=0.3` → HTTP 5xx < 5%, mọi response có requestId.

**Gợi ý**: `AbortController` propagate cancel; global deadline > max(per-upstream); fault-injection chỉ ở upstream-level.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Aggregate 3 upstream parallel, timeout budget 300/300/200, tổng ≤800ms kể cả upstream treo (15) · Degradation đúng (`reviews:null` + `X-Degraded`, response 200) khi fault 30% → 5xx <5% (15) · Rate limit 429 đúng burst #21 và sustained ~100 rpm (10) · Structured error `{code,message,requestId}` + OTel span/upstream (10) |
| **Performance** | 30 | p99 < 800ms @ 500 rps (autocannon) (15) · Không leak listener/AbortController sau 10k request (5) · Memory ổn định khi soak 2–5 phút (5) · Deadline chính xác ±50ms (5) |
| **Code quality** | 20 | Wrapper promise chống double-resolve, có comment (10) · RED metrics log JSON rõ ràng (5) · Fault-injection bật/tắt qua env, không hardcode (5) |

**Mở rộng**: JWT verify tại gateway trước khi proxy; per-tier rate limit (free/pro).

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — Eureka + Spring Cloud Gateway (Java 17) | Gần production, 4 service | **90–120 phút** | 25' scaffold 4 module + yml, 25' route `lb://` + verify round-robin, 30' circuit breaker + fallback 503, 20' test WireMock + 429, 10' docker-compose 8 assertion |
| **Lab 2** — Self-built registry (TypeScript) | Hiểu internals, ~150 dòng | **90–120 phút** | 20' types + register/heartbeat/discovery, 25' TTL sweeper + version lock, 25' 12 vitest (fake timers, concurrent), 20' gossip 2 node, 10' benchmark 10k <500ms |
| **Lab 3** — Gateway aggregation + fault injection | Gần production, load test | **90–120 phút** | 25' allSettled + deadline 800ms, 20' degradation + fault-injection, 20' token bucket 429, 20' autocannon 500 conn + RED, 15' OTel span + structured error |
| **Tổng 3 lab** | — | **4.5–6 giờ** | khớp thời lượng bài 120–150 phút × 3–4 buổi (làm tuần tự) |

Ước lượng cho Part 12 (assessment): **45–55 phút** cho 11 câu (hiểu biết 15' + tình huống 15' + thiết kế 10' + RFC 10–15').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q8)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | Service discovery giải quyết gì mà DNS tĩnh không? | DNS tĩnh thiếu health-check real-time, TTL cache stale, không mang metadata (version, zone, weight) khi instance churn liên tục. |
| **Q2** | Self-preservation mode của Eureka? | Khi mất >~15% heartbeat trong 1 phút → **ngừng expire** instance (nghi partition chứ không phải chết) — chấp nhận stale data thay vì xóa sạch registry (tư duy AP). |
| **Q3** | Client-side discovery trade-off cốt lõi? | Ít hop hơn nhưng mỗi team/ngôn ngữ maintain discovery client + LB; server-side giao infrastructure nhưng thêm 1 hop + bottleneck LB tập trung. |
| **Q4** | API Gateway vs Reverse Proxy? | Reverse proxy chỉ forward; gateway thêm cross-cutting: routing path/host, auth, rate limit, transform, aggregation, observability. |
| **Q5** | TTL quá dài vs quá ngắn? | Quá dài → failover chậm (zombie nhận traffic); quá ngắn → heartbeat storm, registry CPU cao, false-positive expire khi GC pause/jitter. |
| **Q6** | Vì sao retry budget thay vì retry vô hạn? | Retry vô hạn nhân bản traffic khi upstream yếu (thundering herd) làm sập service; budget ≤10% giữ error rate ổn định. |
| **Q7** | Split-brain trong registry nguy hiểm thế nào? | 2 half-registry mỗi bên chỉ thấy instance "khỏe" của mình → routing sai, **double-charge risk**; cần quorum/Raft (CP) chống. |
| **Q8** | Khi nào chuyển Gateway → Service Mesh? | Khi cần mTLS uniform + L7 observability + traffic policy (mirror, fault injection) cho **east-west** traffic mà gateway (north-south) không cover. |

### Part 14 — Checklist tự đánh giá (đối chiếu nhanh)

- ☑ **Chạy được Lab 1 với 8/8 assertion**:
  - `docker-compose up` 4 service; `curl localhost:8080/api/orders/42` trả JSON hợp lệ.
  - Kill 1 order instance → request tiếp theo vẫn OK (failover <2s nhờ retry).
  - Kill payment → fallback 503 JSON `{code,message,requestId}`.
  - Restart payment → sau half-open probe (~10s) circuit CLOSED, traffic thật trở lại.
  - Burst >10 rps/key → 429.
  - 2 instance round-robin xen kẽ; discovery thấy instance mới ≤30s.

- ☑ **Giải thích 90s "payment-service chết giữa request?"**:
  - Request đang bay → TCP error/timeout → circuit breaker ghi failure → vượt ngưỡng (5 lỗi/30s) → OPEN → các request sau trả fallback **ngay**.
  - Registry: hết lease (Eureka ~90s + eviction + cache ≤30s) → instance bị dọn; data plane active health check đá sớm hơn.
  - HALF_OPEN sau cool-down 10s → 1–3 probe → thành công → CLOSED (self-heal). Client-side cache cục bộ → registry chết không chặn traffic đang warm.

- ☑ **Viết được bảng trade-off 6 phương án (Part 9) từ memory**:
  - Hardcode/static DNS · Client-side Discovery · Server-side Discovery · API Gateway · Service Mesh · DNS-based (Consul DNS).
  - Cột quyết định = **When to use**; north-south → gateway, east-west → mesh; K8s-native → DNS/EndpointSlice; đa ngôn ngữ + kiểm soát LB → client-side.

- ☑ **Thiết kế được health check + TTL hợp lý cho 1 service cụ thể**:
  - Deep health `/health`: trả 500 khi mất DB dependency (không chỉ "process alive").
  - TTL/heartbeat: renewal 10–30s, TTL 2–3× renewal (vd 10s/30s); sweeper 1/3 TTL; stagger jitter.
  - Data plane: active probe mỗi 5–10s + circuit breaker; preStop drain 15–30s trước terminate.

- ☑ **Nhận diện 3 failure scenario (Part 8) + metric**:
  1. Stale registry/zombie → `5xx by instance`, `connection refused`, `health check fail`.
  2. Split-brain/quorum loss → `registry_size` lệch, `consul.raft.leader` null, peer lag.
  3. Gateway SPOF/thundering herd → connection spike, SYN queue full, p99 trồi.
  - (Bonus: fan-out exhaustion → pool active=max, queue depth; cache stale → hit-rate quá cao + version mismatch; rogue register → cert/IP lạ.)

- ☑ **Hoàn thành 11 câu assessment tự chấm**:
  - 5 hiểu biết: client vs server-side · heartbeat/TTL 45s · gateway SPOF · self vs third-party · K8s = server-side/DNS.
  - 3 tình huống: 30% 502 (stale+retry+restart) · DNS TTL60s redesign · mesh vs SPIFFE cho mTLS.
  - 2 thiết kế: gateway 50M DAU · multi-region active-active RPO=0.
  - 1 tổng hợp: RFC Consul+Envoy vs K8s DNS+ALB.

### Câu hỏi mở Part 11 (Staff/Principal, đối chiếu nhanh)

- **Chọn registry theo constraint?** K8s → CoreDNS/EndpointSlice; VM + đa ngôn ngữ → Consul; Java-only → Eureka.
- **Capacity plan gateway?** concurrent conn = RPS × avg latency (Little's law); memory/conn; cắt p99 budget mỗi hop.
- **Khi nào mesh overkill?** Chỉ cần north-south policy → gateway; đủ team + compliance mTLS east-west → mesh.
- **Build vs buy?** TCO 3 năm: self-host Kong (ops + hiring) vs managed AWS API Gateway (bill + lock-in); platform team sở hữu policy — chuẩn hóa policy, tự do implementation.

---

*Answer key tạo cho Lesson 31 — không sửa file HTML gốc.*
