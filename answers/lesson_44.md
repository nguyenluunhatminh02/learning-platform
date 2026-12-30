# Answer Key — Lesson 44: Ra Quyết Định Kỹ Thuật và Architecture Decision Records (ADR)

> Nguồn: `lessons/stage-06/lesson_44.html` (Stage 6 · Module Technical Decision Making · Lesson 44).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment — 11 câu), gợi ý/đáp án chi tiết + rubric cho 3 lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm trong bài (PART 13 Flashcards, test cases trong lab, PART 14 Checklist).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — One-way door vs two-way door; ví dụ trong e-commerce platform.**

- **Phân biệt:**
  - **One-way door** = quyết định **irreversible** (hoặc impact `critical` theo Code Example 2: `irreversible OR critical → one-way door`) — sai thì không quay lại được (hoặc chi phí quay lại rất lớn) → bắt buộc **full review + full ADR**, có Staff/Principal tham gia, thường cần migration/rollback plan.
  - **Two-way door** = quyết định **reversible** — sai thì đổi lại được, chi phí đảo ngược chấp nhận được → decide **fast**, process nhẹ (lightweight ADR hoặc delegate), monitor rồi điều chỉnh. Đây là thuốc giải cho decision paralysis (Failure 5).
  - Điểm mấu chốt: **sự khác biệt nằm ở chi phí và khả năng đảo ngược, không ở độ "quan trọng" trừu tượng** — và classification phải làm **trước** khi bàn (không thì mỗi lần lại thương lượng lại process).
- **Ví dụ e-commerce:**
  - *One-way door:* chọn database cho transaction/inventory (PostgreSQL vs MongoDB vs DynamoDB — migration data hàng triệu sản phẩm rất tốn); chọn cloud provider (EKS/GKE — contract, data residency, exit cost); quyết định dùng self-hosted Kafka.
  - *Two-way door:* chọn logging library (Winston vs Pino — đổi được trong vài giờ); chọn API framework cho service mới; chọn convention đặt tên cache key; chọn UI component library.

**Câu 2 — Lifecycle của ADR; tại sao không bao giờ delete.**

- **Lifecycle:** `Proposed` (đang thảo luận, có self-loop revise nhiều lần) → `Accepted` (deciders approve, implementation bắt đầu) → hoặc `Deprecated` (không còn valid nhưng chưa có replacement) → hoặc `Superseded` (bị thay bởi ADR mới, có link `supersededBy` hai chiều). `Superseded` là terminal state nhưng **record vẫn tồn tại**. Transition không hợp lệ bị chặn (chỉ `proposed` mới `accept` được — Code Example 1).
- **Không delete vì:**
  1. **Institutional memory:** "Chúng ta đã từng thử X và từ bỏ vì Y" ngăn team lặp lại sai lầm — lịch sử quyết định là data quý giá.
  2. **Context cho tương lai:** 5 năm nữa ai đó cần biết *bối cảnh* quyết định có còn đúng không, không chỉ biết kết quả.
  3. **Auditability:** fintech/healthcare phải chứng minh được *tại sao* kiến trúc là như vậy — xóa = mất audit trail.
  4. **Nguyên tắc bất biến #4:** ADR là living documents — supersede được, delete thì không. Delete ADR = lose organizational learning.

**Câu 3 — Thành phần của một ADR hiệu quả và vì sao mỗi phần quan trọng.**

