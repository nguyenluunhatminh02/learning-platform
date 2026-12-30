# Answer Key — Lesson 47: Build vs Buy vs Partner — Nghệ Thuật Ra Quyết Định Kỹ Thuật Chiến Lược

> Nguồn: `lessons/stage-07/lesson_47.html`. Số liệu TCO/weighted score lấy đúng từ code PART 3 (scenario `payment-processing`) — tự chạy lại bằng `npx ts-node decision-matrix.ts` để đối chiếu.

---

## PART 12 — Đáp án Knowledge Assessment

### 5 câu hiểu biết

**Câu 1: Phân biệt Build / Buy / Partner theo cost, control, time**

| Tiêu chí | Build | Buy | Partner |
|---|---|---|---|
| **Cost (TCO 3y)** | Cao nhất — ví dụ $1,890,000 (lương eng + 30% capacity bảo trì + infra) | Thấp nhất về mặt "trông thấy" nhưng thực tế $730,000 (license + integration + vendor mgmt + exit) | Trung bình $760,000 (co-invest $400K + integration $120K + governance $80K/năm) |
| **Control** | Tối đa (9/10) — sở hữu IP, tự quyết tech stack | Thấp nhất (2/10) — limited customization, phụ thuộc roadmap vendor | Trung bình (6/10) — chia sẻ control, cần governance chung |
| **Time** | Chậm nhất — code PART 3 giả định build luôn cần ≥2× deadline mua (tối thiểu ~6 tháng, thường 12+) | Nhanh nhất — deploy 2–8 tuần | Trung bình — 4–8 tháng tùy mức độ co-development |

Tóm 1 câu: **Build = trả tiền trước, nhận asset về sau; Buy = trade control lấy speed; Partner = chia sẻ risk & reward.**

**Câu 2: TCO và tại sao quan trọng hơn upfront cost**

- **TCO (Total Cost of Ownership)** = tổng chi phí sở hữu trong 3–5 năm: acquisition + integration + vận hành/bảo trì + vendor management + compliance evidence + **exit/migration cost**.
- **Quan trọng hơn upfront** vì:
  1. Chi phí ẩn tích lũy vượt chi phí thấy được — ví dụ license "chỉ" $120K/năm nhưng TCO buy = $730K (integration $150K + exit $100K + vendor mgmt $40K/năm).
  2. Build có ongoing $330K/năm (30% capacity bảo trì $270K + infra $60K) — chi phí này không xuất hiện trong slide pitch "ta tự xây free".
  3. Quyết định sống 5+ năm — upfront chỉ là phần nổi tảng băng; lỗi phổ biến là compare "license $50K" với "build $500K" mà quên integration $300K (PART 8, Lỗi 4).

**Câu 3: 3 hidden costs khi buy solution** (đúng theo `tcoBuy` trong code PART 3)

1. **Integration cost ban đầu** — $150K: data mapping, custom workflow, touch points giữa hệ thống của bạn và vendor.
2. **Vendor management hàng năm** — $40K/năm: negotiation, renewal, evaluation, quản lý quan hệ hợp đồng.
3. **Exit / migration provision** — $100K: chi phí rời vendor (data export, re-integration, dual-run).

*(Hidden cost thứ 4 thường gặp ngoài code: license tăng giá khi renewal — lesson ghi ~10–30%/năm.)*

**Câu 4: Not Invented Here (NIH) syndrome và cách tránh**

- **Mô tả**: team luôn chọn build, bác bỏ mọi proven solution bên ngoài ("chúng ta viết giỏi hơn") — thiên hướng nhận thức coi nội bộ = ưu việt.
- **Hậu quả**: lãng phí nguồn lực, time-to-market chậm, burnout, opportunity cost của các project bị hủy sau 6 tháng.
- **Cách tránh**:
  1. Bắt buộc **business case**: ai đề xuất build phải trình TCO 3–5 năm và so sánh với vendor tương đương (chính là DecisionMatrix PART 3).
  2. **Audit lịch sử quyết định**: bao nhiêu % quyết định là build? Tính opportunity cost của các project build bị hủy.
  3. Phân loại **core vs context** (Hamel & Prahalad): core → build, context → buy — dùng tiêu chí, không dùng cảm tính.

**Câu 5: Strategic importance vs Operational necessity — approach khác nhau thế nào**

