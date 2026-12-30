# Lesson 47 — Build vs Buy vs Partner: Nghệ Thuật Ra Quyết Định Kỹ Thuật Chiến Lược

> **Stage 7 (Principal Engineer) · Module Strategy · Estimated time: 90–120 phút**
> Bài trước: [Lesson 46 — Technology Strategy and Roadmapping](lesson_46.md) · Bài sau: [Lesson 48 — Evaluating and Adopting Emerging Technologies](lesson_48.md)

---

## PART 1 — Learning Objectives

**Tên bài**: Build vs Buy vs Partner: Nghệ Thuật Ra Quyết Định Kỹ Thuật Chiến Lược

**Module**: Strategy (Stage 7 - Principal Engineer)

**Objectives** — sau bài này bạn có thể:

1. Hiểu framework đánh giá 3 chiều: Build, Buy, Partner — và tại sao đây là *quyết định chiến lược*, không chỉ kỹ thuật.
2. Phân tích Total Cost of Ownership (TCO) 3–5 năm cho từng lựa chọn, bao gồm hidden costs.
3. Đánh giá strategic fit, technical debt và opportunity cost của mỗi option.
4. Áp dụng weighted decision matrix vào tình huống thực tế, giảm bias và political pressure.
5. Nhận diện anti-patterns: Not Invented Here, Vendor Lock-in, Partnership Misalignment, Political Decision Making.

**Prerequisites**: Lesson 46 (Technology Strategy and Roadmapping), hiểu về system design, kiến thức cơ bản về economics (capex/opex, discount rate).

**Liên hệ bài trước**: Lesson 46 đã dạy cách xây dựng technology roadmap — xác định *đi đâu*. Bài này tập trung vào quyết định cụ thể: với từng capability trên roadmap, chúng ta sẽ **làm gì** — Build, Buy hay Partner?

**Liên hệ bài sau**: Lesson 48 sẽ dạy cách đánh giá và adopt emerging technologies — sau khi biết build/buy/partner, bạn sẽ biết khi nào nên thử công nghệ mới và bằng cách nào (thí nghiệm nhỏ trước, cam kết lớn sau).

---

## PART 2 — Problem First

### Vấn đề mở đầu

> Công ty fintech 500 nhân viên cần thêm payment processing vào sản phẩm. CTO nhận được 3 đề xuất:
>
> - **Team A**: "Build hệ thống payment gateway riêng — kiểm soát hoàn toàn, differentiate được."
> - **Team B**: "Buy Stripe/PayPal integration — focus engineering vào core business."
> - **Team C**: "Partner với ngân hàng địa phương — co-develop solution, vừa control vừa nhanh."
>
> Mỗi option có trade-offs khác nhau về **cost, time-to-market, control, compliance**. Làm sao quyết định đúng?

### Câu hỏi dẫn dắt (Socratic)

1. Khi nào build là đúng, khi nào là **sai lầm đắt giá** (hàng triệu USD + hàng năm trời)?
2. Buy có thực sự nhanh hơn không? **Hidden costs** nằm ở đâu mà slide demo không bao giờ nói?
3. Partner khác gì buy? Khi nào partnership thất bại — và failure mode đó có detect được từ đầu không?
4. Decision framework nào giúp **tránh bias và political pressure** ("sếp thích vendor này" ≠ "vendor này đúng")?

Hãy giữ 4 câu hỏi này trong đầu — toàn bộ bài học là nỗ lực trả lời chúng bằng lý luận first principles + bằng chứng từ production.

---

## PART 3 — Runnable Code First

### Decision Matrix Calculator (TypeScript)

File: `decision-matrix.ts` — mã nguồn đầy đủ, chạy được ngay:

```typescript
// decision-matrix.ts — Build vs Buy vs Partner Decision Framework
// Chạy: npx ts-node decision-matrix.ts  (hoặc: tsc decision-matrix.ts && node decision-matrix.js)

type Option = "build" | "buy" | "partner";
type Level = "low" | "medium" | "high";

interface Scenario {
  capability: string;
  strategicImportance: Level;   // capability có phải core differentiator?
  timePressureMonths: number;   // deadline tính bằng tháng
  budgetUSD: number;
  teamSize: number;
  teamExpertise: Level;         // team có sẵn expertise?
  complianceRequirements: string[];
}

interface Weights {
  strategicImportance: number;
  timeToMarket: number;
  totalCost: number;
  controlNeeded: number;
  complianceRisk: number;
  maintenanceBurden: number;
}

interface OptionScore {
  option: Option;
  total: number;
  breakdown: Record<string, number>;   // điểm từng tiêu chí (0–10)
  tco3yUSD: number;
  reasoning: string[];
}

const LEVEL_SCORE: Record<Level, number> = { low: 2, medium: 5, high: 8 };

class DecisionMatrix {
  private weights: Weights = {
    strategicImportance: 0.25,
    timeToMarket: 0.20,
    totalCost: 0.20,
    controlNeeded: 0.15,
    complianceRisk: 0.10,
    maintenanceBurden: 0.10,
  };

  constructor(overrides?: Partial<Weights>) {
    if (overrides) this.weights = { ...this.weights, ...overrides };
    const sum = Object.values(this.weights).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 1) > 1e-9) throw new Error(`Weights must sum to 1.0, got ${sum}`);
  }

  // --- TCO 3 năm: tất cả chi phí ẩn ---
  private tcoBuild(s: Scenario): number {
    const engineers = Math.max(4, s.teamSize);
    const loadedCostPerEngineer = 180_000; // lương + benefits + tooling/năm
    const devMonths = Math.max(6, s.timePressureMonths * 2); // build luôn lâu hơn deadline mua
    const initial = engineers * (devMonths / 12) * loadedCostPerEngineer;
    const yearlyMaintenance = engineers * 0.3 * loadedCostPerEngineer; // 30% capacity bảo trì
    const infraPerYear = 60_000;
    return Math.round(initial + 3 * (yearlyMaintenance + infraPerYear));
  }

  private tcoBuy(s: Scenario): number {
    const licensePerYear = s.budgetUSD > 400_000 ? 120_000 : 60_000;
    const integrationInitial = 150_000; // chi phí ẩn #1: tích hợp
    const vendorMgmtPerYear = 40_000;  // chi phí ẩn #2: vendor management
    const exitProvision = 100_000;     // chi phí ẩn #3: exit/migration
    return Math.round(integrationInitial + 3 * (licensePerYear + vendorMgmtPerYear) + exitProvision);
  }

  private tcoPartner(s: Scenario): number {
    const coInvest = 400_000;          // góp vốn chung giai đoạn đầu
    const governancePerYear = 80_000;  // steering committee, legal, PM chung
    const integrationInitial = 120_000;
    return Math.round(coInvest + integrationInitial + 3 * governancePerYear);
  }

  calculateTCO(option: Option, s: Scenario): number {
    if (option === "build") return this.tcoBuild(s);
    if (option === "buy") return this.tcoBuy(s);
    return this.tcoPartner(s);
  }

  // --- Chấm điểm từng option (0–10 cho từng tiêu chí) ---
  private scoreBuild(s: Scenario): Record<string, number> {
    const imp = LEVEL_SCORE[s.strategicImportance];
    const expertise = LEVEL_SCORE[s.teamExpertise];
    const months = s.timePressureMonths;
    return {
      strategicImportance: imp,
      timeToMarket: months >= 9 ? 7 : months >= 6 ? 4 : 1,   // build NẾU có thời gian
      totalCost: this.costScore(this.tcoBuild(s), s.budgetUSD),
      controlNeeded: 9,                                       // build = control tối đa
      complianceRisk: s.complianceRequirements.length >= 2 ? 8 : 6, // tự build = tự lo compliance
      maintenanceBurden: 3,                                   // burden cao → điểm thấp
    };
  }

  private scoreBuy(s: Scenario): Record<string, number> {
    const imp = LEVEL_SCORE[s.strategicImportance];
    const months = s.timePressureMonths;
    return {
      strategicImportance: imp <= 2 ? 8 : imp <= 5 ? 5 : 2,   // mua core competency = sai
      timeToMarket: months <= 6 ? 9 : 7,
      totalCost: this.costScore(this.tcoBuy(s), s.budgetUSD),
      controlNeeded: 2,                                        // limited customization
      complianceRisk: 6,                                       // phụ thuộc chứng chỉ của vendor
      maintenanceBurden: 8,                                    // vendor lo → điểm cao
    };
  }

  private scorePartner(s: Scenario): Record<string, number> {
    const imp = LEVEL_SCORE[s.strategicImportance];
    const expertise = LEVEL_SCORE[s.teamExpertise];
    const months = s.timePressureMonths;
    return {
      strategicImportance: imp >= 5 ? 7 : 5,
      timeToMarket: months <= 4 ? 3 : months <= 8 ? 7 : 6,
      totalCost: this.costScore(this.tcoPartner(s), s.budgetUSD),
      controlNeeded: 6,                                       // chia sẻ control
      complianceRisk: expertise >= 5 ? 7 : 4,                 // cần governance chung
      maintenanceBurden: 6,                                   // chia sẻ burden
    };
  }

  // Điểm chi phí: TCO vượt budget → điểm thấp
  private costScore(tco: number, budget: number): number {
    const ratio = tco / Math.max(budget, 1);
    if (ratio <= 0.8) return 9;
    if (ratio <= 1.0) return 7;
    if (ratio <= 1.5) return 4;
    return 1;
  }

  private weighted(breakdown: Record<string, number>): number {
    let total = 0;
    for (const [k, w] of Object.entries(this.weights)) {
      total += (breakdown[k] ?? 0) * w;
    }
    return Math.round(total * 100) / 100;
  }

  private reasons(option: Option, s: Scenario, tco: number): string[] {
    const r: string[] = [];
    if (option === "build") {
      r.push(`Strategic importance=${s.strategicImportance}: build giữ toàn bộ IP và control.`);
      r.push(`TCO 3 năm ≈ $${tco.toLocaleString()} — cao nhất nhưng là asset sở hữu.`);
      r.push(`Rủi ro: time-to-market chậm, cần ${Math.max(4, s.teamSize)} kỹ sư cam kết.`);
    } else if (option === "buy") {
      r.push(`Deployment nhanh (2–8 tuần), vendor chịu maintenance.`);
      r.push(`TCO 3 năm ≈ $${tco.toLocaleString()} gồm license + integration + exit provision.`);
      r.push(`Rủi ro: vendor lock-in, limited customization, phụ thuộc roadmap vendor.`);
    } else {
      r.push(`Partner cân bằng giữa control và speed; chia sẻ risk & expertise.`);
      r.push(`TCO 3 năm ≈ $${tco.toLocaleString()} gồm co-investment + governance.`);
      r.push(`Rủi ro: alignment, deadlock, IP ownership mơ hồ nếu không có RACI rõ ràng.`);
    }
    return r;
  }

  recommend(s: Scenario): { recommended: Option; scores: OptionScore[] } {
    const options: Option[] = ["build", "buy", "partner"];
    const scores: OptionScore[] = options.map((option) => {
      const breakdown =
        option === "build" ? this.scoreBuild(s) :
        option === "buy" ? this.scoreBuy(s) :
        this.scorePartner(s);
      const tco = this.calculateTCO(option, s);
      return {
        option,
        total: this.weighted(breakdown),
        breakdown,
        tco3yUSD: tco,
        reasoning: this.reasons(option, s, tco),
      };
    });
    scores.sort((a, b) => b.total - a.total);
    return { recommended: scores[0].option, scores };
  }
}

// --- Example usage: fintech cần payment processing ---
const scenario: Scenario = {
  capability: "payment-processing",
  strategicImportance: "high",
  timePressureMonths: 6,
  budgetUSD: 500_000,
  teamSize: 5,
  teamExpertise: "medium",
  complianceRequirements: ["PCI-DSS", "GDPR"],
};

const matrix = new DecisionMatrix();
const decision = matrix.recommend(scenario);

console.log(`Capability: ${scenario.capability}`);
console.log(`Recommended: ${decision.recommended.toUpperCase()}\n`);
for (const s of decision.scores) {
  console.log(`--- ${s.option.toUpperCase()} | weighted score = ${s.total} | TCO 3y = $${s.tco3yUSD.toLocaleString()}`);
  console.log(`    breakdown: ${JSON.stringify(s.breakdown)}`);
  s.reasoning.forEach((r) => console.log(`    • ${r}`));
}
```

