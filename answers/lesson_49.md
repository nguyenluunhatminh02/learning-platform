# Answer Key — Lesson 49: Quản Lý Technical Debt & Refactoring

> Nguồn: `lessons/stage-07/lesson_49.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — Ô nào mô tả team biết đang vay nhưng mặc kệ chất lượng?**

**Đáp án: d) Reckless-Deliberate.**

Giải thích: trục *deliberate* = team **biết** mình đang vay; trục *reckless* = **không cân nhắc** (mặc kệ chất lượng, "quality không quan trọng bằng tốc độ"). Vì vậy "biết rõ + bất cẩn" = Reckless-Deliberate. Phân biệt với:
- Prudent-Deliberate (a): biết đang vay **và** có kế hoạch trả (backlog "ship thiếu validation cho MVP").
- Prudent-Accidental (b): không ngờ nhưng giờ đã biết cách tốt hơn, sẽ cải tiến dần.
- Reckless-Accidental (c): hoàn toàn không biết mình đang nợ (thiếu năng lực, không ai review).

Điểm mấu chốt của bài: cả 4 ô đều là debt, nhưng ô Reckless-Deliberate là **quyết định văn hoá** (không phải kỹ thuật) — không trả bằng backlog ticket mà bằng policy/guardrail; Reckless-Accidental là **khoảng trống năng lực** → đào tạo.

**Câu 2 — Characterization test khác unit test như thế nào?**

**Đáp án: b) Characterization test ghi lại hành vi HIỆN TẠI, unit test ghi lại hành vi MONG MUỐN.**

Giải thích: golden master (Mike Feathers, *Working Effectively with Legacy Code*) tồn tại để **ghim hành vi hiện tại** của code chưa có test — kể cả khi hành vi đó "sai" — để refactor không vô tình đổi nó. Unit test (theo nghĩa đích) assert **spec/đúng đắn** — cái gì *nên* xảy ra. Tách riêng: ghim hành vi (characterization) ≠ sửa hành vi (là việc khác, cần test mới đổi kỳ vọng).

Loại trừ các đáp án khác:
- (a) đảo ngược định nghĩa.
- (c) sai: characterization test chạy trong mọi build như bình thường.
- (d) sai: cả hai đều cần assert (characterization assert output JSON hiện tại, ví dụ golden string trong bài).

**Câu 3 — ROI formula trong debt register?**

**Đáp án: b) ROI = (interestHoursPerSprint × blastRadius) / principalHours.**

Giải thích: interest cao (trả lãi nhiều mỗi sprint) × blast radius lớn (ảnh hưởng nhiều team/service) ÷ principal nhỏ (dọn rẻ) → ROI cao → **trả trước**. Với entry mẫu TD-001: `(20 × 3) / 80 = 0.75`. Sai với:
- (a) đảo mẫu số/tử số → nợ lớn lại "ưu tiên" cao.
- (c) thiếu blastRadius → không phân biệt nợ 1 module với nợ 5 team.
- (d) nhân principal → nợ tốn nhiều giờ lại được ưu tiên (ngược ý nghĩa).

**Câu 4 — Strangler Fig thích hợp khi nào?**

**Đáp án: b) Legacy system quá lớn, cần incremental migration.**

Giải thích: Strangler Fig = façade bọc module cũ, dần "nuốt" đường gọi sang module mới theo slice, decommission sau N release. Dùng khi monolith/legacy **quá lớn để big-bang** (ví dụ Part 7.2: monolith 500k dòng, deploy 4 giờ → migrate từng slice, parallel run 3 tháng). Phù hợp với (a) ngược lại: big-bang chấp nhận risk cao = Very High theo Bảng 1 Part 9; (c) code nhỏ thì refactor trực tiếp không cần pattern này; (d) team nhỏ resources ít thường **không đủ capacity** cho parallel maintenance — không phải lý do chọn Strangler Fig.

**Câu 5 — Debt score cao nhưng lead time không giảm → nguyên nhân?**

**Đáp án: d) Tất cả các nguyên nhân trên.**

Giải thích — đây chính là failure modes của bài:
- (a) **Gaming metric** (Failure 3): team xóa TODO, chỉ refactor code dễ → score giảm giả.
- (b) **Refactor chưa đụng code hay thay đổi** (Diagram 3 Part 6): chạy script trước/sau cùng window git mà score/lead time không đổi → refactor chưa chạm hot-spot.
- (c) **Metric sai** (Part 8.7 / pipeline "mỗi ô đều có thể hỏng"): proxy sai weight, churn=0 vì không phải git repo, đếm nhánh sai…

Bài học: score là **tìm chỗ nhìn**, không phải KPI — phải đo **outcome** (lead time, incident rate), không chỉ output (score).

### Phần B — 3 câu phân tích tình huống

**Câu 6 — Fintech 1000 engineers, Java 8 monolith 500k dòng, CTO đề xuất migrate microservices + K8s; Team Lead phản đối (12 tháng, risk cao, không có business value). Bạn là Principal, đánh giá thế nào?**

Framework đánh giá (Principal-level, dùng kinh tế không dùng thẩm mỹ):

1. **Không chọn phía ngay — yêu cầu số liệu**: lead time hiện tại, change-failure rate, deploy time, % feature phải sửa >10 file, incident rate (DORA). "Microservices là tương lai" (Lesson 48: adopt phải có evaluation framework) không phải luận điểm.
2. **Phân loại nợ**: debt tích luỹ 8 năm (shared DB, tight coupling, 0 integration test) là Prudent/Accidental-đa phần — nhưng việc migrate **big-bang không có capability DevOps** sẽ tạo Reckless-Deliberate **mới** (xem Part 7.3 — "CTO đọc blog" = nợ kiến trúc đắt hơn code debt).
3. **So sánh 2 phương án bằng ROI/TCO**:
   - Big-bang (theo đề xuất): 100% capacity 6–12 tháng, không ship feature, rủi ro Failure 2 (migration 30% bị cancel → wasted).
   - Incremental (Strangler Fig): 70% feature / 30% migration; tách 3 service ít risk nhất trước; parallel run 3 tháng; sau 12 tháng 80% logic chuyển.
4. **Điều kiện tiên quyết**: có characterization/contract test chưa? CI/CD chạy được không? Đội DevOps có capability K8s không? Nếu thiếu → trả **capability debt** (training) trước, không migrate.
5. **Quyết định đề xuất**: chấp nhận hướng "đi tới microservices/hoặc consolidate" **chỉ với lộ trình incremental có rollback mỗi slice**, capacity phân bổ cứng, và mỗi slice phải chứng minh metric cải thiện (lead time, deploy time). Nếu không chứng minh được business value sau 2 slice đầu → dừng, tái đánh giá.

*Điểm đạt:* nêu được "không big-bang", có metric/kỷ luật đo, cân nhắc capability và business value, dùng kinh tế tranh luận với CTO.

**Câu 7 — Team muốn refactor PaymentService 600 → 12 dòng nhưng không có thời gian viết characterization test. Bạn là Staff, quyết định thế nào?**

**Quyết định: KHÔNG cho refactor không có test net — nhưng không dừng lại ở "viết test đi".**

1. **Nói rõ cái giá** (Failure 1): refactor 600 dòng không test = roulette; nguy cơ đổi hành vi discount/fraud âm thầm, incident production đắt hơn 1 tuần test.
2. **Đề xuất phương án có schedule cụ thể**: 1 sprint (2 tuần) làm **characterization test 8 golden cases trước** (Part 3 Code B), rồi Extract Method từng bước, test xanh mỗi bước. Đây không phải "thêm việc" mà là **điều kiện an toàn** của chính estimate 6 tuần/3 tuần đó.
3. **Dùng ngôn ngữ kinh tế với PM**: debt này interest ~3 ngày/sprint sửa bug + ước tính +3 tuần cho provider thứ 3; principal = 2 tuần test+refactor → ROI trả ngay. Xin capacity 10–20% theo policy (Part 8.5) — nếu PM không chịu, ghi **debt entry có owner + interest** vào register và escalate theo guardrail "mọi refactor phải có characterization test" (Part 11).
4. **Nếu deadline cứng không nhả**: tối thiểu viết golden master cho các nhánh rủi ro cao nhất (fraud, discount) rồi mới refactor — không bao giờ refactor lớn trắng tay.
5. **Không biến debt score thành KPI** để ép team (Failure 3).

*Điểm đạt:* từ chối refactor không test, có lộ trình test-trước-refactor, giao tiếp bằng kinh tế, biết dùng policy/register thay vì quyết định cảm tính.

**Câu 8 — PostgreSQL cho mọi service; data team đề xuất MongoDB cho product catalog (5M products) để cải thiện performance; migration 4 tháng. Đánh giá?**

1. **Bắt đầu bằng bottleneck đã đo chưa?** Có profile không? Query nào chậm (p95/p99), indexing có đúng chưa, cache (Redis) đã thử chưa? "MongoDB nhanh hơn" thường sai ngữ cảnh — nếu bottleneck là N+1 query hay thiếu index thì đổi DB = trả 4 tháng principal để không giải quyết interest.
2. **Đúng mô hình dữ liệu?** Catalog 5M products: document model hợp nếu product schema linhộng, ít join phức tạp; nếu cần transaction đa-bảng/consistency với orders thì PostgreSQL +ropriate index/full-text có thể đủ. Đây là trade-off Part 9: chọn tool theo bài toán không theo hype.
3. **Phân tích debt/ROI**: principal = 4 tháng migration; interest hiện tại = ? (giờ bị chậm mỗi sprint). Nếu không quantify được interest, chưa đủ dữ kiện quyết định.
4. **Lộ trình an toàn (không dual-write trần — Failure 4)**: **Parallel run (shadow)** — path mới ghi log/compare không trả kết quả; reconciliation job so sánh 5M rows mỗi giờ; alert khi lệch > 0.1%; compare-then-cut rồi mới redirect reads. Hoặc Branch by Abstraction với flag.
5. **Điều kiện đi tiếp**: có integration/contract test cho data layer, có rollback plan mỗi slice, capacity 70/30, và chỉ approve nếu PoC chứng minh p99 cải thiện đáng kể trên subset thực tế.

*Điểm đạt:* nghi vấn bottleneck bằng số liệu, cân nhắc mô hình dữ liệu, dùng parallel run + reconciliation thay vì dual-write, có điều kiện/gate để approve.

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế debt register platform cho công ty 5000 engineers (submit, auto-prioritize ROI, dashboard leadership, Jira integration, audit trail).**

- **Data model** (theo `DebtEntry` Part 5): `id, title, quadrant(D-P/D-R/A-P/A-R), principalHours, interestHoursPerSprint, blastRadius(1–5), owner, status(PLANNED/IN_PROGRESS/PAID/ACCEPTED_RISK), detectedBy(metrics|incident|rfc|review), linkedItems[], createdAt/updatedAt`. **Entry không có owner và không có interest ước tính = không tồn tại** trong prioritise — enforce bằng validation bắt buộc khi submit.
- **API/services**: submit (validate blastRadius ∈ [1,5], principal > 0, owner != null), `updateStatus`, `prioritize()` = sort `ROI = (interest × blastRadius) / principal` giảm dần (chỉ tính status chưa PAID), `report()` Markdown/JSON, `quarterlyReview()` tìm entry PAID nhưng metric không giảm.
- **Auto-prioritize pipeline**: metric từ CI/git (Code A: churn, complexity, coverageGap, reviewLatency) → detection theo threshold → tạo/sửa entry → recompute ROI nightly. Nhắc lại: metric **tìm chỗ nhìn**, không chấm điểm người (Failure 3).
- **Dashboard leadership**: KPI theo quý — tổng interest hours/sprint đang trả (tổng "lãi" tổ chức), % PAID, trend lead time & CFR (outcome, không chỉ score), top-10 ROI, aging theo status. Ngôn ngữ kinh tế cho stakeholder (Objective 5).
- **Jira integration**: webhook 2 chiều — tạo ticket khi entry IN_PROGRESS, sync status khi ticket done, linkedItems chứa issue key/PR; two-way reconcile để không lệch.
- **Audit trail**: append-only event log cho mọi thay đổi (who/what/when/before/after); quyết định ACCEPTED_RISK phải có approver (Staff/Principal); đối soát quarterly (entry PAID thật chưa? entry từ RFC Lesson 48 đã vào chưa?).
- **Scale/governance**: guideline tập trung, quyết định để team (Part 11 trade-off); guardrails: mọi PR refactor phải có characterization test, mọi entry phải có owner; SLO: ROI compute < 1 phút, dashboard < 5s.
- **Anti-gaming**: cấm dùng score làm KPI cá nhân; dashboard hiển thị outcome (lead time, incident) cạnh output (score); review sample entry PAID mỗi quý.

**Câu 10 — Chiến lược trả nợ cho công ty 50 microservices (prioritize, metrics, rollout, rollback, training).**

- **Prioritize**: dùng ROI = (interest/sprint × blastRadius) / principal. Ưu tiên: (1) debt lãi cao × blast radius lớn (change coupling cao giữa services, distributed transaction lệch — Part 7.3); (2) quick win principal nhỏ để morale; (3) architecture debt cần Event Storming/gộp services xử lý theo domain, không tách thêm. Không trả: code sắp bị xóa, spike exploratory (accept risk, ghi nhận).
- **Metrics đo thành công**: outcome trước — lead time (commit→prod), change-failure rate, incident rate, MTTR, debug time; output sau — debt score/coverage/complexity giảm; guardrail — % PR có test, review latency. Đánh giá trước/sau mỗi slice; nếu score giảm mà outcome không giảm → nghi gaming/ refactor chưa đụng hot-spot.
- **Rollout plan (12 tháng, 70/30 capacity)**: M0 baseline metrics + register; M1–3 tách 3 service ít risk nhất (notification, reporting, audit log) qua façade/strangler; M4–6 parallel run 3 tháng, so sánh ledger; M7–12 chuyển 80% logic, decommission service cũ sau N release. Milestone gate: mỗi slice phải xanh test + metric không xấu đi mới sang slice sau.
- **Rollback plan**: mỗi slice có flag (Branch by Abstraction) — rollback = đổi flag, không cần revert data; parallel run chưa cut = rollback bằng cách ngừng redirect; dual-write **tuyệt đối cấm** nếu không có reconciliation (Failure 4); có runbook restore + so sánh sau rollback.
- **Training plan (200 engineers)**: cohort training trên **codebase thật đã dọn** (giáo cụ mentorship — Lesson 50): workshop characterization test + Extract Method; pairing với nhóm đã làm slice đầu; checklist guardrail trong PR template; office hours của Staff; certification nội bộ qua lab Lab 2; disseminate qua tech-talk hàng tháng — mỗi team cử 1 "debt champion".

### Phần D — 1 bài tổng hợp

**Câu 11 — E-commerce 10M MAU, 1000 engineers; 4 debts. Trả lời a–e.**

**a) Phân loại theo Fowler's Quadrant:**

| Debt | Quadrant | Lý do / cách xử lý |
|---|---|---|
| PaymentService god-class 4000 dòng, 0 test | **Reckless-Deliberate** (chính) + Reckless-Accidental (phụ) | Team biết xấu nhưng vẫn nhét logic để ship; junior viết không review → backlog + characterization test |
| Legacy monolith 500k dòng, deploy 4 giờ | **Prudent-Accidental** (đa phần) + tích luỹ | Làm hết sức lúc đó, giờ biết cách tốt hơn → Strangler Fig incremental |
| Microservices 50 services, distributed transaction lệch | **Reckless-Deliberate** (arch debt) | Adopt sớm không evaluation framework → consolidation, không tách thêm |
| Documentation debt: 0 API doc, onboarding 3 tháng | **Prudent-Accidental** (có thể) / capability gap | Quy trình chưa đặt doc vào Definition of Done → process fix + training |

**b) Debt register + ROI (số minh hoạ — học viên tự ước lượng; công thức bắt buộc):**

| ID | Debt | Principal (h) | Interest (h/sprint) | Blast | ROI = i×b/p |
|---|---|---|---|---|---|
| TD-01 | PaymentService god-class | 80 (2 tuần) | 40 (bug 3 ngày/sprint) | 4 | **2.00** |
| TD-02 | Legacy monolith | 2000 (12 tháng) | 60 (mỗi feature +3 tuần) | 5 | **0.15** |
| TD-03 | Microservices debt | 1600 | 50 | 5 | **0.16** |
| TD-04 | Documentation debt | 60 | 15 | 3 | **0.75** |

**c) Prioritize — top 2 trả trước:**
1. **TD-01 PaymentService** (ROI 2.00 cao nhất): principal nhỏ, interest lớn, blast 4 — trả bằng 1 sprint characterization test + Extract Method.
2. **TD-04 Documentation** (ROI 0.75): principal rất nhỏ (60h), onboarding 3 tháng là interest đo được hàng tháng — quick win, morale + giảm bus factor.

TD-02/TD-03 là **strategic bet** dài hạn (principal khổng lồ) — bắt đầu bằng slice đầu trong capacity 10–20% còn lại, không big-bang (Failure 2).

**d) Repayment strategy cho TD-01 (top 1):**
1. Sprint 1: viết 8 characterization/golden cases (validate, pricing, fraud 2 nhánh, coupon, qty, subtotal lớn, empty items) — test hiện tại đỏ vì `failIfNoTests=true`.
2. Extract Method từng bước: `validate`, `subtotalOf`, `applyPricing`, `checkFraud`, `persistAndNotify` — chạy 8/8 sau **mỗi** bước; đỏ → revert.
3. Replace Magic Number + Introduce Parameter Object (`PricingContext`).
4. Sau cùng: Strategy cho fraud (`FraudRule[]` + ChargebackRule, GeoMismatchRule) — chạm DI nên thêm integration test.
5. Chèn provider thứ 3 qua Branch by Abstraction/Strategy thay vì nhét vào god-class.
6. Verify: metric trước/sau (churn, complexity, lead time 9→2 ngày, score giảm) → đóng entry trong register; `git diff` output JSON before/after rỗng.

**e) Rủi ro & mitigation:**

| Rủi ro | Mitigation |
|---|---|
| Refactor đổi hành vi âm thầm | Characterization test trước; test xanh mỗi bước; diff output JSON = rỗng |
| PM không cấp capacity (Failure 5) | Debt register + ngôn ngữ kinh tế (interest h/sprint, ROI); policy 10–20% cứng |
| Gaming metric (Failure 3) | Score không làm KPI; đo outcome (lead time, CFR); quarterly review entry PAID |
| Big-bang migration (Failure 2) | Strangler Fig từng slice; 70/30 capacity; rollback flag mỗi slice |
| Dual-write lệch ledger (Failure 4) | Parallel run + reconciliation job + alert 0.1%; compare-then-cut |
| Team không có test net (Failure 1) | Guardrail: mọi refactor phải có characterization test (Part 11) |

---

## 2. Đáp án chi tiết PART 10 — Hands-on Labs

### Lab 1 — Build Debt Metrics Tool với Config (TypeScript/Node, ~50')

**Mục tiêu:** bỏ hardcode trong `scoreModule()`, thêm `reviewLatency`, validation weights.

**Đáp án các tasks:**

**Task 1–2 — `debt-config.json` + đọc config trong `scoreModule`:**

```typescript
// debt-config.json (đúng starter trong bài)
{ "weights": { "churn": 0.3, "complexity": 0.4, "todo": 0.2, "coverageGap": 0.1 },
  "thresholds": { "churn": 200, "complexity": 400, "todo": 30 },
  "levels": { "HIGH": 60, "MEDIUM": 35 } }