- **Strategic importance** = capability là core differentiator, khách hàng chọn bạn *vì* nó (recommendation của Netflix, fraud model của bank). → Approach: **build** (hoặc **partner** nếu thiếu expertise), weight `strategicImportance` cao (0.25 trong code), đánh giá bằng competitive advantage chứ không chỉ cost.
- **Operational necessity** = capability cần để *hoạt động* nhưng không differentiate (email, billing, auth, feature flags). → Approach: **buy**, weight `timeToMarket` + `totalCost` cao hơn, đánh giá bằng speed + reliability + giá.
- **Thứ tự đúng**: phân loại capability (Core / Supporting / Peripheral) **trước**, rồi mới chấm điểm matrix — nếu đảo thứ tự, bias (NIH, vendor hype) sẽ chi phối trọng số.

### 3 câu phân tích tình huống

**Câu 1: Real-time analytics — 3 data engineers, deadline 6 tháng, budget $1M**

- **Build**: ❌ — với 3 eng, build cần ≥4–5 người và ~12 tháng (mô hình PART 3: build luôn ≥2× deadline). 6 tháng + 3 người = execution risk cao, burnout, TCO vượt $1M. Điểm `timeToMarket` build với deadline <6 tháng chỉ 1/10.
- **Buy**: ✅ khuyến nghị chính — analytics (Redpanda/ClickHouse/Amplitude/Kafka Cloud…) phần lớn là commodity; deploy 2–3 tháng, nằm trong budget. Trade-off: vendor lock-in, limited custom query, rate limits.
- **Partner**: khả thi nếu cần custom pipeline, nhưng governance overhead không đáng với deadline 6 tháng và team nhỏ.
- **Khuyến nghị: BUY.** Cite decision matrix: `teamExpertise=low`, `timePressureMonths=6` → build thua cả time lẫn cost; failure mode liên quan là **NIH** (tự build khi commodity) và **Underestimating Integration Cost** (quên $150K tích hợp vào TCO).

**Câu 2: E-commerce 50M users — tự build recommendation hay AWS Personalize? Core differentiator = product selection**

- Phân tích: recommendation **không phải** core differentiator trong brief này — *product selection* mới là. Theo heuristic PART 7: *Core → Build, Commodity → Buy, Strategic-but-lacking-expertise → Partner* → recommendation ở đây là **supporting**.
- **Khuyến nghị: BUY (AWS Personalize)** — 2 tháng thay vì 12 tháng, $500K/năm thay vì $2M + 10 eng. Tập trung engineering vào product selection/search — thứ khách hàng chọn bạn vì nó.
- Lưu ý số liệu: 50M users → Personalize có thể bill shock theo request; phải tính TCO 3 năm (license tier + integration), không so "2 tháng deploy" với "12 tháng build" không tính ongoing.
- **Failure mode cảnh báo**: nếu sau này nhận ra recommendation *trở thành* differentiator → đây là lỗi **Ignoring Strategic Importance** theo chiều ngược lại; cần revisit định kỳ 6 tháng. Tránh cả hai cực đoan: NIH (build everything) và mua core competency.

**Câu 3: Startup y tế — video consultation HIPAA, không chuyên gia nội bộ, 4 tháng, audit sau 6 tháng**

- **Build**: ❌ nghiêm cấm — không có HIPAA expertise + 4 tháng → không đủ chứng minh với auditor; 100% trách nhiệm khi breach. Rủi ro audit fail = shutdown.
- **Buy**: ✅ khuyến nghị — vendor có HIPAA compliance + ký **BAA (Business Associate Agreement)** (Twilio Video, Daily.co, Zoom Clips…): audit evidence có sẵn, deploy 2–4 tuần, kịp trước audit tháng 6.
- **Partner**: được nhưng quá nặng governance cho startup 4 tháng — steering committee + legal không kịp timeline.
- **Khuyến nghị: BUY** với điều kiện: BAA rõ ràng, shared responsibility model được hiểu đúng (PART 5 Security & Compliance), exit clause + data portability. Failure modes liên quan: **Underestimating Integration Cost** (tích hợp EHR/telehealth workflow) và **Vendor Lock-in** (thiếu exit strategy trước khi ký).

### 2 câu thiết kế hệ thống

**Câu 1: Decision framework cho doanh nghiệp >50 microservices + governance model**

Thiết kế 4 lớp:

