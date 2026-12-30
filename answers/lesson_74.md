# Answer Key – Lesson 74: Progressive Delivery — Feature Flags, Canary, Blue-Green, Argo Rollouts & Flag Hygiene

**Stage 05 | Module: Delivery & Reliability Engineering | Lesson 74**
**Nguồn:** `lessons/stage-05/lesson_74.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment, 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Chiến lược Progressive Delivery nào PHÙ HỢP NHẤT cho zero-downtime deployment của payment service với SLA nghiêm ngặt?

**Đáp án: C. Blue-green deployment**

**Giải thích:**
- Payment cần 2 thứ cùng lúc: **zero-downtime** và **rollback instant** (PART 9 Bảng 2, PART 11 Phase 3). Blue-green: 2 environment full-scale, switch = patch service selector ~1 giây, rollback = revert selector — không build, không pull image (Code 4).
- A sai: feature flag **decouple release**, không tự zero-downtime deploy infrastructure — flag là lớp trên cùng, không thay thế strategy deployment. B sai: canary chia traffic dần, rollback phải chờ analysis cycle (2 phút) — payment không chấp nhận rollback chậm và **business không cho phép 1% users thanh toán bằng code mới** (PART 11 Phase 3). D sai: rolling update rollback = redeploy image cũ, mất vài phút, mixed versions trong 10-100% thời gian.
- Đúng theo Decision Framework câu 2 (PART 9): service criticality cho instant rollback → blue-green.

---

#### Câu 2 (C2): MỤC ĐÍCH CHÍNH của flag hygiene là gì?

**Đáp án: B. Giảm code complexity và maintenance burden**

**Giải thích:**
- Mỗi flag = 1 branch trong code → cognitive load khi review, phình test matrix, thêm cache entry. 500 stale flags = 500 lý do codebase thành mê cung (PART 5.4, Failure 4). Case study PART 11: archive 500+ flags → cyclomatic complexity giảm ~15%.
- A/C sai: hygiene **không** cải thiện performance evaluate — nếu gì thì ít flag còn giảm overhead. D sai: A/B testing là mục đích của **experiment flags**, không phải hygiene — hygiene ngược lại (dọn flag đã hết experiment).

---

#### Câu 3 (C3): Trong Argo Rollouts, điều gì kích hoạt automatic rollback?

**Đáp án: B. Analysis template failure (metrics vượt ngưỡng / failureLimit)**

**Giải thích:**
- AnalysisTemplate query Prometheus định kỳ (`interval: 30s`); metric vượt `failureCondition` → fail; fail `failureLimit: 3` lần → rollout aborted → canary pods scale 0, traffic giữ trên stable (Code 3, PART 5.2). Đây chính là Gate 1-3 trong `canary_analysis.py` chạy thật trong cluster.
- A sai: manual approval chỉ là override (escape hatch), không phải cơ chế auto-rollback. C sai: timeout pods start là chuyện của Deployment/ReplicaSet, không phải rollback trigger. D sai: thiếu resources là node problem, không phải analysis signal.

---

#### Câu 4 (C4): Chiến lược evaluate flag nào cho LATENCY thấp nhất cho end users?

**Đáp án: B. Client-side evaluation với rules bundle sẵn**

**Giải thích:**
- Client-side: rules **push** xuống browser, evaluate local → latency ~0ms, không network round-trip (PART 5.1). Server-side (A): cache hit ~0 nhưng cache miss = 1 round-trip tới flag service (Code 1: TTL 5s — mỗi 5 giây có thể miss). Edge (C): ~1ms tại CDN nhưng vẫn là network hop so với local compute. D sai: query DB mỗi request = chậm nhất (hàng ms-tens ms), chắc chắn sai.
- Trade-off đi kèm (không hỏi nhưng nên nhớ): client-side rules thấy được mọi client (reverse-engineer), không chứa secrets, chỉ có request attributes — không dùng cho security boundary.

---

#### Câu 5 (C5): Nhược điểm CHÍNH của blue-green so với canary release?

**Đáp án: B. Infrastructure cost cao hơn (2× resources)**

**Giải thích:**
- Blue-green giữ 2 environment full-scale sống song song (hoặc 1× với inactive scale 0, đổi lấy cold-start 10-60s khi rollback) — PART 9 Bảng 2, PART 11 Phase 3: "2× compute là insurance rẻ". Canary chỉ maintain stable + 1-5% pods canary → gần 1×.
- A sai: blue-green rollback **nhanh hơn** canary (patch selector ~1s vs chờ analysis cycle 2 phút). C sai: cả 2 đều phải xử lý DB migration (expand-contract bắt buộc với blue-green, nhưng canary cũng cần compatible). D sai: blue-green chỉ cần service/LB — **không** bắt buộc service mesh (mesh là option của canary traffic split).

---

### B. Câu ngắn (3 câu)

#### Câu 6 (C6): Giải thích expand-contract pattern cho database migrations trong blue-green. Tại sao bắt buộc, và điều gì xảy ra nếu bỏ qua?

**Đáp án:**

1. **3 phase, tách qua nhiều release** (PART 8 Failure 3):
   - **Expand (release N):** thêm schema mới (column/table), KHÔNG xóa, KHÔNG đổi type. Cả old/new code đọc được.
   - **Migrate / Dual-write/dual-read (release N+1):** app mới ghi cả 2 schema, đọc ưu tiên mới fallback cũ; backfill data. Rollback 2 chiều đều an toàn.
   - **Contract (release N+2, CHỈ khi mọi instance đã upgrade):** xóa schema cũ. Release này không cần rollback path.

2. **Tại sao bắt buộc:** blue-green "instant rollback" chỉ đúng với **code** — data đã thay đổi thì không switch back được. Rollback = revert selector về blue (v1.4.2) nhưng DB đã mang schema của green → blue phải đọc/ghi được data hiện tại. Backward-compatible cả 2 chiều = điều kiện cần của rollback instant.

3. **Nếu bỏ qua:** green migrate `ALTER TABLE orders DROP COLUMN currency` → chạy 2h, bug → revert selector → blue crash `column "currency" does not exist` → **rollback bất khả thi**, incident kéo dài, phải fix-forward dưới áp lực (đúng Failure 3 PART 8). Rule thay thế: mọi migration backward-compatible tối thiểu 1 release; CI chạy test suite version cũ trên snapshot data mới.

---

#### Câu 7 (C7): Kể 3 kịch bản feature flags PHÙ HỢP HƠN canary release. Cố vấn lý do.

**Đáp án:**

| # | Kịch bản | Tại sao flag thắng canary |
|---|---|---|
| 1 | **A/B testing / experiment** theo user attributes (checkout-v2-variant, đo conversion) | Canary chỉ chia % traffic **ngẫu nhiên coarse** — không target được `country=US`, `plan=premium`; flag evaluate per-user attributes, bật 2 variants cùng lúc, attribute targeting (Bảng 1 PART 9). Business cần causal effect theo segment, không phải theo pod. |
| 2 | **Kill switch / ops flag** bật tức thì không deploy (`disable-recommendation-engine`) | Canary là **deployment strategy** — muốn tắt phải abort rollout, chờ analysis cycle. Flag flip < 1 giây, không đụng infrastructure, không cần metrics pipeline. Ops flag sống vĩnh viễn (PART 5.1). |
| 3 | **Decouple deploy từ release** — code merge nhưng chưa ready cho users (release flag `new-checkout-flow`) | Canary decoupling theo **traffic %**, vẫn phải deploy pods mới. Flag cho phép deploy 15 lần/ngày với feature 0% users thấy — release là quyết định business bấm nút, không phải chờ release schedule (PART 4.3). Không thể làm điều này bằng canary. |

(Bonus kịch bản thứ 4 nếu cần: **permission flags** tiered theo gói billing — canary không model được "chỉ premium users thấy".)

---

#### Câu 8 (C8): Thiết kế flag hygiene pipeline tự động. Metrics nào quyết định "stale"? Pipeline xử lý thế nào với flag owner cho là còn cần?

**Đáp án:**

**Metrics detect stale** (PART 5.4, `flag_hygiene.py`) — 4 hạng mục:
1. **Stale:** không thay đổi > **90 ngày** VẪN còn code reference → candidate archive.
2. **Never enabled:** rollout = 0% trong toàn bộ lifetime → bật hoặc xóa, không có trạng thái "để đó".
3. **Missing governance:** thiếu **owner / ticket / expiry** — enforce qua admission webhook hoặc CI check.
4. **Conflicts:** 2 flag mutually exclusive cùng bật (evaluate mọi combination trên user sample) hoặc dependency cycle (dependency graph).

**Pipeline xử lý** (GitHub Actions weekly, PART 5.4):
```
scan code references (regex/AST) + flag service metadata
  → report 3 hạng mục
  → auto-ticket gán cho owner
  → 14 ngày không claim → auto-archived (luôn trả default)
  → PR tự động remove dead code branch (cần human approve)