### Cách chạy

```bash
# Phương án 1 (khuyến nghị)
npx ts-node decision-matrix.ts

# Phương án 2
tsc decision-matrix.ts && node decision-matrix.js
```

### Expected output

```
Capability: payment-processing
Recommended: PARTNER

--- PARTNER | weighted score = 5.55 | TCO 3y = $760,000
    breakdown: {"strategicImportance":7,"timeToMarket":7,"totalCost":1,"controlNeeded":6,"complianceRisk":7,"maintenanceBurden":6}
    • Partner cân bằng giữa control và speed; chia sẻ risk & expertise.
    • TCO 3 năm ≈ $760,000 gồm co-investment + governance.
    • Rủi ro: alignment, deadlock, IP ownership mơ hồ nếu không có RACI rõ ràng.
--- BUILD | weighted score = 5.45 | TCO 3y = $1,890,000
    breakdown: {"strategicImportance":8,"timeToMarket":4,"totalCost":1,"controlNeeded":9,"complianceRisk":8,"maintenanceBurden":3}
    • Strategic importance=high: build giữ toàn bộ IP và control.
    • TCO 3 năm ≈ $1,890,000 — cao nhất nhưng là asset sở hữu.
    • Rủi ro: time-to-market chậm, cần 5 kỹ sư cam kết.
--- BUY | weighted score = 4.8 | TCO 3y = $730,000
    breakdown: {"strategicImportance":2,"timeToMarket":9,"totalCost":4,"controlNeeded":2,"complianceRisk":6,"maintenanceBurden":8}
    • Deployment nhanh (2–8 tuần), vendor chịu maintenance.
    • TCO 3 năm ≈ $730,000 gồm license + integration + exit provision.
    • Rủi ro: vendor lock-in, limited customization, phụ thuộc roadmap vendor.
```

**Đọc kết quả (active recall)**: PARTNER thắng sít sao (5.55 vs 5.45 của BUILD) vì capability này *strategic* (scoreBuild cao) nhưng *deadline 6 tháng + compliance nặng* khiến build bị phạt ở time-to-market và chi phí — trong khi partner giữ được control vừa phải. BUY thua vì strategicImportance=high bị phạt nặng (score 2/10). Đây chính là tình huống "strategic nhưng thiếu đủ thời gian / không muốn chịu toàn bộ risk" mà partner sinh ra để giải quyết. Nếu đổi `strategicImportance` thành `"low"`, BUY sẽ thắng đậm — hãy tự chạy thử.

### Giải thích từng bước

1. **Weights** được chuẩn hóa về tổng = 1.0 (constructor throw nếu sai) — mọi quyết định weighted score đều vô nghĩa nếu weights không được kiểm chứng.
2. **TCO functions** mô phỏng chi phí ẩn: build = lương kỹ sư + 30% capacity bảo trì + infra; buy = license + integration + vendor management + exit provision; partner = co-investment + governance.
3. **Score functions** ánh xạ tình huống → điểm 0–10 theo từng tiêu chí, với logic nhạy bén: ví dụ `timeToMarket` của build chỉ được điểm cao nếu deadline ≥ 9 tháng.
4. **`recommend()`** tính weighted score, sort giảm dần, trả về ranking.

### Cách kiểm tra (thay đổi inputs, quan sát thay đổi)

```typescript
// Thử 1: deadline linh hoạt + expertise cao → build có thể thắng
const s1: Scenario = { ...scenario, timePressureMonths: 12, teamExpertise: "high" };

// Thử 2: strategic importance low → buy thắng đậm
const s2: Scenario = { ...scenario, strategicImportance: "low", complianceRequirements: [] };

// Thử 3: đổi weights — tăng timeToMarket lên 0.4
const m3 = new DecisionMatrix({ timeToMarket: 0.4, strategicImportance: 0.15, totalCost: 0.15, controlNeeded: 0.10, complianceRisk: 0.10, maintenanceBurden: 0.10 });
```

**Bài tập active recall**: trước khi chạy, đoán recommendation cho `s1`, `s2` — rồi mới chạy để đối chiếu. Đoán sai ở đâu thì chính là chỗ hiểu còn hời hợt.

---

## PART 4 — First Principles Explanation

### Bản chất của quyết định Build/Buy/Partner

Ba lựa chọn là ba **cách khác nhau để sở hữu một capability**:

- **Build**: tạo capability nội bộ → sở hữu hoàn toàn IP và control. Bạn trả tiền trước, nhận asset về sau.
- **Buy**: mua solution có sẵn (SaaS, library, platform) → **trade control lấy speed**. Bạn trả tiền định kỳ, nhận service.
- **Partner**: hợp tác chiến lược → **chia sẻ risk và reward**, co-develop. Bạn trả một phần, nhận joint asset + dependency.

### Tại sao (Why) quan trọng

- Quyết định sai = **waste hàng triệu USD và hàng năm trời** — không phải bug, không phải incident, mà là một lựa chọn kiến trúc sai lầm kéo dài nhiều năm.
- Ảnh hưởng đến **competitive advantage dài hạn**: mua core competency = bán đi lợi thế khác biệt.
- Tạo **technical debt** (build dở dang) hoặc **strategic flexibility** (buy có exit strategy) — tùy bạn chọn loại rủi ro nào.

### Internals — 7 quyết định factor

1. **Strategic importance**: Core differentiator hay commodity? (Đây là factor quan trọng nhất — weight 0.25 trong code.)
2. **Time-to-market**: Urgency vs perfection. First-mover market → speed thắng.
3. **Total Cost of Ownership**: 3–5 năm, **không chỉ upfront cost**.
4. **Control & customization**: Cần differentiate thế nào? Feature nào khách hàng thực sự trả tiền vì nó?
5. **Compliance & risk**: Regulatory requirements (PCI-DSS, HIPAA, GDPR) — chi phí compliance thường bị đánh giá thấp.
6. **Team capability**: Có expertise không? Hiring 6 tháng ≠ có năng lực ngay.
7. **Market timing**: First-mover advantage còn lại bao lâu?

### Data flow trong quyết định

```
Business Requirements
  → Capability Assessment (core / supporting / peripheral?)
  → Option Evaluation (Build / Buy / Partner)
  → TCO Analysis (3–5 năm, gồm hidden costs)
  → Risk Assessment (vendor, execution, relationship)
  → Strategic Alignment Check (roadmap từ Lesson 46)
  → Final Decision (+ documented rationale + exit criteria)
```

### Memory/Performance considerations (analogous)

- **Build**: high upfront cost, long-term asset — như allocate 1GB một lần rồi dùng mãi.
- **Buy**: low upfront, ongoing subscription — như trả theo request, tiện nhưng dễ bill shock.
- **Partner**: shared cost, dependency risk, governance overhead — như distributed system: tiết kiệm resource nhưng thêm network/partition failure modes.

### Assumptions (giả định — nếu sai thì framework cần điều chỉnh)

- Resources (time, money, talent) là **constrained**.
- Market conditions và technology landscape **thay đổi** — quyết định hôm nay không vĩnh viễn đúng.
- Đội ngũ có thể đánh giá trung thực capability của mình (self-assessment bias là rủi ro thật).

---

## PART 5 — Deep Technical Exploration

### Architecture implications

**Build architecture**:
- Full control over tech stack, custom integration points, scalability theo ý muốn.
- Nhưng phải build *everything*: observability, failover, upgrade path, security patching — không chỉ "feature chính".

**Buy architecture**:
- Integration qua APIs/SDKs; phụ thuộc vendor roadmap; limited customization.
- Nhưng: proven, tested solution; vendor absorb phần lớn undifferentiated heavy lifting.

**Partner architecture**:
- Shared ownership, joint governance model, co-investment in development.
- Nhưng: coordination overhead — hai đội, hai backlog, hai priority stack.

### Algorithms & Data Structures cho việc ra quyết định