// debt-metrics.ts
import { readFileSync } from "node:fs";

interface DebtConfig {
  weights: Record<string, number>;
  thresholds: Record<string, number>;
  levels: { HIGH: number; MEDIUM: number };
}

function loadConfig(path = "debt-config.json"): DebtConfig {
  const cfg: DebtConfig = JSON.parse(readFileSync(path, "utf8"));
  const sum = Object.values(cfg.weights).reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 1.0) > 1e-9)
    throw new Error(`weights must sum to 1.0, got ${sum}`);
  // bonus: kiểm tra key bắt buộc tồn tại
  for (const k of ["churn", "complexity", "todo", "coverageGap"])
    if (!(k in cfg.weights)) throw new Error(`missing weight: ${k}`);
  return cfg;
}

export function scoreModule(m: Omit<ModuleMetric, "score" | "level">, cfg: DebtConfig): ModuleMetric {
  const churnN = Math.min(1, m.churn / cfg.thresholds.churn);
  const cplxN  = Math.min(1, m.complexity / cfg.thresholds.complexity);
  const todoN  = Math.min(1, m.todo / cfg.thresholds.todo);
  const gapN   = m.coverageGap;
  const score = Math.round(
    (churnN * cfg.weights.churn + cplxN * cfg.weights.complexity +
     todoN * cfg.weights.todo + gapN * cfg.weights.coverageGap) * 100
  );
  const level = score >= cfg.levels.HIGH ? "HIGH"
              : score >= cfg.levels.MEDIUM ? "MEDIUM" : "LOW";
  return { ...m, score, level };
}
```

Validation bắt lỗi: `weights: {churn: 0.5, complexity: 0.5}` (thiếu todo/coverageGap → missing key) hoặc sum = 0.9 → **throw** ngay khi load, script exit != 0.

**Task 3 — metric `reviewLatency`:**

```typescript
// review latency: trung bình (merge_ts - first_commit_or_pr_open) theo file/module
// Cách 1 (đơn giản, không cần GitHub API): từ git log
function gitReviewLatency(days: number): number /* days */ {
  try {
    const out = execSync(
      `git log --since=${days}.days --format=%at --merges -n 50`,
      { encoding: "utf8" }
    ).trim().split("\n").filter(Boolean).map(Number);
    if (out.length < 2) return 0;
    // so sánh commit time của merge vs parent branch point — approximation:
    // hoặc dùng GitHub/GitLab API: PR openedAt → mergedAt, lấy mean
    return 0; // thay bằng mean(mergedAt - openedAt) / 86400 qua API
  } catch { return 0; }
}