1. **Capability classification (trước tiên)** — mỗi service trong service catalog bắt buộc gắn metadata: `importance = core | supporting | peripheral`, owner, approach hiện tại (build/buy/partner/maintain). Đây là "framework chuẩn của tổ chức" (PART 11).
2. **Decision flow chuẩn hóa** — dùng đúng Diagram 1 (PART 6) như gate: Core? → Có expertise? → Build / Partner; Peripheral? → Buy; Time-critical? → Buy.
3. **Tiered governance** (không phải mọi service đều cần RFC):
   - **Tier-1 (core, customer-facing, >$100K TCO)**: qua 4-gate framework (PART 11) — Design doc 1 trang + DecisionMatrix + sensitivity ≥2 trục + RFC checklist + Principal approve + revisit 6 tháng.
   - **Tier-2 (supporting)**: Staff-level review, TCO estimate 1 trang.
   - **Tier-3 (peripheral, reversible & cheap)**: Gate 0 cho qua — team tự quyết theo policy đã document, log vào catalog.
4. **Vận hành**: platform team sở hữu framework (không phải mỗi team tự vẽ matrix); decision register/ADR tập trung; audit NIH định kỳ (% quyết định là build); sensitivity + TCO revisit cùng nhịp roadmap review Lesson 46; RACI rõ cho việc classify service mới (gate khi thêm microservice vào catalog).

*Anti-pattern check*: nếu mọi quyết định đều qua cùng một meeting → bottleneck (centralized trade-off); nếu không ai approve → wheel reinvented (decentralized trade-off). Giải pháp chính là tiering như trên.

**Câu 2: Exit strategy cho vendor dependency quan trọng + kiến trúc giảm lock-in + duy trì optionality**

- **Kiến trúc mẫu**:
  1. **Abstraction layer / Anti-corruption layer** — interface trước implementation (repository pattern, ports & adapters): business logic chỉ gọi `PaymentPort`, implementation vendor nằm sau 1 adapter. Đổi vendor = viết adapter mới.
  2. **Contract-first integration** — định nghĩa OpenAPI/AsyncAPI contract của riêng bạn, test bằng contract tests; vendor phải conform vào contract của bạn, không phải ngược lại.
  3. **Data portability by design** — dữ liệu sinh ra luôn ghi cả về store trung gian (data lake/CSV export định kỳ) theo format chuẩn của bạn, không chỉ format proprietary của vendor.
  4. **Strangler fig cho migration** — chuyển dần theo route/feature, dual-run, không big-bang; giữ abstraction layer được test (contract test chạy CI) để optionality không mốc.
- **Contract levers**: exit clause, data export API + format, price escalation cap, termination notice ≥6 tháng, ownership data thuộc về bạn.
- **Duy trì optionality theo thời gian**: định kỳ 6 tháng (a) chạy "exit drill" — ước lượng switching cost mới, (b) evaluate alternatives 1–2 vendor, (c) tránh proprietary data format, (d) multi-vendor strategy cho capability Tier-1, (e) revisit cùng nhịp roadmap L46. Reversibility là two-way door — giữ options mở chừng nào còn rẻ để giữ (PART 9).

### 1 bài tổng hợp — CTO fintech, 5 capabilities + roadmap 3 năm

**Khuyến nghị từng capability** (mỗi cái cite decision matrix criterion + failure mode PART 8):

| # | Capability | Approach | Justification (decision criterion) | Failure mode tránh |
|---|---|---|---|---|
| 1 | **Payment processing** | **Partner** (orchestration + PSP integration), split: risk rules engine → Build | Strategic nhưng deadline + compliance nặng → PART 3: Partner 5.55 > Build 5.45 > Buy 4.8; `controlNeeded` giữ được 6/10 | **Political Decision Making** — chốt bằng matrix số, không bằng "sếp thích vendor"; **Vendor Lock-in** — exit clause ngay từ đầu |
| 2 | **Fraud detection** | **Build** (team có domain + risk expertise) | Core differentiator — PART 7 tình huống 2: compliance-heavy + domain expertise sẵn có → build; `strategicImportance=high` được 8–9 điểm | **Ignoring Strategic Importance** nếu mua model generic — auditor khó chứng minh model phù hợp rủi ro đặc thù |
| 3 | **Customer support chatbot** | **Buy** (Intercom/Zendesk AI hoặc LLM API) | Commodity, non-core → heuristic PART 7: *Commodity → Buy*; `totalCost` + `timeToMarket` weight cao | **NIH** — tự build chatbot = lại phát minh lại bánh xe; tích hợp vào TCO (hidden cost integration) |
| 4 | **Compliance reporting** | **Buy** (regtech reporting tool) | Operational necessity — standard formats, không differentiate; audit evidence có sẵn từ vendor | **Underestimating Integration Cost** — nối data source vào report tool luôn đắt hơn license; tính vào TCO |
| 5 | **Mobile app framework** | **Buy / Maintain** (Flutter hoặc React Native — dùng OSS có sẵn, không tự viết framework) | Framework = peripheral/commodity; cả industry dùng OSS; team lo feature layer chứ không lo framework core | **NIH** — "team mình viết UI framework giỏi hơn" là NIH kinh điển; **Vendor Lock-in** nếu chọn framework proprietary (giữ abstraction cho business logic tách khỏi UI layer) |