- **Decision tree** cho evaluation: nhánh theo strategic importance → expertise → time pressure (xem Mermaid diagram 1).
- **Weighted scoring** (đã code ở PART 3): O(n·m), transparent, dễ audit.
- **Monte Carlo simulation** cho risk analysis: chạy 10.000 lần với cost/estimate phân bố ngẫu nhiên → thu được distribution của TCO, không chỉ một con số.
- **Sensitivity analysis**: xoay trọng số ±0.1 và quan sát recommendation có đổi không. Nếu đổi với một thay đổi nhỏ → quyết định **mong manh**, cần thu thập thêm dữ liệu thay vì tin vào điểm số.

### Concurrency & Distribution (quan điểm vận hành)

- **Build**: own infrastructure, control scaling — nhưng cũng tự chịu capacity planning.
- **Buy**: vendor xử lý scaling (black box) — bạn không biết họ scale thế nào, chỉ biết SLA hứa gì.
- **Partner**: shared infrastructure decisions — cần joint capacity plan, tranh cãi về ai trả tiền cho burst capacity.

### Failure handling

- **Build**: full responsibility — phải tự build resilience, DR, on-call.
- **Buy**: SLA-based — limited control over recovery; incident lớn = ngồi chờ vendor.
- **Partner**: shared responsibility — cần RACI rõ ràng, nếu không sẽ có "ai fix production lúc 3h sáng?".

### Scalability considerations

- Build: scale theo nhu cầu nhưng phải plan ahead (database choice hôm nay hạn chế scale 3 năm sau).
- Buy: vendor's scaling limits apply — rate limit, tier pricing, data residency limits.
- Partner: joint capacity planning, thường chậm hơn nhưng linh hoạt hơn buy.

### Security & Compliance

- Build: full audit trail, custom security controls — nhưng bạn cũng chịu 100% trách nhiệm khi breach.
- Buy: vendor's security posture + compliance certifications (SOC2, PCI-DSS) — audit evidence có sẵn, nhưng shared responsibility model dễ bị hiểu sai.
- Partner: shared security model — joint compliance, cần data processing agreement rõ ràng.

---

## PART 6 — Visual Explanation

### Diagram 1: Decision Flow

```mermaid
graph TD
    A[New Capability Needed] --> B{Core Competency?}
    B -->|Yes| C{Have Expertise?}
    B -->|No| D[Buy or Partner]
    C -->|Yes| E[Build]
    C -->|No| F[Partner to Build]
    D --> G{Time Critical?}
    G -->|Yes| H[Buy]
    G -->|No| I{Strategic Value?}
    I -->|High| J[Partner]
    I -->|Low| H
```

**Đọc sơ đồ**: mỗi node là một câu hỏi sàng lọc — câu trả lời "No" ở tầng sớm loại nhanh option, giảm không gian cần phân tích. Đây là cơ chế chống bias: **thứ tự câu hỏi quyết định trước yếu tố chủ quan nào được đưa vào**.

### Diagram 2: TCO Comparison Over Time

```mermaid
graph LR
    subgraph Build
        B1[High Initial] --> B2[Moderate Ongoing]
        B2 --> B3[Long-term Asset]
    end
    subgraph Buy
        U1[Low Initial] --> U2[High Ongoing]
        U2 --> U3[Vendor Dependency]
    end
    subgraph Partner
        P1[Medium Initial] --> P2[Shared Ongoing]
        P2 --> P3[Joint Asset]
    end
```

**Đọc sơ đồ**: đường cong tích lũy của build cắt qua đường buy somewhere ở năm 2–3 — đó là **break-even point**. Nếu bạn không giữ đủ 3 năm (product chết, pivot), build *không bao giờ* hòa vốn. Đây là lý do "3–5 năm" xuất hiện mọi nơi trong TCO.

### Diagram 3: Risk vs Control Quadrant

```mermaid
quadrantChart
    title Risk vs Control
    x-axis Low Control --> High Control
    y-axis Low Risk --> High Risk
    quadrant-1 Build: High Control, High Risk
    quadrant-2 Partner: Medium Control, Medium Risk
    quadrant-3 Buy: Low Control, Low Risk
    Build --> [0.9, 0.8]
    Buy --> [0.2, 0.3]
    Partner --> [0.6, 0.5]
```

**Đọc sơ đồ**: không có điểm nào ở "high control + low risk" — đó là ảo tưởng. Mọi option đều nằm trên **đường trade-off**. Câu hỏi đúng không phải "option nào tốt nhất" mà là **"risk nào tổ chức tôi sẵn sàng chịu?"**.

---

## PART 7 — Real-World Engineering

### Tình huống 1: E-commerce platform cần recommendation engine

- **Context**: Company 10M users, cần personalized recommendations để tăng conversion.
- **Build**: data science team 10 người, 12 tháng, $2M — sở hữu algorithm, differentiate theo domain data.
- **Buy**: AWS Personalize, 2 tháng, $500K/year — nhanh nhưng generic.
- **Partner**: collab với AI startup, co-develop, 6 tháng, $1M + revenue share.
- **Decision factors**: Recommendation có phải core differentiator? (E-commerce: *partially* — product selection mới là differentiator được nêu trong brief) Team có ML expertise? Time pressure?

### Tình huống 2: Banking app cần fraud detection

- **Context**: regulatory requirements cao, high compliance, audit định kỳ.
- **Build**: full control, custom rules, 18 tháng — nhưng bank có sẵn risk team.
- **Buy**: SaaS fraud solution, 2 tháng deploy, limited customization.
- **Partner**: joint venture với fintech specialist.
- **Decision**: compliance-heavy + domain expertise sẵn có → **Build hoặc Partner với strong governance**. Mua giải pháp chung chung rất khó chứng minh với auditor rằng model phù hợp rủi ro đặc thù của ngân hàng này.

### Tình huống 3: SaaS company cần billing system

- **Context**: non-core capability, commodity feature.
- **Build**: 6 tháng, $500K, ongoing maintenance (tax calculation, dunning, invoicing — mỏ lỗi bất tận).
- **Buy**: Stripe Billing, 2 tuần, 2.9% + $0.30 per transaction.
- **Decision**: non-core → **Buy**, focus engineering vào differentiators.

### Bài học production (đối chiếu thực tế)

- **Netflix build recommendation engine** — core differentiator, data độc quyền, không vendor nào bán được "algorithm trained on *your* taste graph".
- **Hầu hết công ty buy email service** — commodity; tự build SMTP infra là NIH syndrome cổ điển.
- **Spotify partnered with record labels** — content là strategic, nhưng không thể "buy" toàn bộ catalog với relationship; partnership chia sẻ risk.

> **Nguyên tắc**: *Core → Build, Commodity → Buy, Strategic-but-lacking-expertise → Partner.* Đây là heuristics, không phải luật — luôn kiểm chứng bằng TCO + risk assessment.

---

## PART 8 — Failure Scenarios

### Lỗi 1: Not Invented Here (NIH) Syndrome

- **Symptom**: Team luôn chọn build, bác bỏ mọi proven solution ("chúng ta viết giỏi hơn").
- **Consequence**: Waste resources, slower time-to-market, burnout.
- **Detection**: Audit decision history — bao nhiêu % quyết định là build? Tính opportunity cost của những project build bị hủy bỏ sau 6 tháng.
- **Fix**: Bắt buộc business case cho build vs buy — ai đề xuất build phải trình bày TCO và so sánh với vendor tương đương.

### Lỗi 2: Vendor Lock-in Trap

- **Symptom**: Buy without exit strategy — proprietary API, data export khó, contract auto-renew.
- **Consequence**: Price increases, feature gaps, migration pain (thường = project 12 tháng).
- **Detection**: Review contracts — clauses về data portability, price escalation, termination. Đánh giá switching cost định kỳ.
- **Fix**: Negotiate exit clauses, maintain **abstraction layer** (xem PART 10 Lab 3), multi-vendor strategy cho capability quan trọng.

### Lỗi 3: Partnership Misalignment

- **Symptom**: Partner without clear governance — hai công ty ưu tiên khác nhau, quyết định chậm, meeting nhiều nhưng không ra gì.
- **Consequence**: Conflicting priorities, missed deadlines, resentment.
- **Detection**: Regular partnership health checks — delivery velocity có giảm? Decision latency có tăng?
- **Fix**: Clear RACI, joint steering committee với quyền quyết định, **exit criteria** ký từ đầu.

### Lỗi 4: Underestimating Integration Cost

- **Symptom**: "Mua solution chỉ $50K" — nhưng integration, data mapping, custom workflow tốn $300K.
- **Consequence**: Total cost exceeds build; team overcommitted.
- **Detection**: Detailed integration assessment **trước** decision — đếm số touch points, estimate data transformation.
- **Fix**: Bắt buộc integration cost trong TCO calculation (code PART 3 đã include `integrationInitial`).

### Lỗi 5: Ignoring Strategic Importance

- **Symptom**: Buy core competency — mua recommendation engine, mua fraud model, mua "differentiating feature".
- **Consequence**: Lose competitive advantage; product trở nên commodity.
- **Detection**: Strategy alignment review định kỳ — feature nào khách hàng chọn bạn *vì* nó?
- **Fix**: Classify capabilities: **core vs context** (Hamel & Prahalad) — core build, context mua.

### Lỗi 6: Political Decision Making

- **Symptom**: Decision based on relationships ("sếp thân với sales vendor này"), not merit.
- **Consequence**: Suboptimal choice, resentment trong team, quyết định không ai defend khi khó khăn.
- **Detection**: Transparent decision process, documented criteria — có ai giải thích được *tại sao* option thắng không?
- **Fix**: Decision matrix (PART 3), stakeholder alignment workshop trước khi chấm điểm.

### Resource exhaustion scenarios

- **Build**: Team burnout từ overcommitment — 5 người phải vừa ship feature vừa build payment gateway.
- **Budget overrun from hidden costs** (Buy): license tăng 30% khi renewal, support tier bắt buộc upgrade.
- **Partner**: Coordination overhead consume resources — PM, legal, sync meetings eats 20% capacity.

### Data consistency issues

