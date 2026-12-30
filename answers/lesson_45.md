# Answer Key — Lesson 45: Cross-Team Collaboration and Influence

> Stage 6 | Module: Leadership | Nguồn: `lessons/stage-06/lesson_45.html`
> File này chỉ chứa đáp án/gợi ý — không sửa HTML bài học.

---

## PART 12 — Đáp án Knowledge Assessment (11 câu)

### A. 5 câu hiểu biết

**C1. Sự khác biệt giữa influence và authority (ví dụ SE):**

- **Authority** là *positional*: đến từ org chart/chiếu chức, được cấp trên trao, chỉ hiệu lực trong team mình, tạo ra **compliance** (tuân thủ mệnh lệnh), mất khi đổi role.
- **Influence** là *earned*: đến từ social capital, technical credibility, reciprocity và coalition building; hiệu lực cross-team, tạo ra **commitment** (cam kết tự nguyện), theo bạn mãi dù đổi role.
- Ví dụ: một Staff Engineer không quản lý 12 team nhưng nhờ đã từng giúp team khác debug production, viết RFC có số liệu, và build coalition với 2–3 early adopters nên 12 team tự nguyện migrate shared library `@company/auth-core` — đó là influence. Ngược lại, nếu VP ra lệnh "tuần sau phải migrate xong" thì đó là authority (team làm vì tuân thủ, không vì tin vào giải pháp).

**C2. RACI và lý do chỉ 1 Accountable:**

- **RACI** = **R**esponsible (người làm), **A**ccountable (người chịu trách nhiệm cuối cùng về kết quả), **C**onsulted (góp ý hai chiều), **I**nformed (được báo cáo một chiều).
- Chỉ có **1 Accountable** mỗi task vì accountability phải *uniquely attributable*: khi kết quả sai, chỉ một người bị hỏi trách nhiệm. Tool trong bài (`RACIMatrix.addTask`) chính thức hóa rule này bằng validation: 0 A → throw, >1 A → throw.
- Nếu có **2 Accountable**: "two bosses problem" — mỗi A đổ lỗi cho A kia, quyết định cuối không ai sở hữu, delay tăng, và khi escalate không biết đi gặp ai. Ngược lại, nhiều R vẫn được (phân công nhiều người thực hiện), C/I càng nhiều càng tốt miễn không làm chậm quyết định.

**C3. Conway's Law và Reverse Conway Maneuver:**

- **Conway's Law**: "Organizations which design systems are constrained to produce designs which are copies of the communication structures of these organizations" — kiến trúc hệ thống phản ánh cấu trúc giao tiếp của tổ chức. Ví dụ: 4 team tách biệt → 4 microservices không tích hợp sâu; team silo → service silo.
- **Reverse Conway Maneuver**: chủ động tái cấu trúc tổ chức *trước* để khớp với kiến trúc mong muốn. Ví dụ: muốn microservices theo domain → tạo team theo domain boundaries; muốn platform dùng chung → tạo platform team; muốn tăng sáng tạo → tạo stream-aligned teams.

**C4. Power/Interest matrix — 4 quadrants và engagement strategy:**

| Quadrant | Strategy | Tactic mẫu |
|---|---|---|
| High power + high interest → **Manage Closely** | Dành nhiều thời gian nhất, biến họ thành co-owner | 1:1 hàng tuần, mời review RFC, address từng concern, share early wins |
| High power + low interest → **Keep Satisfied** | Giữ hài lòng, đừng làm phiền quá | Executive summary ngắn, speak ngôn ngữ business ($2M/năm), notify trước khi announce |
| Low power + high interest → **Keep Informed** | Nuôi interest, biến họ thành supporter | Weekly update, share RFC + migration guide, demo, celebrate early adopters từ team họ |
| Low power + low interest → **Monitor** | Nỗ lực tối thiểu, re-assess định kỳ | Quarterly check-in, newsletter, theo dõi interest tăng khi issue escalate |

**C5. Team Topologies — 4 team types và interaction modes:**

1. **Stream-aligned team** — mặc định, tập trung 1 product/value stream (Checkout, Payment); tương tác chủ đạo: *X-as-a-Service* với platform, *Collaboration* khi cần co-creation.
2. **Platform team** — cung cấp hạ tầng/tools/services (CI/CD, monitoring, auth library) để stream-aligned giao hàng nhanh hơn; tương tác: *X-as-a-Service*.
3. **Enabling team** — tạm thời, embedded để transfer kỹ năng (security champion 3 tháng); tương tác: *Facilitation*.
4. **Complicated-subsystem team** — component cần chuyên sâu (ML recommendation, DB query engine); tương tác: *Collaboration* với stream-aligned khi tích hợp.