// Cách 2 (chính xác hơn, khuyến nghị): GitHub API
// GET /repos/{owner}/{repo}/pulls?state=closed&per_page=100
// latency_i = (merged_at - created_at) hours; reviewLatency = mean
```

Expected: ví dụ `reviewLatency = 2.5` (ngày) — thêm cột vào bảng Markdown và field vào JSON.

**Task 5 — Output:** giữ nguyên bảng Markdown + JSON như Code A, thêm cột `reviewLatency`.

**Cách kiểm tra:** chạy với config weights khác (vd. churn 0.5/…, sum=1.0) → score đổi theo weight; sửa weights sum=0.9 → báo lỗi; chạy trên repo có PR merge → reviewLatency > 0.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | Script chạy với ≥2 config khác nhau không sửa code; weights sum≠1.0 bị bắt (throw/exit≠0); reviewLatency tính được (kèm giá trị mẫu đúng); Markdown + JSON output đầy đủ | Vẫn hardcode weight/threshold trong `scoreModule`; không có validation; reviewLatency = 0 hoặc không có |
| **Performance** | Load config 1 lần; `analyse()` vẫn O(files); reviewLatency cache/không gọi API trong loop từng file; không I/O đồng bộ lặp theo từng module | Gọi git/API cho mỗi file riêng lẻ; đọc config lại trong loop |
| **Code quality** | Config tách file riêng; types (`DebtConfig`) đầy đủ; validation có thông báo lỗi rõ; không duplicate magic number; `scoreModule` pure (nhận cfg làm tham số) | Config vẫn mixed trong code; throw chung chung "invalid config"; side-effect trong `scoreModule` |

**Extension (bonus):** HTML chart điểm score theo từng lần chạy (lưu history JSON); export PDF qua `puppeteer`/`wkhtmltopdf`.

---

### Lab 2 — Characterization Test + Extract Method (Java 17, ~55')

**Mục tiêu:** tách `PricingService`, Strategy cho fraud, 8/8 golden xanh, complexity ~28 → ~3.

**Đáp án các tasks:**

**Task 1 — `PricingService` (đúng starter + hằng số thay magic number):**

```java
public class PricingService {
    static final double VIP_DISCOUNT = 0.10;
    static final double BULK_DISCOUNT = 0.05;
    static final double COUPON_DISCOUNT = 0.20;
    static final double TAX_RATE = 0.08;