- **Build**: Full control, tự chịu consistency — nhưng cũng tự chịu mọi bug.
- **Buy**: Integration points tạo consistency challenges — dual-write, eventual consistency giữa system bạn và vendor.
- **Partner**: Shared data models, synchronization complexity — ai là source of truth?

---

## PART 9 — Engineering Trade-offs

### Bảng so sánh chính

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|----------|-----------|---------------|------------|-------------|------------------|-------------|
| **Build** | Full control, custom fit, IP ownership, no vendor dependency | High upfront cost, slow time-to-market, requires expertise, maintenance burden | High (phải build mọi thứ) | Optimized cho nhu cầu của bạn | High initial, moderate ongoing | Core competency, strategic differentiator, có expertise, cam kết dài hạn |
| **Buy** | Fast deployment, proven solution, vendor lo maintenance, lower initial cost | Limited customization, vendor lock-in risk, ongoing subscription, phụ thuộc roadmap | Low (chỉ integration) | Theo performance của vendor | Low initial, high ongoing | Commodity capability, non-core, time pressure, thiếu expertise |
| **Partner** | Shared risk, access to expertise, nhanh hơn build, control nhiều hơn buy | Governance overhead, alignment challenges, shared IP, coordination cost | Medium (joint development) | Joint optimization | Medium initial, shared ongoing | Strategic capability, cần expertise, cân bằng time/control, quan hệ dài hạn |

### Phân tích chi tiết

**Cost structure** (capex vs opex):
- Build: **CapEx heavy, OpEx moderate** — chi lớn đầu, sau đó duy trì.
- Buy: **CapEx light, OpEx heavy** — nhẹ đầu nhưng subscription mãi mãi (và thường tăng).
- Partner: **CapEx moderate, OpEx shared** — góp vốn chung, chia sẻ chi phí vận hành.

**Time horizon**:
- Build → long-term payoff (nếu sống đủ lâu).
- Buy → immediate value.
- Partner → medium-term value.

**Flexibility**:
- Build: maximum flexibility (nhưng flexibility có giá — mọi thay đổi là chi phí nội bộ).
- Buy: limited by vendor.
- Partner: negotiable nhưng constrained bởi đối tác.

**Risk profile** (không có option "zero risk"):
- Build: execution risk + opportunity cost (team làm cái này thì không làm cái kia).
- Buy: vendor risk (đóng cửa, bị mua, đổi pricing) + integration risk.
- Partner: relationship risk + alignment risk.

**Scalability**:
- Build: control scaling strategy.
- Buy: vendor's scaling limits apply (rate limits, tier pricing).
- Partner: joint scaling decisions — chậm hơn nhưng linh hoạt hơn buy.

### Reversibility — yếu tố thường bị bỏ quên

- Build: **rất khó đảo ngược** — code đã viết, team đã train.
- Buy: đảo ngược được nếu có exit strategy (data portability + abstraction layer).
- Partner: đảo ngược được nhưng tốn legal/process.

> **Principal-level insight**: Trong điều kiện bất định, ưu tiên quyết định **reversible** (two-way doors) — mua và partner thường reversible hơn build. Chỉ build khi bạn sẵn sàng sống với quyết định đó 5+ năm.

---

## PART 10 — Hands-on Labs

### Lab 1: Build vs Buy Decision for Authentication System

**Problem**: Startup cần authentication system cho SaaS product.

**Requirements**:
- Support OAuth2, SAML, MFA
- Handle 1M users
- Compliance: SOC2, GDPR
- Timeline: 3 tháng

**Starter code** (`auth-analysis.ts`):

```typescript
// auth-analysis.ts — Lab 1 Starter
// Chạy: npx ts-node auth-analysis.ts

interface AuthRequirement {
  users: number;
  timelineMonths: number;
  budget: number;
  compliance: string[];
  customFeatures: string[];
}

type Option = "build" | "buy" | "partner";

interface OptionAnalysis {
  option: Option;
  tco3y: number;
  risks: string[];
  fitsTimeline: boolean;
}

function calculateBuildCost(req: AuthRequirement): OptionAnalysis {
  // TODO Task 1a: 4 engineers × 6 tháng × $180K loaded + 3 năm maintenance 30% capacity
  // + compliance audit tự làm (mỗi certification ≈ $50K)
  throw new Error("Implement me");
}

function calculateBuyCost(req: AuthRequirement): OptionAnalysis {
  // TODO Task 1b: Auth0/Okta pricing theo MAU + integration $150K
  // + vendor mgmt $40K/năm + exit provision $100K
  // + kiểm tra customFeatures: feature nào vendor KHÔNG hỗ trợ → chi phí workaround
  throw new Error("Implement me");
}

function calculatePartnerCost(req: AuthRequirement): OptionAnalysis {
  // TODO Task 1c: identity provider partnership — co-investment + governance
  throw new Error("Implement me");
}

function analyzeAuthOptions(req: AuthRequirement) {
  const results = [calculateBuildCost(req), calculateBuyCost(req), calculatePartnerCost(req)];
  // TODO Task 2: sắp xếp theo TCO, gắn cờ risk
  // TODO Task 3: recommend() với justification viết bằng tiếng Việt
  return results;
}

// Scenario test
const startup: AuthRequirement = {
  users: 1_000_000,
  timelineMonths: 3,
  budget: 400_000,
  compliance: ["SOC2", "GDPR"],
  customFeatures: ["tenant-branded-login", "legacy-SAML-quirk"],
};

console.log(JSON.stringify(analyzeAuthOptions(startup), null, 2));
```

**Tasks**:
1. Tính TCO cho từng option (3 năm) — điền vào 3 hàm `calculate*`.
2. Đánh giá risk factors (liệt kê vào `risks[]`).
3. Recommend decision với justification.
4. Design migration plan nếu chọn sai (viết plan 1 trang).

**Test cases** (đối chiếu hành vi mong đợi):

| Scenario | Expected recommendation |
|----------|------------------------|
| Compliance nặng (SOC2+GDPR), timeline 3 tháng | Buy hoặc Partner (build không kịp audit) |
| Timeline 9 tháng, không cần custom feature | Buy (commodity, nhanh, rẻ) |
| Strategic differentiator + team có security expertise + timeline 12 tháng | Build |
| Custom feature nhiều mà vendor không hỗ trợ | Partner hoặc Build |

**Acceptance criteria**:
- [ ] TCO calculation chính xác theo mô hình chi phí đã nêu (có công thức trong code, không hardcode kết quả).
- [ ] Decision matrix hoàn chỉnh với risk assessment cho cả 3 option.
- [ ] Recommendation kèm justification trích dẫn đúng tiêu chí.
- [ ] Migration plan nêu được data export, timeline, cost.

**Extension**: Thêm scenario analysis cho growth trajectory khác nhau (100K → 10M users) và xem recommendation có đổi không.

---

### Lab 2: Partnership Governance Design

**Problem**: Two companies muốn co-develop AI recommendation engine.

**Requirements**:
- Company A: Domain expertise, customer data
- Company B: AI/ML expertise, infrastructure
- Joint investment: $5M over 2 years
- Cần governance model rõ ràng

**Tasks**:
1. **Design governance structure**: steering committee (mỗi bên mấy người? có tie-breaker không?), decision rights (ai quyết định gì? dùng RACI).
2. **Define IP ownership model**: background IP (mỗi bên mang vào) vs foreground IP (tạo ra trong dự án) — ai sở hữu? license ra sao?
3. **Create conflict resolution process**: escalation path, deadlock resolution (mediation → arbitration → termination).
4. **Design exit strategy**: performance milestones, IP license survives termination thế nào, data return.
5. **Build RACI matrix** cho tối thiểu 8 hoạt động: model training, data labeling, production deployment, security review, roadmap prioritization, hiring, pricing, customer support.

**Starter template** (`partnership-governance.md`):

```markdown
# Partnership Governance — [Company A] × [Company B]

## 1. Steering Committee
- Composition: ...
- Meeting cadence: ...
- Decision rights: ...

## 2. IP Model
- Background IP: ...
- Foreground IP: ...
- License grants: ...

## 3. RACI Matrix
| Activity | A-Eng | A-PM | B-ML | B-Infra | Joint SC |
|----------|-------|------|------|---------|----------|
| Model training | ... | ... | ... | ... | ... |
| (điền tiếp...) | | | | | |

## 4. Conflict Resolution
1. Working level (5 ngày làm việc)
2. Director escalation (10 ngày)
3. Mediation → Arbitration → Termination rights

## 5. Exit Criteria
- Milestones: ...
- Data/IP treatment on exit: ...
```

**Hints**: cân nhắc decision speed (quá nhiều approval → chậm), deadlock (vote 50/50 thì sao?), IP licensing (partner có dùng được model cho khách hàng khác không?).

**Acceptance criteria**:
- [ ] Governance model rõ ràng — mỗi loại quyết định có đúng một owner.
- [ ] IP rights defined cho cả background và foreground IP.
- [ ] Exit criteria specific — đo lường được, không mơ hồ ("if things go badly").
- [ ] RACI phủ ít nhất 8 hoạt động, không có activity với nhiều "A" (accountable).

**Extension**: Design incentive alignment mechanism — làm sao cả hai bên đều thắng khi dự án thắng (revenue share, equity, exclusivity).

---

### Lab 3: Technology Radar for Build/Buy Decisions

**Problem**: Create technology radar cho 20 capabilities trong company.

**Requirements**:
- Classify mỗi capability: Core, Supporting, Peripheral
- Recommend: Build, Buy, Partner, hoặc Maintain (đang build rồi — giữ nguyên hay migrate?)
- Prioritize theo strategic importance

**Tasks**:
1. **Inventory 20 capabilities** — gợi ý: payment, auth, search, analytics, email, CDN, CI/CD, monitoring, recommendation, fraud detection, chatbot, CMS, data warehouse, feature flags, A/B testing, admin panel, mobile SDK, ML training, reporting, video streaming.
2. **Classify strategic importance**: Core (differentiator) / Supporting (cần nhưng không unique) / Peripheral (commodity).
3. **Assess current state**: capability này hiện đang build/buy/partner?
4. **Recommend optimal approach** — dùng decision flow từ PART 6 Diagram 1.
5. **Create migration roadmap**: capability nào cần đổi approach trước, dependency giữa các migration.