Interaction modes tổng quát: **Collaboration** (làm chung tạm thời), **Facilitation** (dạy kỹ năng), **X-as-a-Service** (cung cấp/nhận service).

---

### B. 3 câu phân tích tình huống

**Tình huống 1 — Security vulnerability trong shared library, 10 teams busy:**

- **Stakeholder mapping**: (1) *Manage closely*: security lead, 2–3 team lead của service rủi ro cao nhất (payment/checkout — high influence + cao nếu đây là auth); (2) *Keep satisfied*: VP Engineering, Product Director (roadmap impact); (3) *Keep informed*: 10 team lead còn lại, QA, DevOps, customer support; (4) *Monitor*: CFO, team ít dùng library. Điểm influence/interest theo *quan sát thực tế*, không theo title.
- **Influence tactics**: frame bằng business/security risk chứ không phải "technical debt" (quantify: CVE severity, dữ liệu bị lộ, chi phí incident); viết RFC/migration guide + zero-downtime upgrade path để *giảm cost* cho 10 team; build coalition với 2–3 early adopters trước → social proof; dùng 1:1 và reciprocity (bạn đã từng giúp họ debug thì giờ họ giúp bạn fix); office hours để họ không tốn nhiều bandwidth.
- **Escalation criteria**: escalate *chỉ khi* đã thử (a) 1:1 với các lead resist, (b) RFC + data, (c) coalition ≥2 team hỗ trợ, mà vẫn blocked quá deadline rủi ro — escalate theo mẫu "I've tried X, Y, Z. Still blocked. Need your help." Nếu vulnerability critical (CVSS cao, exploit đang xảy ra) thì escalation lên VP/Security leadership là hợp lệ ngay, nhưng vẫn đi kèm bằng chứng đã cố influence. Red flag: >2 escalations/tháng.
- **Success metrics**: thời gian từ discovery → fix deploy ở production; % trong 10 teams đã upgrade (% adoption); % vulnerability scan sạch; lỗi bảo mật phát sinh sau fix (target = 0); thời gian trung bình mỗi team cần để migrate (proxy cho friction).

**Tình huống 2 — Acquire startup, tích hợp hệ thống, culture khác, resistant:**

- **Root causes**: (1) *incentive misalignment* — bên bị acquire lo giữ việc/identity, bên acquirer lo synergies; (2) *loss of autonomy & status* — đổi stack/role = mất chuyên môn họ đã tự hào; (3) *trust deficit & past M&A scars* — "lại bị nuốt rồi"; (4) *technical mismatch* thật sự (tech stack, SLA, compliance khác) chứ không chỉ tâm lý; (5) *information vacuum* — tin đồn lấp khoảng trống.
- **Change management strategy**: nguyên tắc *enable rather than force* (bài 45) — (a) không đụng tech stack trong 90 ngày đầu nếu không cần, để build trust; (b) identify early adopters bên startup, cho họ extra support + public recognition; (c) 1:1 với kỹ sư resistance để address concern cụ thể từng người; (d) tạo "culture bridge" — giữ nguyên người startup làm chủ domain, embed 1 engineer acquirer vào team họ và ngược lại (2-way rotation); (e) frame thay đổi bằng business problem chung, không bằng "chúng tôi mua các anh nên…".
- **Timeline**: Phase 0 (tháng 1): listen-tour, không quyết định — stakeholder mapping; Phase 1 (tháng 2–3): quick wins chung (fix bug pain point nhất mà 2 bên đều gặp); Phase 2 (tháng 4–6): align trên target architecture qua RFC có cả 2 bên viết; Phase 3 (tháng 7–12): phased migration có kill switch mỗi phase.
- **Risk mitigation**: giữ talent (retention bonus/role rõ ràng cho key startup engineers — rủi ro lớn nhất của M&A là mất người); tránh big-bang rewrite; metric theo dõi: voluntary attrition bên startup, adoption rate của tool chung, số initiative cross-team khởi xướng từ người startup (proof culture đang lành); rollback plan cho từng quyết định integrate.

**Tình huống 3 — Migrate REST → GraphQL cho 20 teams:**