```

**Với flag owner cho là còn cần (grace period):** ticket được claim → owner phải **update metadata**: gia hạn expiry + ghi lý do (vd. "ops flag vĩnh viễn" → chuyển loại sang ops flag, exempt khỏi 90-day rule) → flag quay về Active/Clean. Nếu owner không claim trong 14 ngày → auto-archive. Điểm chốt (post-mortem PART 11): hygiene là **continuous process có gate**, không phải one-time cleanup — flag không có expiry thì PR review reject, không có ticket thì CI fail.

---

### C. Câu mở (2 câu phân tích)

#### Câu 9 (C9): 3 tiers (payment / recommendation / admin dashboard) — thiết kế progressive delivery cho từng tier. Tại sao cùng 1 strategy cho cả 3 là sai?

**Đáp án:**

| Tier | Strategy | Gates | Rollback |
|---|---|---|---|
| **(a) Payment processing** | **Blue-green** + manual approval gate | Pre-flight health 30s soak test → human bấm switch (regulated: phải có người chịu trách nhiệm trong audit log); DB migrate expand-contract bắt buộc | Revert selector ~1 giây; keep blue ReplicaSet warm (scale 0, không delete) |
| **(b) Recommendation engine** | **Canary qua Argo Rollouts** (5→25→50→100%) | AnalysisTemplate: error rate < 0.1% vs baseline, p99 < 500ms, business KPI (CTR) ±2σ, `failureLimit: 3`, min sample 1000, `startingStep: 2` (warm-up) | Auto: fail 3 lần → abort, canary scale 0, traffic ở stable; manual `kubectl argo rollouts abort` |
| **(c) Internal admin dashboard** | **Rolling update** (K8s default) hoặc flag đơn giản | Synthetic tests CI, health probe; error budget lỏng (internal, low criticality) | `kubectl rollout undo` — vài phút được chấp nhận |

**Tại sao cùng 1 strategy là sai** (Decision Framework 5 câu hỏi PART 9 + Failure scenarios):
- Payment cần **instant rollback** + không cho mixed experience → blue-green; dùng canary = rollback chậm 2 phút, dùng rolling = rollback vài phút → cả 2 vi phạm SLA 99.99%.
- Recommendation cần **gradual exposure + metrics-driven auto decision** → canary; dùng blue-green = 2× infra **vô nghĩa** vì không cần instant switch toàn bộ, và mất early warning ở 5% traffic (blast radius nhảy 5% → 100% ngay khi switch).
- Admin dashboard dùng blue-green = **lãng phí 2× resources** cho tier không critical — đúng câu "blue-green chỉ cho critical services" (lesson 5 của Staff PART 11).
- Mỗi tier có risk tolerance, criticality, business constraint khác nhau → blast radius và detection time cần kẹp ở mức khác nhau — đó chính là công thức `Blast Radius = (Traffic % × Severity) / Detection Time` với Traffic% và Detection Time tối ưu **khác nhau** từng tier.

---

#### Câu 10 (C10): Healthcare SaaS (1M users, HIPAA, 99.99% SLA) — flags có thể chứa PHI? Thiết kế audit trail + rollback procedure. Balance "instant rollback" vs "mọi thay đổi phải có approval"?

**Đáp án:**

**1. Flags có chứa PHI không — KHÔNG nên, nhưng thực tế có thể rò rỉ:**
- Targeting attributes có thể vô tình chứa PHI: `patient-status=HIV+`, `diagnosis=X` làm attribute value → PHI **đi sang flag service** (Bảng 3 PART 9: user attributes gửi vendor = cần DPIA/DPAs). Rule: **flag targeting chỉ dùng quasi-identifiers đã pseudonymize** (plan tier, region, hashed userId) — không bao giờ dùng clinical attributes làm targeting key; nếu bắt buộc phân tầng theo clinical data thì quyết định phải evaluate **local** trên data đã lưu, không đẩy lên flag service.
- Do đó: **self-hosted flag service bắt buộc** (Unleash self-host — như case study PART 11 Phase 1 với fintech), data sovereignty toàn bộ, mọi mutation audit trail (PART 5.4: "Tại sao user này thấy feature X lúc 14:32?" phải trả lời được bằng 1 query).

**2. Audit trail requirements** (mọi thay đổi flag, PART 5.4 + governance):
- Log bất biến (append-only, WORM/audit stream): `{actor, timestamp, flag, from-value, to-value, approval, ticket}`.
- CI/admission webhook: flag thiếu ticket/expiry → **CI fail**; thiếu owner → PR reject.
- Retention theo HIPAA (thường 6+ năm); log bất biến chống tamper (hash chain / immutable storage).
- Queryable: "user này thấy feature nào, khi nào, qua % traffic nào" = 1 query — bắt buộc cho incident investigation & compliance audit.

**3. Rollback procedure cho regulated data:**
- Code/flag rollback: flag flip instant, không đụng data.
- Data rollback: **không bao giờ** dựa vào "undo data" — mọi migration healthcare data phải expand-contract + backup point-in-time; contract phase chỉ sau khi mọi instance đã upgrade và data đã được verify.
- Dual-control: thay đổi flag ảnh hưởng PHI → cần 2 người approve (maker-checker), ghi cả 2 vào audit log.

**4. Balance instant rollback vs approval:**
- **Tách 2 loại thay đổi:** (i) **Rollback / kill switch** = instant, không cần approval trước (vì tắt feature = giảm rủi ro, approval sau trong incident log); (ii) **Rollout / bật feature mới** = cần approval gate (human bấm nút như blue-green payment PART 11 Phase 3) + có thể qua canary với gates tự động làm prep.
- Mô hình: **automation prepare, human approve** — máy chuẩn bị evidence (soak test pass, analysis xanh), con người approve đúng chỗ compliance yêu cầu, nhưng rollback khẩn cấp thì **luôn mở** (đúng lesson 5 PART 11: automate mọi thứ có thể nhưng giữ manual gate ở đúng chỗ compliance yêu cầu).
- Cân bằng cụ thể: blast radius của "rollback không cần approval" = feature tắt → users về behavior cũ đã production-approved = an toàn; blast radius của "rollout không approval" = PHI exposure/bug → không chấp nhận được → approval bắt buộc bên này.

---

### D. Câu luận (1 câu essay)

#### Câu 11 (C11): Progressive delivery strategy đầy đủ cho healthcare SaaS (1M users, HIPAA, 99.99% SLA): (1) strategy từng loại service; (2) PHI trong flags; (3) audit trail; (4) rollback regulated data; (5) cost optimization — mỗi quyết định kèm trade-off.

**Đáp án (khung chấm: đủ 5 ý + trade-off mỗi ý):**

**(1) Chiến lược theo loại service** — phân loại criticality (PART 7.3, Decision Framework PART 9):
- Payment/billing core → **blue-green + manual approval** (instant rollback bắt buộc, business không cho mixed experience) — trade-off: 2× infra, đổi lấy rollback ~1s.
- Clinical API, patient records read path → **canary Argo Rollouts** với gates chặt (error < 0.1%, p99 < 500ms, business KPI clinical correctness, min sample lớn) — trade-off: cần Prometheus + mesh + observability đầu tư trước, đổi lấy blast radius 5% thay vì 100%.
- Non-critical (marketing pages, internal admin, experimentation) → **feature flags** (runtime toggle, decouple deploy/release) — trade-off: +code complexity từng branch → bắt buộc hygiene pipeline.
- Lộ trình theo thứ tự (Staff PART 11): flags → observability → canary → blue-green cho core → hygiene automation — mỗi phase chứng minh bằng metric trước khi phase sau bắt đầu.

**(2) PHI trong feature flags:**
- Targeting attributes KHÔNG chứa PHI — chỉ quasi-identifiers pseudonymized; self-hosted flag service bắt buộc (data sovereignty); flag values/keys không encode clinical data; DPIA cho mọi attribute flow. Trade-off: self-hosted = ops overhead (server, upgrades, on-call) thay vì 15 phút signup SaaS — chấp nhận vì HIPAA không cho PHI ra ngoài.

**(3) Audit trail:**
- Append-only log mọi mutation: actor/timestamp/flag/from/to/approval/ticket; retention ≥ 6 năm; admission webhook chặn PR thiếu ticket/expiry; dual-control cho flag ảnh hưởng PHI. Trade-off: friction khi tạo flag (CI fail nhiều hơn) → giảm velocity tạo flag rác, chấp nhận được so với penalty HIPAA.

**(4) Rollback regulated data:**
- Flag/code: instant flip, không cần approval trước (giảm rủi ro), approval ghi sau.
- Data: expand-contract bắt buộc, migration backward-compatible ≥ 1 release, CI chạy test version cũ trên snapshot mới; không bao giờ drop/rename trong 1 release. Blue-green switch có manual approval sau soak test (automation prepare, human approve). Trade-off: expand-contract sống 2-3 release (dual-write cost) → đổi lấy rollback 2 chiều bất cứ lúc nào trong transition.

**(5) Cost optimization:**
- Blue-green inactive environment scale về 0-1 replicas (không delete) — trade-off: cold-start 10-60s khi rollback bất ngờ → chỉ accept cho tier chấp nhận được, core payment giữ warm. Flags thay thế A/B infra đắt tiền. Canary thay blue-green cho tier không cần instant switch → tiết kiệm 2× infra. Hygiene automation: 500+ flags archived → -15% codebase complexity (case study). Trade-off tổng: progressive delivery tốn tiền infra/observability ban đầu → giảm incident cost (1 incident 100K users > cả 2× compute insurance).

**Rubric essay:**

| Điểm | Tiêu chí |
|---|---|
| 5/5 | Đủ 5 ý, mỗi ý có trade-off cụ thể (không generic), số liệu/claim đúng bài (5→25→50→100, 2× cost, expand-contract, self-hosted, dual-control), nhất quán với case study PART 11 |
| 4/5 | Đủ 5 ý, trade-off chung chung ở 1-2 ý hoặc thiếu 1 chi tiết compliance |
| 3/5 | Đủ 4/5 ý hoặc trade-off chỉ nêu "đổi lấy..." ở 1 ý |
| 2/5 | 3 ý trở xuống, hoặc nhầm chiến lược (vd. canary cho payment) |
| ≤1/5 | Chỉ liệt kê tên chiến lược, không giải thích trade-off |

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **LAB-74-01** | Feature Flag System Implementation | **60–90 phút** | Java 17+, Redis 7+, Maven, Node 18+ (admin UI) |
| **LAB-74-02** | Argo Rollouts Canary Deployment | **60–90 phút** | K8s 1.25+, Argo Rollouts controller, Prometheus |
| **LAB-74-03** | Blue-Green Deployment Controller | **60–90 phút** | Node 18+, K8s cluster + kubectl, Slack webhook |
| **Tổng 3 lab** | | **180–270 phút** | Khuyến nghị làm đủ 3; nếu thiếu thời gian/infra: bắt buộc LAB-74-01 (chạy được offline, giống Code 1) + ít nhất 1 trong 02/03 |

---

### LAB-74-01 — Feature Flag System Implementation (60–90 phút)

**Mục tiêu:** Self-hosted flag service Java + Redis với evaluator caching/fallback.

**Gợi ý các bước:**
1. Spring Boot 3 + `spring-boot-starter-data-redis` / `web` / `validation`.
2. Entity `Flag`: `name`, `description`, `rolloutPercent`, `requiredAttrs` (JSON), `status` (CREATED/ACTIVE/DEPRECATED/ARCHIVED), `owner`, `ticket`, `expiresAt`.
3. `POST /api/flags/evaluate` body `{flagName, userId, attrs}` — port logic từ **Code 1** (`FeatureFlagEvaluator.java`): FNV-1a bucketing, attribute AND trước %, cache key **phải fingerprint attributes** (bug kinh điển PART 3 AC2).
4. Targeting: percentage stable bucketing, attribute AND, time-based (`activateAt`/`deactivateAt`).
5. Cache: Redis TTL 5s + pub/sub `flag-updated` invalidate ngay (TTL chỉ là safety net).
6. Admin UI: list flags, CRUD form, evaluation preview (nhập userId → kết quả + lý do "bucket 42 >= rollout 10").
7. Audit: mọi mutation ghi `{actor, timestamp, flag, fromValue, toValue}` vào Redis Stream.

**AC:**
1. **AC1:** flag rollout 10% → 1000 evaluate/1000 userId khác → **100±15** true; userId lặp = cùng kết quả (determinism).
2. **AC2:** rule `country=US` → 500 US = 500 true, 500 VN = 0 true.
3. **AC3:** kill Redis/service → SDK vẫn trả từ cache/local fallback, **0 exception** trong app log, latency không tăng quá 2×.
4. **AC4:** admin UI show analytics 24h: tổng evaluate/flag, true/false ratio, top 10 users.

**Deliverables:** `FeatureFlagService.java`, `FlagEvaluator.java`, `admin-ui/`, `docker-compose.yml`, `README.md` + ảnh 4 AC.

**Hint:** FNV-1a trong evaluator — **không** dùng `String.hashCode()` (JDK không guarantee ổn định). Pub/sub: nhận `flag-updated:{name}` → `cache.evict(name)`.

**Rubric:**

| Điểm | Tiêu chí |
|---|---|
| 4/4 | Đủ 4 AC, số liệu đo thật (100±15, 500/0), fallback không exception, có admin UI + audit log |
| 3/4 | Đúng AC1-AC3, AC4 thiếu analytics hoặc audit log |
| 2/4 | Evaluator chạy được nhưng thiếu cache/pub-sub hoặc AC3 fail (exception khi Redis down) |
| ≤1/4 | Chỉ copy Code 1, không có service API/Redis/AC |

---

### LAB-74-02 — Argo Rollouts Canary Deployment (60–90 phút)

**Mục tiêu:** Deploy canary với analysis Prometheus — quan sát auto-promote và auto-rollback.

**Gợi ý các bước:**
1. Install controller: `kubectl create namespace argo-rollouts && kubectl apply -n argo-rollouts -f .../argo-rollouts/stable/manifests/install.yaml`.
2. Rollout manifest theo **Code 3**: replicas 3, steps `5→25→50→100`, pause 1-2 phút.
3. AnalysisTemplate: `error_rate` + `latency_p99`, `successCondition`/`failureCondition` như Code 3.
4. `startingStep: 2`, `failureLimit: 3`.
5. `kubectl argo rollouts get rollout checkout-service -w` — watch real-time.
6. Trigger: `set image checkout=argoproj/rollouts-demo:9` → observe step-by-step.
7. Simulate failure: image lỗi (`:doesnotexist` → ImagePullBackOff) → auto-rollback.
8. `kubectl argo rollouts dashboard` → visualization + metrics đính kèm.

**AC:**
1. **AC1:** canary bắt đầu 5%, pause đúng 60s (step `✔ Completed` sau 60s, không tức thì).
2. **AC2:** analysis pass (error < 0.1%) → tự promote 25% **không can thiệp tay**, log `successful: 4/4`.
3. **AC3:** inject lỗi → fail 3 lần → **auto-rollback** về stable, stable RS healthy, canary pods scale 0.
4. **AC4:** dashboard/CLI thể hiện step-by-step + giá trị metrics từng step (screenshot).

**Deliverables:** `rollout.yaml`, `analysis-template.yaml`, `prometheus-rules.yaml` (nếu cần), `README.md` (2 ảnh: happy path + failure path).

**Hint:** Chưa có Prometheus → `stable/prometheus` Helm chart; `argoproj/rollouts-demo` đã expose `http_requests_total`. Fail nhanh: `set image ...:doesnotexist`.

**Rubric:**

| Điểm | Tiêu chí |
|---|---|
| 4/4 | Đủ 4 AC, có ảnh cả 2 paths, giải thích được startingStep/failureLimit end-to-end |
| 3/4 | Đúng AC1-AC3, AC4 thiếu screenshot hoặc metrics values |
| 2/4 | Rollout chạy được nhưng analysis không thực sự query Prometheus (hardcode pass) hoặc không demo auto-rollback |
| ≤1/4 | Chỉ apply manifest, không observe được promote/rollback |

---

### LAB-74-03 — Blue-Green Deployment Controller (60–90 phút)

**Mục tiêu:** TypeScript controller blue-green trên cluster thật: health → switch → verify → rollback → Slack.

**Gợi ý các bước:**
1. 2 Deployments `app-blue`/`app-green` (label `color=blue|green`), 3 replicas mỗi bên.
2. 2 ClusterIP Services theo color + main `app-svc` selector `{color: blue}` ban đầu.
3. Controller mở rộng **Code 4**: thay mock bằng `@kubernetes/client-node` (read pods, patch service, scale deployment).
4. Health thật: `GET http://{podIP}:8080/health`, retry 3×, timeout 5s/attempt, fail nếu ANY unhealthy (hoặc > 20%).
5. Switch: `patchNamespacedService(app-svc, {spec:{selector:{color:'green'}}})`.
6. Verify: endpoints của `app-svc` → green pods; 10 probe requests qua service → tất cả 200.
7. Rollback: verify fail → patch về blue ngay; post-switch health monitor 30s fail → revert + scale green 0.
8. Slack webhook: timestamp, from→to, image tags, verify result, actor (`$USER`).