**Starter code** (`tech-radar.ts`):

```typescript
// tech-radar.ts — Lab 3 Starter
// Chạy: npx ts-node tech-radar.ts

type Importance = "core" | "supporting" | "peripheral";
type Approach = "build" | "buy" | "partner" | "maintain";
type CurrentState = "build" | "buy" | "partner" | "none";

interface Capability {
  name: string;
  importance: Importance;
  current: CurrentState;
  teamExpertise: "low" | "medium" | "high";
  timeToMarketMonths: number;
}

interface Recommendation {
  capability: string;
  recommended: Approach;
  rationale: string;
  migrationNeeded: boolean;
}

function recommend(c: Capability): Recommendation {
  // TODO: áp dụng decision flow:
  // core + expertise cao + đủ thời gian → build/maintain
  // peripheral → buy
  // core + thiếu expertise → partner
  // current khác recommended → migrationNeeded = true
  throw new Error("Implement me");
}

const radar: Capability[] = [
  { name: "payment", importance: "supporting", current: "none", teamExpertise: "low", timeToMarketMonths: 6 },
  { name: "recommendation", importance: "core", current: "none", teamExpertise: "medium", timeToMarketMonths: 12 },
  // TODO: thêm 18 capabilities nữa
];

const results = radar.map(recommend);
console.table(results);
```

**Test cases**:

| Capability | importance | expertise | Expected |
|-----------|-----------|-----------|----------|
| Recommendation engine | core | medium | Partner hoặc Build |
| Email delivery | peripheral | low | Buy |
| Core pricing engine | core | high | Build/Maintain |
| Feature flags | supporting | low | Buy |

**Acceptance criteria**:
- [ ] 20 capabilities được classify đầy đủ.
- [ ] Recommendations justified theo decision flow — không phải gut feeling.
- [ ] Migration roadmap realistic (có dependency, có thứ tự, có effort estimate).
- [ ] Mỗi recommendation trace ngược được về một tiêu chí trong decision matrix.

**Extension**: Thêm cost-benefit analysis cho từng recommendation — TCO 3 năm cho approach hiện tại vs approach đề xuất.

---

## PART 11 — Staff Engineer Perspective

### Senior Engineer cần gì?

- Hiểu trade-offs cơ bản của build/buy/partner.
- **Execute** decision framework đã có (không phải tạo mới).
- Analyze technical feasibility: option này *có* khả thi về mặt kỹ thuật không?
- Estimate effort và cost — số liệu đủ chắc để xếp hạng.
- Identify integration challenges — điểm chết thường nằm ở ranh giới giữa systems.

### Staff Engineer cần sâu hơn ở đâu?

- **Lead cross-functional decision process** — không chỉ phân tích kỹ thuật mà điều phối Product, Finance, Legal cùng ra quyết định.
- Balance technical and business factors — điểm kỹ thuật cao không thắng nếu business case yếu.
- **Navigate organizational politics** — quyết định có người thua; Staff phải xử lý được việc đó mà không phá vỡ relationship.
- Design governance models — đặc biệt cho partnership và vendor management.
- Architect for flexibility: **abstraction layers, contract-first integration, data portability** — biến quyết định buy thành reversible.
- Build decision frameworks cho team — để cấp dưới ra quyết định nhất quán mà không cần bạn phê từng cái.

### Principal Engineer quan tâm gì?

- **Portfolio approach**: toàn bộ capability của công ty nên được phân bố thế nào giữa build/buy/partner? (Không phải quyết định lẻ — mà là portfolio cân bằng.)
- Long-term strategic positioning: 3–5 năm nữa capability nào sẽ thành core?
- Ecosystem play: khi nào partner vs compete? Platform strategy — build platform, buy peripherals.
- **M&A considerations**: đôi khi "buy" nghĩa là mua cả công ty — quyết định scale khác hẳn.
- Industry influence: set standards vs follow standards.
- Multi-year technology roadmap alignment — mọi build/buy decision phải nhất quán với roadmap từ Lesson 46.

### Quyết định kiến trúc (architecture decisions phục vụ reversibility)

- Design **abstraction layers** để giảm vendor lock-in (interface trước implementation).
- Create **capability classification framework** — core/supporting/peripheral là framework chuẩn của tổ chức.
- Establish decision governance process — ai được quyết, với bằng chứng gì.
- Build reusable evaluation templates — không phải mỗi lần ngồi vẽ lại từ đầu.
- **Design for reversibility** — keep options open chừng nào còn rẻ để giữ.

### Ảnh hưởng đa-team

| Team | Ảnh hưởng của quyết định |
|------|---------------------------|
| Engineering | Skill development, maintenance burden, on-call load |
| Product | Time-to-market, feature velocity, roadmap commitment |
| Finance | Cost structure (capex vs opex), cash flow, renewal exposure |
| Legal | Compliance, contracts, IP ownership, data processing agreements |
| Sales | Competitive positioning, pricing, "built-in-house" marketing claims |
| Operations | Support model, monitoring, SLAs, incident ownership |

### Trade-offs tổ chức

- **Centralized vs decentralized decisions**: centralize consistency nhưng bottleneck; decentralize speed nhưng mỗi team tự phát minh wheel.
- **Speed vs thoroughness**: deadline ngắn → quyết định nhanh với dữ liệu ít hơn.
- **Innovation vs efficiency**: build để học vs buy để ship.
- **Control vs flexibility**.
- **Short-term vs long-term**.
- **Standardization vs customization**: một vendor chuẩn cho cả công ty vs best-of-breed mỗi team một cái.

### Case study Principal: Quyết định payment orchestration đa-team (fintech 180 người)

Đây là case study Principal *thực sự* — không phải phân tích kỹ thuật lẻ, mà là một quyết định liên quan 5 team với xung đột ưu tiên phải resolve trước khi ship. Capability giống hệt scenario ở PART 3 (`payment-processing`), nên bạn đối chiếu được số liệu.

#### Scenario

- **Company**: PayFlow (fintech Series B, 180 người) — đang mở rộng từ wallet sang thẻ tín dụng nội địa.
- **Capability cần quyết định**: payment orchestration + card issuing integration (PCI-DSS scope).
- **Ràng buộc**: Product cam kết launch thẻ với merchant lớn vào **tháng 6**; team payment chỉ có **5 kỹ sư** (expertise medium); budget **$500K**; compliance bắt buộc PCI-DSS + GDPR (đúng inputs PART 3).
- **Câu hỏi**: Build hệ thống nội bộ, Buy một payment platform, hay Partner với PSP (payment service provider) để cùng phát triển?

#### Các team liên quan

| Team | Ưu tiên của họ | Nỗi sợ |
|------|----------------|--------|
| **Product (Payments squad)** | Ship thẻ đúng tháng 6, feature parity với đối thủ | Trượt roadmap → mất merchant chiến lược |
| **Engineering (Platform + Payments)** | Kiến trúc sạch, không lock-in, team 5 người không burnout | Build dở dang → maintenance debt vô hạn (xem Lesson 49) |
| **Finance** | OpEx thay vì CapEx (cash flow quý này đóng băng capex), TCO minh bạch 3 năm | Surprise cost khi renewal / exit |
| **Legal & Compliance** | Audit trail PCI-DSS, DPA rõ ràng, IP ownership không mơ hồ | Shared-responsibility model bị hiểu sai → lỗi compliance |
| **Sales / Marketing** | Câu chuyện "bank-grade, tự xây trong nhà" để bán enterprise | Bị đối thủ nói "chỉ là wrapper quanh vendor" |

#### Xung đột ưu tiên cụ thể

1. **Product ↔ Engineering**: Product muốn "build để control" nhưng PART 3 cho thấy build với 5 kỹ sư + deadline 6 tháng = TCO **$1,890,000** và time-to-market score chỉ 4/10 (build luôn cần ít nhất ~2× deadline). Engineering nói thẳng: "5 người không thể vừa build payment core vừa giữ on-call thẻ."
2. **Finance ↔ Engineering**: Finance ép mua vì OpEx nhẹ cash flow (BUY TCO **$730,000**), nhưng BUY score bị phạt nặng ở strategicImportance (2/10) — mua core competency = bán đi lợi thế khác biệt. Engineering phản bác đúng: chi phí thấp nhất không phải quyết định đúng nhất.
3. **Sales ↔ Legal**: Sales muốn claim "in-house payment stack" trong pitch deck; Legal cảnh báo nếu thực tế là mua/partner thì claim đó = misrepresentation + vendor DPA không được marketing né. Đây là xung đột *không giải được bằng kỹ thuật* — phải resolve bằng ngôn ngữ và governance.

#### Cách resolve (Principal-led process)

1. **Chạy framework trước khi họp**: DecisionMatrix (PART 3) cho `PARTNER 5.55` > `BUILD 5.45` > `BUY 4.8` — số liệu công khai, ai cũng thấy cùng một kết quả, giảm political argument.
2. **Kiểm tra sensitivity trước khi chốt**: xoay trọng số ±0.1 (PART 5) — nếu recommendation đổi với thay đổi nhỏ thì quyết định *mong manh*, cần thu thập thêm dữ liệu thay vì tin vào điểm số. Trong case này: đổi `timePressureMonths` lên 12 → build có thể thắng; đổi `strategicImportance` xuống low → buy thắng đậm. Tức là recommendation phụ thuộc mạnh vào 2 giả định: (a) deadline 6 tháng là thật, (b) payment là core. Cả hai được validate bằng roadmap Lesson 46 và merchant contract — không phải bằng cảm tính.
3. **RFC 1 trang, không họp marathon**: design doc 1 trang (template ở dưới) circulating 5 ngày làm việc; mỗi team phản hồi bằng comment viết, không phải meeting. Meeting chỉ còn 45 phút để chốt điểm còn tranh cãi.
4. **Split capability thay vì winner-take-all**: *orchestration layer + PSP integration* → **Partner** (co-investment $400K + governance); *risk rules engine nội bộ* → **Build** (đúng core differentiator, team 5 người làm phần này là đủ). Đây là quyết định Principal điển hình: không chọn 1 trong 3 — phân mảnh capability theo strategic value.
5. **Resolve xung đột Sales ↔ Legal bằng artifact, không bằng thẩm quyền**: sửa claim trong pitch thành "orchestrated in-house risk rules on certified partner rails" — Legal duyệt, Sales giữ được câu chuyện enterprise. Bài học Lesson 45: artifact tốt hơn mệnh lệnh.
6. **Governance bằng RACI từ Lab 2**: steering committee 1 người mỗi team, exit clause ghi ngay trong hợp đồng partner, review định kỳ 6 tháng.