- **Stakeholder segmentation**: theo Power/Interest — (1) *Manage closely*: 3–5 team consume API nhiều nhất + platform/API guild lead; (2) *Keep satisfied*: VP Eng, Product Director (roadmap/Q3), CFO nếu có cost; (3) *Keep informed*: 15 team còn lại, QA, mobile team; (4) *Monitor*: team chỉ đọc API ít. Theo *adoption readiness*: innovators (2–3 team) → early majority → laggards.
- **Adoption strategy**: không mandate — (a) chứng minh value bằng pilot với 2–3 team có pain point thật (giảm N+1 query, giảm client code); (b) cung cấp *tooling làm cho việc migrate dễ*: codegen, compatibility layer REST↔GraphQL, migration guide, office hours; (c) backward compatibility — chạy song song REST + GraphQL, không break API cũ; (d) RFC + API guild review để tạo ownership; (e) celebration "team of the month" cho early adopters.
- **Migration phasing**: Phase 1 (tuần 1–6): pilot 2 team + measure; Phase 2 (tuần 7–16): 5–7 team early majority, publish playbook từ lessons learned; Phase 3 (tuần 17–26): phần còn lại, hỗ trợ laggards 1:1; Phase 4: deprecate REST theo % traffic đã chuyển, có sunset timeline rõ. Mỗi phase có exit criteria.
- **Success criteria**: % teams đã migrate (% adoption — đo bằng traffic/telemetry); số endpoint REST còn active (giảm dần); client dev time/bug rate trước–sau (ví dụ giảm 30% time gọi API); N+1 query incidents; performance P99 của các query hot; survey satisfaction của 20 team; zero breaking change cho client trong migration (customer impact = 0).

---

### C. 2 câu thiết kế hệ thống

**Thiết kế 1 — Collaboration framework cho 300 engineers, 30 teams, nhiều product lines:**

1. **Org structure (Team Topologies)**: chia 30 team thành các *stream-aligned teams* theo product line (mỗi team 6–10 người — two-pizza rule); tạo 2–3 *platform teams* (Developer Experience: CI/CD, auth, observability; Data Platform); 1 *enabling team* xoay vòng (security champions, guild enablement); team *complicated-subsystem* cho ML/search nếu có.
2. **Coordination layer**: Tribe/Product-line level (≤150 người — Dunbar) với chapter (frontend/backend chapter có people manager); guild tự nguyện cho cross-cutting concerns (API guild, testing guild, security guild). Council giữa các product line họp 2 tuần/lần — 1 lần duy nhất cho alignment cấp cao.
3. **Decision framework**: RACI cho vận hành thường xuyên; DACI cho quyết định time-sensitive; RFC (template 10-item checklist) cho thay đổi cross-cutting ≥3 team. Quyết định đúng cấp: <50 người influence trực tiếp, >200 cần formal structure.
4. **Communication protocol**: async-first (RFC doc > Slack > meeting); weekly update cho manage-closely, bi-weekly cho keep-satisfied, monthly newsletter cho keep-informed; no-meeting blocks bảo vệ deep work.
5. **Shared goals & metrics**: company-level OKRs chung bên cạnh team OKRs (chống silo); cross-team metrics (deployment frequency, MTTR, adoption %); shared library có ownership rõ (platform team) + contribution model + automated quality gates (chống tragedy of the commons).
6. **Social capital system**: office hours, blameless post-mortem chia sẻ liên team, recognition program cho cross-team wins, 3-month rotation giữa các team để xây empathy.
7. **Measurement**: quarterly collaboration health survey ("Do you feel heard?"), số cross-team initiatives completed, coordination cost (eng-hours/week meeting), escalation frequency (red flag >2/tháng).

**Thiết kế 2 — Platform team organization cho công ty 5 products dùng chung hạ tầng:**