    public PricingContext price(Order order, long subtotal) {
        double discountRate = calculateDiscount(order, subtotal);
        long discounted = Math.round(subtotal * (1 - discountRate));
        long tax = Math.round(discounted * TAX_RATE);
        long total = discounted + tax;
        return new PricingContext(subtotal, discountRate, discounted, tax, total);
    }

    private double calculateDiscount(Order order, long subtotal) {
        if (order.customerTier().equals("VIP")) return VIP_DISCOUNT;
        if (subtotal > 1_000_000) return BULK_DISCOUNT;
        if (order.coupon() != null && order.coupon().equals("SAVE20")) return COUPON_DISCOUNT;
        return 0;
    }
}

record PricingContext(long subtotal, double discountRate,
                      long discounted, long tax, long total) {}
```

**Task 2 — `FraudRule` + 2 implementation:**

```java
public interface FraudRule {
    Optional<String> flag(Order order, long total);
}

public class ChargebackRule implements FraudRule {
    private final OrderRepository repo;
    public ChargebackRule(OrderRepository repo) { this.repo = repo; }
    @Override public Optional<String> flag(Order o, long total) {
        if (total > OrderProcessor.FRAUD_AMOUNT_CENTS
                && repo.chargebacks(o.customerId()) >= 3)
            return Optional.of("chargeback_history");
        return Optional.empty();
    }
}