#### Kết quả (số liệu, không phải cảm nhận)

| Chỉ số | Build (nếu chọn) | Partner (đã chọn) | Chênh lệch |
|--------|-------------------|-------------------|------------|
| TCO 3 năm (PART 3) | $1,890,000 | $760,000 | **−$1,130,000** partner thắng |
| Weighted score | 5.45 | 5.55 | Sít sao — quyết định mong manh, phải kèm sensitivity |
| Time-to-launch | ~12+ tháng (build với 5 eng) | 6 tháng (đúng cam kết) | Merchant chiến lược giữ lại được |
| PCI-DSS audit | Tự lo toàn bộ evidence | Vendor evidence + custom control mapping | Pass tháng 8, không trượt audit |
| Engineering capacity | 5 eng × 12 tháng trên payment core | 3 eng partner liaison + 2 eng risk engine | 2 eng-months rảnh cho fraud rules (core khác biệt) |
| Reversibility | Rất khó đảo (build) | Đảo được nếu có exit clause + abstraction layer | Two-way door vs one-way door |

> **Bài học Principal từ case này**: Trong scenario này, **build không bao giờ thắng về chi phí thuần** — bạn đang *mua control/IP* với premium ~$1.13M so với partner. Câu hỏi Principal đúng không phải "option nào rẻ nhất" mà là: *"control đó worth $1.13M không, và team 5 người có carry được gánh nặng đó không?"* Câu trả lời qua sensitivity: recommendation sít sao (5.55 vs 5.45) → phải ghi rõ assumptions và đặt lịch revisit 6 tháng, không phải "đã chốt rồi quên".

#### Cost of Delay — phân tích

Principal không chỉ so sánh TCO — phải tính **chi phí của việc trễ**. Merchant chiến lược cam kết launch tháng 6 mang lại **$2.4M ARR** (annual recurring revenue). Mỗi tháng trễ = mất $200K revenue + risk merchant chuyển sang đối thủ.

| Option | Time-to-launch | Revenue mất (tháng trễ × $200K) | TCO 3y + Cost of Delay |
|--------|----------------|--------------------------------|------------------------|
| Build | 12+ tháng (trễ 6 tháng) | $1,200,000 | **$3,090,000** ($1.89M TCO + $1.2M delay) |
| Buy | 2 tháng (sớm 4 tháng) | $0 (launch đúng hạn) | **$730,000** |
| Partner | 6 tháng (đúng hạn) | $0 | **$760,000** |

**Đọc bảng**: Khi include cost of delay, Build trở nên *catastrophic* — $3.09M tổng chi phí, gấp 4× Partner. Đây là lý do Principal phải nhìn beyond TCO: **time-to-market không chỉ là "score trong decision matrix" mà là revenue thật**. Buy và Partner đều launch đúng hạn → cost of delay = 0. Partner thắng vì giữ được strategic control (score 5.55 vs 4.8 của Buy) mà không chịu delay penalty.

> **Công thức Cost of Delay**: `Cost of Delay = (Revenue per month) × (Months delayed)`. Nếu không có revenue trực tiếp, dùng *opportunity cost*: feature nào bị block vì team bận build cái này? Tính bằng engineering hours × loaded cost. Luôn include vào business case — nếu không, decision matrix chỉ nhìn chi phí mà bỏ qua giá trị thời gian.

#### Outcome metrics — thực tế sau 6 tháng

Design doc template có mục "Success metrics" — nhưng Principal phải *track thật* và so sánh với hypothesis ban đầu. Đây là metrics từ case PayFlow sau 6 tháng (tháng 12 review):

| Metric | Target (tháng 6) | Actual (tháng 12) | Verdict |
|--------|------------------|-------------------|---------|
| Time-to-launch thẻ | 6 tháng (tháng 6) | 6 tháng (launch đúng hạn) | **Pass** |
| Merchant strategic ký hợp đồng | 1 merchant lớn | 1 merchant + 2 merchant nhỏ (upsell) | **Exceed** |
| PCI-DSS audit pass | Pass lần đầu | Pass tháng 8 (không cần re-audit) | **Pass** |
| Engineering capacity cho fraud rules | 2 eng-months | 2.5 eng-months (partner liaison chỉ cần 2.5 eng thay vì 3) | **Exceed** |
| Partner governance overhead | <10% capacity | 8% capacity (steering committee 2h/tuần) | **Pass** |
| TCO thực tế vs estimate | $760K (3y) | $740K (3y projection) — thấp hơn nhờ vendor discount năm 2 | **Pass** |

**Đọc metrics**: 6/6 metrics pass hoặc exceed → quyết định Partner là *đúng*. Nhưng Principal không dừng ở "pass" — phải hỏi: **giả định nào đã giúp ta đúng?** (1) Deadline 6 tháng là thật (merchant contract ký rồi); (2) Payment là core differentiator (risk rules engine tự build tạo lợi thế); (3) Partner governance overhead <10% (thực tế 8%). Nếu bất kỳ giả định nào sai → decision quality = luck, không phải skill.

> **Principal habit: Revisit ritual**: 6 tháng sau quyết định, Principal tổ chức 30-minute review: (1) Mở design doc 1 trang, (2) So sánh target vs actual cho từng metric, (3) Hỏi "giả định nào sai?" — nếu có → cập nhật ADR, đặt lịch revisit 3 tháng; nếu không → close decision, log vào "decision quality" dashboard. Đây là cách build organizational learning, không chỉ decision making.

### Portfolio view — phân bổ capability toàn công ty

Principal không chỉ quyết định lẻ — phải nhìn **toàn bộ capability portfolio** và đảm bảo cân bằng. Đây là ví dụ từ PayFlow sau khi quyết định payment orchestration:

| Capability | Importance | Approach | TCO 3y | % Portfolio |
|------------|-----------|----------|--------|-------------|
| Payment orchestration | Core | Partner | $760K | 12% |
| Risk rules engine | Core | Build | $480K | 8% |
| Fraud detection | Core | Build | $1.2M | 18% |
| Authentication | Supporting | Buy (Auth0) | $320K | 5% |
| Email delivery | Peripheral | Buy (SendGrid) | $180K | 3% |
| Analytics dashboard | Supporting | Buy (Mixpanel) | $240K | 4% |
| Customer support chatbot | Peripheral | Buy (Intercom) | $200K | 3% |
| Compliance reporting | Supporting | Partner | $380K | 6% |
| Mobile app framework | Supporting | Buy (React Native) | $150K | 2% |
| Data warehouse | Supporting | Buy (Snowflake) | $420K | 7% |
| CI/CD pipeline | Peripheral | Buy (GitHub Actions) | $120K | 2% |
| Monitoring | Supporting | Buy (Datadog) | $300K | 5% |
| **Tổng** | — | — | **$6.25M** | 100% |

**Đọc portfolio**:
- **Core (38% TCO)**: 3 capability → 2 Build + 1 Partner. Đây là differentiator — không compromise.
- **Supporting (32% TCO)**: 6 capability → tất cả Buy hoặc Partner. Không build supporting capability — waste resource.
- **Peripheral (15% TCO)**: 3 capability → tất cả Buy. Commodity, không值得 đầu tư.
- **Unallocated (15%)**: Reserve cho emerging tech (Lesson 48) và unexpected opportunities.

> **Portfolio balance rule**: Nếu **>50% TCO nằm ở Peripheral/Supporting** → công ty đang waste money vào commodity. Nếu **<20% TCO nằm ở Core** → không đủ đầu tư vào differentiator. PayFlow ở 38% Core → healthy. Rebalance mỗi năm cùng với roadmap review (Lesson 46).

### Org governance metrics — đo lường chất lượng quyết định

Principal không chỉ track outcome của 1 quyết định — phải đo **health của decision process** toàn tổ chức. Đây là metrics PayFlow track hàng quý:

| Metric | Definition | Target | Actual (Q4 2026) |
|--------|-----------|--------|------------------|
| Decision velocity | Trung bình thời gian từ Gate 0 → Gate 3 | <10 ngày làm việc | 8.5 ngày |
| Decision quality | % quyết định pass 6-month revisit (metrics đạt target) | >80% | 85% (17/20 decisions) |
| Reversal rate | % quyết định phải đảo ngược trong 12 tháng | <10% | 5% (1/20 decisions) |
| RFC completion rate | % RFC có đủ 9 mục trong design doc | 100% | 92% (23/25 RFCs — 2 cái thiếu sensitivity) |
| Cross-functional participation | % RFC có ≥1 reviewer từ mỗi team bị ảnh hưởng | 100% | 88% (22/25 — 3 cái chỉ có Eng + Product) |
| Decision debt | Số quyết định "deferred" quá 3 tháng không revisit | 0 | 2 (đã đặt lịch revisit Q1 2027) |

**Đọc metrics**:
- **Decision velocity 8.5 ngày** → process không bottleneck. Nếu >15 ngày → Gate 2 (alignment) đang stuck, cần facilitator training.
- **Decision quality 85%** → 3 decisions fail metrics → phải hỏi "giả định nào sai?" và update framework. Đây là organizational learning.
- **Reversal rate 5%** → healthy. Nếu >20% → decision process quá vội, cần Gate 1 (evidence) mạnh hơn.
- **RFC completion 92%** → 2 RFC thiếu sensitivity → author chưa đủ discipline. Cần training hoặc template enforcement.
- **Cross-functional 88%** → 3 RFC chỉ có Eng + Product → Finance/Legal không được consult. Risk cao — có thể phát hiện ra sau 6 tháng.
- **Decision debt 2** → chấp nhận được, nhưng phải revisit đúng hạn. Nếu >5 → process breakdown, cần Principal intervention.