1. **Team types**: 5 *stream-aligned teams* (1/product) + 1–2 *platform teams* (Core Platform: compute/network/CI-CD; Data & Identity Platform) + *enabling team* tạm thời cho migration/onboarding + *complicated-subsystem team* nếu có module đặc thù (payment engine, ML ranking).
2. **Interaction modes**: stream-aligned ↔ platform chủ đạo bằng **X-as-a-Service** (self-service portal, IaC templates, golden paths — "make it easy, not just expected"); *Facilitation* khi platform ra tính năng mới (workshop 2 tuần đầu); *Collaboration* chỉ cho thiết kế API chung, thời hạn rõ rồi tách ra.
3. **Platform-as-product**: platform team có PM-like owner, roadmap dựa trên developer survey, SLAs (self-service onboarding <1 ngày, uptime 99.9%), internal NPS. Platform team không được nhận feature request của product trực tiếp mà chuyển qua intake process.
4. **Ownership & guardrails**: shared infrastructure có 1 điểm ownership duy nhất (tránh "20 teams dùng, không ai maintain"); contribution model cho product teams (PR vào platform, được review); automated quality gates/CI policy thay vì gatekeeping thủ công.
5. **Capacity**: platform ~15–20% tổng headcount (300 eng → ~5–6 người/product line + core platform 8–10); two-pizza mỗi squad trong platform.
6. **Anti-patterns cần tránh**: platform team trở thành bottleneck (fix: self-service, office hours thay vì ticket queue); product teams fork hạ tầng khi bị block (fix: escalation path với SLA); "platform team làm hộ" mọi thứ → giảm capability của product team (fix: enablement culture, documentation, pairing).
7. **Metrics**: % self-service requests (target >80%), time-to-first-deploy cho team mới, platform uptime, cost per team, product-team satisfaction với platform.

---

### D. 1 bài tổng hợp (Essay ~1000 từ)

**Đề: "Influence Without Authority: The Most Important Skill for Staff+ Engineers"**

Dàn ý để đạt điểm cao:

1. **Mở bài (~100–150 từ)**: Khẳng định thesis — Staff+ được trả tiền không phải vì code giỏi hơn Senior mà vì *scope of impact*; technical excellence là necessary nhưng không phải sufficient. Dẫn từ tình huống mở đầu bài (bug `@company/auth-core`, 12 team, $2M/năm, không quản lý ai).
2. **Why it matters (~200 từ)**: Coordination cost O(n²) — 10 team = 45 kênh giao tiếp; Conway's Law — không influence được cross-team thì kiến trúc sẽ phản ánh silo; local optimum vs global optimum. So sánh authority (positional, compliance, mất khi đổi role) vs influence (earned, commitment, theo mình mãi) qua bảng 6 dimensions của bài.
3. **How to build it (~250 từ)**: 4 pillars — social capital (banking metaphor: deposit trước, withdraw sau), technical credibility (track record để người ta tin khi bạn nói "bug này nghiêm trọng"), reciprocity, coalition building (early adopters → social proof). Các kỹ thuật cụ thể: stakeholder mapping (Power/Interest), RFC process, 1:1, RACI/DACI, framed bằng business problem. Nhấn mạnh: đây là *engineering practice* có framework/tool/metrics (StakeholderMap, InfluenceTracker), không phải "ngoại giao" hay "trí tuệ cảm xúc tự nhiên".
4. **Common pitfalls (~200 từ)**: 5 failure modes — authority trap (escalate quá sớm → cry wolf), consensus trap (seek agreement quá mức → decision paralysis; fix: consent-based + deadline), communication overload (meeting fatigue → bảo vệ maker schedule, async-first), free-rider (fix: RACI rõ + check-in sớm), silo mentality (fix: shared OKR + rotation). Thêm: influence ≠ manipulation — manipulation phục vụ agenda của mình trên chi phí người khác và phá trust vĩnh viễn.
5. **Real examples (~150 từ)**: Case study multi-region DB migration (Decision Council với RACI, POC song song, weighted scoring 86.5 vs 68 vs 79.5 — Principal không quyết định một mình); platform migration 50 team "enable rather than force" (80% migrate tự nguyện); API standardization qua guild + linting "làm dễ chứ không phải ép".
6. **Advice for Senior aspiring Staff (~100–150 từ)**: Bắt đầu với "why" (business value) trước "what"; build social capital *trước* khi cần (giúp team khác debug, review code lạ); học escalate đúng lúc ("đã thử X, Y, Z vẫn blocked"); đo lường collaboration như mọi kỹ năng khác; allocate ~20% thời gian cho long-term collaboration investment; make collaboration easy (tools, templates, office hours) chứ không chỉ kỳ vọng.

**Tiêu chí chấm essay**: có thesis rõ; trích tối thiểu 2 khung lý thuyết của bài (4 pillars, failure modes, Conway, O(n²)); có ≥1 ví dụ cụ thể với số liệu; nêu được pitfall + cách tránh; kết luận hành động được cho Senior. (≥80% = pass completion criteria.)