public class GeoMismatchRule implements FraudRule {
    @Override public Optional<String> flag(Order o, long total) {
        if (total > OrderProcessor.FRAUD_AMOUNT_CENTS
                && o.ipCountry() != null
                && !o.ipCountry().equals(o.shipCountry()))
            return Optional.of("ip_geo_mismatch");
        return Optional.empty();
    }
}
```

Lưu ý: cả 2 rule giữ điều kiện `total > 500_000` — golden case `fraudBlock_ipGeoMismatch` dùng total 600_000 → vẫn hit. **Thứ tự quét rules phải ổn định** (mảng inject theo thứ tự) nếu cùng lúc 2 rule flag — golden chỉ assert message chứa 1 lý do; nên short-circuit rule đầu tiên match.

**Task 3 — `OrderProcessor` sau refactor:**

```java
public class OrderProcessor {
    private static final double TAX_RATE = PricingService.TAX_RATE;
    private final OrderRepository repo;
    private final Notifier notifier;
    private final MetricsSink metrics;
    private final PricingService pricing;
    private final FraudRule[] fraudRules;   // inject: ChargebackRule, GeoMismatchRule

    public OrderProcessor(OrderRepository repo, Notifier notifier, MetricsSink metrics,
                          PricingService pricing, FraudRule... fraudRules) {
        this.repo = repo; this.notifier = notifier; this.metrics = metrics;
        this.pricing = pricing; this.fraudRules = fraudRules;
    }