> **Principal responsibility**: Principal không chỉ *ra quyết định* mà phải *thiết kế process* để tổ chức ra quyết định tốt. Track 6 metrics trên hàng quý, prezent ở engineering all-hands, và dùng data để justify investment vào decision infrastructure (tooling, training, facilitation). Nếu decision quality <80% → đầu tư vào Gate 1 (evidence gathering); nếu velocity >15 ngày → đầu tư vào Gate 2 (alignment facilitation).

### Phân tích tài chính cho quyết định chiến lược (TCO / ROI / sensitivity)

Principal không chỉ đọc điểm weighted — phải đọc *tiền* và *độ mong manh* của quyết định. Số liệu dưới đây lấy từ code PART 3 (scenario payment-processing), nên bạn tự chạy lại được.

#### Bảng TCO 3 năm (số thật từ PART 3)

| Thành phần | Build | Buy | Partner |
|------------|-------|-----|---------|
| Initial (dev / integration / co-invest) | $900,000 (5 eng × 12 tháng × $180K) | $250,000 (integration $150K + exit provision $100K) | $520,000 (co-invest $400K + integration $120K) |
| Ongoing / năm | $330,000 (30% capacity bảo trì $270K + infra $60K) | $160,000 (license $120K + vendor mgmt $40K) | $80,000 (governance steering committee) |
| **TCO 3 năm** | **$1,890,000** | **$730,000** | **$760,000** |
| Weighted score | 5.45 | 4.80 | 5.55 (recommended) |
| Reversibility premium | Rất khó đảo | Đảo được (exit provision đã tính $100K) | Đảo được nhưng tốn legal/process |

**Đọc bảng**: Build đắt hơn Partner **$1.13M** và đắt hơn Buy **$1.16M** trong 3 năm — và trong model này (5 eng duy trì 30% capacity), build *không bao giờ* hòa vốn so với partner vì chi phí ongoing của build ($330K/năm) luôn lớn hơn ongoing của partner ($80K/năm). Break-even build-vs-partner chỉ xảy ra nếu team build thu nhỏ đáng kể sau năm đầu (ví dụ 1 eng bảo trì → $120K/năm) *và* sống đủ lâu — nhưng ngay cả vậy, vốn đầu tư $900K vẫn nằm dưới nước nhiều năm. **Kết luận Principal: trong capability strategic + team mỏng, "build" là quyết định mua control, không phải quyết định tiết kiệm tiền.**

#### Sensitivity analysis — quyết định mong manh hay chắc chắn?

Sensitivity không phải bài tập học thuật; nó trả lời: *"nếu một giả định sai, recommendation có đổi không?"*

| Trục xoay | Thay đổi | Recommendation sau khi xoay | Hệ quả |
|-----------|----------|----------------------------|--------|
| Weights | `timeToMarket` 0.20 → 0.40, `strategicImportance` 0.25 → 0.15 | Build có thể vượt Partner (build được điểm 9 ở control, 4 ở time nhưng weight time tăng) | Mong manh — deadline pressure đang "kéo" kết quả |
| Inputs | `timePressureMonths` 6 → 12 | Build thắng (đủ thời gian, score timeToMarket build lên 7) | Kết quả phụ thuộc cam kết merchant — phải verify contract, không phải roadmap nội bộ |
| Inputs | `strategicImportance` high → low | Buy thắng đậm (score strategicImportance buy lên 8) | Nếu payment không phải differentiator thật → mua ngay, khỏi phân tích dài |
| TCO inputs | loadedCostPerEngineer $180K → $220K (thị trường tăng) | Build đắt thêm ~$240K/3y → khoảng cách Partner nới rộng | Chi phí lao động là driver chính của build TCO — không phải infra |
| Hidden cost | Quên tính integration + exit provision (mặc định nhiều team) | Buy "trông" rẻ hơn thực tế ~$250K | Đây là lỗi cổ điển — code PART 3 đã bắt, nhưng slide Excel thì không |

> **Quy tắc sensitivity cho Principal**: Nếu recommendation **đổi** khi xoay một giả định hợp lý (±0.1 weight, ±3 tháng deadline) → **quyết định mong manh**. Đừng tin điểm số; thu thập thêm dữ liệu (validate merchant contract, đo capacity team thật, lấy 2 báo giá vendor) rồi chốt. Nếu recommendation **không đổi** trên mọi trục → quyết định chắc chắn, tiến hành ngay, ghi assumptions vào ADR.

#### Liên kết L46 & L49 — ROI trên toàn portfolio, không chỉ 1 quyết định

- **Lesson 46 (roadmap)**: mọi build/buy decision phải gắn với một *outcome metric* từ outcome-based roadmap. Partner payment orchestration ở case study trên = initiative với targetMetric "time-to-launch thẻ" + hypothesis "PSP integration nhanh hơn tự build với cùng compliance". Không có metric → không có cách chứng minh quyết định đúng sau 6 tháng.
- **Lesson 49 (tech debt)**: nếu chọn Build và sau đó gãy timeline → debt interest tích lũy. Ưu tiên trả nợ bằng công thức đã có: `ROI = (interestHoursPerSprint × blastRadius) / principalHours`. Ví dụ: build payment core trễ 3 tháng → mỗi sprint tốn 40 giờ firefighting (interest), blastRadius=5 (ảnh hưởng 5 team), principal trả hết = 160 giờ → ROI = (40×5)/160 = 1.25 → trả nợ trước mọi feature mới.
- **TCO không phải con số tĩnh**: license vendor tăng 10%/năm, team build tăng lương 8%/năm — sensitivity trên TCO (xoay % tăng theo năm) quan trọng không kém xoay weights. Revisit TCO định kỳ 6 tháng, cùng nhịp với roadmap review L46.

### Template: Design doc 1 trang (cho mọi quyết định build/buy/partner)

Principal không họp marathon — circulate doc 1 trang, review bằng comment viết, meeting chỉ để chốt điểm còn tranh cãi. Dùng đúng template này cho mọi quyết định có impact đa-team (dán vào PR/Confluence/Notion):

```markdown
# Design Doc — [Tên capability] | RFC-2026-NN
Author: [Tên]  ·  Date: [YYYY-MM-DD]  ·  Status: Draft → Review → Approved/Rejected
Decision type: Build / Buy / Partner / Defer   ·  Impact: [1 team / N teams / company-wide]

## TL;DR (3 câu — đọc 10 giây)
1. [Khuyến nghị]: Build / Buy / Partner vì [1 lý do mạnh nhất].
2. [Trade-off chấp nhận]: đổi [control/speed/cost] lấy [ngược lại].
3. [Điều kiện chốt]: nếu [assumption X] sai → reopen decision.

## 1. Context & Problem (2–3 câu)
[Đang xảy ra gì? Ai bị ảnh hưởng? Deadline thật sự là khi nào — verify bằng contract, không phải roadmap nội bộ.]

## 2. Goals / Non-goals
- Goals: [2–3 cái, đo được]
- Non-goals: [2–3 cái "không làm trong quyết định này" — chặn scope creep]

## 3. Options considered (bảng — số từ DecisionMatrix PART 3)
| Option | TCO 3y | Weighted score | Time-to-launch | Reversibility | Key risk |
|--------|--------|----------------|----------------|---------------|----------|
| Build  | $X     | X.XX           | X tháng        | Hard          | ...      |
| Buy    | $X     | X.XX           | X tháng        | Easy (exit $Y)| ...      |
| Partner| $X     | X.XX           | X tháng        | Medium        | ...      |

## 4. Recommendation + trade-off accepted
[Chọn option nào, chấp nhận mất gì, tại sao mất cái đó accept được]

## 5. Sensitivity (buộc điền — nếu trống = quyết định chưa chín)
- Recommendation có đổi khi weight ±0.1 không? [Có / Không — nếu Có: ghi trục nào]
- Recommendation có đổi khi deadline ±3 tháng không? [Có / Không]
- Assumption dễ sai nhất: [1 câu] → Cách verify: [1 hành động cụ thể trước khi chốt]

## 6. Risks & mitigations (tối đa 4 dòng)
| Risk | Likelihood | Impact | Mitigation (có owner) |
|------|-----------|--------|----------------------|
| ...  | H/M/L     | H/M/L  | [Tên] — [hành động]  |

## 7. Success metrics (2–3 chỉ số + owner + deadline)
- [metric] = [target] trước [date], owner: [tên]
- (Gắn với outcome-based roadmap Lesson 46 — không có metric = không chứng minh được quyết định đúng)

## 8. Reversibility / exit plan (1–2 câu)
[Nếu sai thì đảo bằng cách nào? Data portability? Abstraction layer? Exit clause trong hợp đồng?]

## 9. Open questions (nếu không có: "None")
- ...

## Approvals (ai sign = ai chịu consequence)
Product: ____  ·  Finance: ____  ·  Legal: ____  ·  Eng lead: ____
Decision meeting: [ngày] · Facilitator ≠ Author (người viết doc không chair meeting chốt)
```

*Quy tắc: doc ≤ 1 trang A4 (khoảng 400–600 từ). Quá 1 trang = chưa rõ mình đang quyết định gì — cắt bớt trước khi circulate.*

### Template: RFC checklist cho quyết định build/buy/partner

Checklist này là "definition of done" cho một RFC — không đủ checkbox thì chưa được chốt. Principal dùng để review team, Staff dùng để tự đánh giá trước khi escalate.