**Roadmap 3 năm (evolution of decisions):**

- **Year 1 (speed + foundation)**:
  - Q1: mua chatbot + compliance reporting (quick wins, OpEx); ký partner contract payment với exit clause + RACI (Lab 2); thuê/đào tạo 3–4 eng cho fraud team.
  - Q2–Q3: ship fraud engine v1 (build, vẫn behind feature flag); payment partner integration live — đúng cam kết merchant (PART 11 case: launch tháng 6).
  - Q4: dựng abstraction layer cho chatbot (tránh lock-in); service catalog + capability classification toàn công ty (Lab 3).
- **Year 2 (deepen core, revisit non-core)**:
  - Fraud engine v2 differentiates (model độc quyền — đây là asset build tạo ra).
  - Revisit payment: sensitivity re-run với dữ liệu thật (PART 11: recommendation sít sao 5.55 vs 5.45 → revisit 6 tháng là bắt buộc); có thể *split thêm* phần risk rules nội bộ (như case study).
  - Compliance reporting: audit lần 1 với vendor → nếu cần custom nhiều → cân nhắc partner.
  - TCO review: license tăng ~10%/năm, team salary +8%/năm → sensitivity trên TCO.
- **Year 3 (portfolio balance + reversibility)**:
  - Portfolio review toàn bộ: core % build / peripheral % buy — mục tiêu cân bằng, không phải 1 quyết định lẻ (Principal portfolio approach, PART 11).
  - Payment: nếu strategic proof đủ (retention/uptime data) → có thể internalize dần qua strangler pattern; nếu không → gia hạn partner.
  - Exit drill định kỳ cho mọi vendor Tier-1; tech debt register (L49) review cho các build bị trễ.
  - Đồng bộ với technology roadmap Lesson 46 — mỗi initiative có targetMetric chứng minh quyết định đúng sau 6 tháng.

---

## PART 10 — Hands-on Labs: Gợi ý / Đáp án chi tiết + Rubric

### Lab 1: Build vs Buy Decision for Authentication System (`auth-analysis.ts`)

**Ước lượng thời gian: 60–90 phút** (Task 1a–c: 40 phút; Task 2–3: 25 phút; Task 4 migration plan: 20–25 phút; extension: +30 phút).

**Gợi ý / đáp án chi tiết:**

**Task 1a — `calculateBuildCost`** (theo comment TODO trong starter):
```
initial      = 4 eng × 6 tháng × $180K loaded            = $360,000
maintenance  = 4 eng × 30% × $180K × 3 năm              = $648,000
compliance   = 2 certification × $50K                     = $100,000
TCO 3y build ≈ $1,108,000
fitsTimeline = false  (build cần ≥6 tháng, requirement = 3 tháng)
risks: timeline miss, HIPAA/SOC2 audit tự lo, burnout 4 eng
```

**Task 1b — `calculateBuyCost`**:
```
license      = Auth0/Okta enterprise ~1M MAU ≈ $200–260K/năm (lấy $240K)
integration  = $150,000
vendor mgmt  = $40K × 3                            = $120,000
exit         = $100,000
custom gap   = legacy-SAML-quirk workaround ≈ $50K  (tenant-branded-login vendor hỗ trợ)
TCO 3y buy ≈ $1,110,000–$1,160,000
fitsTimeline = true  (2–3 tháng)
risks: vendor lock-in, custom feature gap, renewal price hike
```
*Lưu ý*: tính `customFeatures` — feature nào vendor KHÔNG hỗ trợ → chi phí workaround (điều starter yêu cầu).

**Task 1c — `calculatePartnerCost`**:
```
co-investment ≈ $300,000 (identity provider partnership)
integration   = $120,000
governance    = $80K × 3                            = $240,000
TCO 3y partner ≈ $660,000
fitsTimeline = false/partial (4–5 tháng — quá 3 tháng nhưng nhanh hơn build)
risks: governance overhead, IP/SLA ambiguity, deadlock
```

**Task 2 — sắp xếp + gắn cờ risk**: sort tăng dần TCO → Partner ($660K) < Buy (~$1.13M) < Build ($1.11–1.16M — tùy license estimate, build và buy gần nhau nhưng build *không kịp timeline*). Gắn cờ: `fitsTimeline=false` cho build/partner = blocker với requirement 3 tháng.