    public Receipt process(Order order) {
        validate(order);
        long subtotal = subtotalOf(order);
        PricingContext p = pricing.price(order, subtotal);
        checkFraudRules(order, p.total());
        String id = persistAndNotify(order, p.total());
        return new Receipt(id, p.total(), TAX_RATE, p.discountRate());
    }
    // validate(), subtotalOf(), checkFraudRules(), persistAndNotify() là private
}
```

`checkFraudRules`:

```java
private void checkFraudRules(Order order, long total) {
    for (FraudRule rule : fraudRules) {
        Optional<String> hit = rule.flag(order, total);
        if (hit.isPresent()) {
            metrics.increment("fraud.blocked");
            throw new FraudBlockedException(hit.get());
        }
    }
}
```

**Task 4 — Chạy 8 golden cases sau mỗi bước:** `mvn test` → sau MỖI Extract/đổi cấu trúc phải:
```
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0
[INFO] BUILD SUCCESS
```
Nếu đỏ → **revert bước vừa rồi** (Diagram 3 Part 6).

**Task 5 — Đo cyclomatic complexity trước/sau:**

```bash
# trước: ~28 (mọi if/else-if/for/catch trong process())
# sau:   ~3  (chỉ nhánh trong các method con — process() itself ~1-2)
mvn pmd:pmd   # hoặc lizard process.java
# hoặc IntelliJ: Analyze → Calculate Code Complexity
```

Expected: `process()` length 600 → ~12 dòng; complexity ~28 → ~3 (< ngưỡng 15 bạn tự đặt).

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 8/8 golden cases xanh sau MỖI bước; `PricingService.price()` trả đúng `PricingContext` (subtotal/discount/tax/total khớp golden); FraudRule 2 impl cho đúng 2 reason (`chargeback_history`, `ip_geo_mismatch`); `process()` ~12 dòng | Ít hơn 8 test xanh; đổi hành vi (sai total/discountRate trong golden); rule thiếu nhánh `total > 500_000` làm golden fraud fail |
| **Performance** | Test suite chạy < vài giây (stub in-memory, không I/O thật); không thêm network/DB thật vào unit test; complexity `process()` < 15 | Test gọi DB/network thật; mỗi lần test > 1s; complexity vẫn > 15 |
| **Code quality** | Extract đúng 5 method; magic number đã thành hằng có tên; `PricingContext` record; dependencies inject qua constructor (không `new` trong class); mỗi bước 1 commit behavior-preserving | God-class vẫn còn logic pricing/fraud nội tuyến; `new PricingService()` hardcode trong `OrderProcessor`; test bị sửa để "cho xanh" thay vì giữ golden |

**Extension (bonus):** integration test cho `PricingService` (JVM parameterized test qua các tier/coupon); DI framework (Spring `@Bean FraudRule[]`).

---

### Lab 3 — Build Debt Register với Prioritization (TypeScript/Node, ~45')

**Mục tiêu:** `prioritize()` sort ROI, `report()` Markdown, validation, `quarterlyReview()`.

**Đáp án các tasks:**

**Task 1 — `prioritize()`:**

```typescript
function roi(e: DebtEntry): number {
  return (e.interestHoursPerSprint * e.blastRadius) / e.principalHours;
}

