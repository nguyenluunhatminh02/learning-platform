# Answer Key – Lesson 76: FinOps & Capacity Planning — Right-sizing, Cost Anomaly, Reserved Instances, Forecasting

**Stage 05 | Module: Cloud & Platform Engineering | Lesson 76**
**Nguồn:** `lessons/stage-05/lesson_76.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

> Ghi chú: PART 12 trong HTML cấu trúc 5 MCQ + 3 câu ngắn + 2 câu mở = 10 đề bài; answer key bên dưới đánh số C1–C10 đúng theo HTML, cộng 1 câu tổng hợp "C11" (rubric self-check) để khớp format 11 câu như các answer key stage-05 khác.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): FinOps framework có 3 pha theo thứ tự nào?

**Đáp án: B) Inform → Optimize → Operate**

**Giải thích:**
- PART 1 Objective 1: "FinOps framework 3 pha (**Inform → Optimize → Operate**)".
- Diagram 1 (PART 6): `INFORM → OPTIMIZE → OPERATE → INFORM` — loop liên tục, không project có endpoint.
- Flashcard Q1: "Inform (cost visibility, allocation, benchmarking) → Optimize (right-sizing, rate optimization, architecture) → Operate (culture, automation, governance)".
- A, C, D sai thứ tự: không thể Optimize/Operate trước khi có visibility (PART 4 Principle 3: "Không tagging → không accountability → không optimization" — Inform/visibility là nền).

---

#### Câu 2 (C2): Right-sizing với CPU p99 = 15% trong 30 ngày nên recommendation là gì?

**Đáp án: C) Downsize vì over-provisioned**

**Giải thích:**
- PART 5.1 Step 2 (Bảng thresholds): "**CPU p99 < 30%** → Over-provisioned → **DOWNSIZE**". 15% < 30% → over-provisioned.
- Code 2 (right_sizing.py): ví dụ m5.2xlarge với cpu_p95=15% → recommend m5.xlarge, tiết kiệm ~49.9%/tháng.
- A sai: upsize cho traffic spike là defensive over-provisioning — đúng opposite của evidence-based right-sizing; spike nên xử lý bằng auto-scaling.
- B sai: "giữ nguyên vì có thể tăng" là mindset "safety margin" vô căn cứ bị bài chỉ trích ở PART 2 (60% EC2 CPU < 15% do lack of visibility/safety margin culture).
- D sai: Spot liên quan rate optimization (PART 5.2), không phải sizing decision — instance vẫn over-provisioned dù chạy Spot.

---

#### Câu 3 (C3): Tại sao MAD (Median Absolute Deviation) được ưu tiên hơn Z-score cho cost anomaly detection?

**Đáp án: B) MAD robust với outliers trong baseline, Z-score bị skew bởi outlier**

**Giải thích:**
- PART 5.4 (Bảng algorithms): Z-score "Sensitive với outliers trong baseline"; **MAD** "Robust, không bị skew".
- PART 4 Principle / Code 1: `median` + `np.median(np.abs(values - median))` — median không bị extreme value kéo; scale factor 1.4826 để so sánh với sigma.
- Flashcard Q2: "MAD tốt hơn Z-score vì median không bị skew bởi extreme values; Z-score dùng mean/std bị outlier kéo".
- A sai: độ phức tạp tính toán không phải lý do chọn (cả hai đều O(n) đơn giản).
- C sai: MAD vẫn cần baseline ≥ 7 điểm (Code 1: `if len(baseline) < 7: return []`), không "chỉ cần 1 data point".
- D sai: cả hai đều cần baseline — MAD chỉ *chịu được* outlier trong baseline tốt hơn.

---

#### Câu 4 (C4): Savings Plan nào linh hoạt nhất (áp dụng cho EC2, Fargate, Lambda)?

**Đáp án: C) Compute Savings Plan**

**Giải thích:**
- PART 5.2 Bảng: **Compute Savings Plan** — "Cao (any EC2/Fargate/Lambda)", discount 30–50%.
- Flashcard Q9: "Compute SP: any EC2, Fargate, Lambda, any region, any family (flexibility cao)".
- A sai: EC2-instance SP lock vào 1 family + region — flexibility thấp hơn, discount 40–60%.
- B sai: Standard RI All Upfront lock instance type/region/OS — flexibility thấp nhất, discount 40–60%.
- D sai: Convertible RI đổi được family nhưng vẫn lock vào RI ecosystem EC2/region — không cover Fargate/Lambda như Compute SP.

---

#### Câu 5 (C5): Break-even của RI: upfront $1012, On-Demand monthly $140, RI monthly $0. Break-even bao nhiêu tháng?

**Đáp án: B) 7.2 tháng**

**Giải thích:**
- PART 5.2: `Break-even (months) = Upfront / (On-Demand monthly − RI monthly)` = 1012 / (140 − 0) = **7.2 tháng**.
- Code 3 (ri_break_even.ts) expected output: "1yr: break-even 7.2 months".
- Flashcard Q3: cùng phép tính 1012/140 = 7.2.
- A (5.2), C (12), D (24) đều sai phép tính; C là break-even *round* nhầm với "12 tháng" (1yr term), không phải kết quả chia.

---

### B. Câu ngắn (3 câu — trả lời 3–5 ý mỗi câu)

#### Câu 6 (C6): Tại sao "total cloud cost giảm 30%" không phải metric tốt nhất để đánh giá FinOps thành công. Kể 3 unit economics metrics phù hợp hơn cho từng business model (e-commerce, SaaS, streaming).

**Đáp án:**

**Tại sao total cost −30% không phải metric tốt nhất (3–5 ý):**
1. **Total cost không tách growth vs inefficiency:** user growth 30% mà unit cost giảm vẫn OK (PART 4 Principle 2: "user growth 10x với cost 10x là OK nếu unit economics giữ nguyên"). Ngược lại total cost −30% có thể đến từ cắt capacity/SLA — "Optimize cost, ignore SLA → downtime cost > savings" (PART 11 anti-patterns).
2. **Total cost che mất allocation:** $450k/tháng vô nghĩa nếu không biết cost per order/MAU/GB (PART 2 + Principle 2) — không optimize được thứ không đo được theo unit.
3. **Total cost là vanity metric cho leadership:** không phản ánh efficiency; Atlassian case (PART 11): bill absolute **tăng 12%** (user growth 30%) nhưng **unit cost/active user giảm 28%** = FinOps thành công; Spotify: unit cost per stream −40%.
4. **Không align với architecture decisions:** principal engineer quyết định target unit economics, không phải total bill (PART 11 — bài học staff-level #1).

**3 unit economics metrics theo business model:**

| Business model | Unit economics metric | Nguồn/giải thích |
|---|---|---|
| **E-commerce** | **Cost per order** (và cost per checkout/session) | Infrastructure phục vụ 1 order (compute + payment + inventory calls); PART 2 nêu cost per order như unit kinh điển |
| **SaaS** | **Cost per MAU** (Monthly Active User) — thêm cost per tenant / infra cost per $1000 ARR | Flashcard Q10: "Cost per MAU, cost per tenant, infrastructure cost per $1000 ARR" |
| **Streaming** | **Cost per stream** (hoặc cost per GB delivered / per hour streamed) | PART 7 Spotify: "unit cost per stream giảm 40%" |

**Ý mở rộng (tùy chọn):** target = unit cost giảm hoặc giữ nguyên khi user growth; combine với coverage/utilization metrics cho commitment (PART 5.2).

---

#### Câu 7 (C7): Một workload chạy 24/7 ổn định 18 tháng tới, instance family có thể đổi sang Graviton sau 6 tháng. Bạn chọn Standard RI 3yr hay Compute Savings Plan? Giải thích trade-off.

**Đáp án: CHỌN Compute Savings Plan (hoặc tối thiểu Convertible RI / EC2-instance SP có flexibility) — KHÔNG mua Standard RI 3yr.**

**Lý do:**
1. **Risk stranded RI (PART 8 Failure 2):** Standard RI lock instance type + family + region + OS. Migrate sang Graviton (m6g) sau 6 tháng → RI stranded, mất tiền không dùng được — case study: mất $40k.
2. **Rule of thumb trong bài:** "Roadmap cloud migration còn đang động (chuyển sang Graviton) → ưu tiên flexibility over discount" (PART 11 — quyết định thứ tư của Atlassian: Compute Savings Plan 3yr, 60% coverage, giữ 40% flexibility); "Nếu có migration plan trong 12 tháng → không mua 3yr Standard RI" (Failure 2 Fix).
3. **18 tháng steady nhưng family không steady:** >12 tháng → có thể commit, nhưng uncertainty về *family* → Compute SP (30–50% discount, any EC2/Fargate/Lambda) hoặc EC2-instance SP nếu chắc family; Convertible RI (20–30%) nếu muốn đổi family trong RI.
4. **Trade-off rõ:** Standard RI 3yr discount 40–60% cao hơn nhưng lock-in → risk > savings khi Graviton migration; Compute SP discount thấp hơn 10–30 điểm phần trăm nhưng tránh stranded risk + vẫn cover Fargate/Lambda.

**Kết luận Staff Engineer:** Chọn **Compute Savings Plan 3yr với coverage ~60–75%** cho 18 tháng steady (giống Atlassian), giữ On-Demand/spot phần còn lại cho giai đoạn sau migration Graviton; revisit coverage sau khi family stable 6 tháng → có thể upgrade sang EC2-instance SP cho discount cao hơn.

---

#### Câu 8 (C8): Anomaly detector báo spike $50k nhưng team nói "đúng plan, campaign marketing chạy". Bạn xử lý alert này thế nào để giảm false positive trong tương lai?

**Đáp án:**

**Xử lý ngay (alert này):**
1. **Xác nhận + close as expected:** tag alert với `reason=marketing_campaign`, link campaign calendar/dashboard — không delete log (giữ data cho RCA/audit).
2. **Ghi vào suppression window:** suppress/quieta alert cho đúng service + time window của campaign (PART 8 Failure 6 Fix: "Suppress alerts cho known patterns (planned maintenance, marketing campaigns)").
3. **Retro 15 phút:** tại sao detector không biết campaign? (không có business event feed, threshold one-size-fits-all) → tạo issue tuning.

**Giảm false positive dài hạn (PART 5.4 + Failure 6):**
1. **Adaptive threshold theo seasonality/known events:** weekday vs weekend, month-end, và **campaign calendar** làm input (giống Failure 5: incorporate business events vào forecast/anomaly).
2. **Severity routing phân tầng:** z > 2σ → log; > 3.5σ → Slack warning; > 5σ → PagerDuty — tránh mọi thứ đều critical (Failure 6 root cause: threshold 2σ → 50 alerts/ngày → ignore → miss spike thật).
3. **Weekly review top anomalies:** dedupe, tune thresholds, promote "expected" patterns vào known-pattern list (Failure 6 Fix).
4. **Auto-RCA enrich:** group by tag/service → nếu top contributor match campaign tag → downgrade severity, post "expected spike" summary (PART 5.4 Auto-RCA workflow).
5. **Learning loop:** precision/recall của detector đo theo tuần — target giảm false positive mà không miss true anomaly (mean-time-to-detect < 1 giờ, PART 14).

---

### C. Câu mở (2 câu — phân tích)

#### Câu 9 (C9): Thiết kế tagging strategy cho startup 15 teams, 3 products, 2 environments. Bao gồm: mandatory tags, auto-tagging mechanism, policy enforcement, và cách handle legacy resources không có tag. Giải thích tại sao thiếu tag nào sẽ kill chargeback accuracy.

**Đáp án:**

**1) Mandatory tags (PART 4 Principle 3 + PART 7 Pattern 1):**

| Tag | Ví dụ | Tại sao bắt buộc |
|-----|-------|-------------------|
| `team` | `payments`, `search` | Phân bổ cost theo 15 team — nền của showback/chargeback |
| `product` | `checkout`, `billing` | Unit economics per product (3 products) |
| `environment` | `prod`, `dev` | 2 environments — tách cost steady-state vs burn; auto-stop dev |
| `cost-center` | `CC-1042` | Map sang finance/GL cho chargeback |
| `owner` | `@slack-handle` | Accountability khi có spike ($120k untagged incident, Failure 1) |
| `managed-by` | `terraform` | Phân biệt resource tự quản vs human-created |
| *(tuỳ chọn)* `auto-stop` | `true/false` | Opt-out auto-stop dev (Pattern 3) |

**2) Auto-tagging mechanism:**
- **Terraform `default_tags` ở provider level** (PART 7 Pattern 1): mọi module tự pass team/product/environment/cost-center/owner — "tagging như code" (PART 11: version-controlled, tested, enforced by CI/CD).
- **CI/CD policy check:** OPA/Sentinel/Terrascan — PR fail nếu thiếu mandatory tag variable.
- **Fallback cho click-ops:** EventBridge rule → Lambda auto-tag resource mới tạo thiếu tag (team = `unknown`, sau đó quarantine).

**3) Policy enforcement:**
- **AWS SCP `Deny` khi thiếu `aws:RequestTag/team`** cho `ec2:RunInstances` (và S3/RDS/Lambda actions) — PART 7 Pattern 1.
- **Budget alert per team** + auto-quota per team (max $10k/month không approval) — Failure 1 Fix.
- **Lambda auto-terminate untagged resources sau 1 giờ** (dev) / quarantine prod.

**4) Legacy resources (không có tag):**
- **Phase 1 (tuần 1–2):** report `cost by untagged` từ AWS CUR — quantify gap (Atlassian: allocation accuracy 60% → 98% sau migrate 40k resources trong 3 tháng).
- **Phase 2 (tháng 1–3):** batch script infer tag từ CloudFormation stack, IAM role, naming convention → tag `team`/`product` best-effort; tag `legacy-migrated=true` để audit.
- **Phase 3:** sau grace period 3 tháng → untagged **dev** auto-terminate sau 7 ngày; untagged **prod** → alert owner + ticket Jira bắt buộc tag.
- **Never:** delete prod chỉ vì thiếu tag — quarantine + notify (PART 11 showback-before-chargeback: build trust).

**5) Tại sao thiếu tag kill chargeback accuracy:**
1. **Không tag → không allocate được cost theo team/product** → showback dashboard sai/empty → "Không tagging → không accountability → không optimization" (PART 4 Principle 3).
2. **Shared resources (RDS, S3, NAT, data transfer 22% bill — PART 2)** không tag → cost rơi vào "unallocated pool" → team bị charge sai → political friction, team gaming metrics (PART 9 Chargeback trade-off; PART 11 anti-pattern "Chargeback ngay từ đầu").
3. **Accuracy trực tiếp quyết định credibility:** Atlassian allocation 60% → chargeback không tin được; 98% → adoption 95%. Thiếu tag = denominator sai → mọi quyết định savings/forecast sai theo.
4. **Không trace được incident cost** (Failure 1: 500 GPU $120k/8h không trace owner → CFO escalate).

---

#### Câu 10 (C10): Bạn là Principal engineer, CFO yêu cầu giảm 40% cloud cost trong 3 tháng mà không giảm headcount và không ảnh hưởng SLA. Phân tích 3 phương án (right-sizing, RI/SP, architecture optimization) theo: savings potential, implementation risk, time-to-impact. Đề xuất kế hoạch 12 tuần với milestone cụ thể.

**Đáp án:**

**1) Phân tích 3 phương án (bảng — dựa PART 5, 9, 11):**

| Phương án | Savings potential | Implementation risk | Time-to-impact | Notes |
|---|---|---|---|---|
| **A. Right-sizing** | **Cao** (15–30% bill — Atlassian: $1.2M/year; case PART 2: 60% CPU < 15%) | **Trung bình** — risk OOM/latency nếu over-aggressive (Failure 3); phải validate staging 7 ngày, MEM p95 check | **Nhanh** (tuần 2–6: pipeline weekly + approval) | CPU target 70%, MEM 75%; acceptance rate tham khảo 78% (Spotify/Atlassian) |
| **B. RI / Savings Plans** | **Cao** (30–70% trên phần covered; coverage 70–80% × discount → 15–40% bill) | **Thấp–Trung bình** — break-even analysis bắt buộc; stranded risk nếu roadmap đổi (Failure 2) | **Trung bình** (tuần 4–10: forecast → purchase → coverage climb) | Prefer Compute SP khi uncertain; utilization > 95%, coverage target 70–80% (PART 5.2) |
| **C. Architecture optimization** | **Rất cao** (80% chi phí quyết định ở design — serverless, cache, VPC endpoints, CloudFront, compress — PART 4 Principle 5 + Pattern 5) | **Cao** — đổi kiến trúc → regression risk, cần load test, SLA risk | **Chậm** (tuần 6–12+; nhiều project > 3 tháng) | Data transfer 22% bill: VPC endpoints + CloudFront có thể cut 50–70% egress nhanh hơn "đổi service" |

**Đánh giá:** 40%/3 tháng là aggressive (Spotify: 30% trong **9 tháng**; Atlassian: unit cost −28% trong 9 tháng). **Không phương án đơn lẻ đạt 40%** — bắt buộc **stack A + B + slice nhanh của C**.

**2) Kế hoạch 12 tuần (milestone cụ thể):**

**Tuần 1–2 — Inform (nền tảng, bắt buộc trước khi optimize):**
- Enforce mandatory tags (Terraform default_tags + SCP deny untagged) trên 100% resource mới; legacy migration script chạy.
- Dashboard showback per 15 team (CUR + Grafana); budget alerts 50/80/100% + forecasted alert (Pattern 2).
- **Milestone M1 (tuần 2):** cost allocation accuracy ≥ 95%; baseline bill + unit economics (cost/order, cost/MAU) chốt với CFO.

**Tuần 3–6 — Optimize: Right-sizing (phương án A) + quick wins architecture:**
- Chạy RightSizingRecommender trên toàn fleet (≥30 ngày p95/p99 metrics); phân loại downsize/keep/upsize; Jira ticket + 5 ngày opt-out (Atlassian pattern).
- Validate staging 7 ngày/lot, rollback plan 48h (PART 5.1 Step 5).
- Quick-win Pattern 5: VPC endpoints S3/DDB, CloudFront egress, gzip/brotli — target cut data transfer 22% → ~12–15% bill.
- **Milestone M2 (tuần 6):** savings ≥ 15% vs baseline; p99 latency không tăng > 10%; error rate flat.

**Tuần 4–10 — Optimize: Rate (phương án B):**
- Forecast 6–12 tháng (Holt-Winters + driver-based, MAPE < 15%) → break-even analysis per instance family.
- Mua **Compute SP / EC2 SP** coverage lên 70–80% cho steady-state; Spot 70–90% cho batch/CI (checkpoints, mixed fleet).
- **Milestone M3 (tuần 8):** SP/RI coverage ≥ 60%, utilization ≥ 95%; cumulative savings ≥ 25%.
- **Milestone M4 (tuần 10):** coverage ≥ 75%, cumulative savings ≥ 32%.

**Tuần 8–12 — Operate + architecture slice (phương án C select):**
- 1–2 architecture quick wins được approve qua ADR cost review (PART 4 Principle 5): cache hit-rate up, cross-region replication chỉ khi RTO/RPO cần, auto-stop dev 19:00–07:00 + weekend (Pattern 3, ~60% dev spend).
- Anomaly pipeline (MAD 3.5σ, severity routing) → MTTD < 1 giờ; weekly FinOps review ritual.
- **Milestone M5 (tuần 12):** **cumulative savings ≥ 40%** vs baseline (hoặc gap + plan với CFO nếu 32–38% — min-honest); SLA 99.9% + p99 < 200ms giữ nguyên; unit economics report.

**3) Risks & guardrails (PART 9 decision framework):**
- SLA critical → không aggressive right-sizing dưới CPU p95 70%/MEM 75%; luôn staging validate.
- Political: start **showback trước chargeback 6 tháng** (PART 11) — trừ budget ngay sẽ friction, team gaming.
- Nếu gap 40%: ưu tiên tăng SP coverage + data transfer + architecture cache thay vì cắt deeper right-sizing (downtime cost > savings).

---

### D. Câu tổng hợp (1 câu — rubric self-check, tương ứng C11)

#### Câu 11 (C11 — tổng hợp): Tóm tắt 5 "luật bất biến" của FinOps từ bài 76 (PART 4 + PART 14).

**Đáp án:**
1. **FinOps là capability, không phải project** — embed vào Terraform modules, CI/CD policies, sprint rituals (cost review trong architecture review); loop Inform → Optimize → Operate liên tục.
2. **Unit economics > total cost** — optimize cost per MAU/tenant/order/stream, không phải total bill; total cost có thể tăng nếu growth tốt.
3. **Tagging là foundation** — không tagging → không accountability → không optimization; mandatory tags + SCP + showback trước chargeback.
4. **MAD > Z-score cho anomaly detection** — robust với outliers; adaptive threshold + severity routing để tránh alert fatigue; MTTD < 1 giờ.
5. **Savings Plans > Standard RI khi roadmap chưa ổn định — flexibility over discount; forecasting ensemble (Holt-Winters + driver-based + ML) với MAPE < 15% trước khi mua commitment.**

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Cost Anomaly Detection Pipeline (MAD + Z-score + CSV + Slack) | **45–60 phút** | Python 3 + numpy + pandas |
| **Lab 2** | Right-sizing + RI Break-even cho fleet 50 instances | **45–60 phút** | Python 3 + TypeScript (tsx/ts-node) |
| **Lab 3** | Capacity Forecasting + Budget Planning (Holt-Winters + MAPE) | **45–60 phút** | Python 3 + numpy |
| **Tổng 3 lab** | | **135–180 phút** | Khuyến nghị làm đủ 3; nếu thiếu thời gian: bắt buộc **Lab 1 + Lab 3**, Lab 2 có thể rút gọn fleet 20 instances + top-5 downsize |

---

### Lab 76.1 — Cost Anomaly Detection Pipeline (45–60 phút)

**Mục tiêu:** Phát hiện spike + gradual drift bằng MAD; chứng minh MAD ít false positive hơn Z-score (PART 10 Lab 1).

**Gợi ý các bước:**
1. **Sinh 90 ngày data** đúng starter code PART 10: baseline ~$100 (noise σ=10), **spike day 60 = $500**, **drift day 70–76** tăng linear 30% ($100 → $130); `np.random.seed(42)`.
2. Implement `CostAnomalyDetector` (copy Code 1): window 30 ngày, threshold 3.5σ, `sigma = 1.4826 * MAD`, baseline = dữ liệu trước cutoff 7 ngày gần nhất.
3. **AC1:** Detector bắt được spike day 60 — z-score ≈ (500−100)/(1.4826×~10) ≈ **27+** (≫ 3.5) → `is_anomaly=true`, severity=critical (z ≥ 5).
4. **AC2:** Bắt được drift 70–76 — từng điểm z ≥ 3.5 trong giai đoạn drift (hoặc aggregate rule 3 ngày liên tiếp > threshold — ghi rõ rule bạn dùng).
5. **AC3 (so sánh MAD vs Z-score):** inject 1 outlier lớn vào **baseline** (ví dụ day 30 = $1000); chạy Z-score (mean/std) vs MAD → Z-score baseline bị skew → tăng false positive/miss; MAD median vẫn ổn. Report bảng: TP/FP/FN cho 2 method.
6. **AC4:** Export CSV `timestamp, amount, z_score, is_anomaly, severity` (info: z<3.5, warning: 3.5≤z<5, critical: z≥5 — theo PART 5.4 thresholds).
7. **AC5:** Slack payload JSON đúng format PART 10 (text + blocks, `*Service:* EC2`, `*Severity:* CRITICAL`).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC5: bắt spike + drift, bảng so sánh MAD/Z-score có số liệu, CSV đủ columns, Slack payload hợp lệ |
| 3/4 | Bắt spike + drift, có CSV, thiếu AC3 (so sánh) hoặc AC5 (payload) |
| 2/4 | Detector chạy được nhưng chỉ bắt spike (miss drift) hoặc threshold sai (dùng mean thay median) |
| ≤1/4 | Chỉ copy Code 1, không inject anomaly, không verify output |

---

### Lab 76.2 — Right-sizing + RI Break-even cho fleet 50 instances (45–60 phút)

**Mục tiêu:** Phân loại 50 instances, tính savings potential, quyết định RI 1yr/3yr/không mua cho top downsize (PART 10 Lab 2).

**Gợi ý các bước:**
1. **Sinh 50 instances** mixed (PART 10 starter): family `t3/m5/r5`, size mixed, `cpu_p95 ~ U(5,95)`, `mem_p95 ~ U(10,90)`; gán `monthly_cost` theo bảng `INSTANCE_TYPES` × 730h. Đảm bảo có đủ 3 nhóm: over (p95 < 30%), right (30–70%), under (p95 > 85%).
2. Chạy `RightSizingRecommender` (cpu_target=70, mem_target=75) → 3 nhóm **downsize / keep / upsize**; tổng `monthly_savings` cho nhóm downsize.
3. **AC1:** Bảng phân loại 50 instance đủ 3 nhóm; tổng savings potential > 25% monthly cost fleet (AC5).
4. **AC2:** Với **top-10** được recommend downsize — chạy `ri_break_even.ts` (Code 3) per instance type → break-even months 1yr & 3yr.
5. **AC3:** Quyết định per instance: break-even < planned lifetime → mua (1yr nếu < 12 tháng confidence, 3yr nếu steady > 24 tháng — rule of thumb PART 5.2); ngược lại **không mua RI**, giữ On-Demand.
6. **AC4:** Bảng quyết định: `instance_id | current_type | recommendation | monthly_savings | risk_level` (risk: high nếu mem_p95 > 75% sau downsize, medium nếu network-bound, low còn lại).
7. **AC5:** Verify: tổng savings > 25% monthly cost; **không instance nào** bị recommend xuống dưới CPU p95 70% (tức sau downsize, projected cpu_p95 ≤ 70% — check lại req_vcpu/req_mem).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC5 với 50 instances thật, break-even TS chạy được, bảng quyết định đầy đủ, verify savings + safety |
| 3/4 | Phân loại + savings đúng, break-even cho top-10, thiếu risk_level hoặc verify safety |
| 2/4 | Recommender chạy nhưng fleet < 50 hoặc chỉ downsize không analyze RI |
| ≤1/4 | Copy code, không sinh data, không bảng quyết định |

---

### Lab 76.3 — Capacity Forecasting + Budget Planning (45–60 phút)

**Mục tiêu:** Holt-Winters forecast 30 ngày, MAPE < 15%, beat naive ≥ 30%, budget plan + đề xuất RI coverage 75% (PART 10 Lab 3).

**Gợi ý các bước:**
1. **Sinh 90 ngày** đúng starter: `1000 + 5*d + weekly_pattern[d%7] + noise(0,30)`, weekly `[0,0,0,0,50,100,-50]` (Fri/Sat peak), **spike day 60 = 1500**, seed 42.
2. Implement `HoltWintersForecaster` (α=0.3, β=0.1, γ=0.2, S=7) — copy Code 4/Lab 3 starter.
3. **AC1:** Train 83 ngày đầu, forecast 7 ngày holdout → **MAPE < 15%** (in ra %).
4. **AC2:** Naive forecast = mean(last 30 ngày train) → MAPE naive; chứng minh `(naive_mape − hw_mape)/naive_mape × 100 ≥ 30%`.
5. **AC3:** Forecast 30 ngày tới; **budget monthly = forecast + 15% buffer**; xác định ngày/tháng nào vượt budget (dự kiến spike/peak Fri-Sat push một số ngày vượt).
6. **AC4:** Purchasing plan: với steady-state forecast 6 tháng, coverage target **75%** → số instance-hours cần commit = 0.75 × forecast hours; quy ra số RI/SP instances (giả sử fleet size đã biết từ Lab 2 hoặc giả định 100 instances) → mua bao nhiêu RI 1yr.
7. **AC5 (bonus):** Anomaly day 60 — trước khi forecast, winsorize/loại point này so sánh MAPE có/without spike (cho thấy outlier xử lý ảnh hưởng forecast).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC5: MAPE < 15% thật, beat naive ≥ 30%, budget plan + RI 75% coverage có con số, bonus outlier |
| 3/4 | MAPE + naive comparison đúng, có budget plan, thiếu purchasing plan hoặc AC5 |
| 2/4 | Holt-Winters chạy được nhưng MAPE ≥ 15% hoặc không có baseline naive |
| ≤1/4 | Copy code, không sinh data, không report MAPE |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — Anomaly 5 AC (spike, drift, MAD vs Z, CSV, Slack) | 4 |
| Lab 2 — Right-sizing 5 AC (50 fleet, break-even, bảng quyết định) | 4 |
| Lab 3 — Forecast 4 AC (MAPE, naive, budget, RI plan) | 4 |
| Giải thích kỹ thuật (why: MAD robust, safety margin 70/75, break-even, MAPE) | 4 |
| Vệ sinh lab (output thật, seed cố định, không copy số liệu bài, ghi version Python/numpy) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 1 + Lab 3 (completion criteria: anomaly detected + MAPE < 15%); nếu chỉ làm 2 lab thì tối đa 15/20 và ghi rõ lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **90–120 phút** lý thuyết (theo ước tính trên HTML: `Stage 5 · Module · Bài 76 · 90–120 phút`) + lab **135–180 phút** → **~4–5,5 giờ** cho full lesson.

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First $450k bill, CFO −30%):** 10 phút
- **PART 3 (Runnable Code ×4: cost_anomaly, right_sizing, ri_break_even.ts, capacity_forecast):** 25 phút — chạy được 4 scripts, khớp expected output (z=51.87, savings 49.9%, break-even 7.2 tháng, forecast ±CI)
- **PART 4–5 (First Principles 6 nguyên tắc + Deep 5.1–5.5: right-sizing 5 bước, RI/SP, Spot, anomaly pipeline, forecasting):** 35 phút
- **PART 6–9 (Mermaid ×5 + Spotify + Failures 1–6 + 8 rows trade-off + decision framework):** 25 phút
- **PART 10 (Labs):** 135–180 phút
- **PART 11–12 (Atlassian 4 quyết định + Assessment 11 câu):** 30 phút
- **PART 13–14 (Flashcards 10 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2h):** PART 1–9 lý thuyết + chạy Code 1/2/3/4 → bắt đầu **Lab 1 anomaly** (45–60 phút).
2. **Ngày 2 (~2h):** **Lab 2 right-sizing + Lab 3 forecast** (90–120 phút) → đọc PART 11 Atlassian (4 quyết định, unit cost −28%).
3. **Ngày 3 (~1h):** PART 12 assessment 11 câu (tự chấm ≥ 8/11) + 10 flashcards + ôn decision framework PART 9.

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Không có câu tự kiểm riêng** — PART 12 (10 đề + 1 tổng hợp) + 10 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: FinOps 3 phases: Inform → Optimize → Operate (loop, không endpoint)
- F2: MAD = median(|x − median(x)|), robust với outliers; scale 1.4826; tốt hơn Z-score cho cost anomaly
- F3: Break-even RI = Upfront / (OD monthly − RI monthly); m5.xlarge: 1012/140 = 7.2 tháng
- F4: Coverage = % OD hours được cover (target 70–80%); Utilization = % RI hours dùng (target > 95%); low utilization → bán Marketplace
- F5: Right-sizing safety production: CPU p95 = 70%, MEM p95 = 75%; validate staging 7 ngày, p99 không tăng > 10%
- F6: 3 forecasting methods: Holt-Winters (seasonality), driver-based (business metrics), Prophet/LSTM (complex); MAPE target < 15%
- F7: Spot: batch/CI/ML/rendering/stateless; 2-min warning, checkpoint 10–15 phút, mixed fleet Spot + OD 20–30%, capacity-optimized
- F8: Tagging prerequisite: không tag → không allocation → không accountability; mandatory: team, product, environment, cost-center, owner; enforce Terraform default_tags + SCP
- F9: Compute SP (any EC2/Fargate/Lambda, 30–50%) vs EC2-instance SP (lock family/region, 40–60%); Compute SP khi migration plan
- F10: Unit economics SaaS: cost per MAU, cost per tenant, infra cost per $1000 ARR

**Completion Criteria (PART 14) — checklist:**
- ✅ Giải thích được FinOps 3 phases + 6 nguyên tắc (không nhìn tài liệu)
- ✅ Chạy được `cost_anomaly.py`, `right_sizing.py`, `ri_break_even.ts`, `capacity_forecast.py`
- ✅ Thực hiện được Lab 1–3 với AC đạt
- ✅ Phân biệt được RI vs Savings Plan vs Spot theo bảng trade-off (PART 9)
- ✅ Thiết kế được tagging strategy + anomaly pipeline cho 15-team org (PART 12 câu 9–10)
- ✅ Trả lời được 5+3+2 câu assessment (tự chấm, không đáp án) — target ≥ 8/10
- ✅ Kể lại được case study Atlassian + 4 quyết định + kết quả unit cost −28% (PART 11):
  1. Tagging như code (SCP deny untagged) → allocation 60% → 98%
  2. Showback 6 tháng trước chargeback → adoption 95%
  3. Automated right-sizing weekly + 5 ngày opt-out → acceptance 78%
  4. Compute SP 3yr 60% coverage thay Standard RI → tránh $40k stranded
  - Outcome: bill +12% (growth 30%), unit cost/active user **−28%**, SP coverage 72%, MTTD 3 ngày → 45 phút, right-sizing savings $1.2M/year

**7 "key takeaways" (PART 14) — đối chiếu:**
1. FinOps là capability, không phải project — embed vào CI/CD, Terraform, sprint rituals
2. Unit economics > total cost — optimize cost per MAU/tenant/order
3. Tagging là foundation — không tagging → không accountability → không optimization
4. MAD > Z-score cho anomaly detection — robust với outliers
5. Savings Plans > Standard RI khi roadmap chưa ổn định — flexibility over discount
6. Showback before chargeback — build trust trước khi trừ budget
7. Forecasting ensemble — combine time-series + driver-based + ML, MAPE < 15%

---

**Kết thúc Answer Key – Lesson 76**