| Thành phần | Trả lời | Vì sao quan trọng |
|---|---|---|
| **Header** (id, title, date, status, deciders) | Cái gì, khi nào, ai? | Xác định identity + accountability; ID không tái sử dụng; tooling index/search được |
| **Context** | Vấn đề là gì? | Quan trọng **bằng** decision (nguyên tắc #2) — without context, future reader không biết quyết định còn đúng không |
| **Decision** | Chọn gì, tại sao? | Không chỉ "chọn X" mà "chọn X **vì Y**" — rationale mới là thứ chống lại việc re-litigate |
| **Consequences** (positive + negative + risks) | Được gì, mất gì, rủi ro gì? | Phải **balanced** (nguyên tắc #3) — chỉ list positive = propaganda, không phải engineering; negative cũng là dấu hiệu trưởng thành |
| **Alternatives** (ít nhất các lựa chọn thật) | Vì sao không chọn phương án kia? | Chống strawman; chứng minh decision là kết quả của evaluation, không phải preference |
| **Assumptions** | Điều gì phải đúng để quyết định hợp lệ? | Phần dễ bị quên nhất — quyết định thời điểm revisit ("revisit at 100K users") |
| **Compliance / Notes** | Đáp ứng requirement gì, còn gì nữa? | Regulatory evidence (fintech); references, meeting notes |

**Câu 4 — `deprecated` vs `superseded`.**

- **`deprecated`:** quyết định **không còn valid** nhưng **chưa có replacement** — ví dụ: "dừng dùng Redis cho cache này vì chi phí" mà chưa chốt phương án thay thế. Dùng khi reality thay đổi và chưa có ADR mới.
- **`superseded`:** quyết định **bị thay thế bởi một ADR mới cụ thể** — ADR cũ có field `supersededBy: ADR-00XX`, ADR mới trỏ ngược lại (bi-directional links). Dùng khi đã có quyết định thay thế chính thức.
- **Khi nào dùng cái nào:** có replacement → `superseded` (với link); hết valid mà chưa thay → `deprecated`. Trong cả hai: record không bị xóa; nếu sau này có replacement cho cái `deprecated` thì chuyển sang `superseded`.

**Câu 5 — Vì sao decision classification quan trọng? ADR cho mọi decision nhỏ → vấn đề gì?**

- **Quan trọng vì:** classification quyết định *process* (ai tham gia, bao nhiêu thời gian, document nặng hay nhẹ). Không có framework → mỗi quyết định lại thương lượng lại cách quyết → decision paralysis; hoặc quyết định one-way door bị xử lý như two-way door (rủi ro lớn) và ngược lại (chậm vô ích). Classification trả lời thẳng câu hỏi "có cần ADR không".
- **ADR cho mọi decision nhỏ → ADR Fatigue (Failure 1, mức nghiêm trọng: cao — giết cả practice):**
  - 50+ ADRs trong 3 tháng, phần lớn low-impact → engineers **stop đọc** ADRs.
  - ADR quan trọng bị **bury trong noise**.
  - Viết ADR trở thành bài tập đánh dấu checkbox — mất niềm tin vào process.
  - **Detection:** audit hàng quý, nếu <30% ADR là high-impact → đang over-document.
  - **Giải pháp:** ngưỡng `impact >= medium OR cost >= high` mới cần ADR; quyết định nhỏ → Slack thread / PR comment (lightweight); full ADR chỉ cho one-way door.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — 50 ADRs, 30 accepted 2 năm không update, implementation lệch ADR. Concrete steps.**

Phân tích gốc: đây là **Failure 2 (Stale ADRs)** kết hợp **Failure 4 (Orphan)** — không có owner, không có review process. Đề xuất steps:

1. **Audit nhanh (tuần 1):** quét toàn bộ `docs/adr/` — với mỗi ADR: (a) còn owner không, (b) implementation có match ADR không (grep dependency/config đối chiếu claim, vd ADR nói "use PostgreSQL" → check `package.json`/migration), (c) gắn nhãn `stale-suspected` cho cái lệch.
2. **Phân loại kết quả audit (tuần 1–2):** 3 nhóm — (i) vẫn đúng → giữ `accepted`, cập nhật date/review note; (ii) sai nhưng chưa thay → chuyển `deprecated`; (iii) đã bị thay thế → viết ADR mới ngắn, chuyển cái cũ thành `superseded` + link. **Không xóa cái nào.**
3. **Assign owner (tuần 2):** mỗi ADR có owner (person hoặc team); ADR của người đã nghỉ → reassign qua offboarding checklist.
4. **Thiết lập guardrail định kỳ:** (a) **quarterly review** trong architecture meeting — mọi active ADR phải review; (b) **CI check** tự động verify claim (grep "uses PostgreSQL" trong ADR → check dependency); (c) rule: ADR `accepted` quá 6 tháng chưa review → auto-flag.
5. **Communication:** ghi kết quả audit vào README index (status rõ ràng) + short retrospective "tại sao 30 ADRs stale" → đổi process (không phải blame). Mục tiêu: team **trust lại** ADRs vì chúng đúng.
6. **Chống political ADRs song song:** đảm bảo từ nay ADR viết **trước** implementation, không phải viết lại quá khứ để khỏa lấp.

**Câu 7 — Review ADR "Adopt GraphQL thay vì REST" với lý do "GraphQL là tương lai".**

- **Đánh giá:** ADR này yếu ở gần như mọi chiều — verdict hợp lý: **`request-changes`** (hoặc reject nếu author không cải thiện). Lý do:
  - **"GraphQL là tương lai" = vague hype, không phải technical rationale** (giống Failure 3 — strawman/hype thay cho evaluation; giống issue #7 trong Lab 3: "This is the future of software").
  - **Chỉ 1 alternative + strawman comparison:** REST bị vẽ với cons mạnh/pros yếu → không phải evaluation thật. Cần ít nhất: REST + GraphQL + tRPC/REST+OpenAPI, hoặc REST với BFF/compound queries.
  - **Thiếu context:** team size, client diversity (mobile/web/third-party?), caching needs, team expertise, existing REST investment — GraphQL phù hợp khi nhiều client với data shapes khác nhau; không phù hợp nếu chỉ 1 client và REST đã ổn.
  - **Thiếu consequences:** không có negative (GraphQL: cache complexity, N+1 queries, authorization phức tạp hơn, tooling maturity, learning curve) → không balanced (nguyên tắc #3).
- **Câu hỏi đặt ra cho author:**
  1. Pain point cụ thể của REST hiện tại là gì — **số liệu** (over-fetching bao nhiêu %, số round-trip, BFF đã thử chưa)?
  2. Đã evaluate alternatives nào ngoài REST? Vì sao không phải tRPC / REST + GraphQL gateway / chỉ cần pagination đúng?
  3. Cost: migration effort, learning curve, team có kinh nghiệm GraphQL không?
  4. Consequences negative đâu? (caching, file uploads, authorization, error handling, monitoring)
  5. Assumptions gì? Khi nào revisit? Exit strategy nếu không ổn?
  6. Decision này one-way hay two-way? (service contract đổi → một phần one-way với external clients)
- **Recommendation:** yêu cầu viết lại với ≥3 alternatives thật, consequences balanced, cost analysis; nếu là multi-team/external API → thêm RFC review window.

**Câu 8 — Hai team chọn Kafka và RabbitMQ cho cùng use case mà không biết nhau; Principal xử lý + prevent.**

- **Xử lý ngay:**
  1. **Không để "team nào push mạnh hơn thắng"** — escalation lên architectural forum (đúng PART 5.4 conflict resolution).
  2. **Classify trước:** đây one-way door + multi-team → RFC, Principal làm **decider-facilitator** (không quyết thay team, tạo quy trình để team resolve trên bằng chứng chung).
  3. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer): ops burden, TCO 3 năm, reliability/ordering, team velocity, exit cost — rồi weighted scoring + TCO/sensitivity thay cho thương lượng cảm tính (như case ShopFleet: 4.40 vs 3.10 vs 2.30).
  4. **Consult cả team sẽ MẤT lợi ích** (devil's advocate rẻ nhất); review window ~5 ngày, silence = dissent.
  5. **Kết quả có cấu trúc:** standard cho service mới + migration path cho service cũ (tách quyết định lớn thành các quyết định nhỏ có reversibility khác nhau — bước phá deadlock); ADR ghi rõ cả quyết định "team B **không** migrate, đây là chủ đích"; revisit date + kill criteria.
- **Prevent tương lai:**
  1. **Draft ADR sớm với status `proposed`** + announce trong channel chung trước khi finalize — mọi team thấy quyết định liên quan trước khi chốt.
  2. **Discovery mechanism:** README index bắt buộc, tags phân cấp, ADR về cross-cutting concern đặt trong repo chung; trong code review check "ADR nào đã cover quyết định này?".
  3. **RFC checklist:** stakeholder map (affected/consulted/informed) + xác nhận đã hỏi team bị ảnh hưởng trước khi accept.
  4. **Architecture forum định kỳ** để review các ADR `proposed` cross-team.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — ADR management system cho 100 engineers, 10 teams: searchable, cross-team, notification, GitHub PR integration.**

**Architecture (4 thành phần):**

```
Authoring:     Markdown + YAML frontmatter trong Git repo (hoặc monorepo docs/adr/)
               └─ GitHub PR là primary workflow: tạo/sửa ADR = mở PR
Index/Search:  CI pipeline parse frontmatter → index (SQLite/Elasticsearch hoặc
               static README + Log4brains-style site)
Notification:  GitHub Actions trên PR events (opened/review/merged) → Slack/Email
               subscribers theo tag/team
Serving:       Static site render (browse theo status/tag/date) + API search
```

**Data model:** mỗi ADR = file `.md` với frontmatter:
```yaml
id: ADR-0193
title: "Use Confluent Cloud for event streaming"
date: 2026-03-14
status: accepted          # proposed | accepted | deprecated | superseded
deciders: [...]
owner: team-checkout      # bắt buộc — chống orphan
tags: [messaging/kafka, team/platform]
supersedes: ADR-0101      # links hai chiều
revisit_date: 2026-09-14
kill_criteria: "cost > $12K/mo OR SLO < 99.9%"
domain: checkout
```

**Workflow:**
1. `adr create` (CLI hoặc PR template) → file `docs/adr/0193-slug.md`, status `proposed`.
2. Mở **PR** → CODEOWNERS bắt buộc review từ affected team + (nếu cross-team) architectural forum; pre-read ≥24h, review window 5 ngày, silence = dissent.
3. Merge → CI: validate sections bắt buộc (Context/Decision/Consequences), update README index + search index, notify subscribers theo tag.
4. Sửa/supersede → PR mới, CI update index, notification "ADR-0101 superseded by ADR-0193".
5. Quarterly audit job: flag ADR accepted > 6 tháng chưa review, owner đã nghỉ, claim lệch implementation (grep CI).
6. **GitHub integration cụ thể:** PR template với RFC checklist; comment bot link ADR liên quan khi PR chạm file có `// See ADR-XXXX`; branch protection bắt buộc ADR review cho thay đổi kiến trúc (paths filter).

**Cross-team:** repo chung cho ADR cấp org (centralized — phù hợp <500 eng), repo service chứa ADR cục bộ với link; discovery qua index thống nhất theo `domain` + `tags`. Trade-off centralized (single source of truth, dễ search) vs decentralized (team ownership) — với 100 eng dùng **hybrid**: central index, phân tán nội dung.

**Câu 10 — Decision-making framework cho startup 10 → 100 engineers: balance velocity vs quality.**

**Khung 3 lớp theo kích thước tổ chức:**

| Giai đoạn | Quy mô | Process |
|---|---|---|
| Early | 10–20 eng | Informal: Tech Lead decide, ADR nửa trang cho quyết định quan trọng, 2-way door decide fast |
| Growth | 20–50 eng | Formalize: decision matrix bắt buộc, ADR template + owner, Staff approve one-way door |
| Scale | 50–100 eng | Governance: RFC checklist, architecture forum, quarterly ADR audit, metrics |

**Decision ladder 6 bước (khung lặp lại):** CLASSIFY (one/two-way, phạm vi) → FRAME (problem + cost of delay + constraints) → GATHER (consultation matrix: agree/consult/informed; **bắt buộc gặp team sẽ mất lợi ích**) → EVALUATE (agree tiêu chí + trọng số **trước**, rồi weighted scoring → TCO → sensitivity) → DECIDE (decider theo escalation path, timebox, ADR trong 48h) → REVISIT (metrics + revisit date + kill criteria).

**Ai quyết định gì (RACI tối giản):**

| Loại quyết định | Artifact | Thời gian | Approver |
|---|---|---|---|
| Two-way · 1 team | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team | Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| One-way · nhiều team | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review 5 ngày) | Principal (facilitator) |

**Khi nào cần ADR:** `impact >= medium OR cost >= high` HOẶC one-way door. Không cần ADR: quyết định reversible + cheap + low impact → Slack/PR comment (delegate).

**Escalation & conflict resolution:**
- Escalation path **được define trước** (khi nào cần escalate) — không thì mỗi lần thương lượng lại ai approve = paralysis.
- Conflict 2 ADR: architectural forum, chấm điểm theo criteria đã agree trước; Principal facilitator, không quyết thay.
- Decision velocity guardrail: two-way door **decide fast, reversible → sai cũng học được gì đó**; one-way door đầu tư thời gian nhưng **set deadline** — quyết định với thông tin hiện có, không chờ "đủ 100%" (không bao giờ có).
- Metrics: decision cycle time (medium decision > 2 tuần = red flag), ADR quality, adoption rate — không measure thì không improve.

---

### Part D — 1 bài tổng hợp (30 điểm)

**Câu 11 — ADR proposal cho migration monolith → microservices (fintech payment, 15 kỹ sư).**

Gợi ý cấu trúc ADR hoàn chỉnh (sẵn sàng cho review meeting CTO + Principal):

**Header:** `ADR-00xx: Incremental migration of payment monolith to microservices (strangler pattern)` · Status: `proposed` · Deciders: CTO, Principal Engineer, Staff (payments), Compliance Officer · Owner: team Payments.

**1. Classification (task 2):** **One-way door** — migration fintech payment system gần như irreversible (data schema, regulatory audit trail, cross-service transactions); phạm vi nhiều team + compliance → theo bảng: one-way · nhiều team → Design doc 1 trang + RFC checklist + TCO/sensitivity + ADR, review window 5 ngày, Principal facilitator. (Tuy nhiên **từng bước** trong strangler là reversible — tách quyết định lớn thành các quyết định nhỏ: step-by-step migration reversible ở phạm vi 1 service/lần.)

**2. Context (task 4 — business constraints):**
- Monolith: scalability bottleneck, deployment speed chậm (release hàng tuần, rollback rủi ro), team 15 kỹ sư bắt đầu chia việc không rõ boundaries.
- **Compliance:** PCI-DSS scope, audit trail mọi thay đổi; **zero-downtime** bắt buộc (payment downtime = mất tiền + vi phạm SLA 99.99%).
- CTO muốn microservices nhưng **chưa có consensus** → ADR này chính là artifact tạo consensus.

**3. Options — ĐÚNG 3 (task 3), mỗi option: 1 câu + strength + weakness + TCO:**

| Approach | Mô tả | Strength | Weakness | Khi nào thắng |
|---|---|---|---|---|
| **A. Keep monolith + modularize** | Refactor module boundaries trong monolith, không split runtime | Zero migration risk, chi phí thấp nhất, deployment giữ nguyên | Không giải quyết independent scaling; 1 team vẫn share deploy pipeline; compliance isolation khó | Team < 15 eng, pain chính là code structure |
| **B. Strangler pattern (recommended)** | Proxy route dần từng bounded context (vd: FX/currency service trước) sang service mới, monolith còn lại làm legacy | Incremental, rollback từng bước, zero downtime achievable, học dần | Chạy 2 hệ thống song song thời gian (dual-write/sync), cần strangler proxy + distributed tracing từ đầu; chi phí tạm tăng | **Fintech zero-downtime + compliance** — risk phân tán theo thời gian |
| **C. Full rewrite (big bang)** | Viết lại toàn bộ, cut over 1 lần | Kiến trúc sạch, không nợ kỹ thuật tạm | 6–12 tháng không ship feature, cut-over risk cực cao, audit trail đứt đoạn, 15 eng không đủ — **reject** | Không phù hợp fintech production |

**4. Decision:** **Strangler pattern (B)** — incremental migration, service đầu tiên = bounded context có ranh giới rõ nhất và risk thấp nhất (không phải core ledger), proxy routing tại edge, dual-write có reconciliation job.

**5. Consequences:**
- *Positive:* deploy độc lập từng service, scale theo bottleneck thật, rollback từng bước, compliance scope tách dần.
- *Negative:* latency hop thêm qua proxy, distributed data consistency (saga/outbox thay vì ACID trong monolith), ops burden tăng (tracing, service discovery), team phải học distributed systems.
- *Risks:* dual-write mất sync (mitigate: outbox + reconciliation), scope creep (mitigate: non-goals + RFC), expertise thiếu (mitigate: hiring/training 1–2 SRE, bắt đầu với 1 service).

**6. Assumptions:** team có thể upskill distributed systems trong 3 tháng; compliance chấp nhận gradual scope change; strangler proxy không trở thành bottleneck (p99 < 10ms add). *Revisit sau khi 3 services migrate.*

**7. Success metrics + rollback (task 5):**
- Metrics: deployment frequency (từ hàng tuần → hàng ngày cho service đã tách), p95 latency payment API không tăng >5%, 0 failed reconcile trong 30 ngày, MTTR giảm.
- Rollback: mỗi step strangler có feature flag — route trả về monolith nếu service mới fail; rollback plan bắt buộc trong RFC checklist; không bao giờ migrate ledger core cho tới khi ≥3 service kia ổn định.

**8. Stakeholders cần approve (task 6):** CTO (decider cuối), Principal Engineer (facilitator/architectural review), Compliance Officer (PCI-DSS — non-negotiable), Staff Engineer payments (technical), Tech Lead mobile/checkout (affected), VP Engineering (budget/headcount). Consultation matrix: ai phải AGREE (CTO, Compliance, Principal) / CONSULT (affected team leads) / INFORM (toàn engineering — qua RFC + all-hands).

*(Giữ design doc ≤ 600 từ cho pre-read; meeting 30 phút — không đọc doc trong meeting.)*

**Rubric tự chấm PART 12 (từ bài):** câu hiểu biết đạt khi có ≥3 ý chính (khái niệm + cơ chế + ví dụ); tình huống có phân tích nguyên nhân + concrete steps; thiết kế có architecture/data model/workflow + trade-off; tổng hợp ADR có classification + ≥3 alternatives thật + constraints + metrics/rollback + stakeholders.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Viết ADR Đầu Tiên: Chọn Database cho E-commerce Platform

**Ước lượng thời gian: 40–55 phút.**

**Đáp án mẫu (điền vào `adr-template.ts`):**

- **Title:** `ADR-0001: Use PostgreSQL for shopping cart & inventory service`
- **Decision (khuyến nghị):** **PostgreSQL** — vì business requirement #1 là **strong consistency cho inventory** (ACID transactions chống oversell) và 100K products/1M users chưa đủ để phải từ bỏ relational model; PostgreSQL scale vertikal + read replica cho 100K products là đủ, ecosystem trưởng thành (tooling, hiring).
- **Context:** 100K products, 1M users; strong consistency cho inventory (không oversell); fast reads cho product catalog; team nhỏ, cần ít ops burden.
- **3 alternatives (fair evaluation, không strawman):**

| Alternative | Pros | Cons | Why not chosen |
|---|---|---|---|
| **PostgreSQL** (chọn) | ACID đầy đủ (inventory correctness), SQL quen thuộc, JSONB cho semi-structured data, ecosystem trưởng thành | Scale horizontal khó hơn NoSQL (giới hạn ~ node); schema rigid hơn | — |
| **MongoDB** | Flexible schema, scale horizontal dễ, good cho product catalog documents | Multi-document transaction historically yếu hơn (dù đã có, vẫn đắt hơn); team cần học data modeling mới; inventory consistency phức tạp hơn | Consistency cho inventory là requirement số 1 → PostgreSQL an toàn hơn, cost đổi lấy rủi ro không đáng |
| **DynamoDB** | Serverless, scale vô hạn, latency thấp | Design access pattern từ đầu (hard to change); transaction limits; **vendor lock-in**; cost khó dự đoán; SQL không có → reporting phức tạp | Lock-in + planning overhead không phù hợp team giai đoạn này; exit cost cao (one-way door phần lock-in) |

- **Consequences:** *Positive:* inventory không oversell, team ship nhanh với SQL quen thuộc, hiring dễ. *Negative:* vertical scale ceiling ~ vài triệu users; catalog search phức tạp hơn (có thể thêm Elasticsearch/Meilisearch về sau). *Risks:* hot row contention trên inventory cao cấp sale (mitigate: optimistic locking, row-level locking, queue cho flash sale).
- **Assumptions:** traffic tăng dần có thể xử lý bằng read replica trước khi cần sharding; catalog không cần full-text search mạnh ngay; 6 tháng tới không bắt buộc multi-region (nếu có → ADR mới supersede).
- **Link business requirements:** inventory correctness → ACID; catalog fast reads → indexing + replica; 1M users → capacity plan đính kèm.

**Extension (supersede):** ADR-0002 `Migrate to CockroachDB for multi-region` — context đổi (multi-region requirement mới), decision đổi vì **bối cảnh đã đổi**, không phải "chúng ta đã sai"; ADR-0001 → `superseded`, link 2 chiều.

**Test cases (self-check từ bài — cách pass):**
1. Context rõ ràng → người lạ đọc hiểu problem, constraints, requirements mà không hỏi lại.
2. Decision có rationale → "PostgreSQL **vì** consistency requirement số 1", không chỉ "chọn PostgreSQL".
3. Alternatives fair → cả 3 có pros **và** cons thật; MongoDB/DynamoDB không bị vẽ thành strawman.
4. Consequences balanced → có cả positive, negative **và** risks.
5. Assumptions explicit → "valid nếu traffic chưa cần multi-region / chưa cần sharding".

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | ADR điền đầy đủ mọi section theo template (15) · Decision + rationale rõ, defend được trước câu hỏi (15) · Ít nhất 3 alternatives fair, có why_not_chosen (10) · Consequences có positive + negative + risks (10) |
| **Performance** (chất lượng phân tích) | 20 | Trade-offs **quantify** được (cost, latency, throughput, scale ceiling) thay vì qualitative chung chung (10) · Assumptions + revisit point rõ, "6 tháng tới điều gì có thể thay đổi" được trả lời (10) |
| **Code quality** | 30 | TypeScript object hợp lệ, `JSON.stringify` chạy được, không placeholder `/* ... */` còn sót (10) · Tuân template: đúng schema `alternatives[]`, `consequences{positive,negative,risks}` (10) · Ngôn ngữ nhất quán, dễ đọc cho new hire — "nếu tôi là new hire tôi có hiểu không?" pass (10) |

---

### Lab 2 — Build ADR Management Tool (TypeScript CLI)

**Ước lượng thời gian: 60–80 phút.**

**Gợi ý lời giải từng task:**

1. **Chạy starter:** lưu `adr-cli.ts` → `npx ts-node adr-cli.ts create "Use PostgreSQL for transactions" database,transaction` → tạo `docs/adr/0001-use-postgresql-for-transactions.md` với YAML frontmatter, status `proposed`.
2. **6 commands:** `create` (sinh ID `nextId()` từ max prefix trong filename), `list` (parse frontmatter mỗi file), `search` (lowercase match title/id/tags), `accept`/`deprecate` (`setStatus` regex thay dòng `status:` **trong file** — persist, không chỉ in-memory), `supersede` (set status old → `superseded`, ideally ghi thêm `supersededBy`).
3. **Expected output** (theo bài):
   ```
   Created ADR-0001: Use PostgreSQL for transactions
   ADR-0001  [proposed]  Use PostgreSQL for transactions
   ADR-0001  [proposed]  Use PostgreSQL for transactions   # từ search "postgresql"
   ADR-0001 → accepted
   ADR-0001 → deprecated
   ```
4. **Test cases 1–6 (bài):** (1) file mới + frontmatter đúng + status proposed ✓; (2) list đủ mọi ADR kèm status ✓; (3) search "postgresql" match title/tag ✓; (4) accept → status trong **file** đổi (kiểm tra bằng `cat docs/adr/*.md`) ✓; (5) accept lần 2 → **nên reject** ("Only proposed... " — enforce consistency với Code Example 1; starter mặc định cho qua, bạn nên thêm guard); (6) `supersede ADR-0001 ADR-0002` → status `superseded` ✓.
5. **Những chỗ starter cố tình yếu (nên sửa — điểm code quality):** (a) `require('fs')` lặp lại mọi nơi → `import * as fs from 'fs'` một lần; (b) accept không enforce transition → thêm check `status === 'proposed'`; (c) `supersede` không ghi `supersededBy` link → thêm; (d) `list()` luôn trả `deciders: []` → parse thêm dòng deciders; (e) ID collide nếu file bị xóa giữa chừng → dùng `Math.max` trên mọi số đã thấy (starter đã làm) nhưng không reuse số cũ (nguyên tắc: **never reuse numbers** — nếu xóa file 0002 thì 0003 vẫn là 0003, không tạo lại 0002).

**Extension (đáp án):**
- `index`: quét mọi file → sinh `README.md` bảng (ID | title | status | date | tags) — đúng sơ đồ Part 6 Diagram 4 (README = index duy nhất).
- `validate`: check mỗi file có đủ `## Context`, `## Decision`, `## Consequences` → thiếu thì report lỗi (CI-friendly, exit code 1).

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 45 | 6 commands chạy đúng theo expected output (20) · Status transition **persist vào file** — accept rồi `cat` file thấy `status: accepted` (10) · Search match title + id + tags (10) · Error rõ ràng khi ID không tồn tại: `ADR {id} not found` (5) |
| **Performance** | 20 | ID không bị collide/reuse khi có nhiều ADR, file bị xóa, hay tên slug trùng (10) · `list`/`search` hoạt động đúng khi có ≥5 ADRs, file `README.md`/`template.md` bị loại khỏi danh sách (10) |
| **Code quality** | 35 | YAML frontmatter hợp lệ, đúng format (10) · Frontmatter parse tách biệt với body (không regex nhầm nội dung Markdown) (10) · Guard transition (`chỉ proposed accept được`) + import fs chuẩn, không `require()` rải rác (10) · Slug filename `0001-use-postgresql...` giúp tìm bằng mắt (5) |

---

### Lab 3 — Production-Ready ADR Review Process (Simulation)

**Ước lượng thời gian: 30–40 phút.**

**Đáp án mẫu — kết quả `reviewADR(adrToReview)`:**

- **Scores:** `clarityScore: 4`, `completenessScore: 3`, `tradeoffAnalysisScore: 2`, `riskAssessmentScore: 1` (thang 3–5/10 theo acceptance criteria).
- **Verdict:** **`request-changes`** (không thể accept; reject cũng chấp nhận được nếu author không cải thiện — **tuyệt đối không `accept`**).
- **Justification:** ADR chỉ có positive consequences, 1 alternative strawman, assumptions không được verify, không có migration strategy/timeline — chưa đủ để quyết định one-way door multi-team.

**8 issues phải phát hiện (theo bảng điểm của bài — đây là đáp án chi tiết):**

| # | Issue | Điểm | Nhận xét chi tiết |
|---|---|---|---|
| 1 | `consequences.negative` **trống** — major red flag | 15% | Consequences phải balanced (nguyên tắc #3): microservices có network latency, data consistency, ops burden, eventual consistency, distributed tracing — không có cái nào được ghi |
| 2 | Assumption "Team has K8s expertise" — team **0 kinh nghiệm** K8s | 15% | Adopt tech mới không có skill = rủi ro lớn nhất; assumption phải verify, không phải wish |
| 3 | Chỉ 1 alternative + **strawman** ("Not scalable" — simplistic) | 15% | Thiếu: modular monolith, strangler pattern, gradual extraction; "keep monolith" bị vẽ yếu một cách không công bằng |
| 4 | "Infrastructure cost will decrease" — thường **tăng** với microservices | 15% | Claim unsupported; cost analysis phải quantitative: 3 broker stack, 2× env, service mesh, observability stack |
| 5 | Không có **migration strategy**: big bang vs incremental? | 10% | Strangler? Sequence nào? Rollback plan? — critical cho production system |
| 6 | Không có timeline và resource estimates | 10% | Bao nhiêu eng-months, mốc nào, team nào migrate trước |
| 7 | Vague language: "This is the future of software" | 10% | Không phải technical rationale — hype thay cho evaluation |
| 8 | Không có observability/monitoring consideration | 10% | Distributed systems bắt buộc: distributed tracing, service metrics, log aggregation, SLO |

**Missing information (gợi ý):** bounded context nào trước, data ownership/consistency strategy (saga/outbox), team expertise gap + hiring plan, cost quantification, rollback plan, success metrics, revisit date.

**Questions (gợi ý):** Bạn đã thử modular monolith trong 6 tháng chưa? Bounded context đầu tiên là gì và tại sao? Distributed tracing dùng gì? Chi phí infra ước tính bao nhiêu (số liệu)? Ai là SRE on-call cho 20 services với team 15 người?

**Recommendations:** viết lại với ≥3 alternatives thật (keep monolith + modularize, strangler, full rewrite); consequences balanced; phased migration plan với rollback; quantitative cost; phased rollout; observability requirements.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Phát hiện ≥5/8 issue lớn theo bảng (30) · Verdict `request-changes`/`reject` + justification trích dẫn cụ thể phần của ADR (10) · Điểm 4 chiều nhất quán với chất lượng thật (3–5/10, không có chiều nào 8+) (10) |
| **Performance** (chất lượng phân tích) | 20 | Questions nhắm đúng thông tin còn thiếu, không vague (10) · Recommendations **actionable** (rewrite với alternatives gì, plan nào) chứ không phải "cần cải thiện" chung chung (10) |
| **Code quality** | 30 | `reviewADR` return đúng shape `ReviewFeedback`, chạy `npx ts-node` in JSON hợp lệ (10) · `missingInformation`/`weakArguments`/`unrealisticAssumptions` phân loại đúng chỗ (không gộp tất cả vào một list) (10) · Feedback có tính kỹ thuật thật (distributed systems trade-offs) — chứng minh hiểu microservices, không chỉ checklist (10) |

**Extension (đáp án):** rewrite ADR mới với: alternatives = modular monolith / strangler / full rewrite (mỗi cái strength+weakness+TCO); consequences negative = ops burden tăng, need observability, data consistency challenges, dual-run cost; migration plan = strangler theo bounded context, mỗi phase có rollback feature flag; assumptions verify được (đào tạo K8s 2 tháng, budget +X%).

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — Viết ADR đầu tiên (chọn DB e-commerce) | Trung cấp, viết + research | **40–55 phút** | 10' research 3 DBs theo requirements, 20' điền template (context/decision/alternatives), 10' consequences + assumptions, 5–15' review với partner (role-play Tech Lead) |
| **Lab 2** — ADR Management Tool (TypeScript CLI) | Trung bình–cao, 6 commands + file I/O | **60–80 phút** | 10' chạy starter + tạo file đầu, 25' hoàn thiện 6 commands + parse frontmatter, 15' test cases 1–6 + fix guard transitions, 10–20' extension (`index`/`validate`) |
| **Lab 3** — Review ADR simulation | Trung cấp, phân tích phản biện | **30–40 phút** | 10' đọc ADR + identify issues, 10' chấm điểm 4 chiều, 10' viết questions + recommendations + verdict, 5–10' (nếu làm extension) rewrite ADR |
| **Tổng 3 lab** | — | **~2–3 giờ** | khớp với thời lượng bài 90–120 phút lý thuyết + lab; làm tuần tự 1 buổi, Lab 1 → 3 là thứ tự khuyến nghị (viết → tool → review) |

Ước lượng cho Part 12 (assessment): **45–60 phút** cho 11 câu (đọc 5' + hiểu biết 10–12' + tình huống 12–15' + thiết kế 12–15' + tổng hợp 10–15'). Bài tổng hợp D nặng nhất (30 điểm, viết ADR hoàn chỉnh).

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q10)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | One-way door decision là gì? | Quyết định **irreversible** (hoặc impact critical) — sai không quay lại được. VD: chọn database, cloud provider. Cần careful analysis + full review + full ADR. |
| **Q2** | Two-way door decision là gì? | Quyết định **reversible** — sai đổi lại được. VD: logging library, API framework. Decide fast, adjust sau; lightweight ADR hoặc delegate. |
| **Q3** | ADR = viết tắt gì? | **Architecture Decision Record** — document capture quyết định kiến trúc + context + consequences (không chỉ kết quả). |
| **Q4** | 4 statuses của ADR? | `proposed` (đang xem xét) · `accepted` (đã approve, đang hiệu lực) · `deprecated` (không còn valid, chưa có replacement) · `superseded` (bị thay bởi ADR mới, có link). |
| **Q5** | Vì sao ADRs không bao giờ bị delete? | Giữ historical record: future readers cần hiểu *tại sao* decision cũ được make, kể cả khi đã outdated. Delete = mất institutional memory, mất audit trail (fintech/healthcare bắt buộc). |
| **Q6** | Context section gồm gì? | Problem statement, constraints (technical/business/regulatory), requirements, current state, stakeholders. |
| **Q7** | Consequences section gồm gì? | Positive (benefits), negative (trade-offs), risks (cái gì có thể sai) — **phải balanced**, không chỉ positive. |
| **Q8** | Khi nào cần viết ADR? | Khi decision là **one-way door**, impact **medium trở lên**, HOẶC cost cao. Không cần cho small decisions (chọn lib nhỏ, refactoring minor). Ngưỡng Code Example 2: `impact >= medium OR cost >= high`. |
| **Q9** | ADR owner là ai? | Person/team chịu trách nhiệm giữ ADR **current**. Owner nghỉ → reassign (offboarding checklist). Không owner = orphan ADR. |
| **Q10** | Supersede ADR nghĩa là gì? | ADR mới thay ADR cũ: old → status `superseded` + link `supersededBy` sang new; new trỏ ngược. Maintains decision history — không xóa. |

### Test cases self-check trong Lab (đối chiếu nhanh)

- **Lab 1 (5 test cases):** ① Context ai đọc cũng hiểu · ② Decision "X **vì** Y" · ③ 3 alternatives fair, không strawman · ④ Consequences có positive **và** negative · ⑤ Assumptions "valid nếu X" explicit. *Cách kiểm tra:* đọc lại ADR như người lạ — nếu phải hỏi lại = fail ①; nếu không thấy negative nào = fail ④.
- **Lab 2 (6 test cases):** ① create → file + frontmatter + `proposed` · ② list đủ mọi ADR + status · ③ `search postgresql` match title/tag · ④ accept → **file** đổi `status: accepted` (không chỉ in-memory) · ⑤ accept lần 2 → **nên reject** (`Only proposed ADRs can be accepted` — consistency với Code Example 1) · ⑥ `supersede 0001 0002` → 0001 thành `superseded`. *Bài kiểm tra tự nhiên:* `cat docs/adr/*.md` sau mỗi lệnh.
- **Lab 3 (verdict check):** điểm các chiều phải **3–5/10**; phát hiện ≥5 issue; verdict **`request-changes` hoặc `reject`** — nếu bạn gõ `accept` thì sai, kể cả khi ADR "trông professional". Điểm chuẩn: issues #1–4 (mỗi 15%) = 60% đầu tiên phải có: negative trống, K8s expertise fake, strawman alternative, cost claim ngược.

### Câu hỏi mở Part 2 (đối chiếu nhanh)

- **"Tại sao dùng PostgreSQL thay MongoDB?" — không ai trả lời được → vấn đề gì?** → Không phải thiếu kỹ năng ra quyết định (team quyết định mỗi ngày) mà quyết định **không được lưu trữ đúng format, đúng chỗ, đúng thời điểm** → organizational learning không xảy ra; bus-factor = 1; onboarding 3–6 tháng.
- **Capture institutional knowledge mà không phụ thuộc memory cá nhân?** → ADR trong version control: context + decision + consequences + owner, ngay tại thời điểm quyết định (nguyên tắc #1 — không viết retroactively), linked từ code (`// See ADR-0001`).
- **Decision nào cần document?** → Match documentation to impact: one-way door / impact ≥ medium / cost high → ADR; reversible + cheap + low → không ADR. **Không phải mọi decision** — tránh ADR fatigue (Part 8 failure 1).

### Câu hỏi mở Part 3 (tự kiểm trước khi chạy lab)

- **ADR data model trả lời câu hỏi gì mỗi field?** → *Cái gì* (id, title), *khi nào* (date), *ai* (deciders), *tại sao* (context), *quyết định gì* (decision), *hệ quả gì* (consequences).
- **Vì sao `createADR` luôn start ở `proposed`?** → Chặn "political ADR" — ADR đã accepted ngay khi tạo = viết để justify sau, không phải capture thật (Failure 3).
- **Vì sao `supersedeADR` không xóa ADR cũ?** → Nguyên tắc bất biến: ADRs are never deleted — lịch sử quyết định là data.
- **Luật classify của DecisionFramework?** → `irreversible OR critical` → one-way door/full-review/full-adr; else `cost high OR impact medium/high` → two-way-door/lightweight/lightweight-adr; còn lại → two-way-door/delegate/no-adr. *Tự kiểm:* "Đổi màu log level: reversible, low, low" → `two-way-door/delegate/no-adr` ✓; "Chọn cloud provider: irreversible, critical" → `one-way-door/full-review/full-adr` ✓.

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Explain one-way vs two-way với ví dụ:** one-way = irreversible (database, cloud provider) → full review; two-way = reversible (logging lib) → decide fast. Phân biệt nằm ở **chi phí đảo ngược**.
- ☑ **Viết ADR theo template:** header + context + decision + alternatives + consequences (balanced) + assumptions + compliance/notes; mọi field trả lời một câu hỏi cụ thể.
- ☑ **Hiểu lifecycle, vì sao không delete:** `proposed → accepted → deprecated/superseded`; supersede được, delete thì không — institutional memory + audit trail.
- ☑ **Classify và biết khi nào cần ADR:** `irreversible OR critical` → full ADR; `impact ≥ medium OR cost ≥ high` → ADR; còn lại → lightweight/no ADR.
- ☑ **Review ADR của người khác:** 4 chiều điểm (clarity/completeness/trade-off/risk), identify ≥5 issues, verdict `request-changes` với justification trích dẫn cụ thể (Lab 3).
- ☑ **Organize ADR repository để discover:** sequential IDs không tái sử dụng, README index, tags phân cấp, status trong frontmatter, **link từ code** (`// See ADR-XXXX` — at point of use), template thống nhất.
- ☑ **Identify 5 failure modes:** **ADR fatigue** (over-document → giải pháp: decision matrix + ngưỡng impact/cost) · **Stale ADRs** (giải pháp: owner + quarterly review + CI check) · **Political ADRs** (viết sau implementation, strawman, chỉ positive → giải pháp: viết TRƯỚC, alternatives thật, consequences trung thực) · **Orphan ADRs** (không owner → assign owner + handover) · **Decision paralysis** (sợ sai → classify door, decide fast với reversible, default to action).
- ☑ **Vai trò Senior/Staff/Principal:** Senior = viết ADR scope mình, tuân ADR có, flag outdated, review kỹ thuật. Staff = define template/guidelines, review ADR cao, detect conflict cross-team, mentor, giữ sức khỏe repo. Principal = governance, escalation paths, architecture principles từ ADR patterns, ADR metrics, facilitate conflict đa-team (case ShopFleet: tách quyết định, agree criteria trước, weighted scoring + TCO, revisit + kill criteria).
- ☑ **Build ADR tool (Lab 2):** 6 commands, YAML frontmatter, search theo title/id/tags, persist status vào file, error rõ ràng khi ID sai.
- ☑ **Sẵn sàng apply vào thực tế:** bước tiếp theo — viết ADR cho quyết định kỹ thuật tiếp theo tại work, review ADR có sẵn bằng rubric Lab 3, teach team, start practice với `adr-tools` hoặc CLI Lab 2.

### Đối chiếu nhanh các case study Part 7 / Part 11 (self-check)

- **E-commerce K8s:** chọn **EKS** (team 3 DevOps không expert, focus product) → ADR ghi cost analysis gồm hidden cost ~2 FTE self-host; **revisit khi team grow** — ADR mới supersede vì bối cảnh đổi.
- **Payment sync vs async:** chọn **hybrid** — sync < $100, async cho lớn; compliance non-negotiable; ADR ghi **ngưỡng + khi nào revisit**.
- **Startup MVP auth:** chọn **Auth0** ($35 tháng vs 2–3 tháng dev custom); ghi assumption "revisit at 100K users" + exit strategy; stage-appropriate decision.
- **ShopFleet (Part 11):** weighted totals — Confluent Cloud **4.40**, self-host Kafka **3.10**, status quo **2.30**; TCO 3 năm: $517K vs $635K vs $727.5K; break-even license ≈ **$11.3K/tháng** (cushion +41%); ROI ADR practice ≈ **5.4×** (+$43K/năm, payback ~2 tháng); kết quả 6 tháng: 3 stack → 2, messaging ops **−64%** (0.5→0.18 FTE), 11.11: **0 incident** (quý trước: 3).

---

*Answer key tạo cho Lesson 44 — không sửa file HTML gốc.*