prioritize(): DebtEntry[] {
  return [...this.entries.values()]
    .filter(e => e.status === "PLANNED" || e.status === "IN_PROGRESS") // không ưu tiên đã PAID/ACCEPTED_RISK
    .sort((a, b) => roi(b) - roi(a));
}
```

**Task 2 — `report()`:**

```typescript
report(): string {
  const rows = this.prioritize().map(e =>
    `| ${e.id} | ${e.title} | ${e.quadrant} | ${e.principalHours} | ` +
    `${e.interestHoursPerSprint} | ${e.blastRadius} | ${roi(e).toFixed(2)} | ${e.status} | ${e.owner} |`
  ).join("\n");
  return `## Debt Register — ${this.entries.size} entries\n\n` +
    `| ID | Title | Quadrant | Principal(h) | Interest/sprint | Blast | ROI | Status | Owner |\n` +
    `|---|---|---|---|---|---|---|---|---|\n${rows}`;
}
```

Entry mẫu TD-001: ROI = (20 × 3) / 80 = **0.75**.

**Task 3 — `updateStatus`:**

```typescript
updateStatus(id: string, newStatus: DebtEntry["status"]): void {
  const e = this.entries.get(id);
  if (!e) throw new Error(`entry ${id} not found`);
  e.status = newStatus;
}
```

**Task 4 — validation:**

```typescript
addEntry(entry: DebtEntry): void {
  if (!(entry.blastRadius >= 1 && entry.blastRadius <= 5))
    throw new Error(`blastRadius must be in [1,5], got ${entry.blastRadius}`);
  if (!(entry.principalHours > 0))
    throw new Error(`principalHours must be > 0, got ${entry.principalHours}`);
  if (!entry.owner) throw new Error("owner is required");  // bài: entry không owner = không tồn tại
  if (this.entries.has(entry.id)) throw new Error(`duplicate id ${entry.id}`);
  this.entries.set(entry.id, entry);
}
```

**Task 5 — `quarterlyReview()` — tìm entry PAID nhưng metric không giảm:**

```typescript
// signature: nhận callback metricSo sánh (score module trước/sau, lead time...)
quarterlyReview(
  metricAt: (id: string) => { before: number; after: number } | null
): { id: string; title: string; reason: string }[] {
  const suspicious = [];
  for (const e of this.entries.values()) {
    if (e.status !== "PAID") continue;
    const m = metricAt(e.id);
    if (!m) { suspicious.push({ id: e.id, title: e.title, reason: "no metric data" }); continue; }
    if (m.after >= m.before)  // score không giảm → nghi gaming / refactor chưa đụng hot-spot
      suspicious.push({ id: e.id, title: e.title,
        reason: `metric before=${m.before} after=${m.after} not decreased` });
  }
  return suspicious;
}
```

Expected: entry PAID có metric sau ≥ trước bị trả về list → điều tra (Failure 3 / Diagram 3: "score không giảm → refactor chưa đụng").

**Cách kiểm tra:** thêm 3 entries với ROI khác nhau → `prioritize()` đúng thứ tự; `report()` render bảng; `addEntry` blastRadius=6 → throw; `addEntry` principalHours=0 → throw; `quarterlyReview` bắt được entry PAID metric không giảm.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | `prioritize()` đúng công thức `(interest × blastRadius) / principal` và sort giảm dần; `report()` render bảng Markdown đúng cột; validation bắt blastRadius ngoài [1,5], principal ≤ 0, owner rỗng; `quarterlyReview` trả về đúng entry PAID metric không giảm | Sort theo interest thuần hoặc đảo mẫu; validation bỏ qua; quarterlyReview luôn rỗng hoặc không filter PAID |
| **Performance** | `Map` O(1) lookup; `prioritize` copy-on-sort (không mutate entries); report O(n log n); phù hợp hàng nghìn entries | Dùng array.findIndex lồng nhau O(n²) không cần thiết; sort mutate map đang lưu |
| **Code quality** | `roi()` tách hàm (DRY); types đầy đủ; error message có giá trị sai; status transitions hợp lệ; không duplicate formula rải rác | Formula viết lại 2 chỗ; `any` tràn lan; throw "invalid input" không nói rõ field nào |

**Extension (bonus):** persist register ra `debt-register.json` (load/save); dashboard HTML; tích hợp Jira REST API tạo ticket từ entry `PLANNED` → `IN_PROGRESS`.

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Estimated time | Breakdown |
|---|---|---|
| **Lab 1** | 50 phút | Đọc Code A + tasks (10') + `debt-config.json` + refactor `scoreModule` + validation (20') + `reviewLatency` qua git/API (15') + chạy verify 2 config (5') |
| **Lab 2** | 55 phút | Chạy red đầu tiên + đọc 4 golden có sẵn (10') + `PricingService` + `PricingContext` (15') + `FraudRule` 2 impl + inject (15') + chạy 8/8 sau mỗi bước + đo complexity (15') |
| **Lab 3** | 45 phút | Đọc starter + ROI formula (5') + `prioritize` + `report` (15') + validation + `updateStatus` (10') + `quarterlyReview` (10') + test case (5') |
| **Tổng** | 150 phút (~2.5 giờ) | Không tính extension |

**Note:** Ước tính cho học viên đã đọc kỹ lý thuyết (Part 1–9, ~40'). Nếu chưa đọc, cộng 30–40'. Tổng bài theo meta-line (đọc 40' + code 30' + labs 40–90' nếu làm hết) — làm cả 3 lab (~150') là vượt khung "40–90'" nên có thể chọn lab phù hợp vai trò: Lab 1 cho người làm tooling, Lab 2 cho Java/refactor, Lab 3 cho process/Staff.

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### Part 2 — Câu hỏi Socratic dẫn dắt

**Q1 — Nợ này từ đâu? Vô tình hay chủ đích? Người viết biết đang vay không?**
- God-class PaymentService phần lớn là **Reckless-Deliberate** (team biết 600 dòng là xấu vẫn nhét thêm để ship) + **Reckless-Accidental** (viết bởi người không có standard/review). Không phải "vô tình 100%" — có người biết nhưng không ghi nhận → không có dòng "debt created" trong RFC/PR.

**Q2 — Trả hay không trả? Cái gì quyết định?**
- **Không nợ nào cũng trả**: code sắp bị xóa (feature flag tắt, module deprecated) → trả = vứt tiền; spike exploratory sẽ xoá trong 2 tuần → ghi rõ "spike, sẽ xoá" là đủ. Quyết định bằng: **interest × blastRadius vs principal** (ROI), tuổi nợ, và code có sống được không.

**Q3 — Trả bao nhiêu, khi nào? Lấy ngân sách đâu?**
- Trả **phần lãi suất cao trước** (ROI cao), không cần trả hết. Ngân sách từ **capacity 10–20% mỗi sprint** theo policy cứng — không lấy "tiền tiết kiệm được từ feature" vì PM luôn ưu tiên feature mới; phải xin capacity như một hạng mục bình đẳng (70% feature / 20% incremental debt / 10% experimental theo Part 11).

**Q4 — Ai có quyền quyết định? PM không chịu cắt feature thì nợ có tự hết không?**
- Senior quyết debt cụ thể; **Staff/Principal quyết định policy** (capacity %, guardrails, khung prioritise cho team tự chạy). PM không chịu → nợ **không tự hết**, lãi kép tiếp tục tích luỹ (Failure 5): 6 tháng sau lead time ×3, incident ×2. Staff phải đàm phán bằng kinh tế (interest h/sprint, ROI) + policy cứng, không phải bằng thẩm mỹ code.

**Q5 — Làm sao chứng minh nợ đang đắt?**
- Ngôn ngữ **kinh tế**: lead time 9 ngày vs benchmark elite <1 ngày (DORA), CFR 18% vs <15%, ước tính +3 tuần cho provider thứ 3, "debt này tốn 40 giờ/sprint → trả hết 80 giờ → ROI = 2 sprint". **Không** nói "code xấu/ugly" — không stakeholder nào hiểu.

### Part 3 — Expected output

**Code A (debt-metrics.ts):**
```
## Debt report (90 ngày gần nhất)