**Task 3 — recommendation cho scenario startup (1M users, 3 tháng, $400K budget, SOC2+GDPR)**:
> **Khuyến nghị: BUY** (Auth0/Okta) — hoặc Partner nếu muốn control cao hơn. Build loại ngay: `fitsTimeline=false`, compliance audit 2 chứng chỉ không kịp trong 3 tháng. Justification trích tiêu chí: `timeToMarket` (deadline 3 tháng → buy 9/10, build 1/10) + `complianceRisk` (vendor đã có SOC2 evidence) + `totalCost` (TCO buy ≈ build nhưng risk thấp hơn). Failure mode đã tránh: *Underestimating Integration Cost* (đã include $150K).

**Task 4 — Migration plan 1 trang** (nếu chọn sai/later exit):
- **Data export**: users, credentials hash (bcrypt/argon2 migration map), MFA factors, SAML config, sessions → format chuẩn JSON/CSV, kiểm tra vendor export API trước khi ký.
- **Timeline**: dual-run 4 tuần (cũ + mới song song, shadow traffic) → cutover theo tenant → rollback window 2 tuần; tổng 3–4 tháng.
- **Cost**: engineering 2 người × 2 tháng + vendor exit fee + data transformation ≈ $80–120K (chính là exit provision $100K đã tính trong TCO).

**Test cases — đáp án kỳ vọng:**

| Tình huống | Khuyến nghị mong đợi | Lý do (criteria) |
|---|---|---|
| SOC2+GDPR, timeline 3 tháng | **Buy hoặc Partner** | Build không kịp audit + timeline |
| Timeline 9 tháng, không custom feature | **Buy** | Commodity, nhanh, rẻ |
| Strategic differentiator + security expertise + 12 tháng | **Build** | `strategicImportance=high` + expertise + đủ time |
| Custom feature nhiều mà vendor không hỗ trợ | **Partner hoặc Build** | Buy bị phạt ở customization (`controlNeeded=2`) |