**AC:**
1. **AC1:** blue 100% → switch sang green **< 10 giây** (đo bằng `kubectl get endpoints -w`), 0 request 5xx trong window switch.
2. **AC2:** kill 1 pod green trước switch → **không đổi selector** (pre-flight abort); hoặc post-switch fail → revert < 5 giây. Selector chứng minh `{color: blue}` sau abort.
3. **AC3:** switch OK → blue pods scale 0 (chỉ còn green), blue **ReplicaSet vẫn tồn tại** (không delete).
4. **AC4:** Slack message có ISO timestamp, `blue -> green`, image tag đích, verify result.

**Deliverables:** `blueGreenController.ts`, `k8s-manifests/`, `package.json`, `README.md` (log chứng minh AC1-4).

**Hint:** Cluster thật cần **readiness gate** — sau patch selector, chờ `kubectl get endpoints app-svc` trả đúng 3 IPs green trước khi declare success; endpoints propagation 0.5-2s, verify quá sớm = false negative → rollback oan. Scale down = `scale=0` không `delete` (giữ `kubectl rollout undo`).

**Rubric:**

| Điểm | Tiêu chí |
|---|---|
| 4/4 | Đủ 4 AC, có log chứng minh < 10s switch, pre-flight abort selector không đổi, RS giữ lại, Slack payload đủ trường |
| 3/4 | Đúng AC1-AC3, AC4 Slack thiếu field hoặc chưa verify bằng mock/channel |
| 2/4 | Switch chạy được nhưng thiếu verify/rollback path hoặc luôn đổi selector kể cả pre-flight fail |
| ≤1/4 | Chỉ chạy Code 4 mock, không nối cluster thật |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| LAB-74-01 — Flag service 4 AC | 4 |
| LAB-74-02 — Canary 4 AC | 4 |
| LAB-74-03 — Blue-green 4 AC | 4 |
| Giải thích kỹ thuật (why gates/rollback/hygiene, không chỉ what) | 4 |
| Vệ sinh lab (output thật, ghi phiên bản Java/Node/K8s, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** thiếu LAB-74-01; nếu chỉ làm 2 lab thì tối đa 15/20 kèm lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** lý thuyết ~**100–130 phút** + lab **180–270 phút** → **~5–7 giờ** cho full lesson.

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First: 15 deploy × 2% risk):** 10 phút
- **PART 3 (Runnable Code ×4: FeatureFlagEvaluator.java, canary_analysis.py, canary-rollout.yaml, blueGreenSwitch.ts):** 25 phút — chạy thật cả 4 file, đối chiếu expected output
- **PART 4–5 (First Principles blast radius + Deep: flag architecture, Argo, blue-green, hygiene):** 30 phút
- **PART 6–8 (Mermaid ×4 + Netflix/Google/e-commerce + 4 failures):** 25 phút
- **PART 9 (Trade-offs ×3 bảng + Decision Framework 5 câu):** 15 phút
- **PART 10 (3 labs):** 180–270 phút
- **PART 11–12 (Case study fintech 4 phase + Assessment 11 câu):** 35 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2.5h):** PART 1–9 lý thuyết + chạy 4 code artifacts (đặc biệt `canary_analysis.py` 4 gates và `blueGreenSwitch.ts` AC1-AC3) → bắt đầu **LAB-74-01** (60–90 phút).
2. **Ngày 2 (~2.5h):** **LAB-74-02** + **LAB-74-03** (cần cluster; nếu không có cluster thì thay bằng chạy Code 3/4 + mô tả AC trên kind/minikube) → đọc PART 11 case study fintech 4 phase kèm số liệu outcomes.
3. **Ngày 3 (~1.5h):** PART 12 assessment 11 câu (tự chấm ≥ 9/11, đặc biệt C9/C10/C11 trade-off analysis) + 8 flashcards + lập roadmap theo 5 câu hỏi Decision Framework cho 1 service team thật của bạn.

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: 4 chiến lược = Flags (runtime toggle) / Canary (traffic dần 1→100%) / Blue-Green (2 env, switch instant) / Rolling (batch pods)
- F2: `Blast Radius = (Traffic % × Severity) / Detection Time` — target < 5%, attack cả 2 lever
- F3: Deployment ≠ Release; flag decouple — deploy 15 lần/ngày, release là business decision
- F4: 4 loại flag: Release (xóa sau rollout+2 tuần), Experiment (tuần-tháng), Ops (vĩnh viễn), Permission (tied billing)
- F5: Flag hygiene = dọn stale (>90 ngày), never-enabled, missing governance; continuous process có gate
- F6: Expand-contract 3 phase: Expand → Migrate dual-write → Contract (chỉ khi mọi instance upgrade); rollback 2 chiều trong transition
- F7: Blue-green cho critical (payment, 2× cost là insurance), canary cho non-critical có metrics pipeline
- F8: 4 gates canary: threshold → latency → significance (p<α) → sample size (n≥1000) — mỗi gate chặn 1 false-negative khác