```markdown
# RFC Checklist — [Tên quyết định]
Trạng thái: [ ] Draft  [ ] In review  [ ] Decided  [ ] Logged to ADR

## Trước khi circulate (Author)
[ ] Design doc 1 trang đã điền đủ 9 mục (template bên trên) — không có ô trống ngoài Open questions
[ ] DecisionMatrix / TCO đã chạy bằng số thật (không phải "ước tính trong đầu")
[ ] Hidden costs đã include: integration, vendor management, exit provision, compliance evidence
[ ] Sensitivity đã chạy (≥2 trục) — nếu recommendation đổi → ghi rõ assumption cần verify, KHÔNG circulate để "vote"
[ ] Non-goals ghi rõ — chặn scope creep vào RFC
[ ] Success metrics có owner + deadline
[ ] Exit / reversibility strategy có 1 câu cụ thể (không phải "sẽ tính sau")

## Review window (3–5 ngày làm việc, comment viết — không họp)
[ ] Ít nhất 1 reviewer từ MỌI team bị ảnh hưởng (Engineering, Product, Finance, Legal — thêm Sales/Operations nếu có)
[ ] Mỗi reviewer trả lời đúng 3 câu: (1) giả định nào bạn không tin? (2) risk nào bạn thấy mà author không? (3) approve / request change / block?
[ ] Blocker = phải có alternative proposal kèm số, không phải chỉ phản đối
[ ] Silent ≠ approve — sau review window, không comment = coi như đã đọc

## Decision meeting (chỉ 45 phút, facilitator ≠ author)
[ ] Mở bằng TL;DR doc, không phải slide
[ ] Chỉ thảo luận các điểm còn tranh cãi sau comment round
[ ] Quyết định ghi ngay vào doc: Approved / Rejected / Defer + lý do 1 câu
[ ] Nếu Defer: đặt ngày revisit + điều kiện reopen (assumption nào sai thì mở lại)
[ ] Không có "để đó suy nghĩ thêm" — phải có owner cho hành động tiếp theo

## Sau khi quyết định (trong 1 tuần)
[ ] ADR / decision register cập nhật (Lesson 46: decision log là artifact influence)
[ ] Success metrics được track ở đâu — ai xem, khi nào review (đúng nhịp roadmap review)
[ ] RACI implementation đã assign (dùng template Lab 2 nếu là partnership)
[ ] Nếu Build: debt register Lesson 49 mở entry cho maintenance capacity (10–20%)
[ ] Revisit date đặt trong calendar: 6 tháng — "quyết định này còn đúng không với dữ liệu mới?"
```

### Decision framework: 4 gate cho quyết định đa-team

Thay vì bullet chung chung "lead cross-functional process" — đây là quy trình cụ thể Principal thiết kế cho tổ chức. Mỗi gate có exit criterion; không qua gate thì không được sang gate sau (trừ khi reversible + cheap → gate 0 cho qua ngay).

| Gate | Câu hỏi gate | Artifact bắt buộc | Exit criterion | Thời gian |
|------|--------------|--------------------|----------------|-----------|
| **Gate 0 — Qualify** | Đây có phải quyết định thật sự không? (reversible + cheap → just do) | 1 câu: "Nếu sai thì đảo được không, và đảo tốn bao nhiêu?" | Nếu reversible & cost đảo < 1 sprint → **Proceed without RFC**; ngược lại → Gate 1 | 30 phút |
| **Gate 1 — Evidence** | Số liệu có đủ để xếp hạng options không? | Design doc 1 trang + DecisionMatrix (TCO, scores) + sensitivity ≥2 trục | Mọi hidden cost đã include; sensitivity đã chạy; assumptions dễ sai đã list cách verify | 2–3 ngày (author) |
| **Gate 2 — Alignment** | Mọi team ảnh hưởng đã đọc và phản hồi bằng văn bản chưa? | RFC checklist đã hoàn thành review window; comment round ≥1 người/team | Không còn blocker; nếu còn → either revise doc (quay Gate 1) hoặc escalate với alternative proposal | 3–5 ngày |
| **Gate 3 — Commit & Log** | Quyết định đã được ghi và có cách chứng minh nó đúng sau 6 tháng chưa? | ADR/decision log entry + success metrics (owner, deadline) + revisit date 6 tháng | Metric đã track ở dashboard; revisit date trong calendar của mọi approver | 1 tuần sau decision |

> **Cách dùng framework này**: Senior chạy Gate 0–1 (đủ evidence để propose). Staff điều phối Gate 2 (alignment đa-team, xử lý conflict bằng artifact). Principal chịu trách nhiệm Gate 3 (commit + log + revisit) và thiết kế framework này cho tổ chức — để cấp dưới ra quyết định nhất quán mà không cần bạn phê từng cái. Bài tập: với case study payment orchestration ở trên, tự đánh dấu case đã qua gate nào và gate nào còn khuyết — đó là cách self-check depth Principal của bạn.

---

## PART 12 — Knowledge Assessment

> **Lưu ý**: Không có đáp án ở đây — tự suy nghĩ trước, rồi đối chiếu với PART 3/4/9 của bài.

### 5 câu hiểu biết

1. Phân biệt Build, Buy, Partner theo 3 tiêu chí: cost, control, time.
2. Giải thích Total Cost of Ownership và tại sao quan trọng hơn upfront cost.
3. Liệt kê 3 hidden costs khi buy solution.
4. Mô tả Not Invented Here syndrome và cách tránh.
5. Giải thích sự khác nhau giữa strategic importance và operational necessity — mỗi loại nên approach thế nào?

### 3 câu phân tích tình huống

1. "Company cần real-time analytics. Team có 3 data engineers, deadline 6 tháng, budget $1M. Should they build, buy, or partner? Analyze trade-offs."
2. "E-commerce platform đang cân nhắc build recommendation engine vs dùng AWS Personalize. 50M users, core differentiator là product selection. Recommend approach."
3. "Healthcare startup needs HIPAA-compliant video consultation. No internal expertise, 4 month timeline, regulatory audit in 6 months. Evaluate options."

### 2 câu thiết kế hệ thống

1. "Design decision framework cho enterprise với 50+ microservices. How to decide which services to build, buy, or partner? Include governance model."
2. "Design exit strategy cho critical vendor dependency. What architectural patterns minimize lock-in? How to maintain optionality?"

### 1 bài tổng hợp

> You're CTO of fintech startup. Need to decide on: (1) payment processing, (2) fraud detection, (3) customer support chatbot, (4) compliance reporting, (5) mobile app framework. For each, recommend build/buy/partner with detailed justification. Create 3-year roadmap showing evolution.

*(Mỗi câu trả lời nên trích dẫn ít nhất một tiêu chí từ decision matrix và một failure mode từ PART 8.)*

---

## PART 13 — Flashcards

**Card 1**
- Q: What are the 3 key dimensions in Build vs Buy vs Partner decision?
- A: Strategic importance, time-to-market, total cost of ownership.

**Card 2**
- Q: When should you ALWAYS build?
- A: When capability is core differentiator AND you have expertise AND long-term strategic value.

**Card 3**
- Q: What is Total Cost of Ownership (TCO)?
- A: Complete cost over 3–5 years including acquisition, integration, maintenance, support, and exit costs.

**Card 4**
- Q: Name 3 hidden costs of buying.
- A: Integration development, customization limitations, vendor management overhead, migration/exit costs.

**Card 5**
- Q: What is Not Invented Here syndrome?
- A: Bias toward building everything internally, rejecting proven external solutions.

**Card 6**
- Q: How to avoid vendor lock-in?
- A: Use abstraction layers, negotiate exit clauses, maintain data portability, multi-vendor strategy.

**Card 7**
- Q: When is partnership better than buy?
- A: When you need customization, strategic alignment, shared risk, and have complementary capabilities.

**Card 8**
- Q: What governance structure prevents partnership failure?
- A: Joint steering committee, clear RACI, regular health checks, defined escalation paths, exit criteria.

**Card 9**
- Q: How to classify capabilities for decision making?
- A: Core (differentiator), Supporting (necessary but not unique), Peripheral (commodity).

**Card 10**
- Q: What makes reversibility important in decisions?
- A: Keeps options open, reduces regret, allows course correction as conditions change — ưu tiên two-way doors khi điều kiện bất định.

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- **Build vs Buy vs Partner là strategic decision**, không chỉ technical — nó định hình competitive advantage, cost structure và organizational capability.
- **Total Cost of Ownership quan trọng hơn upfront cost** — 3–5 năm, gồm hidden costs (integration, vendor management, exit).
- **Strategic importance determines approach**: core → build, commodity → buy, strategic-but-lacking-expertise → partner.
- **Decision matrix giúp objectify subjective weights** — điểm số không thay thế phán đoán nhưng làm phán đoán transparent và audit được.
- **Governance và exit strategy critical cho success** — đặc biệt cho partnership và vendor relationship.

### Key takeaways

1. Classify capabilities: Core vs Supporting vs Peripheral.
2. Use weighted decision matrix, không gut feeling.
3. Calculate 3–5 year TCO, không chỉ initial cost.
4. Design for reversibility and flexibility.
5. Consider organizational impact, không chỉ technical.
6. Build governance cho partnerships (RACI, steering committee, exit criteria).
7. Avoid cognitive biases: NIH syndrome, vendor hype, political pressure.
8. Align decisions với technology roadmap (Lesson 46).
9. Review decisions định kỳ — conditions change.
10. Document rationale cho future reference — "tại sao hồi đó chọn buy" sẽ cần khi renewal.

### Checklist tự đánh giá

- [ ] Có thể explain trade-offs của build, buy, partner.
- [ ] Có thể calculate TCO cho một real scenario.
- [ ] Có thể apply decision matrix vào situation mới.
- [ ] Có thể identify hidden costs và risks của cả 3 option.
- [ ] Có thể design governance model cho partnership.
- [ ] Có thể create exit strategy cho vendor dependency.
- [ ] Có thể classify capabilities theo strategic importance.
- [ ] Có thể lead cross-functional decision process.
- [ ] Có thể balance technical và business factors.
- [ ] Có thể design architecture for flexibility (abstraction layers, data portability).

### Next steps

- Apply framework vào các quyết định thật trong công ty.
- Create technology radar cho team's capabilities (Lab 3).
- Practice TCO calculation cho current stack — số liệu thật, không ước lượng.
- Review past decisions: **Would you decide differently now?** (active recall + learning từ history.)
- **Tiếp tục → Lesson 48: Evaluating and Adopting Emerging Technologies** — sau khi biết build/buy/partner cho capability hiện có, bạn sẽ biết cách đánh giá và adopt công nghệ mới mà không phá vỡ portfolio đã cân bằng.

---

*Bài 47 — Stage 7: Strategy. Bài kế tiếp: Lesson 48.*