**Rubric chấm Lab 1 (100 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | • 3 hàm `calculate*` implement đúng công thức mô hình chi phí trong TODO — **không hardcode kết quả** (đổi input là số đổi)<br>• `analyzeAuthOptions` trả đủ 3 option, sort đúng theo TCO, gắn cờ `fitsTimeline` + `risks[]`<br>• Recommendation khớp cả 4 test case ở trên<br>• Migration plan nêu đủ data export + timeline + cost<br>• `customFeatures` được kiểm tra: feature vendor không hỗ trợ → có chi phí workaround |
| **Performance** | 20 | • Chạy được scenario growth 100K → 10M users (extension) không cần sửa code — TCO là hàm thuần O(1) của input<br>• Không recompute thừa (TCO tính 1 lần/lượt, reuse giữa ranking và justification)<br>• Deterministic: cùng input → cùng output, chạy lại được để so sánh các scenario |
| **Code quality** | 30 | • Hoàn thành mọi `throw new Error("Implement me")` — interface `OptionAnalysis` dùng đúng, `option` là union type<br>• Hằng số đặt tên (`LOADED_COST`, `INTEGRATION_INITIAL`…), không magic number rải rác<br>• Hàm thuần (pure function) tách khỏi `console.log` IO<br>• Justification tiếng Việt trích dẫn đúng tiêu chí (strategicImportance, timeToMarket, complianceRisk)<br>• Không duplicate logic chi phí giữa 3 hàm |

---

### Lab 2: Partnership Governance Design (`partnership-governance.md`)

**Ước lượng thời gian: 45–60 phút** (governance + IP: 20 phút; RACI 8 hàng: 15 phút; conflict + exit: 15–20 phút; extension incentive: +20 phút).

**Gợi ý / đáp án chi tiết (điền vào starter template):**

**1. Steering Committee:**
- Composition: **2 người mỗi bên** (A: Eng lead + Product head; B: ML lead + Infra lead) → 4 người, **có tie-breaker**: chủ tịch luân phiên hoặc neutral chair có casting vote; deadlock 50/50 → escalate theo Conflict Resolution (hạn 10 ngày, không "để đó").
- Cadence: 2 tuần/lần (30–45 phút), agenda cố định: milestone status → blockers → decision requests.
- Decision rights: day-to-day technical → working level; budget >$100K, roadmap priority, hiring joint, pricing → SC. **Mỗi loại quyết định đúng một owner** (acceptance criterion).

**2. IP Model:**
- **Background IP**: mỗi bên giữ nguyên sở hữu; cấp license **non-exclusive, royalty-free, chỉ trong phạm vi dự án** cho bên kia.
- **Foreground IP**: sở hữu chung (joint ownership) + **field-of-use license**: A dùng cho commerce/retail domain, B dùng cho AI tooling/infra domain — tránh A bán model cho đối thủ của B. Nếu có exclusivity → giới hạn thời gian (ví dụ 18 tháng).
- License grants ghi rõ: sublicense, đổi chủ sở hữu khi M&A, royalty nếu generate revenue.

**3. Conflict Resolution (giữ đúng template):** Working level 5 ngày làm việc → Director escalation 10 ngày → Mediation → Arbitration → Termination rights. Mỗi bước có deadline cứng; quá deadline = auto-escalate.

**4. Exit Criteria (specific, đo lường được — không "if things go badly"):**
- Milestones: M1 prototype chạy được với data thật ≤ tháng 4; M2 production ≥99.5% uptime ≤ tháng 9; M3 revenue/shared cost target ≤ tháng 18.
- Termination nếu: trễ >2 milestone liên tiếp, hoặc breach security, hoặc deadlock không giải được sau arbitration.
- On exit: foreground IP license sống sót (perpetual cho bên có background liên quan — ghi rõ trong §2); data trả lại/deletion trong 30 ngày kèm certificate of deletion; dual-run 60 ngày hỗ trợ chuyển đổi.

**5. RACI matrix — 8 hoạt động, mỗi hàng đúng 1 "A":**

| Activity | A-Eng | A-PM | B-ML | B-Infra | Joint SC |
|----------|-------|------|------|---------|----------|
| Model training | C | I | **R** | C | **A** |
| Data labeling | **R** | **A** | C | I | I |
| Production deployment | C | I | C | **R** | **A** |
| Security review | **R** | **A** | C | R | I |
| Roadmap prioritization | C | C | C | C | **A** (mỗi bên 1 vote, chair tie-break) |
| Hiring (joint roles) | C | C | C | C | **A** |
| Pricing | I | **R** | C | I | **A** |
| Customer support | C | **R** | I | I | **A** |

*(R=Responsible, A=Accountable, C=Consulted, I=Informed — không hàng nào có 2 A.)*

**Hints từ bài giải quyết:** decision speed → ít approval layers, deadline cứng mỗi escalation; deadlock → tie-breaker ngay từ đầu (không phải "họp thêm"); IP licensing → partner KHÔNG dùng được model cho khách hàng khác ngoài field-of-use.

**Rubric chấm Lab 2 (100 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | • Governance model đủ: steering committee (composition, cadence, decision rights) — mỗi loại quyết định có **đúng một owner**<br>• IP rights xác định cho **cả background lẫn foreground** + license grants cụ thể (field-of-use/sublicense)<br>• Exit criteria **specific + đo lường được** (có số, có deadline — không mơ hồ)<br>• RACI phủ **≥8 hoạt động**, **không hàng nào nhiều hơn 1 "A"**<br>• Conflict resolution có escalation path đầy đủ 3 bước với deadline |
| **Performance** | 20 | *(Ở lab doc: đo bằng "decision performance" — tốc độ quyết định)*<br>• Không có approval bottleneck: mọi quyết định thường có đúng 1 owner + SLA (vd. working level ≤5 ngày)<br>• Deadlock được xử lý tự động (tie-breaker / auto-escalate) — không tồn tại trạng thái "chờ vĩnh viễn"<br>• Meeting cadence gọn (≤45 phút, 2 tuần/lần) — coordination overhead không nuốt capacity |
| **Code quality** | 30 | *(Ở lab doc: đo bằng chất lượng artifact)*<br>• Template được điền đầy đủ 5 mục, không có "..." sót lại<br>• Ngôn ngữ không mơ hồ — mọi term đo được ("trễ >2 milestone", không phải "nếu tiến độ xấu")<br>• Nhất quán internal (IP §2 license khớp với exit §5; decision rights §1 khớp RACI §3)<br>• Cấu trúc giữ đúng starter template, dễ review trong 1 trang<br>• Extension: incentive alignment (revenue share / equity / exclusivity) được đề xuất có cơ chế |

---

### Lab 3: Technology Radar for Build/Buy Decisions (`tech-radar.ts`)

**Ước lượng thời gian: 60–90 phút** (20 capabilities + classify: 25 phút; `recommend()` implement: 25 phút; migration roadmap: 25–30 phút; extension cost-benefit: +30 phút).

**Gợi ý / đáp án chi tiết:**

**Task 1 — 20 capabilities** (đúng gợi ý trong bài): payment, auth, search, analytics, email, CDN, CI/CD, monitoring, recommendation, fraud detection, chatbot, CMS, data warehouse, feature flags, A/B testing, admin panel, mobile SDK, ML training, reporting, video streaming.

**Task 2 — phân loại gợi ý (một đáp án hợp lý):**

| Importance | Capabilities |
|---|---|
| **Core** (differentiator) | recommendation, fraud detection, search (nếu e-commerce), payment (fintech), ML training |
| **Supporting** (cần, không unique) | auth, analytics, A/B testing, feature flags, admin panel, reporting, data warehouse |
| **Peripheral** (commodity) | email, CDN, CI/CD, monitoring, CMS, video streaming, chatbot, mobile SDK |

**Task 3–4 — `recommend()` — đáp án code khớp decision flow PART 6 Diagram 1:**

```typescript
function recommend(c: Capability): Recommendation {
  const hasTime = c.timeToMarketMonths >= 9;
  const exp = c.teamExpertise;

  let recommended: Approach;
  let rationale: string;

  if (c.importance === "peripheral") {
    recommended = "buy";
    rationale = "Peripheral/commodity → Buy theo decision flow: không differentiate, vendor gánh undifferentiated heavy lifting.";
  } else if (c.importance === "supporting") {
    recommended = exp === "high" ? "build" : "buy";
    rationale = exp === "high"
      ? "Supporting + expertise cao → Build/Maintain được nhưng vẫn ưu tiên Buy nếu không cần customize."
      : "Supporting nhưng thiếu expertise → Buy: commodity, giữ nguồn lực cho core.";
  } else { // core
    if (exp === "high" && hasTime) {
      recommended = c.current === "build" ? "maintain" : "build";
      rationale = "Core + expertise cao + đủ thời gian (≥9 tháng) → Build: sở hữu IP, control tối đa.";
    } else if (exp === "low") {
      recommended = "partner";
      rationale = "Core nhưng thiếu expertise → Partner: chia sẻ rủi ro, tiếp cận expertise, giữ partial control.";
    } else {
      recommended = c.timeToMarketMonths < 9 ? "partner" : "build";
      rationale = "Core + expertise medium → đủ 9 tháng thì Build, gấp hơn thì Partner (balance speed/control).";
    }
  }

  const migrationNeeded =
    c.current !== "none" &&
    !(c.current === "build" && recommended === "maintain") &&
    c.current !== recommended;

  return { capability: c.name, recommended, rationale, migrationNeeded };
}
```

**Test cases — đáp án kỳ vọng:**

| Capability | importance | expertise | Expected | Branch trong code |
|---|---|---|---|---|
| Recommendation engine | core | medium | **Partner hoặc Build** (12 tháng → Build; <9 tháng → Partner) | core branch |
| Email delivery | peripheral | low | **Buy** | peripheral branch |
| Core pricing engine | core | high | **Build/Maintain** | core + high + time ≥9 |
| Feature flags | supporting | low | **Buy** | supporting + low |

**Task 5 — Migration roadmap (không cần code):** sắp xếp theo (1) lock-in risk cao nhất trước (auth, payment nếu đang proprietary), (2) dependency (analytics trước A/B testing — A/B cần data pipeline), (3) effort estimate từng migration (vd. email self-host → SendGrid: 2 tuần; CMS: 6 tuần). Đánh dấu capability nào đổi approach trước, migration nào phụ thuộc migration khác.

**Rubric chấm Lab 3 (100 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | • **20 capabilities** được classify đầy đủ (importance + current + recommendation)<br>• Cả 4 test case trả về đúng expected<br>• `migrationNeeded = true` đúng khi `current` khác `recommended` (và `false` cho build→maintain)<br>• Recommendation áp dụng đúng decision flow Diagram 1 — không phải gut feeling<br>• Migration roadmap có dependency + thứ tự + effort estimate |
| **Performance** | 20 | • `recommend()` là hàm thuần — map 20 hay 2000 capability cũng O(n), không hardcode theo tên capability<br>• Không recompute classification thừa; `console.table` render được toàn bộ results<br>• Extension TCO-benefit chạy được bằng cách gọi thêm hàm thuần, không đụng logic recommend |
| **Code quality** | 30 | • Type đủ (`Importance`, `Approach`, `CurrentState`, `Recommendation`) — không `any`<br>• `throw new Error("Implement me")` đã thay; nhánh logic bám comment TODO (core+expertise+time / peripheral→buy / core thiếu expertise→partner)<br>• `rationale` trace ngược được về một tiêu chí trong decision matrix (mỗi câu rationale nêu tiêu chí + lý do)<br>• 18 capability còn lại được thêm vào `radar` array (không để TODO)<br>• Constants/điều kiện đặt tên rõ (`hasTime` thay vì `c.timeToMarketMonths >= 9` rải rác) |

---

## Đáp án nhanh — Self-check trong bài

### Active recall PART 3 (đoán trước khi chạy)

**Thử 1 — `s1`: `timePressureMonths: 12`, `teamExpertise: "high"` (còn lại như scenario gốc):**

| Option | Weighted score | TCO 3y |
|---|---|---|
| **BUILD (thắng)** | **6.05** | $2,790,000 |
| PARTNER | 5.35 | $760,000 |
| BUY | 4.40 | $730,000 |

→ **BUILD thắng**: đủ 12 tháng (timeToMarket build lên 7/10 thay vì 4) + expertise cao. *Nhưng TCO build tăng lên $2.79M (24 tháng dev) — thắng điểm, đắt tiền.*

**Thử 2 — `s2`: `strategicImportance: "low"`, `complianceRequirements: []`:**

| Option | Weighted score | TCO 3y |
|---|---|---|
| **BUY (thắng đậm)** | **6.30** | $730,000 |
| PARTNER | 5.05 | $760,000 |
| BUILD | 3.75 | $1,890,000 |

→ **BUY thắng đậm**: strategic low → scoreBuy strategicImportance = 8/10 (trái với 2/10 khi high). Không compliance → build không được bonus 8 ở complianceRisk.

### Expected output scenario gốc (PART 3)

```
Recommended: PARTNER
PARTNER 5.55 ($760,000) > BUILD 5.45 ($1,890,000) > BUY 4.80 ($730,000)
```

### Bảng sensitivity (PART 11) — nhanh

| Trục xoay | Kết quả |
|---|---|
| `timeToMarket` weight 0.20 → 0.40 | Build có thể vượt Partner → **mong manh** |
| `timePressureMonths` 6 → 12 | **Build thắng** (đúng s1) |
| `strategicImportance` high → low | **Buy thắng đậm** (đúng s2) |
| Loaded cost $180K → $220K | Build đắt thêm ~$240K/3y → Partner nới khoảng cách |
| Quên integration + exit ($250K) | Buy "rẻ giả" — lỗi Excel cổ điển, code PART 3 đã bắt |

**Quy tắc**: recommendation đổi khi xoay ±0.1 weight hoặc ±3 tháng deadline → quyết định **mong manh**, thu thập thêm dữ liệu trước khi chốt. Không đổi trên mọi trục → chắc chắn, tiến hành + ghi assumptions vào ADR.

### Flashcards PART 13 — đáp án nhanh 10 card

1. **3 chiều tiêu chí**: strategic importance, time-to-market, TCO.
2. **Luôn build khi**: core differentiator + team đủ expertise + giá trị chiến lược dài hạn.
3. **TCO**: tổng chi phí 3–5 năm — acquisition, integration, maintenance, support, **exit cost**.
4. **3 hidden costs khi buy**: integration development, vendor management overhead, migration/exit cost.
5. **NIH syndrome**: thiên hướng tự xây mọi thứ, từ chối solution bên ngoài đã chứng minh.
6. **Tránh vendor lock-in**: abstraction layer, exit clause, data portability, multi-vendor strategy.
7. **Partner > Buy khi**: cần customization + strategic alignment + chia sẻ rủi ro + năng lực bổ sung.
8. **Governance chống partnership thất bại**: joint steering committee, RACI rõ, health check định kỳ, escalation path, exit criteria.
9. **Phân loại capability**: Core (differentiator) / Supporting (cần nhưng không unique) / Peripheral (commodity).
10. **Reversibility**: giữ options mở, giảm hối tiếc, ưu tiên two-way doors (buy/partner) trong bất định — chỉ build khi sẵn sàng sống 5+ năm với quyết định.

### Câu hỏi dẫn dắt Socratic (PART 2) — đáp án chốt

1. **Khi nào build sai lầm**: core commodity (mua core = bán advantage), thiếu expertise, deadline <2× effort ước tính, team không carry được maintenance 30%.
2. **Hidden costs buy**: integration $150K + vendor mgmt $40K/năm + exit $100K — slide demo không bao giờ nói.
3. **Partner khác buy**: co-develop + chia sẻ IP/risk thay vì service thuần; thất bại do misalignment — detect được từ đầu bằng delivery velocity ↓ và decision latency ↑ (PART 8 Lỗi 3).
4. **Chống bias/political**: chạy DecisionMatrix trước khi họp (số liệu công khai như case PART 11), stakeholder alignment workshop, facilitator ≠ author, document rationale.