**Completion Criteria (PART 14) — checklist:**
- ✅ Phân biệt 4 chiến lược theo blast radius, rollback time, infra cost (bảng PART 9)
- ✅ Chạy được `FeatureFlagEvaluator.java`, giải thích AC1-AC3 + tại sao cache key fingerprint attributes
- ✅ Chạy được `canary_analysis.py`, gọi tên 4 gates + loại false-negative từng gate
- ✅ Đọc được `canary-rollout.yaml`: setWeight, startingStep, failureLimit
- ✅ Chạy được `blueGreenSwitch.ts`, giải thích pre-flight vs verify là 2 cửa khác nhau
- ✅ Viết được expand-contract 3 phase cho 1 schema change mẫu
- ✅ Chạy được `flag_hygiene.py`, giải thích 3 hạng mục report + GitHub Actions automation
- ✅ Trả lời được 5+3+2+1 = 11 câu assessment (tự chấm ≥ 9/11)
- ✅ Kể lại case study fintech 4 phase + outcomes: blast radius 100%→3%, deploy 15→50/ngày, MTTR 45→5 phút, 500+ flags archived, codebase -15% complexity
- ✅ Lập progressive delivery roadmap cho 1 service team thật theo 5 câu hỏi Decision Framework

**5 lesson của Staff (PART 11) cần nhớ:**
1. Bắt đầu với **feature flags** — đầu tư thấp nhất, impact cao nhất.
2. Đầu tư **observability trước** progressive delivery — không metrics thì không automate gates.
3. Flag hygiene là **continuous process có automation**, không phải one-time cleanup.
4. Blue-green **chỉ** cho critical services — 2× cost là insurance, không phải default.
5. **Automate** mọi thứ có thể, nhưng giữ **manual gate** đúng chỗ compliance yêu cầu (payment switch).
- Thứ tự vàng: **flags → observability → canary → blue-green → hygiene** — mỗi phase chứng minh bằng metric trước khi phase sau bắt đầu.

---

**Kết thúc Answer Key – Lesson 74**