---

## PART 10 — Đáp án & Gợi ý chi tiết các Lab

### Lab 1: Stakeholder Mapping Exercise (Individual)

**Ước lượng thời gian:** 40–50 phút (đọc/viết code 25', brainstorm stakeholders + score 10', communication plan 10–15').

**Gợi ý giải:**

1. **Implement `addStakeholder`** — validate `influence` và `interest` trong 1–5, throw nếu sai (giống Part 3).
2. **Implement `classify`** — ngưỡng như bài mẫu:

```typescript
classify(s: Stakeholder): Quadrant {
  const highInfluence = s.influence >= 4;
  const highInterest = s.interest >= 4;
  if (highInfluence && highInterest) return "manage-closely";
  if (highInfluence && !highInterest) return "keep-satisfied";
  if (!highInfluence && highInterest) return "keep-informed";
  return "monitor";
}
```

3. **`generateEngagementStrategy` / `printReport`** — map mỗi stakeholder → tactics theo quadrant (như `tacticsForQuadrant` trong Part 3), frequency, message cá nhân hóa theo `concerns` và `preferredChannel`.
4. **15 stakeholders mẫu** cho initiative "Reduce API Response Time by 50%" (mỗi quadrant ≥2 người):
   - *Manage closely*: Lead Backend Checkout (inf=5,int=5 — API trực tiếp), Lead Payment (5,5 — revenue liên quan), Staff API owner (5,4), PM Checkout (4,5), Lead Mobile (4,5 — mobile hiển thị latency).
   - *Keep satisfied*: VP Engineering (5,3), Product Director (5,2), CFO (5,1 — nếu cần budget cho caching infra).
   - *Keep informed*: QA Lead (3,5), DevOps/Platform (4,4 — nếu infra support thì manage-closely), Analytics Lead (3,4), Customer Support Manager (2,5).
   - *Monitor*: Data warehouse team (2,2), Junior frontend (1,3), Marketing eng (2,1).
   - *Justification*: influence 5 = có quyền approve/block thay đổi API; interest 5 = metric team bị ảnh hưởng trực tiếp (latency là OKR của họ).
5. **Communication plan 30-60-90**: **30 ngày** — 1:1 với top-5 manage-closely (tuần 1–2), RFC problem statement + số liệu baseline latency (tuần 2), kickoff meeting (cuối tháng 1); **60 ngày** — RFC approved, pilot giảm latency ở 2 service đầu, bi-weekly update cho keep-satisfied, demo early wins; **90 ngày** — 5/8 team đã áp dụng pattern, monthly newsletter, re-assess interest của monitor quadrant, milestone report cho VP.

**Rubric chấm (tổng 100):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** — code chạy `npx tsx lab1_starter.ts` không lỗi | 40 | Validation ném lỗi đúng; classify đúng 4 quadrant cho các cặp score biên (5/5, 5/1, 1/5, 1/1); report in ≥15 stakeholders, đủ 4 quadrant, mỗi entry có tactics + frequency + message |
| **Functional** — communication plan 30-60-90 | 15 | Có đủ 3 mốc; mỗi mốc nêu nội dung, thời điểm, kênh, người nhận cụ thể |
| **Performance** (mục tiêu vận hành) | 20 | Phân loại đúng quadrant cho mọi stakeholder; top-5 (manage-closely + keep-satisfied) có strategy chi tiết gắn concern cụ thể; justification cho mỗi score 1–5 (không phải số ngẫu nhiên) |
| **Code quality** | 25 | TypeScript types đầy đủ, không `any` tràn lan; tách method đúng responsibility (classify / tactics / frequency / message); input validate; report format readable; stakeholder data phản ánh đủ 4 nhóm gián tiếp (QA, DevOps, support, leadership) |

---

### Lab 2: Cross-Team Initiative Simulation (Group, 3–5 người)

**Ước lượng thời gian:** 45–60 phút (setup + đọc role cards 10', simulate ≥2 vòng 25', debrief 15').

**Gợi ý giải:**

1. **Mỗi người 1 role card** — giữ nguyên constraints của role trong suốt (Backend 3 eng deadline Q4, Platform on-call, Product Q4 roadmap fixed...).
2. **Implement 3 hàm trong `lab2_starter.ts`:**

```typescript
function isAlignmentReached(plan: InitiativePlan): boolean {
  return plan.states.every(s => s.stance !== "resist");
}

function suggestTradeOff(state: NegotiationState, plan: InitiativePlan): string[] {
  // Gợi ý win-win dựa trên blockers/concerns của team đó, ví dụ:
  // Backend "resist" vì deadline Q4 → đề xuất: migrate 1 service pilot sau Q4,
  // Platform lo event bus giúp, đổi lại Backend review RFC event schema.
  return [/* 1–2 trade-off cụ thể gắn với state.blockers */];
}

function simulateRound(plan: InitiativePlan): InitiativePlan {
  // Mỗi round: với state còn "resist", áp dụng trade-off → chuyển "conditional";
  // với "conditional" đã đủ support từ team khác → chuyển "support".
  // In ra thay đổi stance.
}
```

3. **Giải 2 simulated conflicts:**
   - **Conflict 1 (Backend vs Product — cùng claim Q4)**: Không yêu cầu ai "hy sinh" im lặng. Đề xuất win-win: Q4 Product giữ nguyên scope feature (không block), migration Backend bắt đầu bằng *1 pilot service ngoài critical path* trong Q4 với hỗ trợ từ Platform; full migration sau Q4. Đổi lại: Product được commit migration plan có timeline + early win (giảm latency) dùng cho goal Q1. Đây là "increase perceived benefits, decrease costs" — giảm cost bằng cách không lấy bandwidth Q4, tăng benefit bằng data early win.
   - **Conflict 2 (Platform cần 1 engineer dedicated 3 tháng, team 3 người, 2 người on-call)**: Các phương án trade-off theo thứ tự: (a) giảm on-call load bằng cách mượn 0.5 FTE rotation từ Backend trong2 tháng (Backend nhận lại event bus support); (b) thuê/vendor ngắn hạn cho on-call; (c) thu hẹp scope event bus (managed service thay vì build custom) để giảm nỗ lực; (d) nếu không gì work → escalate kèm data về rủi ro (đã thử a–c). Không escalate mà chưa thử influence trước.
4. **Ghi lại stance đầu/cuối**: bảng `team | stance ban đầu | stance cuối | trade-off đã nhận | lý do`.
5. **Debrief 15'**: 1 tactic hiệu quả nhất (ví dụ: đổi hỗ trợ cụ thể thay vì kêu gọi chung chung), 1 lỗi cần tránh (ví dụ: seek consensus tuyệt đối — nên dùng consent "có phản đối gì không?" và đặt deadline quyết định).

**Rubric chấm (tổng 100):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** — simulation hoàn chỉnh | 40 | Mỗi thành viên đóng đúng 1 role card, giữ nguyên constraints; ≥2 vòng đàm phán được ghi với stance thay đổi (resist → conditional → support); kết thúc: tất cả 6 team ở support/conditional kèm lý do; `isAlignmentReached` trả đúng boolean theo trạng thái |
| **Functional** — trade-off cụ thể | 15 | Mỗi team resistant nhận ≥1 trade-off cụ thể gắn với blockers của role đó (không phải "chịu khó giúp nhé"); 2 simulated conflicts được giải quyết bằng đề xuất win-win nêu rõ cả2 bên nhận gì |
| **Performance** (chất lượng đàm phán) | 25 | Mỗi người thay mặt team *giữ vững red line* của role (không "dễ dãi" tự nhiên); có dữ liệu/số liệu dùng trong argument (timeline, headcount, risk); debrief nêu 1 tactic hiệu quả + 1 lỗi cần tránh |
| **Code quality** | 20 | 3 hàm starter implement đúng contract (không throw "Not implemented"); state machine stance nhất quán; output mô phỏng in ra thay đổi mỗi round readable; có bảng ghi kết quả cuối |

---

### Lab 3: Influence Without Authority Case Study (Individual, production-like)

**Ước lượng thời gian:** 60–90 phút (survey/analyze 15', implement library 25', viết RFC + engagement plan + metrics 30–40').

**Gợi ý giải:**

1. **Mock data 15 services**: lấy 3 service có sẵn, thêm 12 service với format hỗn hợp để tạo mâu thuẫn — ví dụ: `notification-service` dùng `{message}` + `console.log` + không retry; `shipping-service` dùng gRPC-style `{code, message}`; `search-service` dùng HTTP 404 cho business error; `auth-service` có circuit breaker nhưng `checkout-service` không; 1 service log plaintext (không JSON), 1 service dùng HTTP 500 cho lỗi validation (400 đúng)... Mục tiêu: tối thiểu **3 mâu thuẫn cụ thể** — (a) error format khác nhau (string vs object vs envelope), (b) logging format khác nhau (console.log vs structured JSON vs plaintext), (c) retry/circuit-breaker không đồng nhất; cộng thêm: status code sai lệch (business error → 500), thiếu `traceId`/`timestamp` nên không correlate được lỗi cross-service.
2. **Implement `ErrorHandler`:**

```typescript
class ErrorHandler {
  handle(error: unknown): StandardError {
    // Chuẩn hóa unknown → StandardError:
    // - Error đã có code/status → map
    // - Lỗi lạ → statusCode 500, code "INTERNAL_ERROR"
    // - Luôn điền timestamp = new Date().toISOString(), traceId = tự sinh (crypto.randomUUID)
  }

  async withRetry<T>(fn: () => Promise<T>, maxRetries: number): Promise<T> {
    // Thử lại maxRetries lần với exponential backoff (e.g., 100ms * 2^attempt);
    // ném lại lỗi cuối cùng nếu hết retry; chỉ retry lỗi transient (5xx/network).
  }

  async withCircuitBreaker<T>(fn: () => Promise<T>, threshold: number): Promise<T> {
    // Đếm >= threshold lỗi liên tiếp → open (ném CircuitOpenError ngay, không gọi fn);
    // sau cooldown → half-open (cho 1 request thử) → success → close, fail → open lại.
  }
}
```

3. **RFC document — 4 phần bắt buộc:**
   - *Problem statement có số liệu*: "15 services có 3 format lỗi khác nhau; engineer mất ~30 phút điều tra mỗi incident vì không có traceId chung; 40% business error bị log như 500 → alert sai lệch."
   - *Proposal*: library npm `@company/error-handler` với `StandardError` {code, message, statusCode, details?, timestamp, traceId}, kèm adapter per-service, migration codemod.
   - *Migration plan phased*: Phase 1 (2 tuần) — 2 pilot services + đo baseline; Phase 2 (4 tuần) — 5 services; Phase 3 — còn lại; backward compatibility: adapter giữ format cũ ở edge gateway trong 1 release cycle; kill switch per service.
   - *Risks & mitigations*: breaking change client → adapter + versioned API; adoption chậm → office hours + early adopter recognition; performance overhead của retry → giới hạn backoff, chỉ retry transient.
4. **Stakeholder engagement plan (≥5 nhóm)**: *Manage closely*: lead 2 pilot service + DevOps (alert pipeline); *Keep satisfied*: VP Eng, Product (alert noise giảm); *Keep informed*: 13 team còn lại, QA, Support; *Monitor*: CFO; tactic riêng theo quadrant + channel (rfc cho security-minded, meeting cho support...).
5. **Success metrics (đo bằng số + cách thu thập)**: % services migrated (đếm qua package.json dependency scan / CI check); % lỗi có traceId (query Elasticsearch/Loki sample1 tuần trước–sau); thời gian debug trung bình mỗi incident (từ ticket timestamps, target giảm ≥30%); alert precision (số alert false-positive do business error / tổng, target giảm 40%); adoption survey từng team.

**Rubric chấm (tổng 100):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** — mock data + phân tích | 15 | Đủ 15 services; nêu được ≥3 mâu thuẫn cụ thể (format/logging/retry/status code) trích từ data |
| **Functional** — library TypeScript chạy được | 35 | Interface `StandardError` đúng spec; test cho `handle` (error thường, error lạ, điền timestamp/traceId), `withRetry` (thử lại đúng số lần, backoff, ném lỗi cuối), `withCircuitBreaker` (open sau threshold, chặn call khi open, half-open recovery) đều pass |
| **Functional** — RFC 4 phần + engagement + metrics | 25 | RFC đủ problem (có số liệu) / proposal / phased migration / risk mitigation; engagement plan ≥5 nhóm có tactic riêng; metrics là số cụ thể kèm phương pháp thu thập |
| **Performance** (chất lượng kỹ thuật + chính trị) | 10 | Phân tích nhất quán với data; migration plan có backward compat + kill switch (không big-bang); metrics baseline vs target rõ ràng |
| **Code quality** | 15 | Types sạch, không `any` thừa; retry chỉ retry lỗi transient; circuit breaker có đủ 3 states; code có thể publish thành npm package được (tách module, export API rõ); tên biến/đọc được |

---

## Đáp án nhanh — Câu tự kiểm trong bài

### "Câu hỏi dẫn dắt" (PART 2 — Problem First)

1. **Tại sao technical skill không đủ?** — Vì vấn đề là *coordination*, không phải kỹ thuật: root cause + fix đã có, nhưng 12 team không có incentive/bandwidth để hành động. Technical excellence không tạo ra adoption — đó là local optimum, global suboptimum; bug vẫn tồn tại, công ty vẫn mất $2M/năm.
2. **Influence khác authority thế nào (first principles)?** — Authority là *positional* (org chart cho, compliance, mất khi đổi role, scope trong team); influence là *earned* (social capital + credibility, commitment, theo bạn mãi, scope cross-team). Tốc độ authority nhanh hơn nhưng mỏng hơn; influence chậm xây nhưng bền và tạo cam kết tự nguyện.
3. **Stakeholder thực sự là ai?** — Không chỉ 12 team lead: còn QA (test coverage), DevOps/Platform (deploy/rollback), customer support (ticket volume, customer comms), Security (review), CFO/VP (ROI $2M), Product Director (roadmap delay), và cả customer bị ảnh hưởng bởi 0.3% 401.
4. **Đo lường success của collaboration?** — Thời gian từ discovery → fix deploy; % teams adopt (trong 12); % lỗi 401 giảm về 0 (customer impact); stakeholder buy-in %; blockers resolved; $ saved verify được; thời gian mỗi team cần để migrate (friction proxy).

### Flashcards (PART 13) — đáp án nhanh

- **Q1**: Ảnh hưởng không cần quyền lực — thay đổi kết quả không qua kiểm soát trực tiếp, xây từ social capital, technical credibility, coalition.
- **Q2**: RACI = Responsible / Accountable (mỗi task đúng 1) / Consulted / Informed.
- **Q3**: HH→Manage Closely; HC→Keep Satisfied; CH→Keep Informed; CC→Monitor.
- **Q4**: Conway's Law — kiến trúc phản ánh cấu trúc giao tiếp tổ chức.
- **Q5**: Stream-aligned, Platform, Enabling, Complicated-subsystem.
- **Q6**: Mạng quan hệ + trust + reciprocity; banking metaphor — deposit trước, withdraw sau.
- **Q7**: DACI = Driver / Approver / Contributors / Informed — nhanh hơn RACI cho quyết định gấp.
- **Q8**: ~150 quan hệ ý nghĩa; team <150, org lớn cần tribes/chapters.
- **Q9**: Reverse Conway = tái cấu trúc org khớp kiến trúc mong muốn (muốn microservices → team theo domain).
- **Q10**: Kênh giao tiếp = n(n−1)/2 → O(n²); 10 đội = 45 kênh, 50 đội = 1.225 kênh.

### Checklist tự đánh giá (PART 14)

Đáp án nhanh dạng yes/no — nếu trả lời "không" cho mục nào, quay lại phần tương ứng:

1. Identify stakeholders → xem Lab 1 + Power/Interest (Part 6).
2. Classify + engagement strategy → C4 + Lab 1.
3. RACI vs DACI khi nào dùng → C2 + bảng Part 9 (RACI: stable org/work thường xuyên; DACI: quyết định time-sensitive cần speed).
4. Apply Conway's Law → C3.
5. Build influence network → 4 pillars (Part 4) + Diagram 3 (tập trung red nodes = high degree, teal = bridge).
6. Navigate conflict without escalation → failure mode "authority trap" (Part 8): coalition trước, data-driven, escalate cuối cùng.
7. Tạo collaboration framework theo org size → Thiết kế 1 (Part 12C) + Part 9 decision framework (<50 informal, 50–200 lightweight, >200 formal).
8. Measure collaboration → InfluenceTracker + metrics ở success criteria các case (Part 7).
9. Mentor collaboration → Part 11: Staff mentor người khác, Principal xây văn hóa.
10. Balance autonomy vs alignment → Part 9: aligned on "what", autonomous on "how".

---

**Tổng thời gian ước tính làm bài:** Lab 1 (40–50') + Lab 2 (45–60', nhóm) + Lab 3 (60–90') ≈ 2,5–3,5 giờ; cộng PART 12 (~30–45') → hoàn thành lesson trong 1 buổi làm việc sâu (khoản 3–4 giờ), khớp band 90–120 phút đọc + lab + assessment nếu đã quen content.