| module | churn | longFns | todo | complexity | testFiles | coverageGap | score | level |
|---|---|---|---|---|---|---|---|---|
| billing | 412 | 7 | 19 | 388 | 1 | 0.80 | 89 | HIGH |
| checkout | 96 | 2 | 4 | 142 | 4 | 0.20 | 33 | LOW |
```
- `billing` HIGH (score 89 ≥ 60): churn 412 > 200 (bão hoà → churnN=1), complexity 388 ≈ 400, coverageGap 0.8.
- `checkout` LOW (33 < 35): churn/complexity/todo đều thấp, coverageGap 0.2.
- **Cách kiểm tra:** chạy 2 lần trước/sau refactor cùng window git → score module đích phải giảm; không giảm = refactor chưa đụng code hay metric sai.

**Code B (OrderProcessor):**
- Bước 1: `mvn test -DfailIfNoTests=true` → **BUILD FAILURE** (chứng minh 0 test).
- Sau refactor:
```
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0
[INFO] BUILD SUCCESS
```
- 8 golden case không đổi 1 byte; `process()` 600 → ~12 dòng; complexity ~28 → ~3; `git diff` output JSON before/after **rỗng**.

### Part 4 — Giả định (vi phạm = hỏng)

| Giả định | Khi vi phạm | Hệ quả |
|---|---|---|
| Có test net (kể cả tối thiểu) | Refactor không test | Failure 1: đổi hành vi âm thầm, incident production (vd. VIP không được giảm giá) |
| Có CI chạy test mỗi PR | Chỉ test local | Test đỏ không chặn merge |
| Team có quyền tạo tech-debt ticket + PM chấp nhận 10–20% capacity | PM không cấp | Failure 5: nợ lãi kép, 6 tháng sau quá muộn |
| Git history đủ >90 ngày commit | Repo mới/không phải git | Churn = 0 → score sai, ưu tiên nhầm chỗ |

### Part 6 — Giải thích nhanh 3 diagram

1. **Fowler Quadrant**: 4 ô = deliberate/accidental × prudent/reckless; **cả 4 đều là debt nhưng cách trả khác nhau** (backlog / cải tiến dần / đào tạo / quyết định văn hoá).
2. **Debt Lifecycle**: shortcut → hot-spot → churn cao → coverage gap → rủi ro tăng → lead time tăng → áp lực schedule → shortcut hơn — **tự củng cố**, chỉ ngắt bằng can thiệp chủ đích: đo → ghi nhận → ưu tiên → trả đều đặn.
3. **Refactoring Safety Flow**: không test → viết golden master → đỏ thì fix test cho khớp hành vi **hiện tại** → xanh thì Extract → test đỏ thì **revert** → xanh thì tiếp tục → đo metric → score không giảm = refactor chưa đụng → score giảm = đóng entry register.

### Part 8 — Failure modes (tóm tắt nhanh)

| # | Failure | Detection | Prevention |
|---|---|---|---|
| 1 | Refactor không test net | Không golden master; review chỉ check structure | Bắt buộc characterization test; cover nhánh quan trọng; test sau MỖI bước |
| 2 | Big-bang migration | Không incremental plan; 30% rồi cancel | Strangler Fig; 70/30 capacity; rollback mỗi slice |
| 3 | Gaming metric | Score giảm nhưng lead time/incident không giảm | Score không làm KPI; đo outcome; tìm chỗ nhìn |
| 4 | Dual-write không reconciliation | Lệch 5% data, refund 100k USD | Parallel run + reconciliation/job + alert 0.1% |
| 5 | PM không cấp capacity | Không register/metric/policy | Register + interest ước tính; ROI = 2 sprint; policy 10–20% cứng |

### Part 14 — Checklist tự đánh giá (đáp án nhanh "biết chưa")

| Checklist | Kiểm chứng bằng |
|---|---|
| Phân loại Fowler Quadrant | Câu 1 + Câu 11a |
| Viết characterization test | Lab 2, 8 golden cases |
| Refactor an toàn từng bước | Lab 2: đỏ → revert, xanh mỗi bước |
| Debt register + ROI | Lab 3, TD-001 ROI = 0.75 |
| Đo debt proxy bằng script | Code A + Lab 1 |
| Branch by Abstraction & Strangler Fig | Câu 4, Part 7.2, Bảng 1 Part 9 |
| Argument debt bằng kinh tế | Câu 6/7/8, Q5 Socratic |
| Staff/Principal role | Part 11, Câu 9 |
| Balance trả nợ vs feature | 70/20/10 Part 11; 10–20% policy |
| Tránh gaming metric | Câu 5, Failure 3 |

### Part 13 — Flashcards (answer nhanh, đối chiếu)

1. **Quadrant**: ma trận 2×2 deliberate/accidental × prudent/reckless — phân loại đúng ô quyết định cách xử lý.
2. **Characterization test**: ghi hành vi HIỆN TẠI; dùng khi refactor code chưa có test.
3. **Debt register**: id, title, quadrant, principalHours, interestHoursPerSprint, blastRadius(1–5), owner, status — không owner/interest = không tồn tại.
4. **ROI**: `(interestHoursPerSprint × blastRadius) / principalHours`.
5. **Strangler Fig**: façade bọc cũ, nuốt theo slice; dùng cho legacy quá lớn, cấm big-bang.
6. **Branch by Abstraction**: interface + 2 impl + flag; rollback = đổi flag.
7. **Boy Scout**: dọn nhỏ mỗi PR; không cho debt tích luỹ/god-class (cần dedicated sprint).
8. **Tránh gaming**: không KPI cá nhân; score để tìm chỗ nhìn; đo outcome; review code thật.
9. **Dual-write vs Parallel run**: dual-write trả kết quả từ hệ thống mới (lệch = mất tiền); parallel run chỉ log/compare, có reconciliation trước khi cắt.
10. **Staff vs Principal**: Staff = register platform + policy + ROI + mentor; Principal = portfolio, architecture debt, năng lực tổ chức, bet 5 năm.

---

## 5. Liên hệ bài trước/sau

- **Lesson 48 (Evaluating and Adopting Emerging Technologies):** mỗi adopt công nghệ tạo debt mới (dependency, skill, integration 2 đường chạy) — RFC adopt mà không có dòng "debt created" là RFC chưa hoàn chỉnh. Bài 49 cho công cụ ghi và trả nợ đúng kỳ.
- **Lesson 50 (Engineering Mentorship and Team Growth):** codebase đã dọn + characterization test + debt register = giáo cụ mentorship tốt nhất — mentee đọc lịch sử PR trả nợ thay vì nghe lý thuyết; các kỹ thuật bài 49 (Lab 2) là phương tiện dạy người.

---

*End of Answer Key — Lesson 49*
